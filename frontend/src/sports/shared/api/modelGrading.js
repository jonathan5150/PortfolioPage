// Model picks and results: every game's picks and how they graded.
//
// They're made in one place, not on each visitor's device:
// scripts/model-picks (run hourly by GitHub Actions) bundles this file, remakes
// the picks for every upcoming game each hour, freezes them the first run
// after a game starts, grades the frozen picks once it's final, and stores both
// in the site's database. The page only reads them (functions/api:
// /api/model-picks/<league> and /api/model-results/<league>), so every visitor
// sees the same picks and grades, and a frozen pick or a grade never changes.
// The dev server alone falls back to making a game's picks itself when the
// database has none yet, marked as a local preview.
import { fetchJson, runWithConcurrency } from './http';
import { getScoreboard } from './espnService';
import { gradeLinePicks, linePickBets } from './picks';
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
  isPlayed,
} from '../league/leagueApi';
import { buildLeaguePicks, restDays } from '../league/leaguePicks';
import { loadNbaScoring, scoringFor } from '../league/nbaScoring';
import { formBefore, loadTeamForm } from '../league/teamForm';
import { gradeFightFromPicks, makeFightPicks } from '../../ufc/api/ufcGrading';
import { etDay } from '../../ufc/api/ufcApi';
import { gameFacts, pickRows } from './gameReasons';
import { MODEL_VERSION, isOlderModel } from './modelVersion';

// Bump a league's version when its pick rules or grading change: picks and
// grades stored under an old version are ignored (and the hourly job makes
// the new version's, grading the season so far on its first run).
export const GRADES_KEYS = {
  nfl: 'gradedPicks:v10',
  nba: 'nbaGradedPicks:v9',
  mlb: 'mlbGradedPicks:v4',
  nhl: 'nhlGradedPicks:v3',
  ufc: 'ufcGradedPicks:v1',
};

// ---------- making picks (the hourly job) ----------

// { picks, lines } for an NBA / MLB / NHL game, from what's known now
const leagueLinePicks = async (lg, game) => {
  const started = game.status?.state !== 'pre';
  const [odds, predictor, earlier, scoringData, formData] = await Promise.all([
    getLeagueOdds(lg, game.id, { final: started }).catch(() => null),
    getLeaguePredictor(lg, game.id).catch(() => null),
    lg === 'nba' ? getEarlierGames(lg, game).catch(() => []) : [],
    lg === 'nba' ? loadNbaScoring().catch(() => null) : null,
    loadTeamForm(lg).catch(() => null),
  ]);
  if (!odds) return null;
  const rest = lg === 'nba' ? restDays(game, earlier) : null;
  const scoring = lg === 'nba' ? scoringFor(scoringData, game) : null;
  const picks = buildLeaguePicks({ lg, game, odds, predictor, rest, scoring, form: formBefore(lg, formData, game) });
  return picks ? { picks, lines: odds, predictor } : null;
};

// A game's picks and the lines they were made against: { picks, lines }
// (a UFC fight's lines are its odds; { noOdds: true } when ESPN has none), or
// null when there's nothing to pick from yet.
// Stamped with the betting model's version (modelVersion.js); every pick
// carries its reason rows (gameReasons.js: the history first, then the model's).
export const makePicks = async (lg, game) => {
  if (lg === 'ufc') {
    const fight = await makeFightPicks(game); // a fight, with its eventId
    return fight && !fight.noOdds ? { ...fight, model: fight.model || MODEL_VERSION } : fight;
  }
  const found = await (lg === 'nfl' ? getNflLinePicks(game) : leagueLinePicks(lg, game));
  if (!found) return found;
  const { predictor = null, ...rest } = found;
  if (rest.model) return rest; // a saved copy, made earlier
  const facts = await gameFacts(lg, game, { grader: graderFor(lg) }).catch(() => null);
  const picks = {};
  Object.entries(rest.picks || {}).forEach(([key, pick]) => {
    picks[key] = pick ? { ...pick, rows: pickRows(lg, game, facts, pick, rest.lines, predictor) } : pick;
  });
  return { ...rest, picks, model: MODEL_VERSION };
};

