// PLAYER STATS: DraftKings player prop lines (points, rebounds, passing
// yards, shots on goal, hits, strikeouts…) and each player's recent games in
// the same stat, for the bar charts under every game.
//
// The lines come from ESPN's core API (its DraftKings feed, provider 100):
// free, no key, and kept on finished games, so a finished game still shows
// the line it closed at. Each over/under is listed as two entries with the
// same line, over first (checked against the milestone prices). "Milestone"
// markets (1+ home runs, 1+ goals…) are a list of yes prices at rising
// targets: the lowest is used, as an over at half a point below it.
import { fetchJson } from './http';
import { getPlayerGameLog } from './espnService';
import { getLeagueGameLog } from '../league/leagueApi';
import { seasonStatLine } from './picks';

const MIN = 60 * 1000;
const PATHS = {
  nfl: 'football/leagues/nfl',
  nba: 'basketball/leagues/nba',
  mlb: 'baseball/leagues/mlb',
  nhl: 'hockey/leagues/nhl',
};

const price = (v) => {
  if (v === null || v === undefined) return null;
  if (/^even$/i.test(String(v).trim())) return 100;
  const n = Number(String(v).replace('+', ''));
  return Number.isFinite(n) ? n : null;
};
const athleteOf = (item) => String(item?.athlete?.$ref || '').match(/athletes\/(\d+)/)?.[1] || null;
// "2+" -> 2; missing -> null
const numberOf = (t) => {
  const n = Number(String(t ?? '').replace('+', ''));
  return t === undefined || t === null || t === '' || !Number.isFinite(n) ? null : n;
};
const targetOf = (item) => numberOf(item?.current?.target?.value ?? item?.odds?.total?.value);

// one feed entry -> { athlete, type, target, price, openTarget, openPrice,
// updated (ms) }, or null. ESPN keeps updating a game's entries while it's
// played (DraftKings' in-game lines), so on a finished game only an entry not
// updated after the start still holds its pregame line; open is the line it
// opened at.
export const propEntry = (item) => {
  const athlete = athleteOf(item);
  const type = item?.type?.id;
  if (!athlete || !type) return null;
  return {
    athlete,
    type: String(type),
    target: targetOf(item),
    price: price(item?.odds?.american?.value),
    openTarget: numberOf(item?.open?.target?.value ?? item?.odds?.total?.open),
    openPrice: price(item?.odds?.american?.open),
    updated: Date.parse(item?.lastUpdated || '') || null,
  };
};

// items -> { athleteId: { typeId: [[target, price], ...] } }, in the feed's
// order (an over/under's over first). This is also the form the hourly job
// stores each game's lines in (scripts/model-picks/propLines.js, table
// prop_lines), so they can be read back the same way (propsFromPairs).
export const groupPropBets = (items) => {
  const out = {};
  (items || []).forEach((item) => {
    const e = propEntry(item);
    if (!e) return;
    if (!out[e.athlete]) out[e.athlete] = {};
    if (!out[e.athlete][e.type]) out[e.athlete][e.type] = [];
    out[e.athlete][e.type].push([e.target, e.price]);
  });
  return out;
};

// one athlete's [[target, price], ...] for one type -> { line, over, under, atLeast? }
// (a stored pair's third value, 1, marks an opening line: opening: true; any
// values after it are ignored)
// atLeast: a "1+" (or "2+") market's number: the chart draws its line there,
// at the height of a bar that just makes it, rather than half a point under
export const propOfPairs = (pairs) => {
  const list = (pairs || []).map(([target, p]) => ({ target, price: p }));
  if (!list.length) return null;
  const opening = (pairs || []).some((x) => x[2] === 1) ? { opening: true } : {};
  const targets = [...new Set(list.map((x) => x.target))];
  if (list.length === 2 && targets.length === 1 && targets[0] !== null) {
    // an over/under: over first
    return { line: targets[0], over: list[0].price, under: list[1].price, ...opening };
  }
  if (targets.every((t) => t === null)) {
    // a yes/no "to score" market: an over half a point (1+ on the chart)
    return { line: 0.5, atLeast: 1, over: list[0].price, under: null, ...opening };
  }
  // milestones: the lowest target, as an over just under it; rungs: all of
  // them, [[target, price], ...] from the lowest (rungsFor)
  const ladder = list.filter((x) => x.target !== null).sort((a, b) => a.target - b.target);
  const [lowest] = ladder;
  return {
    line: lowest.target - 0.5,
    atLeast: lowest.target,
    over: lowest.price,
    under: null,
    milestone: true,
    ...(ladder.length > 1 ? { rungs: ladder.map((x) => [x.target, x.price]) } : {}),
    ...opening,
  };
};

