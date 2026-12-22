import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useAsyncData from '../hooks/useAsyncData';
import useGlideBack from '../hooks/useGlideBack';
import TeamToggle from './TeamToggle';
import { fmtOdds } from '../api/betting';
import { getTeamBorderColor, getTeamBackgroundStyle, getTeamColor, getTeamTextColor } from '../utils/teamColors';
import {
  PLAYER_STATS,
  gamesForChart,
  olderGames,
  oppLabelOf,
  withFinalGame,
  doneGames,
  getPlayerGames,
  getPlayerHistory,
  getPlayerProps,
  getGameStats,
  madeLine,
  propFor,
  seasonStats,
  statFits,
  statsInGame,
} from '../api/playerProps';
import {
  MAX_PICKS,
  NFL_TD,
  COLD_MAX,
  HOT_MIN,
  STREAK_FALLBACK_MIN,
  findPatterns,
  findRuns,
  patternWords,
  reasonsFor,
  runWords,
  suggestBets,
} from '../api/suggestions';
import { getGamePlayers } from '../api/gamePlayers';
import { addEvidence } from '../api/patternEvidence';
import { buildSlip, isStar, legKey, legReasons, lineLegResult } from '../api/parlay';
import { loadParlaySet, setNote, withBookPrice } from '../api/parlaySets';
import { canBet, legsOfGame, propLeg, tdLeg } from '../utils/parlayLegs';
import Parlay, { FactRows, LegMiniBars } from './Parlay';
import { Holdable, useParlay } from './ParlayContext';
import preloadImages from '../utils/preloadImages';
import CountUp from '../motion/CountUp';
import DefaultStar from './DefaultStar';
import { openingMode, useDefaultMode, useHoldToSet } from '../utils/defaultTab';

// PLAYER STATS (every sport but UFC): pick a team (or both), a stat, then a
// player (or ALL PLAYERS) from those DraftKings has that stat for. ALL PLAYERS lists everyone DraftKings has a line for in
// that stat, biggest line first, with how often they went over it in their
// last 10 games; tap one (or pick him) for his chart: his last 10 games as
// bars, gold where he went over the line, the line itself dotted across.
//
// Wherever a line shows, DraftKings' price shows beside it. ESPN gives the
// NFL's lines without prices, so there they come from the SportsGameOdds
// slate (bookOdds), when its line is the same one.
//
// extra (the NFL's ANYTIME TD): a stat drawn by the page itself,
// { key, label, fits(position), price(player), all(teamSide), player(player) }
// (price: his price for it, or null when he has none).

const BOTH_TEAMS = { key: 'all', label: 'ALL' };
const LAST = 10;
const NO_STATS = [];

export const fmtLine = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const has = (v) => v !== null && v !== undefined;
// DraftKings' prices for a line: both sides of an over/under ("O -109 ·
// U -117"), the over of a one-sided market ("1+"), or '' when there are none
const prices = (prop) =>
  prop
    ? [has(prop.over) ? `O ${fmtOdds(prop.over)}` : null, has(prop.under) ? `U ${fmtOdds(prop.under)}` : null].filter(
        Boolean,
      )
    : [];
export const priceText = (prop) => prices(prop).join(' · ');
// the line as the chart labels it: "27.5", or "1+" for an at-least market
export const lineNumber = (prop) => (has(prop?.atLeast) ? `${prop.atLeast}+` : fmtLine(prop.line));
const avg = (values) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const headshotOf = (lg, player) =>
  player.headshot || `https://a.espncdn.com/i/headshots/${lg}/players/full/${player.id}.png`;

const teamTextStyle = (team) => {
  const color = team ? getTeamTextColor(team) : null;
  return color ? { color } : undefined;
};

const Headshot = ({ lg, player, team, size = '' }) => (
  <div className={`player-headshot ${size}`} style={team ? { borderColor: getTeamBorderColor(team) } : undefined}>
    <img
      src={headshotOf(lg, player)}
      alt=""
      draggable={false}
      onError={(e) => {
        e.currentTarget.style.display = 'none';
      }}
    />
  </div>
);

// ---------- the chart ----------

// A chart's box. Up to 10 games share its width; more (a live game's bar
// after the last 10, a long PATTERNS run) keep the usual 10-game width each
// and slide sideways, like each team's win / loss blocks: the bars and their
// labels move as one piece, and it opens on the newest games at the right
// (see .prop-chart.scrolls in sports.scss). Slid back and left alone for 7 s,
// it glides back to the newest games (useGlideBack).
const ChartScroller = ({ className, children }) => {
  const ref = useRef(null);
  useGlideBack(ref);
  return (
    <div className={`prop-chart scrolls ${className}`}>
      <div className="prop-chart-scroll" ref={ref}>
        <div className="prop-chart-track">{children}</div>
      </div>
    </div>
  );
};

export const ChartFrame = ({ count, className = '', children }) =>
  count > LAST ? (
    <ChartScroller className={className}>{children}</ChartScroller>
  ) : (
    <div className={`prop-chart ${className}`}>{children}</div>
  );

