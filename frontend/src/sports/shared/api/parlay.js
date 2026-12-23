// DATA > PARLAY (every sport with player stats): MODEL, a 4-leg same game
// parlay of player props made of the legs most likely to come in, from the
// stars (each team's three biggest names) with one lesser name at most when
// his line is better value than any star's (modelSlip); and SETTINGS > ALL
// GAMES > PARLAY (one leg from each of 4 games). USER is the person's own.
//
// BETTING MODEL 1.4 (Dec 22): the NBA stars' legs can come from DraftKings'
// ladders ("15+ points"). NBA lines all sit near -110, so 4 of them paid
// about +450 and hit about 12%; with rungs near -240 a slip lands at +300 and
// should hit about 21% (37 games with whole ladders stored so far: 8 won
// against 6 without them, on the same nights: too few to prove it).
//
// BETTING MODEL 1.3 (Dec 22, Jonathan: "I want higher hitting results").
// Backtested on every DraftKings player line stored since April (82,000 NBA,
// 88,000 NHL and 17,000 NFL sides, each graded against the box score, the
// player's own games before it as the only history): DraftKings' prices are
// very well calibrated, and almost nothing in a player's recent games beats
// them. Kept, because they held up on games the model wasn't fitted on
// (LEG_MODEL): the NHL's short prices come in more often than they say
// (the price's chance stretched 12%); a player's hit rate over his last 60
// games (two seasons) in the NBA; his last 10 and last 60 in the NFL. Left
// out, because they didn't: overdue runs (betting a run to break lost in
// every league: the old DUE push is gone), streaks, repeating patterns,
// matchups, rest, form, and favouring overs (unders hit a point or two
// more than overs; the price already knows most of it).
//
// So a leg's chance is mostly its price's, and a parlay hits more often the
// shorter its legs are. A slip is the 4 legs, one a player, whose chances
// multiply to the most while it still pays at least +300 (SLIP.floor); the
// old slips aimed for +1000 and swapped in long legs to get there. In the
// forward test (games after the ones fitted on, $100 a slip):
// (stars only)
//   NHL  59 of 301 won (20%), paying about +330; old 0 of 8
//   NBA  25 of 212 (12%), about +450 (everyone: 31 of 213, 15%, about +400)
//        (NBA lines all sit near -110: 4 legs can't hit much more often)
//   NFL  9 of 98 (9%) at about +1100 (no NFL prices stored: -110 assumed)
// Teammates never share a stat the same way (two receivers' yards overs)
// unless we're 65%+ on both, never 3 legs of one stat, and the NFL never has
// a QB's passing and his receiver's catching going opposite ways.
//
// Once the game has started the legs are weighed against the lines it had
// before the start (getPregameProps), not DraftKings' in-game ones.
import { TUNE, candidatesOf, historiesOf, popularityOf, weigh } from './suggestions';
import { defenseRank, getTeamTable, scoresWithTeam, scoringOutlook } from './patternEvidence';
import { picksForGame } from './modelGrading';
import { PLAYER_STATS, madeLine } from './playerProps';

