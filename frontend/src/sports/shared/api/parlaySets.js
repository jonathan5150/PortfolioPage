import { fetchJson } from './http';
import { getGamePlayers } from './gamePlayers';
import { PLAYER_STATS, getPlayerProps, getPregameProps, propFor } from './playerProps';
import { getBookOdds, playerMarketsFor } from './sportsbookOdds';
import { getEventOdds, getEventPredictor, getTeamPlayers } from './bettingService';
import { getLeagueOdds, getLeaguePredictor } from '../league/leagueApi';
import { graderFor, picksForGame } from './modelGrading';
import { gameFacts } from './gameReasons';
import { MODEL_VERSION, isOlderModel } from './modelVersion';
import { buildPlayerPicks } from './picks';
import { NFL_TD } from './suggestions';
import { confidenceOf, gameLineLegs, legReasons, longshotsOf, rankParlayLegs, tdParlayLegs, tdReasons } from './parlay';
import { loadTdExtras, tdEntriesOf } from './tdEntries';
import { getTeamRankings } from '../../nfl/api/nflDataService';

// PARLAY, TD PARLAY and LONGSHOTS made once, centrally, for everyone (Dec
// 18: two devices used to build different TD parlays from the prices each
// had saved). The model-picks job (scripts/model-picks/parlays.js) makes a
// game's set as soon as DraftKings has its lines, makes it again about once
// a day (and once more in the last hours before the lock), and never after
// LOCK_HOURS before the start. The pages read the stored set
// (/api/parlays/<league>/<game id>) and build the same slip from it for
// everyone; a visitor's own SWAP / ✕ / + and the leg-type buttons only change
// what they see.

export const PARLAY_SET_VERSION = 1;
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

// one TD entry (TD PARLAY / LONGSHOTS), stored: who, the price, our chance,
// his touchdown histories and the rows
const slimTdEntry = (e, game, { longshot = false } = {}) => {
  const p = e.pick.td.probability / 100;
  return {
    key: e.key,
    playerId: String(e.player.id),
    player: slimPlayer(e.player),
    position: e.pick.position || e.player.position,
    price: e.price ?? null,
    probability: e.pick.td.probability,
    p,
    ev: has(e.ev) ? e.ev : null,
    score: has(e.score) ? e.score : null,
    team: e.team || e.player.teamSide,
    group: e.group || null,
    angles: (e.angles || []).map((a) => a.key),
    ...(e.overdue ? { overdue: true } : {}),
    tdHistory: e.pick.tdHistory || [],
    tdSeason: e.pick.tdSeason || [],
    rows: tdReasons({
      position: e.pick.position || e.player.position,
      games: e.player.games,
      season: game.season,
      p,
      price: e.price,
      angles: e.angles,
      longshot,
    }).rows,
  };
};

const TD_PARLAY_KEEP = 16; // TD PARLAY's ranked legs kept (swaps and +)
const PROP_LEGS_KEEP = 40; // PARLAY's ranked prop legs kept

// The TD side (the NFL): TD PARLAY's ranked legs and LONGSHOTS
const makeTdSide = async (game, { bookOdds, odds }) => {
  const [rankings, away, home] = await Promise.all([
    getTeamRankings(game.season).catch(() => null),
    getTeamPlayers(game.away?.teamId, game).catch(() => []),
    getTeamPlayers(game.home?.teamId, game).catch(() => []),
  ]);
  const playerPicks = buildPlayerPicks({ game, players: { away, home }, bookOdds, rankings, odds });
  const extras = await loadTdExtras({ game, playerPicks, bookOdds, rankings, odds }).catch(() => []);
  const entries = tdEntriesOf({ game, playerPicks, bookOdds, extras });
  const priced = Object.keys(bookOdds?.players || {}).length > 0;
  return {
    priced,
    parlay: tdParlayLegs(entries)
      .slice(0, TD_PARLAY_KEEP)
      .map((e) => slimTdEntry(e, game)),
    longshots: priced ? longshotsOf(entries).map((e) => slimTdEntry(e, game, { longshot: true })) : [],
  };
};

// A game's set: { v, lg, gameId, start, madeAt, players, legs, lines,
// lineCount, looked, td }. legs: PARLAY's player legs, best first (overs,
// then the few very likely unders; the NFL's anytime TDs after); lines: the
// game's moneyline / spread / total legs.
export const makeParlaySet = async (lg, game, { now = Date.now() } = {}) => {
  const nfl = lg === 'nfl';
  const [players, props, odds, predictor, stored, facts] = await Promise.all([
    getGamePlayers(lg, game).catch(() => []),
    // (a started game, only on the dev server's preview: its lines from before the start)
    (game.status?.state === 'pre' ? getPlayerProps(lg, game.id) : getPregameProps(lg, game)).catch(() => null),
    (nfl ? getEventOdds(game.id) : getLeagueOdds(lg, game.id)).catch(() => null),
    (nfl ? getEventPredictor(game.id) : getLeaguePredictor(lg, game.id)).catch(() => null),
    picksForGame(lg, game).catch(() => null),
    gameFacts(lg, game, { grader: graderFor(lg) }).catch(() => null),
  ]);
  const bookOdds = nfl ? (await getBookOdds(game).catch(() => null))?.odds || null : null;
  const lineFor = (p, s) => withBookPrice(propFor(props, p.id, s), bookOdds, p, s);
  const tdPrice = nfl && bookOdds ? (p) => playerMarketsFor(bookOdds, p.name)?.anytimeTd?.yes?.price ?? null : null;
  const ranked = players.length ? await rankParlayLegs({ lg, game, players, lineFor, tdPrice }) : { legs: [], lines: 0, looked: 0 };
  const propLegs = ranked.legs.filter((l) => l.kind !== 'td').slice(0, PROP_LEGS_KEEP);
  const tdLegs = ranked.legs.filter((l) => l.kind === 'td').slice(0, 10);
  const kept = [...propLegs, ...tdLegs];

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
    ev: l.ev ?? null,
    conf: l.kind === 'td' ? l.slotScore : confidenceOf(l),
    rows: legReasons(l).rows,
  }));
  const lines = gameLineLegs({ lg, game, odds, predictor, picks: stored?.picks || null, facts });
  const td = nfl ? await makeTdSide(game, { bookOdds, odds }).catch(() => null) : null;
  return {
    v: PARLAY_SET_VERSION,
    model: MODEL_VERSION, // the betting model that made it (modelVersion.js)
    lg,
    gameId: String(game.id),
    start: game.date || null,
    madeAt: new Date(now).toISOString(),
    players: playersStored,
    legs,
    lines,
    lineCount: ranked.lines,
    looked: ranked.looked,
    td,
  };
};

