// PLAYER STATS > SUGGESTED: up to 10 player prop bets for a game, each with
// why. Every line DraftKings has for the game's players is weighed against
// the player's own games:
//  - his last 10 and this season (last season too early on): how often he
//    cleared the line, and his averages
//  - a fitted chance of clearing it: a Poisson count for small numbers
//    (touchdowns, goals, home runs...), a normal curve for big ones (yards,
//    points), from his recent form and the season
//  - his games against this opponent (this season and last)
//  - form: his last 5 against the season
//  - patterns: a repeating run of overs and unders ("over, over, under" three
//    times) and what it says comes next; a long streak
// The chance is set against the price's own (the bookmaker's cut taken out)
// and the bets worth the most per dollar are suggested, leaning toward the
// best-known players (the ones with the most lines, the biggest numbers).
import { PLAYER_STATS, statFits, getPlayerHistory, madeLine } from './playerProps';
import { runWithConcurrency } from './http';

export const SUGGESTED = { key: 'suggested', label: 'SUGGESTED' };
export const PATTERNS = { key: 'patterns', label: 'PATTERNS' };
const PATTERN_GAMES = 20; // how far back a run is followed
const LAST10 = 10;
export const MAX_PICKS = 10;
const MAX_PLAYERS = 18; // the best-known players looked at
const PER_PLAYER = 2;
const PER_STAT = 3;

// The weights. Backtested on this season's finished games (Oct 21 - Dec 10
// 2026; scratchpad sbt/run.cjs): NBA 352 games, 3,414 picks, 51.9% won,
// -1.2% a bet at the closing prices (unders about even, overs -4.6%); NHL 457
// games, -6.0%. Leaving out comebacks, odd lines, prices of -150 or shorter
// and big claimed edges, and leaning to unders, did better than the plain
// model (-2.0% / -8.4%); betting against the model did much worse (-10.5%).
// No setting tried beat the bookmaker's cut on both leagues.
export const TUNE = {
  form: [0.45, 0.3, 0.25], // fitted average: last 5, last 10, season
  blend: [0.4, 0.3, 0.3], // chance: fitted curve, last-10 rate, season rate
  shrinkGames: 6, // hit rates pulled toward the price's chance as if this many games
  matchup: 0.25,
  pattern: 0.025,
  trust: 0.5, // how much of our difference from the price is believed
  trustRisky: 0.25, // ...when he's back from time off, or the line is far off his numbers
  minEv: 0.02,
  minEvPopular: 0.01,
  minP: 0.5,
  evAnyway: 0.06,
  maxFav: -150,
  maxDog: 450,
  sides: ['over', 'under'],
  stats: null, // only these stat keys (null: all)
  contra: false, // research: bet against his recent run
  dropRisky: true, // leave out picks on a player just back from time off, or a line far off his numbers
  maxEv: 0.15, // leave out picks that claim more than this (usually the model missing news)
  maxEvOneSided: 0.25, // the same for 1+ markets (anytime TD, to score), whose fair price is rougher
  overMinEv: 0.06, // overs must show at least this much (books price overs worse)
  underBonus: 0.04, // added to an under's score
};

const has = (v) => v !== null && v !== undefined;
const n = (v) => (Number.isFinite(v) ? v : 0);
const implied = (ml) => (ml < 0 ? -ml / (-ml + 100) : 100 / (ml + 100));
const decimal = (ml) => (ml < 0 ? 1 + 100 / -ml : 1 + ml / 100);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs) => {
  if (xs.length < 2) return 0;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1));
};
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const pct = (p) => `${Math.round(p * 100)}%`;

// P(X >= k) for a Poisson count with mean m
const poissonAtLeast = (m, k) => {
  if (k <= 0) return 1;
  let term = Math.exp(-m);
  let below = term;
  for (let i = 1; i < k; i++) {
    term *= m / i;
    below += term;
  }
  return Math.max(0, Math.min(1, 1 - below));
};
// P(X > x) for a normal curve
const normalAbove = (x, m, s) => {
  const z = (x - m) / (s * Math.SQRT2);
  // erf (Abramowitz-Stegun)
  const t = 1 / (1 + 0.3275911 * Math.abs(z));
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  const erf = z >= 0 ? y : -y;
  return 0.5 * (1 - erf);
};

