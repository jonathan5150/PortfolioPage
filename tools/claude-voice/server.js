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
// Every HTTP request must come through Tailscale Serve from an allowed
// Tailscale login (Serve sets Tailscale-User-Login and drops any copy a client
// sends), carry the per-install token, and (for changes) come from the dev
// site's own origin. The server listens on 127.0.0.1 only.
'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');

const DIR = __dirname;
const CONFIG = JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8'));
const HISTORY = path.join(DIR, 'history.jsonl');
const MAX_EVENTS = 300;
const MAX_BODY = 16 * 1024;
const MESSAGES_PER_MINUTE = 20;

const log = (...parts) => process.stderr.write(`[claude-voice] ${parts.join(' ')}\n`);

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

// ---------- MCP over stdio (newline-delimited JSON-RPC 2.0) ----------
const INSTRUCTIONS = [
  'Messages from the claude-voice channel come from Jonathan, talking to you from Chrome on his Android phone',
  `while he looks at the development site (${CONFIG.origin}, served by npm start with hot reload, so saved changes`,
  'show on his phone within seconds). Most are speech-to-text: expect transcription mistakes and read for intent.',
  'Answer through the reply tool, never only in the terminal: first a short acknowledgement of what you will do,',
  'then, when the request is finished, a brief summary with final set to true. Replies may be read aloud, so keep',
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

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const route = url.pathname.replace(/^\/__claude-voice/, '') || '/';
  const login = req.headers['tailscale-user-login'];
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
    sendJson(res, 200, { ok: true, connected, connectedAt, lastEventId: nextId - 1 });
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
    res.write(`event: hello\ndata: ${JSON.stringify({ connected, lastEventId: nextId - 1 })}\n\n`);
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
    notifyClaude('notifications/claude/channel', {
      content: text,
      meta: { chat_id: 'phone', message_id: String(e.id), via },
    });
    log(`message ${e.id} (${via}) sent to Claude`);
    sendJson(res, 200, { ok: true, id: e.id });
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

server.on('error', (err) => log('HTTP server error:', err.message));
server.listen(CONFIG.port, '127.0.0.1', () => log(`listening on 127.0.0.1:${CONFIG.port}`));