// one athlete's stored lines ({ typeId: pairs }) -> { typeId: prop }, the
// shape propFor reads
export const propsFromPairs = (byType) => {
  const out = {};
  Object.entries(byType || {}).forEach(([type, pairs]) => {
    const prop = propOfPairs(pairs);
    if (prop) out[type] = prop;
  });
  return out;
};

// items -> { athleteId: { typeId: { line, over, under, atLeast? } } }
export const parsePropBets = (items) => {
  const out = {};
  Object.entries(groupPropBets(items)).forEach(([id, byType]) => {
    out[id] = propsFromPairs(byType);
  });
  return out;
};

export const PROP_LEAGUES = Object.keys(PATHS);

// every DraftKings prop entry ESPN lists for a game (pages of 1,000), raw;
// throws when ESPN can't be reached (a game it has none for is an empty list)
export const fetchPropItems = async (lg, eventId, { maxPages = 4, timeoutMs = 20000 } = {}) => {
  const base = `https://sports.core.api.espn.com/v2/sports/${PATHS[lg]}/events/${eventId}/competitions/${eventId}/odds/100/propBets`;
  let first;
  try {
    first = await fetchJson(`${base}?limit=1000`, { ttlMs: 0, timeoutMs });
  } catch (error) {
    if (error?.status === 404) return [];
    throw error;
  }
  const pages = Math.min(Number(first?.pageCount) || 1, maxPages);
  const rest = await Promise.all(
    Array.from({ length: pages - 1 }, (_, i) =>
      fetchJson(`${base}?limit=1000&page=${i + 2}`, { ttlMs: 0, timeoutMs }).then((j) => j?.items || []),
    ),
  );
  return [...(first?.items || []), ...rest.flat()];
};

// one game's lines, kept parsed (the raw feed is up to ~1 MB for an NFL game)
const propsMemo = new Map();
export const getPlayerProps = async (lg, eventId, { final = false } = {}) => {
  const key = `${lg}:${eventId}`;
  const hit = propsMemo.get(key);
  if (hit && hit.expires > Date.now()) return hit.value;
  const base = `https://sports.core.api.espn.com/v2/sports/${PATHS[lg]}/events/${eventId}/competitions/${eventId}/odds/100/propBets`;
  const value = (async () => {
    const first = await fetchJson(`${base}?limit=1000`, { ttlMs: 0, timeoutMs: 20000 });
    const pages = Math.min(Number(first?.pageCount) || 1, 4);
    const rest = await Promise.all(
      Array.from({ length: pages - 1 }, (_, i) =>
        fetchJson(`${base}?limit=1000&page=${i + 2}`, { ttlMs: 0, timeoutMs: 20000 })
          .then((j) => j?.items || [])
          .catch(() => []),
      ),
    );
    return parsePropBets([...(first?.items || []), ...rest.flat()]);
  })();
  propsMemo.set(key, { value, expires: Date.now() + (final ? 6 * 60 : 5) * MIN });
  if (propsMemo.size > 40) propsMemo.delete(propsMemo.keys().next().value);
  try {
    return await value;
  } catch (error) {
    propsMemo.delete(key); // never keep a failure
    throw error;
  }
};

// items -> the lines as they stood before the start, in getPlayerProps'
// shape: each market's closing line where ESPN didn't update it after the
// start, else the line it opened at (the same choice the hourly job makes for
// a finished game, scripts/model-picks/propLines.js); a market with neither
// is left out
export const pregameFromItems = (items, startMs) => {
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
    Object.entries(byType).forEach(([type, list]) => {
      const closing = list.every((e) => e.updated && e.updated <= startMs);
      const opened = list.every((e) => e.openTarget !== null || e.target === null);
      let pairs = null;
      if (closing) pairs = list.map((e) => [e.target, e.price]);
      else if (opened) pairs = list.map((e) => [e.target === null ? null : e.openTarget, e.openPrice]);
      const prop = pairs ? propOfPairs(pairs) : null;
      if (!prop) return;
      if (!out[athlete]) out[athlete] = {};
      out[athlete][type] = prop;
    });
  });
  return out;
};

