'use strict';

// ============================================================================
// bridge2-origin-matrix.js — الإثبات النهائي "الزوز روابط نفس النسخة":
//   يجري كود الواجهة الحقيقي اللي يمجّعه *فعلاً* من الرابط المطلوب (
//   fetch من signalforce.si أو api.signalforce.si — ماشي ملفات محلية!)
//   ويشغلو في DOM زي المتصفح، مع WebSocket حقيقي، وبكليك حقيقي على الأزرار:
//   [شطرنج] nour يعرض من origin A → test X يقبل من origin B (والعكس)
//   [شكبة] نفس المصفوفة
//   التحقق: الزرين يظهروا، escrow من الزوز، status=play، 'رهان نشيط' في info،
//   والملفات من الزوز origins متطابقة SHA.
// ============================================================================
const vm = require('vm');
const { WebSocket } = require('ws');
const { Pool } = require('pg');
const crypto = require('crypto');

const API = 'https://api.signalforce.si';                 // الـ backend دايماً هكا (نفس كيف يدير الواجهة)
const ORIGINS = { sig: 'https://signalforce.si', api: 'https://api.signalforce.si' };
const WSAL = 'wss://api.signalforce.si/?ticket=';
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function coins(usernames) {
  const r = await pool.query('SELECT username, coins FROM users WHERE username = ANY($1) ORDER BY id', [usernames]);
  const out = {};
  r.rows.forEach(x => out[x.username] = Number(x.coins));
  return out;
}
const sha16 = b => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16);

async function fetchFile(origin, file) {
  const r = await fetch(origin + '/' + file + '?_=' + Date.now());
  return await r.text();
}

// ---------- DOM shim ----------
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
function findEls(root, pred, out) { out = out || []; if (pred(root)) out.push(root); (root.children || []).forEach(c => findEls(c, pred, out)); return out; }
const findText = (root, txt) => findEls(root, e => String(e.textContent || '').indexOf(txt) >= 0);
const findBtn = (root, txt) => findText(root, txt).filter(e => e.tagName === 'BUTTON');
const click = el => (el.listeners.click || []).forEach(f => f({ preventDefault() {}, currentTarget: el }));

// ---------- اللاعب: يجمّع الواجهة من origin محدد و يربطها بـ WS حقيقي ----------
async function makePlayer(username, password, origin) {
  const utilCode = await fetchFile(origin, 'util.js');
  const gameFile = { chess: 'game-chess.js', shk: 'game-shkobba.js' }[arguments[3] || 'chess'];
  const gameCode = await fetchFile(origin, gameFile);

  const toasts = [];
  const elemReg = new Map();
  const NetP = {
    my: { id: null, name: '' },
    players: new Map(), handlers: new Map(),
    on(t, f) { if (!this.handlers.has(t)) this.handlers.set(t, []); this.handlers.get(t).push(f); },
    emit(t, d) { (this.handlers.get(t) || []).forEach(f => f(Object.assign({}, d))); },
    send(o) { if (p.ws && p.ws.readyState === 1) p.ws.send(JSON.stringify(o)); },
    isConnected() { return p.ws && p.ws.readyState === 1; },
  };
  const App = { toast(t) { toasts.push(String(t)); }, promoChoice() { return Promise.resolve('q'); },
    showRows() {}, showRumRows() {}, showBuyChoice() {}, onSeatedChange() {}, onCafeTick() {},
    incomingWager() { toasts.push('!!modal!!'); }, closeWagerModal() {}, syncWagerModal() {} };
  const sandbox = {
    document: {
      getElementById(id) { if (!elemReg.has(id)) elemReg.set(id, makeEl('div')); return elemReg.get(id); },
      createElement: makeEl, activeElement: null, querySelectorAll() { return []; },
    },
    window: { addEventListener() {}, removeEventListener() {}, location: { search: '' } },
    Net: NetP, App, Cafe: { uiOpen() {} },
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
    performance: { now: () => Date.now() }, requestAnimationFrame: () => 0, console,
    Math, Date, Number, String, Object, Array, JSON, Promise, RegExp, parseInt, parseFloat, isNaN, Infinity,
  };
  vm.createContext(sandbox);
  vm.runInContext(utilCode, sandbox, { filename: origin + '/util.js' });
  vm.runInContext(gameCode, sandbox, { filename: origin + '/' + gameFile });

  const p = { username, origin, sandbox, Net: NetP, toasts, elems: elemReg, ws: null,
              UI: sandbox[gameFile === 'game-chess.js' ? 'ChessUI' : 'ShkUI'],
              topId: gameFile === 'game-chess.js' ? 'chessWagerTop' : 'shkWagerTop',
              infoId: gameFile === 'game-chess.js' ? 'chessTopInfo' : 'shkInfoArea',
              game: gameFile === 'game-chess.js' ? 'chess' : 'shk' };

  // دخول حقيقي + WS حقيقي
  const L = await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json();
  if (!L.ok) throw new Error(username + ' login: ' + JSON.stringify(L));
  const tk = await (await fetch(API + '/auth/ws-ticket', { method: 'POST', headers: { Authorization: 'Bearer ' + L.token, 'Content-Type': 'application/json' }, body: '{}' })).json();
  if (!tk.ok) throw new Error(username + ' ticket fail');
  await new Promise((res, rej) => {
    p.ws = new WebSocket(WSAL + encodeURIComponent(tk.ticket));
    p.ws.on('open', res); p.ws.on('error', rej);
  });
  p.ws.on('message', raw => {
    const d = JSON.parse(raw.toString());
    if (d.type === 'init') { p.Net.my.id = d.id; p.Net.my.name = d.name; p.Net.emit('init', d); p.Net.send({ type: 'join' }); return; }
    p.Net.emit(d.type, d);
  });
  const t0 = Date.now();
  while (!p.Net.my.id && Date.now() - t0 < 12000) await sleep(50);
  if (!p.Net.my.id) throw new Error(username + ': init timeout');
  return p;
}