// The last games as bars, oldest on the left: the number over each bar, the
// date and opponent under it; gold above the line, grey under it (gold for
// all with no line). The line runs dotted across at its height.
// g.dateLabel stands in for g.date when the caller has its own (the TD card);
// lineLabel for the line's number (it shows its price too).
// hideZero: no number over an empty bar (the TD chart, where most are).
// atLeast (a "1+" market: anytime TD, to score a goal, a home run): the line
// is drawn at that number, level with the top of a bar that just makes it,
// rather than at the half point under it.
// under: an UNDER bet's chart (SUGGESTED): gold where he stayed under it
// g.live: the game going on now (withFinalGame), the last bar, breathing,
// labelled LIVE
// older: games before `games` (oldest first, olderGames): drawn to their left,
// so the chart opens on `games` and slides back to these; the callers count
// only `games`
export const PropChart = ({
  games: shown,
  older = [],
  stat,
  line,
  atLeast = null,
  currentId,
  lineLabel,
  hideZero = false,
  under = false,
}) => {
  const games = older.length ? [...older, ...shown] : shown;
  // the shown games' bars grow one after another as before; the older ones
  // (off to the left) with the first
  const growAt = (i) => Math.max(0, i - older.length);
  const values = games.map((g) => stat.value(g.stats || {}));
  const drawAt = has(atLeast) ? atLeast : line;
  const top = Math.max(1, drawAt ?? 0, ...values) * 1.18;
  const pct = (v) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`;
  // the line's number sits at its right end, over the last bar: when a value
  // there ends near the line the number would hide it, so the number fades
  // out and back now and then
  const covers =
    line !== null && line !== undefined && values.length > 0 && Math.abs(values[values.length - 1] - drawAt) / top < 0.14;
  return (
    <ChartFrame count={games.length}>
      <div className="prop-chart-bars">
        {line !== null && line !== undefined && (
          <div className="prop-chart-line" style={{ bottom: pct(drawAt) }}>
            <span className={covers ? 'line-label-fading' : undefined}>{lineLabel || fmtLine(line)}</span>
          </div>
        )}
        {games.map((g, i) => {
          const v = values[i];
          const over = line === null || line === undefined ? true : under ? v < line : v > line;
          return (
            <div
              key={g.id}
              className={`prop-chart-col ${g.id === currentId ? 'current' : ''} ${g.live ? 'live' : ''}`}
              style={{ '--i': growAt(i) }} // motion "BARS GROW": one after another
            >
              <span className="prop-chart-value">{hideZero && !v ? '' : fmtLine(v)}</span>
              <div className={`prop-chart-bar ${over ? 'hit' : ''}`} style={{ height: pct(v) }} />
            </div>
          );
        })}
      </div>
      <div className="prop-chart-labels">
        {games.map((g) => (
          <div key={g.id} className={`prop-chart-label ${g.id === currentId ? 'current' : ''} ${g.live ? 'live' : ''}`}>
            <span className="td-history-date">
              {g.live
                ? 'LIVE'
                : g.id === currentId
                ? 'THIS'
                : (g.dateLabel ??
                  (g.date
                    ? new Date(g.date).toLocaleDateString([], {
                        month: 'numeric',
                        day: 'numeric',
                      })
                    : ''))}
            </span>
            <span className="td-history-opp">{g.opp}</span>
          </div>
        ))}
      </div>
    </ChartFrame>
  );
};

// how many of the games went over the line: { over, of }
const overCount = (games, stat, line) => {
  if (line === null || line === undefined) return null;
  return {
    over: games.filter((g) => stat.value(g.stats || {}) > line).length,
    of: games.length,
  };
};

// The player's season so far, in the row right under his picture (the TD
// card has the same row).
export const SeasonRow = ({ stats }) =>
  stats ? (
    <div className="td-stats prop-season" title={`${stats.season} season`}>
      {stats.items.map((item) => (
        <div key={item.label} className="td-stat">
          <span className="td-stat-value">
            <CountUp value={item.value} />
          </span>
          <span className="td-stat-label">{item.label}</span>
        </div>
      ))}
    </div>
  ) : null;

// ---------- one player's card ----------

// the green corner (like a TD scorer's): he made the line in this game
const MadeIt = ({ stats, stat, prop }) =>
  stats && madeLine(stat.value(stats), prop) ? (
    <span className="pick-result right" title={`Made it: ${stat.value(stats)}`} />
  ) : null;

// a line's prices, each side held on its own to add that side to USER
// (DATA > PARLAY): "O -115 · U -105"
const SidePrices = ({ lg, game, player, stat, prop }) => {
  const sides = [
    ['over', 'O', prop.over],
    ['under', 'U', prop.under],
  ].filter(([, , price]) => has(price));
  if (!sides.length) return 'DK LINE';
  return sides.map(([side, letter, price], i) => (
    <React.Fragment key={side}>
      {i > 0 && ' · '}
      <Holdable as="span" className="side-price" leg={holdLegOf(lg, game, player, stat, prop, side)}>
        {letter} {fmtOdds(price)}
      </Holdable>
    </React.Fragment>
  ));
};

const PlayerCard = ({ lg, game, player, stat, prop, boxStats, noSeason = false }) => {
  const team = game[player.teamSide]?.team;
  const log = useAsyncData(() => getPlayerGames(lg, player.id, game.season), [lg, player.id, game.season]);
  // a finished game is the last bar: from his game log, or the box score until it has it
  const games = useMemo(
    () =>
      withFinalGame(
        gamesForChart(log.data, game, LAST),
        game,
        LAST,
        stat.noBox ? null : boxStats,
        oppLabelOf(game, player.teamSide),
      ),
    [log.data, game, stat.noBox, boxStats, player.teamSide],
  );
  // older games to slide back to (not counted)
  const older = useMemo(() => olderGames(log.data, game, games), [log.data, game, games]);
  // a live game's bar (what he has so far) isn't counted
  const counted = doneGames(games);
  const values = counted.map((g) => stat.value(g.stats || {}));
  const count = overCount(counted, stat, prop?.line);
  const average = avg(values);
  const season = useMemo(
    () => (log.data ? seasonStats(lg, player.position, log.data, game) : null),
    [lg, player.position, log.data, game],
  );
  return (
    <div className="td-card prop-card">
      <div className="td-card-top">
        <Headshot lg={lg} player={player} team={team} size="large" />
        <div className="td-card-name">
          <span className="player-name">{player.name}</span>
          <span className="player-pos">
            {player.position} ·{' '}
            <span className="td-team-abbr" style={teamTextStyle(team)}>
              {team?.abbreviation}
            </span>
          </span>
        </div>
        <div className="td-card-numbers">
          <span className="td-card-pct">{prop ? lineNumber(prop) : '—'}</span>
          <span className="td-card-odds">
            {prop ? <SidePrices lg={lg} game={game} player={player} stat={stat} prop={prop} /> : 'no line'}
          </span>
        </div>
      </div>
      {!noSeason && <SeasonRow stats={season} />}
      <div className="prop-card-stat">{stat.label}</div>
      <MadeIt stats={statsInGame(log.data, game, boxStats, stat)} stat={stat} prop={prop} />
      {log.loading && !log.data ? (
        <div className="bet-message small breathing">Loading {player.shortName || player.name}'s games…</div>
      ) : !games.length ? (
        <div className="bet-message small">No games yet.</div>
      ) : (
        <>
          <PropChart
            games={games}
            older={older}
            stat={stat}
            line={prop?.line}
            atLeast={prop?.atLeast}
            lineLabel={prop ? lineNumber(prop) : null}
            currentId={String(game.id)}
          />
          <div className="td-stats">
            <div className="td-stat">
              <span className="td-stat-value">{prop ? lineNumber(prop) : '—'}</span>
              <span className="td-stat-label">LINE</span>
              {priceText(prop) && <span className="td-stat-label">{priceText(prop)}</span>}
            </div>
            <div className="td-stat">
              <span className="td-stat-value">
                <CountUp value={average === null ? '—' : average.toFixed(1)} />
              </span>
              <span className="td-stat-label">L{counted.length} AVG</span>
            </div>
            <div className="td-stat">
              <span className="td-stat-value">
                <CountUp value={count ? `${count.over}/${count.of}` : '—'} />
              </span>
              <span className="td-stat-label">OVER</span>
            </div>
            <div className="td-stat">
              <span className="td-stat-value">
                <CountUp value={fmtLine(Math.max(...values))} />
              </span>
              <span className="td-stat-label">HIGH</span>
            </div>
          </div>
        </>
      )}
    </div>
  );
};

// ---------- SUGGESTED: the best bets on the game's player lines ----------

// the bet in words: "OVER 24.5", "UNDER 4.5", "1+" (an anytime / to-score market)
const betText = (pick) =>
  has(pick.prop.atLeast) && pick.side === 'over'
    ? `${pick.prop.atLeast}+`
    : `${pick.side.toUpperCase()} ${fmtLine(pick.prop.line)}`;

// did it win, once the game is on: true / false, or null while it's open
const outcome = (pick, stats, final) => {
  if (!stats) return null;
  const v = pick.stat.value(stats);
  if (!Number.isFinite(v)) return null;
  const over = madeLine(v, pick.prop);
  if (pick.side === 'over') return over ? true : final ? false : null;
  return over ? false : final ? true : null;
};

const SuggestedCard = ({ lg, game, pick, boxStats, onOpen }) => {
  const { player } = pick;
  const team = game[player.teamSide]?.team;
  // a finished game is the last bar (from the box score)
  const games = useMemo(
    () => withFinalGame(gamesForChart(pick.games, game, LAST), game, LAST, boxStats, oppLabelOf(game, player.teamSide)),
    [pick.games, game, boxStats, player.teamSide],
  );
  const older = useMemo(() => olderGames(pick.games, game, games), [pick.games, game, games]);
  const won = outcome(pick, boxStats, game.status?.state === 'post');
  return (
    <div className="td-card prop-card suggest-card">
      {won !== null && <span className={`pick-result ${won ? 'right' : 'wrong'}`} />}
      <button type="button" className="suggest-head" onClick={onOpen} title="Open his chart in this stat">
        <Headshot lg={lg} player={player} team={team} size="small" />
        <span className="suggest-who">
          <span className="player-name">{player.name}</span>
          <span className="player-pos">
            {player.position} ·{' '}
            <span className="td-team-abbr" style={teamTextStyle(team)}>
              {team?.abbreviation}
            </span>
          </span>
        </span>
        <span className="suggest-bet">
          <span className="suggest-side">{betText(pick)}</span>
          <span className="suggest-stat">{pick.stat.label}</span>
          <span className="suggest-price">{fmtOdds(pick.price)}</span>
        </span>
      </button>
      {games.length > 0 && (
        <PropChart
          games={games}
          older={older}
          stat={pick.stat}
          line={pick.prop.line}
          atLeast={pick.prop.atLeast}
          lineLabel={lineNumber(pick.prop)}
          hideZero={pick.stat.key === 'td'}
          under={pick.side === 'under'}
          currentId={String(game.id)}
        />
      )}
      <ul className="suggest-reasons">
        {reasonsFor(pick).map((r) => (
          <li key={r} className={/^PATTERN/.test(r) ? 'pattern' : ''}>
            {r}
          </li>
        ))}
      </ul>
    </div>
  );
};

// how picks like these did when tested on this season's finished games
// (suggestions.js, TUNE)
const TESTED = {
  nba: "Tested on 352 of this season's finished NBA games, picks like these won 52%: about even after the bookmaker's cut, unders a little ahead of overs.",
  nhl: "Tested on 457 of this season's finished NHL games, picks like these lost about 6% a bet: hockey props are hard to beat.",
  nfl: 'Not tested on the NFL yet: there are no past prices to test against.',
  mlb: "Not tested on MLB yet: the season's over.",
};

// (not shown since Dec 14's PLAYERS / STREAKS / PATTERNS / HOT / COLD; kept
// for bringing back)
export const SuggestedPicks = ({ lg, game, players, lineFor, tdPrice, linesReady, boxData, onOpen, teamSide }) => {
  const [progress, setProgress] = useState(null);
  const ids = players.map((p) => p.id).join(',');
  const result = useAsyncData(
    () => suggestBets({ lg, game, players, lineFor, tdPrice, onProgress: (done, of) => setProgress({ done, of }) }),
    [lg, game.id, ids, lineFor, tdPrice],
    { enabled: linesReady && players.length > 0 },
  );
  if (!linesReady || (result.loading && !result.data)) {
    return (
      <div className="bet-message breathing">
        {progress && progress.of
          ? `Looking through ${progress.of} players' games… ${progress.done} of ${progress.of}`
          : 'Looking through the player lines…'}
      </div>
    );
  }
  if (result.error && !result.data)
    return <div className="bet-message small">Couldn't build the suggestions right now.</div>;
  const { picks = [], lines = 0, looked = 0 } = result.data || {};
  if (!lines) {
    return (
      <div className="bet-message small">
        DraftKings has no player lines for {teamSide === 'all' ? 'this game' : 'this team'}
        {game.status?.state === 'post' ? '' : ' yet'}, so there's nothing to suggest.
      </div>
    );
  }
  if (!picks.length) {
    return (
      <div className="bet-message small">
        Nothing stands out: none of the {lines} lines looked worth more than its price after weighing {looked} players'
        games.
      </div>
    );
  }
  return (
    <div className="suggest-list">
      <div className="suggest-intro">
        {picks.length === MAX_PICKS ? 'The 10 best' : `${picks.length} of the best`} bets from {lines} DraftKings lines,
        weighed against {looked} players' games: their last 10, the season, this matchup, their form and any repeating
        pattern. {TESTED[lg] || ''} Not betting advice.
      </div>
      {picks.map((pick) => (
        <SuggestedCard
          key={`${pick.player.id}-${pick.stat.key}`}
          lg={lg}
          game={game}
          pick={pick}
          boxStats={boxData?.[pick.player.id]}
          onOpen={() => onOpen(pick)}
        />
      ))}
    </div>
  );
};