// PARLAY's lines: before the start, the game's lines now (getPlayerProps);
// once it's on, the lines it had before the start (pregameFromItems), since
// ESPN's own move with DraftKings' in-game lines
const pregameMemo = new Map();
export const getPregameProps = async (lg, game) => {
  const start = game?.date ? Date.parse(game.date) : NaN;
  if (game?.status?.state === 'pre' || !Number.isFinite(start)) return getPlayerProps(lg, game.id);
  const key = `${lg}:${game.id}`;
  if (!pregameMemo.has(key)) {
    const value = fetchPropItems(lg, game.id).then((items) => pregameFromItems(items, start));
    pregameMemo.set(key, value);
    value.catch(() => pregameMemo.delete(key)); // never keep a failure
    if (pregameMemo.size > 40) pregameMemo.delete(pregameMemo.keys().next().value);
  }
  return pregameMemo.get(key);
};

// ---------- the stats each sport offers ----------

const n = (v) => (Number.isFinite(v) ? v : 0);
const sum =
  (...keys) =>
  (s) =>
    keys.reduce((t, k) => t + n(s[k]), 0);
// MLB innings "6.1" (6 and a third) -> 19 outs
const outs = (s) => {
  const ip = n(s.innings);
  return Math.floor(ip) * 3 + Math.round((ip % 1) * 10);
};

const NFL_QB = ['QB'];
const NFL_RUSH = ['QB', 'RB', 'FB'];
const NFL_CATCH = ['RB', 'FB', 'WR', 'TE'];
const PITCHER = /^(SP|RP|P)$/;
const GOALIE = /^G$/;

