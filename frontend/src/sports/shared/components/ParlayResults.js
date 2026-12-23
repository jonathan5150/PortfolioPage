import React, { useMemo, useState } from 'react';
import useAsyncData from '../hooks/useAsyncData';
import { runWithConcurrency } from '../api/http';
import { loadParlaySet } from '../api/parlaySets';
import { getGameStats } from '../api/playerProps';
import { parlaySummary } from '../api/parlay';
import { fmtOdds } from '../api/betting';
import { ModelSection } from './ModelSection';
import { legResult, slipLegsOf } from './PlayerStatsPanel';
import { signedMoney, tone } from './PredictionRecord';

// SETTINGS > MODEL > PARLAY RESULTS (Dec 22): every game shown's MODEL parlay
// as it was made before the start (the same for everyone: parlaySets.js) and
// how the finished ones did, then the record and profit at MODEL's unit (a
// void slip, everyone in it out, is left out).
// Mounted when the section is opened (ModelSection), a few games at a time.
// The dev server makes a game's set itself when none is stored, finished
// games' too from their pregame lines (DEV PREVIEW).

const STATUS = { won: 'WON', lost: 'LOST', void: 'VOID', live: 'LIVE' };
const MARK = { won: '✓', lost: '✕', dnp: '–' };

const sideWords = (leg) => {
  if (leg.kind === 'td') return 'TD';
  if (leg.prop.atLeast !== null && leg.prop.atLeast !== undefined && leg.side === 'over') return `${leg.prop.atLeast}+`;
  return `${leg.side === 'over' ? 'O' : 'U'} ${leg.prop.line}`;
};

const pctOf = (w, l) => (w + l ? `${Math.round((100 * w) / (w + l))}%` : '—');

