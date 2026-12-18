// SETTINGS > ALL GAMES: the longest repeating runs across every game shown for
// the day (the NFL: the week), longest first, up to 15 (PATTERNS), and its
// players' STREAKS / HOT / COLD (findAllRuns), the top 15 of each:
//   - player props, as PLAYER STATS > PATTERNS finds them (findPatterns), for
//     each game's best-known players;
//   - each team's moneyline (won / lost), spread (covered / didn't) and
//     over/under results in its finished games this season. The lines those
//     games were played against come from the model's stored grades (every
//     graded game has one spread and one total pick, with its line and result).
// A run is the same order of results coming round at least twice
// (findPattern); each entry says what's due next if it keeps going, and the
// bet that is, at today's line (the model's stored lines for the game).

import { RUN_KINDS, findAllRuns, findPattern, findPatterns, keepRuns } from './suggestions';
import { getGamePlayers } from './gamePlayers';
import { getGameStats, getPlayerProps, propFor } from './playerProps';
import { getBookOdds, playerMarketsFor } from './sportsbookOdds';
import { graderFor, picksForGame } from './modelGrading';
import { getTeamSchedule } from './espnService';
import { getLeagueTeamSchedule, LEAGUES } from '../league/leagueApi';
import { addEvidence } from './patternEvidence';

// (Dec 15: SETTINGS > ALL GAMES shows the top 15 of each: STREAKS, HOT, COLD
// and PATTERNS, all found in the same look through the games)
export const TOP_PATTERNS = 15;
const PLAYERS_PER_GAME = 8; // the best-known players looked at in each game
const PLAYER_RUNS_PER_GAME = 8;
const RUN_PLAYERS_PER_GAME = 12; // for STREAKS / HOT / COLD (the 8 above among them)
const RUN_GAMES = 20; // how far back a run is followed

const has = (v) => v !== null && v !== undefined;
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const signed = (v) => (v > 0 ? `+${fmt(v)}` : v === 0 ? 'PK' : fmt(v));

// A player's line in a stat, with DraftKings' prices: ESPN's, priced from the
// SportsGameOdds slate (NFL) when it has the same line; the slate's own when
// ESPN has none. (PLAYER STATS uses the same.)
export const lineForOf = (props, bookOdds) => (p, s) => {
  const espn = propFor(props, p.id, s);
  const book = s?.sgo ? playerMarketsFor(bookOdds, p.name)?.props?.[s.sgo] : null;
  if (!book) return espn;
  if (!espn) return book;
  if (has(espn.over)) return espn;
  return book.line === espn.line ? { ...espn, over: book.over, under: book.under } : espn;
};

// ---------- teams ----------

export const MARKET_LABEL = (lg) => ({
  winner: 'MONEYLINE',
  spread: LEAGUES[lg]?.lineLabel || 'SPREAD',
  total: 'OVER/UNDER',
});

// what each result is called: [the 'O' one, the 'U' one]
const WORDS = {
  winner: ['win', 'loss'],
  spread: ['cover', 'no cover'],
  total: ['over', 'under'],
};
const A = {
  win: 'a win',
  loss: 'a loss',
  cover: 'a cover',
  'no cover': 'no cover',
  over: 'an over',
  under: 'an under',
};

// The team's finished games this season before this one, oldest first.
const teamSchedule = async (lg, teamId, game) => {
  if (lg !== 'nfl') return getLeagueTeamSchedule(lg, teamId, game.season);
  const parts = await Promise.all([
    getTeamSchedule(teamId, game.season, 2),
    game.seasonType === 3 ? getTeamSchedule(teamId, game.season, 3) : [],
  ]);
  return parts.flat();
};

// "BOS -5.5" -> { abbr: 'BOS', line: -5.5 }; "UNDER 220.5" -> { side: 'under', line: 220.5 }
const parseSpread = (label) => {
  const m = String(label || '').match(/^(\S+)\s+(PK|[+-]?\d+(?:\.\d+)?)$/i);
  return m ? { abbr: m[1], line: /pk/i.test(m[2]) ? 0 : Number(m[2]) } : null;
};
const parseTotal = (label) => {
  const m = String(label || '').match(/^(OVER|UNDER)\s+(\d+(?:\.\d+)?)$/i);
  return m ? Number(m[2]) : null;
};
const charOf = (v) => (v > 0 ? 'O' : v < 0 ? 'U' : null);