// key, label, props (ESPN prop type ids, first found wins), value (from a
// game's stats), for / only / skip (positions it applies to; all when
// missing), sgo (the NFL: SportsGameOdds' name for it, for DraftKings' prices,
// which ESPN doesn't give for the NFL)
export const PLAYER_STATS = {
  nba: [
    { key: 'pts', label: 'POINTS', props: ['1'], ladder: '218', value: sum('points') },
    { key: 'reb', label: 'REBOUNDS', props: ['3'], ladder: '220', value: sum('totalRebounds') },
    { key: 'ast', label: 'ASSISTS', props: ['2'], ladder: '219', value: sum('assists') },
    { key: '3pm', label: '3-POINTERS MADE', props: ['4'], ladder: '221', value: sum('threePointFieldGoalsMade') },
    { key: 'pra', label: 'PTS + REB + AST', props: ['90'], ladder: '225', value: sum('points', 'totalRebounds', 'assists') },
    { key: 'pr', label: 'PTS + REB', props: ['88'], ladder: '227', value: sum('points', 'totalRebounds') },
    { key: 'pa', label: 'PTS + AST', props: ['87'], ladder: '226', value: sum('points', 'assists') },
    { key: 'ra', label: 'REB + AST', props: ['89'], ladder: '327', value: sum('totalRebounds', 'assists') },
    { key: 'stl', label: 'STEALS', props: [], value: sum('steals') },
    { key: 'blk', label: 'BLOCKS', props: [], value: sum('blocks') },
  ],
  nfl: [
    {
      key: 'passYds',
      sgo: 'passing_yards',
      label: 'PASSING YARDS',
      props: ['8'],
      value: sum('passingYards'),
      for: NFL_QB,
    },
    {
      key: 'rushYds',
      sgo: 'rushing_yards',
      label: 'RUSHING YARDS',
      props: ['12'],
      value: sum('rushingYards'),
      for: NFL_RUSH,
    },
    {
      key: 'recYds',
      sgo: 'receiving_yards',
      label: 'RECEIVING YARDS',
      props: ['13'],
      value: sum('receivingYards'),
      for: NFL_CATCH,
    },
    {
      key: 'rec',
      sgo: 'receiving_receptions',
      label: 'RECEPTIONS',
      props: ['14'],
      value: sum('receptions'),
      for: NFL_CATCH,
    },
    {
      key: 'passTd',
      sgo: 'passing_touchdowns',
      label: 'PASSING TDs',
      props: ['10'],
      value: sum('passingTouchdowns'),
      for: NFL_QB,
    },
    {
      key: 'comp',
      sgo: 'passing_completions',
      label: 'COMPLETIONS',
      props: ['9'],
      value: sum('completions'),
      for: NFL_QB,
    },
    {
      key: 'att',
      sgo: 'passing_attempts',
      label: 'PASS ATTEMPTS',
      props: ['16'],
      value: sum('passingAttempts'),
      for: NFL_QB,
    },
    {
      key: 'int',
      sgo: 'passing_interceptions',
      label: 'INTERCEPTIONS',
      props: ['15'],
      value: sum('interceptions'),
      for: NFL_QB,
    },
    {
      key: 'carries',
      sgo: 'rushing_attempts',
      label: 'CARRIES',
      props: ['11'],
      value: sum('rushingAttempts'),
      for: NFL_RUSH,
    },
    {
      key: 'passRush',
      sgo: 'passing+rushing_yards',
      label: 'PASS + RUSH YARDS',
      props: ['18'],
      value: sum('passingYards', 'rushingYards'),
      for: NFL_QB,
    },
    {
      key: 'rushRec',
      sgo: 'rushing+receiving_yards',
      label: 'RUSH + REC YARDS',
      props: ['20'],
      value: sum('rushingYards', 'receivingYards'),
      for: NFL_CATCH,
    },
  ],
  nhl: [
    { key: 'pts', label: 'POINTS', props: ['1'], value: sum('points'), skip: GOALIE },
    { key: 'sog', label: 'SHOTS ON GOAL', props: ['42'], value: sum('shotsTotal'), skip: GOALIE },
    { key: 'goals', label: 'GOALS', props: ['230', '232'], value: sum('goals'), skip: GOALIE },
    { key: 'ast', label: 'ASSISTS', props: ['2'], value: sum('assists'), skip: GOALIE },
    { key: 'saves', label: 'SAVES', props: ['45'], value: sum('saves'), only: GOALIE },
    { key: 'ga', label: 'GOALS AGAINST', props: [], value: sum('goalsAgainst'), only: GOALIE },
  ],
  mlb: [
    { key: 'hits', label: 'HITS', props: ['53', '234'], value: sum('hits'), skip: PITCHER },
    {
      key: 'tb',
      label: 'TOTAL BASES',
      props: ['52', '236'],
      value: (s) => n(s.hits) + n(s.doubles) + 2 * n(s.triples) + 3 * n(s.homeRuns),
      skip: PITCHER,
      noBox: true, // the box score has no doubles or triples
    },
    { key: 'hr', label: 'HOME RUNS', props: ['240'], value: sum('homeRuns'), skip: PITCHER },
    { key: 'rbi', label: 'RBIs', props: ['59', '237'], value: sum('RBIs'), skip: PITCHER },
    { key: 'runs', label: 'RUNS', props: ['58', '244'], value: sum('runs'), skip: PITCHER },
    {
      key: 'hrr',
      label: 'HITS + RUNS + RBIs',
      props: ['56', '248'],
      value: sum('hits', 'runs', 'RBIs'),
      skip: PITCHER,
    },
    { key: 'bb', label: 'WALKS', props: ['251', '250'], value: sum('walks'), skip: PITCHER },
    { key: 'sb', label: 'STOLEN BASES', props: ['242'], value: sum('stolenBases'), skip: PITCHER, noBox: true },
    { key: 'k', label: 'STRIKEOUTS', props: ['46', '235'], value: sum('strikeouts'), only: PITCHER },
    { key: 'outs', label: 'OUTS RECORDED', props: ['57'], value: outs, only: PITCHER },
    { key: 'ha', label: 'HITS ALLOWED', props: ['54', '238'], value: sum('hits'), only: PITCHER },
    { key: 'er', label: 'EARNED RUNS', props: ['55', '247'], value: sum('earnedRuns'), only: PITCHER },
    { key: 'bba', label: 'WALKS ALLOWED', props: ['61', '239'], value: sum('walks'), only: PITCHER },
  ],
};

