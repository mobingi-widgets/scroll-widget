// agent-ui.js - the ☰ "AI 에이전트 연결" card (user 2026-11-29, after the game's own AI 제어 screen: a few lines and a
// prompt to copy - no on/off switch). What an agent can do through the agent window (src/widget.py: read the week,
// fix counts the overlay missed, show a notice - data only, no game calls, no 정령의 날개), and the text to paste
// into an agent - made with THIS copy's own path, since every install sits somewhere else (the game's connector is
// in one fixed place). The card shows the whole text before it is copied: the path may hold the Windows user name.
// Off/on was left out on purpose: widget.py never calls the game, and what cannot be undone or changes a lot asks
// for --yes. If agents can ever make the game act through it, an on/off switch is to be looked at again.
//
// The card is the 베타 받기 card's frame (update-ui.js): over the game window a third down, clear of the overlays,
// kept above them (keepTop, from main.js raise), its shadow passing the mouse (cardwin.js), sized to its whole
// height (cardsize.js), at the overlay's text zoom. The copy is done here (Electron's clipboard), not in the page.
'use strict';
const path = require('path');
const { BrowserWindow, ipcMain, screen, clipboard } = require('electron');
const cardwin = require('./shared/cardwin');
const { clearOf } = require('./shared/dock');

const W = 420;

// the text to paste: this copy's widget.py, run with the Python this overlay runs its own feed with
function promptFor(root, python) {
  const py = python || 'python';
  const exe = /\s/.test(py) ? `"${py}"` : py;
  return `주간 납품 위젯 에이전트 창구에 연결해서 이걸로 뭘 할 수 있는지 알려줘. 먼저 실행: ${exe} "${path.join(root, 'src', 'widget.py')}" capabilities`;
}

// o: { root (the program folder), python?, title, zoom() (the overlay's text zoom), near() -> the game window (DIP) | null,
//      avoid() -> DIP rects (the overlays), clipboard? (tests: a stand-in - never the user's own) }
function create(o) {
  const text = promptFor(o.root, o.python);
  const clip = o.clipboard || clipboard;
  let win = null;
  let h = 300;
  let through = null;
  const zoom = () => { const z = o.zoom ? Number(o.zoom()) : 1; return z > 0.3 && z < 4 ? z : 1; };
  const alive = () => !!win && !win.isDestroyed();
  const send = (extra) => { if (alive()) win.webContents.send('agent', { prompt: text, ...extra }); };

  function place() {
    if (!alive()) return;
    const z = zoom();
    if (Math.abs(win.webContents.getZoomFactor() - z) > 0.001) win.webContents.setZoomFactor(z);
    const g = (o.near && o.near()) || screen.getPrimaryDisplay().workArea;
    const a = screen.getDisplayMatching(g).workArea;
    const w = Math.min(Math.round(W * z), a.width - 20);
    const ht = Math.min(Math.round(h * z), a.height - 20);
    const want = { x: Math.round(Math.max(a.x + 10, Math.min(g.x + (g.width - w) / 2, a.x + a.width - w - 10))),
      y: Math.round(Math.max(a.y + 10, Math.min(g.y + Math.max(10, (g.height - ht) / 3), a.y + a.height - ht - 10))), width: w, height: ht };
    win.setBounds(cardwin.toWindow(clearOf(want, o.avoid ? o.avoid() : [], a), z));
  }
  function open() {
    if (alive()) { win.moveTop(); return; }
    const first = cardwin.toWindow({ x: 0, y: 0, width: W, height: h }, 1);
    win = new BrowserWindow({
      width: first.width, height: first.height, show: false, frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false,
      resizable: false, minimizable: false, maximizable: false, skipTaskbar: true, alwaysOnTop: true, title: `${o.title || '주간 납품 위젯'} AI 에이전트 연결`,
      webPreferences: { preload: path.join(__dirname, 'agent-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    through = cardwin.clickThrough(win, { zoom });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.loadFile(path.join(__dirname, 'agent.html'));
    win.webContents.on('did-finish-load', () => { send(); place(); win.showInactive(); });   // never takes the keyboard by itself
    win.on('closed', () => { win = null; through = null; });
  }
  // the overlay raises itself every 2 s (main.js raise); this, right after, keeps the card above it -> whether it is up
  function keepTop() {
    if (!alive() || !win.isVisible()) return false;
    win.setAlwaysOnTop(true, 'screen-saver');
    win.moveTop();
    return true;
  }
  ipcMain.on('agent-ui', (e, action, arg) => {
    if (!alive() || e.sender !== win.webContents) return;
    if (action === 'height') { h = Math.max(100, Math.ceil(Number(arg) || 0)); place(); return; }
    if (action === 'hold') { if (through) through.hold(arg); return; }
    if (action === 'copy') { clip.writeText(text); send({ copied: true }); return; }
    if (action === 'close') win.close();
  });
  return { open, keepTop, window: () => win, prompt: () => text };
}

module.exports = { create, promptFor, W };
