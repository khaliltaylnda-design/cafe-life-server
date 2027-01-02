'use strict';

// ============================================================================
// bridge-test.js — أقوى اختبار "كيما اللاعب بالحق في الواجهة":
//   الواجهة الحقيقية (frontend/util.js + frontend/game-chess.js) تعمل بـ DOM shim
//   ومربوطين بـ WebSocket حقيقي ضد السيرفر — زي كيما المتصفح بالضبط:
//   - nour يفتح لوحة الشطرنج → يشوف "اعرض رهان" → يضغط عليها (كليك حقيقي)
//   - test1 يشوف صندوق "اقبل الرهان" + "ارفض" في الـ DOM الحقيقي → كليك
//   - التخصم من الزوز في القاعدة + status=play + "رهان نشيط"
//   - زادة سيناريو الرفض + سيناريو إلغاء صاحب العرض
// ============================================================================
const vm = require('vm');
const fs = require('fs');
const { WebSocket } = require('ws');
const { Pool } = require('pg');

const BASE = process.env.TEST_BASE || 'http://localhost:10003';
const WSAL = BASE.replace(/^http/, 'ws') + '/?ticket=';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function coins(usernames) {
  const r = await pool.query('SELECT username, coins FROM users WHERE username = ANY($1) ORDER BY id', [usernames]);
  const out = {};
  r.rows.forEach(x => out[x.username] = Number(x.coins));
  return out;
}

// ---------- DOM shim (زي كيما ui-harness) ----------
function makeEl(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    className: '', children: [], textContent: '', hidden: false,
    value: '', type: '', min: 0, max: 0, step: 1, dir: '', dataset: {}, style: {}, disabled: false,
    listeners: {},
    classList: { add() {}, toggle() {}, remove() {}, contains() { return false; } },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener() {},
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; },
    get firstChild() { return this.children[0] || null; },
    scrollTop: 0, scrollHeight: 0, setPointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
  };
}
function findEls(root, pred, out) {
  out = out || [];
  if (pred(root)) out.push(root);
  (root.children || []).forEach(c => findEls(c, pred, out));
  return out;
}
const findText = (root, txt) => findEls(root, e => String(e.textContent || '').indexOf(txt) >= 0);
const findBtn = (root, txt) => findText(root, txt).filter(e => e.tagName === 'BUTTON');
function click(el) { (el.listeners.click || []).forEach(f => f({ preventDefault() {}, currentTarget: el })); }

// ---------- جسر: عقل متصفح كامل لواحد لاعب ----------
function buildPlayer(username, sandboxRegistry) {
  const elemById = sandboxRegistry;
  return {
    username,
    toasts: [],
    sent: [],
    ws: null,
    myId: null,
    sandbox: null,
    UI: null,
  };
}

function makeSandbox(playerP, elemById) {
  const toasts = [];
  const NetP = {
    my: { id: null, name: '' },
    players: new Map(),
    handlers: new Map(),
    on(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, []); this.handlers.get(type).push(fn); },
    emit(type, d) { (this.handlers.get(type) || []).forEach(f => f(Object.assign({}, d))); },
    send(o) { playerP.sent.push(o); if (playerP.ws && playerP.ws.readyState === 1) playerP.ws.send(JSON.stringify(o)); },
    isConnected() { return playerP.ws && playerP.ws.readyState === 1; },
  };
  const App = {
    toast(t) { toasts.push(String(t)); },
    promoChoice() { return Promise.resolve('q'); },
    showRows() {}, showRumRows() {}, showBuyChoice() {},
    onSeatedChange() {}, onCafeTick() {}, incomingWager() { toasts.push('!!modal!!'); },
    closeWagerModal() {}, syncWagerModal() {},
  };
  const sandbox = {
    document: {
      getElementById(id) { if (!elemById.has(id)) elemById.set(id, makeEl('div')); return elemById.get(id); },
      createElement: makeEl,
      activeElement: null,
      querySelectorAll() { return []; },
    },
    window: { addEventListener() {}, removeEventListener() {}, location: { search: '' } },
    Net: NetP,
    App,
    Cafe: { uiOpen() {} },
    setInterval: () => 0, clearInterval: () => {},
    setTimeout: () => 0, clearTimeout: () => {},
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0,
    console,
    Math, Date, Number, String, Object, Array, JSON, Promise, RegExp, parseInt, parseFloat, isNaN, Infinity,
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync('frontend/util.js', 'utf8'), sandbox, { filename: 'util.js' });
  vm.runInContext(fs.readFileSync('frontend/game-chess.js', 'utf8'), sandbox, { filename: 'game-chess.js' });
  playerP.sandbox = sandbox;
  playerP.Net = NetP;
  playerP.toasts = toasts;
  playerP.UI = sandbox.ChessUI;
  return playerP;
}

