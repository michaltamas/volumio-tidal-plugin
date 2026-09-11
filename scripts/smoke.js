'use strict';
// Integration smoke test, run on the device: node /tmp/tidal-smoke.js
// Requires the plugin to be deployed, started and logged in.
const io = require('/volumio/node_modules/socket.io-client');
const net = require('net');

const socket = io.connect('http://127.0.0.1:3000', { reconnection: false });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => { console.error('FAIL: ' + msg); socket.close(); process.exit(1); };

function once(event, timeoutMs = 20000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout waiting for ' + event)), timeoutMs);
    socket.once(event, (data) => { clearTimeout(t); resolve(data); });
  });
}

async function getState() {
  const p = once('pushState', 5000);
  socket.emit('getState', '');
  return p;
}

// Ask MPD itself rather than trusting the core's optimistic position counter, which
// keeps ticking even when MPD refused to seek.
function mpdStatus() {
  return new Promise((resolve, reject) => {
    const sock = net.connect(6600, '127.0.0.1');
    let buf = '';
    let greeted = false;
    sock.setTimeout(5000, () => { sock.destroy(); reject(new Error('mpd timeout')); });
    sock.on('error', reject);
    sock.on('data', (d) => {
      buf += d.toString();
      if (!greeted) { if (/^OK MPD[^\n]*\n/.test(buf)) { greeted = true; buf = ''; sock.write('status\n'); } return; }
      if (/(^|\n)(OK|ACK.*)\n$/.test(buf)) {
        sock.end();
        const out = {};
        for (const line of buf.trim().split('\n')) {
          const i = line.indexOf(': ');
          if (i > 0) out[line.slice(0, i)] = line.slice(i + 2);
        }
        resolve(out);
      }
    });
  });
}

async function waitFor(pred, label, timeoutMs = 25000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const s = await getState();
    if (pred(s)) return s;
    await sleep(1000);
  }
  throw new Error('timeout: ' + label);
}

(async () => {
  await once('connect', 5000);

  let p = once('pushBrowseLibrary');
  socket.emit('browseLibrary', { uri: 'tidal' });
  const root = await p;
  const lists = root.navigation && root.navigation.lists ? root.navigation.lists : [];
  if (!lists.length) fail('root has no lists (is the plugin logged in?)');
  console.log('root lists:', lists.map((l) => l.title + ' (' + l.items.length + ')').join(' | '));

  p = once('pushBrowseLibrary');
  socket.emit('search', { value: process.argv[2] || 'Steely Dan Aja' });
  const search = await p;
  const trackList = (search.navigation.lists || []).find((l) => /Tidal/.test(l.title) && l.items.some((i) => i.type === 'song'));
  if (!trackList) fail('search returned no Tidal tracks');
  const track = trackList.items.find((i) => i.samplerate === 'HiRes') || trackList.items[0];
  console.log('playing:', track.title, '-', track.artist, track.uri, track.samplerate || '');

  socket.emit('replaceAndPlay', { service: 'tidal', uri: track.uri, title: track.title, artist: track.artist, album: track.album, albumart: track.albumart, type: 'song' });
  const playing = await waitFor((s) => s.service === 'tidal' && s.status === 'play' && s.seek > 1500, 'tidal playing');
  console.log('state:', playing.status, playing.title, '|', playing.samplerate, playing.bitdepth, '| seek', playing.seek, '/', playing.duration);
  if (!/kHz/.test(String(playing.samplerate))) fail('no sample rate reported: ' + playing.samplerate);

  await sleep(6000);
  const seekStarted = Date.now();
  socket.emit('seek', 60);
  // A HiRes seek only lands once the track is fully cached, so poll MPD (not the core's
  // optimistic counter) until it really moved, within the plugin's own 30 s budget.
  let mpd = null;
  while (Date.now() - seekStarted < 45000) {
    mpd = await mpdStatus();
    if (Number(mpd.elapsed) >= 58) break;
    await sleep(1000);
  }
  const elapsed = Number(mpd.elapsed);
  console.log('after seek: mpd elapsed', mpd.elapsed, 'state', mpd.state, 'audio', mpd.audio, '| took', Math.round((Date.now() - seekStarted) / 1000) + 's');
  if (!(elapsed >= 58 && elapsed < 150)) fail('MPD did not seek, elapsed=' + mpd.elapsed + ' error=' + (mpd.error || 'none'));
  if (mpd.state !== 'play') fail('MPD is not playing after the seek: ' + mpd.state);

  socket.emit('stop');
  await sleep(1000);
  console.log('OK');
  socket.close();
  process.exit(0);
})().catch((e) => fail(e.message));
