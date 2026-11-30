// shared/autostart.js inside 모빙기 애드온 (user 2026-12-01): an add-on has no login item of its own - its scoped app's
// login items say viaHost and the host's own setting. A stand-in login store (never the real registry):
// - the button: greyed (no choices), dim green (on) while the host starts with Windows, plain greyed when not; the tip
//   in the user's words - the host's setting is followed
// - sync(): nothing written, the app's setting untouched, no bubble - even with the app's own setting on and its
//   entry "missing" (the case that wrongly said "켜지 못함" before)
// - set(): the same (the tray's greyed line - nothing to do)
// - the host's setting changed: the next build of the menu shows it
// - outside the host (no viaHost): as before (an installed copy registers)
'use strict';

const path = require('path');

const t = require('../lib/check')();
const SRC = path.join(__dirname, '..', '..', 'src', 'shared', 'autostart.js');
const A = require(SRC);

let hostOn = true;
const writes = [];
const saved = [];
const fails = [];
const hosted = { get: () => ({ openAtLogin: hostOn, executableWillLaunchAtLogin: hostOn, launchItems: [], viaHost: 'mobingi-addon' }), set: (o) => writes.push(o) };
const make = (login, want = true) => A.create({ name: 'mangho-scanner', installed: () => true, exe: () => 'C:\\app\\app.exe', want: () => want,
  save: (on) => saved.push(on), onFail: (k) => fails.push(k), login });

let a = make(hosted);
let b = a.button();
t.check('inside the host, the host starts with Windows: greyed, dim green (on), no choices', b.disabled === true && b.on === true && !b.options && b.id === 'autostart', JSON.stringify(b));
t.check('...the tip: the host\'s setting followed, it starts with Windows', b.tip === A.HOST_TIP.on && b.tip.split('\n').length === 2
  && /통합 설정을 따릅니다/.test(b.tip) && /켜지도록/.test(b.tip), b.tip);
t.check('...state: host-on', a.state() === 'host-on');
t.check('sync(), the app\'s own setting on, no entry of its own: nothing written, the setting untouched, nothing said',
  a.sync() === 'host' && writes.length === 0 && saved.length === 0 && fails.length === 0, JSON.stringify([writes, saved, fails]));
t.check('set(): the same', a.set(true) === true && a.set(false) === true && writes.length === 0 && saved.length === 0 && fails.length === 0);
hostOn = false;
b = a.button();
t.check('the host turned it off: the next menu shows it - greyed, not green; the tip says it does not start', b.disabled && !b.on && b.tip === A.HOST_TIP.off && /켜지지 않도록/.test(b.tip), JSON.stringify(b));

// outside the host: as before
const store = [];
const real = { get: () => ({ launchItems: store.map((x) => ({ name: x.name, path: x.path, args: x.args.filter((y) => !y.startsWith('--')), enabled: true })) }),
  set: (o) => { const i = store.findIndex((x) => x.name === o.name); if (i >= 0) store.splice(i, 1); if (o.openAtLogin) store.push(o); } };
a = make(real);
t.check('outside the host: an installed copy registers on sync (as before), its button has choices', a.sync() === 'registered' && store.length === 1 && !!a.button().options && a.state() === 'on');

process.exitCode = t.done() ? 0 : 1;
