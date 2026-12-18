import React, { useEffect, useMemo, useRef, useState } from 'react';
import LinesModeToggle from '../../../shared/components/LinesModeToggle';
import useAsyncData from '../../../shared/hooks/useAsyncData';
import useInView from '../../hooks/useInView';
import { getTeamColor, getTeamBorderColor, getTeamTextColor, washOut } from '../../../shared/utils/teamColors';
import {
  getEventLiveLines,
  getEventOdds,
  getEventPredictor,
  getTeamPlayers,
  TD_SHOWN,
  getRecentGames,
  getGameSkillPlayers,
} from '../../../shared/api/bettingService';
import { BOOK, getBookOdds, playerMarketsFor } from '../../../shared/api/sportsbookOdds';
import { fmtLine, fmtOdds } from '../../../shared/api/betting';
import { picksForGame } from '../../../shared/api/modelGrading';
import PicksStamp from '../../../shared/components/PicksStamp';
import {
  gradeLinePicks,
  buildPlayerPicks,
  pickPlayer,
  impliedTeamPoints,
  newToTeam,
  newTeamGame,
} from '../../../shared/api/picks';
import { headshotUrl } from '../../../shared/api/endpoints';
import { Holdable } from '../../../shared/components/ParlayContext';
import BoxScore from './BoxScore';
import useGameSummary from '../../hooks/useGameSummary';
import TeamStatsCompare from '../../../shared/components/TeamStatsCompare';
import PlayerStatsPanel, { PropChart, SeasonRow, didNotPlay } from '../../../shared/components/PlayerStatsPanel';
import Parlay, { FactRows } from '../../../shared/components/Parlay';
import { LONGSHOTS, LONGSHOT_MIN, TD_PARLAY_MIN, groupOf, longshotsOf, tdAngles, tdReasons, tdScore } from '../../../shared/api/parlay';
import NoBoxScoreYet from '../../../shared/components/NoBoxScoreYet';
import { CHART_MOST } from '../../../shared/api/playerProps';
import GAME_TABS from '../../../shared/components/gameTabs';
import GameTabsBar from '../../../shared/components/GameTabsBar';
import { openingTab } from '../../../shared/utils/defaultTab';
import CountUp from '../../../shared/motion/CountUp';
import { touchdownScorers } from '../../../shared/api/espnParsers';
import { hasStarted, frozenOdds, saveOddsSnapshot } from '../../../shared/api/oddsSnapshots';

// Betting tab (bet mode only).
//   BOX SCORE    – scoring plays and each team's player stats (a note before kickoff)
//   GAME LINES   – main lines, win probability, one-line winner / spread / total picks
//   TEAM STATS   – both teams' season stats side by side
//   PLAYER STATS – DraftKings player props with each player's last 10 games
//                  (PlayerStatsPanel); its ANYTIME TD is the touchdown chances
//                  and anytime TD odds for each team's QB, top RBs and WR/TEs
// Hold a line, pick or player to add it to the parlay slip.

const settle = async (promise) => {
  try {
    return await promise;
  } catch (error) {
    console.warn('Betting data unavailable:', error);
    return null;
  }
};

const teamAccent = (team) => washOut(getTeamColor(team) || 'rgba(120,120,120,0.6)', 0.15).replace(/[\d.]+\)$/, '1)');
const fmtPct = (n) => `${Math.round(n)}%`;

// ---------- parlay legs ----------

const matchupOf = (game) => `${game.away?.team?.abbreviation} @ ${game.home?.team?.abbreviation}`;

// Game-line legs, with the book's bet-slip link for each side.
const gameLegs = (game, odds) => {
  const links = odds?.links || {};
  const base = { gameId: game.id, matchup: matchupOf(game) };
  const abbr = (side) => game[side]?.team?.abbreviation;
  return {
    ml: (side) => ({
      ...base,
      id: `${game.id}:ml:${side}`,
      market: `${game.id}:ml`,
      label: `${abbr(side)} ML`,
      detail: 'Moneyline',
      odds: odds?.[side]?.moneyLine ?? null,
      link: links[`${side}Ml`] || null,
    }),
    spread: (side) => ({
      ...base,
      id: `${game.id}:spread:${side}`,
      market: `${game.id}:spread`,
      label: `${abbr(side)} ${fmtLine(odds?.[side]?.spreadLine)}`,
      detail: 'Spread',
      odds: odds?.[side]?.spreadOdds ?? null,
      link: links[`${side}Spread`] || null,
    }),
    total: (ou) => ({
      ...base,
      id: `${game.id}:total:${ou}`,
      market: `${game.id}:total`,
      label: `${ou === 'over' ? 'Over' : 'Under'} ${odds?.total?.line}`,
      detail: 'Total points',
      odds: (ou === 'over' ? odds?.total?.overOdds : odds?.total?.underOdds) ?? null,
      link: links[ou] || null,
    }),
  };
};

const tdLeg = (game, player, td) => ({
  id: `${game.id}:td:${player.id}`,
  market: `${game.id}:td:${player.id}`,
  gameId: game.id,
  matchup: matchupOf(game),
  label: `${player.name} anytime TD`,
  detail: 'Touchdown scorer',
  odds: td.price,
  link: td.link,
});

// ---------- LINES tab ----------

