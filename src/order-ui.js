// order-ui.js - 게임 내 지시 (user 2026-11-29, opt-in): the ☰ switch and its consent card, the item row's
// right-click menu, the order's confirmation card, and the order's events (row badge, toasts).
//
// - Off by default. Turning it on shows the consent card first (취소 / 동의하고 켜기, as 베타 받기); the
//   agreement is kept in the settings with the card's edition (cfg.orders = { edition, at }). Off = withdrawn;
//   on again = asked again. A card with more kinds of orders raises ORDER_EDITION (and game.py's): asked again.
// - Only while the AI connector is open (user 2026-11-29): closed (exit 5 - off in the game's settings, which turn it off after a week unused),
//   제작 is greyed and the overlay is the plain view + hand checks it always was. The agreement stays.
// - Every order has its own card first (what it makes, uses, costs; 확인 / 취소) - then feed.py carries it out
//   (orders.py). One at a time; 멈춤 from the row's menu or the ☰ line (stop_action, free).
// The cards are dialog cards like the update window's (cardwin.js: the window = the card + room for its shadow,
// over the game a third down, clear of the overlays, kept above them).
'use strict';

const { BrowserWindow, ipcMain, screen } = require('electron');
const path = require('path');
const cardwin = require('./shared/cardwin');
const { clearOf } = require('./shared/dock');

const ORDER_EDITION = 1;          // game.py ORDER_EDITION is the same number (a test compares them)
// Built in steps (user 2026-11-29: small working steps on main, tried at once in the source copy): so far the
// cards read the game and show the order; 확인 does not run it yet (the next step opens that).
const CAN_RUN = false;
const W = 400;                    // the card's width (CSS px)
const fmt = (n) => (n == null ? '?' : Number(n).toLocaleString('ko-KR'));

// ---------------------------------------------------------------- pure (tests use these without Electron)

// The right-click menu of an item row. -> items for ctxmenu, or null (nothing to offer: 게임 내 지시 is off).
// s: { on, connector, status, order (the running one), item (the snapshot's row) }
function rowMenu(s) {
  const i = s.item;
  if (!s.on || !i) return null;
  const o = i.order || {};
  const items = [{ type: 'title', label: i.item }];
  const running = s.order && s.order.phase !== 'done' ? s.order : null;
  let why = null;
  if (s.connector === 'off') why = 'AI 커넥터 꺼짐 — 게임 설정의 "MM AI 에이전트 활성화"가 꺼져 있음';
  else if (s.status && s.status !== 'ok') why = '게임에 닿지 않음 — 다시 연결되면';
  else if (running && running.item !== i.item) why = `다른 제작이 진행 중 — ${running.item}`;
  else if (running) why = '이 품목을 제작하는 중';
  else if (o.why) why = o.why;
  const want = o.want || 0;
  const tip = why || [
    `${fmt(o.crafts)}회${o.per > 1 ? ` × ${o.per}개` : ''}${o.possible < o.need_crafts ? ` — 재료로 ${o.crafts}/${o.need_crafts}회만` : ''}`,
    o.shared ? '공용 품목: 모든 캐릭터 몫' : '',
    '확인 카드가 먼저 뜹니다',
  ].filter(Boolean).join(' · ');
  items.push({ type: 'item', id: 'order-craft', label: want ? `제작 (${fmt(want)}개까지)` : '제작', disabled: !!why, tip });
  if (running && running.item === i.item) items.push({ type: 'item', id: 'order-stop', label: '제작 멈춤', tip: '게임에 멈춤을 보냅니다 (무료) · 만든 만큼은 남습니다' });
  return items;
}

// The ☰ lines: the switch, and the running order with its 멈춤.
function menuLines(s) {
  const out = [];
  const running = s.order && s.order.phase !== 'done' ? s.order : null;
  if (running) {
    out.push({ type: 'line', label: '제작 중', value: `${running.item} ${running.runs || 0}/${running.of || 0}`,
      tip: running.text || '', actions: [{ id: 'order-stop', text: '■', label: '멈춤', tip: '제작 멈춤 (무료)' }] });
  }
  out.push({ type: 'toggle', id: 'order-toggle', label: '게임 내 지시', on: !!s.on,
    tip: s.on ? (s.connector === 'off' ? '켜짐 · AI 커넥터가 꺼져 있어 쉬는 중' : '켜짐 · 품목 우클릭 → 제작 · 누르면 끔(동의 철회)')
      : '품목 우클릭으로 제작 지시 · 켤 때 먼저 안내' });
  return out;
}

// --------------------------------------------------------------------------------------------- the module

