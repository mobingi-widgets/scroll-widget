// Letting go and Esc during a drag (user 2026-12-01: a drag went on after the mouse was let go - the release came over
// the game, run as administrator, and never reached the overlay; Esc should cancel). dock.js with dragkeys.js, the
// tracker stood in by a function that records "keys on / off" and feeds made-up reports - no Electron:
//   - the button reported up -> the drag ends where the pointer is, the spot saved (onDrop)
//   - Esc -> back where it was, nothing saved (onCancel)
//   - no word from the tracker and no movement for stillMs -> dropped where it is; a word keeps it going
//   - the width bar / the height bar: up ends, Esc puts the size back
//   - "keys on" only while dragging, "keys off" after; a report from an earlier drag never counts
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { file } = require('../lib/env');
const suite = require('../lib/check')();
const check = (what, cond, extra) => suite.check(what, cond, extra === undefined ? '' : JSON.stringify(extra));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dragkeys-'));
const realLoad = Module._load;
Module._load = function (req, ...rest) {
  if (req === 'electron') {
    return {
      app: { getPath: () => tmp },
      BrowserWindow: class {
        constructor() { this.webContents = { on: (ev, fn) => { if (ev === 'did-finish-load') setImmediate(fn); }, send: () => {} }; }
        setIgnoreMouseEvents() {} setAlwaysOnTop() {} loadFile() {} setOpacity() {} showInactive() {} isVisible() { return true; }
        moveTop() {} setBounds() {} isDestroyed() { return false; }
      },
    };
  }
  return realLoad.call(this, req, ...rest);
};
const D = require(file('dock.js'));
const K = require(file('dragkeys.js'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  try {
    const game = { x: 0, y: 0, width: 1000, height: 600 };
    const win = { b: { x: 400, y: 200, width: 300, height: 200 }, getBounds() { return { ...this.b }; }, setBounds(b) { this.b = { ...b }; },
      setIgnoreMouseEvents() {}, moveTop() {}, isDestroyed: () => false };
    let cursor = { x: 410, y: 210 };
    const sent = [];
    const keys = K.create({ send: (on) => sent.push(on ? 'keys on' : 'keys off') });
    const ev = { drop: null, cancel: 0 };
    const dk = D.create({ win, name: 'dragkeys-test', title: 't', gameRect: () => game, appMode: () => false, valign: () => 'top', dock: () => null,
      onState: () => {}, onDrop: (r) => { ev.drop = r; }, onCancel: () => { ev.cancel += 1; }, cursor: () => cursor, keys, stillMs: 300 });
    await wait(20);
    const press = () => { cursor = { x: win.b.x + 10, y: win.b.y + 10 }; ev.drop = null; dk.start(); };

    // 1) let go over the game: the tracker says the button is up -> ends where the pointer is
    press();
    check('a drag: "keys on" asked of the tracker', JSON.stringify(sent) === '["keys on"]', sent);
    keys.feed({ lb: true, esc: false });
    cursor = { x: 310, y: 250 };
    await wait(60);
    check('...button still down: still dragging, the overlay follows', dk.active() && win.b.x === 300 && win.b.y === 240, win.b);
    keys.feed({ lb: false, esc: false });
    await wait(60);
    check('...the tracker says up (the release never reached the window): ended there, the spot saved', !dk.active() && ev.drop && ev.drop.dropped && ev.drop.dropped.x === 300 && ev.drop.dropped.y === 240, ev.drop);
    check('...and "keys off"', sent[sent.length - 1] === 'keys off', sent);

    // 2) Esc: back where it was, nothing saved
    const before = { ...win.b };
    press();
    keys.feed({ lb: true, esc: false });
    cursor = { x: 700, y: 120 };
    await wait(60);
    const moved = { ...win.b };
    keys.feed({ lb: true, esc: true });
    await wait(60);
    check('Esc during a drag: back exactly where it was, no drop saved, onCancel told', !dk.active() && moved.x !== before.x && JSON.stringify(win.b) === JSON.stringify(before)
      && ev.drop === null && ev.cancel === 1, { before, moved, now: win.b });

    // 3) no word from the tracker, the pointer still: dropped after stillMs; a word keeps it going
    press();
    cursor = { x: 360, y: 230 };
    await wait(150);
    check('no word, still 150 ms (< stillMs 300): still dragging', dk.active());
    await wait(300);
    check('...still past stillMs: dropped where it is (on the 4-px grid)', !dk.active() && ev.drop && Math.abs(ev.drop.dropped.x - 350) <= 4, ev.drop);
    press();
    for (let i = 0; i < 8; i += 1) { keys.feed({ lb: true, esc: false }); await wait(60); }
    check('the tracker keeps saying "down" (the pointer still, 480 ms): the drag goes on - only no word drops it', dk.active());
    keys.feed({ lb: false, esc: false });
    await wait(60);
    check('...then up: ended', !dk.active());

    // 4) a report from an earlier drag never counts
    keys.feed({ lb: false, esc: false });          // (not watching: ignored)
    press();
    await wait(60);
    check('a new drag starts with no word (the last drag\'s "up" not kept): it goes on', dk.active() && keys.state() === null);
    dk.end();

    // 4b) a tracker that cannot read the keys (the game in front, run as administrator - Windows gives 0): it says "up"
    // all along. That must not end the drag at once: "up" and Esc count only once this drag was seen down
    press();
    for (let i = 0; i < 4; i += 1) { keys.feed({ lb: false, esc: false }); cursor = { x: cursor.x + 5, y: cursor.y }; await wait(50); }
    check('a tracker that only ever says "up" (never "down" in this drag): the drag goes on, following the pointer', dk.active() && ev.drop === null);
    keys.feed({ lb: false, esc: true });
    await wait(60);
    check('...its Esc is not believed either (nothing read at all - no cancel from it)', dk.active() && ev.cancel === 1);
    for (let i = 0; i < 8; i += 1) { keys.feed({ lb: false, esc: false }); await wait(50); }
    check('...then the pointer still past stillMs (fresh reports, but no usable word): dropped where it is', !dk.active() && ev.drop !== null);

    // 5) the width bar and the height bar
    let width = null;
    dk.widthStart({ side: 'right', zoom: 1, min: 100, max: 600, base: 300, onWidth: (w, done) => { width = [w, done]; } });
    keys.feed({ lb: true, esc: false });
    cursor = { x: cursor.x + 40, y: cursor.y };
    await wait(60);
    const wide = width[0];
    keys.feed({ lb: true, esc: true });
    await wait(60);
    check('width bar: wider while dragged, Esc -> the width it had (300), done', wide === 340 && width[0] === 300 && width[1] === true && !dk.widthActive(), { wide, width });
    dk.widthStart({ side: 'right', zoom: 1, min: 100, max: 600, base: 300, onWidth: (w, done) => { width = [w, done]; } });
    keys.feed({ lb: true, esc: false });
    cursor = { x: cursor.x + 20, y: cursor.y };
    await wait(60);
    keys.feed({ lb: false, esc: false });
    await wait(60);
    check('...let go (the tracker says up): ended, that width kept', width[0] === 320 && width[1] === true && !dk.widthActive(), width);
    let height = null;
    dk.heightStart({ up: false, zoom: 1, base: 200, min: 80, max: 500, onHeight: (h, done, mv) => { height = [h, done, mv]; } });
    keys.feed({ lb: true, esc: false });
    cursor = { x: cursor.x, y: cursor.y + 50 };
    await wait(60);
    keys.feed({ lb: true, esc: true });
    await wait(60);
    check('height bar: Esc -> the height it had, as a click (nothing to save)', height[0] === 200 && height[1] === true && height[2] === false && !dk.heightActive(), height);
    check('"keys on" / "keys off" in pairs, off at the end', sent.filter((x) => x === 'keys on').length === sent.filter((x) => x === 'keys off').length && sent[sent.length - 1] === 'keys off', sent);
    check('the guide says Esc 취소', /Esc 취소/.test(fs.readFileSync(file('dock.js'), 'utf8')));

    // 6) the game back in front after a drag (refocus): asked only if the game was in front at the start
    let front = false;
    let asked = 0;
    let canAsk = true;
    const rf = K.refocus({ front: () => front, ask: () => { asked += 1; return canAsk; } });
    rf.start();
    let settled = false;
    await rf.back().then(() => { settled = true; });
    check('refocus: the game was not in front -> nothing asked, settled at once', settled && asked === 0);
    front = true;
    rf.start();
    settled = false;
    const p = rf.back().then(() => { settled = true; });
    await wait(20);
    check('...it was -> "front" asked of the tracker, waiting for its answer', asked === 1 && !settled);
    rf.done();
    await p;
    check('...the answer settles it', settled);
    canAsk = false;
    rf.start();
    settled = false;
    await rf.back().then(() => { settled = true; });
    check('...the tracker gone (cannot ask): settled at once, no waiting', settled && asked === 2);
  } catch (e) {
    suite.fail('exception', e);
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  process.exit(suite.done() ? 0 : 1);
})();