// One finished game from the team's side: its margin, its margin against the
// spread it played to and the points against the total (null where the line
// isn't known).
const resultOf = async (lg, g, teamId) => {
  const home = g.home?.teamId === String(teamId);
  const mine = home ? g.home : g.away;
  const opp = home ? g.away : g.home;
  if (!has(mine?.score) || !has(opp?.score)) return null;
  const grade = await graderFor(lg)({ ...g, status: { ...(g.status || {}), state: 'post' } }).catch(() => null);
  const bet = (key) => grade?.bets?.find((b) => b.key === key)?.label;
  const margin = mine.score - opp.score;
  const spread = parseSpread(bet('spread'));
  let myLine = null;
  if (spread && spread.abbr === mine.team?.abbreviation) myLine = spread.line;
  else if (spread && spread.abbr === opp.team?.abbreviation) myLine = -spread.line;
  const total = parseTotal(bet('total'));
  return {
    id: g.id,
    date: g.date,
    opp: `${home ? 'vs' : '@'} ${opp.team?.abbreviation || ''}`,
    score: `${mine.score}-${opp.score}`,
    winner: margin,
    spread: has(myLine) ? margin + myLine : null,
    spreadLine: myLine,
    total: has(total) ? mine.score + opp.score - total : null,
    totalLine: total,
  };
};

// The bet a run says is due, at today's line: { text, price, team }.
const dueBet = (market, next, side, game, lines) => {
  const otherSide = side === 'home' ? 'away' : 'home';
  const onSide = next === 'O' ? side : otherSide; // the team the bet is on (moneyline, spread)
  const team = game[onSide]?.team;
  const ln = lines?.[onSide];
  if (market === 'winner') return { text: `${team?.abbreviation || ''} ML`, price: ln?.moneyLine ?? null, team };
  if (market === 'spread') {
    return {
      text: has(ln?.spreadLine)
        ? `${team?.abbreviation || ''} ${signed(ln.spreadLine)}`
        : `${team?.abbreviation || ''} TO COVER`,
      price: ln?.spreadOdds ?? null,
      team,
    };
  }
  const t = lines?.total;
  const word = next === 'O' ? 'OVER' : 'UNDER';
  return {
    text: has(t?.line) ? `${word} ${fmt(t.line)}` : word,
    price: (next === 'O' ? t?.overOdds : t?.underOdds) ?? null,
    team: null,
  };
};

// Did the due bet win? (a finished game; null for a push or no line)
const teamOutcome = (entry, game, lines) => {
  if (game.status?.state !== 'post') return null;
  const a = game.away?.score;
  const h = game.home?.score;
  if (!has(a) || !has(h)) return null;
  const { market, next, side } = entry;
  const onSide = next === 'O' ? side : side === 'home' ? 'away' : 'home';
  const margin = onSide === 'home' ? h - a : a - h;
  let v = null;
  if (market === 'winner') v = margin;
  else if (market === 'spread' && has(lines?.[onSide]?.spreadLine)) v = margin + lines[onSide].spreadLine;
  else if (market === 'total' && has(lines?.total?.line)) v = (a + h - lines.total.line) * (next === 'O' ? 1 : -1);
  return v === null || v === 0 ? null : v > 0;
};

// A finished game from one team's side, against the game's own lines (the
// stored ones the picks were frozen with), like resultOf's rows; null before
// it's over.
const thisGameRow = (game, side, lines) => {
  if (game.status?.state !== 'post') return null;
  const other = side === 'home' ? 'away' : 'home';
  const mine = game[side]?.score;
  const theirs = game[other]?.score;
  if (!has(mine) || !has(theirs)) return null;
  const margin = mine - theirs;
  const myLine = lines?.[side]?.spreadLine;
  const total = lines?.total?.line;
  return {
    id: String(game.id),
    date: game.date,
    opp: `${side === 'home' ? 'vs' : '@'} ${game[other]?.team?.abbreviation || ''}`,
    score: `${mine}-${theirs}`,
    winner: margin === 0 ? null : margin,
    spread: has(myLine) && margin + myLine !== 0 ? margin + myLine : null,
    spreadLine: has(myLine) ? myLine : null,
    total: has(total) && mine + theirs !== total ? mine + theirs - total : null,
    totalLine: has(total) ? total : null,
  };
};

