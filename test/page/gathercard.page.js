// 채집 100 on a material row (user 2026-11-29), what is seen, offscreen - no game, no feed: main.js matMenuItems /
// matMenuAct (pulled out with their stand-ins) as order-ui.js's matExtra / matExtraAct:
// - the menu: after the row's title, "채집 100 −5" with the wing, its tip (the nearest spot, up to 100, stops on the wrong
//   spot / the bag); greyed with the reason (a byproduct, someone else driving)
// - picked the first time -> 채집's own consent card (not crafting's): the connector, 채집 only, 5 a call, the walk, the
//   wrong spot / the bag, fishing, the card, the AI-run check, kept / 채집 철회
// - 동의하고 계속 -> kept for 채집 only; the plan asked: what gather, consent {gather: 1}
// - the confirm card: 최대 100개 · 날개 예상 5 · 잔액 · the bag; the walk, the wrong-spot items named, the 88 %; 채집 100
//   -> order-run what gather, crafts 1, consent {gather: 1}
// Pictures: <MOBINGI_TEST_OUT>/gathercard/menu.png, consent-gather.png, confirm-gather.png
const { app, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const { SRC, SHARED, out: OUTDIR } = require('../lib/env');
const { load } = require('../lib/extract');
const t = require('../lib/check')();
const out = OUTDIR('gathercard');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const PLAN = { ok: true, kind: 'gather', item: '통나무', key: '1030|궁수', n: 1, forbid: ['조개'], wings: 1234, wings_est: 5,
  bag: { cur: 512, max: 1030, pct: 49.7, limit: 88 } };

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    const lib = require(path.join(SRC, 'order-ui.js'));
    const ctx = require(path.join(SHARED, 'ctxmenu.js'));
    // (the stand-ins are taken as they are when the pieces load: cfg changes in place, the hooks load after ui exists)
    const cfg = { orders: { craft: { edition: lib.KINDS.craft.edition, at: 'x' } } };
    const fed = [];
    let menu = null;
    let hooks = null;
    const area = screen.getPrimaryDisplay().workArea;
    const ui = lib.create({
      cfg: () => cfg, saveCfg: (p) => { Object.assign(cfg, p); }, toFeed: (o) => fed.push(o), toPage: () => {}, notify: () => true, zoom: () => 1,
      near: () => ({ x: area.x, y: area.y, width: area.width, height: area.height }), avoid: () => [], openMenu: (build, act) => { menu = { build, act }; }, title: '시험',
      matExtra: (name, snap) => hooks.matMenuItems(name, snap), matExtraAct: (id, opt, name) => hooks.matMenuAct(id, opt, name),
    });
    hooks = load(path.join(SRC, 'main.js'), ['matMenuItems', 'matMenuAct'], { cfg, orderLib: lib, orderUi: ui }).api;
    const G = { label: '채집 100', disabled: false, why: null };
    const snapOf = (g) => ({ type: 'snapshot', items: [], connector: 'ok', status: 'ok', order: null, mat_orders: { 통나무: { gather: g } } });
    ui.onFeed(snapOf(G));
    t.check('right-click on a gatherable row (no 가공 / 제작 there) -> a menu', ui.matMenuFor('통나무') === true && !!menu);
    let items = menu.build();
    const line = items.find((x) => x.id === 'gather-100');
    t.check('the menu: the row\'s title, then 채집 100 −5 with the wing; its tip says where and when it stops (first time: consent)',
      items[0].type === 'title' && items[0].label === '통나무' && line && line.icon === 'wing' && line.value === '−5' && !line.disabled
      && /가장 가까운 채집처/.test(line.tip) && /88%/.test(line.tip) && /동의부터/.test(line.tip), JSON.stringify(items));
    fs.writeFileSync(path.join(out, 'menu.png'), await ctx.shot({ items, zoom: 1 }));
    ui.onFeed(snapOf({ label: '채집 100', disabled: true, why: '돌멩이 — 석탄·철 광석·동 광석 채집 부산물' }));
    ui.matMenuFor('통나무');
    items = menu.build();
    t.check('...greyed with why (a byproduct)', items.find((x) => x.id === 'gather-100').disabled && /부산물/.test(items.find((x) => x.id === 'gather-100').tip));
    ui.onFeed(snapOf(G));
    ui.matMenuFor('통나무');
    const card = () => ui.window();
    const js = (c) => card().webContents.executeJavaScript(c);
    const settled = async () => {
      for (let i = 0; i < 40 && !(card() && card().isVisible() && !card().webContents.isLoading()); i += 1) await wait(50);
      await wait(350);
    };
    menu.act('gather-100');
    await settled();
    t.check('picked, crafting agreed but not 채집 -> 채집\'s own consent card', !!card() && fed.length === 0
      && await js("document.getElementById('title').textContent") === '정령의 날개 소모 기능 동의 — 채집');
    const txt = await js("[...document.querySelectorAll('#warn li')].map((e) => e.textContent)");
    t.check('...its lines: up to 100, 채집 only, 5 a call, the nearest spot, wrong spot / 88 %, fishing, the card, the AI-run check, 채집 철회',
      txt.length === 9 && /최대 100개/.test(txt[0]) && /채집에만 해당/.test(txt[1]) && /정령의 날개 5/.test(txt[2]) && /가장 가까운 채집처/.test(txt[3])
      && /엉뚱한 채집처/.test(txt[4]) && /88%/.test(txt[4]) && /낚시 전용/.test(txt[5]) && /채집 철회/.test(txt[8]), JSON.stringify(txt));
    fs.writeFileSync(path.join(out, 'consent-gather.png'), (await card().webContents.capturePage()).toPNG());
    await js("document.getElementById('yes').click()");
    await wait(300);
    const ask = fed.find((o) => o.cmd === 'order-plan');
    t.check('동의하고 계속 -> kept for 채집 only (crafting\'s untouched); the plan asked: what gather, consent {gather: 1}',
      cfg.orders.gather && cfg.orders.gather.edition === lib.KINDS.gather.edition && cfg.orders.craft.at === 'x'
      && ask && ask.what === 'gather' && ask.item === '통나무' && JSON.stringify(ask.consent) === JSON.stringify({ gather: lib.KINDS.gather.edition }), JSON.stringify([cfg.orders, ask]));
    ui.onFeed({ type: 'order-plan', seq: ask.seq, plan: PLAN });
    await wait(400);
    const facts = await js("[...document.querySelectorAll('#facts .k')].map((e) => e.textContent + '=' + e.nextElementSibling.textContent)");
    const warn = await js("[...document.querySelectorAll('#warn li')].map((e) => e.textContent)");
    t.check('the confirm card: 최대 100개 (one call, the nearest spot), wings 예상 5 · 잔액, the bag',
      /채집=최대 100개/.test(facts.join('|')) && /정령의 날개=예상 5 · 잔액 1,234/.test(facts.join('|')) && /가방=512 \/ 1,030 \(49.7%\)/.test(facts.join('|')), JSON.stringify(facts));
    t.check('...the walk, the wrong-spot item named (조개), the 88 %; its button 채집 100',
      warn.some((w) => /가장 가까운 채집처로 걸어갑니다/.test(w)) && warn.some((w) => /조개/.test(w)) && warn.some((w) => /88%/.test(w))
      && await js("document.getElementById('yes').textContent") === '채집 100', JSON.stringify(warn));
    fs.writeFileSync(path.join(out, 'confirm-gather.png'), (await card().webContents.capturePage()).toPNG());
    await js("document.getElementById('yes').click()");
    await wait(300);
    const go = fed.find((o) => o.cmd === 'order-run');
    t.check('채집 100 -> order-run: what gather, crafts 1, the key, consent {gather: 1}',
      go && go.what === 'gather' && go.item === '통나무' && go.crafts === 1 && go.key === PLAN.key && JSON.stringify(go.consent) === JSON.stringify({ gather: 1 }), JSON.stringify(go));
    const lines = lib.menuLines({ consents: cfg.orders });
    t.check('☰: 제작 · 채집 agreed -> a 철회 each (채집 철회)', lines[0].actions.some((a) => a.id === 'order-revoke-gather' && a.text === '채집 철회'), JSON.stringify(lines[0]));
  } catch (e) {
    t.fail('exception', e);
  }
  app.exit(t.done() ? 0 : 1);
});
