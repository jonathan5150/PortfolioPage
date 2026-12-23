import React, { useEffect, useMemo, useState } from 'react';
import CountUp from '../motion/CountUp';
import useAsyncData from '../hooks/useAsyncData';
import { ModelSection } from './ModelSection';
import { allowed, inScope } from './modelFilters';
import { graderFor, seasonLoaderFor } from '../api/modelGrading';
import { runWithConcurrency } from '../api/http';
import { betReturn } from '../api/picks';
import { fmtOdds } from '../api/betting';

// How the pick engine did: moneyline, spread and over/under records for every
// finished game shown (a week for the NFL, a day for the NBA / MLB), plus the
// combined total. Pushes don't count. The panel is shared by the sports pages:
// each passes how to grade one game and how to find the season's games.
const MARKETS = [
  { key: 'winner', label: 'Moneyline' },
  { key: 'spread', label: 'Spread' },
  { key: 'total', label: 'O/U' },
];
const marketsFor = (spreadLabel) => MARKETS.map((m) => (m.key === 'spread' ? { ...m, label: spreadLabel } : m));

// A finished game's grades never change, so they're kept in localStorage (and
// precomputed at build time, see modelGrading.js) and later visits don't
// refetch anything. Old versions' saved grades are cleared out.
try {
  ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8', 'v9'].forEach((v) =>
    window.localStorage.removeItem(`nflStatsWizard:gradedPicks:${v}`),
  );
  ['nba', 'mlb'].forEach((lg) => window.localStorage.removeItem(`nflStatsWizard:${lg}GradedPicks:v1`));
  ['v2', 'v3', 'v4', 'v5', 'v6', 'v7', 'v8'].forEach((v) =>
    window.localStorage.removeItem(`nflStatsWizard:nbaGradedPicks:${v}`),
  );
  ['mlbGradedPicks:v2', 'mlbGradedPicks:v3', 'nhlGradedPicks:v1', 'nhlGradedPicks:v2'].forEach((k) =>
    window.localStorage.removeItem(`nflStatsWizard:${k}`),
  );
} catch {
  // storage blocked
}
const nflGrade = graderFor('nfl');