// The NFL's ANYTIME TD as a stat, so it can be weighed like the others
export const NFL_TD = {
  key: 'td',
  label: 'ANYTIME TD',
  value: (s) => n(s.rushingTouchdowns) + n(s.receivingTouchdowns),
  for: ['QB', 'RB', 'FB', 'WR', 'TE'],
};

// A repeating run in a string of O (over) and U (under), newest last: the
// shortest period 2-4 that has both in it, repeating over at least 6 games
// (2 or more times round); what comes next if it keeps going.
export const findPattern = (seq) => {
  for (let q = 2; q <= 4; q++) {
    let len = q;
    while (len < seq.length && seq[seq.length - 1 - len] === seq[seq.length - 1 - len + q]) len++;
    const cycle = seq.slice(seq.length - q);
    if (len >= Math.max(6, 2 * q) && cycle.includes('O') && cycle.includes('U')) {
      const run = seq.slice(seq.length - len);
      return { cycle: seq.slice(seq.length - len, seq.length - len + q), length: len, next: run[len - q], run };
    }
  }
  return null;
};
const sideWord = (c) => (c === 'O' ? 'over' : 'under');

// every line worth a look, for the players on the toggle: { player, stat, prop }
// needPrice: only lines DraftKings has a price on (a bet); PATTERNS takes any
// line (ESPN keeps a finished game's lines but drops their prices)
export const candidatesOf = ({ lg, players, lineFor, tdPrice, needPrice = true }) => {
  const stats = PLAYER_STATS[lg] || [];
  const list = [];
  players.forEach((p) => {
    stats.forEach((s) => {
      if (!statFits(s, p.position)) return;
      const prop = lineFor(p, s);
      if (prop && (needPrice ? has(prop.over) || has(prop.under) : has(prop.line)))
        list.push({ player: p, stat: s, prop });
    });
    if (lg === 'nfl' && tdPrice && statFits(NFL_TD, p.position)) {
      const price = tdPrice(p);
      if (has(price)) list.push({ player: p, stat: NFL_TD, prop: { line: 0.5, atLeast: 1, over: price, under: null } });
    }
  });
  return list;
};

// how well known each player is: how many lines he has, and how big his
// lines are next to everyone else's in the same stat (a star's points line
// is the game's biggest; a goalie's saves don't drown out the skaters)
export const popularityOf = (cands) => {
  const markets = new Map();
  const maxByStat = new Map();
  cands.forEach(({ player, prop, stat }) => {
    markets.set(player.id, (markets.get(player.id) || 0) + 1);
    if (!has(prop.atLeast)) maxByStat.set(stat.key, Math.max(maxByStat.get(stat.key) || 0, prop.line || 0));
  });
  const size = new Map();
  cands.forEach(({ player, prop, stat }) => {
    const top = maxByStat.get(stat.key);
    if (has(prop.atLeast) || !top) return;
    size.set(player.id, Math.max(size.get(player.id) || 0, (prop.line || 0) / top));
  });
  const maxM = Math.max(1, ...markets.values());
  const out = new Map();
  markets.forEach((m, id) => out.set(id, 0.4 * (m / maxM) + 0.6 * (size.get(id) || 0)));
  return out;
};