const LinesTable = ({ game, odds }) => {
  const legs = gameLegs(game, odds);
  const rows = [
    { side: 'away', competitor: game.away, o: odds.away, totalLabel: 'O', totalOdds: odds.total.overOdds },
    { side: 'home', competitor: game.home, o: odds.home, totalLabel: 'U', totalOdds: odds.total.underOdds },
  ];

  return (
    <div className="bet-lines">
      <div className="bet-lines-row bet-lines-head">
        <div />
        <div>SPREAD</div>
        <div>MONEYLINE</div>
        <div>TOTAL</div>
      </div>
      {rows.map(({ side, competitor, o, totalLabel, totalOdds }) => (
        <div key={side} className="bet-lines-row">
          <div className="bet-team" style={{ borderLeftColor: teamAccent(competitor?.team) }}>
            {competitor?.team?.logo && (
              <img src={competitor.team.logo} alt="" className="bet-team-logo" draggable={false} />
            )}
            <span className="bet-team-abbr">{competitor?.team?.abbreviation}</span>
          </div>
          <Holdable className="bet-cell" leg={o.spreadLine !== null ? legs.spread(side) : null}>
            <div className="bet-main">{fmtLine(o.spreadLine)}</div>
            <div className="bet-sub">{fmtOdds(o.spreadOdds)}</div>
          </Holdable>
          <Holdable className="bet-cell bet-cell-ml" leg={o.moneyLine !== null ? legs.ml(side) : null}>
            <div className="bet-main">{fmtOdds(o.moneyLine)}</div>
          </Holdable>
          <Holdable
            className="bet-cell"
            leg={odds.total.line !== null ? legs.total(side === 'away' ? 'over' : 'under') : null}
          >
            <div className="bet-main">
              {totalLabel} {odds.total.line ?? '—'}
            </div>
            <div className="bet-sub">{fmtOdds(totalOdds)}</div>
          </Holdable>
        </div>
      ))}
    </div>
  );
};

const WinProbability = ({ game, predictor }) => {
  if (!predictor) return null;
  const away = Math.round(predictor.away * 10) / 10;
  const home = Math.round(predictor.home * 10) / 10;
  return (
    <div className="bet-winprob">
      <div className="bet-winprob-labels">
        <span>
          {game.away?.team?.abbreviation} {away}%
        </span>
        <span className="bet-winprob-title">WIN PROBABILITY</span>
        <span>
          {home}% {game.home?.team?.abbreviation}
        </span>
      </div>
      <div className="bet-winprob-bar">
        <div style={{ width: `${away}%`, background: teamAccent(game.away?.team) }} />
        <div style={{ width: `${home}%`, background: teamAccent(game.home?.team) }} />
      </div>
    </div>
  );
};

const linePickLeg = (key, pick, game, odds) => {
  if (!pick) return null;
  const legs = gameLegs(game, odds);
  if (key === 'winner') return legs.ml(pick.side);
  if (key === 'spread') return legs.spread(pick.side);
  return legs.total(pick.side);
};

// Winner / spread lines lead with the picked team's logo and its name in the
// team-cell colour; the total line just shows OVER / UNDER.
const PickHeadline = ({ pick, game }) => {
  const team = pick.key !== 'total' ? game[pick.side]?.team : null;
  const nickname = team ? (team.name || team.abbreviation || '').toUpperCase() : null;
  if (!team || !nickname || !pick.headline.startsWith(nickname)) {
    return <span className="pick-headline">{pick.headline}</span>;
  }
  return (
    <span className="pick-headline">
      {team.logo && <img src={team.logo} alt="" className="pick-team-logo" draggable={false} />}
      <span style={{ color: teamAccent(team) }}>{nickname}</span>
      {pick.headline.slice(nickname.length)}
    </span>
  );
};

// Winner / spread odds sit in a pill of the picked team's cell colour; the
// over/under pill keeps the gold styling.
const teamPillStyle = (team) => {
  const color = getTeamColor(team);
  if (!color) return undefined;
  const fill = washOut(color, 0.1).replace(/[\d.]+\)$/, '0.85)');
  return { background: fill, color: '#ffffff' };
};

const GRADE_TITLE = { W: 'The pick was right', L: 'The pick was wrong' };

const PickLine = ({ pick, leg, game, grade }) => {
  if (!pick) return null;
  // BET: one of the rules that made money fired. LEAN: just the likelier side.
  const isBet = pick.bet !== false;
  return (
    <Holdable className={`pick-line ${pick.strong ? 'strong' : ''} ${isBet ? 'is-bet' : 'lean'}`} leg={leg}>
      <span className="pick-title-row">
        <span className={`pick-kind ${isBet ? 'bet' : 'lean'}${pick.upset ? ' upset' : ''}`}>
          {isBet ? 'BET' : pick.upset ? 'UPSET' : 'LEAN'}
        </span>
        <PickHeadline pick={pick} game={game} />
      </span>
      <span className="pick-because">{pick.summary}</span>
      {pick.odds && (
        <span className="pick-odds" style={pick.key !== 'total' ? teamPillStyle(game[pick.side]?.team) : undefined}>
          {pick.odds}
        </span>
      )}
      {/* finished games: green corner when the pick was right, red when wrong */}
      {(grade === 'W' || grade === 'L') && (
        <span className={`pick-result ${grade === 'W' ? 'right' : 'wrong'}`} title={GRADE_TITLE[grade]} />
      )}
    </Holdable>
  );
};

const LIVE_LINES_MS = 20000;

// live games: PREGAME / LIVE odds (LIVE first). The live odds load and refresh
// the whole time the game is open, whichever tab is showing, so LINES draws
// straight away instead of its table popping in after the switch.
const useLiveLines = (game, enabled) => {
  const isLive = game.status.state === 'in';
  const [mode, setMode] = useState('live');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!isLive || !enabled) return undefined;
    const id = setInterval(() => document.visibilityState !== 'hidden' && setTick((t) => t + 1), LIVE_LINES_MS);
    return () => clearInterval(id);
  }, [isLive, enabled]);
  const liveLines = useAsyncData(() => getEventLiveLines(game.id, game), [game.id, tick], {
    enabled: isLive && enabled,
    keepPrevious: true,
  });
  return { liveLines, mode, setMode };
};

