// Bundled with entry.js and run by run.js --parlays (the hourly job, live
// database only): makes each upcoming NFL / NBA / MLB / NHL game's PARLAY,
// TD PARLAY and LONGSHOTS once for everyone (src/sports/shared/api/
// parlaySets.js) into D1 (migrations/0006_parlay_sets.sql; the table is
// created here too). A game gets its first set as soon as it's within
// HORIZON_HOURS of the start, a new one about once a day and once more in
// the last hours before the lock, and none after LOCK_HOURS before the start
// (wantsSet). Sets of games more than KEEP_DAYS old are removed.
// db is { query(sql, params) -> rows } (D1's HTTP API, see run.js), or null
// for a dry run that writes nothing.
import { keepStored, makeParlaySet, setCounts, thinSet, wantsSet } from '../../src/sports/shared/api/parlaySets';
import { getScoreboard } from '../../src/sports/shared/api/espnService';
import { dayKey, getDayGames } from '../../src/sports/shared/league/leagueApi';
import { runWithConcurrency } from '../../src/sports/shared/api/http';
import { isOlderModel } from '../../src/sports/shared/api/modelVersion';

const DAY = 24 * 3600 * 1000;
const KEEP_DAYS = 30;
export const PARLAY_LEAGUES = ['nfl', 'nba', 'nhl', 'mlb'];

const SCHEMA = `CREATE TABLE IF NOT EXISTS parlay_sets (league TEXT NOT NULL, game_id TEXT NOT NULL, start TEXT,
  made_at TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY (league, game_id))`;

// the games that might want a set: the NFL's current week (and the next
// one's first days), the others' yesterday (by the runner's UTC date: an
// evening game in the US is already tomorrow there), today and the next two days
const upcomingGames = async (lg) => {
  if (lg === 'nfl') {
    const current = await getScoreboard();
    const games = [...current.events];
    const { season, seasonType, week } = current;
    if (seasonType === 2 && week < 18) {
      const next = await getScoreboard({ season, seasonType, week: week + 1 }).catch(() => ({ events: [] }));
      games.push(...next.events);
    }
    return games;
  }
  const keys = [-1, 0, 1, 2].map((d) => dayKey(new Date(Date.now() + d * DAY)));
  const days = await runWithConcurrency(
    keys.map((k) => () => getDayGames(lg, k)),
    2,
  );
  return days.flatMap((r) => (r.ok ? r.value : []));
};

export const recordParlays = async ({ db = null, leagues = PARLAY_LEAGUES, deadline = Infinity, log = () => {} }) => {
  if (db) await db.query(SCHEMA);
  const out = {};
  for (const lg of leagues.filter((l) => PARLAY_LEAGUES.includes(l))) {
    const totals = { games: 0, made: 0, kept: 0, failed: 0, bytes: 0, outOfTime: 0 };
    try {
      // eslint-disable-next-line no-await-in-loop
      const games = (await upcomingGames(lg)).filter((g) => g.status?.state === 'pre');
      totals.games = games.length;
      const stored = new Map();
      if (db && games.length) {
        // eslint-disable-next-line no-await-in-loop
        const rows = await db.query(
          `SELECT game_id, made_at,
             (SELECT COUNT(*) FROM json_each(data, '$.legs') WHERE json_extract(value, '$.kind') != 'td') AS props,
             (SELECT COUNT(*) FROM json_each(data, '$.legs')
               WHERE json_extract(value, '$.kind') != 'td' AND json_extract(value, '$.fill') IS NULL) AS usual,
             json_array_length(data, '$.td.parlay') AS tds, json_extract(data, '$.noBook') AS no_book,
             json_extract(data, '$.model') AS model
           FROM parlay_sets WHERE league = ? AND game_id IN (${games.map(() => '?').join(', ')})`,
          [lg, ...games.map((g) => String(g.id))],
        );
        rows.forEach((r) => {
          const counts = {
            props: Number(r.props) || 0,
            usual: Number(r.usual) || 0,
            tds: Number(r.tds) || 0,
            noBook: Boolean(Number(r.no_book)),
          };
          stored.set(String(r.game_id), {
            madeAt: r.made_at,
            counts,
            // too few legs for a full slip (or the NFL's without prices / TDs):
            // made again every run until the lock (thinSet)
            thin: thinSet(lg, counts),
            model: r.model || null, // the betting model that made it (none: 1.0)
          });
        });
      }
      for (const game of games) {
        if (!wantsSet(lg, game, stored.get(String(game.id)) || null)) {
          totals.kept += 1;
          continue;
        }
        if (Date.now() > deadline) {
          totals.outOfTime += 1;
          continue;
        }
        try {
          // eslint-disable-next-line no-await-in-loop
          const set = await makeParlaySet(lg, game);
          // never a thinner set over a fuller one (DraftKings or SportsGameOdds
          // had less this time): the stored one stays, and a thin new one is
          // tried again next run
          const had = stored.get(String(game.id));
          // (an older model's set is always replaced: a new model reaches every game)
          if (had && !isOlderModel(had) && keepStored(lg, had.counts, setCounts(set))) {
            totals.kept += 1;
            log(`${lg} ${game.id}: kept the stored set (${had.counts.props} player legs; the new one has ${setCounts(set).props})`);
            continue;
          }
          const data = JSON.stringify(set);
          totals.bytes += data.length;
          // a dry run can save each set to look at (PARLAYS_DUMP=<folder>)
          if (!db && process.env.PARLAYS_DUMP) {
            // eslint-disable-next-line global-require
            require('fs').writeFileSync(`${process.env.PARLAYS_DUMP}/${lg}-${game.id}.json`, data);
          }
          if (db) {
            // eslint-disable-next-line no-await-in-loop
            await db.query(
              `INSERT INTO parlay_sets (league, game_id, start, made_at, data) VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(league, game_id) DO UPDATE SET start = excluded.start, made_at = excluded.made_at, data = excluded.data`,
              [lg, String(game.id), game.date || null, set.madeAt, data],
            );
          }
          totals.made += 1;
          log(
            `${lg} ${game.id}: ${set.legs.length} player legs, ${set.lines.length} game lines` +
              `${set.td ? `, ${set.td.parlay.length} TD legs, ${set.td.longshots.length} longshots` : ''} (${Math.round(data.length / 1024)} KB)`,
          );
        } catch (error) {
          totals.failed += 1;
          log(`${lg} ${game.id}: failed (${error.message})`);
        }
      }
      if (db) {
        // eslint-disable-next-line no-await-in-loop
        await db.query('DELETE FROM parlay_sets WHERE league = ? AND start < ?', [
          lg,
          new Date(Date.now() - KEEP_DAYS * DAY).toISOString(),
        ]);
      }
      out[lg] = totals;
      log(`${lg}: parlays ${JSON.stringify(totals)}`);
    } catch (error) {
      out[lg] = { error: error.message };
      log(`${lg}: parlays failed (${error.message})`);
    }
  }
  return out;
};
