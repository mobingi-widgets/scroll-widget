// test/lib/page-app (how every page suite starts), without Electron - a stand-in records what reaches the native
// window. 2026-11-29: an offscreen window shown by a program's module under test (a card's showInactive()) landed on
// the user's screen as an empty "No contents under offscreen mode" window and took the focus mid-game. Now:
// - every window is made with show: false and offscreen (unless offscreen: false is asked), whatever was asked
// - show / showInactive / focus / maximize / restore / full screen / flashing / moveTop never reach the native window;
//   the program's intent is a pretend state: isVisible() answers it, 'show' / 'hide' are emitted, hide clears it
// - a window that is natively visible anyway is hidden and fails the suite ("a window reached the screen")
'use strict';
const Module = require('module');
const path = require('path');
const { EventEmitter } = require('events');

let ok = true;
let n = 0;
const check = (what, cond, extra = '') => { n += 1; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${extra ? `  (${extra})` : ''}`); if (!cond) ok = false; };

const all = [];
const native = [];                 // what reached the "native" window
class FakeWin extends EventEmitter {
  constructor(opts = {}) {
    super();
    this.opts = opts;
    this.destroyed = false;
    this.visibleNative = opts.show !== false;
    this.webContents = { isOffscreen: () => !!(opts.webPreferences && opts.webPreferences.offscreen) };
    all.push(this);
    fakeApp.emit('browser-window-created', {}, this);
  }
  isDestroyed() { return this.destroyed; }
  getTitle() { return this.opts.title || ''; }
}
for (const m of ['show', 'showInactive', 'focus', 'maximize', 'restore', 'setFullScreen', 'flashFrame', 'moveTop', 'blurWebView']) {
  FakeWin.prototype[m] = function () { native.push(m); if (m === 'show' || m === 'showInactive') this.visibleNative = true; };
}
FakeWin.prototype.hide = function () { native.push('hide'); this.visibleNative = false; };
FakeWin.prototype.isVisible = function () { return this.visibleNative; };
FakeWin.getAllWindows = () => all.filter((w) => !w.destroyed);
const exits = [];
const fakeApp = Object.assign(new EventEmitter(), { setPath() {}, exit: (c) => exits.push(c) });
const fakeElectron = { app: fakeApp, BrowserWindow: FakeWin };
const realLoad = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fakeElectron : realLoad.call(this, req, ...rest); };

const logs = [];
const realLog = console.log;
console.log = (...a) => { logs.push(a.join(' ')); };
const argv = process.argv;
process.argv = [...argv.slice(0, 2)];                          // no suite: it says so (FAIL no suite given) and exits
require(path.join(__dirname, '..', 'lib', 'page-app', 'main.js'));
console.log = realLog;
process.argv = argv;

// what a suite gets from require('electron') now: the page-app's
const { BrowserWindow } = require('electron');
check('a suite\'s BrowserWindow is the page-app\'s (named BrowserWindow)', BrowserWindow !== FakeWin && BrowserWindow.name === 'BrowserWindow');

const w = new BrowserWindow({ width: 100, height: 100 });          // show: true by default
check('made with show: false and offscreen, whatever was asked', w.opts.show === false && w.opts.webPreferences.offscreen === true, JSON.stringify(w.opts));
check('...yet it "is" shown, as asked (the program\'s logic goes on)', w.isVisible() === true);
const ev = [];
w.on('show', () => ev.push('show'));
w.on('hide', () => ev.push('hide'));
w.hide();
check('hide: not visible, \'hide\' emitted, nothing native', !w.isVisible() && ev.join() === 'hide' && !native.includes('hide'), native.join());
w.showInactive();
check('showInactive: visible, \'show\' emitted, nothing native', w.isVisible() && ev.join() === 'hide,show' && !native.includes('showInactive'));
w.hide(); w.show(); w.focus(); w.moveTop(); w.maximize(); w.restore(); w.setFullScreen(true); w.flashFrame(true);
check('show / focus / moveTop / maximize / restore / full screen / flashing: none reaches the native window', native.length === 0, native.join());
check('...and the native window was never visible', !FakeWin.prototype.isVisible.call(w));
const hidden = new BrowserWindow({ show: false, webPreferences: { offscreen: false } });
check('offscreen: false is kept (a sound check), still show: false, not "shown"', hidden.opts.webPreferences.offscreen === false && hidden.opts.show === false && !hidden.isVisible());
hidden.show();
check('...its show() does not reach it either', native.length === 0);
const dense = new BrowserWindow({ webPreferences: { offscreen: { deviceScaleFactor: 2 } } });
check('an offscreen object ({ deviceScaleFactor: 2 }) goes on as it is; still show: false', dense.opts.webPreferences.offscreen.deviceScaleFactor === 2 && dense.opts.show === false
  && new BrowserWindow({}).opts.webPreferences.offscreen === true);
dense.show();
check('...its show() does not reach it either', native.length === 0);

// a window made some other way (not through the page-app's class): set up the same when made
const other = new FakeWin({ show: false });
other.showInactive();
check('a window made around the class: its show methods are stopped too', native.length === 0 && other.isVisible() === true);

// a window natively visible anyway: hidden at once, the suite fails
const before = logs.length;
console.log = (...a) => { logs.push(a.join(' ')); };
const rogue = new FakeWin({ title: 'rogue' });                  // natively visible when made
console.log = realLog;
check('a window visible when made: hidden at once, a FAIL line', !rogue.visibleNative && native.includes('hide') && logs.slice(before).some((l) => /reached the screen \(visible when made\)/.test(l)), logs.slice(before).join(' | '));
native.length = 0;
setTimeout(() => {
  // one that turns visible later (something got past): the watch hides it and says so
  console.log = (...a) => { logs.push(a.join(' ')); };
  w.visibleNative = true;
  setTimeout(() => {
    console.log = realLog;
    check('a window that turns visible later: hidden within the watch\'s interval, a FAIL line', !w.visibleNative && logs.some((l) => /reached the screen \(shown:/.test(l)));
    console.log = (...a) => { logs.push(a.join(' ')); };
    fakeApp.exit(0);
    console.log = realLog;
    check('...and the suite\'s exit turns into a failure (SOME FAILED, 1)', exits[exits.length - 1] === 1 && logs.includes('SOME FAILED'), JSON.stringify(exits));
    console.log(`${n} checks`);
    console.log(ok ? 'ALL OK' : 'SOME FAILED');
    process.exit(ok ? 0 : 1);
  }, 300);
}, 50);
