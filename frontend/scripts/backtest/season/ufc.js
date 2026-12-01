// UFC winner picks on the collected fights (collect.js --leagues=ufc): the
// app's current rule and alternatives, at flat 1-unit stakes. Plus the rounds
// and method records.
//   node ufc.js DATA_DIR
const { load, tally, fmt } = require('./lib');

const rows = load(process.argv[2], 'ufc').filter((r) => r.red.price && r.blue.price);
const decided = rows.filter((r) => r.red.winner || r.blue.winner);
const corner = (r, c) => r[c];
const other = (c) => (c === 'red' ? 'blue' : 'red');
const fav = (r) => (r.red.price <= r.blue.price ? 'red' : 'blue');
const bet = (r, c) => ({ price: corner(r, c).price, res: corner(r, c).winner ? 'W' : 'L' });
// the model's chance for a corner (the saved pick's chance, mirrored)
const p = (r, c) => (r.winner.corner === c ? r.winner.chance : 1 - r.winner.chance);
const dec = (price) => (price > 0 ? 1 + price / 100 : 1 + 100 / -price);
const ev = (r, c) => p(r, c) * dec(corner(r, c).price) - 1;

const RULES = {
  'app: value pick, else likelier': (r) => r.winner.corner,
  'model likelier fighter': (r) => (p(r, 'red') >= 0.5 ? 'red' : 'blue'),
  'market favourite': (r) => fav(r),
  'market underdog': (r) => other(fav(r)),
  'only value picks (bet)': (r) => (r.winner.bet ? r.winner.corner : null),
  'only value picks on dogs': (r) => (r.winner.bet && corner(r, r.winner.corner).price > 0 ? r.winner.corner : null),
  'only value picks on favs': (r) => (r.winner.bet && corner(r, r.winner.corner).price < 0 ? r.winner.corner : null),
};
[0, 0.02, 0.04, 0.06, 0.08, 0.1, 0.15].forEach((e) => {
  RULES[`value >= ${e}, else likelier`] = (r) => {
    const best = ['red', 'blue'].sort((a, b) => ev(r, b) - ev(r, a))[0];
    return ev(r, best) >= e ? best : p(r, 'red') >= 0.5 ? 'red' : 'blue';
  };
  RULES[`value >= ${e}, else favourite`] = (r) => {
    const best = ['red', 'blue'].sort((a, b) => ev(r, b) - ev(r, a))[0];
    return ev(r, best) >= e ? best : fav(r);
  };
  RULES[`only value >= ${e}`] = (r) => {
    const best = ['red', 'blue'].sort((a, b) => ev(r, b) - ev(r, a))[0];
    return ev(r, best) >= e ? best : null;
  };
});
[-300, -250, -200, -150].forEach((t) => {
  RULES[`favourite, unless shorter than ${t} (then pass)`] = (r) => (corner(r, fav(r)).price >= t ? fav(r) : null);
  RULES[`model likelier, only if priced ${t} or longer`] = (r) => {
    const c = p(r, 'red') >= 0.5 ? 'red' : 'blue';
    return corner(r, c).price >= t ? c : null;
  };
});

console.log(`UFC: ${rows.length} fights with prices, ${decided.length} decided, ${new Set(rows.map((r) => r.eventId)).size} cards`);
Object.entries(RULES)
  .map(([name, fn]) => ({ name, rec: tally(decided.map((r) => fn(r)).map((c, i) => (c ? bet(decided[i], c) : null)).filter(Boolean)) }))
  .sort((a, b) => b.rec.units - a.rec.units)
  .forEach(({ name, rec }) => console.log(`  ${name.padEnd(48)} ${fmt(rec)}`));

const rec = (key) => {
  const r = { W: 0, L: 0 };
  rows.forEach((x) => x.grade?.[key] && (r[x.grade[key]] = (r[x.grade[key]] || 0) + 1));
  return `${r.W}-${r.L} (${Math.round((100 * r.W) / (r.W + r.L))}%)`;
};
console.log(`\n  rounds O/U record ${rec('rounds')}, method record ${rec('method')}`);
// rounds at their posted prices
const roundsBets = rows
  .filter((x) => x.grade?.rounds && x.roundsPick.overOdds && x.roundsPick.underOdds)
  .map((x) => ({ price: x.roundsPick.side === 'over' ? x.roundsPick.overOdds : x.roundsPick.underOdds, res: x.grade.rounds }));
console.log(`  rounds O/U at the posted prices: ${fmt(tally(roundsBets))}`);
