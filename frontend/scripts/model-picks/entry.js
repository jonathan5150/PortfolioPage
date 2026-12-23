/* global globalThis */
// Bundled and run by run.js: the hourly pass over one league, with the app's
// own pick and grading code (src/sports/shared/api/modelGrading.js).
//
// For each game in the window (recent and upcoming; the whole season so far
// on a league's first run under a new rules version):
//   - not started: (re)make its picks and store them, unless they're frozen
//   - started: freeze the stored picks (the last ones made before it started);
//     a game it never saw before it started gets picks made now (from the
//     closing lines), marked `late` and frozen at once
//   - final: grade the frozen picks and store the grade (once, forever)
// That first run is how the season is regraded when the rules change: every
// finished game is picked again by today's model, except those today's model
// had already picked before they started (alreadyPicked).
// db is { query(sql, params) -> rows } (D1's HTTP API, see run.js), or null
// for a dry run that changes nothing.
import './shim';
import {
  GRADES_KEYS,
  PREVIOUS_KEYS,
  makePicks,
  gradeFromPicks,
  espnSeasonGames,
  recentSeasonGames,
} from '../../src/sports/shared/api/modelGrading';
import { MODEL_HISTORY, MODEL_VERSION, modelOf } from '../../src/sports/shared/api/modelVersion';
import { getScoreboard } from '../../src/sports/shared/api/espnService';
import { dayKey, getDayGames } from '../../src/sports/shared/league/leagueApi';
import { currentCardFights, ufcYearFights } from '../../src/sports/ufc/api/ufcGrading';
import { etDay } from '../../src/sports/ufc/api/ufcApi';
import { fetchJson, runWithConcurrency } from '../../src/sports/shared/api/http';

const DAY = 24 * 3600 * 1000;
const MAX_PARAMS = 100; // D1 takes up to 100 bound values in one statement
const PICK_ROWS = 4; // a game's picks are a few KB of JSON: a few games per statement

// ---------- which games ----------

// recent and upcoming games: the current NFL week and the ones either side; the
// other leagues' last two days, today and tomorrow; this UFC card and the
// last week's cards
const windowGames = async (lg) => {
  if (lg === 'nfl') {
    const current = await getScoreboard();
    const games = [...current.events];
    const { season, seasonType, week } = current;
    const prev = week > 1 ? { season, seasonType, week: week - 1 } : seasonType === 3 ? { season, seasonType: 2, week: 18 } : null;
    // next week's games too, so their picks are up before ESPN moves on to that week
    const next = seasonType === 2 && week < 18 ? { season, seasonType, week: week + 1 } : null;
    const more = await Promise.all([prev, next].filter(Boolean).map((p) => getScoreboard(p).catch(() => ({ events: [] }))));
    more.forEach((b) => games.push(...b.events));
    return games;
  }
  if (lg === 'ufc') {
    const [card, recent] = await Promise.all([
      currentCardFights(),
      ufcYearFights({ fromDay: etDay(new Date(Date.now() - 8 * DAY).toISOString()) }).catch(() => []),
    ]);
    return [...card, ...recent];
  }
  const keys = [-2, -1, 0, 1].map((d) => dayKey(new Date(Date.now() + d * DAY)));
  const days = await runWithConcurrency(
    keys.map((k) => () => getDayGames(lg, k)),
    2,
  );
  return days.flatMap((r) => (r.ok ? r.value : []));
};

// every finished game of the season so far (in an offseason, the season just
// finished; UFC: the year so far)
const seasonGames = async (lg) => {
  if (lg === 'ufc') return ufcYearFights();
  const games = await espnSeasonGames(lg);
  return games.length || lg === 'nfl' ? games : recentSeasonGames(lg);
};

