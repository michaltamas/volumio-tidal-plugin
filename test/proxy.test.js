'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { PassThrough } = require('stream');
const { TrackProxy, FFMPEG_BASE_ARGS } = require('../lib/proxy');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tidal-proxy-')); }

function fakeCache(dir) {
  const complete = new Set();
  const calls = [];
  return {
    complete, calls,
    isComplete: (id) => complete.has(id),
    filePath: (id) => path.join(dir, id + '.flac'),
    partPath: (id) => path.join(dir, id + '.flac.part'),
    touch: async (id) => { calls.push(['touch', id]); },
    commit: async (id) => { calls.push(['commit', id]); complete.add(id); },
    discard: async (id) => { calls.push(['discard', id]); },
  };
}

function fakeSpawn() {
  const spawned = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter();
    child.cmd = cmd;
    child.args = args;
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killedWith = null;
    child.kill = (sig) => { child.killedWith = sig; child.stdout.end(); setImmediate(() => child.emit('close', null)); };
    child.finish = (code) => { child.stdout.end(); setImmediate(() => child.emit('close', code)); };
    spawned.push(child);
    return child;
  };
  spawn.spawned = spawned;
  return spawn;
}

async function makeProxy({ resolve } = {}) {
  const dir = tmp();
  const cache = fakeCache(dir);
  const spawn = fakeSpawn();
  const proxy = new TrackProxy({ port: 0, cache, spawn, tmpDir: path.join(dir, 'tmp'), pollMs: 10, resolve: resolve || (async (id) => ({ hls: '#EXTM3U\n#' + id + '\n' })), logger: { info() {}, warn() {}, error() {} } });
  await proxy.start();
  return { dir, cache, spawn, proxy };
}

// ffmpeg's job in the new design is to fill the cache file; the proxy streams that file
// as it grows. The fake "writes" bytes the way ffmpeg would.
function ffmpegWrites(cache, id, text) {
  fs.appendFileSync(cache.partPath(id), text);
}

