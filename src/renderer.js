// 주간 납품 오버레이 - draws the snapshots feed.py sends. No game access here.
//
// Space rule (user 2026-11-27): only real numbers and key names are written
// out; everything else is a badge, and explanations live in hover tooltips.
// Badge colours carry the state:
//   red = not bought yet · yellow = in progress / needs a look · green = done
// The logged-in character's quest progress is on the game's own tracker, so it
// is not repeated here; the widget shows what the game cannot: every character,
// purchases, uses and reports.
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null ? '?' : Number(n).toLocaleString('ko-KR'));
const pct = (r) => Math.round(r * 100) + '%';
let snap = null;

// names, abbreviations and icons come from catalog.json (sent with each snapshot)
const cat = () => (snap && snap.catalog) || { skills: {}, towns: {}, per_week: 3 };
const skillAbbr = (name) => ((cat().skills[name] || {}).abbr) || String(name || '?').slice(0, 2);
const skillIcon = (name) => (cat().skills[name] || {}).icon;
const townAbbr = (t) => (t ? cat().towns[t] || t.slice(0, 2) : '?');
let PER = 3;   // scrolls of each kind per character per week (catalog: scrolls_per_week)
const open = new Set(loadJSON('open', []));
const recentClick = new Map();   // item -> time of the last +/- (suppresses the "reported?" prompt)
const asks = new Set();          // items that vanished from the tracker while ready

function loadJSON(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function saveJSON(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage off */ }
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function span(cls, text) { return el('span', cls, text); }

// a badge: short text, colour = state, the rest in the tooltip
function chip(text, cls, title) {
  const c = span('chip ' + (cls || ''), text);
  if (title) c.title = title;
  return c;
}

// a badge whose background fills with a ratio (skill EXP)
function fillChip(text, ratio, title) {
  const c = chip(text, 'fillc', title);
  const p = Math.max(0, Math.min(1, ratio || 0)) * 100;
  c.style.background = `linear-gradient(to right, rgba(124,196,255,.42) ${p}%, rgba(255,255,255,.10) ${p}%)`;
  return c;
}

function bar(ratio, title) {
  const m = span('meter sm');
  const f = span('fill ' + (ratio >= 1 ? '' : ratio >= 0.5 ? 'warn' : 'bad'));
  f.style.width = Math.max(0, Math.min(1, ratio)) * 100 + '%';
  m.appendChild(f);
  if (title) m.title = title;
  return m;
}

function hhmm(t) {
  const d = new Date(t * 1000);
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

// town badge: red = scrolls still to buy there, yellow = bought but not all used, green = all used
function townChip(t) {
  const ab = townAbbr(t.town);
  let cls; let text;
  if (t.bought < t.want) { cls = 'red'; text = `${ab} ${t.bought}/${t.want}`; }
  else if (t.used < t.want) { cls = 'yellow'; text = `${ab} ${t.used}/${t.want}`; }
  else { cls = 'green'; text = `${ab} ✓`; }
  return setTip(chip(text, cls), {
    title: t.town, sub: `${t.total}종 · 게시판`,
    rows: [['구매', `${t.bought}/${t.want}`, t.bought >= t.want ? 'good' : 'bad'], ['사용', `${t.used}/${t.want}`, t.used >= t.want ? 'good' : 'warn']],
    table: t.left.length ? { head: ['더 살 것', '구매'], align: ['l', 'r'], rows: t.left.map(([i, n]) => [[i, 'it'], [`${n}/${PER}`, 'bad']]) } : null,
  });
}

function skillTip(s) {
  const r = s.max ? s.exp / s.max : 1;
  let tip = s.max ? `${s.name} Lv${s.level}/${s.top} — ${fmt(s.exp)} / ${fmt(s.max)} (${pct(r)})` : `${s.name} Lv${s.level} (최고 레벨)`;
  if (s.gain) tip += `\n이번 주 +${fmt(s.gain)}` + (s.levels_up ? ` · ${s.levels_up}레벨 상승` : '');
  return tip;
}

// Life-skill glyphs: icons/<catalog skills[].icon>.png, cut by each user from their own
// screenshot of the game's 생활 스킬 screen (icons/extract_glyphs.py) - game art is not
// shipped. A skill without one falls back to its first letter.

let iconBase = '../icons/';          // (an 'icons' message: run as a 모빙기 애드온 add-on, its data's icons/)
// Which picture a skill gets (user 2026-12-01): the user's own PNG (icons/<icon>.png - one per skill overrides) ->
// the fan-made SVG this program ships (assets/skill-icons/<icon>.svg, drawn after the game's - not the game's own
// art) -> the first letter. The SVG is drawn as a mask in the glyph's colour (an <img> of a currentColor SVG is black).
// What was found is kept per icon (the base changes it all: found.clear()).
const SKILL_SVG = '../assets/skill-icons/';
const found = new Map();             // icon -> 'png' | 'svg' | 'none' (a lookup in progress: a Promise)
function look(key) {
  if (found.has(key)) return found.get(key);
  const tryLoad = (src) => new Promise((ok) => { const i = new Image(); i.onload = () => ok(true); i.onerror = () => ok(false); i.src = src; });
  const p = (async () => (await tryLoad(`${iconBase}${key}.png`) ? 'png' : await tryLoad(`${SKILL_SVG}${key}.svg`) ? 'svg' : 'none'))()
    .then((v) => { found.set(key, v); return v; });
  found.set(key, p);
  return p;
}
function glyph(name, cls) {
  const g = span('glyph ' + (cls || ''));
  const key = skillIcon(name) || 'none';
  const put = (how) => {
    if (how === 'png') {
      const img = el('img');
      img.alt = '';
      img.src = `${iconBase}${key}.png`;
      g.replaceChildren(img);
    } else if (how === 'svg') {
      const m = span('mask');
      m.style.webkitMaskImage = `url("${SKILL_SVG}${key}.svg")`;
      m.style.maskImage = `url("${SKILL_SVG}${key}.svg")`;
      g.replaceChildren(m);
    } else {
      g.replaceChildren(document.createTextNode(skillAbbr(name).slice(0, 1)));
      g.classList.add('txt');
    }
  };
  const f = look(key);
  if (typeof f === 'string') put(f); else f.then(put);
  return g;
}

// the game's own skill badge: glyph inside a ring that fills with EXP (pink when maxed)
function skillRing(s, cls) {
  const NS = 'http://www.w3.org/2000/svg';
  const C = 2 * Math.PI * 15.5;
  const top = s.level >= s.top;
  const r = top ? 1 : (s.max ? s.exp / s.max : 0);
  const wrap = span('sring ' + (cls || ''));
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 36 36');
  const track = document.createElementNS(NS, 'circle');
  const arc = document.createElementNS(NS, 'circle');
  for (const c of [track, arc]) { c.setAttribute('cx', '18'); c.setAttribute('cy', '18'); c.setAttribute('r', '15.5'); }
  track.setAttribute('class', 'track');
  arc.setAttribute('class', 'arc' + (top ? ' max' : ''));
  arc.setAttribute('stroke-dasharray', `${(r * C).toFixed(1)} ${C.toFixed(1)}`);
  arc.setAttribute('transform', 'rotate(-90 18 18)');
  svg.append(track, arc);
  wrap.append(svg, glyph(s.name));
  return wrap;
}

function skillModel(s) {
  const rows = s.max ? [['경험치', `${fmt(s.exp)} / ${fmt(s.max)}`], ['진행', pct(s.exp / s.max)]] : [['상태', '최고 레벨']];
  if (s.gain) rows.push(['이번 주', `+${fmt(s.gain)}${s.levels_up ? ` · ${s.levels_up}레벨↑` : ''}`, 'good']);
  return { title: s.name, sub: `Lv${s.level ?? '?'} / ${s.top}`, rows };
}

function skillBadge(s) {
  const b = span('sbadge');
  b.append(skillRing(s), span('lv num', String(s.level ?? '?')));
  return setTip(b, skillModel(s));
}

// screenshot check: show the tooltip of the first element matching sel, expanded
window.__tipTest = (sel) => {
  const e = document.querySelector(sel);
  if (!e) return false;
  const r = e.getBoundingClientRect();
  window.widget.ui('tip', { model: e.tipModel || e.dataset.tip, rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
  setTimeout(() => window.widget.ui('tip-more'), 100);
  return true;
};

// ------------------------------------------------------------ click-through
// The window ignores the mouse except over elements marked .hit; the page sees
// pointer moves anyway (forwarded), so it can say when the pointer is over one.
// Badges are .hit too, so their tooltips show.
let hovering = false;
let draggingNow = false;
function setHover(on) {
  if (draggingNow || sizing != null || on === hovering) return;
  hovering = on;
  window.widget.ui('hover', on);
}
document.addEventListener('mousemove', (e) => {
  // the open panel takes the mouse as a whole, so the wheel scrolls its list (user, 2026-11-27)
  setHover(!!e.target.closest('.hit, .chip, [data-tip], .tipm, #panel'));
  tipFor(e.target.closest('[data-tip], .tipm'));
});
// what takes the mouse, for main.js (hitpoll.js decides click-through from the cursor; mouse
// moves do not reach a click-through window while the game, run as administrator, is in front)
window.watchHitRects('.hit, .chip, [data-tip], .tipm, #panel', (list) => window.widget.ui('hits', list), '#panel');
// where the size bars show (what is drawn + their strips; main.js decides from the cursor)
window.watchHitRects('.head .pill, #updpill, #band, #panel, #sizer, #wsizer, #wsizer2', (list) => window.widget.ui('near', list), { inert: true });
// the whole area (over the game): once near, the bars stay while the pointer is anywhere in it
window.watchHitRects('#area', (list) => window.widget.ui('keep', list), { inert: true });
window.addEventListener('mouseout', (e) => { if (!e.relatedTarget) { setHover(false); tipFor(null); } });   // left the window

// ---------------------------------------------------------------- tooltips
// Every tooltip goes through one custom component (tip.html, its own window beside
// the overlay): plain text from a title, or a model (rows / table / spark) set as
// element.tipModel. Native title tooltips are turned into data-tip as they appear.
function convTitle(e) {
  if (!e.hasAttribute || !e.hasAttribute('title')) return;
  const t = e.getAttribute('title');
  e.removeAttribute('title');
  if (t) e.dataset.tip = t; else delete e.dataset.tip;
}
new MutationObserver((muts) => {
  for (const m of muts) {
    if (m.type === 'attributes') convTitle(m.target);
    for (const n of m.addedNodes || []) {
      if (n.nodeType !== 1) continue;
      convTitle(n);
      n.querySelectorAll('[title]').forEach(convTitle);
    }
  }
}).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['title'] });
document.querySelectorAll('[title]').forEach(convTitle);

let tipEl = null;
let tipT1 = 0;
let tipT2 = 0;
function tipFor(t) {
  if (t === tipEl) return;
  tipEl = t;
  clearTimeout(tipT1);
  clearTimeout(tipT2);
  if (!t) { window.widget.ui('tip', null); return; }
  tipT1 = setTimeout(() => {           // 40 ms - snappy (user), fixed beside the badge, not following the mouse
    if (tipEl !== t || !document.contains(t)) return;
    const r = t.getBoundingClientRect();
    window.widget.ui('tip', { model: t.tipModel || t.dataset.tip, rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
    tipT2 = setTimeout(() => { if (tipEl === t) window.widget.ui('tip-more'); }, 1200);   // long hover: details
  }, 40);
}
function setTip(e, model) { e.tipModel = model; e.classList.add('tipm'); return e; }

const sign = (n) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n || 0));

// 정령의 날개, redrawn as a silhouette after the in-game item (user's reference):
// four feathers fanning up-right from a small mount at the lower left
function wingIcon() {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'wing');
  const p = (d, cls) => { const e = document.createElementNS(NS, 'path'); e.setAttribute('d', d); if (cls) e.setAttribute('class', cls); svg.appendChild(e); };
  p('M4 19.5 C7 11.5 13 5.6 22 2.6 Q23.2 6.4 21.2 8.4 Q21.8 11.6 18.9 12.6 Q19 16 15.4 16.2 ' +
    'Q14.6 19.6 11 19 Q7.6 21 4 19.5 Z');
  p('M21.2 8.4 L9.2 15.6 M18.9 12.6 L9.6 17 M15.4 16.2 L9.4 18.3', 'cut');
  p('M1.8 21.6 L3.4 17.8 L6.6 19.2 L4.8 22.8 Z', 'mount');
  return svg;
}

function wingsChip() {
  const W = snap.wings_daily;
  const c = W && W.current;
  if (!c) return null;
  const ch = chip('', c.net > 0 ? 'green' : c.net < 0 ? 'red' : '');
  ch.append(wingIcon(), span('num', ` ${sign(c.net)}`));
  setTip(ch, {
    title: '정령의 날개', sub: `${c.name} · 오늘 (${W.reset || '06:00'}~)`,
    rows: [['획득', sign(c.gain), 'good'], ['게임 내 사용', sign(-c.game), 'bad'], ['에이전트 사용', sign(-c.agent), 'warn'],
      ['부재 중 변화', sign(c.away), 'dim'], ['순', sign(c.net), (c.net >= 0 ? 'good' : 'bad') + ' strong'], ['잔액', fmt(c.balance)]],
    spark: W.week && W.week.length > 1 ? { values: W.week.map((d) => d.net), labels: W.week.map((d) => d.day.slice(8)), current: true } : null,
    more: {
      table: { head: ['캐릭터', '오늘', '잔액'], align: ['l', 'r', 'r'],
        rows: W.chars.map((x) => [(x.current ? '◆ ' : '') + x.name, [sign(x.net), x.net >= 0 ? 'good' : 'bad'], fmt(x.balance)]) },
      note: '같은 1분 안의 획득과 사용은 서로 상쇄됩니다',
    },
  });
  return ch;
}

// While a menu is up and 300 ms after it closes, clicks do nothing here: the click that
// closes a menu must not also press whatever is under it (user 2026-11-27).
let blockUntil = 0;
const blocked = () => draggingNow || Date.now() < blockUntil;
document.addEventListener('click', (e) => {
  if (!blocked()) return;
  e.preventDefault();
  e.stopPropagation();
}, true);

// ☰: press and move 5 px = drag the overlay (dock.js, in main); press and let go = menu
const MENU_DRAG_PX = 5;
let press = null;
const menuEl = $('menu');
menuEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || blocked()) return;
  press = { x: e.screenX, y: e.screenY, drag: false };
  try { menuEl.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
});
menuEl.addEventListener('pointermove', (e) => {
  if (!press || press.drag) return;
  if (Math.hypot(e.screenX - press.x, e.screenY - press.y) >= MENU_DRAG_PX) {
    press.drag = true;
    tipFor(null);
    window.widget.ui('drag-start');
  }
});
menuEl.addEventListener('pointerup', () => {
  if (!press) return;
  const wasDrag = press.drag;
  press = null;
  if (wasDrag) window.widget.ui('drag-end');
  else if (!blocked()) window.widget.ui('menu');
});
menuEl.addEventListener('pointercancel', () => {
  if (press && press.drag) window.widget.ui('drag-end');
  press = null;
});
// safety net: if the button was let go where the page could not see it, the next
// press anywhere on the overlay drops it
document.addEventListener('mousedown', (e) => {
  if (!draggingNow || press) return;
  e.preventDefault();
  e.stopPropagation();
  window.widget.ui('drop');
}, true);

