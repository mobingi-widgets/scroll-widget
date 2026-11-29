// 창고 tab (user 2026-11-29), what is seen, offscreen - no game: the numbers are feed.store_view's own, on made-up
// stock in a temp folder (python) set from the week's need, so the rows land on 0 · 60 · 100 · 240 · 450 %:
// - 창고 is a tab of the character mode (품목 · 재료 · 창고 · 기록); a red dot on it while a row has one
// - the table: 재료 · 인벤 · 창고 · 계정 - no 비축 column: the 비축율 is the row's background bar, a layer per 100 %
//   from the same start (each darker), 4 at most; a row with no week's need has none and is greyed
// - dots by account storage alone: red = out of account storage and short there (up to the tab), blue = out of it
//   while account storage holds a week, or nothing needs it, or it is this character's share of a shared product
//   (the row only - a blue alone leaves the tab clean)
// - the row's tooltip: 비축 n% · 약 x주치, the week's need, held, each place; the dot's reason; 계정 n% · 전체 m%
// - no sideways scroll at 180 / 278 x 글자 100 / 150 %: the name ends in ..., the numbers stay whole (1.6k narrow)
// - the auction switches: a click says which (main.js keeps it); bought, the inputs below it have no need (why)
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
    'feed.STORE["bought"] = set()',
    'N = feed.week_need(rec, R, feed.PER_WEEK)',
    'P = round(N["마법 유탄 부품"] * .6)',
    '# (the 비축율 counts what is held above: 유탄 부품 P -> 마나석 P x 3 / 5, 합금강괴 3 -> 강철괴 3 · 동 광석 15 - taken off so the',
    '#  rows land on 60 · 100 · 240 · 450 %; 석탄 holds none itself - its bar is all from above)',
    'pl = {"inventory": {"강철괴": 40, "연금술 부스러기": 5, "마나석": 10}, "character_storage": {"합금강괴": 3},',
    '      "account_storage": {"마법 유탄 부품": P, "마나석": N["마나석"] - 10 - P * 3 // 5,',
    '                          "강철괴": round(N["강철괴"] * 2.4) - 40 - 3, "동 광석": round(N["동 광석"] * 4.5) - 15}}',
    'out = {"need": N}',
    'for name, b in (("before", set()), ("after", {"합금강괴"})):',
    '    feed.STORE["bought"] = b',
    '    out[name] = feed.store_view(rec, None, R, {}, pl["account_storage"], pl)',
    'feed.STORE["bought"] = set()',
    'pl2 = {"inventory": {"강철괴": 40}, "account_storage": {"강철괴": 600, "마나석": 120}}',
    'out["blue"] = feed.store_view(rec, None, R, {}, pl2["account_storage"], pl2)',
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
    const shot = async (name, h) => fs.writeFileSync(path.join(out, `${name}.png`), (await ov.webContents.capturePage(h ? { x: 0, y: 0, width: ov.getContentSize()[0], height: h } : undefined)).toPNG());
    // every row: its name, dot, greyed, numbers, bar layers (the gradients' stops), tooltip
    const read = () => js(`Object.fromEntries([...document.querySelectorAll('#tab-store tr')].slice(1).map((tr) => [tr.cells[0].textContent, {
      dot: tr.querySelector('.rdot') ? (tr.querySelector('.rdot.blue') ? 'blue' : 'red') : '', quiet: tr.classList.contains('quiet'),
      cells: [...tr.cells].slice(1).map((c) => c.textContent),
      bars: [...(tr.style.backgroundImage || '').matchAll(/var\\(--bar\\) ([0-9.]+)%/g)].map((m) => Math.round(Number(m[1]))).reverse(),
      tip: tr.tipModel || null }]))`);
    await show(V.before);
    t.check('the character mode\'s tabs: 품목 · 재료 · 창고 · 기록', (await js("[...document.querySelectorAll('#ptabs button')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.textContent.replace(/\\s/g, ''))")).join(',') === '품목,재료,창고,기록');
    await js("window.__setExpanded(true); document.querySelector('[data-tab=store]').click()");
    await wait(300);
    t.check('a red dot on the tab (a red row)', await js("document.querySelector('[data-tab=store]').classList.contains('dotted') && getComputedStyle(document.querySelector('[data-tab=store]'), '::after').position === 'absolute'"));
    t.check('the table: 재료 · 인벤 · 창고 · 계정 (no 비축 column)', JSON.stringify(await js("[...document.querySelectorAll('#tab-store th')].map((e) => e.textContent)")) === '["재료","인벤","창고","계정"]');
    let by = await read();
    const names = Object.keys(by);
    t.check('no finished equipment, the shared products first', !by['론 엣지소드S'] && names[0] === '마법 유탄 부품', JSON.stringify(names));
    const bars = (n) => JSON.stringify(by[n] && by[n].bars);
    t.check('bars: 유탄 부품 60 % = one layer to 60 %', bars('마법 유탄 부품') === '[60]', bars('마법 유탄 부품'));
    t.check('...마나석 100 % = one full layer', bars('마나석') === '[100]', bars('마나석'));
    t.check('...강철괴 240 % = two full layers and a third to 40 %', bars('강철괴') === '[100,100,40]', bars('강철괴'));
    t.check('...동 광석 450 % = stops at 4 layers (the 4th full), the exact value in the tooltip', bars('동 광석') === '[100,100,100,100]' && by['동 광석'].tip.sub.startsWith('비축 450%'), `${bars('동 광석')} ${by['동 광석'].tip.sub}`);
    const coal = V.before.rows.find((r) => r.name === '석탄');
    t.check('...석탄: none of its own, its bar all from what is held above (강철괴 · 합금강괴), the tooltip says 상위 환산',
      coal.held === 0 && coal.credit > 0 && JSON.parse(bars('석탄')).length === Math.min(4, Math.ceil(coal.ratio))
      && /^비축 \d+% = 직접 0 \+ 상위 환산 [\d,]+ \(.*강철괴 [\d,]+개분/.test(by['석탄'].tip.note), JSON.stringify([coal, by['석탄'].tip.note]));
    t.check('dots: 마나석 (10 in the bag, account short) and 합금강괴 (3 in character storage) red',
      by['마나석'].dot === 'red' && by['합금강괴'].dot === 'red', JSON.stringify([by['마나석'].dot, by['합금강괴'].dot]));
    t.check('...강철괴 blue: 40 in the bag but account storage alone holds a week', by['강철괴'].dot === 'blue', by['강철괴'].dot);
    t.check('...none where nothing is out (유탄 부품 · 동 광석 · 석탄)', !by['마법 유탄 부품'].dot && !by['동 광석'].dot && !by['석탄'].dot);
    t.check('연금술 부스러기: greyed, no dot (account storage does not take it)', !by['연금술 부스러기'].dot && by['연금술 부스러기'].quiet);
    const tip = by['강철괴'].tip;
    t.check('the row\'s tooltip: 비축 240% · 약 2.4주치, the week\'s need, held, each place',
      tip && tip.title === '강철괴' && tip.sub === '비축 240% · 약 2.4주치' && tip.rows.map((r) => r[0]).join(',') === '한 주 필요,보유,인벤,캐릭터 창고,계정 창고'
      && tip.rows[0][1] === Number(V.need['강철괴']).toLocaleString('ko-KR'), JSON.stringify(tip));
    t.check('...the blue dot\'s reason, and the dot vs the bar (계정 n% · 전체 240%)',
      /파란 점: 인벤에 있음 — 계정 창고는 이미 충분\(계정 \d+%\)/.test(tip.note) && /계정 \d+% · 전체 240%/.test(tip.note), tip.note);
    t.check('...the red one: 계정 창고로 옮기면 다른 캐릭터도 씀 — 계정 n%', /빨간 점: 계정 창고로 옮기면 다른 캐릭터도 씀 — 계정 \d+%/.test(by['마나석'].tip.note), by['마나석'].tip.note);
    await shot('store-before');

    // no sideways scroll, any width / 글자 %: the name may end in ..., a number never cut; narrow = short numbers
    const fit = () => js(`(() => {
      const box = document.getElementById('tab-store');
      const tds = [...box.querySelectorAll('td.r, th.r')];
      return { over: box.scrollWidth - box.clientWidth, cut: tds.filter((c) => c.scrollWidth > c.clientWidth + 1).map((c) => c.textContent),
        ellipsis: [...box.querySelectorAll('td.name')].some((c) => c.scrollWidth > c.clientWidth + 1),
        ore: [...box.querySelectorAll('tr')].find((tr) => tr.cells[0].textContent === '동 광석').cells[3].textContent, tab: (() => { const b = document.querySelector('[data-tab=store]'); return b.scrollWidth - b.clientWidth; })() };
    })()`);
    const ore = Number(V.before.rows.find((r) => r.name === '동 광석').acc);
    for (const [w, text] of [[180, 1], [180, 1.5], [278, 1], [278, 1.5]]) {
      ov.setContentSize(w, 760);
      ov.webContents.send('feed', { type: 'window', text: text * 100, align: 'left', expanded: true });
      await wait(300);
      const f = await fit();
      const wide = w === 278 && text === 1;
      t.check(`width ${w}, 글자 ${text * 100}%: no sideways scroll, no number cut (the name column may end in ...), the 창고 tab's label whole with its dot${wide ? '' : ', the numbers short'}`,
        f.over <= 0 && !f.cut.length && f.tab <= 1 && f.ore === (wide ? ore.toLocaleString('ko-KR') : `${Math.floor(ore / 100) / 10}k`), JSON.stringify(f));
      await shot(`store-${w}-${text * 100}`, 420);
    }
    ov.setContentSize(330, 760);
    ov.webContents.send('feed', { type: 'window', text: 100, align: 'left', expanded: true });
    await wait(300);

    await js("[...document.querySelectorAll('#tab-store .chip')].find((c) => c.textContent === '합금강괴').click()");
    await wait(150);
    t.check('the auction switch: a click says which (합금강괴)', ui[0] === '합금강괴', JSON.stringify(ui));
    await show(V.after);
    by = await read();
    t.check('bought: 동 광석 has no need - greyed, no bar, the tooltip says why', by['동 광석'].quiet && bars('동 광석') === '[]'
      && /한 주 필요 0: 합금강괴 경매 구매로 빠짐/.test(by['동 광석'].tip.note || ''), JSON.stringify(by['동 광석']));
    t.check('...the switch shows on', await js("[...document.querySelectorAll('#tab-store .chip')].find((c) => c.textContent === '합금강괴').classList.contains('teal')"));
    await shot('store-after');
    await show(V.blue);
    by = await read();
    t.check('only a blue row: the row has it, the tab none', by['강철괴'].dot === 'blue'
      && await js("!document.querySelector('[data-tab=store]').classList.contains('dotted') && getComputedStyle(document.querySelector('[data-tab=store]'), '::after').content === 'none'"));
    await shot('store-blue');
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
