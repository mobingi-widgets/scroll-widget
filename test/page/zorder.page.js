// shared/zorder.js on real windows (offscreen, never shown - test/lib/page-app), the tracker a stand-in that answers
// the order the test says (the real one: gamewin.ps1 "zorder", checked by hand - an offscreen window is not stacked):
// - the program's raise is recorded, not done: its order (each window where its last moveTop puts it) is what is
//   asked about, nothing moved while asking
// - the order right: no moveTop, no setAlwaysOnTop at all (the flicker, user 2026-12-01)
// - one out of place: only that one moved, once; one that lost always-on-top: set again and moved, once each
// - no tracker: the raise as it is (the old way); no answer within ASK_MS: the same
// - a raise asked for while one waits: run once on the answer
'use strict';

const { app, BrowserWindow } = require('electron');
const t = require('../lib/check')();
const Z = require('../../src/shared/zorder');

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

app.whenReady().then(async () => {
  try {
    const mk = (title) => { const w = new BrowserWindow({ width: 100, height: 60, title, show: true }); w.setTitle(title); return w; };
    const a = mk('overlay');
    const b = mk('toast');
    const c = mk('dialog');
    const calls = [];
    for (const w of [a, b, c]) {
      w.moveTop = () => calls.push(`move:${w.getTitle()}`);
      w.setAlwaysOnTop = (on) => calls.push(`pin:${w.getTitle()}:${on}`);
    }
    const H = (w) => Z.hwndOf(w);
    const raise = () => { for (const w of [a, b, c]) { w.setAlwaysOnTop(true, 'screen-saver'); w.moveTop(); } };
    let asked = [];
    let sent = true;
    const z = Z.create({ ask: (id, hwnds) => { asked.push({ id, hwnds }); return sent; } });
    const answer = (order, topmost) => z.reply({ type: 'zorder', id: asked[asked.length - 1].id, order, topmost });
    const top = [H(a), H(b), H(c)];

    z.arrange(raise);
    t.check('the raise recorded, not done: the windows asked about bottom first, nothing moved yet',
      asked.length === 1 && JSON.stringify(asked[0].hwnds) === JSON.stringify([H(a), H(b), H(c)]) && calls.length === 0, JSON.stringify([asked, calls]));
    t.check('...each window\'s own methods back after the recording', (a.moveTop(), calls.pop() === 'move:overlay'));
    answer([H(c), H(b), H(a), 'game'], top);
    t.check('right already (dialog > toast > overlay > game, all always-on-top): no moveTop, no setAlwaysOnTop', calls.length === 0, JSON.stringify(calls));

    z.arrange(raise);
    answer([H(b), H(c), H(a), 'game'], top);
    t.check('the toast over the dialog: only the dialog moved, once', JSON.stringify(calls) === '["move:dialog"]', JSON.stringify(calls));
    calls.length = 0;

    z.arrange(raise);
    answer([H(c), H(b), 'game', H(a)], [H(b), H(c)]);
    t.check('the overlay lost always-on-top (under the game): it pinned and moved, then the two above it moved',
      JSON.stringify(calls) === '["pin:overlay:true","move:overlay","move:toast","move:dialog"]', JSON.stringify(calls));
    calls.length = 0;

    // a raise while one waits: once, on the answer
    z.arrange(raise);
    z.arrange(raise);
    z.arrange(raise);
    t.check('two more raises while one waits: still one question', asked.length === 5 - 1 && z.busy(), String(asked.length));
    answer([H(c), H(b), H(a)], top);
    t.check('...on the answer: one more question (the waiting raise, once)', asked.length === 5 && z.busy());
    answer([H(c), H(b), H(a)], top);
    t.check('...answered right: nothing moved', calls.length === 0 && !z.busy());

    // no tracker
    sent = false;
    z.arrange(raise);
    t.check('no tracker: the raise as it is (pinned and moved, every one)', calls.filter((x) => x.startsWith('move:')).length === 3 && calls.filter((x) => x.startsWith('pin:')).length === 3, JSON.stringify(calls));
    calls.length = 0;
    sent = true;
    z.arrange(raise);
    await wait(Z.ASK_MS + 200);
    t.check('no answer within ASK_MS: the same', calls.filter((x) => x.startsWith('move:')).length === 3 && !z.busy(), JSON.stringify(calls));
    calls.length = 0;
    // a late answer to that question: ignored
    answer([H(a), H(b), H(c)], top);
    t.check('...its late answer: ignored', calls.length === 0);
    // a hidden window is not ordered
    c.hide();
    z.arrange(raise);
    t.check('a hidden window: not asked about', JSON.stringify(asked[asked.length - 1].hwnds) === JSON.stringify([H(a), H(b)]));
    answer([H(b), H(a)], top);
    const S = z.stats();
    t.check('stats: asked, answered, fallback, moved, pinned, skipped', S.asked >= 7 && S.fallback === 2 && S.pinned === 1 && S.skipped >= 3, JSON.stringify(S));
  } catch (e) {
    t.fail('exception', e);
  }
  process.exitCode = t.done() ? 0 : 1;
  app.exit(process.exitCode);
});
