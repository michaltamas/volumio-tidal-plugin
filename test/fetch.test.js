'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createFetch } = require('../lib/fetch');
const { TidalApi } = require('../lib/api');

async function withServer(handler, run) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await run('http://127.0.0.1:' + server.address().port);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const close = { connection: 'close' };

test('createFetch sends a form body and parses the JSON answer', async () => {
  let seen;
  await withServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      seen = { method: req.method, type: req.headers['content-type'], length: req.headers['content-length'], body };
      res.writeHead(200, close);
      res.end('{"name":"Beyonc\u00e9"}');
    });
  }, async (base) => {
    const res = await createFetch({ request: http.request })(base + '/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'a=\u00e9' });
    assert.equal(res.status, 200);
    assert.equal(res.ok, true);
    assert.deepEqual(await res.json(), { name: 'Beyonc\u00e9' });
  });
  assert.deepEqual(seen, { method: 'POST', type: 'application/x-www-form-urlencoded', length: '4', body: 'a=\u00e9' });
});

test('createFetch reports HTTP errors through status, ok and headers', async () => {
  await withServer((req, res) => {
    res.writeHead(429, { ...close, 'Retry-After': '7' });
    res.end('not json');
  }, async (base) => {
    const res = await createFetch({ request: http.request })(new URL(base + '/x'));
    assert.equal(res.status, 429);
    assert.equal(res.ok, false);
    assert.equal(res.headers.get('Retry-After'), '7');
    assert.equal(res.headers.get('x-missing'), null);
    await assert.rejects(res.json(), SyntaxError);
  });
});

test('createFetch rejects with a "fetch failed" error when the server cannot be reached', async () => {
  let base;
  await withServer(() => {}, async (b) => { base = b; });
  await assert.rejects(createFetch({ request: http.request })(base), /fetch failed/);
});

test('createFetch rejects when the server does not answer in time', async () => {
  await withServer(() => {}, async (base) => {
    await assert.rejects(createFetch({ request: http.request, timeoutMs: 50 })(base), /fetch failed: timeout/);
  });
});

test('createFetch rejects when the connection drops in the middle of the answer', async () => {
  await withServer((req, res) => {
    res.writeHead(200, { ...close, 'Content-Length': '100' });
    res.write('{"a":');
    setTimeout(() => res.destroy(), 20);
  }, async (base) => {
    await assert.rejects(createFetch({ request: http.request })(base), /fetch failed/);
  });
});

test('TidalApi works on top of createFetch', async () => {
  let seen;
  await withServer((req, res) => {
    seen = { url: req.url, authorization: req.headers.authorization };
    res.writeHead(200, close);
    res.end('{"countryCode":"SK"}');
  }, async (base) => {
    const auth = { getAccessToken: async () => 'at', getCountryCode: () => 'SK' };
    const fetch = createFetch({ request: (url, options, cb) => http.request(base + url.pathname + url.search, options, cb) });
    assert.deepEqual(await new TidalApi({ auth, fetch }).get('sessions'), { countryCode: 'SK' });
  });
  assert.deepEqual(seen, { url: '/v1/sessions?countryCode=SK', authorization: 'Bearer at' });
});
