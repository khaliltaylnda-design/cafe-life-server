'use strict';

// frontend/game-shkobba.js — واجهة الشكبة (Shkobba) حسب shkobba.js الحقيقي.
// رسائل السيرفر:
//   shk:state {room,status,goal,table[],score,names,turn,deck,nHand,taken,sk,last,summary,winner,forfeit,ready,wager,wagerId,offer,you,hand,opts}
//   shk:err {text} | shk:wager_offer | shk:wager_rejected | shk:wager_expired
// نبعثو:
//   shk:join {room} | shk:leave | shk:play {card, take[]} | shk:next | shk:goal {goal}
//   shk:again | shk:wager_* (مثل الشطرنج)
// الخيارات من opts (السيرفر يحسب القبضات الشرعية): combo = مصفوفة أوراق الطاولة.

var ShkUI = (function () {
  var MIN_WAGER = 300, MAX_WAGER = 100000;
  var SUITS = { d: { sym: '♦', cls: 'sd', name: 'دينار' }, c: { sym: '♣', cls: 'sc', name: 'كبة' }, s: { sym: '♠', cls: 'ss', name: 'صات' }, b: { sym: '♥', cls: 'sb', name: 'بريم' } };

  var st = null;
  var isOpen = false;
  var room = null;
  var selCard = null;   // الورقة المختارة من اليد
  var comboIdx = -1;    // خيار القبضة المختار

  function cardEl(code, opts) {
    opts = opts || {};
    var suit = SUITS[code[0]] || SUITS.d;
    var num = code.slice(1);
    var d = U.el('div', 'card ' + suit.cls + (opts.cls ? ' ' + opts.cls : ''));
    d.dataset.card = code;
    d.appendChild(U.el('div', 'cardNum', num === '1' ? 'A' : num));
    d.appendChild(U.el('div', 'cardSym', suit.sym));
    if (opts.label) d.appendChild(U.el('div', 'cardTag', opts.label));
    if (opts.click) d.addEventListener('click', function (e) { opts.click(e, d); });
    return d;
  }

  function myTurn() {
    return !!(st && st.status === 'play' && (st.you === 'a' || st.you === 'b') && st.turn === st.you);
  }

  function optionsFor(card) {
    if (!st || !st.opts) return undefined;
    return st.opts[card];
  }

  function drawTable() {
    var area = U.$('shkTableArea');
    U.clearNode(area);
    if (!st) { area.appendChild(U.el('div', 'emptyNote', 'نستنىو الطاولة...')); return; }
    var last2 = st.last || null;
    var takeSet = (last2 && last2.take) ? last2.take.join(',') : '';
    st.table.forEach(function (code) {
      var isLastTake = takeSet.indexOf(code) >= 0;
      var isLastPlay = last2 && last2.card === code && takeSet.indexOf(code) < 0;
      area.appendChild(cardEl(code, {
        cls: isLastTake ? 'taken' : (isLastPlay ? 'played' : ''),
        label: isLastTake ? 'مأخوذة' : (isLastPlay ? 'آخر ورقة' : '')
      }));
    });
    if (!st.table.length) area.appendChild(U.el('div', 'emptyNote', 'الطاولة خاوية'));
  }

  function drawHand() {
    var area = U.$('shkHandArea');
    U.clearNode(area);
    if (!st) { area.appendChild(U.el('div', 'emptyNote', '')); return; }
    if (st.you === 's') {
      area.appendChild(U.el('div', 'emptyNote', 'نتا مشاهد'));
      return;
    }
    (st.hand || []).forEach(function (code) {
      area.appendChild(cardEl(code, {
        cls: (selCard === code) ? 'sel' : '',
        click: function () {
          if (!myTurn()) return;
          selCard = (selCard === code) ? null : code;
          comboIdx = -1;
          redraw();
        }
      }));
    });
  }

  function drawOpts() {
    var area = U.$('shkOptsArea');
    U.clearNode(area);
    if (!st || st.you === 's') return;
    if (!myTurn()) {
      if (st.status === 'play') area.appendChild(U.el('div', 'emptyNote', 'دور خصمك...'));
      return;
    }
    if (!selCard) {
      area.appendChild(U.el('div', 'emptyNote', 'اختار ورقة من يدك'));
      return;
    }
    var opts = optionsFor(selCard);
    if (opts === undefined) { area.appendChild(U.el('div', 'emptyNote', 'اختار ورقة من يدك')); return; }
    if (opts.length === 0) {
      var drop = U.el('button', 'btn primary', 'طيّح الورقة (' + selCard + ')');
      drop.addEventListener('click', function () {
        Net.send({ type: 'shk:play', card: selCard, take: [] });
        selCard = null;
      });
      area.appendChild(drop);
      area.appendChild(U.el('div', 'smallNote', 'ما فماش قبضة ممكنة — تنطرح في الطاولة'));
      return;
    }
    area.appendChild(U.el('div', 'optsHead', 'كيفاش تاخذ بـ ' + selCard + '؟'));
    opts.forEach(function (combo, i) {
      var b = U.el('button', 'optBtn' + (comboIdx === i ? ' sel' : ''));
      b.appendChild(U.el('span', '', combo.join(' + ')));
      b.addEventListener('click', function () {
        comboIdx = (comboIdx === i) ? -1 : i;
        redraw();
      });
      area.appendChild(b);
    });
    var okBtn = U.el('button', 'btn primary', 'أكّد اللعب');
    okBtn.addEventListener('click', function () {
      if (comboIdx < 0) { App.toast('اختار قبضة من الخيارات', true); return; }
      Net.send({ type: 'shk:play', card: selCard, take: opts[comboIdx].slice() });
      selCard = null;
      comboIdx = -1;
    });
    area.appendChild(okBtn);
  }

  function drawInfo() {
    var area = U.$('shkInfoArea');
    U.clearNode(area);
    if (!st) { area.appendChild(U.el('div', 'emptyNote', 'نستنىو الطاولة...')); return; }

    var names = st.names || { a: '', b: '' };
    var head = U.el('div', 'rowline');
    head.appendChild(U.el('span', '', '🅰 ' + (names.a || '—') + ' [' + (st.score ? st.score.a : 0) + ']'));
    head.appendChild(U.el('span', '', '🅱 ' + (names.b || '—') + ' [' + (st.score ? st.score.b : 0) + ']'));
    head.appendChild(U.el('span', 'youBadge', st.you === 'a' ? '(نتا A)' : st.you === 'b' ? '(نتا B)' : '(مشاهد)'));
    area.appendChild(head);

    var line2 = U.el('div', 'rowline');
    line2.appendChild(U.el('span', '', 'الهدف: ' + st.goal));
    line2.appendChild(U.el('span', '', 'الكوّة: ' + st.deck));
    var taken = st.taken || { a: 0, b: 0 };
    var sk = st.sk || { a: 0, b: 0 };
    line2.appendChild(U.el('span', '', 'مأخوذ: ' + taken.a + '/' + taken.b));
    line2.appendChild(U.el('span', '', 'شكوبات: ' + sk.a + '/' + sk.b));
    area.appendChild(line2);

    var statusLine = '';
    if (st.status === 'wait') statusLine = 'استنى اللاعب الثاني';
    else if (st.status === 'play') statusLine = st.turn === 'a' ? 'دور A' : 'دور B';
    else if (st.status === 'round') statusLine = 'الجولة كملت — ' + st.ready.length + ' ضغطو الجاية';
    else if (st.status === 'end') statusLine = 'المباراة كملت';
    area.appendChild(U.el('div', 'statusLine', statusLine));

    if (lastText()) area.appendChild(U.el('div', 'smallNote', lastText()));
    if (st.forfeit) area.appendChild(U.el('div', 'smallNote red', st.forfeit));
    if (st.wager) area.appendChild(U.el('div', 'wagerLine', '🏆 رهان نشيط: ' + U.fmt(st.wager) + ' عملة لكل واحد'));
  }

  function lastText() {
    if (!st || !st.last) return '';
    var l = st.last;
    var s = l.who + ' لعب ' + l.card;
    if (l.take && l.take.length) s += ' وأخذ ' + l.take.join(' + ');
    if (l.shk) s += ' — شكبة!';
    return s;
  }

  function drawSide() {
    var side = U.$('shkSide');
    U.clearNode(side);
    if (!st) return;
    var seat = st.you === 'a' || st.you === 'b';

    // الهدف — فقط مقعد A (كيما شروط shkGoal في السيرفر)
    if (st.you === 'a' && ['wait', 'round', 'end'].indexOf(st.status) >= 0) {
      var goalBox = U.el('div', 'wagerBox');
      goalBox.appendChild(U.el('div', 'wagerTitle', 'هدف النقاط'));
      var rowG = U.el('div', 'btnRow');
      [11, 21, 31].forEach(function (g) {
        var b = U.el('button', 'btn small' + (st.goal === g ? ' primary' : ''), String(g));
        b.addEventListener('click', function () {
          Net.send({ type: 'shk:goal', goal: g });
        });
        rowG.appendChild(b);
      });
      goalBox.appendChild(rowG);
      side.appendChild(goalBox);
    }

    // ✅ الرهان صار في الصندوق الكبير فوق الطاولة (shkWagerTop)

    var row = U.el('div', 'btnRow');
    if (st.status === 'round' && seat) {
      var readyDone = st.ready.indexOf(st.you) >= 0;
      var nxt = U.el('button', 'btn primary', readyDone ? 'تستنى خصمك...' : 'الجولة اللي بعد');
      nxt.addEventListener('click', function () { Net.send({ type: 'shk:next' }); });
      row.appendChild(nxt);
    }
    if (st.status === 'end' && seat && st.winner) {
      var winnerText = st.winner === 'a' ? (st.names.a || 'A') : (st.names.b || 'B');
      row.appendChild(U.el('span', 'winNote', '🏆 الفايز: ' + winnerText));
      var ag = U.el('button', 'btn primary', 'لعبة جديدة');
      ag.addEventListener('click', function () { Net.send({ type: 'shk:again' }); });
      row.appendChild(ag);
    }
    var leaveBtn = U.el('button', 'btn', 'خروج');
    leaveBtn.addEventListener('click', function () { close(); });
    row.appendChild(leaveBtn);
    side.appendChild(row);
  }

  var lastSummaryKey = '';

  function showSummary() {
    if (!st || !st.summary) return;
    var key = JSON.stringify(st.summary);
    if (lastSummaryKey === key) return;
    lastSummaryKey = key;
    if (st.status === 'round' || st.status === 'end') {
      App.showRows(
        (st.status === 'end' ? 'نتيجة الجولة الأخيرة' : 'نتيجة الجولة'),
        st.summary.lines.map(function (ln) {
          return { k: ln.k, a: ln.a, b: ln.b, w: ln.w === 'a' ? 'A' : ln.w === 'b' ? 'B' : '—' };
        }),
        st.summary.pts
      );
    }
  }

  // ✅ صندوق الرهان الكبير فوق الطاولة — مدفوع بالحالة
  function drawWagerTop() {
    var host = U.$('shkWagerTop');
    if (!host) return;
    U.clearNode(host);
    if (!st || st.status !== 'wait') return;
    var seat = st.you === 'a' || st.you === 'b';
    if (!seat) return;
    var opponent = st.you === 'a' ? (st.names && st.names.b) : (st.names && st.names.a);
    if (!opponent) opponent = 'خصمك';
    host.appendChild(U.wagerTop({
      st: st, seat: true, myId: Net.my.id, opponent: opponent,
      send: function (o) { Net.send(o); },
      toast: function (t, bad) { App.toast(t, bad); },
      min: MIN_WAGER, max: MAX_WAGER, prefix: 'shk:'
    }));
  }

  function redraw() {
    drawWagerTop();
    drawInfo();
    drawTable();
    drawHand();
    drawOpts();
    drawSide();
    showSummary();
  }

  function open(tableIdx) {
    if (!Net.isConnected()) { App.toast('ما فماش اتصال بالسيرفر', true); return; }
    var r = 't' + tableIdx + 'shk';
    if (room && room !== r) close(false);
    room = r;
    isOpen = true;
    selCard = null; comboIdx = -1;
    U.$('shkPanel').hidden = false;
    Cafe.uiOpen(true);
    st = null;
    redraw();
    Net.send({ type: 'shk:join', room: room });
  }

  function close(leave) {
    if (leave !== false) Net.send({ type: 'shk:leave' });
    isOpen = false; room = null; selCard = null;
    U.$('shkPanel').hidden = true;
    Cafe.uiOpen(!(U.$('chessPanel').hidden && U.$('shkPanel').hidden && U.$('rumPanel').hidden));
  }

  Net.on('shk:state', function (d) {
    st = d;
    if (isOpen) redraw();
  });
  // ✅ ترجمة أخطاء السيرفر للعربية — ما تبانش إنجليزية أبداً
  var SHK_ERR = {
    'Invalid room ID': 'رقم الطاولة غالط',
    'Game already started': 'اللعبة بدات',
    'Not seated': 'ماكاش مقعدك في هذي الطاولة',
    'Invalid wager amount': 'مبلغ الرهان غالط (من 300 إلى 100,000)',
    'An offer already exists': 'فما عرض رهان معلّق — اقبله ولا ارفضه',
    'Invalid wager id': 'رقم الرهان غالط',
    'Offer not available': 'العرض انتهى ولا خذاوه غيرك',
    'You cannot accept your own offer': 'ما تنجمش تقبل عرضك',
    'You cannot reject your own offer': 'ما تنجمش ترفض عرضك',
    'You cannot counter your own offer': 'ما تنجمش تعمل عرض مضاد على عرضك',
    'You cannot wager against yourself': 'ما تنجمش تراهن ضد روحك',
    'Another action is in progress': 'عملية أخرى في الطريق — استنى شوية',
    'Another wager is active; please retry in a moment': 'فما رهان آخر في الطاولة — عاود بعد شوية',
    'Offer expired or was taken': 'العرض انتهى ولا خذاوه غيرك',
    'Wager not found': 'الرهان ما لقيناهوش',
    'Invalid card': 'ورقة غالطة',
    'Invalid choice': 'اختيار غالط',
    'Cannot take': 'ما تنجمش تاخذ هذي الكروت',
    'Invalid take card': 'ورقة الغنيمة غالطة',
    'Previous wager still settling': 'الرهان الفارط يتسوّا — استنى شوية'
  };
  Net.on('shk:err', function (d) {
    var t = String((d && d.text) || '');
    var m = t.match(/Not enough tokens \(need (\d+), have (\d+)\)/);
    var ar;
    if (m) ar = 'رصيدك ما يكفيش (لازم ' + U.fmt(m[1]) + '، عندك ' + U.fmt(m[2]) + ')';
    else ar = SHK_ERR[t] || 'مشكلة — عاود جرّب';
    App.toast('شكبة: ' + ar, true);
  });
  Net.on('shk:wager_offer', function (d) {
    App.toast('🔔 ' + (d.byName || 'خصمك') + ' عرض عليك رهان ' + U.fmt(d.amount) + ' عملة — صندوق القبول فوق الطاولة', false);
  });
  Net.on('shk:wager_rejected', function (d) {
    App.toast('خصمك رفض الرهان — رجعتك فلوسك', true);
  });
  Net.on('shk:wager_cancelled', function (d) {
    App.toast((d.byName || 'خصمك') + ' لغا العرض وارجعتلو فلوسو', false);
  });
  Net.on('shk:wager_expired', function (d) {
    App.toast('انتهى وقت الرهان وارجعت الفلوس', true);
  });

  return {
    open: open,
    close: close,
    isOpen: function () { return isOpen; }
  };
})();
