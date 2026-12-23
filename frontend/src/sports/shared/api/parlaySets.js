import { fetchJson } from './http';
import { getGamePlayers } from './gamePlayers';
import { PLAYER_STATS, getPlayerProps, getPregameProps, propFor, rungsFor } from './playerProps';
import { getBookOdds, playerMarketsFor } from './sportsbookOdds';
import { MODEL_VERSION, isOlderModel } from './modelVersion';
import { NFL_TD } from './suggestions';
import { SLIP, legReasons, modelSlip, rankParlayLegs } from './parlay';

// DATA > PARLAY's MODEL slip, made once, centrally, for everyone (Dec 18: two devices used to build different parlays from the
// prices each had saved). The model-picks job (scripts/model-picks/
// parlays.js) makes a game's set as soon as DraftKings has its lines, makes
// it again about once a day (and once more in the last hours before the
// lock), and never after LOCK_HOURS before the start. The set stores the
// slip as it was made (slips.model), so a finished game's parlay (and MODEL >
// PARLAY RESULTS) is what everyone was shown. Pages read it at
// /api/parlays/<league>/<game id>.
//
// Version 2 (BETTING MODEL 1.3, Dec 22): player legs for everyone with a line
// (each with his star rank) and the slips; no game lines, no TD PARLAY or
// LONGSHOTS. Version 1 sets aren't read any more. 1.3 stored two slips, STARS
// and ALL PLAYERS; since 1.4 there's one, MODEL (modelSlip), and a 1.3 set's
// STARS slip, the one it opened on, is read as its MODEL slip.

export const PARLAY_SET_VERSION = 2;
export const LOCK_HOURS = 3; // picks are final this long before the start
export const REFRESH_HOURS = 20; // made again after this long ("daily")
export const LAST_LOOK_HOURS = 9; // one more look in these hours before the lock
export const HORIZON_HOURS = { nfl: 7 * 24, nba: 36, nhl: 36, mlb: 36 };

const HOUR = 3600 * 1000;
const has = (v) => v !== null && v !== undefined;
export const lockTime = (game) => (game?.date ? new Date(game.date).getTime() - LOCK_HOURS * HOUR : null);

// a line with DraftKings' prices: ESPN's, priced from the SportsGameOdds
// slate (the NFL, whose lines ESPN gives without prices) when it has the same
// line; the slate's own when ESPN has none
export const withBookPrice = (espn, bookOdds, p, s) => {
  const book = s?.sgo ? playerMarketsFor(bookOdds, p.name)?.props?.[s.sgo] : null;
  if (!book) return espn;
  if (!espn) return book;
  if (has(espn.over)) return espn;
  return book.line === espn.line ? { ...espn, over: book.over, under: book.under } : espn;
};

// the slip from a set's legs (or one team's)
export const slipsOf = (legs) => ({ model: modelSlip(legs) });

// ---------- making a set (the job) ----------

// the stat keys a stat's value reads (so a stored game keeps only those)
const keysUsed = (stat) => {
  const used = new Set();
  try {
    stat.value(
      new Proxy(
        {},
        {
          get: (_, k) => {
            if (typeof k === 'string') used.add(k);
            return 0;
          },
        },
      ),
    );
  } catch {
    // a stat that can't be read this way keeps every key
    return null;
  }
  return used;
};
const CHART_GAMES = 31; // CHART_MOST (30) and the game itself

const slimPlayer = (p) => {
  const { games, stats, splits, ...rest } = p || {};
  return rest;
};
const slimGames = (games, keys) =>
  (games || []).slice(0, CHART_GAMES).map((g) => {
    if (!keys) return g;
    const stats = {};
    keys.forEach((k) => {
      if (g.stats && g.stats[k] !== undefined) stats[k] = g.stats[k];
    });
    return { ...g, stats };
  });

const slimProp = (prop) => ({
  line: prop.line ?? null,
  atLeast: prop.atLeast ?? null,
  over: prop.over ?? null,
  under: prop.under ?? null,
  ...(prop.assumed ? { assumed: true } : {}),
});

const LEGS_KEEP = 40; // the likeliest legs kept (a slip's and the stars' ladder rungs always are)

