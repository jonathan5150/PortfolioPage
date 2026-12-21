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
// A parlay opens at exactly 4 legs (PARLAY_MIN, Dec 21: never 5 unless the
// person adds one) and aims for +1000: it starts on the likeliest legs and,
// short of +1000, swaps in the legs that give up the least chance for the most
// price (the TD PARLAY may also add legs). It's spread out: one leg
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
import { historyRows, rowCounts } from './gameReasons';

// 4 legs (max: never more on an opening slip) aiming for +1000
export const PARLAY_MIN = { legs: 4, decimal: 11, max: 4 };
export const TD_PARLAY_MIN = { legs: 3, decimal: 11 }; // the TD parlay: 3 legs
const MAX_LEGS = 8;
const MAX_PLAYERS = 20; // the best-known players looked at
const MIN_CHANCE = 0.52;
const MIN_CHANCE_DUE = 0.4; // an overdue over at a fair price or better
// unders: one a slip at most, and only one we're very sure of (Jonathan,
// Dec 18: majority overs, "only like one under if you're super confident")
export const UNDER_SURE = 0.62;
export const MAX_UNDERS = 1;
// teammates competing for one stat (Jonathan, Dec 21: no two receivers' yards
// on one slip): a stat's legs share a family (combos count toward each of
// theirs); two teammates' overs in one family only when we're very sure of
// both (SAME_STAT_SURE), and never more than two legs of one stat a slip
export const SAME_STAT_SURE = 0.65;
export const SAME_STAT_MAX = 2;
const STAT_FAMILIES = {
  // NFL
  recYds: ['rec'], rec: ['rec'], rushRec: ['rec', 'rush'], rushYds: ['rush'], carries: ['rush'],
  passYds: ['pass'], comp: ['pass'], att: ['pass'], passTd: ['pass'], passRush: ['pass', 'rush'],
  // NBA
  pts: ['pts'], reb: ['reb'], ast: ['ast'], pra: ['pts', 'reb', 'ast'], pr: ['pts', 'reb'], pa: ['pts', 'ast'], ra: ['reb', 'ast'],
};
export const statFamilies = (l) => {
  if (!l || !l.statKey || l.kind === 'td' || l.kind === 'ml' || l.kind === 'spread' || l.kind === 'total') return [];
  return STAT_FAMILIES[l.statKey] || [l.statKey];
};
const shares = (a, b) => {
  const fa = statFamilies(a);
  return fa.length > 0 && statFamilies(b).some((f) => fa.includes(f));
};
// cand would compete with a teammate's leg for the same stat (or make a third of one stat)
export const sameStatClash = (cand, legs) => {
  const same = legs.filter((l) => shares(l, cand));
  if (!same.length) return false;
  if (same.length >= SAME_STAT_MAX) return true;
  const over = (l) => l.side !== 'under';
  const mates = same.filter((l) => l.team && l.team === cand.team && over(l) && over(cand));
  return mates.length > 0 && (cand.p < SAME_STAT_SURE || mates.some((l) => !(l.p >= SAME_STAT_SURE)));
};
// TD PARLAY: realistic legs only, nothing longer than +600
export const TD_PARLAY_MAX_PRICE = 600;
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
// FILL (Dec 21, Jonathan: "every parlay needs 4 legs minimum"): looser legs
// kept after all the usual ones, so a slip still reaches 4 legs when the
// usual ones run out (early in the day, when DraftKings has only posted a few
// markets): a 25%+ chance, a price at most 6% worse than our chance, -300 to
// +250, unders at 55%+. A slip only takes one when no usual leg fits
// (openLegs); they're marked `fill`.
export const FILL = { minChance: 0.25, minEv: -0.06, maxFav: -300, maxDog: 250, underChance: 0.55 };
const FILL_TUNE = { ...PARLAY_TUNE, maxFav: FILL.maxFav, maxDog: FILL.maxDog };
// BETTING MODEL 1.1 (Dec 21): an underdog to win gets in when its price beats
// our chance by 2%+ (we have it at 35%+, no longer than +250) and at least two
// history rows back it (more for it than against it); one a slip at most
export const DOG = { minChance: 0.35, minEv: 0.02, maxPrice: 250, minFor: 2 };
// the history rows move our chance a little: half a point for each row more
// for it than against it, 2 points at most (trends like these are mostly
// noise, so they never count for much)
export const HISTORY_NUDGE = { perRow: 0.005, most: 0.02 };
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
  price = null,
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
  // no touchdown yet this season, though the price expects one (+350 or
  // shorter: a 22% chance or better). For LONGSHOTS (tdScore leaves it out)
  if (rec.gamesThis >= 4 && rec.tdThis === 0 && has(price) && price <= 350)
    add('noneyet', 'NO TD YET', 2.5, `None in ${rec.gamesThis} games; his price says ${pct(impliedOf(price))} today`);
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

