// The two modes (user 2026-11-29: (잠금)(계정)(캐릭터명)(☰)), what is seen, offscreen - no game (the demo snapshot,
// made up through and through):
// - 계정 and the character's name are the mode buttons: a closed list opens on the one pressed; the open mode's
//   button folds it; the other one switches. The name's right-click names / renames the character (its click was that).
// - each mode its tabs - 캐릭터: 품목 · 재료 · 창고 · 기록, 계정: 품목 · 캐릭 · 재료 · 스킬 · 기록 - and its last tab kept;
//   재료 is the character's in one, everyone's in the other (no flip on a second click any more)
// - a red dot of a mode not shown (folded, or the other mode open) on its button: the 창고 tab's on the name
// - 계정's 품목: the items x every character - ✓ reported, n quests left, ? a character not seen this week
// - the head and both tab lines on one line, no label cut: width 180 / 278 x 글자 100 / 150 % (pictures of each)
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, ROOT, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('modes');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const keep = [];
  try {
    const ui = [];
    ipcMain.on('ui', (_e, action, arg) => ui.push([action, arg]));
    const ov = new BrowserWindow({ width: 330, height: 760, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    keep.push(ov);
    await ov.loadFile(path.join(SRC, 'index.html'));
    const js = (c) => ov.webContents.executeJavaScript(c);
    const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'demo-snapshot.json'), 'utf8'));
    // the grid's numbers (made up): per character per item [bought, used, reported]; one character not seen yet
    const items = demo.items.map((i) => i.item);
    const chars = demo.chars.map((c, k) => ({ ...c, per: Object.fromEntries(items.map((it, j) => [it, [3, 3, (j + k) % 3 === 0 ? 0 : 1]])) }));
    const snap = (store) => ({ ...demo, chars, overall: { ...demo.overall, quests_per_item: 1, target: chars.length + 1, seen: chars.length }, store });
    const dot = { rows: [{ name: '강철괴', level: 1, inv: 40, char: 0, acc: 600, held: 640, need: 252, ratio: 2.54, storable: true, dot: true, shared: false, others: [] }],
      dot: true, bought: [], auction: ['합금강괴', '상급 옷감', '상급 가죽'], target: 6 };
    const clean = { ...dot, rows: dot.rows.map((r) => ({ ...r, inv: 0, dot: false })), dot: false };
    ov.webContents.send('feed', snap(dot));
    await wait(300);
    const visibleTabs = () => js("[...document.querySelectorAll('#ptabs button')].filter((b) => getComputedStyle(b).display !== 'none').map((b) => b.textContent.replace(/\\s/g, '')).join(',')");
    const state = () => js("({ open: document.body.classList.contains('expanded'), mode: document.body.dataset.mode, tab: (document.querySelector('#ptabs button.on') || {}).dataset?.tab, nameDot: document.getElementById('charpill').classList.contains('dotted'), accDot: document.getElementById('toggle').classList.contains('dotted') })");
    const shot = async (name) => fs.writeFileSync(path.join(out, `${name}.png`), (await ov.webContents.capturePage()).toPNG());

    t.check('the head: 계정 · the name · ☰ (no 납품)', await js("document.getElementById('toggle').textContent === '계정' && !document.getElementById('chev')"));
    let s = await state();
    t.check('folded at first, the character mode set; its 창고 dot on the name', !s.open && s.mode === 'char' && s.nameDot && !s.accDot, JSON.stringify(s));
    await shot('char-folded-dot');
    await js("document.getElementById('charpill').click()");
    await wait(200);
    s = await state();
    t.check('the name -> opens the character mode (품목 · 재료 · 창고 · 기록); its dot leaves the name (the 창고 tab has it)', s.open && s.mode === 'char'
      && (await visibleTabs()) === '품목,재료,창고●,기록'.replace('●', '') && !s.nameDot, `${JSON.stringify(s)} ${await visibleTabs()}`);
    await js("document.querySelector('[data-tab=items]').click()");
    await wait(150);
    const towns = await js("[...document.querySelectorAll('#tab-items .row[data-item]')].map((r) => [(r.querySelector('.chip.town') || {}).textContent, r.classList.contains('newtown')])");
    t.check('품목 town by town (the snapshot\'s order): 이멘 first, 티르 last, a line at each of the 4 changes and only there',
      towns.length === items.length && towns[0][0] === '이멘' && towns[towns.length - 1][0] === '티르'
      && towns.every(([tw, line], k) => line === (k > 0 && towns[k - 1][0] !== tw)) && towns.filter(([, line]) => line).length === 4, JSON.stringify(towns));
    await shot('char-open-items');
    await js("document.querySelector('[data-tab=store]').click()");
    await wait(150);
    await shot('char-open-store');
    // a head-level dot, one form (user 2026-11-29): every dotted button's dot is its ::after in the top-right corner -
    // nothing before the label, no element inside it (the label's width and place never change)
    const dotForm = () => js(`[...document.querySelectorAll('.head .pill, #ptabs button')].filter((b) => b.classList.contains('dotted') && getComputedStyle(b).display !== 'none').map((b) => {
      const a = getComputedStyle(b, '::after'), bf = getComputedStyle(b, '::before'), r = b.getBoundingClientRect();
      return { b: b.id || b.dataset.tab, corner: a.position === 'absolute' && a.top === '2px' && a.right === '2px' && a.width === '6px',
        before: bf.content !== 'none' && bf.content !== 'normal', inside: !!b.querySelector('.rdot'), cut: b.scrollWidth > b.clientWidth + 1 };
    })`);
    const df1 = await dotForm();
    t.check('character mode open: the 창고 tab\'s dot in its top-right corner, the label whole', df1.length === 1 && df1[0].b === 'store'
      && df1.every((d) => d.corner && !d.before && !d.inside && !d.cut), JSON.stringify(df1));
    await js("document.getElementById('toggle').click()");
    await wait(200);
    s = await state();
    t.check('계정 -> switches, open (품목 · 캐릭 · 재료 · 스킬 · 기록); the character\'s dot back on the name', s.open && s.mode === 'account'
      && (await visibleTabs()) === '품목,캐릭,재료,스킬,기록' && s.nameDot && s.tab === 'grid', `${JSON.stringify(s)} ${await visibleTabs()}`);
    const df2 = await dotForm();
    t.check('...the name\'s dot: the same corner form (not before the name)', df2.length === 1 && df2[0].b === 'charpill'
      && df2.every((d) => d.corner && !d.before && !d.inside), JSON.stringify(df2));
    await shot('head-dots-account');
    const grid = await js("[...document.querySelectorAll('#tab-grid tr')].map((tr) => [...tr.cells].map((c) => c.textContent))");
    t.check(`계정's 품목: ${items.length} items x ${chars.length} characters + one not seen (?)`, grid.length === items.length + 1 && grid[0].length === chars.length + 2 && grid[1][grid[1].length - 1] === '?', JSON.stringify(grid.slice(0, 3)));
    t.check('...✓ where reported, 1 where a quest is left', grid.slice(1).every((row) => row.slice(1, -1).every((v) => v === '✓' || v === '1')) && grid.slice(1).some((row) => row.includes('1')) && grid.slice(1).some((row) => row.includes('✓')));
    t.check('column heads: two letters - first and last when names start alike (the fixture names share a start)',
      JSON.stringify(grid[0].slice(1, -1)) === JSON.stringify(chars.map((c) => c.name[0] + c.name[c.name.length - 1])), JSON.stringify(grid[0]));
    t.check('the grid town by town: a line where the town changes (4), its short name on the first row (이멘 · 반호 · 콜헨 · 던바 · 티르)',
      await js("document.querySelectorAll('#tab-grid tr.newtown').length") === 4
      && (await js("[...document.querySelectorAll('#tab-grid .gtown')].map((e) => e.textContent).join(',')")) === '이멘,반호,콜헨,던바,티르');
    await shot('account-open-grid');
    // before the weekly reset: a started, unreported quest - "!" in its cell, a line in the band (the character's)
    const cur = chars.find((c) => c.current) || chars[0];
    const risky = items[1];
    ov.webContents.send('feed', { ...snap(dot), at_risk: { reset: '2026-11-30', hours: 3, count: 1, chars: { [cur.key]: [risky] }, mine: [risky] } });
    await wait(250);
    const col = chars.indexOf(cur) + 1;
    t.check('the reset near: "!" in the cell of the started, unreported quest', await js(`document.querySelectorAll('#tab-grid tr')[2].cells[${col}].textContent`) === '!');
    t.check('...and the band says it for this character (사라질 퀘스트 1)', await js("document.getElementById('banners').textContent.includes('사라질 퀘스트 1')"));
    await shot('account-risk');
    ov.webContents.send('feed', snap(dot));
    await wait(150);
    await js("document.querySelector('[data-tab=skills]').click()");
    await wait(100);
    await js("document.getElementById('charpill').click()");
    await wait(150);
    t.check('back to the character: its last tab (창고)', (await state()).tab === 'store');
    await js("document.getElementById('toggle').click()");
    await wait(150);
    t.check('...and 계정 kept its own (스킬)', (await state()).tab === 'skills');
    await js("document.getElementById('toggle').click()");
    await wait(150);
    s = await state();
    t.check('the open mode\'s button again -> folds', !s.open && s.mode === 'account' && s.nameDot, JSON.stringify(s));
    await shot('account-folded-dot');
    ov.webContents.send('feed', snap(clean));
    await wait(200);
    t.check('nothing to move: no dot anywhere', !(await state()).nameDot);
    await shot('account-folded-nodot');
    ui.length = 0;
    await js("document.getElementById('charpill').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
    await wait(200);
    t.check('the name\'s right-click: naming it (the input, keyboard asked for)', await js("!!document.getElementById('rename-input')") && ui.some(([a, v]) => a === 'focus' && v === true));
    await js("document.getElementById('rename-input') && document.getElementById('rename-input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))");
    await wait(100);
    await js("document.getElementById('charpill').click()");
    await wait(150);

    // the head and both tab lines: one line, no label cut (a cut label is how an overflow shows: nothing wraps)
    const fit = () => js(`(() => {
      const line = (els) => new Set(els.map((e) => Math.round(e.getBoundingClientRect().top))).size;
      const head = [...document.querySelectorAll('.head > *')].filter((e) => getComputedStyle(e).display !== 'none');
      const tabs = [...document.querySelectorAll('#ptabs button')].filter((b) => getComputedStyle(b).display !== 'none');
      const cut = (e) => e.scrollWidth > e.clientWidth + 1;
      return { head: line(head), headCut: head.filter((e) => e.id !== 'charpill' && cut(e)).map((e) => e.id || e.className), tabs: line(tabs), tabCut: tabs.filter(cut).map((b) => b.textContent) };
    })()`);
    for (const m of ['char', 'account']) {
      if ((await state()).mode !== m) await js(`document.getElementById('${m === 'char' ? 'charpill' : 'toggle'}').click()`);
      await wait(100);
      for (const [w, text] of [[180, 1], [180, 1.5], [278, 1], [278, 1.5]]) {
        ov.setContentSize(w, 760);
        ov.webContents.send('feed', { type: 'window', text: text * 100, align: 'left', expanded: true });
        await wait(220);
        const f = await fit();
        t.check(`${m}, width ${w}, 글자 ${text * 100}%: the head and the tabs one line each, nothing cut (the name may shorten)`,
          f.head === 1 && !f.headCut.length && f.tabs === 1 && !f.tabCut.length, JSON.stringify(f));
        fs.writeFileSync(path.join(out, `fit-${m}-${w}-${text * 100}.png`), (await ov.webContents.capturePage({ x: 0, y: 0, width: w, height: 300 })).toPNG());
      }
    }
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
