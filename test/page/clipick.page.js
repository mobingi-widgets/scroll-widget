// The CLI not found (2026-12-06): the ☰ menu as main.js builds it with the feed saying connector "noexe" - the real
// problems() puts "⚠ AI 커넥터를 찾지 못했습니다" on top as a red clickable line (cli-pick, hint "눌러서 커넥터 위치 지정"),
// not also "게임과의 연결이 끊겼습니다"; "커넥터 위치 지정…" is there always, its hint "지정: <path>" only once one is picked -
// in the host (globalThis.__mobingiHost) the host's path, not this app's own; the toast that goes with the problem. Drawn offscreen in the real menu / toast pages (pictures in the suite's out folder).
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { ROOT: dir, PKG, out: OUTDIR } = require('../lib/env');
const { load } = require('../lib/extract');
const t = require('../lib/check')();

const out = OUTDIR('clipick');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const PICKED = 'X:\\Games\\MabinogiMobile\\MabinogiMobile_CLI.exe';

function items(cliPath) {
  const now = Date.now();
  const cfg = { show: 'always', opacity: 1, scale: 100, text: 100, lockShrink: false, noGame: 'hide', toast: { on: true, pos: 'top', min: 'info' }, cliPath };
  const toast = require(path.join(dir, 'src', 'shared', 'toast-ui.js')).create({ dir, title: 'x', source: 'x', settings: () => cfg.toast, save: () => {},
    gameRect: () => null, gameVisible: () => false, zoom: () => 1, always: true });
  const uui = require(path.join(dir, 'src', 'shared', 'update-ui.js')).create({
    dir, repo: PKG.name, app: PKG.name, version: PKG.version, title: 'x', userData: fs.mkdtempSync(path.join(os.tmpdir(), 'clipick-test-')),
    canInstall: () => false, cfg: () => cfg, saveCfg: () => {}, near: () => null, page: () => {}, quit: () => {}, zoom: () => 1,
  });
  Object.assign(uui.state(), { info: { available: false }, at: now - 60000, error: '' });
  const autostart = require(path.join(dir, 'src', 'shared', 'autostart.js')).create({ name: 'test', installed: () => true, exe: () => 'x.exe', want: () => false,
    save: () => {}, login: { get: () => ({ launchItems: [] }), set: () => {} } });
  const sync = { week: '2026-12-03', status: 'offline', offSince: now / 1000 - 300, t: now / 1000 - 5, char: null, feedDead: false, wingsReset: null,
    connector: 'noexe', message: 'get_quests -> MabinogiMobile_CLI.exe를 찾지 못함' };
  const stand = { cfg, toast, uui, autostart, orderUi: null, lock: { topItems: () => [] }, appMode: false, sync, game: { found: true }, autoHidden: () => false, STALE_SEC: 90 };
  const { api } = load(path.join(dir, 'src', 'main.js'), ['ago', 'SCALE', 'TEXT', 'OFFLINE_GRACE_SEC', 'CONNECTOR_GRACE_SEC', 'NOEXE_PROBLEM', 'NOEXE_TOAST', 'NOEXE_TIP', 'problems', ...(require('fs').readFileSync(path.join(dir, 'src', 'main.js'), 'utf8').includes('const pickedCli') ? ['hostApi', 'pickedCli'] : []), 'menuItems'], stand);
  return { list: api.menuItems(), problem: api.NOEXE_PROBLEM, toastText: api.NOEXE_TOAST };
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    const { list, problem, toastText } = items(undefined);
    const probs = list.filter((it) => /^⚠/.test(it.label || ''));
    t.check('one problem line: "⚠ AI 커넥터를 찾지 못했습니다", red (warn), clickable (cli-pick), hint "눌러서 커넥터 위치 지정"',
      probs.length === 1 && probs[0].label === '⚠ AI 커넥터를 찾지 못했습니다' && problem === 'AI 커넥터를 찾지 못했습니다' && probs[0].type === 'item'
      && probs[0].id === 'cli-pick' && probs[0].warn === true && probs[0].tip === '눌러서 커넥터 위치 지정', JSON.stringify(probs));
    t.check('the toast keeps where to go: "AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…"', toastText === 'AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…', toastText);
    const HOST = 'Y:\\Host\\MabinogiMobile_CLI.exe';
    globalThis.__mobingiHost = { contract: 1, cli: { path: () => HOST, pick: async () => ({ picked: false, path: HOST }) } };
    const inHost = items(PICKED).list.find((it) => it.label === '커넥터 위치 지정…');
    delete globalThis.__mobingiHost;
    t.check('in the host: the hint is the host\'s path, not this app\'s own', inHost && inHost.tip === `지정: ${HOST}`, JSON.stringify(inHost));
    const pickItem = list.find((it) => it.label === '커넥터 위치 지정…');
    t.check('"커넥터 위치 지정…" right under 지금 새로고침, no hint while nothing is picked',
      pickItem && pickItem.id === 'cli-pick' && !pickItem.tip && list[list.indexOf(pickItem) - 1].id === 'refresh', JSON.stringify(pickItem));
    const picked = items(PICKED).list.find((it) => it.label === '커넥터 위치 지정…');
    t.check('picked: its hint "지정: <path>"', picked && picked.tip === `지정: ${PICKED}`, JSON.stringify(picked));

    // ---- the menu page
    const W = 450;
    const w = new BrowserWindow({ width: W, height: 900, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(__dirname, '..', 'lib', 'menu-preload.js'), contextIsolation: true } });
    const picks = [];
    ipcMain.on('pick', (_e, id, opt) => picks.push(opt ? `${id}:${opt}` : id));
    ipcMain.on('h', () => {});
    await w.loadFile(path.join(dir, 'src', 'shared', 'menu.html'));
    const js = (c) => w.webContents.executeJavaScript(c);
    const show = async (its) => { w.webContents.send('items', its); await wait(300); };
    const k = W / await js('innerWidth');
    const at = async (sel) => {
      const p = await js(`(() => { const e = ${sel}; if (!e) return null; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
      return p && { x: Math.round(p.x * k), y: Math.round(p.y * k) };
    };
    const move = (p) => w.webContents.sendInputEvent({ type: 'mouseMove', x: p.x, y: p.y });
    const rowOf = (text) => `[...document.querySelectorAll('.row')].find((e) => e.textContent.trim() === ${JSON.stringify(text)})`;
    const shot = async (name) => fs.writeFileSync(path.join(out, name), (await w.webContents.capturePage()).toPNG());

    await show(list);
    await shot('menu-noexe.png');
    const p = await at(rowOf(`⚠ ${problem}`));
    t.check('the problem line is drawn', !!p);
    for (const type of ['mouseDown', 'mouseUp']) w.webContents.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1 });
    await wait(150);
    t.check('a click on the problem line picks cli-pick', picks.includes('cli-pick'), picks.join());

    await show(items(PICKED).list);
    move(await at(rowOf('커넥터 위치 지정…')));
    await wait(200);
    const hint = await js("document.getElementById('hint').textContent");
    t.check('hover 커넥터 위치 지정… (picked): the hint shows the path', hint === `지정: ${PICKED}`, hint);
    await shot('menu-picked-hint.png');
    w.destroy();

    // ---- the toast that goes with it (pushProblems: level warn, by 위젯, 🪶 = its entry in 앱 로그)
    const tw = new BrowserWindow({ width: 420, height: 160, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      webPreferences: { offscreen: true, preload: path.join(dir, 'src', 'shared', 'toast-preload.js'), contextIsolation: true, sandbox: true } });
    await tw.loadFile(path.join(dir, 'src', 'shared', 'toast.html'));
    tw.webContents.send('toast-feed', { type: 'toast', text: toastText, level: 'warn', by: '위젯', log: 'e1' });
    await wait(500);
    const txt = await tw.webContents.executeJavaScript("document.querySelector('#stack .toast') ? document.querySelector('#stack .toast').textContent : ''");
    t.check('the toast: "… · ☰ → 커넥터 위치 지정…" with 🪶', txt.includes(toastText) && toastText.includes('☰ →') && txt.includes('🪶'), txt);
    fs.writeFileSync(path.join(out, 'toast-noexe.png'), (await tw.webContents.capturePage()).toPNG());
    tw.webContents.send('toast-feed', { type: 'toast', text: 'MabinogiMobile_CLI.exe를 골라 주세요', level: 'warn', by: '위젯' });
    await wait(500);
    fs.writeFileSync(path.join(out, 'toast-wrongfile.png'), (await tw.webContents.capturePage()).toPNG());
    tw.destroy();
    console.log(`pictures: ${out}`);
  } catch (e) {
    t.fail('exception', e);
  }
  app.exit(t.done() ? 0 : 1);
});