export const statFits = (stat, position) => {
  const pos = position || '';
  if (stat.for) return stat.for.includes(pos);
  if (stat.only) return stat.only.test(pos);
  if (stat.skip) return !stat.skip.test(pos);
  return true;
};

// the player's line for a stat: { line, over, under } or null
export const propFor = (props, playerId, stat) => {
  const mine = props?.[playerId];
  if (!mine || !stat?.props) return null;
  const type = stat.props.find((t) => mine[t]);
  return type ? mine[type] : null;
};

// DraftKings' ladder for a player's stat ("10+ points", "15+", ...): [[target,
// price], ...], or [] (the NBA; a stat's `ladder` is its ESPN type id)
export const rungsFor = (props, playerId, stat) => (stat?.ladder && props?.[playerId]?.[stat.ladder]?.rungs) || [];

// ---------- recent games ----------

// "9-17" under "fieldGoalsMade-fieldGoalsAttempted" -> both numbers
const statMap = (names, values) => {
  const out = {};
  (names || []).forEach((name, i) => {
    const raw = values?.[i];
    const parts = String(name).split('-');
    const vals = String(raw ?? '').split('-');
    if (parts.length > 1 && vals.length === parts.length) {
      parts.forEach((p, j) => {
        const v = Number(vals[j]);
        out[p] = Number.isFinite(v) ? v : null;
      });
    } else {
      const v = Number(raw);
      out[name] = raw === '' || raw === null || raw === undefined || !Number.isFinite(v) ? null : v;
    }
  });
  return out;
};

// A player's games, newest first: { id, date, opp, result, stats }. The NFL
// reads this and last season (16-17 games a season); the others this season.
export const getPlayerGames = async (lg, playerId, season) => {
  let games;
  if (lg === 'nfl') {
    const logs = await Promise.all(
      [season, season - 1].map((s) =>
        getPlayerGameLog(playerId, s)
          .then((log) => log.games)
          .catch(() => []),
      ),
    );
    games = logs.flat().map((g, i) => ({
      id: g.eventId,
      season: i < logs[0].length ? season : season - 1,
      date: g.date,
      opp: `${g.atVs === '@' ? '@' : 'vs'} ${g.opponentAbbr || ''}`.trim(),
      team: g.team || null, // his team in that game (he may have moved)
      result: g.result,
      preseason: Boolean(g.isPreseason),
      stats: g.stats,
    }));
  } else {
    const log = await getLeagueGameLog(lg, playerId);
    games = (log.games || []).map((g) => ({
      id: g.id,
      season,
      date: g.date,
      opp: g.opp,
      result: g.result,
      preseason: Boolean(g.preseason),
      stats: statMap(log.names, g.stats),
    }));
  }
  const seen = new Set();
  return games
    .filter((g) => (seen.has(g.id) ? false : seen.add(g.id)))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
};

// More history for SUGGESTED: the NFL's two seasons (getPlayerGames), the
// other leagues' this season and last; no preseason games. Newest first.
export const getPlayerHistory = async (lg, playerId, season) => {
  const now = await getPlayerGames(lg, playerId, season);
  let before = [];
  if (lg !== 'nfl' && season) {
    const log = await getLeagueGameLog(lg, playerId, season - 1).catch(() => null);
    before = (log?.games || []).map((g) => ({
      id: g.id,
      season: season - 1,
      date: g.date,
      opp: g.opp,
      result: g.result,
      preseason: Boolean(g.preseason),
      stats: statMap(log.names, g.stats),
    }));
  }
  const seen = new Set();
  return [...now, ...before]
    .filter((g) => !g.preseason && (seen.has(g.id) ? false : seen.add(g.id)))
    .sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
};

