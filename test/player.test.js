'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TidalPlayer, PlaybackError, formatSampleRate } = require('../lib/player');

const b64 = (o) => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o), 'utf8').toString('base64');
const dashXml = require('fs').readFileSync(require('path').join(__dirname, 'fixtures/dash-manifest.xml'), 'utf8');
const dashInfo = (id) => ({ trackId: id, audioQuality: 'HI_RES_LOSSLESS', bitDepth: 24, sampleRate: 96000, manifestMimeType: 'application/dash+xml', manifest: b64(dashXml) });
const btsInfo = (id) => ({ trackId: id, audioQuality: 'HIGH', manifestMimeType: 'application/vnd.tidal.bts', manifest: b64({ codecs: 'mp4a.40.2', encryptionType: 'NONE', urls: ['https://cdn/' + id + '.mp4?token=1'] }) });

function fakeMpd() {
  const cmds = [];
  return {
    cmds,
    playlistlength: 2,
    songid: '7',
    sendMpdCommand: async function (c) {
      cmds.push(c);
      if (c.startsWith('addid')) return { Id: 7 };
      if (c === 'status') return { playlistlength: this.playlistlength, songid: this.songid, state: 'play' };
      return {};
    },
    seek: async (ms) => { cmds.push('seek ' + ms); },
  };
}

function makePlayer({ infos = {}, complete = new Set(), quality = 'HI_RES_LOSSLESS', sleep } = {}) {
  const mpd = fakeMpd();
  const consume = [];
  const apiCalls = [];
  const api = { playbackInfo: async (id, q) => { apiCalls.push([id, q]); const i = infos[id]; if (i instanceof Error) throw i; return i; } };
  const proxy = { urlFor: (id) => 'http://127.0.0.1:7780/tidal/' + id + '.flac' };
  const cache = { isComplete: (id) => complete.has(id) };
  let t = 0;
  const player = new TidalPlayer({ api, mpd, proxy, cache, setConsume: () => consume.push(1), getQuality: () => quality, logger: { info() {}, warn() {}, error() {} }, sleep: sleep || (async (ms) => { t += ms; }), now: () => t });
  return { player, mpd, consume, apiCalls, complete };
}

test('DASH track: resolves once, plays through the proxy and enables consume mode', async () => {
  const { player, mpd, consume, apiCalls } = makePlayer({ infos: { 317688866: dashInfo(317688866) } });
  await player.clearAddPlayTrack({ uri: 'tidal:track:317688866' });
  assert.deepEqual(mpd.cmds, ['stop', 'clear', 'add "http://127.0.0.1:7780/tidal/317688866.flac"', 'play']);
  assert.equal(consume.length, 1);
  assert.deepEqual(apiCalls, [['317688866', 'HI_RES_LOSSLESS']]);
  const resolved = await player.resolve('317688866');
  assert.equal(resolved.kind, 'dash');
  assert.match(resolved.hls, /EXT-X-ENDLIST/);
  assert.equal(apiCalls.length, 1, 'pending map served the proxy without a second playbackinfo call');
  assert.equal(player.currentTrackId(), '317688866');
});

test('BTS track: MPD gets the CDN url directly and the configured quality is requested', async () => {
  const { player, mpd, apiCalls } = makePlayer({ infos: { 7: btsInfo(7) }, quality: 'HIGH' });
  await player.clearAddPlayTrack({ uri: 'tidal:track:7' });
  assert.equal(mpd.cmds[2], 'add "https://cdn/7.mp4?token=1"');
  assert.deepEqual(apiCalls, [['7', 'HIGH']]);
});

test('unavailable or encrypted tracks throw PlaybackError without touching MPD', async () => {
  const err = new Error('api 404'); err.status = 404; err.body = { userMessage: 'Not in your region' };
  const enc = { ...btsInfo(9), manifest: b64({ codecs: 'flac', encryptionType: 'OLD_AES', urls: ['x'] }) };
  const { player, mpd } = makePlayer({ infos: { 8: err, 9: enc } });
  await assert.rejects(() => player.clearAddPlayTrack({ uri: 'tidal:track:8' }), (e) => e instanceof PlaybackError && e.code === 'unavailable' && e.reason === 'Not in your region');
  await assert.rejects(() => player.clearAddPlayTrack({ uri: 'tidal:track:9' }), (e) => e.code === 'encrypted');
  await assert.rejects(() => player.clearAddPlayTrack({ uri: 'spotify:track:1' }), (e) => e.code === 'bad_uri');
  assert.deepEqual(mpd.cmds, []);
});

test('prefetch adds the next uri and enables consume; failures are swallowed', async () => {
  const err = new Error('boom');
  const { player, mpd } = makePlayer({ infos: { 1: dashInfo(1), 2: err } });
  await player.prefetch({ uri: 'tidal:track:1' });
  assert.deepEqual(mpd.cmds, ['add "http://127.0.0.1:7780/tidal/1.flac"', 'consume 1']);
  await player.prefetch({ uri: 'tidal:track:2' });
  assert.equal(mpd.cmds.length, 2);
});

test('seek on a cached DASH track reloads the proxy url and seeks; BTS seeks through mpd.seek', async () => {
  const { player, mpd, complete, consume } = makePlayer({ infos: { 1: dashInfo(1), 2: btsInfo(2) } });
  await player.clearAddPlayTrack({ uri: 'tidal:track:1' });
  complete.add('1');
  mpd.cmds.length = 0;
  await player.seek(65500);
  assert.deepEqual(mpd.cmds, ['addid "http://127.0.0.1:7780/tidal/1.flac"', 'playid 7', 'status', 'seekcur 65.500', 'status', 'delete 0:1'], 'the status call is the wait for MPD to make the new song current');
  assert.equal(consume.length, 2);
  await player.clearAddPlayTrack({ uri: 'tidal:track:2' });
  mpd.cmds.length = 0;
  await player.seek(1000);
  assert.deepEqual(mpd.cmds, ['seek 1000']);
});

