// 자동 체크's lines on the band (user 2026-11-29: "1건 = 1행"), offscreen, made-up events:
// - each auto-report is one line at 180 / 278 x 글자 100 / 150 %: [the item's badge, ... when long] ✓ [되돌리기] [×];
//   되돌리기 keeps its size and sits at the same place on every line (the right end), whatever the name's length
// - the badge's tooltip: the full name, when, the rise
// - more than 3: the newest 3, the rest one "+n건" line (its tooltip lists them)
// - "어느 쪽?" with two long items: one line, each choice ends in ...
// - 되돌리기 sends auto-undo with its id
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, ROOT, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('autoband');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const keep = [];
  try {
    const cmds = [];
    ipcMain.on('cmd', (_e, c) => cmds.push(c));
    const ov = new BrowserWindow({ width: 330, height: 760, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    keep.push(ov);
    await ov.loadFile(path.join(SRC, 'index.html'));
    const js = (c) => ov.webContents.executeJavaScript(c);
    const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'demo-snapshot.json'), 'utf8'));
    ov.webContents.send('feed', demo);
    await wait(250);
    const send = async (e) => { ov.webContents.send('feed', e); await wait(80); };
    await send({ type: 'auto-report', id: 1, item: '두꺼운 가죽 갑옷 신발', rise: 897, kind: 'gear' });
    await send({ type: 'auto-report', id: 2, item: '마법 유탄 부품', rise: 1071, kind: 'consumable' });
    await wait(150);
    const lines = () => js(`[...document.querySelectorAll('#banners .ask.line')].map((d) => {
      const r = d.getBoundingClientRect(); const kids = [...d.children]; const tall = Math.max(...kids.map((k) => k.getBoundingClientRect().height));
      const undo = d.querySelector('button.push'); const u = undo && undo.getBoundingClientRect(); const g = d.querySelector('.grow');
      return { text: d.textContent, rows: r.height <= tall + 4 ? 1 : 2, h: Math.round(r.height), undoRight: u && Math.round(r.right - u.right), undoW: u && Math.round(u.width),
        cut: g ? g.scrollWidth > g.clientWidth + 1 : false, nameW: g ? Math.round(g.getBoundingClientRect().width) : 0, tip: g && (g.dataset.tip || g.title || '') };
    })`);
    for (const [w, text] of [[180, 1], [180, 1.5], [278, 1], [278, 1.5]]) {
      ov.setContentSize(w, 760);
      ov.webContents.send('feed', { type: 'window', text: text * 100, align: 'left', expanded: false });
      await wait(300);
      const L = await lines();
      t.check(`width ${w}, 글자 ${text * 100}%: each report one line; 되돌리기 the same size, at the same place on each line`,
        L.length === 2 && L.every((l) => l.rows === 1) && L[0].undoRight === L[1].undoRight && L[0].undoW === L[1].undoW, JSON.stringify(L));
      if (w === 180) t.check(`...the long name ends in ..., still readable (≥ 3 letters' room) (width ${w}, ${text * 100}%)`, L[0].cut && L[0].nameW >= 30 * text && /두꺼운 가죽 갑옷 신발/.test(L[0].tip), JSON.stringify(L[0]));
      fs.writeFileSync(path.join(out, `band-${w}-${text * 100}.png`), (await ov.webContents.capturePage({ x: 0, y: 0, width: w, height: 260 })).toPNG());
    }
    ov.setContentSize(278, 760);
    ov.webContents.send('feed', { type: 'window', text: 100, align: 'left', expanded: false });
    await wait(200);
    const L = await lines();
    t.check('the badge\'s tooltip: the full name, the time, the rise', /두꺼운 가죽 갑옷 신발 — 보고 1건 자동 체크 \(\d\d:\d\d\)/.test(L[0].tip) && /\+897/.test(L[0].tip), L[0].tip);
    for (const [id, item] of [[3, '두꺼운 전투복 신발'], [4, '크레센트 엣지소드'], [5, '라이트 크로스보우S']]) await send({ type: 'auto-report', id, item, rise: 900, kind: 'gear' });
    await wait(150);
    const L5 = await lines();
    t.check('five reports: a "+2건" line and the newest 3 (the band does not grow on)', L5.length === 4 && /^\+2건/.test(L5[0].text)
      && /두꺼운 가죽 갑옷 신발/.test(L5[0].tip) && /마법 유탄 부품/.test(L5[0].tip) && /라이트 크로스보우S/.test(L5[3].text), JSON.stringify(L5.map((l) => l.text)));
    await send({ type: 'auto-ask', skill: '천옷 제작', items: ['두꺼운 가죽 갑옷 신발', '두꺼운 전투복 신발'], rise: 900 });
    ov.setContentSize(180, 760);
    ov.webContents.send('feed', { type: 'window', text: 150, align: 'left', expanded: false });
    await wait(300);
    const q = await js(`(() => { const d = [...document.querySelectorAll('#banners .ask.line')].pop(); const kids = [...d.children];
      return { rows: d.getBoundingClientRect().height <= Math.max(...kids.map((k) => k.getBoundingClientRect().height)) + 4 ? 1 : 2, cut: [...d.querySelectorAll('button.grow')].map((b) => b.scrollWidth > b.clientWidth + 1), text: d.textContent }; })()`);
    t.check('"어느 쪽?" with two long items at 180 / 150 %: one line, each choice ends in ...', q.rows === 1 && q.cut.length === 2 && q.cut.every(Boolean) && /^어느 쪽\?/.test(q.text), JSON.stringify(q));
    fs.writeFileSync(path.join(out, 'band-many-180-150.png'), (await ov.webContents.capturePage({ x: 0, y: 0, width: 180, height: 320 })).toPNG());
    // two handed in together may add up more than one way (autocheck.py sets): [키트] [유탄 부품] [둘 다]
    await send({ type: 'auto-ask', skill: '핸디크래프트', items: ['전문 캠프파이어 키트', '마법 유탄 부품'], sets: [['전문 캠프파이어 키트'], ['마법 유탄 부품'], ['전문 캠프파이어 키트', '마법 유탄 부품']], rise: 2000 });
    ov.setContentSize(278, 760);
    ov.webContents.send('feed', { type: 'window', text: 100, align: 'left', expanded: false });
    await wait(300);
    const labels = await js("[...[...document.querySelectorAll('#banners .ask.line')].pop().querySelectorAll('button.primary')].map((b) => b.textContent)");
    t.check('"어느 쪽?" with sets: a choice per set, the pair as 둘 다', JSON.stringify(labels) === '["전문 캠프파이어 키트","마법 유탄 부품","둘 다"]', JSON.stringify(labels));
    fs.writeFileSync(path.join(out, 'band-sets-278-100.png'), (await ov.webContents.capturePage({ x: 0, y: 0, width: 278, height: 320 })).toPNG());
    cmds.length = 0;
    await js("[...[...document.querySelectorAll('#banners .ask.line')].pop().querySelectorAll('button.primary')].find((b) => b.textContent === '둘 다').click()");
    await wait(150);
    t.check('...둘 다 -> a report for each', JSON.stringify(cmds.filter((c) => c.cmd === 'report').map((c) => c.item).sort()) === JSON.stringify(['마법 유탄 부품', '전문 캠프파이어 키트']), JSON.stringify(cmds));
    await js("[...document.querySelectorAll('#banners .ask.line')].find((d) => /라이트 크로스보우S/.test(d.textContent)).querySelector('button.push').click()");
    await wait(150);
    t.check('되돌리기 -> auto-undo with its id', cmds.some((c) => c.cmd === 'auto-undo' && c.id === 5), JSON.stringify(cmds));
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
