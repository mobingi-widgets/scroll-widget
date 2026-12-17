// The 정령의 날개 소모 기능 cards (order-ui.js): the consent card (the first time a kind is used) and an order's confirmation card.
// The window is sized to the card's whole height (cardsize.js), told whenever it changes - as beta.js.
// Text from the game (item and material names) only ever goes in as text.
const $ = (id) => document.getElementById(id);
const fmt = (n) => (n == null ? '?' : Number(n).toLocaleString('ko-KR'));
let model = null;

// a line from parts: 'text' or ['b', 'bold text']
function li(parts, cls) {
  const e = document.createElement('li');
  if (cls) e.className = cls;
  for (const p of [].concat(parts)) {
    if (Array.isArray(p)) { const b = document.createElement('b'); b.textContent = p[1]; e.appendChild(b); } else e.append(p);
  }
  return e;
}
function fact(k, v, cls) {
  const a = document.createElement('span');
  a.className = 'k';
  a.textContent = k;
  const b = document.createElement('span');
  b.className = `v${cls ? ` ${cls}` : ''}`;
  for (const p of [].concat(v)) {
    if (p instanceof Node) b.appendChild(p); else b.append(p);
  }
  $('facts').append(a, b);
}
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

// the consent asked the first time each kind of order is used (user 2026-11-29) - one card per kind (order-ui.js KINDS)
const LABEL = { craft: '제작', alter: '가공', gather: '채집' };
const CONSENT_TEXT = {};
CONSENT_TEXT.craft = [
  ['게임의 ', ['b', '공식 AI 커넥터'], '(게임 설정의 MM AI 에이전트)로, 우클릭한 품목·재료의 ', ['b', '제작'], '을 요청합니다.'],
  ['이 동의는 제작에만 해당합니다 — 가공·채집은 처음 쓸 때 따로 묻습니다.'],
  ['제작 호출마다 ', ['b', '정령의 날개 5'], '가 듭니다(메뉴의 날개 −5). 가방이 넘쳐 멈춘 호출에도 듭니다.'],
  ['주문마다 확인 카드가 먼저 뜹니다. ', ['b', '확인'], '을 눌러야 실행합니다.'],
  ['캐릭터가 제작 시설로 걸어갑니다. 집 안이면 집을 나가고, 채집하던 자리는 잃습니다.'],
  ['게임의 ', ['b', 'AI 연속 실행 확인'], ' 창은 직접 눌러야 합니다. 이 프로그램은 대신 누르지 않습니다.'],
  ['게임의 AI 커넥터가 꺼져 있으면(일주일간 쓰지 않으면 게임이 끔) 지시하지 않고 보기만 합니다.'],
  ['동의는 남아 다음부터는 묻지 않습니다. ☰ → 소모 기능 동의의 ', ['b', '철회'], '로 거두면, 다시 쓸 때 다시 묻습니다.'],
];
CONSENT_TEXT.alter = [
  ['게임의 ', ['b', '공식 AI 커넥터'], '(게임 설정의 MM AI 에이전트)로, 우클릭한 재료의 ', ['b', '가공'], '을 가공 시설 대기열에 등록합니다.'],
  ['이 동의는 가공에만 해당합니다 — 제작·채집은 처음 쓸 때 따로 묻습니다.'],
  ['등록 1건마다 ', ['b', '정령의 날개 5'], '가 듭니다(메뉴의 날개 −5 · 최대 가공 N회는 −5×N). 막혀 멈춘 호출에도 들 수 있습니다.'],
  ['시설마다 대기열에서 한 건씩 차례로 돕니다. 다 된 가공은 등록 전에 먼저 수령합니다(무료).'],
  ['주문마다 확인 카드가 먼저 뜹니다. ', ['b', '확인'], '을 눌러야 실행합니다.'],
  ['캐릭터가 가공 시설로 걸어갑니다. 집 안이면 집을 나가고, 채집하던 자리는 잃습니다.'],
  ['게임의 ', ['b', 'AI 연속 실행 확인'], ' 창은 직접 눌러야 합니다. 이 프로그램은 대신 누르지 않습니다.'],
  ['동의는 남아 다음부터는 묻지 않습니다. ☰ → 소모 기능 동의의 ', ['b', '가공 철회'], '로 거두면, 다시 쓸 때 다시 묻습니다.'],
];
CONSENT_TEXT.gather = [      // 채집 100 from a material row (gather.py, user 2026-11-29)
  ['게임의 ', ['b', '공식 AI 커넥터'], '(게임 설정의 MM AI 에이전트)로, 우클릭한 재료의 ', ['b', '채집'], '을 요청합니다 — 한 번에 최대 100개.'],
  ['이 동의는 채집에만 해당합니다 — 제작·가공은 처음 쓸 때 따로 묻습니다.'],
  ['호출마다 ', ['b', '정령의 날개 5'], '가 듭니다(메뉴의 날개 −5). 막혀 멈춘 호출에도 들 수 있습니다.'],
  ['캐릭터가 ', ['b', '가장 가까운 채집처'], '로 걸어갑니다. 집 안이면 집을 나가고, 서 있던 자리는 잃습니다.'],
  ['엉뚱한 채집처(그 재료와 같이 나오면 안 되는 아이템이 들어옴)이거나 가방이 88%를 넘으면 바로 멈춥니다.'],
  ['낚시 전용 재료는 지시하지 않습니다 — 자동 낚시는 스스로 멈추지 않습니다.'],
  ['주문마다 확인 카드가 먼저 뜹니다. ', ['b', '확인'], '을 눌러야 실행합니다.'],
  ['게임의 ', ['b', 'AI 연속 실행 확인'], ' 창은 직접 눌러야 합니다. 이 프로그램은 대신 누르지 않습니다.'],
  ['동의는 남아 다음부터는 묻지 않습니다. ☰ → 소모 기능 동의의 ', ['b', '채집 철회'], '로 거두면, 다시 쓸 때 다시 묻습니다.'],
];