const LinesTab = ({ game, lines, live, linePicks, grades, found, picksLoading }) => {
  const odds = lines.data?.odds;
  const predictor = lines.data?.predictor;
  const isLive = game.status.state === 'in';
  const { liveLines, mode, setMode } = live;
  const showLive = isLive && mode === 'live';
  const tableOdds = !isLive ? odds : showLive ? liveLines.data?.live : odds || liveLines.data?.pregame;
  const chance = showLive ? game.situation?.winProbability || null : predictor;
  const toggle = isLive ? <LinesModeToggle mode={mode} onChange={setMode} /> : null;
  if (lines.loading && !lines.data) return <div className="bet-message">Loading lines…</div>;
  if (!odds && !(showLive && tableOdds)) {
    return (
      <>
        {toggle}
        <div className="bet-message">No betting lines are posted for this game yet.</div>
        {showLive && <WinProbability game={game} predictor={chance} />}
      </>
    );
  }

  return (
    <>
      {toggle}
      {tableOdds ? (
        <LinesTable game={game} odds={tableOdds} />
      ) : (
        <div className="bet-message">
          {liveLines.loading && !liveLines.data ? 'Loading live odds…' : 'No live odds posted right now.'}
        </div>
      )}
      <WinProbability game={game} predictor={chance} />
      <div className="pick-lines">
        {linePicks ? (
          ['winner', 'spread', 'total'].map((key) => (
            <PickLine
              key={key}
              pick={linePicks[key]}
              leg={linePickLeg(key, linePicks[key], game, odds)}
              game={game}
              grade={grades?.[key]}
            />
          ))
        ) : (
          <div className="bet-message small">
            {picksLoading ? 'Loading the picks…' : 'No picks yet: the server makes them hourly once lines are posted.'}
          </div>
        )}
      </div>
      <PicksStamp found={found} />
    </>
  );
};

// ---------- PLAYERS tab (touchdowns) ----------

const CHANCE_CLASS = { LIKELY: 'over', 'GOOD CHANCE': 'over', 'LONG SHOT': 'avoid', UNLIKELY: 'under' };

// Headshot ringed in the colour of the player's team cell.
const Headshot = ({ player, team, size = '' }) => (
  <div className={`player-headshot ${size}`} style={team ? { borderColor: getTeamBorderColor(team) } : undefined}>
    <img
      src={player.headshot || headshotUrl(player.id)}
      alt=""
      draggable={false}
      onError={(e) => {
        e.currentTarget.style.display = 'none';
      }}
    />
  </div>
);

// A touchdown card's games as PLAYER STATS' bar chart: touchdowns per game,
// the anytime line drawn at one touchdown (gold bars made it; the price is in
// the card's corner).
const TD_STAT = { key: 'td', value: (st) => st.td || 0 };
// current: this game's own bar, last ({ id, opp, tds, live }), ringed and
// labelled THIS once it's over, breathing and labelled LIVE while it's on
// season: his whole season (tdSeason): the games before `history` slide in
// from the left, up to CHART_MOST in all (not counted)
const TdChart = ({ history, season = [], current = null }) => {
  if (!history?.length) return null;
  const asBar = (g) => ({ id: g.id, dateLabel: g.date, opp: g.opp, stats: { td: g.tds } });
  const games = history.map(asBar);
  const shownIds = new Set(history.map((g) => g.id));
  const older = (season || [])
    .filter((g) => !shownIds.has(g.id) && g.id !== current?.id)
    .slice(-Math.max(0, CHART_MOST - history.length - (current ? 1 : 0)))
    .map(asBar);
  if (current) games.push({ id: current.id, opp: current.opp, stats: { td: current.tds }, live: current.live });
  const scored = history.filter((g) => g.scored).length;
  return (
    <div aria-label={`Scored in ${scored} of ${history.length} games this season`}>
      <PropChart
        games={games}
        older={older}
        stat={TD_STAT}
        line={0.5}
        atLeast={1}
        hideZero
        lineLabel="1+ TD"
        currentId={current?.id}
      />
    </div>
  );
};

// Players who've scored a touchdown in this game, { athleteId: touchdowns }.
const TdScorersContext = React.createContext({});

// this game's bar on a TD chart once it's on (TdChart's current), or null
const currentTdGame = (game, side, scored) =>
  game.status?.state === 'post' || game.status?.state === 'in'
    ? {
        id: String(game.id),
        opp: `${side === 'home' ? 'vs' : '@'} ${game[side === 'home' ? 'away' : 'home']?.team?.abbreviation || ''}`,
        tds: scored || 0,
        live: game.status?.state === 'in',
      }
    : null;

// a team's abbreviation in its colour, made readable on the dark cards
const teamTextStyle = (team) => {
  const color = team ? getTeamTextColor(team) : null;
  return color ? { color } : undefined;
};