// A finished game as a chart's last bar when its list doesn't have it (his
// game log hasn't caught up yet, or the list is only the games before it), from
// the box score: stats, or nothing when there are none (he didn't play).
// A live game is added the same way, marked `live` (the chart breathes it and
// labels it LIVE; counts and averages leave it out): what he has so far,
// one bar more, so the games before it still number `count`.
// count: the bars in all (a finished game's: the oldest drops out to make room).
export const withFinalGame = (list, game, count, stats, opp) => {
  const state = game.status?.state;
  if ((state !== 'post' && state !== 'in') || !stats || list.some((g) => g.id === String(game.id))) return list;
  const prior = list.length >= count && state === 'post' ? list.slice(list.length - count + 1) : list;
  return [...prior, { id: String(game.id), date: game.date, opp, stats, ...(state === 'in' ? { live: true } : {}) }];
};

// the games that count (not a live game's bar)
export const doneGames = (games) => games.filter((g) => !g.live);

// "vs BOS" / "@ BOS": a game from one side's point of view
export const oppLabelOf = (game, side) =>
  `${side === 'home' ? 'vs' : '@'} ${game[side === 'home' ? 'away' : 'home']?.team?.abbreviation || ''}`;

// The games a chart shows for `game`: the last `count` before it, and for a
// finished game the game itself as the last one. Oldest first.
export const gamesForChart = (games, game, count = 10) => {
  const final = game.status?.state === 'post';
  const start = game.date ? new Date(game.date).getTime() : Infinity;
  return (games || [])
    .filter((g) => (g.id === String(game.id) ? final : !g.date || new Date(g.date).getTime() < start))
    .slice(0, count)
    .reverse();
};

// The most games a bar chart holds. It opens on the usual last 10; the older
// ones sit to their left and slide in (Dec 17). Only the shown games count.
export const CHART_MOST = 30;

// The games before a chart's shown ones (`shown`, oldest first), oldest
// first, so the chart reaches back to `most` games in all: from the same list
// gamesForChart reads, leaving out the games already shown.
export const olderGames = (games, game, shown, most = CHART_MOST) => {
  const room = most - shown.length;
  if (room <= 0) return [];
  const ids = new Set(shown.map((g) => g.id));
  return gamesForChart(games, game, most + 1)
    .filter((g) => !ids.has(g.id))
    .slice(-room);
};

// ---------- season stats (the row under a player's picture) ----------

const total = (games, f) => games.reduce((t, g) => t + n(f(g.stats || {})), 0);
const perGame = (games, f) => (games.length ? (total(games, f) / games.length).toFixed(1) : '—');
// .312 for averages and save rates; ERA and WHIP keep their leading 0
const rate = (num, den, digits = 3) => {
  if (!den) return '—';
  const text = (num / den).toFixed(digits);
  return digits === 3 ? text.replace(/^0\./, '.') : text;
};
const stat = (key) => (s) => s[key];

const SEASON_SETS = {
  nba: () => [
    ['MIN', (g) => perGame(g, stat('minutes'))],
    ['PTS', (g) => perGame(g, stat('points'))],
    ['REB', (g) => perGame(g, stat('totalRebounds'))],
    ['AST', (g) => perGame(g, stat('assists'))],
    ['3PM', (g) => perGame(g, stat('threePointFieldGoalsMade'))],
  ],
  nhl: (pos) =>
    GOALIE.test(pos)
      ? [
          ['SV', (g) => total(g, stat('saves'))],
          ['GA', (g) => total(g, stat('goalsAgainst'))],
          ['SV%', (g) => rate(total(g, stat('saves')), total(g, stat('shotsAgainst')))],
          ['SO', (g) => total(g, stat('shutouts'))],
        ]
      : [
          ['G', (g) => total(g, stat('goals'))],
          ['A', (g) => total(g, stat('assists'))],
          ['PTS', (g) => total(g, stat('points'))],
          ['SOG', (g) => total(g, stat('shotsTotal'))],
          ['+/-', (g) => total(g, stat('plusMinus'))],
        ],
  mlb: (pos) =>
    PITCHER.test(pos)
      ? [
          [
            'IP',
            (g) => {
              const o = total(g, outs);
              return `${Math.floor(o / 3)}.${o % 3}`;
            },
          ],
          ['K', (g) => total(g, stat('strikeouts'))],
          ['ERA', (g) => rate(total(g, stat('earnedRuns')) * 27, total(g, outs), 2)],
          ['WHIP', (g) => rate((total(g, stat('hits')) + total(g, stat('walks'))) * 3, total(g, outs), 2)],
        ]
      : [
          ['AVG', (g) => rate(total(g, stat('hits')), total(g, stat('atBats')))],
          ['HR', (g) => total(g, stat('homeRuns'))],
          ['RBI', (g) => total(g, stat('RBIs'))],
          ['R', (g) => total(g, stat('runs'))],
          ['SB', (g) => total(g, stat('stolenBases'))],
        ],
};

