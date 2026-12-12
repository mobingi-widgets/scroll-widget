// 주간 납품 오버레이 - Electron shell. All game reads happen in feed.py (free
// reads only); this process owns the overlay window and pipes JSON both ways.
//
// Overlay rules:
// - Sits on the game window (left edge by default) and follows it when the game window moves.
// - Always on top by default; the ☰ menu (or the tray icon) changes that.
// - Click-through: clicks go to the game except on buttons and badges
//   (the page reports hovering them), and the window never takes keyboard focus
//   except while a name is typed.
// - Everything that is not a number or a name lives in the ☰ menu: sync status,
//   refresh, move, align, show mode, opacity, quit. When something is wrong the ☰
//   turns into a red ⚠ (problems()).
// The README demo puts nothing on the user's screen: every window offscreen, never shown, no tray icon
// (src/shared/offscreen.js, user 2026-11-29) - before anything here or in src/shared takes BrowserWindow
if (process.env.MOBINGI_WIDGET_DEMO) require('./shared/offscreen').install();
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
// the program's folders: src/ (this file and the program's own pages), src/shared/ (the copies every overlay
// shares), assets/ (icons, sounds), the program root above them (package.json, docs/, node_modules)
const ROOT = path.join(__dirname, '..');
const { pathToFileURL } = require('url');
// the Python the feed runs with (user 2026-12-01: "스탠드얼론 파이썬을 ... 임베드 형식으로 구동하는게 제일 어디서나 실행하기
// 안전"): MOBINGI_PYTHON; else the bundled one - runtime/python, python.org's embeddable 3.12.10 the release builds ship
// (scripts/build_dist.py python_runtime: its sha256 pinned, its ._pth puts src/ on the path); else python on PATH (a
// source checkout)
const BUNDLED_PY = path.join(ROOT, 'runtime', 'python', 'python.exe');
const PYTHON = process.env.MOBINGI_PYTHON || (fs.existsSync(BUNDLED_PY) ? BUNDLED_PY : 'python');
// run as a 모빙기 애드온 add-on (its runtime names the app mobingi-addon:<id>): the user's files - records (data/) and
// the glyphs (icons/) - in its own data (the host's addon-data/scroll-widget): each version is a fresh folder there,
// so the ones beside the program would be left behind by an update
const AS_ADDON = /^mobingi-addon:/.test(app.getName());
// The records (user 2026-12-01: "앱 데이터 삭제 시 runs 도 지워지도록 ... 에이전트가 이 앱에 질의 시 runs 경로를 알려주면"):
// in the app's own data - <userData>/data (an add-on: the host's addon-data/scroll-widget/data; installed: %APPDATA%\
// mobingi-scroll-widget\data) - passed to the feed as MOBINGI_WIDGET_DATA; the developer's copy keeps the workspace's
// runs/ (it shares the installed copy's settings; its records are the workspace's). MOBINGI_WIDGET_DATA set: that.
function widgetData() {
  if (process.env.MOBINGI_WIDGET_DATA) return process.env.MOBINGI_WIDGET_DATA;
  // an add-on - also linked from this working tree by a 개발 모드 host (user 2026-12-01): that host's add-on data, never
  // the workspace's runs/ (and never registered: a developer's copy does not write the registry)
  if (AS_ADDON) return addonHome('data');
  if (DEV) {
    const ws = path.join(ROOT, '..');
    return fs.existsSync(path.join(ws, 'tools', 'mmlib.py')) && fs.existsSync(path.join(ws, 'runs')) ? path.join(ws, 'runs') : path.join(ROOT, 'data');
  }
  return addonHome('data');
}
// where 1.13 and before kept them (an installed copy only, once - feed.py adopt): the folder its data-dir.txt (in its
// settings folder) pointed at, else the program's data/
const adoptFrom = () => (DEV || DEMO || AS_ADDON || process.env.MOBINGI_WIDGET_DATA ? {}
  : { MOBINGI_WIDGET_OLD: JSON.stringify({ sources: [path.join(ROOT, 'data')], pointer: path.join(app.getPath('userData'), 'data-dir.txt') }) });
// The registry an agent asks (python tools/widget.py where): %LOCALAPPDATA%\mobingi\scroll-widget.json - LOCALAPPDATA,
// which the host does not move (it moves APPDATA) - {v, current, apps: {addon | standalone: {data_dir, version, host,
// pid, at}}}, current = the one started last. Not from the developer's copy or a demo.
function registerData() {
  if (DEV || DEMO) return;
  const file = process.env.MOBINGI_WIDGET_WHERE || path.join(process.env.LOCALAPPDATA || app.getPath('home'), 'mobingi', 'scroll-widget.json');
  const kind = AS_ADDON ? 'addon' : 'standalone';
  let j = null;
  try { j = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first */ }
  if (!j || j.v !== 1 || typeof j.apps !== 'object' || !j.apps) j = { v: 1, current: kind, apps: {} };
  j.current = kind;
  j.apps[kind] = { data_dir: widgetData(), version: VERSION, host: AS_ADDON ? 'mobingi-addon' : null, pid: process.pid, at: new Date().toISOString() };
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(j, null, 1));
    fs.renameSync(`${file}.tmp`, file);
  } catch (e) { logLine('warn', '데이터', '데이터 위치를 등록하지 못함', e.message); }
}
const addonHome = (sub) => { const d = path.join(app.getPath('userData'), sub); try { fs.mkdirSync(d, { recursive: true }); } catch { /* read-only: none */ } return d; };
const ASSETS = path.join(ROOT, 'assets');
const dockLib = require('./shared/dock');
// the 2 s raise, only where the order is wrong (user 2026-12-01: the flicker - shared/zorder.js; feed.py "zorder")
const zorder = require('./shared/zorder').create({
  ask: (id, hwnds) => { if (!feed || !feed.stdin || !feed.stdin.writable) return false; toFeed({ cmd: 'zorder', id, hwnds }); return true; },
});
const ctxLib = require('./shared/ctxmenu');
const updater = require('./shared/updater');
const consent = require('./shared/consent');
const agentLib = require('./agent-ui');
const applogLib = require('./shared/applog');
const applogUiLib = require('./shared/applog-ui');
const placeLib = require('./shared/place');
const toastLib = require('./shared/toast-ui');
const hitpoll = require('./shared/hitpoll');
const lockLib = require('./shared/lock');
const trayState = require('./shared/tray-state');
const nogameLib = require('./shared/nogame');
const autostartLib = require('./shared/autostart');
const orderLib = require('./order-ui');     // 게임 내 지시 (opt-in, user 2026-11-29)

// The notice (이용 안내, notice.html - its <meta name="notice-version"> is the version): nothing
// starts - no game reads, no window tracking, no update check - until it is agreed to.
const NOTICE_TITLE = '주간 납품 위젯 — 이용 안내';
let starting = true;                   // the notice may be the only window for a while: do not quit then

// ------------------------------------------------------------------- updates
// From the GitHub releases of mobingi-widgets/scroll-widget: update-ui.js (the window, the
// steps, after Scouter Lite's flow) on updater.js (signed, strictly newer only). Never installs
// or restarts by itself (user, 2026-11-27: they are in the game). Installing swaps the program
// files; node_modules, data/ and icons/ stay. A git checkout (the developer's copy) only reports.
const VERSION = require('../package.json').version;
const stageRoot = () => path.join(path.dirname(ROOT), '.scroll-widget-update');
let uui = null;
// A developer's copy (a git checkout or worktree - a .git here): no updates at all, nothing written to the settings
// it shares with the installed copy (user 2026-11-29: the source copy may run as the user's overlay until the next
// release; update-ui.js). The README pictures (MOBINGI_WIDGET_DEMO, a settings folder of their own) show the
// installed copy's ☰.
const DEV = fs.existsSync(path.join(ROOT, '.git')) && !process.env.MOBINGI_WIDGET_DEMO;
function makeUpdateUi() {
  return require('./shared/update-ui').create({
    dir: ASSETS, repo: 'scroll-widget', app: 'scroll-widget', version: VERSION, title: '주간 납품 위젯',
    userData: app.getPath('userData'), dev: () => DEV,
    canInstall: () => !fs.existsSync(path.join(ROOT, '.git')),
    stageRoot,
    previousDir: () => path.join(stageRoot(), 'previous'),
    installOpts: () => ({
      appDir: ROOT, keep: ['node_modules', 'data', 'icons', '.git', '.gitignore', '.gitattributes'],
      // hidden for want of a game: the restart stays hidden too (a quiet start) - no window popping up at night
      launch: path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe'), launchArgs: autoHidden() ? `. ${autostartLib.FLAG}` : '.', launchCwd: ROOT,
    }),
    cfg: () => cfg, saveCfg, near: () => gameAnchor(),
    // short messages go to the toast window (if toasts are off: dropped, as before); the rest to the page
    page: (m) => { if (m.type !== 'update-toast' || !notify(updateToast(m))) toPage(m); },
    quit: () => app.quit(),
    zoom: () => baseZoom,                  // the update window reads at the overlay's text size
  });
}

// an update toast in plain words: a failed check's error text goes to 앱 로그 (🪶), warnings are logged as they are
function updateToast(m) {
  const failed = /^업데이트 확인 실패: ([\s\S]*)$/.exec(m.text || '');
  if (failed) {
    const e = logLine('warn', '업데이트', '업데이트를 확인하지 못했습니다', failed[1]);
    return { text: '업데이트를 확인하지 못했습니다', level: m.level, sec: m.sec, by: '업데이트', log: e ? e.id : null };
  }
  if (m.level === 'warn') logLine('warn', '업데이트', m.text);
  return { text: m.text, level: m.level, sec: m.sec, by: '업데이트' };
}

// ☰ → AI 에이전트 연결 (agent-ui.js, user 2026-11-29): what an agent can do through src/widget.py, and the text to
// paste into one - with this copy's own path and the Python the feed runs with. Made on first use.
let agentUi = null;
function agentCard() {
  if (!agentUi) {
    agentUi = agentLib.create({ root: ROOT, python: process.env.MOBINGI_PYTHON || (PYTHON !== 'python' ? PYTHON : undefined), title: '주간 납품 위젯',
      zoom: () => baseZoom, near: () => gameAnchor() });
  }
  agentUi.open();
}


let win = null;
let tray = null;
let feed = null;
let quitting = false;
let lastErr = '';
let game = { found: false };     // latest gamewin report from feed.py
// the left button and Esc during a drag (user 2026-12-01: a release over the game never reached the overlay) -
// feed.py reads them while asked ({"cmd": "keys", "on": ...})
const dragKeys = require('./shared/dragkeys').create({ send: (on) => toFeed({ cmd: 'keys', on }) });
// the game back in front after a drag (the catcher took the focus) - feed.py {"cmd": "front"}
const refocus = require('./shared/dragkeys').refocus({
  front: () => game && game.front === 'game',
  ask: () => { if (!feed || !feed.stdin.writable) return false; toFeed({ cmd: 'front' }); return true; },
});
let height = 300;
let interactive = false;         // the window is taking clicks right now (hitpoll.js decides)
let hits = null;                 // hitpoll.js
let lock = null;                 // lock.js (잠금)
let typing = false;              // a name is being typed: keep focus and clicks
let charSwitched = false;        // a character switch was seen; toast it with the next snapshot
// Window-app mode (user, 2026-11-27): with no game window there is nothing to lay the
// overlay on, so it becomes an ordinary window - opaque, in the taskbar, focusable,
// not on top, dragged by its top row - and goes back to being an overlay as soon as
// the game window is found again.
let appMode = false;
const APP_AFTER_MS = 3000;       // the game window must be gone this long (loading screens blink; nogame.js)
let noGame = null;                // nogame.js: what to do while the game window cannot be found (auto-hide)
let autostart = null;             // autostart.js: 부팅 시 자동 실행
let orderUi = null;               // order-ui.js: 게임 내 지시 - the ☰ switch, the row menu, the cards
// what the ☰ menu reports about syncing
const sync = { status: 'loading', message: '', t: 0, char: null, week: null, recordAt: null, recordBy: null, feedDead: false };

