'use strict';

const uris = require('./uris');
const { parsePlaybackInfo } = require('./manifest');

const PENDING_TTL_MS = 60 * 60 * 1000;
const SEEK_WAIT_MS = 30 * 1000;
const SEEK_POLL_MS = 500;
const RESTART_BELOW_MS = 1000;
const SWITCH_ATTEMPTS = 20;
const SWITCH_POLL_MS = 150;

class PlaybackError extends Error {
  constructor(code, reason) {
    super('Tidal playback ' + code + (reason ? ': ' + reason : ''));
    this.code = code;
    this.reason = reason || '';
  }
}

function formatSampleRate(hz) {
  const khz = Number(hz) / 1000;
  return (Number.isInteger(khz) ? String(khz) : khz.toFixed(1)) + ' kHz';
}

// The queue item is what the core shows after a prefetched (gapless) transition, so put
// the real format there; for AAC leave it to MPD's own report.
function annotateTrack(track, resolved) {
  if (!track || typeof track !== 'object') return;
  if (resolved.kind === 'dash') {
    if (resolved.sampleRate) track.samplerate = formatSampleRate(resolved.sampleRate);
    if (resolved.bitDepth) track.bitdepth = resolved.bitDepth + ' bit';
  } else {
    delete track.samplerate;
    delete track.bitdepth;
  }
}

function mpdQuote(uri) {
  return '"' + String(uri).replace(/"/g, '\\"') + '"';
}

class TidalPlayer {
  constructor({ api, mpd, proxy, cache, setConsume, getQuality, logger = console, sleep, now = Date.now }) {
    this.api = api;
    this.mpd = mpd;
    this.proxy = proxy;
    this.cache = cache;
    this.setConsume = setConsume;
    this.getQuality = getQuality;
    this.logger = logger;
    this.sleep = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));
    this.now = now;
    this.pending = new Map(); // id -> { resolved, expires }
    this.current = null; // { id, resolved, uri }
  }

  trackId(uri) {
    const p = uris.parse(uri);
    if (!p || p.kind !== 'track') throw new PlaybackError('bad_uri', String(uri));
    return p.id;
  }

  async resolve(id) {
    id = String(id);
    const hit = this.pending.get(id);
    if (hit && hit.expires > this.now()) return hit.resolved;
    let info;
    try {
      info = await this.api.playbackInfo(id, this.getQuality());
    } catch (err) {
      const reason = err && err.body && (err.body.userMessage || err.body.subStatus) ? String(err.body.userMessage || err.body.subStatus) : (err && err.message) || 'unknown';
      throw new PlaybackError('unavailable', reason);
    }
    const resolved = parsePlaybackInfo(info);
    if (resolved.encrypted) throw new PlaybackError('encrypted', 'encrypted stream');
    if (resolved.kind === 'bts' && !resolved.url) throw new PlaybackError('unavailable', 'no stream url');
    this.pending.set(id, { resolved, expires: this.now() + PENDING_TTL_MS });
    return resolved;
  }

  mpdUri(resolved) {
    return resolved.kind === 'bts' ? resolved.url : this.proxy.urlFor(resolved.trackId);
  }

  async clearAddPlayTrack(track) {
    const id = this.trackId(track && track.uri);
    const resolved = await this.resolve(id);
    const uri = this.mpdUri(resolved);
    annotateTrack(track, resolved);
    this.current = { id, resolved, uri };
    this.logger.info('Tidal play ' + id + ' (' + resolved.kind + ', ' + resolved.audioQuality + ')');
    await this.mpd.sendMpdCommand('stop', []);
    await this.mpd.sendMpdCommand('clear', []);
    await this.mpd.sendMpdCommand('add ' + mpdQuote(uri), []);
    this.setConsume();
    await this.mpd.sendMpdCommand('play', []);
  }

  async prefetch(track) {
    let resolved;
    try {
      resolved = await this.resolve(this.trackId(track && track.uri));
    } catch (err) {
      this.logger.warn('Tidal prefetch skipped: ' + (err && err.message));
      return;
    }
    annotateTrack(track, resolved);
    await this.mpd.sendMpdCommand('add ' + mpdQuote(this.mpdUri(resolved)), []);
    await this.mpd.sendMpdCommand('consume 1', []);
  }

  // Switch MPD to a fresh copy of `uri` without ever reporting 'stop' to the core:
  // an MPD stop event while the core thinks it is playing makes the core skip ahead.
  async switchTo(uri, seekSeconds) {
    const added = await this.mpd.sendMpdCommand('addid ' + mpdQuote(uri), []);
    const id = added && added.Id !== undefined ? added.Id : null;
    this.setConsume();
    if (id === null) {
      await this.mpd.sendMpdCommand('play', []);
      return;
    }
    await this.mpd.sendMpdCommand('playid ' + id, []);
    if (seekSeconds !== undefined) {
      // MPD judges seekability by the song it is decoding right now, so both seekid on a
      // queued song and seekcur issued immediately after playid fail with "Not seekable"
      // while the previous live stream is still current. Wait for the switch instead: a
      // failed seek would also raise an error toast in the interface.
      const switched = await this._waitForCurrentSong(id);
      if (!switched) {
        this.logger.warn('Tidal seek skipped: MPD did not switch to the cached track in time');
        return;
      }
      await this.mpd.sendMpdCommand('seekcur ' + seekSeconds.toFixed(3), []);
    }
    const status = await this.mpd.sendMpdCommand('status', []);
    const length = Number(status && status.playlistlength) || 0;
    if (length > 1) await this.mpd.sendMpdCommand('delete 0:' + (length - 1), []);
  }

  async _waitForCurrentSong(id, attempts = SWITCH_ATTEMPTS, delayMs = SWITCH_POLL_MS) {
    for (let i = 0; i < attempts; i += 1) {
      const status = await this.mpd.sendMpdCommand('status', []);
      if (status && String(status.songid) === String(id) && status.state === 'play') return true;
      await this.sleep(delayMs);
    }
    return false;
  }

  async seek(ms) {
    if (!this.current) return;
    if (this.current.resolved.kind === 'bts') {
      await this.mpd.seek(ms);
      return;
    }
    const id = this.current.id;
    if (ms < RESTART_BELOW_MS) {
      // back to the start: replay the live stream, no need to wait for the cache
      await this.switchTo(this.current.uri);
      return;
    }
    const deadline = this.now() + SEEK_WAIT_MS;
    while (!this.cache.isComplete(id)) {
      if (this.now() >= deadline) throw new PlaybackError('still_downloading');
      await this.sleep(SEEK_POLL_MS);
      // another track started while we were waiting: this seek no longer applies
      if (!this.current || this.current.id !== id) return;
    }
    await this.switchTo(this.proxy.urlFor(id), ms / 1000);
  }

  // async, so callers get a native promise: Volumio's mpd plugin answers with kew
  // promises, which have .then and .fail but no .catch.
  async pause() { return this.mpd.sendMpdCommand('pause', []); }
  async resume() { return this.mpd.sendMpdCommand('play', []); }
  async stop() { return this.mpd.sendMpdCommand('stop', []); }

  currentTrackId() { return this.current ? this.current.id : null; }

  reset() {
    this.current = null;
    this.pending.clear();
  }
}

module.exports = { TidalPlayer, PlaybackError, formatSampleRate };
