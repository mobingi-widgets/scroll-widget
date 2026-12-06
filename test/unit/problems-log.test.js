// Plain problem toasts + 앱 로그 (2026-11-29), main.js's own problems / pushProblems / syncChanged / updateToast with
// stand-ins and a pretend clock: a short drop (a loading screen) says nothing; offline past a minute says "게임과의
// 연결이 끊겼습니다" once, with 🪶 (its error text in the log, not on the screen); the connector off with the game
// window there asks to turn it on; three drops in 10 minutes = "불안정" once an hour; hidden for want of a game: no
// offline line; a stopped feed in plain words; "갱신 멈춤 (N분…)" is one problem as the minutes pass; a failed update
// check in plain words with its error in the log.
'use strict';
const { file } = require('../lib/env');
const { load } = require('../lib/extract');
const t = require('../lib/check')();

const clock = { t: 1_800_000_000_000 };
const realNow = Date.now;
Date.now = () => clock.t;
const sec = (s) => { clock.t += s * 1000; };
const sync = { status: 'ok', message: '', t: clock.t / 1000, char: null, feedDead: false, connector: 'ok' };
const game = { found: true };
let hidden = false;
const toasts = [];
const logs = [];
const page = [];
const stand = {
  sync, game, STALE_SEC: 90, autoHidden: () => hidden,
  toPage: (m) => page.push(m), updateTray: () => {},
  notify: (m) => { toasts.push(m); return true; },
  logLine: (level, src, msg, detail) => { const e = { id: `e${logs.length + 1}`, level, src, msg, detail }; logs.push(e); return e; },
};
const { api } = load(file('main.js'), ['OFFLINE_GRACE_SEC', 'CONNECTOR_GRACE_SEC', 'NOEXE_PROBLEM', 'NOEXE_TOAST', 'ago', 'problems', 'lastProblems', 'knownProblems', 'problemKey',
  'problemDetail', 'pushProblems', 'FLAP_WINDOW_MS', 'FLAP_QUIET_MS', 'flaps', 'flapSaid', 'syncChanged', 'updateToast'], stand);
// what the feed handler does with a snapshot
const feed = (status, message = '', connector = sync.connector) => {
  const was = sync.status;
  Object.assign(sync, { status, message, connector, t: clock.t / 1000 });
  api.syncChanged(was);
  api.pushProblems();
};
const raw = 'get_quests -> exit 5 (disconnected (게임 꺼짐 또는 \'MM AI 에이전트 활성화\' 꺼짐))';