// one line, one side ('over' / 'under'), against his games (newest first)
export const weigh = ({ lg, player, stat, prop, side, games, opponent, popularity, game, T }) => {
  const price = side === 'over' ? prop.over : prop.under;
  if (!has(price) || price < T.maxFav || price > T.maxDog) return null;
  if (games.length < 5) return null;
  const values = games.map((g) => stat.value(g.stats || {}));
  const made = (v) => (side === 'over' ? madeLine(v, prop) : v < prop.line);
  const last10 = values.slice(0, 10);
  const thisSeason = games.filter((g) => g.season === game.season).map((g) => stat.value(g.stats || {}));
  const seasonVals = thisSeason.length >= 5 ? thisSeason : values.slice(0, 20);
  const hits10 = last10.filter(made).length;
  const hitsS = seasonVals.filter(made).length;

  // the price's own chance, the bookmaker's cut taken out
  const other = side === 'over' ? prop.under : prop.over;
  const fair = has(other) ? implied(price) / (implied(price) + implied(other)) : implied(price) / 1.07;

  // fitted chance: the last 5 weighted most, then the last 10, then the season
  const m = T.form[0] * mean(values.slice(0, 5)) + T.form[1] * mean(last10) + T.form[2] * mean(seasonVals);
  const target = has(prop.atLeast) ? prop.atLeast : Math.floor(prop.line) + 1; // the smallest number that's over
  let pOver;
  if (m < 4 && prop.line < 4) pOver = poissonAtLeast(Math.max(m, 0.02), target);
  else pOver = normalAbove(prop.line, m, Math.max(sd(values.slice(0, 20)), 0.15 * m + 0.5));
  const pDist = side === 'over' ? pOver : 1 - pOver;
  // hit rates, pulled toward the price's chance when there are few games
  const shrink = (hits, of, k = T.shrinkGames) => (hits + k * fair) / (of + k);
  let p =
    T.blend[0] * pDist + T.blend[1] * shrink(hits10, last10.length) + T.blend[2] * shrink(hitsS, seasonVals.length);

  // against this opponent
  const vsGames = opponent ? games.filter((g) => (g.opp || '').split(' ').pop() === opponent) : [];
  const vsValues = vsGames.map((g) => stat.value(g.stats || {}));
  const vsHits = vsValues.filter(made).length;
  if (vsValues.length >= 2) p += T.matchup * (shrink(vsHits, vsValues.length, 4) - fair);

  // over / under run, newest last
  const seq = values
    .slice(0, 12)
    .reverse()
    .map((v) => (madeLine(v, prop) ? 'O' : 'U'))
    .join('');
  const pattern = findPattern(seq);
  const mine = side === 'over' ? 'O' : 'U';
  if (pattern) p += pattern.next === mine ? T.pattern : -T.pattern;
  let streak = 0;
  while (streak < seq.length && seq[seq.length - 1 - streak] === mine) streak++;

  // the price knows things his games don't (injuries, minutes, the lineup):
  // only half of where we differ from it is trusted; a quarter when he's just
  // back from time off or the line is far from his numbers (usually news)
  const DAY = 24 * 60 * 60 * 1000;
  const lastDate = games[0]?.date ? new Date(games[0].date).getTime() : null;
  // a gap of more than two weeks (three for the NFL: byes) in his last three
  // games, inside one season (not the summer between two)
  const longGap = lg === 'nfl' ? 21 : 14;
  const gapIn = games.slice(0, 3).findIndex((g, i) => {
    const after = i === 0 ? game : games[i - 1];
    const next = after?.date ? new Date(after.date).getTime() : null;
    const sameSeason = (i === 0 ? game.season : games[i - 1].season) === g.season;
    return sameSeason && next && g.date && (next - new Date(g.date).getTime()) / DAY > longGap;
  });
  const backFrom =
    gapIn >= 0
      ? Math.round(
          ((gapIn === 0 ? new Date(game.date).getTime() : new Date(games[gapIn - 1].date).getTime()) -
            new Date(games[gapIn].date).getTime()) /
            DAY,
        )
      : 0;
  const avg10 = mean(last10);
  const offLine = !has(prop.atLeast) && prop.line > 1 && Math.abs(avg10 - prop.line) / prop.line > 0.45;
  const trust = backFrom || offLine ? T.trustRisky : T.trust;
  p = T.contra ? fair - trust * (p - fair) : fair + trust * (p - fair);
  p = Math.max(0.02, Math.min(0.97, p));
  const ev = p * decimal(price) - 1;
  const last5 = mean(values.slice(0, 5));
  const seasonAvg = mean(seasonVals);
  return {
    player,
    stat,
    prop,
    side,
    price,
    p,
    fair,
    ev,
    popularity,
    // value first, scaled by how well known he is (a lesser-known player needs
    // more value to make the list), a little extra when a pattern agrees
    score: ev * (0.4 + 0.6 * popularity) + 0.1 * popularity + (pattern && pattern.next === mine ? 0.02 : 0),
    facts: {
      hits10,
      of10: last10.length,
      hitsS,
      ofS: seasonVals.length,
      seasonLabel: thisSeason.length >= 5 ? 'this season' : 'in his last 20',
      avg10: mean(last10),
      seasonAvg,
      last5,
      vsValues,
      vsHits,
      opponent,
      pattern,
      streak,
      backFrom,
      gamesSinceBack: gapIn >= 0 ? gapIn : null,
      offLine,
      lastDate,
    },
  };
};

