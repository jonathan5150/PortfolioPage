// PLAYER STATS > PARLAY (every sport with player stats) and the NFL's TDs >
// PARLAY / LONGSHOTS: the game's player prop legs most likely to come in,
// each with a short analyst's write-up of why.
//
// Every DraftKings line for the game's best-known players is weighed both
// ways with SUGGESTED's model (suggestions.js weigh), tuned here to trust the
// long run (his season, his last two seasons) over the last few games: a hot
// streak or a long repeating over / under pattern is no reason to bet it
// (Jonathan, Dec 17). What counts is the other way round: a player overdue
// against his own rate (no interception in 6 straight from a QB who throws
// one in 45% of games) gets a real push toward breaking the run (dueOf).
// Overs first (Jonathan's friends bet overs): a line's over is kept whenever
// it's good enough, and an under only goes on a slip when no over is left.
// Left out: a player just back from time off or a line far from his numbers
// (usually news), a price that claims too big an edge, anything under 52%.
//
// A parlay always has at least 4 legs and pays at least +1000 (PARLAY_MIN):
// it starts on the likeliest legs and, short of +1000, swaps or adds the legs
// that give up the least chance for the most price. It's spread out: one leg
// a player, a few a team at most (TDs: 2 a team, never two at one position),
// and no two legs that work against each other (an NFL QB's under with his
// receiver's over). The NFL's always carries one anytime TD leg, the scorer
// we're surest of for good reasons, not just the shortest price.
//
// Once the game has started the legs are weighed against the lines it had
// before the start (getPregameProps), not DraftKings' in-game ones.
import { TUNE, candidatesOf, historiesOf, popularityOf, weigh } from './suggestions';
import { defenseRank, getTeamTable, scoresWithTeam, scoringOutlook } from './patternEvidence';
import { picksForGame } from './modelGrading';
import { madeLine } from './playerProps';

export const PARLAY_MIN = { legs: 4, decimal: 11 }; // 4 legs and +1000 at least
export const TD_PARLAY_MIN = { legs: 3, decimal: 11 }; // the TD parlay: 3 legs
const MAX_LEGS = 8;
const MAX_PLAYERS = 20; // the best-known players looked at
const MIN_CHANCE = 0.52;
const MIN_CHANCE_DUE = 0.4; // an overdue over at a fair price or better
const MIN_EV = -0.04; // a price this much worse than our chance is left out
// the long run over the last few games: fitted average 15% last 5, 25% last
// 10, 60% season; chance 45% fitted curve, 15% last 10, 40% season; a
// repeating pattern counts a little for its breaking
const PARLAY_TUNE = {
  ...TUNE,
  maxFav: -250,
  maxDog: 200,
  form: [0.15, 0.25, 0.6],
  blend: [0.45, 0.15, 0.4],
  pattern: -0.015,
};
const TD_TUNE = { ...PARLAY_TUNE, maxDog: 300 }; // an anytime TD leg can be a little longer
const ASSUMED_PRICE = -110; // a started game's line with no price kept (the NFL's, often)

const has = (v) => v !== null && v !== undefined && !Number.isNaN(v);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const median = (xs) => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const one = (v) => {
  const r = Math.round(v * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};
const tenth = (v) => (Math.round(v * 10) / 10).toFixed(1);
const pct = (p) => `${Math.round(p * 100)}%`;
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const DAY = 24 * 3600 * 1000;

// ---------- odds ----------

export const decimalOdds = (ml) => (ml < 0 ? 1 + 100 / -ml : 1 + ml / 100);
export const americanOdds = (dec) => (dec >= 2 ? Math.round((dec - 1) * 100) : Math.round(-100 / (dec - 1)));
const impliedOf = (ml) => (ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100));
const fmtPrice = (ml) => (ml > 0 ? `+${ml}` : String(ml));

// ---------- the NFL's touchdowns: a player's record and the angles ----------

const isQb = (position) => String(position || '').toUpperCase() === 'QB';
// position groups, for spreading a TD parlay out
export const groupOf = (position) => {
  const p = String(position || '').toUpperCase();
  if (p === 'RB' || p === 'FB') return 'RB';
  if (p === 'WR' || p === 'TE') return 'REC';
  return p || null;
};
const tdsIn = (g, qb) => (g.stats?.rushingTouchdowns || 0) + (qb ? 0 : g.stats?.receivingTouchdowns || 0);
const playedIn = (g) => g.stats && Object.keys(g.stats).length > 0 && !g.isPreseason && !g.preseason;
const oppOf = (g) => g.opponentAbbr || String(g.opp || '').split(' ').pop();

// his touchdowns this season and last, from his games (either log's shape)
export const tdRecord = (games, season, position) => {
  const qb = isQb(position);
  const played = (games || []).filter(playedIn);
  const now = played.filter((g) => Number(g.season) === Number(season));
  const last = played.filter((g) => Number(g.season) === Number(season) - 1);
  const sum = (list) => list.reduce((t, g) => t + tdsIn(g, qb), 0);
  const recent = now.slice(0, 5);
  return {
    qb,
    now,
    gamesThis: now.length,
    tdThis: sum(now),
    scoredThis: now.filter((g) => tdsIn(g, qb) > 0).length,
    gamesLast: last.length,
    tdLast: sum(last),
    recentOf: recent.length,
    recentScored: recent.filter((g) => tdsIn(g, qb) > 0).length,
  };
};

