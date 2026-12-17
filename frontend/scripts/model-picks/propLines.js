// Bundled with entry.js and run by run.js --props (the hourly job, live
// database only): records DraftKings' player prop lines for every NFL, NBA,
// MLB and NHL game into D1 (tables in migrations/0005_prop_lines.sql), so a
// player's past games can later be checked against the line he had in each.
//
// ESPN keeps a finished game's lines, but it goes on updating them while the
// game is played (DraftKings' in-game lines), so a finished game's line is
// only its pregame (closing) line where ESPN didn't touch it after the start.
// Each run, per league:
//   - games starting within CAPTURE_HOURS: a snapshot of their lines with
//     prices, rewritten each run until the start (only players whose lines
//     changed). GitHub runs the job every 1-18 hours, so this is the last
//     pregame look the job happened to get.
//   - finished games (the last WINDOW_DAYS days): their final lines, once:
//     each market's closing line where it wasn't updated after the start,
//     else the snapshot's, else the line it opened at (marked opening)
//   - past games, newest first, a year back (BACKFILL_DAYS) or until ESPN
//     has nothing (it keeps roughly the last 7 months): final lines as above,
//     up to BACKFILL_GAMES a run and BACKFILL_ROWS_PER_DAY a day a league
//     (D1's free plan allows 100,000 rows written a day in all), from a day
//     cursor kept in prop_backfill
// Lines are stored per player as { typeId: [[target, price], ...] } (as
// ESPN lists them; a third value 1 marks an opening line, followed by ESPN's
// last line and price), every prop type
// he has, not only the ones the page shows now. Read them back with
// propsFromPairs (src/sports/shared/api/playerProps.js).
// db is { query(sql, params) -> rows } (D1's HTTP API, see run.js), or null
// for a dry run that reads and writes nothing.
import { PROP_LEAGUES, fetchPropItems, groupPropBets, propEntry } from '../../src/sports/shared/api/playerProps';
import { fetchJson, runWithConcurrency } from '../../src/sports/shared/api/http';

const DAY = 24 * 3600 * 1000;
const HOUR = 3600 * 1000;
export const CAPTURE_HOURS = 24;
export const WINDOW_DAYS = 6; // finished games looked for each run (covers skipped runs)
export const BACKFILL_DAYS = 366;
export const BACKFILL_GAMES = 100; // per league per run
export const BACKFILL_ROWS_PER_DAY = 10000; // per league
const BACKFILL_SCAN_DAYS = 60; // days looked at per run (offseason days have no games)
const EMPTY_DAYS_STOP = 7; // game days in a row with no lines at all: ESPN keeps nothing older
const MAX_PARAMS = 100; // D1's bound values per statement
const MAX_PAGES = 10; // 1,000 entries a page; a game is usually one

const SITE_PATHS = {
  nfl: 'football/nfl',
  nba: 'basketball/nba',
  mlb: 'baseball/mlb',
  nhl: 'hockey/nhl',
};

// UTC day keys (the runner's clock is UTC)
const dayKeyUtc = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
const keyToMs = (key) => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(4, 6)) - 1, Number(key.slice(6, 8)));
const shiftKey = (key, days) => dayKeyUtc(keyToMs(key) + days * DAY);

// a short fingerprint of a player's stored lines, to skip rewriting unchanged ones
export const fingerprint = (text) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
};

// a day's games: { id, date, state, done, preseason }
export const dayGames = async (lg, key) => {
  const json = await fetchJson(
    `https://site.api.espn.com/apis/site/v2/sports/${SITE_PATHS[lg]}/scoreboard?dates=${key}&limit=100`,
    { ttlMs: 0, timeoutMs: 20000 },
  );
  return (json?.events || []).map((e) => ({
    id: String(e.id),
    date: e.date || null,
    state: e.status?.type?.state || null,
    // postponed / cancelled games are 'post' but not completed
    done: Boolean(e.status?.type?.completed),
    preseason: Number(e.season?.type) === 1,
  }));
};

