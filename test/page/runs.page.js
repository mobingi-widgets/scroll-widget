// 기록 tab with whose run (user 2026-11-29), offscreen, the made-up demo snapshot (docs/demo-snapshot.json):
// - 계정 > 기록: every character's runs, newest first, each with its character's name in a small cell (cut with … when
//   narrow, the tooltip whole); "?" (dimmed) when it cannot be told, its tooltip says why
// - 캐릭터 > 기록: this character's runs only, no name cell
// - switching the mode redraws it. Pictures: <MOBINGI_TEST_OUT>/runs/runs-account.png, runs-char.png
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');
const { SRC, ROOT, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('runs');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  let ov = null;
  try {
    ov = new BrowserWindow({ width: 330, height: 640, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    await ov.loadFile(path.join(SRC, 'index.html'));
    const js = (c) => ov.webContents.executeJavaScript(c);
    const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'demo-snapshot.json'), 'utf8'));
    const me = demo.char.key;
    t.check('the demo snapshot\'s runs carry whose (made-up: 캐릭터A · 캐릭터B · one "?")', demo.runs.every((r) => 'char' in r && 'who' in r) && demo.runs.some((r) => r.char === null));
    // one long name, to see it cut
    const runs = demo.runs.map((r, i) => (i === 1 ? { ...r, who: '이름이아주아주긴데모캐릭터' } : r));
    ov.webContents.send('feed', { ...demo, runs });
    await wait(300);
    const rows = () => js(`[...document.querySelectorAll('#tab-runs tr')].map((tr) => { const w = tr.querySelector('td.who');
      return { cells: [...tr.cells].map((c) => c.textContent), who: w ? w.textContent : null, unknown: !!(w && w.classList.contains('unknown')),
        tip: w ? (w.dataset.tip || w.title) : null, cut: !!(w && w.scrollWidth > w.clientWidth + 1) }; })`);
    await js("window.__setMode('account'); window.__setExpanded(true); document.querySelector('[data-tab=runs][data-modes~=account], [data-tab=runs]').click()");
    await wait(400);
    let r = await rows();
    t.check('계정 > 기록: all the runs, newest first', r.length === runs.length && r[0].cells[2] === runs[0].arg, JSON.stringify(r.map((x) => x.cells)));
    t.check('...each with its character\'s name', r[0].who === '캐릭터A' && r[2].who === '캐릭터A' && r[4].who === '캐릭터B', JSON.stringify(r.map((x) => x.who)));
    t.check('..."?" dimmed where it cannot be told, its tooltip says why', r[3].who === '?' && r[3].unknown && /캐릭터를 바꾼 직후|위젯이 꺼져/.test(r[3].tip), JSON.stringify(r[3]));
    t.check('...a long name cut with …, whole in its tooltip', r[1].cut && r[1].tip === '이름이아주아주긴데모캐릭터', JSON.stringify(r[1]));
    t.check('...no sideways scroll', await js("(() => { const b = document.getElementById('tab-runs'); return b.scrollWidth <= b.clientWidth + 1; })()"));
    fs.writeFileSync(path.join(out, 'runs-account.png'), (await ov.webContents.capturePage()).toPNG());
    await js("window.__setMode('char'); document.querySelector('[data-tab=runs]').click()");
    await wait(400);
    r = await rows();
    const mine = runs.filter((x) => x.char === me);
    t.check(`캐릭터 > 기록: this character's runs only (${mine.length}), no name cell`, r.length === mine.length && r.every((x) => x.who === null)
      && r.map((x) => x.cells[2]).join() === mine.map((x) => x.arg).join(), JSON.stringify(r.map((x) => x.cells)));
    fs.writeFileSync(path.join(out, 'runs-char.png'), (await ov.webContents.capturePage()).toPNG());
    await js("window.__setMode('account')");
    await wait(300);
    t.check('back to 계정: every run again (the mode switch redraws it)', (await rows()).length === runs.length);
  } catch (e) {
    t.fail('exception', e);
  }
  if (ov) ov.destroy();
  app.exit(t.done() ? 0 : 1);
});
