// Network side of the Betting panel. Pure math lives in ./betting.js.
import { fetchJson, runWithConcurrency } from './http';
import { espnUrls } from './endpoints';
import {
  getTeamSchedule,
  getPlayerGameLog,
  getRoster,
  getTeamLeaders,
  getCoreAthlete,
  getStartingQbId,
  isUnavailable,
} from './espnService';
import {
  parseEventOdds,
  parseLiveOdds,
  parsePregameOdds,
  parsePredictor,
  gradeGame,
  computeTeamTrends,
} from './betting';
import { buildLinePicks, gradeLinePicks, linePickBets, teamResultHistory } from './picks';
import { frozenOdds, PICKS_SNAPSHOT } from './oddsSnapshots';
import { getSgoLiveLines } from './sportsbookOdds';
import { loadTeamModel } from './teamModels';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

// Closing lines for finished games never change, so cache those for hours.
export const getEventOdds = async (eventId, { final = false } = {}) =>
  parseEventOdds(await fetchJson(espnUrls.eventOdds(eventId), { ttlMs: final ? 6 * HOUR : MINUTE }));

// While a game is on: the pregame line and the live one, from one download
// that's only cached for a few seconds.
// LIVE odds: ESPN's whenever it has a live line; otherwise DraftKings' live
// line from SportsGameOdds (getSgoLiveLines), when `game` is passed.
export const getEventLiveLines = async (eventId, game = null) => {
  const json = await fetchJson(espnUrls.eventOdds(eventId), { ttlMs: 10 * 1000 });
  const pregame = parsePregameOdds(json);
  const espnLive = parseLiveOdds(json);
  if (espnLive || !game) return { pregame, live: espnLive };
  const backup = await getSgoLiveLines(game).catch((error) => {
    console.warn('SportsGameOdds live lines unavailable:', error.message);
    return null;
  });
  return { pregame, live: backup };
};

export const getEventPredictor = async (eventId, { final = false } = {}) =>
  parsePredictor(await fetchJson(espnUrls.eventPredictor(eventId), { ttlMs: final ? 12 * HOUR : 10 * MINUTE }));

const beforeGame = (game) => {
  const cutoff = game.date ? new Date(game.date).getTime() : Infinity;
  return (g) => g.id !== game.id && new Date(g.date).getTime() < cutoff;
};

// Every completed game this season before `game`, graded against its closing line.
export const getTeamBettingTrends = async (teamId, game) => {
  const requests = [getTeamSchedule(teamId, game.season, 2)];
  if (game.seasonType === 3) requests.push(getTeamSchedule(teamId, game.season, 3));
  const schedule = (await Promise.all(requests))
    .flat()
    .filter((g) => g.status.state === 'post')
    .filter(beforeGame(game))
    .sort((a, b) => new Date(a.date) - new Date(b.date));

  const results = await runWithConcurrency(
    schedule.map((g) => async () => gradeGame(teamId, g, await getEventOdds(g.id, { final: true }))),
    4,
  );

  // A game without a line still counts toward scoring and straight-up records.
  const graded = schedule.map((g, i) => (results[i].ok ? results[i].value : gradeGame(teamId, g, null)));
  return computeTeamTrends(graded);
};

// A team's wins and losses this season before `game` (playoff games included
// once the playoffs have started), for the LINES tab.
export const getTeamResultHistory = async (teamId, game) => {
  const requests = [getTeamSchedule(teamId, game.season, 2)];
  if (game.seasonType === 3) requests.push(getTeamSchedule(teamId, game.season, 3));
  const schedule = (await Promise.all(requests)).flat();
  return teamResultHistory(schedule, teamId, game);
};

// The engine's winner / spread / total picks for a game and the lines they
// were made against: { picks, lines }, or null without lines.
// Once a game has started they're the picks and lines saved ~30 minutes before
// kickoff when this device has them, otherwise rebuilt from the feeds (the
// closing lines); before kickoff, from the current lines - the same as LINES.
export const getNflLinePicks = async (game) => {
  const started = game.status?.state !== 'pre';
  const savedPicks = started ? frozenOdds(game, PICKS_SNAPSHOT) : null;
  const savedLines = started ? frozenOdds(game, 'lines') : null;
  if (savedPicks && savedLines) return { picks: savedPicks, lines: savedLines, model: savedPicks.model || (savedPicks.winner?.rows ? '1.1' : '1.0') };
  const quiet = (p) => p.catch(() => null);
  const [odds, predictor, awayTrends, homeTrends, teamModel] = await Promise.all([
    quiet(getEventOdds(game.id, { final: started })),
    quiet(getEventPredictor(game.id)),
    quiet(getTeamBettingTrends(game.away?.teamId, game)),
    quiet(getTeamBettingTrends(game.home?.teamId, game)),
    quiet(loadTeamModel('nfl')),
  ]);
  const lines = savedLines || odds;
  if (!lines) return null;
  const picks = savedPicks || buildLinePicks({ game, odds: lines, predictor, awayTrends, homeTrends, teamModel });
  return picks ? { picks, lines, predictor } : null;
};