// ---------- PATTERNS: repeating overs and unders, longest first ----------

// What else backs a pattern up or says it'll break (api/patternEvidence.js):
// a note each, then the verdict when they lean one way.
const EVIDENCE_TAG = { for: 'BACKS IT', against: 'AGAINST IT', note: 'NOTE', with: 'GOES WITH', clash: 'CLASHES WITH' };
// one line per kind: every BACKS IT note in one sentence ("…; …; …."), then
// every AGAINST IT note, then the rest one by one; no GOES WITH lines, and no
// BACKED UP / LIKELY TO BREAK verdict line (Dec 14)
const evidenceLines = (notes) => {
  const joined = (kind) => {
    const texts = notes
      .filter((n) => n.kind === kind)
      .map((n) => n.text.replace(/\.\s*$/, ''))
      // later parts of the sentence start small ("against CHI"), but not a
      // name or a team's letters ("CHI gives up")
      .map((t, i) => (i > 0 && /^[A-Z][a-z]/.test(t) && !/^New QB/.test(t) ? t[0].toLowerCase() + t.slice(1) : t));
    return texts.length ? [{ kind, text: `${texts.join('; ')}.` }] : [];
  };
  return [
    ...joined('for'),
    ...joined('against'),
    ...notes.filter((n) => !['for', 'against', 'with'].includes(n.kind)),
  ];
};

export const EvidenceNotes = ({ evidence }) =>
  evidence ? (
    <>
      {evidenceLines(evidence.notes).map((n) => (
        <li key={n.text} className={`evidence ${n.kind}`}>
          <span className="evidence-tag">{EVIDENCE_TAG[n.kind]}</span> {n.text}
        </li>
      ))}
    </>
  ) : null;

// gameLabel: the game it's in, over the card (MODEL > PATTERNS lists every
// game's); onOpen: tapping the head opens his chart (none: the head is plain)
// a pattern's result once its game has one (every pattern card, both PATTERNS
// lists): a green CONTINUED when the side it said was due came in, a red
// BROKEN when it didn't: the corner (PatternVerdict) and the word, centred
// in the head row between the name and the line (VerdictLabel)
const decided = (continued) => continued !== null && continued !== undefined;
// dnp: he didn't play in the finished game (a grey corner and DID NOT PLAY)
export const PatternVerdict = ({ continued, dnp = false }) =>
  dnp ? (
    <span className="pick-result dnp" />
  ) : decided(continued) ? (
    <span className={`pick-result ${continued ? 'right' : 'wrong'}`} />
  ) : null;
export const VerdictLabel = ({ continued, dnp = false }) =>
  dnp ? (
    <span className="pattern-verdict dnp">DID NOT PLAY</span>
  ) : decided(continued) ? (
    <span className={`pattern-verdict ${continued ? 'continued' : 'broken'}`}>
      {continued ? 'CONTINUED' : 'BROKEN'}
    </span>
  ) : null;

// a finished game he wasn't in: its box score is in (boxLoaded) and has no
// stats of his (Dec 15)
export const didNotPlay = (game, boxLoaded, boxStats) =>
  game.status?.state === 'post' && Boolean(boxLoaded) && (!boxStats || Object.keys(boxStats).length === 0);

