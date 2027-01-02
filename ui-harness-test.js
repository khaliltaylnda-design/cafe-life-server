'use strict';

// ============================================================================
// ui-harness-test.js — يفذ الملفات الحقيقية للواجهة (game-*.js + util.js)
// بـ DOM shim في Node، ويتحقق:
//   1. الخصم يشوف صندوق كبير فيه "اقبل الرهان" + "ارفض" (بلا خانة المبلغ)
//   2. صاحب العرض يشوف "تستنى في فلان" + زر "إلغاء العرض" (بلا خانة المبلغ)
//   3. بدون عرض: خانة المبلغ + "اعرض رهان"
//   4. الضغط على القبول/الرفض/الإلغاء يرسل الرسائل الصحيحة
//   5. أخطاء السيرفر تتعرض بالعربية (ما تبانش إنجليزية)
//   6. في حالة play: الصندوق يختفي و"رهان نشيط" يتبين
// ============================================================================
const vm = require('vm');
const fs = require('fs');

// ---------- DOM/Node shim ----------
function makeEl(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    className: '',
    children: [],
    textContent: '',
    hidden: false,
    value: '',
    type: '',
    min: 0, max: 0, step: 1,
    dir: '',
    dataset: {},
    style: {},
    disabled: false,
    listeners: {},
    parent: null,
    classList: { add() {}, toggle() {}, remove() {}, contains() { return false; } },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener() {},
    appendChild(c) { c.parent = this; this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; },
    get firstChild() { return this.children[0] || null; },
    scrollTop: 0, scrollHeight: 0,
    setPointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, width: 100, height: 100 }; },
  };
}

const registry = new Map();
function byId(id) {
  if (!registry.has(id)) registry.set(id, makeEl('div'));
  return registry.get(id);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log((ok ? 'PASS ✅' : 'ERROR ❌') + ' — ' + name + (detail ? ' | ' + detail : ''));
}
function findEls(root, pred, out) {
  out = out || [];
  if (pred(root)) out.push(root);
  (root.children || []).forEach(c => findEls(c, pred, out));
  return out;
}
function findText(root, txt) {
  return findEls(root, e => String(e.textContent || '').indexOf(txt) >= 0);
}

// ---------- sandbox ----------
function buildSandbox() {
  const toasts = [];
  const NetSent = [];
  const Net = {
    my: { id: 'p_me', name: 'me' },
    players: new Map(),
    handlers: new Map(),
    on(type, fn) { if (!this.handlers.has(type)) this.handlers.set(type, []); this.handlers.get(type).push(fn); },
    emit(type, d) { (this.handlers.get(type) || []).forEach(f => f(d)); },
    send(o) { NetSent.push(o); },
    isConnected() { return true; }
  };
  const App = {
    toasts,
    toast(t, bad) { toasts.push(String(t)); },
    promoChoice() { return Promise.resolve('q'); },
    showRows() {}, showRumRows() {}, showBuyChoice() {},
    onSeatedChange() {}, onCafeTick() {},
    incomingWager() { toasts.push('!!incomingWager-called!!'); },
    closeWagerModal() {},
    syncWagerModal() {},
  };
  const sandbox = {
    document: {
      getElementById: byId,
      createElement: makeEl,
      activeElement: null,
      querySelectorAll() { return []; },
    },
    window: {
      addEventListener() {}, removeEventListener() {},
      location: { search: '', pathname: '/' },
      confirm: () => true,
    },
    U: undefined,
    Net, App,
    Cafe: { uiOpen() {} },
    setInterval: () => 0, clearInterval: () => {},
    setTimeout: () => 0, clearTimeout: () => {},
    performance: { now: () => Date.now() },
    requestAnimationFrame: () => 0,
    console,
    Math, Date, Number, String, Object, Array, JSON, Promise, RegExp, parseInt, parseFloat, isNaN, Infinity,
  };
  return { sandbox, toasts, NetSent, Net, App };
}

const utilCode = fs.readFileSync('frontend/util.js', 'utf8');

function loadGame(gameFile, sandbox) {
  const code = fs.readFileSync(gameFile, 'utf8');
  vm.createContext(sandbox);
  vm.runInContext(utilCode, sandbox, { filename: 'util.js' });
  vm.runInContext(code, sandbox, { filename: gameFile });
}

// ---------- helpers ----------
function getBox(hostId) {
  const host = byId(hostId);
  const boxes = findEls(host, e => String(e.className || '').indexOf('wTopBox') >= 0);
  return boxes.length ? boxes[0] : null;
}
function boxClass(box) { return box ? box.className : ''; }
function buttonsWith(box, txt) { return findText(box, txt).filter(e => e.tagName === 'BUTTON'); }
function hasAmountInput(box) { return findEls(box, e => e.tagName === 'INPUT').length > 0; }
function click(el) { (el.listeners.click || []).forEach(f => f({ preventDefault() {}, currentTarget: el })); }