// Regrading a season: the started games today's model had really picked before
// they started, under the rules version before (read through the site, like
// the grades): id -> { found, at, frozenAt }. They keep those picks. A failed
// request throws, so the league waits for the next run instead of losing them.
const CURRENT_SINCE = Date.parse(MODEL_HISTORY[MODEL_HISTORY.length - 1].from);
const IDS_AT_ONCE = 50; // the most /api/model-picks takes
export const alreadyPicked = async (lg, games) => {
  const startOf = new Map(
    games
      .filter((g) => g.status?.state !== 'pre' && Date.parse(g.date) >= CURRENT_SINCE)
      .map((g) => [String(g.id), Date.parse(g.date)]),
  );
  const ids = [...startOf.keys()];
  const kept = new Map();
  for (let i = 0; i < ids.length; i += IDS_AT_ONCE) {
    const part = ids.slice(i, i + IDS_AT_ONCE).join(',');
    // eslint-disable-next-line no-await-in-loop
    const json = await fetchJson(`/api/model-picks/${lg}?key=${encodeURIComponent(PREVIOUS_KEYS[lg])}&ids=${part}`);
    Object.entries(json?.picks || {}).forEach(([id, row]) => {
      const mine = modelOf(row.picks) === MODEL_VERSION && !row.picks.late;
      if (mine && row.updatedAt && row.updatedAt < startOf.get(id)) {
        kept.set(id, { found: row.picks, at: row.updatedAt, frozenAt: row.frozenAt || null });
      }
    });
  }
  return kept;
};

// ---------- the database ----------

// rows split so each statement stays within D1's bound values (reserved: the
// statement's other values, like the grades key)
const chunks = (rows, perRow, reserved = 0, maxRows = Infinity) => {
  const size = Math.max(1, Math.min(maxRows, Math.floor((MAX_PARAMS - reserved) / perRow)));
  const out = [];
  for (let i = 0; i < rows.length; i += size) out.push(rows.slice(i, i + size));
  return out;
};
const valuesOf = (rows, perRow) => rows.map(() => `(${new Array(perRow).fill('?').join(', ')})`).join(', ');

const store = (db, key, lg, dry) => ({
  // game_id -> 'open' | 'frozen'; and the graded game ids
  async state() {
    if (!db) return { picks: new Map(), graded: new Set() };
    const [picks, graded] = await Promise.all([
      db.query('SELECT game_id, frozen_at FROM model_picks WHERE grades_key = ?', [key]),
      db.query('SELECT game_id FROM model_grades WHERE grades_key = ?', [key]),
    ]);
    return {
      picks: new Map(picks.map((r) => [r.game_id, r.frozen_at ? 'frozen' : 'open'])),
      graded: new Set(graded.map((r) => r.game_id)),
    };
  },
  // stored picks ({ picks, lines }) for some games
  async picksOf(ids) {
    const out = new Map();
    if (!db || dry) return out;
    for (const part of chunks(ids, 1, 1)) {
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.query(
        `SELECT game_id, picks FROM model_picks WHERE grades_key = ? AND game_id IN (${part.map(() => '?').join(', ')})`,
        [key, ...part],
      );
      rows.forEach((r) => out.set(r.game_id, JSON.parse(r.picks)));
    }
    return out;
  },
  // picks made before a game: replace the stored ones unless they're frozen
  async upsertOpen(rows) {
    if (!db || dry) return;
    for (const part of chunks(rows, 6, 0, PICK_ROWS)) {
      // eslint-disable-next-line no-await-in-loop
      await db.query(
        `INSERT INTO model_picks (grades_key, game_id, league, game_date, picks, updated_at) VALUES ${valuesOf(part, 6)}
         ON CONFLICT (grades_key, game_id) DO UPDATE SET picks = excluded.picks, updated_at = excluded.updated_at,
         game_date = excluded.game_date WHERE model_picks.frozen_at IS NULL`,
        part.flatMap((r) => [key, r.id, lg, r.date, JSON.stringify(r.found), r.at]),
      );
    }
  },
  // picks made after a game started (it was never seen before), or kept from
  // the rules version before: stored frozen
  async insertFrozen(rows) {
    if (!db || dry) return;
    for (const part of chunks(rows, 7, 0, PICK_ROWS)) {
      // eslint-disable-next-line no-await-in-loop
      await db.query(
        `INSERT INTO model_picks (grades_key, game_id, league, game_date, picks, updated_at, frozen_at) VALUES ${valuesOf(part, 7)}
         ON CONFLICT (grades_key, game_id) DO NOTHING`,
        part.flatMap((r) => [key, r.id, lg, r.date, JSON.stringify(r.found), r.at, r.frozenAt || r.at]),
      );
    }
  },
  async freeze(ids, at) {
    if (!db || dry) return;
    for (const part of chunks(ids, 1, 2)) {
      // eslint-disable-next-line no-await-in-loop
      await db.query(
        `UPDATE model_picks SET frozen_at = ? WHERE grades_key = ? AND frozen_at IS NULL AND game_id IN (${part.map(() => '?').join(', ')})`,
        [at, key, ...part],
      );
    }
  },
  async insertGrades(rows) {
    if (!db || dry) return;
    for (const part of chunks(rows, 6)) {
      // eslint-disable-next-line no-await-in-loop
      await db.query(
        `INSERT OR IGNORE INTO model_grades (grades_key, game_id, league, game_date, grade, graded_at) VALUES ${valuesOf(part, 6)}`,
        part.flatMap((r) => [key, r.id, lg, r.grade.date ? String(r.grade.date).slice(0, 30) : null, JSON.stringify(r.grade), r.at]),
      );
    }
  },
});

