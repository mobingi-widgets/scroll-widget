// Where the 이용 안내 opens (shared/consent.js placeNotice, user 2026-11-28): over the game window by the update
// window's rule - on the game's monitor, centred on the game, a third down, inside that monitor's work area, then
// clear of the overlays; with no game rect, the middle of the primary monitor as before. A stand-in Electron with two
// monitors (the second to the right, larger): no window anywhere, nothing on the user's screen.
'use strict';
const Module = require('module');
const fs = require('fs');
const path = require('path');

const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 };
const SECOND = { x: 1920, y: 0, width: 2560, height: 1400 };
const made = [];
class FakeWin {
  constructor(o) { this.o = o; this.handlers = {}; this.dead = false; made.push(this); this.webContents = { on() {}, setWindowOpenHandler() {} }; }
  setMenu() {} setAlwaysOnTop() {} loadFile(f) { this.file = f; } moveTop() {} showInactive() {}
  on(ev, fn) { this.handlers[ev] = fn; } once(ev, fn) { this.handlers[ev] = fn; }
  isDestroyed() { return this.dead; } destroy() { this.dead = true; }
}
const scr = {
  getPrimaryDisplay: () => ({ workArea: PRIMARY }),
  getDisplayMatching: (r) => ({ workArea: r.x + r.width / 2 >= SECOND.x ? SECOND : PRIMARY }),
};
const fake = { BrowserWindow: FakeWin, ipcMain: { on() {}, removeListener() {} }, screen: scr, app: {} };
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fake : load.call(this, req, ...rest); };

const { ROOT } = require('../lib/env');
const consent = require(path.join(ROOT, 'src', 'shared', 'consent.js'));
let ok = true;
const check = (what, cond, extra = '') => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${extra ? `  (${extra})` : ''}`); if (!cond) ok = false; };
const at = (o) => consent.placeNotice({ scr, ...o });
const is = (r, x, y, w, h) => r.x === x && r.y === y && r.width === w && r.height === h;
const inside = (r, a) => r.x >= a.x && r.y >= a.y && r.x + r.width <= a.x + a.width && r.y + r.height <= a.y + a.height;
const overlaps = (r, a) => r.x < a.x + a.width && a.x < r.x + r.width && r.y < a.y + a.height && a.y < r.y + r.height;

// no game rect: the middle of the primary monitor, as before
let r = at({});
check('no near: the middle of the primary monitor (560 x 700)', is(r, 680, 170, 560, 700), JSON.stringify(r));
for (const near of [() => null, () => { throw new Error('x'); }, () => ({ x: NaN, y: 0, width: 10, height: 10 }), () => ({ x: 0, y: 0, width: 0, height: 0 })]) {
  const q = at({ near });
  check('...a missing, failing or empty rect: the same', is(q, 680, 170, 560, 700), JSON.stringify(q));
}
// the game on the second monitor
const game = { x: 2000, y: 100, width: 1600, height: 900 };
r = at({ near: () => game });
check('the game on the second monitor: over it - centred, a third down', is(r, 2000 + (1600 - 560) / 2, Math.round(100 + (900 - 700) / 3), 560, 700), JSON.stringify(r));
check('...inside the second monitor\'s work area', inside(r, SECOND));
// a game window smaller than the notice: 10 below its top, centred (spilling over its sides)
r = at({ near: () => ({ x: 2100, y: 50, width: 400, height: 300 }) });
check('a game smaller than the notice: centred on it, 10 below its top', is(r, 2100 + (400 - 560) / 2, 60, 560, 700), JSON.stringify(r));
// near the work area's corner: kept inside it (10 in)
r = at({ near: () => ({ x: 4300, y: 900, width: 300, height: 400 }) });
check('a game in the corner: the notice kept inside, 10 from the edges', is(r, SECOND.x + SECOND.width - 560 - 10, SECOND.height - 700 - 10, 560, 700), JSON.stringify(r));
// the size: limited by the game monitor's work area, not the primary's
r = at({ zoom: 1.5, near: () => game });
check('zoom 1.5 on the taller second monitor: 840 x 1050 (the primary would cut it to 1000)', r.width === 840 && r.height === 1050 && inside(r, SECOND), JSON.stringify(r));
r = at({ zoom: 1.5, near: () => ({ x: 0, y: 0, width: 1920, height: 1080 }) });
check('...on the primary: 840 x 1000, inside it', r.width === 840 && r.height === 1000 && inside(r, PRIMARY), JSON.stringify(r));
// clear of the overlays, still on the game's monitor
const overlay = { x: 2700, y: 120, width: 300, height: 500 };
r = at({ near: () => game, avoid: () => [overlay] });
check('an overlay where it would open: moved clear of it, on the game\'s monitor', !overlaps(r, overlay) && inside(r, SECOND), JSON.stringify(r));
// ask() passes near through: the window it makes is where placeNotice says
consent.ask({ dir: path.join(ROOT, 'src'), title: 'x', mode: 'view', near: () => game });
const w = made[made.length - 1];
check('ask({ near }): the window opens there', w && w.o.x === 2520 && w.o.y === 167 && w.o.width === 560 && w.o.height === 700, w && JSON.stringify([w.o.x, w.o.y, w.o.width, w.o.height]));
if (w && w.handlers.closed) w.handlers.closed();         // closed: the laid-out temp copy goes
const laid = w && w.file ? path.dirname(w.file) : '';
check('...closed, its laid-out copy removed', !!laid && laid !== path.join(ROOT, 'src') && !fs.existsSync(laid), laid);

console.log(ok ? 'ALL OK' : 'SOME FAILED');
process.exit(ok ? 0 : 1);