const angleBonus = (angles, skip = null) => angles.reduce((t, a) => (skip && skip.has(a.key) ? t : t + a.weight), 0);
const LONGSHOT_ONLY = new Set(['noneyet']);
// how sure we are of an anytime TD leg: our chance, its value, and good
// reasons (not NO TD YET: that's for LONGSHOTS)
export const tdScore = (p, ev, angles) => p + 0.5 * Math.max(0, ev || 0) + 0.015 * angleBonus(angles || [], LONGSHOT_ONLY);

// TD PARLAY's legs, best first: priced, +600 or shorter (realistic, Dec 18),
// ranked like tdScore but with less weight on value. entries: [{ key, price,
// player, pick: { td, position }, angles }] -> legs for buildParlay (kind
// 'td', team, group, p, ev, score)
export const tdParlayLegs = (entries) =>
  entries
    .filter((e) => e.pick && has(e.price) && e.price <= TD_PARLAY_MAX_PRICE)
    .map((e) => {
      const p = e.pick.td.probability / 100;
      const ev = p * decimalOdds(e.price) - 1;
      return {
        ...e,
        playerId: String(e.player.id),
        team: e.player.teamSide,
        group: groupOf(e.pick.position || e.player.position),
        kind: 'td',
        side: 'over',
        p,
        ev,
        // likelihood first: value counts for less than in tdScore (realistic legs)
        score: p + 0.2 * Math.max(0, ev) + 0.015 * angleBonus(e.angles || [], LONGSHOT_ONLY),
      };
    })
    .sort((a, b) => b.score - a.score);

// TDs > LONGSHOTS: priced at LONGSHOT_MIN or longer (+200 when fewer than
// LONGSHOTS are), best value first, counting the angles (a revenge game, a
// scorer gone dry, yards without touchdowns...), 2 a team at most; then up
// to OVERDUE_MAX players with no touchdown yet whose price expects one (NO
// TD YET, Dec 18), shortest price first, marked overdue.
// entries: [{ key, price, player, pick: { td }, angles }]
export const LONGSHOTS = 3;
export const LONGSHOT_MIN = 250;
export const OVERDUE_MAX = 2;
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
  const taken = new Set(out.map((e) => e.key));
  const overdue = priced
    .filter((e) => !taken.has(e.key) && (e.angles || []).some((a) => a.key === 'noneyet'))
    .sort((a, b) => a.price - b.price)
    .slice(0, OVERDUE_MAX)
    .map((e) => ({ ...e, ev: value(e), score: value(e), overdue: true }));
  return [...out, ...overdue];
};

// ---------- the legs ----------

export const legKey = (playerId, statKey, side) => `${playerId}|${statKey}|${side}`;

