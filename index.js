'use strict';

const libQ = require('kew');
const fs = require('fs');
const path = require('path');

const { TidalAuth, AuthError } = require('./lib/auth');
const { TidalApi } = require('./lib/api');
const { createFetch } = require('./lib/fetch');
const { TidalBrowser } = require('./lib/browse');
const { TrackCache } = require('./lib/cache');
const { TrackProxy } = require('./lib/proxy');
const { TidalPlayer, PlaybackError } = require('./lib/player');
const { applyUiConfigState } = require('./lib/uiconfig');

const SERVICE = 'tidal';
const SOURCE_NAME = 'Tidal';
const CACHE_DIR = '/data/tidal-cache';
const MIN_CACHE_MB = 256;
const MAX_CONSECUTIVE_FAILURES = 3;

module.exports = ControllerTidal;

function ControllerTidal(context) {
  this.context = context;
  this.commandRouter = context.coreCommand;
  this.logger = context.logger;
  this.configManager = context.configManager;
  this.pendingLogin = null;
  this.loginTimer = null;
  this.sourceAdded = false;
  this.failures = 0;
}

// ---------- helpers ----------

function toKew(promise) {
  const defer = libQ.defer();
  Promise.resolve(promise).then((v) => defer.resolve(v), (e) => defer.reject(e));
  return defer.promise;
}

ControllerTidal.prototype.log = function () {
  const self = this;
  return {
    info: (m) => self.logger.info('[tidal] ' + m),
    warn: (m) => self.logger.warn('[tidal] ' + m),
    error: (m) => self.logger.error('[tidal] ' + m),
    debug: (m) => { if (self.config.get('debug', false)) self.logger.info('[tidal] ' + m); },
  };
};

ControllerTidal.prototype.loadI18n = function () {
  const lang = this.commandRouter.sharedVars.get('language_code');
  this.i18nDefaults = JSON.parse(fs.readFileSync(path.join(__dirname, 'i18n/strings_en.json'), 'utf8'));
  try {
    this.i18nStrings = JSON.parse(fs.readFileSync(path.join(__dirname, 'i18n/strings_' + lang + '.json'), 'utf8'));
  } catch (e) {
    this.i18nStrings = this.i18nDefaults;
  }
};

ControllerTidal.prototype.t = function (key, vars) {
  let s = this.i18nStrings[key] !== undefined ? this.i18nStrings[key] : this.i18nDefaults[key];
  if (s === undefined) s = key;
  return String(s).replace(/\{(\w+)\}/g, (m, k) => (vars && vars[k] !== undefined ? vars[k] : m));
};

ControllerTidal.prototype.toast = function (type, key, vars) {
  this.commandRouter.pushToastMessage(type, SOURCE_NAME, this.t(key, vars));
};

ControllerTidal.prototype.configStore = function () {
  const config = this.config;
  return { get: (k, d) => config.get(k, d), set: (k, v) => config.set(k, v) };
};

// ---------- lifecycle ----------

ControllerTidal.prototype.onVolumioStart = function () {
  const configFile = this.commandRouter.pluginManager.getConfigurationFile(this.context, 'config.json');
  this.config = new (require('v-conf'))();
  this.config.loadFile(configFile);
  return libQ.resolve();
};

ControllerTidal.prototype.getConfigurationFiles = function () {
  return ['config.json'];
};

