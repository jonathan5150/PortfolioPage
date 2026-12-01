// Model results: how each league's pick engine graded on finished games, and
// the picks for any game (finished, live or upcoming) as tickets.
//
// No React or styles here: scripts/model-results/precompute.js bundles this
// file at build time to grade the season's finished games ahead of time and
// writes them to /model-results/<league>.json; the site's database keeps every
// graded game (functions/api: /api/model-results/<league>, which also takes in
// each new build's file). The page reads the stored grades the first time it
// needs one and only grades games newer than them itself.
import { readPreference, writePreference } from '../hooks/usePersistentState';
import { fetchJson, runWithConcurrency } from './http';
import { getScoreboard } from './espnService';
import { gradeLinePicks, linePickBets, linePickTickets } from './picks';
import { getNflLinePicks } from './bettingService';
import {
  dayFromKey,
  dayKey,
  getDayGames,
  getEarlierGames,
  getLeagueOdds,
  getLeaguePredictor,
  getSeasonDays,
  getSeasonFinished,
} from '../league/leagueApi';
import { buildLeaguePicks, restDays } from '../league/leaguePicks';
import { loadNbaScoring, scoringFor } from '../league/nbaScoring';

// Bump a league's version when its pick rules or grading change: saved grades
// (this device's localStorage and the precomputed files) under an old version
// are ignored.
export const GRADES_KEYS = {
  nfl: 'gradedPicks:v9',
  nba: 'nbaGradedPicks:v8',
  mlb: 'mlbGradedPicks:v3',
  nhl: 'nhlGradedPicks:v2',
};

// ---------- the picks behind each league's grades ----------

// { picks, lines } for an NBA / MLB / NHL game, from what was known before it started
const leagueLinePicks = async (lg, game) => {
  const started = game.status?.state !== 'pre';
  const [odds, predictor, earlier, scoringData] = await Promise.all([
    getLeagueOdds(lg, game.id, { final: started }).catch(() => null),
    getLeaguePredictor(lg, game.id).catch(() => null),
    lg === 'nba' ? getEarlierGames(lg, game).catch(() => []) : [],
    lg === 'nba' ? loadNbaScoring().catch(() => null) : null,
  ]);
  if (!odds) return null;
  const rest = lg === 'nba' ? restDays(game, earlier) : null;
  const scoring = lg === 'nba' ? scoringFor(scoringData, game) : null;
  const picks = buildLeaguePicks({ lg, game, odds, predictor, rest, scoring });
  return picks ? { picks, lines: odds } : null;
};

const linePicksFor = (lg, game) => (lg === 'nfl' ? getNflLinePicks(game) : leagueLinePicks(lg, game));

// A finished game's grades: { winner, spread, total: 'W' | 'L' | 'P' | null,
// bets, date } (date: when it started, so stored grades know how far they go)
export const gradeGame = async (lg, game) => {
  const found = await linePicksFor(lg, game);
  if (!found) return null;
  return {
    ...gradeLinePicks(found.picks, game, found.lines),
    bets: linePickBets(found.picks, game, found.lines),
    date: game.date || null,
  };
};

// Any game's picks as tickets ({ key, label, price, result, bet }); result is
// null until the game is final.
export const gameTickets = async (lg, game) => {
  const found = await linePicksFor(lg, game);
  return found ? linePickTickets(found.picks, game, found.lines) : [];
};

// ---------- cached grading ----------

// The stored grades for the league's current rules: from the site's database,
// else the build's file. { grades, builtAt, source: 'database' | 'build' } or null.
const usable = (file, key) => file?.key === key && file.grades && Object.keys(file.grades).length > 0;
const precomputed = {};
const loadPrecomputed = (lg) => {
  if (!precomputed[lg]) {
    const key = GRADES_KEYS[lg];
    const base = process.env.PUBLIC_URL || '';
    const from = (url, source) =>
      fetchJson(url, { ttlMs: 10 * 60 * 1000 })
        .then((file) => (usable(file, key) ? { grades: file.grades, builtAt: file.builtAt || null, source } : null))
        .catch(() => null);
    precomputed[lg] = from(`${base}/api/model-results/${lg}?key=${encodeURIComponent(key)}`, 'database').then(
      (stored) => stored || from(`${base}/model-results/${lg}.json`, 'build'),
    );
  }
  return precomputed[lg];
};

// { games, builtAt, source } for the stored grades, or null without them
export const precomputedInfo = async (lg) => {
  const file = await loadPrecomputed(lg);
  return file ? { games: Object.keys(file.grades).length, builtAt: file.builtAt, source: file.source } : null;
};

// Grade one game, remembering the result under `key` in localStorage. With a
// league, the build's precomputed grades are checked before grading.
export const cachedGrader =
  (key, grade, lg = null) =>
  async (game) => {
    const saved = readPreference(key, {});
    if (saved[game.id]) return saved[game.id];
    if (lg && game.status?.state === 'post') {
      const ready = (await loadPrecomputed(lg))?.grades[game.id];
      if (ready) return ready;
    }
    const grades = await grade(game);
    if (grades) writePreference(key, { ...readPreference(key, {}), [game.id]: grades });
    return grades;
  };

const graders = {};
export const graderFor = (lg) => {
  if (!graders[lg]) graders[lg] = cachedGrader(GRADES_KEYS[lg], (game) => gradeGame(lg, game), lg);
  return graders[lg];
};

// A game's tickets: finished games come from their (cached) grades, so the
// bets panel and the model results always agree.
export const ticketsFor = async (lg, game) => {
  if (game.status?.state === 'post') return (await graderFor(lg)(game))?.bets || [];
  return gameTickets(lg, game);
};

