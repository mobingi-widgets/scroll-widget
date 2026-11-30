// Where the dialogs open (shared/place.js, user 2026-12-01 - one rule for every program): P1 the game window there (not
// minimized) -> its exact middle; P2 no game / minimized / a broken rect -> the middle of the primary monitor's work area
// (never the game's last place); P3 opened from a dialog -> that dialog's middle. Only kept inside the anchor's monitor's
// work area, the size limited by it - never moved aside for the overlays. A stand-in Electron with two monitors (the
// second to the right, larger, its work area under a taskbar): no window anywhere. Same file in every program.
'use strict';
const Module = require('module');
const path = require('path');
const t = require('../lib/check')();

const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 };
const SECOND = { x: 1920, y: 0, width: 2560, height: 1400 };
const scr = {
  getPrimaryDisplay: () => ({ workArea: PRIMARY }),
  getDisplayMatching: (r) => ({ workArea: r.x + r.width / 2 >= SECOND.x ? SECOND : PRIMARY }),
};
const boxes = [];
const fake = {
  screen: scr,
  BrowserWindow: class { constructor(o) { this.o = o; this.dead = false; boxes.push(this); } setOpacity() {} showInactive() {} isDestroyed() { return this.dead; } destroy() { this.dead = true; } },
  dialog: { showErrorBox: (title) => boxes.push({ plain: title }), showMessageBoxSync: (owner, o) => { boxes.push({ owner, o }); return 0; } },
};
const load = Module._load;
Module._load = function (req, ...rest) { return req === 'electron' ? fake : load.call(this, req, ...rest); };
const place = require(path.join(__dirname, '..', '..', 'src', 'shared', 'place.js'));

const at = (w, h, anchor, o = {}) => place.center(w, h, anchor, { scr, ...o });
const is = (r, x, y, w, h) => r.x === x && r.y === y && r.width === w && r.height === h;
const mid = (r) => [r.x + r.width / 2, r.y + r.height / 2];
const S = JSON.stringify;

// P1: the game window there -> its exact middle (across and down - no third down any more)
const game = { x: 100, y: 80, width: 1600, height: 900 };
let r = at(400, 300, game);
t.check('P1 the game window: its exact middle, across and down', is(r, 100 + 600, 80 + 300, 400, 300) && S(mid(r)) === S(mid(game)), S(r));
r = at(400, 300, () => game);
t.check('...an anchor given as a function: the same', is(r, 700, 380, 400, 300), S(r));
const g2 = { x: 2100, y: 100, width: 1700, height: 1000 };
r = at(560, 700, g2);
t.check('...the game on the second monitor: its middle there', S(mid(r)) === S(mid(g2)) && r.x >= SECOND.x, S(r));

// P2: no game, a failing or broken anchor -> the middle of the primary monitor's work area
for (const [what, a] of [['null', null], ['undefined', undefined], ['() => null', () => null], ['a throw', () => { throw new Error('x'); }],
  ['NaN', { x: NaN, y: 0, width: 10, height: 10 }], ['zero size', { x: 0, y: 0, width: 0, height: 0 }]]) {
  r = at(400, 300, a);
  t.check(`P2 ${what}: the middle of the primary monitor's work area`, is(r, 760, 370, 400, 300), S(r));
}

// gameAnchor: the tracker's report -> the anchor (P1) only while the game is there and not minimized
const toDip = (q) => ({ x: q.x / 1.25, y: q.y / 1.25, width: q.width / 1.25, height: q.height / 1.25 });
const there = { found: true, minimized: false, rect: [125, 100, 2000, 1125] };
t.check('gameAnchor: found, not minimized -> its rect in DIP', S(place.gameAnchor(there, toDip)) === S({ x: 100, y: 80, width: 1600, height: 900 }), S(place.gameAnchor(there, toDip)));
t.check('gameAnchor: minimized -> null (P2 - not its last place)', place.gameAnchor({ ...there, minimized: true }, toDip) === null);
t.check('gameAnchor: not found / no report / no rect / empty rect -> null',
  [{ ...there, found: false }, null, { found: true, minimized: false }, { found: true, minimized: false, rect: [0, 0, 0, 0] }].every((g) => place.gameAnchor(g, toDip) === null));
t.check('gameAnchor: a failing conversion -> null', place.gameAnchor(there, () => { throw new Error('x'); }) === null);
r = at(400, 300, place.gameAnchor({ ...there, minimized: true }, toDip));
t.check('...minimized: the dialog in the middle of the primary monitor', is(r, 760, 370, 400, 300), S(r));

// P3: opened from a dialog -> that dialog's middle (wherever it is - here off the game, on the second monitor)
const parent = { x: 2400, y: 300, width: 600, height: 760 };
r = at(380, 220, parent);
t.check('P3 opened from a dialog: that dialog\'s middle', S(mid(r)) === S(mid(parent)), S(r));

// kept inside the anchor's monitor's work area (pad in), never moved aside otherwise
r = at(560, 700, { x: 4300, y: 900, width: 300, height: 400 });
t.check('a game in the corner: kept inside its monitor\'s work area, 10 in', is(r, SECOND.x + SECOND.width - 560 - 10, SECOND.height - 700 - 10, 560, 700), S(r));
r = at(560, 700, { x: -200, y: -300, width: 400, height: 400 });
t.check('...hanging off the top-left: pulled in to 10, 10', r.x === 10 && r.y === 10, S(r));
r = at(560, 700, { x: 100, y: 100, width: 300, height: 200 }, { pad: 20 });
t.check('...pad 20 (a framed window): 20 in', r.y === 20 && r.x === 20, S(r));
// the size: limited by the anchor's monitor's work area, not the primary's
r = at(840, 1050, g2);
t.check('840 x 1050 on the taller second monitor: kept whole', r.width === 840 && r.height === 1050, S(r));
r = at(840, 1050, game);
t.check('...on the primary (1040 tall): cut to 1020 (10 each side), inside it', r.width === 840 && r.height === 1020 && r.y === 10, S(r));
r = at(400.6, 299.4, game);
t.check('whole pixels', Number.isInteger(r.x) && Number.isInteger(r.y) && r.width === 401 && r.height === 299, S(r));
t.check('areaOf: the anchor\'s monitor; none -> the primary', S(place.areaOf(g2, scr)) === S(SECOND) && S(place.areaOf(null, scr)) === S(PRIMARY));

// errorBox: over the anchor - an invisible owner in its middle; none -> the OS's own box
const realScreen = fake.screen;
fake.screen = scr;
place.errorBox('제목', '본문', game);
const owner = boxes.find((b) => b.o && b.o.width === 2);
const shown = boxes.find((b) => b.owner);
t.check('errorBox with an anchor: an invisible owner in its middle, the box on it, the owner gone after',
  owner && Math.abs(owner.o.x + 1 - 900) <= 1 && Math.abs(owner.o.y + 1 - 530) <= 1 && shown && shown.owner === owner && shown.o.type === 'error' && owner.dead, S(owner && owner.o));
place.errorBox('제목2', '본문', null);
t.check('errorBox without one: the OS\'s plain error box', boxes.some((b) => b.plain === '제목2'));
fake.screen = realScreen;

process.exitCode = t.done() ? 0 : 1;