async function waitBox(p, pred, timeout, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const boxes = findEls(p.elems.get(p.topId), e => String(e.className || '').indexOf('wTopBox') >= 0);
    if (pred(boxes)) return boxes;
    await sleep(70);
  }
  throw new Error(p.username + ': waitBox TIMEOUT — ' + label);
}

const R = [];
const check = (name, ok, d) => { R.push([ok, name]); console.log((ok ? 'PASS ✅' : 'ERROR ❌') + ' — ' + name + (d ? ' | ' + d : '')); };

// ============ سيناريو كامل: عرض يد عم originA → قبول يود originB ============
async function scenario(gameName, offerUser, offerPass, accUser, accPass, originA, originB, tableIdx) {
  console.log('\n===== [' + gameName + '] ' + offerUser + ' يعرض من ' + originA + ' → ' + accUser + ' يقبل من ' + originB + ' =====');
  const b0 = await coins([offerUser, accUser]);

  const A = await makePlayer(offerUser, offerPass, originA, gameName);
  const B = await makePlayer(accUser, accPass, originB, gameName);
  await sleep(400);

  A.UI.open(tableIdx); await sleep(400);
  B.UI.open(tableIdx);
  await waitBox(A, bs => bs.length > 0, 10000, 'A يشوف صندوق');
  await waitBox(B, bs => bs.length > 0, 10000, 'B يشوف صندوق');

  // A يضغط اعرض رهان (كليك حقيقي على كود الـ originA)
  click(findBtn(A.elems.get(A.topId), 'اعرض رهان')[0]);
  await waitBox(A, bs => bs.some(b => b.className.indexOf('mine') >= 0), 10000, 'A تستنى');

  // ★ B لازم يشوف الزرين من كود originB
  await waitBox(B, bs => bs.some(b => b.className.indexOf('incoming') >= 0), 10000, 'B استقبل صندوق القبول');
  const acc = findBtn(B.elems.get(B.topId), 'اقبل الرهان');
  const rej = findBtn(B.elems.get(B.topId), 'ارفض');
  check(gameName + ' [' + offerUser + '@' + originA + '→' + accUser + '@' + originB + ']: زر اقبل الرهان يظهر ✔', acc.length === 1, 'found=' + acc.length);
  check(gameName + ' [نفس]: زر ارفض يظهر ✖', rej.length === 1, 'found=' + rej.length);

  // B يقبل → escrow الزوز + status play + رهان نشيط
  click(acc[0]);
  await waitBox(A, bs => bs.length === 0, 10000, 'A: الصندوق يختفي');
  await waitBox(B, bs => bs.length === 0, 10000, 'B: الصندوق يختفي');
  let cA;
  let t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    cA = await coins([offerUser, accUser]);
    if (cA[offerUser] === b0[offerUser] - 300 && cA[accUser] === b0[accUser] - 300) break;
    await sleep(250);
  }
  check(gameName + ' [كامل]: القبول خصم من الزوز (escrow 300+300)', cA[offerUser] === b0[offerUser] - 300 && cA[accUser] === b0[accUser] - 300, JSON.stringify({ قبل: b0, بعد: cA }));
  const infoTxt = findText(B.elems.get(B.infoId), 'رهان نشيط').length;
  check(gameName + ' [كامل]: يتكتب "رهان نشيط" عند B بعد القبول', infoTxt >= 1, 'found=' + infoTxt);

  // تنظيف: A يستسلم/يخرج → تسوية
  if (gameName === 'chess') A.Net.send({ type: 'chess:resign' });
  else A.Net.send({ type: 'shk:leave' });
  t0 = Date.now();
  let cE;
  while (Date.now() - t0 < 20000) {
    cE = await coins([offerUser, accUser]);
    if (cE[accUser] === b0[accUser] - 300 + 600) break;
    await sleep(300);
  }
  check(gameName + ' [كامل]: الرابح ياخد البوط (+600) والخاسر ما يرجعلوش', cE[accUser] === b0[accUser] - 300 + 600 && cE[offerUser] === b0[offerUser] - 300, JSON.stringify(cE));
  A.Net.send({ type: gameName === 'chess' ? 'chess:leave' : '' });
  B.Net.send({ type: gameName === 'chess' ? 'chess:leave' : 'shk:leave' });
  if (gameName !== 'chess') A.Net.send({}); // لا شي — الشيخ خرج برك
  A.ws.close(); B.ws.close();
  await sleep(400);
}