// show: 'always' = always on top over the game's spot (default, user's choice 2026-11-26),
//       'game' = only while the game is in front, 'hidden'.
// align: which game-window edge it hugs. 'left' by default (user 2026-11-27: the right side
// carries menus and other important UI); below the party icon, above the chat box.
// dx is the gap from that edge, fy the top as a fraction of the game height.
const POS = { left: { dx: 8, fy: 0.24 }, right: { dx: 6, fy: 0.29 } };
// toast: notices in their own window over the game (user, 2026-11-27: not inside the
// overlay, which has no room). pos = top | center | bottom of the game window;
// min = the least important level shown (info < warn < action); on = off switch.
// width = the whole window: since 1.4.1 that includes the width bar's own 8px strip beside the
// content (style.css), so the default and every saved width got 8 more - the content keeps its width
const WIDTH_STRIP = 8;
// v5 (1.5.0): the window is the area the user set (dock.areaRect) - align + dx + width + fy +
// maxH as before describe it with the content at its top (valign 'top'), the same picture as
// the content-sized window had; fyb = its bottom edge once the content sits at the bottom
// v6 (the position, user 2026-12-01 - dock.js): dock (top | bottom | left | right | null = free) + m + cx; an older
// setting is turned into it once the game window is found (place() -> dock.migrate: the same rectangle)
const DEFAULTS = { width: 270 + WIDTH_STRIP, align: 'left', ...POS.left, valign: 'top', fyb: 0.9, show: 'always', opacity: 1, expanded: false, v: 6, scale: 100, text: 100, lockShrink: false,
  // (user 2026-11-28) 게임 창을 찾지 못할 때 [숨김 | 창] (nogame.js) · 부팅 시 자동 실행 (autostart.js)
  noGame: 'hide', autostart: false,
  toast: { on: true, pos: 'top', min: 'info' } };
// 배율 % and 글자 % (user 2026-11-27, 1.6.0 - people play at different in-game UI scales):
// - 배율 (cfg.scale) times the zoom that follows the game window's size; every window of this
//   program takes it (overlay, tooltip, menu, toasts, update window, notice)
// - 글자 (cfg.text) only the reading text of the overlay and the tooltip (--text in style.css and
//   tip.html): icons, bars, padding and the width stay; lines grow, so the area shows fewer
// Until 1.5.x one setting, 글자 작게/중간/크게 = 배율 85/100/120 % - it becomes 배율 90/100/120 (loadCfg).
const SCALE = { min: 70, max: 150, step: 10 };
const TEXT = { min: 80, max: 150, step: 10 };
const FONT_TO_SCALE = { small: 90, mid: 100, large: 120 };
// -> v on the range's steps, within it; nothing usable (missing, empty, not a number) = def
const stepped = (v, r, def) => {
  const n = v == null || v === '' ? NaN : Math.round(Number(v) / r.step) * r.step;
  return Number.isFinite(n) ? Math.max(r.min, Math.min(r.max, n)) : def;
};
const WIDTH_MAX_OF_GAME = 0.4;   // the width bar stops at 40% of the game window
const REF_GAME_HEIGHT = 680;     // DIP height the CSS sizes were set for; larger game windows zoom up
const STALE_SEC = 90;            // no snapshot for this long = syncing has stalled
let baseZoom = 1;   // the zoom at the user's own 배율 (toasts, the update window, the notice - not shrunk)
let zoom = 1;
const CFG_PATH = () => path.join(app.getPath('userData'), 'overlay.json');

let cfgOlder = false;              // the settings file is from an older version (loadCfg)
function loadCfg() {
  let saved = {};
  try { saved = JSON.parse(fs.readFileSync(CFG_PATH(), 'utf8')); } catch { /* first run */ }
  if (!saved.v) delete saved.show;     // v1 defaulted to 'game'; take the new default once
  if (!saved.v || saved.v < 3) { delete saved.dx; delete saved.fy; delete saved.align; }   // v3 moved it to the left
  const c = { ...DEFAULTS, ...saved, toast: { ...DEFAULTS.toast, ...(saved.toast || {}) }, v: DEFAULTS.v };
  if (saved.scale == null && saved.font) c.scale = FONT_TO_SCALE[saved.font] || 100;    // 1.5.x 글자 -> 배율
  c.scale = stepped(c.scale, SCALE, 100);
  c.text = stepped(c.text, TEXT, 100);
  c.lockShrink = c.lockShrink === true;              // 잠금 때 작게: off unless turned on
  if (c.noGame !== 'window') c.noGame = 'hide';      // NO_GAME (a new install and 1.8.0 settings: 숨김)
  c.autostart = c.autostart === true;
  delete c.font;
  // 1.4.0 and before (v3): no strip for the width bar yet
  if ((saved.v || 0) < 4 && typeof saved.width === 'number') c.width = saved.width + WIDTH_STRIP;
  // 1.4.x and before (v4): no area yet - the same fields are the area, content at its top
  if ((saved.v || 0) < 5) c.valign = 'top';
  cfgOlder = Object.keys(saved).length > 0 && (saved.v || 0) < DEFAULTS.v;     // written once in the new form
  if (c.valign !== 'bottom') c.valign = 'top';
  return c;
}
let cfg = DEFAULTS;

function saveCfg(patch) {
  cfg = { ...cfg, ...patch };
  try { fs.writeFileSync(CFG_PATH(), JSON.stringify(cfg)); } catch { /* not fatal */ }
}

// MOBINGI_WIDGET_SHOT=<png> : save screenshots after the first snapshot, then quit (layout check).
const SHOT = process.env.MOBINGI_WIDGET_SHOT;
let shotDone = false;
// MOBINGI_WIDGET_USER_DATA=<dir>: run with a settings folder of its own (tests next to an installed copy)
if (process.env.MOBINGI_WIDGET_USER_DATA) app.setPath('userData', process.env.MOBINGI_WIDGET_USER_DATA);
// MOBINGI_WIDGET_GAME_RECT=x,y,w,h (screen px), only with MOBINGI_WIDGET_USER_DATA: a stand-in game
// window for tests (the area's placement) - no feed (no game reads), no update checks
const FAKE_GAME = process.env.MOBINGI_WIDGET_USER_DATA ? process.env.MOBINGI_WIDGET_GAME_RECT || '' : '';
// MOBINGI_WIDGET_DUMP=<file>: write the first snapshot there and quit (the source of a demo fixture)
const DUMP = process.env.MOBINGI_WIDGET_DUMP;
// MOBINGI_WIDGET_DEMO=<dir> (+ MOBINGI_WIDGET_FIXTURE=<snapshot.json>): the README screenshots from the
// made-up docs/demo-snapshot.json - no game reads, no game window, neutral backdrop (demoShots)
const DEMO = process.env.MOBINGI_WIDGET_DEMO;
if (DEMO) app.setPath('userData', path.join(require('os').tmpdir(), 'mobingi-scroll-widget-demo'));
// Chromium's native window occlusion: a window it takes for covered stops drawing. It counts a per-pixel layered
// window that takes the mouse as opaque - the ☰ menu's full-screen click catcher (ctxmenu.js) is one - so with the
// menu open the overlay was "covered": a 배율 step resized it and nothing was drawn; it came back when the menu
// closed (the user's report 2026-11-28, read from the screen by 운영담당). Off, always (it also keeps the demo's
// pictures independent of what else is on screen). Hidden windows still do not draw. Any other feature to disable
// goes into this one comma list: appendSwitch twice does not merge.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

function toPage(obj) {
  if (win && !win.isDestroyed()) win.webContents.send('feed', obj);
}

// ------------------------------------------------------------------ problems

function ago(t) {
  const s = Math.max(0, Math.round(Date.now() / 1000 - t));
  return s < 60 ? `${s}초` : s < 3600 ? `${Math.floor(s / 60)}분` : `${Math.floor(s / 3600)}시간`;
}

// Problems in plain words (user 2026-11-29: no error text for people - it goes to 앱 로그, and the toast gets 🪶).
// A loading screen (a character switch, a dungeon entry) breaks the game reads for a moment: offline counts only
// after OFFLINE_GRACE_SEC. The connector off (exit 5 with the game window there - the game turns it off after a week
// unused) asks for the one thing to do.
const OFFLINE_GRACE_SEC = 60;
// MabinogiMobile_CLI.exe found nowhere (game.py exe() - a game installed elsewhere, 2026-12-06): the menu line, red,
// opens the picker (short - the longer one was cut off; user 2026-12-06), the same words as the other apps (개발담당 2)
const NOEXE_PROBLEM = 'AI 커넥터를 찾지 못했습니다';
const NOEXE_TIP = '눌러서 커넥터 위치 지정';
// its toast says where (a click on a toast opens no picker - user 2026-12-06)
const NOEXE_TOAST = 'AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…';
const CONNECTOR_GRACE_SEC = 120;        // the login screen answers exit 5 too: longer before asking
function problems() {
  const out = [];
  const paused = autoHidden();          // hidden for want of a game: the feed waits on purpose (no game reads)
  const off = sync.status === 'offline' ? Date.now() / 1000 - (sync.offSince || 0) : 0;
  if (sync.feedDead) out.push('위젯이 멈춰 다시 시작하는 중');
  else if (sync.connector === 'noexe' && !paused) out.push(NOEXE_PROBLEM);
  else if (off && !paused && sync.connector === 'off' && game.found && off > CONNECTOR_GRACE_SEC) out.push('게임 설정에서 AI 커넥터를 켜 주세요');
  else if (off > OFFLINE_GRACE_SEC && !paused && !(sync.connector === 'off' && game.found) && sync.connector !== 'noexe') out.push('게임과의 연결이 끊겼습니다');
  // no game window is not a problem to warn about: the overlay turns into a plain window (appMode) or hides
  if (sync.t && Date.now() / 1000 - sync.t > STALE_SEC && !paused) out.push(`갱신 멈춤 (${ago(sync.t)} 전이 마지막)`);
  if (sync.char && sync.char.provisional) out.push(`처음 보는 캐릭터 — 기존 캐릭터인지 확인 필요 (${sync.char.job} · 가방 ${sync.char.weight})`);
  return out;
}

let lastProblems = '';
let knownProblems = new Set();
// The tray icon says the state (tray-state.js): grey = hidden by the user, a red dot = a problem
let trayUi = null;
function updateTray() {
  if (trayUi) trayUi.update({ hidden: hiddenNow(), why: cfg.show !== 'hidden' && autoHidden() ? '게임 없음' : '', problem: (problems()[0] || '').split(' — ')[0] });
}

