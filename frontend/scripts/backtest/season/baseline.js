// How the app's current picks did this season, per market (from the grades
// collect.js saved): every pick, and only the ones marked BET.
//   node baseline.js DATA_DIR [nfl nba mlb nhl]
const { load, tally, fmt } = require('./lib');

const dir = process.argv[2];
const leagues = process.argv.slice(3).length ? process.argv.slice(3) : ['nfl', 'nba', 'mlb', 'nhl'];
leagues.forEach((lg) => {
  const rows = load(dir, lg);
  console.log(`\n${lg.toUpperCase()}  ${rows.length} games`);
  ['winner', 'spread', 'total'].forEach((key) => {
    const bets = rows.flatMap((r) => (r.grade?.bets || []).filter((b) => b.key === key));
    const all = tally(bets.map((b) => ({ price: b.price, res: b.result })));
    const only = tally(bets.filter((b) => b.bet).map((b) => ({ price: b.price, res: b.result })));
    console.log(`  ${key.padEnd(7)} all: ${fmt(all)}   | BETs: ${fmt(only)}`);
  });
});
