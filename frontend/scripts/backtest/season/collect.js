// Season backtest data: every finished game of this season, with what the
// app's pick engine saw and picked (entry.js), one JSON file per league.
//   node scripts/backtest/season/collect.js OUT_DIR [--leagues=nfl,nba,mlb,nhl]
//     [--from=YYYYMMDD --to=YYYYMMDD --suffix=-2026]  (a past season, by dates)
// The files are data, not code: keep them out of git.
const fs = require('fs');
const os = require('os');
const path = require('path');

const args = process.argv.slice(2);
const outDir = path.resolve(args.find((a) => !a.startsWith('--')) || '.');
const opt = (name, fallback) => (args.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || fallback;
const leagues = opt('leagues', 'nfl,nba,mlb,nhl').split(',');
const log = (...m) => console.log('[collect]', ...m);

const bundle = () =>
  new Promise((resolve, reject) => {
    // eslint-disable-next-line global-require, import/no-extraneous-dependencies
    const webpack = require('webpack');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'season-collect-'));
    webpack(
      {
        mode: 'none',
        target: 'node',
        entry: path.join(__dirname, 'entry.js'),
        output: { path: dir, filename: 'collect.cjs', library: { type: 'commonjs2' } },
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
        return resolve(path.join(dir, 'collect.cjs'));
      },
    );
  });

const main = async () => {
  process.env.MODEL_RESULTS_PUBLIC = path.join(__dirname, '..', '..', '..', 'public');
  // eslint-disable-next-line global-require, import/no-dynamic-require
  const app = require(await bundle());
  fs.mkdirSync(outDir, { recursive: true });
  for (const lg of leagues) {
    const started = Date.now();
    // eslint-disable-next-line no-await-in-loop
    const rows =
      lg === 'ufc'
        ? await app.collectUfc({ log, from: opt('from', '20260101'), to: opt('to', '20261231') })
        : await app.collect(lg, { log, from: opt('from', null), to: opt('to', null) });
    fs.writeFileSync(path.join(outDir, `${lg}${opt('suffix', '')}.json`), JSON.stringify(rows));
    log(`${lg}: wrote ${rows.length} games in ${Math.round((Date.now() - started) / 1000)}s`);
  }
};

main()
  .catch((e) => log('failed:', e.stack || e.message))
  .finally(() => setTimeout(() => process.exit(0), 100));