// ============================================================================
function testGame(name, cfg) {
  console.log('\n===== واجهة ' + name + ' =====');
  const { sandbox, toasts, NetSent, Net } = buildSandbox();
  loadGame(cfg.file, sandbox);
  const UI = sandbox[cfg.exportName];
  check(name + ': الوحدة تحملت', !!UI && typeof UI.open === 'function');

  UI.open(3);
  check(name + ': open يرسل join', NetSent.some(m => m.type === cfg.joinType && m.room === 't3' + cfg.roomSuffix));

  // 1) wait بلا عرض
  Net.emit(cfg.stateType, cfg.stateWaitNoOffer());
  let box = getBox(cfg.topId);
  check(name + ': بلا عرض → صندوق اعرض رهان', boxClass(box).indexOf('offer') >= 0, 'class=' + boxClass(box));
  check(name + ': بلا عرض → فما خانة مبلغ', hasAmountInput(box));
  check(name + ': بلا عرض → زر اعرض رهان موجود', buttonsWith(box, 'اعرض رهان').length === 1);

  // 2) عرض من خصمي
  Net.emit(cfg.stateType, cfg.stateOfferFromOther());
  box = getBox(cfg.topId);
  check(name + ': عرض من خصمي → صندوق القبول الكبير', boxClass(box).indexOf('incoming') >= 0, 'class=' + boxClass(box));
  const acc = buttonsWith(box, 'اقبل الرهان');
  const rej = buttonsWith(box, 'ارفض');
  check(name + ': زر اقبل الرهان يظهر', acc.length === 1, 'found=' + acc.length);
  check(name + ': زر ارفض يظهر', rej.length === 1, 'found=' + rej.length);
  check(name + ': خانة المبلغ تخفت عند المستقبِل', !hasAmountInput(box));
  check(name + ': زر اعرض رهان تخفّ', buttonsWith(box, 'اعرض رهان').length === 0);
  check(name + ': العنوان فيه اسم المُعْرِض والمبلغ', findText(box, cfg.offererName).length > 0 && findText(box, '300').length > 0);

  // 3) القبول يرسل الرسالة الصحيحة
  click(acc[0]);
  check(name + ': القبول يرسل wager_accept بالـ id', NetSent.some(m => m.type === cfg.acceptType && m.wagerId === 'wg_test01'), JSON.stringify(NetSent.slice(-2)));

  // 4) الرفض يرسل الرسالة الصحيحة
  const sentBefore = NetSent.length;
  click(rej[0]);
  check(name + ': الرفض يرسل wager_reject بالـ id', NetSent.slice(sentBefore).some(m => m.type === cfg.rejectType && m.wagerId === 'wg_test01'));

  // 5) عرض منيا
  Net.emit(cfg.stateType, cfg.stateOfferFromMe());
  box = getBox(cfg.topId);
  check(name + ': عرضي → صندوق تستنى', boxClass(box).indexOf('mine') >= 0, 'class=' + boxClass(box));
  const cancelBtn = buttonsWith(box, 'إلغاء العرض');
  check(name + ': زر إلغاء العرض يظهر', cancelBtn.length === 1, 'found=' + cancelBtn.length);
  check(name + ': عرضي → خانة المبلغ تخفت', !hasAmountInput(box));
  check(name + ': عرضي → نص تستنى في فلان', findText(box, 'تستنى في').length > 0);
  const sentB2 = NetSent.length;
  click(cancelBtn[0]);
  check(name + ': الإلغاء يرسل wager_cancel بالـ id', NetSent.slice(sentB2).some(m => m.type === cfg.cancelType && m.wagerId === 'wg_test02'));

  // 6) حالة play
  Net.emit(cfg.stateType, cfg.statePlay());
  box = getBox(cfg.topId);
  check(name + ': بعد القبول → صندوق العرض يختفي', box === null);
  const infoTexts = findText(byId(cfg.infoId()), 'رهان نشيط');
  check(name + ': بعد القبول → يتكتب رهان نشيط 300', infoTexts.length > 0, 'found=' + infoTexts.length);

  // 7) الأخطاء بالعربية
  Net.emit(cfg.errType, cfg.errPayload());
  const lastToast = toasts[toasts.length - 1] || '';
  const hasEnglish = /(already|exists|error|invalid|offer|wager)/i.test(lastToast);
  check(name + ': خطأ السيرفر يتعرض بالعربية', !hasEnglish && lastToast.length > 0, 'toast="' + lastToast + '"');
  check(name + ': ما عادش يفتش Modal قديم', !toasts.some(t => t === '!!incomingWager-called!!'));
}