ControllerTidal.prototype.onStart = function () {
  const self = this;
  const log = self.log();
  const fetch = globalThis.fetch || createFetch(); // Volumio 3 runs Node 14, without fetch
  self.loadI18n();
  self.mpdPlugin = self.commandRouter.pluginManager.getPlugin('music_service', 'mpd');
  self.auth = new TidalAuth({ store: self.configStore(), fetch, logger: log });
  self.api = new TidalApi({ auth: self.auth, fetch, logger: log });
  self.browser = new TidalBrowser({ api: self.api, auth: self.auth, i18n: (k) => self.t(k), coreI18n: (k) => self.commandRouter.getI18nString(k), logger: log });
  self.cache = new TrackCache({ dir: CACHE_DIR, limitBytes: self.cacheLimitBytes(), logger: log });
  self.player = new TidalPlayer({
    api: self.api,
    mpd: self.mpdPlugin,
    proxy: null,
    cache: self.cache,
    setConsume: () => self.commandRouter.stateMachine.setConsumeUpdateService('mpd', true, false),
    getQuality: () => self.config.get('quality', 'HI_RES_LOSSLESS'),
    logger: log,
  });
  self.proxy = new TrackProxy({ port: Number(self.config.get('proxy_port', 7780)) || 7780, cache: self.cache, resolve: (id) => self.player.resolve(id), logger: log });
  self.player.proxy = self.proxy;

  return toKew((async () => {
    await self.cache.init();
    await self.proxy.start();
    if (self.auth.isLoggedIn()) {
      try {
        await self.api.loadSession();
        await self.api.loadSubscription();
        self.addSource();
      } catch (err) {
        if (err instanceof AuthError && err.code === 'invalid_grant') self.toast('error', 'ACCESS_REVOKED');
        else log.warn('Tidal session check failed, will retry on demand: ' + err.message);
        if (self.auth.isLoggedIn()) self.addSource();
      }
    }
  })());
};

ControllerTidal.prototype.onStop = function () {
  const self = this;
  self.cancelLogin(true);
  self.removeSource();
  const stopMpd = (async () => {
    const state = self.commandRouter.volumioGetState();
    if (state && state.service === SERVICE && self.player && self.player.currentTrackId()) {
      await self.player.stop().catch(() => {});
    }
  })();
  return toKew(stopMpd.then(() => (self.proxy ? self.proxy.stop() : null)).then(() => { if (self.player) self.player.reset(); }));
};

ControllerTidal.prototype.onRestart = function () {
  return libQ.resolve();
};

ControllerTidal.prototype.cacheLimitBytes = function () {
  const mb = Math.max(Number(this.config.get('cache_mb', 1024)) || 1024, MIN_CACHE_MB);
  return mb * 1024 * 1024;
};

// ---------- browse source ----------

ControllerTidal.prototype.addSource = function () {
  if (this.sourceAdded) return;
  this.commandRouter.volumioAddToBrowseSources({
    name: SOURCE_NAME,
    uri: 'tidal',
    plugin_type: 'music_service',
    plugin_name: SERVICE,
    albumart: '/albumart?sourceicon=music_service/tidal/tidal.png',
  });
  this.sourceAdded = true;
};

ControllerTidal.prototype.removeSource = function () {
  if (!this.sourceAdded) return;
  this.commandRouter.volumioRemoveToBrowseSources(SOURCE_NAME);
  this.sourceAdded = false;
};

// ---------- UI config ----------

ControllerTidal.prototype.uiState = function () {
  return {
    loggedIn: this.auth.isLoggedIn(),
    username: this.auth.getUsername(),
    plan: this.auth.getPlan(),
    pendingLogin: this.pendingLogin ? { userCode: this.pendingLogin.userCode, verificationUriComplete: this.pendingLogin.verificationUriComplete } : null,
    quality: this.config.get('quality', 'HI_RES_LOSSLESS'),
    cacheMb: Number(this.config.get('cache_mb', 1024)),
    debug: Boolean(this.config.get('debug', false)),
  };
};

ControllerTidal.prototype.getUIConfig = function () {
  const self = this;
  const lang = self.commandRouter.sharedVars.get('language_code');
  const defer = libQ.defer();
  self.commandRouter.i18nJson(path.join(__dirname, 'i18n/strings_' + lang + '.json'), path.join(__dirname, 'i18n/strings_en.json'), path.join(__dirname, 'UIConfig.json'))
    .then((conf) => defer.resolve(applyUiConfigState(conf, self.uiState())))
    .fail((err) => { self.log().error('getUIConfig failed: ' + err); defer.reject(new Error()); });
  return defer.promise;
};

ControllerTidal.prototype.pushUiConfig = function () {
  const self = this;
  self.getUIConfig().then((conf) => self.commandRouter.broadcastMessage('pushUiConfig', conf));
};

// ---------- login ----------

