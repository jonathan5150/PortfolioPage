import React, { useMemo, useState } from 'react';
import { usePersistentMapEntry } from '../hooks/usePersistentState';
import { fmtOdds } from '../api/betting';
import ModelTag from './ModelTag';
import {
  LEG_KINDS,
  PARLAY_MIN,
  buildParlay,
  canRemove,
  isGameLine,
  slipShort,
  nextLeg,
  parlaySummary,
  settleParlay,
  swapLeg,
} from '../api/parlay';

// A parlay of the game's best legs (DATA > PARLAY, the NFL's TDs > TD
// PARLAY): its price at the top, then the legs, then a wide + that adds the
// next best leg. It opens at the minimum (4 legs and +1000; TD PARLAY 3:
// buildParlay in parlay.js), spread over the teams by rules. After that the
// slip is the person's: SWAP trades a leg for the next best, ✕ takes one
// out (any leg, down to the last one), + adds one; a leg swapped or taken
// out doesn't come back. Edits are saved (this device, and a signed-in
// visitor's account: parlaySlips). An edited slip gets YOURS / MODEL
// buttons under the leg type buttons: MODEL shows the model's own slip
// (read only), YOURS the person's, with RESET TO MODEL under it to drop the
// edits. Once the game is final the slip is sealed (no SWAP, ✕, + or reset).
//
// ranked: every leg, best first: [{ key, playerId, team, group, price, p, kind }]
// rules: { perTeam, groups, conflict } (parlay.js fits); tdSlot: one anytime
// TD leg kept (the NFL's PARLAY)
// renderLeg(leg, { n, actions, open, toggle }): the leg's card; actions goes
// at its foot (small SWAP and ✕ when the card is folded up, SWAP across the
// bottom when open, none once sealed); a tap opens the card (its chart and
// reasons) and folds it up again
// result(leg): 'won' | 'lost' | 'dnp' | null
// storeKey: where the person's edits are kept (the game, the team buttons'
// choice and the kind of parlay)
// kinds / onToggleKind: PARLAY's leg type buttons (OVERS, UNDERS, ML, SPREAD,
// O/U) above the slip, lit when on; ranked comes already filtered to them
// (all: every leg, so a sealed slip keeps legs of a type switched off since).
// note: a line under the slip (where the picks come from, when they're final).
// modelRules: the rules the model's own slip is built by, when they differ
// (ALL GAMES: the person picks only from games not started; the model's slip
// stays as the stored picks made it). legLocked(leg): no SWAP or ✕ on it
// (ALL GAMES: its game has started).

// edited slips kept (few: each account setting is at most 16 KB)
const SLIPS_KEPT = 25;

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
const NO_RULES = {};

// A leg's last games as tiny bars (the compact card): gold where the bet came
// in, a grey stub where it didn't; marks: [{ id, hit, height (0-1), live }]
export const LegMiniBars = ({ marks, title }) => {
  if (!marks?.length) return null;
  const done = marks.filter((m) => !m.live);
  const hits = done.filter((m) => m.hit).length;
  return (
    <span className="parlay-mini" title={title} aria-label={title}>
      {marks.map((m) => (
        <span
          key={m.id}
          className={`parlay-mini-bar ${m.hit ? 'hit' : ''} ${m.live ? 'live' : ''}`}
          style={{ height: `${Math.max(2, Math.round(m.height * 28))}px` }}
        />
      ))}
      <span className="parlay-mini-count">
        {hits}/{done.length}
      </span>
    </span>
  );
};

// PARLAY's leg type buttons, lit when on
export const LegKindButtons = ({ kinds, onToggle }) => (
  <div className="parlay-kinds" role="group" aria-label="Leg types">
    {LEG_KINDS.map((k) => {
      const on = kinds.has(k.key);
      return (
        <button
          key={k.key}
          type="button"
          className={`parlay-kind ${on ? 'on' : ''}`}
          aria-pressed={on}
          onClick={() => onToggle(k.key)}
          title={on ? `${k.label} legs are in. Tap to leave them out` : `${k.label} legs are out. Tap to put them in`}
        >
          {k.label}
        </button>
      );
    })}
  </div>
);

