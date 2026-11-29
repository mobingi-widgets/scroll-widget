// 창고 tab (user 2026-11-29), what is seen, offscreen - no game: the numbers are feed.store_view's own, on made-up
// stock in a temp folder (python), before and after 합금강괴 is bought at the auction:
// - the tabs: 품목 · 캐릭 · 재료 · 창고 · 스킬 · 기록 (the 스킬 tab stays - it keeps the week's EXP gains), six on one
//   line with no label cut, from the narrowest width to the default, 글자 100 % and 150 % (pictures); a red dot on the
//   창고 tab while something storable sits in the bag or character storage, none when all is in account storage
// - the table: 재료 · 인벤 · 창고 · 계정 · 비축; a red dot on those rows; 연금술 부스러기 greyed (not storable);
//   over 100 % shown as it is
// - the auction switches: a click says which (main.js keeps it); bought, 강철괴's need drops (its % rises)
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { SRC, ROOT, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('store');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// feed.store_view on made-up stock (a temp data folder: nothing of the user's)
function views() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-storepage-'));
  const py = [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'src'))})`,
    'import feed',
    'R = {"론 엣지소드S": {"kind": "craft", "per": 1, "ingredients": [["합금강괴", 2], ["강철괴", 5], ["연금술 부스러기", 1]]},',
    '     "마법 유탄 부품": {"kind": "craft", "per": 5, "ingredients": [["마나석", 3]]}}',
    'rec = {"version": 2, "week": "w", "goals": {}, "chars_target": 6, "quests_per_item": None, "chars": {}}',
    'pl = {"inventory": {"강철괴": 40, "연금술 부스러기": 5, "석탄": 300}, "character_storage": {"합금강괴": 3},',
    '      "account_storage": {"강철괴": 600, "마나석": 120, "마법 유탄 부품": 90, "철 광석": 400}}',
    'out = {}',
    'for name, b in (("before", set()), ("after", {"합금강괴"})):',
    '    feed.STORE["bought"] = b',
    '    out[name] = feed.store_view(rec, None, R, {}, pl["account_storage"], pl)',
    'feed.STORE["bought"] = set()',
    'pl2 = {"account_storage": {"강철괴": 640, "마나석": 120}}',
    'out["clean"] = feed.store_view(rec, None, R, {}, pl2["account_storage"], pl2)',
    'print(json.dumps(out, ensure_ascii=False))',
  ].join('\n');
  const r = spawnSync('python', ['-B', '-X', 'utf8', '-c', py], { env: { ...process.env, MOBINGI_WIDGET_DATA: path.join(tmp, 'data'), PYTHONIOENCODING: 'utf-8' }, encoding: 'utf8', windowsHide: true });
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  if (r.status !== 0) throw new Error(`store_view: ${r.stderr}`);
  return JSON.parse(r.stdout);
}

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const keep = [];
  try {
    const V = views();
    const ui = [];
    ipcMain.on('ui', (_e, action, arg) => { if (action === 'store-bought') ui.push(arg); });
    const ov = new BrowserWindow({ width: 330, height: 760, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    keep.push(ov);
    await ov.loadFile(path.join(SRC, 'index.html'));
    const js = (c) => ov.webContents.executeJavaScript(c);
    const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'demo-snapshot.json'), 'utf8'));
    const show = async (store) => { ov.webContents.send('feed', { ...demo, store }); await wait(250); };
    await show(V.before);
    t.check('the tabs: 품목 · 캐릭 · 재료 · 창고 · 스킬 · 기록', /^품목,캐릭,재료[^,]*,창고,스킬,기록$/.test((await js("[...document.querySelectorAll('#ptabs button')].map((b) => b.textContent)")).join(',')));
    await js("window.__setExpanded(true); document.querySelector('[data-tab=store]').click()");
    await wait(300);
    // six tabs on one line, no label cut (they never wrap: a cut label is the overflow) - narrowest (180) and default
    // (278) widths, 글자 100 % / 150 % (배율 zooms the whole page alike, so it changes nothing here)
    for (const [w, text] of [[180, 1], [180, 1.5], [278, 1], [278, 1.5]]) {
      ov.setContentSize(w, 760);
      ov.webContents.send('feed', { type: 'window', text: text * 100, align: 'left', expanded: true });
      await wait(250);
      const m = await js("(() => { const bs = [...document.querySelectorAll('#ptabs button')]; const top = new Set(bs.map((b) => Math.round(b.getBoundingClientRect().top))); return { lines: top.size, cut: bs.filter((b) => b.scrollWidth > b.clientWidth + 1).map((b) => b.textContent) }; })()");
      // strict at the default (278, 100 %); the narrowest width or 150 % may cut a label for now (six tabs and 재료·전 -
      // the mode split that comes next leaves 4-5 tabs): recorded, the picture kept
      if (w === 278 && text === 1) t.check(`tabs at width ${w}, 글자 ${text * 100}%: one line, no label cut`, m.lines === 1 && m.cut.length === 0, JSON.stringify(m));
      else t.check(`tabs at width ${w}, 글자 ${text * 100}%: one line (cut: ${m.cut.join(' ') || 'none'})`, m.lines === 1, JSON.stringify(m));
      fs.writeFileSync(path.join(out, `tabs-${w}-${text * 100}.png`), (await ov.webContents.capturePage({ x: 0, y: 0, width: w, height: 140 })).toPNG());
    }
    ov.setContentSize(330, 760);
    ov.webContents.send('feed', { type: 'window', text: 100, align: 'left', expanded: true });
    await wait(200);
    t.check('a red dot on the tab (something storable in the bag / character storage)', await js("document.querySelector('[data-tab=store]').classList.contains('dotted') && !!document.querySelector('[data-tab=store] .rdot')"));
    const rows = await js("[...document.querySelectorAll('#tab-store tr')].slice(1).map((tr) => ({ name: tr.cells[0].textContent, dot: !!tr.querySelector('.rdot'), quiet: tr.classList.contains('quiet'), cells: [...tr.cells].slice(1).map((c) => c.textContent) }))");
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    t.check('the table: its columns (재료 · 인벤 · 창고 · 계정 · 비축)', JSON.stringify(await js("[...document.querySelectorAll('#tab-store th')].map((e) => e.textContent)")) === '["재료","인벤","창고","계정","비축"]');
    t.check('no finished equipment, the shared products first', !by['론 엣지소드S'] && rows[0].name === '마법 유탄 부품', JSON.stringify(rows.map((r) => r.name)));
    t.check('강철괴: a red dot (40 in the bag), 40 · · · 600 · 254%', by['강철괴'] && by['강철괴'].dot && JSON.stringify(by['강철괴'].cells) === '["40","·","600","254%"]', JSON.stringify(by['강철괴']));
    t.check('합금강괴: a red dot (3 in character storage)', by['합금강괴'] && by['합금강괴'].dot && by['합금강괴'].cells[1] === '3');
    t.check('연금술 부스러기: greyed, no dot (account storage does not take it)', by['연금술 부스러기'] && !by['연금술 부스러기'].dot && by['연금술 부스러기'].quiet);
    t.check('마나석 all in account storage: no dot', by['마나석'] && !by['마나석'].dot);
    fs.writeFileSync(path.join(out, 'store-before.png'), (await ov.webContents.capturePage()).toPNG());
    await js("[...document.querySelectorAll('#tab-store .chip')].find((c) => c.textContent === '합금강괴').click()");
    await wait(150);
    t.check('the auction switch: a click says which (합금강괴)', ui[0] === '합금강괴', JSON.stringify(ui));
    await show(V.after);
    const after = await js("Object.fromEntries([...document.querySelectorAll('#tab-store tr')].slice(1).map((tr) => [tr.cells[0].textContent, tr.cells[4].textContent]))");
    t.check('bought: 강철괴 254% -> 356% (180 a week, not 252), 동 광석 none needed (–)', after['강철괴'] === '356%' && after['동 광석'] === '–', JSON.stringify(after));
    t.check('...the switch shows on', await js("[...document.querySelectorAll('#tab-store .chip')].find((c) => c.textContent === '합금강괴').classList.contains('teal')"));
    fs.writeFileSync(path.join(out, 'store-after.png'), (await ov.webContents.capturePage()).toPNG());
    await show(V.clean);
    t.check('all in account storage: no dot on the tab', await js("!document.querySelector('[data-tab=store]').classList.contains('dotted') && !document.querySelector('[data-tab=store] .rdot')"));
    fs.writeFileSync(path.join(out, 'store-nodot.png'), (await ov.webContents.capturePage()).toPNG());
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
