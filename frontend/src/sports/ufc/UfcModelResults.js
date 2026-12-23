import React, { useMemo } from 'react';
import useAsyncData from '../shared/hooks/useAsyncData';
import ModelSection from '../shared/components/ModelSection';
import {
  betDays,
  countSkipped,
  PeriodProfit,
  pct,
  signedMoney,
  SkippedNote,
  tone,
} from '../shared/components/PredictionRecord';
import { allowed, inScope } from '../shared/components/modelFilters';
import { graderFor, seasonLoaderFor } from '../shared/api/modelGrading';
import { runWithConcurrency } from '../shared/api/http';
import { betReturn } from '../shared/api/picks';
import { etDay } from './api/ufcApi';
import { MODEL_NOTES } from '../shared/components/modelNotes';
import SeasonReplay from '../shared/components/SeasonReplay';

// The UFC MODEL dropdown's results, laid out like the other sports':
// THIS CARD'S RESULTS (the record, the card's profit and each bet), MONTH TO
// DATE, YEAR TO DATE and ABOUT THE MODEL. Every fight's picks are made and
// graded on the site's server (modelGrading.js, GRADES_KEYS.ufc); this only
// reads the stored grades.
//
// Markets: the winner pick is a flat bet at its price, and so is the rounds
// over/under where its price was kept (fights graded since Dec 23); the method
// pick has no price, so it counts in the record only.
export const UFC_MARKETS = [
  { key: 'winner', label: 'Winner' },
  { key: 'rounds', label: 'Rounds O/U' },
  { key: 'method', label: 'Method' },
];
export const UFC_MARKET_OPTIONS = [
  { key: 'all', label: 'ALL' },
  { key: 'winner', label: 'WINNER' },
  { key: 'rounds', label: 'ROUNDS' },
  { key: 'method', label: 'METHOD' },
];

const grader = graderFor('ufc');
const loadYear = seasonLoaderFor('ufc');

// a market's record (and the winner's profit) over graded fights, with the
// MARKET and ML LIMIT filters applied
const records = (grades, { stake, filter, minOdds }) => {
  const markets = UFC_MARKETS.filter((m) => filter === 'all' || m.key === filter);
  const rows = markets.map(({ key, label }) => {
    const rec = { key, label, W: 0, L: 0, profit: key === 'winner' ? 0 : null };
    grades.forEach((g) => {
      if (key === 'winner') {
        const bet = inScope(g.bets).find((b) => b.key === 'winner');
        if (!bet || !allowed(bet, minOdds)) return;
        if (bet.result === 'W' || bet.result === 'L') rec[bet.result] += 1;
        rec.profit += betReturn(stake, bet.price, bet.result) - stake;
        return;
      }
      const r = g[key];
      if (r === 'W' || r === 'L') rec[r] += 1;
      const priced = inScope(g.bets).find((b) => b.key === key);
      if (priced) rec.profit = (rec.profit || 0) + betReturn(stake, priced.price, priced.result) - stake;
    });
    return rec;
  });
  const total = rows.reduce((a, r) => ({ ...a, W: a.W + r.W, L: a.L + r.L, profit: a.profit + (r.profit || 0) }), {
    key: 'all',
    label: 'Total',
    W: 0,
    L: 0,
    profit: 0,
  });
  return rows.length > 1 ? [...rows, total] : rows;
};

const skippedIn = (grades, filter, minOdds) =>
  filter === 'all' || filter === 'winner'
    ? countSkipped(
        grades.flatMap((g) => inScope(g.bets)),
        minOdds,
      )
    : 0;

const RecordRows = ({ rows }) => (
  <>
    {rows.map((r) => (
      <div key={r.key} className={`season-row ${r.key === 'all' ? 'total' : ''}`}>
        <span>{r.label}</span>
        <span className="prediction-record-wl">
          {r.W}-{r.L}
        </span>
        <span className="prediction-record-pct">{pct(r)}</span>
        {r.profit !== null ? (
          <span className={`bet-return ${tone(r.profit)}`}>{signedMoney(r.profit)}</span>
        ) : (
          <span />
        )}
      </div>
    ))}
  </>
);

// MONTH TO DATE / YEAR TO DATE from the year's graded fights
const PeriodTotals = ({ title, fights, settings, from = null }) => {
  if (!fights) return <div className="prediction-record-loading">Loading the year's fights…</div>;
  const rows = records(fights, settings);
  return (
    <div className="season-totals">
      <div className="prediction-record-title">
        {title} · {fights.length} FIGHTS
      </div>
      {from ? <div className="model-filter-note">{from}</div> : null}
      {fights.length ? (
        <RecordRows rows={rows} />
      ) : (
        <div className="prediction-record-loading">No graded fights yet.</div>
      )}
      <SkippedNote
        minOdds={settings.minOdds}
        skipped={skippedIn(fights, settings.filter, settings.minOdds)}
      />
    </div>
  );
};