async function connectPlayer(p) {
  const L = await (await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: p.username, password: p.password }) })).json();
  if (!L.ok) throw new Error(p.username + ' login fail');
  const t = await (await fetch(BASE + '/auth/ws-ticket', { method: 'POST', headers: { Authorization: 'Bearer ' + L.token, 'Content-Type': 'application/json' }, body: '{}' })).json();
  await new Promise((res, rej) => {
    p.ws = new WebSocket(WSAL + encodeURIComponent(t.ticket));
    p.ws.on('open', res);
    p.ws.on('error', rej);
  });
  p.ws.on('message', raw => {
    const d = JSON.parse(raw.toString());
    if (d.type === 'init') { p.Net.my.id = d.id; p.Net.my.name = d.name; p.Net.emit('init', d); p.Net.send({ type: 'join' }); return; }
    p.Net.emit(d.type, d);
  });
  // نستناو init
  for (let i = 0; i < 100 && !p.myId; i++) { await sleep(50); }
  return p;
}

async function waitBox(p, hostId, pred, timeout = 12000, label = '') {
  const host = p.sandbox.document.getElementById(hostId);
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const boxes = findEls(host, e => String(e.className || '').indexOf('wTopBox') >= 0);
    if (pred(boxes)) return boxes;
    await sleep(60);
  }
  throw new Error(p.username + ': waitBox TIMEOUT ' + label + ' — boxes=' + JSON.stringify(boxesByClassName(p, hostId)));
}
function boxesByClassName(p, hostId) {
  const host = p.sandbox.document.getElementById(hostId);
  return findEls(host, e => String(e.className || '').indexOf('wTopBox') >= 0).map(b => b.className);
}