// The player's season to date (before `game`, or through it once it's
// final): { season, items: [{ label, value }] }, GP first. The NFL uses the TD
// cards' own season line (and last season early on).
export const seasonStats = (lg, position, games, game) => {
  const played = gamesForChart(games, game, Infinity);
  if (lg === 'nfl') {
    return seasonStatLine(
      played.map((g) => ({ ...g, eventId: g.id })),
      position || 'WR',
      game.season,
    );
  }
  if (!played.length || !SEASON_SETS[lg]) return null;
  return {
    season: String(game.season || ''),
    items: [
      { label: 'GP', value: played.length },
      ...SEASON_SETS[lg](position || '').map(([label, fn]) => ({ label, value: fn(played) })),
    ],
  };
};

// ---------- this game: did he make it? ----------

// The game's box score (ESPN's summary, the same request the box score and
// score rows make), as { athleteId: stats } with the game logs' names.
// Box scores split some numbers ("9-17", "18/38") and name a few
// differently; the NHL lists no points (goals + assists).
const BOX_NAMES = { rebounds: 'totalRebounds', 'fullInnings.partInnings': 'innings' };
const SUMMARY_PATHS = { nfl: 'football/nfl', nba: 'basketball/nba', mlb: 'baseball/mlb', nhl: 'hockey/nhl' };

export const parseBoxStats = (json) => {
  const out = {};
  (json?.boxscore?.players || []).forEach((team) =>
    (team?.statistics || []).forEach((category) => {
      const keys = category?.keys || category?.names || [];
      (category?.athletes || []).forEach((a) => {
        const id = a?.athlete?.id ? String(a.athlete.id) : null;
        if (!id) return;
        if (!out[id]) out[id] = {};
        const stats = out[id];
        keys.forEach((key, i) => {
          const raw = String(a.stats?.[i] ?? '');
          const names = key.split(/[-/]/);
          const values = names.length > 1 ? raw.split(/[-/]/) : [raw];
          if (values.length !== names.length) return;
          names.forEach((name, j) => {
            const v = Number(values[j]);
            const k = BOX_NAMES[name] || name;
            // first wins: a QB's passing interceptions, not a defender's
            if (stats[k] === undefined && values[j] !== '' && Number.isFinite(v)) stats[k] = v;
          });
        });
      });
    }),
  );
  Object.values(out).forEach((st) => {
    if (st.points === undefined && (st.goals !== undefined || st.assists !== undefined)) {
      st.points = n(st.goals) + n(st.assists);
    }
  });
  return out;
};

export const getGameStats = async (lg, game) => {
  const live = game.status?.state === 'in';
  const json = await fetchJson(
    `https://site.api.espn.com/apis/site/v2/sports/${SUMMARY_PATHS[lg]}/summary?event=${game.id}`,
    {
      ttlMs: live ? 20 * 1000 : 12 * 60 * MIN,
    },
  );
  return parseBoxStats(json);
};

// whether a game's number makes the line: over it, or (a "1+" market) at least it
export const madeLine = (value, prop) =>
  Boolean(prop) &&
  Number.isFinite(value) &&
  (prop.atLeast !== undefined && prop.atLeast !== null ? value >= prop.atLeast : value > prop.line);

// His stats in `game` once it has started: its line in his game log (a
// finished game, once ESPN has added it), else the box score (none for a stat
// the box score can't give).
export const statsInGame = (games, game, boxStats, stat) => {
  if (!game.status || game.status.state === 'pre') return null;
  const logged = (games || []).find((g) => g.id === String(game.id));
  if (logged) return logged.stats;
  return stat?.noBox ? null : boxStats || null;
};