// problems from main.js: the ☰ becomes a red ⚠ and says what is wrong
// "새로운 업데이트가 있습니다!" - a bubble under the ☰ that takes no room (click: the update
// window); hidden while the menu is open
// With toasts off, short messages (update check, 지금 새로고침) take its place for a few seconds.
let updPill = false;
let updBeta = false;            // the new version is a pre-release (베타 받기)
let updToast = null;
let updToastT = 0;
let menuOpen = false;
$('updpill').addEventListener('click', () => {
  if (updToast) { updToast = null; drawPill(); return; }     // a message: click = dismiss
  window.widget.ui('update-open');
});
function drawPill() {
  const p = $('updpill');
  const text = updToast ? updToast.text : updPill ? (updBeta ? '새 베타가 있습니다!' : '새로운 업데이트가 있습니다!') : '';
  p.hidden = !text || menuOpen;
  p.textContent = text;
  p.className = `updpill hit ${updToast ? `toast ${updToast.level}` : ''}`;
  placeBubble();
}
// under the ☰, its edge on the ☰'s edge toward the content, kept inside the window; the caret at the ☰
function placeBubble() {
  const b = $('updpill');
  if (b.hidden) return;
  const m = $('menu').getBoundingClientRect();
  const r = $('root').getBoundingClientRect();
  b.style.left = '0px';                  // measured from the left edge: at its last spot it would shrink to the room right of it
  const w = b.offsetWidth;
  let left = document.body.classList.contains('left') ? m.left - r.left : m.right - r.left - w;
  left = Math.max(2, Math.min(left, r.width - w - 2));
  // above the ☰ when the content sits at the area's bottom (body.up)
  const up = document.body.classList.contains('up');
  b.style.top = `${Math.round(up ? m.top - r.top - 4 - b.offsetHeight : m.bottom - r.top + 4)}px`;
  b.style.left = `${Math.round(left)}px`;
  b.style.setProperty('--caret', `${Math.round(Math.max(4, Math.min(w - 12, left + w - (m.left - r.left + m.width / 2) - 4)))}px`);
}
new ResizeObserver(placeBubble).observe(document.querySelector('.head'));
let lastProblemList = [];
let updVersion = '';                   // a newer release (main.js update check): dot on the ☰
function setProblems(list) {
  lastProblemList = list;
  const m = $('menu');
  const bad = list.length > 0;
  m.textContent = bad ? '⚠' : '☰';
  m.classList.toggle('warn', bad);
  m.classList.toggle('upd', !!updVersion);
  m.title = [...(bad ? list.map((p) => '⚠ ' + p) : []), ...(updVersion ? [`새 버전 ${updVersion}`] : []),
    '클릭: 메뉴 · 끌기: 위치 옮기기'].join('\n');
}

// The open tab is cut to the room and scrolls instead. main.js sends room = { h, game, max, area }
// (CSS px). Over the game (area) h is the area's height: the window is the area the user set and
// the height bar sits on its free edge, outside the content. As a plain window h is the limit
// (null = none) and the bar sits under the panel. Double-click the bar = to the game window's
// edge (no limit as a plain window). The rest does not depend on the tab's height: one step.
let room = null;
let areaMode = false;
let sizing = null;                     // the bar is being dragged (main.js follows it)
function fitTab() {
  const tab = document.querySelector('.tab.on');
  if (!tab) return;
  let lim = room ? room.h : null;
  if (!lim || !document.body.classList.contains('expanded')) { tab.style.maxHeight = ''; return; }
  if (areaMode) lim -= $('sizer').offsetHeight;          // the bar's strip on the area's edge
  const other = $('root').getBoundingClientRect().height - tab.getBoundingClientRect().height;
  const mh = Math.max(60, Math.floor(lim - other)) + 'px';
  if (tab.style.maxHeight !== mh) tab.style.maxHeight = mh;
}
const sizer = $('sizer');
sizer.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || blocked()) return;
  e.preventDefault();
  try { e.target.setPointerCapture(e.pointerId); } catch { /* not capturable */ }   // the .grab; events bubble here
  // main.js follows the cursor from the press (dock.heightStart): with the content at the area's
  // bottom the bar is on top and the window's top moves with the cursor, so the page cannot
  // measure it. The height changes by the cursor's way only; a click changes and saves nothing.
  const base = Math.round(areaMode && room && room.h ? room.h : $('root').getBoundingClientRect().height);
  sizing = base;
  tipFor(null);
  document.body.classList.add('sizing');
  window.widget.ui('height-drag', { on: true, base, min: 120 });
  const done = () => {
    sizer.removeEventListener('pointerup', done);
    sizer.removeEventListener('pointercancel', done);
    sizing = null;
    document.body.classList.remove('sizing');
    window.widget.ui('height-drag', { on: false });
  };
  sizer.addEventListener('pointerup', done);
  sizer.addEventListener('pointercancel', done);
});
sizer.addEventListener('dblclick', () => { if (!blocked()) window.widget.ui('maxh', null); });

// The width bar on the edge away from the anchored side (user 2026-11-27), like the height
// line: a faint line in its own strip, yellow on hover, drag = the width (main.js follows the
// cursor - the window moves under it), double-click = the default width. Never narrower than
// the header needs (headNeeds counts the strip too); the extra width goes to the name columns.
const wsizer = $('wsizer');
let defWidth = 278;
function setWidthTip(w, def) {
  if (def) defWidth = def;
  for (const b of [wsizer, $('wsizer2')]) setTip(b, { lines: [`너비 ${w}px`, '끌기: 너비 바꾸기', `두 번 클릭: 기본 너비 (${defWidth}px)`] });
}
// The header's pills side by side (CSS px), and the room the overlay gives it. The header row is
// only as wide as its pills (it is not stretched across the overlay), so the room comes from #root
// - measured from the header itself, the width bar's minimum was always the current width + 4 and
// the overlay could never be made narrower (until 1.6.1 / 1.4.4).
function headWidth() {
  // its natural width: when the room is short the header squeezes its pills to fit, so their
  // widths as shown never tell; measured at max-content for a moment (same frame - not painted)
  const head = document.querySelector('.head');
  const was = [head.style.width, head.style.maxWidth];
  head.style.width = 'max-content';
  head.style.maxWidth = 'none';            // style.css caps it at the room (a pill shortens with …)
  const w = head.getBoundingClientRect().width;
  [head.style.width, head.style.maxWidth] = was;
  return w;
}
function headRoom() {
  const root = $('root');
  const cs = getComputedStyle(root);
  return root.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
}
function headNeeds() {
  return Math.ceil(headWidth() + (window.innerWidth - headRoom()) + 4);   // + what is beside the header
}
// double-click = the default width. Its own release just set the short click block (blockUntil =
// wsizerBlock) - that one must not swallow it (until 1.6.1 / 1.4.3 the reset never happened).
// Two bars (user 2026-11-27): #wsizer on the free side, #wsizer2 on the anchored side (over the
// game, while that edge is not on the game window's edge - main.js moves that edge instead).
let wsizerBlock = 0;
for (const [bar, edge, cls] of [[wsizer, 'free', 'wsizing'], [$('wsizer2'), 'anchored', 'wsizing2']]) {
  bar.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || blocked()) return;
    e.preventDefault();
    try { e.target.setPointerCapture(e.pointerId); } catch { /* not capturable */ }   // the .grab; events bubble here
    tipFor(null);
    document.body.classList.add(cls);
    window.widget.ui('width-drag', { on: true, min: headNeeds(), edge });
    const done = () => {
      bar.removeEventListener('pointerup', done);
      bar.removeEventListener('pointercancel', done);
      document.body.classList.remove(cls);
      window.widget.ui('width-drag', { on: false });
      blockUntil = wsizerBlock = Date.now() + 300;
    };
    bar.addEventListener('pointerup', done);
    bar.addEventListener('pointercancel', done);
  });
  bar.addEventListener('dblclick', () => { if (!blocked() || blockUntil === wsizerBlock) window.widget.ui('width-reset'); });
}
new ResizeObserver(() => {
  fitTab();
  placeBubble();
  window.widget.ui('height', $('root').getBoundingClientRect().height + 2);
}).observe($('root'));