// A game's set: { v, model, lg, gameId, start, madeAt, players, legs, slips:
// { model } (leg keys), lineCount, looked, noBook? }.
export const makeParlaySet = async (lg, game, { now = Date.now() } = {}) => {
  const nfl = lg === 'nfl';
  const [players, props] = await Promise.all([
    getGamePlayers(lg, game).catch(() => []),
    // (a started game: its lines from before the start)
    (game.status?.state === 'pre' ? getPlayerProps(lg, game.id) : getPregameProps(lg, game)).catch(() => null),
  ]);
  const bookOdds = nfl ? (await getBookOdds(game).catch(() => null))?.odds || null : null;
  // the NFL's prices all come from SportsGameOdds: without them (its limit
  // reached, Dec 21) ESPN's lines are weighed at -110 and shown without a
  // price, and the set is marked so the job makes it again (thinSet)
  const noBook = nfl && game.status?.state === 'pre' && !bookOdds;
  const lineFor = (p, s) => withBookPrice(propFor(props, p.id, s), bookOdds, p, s);
  const tdPrice = nfl && bookOdds ? (p) => playerMarketsFor(bookOdds, p.name)?.anytimeTd?.yes?.price ?? null : null;
  const ranked = players.length
    ? await rankParlayLegs({
        lg,
        game,
        players,
        lineFor,
        tdPrice,
        assumePrices: noBook,
        rungsOf: (p, s) => rungsFor(props, p.id, s),
      })
    : { legs: [], lines: 0, looked: 0 };
  const slips = slipsOf(ranked.legs);
  const inSlip = new Set(slips.model);
  const standard = new Set(ranked.legs.filter((l) => !l.rung).slice(0, LEGS_KEEP));
  const kept = ranked.legs.filter((l) => l.rung || standard.has(l) || inSlip.has(l.key));

  // each player once, with his games (only the stats his legs read)
  const playerOut = {};
  kept.forEach((l) => {
    const id = String(l.player.id);
    const keys = keysUsed(l.stat);
    const cur = playerOut[id];
    if (cur) {
      if (cur.keys && keys) keys.forEach((k) => cur.keys.add(k));
      else cur.keys = null;
      return;
    }
    playerOut[id] = { player: l.player, games: l.games, keys };
  });
  const playersStored = Object.fromEntries(
    Object.entries(playerOut).map(([id, { player, games, keys }]) => [
      id,
      { ...slimPlayer(player), games: slimGames(games, keys) },
    ]),
  );

  const legs = kept.map((l) => ({
    key: l.key,
    kind: l.kind,
    playerId: String(l.player.id),
    team: l.team,
    group: l.group || null,
    side: l.side,
    statKey: l.stat.key,
    prop: slimProp(l.prop),
    price: l.price ?? null,
    p: l.p,
    fair: l.fair ?? null,
    ev: l.ev ?? null,
    star: l.star,
    ...(l.rung ? { rung: l.rung } : {}),
    rows: legReasons(l).rows,
  }));
  return {
    v: PARLAY_SET_VERSION,
    model: MODEL_VERSION, // the betting model that made it (modelVersion.js)
    lg,
    gameId: String(game.id),
    start: game.date || null,
    madeAt: new Date(now).toISOString(),
    players: playersStored,
    legs,
    slips,
    lineCount: ranked.lines,
    looked: ranked.looked,
    ...(noBook ? { noBook: true } : {}),
  };
};

// a stored set's slip (leg keys): MODEL, or a 1.3 set's STARS
const slipKeys = (set) => set?.slips?.model || set?.slips?.stars || [];

// How full a set is: its player legs and the size of its slip. A set is thin
// when the slip has fewer than 4 legs or it was made without the NFL's prices
// (noBook): the job makes it again every run until the lock, and the page
// makes its own meanwhile.
// counts: { props, model, noBook } (the job reads them from the database;
// setCounts from a set)
export const setCounts = (set) => ({
  props: (set?.legs || []).length,
  model: slipKeys(set).length,
  noBook: Boolean(set?.noBook),
});
export const thinSet = (lg, c) => !c || c.model < SLIP.legs || Boolean(c.noBook);
// can it open a full slip?
export const opensFull = (set) => Boolean(set) && !thinSet(set.lg, setCounts(set));
// The job keeps the stored set rather than write a thinner new one (DraftKings
// or SportsGameOdds had less this time): stored and made are counts.
export const keepStored = (lg, stored, made) => {
  if (!stored || !thinSet(lg, made)) return false;
  if (!thinSet(lg, stored)) return true;
  return stored.props > made.props;
};

