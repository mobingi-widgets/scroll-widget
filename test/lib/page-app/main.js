// test/lib/page-app - how test/run.js starts a page suite: `electron test/lib/page-app <suite.page.js>`.
// First a settings folder of its own for the run: Electron's default profile keeps a zoom level per local page
// (a page zoomed once in any plain `electron <file>` run stays zoomed in the next), which moves every coordinate
// a test reads or clicks - and nothing a test does is kept. app.setPath must run in the main script, before
// 'ready' (a NODE_OPTIONS preload is too early to reach the app). Then the suite itself.
'use strict';
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

// (a profile cannot be removed while this Electron still holds it, so each run also clears the ones earlier runs
// left - this file's and the page suites' own temp folders, by name, once they are 10 minutes old)
const OURS = ['mobingi-test-profile-', 'mobingi-windows-', 'notice-page-'];
for (const n of fs.readdirSync(os.tmpdir())) {
  if (!OURS.some((p) => n.startsWith(p))) continue;
  const p = path.join(os.tmpdir(), n);
  try { if (Date.now() - fs.statSync(p).mtimeMs > 10 * 60000) fs.rmSync(p, { recursive: true, force: true }); } catch { /* in use: next time */ }
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobingi-test-profile-'));
app.setPath('userData', dir);
process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* still in use: the temp folder keeps it */ } });

// No window on the user's screen (2026-11-28: they use this PC while tests run). Every window a suite makes - and
// those the program's own modules make under test (dock.js's guide, ctxmenu, toast-ui, consent, the cards) - is
// offscreen: require('electron') hands out a BrowserWindow that renders offscreen unless asked `webPreferences.
// offscreen: false` (a sound check needs a page Chromium counts as hidden).
// An offscreen window is still a native window: shown, it lands on the screen as an empty "No contents under
// offscreen mode" window that takes the focus (2026-11-29 - in the middle of the user's party dungeon: a card's
// showInactive() under test). So no window of a suite is ever shown: every one is made with show: false, and show /
// showInactive / focus (and maximize, restore, full screen, flashing, moveTop) never reach the native window. What
// the program asked for is kept as a pretend state, so its own logic goes on as it would: show / showInactive / hide
// set it (and emit 'show' / 'hide'), isVisible() answers it. The native window's own visibility is watched apart from
// that (Electron's isVisible): any window that really shows fails the suite.
const Module = require('module');
const electron = require('electron');
const nativeVisible = (w) => { try { return !w.isDestroyed() && electron.BrowserWindow.prototype.isVisible.call(w); } catch { return false; } };
const NEVER = ['focus', 'maximize', 'restore', 'setFullScreen', 'flashFrame', 'moveTop', 'blurWebView'];
function pretend(win, shown) {
  if (win.__pretend) return;
  win.__pretend = true;
  const set = (on) => {
    if (win.isDestroyed()) return;
    const was = shown;
    shown = on;
    if (on && !was) win.emit('show');
    if (!on && was) win.emit('hide');
  };
  win.show = () => set(true);
  win.showInactive = () => set(true);
  win.hide = () => set(false);
  win.isVisible = () => shown && !win.isDestroyed();
  for (const m of NEVER) win[m] = () => {};
}
// (named BrowserWindow: Electron's getAllWindows / fromWebContents keep only windows whose class has that name)
const OffscreenWindow = { BrowserWindow: class extends electron.BrowserWindow {
  constructor(opts = {}) {
    const wp = opts.webPreferences || {};
    // (an offscreen object - { deviceScaleFactor } from src/shared/offscreen.js - goes on as it is: still offscreen)
    super({ ...opts, show: false, webPreferences: { ...wp, offscreen: wp.offscreen === false ? false : (wp.offscreen && typeof wp.offscreen === 'object' ? wp.offscreen : true) } });
    pretend(this, opts.show !== false);          // (made with show: true, the default: it "is" shown)
  }
} }.BrowserWindow;
const offscreenElectron = new Proxy(electron, { get: (t, k) => (k === 'BrowserWindow' ? OffscreenWindow : Reflect.get(t, k)) });
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'electron' ? offscreenElectron : load.call(this, request, ...rest); };
const reached = [];
const say = (how) => { reached.push(how); console.log(`FAIL a window reached the screen (${how}): suites never show a window`); };
// a window made some other way (not through the class above): the same, from the moment it is made
// (it comes from inside the constructor: a window of the class above is set up there, after it)
app.on('browser-window-created', (_e, win) => {
  if (nativeVisible(win)) { say('visible when made'); try { electron.BrowserWindow.prototype.hide.call(win); } catch { /* gone */ } }
  if (!(win instanceof OffscreenWindow)) pretend(win, false);
});
// and the native windows themselves, all the time: one that shows anyway is hidden at once and fails the suite
setInterval(() => {
  for (const w of electron.BrowserWindow.getAllWindows()) {
    if (!nativeVisible(w)) continue;
    say(`shown: ${w.getTitle() || 'a window'}`);
    try { electron.BrowserWindow.prototype.hide.call(w); } catch { /* gone */ }
  }
}, 100).unref();
const exit = app.exit.bind(app);
app.exit = (code) => {
  if (reached.length) console.log('SOME FAILED');        // the last line is what test/run.js reads
  exit(reached.length ? 1 : code);
};

// A suite that cannot load (a syntax error) or throws outside its own try must not reach Electron's handler: that
// puts a "JavaScript error in the main process" dialog on the user's screen and waits there until run.js gives up
// (2026-11-28: a broken windows.page.js did, ~5 min). Said in the output instead, and the suite fails at once.
const fatal = (what, e) => {
  console.log(`FAIL ${what}: ${(e && e.stack) || e}`);
  console.log('SOME FAILED');
  exit(1);
};
process.on('uncaughtException', (e) => fatal('uncaught exception', e));
process.on('unhandledRejection', (e) => fatal('unhandled rejection', e));
const suite = process.argv.find((a) => a.endsWith('.page.js'));
if (!suite) { console.log('FAIL no suite given'); app.exit(1); } else {
  try { require(path.resolve(suite)); } catch (e) { fatal(`the suite did not load (${path.basename(suite)})`, e); }
}
