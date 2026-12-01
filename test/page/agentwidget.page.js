// The widget's agent window (user 2026-12-02): the real program (src/main.js) in the sandbox over a stand-in game (no
// feed.py - so no game read yet), the real CLI (shared/mobingi-agent.cmd) against its endpoint in the sandbox's folder:
// - the endpoint, info, its commands (status · items · order.plan · order.start · order.stop …)
// - status before any game read: ready false; items: not_now
// - order.start: no budget -> no_budget; a budget but the wings not read -> not_now (never a start on a guess);
//   an unknown kind -> bad_args; nothing sent to the feed for any of them
// - hide / show; the calls in the app log as 에이전트
'use strict';
const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { SRC, SHARED } = require('../lib/env');
const t = require('../lib/check')();
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const sb = fs.mkdtempSync(path.join(os.tmpdir(), 'mobingi-agentwidget-'));
for (const [k, sub] of [['APPDATA', 'appdata'], ['LOCALAPPDATA', 'localappdata'], ['USERPROFILE', 'home']]) { process.env[k] = path.join(sb, sub); fs.mkdirSync(process.env[k], { recursive: true }); }
const ud = path.join(sb, 'ud');
fs.mkdirSync(ud);
process.env.MOBINGI_WIDGET_USER_DATA = ud;
const AGENT_DIR = path.join(sb, 'agent');
process.env.MOBINGI_AGENT_DIR = AGENT_DIR;
fs.writeFileSync(path.join(ud, 'overlay.json'), JSON.stringify({ align: 'left', valign: 'top', width: 300, dx: 8, maxH: 400, scale: 100, text: 100, show: 'always', notice: 99, noGame: 'hide',
  orders: { craft: { edition: 1, at: '2026-12-02T00:00:00Z' } } }));
require('../lib/sandbox').install({ dir: sb });

function cli(args) {
  return new Promise((resolve) => {
    const line = `""${path.join(SHARED, 'mobingi-agent.cmd')}" ${[...args, '--dev', '--by', '시험'].map((a) => (/[\s"]/.test(a) ? `"${a}"` : a)).join(' ')}"`;
    const p = spawn('cmd.exe', ['/d', '/s', '/c', line], { env: { ...process.env, MOBINGI_AGENT_DIR: AGENT_DIR }, windowsVerbatimArguments: true, windowsHide: true });
    let out = ''; let err = '';
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { err += c; });
    const timer = setTimeout(() => p.kill(), 60000);
    p.on('close', (code) => { clearTimeout(timer); let j = null; try { j = JSON.parse(out.trim()); } catch { /* text */ } resolve({ code, out, err, j }); });
    p.stdin.end('');
  });
}

app.whenReady().then(async () => {
  try {
    const { screen } = require('electron');
    const sf = screen.getPrimaryDisplay().scaleFactor;
    process.env.MOBINGI_WIDGET_GAME_RECT = [20, 140, 900, 750].map((v) => Math.round(v * sf)).join(',');
    require(path.join(SRC, 'main.js'));
    let ep = null;
    for (let i = 0; i < 100 && !ep; i++) {
      await wait(100);
      try { const f = fs.readdirSync(path.join(AGENT_DIR, 'endpoints'))[0]; if (f) ep = JSON.parse(fs.readFileSync(path.join(AGENT_DIR, 'endpoints', f), 'utf8')); } catch { /* not yet */ }
    }
    t.check('the widget opened its endpoint in the given folder', !!ep && ep.program === 'scroll-widget', JSON.stringify(ep));
    await wait(500);
    let r = await cli(['commands', 'scroll-widget']);
    t.check('its commands', r.code === 0 && ['status', 'items', 'order.plan', 'order.start', 'order.stop', 'update.check', 'show'].every((n) => r.out.includes(n)), r.out);
    r = await cli(['doc', '주간 납품 위젯', 'order.start']);
    t.check('doc order.start: the budget rule and the consent note', r.code === 0 && /20%/.test(r.out) && /동의/.test(r.out), r.out);
    r = await cli(['scroll-widget', 'info', '--json']);
    t.check('info: consent (the notice agreed)', r.code === 0 && r.j.result.consent === true && r.j.result.app === 'scroll-widget', r.out);
    r = await cli(['scroll-widget', 'status', '--json']);
    t.check('status before any game read: ready false', r.code === 0 && r.j.result.ready === false, r.out);
    r = await cli(['scroll-widget', 'items', '--json']);
    t.check('items before any game read: not_now', r.code === 2 && r.j.error === 'not_now', r.out);
    r = await cli(['scroll-widget', 'order.start', 'craft', '시험 품목', '--json']);
    t.check('order.start without a budget: no_budget', r.code === 2 && r.j.error === 'no_budget', r.out);
    r = await cli(['scroll-widget', 'order.start', 'craft', '시험 품목', '--budget', '10', '--json']);
    t.check('...a budget, the wings not read: not_now (no start on a guess)', r.code === 2 && r.j.error === 'not_now', r.out);
    r = await cli(['scroll-widget', 'order.start', 'nope', '시험 품목', '--budget', '10', '--json']);
    t.check('an unknown kind: bad_args', r.code === 2 && r.j.error === 'bad_args', r.out);
    r = await cli(['scroll-widget', 'hide', '--json']);
    const cfgNow = () => JSON.parse(fs.readFileSync(path.join(ud, 'overlay.json'), 'utf8'));
    t.check('hide: 숨김 saved', r.code === 0 && cfgNow().show === 'hidden', r.out);
    r = await cli(['scroll-widget', 'show', '--json']);
    t.check('show: back', r.code === 0 && cfgNow().show === 'always', r.out);
    await wait(300);
    const logDir = path.join(ud, 'logs');
    const logText = fs.existsSync(logDir) ? fs.readdirSync(logDir).map((f) => fs.readFileSync(path.join(logDir, f), 'utf8')).join('\n') : '';
    t.check('the app log: the agent\'s paid try, refused', /에이전트/.test(logText) && /order\.start \(날개\)/.test(logText) && /no_budget/.test(logText), logText.slice(-400));
  } catch (e) { t.fail('widget agent window', e); }
  app.exit(t.done() ? 0 : 1);
});
