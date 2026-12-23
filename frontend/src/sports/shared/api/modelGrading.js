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
//
// Past games show what TODAY'S model makes of them (Jonathan, Dec 24): when
// the pick rules change, the whole season is picked and graded again
// (GRADES_KEYS). A pick made once its game had started is marked `late`, and
// the page says so wherever it's shown or counted: it was never a pick made in
// advance.
import { fetchJson, runWithConcurrency } from './http';
import { getScoreboard } from './espnService';
import { gradeLinePicks, linePickBets } from './picks';
import { getNflLinePicks } from './bettingService';
import {
  dayFromKey,
  dayKey,
  getEarlierGames,
  getLastSeasonFinished,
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
import { MODEL_VERSION, isOlderModel, modelOf } from './modelVersion';

// Bump a league's version when its pick rules or grading change, and move the
// old one to PREVIOUS_KEYS: the job's next run picks and grades the whole
// season again with the current model (scripts/model-picks/entry.js). Only the
// games this same model had picked before they started keep those picks. The
// old version's rows stay in the database, unused.
// (v11 / v10 / v5 / v4 / v2, Dec 24: the season regraded with model 1.5)
export const GRADES_KEYS = {
  nfl: 'gradedPicks:v11',
  nba: 'nbaGradedPicks:v10',
  mlb: 'mlbGradedPicks:v5',
  nhl: 'nhlGradedPicks:v4',
  ufc: 'ufcGradedPicks:v2',
};
// The version before: what the pages read until the job has stored the new
// one's grades (its first run after the push), so nothing goes blank.
export const PREVIOUS_KEYS = {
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
// late: made once the game had started (the season regraded, or a game the job
// never saw before its start), from what was known before it.
export const makePicks = async (lg, game) => {
  const late = game.status?.state === 'pre' ? {} : { late: true };
  if (lg === 'ufc') {
    const fight = await makeFightPicks(game); // a fight, with its eventId
    return fight && !fight.noOdds ? { ...fight, ...late, model: fight.model || MODEL_VERSION } : fight;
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
  return { ...rest, picks, ...late, model: MODEL_VERSION };
};

// A finished game graded from its picks: { winner, spread, total: 'W' | 'L' |
// 'P' | null, bets, date } (UFC: winner, rounds, method). date: when it
// started, so the season's stored grades know which season they're in.
// model, late: which model made the picks, and whether after the game had
// started (makePicks).
// (a postponed or cancelled game, 0-0 to ESPN, isn't graded: until Dec 23 its
// unders and +1.5s counted as wins)
export const gradeFromPicks = async (lg, game, found) => {
  if (!found || (lg !== 'ufc' && !isPlayed(game))) return null;
  const grade =
    lg === 'ufc'
      ? await gradeFightFromPicks(game, found)
      : {
          ...gradeLinePicks(found.picks, game, found.lines),
          bets: linePickBets(found.picks, game, found.lines),
          date: game.date || null,
        };
  if (!grade || grade.noOdds) return grade;
  return { ...grade, model: modelOf(found), ...(found.late ? { late: true } : {}) };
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

const gradesUnder = async (lg, key) => {
  const file = await fetchJson(api(`model-results/${lg}?key=${encodeURIComponent(key)}`), { ttlMs: FRESH_MS });
  return file?.key === key && file.grades ? played(lg, file.grades) : null;
};
// The dev server alone: the season regraded on this PC (run.js --preview,
// public/model-preview/, git-ignored), to look at before it goes live: every
// grade in one file, the picks in one a day.
const localFile = async (lg, name) => {
  if (process.env.NODE_ENV !== 'development') return null;
  const file = await fetchJson(`${process.env.PUBLIC_URL || ''}/model-preview/${name}.json`, { ttlMs: FRESH_MS }).catch(() => null);
  return file?.key === GRADES_KEYS[lg] ? file : null;
};
const localRegrade = async (lg) => {
  const file = await localFile(lg, lg);
  return file?.grades ? played(lg, file.grades) : null;
};
const localPicks = async (lg, game) =>
  (await localFile(lg, `${lg}/${String(game.date || '').slice(0, 10)}`))?.picks?.[game.id] || null;

// The stored grades for the league's current rules: { grades, games } or null
// (couldn't be read). pending: the job hasn't stored any under this version
// yet, so these are the version before's (or the dev server's own).
const stored = {};
const loadStoredGrades = (lg) => {
  const hit = stored[lg];
  if (hit && Date.now() - hit.at < FRESH_MS) return hit.promise;
  const promise = (async () => {
    const current = await gradesUnder(lg, GRADES_KEYS[lg]);
    if (!current || current.games) return current;
    const before = (await localRegrade(lg)) || (await gradesUnder(lg, PREVIOUS_KEYS[lg]).catch(() => null));
    return before ? { ...before, pending: true } : current;
  })().catch(() => null);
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

// A game's stored picks: { picks, lines, model, late?, updatedAt, frozen } or
// null. The requests of games asked for together are sent as one.
const queues = {};
const STORED_PICKS_MS = 60 * 1000;
const picksUnder = (lg, key, ids) =>
  fetchJson(api(`model-picks/${lg}?key=${encodeURIComponent(key)}&ids=${ids.join(',')}`), { ttlMs: STORED_PICKS_MS })
    .then((json) => json?.picks || {})
    .catch(() => ({}));
// (the version before's for the games without any, until the job has stored
// this version's: loadStoredGrades' pending)
const storedRows = async (lg, ids) => {
  const rows = await picksUnder(lg, GRADES_KEYS[lg], ids);
  const missing = ids.filter((id) => !rows[id]);
  if (!missing.length || !(await loadStoredGrades(lg))?.pending) return rows;
  return { ...(await picksUnder(lg, PREVIOUS_KEYS[lg], missing)), ...rows };
};
const flush = (lg) => {
  const queue = queues[lg];
  delete queues[lg];
  const ids = [...new Set(queue.map((q) => q.id))];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    storedRows(lg, chunk)
      .catch(() => ({}))
      .then((rows) =>
        queue
          .filter((q) => chunk.includes(q.id))
          .forEach((q) => {
            const row = rows[q.id];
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
// (The dev server also previews the current model where an older one made the
// stored picks: made here for an upcoming game until the job remakes them, and
// from the season regraded on this PC until the job has regraded it.)
const loadPicksForGame = async (lg, game) => {
  const found = await getStoredPicks(lg, game.id);
  if (process.env.NODE_ENV !== 'development') return found;
  const upcoming = game.status?.state === 'pre';
  if (!upcoming && isOlderModel(found)) {
    const file = await loadStoredGrades(lg);
    if (file?.pending) return file.grades[game.id]?.noOdds ? null : (await localPicks(lg, game)) || found;
  }
  if (found && !(upcoming && isOlderModel(found))) return found;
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

// The most recent season's finished games: for the hourly job's first run in
// an offseason, when nothing is stored yet (MLB from November until spring
// training).
export const recentSeasonGames = getLastSeasonFinished;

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
