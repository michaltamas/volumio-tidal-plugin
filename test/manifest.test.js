'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { parsePlaybackInfo, dashToHls } = require('../lib/manifest');

const dashXml = fs.readFileSync(path.join(__dirname, 'fixtures/dash-manifest.xml'), 'utf8');
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64');

test('dashToHls renders init map, one entry per segment (r expands) and ENDLIST', () => {
  const out = dashToHls(dashXml);
  assert.equal(out.sampleRate, 96000);
  assert.equal(out.codecs, 'flac');
  assert.equal(out.segmentCount, 4);
  const lines = out.hls.trim().split('\n');
  assert.equal(lines[0], '#EXTM3U');
  assert.ok(lines.includes('#EXT-X-VERSION:7'));
  assert.ok(lines.includes('#EXT-X-TARGETDURATION:5'));
  assert.ok(lines.includes('#EXT-X-MAP:URI="https://sp-ad-fa.audio.tidal.com/mediatracks/ABC/0.mp4?token=t1~x"'));
  const media = lines.filter((l) => l.startsWith('https://'));
  assert.deepEqual(media, [1, 2, 3, 4].map((n) => 'https://sp-ad-fa.audio.tidal.com/mediatracks/ABC/' + n + '.mp4?token=t1~x'));
  const durations = lines.filter((l) => l.startsWith('#EXTINF:'));
  assert.deepEqual(durations, ['#EXTINF:4.000,', '#EXTINF:4.000,', '#EXTINF:4.000,', '#EXTINF:4.007,']);
  assert.equal(lines[lines.length - 1], '#EXT-X-ENDLIST');
});

test('dashToHls decodes &amp; in attribute urls and rejects manifests without segments', () => {
  const out = dashToHls(dashXml.replace('token=t1~x', 'token=t1&amp;a=b'));
  assert.ok(out.hls.includes('?token=t1&a=b'));
  assert.throws(() => dashToHls('<MPD></MPD>'));
});

test('parsePlaybackInfo handles a DASH response', () => {
  const info = parsePlaybackInfo({ trackId: 317688866, audioQuality: 'HI_RES_LOSSLESS', bitDepth: 24, sampleRate: 96000, manifestMimeType: 'application/dash+xml', manifest: b64(dashXml) });
  assert.equal(info.kind, 'dash');
  assert.equal(info.trackId, '317688866');
  assert.equal(info.bitDepth, 24);
  assert.equal(info.sampleRate, 96000);
  assert.equal(info.encrypted, false);
  assert.match(info.hls, /#EXT-X-ENDLIST/);
});

test('parsePlaybackInfo handles a BTS response and flags encryption', () => {
  const bts = { mimeType: 'audio/mp4', codecs: 'mp4a.40.2', encryptionType: 'NONE', urls: ['https://amz-pr-fa.audio.tidal.com/abc.mp4?token=x'] };
  const info = parsePlaybackInfo({ trackId: 1, audioQuality: 'HIGH', manifestMimeType: 'application/vnd.tidal.bts', manifest: b64(JSON.stringify(bts)) });
  assert.deepEqual(info, { kind: 'bts', trackId: '1', audioQuality: 'HIGH', bitDepth: null, sampleRate: null, codecs: 'mp4a.40.2', url: bts.urls[0], encrypted: false });
  const enc = parsePlaybackInfo({ trackId: 1, audioQuality: 'HIGH', manifestMimeType: 'application/vnd.tidal.bts', manifest: b64(JSON.stringify({ ...bts, encryptionType: 'OLD_AES', keyId: 'k' })) });
  assert.equal(enc.encrypted, true);
});

test('parsePlaybackInfo throws on unknown manifest types', () => {
  assert.throws(() => parsePlaybackInfo({ trackId: 1, manifestMimeType: 'application/vnd.tidal.emu', manifest: b64('{}') }), /Unknown manifest type/);
});

test('real Tidal manifest parses to a long HLS playlist', () => {
  const real = fs.readFileSync(path.join(__dirname, 'fixtures/dash-manifest-real.xml'), 'utf8');
  const out = dashToHls(real);
  assert.ok(out.segmentCount > 10, 'segments: ' + out.segmentCount);
  assert.equal(out.codecs, 'flac');
  assert.ok(out.sampleRate >= 44100);
  assert.equal((out.hls.match(/^https:\/\//gm) || []).length, out.segmentCount);
});