test('seek waits up to 30 s for the cache and then throws still_downloading', async () => {
  const waits = [];
  const { player, mpd, complete } = makePlayer({ infos: { 1: dashInfo(1) }, sleep: async (ms) => { waits.push(ms); if (waits.length === 3) complete.add('1'); } });
  await player.clearAddPlayTrack({ uri: 'tidal:track:1' });
  mpd.cmds.length = 0;
  await player.seek(5000);
  assert.deepEqual(waits, [500, 500, 500]);
  assert.equal(mpd.cmds[3], 'seekcur 5.000');
  complete.clear();
  let t = 0;
  const slow = makePlayer({ infos: { 1: dashInfo(1) }, sleep: async (ms) => { t += ms; } });
  slow.player.now = () => t;
  await slow.player.clearAddPlayTrack({ uri: 'tidal:track:1' });
  await assert.rejects(() => slow.player.seek(5000), (e) => e.code === 'still_downloading');
});

test('seek to the start of an uncached DASH track restarts the live stream immediately', async () => {
  const { player, mpd } = makePlayer({ infos: { 1: dashInfo(1) }, sleep: async () => { throw new Error('must not wait'); } });
  await player.clearAddPlayTrack({ uri: 'tidal:track:1' });
  mpd.cmds.length = 0;
  mpd.playlistlength = 1;
  await player.seek(0);
  assert.deepEqual(mpd.cmds, ['addid "http://127.0.0.1:7780/tidal/1.flac"', 'playid 7', 'status'], 'single entry left: nothing to delete');
});

test('seek is skipped rather than failing when MPD never switches to the cached track', async () => {
  const { player, mpd } = makePlayer({ infos: { 1: dashInfo(1) }, complete: new Set(['1']) });
  mpd.songid = '999';
  await player.clearAddPlayTrack({ uri: 'tidal:track:1' });
  mpd.cmds.length = 0;
  await player.seek(65500);
  assert.equal(mpd.cmds.filter((c) => c.startsWith('seekcur')).length, 0, 'a failed seek would raise an error toast');
  assert.equal(mpd.cmds.filter((c) => c === 'status').length, 20, 'it polls for the switch, then gives up');
});

test('seek gives up quietly when another track starts during the wait', async () => {
  const { player, mpd } = makePlayer({ infos: { 1: dashInfo(1), 2: dashInfo(2) }, sleep: async () => { await player.clearAddPlayTrack({ uri: 'tidal:track:2' }); } });
  await player.clearAddPlayTrack({ uri: 'tidal:track:1' });
  mpd.cmds.length = 0;
  await player.seek(5000);
  assert.deepEqual(mpd.cmds, ['stop', 'clear', 'add "http://127.0.0.1:7780/tidal/2.flac"', 'play'], 'no seek commands for the old track');
});

test('play and prefetch write the real format onto the queue item; AAC clears the HiRes hint', async () => {
  const { player } = makePlayer({ infos: { 1: dashInfo(1), 2: dashInfo(2), 3: btsInfo(3) } });
  const t1 = { uri: 'tidal:track:1', samplerate: 'HiRes' };
  const t2 = { uri: 'tidal:track:2', samplerate: 'HiRes' };
  const t3 = { uri: 'tidal:track:3', samplerate: 'HiRes' };
  await player.clearAddPlayTrack(t1);
  await player.prefetch(t2);
  await player.clearAddPlayTrack(t3);
  assert.equal(t1.samplerate, '96 kHz'); assert.equal(t1.bitdepth, '24 bit');
  assert.equal(t2.samplerate, '96 kHz'); assert.equal(t2.bitdepth, '24 bit');
  assert.equal(t3.samplerate, undefined); assert.equal(t3.bitdepth, undefined);
  assert.equal(formatSampleRate(44100), '44.1 kHz');
  assert.equal(formatSampleRate(192000), '192 kHz');
});

test('pause, resume, stop map to MPD commands; reset clears the current track', async () => {
  const { player, mpd } = makePlayer();
  await player.pause(); await player.resume(); await player.stop();
  assert.deepEqual(mpd.cmds, ['pause', 'play', 'stop']);
  player.reset();
  assert.equal(player.currentTrackId(), null);
});

test('controls return native promises even though MPD answers with kew-style thenables', async () => {
  // Volumio's mpd plugin returns kew promises: they have .then and .fail but no .catch,
  // so returning one straight to a caller that does .catch() throws a TypeError.
  const kewLike = (value) => ({ then: (fn) => { fn(value); return kewLike(value); }, fail: () => {} });
  const mpd = { cmds: [], sendMpdCommand: (c) => { mpd.cmds.push(c); return kewLike({}); } };
  const player = new TidalPlayer({ api: {}, mpd, proxy: {}, cache: {}, setConsume: () => {}, getQuality: () => 'HIGH', logger: { info() {}, warn() {}, error() {} } });
  for (const method of ['stop', 'pause', 'resume']) {
    const result = player[method]();
    assert.equal(typeof result.catch, 'function', method + '() must be catchable');
    await result.catch(() => {});
  }
  assert.deepEqual(mpd.cmds, ['stop', 'pause', 'play']);
});