// A leg's chance: sigmoid(price * logit(the price's own chance, the book's
// cut taken out) + h10 * (last-10 hit rate - 0.5) + hL * (last-60 hit rate -
// 0.5)), fitted on the stored lines (scratchpad pbt/, Dec 22). MLB (off
// season, not fitted) borrows the NBA's.
export const LEG_MODEL = {
  nba: { price: 0.99, hL: 0.14 },
  nhl: { price: 1.12 },
  nfl: { price: 1.0, h10: 0.28, hL: 0.15 },
  mlb: { price: 1.0, hL: 0.14 },
};
// the slip: 4 legs, paying +300 at least (decimal 4), each leg -500 to +250,
// the most likely `look` legs searched
export const SLIP = { legs: 4, floor: 4, minPrice: -500, maxPrice: 250, look: 24 };
// the stars: each team's three biggest names (starRanks)
export const STARS_PER_TEAM = 3;
// a lesser name gets on the MODEL slip only when his line is attractive: worth
// more for its price than every star's line in the game, by this much a dollar
// (attractiveLegs), and at most LESSER_MAX of them a slip (Jonathan, Dec 22)
export const ATTRACTIVE_EDGE = 0.005;
export const LESSER_MAX = 1;
// everyone with a line is looked at (the most a game)
const ALL_PLAYERS_MAX = 40;
// teammates competing for one stat (Jonathan, Dec 21: no two receivers' yards
// on one slip): a stat's legs share a family (combos count toward each of
// theirs); two teammates the same way in one family only when we're very sure
// of both (SAME_STAT_SURE), and never more than two legs of one stat a slip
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
// cand would compete with a teammate's leg for the same stat (both the same
// way), or make a third leg of one stat
export const sameStatClash = (cand, legs) => {
  const same = legs.filter((l) => shares(l, cand));
  if (!same.length) return false;
  if (same.length >= SAME_STAT_MAX) return true;
  const way = (l) => (l.side === 'under' ? 'under' : 'over');
  const mates = same.filter((l) => l.team && l.team === cand.team && way(l) === way(cand));
  return mates.length > 0 && (cand.p < SAME_STAT_SURE || mates.some((l) => !(l.p >= SAME_STAT_SURE)));
};
const ASSUMED_PRICE = -110; // a line with no price kept (the NFL's, often)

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
const sigmoid = (z) => 1 / (1 + Math.exp(-z));
const logit = (p) => Math.log(p / (1 - p));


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
  // shorter: a 22% chance or better)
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

// ---------- the leg model ----------

// (rung: a ladder leg's number, "15+ points")
export const legKey = (playerId, statKey, side, rung = null) => `${playerId}|${statKey}|${side}${has(rung) ? `|${rung}+` : ''}`;

// A ladder rung's chance from its price alone: rungs have no other side to
// take DraftKings' cut out with, so it's fitted (10,800 NBA rungs, Dec 17-21,
// each night checked with a fit on the others). Nothing in a player's last 10
// or 60 games added to it. Short rungs cost the least (-600 to -150: 2-5% a
// bet, against about 6% on a standard line) and long ones by far the most
// (+800 and up lost half the money and more), so only RUNG.min to RUNG.max is used.
export const RUNG = { a: -0.139, b: 1.013, min: -500, max: 100 };
export const rungChance = (price) => sigmoid(RUNG.a + RUNG.b * logit(impliedOf(price)));
// the rung nearest the price 4 even legs need to pay +300 (about -240)
const rungNear = (rungs) => {
  const want = Math.log(SLIP.floor) / SLIP.legs;
  return (
    rungs
      .filter(([, price]) => has(price) && price >= RUNG.min && price <= RUNG.max)
      .map((r) => ({ r, off: Math.abs(Math.log(decimalOdds(r[1])) - want) }))
      .sort((x, y) => x.off - y.off)[0]?.r || null
  );
};

// how often this side of the line came in: his last 10 and last 60 games
// (two seasons), newest first; null with fewer than 5
export const sideRates = (games, stat, prop, side) => {
  const made = (g) => {
    const v = stat.value(g.stats || {});
    return side === 'over' ? madeLine(v, prop) : v < prop.line;
  };
  const list = (games || []).slice(0, 60);
  if (list.length < 5) return null;
  const marks = list.map(made);
  const rate = (xs) => xs.filter(Boolean).length / xs.length;
  return { h10: rate(marks.slice(0, 10)), hL: rate(marks), of10: Math.min(10, marks.length), ofL: marks.length };
};

// our chance for a leg: the price's own chance (fair), stretched or not by
// the league's fit, moved a little by his hit rates (LEG_MODEL)
export const legChance = (lg, fair, rates = null) => {
  const m = LEG_MODEL[lg] || LEG_MODEL.mlb;
  const f = Math.min(0.97, Math.max(0.03, fair));
  let z = m.price * logit(f);
  if (rates && m.h10) z += m.h10 * (rates.h10 - 0.5);
  if (rates && m.hL) z += m.hL * (rates.hL - 0.5);
  return Math.min(0.97, Math.max(0.02, sigmoid(z)));
};