// the reasons, in plain words
export const reasonsFor = (pick) => {
  const { facts: f, side, prop, stat } = pick;
  const word = side === 'over' ? 'over' : 'under';
  const unit = stat.key === 'td' ? 'touchdowns' : stat.label.toLowerCase();
  const lineText = has(prop.atLeast) ? `${prop.atLeast}+` : fmt(prop.line);
  const out = [];
  const one = (v) => fmt(Math.round(v * 10) / 10);
  out.push(
    `${side === 'over' && has(prop.atLeast) ? `${lineText} in` : `${word[0].toUpperCase()}${word.slice(1)} ${lineText} in`} ${f.hits10} of his last ${f.of10}, and ${f.hitsS} of ${f.ofS} ${f.seasonLabel}.`,
  );
  out.push(
    `Averaging ${one(f.avg10)} ${unit} over his last ${f.of10}${f.seasonLabel === 'this season' ? ` and ${one(f.seasonAvg)} this season` : ''}.`,
  );
  if (f.vsValues.length) {
    out.push(
      `Against ${f.opponent}: ${f.vsValues.slice(0, 4).map(fmt).join(', ')}${f.vsValues.length > 4 ? '…' : ''} (${word} in ${f.vsHits} of ${f.vsValues.length}).`,
    );
  }
  if (f.seasonAvg > 0 && Math.abs(f.last5 - f.seasonAvg) / f.seasonAvg >= 0.15) {
    out.push(
      `${f.last5 > f.seasonAvg ? 'Heating up' : 'Cooling off'}: ${fmt(Math.round(f.last5 * 10) / 10)} a game over his last 5.`,
    );
  }
  if (f.streak >= 4) out.push(`${word[0].toUpperCase()}${word.slice(1)} in his last ${f.streak} straight.`);
  if (f.pattern) {
    const said = f.pattern.cycle.split('').map(sideWord).join(', ');
    out.push(
      `PATTERN: ${said}, repeating for his last ${f.pattern.length} games: it says ${sideWord(f.pattern.next).toUpperCase()} is due next${
        f.pattern.next === (side === 'over' ? 'O' : 'U') ? '' : ' (this pick bets on it breaking)'
      }.`,
    );
  }
  if (f.backFrom) {
    out.push(
      f.gamesSinceBack === 0
        ? `Careful: his first game back after ${f.backFrom} days out. The line may know something about his minutes.`
        : `Careful: back from ${f.backFrom} days out, ${f.gamesSinceBack} game${f.gamesSinceBack === 1 ? '' : 's'} ago. The line may know something about his role.`,
    );
  } else if (f.offLine) {
    out.push(`Careful: the line is far from his average, which usually means news (minutes, role, an injury).`);
  }
  out.push(
    `Our chance ${pct(pick.p)} against the price's ${pct(pick.fair)}: worth about ${pick.ev >= 0 ? '+' : ''}${pct(pick.ev)} a dollar.`,
  );
  return out;
};

// The game's suggestions: [{ player, stat, prop, side, price, p, fair, ev, facts }]
// lineFor(player, stat): his line with prices; tdPrice(player): his anytime
// TD price (NFL). onProgress(done, of) while his games load.
// the best-known players' games before this one (newest first), by player id
export const historiesOf = async ({ lg, game, pop, onProgress, maxPlayers = MAX_PLAYERS }) => {
  const ranked = [...pop.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxPlayers)
    .map(([id]) => id);
  const start = game.date ? new Date(game.date).getTime() : Infinity;
  let done = 0;
  const histories = new Map();
  const results = await runWithConcurrency(
    ranked.map((id) => async () => {
      const games = await getPlayerHistory(lg, id, game.season).catch(() => []);
      done += 1;
      if (onProgress) onProgress(done, ranked.length);
      return [id, games.filter((g) => g.id !== String(game.id) && (!g.date || new Date(g.date).getTime() < start))];
    }),
    4,
  );
  results.forEach((r) => {
    if (r.ok) histories.set(r.value[0], r.value[1]);
  });
  return histories;
};