const money = (n) => `$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const signedMoney = (n) => `${n > 0.004 ? '+' : n < -0.004 ? '-' : ''}${money(n)}`;
export const tone = (n) => (n > 0.004 ? 'up' : n < -0.004 ? 'down' : 'even');
const dayKey = (date) => new Date(date).toDateString();
const dayLabel = (date) =>
  new Date(date).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();

// Finished games' bets, oldest start first, grouped by the day they were played.
export const betDays = (finished, gradedById, filter, stake, minOdds) => {
  const days = [];
  [...finished]
    .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0))
    .forEach((game) => {
      const bets = inScope(gradedById[game.id]?.bets)
        .filter((b) => (filter === 'all' || b.key === filter) && allowed(b, minOdds))
        .map((b) => {
          const back = betReturn(stake, b.price, b.result);
          return { ...b, back, profit: back - stake };
        });
      if (!bets.length) return;
      const key = dayKey(game.date);
      let day = days[days.length - 1];
      if (!day || day.key !== key) {
        day = { key, label: dayLabel(game.date), games: [], profit: 0 };
        days.push(day);
      }
      day.games.push({ game, bets });
      day.profit += bets.reduce((sum, b) => sum + b.profit, 0);
    });
  return days;
};

export const pct = ({ W, L }) => (W + L ? `${Math.round((W / (W + L)) * 100)}%` : '—');

// Past games are graded with today's model (modelGrading.js): the ones it
// picked only after they were played (`late`) are never passed off as picks
// made in advance. "MODEL 1.5" when one model made every pick, for the title:
export const modelTitle = (grades) => {
  const models = new Set(grades.map((g) => g.model || null));
  const [model] = models;
  return models.size === 1 && model ? `MODEL ${model} · ` : '';
};
// and the line under the numbers, while any of them hold such picks
export const LateNote = ({ grades, games = 'games' }) => {
  const late = grades.filter((g) => g.late && g.date);
  if (!late.length) return null;
  const last = late.reduce((a, g) => (g.date > a ? g.date : a), '');
  const day = new Date(last).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  return (
    <div className="season-precomputed">
      Model {late[0].model} picked {late.length === grades.length ? `these ${games}` : `${games} through ${day}`} after the fact.
    </div>
  );
};

// ---------- season to date ----------

const nflSeasonGames = seasonLoaderFor('nfl');

// The season's graded games, from the site's stored grades (one download).
// The finished result is kept for a few minutes (and worked out ahead of time
// in the background by prefetchSeasonGrades), so SEASON TO DATE opens on it.
const SEASON_MEMO_MS = 5 * 60 * 1000;
const seasonMemo = new Map(); // loadSeason -> { at, grades, total, lastSeason }
const freshSeason = (loadSeason) => {
  const hit = seasonMemo.get(loadSeason);
  return hit && Date.now() - hit.at < SEASON_MEMO_MS ? hit : null;
};
export const prefetchSeasonGrades = async (loadSeason, gradeGame) => {
  if (freshSeason(loadSeason)) return;
  const finished = await loadSeason();
  const results = await runWithConcurrency(
    finished.map((g) => () => gradeGame(g)),
    3,
  );
  const grades = results.map((r) => (r.ok ? r.value : null)).filter(Boolean);
  seasonMemo.set(loadSeason, {
    at: Date.now(),
    grades,
    total: finished.length,
    lastSeason: Boolean(finished.lastSeason),
  });
};

const useSeasonGrades = (loadSeason, gradeGame) => {
  const [state, setState] = useState(() => {
    const hit = freshSeason(loadSeason);
    return hit
      ? { grades: hit.grades, done: hit.total, total: hit.total, error: null, lastSeason: hit.lastSeason }
      : { grades: null, done: 0, total: 0, error: null, lastSeason: false };
  });
  useEffect(() => {
    if (freshSeason(loadSeason)) return undefined;
    let active = true;
    (async () => {
      try {
        const finished = await loadSeason();
        if (!active) return;
        // in an offseason the loader gives the season just finished
        const lastSeason = Boolean(finished.lastSeason);
        setState({ grades: null, done: 0, total: finished.length, error: null, lastSeason });
        let done = 0;
        const results = await runWithConcurrency(
          finished.map((g) => async () => {
            const grade = await gradeGame(g);
            done += 1;
            if (active && done % 4 === 0) setState((prev) => ({ ...prev, done }));
            return grade;
          }),
          3,
        );
        const grades = results.map((r) => (r.ok ? r.value : null)).filter(Boolean);
        seasonMemo.set(loadSeason, { at: Date.now(), grades, total: finished.length, lastSeason });
        if (active) setState({ grades, done: finished.length, total: finished.length, error: null, lastSeason });
      } catch (error) {
        if (active) setState((prev) => ({ ...prev, error }));
      }
    })();
    return () => {
      active = false;
    };
  }, [loadSeason, gradeGame]);
  return state;
};

// The model's season record and flat-bet profit for each market, at `stake`.
const SeasonTotals = ({ stake, minOdds, filter, loadSeason, gradeGame, markets }) => {
  const { grades, done, total, error, lastSeason } = useSeasonGrades(loadSeason, gradeGame);
  if (error && !grades) return <div className="prediction-record-loading">Couldn't load the season's games.</div>;
  if (!grades) {
    return (
      <div className="prediction-record-loading">
        {total ? `Loading the season's results… ${done} of ${total} games` : "Loading the season's results…"}
      </div>
    );
  }
  const skipped = countSkipped(
    grades.flatMap((g) => inScope(g.bets).filter((b) => filter === 'all' || b.key === filter)),
    minOdds,
  );
  const rows = markets.map(({ key, label }) => {
    const rec = { W: 0, L: 0, profit: 0 };
    // record and profit both come from the simulated bets, so the odds filter applies to both
    grades.forEach((g) => {
      const bet = inScope(g.bets).find((b) => b.key === key);
      if (!bet || !allowed(bet, minOdds)) return;
      if (bet.result === 'W' || bet.result === 'L') rec[bet.result] += 1;
      rec.profit += betReturn(stake, bet.price, bet.result) - stake;
    });
    return { key, label, ...rec };
  });
  const all = rows.reduce((acc, r) => ({ W: acc.W + r.W, L: acc.L + r.L, profit: acc.profit + r.profit }), {
    W: 0,
    L: 0,
    profit: 0,
  });
  return (
    <div className="season-totals">
      <div className="prediction-record-title">
        {lastSeason ? 'LAST SEASON · ' : ''}
        {modelTitle(grades)}
        {grades.length} GAMES
      </div>
      {/* the TOTAL / MONEYLINE / SPREAD / O/U buttons pick which lines show */}
      {(filter === 'all'
        ? [...rows, { key: 'all', label: 'Total', ...all }]
        : rows.filter((r) => r.key === filter)
      ).map((r) => (
        <div key={r.key} className={`season-row ${r.key === 'all' ? 'total' : ''}`}>
          <span>{r.label}</span>
          <span className="prediction-record-wl">
            {r.W}-{r.L}
          </span>
          <span className="prediction-record-pct">
            <CountUp value={pct(r)} />
          </span>
          <span className={`bet-return ${tone(r.profit)}`}>{signedMoney(r.profit)}</span>
        </div>
      ))}
      <SkippedNote minOdds={minOdds} skipped={skipped} />
      <LateNote grades={grades} />
    </div>
  );
};

