// The layers (user 2026-11-30): dialogs > toasts > the overlay - main.js raise() pulled out (extract.js) with stand-in
// windows that record their moveTop: the overlay first, then its tooltip and a toast, then every dialog that is up
// (update window, notice, order cards, AI 에이전트 연결, 앱 로그); a toast coming up puts the dialogs back (under).
const fs = require('fs');
const path = require('path');
const { ROOT: dir } = require('../lib/env');
const { load } = require('../lib/extract');

let ok = true;
let n = 0;
const check = (what, cond, extra = '') => { n += 1; if (!cond) { console.log(`FAIL ${what}${extra ? `  (${extra})` : ''}`); ok = false; } };

const order = [];
const win = (name, visible = true) => ({ name, visible, isDestroyed: () => false, isVisible() { return this.visible; }, setAlwaysOnTop() {}, moveTop() { order.push(name); } });
const dialog = (name) => { const d = { up: false, keepTop() { if (!d.up) return false; order.push(name); return true; } }; return d; };
const ovl = win('overlay');
const tip = win('tooltip', false);
const toastWin = win('toast', false);
const D = { uui: dialog('update'), consent: dialog('notice'), orderUi: dialog('order card'), agentUi: dialog('agent card'), logUi: dialog('app log'), card: dialog('connector card') };
const st = { ctx: false };
const { api } = load(path.join(dir, 'src', 'main.js'), ['raise', 'raiseDialogs'], {
  win: ovl, appMode: false, ctx: { isOpen: () => st.ctx }, tipWin: tip, toast: { window: () => toastWin }, ...D,
});
const run = () => { order.length = 0; api.raise(); return JSON.stringify(order); };

check('nothing else up: the overlay only', run() === '["overlay"]', run());
tip.visible = true; toastWin.visible = true;
check('a tooltip and a toast: above the overlay', run() === '["overlay","tooltip","toast"]', run());
D.orderUi.up = true;
check('a 확인 card up with a toast showing: the card last (above the toast)', run() === '["overlay","tooltip","toast","order card"]', run());
D.uui.up = true; D.logUi.up = true;
check('several dialogs: all above the toast', run() === '["overlay","tooltip","toast","update","order card","app log"]', run());
st.ctx = true;
check('a menu open: nothing moves', run() === '[]', run());
st.ctx = false;
const src = fs.readFileSync(path.join(dir, 'src', 'main.js'), 'utf8');
check('the toast is made with under: raiseDialogs (a toast coming up puts the dialogs back)', /toastLib\.create\(\{[^}]*under: raiseDialogs/.test(src));
const tsrc = fs.readFileSync(path.join(dir, 'src', 'shared', 'toast-ui.js'), 'utf8');
check('toast-ui.js: under() right after its moveTop', /win\.moveTop\(\);\n\s*if \(o\.under\) o\.under\(\);/.test(tsrc));
console.log(`${n} checks`);
console.log(ok ? 'ALL OK' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
