# -*- coding: utf-8 -*-
"""timeline - which character was logged in when (user 2026-11-29: 계정 > 기록 shows every character's runs, each with
its name). The run log (<data>/<date>.jsonl, written by whatever drives the game) has no character in it, so the
overlay keeps its own: <data>/char_timeline.jsonl, a line {t, key} whenever the logged-in character it is sure of
changes, again every HEARTBEAT seconds while it stays, and {t, key: null} when it stops looking (paused for want of a
game, or quitting). A run line's time is then looked up:
  - the last line at or before it names the character, if that line is not older than a heartbeat (a gap = the
    overlay was off or stuck: nobody known);
  - a switch noticed within SWITCH_SLACK after it makes it "?" too: the switch happened somewhere in between (one
    character read apart);
  - key null (not looking, or a character still to be confirmed): "?".
Lines older than KEEP_DAYS are dropped at start and once a day (the app log's rule). No names in the file - keys only
("<가방>|<직업>"); the name is looked up in the record when shown."""
from __future__ import annotations

import bisect
import json
import os
import time

import paths

HEARTBEAT = 600          # s - "still this character" while it stays
SWITCH_SLACK = 30        # s - one character read (feed.py EVERY["fast"]): a run this close before a switch is "?"
KEEP_DAYS = 30


class Timeline:
    def __init__(self, path=None, now=time.time):
        self.path = path or paths.data("char_timeline.jsonl")
        self.now = now
        self.entries = []        # [(t, key)] in time order
        self.pruned_at = 0.0
        self._load()

    def _load(self):
        try:
            with open(self.path, encoding="utf-8") as fh:
                for line in fh:
                    try:
                        e = json.loads(line)
                        self.entries.append((float(e["t"]), e.get("key")))
                    except (ValueError, KeyError, TypeError):
                        continue
        except OSError:
            pass
        self.entries.sort(key=lambda e: e[0])
        self.prune()

    def prune(self):
        """Drop what is older than KEEP_DAYS (rewrites the file when something went)."""
        self.pruned_at = self.now()
        cut = self.pruned_at - KEEP_DAYS * 86400
        keep = [e for e in self.entries if e[0] >= cut]
        if len(keep) != len(self.entries):
            self.entries = keep
            try:
                tmp = self.path + ".tmp"
                with open(tmp, "w", encoding="utf-8") as fh:
                    for t, key in keep:
                        fh.write(json.dumps({"t": round(t, 3), "key": key}, ensure_ascii=False) + "\n")
                os.replace(tmp, self.path)
            except OSError:
                pass

    def mark(self, key, t=None):
        """The character the overlay is sure of now (None: nobody - not looking, or not confirmed yet). Written when
        it changed, or a heartbeat after the last line."""
        t = self.now() if t is None else t
        last = self.entries[-1] if self.entries else None
        if last and last[1] == key and t - last[0] < HEARTBEAT:
            return False
        if last and last[1] is None and key is None:
            return False                      # nobody, still: one line says it
        self.entries.append((t, key))
        try:
            os.makedirs(os.path.dirname(self.path), exist_ok=True)
            with open(self.path, "a", encoding="utf-8") as fh:
                fh.write(json.dumps({"t": round(t, 3), "key": key}, ensure_ascii=False) + "\n")
        except OSError:
            pass
        if t - self.pruned_at > 86400:
            self.prune()
        return True

    def at(self, t):
        """The key logged in at time t, or None when it cannot be told (see the module's rules)."""
        if t is None or not self.entries:
            return None
        times = [e[0] for e in self.entries]
        i = bisect.bisect_right(times, t) - 1
        if i < 0:
            return None
        at_t, key = self.entries[i]
        if key is None or t - at_t > HEARTBEAT + 60:
            return None
        for nt, nkey in self.entries[i + 1:]:
            if nt - t > SWITCH_SLACK:
                break
            if nkey != key:
                return None                   # switched (or stopped looking) right after: it may not have been this one
        return key
