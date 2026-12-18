import React, { useState } from 'react';
import SlideOpen from './SlideOpen';
import useAsyncData from '../hooks/useAsyncData';
import {
  AllGamesParlay,
  ChartFrame,
  EvidenceNotes,
  PatternCard,
  PatternVerdict,
  VerdictLabel,
} from './PlayerStatsPanel';
import { fmtOdds } from '../api/betting';
import { getTeamBorderColor } from '../utils/teamColors';
import { MARKET_LABEL, dayPatternsKey, loadDayPatterns, teamPatternWords } from '../api/dayPatterns';
import { COLD_MAX, HOT_MIN, STREAK_FALLBACK_MIN } from '../api/suggestions';
import usePersistentState from '../hooks/usePersistentState';

// SETTINGS > ALL GAMES: two buttons, CHARTS and PARLAY (Dec 18). PARLAY:
// one parlay across the games shown (AllGamesParlay, PlayerStatsPanel.js).
// CHARTS opens a row of four, STREAKS / HOT / COLD / PATTERNS (Dec 15),
// each the top 15 across the games shown for the day (the NFL: the
// week), from one shared look through them (api/dayPatterns.js):
//  - STREAKS: players on the same side of their line the most games in a row
//  - HOT / COLD: the most / fewest overs in their last 10
//  - PATTERNS: the longest repeating runs, player props and each team's
//    moneyline, spread and over/under results

const LAST = 10; // a chart's usual number of games
const has = (v) => v !== null && v !== undefined;
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const signed = (v) => (v > 0 ? `+${fmt(v)}` : fmt(v));

