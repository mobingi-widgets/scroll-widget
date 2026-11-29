// The README demo's offscreen mode (src/shared/offscreen.js, user 2026-11-29): after install(), a window made through
// require('electron') - as main.js and the shared modules make theirs - renders offscreen at the screen's pixel density,
// is never shown natively, answers isVisible() from what was asked (show / showInactive / hide, with their events), can
// be captured once "shown" (what demoShots does), and the tray is a stand-in. The suite's own guard (page-app) fails it
// if any window reaches the screen. Also: main.js installs it first, for a demo only. Same file in both overlays.
const fs = require('fs');
const path = require('path');
const { PKG, SRC, SHARED } = require('../lib/env');
const t = require('../lib/check')();

const { app, screen } = require('electron');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  try {
    require(path.join(SHARED, 'offscreen.js')).install();
    const { BrowserWindow, Tray } = require('electron');
    const w = new BrowserWindow({ width: 200, height: 120, show: true, frame: false, transparent: true, backgroundColor: '#00000000' });
    t.check('a window made with show: true - offscreen, "shown", not on the screen', w.webContents.isOffscreen() && w.isVisible());
    const seen = [];
    w.on('show', () => seen.push('show'));
    w.on('hide', () => seen.push('hide'));
    w.hide();
    t.check('hide(): not visible, a hide event', !w.isVisible() && seen.join() === 'hide');
    w.showInactive();
    t.check('showInactive(): visible again, a show event', w.isVisible() && seen.join() === 'hide,show');
    w.focus();
    w.moveTop();
    t.check('focus / moveTop: nothing (no error)', true);
    await w.loadURL('data:text/html,<body style="margin:0;background:%23e33"><div style="width:100px;height:50px;background:%2333e"></div></body>');
    await wait(300);
    const img = await w.webContents.capturePage();
    const s = img.getSize();
    const scale = screen.getPrimaryDisplay().scaleFactor;
    t.check(`captured at the screen's pixel density (x${scale})`, Math.abs(s.width - 200 * scale) <= 3 && Math.abs(s.height - 120 * scale) <= 3, JSON.stringify(s));
    const hidden = new BrowserWindow({ width: 100, height: 100, show: false });
    t.check('a window made with show: false: offscreen, not visible', hidden.webContents.isOffscreen() && !hidden.isVisible());
    const tray = new Tray('x.png');
    tray.setToolTip('x');
    tray.setImage('y');
    tray.on('click', () => {});
    t.check('the tray: a stand-in (no icon in the notification area)', !tray.isDestroyed() && (tray.destroy(), tray.isDestroyed()));
    const all = BrowserWindow.getAllWindows();
    t.check('getAllWindows still lists them (the class keeps its name)', all.includes(w) && all.includes(hidden));
    w.destroy();
    hidden.destroy();
    // main.js: installed first thing, for a demo only
    const src = fs.readFileSync(path.join(SRC, 'main.js'), 'utf8');
    const env = PKG.name === 'mangho-scanner' ? 'MANGHO_DEMO' : 'MOBINGI_WIDGET_DEMO';
    const at = src.indexOf(`if (process.env.${env}) require('./shared/offscreen').install();`);
    t.check(`main.js installs it for ${env}, before it takes anything from electron`, at > 0 && at < src.indexOf("= require('electron')"));
  } catch (e) {
    t.fail('exception', e);
  }
  app.exit(t.done() ? 0 : 1);
});