// Should the job make this game's set now? stored: { madeAt, thin (no
// player legs yet, or no TD legs for the NFL), model } or null. A set an
// older betting model made is made again at once, until the lock.
// Not once the game is within LOCK_HOURS of its start (unless it has none
// yet and hasn't started: its first picks), never after the start; made
// again after REFRESH_HOURS, and once more in the LAST_LOOK_HOURS before the
// lock when the last one is older than that.
export const wantsSet = (lg, game, stored, now = Date.now()) => {
  if (game.status?.state !== 'pre' || !game.date) return false;
  const start = new Date(game.date).getTime();
  if (start <= now) return false;
  if (start - now > (HORIZON_HOURS[lg] || 36) * HOUR) return false;
  if (!stored) return true;
  const lock = start - LOCK_HOURS * HOUR;
  if (now >= lock) return false;
  // made before DraftKings had the player lines (or the NFL's TD prices):
  // again every run until it has them
  if (stored.thin) return true;
  if (isOlderModel(stored)) return true;
  const made = new Date(stored.madeAt).getTime();
  if (now - made >= REFRESH_HOURS * HOUR) return true;
  return lock - now <= (LAST_LOOK_HOURS - LOCK_HOURS) * HOUR && lock - made > (LAST_LOOK_HOURS - LOCK_HOURS) * HOUR;
};

// ---------- reading a set (the page) ----------

const statOf = (lg, key) => (key === 'td' ? NFL_TD : (PLAYER_STATS[lg] || []).find((s) => s.key === key) || null);

// the stored set with its legs made whole again: player, games and stat on
// each player leg; TD entries in the shape the TD cards read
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
  const tdEntry = (e) => ({
    ...e,
    kind: 'td',
    side: 'over',
    player: { ...e.player, id: e.player.id ?? e.playerId },
    pick: {
      player: { ...e.player, id: e.player.id ?? e.playerId },
      position: e.position,
      td: { probability: e.probability, price: e.price },
      tdHistory: e.tdHistory,
      tdSeason: e.tdSeason,
    },
  });
  return {
    ...set,
    legs,
    lines: set.lines || [],
    td: set.td
      ? { ...set.td, parlay: (set.td.parlay || []).map(tdEntry), longshots: (set.td.longshots || []).map(tdEntry) }
      : null,
  };
};

const SET_FRESH_MS = 2 * 60 * 1000;
// the dev server builds a set itself when none is stored (marked DEV PREVIEW)
const DEV_PREVIEW = process.env.NODE_ENV === 'development';
const sets = new Map();
// { set (hydrated) | null } for a game; null when none is stored yet
export const loadParlaySet = (lg, game) => {
  const key = `${lg}:${game.id}`;
  const hit = sets.get(key);
  // a set that can't change any more is kept for good
  if (hit && (hit.locked || Date.now() - hit.at < SET_FRESH_MS)) return hit.promise;
  const promise = fetchJson(`${process.env.PUBLIC_URL || ''}/api/parlays/${lg}/${game.id}`, { ttlMs: SET_FRESH_MS })
    .then((r) => hydrateParlaySet(r?.set || null))
    .catch(() => null)
    .then(async (found) => {
      if (!DEV_PREVIEW) return found;
      // (also an upcoming game whose stored set an older model made)
      if (found && !(isOlderModel(found) && game.status?.state === 'pre')) return found;
      // the dev server, before the job has made this game's set (or before
      // the live site has the feature): one made here, marked as a preview
      const made = await makeParlaySet(lg, game).catch(() => null);
      return made ? { ...hydrateParlaySet(JSON.parse(JSON.stringify(made))), preview: true } : found;
    });
  const lock = lockTime(game);
  sets.set(key, { at: Date.now(), promise, locked: lock !== null && Date.now() >= lock });
  promise.then((s) => {
    if (!s) sets.delete(key);
  });
  return promise;
};

// "Made for everyone · updated daily · final 3 h before the start", with the
// last update, in a few words
export const setNote = (set, game) => {
  if (!set) return null;
  if (set.preview) return 'DEV PREVIEW: MADE ON THIS DEVICE UNTIL THE JOB STORES THIS GAME\'S PICKS';
  const made = new Date(set.madeAt);
  const when = made.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' });
  const lock = lockTime(game);
  const final = lock !== null && Date.now() >= lock;
  return final
    ? `SAME PICKS FOR EVERYONE · FINAL (LAST UPDATE ${when.toUpperCase()})`
    : `SAME PICKS FOR EVERYONE · UPDATED DAILY · FINAL 3 H BEFORE THE START · LAST UPDATE ${when.toUpperCase()}`;
};
