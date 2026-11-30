// The "AI 에이전트 연결" card (src/agent-ui.js + agent.html), offscreen, a stand-in clipboard (never the user's own):
// the three lines, the lead line, the text shown whole and selectable, 닫기 · 복사하기; 복사하기 copies exactly the
// text shown and says 복사됨 a moment; the window is the card's whole height at the overlay's zoom, in the exact middle
// of the game window (shared/place.js), not moved aside for an overlay; open twice = one card; Esc and 닫기 close it.
// Pictures (a made-up path): <MOBINGI_TEST_OUT>/agent/agent-card.png, agent-card-copied.png
const { app, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('agent');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const js = (wc, code) => wc.executeJavaScript(code);
const near = (a, b, d = 2) => Math.abs(a - b) <= d;
const inter = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});      // the card is closed and opened again: the suite goes on
app.whenReady().then(async () => {
  try {
    const agentLib = require(path.join(SRC, 'agent-ui.js'));
    const cardwin = require(path.join(SRC, 'shared', 'cardwin.js'));
    const root = 'C:\\Users\\데모\\주간 납품 위젯';
    t.check('promptFor: python and the quoted path', agentLib.promptFor(root)
      === '주간 납품 위젯 에이전트 창구에 연결해서 이걸로 뭘 할 수 있는지 알려줘. 먼저 실행: python "C:\\Users\\데모\\주간 납품 위젯\\src\\widget.py" capabilities',
      agentLib.promptFor(root));
    t.check('...a Python with spaces in its path, quoted too', agentLib.promptFor(root, 'C:\\Python 3\\python.exe').includes('먼저 실행: "C:\\Python 3\\python.exe" "C:\\Users\\데모'));
    const a = screen.getPrimaryDisplay().workArea;
    const game = { x: a.x + 40, y: a.y + 30, width: Math.min(1280, a.width - 80), height: Math.min(720, a.height - 60) };
    const copied = [];
    let avoid = [];
    const ui = agentLib.create({ root, title: '시험', zoom: () => 1.25, near: () => game, avoid: () => avoid, clipboard: { writeText: (s) => copied.push(s) } });
    const opened = async () => {
      for (const t0 = Date.now(); Date.now() - t0 < 6000; await wait(50)) {
        const w = ui.window();
        if (w && w.isVisible() && !w.webContents.isLoading()) { await wait(400); return w; }
      }
      return null;
    };
    ui.open();
    const w = await opened();
    t.check('create().open(): the card window is up', !!w);
    if (!w) throw new Error('no card');
    const wc = w.webContents;
    const d = await js(wc, `({ lines: [...document.querySelectorAll('#warn li')].map((e) => e.textContent), lead: document.getElementById('lead').textContent,
      prompt: document.getElementById('prompt').textContent, select: getComputedStyle(document.getElementById('prompt')).userSelect,
      buttons: [...document.querySelectorAll('#row button')].map((b) => b.textContent), h: Math.ceil(window.cardHeight(document.getElementById('card'))),
      scrolls: document.getElementById('card').scrollHeight > document.getElementById('card').clientHeight + 1 })`);
    t.check('three lines: what it can do · not the game · recorded and undoable',
      d.lines.length === 3 && /현황 읽기 · 놓친 개수 고치기 · 알림 띄우기/.test(d.lines[0]) && /게임은 건드리지 않습니다/.test(d.lines[1]) && /정령의 날개/.test(d.lines[1])
      && /기록에 남고, 되돌릴 수 있습니다/.test(d.lines[2]), JSON.stringify(d.lines));
    t.check('the lead: paste it into an agent that runs commands on this PC', /AI 에이전트에 붙여넣으세요/.test(d.lead) && /이 PC에서 명령을 실행/.test(d.lead), d.lead);
    t.check('the text shown whole, selectable', d.prompt === ui.prompt() && d.prompt === agentLib.promptFor(root) && d.select === 'text', `${d.select} ${d.prompt}`);
    t.check('buttons: 닫기 · 복사하기', JSON.stringify(d.buttons) === '["닫기","복사하기"]', JSON.stringify(d.buttons));
    const c = cardwin.toCard(w.getBounds(), 1.25);
    t.check("at the overlay's zoom (1.25)", near(wc.getZoomFactor(), 1.25, 0.001), String(wc.getZoomFactor()));
    t.check("the window is the card's whole height, no scroll", near(c.height, Math.round(d.h * 1.25), 3) && !d.scrolls, `${c.height} vs ${d.h * 1.25}`);
    t.check('...420 wide at that zoom', near(c.width, Math.round(420 * 1.25), 1), String(c.width));
    t.check('the exact middle of the game window', near(c.x + c.width / 2, game.x + game.width / 2, 3) && near(c.y + c.height / 2, game.y + game.height / 2, 3),
      JSON.stringify({ c, game }));
    t.check('keepTop: up', ui.keepTop() === true);
    fs.writeFileSync(path.join(out, 'agent-card.png'), (await wc.capturePage()).toPNG());
    await js(wc, "document.getElementById('copy').click()");
    await wait(250);
    const after = await js(wc, "({ t: document.getElementById('copy').textContent, done: document.getElementById('copy').classList.contains('done') })");
    t.check('복사하기: exactly the text shown, once', copied.length === 1 && copied[0] === d.prompt, JSON.stringify(copied));
    t.check('...says 복사됨', after.t === '복사됨' && after.done, JSON.stringify(after));
    fs.writeFileSync(path.join(out, 'agent-card-copied.png'), (await wc.capturePage()).toPNG());
    await wait(1600);
    t.check('...then 복사하기 again', await js(wc, "document.getElementById('copy').textContent") === '복사하기');
    ui.open();
    await wait(200);
    t.check('open again: the same card', ui.window() === w);
    js(wc, "window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await wait(400);
    t.check('Esc closes it', ui.window() === null && ui.keepTop() === false);
    // an overlay where the card goes: not moved aside any more (the dialogs' rule, 2026-12-01)
    avoid = [{ x: game.x + game.width / 2 - 100, y: game.y + game.height / 2 - 60, width: 200, height: 120 }];
    ui.open();
    const w2 = await opened();
    t.check('an overlay where it goes: still the game\'s middle (over it)', !!w2 && inter(cardwin.toCard(w2.getBounds(), 1.25), avoid[0])
      && near(cardwin.toCard(w2.getBounds(), 1.25).x, c.x, 1) && near(cardwin.toCard(w2.getBounds(), 1.25).y, c.y, 1), JSON.stringify(w2 && cardwin.toCard(w2.getBounds(), 1.25)));
    if (w2) await js(w2.webContents, "document.getElementById('close').click()");
    await wait(400);
    t.check('닫기 closes it', ui.window() === null);
  } catch (e) {
    t.fail('exception', e);
  }
  app.exit(t.done() ? 0 : 1);
});
