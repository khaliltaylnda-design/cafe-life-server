'use strict';

// frontend/game-rummy.js — واجهة الرامي التونسي حسب rummy.js الحقيقي.
// رسائل السيرفر:
//   rum:state {room,status,host,hostIdx,you,seats[{name,score,opened,out,dead,n}],hand[{id,r,s}],
//             melds[{o,cards,k}],disc,stock,min,turn,ph,first,wasOpen,took,wager,wagerId,
//             wagerSettling,offer,rows,buy,buyName,buyScore,over,winner,ready}
//   rum:err {text} | rum:note {text} | rum:wager_offer | rum:wager_rejected | rum:wager_expired
// نبعثو:
//   rum:join {room} | rum:start | rum:draw {from:'d'/'s'} | rum:lay {groups:[[id,...]]}
//   rum:place {meld, cards:[id]} | rum:discard {card:id} | rum:flush | rum:next | rum:again
//   rum:leave | rum:buy {yes} | rum:wager_offer/accept/reject/cancel/counter
// السيرفر هو الحكم في: القواعد، المنع، الفرشة، الجوكر والسقوط 300.

var RumUI = (function () {
  var MIN_WAGER = 300, MAX_WAGER = 100000;
  var SUITS = [
    { sym: '♠', cls: 'ss' },
    { sym: '♥', cls: 'sh' },
    { sym: '♦', cls: 'sd' },
    { sym: '♣', cls: 'sc' }
  ];
  var RANKS = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' };

  var st = null;
  var isOpen = false;
  var room = null;
  var selected = {};     // cardId -> true
  var groupsDraft = [];  // مصفوفات card ids (للتنزيل)
  var meldTarget = -1;   // الباكو المختار للبلص
  var lastRowsKey = '';
  var buyShownFor = '';

  function cardNode(card, opts) {
    opts = opts || {};
    var d;
    if (!card) { d = U.el('div', 'card emptyCard'); return d; }
    var isJoker = !card.r;
    if (isJoker) {
      // ✅ CAFE-V4: جوكر احترافي
      d = U.playCard({ joker: true, cls: opts.cls || '' });
    } else {
      var suit = SUITS[card.s] || SUITS[0];
      // ✅ CAFE-V4: ورقة احترافية حقيقية — زوايا + pips/أوجه مصورة
      d = U.playCard({
        rank: RANKS[card.r] || String(card.r),
        suitSym: suit.sym,
        suitCls: suit.cls,
        cls: opts.cls || ''
      });
    }
    d.dataset.cid = String(card.id);
    if (opts.click) d.addEventListener('click', function () { opts.click(card); });
    return d;
  }

  function myTurn() {
    return !!(st && st.status === 'play' && st.you === st.turn);
  }

  function selList() {
    var out = [];
    for (var k in selected) if (selected[k]) out.push(Number(k));
    return out;
  }

  function toggleSel(card) {
    selected[card.id] = !selected[card.id];
    redraw();
  }

  // ---------- العناصر ----------

  function drawSeats() {
    var area = U.$('rumSeatsArea');
    U.clearNode(area);
    if (!st) { area.appendChild(U.el('div', 'emptyNote', 'نستنىو الطاولة...')); return; }
    (st.seats || []).forEach(function (s, i) {
      var d = U.el('div', 'seat' +
        (st.you === i ? ' mine' : '') +
        (st.turn === i && st.status === 'play' ? ' turn' : '') +
        (s.dead ? ' dead' : ''));
      var top = U.el('div', 'seatTop');
      top.appendChild(U.el('span', 'seatName', (i === st.hostIdx ? '👑 ' : '') + (s.name || 'لاعب' + (i + 1)) + (st.you === i ? ' (نتا)' : '')));
      top.appendChild(U.el('span', 'seatScore', s.score + ' نقطة'));
      d.appendChild(top);
      var badges = U.el('div', 'seatBadges');
      if (s.opened) badges.appendChild(U.el('span', 'badge ok', 'منع'));
      if (s.out) badges.appendChild(U.el('span', 'badge warn', 'خرج'));
      if (s.dead) badges.appendChild(U.el('span', 'badge dead', 'مات'));
      badges.appendChild(U.el('span', 'badge', s.n + ' ورقات'));
      d.appendChild(badges);
      area.appendChild(d);
    });
    if (!(st.seats || []).length) area.appendChild(U.el('div', 'emptyNote', 'الطاولة خاوية — ادعي صحابك'));
  }

  function drawMelds() {
    var area = U.$('rumMeldsArea');
    U.clearNode(area);
    if (!st) return;
    if (!(st.melds || []).length) {
      area.appendChild(U.el('div', 'emptyNote', 'ما فماش مجموعات في الطاولة'));
      return;
    }
    st.melds.forEach(function (m, i) {
      var box = U.el('div', 'meld' + (meldTarget === i ? ' sel' : ''));
      var head = U.el('div', 'meldHead');
      head.appendChild(U.el('span', '', (m.k || '') + ' — لاع(' + ((m.o != null && st.seats && st.seats[m.o]) ? st.seats[m.o].name : '') + ')'));
      if (myTurn() && st.ph === 'play' && (st.seats[st.you] || {}).opened) {
        var pickBtn = U.el('button', 'miniBtn', meldTarget === i ? 'مختار' : 'بلّص هنا');
        pickBtn.addEventListener('click', function () {
          meldTarget = (meldTarget === i) ? -1 : i;
          redraw();
        });
        head.appendChild(pickBtn);
      }
      box.appendChild(head);
      var cardsRow = U.el('div', 'cardsRow');
      (m.cards || []).forEach(function (c) { cardsRow.appendChild(cardNode(c)); });
      box.appendChild(cardsRow);
      area.appendChild(box);
    });
  }

  function drawCenter() {
    var area = U.$('rumCenterArea');
    U.clearNode(area);
    if (!st) return;
    var stockBox = U.el('div', 'stockBox');
    stockBox.appendChild(U.el('div', 'stockTop', 'الكوّة'));
    // ✅ CAFE-V4: ظهر الورقة المزخرف كيما الحقيقي (كوّة ممدودة)
    var stockVisual = U.el('div', 'stockVisual');
    var sv1 = U.playCard({ back: true, cls: 'backB1' });
    var sv2 = U.playCard({ back: true, cls: 'backB2' });
    var sv3 = U.playCard({ back: true, cls: 'backB3' });
    stockVisual.appendChild(sv1);
    stockVisual.appendChild(sv2);
    stockVisual.appendChild(sv3);
    stockBox.appendChild(stockVisual);
    stockBox.appendChild(U.el('div', 'stockCount', String(st.stock || 0)));
    area.appendChild(stockBox);
    var discBox = U.el('div', 'stockBox');
    discBox.appendChild(U.el('div', 'stockTop', 'المطيشة'));
    if (st.disc) {
      discBox.appendChild(cardNode(st.disc, {
        cls: (st.took && st.took === st.disc.id) ? 'tookCard' : ''
      }));
    } else {
      discBox.appendChild(U.el('div', 'card emptyCard'));
    }
    area.appendChild(discBox);
    var minBox = U.el('div', 'minBox');
    minBox.appendChild(U.el('div', '', 'المنع: ' + (st.min || 51) + ''));
    area.appendChild(minBox);
  }

  function drawHand() {
    var area = U.$('rumHandArea');
    U.clearNode(area);
    if (!st) return;
    (st.hand || []).forEach(function (c) {
      var cls = '';
      if (selected[c.id]) cls = 'sel';
      if (st.took === c.id) cls += ' tookCard';
      area.appendChild(cardNode(c, {
        cls: cls,
        click: (myTurn() && st.ph === 'play') ? function (card) { toggleSel(card); } : null
      }));
    });
    if (!(st.hand || []).length && st.status === 'play') {
      area.appendChild(U.el('div', 'emptyNote', 'يدك خاوية — تستنىو الجولة...'));
    }
  }

  function drawGroups() {
    var area = U.$('rumGroupsArea');
    U.clearNode(area);
    if (!groupsDraft.length) return;
    area.appendChild(U.el('div', 'optsHead', 'مجموعاتك للتنزيل:'));
    groupsDraft.forEach(function (g, gi) {
      var chip = U.el('div', 'groupChip');
      var row = U.el('div', 'cardsRow');
      g.forEach(function (cid) {
        var c = (st.hand || []).find(function (h) { return h.id === cid; });
        row.appendChild(cardNode(c));
      });
      chip.appendChild(row);
      var rm = U.el('button', 'miniBtn danger', 'حذف');
      rm.addEventListener('click', function () {
        groupsDraft.splice(gi, 1);
        redraw();
      });
      chip.appendChild(rm);
      area.appendChild(chip);
    });
  }

  function drawActions() {
    var area = U.$('rumActions');
    U.clearNode(area);
    if (!st) return;
    var row = U.el('div', 'btnRow');
    var seatCount = (st.seats || []).length;

    if (st.status === 'wait') {
      var startBtn = U.el('button', 'btn primary', 'ابدأ اللعبة (' + seatCount + ' لاعبين)');
      startBtn.disabled = seatCount < 2;
      startBtn.addEventListener('click', function () { Net.send({ type: 'rum:start' }); });
      row.appendChild(startBtn);
      row.appendChild(U.el('span', 'smallNote', '2 إلى 4 لاعبين — الرهان ينجم بين اثنين برك'));

      // ✅ الرهان صار في الصندوق الكبير فوق المقاعد (rumWagerTop)
    }

    if (st.status === 'play' && myTurn()) {
      if (st.ph === 'draw') {
        var ds = U.el('button', 'btn primary', 'اسحب من الكوّة');
        ds.addEventListener('click', function () { Net.send({ type: 'rum:draw', from: 's' }); });
        row.appendChild(ds);
        var dd = U.el('button', 'btn', 'هزّ المطيشة');
        dd.disabled = !st.disc;
        dd.addEventListener('click', function () { Net.send({ type: 'rum:draw', from: 'd' }); });
        row.appendChild(dd);
      } else if (st.ph === 'play') {
        var ag = U.el('button', 'btn small', 'زيد مجموعة من المختار');
        ag.addEventListener('click', function () {
          var ids = selList();
          if (ids.length < 3) { App.toast('المجموعة لازم 3 ورقات على الأقل', true); return; }
          groupsDraft.push(ids);
          selected = {};
          redraw();
        });
        row.appendChild(ag);
        var lay = U.el('button', 'btn primary', 'نزّل (' + groupsDraft.length + ')');
        lay.disabled = !groupsDraft.length;
        lay.addEventListener('click', function () {
          Net.send({ type: 'rum:lay', groups: groupsDraft });
          groupsDraft = [];
          selected = {};
          meldTarget = -1;
        });
        row.appendChild(lay);
        var place = U.el('button', 'btn small', 'بلّص (' + (meldTarget >= 0 ? 'باكو ' + meldTarget : 'اختار باكو') + ')');
        place.disabled = meldTarget < 0 || !selList().length;
        place.addEventListener('click', function () {
          if (meldTarget < 0 || !selList().length) return;
          Net.send({ type: 'rum:place', meld: meldTarget, cards: selList() });
          selected = {};
          meldTarget = -1;
        });
        row.appendChild(place);
        var dis = U.el('button', 'btn danger', 'طيّش المختارة');
        dis.disabled = selList().length !== 1;
        dis.addEventListener('click', function () {
          var ids = selList();
          if (ids.length !== 1) return;
          Net.send({ type: 'rum:discard', card: ids[0] });
          selected = {};
        });
        row.appendChild(dis);
        var flu = U.el('button', 'btn', 'فرشة');
        flu.addEventListener('click', function () {
          if (window.confirm('تفرش بكل شنو عندك؟ الفرشة الغالطة = 100 نقطة')) {
            Net.send({ type: 'rum:flush' });
            selected = {}; groupsDraft = [];
          }
        });
        row.appendChild(flu);
        if (st.took) {
          row.appendChild(U.el('span', 'smallNote red', 'هزيت المطيشة — لازم تمنع أو تفرش وإلا 100!'));
        }
      }
    }

    if (st.status === 'round') {
      var readyDone = (st.ready || []).indexOf(Net.my.id) >= 0;
      var nx = U.el('button', 'btn primary', readyDone ? 'تستنى الآخرين (' + (st.ready || []).length + ')' : 'الجولة اللي بعد');
      if (st.buy) {
        // نستنى قرار الشرا
      } else {
        nx.addEventListener('click', function () { Net.send({ type: 'rum:next' }); });
        row.appendChild(nx);
      }
    }

    if (st.status === 'end') {
      row.appendChild(U.el('span', 'winNote', '🏆 الفايز: ' + (st.winner || '—')));
      var ag2 = U.el('button', 'btn primary', 'لعبة جديدة');
      ag2.addEventListener('click', function () { Net.send({ type: 'rum:again' }); });
      row.appendChild(ag2);
    }

    var leaveBtn = U.el('button', 'btn', 'خروج');
    leaveBtn.addEventListener('click', function () { close(); });
    row.appendChild(leaveBtn);
    area.appendChild(row);
  }

  function drawInfo() {
    var area = U.$('rumInfoArea');
    U.clearNode(area);
    if (!st) { area.appendChild(U.el('div', 'emptyNote', '')); return; }
    var phase = '';
    if (st.status === 'wait') phase = 'استنى اللاعبين / ابدأ اللعبة';
    else if (st.status === 'play') {
      phase = myTurn()
        ? (st.ph === 'draw' ? 'سحب' : 'لعبك — نزّل، بلّص أو طيّش')
        : 'دور خصمك...';
      if ((st.wasOpen || false) && myTurn()) phase += ' (نتا فاتح)';
    }
    else if (st.status === 'round') phase = 'الجولة كملت';
    else if (st.status === 'end') phase = 'المباراة كملت';
    area.appendChild(U.el('div', 'statusLine', phase));
    if (st.wager) {
      var youSeat = (st.seats || [])[st.you];
      area.appendChild(U.el('div', 'wagerLine', '🏆 رهان نشيط: ' + U.fmt(st.wager) + ' عملة لكل واحد' + (st.wagerSettling ? ' — يتسوّا توّا...' : '')));
    }
    if (st.stock === 0) area.appendChild(U.el('div', 'smallNote', 'الكوّة خلاص — السحب من المطيشة برك'));
  }

  function showRowsModal() {
    if (!st || !st.rows || !(st.rows.length)) return;
    var key = JSON.stringify(st.rows);
    if (lastRowsKey === key) return;
    lastRowsKey = key;
    App.showRumRows(st.rows);
  }

  function showBuyModal() {
    if (!st || !st.buy) { buyShownFor = ''; return; }
    if (buyShownFor === st.buyName + ':' + (st.rows || []).length) return;
    buyShownFor = st.buyName + ':' + (st.rows || []).length;
    App.showBuyChoice(function (yes) {
      Net.send({ type: 'rum:buy', yes: !!yes });
    });
  }

  // ✅ صندوق الرهان الكبير فوق المقاعد — مدفوع بالحالة
  function drawWagerTop() {
    var host = U.$('rumWagerTop');
    if (!host) return;
    U.clearNode(host);
    if (!st || st.status !== 'wait') return;
    var seats = st.seats || [];
    if (seats.length !== 2) return; // الرهان بين لاعبين اثنين برك
    if (st.you !== 0 && st.you !== 1) return;
    var opp = seats[(st.you === 0) ? 1 : 0];
    host.appendChild(U.wagerTop({
      st: st, seat: true, myId: Net.my.id, opponent: ((opp && opp.name) || 'خصمك'),
      send: function (o) { Net.send(o); },
      toast: function (t, bad) { App.toast(t, bad); },
      min: MIN_WAGER, max: MAX_WAGER, prefix: 'rum:'
    }));
  }

  function redraw() {
    drawWagerTop();
    drawSeats();
    drawMelds();
    drawCenter();
    drawHand();
    drawGroups();
    drawActions();
    drawInfo();
    showRowsModal();
    showBuyModal();
  }

  function open(tableIdx) {
    if (!Net.isConnected()) { App.toast('ما فماش اتصال بالسيرفر', true); return; }
    var r = 't' + tableIdx + 'rum';
    if (room && room !== r) close(false);
    room = r;
    isOpen = true;
    selected = {}; groupsDraft = []; meldTarget = -1;
    U.$('rumPanel').hidden = false;
    Cafe.uiOpen(true);
    st = null;
    redraw();
    Net.send({ type: 'rum:join', room: room });
  }

  function close(leave) {
    if (leave !== false) Net.send({ type: 'rum:leave' });
    isOpen = false; room = null;
    selected = {}; groupsDraft = []; meldTarget = -1;
    U.$('rumPanel').hidden = true;
    Cafe.uiOpen(!(U.$('chessPanel').hidden && U.$('shkPanel').hidden && U.$('rumPanel').hidden));
  }

  Net.on('rum:state', function (d) {
    st = d;
    if (isOpen) redraw();
  });
  Net.on('rum:err', function (d) {
    // أخطاء السيرفر تاع الرامي أصلًا بالعربية — وإلا رسالة عامة
    var t = String((d && d.text) || '');
    if (/^[A-Za-z]/.test(t)) t = 'مشكلة — عاود جرّب';
    App.toast('رامي: ' + (t || 'مشكلة — عاود جرّب'), true);
  });
  Net.on('rum:note', function (d) {
    App.toast('رامي: ' + (d.text || ''), false);
  });
  Net.on('rum:wager_offer', function (d) {
    App.toast('🔔 ' + (d.byName || 'خصمك') + ' عرض عليك رهان ' + U.fmt(d.amount) + ' عملة — صندوق القبول فوق المقاعد', false);
  });
  Net.on('rum:wager_rejected', function (d) {
    App.toast('خصمك رفض الرهان — رجعتك فلوسك', true);
  });
  Net.on('rum:wager_cancelled', function (d) {
    App.toast((d.byName || 'خصمك') + ' لغا العرض وارجعتلو فلوسو', false);
  });
  Net.on('rum:wager_expired', function (d) {
    App.toast('انتهى وقت الرهان وارجعت الفلوس', true);
  });

  return {
    open: open,
    close: close,
    isOpen: function () { return isOpen; }
  };
})();
