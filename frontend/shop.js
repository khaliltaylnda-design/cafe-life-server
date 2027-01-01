'use strict';

// frontend/shop.js — الرصيد والدفع والسحب — كل شي يجى من السيرفر:
//   GET  /wallet/balance          -> { ok, balance, balanceRaw, currency }
//   GET  /wallet/packages         -> { ok, packages: [{id,tokens,bonusTokens,priceCents,price,currency,label}] }
//   POST /payments/checkout { package_id } -> { ok, url, sessionId, ... }
//   GET  /payments/verify?session_id=...    -> { ok, status:'paid'|'pending'|'failed', tokens }
//   GET  /payments/history        -> { ok, items: [...] }
//   GET  /wager/list?limit=&offset= -> { ok, items, total, limit, offset }
//   GET  /withdrawals/methods     -> { ok, methods: {...}, globalMin, globalMax }
//   POST /withdrawals/create { method, amount, details } -> { ok, withdrawalId, fee, netAmount, ... }
//   GET  /withdrawals/list       -> { ok, items: [...] }
// ممنوع أسعار أو باقات مكتوبة يدوياً — كولّها من الـ API.

var ShopUI = (function () {
  var methodsCache = null;   // سجل طرق السحب من السيرفر

  // ---------------- الرصيد ----------------

  async function refreshBalance() {
    var r = await Auth.request('/wallet/balance');
    if (r.ok && r.data && r.data.ok && r.data.balance != null) {
      App.setBalance(r.data.balance);
      return true;
    }
    return false;
  }

  // ---------------- المتجر (Stripe Checkout — المسار الواحد الحقيقي) ----------------

  async function openShop() {
    App.openModal('shopModal');
    loadShopView();
  }

  var shopTab = 'pkgs';

  async function loadShopView() {
    var body = U.$('shopBody');
    U.clearNode(body);
    var tabRow = U.el('div', 'tabRow');
    [['pkgs', 'الباقات'], ['hist', 'سجل الدفع'], ['wg', 'سجل الرهانات']].forEach(function (t) {
      var b = U.el('button', 'tabBtn' + (shopTab === t[0] ? ' on' : ''), t[1]);
      b.addEventListener('click', function () { shopTab = t[0]; loadShopView(); });
      tabRow.appendChild(b);
    });
    body.appendChild(tabRow);
    var area = U.el('div', 'tabArea');
    body.appendChild(area);

    if (shopTab === 'pkgs') await drawPackages(area);
    else if (shopTab === 'hist') await drawPayHistory(area);
    else await drawWagerHistory(area);
  }

  async function drawPackages(area) {
    var r = await Auth.request('/wallet/packages');
    if (!r.ok || !r.data || !r.data.ok) {
      area.appendChild(U.el('div', 'emptyNote', 'ما نجمناش نجيبو الباقات: ' +
        ((r.data && r.data.error) || ('http_' + r.status))));
      return;
    }
    var pkgs = r.data.packages || [];
    if (!pkgs.length) {
      area.appendChild(U.el('div', 'emptyNote', 'ما فماش باقات متاحة'));
      return;
    }
    var grid = U.el('div', 'pkgGrid');
    pkgs.forEach(function (p) {
      var card = U.el('div', 'pkgCard');
      card.appendChild(U.el('div', 'pkgTokens', U.fmt(p.tokens + (p.bonusTokens || 0)) + ' عملة'));
      if (p.bonusTokens > 0) card.appendChild(U.el('div', 'pkgBonus', 'فيهم +' + U.fmt(p.bonusTokens) + ' هدية'));
      card.appendChild(U.el('div', 'pkgLabel', p.label || ''));
      card.appendChild(U.el('div', 'pkgPrice', (p.currency || 'USD') + ' ' + p.price));
      var buy = U.el('button', 'btn primary', 'شراء');
      buy.addEventListener('click', function () { checkout(p.id); });
      card.appendChild(buy);
      grid.appendChild(card);
    });
    area.appendChild(grid);
    area.appendChild(U.el('div', 'smallNote', 'الدفع عبر Stripe — تتحوّل للصفحة الأمنية وتترجع هني'));
  }

  async function checkout(packageId) {
    var r = await Auth.request('/payments/checkout', { method: 'POST', body: { package_id: packageId } });
    if (r.ok && r.data && r.data.ok && r.data.url) {
      try { sessionStorage.setItem('cafe_last_checkout', r.data.sessionId || ''); } catch (e) {}
      window.location.href = r.data.url;   // صفحة Stripe الأمنية
      return;
    }
    var code = (r.data && r.data.error) || ('http_' + r.status);
    App.toast('فشل بدء الدفع: ' + (code === 'unauthorized' ? 'الجلسة انتهت — عاود الدخول' : code), true);
  }

  async function verifyReturn(sessionId) {
    var r = await Auth.request('/payments/verify?session_id=' + encodeURIComponent(sessionId));
    if (r.ok && r.data && r.data.ok) {
      if (r.data.status === 'paid') {
        App.toast('تمّ الدفع! 🎉 زدت ' + U.fmt(r.data.tokens) + ' عملة', false);
        refreshBalance();
        return;
      }
      if (r.data.status === 'pending') { App.toast('الدفع يتأكّد توّا... راجع بعد ثواني', false); return; }
      if (r.data.status === 'failed') { App.toast('فشل الدفع ولا انتهى', true); return; }
    }
    App.toast('ما نجمناش نتحقّقو من الدفع: ' + ((r.data && r.data.error) || ('http_' + r.status)), true);
  }

  async function drawPayHistory(area) {
    var r = await Auth.request('/payments/history?limit=20');
    if (!r.ok || !r.data || !r.data.ok) {
      area.appendChild(U.el('div', 'emptyNote', 'خطأ: ' + ((r.data && r.data.error) || ('http_' + r.status))));
      return;
    }
    var items = r.data.items || [];
    if (!items.length) { area.appendChild(U.el('div', 'emptyNote', 'ما فماش عمليات')); return; }
    var stMap = { paid: 'مدفوع ✅', pending: 'معلّق ⏳', failed: 'فاشل ❌', refunded: 'مرجّعة ↩️' };
    items.forEach(function (it) {
      var line = U.el('div', 'histLine');
      line.appendChild(U.el('span', '', (it.tokens + (it.bonusTokens || 0)) + ' عملة — ' + it.currency + ' ' + it.price));
      line.appendChild(U.el('span', 'histStatus', stMap[it.status] || it.status));
      line.appendChild(U.el('span', 'smallNote', U.when(it.createdAt)));
      area.appendChild(line);
    });
  }

  async function drawWagerHistory(area) {
    var r = await Auth.request('/wager/list?limit=20');
    if (!r.ok || !r.data || !r.data.ok) {
      area.appendChild(U.el('div', 'emptyNote', 'خطأ: ' + ((r.data && r.data.error) || ('http_' + r.status))));
      return;
    }
    var items = r.data.items || [];
    if (!items.length) { area.appendChild(U.el('div', 'emptyNote', 'فماش رهانات')); return; }
    var stMap = {
      pending: 'معلّق', active: 'نشيط', won_a: 'ربح A', won_b: 'ربح B',
      draw: 'تعادل', cancelled: 'ملغى'
    };
    items.forEach(function (w) {
      var line = U.el('div', 'histLine');
      line.appendChild(U.el('span', '', (w.game_type || w.gameType || 'لعبة') + ' — ' + U.fmt(w.amount) + ' عملة'));
      line.appendChild(U.el('span', 'histStatus', stMap[w.status] || w.status));
      line.appendChild(U.el('span', 'smallNote', U.when(w.created_at || w.createdAt)));
      area.appendChild(line);
    });
  }

  // ---------------- السحب ----------------

  var FIELD_LABELS = {
    fullName: 'الاسم الكامل',
    iban: 'رقم IBAN',
    bankName: 'اسم البنك',
    country: 'البلد',
    postalAccount: 'رقم الحساب البريدي',
    d17ePhone: 'رقم D17e',
    paypalEmail: 'بريد PayPal',
    payoneerEmail: 'بريد Payoneer',
    wiseEmail: 'بريد Wise',
    skrillEmail: 'بريد Skrill',
    redotId: 'معرّف RedotPay',
    netellerEmail: 'بريد Neteller',
    usdtAddress: 'عنوان المحفظة USDT',
    btcAddress: 'عنوان Bitcoin',
    ethAddress: 'عنوان Ethereum',
    bnbAddress: 'عنوان BNB',
    flouciPhone: 'رقم Flouci',
    vodafonePhone: 'رقم فودافون كاش',
    orangePhone: 'رقم Orange Money',
    idNumber: 'رقم الهوية'
  };
  var CAT_NAMES = { bank: 'بنكي', ewallet: 'محفظة إلكترونية', crypto: 'كريبتو', cash: 'كاش' };

  async function openWithdraw() {
    App.openModal('withdrawModal');
    var body = U.$('wdBody');
    U.clearNode(body);
    body.appendChild(U.el('div', 'emptyNote', 'نحضّرو الطرق من السيرفر...'));

    var r = await Auth.request('/withdrawals/methods');
    if (!r.ok || !r.data || !r.data.ok) {
      U.clearNode(body);
      body.appendChild(U.el('div', 'emptyNote', 'ما نجمناش نجيبو طرق السحب: ' +
        ((r.data && r.data.error) || ('http_' + r.status))));
      return;
    }
    methodsCache = r.data;
    U.clearNode(body);
    drawWdForm(body);
    var sec = U.el('div', 'wdSection');
    sec.appendChild(U.el('div', 'wagerTitle', 'سجل السحوبات'));
    var list = U.el('div', 'wdListArea');
    sec.appendChild(list);
    body.appendChild(sec);
    loadWdList(list);
  }

  function buildMethodSelect(methods) {
    var sel = U.el('select', 'wideSelect');
    var catEls = {};
    Object.keys(methods).forEach(function (k) {
      var m = methods[k];
      var cat = m.cat || 'other';
      var ogEl = catEls[cat];
      if (!ogEl) {
        ogEl = U.el('optgroup');
        ogEl.label = CAT_NAMES[cat] || cat;
        catEls[cat] = ogEl;
        sel.appendChild(ogEl);
      }
      var opt = U.el('option', '', m.name + ' (عمولة ' + m.fee + '%)');
      opt.value = k;
      ogEl.appendChild(opt);
    });
    return sel;
  }

  function drawWdForm(body) {
    var methods = methodsCache.methods || {};
    var form = U.el('div', 'wdForm');
    form.appendChild(U.el('div', 'wagerTitle', 'طلب سحب جديد'));

    var sel = buildMethodSelect(methods);
    form.appendChild(sel);

    var amountInp = U.el('input', 'numInput wide');
    amountInp.type = 'number'; amountInp.placeholder = 'المبلغ'; amountInp.dir = 'ltr';
    form.appendChild(amountInp);

    var fieldsBox = U.el('div', 'wdFields');
    form.appendChild(fieldsBox);

    var limitsNote = U.el('div', 'smallNote', '');
    form.appendChild(limitsNote);

    var noteInp = U.el('input', 'wide');
    noteInp.placeholder = 'ملاحظة (اختياري)';
    form.appendChild(noteInp);

    function buildFields() {
      U.clearNode(fieldsBox);
      var m = methods[sel.value];
      if (!m) return;
      (m.fields || []).forEach(function (f) {
        var lab = U.el('div', 'fieldLab', FIELD_LABELS[f] || f);
        fieldsBox.appendChild(lab);
        var inp = U.el('input', 'wide');
        inp.dataset.field = f;
        inp.autocomplete = 'off';
        fieldsBox.appendChild(inp);
      });
      limitsNote.textContent = 'الحد: من ' + U.fmt(m.min) + ' إلى ' + U.fmt(m.max) +
        ' عملة — عمولة ' + m.fee + '% (تتخصم من المبلغ)';
    }
    sel.addEventListener('change', buildFields);
    buildFields();

    var submit = U.el('button', 'btn primary wide', 'ابعث طلب السحب');
    submit.addEventListener('click', async function () {
      var key = sel.value;
      var m = methods[key];
      if (!m) return;
      var amount = parseInt(amountInp.value, 10);
      if (!Number.isInteger(amount)) { App.toast('المبلغ لازم عدد صحيح', true); return; }
      var gMin = methodsCache.globalMin || 0, gMax = methodsCache.globalMax || 0;
      if (amount < m.min || amount < gMin) { App.toast('الحد الأدنى لهذي الطريقة: ' + U.fmt(m.min), true); return; }
      if (amount > m.max || amount > gMax) { App.toast('الحد الأقصى: ' + U.fmt(Math.min(m.max, gMax)), true); return; }
      var details = {};
      var missing = null;
      (m.fields || []).forEach(function (f) {
        var inp = fieldsBox.querySelector('[data-field="' + f + '"]');
        var v = inp ? String(inp.value || '').trim() : '';
        if (!v) { missing = missing || f; return; }
        details[f] = v;
      });
      if (missing) {
        App.toast('ناقصك خانة: ' + (FIELD_LABELS[missing] || missing), true);
        return;
      }
      var payload = { method: key, amount: amount, details: details };
      var note = String(noteInp.value || '').trim();
      if (note) payload.note = note.slice(0, 200);
      submit.disabled = true;
      var r = await Auth.request('/withdrawals/create', { method: 'POST', body: payload });
      submit.disabled = false;
      if (r.ok && r.data && r.data.ok) {
        App.toast('طلب سحبك توثّق ✅ الصافي: ' + U.fmt(r.data.netAmount) + ' — يستنى موافقة الأدمين', false);
        amountInp.value = '';
        noteInp.value = '';
        refreshBalance();
        var listArea = U.$('wdBody').querySelector('.wdListArea');
        if (listArea) loadWdList(listArea);
      } else {
        var code = (r.data && r.data.error) || ('http_' + r.status);
        var extra = '';
        if (r.data) {
          if (r.data.field) extra = ' (خانة: ' + (FIELD_LABELS[r.data.field] || r.data.field) + ')';
          else if (r.data.min != null) extra = ' (الحد: ' + U.fmt(r.data.min) + ')';
          else if (r.data.required != null) extra = ' (لازم ' + U.fmt(r.data.required) + ' عندك ' + U.fmt(r.data.available) + ')';
        }
        App.toast('فشل الطلب: ' + code + extra, true);
      }
    });
    form.appendChild(submit);
    body.appendChild(form);
  }

  async function loadWdList(listArea) {
    U.clearNode(listArea);
    var r = await Auth.request('/withdrawals/list?limit=20');
    if (!r.ok || !r.data || !r.data.ok) {
      listArea.appendChild(U.el('div', 'emptyNote', 'خطأ: ' + ((r.data && r.data.error) || ('http_' + r.status))));
      return;
    }
    var items = r.data.items || [];
    if (!items.length) { listArea.appendChild(U.el('div', 'emptyNote', 'ما فماش سحوبات')); return; }
    var stMap = { pending: 'معلّق ⏳', approved: 'موافق ✅', paid: 'مدفوع ✅', rejected: 'مرفوض ❌' };
    items.forEach(function (w) {
      var line = U.el('div', 'histLine');
      var dest = '';
      if (w.details && typeof w.details === 'object') {
        dest = w.details.fullName || w.details.iban || w.details.paypalEmail ||
          w.details.usdtAddress || w.details.postalAccount || w.details.flouciPhone ||
          w.details.d17ePhone || w.details.redotId || '';
      }
      line.appendChild(U.el('span', '', U.fmt(w.amount) + ' عملة (' + (w.method || '') +
        (dest ? ' — ' + dest : '') + ') → صافي ' + U.fmt(w.net_amount || w.amount)));
      line.appendChild(U.el('span', 'histStatus', stMap[w.status] || w.status));
      if (w.admin_note) line.appendChild(U.el('span', 'smallNote', 'ملاحظة: ' + w.admin_note));
      line.appendChild(U.el('span', 'smallNote', U.when(w.created_at)));
      listArea.appendChild(line);
    });
  }

  return {
    refreshBalance: refreshBalance,
    openShop: openShop,
    openWithdraw: openWithdraw,
    verifyReturn: verifyReturn
  };
})();