// ---------- a game's lines ----------

// a finished game's entries -> { athlete: { type: { closing, pairs } } }:
// closing when no entry of the market was updated after the start (pairs: its
// lines and prices then), else pairs is the market's opening line, marked,
// with ESPN's last line and price after it ([open, open price, 1, last, last
// price]: the last may be an in-game line; kept in case it's wanted later);
// null when ESPN has no opening line for it
export const finishedMarkets = (items, startMs) => {
  const groups = {};
  (items || []).forEach((item) => {
    const e = propEntry(item);
    if (!e) return;
    if (!groups[e.athlete]) groups[e.athlete] = {};
    if (!groups[e.athlete][e.type]) groups[e.athlete][e.type] = [];
    groups[e.athlete][e.type].push(e);
  });
  const out = {};
  Object.entries(groups).forEach(([athlete, byType]) => {
    out[athlete] = {};
    Object.entries(byType).forEach(([type, list]) => {
      const closing = Boolean(startMs) && list.every((e) => e.updated && e.updated <= startMs);
      const opening = list.every((e) => e.openTarget !== null || e.target === null)
        ? list.map((e) => [e.openTarget, e.openPrice, 1, e.target, e.price])
        : null;
      out[athlete][type] = { closing, pairs: closing ? list.map((e) => [e.target, e.price]) : opening };
    });
  });
  return out;
};

// a finished game's lines for one player: each market's closing line, else
// the snapshot's (the last pregame look), else its opening line. Markets only
// in the snapshot (taken down before the start) are kept.
export const finalLines = (markets, snapshot) => {
  const out = {};
  const counts = { markets: 0, opening: 0 };
  Object.entries(markets || {}).forEach(([type, m]) => {
    const pairs = m.closing ? m.pairs : snapshot?.[type] || m.pairs;
    if (!pairs) return;
    out[type] = pairs;
  });
  Object.entries(snapshot || {}).forEach(([type, pairs]) => {
    if (!out[type]) out[type] = pairs;
  });
  Object.values(out).forEach((pairs) => {
    counts.markets += 1;
    if (pairs.some((p) => p[2] === 1)) counts.opening += 1;
  });
  return { lines: out, counts };
};

const hasPrice = (byType) => Object.values(byType).some((pairs) => pairs.some((p) => p[1] !== null && p[2] !== 1));

