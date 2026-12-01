// Two-condition spots: every pair of simple conditions (who's favoured and by
// how much, line moves, total size, ESPN's model, rest) with every side, ranked
// by the worse of this season's and last season's return, so a spot has to
// have held up in both to rank well.
//   node combos.js DATA_DIR LEAGUE [--market=total] [--top=25] [--basis=close] [--min=0.06]
const fs = require('fs');
const path = require('path');
const { real, implied, load, markets, result, priceOf, usable, tally, fmt } = require('./lib');

const [dir, lg] = process.argv.slice(2);
const opt = (name, fallback) =>
  (process.argv.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || fallback;
const basis = opt('basis', lg === 'nba' ? 'open' : 'close');
const top = Number(opt('top', '25'));
const only = opt('market', null);
const minShare = Number(opt('min', '0.06'));

const other = (s) => ({ home: 'away', away: 'home', over: 'under', under: 'over' })[s];
const fav = (m) => (m.ml.home <= m.ml.away ? 'home' : 'away');
const lineFav = (m) => (m.spread.homeLine < 0 ? 'home' : m.spread.homeLine > 0 ? 'away' : fav(m));
const mlMove = (m) =>
  real(m.ml.openHome) && real(m.ml.closeHome) ? implied(m.ml.closeHome) - implied(m.ml.openHome) : null;
const totalMove = (m) =>
  Number.isFinite(m.total.openLine) && Number.isFinite(m.total.closeLine) ? m.total.closeLine - m.total.openLine : null;
const modelHome = (row) => (row.predictor && Number.isFinite(row.predictor.home) ? row.predictor.home / 100 : null);

const current = load(dir, lg);
const prevFile = path.join(dir, `${lg}-prev.json`);
const prev = fs.existsSync(prevFile) ? load(dir, `${lg}-prev`) : null;

// total size terciles from this season's lines
const lines = current
  .map((r) => markets(r, basis))
  .filter((m) => m && Number.isFinite(m.total.line))
  .map((m) => m.total.line)
  .sort((a, b) => a - b);
const t1 = lines[Math.floor(lines.length / 3)];
const t2 = lines[Math.floor((2 * lines.length) / 3)];

const CONDS = [
  ['home fav', (m) => fav(m) === 'home'],
  ['away fav', (m) => fav(m) === 'away'],
  ['fav -200 or more', (m) => m.ml[fav(m)] <= -200],
  ['fav -199..-150', (m) => m.ml[fav(m)] > -200 && m.ml[fav(m)] <= -150],
  ['fav shorter than -150', (m) => m.ml[fav(m)] > -150],
  [`total < ${t1}`, (m) => m.total.line < t1],
  [`total ${t1}..${t2}`, (m) => m.total.line >= t1 && m.total.line <= t2],
  [`total > ${t2}`, (m) => m.total.line > t2],
  ['ML moved to home', (m) => (mlMove(m) ?? 0) >= 0.02],
  ['ML moved to away', (m) => (mlMove(m) ?? 0) <= -0.02],
  ['ML steady', (m) => mlMove(m) !== null && Math.abs(mlMove(m)) < 0.02],
  ['total moved up', (m) => (totalMove(m) ?? 0) > 0],
  ['total moved down', (m) => (totalMove(m) ?? 0) < 0],
  ['total steady', (m) => totalMove(m) === 0],
  ['over is plus money', (m) => m.total.over >= 100],
  ['under is plus money', (m) => m.total.under >= 100],
  ['model likes the fav more', (m, row) => {
    const p = modelHome(row);
    if (p === null) return false;
    const f = fav(m);
    return (f === 'home' ? p : 1 - p) > implied(m.ml[f]);
  }],
  ['model likes the dog more', (m, row) => {
    const p = modelHome(row);
    if (p === null) return false;
    const f = fav(m);
    return (f === 'home' ? p : 1 - p) < implied(m.ml[f]) - 0.03;
  }],
  ['home rested more', (m, row) => !!row.rest && row.rest.home - row.rest.away >= 1],
  ['away rested more', (m, row) => !!row.rest && row.rest.away - row.rest.home >= 1],
].filter(([, fn]) => current.some((r) => {
  const m = markets(r, basis);
  return m && fn(m, r);
}));

const SIDES = {
  winner: [['home', () => 'home'], ['away', () => 'away'], ['fav', (m) => fav(m)], ['dog', (m) => other(fav(m))]],
  spread: [
    ['home', () => 'home'],
    ['away', () => 'away'],
    ['line fav', (m) => lineFav(m)],
    ['line dog', (m) => other(lineFav(m))],
  ],
  total: [['over', () => 'over'], ['under', () => 'under']],
};

const score = (rows, market, conds, side) => {
  const bets = [];
  rows.forEach((row) => {
    const m = markets(row, basis);
    if (!m || !usable(m, market)) return;
    if (!conds.every(([, fn]) => fn(m, row))) return;
    const s = side(m);
    bets.push({ price: priceOf(m, market, s), res: result(m, market, s) });
  });
  return tally(bets);
};

console.log(`${lg.toUpperCase()} at the ${basis} price; total terciles ${t1} / ${t2}`);
['winner', 'spread', 'total']
  .filter((k) => !only || k === only)
  .forEach((market) => {
    const out = [];
    const pairs = [];
    CONDS.forEach((a, i) => {
      pairs.push([a]);
      CONDS.slice(i + 1).forEach((b) => pairs.push([a, b]));
    });
    pairs.forEach((conds) =>
      SIDES[market].forEach(([sideName, side]) => {
        const now = score(current, market, conds, side);
        if (now.n < current.length * minShare || now.units <= 0) return;
        const before = prev ? score(prev, market, conds, side) : null;
        out.push({ name: `${conds.map((c) => c[0]).join(' & ')} -> ${sideName}`, now, before });
      }),
    );
    const worse = (r) => Math.min(r.now.roi, r.before && r.before.n >= 25 ? r.before.roi : -1);
    out.sort((a, b) => worse(b) - worse(a) || b.now.units - a.now.units);
    console.log(`\n${market.toUpperCase()}: profitable this season (${Math.ceil(current.length * minShare)}+ bets), best worse-season first`);
    out.slice(0, top).forEach((r) =>
      console.log(`  ${r.name.padEnd(58)} now ${fmt(r.now)}${r.before ? `   | last ${fmt(r.before)}` : ''}`),
    );
  });
