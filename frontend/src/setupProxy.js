// Dev-server version of the Cloudflare Pages proxy functions in /frontend/functions,
// so `npm start` serves the same /espn and /nflverse paths as production.
// Create React App loads this file automatically; it is not part of the app bundle.
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');

const RULES = {
  '/espn/site': 'https://site.api.espn.com',
  '/espn/web': 'https://site.web.api.espn.com',
  '/espn/core': 'https://sports.core.api.espn.com',
  '/nflverse': 'https://github.com/nflverse/nflverse-data/releases/download',
};

const forward = (url, res, redirectsLeft = 3) => {
  https
    .get(url, { headers: { accept: '*/*' } }, (upstream) => {
      const { statusCode, headers } = upstream;
      if (statusCode >= 300 && statusCode < 400 && headers.location && redirectsLeft > 0) {
        upstream.resume();
        forward(new URL(headers.location, url).toString(), res, redirectsLeft - 1);
        return;
      }
      res.writeHead(statusCode, { 'content-type': headers['content-type'] || 'application/octet-stream' });
      upstream.pipe(res);
    })
    .on('error', (error) => {
      res.writeHead(502, { 'content-type': 'text/plain' });
      res.end(`Proxy error: ${error.message}`);
    });
};

// SportsGameOdds (DraftKings anytime TD odds). Key from SGO_API_KEY in frontend/.env.local.
const SGO_API = 'https://api.sportsgameodds.com/v2';
const SGO_PARAMS = [
  'leagueID',
  'oddsAvailable',
  'bookmakerID',
  'startsAfter',
  'startsBefore',
  'limit',
  'cursor',
  'includeOpposingOdds',
  'oddID',
  'eventIDs',
  'live',
];

const sgoApi = (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.replace(/^\/+/, '') !== 'events') {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('Not found');
    return;
  }
  if (!process.env.SGO_API_KEY) {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'SGO_API_KEY is not configured' }));
    return;
  }
  const search = new URLSearchParams();
  SGO_PARAMS.forEach((key) => {
    if (url.searchParams.has(key)) search.set(key, url.searchParams.get(key));
  });
  // SportsGameOdds also accepts the key as the apiKey query parameter.
  search.set('apiKey', process.env.SGO_API_KEY);
  forward(`${SGO_API}/events?${search}`, res);
};

// Accounts (/api): the Pages Function in frontend/functions/api runs under
// Wrangler, not here. Start it beside `npm start` with a local D1 database:
//   npx wrangler@3 pages dev --port 8788 --d1 DB=<any-id> -- (from frontend/)
// and /api requests are passed to it. Without it, the ACCOUNT panel says
// accounts aren't available.
const ACCOUNTS_DEV = { host: '127.0.0.1', port: 8788 };

const accountsApi = (req, res) => {
  const headers = { ...req.headers, host: `${ACCOUNTS_DEV.host}:${ACCOUNTS_DEV.port}` };
  // the function only accepts changes from its own pages; to it, this is one
  if (headers.origin) headers.origin = `http://${headers.host}`;
  const upstream = http.request(
    { ...ACCOUNTS_DEV, method: req.method, path: `/api${req.url}`, headers },
    (response) => {
      res.writeHead(response.statusCode, response.headers);
      response.pipe(res);
    },
  );
  upstream.on('error', () => {
    // the sign-in check every page makes: answered here, so the console
    // doesn't show a failed request on every load (account.js reads
    // `unavailable` the same way it reads a 503)
    if (req.method === 'GET' && req.url.split('?')[0] === '/auth/me') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ user: null, unavailable: true }));
      return;
    }
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'The accounts server is not running (see setupProxy.js).' }));
  });
  req.pipe(upstream);
};

// Road trips (/api/trips): passed to a deployed copy of the site, so the dev
// server opens the same trips (and the same accounts) as the live and test
// sites, which keep them in the live database. ROADTRIP_API in
// frontend/.env.development.local picks another copy, e.g.
// http://127.0.0.1:8788 for a local `wrangler pages dev`.
const TRIPS_API = process.env.ROADTRIP_API || 'https://test.jonathanrainey.dev';

const tripsApi = (req, res) => {
  const target = new URL(`/api/trips${req.url === '/' ? '' : req.url}`, TRIPS_API);
  const client = target.protocol === 'https:' ? https : http;
  const headers = { ...req.headers, host: target.host };
  // the function only accepts changes from its own pages; to it, this is one
  if (headers.origin) headers.origin = target.origin;
  delete headers.referer;
  delete headers['accept-encoding'];
  const upstream = client.request(target, { method: req.method, headers }, (response) => {
    const out = { ...response.headers };
    // the sign-in cookie is for this dev address; http://127.0.0.1 can't keep a Secure one
    if (out['set-cookie']) out['set-cookie'] = out['set-cookie'].map((c) => c.replace(/;s*Secure/i, ''));
    res.writeHead(response.statusCode, out);
    response.pipe(res);
  });
  upstream.on('error', () => {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `Couldn't reach the trips server (${TRIPS_API}).` }));
  });
  req.pipe(upstream);
};

// Model picks and results (/api/model-picks, /api/model-results): read from a
// deployed copy of the site, whose database the hourly job fills: the live
// site (since Dec 22; the test site's code, and so its picks, stopped at model
// 1.0). MODEL_API in .env.development.local picks another.
const MODEL_API = process.env.MODEL_API || 'https://jonathanrainey.dev';
const modelApi = (prefix, base = MODEL_API) => (req, res) => {
  const target = new URL(`/api/${prefix}${req.url}`, base);
  const client = target.protocol === 'https:' ? https : http;
  const upstream = client.request(target, { method: 'GET', headers: { accept: 'application/json' } }, (response) => {
    res.writeHead(response.statusCode, response.headers);
    response.pipe(res);
  });
  upstream.on('error', () => {
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: `Couldn't reach ${base}.` }));
  });
  upstream.end();
};

// SITE UPDATED (LastUpdated): the dev server shows the live site's last build
// (the last push to main), so both say the same; the dev server's own start
// time (public/build-info.json, written by npm start) if the live site can't
// be reached.
const LIVE_SITE = 'https://jonathanrainey.dev';
const liveBuildInfo = (req, res) => {
  const local = () => {
    try {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(fs.readFileSync(path.join(__dirname, '..', 'public', 'build-info.json')));
    } catch {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
    }
  };
  https
    .get(`${LIVE_SITE}/build-info.json`, { headers: { accept: 'application/json' }, timeout: 5000 }, (upstream) => {
      if (upstream.statusCode !== 200) {
        upstream.resume();
        local();
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      upstream.pipe(res);
    })
    .on('timeout', function onTimeout() {
      this.destroy(new Error('timed out'));
    })
    .on('error', () => {
      if (!res.headersSent) local();
    });
};

module.exports = function setupProxy(app) {
  app.get('/build-info.json', liveBuildInfo);
  app.use('/api/model-picks', modelApi('model-picks'));
  // PARLAY's MODEL slip: the live site's (one set for everyone,
  // made by the model-picks job into the live database), so the dev server
  // shows the same picks as the live site
  app.use('/api/parlays', modelApi('parlays', LIVE_SITE));
  app.use('/api/model-results', modelApi('model-results'));
  app.use('/api/trips', tripsApi);
  app.use('/api', accountsApi);
  app.use('/sgo', sgoApi);
  Object.entries(RULES).forEach(([prefix, target]) => {
    // Express strips the mount prefix, so req.url is the remainder (path + query).
    app.use(prefix, (req, res) => forward(`${target}${req.url}`, res));
  });
};