// ---------- the database ----------

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS prop_lines (league TEXT NOT NULL, athlete_id TEXT NOT NULL, game_id TEXT NOT NULL,
    game_date TEXT, lines TEXT NOT NULL, final INTEGER NOT NULL, captured_at INTEGER NOT NULL,
    PRIMARY KEY (league, athlete_id, game_id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS prop_games (league TEXT NOT NULL, game_id TEXT NOT NULL, game_date TEXT,
    players INTEGER NOT NULL, markets INTEGER NOT NULL, opening INTEGER NOT NULL, priced INTEGER NOT NULL,
    final INTEGER NOT NULL, athletes TEXT NOT NULL, captured_at INTEGER NOT NULL,
    PRIMARY KEY (league, game_id)) WITHOUT ROWID`,
  `CREATE TABLE IF NOT EXISTS prop_backfill (league TEXT PRIMARY KEY, day TEXT NOT NULL, done INTEGER NOT NULL,
    empty INTEGER NOT NULL, used_day TEXT NOT NULL, used_rows INTEGER NOT NULL)`,
];

const inChunks = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};
const marks = (n) => new Array(n).fill('?').join(', ');

const store = (db, lg) => ({
  // game id -> { final, athletes: { id: fingerprint } }
  async gamesOf(ids) {
    const out = new Map();
    if (!db) return out;
    for (const part of inChunks(ids, MAX_PARAMS - 1)) {
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.query(
        `SELECT game_id, final, athletes FROM prop_games WHERE league = ? AND game_id IN (${marks(part.length)})`,
        [lg, ...part],
      );
      rows.forEach((r) => {
        let athletes = {};
        try {
          athletes = JSON.parse(r.athletes) || {};
        } catch {
          athletes = {};
        }
        out.set(String(r.game_id), { final: Number(r.final) === 1, athletes });
      });
    }
    return out;
  },
  // a game's stored lines: { athlete: { type: pairs } }
  async linesOf(gameId, athletes) {
    const out = {};
    if (!db || !athletes.length) return out;
    for (const part of inChunks(athletes, MAX_PARAMS - 2)) {
      // eslint-disable-next-line no-await-in-loop
      const rows = await db.query(
        `SELECT athlete_id, lines FROM prop_lines WHERE league = ? AND game_id = ? AND athlete_id IN (${marks(part.length)})`,
        [lg, gameId, ...part],
      );
      rows.forEach((r) => {
        try {
          out[String(r.athlete_id)] = JSON.parse(r.lines);
        } catch {
          // left out: rewritten from ESPN
        }
      });
    }
    return out;
  },
  // write one game: changed players' rows, removed players gone, then its
  // prop_games row (last, so a run cut short leaves the game to try again).
  // lines: { athlete: { type: pairs } }
  async writeGame(game, lines, { final, markets, opening }, before) {
    const at = Date.now();
    const texts = {};
    const prints = {};
    Object.entries(lines).forEach(([a, byType]) => {
      texts[a] = JSON.stringify(byType);
      prints[a] = fingerprint(`${final ? 1 : 0}|${texts[a]}`);
    });
    const old = before?.athletes || {};
    const changed = Object.keys(lines).filter((a) => old[a] !== prints[a]);
    const removed = Object.keys(old).filter((a) => !(a in lines));
    const counts = {
      rows: changed.length + 1,
      removed: removed.length,
      bytes: changed.reduce((t, a) => t + texts[a].length, 0),
    };
    if (!db) return counts;
    for (const part of inChunks(changed, Math.floor(MAX_PARAMS / 7))) {
      // eslint-disable-next-line no-await-in-loop
      await db.query(
        `INSERT INTO prop_lines (league, athlete_id, game_id, game_date, lines, final, captured_at)
         VALUES ${part.map(() => `(${marks(7)})`).join(', ')}
         ON CONFLICT (league, athlete_id, game_id) DO UPDATE SET game_date = excluded.game_date,
         lines = excluded.lines, final = excluded.final, captured_at = excluded.captured_at`,
        part.flatMap((a) => [lg, a, game.id, game.date, texts[a], final ? 1 : 0, at]),
      );
    }
    for (const part of inChunks(removed, MAX_PARAMS - 2)) {
      // eslint-disable-next-line no-await-in-loop
      await db.query(
        `DELETE FROM prop_lines WHERE league = ? AND game_id = ? AND athlete_id IN (${marks(part.length)})`,
        [lg, game.id, ...part],
      );
    }
    await db.query(
      `INSERT INTO prop_games (league, game_id, game_date, players, markets, opening, priced, final, athletes, captured_at)
       VALUES (${marks(10)})
       ON CONFLICT (league, game_id) DO UPDATE SET game_date = excluded.game_date, players = excluded.players,
       markets = excluded.markets, opening = excluded.opening, priced = excluded.priced, final = excluded.final,
       athletes = excluded.athletes, captured_at = excluded.captured_at`,
      [
        lg,
        game.id,
        game.date,
        Object.keys(lines).length,
        markets,
        opening,
        Object.values(lines).some(hasPrice) ? 1 : 0,
        final ? 1 : 0,
        JSON.stringify(prints),
        at,
      ],
    );
    return counts;
  },
  async backfill() {
    if (!db) return null;
    const rows = await db.query('SELECT day, done, empty, used_day, used_rows FROM prop_backfill WHERE league = ?', [lg]);
    const r = rows[0];
    return r
      ? {
          day: String(r.day),
          done: Number(r.done) === 1,
          empty: Number(r.empty) || 0,
          usedDay: String(r.used_day),
          usedRows: Number(r.used_rows) || 0,
        }
      : null;
  },
  async saveBackfill(b) {
    if (!db) return;
    await db.query(
      `INSERT INTO prop_backfill (league, day, done, empty, used_day, used_rows) VALUES (${marks(6)})
       ON CONFLICT (league) DO UPDATE SET day = excluded.day, done = excluded.done, empty = excluded.empty,
       used_day = excluded.used_day, used_rows = excluded.used_rows`,
      [lg, b.day, b.done ? 1 : 0, b.empty, b.usedDay, b.usedRows],
    );
  },
});

export const ensureSchema = async (db) => {
  if (!db) return;
  for (const sql of SCHEMA) {
    // eslint-disable-next-line no-await-in-loop
    await db.query(sql);
  }
};

// ---------- one league ----------

export const recordLeague = async (
  lg,
  { db = null, deadline = Infinity, backfillGames = BACKFILL_GAMES, now = Date.now(), log = () => {} },
) => {
  const st = store(db, lg);
  const totals = { snapshots: 0, finals: 0, past: 0, none: 0, rows: 0, removed: 0, bytes: 0, opening: 0, markets: 0, failed: 0, outOfTime: 0 };

  // a game's entries, or null when ESPN couldn't be reached (tried again next run)
  const itemsOf = async (game) => {
    try {
      return await fetchPropItems(lg, game.id, { maxPages: MAX_PAGES, timeoutMs: 30000 });
    } catch (error) {
      totals.failed += 1;
      if (totals.failed <= 3) log(`${lg}: no answer for game ${game.id} (${error.message})`);
      return null;
    }
  };
  const tally = (c, counts) => {
    totals.rows += c.rows;
    totals.removed += c.removed;
    totals.bytes += c.bytes;
    totals.markets += counts.markets;
    totals.opening += counts.opening;
  };

  // a pregame snapshot (rewritten until the start)
  const snapshot = async (game, before) => {
    const items = await itemsOf(game);
    if (!items) return;
    const lines = groupPropBets(items);
    // a hiccup that loses a game's lines mustn't wipe ones caught earlier
    if (!Object.keys(lines).length && before && Object.keys(before.athletes).length) return;
    const markets = Object.values(lines).reduce((t, byType) => t + Object.keys(byType).length, 0);
    const counts = { markets, opening: 0 };
    tally(await st.writeGame(game, lines, { final: false, ...counts }, before), counts);
    totals.snapshots += 1;
  };

  // a finished game's final lines (once): { rows (written), players }, or null
  const finish = async (game, before) => {
    const items = await itemsOf(game);
    if (!items) return null;
    const markets = finishedMarkets(items, Date.parse(game.date || '') || 0);
    const snap = before ? await st.linesOf(game.id, Object.keys(before.athletes)) : {};
    const lines = {};
    const counts = { markets: 0, opening: 0 };
    new Set([...Object.keys(markets), ...Object.keys(snap)]).forEach((a) => {
      const f = finalLines(markets[a], snap[a]);
      if (!Object.keys(f.lines).length) return;
      lines[a] = f.lines;
      counts.markets += f.counts.markets;
      counts.opening += f.counts.opening;
    });
    const c = await st.writeGame(game, lines, { final: true, ...counts }, before);
    tally(c, counts);
    const players = Object.keys(lines).length;
    if (!players) totals.none += 1;
    return { rows: c.rows, players };
  };

  // ----- recent and upcoming games -----
  const today = dayKeyUtc(now);
  const keys = [];
  for (let d = -WINDOW_DAYS; d <= 1; d += 1) keys.push(shiftKey(today, d));
  const boards = await runWithConcurrency(
    keys.map((k) => () => dayGames(lg, k)),
    3,
  );
  const seen = new Set();
  const games = boards
    .flatMap((r) => (r.ok ? r.value : []))
    .filter((g) => !g.preseason && !seen.has(g.id) && seen.add(g.id));
  const known = await st.gamesOf(games.map((g) => g.id));

  await runWithConcurrency(
    games.map((game) => async () => {
      const before = known.get(game.id);
      const start = Date.parse(game.date || '') || 0;
      const due =
        (game.state === 'pre' && start - now <= CAPTURE_HOURS * HOUR) || (game.state === 'post' && game.done && !before?.final);
      if (!due) return; // in progress: wait for the final
      if (Date.now() > deadline) {
        totals.outOfTime += 1;
        return;
      }
      if (game.state === 'pre') await snapshot(game, before);
      else if (await finish(game, before)) totals.finals += 1;
    }),
    3,
  );

  // ----- past games, newest first -----
  const oldest = dayKeyUtc(now - BACKFILL_DAYS * DAY);
  let b = (await st.backfill()) || { day: shiftKey(keys[0], -1), done: false, empty: 0, usedDay: today, usedRows: 0 };
  if (b.usedDay !== today) b = { ...b, usedDay: today, usedRows: 0 };
  let budget = backfillGames;
  let scanned = 0;
  while (!b.done && budget > 0 && b.usedRows < BACKFILL_ROWS_PER_DAY && scanned < BACKFILL_SCAN_DAYS && Date.now() < deadline) {
    if (b.day < oldest || b.empty >= EMPTY_DAYS_STOP) {
      b = { ...b, done: true };
      break;
    }
    scanned += 1;
    // eslint-disable-next-line no-await-in-loop
    const day = await dayGames(lg, b.day).catch(() => null);
    if (!day) break; // ESPN didn't answer: the same day next run
    const past = day.filter((g) => g.state === 'post' && g.done && !g.preseason);
    // eslint-disable-next-line no-await-in-loop
    const have = await st.gamesOf(past.map((g) => g.id));
    const todo = past.filter((g) => !have.get(g.id)?.final);
    const batch = todo.slice(0, budget);
    budget -= batch.length;
    let missed = 0;
    let found = 0;
    let rows = 0;
    // eslint-disable-next-line no-await-in-loop
    await runWithConcurrency(
      batch.map((game) => async () => {
        const before = have.get(game.id);
        const done = await finish(game, before);
        if (!done) {
          missed += 1;
          return;
        }
        rows += done.rows;
        totals.past += 1;
        if (done.players) found += 1;
      }),
      3,
    );
    b.usedRows += rows;
    if (missed || batch.length < todo.length) break; // this day isn't finished: the same day next run
    // a day of finished games with no lines at all counts toward stopping
    const anyLines = found > 0 || past.some((g) => have.get(g.id)?.final && Object.keys(have.get(g.id).athletes).length);
    if (past.length) b.empty = anyLines ? 0 : b.empty + 1;
    b.day = shiftKey(b.day, -1);
  }
  await st.saveBackfill(b);

  const summary = { games: games.length, ...totals, backfill: b.done ? 'done' : b.day, backfillRowsToday: b.usedRows };
  log(`${lg}: ${JSON.stringify(summary)}`);
  return summary;
};

export const recordPropLines = async ({
  db = null,
  leagues = PROP_LEAGUES,
  deadline = Infinity,
  backfillGames,
  log = () => {},
}) => {
  await ensureSchema(db);
  const out = {};
  for (const lg of leagues.filter((l) => PROP_LEAGUES.includes(l))) {
    try {
      // eslint-disable-next-line no-await-in-loop
      out[lg] = await recordLeague(lg, { db, deadline, backfillGames, log });
    } catch (error) {
      out[lg] = { error: error.message };
      log(`${lg}: failed (${error.message})`);
    }
  }
  return out;
};