// Should the job make this game's set now? stored: { madeAt, thin, model }
// or null. A set an older betting model made is made again at once, right
// up to the start. Otherwise not once the game is within LOCK_HOURS of its
// start, never after the start; made again after REFRESH_HOURS, and once
// more in the LAST_LOOK_HOURS before the lock when the last one is older
// than that.
export const wantsSet = (lg, game, stored, now = Date.now()) => {
  if (game.status?.state !== 'pre' || !game.date) return false;
  const start = new Date(game.date).getTime();
  if (start <= now) return false;
  if (start - now > (HORIZON_HOURS[lg] || 36) * HOUR) return false;
  if (!stored) return true;
  // made by an older betting model: again, right up to the start (a new
  // model reaches every game that hasn't started, Dec 21)
  if (isOlderModel(stored)) return true;
  const lock = start - LOCK_HOURS * HOUR;
  if (now >= lock) return false;
  // made before DraftKings had the player lines (or the NFL's prices): again
  // every run until it has them
  if (stored.thin) return true;
  const made = new Date(stored.madeAt).getTime();
  if (now - made >= REFRESH_HOURS * HOUR) return true;
  return lock - now <= (LAST_LOOK_HOURS - LOCK_HOURS) * HOUR && lock - made > (LAST_LOOK_HOURS - LOCK_HOURS) * HOUR;
};

// ---------- reading a set (the page) ----------

const statOf = (lg, key) => (key === 'td' ? NFL_TD : (PLAYER_STATS[lg] || []).find((s) => s.key === key) || null);

// the stored set with its legs made whole again: player, games and stat on
// each leg (version 1 sets: null)
export const hydrateParlaySet = (set) => {
  if (!set || set.v !== PARLAY_SET_VERSION) return null;
  const { lg } = set;
  const players = set.players || {};
  const legs = (set.legs || [])
    .map((l) => {
      const player = players[l.playerId];
      const stat = statOf(lg, l.statKey);
      if (!player || !stat) return null;
      return { ...l, player, games: player.games || [], stat };
    })
    .filter(Boolean);
  return { ...set, legs, slips: { model: slipKeys(set) } };
};

const SET_FRESH_MS = 2 * 60 * 1000;
// the dev server builds a set itself when none is stored (marked DEV PREVIEW),
// finished games' too (from their pregame lines), so the new parlays can be
// tried before the job has made any
const DEV_PREVIEW = process.env.NODE_ENV === 'development';
const sets = new Map();
// { set (hydrated) | null } for a game; null when none is stored. An
// upcoming game whose stored set can't open a full slip (made before
// DraftKings posted most of its lines, or without the NFL's prices) gets one
// made on the device until the job's next run, kept when it's fuller
// (marked `local`).
export const loadParlaySet = (lg, game) => {
  const key = `${lg}:${game.id}`;
  const hit = sets.get(key);
  // a set that can't change any more is kept for good
  if (hit && (hit.locked || Date.now() - hit.at < SET_FRESH_MS)) return hit.promise;
  const promise = fetchJson(`${process.env.PUBLIC_URL || ''}/api/parlays/${lg}/${game.id}`, { ttlMs: SET_FRESH_MS })
    .then((r) => hydrateParlaySet(r?.set || null))
    .catch(() => null)
    .then(async (found) => {
      const pre = game.status?.state === 'pre';
      const short = pre && (!opensFull(found) || Boolean(found?.noBook));
      // (the dev server: also an older model's set, and a game with none stored)
      const older = DEV_PREVIEW && found && isOlderModel(found) && pre;
      if (found && !short && !older) return found;
      if (!found && !pre && !DEV_PREVIEW) return null;
      const made = await makeParlaySet(lg, game).catch(() => null);
      if (!made) return found;
      const mine = { ...hydrateParlaySet(JSON.parse(JSON.stringify(made))), ...(DEV_PREVIEW ? { preview: true } : { local: true }) };
      if (!found || older) return mine;
      const a = setCounts(mine);
      const b = setCounts(found);
      return a.props > b.props || (b.noBook && !a.noBook) ? mine : found;
    });
  const lock = lockTime(game);
  // (a finished game's set never changes)
  const done = game.status?.state === 'post' || (lock !== null && Date.now() >= lock);
  sets.set(key, { at: Date.now(), promise, locked: done });
  promise.then((s) => {
    if (!s) sets.delete(key);
  });
  return promise;
};

// "Same picks for everyone · updated daily · final 3 h before the start",
// with the last update, in a few words
export const setNote = (set, game) => {
  if (!set) return null;
  if (set.preview) return "DEV PREVIEW: MADE ON THIS DEVICE UNTIL THE JOB STORES THIS GAME'S PICKS";
  if (set.local) return "MADE ON THIS DEVICE: THE SHARED PICKS AREN'T READY YET";
  const made = new Date(set.madeAt);
  const when = made.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const lock = lockTime(game);
  const final = lock !== null && Date.now() >= lock;
  return final
    ? `SAME PICKS FOR EVERYONE · FINAL (LAST UPDATE ${when.toUpperCase()})`
    : `SAME PICKS FOR EVERYONE · UPDATED DAILY · FINAL 3 H BEFORE THE START · LAST UPDATE ${when.toUpperCase()}`;
};