// ------------------------------------------------------------------ band

function drawCompact() {
  const p = snap.progress;
  const ch = snap.char;

  const pill = $('charpill');
  if (ch) {
    pill.textContent = ch.named === false ? `${ch.job} ✎` : ch.name;
    pill.classList.toggle('unnamed', ch.named === false);
    pill.title = `${ch.name}\n${ch.job || '?'} · 가방 ${fmt(ch.weight)} · 전투력 ${fmt(ch.combat)}\n클릭: 이 캐릭터(품목 · 재료 · 창고 · 기록) · 다시 누르면 접기
우클릭: 이름 ${ch.named === false ? '붙이기' : '바꾸기'}`;
  } else {
    pill.textContent = '확인 중';
    pill.title = '접속한 캐릭터를 읽는 중';
  }
  drawOverall();

  const st = $('chips-status');
  st.replaceChildren();
  if (ch) {   // sync problems are not repeated here - the ☰ turns into ⚠ for those
    const who = `${ch.name} (접속 중)`;
    // the denominator is always 42 - it lives in the tooltip, the colour says whether it is reached
    // buying and using scrolls are prerequisites, not progress (user, 2026-11-27): short ✓ once done
    st.appendChild(prereqChip('구', p.bought, p.want, `${who} 스크롤 구매 ${p.bought}/${p.want}장 (14종 × ${PER}) — 전제 조건, 완료율에는 안 들어감`));
    st.appendChild(prereqChip('사', p.used, p.want, `${who} 스크롤 사용 ${p.used}/${p.want}장 — 가방에서 줄어든 만큼 · 전제 조건`));
    st.appendChild(chip(`보 ${p.reported}/${p.total}`, p.reported >= p.total ? 'green' : p.reported ? 'yellow' : '', `${who} 게시판 보고 ${p.reported}/${p.total}건 — 완료율은 이것만 셈`));
  }
  // Quest progress of the logged-in character (보유 n/6, 보고 대기) is on the game's own
  // tracker already - not repeated here (user, 2026-11-27).

  const wc = wingsChip();
  if (wc) st.appendChild(wc);

  // hand-logged dungeon runs (a loot logger, <data>/loot_*.jsonl) against this week's need, e.g. 마나석 21/35
  for (const l of snap.loot || []) {
    if (!l.need) continue;
    const short = l.item.split(' ').pop();
    const left = Math.max(l.need - l.have, 0);
    const spent = Object.entries(l.spent_avg || {}).map(([k, v]) => `${k} ${v}`).join(' · ');
    st.appendChild(chip(`${short} ${fmt(l.have)}/${fmt(l.need)}`, left ? 'red' : 'green',
      `${l.item}: 보유 ${fmt(l.have)} / 이번 주 필요 ${fmt(l.need)} (${snap.overall.target}명 기준, 만든 완성품 제외)\n` +
      `${l.runs}판 평균 ${l.avg}개 (최소 ${l.min} ~ 최대 ${l.max}) · 합계 ${fmt(l.total)}` +
      (spent ? `\n판당 ${spent}` : '') + (left ? `\n남은 판 약 ${Math.ceil(left / l.avg)}판` : '')));
  }
  const A = snap.all_materials;
  if (matsMode === 'all' && A) {
    // 부족 = what has to be gathered or bought after netting (altering covers the rest)
    const sh = A.rows.filter((r) => r.short > 0 && !r.alter_runs);
    const alt = A.rows.filter((r) => r.alter_runs);
    const mv = A.rows.filter((r) => r.move > 0);
    const maybe = sh.some((r) => r.unsure);
    if (sh.length) st.appendChild(chip(`부족 ${sh.length}${maybe ? '?' : ''}`, 'red', `${snap.overall.target}캐릭 전체 — 캐거나 사야 할 것 (부족 / 필요, 상위 보유·가공 진행분을 빼고 전개)\n` +
      sh.slice(0, 12).map((r) => `${r.name} ${fmt(r.short)}${r.unsure ? '?' : ''} / ${fmt(r.need)}${r.hint ? ' · ' + r.hint : ''}`).join('\n') +
      (alt.length ? '\n가공: ' + alt.map((r) => `${r.name} ${r.alter_runs}회`).join(' · ') : '') +
      (maybe ? '\n? = 본캐 가방·창고 미확인 — 본캐로 한 번 접속하면 정확해짐' : '')));
    if (mv.length) st.appendChild(chip(`옮김 ${mv.length}`, 'yellow', '본캐 가방 → 계정 창고로 옮길 것 (보조가 쓰도록)\n' +
      mv.map((r) => `${r.name} ${fmt(r.move)}`).join('\n')));
  } else {
    const short = (snap.shared_materials || []).filter((m) => m.short > 0 && !m.alter_runs);
    const alt = (snap.shared_materials || []).filter((m) => m.alter_runs);
    if (short.length) {
      st.appendChild(chip(`부족 ${short.length}`, 'red', '접속 캐릭터의 남은 제작에 모자란 재료 (부족 / 필요, 상위 보유·가공 진행분을 빼고 전개)\n' +
        short.slice(0, 12).map((m) => `${m.name} ${fmt(m.short)} / ${fmt(m.need)}`).join('\n') +
        (alt.length ? '\n가공: ' + alt.map((m) => `${m.name} ${m.alter_runs}회`).join(' · ') : '')));
    }
  }

  const tw = $('chips-towns');
  tw.replaceChildren();
  for (const t of snap.towns || []) tw.appendChild(townChip(t));

  const sk = $('chips-skills');
  sk.replaceChildren();
  for (const s of snap.skills) sk.appendChild(skillBadge(s));

  const note = $('note');
  note.textContent = snap.shared_note || '';
  note.title = snap.shared_note ? `메모 (widget.py note) · ${snap.record_by || ''} ${snap.record_updated || ''}` : '';
}

// ✎ = a count an agent fixed by hand (widget.py), with who / when / old -> new
const FIELD_KO = { bought: '구매', used: '사용', reported: '보고' };
function editChip(edited) {
  const keys = Object.keys(edited || {});
  if (!keys.length) return null;
  return chip('✎', 'edit', '에이전트 보정\n' + keys.map((f) => {
    const e = edited[f];
    return `${FIELD_KO[f] || f} ${e.old}→${e.new} · ${e.by} ${String(e.t).slice(5, 16)}`;
  }).join('\n'));
}

// widget.py notify: a line in the band for a few seconds
function toast(text, sec, by) {
  const d = el('div', 'ask toast');
  d.append(span('dia', '◆ '), text);
  d.title = by ? `알림 · ${by}` : '알림';
  $('toasts').appendChild(d);
  setTimeout(() => d.remove(), Math.max(2, Number(sec) || 10) * 1000);
}

// Weekly completion over every character: floor, so 100% only when all is done.
// The meter has one slot per character (target, default 6); a slot never seen
// this week stays empty.
function charPct(c) { return c.steps_total ? Math.floor((100 * c.steps) / c.steps_total) : 0; }

// a prerequisite (scrolls bought / used): just "구✓" when met, the count while not
function prereqChip(label, n, want, tip) {
  if (n >= want) return chip(`${label}✓`, 'green', tip);
  return chip(`${label} ${n}/${want}`, label === '구' ? 'red' : (n ? 'yellow' : ''), tip);
}

function drawOverall() {
  const o = snap.overall;
  if (!o) return;
  const done = o.total > 0 && o.done >= o.total;
  const pc = o.total ? Math.floor((100 * o.done) / o.total) : 0;
  const unsure = !o.quests_confirmed;
  $('title-count').textContent = done ? '100% ✓' : `${pc}%`;
  $('title-count').classList.toggle('unsure', unsure);
  $('title').classList.toggle('complete', done && !unsure);
  $('title').title = `이번 주 ${pc}% — 캐릭터 ${o.seen}/${o.target}명\n` +
    `보고 ${fmt(o.reported)}/${fmt(o.report_want)}건\n` +
    `구매 ${fmt(o.bought)}/${fmt(o.want)} · 사용 ${fmt(o.used)}/${fmt(o.want)}\n` +
    '완료율은 보고한 퀘스트로만 셉니다' +
    (unsure ? `\n? = 품목당 퀘스트 수 미확인 (${o.quests_per_item}건으로 계산)` : '');

  const segs = $('segs');
  segs.replaceChildren();
  const chars = (snap.chars || []).slice().sort((a, b) => String(a.first_seen).localeCompare(String(b.first_seen)));
  for (let k = 0; k < o.target; k++) {
    const c = chars[k];
    const seg = span('seg' + (c && c.current ? ' cur' : ''));
    const f = span('segfill');
    const r = c ? c.steps / c.steps_total : 0;
    f.style.width = r * 100 + '%';
    f.className = 'segfill ' + (r >= 1 ? 'green' : r > 0 ? 'yellow' : '');
    seg.appendChild(f);
    seg.title = c
      ? `${c.name}${c.current ? ' (접속 중)' : ''} ${charPct(c)}% — 보고 ${c.reported}/${c.report_want}건\n구매 ${c.bought}/${c.want} · 사용 ${c.used}/${c.want}`
      : '이번 주에 아직 접속하지 않은 캐릭터';
    segs.appendChild(seg);
  }
}

// ------------------------------------------------------- characters / names

let editing = null;

function setFocus(on) {
  // Typing needs keyboard focus, which the overlay normally refuses so the game keeps it.
  window.widget.ui('focus', on);
  if (!on) hovering = false;
}

function startRename(key, name) {
  const c = (snap.chars || []).find((x) => x.key === key);
  editing = { key, name, label: c ? `${c.current ? '◆' : ''}${c.job || '?'} ${fmt(c.weight)}` : key,
              title: c ? `${c.name} (${c.job || '?'} · 가방 ${fmt(c.weight)})의 새 이름` : '' };
  drawAsks();
  setFocus(true);
  setTimeout(() => $('rename-input')?.focus(), 80);
}

function endRename(save) {
  const input = $('rename-input');
  if (save && input && input.value.trim()) window.widget.cmd({ cmd: 'rename', key: editing.key, name: input.value.trim() });
  editing = null;
  setFocus(false);
  drawAsks();
}