ControllerTidal.prototype.startLogin = function () {
  const self = this;
  const log = self.log();
  if (self.pendingLogin) return libQ.resolve();
  return toKew((async () => {
    let login;
    try {
      login = await self.auth.startDeviceLogin();
    } catch (err) {
      self.toast('error', 'LOGIN_FAILED', { error: err.message });
      return;
    }
    self.pendingLogin = { ...login, deadline: Date.now() + (login.expiresIn || 300) * 1000 };
    self.toast('info', 'LOGIN_CODE_TOAST', { code: login.userCode });
    self.pushUiConfig();
    const poll = async () => {
      if (!self.pendingLogin) return;
      if (Date.now() > self.pendingLogin.deadline) {
        self.pendingLogin = null;
        self.toast('warning', 'LOGIN_EXPIRED');
        self.pushUiConfig();
        return;
      }
      let result;
      try {
        result = await self.auth.pollDeviceToken(self.pendingLogin.deviceCode);
      } catch (err) {
        log.warn('login poll failed: ' + err.message);
        result = { status: 'pending' };
      }
      if (!self.pendingLogin) return;
      if (result.status === 'pending') {
        self.loginTimer = setTimeout(poll, (login.interval || 2) * 1000);
        return;
      }
      self.pendingLogin = null;
      if (result.status === 'ok') {
        await self.afterLogin();
      } else if (result.status === 'expired') {
        self.toast('warning', 'LOGIN_EXPIRED');
      } else {
        self.toast('error', 'LOGIN_FAILED', { error: result.error });
      }
      self.pushUiConfig();
    };
    self.loginTimer = setTimeout(poll, (login.interval || 2) * 1000);
  })());
};

ControllerTidal.prototype.afterLogin = async function () {
  const log = this.log();
  try {
    await this.api.loadSession();
    await this.api.loadSubscription();
  } catch (err) {
    log.warn('session details unavailable after login: ' + err.message);
  }
  this.api.flushCache();
  this.addSource();
  this.toast('success', 'LOGIN_SUCCESSFUL', { user: this.auth.getUsername() });
};

ControllerTidal.prototype.cancelLogin = function (silent) {
  if (this.loginTimer) clearTimeout(this.loginTimer);
  this.loginTimer = null;
  const had = Boolean(this.pendingLogin);
  this.pendingLogin = null;
  if (had && !silent) {
    this.toast('info', 'LOGIN_CANCELLED');
    this.pushUiConfig();
  }
  return libQ.resolve();
};

ControllerTidal.prototype.logout = function () {
  const self = this;
  return toKew((async () => {
    const state = self.commandRouter.volumioGetState();
    if (state && state.service === SERVICE) await self.player.stop().catch(() => {});
    self.player.reset();
    self.auth.logout();
    self.api.flushCache();
    self.removeSource();
    self.toast('success', 'LOGOUT_SUCCESSFUL');
    self.pushUiConfig();
  })());
};

ControllerTidal.prototype.handleAuthFailure = function (err) {
  if (err instanceof AuthError && err.code === 'invalid_grant') {
    this.removeSource();
    this.toast('error', 'ACCESS_REVOKED');
    this.pushUiConfig();
    return true;
  }
  return false;
};

// ---------- settings ----------

ControllerTidal.prototype.saveSettings = function (data) {
  const self = this;
  const quality = data && data.quality && data.quality.value ? data.quality.value : 'HI_RES_LOSSLESS';
  self.config.set('quality', quality === 'HIGH' ? 'HIGH' : 'HI_RES_LOSSLESS');
  const mb = Math.max(parseInt(data && data.cache_mb, 10) || 1024, MIN_CACHE_MB);
  self.config.set('cache_mb', mb);
  self.player.pending.clear();
  return toKew(self.cache.setLimit(self.cacheLimitBytes()).then(() => {
    self.toast('success', 'SETTINGS_SAVED');
    self.pushUiConfig();
  }));
};

ControllerTidal.prototype.saveDiagnostics = function (data) {
  this.config.set('debug', Boolean(data && data.debug));
  this.toast('success', 'SETTINGS_SAVED');
  return libQ.resolve();
};

