#!/usr/bin/env node
// Claude voice channel: a development-only Claude Code channel (MCP server)
// that lets the dev site's microphone panel talk to a Claude Code session.
//
//   phone (Chrome, dev site) --HTTPS, tailnet only--> Tailscale Serve
//     --/__claude-voice--> this server's HTTP API (127.0.0.1 only)
//     --notifications/claude/channel--> the Claude Code session (stdio)
//   Claude --reply tool / permission requests--> this server --SSE--> phone
//
// Claude Code starts this file itself (start-voice.ps1 passes it with
// --mcp-config and --dangerously-load-development-channels server:claude-voice).
// stdout is the MCP connection: nothing else may ever be written to it, so all
// logging goes to stderr.
//
// The voice session's hooks (hook.js, added by start-voice.ps1) also tell it
// what's typed into the session from the Claude app or its terminal, and when
// a turn ends, over /api/local/hook: from this PC only, with a secret this
// server writes to hook.json each start (never in the web page).
//
// Every other HTTP request must come through Tailscale Serve from an allowed
// Tailscale login (Serve sets Tailscale-User-Login and drops any copy a client
// sends), carry the per-install token, and (for changes) come from the dev
// site's own origin. The server listens on 127.0.0.1 only.
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');

const DIR = __dirname;
const CONFIG_PATH = path.join(DIR, 'config.json');
const CONFIG = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
const HISTORY = path.join(DIR, 'history.jsonl');
const MAX_EVENTS = 300;
const MAX_BODY = 16 * 1024;
const MESSAGES_PER_MINUTE = 20;

// Effort: the panel's drop-down saves a level in config.json (start-voice.ps1
// starts the next voice session with --effort at that level) and, since a
// running session only changes its effort through /effort typed in its
// terminal, types "/effort <level>" there (type-into-session.ps1, into the
// console of this server's parent, the claude.exe session). Jonathan asked
// for that on Dec 11; it's the only thing ever typed there.
// sessionEffort: what this session runs at (started with, or typed since).
const EFFORTS = ['default', 'low', 'medium', 'high', 'xhigh', 'max'];
const validEffort = (v) => (EFFORTS.includes(v) ? v : 'default');
let savedEffort = validEffort(CONFIG.effort);
let sessionEffort = validEffort(process.env.CLAUDE_VOICE_EFFORT);
const effortInfo = () => ({ effort: savedEffort, sessionEffort });

const TYPER = path.join(DIR, 'type-into-session.ps1');
// level: one of EFFORTS (checked by the caller), so nothing else can be typed
const typeEffort = (level) =>
  new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', TYPER, '-TargetPid', String(process.ppid), '-Text', `/effort ${level}`],
      { timeout: 20000, windowsHide: true },
      (err, stdout) => {
        const out = String(stdout || '').trim();
        resolve(!err && /^ok\b/.test(out) ? null : err?.message || out || 'no answer');
      },
    );
  });

// Usage: the session's status line (statusline.js) saves the plan's 5-hour and
// weekly usage in status.json; the panel shows it under the chat's title.
const STATUS_PATH = path.join(DIR, 'status.json');
let usage = null;
const readUsage = () => {
  try {
    const s = JSON.parse(fs.readFileSync(STATUS_PATH, 'utf8'));
    return { fiveHour: s.fiveHour || null, weekly: s.weekly || null, effort: s.effort || null, at: s.at || null };
  } catch {
    return null;
  }
};

const log = (...parts) => process.stderr.write(`[claude-voice] ${parts.join(' ')}\n`);

// the hooks' secret (hook.js reads it): new each start, this PC only
const HOOK_PATH = path.join(DIR, 'hook.json');
const HOOK_SECRET = crypto.randomBytes(32).toString('hex');
try {
  fs.writeFileSync(HOOK_PATH, `${JSON.stringify({ port: CONFIG.port, secret: HOOK_SECRET })}\n`);
} catch (err) {
  log('could not write hook.json:', err.message);
}

