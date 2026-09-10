'use strict';

function find(conf, sectionId, itemId) {
  const section = (conf.sections || []).find((s) => s.id === sectionId);
  return section ? (section.content || []).find((i) => i.id === itemId) : undefined;
}

function fill(text, vars) {
  return String(text).replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined ? vars[k] : m));
}

function applyUiConfigState(conf, state) {
  const login = find(conf, 'account', 'login');
  const code = find(conf, 'account', 'login_code');
  const cancel = find(conf, 'account', 'login_cancel');
  const logout = find(conf, 'account', 'logout');
  const pending = state.pendingLogin;

  if (login) login.hidden = Boolean(state.loggedIn || pending);
  if (code) {
    code.hidden = !pending;
    if (pending) {
      code.label = fill(code.label, { code: pending.userCode });
      code.description = fill(code.description || '', { code: pending.userCode });
      code.onClick = { type: 'openUrl', url: 'https://' + String(pending.verificationUriComplete).replace(/^https?:\/\//, '') };
    }
  }
  if (cancel) cancel.hidden = !pending;
  if (logout) {
    logout.hidden = !state.loggedIn;
    if (state.loggedIn) logout.label = fill(logout.label, { user: state.username || '', plan: state.plan || '' });
  }

  const quality = find(conf, 'playback', 'quality');
  if (quality) {
    const opt = (quality.options || []).find((o) => o.value === state.quality) || quality.options[0];
    quality.value = { value: opt.value, label: opt.label };
  }
  const cacheMb = find(conf, 'playback', 'cache_mb');
  if (cacheMb) cacheMb.value = state.cacheMb;
  const debug = find(conf, 'diagnostics', 'debug');
  if (debug) debug.value = Boolean(state.debug);
  return conf;
}

module.exports = { applyUiConfigState };
