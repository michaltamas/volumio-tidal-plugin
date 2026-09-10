'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TidalApi, ApiError } = require('../lib/api');

function fakeAuth(overrides = {}) {
  return {
    token: 'AT',
    refreshed: 0,
    session: {},
    getAccessToken: async function () { return this.token; },
    refresh: async function () { this.refreshed++; this.token = 'AT2'; },
    getCountryCode: () => 'CZ',
    getUserId: () => '42',
    setSession: function (s) { Object.assign(this.session, s); },
    ...overrides,
  };
}

function fakeFetch(handlers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), headers: init.headers });
    const h = typeof handlers === 'function' ? handlers(String(url)) : handlers.shift();
    if (!h) throw new Error('unexpected fetch ' + url);
    return { status: h.status, ok: h.status >= 200 && h.status < 300, headers: { get: (k) => (h.headers || {})[k.toLowerCase()] }, json: async () => h.json };
  };
  fetch.calls = calls;
  return fetch;
}

test('get adds countryCode, params and headers and caches by default', async () => {
  const fetch = fakeFetch([{ status: 200, json: { id: 1 } }]);
  const api = new TidalApi({ auth: fakeAuth(), fetch, now: () => 0 });
  const a = await api.get('albums/1', { limit: 5 });
  const b = await api.get('albums/1', { limit: 5 });
  assert.deepEqual(a, { id: 1 });
  assert.equal(b, a);
  assert.equal(fetch.calls.length, 1);
  const url = new URL(fetch.calls[0].url);
  assert.equal(url.origin + url.pathname, 'https://api.tidal.com/v1/albums/1');
  assert.equal(url.searchParams.get('countryCode'), 'CZ');
  assert.equal(url.searchParams.get('limit'), '5');
  assert.equal(fetch.calls[0].headers.authorization, 'Bearer AT');
  assert.ok(fetch.calls[0].headers['x-tidal-client-version']);
});

test('ttl 0 bypasses the cache and an expired entry is refetched', async () => {
  let t = 0;
  const fetch = fakeFetch(() => ({ status: 200, json: { t } }));
  const api = new TidalApi({ auth: fakeAuth(), fetch, now: () => t, defaultTtl: 1000 });
  await api.get('x');
  await api.get('x', {}, { ttl: 0 });
  t = 2000;
  await api.get('x');
  assert.equal(fetch.calls.length, 3);
});

test('401 refreshes the token and retries once', async () => {
  const auth = fakeAuth();
  const fetch = fakeFetch([{ status: 401, json: {} }, { status: 200, json: { ok: true } }]);
  const api = new TidalApi({ auth, fetch, now: () => 0 });
  assert.deepEqual(await api.get('me'), { ok: true });
  assert.equal(auth.refreshed, 1);
  assert.equal(fetch.calls[1].headers.authorization, 'Bearer AT2');
});

test('429 waits for Retry-After (capped at 10 s) and retries once', async () => {
  const waits = [];
  const fetch = fakeFetch([{ status: 429, json: {}, headers: { 'retry-after': '30' } }, { status: 200, json: { ok: true } }]);
  const api = new TidalApi({ auth: fakeAuth(), fetch, now: () => 0, sleep: async (ms) => { waits.push(ms); } });
  assert.deepEqual(await api.get('search'), { ok: true });
  assert.deepEqual(waits, [10000]);
});

test('non-2xx throws ApiError with status and body', async () => {
  const fetch = fakeFetch([{ status: 404, json: { userMessage: 'gone' } }]);
  const api = new TidalApi({ auth: fakeAuth(), fetch, now: () => 0 });
  await assert.rejects(() => api.get('tracks/1'), (e) => e instanceof ApiError && e.status === 404 && e.body.userMessage === 'gone' && e.path === 'tracks/1');
});

test('getAll pages with offset/limit until totalNumberOfItems or max', async () => {
  const fetch = fakeFetch((url) => {
    const offset = Number(new URL(url).searchParams.get('offset'));
    const items = offset === 0 ? [1, 2] : offset === 2 ? [3, 4] : [5];
    return { status: 200, json: { items, totalNumberOfItems: 5 } };
  });
  const api = new TidalApi({ auth: fakeAuth(), fetch, now: () => 0 });
  assert.deepEqual(await api.getAll('users/42/favorites/tracks', {}, { pageSize: 2 }), [1, 2, 3, 4, 5]);
  assert.equal(fetch.calls.length, 3);
  assert.deepEqual(await api.getAll('users/42/favorites/tracks', {}, { pageSize: 2, max: 3, ttl: 0 }), [1, 2, 3]);
});

test('loadSession stores countryCode and loadSubscription stores a plan label', async () => {
  const auth = fakeAuth();
  const fetch = fakeFetch([
    { status: 200, json: { sessionId: 's', userId: 42, countryCode: 'SK' } },
    { status: 200, json: { subscription: { type: 'PREMIUM' }, highestSoundQuality: 'HI_RES' } },
  ]);
  const api = new TidalApi({ auth, fetch, now: () => 0 });
  await api.loadSession();
  await api.loadSubscription();
  assert.equal(auth.session.countryCode, 'SK');
  assert.equal(auth.session.plan, 'PREMIUM / HI_RES');
  assert.match(fetch.calls[1].url, /users\/42\/subscription/);
});

test('playbackInfo requests the given quality without caching', async () => {
  const fetch = fakeFetch(() => ({ status: 200, json: { manifest: 'x' } }));
  const api = new TidalApi({ auth: fakeAuth(), fetch, now: () => 0 });
  await api.playbackInfo('317688866', 'HI_RES_LOSSLESS');
  await api.playbackInfo('317688866', 'HI_RES_LOSSLESS');
  assert.equal(fetch.calls.length, 2);
  const url = new URL(fetch.calls[0].url);
  assert.match(url.pathname, /tracks\/317688866\/playbackinfopostpaywall$/);
  assert.equal(url.searchParams.get('audioquality'), 'HI_RES_LOSSLESS');
  assert.equal(url.searchParams.get('playbackmode'), 'STREAM');
  assert.equal(url.searchParams.get('assetpresentation'), 'FULL');
});
