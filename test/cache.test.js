'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TrackCache } = require('../lib/cache');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'tidal-cache-')); }
async function write(file, bytes) { await fs.promises.writeFile(file, Buffer.alloc(bytes, 1)); }

test('init creates the directory, removes .part files and indexes complete files', async () => {
  const dir = path.join(tmp(), 'sub');
  fs.mkdirSync(dir);
  await write(path.join(dir, '1.flac'), 10);
  await write(path.join(dir, '2.flac.part'), 5);
  const cache = new TrackCache({ dir, limitBytes: 1000 });
  await cache.init();
  assert.equal(cache.isComplete('1'), true);
  assert.equal(cache.isComplete('2'), false);
  assert.equal(fs.existsSync(path.join(dir, '2.flac.part')), false);
  assert.equal(cache.totalBytes(), 10);
});

test('commit renames the part file, indexes it and evicts the oldest beyond the limit', async () => {
  const dir = tmp();
  const cache = new TrackCache({ dir, limitBytes: 25 });
  await cache.init();
  for (const [id, size, mtime] of [['a', 10, 1000], ['b', 10, 2000]]) {
    await write(cache.partPath(id), size);
    await cache.commit(id);
    fs.utimesSync(cache.filePath(id), mtime, mtime);
    cache.index.get(id).mtimeMs = mtime * 1000;
  }
  await write(cache.partPath('c'), 10);
  await cache.commit('c');
  assert.equal(cache.isComplete('a'), false, 'oldest evicted');
  assert.equal(cache.isComplete('b'), true);
  assert.equal(cache.isComplete('c'), true);
  assert.equal(fs.existsSync(cache.filePath('a')), false);
  assert.equal(cache.totalBytes(), 20);
});

test('touch refreshes mtime so recently played files survive eviction', async () => {
  const dir = tmp();
  const cache = new TrackCache({ dir, limitBytes: 25 });
  await cache.init();
  for (const id of ['a', 'b']) { await write(cache.partPath(id), 10); await cache.commit(id); }
  cache.index.get('a').mtimeMs = 1;
  cache.index.get('b').mtimeMs = 2;
  await cache.touch('a');
  await write(cache.partPath('c'), 10);
  await cache.commit('c');
  assert.equal(cache.isComplete('a'), true);
  assert.equal(cache.isComplete('b'), false);
});

test('evict never removes protected ids; discard removes a part file quietly', async () => {
  const dir = tmp();
  const cache = new TrackCache({ dir, limitBytes: 5 });
  await cache.init();
  await write(cache.partPath('keep'), 10);
  await cache.commit('keep', { protect: ['keep'] });
  assert.equal(cache.isComplete('keep'), true);
  await cache.discard('nothing-there');
  await write(cache.partPath('x'), 3);
  await cache.discard('x');
  assert.equal(fs.existsSync(cache.partPath('x')), false);
});

test('clear removes everything except protected ids; setLimit evicts immediately', async () => {
  const dir = tmp();
  const cache = new TrackCache({ dir, limitBytes: 100 });
  await cache.init();
  for (const id of ['a', 'b', 'c']) { await write(cache.partPath(id), 10); await cache.commit(id); cache.index.get(id).mtimeMs = id.charCodeAt(0); }
  await cache.clear({ protect: ['c'] });
  assert.deepEqual([...cache.index.keys()], ['c']);
  for (const id of ['d', 'e']) { await write(cache.partPath(id), 10); await cache.commit(id); cache.index.get(id).mtimeMs = id.charCodeAt(0); }
  await cache.setLimit(15);
  assert.deepEqual([...cache.index.keys()], ['e']);
});

test('rejects unsafe ids', () => {
  const cache = new TrackCache({ dir: tmp(), limitBytes: 1 });
  assert.throws(() => cache.filePath('../etc'));
});
