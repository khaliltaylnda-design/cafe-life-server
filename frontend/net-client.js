'use strict';

// frontend/net-client.js — الاتصال بالسيرفر عبر WebSocket.
// المسار الحقيقي: wss://api.signalforce.si/?ticket=<POST /auth/ws-ticket>
// الرسائل من السيرفر: init, player:join, player:move, player:leave, chat, chat:err,
//   signal, signal:err, wallet:update, wager:error, voice:peers, voice:denied,
//   chess:state/err/wager_offer/wager_rejected/wager_expired,
//   shk:state/err/wager_offer/wager_rejected/wager_expired,
//   rum:state/err/note/wager_offer/wager_rejected/wager_expired.
// الرسائل للسيرفر: join, move{x,z,ry,s}, chat{text}, signal{to,data}, voice:sync,
//   chess:*, shk:*, rum:* (حسب الألعاب).
// إغلاق 1008 = تذكرة/جلسة ملغية (من السيرفر: Auth timeout / Invalid ticket / revoked).

var Net = (function () {
  var WS_URL = 'wss://api.signalforce.si/?ticket=';
  var MAX_ATTEMPTS = 6;
  var DELAYS = [1500, 3000, 6000, 12000, 20000, 30000];

  var ws = null;
  var connected = false;
  var manual = false;      // إغلاق مقصود (خروج) → ما نعاودش
  var attempts = 0;
  var connectingNow = false;
  var reconnectTimer = null;
  var stableTimer = null;

  var my = { id: null, accountId: '', name: '', color: '', ice: [] };
  // خريطة اللاعبين الآخرين: id -> {id,name,color,x,z,tx,tz,ry,try_,s,seated}
  var players = new Map();

  var handlers = new Map();

  function on(type, fn) {
    if (!handlers.has(type)) handlers.set(type, []);
    handlers.get(type).push(fn);
  }
  function emit(d) {
    if (!d || typeof d.type !== 'string') return;
    var fns = handlers.get(d.type);
    if (!fns) return;
    for (var i = 0; i < fns.length; i++) {
      try { fns[i](d); }
      catch (e) { console.error('[net handler ' + d.type + ']', e && e.message); }
    }
  }

  function send(o) {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify(o)); return true; } catch (e) { return false; }
    }
    return false;
  }

  function isConnected() { return connected && ws && ws.readyState === 1; }

  function applyInit(d) {
    my.id = d.id;
    my.accountId = d.accountId;
    my.name = d.name;
    my.color = d.color;
    my.ice = Array.isArray(d.ice) ? d.ice : [];
    players.clear();
    connected = true;
    attempts = 0;
    emit(d);
    // الظهور في القهوة
    send({ type: 'join' });
    // نثبتو الاتصال: بعد دقيقة نرجعو العداد للصفر
    if (stableTimer) clearTimeout(stableTimer);
    stableTimer = setTimeout(function () { attempts = 0; }, 60000);
  }

  function handleMessage(d) {
    if (!d || typeof d.type !== 'string') return;
    switch (d.type) {
      case 'init':
        applyInit(d);
        return;
      case 'player:join':
        if (d.player && d.player.id && d.player.id !== my.id) {
          players.set(d.player.id, {
            id: d.player.id, name: d.player.name || 'Player', color: d.player.color || '#e74c3c',
            x: d.player.x || 0, z: d.player.z || 2, tx: d.player.x || 0, tz: d.player.z || 2,
            ry: d.player.ry || 0, try_: d.player.ry || 0, s: d.player.s ? 1 : 0
          });
        }
        break;
      case 'player:move':
        var p = players.get(d.id);
        if (p) {
          p.x = Number(d.x) || 0; p.z = Number(d.z) || 0;
          p.tx = p.x; p.tz = p.z;
          p.ry = Number(d.ry) || 0; p.try_ = p.ry;
          p.s = (d.s === true || d.s === 1) ? 1 : 0;
        }
        break;
      case 'player:leave':
        players.delete(d.id);
        break;
    }
    emit(d);
  }

  function openSocket(ticket) {
    try {
      ws = new WebSocket(WS_URL + encodeURIComponent(ticket));
    } catch (e) {
      connectingNow = false;
      scheduleReconnect();
      return;
    }
    ws.onopen = function () { /* نستنى init من السيرفر */ };
    ws.onmessage = function (ev) {
      var d;
      try { d = JSON.parse(ev.data); } catch (e) { return; }
      handleMessage(d);
    };
    ws.onclose = function (ev) {
      connected = false;
      emit({ type: '_disconnected', code: ev.code });
      if (manual) return;
      if (ev.code === 1008) {
        // تذكرة غالطة أو جلسة ملغية — نرجعو لشاشة الدخول
        manual = true;
        emit({ type: '_auth_lost' });
      } else {
        scheduleReconnect();
      }
    };
    ws.onerror = function () { /* onclose يتبع */ };
  }

  async function connect() {
    if (manual) return;
    if (connectingNow) return;
    if (isConnected()) return;
    connectingNow = true;
    try {
      cleanTimer();
      var ticket = await Auth.wsTicket();
      openSocket(ticket);
    } catch (e) {
      connectingNow = false;
      if (e && e.unauthorized) {
        manual = true;
        emit({ type: '_auth_lost' });
      } else {
        emit({ type: '_status', text: 'تذكرة الاتصال ما جاتش: ' + (e && e.message ? e.message : 'خطأ') });
        scheduleReconnect();
      }
      return;
    }
    setTimeout(function () { connectingNow = false; }, 800);
  }

  function cleanTimer() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
  }

  function scheduleReconnect() {
    if (manual) return;
    if (reconnectTimer) return;
    if (attempts >= MAX_ATTEMPTS) {
      emit({ type: '_giveup' });
      return;
    }
    var delay = DELAYS[Math.min(attempts, DELAYS.length - 1)];
    attempts++;
    emit({ type: '_status', text: 'انقطع الاتصال — نعاودو بعد ' + Math.round(delay / 1000) + ' ثا (' + attempts + '/' + MAX_ATTEMPTS + ')' });
    reconnectTimer = setTimeout(function () {
      reconnectTimer = null;
      connect();
    }, delay);
  }

  function forceReconnect() {
    manual = false;
    attempts = 0;
    cleanTimer();
    if (ws) { try { ws.close(); } catch (e) {} ws = null; }
    connected = false;
    connect();
  }

  function disconnect() {
    manual = true;
    cleanTimer();
    if (ws) { try { ws.close(1000, 'logout'); } catch (e) {} }
    ws = null;
    connected = false;
    players.clear();
    my.id = null; my.accountId = ''; my.name = ''; my.color = ''; my.ice = [];
  }

  function reset() {
    // بعد الخروج الكامل: نسمحو باتصال جديد في دخول جديد
    manual = false;
    attempts = 0;
    cleanTimer();
    connected = false;
    players.clear();
  }

  return {
    on: on,
    send: send,
    connect: connect,
    disconnect: disconnect,
    reset: reset,
    forceReconnect: forceReconnect,
    isConnected: isConnected,
    players: players,
    my: my
  };
})();
