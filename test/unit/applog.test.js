// The app log (src/shared/applog.js, 2026-11-29) on a temp folder and a pretend clock: a day file of JSON lines,
// the Windows user name hidden (the home folder in its forms, any …\Users\<name>, the bare name), the same line
// counted instead of written again (one entry ×N, alternating ones too), a new file each day, files past 30 days
// removed (by the date in the name, at start and on a new day), the size cap said once, the developer's copy
// marked, the newest first across days, the text to copy. Same file in both overlays.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { file } = require('../lib/env');
const t = require('../lib/check')();
const applog = require(file('applog.js'));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'applog-test-'));
const HOME = 'C:\\Users\\데모사용자';
const USER = '데모사용자';
let clock = new Date(2026, 10, 29, 9, 0, 0).getTime();
const now = () => clock;
const lines = (dir, day) => fs.readFileSync(path.join(dir, `${day}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const mk = (name, o = {}) => applog.create({ dir: path.join(tmp, name), app: 'test-app', version: '9.9.9', now, home: HOME, user: USER, ...o });

try {
  // ---- one line
  const a = mk('a');
  const e = a.log('warn', '게임 연결', '게임과의 연결이 끊겼습니다', `get_quests -> exit 5 (C:\\Users\\데모사용자\\AppData\\Local\\x.json)`);
  const l1 = lines(a.dir, '2026-11-29');
  t.check('a day file YYYY-MM-DD.jsonl, one JSON line: id, time, level, source, summary, detail, app, version',
    l1.length === 1 && l1[0].id === e.id && l1[0].t === '2026-11-29 09:00:00' && l1[0].level === 'warn' && l1[0].src === '게임 연결'
    && l1[0].msg === '게임과의 연결이 끊겼습니다' && l1[0].app === 'test-app' && l1[0].v === '9.9.9' && !l1[0].dev, JSON.stringify(l1));
  t.check('the home folder in the detail -> ~', l1[0].detail === 'get_quests -> exit 5 (~\\AppData\\Local\\x.json)', l1[0].detail);

  // ---- the user name, every form
  const r = applog.redactor(HOME, USER);
  const cases = [
    ['C:/Users/데모사용자/AppData', '~/AppData'],
    ['c:\\users\\데모사용자\\x', '~\\x'],
    ['C:\\\\Users\\\\데모사용자\\\\x (JSON-escaped)', '~\\\\x (JSON-escaped)'],
    ['D:\\Users\\other7\\file', 'D:\\Users\\~\\file'],
    ['E:/Users/someone/x', 'E:/Users/~/x'],
    ['로그인: 데모사용자 님', '로그인: ~ 님'],
    ['데모사용자2의 폴더', '데모사용자2의 폴더'],
    ['nothing here', 'nothing here'],
  ];
  const bad = cases.filter(([i, o]) => r(i) !== o).map(([i, o]) => `${i} -> ${r(i)} (want ${o})`);
  t.check('redact: the home folder (\\ / \\\\, any case), other …\\Users\\<name>, the bare name; not inside a longer word', bad.length === 0, bad.join(' | '));
  t.check('redact: summary and source too', a.log('info', `C:\\Users\\${USER}`, `열기 실패 ${HOME}\\x`).msg === '열기 실패 ~\\x');

  // ---- repeats
  const b = mk('b');
  let first = null;
  for (let i = 0; i < 120; i++) { clock += 5000; const x = b.log('error', '갤러리', '갤러리를 읽지 못했습니다', 'HTTP 503'); if (!first) first = x; }
  const raw = lines(b.dir, '2026-11-29');
  t.check('the same line 120 times: written once (the rest counted)', raw.length === 1 && raw[0].id === first.id, String(raw.length));
  let rec = b.recent();
  t.check('recent(): one entry ×120, its first and last time', rec.length === 1 && rec[0].n === 120 && rec[0].t === first.t && rec[0].last === new Date(clock).toTimeString().slice(0, 8).replace(/^/, '2026-11-29 '),
    JSON.stringify(rec[0]));
  const raw2 = lines(b.dir, '2026-11-29');
  t.check('...the count went to the file as a short rep line', raw2.length === 2 && raw2[1].rep === first.id && raw2[1].n === 120, JSON.stringify(raw2[1]));
  for (let i = 0; i < 3; i++) { b.log('warn', 'x', 'A'); b.log('warn', 'x', 'B'); }
  rec = b.recent();
  t.check('alternating A B A B A B: two entries ×3 each', rec.length === 3 && rec[0].msg === 'B' && rec[0].n === 3 && rec[1].msg === 'A' && rec[1].n === 3, JSON.stringify(rec.map((x) => [x.msg, x.n])));
  t.check('a different detail is a different line', b.log('error', '갤러리', '갤러리를 읽지 못했습니다', 'HTTP 403').id !== first.id && b.recent().length === 4);
  t.check('log() of a repeat answers the first entry with its count (a toast can open it)', b.log('warn', 'x', 'A').id === rec[1].id);

  // ---- days and the 30-day keep
  const cdir = path.join(tmp, 'c');
  fs.mkdirSync(cdir, { recursive: true });
  for (const n of ['2026-10-29.jsonl', '2026-10-30.jsonl', '2026-11-28.jsonl', 'notes.txt', '2026-01-01.json']) fs.writeFileSync(path.join(cdir, n), '{"t":"x","level":"info","src":"s","msg":"old"}\n');
  clock = new Date(2026, 10, 29, 9, 0, 0).getTime();
  const c = mk('c');
  const left = fs.readdirSync(cdir).sort();
  t.check('at start: day files past 30 days removed (by the name), others kept, other files untouched',
    JSON.stringify(left) === '["2026-01-01.json","2026-10-30.jsonl","2026-11-28.jsonl","notes.txt"]', left.join());
  c.log('info', 's', '오늘');
  clock = new Date(2026, 10, 30, 0, 0, 5).getTime();
  c.log('info', 's', '오늘');
  t.check('a new day: a new file (the same line is new again there)', fs.existsSync(path.join(cdir, '2026-11-30.jsonl')) && lines(cdir, '2026-11-30').length === 1);
  t.check('...and the day file of 10-30 now past 30 days is removed', !fs.existsSync(path.join(cdir, '2026-10-30.jsonl')));
  rec = c.recent(3);
  t.check('recent(n): the newest first, across days, n of them', rec.length === 3 && rec[0].t.startsWith('2026-11-30') && rec[1].t.startsWith('2026-11-29') && rec[2].msg === 'old', JSON.stringify(rec.map((x) => x.t)));

  // ---- the size cap
  const d = mk('d', { maxBytes: 600 });
  let wrote = 0;
  for (let i = 0; i < 20; i++) if (d.log('warn', 's', `서로 다른 줄 ${i}`, 'x'.repeat(40))) wrote++;
  const dl = lines(d.dir, '2026-11-30');
  t.check('the size cap: lines stop, one line says so (once)', wrote > 0 && wrote < 20 && dl.filter((x) => x.cap).length === 1 && dl[dl.length - 1].cap, `${wrote} ${dl.length}`);
  t.check('...a repeat of a written line is still counted', d.log('warn', 's', '서로 다른 줄 0', 'x'.repeat(40)) !== null && d.recent().find((x) => x.msg === '서로 다른 줄 0').n === 2);

  // ---- a developer's copy, the text to copy, odd input
  const g = mk('g', { dev: true });
  g.log('error', '위젯', '피드가 멈춰 다시 시작합니다', '코드 1\nTraceback: C:\\Users\\데모사용자\\x.py');
  g.log('error', '위젯', '피드가 멈춰 다시 시작합니다', '코드 1\nTraceback: C:\\Users\\데모사용자\\x.py');
  const gl = lines(g.dir, '2026-11-30');
  t.check('a developer\'s copy: its lines say dev', gl[0].dev === true);
  const txt = g.text(g.recent());
  t.check('text(): the app, version, 개발 사본, then each line with ×N and the detail indented - no user name',
    /^test-app 9\.9\.9 \(개발 사본\) · 앱 로그/.test(txt) && /오류 위젯 · 피드가 멈춰 다시 시작합니다 ×2/.test(txt) && /\n {4}Traceback: ~\\x\.py/.test(txt) && !txt.includes(USER), txt);
  t.check('an unknown level is info; a detail object is JSON', g.log('loud', 's', 'm', { code: 5 }).level === 'info' && g.recent()[0].detail === '{"code":5}');
  fs.writeFileSync(path.join(tmp, 'notadir'), 'x');
  const h = applog.create({ dir: path.join(tmp, 'notadir', 'logs'), app: 'x', version: '1', now });
  t.check('a folder that cannot be made: log() is null, nothing thrown', h.log('info', 's', 'm') === null && h.recent().length === 0);
  for (const x of [a, b, c, d, g, h]) x.close();
} catch (err) {
  t.fail('exception', err);
}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* temp */ }
process.exit(t.done() ? 0 : 1);
