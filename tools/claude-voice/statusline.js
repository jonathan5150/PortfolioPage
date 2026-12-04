#!/usr/bin/env node
// Claude voice: the voice session's status line (start-voice.ps1 passes it
// with --settings). Claude Code runs this with the session's status as JSON
// on stdin, including the plan's usage limits (rate_limits.five_hour /
// seven_day: used_percentage and resets_at). It saves those for server.js
// (status.json, git-ignored), which shows them in the phone's chat, and
// prints a short line for the terminal. Development only.
'use strict';

const fs = require('fs');
const path = require('path');

const OUT = path.join(__dirname, 'status.json');

const pct = (w) => (w && typeof w.used_percentage === 'number' ? Math.round(w.used_percentage) : null);
const window_ = (w) => (w ? { usedPercent: pct(w), resetsAt: w.resets_at ?? null } : null);

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  input += c;
});
process.stdin.on('end', () => {
  let s = {};
  try {
    s = JSON.parse(input || '{}');
  } catch {
    // not JSON: print nothing useful, save nothing
  }
  const limits = s.rate_limits || {};
  const status = {
    at: new Date().toISOString(),
    fiveHour: window_(limits.five_hour),
    weekly: window_(limits.seven_day),
    effort: s.effort?.level ?? null,
  };
  try {
    fs.writeFileSync(OUT, `${JSON.stringify(status)}\n`);
  } catch {
    // can't save: the terminal line still shows
  }
  const parts = [];
  if (status.fiveHour?.usedPercent != null) parts.push(`5h ${status.fiveHour.usedPercent}%`);
  if (status.weekly?.usedPercent != null) parts.push(`week ${status.weekly.usedPercent}%`);
  if (status.effort) parts.push(`effort ${status.effort}`);
  process.stdout.write(parts.length ? `voice · ${parts.join(' · ')}` : 'voice');
});