const teamRuns = async (lg, game, side, lines) => {
  const me = game[side];
  if (!me?.teamId) return [];
  const start = game.date ? new Date(game.date).getTime() : Infinity;
  const schedule = await teamSchedule(lg, me.teamId, game).catch(() => []);
  const past = schedule
    .filter(
      (g) =>
        g.status?.state === 'post' &&
        g.id !== String(game.id) &&
        g.seasonType !== 1 &&
        (!g.date || new Date(g.date).getTime() < start),
    )
    .slice(-(RUN_GAMES + 4)); // a few spare for pushes
  const rows = (await Promise.all(past.map((g) => resultOf(lg, g, me.teamId)))).filter(Boolean);
  // a finished game itself, against its own lines: the chart's last bar
  const current = thisGameRow(game, side, lines);
  return ['winner', 'spread', 'total']
    .map((market) => {
      const games = rows.filter((r) => charOf(r[market]) !== null).slice(-RUN_GAMES);
      const seq = games.map((r) => charOf(r[market])).join('');
      const pattern = findPattern(seq);
      if (!pattern) return null;
      const entry = {
        kind: 'team',
        key: `${game.id}-${side}-${market}`,
        game,
        side,
        team: me.team,
        market,
        next: pattern.next,
      };
      const bet = dueBet(market, pattern.next, side, game, lines);
      // the bet if it breaks
      const breakBet = dueBet(market, pattern.next === 'O' ? 'U' : 'O', side, game, lines);
      return {
        ...entry,
        pattern,
        seq,
        games,
        current: current && has(current[market]) ? current : null,
        bet,
        breakBet,
        won: teamOutcome(entry, game, lines),
        popularity: 1,
      };
    })
    .filter(Boolean);
};

// in plain words
export const teamPatternWords = (entry, lg) => {
  const { pattern, market, team, bet } = entry;
  const [o, u] = WORDS[market];
  const said = pattern.cycle
    .split('')
    .map((c) => (c === 'O' ? o : u))
    .join(', ');
  const rounds = Math.floor(pattern.length / pattern.cycle.length);
  const name = team?.displayName || team?.abbreviation || 'This team';
  const what = market === 'winner' ? '' : ` against the ${MARKET_LABEL(lg)[market].toLowerCase()}`;
  const nextWord = pattern.next === 'O' ? o : u;
  return [
    `${name}${what}: ${said}, repeating for their last ${pattern.length} games (${rounds} times round).`,
    `If it keeps going, ${A[nextWord]} is due next: ${bet.text}${has(bet.price) ? '' : ' (no price yet)'}.`,
  ];
};

// ---------- players ----------

// one game's player patterns and STREAKS / HOT / COLD:
// { patterns: [...], streak: [...], hot: [...], cold: [...] }
const playerRuns = async (lg, game, onPlayer) => {
  const final = game.status?.state === 'post';
  const [players, props, book, box] = await Promise.all([
    getGamePlayers(lg, game).catch(() => []),
    getPlayerProps(lg, game.id, { final }).catch(() => null),
    lg === 'nfl' ? getBookOdds(game).catch(() => null) : null,
    // a finished game's box score: its bar on each chart, and whether the due side won
    final ? getGameStats(lg, game).catch(() => null) : null,
  ]);
  const none = { patterns: [], streak: [], hot: [], cold: [] };
  if (!props || !players.length) return none;
  const bookOdds = book?.odds || null;
  const tdPrice =
    lg === 'nfl' && bookOdds ? (p) => playerMarketsFor(bookOdds, p.name)?.anytimeTd?.yes?.price ?? null : null;
  const lineFor = lineForOf(props, bookOdds);
  const [{ found }, runs] = await Promise.all([
    findPatterns({
      lg,
      game,
      players,
      lineFor,
      tdPrice,
      onProgress: onPlayer,
      maxPlayers: PLAYERS_PER_GAME,
      limit: PLAYER_RUNS_PER_GAME,
    }),
    findAllRuns({ lg, game, players, lineFor, tdPrice, maxPlayers: RUN_PLAYERS_PER_GAME, limit: TOP_PATTERNS }).catch(
      () => none,
    ),
  ]);
  const tag = (prefix) => (f) => ({
    ...f,
    kind: 'player',
    key: `${prefix}${game.id}-${f.player.id}-${f.stat.key}`,
    game,
    boxStats: box?.[f.player.id] || null,
    // (the box score is in: no stats of his there means he didn't play)
    boxLoaded: Boolean(box && Object.keys(box).length),
  });
  return {
    patterns: found.map(tag('')),
    ...Object.fromEntries(RUN_KINDS.map((k) => [k, (runs[k] || []).map(tag(`${k}-`))])),
  };
};

// ---------- all together ----------