// ESPN leaves the season off NBA / NHL / MLB games (Dec 22): from the date
// (the NBA and NHL count a season by the year it ends, the NFL by the year it
// starts)
export const seasonOf = (lg, game) => {
  if (game?.season) return Number(game.season);
  const d = game?.date ? new Date(game.date) : new Date();
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth();
  if (lg === 'nfl') return m < 6 ? y - 1 : y;
  if (lg === 'nba' || lg === 'nhl') return m >= 8 ? y + 1 : y;
  return y;
};

// The stars: each team's players ranked by their biggest line in the league's
// headline stats (a star's points line is his team's biggest), then by how
// many lines DraftKings has for them. cands: [{ player, stat, prop }] ->
// Map(player id -> rank, 1 = the biggest)
const STAR_STATS = {
  nba: { pts: 1 },
  nhl: { sog: 1, pts: 1 },
  nfl: { passYds: 1 / 3.5, recYds: 1, rushYds: 1 },
  mlb: { tb: 1, hrr: 1, k: 0.3 },
};
export const starRanks = (lg, cands) => {
  const weights = STAR_STATS[lg] || {};
  const by = new Map();
  cands.forEach(({ player, stat, prop }) => {
    const cur = by.get(player.id) || { player, size: 0, markets: 0 };
    cur.markets += 1;
    if (weights[stat.key] && !has(prop.atLeast) && has(prop.line)) cur.size = Math.max(cur.size, prop.line * weights[stat.key]);
    by.set(player.id, cur);
  });
  const ranks = new Map();
  ['away', 'home'].forEach((side) => {
    [...by.values()]
      .filter((x) => x.player.teamSide === side)
      .sort((a, b) => b.size - a.size || b.markets - a.markets)
      .forEach((x, i) => ranks.set(x.player.id, i + 1));
  });
  return ranks;
};
export const isStar = (l) => (l.star || 99) <= STARS_PER_TEAM;

// the facts weigh() works out (hit rates, averages, his games against them)
// for any price; the chance itself is legChance's
const FACTS_TUNE = { ...TUNE, maxFav: -100000, maxDog: 100000, form: [0.15, 0.25, 0.6], blend: [0.45, 0.15, 0.4], pattern: 0 };