// ---------- the season's finished games ----------

const REGULAR_SEASON_WEEKS = 18;

// Every finished NFL game of the current season so far (regular season, plus
// the playoffs once they've started).
const nflSeasonGames = async () => {
  const current = await getScoreboard();
  const { season, seasonType, week } = current;
  const weeks = [];
  const regularThrough = seasonType === 3 ? REGULAR_SEASON_WEEKS : seasonType === 2 ? week : 0;
  for (let w = 1; w <= regularThrough; w += 1) weeks.push({ season, seasonType: 2, week: w });
  if (seasonType === 3) for (let w = 1; w <= week; w += 1) weeks.push({ season, seasonType: 3, week: w });
  const boards = await runWithConcurrency(
    weeks.map((params) => () => getScoreboard(params)),
    3,
  );
  const seen = new Set();
  return boards
    .flatMap((b) => (b.ok ? b.value.events : []))
    .filter((g) => g.status?.state === 'post' && !seen.has(g.id) && seen.add(g.id));
};

// Every finished game of the season, straight from ESPN (slow: a scoreboard
// for every week or game day). The backtest collector uses this.
export const espnSeasonGames = (lg) => (lg === 'nfl' ? nflSeasonGames() : getSeasonFinished(lg));

// The most recent season's finished games by date (the last 330 days of
// scoreboards): for the build's grader in an offseason, when nothing is stored
// yet (MLB from November until spring training).
export const recentSeasonGames = async (lg) => {
  const keys = [];
  const d = new Date();
  d.setDate(d.getDate() - 330);
  for (; d <= new Date(); d.setDate(d.getDate() + 1)) keys.push(dayKey(d));
  const days = await runWithConcurrency(
    keys.map((k) => () => getDayGames(lg, k)),
    4,
  );
  const seen = new Set();
  return days
    .flatMap((r) => (r.ok ? r.value : []))
    .filter((g) => g.status?.state === 'post' && g.seasonType !== 1 && !seen.has(g.id) && seen.add(g.id));
};

// NFL: only the weeks that can have games after `since` (from the current
// week back to the first one that started before it)
const nflGamesSince = async (since) => {
  const current = await getScoreboard();
  const games = [...current.events];
  const cutoff = new Date(since).getTime();
  let { seasonType, week } = current;
  const startedBefore = (events) => events.some((g) => new Date(g.date).getTime() < cutoff);
  let events = current.events;
  // walk back a week at a time (into the regular season from the playoffs)
  for (let i = 0; i < 25 && !startedBefore(events); i += 1) {
    if (week > 1) week -= 1;
    else if (seasonType === 3) {
      seasonType = 2;
      week = REGULAR_SEASON_WEEKS;
    } else break;
    // eslint-disable-next-line no-await-in-loop
    const board = await getScoreboard({ season: current.season, seasonType, week }).catch(() => null);
    events = board?.events || [];
    games.push(...events);
  }
  return games.filter((g) => g.status?.state === 'post');
};

// When the league's current season starts (YYYYMMDD, a day early so no time
// zone loses a game) and whether it has started: the NFL's from its
// scoreboard's season (August 1), the others from ESPN's game days (in an
// offseason those are next season's).
const currentSeason = async (lg) => {
  if (lg === 'nfl') {
    const board = await getScoreboard();
    return { start: `${board.season}0731`, started: true };
  }
  const days = await getSeasonDays(lg);
  if (!days.length) return { start: null, started: true };
  const first = dayFromKey(days[0]);
  first.setDate(first.getDate() - 1);
  return { start: dayKey(first), started: days[0] <= dayKey(new Date()) };
};

// The season's finished games for SEASON TO DATE. With stored grades, the
// stored games stand in as stubs (id, date, finished: the grader answers them
// from the stored grades) and ESPN is only asked for the days since the latest
// one, so the record is there at once. Without them, the whole season from ESPN.
// In an offseason (MLB from November) it's the season just finished, marked
// lastSeason so the panel says so; once the next season starts, only its games.
const storedFirst = (lg) => async () => {
  const stored = await loadPrecomputed(lg);
  const season = await currentSeason(lg).catch(() => ({ start: null, started: true }));
  const dayOf = (g) => (g.date ? dayKey(new Date(g.date)) : null);
  let entries = stored ? Object.entries(stored.grades).filter(([, g]) => g.date) : [];
  let lastSeason = false;
  if (season.start) {
    const thisSeason = entries.filter(([, g]) => dayOf(g) >= season.start);
    if (season.started || thisSeason.length) entries = thisSeason;
    else lastSeason = entries.length > 0;
  }
  if (!entries.length) return season.started ? espnSeasonGames(lg) : [];
  const latest = entries.map(([, g]) => g.date).sort().pop();
  const byId = new Map(entries.map(([id, g]) => [id, { id, date: g.date, status: { state: 'post' } }]));
  if (!lastSeason) {
    // a day and a half back, so no time zone can make it skip a game day
    const since = new Date(new Date(latest).getTime() - 36 * 3600 * 1000);
    const recent = await (lg === 'nfl'
      ? nflGamesSince(since)
      : getSeasonFinished(lg, { fromDay: dayKey(since) })
    ).catch(() => []);
    recent.forEach((g) => byId.set(g.id, g));
  }
  const games = [...byId.values()];
  games.lastSeason = lastSeason;
  return games;
};

// a stable loader per league (the model results panel keys on it)
const seasonLoaders = {};
export const seasonLoaderFor = (lg) => {
  if (!seasonLoaders[lg]) seasonLoaders[lg] = storedFirst(lg);
  return seasonLoaders[lg];
};