testGame('الشطرنج', {
  file: 'frontend/game-chess.js',
  exportName: 'ChessUI',
  topId: 'chessWagerTop',
  stateType: 'chess:state',
  errType: 'chess:err',
  joinType: 'chess:join',
  acceptType: 'chess:wager_accept',
  rejectType: 'chess:wager_reject',
  cancelType: 'chess:wager_cancel',
  roomSuffix: 'chess',
  offererName: 'test2',
  stateWaitNoOffer: () => ({ status: 'wait', you: 'b', white: { id: 'p_other', name: 'test1' }, black: { id: 'p_me', name: 'me' }, fen: '', san: [], wager: null, offer: null }),
  stateOfferFromOther: () => ({ status: 'wait', you: 'b', white: { id: 'p_other', name: 'test1' }, black: { id: 'p_me', name: 'me' }, fen: '', san: [], wager: null, offer: { wagerId: 'wg_test01', amount: 300, by: 'p_other', byName: 'test2' } }),
  stateOfferFromMe: () => ({ status: 'wait', you: 'b', white: { id: 'p_other', name: 'test1' }, black: { id: 'p_me', name: 'me' }, fen: '', san: [], wager: null, offer: { wagerId: 'wg_test02', amount: 300, by: 'p_me', byName: 'me' } }),
  statePlay: () => ({ status: 'play', you: 'b', white: { id: 'p_other', name: 'test1' }, black: { id: 'p_me', name: 'me' }, fen: '', san: [], wager: 300, offer: null, clock: { w: 600000, b: 600000 } }),
  errPayload: () => ({ code: 'offer_already_exists', text: 'An offer already exists' }),
  infoId: () => 'chessTopInfo',
});

testGame('الشكبة', {
  file: 'frontend/game-shkobba.js',
  exportName: 'ShkUI',
  topId: 'shkWagerTop',
  stateType: 'shk:state',
  errType: 'shk:err',
  joinType: 'shk:join',
  acceptType: 'shk:wager_accept',
  rejectType: 'shk:wager_reject',
  cancelType: 'shk:wager_cancel',
  roomSuffix: 'shk',
  offererName: 'test2',
  stateWaitNoOffer: () => ({ status: 'wait', you: 'a', names: { a: 'me', b: 'test4' }, goal: 11, score: { a: 0, b: 0 }, table: [], wager: null, offer: null, hand: [], opts: {}, deck: 40 }),
  stateOfferFromOther: () => ({ status: 'wait', you: 'a', names: { a: 'me', b: 'test4' }, goal: 11, score: { a: 0, b: 0 }, table: [], wager: null, offer: { wagerId: 'wg_test01', amount: 300, by: 'p_other', byName: 'test2' }, hand: [], opts: {}, deck: 40 }),
  stateOfferFromMe: () => ({ status: 'wait', you: 'a', names: { a: 'me', b: 'test4' }, goal: 11, score: { a: 0, b: 0 }, table: [], wager: null, offer: { wagerId: 'wg_test02', amount: 300, by: 'p_me', byName: 'me' }, hand: [], opts: {}, deck: 40 }),
  statePlay: () => ({ status: 'play', you: 'a', names: { a: 'me', b: 'test4' }, goal: 11, score: { a: 0, b: 0 }, table: [], wager: 300, offer: null, hand: [], opts: {}, deck: 40, turn: 'a' }),
  errPayload: () => ({ text: 'An offer already exists' }),
  infoId: () => 'shkInfoArea',
});

testGame('الرامي', {
  file: 'frontend/game-rummy.js',
  exportName: 'RumUI',
  topId: 'rumWagerTop',
  stateType: 'rum:state',
  errType: 'rum:err',
  joinType: 'rum:join',
  acceptType: 'rum:wager_accept',
  rejectType: 'rum:wager_reject',
  cancelType: 'rum:wager_cancel',
  roomSuffix: 'rum',
  offererName: 'test2',
  stateWaitNoOffer: () => ({ status: 'wait', you: 0, host: true, seats: [{ name: 'me' }, { name: 'test4' }], hand: [], melds: [], stock: 78, min: 51, ph: 'draw', wager: null, offer: null, rows: null, ready: [] }),
  stateOfferFromOther: () => ({ status: 'wait', you: 0, host: true, seats: [{ name: 'me' }, { name: 'test4' }], hand: [], melds: [], stock: 78, min: 51, ph: 'draw', wager: null, offer: { wagerId: 'wg_test01', amount: 300, by: 'p_other', byName: 'test2' }, rows: null, ready: [] }),
  stateOfferFromMe: () => ({ status: 'wait', you: 0, host: true, seats: [{ name: 'me' }, { name: 'test4' }], hand: [], melds: [], stock: 78, min: 51, ph: 'draw', wager: null, offer: { wagerId: 'wg_test02', amount: 300, by: 'p_me', byName: 'me' }, rows: null, ready: [] }),
  statePlay: () => ({ status: 'play', you: 0, host: true, seats: [{ name: 'me' }, { name: 'test4' }], hand: [], melds: [], stock: 78, min: 51, ph: 'draw', wager: 300, offer: null, rows: null, ready: [] }),
  errPayload: () => ({ text: 'مشكلة ما توقعتها' }),
  infoId: () => 'rumInfoArea',
});

console.log('\n===================== نتائج UI HARNESS =====================');
const fails = results.filter(r => !r.ok);
results.forEach(r => console.log((r.ok ? 'PASS ✅' : 'ERROR ❌') + ' | ' + r.name));
console.log((results.length - fails.length) + '/' + results.length + ' passed');
process.exit(fails.length ? 1 : 0);