// The game's legs, likeliest first: the likelier side of each of DraftKings'
// lines for its players, -500 to +250, each { key, playerId, kind ('prop' |
// 'td'), team, group, statKey, side, player, stat, prop, price (null: none
// posted), p, fair, ev, star, rates, facts, games, context }; { legs, lines,
// looked }. lineFor(player, stat): his line with DraftKings' prices (the
// pregame one once the game is on); tdPrice(player): his anytime TD price
// (the NFL). assumePrices: weigh lines without prices at -110 before the
// start too (the NFL when SportsGameOdds, its only source of prices, can't
// be reached). maxPlayers: how many players' games are looked at (the
// best-known first). rungsOf(player, stat): his ladder ([[15, -240], ...], the
// NBA): each star's legs get one rung a stat too (rung: 15), an over.
export const rankParlayLegs = async ({
  lg,
  game: rawGame,
  players,
  lineFor,
  tdPrice = null,
  onProgress = null,
  assumePrices = false,
  maxPlayers = ALL_PLAYERS_MAX,
  rungsOf = null,
}) => {
  const game = { ...rawGame, season: seasonOf(lg, rawGame) };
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
  const stars = starRanks(lg, cands);
  const [histories, table, stored] = await Promise.all([
    historiesOf({ lg, game, pop, onProgress, maxPlayers }),
    getTeamTable(lg, game.season).catch(() => null),
    picksForGame(lg, game).catch(() => null),
  ]);
  const oppSideOf = (p) => (p.teamSide === 'away' ? 'home' : 'away');
  const lines = stored?.lines || null;

  const legs = [];
  cands
    .filter((c) => histories.has(c.player.id))
    .forEach((c) => {
      const games = histories.get(c.player.id);
      const td = c.stat.key === 'td';
      const sides = td ? ['over'] : ['over', 'under'];
      const options = sides
        .map((side) => {
          const x = weigh({
            ...c,
            lg,
            side,
            games,
            opponent: game[oppSideOf(c.player)]?.team?.abbreviation || null,
            popularity: pop.get(c.player.id) || 0,
            game,
            T: FACTS_TUNE,
          });
          if (!x || x.price < SLIP.minPrice || x.price > SLIP.maxPrice) return null;
          const rates = sideRates(games, c.stat, c.prop, side);
          const p = legChance(lg, x.fair, rates);
          return { ...x, p, ev: p * decimalOdds(x.price) - 1, rates };
        })
        .filter(Boolean)
        .sort((a, b) => b.p - a.p);
      const x = options[0];
      if (!x) return;
      legs.push({
        ...x,
        key: legKey(x.player.id, x.stat.key, x.side),
        playerId: String(x.player.id),
        kind: td ? 'td' : 'prop',
        team: x.player.teamSide,
        group: groupOf(x.player.position),
        statKey: x.stat.key,
        price: x.prop.assumed ? null : x.price,
        star: stars.get(x.player.id) || 99,
        games,
        context: contextOf({ lg, game, leg: x, games, table, lines }),
      });
    });
  // the stars' ladder rungs
  const known = new Map(cands.map((c) => [c.player.id, c.player]));
  if (rungsOf) {
    [...known.values()]
      .filter((player) => (stars.get(player.id) || 99) <= STARS_PER_TEAM && histories.has(player.id))
      .forEach((player) => {
        const games = histories.get(player.id);
        (PLAYER_STATS[lg] || []).forEach((stat) => {
          const rung = rungNear(rungsOf(player, stat) || []);
          if (!rung) return;
          const [target, price] = rung;
          const x = weigh({
            lg,
            player,
            stat,
            prop: { line: target - 0.5, atLeast: target, over: price, under: null },
            side: 'over',
            games,
            opponent: game[oppSideOf(player)]?.team?.abbreviation || null,
            popularity: pop.get(player.id) || 0,
            game,
            T: FACTS_TUNE,
          });
          if (!x) return;
          const p = rungChance(price);
          legs.push({
            ...x,
            p,
            fair: p,
            ev: p * decimalOdds(price) - 1,
            rates: sideRates(games, stat, x.prop, 'over'),
            key: legKey(player.id, stat.key, 'over', target),
            rung: target,
            playerId: String(player.id),
            kind: 'prop',
            team: player.teamSide,
            group: groupOf(player.position),
            statKey: stat.key,
            price,
            star: stars.get(player.id),
            games,
            context: contextOf({ lg, game, leg: x, games, table, lines }),
          });
        });
      });
  }
  legs.sort((a, b) => b.p - a.p);
  return { legs, lines: cands.length, looked: histories.size };
};

// ---------- the slip ----------

// a leg's price as decimal odds; with none posted, -110's
const decOf = (l) => (has(l.price) ? decimalOdds(l.price) : decimalOdds(ASSUMED_PRICE));
export const slipDecimal = (legs) => legs.reduce((t, l) => t * decOf(l), 1);
const isTd = (l) => l.kind === 'td';
// a game's own lines (ML, SPREAD, O/U): only on a person's own slip (USER)
export const isGameLine = (l) => l.kind === 'ml' || l.kind === 'spread' || l.kind === 'total';

// at least half of a slip's prop legs are overs (Jonathan, Dec 22); a TD or
// 1+ leg counts as an over, game lines don't count either way
export const isUnderLeg = (l) => !isTd(l) && !isGameLine(l) && l.side === 'under';
export const tooManyUnders = (legs) => {
  const props = legs.filter((l) => !isGameLine(l)).length;
  return legs.filter(isUnderLeg).length > Math.floor(props / 2);
};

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

// can cand join these legs? One leg a player (and with perGame, a game), no
// teammates on one stat the same way, no NFL QB / receiver pull
const fits = (cand, legs, { perGame = false } = {}) => {
  if (legs.some((l) => l.playerId === cand.playerId)) return false;
  if (perGame && legs.some((l) => l.gameId === cand.gameId)) return false;
  if (legs.some((l) => nflConflict(l, cand))) return false;
  return !sameStatClash(cand, legs);
};

