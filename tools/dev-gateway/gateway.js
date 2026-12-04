#!/usr/bin/env node
// Dev gateway: sits between Tailscale Serve and the dev server so that opening
// the phone address starts the dev server when it isn't running.
//
//   phone -> Tailscale Serve (tailnet only) -> this gateway (127.0.0.1:3099)
//         -> dev server (127.0.0.1:3000, npm start)
//
// Dev server up: every request and the live-update websocket pass straight
// through. Dev server down: the gateway starts `npm --prefix frontend start`
// (once) and answers with a "starting" page that reloads itself when the site
// is ready. Listens on 127.0.0.1 only. Started at Windows logon by install.ps1.
'use strict';

const http = require('http');
const net = require('net');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..');
const httpProxy = require(path.join(REPO, 'frontend', 'node_modules', 'http-proxy'));

const PORT = 3099;
const DEV = { host: '127.0.0.1', port: 3000 };
const LOG = path.join(__dirname, 'gateway.log');
const DEV_LOG = path.join(__dirname, 'devserver.log');

const log = (msg) => fs.appendFile(LOG, `${new Date().toISOString()} ${msg}\n`, () => {});

const devUp = () =>
  new Promise((resolve) => {
    const s = net.connect(DEV.port, DEV.host);
    s.setTimeout(800);
    s.once('connect', () => {
      s.destroy();
      resolve(true);
    });
    s.once('error', () => resolve(false));
    s.once('timeout', () => {
      s.destroy();
      resolve(false);
    });
  });

// ---------- starting the dev server ----------
let starting = null; // { since, child }
const startDev = () => {
  if (starting && Date.now() - starting.since < 3 * 60 * 1000) return;
  log('dev server not running: starting npm start');
  const out = fs.openSync(DEV_LOG, 'a');
  const child = spawn('cmd.exe', ['/d', '/s', '/c', 'npm --prefix frontend start'], {
    cwd: REPO,
    env: { ...process.env, BROWSER: 'none' },
    detached: true,
    windowsHide: true,
    stdio: ['ignore', out, out],
  });
  child.unref();
  child.on('exit', (code) => {
    log(`npm start exited (${code})`);
    starting = null;
  });
  starting = { since: Date.now(), child };
};

const STARTING_PAGE = `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Starting the dev server…</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0908;color:#f5d16b;font:600 17px system-ui,sans-serif;text-align:center}
.s{width:46px;height:46px;margin:0 auto 18px;border-radius:50%;border:4px solid rgba(245,209,107,.25);border-top-color:#f5d16b;animation:r .9s linear infinite}
small{display:block;margin-top:8px;color:rgba(255,255,255,.55);font-weight:400;font-size:13px}@keyframes r{to{transform:rotate(360deg)}}</style></head>
<body><div><div class="s"></div>Starting the dev server…<small>This page opens the site by itself when it's ready (about 30 seconds).</small></div>
<script>(function poll(){fetch('/__dev-gateway/status',{cache:'no-store'}).then(function(r){return r.json()}).then(function(s){if(s.ready)location.reload();else setTimeout(poll,1500)}).catch(function(){setTimeout(poll,2000)})})();</script>
</body></html>`;

// ---------- proxy ----------
const proxy = httpProxy.createProxyServer({ target: `http://${DEV.host}:${DEV.port}`, ws: true, xfwd: false });
proxy.on('error', (err, req, res) => {
  if (res && res.writeHead && !res.headersSent) {
    startDev();
    res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end(STARTING_PAGE);
  } else if (res && res.destroy) res.destroy();
});

// "ready" = the dev server answers and has finished its first compile
const devReady = () =>
  new Promise((resolve) => {
    const r = http.get({ ...DEV, path: '/', timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    r.on('error', () => resolve(false));
    r.on('timeout', () => {
      r.destroy();
      resolve(false);
    });
  });

const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/__dev-gateway/status')) {
    const ready = await devReady();
    if (!ready && !(await devUp())) startDev();
    res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
    res.end(JSON.stringify({ ready }));
    return;
  }
  if (await devUp()) {
    proxy.web(req, res);
    return;
  }
  startDev();
  res.writeHead(503, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end(STARTING_PAGE);
});

server.on('upgrade', (req, socket, head) => {
  proxy.ws(req, socket, head);
});

server.on('error', (err) => {
  log(`gateway error: ${err.message}`);
  if (err.code === 'EADDRINUSE') process.exit(0); // already running
});
server.listen(PORT, '127.0.0.1', () => log(`gateway listening on 127.0.0.1:${PORT}`));
