'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const items = require('../lib/items');

const track = require('./fixtures/track.json');
const album = require('./fixtures/album.json');
const artist = require('./fixtures/artist.json');
const playlist = require('./fixtures/playlist.json');
const mix = require('./fixtures/mix.json');

test('imageUrl turns the uuid into the resources.tidal.com path', () => {
  assert.equal(items.imageUrl('910f856e-116e-45dd-9242-2dbaf9473722', 320), 'https://resources.tidal.com/images/910f856e/116e/45dd/9242/2dbaf9473722/320x320.jpg');
  assert.equal(items.imageUrl(null, 320), '');
});

test('trackItem maps a track to a Volumio song item', () => {
  assert.deepEqual(items.trackItem(track), {
    service: 'tidal',
    type: 'song',
    title: 'Aja',
    name: 'Aja',
    artist: 'Steely Dan, Guest',
    album: 'Aja',
    albumart: 'https://resources.tidal.com/images/910f856e/116e/45dd/9242/2dbaf9473722/320x320.jpg',
    uri: 'tidal:track:317688866',
    duration: 478,
    trackType: 'tidal',
    samplerate: 'HiRes',
  });
});

test('trackItem falls back to the given album and omits HiRes for plain tracks', () => {
  const plain = { ...track, mediaMetadata: { tags: ['LOSSLESS'] }, album: undefined };
  const item = items.trackItem(plain, { album });
  assert.equal(item.album, 'Minne');
  assert.equal(item.albumart, items.imageUrl(album.cover, 320));
  assert.equal(item.samplerate, undefined);
});

test('queueItem uses 640px artwork', () => {
  assert.equal(items.queueItem(track).albumart, items.imageUrl(track.album.cover, 640));
});

test('isPlayable rejects tracks that are not stream ready', () => {
  assert.equal(items.isPlayable(track), true);
  assert.equal(items.isPlayable({ ...track, streamReady: false }), false);
  assert.equal(items.isPlayable({ ...track, allowStreaming: false }), false);
});

test('albumItem, artistItem, playlistItem, mixItem', () => {
  assert.deepEqual(items.albumItem(album), {
    service: 'tidal', type: 'folder', title: 'Minne', artist: 'Holland Baroque', album: 'Minne', year: '2023',
    albumart: items.imageUrl(album.cover, 320), uri: 'tidal:album:306204975',
  });
  assert.deepEqual(items.artistItem(artist), {
    service: 'tidal', type: 'folder', title: 'Steely Dan', albumart: items.imageUrl(artist.picture, 320), uri: 'tidal:artist:10334',
  });
  assert.equal(items.artistItem({ id: 1, name: 'No Pic' }).icon, 'fa fa-user');
  assert.deepEqual(items.playlistItem(playlist), {
    service: 'tidal', type: 'playlist', title: 'Test SPDIF', albumart: items.imageUrl(playlist.squareImage, 320), uri: 'tidal:playlist:4437ff50-5233-4e2d-be7b-d558d6ef492b',
  });
  assert.equal(items.playlistItem({ ...playlist, squareImage: undefined }).albumart, items.imageUrl(playlist.image, 320));
  assert.deepEqual(items.mixItem(mix), {
    service: 'tidal', type: 'playlist', title: 'My Mix 1', artist: 'Steely Dan, Donald Fagen and more',
    albumart: 'https://resources.tidal.com/images/mix/medium.jpg', uri: 'tidal:mix:0123456789abcdef',
  });
});

test('categoryItem builds a streaming-category with a plugin icon', () => {
  assert.deepEqual(items.categoryItem({ title: 'My albums', section: 'albums', icon: 'album' }), {
    service: 'tidal', type: 'streaming-category', title: 'My albums', artist: '', album: '',
    albumart: '/albumart?sourceicon=music_service/tidal/icons/album.png', uri: 'tidal/my/albums',
  });
});