(async () => {
  const results = [];
  const check = (name, ok, d) => { results.push([ok, name, d]); console.log((ok ? 'PASS ✅' : 'ERROR ❌') + ' — ' + name + (d ? ' | ' + d : '')); };

  console.log('=== BRIDGE: الشطرنج بالواجهة الحقيقية (نور × test1) على ' + BASE + ' ===');

  const bMid = await coins(['nour', 'test1']);
  console.log('أرصدة البداية:', JSON.stringify(bMid));

  // الاعبين: nour (يعرض) و test1 (يقبل)
  const nour = buildPlayer('nour'); nour.password = 'Cafe2025!Tounes';
  const t1 = buildPlayer('test1'); t1.password = 'Test1-Arous2025';
  const nourElems = new Map(), t1Elems = new Map();
  makeSandbox(nour, nourElems);
  makeSandbox(t1, t1Elems);

  await connectPlayer(nour);
  await connectPlayer(t1);
  await sleep(500);
  check('الاتصال بالسيرفر + join», nour.myId=' + (nour.Net.my.id ? '✓' : '✗'), !!nour.Net.my.id && !!t1.Net.my.id);

  // (1) nour يفتح لوحة الشطرنج (طاولة idx0) — كيفما المتصفح
  nour.UI.open(0);
  await sleep(300);
  t1.UI.open(0);
  await waitBox(nour, 'chessWagerTop', bs => bs.length > 0, 10000, 'نور يشوف صندوق');
  await waitBox(t1, 'chessWagerTop', bs => bs.length > 0, 10000, 'test1 يشوف صندوق');
  check('نور يشوف زر "اعرض رهان" (بلا عرض)', findBtn(nourElems.get('chessWagerTop'), 'اعرض رهان').length === 1);
  check('test1 يشوف زر "اعرض رهان" (بلا عرض)', findBtn(t1Elems.get('chessWagerTop'), 'اعرض رهان').length === 1);

  // (2) nour يضغط اعرض رهان (كليك حقيقي على الزر)
  const offerBtn = findBtn(nourElems.get('chessWagerTop'), 'اعرض رهان')[0];
  // نبدلو المبلغ لـ 300 للحتم... الافتراضي 300 برك
  click(offerBtn);
  await sleep(300);
  check('كليك اعرض رهان أرسل chess:wager_offer', nour.sent.some(m => m.type === 'chess:wager_offer' && m.amount === 300), JSON.stringify(nour.sent.slice(-2)));

  // (3) نور يشوف "تستنى في..." + زر إلغاء العرض
  await waitBox(nour, 'chessWagerTop', bs => bs.some(b => b.className.indexOf('mine') >= 0), 10000, 'نور تستنى');
  check('نور يشوف "تستنى في test1" + زر إلغاء العرض', findText(nourElems.get('chessWagerTop'), 'تستنى في').length > 0 && findBtn(nourElems.get('chessWagerTop'), 'إلغاء العرض').length === 1);

  // (4) ★★★ test1 لازم يشوف صندوق "اقبل الرهان" + "ارفض" — سؤال المستخدم الرئيسي ★★★
  await waitBox(t1, 'chessWagerTop', bs => bs.some(b => b.className.indexOf('incoming') >= 0), 10000, 'test1 استقبل العرض');
  const accBtn = findBtn(t1Elems.get('chessWagerTop'), 'اقبل الرهان');
  const rejBtn = findBtn(t1Elems.get('chessWagerTop'), 'ارفض');
  check('★ test1 يشوف زر "اقبل الرهان" كبير', accBtn.length === 1, 'count=' + accBtn.length);
  check('★ test1 يشوف زر "ارفض" كبير', rejBtn.length === 1, 'count=' + rejBtn.length);
  check('test1 ما عادش يشوف خانة المبلغ (تخفت)', findEls(t1Elems.get('chessWagerTop'), e => e.tagName === 'INPUT').length === 0);
  check('test1 يشوف "nour عرض عليك رهان 300"', findText(t1Elems.get('chessWagerTop'), 'nour').length > 0 && findText(t1Elems.get('chessWagerTop'), '300').length > 0);

  // (5) Tخصم من نور برك (escrow)
  await sleep(400);
  let cA = await coins(['nour', 'test1']);
  check('escrow خصم من نور برك', cA.nour === bMid.nour - 300 && cA.test1 === bMid.test1, JSON.stringify(cA));

  // (6) test1 يضغط اقبل الرهان (كليك حقيقي)
  click(accBtn[0]);
  await sleep(400);
  check('كليك اقبل أرسل chess:wager_accept', t1.sent.some(m => m.type === 'chess:wager_accept' && m.wagerId));

  // (7) اللعبة تبدأ + wager=300 (نشيط) عند الزوز + الخصم من الزوز + الصندوق يختفي
  await waitBox(nour, 'chessWagerTop', bs => bs.length === 0, 10000, 'نور: الصندوق يختفي');
  await waitBox(t1, 'chessWagerTop', bs => bs.length === 0, 10000, 'test1: الصندوق يختفي');
  check('صندوق العرض يختفي عند الزوز بعد القبول', true);
  const cB = await coins(['nour', 'test1']);
  check('القبول خصم من test1 برضو (الزوز escrow)', cB.test1 === bMid.test1 - 300 && cB.nour === bMid.nour - 300, JSON.stringify(cB));
  check('"قهان نشيط 300" مكتوب عند test1 في info', findText(t1Elems.get('chessTopInfo'), 'رهان نشيط').length > 0, JSON.stringify(findText(t1Elems.get('chessTopInfo'), 'رهان نشيط').length));

  // (8) نظف: نور يستسلم → تسوية
  const toastsBefore = t1.toasts.length;
  nour.sent.length = 0;
  nour.UI.open(0); // نرجعو للغرفة (أول لما انقبلت اللعبة، UI مفتوح هو)
  await sleep(300);
  nour.Net.send({ type: 'chess:resign' });
  const t0 = Date.now();
  let cEnd = null;
  while (Date.now() - t0 < 20000) {
    cEnd = await coins(['nour', 'test1']);
    if (cEnd.nour === bMid.nour - 300 && cEnd.test1 === bMid.test1 - 300 + 600) break;
    await sleep(300);
  }
  check('بعد استسلام نور: test1 يربح البوط (+600) و نور ما يرجعلوش', cEnd.test1 === bMid.test1 - 300 + 600 && cEnd.nour === bMid.nour - 300, JSON.stringify(cEnd));

  nour.sent.length = 0;
  nour.Net.send({ type: 'chess:leave' });
  t1.Net.send({ type: 'chess:leave' });
  await sleep(500);

  // =========== سيناريو الرفض (رجوع الفلوس) ===========
  console.log('=== BRIDGE: سيناريو الرفض ===');
  const bR = await coins(['nour', 'test1']);
  const nourElems2 = new Map(), t1Elems2 = new Map();
  const nour2 = buildPlayer('nour'); nour2.password = 'Cafe2025!Tounes';
  const t2p = buildPlayer('test1'); t2p.password = 'Test1-Arous2025';
  // نفس السوكيتات — نعاودو نفس players بلا ما نعقّدو. نستعملو drained rooms
  nour.utilSame = nour; // نفس
  nour.sent.length = 0; t1.sent.length = 0;
  nourElems.clear(); t1Elems.clear();
  nour.UI.open(1); t1.UI.open(1);
  await waitBox(nour, 'chessWagerTop', bs => bs.length > 0, 8000, 'نور room2');
  await waitBox(t1, 'chessWagerTop', bs => bs.length > 0, 8000, 'test1 room2');
  click(findBtn(nourElems.get('chessWagerTop'), 'اعرض رهان')[0]);
  await waitBox(t1, 'chessWagerTop', bs => bs.some(b => b.className.indexOf('incoming') >= 0), 10000, 'test1 استقبل العرض 2');
  click(findBtn(t1Elems.get('chessWagerTop'), 'ارفض')[0]);
  const tR = Date.now();
  let cR2;
  while (Date.now() - tR < 20000) {
    cR2 = await coins(['nour', 'test1']);
    if (cR2.nour === bR.nour && cR2.test1 === bR.test1) break;
    await sleep(300);
  }
  check('الرفض رجّع فلوس لنور (صندوق اعرض رهان يرجع للزوز)', cR2.nour === bR.nour && cR2.test1 === bR.test1, JSON.stringify(cR2));
  await waitBox(nour, 'chessWagerTop', bs => bs.some(b => b.className.indexOf('offer') >= 0), 8000, 'نور يرجع يشوف صندوق العرض');
  await waitBox(t1, 'chessWagerTop', bs => bs.some(b => b.className.indexOf('offer') >= 0), 8000, 'test1 يرجع يشوف صندوق العرض');
  check('الزوز يرجعوا ينجموا يعرضوا من جديد بعد الرفض', true);
  nour.Net.send({ type: 'chess:leave' }); t1.Net.send({ type: 'chess:leave' });
  await sleep(400);

  // =========== سيناريو إلغاء صاحب العرض ===========
  console.log('=== BRIDGE: إلغاء صاحب العرض ===');
  const bC = await coins(['nour', 'test1']);
  nourElems.clear(); t1Elems.clear();
  nour.sent.length = 0; t1.sent.length = 0;
  nour.UI.open(2); t1.UI.open(2);
  await waitBox(nour, 'chessWagerTop', bs => bs.length > 0, 8000, 'نور room3');
  await waitBox(t1, 'chessWagerTop', bs => bs.length > 0, 8000, 'test1 room3');
  click(findBtn(nourElems.get('chessWagerTop'), 'اعرض رهان')[0]);
  await waitBox(nour, 'chessWagerTop', bs => bs.some(b => b.className.indexOf('mine') >= 0), 10000, 'نور تستنى 2');
  click(findBtn(nourElems.get('chessWagerTop'), 'إلغاء العرض')[0]);
  await sleep(400);
  check('كليك إلغاء أرسل chess:wager_cancel', nour.sent.some(m => m.type === 'chess:wager_cancel' && m.wagerId), JSON.stringify(nour.sent.slice(-2)));
  const tC = Date.now();
  let cC2;
  while (Date.now() - tC < 20000) {
    cC2 = await coins(['nour', 'test1']);
    if (cC2.nour === bC.nour && cC2.test1 === bC.test1) break;
    await sleep(300);
  }
  check('الإلغاء رجع فلوس نور كاملة', cC2.nour === bC.nour && cC2.test1 === bC.test1, JSON.stringify(cC2));
  check('test1 توصّلو رسالة "لغا العرض"', t1.toasts.some(t => t.indexOf('لغا العرض') >= 0), JSON.stringify(t1.toasts.slice(-3)));
  nour.Net.send({ type: 'chess:leave' }); t1.Net.send({ type: 'chess:leave' });

  // ============ النتيجة ============
  check('ما فماش Modal قديم تسمّى (incomingWager)', !nour.toasts.some(t => t === '!!modal!!') && !t1.toasts.some(t => t === '!!modal!!'));
  check('كل الأخطاء بالعربية (بلا An offer/English)', !nour.toasts.concat(t1.toasts).some(t => /An offer|already exists|invalid/i.test(t)), JSON.stringify([...new Set(nour.toasts.concat(t1.toasts))]));
  nour.ws.close(); t1.ws.close();
  await pool.end();
  const fails = results.filter(r => !r[0]);
  console.log('\n===== BRIDGE RESULT: ' + (results.length - fails.length) + '/' + results.length + ' =====');
  results.forEach(r => console.log((r[0] ? 'PASS ✅' : 'ERROR ❌') + ' | ' + r[1] + (r[2] ? ' | ' + r[2] : '')));
  process.exit(fails.length ? 1 : 0);
})().catch(e => { console.error('FATAL:', e); process.exit(2); });
