import React, { useEffect, useMemo, useState } from 'react';
import useAsyncData from '../hooks/useAsyncData';
import TeamToggle from '../components/TeamToggle';
import LinesModeToggle from '../components/LinesModeToggle';
import { Holdable } from '../components/ParlayContext';
import { canBet, pickLeg, teamGameLegs } from '../utils/parlayLegs';
import {
  getTeamColor,
  washOut,
} from '../utils/teamColors';
import { fmtLine, fmtOdds } from '../api/betting';
import { gradeLinePicks } from '../api/picks';
import {
  LEAGUES,
  getLeagueLiveLines,
  getLeagueOdds,
  getLeaguePredictor,
  getLeagueSummary,
  peekLeagueSummary,
} from './leagueApi';
import { picksForGame } from '../api/modelGrading';
import { peekOdds } from '../utils/preloadOdds';
import PicksStamp from '../components/PicksStamp';
import ModelTag from '../components/ModelTag';
import { FactRows } from '../components/Parlay';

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
  return { lines, liveLines, mode, setMode };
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

// A pick: just our PICK (betting model 1.1), with its reason rows, the history
// first (an older model's picks keep their paragraph). Every market gets one.
const PickCard = ({ pick, game, grade, leg }) => {
  if (!pick || !pick.side) return null;
  const team = pick.key !== 'total' ? game[pick.side]?.team : null;
  return (
    <Holdable className="pick-line" leg={leg}>
      <span className="pick-title-row">
        <span className="pick-kind pick">PICK</span>
        <span className="pick-headline">
          {team?.logo && <img src={team.logo} alt="" className="pick-team-logo" draggable={false} />}
          {pick.headline}
        </span>
      </span>
      {pick.rows ? (
        <span className="pick-rows">
          <FactRows rows={pick.rows} />
        </span>
      ) : (
        <span className="pick-because">{pick.summary}</span>
      )}
      {pick.odds && <span className="pick-odds">{pick.odds}</span>}
      {/* a push: grey, as for a player who didn't play */}
      {(grade === 'W' || grade === 'L' || grade === 'P') && (
        <span className={`pick-result ${grade === 'W' ? 'right' : grade === 'L' ? 'wrong' : 'dnp'}`} />
      )}
    </Holdable>
  );
};

// data: useLinesData, kept by the game card so it's on hand before LINES opens
export const LinesPanel = ({ lg, game, data }) => {
  const { lines, liveLines, mode, setMode } = data;
  const odds = lines.data?.odds;
  const predictor = lines.data?.predictor;
  const isLive = game.status.state === 'in';
  const showLive = isLive && mode === 'live';
  const tableOdds = !isLive ? odds : showLive ? liveLines.data?.live : liveLines.data?.pregame || odds;
  const chance = showLive ? game.situation?.winProbability || null : predictor;
  // the picks come from the site's server (made hourly, locked once the game
  // starts), the same ones every visitor and the MODEL results see
  const modelPicks = useAsyncData(() => picksForGame(lg, game), [lg, game.id, game.status.state], {
    keepPrevious: true,
  });
  const found = modelPicks.data;
  const picks = found?.picks || null;
  const grades = useMemo(
    () => (found && game.status.state === 'post' ? gradeLinePicks(found.picks, game, found.lines) : null),
    [found, game],
  );
  const toggle = isLive ? <LinesModeToggle mode={mode} onChange={setMode} /> : null;
  if (lines.loading && !lines.data) return <div className="bet-message">Loading lines…</div>;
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
        <ModelTag of={found} />
        {picks ? (
          ['winner', 'spread', 'total'].map((key) => (
            <PickCard
              key={key}
              pick={picks[key]}
              game={game}
              grade={grades?.[key]}
              leg={canBet(game) && odds ? pickLeg(teamGameLegs(lg, game, odds), picks[key]) : null}
            />
          ))
        ) : (
          <div className="bet-message small">
            {modelPicks.loading ? 'Loading the picks…' : 'No picks yet: the server makes them hourly once lines are posted.'}
          </div>
        )}
      </div>
      <PicksStamp found={found} />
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
    // a live game's: the copy loaded with the page (TeamSportPage), shown
    // until this one comes in
    initial: final ? peekLeagueSummary(lg, game.id) : peekOdds(`summary:${lg}:${game.id}`),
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
