// A developer's copy has no updates at all (user 2026-11-29: the source copy may run as the user's own overlay
// until the next release - it must never take an update, nor change the settings it shares with the installed copy).
// Without Electron (a stand-in) and without the network (a stand-in updater counts every call):
// - update-ui with dev: start / check / show / every ☰ action / afterStart / rollback reach no updater, set no timer,
//   open no window and write nothing to the settings; its ☰ line says 개발 버전입니다, greyed, nothing to press
// - the same without dev (an installed copy): as before - a check is set up, the line has its buttons and switches
// - updater.handOver refuses a program folder with .git (a folder, or a worktree's .git file) before anything runs
// - apply-update.ps1 refuses one too, before it says it started (nothing moved), in a temp folder
// - main.js: dev from the .git (not for the README demo run), the update-ok.json write skipped in a source copy
'use strict';
const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { SRC, SHARED } = require('../lib/env');

let ok = true;
let n = 0;
const check = (what, cond, extra = '') => { n += 1; console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}${extra ? `  (${extra})` : ''}`); if (!cond) ok = false; };

const windows = [];
class FakeWin {
  constructor(opts = {}) { windows.push(this); this.opts = opts; this.webContents = { on() {}, send() {}, setWindowOpenHandler() {}, setZoomFactor() {}, getZoomFactor: () => 1 }; }
  on() {} setAlwaysOnTop() {} loadFile() {} setIgnoreMouseEvents() {} isDestroyed() { return false; } isVisible() { return false; }
  showInactive() {} moveTop() {} setBounds() {} getBounds() { return { x: 0, y: 0, width: 100, height: 100 }; } close() {}
}
const fakeElectron = {
  BrowserWindow: FakeWin, ipcMain: { on() {}, removeListener() {} }, dialog: { showErrorBox() {} }, shell: { openExternal() {} },
  screen: { getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }), getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1920, height: 1040 } }) },
};
const calls = [];
const stubUpdater = new Proxy({}, { get: (_t, k) => (...a) => { calls.push(String(k)); return k === 'check' ? Promise.resolve({ available: false }) : Promise.resolve(); } });
const realLoad = Module._load;
Module._load = function (req, parent, ...rest) {
  if (req === 'electron') return fakeElectron;
  if (req === './updater' && parent && /update-ui\.js$/.test(parent.filename)) return stubUpdater;
  return realLoad.call(this, req, parent, ...rest);
};

// timers set while a call runs (start() sets a check 12 s on and a 6-hour one)
const timers = [];
const realST = global.setTimeout;
const realSI = global.setInterval;
function counting(fn) {
  global.setTimeout = (f, ms, ...a) => { timers.push(['timeout', ms]); return { unref() {} }; };
  global.setInterval = (f, ms, ...a) => { timers.push(['interval', ms]); return { unref() {} }; };
  try { return fn(); } finally { global.setTimeout = realST; global.setInterval = realSI; }
}

const ui = require(path.join(SHARED, 'update-ui.js'));
function make(dev, cfg) {
  const saves = [];
  const pages = [];
  const u = ui.create({
    dir: SHARED, repo: 'x', app: 'x', version: '1.0.0', title: '시험', userData: os.tmpdir(), dev: () => dev,
    canInstall: () => false, stageRoot: () => os.tmpdir(), previousDir: () => path.join(os.tmpdir(), 'no-such-previous'),
    installOpts: () => ({ appDir: os.tmpdir() }), cfg: () => cfg, saveCfg: (p) => { saves.push(p); Object.assign(cfg, p); },
    near: () => null, page: (m) => pages.push(m), quit: () => {}, zoom: () => 1,
  });
  return { u, saves, pages };
}

(async () => {
  // ---- a developer's copy
  const cfg = { autoCheck: true, beta: false, updatedTo: '9.9.9', updatedFrom: '1.0.0', updatedNote: 'x' };
  const before = JSON.stringify(cfg);
  const d = make(true, cfg);
  check('dev: update-ui says so', d.u.dev() === true);
  counting(() => d.u.start());
  check('dev: start() sets no check and no timer', timers.length === 0, JSON.stringify(timers));
  await d.u.check({ manual: true });
  await d.u.check();
  d.u.show();
  for (const id of ['upd-show', 'upd-check', 'upd-beta', 'upd-auto']) check(`dev: ☰ ${id} does nothing (menu closes)`, d.u.menuAct(id) === false);
  counting(() => d.u.afterStart());
  await d.u.rollback();
  await new Promise((r) => realST(r, 50));
  check('dev: no updater call at all (check, stage, handOver, markHealthy ...)', calls.length === 0, calls.join());
  check('dev: no window (update, 베타 받기)', windows.length === 0);
  check('dev: nothing written to the shared settings (베타 · 건너뛰기 · 자동 · the after-update note)', d.saves.length === 0 && JSON.stringify(cfg) === before, JSON.stringify(d.saves));
  check('dev: no toast (the installed copy\'s after-update note is left for it)', !d.pages.some((m) => m.type === 'update-toast'));
  const lines = d.u.menuItems();
  const l = lines[0] || {};
  check('dev: ☰ one line, 업데이트 · 개발 버전입니다, greyed', lines.length === 1 && l.label === '업데이트' && l.value === '개발 버전입니다' && l.disabled === true, JSON.stringify(l));
  check('dev: ...nothing to press (no id, no buttons, no switches)', !l.id && !l.actions && !l.toggle && !l.toggles);
  d.u.pageState();
  check('dev: the overlay is told of no new version (no bubble)', d.pages.filter((m) => m.type === 'update').every((m) => !m.version && !m.pill));

  // ---- an installed copy: as before
  calls.length = 0;
  timers.length = 0;
  const cfg2 = { autoCheck: true };
  const i = make(false, cfg2);
  check('installed: not dev', i.u.dev() === false);
  counting(() => i.u.start());
  check('installed: start() sets the first check (12 s) and the 6-hour one', timers.some(([k, ms]) => k === 'timeout' && ms === 12000) && timers.some(([k]) => k === 'interval'), JSON.stringify(timers));
  await i.u.check({ manual: true });
  check('installed: a check asks the updater', calls.includes('check'), calls.join());
  const il = i.u.menuItems()[0] || {};
  check('installed: the line has ↻, 자동 and 베타', il.actions && il.actions[0].id === 'upd-check' && il.toggle && il.toggle.id === 'upd-auto' && il.toggles && il.toggles[0].id === 'upd-beta', JSON.stringify(il));
  check('installed: 자동 still writes its setting', i.u.menuAct('upd-auto') === true && i.saves.some((p) => p.autoCheck === false));

  // ---- updater.handOver: a .git folder or file is refused before anything runs
  const spawned = [];
  Module._load = function (req, parent, ...rest) {
    if (req === 'child_process' && parent && /updater\.js$/.test(parent.filename)) {
      const cp = realLoad.call(this, req, parent, ...rest);
      return { ...cp, spawn: (...a) => { spawned.push(a); return cp.spawn('cmd.exe', ['/c', 'exit 0'], { windowsHide: true }); } };
    }
    return realLoad.call(this, req, parent, ...rest);
  };
  delete require.cache[path.join(SHARED, 'updater.js')];
  const updater = require(path.join(SHARED, 'updater.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mobingi-devcopy-'));
  for (const kind of ['folder', 'file']) {
    const app = path.join(tmp, `app-${kind}`);
    const staged = path.join(tmp, `staged-${kind}`);
    fs.mkdirSync(path.join(staged, 'files'), { recursive: true });
    fs.mkdirSync(app, { recursive: true });
    if (kind === 'folder') fs.mkdirSync(path.join(app, '.git')); else fs.writeFileSync(path.join(app, '.git'), 'gitdir: elsewhere\n');
    let err = null;
    try {
      await updater.handOver({ dir: staged, files: path.join(staged, 'files') }, { version: '9.9.9' },
        { appDir: app, keep: [], launch: process.execPath, okFile: path.join(tmp, 'ok.json'), logFile: path.join(tmp, 'log.txt') });
    } catch (e) { err = e; }
    check(`handOver: a .git ${kind} -> refused`, !!err && /개발 사본/.test(err.message), err && err.message);
    check(`...before anything: no script copied, nothing started (${kind})`, !fs.existsSync(path.join(staged, 'apply-update.ps1')) && spawned.length === 0);
  }

  // ---- apply-update.ps1 (a temp copy of the script, folders of its own): refused, nothing moved, no -Started
  const app = path.join(tmp, 'ps-app');
  const neu = path.join(tmp, 'ps-new');
  fs.mkdirSync(path.join(app, '.git'), { recursive: true });
  fs.writeFileSync(path.join(app, 'program.txt'), 'old');
  fs.mkdirSync(neu, { recursive: true });
  fs.writeFileSync(path.join(neu, 'program.txt'), 'new');
  const script = path.join(tmp, 'apply-update.ps1');
  fs.copyFileSync(path.join(SHARED, 'apply-update.ps1'), script);
  const started = path.join(tmp, 'started');
  const r = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script,
    '-WaitPid', '999999', '-AppDir', app, '-NewDir', neu, '-BackupDir', path.join(tmp, 'ps-backup'), '-Launch', path.join(tmp, 'none.exe'),
    '-LaunchCwd', tmp, '-OkFile', path.join(tmp, 'ps-ok.json'), '-Version', '9.9.9', '-Log', path.join(tmp, 'ps.log'), '-Started', started],
  { windowsHide: true, encoding: 'utf8', timeout: 60000 });
  check('apply-update.ps1: a .git program folder -> exit 6', r.status === 6, `exit ${r.status} ${(r.stderr || '').slice(0, 200)}`);
  check('...nothing moved, no -Started, no backup', fs.readFileSync(path.join(app, 'program.txt'), 'utf8') === 'old' && fs.existsSync(path.join(neu, 'program.txt'))
    && !fs.existsSync(started) && !fs.existsSync(path.join(tmp, 'ps-backup')));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }

  // ---- main.js: dev from the .git, not for the README pictures; update-ok.json left alone in a source copy
  const main = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
  check('main.js: DEV = a .git in the program folder (and not the README demo run)', /const DEV = fs\.existsSync\(path\.join\(ROOT, '\.git'\)\) && !process\.env\.(MOBINGI_WIDGET_DEMO|MANGHO_DEMO);/.test(main));
  check('main.js: update-ui gets it (dev: () => DEV)', /dev: \(\) => DEV/.test(main));
  const marks = main.match(/[^\n]*updater\.markHealthy\([^\n]*/g) || [];
  check('main.js: every update-ok.json write is skipped in a source copy', marks.length >= 2 && marks.every((x) => /!DEV/.test(x)), marks.join(' | '));

  console.log(`${n} checks`);
  console.log(ok ? 'ALL OK' : 'SOME FAILED');
  process.exit(ok ? 0 : 1);
})().catch((e) => { console.log(`FAIL threw: ${e && e.stack}`); console.log('SOME FAILED'); process.exit(1); });
