// The hourly model picks job (GitHub Actions: .github/workflows/model-picks.yml).
// Makes every upcoming game's picks with the app's own code, freezes them once
// the game starts, grades them once it's final, and writes it all into the
// site's D1 database through Cloudflare's API. The page only reads them, so
// every visitor sees the same picks and grades (see entry.js and
// src/sports/shared/api/modelGrading.js).
//
//   node scripts/model-picks/run.js [--leagues=nfl,nba,mlb,nhl,ufc] [--minutes=40] [--backfill] [--dry]
//   node scripts/model-picks/run.js --preview [--leagues=...]
//   node scripts/model-picks/run.js --props [--leagues=...] [--minutes=20] [--past=100] [--dry]
//   node scripts/model-picks/run.js --parlays [--leagues=nfl,nba,nhl,mlb] [--minutes=25] [--dry]
//
// --preview regrades the season on this PC with the rules in this checkout and
// touches no database: the grades go to public/model-preview/ (git-ignored),
// which the dev server's pages show until the live database has that rules
// version. For looking at new rules before they go live.
//
// --props records player prop lines instead (propLines.js; the live database
// only): every game's DraftKings lines (a pregame snapshot, then the final
// lines), and past games as far back as ESPN keeps them, up to --past of them
// a league a run.
//
// --parlays makes each upcoming game's PARLAY (MODEL) once for
// everyone (parlays.js; the live database only), reading the stored model
// picks and the NFL's SportsGameOdds prices through the live site.
//
// Needs CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (a token with D1 edit) and
// D1_DATABASE_ID (the database to fill: the live or the test one). --dry (or
// no token) reads nothing, writes nothing and prints what it would do.
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || fallback;
const flag = (name) => args.includes(`--${name}`);
const log = (...m) => console.log('[model-picks]', ...m);

const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, D1_DATABASE_ID: database } = process.env;
const preview = flag('preview');
const dry = preview || flag('dry') || !(account && token && database);
const leagues = opt('leagues', 'nfl,nba,mlb,nhl,ufc').split(',');
const minutes = Number(opt('minutes', '40'));

const bundle = () =>
  new Promise((resolve, reject) => {
    // webpack comes with react-scripts; it understands the app's ES modules
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    const webpack = require('webpack');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-picks-'));
    webpack(
      {
        mode: 'none',
        target: 'node',
        entry: path.join(__dirname, 'entry.js'),
        output: { path: dir, filename: 'model-picks.cjs', library: { type: 'commonjs2' } },
        resolve: { extensions: ['.js', '.json'] },
        module: { rules: [{ test: /\.m?js$/, resolve: { fullySpecified: false } }] },
        devtool: false,
        performance: { hints: false },
        optimization: { minimize: false },
        plugins: [new webpack.DefinePlugin({ 'process.env.NODE_ENV': JSON.stringify('production') })],
      },
      (err, result) => {
        if (err) return reject(err);
        if (result.hasErrors()) return reject(new Error(result.toString({ all: false, errors: true })));
        return resolve(path.join(dir, 'model-picks.cjs'));
      },
    );
  });

// D1 over Cloudflare's HTTP API: one statement per call, retried on a hiccup.
// Calls are spaced out to stay under the API's rate limit (1,200 calls per
// five minutes): a first run under new rules stores a whole season.
const SPACING_MS = 300;
let nextCall = 0;
const turn = async () => {
  const wait = nextCall - Date.now();
  nextCall = Math.max(Date.now(), nextCall) + SPACING_MS;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
};
const d1 = {
  calls: 0,
  rowsRead: 0,
  rowsWritten: 0,
  size: null, // the database's size in bytes after the last write
  async query(sql, params = []) {
    const url = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;
    for (let attempt = 1; ; attempt += 1) {
      // eslint-disable-next-line no-await-in-loop
      await turn();
      d1.calls += 1;
      let limited = false;
      try {
        // eslint-disable-next-line no-await-in-loop
        const response = await fetch(url, {
          method: 'POST',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ sql, params }),
        });
        // eslint-disable-next-line no-await-in-loop
        const json = await response.json().catch(() => null);
        if (json?.success) {
          const meta = json.result?.[0]?.meta || {};
          d1.rowsRead += Number(meta.rows_read) || 0;
          d1.rowsWritten += Number(meta.rows_written) || 0;
          if (Number(meta.size_after)) d1.size = Number(meta.size_after);
          return json.result?.[0]?.results || [];
        }
        const why = JSON.stringify(json?.errors || response.status);
        limited = response.status === 429;
        if (attempt >= 5 || (response.status >= 400 && response.status < 500 && !limited)) {
          throw new Error(`D1: ${why}`);
        }
      } catch (error) {
        if (attempt >= 5 || /^D1:/.test(error.message)) throw error;
      }
      // eslint-disable-next-line no-await-in-loop
      await new Promise((r) => setTimeout(r, (limited ? 15000 : 2000) * attempt));
    }
  },
};

