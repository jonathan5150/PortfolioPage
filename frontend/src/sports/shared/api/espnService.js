// ESPN data access. Components never call fetch() directly; they call these functions.
import { fetchJson, runWithConcurrency } from './http';
import { espnUrls } from './endpoints';
import {
  parseTeamsResponse,
  parseScoreboard,
  parseSummary,
  parseRoster,
  parseGameLog,
  parseTeamStatsByTeam,
  parseStandings,
  parseTeamSchedule,
  parseStartingQb,
  parseTeamLeaders,
  parseCoreAthlete,
} from './espnParsers';

const MINUTE = 60 * 1000;

export const SKILL_POSITIONS = ['QB', 'RB', 'FB', 'WR', 'TE'];

export const getTeams = async () => parseTeamsResponse(await fetchJson(espnUrls.teams(), { ttlMs: 60 * MINUTE }));

// live=true skips the cache so polling always sees fresh scores.
export const getScoreboard = async (params = {}, { live = false } = {}) =>
  parseScoreboard(await fetchJson(espnUrls.scoreboard(params), { ttlMs: live ? 0 : 30 * 1000 }));

// A finished game's box score never changes, so it's kept for hours (and its
// parsed copy kept too, so an opened game can show it on its very first frame).
const finishedSummaries = new Map();
export const peekGameSummary = (eventId) => finishedSummaries.get(eventId);
export const getGameSummary = async (eventId, { live = false, final = false } = {}) => {
  const summary = parseSummary(
    await fetchJson(espnUrls.summary(eventId), { ttlMs: live ? 0 : final ? 12 * 60 * MINUTE : 5 * MINUTE }),
  );
  if (final) finishedSummaries.set(eventId, summary);
  return summary;
};

export const getTeamSchedule = async (teamId, season, seasonType = 2) =>
  parseTeamSchedule(
    await fetchJson(espnUrls.teamSchedule(teamId, season, seasonType), { ttlMs: 5 * MINUTE })
  );

export const getTeamLeaders = async (teamId, season) =>
  parseTeamLeaders(await fetchJson(espnUrls.teamLeaders(teamId, season), { ttlMs: 30 * MINUTE }));

export const getCoreAthlete = async (athleteId, season) =>
  parseCoreAthlete(await fetchJson(espnUrls.coreAthlete(athleteId, season), { ttlMs: 30 * MINUTE }));

// Out, IR, doubtful, suspended or PUP -> not expected to play.
export const isUnavailable = (injuryStatus) =>
  /out|reserve|doubtful|suspen|pup|physically|non-football/i.test(injuryStatus || '');

export const getStartingQbId = async (teamId, season) =>
  parseStartingQb(await fetchJson(espnUrls.depthChart(teamId, season), { ttlMs: 30 * MINUTE }));

// The QB a team is expected to start (depth chart first), with his season
// passing: the pre-game card's QB. The scoreboard's passing leader can be a
// QB who has since left or been benched. null if there's no depth chart.
export const getStartingQb = async (teamId, season) => {
  const id = await getStartingQbId(teamId, season);
  if (!id) return null;
  const [athlete, log] = await Promise.all([
    getCoreAthlete(id, season).catch(() => null),
    // eslint-disable-next-line no-use-before-define
    getPlayerGameLog(id, season).catch(() => null),
  ]);
  if (!athlete) return null;
  // eslint-disable-next-line no-use-before-define
  const line = log ? seasonLineFromGameLog(athlete, log) : null;
  return {
    id,
    name: athlete.name,
    passing: line && line.passing.attempts > 0 ? line.passing : null,
  };
};

export const getRoster = async (teamId) =>
  parseRoster(await fetchJson(espnUrls.roster(teamId), { ttlMs: 30 * MINUTE }));

export const getPlayerGameLog = async (athleteId, season) =>
  parseGameLog(await fetchJson(espnUrls.athleteGameLog(athleteId, season), { ttlMs: 10 * MINUTE }));

export const getTeamStatsByTeam = async (season, seasonType = 2) =>
  parseTeamStatsByTeam(await fetchJson(espnUrls.teamStatsByTeam({ season, seasonType }), { ttlMs: 30 * MINUTE }));

export const getStandings = async (season) =>
  parseStandings(await fetchJson(espnUrls.standings(season), { ttlMs: 30 * MINUTE }));

// ---------- Player season stats built from ESPN game logs ----------

const sumGames = (games, name) => games.reduce((total, g) => total + (g.stats[name] ?? 0), 0);

// Converts an ESPN game log into the same shape nflverse rows use, so the UI
// doesn't care which source produced the numbers.
export const seasonLineFromGameLog = (player, gameLog) => {
  const regularGames = gameLog.games.filter((g) => !g.isPostseason);
  const t = gameLog.seasonTotals;
  const pick = (name) => (t && t[name] !== null && t[name] !== undefined ? t[name] : sumGames(regularGames, name));

  return {
    id: player.id,
    name: player.name,
    position: player.position,
    team: player.teamAbbr,
    games: regularGames.length,
    passing: {
      completions: pick('completions'),
      attempts: pick('passingAttempts'),
      yards: pick('passingYards'),
      touchdowns: pick('passingTouchdowns'),
      interceptions: pick('interceptions'),
      sacks: pick('sacks'),
    },
    rushing: {
      attempts: pick('rushingAttempts'),
      yards: pick('rushingYards'),
      touchdowns: pick('rushingTouchdowns'),
    },
    receiving: {
      receptions: pick('receptions'),
      targets: pick('receivingTargets'),
      yards: pick('receivingYards'),
      touchdowns: pick('receivingTouchdowns'),
    },
    fumblesLost: pick('fumblesLost'),
  };
};

export const getTeamSkillPlayerSeasonStats = async (team, season) => {
  const roster = await getRoster(team.id);
  const skillPlayers = roster
    .filter((p) => SKILL_POSITIONS.includes(p.position))
    .map((p) => ({ ...p, teamAbbr: team.abbreviation }));

  const results = await runWithConcurrency(
    skillPlayers.map((player) => async () => {
      const log = await getPlayerGameLog(player.id, season);
      return seasonLineFromGameLog(player, log);
    }),
    6
  );

  return results.filter((r) => r.ok && r.value.games > 0).map((r) => r.value);
};