try {
  feed('ok');
  t.check('all well: no problem, no toast', api.problems().length === 0 && toasts.length === 0);
  // a loading screen: offline for 40 s, then back
  feed('retry', raw); sec(10); feed('offline', raw); sec(30); feed('offline', raw);
  t.check('offline under a minute (a loading screen): no problem, no toast', api.problems().length === 0 && toasts.length === 0, JSON.stringify(api.problems()));
  t.check('...the drop is in the log (info, its error text as the detail)', logs.some((e) => e.msg === '게임 조회 실패' && e.level === 'info' && e.detail.includes('exit 5')));
  sec(5); feed('ok');
  t.check('...and its end ("게임과 다시 연결됨", how long)', logs.some((e) => e.msg === '게임과 다시 연결됨' && /\d+초 끊김/.test(e.detail)));
  // a real drop
  sec(600);
  feed('offline', raw, 'ok'); sec(30); feed('offline', raw, 'ok'); sec(35); feed('offline', raw, 'ok');
  const off = toasts.filter((m) => m.text === '게임과의 연결이 끊겼습니다');
  t.check('offline past a minute: "게임과의 연결이 끊겼습니다", one toast, warn', off.length === 1 && off[0].level === 'warn', JSON.stringify(toasts));
  t.check('...with 🪶 (its log entry) - the error text in the log, not in the toast', off[0].log && logs.find((e) => e.id === off[0].log).detail.includes('exit 5') && !off[0].text.includes('exit'));
  t.check('...the ☰ line says the same plain words', page.some((m) => m.type === 'problems' && m.list.includes('게임과의 연결이 끊겼습니다')));
  sec(30); feed('offline', raw, 'ok');
  t.check('...still offline: no second toast', toasts.filter((m) => m.text === '게임과의 연결이 끊겼습니다').length === 1);
  sec(5); feed('ok');
  t.check('back: the problem is gone', api.problems().length === 0);
  // the connector closed while the game window is there
  sec(4000);
  toasts.length = 0;
  feed('offline', raw, 'off'); sec(70); feed('offline', raw, 'off');
  t.check('connector off, game window there, 70 s: not "끊겼습니다" (it is the connector), not yet asked', toasts.length === 0 && api.problems().length === 0, JSON.stringify(api.problems()));
  sec(60); feed('offline', raw, 'off');
  t.check('...past 2 min: "게임 설정에서 AI 커넥터를 켜 주세요", with 🪶', toasts.length === 1 && toasts[0].text === '게임 설정에서 AI 커넥터를 켜 주세요' && !!toasts[0].log, JSON.stringify(toasts));
  t.check('...its log says why (exit 5 with the game window, the week rule)', /게임 창 있음/.test(logs.find((e) => e.id === toasts[0].log).detail) && /일주일/.test(logs.find((e) => e.id === toasts[0].log).detail));
  game.found = false;
  toasts.length = 0;
  api.pushProblems();
  t.check('connector off and no game window (shown as a window): "게임과의 연결이 끊겼습니다"', toasts.length === 1 && toasts[0].text === '게임과의 연결이 끊겼습니다', JSON.stringify(toasts));
  hidden = true;
  t.check('hidden for want of a game: no offline line', api.problems().length === 0);
  hidden = false;
  game.found = true;
  feed('ok', '', 'ok');
  // the CLI found nowhere (2026-12-06): said at once, the one line (not also "끊겼습니다"), its error in the log
  sec(4000);
  toasts.length = 0;
  const noexe = 'get_quests -> MabinogiMobile_CLI.exe를 찾지 못함';
  feed('retry', noexe, 'noexe'); feed('offline', noexe, 'noexe');
  t.check('noexe: the toast "AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…" at once, with 🪶',
    toasts.length === 1 && toasts[0].text === 'AI 커넥터를 찾지 못했습니다 · ☰ → 커넥터 위치 지정…' && logs.find((e) => e.id === toasts[0].log).detail === noexe, JSON.stringify(toasts));
  sec(120); feed('offline', noexe, 'noexe');
  t.check('...2 min on: still the one line, no "끊겼습니다"', toasts.length === 1 && api.problems().length === 1, JSON.stringify(api.problems()));
  hidden = true;
  t.check('...hidden for want of a game: no line', api.problems().length === 0);
  hidden = false;
  feed('ok', '', 'ok');
  t.check('...found: gone', api.problems().length === 0);
  // three drops in 10 minutes
  sec(4000);
  toasts.length = 0;
  for (let i = 0; i < 3; i++) { feed('offline', raw); sec(20); feed('ok'); sec(120); }
  const shaky = toasts.filter((m) => m.text === '게임과의 연결이 불안정합니다');
  t.check('three drops (each under a minute) in 10 min: "게임과의 연결이 불안정합니다" once, with 🪶', shaky.length === 1 && !!shaky[0].log && toasts.length === 1, JSON.stringify(toasts));
  for (let i = 0; i < 3; i++) { feed('offline', raw); sec(20); feed('ok'); sec(120); }
  t.check('...three more within the hour: not said again', toasts.filter((m) => m.text === '게임과의 연결이 불안정합니다').length === 1);
  sec(3600);
  for (let i = 0; i < 3; i++) { feed('offline', raw); sec(20); feed('ok'); sec(120); }
  t.check('...an hour later: said again', toasts.filter((m) => m.text === '게임과의 연결이 불안정합니다').length === 2);
  // the feed stopped
  toasts.length = 0;
  Object.assign(sync, { feedDead: true, message: '코드 1 Traceback (most recent call last)', t: clock.t / 1000 });
  api.pushProblems();
  t.check('a stopped feed: "위젯이 멈춰 다시 시작하는 중", 🪶 (the code and last line in the log, level error)',
    toasts.length === 1 && toasts[0].text === '위젯이 멈춰 다시 시작하는 중' && logs.find((e) => e.id === toasts[0].log).level === 'error', JSON.stringify(toasts));
  sync.feedDead = false;
  api.pushProblems();
  // stale: the minutes in the line change, it is one problem
  toasts.length = 0;
  sync.t = clock.t / 1000 - 120;
  api.pushProblems();
  sec(60);
  api.pushProblems();
  sec(60);
  api.pushProblems();
  t.check('"갱신 멈춤 (2분 / 3분 / 4분 전이 마지막)": one toast, no 🪶 (nothing more to say)', toasts.length === 1 && /^갱신 멈춤/.test(toasts[0].text) && !toasts[0].log, JSON.stringify(toasts));
  // update toasts
  const failed = api.updateToast({ type: 'update-toast', level: 'warn', text: '업데이트 확인 실패: fetch failed (ECONNRESET)' });
  t.check('a failed update check: "업데이트를 확인하지 못했습니다" + 🪶, the error text in the log',
    failed.text === '업데이트를 확인하지 못했습니다' && failed.log && logs.find((e) => e.id === failed.log).detail === 'fetch failed (ECONNRESET)', JSON.stringify(failed));
  const n = logs.length;
  const fine = api.updateToast({ type: 'update-toast', level: 'info', text: '최신 버전입니다' });
  t.check('..."최신 버전입니다": as it was, not logged', fine.text === '최신 버전입니다' && !fine.log && logs.length === n);
  const back = api.updateToast({ type: 'update-toast', level: 'warn', sec: 12, text: '업데이트(9.9.9)가 제대로 시작하지 않아 이전 버전(1.0.0)으로 되돌렸습니다' });
  t.check('...a warning (rollback): as it was, logged, no 🪶', back.text.startsWith('업데이트(9.9.9)') && back.sec === 12 && !back.log && logs.length === n + 1);
  t.check('no toast carried an error text', !toasts.concat([failed]).some((m) => /exit|Traceback|ECONN|fetch failed/.test(m.text)));
} catch (e) {
  t.fail('exception', e);
}
Date.now = realNow;
process.exit(t.done() ? 0 : 1);