// --preview: every grade in <league>.json, the past games' picks in one file a
// day (the date in ESPN's start time), in the shapes the API answers with
const savePreview = (lg, { key, grades, past }) => {
  const dir = path.join(process.env.MODEL_RESULTS_PUBLIC, 'model-preview');
  fs.rmSync(path.join(dir, lg), { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, lg), { recursive: true });
  const byId = Object.fromEntries(grades.map((g) => [g.id, g.grade]));
  fs.writeFileSync(path.join(dir, `${lg}.json`), JSON.stringify({ key, league: lg, games: grades.length, grades: byId }));
  const days = {};
  past.forEach((p) => {
    const day = String(p.date || '').slice(0, 10);
    days[day] = days[day] || {};
    days[day][p.id] = { ...p.found, updatedAt: p.at, frozen: true };
  });
  Object.entries(days).forEach(([day, picks]) =>
    fs.writeFileSync(path.join(dir, lg, `${day}.json`), JSON.stringify({ key, picks })),
  );
};

const main = async () => {
  if (typeof fetch !== 'function') throw new Error(`Node ${process.version} has no fetch`);
  // on GitHub a missing secret must fail the run, not quietly do a dry run
  if (process.env.GITHUB_ACTIONS && !flag('dry') && dry) {
    throw new Error('CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN and D1_DATABASE_ID must be set');
  }
  const started = Date.now();
  process.env.MODEL_RESULTS_PUBLIC = path.join(__dirname, '..', '..', 'public');
  // --parlays reads the stored model picks and the NFL's SportsGameOdds
  // slate (the same cached slate the pages get) through the live site; the
  // picks run reads the stored grades there too (betting model 1.1: each
  // pick's history rows use the lines stored for past games)
  if (!process.env.MODEL_RESULTS_SOURCE) process.env.MODEL_RESULTS_SOURCE = 'https://jonathanrainey.dev';
  log(dry ? 'dry run: nothing is read or written' : `writing to D1 database ${database.slice(0, 8)}…`);
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const app = require(process.env.MODEL_PICKS_BUNDLE || (await bundle()));
  const deadline = started + minutes * 60 * 1000;
  const d1Stats = () => ({
    d1: d1.calls,
    rowsRead: d1.rowsRead,
    rowsWritten: d1.rowsWritten,
    ...(d1.size ? { dbMB: Math.round(d1.size / 1e5) / 10 } : {}),
  });
  if (flag('parlays')) {
    const out = await app.recordParlays({
      db: dry ? null : d1,
      leagues: leagues.filter((l) => l !== 'ufc'),
      deadline,
      log,
    });
    log(`done in ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify({ ...app.stats(), ...d1Stats() }));
    if (Object.values(out).every((r) => r.error)) process.exitCode = 1;
    return;
  }
  if (flag('props')) {
    const past = Number(opt('past', '')) || undefined;
    const out = await app.recordPropLines({ db: dry ? null : d1, leagues, deadline, backfillGames: past, log });
    log(`done in ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify({ ...app.stats(), ...d1Stats() }));
    if (Object.values(out).every((r) => r.error)) process.exitCode = 1;
    return;
  }
  let failed = 0;
  for (const lg of leagues) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const result = await app.runLeague(lg, { db: dry ? null : d1, dry, backfill: flag('backfill'), deadline, log });
      if (preview) savePreview(lg, result);
    } catch (error) {
      failed += 1;
      log(`${lg}: failed (${error.message})`);
    }
  }
  log(`done in ${Math.round((Date.now() - started) / 1000)}s`, JSON.stringify({ ...app.stats(), ...d1Stats() }));
  if (failed === leagues.length) process.exitCode = 1;
};

main()
  .catch((error) => {
    log(`failed: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    // open sockets / timers in the app code mustn't hold the job open
    setTimeout(() => process.exit(process.exitCode || 0), 100);
  });