// A finished game graded from its picks: { winner, spread, total: 'W' | 'L' |
// 'P' | null, bets, date } (UFC: winner, rounds, method). date: when it
// started, so the season's stored grades know which season they're in.
// (a postponed or cancelled game, 0-0 to ESPN, isn't graded: until Dec 23 its
// unders and +1.5s counted as wins)
export const gradeFromPicks = async (lg, game, found) => {
  if (!found || (lg !== 'ufc' && !isPlayed(game))) return null;
  if (lg === 'ufc') return gradeFightFromPicks(game, found);
  return {
    ...gradeLinePicks(found.picks, game, found.lines),
    bets: linePickBets(found.picks, game, found.lines),
    date: game.date || null,
  };
};

// A finished game's picks made now and graded at once (the job's first run,
// for games that finished before it saw them; the backtests).
export const gradeGame = async (lg, game) => gradeFromPicks(lg, game, await makePicks(lg, game));

// ---------- reading them (the page) ----------

const api = (path) => `${process.env.PUBLIC_URL || ''}/api/${path}`;
const FRESH_MS = 5 * 60 * 1000; // re-read the stored grades after this long

// Stored grades without the postponed games graded before Dec 23 as 0-0
// finals: a moneyline push, which can't happen in these three sports.
const NO_TIES = ['nba', 'mlb', 'nhl'];
const played = (lg, grades) => {
  const kept = NO_TIES.includes(lg) ? Object.fromEntries(Object.entries(grades).filter(([, g]) => g.winner !== 'P')) : grades;
  return { grades: kept, games: Object.keys(kept).length };
};

// The stored grades for the league's current rules: { grades, games } or null.
const stored = {};
const loadStoredGrades = (lg) => {
  const hit = stored[lg];
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.promise;
  const key = GRADES_KEYS[lg];
  const promise = fetchJson(api(`model-results/${lg}?key=${encodeURIComponent(key)}`), { ttlMs: FRESH_MS })
    .then((file) => (file?.key === key && file.grades ? played(lg, file.grades) : null))
    .catch(() => null);
  stored[lg] = { at: Date.now(), promise };
  return promise;
};

// { games } for the stored grades (shown under SEASON TO DATE), or null
export const storedGradesInfo = async (lg) => {
  const file = await loadStoredGrades(lg);
  return file ? { games: file.games } : null;
};

// A finished game's grade: the stored one, or, until the job has stored it
// (GitHub runs the "hourly" job only every 6-18 hours), graded here the moment
// ESPN calls the game final (state 'post', the job's own test), from its
// stored picks with the same gradeFromPicks the job uses, so it's the grade
// the job will store (Dec 17: finished NBA games used to wait for the job).
// null when there are no stored picks, or the game object has no final score
// to grade from (a bare { id, status }). A fight ESPN had no odds for comes
// back as { noOdds: true }.
const graders = {};
const gradedHere = new Map(); // `${lg}:${id}` -> promise of a grade made here
const isScore = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
// what a grade needs: both scores (a fight: its card, for the result)
const hasFinalScore = (lg, game) =>
  lg === 'ufc' ? Boolean(game.eventId) : isScore(game.away?.score) && isScore(game.home?.score);
const gradeHere = (lg, game) => {
  const key = `${lg}:${game.id}`;
  if (!gradedHere.has(key)) {
    const promise = getStoredPicks(lg, game.id)
      .then((found) => (found ? gradeFromPicks(lg, game, found) : null))
      .catch(() => null);
    gradedHere.set(key, promise);
    // nothing to grade from yet: ask again next time
    promise.then((g) => {
      if (!g) gradedHere.delete(key);
    });
  }
  return gradedHere.get(key);
};
export const graderFor = (lg) => {
  if (!graders[lg]) {
    graders[lg] = async (game) => {
      const finished = game.status?.state === 'post' || !game.status;
      if (!finished) return null;
      const saved = (await loadStoredGrades(lg))?.grades[game.id];
      if (saved) return saved;
      if (game.status?.state !== 'post' || !hasFinalScore(lg, game)) return null;
      return gradeHere(lg, game);
    };
  }
  return graders[lg];
};

