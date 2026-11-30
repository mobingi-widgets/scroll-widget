// dragkeys.js - the left mouse button and Esc while something is dragged (user 2026-12-01: a drag went on after the
// mouse was let go - the release came over the game, run as administrator, and never reached the overlay's window;
// Esc should cancel a drag). The program's own game-window tracker (gamewin.ps1, or the widget's feed.py) reads the two
// keys from Windows (GetAsyncKeyState - no window messages, no focus, no global shortcut) and only while asked:
// send(true) when the first drag starts, send(false) when the last one ends. Its reports come back through feed().
// Same file in every overlay (src/shared).
'use strict';

// create({ send(on) - tell the tracker to start / stop reporting, now? }) ->
//   start() / stop() around a drag (counted: a bar drag inside a move is fine), feed({ lb, esc }) with each report,
//   state() -> { lb, esc, at } of the latest report since start(), or null (none yet / not watching)
function create({ send, now = Date.now }) {
  let watching = 0;
  let st = null;
  return {
    start() {
      watching += 1;
      st = null;                               // nothing from an earlier drag counts
      if (watching === 1) { try { send(true); } catch { /* the tracker is gone: the fallbacks end the drag */ } }
    },
    stop() {
      if (!watching) return;
      watching -= 1;
      if (!watching) { st = null; try { send(false); } catch { /* gone */ } }
    },
    feed(o) { if (watching && o) st = { lb: !!o.lb, esc: !!o.esc, at: now() }; },
    state: () => st,
    watching: () => watching > 0,
  };
}

module.exports = { create };
