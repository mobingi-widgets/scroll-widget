// order-ui.js - 정령의 날개 소모 기능 (user 2026-11-29; first called 게임 내 지시 - renamed so it is not taken for a way
// around the game's own connector: it is the game's official AI connector, MM AI 에이전트): the item row's right-click
// menu, the consent card (the first time a kind of order is used), the order's confirmation card, the ☰ lines (the
// running order · 소모 기능 동의 with 철회) and the order's events (row badge, toasts). Internal names stay (orders).
//
// - Nothing is switched off by default and nothing is hidden (user 2026-11-29: "기능 자체를 차단하기보다는 실행할
//   때 동의 여부를 확인"): a row's right-click always offers 제작 - greyed, with the reason, when it cannot run.
// - Each kind of order has its own consent, asked the first time that kind is used and kept with its edition
//   (cfg.orders = { craft: { edition, at } }; step 1's { edition, at } reads as craft's). A new kind later asks for
//   itself; a new edition of a kind asks again. ☰ shows what is agreed, with 철회; used again after it, asked again.
// - What costs 정령의 날개 says so where it is offered: the wing (a drawing of ours, never the game's) before it,
//   −5 after it (−5~ when the facility may take it in more than one call, −10 when that is known).
// - Only while the AI connector is open (user 2026-11-29): closed (exit 5 - off in the game's settings, which turn it
//   off after a week unused), 제작 is greyed and the overlay is the plain view + hand checks it always was.
// - Every order has its own card first (what it makes, uses, costs; 확인 / 취소) - then feed.py carries it out
//   (orders.py). One at a time; 멈춤 from the row's menu or the ☰ line (stop_action, free).
// The cards are dialog cards like the update window's (cardwin.js: the window = the card + room for its shadow,
// in the middle of the game window - none, or minimized: of the primary monitor (shared/place.js) - kept above the overlays).
'use strict';

const { BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const cardwin = require('./shared/cardwin');
const placeLib = require('./shared/place');

// the kinds of orders and their consent editions - craft's is game.py's ORDER_EDITION (a test compares them)
// (alter: 가공 from a material row; gather: 채집 - 개발담당 2's, its card text in order.js CONSENT_TEXT.gather)
const KINDS = { craft: { edition: 1, label: '제작' }, alter: { edition: 1, label: '가공' }, gather: { edition: 1, label: '채집' } };
const ORDER_EDITION = KINDS.craft.edition;
const COST = 5;                   // 정령의 날개 per call (the game's price)
const W = 400;                    // the card's width (CSS px)
const fmt = (n) => (n == null ? '?' : Number(n).toLocaleString('ko-KR'));

// ---------------------------------------------------------------- pure (tests use these without Electron)

// cfg.orders -> { kind: { edition, at } } (the ☰ switch of step 1 kept { edition, at }: crafting's)
function consents(cfg) {
  const c = cfg && cfg.orders;
  if (!c || typeof c !== 'object') return {};
  if (Number.isInteger(c.edition)) return { craft: { edition: c.edition, at: c.at } };
  return c;
}
const agreed = (cfg, kind) => { const c = consents(cfg)[kind]; return !!(c && KINDS[kind] && c.edition === KINDS[kind].edition); };

// the wings an offer costs, as the menu says it: −5 (one call), −10 (two, known), −5~ (more calls may come)
function costText(o) {
  const calls = Math.max(1, o.calls || 1);
  return `−${COST * calls}${o.calls_known === false ? '~' : ''}`;
}

// The right-click menu of an item row. -> items for ctxmenu (null: no such row).
// s: { agreed (crafting's consent), connector, status, order (the running one), item (the snapshot's row) }
function rowMenu(s) {
  const i = s.item;
  if (!i) return null;
  const o = i.order || {};
  const items = [{ type: 'title', label: i.item }];
  const running = s.order && s.order.phase !== 'done' ? s.order : null;
  let why = null;
  if (s.connector === 'off') why = 'AI 커넥터 꺼짐 — 게임 설정에서 AI 커넥터를 켜 주세요';
  else if (s.connector === 'noexe') why = 'AI 커넥터를 찾지 못했습니다 — ☰ → 커넥터 위치 지정…';
  else if (s.status && s.status !== 'ok') why = '게임과의 연결이 끊겼습니다 — 다시 연결되면';
  else if (running && running.item !== i.item) why = `다른 제작이 진행 중 — ${running.item}`;
  else if (running) why = '이 품목을 제작하는 중';
  else if (o.why) why = o.why;
  const want = o.want || 0;
  const calls = Math.max(1, o.calls || 1);
  const tip = why || [
    `${fmt(o.crafts)}회${o.per > 1 ? ` × ${o.per}개` : ''}${o.possible < o.need_crafts ? ` — 재료로 ${o.crafts}/${o.need_crafts}회만` : ''}`,
    `정령의 날개 ${COST} 소모(호출당)${o.calls_known === false ? ' — 시설이 나눠 받으면 더' : calls > 1 ? ` × ${calls}번` : ''}`,
    o.shared ? '공용 품목: 모든 캐릭터 몫' : '',
    s.agreed ? '확인 카드가 먼저 뜹니다' : '처음이라 동의부터 묻습니다',
  ].filter(Boolean).join(' · ');
  items.push({ type: 'item', id: 'order-craft', icon: 'wing', label: want ? `제작 (${fmt(want)}개까지)` : '제작', value: costText(o), disabled: !!why, tip });
  if (running && running.item === i.item) items.push({ type: 'item', id: 'order-stop', label: '제작 멈춤', tip: '게임에 멈춤을 보냅니다 (무료) · 만든 만큼은 남습니다' });
  // 직접 만든 수 (user 2026-11-29): equipment made in the game's own UI, into this week's crafts by hand - no wings, no
  // game call, so whatever the connector or the consent. Not for consumables (the stock counts those).
  if (s.key && i.have_from && i.have_from !== 'stock') {
    items.push({ type: 'sep' });
    items.push({ type: 'stepper', id: 'craft-hand', label: '직접 만든 수', value: Math.max(0, (i.crafted || 0) + (s.adj || 0)), min: 0, max: 99, step: 1, unit: '개',
      tip: '게임에서 직접 만든 장비 — 이번 주 제작 기록에 더하거나 뺍니다 (날개·게임 호출 없음)' });
  }
  return items;
}

// A material row's right-click (창고 · 계정 재료 tabs, user 2026-11-29): 가공 1회 / 최대 N회 on an intermediate,
// 제작 1회 / 최대 N개 on a shared product - greyed with the reason (재료 부족 · 대기열 가득 · …), never hidden. -> items
// s: { name, offers: { alter, craft } (feed mat_orders), consents, connector, status, order (ours), driver (another's), extra }
function matMenu(s) {
  const of = s.offers || {};
  const a = of.alter;
  const c = of.craft;
  if (!a && !c && !(s.extra && s.extra.length)) return null;
  const items = [{ type: 'title', label: s.name }];
  const running = s.order && s.order.phase !== 'done' ? s.order : null;
  let why = null;
  if (s.connector === 'off') why = 'AI 커넥터 꺼짐 — 게임 설정에서 AI 커넥터를 켜 주세요';
  else if (s.connector === 'noexe') why = 'AI 커넥터를 찾지 못했습니다 — ☰ → 커넥터 위치 지정…';
  else if (s.status && s.status !== 'ok') why = '게임과의 연결이 끊겼습니다 — 다시 연결되면';
  else if (running) why = `다른 작업 진행 중 — ${running.item} ${(KINDS[running.kind] || KINDS.craft).label}`;
  else if (s.driver) why = `다른 작업 진행 중 — ${s.driver.what || s.driver.by || '?'}`;
  const ok = (k) => !!(s.consents && s.consents[k] && s.consents[k].edition === KINDS[k].edition);
  const first = (k) => (ok(k) ? '확인 카드가 먼저 뜹니다' : '처음이라 동의부터 묻습니다');
  if (a) {
    const w = why || a.why;
    items.push({ type: 'item', id: 'mat-alter-one', icon: 'wing', label: '가공 1회', value: `−${COST}`, disabled: !!w,
      tip: w || [`${a.facility || '가공 시설'} 대기열에 1건 · ${a.per_work}개 이상`, a.known ? '' : '투입 재료 미측정 — 게임이 된다고 하면', first('alter')].filter(Boolean).join(' · ') });
    if (a.known) {
      items.push({ type: 'item', id: 'mat-alter-max', icon: 'wing', label: a.n ? `최대 가공 ${fmt(a.n)}회` : '최대 가공', value: `−${COST * Math.max(a.n || 0, 1)}`,
        disabled: !!w || !a.n, tip: w || [`재료로 ${a.short ? `${a.short.name} ${fmt(a.short.have)} ÷ ${a.short.per}` : ''} · 대기열 빈자리 ${a.free}`,
          `${fmt(a.n * a.per_work)}개 이상 · 호출마다 날개 ${COST}`, first('alter')].join(' · ') });
    }
  }
  if (c) {
    const w = why || c.why;
    if (a) items.push({ type: 'sep' });
    items.push({ type: 'item', id: 'mat-craft-one', icon: 'wing', label: c.per > 1 ? `제작 1회 (${c.per}개)` : '제작 1회', value: `−${COST}`, disabled: !!w,
      tip: w || [`1회 ${c.per}개 이상 (대성공이면 더)`, first('craft')].join(' · ') });
    items.push({ type: 'item', id: 'mat-craft-max', icon: 'wing', label: c.made ? `최대 제작 ${fmt(c.made)}개` : '최대 제작', value: costText(c), disabled: !!w || !c.possible,
      tip: w || [`${fmt(c.possible)}회 × ${c.per}개 — 재료로 (${c.short ? `${c.short.name} ${fmt(c.short.have)} ÷ ${c.short.per}` : ''})`,
        c.calls_known === false ? '시설이 나눠 받으면 호출마다 날개 5' : c.calls > 1 ? `${c.calls}번 호출` : '', first('craft')].filter(Boolean).join(' · ') });
  }
  if (s.extra && s.extra.length) items.push({ type: 'sep' }, ...s.extra);      // 채집 (개발담당 2: main.js matMenuItems)
  if (running && running.item === s.name) items.push({ type: 'item', id: 'order-stop', label: '멈춤', tip: '게임에 멈춤을 보냅니다 (무료) · 한 만큼은 남습니다' });
  return items;
}

// The ☰ lines: the running order with its 멈춤; what is agreed, with a 철회 per kind (nothing agreed: no line).
// s: { consents: { kind: ... }, order }
function menuLines(s) {
  const out = [];
  const running = s.order && s.order.phase !== 'done' ? s.order : null;
  if (running) {
    const lab = (KINDS[running.kind] || KINDS.craft).label;
    out.push({ type: 'line', label: `${lab} 중`, value: `${running.item} ${running.runs || 0}/${running.of || 0}`,
      tip: running.text || '', actions: [{ id: 'order-stop', text: '■', label: '멈춤', tip: `${lab} 멈춤 (무료)` }] });
  }
  const kinds = Object.keys(KINDS).filter((k) => s.consents && s.consents[k] && s.consents[k].edition === KINDS[k].edition);
  if (kinds.length) {
    // (user 2026-11-29: named for what it spends - "게임 내 지시" read as if it went around the game's own connector)
    out.push({ type: 'line', icon: 'wing', label: '소모 기능 동의', value: kinds.map((k) => KINDS[k].label).join(' · '),
      tip: '정령의 날개를 쓰는 기능에 동의함 · 종류마다 철회 — 다음에 쓸 때 다시 묻습니다',
      actions: kinds.map((k) => ({ id: `order-revoke-${k}`, text: kinds.length > 1 ? `${KINDS[k].label} 철회` : '철회', label: `${KINDS[k].label} 동의 철회`,
        tip: `${KINDS[k].label}에 대한 정령의 날개 소모 동의를 거둡니다 — 다시 쓰면 다시 묻습니다` })) });
  }
  return out;
}

// --------------------------------------------------------------------------------------------- the module

// o: { cfg(), saveCfg(patch), toFeed(obj), toPage(obj), notify(m) -> shown?, zoom(), near() -> game rect DIP | null
//      (not minimized - place.js), openMenu(build, act), title }
function create(o) {
  let snap = null;                 // the last snapshot (rows, connector, the running order)
  let running = null;              // the running order's last event (also between snapshots)
  let card = null;                 // the card window
  let cardH = 260;
  let through = null;
  let model = null;                // what the card shows: { kind: 'consent' | 'confirm', ... }
  let seq = 0;                     // the plan asked for last (an older answer is dropped)
  let adj = {};                    // 직접 만든 수 sent since the last snapshot, per item (the menu shows it at once)
  let waitSaid = 0;                // the last "press the game's button" toast

  const on = () => agreed(o.cfg(), 'craft');      // crafting agreed to (this edition)
  const state = () => ({ agreed: on(), consents: consents(o.cfg()), connector: snap && snap.connector, status: snap && snap.status, order: running,
    driver: snap && snap.driver });
  // a request: { what: 'item' | 'alter' | 'mat-craft', item, want: 'one' | 'max' } - its consent kind, and the consent sent
  const kindOf = (req) => (req.what === 'alter' ? 'alter' : req.what === 'gather' ? 'gather' : 'craft');
  const consentOf = (req) => (req.what === 'item' || !req.what ? ORDER_EDITION : { [kindOf(req)]: KINDS[kindOf(req)].edition });

  // ----------------------------------------------------------------- the card window
  function place() {
    if (!card || card.isDestroyed()) return;
    const z = o.zoom();
    if (Math.abs(card.webContents.getZoomFactor() - z) > 0.001) card.webContents.setZoomFactor(z);
    // the dialogs' rule (shared/place.js): the middle of the game window, else of the primary monitor
    card.setBounds(cardwin.toWindow(placeLib.center(W * z, cardH * z, o.near), z));
  }
  function send() { if (card && !card.isDestroyed() && model) card.webContents.send('order-card', model); }
  function openCard(m) {
    model = m;
    if (card && !card.isDestroyed()) { send(); card.moveTop(); return; }
    const first = cardwin.toWindow({ x: 0, y: 0, width: W, height: cardH }, 1);
    card = new BrowserWindow({
      width: first.width, height: first.height, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: false, minimizable: false, maximizable: false, skipTaskbar: true, alwaysOnTop: true, title: `${o.title} 정령의 날개 소모 기능`,
      webPreferences: { preload: path.join(__dirname, 'order-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    card.setAlwaysOnTop(true, 'screen-saver');
    through = cardwin.clickThrough(card, { zoom: o.zoom });
    card.webContents.on('will-navigate', (e) => e.preventDefault());
    card.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    card.loadFile(path.join(__dirname, 'order.html'));
    card.webContents.on('did-finish-load', () => { send(); place(); card.showInactive(); });
    card.on('closed', () => { card = null; through = null; model = null; });
  }
  function closeCard() { if (card && !card.isDestroyed()) card.close(); }

  ipcMain.on('order-ui', (e, action, arg) => {
    if (!card || card.isDestroyed() || e.sender !== card.webContents) return;
    if (action === 'height') { cardH = Math.max(100, Math.ceil(Number(arg) || 0)); place(); return; }
    if (action === 'hold') { if (through) through.hold(arg); return; }
    if (action === 'answer') answer(arg === true);
  });

  function answer(yes) {
    const m = model;
    if (m && yes && m.kind === 'consent') {
      // kept for this kind, with its edition; then on to what was asked for - the order's own card, in this window
      o.saveCfg({ orders: { ...consents(o.cfg()), [m.order]: { edition: KINDS[m.order].edition, at: new Date().toISOString() } } });
      if (m.then) ask(m.then);
      else closeCard();
      return;
    }
    closeCard();
    if (!m || !yes) return;
    const req = m.req || { what: 'item', item: m.item };
    if (m.kind === 'confirm' && m.plan && m.plan.ok && agreed(o.cfg(), kindOf(req))) {
      const count = req.what === 'alter' || req.what === 'gather' ? m.plan.n : m.plan.crafts;
      o.toFeed({ cmd: 'order-run', ...(req.what && req.what !== 'item' ? { what: req.what, want: req.want } : {}),
        item: m.plan.item, crafts: count, key: m.plan.key, consent: consentOf(req) });
      running = { type: 'order', phase: 'start', kind: kindOf(req), item: m.plan.item, runs: 0, of: count, text: '시작하는 중' };
      o.toPage(running);
    }
  }

  // ----------------------------------------------------------------- ☰ and the row menu
  function menuItems() { return menuLines(state()); }
  // -> keep the ☰ open?
  function menuAct(id) {
    if (id === 'order-stop') { o.toFeed({ cmd: 'order-stop' }); return false; }
    if (id === 'order-revoke') {                          // (all kinds - the old single 철회)
      if (running) o.toFeed({ cmd: 'order-stop' });        // withdrawn mid-order: it stops first
      o.saveCfg({ orders: null });
      return true;
    }
    if (id.startsWith('order-revoke-')) {                 // one kind's
      const k = id.slice('order-revoke-'.length);
      if (running && (running.kind || 'craft') === k) o.toFeed({ cmd: 'order-stop' });
      const rest = { ...consents(o.cfg()) };
      delete rest[k];
      o.saveCfg({ orders: Object.keys(rest).length ? rest : null });
      return true;
    }
    return false;
  }
  const charKey = () => (snap && snap.char && snap.char.key) || null;
  function rowMenuFor(name) {
    const row = () => (snap && (snap.items || []).find((x) => x.item === name)) || null;
    const item = row();
    const of = (it) => rowMenu({ ...state(), item: it, key: charKey(), adj: adj[name] || 0 });
    if (!of(item)) return false;
    o.openMenu(() => of(row() || item), (id, opt) => {
      if (id === 'order-stop') { o.toFeed({ cmd: 'order-stop' }); return false; }
      if (id === 'order-craft') craft(name);
      if (id === 'craft-hand') {               // ± on this week's crafts (stays open: the number changes in place)
        const it = row() || item;
        const now = Math.max(0, ((it && it.crafted) || 0) + (adj[name] || 0));
        const n = Math.max(0, Number(opt) || 0) - now;
        if (n && charKey()) {
          o.toFeed({ cmd: 'crafted-add', key: charKey(), item: name, n });
          adj[name] = (adj[name] || 0) + n;    // until the next snapshot says it
        }
        return true;
      }
      return false;
    });
    return true;
  }
  // A material row's right-click: 가공 · 제작 1회 / 최대 (and 채집 - o.matExtra / o.matExtraAct, 개발담당 2's)
  function matMenuFor(name) {
    const build = () => matMenu({ ...state(), name, offers: (snap && snap.mat_orders && snap.mat_orders[name]) || {},
      extra: o.matExtra ? o.matExtra(name, snap) || [] : [] });
    if (!build()) return false;
    o.openMenu(build, (id, opt) => {
      if (id === 'order-stop') { o.toFeed({ cmd: 'order-stop' }); return false; }
      const m = /^mat-(alter|craft)-(one|max)$/.exec(id);
      if (m) { order({ what: m[1] === 'alter' ? 'alter' : 'mat-craft', item: name, want: m[2] }); return false; }
      return o.matExtraAct ? !!o.matExtraAct(id, opt, name) : false;
    });
    return true;
  }
  // 제작 from a row: the first time, its consent card (then the order's card); after that, the order's card
  function craft(name) { order({ what: 'item', item: name }); }
  // any order: its kind's consent card the first time (then on to the order's card), else the order's card
  function order(req) {
    if (agreed(o.cfg(), kindOf(req))) ask(req);
    else openCard({ kind: 'consent', order: kindOf(req), then: req });
  }
  function ask(req) {
    if (typeof req === 'string') req = { what: 'item', item: req };
    if (!agreed(o.cfg(), kindOf(req))) return;
    seq += 1;
    openCard({ kind: 'confirm', loading: true, item: req.item, req });
    o.toFeed({ cmd: 'order-plan', ...(req.what && req.what !== 'item' ? { what: req.what, want: req.want } : {}), item: req.item, consent: consentOf(req), seq });
  }

  // ----------------------------------------------------------------- the agent window (user 2026-12-02)
  // The same plan and run as the cards, without the card: the agent sends a budget (agent.js checked it against a fifth of
  // the wings); this kind's consent is still the person's (needs_user). Its plans have seq numbers of their own.
  const agentWait = new Map();
  let agentSeq = 1e6;
  function planFor(req) {
    return new Promise((resolve) => {
      agentSeq += 1;
      const s = agentSeq;
      const timer = setTimeout(() => { agentWait.delete(s); resolve({ ok: false, item: req.item, why: '계획을 읽지 못함(60초)' }); }, 60000);
      agentWait.set(s, (p) => { clearTimeout(timer); resolve(p); });
      o.toFeed({ cmd: 'order-plan', ...(req.what && req.what !== 'item' ? { what: req.what, want: req.want } : {}), item: req.item, consent: consentOf(req), seq: s });
    });
  }
  // -> the run's request as sent (the feed reads the plan again and caps at count)
  function runPlanned(req, plan) {
    const count = req.what === 'alter' || req.what === 'gather' ? plan.n : plan.crafts;
    o.toFeed({ cmd: 'order-run', ...(req.what && req.what !== 'item' ? { what: req.what, want: req.want } : {}),
      item: plan.item, crafts: count, key: plan.key, consent: consentOf(req) });
    running = { type: 'order', phase: 'start', kind: kindOf(req), item: plan.item, runs: 0, of: count, text: '시작하는 중' };
    o.toPage(running);
    return { kind: kindOf(req), item: plan.item, count };
  }

  // ----------------------------------------------------------------- from feed.py
  function onFeed(obj) {
    if (obj.type === 'order-plan' && agentWait.has(obj.seq)) {
      const f = agentWait.get(obj.seq);
      agentWait.delete(obj.seq);
      f(obj.plan || { ok: false, why: '빈 계획' });
      return;
    }
    if (obj.type === 'snapshot') {
      snap = obj;
      adj = {};                    // (the snapshot after a hand entry has it in "crafted")
      // the snapshot knows the order the feed runs; between snapshots the events do
      if (!obj.order && running && running.phase !== 'start') running = null;
      else if (obj.order) running = { type: 'order', ...obj.order };
      return;
    }
    if (obj.type === 'order-plan') {
      if (obj.seq !== seq || !model || model.kind !== 'confirm') return;     // closed meanwhile, or an older ask
      openCard({ kind: 'confirm', plan: obj.plan, item: obj.plan.item, req: model.req });
      return;
    }
    if (obj.type === 'order') {
      running = obj.phase === 'done' ? null : obj;
      if (obj.phase === 'wait' && obj.wait === 'popup' && Date.now() - waitSaid > 60000) {
        waitSaid = Date.now();
        o.notify({ text: obj.text, level: 'action', by: (KINDS[obj.kind] || KINDS.craft).label, sec: 20 });
      }
      if (obj.phase === 'done') {
        waitSaid = 0;
        o.notify({ text: obj.text, level: obj.ok ? 'info' : 'warn', by: (KINDS[obj.kind] || KINDS.craft).label, sec: 12 });
      }
    }
  }

  // above the overlay (main.js raise, every 2 s) - as the update window. -> whether it is up
  function keepTop() {
    if (!card || card.isDestroyed() || !card.isVisible()) return false;
    card.setAlwaysOnTop(true, 'screen-saver');
    card.moveTop();
    return true;
  }

  return { on, menuItems, menuAct, rowMenuFor, matMenuFor, craft, order, onFeed, keepTop, openCard, window: () => card, running: () => running,
    planFor, runPlanned, kindOf, snapshot: () => snap };
}

module.exports = { create, rowMenu, matMenu, menuLines, consents, agreed, costText, ORDER_EDITION, KINDS, COST };
