'use strict';

// frontend/game-chess.js — واجهة الشطرنج حسب chess.js الحقيقي.
// رسائل السيرفر:
//   chess:state {room,fen,turn,status,result,last,san,draw,clock,check,white,black,wager,wagerId,offer,you,moves}
//   chess:err {code,text} | chess:wager_offer | chess:wager_rejected | chess:wager_expired
// نبعتو:
//   chess:join {room} | chess:leave | chess:move {from,to,promo}
//   chess:resign | chess:again | chess:draw | chess:accept | chess:decline
//   chess:wager_offer {amount} | chess:wager_accept {wagerId} | chess:wager_reject {wagerId}
//   | chess:wager_counter {wagerId, amount}
// السيرفر هو الحكم: الحركات القانونية من moves، الساعة من clock، النتيجة من result.

var ChessUI = (function () {
  var MIN_WAGER = 300, MAX_WAGER = 100000;

  var st = null;
  var stAt = 0;
  var sel = null;
  var isOpen = false;
  var room = null;
  var clockTimer = 0;

  var PIECES = {
    'K': '♔', 'Q': '♕', 'R': '♖', 'B': '♗', 'N': '♘', 'P': '♙',
    'k': '♚', 'q': '♛', 'r': '♜', 'b': '♝', 'n': '♞', 'p': '♟'
  };

  function board() {
    if (!st) return null;
    var rows = String(st.fen || '').split(' ')[0].split('/');
    var map = {};
    for (var r = 0; r < 8 && r < rows.length; r++) {
      var rank = 8 - r;
      var file = 0;
      for (var i = 0; i < rows[r].length; i++) {
        var c = rows[r][i];
        if (c >= '1' && c <= '8') { file += Number(c); continue; }
        var sq = 'abcdefgh'[file] + rank;
        map[sq] = c;
        file++;
      }
    }
    return map;
  }

  function myTurn() {
    return !!(st && st.status === 'play' && st.you === st.turn && st.moves);
  }

  function sqName(file, rank) { return 'abcdefgh'[file] + rank; }

  function drawBoard() {
    var wrap = U.$('chessBoard');
    if (!wrap) return;
    U.clearNode(wrap);
    if (!st) {
      wrap.appendChild(U.el('div', 'emptyNote', 'ما فماش لعبة توّا — نستنىو حالة الطاولة...'));
      return;
    }
    var b = board();
    var files = [0, 1, 2, 3, 4, 5, 6, 7];
    var ranks = [8, 7, 6, 5, 4, 3, 2, 1];
    if (st.you === 'b') {
      files.reverse(); ranks.reverse();
    }
    for (var ri = 0; ri < 8; ri++) {
      for (var fi = 0; fi < 8; fi++) {
        var f = files[fi], r = ranks[ri];
        var sq = sqName(f, r);
        var dark = (f + r) % 2 === 0;
        var cell = U.el('div', 'sq ' + (dark ? 'sqDark' : 'sqLight'));
        cell.dataset.sq = sq;
        var piece = b[sq] || '';
        var span = U.el('span', 'pc ' + (piece === piece.toUpperCase() ? 'w' : 'b'), PIECES[piece] || '');
        cell.appendChild(span);
        if (st.last && (sq === st.last.from || sq === st.last.to)) cell.classList.add('last');
        if (sel === sq) cell.classList.add('sel');
        var go = (st.moves && st.moves[sq]) || [];
        if (sel && st.moves && st.moves[sel] && st.moves[sel].indexOf(sq) >= 0) cell.classList.add('mv');
        if (go.length && myTurn()) cell.classList.add('can');
        cell.addEventListener('click', onSquare);
        wrap.appendChild(cell);
      }
    }
  }

  function onSquare(e) {
    if (!st || st.status !== 'play' || !st.moves || st.you !== st.turn) return;
    if (st.you === 's') return;
    var sq = e.currentTarget.dataset.sq;
    var mvs = st.moves[sq] || [];
    if (sel && mvs.indexOf && st.moves[sel] && st.moves[sel].indexOf(sq) >= 0) {
      // حركة
      var b = board();
      var piece = (b[sel] || '').toUpperCase();
      var rank = Number(sq[1]);
      var promoRank = (st.you === 'w') ? 8 : 1;
      if (piece === 'P' && rank === promoRank) {
        App.promoChoice(st.you).then(function (p) {
          Net.send({ type: 'chess:move', from: sel, to: sq, promo: p || 'q' });
          sel = null;
          drawBoard();
        });
        return;
      }
      Net.send({ type: 'chess:move', from: sel, to: sq, promo: 'q' });
      sel = null;
      drawBoard();
      return;
    }
    if (mvs.length) {
      sel = (sel === sq) ? null : sq;
    } else {
      sel = null;
    }
    drawBoard();
  }

  function drawClock() {
    if (!st) return;
    var left = { w: st.clock ? st.clock.w : 0, b: st.clock ? st.clock.b : 0 };
    if (st.status === 'play') {
      var elapsed = Date.now() - stAt;
      if (left[st.turn] > 0) left[st.turn] = Math.max(0, left[st.turn] - elapsed);
    }
    var whiteEl = U.$('chessClockW'), blackEl = U.$('chessClockB');
    if (whiteEl) whiteEl.textContent = U.fmtClock(left.w);
    if (blackEl) blackEl.textContent = U.fmtClock(left.b);
    var wBox = U.$('chessClockWBox'), bBox = U.$('chessClockBBox');
    if (wBox) wBox.classList.toggle('active', st.status === 'play' && st.turn === 'w');
    if (bBox) bBox.classList.toggle('active', st.status === 'play' && st.turn === 'b');
  }

  function statusText() {
    if (!st) return '';
    if (st.status === 'wait') return 'استنى اللاعب الثاني باش يبدا الرهان أو بيها';
    if (st.status === 'play') {
      var t = st.turn === 'w' ? 'الدور للأبيض' : 'الدور للأسود';
      if (st.check) t += ' — كش!';
      if (st.you === 's') t += ' (نتا مشاهد)';
      return t;
    }
    if (st.status === 'end') return st.result || 'اللعبة كملت';
    return '';
  }

  function drawInfo() {
    var infoEl = U.$('chessTopInfo');
    if (!infoEl) return;
    U.clearNode(infoEl);
    if (!st) {
      infoEl.appendChild(U.el('div', 'emptyNote', 'نستنىو الطاولة...'));
      return;
    }
    var row = U.el('div', 'rowline');
    var wName = st.white ? st.white.name : '—';
    var bName = st.black ? st.black.name : '—';
    var youTag = st.you === 'w' ? ' (نتا — الأبيض' + (st.you === st.turn ? '، دورك' : '') + ')'
      : st.you === 'b' ? ' (نتا — الأسود' + (st.you === st.turn ? '، دورك' : '') + ')'
      : ' (مشاهد)';
    row.appendChild(U.el('span', '', '⚪ ' + wName + ' ضد ⚫ ' + bName));
    var yb = U.el('span', 'youBadge', youTag);
    row.appendChild(yb);
    infoEl.appendChild(row);

    if (st.wager) {
      infoEl.appendChild(U.el('div', 'wagerLine', '🏆 رهان نشيط: ' + U.fmt(st.wager) + ' عملة لكل واحد'));
    }
    var s1 = U.el('div', 'statusLine', statusText());
    infoEl.appendChild(s1);
    if (st.san && st.san.length) {
      infoEl.appendChild(U.el('div', 'smallNote', 'الحركات: ' + st.san.length + ' — آخر وحدة: ' + st.san[st.san.length - 1]));
    }
  }

  function drawSide() {
    var side = U.$('chessSide');
    if (!side) return;
    U.clearNode(side);
    if (!st) return;

    // الرهان
    var seat = st.you === 'w' || st.you === 'b';
    if (st.status === 'wait' && seat) {
      var box = U.el('div', 'wagerBox');
      box.appendChild(U.el('div', 'wagerTitle', 'الرهان (الحد: ' + MIN_WAGER + ' - ' + U.fmt(MAX_WAGER) + ')'));
      var inp = U.el('input', 'numInput');
      inp.type = 'number'; inp.min = MIN_WAGER; inp.max = MAX_WAGER; inp.step = 1;
      inp.value = 300; inp.dir = 'ltr'; inp.id = 'chessWagerAmount';
      box.appendChild(inp);
      var offerBtn = U.el('button', 'btn primary', 'اعرض رهان');
      offerBtn.addEventListener('click', function () {
        var n = parseInt(inp.value, 10);
        if (!Number.isInteger(n) || n < MIN_WAGER || n > MAX_WAGER) {
          App.toast('ادخل مبلغ صحيح من ' + MIN_WAGER + ' إلى ' + U.fmt(MAX_WAGER) + ' (عدد كامل)', true);
          return;
        }
        Net.send({ type: 'chess:wager_offer', amount: n });
      });
      box.appendChild(offerBtn);
      side.appendChild(box);
      if (st.offer) {
        side.appendChild(U.el('div', 'smallNote', 'عرض معلّق من ' + (st.offer.byName || 'خصمك') + ' بـ ' + U.fmt(st.offer.amount) + ' — يظهرولك زر القبول'));
      }
    } else if (st.status === 'wait' && st.offer && seat) {
      side.appendChild(U.el('div', 'wagerLine', 'عرض رهان معلّق: ' + U.fmt(st.offer.amount) + ' من ' + st.offer.byName));
    }

    // أزرار اللعب
    var row = U.el('div', 'btnRow');
    if (st.status === 'play' && seat) {
      var resign = U.el('button', 'btn danger', 'استسلام');
      resign.addEventListener('click', function () {
        if (window.confirm('تسلم اللعبة وخصمك يربح؟')) Net.send({ type: 'chess:resign' });
      });
      row.appendChild(resign);
    }
    if (st.status === 'play' && seat && !st.draw) {
      var d = U.el('button', 'btn', 'عرض تعادل');
      d.addEventListener('click', function () {
        Net.send({ type: 'chess:draw' });
      });
      row.appendChild(d);
    }
    if (st.status === 'play' && st.draw && seat && st.draw !== st.you) {
      var acc = U.el('button', 'btn primary', 'قبول التعادل');
      acc.addEventListener('click', function () { Net.send({ type: 'chess:accept' }); });
      var dec = U.el('button', 'btn', 'رفض التعادل');
      dec.addEventListener('click', function () { Net.send({ type: 'chess:decline' }); });
      row.appendChild(acc); row.appendChild(dec);
    }
    if (st.status === 'play' && st.draw && seat && st.draw === st.you) {
      row.appendChild(U.el('span', 'smallNote', 'عرضت تعادل — تستنى جواب الخصم'));
    }
    if (st.status === 'end' && seat && st.white && st.black) {
      var againBtn = U.el('button', 'btn primary', 'لعبة جديدة');
      againBtn.addEventListener('click', function () { Net.send({ type: 'chess:again' }); });
      row.appendChild(againBtn);
    }
    if (st.status === 'play' && seat && st.wager) {
      row.appendChild(U.el('span', 'smallNote', 'الرهان أُخذ من الزوز — اللي يربح ياخد الضعف'));
    }
    var leaveBtn = U.el('button', 'btn', 'خروج');
    leaveBtn.addEventListener('click', function () { close(); });
    row.appendChild(leaveBtn);
    side.appendChild(row);
  }

  function redraw() {
    drawBoard();
    drawInfo();
    drawSide();
    drawClock();
  }

  function startClock() {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = setInterval(function () {
      if (isOpen && st && st.status === 'play') drawClock();
    }, 500);
  }

  // ---------- فتح/سد ----------

  function open(tableIdx) {
    if (!Net.isConnected()) { App.toast('ما فماش اتصال بالسيرفر', true); return; }
    var r = 't' + tableIdx + 'chess';
    if (room && room !== r) close(false);
    room = r;
    isOpen = true;
    sel = null;
    U.$('chessPanel').hidden = false;
    Cafe.uiOpen(true);
    st = null;
    redraw();
    Net.send({ type: 'chess:join', room: room });
    startClock();
  }

  function close(leave) {
    if (leave !== false) Net.send({ type: 'chess:leave' });
    isOpen = false;
    room = null;
    sel = null;
    U.$('chessPanel').hidden = true;
    Cafe.uiOpen(isAnyOpen());
    if (clockTimer) { clearInterval(clockTimer); clockTimer = 0; }
  }

  function isAnyOpen() {
    return !(U.$('chessPanel').hidden && U.$('shkPanel').hidden && U.$('rumPanel').hidden);
  }

  // ---------- رسائل السيرفر ----------

  function onState(d) {
    st = d;
    stAt = Date.now();
    if (isOpen) redraw();
    App.syncWagerModal('chess', d.offer ? { wagerId: d.offer.wagerId, amount: d.offer.amount, by: d.offer.by, byName: d.offer.byName, expiresAt: d.offer.expiresAt } : null);
  }

  Net.on('chess:state', onState);
  Net.on('chess:err', function (d) {
    App.toast('شطرنج: ' + (d.text || d.code || 'خطأ'), true);
  });
  Net.on('chess:wager_offer', function (d) {
    App.toast('راك في عرض رهان من ' + (d.byName || 'خصمك') + ' (' + U.fmt(d.amount) + ' عملة)', false);
    App.incomingWager('chess', d);
  });
  Net.on('chess:wager_rejected', function (d) {
    App.closeWagerModal('chess');
    App.toast('خصمك رفض الرهان', true);
  });
  Net.on('chess:wager_expired', function (d) {
    App.closeWagerModal('chess');
    App.toast('انتهى وقت الرهان وارجعت الفلوس', true);
  });

  return {
    open: open,
    close: close,
    isOpen: function () { return isOpen; }
  };
})();