// Why a player might score, beyond his rate: a revenge game, overdue (a big
// scorer last season gone dry, or a dry spell long for his rate), yards
// without touchdowns, his workload, his games against this opponent, the
// points his team is expected to score, the defense.
// [{ key, cat, weight (more: stronger; below 0: against), text }],
// strongest first.
// teamGames: the most games anyone on his team has played this season (to
// tell "he has played every game"); defense: { most (1: allows the most
// touchdowns or points), of, what }
export const tdAngles = ({
  games,
  season,
  position,
  oppAbbr,
  teamGames = null,
  teamPoints = null,
  normPoints = 22.5,
  defense = null,
}) => {
  const rec = tdRecord(games, season, position);
  const played = (games || []).filter(playedIn);
  const out = [];
  const add = (key, cat, weight, text) => out.push({ key, cat, weight, text });
  const sum = (list) => list.reduce((t, g) => t + tdsIn(g, rec.qb), 0);
  // a former team
  const withThem = oppAbbr ? played.filter((g) => g.team && g.team === oppAbbr) : [];
  if (withThem.length) {
    const latest = Number(withThem[0].season);
    const when = latest === Number(season) ? 'earlier this season' : latest === Number(season) - 1 ? 'last season' : String(latest);
    add('revenge', 'REVENGE', 3, `Played for ${oppAbbr} ${when}: ${plural(sum(withThem), 'TD')} in ${withThem.length} games`);
  }
  // a big scorer last season, dry this season while playing
  let due = false;
  if (rec.tdLast >= 6 && rec.gamesLast >= 8 && rec.tdLast / rec.gamesLast >= 0.4 && rec.gamesThis >= 5 && rec.tdThis <= 1) {
    const every = teamGames && rec.gamesThis >= teamGames;
    add('due', 'DUE', 3, `${rec.tdLast} TDs last season, ${rec.tdThis === 0 ? 'none' : 'one'} in ${rec.gamesThis} games this year${every ? ' (every game)' : ''}`);
    due = true;
  }
  // a dry spell long for his rate
  if (!due && played.length >= 8) {
    const scored = played.filter((g) => tdsIn(g, rec.qb) > 0).length;
    const rate = scored / played.length;
    let dry = 0;
    while (dry < played.length && tdsIn(played[dry], rec.qb) === 0) dry += 1;
    if (dry >= 3 && rate >= 0.3 && (1 - rate) ** dry < 0.25)
      add('dry', 'DUE', 2.5, `No TD in ${dry} straight; scores in ${pct(rate)} of his games`);
  }
  // yards without touchdowns
  const yards = rec.now.reduce(
    (t, g) => t + (g.stats?.rushingYards || 0) + (rec.qb ? 0 : g.stats?.receivingYards || 0),
    0,
  );
  if (!rec.qb && rec.gamesThis >= 4 && yards >= 400 && rec.tdThis <= 2 && yards / Math.max(1, rec.tdThis) >= 300)
    add('yards', 'YARDS', 2, `${yards} scrimmage yards, only ${plural(rec.tdThis, 'TD')}`);
  // his workload over his last four
  const last4 = rec.now.slice(0, 4);
  if (last4.length >= 3) {
    const avg = (fn) => mean(last4.map(fn));
    const pos = String(position || '').toUpperCase();
    const n = last4.length;
    if (pos === 'RB' || pos === 'FB') {
      const touches = avg((g) => (g.stats?.rushingAttempts || 0) + (g.stats?.receptions || 0));
      if (touches >= 14) add('usage', 'WORKLOAD', 2, `${one(touches)} touches a game, last ${n}`);
      else if (touches < 7) add('usage', 'WORKLOAD', -2, `Only ${one(touches)} touches a game, last ${n}`);
    } else if (pos === 'WR' || pos === 'TE') {
      const targets = avg((g) => g.stats?.receivingTargets || 0);
      if (targets >= 7) add('usage', 'WORKLOAD', 2, `${one(targets)} targets a game, last ${n}`);
      else if (targets < 3.5) add('usage', 'WORKLOAD', -2, `Only ${one(targets)} targets a game, last ${n}`);
    } else if (rec.qb) {
      const runs = avg((g) => g.stats?.rushingAttempts || 0);
      if (runs >= 6) add('usage', 'WORKLOAD', 2, `${one(runs)} runs a game, last ${n}`);
    }
  }
  // his games against them
  const vs = oppAbbr ? played.filter((g) => oppOf(g) === oppAbbr && g.team !== oppAbbr) : [];
  const vsScored = vs.filter((g) => tdsIn(g, rec.qb) > 0).length;
  if (vs.length >= 2 && vsScored / vs.length >= 0.5) add('vs', `VS ${oppAbbr}`, 2, `Scored in ${vsScored} of ${vs.length}`);
  // the points his team is expected to score
  if (teamPoints) {
    if (teamPoints >= normPoints * 1.07)
      add('points', 'TEAM TOTAL', 2, `Projected ${one(teamPoints)} points (league ${one(normPoints)})`);
    else if (teamPoints <= normPoints * 0.9)
      add('points', 'TEAM TOTAL', -2, `Projected only ${one(teamPoints)} points (league ${one(normPoints)})`);
  }
  // the defense
  if (defense?.most && defense.of) {
    const quarter = Math.ceil(defense.of / 4);
    const what = defense.what || 'points';
    if (defense.most <= quarter) add('defense', 'DEFENSE', 2, `${oppAbbr} allows the ${ord(defense.most)}-most ${what}`);
    else if (defense.most > defense.of - quarter)
      add('defense', 'DEFENSE', -2, `${oppAbbr} allows the ${ord(defense.of + 1 - defense.most)}-fewest ${what}`);
  }
  return out.sort((a, b) => b.weight - a.weight);
};