const ParlayResultsBody = ({ lg, games, stake }) => {
  const list = useMemo(() => (games || []).filter((g) => g && g.id), [games]);
  const key = list.map((g) => `${g.id}:${g.status?.state}`).join(',');
  const sets = useAsyncData(
    async () =>
      (await runWithConcurrency(list.map((g) => () => loadParlaySet(lg, g)), 3)).map((r) => (r.ok ? r.value : null)),
    [lg, key],
    { enabled: list.length > 0 },
  );
  const started = list.filter((g) => g.status?.state && g.status.state !== 'pre');
  const startedKey = started.map((g) => `${g.id}:${g.status?.state}`).join(',');
  const boxes = useAsyncData(
    async () => {
      const res = await runWithConcurrency(started.map((g) => () => getGameStats(lg, g)), 4);
      return Object.fromEntries(started.map((g, i) => [g.id, res[i].ok ? res[i].value : null]));
    },
    [lg, startedKey],
    { enabled: started.length > 0 },
  );
  const [openId, setOpenId] = useState(null);

  const rows = useMemo(
    () =>
      list.map((game, i) => {
        const set = sets.data?.[i] || null;
        if (!set) return { game, set: null, slip: null };
        const box = boxes.data?.[game.id] || null;
        const boxLoaded = Boolean(box && Object.keys(box).length);
        const final = game.status?.state === 'post';
        const legs = slipLegsOf(set);
        const results = new Map(legs.map((l) => [l.key, legResult(l, game, box, boxLoaded)]));
        const sum = parlaySummary(legs, (l) => results.get(l.key), final);
        return { game, set, slip: { legs, results, sum } };
      }),
    [list, sets.data, boxes.data],
  );

  if (!list.length) return <div className="prediction-record-loading">No games shown.</div>;
  if (sets.loading && !sets.data) return <div className="prediction-record-loading">Loading the parlays…</div>;

  // the record and profit
  const record = { W: 0, L: 0, profit: 0 };
  let unpriced = 0;
  rows.forEach(({ slip }) => {
    const st = slip?.sum.status;
    if (st !== 'won' && st !== 'lost') return;
    if (st === 'won') record.W += 1;
    else record.L += 1;
    // (the price of the legs that counted; none kept: left out of the money)
    if (slip.sum.payout === null) unpriced += 1;
    else record.profit += st === 'won' ? (stake * slip.sum.payout) / 100 - stake : -stake;
  });
  const preview = rows.some((r) => r.set?.preview);
  const made = rows.filter((r) => r.set).length;

  return (
    <div className="parlay-results">
      <div className="prediction-record-rows">
        <div className="prediction-record-row with-profit">
          <span className="prediction-record-label">PARLAYS</span>
          <span className="prediction-record-wl">
            {record.W}-{record.L}
          </span>
          <span className="prediction-record-pct">{pctOf(record.W, record.L)}</span>
          <span className={`prediction-record-profit bet-return ${tone(record.profit)}`}>{signedMoney(record.profit)}</span>
        </div>
      </div>
      {unpriced > 0 && (
        <div className="model-filter-note">
          {unpriced} settled {unpriced === 1 ? 'parlay has' : 'parlays have'} no prices kept, so {unpriced === 1 ? "it's" : "they're"}{' '}
          left out of the money.
        </div>
      )}
      <div className="parlay-results-games">
        {rows.map(({ game, set, slip }) => {
          const open = openId === game.id;
          const matchup = `${game.away?.team?.abbreviation} @ ${game.home?.team?.abbreviation}`;
          const state = game.status?.state;
          const won = slip ? slip.legs.filter((l) => slip.results.get(l.key) === 'won').length : 0;
          return (
            <div key={game.id} className={`parlay-results-game ${open ? 'open' : ''}`}>
              <button
                type="button"
                className="parlay-results-head"
                onClick={() => setOpenId(open ? null : game.id)}
                aria-expanded={open}
                disabled={!set}
              >
                <span className="parlay-results-matchup">
                  {matchup}
                  <span className="parlay-results-state">
                    {state === 'post' ? 'FINAL' : state === 'in' ? 'LIVE' : 'UPCOMING'}
                  </span>
                </span>
                {!set ? (
                  <span className="parlay-results-none">{state === 'pre' ? 'NOT MADE YET' : 'NONE MADE'}</span>
                ) : (
                  <span className={`parlay-results-slip ${slip.sum.status || ''}`}>
                    <span className="parlay-results-odds">{slip.sum.odds !== null ? fmtOdds(slip.sum.odds) : '—'}</span>
                    <span className="parlay-results-status">
                      {!slip.legs.length
                        ? 'NO LEGS'
                        : slip.sum.status === 'live' || (state === 'in' && !slip.sum.status)
                          ? `${won}/${slip.legs.length}`
                          : STATUS[slip.sum.status] || `${slip.legs.length} LEGS`}
                    </span>
                  </span>
                )}
              </button>
              {open && slip && (
                <div className="parlay-results-legs">
                  <div className="parlay-results-slip-title">
                    {slip.legs.length}-LEG PARLAY
                    {slip.sum.odds !== null ? ` · ${fmtOdds(slip.sum.odds)}` : ''}
                    {slip.legs.length ? ` · OUR CHANCE ${Math.max(1, Math.round(slip.sum.chance * 100))}%` : ''}
                  </div>
                  {slip.legs.map((l) => {
                    const r = slip.results.get(l.key);
                    return (
                      <div key={l.key} className={`parlay-results-leg ${r || ''}`}>
                        <span className="parlay-results-mark">{MARK[r] || '•'}</span>
                        <span className="parlay-results-who">{l.player.name}</span>
                        <span className="parlay-results-bet">
                          {sideWords(l)} {l.stat.label}
                        </span>
                        <span className="parlay-results-price">
                          {l.price !== null && l.price !== undefined ? fmtOdds(l.price) : `${Math.round(l.p * 100)}%`}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="model-filter-note">
        {made} of {list.length} games have parlays. Each is the 4 likeliest legs (one a player, at least half of them
        overs) that still pay +300 or more: the stars&apos;, with one lesser name at most when his line is better value
        than any star&apos;s. Made before the start and the same for everyone. Tap a game for its legs.
        {preview ? ' DEV PREVIEW: games without stored picks were made on this device from their pregame lines.' : ''}
      </div>
    </div>
  );
};

// the section itself (its body loads only once it's opened)
const ParlayResults = ({ lg, games, stake = 100 }) => (
  <ModelSection title="PARLAY RESULTS">
    <ParlayResultsBody lg={lg} games={games} stake={stake} />
  </ModelSection>
);

export default ParlayResults;
