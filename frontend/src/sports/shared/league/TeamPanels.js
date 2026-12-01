import React, { useEffect, useMemo, useState } from 'react';
import useAsyncData from '../hooks/useAsyncData';
import TeamToggle from '../components/TeamToggle';
import LinesModeToggle from '../components/LinesModeToggle';
import { Holdable } from '../components/ParlayContext';
import { canBet, pickLeg, teamGameLegs } from '../utils/parlayLegs';
import {
  getTeamBackgroundStyle,
  getTeamBorderColor,
  getTeamColor,
  washOut,
} from '../utils/teamColors';
import { fmtLine, fmtOdds } from '../api/betting';
import { gradeLinePicks } from '../api/picks';
import {
  LEAGUES,
  getLeagueGameLog,
  getLeagueLiveLines,
  getLeagueOdds,
  getLeaguePredictor,
  getLeagueRoster,
  getLeagueTeamLeaders,
  getLeagueSummary,
  getLeagueTeamSchedule,
  peekLeagueSummary,
} from './leagueApi';
import { buildLeaguePicks, restDays, scheduleGames } from './leaguePicks';
import { loadNbaScoring, scoringFor } from './nbaScoring';

const accent = (team) => washOut(getTeamColor(team) || 'rgba(120,120,120,0.6)', 0.15).replace(/[\d.]+\)$/, '1)');
const LIVE_REFRESH_MS = 20000;

// re-run a loader every few seconds while a game is live
const useTicker = (live) => {
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') setTick((t) => t + 1);
    }, LIVE_REFRESH_MS);
    return () => clearInterval(id);
  }, [live]);
  return tick;
};

// ---------- LINES: odds, win probability, picks, each team's results ----------

export const useGameLines = (lg, game, enabled) => {
  const final = game.status.state === 'post';
  return useAsyncData(
    async () => {
      const [odds, predictor] = await Promise.all([
        getLeagueOdds(lg, game.id, { final }).catch(() => null),
        getLeaguePredictor(lg, game.id).catch(() => null),
      ]);
      return { odds, predictor };
    },
    [lg, game.id, final],
    { enabled, keepPrevious: true },
  );
};

// Everything LINES shows, loaded (and live odds refreshed) the whole time the
// game is open, whichever tab is showing: switching to LINES draws it straight
// away instead of the table and picks popping in after it.
export const useLinesData = (lg, game, enabled) => {
  const lines = useGameLines(lg, game, enabled);
  // live games: PREGAME / LIVE odds (LIVE first), refreshed while it's open
  const isLive = game.status.state === 'in';
  const [mode, setMode] = useState('live');
  const tick = useTicker(isLive && enabled);
  const liveLines = useAsyncData(() => getLeagueLiveLines(lg, game.id), [lg, game.id, tick], {
    enabled: enabled && isLive,
    keepPrevious: true,
  });
  // NBA: days of rest for each team, from the schedules the W/L rows load anyway
  const rest = useAsyncData(
    async () => {
      const [a, h] = await Promise.all([
        getLeagueTeamSchedule(lg, game.away?.teamId, game.season),
        getLeagueTeamSchedule(lg, game.home?.teamId, game.season),
      ]);
      return restDays(game, scheduleGames([...a, ...h]));
    },
    [lg, game.id],
    { enabled: enabled && lg === 'nba', keepPrevious: true },
  );
  // NBA: this season's results league-wide, for the scoring ratings behind the totals bet
  const scoring = useAsyncData(() => loadNbaScoring(), [lg], {
    enabled: enabled && lg === 'nba',
    keepPrevious: true,
  });
  return { lines, liveLines, rest, scoring, mode, setMode };
};

