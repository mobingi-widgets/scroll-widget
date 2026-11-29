// The "AI 에이전트 연결" card (agent-ui.js): a few lines, the text to paste - shown whole - and 복사하기 (the copy is
// made in the main process; it answers copied, and the button says 복사됨 a moment). 닫기 or Esc closes it.
// The window is sized to the card's whole height (cardsize.js), told whenever it changes, as beta.js does.
const $ = (id) => document.getElementById(id);
let flash = null;
window.agent.onModel((m) => {
  if (typeof m.prompt === 'string') $('prompt').textContent = m.prompt;
  if (m.copied) {
    const b = $('copy');
    b.textContent = '복사됨';
    b.classList.add('done');
    clearTimeout(flash);
    flash = setTimeout(() => { b.textContent = '복사하기'; b.classList.remove('done'); }, 1500);
  }
});
$('copy').addEventListener('click', () => window.agent.act('copy'));
$('close').addEventListener('click', () => window.agent.act('close'));
window.addEventListener('keydown', (e) => { if (e.key === 'Escape') window.agent.act('close'); });
let told = 0;
function report() {
  const h = Math.ceil(window.cardHeight($('card')));
  if (h === told) return;
  told = h;
  window.agent.act('height', h);
}
new ResizeObserver(report).observe($('card'));
window.addEventListener('resize', report);
if (document.fonts) {
  document.fonts.ready.then(report);
  document.fonts.addEventListener('loadingdone', report);
}
report();
// a button held on the card: the window keeps the mouse until it is let go (cardwin.js)
$('card').addEventListener('pointerdown', () => window.agent.act('hold', true));
for (const ev of ['pointerup', 'pointercancel']) window.addEventListener(ev, () => window.agent.act('hold', false));
window.addEventListener('blur', () => window.agent.act('hold', false));
