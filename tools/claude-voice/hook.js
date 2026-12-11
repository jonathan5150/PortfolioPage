#!/usr/bin/env node
// The voice session's hooks (start-voice.ps1 adds them to voice-settings.json):
// tells server.js what's typed into the session from the Claude app or its
// terminal (UserPromptSubmit: `node hook.js prompt`) and when a turn ends,
// with Claude's last words (Stop: `node hook.js stop`), so the dev site's
// chat shows those messages and knows when Claude is working.
//
// It must never get in the session's way: it writes nothing to stdout (a
// UserPromptSubmit hook's output would be added to the prompt), always exits
// 0, and gives up after a couple of seconds (the voice server not running is
// normal).
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');

const kind = process.argv[2] === 'stop' ? 'stop' : 'prompt';
const quit = () => process.exit(0);
setTimeout(quit, 2500).unref();

// Claude's last message of the turn: given by newer Claude Code versions,
// otherwise the last assistant text in the end of the transcript
const lastWords = (input) => {
  if (typeof input.last_assistant_message === 'string') return input.last_assistant_message;
  try {
    const file = input.transcript_path;
    const size = fs.statSync(file).size;
    const len = Math.min(size, 512 * 1024);
    const buf = Buffer.alloc(len);
    const fd = fs.openSync(file, 'r');
    fs.readSync(fd, buf, 0, len, size - len);
    fs.closeSync(fd);
    const lines = buf.toString('utf8').split('\n').reverse();
    for (const line of lines) {
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      if (entry.type === 'user' && !entry.isMeta && !entry.toolUseResult) {
        const content = entry.message?.content;
        // a real prompt (not a tool result): the turn started here, nothing said after it
        if (typeof content === 'string' || (Array.isArray(content) && !content.some((c) => c.type === 'tool_result'))) {
          return '';
        }
      }
      if (entry.type !== 'assistant') continue;
      const text = (entry.message?.content || [])
        .filter((c) => c.type === 'text')
        .map((c) => c.text)
        .join('\n')
        .trim();
      if (text) return text;
    }
  } catch {
    // no transcript: nothing to pass on
  }
  return '';
};

let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => {
  raw += c;
});
process.stdin.on('end', () => {
  let input = {};
  let hook = null;
  try {
    input = JSON.parse(raw || '{}');
    hook = JSON.parse(fs.readFileSync(path.join(__dirname, 'hook.json'), 'utf8'));
  } catch {
    quit();
    return;
  }
  const text = kind === 'prompt' ? String(input.prompt || '') : lastWords(input);
  const body = JSON.stringify({ event: kind, text: text.slice(0, 4000) });
  const req = http.request(
    {
      host: '127.0.0.1',
      port: hook.port,
      path: '/__claude-voice/api/local/hook',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(body),
        'x-claude-voice-hook': hook.secret,
      },
      timeout: 2000,
    },
    (res) => {
      res.resume();
      res.on('end', quit);
    },
  );
  req.on('error', quit);
  req.on('timeout', () => req.destroy());
  req.end(body);
});