// ---------- one league ----------

export const runLeague = async (lg, { db = null, dry = false, backfill = false, deadline = Infinity, log = () => {} }) => {
  const key = GRADES_KEYS[lg];
  const st = store(db, key, lg, dry);
  const { picks: stored, graded } = await st.state();
  const firstRun = graded.size === 0;
  let games = await windowGames(lg).catch((e) => {
    log(`${lg}: couldn't list recent games (${e.message})`);
    return [];
  });
  if (firstRun || backfill) {
    const season = await seasonGames(lg).catch((e) => {
      log(`${lg}: couldn't list the season (${e.message})`);
      return [];
    });
    log(`${lg}: ${firstRun ? 'first run under ' : 'backfill of '}${key}: ${season.length} finished games`);
    games = [...games, ...season];
  }
  const seen = new Set();
  games = games.filter((g) => g?.id && !seen.has(String(g.id)) && seen.add(String(g.id)));
  const kept = firstRun ? await alreadyPicked(lg, games) : new Map();

  const now = Date.now();
  const open = []; // { id, date, found, at }
  const lateFrozen = []; // the same, and frozenAt
  const toFreeze = [];
  const toGrade = []; // games to grade
  const made = new Map(); // id -> found (made this run)
  let skipped = 0;
  const counts = { made: 0, unchanged: 0, noLines: 0 };

  await runWithConcurrency(
    games.map((game) => async () => {
      const id = String(game.id);
      const state = game.status?.state;
      if (Date.now() > deadline) {
        skipped += 1;
        return;
      }
      if (state === 'pre') {
        if (stored.get(id) === 'frozen') return;
        const found = await makePicks(lg, game).catch(() => null);
        if (!found || found.noOdds) {
          counts.noLines += 1;
          return;
        }
        open.push({ id, date: game.date || null, found, at: now });
        counts.made += 1;
        return;
      }
      // started (in progress or final)
      if (stored.get(id) === 'open') toFreeze.push(id);
      else if (!stored.has(id) && !graded.has(id)) {
        const real = kept.get(id);
        const found = real ? real.found : await makePicks(lg, game).catch(() => null);
        if (!found) {
          counts.noLines += 1;
          return;
        }
        made.set(id, found);
        if (!found.noOdds) {
          lateFrozen.push({
            id,
            date: game.date || null,
            found,
            at: real ? real.at : now,
            frozenAt: (real && real.frozenAt) || now,
          });
        }
      }
      if (state === 'post' && !graded.has(id)) toGrade.push(game);
    }),
    4,
  );

  await st.upsertOpen(open);
  await st.insertFrozen(lateFrozen);
  await st.freeze(toFreeze, now);

  // grade the finished games from their frozen picks
  const frozenPicks = await st.picksOf(toGrade.map((g) => String(g.id)).filter((id) => !made.has(id)));
  const grades = [];
  await runWithConcurrency(
    toGrade.map((game) => async () => {
      const id = String(game.id);
      const found = made.get(id) || frozenPicks.get(id) || (dry ? await makePicks(lg, game).catch(() => null) : null);
      const grade = found ? await gradeFromPicks(lg, game, found).catch(() => null) : null;
      if (grade) grades.push({ id, grade, at: now });
    }),
    4,
  );
  await st.insertGrades(grades);

  const summary = {
    games: games.length,
    picksMade: counts.made,
    frozen: toFreeze.length + lateFrozen.length,
    ...(firstRun ? { kept: kept.size } : {}),
    graded: grades.length,
    noLines: counts.noLines,
    outOfTime: skipped,
  };
  log(`${lg}: ${JSON.stringify(summary)}`);
  // (run.js --preview keeps the grades and the past games' picks)
  return { ...summary, key, grades, past: lateFrozen };
};

export const LEAGUES = Object.keys(GRADES_KEYS);
export const stats = () => globalThis.__precomputeStats;

// player prop lines (run.js --props): see propLines.js
export { recordPropLines } from './propLines';
export { recordParlays } from './parlays';