function charPrompts(box) {
  const ch = snap && snap.char;
  if (editing) {
    const d = el('div', 'ask');
    d.append(chip(editing.label, 'yellow', editing.title), ' ');
    const input = el('input', 'name-input hit');
    input.id = 'rename-input';
    input.value = editing.name;
    input.maxLength = 24;
    input.placeholder = '이름';
    input.title = editing.title + ' · Enter 저장 · Esc 취소';
    input.onkeydown = (e) => { if (e.key === 'Enter') endRename(true); if (e.key === 'Escape') endRename(false); };
    const ok = el('button', 'btn primary hit', '✓');
    ok.title = '저장';
    const no = el('button', 'btn hit', '×');
    no.title = '취소';
    ok.onclick = () => endRename(true);
    no.onclick = () => endRename(false);
    d.append(input, ok, no);
    box.appendChild(d);
    return;
  }
  if (ch && ch.provisional && ch.candidates.length) {
    const d = el('div', 'ask');
    d.append(chip(`새 ${ch.job} ${fmt(ch.weight)}?`, 'yellow', '처음 보는 지문입니다 — 직업 변경이나 가방 확장이면 기존 캐릭터를 고르세요'), ' ');
    for (const c of ch.candidates.slice(0, 3)) {
      const b = el('button', 'btn hit', `=${c.name}`);
      b.title = `${c.name}와 같은 캐릭터 (기록 합치기)`;
      b.onclick = () => window.widget.cmd({ cmd: 'merge', src: ch.key, dst: c.key });
      d.appendChild(b);
    }
    // more than 3 (user 2026-12-13): the rest in the ☰'s menu - its items "=이름", a pick merges as the buttons do
    const rest = ch.candidates.slice(3);
    if (rest.length) {
      const mb = el('button', 'btn hit more', `+${rest.length}`);
      mb.title = `다른 후보 ${rest.length}명`;
      mb.onclick = () => { if (!blocked()) window.widget.ui('cand-menu', { src: ch.key, rest: rest.map((c) => ({ key: c.key, name: c.name })) }); };
      d.appendChild(mb);
    }
    const nb = el('button', 'btn primary hit', '새');
    nb.title = '새 캐릭터로 등록';
    nb.onclick = () => window.widget.cmd({ cmd: 'confirm', key: ch.key });
    d.appendChild(nb);
    box.appendChild(d);
  }
}

// 보고 자동 체크 (feed.py / autocheck.py): a report recorded by itself, kept here a while with 되돌리기; and a
// report seen when two items of the skill fit - the user picks which
const autos = [];                // { id, item, t }
const autoAsks = [];             // { skill, items, t }
const AUTO_KEEP_MS = 10 * 60000;
// One line each, at any width / 글자 % (user 2026-11-29): [the item's badge - takes what is left, ends in ...] ✓
// [되돌리기] [×] - the buttons keep their size and their place at the right end (where you press never moves); the
// full name, when and by what rise it was checked, in the badge's tooltip. The newest AUTO_SHOWN; older ones fold
// into one "+n" line (its tooltip lists them) - the band does not push the list away. The "어느 쪽?" line alike.
const AUTO_SHOWN = 3;
const hm = (t) => new Date(t).toTimeString().slice(0, 5);
function autoBanners(box) {
  const now = Date.now();
  for (const list of [autos, autoAsks]) for (let k = list.length - 1; k >= 0; k -= 1) if (now - list[k].t > AUTO_KEEP_MS) list.splice(k, 1);
  const shown = autos.slice(-AUTO_SHOWN);
  const folded = autos.slice(0, Math.max(autos.length - AUTO_SHOWN, 0));
  if (folded.length) {
    const d = el('div', 'ask line');
    d.append(chip(`+${folded.length}건 자동 체크`, 'green grow', folded.map((a) => `${hm(a.t)} ${a.item} 보고 ✓`).join('\n')));
    box.appendChild(d);
  }
  for (const a of shown) {
    const d = el('div', 'ask line');
    d.append(chip(a.item, 'green grow', `${a.item} — 보고 1건 자동 체크 (${hm(a.t)})\n납품으로 보이는 변화: 스킬 경험치 +${fmt(a.rise)}${a.kind === 'gear' ? ', 재료 그대로' : ', 품목이 요구 개수만큼 줄어듦'}`));
    d.append(span('fixed okmark', '✓'));
    // narrow (180 px at a large 글자 %): the button is ↶ - the name keeps room to be read; the word in its tooltip
    const undo = el('button', 'btn hit fixed push', innerWidth < 240 * textScale() ? '↶' : '되돌리기');
    undo.title = '되돌리기 — 이 자동 체크를 되돌립니다 (보고 −1)';
    const no = el('button', 'btn hit fixed', '×');
    no.title = '닫기 (기록은 그대로)';
    undo.onclick = () => { autos.splice(autos.indexOf(a), 1); window.widget.cmd({ cmd: 'auto-undo', id: a.id }); drawAsks(); };
    no.onclick = () => { autos.splice(autos.indexOf(a), 1); drawAsks(); };
    d.append(undo, no);
    box.appendChild(d);
  }
  for (const q of autoAsks.slice(-AUTO_SHOWN)) {
    const d = el('div', 'ask line');
    const lead = span('fixed askq', '어느 쪽?');
    lead.title = `${q.skill} 경험치가 납품만큼 올랐습니다 (+${fmt(q.rise)}, ${hm(q.t)}) — 준비된 품목이 둘 이상이라 어느 쪽인지 골라 주세요`;
    d.append(lead);
    // a choice per way it adds up (autocheck.py sets): one item, or several handed in together (둘 다 / n개 모두)
    for (const set of q.sets || q.items.map((i) => [i])) {
      const b = el('button', `btn primary hit ${set.length === 1 ? 'grow' : 'fixed'}`, set.length === 1 ? set[0] : set.length === 2 ? '둘 다' : `${set.length}개 모두`);
      b.title = `${set.join(' + ')} — 보고 ${set.length}건 기록`;
      b.onclick = () => {
        autoAsks.splice(autoAsks.indexOf(q), 1);
        for (const item of set) { recentClick.set(item, Date.now()); window.widget.cmd({ cmd: 'report', item, delta: 1 }); }
        drawAsks();
      };
      d.append(b);
    }
    const no = el('button', 'btn hit fixed push', '×');
    no.title = '아님';
    no.onclick = () => { autoAsks.splice(autoAsks.indexOf(q), 1); drawAsks(); };
    d.append(no);
    box.appendChild(d);
  }
}

// before the weekly reset (Monday 06:00 Korean time): this character's started, unreported quests - the game drops them
function riskBanner(box) {
  const R = snap && snap.at_risk;
  if (!R || !R.mine || !R.mine.length) return;
  const d = el('div', 'ask');
  d.append(chip(`사라질 퀘스트 ${R.mine.length}`, 'yellow',
    `월 06:00(한국 시간)에 사라집니다 — 약 ${R.hours}시간 남음\n스크롤을 쓰고 아직 보고하지 않은 품목:\n${R.mine.join('\n')}` +
    (R.count > R.mine.length ? `\n다른 캐릭터까지 ${R.count}건 (계정 → 품목에 !)` : '')));
  box.appendChild(d);
}

function drawAsks() {
  const box = $('banners');
  box.replaceChildren();
  charPrompts(box);
  riskBanner(box);
  autoBanners(box);
  for (const item of asks) {
    const d = el('div', 'ask');
    d.append(chip(`${item} 보고?`, 'yellow', `${item}: 다 모은 퀘스트가 트래커에서 사라졌습니다 — 게시판에 보고하셨나요?`), ' ');
    const yes = el('button', 'btn primary hit', '+1');
    yes.title = '보고 1건 기록';
    const no = el('button', 'btn hit', '×');
    no.title = '아님';
    yes.onclick = () => { recentClick.set(item, Date.now()); asks.delete(item); window.widget.cmd({ cmd: 'report', item, delta: 1 }); drawAsks(); };
    no.onclick = () => { asks.delete(item); drawAsks(); };
    d.append(yes, no);
    box.appendChild(d);
  }
}

function drawChars() {
  const box = $('tab-chars');
  box.replaceChildren();
  const chars = snap.chars || [];          // the feed's fixed order (first seen first); the one logged in has ◆
  if (!chars.length) { box.appendChild(el('div', 'empty', '–')); return; }
  for (const c of chars) {
    const row = el('div', 'row');
    const name = span('name hit', (c.current ? '◆ ' : '') + c.name);
    name.title = `${c.name}${c.current ? ' (접속 중)' : ''}\n${c.job || '?'} · 가방 ${fmt(c.weight)} · 전투력 ${fmt(c.combat)}` +
      (c.last_seen ? `\n마지막 ${c.last_seen}` : '') + '\n클릭: 이름 바꾸기';
    name.onclick = () => startRename(c.key, c.name);
    const cp = charPct(c);
    row.append(name);
    if (c.edits) row.append(chip(`✎${c.edits}`, 'edit', `에이전트가 손으로 고친 칸 ${c.edits}개 — 품목 탭에서 ✎에 마우스`));
    row.append(
      chip(c.steps >= c.steps_total ? '✓' : `${cp}%`, c.steps >= c.steps_total ? 'green' : c.steps ? 'yellow' : 'red', `${c.name} 이번 주 ${cp}% (보고한 퀘스트 기준)`),
      prereqChip('구', c.bought, c.want, `구매 ${c.bought}/${c.want}장 — 전제 조건`),
      prereqChip('사', c.used, c.want, `사용 ${c.used}/${c.want}장 — 전제 조건`),
      chip(`보 ${c.reported}/${c.report_want}`, c.reported >= c.report_want ? 'green' : c.reported ? 'yellow' : '', `보고 ${c.reported}/${c.report_want}건`));
    box.appendChild(row);
    const tw = el('div', 'chips sub');
    for (const t of c.towns || []) tw.appendChild(townChip(t));
    box.appendChild(tw);
  }
}

// ------------------------------------------------------------------- items

// one badge for where an item stands this week
function stageChip(i) {
  // scrolls carried over from last week count (the game keeps them - user 2026-11-29): usable = bought + carried
  const have = i.bought + (i.carried || 0);
  const tip = [`${i.item}`, `구매 ${i.bought}${i.carried ? ` + 이월 ${i.carried}` : ''}/${PER} · 사용 ${i.used}/${PER} · 보고 ${i.reported}/${i.quests}`, `퀘스트 요구 ${i.goal}개`];
  const t = tip.join('\n');
  // only what our own record knows; the quest's 보유 n/6 and 보고 대기 are on the game tracker
  if (i.state === 'done') return chip('✓', 'green', t);
  if (have < PER) return chip(`구 ${have}/${PER}`, 'red', t);
  if (i.used < PER) return chip(`사 ${i.used}/${PER}`, 'yellow', t + '\n스크롤을 아직 덜 씀');
  return null;   // bought and used, waiting for the report: the −/+ already says it
}

// 게임 내 지시: the order being carried out, on its row - 제 3/6 while crafting, 확인 창 while the game waits
// for its own AI-run check to be pressed (the user's click, never ours)
let running = null;
function orderChip(item) {
  const o = running;
  if (!o || o.item !== item || o.phase === 'done') return null;
  const tip = [`제작 지시 · ${o.item}`, `${o.runs || 0}/${o.of || 0}회`, o.text || '', '멈춤: 우클릭 또는 ☰'].filter(Boolean).join('\n');
  if (o.phase === 'wait' && o.wait === 'popup') return chip('확인 창', 'red', tip);
  if (o.phase === 'wait') return chip('대기', 'yellow', tip);
  return chip(`제 ${o.runs || 0}/${o.of || 0}`, 'yellow', tip);
}

function repControl(i) {
  const box = span('rep');
  const minus = el('button', 'hit', '−');
  minus.title = '보고 기록 −1';
  const plus = el('button', 'hit', '+');
  plus.title = '게시판에 보고함 (+1)';
  const val = span('val', `${i.reported}/${i.quests}`);
  val.title = '보고 / 이번 주 건수';
  const send = (delta) => {
    recentClick.set(i.item, Date.now());
    asks.delete(i.item);
    drawAsks();
    window.widget.cmd({ cmd: 'report', item: i.item, delta });
  };
  minus.onclick = () => send(-1);
  plus.onclick = () => send(1);
  box.append(minus, val, plus);
  return box;
}

