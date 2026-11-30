// shared/zorder.js plan() - the least moving that puts the windows in the wanted order (user 2026-12-01: the flicker -
// "위계 상태를 점검해서 diff 만"): want bottom first (the game first as "game"), the tracker's order top first, and which
// are always-on-top. Pure: no windows (the real ones: page/zorder.page.js).
'use strict';

const t = require('../lib/check')();
const { plan } = require('../../src/shared/zorder');

const P = (want, order, top) => plan(want, order, top === undefined ? want.filter((h) => h !== 'game') : top);
let r = P(['game', 'a', 'b', 'c'], ['c', 'b', 'a', 'game']);
t.check('right already: nothing moved, nothing pinned', r.move.length === 0 && r.pin.length === 0, JSON.stringify(r));
r = P(['game', 'a', 'b', 'c'], ['b', 'c', 'a', 'game']);
t.check('the middle one raised over the top one: only the top one moved (once)', JSON.stringify(r.move) === '[3]' && r.pin.length === 0, JSON.stringify(r));
r = P(['game', 'a', 'b', 'c'], ['a', 'c', 'b', 'game']);
t.check('the bottom one on top: the two above it moved, in order (the least moveTop can do)', JSON.stringify(r.move) === '[2,3]', JSON.stringify(r));
r = P(['game', 'a', 'b', 'c'], ['c', 'b', 'game', 'a']);
t.check('the game over the bottom one: all of ours moved, the game never', JSON.stringify(r.move) === '[1,2,3]', JSON.stringify(r));
r = P(['game', 'a', 'b', 'c'], ['c', 'b', 'a', 'game'], ['a', 'c']);
t.check('one lost always-on-top (b): it and the ones above it moved, only b pinned again', JSON.stringify(r.move) === '[2,3]' && JSON.stringify(r.pin) === '[2]', JSON.stringify(r));
r = P(['a', 'b'], ['b', 'a']);
t.check('no game window: our order only', r.move.length === 0);
r = P(['game', 'a', 'b'], ['b', 'game']);
t.check('one not in the answer (just shown): it and the ones above it moved', JSON.stringify(r.move) === '[1,2]', JSON.stringify(r));
r = P(['game', 'a'], []);
t.check('an empty answer: ours moved', JSON.stringify(r.move) === '[1]');
r = P(['game', 'a', 'b'], ['b', 'x', 'a', 'y', 'game']);
t.check('other windows in between (another program\'s): not ours to order - nothing moved', r.move.length === 0, JSON.stringify(r));

process.exitCode = t.done() ? 0 : 1;
