'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { TidalAuth, AuthError, DEVICE_CLIENT } = require('../lib/auth');

function memStore(initial = {}) {
  const data = { ...initial };
  return { data, get: (k, d) => (k in data ? data[k] : d), set: (k, v) => { data[k] = v; } };
}

function fakeFetch(handlers) {
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url: String(url), body: Object.fromEntries(new URLSearchParams(init.body)) });
    const h = handlers.shift();
    if (!h) throw new Error('unexpected fetch ' + url);
    return { status: h.status, ok: h.status >= 200 && h.status < 300, json: async () => h.json };
  };
  fetch.calls = calls;
  return fetch;
}

test('startDeviceLogin posts the client id and returns the code details', async () => {
  const fetch = fakeFetch([{ status: 200, json: { deviceCode: 'dc', userCode: 'ABCDE', verificationUri: 'link.tidal.com', verificationUriComplete: 'link.tidal.com/ABCDE', expiresIn: 300, interval: 2 } }]);
  const auth = new TidalAuth({ store: memStore(), fetch, now: () => 0 });
  const login = await auth.startDeviceLogin();
  assert.equal(fetch.calls[0].url, 'https://auth.tidal.com/v1/oauth2/device_authorization');
  assert.equal(fetch.calls[0].body.client_id, DEVICE_CLIENT.id);
  assert.deepEqual(login, { deviceCode: 'dc', userCode: 'ABCDE', verificationUri: 'link.tidal.com', verificationUriComplete: 'link.tidal.com/ABCDE', expiresIn: 300, interval: 2 });
});

test('pollDeviceToken reports pending, then saves tokens on success', async () => {
  const store = memStore();
  const fetch = fakeFetch([
    { status: 400, json: { error: 'authorization_pending' } },
    { status: 200, json: { access_token: 'AT', refresh_token: 'RT', expires_in: 14400, token_type: 'Bearer', user: { userId: 197082041, username: 'me@example.com', countryCode: 'CZ' } } },
  ]);
  const auth = new TidalAuth({ store, fetch, now: () => 1000 });
  assert.deepEqual(await auth.pollDeviceToken('dc'), { status: 'pending' });
  assert.deepEqual(await auth.pollDeviceToken('dc'), { status: 'ok' });
  assert.equal(fetch.calls[1].body.grant_type, 'urn:ietf:params:oauth:grant-type:device_code');
  assert.equal(fetch.calls[1].body.device_code, 'dc');
  assert.equal(store.data.access_token, 'AT');
  assert.equal(store.data.refresh_token, 'RT');
  assert.equal(store.data.expires_at, 1000 + 14400 * 1000);
  assert.equal(store.data.user_id, '197082041');
  assert.equal(store.data.country_code, 'CZ');
  assert.equal(auth.isLoggedIn(), true);
});

test('pollDeviceToken maps expired_token and other errors', async () => {
  const fetch = fakeFetch([{ status: 400, json: { error: 'expired_token' } }, { status: 500, json: {} }]);
  const auth = new TidalAuth({ store: memStore(), fetch, now: () => 0 });
  assert.deepEqual(await auth.pollDeviceToken('dc'), { status: 'expired' });
  assert.deepEqual(await auth.pollDeviceToken('dc'), { status: 'error', error: 'HTTP 500' });
});

test('getAccessToken refreshes when the token expires within five minutes', async () => {
  const store = memStore({ access_token: 'OLD', refresh_token: 'RT', expires_at: 10 * 60 * 1000 });
  const fetch = fakeFetch([{ status: 200, json: { access_token: 'NEW', expires_in: 14400 } }]);
  const auth = new TidalAuth({ store, fetch, now: () => 6 * 60 * 1000 });
  assert.equal(await auth.getAccessToken(), 'NEW');
  assert.equal(fetch.calls[0].body.grant_type, 'refresh_token');
  assert.equal(fetch.calls[0].body.refresh_token, 'RT');
  assert.equal(fetch.calls[0].body.client_secret, DEVICE_CLIENT.secret);
  assert.equal(store.data.refresh_token, 'RT', 'refresh token is kept when Tidal does not rotate it');
});

test('getAccessToken returns the current token when it is still fresh', async () => {
  const store = memStore({ access_token: 'AT', refresh_token: 'RT', expires_at: 60 * 60 * 1000 });
  const fetch = fakeFetch([]);
  const auth = new TidalAuth({ store, fetch, now: () => 0 });
  assert.equal(await auth.getAccessToken(), 'AT');
  assert.equal(fetch.calls.length, 0);
});

test('refresh with invalid_grant logs out and throws AuthError invalid_grant', async () => {
  const store = memStore({ access_token: 'AT', refresh_token: 'RT', expires_at: 0, user_id: '1', username: 'u' });
  const fetch = fakeFetch([{ status: 400, json: { error: 'invalid_grant', error_description: 'revoked' } }]);
  const auth = new TidalAuth({ store, fetch, now: () => 0 });
  await assert.rejects(() => auth.getAccessToken(), (e) => e instanceof AuthError && e.code === 'invalid_grant');
  assert.equal(auth.isLoggedIn(), false);
  assert.equal(store.data.refresh_token, '');
  assert.equal(store.data.user_id, '');
});

test('refresh with a server error keeps the session and throws refresh_failed', async () => {
  const store = memStore({ access_token: 'AT', refresh_token: 'RT', expires_at: 0 });
  const fetch = fakeFetch([{ status: 503, json: {} }]);
  const auth = new TidalAuth({ store, fetch, now: () => 0 });
  await assert.rejects(() => auth.getAccessToken(), (e) => e.code === 'refresh_failed');
  assert.equal(auth.isLoggedIn(), true);
});

test('getAccessToken when logged out throws not_logged_in', async () => {
  const auth = new TidalAuth({ store: memStore(), fetch: fakeFetch([]), now: () => 0 });
  await assert.rejects(() => auth.getAccessToken(), (e) => e.code === 'not_logged_in');
});