function draw() {
  const m = model;
  if (!m) return;
  const warn = $('warn');
  warn.replaceChildren();
  $('facts').replaceChildren();
  $('facts').hidden = true;
  const yes = $('yes');
  const no = $('no');
  yes.hidden = false;
  yes.disabled = false;
  no.textContent = '취소';
  $('title').className = '';
  if (m.kind === 'consent') {
    const k = CONSENT_TEXT[m.order] ? m.order : 'craft';
    $('title').textContent = `정령의 날개 소모 기능 동의 — ${LABEL[k]}`;
    for (const parts of CONSENT_TEXT[k]) warn.appendChild(li(parts));
    yes.textContent = '동의하고 계속';
    return;
  }
  const p = m.plan;
  const alter = !!(m.req && m.req.what === 'alter');
  const gathering = !!(m.req && m.req.what === 'gather');
  const word = alter ? '가공' : gathering ? '채집' : '제작';
  $('title').textContent = `${word} — ${m.item}`;
  if (m.loading || !p) {
    warn.appendChild(li(alter ? '재료·대기열·가방·정령의 날개를 확인하는 중…' : gathering ? '채집 목록·도구·가방·정령의 날개를 확인하는 중…' : '재료·가방·정령의 날개를 확인하는 중…'));
    yes.textContent = word;
    yes.disabled = true;
    return;
  }
  if (!p.ok) {
    $('title').className = 'bad';
    $('title').textContent = `${word} 안 함 — ${m.item}`;
    warn.appendChild(li(p.why || `${word}할 수 없습니다`));
    yes.hidden = true;
    no.textContent = '닫기';
    if (p.uses) (alter ? drawAlterFacts : drawFacts)(p);
    if (gathering) drawGatherFacts(p);
    return;
  }
  if (gathering) {
    drawGatherFacts(p);
    warn.appendChild(li('캐릭터가 가장 가까운 채집처로 걸어갑니다. 집 안이면 집을 나가고, 서 있던 자리는 잃습니다.'));
    if (p.forbid && p.forbid.length) warn.appendChild(li(['엉뚱한 채집처면 멈춤: ', ['b', p.forbid.join(' · ')], '이(가) 들어오면 바로 멈춥니다.']));
    warn.appendChild(li(`가방이 ${p.bag && p.bag.limit ? p.bag.limit : 88}%를 넘으면 멈춥니다. 같이 나오는 부산물도 가방에 들어옵니다.`));
    yes.textContent = '채집 100';
    return;
  }
  if (alter) {
    drawAlterFacts(p);
    for (const w of p.warn || []) warn.appendChild(li(w, 'caution'));
    if (p.done) warn.appendChild(li(`${p.facility}에 다 된 가공 ${p.done}건을 먼저 수령합니다 (무료).`));
    warn.appendChild(li('캐릭터가 가공 시설로 이동합니다. 집 안이면 집을 나가고, 채집하던 자리는 잃습니다.'));
    warn.appendChild(li('등록 1건마다 날개 5 — 가공은 대기열에서 한 건씩 차례로 끝납니다.'));
    if (p.want === 'max' && p.n > 1) warn.appendChild(li('대기열이 차면 등록한 만큼만 하고 멈춥니다.'));
    yes.textContent = `가공 ${p.n}회 등록`;
    return;
  }
  if (p.mat) {        // a shared product from a material row: not bound to the quests
    drawFacts(p);
    warn.appendChild(li('캐릭터가 제작 시설로 이동합니다. 집 안이면 집을 나가고, 채집하던 자리는 잃습니다.'));
    if (p.calls_known === false) warn.appendChild(li('시설이 한 번에 다 받지 못하면 나눠 호출합니다 — 호출마다 날개 5.'));
    yes.textContent = `제작 ${p.crafts}회`;
    return;
  }
  drawFacts(p);
  if (p.crafts < p.need_crafts) warn.appendChild(li(['재료로 ', ['b', `${p.crafts}/${p.need_crafts}회`], '만 가능 — 퀘스트 개수를 다 채우지 못합니다.'], 'caution'));
  for (const w of p.warn || []) warn.appendChild(li(['공용 재료: ', w], 'caution'));
  warn.appendChild(li('캐릭터가 제작 시설로 이동합니다. 집 안이면 집을 나가고, 채집하던 자리는 잃습니다.'));
  if (p.calls_known === false) warn.appendChild(li('시설이 한 번에 다 받지 못하면 나눠 호출합니다 — 호출마다 날개 5.'));
  else if (p.calls > 1) warn.appendChild(li(`이 시설은 한 번에 ${p.limit}회까지 받아 ${p.calls}번 호출합니다 — 호출마다 날개 5.`));
  yes.textContent = `제작 ${p.crafts}회`;
}