// a game (AWAY @ HOME) or a UFC fight (RED VS BLUE)
const matchup = (g) =>
  g.red || g.blue
    ? `${(g.red?.lastName || g.red?.name || 'RED').toUpperCase()} VS ${(g.blue?.lastName || g.blue?.name || 'BLUE').toUpperCase()}`
    : `${g.away?.team?.abbreviation || 'AWAY'} @ ${g.home?.team?.abbreviation || 'HOME'}`;

// How many moneyline bets the ML limit took out (so it's clear it did something,
// or that there was nothing that short to take out).
export const SkippedNote = ({ minOdds, skipped }) =>
  minOdds ? (
    <div className="model-filter-note">
      {skipped
        ? `ML ${minOdds}: skipped ${skipped} moneyline ${skipped === 1 ? 'bet' : 'bets'} priced shorter than ${minOdds}.`
        : `ML ${minOdds}: no moneyline bets here were priced shorter than ${minOdds}.`}
    </div>
  ) : null;
export const countSkipped = (bets, minOdds) => (minOdds ? bets.filter((b) => !allowed(b, minOdds)).length : 0);

// The period's profit, with each bet behind SHOW EACH BET.
export const PeriodProfit = ({ days, period, stake, minOdds, skipped, showTotal = true }) => {
  const [showBets, setShowBets] = useState(false);
  const periodProfit = days.reduce((sum, d) => sum + d.profit, 0);
  if (!days.length) return <div className="prediction-record-loading">No graded bets yet.</div>;
  return (
    <div className="bet-results">
      {showTotal && (
        <div className="bet-row bet-total bet-week">
          <span>{period} PROFIT</span>
          <span className={`bet-return ${tone(periodProfit)}`}>{signedMoney(periodProfit)}</span>
        </div>
      )}
      <SkippedNote minOdds={minOdds} skipped={skipped} />
      <button
        type="button"
        className={`bet-each-toggle ${showBets ? 'open' : ''}`}
        aria-expanded={showBets}
        onClick={() => setShowBets((v) => !v)}
      >
        {showBets ? 'HIDE EACH BET' : 'SHOW EACH BET'}
        <span className="bet-results-caret" aria-hidden="true" />
      </button>
      {showBets && (
        <>
          <div className="bet-row bet-head">
            <span>BET</span>
            <span>WAGER</span>
            <span>ODDS</span>
            <span>RETURN</span>
          </div>
          {days.map((day) => (
            <div key={day.key} className="bet-day">
              <div className="bet-day-label">{day.label}</div>
              {day.games.map(({ game, bets }) => (
                <div key={game.id} className="bet-game">
                  <div className="bet-game-label">{matchup(game)}</div>
                  {bets.map((b) => (
                    <div key={b.key} className="bet-row">
                      <span className="bet-label">{b.label}</span>
                      <span>{money(stake)}</span>
                      <span>{fmtOdds(b.price)}</span>
                      <span className={`bet-return ${tone(b.profit)}`}>{money(b.back)}</span>
                    </div>
                  ))}
                </div>
              ))}
              <div className="bet-row bet-total">
                <span>{day.label} PROFIT</span>
                <span className={`bet-return ${tone(day.profit)}`}>{signedMoney(day.profit)}</span>
              </div>
            </div>
          ))}
        </>
      )}
    </div>
  );
};