ControllerTidal.prototype.clearCache = function () {
  const self = this;
  // Only the track actually playing is spared; a track merely left over from an earlier
  // session must go, or "clear cache" would quietly keep the largest file on disk.
  const state = self.commandRouter.volumioGetState();
  const playing = state && state.service === SERVICE && state.status === 'play' ? self.player.currentTrackId() : null;
  const protect = playing ? [playing] : [];
  return toKew(self.cache.clear({ protect }).then(() => self.toast('success', 'CACHE_CLEARED')));
};

// ---------- browsing ----------

// A rejected browse promise leaves the UI waiting forever, so failures resolve to an
// empty result after a toast explaining what went wrong.
ControllerTidal.prototype.wrapBrowse = function (promise, fallback) {
  const self = this;
  return toKew(promise.catch((err) => {
    if (!self.handleAuthFailure(err)) {
      self.log().error('browse failed: ' + (err && err.message));
      const detail = err && err.body && err.body.userMessage ? err.body.userMessage : (err && err.message) || 'unknown';
      self.toast('error', err && err.status === undefined && /fetch/i.test(err.message || '') ? 'TIDAL_UNREACHABLE' : 'TIDAL_ERROR', { error: detail });
    }
    return fallback;
  }));
};

const EMPTY_NAV = () => ({ navigation: { prev: { uri: 'tidal' }, lists: [] } });

ControllerTidal.prototype.handleBrowseUri = function (uri) {
  return this.wrapBrowse(this.browser.browse(uri), EMPTY_NAV());
};

ControllerTidal.prototype.explodeUri = function (uri) {
  return this.wrapBrowse(this.browser.explode(uri), []);
};

ControllerTidal.prototype.search = function (query) {
  return this.wrapBrowse(this.browser.search(query), []);
};

ControllerTidal.prototype.goto = function (data) {
  return this.wrapBrowse(this.browser.goto(data), EMPTY_NAV());
};

// ---------- playback ----------

ControllerTidal.prototype.clearAddPlayTrack = function (track) {
  const self = this;
  return toKew((async () => {
    try {
      await self.player.clearAddPlayTrack(track);
      self.failures = 0;
    } catch (err) {
      if (self.handleAuthFailure(err)) return;
      const reason = err instanceof PlaybackError ? err.reason || err.code : (err && err.message) || 'unknown';
      self.log().warn('cannot play ' + (track && track.uri) + ': ' + reason);
      self.toast('error', 'TRACK_NOT_AVAILABLE', { reason });
      self.failures += 1;
      if (self.failures >= MAX_CONSECUTIVE_FAILURES) {
        self.failures = 0;
        self.commandRouter.volumioStop();
      } else {
        self.commandRouter.volumioNext();
      }
    }
  })());
};

ControllerTidal.prototype.prefetch = function (track) {
  return toKew(this.player.prefetch(track));
};

ControllerTidal.prototype.seek = function (ms) {
  const self = this;
  return toKew(self.player.seek(ms).catch((err) => {
    if (err instanceof PlaybackError && err.code === 'still_downloading') self.toast('info', 'TRACK_STILL_DOWNLOADING');
    else self.log().warn('seek failed: ' + (err && err.message));
  }));
};

// In consume mode the core delegates next/previous to the service. MPD only holds the
// current (and maybe prefetched) track, so move the Volumio queue the way the core does
// for non-consume services: stop, pick the index, play, refresh the track block.
ControllerTidal.prototype.jump = function (direction) {
  const sm = this.commandRouter.stateMachine;
  return toKew(Promise.resolve(sm.stop()).then(() => {
    if (direction > 0) sm.currentPosition = sm.getNextIndex();
    else if (sm.currentRandom) sm.currentPosition = sm.randomQueue.prev();
    else sm.currentPosition = Math.max((sm.currentPosition || 0) - 1, 0);
    return sm.play();
  }).then(() => sm.updateTrackBlock()));
};

ControllerTidal.prototype.next = function () { return this.jump(1); };
ControllerTidal.prototype.previous = function () { return this.jump(-1); };

ControllerTidal.prototype.pause = function () { return toKew(this.player.pause()); };
ControllerTidal.prototype.resume = function () { return toKew(this.player.resume()); };
ControllerTidal.prototype.stop = function () { return toKew(this.player.stop()); };

ControllerTidal.prototype.getState = function () {
  return { status: 'stop', service: SERVICE };
};