const UfcModelResults = ({ event, stake, filter = 'all', minOdds = null }) => {
  const settings = { stake, filter, minOdds };
  // this card's finished fights, each knowing its card (for grading)
  const finished = useMemo(
    () =>
      event.fights
        .filter((f) => f.status.state === 'post')
        .map((f) => ({ ...f, eventId: event.id, card: event.shortName || event.name, date: f.date || event.date })),
    [event],
  );
  const card = useAsyncData(
    async () => {
      const results = await runWithConcurrency(
        finished.map((f) => () => grader(f)),
        4,
      );
      return results
        .map((r, i) => (r.ok && r.value && !r.value.noOdds ? { ...r.value, id: finished[i].id } : null))
        .filter(Boolean);
    },
    [event.id, finished.length],
    { enabled: finished.length > 0 },
  );
  // the year's fights, graded (stored grades first)
  const year = useAsyncData(async () => {
    const fights = await loadYear();
    const results = await runWithConcurrency(
      fights.map((f) => () => grader(f)),
      4,
    );
    return results.map((r) => (r.ok ? r.value : null)).filter((g) => g && g.date && !g.noOdds);
  }, []);
  const now = etDay(new Date().toISOString());
  // ESPN keeps fight odds for about three months: say where the year's record starts
  const first = year.data?.length ? year.data.map((g) => g.date).sort()[0] : null;
  const yearFrom =
    first && etDay(first).slice(4, 6) !== '01'
      ? `From ${new Date(first).toLocaleDateString([], { month: 'short', day: 'numeric' })}: ESPN only keeps UFC odds for about three months, so earlier cards can't be graded. Every card from here on is kept.`
      : null;
  const month = year.data ? year.data.filter((g) => etDay(g.date).slice(0, 6) === now.slice(0, 6)) : null;

  const cardGrades = card.data || [];
  const byId = Object.fromEntries(cardGrades.map((g) => [g.id, g]));
  const days = betDays(finished, byId, filter, stake, minOdds);

  return (
    <>
      <ModelSection title="THIS CARD'S RESULTS">
        <div className="prediction-record-title">PREDICTION RECORD</div>
        {!finished.length ? (
          <div className="prediction-record-loading">No finished fights on this card yet.</div>
        ) : !card.data ? (
          <div className="prediction-record-loading">Loading the card's results…</div>
        ) : (
          <>
            {/* like the other sports' period record: every market (the MARKET
                filter applies to the profit and the totals below), no money column */}
            <div className="prediction-record-rows">
              {records(cardGrades, { ...settings, filter: 'all', minOdds: null }).map((r) => (
                <div key={r.key} className={`prediction-record-row ${r.key === 'all' ? 'total' : ''}`}>
                  <span className="prediction-record-label">{r.label}</span>
                  <span className="prediction-record-wl">
                    {r.W}-{r.L}
                  </span>
                  <span className="prediction-record-pct">{pct(r)}</span>
                </div>
              ))}
            </div>
            <PeriodProfit
              days={days}
              period="CARD"
              stake={stake}
              minOdds={minOdds}
              skipped={skippedIn(cardGrades, filter, minOdds)}
            />
          </>
        )}
      </ModelSection>
      <ModelSection title="MONTH TO DATE">
        {year.error && !year.data ? (
          <div className="prediction-record-loading">Couldn't load this year's fights.</div>
        ) : (
          <PeriodTotals title="MONTH TO DATE" fights={month} settings={settings} />
        )}
      </ModelSection>
      <ModelSection title="YEAR TO DATE">
        {year.error && !year.data ? (
          <div className="prediction-record-loading">Couldn't load this year's fights.</div>
        ) : (
          <>
            <PeriodTotals title="AS PICKED" fights={year.data} settings={settings} from={yearFrom} />
            <SeasonReplay lg="ufc" markets={UFC_MARKETS} stake={stake} filter={filter} minOdds={minOdds} />
          </>
        )}
      </ModelSection>
      <ModelSection title="ABOUT THE MODEL">
        <div className="league-model-note">{MODEL_NOTES.ufc}</div>
      </ModelSection>
    </>
  );
};

export default UfcModelResults;
