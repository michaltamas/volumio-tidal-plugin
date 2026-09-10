'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TidalBrowser } = require('../lib/browse');
const items = require('../lib/items');

const home = require('./fixtures/home.json');
const track = require('./fixtures/track.json');
const album = require('./fixtures/album.json');
const artist = require('./fixtures/artist.json');
const playlist = require('./fixtures/playlist.json');
const mix = require('./fixtures/mix.json');

const en = require('../i18n/strings_en.json');
const i18n = (k) => en[k] || k;

// routes: array of [regex, handler(params) -> body | Error]
function fakeApi(routes) {
  const calls = [];
  const find = (path) => {
    const r = routes.find(([re]) => re.test(path));
    if (!r) throw new Error('no fake route for ' + path);
    return r[1];
  };
  return {
    calls,
    async get(path, params = {}) {
      calls.push({ path, params });
      const out = find(path)(params, path);
      if (out instanceof Error) throw out;
      return out;
    },
    async getAll(path, params = {}, opts = {}) {
      calls.push({ path, params, opts, all: true });
      const out = find(path)(params, path);
      if (out instanceof Error) throw out;
      return out.items;
    },
  };
}
const auth = { getUserId: () => '42' };
function apiError(status) { const e = new Error('api ' + status); e.status = status; return e; }

test('root lists the collection categories and up to four mapped home rows', async () => {
  const api = fakeApi([[/^pages\/home$/, () => home]]);
  const b = new TidalBrowser({ api, auth, i18n });
  const res = await b.browse('tidal');
  const lists = res.navigation.lists;
  assert.equal(lists[0].title, 'My collection');
  assert.deepEqual(lists[0].items.map((i) => i.uri), ['tidal/my/playlists', 'tidal/my/albums', 'tidal/my/tracks', 'tidal/my/artists', 'tidal/my/mixes']);
  assert.deepEqual(lists.slice(1).map((l) => l.title), ['New Albums', 'New Tracks', 'Mixes for you', 'From our editors']);
  const albums = lists[1].items;
  assert.equal(albums.length, 3, 'two albums plus show-more');
  assert.equal(albums[2].uri, 'tidal/home/pages%2Fhome%2Fview-all%3FmoduleId%3Dabc');
  assert.equal(albums[2].title, 'Show more…');
  assert.equal(lists[2].items.length, 1, 'non-streamable track dropped');
  assert.equal(lists[3].items[0].uri, 'tidal:mix:m1');
  assert.equal(api.calls[0].params.deviceType, 'BROWSER');
});

test('root still works when the home page fails', async () => {
  const api = fakeApi([[/^pages\/home$/, () => apiError(500)]]);
  const res = await new TidalBrowser({ api, auth, i18n, logger: { warn() {}, error() {}, info() {} } }).browse('tidal');
  assert.equal(res.navigation.lists.length, 1);
});

test('home show-more lists every item of the first mapped module', async () => {
  const page = { rows: [{ modules: [{ type: 'ALBUM_LIST', title: 'All', pagedList: { items: [album, { ...album, id: 7 }] } }] }] };
  const api = fakeApi([[/^pages\/home\/view-all/, () => page]]);
  const res = await new TidalBrowser({ api, auth, i18n }).browse('tidal/home/pages%2Fhome%2Fview-all%3FmoduleId%3Dabc');
  assert.equal(api.calls[0].path, 'pages/home/view-all?moduleId=abc');
  assert.deepEqual(res.navigation.lists[0].items.map((i) => i.uri), ['tidal:album:306204975', 'tidal:album:7']);
  assert.equal(res.navigation.prev.uri, 'tidal');
});