// The picks for a finished game and how each one did.
export const getGradedLinePicks = async (game) => {
  const found = await getNflLinePicks(game);
  if (!found) return null;
  return { ...gradeLinePicks(found.picks, game, found.lines), bets: linePickBets(found.picks, game, found.lines) };
};

// ---------- key players (QB / RB / WR) ----------

// Walks a team's leaders (most yards first) and returns up to `count` healthy
// players at `positions`, fetching athlete records only as far as needed.
const healthyLeaders = async (leaders, positions, season, count, maxChecks = 8) => {
  const found = [];
  for (const leader of leaders.slice(0, maxChecks)) {
    if (found.length >= count) break;
    // eslint-disable-next-line no-await-in-loop
    const athlete = await getCoreAthlete(leader.athleteId, season).catch(() => null);
    if (athlete && positions.includes(athlete.position) && !isUnavailable(athlete.injuryStatus)) found.push(athlete);
  }
  return found;
};

const SEASONS_BACK = 2;

// This season and last season's game logs, limited to games before `game`.
export const getRecentGames = async (athleteId, game) => {
  const seasons = Array.from({ length: SEASONS_BACK }, (_, i) => game.season - i);
  const logs = await Promise.all(
    seasons.map((season) =>
      getPlayerGameLog(athleteId, season)
        .then((log) => log.games.map((g) => ({ ...g, season })))
        .catch(() => []),
    ),
  );
  const cutoff = game.date ? new Date(game.date).getTime() : Infinity;
  const seen = new Set();
  return logs
    .flat()
    .filter((g) => g.eventId !== game.id && (!g.date || new Date(g.date).getTime() < cutoff))
    .filter((g) => (seen.has(g.eventId) ? false : seen.add(g.eventId)))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
};

// Starting QB (depth chart), the top healthy RBs and WR/TEs by yards, each
// with this and last season's game logs. TD ODDS shows the top 2 RBs and top
// 5 WR/TEs that DraftKings has a price for (TD_SHOWN), so a couple more are
// loaded to stand in for any without one.
export const RB_COUNT = 3;
export const WR_COUNT = 7;
export const TD_SHOWN = { qb: 1, rb: 2, wr: 5 };

export const getTeamPlayers = async (teamId, game) => {
  const season = game.season;
  const [leaders, starterId] = await Promise.all([
    getTeamLeaders(teamId, season).catch(() => ({ passing: [], rushing: [], receiving: [] })),
    getStartingQbId(teamId, season).catch(() => null),
  ]);

  const qbId = starterId || leaders.passing[0]?.athleteId || null;
  // The depth chart's starter, unless he's out: then the healthy QB with the most yards.
  const startingQb = async () => {
    const starter = qbId ? await getCoreAthlete(qbId, season).catch(() => null) : null;
    if (starter && !isUnavailable(starter.injuryStatus)) return starter;
    const [backup] = await healthyLeaders(
      leaders.passing.filter((l) => l.athleteId !== qbId),
      ['QB'],
      season,
      1,
    );
    return backup || null;
  };
  const [qb, rbs, wrs] = await Promise.all([
    startingQb(),
    healthyLeaders(leaders.rushing, ['RB', 'FB'], season, RB_COUNT, 10),
    // RBs share the receiving leaders, so look a little further down it for five
    healthyLeaders(leaders.receiving, ['WR', 'TE'], season, WR_COUNT, 14),
  ]);

  const withGames = (list) =>
    Promise.all(list.filter(Boolean).map(async (p) => ({ ...p, games: await getRecentGames(p.id, game) })));
  const [qbFull, rbFull, wrFull] = await Promise.all([withGames([qb]), withGames(rbs), withGames(wrs)]);
  return { qb: qbFull, rb: rbFull, wr: wrFull };
};

// Every QB / RB / WR / TE on both rosters, for the SEARCH tab.
const SEARCH_POSITIONS = ['QB', 'RB', 'FB', 'WR', 'TE'];

export const getGameSkillPlayers = async (game) => {
  const load = (side) =>
    getRoster(game[side]?.teamId)
      .then((roster) =>
        roster
          // injured-list / ruled-out players aren't listed
          .filter((p) => SEARCH_POSITIONS.includes(p.position) && !isUnavailable(p.injuryStatus))
          .map((p) => ({ ...p, teamSide: side, teamAbbr: game[side]?.team?.abbreviation })),
      )
      .catch(() => []);
  const [away, home] = await Promise.all([load('away'), load('home')]);
  return [...away, ...home];
};
