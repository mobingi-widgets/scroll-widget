// 앱 로그 (2026-11-29), offscreen, a temp log and stand-ins for the clipboard and the folder opener (never the user's):
// the card (src/shared/applog-ui.js + applog.html) lists the entries newest first - time · 정보/경고/오류 · where · what,
// ×N for a repeat, 개발 사본 marked; a click opens an entry's full text; open(id) (a 🪶 toast) comes with that entry
// open and marked; 복사 copies the log's text (the user name hidden) and says 복사됨; 로그 폴더 열기 opens the log
// folder; a long list scrolls inside a card held to the screen, its buttons in view; Esc closes. The toast page: a
// notice with a log entry ends in 🪶, a click on it (past its grace) asks for that entry; one without has none.
// Pictures: <MOBINGI_TEST_OUT>/applog/applog-card.png, toast-quill.png. Same file in both overlays.
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { SHARED, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('applog');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (wc, code) => wc.executeJavaScript(code);

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'applog-page-'));
  try {
    const applog = require(path.join(SHARED, 'applog.js'));
    let clock = new Date(2026, 10, 29, 20, 0, 0).getTime();
    const log = applog.create({ dir: path.join(tmp, 'logs'), app: 'test-app', version: '9.9.9', dev: true, now: () => clock, home: 'C:\\Users\\데모사용자', user: '데모사용자' });
    log.log('info', '앱', '시작 · 9.9.9');
    clock += 60000;
    const off = log.log('warn', '게임 연결', '게임과의 연결이 끊겼습니다', '2분째 · get_quests -> exit 5 (C:\\Users\\데모사용자\\AppData\\x)');
    for (let i = 0; i < 5; i++) { clock += 5000; log.log('error', '갤러리', '갤러리를 읽지 못했습니다', 'HTTP 503'); }
    const copied = [];
    const opened = [];
    const a = screen.getPrimaryDisplay().workArea;
    const game = { x: a.x + 40, y: a.y + 30, width: Math.min(1280, a.width - 80), height: Math.min(720, a.height - 60) };
    const ui = require(path.join(SHARED, 'applog-ui.js')).create({ log, title: '시험', zoom: () => 1, near: () => game, avoid: () => [],
      clipboard: { writeText: (s) => copied.push(s) }, shell: { openPath: (p) => { opened.push(p); return Promise.resolve(''); } } });
    const up = async () => {
      for (const t0 = Date.now(); Date.now() - t0 < 6000; await wait(50)) {
        const w = ui.window();
        if (w && !w.webContents.isLoading() && w.webContents.getURL().endsWith('applog.html')) { await wait(500); return w; }
      }
      return null;
    };
    ui.open();
    const w = await up();
    t.check('☰ → 앱 로그 보기: the card loads (src/shared/applog.html)', !!w);
    if (!w) throw new Error('no card');
    const wc = w.webContents;
    const rows = await js(wc, `[...document.querySelectorAll('.e')].map((r) => ({ when: r.querySelector('.when').textContent, lv: r.querySelector('.lv').textContent,
      src: r.querySelector('.src').textContent, msg: r.querySelector('.msg').textContent, rep: (r.querySelector('.rep') || {}).textContent || '', dev: !!r.querySelector('.dev') }))`);
    t.check('three entries, newest first: the repeat ×5, the drop, the start', rows.length === 3 && rows[0].msg === '갤러리를 읽지 못했습니다' && rows[0].rep === '×5'
      && rows[1].msg === '게임과의 연결이 끊겼습니다' && rows[2].msg === '시작 · 9.9.9', JSON.stringify(rows));
    t.check('...time (MM-DD HH:MM) · 오류/경고/정보 · where; a developer\'s copy marked', rows[1].when === '11-29 20:01' && rows.map((r) => r.lv).join() === '오류,경고,정보'
      && rows[1].src === '게임 연결' && rows.every((r) => r.dev), JSON.stringify(rows));
    t.check('the lead line: 🪶 · 30일 · ~', /🪶/.test(await js(wc, "document.getElementById('lead').textContent")) && /30일/.test(await js(wc, "document.getElementById('lead').textContent")));
    t.check('buttons: 로그 폴더 열기 · 닫기 · 복사', JSON.stringify(await js(wc, "[...document.querySelectorAll('#row button')].map((b) => b.textContent)")) === '["로그 폴더 열기","닫기","복사"]');
    t.check('closed: no full text shown', await js(wc, "[...document.querySelectorAll('.more')].every((m) => getComputedStyle(m).display === 'none')"));
    await js(wc, "document.querySelectorAll('.e .line')[1].click()");
    await wait(150);
    const more = await js(wc, "(() => { const m = document.querySelectorAll('.e')[1].querySelector('.more'); return { shown: getComputedStyle(m).display !== 'none', text: m.textContent, select: getComputedStyle(m).userSelect }; })()");
    t.check('a click opens its full text - the user name hidden, selectable', more.shown && more.text.includes('exit 5 (~\\AppData\\x)') && !more.text.includes('데모사용자') && more.select === 'text', JSON.stringify(more));
    await js(wc, "document.querySelectorAll('.e .line')[0].click()");
    await wait(150);
    t.check('...a repeat says how many, first and last', /5번 · 처음 2026-11-29 20:01:05 · 마지막 2026-11-29 20:01:25/.test(await js(wc, "document.querySelectorAll('.e')[0].querySelector('.more').textContent")));
    fs.writeFileSync(path.join(out, 'applog-card.png'), (await wc.capturePage()).toPNG());
    // a 🪶 toast: open(id)
    await js(wc, "document.querySelectorAll('.e.open .line').forEach((l) => l.click())");
    ui.open(off.id);
    await wait(400);
    const f = await js(wc, `(() => { const r = document.querySelector('.e[data-id="${off.id}"]'); return { focus: r.classList.contains('focus'), open: r.classList.contains('open') }; })()`);
    t.check('open(id) (a 🪶 toast clicked): that entry open and marked', f.focus && f.open, JSON.stringify(f));
    t.check('...the same card (not a second one)', ui.window() === w);
    await js(wc, "document.getElementById('copy').click()");
    await wait(250);
    t.check('복사: the log\'s text (app, version, 개발 사본, each line) - the user name hidden', copied.length === 1 && copied[0].startsWith('test-app 9.9.9 (개발 사본) · 앱 로그')
      && copied[0].includes('갤러리를 읽지 못했습니다 ×5') && !copied[0].includes('데모사용자'), copied[0]);
    t.check('...says 복사됨', await js(wc, "document.getElementById('copy').textContent") === '복사됨');
    await js(wc, "document.getElementById('folder').click()");
    await wait(200);
    t.check('로그 폴더 열기: the log folder', opened.length === 1 && opened[0] === log.dir, JSON.stringify(opened));
    // a long list: the card is held to the screen, the list scrolls, the buttons stay
    for (let i = 0; i < 150; i++) { clock += 1000; log.log('warn', '시험', `줄 ${i}`, `자세히 ${i}`); }
    ui.open();
    await wait(800);
    const long = await js(wc, `(() => { const l = document.getElementById('list'); const b = document.getElementById('row').getBoundingClientRect();
      return { rows: document.querySelectorAll('.e').length, scrolls: l.scrollHeight > l.clientHeight + 1, buttonsIn: b.bottom <= innerHeight }; })()`);
    // (the card, not the window: the window has the shadow's transparent margin round it - cardwin.js)
    const area = screen.getDisplayMatching(w.getBounds()).workArea;
    const card = require(path.join(SHARED, 'cardwin.js')).toCard(w.getBounds(), 1);
    t.check('a long list (153): the card within the screen, the list scrolls, the buttons in view', long.rows === 153 && long.scrolls && long.buttonsIn
      && card.y >= area.y && card.y + card.height <= area.y + area.height, JSON.stringify({ long, card, area }));
    js(wc, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await wait(400);
    t.check('Esc closes it', ui.window() === null && ui.keepTop() === false);
    log.close();

    // ---- the toast page: 🪶 and its click
    const asked = [];
    ipcMain.on('toastui', (_e, action, arg) => { if (action === 'log') asked.push(arg); });
    const tw = new BrowserWindow({ width: 420, height: 160, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
      webPreferences: { offscreen: true, preload: path.join(SHARED, 'toast-preload.js'), contextIsolation: true, sandbox: true } });
    await tw.loadFile(path.join(SHARED, 'toast.html'));
    tw.webContents.send('toast-feed', { type: 'toast', text: '게임과의 연결이 끊겼습니다', level: 'warn', sec: 60, log: off.id });
    tw.webContents.send('toast-feed', { type: 'toast', text: '최신 버전입니다', level: 'info', sec: 60 });
    await wait(600);
    const q = await js(tw.webContents, `[...document.querySelectorAll('.toast')].map((e) => ({ text: e.querySelector('.text').textContent, quill: !!e.querySelector('.quill'),
      last: e.querySelector('.text').lastElementChild && e.querySelector('.text .quill') ? e.querySelector('.text .quill').nextElementSibling.className : '' }))`);
    t.check('a toast with a log entry ends in 🪶 (before its ×N); one without has none',
      q.length === 2 && q[0].quill && q[0].text.startsWith('게임과의 연결이 끊겼습니다🪶') && q[0].last === 'count' && !q[1].quill, JSON.stringify(q));
    fs.writeFileSync(path.join(out, 'toast-quill.png'), (await tw.webContents.capturePage()).toPNG());
    await js(tw.webContents, "document.querySelectorAll('.toast')[0].click()");
    await wait(300);
    t.check('a click on it (past its grace) asks for that entry, and it closes', asked.length === 1 && asked[0] === off.id
      && await js(tw.webContents, "document.querySelectorAll('.toast').length") <= 2, JSON.stringify(asked));
    await js(tw.webContents, "document.querySelectorAll('.toast')[document.querySelectorAll('.toast').length - 1].click()");
    await wait(300);
    t.check('...a click on one without: no entry asked for', asked.length === 1);
    tw.destroy();
  } catch (e) {
    t.fail('exception', e);
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  app.exit(t.done() ? 0 : 1);
});
