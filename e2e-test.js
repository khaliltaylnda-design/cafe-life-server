'use strict';

// ============================================================================
// e2e-test.js — اختبار شامل حقيقي لـ Cafe Life
//   BASE من env TEST_BASE (default http://localhost:10003) — ينجم يتوجه للسيرفر الحي
//   1. دخول 5 حسابات (nour + test1..4) بـ JWT حقيقي + WebSocket
//   2. حضور 4+ لاعبين + مشاهدة بعضهم البعض + حركة + جلوس + voice rooms
//   3. شطرنج كامل برهان (اختي مات) + تسوية في الداتابيز
//   4. شكبة كاملة برهان من البداية للنهاية
//   5. رامي كامل برهان من البداية للنهاية
//   6. إلغاء رهان قبل اللعبة + رجوع العملات لصاحبها
//   7. nour: الدخول والرصيد والـ WS ما تكسروش
// ============================================================================
const { WebSocket } = require('ws');
const { Pool } = require('pg');
const crypto = require('crypto');

const BASE = process.env.TEST_BASE || 'http://localhost:10003';
const WSAL = BASE.replace(/^http/, 'ws');
const HOME = WSAL === BASE ? 'http://localhost:10003' : BASE; // placeholder غير مستعمل
const AMOUNT = 300;
const RUN = 'x' + Date.now().toString(36); // suffix يونيك لكل تشغيلة
const WS_BASE = WSAL + '/?ticket=';

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function coins(usernames) {
  const r = await pool.query('SELECT username, coins FROM users WHERE username = ANY($1) ORDER BY id', [usernames]);
  const out = {};
  r.rows.forEach(x => out[x.username] = Number(x.coins));
  return out;
}

const RESULTS = [];
function report(name, ok, details) {
  RESULTS.push({ name, ok, details: details || '' });
  console.log((ok ? 'PASS ✅' : 'ERROR ❌') + ' — ' + name + (details ? ' | ' + details : ''));
}
async function waitCoins(usernames, pred, timeout, label) {
  const t0 = Date.now();
  let c;
  for (;;) {
    c = await coins(usernames);
    if (pred(c)) return c;
    if (Date.now() - t0 > timeout) throw new Error('balance timeout: ' + label + ' now=' + JSON.stringify(c));
    await sleep(300);
  }
}

// ================= عميل (HTTP + WS) =================
class Client {
  constructor(name) { this.name = name; this.token = null; this.ws = null; this.id = null; this.queue = []; this.last = {}; this.saw = new Map(); this.actKeys = new Set(); }
  async login(username, password) {
    const r = await fetch(BASE + '/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password })
    });
    const d = await r.json();
    if (!d.ok) throw new Error('login failed ' + username + ': ' + JSON.stringify(d));
    this.token = d.token;
    this.username = username;
    return d;
  }
  async open() {
    const r = await fetch(BASE + '/auth/ws-ticket', {
      method: 'POST', headers: { 'Authorization': 'Bearer ' + this.token, 'Content-Type': 'application/json' }, body: '{}'
    });
    const t = await r.json();
    if (!t.ok) throw new Error(this.name + ': ws-ticket failed ' + JSON.stringify(t));
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(WS_BASE + encodeURIComponent(t.ticket));
      const to = setTimeout(() => reject(new Error(this.name + ': init timeout')), 15000);
      this.ws.on('message', (raw) => {
        let d; try { d = JSON.parse(raw.toString()); } catch { return; }
        this.saw.set(d.type, (this.saw.get(d.type) || 0) + 1);
        if (d.type.endsWith(':state')) this.last[d.type] = d;
        if (d.type === 'init') { this.id = d.id; clearTimeout(to); resolve(d); }
        this.queue.push(d); if (this.queue.length > 3000) this.queue.shift();
      });
      this.ws.on('error', (e) => reject(e));
    });
  }
  async wait(type, timeout = 15000, pred, from = 0) {
    const t0 = Date.now(); let idx = from;
    while (Date.now() - t0 < timeout) {
      for (; idx < this.queue.length; idx++) {
        const d = this.queue[idx];
        if (d && d.type === type && (!pred || pred(d))) return d;
      }
      await sleep(40);
    }
    throw new Error(this.name + ': timeout waiting ' + type);
  }
  send(o) { this.ws.send(JSON.stringify(o)); }
  close() { try { this.ws.close(); } catch {} }
}
async function waitState(c, type, pred, timeout = 30000) {
  const t0 = Date.now();
  for (;;) {
    const s = c.last[type];
    if (s && (!pred || pred(s))) return s;
    if (Date.now() - t0 > timeout) throw new Error(c.name + ': state timeout ' + type);
    await sleep(50);
  }
}
function actOnce(c, key, fn) {
  if (c.actKeys.has(key)) return;
  c.actKeys.add(key);
  fn();
}