// Hold a line to add it to the parlay (games that haven't finished).
const LinesTable = ({ lg, game, odds, lineLabel }) => {
  const legs = canBet(game) ? teamGameLegs(lg, game, odds) : null;
  const rows = [
    { side: 'away', c: game.away, o: odds.away, t: 'O', tOdds: odds.total?.overOdds },
    { side: 'home', c: game.home, o: odds.home, t: 'U', tOdds: odds.total?.underOdds },
  ];
  return (
    <div className="bet-lines">
      <div className="bet-lines-row bet-lines-head">
        <div />
        <div>{lineLabel}</div>
        <div>MONEYLINE</div>
        <div>TOTAL</div>
      </div>
      {rows.map(({ side, c, o, t, tOdds }) => (
        <div key={side} className="bet-lines-row">
          <div className="bet-team" style={{ borderLeftColor: accent(c?.team) }}>
            {c?.team?.logo && <img src={c.team.logo} alt="" className="bet-team-logo" draggable={false} />}
            <span className="bet-team-abbr">{c?.team?.abbreviation}</span>
          </div>
          <Holdable className="bet-cell" leg={legs && o?.spreadLine !== null ? legs.spread(side) : null}>
            <div className="bet-main">{fmtLine(o?.spreadLine)}</div>
            <div className="bet-sub">{fmtOdds(o?.spreadOdds)}</div>
          </Holdable>
          <Holdable className="bet-cell bet-cell-ml" leg={legs && o?.moneyLine !== null ? legs.ml(side) : null}>
            <div className="bet-main">{fmtOdds(o?.moneyLine)}</div>
          </Holdable>
          <Holdable
            className="bet-cell"
            leg={legs && odds.total?.line !== null ? legs.total(side === 'away' ? 'over' : 'under') : null}
          >
            <div className="bet-main">
              {t} {odds.total?.line ?? '—'}
            </div>
            <div className="bet-sub">{fmtOdds(tOdds)}</div>
          </Holdable>
        </div>
      ))}
    </div>
  );
};

export const WinBar = ({ game, chance, title = 'WIN PROBABILITY' }) => {
  if (!chance) return null;
  const away = Math.round(chance.away * 10) / 10;
  const home = Math.round(chance.home * 10) / 10;
  return (
    <div className="bet-winprob">
      <div className="bet-winprob-labels">
        <span>
          {game.away?.team?.abbreviation} {away}%
        </span>
        <span className="bet-winprob-title">{title}</span>
        <span>
          {home}% {game.home?.team?.abbreviation}
        </span>
      </div>
      <div className="bet-winprob-bar">
        <div style={{ width: `${away}%`, background: accent(game.away?.team) }} />
        <div style={{ width: `${home}%`, background: accent(game.home?.team) }} />
      </div>
    </div>
  );
};

// A pick: BET (a backtested spot), LEAN, or PASS (the model sits this market
// out for this game: shown with the reason, never graded or counted).
const PickCard = ({ pick, game, grade, leg }) => {
  if (!pick) return null;
  const team = pick.key !== 'total' && pick.side ? game[pick.side]?.team : null;
  const kind = pick.pass ? 'pass' : pick.bet ? 'bet' : 'lean';
  return (
    <Holdable className={`pick-line ${pick.pass ? 'pass' : pick.bet ? 'is-bet' : 'lean'}`} leg={pick.pass ? null : leg}>
      <span className="pick-title-row">
        <span className={`pick-kind ${kind}${pick.upset ? ' upset' : ''}`}>
          {pick.pass ? 'PASS' : pick.bet ? 'BET' : pick.upset ? 'UPSET' : 'LEAN'}
        </span>
        <span className="pick-headline">
          {team?.logo && <img src={team.logo} alt="" className="pick-team-logo" draggable={false} />}
          {pick.headline}
        </span>
      </span>
      <span className="pick-because">{pick.summary}</span>
      {pick.odds && <span className="pick-odds">{pick.odds}</span>}
      {(grade === 'W' || grade === 'L') && <span className={`pick-result ${grade === 'W' ? 'right' : 'wrong'}`} />}
    </Holdable>
  );
};

// data: useLinesData, kept by the game card so it's on hand before LINES opens
export const LinesPanel = ({ lg, game, data }) => {
  const { lines, liveLines, rest, scoring, mode, setMode } = data;
  const odds = lines.data?.odds;
  const predictor = lines.data?.predictor;
  const isLive = game.status.state === 'in';
  const showLive = isLive && mode === 'live';
  const tableOdds = !isLive ? odds : showLive ? liveLines.data?.live : liveLines.data?.pregame || odds;
  const chance = showLive ? game.situation?.winProbability || null : predictor;
  const picks = useMemo(
    () =>
      odds
        ? buildLeaguePicks({ lg, game, odds, predictor, rest: rest.data, scoring: scoringFor(scoring.data, game) })
        : null,
    [lg, game, odds, predictor, rest.data, scoring.data],
  );
  const grades = useMemo(
    () => (picks && game.status.state === 'post' ? gradeLinePicks(picks, game, odds) : null),
    [picks, game, odds],
  );
  const toggle = isLive ? <LinesModeToggle mode={mode} onChange={setMode} /> : null;
  // NBA picks depend on rest and the scoring ratings: wait for them so a pick
  // never shows and then switches sides
  const nbaWaiting = lg === 'nba' && ((rest.loading && !rest.data) || (scoring.loading && !scoring.data));
  if ((lines.loading && !lines.data) || nbaWaiting) return <div className="bet-message">Loading lines…</div>;
  if (!odds && !(showLive && tableOdds)) {
    return (
      <>
        {toggle}
        <div className="bet-message">No betting lines are posted for this game yet.</div>
        {showLive && <WinBar game={game} chance={chance} />}
      </>
    );
  }
  return (
    <>
      {toggle}
      {tableOdds ? (
        <LinesTable lg={lg} game={game} odds={tableOdds} lineLabel={LEAGUES[lg].lineLabel} />
      ) : (
        <div className="bet-message">
          {liveLines.loading && !liveLines.data ? 'Loading live odds…' : 'No live odds posted right now.'}
        </div>
      )}
      <WinBar game={game} chance={chance} />
      <div className="pick-lines">
        {['winner', 'spread', 'total'].map((key) => (
          <PickCard
            key={key}
            pick={picks?.[key]}
            game={game}
            grade={grades?.[key]}
            leg={canBet(game) && odds ? pickLeg(teamGameLegs(lg, game, odds), picks?.[key]) : null}
          />
        ))}
      </div>
    </>
  );
};