const angleBonus = (angles) => angles.reduce((t, a) => t + a.weight, 0);
// how sure we are of an anytime TD leg: our chance, its value, and good reasons
export const tdScore = (p, ev, angles) => p + 0.5 * Math.max(0, ev || 0) + 0.015 * angleBonus(angles || []);

// TDs > LONGSHOTS: priced at LONGSHOT_MIN or longer (+200 when fewer than
// LONGSHOTS are), best value first, counting the angles (a revenge game, a
// scorer gone dry, yards without touchdowns...), 2 a team at most.
// entries: [{ key, price, player, pick: { td }, angles }]
export const LONGSHOTS = 3;
export const LONGSHOT_MIN = 250;
export const longshotsOf = (entries) => {
  const value = (e) => (e.pick.td.probability / 100) * decimalOdds(e.price) - 1;
  const priced = entries.filter((e) => e.pick && has(e.price));
  let pool = priced.filter((e) => e.price >= LONGSHOT_MIN);
  if (pool.length < LONGSHOTS) pool = priced.filter((e) => e.price >= 200);
  const ranked = pool
    .map((e) => ({ ...e, ev: value(e), score: value(e) + 0.03 * angleBonus(e.angles || []) }))
    .sort((a, b) => b.score - a.score);
  const out = [];
  ranked.forEach((e) => {
    if (out.length >= LONGSHOTS) return;
    if (out.filter((o) => o.player.teamSide === e.player.teamSide).length >= 2) return;
    out.push(e);
  });
  // (one team picked: whoever's left)
  ranked.forEach((e) => {
    if (out.length < LONGSHOTS && !out.includes(e)) out.push(e);
  });
  return out;
};

// ---------- the legs ----------

export const legKey = (playerId, statKey, side) => `${playerId}|${statKey}|${side}`;

// how a leg ranks: our chance first, a little for value and for how well
// known he is
const confidenceOf = (x) => x.p + 0.25 * Math.max(0, x.ev) + 0.015 * (x.popularity || 0);

// Overdue: his current run against this line, measured against his own
// rate over his last 60 games (two seasons). A run the other side should
// have broken by now (the chance of one this long under 25%) is due:
// { runSide, length, otherRate (how often the other side comes in), odds
// (the chance of a run this long), of, due }
export const dueOf = (games, stat, prop) => {
  const marks = (games || []).slice(0, 60).map((g) => madeLine(stat.value(g.stats || {}), prop));
  if (marks.length < 10) return null;
  let n = 0;
  while (n < marks.length && marks[n] === marks[0]) n += 1;
  const overRate = marks.filter(Boolean).length / marks.length;
  const runSide = marks[0] ? 'over' : 'under';
  const otherRate = runSide === 'under' ? overRate : 1 - overRate;
  const odds = (1 - otherRate) ** n;
  return { runSide, length: n, otherRate, odds, of: marks.length, due: n >= 3 && otherRate >= 0.2 && odds < 0.25 };
};
// due: up to 8 points toward breaking the run (and off more of it)
const dueShift = (d, side) => {
  if (!d?.due) return 0;
  const k = Math.min(0.08, 0.03 + 0.2 * (0.25 - d.odds));
  return d.runSide === side ? -k : k;
};