test('serves a complete cached file with Content-Length, Accept-Ranges and Range support', async (t) => {
  const { dir, cache, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  fs.writeFileSync(cache.filePath('1'), Buffer.from('0123456789'));
  cache.complete.add('1');
  const full = await fetch(proxy.urlFor('1'));
  assert.equal(full.status, 200);
  assert.equal(full.headers.get('content-length'), '10');
  assert.equal(full.headers.get('accept-ranges'), 'bytes');
  assert.equal(full.headers.get('content-type'), 'audio/flac');
  assert.equal(await full.text(), '0123456789');
  const part = await fetch(proxy.urlFor('1'), { headers: { range: 'bytes=2-4' } });
  assert.equal(part.status, 206);
  assert.equal(part.headers.get('content-range'), 'bytes 2-4/10');
  assert.equal(await part.text(), '234');
  const tail = await fetch(proxy.urlFor('1'), { headers: { range: 'bytes=7-' } });
  assert.equal(await tail.text(), '789');
  const bad = await fetch(proxy.urlFor('1'), { headers: { range: 'bytes=20-' } });
  assert.equal(bad.status, 416);
  assert.deepEqual(cache.calls.filter((c) => c[0] === 'touch').length, 4);
  assert.equal(dir.length > 0, true);
});

test('cache miss writes the playlist, spawns a full-speed ffmpeg fill and streams the growing file', async (t) => {
  const { cache, spawn, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  const resPromise = fetch(proxy.urlFor('317688866'));
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(spawn.spawned.length, 1);
  const child = spawn.spawned[0];
  assert.equal(child.cmd, 'ffmpeg');
  const playlist = path.join(proxy.tmpDir, '317688866.m3u8');
  assert.equal(fs.readFileSync(playlist, 'utf8'), '#EXTM3U\n#317688866\n');
  assert.deepEqual(child.args.slice(0, FFMPEG_BASE_ARGS.length), FFMPEG_BASE_ARGS);
  assert.deepEqual(
    child.args.slice(FFMPEG_BASE_ARGS.length),
    ['-i', playlist, '-map', '0:a', '-c:a', 'copy', '-f', 'flac', '-y', cache.partPath('317688866')],
    'no pipe output: a reader on stdout would throttle the download to playback speed',
  );
  assert.equal(proxy.isFilling('317688866'), true);
  ffmpegWrites(cache, '317688866', 'fLaC');
  await new Promise((r) => setTimeout(r, 60));
  ffmpegWrites(cache, '317688866', 'DATA');
  await new Promise((r) => setTimeout(r, 60));
  child.finish(0);
  const res = await resPromise;
  assert.equal(res.headers.get('content-type'), 'audio/flac');
  assert.equal(res.headers.get('content-length'), null);
  assert.equal(await res.text(), 'fLaCDATA');
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(cache.calls, [['discard', '317688866'], ['commit', '317688866']]);
  assert.equal(proxy.isFilling('317688866'), false);
});

test('a failed ffmpeg discards the part file and does not commit', async (t) => {
  const { cache, spawn, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  const resPromise = fetch(proxy.urlFor('5'));
  await new Promise((r) => setTimeout(r, 60));
  spawn.spawned[0].stderr.write('boom');
  spawn.spawned[0].finish(1);
  await (await resPromise).text();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(cache.calls, [['discard', '5'], ['discard', '5']]);
});

test('a second reader of the same track reuses the running fill', async (t) => {
  const { spawn, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  fetch(proxy.urlFor('a')).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  fetch(proxy.urlFor('a')).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(spawn.spawned.length, 1, 'one download feeds every reader of the same track');
});

test('a fill still feeding a listener survives the next track starting (gapless prefetch)', async (t) => {
  const { spawn, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  fetch(proxy.urlFor('a')).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  fetch(proxy.urlFor('b')).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(spawn.spawned.length, 2);
  assert.equal(spawn.spawned[0].killedWith, null, 'killing it would cut the track that is still playing');
  assert.equal(proxy.isFilling('b'), true);
});

test('a fill nobody listens to any more is replaced when another track starts', async (t) => {
  const { cache, spawn, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  const ac = new AbortController();
  fetch(proxy.urlFor('a'), { signal: ac.signal }).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  ac.abort();
  await new Promise((r) => setTimeout(r, 80));
  fetch(proxy.urlFor('b')).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(spawn.spawned[0].killedWith, 'SIGKILL');
  assert.equal(proxy.isFilling('b'), true);
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(cache.calls.some((c) => c[0] === 'discard' && c[1] === 'a'), 'killed fill discards its part');
  assert.ok(!cache.calls.some((c) => c[0] === 'commit' && c[1] === 'a'));
});

test('a client that disconnects does not stop the download', async (t) => {
  const { cache, spawn, proxy } = await makeProxy();
  t.after(() => proxy.stop());
  const ac = new AbortController();
  fetch(proxy.urlFor('a'), { signal: ac.signal }).catch(() => {});
  await new Promise((r) => setTimeout(r, 60));
  ac.abort();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(spawn.spawned[0].killedWith, null, 'the cache fill outlives the listener');
  assert.equal(proxy.readerCount('a'), 0);
  assert.equal(proxy.isFilling('a'), true);
  ffmpegWrites(cache, 'a', 'fLaC');
  spawn.spawned[0].finish(0);
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(cache.calls.some((c) => c[0] === 'commit' && c[1] === 'a'));
});

test('unknown paths and resolve failures answer 404', async (t) => {
  const { proxy } = await makeProxy({ resolve: async () => { throw new Error('nope'); } });
  t.after(() => proxy.stop());
  assert.equal((await fetch('http://127.0.0.1:' + proxy.port + '/other')).status, 404);
  assert.equal((await fetch(proxy.urlFor('9'))).status, 404);
});