// One player's touchdown card: our chance, the book's anytime TD odds, the
// call and why. Under its top row, his season so far; then his touchdowns per
// game as a bar chart. Hold it to add the anytime TD bet to the parlay slip.
// onCollapse: tapping its top row folds it back into the player's row
const TouchdownCard = ({ pick, game, large = false, onCollapse }) => {
  const { player, td, stats, tdHistory, tdSeason } = pick;
  const scored = React.useContext(TdScorersContext)[player.id];
  const side = player.teamSide;
  // new to the team: which of his games with it this is ("1ST GAME")
  const newGame = newTeamGame(player.games, game[side]?.team?.abbreviation);
  return (
    <Holdable className={`td-card ${CHANCE_CLASS[td.chance] || 'avoid'}`} leg={tdLeg(game, player, td)}>
      <div
        className={`td-card-top ${onCollapse ? 'collapsible' : ''}`}
        onClick={onCollapse}
        role={onCollapse ? 'button' : undefined}
        aria-expanded={onCollapse ? true : undefined}
      >
        <Headshot player={player} team={game[side]?.team} size={large ? 'large' : ''} />
        <div className="td-card-name">
          <span className="player-name">{player.name}</span>
          <span className="player-pos">
            {player.position} ·{' '}
            <span className="td-team-abbr" style={teamTextStyle(game[side]?.team)}>
              {game[side]?.team?.abbreviation}
            </span>
            {newGame > 0 && (
              <span className="td-new-game" title={`New to ${game[side]?.team?.abbreviation || 'the team'}`}>
                {' '}
                · {['1ST', '2ND', '3RD'][newGame - 1]} GAME
              </span>
            )}
          </span>
        </div>
        <span className="pick-market-verdict td-chance">{td.chance}</span>
        <div className="td-card-numbers">
          <span className="td-card-pct">
            <CountUp value={fmtPct(td.probability)} />
          </span>
          <span className="td-card-odds">{td.price !== null ? `TD ${fmtOdds(td.price)}` : 'no odds yet'}</span>
        </div>
      </div>
      <SeasonRow stats={stats} />
      <TdChart history={tdHistory} season={tdSeason} current={currentTdGame(game, side, scored)} />
      {td.factors.length > 0 && (
        <dl className="td-factors">
          {td.factors.map((f) => (
            <React.Fragment key={f.label}>
              <dt>{f.label}</dt>
              <dd className={f.tone || ''}>{f.value}</dd>
            </React.Fragment>
          ))}
        </dl>
      )}
      {/* green corner once the player has scored a touchdown in this game */}
      {scored > 0 && (
        <span className="pick-result right" title={`Scored ${scored > 1 ? `${scored} touchdowns` : 'a touchdown'}`} />
      )}
    </Holdable>
  );
};

// Says why touchdown odds are missing, with a retry when it's a connection problem.
const OddsStatus = ({ bookOdds, problem, isFinal, onRetry }) => {
  const hasTdOdds = Object.keys(bookOdds?.players || {}).length > 0;
  if (hasTdOdds) return null;
  let text;
  let retry = false;
  if (problem === 'started' && !isFinal) {
    text = `${BOOK.name} touchdown odds lock at kickoff, and they weren't loaded on this device before this game started. Our chances only.`;
  } else if (isFinal) text = `This game is over, so ${BOOK.name} touchdown odds are closed. Our chances only.`;
  else if (problem === 'nokey') {
    text = (
      <>
        {BOOK.name} touchdown odds are off: add an <code>SGO_API_KEY</code> (SportsGameOdds) to turn them on.
      </>
    );
  } else if (problem === 'ratelimit') {
    text = 'SportsGameOdds is rate-limiting us (10 requests a minute on the free plan).';
    retry = true;
  } else if (problem === 'offline') {
    text = `Couldn't reach SportsGameOdds for ${BOOK.name} odds.`;
    retry = true;
  } else text = `${BOOK.name} hasn't posted touchdown odds for this game yet.`;
  return (
    <div className="bet-message small">
      {text}
      {retry && (
        <button type="button" className="bet-retry" onClick={onRetry}>
          TRY AGAIN
        </button>
      )}
    </div>
  );
};

// SEARCH: every QB / RB / WR / TE on both rosters.

const SearchResult = ({ player, game, deep, odds, rankings, onCollapse, loadingRow }) => {
  const other = player.teamSide === 'away' ? 'home' : 'away';
  const games = useAsyncData(() => getRecentGames(player.id, game), [player.id, game.id]);

  const pick = useMemo(
    () =>
      games.data
        ? pickPlayer({
            player: { ...player, games: games.data },
            position: player.position,
            season: game.season,
            oppId: game[other]?.teamId,
            oppAbbr: game[other]?.team?.abbreviation,
            bookOdds: deep.data?.bookOdds,
            rankings,
            teamPoints: impliedTeamPoints(odds, player.teamSide),
          })
        : null,
    [games.data, player, game, other, deep.data, rankings, odds],
  );

  if (!pick) return loadingRow;
  return <TouchdownCard pick={pick} game={game} large onCollapse={onCollapse} />;
};

// ---------- TD ODDS lists ----------

