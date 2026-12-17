// A material row's right-click (user 2026-11-29), what is seen, offscreen - no game, no feed:
// - order-ui.js matMenu: 가공 1회 −5 · 최대 가공 N회 −5×N on an intermediate, 제작 1회 · 최대 제작 N개 on a shared product,
//   the wing before each; greyed with the reason (재료 부족 (돌멩이 2/10) · 대기열 가득 — n초 뒤 빔 · AI 커넥터 꺼짐 ·
//   다른 작업 진행 중 - ours or another program's flag); extra lines (채집) after a line
// - the ☰: a 철회 per agreed kind
// - the module: 가공 the first time -> its own consent card (가공), not crafting's; agreed -> kept for altering only, the
//   card goes on to the order's: the queue, the inputs, wings, the bag; 확인 -> order-run what alter, want, n, the
//   consent {alter: edition}. A shared product's 최대 제작 with crafting agreed -> straight to its card (no consent card)
// - pictures: the menus (enabled / greyed / max), the consent card, the confirm cards
const { app, BrowserWindow, screen } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, SHARED, out: OUTDIR } = require('../lib/env');
const t = require('../lib/check')();
const out = OUTDIR('matorder');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const ALT = { kind: 'alter', facility: '금속 가공 시설', per_work: 3, inputs: { 철괴: 3, 석탄: 4 }, known: true, next: null, n: 6,
  short: { name: '철괴', have: 18, per: 3 }, why: null, work: '강철괴' };
const KIT = { kind: 'craft', per: 1, possible: 9, made: 9, calls: 1, calls_known: false, short: { name: '돌멩이', have: 95, per: 10 }, why: null };
const PLAN_ALTER = { ok: true, kind: 'alter', want: 'max', item: '강철괴', key: '1030|궁수', char: '시험', work: '강철괴', n: 6, per_work: 3, made_min: 18, facility: '금속 가공 시설',
  queued: 2, done: 1, next: 120, seconds: 300, known: true, calls: 6, calls_known: true,
  uses: [{ name: '철괴', per_craft: 3, use: 18, held: 18 }, { name: '석탄', per_craft: 4, use: 24, held: 100 }],
  wings: 1234, wings_est: 30, bag: { cur: 512, max: 1030, pct: 49.7 }, warn: [] };
