import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useAsyncData from '../hooks/useAsyncData';
import TeamToggle from './TeamToggle';
import { fmtOdds } from '../api/betting';
import { getTeamBorderColor, getTeamBackgroundStyle, getTeamColor, getTeamTextColor } from '../utils/teamColors';
import {
  PLAYER_STATS,
  gamesForChart,
  oppLabelOf,
  withFinalGame,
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
import { playerMarketsFor } from '../api/sportsbookOdds';
import {
  SUGGESTED,
  PATTERNS,
  MAX_PICKS,
  findPatterns,
  patternWords,
  reasonsFor,
  suggestBets,
} from '../api/suggestions';
import { getGamePlayers } from '../api/gamePlayers';
import { addEvidence } from '../api/patternEvidence';
import preloadImages from '../utils/preloadImages';
import CountUp from '../motion/CountUp';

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
export const PropChart = ({
  games,
  stat,
  line,
  atLeast = null,
  currentId,
  lineLabel,
  hideZero = false,
  under = false,
}) => {
  const values = games.map((g) => stat.value(g.stats || {}));
  const drawAt = has(atLeast) ? atLeast : line;
  const top = Math.max(1, drawAt ?? 0, ...values) * 1.18;
  const pct = (v) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`;
  return (
    // more than 10 games (a long PATTERNS run): smaller numbers and labels
    <div className={`prop-chart ${games.length > LAST ? 'dense' : ''}`}>
      <div className="prop-chart-bars">
        {line !== null && line !== undefined && (
          <div className="prop-chart-line" style={{ bottom: pct(drawAt) }}>
            <span>{lineLabel || fmtLine(line)}</span>
          </div>
        )}
        {games.map((g, i) => {
          const v = values[i];
          const over = line === null || line === undefined ? true : under ? v < line : v > line;
          return (
            <div
              key={g.id}
              className={`prop-chart-col ${g.id === currentId ? 'current' : ''}`}
              style={{ '--i': i }} // motion "BARS GROW": one after another
            >
              <span className="prop-chart-value">{hideZero && !v ? '' : fmtLine(v)}</span>
              <div className={`prop-chart-bar ${over ? 'hit' : ''}`} style={{ height: pct(v) }} />
            </div>
          );
        })}
      </div>
      <div className="prop-chart-labels">
        {games.map((g) => (
          <div key={g.id} className={`prop-chart-label ${g.id === currentId ? 'current' : ''}`}>
            <span className="td-history-date">
              {g.id === currentId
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
    </div>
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

const PlayerCard = ({ lg, game, player, stat, prop, boxStats }) => {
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
  const values = games.map((g) => stat.value(g.stats || {}));
  const count = overCount(games, stat, prop?.line);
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
          <span className="td-card-odds">{prop ? priceText(prop) || 'DK LINE' : 'no line'}</span>
        </div>
      </div>
      <SeasonRow stats={season} />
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
              <span className="td-stat-label">L{games.length} AVG</span>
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

// ---------- ALL PLAYERS: a row per player with a line ----------

const PropRow = ({ lg, game, player, stat, prop, onOpen, boxStats }) => {
  const team = game[player.teamSide]?.team;
  const log = useAsyncData(() => getPlayerGames(lg, player.id, game.season), [lg, player.id, game.season]);
  const count = useMemo(
    () =>
      log.data
        ? overCount(
            withFinalGame(
              gamesForChart(log.data, game, LAST),
              game,
              LAST,
              stat.noBox ? null : boxStats,
              oppLabelOf(game, player.teamSide),
            ),
            stat,
            prop.line,
          )
        : null,
    [log.data, game, stat, prop.line, boxStats, player.teamSide],
  );
  return (
    <button type="button" className="td-row prop-row" onClick={onOpen}>
      <Headshot lg={lg} player={player} team={team} size="small" />
      <span className="td-row-team" style={teamTextStyle(team)}>
        {team?.logo && <img src={team.logo} alt="" draggable={false} />}
        {team?.abbreviation}
      </span>
      <span className="td-row-name">
        {player.name}
        <span className="player-pos"> {player.position}</span>
      </span>
      {/* how many of his last 10 went over, then the line and its prices */}
      <span
        className={`prop-row-hits ${count && count.over * 2 > count.of ? 'hot' : ''}`}
        title={count && count.of ? `Over in ${count.over} of his last ${count.of}` : undefined}
      >
        {count && count.of ? `${count.over}/${count.of}` : '–'}
      </span>
      <span className="prop-row-line">{lineNumber(prop)}</span>
      <span className="prop-row-prices">
        {prices(prop).map((text) => (
          <span key={text}>{text}</span>
        ))}
      </span>
      <MadeIt stats={statsInGame(log.data, game, boxStats, stat)} stat={stat} prop={prop} />
    </button>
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

const SuggestedPicks = ({ lg, game, players, lineFor, tdPrice, linesReady, boxData, onOpen, teamSide }) => {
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
export const EvidenceNotes = ({ evidence }) =>
  evidence ? (
    <>
      {evidence.notes.map((n) => (
        <li key={n.text} className={`evidence ${n.kind}`}>
          <span className="evidence-tag">{EVIDENCE_TAG[n.kind]}</span> {n.text}
        </li>
      ))}
      {evidence.verdict && <li className={`evidence-verdict ${evidence.verdict.kind}`}>{evidence.verdict.text}</li>}
    </>
  ) : null;

// gameLabel: the game it's in, over the card (MODEL > PATTERNS lists every
// game's); onOpen: tapping the head opens his chart (none: the head is plain)
export const PatternCard = ({ lg, game, found, boxStats = null, onOpen = null, gameLabel = null }) => {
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
  // whether the due side came in (a finished game's lines may have no price left)
  // the card is always the over (the pattern says which side is due): its
  // line and price up top, and whether the over came in
  const over = { ...found, side: 'over', price: found.prop.over };
  const won = outcome(over, boxStats, game.status?.state === 'post');
  const HeadTag = onOpen ? 'button' : 'div';
  return (
    <div className="td-card prop-card suggest-card pattern-card">
      {won !== null && <span className={`pick-result ${won ? 'right' : 'wrong'}`} />}
      {gameLabel && <div className="pattern-game">{gameLabel}</div>}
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
          stat={found.stat}
          line={found.prop.line}
          atLeast={found.prop.atLeast}
          lineLabel={lineNumber(found.prop)}
          hideZero={found.stat.key === 'td'}
          currentId={String(game.id)}
        />
      )}
      <ul className="suggest-reasons">
        {patternWords(found).map((r, i) => (
          <li key={r} className={i === 0 ? 'pattern' : ''}>
            {r}
          </li>
        ))}
        <EvidenceNotes evidence={found.evidence} />
      </ul>
    </div>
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
      <div className="suggest-intro">
        {found.length === MAX_PICKS ? 'The 10 longest' : `${found.length}`} repeating over / under{' '}
        {found.length === 1 ? 'run' : 'runs'} against this game's DraftKings lines, longest first: the same order of
        overs and unders coming round at least twice. Each shows what's due if it keeps going. A pattern isn't a
        prediction: in testing, picks that followed one did no better than the rest.
      </div>
      {found.map((f) => (
        <PatternCard
          key={`${f.player.id}-${f.stat.key}`}
          lg={lg}
          game={game}
          found={f}
          boxStats={boxData?.[f.player.id]}
          onOpen={() => onOpen(f)}
        />
      ))}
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

const PlayerStatsPanel = ({ lg, game, extra = null, bookOdds = null }) => {
  const stats = PLAYER_STATS[lg] || NO_STATS;
  const final = game.status?.state === 'post';
  const [teamSide, setTeamSide] = useState('all');
  const [playerId, setPlayerId] = useState(null); // null: ALL PLAYERS
  // SUGGESTED first: the best bets on the game's lines
  const [statKey, setStatKey] = useState(SUGGESTED.key);

  const roster = useAsyncData(() => getGamePlayers(lg, game), [lg, game.id, game.away?.teamId, game.home?.teamId]);
  // this game's box score (once it starts), for the green corners; every 30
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
  const lineFor = useCallback(
    (p, s) => {
      const espn = propFor(props.data, p.id, s);
      const book = s?.sgo ? playerMarketsFor(bookOdds, p.name)?.props?.[s.sgo] : null;
      if (!book) return espn;
      if (!espn) return book;
      if (has(espn.over)) return espn;
      return book.line === espn.line ? { ...espn, over: book.over, under: book.under } : espn;
    },
    [props.data, bookOdds],
  );

  const players = useMemo(
    () => (roster.data || []).filter((p) => teamSide === 'all' || p.teamSide === teamSide),
    [roster.data, teamSide],
  );

  // STAT comes first: every stat any of the team's (or both teams') players has
  const options = useMemo(() => {
    const list = stats.filter((s) => players.some((p) => statFits(s, p.position)));
    return [
      { ...SUGGESTED, suggested: true },
      { ...PATTERNS, patterns: true },
      ...(extra ? [{ key: extra.key, label: extra.label, extra: true }] : []),
      ...list,
    ];
  }, [stats, extra, players]);
  const stat = options.find((s) => s.key === statKey) || options[0] || null;

  // then PLAYER: only the players DraftKings has that stat for (a line, or
  // for ANYTIME TD a price), biggest line (or best price) first. A stat no one
  // has a line in lists everyone it applies to, so their games still show.
  const ordered = useMemo(() => {
    if (!stat || stat.suggested || stat.patterns) return [];
    const fitting = players.filter((p) => (stat.extra ? extra.fits(p.position) : statFits(stat, p.position)));
    const rank = stat.extra ? (p) => extra.price?.(p) ?? null : (p) => lineFor(p, stat)?.line ?? null;
    const offered = fitting.filter((p) => rank(p) !== null);
    if (!offered.length) return [...fitting].sort((a, b) => a.name.localeCompare(b.name));
    const dir = stat.extra ? 1 : -1; // prices: favourites first; lines: biggest first
    return offered.sort((a, b) => dir * (rank(a) - rank(b)) || a.name.localeCompare(b.name));
  }, [players, stat, extra, lineFor]);
  const player = ordered.find((p) => p.id === playerId) || null;

  // a picked player who isn't on the list (another team, or no line in the
  // new stat) goes back to ALL PLAYERS
  useEffect(() => {
    if (playerId && roster.data && !player) setPlayerId(null);
  }, [playerId, player, roster.data]);

  const listed = useMemo(
    () =>
      stat && !stat.extra ? ordered.map((p) => ({ player: p, prop: lineFor(p, stat) })).filter((x) => x.prop) : [],
    [ordered, stat, lineFor],
  );

  const pickTeam = teamSide === 'all' ? null : game[teamSide]?.team;
  const playerTeam = player ? game[player.teamSide]?.team : pickTeam;
  const selectStyle = playerTeam
    ? {
        '--player-accent': getTeamBorderColor(playerTeam),
        '--player-fill': getTeamBackgroundStyle(getTeamColor(playerTeam) || 'rgba(120, 120, 120, 1)').background,
      }
    : undefined;

  const teamGroup = (side) => (
    <optgroup key={side} label={game[side]?.team?.displayName || game[side]?.team?.abbreviation || side}>
      {ordered
        .filter((p) => p.teamSide === side)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
            {p.position ? ` · ${p.position}` : ''}
          </option>
        ))}
    </optgroup>
  );

  // the NFL's anytime TD prices, for SUGGESTED (extra is a new object every
  // render: read through a ref, so the suggestions aren't worked out again)
  const extraRef = useRef(extra);
  extraRef.current = extra;
  const hasTd = Boolean(extra?.price);
  const tdPriceOf = useCallback((p) => extraRef.current?.price?.(p) ?? null, []);
  const tdPrice = hasTd ? tdPriceOf : null;

  let body;
  if (!stat) body = null;
  else if (stat.suggested) {
    body = (
      <SuggestedPicks
        lg={lg}
        game={game}
        players={players}
        lineFor={lineFor}
        tdPrice={tdPrice}
        linesReady={Boolean(props.data) && Boolean(roster.data)}
        boxData={box.data}
        teamSide={teamSide}
        onOpen={(pick) => {
          setStatKey(pick.stat.key);
          setPlayerId(pick.player.id);
        }}
      />
    );
  } else if (stat.patterns) {
    body = (
      <PatternList
        lg={lg}
        game={game}
        players={players}
        lineFor={lineFor}
        tdPrice={tdPrice}
        linesReady={Boolean(props.data) && Boolean(roster.data)}
        boxData={box.data}
        teamSide={teamSide}
        onOpen={(f) => {
          setStatKey(f.stat.key);
          setPlayerId(f.player.id);
        }}
      />
    );
  } else if (stat.extra) body = player ? extra.player(player) : extra.all(teamSide);
  else if (roster.loading && !roster.data) body = <div className="bet-message breathing">Loading players…</div>;
  else if (player) {
    body = (
      <PlayerCard
        key={`${player.id}-${stat.key}`}
        lg={lg}
        game={game}
        player={player}
        stat={stat}
        prop={lineFor(player, stat)}
        boxStats={box.data?.[player.id]}
      />
    );
  } else if (props.loading && !props.data)
    body = <div className="bet-message breathing">Loading DraftKings lines…</div>;
  else if (!listed.length) {
    body = (
      <div className="bet-message small">
        DraftKings has no {stat.label.toLowerCase()} lines for this game
        {final ? '' : ' yet'}. Pick a player for his last {LAST} games.
      </div>
    );
  } else {
    body = (
      <div className="td-list">
        {listed.map(({ player: p, prop }) => (
          <PropRow
            key={p.id}
            lg={lg}
            game={game}
            player={p}
            stat={stat}
            prop={prop}
            boxStats={box.data?.[p.id]}
            onOpen={() => setPlayerId(p.id)}
          />
        ))}
      </div>
    );
  }

  return (
    <div className="player-stats-panel">
      <div className="td-team-toggle">
        <TeamToggle game={game} teamSide={teamSide} onChange={setTeamSide} middle={BOTH_TEAMS} filled />
      </div>
      <div className="prop-pickers">
        <div className="prop-select-wrap">
          <select
            className="prop-select"
            value={stat?.key || ''}
            onChange={(e) => setStatKey(e.target.value)}
            aria-label="Stat"
          >
            {/* just the stats' names: their lines and prices are on the card */}
            {options.map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
          </select>
          <span className="prop-select-caret" aria-hidden="true" />
        </div>
        <div className="prop-select-wrap" style={selectStyle}>
          <select
            className="prop-select"
            value={player?.id || ''}
            onChange={(e) => setPlayerId(e.target.value || null)}
            aria-label="Player"
            disabled={Boolean(stat?.suggested || stat?.patterns)}
          >
            <option value="">ALL PLAYERS</option>
            {teamSide === 'all' ? ['away', 'home'].map(teamGroup) : teamGroup(teamSide)}
          </select>
          <span className="prop-select-caret" aria-hidden="true" />
        </div>
      </div>
      {body}
    </div>
  );
};

export default PlayerStatsPanel;
