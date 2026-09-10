'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { applyUiConfigState } = require('../lib/uiconfig');

const en = require('../i18n/strings_en.json');
function template() {
  // simulate commandRouter.i18nJson: replace TRANSLATE.KEY with English strings
  const raw = fs.readFileSync(path.join(__dirname, '../UIConfig.json'), 'utf8').replace(/TRANSLATE\.([A-Z_]+)/g, (m, k) => en[k]);
  return JSON.parse(raw);
}
const byId = (conf, sectionId, itemId) => conf.sections.find((s) => s.id === sectionId).content.find((i) => i.id === itemId);

test('logged out: only the login button is visible', () => {
  const conf = applyUiConfigState(template(), { loggedIn: false, pendingLogin: null, quality: 'HI_RES_LOSSLESS', cacheMb: 1024, debug: false });
  assert.equal(byId(conf, 'account', 'login').hidden, false);
  assert.equal(byId(conf, 'account', 'login_code').hidden, true);
  assert.equal(byId(conf, 'account', 'login_cancel').hidden, true);
  assert.equal(byId(conf, 'account', 'logout').hidden, true);
});

test('pending login: code row shows the code and the open-link url, cancel visible', () => {
  const conf = applyUiConfigState(template(), { loggedIn: false, pendingLogin: { userCode: 'HLWFS', verificationUriComplete: 'link.tidal.com/HLWFS' }, quality: 'HIGH', cacheMb: 512, debug: true });
  const code = byId(conf, 'account', 'login_code');
  assert.equal(code.hidden, false);
  assert.equal(code.label, 'Open link.tidal.com/HLWFS and confirm code HLWFS');
  assert.equal(code.onClick.url, 'https://link.tidal.com/HLWFS');
  assert.equal(byId(conf, 'account', 'login').hidden, true);
  assert.equal(byId(conf, 'account', 'login_cancel').hidden, false);
});

test('logged in: logout row shows user and plan; playback values reflect config', () => {
  const conf = applyUiConfigState(template(), { loggedIn: true, username: 'me@example.com', plan: 'PREMIUM / HI_RES', pendingLogin: null, quality: 'HIGH', cacheMb: 512, debug: true });
  assert.equal(byId(conf, 'account', 'logout').hidden, false);
  assert.equal(byId(conf, 'account', 'logout').label, 'Logged in as me@example.com (PREMIUM / HI_RES)');
  assert.equal(byId(conf, 'account', 'login').hidden, true);
  assert.deepEqual(byId(conf, 'playback', 'quality').value, { value: 'HIGH', label: 'AAC 320 kbps' });
  assert.equal(byId(conf, 'playback', 'cache_mb').value, 512);
  assert.equal(byId(conf, 'diagnostics', 'debug').value, true);
});