// games: the games on screen (a week / a day). gradeGame(game) -> { winner,
// spread, total, bets } (cached); loadSeason() -> the season's finished games.
// period: 'WEEK' or 'DAY'. note: an optional explanation (ABOUT THE MODEL).
// parlays: PARLAY RESULTS (ParlayResults.js), shown before it.
// stake, filter, minOdds: the MODEL dropdown's FILTERS (see ModelPanel).
// These are the dropdown's results sections: the period's results, SEASON TO
// DATE and ABOUT THE MODEL, each collapsible. Mounted only while the dropdown
// is open, so nothing is graded until then.
export const ModelResults = ({
  games,
  stake,
  filter = 'all',
  minOdds = null,
  gradeGame = nflGrade,
  loadSeason = nflSeasonGames,
  period = 'WEEK',
  lg = 'nfl',
  spreadLabel = 'Spread',
  note = null,
  parlays = null,
}) => {
  const finished = useMemo(() => (games || []).filter((g) => g.status?.state === 'post'), [games]);
  const ids = finished.map((g) => g.id).join(',');
  const markets = useMemo(() => marketsFor(spreadLabel), [spreadLabel]);

  const graded = useAsyncData(
    async () => {
      const results = await runWithConcurrency(
        finished.map((g) => () => gradeGame(g)),
        2,
      );
      return results.map((r, i) => (r.ok && r.value ? { ...r.value, id: finished[i].id } : null)).filter(Boolean);
    },
    [ids, gradeGame],
    { enabled: finished.length > 0 },
  );

  const rows = markets.map(({ key, label }) => {
    const rec = { W: 0, L: 0, profit: 0 };
    (graded.data || []).forEach((g) => {
      const result = g[key];
      if (result === 'W' || result === 'L') rec[result] += 1;
      // each market's profit, at the unit size (the ML limit leaves out the
      // moneylines priced shorter than it)
      const bet = inScope(g.bets).find((b) => b.key === key);
      if (bet && allowed(bet, minOdds)) rec.profit += betReturn(stake, bet.price, bet.result) - stake;
    });
    return { key, label, ...rec };
  });
  const gradedById = Object.fromEntries((graded.data || []).map((g) => [g.id, g]));
  const total = rows.reduce((acc, r) => ({ W: acc.W + r.W, L: acc.L + r.L, profit: acc.profit + r.profit }), {
    W: 0,
    L: 0,
    profit: 0,
  });
  const word = period.toLowerCase();
  const days = betDays(finished, gradedById, filter, stake, minOdds);
  const skipped = countSkipped(
    (graded.data || []).flatMap((g) => inScope(g.bets).filter((b) => filter === 'all' || b.key === filter)),
    minOdds,
  );

  return (
    <>
      <ModelSection title={`THIS ${period}'S RESULTS`}>
        <div className="prediction-record-title">PREDICTION RECORD</div>
        {!finished.length ? (
          <div className="prediction-record-loading">No finished games this {word} yet.</div>
        ) : !graded.data ? (
          <div className="prediction-record-loading">Loading this {word}'s results…</div>
        ) : (
          <>
            <div className="prediction-record-rows">
              {/* the MARKET filter picks which lines show, as in SEASON TO DATE */}
              {(filter === 'all'
                ? [...rows, { key: 'all', label: 'Total', ...total }]
                : rows.filter((r) => r.key === filter)
              ).map((r) => (
                <div key={r.key} className={`prediction-record-row with-profit ${r.key === 'all' ? 'total' : ''}`}>
                  <span className="prediction-record-label">{r.label}</span>
                  <span className="prediction-record-wl">
                    {r.W}-{r.L}
                  </span>
                  <span className="prediction-record-pct">
                    <CountUp value={pct(r)} />
                  </span>
                  <span className={`prediction-record-profit bet-return ${tone(r.profit)}`}>
                    {signedMoney(r.profit)}
                  </span>
                </div>
              ))}
            </div>
            {/* each line's profit is on it: no separate period profit here */}
            <PeriodProfit
              days={days}
              period={period}
              stake={stake}
              minOdds={minOdds}
              skipped={skipped}
              showTotal={false}
            />
            <LateNote grades={graded.data} />
            {finished.length > graded.data.length && (
              <div className="model-filter-note">
                {finished.length - graded.data.length} finished{' '}
                {finished.length - graded.data.length === 1 ? 'game is' : 'games are'} waiting to be graded: they have no
                stored picks yet.
              </div>
            )}
          </>
        )}
      </ModelSection>
      <ModelSection title="SEASON TO DATE">
        <SeasonTotals
          stake={stake}
          minOdds={minOdds}
          filter={filter}
          loadSeason={loadSeason}
          gradeGame={gradeGame}
          markets={markets}
        />
      </ModelSection>
      {/* PARLAY RESULTS (ParlayResults.js), before ABOUT THE MODEL */}
      {parlays}
      {note && (
        <ModelSection title="ABOUT THE MODEL">
          <div className="league-model-note">{note}</div>
        </ModelSection>
      )}
    </>
  );
};

export default ModelResults;