// PATTERNS: the game's lines where a player's overs and unders have been
// repeating (findPattern, over his last 20 games), longest-running first, up
// to 10 (limit): [{ player, stat, prop, side (what the pattern says is due),
// price, pattern, seq, games, popularity }]. maxPlayers: how many of the
// best-known players are looked at (MODEL > PATTERNS looks at fewer a game).
export const findPatterns = async ({
  lg,
  game,
  players,
  lineFor,
  tdPrice = null,
  onProgress = null,
  maxPlayers = MAX_PLAYERS,
  limit = MAX_PICKS,
}) => {
  const cands = candidatesOf({ lg, players, lineFor, tdPrice, needPrice: false });
  if (!cands.length) return { found: [], looked: 0, lines: 0 };
  const pop = popularityOf(cands);
  const histories = await historiesOf({ lg, game, pop, onProgress, maxPlayers });
  const found = cands
    .filter((c) => histories.has(c.player.id))
    .map((c) => {
      const games = histories.get(c.player.id);
      const seq = games
        .slice(0, PATTERN_GAMES)
        .reverse()
        .map((g) => (madeLine(c.stat.value(g.stats || {}), c.prop) ? 'O' : 'U'))
        .join('');
      const pattern = findPattern(seq);
      if (!pattern) return null;
      const side = pattern.next === 'O' ? 'over' : 'under';
      return {
        ...c,
        side,
        price: side === 'over' ? c.prop.over : c.prop.under,
        pattern,
        seq,
        games,
        popularity: pop.get(c.player.id) || 0,
      };
    })
    .filter(Boolean)
    .sort((a, b) => b.pattern.length - a.pattern.length || b.popularity - a.popularity)
    .slice(0, limit * 4);
  // two per player at most (his related stats often share one run)
  const perPlayer = new Map();
  const kept = found
    .filter((f) => {
      perPlayer.set(f.player.id, (perPlayer.get(f.player.id) || 0) + 1);
      return perPlayer.get(f.player.id) <= PER_PLAYER;
    })
    .slice(0, limit);
  return { found: kept, looked: histories.size, lines: cands.length };
};

// the pattern in plain words
export const patternWords = (found) => {
  const { pattern, side, prop, stat, price } = found;
  const said = pattern.cycle.split('').map(sideWord).join(', ');
  const rounds = Math.floor(pattern.length / pattern.cycle.length);
  const lineText = has(prop.atLeast) ? `${prop.atLeast}+` : fmt(prop.line);
  const unit = stat.key === 'td' ? 'touchdowns' : stat.label.toLowerCase();
  return [
    `${said}, repeating for his last ${pattern.length} games (${rounds} times round) against ${lineText} ${unit}.`,
    // (no price on either side: a finished game, whose prices ESPN drops)
    `If it keeps going, ${side.toUpperCase()} is due next${
      has(price) || (!has(prop.over) && !has(prop.under)) ? '' : `, though DraftKings has no ${side} price for it`
    }.`,
  ];
};

export const suggestBets = async ({ lg, game, players, lineFor, tdPrice = null, onProgress = null, tune = null }) => {
  const T = tune ? { ...TUNE, ...tune } : TUNE;
  const cands = candidatesOf({ lg, players, lineFor, tdPrice });
  if (!cands.length) return { picks: [], looked: 0, lines: 0 };
  const pop = popularityOf(cands);
  const histories = await historiesOf({ lg, game, pop, onProgress });
  const opponentOf = (p) => game[p.teamSide === 'away' ? 'home' : 'away']?.team?.abbreviation || null;
  const weighed = cands
    .filter((c) => histories.has(c.player.id))
    .filter((c) => !T.stats || T.stats.includes(c.stat.key))
    .flatMap((c) =>
      T.sides.map((side) =>
        weigh({
          ...c,
          lg,
          side,
          games: histories.get(c.player.id),
          opponent: opponentOf(c.player),
          popularity: pop.get(c.player.id) || 0,
          game,
          T,
        }),
      ),
    )
    .filter(
      (x) =>
        x &&
        x.ev > (x.popularity >= 0.5 ? T.minEvPopular : T.minEv) &&
        (x.p >= T.minP || x.ev > T.evAnyway) &&
        !(T.dropRisky && (x.facts.backFrom || x.facts.offLine)) &&
        !(x.side === 'over' && T.overMinEv !== null && x.ev < T.overMinEv) &&
        !(has(x.prop.atLeast)
          ? T.maxEvOneSided !== null && x.ev > T.maxEvOneSided
          : T.maxEv !== null && x.ev > T.maxEv),
    );
  // the best per line (never both sides), then the best overall, a couple per
  // player and a few per stat at most
  weighed.forEach((x) => {
    if (x.side === 'under') x.score += T.underBonus;
  });
  const bestPerLine = new Map();
  weighed.forEach((x) => {
    const k = `${x.player.id}|${x.stat.key}`;
    if (!bestPerLine.has(k) || bestPerLine.get(k).score < x.score) bestPerLine.set(k, x);
  });
  const picks = [];
  const perPlayer = new Map();
  const perStat = new Map();
  [...bestPerLine.values()]
    .sort((a, b) => b.score - a.score)
    .forEach((x) => {
      if (picks.length >= MAX_PICKS) return;
      if ((perPlayer.get(x.player.id) || 0) >= PER_PLAYER || (perStat.get(x.stat.key) || 0) >= PER_STAT) return;
      perPlayer.set(x.player.id, (perPlayer.get(x.player.id) || 0) + 1);
      perStat.set(x.stat.key, (perStat.get(x.stat.key) || 0) + 1);
      picks.push({ ...x, games: histories.get(x.player.id) });
    });
  return { picks, looked: histories.size, lines: cands.length };
};