// "NY @ CHA · 7:00 PM" (the NFL: with the day), LIVE or FINAL
const gameLabelOf = (lg, game) => {
  const teams = `${game.away?.team?.abbreviation || ''} @ ${game.home?.team?.abbreviation || ''}`;
  const state = game.status?.state;
  if (state === 'in') return `${teams} · LIVE`;
  if (state === 'post') return `${teams} · FINAL`;
  if (!game.date) return teams;
  const when = new Date(game.date).toLocaleString([], {
    ...(lg === 'nfl' ? { weekday: 'short' } : {}),
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${teams} · ${when.toUpperCase()}`;
};

const dateLabel = (date) => (date ? new Date(date).toLocaleDateString([], { month: 'numeric', day: 'numeric' }) : '');

// The team's games in the run as bars from a middle line, oldest on the left:
// up and gold for a win / cover / over, down and grey for the other, as tall
// as the margin (against the total); the number is the margin. The spread is
// yes or no: every bar the same height with a tick or a cross, the number
// the team's spread line in that game.
const SPREAD_BAR = 30; // % of the chart, from the middle
// currentId: a finished game itself (the last bar): ringed, labelled THIS
// older: the run's earlier games (oldest first), to the left; the chart
// opens on `games` and slides back to them
const MarginChart = ({ games: shown, older = [], market, currentId = null }) => {
  const games = older.length ? [...older, ...shown] : shown;
  const values = games.map((g) => g[market]);
  const yesNo = market === 'spread';
  const most = Math.max(1, ...values.map((v) => Math.abs(v)));
  const height = (v) => (yesNo ? SPREAD_BAR : (Math.abs(v) / most) * 36); // % of the chart, from the middle
  return (
    <ChartFrame count={games.length} className="margin-chart">
      <div className="prop-chart-bars margin-bars">
        <div className="margin-mid" />
        {games.map((g, i) => {
          const v = values[i];
          const h = height(v);
          const up = v > 0;
          return (
            <div
              key={g.id}
              className={`prop-chart-col ${g.id === currentId ? 'current' : ''}`}
              style={{ '--i': Math.max(0, i - older.length) }}
              title={g.score}
            >
              <div className={`margin-bar ${up ? 'hit up' : 'down'}`} style={{ height: `${h}%` }}>
                {yesNo && (
                  <span className="margin-mark" aria-label={up ? 'covered' : "didn't cover"}>
                    {up ? '✓' : '✕'}
                  </span>
                )}
              </div>
              <span
                className="prop-chart-value margin-value"
                style={up ? { bottom: `calc(${50 + h}% + 2px)` } : { top: `calc(${50 + h}% + 2px)` }}
              >
                {yesNo ? (g.spreadLine === 0 ? 'PK' : signed(g.spreadLine)) : signed(v)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="prop-chart-labels">
        {games.map((g) => (
          <div key={g.id} className={`prop-chart-label ${g.id === currentId ? 'current' : ''}`}>
            <span className="td-history-date">{g.id === currentId ? 'THIS' : dateLabel(g.date)}</span>
            <span className="td-history-opp">{g.opp}</span>
          </div>
        ))}
      </div>
    </ChartFrame>
  );
};

const TeamPatternCard = ({ lg, entry }) => {
  const { team, bet, market, pattern } = entry;
  // the usual 10 games, or the whole run when it's longer (up to 20)
  const span = Math.min(20, Math.max(LAST, pattern.length));
  // a finished game is the last bar: after a run that fills the chart, in the
  // oldest bar's place otherwise
  const prior = entry.current ? (pattern.length >= LAST ? span : span - 1) : span;
  const games = entry.current ? [...entry.games.slice(-prior), entry.current] : entry.games.slice(-prior);
  // the rest of the games looked at (up to 20 in all) slide in from the left
  const older = entry.games.slice(0, Math.max(0, entry.games.length - prior));
  // an over/under run is shown as the over, like a player's (the run says
  // which side is due): its line and price up top
  const shown = market === 'total' ? (entry.next === 'O' ? bet : entry.breakBet || bet) : bet;
  // whether the run held: entry.won is the due bet's result
  const continued = has(entry.won) ? entry.won : null;
  const onTeam = shown.team || team;
  return (
    <div className="td-card prop-card suggest-card pattern-card team-pattern-card">
      <PatternVerdict continued={continued} />
      <div className="pattern-game">
        {gameLabelOf(lg, entry.game)}
        <VerdictLabel continued={continued} />
      </div>
      <div className="suggest-head">
        <div
          className="player-headshot small pattern-team-logo"
          style={team ? { borderColor: getTeamBorderColor(team) } : undefined}
        >
          {team?.logo && <img src={team.logo} alt="" draggable={false} />}
        </div>
        <span className="suggest-who">
          <span className="player-name">{team?.displayName || team?.abbreviation}</span>
          <span className="player-pos">{MARKET_LABEL(lg)[market]} RESULTS</span>
        </span>
        <span className="suggest-bet">
          <span className="suggest-side">{shown.text}</span>
          <span className="suggest-stat">
            {MARKET_LABEL(lg)[market]}
            {onTeam && market !== 'total' && onTeam.id !== team?.id ? ' · AGAINST THEM' : ''}
          </span>
          <span className="suggest-price">{has(shown.price) ? fmtOdds(shown.price) : 'no price'}</span>
        </span>
      </div>
      {games.length > 0 && <MarginChart games={games} older={older} market={market} currentId={entry.current?.id} />}
      <ul className="suggest-reasons">
        {teamPatternWords(entry, lg).map((r, i) => (
          <li key={r} className={i === 0 ? 'pattern' : ''}>
            {r}
          </li>
        ))}
        <EvidenceNotes evidence={entry.evidence} />
      </ul>
    </div>
  );
};

// what each button shows, and what it says when there's nothing
const KINDS = [
  { key: 'streak', label: 'STREAKS' },
  { key: 'hot', label: 'HOT' },
  { key: 'cold', label: 'COLD' },
  { key: 'patterns', label: 'PATTERNS' },
];
const NONE = {
  streak: `No one is ${STREAK_FALLBACK_MIN} or more games in a row on one side of his line`,
  hot: `No one went over his line in ${HOT_MIN} or more of his last 10`,
  cold: `No one went over his line in only ${COLD_MAX} or fewer of his last 10`,
  patterns: 'No repeating patterns',
};

const DayPatterns = ({ lg, games, kind = 'patterns' }) => {
  const [progress, setProgress] = useState(null);
  const key = dayPatternsKey(lg, games);
  const result = useAsyncData(
    () => loadDayPatterns({ lg, games, onProgress: (done, of) => setProgress({ done, of }) }),
    [lg, key],
    { enabled: games.length > 0 },
  );
  if (!games.length) return <div className="bet-message small">No games shown to look through.</div>;
  if (result.loading && !result.data) {
    return (
      <div className="bet-message breathing">
        {progress && progress.of
          ? `Looking through ${progress.of} games… ${progress.done} of ${progress.of}`
          : 'Looking through the games…'}
      </div>
    );
  }
  if (result.error && !result.data)
    return <div className="bet-message small">Couldn't look through the games right now.</div>;
  const { games: looked = 0 } = result.data || {};
  const found = (kind === 'patterns' ? result.data?.found : result.data?.[kind]) || [];
  if (!found.length) {
    return (
      <div className="bet-message small">
        {NONE[kind]} in the {looked} games shown.
      </div>
    );
  }
  return (
    <div className="suggest-list day-patterns">
      {found.map((f) =>
        f.kind === 'team' ? (
          <TeamPatternCard key={f.key} lg={lg} entry={f} />
        ) : (
          <PatternCard
            key={f.key}
            lg={lg}
            game={f.game}
            found={f}
            boxStats={f.boxStats}
            boxLoaded={f.boxLoaded}
            gameLabel={gameLabelOf(lg, f.game)}
          />
        ),
      )}
    </div>
  );
};

// embedded: just its contents, for SETTINGS > ALL GAMES (SettingsPanel.js):
// the four buttons in one row, then the picked one's top 15
const PatternsPanel = ({ lg, games, embedded = false }) => {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = usePersistentState('allGamesMode', 'streak');
  const [top, setTop] = usePersistentState('allGamesTop', 'charts');
  const picked = KINDS.some((k) => k.key === kind) ? kind : 'streak';
  if (embedded) {
    return (
      // no box of its own: the cards use the menu's whole width
      <div className="patterns-panel embedded">
        <div className="bet-filter player-stats-modes two all-games-modes" role="tablist" aria-label="All games">
          {[
            ['charts', 'CHARTS'],
            ['parlay', 'PARLAY'],
          ].map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={top === key}
              className={`bet-filter-btn ${top === key ? 'active' : ''}`}
              onClick={() => setTop(key)}
            >
              {label}
            </button>
          ))}
        </div>
        {top === 'parlay' ? (
          <AllGamesParlay lg={lg} games={games} />
        ) : (
          <>
            <div className="player-stats-mode-box player-stats-charts all-games-charts">
              <div
                className="bet-filter player-stats-modes four all-games-modes"
                role="tablist"
                aria-label="All games charts"
              >
                {KINDS.map((k) => (
                  <button
                    key={k.key}
                    type="button"
                    role="tab"
                    aria-selected={picked === k.key}
                    className={`bet-filter-btn mode-${k.key} ${picked === k.key ? 'active' : ''}`}
                    onClick={() => setKind(k.key)}
                  >
                    {k.label}
                  </button>
                ))}
              </div>
            </div>
            <DayPatterns key={picked} lg={lg} games={games} kind={picked} />
          </>
        )}
      </div>
    );
  }
  return (
    <div className="gold-box prediction-record-outer model-panel patterns-panel">
      <div className="prediction-record">
        <button
          type="button"
          className={`bet-results-toggle gold-box-text ${open ? 'open' : ''}`}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="game-section-name">
            PATTERNS
            <span className="gold-caret" aria-hidden="true" />
          </span>
        </button>
        <SlideOpen open={open} className="model-results-body">
          <div className="model-results-content">
            <DayPatterns lg={lg} games={games} />
          </div>
        </SlideOpen>
      </div>
    </div>
  );
};

export default PatternsPanel;
