// 계정 재료 tab (user 2026-11-29, as the 창고 tab), offscreen - the numbers are feed.all_materials' own on a made-up
// record and stock (python, a temp data folder), before and after 합금강괴 is bought at the auction:
// - columns 재료 · 필요 · 캐릭 (this character's bag + character storage) · 계정 · 할 일 (an icon); no 본캐 column
// - a row's background bar = (계정 + 본캐) / this week's need, a layer per 100 %; the tooltip says it is the week's
//   remaining need (the 창고 tab: a whole week), the main's count, this character's
// - 할 일: one icon per row (MAT_ICONS), its words in the tooltip; the header lists them
// - the auction switch here too (the same setting: a click says which); bought, the rows it emptied go last, greyed,
//   their tooltip "합금강괴 경매 구매로 n 빠짐"; the bought row's icon = 경매 구매
// - no sideways scroll at 180 / 278 x 글자 100 / 150 %: the three numbers stay whole (1.6k narrow)
// - a sheet of the icons with their words (the picture for the user)
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const { SRC, ROOT, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('matsbar');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtK = (v) => (!v ? '·' : Number(v).toLocaleString('ko-KR'));      // the table's number at the 330 px width

function views() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'widget-matsbar-'));
  const py = [
    'import json, sys',
    `sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'src'))})`,
    'import feed',
    'R = {"론 엣지소드S": {"kind": "craft", "per": 1, "ingredients": [["합금강괴", 2], ["강철괴", 5], ["연금술 부스러기", 1]]},',
    '     "마법 유탄 부품": {"kind": "craft", "per": 5, "ingredients": [["마나석", 3]]}}',
    'K = "1650|검술사"',
    'items = {i: {"bought": 3, "used": 3, "reported": 0} for i in R}',
    'rec = {"version": 2, "week": "w", "goals": {}, "chars_target": 6, "quests_per_item": None, "current": K,',
    '       "chars": {K: {"name": "캐릭터A", "fp": {"weight": 1650, "job": "검술사"}, "items": items, "first_seen": "2026-11-01"}}}',
    'pl = {"inventory": {"강철괴": 1640, "마나석": 12}, "character_storage": {"합금강괴": 3}, "account_storage": {"강철괴": 100, "마나석": 400, "동 광석": 50}}',
    'stock = {}',
    'for loc in pl.values():',
    '    for k, v in loc.items(): stock[k] = stock.get(k, 0) + v',
    'out = {}',
    'for name, b in (("before", set()), ("after", {"합금강괴"})):',
    '    feed.STORE["bought"] = b',
    '    out[name] = {"mats": feed.all_materials(rec, K, R, stock, pl["account_storage"], None, pl),',
    '                 "store": feed.store_view(rec, K, R, stock, pl["account_storage"], pl)}',
    'print(json.dumps(out, ensure_ascii=False))',
  ].join('\n');
  const r = spawnSync('python', ['-B', '-X', 'utf8', '-c', py], { env: { ...process.env, MOBINGI_WIDGET_DATA: path.join(tmp, 'data'), PYTHONIOENCODING: 'utf-8' }, encoding: 'utf8', windowsHide: true });
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
  if (r.status !== 0) throw new Error(`all_materials: ${r.stderr}`);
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
    const show = async (v) => { ov.webContents.send('feed', { ...demo, all_materials: v.mats, store: v.store }); await wait(250); };
    const shot = async (name, h) => fs.writeFileSync(path.join(out, `${name}.png`), (await ov.webContents.capturePage(h ? { x: 0, y: 0, width: ov.getContentSize()[0], height: h } : undefined)).toPNG());
    const read = () => js(`Object.fromEntries([...document.querySelectorAll('#tab-mats table.mats tr')].slice(1).map((tr) => [tr.cells[0].textContent.replace(/^[◆↳ ]+/, '').replace(/ ·\\d+$/, ''), {
      cells: [...tr.cells].slice(1, 4).map((c) => c.textContent), icon: (tr.querySelector('.micon') || { classList: [] }).classList[1] || '',
      bars: [...(tr.style.backgroundImage || '').matchAll(/var\\(--bar\\) ([0-9.]+)%/g)].length, zero: tr.classList.contains('zero'), quiet: tr.classList.contains('quiet'),
      tip: tr.tipModel || null }]))`);
    await show(V.before);
    await js("window.__setMode('account'); window.__setExpanded(true); document.querySelector('[data-tab=mats]').click()");
    await wait(300);
    t.check('columns: 재료 · 필요 · 캐릭 · 계정 · (할 일 icon) - no 본캐', JSON.stringify(await js("[...document.querySelectorAll('#tab-mats table.mats th')].map((e) => e.textContent)")) === '["재료","필요","캐릭","계정",""]');
    let by = await read();
    const names = Object.keys(by);
    t.check('rows: the shared product first, then the materials', names[0] === '마법 유탄 부품' && by['강철괴'] && by['마나석'], JSON.stringify(names));
    t.check('캐릭 = this character\'s bag + character storage (강철괴 1,640 · 합금강괴 3); 계정 = account storage',
      by['강철괴'].cells[1] === '1,640' && by['합금강괴'].cells[1] === '3' && by['강철괴'].cells[2] === '100', JSON.stringify([by['강철괴'], by['합금강괴']].map((x) => x.cells)));
    const steel = V.before.mats.rows.find((r) => r.name === '강철괴');
    const sec = steel.account + steel.main;
    t.check('강철괴: a bar of (계정 + 본캐) / need layers, the tooltip 확보 n% · 이번 주 남은 양 기준, the main\'s and this character\'s counts',
      by['강철괴'].bars === Math.min(4, Math.ceil(sec / steel.need)) && by['강철괴'].tip.sub === `확보 ${Math.round((sec / steel.need) * 100)}% · 이번 주 남은 양 기준`
      && by['강철괴'].tip.rows.some(([k]) => k === '본캐') && by['강철괴'].tip.rows.some(([k]) => k === '캐릭터A'), JSON.stringify(by['강철괴']));
    const kinds = new Set(Object.values(by).map((r) => r.icon));
    const todos = await js("Object.fromEntries([...document.querySelectorAll('#tab-mats table.mats tr')].slice(1).map((tr) => [tr.cells[0].textContent.replace(/^[◆↳ ]+/, '').replace(/ ·\d+$/, ''), [(tr.querySelector('.micon') || { classList: [] }).classList[1], tr.cells[4].textContent]]))");
    t.check('할 일 = the icon and one count: 채집 -n, 가공 n, 제작 n, 옮기기 n, 진행 +n; 충분 none', Object.values(todos).every(([k, q]) =>
      k === 'ok' ? q === '' : k === 'gather' ? /^−[\d,.k]+\??$/.test(q) : k === 'wait' ? /^\+/.test(q) : /^[\d,.k]+\??$/.test(q)), JSON.stringify(todos));
    const reds = await js(`[...document.querySelectorAll('#tab-mats table.mats tr')].slice(1).map((tr) => {
      const red = getComputedStyle(document.documentElement).getPropertyValue('--red').trim();
      const toRgb = (c) => { const d = document.createElement('i'); d.style.color = c; document.body.append(d); const v = getComputedStyle(d).color; d.remove(); return v; };
      const R = toRgb(red);
      return [(tr.querySelector('.micon') || { classList: [] }).classList[1], getComputedStyle(tr.cells[0]).color === R, getComputedStyle(tr.cells[4]).color === R,
        tr.tipModel && String(tr.tipModel.note || '').split('\\n')[0]];
    })`);
    t.check('red only for a real shortage (the pickaxe): its name and count in --red, the tooltip\'s first line 부족 n — 채집 · 구매; 가공 · 진행 · 경매 · 충분 plain',
      reds.some(([k]) => k === 'gather') && reds.every(([k, name, cnt, first]) => (k === 'gather') === name && name === cnt && (k !== 'gather' || /^부족 [\d,]+ — 채집 · 구매$/.test(first))),
      JSON.stringify(reds));
    t.check('할 일 = one icon per row, each a kind with words (the tooltip says them)', Object.values(by).every((r) => r.icon && r.tip.note)
      && [...kinds].every((k) => ['gather', 'alter', 'craft', 'move', 'wait', 'bought', 'ok'].includes(k)), JSON.stringify([...kinds]));
    t.check('...the header lists every icon\'s word', /채집 · 구매 · 가공 · 제작 · 계정 창고로 옮기기/.test(await js("document.querySelectorAll('#tab-mats table.mats th')[4].dataset.tip || ''")));
    t.check('the auction switch here too (4: + 상급 목재)', JSON.stringify(await js("[...document.querySelectorAll('#tab-mats .auction .chip')].map((c) => c.textContent)")) === '["합금강괴","상급 옷감","상급 가죽","상급 목재"]');
    await shot('mats-before');
    // a row whose net need went to 0 because what is held above covers it (not the auction): 100 % - a full bar, ✓
    const cov = JSON.parse(JSON.stringify(V.before));
    const coal = cov.mats.rows.find((r) => r.name === '석탄');
    Object.assign(coal, { need: 0, short: 0, alter_runs: 0, move: 0, cut: 0, zero: false, incoming: 0 });
    await show(cov);
    const cb = (await read())['석탄'];
    t.check('net need 0 from the stock above (not the auction): a full bar (1 layer), ✓, not greyed, the tooltip 확보 100% · 상위 재고로 충분',
      cb.bars === 1 && cb.icon === 'ok' && !cb.quiet && !cb.zero && cb.tip.sub === '확보 100% · 상위 재고로 충분', JSON.stringify(cb));
    await show(V.before);

    // no sideways scroll; the numbers whole, short when narrow
    const fit = () => js(`(() => { const box = document.getElementById('tab-mats');
      return { over: box.scrollWidth - box.clientWidth, nameW: Math.round(box.querySelector('table.mats th').getBoundingClientRect().width), cut: [...box.querySelectorAll('table.mats td.r, table.mats th.r, table.mats td.i')].filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent),
        steel: (() => { const tr = [...box.querySelectorAll('table.mats tr')].find((x) => /강철괴/.test(x.cells[0].textContent)); return (tr.classList.contains('nm') ? tr.nextElementSibling : tr).cells[2].textContent; })(), tight: box.classList.contains('tight'), names: [...box.querySelectorAll('table.mats td.name')].filter((c) => c.textContent).every((c) => c.getBoundingClientRect().width > 60) }; })()`);
    for (const [w, text] of [[180, 1], [180, 1.5], [278, 1], [278, 1.5]]) {
      ov.setContentSize(w, 760);
      ov.webContents.send('feed', { type: 'window', text: text * 100, align: 'left', expanded: true });
      await wait(300);
      const f = await fit();
      const wide = w === 278 && text === 1;
      t.check(`width ${w}, 글자 ${text * 100}%: no sideways scroll, three numbers and 할 일 whole, every name readable (a line of its own when too narrow)${wide ? '' : ', short (1.6k)'}`,
        f.over <= 0 && !f.cut.length && f.names && f.steel === (wide ? '1,640' : '1.6k'), JSON.stringify(f));
      await shot(`mats-${w}-${text * 100}`, 460);
    }
    ov.setContentSize(330, 760);
    ov.webContents.send('feed', { type: 'window', text: 100, align: 'left', expanded: true });
    await wait(300);

    await js("[...document.querySelectorAll('#tab-mats .auction .chip')].find((c) => c.textContent === '합금강괴').click()");
    await wait(150);
    t.check('the switch: a click says which (the same setting as the 창고 tab\'s)', ui[0] === '합금강괴', JSON.stringify(ui));
    await show(V.after);
    by = await read();
    const order = Object.keys(by);
    const zeros = order.filter((n) => by[n].zero);
    t.check('bought: the rows it emptied kept, last, greyed; their tooltip says 합금강괴 경매 구매로 n 빠짐',
      zeros.length && zeros.every((n) => by[n].quiet && /합금강괴 경매 구매로 [\d,]+ 빠짐/.test(by[n].tip.note)) && order.slice(-zeros.length).every((n) => by[n].zero),
      JSON.stringify(order.map((n) => [n, by[n].zero])));
    t.check('...합금강괴\'s own row: the 경매 구매 icon; 강철괴 partly cut: still a bar, the cut in its tooltip',
      by['합금강괴'].icon === 'bought' && by['강철괴'].bars > 0 && /합금강괴 경매 구매로 [\d,]+ 빠짐/.test(by['강철괴'].tip.note), JSON.stringify([by['합금강괴'], by['강철괴']]));
    t.check('...the switch shows on, in both tabs (one setting)', await js("[...document.querySelectorAll('#tab-mats .auction .chip')].find((c) => c.textContent === '합금강괴').classList.contains('teal')"));
    await shot('mats-after');

    // the character mode's 재료 tab: the same table (one function), this character's remaining need (user 2026-11-29)
    ov.webContents.send('feed', { ...demo, all_materials: V.before.mats, store: V.before.store, shared_materials: V.before.mats.rows.map((r) => ({ ...r })) });
    await wait(250);
    await js("window.__setMode('char'); window.__setExpanded(true); document.querySelector('[data-tab=mats]').click()");
    await wait(300);
    t.check('character mode 재료: the same columns (재료 · 필요 · 캐릭 · 계정 · 할 일)', JSON.stringify(await js("[...document.querySelectorAll('#tab-mats table.mats th')].map((e) => e.textContent)")) === '["재료","필요","캐릭","계정",""]');
    const cm = await read();
    const st = V.before.mats.rows.find((r) => r.name === '강철괴');
    t.check('...캐릭 = this character\'s own (bag + character storage); the tooltip: 이 캐릭터 남은 양 기준, no 본캐 row',
      cm['강철괴'].cells[1] === fmtK(st.main) && /이 캐릭터 남은 양 기준$/.test(cm['강철괴'].tip.sub) && !cm['강철괴'].tip.rows.some(([k]) => k === '본캐'), JSON.stringify(cm['강철괴']));
    t.check('...the auction switch here too, and the rows\' right-click (data-mat)', await js("!!document.querySelector('#tab-mats .auction') && document.querySelectorAll('#tab-mats tr[data-mat]').length > 3"));
    for (const [w, text] of [[180, 1], [180, 1.5], [278, 1], [278, 1.5]]) {
      ov.setContentSize(w, 760);
      ov.webContents.send('feed', { type: 'window', text: text * 100, align: 'left', expanded: true });
      await wait(300);
      const f = await fit();
      t.check(`character mode, width ${w}, 글자 ${text * 100}%: no sideways scroll, numbers whole, names readable`, f.over <= 0 && !f.cut.length && f.names, JSON.stringify(f));
      await shot(`char-mats-${w}-${text * 100}`, 460);
    }
    ov.setContentSize(330, 760);
    ov.webContents.send('feed', { type: 'window', text: 100, align: 'left', expanded: true });
    await wait(300);
    await shot('char-mats');

    // the icons with their words
    await js(`(() => { const d = document.createElement('div'); d.id = 'iconsheet';
      d.style.cssText = 'position:fixed;left:0;top:0;z-index:99;background:#1b1f27;color:#e7e3da;padding:10px 14px;font:13px "Malgun Gothic";border-radius:8px';
      for (const [k, w, svg] of window.__matIcons()) { const r = document.createElement('div'); r.style.cssText = 'display:flex;align-items:center;gap:8px;margin:3px 0';
        const s = document.createElement('span'); s.innerHTML = svg; s.style.cssText = 'width:16px;height:16px;display:inline-block';
        s.firstChild.style.cssText = 'width:16px;height:16px'; r.append(s, document.createTextNode(w)); d.append(r); }
      document.body.append(d); })()`);
    await wait(150);
    const box = await js("(() => { const r = document.getElementById('iconsheet').getBoundingClientRect(); return [Math.ceil(r.width), Math.ceil(r.height)]; })()");
    fs.writeFileSync(path.join(out, 'icons.png'), (await ov.webContents.capturePage({ x: 0, y: 0, width: box[0], height: box[1] })).toPNG());
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