// Best odds first: -150, +130, +800 ... and players with no price yet last.
const byPrice = (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.player.name.localeCompare(b.player.name);

// His touchdowns in each game this season, oldest to newest, as small bars:
// gold where he scored (taller for 2 or 3), a grey stub where he didn't;
// live: his touchdowns so far in this game (a live game), one more bar at the
// right, breathing (not in the count)
const TdMiniBars = ({ history, live = null }) => {
  if (!history?.length) return <span className="td-mini-bars empty" />;
  const scored = history.filter((g) => g.scored).length;
  return (
    <span
      className="td-mini-bars"
      title={`Scored in ${scored} of ${history.length} games this season`}
      aria-label={`Scored in ${scored} of ${history.length} games this season`}
    >
      {history.map((g) => (
        <span
          key={g.id}
          className={`td-mini-bar ${g.scored ? 'scored' : ''}`}
          style={{ height: g.scored ? `${Math.min(3, g.tds) * 5 + 4}px` : '2px' }}
        />
      ))}
      {live !== null && (
        <span
          className={`td-mini-bar live ${live > 0 ? 'scored' : ''}`}
          title={`This game so far: ${live} touchdown${live === 1 ? '' : 's'}`}
          style={{ height: live > 0 ? `${Math.min(3, live) * 5 + 4}px` : '2px' }}
        />
      )}
      <span className="td-mini-count">
        {scored}/{history.length}
      </span>
    </span>
  );
};

// One player folded up: headshot, team, name, his season's touchdowns as small
// bars (history) and anytime TD odds. Tap to open the full card; hold to add
// the bet to the parlay slip.
// isNew: in his first three games with this team (newToTeam): a small red NEW
const TdRow = ({ player, game, price, leg, onOpen, loading = false, history = null, isNew = false }) => {
  const scored = React.useContext(TdScorersContext)[player.id];
  const team = game[player.teamSide]?.team;
  return (
    <Holdable
      className={`td-row ${loading ? 'loading' : ''}`}
      leg={leg}
      onClick={onOpen}
      role="button"
      aria-expanded={false}
    >
      <Headshot player={player} team={team} size="small" />
      <span className="td-row-team" style={teamTextStyle(team)}>
        {team?.logo && <img src={team.logo} alt="" draggable={false} />}
        {team?.abbreviation}
      </span>
      <span className="td-row-name">
        {player.name}
        <span className="player-pos"> {player.position}</span>
      </span>
      {/* beside the name, not in it, so a long name cut short keeps it */}
      {isNew && (
        <span className="td-new" title={`New to ${team?.abbreviation || 'the team'}: one of his first 3 games with them`}>
          NEW
        </span>
      )}
      {history && <TdMiniBars history={history} live={game.status?.state === 'in' ? scored || 0 : null} />}
      <span className="td-row-odds">
        {loading ? '…' : price !== null && price !== undefined ? fmtOdds(price) : '—'}
      </span>
      {scored > 0 && (
        <span className="pick-result right" title={`Scored ${scored > 1 ? `${scored} touchdowns` : 'a touchdown'}`} />
      )}
    </Holdable>
  );
};

// entries: [{ key, player, price, leg, pick? }], already sorted. card(entry,
// close, loadingRow) draws an opened player; one is open at a time.
const TdPlayerList = ({ entries, game, openKey, setOpenKey, card, empty }) => {
  if (!entries.length) return <div className="bet-message small">{empty}</div>;
  return (
    <div className="td-list">
      {entries.map((entry) => {
        const row = (loading) => (
          <TdRow
            key={entry.key}
            player={entry.player}
            game={game}
            price={entry.price}
            leg={entry.leg}
            history={entry.history}
            isNew={entry.isNew}
            loading={loading}
            onOpen={() => setOpenKey(entry.key)}
          />
        );
        return openKey === entry.key ? (
          <React.Fragment key={entry.key}>{card(entry, () => setOpenKey(null), row(true))}</React.Fragment>
        ) : (
          row(false)
        );
      })}
    </div>
  );
};

// ---------- TDs > PARLAY and LONGSHOTS ----------

// TDs' three views (Dec 17): ALL (every price, the list below), PARLAY (the
// likeliest scorers as one bet) and LONGSHOTS (long prices that are good
// bets); the last one picked comes back while the page is open
const TD_VIEWS = [
  { key: 'all', label: 'ALL' },
  { key: 'parlay', label: 'PARLAY' },
  { key: 'longshots', label: 'LONGSHOTS' },
];
let lastTdView = 'all';

const LEG_CORNER = { won: 'right', lost: 'wrong', dnp: 'dnp' };
const LEG_WORD = { won: 'SCORED', lost: 'NO TD', dnp: 'DID NOT PLAY' };

// 'won' the moment he scores, 'lost' at the final without one, 'dnp' when he
// didn't play, else null
const tdResult = (player, game, scorers, boxData, boxLoaded) => {
  if ((scorers[player.id] || 0) > 0) return 'won';
  if (game.status?.state !== 'post') return null;
  if (didNotPlay(game, boxLoaded, boxData?.[player.id])) return 'dnp';
  return 'lost';
};

// one scorer as a parlay leg or a longshot: who, his anytime price, his
// touchdowns a game (a live game's bar at the end), the case for him, then
// SWAP and ✕ (actions; a longshot has none)
const TdLegCard = ({ entry, game, tag, result, actions = null, longshot = false }) => {
  const { pick } = entry;
  const { player, td } = pick;
  const side = player.teamSide;
  const team = game[side]?.team;
  const scored = React.useContext(TdScorersContext)[player.id];
  const why = useMemo(
    () =>
      tdReasons({
        position: pick.position || player.position,
        games: player.games,
        season: game.season,
        p: td.probability / 100,
        price: entry.price,
        angles: entry.angles,
        longshot,
      }),
    [pick, player, td, game.season, entry.price, entry.angles, longshot],
  );
  return (
    <div className={`td-card prop-card suggest-card parlay-leg ${result === 'dnp' ? 'dnp' : ''}`}>
      {result && <span className={`pick-result ${LEG_CORNER[result]}`} />}
      <div className="parlay-leg-strip">
        <span className="parlay-leg-n">{tag}</span>
        {result && <span className={`parlay-leg-result ${result}`}>{LEG_WORD[result]}</span>}
        <span className="parlay-leg-chance">{Math.round(td.probability)}% CHANCE</span>
      </div>
      <div className="suggest-head">
        <Headshot player={player} team={team} size="small" />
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
          <span className="suggest-side">1+</span>
          <span className="suggest-stat">ANYTIME TD</span>
          <span className="suggest-price">{entry.price !== null && entry.price !== undefined ? fmtOdds(entry.price) : 'no price'}</span>
        </span>
      </div>
      <TdChart history={pick.tdHistory} season={pick.tdSeason} current={currentTdGame(game, side, scored)} />
      <FactRows rows={why.rows} />
      {actions}
    </div>
  );
};

// TDs > PARLAY: scorers ranked by how sure we are for good reasons (our
// chance, value, and the angles: tdScore), spread out: 2 a team at most and
// never two at one position from one team (they take the same goal-line
// chances); 3 legs and +1000 at least (Parlay.js)
const TD_RULES = { perTeam: 2, groups: true };
const TD_ONE_TEAM_RULES = { groups: true };

const TdParlay = ({ entries, game, teamSide, boxData, boxLoaded }) => {
  const scorers = React.useContext(TdScorersContext);
  const ranked = useMemo(
    () =>
      entries
        .filter((e) => e.pick)
        .map((e) => {
          const p = e.pick.td.probability / 100;
          const ev = e.price !== null && e.price !== undefined ? p * (e.price > 0 ? 1 + e.price / 100 : 1 + 100 / -e.price) - 1 : 0;
          return {
            ...e,
            playerId: String(e.player.id),
            team: e.player.teamSide,
            group: groupOf(e.pick.position || e.player.position),
            kind: 'td',
            p,
            score: tdScore(p, ev, e.angles),
          };
        })
        .sort((a, b) => b.score - a.score),
    [entries],
  );
  if (!ranked.length) return <div className="bet-message small">No players to build a parlay from yet.</div>;
  const state = game.status?.state;
  const result = (leg) => tdResult(leg.player, game, scorers, boxData, boxLoaded);
  return (
    <div className="suggest-list parlay-list">
      <Parlay
        key={`${game.id}:${teamSide}`}
        storeKey={`nfl:${game.id}:${teamSide}:td`}
        ranked={ranked}
        rules={teamSide === 'all' ? TD_RULES : TD_ONE_TEAM_RULES}
        min={TD_PARLAY_MIN}
        label="TD PARLAY"
        final={state === 'post'}
        live={state === 'in'}
        result={result}
        renderLeg={(leg, { n, actions }) => (
          <TdLegCard key={leg.key} entry={leg} game={game} tag={`LEG ${n}`} result={result(leg)} actions={actions} />
        )}
      />
      <div className="suggest-intro">
        Anytime touchdown legs we're surest of for good reasons: his touchdown rate this season and last, his workload,
        a revenge game, a proven scorer gone quiet, the points the lines expect his team to score and the defense he
        faces. Spread out: two a team at most, never two at one position from the same team. Always 3 legs and +1000 or
        longer. Not betting advice.
      </div>
    </div>
  );
};

// TDs > LONGSHOTS: three players at long prices whose chance to score, by our
// model, is better than the price says (best value first); not a parlay
const TdLongshots = ({ entries, game, priced, boxData, boxLoaded }) => {
  const scorers = React.useContext(TdScorersContext);
  const shots = useMemo(() => longshotsOf(entries), [entries]);
  if (!priced) {
    return (
      <div className="bet-message small">
        LONGSHOTS needs {BOOK.name}'s anytime TD prices, and there are none for this game on this device.
      </div>
    );
  }
  if (!shots.length) return <div className="bet-message small">No one is priced at +200 or longer.</div>;
  return (
    <div className="suggest-list parlay-list">
      <div className="longshots-head">
        <span className="parlay-title">{shots.length === LONGSHOTS ? 'THREE' : shots.length} LONGSHOTS</span>
        <span className="parlay-sub">
          +{shots.some((s) => s.price < LONGSHOT_MIN) ? 200 : LONGSHOT_MIN} OR LONGER · BEST VALUE FIRST
        </span>
      </div>
      {shots.map((e, i) => (
        <TdLegCard
          key={e.key}
          entry={e}
          game={game}
          tag={`#${i + 1}`}
          longshot
          result={tdResult(e.player, game, scorers, boxData, boxLoaded)}
        />
      ))}
      <div className="suggest-intro">
        Separate bets, not a parlay: each is priced long, picked for value and for a reason he could score this week (a
        revenge game, a big scorer last season gone quiet, yards without touchdowns, his workload, his games against this
        defense). Most longshots miss; the value is in the price. Not betting advice.
      </div>
    </div>
  );
};

// PLAYER STATS > TDs: every player DraftKings has an anytime TD price for
// (each team's QB, top 3 RBs and 7 WR/TEs loaded with the game, then anyone
// else on the rosters with a price), best odds first, each with his season's touchdowns as small bars; tap one for his
// card. (Before any prices: each team's QB, top 2 RBs and 5 WR/TEs.)
const TD_FROM = ['qb', 'rb', 'wr'];

// why he might score beyond his rate (parlay.js tdAngles): a revenge game,
// a big scorer last season gone dry, yards without touchdowns, his workload,
// his games against them, the points his team is expected to score, the
// defense (rankings: 1 = allows the most points)
const anglesOf = (entry, game, all) => {
  const { pick, player } = entry;
  const c = pick.context || {};
  const side = player.teamSide;
  const opp = game[side === 'away' ? 'home' : 'away']?.team?.abbreviation;
  const thisSeason = (p) => (p.player.games || []).filter((g) => Number(g.season) === Number(game.season) && !g.isPreseason && g.stats).length;
  const teamGames = Math.max(0, ...all.filter((e) => e.player.teamSide === side).map((e) => thisSeason(e.pick)));
  return tdAngles({
    games: player.games,
    season: game.season,
    position: pick.position || player.position,
    oppAbbr: opp,
    teamGames,
    teamPoints: c.teamPoints || null,
    normPoints: c.leagueTeamPoints || 22.5,
    defense: c.defRank && c.teamCount ? { most: c.teamCount + 1 - c.defRank, of: c.teamCount, what: 'points' } : null,
  });
};

const TdScorers = ({
  game,
  deep,
  playerPicks,
  odds,
  rankings,
  isFinal,
  teamSide,
  oddsProblem,
  onRetryOdds,
  boxData = null,
  boxLoaded = false,
}) => {
  const [openKey, setOpenKey] = useState(null);
  const [view, setView] = useState(() => lastTdView);
  const pickView = (v) => {
    lastTdView = v;
    setView(v);
  };
  // Once DraftKings has TD odds for the game, a player without a price isn't
  // listed, and everyone with one is. (With no TD odds at all, each team's
  // top QB, 2 RBs and 5 WR/TEs, with our chances only.)
  const bookOdds = deep.data?.bookOdds;
  const priced = Object.keys(bookOdds?.players || {}).length > 0;
  // Everyone else on either roster DraftKings prices to score: the players
  // above come from each team's season leaders, which miss anyone new to
  // the team (J.K. Dobbins, just signed by the Jaguars, scored in his first
  // game with them unlisted). Their game logs load once the list is shown.
  const extras = useAsyncData(
    async () => {
      if (!priced || !playerPicks) return [];
      const loaded = new Set(TD_FROM.flatMap((key) => (playerPicks[key] || []).map((p) => String(p.player.id))));
      const roster = await getGameSkillPlayers(game);
      const missing = roster.filter(
        (p) =>
          !loaded.has(String(p.id)) &&
          playerMarketsFor(bookOdds, p.name)?.anytimeTd?.yes?.price !== undefined &&
          playerMarketsFor(bookOdds, p.name)?.anytimeTd?.yes?.price !== null,
      );
      return Promise.all(
        missing.map(async (p) => {
          const other = p.teamSide === 'away' ? 'home' : 'away';
          const games = await getRecentGames(p.id, game).catch(() => []);
          return pickPlayer({
            player: { ...p, games },
            position: p.position,
            season: game.season,
            oppId: game[other]?.teamId,
            oppAbbr: game[other]?.team?.abbreviation,
            bookOdds,
            rankings,
            teamPoints: impliedTeamPoints(odds, p.teamSide),
          });
        }),
      );
    },
    [game.id, priced, playerPicks, bookOdds],
  );
  const entries = useMemo(() => {
    if (!playerPicks) return [];
    const seen = new Set();
    return TD_FROM.flatMap((key) =>
      ['away', 'home'].flatMap((side) =>
        (playerPicks[key] || [])
          .filter((p) => p.player.teamSide === side)
          .filter((p) => !priced || (p.td.price !== null && p.td.price !== undefined))
          .slice(0, priced ? Infinity : (TD_SHOWN[key] ?? Infinity)),
      ),
    )
      .concat((extras.data || []).filter(Boolean))
      .filter((p) => teamSide === 'all' || p.player.teamSide === teamSide)
      .map((p) => ({
        key: `${p.player.teamSide}-${p.player.id}`,
        player: p.player,
        price: p.td.price,
        leg: tdLeg(game, p.player, p.td),
        history: p.tdSeason,
        isNew: newToTeam(p.player.games, game[p.player.teamSide]?.team?.abbreviation),
        pick: p,
      }))
      .map((e, _, all) => ({ ...e, angles: anglesOf(e, game, all) }))
      .filter((e) => {
        if (seen.has(e.key)) return false;
        seen.add(e.key);
        return true;
      })
      .sort(byPrice);
  }, [playerPicks, extras.data, teamSide, game, priced]);

  let list;
  if (!playerPicks) list = <div className="bet-message breathing">Loading players…</div>;
  else if (view === 'parlay')
    list = <TdParlay entries={entries} game={game} teamSide={teamSide} boxData={boxData} boxLoaded={boxLoaded} />;
  else if (view === 'longshots')
    list = <TdLongshots entries={entries} game={game} priced={priced} boxData={boxData} boxLoaded={boxLoaded} />;
  else {
    list = (
      <TdPlayerList
        entries={entries}
        game={game}
        openKey={openKey}
        setOpenKey={setOpenKey}
        empty="No players found."
        card={(entry, close) => <TouchdownCard pick={entry.pick} game={game} onCollapse={close} />}
      />
    );
  }
  return (
    <>
      <div className="bet-filter player-stats-modes three td-views" role="tablist">
        {TD_VIEWS.map((v) => (
          <button
            key={v.key}
            type="button"
            role="tab"
            aria-selected={view === v.key}
            className={`bet-filter-btn ${view === v.key ? 'active' : ''}`}
            onClick={() => pickView(v.key)}
          >
            {v.label}
          </button>
        ))}
      </div>
      {list}
      {!deep.loading && (
        <OddsStatus bookOdds={deep.data?.bookOdds} problem={oddsProblem} isFinal={isFinal} onRetry={onRetryOdds} />
      )}
    </>
  );
};

// ---------- panel ----------

// Lines refresh this often while the game is open and hasn't started.
const LINES_REFRESH_MS = 5 * 60 * 1000;

const Betting = ({ game, rankings, isOpen = true }) => {
  const isFinal = game.status.state === 'post';
  const started = hasStarted(game);
  // The tab held as the default (utils/defaultTab.js), else live and finished
  // games open on BOX SCORE (scoring plays) and upcoming ones on LINES. The
  // panel is rebuilt each time a game opens, so this applies to every open.
  const [tab, setTab] = useState(() => openingTab(game.status.state));
  // counts openings, so BOX SCORE starts on SCORING PLAYS each time the game opens
  const [openCount, setOpenCount] = useState(0);
  useEffect(() => {
    if (isOpen) setOpenCount((n) => n + 1);
  }, [isOpen]);
  const [needPlayers, setNeedPlayers] = useState(false);
  const [ref, inView] = useInView();

  useEffect(() => {
    if (tab === 'players') setNeedPlayers(true);
  }, [tab]);

  // Box score (live games keep refreshing while the tab is showing).
  // TD ODDS uses it too, to mark the players who've scored.
  const summaryState = useGameSummary(game, isOpen && (tab === 'boxscore' || tab === 'players'));
  const tdScorers = useMemo(() => touchdownScorers(summaryState.data), [summaryState.data]);

  // Until kickoff, an open game's odds refresh every few minutes (and when it's
  // reopened after a while). TD prices come from the cached slate, so this
  // doesn't spend SportsGameOdds requests.
  const [refresh, setRefresh] = useState(0);
  const lastLoadRef = useRef(0);
  useEffect(() => {
    if (!isOpen || started) return undefined;
    if (lastLoadRef.current && Date.now() - lastLoadRef.current >= LINES_REFRESH_MS) setRefresh((n) => n + 1);
    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') setRefresh((n) => n + 1);
    }, LINES_REFRESH_MS);
    return () => clearInterval(id);
  }, [isOpen, started]);

  // Lines (with DraftKings bet-slip links) come from ESPN's DraftKings feed;
  // anytime TD prices from one cached SportsGameOdds slate. Before kickoff each
  // load is saved; after kickoff both show what they were ~30 minutes before.
  const [oddsAttempt, setOddsAttempt] = useState(0);
  const lines = useAsyncData(
    async () => {
      const [espnOdds, predictor, book] = await Promise.all([
        settle(getEventOdds(game.id, { final: isFinal })),
        settle(getEventPredictor(game.id, { final: isFinal })),
        getBookOdds(game),
      ]);
      lastLoadRef.current = Date.now();
      let odds = espnOdds;
      let frozen = false;
      if (!started) saveOddsSnapshot(game, 'lines', espnOdds);
      else {
        const saved = frozenOdds(game, 'lines');
        if (saved) {
          odds = saved;
          frozen = true;
        }
      }
      return { odds, frozen, predictor, bookOdds: book?.odds || null, problem: book?.problem || null };
    },
    [game.id, isFinal, started, oddsAttempt, refresh],
    { keepPrevious: true },
  );
  const odds = lines.data?.odds;
  const bookOdds = lines.data?.bookOdds || null;
  const live = useLiveLines(game, isOpen);

  // Players load once PLAYERS is opened. Their TD odds come with the lines (and
  // refresh with them) without reloading every player's game logs.
  const players = useAsyncData(
    async () => {
      const [away, home] = await Promise.all([
        settle(getTeamPlayers(game.away?.teamId, game)),
        settle(getTeamPlayers(game.home?.teamId, game)),
      ]);
      return { away, home };
    },
    [game.id, game.away?.teamId, game.home?.teamId, game.season],
    { enabled: needPlayers },
  );
  const deep = useMemo(
    () => ({
      ...players,
      loading: (players.loading && !players.data) || (lines.loading && !lines.data),
      data: players.data ? { players: players.data, bookOdds } : null,
    }),
    [players, lines.loading, lines.data, bookOdds],
  );

  // The winner / spread / total picks come from the site's server (made hourly,
  // locked once the game starts), the same ones every visitor and the MODEL
  // results see; a finished game is graded from them.
  const modelPicks = useAsyncData(() => picksForGame('nfl', game), [game.id, game.status.state], {
    enabled: inView || isOpen,
    keepPrevious: true,
  });
  const found = modelPicks.data;
  const linePicks = found?.picks || null;
  const grades = useMemo(
    () => (isFinal && found ? gradeLinePicks(found.picks, game, found.lines) : null),
    [isFinal, found, game],
  );
  const playerPicks = useMemo(
    () =>
      deep.data
        ? buildPlayerPicks({ game, players: deep.data.players, bookOdds: deep.data.bookOdds, rankings, odds })
        : null,
    [deep.data, game, rankings, odds],
  );

  return (
    <div className="betting-panel" ref={ref}>
      <GameTabsBar tabs={GAME_TABS} tab={tab} onChange={setTab} state={game.status.state} />
      {/* keyed by tab: motion "TAB GLIDE" fades each tab in */}
      <div key={tab} className="m-tab-pane">
        {tab === 'boxscore' &&
          (game.status.state === 'pre' ? (
            <NoBoxScoreYet lg="nfl" game={game} />
          ) : (
            <BoxScore key={openCount} game={game} summaryState={summaryState} withToggle />
          ))}
        {tab === 'stats' && <TeamStatsCompare lg="nfl" game={game} />}
        {tab === 'lines' && (
          <LinesTab
            game={game}
            lines={lines}
            live={live}
            linePicks={linePicks}
            grades={grades}
            found={found}
            picksLoading={modelPicks.loading && !found}
          />
        )}
        {tab === 'players' && (
          <TdScorersContext.Provider value={tdScorers}>
            <PlayerStatsPanel
              lg="nfl"
              game={game}
              bookOdds={bookOdds}
              extra={{
                key: 'td',
                label: 'ANYTIME TD',
                fits: () => true,
                price: (p) => playerMarketsFor(bookOdds, p.name)?.anytimeTd?.yes?.price ?? null,
                all: (teamSide, box) => (
                  <TdScorers
                    boxData={box?.boxData}
                    boxLoaded={box?.boxLoaded}
                    game={game}
                    deep={deep}
                    playerPicks={playerPicks}
                    odds={odds}
                    rankings={rankings}
                    isFinal={isFinal}
                    teamSide={teamSide}
                    oddsProblem={lines.data?.problem}
                    onRetryOdds={() => setOddsAttempt((n) => n + 1)}
                  />
                ),
                player: (player) => (
                  <SearchResult
                    key={player.id}
                    player={player}
                    game={game}
                    deep={deep}
                    odds={odds}
                    rankings={rankings}
                    loadingRow={<div className="bet-message breathing">Loading {player.name}…</div>}
                  />
                ),
              }}
            />
          </TdScorersContext.Provider>
        )}
      </div>
    </div>
  );
};

export default Betting;
