'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

test('package.json declares a Volumio music_service plugin named tidal', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.equal(pkg.name, 'tidal');
  assert.equal(pkg.volumio_info.plugin_type, 'music_service');
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['kew', 'v-conf']);
});

test('sk and en translations have the same keys', () => {
  const en = JSON.parse(fs.readFileSync(path.join(root, 'i18n/strings_en.json'), 'utf8'));
  const sk = JSON.parse(fs.readFileSync(path.join(root, 'i18n/strings_sk.json'), 'utf8'));
  assert.deepEqual(Object.keys(sk).sort(), Object.keys(en).sort());
});

test('every TRANSLATE key in UIConfig.json exists in strings_en.json', () => {
  const en = JSON.parse(fs.readFileSync(path.join(root, 'i18n/strings_en.json'), 'utf8'));
  const ui = fs.readFileSync(path.join(root, 'UIConfig.json'), 'utf8');
  const keys = [...ui.matchAll(/TRANSLATE\.([A-Z_]+)/g)].map((m) => m[1]);
  for (const k of keys) assert.ok(en[k], 'missing translation ' + k);
});

test('install scripts end with the Volumio markers and are executable', () => {
  assert.match(fs.readFileSync(path.join(root, 'install.sh'), 'utf8'), /plugininstallend/);
  assert.match(fs.readFileSync(path.join(root, 'uninstall.sh'), 'utf8'), /pluginuninstallend/);
  assert.ok(fs.statSync(path.join(root, 'install.sh')).mode & 0o111);
  assert.ok(fs.statSync(path.join(root, 'uninstall.sh')).mode & 0o111);
});

test('index.js exports a constructor with the Volumio lifecycle methods', () => {
  const Ctrl = require(path.join(root, 'index.js'));
  for (const m of ['onVolumioStart', 'onStart', 'onStop', 'getUIConfig', 'getConfigurationFiles']) {
    assert.equal(typeof Ctrl.prototype[m], 'function', m);
  }
});
