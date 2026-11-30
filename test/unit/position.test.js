// The position (user 2026-12-01, dock.js): docked on one edge (top / bottom / left / right + a margin) or free, each
// axis shrinking toward what it hangs on; an old setting (align + dx + fy | fyb) turned into the same rectangle.
// dock.js itself without Electron (stand-ins for BrowserWindow / app); the drag through its own timer with a test
// cursor. Points in DIP.
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { file } = require('../lib/env');
const suite = require('../lib/check')();
const check = (what, cond, extra) => suite.check(what, cond, extra === undefined ? '' : JSON.stringify(extra));

const sent = [];
const realLoad = Module._load;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'position-'));
Module._load = function (req, ...rest) {
  if (req === 'electron') {
    return {
      app: { getPath: () => tmp },
      BrowserWindow: class {
        constructor() { this.webContents = { on: (ev, fn) => { if (ev === 'did-finish-load') setImmediate(fn); }, send: (ch, m) => sent.push(m) }; }
        setIgnoreMouseEvents() {} setAlwaysOnTop() {} loadFile() {} setOpacity() {} showInactive() {} isVisible() { return true; }
        moveTop() {} setBounds() {} isDestroyed() { return false; }
      },
    };
  }
  return realLoad.call(this, req, ...rest);
};
const D = require(file('dock.js'));
const { GAP } = D;
const same = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

// ---- old settings -> the same rectangle (the installed copies' settings after the update)
const games = [{ x: 0, y: 0, width: 1600, height: 900 }, { x: 213, y: 47, width: 1301, height: 1017 }, { x: -1900, y: 100, width: 1280, height: 720 }];
const olds = [];
for (const align of ['left', 'right']) {
  for (const dx of [8, 88, 240]) {
    for (const [valign, fy, fyb] of [['top', 0.24, 0.9], ['top', 0.37, 0.9], ['bottom', 0.1, 0.83], ['bottom', 0.3, 1]]) {
      for (const width of [278, 300]) olds.push({ align, dx, valign, fy, fyb, width, maxH: 420 });
    }
  }
}
let bad = [];
for (const g of games) {
  for (const zoom of [1, 1.25, 1.5]) {
    for (const o of olds) {
      const n = { ...o, ...D.migrate(o, g, zoom) };
      const a = D.areaRect(g, o, zoom);
      const b = D.areaRect(g, n, zoom);
      if (!same(a, b)) bad.push({ g, zoom, o, n, a, b });
    }
  }
}
check(`old settings -> the same window rectangle (${games.length * 3 * olds.length} cases: both sides, dx 8 / 88 / 240, top / bottom, 3 game windows, zoom 1 - 1.5)`, bad.length === 0, bad[0]);
const g0 = games[0];
const mig = (o) => D.migrate({ width: 300, maxH: 420, valign: 'top', fy: 0.37, fyb: 0.9, ...o }, g0, 1.25);
check('old dx 8 (on the edge line) -> docked on that side, margin 8', mig({ align: 'right', dx: 8 }).dock === 'right' && mig({ align: 'left', dx: 8 }).m === 8);
check('old dx 88 (the scanner\'s default spot) -> free, its middle where it was', mig({ align: 'right', dx: 88 }).dock === null
  && Math.abs(mig({ align: 'right', dx: 88 }).cx - (1600 - 88 - 375 / 2) / 1600) < 0.001, mig({ align: 'right', dx: 88 }));
check('old top on the top edge line (fy = 8 px) -> docked top', mig({ align: 'right', dx: 88, fy: GAP / 900 }).dock === 'top');
check('old bottom on the bottom edge line -> docked bottom', mig({ align: 'left', dx: 120, valign: 'bottom', fyb: 1 - GAP / 900 }).dock === 'bottom');
check('old on the side line and the top line (a corner) -> the side (it shrinks to that side, as before)', mig({ align: 'left', dx: 8, fy: GAP / 900 }).dock === 'left');

