// ☰ → AI 에이전트 연결 (2026-11-29) in the real program, offscreen: src/main.js in test/lib/sandbox.js (as windows.page.js).
// The ☰ bar has its button (the agent picture, right after 부팅 시 자동 실행, its hint the name); a click on it opens the card
// (src/agent.html), whose text is this copy's own path to src/widget.py with `capabilities`; picked again (the tray's
// line is the same id) it stays one card; the overlay's 2 s raise (keepTop) leaves it be. No 복사하기 here - that is
// the user's own clipboard: agentcard.page.js has the card itself, with a stand-in.
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { ROOT, SRC } = require('../lib/env');
const t = require('../lib/check')();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'mobingi-windows-'));
for (const [k, sub] of [['APPDATA', 'appdata'], ['LOCALAPPDATA', 'localappdata'], ['USERPROFILE', 'home']]) {
  process.env[k] = path.join(sb, sub);
  fs.mkdirSync(process.env[k], { recursive: true });
}
process.env.NOTICE_AUTO = 'yes';
delete process.env.MOBINGI_PYTHON;
require('../lib/sandbox').install({ dir: sb });

const pages = [];
const problems = [];
app.on('web-contents-created', (_e, wc) => {
  wc.on('did-fail-load', (_e2, code, desc, url, main) => { if (main !== false) problems.push(`${url}: did-fail-load ${code} ${desc}`); });
  wc.on('preload-error', (_e2, p, err) => problems.push(`preload ${path.basename(p)}: ${err && err.message}`));
  wc.on('console-message', (e) => { if (e.level === 'error') problems.push(`console: ${String(e.message || '').slice(0, 200)}`); });
  wc.on('did-finish-load', () => pages.push({ url: wc.getURL(), wc }));
});
const named = (name) => pages.filter((p) => !p.wc.isDestroyed() && path.basename(new URL(p.url).pathname) === name).pop();
async function until(name, ms = 8000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await wait(50)) { const p = named(name); if (p) return p; }
  return null;
}
const js = (wc, code) => wc.executeJavaScript(code);

app.whenReady().then(async () => {
  try {
    require(path.join(SRC, 'main.js'));
    const overlay = await until('index.html', 15000);
    t.check('the overlay page loads', !!overlay);
    if (!overlay) throw new Error('no overlay');
    await wait(800);
    await js(overlay.wc, "window.widget.ui('menu')");
    const menu = await until('menu.html');
    t.check('☰ opens', !!menu);
    if (!menu) throw new Error('no menu');
    await wait(300);
    const bar = await js(menu.wc, `(() => { const b = [...document.querySelectorAll('.bar .ib')];
      const i = b.findIndex((n) => (n.querySelector('svg') || {}).innerHTML.includes('M4.4 6.3'));
      if (i >= 0) b[i].dispatchEvent(new MouseEvent('mouseenter'));
      return { i, n: b.length, before: i > 0 ? b[i - 1].querySelector('svg').innerHTML.includes('M6.7 5.1') : false,
        paths: i >= 0 ? b[i].querySelectorAll('svg *').length : 0, hint: (document.getElementById('hint') || {}).textContent || '' }; })()`);
    t.check('☰ bar: the agent button right after 부팅 시 자동 실행 (이용 안내 · 위치 초기화 · 부팅 시 자동 실행 stay first), its picture drawn',
      bar.i === 3 && bar.before && bar.paths === 3, JSON.stringify(bar));
    t.check('...its hint: AI 에이전트 연결', bar.hint === 'AI 에이전트 연결', bar.hint);
    await js(menu.wc, `[...document.querySelectorAll('.bar .ib')][${bar.i}].click()`);
    const card = await until('agent.html');
    t.check('a click on it opens the card (src/agent.html)', !!card);
    if (card) {
      await wait(400);
      const want = `주간 납품 위젯 에이전트 창구에 연결해서 이걸로 뭘 할 수 있는지 알려줘. 먼저 실행: python "${path.join(ROOT, 'src', 'widget.py')}" capabilities`;
      const shown = await js(card.wc, "document.getElementById('prompt').textContent");
      t.check("its text: this copy's own src/widget.py, with capabilities", shown === want, shown);
      const cw = BrowserWindow.fromWebContents(card.wc);
      t.check('...a window of its own (not the overlay\'s), offscreen', !!cw && cw.webContents.isOffscreen() && cw.webContents !== overlay.wc && cw.webContents !== menu.wc);
      await js(overlay.wc, "window.widget.ui('menu')");
      await wait(300);
      const m2 = named('menu.html');
      if (m2) await js(m2.wc, "window.ctx.pick('agent')");
      await wait(400);
      t.check('picked again (the tray\'s line is the same id): still one card', pages.filter((p) => !p.wc.isDestroyed() && p.url.endsWith('agent.html')).length === 1);
      await wait(2300);
      t.check('...still open after the overlay\'s raise (keepTop runs every 2 s)', !!cw && !cw.isDestroyed());
      if (cw && !cw.isDestroyed()) cw.close();
    }
    t.check('no failed load, no missing preload, no console error', problems.length === 0, problems.slice(0, 4).join(' | '));
    t.check('every window offscreen', BrowserWindow.getAllWindows().every((x) => x.webContents.isOffscreen()));
  } catch (e) {
    t.fail('exception', e);
  }
  try { fs.rmSync(sb, { recursive: true, force: true }); } catch { /* the temp folder keeps it */ }
  app.exit(t.done() ? 0 : 1);
});
