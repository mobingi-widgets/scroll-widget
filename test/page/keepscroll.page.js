// A list keeps its place when a snapshot redraws it (user 2026-11-29: the 창고 list went back to the top at every
// stock read - every 5 s while the stock changes), offscreen, made-up rows:
// - 창고 scrolled down, three snapshots: the same row first in view, at the same place
// - a row above it gone in the next snapshot: that row still first in view (not the old scrollTop)
// - 계정 재료 (another tab, another mode) the same
// - a tooltip open on a row: a redraw does not close it (the new row under the pointer takes it over)
// - switching back to a tab: where it was left (a hidden tab keeps its scroll; the redraws no longer lose it)
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, ROOT, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('keepscroll');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function store(n, skip = 0) {
  const rows = [];
  for (let k = skip; k < n; k++) {
    rows.push({ name: `시험 재료 ${String(k + 1).padStart(2, '0')}`, level: 0, inv: k, char: 0, acc: 10 * k, held: 11 * k, need: 100,
      ratio: (11 * k) / 100, acc_ratio: (10 * k) / 100, storable: true, note: null, dot: false, blue: k > 0, keep: 0, bought: false,
      shared: false, others: [], why: null });
  }
  return { rows, dot: false, bought: [], auction: ['합금강괴'], target: 6 };
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const keep = [];
  try {
    const tips = [];
    ipcMain.on('ui', (_e, action, arg) => { if (action === 'tip') tips.push(arg); });
    const ov = new BrowserWindow({ width: 330, height: 760, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    keep.push(ov);
    await ov.loadFile(path.join(SRC, 'index.html'));
    const js = (c) => ov.webContents.executeJavaScript(c);
    const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'demo-snapshot.json'), 'utf8'));
    let S = store(40);
    const send = async (st = S) => { ov.webContents.send('feed', { ...demo, store: st }); await wait(200); };
    // the tab that shows, its scroll and its first row in view
    const where = () => js(`(() => {
      const tab = document.querySelector('.tab.on');
      const top = tab.getBoundingClientRect().top;
      const r = [...tab.querySelectorAll('tr, .row')].find((x) => x.getBoundingClientRect().top - top >= -1);
      return { id: tab.id, scroll: tab.scrollTop, first: r && (r.cells ? r.cells[0].textContent : r.textContent), y: r && Math.round(r.getBoundingClientRect().top - top) };
    })()`);
    await send();
    await js("window.__setMode('char'); window.__setExpanded(true); document.querySelector('[data-tab=store]').click()");
    await wait(250);
    await js("document.querySelector('.tab.on').scrollTop = 300");
    await wait(100);
    const a = await where();
    t.check('창고 scrolled (the setup)', a.id === 'tab-store' && a.scroll > 200 && a.first, JSON.stringify(a));
    for (let k = 0; k < 3; k++) await send();
    const b = await where();
    t.check('...three snapshots: the same row first in view, the same place', b.first === a.first && Math.abs(b.y - a.y) <= 1 && Math.abs(b.scroll - a.scroll) <= 1, JSON.stringify([a, b]));
    S = store(40, 2);                         // two rows above it gone
    await send();
    const c = await where();
    t.check('...two rows above it gone: that row still first in view (the scroll moved up by them)', c.first === a.first && Math.abs(c.y - a.y) <= 1 && c.scroll < a.scroll, JSON.stringify([a, c]));
    fs.writeFileSync(path.join(out, 'store-kept.png'), (await ov.webContents.capturePage()).toPNG());

    // a tooltip on a row: a redraw keeps it open (no tip null), on the new row under the pointer
    const pt = await js(`(() => { const tab = document.querySelector('.tab.on'); const r = [...tab.querySelectorAll('tr.tipm')].find((x) => x.getBoundingClientRect().top > tab.getBoundingClientRect().top + 20);
      const b = r.getBoundingClientRect(); return [Math.round(b.left + 30), Math.round(b.top + b.height / 2), r.cells[0].textContent]; })()`);
    ov.webContents.sendInputEvent({ type: 'mouseMove', x: pt[0], y: pt[1] });
    await wait(200);
    const opened = tips.length && tips[tips.length - 1];
    const n0 = tips.length;
    await send();
    await send();
    await wait(100);
    t.check('a tooltip open on a row: two redraws, never closed (no tip null), still that row\'s',
      opened && opened.model && opened.model.title === pt[2] && tips.slice(n0).every((x) => x !== null)
      && await js(`(() => { const e = document.elementFromPoint(${pt[0]}, ${pt[1]}).closest('.tipm'); return !!e && e.cells[0].textContent === ${JSON.stringify(pt[2])}; })()`),
      JSON.stringify([pt, opened && opened.model && opened.model.title, tips.slice(n0)]));

    // 계정 재료: the same
    await js("window.__setMode('account'); document.querySelector('[data-tab=mats]').click()");
    await wait(250);
    await js("document.querySelector('.tab.on').scrollTop = 200");
    await wait(100);
    const d = await where();
    for (let k = 0; k < 2; k++) await send();
    const e = await where();
    t.check('계정 재료 scrolled: two snapshots, the same row first in view', d.id === 'tab-mats' && d.scroll > 50 && e.first === d.first && Math.abs(e.y - d.y) <= 1, JSON.stringify([d, e]));

    // tabs: switching is as before - 창고 again starts from its own top (a tab's place is not carried)
    await js("window.__setMode('char'); document.querySelector('[data-tab=store]').click()");
    await wait(250);
    const f = await where();
    t.check('switching back to 창고: where it was left (each tab keeps its own place, as when nothing redrew it)', f.id === 'tab-store' && f.first === a.first, JSON.stringify(f));
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