// The game's legs: { legs: props best first, then anytime TDs (the NFL)
// surest first, each { key, playerId, kind ('prop' | 'td'), team, group,
// statKey, side, player, stat, prop, price (null: none posted), p, fair, ev,
// facts, games, context, angles? }, lines, looked }
// lineFor(player, stat): his line with DraftKings' prices (the pregame one
// once the game is on); tdPrice(player): his anytime TD price (the NFL).
export const rankParlayLegs = async ({ lg, game, players, lineFor, tdPrice = null, onProgress = null }) => {
  const started = game.status?.state && game.status.state !== 'pre';
  // before the start a leg needs a price (it's a bet); after it, a two-sided
  // line whose prices are gone is weighed at -110 (shown without a price);
  // not a stat the box score lacks (a leg is settled from the box score)
  const cands = candidatesOf({ lg, players, lineFor, tdPrice, needPrice: !started })
    .filter((c) => !c.stat.noBox)
    .map((c) => {
      if (has(c.prop.over) || has(c.prop.under)) return c;
      // (not a half-point line: its real prices are far from even)
      if (has(c.prop.atLeast) || !has(c.prop.line) || c.prop.line <= 0.5) return null;
      return { ...c, prop: { ...c.prop, over: ASSUMED_PRICE, under: ASSUMED_PRICE, assumed: true } };
    })
    .filter(Boolean);
  if (!cands.length) return { legs: [], lines: 0, looked: 0 };
  const pop = popularityOf(cands);
  const [histories, table, stored] = await Promise.all([
    historiesOf({ lg, game, pop, onProgress, maxPlayers: MAX_PLAYERS }),
    game.season ? getTeamTable(lg, game.season).catch(() => null) : null,
    picksForGame(lg, game).catch(() => null),
  ]);
  const oppSideOf = (p) => (p.teamSide === 'away' ? 'home' : 'away');
  // the most games anyone on each team has played this season
  const teamGames = { away: 0, home: 0 };
  players.forEach((p) => {
    const n = (histories.get(p.id) || []).filter((g) => Number(g.season) === Number(game.season)).length;
    if (n > (teamGames[p.teamSide] || 0)) teamGames[p.teamSide] = n;
  });
  const lines = stored?.lines || null;

  const weighed = cands
    .filter((c) => histories.has(c.player.id))
    .flatMap((c) => {
      const td = c.stat.key === 'td';
      return (td ? ['over'] : PARLAY_TUNE.sides).map((side) => {
        const games = histories.get(c.player.id);
        const x = weigh({
          ...c,
          lg,
          side,
          games,
          opponent: game[oppSideOf(c.player)]?.team?.abbreviation || null,
          popularity: pop.get(c.player.id) || 0,
          game,
          T: td ? TD_TUNE : PARLAY_TUNE,
        });
        if (!x || td) return x;
        // overdue against his own rate: toward breaking the run
        const due = dueOf(games, c.stat, c.prop);
        const adj = dueShift(due, side);
        const p = Math.max(0.02, Math.min(0.97, x.p + adj));
        return { ...x, p, ev: p * decimalOdds(x.price) - 1, due, dueAdj: adj };
      });
    })
    .filter((x) => x && !x.facts.backFrom && !x.facts.offLine);

  const props = weighed.filter(
    (x) =>
      x.stat.key !== 'td' &&
      // likely enough, or an overdue over at a fair price or better
      (x.p >= MIN_CHANCE || (x.side === 'over' && x.dueAdj > 0 && x.p >= MIN_CHANCE_DUE && x.ev >= 0)) &&
      x.ev >= MIN_EV &&
      // an under on a half-point line (no assist, no goal) is likely but
      // priced for it: only at a fair price or better
      !(x.side === 'under' && x.prop.line <= 0.5 && x.ev < 0) &&
      x.ev <= (has(x.prop.atLeast) ? TUNE.maxEvOneSided : TUNE.maxEv),
  );
  // each line's over when it's good enough, else its under
  const best = new Map();
  props.forEach((x) => {
    const k = `${x.player.id}|${x.stat.key}`;
    const cur = best.get(k);
    if (!cur || (x.side === 'over' && cur.side !== 'over') || (x.side === cur.side && confidenceOf(x) > confidenceOf(cur)))
      best.set(k, x);
  });
  const shape = (x, extra = {}) => {
    const games = histories.get(x.player.id);
    return {
      ...x,
      key: legKey(x.player.id, x.stat.key, x.side),
      playerId: String(x.player.id),
      kind: 'prop',
      team: x.player.teamSide,
      group: groupOf(x.player.position),
      statKey: x.stat.key,
      price: x.prop.assumed ? null : x.price,
      games,
      ...extra,
    };
  };
  // overs first, then unders, each by confidence
  const propLegs = [...best.values()]
    .sort((a, b) => (a.side === 'under') - (b.side === 'under') || confidenceOf(b) - confidenceOf(a))
    .map((x) => shape(x, { context: contextOf({ lg, game, leg: x, games: histories.get(x.player.id), table, lines }) }));

  // the NFL's anytime TDs: a 28% chance or better, a fair-ish price, ranked
  // by how sure we are for good reasons (tdScore)
  const tdLegs = weighed
    .filter((x) => x.stat.key === 'td' && x.p >= 0.28 && x.ev >= -0.06 && x.ev <= TUNE.maxEvOneSided)
    .map((x) => {
      const side = x.player.teamSide;
      const opp = game[oppSideOf(x.player)]?.team;
      const outlook = scoringOutlook(lg, table, game, side, lines);
      const d = defenseRank(lg, table, 'td', opp);
      const angles = tdAngles({
        games: histories.get(x.player.id),
        season: game.season,
        position: x.player.position,
        oppAbbr: opp?.abbreviation,
        teamGames: teamGames[side],
        teamPoints: outlook?.expect ?? null,
        defense: d ? { most: d.rank, of: d.of, what: 'rushing and receiving touchdowns' } : null,
      });
      return shape(x, { kind: 'td', angles, slotScore: tdScore(x.p, x.ev, angles) });
    })
    .sort((a, b) => b.slotScore - a.slotScore);
  return { legs: [...propLegs, ...tdLegs], lines: cands.length, looked: histories.size };
};