export const PatternCard = ({ lg, game, found, boxStats = null, boxLoaded = false, onOpen = null, gameLabel = null }) => {
  const { player } = found;
  const team = game[player.teamSide]?.team;
  // the chart reaches back over the whole run when it's longer than 10 games (up to 20)
  const span = Math.min(20, Math.max(LAST, found.pattern.length));
  // a finished game is the last bar (from the box score); it's added after a
  // run that fills the chart, and takes the oldest bar's place otherwise
  const full = found.pattern.length >= LAST ? span + 1 : span;
  const games = useMemo(
    () =>
      withFinalGame(gamesForChart(found.games, game, span), game, full, boxStats, oppLabelOf(game, player.teamSide)),
    [found.games, game, span, full, boxStats, player.teamSide],
  );
  const older = useMemo(() => olderGames(found.games, game, games), [found.games, game, games]);
  // the card is always the over (the pattern says which side is due): its
  // line and price up top
  const over = { ...found, side: 'over', price: found.prop.over };
  // whether the pattern held: the side it said was due came in
  const continued = outcome(
    { ...found, side: found.pattern.next === 'O' ? 'over' : 'under' },
    boxStats,
    game.status?.state === 'post',
  );
  const dnp = didNotPlay(game, boxLoaded, boxStats);
  const HeadTag = onOpen ? 'button' : 'div';
  // a hold adds the bet the card shows (the over) to USER
  return (
    <Holdable
      leg={holdLegOf(lg, game, player, found.stat, found.prop, 'over')}
      className={`td-card prop-card suggest-card pattern-card hold-card ${dnp ? 'dnp' : ''}`}
    >
      <PatternVerdict continued={continued} dnp={dnp} />
      {/* with a game row (SETTINGS > PATTERNS) the verdict sits centred in
          it; otherwise in the head row */}
      {gameLabel && (
        <div className="pattern-game">
          {gameLabel}
          <VerdictLabel continued={continued} dnp={dnp} />
        </div>
      )}
      <HeadTag
        {...(onOpen ? { type: 'button', onClick: onOpen, title: 'Open his chart in this stat' } : {})}
        className="suggest-head"
      >
        <Headshot lg={lg} player={player} team={team} size="small" />
        <span className="suggest-who">
          <span className="player-name">{player.name}</span>
          <span className="player-pos">
            {player.position} ·{' '}
            <span className="td-team-abbr" style={teamTextStyle(team)}>
              {team?.abbreviation}
            </span>
          </span>
        </span>
        {!gameLabel && <VerdictLabel continued={continued} dnp={dnp} />}
        <span className="suggest-bet">
          <span className="suggest-side">{betText(over)}</span>
          <span className="suggest-stat">{found.stat.label}</span>
          <span className="suggest-price">
            {/* no price on either side: a finished game's line, whose prices are gone */}
            {has(over.price) ? fmtOdds(over.price) : has(found.prop.under) ? 'no price' : ''}
          </span>
        </span>
      </HeadTag>
      {games.length > 0 && (
        <PropChart
          games={games}
          older={older}
          stat={found.stat}
          line={found.prop.line}
          atLeast={found.prop.atLeast}
          lineLabel={lineNumber(found.prop)}
          hideZero={found.stat.key === 'td'}
          currentId={String(game.id)}
        />
      )}
      <ul className="suggest-reasons">
        {(found.run ? runWords(found) : patternWords(found)).map((r, i) => (
          <li key={r} className={i === 0 ? 'pattern' : ''}>
            {r}
          </li>
        ))}
        <EvidenceNotes evidence={found.evidence} />
      </ul>
    </Holdable>
  );
};

const PatternList = ({ lg, game, players, lineFor, tdPrice, linesReady, boxData, onOpen, teamSide }) => {
  const [progress, setProgress] = useState(null);
  const ids = players.map((p) => p.id).join(',');
  const result = useAsyncData(
    async () => {
      const result = await findPatterns({
        lg,
        game,
        players,
        lineFor,
        tdPrice,
        onProgress: (done, of) => setProgress({ done, of }),
      });
      // what else backs each one up, or says it'll break
      await addEvidence({ lg, entries: result.found.map((f) => Object.assign(f, { game })) }).catch(() => null);
      return result;
    },
    [lg, game.id, ids, lineFor, tdPrice],
    { enabled: linesReady && players.length > 0 },
  );
  if (!linesReady || (result.loading && !result.data)) {
    return (
      <div className="bet-message breathing">
        {progress && progress.of
          ? `Looking for patterns in ${progress.of} players' games… ${progress.done} of ${progress.of}`
          : 'Looking through the player lines…'}
      </div>
    );
  }
  if (result.error && !result.data)
    return <div className="bet-message small">Couldn't look for patterns right now.</div>;
  const { found = [], lines = 0, looked = 0 } = result.data || {};
  if (!lines) {
    return (
      <div className="bet-message small">
        DraftKings has no player lines for {teamSide === 'all' ? 'this game' : 'this team'}
        {game.status?.state === 'post' ? '' : ' yet'}, so there are no patterns to look for.
      </div>
    );
  }
  if (!found.length) {
    return (
      <div className="bet-message small">
        No repeating patterns in {looked} players' last {20} games against their {lines} lines.
      </div>
    );
  }
  return (
    <div className="suggest-list">
      {found.map((f) => (
        <PatternCard
          key={`${f.player.id}-${f.stat.key}`}
          lg={lg}
          game={game}
          found={f}
          boxStats={boxData?.[f.player.id]}
          boxLoaded={Boolean(boxData && Object.keys(boxData).length)}
          onOpen={() => onOpen(f)}
        />
      ))}
    </div>
  );
};

// ---------- PARLAY: STARS, ALL PLAYERS and USER ----------

const LEG_CORNER = { won: 'right', lost: 'wrong', dnp: 'dnp' };
const LEG_WORD = { won: 'HIT', lost: 'MISSED', dnp: 'DID NOT PLAY' };

// how a leg did: 'won' / 'lost' once it's settled (an over the moment he
// gets there, an under at the final), 'dnp' when he didn't play, else null
export const legResult = (leg, game, boxData, boxLoaded) => {
  const stats = boxData?.[leg.player.id];
  if (didNotPlay(game, boxLoaded, stats)) return 'dnp';
  const won = outcome(leg, stats, game.status?.state === 'post');
  return won === null ? null : won ? 'won' : 'lost';
};

// The leg a hold adds to the person's own parlay (DATA > PARLAY > USER), or
// takes out again: a player's line (the side given; the NFL's anytime TD
// only as a yes). None once the game is over.
export const holdLegOf = (lg, game, player, stat, prop, side = 'over') => {
  if (!canBet(game) || !player || !stat || !prop) return null;
  if (stat.key === 'td') return side === 'over' ? tdLeg(game, player, prop.over ?? null) : null;
  return propLeg(lg, game, player, stat, prop, side);
};

// one leg, folded up (who and what, then his last 10 games as small bars)
// or, after a tap, open: his chart against the line (a live game's bar at
// the end) and the case for it. Hold it to add it to USER.
export const ParlayLegCard = ({ lg, game, leg, n, result, boxStats, open, toggle, gameLabel = null }) => {
  const { player } = leg;
  const team = game[player.teamSide]?.team;
  const games = useMemo(
    () => withFinalGame(gamesForChart(leg.games, game, LAST), game, LAST, boxStats, oppLabelOf(game, player.teamSide)),
    [leg.games, game, boxStats, player.teamSide],
  );
  const older = useMemo(() => olderGames(leg.games, game, games), [leg.games, game, games]);
  const why = useMemo(() => legReasons(leg), [leg]);
  const marks = useMemo(() => {
    const vals = games.map((g) => ({ g, v: leg.stat.value(g.stats || {}) }));
    const top = Math.max(1, ...vals.map((x) => x.v || 0), has(leg.prop.atLeast) ? leg.prop.atLeast : leg.prop.line || 0);
    return vals.map(({ g, v }) => {
      const made = madeLine(v, leg.prop);
      return { id: g.id, live: Boolean(g.live), hit: leg.side === 'under' ? !made : made, height: (v || 0) / top };
    });
  }, [games, leg]);
  const hold = holdLegOf(lg, game, player, leg.stat, leg.prop, leg.side);
  return (
    <Holdable
      leg={hold}
      className={`td-card prop-card suggest-card parlay-leg hold-card ${open ? 'open' : 'folded'} ${result === 'dnp' ? 'dnp' : ''}`}
      onClick={toggle}
      title={`${open ? 'Tap to fold it up' : 'Tap for his chart and the reasons'}${hold ? ' · hold to add it to USER' : ''}`}
    >
      {result && <span className={`pick-result ${LEG_CORNER[result]}`} />}
      <div className="parlay-leg-strip">
        <span className="parlay-leg-n">{gameLabel ? `LEG ${n} · ${gameLabel}` : `LEG ${n}`}</span>
        {result && <span className={`parlay-leg-result ${result}`}>{LEG_WORD[result]}</span>}
        <span className="parlay-leg-chance">{Math.round(leg.p * 100)}% CHANCE</span>
      </div>
      <div className="suggest-head">
        <Headshot lg={lg} player={player} team={team} size="small" />
        <span className="suggest-who">
          <span className="player-name">{player.name}</span>
          <span className="player-pos">
            {player.position} ·{' '}
            <span className="td-team-abbr" style={teamTextStyle(team)}>
              {team?.abbreviation}
            </span>
          </span>
        </span>
        <span className="suggest-bet">
          <span className="suggest-side">{betText(leg)}</span>
          <span className="suggest-stat">{leg.stat.label}</span>
          <span className="suggest-price">{has(leg.price) ? fmtOdds(leg.price) : 'no price'}</span>
        </span>
      </div>
      {open && games.length > 0 && (
        <PropChart
          games={games}
          older={older}
          stat={leg.stat}
          line={leg.prop.line}
          atLeast={leg.prop.atLeast}
          lineLabel={lineNumber(leg.prop)}
          under={leg.side === 'under'}
          currentId={String(game.id)}
        />
      )}
      {open && <FactRows rows={why.rows} />}
      {!open && (
        <div className="parlay-leg-foot">
          <LegMiniBars marks={marks} title={`Last ${marks.length} games against this line`} />
        </div>
      )}
    </Holdable>
  );
};

