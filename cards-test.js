'use strict';

// ============================================================================
// cards-test.js — يتحقق من بنية الأوراق الاحترافية الحقيقية (بالدوم shim):
//   - زوايا (الرقم + الرمز) في فوق-يمين و تحت-يسار (مدور 180°)
//   - مواضع الـ pips الصحيحة لكل رقم (10 pips للورقة 10...)
//   - الآس: رمز كبير في القلب
//   - الملك/الملكة/الفارس: أوجه مصورة واضحة (♚/♛/♞) + إطار
//   - ظهر مزخرف + جوكر احترافي
//   - المختارة sel / الباهتة dim + القيم والرموز ما تبدلوش (d→♦ شكبة, rummy A..K ♠♥♦♣)
// ============================================================================
const vm = require('vm');
const fs = require('fs');

function makeEl(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    className: '', children: [], textContent: '', hidden: false,
    style: {}, dataset: {}, listeners: {},
    classList: { add() {}, toggle() {}, remove() {}, contains() { return false; } },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); },
    get firstChild() { return this.children[0] || null; },
  };
}
const registry = new Map();
function byId(id) { if (!registry.has(id)) registry.set(id, makeEl('div')); return registry.get(id); }
const sandbox = {
  document: { getElementById: byId, createElement: makeEl, querySelectorAll() { return []; } },
  window: { location: { search: '' } },
  U: undefined, Net: { my: { id: 'x' }, on() {} }, App: { toast() {} }, Cafe: { uiOpen() {} },
  setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
  performance: { now: () => Date.now() }, requestAnimationFrame: () => 0, console,
  Math, Date, Number, String, Object, Array, JSON, Promise, RegExp, parseInt, parseFloat, isNaN, Infinity,
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync('frontend/util.js', 'utf8'), sandbox, { filename: 'util.js' });
const U = sandbox.U;

function findEls(root, pred, out) { out = out || []; if (pred(root)) out.push(root); (root.children || []).forEach(c => findEls(c, pred, out)); return out; }
const els = (root, cls) => findEls(root, e => String(e.className || '').split(' ').indexOf(cls) >= 0);
const textAll = (root) => findEls(root, e => String(e.textContent || '') !== '' && e.children.length === 0).map(e => e.textContent);

const R = [];
const check = (name, ok, d) => { R.push([ok, name]); console.log((ok ? 'PASS ✅' : 'ERROR ❌') + ' — ' + name + (d ? ' | ' + d : '')); };

// ===== الزوايا لكل ورقة =====
const ten = U.playCard({ rank: '10', suitSym: '♠', suitCls: 'ss' });
const corners = els(ten, 'cCorner');
check('ورقة 10: زاويتين (فوق + تحت مدور)', corners.length === 2, 'corners=' + corners.length);
check('الزاوية فيها الرقم و الرمز', corners[0].children[0].textContent === '10' && corners[0].children[1].textContent === '♠' && corners[1].children[0].textContent === '10', JSON.stringify(corners.map(c => c.children.map(k => k.textContent))));
check('الزاوية التحت مدورة 180°', corners[1].className.indexOf('br') >= 0);

// ===== مواضع الـ pips الصحيحة (زي الورقة الحقيقية) =====
const pips = els(ten, 'cPip');
check('ورقة 10 فيها 10 pips في القلب', pips.length === 10, 'pips=' + pips.length);
const flipCount = pips.filter(p => p.className.indexOf('flip') >= 0).length;
check('نصف الـ pips التحت مدورين (زي الورقة الحقيقية)', flipCount === 5, 'flip=' + flipCount);
check('مواضع الـ pips داخل وجه الورقة', pips.every(p => { const x = parseFloat(p.style.left), y = parseFloat(p.style.top); return x > 0 && x <= 100 && y > 0 && y <= 100; }));

for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
  const c = U.playCard({ rank: String(n), suitSym: '♥', suitCls: 'sh' });
  const p = els(c, 'cPip').length;
  check('ورقة ' + n + ' فيها ' + n + ' pips', p === n, 'got=' + p);
}

// ===== الآس =====
const ace = U.playCard({ rank: 'A', suitSym: '♦', suitCls: 'sd' });
const big = els(ace, 'cPip').filter(p => p.className.indexOf('big') >= 0);
check('الآس: رمز كبير واحد في القلب', big.length === 1 && big[0].textContent === '♦');
check('الآس: زوايا فيها A', els(ace, 'cRank')[0].textContent === 'A');

