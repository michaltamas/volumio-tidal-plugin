'use strict';
// Integration smoke test, run on the device: node /tmp/tidal-smoke.js
// Requires the plugin to be deployed, started and logged in.
const io = require('/volumio/node_modules/socket.io-client');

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
  socket.emit('seek', 60);
  const sought = await waitFor((s) => s.service === 'tidal' && s.status === 'play' && s.seek >= 58000 && s.seek < 75000, 'seek to 60 s');
  console.log('after seek:', sought.seek, sought.samplerate, sought.bitdepth);

  socket.emit('stop');
  await sleep(1000);
  console.log('OK');
  socket.close();
  process.exit(0);
})().catch((e) => fail(e.message));