// USER: the legs the person held for this game, graded like the model's
const LINE_WORD = { ml: 'MONEYLINE', spread: 'SPREAD', total: 'TOTAL' };
const heldStat = (lg, b) =>
  b.kind === 'td' || b.statKey === 'td' ? NFL_TD : (PLAYER_STATS[lg] || []).find((s) => s.key === b.statKey) || null;
export const heldResult = (lg, leg, game, boxData, boxLoaded) => {
  const b = leg.bet;
  if (!b) return null;
  if (b.kind === 'ml' || b.kind === 'spread' || b.kind === 'total') {
    return Number.isFinite(b.line) || b.kind === 'ml' ? lineLegResult(b, game) : null;
  }
  const stat = heldStat(lg, b);
  if (!stat) return null;
  return legResult(
    { player: { id: b.playerId }, stat, prop: { line: b.line, atLeast: b.atLeast }, side: b.side },
    game,
    boxData,
    boxLoaded,
  );
};
const heldSide = (b, leg) => {
  if (!b) return leg.label;
  if (b.kind === 'td') return '1+';
  if (b.kind === 'prop') {
    if (has(b.atLeast) && b.side === 'over') return `${b.atLeast}+`;
    return `${b.side.toUpperCase()} ${fmtLine(has(b.line) ? b.line : b.atLeast)}`;
  }
  return leg.label.replace(/^[A-Z]{2,4} /, '').toUpperCase();
};

const HeldLegCard = ({ lg, game, leg, n, result, onRemove }) => {
  const b = leg.bet || null;
  const isPlayer = b && (b.kind === 'prop' || b.kind === 'td');
  const lineTeam = b && (b.side === 'home' || b.side === 'away') ? game[b.side]?.team : null;
  const team = isPlayer ? game[b.teamSide]?.team : lineTeam;
  const matchup = `${game.away?.team?.abbreviation} @ ${game.home?.team?.abbreviation}`;
  let who = leg.label;
  if (isPlayer) who = b.name;
  else if (b) who = lineTeam ? lineTeam.displayName || lineTeam.abbreviation : matchup;
  return (
    <Holdable
      leg={leg}
      className={`td-card prop-card suggest-card parlay-leg held-leg hold-card folded ${result === 'dnp' ? 'dnp' : ''}`}
      title="Hold to take it out of your parlay"
    >
      {result && <span className={`pick-result ${LEG_CORNER[result]}`} />}
      <div className="parlay-leg-strip">
        <span className="parlay-leg-n">LEG {n}</span>
        {result && <span className={`parlay-leg-result ${result}`}>{LEG_WORD[result]}</span>}
        {has(leg.p) && <span className="parlay-leg-chance">{Math.round(leg.p * 100)}% CHANCE</span>}
      </div>
      <div className="suggest-head">
        {isPlayer ? (
          <Headshot lg={lg} player={{ id: b.playerId, name: b.name }} team={team} size="small" />
        ) : (
          team?.logo && <img className="game-line-logo" src={team.logo} alt="" />
        )}
        <span className="suggest-who">
          <span className="player-name" style={!isPlayer && team ? teamTextStyle(team) : undefined}>
            {who}
          </span>
          <span className="player-pos">
            {isPlayer ? (
              <>
                {b.position ? `${b.position} · ` : ''}
                <span className="td-team-abbr" style={teamTextStyle(team)}>
                  {team?.abbreviation}
                </span>
              </>
            ) : (
              LINE_WORD[b?.kind] || leg.detail
            )}
          </span>
        </span>
        <span className="suggest-bet">
          <span className="suggest-side">{heldSide(b, leg)}</span>
          <span className="suggest-stat">{isPlayer ? leg.detail : LINE_WORD[b?.kind] || leg.detail}</span>
          <span className="suggest-price">{has(leg.odds) ? fmtOdds(leg.odds) : 'no price'}</span>
        </span>
      </div>
      {/* (a tap on ✕ doesn't count as a hold) */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className="parlay-leg-actions small held-leg-actions" onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="parlay-leg-btn remove"
          onClick={onRemove}
          aria-label={`Take ${leg.label} out`}
          title="Take it out"
        >
          ✕
        </button>
      </div>
    </Holdable>
  );
};

const HELD_HINT =
  'Your own parlay for this game. Hold any line in the game to add it: a price on a PLAYERS card, a CHARTS card, a STARS or ALL PLAYERS leg, a TD, a LINES pick. Hold it again to take it out.';

const UserParlay = ({ lg, game, held, set, boxData, boxLoaded }) => {
  const { remove } = useParlay();
  // our chance for a leg the model weighed too (its likelier side)
  const chances = useMemo(() => new Map((set?.legs || []).map((l) => [l.key, l.p])), [set]);
  const legs = held.map((l) => {
    const b = l.bet;
    const p = b && (b.kind === 'prop' || b.kind === 'td') ? chances.get(legKey(b.playerId, b.statKey, b.side)) : null;
    return { ...l, key: l.id, price: l.odds ?? null, p: p ?? null };
  });
  if (!legs.length) return <div className="bet-message small">{HELD_HINT}</div>;
  const state = game.status?.state;
  const resultOf = (l) => heldResult(lg, l, game, boxData, boxLoaded);
  return (
    <Parlay
      legs={legs}
      result={resultOf}
      final={state === 'post'}
      live={state === 'in'}
      label="PARLAY"
      note="YOURS · HOLD A LEG HERE, OR WHERE YOU FOUND IT, TO TAKE IT OUT · ALSO IN THE PARLAY SLIP AT THE BOTTOM"
      renderLeg={(leg, { n }) => (
        <HeldLegCard
          key={leg.key}
          lg={lg}
          game={game}
          leg={leg}
          n={n}
          result={resultOf(leg)}
          onRemove={() => remove(leg.id)}
        />
      )}
    />
  );
};

// a stored set's slip as legs: both teams, the slip as it was made (what
// everyone was shown); one team, made again from that team's legs
export const slipLegsOf = (set, view, teamSide = 'all') => {
  if (!set) return [];
  const byKey = new Map(set.legs.map((l) => [l.key, l]));
  const keys =
    teamSide === 'all'
      ? set.slips?.[view] || []
      : buildSlip(set.legs.filter((l) => l.team === teamSide && (view === 'all' || isStar(l))));
  return keys.map((k) => byKey.get(k)).filter(Boolean);
};

// PARLAY's three buttons (Dec 22): STARS (the default: each team's three
// biggest names), ALL PLAYERS (everyone with a line), USER (the person's own)
const PARLAY_VIEWS = [
  { key: 'stars', label: 'STARS' },
  { key: 'all', label: 'ALL PLAYERS' },
  { key: 'user', label: 'USER' },
];
let lastParlayView = 'stars';

const ParlayPicks = ({ lg, game, boxData, boxLoaded, teamSide }) => {
  const state = game.status?.state;
  const [view, setViewState] = useState(() => lastParlayView);
  const setView = (v) => {
    lastParlayView = v;
    setViewState(v);
  };
  const result = useAsyncData(() => loadParlaySet(lg, game), [lg, game.id, state]);
  const { legs: allHeld } = useParlay();
  const held = useMemo(() => legsOfGame(allHeld, lg, game), [allHeld, lg, game]);
  const set = result.data;
  const legs = useMemo(() => (view === 'user' ? [] : slipLegsOf(set, view, teamSide)), [set, view, teamSide]);
  const resultOf = (leg) => legResult(leg, game, boxData, boxLoaded);

  let body;
  if (view === 'user') {
    body = <UserParlay lg={lg} game={game} held={held} set={set} boxData={boxData} boxLoaded={boxLoaded} />;
  } else if (result.loading && !set) body = <div className="bet-message breathing">Loading the parlay…</div>;
  else if (!set) {
    body = (
      <div className="bet-message small">
        {state === 'pre'
          ? "This game's parlays aren't made yet. They're made once for everyone, as soon as DraftKings has the game's player lines, then about daily, final 3 hours before the start."
          : 'No parlay was made for this game before it started.'}
      </div>
    );
  } else if (!legs.length) {
    body = (
      <div className="bet-message small">
        No leg was likely enough when this game's parlays were made
        {state === 'pre' ? ' (DraftKings may not have its player lines yet)' : ''}.
      </div>
    );
  } else {
    body = (
      <Parlay
        key={`${game.id}:${view}:${teamSide}`}
        legs={legs}
        result={resultOf}
        final={state === 'post'}
        live={state === 'in'}
        label={view === 'stars' ? 'STARS PARLAY' : 'PARLAY'}
        note={setNote(set, game)}
        madeBy={set}
        renderLeg={(leg, { n, open, toggle }) => (
          <ParlayLegCard
            key={leg.key}
            lg={lg}
            game={game}
            leg={leg}
            n={n}
            result={resultOf(leg)}
            boxStats={boxData?.[leg.player.id]}
            open={open}
            toggle={toggle}
          />
        )}
      />
    );
  }
  return (
    <div className="suggest-list parlay-list">
      <div className="parlay-kinds parlay-views" role="tablist">
        {PARLAY_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={`parlay-kind ${view === v.key ? 'on' : ''}`}
            onClick={() => setView(v.key)}
          >
            {v.label}
            {v.key === 'user' && held.length > 0 && <span className="parlay-view-count">{held.length}</span>}
          </button>
        ))}
      </div>
      {body}
    </div>
  );
};

