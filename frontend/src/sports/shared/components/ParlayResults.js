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

// SETTINGS > MODEL > PARLAY RESULTS (Dec 22): every game shown's STARS and
// ALL PLAYERS parlays as they were made before the start (the same for
// everyone: parlaySets.js) and how the finished ones did, then the record and
// profit at MODEL's unit (a void slip, everyone in it out, is left out).
// Mounted when the section is opened (ModelSection), a few games at a time.
// The dev server makes a game's set itself when none is stored, finished
// games' too from their pregame lines (DEV PREVIEW).

const SLIPS = [
  { key: 'stars', label: 'STARS' },
  { key: 'all', label: 'ALL PLAYERS' },
];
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
        if (!set) return { game, set: null, slips: [] };
        const box = boxes.data?.[game.id] || null;
        const boxLoaded = Boolean(box && Object.keys(box).length);
        const final = game.status?.state === 'post';
        const slips = SLIPS.map(({ key: k, label }) => {
          const legs = slipLegsOf(set, k);
          const results = new Map(legs.map((l) => [l.key, legResult(l, game, box, boxLoaded)]));
          const sum = parlaySummary(legs, (l) => results.get(l.key), final);
          return { key: k, label, legs, results, sum };
        });
        return { game, set, slips };
      }),
    [list, sets.data, boxes.data],
  );

  if (!list.length) return <div className="prediction-record-loading">No games shown.</div>;
  if (sets.loading && !sets.data) return <div className="prediction-record-loading">Loading the parlays…</div>;

  // the record and profit for each kind of slip
  const totals = SLIPS.map(({ key: k, label }) => {
    const t = { key: k, label, W: 0, L: 0, profit: 0, unpriced: 0 };
    rows.forEach((r) => {
      const slip = r.slips.find((s) => s.key === k);
      const st = slip?.sum.status;
      if (st !== 'won' && st !== 'lost') return;
      if (st === 'won') t.W += 1;
      else t.L += 1;
      // (the price of the legs that counted; none kept: left out of the money)
      if (slip.sum.payout === null) t.unpriced += 1;
      else t.profit += st === 'won' ? (stake * slip.sum.payout) / 100 - stake : -stake;
    });
    return t;
  });
  const unpriced = totals.reduce((n, t) => n + t.unpriced, 0);
  const preview = rows.some((r) => r.set?.preview);
  const made = rows.filter((r) => r.set).length;

  return (
    <div className="parlay-results">
      <div className="prediction-record-rows">
        {totals.map((t) => (
          <div key={t.key} className="prediction-record-row with-profit">
            <span className="prediction-record-label">{t.label}</span>
            <span className="prediction-record-wl">
              {t.W}-{t.L}
            </span>
            <span className="prediction-record-pct">{pctOf(t.W, t.L)}</span>
            <span className={`prediction-record-profit bet-return ${tone(t.profit)}`}>{signedMoney(t.profit)}</span>
          </div>
        ))}
      </div>
      {unpriced > 0 && (
        <div className="model-filter-note">
          {unpriced} settled {unpriced === 1 ? 'parlay has' : 'parlays have'} no prices kept, so {unpriced === 1 ? "it's" : "they're"}{' '}
          left out of the money.
        </div>
      )}
      <div className="parlay-results-games">
        {rows.map(({ game, set, slips }) => {
          const open = openId === game.id;
          const matchup = `${game.away?.team?.abbreviation} @ ${game.home?.team?.abbreviation}`;
          const state = game.status?.state;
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
                  slips.map((s) => {
                    const won = s.legs.filter((l) => s.results.get(l.key) === 'won').length;
                    return (
                      <span key={s.key} className={`parlay-results-slip ${s.sum.status || ''}`}>
                        <span className="parlay-results-kind">{s.key === 'stars' ? 'STARS' : 'ALL'}</span>
                        <span className="parlay-results-odds">{s.sum.odds !== null ? fmtOdds(s.sum.odds) : '—'}</span>
                        <span className="parlay-results-status">
                          {!s.legs.length
                            ? 'NO LEGS'
                            : s.sum.status === 'live' || (state === 'in' && !s.sum.status)
                              ? `${won}/${s.legs.length}`
                              : STATUS[s.sum.status] || `${s.legs.length} LEGS`}
                        </span>
                      </span>
                    );
                  })
                )}
              </button>
              {open && set && (
                <div className="parlay-results-legs">
                  {slips.map((s) => (
                    <div key={s.key} className="parlay-results-slip-legs">
                      <div className="parlay-results-slip-title">
                        {s.label} · {s.legs.length}-LEG
                        {s.sum.odds !== null ? ` · ${fmtOdds(s.sum.odds)}` : ''}
                        {s.legs.length ? ` · OUR CHANCE ${Math.max(1, Math.round(s.sum.chance * 100))}%` : ''}
                      </div>
                      {s.legs.map((l) => {
                        const r = s.results.get(l.key);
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
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="model-filter-note">
        {made} of {list.length} games have parlays. Each is the 4 likeliest legs (one a player, at least half of them
        overs) that still pay +300 or more, made before the start and the same for everyone. Tap a game for its legs.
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