// ===== الملك/الملكة/الفارس — أوجه مصورة واضحة =====
const K = U.playCard({ rank: 'K', suitSym: '♠', suitCls: 'ss' });
const faceK = els(K, 'cFace');
check('الملك K: حرف K كبير مزخرف في الوجه', faceK.length === 1 && els(K, 'cFaceChar')[0].textContent === 'K');
check('الملكة Q: حرف Q كبير مزخرف في الوجه', els(U.playCard({ rank: 'Q', suitSym: '♥', suitCls: 'sh' }), 'cFaceChar')[0].textContent === 'Q');
check('الفارس J: حرف J كبير مزخرف في الوجه', els(U.playCard({ rank: 'J', suitSym: '♣', suitCls: 'sc' }), 'cFaceChar')[0].textContent === 'J');
check('الوجه فيه إطار مزخرف + الرموز فوق وتحت + زخرفة', els(K, 'cFaceSuitTop').length === 1 && els(K, 'cFaceSuitBot').length === 1 && els(K, 'cFaceFlourish').length === 2);

// ===== ظهر الورقة مزخرف =====
const back = U.playCard({ back: true });
check('ظهر الورقة: مزخرف بإطار و نقشة', els(back, 'cBack').length === 1 && els(back, 'cBackOrn').length === 1);

// ===== الجوكر =====
const jok = U.playCard({ joker: true });
check('الجوكر: مكتوب JOKER مرتين (مدور) + زخرفة', els(jok, 'cJokerTxt').length >= 2 && els(jok, 'cJokerTxt')[0].textContent === 'JOKER' && els(jok, 'cJokerFlourish').length === 1);

// ===== المختارة والباهتة =====
const sel = U.playCard({ rank: '7', suitSym: '♠', suitCls: 'ss', cls: 'sel' });
check('الورقة المختارة كلاص sel (تطلع لفوق بالـ CSS)', sel.className.indexOf('sel') >= 0);
const dim = U.playCard({ rank: '7', suitSym: '♠', suitCls: 'ss', cls: 'dim' });
check('الورقة الباهتة كلاص dim', dim.className.indexOf('dim') >= 0);

// ===== الألعاب نفسها: الرموز والقيم ما تبدلوش =====
// الشكبة: d→♦ dهنا, c→♣, s→♠, b→♥ (نفس القيمة والرمز القديم)
const shk = fs.readFileSync('frontend/game-shkobba.js', 'utf8');
check('شكبة: رموز السوت نفسها ما تبدلتش', shk.includes("{ d: { sym: '♦', cls: 'sd', name: 'دينار' }, c: { sym: '♣', cls: 'sc', name: 'كبة' }, s: { sym: '♠', cls: 'ss', name: 'صات' }, b: { sym: '♥', cls: 'sb', name: 'بريم' } }"));
check('شكبة: cardEl يخدم بـ U.playCard (نفس code/label/click)', shk.includes('U.playCard({') && shk.includes("d.dataset.card = code;"));
// الرامي: RANKS + SUITS نفسهم
const rum = fs.readFileSync('frontend/game-rummy.js', 'utf8');
check('رامي: الرموز نفسها (♠♥♦♣) و A/J/Q/K', rum.includes("{ sym: '♠', cls: 'ss' }") && rum.includes("RANKS = { 1: 'A', 11: 'J', 12: 'Q', 13: 'K' }"));
check('رامي: cardNode يخدم بـ U.playCard', rum.includes('U.playCard({'));
check('رامي: ظهر الكوّة مزخرف (stockVisual)', rum.includes('stockVisual'));
// CSS جديدي موجود
const css = fs.readFileSync('frontend/index.html', 'utf-8');
check('CSS: .card احترافية جديدة (زوايا cCorner + pips)', css.includes('.cCorner{') && css.includes('.cPip{') && css.includes('.cFace{'));
check('CSS: المختارة تطلع لفوق translateY(-10px)', css.includes('translateY(-10px)'));
check('CSS: الباهتة .card.dim', css.includes('.card.dim{'));
check('CSS: ظهر مزخرف .cBack', css.includes('.cBack{') && css.includes('.cBackOrn{'));

const fails = R.filter(r => !r[0]);
console.log('\n===== CARDS TEST: ' + (R.length - fails.length) + '/' + R.length + ' =====');
process.exit(fails.length ? 1 : 0);
