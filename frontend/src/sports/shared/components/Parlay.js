import React, { useState } from 'react';
import { fmtOdds } from '../api/betting';
import ModelTag from './ModelTag';
import { parlaySummary } from '../api/parlay';

// A parlay as one bet (DATA > PARLAY's STARS, ALL PLAYERS and USER; SETTINGS
// > ALL GAMES > PARLAY): its price, what $100 pays and our chance at the top,
// WON / LOST once it's decided, then the legs. The model's slips are read
// only (BETTING MODEL 1.3, Dec 22: no SWAP, ✕ or + any more); a person's own
// parlay is USER, built by holding lines anywhere in the game.
//
// legs: [{ key, price, p }] in order. renderLeg(leg, { n, open, toggle }):
// the leg's card (a tap opens it: his chart and the reasons). result(leg):
// 'won' | 'lost' | 'dnp' | null. empty: what to say with no legs. note: a line
// under the slip; madeBy: the stored set (BETTING MODEL tag when older).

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

export const money = (v) => `$${Math.round(v).toLocaleString('en-US')}`;

const STATUS_WORD = { won: 'WON', lost: 'LOST', void: 'VOID' };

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

// the slip's head: N-LEG PARLAY, $100 PAYS, our chance, its price and result
export const ParlayHead = ({ legs, sum, label = 'PARLAY', live = false, final = false, extra = null }) => {
  const decided = sum.status === 'won' || sum.status === 'lost' || sum.status === 'void';
  // (our chance only when every leg has one: a person's own legs may not)
  const chanceKnown = legs.length > 0 && legs.every((l) => l.p !== null && l.p !== undefined);
  return (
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
          {chanceKnown && ` · OUR CHANCE ${Math.max(1, Math.round(sum.chance * 100))}%`}
        </span>
        {sum.counts.dnp > 0 && (
          <span className="parlay-sub">
            {sum.counts.dnp} LEG{sum.counts.dnp === 1 ? '' : 'S'} VOID (DID NOT PLAY)
          </span>
        )}
        {!sum.priced && sum.odds !== null && <span className="parlay-sub">PRICED LEGS ONLY</span>}
        {extra}
      </div>
      {/* the price, and under it the result once it's decided */}
      <div className="parlay-head-right">
        <span className="parlay-odds">{sum.odds !== null ? fmtOdds(sum.odds) : '—'}</span>
        {decided && <span className={`parlay-status ${sum.status}`}>{STATUS_WORD[sum.status]}</span>}
      </div>
    </div>
  );
};

const Parlay = ({
  legs,
  result,
  renderLeg,
  final = false,
  live = false,
  label = 'PARLAY',
  empty = 'No legs to build a parlay from.',
  note = null,
  madeBy = null,
  headExtra = null,
}) => {
  const [open, setOpen] = useState({});
  const toggle = (leg) => setOpen((o) => ({ ...o, [leg.key]: !o[leg.key] }));
  const sum = parlaySummary(legs, result, final);
  return (
    <div className="parlay">
      <ParlayHead legs={legs} sum={sum} label={label} live={live} final={final} extra={headExtra} />
      {legs.length === 0 && <div className="bet-message small">{empty}</div>}
      {legs.map((leg, i) => (
        <React.Fragment key={leg.key}>
          {renderLeg(leg, { n: i + 1, open: Boolean(open[leg.key]), toggle: () => toggle(leg) })}
        </React.Fragment>
      ))}
      {madeBy && <ModelTag of={madeBy} />}
      {note && <div className="parlay-note">{note}</div>}
    </div>
  );
};

export default Parlay;