const hms = (s) => (s >= 3600 ? `${Math.floor(s / 3600)}시간 ${Math.round((s % 3600) / 60)}분` : `${Math.max(1, Math.round(s / 60))}분`);
function drawAlterFacts(p) {
  $('facts').hidden = false;
  fact('가공', [el('b', '', `${fmt(p.n)}회`), ` → ${fmt(p.made_min)}개 이상`, ` (1회 ${p.per_work}개)`]);
  const room = `${p.queued || 0}건 대기 중${p.done ? ` · 다 된 ${p.done}건 먼저 수령` : ''}`;
  fact('대기열', `${p.facility || '?'} · ${room}${p.seconds ? ` · 이 가공 ${p.n}건 약 ${hms(p.seconds * p.n)}(차례로)` : ''}`);
  if (p.uses && p.uses.length) {
    const mats = el('span', 'mats');
    for (const u of p.uses) mats.appendChild(el('span', u.use > u.held ? 'short' : '', `${u.name} ${fmt(u.use)} / 보유 ${fmt(u.held)}`));
    fact('재료', mats);
  }
  fact('정령의 날개', `예상 ${fmt(p.wings_est)}${p.wings != null ? ` · 잔액 ${fmt(p.wings)}` : ''}`, p.wings != null && p.wings < p.wings_est ? 'bad' : '');
  if (p.bag && p.bag.max) fact('가방', `${fmt(p.bag.cur)} / ${fmt(p.bag.max)} (${p.bag.pct}%)`, p.bag.cur >= p.bag.max ? 'bad' : p.bag.pct >= 90 ? 'short' : '');
}

