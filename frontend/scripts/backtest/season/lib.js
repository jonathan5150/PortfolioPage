// Shared helpers for the season strategy search (search.js): prices, results
// and records at flat 1-unit stakes, from the files collect.js writes.
const fs = require('fs');
const path = require('path');

const real = (n) => n !== null && n !== undefined && Number.isFinite(n) && Math.abs(n) >= 100;
// profit of a 1-unit bet that wins at an American price
const winProfit = (price) => (price > 0 ? price / 100 : 100 / -price);
const implied = (price) => (price > 0 ? 100 / (price + 100) : -price / (-price + 100));

const load = (dir, lg) => JSON.parse(fs.readFileSync(path.join(dir, `${lg}.json`), 'utf8'));

// one game's markets at the price basis the app grades at ('open' = the
// opening line and price when ESPN kept them, else the closing ones)
const markets = (row, basis = 'close') => {
  const o = row.odds;
  if (!o || !row.home || !row.away || !Number.isFinite(row.home.score) || !Number.isFinite(row.away.score)) return null;
  const pick = (open, close) => (basis === 'open' && real(open) ? open : close);
  const pickLine = (open, close) =>
    basis === 'open' && open !== null && open !== undefined && Number.isFinite(open) ? open : close;
  const hs = row.home.score;
  const as = row.away.score;
  const ml = {
    home: pick(o.home?.openMoneyLine, o.home?.moneyLine),
    away: pick(o.away?.openMoneyLine, o.away?.moneyLine),
    openHome: o.home?.openMoneyLine,
    openAway: o.away?.openMoneyLine,
    closeHome: o.home?.moneyLine,
    closeAway: o.away?.moneyLine,
  };
  const homeLine = pickLine(o.home?.openSpreadLine, o.home?.spreadLine ?? o.homeSpread);
  const spread = {
    homeLine,
    home: pick(o.home?.openSpreadOdds, o.home?.spreadOdds),
    away: pick(o.away?.openSpreadOdds, o.away?.spreadOdds),
    openHomeLine: o.home?.openSpreadLine,
    closeHomeLine: o.home?.spreadLine ?? o.homeSpread,
  };
  const t = o.total || {};
  const total = {
    line: pickLine(t.openLine, t.line),
    over: pick(t.openOverOdds, t.overOdds),
    under: pick(t.openUnderOdds, t.underOdds),
    openLine: t.openLine,
    closeLine: t.line,
  };
  return { hs, as, ml, spread, total };
};

// result of a side in a market: 'W' | 'L' | 'P'
const result = (m, market, side) => {
  if (market === 'winner') {
    if (m.hs === m.as) return 'P';
    return (side === 'home') === (m.hs > m.as) ? 'W' : 'L';
  }
  if (market === 'spread') {
    const diff = m.hs + m.spread.homeLine - m.as; // home's margin against the line
    if (diff === 0) return 'P';
    return (side === 'home') === (diff > 0) ? 'W' : 'L';
  }
  const sum = m.hs + m.as;
  if (sum === m.total.line) return 'P';
  return (side === 'over') === (sum > m.total.line) ? 'W' : 'L';
};

const priceOf = (m, market, side) =>
  market === 'winner' ? m.ml[side] : market === 'spread' ? m.spread[side] : m.total[side];

const usable = (m, market) =>
  market === 'winner'
    ? real(m.ml.home) && real(m.ml.away)
    : market === 'spread'
      ? Number.isFinite(m.spread.homeLine) && real(m.spread.home) && real(m.spread.away)
      : Number.isFinite(m.total.line) && real(m.total.over) && real(m.total.under);

// a record: { n, W, L, P, units, roi }
const tally = (bets) => {
  const r = { n: 0, W: 0, L: 0, P: 0, units: 0 };
  bets.forEach(({ price, res }) => {
    r.n += 1;
    r[res] += 1;
    r.units += res === 'W' ? winProfit(price) : res === 'L' ? -1 : 0;
  });
  r.roi = r.n ? r.units / r.n : 0;
  return r;
};

const fmt = (r) =>
  `${String(r.W).padStart(4)}-${String(r.L).padEnd(4)} ${String(r.n).padStart(4)} bets  ${(r.units >= 0 ? '+' : '') + r.units.toFixed(1)}u  ${(r.roi * 100).toFixed(1)}%`;

module.exports = { real, winProfit, implied, load, markets, result, priceOf, usable, tally, fmt };