// the same problem with a new time ("갱신 멈춤 (3분 전이 마지막)") is not a new one
function problemKey(p) {
  return p.split(' — ')[0].replace(/\s*\(.*$/, '').replace(/\d+/g, '#');
}
// what a problem line leaves out, for 앱 로그 (none: no 🪶)
function problemDetail(p) {
  if (p.startsWith('위젯이 멈춰')) return sync.message;
  if (p.startsWith('게임 설정에서 AI 커넥터')) return `게임 창 있음 · 게임 조회가 ${ago(sync.offSince || 0)}째 exit 5 (커넥터가 닫힘 - 게임은 일주일 안 쓰면 끔)\n${sync.message || ''}`.trim();
  if (p === NOEXE_PROBLEM) return sync.message || '';
  if (p.startsWith('게임과의 연결이')) return `${ago(sync.offSince || 0)}째 · ${sync.message || '재시도 중'}`;
  return '';
}

function pushProblems() {
  const list = problems();
  const key = JSON.stringify(list.map(problemKey));
  if (key !== lastProblems) {
    lastProblems = key;
    toPage({ type: 'problems', list });
    updateTray();
    // a problem that just appeared also gets a toast (the ⚠ on the ☰ stays until it is gone), its detail in 앱 로그
    for (const p of list) {
      if (knownProblems.has(problemKey(p))) continue;
      const detail = problemDetail(p);
      const [level, src] = p.startsWith('위젯이 멈춰') ? ['error', '위젯'] : p.startsWith('처음 보는 캐릭터') ? ['info', '기록'] : ['warn', '게임 연결'];
      const e = logLine(level, src, p, detail);
      notify({ text: p === NOEXE_PROBLEM ? NOEXE_TOAST : p, level: 'warn', by: '위젯', log: e && detail ? e.id : null });
    }
    knownProblems = new Set(list.map(problemKey));
  }
}

// ------------------------------------------------------------------- 앱 로그
// applog.js: <settings>\logs\YYYY-MM-DD.jsonl, 30 days; ☰ → 앱 로그 보기 (applog-ui.js), and a 🪶 toast opens it there.
// Made on first use (the settings folder is set by then: MOBINGI_WIDGET_USER_DATA, the demo's own).
let applog = null;
let logUi = null;
function appLog() {
  if (!applog) applog = applogLib.create({ dir: path.join(app.getPath('userData'), 'logs'), app: 'scroll-widget', version: VERSION, dev: DEV });
  return applog;
}
function logLine(level, src, msg, detail) {
  try { return appLog().log(level, src, msg, detail); } catch { return null; }
}
function logCard(id) {
  if (!logUi) logUi = applogUiLib.create({ log: appLog(), title: '주간 납품 위젯', zoom: () => baseZoom, near: () => gameAnchor() });
  logUi.open(id);
}
// the game reads: a drop and its end in 앱 로그 (info - the problem line says the rest); drops 3 times in 10 min = 불안정, said once an hour
const FLAP_WINDOW_MS = 10 * 60000;
const FLAP_QUIET_MS = 60 * 60000;
let flaps = [];
let flapSaid = 0;
function syncChanged(was) {
  if (sync.status === 'offline' && was !== 'offline') {
    sync.offSince = Date.now() / 1000;
    logLine('info', '게임 연결', '게임 조회 실패', `${sync.connector === 'off' ? '커넥터 닫힘 (exit 5) · ' : ''}${sync.message || ''}`);
  } else if (sync.status === 'ok' && was === 'offline') {
    const secs = Math.round(Date.now() / 1000 - (sync.offSince || Date.now() / 1000));
    logLine('info', '게임 연결', '게임과 다시 연결됨', `${secs}초 끊김`);
    const now = Date.now();
    flaps = flaps.filter((t) => now - t < FLAP_WINDOW_MS).concat(now);
    if (flaps.length >= 3 && now - flapSaid > FLAP_QUIET_MS) {
      flapSaid = now;
      const e = logLine('warn', '게임 연결', '게임과의 연결이 불안정합니다', `10분 동안 ${flaps.length}번 끊겼다가 다시 연결됨 (마지막 ${secs}초)`);
      notify({ text: '게임과의 연결이 불안정합니다', level: 'warn', by: '위젯', log: e ? e.id : null });
    }
    sync.offSince = 0;
  }
}

// ------------------------------------------------------------------- toasts
// toast-ui.js: the same source as 망호 스캐너's, but its own window and settings at run time
// (nothing shared with the other program while running). Backlog while the game is away,
// click-through, hidden when empty - all in there.

let toast = null;

function gameVisible() {
  return game.found && !game.minimized;
}

// A refresh the user asked for (☰ / tray → 지금 새로고침; user 2026-11-27: a pressed button must
// not look dead): one toast that says it runs and then turns into how it went; with toasts off
// the bubble under the ☰. The feed acknowledges the command; the snapshot after that answers.
const STATUS_TEXT = { retry: '다시 시도 중', offline: '게임 연결 없음', loading: '읽는 중', dead: '피드 멈춤' };
let manualRefresh = null;              // { toast, started, timer } while one is asked for
function refreshSay(text, level, sec) {
  if (manualRefresh && manualRefresh.toast) notify({ id: 'refresh-now', text, level, sec, by: '위젯' });
  else toPage({ type: 'update-toast', text, level, sec });
}
function refreshDone(text, level) {
  if (!manualRefresh) return;
  refreshSay(text, level, level === 'warn' ? 6 : 3);
  clearTimeout(manualRefresh.timer);
  manualRefresh = null;
}
function refreshNow() {
  if (autoHidden()) {                   // hidden for want of a game: the feed waits (nogame.js) - nothing to read
    const text = '게임 창이 없어 새로고침하지 않습니다';
    if (!notify({ id: 'refresh-now', text, level: 'warn', by: '위젯' })) toPage({ type: 'update-toast', text, level: 'warn', sec: 3 });
    return;
  }
  if (manualRefresh) return;            // already asked: its toast answers
  manualRefresh = { toast: notify({ id: 'refresh-now', text: '새로고침 중…', level: 'info', sec: 60, by: '위젯' }), started: false };
  if (!manualRefresh.toast) toPage({ type: 'update-toast', text: '새로고침 중…', level: 'info', sec: 30 });
  if (!feed || sync.feedDead) { refreshDone('새로고침 실패 — 피드 멈춤', 'warn'); return; }
  manualRefresh.timer = setTimeout(() => refreshDone('새로고침 실패 — 응답 없음', 'warn'), 45000);
  toFeed({ cmd: 'refresh' });
}

// -> shown or kept for later; false = toasts are off or below the chosen level
function notify(m) {
  return toast ? toast.notify(m) : false;
}

// ----------------------------------------------------------------- tooltips
// One tooltip for every badge, drawn by tip.html in its own click-through window
// beside the overlay - inside the narrow overlay it would be cut off. Never focusable.

let tipWin = null;
let tipAnchor = null;             // {x, y, w, h} of the hovered badge, CSS px inside the overlay
let tipSize = [120, 40];
let tipSeq = 0;                   // the request being drawn; a size report for an older one is ignored
let tipReady = false;             // the current request has been measured - only then is it shown

function createTipWindow() {
  tipWin = new BrowserWindow({
    width: 120, height: 40, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    hasShadow: false, resizable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, title: '주간 납품 툴팁',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  tipWin.setAlwaysOnTop(true, 'screen-saver');
  tipWin.setIgnoreMouseEvents(true);
  tipWin.loadFile(path.join(__dirname, 'tip.html'));
  tipWin.webContents.on('did-finish-load', () => {
    tipWin.webContents.setZoomFactor(zoom);
    // Shown once and then only made (in)visible by opacity: show/hide gets Windows'
    // open animation, which made tooltips swell in; opacity is instant (user: 팍팍).
    tipWin.setOpacity(0);
    tipWin.showInactive();
  });
}

function placeTip() {
  if (!tipWin || tipWin.isDestroyed()) return;
  if (!tipAnchor || !tipReady || !win || !win.isVisible()) { tipWin.setOpacity(0); return; }
  const w = Math.round(tipSize[0] * zoom);
  const h = Math.round(tipSize[1] * zoom);
  const ob = win.getBounds();
  const area = gameRectDip() || screen.getPrimaryDisplay().workArea;
  // beside the overlay on the open side; flip when it would leave the game window
  let x = cfg.align === 'left' ? ob.x + ob.width + 6 : ob.x - w - 6;
  if (x + w > area.x + area.width) x = ob.x - w - 6;
  if (x < area.x) x = ob.x + ob.width + 6;
  let y = Math.round(ob.y + tipAnchor.y * zoom - 4);
  y = Math.max(area.y, Math.min(y, area.y + area.height - h));
  tipWin.setBounds({ x: Math.round(x), y, width: w, height: h });
  if (!tipWin.isVisible()) tipWin.showInactive();
  tipWin.setAlwaysOnTop(true, 'screen-saver');
  tipWin.moveTop();
  tipWin.setOpacity(1);
}

ipcMain.on('tipui', (_e, action, arg) => {
  if (action === 'size' && arg && arg.seq === tipSeq) {
    tipSize = [arg.w, arg.h];
    tipReady = true;
    placeTip();
  }
});

// ------------------------------------------------------------------ placing

// Where the dialogs open (user 2026-12-01 - shared/place.js): the middle of the game window only while it is there and
// not minimized (P1), else the middle of the primary monitor (P2) - never the game's last place (gameRectDip keeps that
// for the overlay); not moved aside for the overlays.
const gameAnchor = () => placeLib.gameAnchor(game, (r) => screen.screenToDipRect(null, r));
let lastRect = null;              // last rect of the game while not minimized

function gameRectDip() {
  if (!game.found) return null;
  if (!game.minimized && game.rect && game.rect[2] > 0 && game.rect[3] > 0) lastRect = game.rect;
  if (!lastRect) return null;
  const [x, y, w, h] = lastRect;
  return screen.screenToDipRect(null, { x, y, width: w, height: h });
}

function setMode(app) {
  if (app === appMode || !win || win.isDestroyed()) return;
  appMode = app;
  tipAnchor = null;
  placeTip();
  if (appMode) {
    win.setAlwaysOnTop(false);
    win.setSkipTaskbar(false);
    win.setFocusable(true);
    win.setIgnoreMouseEvents(false);
    win.setOpacity(1);                 // the ☰ opacity is for laying over the game; a plain window is solid
    interactive = true;
    if (cfg.appPos) win.setPosition(cfg.appPos.x, cfg.appPos.y);
  } else {
    if (win.isMinimized()) win.restore();
    win.setFocusable(false);
    win.setSkipTaskbar(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    win.setIgnoreMouseEvents(true);
    win.setOpacity(cfg.opacity || 1);
    interactive = false;
  }
  toPage({ type: 'mode', app: appMode });
  toPage(windowState());                 // a plain window keeps its content at the top
  place();
}

// the game window there or not: the overlay, a plain window, or hidden (nogame.js decides, at the moments it changes)
function checkMode() {
  if (SHOT || DEMO || !noGame) return;
  // MOBINGI_WIDGET_FORCE_APP=1: behave as if there were no game window (to check window-app mode)
  noGame.tick(game.found && !process.env.MOBINGI_WIDGET_FORCE_APP);
}
const autoHidden = () => !!(noGame && noGame.hidden());
const hiddenNow = () => cfg.show === 'hidden' || autoHidden();
function makeNoGame(quiet) {
  return nogameLib.create({
    setting: () => cfg.noGame, quiet, afterMs: APP_AFTER_MS, setMode,
    // hidden for want of a game: the feed stops reading the game (they would only fail every 10 s) - it
    // still watches for the game window; back: it reads at once
    onHide: () => { toFeed({ cmd: 'pause' }); updateVisibility(); updateTray(); pushProblems(); },
    onShow: () => { toFeed({ cmd: 'resume' }); updateVisibility(); updateTray(); pushProblems(); },
  });
}

function raise() {
  if (ctx && ctx.isOpen()) return;       // the menu (and its click catcher) stay on top while it is up
  // A game window activated later can still land above a topmost window, so
  // re-assert topmost and the top of the z-order without taking focus.
  if (!win || win.isDestroyed() || !win.isVisible() || appMode) return;
  win.setAlwaysOnTop(true, 'screen-saver');
  win.moveTop();
  for (const w of [tipWin, toast && toast.window()]) if (w && !w.isDestroyed() && w.isVisible()) w.moveTop();
  raiseDialogs();
}
// The layers (user 2026-11-30): dialogs > toasts > the overlay. The overlay is the game's, a toast hangs on the game, a
// dialog is the overlay's own settings - a 확인 / 취소 card under a toast read wrong. So: the overlay, then its tooltip
// and a toast, then whatever dialog is up (keepTop each); a toast that comes up meanwhile puts them back (toast-ui under).
function raiseDialogs() {
  // the update window, the notice, the order cards, the AI 에이전트 연결 card, 앱 로그 (1.6.2: covered within 2 s otherwise)
  for (const d of [uui, consent, orderUi, agentUi, logUi, card]) if (d) d.keepTop();
}

// How tall the content may be (CSS px): over the game, the area's height (area: true - the
// window is the area, dock.areaRect); as a plain window, the limit (cfg.maxH; null = none). The
// page cuts its list to that and scrolls. (User 2026-11-27: no fixed game-UI margin - it would
// need updating with game patches; the user sets the area.)
let room = undefined;             // the last room sent (JSON), so a reloaded page hears it again
let sizing = false;               // the height line is being dragged: keep taking the mouse

function setRoom(r) {
  const key = JSON.stringify(r);
  if (key === room) return;
  room = key;
  toPage({ type: 'room', ...r });
}

// ------------------------------------------------------------- width bar
// The edge away from the anchored side (user 2026-11-27): docked left -> the right edge,
// docked right -> the left edge; a plain window grows to the right.
const widthSide = () => (appMode || cfg.align !== 'right' ? 'right' : 'left');
function windowState() {
  return { type: 'window', expanded: !!cfg.expanded, align: cfg.align, wside: widthSide(), width: cfg.width, defWidth: DEFAULTS.width,
    valign: appMode ? 'top' : cfg.valign, wboth: anchoredFree(), text: effText() };
}
// edge 'anchored' (user 2026-11-27): the bar on the other edge too, over the game - that edge moves with the cursor
// and the far one stays. Docked left / right (the position, 2026-12-01): only while off the edge line - the margin
// changes with the width and it stops at the line (then its bar goes). Hanging on its middle (top / bottom / free):
// always both bars - the dragged edge moves, the other stays, its middle (cx) follows.
const across = () => (appMode ? 'left' : dockLib.hpos(cfg));
const anchoredFree = () => !appMode && (across() === 'center' || (cfg.dock === undefined ? cfg.dx : cfg.m) > dockLib.GAP + 0.5);
function widthDrag(on, min, edge) {
  if (!dock) return;
  if (!on) { dock.widthEnd(); return; }
  const g = gameRectDip();
  let max = Math.max(DEFAULTS.width, g ? Math.floor((g.width * WIDTH_MAX_OF_GAME) / zoom) : 640);
  tipAnchor = null;
  placeTip();
  const hang = g ? across() : 'left';
  const side = edge === 'anchored' && !!g && anchoredFree() ? (cfg.align === 'left' ? 'left' : 'right') : widthSide();   // the edge dragged
  const b = win.getBounds();
  const fixed = side === 'left' ? b.x + b.width : b.x;          // the edge that stays
  const moveM = !!g && hang === side;                            // docked there: the margin follows
  const moveC = !!g && hang === 'center';                        // on its middle: cx follows
  if (moveM || moveC) {
    const room = side === 'left' ? fixed - (g.x + dockLib.GAP) : g.x + g.width - dockLib.GAP - fixed;
    max = Math.min(max, Math.floor(room / zoom));
  }
  dock.widthStart({
    base: cfg.width,                    // the width moves by the cursor's way from the press
    side, zoom, min: Math.max(180, Math.ceil(min || 0)), max,
    onWidth: (w, done) => {
      cfg.width = w;                       // live; kept when let go
      const ww = w * zoom;
      if (moveM) cfg.m = Math.max(dockLib.GAP, Math.round(side === 'left' ? fixed - ww - g.x : g.x + g.width - (fixed + ww)));
      if (moveC) cfg.cx = ((side === 'left' ? fixed - ww / 2 : fixed + ww / 2) - g.x) / g.width;
      place();
      toPage({ type: 'width', width: w, live: !done });
      if (done) {
        saveCfg(moveM ? { width: w, m: cfg.m } : moveC ? { width: w, cx: cfg.cx } : { width: w });
        sizing = false;
        if (moveM) toPage(windowState());           // on the edge line now: its bar goes
      }
    },
  });
}

// 잠금 때 [그대로 | 작게] (user 2026-11-27, 1.7.0): while locked, the overlay at the smallest 배율 and 글자 - an
// override only: cfg.scale / cfg.text keep the user's values (on disk, in the menus, the tray's lists), so a
// quit while locked comes back at them. Already at the smallest: nothing changes. The 🔓 shows on the
// full-size list (lock.shrunk() is off from the unlock on).
const shrunk = () => !!(cfg.lockShrink && lock && lock.shrunk() && !appMode);
const effScale = () => (shrunk() ? Math.min(cfg.scale, SCALE.min) : cfg.scale);
const effText = () => (shrunk() ? Math.min(cfg.text, TEXT.min) : cfg.text);

function place() {
  if (!win || win.isDestroyed() || isDragging()) return;
  const g = gameRectDip();
  const gz = g ? Math.max(0.75, Math.min(1.6, g.height / REF_GAME_HEIGHT)) : 1;
  baseZoom = gz * (cfg.scale / 100);
  const z = gz * (effScale() / 100);                 // (the smallest while locked with 잠금 때 작게)
  if (Math.abs(z - zoom) > 0.01) {
    zoom = z;
    win.webContents.setZoomFactor(zoom);
  }
  const w = Math.round(cfg.width * zoom);
  let h = Math.max(40, Math.round(height * zoom));    // a plain window: as tall as its content
  let x;
  let y;
  if (appMode) {                       // a plain window: keep wherever the user put it
    setRoom({ h: cfg.maxH || null, game: null, max: cfg.maxH || null, area: false });
    const b = win.getBounds();
    const a = screen.getDisplayMatching(b).workArea;
    x = Math.max(a.x, Math.min(b.x, a.x + a.width - w));
    y = Math.max(a.y, Math.min(b.y, a.y + a.height - Math.min(h, a.height)));
    win.setBounds({ x, y, width: w, height: h });
    updateVisibility();
    if (toast) toast.place();
    return;
  }
  if (g) {
    // never set: start from what the old fixed bottom margin (9%) gave, so nothing jumps
    if (cfg.maxH === undefined) saveCfg({ maxH: Math.max(80, Math.floor((g.height * (0.91 - cfg.fy)) / zoom)) });
    // the position (2026-12-01, cfg v6): an old setting (align + dx) becomes dock + m / cx once, the same rectangle
    // at the user's own zoom (not a shrunk one)
    if (cfg.dock === undefined) saveCfg(dockLib.migrate(cfg, g, baseZoom));
    // the area the user set (user 2026-11-27): the window, whatever the content does
    const a = dockLib.areaRect(g, cfg, zoom);
    setRoom({ h: a.css, game: a.room, max: cfg.maxH || null, area: true });
    ({ x, y, h } = a);
  } else {
    setRoom({ h: cfg.maxH || null, game: null, max: cfg.maxH || null, area: false });
    const a = screen.getPrimaryDisplay().workArea;
    x = a.x + a.width - w - 16;
    y = a.y + 80;
  }
  win.setBounds({ x, y, width: w, height: h });
  updateVisibility();
  if (tipWin && !tipWin.isDestroyed() && Math.abs(tipWin.webContents.getZoomFactor() - zoom) > 0.01) tipWin.webContents.setZoomFactor(zoom);
  if (toast) toast.place();             // follows the game window and the zoom
}

// The feed watches the bag's weight to show stock changes within seconds (feed.py WEIGHT_EVERY) - not while the
// overlay is out of sight (2026-11-29). Said when it changes, and again to a restarted feed.
let feedQuiet = null;
function tellQuiet(quiet) {
  if (quiet === feedQuiet || !feed) return;
  feedQuiet = quiet;
  toFeed({ cmd: 'quiet', on: quiet });
}

function updateVisibility() {
  if (!win || win.isDestroyed()) return;
  let visible;
  if (hiddenNow()) visible = false;
  else if (appMode) visible = true;
  else if (cfg.show === 'always') visible = true;
  else visible = !game.found ? true : (!game.minimized && (game.front === 'game' || game.front === 'self'));
  if (SHOT || DEMO) visible = true;
  tellQuiet(!visible);
  if (visible && !win.isVisible()) win.showInactive();
  if (!visible && win.isVisible()) win.hide();
  if (visible) raise();
  if (visible) flushBubble();         // a warning that came while hidden
}

// ☰ dragged = docking (dock.js, shared with 망호 스캐너: snap lines, the grid - it goes where it is dropped).
// The drop is kept relative to the game window (align + dx + fy), so it follows the window.
let dock = null;
const isDragging = () => !!(dock && dock.active());

// The size bars show only while the pointer is near what is drawn (user 2026-11-27): at once when
// it comes, 0.4 s after it leaves (no flicker on the way to a bar), and all through a drag.
let barsOn = false;
let barsT = null;
function showBars(near) {
  clearTimeout(barsT);
  if (near || sizing || isDragging()) {
    if (!barsOn) { barsOn = true; toPage({ type: 'bars', on: true }); }
    return;
  }
  barsT = setTimeout(() => {
    if (sizing || isDragging() || (hits && hits.isNear()) || !barsOn) return;
    barsOn = false;
    toPage({ type: 'bars', on: false });
  }, 400);
}

// Esc during a drag (dock.js put it back where it was): as after a drop, nothing saved
function afterCancel() {
  toPage(windowState());
  if (!appMode && win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(true);
    interactive = false;
  }
  place();
  showBars(hits ? hits.isNear() : false);
}

function onDrop(r) {
  if (r.appPos) saveCfg({ appPos: r.appPos });
  else {
    const p = { dock: r.dock, m: r.m, cx: r.cx, align: r.align, dx: r.dx, fy: r.fy, valign: r.valign, fyb: r.fyb };
    // "to the game window's edge" stays the height it had: a moved area keeps its size
    if (cfg.maxH === null && r.dropped) p.maxH = Math.max(80, Math.round(r.dropped.h / zoom));
    saveCfg(p);
  }
  toPage(windowState());
  if (!appMode && win && !win.isDestroyed()) {
    win.setIgnoreMouseEvents(true);
    interactive = false;
  }
  place();
  showBars(hits ? hits.isNear() : false);
}

// --------------------------------------------------------------------- feed

function startFeed() {
  cliSent = pickedCli();
  feed = spawn(PYTHON, ['-u', path.join(__dirname, 'feed.py'), '--owner-pid', String(process.pid)], {
    cwd: ROOT,
    windowsHide: true,
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', MOBINGI_WIDGET_DATA: widgetData(), ...adoptFrom(), MOBINGI_CLI_PICKED: pickedCli() || '' },
  });
  sync.feedDead = false;
  if (autoHidden()) toFeed({ cmd: 'pause' });      // hidden for want of a game (a quiet start, a restarted feed)
  feedQuiet = null;                                  // a new feed: tell it again whether the overlay is in sight
  tellQuiet(!(win && !win.isDestroyed() && win.isVisible()));
  toFeed({ cmd: 'store-bought', items: cfg.storeBought || [] });   // 창고 tab: bought at the auction (kept here)
  let buf = '';
  feed.stdout.setEncoding('utf8');
  feed.stdout.on('data', (chunk) => {
    buf += chunk;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      let obj;
      try { obj = JSON.parse(line); } catch { continue; }
      if (obj.type === 'keys') { dragKeys.feed(obj); continue; }      // (during a drag: the button and Esc)
      if (obj.type === 'front') { refocus.done(); continue; }          // (the game put in front after a drag)
      if (obj.type === 'zorder') { zorder.reply(obj); continue; }       // (the windows' real order: shared/zorder.js)
      if (obj.type === 'gamewin') {
        const wasVisible = gameVisible();
        if (obj.found && !game.found) toFeed({ cmd: 'cli-forget' });   // the game just came: a 'not found' is looked at again now
        game = obj;
        checkMode();
        place();
        pushProblems();
        if (!wasVisible && gameVisible() && toast) toast.flush();
        continue;
      }
      if (obj.type === 'adopted') {         // 1.14.0: the old records moved into this app's data, once (feed.py adopt)
        if (obj.ok) logLine('info', '데이터', `옛 기록 ${obj.files.length}개를 앱 데이터로 옮김`, `${obj.from} → ${obj.to} (원본은 ${obj.kept}${obj.pointer ? ', data-dir.txt → .old' : ''})`);
        else logLine('warn', '데이터', '옛 기록을 옮기지 못함 — 옛 자리에 그대로', obj.why || '');
        continue;
      }
      if (obj.type === 'notify') {          // widget.py notify -> the toast window
        notify(obj);
        continue;
      }
      if (obj.type === 'refresh-start') {       // the feed took 지금 새로고침: the next snapshot answers it
        if (manualRefresh) manualRefresh.started = true;
        continue;
      }
      if (obj.type === 'order-plan') {           // 게임 내 지시: the confirmation card's numbers
        if (orderUi) orderUi.onFeed(obj);
        continue;
      }
      if (obj.type === 'order' && orderUi) orderUi.onFeed(obj);      // the order's events: toasts; the row's badge (page)
      // 보고 자동 체크 (autocheck.py): a toast; the band keeps a line with 되돌리기 / the choice (page)
      if (obj.type === 'auto-report') notify({ text: `자동 체크 · ${obj.item} 보고 +1${obj.char ? ` (${obj.char})` : ''} — 틀렸으면 위젯에서 되돌리기`, level: 'info', by: '자동 체크', sec: 12 });
      if (obj.type === 'auto-ask') notify({ text: `${obj.skill} 보고가 보입니다 — 어느 품목인지 위젯에서 골라 주세요`, level: 'action', by: '자동 체크', sec: 20 });
      if (obj.type === 'snapshot' && orderUi) orderUi.onFeed(obj);
      if (obj.type === 'snapshot' && manualRefresh && manualRefresh.started) {
        refreshDone(obj.status === 'ok' ? '새로고침 완료' : `새로고침 실패 — ${STATUS_TEXT[obj.status] || obj.message || obj.status}`,
          obj.status === 'ok' ? 'info' : 'warn');
      }
      if (obj.type === 'char') charSwitched = true;
      if (obj.type === 'snapshot' && charSwitched && obj.char) {
        charSwitched = false;
        const c = obj.char;
        notify({ text: `${c.name} 접속 · 이번 주 ${Math.floor((100 * c.steps) / c.steps_total)}%`, level: 'info', by: '위젯' });
      }
      if (obj.type === 'snapshot') {
        const was = sync.status;
        Object.assign(sync, { status: obj.status, message: obj.message, t: obj.t, char: obj.char,
          week: obj.week, recordAt: obj.record_updated, recordBy: obj.record_by,
          wingsReset: obj.wings_daily ? obj.wings_daily.reset : null, connector: obj.connector });
        syncChanged(was);
      } else if (obj.type === 'status') {
        const was = sync.status;
        Object.assign(sync, { status: obj.status, message: obj.message });
        syncChanged(was);
      }
      toPage(obj);
      pushProblems();
      if (SHOT && !shotDone && obj.type === 'snapshot') takeShots();
      if (DUMP && obj.type === 'snapshot') { fs.writeFileSync(DUMP, JSON.stringify(obj)); app.quit(); }
    }
  });
  feed.stderr.setEncoding('utf8');
  feed.stderr.on('data', (d) => { lastErr = (lastErr + d).slice(-1500); });
  feed.on('error', (e) => { lastErr = String(e); });
  feed.on('exit', (code) => {
    feed = null;
    if (quitting) return;
    Object.assign(sync, { feedDead: true, message: `코드 ${code} ${lastErr.trim().split('\n').slice(-1)[0] || ''}`.trim() });
    pushProblems();
    logLine('error', '위젯', '게임 읽기(feed.py)가 끝나 5초 뒤 다시 시작', `종료 코드 ${code}\n${lastErr.trim().split('\n').slice(-12).join('\n')}`);
    setTimeout(startFeed, 5000);
  });
}

// The README screenshots (MOBINGI_WIDGET_DEMO=<dir>): docs/demo-snapshot.json (or
// MOBINGI_WIDGET_FIXTURE) on a neutral backdrop - no game reads, no game window. That snapshot is
// made up through and through: names, job, bag weight, wings, skill levels, stock - an account's
// real numbers identify it. The repo is public: look at every image before committing.
async function demoShots() {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  // capturePage copies what was last drawn: wait for a drawn frame and a window that has stopped
  // changing size (it follows the page's height a frame later) - 3 s at most
  const frame = (w) => w.webContents.executeJavaScript(
    'new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(() => ok(true))); setTimeout(() => ok(false), 1000); })').catch(() => false);
  const settled = async (w) => {
    for (const t0 = Date.now(); Date.now() - t0 < 3000;) {
      const before = JSON.stringify(w.getBounds());
      const drew = await frame(w);
      await wait(100);
      if (drew && JSON.stringify(w.getBounds()) === before) return true;
    }
    return false;
  };
  const save = async (w, name) => {
    // a hidden window never answers capturePage: the run would hang there
    if (!w.isVisible()) { console.warn(`demo: ${name} - window hidden, not captured`); return; }
    if (!await settled(w)) console.warn(`demo: ${name} - not drawn or still resizing after 3 s`);
    fs.writeFileSync(path.join(DEMO, `${name}.png`), (await w.webContents.capturePage()).toPNG());
  };
  // a menu as it would open at this zoom, drawn offscreen (ctxmenu.shot): no menu at the pointer and
  // no click catcher over the user's screen (user 2026-11-27); no pointer, so no hover in it either
  const saveMenu = async (items, name) => fs.writeFileSync(path.join(DEMO, `${name}.png`), await ctxLib.shot({ items, zoom }));
  const js = (code) => win.webContents.executeJavaScript(code);
  // start once the page has loaded (its feed handler listens): a message sent before that is lost
  if (win.webContents.isLoading()) await new Promise((r) => win.webContents.once('did-finish-load', r));
  const hasSnap = () => js("typeof snap !== 'undefined' && !!snap").catch(() => false);
  fs.mkdirSync(DEMO, { recursive: true });
  const fixture = process.env.MOBINGI_WIDGET_FIXTURE || path.join(ROOT, 'docs', 'demo-snapshot.json');
  const snap = JSON.parse(fs.readFileSync(fixture, 'utf8'));
  await js("document.body.classList.add('demo')");
  saveCfg({ width: DEFAULTS.width + 24, align: 'left' });   // the demo's padding (marks) on top, less the strip it holds
  place();
  toPage({ type: 'window', expanded: false, align: 'left' });
  toPage({ type: 'mode', app: false });
  toPage(snap);
  await wait(1200);
  for (let i = 0; i < 3 && !await hasSnap(); i++) { toPage(snap); await wait(500); }
  if (!await hasSnap()) console.warn('demo: the page never got the snapshot');
  await js("window.__marks && window.__marks([['#toggle', 1, 'top'], ['#charpill', 2, 'top'], ['#menu', 3, 'top'], ['#title', 4], ['#chips-status', 5], ['#chips-towns', 6], ['#chips-skills', 7]])");
  await wait(400);
  await save(win, 'band');
  await js('window.__marks && window.__marks([])');
  // a newer release: the bubble under the ☰
  toPage({ type: 'update', version: '9.9.0', pill: true });
  await wait(400);
  await save(win, 'update-bubble');
  toPage({ type: 'update', version: '', pill: false });
  // each tab in its mode (user 2026-11-29: 캐릭터 = 품목 · 재료 · 창고 · 기록, 계정 = 품목 격자 · 캐릭 · 재료 전체 · 스킬 · 기록)
  for (const [m, t] of [['char', 'items'], ['char', 'store'], ['account', 'grid'], ['account', 'chars'], ['account', 'mats']]) {
    await js(`window.__setMode('${m}'); window.__setExpanded(true); document.querySelector('[data-tab=${t}]').click()`);
    await wait(700);
    await save(win, `tab-${t}`);
  }
  // the width bar: a wider overlay, the extra width in the names; its live label
  saveCfg({ width: 384 });
  place();
  toPage({ ...windowState(), expanded: true });
  toPage({ type: 'width', width: 360, live: true });
  await js("document.body.classList.add('wsizing')");
  await wait(800);
  await save(win, 'mats-wide');
  await js("document.body.classList.remove('wsizing')");
  toPage({ type: 'width', width: 360, live: false });
  saveCfg({ width: DEFAULTS.width + 24 });
  place();
  await js('window.__setExpanded(false)');
  await wait(500);
  if (await js("window.__tipTest('#chips-status .tipm')")) { await wait(1600); await save(tipWin, 'tooltip'); }
  tipAnchor = null;
  placeTip();
  Object.assign(sync, { week: snap.week || sync.week, status: 'ok', t: Date.now() / 1000 - 20, char: snap.char || null });
  // the menu as it nearly always is: the update check has run (v… 최신)
  Object.assign(uui.state(), { info: { available: false }, at: Date.now() - 12 * 60000, error: '' });
  await saveMenu(menuItems(), 'menu');
  if (ctx) console.warn('demo: a real menu (and its click catcher) was opened');
  process.env.NOTICE_SHOT = path.join(DEMO, 'notice.png');
  await consent.ask({ dir: __dirname, iconDir: ASSETS, title: NOTICE_TITLE });
  app.quit();
}

function takeShots() {
  shotDone = true;
  setTimeout(async () => {
    const tab = (t) => `window.__setExpanded(true); document.querySelector('[data-tab=${t}]').click()`;
    for (const [name, js] of [['compact', 'window.__setExpanded(false)'], ['items', tab('items')], ['chars', tab('chars')], ['mats', tab('mats')],
      ['warn', "window.__setExpanded(false); setProblems(['게임 연결 끊김 — 화면 확인용'])"]]) {
      await win.webContents.executeJavaScript(js);
      await new Promise((r) => setTimeout(r, 500));
      const img = await win.webContents.capturePage();
      fs.writeFileSync(SHOT.replace(/\.png$/, `-${name}.png`), img.toPNG());
    }
    // the toast window, with one notice of each level and a repeat (×2)
    notify({ text: '협곡의 마나석 4판 평균 5.3개', level: 'info', by: '에이전트' });
    notify({ text: '협곡의 마나석 4판 평균 5.3개', level: 'info', by: '에이전트' });
    notify({ text: '⚠ 갱신 멈춤 (2분 전이 마지막)', level: 'warn', by: '위젯' });
    notify({ text: 'AI 에이전트 연속 실행 확인 창 — 게임에서 버튼을 눌러 주세요', level: 'action', by: '에이전트' });
    await new Promise((r) => setTimeout(r, 900));
    const ti = await toast.window().webContents.capturePage();
    fs.writeFileSync(SHOT.replace(/\.png$/, '-toast.png'), ti.toPNG());
    // tooltips: the wings badge (expanded) and a town badge
    for (const [name, sel] of [['tip-wings', '#chips-status .tipm'], ['tip-town', '#chips-towns .tipm']]) {
      await win.webContents.executeJavaScript(`window.__tipTest(${JSON.stringify(sel)})`);
      await new Promise((r) => setTimeout(r, 700));
      const tp = await tipWin.webContents.capturePage();
      fs.writeFileSync(SHOT.replace(/\.png$/, `-${name}.png`), tp.toPNG());
    }
    app.quit();
  }, 800);
}

// ☰ → 커넥터 위치 지정… (2026-12-06): the user points at MabinogiMobile_CLI.exe - kept in the settings (cfg.cliPath),
// handed to the feed now and at every start (MOBINGI_CLI_PICKED); game.py tries it right after MOBINGI_CLI. No 'none':
// pick again. Another file is not kept (a toast says which one).
// In the host (globalThis.__mobingiHost, contract 1 - user 2026-12-06): one place for all the add-ons - the host's path
// is used, its picker opens, this app's own setting is left alone; a change there reaches the feed within CLI_POLL_MS.
const CLI_FILE = 'MabinogiMobile_CLI.exe';
const CLI_POLL_MS = 3000;
const hostApi = () => { const h = globalThis.__mobingiHost; return h && h.contract === 1 && h.cli ? h : null; };
const pickedCli = () => { const h = hostApi(); return h ? h.cli.path() || null : cfg.cliPath || null; };
let cliSent = null;
function syncCli() {                    // the host's path changed: tell the feed
  const now = pickedCli();
  if (now === cliSent) return;
  cliSent = now;
  toFeed({ cmd: 'cli', path: now });
}
// the 커넥터 위치 card (user 2026-12-07, shared/clicard.js): standalone, the widget's own; in the host, the host's
// (h.cli.pick() above). 저장 keeps a path, 자동 감지 that finds one drops it - the feed hears at once (syncCli).
let card = null;
function cliCard() {
  if (!card) {
    card = require('./shared/clicard').create({
      get: () => cfg.cliPath || null, near: () => gameAnchor(), zoom: () => baseZoom, title: '주간 납품 위젯',
      set: (file) => {
        saveCfg({ cliPath: file || undefined });
        logLine('info', '게임 연결', file ? '커넥터 위치 지정' : '커넥터 위치 지정 해제', file || '');
        syncCli();
      },
    });
  }
  return card;
}
let picking = false;
async function pickCli() {
  if (picking) return;
  picking = true;
  try {
    const h = hostApi();
    if (h) {
      const r = await h.cli.pick();
      if (r && r.picked) syncCli();
      return;
    }
    await cliCard().open();             // (its 저장 / 자동 감지 keep the path - below)
  } catch (e) {
    logLine('warn', '게임 연결', '커넥터 위치 지정 실패', String((e && e.message) || e));
  } finally {
    picking = false;
  }
}

function toFeed(obj) {
  if (feed && feed.stdin.writable) feed.stdin.write(JSON.stringify(obj) + '\n');
}

// --------------------------------------------------------------------- menu

// One definition (menuItems) for both menus: the overlay's own menu (ctxmenu.js - focus stays
// with the game, a click outside only closes it) and the tray's native one (ctxmenu.toNative).
// Least text: states as grey values on the right, choices as one-line segments, explanations
// in the hint line at the bottom.
// The menu diet (user 2026-11-27): the state is one title line ("● 20초 전"), the character one
// line, choices are pictures where they can be, the update is one line.
function menuItems() {
  const items = [];
  const probs = problems();
  for (const p of probs) {
    items.push(p === NOEXE_PROBLEM ? { type: 'item', id: 'cli-pick', label: `⚠ ${p}`, warn: true, tip: NOEXE_TIP } : { type: 'info', label: `⚠ ${p}`, warn: true });
  }
  items.push(...(lock ? lock.topItems() : []));      // 잠금 해제 (the tray's menu, while locked)
  const ok = sync.status === 'ok' && !sync.feedDead;
  const value = ok ? (sync.t ? `${ago(sync.t)} 전` : '')
    : sync.feedDead ? '피드 재시작 중' : { retry: '재시도 중', offline: '연결 끊김', loading: '읽는 중' }[sync.status] || sync.status;
  items.push({
    type: 'title', label: `주간 납품${sync.week ? ` · ${String(sync.week).replace(/^\d{4}-/, '')} 주` : ''}`, value,
    dot: ok ? (probs.length ? 'bad' : 'ok') : sync.status === 'loading' ? 'idle' : 'bad',
    tip: sync.recordAt ? `기록 저장 ${sync.recordAt.slice(5, 16)}${sync.recordBy ? ` (${sync.recordBy})` : ''}` : '',
  });
  if (sync.char) items.push({ type: 'info', label: `${sync.char.name} · ${sync.char.job || '?'} · 가방 ${sync.char.weight}` });
  items.push({ type: 'item', id: 'refresh', label: '지금 새로고침' });
  items.push({ type: 'item', id: 'cli-pick', label: '커넥터 위치 지정…', tip: pickedCli() ? `지정: ${pickedCli()}` : '' });
  if (appMode) items.push({ type: 'item', id: 'minimize', label: '창 최소화' });
  items.push({ type: 'sep' });
  items.push({
    type: 'segment', id: 'show', label: '표시', tip: '숨기면 트레이 아이콘으로 다시 표시합니다',
    options: [['always', '항상'], ['game', '게임 앞'], ['hidden', '숨김']].map(([id, l]) => ({ id, label: l, on: cfg.show === id })),
  });
  items.push({
    type: 'segment', id: 'nogame', label: '게임 없을 때', tip: '게임 창을 찾지 못할 때 — 숨김: 트레이 아이콘만 · 창: 일반 창으로',
    options: [['hide', '숨김'], ['window', '창']].map(([id, l]) => ({ id, label: l, on: cfg.noGame === id })),
  });
  items.push({
    type: 'segment', id: 'wings', label: '날개 하루', tip: '날개 증감의 하루 경계 — 게임 일일 초기화 시각(한국 시간, 기본 6시)',
    // unset = 06:00, the game's own daily reset (user 2026-11-29) - Korean time, as the week (feed.py WingsTracker.day)
    options: [['05:00', '5시'], ['06:00', '6시'], ['07:00', '7시'], ['09:00', '9시']].map(([id, l]) => ({ id, label: l, on: (sync.wingsReset || '06:00') === id })),
  });
  items.push(...(toast ? toast.menuItems() : []));      // 알림 [끔 | where]
  items.push({ type: 'stepper', id: 'scale', label: '배율', value: cfg.scale, unit: '%', ...SCALE, tip: '위젯·메뉴·말풍선 전체 크기' });
  items.push({ type: 'stepper', id: 'text', label: '글자', value: cfg.text, unit: '%', ...TEXT, tip: '위젯·툴팁의 글자만' });
  items.push({
    type: 'segment', id: 'lockshrink', label: '잠금 때', tip: '작게: 잠긴 동안 배율·글자를 가장 작게 줄입니다',
    options: [['off', '그대로'], ['on', '작게']].map(([id, label]) => ({ id, label, on: !!cfg.lockShrink === (id === 'on') })),
  });
  items.push({
    type: 'segment', id: 'opacity', label: '투명도',
    options: [1, 0.9, 0.8, 0.7, 0.6].map((o) => ({ id: String(o), label: String(Math.round(o * 100)), on: Math.abs((cfg.opacity || 1) - o) < 0.01 })),
  });
  items.push({ type: 'sep' });
  items.push(...(orderUi ? orderUi.menuItems() : []));     // 게임 내 지시: the running order's 멈춤, what is agreed (철회)
  items.push(...(uui ? uui.menuItems() : []));
  items.push({ type: 'sep' });
  // rarely used: icons in one bar, 종료 at its end (user 2026-11-27)
  items.push({
    type: 'bar', end: { id: 'quit', icon: 'power', text: '종료', label: '종료' },
    buttons: [
      { id: 'notice', icon: 'info', label: '이용 안내 보기' },
      { id: 'reset-pos', icon: 'locate', label: '위치 초기화', tip: '위치 초기화 · 옮기려면 ☰를 끕니다' },
      ...(autostart ? [autostart.button()] : []),     // 부팅 시 자동 실행 (autostart.js)
      { id: 'agent', icon: 'agent', label: 'AI 에이전트 연결' },
      { id: 'applog', icon: 'log', label: '앱 로그 보기' },
      ...(toast ? toast.barButtons() : []),            // 알림 등급 · 시험 알림
      { id: 'recipes', icon: 'recipe', label: '레시피 다시 읽기', tip: '레시피 다시 읽기 · 보통 30분마다 읽습니다' },
    ],
  });
  return items;
}

// -> keep the menu open (the line changed in place)?
function menuAct(id, opt) {
  if (id.startsWith('upd-')) return uui ? uui.menuAct(id) : false;
  if (id.startsWith('lock-')) return lock ? lock.menuAct(id, opt) : false;   // lock-release (the tray, while locked)
  if (id.startsWith('order-')) return orderUi ? orderUi.menuAct(id) : false;  // 게임 내 지시
  switch (id) {
    case 'refresh': refreshNow(); return false;
    case 'cli-pick': pickCli(); return false;
    case 'recipes': toFeed({ cmd: 'recipes' }); return false;
    case 'minimize': if (win) win.minimize(); return false;
    // (dock undefined: place() makes the position from align + dx again, as for a new install)
    case 'reset-pos': saveCfg({ ...POS[cfg.align], valign: 'top', dock: undefined, m: undefined, cx: undefined }); toPage(windowState()); place(); return false;
    case 'show': setShow(opt); return opt !== 'hidden';
    case 'nogame': if (opt === 'hide' || opt === 'window') { saveCfg({ noGame: opt }); if (noGame) noGame.setting(opt); } return true;
    // (the menu stays open when it stuck; closes when not, so the bubble under the ☰ shows)
    case 'autostart': return autostart ? autostart.set(opt === 'on') : false;
    case 'wings':
      sync.wingsReset = opt || null;
      toFeed({ cmd: 'wings_reset', value: opt || null });
      toFeed({ cmd: 'refresh' });
      return true;
    case 'toast-pos': case 'toast-min': case 'toast-test': return toast ? toast.menuAct(id, opt) : false;
    // (the open menu keeps its size until it closes; the value changes in place)
    case 'scale': saveCfg({ scale: stepped(opt, SCALE, cfg.scale) }); place(); return true;
    case 'text': saveCfg({ text: stepped(opt, TEXT, cfg.text) }); toPage(windowState()); return true;
    case 'lockshrink': saveCfg({ lockShrink: opt === 'on' }); place(); toPage(windowState()); return true;
    case 'opacity': setOpacity(Number(opt)); return true;
    case 'notice': consent.ask({ dir: __dirname, iconDir: ASSETS, title: NOTICE_TITLE, mode: 'view', zoom: baseZoom, near: gameAnchor }); return false;
    case 'agent': agentCard(); return false;
    case 'applog': logCard(); return false;
    case 'quit': app.quit(); return false;
    default: return false;
  }
}

function buildMenu() {                  // the tray's native menu, from the same items
  return ctxLib.toNative(menuItems(), menuAct);
}

// While a menu is up, and 300 ms after, the page ignores clicks (renderer.js blocked()).
let ctx = null;
// A material row's menu: what other kinds of orders add to it (채집 - 개발담당 2) -> ctxmenu items (ids 'gather-...'),
// and their act -> handled? (the 가공 · 제작 lines are order-ui.js's own)
// 채집 100 on a material row (gather.py via feed.py's mat_orders[name].gather, user 2026-11-29): one execute_gathering -
// the nearest spot, up to 100, 정령의 날개 5; greyed with why (a byproduct, fishing, no tool, the connector, someone
// else driving, the bag). A click goes through order-ui like 가공 / 제작: the consent card the first time, then the
// confirm card.
function matMenuItems(name, snap) {
  const g = snap && snap.mat_orders && snap.mat_orders[name] && snap.mat_orders[name].gather;
  if (!g) return [];
  const agreed = orderLib.agreed(cfg, 'gather');
  return [{ type: 'item', id: 'gather-100', icon: 'wing', label: g.label || '채집 100', value: `−${orderLib.COST}`, disabled: !!g.disabled,
    tip: g.why || ['가장 가까운 채집처로 걸어가 최대 100개 · 엉뚱한 곳이거나 가방 88%를 넘으면 멈춤',
      agreed ? '확인 카드가 먼저 뜹니다' : '처음이라 동의부터 묻습니다'].join(' · ') }];
}
function matMenuAct(id, opt, name) {                     // -> handled (the menu closes)
  if (id !== 'gather-100' || !orderUi) return false;
  orderUi.order({ what: 'gather', item: name });
  return true;
}

// the candidates past the overlay's first 3 (renderer.js +n): { src, rest: [{ key, name }] } -> "=이름" items
function candMenuItems(arg) {
  const rest = Array.isArray(arg && arg.rest) ? arg.rest.filter((c) => c && typeof c.key === 'string' && c.key) : [];
  return rest.map((c, i) => {
    const name = String(c.name || c.key);
    return { type: 'item', id: `cand-${i}`, label: `=${name}`, tip: `${name}와 같은 캐릭터 (기록 합치기)` };
  });
}
function candMenu(arg) {
  const src = arg && typeof arg.src === 'string' ? arg.src : '';
  const rest = Array.isArray(arg && arg.rest) ? arg.rest.filter((c) => c && typeof c.key === 'string' && c.key) : [];
  if (!src || !rest.length) return;
  popupMenu(() => candMenuItems({ rest }), (id) => {
    const c = rest[Number(String(id).replace(/^cand-/, ''))];
    if (c) toFeed({ cmd: 'merge', src, dst: c.key });
    return false;                                         // (closes)
  });
}

// the ☰ menu, or another one at the pointer (an item row's right-click - order-ui.js): build() -> items, act(id, opt) -> keep open?
function popupMenu(build = menuItems, act = menuAct) {
  if (!win || win.isDestroyed()) return;
  tipAnchor = null;
  placeTip();
  if (!ctx) ctx = ctxLib.create();
  const p = screen.getCursorScreenPoint();
  toPage({ type: 'menu', open: true });
  ctx.open({
    // (beside: where the menu goes when it fits neither above nor below - next to the overlay, away from the list)
    anchor: { x: p.x, y: p.y + 6, right: cfg.align === 'right', top: p.y - 6, up: !appMode && cfg.valign === 'bottom', beside: win.getBounds() },
    zoom, build, act,
    onClose: () => toPage({ type: 'menu', open: false }),
  });
}

// ----------------------------------------------------------------- the agent window (user 2026-12-02)
// shared/agent.js: always on, 127.0.0.1 + a token. What the overlay shows (the character, the wings, the week's rows),
// and its orders - 제작 · 가공 · 채집 through the same plan and run as the cards (order-ui.js planFor / runPlanned):
// a start needs a budget of at most a fifth of the wings (agent.js), the plan's wings within that budget, and the
// person's consent to that kind of order (needs_user otherwise). widget.py (data only, the overlay closed or not) stays.
const agentWin = require('./shared/agent');           // (agentLib is the ☰ AI 에이전트 연결 card)
let agentCh = null;
let noticeNow = 0;
const ORDER_KINDS = { craft: 'item', 제작: 'item', alter: 'alter', 가공: 'alter', 'mat-craft': 'mat-craft', 재료제작: 'mat-craft', gather: 'gather', 채집: 'gather' };
const plainRow = (r) => Object.fromEntries(Object.entries(r || {}).filter(([, v]) => v === null || ['string', 'number', 'boolean'].includes(typeof v)));
const agentSnap = () => (orderUi && orderUi.snapshot()) || null;
const orderReq = (a) => {
  const what = ORDER_KINDS[a.kind];
  if (!what) throw agentWin.fail('bad_args', `kind: ${Object.keys(ORDER_KINDS).join('|')}`);
  return { what, item: a.item, ...(what === 'alter' || what === 'mat-craft' ? { want: a.want || 'one' } : {}) };
};
function planText(p) {
  const n = p.n != null ? p.n : p.crafts;
  const calls = Math.max(1, p.calls || 1);
  return { ok: !!p.ok, item: p.item, count: n || 0, calls, wings: calls * orderLib.COST, wingsKnown: p.calls_known !== false, ...(p.why ? { why: p.why } : {}) };
}
const ORDER_ARGS = [
  { name: 'kind', required: true, enum: Object.keys(ORDER_KINDS), doc: 'craft(제작 — 납품 품목) | alter(가공) | mat-craft(재료 제작) | gather(채집)' },
  { name: 'item', required: true, doc: '품목 · 재료 이름(위젯 목록의 이름 그대로)' },
  { name: 'want', enum: ['one', 'max'], doc: '가공 · 재료 제작: one(1회, 기본) | max(최대)' },
];
const widgetCommands = () => [
  { name: 'status', kind: 'read', summary: '접속 캐릭터 · 정령의 날개 · 게임 연결 · 진행 중인 주문 · 다른 작업이 캐릭터를 잡고 있는지',
    handler: async () => {
      const s = agentSnap();
      if (!s) return { ready: false, why: '아직 게임을 한 번도 읽지 못함' };
      return { ready: true, char: plainRow(s.char), wings: s.wings, wingsToday: s.wings_spent_today, connector: s.connector, status: s.status, message: s.message || null,
        order: orderUi.running() ? plainRow(orderUi.running()) : null, driver: s.driver || null };
    } },
  { name: 'items', kind: 'read', summary: '이번 주 납품 품목 줄(위젯 목록과 같은 숫자)', args: [{ name: 'item', doc: '이 이름이 들어간 줄만' }],
    handler: async (a) => {
      const s = agentSnap();
      if (!s) throw agentWin.fail('not_now', '아직 게임을 한 번도 읽지 못함');
      return (s.items || []).filter((r) => !a.item || String(r.item).includes(a.item)).map(plainRow);
    } },
  { name: 'refresh', kind: 'free', summary: '게임을 지금 다시 읽기(무료 조회)', handler: async () => { toFeed({ cmd: 'refresh' }); return { asked: true }; } },
  { name: 'order', kind: 'read', summary: '진행 중인 주문(없으면 null)', handler: async () => (orderUi && orderUi.running() ? plainRow(orderUi.running()) : null) },
  { name: 'order.plan', kind: 'read', summary: '주문 계획: 몇 회 · 몇 번 호출 · 날개 몇 개(확인 카드의 숫자, 무료 조회)', args: ORDER_ARGS,
    handler: async (a) => planText(await orderUi.planFor(orderReq(a))) },
  { name: 'order.start', kind: 'paid', budgetArg: 'budget', summary: '주문 시작(제작 · 가공 · 채집) — 확인 카드 없이, 예산 안에서만',
    args: [...ORDER_ARGS, { name: 'budget', type: 'number', doc: '이 주문에 쓸 정령의 날개 최대 — 지금 잔액의 20% 이하, 계획의 날개 이상' }],
    notes: ['이 종류의 주문에 사람이 한 번 동의해 둬야 함(☰ 정령의 날개 소모 기능) — 아니면 needs_user', '날개 수를 미리 알 수 없는 주문(계획의 wingsKnown false)은 화면에서',
      '진행은 order / status로, 멈춤은 order.stop'],
    handler: async (a) => {
      const req = orderReq(a);
      const kind = orderUi.kindOf(req);
      if (!orderLib.agreed(cfg, kind)) throw agentWin.fail('needs_user', `${orderLib.KINDS[kind].label} 주문에 아직 동의하지 않았습니다 — 사람이 화면에서 한 번 동의해야 합니다`, { what: `orders-${kind}` });
      if (orderUi.running()) throw agentWin.fail('busy', '다른 주문이 진행 중입니다');
      const plan = await orderUi.planFor(req);
      const p = planText(plan);
      if (!plan.ok) throw agentWin.fail('not_now', plan.why || '할 수 없는 주문', { plan: p });
      if (!p.wingsKnown) throw agentWin.fail('not_now', '날개 수를 미리 알 수 없는 주문입니다 — 화면에서 직접 시작해 주세요', { plan: p });
      if (p.wings > a.budget) throw agentWin.fail('over_budget', `이 주문은 날개 ${p.wings}개가 듭니다 — 예산 ${a.budget}보다 많습니다`, { plan: p, budget: a.budget });
      return { started: true, ...orderUi.runPlanned(req, plan), wings: p.wings, budget: a.budget };
    } },
  { name: 'order.stop', kind: 'free', summary: '진행 중인 주문 멈춤(무료)', handler: async () => { toFeed({ cmd: 'order-stop' }); return { asked: true }; } },
];
function startAgent() {
  if (agentCh || ((SHOT || DEMO || FAKE_GAME) && !process.env.MOBINGI_AGENT_DIR)) return;
  agentCh = agentWin.create({
    app: 'scroll-widget', name: '주간 납품 위젯', version: app.getVersion(), dev: DEV,
    dir: process.env.MOBINGI_AGENT_DIR || path.join(app.getPath('appData'), 'mobingi-agent'),
    log: (level, src, msg, detail) => logLine(level, src, msg, detail), applog: appLog(),
    consent: () => (cfg.notice || 0) >= noticeNow || !!(SHOT || DEMO || FAKE_GAME),
    show: () => setShow(cfg.show === 'hidden' ? (cfg.showBefore || 'always') : cfg.show), hide: () => setShow('hidden'),
    updates: uui, wings: async () => { const s = agentSnap(); return s && Number.isFinite(s.wings) ? s.wings : NaN; },
    commands: widgetCommands(),
  });
  agentCh.start();
}

function setShow(v) {
  if (v === 'hidden' && cfg.show !== 'hidden') saveCfg({ showBefore: cfg.show });   // the tray click goes back to it
  saveCfg({ show: v });
  // asked to show while hidden for want of a game (the tray, a second start, ☰ 표시 from the tray): a plain
  // window until the game window comes or goes (nogame.js)
  if (v !== 'hidden' && noGame) noGame.reveal();
  updateVisibility();
  updateTray();
}
// the tray icon's click: show what is hidden (by the user or for want of a game), else hide
function trayClick() {
  if (cfg.show === 'hidden') setShow(cfg.showBefore || 'always');
  else if (autoHidden()) setShow(cfg.show);
  else setShow('hidden');
}

// A short warning in the bubble under the ☰ (the "새 버전" pill's place; user 2026-11-28 - autostart.js onFail),
// kept until the window shows: a start at login may be hidden for want of a game
let pendingBubble = null;
function bubble(text, sec = 10) {
  pendingBubble = { type: 'update-toast', text, level: 'warn', sec };
  flushBubble();
}
function flushBubble() {
  if (!pendingBubble || !win || win.isDestroyed() || !win.isVisible() || win.webContents.isLoading()) return;
  toPage(pendingBubble);
  pendingBubble = null;
}

function setOpacity(o) {
  saveCfg({ opacity: o });
  if (win && !appMode) win.setOpacity(o);   // applies to the overlay; window-app mode stays solid
}

// --------------------------------------------------------------------- window

function createWindow() {
  win = new BrowserWindow({
    width: cfg.width, height,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    resizable: false,
    focusable: false,          // never take keyboard focus away from the game
    skipTaskbar: true,
    alwaysOnTop: true,
    title: '주간 납품',
    icon: path.join(ASSETS, 'tray@2x.png'),   // taskbar, in window-app mode
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setIgnoreMouseEvents(true);
  win.setOpacity(cfg.opacity || 1);
  // The toast and tooltip windows are helpers: when the overlay goes (☰ 종료, a close
  // message from outside), the whole app goes - otherwise they keep the process alive
  // and the next launch finds "already running" and quits.
  win.on('closed', () => { win = null; app.quit(); });
  win.on('moved', () => { if (appMode && !isDragging()) { const b = win.getBounds(); saveCfg({ appPos: { x: b.x, y: b.y } }); } });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.webContents.on('did-finish-load', () => {
    win.webContents.setZoomFactor(zoom);
    toPage(windowState());
    toPage({ type: 'mode', app: appMode });
    if (AS_ADDON) toPage({ type: 'icons', base: `${pathToFileURL(addonHome('icons')).href}/` });   // (the glyphs: an add-on's data)
    barsOn = false;                    // a (re)loaded page starts with the size bars hidden
    room = undefined;                  // a reloaded page has to hear the room again
    lastProblems = '';
    pushProblems();
    toFeed({ cmd: 'refresh' });
    place();
    if (uui) uui.pageState();
    // an update waits for this, else it rolls back (a developer's copy takes none: it leaves the file alone)
    if (!DEV) updater.markHealthy(path.join(app.getPath('userData'), 'update-ok.json'), VERSION);
  });
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
  trayUi = trayState.create({ tray, dir: ASSETS, name: '주간 납품 위젯' });
  updateTray();
  tray.on('click', trayClick);
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
}

ipcMain.on('cmd', (_e, obj) => toFeed(obj));

ipcMain.on('ui', (_e, action, arg) => {
  if (!win || win.isDestroyed()) return;
  if (action === 'hits') {
    // Over a button, badge or the open panel: take clicks; elsewhere they go to the game
    // (hitpoll.js, from the cursor). The page's own 'hover' reports are not used any more -
    // they only came while forwarded mouse moves did. A plain window always takes clicks.
    if (hits) hits.setRects(arg);
  } else if (action === 'near') {
    if (hits) hits.setNear(arg);       // what is drawn + the size bars' strips: the bars show there
  } else if (action === 'keep') {
    if (hits) hits.setKeep(arg);       // the whole area: once shown, the bars stay while the pointer is in it
  } else if (action === 'tip') {
    // hide, draw the new content off screen, show once it has been measured
    tipAnchor = arg ? arg.rect : null;
    tipReady = false;
    placeTip();
    if (arg && tipWin && !tipWin.isDestroyed()) {
      tipSeq += 1;
      tipWin.webContents.send('feed', { type: 'tip', model: arg.model, seq: tipSeq, text: cfg.text / 100 });
    }
  } else if (action === 'tip-more') {
    if (tipWin && !tipWin.isDestroyed()) tipWin.webContents.send('feed', { type: 'tip-more' });
  } else if (action === 'menu') {
    tipAnchor = null;
    placeTip();
    popupMenu();
  } else if (action === 'drag-start') {
    tipAnchor = null;
    placeTip();
    if (dock) dock.start();
  } else if (action === 'drag-end' || action === 'drop') {
    if (dock) dock.end();
  } else if (action === 'focus') {
    // Only while a name is being typed: take keyboard focus, then give it back.
    typing = !!arg;
    if (arg) {
      win.setFocusable(true);
      win.setIgnoreMouseEvents(false);
      win.focus();
    } else if (!appMode) {
      win.setFocusable(false);
      win.setIgnoreMouseEvents(true);
      interactive = false;
      raise();
    }
  } else if (action === 'height') {
    const h = Math.max(30, Math.ceil(Number(arg) || 0));   // CSS px; place() applies the zoom
    if (h !== height) { height = h; place(); }
  } else if (action === 'store-bought') {
    // 창고 tab: 합금강괴 · 상급 옷감 · 상급 가죽 bought at the auction - on / off, kept in the settings (1.11.1 ignores it)
    const s = new Set(Array.isArray(cfg.storeBought) ? cfg.storeBought : []);
    if (s.has(arg)) s.delete(arg); else s.add(String(arg));
    saveCfg({ storeBought: [...s] });
    toFeed({ cmd: 'store-bought', items: [...s] });
  } else if (action === 'row-menu') {
    // an item row's right-click: 게임 내 지시's menu at the pointer (제작: its consent card the first time)
    if (orderUi && !(ctx && ctx.isOpen())) orderUi.rowMenuFor(String(arg || ''));
  } else if (action === 'cand-menu') {
    // a new fingerprint's candidates past the first 3 (user 2026-12-13): the ☰'s menu (the same ctx - restack knows
    // it), "=이름" each, a pick merges as the row's buttons do
    if (!(ctx && ctx.isOpen())) candMenu(arg);
  } else if (action === 'mat-menu') {
    // a material row's right-click (창고 · 계정 재료): 가공 · 제작 1회 / 최대, and 채집 (matMenuItems)
    if (orderUi && !(ctx && ctx.isOpen())) orderUi.matMenuFor(String(arg || ''));
  } else if (action === 'update-open') {
    if (uui) uui.show();                // the band's "새로운 업데이트가 있습니다!" pill
  } else if (action === 'expanded') {
    saveCfg({ expanded: !!arg });
  } else if (action === 'height-drag') {
    // the height bar, arg = { on, base, min } (CSS px): followed here (dock.heightStart) - with the
    // content at the area's bottom the bar is on its top, and the window's top moves with the cursor
    if (arg && arg.on) {
      sizing = true;                   // keep taking the mouse meanwhile
      tipAnchor = null;
      placeTip();
      const g = !appMode && gameRectDip();
      if (dock) {
        dock.heightStart({
          up: !!g && cfg.valign === 'bottom', zoom, base: Math.round(Number(arg.base) || 0),
          min: Math.max(40, Math.round(Number(arg.min) || 120)), max: g ? dockLib.areaRect(g, cfg, zoom).room : 4000,
          onHeight: (h, done, moved) => {
            if (moved) { cfg.maxH = h; place(); }         // live; kept when let go
            if (done) { sizing = false; if (moved) saveCfg({ maxH: h }); showBars(hits ? hits.isNear() : false); }
          },
        });
      }
    } else if (dock) dock.heightEnd();
    showBars(hits ? hits.isNear() : false);
  } else if (action === 'width-drag') {
    // the side bar: arg = { on, min (CSS px the header needs) }
    sizing = !!(arg && arg.on);
    widthDrag(!!(arg && arg.on), arg && arg.min, arg && arg.edge);
    showBars(hits ? hits.isNear() : false);
  } else if (action === 'width-reset') {
    saveCfg({ width: DEFAULTS.width });
    place();
    toPage({ type: 'width', width: cfg.width, live: false });
  } else if (action === 'maxh') {
    // double-click on the height bar: null = to the game window's edge (no limit as a plain window)
    saveCfg({ maxH: arg == null ? null : Math.max(80, Math.round(Number(arg) || 0)) });
    place();
  }
});

// No page of this program navigates or opens a window by itself (as in 망호 스캐너 1.8.1): a link or a
// dropped file must not turn the overlay, the menu or a notice into a web page
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-navigate', (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
});

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // started again by hand: show it (also when hidden for want of a game); the login start of a copy already
  // running (autostart.js) changes nothing
  app.on('second-instance', (_e, argv) => { if (!autostartLib.quiet(argv)) setShow(cfg.show === 'hidden' ? (cfg.showBefore || 'always') : cfg.show); });
  app.whenReady().then(async () => {
    cfg = loadCfg();
    if (cfgOlder) saveCfg({});
    uui = makeUpdateUi();
    if (process.env.MOBINGI_UPDATE_SELFTEST) { await uui.selfTest(process.env.MOBINGI_UPDATE_SELFTEST); return; }
    logLine('info', '위젯', `시작 · ${VERSION}`);
    const noticeV = consent.noticeVersion(__dirname);
    noticeNow = noticeV;
    // (a test run over a stand-in game - FAKE_GAME, own settings folder - never puts the notice on the screen)
    if (!SHOT && !DEMO && !FAKE_GAME && (cfg.notice || 0) < noticeV) {
      // first run, or this version's notice is newer than the agreed one (e.g. files put over
      // by hand): ask before anything starts; with the old version kept aside, offer going back
      const guard = !fs.existsSync(path.join(ROOT, '.git')) && uui.hasPrevious();
      // started fine (an update waiting on update-ok.json must not roll back while the notice is read)
      const onShown = () => { if (!DEV) updater.markHealthy(path.join(app.getPath('userData'), 'update-ok.json'), VERSION); };
      // seen: an agreement to an older edition -> what changed since is marked, 달라진 점만 보기 (notice.js)
      const answer = await consent.ask({ dir: __dirname, iconDir: ASSETS, title: NOTICE_TITLE, mode: guard ? 'guard' : 'ask', onShown, zoom: cfg.scale / 100, near: gameAnchor, seen: cfg.notice || 0 });
      if (answer === 'rollback') { uui.rollback(); return; }
      if (answer !== true) { app.quit(); return; }
      saveCfg({ notice: noticeV, noticeAt: new Date().toISOString(), noticeDeclined: null });
    }
    // 부팅 시 자동 실행 (autostart.js): only an installed copy (no .git) writes the login item - the source copy
    // shares this settings file with it; electron.exe is started with this folder (the login runs elsewhere
    // than here). The folder goes bare: Electron quotes every argument itself (AddQuoteForArg) - quoted here as
    // well, the started program saw the quotes as part of the path and could not find the app. Every start
    // puts the entry right.
    autostart = autostartLib.create({
      name: 'mobingi-scroll-widget', installed: () => !fs.existsSync(path.join(ROOT, '.git')),
      exe: () => process.execPath, args: () => [ROOT],
      want: () => cfg.autostart === true, save: (on) => saveCfg({ autostart: on }),
      onFail: (_kind, text) => bubble(text),     // a write that did not stick (read back)
      login: { get: (o) => app.getLoginItemSettings(o), set: (o) => app.setLoginItemSettings(o) },
    });
    const testRun = !!(SHOT || DEMO || FAKE_GAME || DUMP);
    if (!testRun) autostart.sync();
    // started at login (or again after an update made while hidden): with 숨김, hidden from the first moment
    // until the game window shows; started by hand: a plain window if there is no game (nogame.js)
    noGame = makeNoGame(!testRun && autostartLib.quiet(process.argv));
    createTray();
    createWindow();
    starting = false;                  // from here, closing the last window quits
    toast = toastLib.create({
      under: raiseDialogs,               // (dialogs > toasts - user 2026-11-30)
      title: '주간 납품 알림', source: '위젯',
      settings: () => cfg.toast, save: (p) => saveCfg({ toast: { ...cfg.toast, ...p } }),
      gameRect: gameRectDip, gameVisible, zoom: () => baseZoom, always: !!SHOT,
      onLog: (id) => logCard(id),            // a 🪶 toast clicked: 앱 로그 at its entry
    });
    // 게임 내 지시 (order-ui.js): a consent asked the first time each kind is used; its cards read at the update window's size
    orderUi = orderLib.create({
      cfg: () => cfg, saveCfg, toFeed, toPage, notify, zoom: () => baseZoom, near: gameAnchor,
      openMenu: (build, act) => popupMenu(build, act), title: '주간 납품 위젯',
      matExtra: (name, snap) => matMenuItems(name, snap), matExtraAct: (id, opt, name) => matMenuAct(id, opt, name),
    });
    startAgent();                      // (its orders go through orderUi)
    createTipWindow();
    // 잠금 (lock.js): off the list 3 s -> dimmed, the mouse passes; shake on it to unlock
    lock = lockLib.create({
      win, zoom: () => zoom, ipc: ipcMain, toPage,
      enabled: () => cfg.lock === true, save: (on) => saveCfg({ lock: on }),
      appMode: () => appMode,
      blocked: () => !!(ctx && ctx.isOpen()) || isDragging() || sizing || typing,
      onState: () => { if (cfg.lockShrink) { place(); toPage(windowState()); } },   // 잠금 때 작게 - at once (no fade: 2026-11-28)
      opacity: () => cfg.opacity || 1, side: () => (cfg.align === 'right' ? 'right' : 'left'),
    });
    // click-through from the cursor position (hitpoll.js) - not from forwarded mouse moves, which
    // stop while the game (run as administrator) is in front
    hits = hitpoll.create({
      win, zoom: () => zoom,
      sample: (p) => lock.sample(p), locked: () => lock.locked(),
      hold: () => isDragging() || sizing || typing || appMode,
      onNear: showBars,
      get: () => interactive,
      set: (on) => {
        interactive = on;
        win.setIgnoreMouseEvents(!on);
        if (!on) {
          toPage({ type: 'hover-reset' });
          if (tipAnchor) { tipAnchor = null; placeTip(); }
        }
      },
    });
    dock = dockLib.create({
      win, name: DEMO ? 'scroll-widget-demo' : FAKE_GAME ? 'scroll-widget-test' : 'scroll-widget', title: '주간 납품 위젯',
      gameRect: gameRectDip, appMode: () => appMode, valign: () => cfg.valign, dock: () => cfg.dock,
      cursor: () => screen.getCursorScreenPoint(),
      onState: (s) => toPage({ type: 'movemode', ...s }),
      onDrop, keys: dragKeys, onCancel: afterCancel, refocus,     // (a release over the game; Esc - user 2026-12-01)
    });
    if (DEMO) { setTimeout(demoShots, 1500); return; }
    if (FAKE_GAME) {
      game = { found: true, rect: FAKE_GAME.split(',').map(Number), minimized: false, front: 'game' };
      checkMode();
      place();
      // what the test reads back: the window, the game window (DIP), the zoom, the page
      setTimeout(async () => {
        const page = await win.webContents.executeJavaScript(
          "({ body: document.body.className, vh: innerHeight, dpr: devicePixelRatio, root: document.getElementById('root').getBoundingClientRect().toJSON() })").catch(() => null);
        fs.writeFileSync(path.join(app.getPath('userData'), 'area-test.json'), JSON.stringify({ bounds: win.getBounds(), game: gameRectDip(), zoom, pageZoom: win.webContents.getZoomFactor(), cfg, page }));
      }, 2500);
      return;
    }
    if (!SHOT) registerData();          // (where the records are, for agents - widget.py where)
    startFeed();
    if (hostApi()) setInterval(syncCli, CLI_POLL_MS);   // the host's 커넥터 위치 may change while we run
    if (!SHOT) {
      uui.start();
      setTimeout(() => uui.afterStart(), 4000);      // "x.y.z로 업데이트됨" / "되돌렸습니다" once the toasts are up
      if (!fs.existsSync(path.join(ROOT, '.git'))) setTimeout(() => updater.cleanup(stageRoot(), VERSION), 90 * 1000);
    }
    setInterval(() => zorder.arrange(raise), 2000);          // (only what is out of place moves - no flicker)
    setInterval(pushProblems, 5000);   // notices a stalled feed even when nothing arrives
    setInterval(checkMode, 1000);      // notices the game window staying gone
    setInterval(() => {               // tooltip gone the moment the pointer is off the overlay
      if (!tipAnchor || !win || win.isDestroyed()) return;
      const p = screen.getCursorScreenPoint();
      const b = win.getBounds();
      if (p.x < b.x || p.y < b.y || p.x >= b.x + b.width || p.y >= b.y + b.height) {
        tipAnchor = null;
        placeTip();
      }
    }, 100);
  });
  app.on('before-quit', () => {
    if (agentCh) agentCh.stop();
    quitting = true;
    if (applog) applog.close();          // the repeat counts still in memory
    if (feed) {
      try { feed.stdin.end(); } catch { /* already gone */ }
      setTimeout(() => { try { feed && feed.kill(); } catch { /* gone */ } }, 1500);
    }
  });
  app.on('window-all-closed', () => { if (!starting && !BrowserWindow.getAllWindows().length) app.quit(); });
}
