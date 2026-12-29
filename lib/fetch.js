'use strict';

const https = require('https');

const TIMEOUT_MS = 30 * 1000;

// Volumio 3 runs Node 14, which has no built-in fetch. This covers only the part of the
// fetch API that auth.js and api.js use, so that the plugin needs no extra dependency.
function createFetch({ request = https.request, timeoutMs = TIMEOUT_MS } = {}) {
  return (url, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    // index.js recognises an unreachable Tidal by the word "fetch", as in Node's own error.
    const fail = (err) => reject(new Error('fetch failed: ' + err.message));
    const allHeaders = body === undefined ? headers : { ...headers, 'Content-Length': Buffer.byteLength(body) };
    const req = request(url, { method, headers: allHeaders }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('aborted', () => fail(new Error('connection closed early')));
      res.on('error', fail);
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({
          status: res.statusCode,
          ok: res.statusCode >= 200 && res.statusCode < 300,
          headers: { get: (name) => { const v = res.headers[name.toLowerCase()]; return v === undefined ? null : String(v); } },
          json: async () => JSON.parse(text),
        });
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('timeout')));
    req.on('error', fail);
    req.end(body);
  });
}

module.exports = { createFetch };
