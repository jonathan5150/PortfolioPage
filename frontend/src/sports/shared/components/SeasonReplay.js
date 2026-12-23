import React from 'react';
import useAsyncData from '../hooks/useAsyncData';
import { fetchJson } from '../api/http';
import { betReturn } from '../api/picks';
import { allowed } from './modelFilters';

// MODEL > SEASON TO DATE's second block (Dec 23): today's rules replayed over
// this season's finished games, under what was really picked at the time. The
// numbers are made by scripts/backtest/season/replay.js (rerun it when the pick
// rules change). The rules were chosen with these games in view, so it always
// says it's a replay and is never added to the record above it.
const HOUR = 60 * 60 * 1000;
const loadReplay = () =>
  fetchJson(`${process.env.PUBLIC_URL || ''}/models/season-replay.json`, { ttlMs: 12 * HOUR }).catch(() => null);

const money = (n) => {
  const text = `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return `${n > 0.004 ? '+' : n < -0.004 ? '-' : ''}${text}`;
};

// markets: [{ key, label }]; filter: the MARKET dropdown's
const SeasonReplay = ({ lg, markets, stake, filter = 'all', minOdds = null }) => {
  const replay = useAsyncData(loadReplay, []);
  const league = replay.data?.leagues?.[lg];
  if (!league) return null;
  const rows = markets
    .filter((m) => league.markets[m.key] && (filter === 'all' || m.key === filter))
    .map(({ key, label }) => {
      const rec = { key, label, W: 0, L: 0, profit: 0 };
      league.markets[key].forEach(([price, result]) => {
        if (!allowed({ key, price }, minOdds)) return;
        if (result === 'W' || result === 'L') rec[result] += 1;
        rec.profit += betReturn(stake, price, result) - stake;
      });
      return rec;
    });
  if (!rows.length) return null;
  const all = rows.reduce((t, r) => ({ ...t, W: t.W + r.W, L: t.L + r.L, profit: t.profit + r.profit }), {
    key: 'all',
    label: 'Total',
    W: 0,
    L: 0,
    profit: 0,
  });
  const day = (iso) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return (
    <div className="season-totals season-replay">
      <div className="prediction-record-title">
        MODEL {replay.data.model} REPLAYED · {league.games} {lg === 'ufc' ? 'FIGHTS' : 'GAMES'}
      </div>
      {(rows.length > 1 ? [...rows, all] : rows).map((r) => (
        <div key={r.key} className={`season-row ${r.key === 'all' ? 'total' : ''}`}>
          <span>{r.label}</span>
          <span className="prediction-record-wl">
            {r.W}-{r.L}
          </span>
          <span className="prediction-record-pct">{r.W + r.L ? `${Math.round((100 * r.W) / (r.W + r.L))}%` : '—'}</span>
          <span className={`bet-return ${r.profit > 0.004 ? 'up' : r.profit < -0.004 ? 'down' : 'even'}`}>{money(r.profit)}</span>
        </div>
      ))}
      <div className="season-precomputed">
        A replay, not a track record: today&apos;s rules on games from {day(league.from)} to {day(league.to)}, chosen with these
        results in view. What was really picked at the time is above.
      </div>
    </div>
  );
};

export default SeasonReplay;
