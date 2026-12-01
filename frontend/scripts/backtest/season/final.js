// The rules the app now uses for each market (src/sports/shared/league/
// leaguePicks.js), scored this season and last season at flat 1-unit stakes.
// A rule returns the side, or null for no pick in that market.
//   node final.js DATA_DIR [mlb nhl nba]
const fs = require('fs');
const path = require('path');
const { real, implied, load, markets, result, priceOf, usable, tally, fmt } = require('./lib');

const fav = (m) => (m.ml.home <= m.ml.away ? 'home' : 'away');
const lineFav = (m) => (m.spread.homeLine < 0 ? 'home' : m.spread.homeLine > 0 ? 'away' : fav(m));
const other = (s) => ({ home: 'away', away: 'home' })[s];
const mlMove = (m) =>
  real(m.ml.openHome) && real(m.ml.closeHome) ? implied(m.ml.closeHome) - implied(m.ml.openHome) : null;
const steady = (m) => mlMove(m) !== null && Math.abs(mlMove(m)) < 0.02;
const totalMove = (m) =>
  Number.isFinite(m.total.openLine) && Number.isFinite(m.total.closeLine) ? m.total.closeLine - m.total.openLine : null;

const RULES = {
  mlb: {
    basis: 'close',
    winner: (m) => (m.total.line > 8.5 && steady(m) ? 'away' : null),
    spread: (m) => {
      const f = m.ml[fav(m)];
      return f > -200 && f <= -150 && m.total.line > 8.5 ? 'away' : null;
    },
    total: (m) => (m.total.line > 8.5 && (totalMove(m) ?? 0) > 0 ? 'under' : null),
  },
  // NBA: only the total changes (the moneyline and spread stay as they were)
  nba: {
    basis: 'close',
    total: (m, row) => {
      const mv = totalMove(m);
      if (mv === null || mv === 0) return null;
      const homeRested = !!row.rest && row.rest.home - row.rest.away >= 1;
      if (mv > 0 && homeRested) return 'over';
      if (mv < 0 && m.ml[fav(m)] > -150) return 'under';
      return null;
    },
  },
  nhl: {
    basis: 'close',
    winner: (m) => (m.ml[fav(m)] > -150 && steady(m) ? 'away' : null),
    spread: (m) => (fav(m) === 'home' && m.ml.home > -150 ? other(lineFav(m)) : null),
    total: (m) => {
      const mv = totalMove(m);
      return mv === null || Math.abs(mv) < 0.5 ? null : mv > 0 ? 'over' : 'under';
    },
  },
};

const dir = process.argv[2];
const leagues = process.argv.slice(3).length ? process.argv.slice(3) : Object.keys(RULES);
leagues.forEach((lg) => {
  const rules = RULES[lg];
  const seasons = [['this season', load(dir, lg)]];
  if (fs.existsSync(path.join(dir, `${lg}-prev.json`))) seasons.push(['last season', load(dir, `${lg}-prev`)]);
  console.log(`\n${lg.toUpperCase()}`);
  ['winner', 'spread', 'total'].filter((k) => rules[k]).forEach((market) => {
    const line = seasons.map(([label, rows]) => {
      const bets = [];
      rows.forEach((row) => {
        const m = markets(row, rules.basis);
        if (!m || !usable(m, market)) return;
        const side = rules[market](m, row);
        if (side) bets.push({ price: priceOf(m, market, side), res: result(m, market, side) });
      });
      return `${label}: ${fmt(tally(bets))}`;
    });
    console.log(`  ${market.padEnd(7)} ${line.join('   | ')}`);
  });
});

module.exports = { RULES };
