import React, { useMemo, useState } from 'react';
import { fmtOdds } from '../api/betting';
import { PARLAY_MIN, buildParlay, canRemove, nextLeg, parlaySummary, settleParlay, swapLeg } from '../api/parlay';

// A parlay of the game's best legs (PLAYER STATS > PARLAY, the NFL's TDs >
// PARLAY): its price at the top, then the legs, then a wide + that adds the
// next best leg. Each leg can be swapped for the next best one (SWAP) or
// taken out (✕, only while the slip keeps 4 legs and +1000: PARLAY_MIN). A
// leg swapped or taken out doesn't come back. The slip opens and stays at 4
// legs and +1000 at least (buildParlay / settleParlay in parlay.js), spread
// over the teams by rules.
//
// ranked: every leg, best first: [{ key, playerId, team, group, price, p, kind }]
// rules: { perTeam, groups, conflict } (parlay.js fits); tdSlot: one anytime
// TD leg kept (the NFL's PARLAY)
// renderLeg(leg, { n, actions }): the leg's card; actions goes at its foot
// result(leg): 'won' | 'lost' | 'dnp' | null
// The legs picked stay while the page is open (per storeKey: the game, the
// team buttons' choice and the kind of parlay).

const kept = new Map();

// what bears on a leg, one category a row: the name, a few words, green when
// it backs the bet, red when it works against it (parlay.js legReasons /
// tdReasons)
export const FactRows = ({ rows }) => (
  <div className="parlay-facts">
    {(rows || []).map((r) => (
      <div key={`${r.cat}:${r.text}`} className={`parlay-fact ${r.tone || ''}`}>
        <span className="parlay-fact-cat">{r.cat}</span>
        <span className="parlay-fact-text">{r.text}</span>
      </div>
    ))}
  </div>
);

const money = (v) => `$${Math.round(v).toLocaleString('en-US')}`;

const STATUS_WORD = { won: 'WON', lost: 'LOST', void: 'VOID' };
const minWords = (min) => `This parlay keeps ${min.legs} legs and +${Math.round((min.decimal - 1) * 100)} at least`;
const NO_RULES = {};

const Parlay = ({
  storeKey,
  ranked,
  rules = NO_RULES,
  min = PARLAY_MIN,
  tdSlot = false,
  label = 'PARLAY',
  renderLeg,
  result,
  final = false,
  live = false,
}) => {
  const [state, setState] = useState(() => kept.get(storeKey) || { keys: null, dismissed: [] });
  const save = (next) => {
    kept.set(storeKey, next);
    setState(next);
  };
  const dismissed = useMemo(() => new Set(state.dismissed), [state.dismissed]);
  const opts = useMemo(() => ({ rules, tdSlot, dismissed, min }), [rules, tdSlot, dismissed, min]);
  const byKey = useMemo(() => new Map(ranked.map((l) => [l.key, l])), [ranked]);
  // + adds an ordinary leg (the NFL's PARLAY keeps its one TD leg)
  const addFilter = tdSlot ? (l) => l.kind !== 'td' : undefined;

  // the legs: the opening slip, or those picked that are still on the board
  // (a line taken down drops out), topped back up to the minimum
  const keys = useMemo(
    () => (state.keys ? settleParlay(ranked, state.keys, opts) : buildParlay(ranked, opts)),
    [state.keys, ranked, opts],
  );
  const legs = useMemo(() => keys.map((k) => byKey.get(k)).filter(Boolean), [keys, byKey]);
  const canAdd = Boolean(nextLeg(ranked, legs, dismissed, rules, addFilter));

  const swap = (key) => {
    const next = swapLeg(ranked, keys, key, opts);
    if (next) save(next);
  };
  const remove = (key) => save({ keys: keys.filter((k) => k !== key), dismissed: [...state.dismissed, key] });
  const add = () => {
    const next = nextLeg(ranked, legs, dismissed, rules, addFilter);
    if (next) save({ keys: [...keys, next.key], dismissed: state.dismissed });
  };

  const sum = parlaySummary(legs, result, final);
  const decided = sum.status === 'won' || sum.status === 'lost' || sum.status === 'void';

  return (
    <div className="parlay">
      <div className={`parlay-head ${decided ? sum.status : ''}`}>
        {decided && (
          <span className={`pick-result ${sum.status === 'won' ? 'right' : sum.status === 'lost' ? 'wrong' : 'dnp'}`} />
        )}
        <div className="parlay-head-left">
          <span className="parlay-title">
            {legs.length}-LEG {label}
          </span>
          <span className="parlay-sub">
            {sum.payout !== null ? `$100 PAYS ${money(sum.payout)}` : live || final ? 'NO PRICES KEPT' : 'NO PRICE YET'}
            {legs.length > 0 && ` · OUR CHANCE ${Math.max(1, Math.round(sum.chance * 100))}%`}
          </span>
          {sum.counts.dnp > 0 && (
            <span className="parlay-sub">
              {sum.counts.dnp} LEG{sum.counts.dnp === 1 ? '' : 'S'} VOID (DID NOT PLAY)
            </span>
          )}
          {!sum.priced && sum.odds !== null && <span className="parlay-sub">PRICED LEGS ONLY</span>}
        </div>
        {/* the price, and under it the result once it's decided */}
        <div className="parlay-head-right">
          <span className="parlay-odds">{sum.odds !== null ? fmtOdds(sum.odds) : '—'}</span>
          {decided && <span className={`parlay-status ${sum.status}`}>{STATUS_WORD[sum.status]}</span>}
        </div>
      </div>
      {legs.length === 0 && <div className="bet-message small">No legs to build a parlay from.</div>}
      {legs.map((leg, i) => {
        const removable = canRemove(ranked, keys, leg.key, min);
        return (
          <React.Fragment key={leg.key}>
            {renderLeg(leg, {
              n: i + 1,
              actions: (
                <div className="parlay-leg-actions">
                  <button
                    type="button"
                    className="parlay-leg-btn swap"
                    onClick={() => swap(leg.key)}
                    disabled={!swapLeg(ranked, keys, leg.key, opts)}
                    title="Swap for the next best leg"
                  >
                    <span aria-hidden="true">⇄</span> SWAP
                  </button>
                  <button
                    type="button"
                    className="parlay-leg-btn remove"
                    onClick={() => remove(leg.key)}
                    disabled={!removable}
                    aria-label="Remove this leg"
                    title={removable ? 'Remove this leg' : minWords(min)}
                  >
                    ✕
                  </button>
                </div>
              ),
            })}
          </React.Fragment>
        );
      })}
      <button
        type="button"
        className="parlay-add"
        onClick={add}
        disabled={!canAdd}
        aria-label="Add the next best leg"
        title={canAdd ? 'Add the next best leg' : 'No more legs to add'}
      >
        <span className="parlay-add-plus" aria-hidden="true">
          +
        </span>
        {!canAdd && <span className="parlay-add-none">NO MORE LEGS</span>}
      </button>
    </div>
  );
};

export default Parlay;