// A game's stored picks: { picks, lines, updatedAt, frozen } or null. The
// requests of games asked for together are sent as one.
const queues = {};
const STORED_PICKS_MS = 60 * 1000;
const flush = (lg) => {
  const queue = queues[lg];
  delete queues[lg];
  const ids = [...new Set(queue.map((q) => q.id))];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    const url = api(`model-picks/${lg}?key=${encodeURIComponent(GRADES_KEYS[lg])}&ids=${chunk.join(',')}`);
    fetchJson(url, { ttlMs: STORED_PICKS_MS })
      .catch(() => null)
      .then((json) =>
        queue
          .filter((q) => chunk.includes(q.id))
          .forEach((q) => {
            const row = json?.picks?.[q.id];
            q.resolve(
              row?.picks
                ? { ...row.picks, updatedAt: row.updatedAt || null, frozen: Boolean(row.frozenAt) }
                : null,
            );
          }),
      );
  }
};
export const getStoredPicks = (lg, gameId) =>
  new Promise((resolve) => {
    if (!queues[lg]) {
      queues[lg] = [];
      setTimeout(() => flush(lg), 30);
    }
    queues[lg].push({ id: String(gameId), resolve });
  });

// What a game card shows: the stored picks; on the dev server only, when the
// database has none yet, picks made here and marked { local: true }.
// Kept for a minute, so a game's LINES opens at once on picks loaded in the
// background (the pages' useBackgroundPrefetch asks for every game's together).
const picksMemo = new Map(); // `${lg}:${id}:${state}` -> { at, promise }
// (The dev server also previews the current model on an upcoming game whose
// stored picks an older model made, until the job remakes them.)
const loadPicksForGame = async (lg, game) => {
  const found = await getStoredPicks(lg, game.id);
  if (process.env.NODE_ENV !== 'development') return found;
  if (found && !(isOlderModel(found) && game.status?.state === 'pre')) return found;
  const local = await makePicks(lg, game).catch(() => null);
  return local && !local.noOdds ? { ...local, local: true } : found;
};
export const picksForGame = (lg, game) => {
  const key = `${lg}:${game.id}:${game.status?.state}`;
  const hit = picksMemo.get(key);
  if (hit && Date.now() - hit.at < STORED_PICKS_MS) return hit.promise;
  const promise = loadPicksForGame(lg, game);
  picksMemo.set(key, { at: Date.now(), promise });
  promise.catch(() => picksMemo.delete(key));
  return promise;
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
// scoreboards): for the hourly job's first run in an offseason, when nothing is stored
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
    .filter((g) => g.status?.state === 'post' && isPlayed(g) && g.seasonType !== 1 && !seen.has(g.id) && seen.add(g.id));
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

// The season's graded games for SEASON TO DATE, straight from the stored
// grades (as stubs: id, date, finished; the grader answers them). Games that
// finished within the last hour may not be in yet: the hourly job grades them.
// In an offseason (MLB from November) it's the season just finished, marked
// lastSeason so the panel says so; once the next season starts, only its games.
const storedSeason = (lg) => async () => {
  const file = await loadStoredGrades(lg);
  const season = await currentSeason(lg).catch(() => ({ start: null, started: true }));
  const dayOf = (g) => (g.date ? dayKey(new Date(g.date)) : null);
  let entries = file ? Object.entries(file.grades).filter(([, g]) => g.date && !g.noOdds) : [];
  let lastSeason = false;
  if (season.start) {
    const thisSeason = entries.filter(([, g]) => dayOf(g) >= season.start);
    if (season.started || thisSeason.length) entries = thisSeason;
    else lastSeason = entries.length > 0;
  }
  const games = entries.map(([id, g]) => ({ id, date: g.date, status: { state: 'post' } }));
  games.lastSeason = lastSeason;
  return games;
};

// UFC: this year's graded fights
const storedYearFights = async () => {
  const file = await loadStoredGrades('ufc');
  const year = String(new Date().getFullYear());
  return file
    ? Object.entries(file.grades)
        .filter(([, g]) => g.date && !g.noOdds && etDay(g.date).startsWith(year))
        .map(([id, g]) => ({ id, date: g.date, status: { state: 'post' } }))
    : [];
};

// a stable loader per league (the model results panel keys on it)
const seasonLoaders = {};
export const seasonLoaderFor = (lg) => {
  if (!seasonLoaders[lg]) seasonLoaders[lg] = lg === 'ufc' ? storedYearFights : storedSeason(lg);
  return seasonLoaders[lg];
};