// ---- placing: each axis on what it hangs on
const g = { x: 100, y: 50, width: 1000, height: 600 };
const base = { width: 300, maxH: 200, valign: 'top', fy: 0.3, fyb: 0.9, cx: 0.63 };
const at = (a, z = 1) => D.areaRect(g, { ...base, ...a }, z);
check('docked top, margin 24: its top 24 below the game window\'s, its middle at cx', at({ dock: 'top', m: 24 }).y === g.y + 24 && at({ dock: 'top', m: 24 }).x === Math.round(g.x + 630 - 150), at({ dock: 'top', m: 24 }));
const bt = at({ dock: 'bottom', m: 30 });
check('docked bottom, margin 30: its bottom 30 above the game window\'s', bt.y + bt.h === g.y + g.height - 30, bt);
check('docked left / right, margin 24: that edge 24 in', at({ dock: 'left', m: 24 }).x === g.x + 24 && at({ dock: 'right', m: 24 }).x + 300 === g.x + g.width - 24);
check('free: across by cx, up-down by fy as before', at({ dock: null }).x === Math.round(g.x + 630 - 150) && at({ dock: null }).y === g.y + 180);
check('a middle near the edge: kept inside the game window', at({ dock: 'top', m: 8, cx: 0.99 }).x === g.x + g.width - 300);
// shrinking (잠금 때 작게: a smaller zoom): toward the middle unless docked left / right
const mid = (r) => r.x + r.w / 2;
const sh = (a) => [at(a, 1.2), at(a, 0.84)];
let [big, small] = sh({ dock: 'top', m: 24 });
check('docked top: shrinks toward its middle (the same middle, ±1)', Math.abs(mid(big) - mid(small)) <= 1 && small.y === big.y, [big, small]);
[big, small] = sh({ dock: null });
check('free: shrinks toward its middle', Math.abs(mid(big) - mid(small)) <= 1, [big, small]);
[big, small] = sh({ dock: 'bottom', m: 24 });
check('docked bottom: toward its middle, its bottom kept', Math.abs(mid(big) - mid(small)) <= 1 && big.y + big.h === small.y + small.h, [big, small]);
[big, small] = sh({ dock: 'left', m: 24 });
check('docked left: toward the left edge (as before)', big.x === small.x, [big, small]);
[big, small] = sh({ dock: 'right', m: 24 });
check('docked right: toward the right edge (as before)', big.x + big.w === small.x + small.w, [big, small]);
check('hpos: left / right docked -> that side; top / bottom / free -> center; an old setting -> its align side',
  D.hpos({ dock: 'left' }) === 'left' && D.hpos({ dock: 'top' }) === 'center' && D.hpos({ dock: null }) === 'center' && D.hpos({ align: 'right' }) === 'right');