const Parlay = ({
  storeKey,
  ranked,
  all = null,
  rules = NO_RULES,
  min = PARLAY_MIN,
  tdSlot = false,
  label = 'PARLAY',
  renderLeg,
  result,
  final = false,
  live = false,
  kinds = null,
  onToggleKind = null,
  note = null,
  madeBy = null, // the stored set: tagged when an older betting model made it
  preferSwaps = false,
  modelRules = null,
  legLocked = null,
}) => {
  // the person's edits: { keys, dismissed } (null: never edited)
  const [saved, setSaved] = usePersistentMapEntry('parlaySlips', storeKey, null, SLIPS_KEPT);
  const state = saved && Array.isArray(saved.keys) ? saved : { keys: null, dismissed: [] };
  const edited = Boolean(state.keys);
  // YOURS / MODEL (a finished game's edited slip)
  const [showModel, setShowModel] = useState(false);
  // each card open (its chart and reasons) or folded up (the default)
  const [open, setOpen] = useState({});
  const toggle = (leg) => setOpen((v) => ({ ...v, [leg.key]: !v[leg.key] }));
  const save = (next) => setSaved({ keys: next.keys, dismissed: next.dismissed.slice(-12) });
  const dismissed = useMemo(() => new Set(state.dismissed), [state.dismissed]);
  const opts = useMemo(
    () => ({ rules, tdSlot, dismissed, min, preferSwaps }),
    [rules, tdSlot, dismissed, min, preferSwaps],
  );
  const model = useMemo(
    () => buildParlay(ranked, { rules: modelRules || rules, tdSlot, min, preferSwaps }),
    [ranked, rules, modelRules, tdSlot, min, preferSwaps],
  );
  const everyLeg = all || ranked;
  const byKey = useMemo(() => new Map(everyLeg.map((l) => [l.key, l])), [everyLeg]);


  // the legs: the model's opening slip, or the person's (sealed as it was
  // once the game is final)
  const yours = useMemo(() => {
    if (!state.keys) return model;
    if (final) return state.keys.filter((k) => byKey.has(k));
    return settleParlay(ranked, state.keys, opts);
  }, [state.keys, final, model, byKey, ranked, opts]);
  const sealed = final;
  const viewingModel = edited && showModel;
  // no SWAP, ✕ or + on a sealed slip or on the model's
  const locked = sealed || viewingModel;
  const keys = viewingModel ? model : yours;
  const reset = () => {
    setSaved(null);
    setShowModel(false);
  };
  const legs = useMemo(() => keys.map((k) => byKey.get(k)).filter(Boolean), [keys, byKey]);
  // + adds an ordinary leg (the NFL's PARLAY keeps its one TD leg), or a
  // game line when the slip has none
  const addFilter = (l) => !(tdSlot && l.kind === 'td') && !(isGameLine(l) && legs.some(isGameLine));
  const canAdd = !locked && Boolean(nextLeg(ranked, legs, dismissed, rules, addFilter));

  const swap = (key) => {
    const next = swapLeg(ranked, keys, key, opts);
    if (next) save(next);
  };
  const remove = (key) =>
    save({
      keys: keys.filter((k) => k !== key),
      dismissed: [...state.dismissed, key],
    });
  const add = () => {
    const next = nextLeg(ranked, legs, dismissed, rules, addFilter);
    if (next) save({ keys: [...keys, next.key], dismissed: state.dismissed });
  };

  const sum = parlaySummary(legs, result, final);
  const decided = sum.status === 'won' || sum.status === 'lost' || sum.status === 'void';

  return (
    <div className="parlay">
      {kinds && onToggleKind && !sealed && <LegKindButtons kinds={kinds} onToggle={onToggleKind} />}
      {edited && (
        <div className="parlay-whose" role="tablist">
          {[
            ['yours', 'YOURS', !showModel],
            ['model', 'MODEL', showModel],
          ].map(([key, word, on]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={on}
              className={`parlay-kind ${on ? 'on' : ''}`}
              onClick={() => setShowModel(key === 'model')}
            >
              {word}
            </button>
          ))}
        </div>
      )}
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
          {legs.length > 0 && !edited && slipShort(legs, min) && (
            <span className="parlay-sub">
              NOT ENOUGH LEGS YET FOR {min.legs}
              {min.max ? '' : ` AND +${Math.round((min.decimal - 1) * 100)}`}
            </span>
          )}
        </div>
        {/* the price, and under it the result once it's decided */}
        <div className="parlay-head-right">
          <span className="parlay-odds">{sum.odds !== null ? fmtOdds(sum.odds) : '—'}</span>
          {decided && <span className={`parlay-status ${sum.status}`}>{STATUS_WORD[sum.status]}</span>}
        </div>
      </div>
      {legs.length === 0 && (
        <div className="bet-message small">
          {kinds && kinds.size === 0 ? 'Every leg type is off: turn one on above.' : 'No legs to build a parlay from.'}
        </div>
      )}
      {legs.map((leg, i) => {
        const removable = !locked && canRemove(ranked, keys, leg.key);
        const isOpen = Boolean(open[leg.key]);
        const canSwap = !locked && Boolean(swapLeg(ranked, keys, leg.key, opts));
        return (
          <React.Fragment key={leg.key}>
            {renderLeg(leg, {
              n: i + 1,
              open: isOpen,
              toggle: () => toggle(leg),
              actions: locked || legLocked?.(leg) ? null : (
                // (a tap on the buttons doesn't open or fold the card)
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
                <div className={`parlay-leg-actions ${isOpen ? '' : 'small'}`} onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    className="parlay-leg-btn swap"
                    onClick={() => swap(leg.key)}
                    disabled={!canSwap}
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
                    title={removable ? 'Remove this leg' : 'A parlay keeps one leg at least: swap it instead'}
                  >
                    ✕
                  </button>
                </div>
              ),
            })}
          </React.Fragment>
        );
      })}
      {!locked && (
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
      )}
      {edited && !locked && (
        <button type="button" className="parlay-reset" onClick={reset} title="Back to the model's own slip">
          <span aria-hidden="true">↺</span> RESET TO MODEL
        </button>
      )}
      <ModelTag of={madeBy} />
      {note && <div className="parlay-note">{note}</div>}
    </div>
  );
};

export default Parlay;