// ---------- events for the phone (kept across restarts in history.jsonl) ----------
let events = [];
let nextId = 1;
try {
  events = fs
    .readFileSync(HISTORY, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .slice(-MAX_EVENTS);
  nextId = (events.length ? events[events.length - 1].id : 0) + 1;
} catch {
  // no history yet
}
const streams = new Set();
const pushEvent = (event) => {
  const e = { id: nextId++, at: new Date().toISOString(), ...event };
  events.push(e);
  if (events.length > MAX_EVENTS) events = events.slice(-MAX_EVENTS);
  fs.appendFile(HISTORY, `${JSON.stringify(e)}\n`, () => {});
  streams.forEach((res) => res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`));
  return e;
};

// ---------- whether Claude is working (so a reloaded panel knows) ----------
// On from a message (the panel's, or one typed in the Claude app / terminal,
// told by the prompt hook) or a progress note; off at a final reply or when
// the turn ends (the stop hook). turnFrom: who started the latest turn
// ('phone', 'app' or 'system'); the stop hook passes Claude's last words on
// only for 'app'.
let busy = false;
let busySince = null;
let turnFrom = null;
const setBusy = (on, from = turnFrom) => {
  const changed = busy !== on;
  busy = on;
  // kept after the turn: the stop hook comes after any final reply
  if (on) turnFrom = from;
  if (on && !busySince) busySince = new Date().toISOString();
  if (!on) busySince = null;
  if (!changed) return;
  // not part of the chat (like effort): every open panel's state
  const data = JSON.stringify({ type: 'turn', busy, busySince });
  streams.forEach((res) => res.write(`event: turn\ndata: ${data}\n\n`));
};
const busyInfo = () => ({ busy, busySince });

// ---------- MCP over stdio (newline-delimited JSON-RPC 2.0) ----------
const INSTRUCTIONS = [
  'Messages from the claude-voice channel come from Jonathan, talking to you from Chrome on his Android phone',
  `while he looks at the development site (${CONFIG.origin}, served by npm start with hot reload, so saved changes`,
  'show on his phone within seconds). Most are speech-to-text: expect transcription mistakes and read for intent.',
  'Answer through the reply tool, never only in the terminal: first a short acknowledgement of what you will do,',
  'then, while you work, a short progress note (final false) at each notable step: the phone keeps every one as a',
  'small thinking line under his message and does not read them aloud; when the request is finished, a brief',
  'summary of what you did with final set to true (that one is read aloud). Replies may be read aloud, so keep',
  'them short and speakable: plain sentences, no markdown, no code, no file paths unless he asks. If you need a',
  'decision from him, ask one short question with final true. Follow CLAUDE.md: never commit, push or deploy',
  'unless his message in this conversation says to.',
].join(' ');

const REPLY_TOOL = {
  name: 'reply',
  description:
    "Send a message to Jonathan's phone (shown in the dev site's Claude panel and optionally read aloud). Use it for every answer to a claude-voice message.",
  inputSchema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'What to tell him: short, plain, speakable sentences.' },
      final: {
        type: 'boolean',
        description: 'true when this finishes his request (or asks him a question); false for a progress note.',
      },
    },
    required: ['text'],
  },
};

let connected = false;
let connectedAt = null;
const writeMcp = (msg) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
const notifyClaude = (method, params) => writeMcp({ method, params });
const pendingPermissions = new Map(); // request_id -> event

const handleMcp = (msg) => {
  const { id, method, params } = msg;
  if (method === 'initialize') {
    writeMcp({
      id,
      result: {
        protocolVersion: params?.protocolVersion || '2025-06-18',
        capabilities: {
          experimental: { 'claude/channel': {}, 'claude/channel/permission': {} },
          tools: {},
        },
        serverInfo: { name: 'claude-voice', version: '1.0.0' },
        instructions: INSTRUCTIONS,
      },
    });
    return;
  }
  if (method === 'notifications/initialized') {
    connected = true;
    connectedAt = new Date().toISOString();
    log('connected to Claude Code');
    pushEvent({ type: 'session', state: 'connected' });
    return;
  }
  if (method === 'ping') {
    writeMcp({ id, result: {} });
    return;
  }
  if (method === 'tools/list') {
    writeMcp({ id, result: { tools: [REPLY_TOOL] } });
    return;
  }
  if (method === 'tools/call') {
    if (params?.name !== 'reply') {
      writeMcp({ id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } });
      return;
    }
    const text = String(params.arguments?.text || '').slice(0, 4000);
    const final = params.arguments?.final === true;
    pushEvent({ type: 'reply', text, final });
    setBusy(!final, turnFrom || 'phone');
    writeMcp({
      id,
      result: { content: [{ type: 'text', text: streams.size ? 'Shown on his phone.' : 'Saved; his phone will show it when the panel reconnects.' }] },
    });
    return;
  }
  if (method === 'notifications/claude/channel/permission_request') {
    const e = pushEvent({
      type: 'permission',
      request_id: String(params?.request_id || ''),
      tool_name: String(params?.tool_name || ''),
      description: String(params?.description || ''),
      input_preview: String(params?.input_preview || '').slice(0, 2000),
    });
    pendingPermissions.set(e.request_id, e);
    return;
  }
  if (id !== undefined && method) {
    writeMcp({ id, error: { code: -32601, message: `Method not found: ${method}` } });
  }
};

let inBuf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  inBuf += chunk;
  let nl;
  while ((nl = inBuf.indexOf('\n')) >= 0) {
    const line = inBuf.slice(0, nl).trim();
    inBuf = inBuf.slice(nl + 1);
    if (!line) continue;
    try {
      handleMcp(JSON.parse(line));
    } catch (err) {
      log('bad MCP message:', err.message);
    }
  }
});
process.stdin.on('end', () => {
  log('Claude Code closed the connection; exiting');
  setBusy(false);
  pushEvent({ type: 'session', state: 'disconnected' });
  setTimeout(() => process.exit(0), 100);
});

// ---------- HTTP API (only through Tailscale Serve) ----------
const tokenBuf = Buffer.from(CONFIG.token, 'utf8');
const tokenOk = (given) => {
  const g = Buffer.from(String(given || ''), 'utf8');
  return g.length === tokenBuf.length && crypto.timingSafeEqual(g, tokenBuf);
};
const recentMessages = [];

const sendJson = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('bad json'));
      }
    });
    req.on('error', reject);
  });

// What the hooks tell: a prompt typed into the session (the Claude app or its
// terminal) shows in the chat as his message; channel messages (already in
// the chat) and the session's own notices only mark it busy. When the turn
// ends, Claude's last words go to the chat only for a turn he typed there.
const SYSTEM_PROMPT = /^\s*<(task-notification|system-reminder|command-|local-command|bash-|user-prompt-submit-hook)/i;
const handleHook = (body) => {
  const text = String(body.text || '').trim().slice(0, 4000);
  if (body.event === 'prompt') {
    if (/^\s*<channel\b/i.test(text)) setBusy(true, 'phone');
    else if (!text || SYSTEM_PROMPT.test(text)) setBusy(true, turnFrom || 'system');
    else {
      pushEvent({ type: 'user', text, via: 'app' });
      setBusy(true, 'app');
    }
    return;
  }
  if (body.event === 'stop') {
    if (turnFrom === 'app' && text) pushEvent({ type: 'reply', text, final: true, via: 'app' });
    setBusy(false);
  }
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const route = url.pathname.replace(/^\/__claude-voice/, '') || '/';
  const login = req.headers['tailscale-user-login'];

  // the voice session's hooks (hook.js), on this PC: never through Serve
  // (Serve always says who's asking), with the secret from hook.json
  if (route === '/api/local/hook') {
    const secret = Buffer.from(String(req.headers['x-claude-voice-hook'] || ''), 'utf8');
    const want = Buffer.from(HOOK_SECRET, 'utf8');
    if (login || req.method !== 'POST' || secret.length !== want.length || !crypto.timingSafeEqual(secret, want)) {
      sendJson(res, 403, { error: 'forbidden' });
      return;
    }
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    handleHook(body);
    sendJson(res, 200, { ok: true });
    return;
  }

  // who: an allowed Tailscale login (set by Serve), with the install's token
  if (!login || !CONFIG.allowedLogins.includes(String(login).toLowerCase())) {
    log(`refused ${req.method} ${route}: no allowed Tailscale identity`);
    sendJson(res, 403, { error: 'forbidden' });
    return;
  }
  if (!tokenOk(req.headers['x-claude-voice-token'])) {
    log(`refused ${req.method} ${route}: bad token`);
    sendJson(res, 401, { error: 'unauthorized' });
    return;
  }
  // changes only from the dev site itself
  if (req.method !== 'GET') {
    if (req.headers.origin !== CONFIG.origin || !/^application\/json/.test(req.headers['content-type'] || '')) {
      sendJson(res, 403, { error: 'forbidden origin' });
      return;
    }
  }

  if (req.method === 'GET' && route === '/api/status') {
    sendJson(res, 200, { ok: true, connected, connectedAt, lastEventId: nextId - 1, ...effortInfo(), ...busyInfo() });
    return;
  }

  if (req.method === 'GET' && route === '/api/events') {
    const since = Number(url.searchParams.get('since') || 0);
    res.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      connection: 'keep-alive',
    });
    res.write(`retry: 2000\n\n`);
    res.write(
      `event: hello\ndata: ${JSON.stringify({ connected, lastEventId: nextId - 1, ...effortInfo(), ...busyInfo(), usage })}\n\n`,
    );
    events.filter((e) => e.id > since).forEach((e) => res.write(`id: ${e.id}\ndata: ${JSON.stringify(e)}\n\n`));
    streams.add(res);
    const beat = setInterval(() => res.write(': keep-alive\n\n'), 15000);
    req.on('close', () => {
      clearInterval(beat);
      streams.delete(res);
    });
    return;
  }

  if (req.method === 'POST' && route === '/api/message') {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    const text = String(body.text || '').trim().slice(0, 4000);
    if (!text) {
      sendJson(res, 400, { error: 'empty message' });
      return;
    }
    const now = Date.now();
    while (recentMessages.length && now - recentMessages[0] > 60000) recentMessages.shift();
    if (recentMessages.length >= MESSAGES_PER_MINUTE) {
      sendJson(res, 429, { error: 'too many messages, wait a minute' });
      return;
    }
    if (!connected) {
      sendJson(res, 503, { error: 'The Claude voice session is not running on the PC.' });
      return;
    }
    recentMessages.push(now);
    const via = body.via === 'voice' ? 'voice' : 'text';
    const e = pushEvent({ type: 'user', text, via });
    setBusy(true, 'phone');
    notifyClaude('notifications/claude/channel', {
      content: text,
      meta: { chat_id: 'phone', message_id: String(e.id), via },
    });
    log(`message ${e.id} (${via}) sent to Claude`);
    sendJson(res, 200, { ok: true, id: e.id });
    return;
  }

  if (req.method === 'POST' && route === '/api/effort') {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    if (!EFFORTS.includes(body.level)) {
      sendJson(res, 400, { error: 'unknown effort level' });
      return;
    }
    try {
      const current = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
      if (body.level === 'default') delete current.effort;
      else current.effort = body.level;
      fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(current, null, 2)}\n`);
    } catch (err) {
      sendJson(res, 500, { error: `could not save: ${err.message}` });
      return;
    }
    savedEffort = body.level;
    // and now, in the running session: /effort typed into its terminal
    let typed = false;
    let typeError = null;
    if (connected && body.level !== 'default') {
      typeError = await typeEffort(body.level);
      typed = !typeError;
      if (typed) sessionEffort = body.level;
      log(typed ? `typed /effort ${body.level} into the session` : `could not type /effort: ${typeError}`);
    }
    // not part of the chat: keeps every open panel's drop-down in step
    const data = JSON.stringify({ type: 'effort', ...effortInfo() });
    streams.forEach((s) => s.write(`event: effort\ndata: ${data}\n\n`));
    log(`effort for the next start: ${savedEffort}`);
    sendJson(res, 200, { ok: true, typed, typeError, ...effortInfo() });
    return;
  }

  if (req.method === 'POST' && route === '/api/permission') {
    let body;
    try {
      body = await readBody(req);
    } catch (err) {
      sendJson(res, 400, { error: err.message });
      return;
    }
    const requestId = String(body.request_id || '');
    const behavior = body.behavior === 'allow' ? 'allow' : body.behavior === 'deny' ? 'deny' : null;
    if (!behavior || !pendingPermissions.has(requestId)) {
      sendJson(res, 400, { error: 'unknown or already answered request' });
      return;
    }
    pendingPermissions.delete(requestId);
    notifyClaude('notifications/claude/channel/permission', { request_id: requestId, behavior });
    pushEvent({ type: 'permission_result', request_id: requestId, behavior });
    log(`permission ${requestId}: ${behavior}`);
    sendJson(res, 200, { ok: true });
    return;
  }

  sendJson(res, 404, { error: 'not found' });
});

// status.json is rewritten whenever the status line refreshes: pass changes on
usage = readUsage();
fs.watchFile(STATUS_PATH, { interval: 3000 }, () => {
  const next = readUsage();
  if (!next || JSON.stringify(next) === JSON.stringify(usage)) return;
  usage = next;
  const data = JSON.stringify({ type: 'usage', usage });
  streams.forEach((res) => res.write(`event: usage\ndata: ${data}\n\n`));
});

server.on('error', (err) => log('HTTP server error:', err.message));
server.listen(CONFIG.port, '127.0.0.1', () => log(`listening on 127.0.0.1:${CONFIG.port}`));