// One game's runs: both teams' and its players' patterns, and its players'
// STREAKS / HOT / COLD.
const gameRuns = async (lg, game) => {
  const stored = await picksForGame(lg, game).catch(() => null);
  const lines = stored?.lines || null;
  const [away, home, players] = await Promise.all([
    teamRuns(lg, game, 'away', lines),
    teamRuns(lg, game, 'home', lines),
    playerRuns(lg, game),
  ]);
  return { ...players, patterns: [...away, ...home, ...players.patterns] };
};

const emptyAll = () => ({ patterns: [], streak: [], hot: [], cold: [] });

// The longest runs once every game is looked through, with their evidence:
// { found (PATTERNS), streak, hot, cold, games, runs }.
const finish = async (lg, list, all) => {
  const rounds = (e) => e.pattern.length / e.pattern.cycle.length;
  const patterns = [...all.patterns].sort(
    (a, b) => b.pattern.length - a.pattern.length || rounds(b) - rounds(a) || (b.popularity || 0) - (a.popularity || 0),
  );
  const found = patterns.slice(0, TOP_PATTERNS);
  // the 15 longest whatever their length (STREAKS: 3 in a row and up)
  const runs = Object.fromEntries(RUN_KINDS.map((k) => [k, keepRuns(k, all[k], TOP_PATTERNS, { fill: true })]));
  // what else backs each one up or says it'll break (every run found counts for the ones that go together)
  await Promise.all([
    addEvidence({ lg, entries: found, pool: patterns }).catch(() => null),
    ...RUN_KINDS.map((k) => addEvidence({ lg, entries: runs[k] }).catch(() => null)),
  ]);
  return { found, ...runs, games: list.length, runs: patterns.length };
};

// One look through a day's games, shared: the page starts it in the
// background once it has settled (one game at a time), and opening PATTERNS
// joins it, adding more games at once, or starts it if it hasn't begun. Kept
// 30 minutes, so opening PATTERNS again is instant; a game starting or
// finishing makes a new one.
const FOREGROUND_GAMES = 4; // games looked at together once PATTERNS is open
const KEEP_MS = 30 * 60 * 1000;
const looks = new Map(); // key -> look

const lookKey = (lg, list) => `${lg}|${list.map((g) => `${g.id}:${g.status?.state || ''}`).join(',')}`;

const startLook = (lg, list) => {
  const look = {
    at: Date.now(),
    queue: [...list],
    all: emptyAll(),
    done: 0,
    of: list.length,
    workers: 0,
    listeners: new Set(),
  };
  look.promise = new Promise((resolve, reject) => {
    look.resolve = resolve;
    look.reject = reject;
  });
  if (!list.length) finish(lg, list, emptyAll()).then(look.resolve, look.reject);
  return look;
};

const addWorkers = (lg, list, look, count) => {
  const worker = async () => {
    while (look.queue.length) {
      const game = look.queue.shift();
      // eslint-disable-next-line no-await-in-loop
      const runs = await gameRuns(lg, game).catch(() => emptyAll());
      Object.keys(look.all).forEach((k) => look.all[k].push(...(runs[k] || [])));
      look.done += 1;
      look.listeners.forEach((fn) => fn(look.done, look.of));
    }
    look.workers -= 1;
    if (look.workers === 0 && look.done === look.of && !look.finishing) {
      look.finishing = true;
      finish(lg, list, look.all).then(look.resolve, (error) => {
        looks.delete(lookKey(lg, list));
        look.reject(error);
      });
    }
  };
  while (look.workers < count && look.queue.length) {
    look.workers += 1;
    worker();
  }
};

// { found, games, runs } for the games shown. onProgress(done, of): games
// looked through so far. background: one game at a time (the page's quiet
// loading); otherwise several.
export const loadDayPatterns = ({ lg, games, onProgress = null, background = false }) => {
  const list = (games || []).filter((g) => g?.id && g.away?.teamId && g.home?.teamId);
  const key = lookKey(lg, list);
  let look = looks.get(key);
  if (!look || Date.now() - look.at > KEEP_MS) {
    look = startLook(lg, list);
    looks.set(key, look);
    if (looks.size > 12) looks.delete(looks.keys().next().value);
  }
  if (onProgress) {
    look.listeners.add(onProgress);
    if (look.done) onProgress(look.done, look.of);
    look.promise.finally(() => look.listeners.delete(onProgress)).catch(() => null);
  }
  addWorkers(lg, list, look, background ? 1 : FOREGROUND_GAMES);
  return look.promise;
};

// a key for the page's background task: the same games in the same states
export const dayPatternsKey = (lg, games) =>
  lookKey(
    lg,
    (games || []).filter((g) => g?.id && g.away?.teamId && g.home?.teamId),
  );