test('my collection sections map favourites, playlists and mixes', async () => {
  const api = fakeApi([
    [/^users\/42\/favorites\/albums$/, () => ({ items: [{ created: 'x', item: album }] })],
    [/^users\/42\/favorites\/tracks$/, () => ({ items: [{ item: track }, { item: { ...track, id: 2, streamReady: false } }] })],
    [/^users\/42\/favorites\/artists$/, () => ({ items: [{ item: artist }] })],
    [/^users\/42\/playlistsAndFavoritePlaylists$/, () => ({ items: [{ type: 'USER_CREATED', playlist }] })],
    [/^pages\/my_collection_my_mixes$/, () => ({ rows: [{ modules: [{ type: 'MIX_LIST', pagedList: { items: [mix] } }] }] })],
  ]);
  const b = new TidalBrowser({ api, auth, i18n });
  assert.deepEqual((await b.browse('tidal/my/albums')).navigation.lists[0].items[0], items.albumItem(album));
  assert.deepEqual((await b.browse('tidal/my/tracks')).navigation.lists[0].items.map((i) => i.uri), ['tidal:track:317688866']);
  assert.deepEqual((await b.browse('tidal/my/artists')).navigation.lists[0].items[0], items.artistItem(artist));
  assert.deepEqual((await b.browse('tidal/my/playlists')).navigation.lists[0].items[0], items.playlistItem(playlist));
  assert.deepEqual((await b.browse('tidal/my/mixes')).navigation.lists[0].items[0], items.mixItem(mix));
  const fav = api.calls.find((c) => c.path === 'users/42/favorites/albums');
  assert.deepEqual(fav.params, { order: 'DATE', orderDirection: 'DESC' });
  assert.ok(fav.all, 'favourites are paged with getAll');
  const pl = api.calls.find((c) => c.path === 'users/42/playlistsAndFavoritePlaylists');
  assert.equal(pl.opts.pageSize, 50, 'Tidal caps this endpoint at 50 per page');
});

test('album page lists tracks with album fallback and navigation.info', async () => {
  const api = fakeApi([
    [/^albums\/306204975$/, () => album],
    [/^albums\/306204975\/tracks$/, () => ({ items: [{ ...track, album: undefined }] })],
  ]);
  const res = await new TidalBrowser({ api, auth, i18n }).browse('tidal:album:306204975');
  const list = res.navigation.lists[0];
  assert.deepEqual(list.availableListViews, ['list']);
  assert.equal(list.items[0].album, 'Minne');
  assert.equal(list.items[0].albumart, items.imageUrl(album.cover, 320));
  assert.equal(res.navigation.info.uri, 'tidal:album:306204975');
  assert.equal(res.navigation.info.service, 'tidal');
  assert.equal(res.navigation.info.title, 'Minne');
  assert.equal(res.navigation.info.artist, 'Holland Baroque');
});

test('artist page has top tracks, albums, EPs and similar artists; similar 404 is tolerated', async () => {
  const api = fakeApi([
    [/^artists\/10334$/, () => artist],
    [/^artists\/10334\/toptracks$/, () => ({ items: [track] })],
    [/^artists\/10334\/albums$/, (p) => ({ items: p.filter === 'EPSANDSINGLES' ? [{ ...album, id: 9, title: 'EP' }] : [album] })],
    [/^artists\/10334\/similar$/, () => apiError(404)],
  ]);
  const res = await new TidalBrowser({ api, auth, i18n, logger: { warn() {}, error() {}, info() {} } }).browse('tidal:artist:10334');
  assert.deepEqual(res.navigation.lists.map((l) => l.title), ['Top tracks', 'Albums', 'EPs & singles']);
  assert.equal(res.navigation.lists[2].items[0].title, 'EP');
  assert.equal(res.navigation.info.title, 'Steely Dan');
  assert.equal(res.navigation.info.uri, 'tidal:artist:10334');
});