// how a leg ranks: our chance first, a little for value and for how well
// known he is
export const confidenceOf = (x) => x.p + 0.25 * Math.max(0, x.ev || 0) + 0.015 * (x.popularity || 0);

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
// assumePrices: weigh lines without prices at -110 before the start too (the
// NFL when SportsGameOdds, its only source of prices, can't be reached)
export const rankParlayLegs = async ({ lg, game, players, lineFor, tdPrice = null, onProgress = null, assumePrices = false }) => {
  const started = game.status?.state && game.status.state !== 'pre';
  // before the start a leg needs a price (it's a bet); after it, a two-sided
  // line whose prices are gone is weighed at -110 (shown without a price);
  // not a stat the box score lacks (a leg is settled from the box score)
  const cands = candidatesOf({ lg, players, lineFor, tdPrice, needPrice: !started && !assumePrices })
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
          // (FILL's wider prices: the usual range is checked below)
          T: td ? TD_TUNE : FILL_TUNE,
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

  // (both tiers: an under on a half-point line, no assist, no goal, is likely
  // but priced for it: only at a fair price or better; no big claimed edge)
  const sane = (x) =>
    !(x.side === 'under' && x.prop.line <= 0.5 && x.ev < 0) &&
    x.ev <= (has(x.prop.atLeast) ? TUNE.maxEvOneSided : TUNE.maxEv);
  const usual = (x) =>
    x.price >= PARLAY_TUNE.maxFav &&
    x.price <= PARLAY_TUNE.maxDog &&
    // likely enough, or an overdue over at a fair price or better
    (x.p >= MIN_CHANCE || (x.side === 'over' && x.dueAdj > 0 && x.p >= MIN_CHANCE_DUE && x.ev >= 0)) &&
    x.ev >= MIN_EV &&
    // an under only when we're very sure of it (one a slip at most: fits)
    !(x.side === 'under' && x.p < UNDER_SURE) &&
    sane(x);
  const fill = (x) =>
    x.p >= FILL.minChance && x.ev >= FILL.minEv && !(x.side === 'under' && x.p < FILL.underChance) && sane(x);
  const props = weighed.filter((x) => x.stat.key !== 'td');
  // each line's over when it's good enough, else its under; a line with a
  // usual leg has no FILL leg
  const pickBest = (list) => {
    const best = new Map();
    list.forEach((x) => {
      const k = `${x.player.id}|${x.stat.key}`;
      const cur = best.get(k);
      if (!cur || (x.side === 'over' && cur.side !== 'over') || (x.side === cur.side && confidenceOf(x) > confidenceOf(cur)))
        best.set(k, x);
    });
    return best;
  };
  const best = pickBest(props.filter(usual));
  const fills = [...pickBest(props.filter((x) => !usual(x) && fill(x))).entries()]
    .filter(([k]) => !best.has(k))
    .map(([, x]) => x);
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
  // overs first, then unders, each by confidence; the FILL legs after them all
  const byConfidence = (a, b) => (a.side === 'under') - (b.side === 'under') || confidenceOf(b) - confidenceOf(a);
  const context = (x) => contextOf({ lg, game, leg: x, games: histories.get(x.player.id), table, lines });
  const propLegs = [
    ...[...best.values()].sort(byConfidence).map((x) => shape(x, { context: context(x) })),
    ...fills.sort(byConfidence).map((x) => shape(x, { context: context(x), fill: true })),
  ];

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

// ---------- the leg types (PARLAY's OVERS / UNDERS / ML / SPREAD / O/U) ----------

export const LEG_KINDS = [
  { key: 'over', label: 'OVERS' },
  { key: 'under', label: 'UNDERS' },
  { key: 'ml', label: 'ML' },
  { key: 'spread', label: 'SPREAD' },
  { key: 'total', label: 'O/U' },
];
// which type a leg is: a player's over (anytime TDs too) or under, or one of
// the game's own lines
export const legKind = (l) => {
  if (l.kind === 'ml' || l.kind === 'spread' || l.kind === 'total') return l.kind;
  return l.side === 'under' ? 'under' : 'over';
};
// PARLAY's legs in the order the slip takes them: overs (player overs and
// the game's lines that aren't unders) by confidence, then the few unders;
// the NFL's anytime TDs (its one TD slot) after, by how sure we are. Only
// the types switched on (kinds: Set of LEG_KINDS keys).
export const parlayRanked = (legs, lines, kinds) => {
  const on = (l) => !kinds || kinds.has(legKind(l));
  const conf = (l) => (has(l.conf) ? l.conf : confidenceOf(l));
  const main = [...legs.filter((l) => l.kind !== 'td'), ...lines]
    .filter(on)
    .sort((a, b) => !!a.fill - !!b.fill || (a.side === 'under') - (b.side === 'under') || conf(b) - conf(a));
  const tds = legs.filter((l) => l.kind === 'td' && on(l)).sort((a, b) => conf(b) - conf(a));
  return [...main, ...tds];
};

// ---------- the game's own lines: ML, SPREAD, O/U ----------

// how far a final margin strays from what's expected (points, goals, runs):
// turns ESPN's win chance into an expected margin, and that into a chance to
// cover a spread
const MARGIN_SD = { nfl: 13.5, nba: 12, nhl: 2.3, mlb: 4.2 };
const normCdf = (z) => {
  // Abramowitz-Stegun
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - q : q;
};
const normInv = (p) => {
  // bisection is plenty here
  let lo = -6;
  let hi = 6;
  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    if (normCdf(mid) < p) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};
const noVig = (a, b) => {
  if (!has(a)) return null;
  return has(b) ? impliedOf(a) / (impliedOf(a) + impliedOf(b)) : impliedOf(a) / 1.045;
};
const fmtSpread = (v) => (v > 0 ? `+${one(v)}` : one(v));

// The game's moneyline, spread and total as parlay legs, each side weighed:
// the price's own chance (the book's cut taken out), moved halfway toward
// ESPN's win chance (ML, and through the expected margin the spread), a
// little toward the site's own model pick (picks: the stored winner / spread
// / total picks). Kept like a prop leg: 52%+, -250 to +200, not a price
// claiming too big an edge; an under total only when very sure.
// odds: parseEventOdds; predictor: { home, away } in percent, or null.
// -> legs { key, kind 'ml' | 'spread' | 'total', playerId (one result leg and
// one total leg a slip), team, side, label, line, price, p, fair, ev, rows }
// facts (gameReasons.js gameFacts, betting model 1.1): each side's history
// rows go first on its leg; they decide whether an underdog to win gets in
// (DOG) and lift a leg a little in the order; the game line slot (buildParlay)
// takes the best value with reasons behind it (slot), not just the likeliest.
export const gameLineLegs = ({ lg, game, odds, predictor = null, picks = null, facts = null }) => {
  if (!odds) return [];
  const out = [];
  const homeWin = predictor && has(predictor.home) ? predictor.home / 100 : null;
  const sd = MARGIN_SD[lg] || 10;
  const abbr = (side) => game[side]?.team?.abbreviation || side.toUpperCase();
  const MARKET = { ml: 'winner', spread: 'spread', total: 'total' };
  // a market with no usual leg offers its better side as a FILL leg
  const spare = new Map();
  const keep = (raw) => {
    // never against our own LINES pick where a backtested rule made it (a
    // lean can still be outweighed by the price and the history)
    const ours = picks?.[MARKET[raw.kind]];
    if (ours?.bet && ours.side && ours.side !== raw.side) return;
    const history = facts ? historyRows(lg, game, facts, MARKET[raw.kind], raw.side, odds) : [];
    const c = rowCounts(history);
    const lean = c.for - c.against;
    const nudge = Math.max(-HISTORY_NUDGE.most, Math.min(HISTORY_NUDGE.most, HISTORY_NUDGE.perRow * lean));
    let leg = raw;
    if (nudge && has(raw.price)) {
      const p = Math.max(0.02, Math.min(0.97, raw.p + nudge));
      const ev = p * decimalOdds(raw.price) - 1;
      // (the last row is the price row: our chance in it changes too)
      leg = { ...raw, p, ev, rows: [...raw.rows.slice(0, -1), priceRow(p, raw.fair, raw.price, ev)] };
    }
    const usual =
      has(leg.price) &&
      leg.price >= PARLAY_TUNE.maxFav &&
      leg.price <= PARLAY_TUNE.maxDog &&
      leg.p >= MIN_CHANCE &&
      leg.ev >= MIN_EV &&
      leg.ev <= TUNE.maxEv &&
      !(leg.side === 'under' && leg.p < UNDER_SURE);
    const dog =
      leg.kind === 'ml' &&
      has(leg.price) &&
      leg.price > 100 &&
      leg.price <= DOG.maxPrice &&
      leg.p >= DOG.minChance &&
      leg.ev >= DOG.minEv &&
      leg.ev <= TUNE.maxEv &&
      c.for >= DOG.minFor &&
      c.for > c.against;
    const made = {
      ...leg,
      ...(leg.kind === 'ml' && leg.price > 100 ? { dog: true } : {}),
      rows: [...history, ...leg.rows],
      conf: confidenceOf(leg) + 0.01 * lean,
      slot: leg.ev + 0.015 * lean,
    };
    if (usual || dog) {
      out.push(made);
      return;
    }
    const fill =
      has(leg.price) &&
      leg.price >= FILL.maxFav &&
      leg.price <= FILL.maxDog &&
      leg.p >= FILL.minChance &&
      leg.ev >= FILL.minEv &&
      leg.ev <= TUNE.maxEv &&
      !(leg.side === 'under' && leg.p < FILL.underChance);
    const cur = spare.get(leg.kind);
    if (fill && (!cur || made.slot > cur.slot)) spare.set(leg.kind, { ...made, fill: true });
  };
  const priceRow = (p, fair, price, ev) =>
    row('PRICE', `Our ${pct(p)} vs ${pct(fair)} implied (${fmtPrice(price)})`, ev >= 0.02 ? 'for' : ev < -0.02 ? 'against' : null);
  ['away', 'home'].forEach((side) => {
    const other = side === 'home' ? 'away' : 'home';
    const win = homeWin === null ? null : side === 'home' ? homeWin : 1 - homeWin;
    const pickSide = (key) => picks?.[key]?.side || null;
    // ML
    const ml = odds[side]?.moneyLine;
    const fairMl = noVig(ml, odds[other]?.moneyLine);
    if (has(ml) && fairMl !== null) {
      let p = win === null ? fairMl : fairMl + 0.5 * (win - fairMl);
      const agree = pickSide('winner');
      if (agree) p += agree === side ? 0.02 : -0.02;
      p = Math.max(0.02, Math.min(0.97, p));
      const ev = p * decimalOdds(ml) - 1;
      const rows = [row('MARKET', `${abbr(side)} wins ${pct(fairMl)} by the prices`)];
      if (win !== null) rows.push(row('ESPN MODEL', `${abbr(side)} wins ${pct(win)}`, win > fairMl + 0.02 ? 'for' : win < fairMl - 0.02 ? 'against' : null));
      if (agree) rows.push(row('OUR PICK', `Model picks ${abbr(agree)} to win`, agree === side ? 'for' : 'against'));
      rows.push(priceRow(p, fairMl, ml, ev));
      keep({ key: `game|ml|${side}`, kind: 'ml', playerId: 'game:result', team: side, side, label: 'ML', line: null, price: ml, p, fair: fairMl, ev, rows });
    }
    // SPREAD
    const line = odds[side]?.spreadLine ?? (has(odds.homeSpread) ? (side === 'home' ? odds.homeSpread : -odds.homeSpread) : null);
    const sp = odds[side]?.spreadOdds;
    const fairSp = noVig(sp, odds[other]?.spreadOdds);
    if (has(line) && has(sp) && fairSp !== null) {
      const margin = win === null ? null : sd * normInv(Math.max(0.01, Math.min(0.99, win)));
      const cover = margin === null ? null : normCdf((margin + line) / sd);
      let p = cover === null ? fairSp : fairSp + 0.5 * (cover - fairSp);
      const agree = pickSide('spread');
      if (agree) p += agree === side ? 0.02 : -0.02;
      p = Math.max(0.02, Math.min(0.97, p));
      const ev = p * decimalOdds(sp) - 1;
      const rows = [row('MARKET', `${abbr(side)} ${fmtSpread(line)} covers ${pct(fairSp)} by the prices`)];
      if (margin !== null)
        rows.push(row('ESPN MODEL', `${margin >= 0 ? `${abbr(side)} by ${one(margin)}` : `${abbr(other)} by ${one(-margin)}`}: covers ${pct(cover)}`, cover > fairSp + 0.02 ? 'for' : cover < fairSp - 0.02 ? 'against' : null));
      if (agree) rows.push(row('OUR PICK', `Model takes ${abbr(agree)} on the spread`, agree === side ? 'for' : 'against'));
      rows.push(priceRow(p, fairSp, sp, ev));
      keep({ key: `game|spread|${side}`, kind: 'spread', playerId: 'game:result', team: side, side, label: fmtSpread(line), line, price: sp, p, fair: fairSp, ev, rows });
    }
  });
  // O/U
  const t = odds.total || {};
  ['over', 'under'].forEach((side) => {
    const price = side === 'over' ? t.overOdds : t.underOdds;
    const fair = noVig(price, side === 'over' ? t.underOdds : t.overOdds);
    if (!has(t.line) || !has(price) || fair === null) return;
    const agree = picks?.total?.side || null;
    let p = fair;
    if (agree) p += agree === side ? 0.03 : -0.03;
    const ev = p * decimalOdds(price) - 1;
    const rows = [row('MARKET', `${side === 'over' ? 'Over' : 'Under'} ${one(t.line)} ${pct(fair)} by the prices`)];
    if (agree) rows.push(row('OUR PICK', `Model leans the ${agree}`, agree === side ? 'for' : 'against'));
    rows.push(priceRow(p, fair, price, ev));
    keep({ key: `game|total|${side}`, kind: 'total', playerId: 'game:total', team: null, side, label: `${side === 'over' ? 'O' : 'U'} ${one(t.line)}`, line: t.line, price, p, fair, ev, rows });
  });
  spare.forEach((l, kind) => {
    if (!out.some((x) => x.kind === kind)) out.push(l);
  });
  return out.sort((a, b) => !!a.fill - !!b.fill || b.p - a.p);
};

// the game line a slip opens with: the best value with reasons behind it
// (slot), a leg without one last
const bySlot = (a, b) => (has(b.slot) ? b.slot : -1) - (has(a.slot) ? a.slot : -1);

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
// an opening slip short of its legs (a capped one, PARLAY_MIN, counts legs
// only: at its 4 it can't add more to reach the price)
export const slipShort = (legs, min = PARLAY_MIN) => (min.max ? legs.length < min.legs : !meetsMinimum(legs, min));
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
// conflict(a, b), perGame (SETTINGS > ALL GAMES: legs from one game at
// most), open(leg) (a leg that can still be picked: ALL GAMES, games not
// started yet) }
const isUnder = (l) => l.side === 'under';
const fits = (cand, legs, rules) => {
  if (rules.open && !rules.open(cand)) return false;
  if (legs.some((l) => l.playerId === cand.playerId)) return false;
  // one underdog to win a slip at most (DOG)
  if (cand.dog && legs.some((l) => l.dog)) return false;
  // a game's lines: one of each, and never its moneyline with its spread
  if (isGameLine(cand) && legs.some((l) => isGameLine(l) && sameGame(l, cand) && linesClash(l, cand))) return false;
  if (rules.perGame && legs.filter((l) => l.gameId === cand.gameId).length >= rules.perGame) return false;
  // one under at most (and only a very likely one: rankParlayLegs)
  if (isUnder(cand) && legs.filter(isUnder).length >= (rules.maxUnders ?? MAX_UNDERS)) return false;
  if (rules.perTeam && legs.filter((l) => l.team === cand.team).length >= rules.perTeam) return false;
  if (rules.groups && cand.group && legs.some((l) => l.team === cand.team && l.group === cand.group)) return false;
  if (rules.conflict && legs.some((l) => rules.conflict(l, cand))) return false;
  // teammates competing for one stat (never loosened)
  if (sameStatClash(cand, legs)) return false;
  return true;
};
const sameGame = (a, b) => (a.gameId ?? null) === (b.gameId ?? null);
const linesClash = (a, b) => a.kind === b.kind || (a.kind !== 'total' && b.kind !== 'total');
const looser = (rules) => [
  rules,
  { ...rules, perTeam: 0 },
  { ...rules, perTeam: 0, perGame: 0, groups: false },
  { conflict: rules.conflict, maxUnders: rules.maxUnders, open: rules.open },
];
// the options left, best first, that fit the legs (the rules loosened only
// when nothing fits them: one team picked); overs first: an under only when
// no over is left; a FILL leg only when no usual leg is left
const openLegs = (ranked, legs, dismissed, rules, filter) => {
  const open = ranked.filter((l) => !dismissed.has(l.key) && !legs.some((x) => x.key === l.key) && filter(l));
  for (const pool of [open.filter((l) => !l.fill), open.filter((l) => l.fill)]) {
    for (const r of looser(rules)) {
      const ok = pool.filter((l) => fits(l, legs, r));
      if (ok.length) {
        const overs = ok.filter((l) => l.side !== 'under');
        return overs.length ? overs : ok;
      }
    }
  }
  return [];
};
export const nextLeg = (ranked, legs, dismissed, rules = {}, filter = () => true) =>
  openLegs(ranked, legs, dismissed, rules, filter)[0] || null;

// short of the minimum: add (or, with swaps, trade) legs, each time the move
// that gives up the least of our chance for the most price
// the best single move from these legs: { next, ratio } or null
const bestMoveFrom = (out, ranked, { dismissed, rules, filter, swaps, locked, min, preferSwaps }) => {
  let bestMove = null;
  let bestSwap = null;
  const consider = (next, cost, gain, swap = false) => {
    if (gain <= 0.005) return;
    const ratio = cost / gain;
    if (!bestMove || ratio < bestMove.ratio) bestMove = { next, ratio };
    if (swap && (!bestSwap || ratio < bestSwap.ratio)) bestSwap = { next, ratio };
  };
  if (out.length < Math.min(MAX_LEGS, min.max ?? MAX_LEGS)) {
    openLegs(ranked, out, dismissed, rules, filter).forEach((c) =>
      consider([...out, c], -Math.log(c.p), Math.log(decOf(c))),
    );
  }
  if (swaps && out.length >= min.legs) {
    out.forEach((l, i) => {
      // (not the NFL PARLAY's TD slot, which the filter leaves out)
      if (!filter(l) || locked.has(l.key)) return;
      const rest = out.filter((_, j) => j !== i);
      openLegs(ranked, rest, dismissed, rules, filter).forEach((c) => {
        if (decOf(c) <= decOf(l)) return;
        consider(
          [...rest.slice(0, i), c, ...rest.slice(i)],
          Math.log(l.p) - Math.log(c.p),
          Math.log(decOf(c)) - Math.log(decOf(l)),
          true,
        );
      });
    });
  }
  // preferSwaps (TD PARLAY: 3 legs): a swap whenever one helps, a leg added
  // only when none does
  return preferSwaps && bestSwap ? bestSwap : bestMove;
};

const reachMinimum = (ranked, legs, { dismissed, rules, filter, swaps, locked = new Set(), min = PARLAY_MIN, preferSwaps = false }) => {
  let out = [...legs];
  for (let step = 0; step < 24 && !meetsMinimum(out, min); step += 1) {
    const move = bestMoveFrom(out, ranked, { dismissed, rules, filter, swaps, locked, min, preferSwaps });
    if (!move) break;
    out = move.next;
  }
  return out;
};

// a game's own lines: ML, SPREAD, O/U (gameLineLegs)
export const isGameLine = (l) => l.kind === 'ml' || l.kind === 'spread' || l.kind === 'total';
// the legs a slip keeps one of (Dec 18): the NFL PARLAY's anytime TD
// (tdSlot) and a game line; every other leg is an ordinary one
const slotOf = (l, tdSlot) => (tdSlot && isTd(l) ? 'td' : isGameLine(l) ? 'line' : null);
const ordinary = (tdSlot) => (l) => !slotOf(l, tdSlot);
const SLOT_FILTER = { td: isTd, line: isGameLine };

// A parlay's opening legs (keys): with a TD slot (the NFL's PARLAY) the
// surest TD leg first; then the surest game line (ML / SPREAD / O/U, when
// there is one: usually one leg is); then the likeliest legs to the
// minimum's count; then, short of +1000, the cheapest moves up to it (the
// TD and game line legs stay). min: PARLAY_MIN (4 legs) or TD_PARLAY_MIN (3)
export const buildParlay = (
  ranked,
  { rules = {}, tdSlot = false, dismissed = new Set(), min = PARLAY_MIN, preferSwaps = false } = {},
) => {
  const legs = [];
  const filter = ordinary(tdSlot);
  if (tdSlot) {
    const td = nextLeg(ranked, legs, dismissed, rules, isTd);
    if (td) legs.push(td);
  }
  // (a usual line: a FILL one only joins below, when the slip is short)
  const line = nextLeg([...ranked].filter((l) => isGameLine(l) && !l.fill).sort(bySlot), legs, dismissed, rules, isGameLine);
  if (line) legs.push(line);
  while (legs.length < min.legs) {
    const n = nextLeg(ranked, legs, dismissed, rules, filter);
    if (!n) break;
    legs.push(n);
  }
  // still short (few player lines posted yet): the game's other line too
  // (its total with the moneyline or spread: fits)
  while (legs.length < min.legs) {
    const n = nextLeg([...ranked].filter(isGameLine).sort(bySlot), legs, dismissed, rules, isGameLine);
    if (!n) break;
    legs.push(n);
  }
  return reachMinimum(ranked, legs, { dismissed, rules, filter, swaps: true, min, preferSwaps }).map((l) => l.key);
};

// the legs after the person's picks (Dec 18: the minimum is only for the
// opening slip): the keys still on the board; a leg that dropped out (a line
// taken down, its leg type switched off) is replaced by the next best of its
// kind (a TD by a TD, a game line by a game line), so the slip keeps its count
export const settleParlay = (ranked, keys, { rules = {}, tdSlot = false, dismissed = new Set() } = {}) => {
  const byKey = new Map(ranked.map((l) => [l.key, l]));
  const out = keys.map((k) => byKey.get(k)).filter(Boolean);
  const had = {
    td: tdSlot && keys.some((k) => k.endsWith('|td|over')),
    // (ALL GAMES' keys start with the game's id: '<id>#game|ml|home')
    line: keys.some((k) => /(^|#)game\|/.test(k)),
  };
  Object.keys(had).forEach((slot) => {
    if (!had[slot] || out.some(SLOT_FILTER[slot])) return;
    const n = nextLeg(ranked, out, dismissed, rules, SLOT_FILTER[slot]);
    if (n) out.push(n);
  });
  const filter = ordinary(tdSlot);
  while (out.length < keys.length) {
    const n = nextLeg(ranked, out, dismissed, rules, filter);
    if (!n) break;
    out.push(n);
  }
  return out.map((l) => l.key);
};

// SWAP: the next best leg of its kind in its place (a TD leg: the next
// surest TD; a game line: the next game line); while the slip is at the
// minimum, the first that keeps it there. Every leg can always be swapped:
// once its kind's options are all used up the round starts over from the
// best (the leg first swapped away), and a TD or game line with no other of
// its kind takes an ordinary leg. null only when there's no other leg at all.
export const swapLeg = (ranked, keys, key, { rules = {}, tdSlot = false, dismissed = new Set(), min = PARLAY_MIN } = {}) => {
  const byKey = new Map(ranked.map((l) => [l.key, l]));
  const legs = keys.map((k) => byKey.get(k)).filter(Boolean);
  const old = byKey.get(key);
  if (!old) return null;
  const rest = legs.filter((l) => l.key !== key);
  const slot = slotOf(old, tdSlot);
  const tries = slot ? [SLOT_FILTER[slot], ordinary(tdSlot)] : [ordinary(tdSlot)];
  let gone = null;
  let options = [];
  for (const filter of tries) {
    gone = new Set(dismissed).add(key);
    options = openLegs(ranked, rest, gone, rules, filter);
    if (!options.length) {
      // swapped through them all: round again from the best
      gone = new Set([...dismissed].filter((k) => !byKey.has(k) || !filter(byKey.get(k))));
      gone.add(key);
      options = openLegs(ranked, rest, gone, rules, filter);
    }
    if (options.length) break;
  }
  if (!options.length) return null;
  const at = legs.indexOf(old);
  const put = (c) => [...rest.slice(0, at), c, ...rest.slice(at)];
  const keeps = meetsMinimum(legs, min) ? options.find((c) => meetsMinimum(put(c), min)) : null;
  return { keys: put(keeps || options[0]).map((l) => l.key), dismissed: [...gone] };
};

// ✕ works on any leg down to the last one
export const canRemove = (ranked, keys) => keys.length > 1;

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
  // stored with the leg (the central picks, and the game's own lines)
  if (leg.rows) return { rows: leg.rows };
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

// a game line leg once the game is final: 'won', 'lost', 'dnp' (a push:
// void), or null before then
export const lineLegResult = (leg, game) => {
  if (game.status?.state !== 'post') return null;
  const a = Number(game.away?.score);
  const h = Number(game.home?.score);
  if (game.away?.score === null || game.away?.score === undefined || !Number.isFinite(a) || !Number.isFinite(h)) return null;
  if (leg.kind === 'total') {
    const t = a + h;
    if (t === leg.line) return 'dnp';
    return (t > leg.line) === (leg.side === 'over') ? 'won' : 'lost';
  }
  const margin = leg.side === 'home' ? h - a : a - h;
  const cover = leg.kind === 'ml' ? margin : margin + leg.line;
  return cover > 0 ? 'won' : cover < 0 ? 'lost' : 'dnp';
};