function drawGatherFacts(p) {
  $('facts').hidden = false;
  fact('채집', [el('b', '', '최대 100개'), ' — 한 번 호출 · 가장 가까운 채집처']);
  fact('정령의 날개', `예상 ${fmt(p.wings_est)}${p.wings != null ? ` · 잔액 ${fmt(p.wings)}` : ''}`, p.wings != null && p.wings < p.wings_est ? 'bad' : '');
  if (p.bag && p.bag.max) fact('가방', `${fmt(p.bag.cur)} / ${fmt(p.bag.max)} (${p.bag.pct}%)`, p.bag.pct >= (p.bag.limit || 88) ? 'bad' : p.bag.pct >= 75 ? 'short' : '');
}

function drawFacts(p) {
  $('facts').hidden = false;
  const made = `${fmt(p.made_min)}개${p.visible ? '' : ' 이상'}`;
  fact('제작', [el('b', '', `${fmt(p.crafts)}회`), ` → ${made}`, p.per > 1 ? ` (1회 ${p.per}개)` : '']);
  const src = { tracker: '퀘스트', stock: '보유', crafted: '이번 주 제작' }[p.have_from] || '보유';
  if (p.mat) fact('보유', `${fmt(p.have)}개 — 재료 목록에서 (퀘스트와 무관하게 재료로 되는 만큼)`);
  else fact('퀘스트', `${src} ${fmt(p.have)} · 필요 ${fmt(p.left * p.goal)}${p.shared ? ` (공용 · ${p.chars}명 몫)` : ''}`);
  const mats = el('span', 'mats');
  for (const u of p.uses || []) mats.appendChild(el('span', u.use > u.held ? 'short' : '', `${u.name} ${fmt(u.use)} / 보유 ${fmt(u.held)}`));
  fact('재료', mats);
  fact('정령의 날개', `예상 ${fmt(p.wings_est)}${p.calls_known === false ? '~' : ''}${p.calls > 1 ? ` (${p.calls}번 호출)` : ''}${p.wings != null ? ` · 잔액 ${fmt(p.wings)}` : ''}`,
    p.wings != null && p.wings < p.wings_est ? 'bad' : '');
  if (p.bag && p.bag.max) fact('가방', `${fmt(p.bag.cur)} / ${fmt(p.bag.max)} (${p.bag.pct}%)`, p.bag.cur >= p.bag.max ? 'bad' : p.bag.pct >= 90 ? 'short' : '');
}

window.order.onModel((m) => { model = m; draw(); report(); });
$('no').addEventListener('click', () => window.order.act('answer', false));
$('yes').addEventListener('click', () => { if (!$('yes').disabled) window.order.act('answer', true); });

let told = 0;
function report() {
  const h = Math.ceil(window.cardHeight($('card')));
  if (h === told) return;
  told = h;
  window.order.act('height', h);
}
new ResizeObserver(report).observe($('card'));
window.addEventListener('resize', report);
if (document.fonts) {
  document.fonts.ready.then(report);
  document.fonts.addEventListener('loadingdone', report);
}
report();
// a button held on the card: the window keeps the mouse until it is let go (cardwin.js)
$('card').addEventListener('pointerdown', () => window.order.act('hold', true));
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => window.order.act('hold', false));
window.addEventListener('blur', () => window.order.act('hold', false));
