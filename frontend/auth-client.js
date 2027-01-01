'use strict';

// frontend/auth-client.js — الدخول والجلسة حسب auth.js الحقيقي:
//   GET  /auth/config                        -> { ok, googleClientId, authMode:'cookie', login:true }
//   POST /auth/login    { username, password } -> { ok, token, user }   ✅ USERNAME_LOGIN
//   POST /auth/google    { credential }       -> { ok, token, user }
//   GET  /auth/me                            -> { ok, user }
//   POST /auth/logout                         -> { ok }
//   POST /auth/profile   { name, color }      -> { ok, user }
//   POST /auth/ws-ticket                      -> { ok, ticket, expiresIn:60 }
// الكوكي اسمه cafe_session (HttpOnly, SameSite=Lax) والسيرفر يقبل Bearer كذلك.

var Auth = (function () {
  var API_ORIGIN = 'https://api.signalforce.si';
  var TOKEN_KEY = 'cafe_token';

  var config = { googleClientId: null };

  function getToken() {
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function setToken(t) {
    try {
      if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY);
    } catch (e) { /* private mode */ }
  }

  // كل الطلبات بـ credentials:'include' + Bearer إذا موجود (readToken الحقيقي: كوكي أولاً ثم Bearer)
  async function request(path, opts) {
    opts = opts || {};
    var headers = { 'Accept': 'application/json' };
    if (opts.body !== undefined && opts.body !== null) headers['Content-Type'] = 'application/json';
    var t = getToken();
    if (t) headers['Authorization'] = 'Bearer ' + t;
    var res;
    try {
      res = await fetch(API_ORIGIN + path, {
        method: opts.method || 'GET',
        headers: headers,
        credentials: 'include',
        body: opts.body !== undefined && opts.body !== null ? JSON.stringify(opts.body) : undefined
      });
    } catch (e) {
      return { ok: false, status: 0, data: null, error: 'network_error', network: true };
    }
    var data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    return { ok: res.ok, status: res.status, data: data };
  }

  async function init() {
    var r = await request('/auth/config');
    if (r.ok && r.data && r.data.ok) {
      config.googleClientId = r.data.googleClientId ? String(r.data.googleClientId) : null;
      config.login = r.data.login === true;
    }
    return r;
  }

  async function restore() {
    var r = await request('/auth/me');
    if (r.ok && r.data && r.data.ok && r.data.user) return r.data.user;
    // إذا الكوكي مات و الـ token راجع 401 نمسحوه
    if (r.status === 401) setToken('');
    return null;
  }

  async function google(credential) {
    var r = await request('/auth/google', { method: 'POST', body: { credential: credential } });
    if (r.ok && r.data && r.data.ok) {
      if (r.data.token) setToken(r.data.token);
      return r.data.user || null;
    }
    var code = (r.data && r.data.error) || ('http_' + r.status);
    var e = new Error(code);
    e.code = code;
    throw e;
  }

  // ✅ USERNAME_LOGIN — دخول بـ username + password
  async function login(username, password) {
    var r = await request('/auth/login', { method: 'POST', body: { username: username, password: password } });
    if (r.ok && r.data && r.data.ok) {
      if (r.data.token) setToken(r.data.token);
      return r.data.user || null;
    }
    var code = (r.data && r.data.error) || ('http_' + r.status);
    var e = new Error(code);
    e.code = code;
    throw e;
  }

  async function logout() {
    setToken('');
    return request('/auth/logout', { method: 'POST', body: {} });
  }

  async function profile(name, color) {
    return request('/auth/profile', { method: 'POST', body: { name: name, color: color } });
  }

  async function wsTicket() {
    var r = await request('/auth/ws-ticket', { method: 'POST', body: {} });
    if (r.ok && r.data && r.data.ok && r.data.ticket) return r.data.ticket;
    var code = (r.data && r.data.error) || ('http_' + r.status);
    var e = new Error(code);
    e.code = code;
    e.unauthorized = (r.status === 401);
    throw e;
  }

  // ترجمة أخطاء السيرفر الحقيقية لجمل واضحة
  function errText(code, fallback) {
    var map = {
      'network_error': 'ما نجمناش نوصلو للسيرفر — شوف الأنترنيت',
      'unauthorized': 'الجلسة انتهت — عاود الدخول',
      'rate_limited': 'راهي تباطي — عاود بعد شوية',
      'account_disabled': 'الحساب موقوف',
      'google_account_required': 'لازم حساب Google',
      'guest_disabled': 'الدخول الضيف موقوف',
      'invalid_credentials': 'اسم المستخدم ولا كلمة السر غالطة',   // ✅ USERNAME_LOGIN
      'too_many_tickets': 'بزاف تذاكر — استنى شوية وعاود',
      'bad_token': 'توكن Google غالط — عاود الدخول',
      'bad_signature': 'توكن Google غالط — عاود الدخول',
      'unknown_key': 'توكن Google غالط — عاود الدخول',
      'expired_or_invalid_token': 'توكن Google انتهى — عاود الدخول',
      'google_not_configured': 'الدخول بـ Google مو معديّ في السيرفر',
      'auth_not_ready': 'نظام الدخول مبارش يقرا — عاود بعد لحظات',
      'bad_name': 'الاسم غالط (حرفين على الأقل، 14 حرف)',
      'csrf_blocked': 'الطلب تحجب (CSRF) — عاود'
    };
    return map[code] || fallback || ('خطأ: ' + code);
  }

  return {
    API_ORIGIN: API_ORIGIN,
    request: request,
    init: init,
    restore: restore,
    google: google,
    login: login,       // ✅ USERNAME_LOGIN
    logout: logout,
    profile: profile,
    wsTicket: wsTicket,
    errText: errText,
    getToken: getToken,
    clearToken: setToken,
    config: function () { return config; }
  };
})();