// o: { cfg(), saveCfg(patch), toFeed(obj), toPage(obj), notify(m) -> shown?, zoom(), near() -> game rect DIP | null,
//      avoid() -> overlay rects, openMenu(build, act), title }
function create(o) {
  let snap = null;                 // the last snapshot (rows, connector, the running order)
  let running = null;              // the running order's last event (also between snapshots)
  let card = null;                 // the card window
  let cardH = 260;
  let through = null;
  let model = null;                // what the card shows: { kind: 'consent' | 'confirm', ... }
  let seq = 0;                     // the plan asked for last (an older answer is dropped)
  let waitSaid = 0;                // the last "press the game's button" toast

  const on = () => !!(o.cfg().orders && o.cfg().orders.edition === ORDER_EDITION);
  const state = () => ({ on: on(), connector: snap && snap.connector, status: snap && snap.status, order: running });

  // ----------------------------------------------------------------- the card window
  function place() {
    if (!card || card.isDestroyed()) return;
    const z = o.zoom();
    if (Math.abs(card.webContents.getZoomFactor() - z) > 0.001) card.webContents.setZoomFactor(z);
    const g = o.near() || screen.getPrimaryDisplay().workArea;
    const a = screen.getDisplayMatching(g).workArea;
    const w = Math.min(Math.round(W * z), a.width - 20);
    const h = Math.min(Math.round(cardH * z), a.height - 20);
    const want = { x: Math.round(Math.max(a.x + 10, Math.min(g.x + (g.width - w) / 2, a.x + a.width - w - 10))),
      y: Math.round(Math.max(a.y + 10, Math.min(g.y + Math.max(10, (g.height - h) / 3), a.y + a.height - h - 10))), width: w, height: h };
    card.setBounds(cardwin.toWindow(clearOf(want, o.avoid ? o.avoid() : [], a), z));
  }
  function send() { if (card && !card.isDestroyed() && model) card.webContents.send('order-card', model); }
  function openCard(m) {
    model = m;
    if (card && !card.isDestroyed()) { send(); card.moveTop(); return; }
    const first = cardwin.toWindow({ x: 0, y: 0, width: W, height: cardH }, 1);
    card = new BrowserWindow({
      width: first.width, height: first.height, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: false, minimizable: false, maximizable: false, skipTaskbar: true, alwaysOnTop: true, title: `${o.title} 게임 내 지시`,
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
    closeCard();
    if (!m || !yes) return;
    if (m.kind === 'consent') {
      o.saveCfg({ orders: { edition: ORDER_EDITION, at: new Date().toISOString() } });
      o.notify({ text: '게임 내 지시 켬 · 품목 우클릭 → 제작', level: 'info', by: '제작 지시' });
    } else if (CAN_RUN && m.kind === 'confirm' && m.plan && m.plan.ok && on()) {
      o.toFeed({ cmd: 'order-run', item: m.plan.item, crafts: m.plan.crafts, key: m.plan.key, consent: ORDER_EDITION });
      running = { type: 'order', phase: 'start', item: m.plan.item, runs: 0, of: m.plan.crafts, text: '시작하는 중' };
      o.toPage(running);
    }
  }

  // ----------------------------------------------------------------- ☰ and the row menu
  function menuItems() { return menuLines(state()); }
  // -> keep the ☰ open?
  function menuAct(id) {
    if (id === 'order-stop') { o.toFeed({ cmd: 'order-stop' }); return false; }
    if (id === 'order-toggle') {
      if (on()) {
        if (running) o.toFeed({ cmd: 'order-stop' });      // withdrawn mid-order: it stops first
        o.saveCfg({ orders: null });
        return true;
      }
      openCard({ kind: 'consent' });
      return false;
    }
    return false;
  }
  function rowMenuFor(name) {
    const item = snap && (snap.items || []).find((x) => x.item === name);
    const items = rowMenu({ ...state(), item });
    if (!items) return false;
    o.openMenu(() => rowMenu({ ...state(), item: (snap && (snap.items || []).find((x) => x.item === name)) || item }), (id) => {
      if (id === 'order-stop') { o.toFeed({ cmd: 'order-stop' }); return false; }
      if (id === 'order-craft') ask(name);
      return false;
    });
    return true;
  }
  function ask(name) {
    if (!on()) return;
    seq += 1;
    openCard({ kind: 'confirm', loading: true, item: name });
    o.toFeed({ cmd: 'order-plan', item: name, consent: ORDER_EDITION, seq });
  }

  // ----------------------------------------------------------------- from feed.py
  function onFeed(obj) {
    if (obj.type === 'snapshot') {
      snap = obj;
      // the snapshot knows the order the feed runs; between snapshots the events do
      if (!obj.order && running && running.phase !== 'start') running = null;
      else if (obj.order) running = { type: 'order', ...obj.order };
      return;
    }
    if (obj.type === 'order-plan') {
      if (obj.seq !== seq || !model || model.kind !== 'confirm') return;     // closed meanwhile, or an older ask
      openCard({ kind: 'confirm', plan: obj.plan, item: obj.plan.item, preview: !CAN_RUN });
      return;
    }
    if (obj.type === 'order') {
      running = obj.phase === 'done' ? null : obj;
      if (obj.phase === 'wait' && obj.wait === 'popup' && Date.now() - waitSaid > 60000) {
        waitSaid = Date.now();
        o.notify({ text: obj.text, level: 'action', by: '제작 지시', sec: 20 });
      }
      if (obj.phase === 'done') {
        waitSaid = 0;
        o.notify({ text: obj.text, level: obj.ok ? 'info' : 'warn', by: '제작 지시', sec: 12 });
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

  return { on, menuItems, menuAct, rowMenuFor, onFeed, keepTop, openCard, window: () => card, running: () => running };
}

module.exports = { create, rowMenu, menuLines, ORDER_EDITION };