// ---- the drag
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  try {
    const game = { x: 0, y: 0, width: 1000, height: 600 };
    const W = 300;
    const H = 200;
    const win = { b: { x: 400, y: 200, width: W, height: H }, getBounds() { return { ...this.b }; }, setBounds(b) { this.b = { ...b }; },
      setIgnoreMouseEvents() {}, moveTop() {}, isDestroyed: () => false };
    let cursor = { x: 410, y: 210 };                 // pressed 10, 10 inside the window's top-left
    const cfg = { dock: null, valign: 'top' };
    let dropped = null;
    const dk = D.create({ win, name: 'position-test', title: 't', gameRect: () => game, appMode: () => false,
      valign: () => cfg.valign, dock: () => cfg.dock, onState: () => {}, onDrop: (r) => { dropped = r; Object.assign(cfg, r); }, cursor: () => cursor });
    await wait(30);                                  // the guide 'loads'
    const to = async (x, y) => { cursor = { x: x + 10, y: y + 10 }; await wait(45); return { ...win.b, model: sent[sent.length - 1] }; };
    const drag = async (moves) => { cursor = { x: win.b.x + 10, y: win.b.y + 10 }; dk.start(); let r; for (const [x, y] of moves) r = await to(x, y); dk.end(); return r; };

    // free -> within reach of the top edge line: docked top, margin 8; pulled down: the margin follows
    let r = await drag([[400, 120], [404, 20]]);
    check('free, brought near the top edge line -> docked top on the line (margin 8)', dropped.dock === 'top' && dropped.m === GAP && win.b.y === GAP, [dropped, win.b]);
    r = await drag([[404, 30], [404, 64]]);
    check('docked top, pulled down -> still top, margin 64 (no snapping off)', dropped.dock === 'top' && dropped.m === 64 && win.b.y === 64, dropped);
    check('...the guide: "위에 붙음 · 여백 64px · 가로 …% (가운데)", the top line lit, a ruler 0 -> 64, the middle line across',
      /^위에 붙음 · 여백 64px · 가로 \d+% \(가운데\) · Esc 취소$/.test(r.model.label.text) && r.model.lines[2].on && r.model.ruler && r.model.ruler.y1 === 0 && r.model.ruler.y2 === 64
      && r.model.mid && r.model.mid.v === false && r.model.mid.at === 300, r.model);
    // along the edge: x moves, the margin stays
    await drag([[404, 64], [600, 64]]);
    check('docked top, dragged along: moved across, margin kept', dropped.dock === 'top' && dropped.m === 64 && win.b.x === 600, [dropped, win.b]);
    // past the middle (its middle below 300): docked bottom, the margin from the bottom
    r = await drag([[600, 64], [600, 180], [600, 236]]);
    check('pulled past the middle line -> docked bottom, the margin measured from the bottom (600 - 436 = 164)', dropped.dock === 'bottom' && dropped.m === 164 && dropped.valign === 'bottom', dropped);
    check('...no jump: the window where the pointer put it', win.b.y === 236, win.b);
    // pushed past the end of its edge by more than SNAP: the edge beside it
    await drag([[600, 236], [700, 236], [760, 236]]);
    check('docked bottom, pushed past the right end by 60 -> docked right, margin 8', dropped.dock === 'right' && dropped.m === GAP && win.b.x === 1000 - GAP - W, [dropped, win.b]);
    await drag([[692, 236], [600, 236]]);
    check('docked right, pulled in -> margin follows (100)', dropped.dock === 'right' && dropped.m === 100, dropped);
    await drag([[600, 236], [300, 236]]);
    check('...its middle past the vertical middle -> docked left (margin 300)', dropped.dock === 'left' && dropped.m === 300 && dropped.align === 'left', dropped);
    await drag([[300, 236], [300, 120], [300, -60]]);
    check('docked left, pushed past the top end -> docked top, margin 8', dropped.dock === 'top' && dropped.m === GAP, dropped);
    // a free overlay in the middle stays free
    cfg.dock = null;
    win.b = { x: 400, y: 200, width: W, height: H };
    await drag([[400, 200], [360, 180]]);
    check('free, moved in the middle -> still free (no edge near), cx = its middle', dropped.dock === null && dropped.m === null && Math.abs(dropped.cx - 0.51) < 0.001, dropped);
    // one about as tall as the game window does not flip
    cfg.dock = 'top';
    win.b = { x: 400, y: GAP, width: W, height: 590 };
    await drag([[400, GAP], [400, 8]]);
    check('a window about as tall as the game window: stays docked top', dropped.dock === 'top', dropped);
    // an old program (no dock() option): drags as free, the result carries align + dx + fy for it
    const old = D.create({ win, name: 'position-old', title: 't', gameRect: () => game, appMode: () => false,
      valign: () => 'top', onState: () => {}, onDrop: (x) => { dropped = x; }, cursor: () => cursor });
    win.b = { x: 400, y: 200, width: W, height: H };
    cursor = { x: 410, y: 210 };
    old.start(); await to(380, 220); old.end();
    check('without dock(): free, and align + dx + fy describe the same spot', dropped.dock === null && dropped.align === 'right' && dropped.dx === 1000 - 380 - W && Math.abs(dropped.fy - 220 / 600) < 1e-9, dropped);
  } catch (e) {
    suite.fail('exception', e);
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  process.exit(suite.done() ? 0 : 1);
})();