// What the write-up draws on beyond the model's own facts: his longer
// record, the opponent's defense, what the betting lines expect his team to
// score, his home / road split, his role (minutes, targets, carries), rest.
const contextOf = ({ lg, game, leg, games, table, lines }) => {
  const { player, stat, prop, side } = leg;
  const oppSide = player.teamSide === 'away' ? 'home' : 'away';
  const value = (g) => stat.value(g.stats || {});
  const made = (v) => (side === 'over' ? madeLine(v, prop) : v < prop.line);
  const season = games.filter((g) => Number(g.season) === Number(game.season));
  const seasonVals = season.map(value);
  // his last two seasons (as many as 60 games)
  const long = games.slice(0, 60);
  const home = player.teamSide === 'home';
  const venue = season.filter((g) => /^vs\b/i.test(g.opp || '') === home);
  const stat5 = (key, n = 5) => mean(games.slice(0, n).map((g) => Number(g.stats?.[key]) || 0));
  const statSeason = (key) => mean(season.map((g) => Number(g.stats?.[key]) || 0));
  let role = null;
  if (lg === 'nba' && season.length >= 6) {
    role = { what: 'minutes', recent: stat5('minutes'), season: statSeason('minutes'), n: 5 };
  } else if (lg === 'nfl' && season.length >= 4) {
    const pos = String(player.position || '').toUpperCase();
    if (['WR', 'TE'].includes(pos) || (pos === 'RB' && /^rec/.test(stat.key)))
      role = { what: 'targets', recent: stat5('receivingTargets', 4), season: statSeason('receivingTargets'), n: 4 };
    else if (pos === 'RB')
      role = { what: 'carries', recent: stat5('rushingAttempts', 4), season: statSeason('rushingAttempts'), n: 4 };
    else if (pos === 'QB' && /^(pass|comp|att)/.test(stat.key))
      role = { what: 'pass attempts', recent: stat5('passingAttempts', 4), season: statSeason('passingAttempts'), n: 4 };
  }
  const lastDate = games[0]?.date ? Date.parse(games[0].date) : NaN;
  const start = game.date ? Date.parse(game.date) : NaN;
  const restDays = Number.isFinite(lastDate) && Number.isFinite(start) ? Math.round((start - lastDate) / DAY) : null;
  return {
    defense: defenseRank(lg, table, stat.key, game[oppSide]?.team),
    outlook: scoresWithTeam(lg, stat.key) ? scoringOutlook(lg, table, game, player.teamSide, lines) : null,
    venue: venue.length >= 3 ? { home, hits: venue.filter((g) => made(value(g))).length, of: venue.length } : null,
    long: long.length >= 15 && long.length > season.length ? { hits: long.filter((g) => made(value(g))).length, of: long.length } : null,
    seasonMedian: seasonVals.length >= 5 ? median(seasonVals) : null,
    role,
    restDays,
    // the NBA and NHL: playing the night after a game
    backToBack: ['nba', 'nhl'].includes(lg) && restDays === 1,
  };
};

// ---------- the slip ----------

// a leg's price as decimal odds; with none posted, our chance's fair price
// (a two-sided line weighed at -110 comes out close to it)
const decOf = (l) => (has(l.price) ? decimalOdds(l.price) : has(l.p) && l.p > 0 ? 1 / l.p : decimalOdds(ASSUMED_PRICE));
export const slipDecimal = (legs) => legs.reduce((t, l) => t * decOf(l), 1);
export const meetsMinimum = (legs, min = PARLAY_MIN) => legs.length >= min.legs && slipDecimal(legs) >= min.decimal - 1e-9;
const isTd = (l) => l.kind === 'td';

// the NFL: two legs that work against each other: a QB's passing under with
// his own receiver's over (or the other way round)
const PASSING = ['passYds', 'comp', 'att', 'passTd', 'passRush'];
const CATCHING = ['recYds', 'rec', 'rushRec'];
export const nflConflict = (a, b) => {
  if (a.team !== b.team) return false;
  const dir = (l) => (isTd(l) || l.side === 'over' ? 1 : -1);
  const catches = (l) => CATCHING.includes(l.statKey) || (isTd(l) && l.group === 'REC');
  const pair = (PASSING.includes(a.statKey) && catches(b)) || (PASSING.includes(b.statKey) && catches(a));
  return pair && dir(a) !== dir(b);
};

// rules: { perTeam, groups (never two of one position group from one team),
// conflict(a, b) }
const fits = (cand, legs, rules) => {
  if (legs.some((l) => l.playerId === cand.playerId)) return false;
  if (rules.perTeam && legs.filter((l) => l.team === cand.team).length >= rules.perTeam) return false;
  if (rules.groups && cand.group && legs.some((l) => l.team === cand.team && l.group === cand.group)) return false;
  if (rules.conflict && legs.some((l) => rules.conflict(l, cand))) return false;
  return true;
};
const looser = (rules) => [rules, { ...rules, perTeam: 0 }, { conflict: rules.conflict }];
// the options left, best first, that fit the legs (the rules loosened only
// when nothing fits them: one team picked); overs first: an under only when
// no over is left
const openLegs = (ranked, legs, dismissed, rules, filter) => {
  const open = ranked.filter((l) => !dismissed.has(l.key) && !legs.some((x) => x.key === l.key) && filter(l));
  for (const r of looser(rules)) {
    const ok = open.filter((l) => fits(l, legs, r));
    if (ok.length) {
      const overs = ok.filter((l) => l.side !== 'under');
      return overs.length ? overs : ok;
    }
  }
  return [];
};
export const nextLeg = (ranked, legs, dismissed, rules = {}, filter = () => true) =>
  openLegs(ranked, legs, dismissed, rules, filter)[0] || null;