function drawItems() {
  const box = $('tab-items');
  box.replaceChildren();
  const skills = Object.fromEntries(snap.skills.map((s) => [s.name, s]));
  let prev = null;
  for (const i of snap.items) {
    // town by town (feed: catalog town_order - each row's chip names it): a thin line where the town changes (the
    // grouping now - no skill gaps inside a town: they nearly all differ, the list would only grow)
    const cut = prev && prev.town !== i.town ? ' newtown' : '';
    const row = el('div', 'row' + (i.state === 'done' ? ' done' : '') + cut);
    row.dataset.item = i.item;           // 게임 내 지시: the right-click (main.js decides whether it offers anything)
    prev = i;
    const ic = glyph(i.skill, 'row');
    ic.title = skills[i.skill] ? skillTip(skills[i.skill]) : i.skill;
    row.append(ic);
    const name = span('name hit', i.item);
    // where the count it holds comes from (user 2026-11-29: equipment never shows in the game's item list)
    const from = { tracker: '트래커', stock: '가방·창고', crafted: '이번 주 제작 기록(위젯·에이전트·손 입력)' }[i.have_from];
    name.title = `${i.item}\n판매: ${i.town || '미기록'}` + (from && i.count != null ? `\n보유 ${fmt(i.count)} — ${from}` : '')
      + (i.carried ? `\n지난주에서 이월한 스크롤 ${i.carried}장` : '') + '\n클릭: 재료 보기';
    name.onclick = () => {
      if (open.has(i.item)) open.delete(i.item); else open.add(i.item);
      saveJSON('open', [...open]);
      kept(drawItems);
    };
    row.append(name, chip(townAbbr(i.town), 'town', `${i.town || '판매 마을 미기록'} 게시판`));
    const ed = editChip(i.edited);
    if (ed) row.append(ed);
    const stage = stageChip(i);
    if (stage) row.append(stage);
    const oc = orderChip(i.item);
    if (oc) row.append(oc);
    if (i.ratio != null && i.state !== 'done') {
      const mats = i.materials.map((m) => `${m.name} ${fmt(m.have)}/${fmt(m.need)}`).join('\n');
      row.append(bar(i.ratio, `재료 ${pct(i.ratio)}` + (i.quests_possible != null ? ` · ${i.quests_possible}건분` : '') + '\n' + mats));
    }
    row.appendChild(repControl(i));
    box.appendChild(row);
    if (open.has(i.item) && i.state !== 'done') {
      const m = el('div', 'mats');
      if (i.recipe_missing) m.textContent = '레시피 없음';
      i.materials.forEach((x, k) => {
        if (k) m.append(' · ');
        m.append(`${x.name} `, span(x.have >= x.need ? 'ok' : 'short', `${fmt(x.have)}/${fmt(x.need)}`));
      });
      if (i.quests_possible != null) m.append(` · ${i.quests_possible}건분`);
      box.appendChild(m);
    }
  }
  const strays = Object.entries(snap.stray_scrolls || {});
  if (strays.length) {
    const d = el('div', 'chips sub');
    d.appendChild(chip(`목록 밖 스크롤 ${strays.length}`, 'yellow', strays.map(([k, v]) => `${k} ${v}장`).join('\n')));
    box.appendChild(d);
  }
}

// -------------------------------------------------------------------- mats

// 재료 tab: the logged-in character, or every character's remaining quests (what the
// main has to gather / move to account storage). The band's 부족 badge follows it.
// The two modes (user 2026-11-29): 계정 (every character) and the logged-in character, each with its tabs. The 재료
// tab is this character's in one and everyone's in the other - the mode says which (it used to flip on a second click).
let mode = loadJSON('mode', 'char') === 'account' ? 'account' : 'char';
let matsMode = mode === 'char' ? 'cur' : 'all';

function matsTabLabel() {
  const b = document.querySelector('#ptabs button[data-tab="mats"]');
  if (!b) return;
  const target = snap && snap.overall ? snap.overall.target : 1;
  b.textContent = '재료';
  b.title = matsMode === 'all' ? `${target}캐릭 전체 — 남은 퀘스트의 재료, 본캐가 캘 것 · 계정 창고로 옮길 것` : '이 캐릭터 — 남은 제작의 재료 (창고 포함)';
}

function drawMats() {
  const box = $('tab-mats');
  box.replaceChildren();
  matsTabLabel();
  if (matsMode === 'all') { drawAllMats(box); return; }
  // the character's: the same table, its own remaining quests; its own stock is "main" there (bag + character storage)
  const me = (snap.char && snap.char.name) || '접속 캐릭터';
  if (snap.shared_materials) {
    drawAllMats(box, { char: true, rows: (snap.shared_materials || []).map((r) => ({ ...r, mine: r.main })), pooled: [], main: me, main_live: true, target: 1, unseen: 0 });
    return;
  }
  box.appendChild(el('div', 'empty', '레시피 읽는 중'));
}