(async () => {
  // ===== 0) توحيد النسخة: SHA من الزوز روابط =====
  console.log('===== [0] توحيد النسخة (SHA من كل رابط) =====');
  for (const f of ['index.html', 'util.js', 'game-chess.js', 'game-shkobba.js', 'game-rummy.js', 'app.js']) {
    const a = await fetchFile(ORIGINS.sig, f), b = await fetchFile(ORIGINS.api, f);
    check('SHA متطابق: ' + f, sha16(a) === sha16(b), sha16(a) + ' = ' + sha16(b));
  }
  const idxSig = await fetchFile(ORIGINS.sig, 'index.html');
  const idxApi = await fetchFile(ORIGINS.api, 'index.html');
  const vMatch = idxSig.match(/util\.js\?v=([0-9]+)/);
  check('index.html فيه رقم نسخة ?v=', !!vMatch, 'v=' + (vMatch && vMatch[1]));
  check('الزوز روابط نفس رقم ?v=', idxSig === idxApi);

  // ===== 1) شطرنج: signal→api و بعدها api→signal =====
  await scenario('شطرنج', 'nour', 'Cafe2025!Tounes', 'test1', 'Test1-Arous2025', ORIGINS.sig, ORIGINS.api, 2);
  await scenario('شطرنج', 'test2', 'Test2-Chatta2025', 'test3', 'Test3-Mahboula2025', ORIGINS.api, ORIGINS.sig, 3);

  // ===== 2) شكبة: signal→api و بعدها api→signal =====
  await scenario('شكبة', 'test4', 'Test4-Zanga2025', 'nour', 'Cafe2025!Tounes', ORIGINS.sig, ORIGINS.api, 11);
  await scenario('شكبة', 'test1', 'Test1-Arous2025', 'test2', 'Test2-Chatta2025', ORIGINS.api, ORIGINS.sig, 10);

  const fails = R.filter(r => !r[0]);
  console.log('\n===== ORIGIN MATRIX: ' + (R.length - fails.length) + '/' + R.length + ' =====');
  await pool.end();
  process.exit(fails.length ? 1 : 0);
})().catch(async e => {
  console.error('FATAL:', e.message);
  try {
    const c = await coins(['nour', 'test1', 'test2', 'test3', 'test4']);
    console.log('أرصدة عند الفشل:', JSON.stringify(c));
  } catch {}
  process.exit(2);
});