// short of the minimum: add (or, with swaps, trade) legs, each time the move
// that gives up the least of our chance for the most price
// the best single move from these legs: { next, ratio } or null
const bestMoveFrom = (out, ranked, { dismissed, rules, filter, swaps, locked, min }) => {
  let bestMove = null;
  const consider = (next, cost, gain) => {
    if (gain <= 0.005) return;
    const ratio = cost / gain;
    if (!bestMove || ratio < bestMove.ratio) bestMove = { next, ratio };
  };
  if (out.length < MAX_LEGS) {
    openLegs(ranked, out, dismissed, rules, filter).forEach((c) =>
      consider([...out, c], -Math.log(c.p), Math.log(decOf(c))),
    );
  }
  if (swaps && out.length >= min.legs) {
    out.forEach((l, i) => {
      if (isTd(l) || locked.has(l.key)) return;
      const rest = out.filter((_, j) => j !== i);
      openLegs(ranked, rest, dismissed, rules, filter).forEach((c) => {
        if (decOf(c) <= decOf(l)) return;
        consider(
          [...rest.slice(0, i), c, ...rest.slice(i)],
          Math.log(l.p) - Math.log(c.p),
          Math.log(decOf(c)) - Math.log(decOf(l)),
        );
      });
    });
  }
  return bestMove;
};

const reachMinimum = (ranked, legs, { dismissed, rules, filter, swaps, locked = new Set(), min = PARLAY_MIN }) => {
  let out = [...legs];
  for (let step = 0; step < 24 && !meetsMinimum(out, min); step += 1) {
    const move = bestMoveFrom(out, ranked, { dismissed, rules, filter, swaps, locked, min });
    if (!move) break;
    out = move.next;
  }
  return out;
};

// A parlay's opening legs (keys): with a TD slot (the NFL's PARLAY) the
// surest TD leg first; then the likeliest legs to the minimum's count; then,
// short of +1000, the cheapest moves up to it. min: PARLAY_MIN (4 legs) or
// TD_PARLAY_MIN (3)
export const buildParlay = (ranked, { rules = {}, tdSlot = false, dismissed = new Set(), min = PARLAY_MIN } = {}) => {
  const legs = [];
  const filter = tdSlot ? (l) => !isTd(l) : () => true;
  if (tdSlot) {
    const td = nextLeg(ranked, legs, dismissed, rules, isTd);
    if (td) legs.push(td);
  }
  while (legs.length < min.legs) {
    const n = nextLeg(ranked, legs, dismissed, rules, filter);
    if (!n) break;
    legs.push(n);
  }
  return reachMinimum(ranked, legs, { dismissed, rules, filter, swaps: true, min }).map((l) => l.key);
};

// the legs after the person's picks: keys still on the board, topped back up
// to the minimum (a line taken down) by adding
export const settleParlay = (ranked, keys, { rules = {}, tdSlot = false, dismissed = new Set(), min = PARLAY_MIN } = {}) => {
  const byKey = new Map(ranked.map((l) => [l.key, l]));
  const legs = keys.map((k) => byKey.get(k)).filter(Boolean);
  const filter = tdSlot ? (l) => !isTd(l) : () => true;
  return reachMinimum(ranked, legs, { dismissed, rules, filter, swaps: false, min }).map((l) => l.key);
};

// SWAP: the next best leg in its place (a TD leg: the next surest TD), the
// first that keeps the slip at the minimum; else the next best, topped up
export const swapLeg = (ranked, keys, key, { rules = {}, tdSlot = false, dismissed = new Set(), min = PARLAY_MIN } = {}) => {
  const byKey = new Map(ranked.map((l) => [l.key, l]));
  const legs = keys.map((k) => byKey.get(k)).filter(Boolean);
  const old = byKey.get(key);
  if (!old) return null;
  const gone = new Set(dismissed).add(key);
  const rest = legs.filter((l) => l.key !== key);
  const filter = tdSlot && isTd(old) ? isTd : tdSlot ? (l) => !isTd(l) : () => true;
  const options = openLegs(ranked, rest, gone, rules, filter);
  if (!options.length) return null;
  const at = legs.indexOf(old);
  const put = (c) => [...rest.slice(0, at), c, ...rest.slice(at)];
  const keeps = options.find((c) => meetsMinimum(put(c), min));
  const next = keeps
    ? put(keeps)
    : reachMinimum(ranked, put(options[0]), { dismissed: gone, rules, filter: tdSlot ? (l) => !isTd(l) : () => true, swaps: false, min });
  return { keys: next.map((l) => l.key), dismissed: [...gone] };
};

// ✕ is only for a slip that stays at the minimum without the leg
export const canRemove = (ranked, keys, key, min = PARLAY_MIN) => {
  const byKey = new Map(ranked.map((l) => [l.key, l]));
  return meetsMinimum(keys.filter((k) => k !== key).map((k) => byKey.get(k)).filter(Boolean), min);
};