// 계정 재료 (user 2026-11-29, as the 창고 tab): every character's remaining quests, netted (feed all_materials).
// Columns 재료 · 필요 · 캐릭 (the logged-in character's bag + character storage) · 계정, and 할 일 as one icon (MAT_ICONS,
// one colour - the row's; the full words in the tooltip). The row's background bar = what is secured (계정 + 본캐) of
// this week's remaining need, a layer per 100 % (barLayers). The main's own count only in the tooltip. Rows whose need
// the auction switches took away entirely: last, greyed. No sideways scroll (fixed columns, the name ends in ...).
const MAT_ICONS = {
  gather: '<path d="M3 13l7-7"/><path d="M5.5 3.5c3-1.6 6.2-.9 8 1.8-2.4-.7-4.6-.4-6.5 1"/>',
  alter: '<path d="M12.1 7.1L14.2 7.2 14.2 8.8 12.1 8.9 11.5 10.3 13 11.8 11.8 13 10.3 11.5 8.9 12.1 8.8 14.2 7.2 14.2 7.1 12.1 5.7 11.5 4.2 13 3 11.8 4.5 10.3 3.9 8.9 1.8 8.8 1.8 7.2 3.9 7.1 4.5 5.7 3 4.2 4.2 3 5.7 4.5 7.1 3.9 7.2 1.8 8.8 1.8 8.9 3.9 10.3 4.5 11.8 3 13 4.2 11.5 5.7z"/><circle cx="8" cy="8" r="1.8"/>',
  craft: '<path d="M2.5 13.5l6.2-6.2"/><path d="M7.2 3.2l3-1.4 4.2 4.2-1.4 3-2.1-2.1-1.6 1.6-2.2-2.2 1.6-1.6z"/>',
  move: '<path d="M2.5 8.5v5h11v-5"/><path d="M8 11V2.5M5 5.5l3-3 3 3"/>',
  wait: '<path d="M4 2h8M4 14h8M5 2c0 3.5 6 3.5 6 6s-6 2.5-6 6M11 2c0 3.5-6 3.5-6 6s6 2.5 6 6"/>',
  bought: '<path d="M2.5 8.2V2.5h5.7l6 6-5.7 5.7z"/><circle cx="5.4" cy="5.4" r="1"/>',
  ok: '<path d="M3 8.5l3.2 3.2L13 4.8"/>',
};
const MAT_WORDS = { gather: '채집 · 구매', alter: '가공', craft: '제작', move: '계정 창고로 옮기기', wait: '가공 진행 중 — 끝나면 충족', bought: '경매 구매', ok: '충분' };
function matIcon(kind) {
  const s = span(`micon ${kind}`);
  s.innerHTML = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${MAT_ICONS[kind]}</svg>`;
  return s;
}
window.__matIcons = () => Object.keys(MAT_ICONS).map((k) => [k, MAT_WORDS[k], matIcon(k).outerHTML]);   // (the picture of them)

// what to do with a row: one kind (its icon), its colour, the words
function matTodo(r, mainKnown) {
  const lines = [];
  let kind = 'ok';
  let cls = '';                        // colour only for a real shortage (user 2026-11-29): red = gather / buy
  let q = null;                       // the one count beside the icon (user 2026-11-29): {v, pre, post}
  if (r.bought) {
    kind = 'bought'; cls = ''; lines.push('경매로 삼 — 하위 재료는 이 몫을 빼고 셈');
    if (r.short) { q = { v: r.short, pre: '−' }; lines.push(`경매로 채울 몫 ${fmt(r.short)}`); }
  }
  if (r.alter_runs) {
    kind = 'alter'; cls = ''; q = { v: r.alter_runs, post: r.alter_known ? '' : '?' };
    lines.push(`부족 ${fmt(r.short)} → 가공 ${r.alter_runs}회${r.alter_known ? '' : '?'}` + (r.facility ? ` (${r.facility}` + (r.alter_secs ? `, 약 ${hms(r.alter_secs)}` : '') + ')' : '')
      + (r.alter_known ? '' : ' — 투입 재료를 아직 몰라 하위 재료가 빠졌습니다'));
  } else if (r.short && !r.bought) {
    kind = 'gather'; cls = r.unsure ? '' : 'bad'; q = { v: r.short, pre: '−', post: r.unsure ? '?' : '' };
    lines.push(r.unsure ? `부족 ${fmt(r.short)}? — 본캐 보유를 아직 몰라 0으로 셉니다` : `부족 ${fmt(r.short)} — 채집 · 구매`);
    if (r.hint) lines.push(r.hint);
  } else if (r.move) {
    kind = 'move'; cls = ''; q = { v: r.move };
  } else if (r.incoming && r.need > r.account + r.main) {
    kind = 'wait'; cls = ''; q = { v: r.incoming, pre: '+' }; lines.push(`가공 중인 ${fmt(r.incoming)}개가 끝나면 충족`);
  }
  if (r.move) lines.push(`본캐 가방에서 계정 창고로 ${fmt(r.move)}개`);
  if (!lines.length) lines.push(mainKnown ? '이미 충분' : '충분(본캐 보유 미확인)');
  return { kind, cls, lines, q };
}

// both 재료 tabs (user 2026-11-29: the character's like the account's - one function, only the need differs):
// given = the character's rows (feed shared_materials - this character's remaining quests) or nothing (all_materials)
function drawAllMats(box, given) {
  const A = given || snap.all_materials;
  const C = !!(given && given.char);            // the character mode's
  const basis = C ? '이 캐릭터 남은 양 기준' : '이번 주 남은 양 기준';
  if (!A) { box.appendChild(el('div', 'empty', '레시피 읽는 중')); return; }
  if (snap.store) box.appendChild(auctionSwitch(snap.store));
  const mainKnown = !!(A.main_live || A.main_seen);
  const mainState = A.main_live ? '접속 중' : A.main_seen ? `마지막 확인 ${String(A.main_seen).slice(5, 16)}` : '아직 못 봄 — 그동안 0으로 셉니다';
  const short = innerWidth < 260 * textScale();
  const tight = matsTight();
  box.classList.toggle('short', short);
  box.classList.toggle('tight', tight);
  const num = (v) => (!v ? '·' : !short && v < 10000 ? fmt(v) : kNum(v));
  const pct = (x) => `${Math.round(x * 100)}%`;
  const me = (snap.char && snap.char.name) || '접속 캐릭터';
  const t = el('table', 'mats');
  const h = el('tr');
  for (const [txt, cls, tip] of [
    ['재료', '', C ? `이 캐릭터(${me}) — 남은 퀘스트의 재료 · ↳ = 위 재료의 가공 재료\n막대 = 확보율: (캐릭 + 계정) ÷ 필요 — 이 캐릭터 남은 양 기준(창고 탭은 한 주 전체) · 100%마다 한 겹 더 진하게`
      : `${A.target}명 전체 — 이번 주 남은 퀘스트의 재료 · ◆ = 본캐가 전원 몫을 만드는 품목 · ↳ = 위 재료의 가공 재료\n막대 = 확보율: (계정 + 본캐) ÷ 필요 — 이번 주 남은 양 기준(창고 탭은 한 주 전체) · 100%마다 한 겹 더 진하게` +
      (A.unseen ? `\n이번 주에 아직 안 본 ${A.unseen}명은 14종 모두 남은 것으로 셉니다` : '')],
    ['필요', 'r', C ? '이 캐릭터의 남은 퀘스트 몫 · 대성공 없는 최악 기준' : '이번 주 남은 양 · 대성공 없는 최악 기준'],
    ['캐릭', 'r', `지금 접속한 캐릭터(${me})의 가방 + 캐릭터 창고`],
    ['계정', 'r', '계정 창고 — 보조는 여기 것만 씀'],
    ['', 'i', `할 일 — ${Object.keys(MAT_ICONS).map((k) => MAT_WORDS[k]).join(' · ')}` + (C ? '' : `\n본캐 ${A.main}: ${mainState} (보유는 행 툴팁에)`)]]) {
    const th = el('th', cls, txt);
    th.title = tip;
    h.appendChild(th);
  }
  t.appendChild(h);
  const row = (name, cls, need, mine, acc, secured, todo, tip, mat) => {
    const tr = el('tr', cls);
    tr.dataset.mat = mat;                 // its right-click: 가공 · 제작 (main.js mat-menu)
    if (need && secured > 0) tr.style.backgroundImage = barLayers(secured / need);
    else if (/\bcovered\b/.test(cls)) tr.style.backgroundImage = barLayers(1);   // nothing left to make: a full bar
    const ic = el('td', `i ${todo.cls}`);
    ic.appendChild(matIcon(todo.kind));
    if (todo.q && todo.q.v) ic.appendChild(span('qty', `${todo.q.pre || ''}${num(todo.q.v)}${todo.q.post || ''}`));
    if (!tight) {
      tr.append(name, el('td', 'r', need ? num(need) : '·'), el('td', 'r', num(mine)), el('td', 'r', num(acc)), ic);
      setTip(tr, tip);
      return tr;
    }
    // too narrow for a name beside the numbers: the name a line of its own above them (nothing hidden, nothing cut)
    // (the columns go by percent there - style.css: the name and 할 일 share the first line, the numbers the second)
    const top = el('tr', `${cls} nm`);
    top.dataset.mat = mat;
    name.colSpan = 3;
    ic.colSpan = 2;
    top.append(name, ic);
    top.style.backgroundImage = tr.style.backgroundImage;
    tr.classList.add('nums');
    tr.append(el('td', 'name'), el('td', 'r', need ? num(need) : '·'), el('td', 'r', num(mine)), el('td', 'r', num(acc)), el('td', 'i'));
    setTip(top, tip);
    setTip(tr, tip);
    const f = document.createDocumentFragment();
    f.append(top, tr);
    return f;
  };
  // shared products first
  for (const p of A.pooled) {
    const n = el('td', 'name', `◆ ${p.item}`);
    const todo = p.crafts ? { kind: 'craft', cls: '', q: { v: p.crafts }, lines: [`${fmt(p.want - p.made)}개 더 — 제작 ${p.crafts}회 (1회 ${p.per}개)`] } : { kind: 'ok', cls: '', lines: ['이미 충분'] };
    t.appendChild(row(n, 'pooled', p.want, p.mine, p.account, p.made, todo, {
      title: p.item, sub: `확보 ${pct(p.want ? p.made / p.want : 1)} · ${basis}`,
      rows: [['필요', fmt(p.want)], ['계정 창고', fmt(p.account)], ['본캐', mainKnown ? fmt(p.main) : '?'], [me, fmt(p.mine)]],
      note: ['본캐가 전원 몫을 만듭니다', ...todo.lines].join('\n'),
    }, p.item));
  }
  if (!A.rows.length && !A.pooled.length) { box.appendChild(el('div', 'empty', '남은 재료 없음')); return; }
  const rows = [...A.rows.filter((r) => !r.zero), ...A.rows.filter((r) => r.zero)];
  for (const r of rows) {
    const n = el('td', 'name', (r.level ? '↳' : '') + r.name + (r.users.length > 1 ? ` ·${r.users.length}` : ''));
    if (r.level) n.style.paddingLeft = `${2 + r.level * 4}px`;
    const todo = r.zero ? { kind: 'ok', cls: 'dim', lines: [] } : matTodo(r, mainKnown);
    const secured = r.account + (mainKnown ? r.main : 0);
    const note = [...todo.lines];
    if (r.cut) note.push(`${r.cut_by} 경매 구매로 ${fmt(r.cut)} 빠짐${r.zero ? ' — 이번 주 필요 없음' : ''}`);
    if (r.direct) note.push(`직속 ${fmt(r.direct)} (본캐 몫 ${fmt(r.need_main - Object.values(r.from_parents).reduce((a, b) => a + b, 0))} · 보조 몫 ${fmt(r.need_alt)})`);
    for (const [p, q] of Object.entries(r.from_parents)) note.push(`${p} 가공에 ${fmt(q)}`);
    if (r.not_storable) note.push('계정 창고 불가 — 본캐 보유분만 셈');
    note.push(`쓰는 곳: ${r.users.join(', ')}`);
    // no net need left and not because of the auction: what is held above covers it (user 2026-11-29) - 100 %, ✓
    const covered = !r.need && !r.zero;
    if (covered) note.unshift('상위 재고로 충분 — 위 재료를 이미 가진 만큼 이 재료는 더 필요 없음');
    t.appendChild(row(n, `${r.level ? 'sub' : ''}${r.zero || r.cut ? ' quiet' : ''}${r.zero ? ' zero' : ''}${covered ? ' covered' : ''}${todo.cls === 'bad' ? ' lack' : ''}`, r.need, r.mine, r.account, secured, todo, {
      title: r.name,
      sub: r.need ? `확보 ${pct(secured / r.need)} · ${basis}` : covered ? '확보 100% · 상위 재고로 충분' : '이번 주 필요 없음',
      rows: [['필요', fmt(r.need)], ['계정 창고', fmt(r.account)], ...(C ? [] : [['본캐', mainKnown ? fmt(r.main) : '?']]),
        [C ? `${me} (가방 + 캐릭터 창고)` : me, fmt(C ? r.main : r.mine)],
        ...(r.incoming ? [['가공 진행 중', `+${fmt(r.incoming)}`]] : [])],
      note: note.join('\n'),
    }, r.name));
  }
  box.appendChild(t);
}

const hms = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.round((s % 3600) / 60)}분` : `${Math.max(1, Math.round(s / 60))}분`);


// -------------------------------------------------------------------- grid

// 계정 mode's 품목 (user 2026-11-29): the 14 items x every character - who has not reported what yet. A cell: ✓ reported
// all its quests, n = quests left, ? = a character not seen this week (chars_target counts it); the rest in tooltips.
// a column head: the name's first two letters - its first and last when two names start alike (캐릭터A · 캐릭터B -> 캐A · 캐B)
function shortNames(names) {
  const two = names.map((n) => [...String(n || '?')].slice(0, 2).join(''));
  return names.map((n, i) => {
    const s = [...String(n || '?')];
    return s.length > 2 && two.filter((x) => x === two[i]).length > 1 ? s[0] + s[s.length - 1] : two[i];
  });
}
function drawGrid() {
  const box = $('tab-grid');
  box.replaceChildren();
  const chars = snap.chars || [];
  const O = snap.overall || {};
  const Q = O.quests_per_item || 1;
  const unseen = Math.max((O.target || chars.length) - chars.length, 0);
  if (!chars.length && !unseen) { box.appendChild(el('div', 'empty', '아직 본 캐릭터 없음')); return; }
  const t = el('table', 'grid');
  const h = el('tr');
  const first = el('th', '', '품목');
  first.title = `✓ = 이번 주 보고 끝 · 숫자 = 남은 보고 · ? = 이번 주 아직 안 본 캐릭터\n품목당 보고 ${Q}건`;
  h.appendChild(first);
  const heads = shortNames(chars.map((c) => c.name));
  for (const [i, c] of chars.entries()) {
    const th = el('th', `c${c.current ? ' cur' : ''}`, heads[i]);
    th.title = `${c.name}${c.current ? ' (접속 중)' : ''}\n보고 ${c.reported}/${c.report_want}건 · 구매 ${c.bought}/${c.want} · 사용 ${c.used}/${c.want}`;
    h.appendChild(th);
  }
  for (let k = 0; k < unseen; k += 1) {
    const th = el('th', 'c unseen', '?');
    th.title = '이번 주 아직 안 본 캐릭터 — 14품목 모두 남은 것으로 셉니다';
    h.appendChild(th);
  }
  t.appendChild(h);
  let town;
  for (const i of snap.items || []) {
    // town by town as the 품목 tab: a line and the town's short name where it changes
    const first = i.town !== town;
    const tr = el('tr', first && town !== undefined ? 'newtown' : '');
    town = i.town;
    const n = el('td', 'nw');
    if (first) n.appendChild(span('gtown', townAbbr(i.town)));
    n.append(glyph(i.skill, 'row'), i.item);
    n.title = `${i.item} · ${i.skill}\n판매: ${i.town || '미기록'}`;
    tr.appendChild(n);
    const risk = (snap.at_risk && snap.at_risk.chars) || {};
    for (const c of chars) {
      const [b, u, r] = (c.per && c.per[i.item]) || [0, 0, 0];
      const left = Math.max(Q - r, 0);
      const lose = (risk[c.key] || []).includes(i.item);     // started, not reported, the reset is near
      const td = el('td', `c${left ? '' : ' done'}${c.current ? ' cur' : ''}${lose ? ' risk' : ''}`, lose ? '!' : left ? String(left) : '✓');
      td.title = `${c.name} · ${i.item}\n보고 ${r}/${Q} · 구매 ${b}/${PER} · 사용 ${u}/${PER}` + (lose ? '\n월 06:00에 사라짐 — 보고 전' : '');
      tr.appendChild(td);
    }
    for (let k = 0; k < unseen; k += 1) tr.appendChild(el('td', 'c unseen', '?'));
    t.appendChild(tr);
  }
  box.appendChild(t);
}

// ------------------------------------------------------------------ skills

function drawSkills() {
  const box = $('tab-skills');
  box.replaceChildren();
  for (const s of snap.skills) {
    const row = el('div', 'row');
    const r = s.max ? s.exp / s.max : 1;
    const ring = skillRing(s, 'sm');
    ring.title = skillTip(s);
    const name = span('name', s.name);
    row.append(ring, name, chip(`Lv${s.level ?? '?'}`, s.level >= s.top ? 'green' : '', `${s.level}/${s.top}`));
    const b = bar(r, s.max ? `${fmt(s.exp)} / ${fmt(s.max)}` : '최고 레벨 — 바는 게임 화면에서');
    b.firstChild.className = 'fill exp';
    row.append(b, span('pct num', s.max ? pct(r) : ''));
    if (s.gain) row.append(chip(`+${fmt(s.gain)}`, 'green', '이번 주 위젯이 본 EXP 증가' + (s.levels_up ? ` · ${s.levels_up}레벨 상승` : '')));
    box.appendChild(row);
  }
}

// ------------------------------------------------------------------- store

// 창고 tab (user 2026-11-29 - one more tab, beside 재료; the 스킬 tab stays: it keeps the week's EXP gains): what the
// delivery items can use, where the logged-in character holds it, and the 비축율 against one whole week (every
// character's quests - over 100 % is more than a week, shown as it is). A red dot: in the bag or character storage,
// and account storage takes it - moved there, every character crafts from it. The switches: bought at the auction -
// their inputs drop out of the need (and out of the 재료 tab's netting).
const n0 = (v) => (v ? fmt(v) : '·');
const textScale = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--text')) || 1;
// a short count, never more than it is: 1234 -> 1.2k, 56789 -> 56k, 1234567 -> 1.2M
const kNum = (v) => (v < 1000 ? String(v) : v < 10000 ? `${Math.floor(v / 100) / 10}k` : v < 1e6 ? `${Math.floor(v / 1000)}k` : `${Math.floor(v / 1e5) / 10}M`);
// the 비축율 bar: one layer per 100 % from the row's left, stacked (each one darker where it lies on the one below);
// past BAR_LAYERS the last layer stays full - the exact value is in the tooltip
const BAR_LAYERS = 4;
let storeShort = null;
// 계정 재료: the four number columns (style.css, short widths) leave no room for a name -> two lines a material
const matsTight = () => innerWidth - 30 < (3 * 27 + 40) * textScale() + 40;
let layoutWas = null;
addEventListener('resize', () => {
  const now = `${innerWidth < 260 * textScale()}|${matsTight()}`;
  if (snap && snap.store && now !== layoutWas) kept(() => { drawStore(); drawMats(); });
  if (!editing) drawAsks();                     // 자동 체크's lines: the button's word or ↶ by the width
  layoutWas = now;
});
function barLayers(ratio) {
  const out = [];
  for (let i = 0; i < BAR_LAYERS && ratio > i; i++) {
    const f = Math.min(ratio - i, 1) * 100;
    out.unshift(`linear-gradient(to right, var(--bar) ${f.toFixed(1)}%, transparent ${f.toFixed(1)}%)`);
  }
  return out.join(', ');
}
// the auction switches (창고 and 계정 재료 tabs - one setting, cfg.storeBought in main.js: either one turns it for both)
function auctionSwitch(S) {
  const sw = el('div', 'chips sub auction');
  sw.appendChild(span('dim', '경매 구매'));
  for (const name of S.auction) {
    const on = S.bought.includes(name);
    const c = chip(name, `hit ${on ? 'teal' : 'off'}`, on ? `${name}: 경매로 삼 — 그 하위 재료는 이 몫을 빼고 셉니다(창고 · 재료 탭 같이) · 누르면 끔`
      : `${name}를 경매로 산다면 — 누르면 그 하위 재료 필요량에서 이 몫을 뺍니다`);
    c.onclick = () => window.widget.ui('store-bought', name);
    sw.appendChild(c);
  }
  return sw;
}
function drawStore() {
  const box = $('tab-store');
  box.replaceChildren();
  const S = snap.store;
  const tabBtn = document.querySelector('#ptabs button[data-tab="store"]');
  if (tabBtn) {
    // the tab's dot: an inline dot after its label (a positioned ::after squashed the button's label - 2026-11-29)
    tabBtn.classList.toggle('dotted', !!(S && S.dot));     // the head-level dot: the button's corner (style.css)
    modeDots();
    tabBtn.title = S && S.dot ? '창고 — 계정 창고로 옮길 수 있는 재료가 가방·캐릭터 창고에 있음' : '창고 — 인벤 · 캐릭터 창고 · 계정 창고 · 비축율';
  }
  if (!S) { box.appendChild(el('div', 'empty', '레시피 읽는 중')); return; }
  box.appendChild(auctionSwitch(S));
  // no sideways scroll at any width / 글자 % (user 2026-11-29): the name takes what is left and ends in ...; the
  // 비축율 is the row's background bar (BAR_LAYERS, a layer per 100 % from the same start, each darker); the
  // numbers short (1.2k) when narrow; the exact values in the row's tooltip
  const short = storeShort = innerWidth < 260 * textScale();
  box.classList.toggle('short', short);
  const num = (v) => (!v ? '·' : !short && v < 10000 ? fmt(v) : kNum(v));
  const pct = (x) => `${Math.round(x * 100)}%`;
  const t = el('table', 'store');
  const h = el('tr');
  for (const [txt, cls, tip] of [
    ['재료', '', `스크롤 납품에 쓰이는 재료 · 공용 완성품(장비는 계정 창고에 못 넣어 빠짐)\n막대 = 비축율: 보유(인벤+창고+계정) ÷ 한 주 필요량(${S.target}명 · 퀘스트 전부) — 100%마다 한 겹 더 진하게\n빨간 점 = 계정 창고로 옮길 것(계정 창고만으로 한 주가 안 됨) · 파란 점 = 가방에 있지만 옮길 필요 없음`],
    ['인벤', 'r', '접속 캐릭터의 가방'],
    ['창고', 'r', '접속 캐릭터의 캐릭터 창고'],
    ['계정', 'r', '계정 창고 — 모든 캐릭터가 씀']]) {
    const th = el('th', cls, txt);
    th.title = tip;
    h.appendChild(th);
  }
  t.appendChild(h);
  for (const r of S.rows) {
    const quiet = !r.storable || !r.need;
    const tr = el('tr', `${r.level && !r.shared ? 'sub' : ''}${quiet ? ' quiet' : ''}`);
    tr.dataset.mat = r.name;              // its right-click: 가공 · 제작 (main.js mat-menu)
    const n = el('td', 'name');
    if (r.level && !r.shared) n.style.paddingLeft = `${2 + r.level * 4}px`;
    if (r.dot) n.appendChild(span('rdot'));
    else if (r.blue) n.appendChild(span('rdot blue'));
    n.append(r.name);
    if (r.need && r.ratio) tr.style.backgroundImage = barLayers(r.ratio);
    const note = [];
    if (r.dot) note.push(`빨간 점: 계정 창고로 옮기면 다른 캐릭터도 씀 — 계정 ${pct(r.acc_ratio || 0)}`);
    else if (r.blue) {
      note.push(r.need ? `파란 점: 인벤에 있음 — ${r.keep ? `납품용 ${fmt(r.keep)} — 가방에 둠` : `계정 창고는 이미 충분(계정 ${pct(r.acc_ratio)})`}`
        : '파란 점: 인벤에 있음 — 한 주 필요가 없어 옮길 이유 없음');
    }
    if ((r.dot || r.blue) && r.need) note.push(`점은 계정 창고만, 막대는 전체 보유 기준 (계정 ${pct(r.acc_ratio || 0)} · 전체 ${pct(r.ratio || 0)})`);
    if (!r.need) note.push(`막대 없음 — 한 주 필요 0${r.why ? `: ${r.why}` : ''}`);
    if (r.need && r.credit) {
      const from = Object.entries(r.credit_from || {}).map(([u, h]) => `${u} ${fmt(h)}개분`).join(' · ');
      note.unshift(`비축 ${pct(r.ratio || 0)} = 직접 ${fmt(r.held)} + 상위 환산 ${fmt(r.credit)}${from ? ` (${from})` : ''}`);
    }
    if (!r.storable) note.push(`계정 창고에 넣을 수 없음${r.note ? ` — ${r.note}` : ''}`);
    if (r.bought) note.push('경매로 삼 — 하위 재료는 이 몫을 빼고 셈');
    for (const o of r.others || []) note.push(`${o.name}: ${fmt(o.n)}${o.at ? ` (${String(o.at).slice(5, 16)} 확인)` : ''}`);
    setTip(tr, {
      title: r.name,
      sub: r.need ? `비축 ${pct(r.ratio || 0)}${r.ratio >= 1 ? ` · 약 ${(Math.floor(r.ratio * 10) / 10).toLocaleString('ko-KR')}주치` : ''}` : '한 주 필요 없음',
      rows: [['한 주 필요', fmt(r.need)], ['보유', fmt(r.held), 'strong'], ['인벤', fmt(r.inv)], ['캐릭터 창고', fmt(r.char)], ['계정 창고', fmt(r.acc)]],
      note: note.join('\n') || null,
    });
    tr.append(n, el('td', 'r', num(r.inv)), el('td', 'r', num(r.char)), el('td', 'r', num(r.acc)));
    t.appendChild(tr);
  }
  box.appendChild(t);
}

// -------------------------------------------------------------------- runs

function drawRuns() {
  const box = $('tab-runs');
  box.replaceChildren();
  // (wings balance and today's spending live in the band's wings badge now - no chip row here)
  // 계정: every character's runs, each with its name (small; "?" = cannot be told - just after a switch, or while the
  // overlay was off); 캐릭터: this character's only (user 2026-11-29; feed.py recent_runs + timeline.py)
  const me = snap.char && snap.char.key;
  const all = mode === 'account';
  const runs = (snap.runs || []).filter((r) => all || (me && r.char === me)).slice(0, 20);
  if (!runs.length) { box.appendChild(el('div', 'empty', '–')); return; }
  const t = el('table');
  for (const r of runs) {
    const tr = el('tr');
    const res = r.ok ? (r.gained != null ? `+${fmt(r.gained)}` : '✓') : (r.error || '✗');
    const td = el('td', 'r ' + (r.ok ? 'good' : 'bad'), res);
    td.title = `${Math.round(r.ms / 1000)}초`;
    tr.append(el('td', 'dot num', hhmm(r.t)), el('td', null, r.kind), el('td', 'it', r.arg));
    if (all) {
      const who = el('td', `who${r.who ? '' : ' unknown'}`, r.who || '?');
      who.title = r.who || '누구였는지 모름 — 캐릭터를 바꾼 직후이거나 위젯이 꺼져 있던 때';
      tr.appendChild(who);
    }
    tr.appendChild(td);
    t.appendChild(tr);
  }
  box.appendChild(t);
}

// --------------------------------------------------------------------- main

// A snapshot redraws every tab from scratch (every 5 s while the stock changes - stockfast); the list must not jump
// (user 2026-11-29: the 창고 list went back to the top at each stock read). Before: each tab's first row in view and
// how far it sat from the top; after: the same row (its key: the item, or its first cell's text) put back there -
// rows above it may have changed height. No such row: the old scrollTop. A tooltip open on a row now replaced moves
// to the row under the pointer (no flicker; resent only if its text changed).
const rowKey = (r) => r.dataset.item || (r.cells && r.cells[0] ? r.cells[0].textContent : r.textContent).slice(0, 80);
function placeOf(tab) {
  if (!tab.scrollTop) return null;
  const top = tab.getBoundingClientRect().top;
  const rows = tab.querySelectorAll('tr, .row');
  for (const r of rows) {
    const y = r.getBoundingClientRect().top - top;
    if (y >= -1) return { key: rowKey(r), y, n: [...rows].filter((x) => rowKey(x) === rowKey(r)).indexOf(r), scroll: tab.scrollTop };
  }
  return { key: null, scroll: tab.scrollTop };
}
function putBack(tab, p) {
  if (!p) return;
  const same = p.key == null ? [] : [...tab.querySelectorAll('tr, .row')].filter((r) => rowKey(r) === p.key);
  const r = same[Math.min(p.n || 0, same.length - 1)];
  if (!r) { tab.scrollTop = p.scroll; return; }
  tab.scrollTop += (r.getBoundingClientRect().top - tab.getBoundingClientRect().top) - p.y;
}
let lastPt = null;
document.addEventListener('mousemove', (e) => { lastPt = [e.clientX, e.clientY]; }, true);
function keepTip() {
  if (!tipEl || document.contains(tipEl) || !lastPt) return;
  const n = (document.elementFromPoint(lastPt[0], lastPt[1]) || { closest: () => null }).closest('[data-tip], .tipm');
  if (!n) { tipFor(null); return; }
  const was = JSON.stringify(tipEl.tipModel || tipEl.dataset.tip);
  tipEl = n;
  if (JSON.stringify(n.tipModel || n.dataset.tip) !== was) {
    const r = n.getBoundingClientRect();
    window.widget.ui('tip', { model: n.tipModel || n.dataset.tip, rect: { x: r.left, y: r.top, w: r.width, h: r.height } });
  }
}
function kept(fn) {
  const places = [...document.querySelectorAll('.tab')].map((tab) => [tab, placeOf(tab)]);
  fn();
  for (const [tab, p] of places) putBack(tab, p);
  setTimeout(keepTip, 0);           // after the titles became data-tip (a MutationObserver, a microtask later)
}
function draw() {
  if (!snap) return;
  kept(drawAll);
}
function drawAll() {
  drawCompact();
  if (!editing) drawAsks();
  drawItems();
  drawChars();
  drawGrid();
  drawMats();
  drawStore();
  drawSkills();
  drawRuns();
}

function setExpanded(on) {
  document.body.classList.toggle('expanded', on);
  window.widget.ui('expanded', on);
  modeDots();
  if (on) window.widget.cmd({ cmd: 'stock' });     // opened to look: the stock now (feed.py, 2026-11-29)
}
window.__setExpanded = setExpanded;   // used by the screenshot check

// README screenshots (main.js demoShots): numbered marks ①② beside parts of the overlay.
// list: [[selector, number, 'top' | undefined]] - top: above the element, else in the left gutter
window.__marks = (list) => {
  document.querySelectorAll('.mark').forEach((m) => m.remove());
  for (const [sel, n, side] of list) {
    const e = document.querySelector(sel);
    if (!e) continue;
    const r = e.getBoundingClientRect();
    const m = el('span', 'mark', String(n));
    m.style.left = `${side === 'top' ? r.left + r.width / 2 - 8 : 3}px`;
    m.style.top = `${side === 'top' ? r.top - 17 : r.top + Math.min(r.height, 20) / 2 - 8}px`;
    document.body.appendChild(m);
  }
};

window.widget.onFeed((d) => {
  if (d.type === 'snapshot') {
    snap = d;
    PER = (d.catalog && d.catalog.per_week) || 3;
    // the running order: the snapshot's, unless an event said more since (it comes between snapshots)
    if (d.order) running = d.order;
    else if (running && running.phase !== 'start') running = null;
    draw();
  } else if (d.type === 'order') {
    running = d.phase === 'done' ? null : d;
    if (snap) kept(drawItems);
  } else if (d.type === 'auto-report') {
    autos.push({ id: d.id, item: d.item, rise: d.rise, kind: d.kind, t: Date.now() });
    recentClick.set(d.item, Date.now());     // (no "보고?" for it as well)
    asks.delete(d.item);
    drawAsks();
  } else if (d.type === 'auto-ask') {
    autoAsks.push({ skill: d.skill, items: d.items || [], sets: d.sets || null, rise: d.rise, t: Date.now() });
    drawAsks();
  } else if (d.type === 'maybe_report') {
    const t = recentClick.get(d.item);
    if (!t || Date.now() - t > 180000) { asks.add(d.item); drawAsks(); }
  } else if (d.type === 'icons') {
    if (d.base && d.base !== iconBase) { iconBase = d.base; found.clear(); if (snap) draw(); }
  } else if (d.type === 'window') {
    document.body.classList.toggle('expanded', !!d.expanded);
    modeDots();
    document.body.classList.toggle('left', d.align !== 'right');
    document.body.classList.toggle('wbar-left', d.wside === 'left');
    document.body.classList.toggle('wbar-right', d.wside !== 'left');
    document.body.classList.toggle('up', d.valign === 'bottom');      // content at the area's bottom
    document.body.classList.toggle('wboth', !!d.wboth);              // the anchored side's width bar too
    placeBubble();                       // the ☰ may have moved to the other end
    if (d.width) setWidthTip(d.width, d.defWidth);
    // 글자 % (1.6.0): the reading text only (style.css --text); lines grow, the list fits again
    if (d.text) {
      document.documentElement.style.setProperty('--text', String(d.text / 100));
      if (snap && snap.store) kept(() => { drawStore(); drawMats(); });   // short numbers go by width and 글자 %
      if (!editing) drawAsks();
      fitTab(); placeBubble();
    }
  } else if (d.type === 'width') {
    // the side bar is being dragged: a live label; gone when let go
    const lab = $('wlabel');
    lab.textContent = `너비 ${d.width}px`;
    lab.hidden = !d.live;
    setWidthTip(d.width);
  } else if (d.type === 'notify') {
    toast(d.text, d.sec, d.by);
  } else if (d.type === 'mode') {
    document.body.classList.toggle('app', !!d.app);
    $('modepill').title = '게임 창이 없어 일반 창으로 표시합니다\n게임이 켜지면 오버레이로 돌아갑니다';
  } else if (d.type === 'room') {
    room = { h: d.h, game: d.game, max: d.max };
    areaMode = !!d.area;
    document.body.classList.toggle('area', areaMode);
    sizer.title = areaMode ? '끌기: 높이 · 두 번 클릭: 게임 창 끝까지' : '끌기: 최대 높이 · 두 번 클릭: 제한 없음';
    fitTab();
    placeBubble();
  } else if (d.type === 'hover-reset') {
    hovering = false;      // main.js saw the pointer outside and made the window click-through again
  } else if (d.type === 'problems') {
    setProblems(d.list || []);
  } else if (d.type === 'movemode') {
    draggingNow = !!d.on;
    document.body.classList.toggle('moving', draggingNow);
    document.body.classList.toggle('blocked', draggingNow && !!d.blocked);
    if (!draggingNow) {
      blockUntil = Date.now() + 300;     // the release is not a click on what is under it
      hovering = false;                  // main made the window click-through again; the next move re-asks
    }
  } else if (d.type === 'update') {
    // a newer release: a dot on the ☰ and the pill (unless skipped); installing is in the
    // update window it opens (never by itself)
    updVersion = d.version || '';
    setProblems(lastProblemList);
    updPill = !!d.pill;
    updBeta = !!d.beta;
    drawPill();
  } else if (d.type === 'update-toast') {
    // a short message in the bubble's place (toasts off): update check, 지금 새로고침
    updToast = { text: d.text, level: d.level || 'info' };
    drawPill();
    clearTimeout(updToastT);
    updToastT = setTimeout(() => { updToast = null; drawPill(); }, (d.sec || 3) * 1000);
  } else if (d.type === 'menu') {
    blockUntil = d.open ? Infinity : Date.now() + 300;
    menuOpen = !!d.open;
    drawPill();
  } else if (d.type === 'bars') {
    document.body.classList.toggle('bars', !!d.on);     // the size bars: only while the pointer is near
  }
});

// a tab of the open mode, and the last one of each mode kept (tab.char / tab.account)
const inMode = (b, m) => (b.dataset.modes || '').split(' ').includes(m);
function openTab(name) {
  const b = [...document.querySelectorAll('#ptabs button')].find((x) => x.dataset.tab === name && inMode(x, mode))
    || [...document.querySelectorAll('#ptabs button')].find((x) => inMode(x, mode));
  for (const x of document.querySelectorAll('#ptabs button')) x.classList.toggle('on', x === b);
  for (const tab of document.querySelectorAll('.tab')) tab.classList.toggle('on', tab.id === 'tab-' + b.dataset.tab);
  saveJSON(`tab.${mode}`, b.dataset.tab);
  fitTab();
  // the stock right away when a tab that shows it opens (개발담당 2's quick stock - the feed takes 'stock' then)
  if (b.dataset.tab === 'store' || b.dataset.tab === 'mats') window.widget.cmd({ cmd: 'stock' });
}
for (const b of document.querySelectorAll('#ptabs button')) b.onclick = () => openTab(b.dataset.tab);

// a mode: its tabs (the one it had last), its 재료 (this character's / everyone's)
function setMode(m) {
  mode = m === 'account' ? 'account' : 'char';
  saveJSON('mode', mode);
  document.body.dataset.mode = mode;
  const tabs = document.getElementById('ptabs');   // the label size fits this many on one line (style.css #ptabs)
  tabs.style.setProperty('--tabs', [...tabs.querySelectorAll('button')].filter((b) => inMode(b, mode)).length);
  matsMode = mode === 'char' ? 'cur' : 'all';
  for (const p of document.querySelectorAll('.pill.mode')) p.classList.toggle('on', p.dataset.mode === mode);
  openTab(loadJSON(`tab.${mode}`, mode === 'char' ? 'items' : 'grid'));
  if (snap) { drawMats(); drawCompact(); drawRuns(); }      // (기록: every character's or this one's)
  modeDots();
}
// a red dot of a mode that is not shown (folded, or the other mode open) goes on its button - the 창고 tab's for now
function modeDots() {
  const open = document.body.classList.contains('expanded');
  const dots = { char: !!(snap && snap.store && snap.store.dot), account: false };
  for (const p of document.querySelectorAll('.pill.mode')) p.classList.toggle('dotted', dots[p.dataset.mode] && (!open || mode !== p.dataset.mode));
}
// a mode button: the open mode's folds the list; the other one opens it on that mode
function modeClick(m) {
  if (blocked()) return;
  const open = document.body.classList.contains('expanded');
  if (open && mode === m) { setExpanded(false); return; }
  if (mode !== m) setMode(m);
  if (!open) setExpanded(true);
  modeDots();
}
setMode(mode);
window.__setMode = setMode;          // the README pictures (main.js demoShots)

// an item row's right-click: 게임 내 지시's menu (main.js / order-ui.js - none while it is off)
$('tab-items').addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-item]');
  e.preventDefault();
  if (row && !blocked()) window.widget.ui('row-menu', row.dataset.item);
});

// a material row's right-click (창고 · 계정 재료): 가공 · 제작 1회 / 최대 (order-ui.js matMenu)
for (const id of ['tab-store', 'tab-mats']) {
  $(id).addEventListener('contextmenu', (e) => {
    const row = e.target.closest('[data-mat]');
    e.preventDefault();
    if (row && !blocked()) window.widget.ui('mat-menu', row.dataset.mat);
  });
}

$('toggle').onclick = () => modeClick('account');
$('charpill').onclick = () => modeClick('char');
// the name pill's own act moved to its right-click (its click is the character mode now): name / rename it
$('charpill').addEventListener('contextmenu', (e) => {
  e.preventDefault();
  if (snap && snap.char && !blocked()) startRename(snap.char.key, snap.char.named === false ? '' : snap.char.name);
});