test('playlist and mix pages list playable tracks', async () => {
  const api = fakeApi([
    [/^playlists\/4437ff50-5233-4e2d-be7b-d558d6ef492b$/, () => playlist],
    [/^playlists\/4437ff50-5233-4e2d-be7b-d558d6ef492b\/tracks$/, () => ({ items: [track, { ...track, id: 3, allowStreaming: false }] })],
    [/^pages\/mix$/, (p) => ({ title: 'Mix ' + p.mixId, rows: [{ modules: [{ type: 'MIX_HEADER' }] }, { modules: [{ type: 'TRACK_LIST', pagedList: { items: [track] } }] }] })],
  ]);
  const b = new TidalBrowser({ api, auth, i18n });
  const pl = await b.browse('tidal:playlist:4437ff50-5233-4e2d-be7b-d558d6ef492b');
  assert.deepEqual(pl.navigation.lists[0].items.map((i) => i.uri), ['tidal:track:317688866']);
  assert.equal(pl.navigation.info.title, 'Test SPDIF');
  const mx = await b.browse('tidal:mix:m1');
  assert.equal(mx.navigation.lists[0].items[0].uri, 'tidal:track:317688866');
  assert.equal(mx.navigation.info.title, 'Mix m1');
});

test('search returns one list per non-empty category with Tidal-prefixed titles', async () => {
  const api = fakeApi([[/^search$/, () => ({ artists: { items: [artist] }, albums: { items: [album] }, playlists: { items: [] }, tracks: { items: [track] } })]]);
  const coreI18n = (k) => ({ 'COMMON.SEARCH_ARTIST_SECTION': 'Artists', 'COMMON.SEARCH_ALBUM_SECTION': 'Albums', 'COMMON.PLAYLISTS': 'Playlists', 'COMMON.TRACKS': 'Tracks' }[k]);
  const lists = await new TidalBrowser({ api, auth, i18n, coreI18n }).search({ value: 'steely' });
  assert.deepEqual(lists.map((l) => l.title), ['Tidal Artists', 'Tidal Albums', 'Tidal Tracks']);
  assert.deepEqual(api.calls[0].params, { query: 'steely', types: 'ARTISTS,ALBUMS,PLAYLISTS,TRACKS', limit: 20 });
  assert.deepEqual(lists[2].availableListViews, ['list']);
});

test('explode returns 640px queue items for track, album, playlist, mix, artist and my tracks', async () => {
  const api = fakeApi([
    [/^tracks\/317688866$/, () => track],
    [/^albums\/306204975$/, () => album],
    [/^albums\/306204975\/tracks$/, () => ({ items: [{ ...track, album: undefined }] })],
    [/^playlists\/p1\/tracks$/, () => ({ items: [track] })],
    [/^pages\/mix$/, () => ({ rows: [{ modules: [{ type: 'TRACK_LIST', pagedList: { items: [track] } }] }] })],
    [/^artists\/10334\/toptracks$/, () => ({ items: [track] })],
    [/^users\/42\/favorites\/tracks$/, () => ({ items: [{ item: track }] })],
  ]);
  const b = new TidalBrowser({ api, auth, i18n });
  const single = await b.explode('tidal:track:317688866');
  assert.deepEqual(single, [items.queueItem(track)]);
  const fromAlbum = await b.explode('tidal:album:306204975');
  assert.equal(fromAlbum[0].album, 'Minne');
  assert.equal(fromAlbum[0].albumart, items.imageUrl(album.cover, 640));
  assert.equal((await b.explode('tidal:playlist:p1')).length, 1);
  assert.equal((await b.explode('tidal:mix:m1')).length, 1);
  assert.equal((await b.explode('tidal:artist:10334')).length, 1);
  assert.equal((await b.explode('tidal/my/tracks')).length, 1);
  assert.deepEqual(await b.explode('spotify:track:1'), []);
});

test('goto searches by name and opens the first hit', async () => {
  const api = fakeApi([
    [/^search$/, (p) => (p.types === 'ARTISTS' ? { artists: { items: [artist] } } : { albums: { items: [album] } })],
    [/^artists\/10334$/, () => artist],
    [/^artists\/10334\//, () => ({ items: [] })],
  ]);
  const res = await new TidalBrowser({ api, auth, i18n }).goto({ type: 'artist', value: 'Steely Dan' });
  assert.equal(res.navigation.info.uri, 'tidal:artist:10334');
  assert.deepEqual(api.calls[0].params, { query: 'Steely Dan', types: 'ARTISTS', limit: 1 });
});