// a parlay's price and state from its legs: { priced (all have a price),
// odds (American, null when none), payout ($100 bet), chance (ours),
// status: 'won' | 'lost' | 'void' | 'live' | null, counts }
// result(leg): 'won' | 'lost' | 'dnp' | null (not decided yet); final: the
// game is over. A leg whose player didn't play is void, as books treat it:
// it drops out of the price.
export const parlaySummary = (legs, result, final) => {
  const results = legs.map(result);
  const live = legs.filter((_, i) => results[i] !== 'dnp');
  const priced = live.every((l) => has(l.price));
  const dec = live.reduce((t, l) => (has(l.price) ? t * decimalOdds(l.price) : t), 1);
  const odds = live.some((l) => has(l.price)) && dec > 1 ? americanOdds(dec) : null;
  const chance = live.reduce((t, l) => t * (has(l.p) ? l.p : 0.5), 1);
  const won = results.filter((r) => r === 'won').length;
  const lost = results.filter((r) => r === 'lost').length;
  let status = null;
  if (lost) status = 'lost';
  else if (!live.length && legs.length) status = final ? 'void' : null;
  else if (won === live.length && live.length) status = 'won';
  else if (won > 0) status = 'live';
  return {
    priced,
    odds,
    payout: odds === null ? null : Math.round(100 * dec * 100) / 100,
    chance,
    status,
    counts: { won, lost, dnp: legs.length - live.length, of: live.length },
  };
};

// ---------- the write-up ----------

// the stat in words ("points, rebounds and assists")
const UNIT = {
  pts: 'points',
  reb: 'rebounds',
  ast: 'assists',
  '3pm': 'threes',
  pra: 'points, rebounds and assists',
  pr: 'points and rebounds',
  pa: 'points and assists',
  ra: 'rebounds and assists',
  stl: 'steals',
  blk: 'blocks',
  passYds: 'passing yards',
  rushYds: 'rushing yards',
  recYds: 'receiving yards',
  rec: 'receptions',
  passTd: 'touchdown passes',
  comp: 'completions',
  att: 'pass attempts',
  int: 'interceptions',
  carries: 'carries',
  passRush: 'passing and rushing yards',
  rushRec: 'rushing and receiving yards',
  td: 'touchdowns',
  sog: 'shots on goal',
  goals: 'goals',
  saves: 'saves',
  ga: 'goals against',
  hits: 'hits',
  tb: 'total bases',
  hr: 'home runs',
  rbi: 'RBIs',
  runs: 'runs',
  hrr: 'hits, runs and RBIs',
  bb: 'walks',
  sb: 'stolen bases',
  k: 'strikeouts',
  outs: 'outs',
  ha: 'hits allowed',
  er: 'earned runs',
  bba: 'walks allowed',
};
const unitOf = (stat) => UNIT[stat.key] || stat.label.toLowerCase();

const SUFFIX = /^(jr\.?|sr\.?|ii|iii|iv|v)$/i;
export const surname = (name) => {
  const parts = String(name || '').trim().split(/\s+/);
  while (parts.length > 1 && SUFFIX.test(parts[parts.length - 1])) parts.pop();
  return parts.length > 1 ? parts.slice(1).join(' ') : parts[0] || 'He';
};
const ord = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);

// ---------- the facts, as category rows ----------
// Each leg (and each TD card) shows what bears on it as short rows: a
// category, a few words, and whether it backs the bet ('for'), works
// against it ('against') or is just context (null).
const row = (cat, text, tone = null) => ({ cat, text, tone });
const toneOf = (rate, hi = 0.55, lo = 0.45) => (rate >= hi ? 'for' : rate < lo ? 'against' : null);

// an anytime TD's rows: his record, the angles (tdAngles), the price.
// { rows }
export const tdReasons = ({ position, games, season, p, price, angles = [], longshot = false }) => {
  const rec = tdRecord(games, season, position);
  const rows = [];
  const kind = rec.qb ? 'rushing TD' : 'TD';
  if (rec.gamesThis)
    rows.push(row('THIS SEASON', `Scored in ${rec.scoredThis} of ${rec.gamesThis} (${plural(rec.tdThis, kind)})`, toneOf(rec.scoredThis / rec.gamesThis, 0.4, 0.2)));
  if (rec.gamesLast) rows.push(row('LAST SEASON', `${plural(rec.tdLast, kind)} in ${rec.gamesLast} games`, toneOf(rec.tdLast / rec.gamesLast, 0.5, 0.2)));
  angles.forEach((a) => rows.push(row(a.cat, a.text, a.weight > 0 ? 'for' : 'against')));
  if (has(price)) {
    const ev = p * decimalOdds(price) - 1;
    rows.push(row('PRICE', `Our ${pct(p)} vs ${pct(impliedOf(price))} implied (${fmtPrice(price)})`, ev >= 0.02 ? 'for' : ev < -0.05 ? 'against' : null));
  } else rows.push(row('OUR CHANCE', pct(p)));
  if (longshot) rows.push(row('RISK', 'Longshot: misses most of the time'));
  return { rows };
};

