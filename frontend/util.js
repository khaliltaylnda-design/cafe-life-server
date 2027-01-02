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
  // o = { st, seat, myId, opponent, send, toast, min, max, prefix }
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

  // ============ ✅ PLAY-CARD — أوراق لعب احترافية حقيقية ============
  // مواضع الـ pips في قلب الورقة (٪) — [x, y] — كيما الورقة الحقيقية
  // ✅ مواضع الـ pips في المنطقة الوسطية برك (y بين 22% و 78%):
  // الزوايا الفوقانية والتحتانية تبقا خالية للرقم والرمز — كيما الورقة الحقيقية بالضبط
  var PIPS = {
    2:  [[50, 30], [50, 70]],
    3:  [[50, 26], [50, 50], [50, 74]],
    4:  [[36, 30], [64, 30], [36, 70], [64, 70]],
    5:  [[36, 30], [64, 30], [50, 50], [36, 70], [64, 70]],
    6:  [[36, 28], [64, 28], [36, 50], [64, 50], [36, 72], [64, 72]],
    7:  [[36, 28], [64, 28], [50, 39], [36, 50], [64, 50], [36, 72], [64, 72]],
    8:  [[36, 28], [64, 28], [50, 39], [36, 50], [64, 50], [50, 61], [36, 72], [64, 72]],
    9:  [[36, 26], [64, 26], [36, 41], [64, 41], [50, 50], [36, 59], [64, 59], [36, 74], [64, 74]],
    10: [[36, 26], [64, 26], [50, 34], [36, 41], [64, 41], [36, 59], [64, 59], [50, 66], [36, 74], [64, 74]]
  };
  // وجوه الأوراق المصورة — فارس ♞ / ملكة ♛ / ملك ♚
  // ✅ وجوه مزخرفة بحروف واضحة (J/Q/K) — بلا رموز حيوانات
  var FACES = { J: 'J', Q: 'Q', K: 'K' };

  function mkPip(sym, x, y, flip) {
    var p = el('div', 'cPip' + (flip ? ' flip' : ''));
    p.textContent = sym;
    p.style.left = x + '%';
    p.style.top = y + '%';
    return p;
  }

  // cfg = { rank, suitSym, suitCls, cls, label, back, joker }
  //   rank: 'A' | '2'..'10' | 'J' | 'Q' | 'K'   (نفس القيم — ما تبدلتش)
  //   suitSym: '♠' | '♥' | '♦' | '♣'            (نفس الرموز — ما تبدلتش)
  function playCard(cfg) {
    cfg = cfg || {};
    var cls = (cfg.cls ? ' ' + cfg.cls : '');

    // ---- ظهر الورقة المزخرف ----
    if (cfg.back) {
      var b = el('div', 'card back' + cls);
      var bx = el('div', 'cBack');
      bx.appendChild(el('div', 'cBackOrn', '✦'));
      b.appendChild(bx);
      if (cfg.label) b.appendChild(el('div', 'cardTag', cfg.label));
      return b;
    }

    // ---- الجوكر ----
    if (cfg.joker) {
      var j = el('div', 'card cjoker' + cls);
      var jn = el('div', 'cJoker');
      jn.appendChild(el('div', 'cJokerTxt', 'JOKER'));
      jn.appendChild(el('div', 'cJokerFlourish', '❦'));
      var jn2 = el('div', 'cJokerTxt', 'JOKER');
      jn2.style.transform = 'rotate(180deg)';
      jn.appendChild(jn2);
      j.appendChild(jn);
      j.appendChild(el('div', 'cCorner tl', 'J'));
      j.appendChild(el('div', 'cCorner br', 'J'));
      if (cfg.label) j.appendChild(el('div', 'cardTag', cfg.label));
      return j;
    }

    var rank = String(cfg.rank || '');
    var sym = cfg.suitSym || '';
    var card = el('div', 'card ' + (cfg.suitCls || '') + cls);

    // ---- الزوايا: الرقم + الرمز (فوق-يمين و تحت-يسار مدور 180°) ----
    var tl = el('div', 'cCorner tl');
    tl.appendChild(el('div', 'cRank', rank));
    tl.appendChild(el('div', 'cSm', sym));
    card.appendChild(tl);
    var br = el('div', 'cCorner br');
    br.appendChild(el('div', 'cRank', rank));
    br.appendChild(el('div', 'cSm', sym));
    card.appendChild(br);

    // ---- القلب ----
    var n = parseInt(rank, 10);
    if (rank === 'A') {
      // الآس: رمز كبير في القلب
      var big = el('div', 'cPip big');
      big.textContent = sym;
      card.appendChild(big);
    } else if (FACES[rank]) {
      // أوراق مصورة: فارس/ملكة/ملك — مرسومين بوضوح
      var face = el('div', 'cFace');
      face.appendChild(el('div', 'cFaceFlourish', '❦'));
      face.appendChild(el('div', 'cFaceChar', FACES[rank]));
      face.appendChild(el('div', 'cFaceSuitTop', sym));
      face.appendChild(el('div', 'cFaceSuitBot', sym));
      face.appendChild(el('div', 'cFaceFlourish', '❦'));
      card.appendChild(face);
    } else if (n >= 2 && n <= 10 && PIPS[n]) {
      // أرقام: نفس مواضع الورقة الحقيقية
      PIPS[n].forEach(function (pos) {
        card.appendChild(mkPip(sym, pos[0], pos[1], pos[1] > 50));
      });
    }

    if (cfg.label) card.appendChild(el('div', 'cardTag', cfg.label));
    return card;
  }

  return {
    $: $, el: el, clearNode: clearNode, fmt: fmt, fmtClock: fmtClock,
    clamp: clamp, when: when, cleanChat: cleanChat, toggle: toggle,
    wagerTop: wagerTop,
    playCard: playCard
  };
})();