(async () => {
  const T0 = Date.now();
  console.log('=== [1] دخول 5 حسابات حقيقية (JWT حقيقي) — BASE=' + BASE + ' ===');
  const mk = (n) => { const c = new Client(n); return c; };
  const nour = mk('nour'), t1 = mk('test1'), t2 = mk('test2'), t3 = mk('test3'), t4 = mk('test4');
  const ALL = [nour, t1, t2, t3, t4];

  let L = await nour.login('nour', 'Cafe2025!Tounes');
  report('دخول nour', L.ok && L.user.name === 'nour', 'coins=' + L.user.coins);
  for (const [c, u, p] of [[t1, 'test1', 'Test1-Arous2025'], [t2, 'test2', 'Test2-Chatta2025'], [t3, 'test3', 'Test3-Mahboula2025'], [t4, 'test4', 'Test4-Zanga2025']]) {
    const d = await c.login(u, p);
    report('دخول ' + u, d.ok && d.user.name === u, 'coins=' + d.user.coins);
  }

  console.log('=== [2] WebSocket×5 + حضور و مشاهدة ===');
  for (const c of ALL) { await c.open(); c.send({ type: 'join' }); }
  report('الخمسة توصلو بـ WebSocket', ALL.every(c => c.id != null));
  await sleep(600);
  for (const c of ALL) {
    const seen = [...new Set(c.queue.filter(m => m.type === 'player:join' && m.player).map(m => m.player.name))];
    report(c.name + ' يشوف الباقي في القهوة', seen.length >= 4, JSON.stringify(seen));
  }

  console.log('=== [3] حركة حقيقية على المساحة الكبيرة + بث ===');
  const path = [[0, 2], [10, 5], [22, 10], [24.5, 13], [22, 12], [5, 8], [0, 3], [8, -6], [-14, -5], [-22, 3], [-24, 10], [0, 2]];
  path.forEach(([x, z]) => t1.send({ type: 'move', x, z, ry: 1.23, s: 0 }));
  await sleep(700);
  const moveCounts = {};
  for (const c of [nour, t2, t3, t4]) {
    moveCounts[c.name] = c.queue.filter(m => m.type === 'player:move' && m.id === t1.id).length;
  }
  report('الحركة تبث للجميع', Object.values(moveCounts).every(n => n >= 8), JSON.stringify(moveCounts));
  const lastT1 = t2.queue.filter(m => m.type === 'player:move' && m.id === t1.id).pop();
  report('test1 وصل للموضع الأخير', lastT1 && Math.abs(lastT1.x) < 1 && Math.abs(lastT1.z - 2) < 1, 'x=' + lastT1.x + ' z=' + lastT1.z);

  console.log('=== [4] الجلوس على المناطق + voice rooms ===');
  t1.send({ type: 'move', x: -20, z: 14.7, ry: 0, s: 1 });      // طاولة شطرنج 0
  t2.send({ type: 'move', x: -20, z: 11.3, ry: 3.14, s: 1 });   // طاولة شطرنج 0
  t3.send({ type: 'move', x: -22, z: -4.3, ry: 0, s: 1 });      // طاولة شكبة 9
  t4.send({ type: 'move', x: -22, z: -7.7, ry: 3.14, s: 1 });   // طاولة شكبة 9
  nour.send({ type: 'move', x: -17, z: -8.8, ry: 0, s: 1 });    // الكونتوار
  await sleep(900);
  const s1seen = t2.queue.filter(m => m.type === 'player:move' && m.id === t1.id && m.s === 1).length;
  report('القعودة تبث (s=1)', s1seen >= 1, 's=1 messages=' + s1seen);
  try {
    const vp1 = await t1.wait('voice:peers', 8000, d => d.table === '-20,13' && Array.isArray(d.peers) && d.peers.length > 0);
    report('voice:peers نفس الطاولة (t1 مع t2)', vp1.peers.includes(t2.id), 'peers=' + JSON.stringify(vp1.peers));
  } catch (e) { report('voice:peers نفس الطاولة', false, e.message); }

  // ================= [5] شطرنج كامل برهان =================
  console.log('=== [5] شطرنج كامل برهان + تسوية (t0chess-' + RUN + ') ===');
  const bChess0 = await coins(['test1', 'test2']);
  t1.send({ type: 'chess:join', room: 't0chess-' + RUN });
  await sleep(300);
  t2.send({ type: 'chess:join', room: 't0chess-' + RUN });
  const stW = await waitState(t1, 'chess:state', s => s.you === 'w', 10000);
  report('test1 أبيض', stW.you === 'w' && stW.white.name === 'test1', 'white=' + stW.white.name);
  t1.send({ type: 'chess:wager_offer', amount: AMOUNT });
  const offer = await t2.wait('chess:wager_offer', 10000);
  report('عرض الرهان وصل', !!offer.wagerId, 'wagerId=' + offer.wagerId + ' amount=' + offer.amount);
  let cOffer = await coins(['test1', 'test2']);
  report('العرض خصم escrow من test1', cOffer.test1 === bChess0.test1 - AMOUNT && cOffer.test2 === bChess0.test2, JSON.stringify(cOffer));
  t2.send({ type: 'chess:wager_accept', wagerId: offer.wagerId });
  await waitState(t1, 'chess:state', s => s.status === 'play', 10000);
  let cAcc = await coins(['test1', 'test2']);
  report('القبول خصم من test2', cAcc.test2 === bChess0.test2 - AMOUNT, JSON.stringify(cAcc));
  // اخت مات (fool's mate): f3 e5 g4 Qh4# → test2 (أسود) يربح
  for (const [c, from, to] of [[t1, 'f2', 'f3'], [t2, 'e7', 'e5'], [t1, 'g2', 'g4'], [t2, 'd8', 'h4']]) {
    c.send({ type: 'chess:move', from, to });
    await sleep(300);
  }
  const endCh = await waitState(t1, 'chess:state', s => s.status === 'end', 10000);
  report('شطرنج كامل: انهاء باختيار مات', /Checkmate/.test(endCh.result || ''), 'result="' + endCh.result + '" san=' + JSON.stringify(endCh.san));
  const cCh = await waitCoins(['test1', 'test2'], c => c.test2 === bChess0.test2 - AMOUNT + AMOUNT * 2 && c.test1 === bChess0.test1 - AMOUNT, 20000, 'chess settle');
  report('تسوية الشطرنج (الرابح +' + AMOUNT * 2 + ')', cCh.test2 === bChess0.test2 - AMOUNT + AMOUNT * 2 && cCh.test1 === bChess0.test1 - AMOUNT, JSON.stringify(cCh));
  const wCh = await pool.query("SELECT status, winner_id FROM wagers WHERE game_type='chess' AND room_id='t0chess-' || $1 ORDER BY created_at DESC LIMIT 1", [RUN]);
  report('DB wagers: chess won', ['won_a', 'won_b'].includes(wCh.rows[0].status), 'status=' + wCh.rows[0].status);
  t1.send({ type: 'chess:leave' }); t2.send({ type: 'chess:leave' });

  // ================= [6] الشكبة كاملة برهان =================
  console.log('=== [6] شكبة كاملة برهان + تسوية (t9shk-' + RUN + ') ===');
  const bShk0 = await coins(['test3', 'test4']);
  t3.send({ type: 'shk:join', room: 't9shk-' + RUN });
  await sleep(300);
  t4.send({ type: 'shk:join', room: 't9shk-' + RUN });
  const shkSt = await waitState(t3, 'shk:state', s => s.status === 'wait' && s.names.a && s.names.b, 10000);
  report('شكبة: a=test3 و b=test4', shkSt.names.a === 'test3' && shkSt.names.b === 'test4', JSON.stringify(shkSt.names));
  t3.send({ type: 'shk:wager_offer', amount: AMOUNT });
  const shkOffer = await t4.wait('shk:wager_offer', 10000);
  t4.send({ type: 'shk:wager_accept', wagerId: shkOffer.wagerId });
  await waitState(t3, 'shk:state', s => s.status === 'play', 10000);
  report('شكبة: بدات اللعب (رhان مقبول)', true, 'amount=' + shkOffer.amount);

  let shkEnd = null, shkIter = 0;
  const t0shk = Date.now();
  for (; shkIter < 20000 && Date.now() - t0shk < 300000; shkIter++) {
    await sleep(35);
    for (const c of [t3, t4]) {
      const s = c.last['shk:state'];
      if (!s) continue;
      if (s.status === 'play' && s.turn === s.you && s.you !== 's' && Array.isArray(s.hand) && s.hand.length) {
        const card = s.hand[0];
        let take = [];
        if (s.opts && s.opts[card] && s.opts[card].length) take = s.opts[card][0];
        actOnce(c, 'shk:' + s.score.a + ':' + s.score.b + ':' + s.turn + ':' + s.hand.join('') + ':' + s.table.join(''), () => {
          c.send({ type: 'shk:play', card, take });
        });
      } else if (s.status === 'round') {
        c.send({ type: 'shk:next' }); // idempotent (ready Set)
      } else if (s.status === 'end') {
        shkEnd = s;
      }
    }
    if (shkEnd) break;
  }
  if (!shkEnd) { report('شكبة كاملة', false, 'timeout iter=' + shkIter); throw new Error('shk timeout'); }
  const shkWinnerName = shkEnd.winner === 'a' ? 'test3' : 'test4';
  const shkLoserName = shkEnd.winner === 'a' ? 'test4' : 'test3';
  report('شكبة كاملة: لعبت للنهاية', shkEnd.winner != null, 'winner=' + shkWinnerName + ' score=' + JSON.stringify(shkEnd.score) + ' iter=' + shkIter);
  const cShk = await waitCoins(['test3', 'test4'], c => c[shkWinnerName] === bShk0[shkWinnerName] - AMOUNT + AMOUNT * 2, 20000, 'shk settle');
  report('شكبة: الرابح +' + AMOUNT * 2 + ' والخاسر ما رجعتلو', cShk[shkWinnerName] === bShk0[shkWinnerName] - AMOUNT + AMOUNT * 2 && cShk[shkLoserName] === bShk0[shkLoserName] - AMOUNT, 'winner=' + shkWinnerName + '=' + cShk[shkWinnerName] + ' loser=' + shkLoserName + '=' + cShk[shkLoserName]);
  t3.send({ type: 'shk:leave' }); t4.send({ type: 'shk:leave' });

  // ================= [7] الرامي كامل برهان =================
  console.log('=== [7] رامي كامل برهان + تسوية (t6rum-' + RUN + ') ===');
  const rummyInst = require('./rummy.js')({
    send: () => {}, sockets: new Map(), players: new Map(), crypto,
    createWager: async () => { throw new Error('stub'); },
    acceptWager: async () => { throw new Error('stub'); },
    cancelWager: async () => { throw new Error('stub'); },
    settleWager: async () => { throw new Error('stub'); },
  });
  const RM = rummyInst._test.RM;

  const bRum0 = await coins(['test1', 'test2']);
  const flusher = t1, loserB = t2;
  flusher.send({ type: 'rum:join', room: 't6rum-' + RUN });
  await sleep(300);
  loserB.send({ type: 'rum:join', room: 't6rum-' + RUN });
  await waitState(flusher, 'rum:state', s => s.status === 'wait' && s.seats.length === 2, 10000);
  flusher.send({ type: 'rum:wager_offer', amount: AMOUNT });
  const rumOffer = await loserB.wait('rum:wager_offer', 10000);
  loserB.send({ type: 'rum:wager_accept', wagerId: rumOffer.wagerId });
  await waitState(flusher, 'rum:state', s => s.status === 'play', 15000);
  report('رامي: بدات اللعب برهان', true, 'offer=' + rumOffer.amount + ' wagerId=' + rumOffer.wagerId);

  let rumEnd = null, rumIter = 0, rumRound = 0;
  const t0rum = Date.now();
  let lastRoundKey = '';
  for (; rumIter < 60000 && Date.now() - t0rum < 420000; rumIter++) {
    await sleep(30);
    const cur = flusher.last['rum:state'];
    const ls = loserB.last['rum:state'];
    if (!cur || !ls) continue;
    if (cur.status === 'end') { rumEnd = cur; break; }
    if (cur.status === 'round') {
      const key = cur.seats.map(s => s.score).join(',') + '|' + cur.round || ('r' + rumRound);
      const skey = cur.seats.map(s => s.score).join(',');
      if (skey !== lastRoundKey) {
        lastRoundKey = skey;
        rumRound++;
      }
      flusher.send({ type: 'rum:next' });
      loserB.send({ type: 'rum:next' });
      continue;
    }
    if (cur.status !== 'play') continue;

    // ---- flusher (test1): يشوف بلاص/حلان كامل ويفرش — ماهو يلعب بقوة ----
    if (cur.turn === cur.you) {
      const key = 'f:' + cur.ph + ':' + cur.hand.length + ':' + cur.stock + ':' + (cur.disc ? cur.disc.id : '-') + ':' + cur.melds.length + ':' + cur.seats.map(s => s.score).join('');
      if (cur.ph === 'draw') {
        actOnce(flusher, key, () => flusher.send({ type: 'rum:draw', from: 's' }));
      } else if (cur.ph === 'play') {
        const hand = cur.hand;
        const ms = RM.solve(hand, true);
        const used = new Set(ms.flat().map(c => c.id));
        let placed = 0, big = false;
        const all = [
          ...cur.melds.map(m => ({ cards: [...m.cards] })),
          ...ms.map(g => { const m = RM.meld(g); return { cards: m.ord }; })
        ];
        const left = hand.filter(c => !used.has(c.id)).filter(c => {
          for (const m of all) {
            const rr = RM.meld([...m.cards, c]);
            if (rr) { m.cards = rr.ord; placed++; if (m.cards.length >= 4) big = true; return false; }
          }
          return true;
        });
        const own = ms.flat().length;
        const total = own + placed;
        const needed = cur.wasOpen ? hand.length - 1 : 14;
        const has45 = ms.some(g => g.length >= 4) || big;
        actOnce(flusher, key, () => {
          if (left.length === 1 && total === needed && has45) {
            flusher.send({ type: 'rum:flush' });
          } else {
            let c = null;
            if (left.length) for (const x of left) if (x.r) { c = x; break; }
            if (!c) {
              if (cur.melds.length) {
                const np = hand.filter(h => h.r && !cur.melds.some(m => RM.trySwap(m, h) || RM.meld([...m.cards, h])));
                c = np[0] || hand.find(h => h.r);
              } else {
                c = hand.find(h => h.r);
              }
            }
            flusher.send({ type: 'rum:discard', card: c.id });
          }
        });
      }
    }
    // ---- loser (test2): ما يفتحش — يسحب من السطاك ويطيّش ورقة عادية ----
    if (ls.turn === ls.you) {
      const lkey = 'l:' + ls.ph + ':' + ls.hand.length + ':' + ls.stock + ':' + (ls.disc ? ls.disc.id : '-') + ':' + ls.melds.length + ':' + ls.seats.map(s => s.score).join('');
      actOnce(loserB, lkey, () => {
        if (ls.ph === 'draw') loserB.send({ type: 'rum:draw', from: 's' });
        else if (ls.ph === 'play') {
          let legal = ls.hand.filter(h => h.r);
          if (ls.melds.length) {
            const np = legal.filter(h => !ls.melds.some(m => RM.trySwap(m, h) || RM.meld([...m.cards, h])));
            legal = np.length ? np : legal;
          }
          loserB.send({ type: 'rum:discard', card: legal[0].id });
        }
      });
    }
  }
  if (!rumEnd) { report('رامي كامل', false, 'timeout iter=' + rumIter + ' rounds=' + rumRound); throw new Error('rummy timeout'); }
  const rumWinName = rumEnd.winner === flusher.name ? 'test1' : 'test2';
  const rumLoseName = rumWinName === 'test1' ? 'test2' : 'test1';
  report('رامي كامل: لعبت للنهاية', rumEnd.over === true, 'winner=' + rumEnd.winner + ' rounds=' + rumRound + ' iter=' + rumIter);
  const cRum = await waitCoins(['test1', 'test2'], c => c[rumWinName] === bRum0[rumWinName] - AMOUNT + AMOUNT * 2, 25000, 'rummy settle');
  report('رامي: الرابح +' + AMOUNT * 2 + ' والخاسر ما رجعتلو', cRum[rumWinName] === bRum0[rumWinName] - AMOUNT + AMOUNT * 2 && cRum[rumLoseName] === bRum0[rumLoseName] - AMOUNT, 'winner=' + rumWinName + '=' + cRum[rumWinName] + ' loser=' + rumLoseName + '=' + cRum[rumLoseName]);
  const wRum = await pool.query("SELECT status FROM wagers WHERE game_type='rummy' AND room_id='t6rum-' || $1 ORDER BY created_at DESC LIMIT 1", [RUN]);
  report('DB wagers: rummy won', ['won_a', 'won_b'].includes(wRum.rows[0].status), 'status=' + wRum.rows[0].status);
  flusher.send({ type: 'rum:leave' }); loserB.send({ type: 'rum:leave' });

  // ================= [8] إلغاء رهان + رجوع العملات =================
  console.log('=== [8] إلغاء رهان قبل اللعبة + استرجاع (t2chess-' + RUN + ') ===');
  const bCan0 = await coins(['test3', 'test4']);
  t3.send({ type: 'chess:join', room: 't2chess-' + RUN });
  await sleep(300);
  t4.send({ type: 'chess:join', room: 't2chess-' + RUN });
  await waitState(t3, 'chess:state', s => s.you === 'w' || s.you === 'b', 8000);
  const stCan = t3.last['chess:state'];
  const offerer = stCan.you === 'w' ? t3 : t4;
  const rejecter = offerer === t3 ? t4 : t3;
  offerer.send({ type: 'chess:wager_offer', amount: 400 });
  const cOffer2 = await rejecter.wait('chess:wager_offer', 10000);
  report('العرض للإلغاء وصل', !!cOffer2.wagerId, 'wagerId=' + cOffer2.wagerId);
  const cMid = await coins(['test3', 'test4']);
  report('العرض خصم 400 من صاحبه', cMid[offerer.username] === bCan0[offerer.username] - 400, offerer.username + ': ' + bCan0[offerer.username] + ' → ' + cMid[offerer.username]);
  rejecter.send({ type: 'chess:wager_reject', wagerId: cOffer2.wagerId });
  await offerer.wait('chess:wager_rejected', 10000);
  const cBack = await waitCoins(['test3', 'test4'], c => c[offerer.username] === bCan0[offerer.username], 20000, 'cancel refund');
  report('الإلغاء رجع العملات لصاحبها', cBack[offerer.username] === bCan0[offerer.username], JSON.stringify(cBack));
  const wCan = await pool.query("SELECT status FROM wagers WHERE id=$1", [cOffer2.wagerId]);
  report('DB wagers: cancelled', wCan.rows[0].status === 'cancelled', 'status=' + wCan.rows[0].status);
  t3.send({ type: 'chess:leave' }); t4.send({ type: 'chess:leave' });

  // ================= [W] دورة الرهان الكاملة (عرض/رفض/إلغاء/مزدوج/refresh/قبول→نشيط) =================
  console.log('=== [W1] شطرنج: رفض + إلغاء + مزدوج + refresh المستقبِل ===');
  const bW1 = await coins(['test3', 'test4']);
  t3.send({ type: 'chess:join', room: 't5chess-' + RUN });
  await sleep(400);
  t4.send({ type: 'chess:join', room: 't5chess-' + RUN });
  await waitState(t4, 'chess:state', s => s.you === 'w' || s.you === 'b', 8000);

  let q1 = t4.queue.length;
  t3.send({ type: 'chess:wager_offer', amount: 350 });
  const w1off = await t4.wait('chess:wager_offer', 10000, null, q1);
  await sleep(500);
  let sw = t4.last['chess:state'];
  report('W1: state.offer موجود و wager ماهوش نشيط', sw.offer && sw.offer.wagerId === w1off.wagerId && sw.wager == null, 'offer.amount=' + (sw.offer && sw.offer.amount) + ' wager=' + sw.wager);
  let cW_mid = await coins(['test3', 'test4']);
  report('W1: العرض خصم من صاحبه برك', cW_mid.test3 === bW1.test3 - 350 && cW_mid.test4 === bW1.test4, JSON.stringify(cW_mid));
  let q2 = t3.queue.length;
  t4.send({ type: 'chess:wager_reject', wagerId: w1off.wagerId });
  await t3.wait('chess:wager_rejected', 10000, null, q2);
  await sleep(400);
  const stClear = await waitState(t4, 'chess:state', s2 => s2.offer == null, 8000);
  report('W1: بعد الرفض → state.offer تنمشى (الزوز ينجموا يعرضوا من جديد)', stClear.offer == null && stClear.wager == null, 'offer=' + JSON.stringify(stClear.offer));
  const cRj = await waitCoins(['test3', 'test4'], c => c.test3 === bW1.test3 && c.test4 === bW1.test4, 20000, 'reject refund');
  report('W1: الرفض رجّع الفلوس لصاحب العرض', cRj.test3 === bW1.test3 && cRj.test4 === bW1.test4, JSON.stringify(cRj));

  const cBeforeDbl = await coins(['test3', 'test4']);
  t3.send({ type: 'chess:wager_offer', amount: 300 });
  t4.send({ type: 'chess:wager_offer', amount: 300 });
  await sleep(1500);
  const cAfterDbl = await coins(['test3', 'test4']);
  const dblPending = await pool.query("SELECT COUNT(*)::int AS n FROM wagers WHERE room_id='t5chess-' || $1 AND status='pending'", [RUN]);
  report('W1: عرض مزدوج → إيسكرو واحد برك', cAfterDbl.test3 + cAfterDbl.test4 === cBeforeDbl.test3 + cBeforeDbl.test4 - 300 && dblPending.rows[0].n === 1, 'pending=' + dblPending.rows[0].n + ' | ' + JSON.stringify(cAfterDbl));
  const oneSeesOffer = await waitState(t4, 'chess:state', s2 => s2.offer != null, 8000);
  report('W1: العرض الناجح يتبين في الحالة (state.offer) للطرفين', !!oneSeesOffer.offer && oneSeesOffer.wager == null, 'amount=' + oneSeesOffer.offer.amount);
  const dblOwnerIs3 = cAfterDbl.test3 < cBeforeDbl.test3;
  const loserC = dblOwnerIs3 ? t4 : t3;
  const loserSeesIt = await waitState(loserC, 'chess:state', s2 => s2.offer != null, 8000);
  report('W1: اللي فشل عرضو يشوف العرض القايم (يتحول للقبول بلا رسالة خطأ)', !!loserSeesIt.offer, 'offer.amount=' + loserSeesIt.offer.amount);
  const q3 = (dblOwnerIs3 ? t4 : t3).queue.length;
  (dblOwnerIs3 ? t3 : t4).send({ type: 'chess:wager_cancel', wagerId: oneSeesOffer.offer.wagerId });
  const cancelMsg = await (dblOwnerIs3 ? t4 : t3).wait('chess:wager_cancelled', 10000, null, q3);
  const cRef = await waitCoins(['test3', 'test4'], c => c.test3 === cBeforeDbl.test3 && c.test4 === cBeforeDbl.test4, 20000, 'dbl cancel refund');
  report('W1: إلغاء صاحب العرض رجع الفلوس + رسالة للخصم', !!cancelMsg.wagerId && cRef.test3 === cBeforeDbl.test3 && cRef.test4 === cBeforeDbl.test4, 'wagerId=' + cancelMsg.wagerId);

  let q4 = t4.queue.length;
  t3.send({ type: 'chess:wager_offer', amount: 320 });
  const w3off = await t4.wait('chess:wager_offer', 10000, null, q4);
  t4.close();
  await sleep(700);
  let cDuringDisc = await coins(['test3', 'test4']);
  report('W1: المستقبِل تقطع → العرض مازال محجوز (ماضاعش)', cDuringDisc.test3 === bW1.test3 - 320, 'test3=' + cDuringDisc.test3);
  await t4.open();
  t4.send({ type: 'join' });
  t4.send({ type: 'chess:join', room: 't5chess-' + RUN });
  const stAfterRefresh = await waitState(t4, 'chess:state', s2 => s2.offer != null, 10000);
  report('W1: بعد refresh المستقبِل يلقى العرض في الحالة (صندوق القبول يرجع)', stAfterRefresh.offer && stAfterRefresh.offer.wagerId === w3off.wagerId && stAfterRefresh.offer.amount === 320, 'offer=' + JSON.stringify(stAfterRefresh.offer));
  let q5 = t3.queue.length;
  t4.send({ type: 'chess:wager_reject', wagerId: w3off.wagerId });
  await t3.wait('chess:wager_rejected', 10000, null, q5);
  const cEndW1 = await waitCoins(['test3', 'test4'], c => c.test3 === bW1.test3 && c.test4 === bW1.test4, 20000, 'W1 end');
  report('W1: رفض بعد refresh → فلوس صاحب العرض رجعت', cEndW1.test3 === bW1.test3 && cEndW1.test4 === bW1.test4, JSON.stringify(cEndW1));
  t3.send({ type: 'chess:leave' }); t4.send({ type: 'chess:leave' });

  console.log('=== [W2] شطرنج: القبول → نشيط بالحق (wager=300) ===');
  const bW2 = await coins(['test1', 'test2']);
  t1.send({ type: 'chess:join', room: 't5bchess-' + RUN });
  await sleep(400);
  t2.send({ type: 'chess:join', room: 't5bchess-' + RUN });
  await waitState(t1, 'chess:state', s => s.you === 'w' || s.you === 'b', 8000);
  let q6 = t2.queue.length;
  t1.send({ type: 'chess:wager_offer', amount: 300 });
  const w2off = await t2.wait('chess:wager_offer', 10000, null, q6);
  await waitState(t2, 'chess:state', s => s.offer != null && s.offer.wagerId === w2off.wagerId, 8000);
  t2.send({ type: 'chess:wager_accept', wagerId: w2off.wagerId });
  const playA = await waitState(t1, 'chess:state', s => s.status === 'play', 10000);
  const playB = t2.last['chess:state'];
  report('W2: بعد القبول → status=play + wager=300 (نشيط بالحق) + offer=null للزوز', playA.wager === 300 && playA.offer == null && playB.wager === 300 && playB.offer == null, 't1: wager=' + playA.wager + ' offer=' + JSON.stringify(playA.offer));
  const cActive = await coins(['test1', 'test2']);
  report('W2: النشيط خصم من الزوز', cActive.test1 === bW2.test1 - 300 && cActive.test2 === bW2.test2 - 300, JSON.stringify(cActive));
  t2.send({ type: 'chess:resign' });
  await waitState(t1, 'chess:state', s => s.status === 'end', 10000);
  const cSettle2 = await waitCoins(['test1', 'test2'], c => c.test1 === bW2.test1 - 300 + 600, 20000, 'W2 resign settle');
  report('W2: استسلام بعد القبول → الرابح ياخد البوط', cSettle2.test1 === bW2.test1 - 300 + 600 && cSettle2.test2 === bW2.test2 - 300, JSON.stringify(cSettle2));
  t1.send({ type: 'chess:leave' }); t2.send({ type: 'chess:leave' });

  console.log('=== [W3] شكبة: رفض + إلغاء + قبول→نشيط ===');
  const bW3 = await coins(['test3', 'test4']);
  t3.send({ type: 'shk:join', room: 't11shk-' + RUN });
  await sleep(400);
  t4.send({ type: 'shk:join', room: 't11shk-' + RUN });
  await waitState(t3, 'shk:state', s => s.names.a && s.names.b, 8000);
  let q7 = t4.queue.length;
  t3.send({ type: 'shk:wager_offer', amount: 300 });
  const w3a = await t4.wait('shk:wager_offer', 10000, null, q7);
  await waitState(t4, 'shk:state', s => s.offer != null, 8000);
  let sw3 = t4.last['shk:state'];
  report('W3: شكبة → offer في الحالة و wager ماهوش نشيط', sw3.offer && sw3.wager == null, 'wager=' + sw3.wager);
  let q8 = t3.queue.length;
  t4.send({ type: 'shk:wager_reject', wagerId: w3a.wagerId });
  await t3.wait('shk:wager_rejected', 10000, null, q8);
  const c3rj = await waitCoins(['test3', 'test4'], c => c.test3 === bW3.test3 && c.test4 === bW3.test4, 15000, 'shk reject');
  report('W3: شكبة: الرفض رجّع الفلوس', c3rj.test3 === bW3.test3, JSON.stringify(c3rj));
  let q9 = t4.queue.length;
  t3.send({ type: 'shk:wager_offer', amount: 320 });
  const w3b = await t4.wait('shk:wager_offer', 10000, null, q9);
  let q10 = t4.queue.length;
  t3.send({ type: 'shk:wager_cancel', wagerId: w3b.wagerId });
  await t4.wait('shk:wager_cancelled', 10000, null, q10);
  const c3can = await waitCoins(['test3', 'test4'], c => c.test3 === bW3.test3 && c.test4 === bW3.test4, 15000, 'shk cancel');
  report('W3: شكبة: إلغاء صاحب العرض → فلوس ترجعت + رسالة للخصم', c3can.test3 === bW3.test3 && c3can.test4 === bW3.test4, JSON.stringify(c3can));
  let q11 = t4.queue.length;
  t3.send({ type: 'shk:wager_offer', amount: 300 });
  const w3c = await t4.wait('shk:wager_offer', 10000, null, q11);
  t4.send({ type: 'shk:wager_accept', wagerId: w3c.wagerId });
  const shkPlay = await waitState(t3, 'shk:state', s => s.status === 'play', 10000);
  const shkPlay4 = t4.last['shk:state'];
  report('W3: شكبة: بعد القبول → play + wager=300 + offer=null للزوز', shkPlay.wager === 300 && shkPlay.offer == null && shkPlay4.wager === 300 && shkPlay4.offer == null, 'wager=' + shkPlay.wager);
  t3.send({ type: 'shk:leave' });
  const shkEndW = await waitState(t4, 'shk:state', s => s.status === 'end', 15000);
  report('W3: شكبة: خروج في وسط اللعب → الخصم يربح بالتسوية', /resigned/.test(String(shkEndW.forfeit || '')), 'forfeit="' + shkEndW.forfeit + '"');
  const c3end = await waitCoins(['test3', 'test4'], c => c.test4 === bW3.test4 - 300 + 600, 20000, 'shk W settle');
  report('W3: شكبة: تسوية الخروج → خصم ربح 600', c3end.test4 === bW3.test4 - 300 + 600 && c3end.test3 === bW3.test3 - 300, JSON.stringify(c3end));
  t4.send({ type: 'shk:leave' });

  console.log('=== [W4] رامي: رفض + إلغاء + قبول→نشيط ===');
  const bW4 = await coins(['test1', 'test2']);
  t1.send({ type: 'rum:join', room: 't7rum-' + RUN });
  await sleep(400);
  t2.send({ type: 'rum:join', room: 't7rum-' + RUN });
  await waitState(t1, 'rum:state', s => s.status === 'wait' && s.seats.length === 2, 8000);
  let q12 = t2.queue.length;
  t1.send({ type: 'rum:wager_offer', amount: 300 });
  const w4a = await t2.wait('rum:wager_offer', 10000, null, q12);
  await waitState(t2, 'rum:state', s => s.offer != null, 8000);
  let sw4 = t2.last['rum:state'];
  report('W4: رامي → offer في الحالة و wager ماهوش نشيط', sw4.offer && sw4.wager == null, 'wager=' + sw4.wager);
  let q13 = t1.queue.length;
  t2.send({ type: 'rum:wager_reject', wagerId: w4a.wagerId });
  await t1.wait('rum:wager_rejected', 10000, null, q13);
  const c4rj = await waitCoins(['test1', 'test2'], c => c.test1 === bW4.test1 && c.test2 === bW4.test2, 15000, 'rum reject');
  report('W4: رامي: الرفض رجّع الفلوس', c4rj.test1 === bW4.test1, JSON.stringify(c4rj));
  let q14 = t2.queue.length;
  t1.send({ type: 'rum:wager_offer', amount: 320 });
  const w4b = await t2.wait('rum:wager_offer', 10000, null, q14);
  let q15 = t2.queue.length;
  t1.send({ type: 'rum:wager_cancel', wagerId: w4b.wagerId });
  await t2.wait('rum:wager_cancelled', 10000, null, q15);
  const c4can = await waitCoins(['test1', 'test2'], c => c.test1 === bW4.test1 && c.test2 === bW4.test2, 15000, 'rum cancel');
  report('W4: رامي: إلغاء صاحب العرض → فلوس ترجعت + رسالة', c4can.test1 === bW4.test1 && c4can.test2 === bW4.test2, JSON.stringify(c4can));
  let q16 = t2.queue.length;
  t1.send({ type: 'rum:wager_offer', amount: 300 });
  const w4c = await t2.wait('rum:wager_offer', 10000, null, q16);
  t2.send({ type: 'rum:wager_accept', wagerId: w4c.wagerId });
  const rumPlay = await waitState(t1, 'rum:state', s => s.status === 'play', 15000);
  const rumPlay2 = t2.last['rum:state'];
  report('W4: رامي: بعد القبول → play + wager=300 + offer=null للزوز', rumPlay.wager === 300 && rumPlay.offer == null && rumPlay2.wager === 300 && rumPlay2.offer == null, 'wager=' + rumPlay.wager);
  t1.send({ type: 'rum:leave' });
  const c4end = await waitCoins(['test1', 'test2'], c => c.test2 === bW4.test2 - 300 + 600, 25000, 'rum W settle');
  report('W4: رامي: خروج اللي عرض → خصم يربح بالتسوية', c4end.test2 === bW4.test2 - 300 + 600 && c4end.test1 === bW4.test1 - 300, JSON.stringify(c4end));
  t2.send({ type: 'rum:leave' });

  // ================= [9] nour بعد التعديلات =================
  console.log('=== [9] nour ما تكسرش بعد التعديلات ===');
  const meNour = await fetch(BASE + '/auth/me', { headers: { 'Authorization': 'Bearer ' + nour.token } }).then(r => r.json());
  report('nour: /auth/me خدّام', meNour.ok && meNour.user.name === 'nour', JSON.stringify(meNour.user));
  const nourMoves = nour.queue.filter(m => m.type === 'player:move').length;
  const nourJoins = [...new Set(nour.queue.filter(m => m.type === 'player:join' && m.player).map(m => m.player.name))].length;
  report('nour: يشوف الحركة والقعودة (WS بث)', nourMoves > 10 && nourJoins >= 4, 'moves=' + nourMoves + ' unique joins=' + nourJoins);
  report('nour: رصيدو 5000 ما تبديلش', (await coins(['nour'])).nour === 5000, 'coins=' + (await coins(['nour'])).nour);

  // ================= تقرير =================
  console.log('\n===================== التقرير النهائي =====================');
  const fails = RESULTS.filter(r => !r.ok);
  RESULTS.forEach(r => console.log((r.ok ? 'PASS ✅' : 'ERROR ❌') + ' | ' + r.name + (r.details ? ' | ' + r.details : '')));
  console.log('===========================================================');
  const secs = Math.round((Date.now() - T0) / 1000);
  console.log((RESULTS.length - fails.length) + '/' + RESULTS.length + ' passed | ' + secs + 's');
  const finalB = await coins(['nour', 'test1', 'test2', 'test3', 'test4']);
  console.log('الأرصدة النهائية:', JSON.stringify(finalB));
  ALL.forEach(c => c.close());
  await pool.end();
  process.exit(fails.length ? 1 : 0);
})().catch(async (e) => {
  console.error('FATAL:', e);
  try { console.log('أرصدة عند الفشل:', JSON.stringify(await coins(['nour', 'test1', 'test2', 'test3', 'test4']))); } catch {}
  process.exit(2);
});