// The slip: `size` legs whose chances multiply to the most, paying `floor`
// (decimal) at least, at least half of them overs (tooManyUnders), from the
// `look` likeliest legs, the likeliest of those priced to reach the floor, and
// the likeliest overs (half as many each). Short of the
// floor at full size: the likeliest slip without it; short of legs: as many
// as fit. -> keys, likeliest leg first
export const buildSlip = (
  legs,
  { size = SLIP.legs, floor = SLIP.floor, perGame = false, look = SLIP.look, maxLesser = Infinity } = {},
) => {
  const ranked = [...legs].filter((l) => has(l.p)).sort((a, b) => b.p - a.p);
  const overs = ranked.filter((l) => !isUnderLeg(l)).slice(0, Math.ceil(look / 2));
  // (all short prices would never add up to the floor)
  const longer = ranked.filter((l) => decOf(l) >= floor ** (1 / size)).slice(0, Math.ceil(look / 2));
  const pool = [...new Set([...ranked.slice(0, look), ...longer, ...overs])].sort((a, b) => b.p - a.p);
  const search = (n, needFloor) => {
    let best = null;
    let bestP = -1;
    const walk = (from, chosen, prod) => {
      if (chosen.filter(isUnderLeg).length > Math.floor(n / 2)) return;
      if (chosen.filter((l) => !isStar(l)).length > maxLesser) return;
      if (chosen.length === n) {
        if (needFloor && slipDecimal(chosen) < floor - 1e-9) return;
        if (prod > bestP) {
          bestP = prod;
          best = chosen;
        }
        return;
      }
      for (let i = from; i <= pool.length - (n - chosen.length); i += 1) {
        const c = pool[i];
        // (sorted likeliest first: nothing further on can beat the best)
        if (prod * c.p ** (n - chosen.length) <= bestP) return;
        if (fits(c, chosen, { perGame })) walk(i + 1, [...chosen, c], prod * c.p);
      }
    };
    walk(0, [], 1);
    return best;
  };
  for (let n = size; n >= 1; n -= 1) {
    const found = search(n, true) || search(n, false);
    if (found) return found.map((l) => l.key);
  }
  return [];
};

// the lesser names whose lines are attractive: worth more (ev, our chance
// times what it pays) than every star's line in the same game (standard lines
// against standard lines: only the stars' ladder rungs are looked at)
export const attractiveLegs = (legs) => {
  const best = new Map();
  legs.filter((l) => isStar(l) && has(l.ev) && !has(l.rung)).forEach((l) => {
    best.set(l.gameId, Math.max(best.get(l.gameId) ?? -Infinity, l.ev));
  });
  return legs.filter((l) => !isStar(l) && has(l.ev) && best.has(l.gameId) && l.ev >= best.get(l.gameId) + ATTRACTIVE_EDGE);
};

// The MODEL slip (DATA > PARLAY): the stars' likeliest legs, with one lesser
// name at most and only on an attractive line. Short of legs that way (few
// stars have lines yet): anyone. -> keys, likeliest leg first
export const modelSlip = (legs, options = {}) => {
  const size = options.size || SLIP.legs;
  const pool = [...legs.filter(isStar), ...attractiveLegs(legs)];
  const slip = buildSlip(pool, { ...options, maxLesser: LESSER_MAX });
  if (slip.length >= size) return slip;
  const anyone = buildSlip(legs, options);
  return anyone.length > slip.length ? anyone : slip;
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

// ---------- what the rows draw on ----------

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
// 10 as context only), his average against the line, the matchup, the
// lines' team total, his role, his games against them, home / road, rest,
// the price. (No DUE or PATTERN rows since 1.3: neither predicted anything
// in the backtest.) { rows }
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
  const { stat, prop, side, facts: f, context: c = {}, p, fair, price } = leg;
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

  if (has(price) && has(leg.rung)) {
    rows.push(row('PRICE', `${pct(p)} with DraftKings' cut taken out (${fmtPrice(price)})`));
  } else if (has(price)) {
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
