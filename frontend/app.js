'use strict';

// frontend/app.js — المتحكم الرئيسي:
// 1) عند التحميل: /auth/config ثم استرجاع الجلسة عبر /auth/me (كوكي + Bearer)
// 2) إذا داخل → تذكرة WebSocket (/auth/ws-ticket) + اتصال + join
// 3) إذا ماهوش داخل → شاشة الدخول: فورمة username/password ✅ + زر Google (إذا معديّ)
// 4) زر خروج: POST /auth/logout + يقفل WS + يسكّر المايك + يرجع للدخول
// السيرفر هو الحكم في كل شي — الواجهة تعرض حالتو برك.

var App = (function () {
  var user = null;

  // ---------------- أدوات الواجهة ----------------

  function toast(text, bad) {
    var area = U.$('toasts');
    var t = U.el('div', 'toast ' + (bad ? 'bad' : 'good'), text);
    area.appendChild(t);
    setTimeout(function () { t.classList.add('out'); }, 4200);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 5000);
  }

  function openModal(id) { var m = U.$(id); if (m) m.hidden = false; }
  function closeModal(id) { var m = U.$(id); if (m) m.hidden = true; }

  function setBalance(v) {
    var el = U.$('walletBalance');
    if (el) el.textContent = U.fmt(v);
  }

  function connStatus(state, text) {
    var dot = U.$('connDot');
    var tx = U.$('connText');
    if (dot) dot.className = 'connDot ' + state;
    if (tx) tx.textContent = text;
  }

  function updateHudIdentity() {
    if (!user) return;
    var nameEl = U.$('hudName');
    if (nameEl) nameEl.textContent = user.name || 'لاعب';
    var chip = U.$('hudColorChip');
    if (chip) chip.style.background = user.color || '#e74c3c';
  }

  // ---------------- شاشة الدخول ----------------

  function showBoot(text) {
    U.$('bootScreen').hidden = false;
    U.$('loginScreen').hidden = true;
    U.$('gameRoot').hidden = true;
    var s = U.$('bootStatus');
    if (s) s.textContent = text || '';
    U.$('bootRetry').hidden = true;
  }

  function showLogin(errText) {
    U.$('bootScreen').hidden = true;
    U.$('loginScreen').hidden = false;
    U.$('gameRoot').hidden = true;
    var st = U.$('loginStatus');
    if (errText) {
      st.textContent = errText;
      st.className = 'loginStatus bad';
    } else {
      st.textContent = '';
      st.className = 'loginStatus';
    }
    initGoogleButton();
  }

  function initGoogleButton() {
    var cfg = Auth.config();
    var wrap = U.$('gBtnWrap');
    U.clearNode(wrap);
    if (!cfg.googleClientId) {
      // ✅ USERNAME_LOGIN — Google موش مربوط توا: نخبّو زر Google برك
      wrap.hidden = true;
      var orLine = document.querySelector('.orLine');
      if (orLine) orLine.hidden = true;
      return;
    }
    wrap.hidden = false;
    var orLine = document.querySelector('.orLine');
    if (orLine) orLine.hidden = false;
    wrap.appendChild(U.el('div', 'emptyNote', 'تسخّم زر الدخول...'));
    var tries = 0;
    var timer = setInterval(function () {
      tries++;
      if (window.google && window.google.accounts && window.google.accounts.id) {
        clearInterval(timer);
        U.clearNode(wrap);
        try {
          window.google.accounts.id.initialize({
            client_id: cfg.googleClientId,
            callback: function (response) {
              onGoogleCredential(response.credential);
            },
            auto_select: false,
            cancel_on_tap_outside: true
          });
          window.google.accounts.id.renderButton(wrap, {
            theme: 'filled_blue',
            size: 'large',
            shape: 'pill',
            text: 'signin_with',
            locale: 'ar',
            logo_alignment: 'center',
            width: 280
          });
        } catch (e) {
          wrap.appendChild(U.el('div', 'emptyNote', 'مشكلة في زر Google: ' + e.message));
        }
      } else if (tries > 25) {
        clearInterval(timer);
        U.clearNode(wrap);
        wrap.appendChild(U.el('div', 'emptyNote red',
          'ما نجمناش نلوّدو زر Google (سكريبت accounts.google.com محجوب ولا الأنترنيت ضعيف) — عاود بالصفحة'));
      }
    }, 200);
  }

  async function onGoogleCredential(credential) {
    var st2 = U.$('loginStatus');
    st2.textContent = 'جارٍ الدخول...';
    st2.className = 'loginStatus';
    try {
      user = await Auth.google(credential);
      if (!user) throw new Error('ما رجعتش بيانات المستخدم');
      st2.textContent = '';
      enterGame(user);
    } catch (e) {
      st2.textContent = Auth.errText(e.code || e.message, e.message);
      st2.className = 'loginStatus bad';
    }
  }

  // ✅ USERNAME_LOGIN — فورمة اسم المستخدم + كلمة السر
  async function onPwdSubmit(ev) {
    ev.preventDefault();
    var uInp = U.$('loginUsername');
    var pInp = U.$('loginPassword');
    var st2 = U.$('loginStatus');
    var username = String(uInp.value || '').trim();
    var password = String(pInp.value || '');
    if (!username || !password) {
      U.$('loginStatus').textContent = 'أكتب اسم المستخدم وكلمة السر';
      U.$('loginStatus').className = 'loginStatus bad';
      return;
    }
    st2.textContent = 'جارٍ الدخول...';
    st2.className = 'loginStatus';
    try {
      user = await Auth.login(username, password);
      if (!user) throw new Error('ما رجعتش بيانات المستخدم');
      pInp.value = '';
      st2.textContent = '';
      enterGame(user);
    } catch (e) {
      st2.textContent = Auth.errText(e.code || e.message, e.message);
      st2.className = 'loginStatus bad';
    }
  }

  // ---------------- دخول اللعبة ----------------

  function enterGame(u) {
    U.$('bootScreen').hidden = true;
    U.$('loginScreen').hidden = true;
    U.$('gameRoot').hidden = false;

    user = u;
    updateHudIdentity();
    setBalance(u && u.coins != null ? u.coins : 0);

    Net.reset();
    Cafe.boot(U.$('cafeCanvas'));
    connStatus('warn', 'نتوصلو...');
    Net.connect();

    ShopUI.refreshBalance();

    // رجوع Stripe (successUrl يرجعنا بـ ?payment=success&session_id=...)
    if (window.__paySuccess) {
      var sid = window.__paySuccess;
      window.__paySuccess = null;
      setTimeout(function () { ShopUI.verifyReturn(sid); }, 700);
    } else if (window.__payCancel) {
      window.__payCancel = false;
      setTimeout(function () { toast('إلغيت عملية الدفع', true); }, 600);
    }
  }

  // ---------------- رسائل السيرفر ----------------

  function registerNet() {
    Net.on('init', function (d) {
      connStatus('ok', 'متصل');
      Cafe.setMe({ id: d.id, name: d.name, color: d.color });
      if (user) { user.color = d.color; }
      updateHudIdentity();
      updatePlayerCount();
    });

    Net.on('player:join', function (d) {
      if (d.player) Cafe.addPlayer(d.player);
      updatePlayerCount();
    });
    Net.on('player:move', function () { updateSitUi(); });
    Net.on('player:leave', function (d) {
      Cafe.removePlayer(d.id);
      Voice.onPeerLeft(d.id);
      updatePlayerCount();
      updateSitUi();
    });

    Net.on('chat', function (d) {
      addChatLine(d.id, d.name, d.text);
    });
    Net.on('chat:err', function (d) {
      toast(d && d.reason === 'rate_limited' ? 'راهي تباطي — كلام بزاف' : 'خطأ في إرسال الشات', true);
    });

    Net.on('wallet:update', function (d) {
      if (d && d.tokens != null) setBalance(d.tokens);
      else ShopUI.refreshBalance();
    });

    Net.on('wager:error', function (d) {
      toast(wagerErrorText(d), true);
    });

    Net.on('voice:peers', function (d) { Voice.onPeers(d); });
    Net.on('voice:denied', function (d) {
      toast(d.reason || 'الكرسي مشغول', true);
      if (Cafe.isSeated()) Cafe.stand();
      updateSitUi();
    });
    Net.on('signal', function (d) { Voice.onSignal(d); });
    Net.on('signal:err', function (d) {
      toast(d && d.reason === 'rate_limited' ? 'إشارات الصوت راهي تباطي' : 'خطأ إشارة صوت', true);
    });

    // أحداث داخلية من net-client
    Net.on('_status', function (d) { connStatus('warn', d.text || '...'); });
    Net.on('_disconnected', function () {
      connStatus('bad', 'انقطع الاتصال');
    });
    Net.on('_giveup', function () {
      connStatus('bad', 'انقطع — اضغط هني باش تعاود');
    });
    Net.on('_auth_lost', function () {
      Auth.clearToken();
      fullTeardown('الجلسة انتهت ولا تلغات — عاود الدخول');
    });
  }

  function wagerErrorText(d) {
    var map = {
      'insufficient_balance': (d && d.required != null && d.available != null)
        ? 'رصيدك ما يكفيش (لازم ' + U.fmt(d.required) + '، عندك ' + U.fmt(d.available) + ')'
        : 'رصيدك ما يكفيش',
      'room_has_active_wager': 'فما رهان آخر في هذي الطاولة — عاود بعد شوية',
      'wager_not_pending': 'العرض انتهى ولا خذاه غيرك',
      'wager_not_found': 'الرهان ما لقيناهوش',
      'cannot_wager_against_self': 'ما تنجمش تراهن ضد روحك',
      'too_many_pending_wagers': 'عندك كثر من 3 عروض معلقة — استنى برش',
      'player_unresolved': 'ما نجمناش نعرفو حسابك — عاود الاتصال',
      'too_many_tickets': 'بزاف تذاكر — استنى شوية',
      'invalid_amount': 'مبلغ الرهان غالط (الحد 300 - 100,000)'
    };
    var code = (d && d.reason) || 'unknown';
    var t = map[code] || ('خطأ رهان: ' + code + (d && d.action ? ' (' + d.action + ')' : ''));
    return t;
  }

  function addChatLine(id, name, text) {
    var log = U.$('chatLog');
    var line = U.el('div', 'chatline');
    var p = id ? Net.players.get(id) : null;
    var nm = U.el('span', 'cname', (name || 'لاعب') + ':');
    nm.style.color = (p && p.color) ? p.color : '#ffca58';
    line.appendChild(nm);
    line.appendChild(document.createTextNode(' ' + (text || '')));
    log.appendChild(line);
    while (log.children.length > 60) log.removeChild(log.firstChild);
    log.scrollTop = log.scrollHeight;
  }

  function updatePlayerCount() {
    var el = U.$('playerCount');
    if (!el) return;
    var n = Net.players.size + (Net.my.id ? 1 : 0);
    el.textContent = '👥 ' + U.fmt(n);
  }

  // ---------------- أزرار الجلوس واللعب ----------------

  function updateSitUi() {
    var btnSit = U.$('btnSit');
    var btnStand = U.$('btnStand');
    var seatActions = U.$('seatActions');
    if (!btnSit || !btnStand || !seatActions) return;

    if (Cafe.isSeated()) {
      btnSit.hidden = true;
      btnStand.hidden = false;
      seatActions.hidden = false;
      var chair = Cafe.myChair();
      var atTable = chair && chair.tableIdx >= 0;
      var chessBtn = U.$('btnChess');
      var shkBtn = U.$('btnShk');
      var rumBtn = U.$('btnRum');
      if (chessBtn) chessBtn.hidden = !atTable;
      if (shkBtn) shkBtn.hidden = !atTable;
      if (rumBtn) rumBtn.hidden = !atTable;
    } else {
      btnStand.hidden = true;
      seatActions.hidden = true;
      var cand = Cafe.candidateChair();
      if (cand) {
        btnSit.hidden = false;
        btnSit.textContent = cand.tableIdx >= 0 ? 'اجلس على الطاولة 💺' : 'اجلس في البار 🥤';
      } else {
        btnSit.hidden = true;
      }
    }
    var micBtn = U.$('btnMic');
    if (micBtn) {
      micBtn.hidden = !Cafe.isSeated();
      micBtn.textContent = Voice.isOn()
        ? ('🎤 المايك شغال' + (Voice.peerCount() ? ' (' + Voice.peerCount() + ')' : ''))
        : '🎤 فوّت المايك';
      micBtn.classList.toggle('primary', Voice.isOn());
    }
  }

  function onSeatedChange(seated) {
    updateSitUi();
    toast(seated ? 'قعدت 💺 — الصوت مع طويلتك يقاد' : 'وقفو عليك', false);
  }

  function onCafeTick() {
    updateSitUi();
  }

  // ---------------- مودالات ----------------

  // ترقية البيدق (شطرنج)
  function promoChoice(color) {
    return new Promise(function (resolve) {
      var m = U.$('promoModal');
      var body = U.$('promoBody');
      U.clearNode(body);
      body.appendChild(U.el('div', 'optsHead', 'رتّق البيدق لـ:'));
      var opts = [
        ['q', color === 'w' ? '♕' : '♛', 'ملكة'],
        ['r', color === 'w' ? '♖' : '♜', 'رخّ'],
        ['b', color === 'w' ? '♗' : '♝', 'فيلة'],
        ['n', color === 'w' ? '♘' : '♞', 'حصان']
      ];
      opts.forEach(function (o) {
        var b = U.el('button', 'promoBtn');
        b.appendChild(U.el('div', 'promoSym', o[1]));
        b.appendChild(U.el('div', '', o[2]));
        b.addEventListener('click', function () {
          m.hidden = true;
          resolve(o[0]);
        });
        body.appendChild(b);
      });
      m.hidden = false;
    });
  }

  // عرض رهان داخل
  var wagerIn = null; // {game, msg, timer}

  function incomingWager(game, msg) {
    var m = U.$('wagerModal');
    if (!msg || !msg.wagerId) return;
    if (wagerIn && wagerIn.timer) clearInterval(wagerIn.timer);
    wagerIn = { game: game, msg: msg, timer: null };

    U.$('wmTitle').textContent = (msg.byName || 'خصمك') + ' عرض عليك رهان: ' + U.fmt(msg.amount) + ' عملة';
    var note = U.$('wmNote');
    note.textContent = msg.isCounter
      ? 'عرض مضاد — عرضك الفارط ترجّع فلوسو'
      : 'إذا قبلت، الزوز يحجزو المبلغ واللي يربح ياخد الضعف';
    var counterRow = U.$('wmCounterRow');
    counterRow.hidden = true;
    U.$('wmAmount').value = msg.amount || 300;

    m.hidden = false;

    wagerIn.timer = setInterval(function () {
      var left = Math.round(((msg.expiresAt || 0) - Date.now()) / 1000);
      var tEl = U.$('wmTimer');
      tEl.textContent = (left > 0 ? ('يبقى ' + left + ' ثانية') : 'انتهى الوقت');
      if (left <= 0) closeWagerModal(game);
    }, 500);

    U.$('wmAccept').onclick = function () {
      Net.send({ type: game + ':wager_accept', wagerId: msg.wagerId });
      closeWagerModal(game);
    };
    U.$('wmReject').onclick = function () {
      Net.send({ type: game + ':wager_reject', wagerId: msg.wagerId });
      closeWagerModal(game);
    };
    U.$('wmCounter').onclick = function () {
      counterRow.hidden = !counterRow.hidden;
    };
    U.$('wmCounterGo').onclick = function () {
      var n = parseInt(U.$('wmAmount').value, 10);
      if (!Number.isInteger(n) || n < 300 || n > 100000) {
        toast('مبلغ غالط — من 300 إلى 100,000', true);
        return;
      }
      Net.send({ type: game + ':wager_counter', wagerId: msg.wagerId, amount: n });
      closeWagerModal(game);
    };
  }

  function closeWagerModal(game) {
    var m = U.$('wagerModal');
    if (m && (!game || (wagerIn && wagerIn.game === game))) {
      m.hidden = true;
      if (wagerIn && wagerIn.timer) clearInterval(wagerIn.timer);
      wagerIn = null;
    }
  }

  function syncWagerModal(game, offer) {
    if (wagerIn && wagerIn.game === game) {
      if (!offer) closeWagerModal(game);
      else if (offer.wagerId && wagerIn.msg.wagerId !== offer.wagerId) closeWagerModal(game);
    }
  }

  // ملخص جولة الشكبة
  function showRows(title, lines, pts) {
    var m = U.$('rowsModal');
    U.$('rowsTitle').textContent = title;
    var body = U.$('rowsBody');
    U.clearNode(body);
    var table = U.el('div', 'rowsTable');
    var head = U.el('div', 'rowsRow head');
    head.appendChild(U.el('span', '', 'البند'));
    head.appendChild(U.el('span', '', 'A'));
    head.appendChild(U.el('span', '', 'B'));
    head.appendChild(U.el('span', '', 'الفايز'));
    table.appendChild(head);
    var NAMES = {
      'Most Cards': 'كثرة الورقات', 'Most Gold (Dinars)': 'كثرة الدنانير',
      'Seven of Gold': 'سبعة الدينار', 'Most Sevens': 'كثرة السبعات', 'Shkobba': 'شكوبات'
    };
    lines.forEach(function (ln) {
      var row = U.el('div', 'rowsRow');
      row.appendChild(U.el('span', '', NAMES[ln.k] || ln.k));
      row.appendChild(U.el('span', '', String(ln.a)));
      row.appendChild(U.el('span', '', String(ln.b)));
      row.appendChild(U.el('span', '', ln.w === 'A' ? 'A 🏆' : ln.w === 'B' ? 'B 🏆' : '—'));
      table.appendChild(row);
    });
    body.appendChild(table);
    if (pts) {
      body.appendChild(U.el('div', 'wagerLine', 'المجموع: A ← ' + (pts.a || 0) + ' نقطة | B ← ' + (pts.b || 0) + ' نقطة'));
    }
    m.hidden = false;
  }

  // نتائج جولة الرامي
  function showRumRows(rows) {
    var m = U.$('rowsModal');
    U.$('rowsTitle').textContent = 'نتيجة الجولة (رامي)';
    var body = U.$('rowsBody');
    U.clearNode(body);
    rows.forEach(function (r) {
      var line = U.el('div', 'histLine');
      line.appendChild(U.el('span', '', (r.name || '') + ' — ' + (r.d || 0) + ' (الجملة ' + (r.score || 0) + ')'));
      if (r.note) line.appendChild(U.el('span', 'smallNote', r.note));
      body.appendChild(line);
    });
    m.hidden = false;
  }

  // قرار الشراء بعد 300 (رامي)
  function showBuyChoice(cb) {
    var m = U.$('buyModal');
    var body = U.$('buyBody');
    U.clearNode(body);
    body.appendChild(U.el('div', 'emptyNote',
      'جايت في 300 نقطة! تنجم تشري باش ترجع للّعبة (تاخذ سكور أحسن خصم) ولا تموت.'));
    var row = U.el('div', 'btnRow');
    var yes = U.el('button', 'btn primary', 'شرا (ترجع)');
    yes.addEventListener('click', function () { m.hidden = true; cb(true); });
    var no = U.el('button', 'btn danger', 'لا — نموت 💀');
    no.addEventListener('click', function () { m.hidden = true; cb(false); });
    row.appendChild(yes); row.appendChild(no);
    body.appendChild(row);
    m.hidden = false;
  }

  // الحساب (الاسم واللون) — نفس ألوان السيرفر في auth.js
  var COLORS = ['#2e86de', '#e74c3c', '#27ae60', '#9b59b6', '#e67e22', '#16a085'];

  function openAccount() {
    var m = U.$('accountModal');
    var nameInp = U.$('accName');
    nameInp.value = (user && user.name) || '';
    var colorsBox = U.$('accColors');
    U.clearNode(colorsBox);
    var selColor = (user && user.color) || '#2e86de';
    COLORS.forEach(function (c) {
      var b = U.el('button', 'colorDot' + (c === selColor ? ' on' : ''));
      b.style.background = c;
      b.addEventListener('click', function () {
        selColor = c;
        colorsBox.querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
      });
      colorsBox.appendChild(b);
    });
    U.$('accStatus').textContent = '';
    m.hidden = false;
  }

  async function saveAccount() {
    var name = String(U.$('accName').value || '').trim();
    if (name && name.length < 2) {
      U.$('accStatus').textContent = 'الاسم حرفين على الأقل';
      return;
    }
    var color = (user && user.color) || '#2e86de';
    U.$('accStatus').textContent = 'نسخّلو...';
    var body = {};
    if (name) body.name = name;
    body.color = color;
    var r = await Auth.profile(body.name, body.color);
    if (r.ok && r.data && r.data.ok) {
      user = r.data.user;
      updateHudIdentity();
      if (Net.my.id) Cafe.setMyProfile(user.name, user.color);
      closeModal('accountModal');
      toast('تسجّلت التغييرات ✅', false);
    } else {
      var code = (r.data && r.data.error) || ('http_' + r.status);
      U.$('accStatus').textContent = Auth.errText(code, code);
    }
  }

  // ---------------- الخروج ----------------

  function closeAllGamePanels() {
    ['chessPanel', 'shkPanel', 'rumPanel'].forEach(function (id) { U.$(id).hidden = true; });
  }

  function fullTeardown(msg) {
    Net.disconnect();
    Voice.destroy();
    closeAllGamePanels();
    var log = U.$('chatLog');
    if (log) U.clearNode(log);
    var toasts = U.$('toasts');
    if (toasts) U.clearNode(toasts);
    ['shopModal', 'withdrawModal', 'accountModal', 'wagerModal', 'promoModal', 'rowsModal', 'buyModal']
      .forEach(function (id) { var m = U.$(id); if (m) m.hidden = true; });
    Cafe.shutdown();
    user = null;
    U.$('gameRoot').hidden = true;
    showLogin(msg || '');
  }

  async function logout() {
    if (!window.confirm('تخرج من القهوة؟')) return;
    try { await Auth.logout(); } catch (e) { /* نكملو برك */ }
    fullTeardown('');
  }

  // ---------------- الإقلاع ----------------

  async function boot() {
    // رجوع Stripe
    try {
      var q = new URLSearchParams(window.location.search);
      if (q.get('payment') === 'success' && q.get('session_id')) {
        window.__paySuccess = q.get('session_id');
      } else if (q.get('payment') === 'cancel') {
        window.__payCancel = true;
      }
      if (q.get('payment')) {
        window.history.replaceState(null, '', window.location.pathname);
      }
    } catch (e) { /* ignore */ }

    showBoot('نوصلو للسيرفر...');
    registerNet();
    wireUI();

    var cfg = await Auth.init();
    if (!cfg.ok) {
      U.$('bootStatus').textContent = Auth.errText('network_error', 'ما نجمناش نوصلو للسيرفر');
      U.$('bootRetry').hidden = false;
      return;
    }

    U.$('bootStatus').textContent = 'نتحققو من الجلسة...';
    var u = null;
    try {
      u = await Auth.restore();
    } catch (e) { u = null; }

    if (u) {
      enterGame(u);
    } else {
      showLogin('');
    }
  }

  function wireUI() {
    U.$('btnShop').addEventListener('click', function () { ShopUI.openShop(); });
    U.$('btnWithdraw').addEventListener('click', function () { ShopUI.openWithdraw(); });
    U.$('btnAccount').addEventListener('click', openAccount);
    U.$('btnLogout').addEventListener('click', logout);
    U.$('connWrap').addEventListener('click', function () {
      if (!Net.isConnected()) { connStatus('warn', 'نتوصلو...'); Net.forceReconnect(); }
    });

    // ✅ USERNAME_LOGIN — فورمة الدخول
    U.$('pwdForm').addEventListener('submit', onPwdSubmit);

    // أزرار إقفال المودالات (data-close="modalId")
    document.querySelectorAll('[data-close]').forEach(function (b) {
      b.addEventListener('click', function () {
        closeModal(b.getAttribute('data-close'));
      });
    });

    // شات
    U.$('chatForm').addEventListener('submit', function (e) {
      e.preventDefault();
      var inp = U.$('chatInput');
      var text = U.cleanChat(inp.value);
      if (!text) return;
      if (Net.send({ type: 'chat', text: text })) {
        addChatLine(Net.my.id, Net.my.name || (user && user.name) || 'أنا', text);
        inp.value = '';
      } else {
        toast('ما فماش اتصال', true);
      }
    });

    // جلوس
    U.$('btnSit').addEventListener('click', function () { Cafe.sit(); });
    U.$('btnStand').addEventListener('click', function () { Cafe.stand(); });

    // ألعاب — تفتح فقط إذا جالس في طاولة
    function needSeat() {
      if (!Cafe.isSeated()) { toast('اقعد في كرسي أول', true); return -1; }
      var t = Cafe.myChairTableIdx();
      if (t < 0) { toast('في البار فماش ألعاب — إلا الصوت', true); return -1; }
      return t;
    }
    U.$('btnChess').addEventListener('click', function () {
      var t = needSeat(); if (t >= 0) ChessUI.open(t);
    });
    U.$('btnShk').addEventListener('click', function () {
      var t = needSeat(); if (t >= 0) ShkUI.open(t);
    });
    U.$('btnRum').addEventListener('click', function () {
      var t = needSeat(); if (t >= 0) RumUI.open(t);
    });

    // مايك
    U.$('btnMic').addEventListener('click', async function () {
      try {
        var on = await Voice.toggleMic();
        toast(on ? 'المايك فتح — تكلم مع اللي في طاولتك' : 'سكرنا المايك', false);
        updateSitUi();
      } catch (e) {
        toast(e.message || 'مشكلة في المايك', true);
      }
    });

    // إقفال البانلات (خروج من الغرفة)
    U.$('chessX').addEventListener('click', function () { ChessUI.close(); });
    U.$('shkX').addEventListener('click', function () { ShkUI.close(); });
    U.$('rumX').addEventListener('click', function () { RumUI.close(); });

    // حساب
    U.$('accSave').addEventListener('click', saveAccount);

    U.$('rowsClose').addEventListener('click', function () { closeModal('rowsModal'); });

    // معاودة بعد فشل الاتصال البدئي
    U.$('bootRetry').addEventListener('click', function () { window.location.reload(); });

    updateSitUi();
  }

  return {
    toast: toast,
    openModal: openModal,
    closeModal: closeModal,
    setBalance: setBalance,
    promoChoice: promoChoice,
    incomingWager: incomingWager,
    closeWagerModal: closeWagerModal,
    syncWagerModal: syncWagerModal,
    showRows: showRows,
    showRumRows: showRumRows,
    showBuyChoice: showBuyChoice,
    onSeatedChange: onSeatedChange,
    onCafeTick: onCafeTick,
    boot: boot
  };
})();

window.addEventListener('DOMContentLoaded', function () {
  App.boot();
});
