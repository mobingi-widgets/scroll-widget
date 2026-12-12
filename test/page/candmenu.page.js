// A new fingerprint with more than 3 look-alikes (user 2026-12-13 - 캐릭6's bag, the right one 4th and cut), offscreen,
// made-up characters - no game, no feed, no window or click catcher on the screen:
// - the ask row: "새 궁수 1,030?", the first 3 as =이름 buttons, then "+2" (its tooltip 다른 후보 2명), then 새
// - +2 -> ui 'cand-menu' with the row's key and the other two
// - main.js candMenu: through popupMenu - the ☰'s one ctxmenu (restack and raise know it, no new instance) - its
//   items "=이름", each tooltip as the buttons'; a pick -> the feed's merge src -> that one (a pick closes the menu)
// - pictures: the ask row, the menu (ctxmenu.shot - drawn offscreen)
'use strict';
const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('fs');
const path = require('path');

const { SRC, SHARED, ROOT, out: OUTDIR } = require('../lib/env');
const { load } = require('../lib/extract');
const t = require('../lib/check')();
const out = OUTDIR('candmenu');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const CANDS = [
  { key: '830|궁수', name: '캐릭6' },
  { key: '1030|석궁사수', name: '캐릭3' },
  { key: '1030|듀얼블레이드', name: '캐릭2' },
  { key: '1030|장궁병', name: '캐릭1' },
  { key: '1030|궁수|2', name: '캐릭5' },
];

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const keep = [];
  try {
    const ui = [];
    const cmds = [];
    ipcMain.on('ui', (_e, action, arg) => ui.push([action, arg]));
    ipcMain.on('cmd', (_e, obj) => cmds.push(obj));
    const ov = new BrowserWindow({ width: 360, height: 700, show: false, frame: false, transparent: true,
      webPreferences: { offscreen: true, preload: path.join(SRC, 'preload.js'), contextIsolation: true, sandbox: true } });
    keep.push(ov);
    await ov.loadFile(path.join(SRC, 'index.html'));
    const js = (c) => ov.webContents.executeJavaScript(c);
    const demo = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'demo-snapshot.json'), 'utf8'));
    const me = { ...demo.chars[0], key: '1030|궁수', name: '궁수 (가방 1,030)', job: '궁수', weight: 1030, provisional: true, named: false, candidates: CANDS };
    ov.webContents.send('feed', { ...demo, char: me, chars: [me, ...demo.chars.slice(1)] });
    await wait(500);

    const row = await js(`(() => { const a = document.querySelector('.ask'); if (!a) return null;
      return { chip: a.querySelector('.chip') ? a.querySelector('.chip').textContent : null,
        btns: [...a.querySelectorAll('button')].map((b) => [b.textContent, b.title || b.dataset.tip || '']) }; })()`);
    t.check('the ask row: the first 3 as =이름, then +2, then 새',
      !!row && JSON.stringify(row.btns.map((b) => b[0])) === JSON.stringify(['=캐릭6', '=캐릭3', '=캐릭2', '+2', '새']), JSON.stringify(row));
    t.check('...+2\'s tooltip: 다른 후보 2명', !!row && row.btns[3] && row.btns[3][1] === '다른 후보 2명', JSON.stringify(row && row.btns[3]));
    fs.writeFileSync(path.join(out, 'ask-row.png'), (await ov.webContents.capturePage()).toPNG());

    // 3 or fewer: no +n
    const three = { ...me, candidates: CANDS.slice(0, 3) };
    ov.webContents.send('feed', { ...demo, char: three, chars: [three, ...demo.chars.slice(1)] });
    await wait(400);
    const row3 = await js("[...document.querySelectorAll('.ask button')].map((b) => b.textContent)");
    t.check('3 candidates: no +n (the row as before)', JSON.stringify(row3) === JSON.stringify(['=캐릭6', '=캐릭3', '=캐릭2', '새']), JSON.stringify(row3));
    ov.webContents.send('feed', { ...demo, char: me, chars: [me, ...demo.chars.slice(1)] });
    await wait(400);

    // +2 -> ui cand-menu (blocked() lets a click through 300 ms after a menu - none here)
    ui.length = 0;
    await js("[...document.querySelectorAll('.ask button')].find((b) => b.textContent === '+2').click()");
    await wait(200);
    const asked = ui.find((u) => u[0] === 'cand-menu');
    t.check('+2 -> ui cand-menu: the row\'s key and the other two',
      !!asked && asked[1].src === '1030|궁수' && JSON.stringify(asked[1].rest.map((c) => c.key)) === JSON.stringify(['1030|장궁병', '1030|궁수|2']), JSON.stringify(ui));

    // main.js: candMenu through popupMenu (the one ctx), items, the pick -> merge
    const opened = [];
    const fed = [];
    const stand = { popupMenu: (build, act) => opened.push({ build, act }), toFeed: (o) => fed.push(o) };
    const { api } = load(path.join(SRC, 'main.js'), ['candMenuItems', 'candMenu'], stand);
    api.candMenu(asked && asked[1]);
    t.check('main.js: the menu through popupMenu (the ☰\'s ctxmenu - no new instance for restack to miss)', opened.length === 1);
    const items = opened[0] ? opened[0].build() : [];
    t.check('...its items "=이름", each tooltip as the buttons\' (…와 같은 캐릭터 (기록 합치기))',
      JSON.stringify(items.map((i) => i.label)) === JSON.stringify(['=캐릭1', '=캐릭5'])
      && items[0].tip === '캐릭1와 같은 캐릭터 (기록 합치기)' && items.every((i) => i.type === 'item' && !i.disabled), JSON.stringify(items));
    const keepOpen = opened[0] && opened[0].act(items[1].id);
    t.check('...a pick -> the feed\'s merge (src = the new one, dst = the picked), the menu closes',
      fed.length === 1 && fed[0].cmd === 'merge' && fed[0].src === '1030|궁수' && fed[0].dst === '1030|궁수|2' && !keepOpen, JSON.stringify([fed, keepOpen]));
    api.candMenu({ src: '1030|궁수', rest: [] });
    api.candMenu({ rest: [{ key: 'x', name: 'x' }] });
    t.check('...nothing past 3, or no key: no menu', opened.length === 1);
    t.check('main.js: cand-menu handled only while no menu is up (the ui handler checks ctx.isOpen)',
      /action === 'cand-menu'[\s\S]{0,300}ctx && ctx\.isOpen\(\)[\s\S]{0,40}candMenu\(arg\)/.test(fs.readFileSync(path.join(SRC, 'main.js'), 'utf8')));

    const ctx = require(path.join(SHARED, 'ctxmenu.js'));
    fs.writeFileSync(path.join(out, 'cand-menu.png'), await ctx.shot({ items, zoom: 1 }));
  } catch (e) {
    t.check('ran without throwing', false, e.stack);
  }
  keep.forEach((w) => w.destroy());
  app.exit(t.done() ? 0 : 1);
});