// ---------- STREAKS, HOT and COLD ----------

const RUN_NONE = {
  streak: `No one is ${STREAK_FALLBACK_MIN} or more games in a row on one side of his line`,
  hot: `No one went over his line in ${HOT_MIN} or more of his last 10`,
  cold: `No one went over his line in only ${COLD_MAX} or fewer of his last 10`,
};

// SETTINGS > ALL GAMES > PARLAY (Dec 18; Dec 22: the 1.3 model): one 4-leg
// parlay across every game shown (the day; the NFL: the week; FILTER
// respected), one leg a game, from each game's stored legs (loadParlaySet),
// STARS or ALL PLAYERS, made the same way as a game's (the 4 likeliest that
// pay +300 or more, at least half overs). Read only; settled leg by leg as the games finish.
const ALL_GAMES_LOOK = 60;

export const AllGamesParlay = ({ lg, games }) => {
  const [view, setView] = useState('stars');
  const gamesKey = games.map((g) => `${g.id}:${g.status?.state}`).join(',');
  const sets = useAsyncData(
    () => Promise.all(games.map((g) => loadParlaySet(lg, g).catch(() => null))),
    [lg, gamesKey],
    { enabled: games.length > 0 },
  );
  const started = games.filter((g) => g.status?.state && g.status.state !== 'pre');
  const startedKey = started.map((g) => `${g.id}:${g.status?.state}`).join(',');
  const boxes = useAsyncData(
    () =>
      Promise.all(started.map((g) => getGameStats(lg, g).catch(() => null))).then((list) =>
        Object.fromEntries(started.map((g, i) => [g.id, list[i]])),
      ),
    [lg, startedKey],
    { enabled: started.length > 0 },
  );
  const byId = useMemo(() => new Map(games.map((g) => [g.id, g])), [games]);
  const tagged = useMemo(() => {
    const out = [];
    (sets.data || []).forEach((set, i) => {
      if (!set) return;
      const id = games[i].id;
      set.legs.forEach((l) =>
        out.push({ ...l, orig: l, gameId: id, key: `${id}#${l.key}`, playerId: `${id}#${l.playerId}`, team: `${id}#${l.team}` }),
      );
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sets.data]);
  const legs = useMemo(() => {
    const pool = view === 'stars' ? tagged.filter(isStar) : tagged;
    const byKey = new Map(pool.map((l) => [l.key, l]));
    return buildSlip(pool, { perGame: true, look: ALL_GAMES_LOOK }).map((k) => byKey.get(k));
  }, [tagged, view]);

  if (!games.length) return <div className="bet-message small">No games shown.</div>;
  const count = (sets.data || []).filter(Boolean).length;
  let body;
  if (sets.loading && !sets.data) body = <div className="bet-message breathing">Loading the games' picks…</div>;
  else if (!legs.length) body = <div className="bet-message small">None of the games shown has its picks made yet.</div>;
  else {
    const resultOf = (leg) => {
      const box = boxes.data?.[leg.gameId];
      return legResult(leg.orig, byId.get(leg.gameId), box, Boolean(box && Object.keys(box).length));
    };
    const states = games.map((g) => g.status?.state);
    body = (
      <Parlay
        legs={legs}
        result={resultOf}
        final={states.every((st) => st === 'post')}
        live={states.some((st) => st === 'in')}
        label={view === 'stars' ? 'STARS PARLAY' : 'PARLAY'}
        note={`ONE LEG A GAME, FROM ${count} GAMES' PICKS · SAME FOR EVERYONE`}
        renderLeg={(leg, { n, open, toggle }) => {
          const game = byId.get(leg.gameId);
          return (
            <ParlayLegCard
              key={leg.key}
              lg={lg}
              game={game}
              leg={leg.orig}
              n={n}
              gameLabel={`${game.away?.team?.abbreviation} @ ${game.home?.team?.abbreviation}`}
              result={resultOf(leg)}
              boxStats={boxes.data?.[leg.gameId]?.[leg.orig.player.id]}
              open={open}
              toggle={toggle}
            />
          );
        }}
      />
    );
  }
  return (
    <div className="suggest-list parlay-list all-games-parlay">
      <div className="parlay-kinds parlay-views two" role="tablist">
        {PARLAY_VIEWS.filter((v) => v.key !== 'user').map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={`parlay-kind ${view === v.key ? 'on' : ''}`}
            onClick={() => setView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>
      {body}
    </div>
  );
};

const RunList = ({ lg, game, players, lineFor, tdPrice, linesReady, boxData, onOpen, teamSide, kind }) => {
  const [progress, setProgress] = useState(null);
  const ids = players.map((p) => p.id).join(',');
  const result = useAsyncData(
    async () => {
      const result = await findRuns({
        lg,
        game,
        players,
        lineFor,
        tdPrice,
        kind,
        onProgress: (done, of) => setProgress({ done, of }),
      });
      await addEvidence({ lg, entries: result.found.map((f) => Object.assign(f, { game })) }).catch(() => null);
      return result;
    },
    [lg, game.id, ids, lineFor, tdPrice, kind],
    { enabled: linesReady && players.length > 0 },
  );
  if (!linesReady || (result.loading && !result.data)) {
    return (
      <div className="bet-message breathing">
        {progress && progress.of
          ? `Going through ${progress.of} players' games… ${progress.done} of ${progress.of}`
          : 'Looking through the player lines…'}
      </div>
    );
  }
  if (result.error && !result.data) return <div className="bet-message small">Couldn't look right now.</div>;
  const { found = [], lines = 0 } = result.data || {};
  if (!lines) {
    return (
      <div className="bet-message small">
        DraftKings has no player lines for {teamSide === 'all' ? 'this game' : 'this team'}
        {game.status?.state === 'post' ? '' : ' yet'}.
      </div>
    );
  }
  if (!found.length) return <div className="bet-message small">{RUN_NONE[kind]} in this game's lines.</div>;
  return (
    <div className="suggest-list">
      {found.map((f) => (
        <PatternCard
          key={`${f.player.id}-${f.stat.key}`}
          lg={lg}
          game={game}
          found={f}
          boxStats={boxData?.[f.player.id]}
          boxLoaded={Boolean(boxData && Object.keys(boxData).length)}
          onOpen={() => onOpen(f)}
        />
      ))}
    </div>
  );
};

// ---------- PLAYERS: one player's seasons and a stat's last 10 ----------

// a player's games this season and last, for the two season rows
const PlayerSeasons = ({ lg, game, player }) => {
  const history = useAsyncData(() => getPlayerHistory(lg, player.id, game.season), [lg, player.id, game.season]);
  const rows = useMemo(() => {
    if (!history.data) return null;
    const of = (season) => history.data.filter((g) => String(g.season) === String(season));
    const now = seasonStats(lg, player.position, of(game.season), game);
    const lastSeason = Number(game.season) - 1;
    const before = seasonStats(lg, player.position, of(lastSeason), {
      season: lastSeason,
      date: null,
      status: { state: 'pre' },
    });
    return { now, before, lastSeason };
  }, [history.data, lg, player.position, game]);
  if (history.loading && !history.data)
    return <div className="bet-message small breathing">Loading {player.shortName || player.name}'s seasons…</div>;
  if (!rows) return null;
  return (
    <div className="player-seasons">
      <div className="player-season-title">THIS SEASON</div>
      {rows.now ? <SeasonRow stats={rows.now} /> : <div className="bet-message small">No games this season.</div>}
      <div className="player-season-title">LAST SEASON</div>
      {rows.before ? (
        <SeasonRow stats={rows.before} />
      ) : (
        <div className="bet-message small">No games last season.</div>
      )}
    </div>
  );
};

// ---------- loaded ahead (useBackgroundPrefetch) ----------

// What PLAYER STATS opens on (SUGGESTED): both rosters, the game's lines,
// and the games (this season and last) and headshots of the players with the
// most lines, the ones SUGGESTED looks at first.
export const prefetchPlayerStats = async (lg, game, { logs = 12 } = {}) => {
  const final = game.status?.state === 'post';
  const [players, props] = await Promise.all([
    getGamePlayers(lg, game),
    getPlayerProps(lg, game.id, { final }).catch(() => null),
  ]);
  if (!props || !logs) return;
  const lines = (p) => Object.keys(props[p.id] || {}).length;
  const listed = players
    .filter((p) => lines(p) > 0)
    .sort((a, b) => lines(b) - lines(a))
    .slice(0, logs);
  preloadImages(listed.map((p) => headshotOf(lg, p)));
  // one at a time: it's background work
  for (const p of listed) {
    // eslint-disable-next-line no-await-in-loop
    await getPlayerHistory(lg, p.id, game.season).catch(() => null);
  }
};

// ---------- the panel ----------

// PLAYER STATS (Dec 14): the team buttons, then PLAYERS / STREAKS / PATTERNS
// and HOT / COLD (one open at a time).
//  - PLAYERS: pick a player: his season and last season, then a stat's last
//    10 games against this game's line
//  - STREAKS: 5+ games in a row on one side of the line, longest first
//  - PATTERNS: repeating over / under runs, longest first
//  - HOT / COLD: over in 7+ / 3 or fewer of his last 10
// The lists' cards open the player in PLAYERS on that stat.
// the PLAYER list: each team's players by position (in the order a team is
// usually read), then by last name
const POSITION_ORDER = {
  nfl: ['QB', 'RB', 'FB', 'WR', 'TE', 'K', 'P'],
  nba: ['PG', 'SG', 'G', 'SF', 'F', 'PF', 'C'],
  nhl: ['C', 'LW', 'RW', 'F', 'D', 'G'],
  mlb: ['SP', 'RP', 'P', 'C', '1B', '2B', '3B', 'SS', 'LF', 'CF', 'RF', 'OF', 'DH'],
};
const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
const lastNameOf = (name) => {
  const parts = String(name || '').trim().split(/\s+/);
  while (parts.length > 1 && SUFFIX.test(parts[parts.length - 1])) parts.pop();
  return parts.slice(1).join(' ') || parts[0] || '';
};
const byPosition = (lg) => {
  const order = POSITION_ORDER[lg] || [];
  const rank = (p) => {
    const i = order.indexOf(String(p.position || '').toUpperCase());
    return i < 0 ? order.length : i;
  };
  return (a, b) =>
    rank(a) - rank(b) ||
    lastNameOf(a.name).localeCompare(lastNameOf(b.name)) ||
    String(a.name).localeCompare(String(b.name));
};

// DATA's buttons (Dec 18): PLAYERS / CHARTS, then PARLAY as wide as both
// (the NFL: TDs / PARLAY). CHARTS opens one row of HOT / COLD / STREAKS /
// PATTERNS (each still its own mode; CHARTS reopens the last one picked).
const CHART_MODES = [
  { key: 'hot', label: 'HOT' },
  { key: 'cold', label: 'COLD' },
  { key: 'streak', label: 'STREAKS' },
  { key: 'patterns', label: 'PATTERNS' },
];
const isChart = (key) => CHART_MODES.some((m) => m.key === key);
let lastChart = 'hot';

const PlayerStatsPanel = ({ lg, game, extra = null, bookOdds = null }) => {
  const stats = PLAYER_STATS[lg] || NO_STATS;
  const final = game.status?.state === 'post';
  const [teamSide, setTeamSide] = useState('all');
  // the button held as the default (utils/defaultTab.js), else TDs on the
  // NFL (extra.all, Betting.js) and PLAYERS on the others
  const modeKeys = [...(extra?.all ? ['tds'] : []), 'players', 'parlay', 'hot', 'cold', 'streak', 'patterns'];
  const [mode, setMode] = useState(() => openingMode(modeKeys));
  const [savedMode, setDefaultMode] = useDefaultMode();
  const starredMode = openingMode(modeKeys, savedMode);
  const { holdProps } = useHoldToSet((key) => {
    setDefaultMode(key);
    setMode(key);
  });
  const [playerId, setPlayerId] = useState(null);
  const [statKey, setStatKey] = useState(null);

  const roster = useAsyncData(() => getGamePlayers(lg, game), [lg, game.id, game.away?.teamId, game.home?.teamId]);
  // this game's box score (once it starts), for the corners; every 30
  // seconds while it's live
  const state = game.status?.state;
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (state !== 'in') return undefined;
    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') setTick((t) => t + 1);
    }, 30000);
    return () => clearInterval(id);
  }, [state]);
  const box = useAsyncData(() => getGameStats(lg, game), [lg, game.id, state, tick], {
    enabled: state === 'in' || state === 'post',
    keepPrevious: true,
  });
  const props = useAsyncData(() => getPlayerProps(lg, game.id, { final }), [lg, game.id, final]);

  // a player's line in a stat, with DraftKings' prices: ESPN's, priced from
  // the SportsGameOdds slate (NFL) when it has the same line; the slate's own
  // when ESPN has none
  const lineFor = useCallback((p, s) => withBookPrice(propFor(props.data, p.id, s), bookOdds, p, s), [props.data, bookOdds]);

  const players = useMemo(
    () => (roster.data || []).filter((p) => teamSide === 'all' || p.teamSide === teamSide),
    [roster.data, teamSide],
  );

  // PLAYER: the ones with the most lines first (the best known), then the rest
  const tdPriceFor = extra?.price;
  const lineCount = useCallback(
    (p) =>
      stats.filter((st) => statFits(st, p.position) && lineFor(p, st)).length +
      (tdPriceFor && tdPriceFor(p) != null ? 1 : 0),
    [stats, lineFor, tdPriceFor],
  );
  // just the main players: once DraftKings has lines for a team, only the
  // players it has lines for (no backup QBs or deep bench); everyone before
  const ordered = useMemo(() => {
    const lined = new Set(players.filter((p) => lineCount(p) > 0).map((p) => p.teamSide));
    return players
      .filter((p) => !lined.has(p.teamSide) || lineCount(p) > 0)
      .sort((a, b) => lineCount(b) - lineCount(a) || a.name.localeCompare(b.name));
  }, [players, lineCount]);
  const player = ordered.find((p) => p.id === playerId) || null;
  // the best-known player is picked until one is chosen (and when the chosen
  // one leaves the list: the other team picked)
  useEffect(() => {
    if (!player && ordered.length) setPlayerId(ordered[0].id);
  }, [player, ordered]);

  // STAT: every stat his position has (with the NFL's ANYTIME TD), the ones
  // he has a line in first
  const statOptions = useMemo(() => {
    if (!player) return [];
    const list = stats
      .filter((s) => statFits(s, player.position))
      .map((s) => ({ ...s, hasLine: Boolean(lineFor(player, s)) }));
    const withLine = list.filter((s) => s.hasLine);
    const rest = list.filter((s) => !s.hasLine);
    const td = extra && extra.fits(player.position) ? [{ key: extra.key, label: extra.label, extra: true }] : [];
    return [...withLine, ...td, ...rest];
  }, [player, stats, lineFor, extra]);
  const stat = statOptions.find((s) => s.key === statKey) || statOptions[0] || null;

  // the NFL's anytime TD prices, for the lists (extra is a new object every
  // render: read through a ref, so the lists aren't worked out again)
  const extraRef = useRef(extra);
  extraRef.current = extra;
  const hasTd = Boolean(extra?.price);
  const tdPriceOf = useCallback((p) => extraRef.current?.price?.(p) ?? null, []);
  const tdPrice = hasTd ? tdPriceOf : null;

  const openPlayer = (f) => {
    setMode('players');
    setPlayerId(f.player.id);
    setStatKey(f.stat.key);
  };
  const linesReady = Boolean(props.data) && Boolean(roster.data);

  // a title row per position ("QB", or "PIT · QB" with both teams listed),
  // that position's players under it
  const teamGroup = (side) => {
    const abbr = game[side]?.team?.abbreviation || side;
    const groups = [];
    ordered
      .filter((p) => p.teamSide === side)
      .sort(byPosition(lg))
      .forEach((p) => {
        const pos = String(p.position || '').toUpperCase() || 'OTHER';
        if (!groups.length || groups[groups.length - 1].pos !== pos) groups.push({ pos, players: [] });
        groups[groups.length - 1].players.push(p);
      });
    return groups.map((g) => (
      <optgroup key={`${side}-${g.pos}`} label={teamSide === 'all' ? `${abbr} · ${g.pos}` : g.pos}>
        {g.players.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </optgroup>
    ));
  };
  const playerTeam = player ? game[player.teamSide]?.team : null;
  const selectStyle = playerTeam
    ? {
        '--player-accent': getTeamBorderColor(playerTeam),
        '--player-fill': getTeamBackgroundStyle(getTeamColor(playerTeam) || 'rgba(120, 120, 120, 1)').background,
      }
    : undefined;

  const boxLoaded = Boolean(box.data && Object.keys(box.data).length);
  let body;
  if (mode === 'tds' && extra?.all) body = extra.all(teamSide, { boxData: box.data, boxLoaded });
  else if (mode === 'parlay') {
    body = (
      <ParlayPicks lg={lg} game={game} boxData={box.data} boxLoaded={boxLoaded} teamSide={teamSide} />
    );
  } else if (mode === 'patterns') {
    body = (
      <PatternList
        lg={lg}
        game={game}
        players={players}
        lineFor={lineFor}
        tdPrice={tdPrice}
        linesReady={linesReady}
        boxData={box.data}
        teamSide={teamSide}
        onOpen={openPlayer}
      />
    );
  } else if (mode !== 'players') {
    body = (
      <RunList
        key={mode}
        kind={mode}
        lg={lg}
        game={game}
        players={players}
        lineFor={lineFor}
        tdPrice={tdPrice}
        linesReady={linesReady}
        boxData={box.data}
        teamSide={teamSide}
        onOpen={openPlayer}
      />
    );
  } else if (roster.loading && !roster.data) body = <div className="bet-message breathing">Loading players…</div>;
  else if (!player) body = <div className="bet-message small">No players listed for this game yet.</div>;
  else {
    let card = null;
    if (stat?.extra) card = extra.player(player);
    else if (stat) {
      card = (
        <PlayerCard
          key={`${player.id}-${stat.key}`}
          lg={lg}
          game={game}
          player={player}
          stat={stat}
          prop={lineFor(player, stat)}
          boxStats={box.data?.[player.id]}
          noSeason
        />
      );
    }
    body = (
      <>
        <div className="prop-pickers">
          <div className="prop-select-wrap" style={selectStyle}>
            <select
              className="prop-select"
              value={player.id}
              onChange={(e) => setPlayerId(e.target.value)}
              aria-label="Player"
            >
              {teamSide === 'all' ? ['away', 'home'].map(teamGroup) : teamGroup(teamSide)}
            </select>
            <span className="prop-select-caret" aria-hidden="true" />
          </div>
        </div>
        <PlayerSeasons key={player.id} lg={lg} game={game} player={player} />
        {statOptions.length > 0 && (
          <div className="prop-pickers">
            <div className="prop-select-wrap">
              <select
                className="prop-select"
                value={stat?.key || ''}
                onChange={(e) => setStatKey(e.target.value)}
                aria-label="Stat"
              >
                {statOptions.map((s) => (
                  <option key={s.key} value={s.key}>
                    {s.label}
                  </option>
                ))}
              </select>
              <span className="prop-select-caret" aria-hidden="true" />
            </div>
          </div>
        )}
        {card}
      </>
    );
  }

  // the NFL adds TDs (every anytime TD price, best first, each with his
  // season's touchdowns: extra.all, Betting.js) at the left of the top row
  if (isChart(mode)) lastChart = mode;
  const chartKey = isChart(mode) ? mode : lastChart;
  // CHARTS stands for whichever chart is open (or was last): picking it
  // reopens that one, holding it makes that one the default
  const top = [
    { key: 'players', label: 'PLAYERS' },
    { key: 'charts', label: 'CHARTS', mode: chartKey, active: isChart(mode), starred: isChart(starredMode) },
  ];
  const bottom = extra?.all
    ? [
        { key: 'tds', label: 'TDs' },
        { key: 'parlay', label: 'PARLAY' },
      ]
    : [{ key: 'parlay', label: 'PARLAY' }];
  const modeButtons = (list, className) => (
    <div className={`bet-filter player-stats-modes ${className}`} role="tablist">
      {list.map((m) => {
        const key = m.mode || m.key;
        const active = m.active ?? mode === m.key;
        const starred = m.starred ?? starredMode === m.key;
        return (
          <button
            key={m.key}
            type="button"
            role="tab"
            aria-selected={active}
            className={`bet-filter-btn mode-${m.key} ${active ? 'active' : ''}`}
            onClick={() => setMode(key)}
            {...holdProps(key)}
            title={starred ? 'Opens on this (hold another to change)' : 'Hold to open on this'}
          >
            <DefaultStar label={m.label} on={starred} />
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="player-stats-panel">
      {/* the team buttons in a box of their own, apart from the buttons below */}
      <div className="td-team-toggle player-stats-teams">
        <TeamToggle game={game} teamSide={teamSide} onChange={setTeamSide} middle={BOTH_TEAMS} filled />
      </div>
      <div className="player-stats-mode-box">
        {modeButtons(top, 'two')}
        {modeButtons(bottom, bottom.length === 2 ? 'two' : 'one')}
      </div>
      {isChart(mode) && (
        <div className="player-stats-mode-box player-stats-charts">{modeButtons(CHART_MODES, 'four')}</div>
      )}
      {body}
    </div>
  );
};

export default PlayerStatsPanel;
