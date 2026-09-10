'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const uris = require('../lib/uris');

test('parses root and collection sections', () => {
  assert.deepEqual(uris.parse('tidal'), { kind: 'root' });
  assert.deepEqual(uris.parse('tidal/my/albums'), { kind: 'my', section: 'albums' });
  assert.equal(uris.parse('tidal/my/videos'), null);
});

test('parses home rows with an encoded apiPath', () => {
  const uri = uris.build('home', 'pages/home/view-all?moduleId=abc&x=1');
  assert.equal(uri, 'tidal/home/pages%2Fhome%2Fview-all%3FmoduleId%3Dabc%26x%3D1');
  assert.deepEqual(uris.parse(uri), { kind: 'home', apiPath: 'pages/home/view-all?moduleId=abc&x=1' });
});

test('parses and builds colon ids', () => {
  assert.deepEqual(uris.parse('tidal:album:306204975'), { kind: 'album', id: '306204975' });
  assert.deepEqual(uris.parse('tidal:playlist:4437ff50-5233-4e2d-be7b-d558d6ef492b'), { kind: 'playlist', id: '4437ff50-5233-4e2d-be7b-d558d6ef492b' });
  assert.deepEqual(uris.parse('tidal:mix:0123abc'), { kind: 'mix', id: '0123abc' });
  assert.equal(uris.build('track', 123), 'tidal:track:123');
  assert.equal(uris.build('artist', '9'), 'tidal:artist:9');
});

test('rejects foreign or malformed uris', () => {
  assert.equal(uris.parse('spotify:track:1'), null);
  assert.equal(uris.parse('tidal:album:'), null);
  assert.equal(uris.parse('tidal:video:1'), null);
  assert.equal(uris.parse(undefined), null);
  assert.throws(() => uris.build('video', 1));
});