// ---------- BOX SCORE ----------

const StatGroup = ({ group }) => (
  <div className="league-box-group">
    {group.title && <div className="league-box-title">{group.title.toUpperCase()}</div>}
    <div className="league-box-scroll">
      <table className="league-box-table">
        <thead>
          <tr>
            <th className="league-box-name">PLAYER</th>
            {group.labels.map((l) => (
              <th key={l}>{l}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {group.players.map((p) => (
            <tr key={p.id || p.name} className={p.starter ? 'starter' : ''}>
              <td className="league-box-name">
                {p.name}
                {p.position && <span className="league-box-pos"> {p.position}</span>}
              </td>
              {p.stats.map((v, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <td key={i}>{v}</td>
              ))}
            </tr>
          ))}
          {group.totals.length > 0 && (
            <tr className="league-box-totals">
              <td className="league-box-name">TEAM</td>
              {group.totals.map((v, i) => (
                // eslint-disable-next-line react/no-array-index-key
                <td key={i}>{v}</td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  </div>
);

export const BoxScorePanel = ({ lg, game }) => {
  const live = game.status.state === 'in';
  const tick = useTicker(live);
  const final = game.status.state === 'post';
  // a finished game's box score that's already loaded (in the background, say)
  // shows straight away, with no loading message
  const summary = useAsyncData(() => getLeagueSummary(lg, game.id, { live, final }), [lg, game.id, live, tick], {
    initial: final ? peekLeagueSummary(lg, game.id) : undefined,
  });
  const [side, setSide] = useState('away');
  const teamBox = (summary.data?.box || []).find((b) => b.teamId === game[side]?.teamId);
  return (
    <div className="box-score-tab">
      <div className="td-team-toggle">
        <TeamToggle game={game} teamSide={side} onChange={setSide} filled />
      </div>
      {summary.loading && !summary.data ? (
        <div className="bet-message">Loading box score…</div>
      ) : !teamBox || !teamBox.groups.some((g) => g.players.length) ? (
        <div className="bet-message">No box score yet.</div>
      ) : (
        teamBox.groups.filter((g) => g.players.length).map((g) => <StatGroup key={g.name || g.title} group={g} />)
      )}
    </div>
  );
};

// ---------- PLAYERS: roster, tap a player for his recent games ----------

// NBA columns lead with the headline numbers: MIN, then PTS REB AST 3PT 3P%,
// then whatever else ESPN lists.
const NBA_LEAD = ['MIN', 'PTS', 'REB', 'AST', '3PT', '3P%'];
const columnOrder = (lg, labels) => {
  const all = labels.map((_, i) => i);
  if (lg !== 'nba') return all;
  const lead = NBA_LEAD.map((l) => labels.indexOf(l)).filter((i) => i >= 0);
  return [...lead, ...all.filter((i) => !lead.includes(i))];
};

// LAST 5 / 10 / 20: one choice shared by every PLAYERS tab (NBA and MLB) for
// as long as the page is open; it starts at 10 on each visit.
const GAME_COUNTS = [5, 10, 20];
let sharedGameCount = 10;
const gameCountListeners = new Set();
const useGameCount = () => {
  const [count, setCount] = useState(sharedGameCount);
  useEffect(() => {
    gameCountListeners.add(setCount);
    return () => gameCountListeners.delete(setCount);
  }, []);
  const update = (n) => {
    sharedGameCount = n;
    gameCountListeners.forEach((fn) => fn(n));
  };
  return [count, update];
};

const GameCountPicker = () => {
  const [count, setCount] = useGameCount();
  return (
    <span className="league-count-select-wrap">
      <select
        className="league-count-select"
        value={count}
        onChange={(e) => setCount(Number(e.target.value))}
        aria-label="How many games"
      >
        {GAME_COUNTS.map((n) => (
          <option key={n} value={n}>
            LAST {n}
          </option>
        ))}
      </select>
      <span className="league-count-caret" aria-hidden="true" />
    </span>
  );
};

const PlayerLog = ({ lg, player }) => {
  const [count] = useGameCount();
  const log = useAsyncData(() => getLeagueGameLog(lg, player.id), [lg, player.id]);
  if (log.loading && !log.data) return <div className="bet-message small">Loading {player.shortName}'s games…</div>;
  // the most recent games (as many as picked, or fewer if that's all there
  // are), oldest at the top and the latest at the bottom
  const games = (log.data?.games || []).slice(0, count).reverse();
  if (!games.length) return <div className="bet-message small">No games this season yet.</div>;
  const order = columnOrder(lg, log.data.labels || []);
  return (
    <div className="league-box-scroll">
      <table className="league-box-table">
        <thead>
          <tr>
            <th className="league-box-name">GAME</th>
            {order.map((i) => (
              <th key={log.data.labels[i]}>{log.data.labels[i]}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {games.map((g) => (
            <tr key={g.id}>
              <td className="league-box-name">
                {g.date ? new Date(g.date).toLocaleDateString([], { month: 'numeric', day: 'numeric' }) : ''} {g.opp}{' '}
                <span className={g.result === 'W' ? 'league-win' : 'league-loss'}>{g.result}</span>
              </td>
              {order.map((i) => (
                // eslint-disable-next-line react/no-array-index-key
                <td key={i}>{g.stats[i]}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

// One player at a time: the team's headline player first (NBA points leader,
// MLB home run leader), any other from the dropdown.
export const PlayersPanel = ({ lg, game }) => {
  const [side, setSide] = useState('away');
  const [pickedId, setPickedId] = useState(null);
  const teamId = game[side]?.teamId;
  const roster = useAsyncData(() => getLeagueRoster(lg, teamId), [lg, teamId]);
  const leaders = useAsyncData(() => getLeagueTeamLeaders(lg, teamId, game.date), [lg, teamId, game.date]);
  const players = useMemo(
    () =>
      [...(roster.data || [])].sort((a, b) =>
        a.name.split(' ').slice(-1)[0].localeCompare(b.name.split(' ').slice(-1)[0]),
      ),
    [roster.data],
  );
  // the best of the leaders still on the roster
  const leaderId = (leaders.data || []).find((id) => players.some((p) => p.id === id)) || null;
  const byId = (id) => players.find((p) => p.id === id) || null;
  const player = byId(pickedId) || byId(leaderId) || (leaders.loading ? null : players[0]) || null;
  const accentColor = accent(game[side]?.team);
  return (
    <div className="box-score-tab">
      <div className="td-team-toggle">
        <TeamToggle
          game={game}
          teamSide={side}
          onChange={(s) => {
            setSide(s);
            setPickedId(null);
          }}
          filled
        />
      </div>
      {roster.loading && !roster.data ? (
        <div className="bet-message">Loading roster…</div>
      ) : !players.length ? (
        <div className="bet-message">No roster listed.</div>
      ) : (
        <div className="league-player-pick">
          <div
            className="league-player-select-wrap"
            style={{
              '--player-accent': getTeamBorderColor(game[side]?.team) || accentColor,
              '--player-fill': getTeamBackgroundStyle(getTeamColor(game[side]?.team) || 'rgba(120, 120, 120, 1)')
                .background,
            }}
          >
            <select
              className="league-player-select"
              value={player?.id || ''}
              onChange={(e) => setPickedId(e.target.value)}
              aria-label="Player"
            >
              {!player && <option value="">Loading…</option>}
              {players.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                  {p.position ? ` · ${p.position}` : ''}
                  {p.jersey ? ` #${p.jersey}` : ''}
                  {p.injured ? ' (INJ)' : ''}
                </option>
              ))}
            </select>
            <span className="league-player-caret" aria-hidden="true" />
          </div>
          {player && (
            <div className="league-roster-row open" style={{ borderColor: accentColor }}>
              <div className="league-player-head">
                {player.headshot && (
                  <img src={player.headshot} alt="" className="league-player-photo" draggable={false} />
                )}
                <span className="league-roster-name">
                  {player.name}
                  {player.injured && <span className="league-roster-injured">INJ</span>}
                </span>
                <GameCountPicker />
              </div>
              <PlayerLog lg={lg} player={player} />
            </div>
          )}
        </div>
      )}
    </div>
  );
};
