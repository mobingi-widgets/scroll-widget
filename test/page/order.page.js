// 게임 내 지시 (user 2026-11-29, opt-in), what is seen, offscreen - no game, no feed:
// - the item row's right-click menu (order-ui.js rowMenu): nothing while off; 제작 (n개까지) when it can; greyed
//   with the reason (the AI connector closed, not reachable, another order running, the row's own reason); 멈춤
//   while its order runs. The ☰ lines: the switch, and the running order with 멈춤.
// - the module: ☰ switch off -> the consent card (its lines, 취소 / 동의하고 켜기); agreed -> kept with its edition;
//   off -> withdrawn at once. A row's 제작 -> the confirmation card, waiting for the numbers, then the plan (what it
//   makes, the quest, the materials, wings, the bag, warnings) - its 확인 sends the order; a plan that cannot
//   run says why with 닫기 only. Both cards at zoom 1 / 1.5 / 2.4: the whole card, buttons inside (pictures).
// - the overlay: rows answer a right-click (row-menu), the running order's badge on its row (제 n/m, 확인 창).
const { app, BrowserWindow, ipcMain, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, SHARED, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('order');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const OFFER = { want: 6, crafts: 6, need_crafts: 6, possible: 8, per: 1, goal: 6, have: 0, have_from: 'crafted', shared: false, why: null };
const ROW = { item: '론 엣지소드S', order: OFFER };
const PLAN = {
  ok: true, item: '론 엣지소드S', key: '1030|궁수', char: '시험', crafts: 4, need_crafts: 6, per: 1, goal: 6, have: 0, have_from: 'crafted',
  want: 6, left: 1, made_min: 4, ingredients: [['강철괴', 5], ['가죽', 2]], shared: false, chars: 1, visible: false,
  uses: [{ name: '강철괴', per_craft: 5, use: 20, held: 20 }, { name: '가죽', per_craft: 2, use: 8, held: 30 }],
  wings: 1234, wings_est: 5, bag: { cur: 512, max: 1030, pct: 49.7 },
  warn: ['강철괴 — 이 제작 뒤 0 · 다른 품목에 24 (크레센트 엣지소드)'],
};

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});       // a card closing is often the only window: the suite ends itself
app.whenReady().then(async () => {
  const keep = [];
  try {
    const lib = require(path.join(SRC, 'order-ui.js'));

    // ---- the row menu and the ☰ lines (pure)
    t.check('row menu: nothing while 게임 내 지시 is off', lib.rowMenu({ on: false, item: ROW, connector: 'ok', status: 'ok' }) === null);
    let m = lib.rowMenu({ on: true, item: ROW, connector: 'ok', status: 'ok' });
    let craft = m && m.find((x) => x.id === 'order-craft');
    t.check('row menu: 제작 (6개까지), enabled, says the card comes first', craft && craft.label === '제작 (6개까지)' && !craft.disabled && /확인 카드/.test(craft.tip), JSON.stringify(craft));
    m = lib.rowMenu({ on: true, item: { ...ROW, order: { ...OFFER, crafts: 4, possible: 4 } }, connector: 'ok', status: 'ok' });
    craft = m.find((x) => x.id === 'order-craft');
    t.check('...materials for 4 of 6: the tip says 4/6회만', /4\/6회만/.test(craft.tip), craft.tip);
    craft = lib.rowMenu({ on: true, item: ROW, connector: 'off', status: 'offline' }).find((x) => x.id === 'order-craft');
    t.check('row menu: the AI connector closed -> greyed, "AI 커넥터 꺼짐"', craft.disabled && /AI 커넥터 꺼짐/.test(craft.tip), craft.tip);
    craft = lib.rowMenu({ on: true, item: ROW, connector: 'ok', status: 'offline' }).find((x) => x.id === 'order-craft');
    t.check('row menu: the game not reachable -> greyed', craft.disabled && /연결이 끊겼습니다/.test(craft.tip));
    craft = lib.rowMenu({ on: true, item: { ...ROW, order: { ...OFFER, why: '이번 주 보고 끝' } }, connector: 'ok', status: 'ok' }).find((x) => x.id === 'order-craft');
    t.check('row menu: the row\'s own reason -> greyed with it', craft.disabled && craft.tip === '이번 주 보고 끝');
    const other = { item: '크레센트 엣지소드', phase: 'progress', runs: 1, of: 6 };
    craft = lib.rowMenu({ on: true, item: ROW, connector: 'ok', status: 'ok', order: other }).find((x) => x.id === 'order-craft');
    t.check('row menu: another order running -> greyed, names it', craft.disabled && /크레센트 엣지소드/.test(craft.tip));
    m = lib.rowMenu({ on: true, item: ROW, connector: 'ok', status: 'ok', order: { ...other, item: ROW.item } });
    t.check('row menu: its own order running -> 제작 멈춤', m.some((x) => x.id === 'order-stop') && m.find((x) => x.id === 'order-craft').disabled);
    let lines = lib.menuLines({ on: false });
    t.check('☰: the switch 게임 내 지시, off', lines.length === 1 && lines[0].type === 'toggle' && lines[0].id === 'order-toggle' && !lines[0].on && lines[0].label === '게임 내 지시');
    lines = lib.menuLines({ on: true, connector: 'off' });
    t.check('☰: on with the connector closed -> its tip says it rests', lines[0].on && /쉬는 중/.test(lines[0].tip));
    lines = lib.menuLines({ on: true, connector: 'ok', order: other });
    t.check('☰: a running order -> its line with 멈춤 (■)', lines[0].type === 'line' && /크레센트 엣지소드 1\/6/.test(lines[0].value) && lines[0].actions[0].id === 'order-stop');

    // ---- the module, with stand-ins for main.js
    let cfg = {};
    const saved = [];
    const fed = [];
    const toasts = [];
    let menu = null;
    let z = 1;
    const area = screen.getPrimaryDisplay().workArea;
    const ui = lib.create({
      cfg: () => cfg, saveCfg: (p) => { saved.push(p); cfg = { ...cfg, ...p }; }, toFeed: (o) => fed.push(o), toPage: () => {},
      notify: (o) => { toasts.push(o); return true; }, zoom: () => z,
      near: () => ({ x: area.x, y: area.y, width: area.width, height: area.height }), avoid: () => [],
      openMenu: (build, act) => { menu = { build, act }; }, title: '시험',
    });
    const card = () => ui.window();
    const js = (c) => card().webContents.executeJavaScript(c);
    const settled = async () => {
      for (let i = 0; i < 40 && !(card() && card().isVisible() && !card().webContents.isLoading()); i += 1) await wait(50);
      await wait(350);           // the height report -> setBounds
    };
    const fits = async (name) => {
      const r = await js(`(() => { const c = document.getElementById('card'); const b = [...document.querySelectorAll('#row button')].filter((x) => !x.hidden)
        .map((x) => x.getBoundingClientRect()); return { scroll: c.scrollHeight - c.clientHeight, inside: b.every((x) => x.bottom <= innerHeight && x.top >= 0), n: b.length }; })()`);
      t.check(`${name}: the whole card, no scroll, its buttons inside the window`, r.scroll <= 1 && r.inside && r.n > 0, JSON.stringify(r));
      fs.writeFileSync(path.join(out, `${name}.png`), (await card().webContents.capturePage()).toPNG());
    };

    t.check('module: off at first', ui.on() === false);
    for (const zz of [1, 1.5, 2.4]) {
      z = zz;
      t.check(`☰ switch (off) -> the consent card opens, the menu closes (zoom ${zz})`, ui.menuAct('order-toggle') === false);
      await settled();
      if (zz === 1) {
        const txt = await js("[...document.querySelectorAll('#warn li')].map((e) => e.textContent)");
        t.check('consent card: crafting only, wings 5 a call, a card per order, the walk, the game\'s AI-run check, the connector, off = withdrawn',
          txt.length === 7 && /제작 하나/.test(txt[0]) && /채집·개조는 하지 않습니다/.test(txt[0]) && /정령의 날개 5/.test(txt[1]) && /확인 카드/.test(txt[2])
          && /제작 시설로 걸어갑니다/.test(txt[3]) && /대신 누르지 않습니다/.test(txt[4]) && /일주일간 쓰지 않으면/.test(txt[5]) && /동의를 거둡니다/.test(txt[6]), JSON.stringify(txt));
        t.check('...its buttons: 취소 · 동의하고 켜기', JSON.stringify(await js("[...document.querySelectorAll('#row button')].map((b) => b.textContent)")) === '["취소","동의하고 켜기"]');
      }
      await fits(`consent-${zz}`);
      await js("document.getElementById('no').click()");
      await wait(200);
      t.check(`...취소: closed, still off, nothing saved (zoom ${zz})`, !card() && !ui.on() && saved.length === 0);
    }
    z = 1;
    ui.menuAct('order-toggle');
    await settled();
    await js("document.getElementById('yes').click()");
    await wait(200);
    t.check('동의하고 켜기: on, kept with the edition', ui.on() && cfg.orders && cfg.orders.edition === lib.ORDER_EDITION && !!cfg.orders.at);
    t.check('...a toast says how to use it', toasts.some((x) => /우클릭/.test(x.text)));
    t.check('☰ switch (on) -> off at once, withdrawn (the menu stays)', ui.menuAct('order-toggle') === true && !ui.on() && cfg.orders === null);
    t.check('...off: a right-click offers nothing', ui.rowMenuFor(ROW.item) === false);
    cfg.orders = { edition: lib.ORDER_EDITION + 1, at: 'x' };
    t.check('an agreement to another edition counts as off (asked again)', !ui.on());
    cfg.orders = { edition: lib.ORDER_EDITION, at: 'x' };

    // a row's 제작 -> the confirmation card
    ui.onFeed({ type: 'snapshot', items: [ROW], connector: 'ok', status: 'ok', order: null });
    t.check('right-click on a row -> the menu at the pointer', ui.rowMenuFor(ROW.item) === true && !!menu);
    t.check('...its items are the row menu', JSON.stringify(menu.build()) === JSON.stringify(lib.rowMenu({ on: true, item: ROW, connector: 'ok', status: 'ok', order: null })));
    for (const zz of [1, 1.5, 2.4]) {
      z = zz;
      fed.length = 0;
      menu.act('order-craft');
      await settled();
      const ask = fed.find((o) => o.cmd === 'order-plan');
      t.check(`제작 -> the feed is asked for the plan (free reads), with the consent edition (zoom ${zz})`, ask && ask.item === ROW.item && ask.consent === lib.ORDER_EDITION);
      if (zz === 1) {
        t.check('...the card waits for it: 확인 greyed', await js("document.getElementById('yes').disabled") === true);
        await fits('confirm-loading-1');
      }
      ui.onFeed({ type: 'order-plan', seq: ask.seq - 1, plan: { ...PLAN, crafts: 1 } });
      await wait(100);
      t.check('...an answer to an older ask is dropped', await js("document.getElementById('yes').disabled") === true);
      ui.onFeed({ type: 'order-plan', seq: ask.seq, plan: PLAN });
      await settled();
      if (zz === 1) {
        const f = await js("[...document.querySelectorAll('#facts .k')].map((e) => e.textContent + '=' + e.nextElementSibling.textContent)");
        t.check('the plan: 제작 4회 → 4개 이상 · quest · materials (use / held) · wings · bag', f.length === 5 && /^제작=4회 → 4개 이상/.test(f[0]) && /필요 6/.test(f[1])
          && /강철괴 20 \/ 보유 20/.test(f[2]) && /가죽 8 \/ 보유 30/.test(f[2]) && /예상 5 · 잔액 1,234/.test(f[3]) && /512 \/ 1,030 \(49.7%\)/.test(f[4]), JSON.stringify(f));
        const w = await js("[...document.querySelectorAll('#warn li')].map((e) => e.textContent)");
        t.check('...lines: 4/6회만, the shared material, the walk, calls split', /4\/6회/.test(w[0]) && /공용 재료: 강철괴/.test(w[1]) && /제작 시설로 이동/.test(w[2]) && /나눠 호출/.test(w[3]), JSON.stringify(w));
        t.check('...its button: 제작 4회', await js("document.getElementById('yes').textContent") === '제작 4회');
      }
      await fits(`confirm-${zz}`);
      if (zz !== 1) { await js("document.getElementById('no').click()"); await wait(150); continue; }
      const preview = await js("document.getElementById('yes').disabled");
      await js("document.getElementById('yes').click()");
      await wait(200);
      const run = fed.find((o) => o.cmd === 'order-run');
      if (preview) t.check('확인 (preview build): greyed, nothing sent', !run);
      else t.check('확인 -> the order: item, the card\'s 4 crafts, its character, the consent edition', run && run.item === ROW.item && run.crafts === 4 && run.key === PLAN.key && run.consent === lib.ORDER_EDITION, JSON.stringify(run));
      t.check('...the card closes', !card() || preview);
      if (preview && card()) { await js("document.getElementById('no').click()"); await wait(150); }
    }
    z = 1;
    menu.act('order-craft');
    await settled();
    const ask = fed.filter((o) => o.cmd === 'order-plan').pop();
    ui.onFeed({ type: 'order-plan', seq: ask.seq, plan: { ok: false, item: ROW.item, why: '가방이 가득 찼습니다 — 정리한 뒤 다시', ...{ uses: PLAN.uses, crafts: 4, need_crafts: 6, per: 1, made_min: 4, have: 0, left: 1, goal: 6, wings: 1234, wings_est: 5, bag: { cur: 1040, max: 1030, pct: 101 } } } });
    await settled();
    t.check('a plan that cannot run: 제작 안 함, why, 닫기 only', await js("document.getElementById('title').textContent.startsWith('제작 안 함') && /가방이 가득/.test(document.getElementById('warn').textContent) && document.getElementById('yes').hidden && document.getElementById('no').textContent === '닫기'"));
    await fits('confirm-refused-1');
    await js("document.getElementById('no').click()");
    await wait(150);

    // events: toasts
    toasts.length = 0;
    ui.onFeed({ type: 'order', phase: 'wait', wait: 'popup', item: ROW.item, runs: 0, of: 4, text: '게임의 확인 창 버튼을 눌러 주세요 (AI 연속 실행 확인)' });
    t.check('the game\'s AI-run check -> an action toast asking for the user\'s click', toasts.length === 1 && toasts[0].level === 'action' && /확인 창/.test(toasts[0].text));
    ui.onFeed({ type: 'order', phase: 'done', item: ROW.item, runs: 4, of: 4, ok: true, text: '제작 완료 · 론 엣지소드S 4개 이상 (4회) · 정령의 날개 5' });
    t.check('...done -> a toast with what was made and the wings', toasts.length === 2 && /제작 완료/.test(toasts[1].text) && toasts[1].level === 'info');

    // the row menu, drawn (README / review)
    const ctx = require(path.join(SHARED, 'ctxmenu.js'));
    fs.writeFileSync(path.join(out, 'row-menu.png'), await ctx.shot({ items: lib.rowMenu({ on: true, item: ROW, connector: 'ok', status: 'ok' }), zoom: 1 }));
    fs.writeFileSync(path.join(out, 'row-menu-off.png'), await ctx.shot({ items: lib.rowMenu({ on: true, item: ROW, connector: 'off', status: 'offline' }), zoom: 1 }));

    // ---- the overlay: right-click, the badge
    const rows = [];
    ipcMain.on('ui', (_e, action, arg) => { if (action === 'row-menu') rows.push(arg); });
    const ov = new BrowserWindow({ width: 300, height: 600, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    keep.push(ov);
    await ov.loadFile(path.join(SRC, 'index.html'));
    const demo = JSON.parse(fs.readFileSync(path.join(SRC, '..', 'docs', 'demo-snapshot.json'), 'utf8'));
    ov.webContents.send('feed', demo);
    await wait(300);
    const first = demo.items[0].item;
    const ojs = (c) => ov.webContents.executeJavaScript(c);
    await ojs(`(() => { const r = document.querySelector('#tab-items [data-item]'); r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); })()`);
    await wait(150);
    t.check('overlay: a right-click on a row asks for its menu (row-menu, the item)', rows[0] === first, JSON.stringify(rows));
    ov.webContents.send('feed', { type: 'order', phase: 'progress', item: first, runs: 2, of: 6, text: 'x' });
    await wait(150);
    t.check('overlay: the running order\'s badge on its row: 제 2/6', await ojs(`[...document.querySelectorAll('#tab-items [data-item]')].find((r) => r.dataset.item === ${JSON.stringify(first)}).textContent.includes('제 2/6')`));
    ov.webContents.send('feed', { type: 'order', phase: 'wait', wait: 'popup', item: first, runs: 2, of: 6, text: 'x' });
    await wait(150);
    t.check('...waiting for the game\'s check: 확인 창', await ojs(`[...document.querySelectorAll('#tab-items [data-item]')].find((r) => r.dataset.item === ${JSON.stringify(first)}).textContent.includes('확인 창')`));
    ov.webContents.send('feed', { type: 'order', phase: 'done', item: first, runs: 6, of: 6, ok: true, text: 'x' });
    await wait(150);
    t.check('...done: the badge goes', !(await ojs("document.getElementById('tab-items').textContent.includes('제 ')")));

    // 보고 자동 체크 (feed.py / autocheck.py): its lines in the band
    const cmds = [];
    ipcMain.on('cmd', (_e, obj) => cmds.push(obj));
    ov.webContents.send('feed', { type: 'auto-report', id: 4242, item: first, kind: 'gear', rise: 1407, char: 'x' });
    await wait(150);
    t.check('auto check: a line "<item> 보고 ✓" with 되돌리기', await ojs(`document.getElementById('banners').textContent.includes(${JSON.stringify(`${first} 보고 ✓`)}) && [...document.querySelectorAll('#banners button')].some((b) => b.textContent === '되돌리기')`));
    await ojs("[...document.querySelectorAll('#banners button')].find((b) => b.textContent === '되돌리기').click()");
    await wait(150);
    t.check('...되돌리기 -> auto-undo with its id; the line goes', cmds.some((c) => c.cmd === 'auto-undo' && c.id === 4242) && !(await ojs("document.getElementById('banners').textContent.includes('보고 ✓')")), JSON.stringify(cmds));
    ov.webContents.send('feed', { type: 'auto-ask', skill: '대장 기술', items: ['론 엣지소드S', '크레센트 엣지소드'], rise: 1300 });
    await wait(150);
    t.check('auto check, two fit: "대장 기술 보고?" with a button per item', await ojs("document.getElementById('banners').textContent.includes('대장 기술 보고?') && [...document.querySelectorAll('#banners button')].filter((b) => /엣지소드/.test(b.textContent)).length === 2"));
    await ojs("[...document.querySelectorAll('#banners button')].find((b) => b.textContent === '크레센트 엣지소드').click()");
    await wait(150);
    t.check('...a pick -> report +1 for it; the line goes', cmds.some((c) => c.cmd === 'report' && c.item === '크레센트 엣지소드' && c.delta === 1) && !(await ojs("document.getElementById('banners').textContent.includes('보고?')")));
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of keep) w.destroy();
  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