// a prop leg's rows: his record (the season and two years first; the last
// 10 as context only), his average against the line, whether he's overdue,
// a long pattern, the matchup, the lines' team total, his role, his games
// against them, home / road, rest, the price. A run on the bet's own side
// is a warning, never a reason. { rows }
export const legReasons = (leg) => {
  if (isTd(leg)) {
    return tdReasons({
      position: leg.player.position,
      games: leg.games,
      season: leg.games?.[0]?.season,
      p: leg.p,
      price: leg.price,
      angles: leg.angles,
    });
  }
  const { stat, prop, side, facts: f, context: c = {}, p, fair, price, due } = leg;
  const unit = unitOf(stat);
  const over = side === 'over';
  const rare = has(prop.atLeast);
  // a half-point line: he either gets one or he doesn't
  const tiny = !rare && prop.line <= 0.5;
  const line = rare ? prop.atLeast : prop.line;
  let what;
  if (rare) what = `${prop.atLeast}+`;
  else if (tiny) what = over ? '1+' : 'None';
  else what = `${over ? 'Over' : 'Under'} ${one(line)}`;
  const rows = [];

  const thisSeason = f.seasonLabel === 'this season';
  if (f.ofS) rows.push(row(thisSeason ? 'SEASON' : 'LAST 20', `${what} in ${f.hitsS} of ${f.ofS}`, toneOf(f.hitsS / f.ofS)));
  if (c.long) rows.push(row('2 SEASONS', `${what} in ${c.long.hits} of ${c.long.of}`, toneOf(c.long.hits / c.long.of)));
  if (f.of10) rows.push(row('LAST 10', `${what} in ${f.hits10} of ${f.of10}`));

  const avg = thisSeason ? f.seasonAvg : f.avg10;
  if (!rare && !tiny) {
    const gap = over ? avg - prop.line : prop.line - avg;
    rows.push(row('AVERAGE', `${tenth(avg)} a game vs the ${one(line)} line`, gap > 0 ? 'for' : 'against'));
  } else {
    rows.push(row('AVERAGE', `${tenth(avg)} ${unit} a game`));
  }

  // overdue against his own rate
  if (due?.due) {
    // a half-point or "1+" line reads "None in 6 straight; 1+ in 45%..."
    const yes = rare ? `${prop.atLeast}+` : '1+';
    const word = (s2) => (tiny || rare ? (s2 === 'over' ? yes : 'none') : s2);
    const runWords = `${capital(word(due.runSide))} in ${due.length} straight`;
    const otherWords = word(due.runSide === 'over' ? 'under' : 'over');
    if (due.runSide !== side) rows.push(row('DUE', `${runWords}; ${otherWords} in ${pct(due.otherRate)} of his games`, 'for'));
    else rows.push(row('DUE', `${runWords}; overdue to break`, 'against'));
  }
  // a long repeating over / under pattern is due to break
  if (f.pattern && f.pattern.length >= 8) {
    const agrees = f.pattern.next === (over ? 'O' : 'U');
    rows.push(row('PATTERN', `Same over / under pattern ${f.pattern.length} games: ${agrees ? `says ${side}, but it's due to break` : 'due to break'}`, agrees ? 'against' : 'for'));
  }

  const d = c.defense;
  if (d) {
    const quarter = Math.ceil(d.of / 4);
    const most = d.rank <= quarter;
    const fewest = d.rank > d.of - quarter;
    const rank = most ? `${ord(d.rank)}-most` : fewest ? `${ord(d.of + 1 - d.rank)}-fewest` : `${ord(d.rank)} of ${d.of}`;
    rows.push(row('MATCHUP', `${d.words} (${rank})`, (over && most) || (!over && fewest) ? 'for' : (over && fewest) || (!over && most) ? 'against' : null));
  }
  const o = c.outlook;
  if (o && has(o.expect)) {
    const up = o.expect >= o.avg * 1.05;
    const down = o.expect <= o.avg * 0.95;
    rows.push(row('TEAM TOTAL', `${o.abbr} projected ${one(o.expect)} ${o.unit} (avg ${one(o.avg)})`, (over && up) || (!over && down) ? 'for' : (over && down) || (!over && up) ? 'against' : null));
  } else if (o && has(o.total)) {
    const up = o.total >= o.both * 1.05;
    const down = o.total <= o.both * 0.95;
    rows.push(row('GAME TOTAL', `${one(o.total)} vs ${one(o.both)} ${o.unit} a game for these teams`, (over && up) || (!over && down) ? 'for' : (over && down) || (!over && up) ? 'against' : null));
  }
  const r = c.role;
  if (r && r.season >= (r.what === 'minutes' ? 10 : 2)) {
    const up = r.recent >= r.season * 1.1;
    const down = r.recent <= r.season * 0.9;
    rows.push(row('ROLE', `${one(r.recent)} ${r.what} a game, last ${r.n} (season ${one(r.season)})`, (over && up) || (!over && down) ? 'for' : (over && down) || (!over && up) ? 'against' : null));
  }
  if (f.vsValues?.length >= 2) {
    const list = f.vsValues.slice(0, 4).map(one).join(', ');
    rows.push(row(`VS ${f.opponent}`, `${what} in ${f.vsHits} of ${f.vsValues.length} (${list})`, toneOf(f.vsHits / f.vsValues.length, 0.6, 0.4)));
  }
  if (c.venue && c.venue.of >= 4)
    rows.push(row(c.venue.home ? 'AT HOME' : 'ON THE ROAD', `${what} in ${c.venue.hits} of ${c.venue.of}`, toneOf(c.venue.hits / c.venue.of, 0.6, 0.4)));
  if (c.backToBack) rows.push(row('REST', 'Second night of a back-to-back', over ? 'against' : 'for'));
  if (f.ofS < 8 && f.of10 < 8) rows.push(row('SAMPLE', `Only ${f.of10} games`, 'against'));

  if (has(price)) {
    const ev = leg.ev;
    rows.push(row('PRICE', `Our ${pct(p)} vs ${pct(fair)} implied (${fmtPrice(price)})`, ev >= 0.02 ? 'for' : ev < -0.02 ? 'against' : null));
  } else rows.push(row('OUR CHANCE', `${pct(p)} (no price kept after the start)`));
  return { rows };
};