// ---------- STREAKS, HOT and COLD (PLAYER STATS, Dec 14) ----------

export const STREAK_MIN = 5; // games in a row on one side of the line
export const STREAK_FALLBACK_MIN = 3; // when no one has STREAK_MIN
export const HOT_MIN = 7; // overs in the last 10
export const COLD_MAX = 3;

// The game's lines where a player is on a run against this game's line, up
// to `limit` (2 a player), in the same shape as a pattern (so the cards,
// charts and evidence are the same): `pattern` is { length, next, cycle }.
//  - streak: the same side (over or under) at least STREAK_MIN games in a
//    row (STREAK_FALLBACK_MIN when no one has that many), longest first;
//    what's due is more of it
//  - hot: at least HOT_MIN overs in his last 10, the most first; OVER due
//  - cold: COLD_MAX or fewer overs in his last 10, the fewest first; UNDER due
// whether a game counts for his runs: he played his real part in it, not a
// few snaps or minutes (a backup QB's mop-up, an injury exit, a reliever's
// inning). A player who just became a starter has too few of these for a run.
const realGame = (lg, position, stats) => {
  const v = (k) => Number(stats?.[k]) || 0;
  const pos = String(position || '').toUpperCase();
  if (lg === 'nfl') {
    if (pos === 'QB') return v('passingAttempts') >= 10;
    if (pos === 'RB') return v('rushingAttempts') + v('receptions') >= 3;
    return v('receptions') + v('rushingAttempts') >= 1 || v('receivingYards') !== 0;
  }
  if (lg === 'nba') return v('minutes') >= 12;
  if (lg === 'nhl') return pos === 'G' ? v('saves') + v('goalsAgainst') >= 10 : true;
  if (lg === 'mlb') return /^(SP|RP|P)$/.test(pos) ? Number(stats?.innings) >= 3 : v('atBats') >= 2;
  return true;
};

// one line's run of the given kind against his games (newest first), or null
const runOf = (lg, kind, c, history, pop) => {
  // only the games he really played (realGame)
  const games = history.filter((g) => realGame(lg, c.player.position, g.stats));
  // most recent first: 'O' when he cleared the line
  const marks = games.slice(0, PATTERN_GAMES).map((g) => (madeLine(c.stat.value(g.stats || {}), c.prop) ? 'O' : 'U'));
  let pattern = null;
  let rank = 0;
  // a "1+" market (anytime TD, a goal, a home run) or a 0.5 line: most
  // players miss it most games, so a run of misses says nothing; only
  // its overs count (no under streaks, never COLD)
  const rare = has(c.prop.atLeast) || c.prop.line <= 0.5;
  if (kind === 'cold' && rare) return null;
  if (kind === 'streak') {
    let len = 0;
    while (len < marks.length && marks[len] === marks[0]) len += 1;
    if (!marks.length || len < STREAK_FALLBACK_MIN || (rare && marks[0] === 'U')) return null;
    pattern = { length: len, next: marks[0], cycle: marks[0] };
    rank = len;
  } else {
    if (marks.length < LAST10) return null;
    const overs = marks.slice(0, LAST10).filter((m) => m === 'O').length;
    if (kind === 'hot' ? overs < HOT_MIN : overs > COLD_MAX) return null;
    pattern = { length: LAST10, next: kind === 'hot' ? 'O' : 'U', cycle: '', overs };
    rank = kind === 'hot' ? overs : LAST10 - overs;
  }
  const side = pattern.next === 'O' ? 'over' : 'under';
  return {
    ...c,
    run: kind, // ('kind' is taken: MODEL > PATTERNS marks its entries player / team)
    side,
    price: side === 'over' ? c.prop.over : c.prop.under,
    pattern,
    rank,
    seq: [...marks].reverse().join(''),
    games,
    popularity: pop.get(c.player.id) || 0,
  };
};

