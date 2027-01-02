'use strict';

// frontend/util.js — أدوات مشتركة للواجهة (بدون أي اعتمادية خارجية)

var U = (function () {
  function $(id) { return document.getElementById(id); }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = String(text);
    return e;
  }

  function clearNode(node) {
    while (node && node.firstChild) node.removeChild(node.firstChild);
  }

  function fmt(n) {
    n = Number(n);
    if (!isFinite(n)) return '0';
    try { return n.toLocaleString('en-US'); } catch (e) { return String(n); }
  }

  function fmtClock(ms) {
    ms = Math.max(0, Math.floor(Number(ms) || 0));
    var s = Math.floor(ms / 1000);
    var m = Math.floor(s / 60);
    s = s % 60;
    if (s < 10) s = '0' + s;
    return m + ':' + s;
  }

  function clamp(n, a, b) {
    n = Number(n);
    if (n < a) return a;
    if (n > b) return b;
    return n;
  }

  function when(iso) {
    try {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '';
      return d.toLocaleString('ar-TN');
    } catch (e) { return String(iso || ''); }
  }

  // تنظيف نص الشات (نفس منطق السيرفر + حماية الحقن)
  function cleanChat(s) {
    return String(s == null ? '' : s)
      .replace(/[\u0000-\u001f\u007f<>]/g, '')
      .trim()
      .slice(0, 80);
  }

  function toggle(node, show) {
    if (node) node.hidden = !show;
  }

  // ============ ✅ WAGER-TOP — صندوق الرهان الكبير (موحّد للألعاب الثلاثة) ============
  // o = {
  //   st         : حالة الغرفة من السيرفر {status, offer{wagerId,amount,by,byName}}
  //   seat       : true إذا اللاعب جالس في الطاولة (ينجم يرهن)
  //   myId       : Net.my.id باش نعرفو شكون صاحب العرض
  //   opponent   : اسم الخصم (للعرض "تستنى في فلان")
  //   send       : function(payload) — يرسل للسيرفر (Net.send)
  //   toast      : function(text, bad) — رسائل للمستخدم
  //   min, max   : حدود الرهان (300 / 100000)
  //   prefix     : 'chess:' | 'shk:' | 'rum:'
  // }
  // القرارات كلها من الحالة (state-driven):
  //   - عرض معلّق من خصمك → صندوق كبير: "فلان عرض عليك رهان N" + زرين اقبل/ارفض
  //   - عرضك انت معلّق → "تستنى في فلان" + زر إلغاء العرض
  //   - ما فماش عرض → خانة المبلغ + زر اعرض رهان
  //   - قبل/بعد wait → ما يبانش شي (الرهان النشيط يتبين في info برك بعد القبول)
  function wagerTop(o) {
    var st = o.st;
    var root = el('div');
    if (!st || st.status !== 'wait' || !o.seat) return root;

    var offer = st.offer || null;

    if (offer) {
      var wagerId = offer.wagerId;
      var amount = Number(offer.amount) || 0;
      var mine = (offer.by === o.myId) || (offer.mine === true);

      if (mine) {
        // ---- نتا اللي عرضت: تستنى + زر إلغاء ----
        var boxMine = el('div', 'wTopBox mine');
        boxMine.appendChild(el('div', 'wTopTitle', '⏳ تستنى في ' + (o.opponent || 'خصمك') + ' يقبل رهان ' + fmt(amount) + ' عملة'));
        boxMine.appendChild(el('div', 'wTopSub', 'الفلوس محجوزة — تنجم تلغي العرض وترجعلك'));
        var cancelBtn = el('button', 'btn danger wTopSingle', 'إلغاء العرض');
        cancelBtn.addEventListener('click', function () {
          o.send({ type: o.prefix + 'wager_cancel', wagerId: wagerId });
          o.toast('أرسلنا الإلغاء — رصيدك يرجع دغيا', false);
        });
        boxMine.appendChild(cancelBtn);
        root.appendChild(boxMine);
      } else {
        // ---- خصمك عرض: زرين كبار اقبل / ارفض ----
        var boxIn = el('div', 'wTopBox incoming');
        boxIn.appendChild(el('div', 'wTopTitle', '⏳ ' + (offer.byName || 'خصمك') + ' عرض عليك رهان ' + fmt(amount) + ' عملة'));
        boxIn.appendChild(el('div', 'wTopSub', 'إذا قبلت يتخصم من الزوز واللي يربح ياخد الضعف — عندك دقيقة'));
        var btns = el('div', 'wTopBtns');
        var acc = el('button', 'btn primary', 'اقبل الرهان ✔');
        acc.addEventListener('click', function () {
          o.send({ type: o.prefix + 'wager_accept', wagerId: wagerId });
          o.toast('أرسلنا القبول — اللعبة تبدا دغيا', false);
        });
        var rej = el('button', 'btn danger', 'ارفض ✖');
        rej.addEventListener('click', function () {
          o.send({ type: o.prefix + 'wager_reject', wagerId: wagerId });
          o.toast('رفضت العرض — رجعت الفلوس لصاحبها', false);
        });
        btns.appendChild(acc);
        btns.appendChild(rej);
        boxIn.appendChild(btns);
        root.appendChild(boxIn);
      }
    } else {
      // ---- ما فماش عرض معلّق → خانة المبلغ + زر اعرض رهان ----
      var boxOffer = el('div', 'wTopBox offer');
      boxOffer.appendChild(el('div', 'wTopTitle', '⚽ اعرض رهان على ' + (o.opponent || 'خصمك')));
      var rowB = el('div', 'wTopRow');
      var inp = el('input', 'wTopAmount');
      inp.type = 'number'; inp.min = o.min; inp.max = o.max; inp.step = 1;
      inp.value = 300; inp.dir = 'ltr';
      var go = el('button', 'btn primary', 'اعرض رهان');
      go.addEventListener('click', function () {
        var n = parseInt(inp.value, 10);
        if (!Number.isInteger(n) || n < o.min || n > o.max) {
          o.toast('مبلغ غالط — من ' + o.min + ' إلى ' + fmt(o.max) + ' عملة', true);
          return;
        }
        o.send({ type: o.prefix + 'wager_offer', amount: n });
      });
      rowB.appendChild(inp);
      rowB.appendChild(go);
      boxOffer.appendChild(rowB);
      boxOffer.appendChild(el('div', 'wTopSub', 'لو خصمك عرض قبلك يظهرلك صندوق القبول هنا مباشرة'));
      root.appendChild(boxOffer);
    }
    return root;
  }

  return {
    $: $, el: el, clearNode: clearNode, fmt: fmt, fmtClock: fmtClock,
    clamp: clamp, when: when, cleanChat: cleanChat, toggle: toggle,
    wagerTop: wagerTop
  };
})();