const PLAN_KIT = { ok: true, kind: 'craft', what: 'mat-craft', item: '전문 캠프파이어 키트', key: '1030|궁수', char: '시험', crafts: 9, need_crafts: 9, possible: 9, per: 1,
  made_min: 9, ingredients: [['나뭇가지', 5], ['돌멩이', 10]], visible: true, shared: true, mat: true, calls: 1, calls_known: false, limit: null,
  uses: [{ name: '나뭇가지', per_craft: 5, use: 45, held: 100 }, { name: '돌멩이', per_craft: 10, use: 90, held: 95 }], have: 12,
  wings: 1234, wings_est: 5, bag: { cur: 512, max: 1030, pct: 49.7 }, warn: [] };

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    const lib = require(path.join(SRC, 'order-ui.js'));
    const ctx = require(path.join(SHARED, 'ctxmenu.js'));
    const base = { connector: 'ok', status: 'ok', consents: {} };
    const pick = (m, id) => m && m.find((x) => x.id === id);

    // ---- the menu (pure)
    let m = lib.matMenu({ ...base, name: '강철괴', offers: { alter: ALT } });
    t.check('가공: 1회 −5 and 최대 가공 6회 −30, the wing before each, enabled; nothing agreed: the consent first',
      pick(m, 'mat-alter-one').value === '−5' && pick(m, 'mat-alter-max').label === '최대 가공 6회' && pick(m, 'mat-alter-max').value === '−30'
      && pick(m, 'mat-alter-one').icon === 'wing' && !pick(m, 'mat-alter-max').disabled && /동의부터/.test(pick(m, 'mat-alter-one').tip), JSON.stringify(m));
    t.check('...최대\'s tip: what bounds it (철괴 18 ÷ 3) and that a full queue ends it', /철괴 18 ÷ 3/.test(pick(m, 'mat-alter-max').tip) && /대기열이 차면 멈춤/.test(pick(m, 'mat-alter-max').tip), pick(m, 'mat-alter-max').tip);
    fs.writeFileSync(path.join(out, 'menu-alter.png'), await ctx.shot({ items: m, zoom: 1 }));
    m = lib.matMenu({ ...base, name: '강철괴', offers: { alter: { ...ALT, n: 0, why: '가공 불가 — 재료 부족 (철괴 2/3)' } } });
    t.check('가공: not one work\'s inputs -> both greyed, the reason (철괴 2/3)', pick(m, 'mat-alter-one').disabled && pick(m, 'mat-alter-max').disabled
      && pick(m, 'mat-alter-one').tip === '가공 불가 — 재료 부족 (철괴 2/3)');
    fs.writeFileSync(path.join(out, 'menu-alter-short.png'), await ctx.shot({ items: m, zoom: 1 }));
    m = lib.matMenu({ ...base, name: '강철괴', offers: { alter: { ...ALT, n: 0, why: '대기열 가득 — 95초 뒤 빔' } } });
    t.check('가공: the queue full -> greyed 대기열 가득 — 95초 뒤 빔', pick(m, 'mat-alter-one').disabled && pick(m, 'mat-alter-one').tip === '대기열 가득 — 95초 뒤 빔');
    fs.writeFileSync(path.join(out, 'menu-alter-full.png'), await ctx.shot({ items: m, zoom: 1 }));
    m = lib.matMenu({ ...base, name: '전문 캠프파이어 키트', offers: { craft: KIT }, consents: { craft: { edition: lib.KINDS.craft.edition } } });
    t.check('제작 (a shared product): 1회 −5 · 최대 제작 9개 −5~ (the facility may split it); crafting agreed: the card first',
      pick(m, 'mat-craft-one').value === '−5' && pick(m, 'mat-craft-max').label === '최대 제작 9개' && pick(m, 'mat-craft-max').value === '−5~'
      && /확인 카드/.test(pick(m, 'mat-craft-one').tip), JSON.stringify(m));
    fs.writeFileSync(path.join(out, 'menu-craft.png'), await ctx.shot({ items: m, zoom: 1 }));
    m = lib.matMenu({ ...base, name: '전문 캠프파이어 키트', offers: { craft: { ...KIT, possible: 0, made: 0, why: '제작 불가 — 재료 부족 (돌멩이 2/10)' } } });
    t.check('제작: not one craft -> greyed 제작 불가 — 재료 부족 (돌멩이 2/10)', pick(m, 'mat-craft-max').disabled && pick(m, 'mat-craft-one').tip === '제작 불가 — 재료 부족 (돌멩이 2/10)');
    fs.writeFileSync(path.join(out, 'menu-craft-short.png'), await ctx.shot({ items: m, zoom: 1 }));
    m = lib.matMenu({ ...base, connector: 'off', name: '강철괴', offers: { alter: ALT } });
    t.check('the AI connector closed -> greyed, AI 커넥터 꺼짐', pick(m, 'mat-alter-one').disabled && /AI 커넥터 꺼짐/.test(pick(m, 'mat-alter-one').tip));
    m = lib.matMenu({ ...base, name: '강철괴', offers: { alter: ALT }, order: { kind: 'craft', item: '론 엣지소드S', phase: 'progress' } });
    t.check('our own order running -> greyed 다른 작업 진행 중 — 론 엣지소드S 제작', pick(m, 'mat-alter-max').disabled && pick(m, 'mat-alter-max').tip === '다른 작업 진행 중 — 론 엣지소드S 제작');
    m = lib.matMenu({ ...base, name: '강철괴', offers: { alter: ALT }, driver: { by: '에이전트', what: '채집 · 나뭇가지' } });
    t.check('another program\'s flag (snapshot.driver) -> greyed with what it does', pick(m, 'mat-alter-one').disabled && pick(m, 'mat-alter-one').tip === '다른 작업 진행 중 — 채집 · 나뭇가지');
    m = lib.matMenu({ ...base, name: '나뭇가지', offers: {}, extra: [{ type: 'item', id: 'gather-100', label: '채집 100개', value: '−5' }] });
    t.check('extra lines (채집 - main.js matMenuItems) after the rest; none of ours on a raw material', m && pick(m, 'gather-100') && !pick(m, 'mat-alter-one'), JSON.stringify(m));
    t.check('nothing to offer -> no menu', lib.matMenu({ ...base, name: '석탄', offers: {} }) === null);
    const lines = lib.menuLines({ consents: { craft: { edition: lib.KINDS.craft.edition }, alter: { edition: lib.KINDS.alter.edition } } });
    t.check('☰: two kinds agreed -> 제작 · 가공, a 철회 each', lines[0].value === '제작 · 가공' && JSON.stringify(lines[0].actions.map((a) => [a.id, a.text])) === '[["order-revoke-craft","제작 철회"],["order-revoke-alter","가공 철회"]]',
      JSON.stringify(lines));

    // ---- the module
    let cfg = { orders: { craft: { edition: lib.KINDS.craft.edition, at: 'x' } } };
    const fed = [];
    let menu = null;
    const area = screen.getPrimaryDisplay().workArea;
    const ui = lib.create({
      cfg: () => cfg, saveCfg: (p) => { cfg = { ...cfg, ...p }; }, toFeed: (o) => fed.push(o), toPage: () => {}, notify: () => true, zoom: () => 1,
      near: () => ({ x: area.x, y: area.y, width: area.width, height: area.height }), avoid: () => [], openMenu: (build, act) => { menu = { build, act }; }, title: '시험',
      matExtra: () => [], matExtraAct: () => false,
    });
    const card = () => ui.window();
    const js = (c) => card().webContents.executeJavaScript(c);
    const settled = async () => {
      for (let i = 0; i < 40 && !(card() && card().isVisible() && !card().webContents.isLoading()); i += 1) await wait(50);
      await wait(350);
    };
    ui.onFeed({ type: 'snapshot', items: [], connector: 'ok', status: 'ok', order: null, mat_orders: { 강철괴: { alter: ALT, craft: null }, '전문 캠프파이어 키트': { alter: null, craft: KIT } } });
    t.check('right-click on a material row -> its menu', ui.matMenuFor('강철괴') === true && !!pick(menu.build(), 'mat-alter-max'));
    menu.act('mat-alter-max');
    await settled();
    t.check('최대 가공, crafting agreed but not altering -> altering\'s own consent card', !!card() && fed.length === 0
      && await js("document.getElementById('title').textContent") === '정령의 날개 소모 기능 동의 — 가공');
    const txt = await js("[...document.querySelectorAll('#warn li')].map((e) => e.textContent)");
    t.check('...its lines: the connector, altering only, 5 a work (−5×N), the queue (one by one, collected first), the card, the walk, the AI-run check, kept / 가공 철회',
      txt.length === 8 && /가공을 가공 시설 대기열에/.test(txt[0]) && /가공에만 해당/.test(txt[1]) && /−5×N/.test(txt[2]) && /시설마다 대기열에서 한 건씩/.test(txt[3]) && !/7건/.test(txt[3]) && /먼저 수령/.test(txt[3]) && /가공 철회/.test(txt[7]), JSON.stringify(txt));
    fs.writeFileSync(path.join(out, 'consent-alter.png'), (await card().webContents.capturePage()).toPNG());
    await js("document.getElementById('yes').click()");
    await wait(300);
    const ask = fed.find((o) => o.cmd === 'order-plan');
    t.check('동의하고 계속 -> kept for altering only (crafting\'s untouched); the plan asked: what alter, want max, consent {alter}',
      cfg.orders.alter && cfg.orders.alter.edition === lib.KINDS.alter.edition && cfg.orders.craft.at === 'x'
      && ask && ask.what === 'alter' && ask.want === 'max' && ask.item === '강철괴' && JSON.stringify(ask.consent) === JSON.stringify({ alter: lib.KINDS.alter.edition }), JSON.stringify([cfg.orders, ask]));
    ui.onFeed({ type: 'order-plan', seq: ask.seq, plan: PLAN_ALTER });
    await wait(400);
    const facts = await js("[...document.querySelectorAll('#facts .k')].map((e) => e.textContent + '=' + e.nextElementSibling.textContent)");
    t.check('the 가공 card: 6회 → 18개 이상, the queue (2 waiting · 1 done collected first · about 30분), the inputs, wings 30, the bag; 가공 6회 등록',
      /가공=6회 → 18개 이상/.test(facts.join('|')) && /대기열=금속 가공 시설 · 2건 대기 중 · 다 된 1건 먼저 수령/.test(facts.join('|')) && /약 30분/.test(facts.join('|'))
      && /재료=철괴 18 \/ 보유 18/.test(facts.join('|')) && /정령의 날개=예상 30/.test(facts.join('|')) && await js("document.getElementById('yes').textContent") === '가공 6회 등록', JSON.stringify(facts));
    t.check('...최대: a line says it ends where the queue fills', (await js("document.getElementById('warn').textContent")).includes('대기열이 차면 등록한 만큼만 하고 멈춥니다.'));
    fs.writeFileSync(path.join(out, 'confirm-alter.png'), (await card().webContents.capturePage()).toPNG());
    fed.length = 0;
    await js("document.getElementById('yes').click()");
    await wait(300);
    const run = fed.find((o) => o.cmd === 'order-run');
    t.check('확인 -> order-run: what alter, want max, n 6, its key, consent {alter}', run && run.what === 'alter' && run.want === 'max' && run.crafts === 6 && run.key === PLAN_ALTER.key
      && JSON.stringify(run.consent) === JSON.stringify({ alter: lib.KINDS.alter.edition }), JSON.stringify(run));
    ui.onFeed({ type: 'order', phase: 'done', kind: 'alter', item: '강철괴', ok: true, text: 'x' });

    fed.length = 0;
    ui.matMenuFor('전문 캠프파이어 키트');
    menu.act('mat-craft-max');
    await settled();
    const ask2 = fed.find((o) => o.cmd === 'order-plan');
    t.check('최대 제작 on a shared product, crafting agreed -> straight to its card: what mat-craft, want max, consent {craft}',
      ask2 && ask2.what === 'mat-craft' && ask2.want === 'max' && JSON.stringify(ask2.consent) === JSON.stringify({ craft: lib.KINDS.craft.edition })
      && await js("document.getElementById('title').textContent") === '제작 — 전문 캠프파이어 키트', JSON.stringify(ask2));
    ui.onFeed({ type: 'order-plan', seq: ask2.seq, plan: PLAN_KIT });
    await wait(400);
    const facts2 = await js("[...document.querySelectorAll('#facts .k')].map((e) => e.textContent + '=' + e.nextElementSibling.textContent)");
    t.check('...its card: 9회 → 9개, held 12 (not the quests), the materials; 제작 9회', /제작=9회 → 9개/.test(facts2.join('|')) && /보유=12개/.test(facts2.join('|'))
      && !facts2.some((f) => f.startsWith('퀘스트')) && await js("document.getElementById('yes').textContent") === '제작 9회', JSON.stringify(facts2));
    fs.writeFileSync(path.join(out, 'confirm-kit.png'), (await card().webContents.capturePage()).toPNG());
    await js("document.getElementById('no').click()");
    await wait(200);
  } catch (e) {
    t.fail('exception', e);
  }
  for (const w of BrowserWindow.getAllWindows()) w.destroy();
  app.exit(t.done() ? 0 : 1);
});