// the runs to show, best first, up to `limit`, 2 a player (also used to
// merge every game's runs for SETTINGS > ALL GAMES)
export const keepRuns = (kind, found, limit = MAX_PICKS, { fill = false } = {}) => {
  const sorted = [...found].sort((a, b) => b.rank - a.rank || b.popularity - a.popularity);
  // streaks: 5+ in a row; only when no one has 5, the 3- and 4-game ones
  // (fill: the longest whatever their length, up to the limit; ALL GAMES)
  const shown =
    !fill && kind === 'streak' && sorted.some((f) => f.rank >= STREAK_MIN)
      ? sorted.filter((f) => f.rank >= STREAK_MIN)
      : sorted;
  const perPlayer = new Map();
  return shown
    .filter((f) => {
      perPlayer.set(f.player.id, (perPlayer.get(f.player.id) || 0) + 1);
      return perPlayer.get(f.player.id) <= PER_PLAYER;
    })
    .slice(0, limit);
};

export const RUN_KINDS = ['streak', 'hot', 'cold'];

// every kind at once from one look at the players' games:
// { streak, hot, cold, looked, lines } (SETTINGS > ALL GAMES)
export const findAllRuns = async ({
  lg,
  game,
  players,
  lineFor,
  tdPrice = null,
  onProgress = null,
  maxPlayers = 24,
  limit = MAX_PICKS,
}) => {
  const cands = candidatesOf({ lg, players, lineFor, tdPrice, needPrice: false });
  const none = { streak: [], hot: [], cold: [], looked: 0, lines: 0 };
  if (!cands.length) return none;
  const pop = popularityOf(cands);
  const histories = await historiesOf({ lg, game, pop, onProgress, maxPlayers });
  const out = { looked: histories.size, lines: cands.length };
  RUN_KINDS.forEach((kind) => {
    const found = cands
      .filter((c) => histories.has(c.player.id))
      .map((c) => runOf(lg, kind, c, histories.get(c.player.id), pop))
      .filter(Boolean);
    out[kind] = keepRuns(kind, found, limit, { fill: true });
  });
  return out;
};

export const findRuns = async ({
  lg,
  game,
  players,
  lineFor,
  tdPrice = null,
  kind,
  onProgress = null,
  limit = MAX_PICKS,
}) => {
  const cands = candidatesOf({ lg, players, lineFor, tdPrice, needPrice: false });
  if (!cands.length) return { found: [], looked: 0, lines: 0 };
  const pop = popularityOf(cands);
  const histories = await historiesOf({ lg, game, pop, onProgress, maxPlayers: 24 });
  const found = cands
    .filter((c) => histories.has(c.player.id))
    .map((c) => runOf(lg, kind, c, histories.get(c.player.id), pop))
    .filter(Boolean);
  return { found: keepRuns(kind, found, limit), looked: histories.size, lines: cands.length };
};

// a run in plain words (in place of patternWords)
export const runWords = (found) => {
  const { pattern, prop, stat, run: kind } = found;
  const lineText = has(prop.atLeast) ? `${prop.atLeast}+` : fmt(prop.line);
  const unit = stat.key === 'td' ? 'touchdowns' : stat.label.toLowerCase();
  const head =
    kind === 'streak'
      ? `${sideWord(pattern.next).toUpperCase()} ${lineText} ${unit} in each of his last ${pattern.length} games.`
      : `Over ${lineText} ${unit} in ${pattern.overs} of his last 10 games.`;
  return [head]; // (no 'If it keeps going' line: only PATTERNS has one)
};
