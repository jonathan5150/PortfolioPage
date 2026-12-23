// Pick engine for the Betting tab. Pure functions: given lines, ESPN FPI,
// each team's graded season results, weather, defensive rankings and player
// game logs + prop lines, it returns a pick and short reasons for each market.
import { fmtLine, fmtOdds, impliedProbability } from './betting';
import { playerMarketsFor, BOOK } from './sportsbookOdds';
import { teamModelChance, finishChance, valueSide, h2hSentence, situationBits } from './teamModels';

const round1 = (n) => Math.round(n * 10) / 10;
const fmt1 = (n) => (n === null || n === undefined ? '—' : round1(n).toFixed(1).replace(/\.0$/, ''));

// Win probability (%) -> expected margin in points (logistic fit to NFL lines).
export const marginFromProbability = (p) => {
  const clamped = Math.min(Math.max(p, 1), 99) / 100;
  return 6.5 * Math.log(clamped / (1 - clamped));
};

const sides = ({ game, odds, predictor, awayTrends, homeTrends }) =>
  ['away', 'home'].map((side) => {
    const other = side === 'away' ? 'home' : 'away';
    return {
      side,
      isHome: side === 'home',
      team: game[side]?.team,
      abbr: game[side]?.team?.abbreviation || side.toUpperCase(),
      oppAbbr: game[other]?.team?.abbreviation || other.toUpperCase(),
      teamId: game[side]?.teamId,
      nickname: (game[side]?.team?.name || game[side]?.team?.abbreviation || side).toUpperCase(),
      name: game[side]?.team?.name || game[side]?.team?.abbreviation || side,
      oppId: game[other]?.teamId,
      trends: side === 'away' ? awayTrends : homeTrends,
      oppTrends: side === 'away' ? homeTrends : awayTrends,
      prob: predictor ? predictor[side] : null,
      ml: odds?.[side]?.moneyLine ?? null,
      line: odds?.[side]?.spreadLine ?? null,
      spreadOdds: odds?.[side]?.spreadOdds ?? null,
    };
  });

// Points each team should score, from its offense and the opponent's defense.
const projectScores = (awayTrends, homeTrends) => {
  if (!(awayTrends?.games >= 2 && homeTrends?.games >= 2)) return null;
  if ([awayTrends.ppg, awayTrends.papg, homeTrends.ppg, homeTrends.papg].some((v) => v === null)) return null;
  const away = (awayTrends.ppg + homeTrends.papg) / 2;
  const home = (homeTrends.ppg + awayTrends.papg) / 2;
  return { away, home, total: away + home, homeMargin: home - away };
};

const pts = (n) => Math.round(Math.abs(n) * 2) / 2; // nearest half point
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

// "3" -> "a field goal", "7" -> "a touchdown", otherwise "6.5 points"
const spreadWords = (line) => {
  const n = Math.abs(line);
  if (n === 3) return 'a field goal';
  if (n === 7) return 'a touchdown';
  if (n === 14) return 'two touchdowns';
  if (n >= 10) return `${n} points (double digits)`;
  return `${n} points`;
};

// ---------- betting rules ----------
// Backtested on every regular-season game from 2019 at closing prices (see
// scripts/backtest). Betting every market of every game lost money in all
// three markets, so the engine only BETS the spots that paid over that
// history (every other pick is a lean, see below). Retuned in December 2026
// on 2019-2026 (nflverse closing lines, ESPN FPI), because road underdogs in
// Sunday and Monday night games had lost three seasons running:
//   moneyline - "value": a 25/75 blend of ESPN FPI and the market's own odds
//               beats the price's implied chance by 2+ points (no dogs past
//               +200; 1 point before, which bet more and won less)
//   spread    - home underdogs of 6.5+ that FPI has within a point of covering
//               (58.8%); primetime underdogs on a Thursday, at home or getting
//               7+ (55.1%; road primetime dogs on Sunday / Monday night lost
//               from 2024 on); and, when ESPN's FPI is 3+ points off the line,
//               the side FPI doesn't like: the market usually knows better
//               (57.9%)
//   total     - fade the obvious: when season scoring averages sit 7+ points
//               off the total (week 4 on; 5+ before), or both teams' games keep
//               going over (or under), bet the other way (59.6%).
// All together: +2.8% a bet over 2024-26 before, +10.4% after (7 of 8 seasons
// up), but the changes were chosen with those seasons in view, so expect less.

const VALUE_BLEND = 0.25;
const VALUE_EDGE = 2;
const VALUE_MAX_DOG = 200;
const HOME_DOG_LINE = 6.5;
const HOME_DOG_FPI = 1;
const PRIME_DOG_BIG = 7; // a road primetime underdog needs this many points (Thursdays and home dogs any)
const FPI_FADE = 3; // points between FPI's margin and the line before fading FPI
const TOTAL_FADE_POINTS = 7;
const TOTAL_FADE_WEEK = 4;
const TOTAL_FORM = 0.2;

const realPrice = (n) => n !== null && n !== undefined && Math.abs(n) >= 100;

// The market's win chance for the home team with the bookmaker's margin removed.
export const marketHomeProbability = (odds) => {
  const h = odds?.home?.moneyLine;
  const a = odds?.away?.moneyLine;
  if (!realPrice(h) || !realPrice(a)) return null;
  const ph = impliedProbability(h);
  const pa = impliedProbability(a);
  return (ph / (ph + pa)) * 100;
};

// The moneyline side worth betting, or null.
export const moneylineValue = ({ odds, predictor }) => {
  const market = marketHomeProbability(odds);
  if (market === null || !predictor || predictor.home === null || predictor.home === undefined) return null;
  const pHome = VALUE_BLEND * predictor.home + (1 - VALUE_BLEND) * market;
  const best = ['home', 'away']
    .map((side) => {
      const ml = odds[side].moneyLine;
      const chance = side === 'home' ? pHome : 100 - pHome;
      const implied = impliedProbability(ml);
      return { side, ml, chance, implied, edge: chance - implied };
    })
    .sort((x, y) => y.edge - x.edge)[0];
  return best.edge >= VALUE_EDGE && best.ml <= VALUE_MAX_DOG ? best : null;
};

// Night games, Monday and Thursday games (US Eastern time).
export const isPrimetime = (game) => {
  if (!game?.date) return false;
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: 'numeric',
    hourCycle: 'h23',
  }).formatToParts(new Date(game.date));
  const hour = Number(parts.find((p) => p.type === 'hour')?.value);
  const day = parts.find((p) => p.type === 'weekday')?.value;
  return hour >= 19 || day === 'Mon' || day === 'Thu';
};

// A Thursday game (US Eastern time).
export const isThursday = (game) =>
  Boolean(game?.date) &&
  new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short' }).format(new Date(game.date)) ===
    'Thu';

const clampP = (p) => Math.min(Math.max(p, 1), 99);

// The spread side worth betting, or null.
export const spreadBet = ({ game, odds, predictor }) => {
  const s = odds?.homeSpread;
  if (s === null || s === undefined) return null;
  const fpiHomeMargin =
    predictor?.home !== null && predictor?.home !== undefined ? marginFromProbability(clampP(predictor.home)) : null;
  if (s >= HOME_DOG_LINE && fpiHomeMargin !== null && fpiHomeMargin + s >= HOME_DOG_FPI) {
    return { side: 'home', reason: 'homeDog', fpiHomeMargin };
  }
  if (s !== 0 && isPrimetime(game) && (s > 0 || isThursday(game) || Math.abs(s) >= PRIME_DOG_BIG)) {
    return { side: s > 0 ? 'home' : 'away', reason: 'primetime', fpiHomeMargin };
  }
  if (fpiHomeMargin !== null) {
    const homeCover = fpiHomeMargin + s; // FPI's margin for the home team against the line
    if (homeCover >= FPI_FADE) return { side: 'away', reason: 'fpiFade', fpiHomeMargin };
    if (homeCover <= -FPI_FADE) return { side: 'home', reason: 'fpiFade', fpiHomeMargin };
  }
  return null;
};

// Both teams' over / under record so far, combined.
const ouForm = (awayTrends, homeTrends) => {
  const O = (awayTrends?.ou?.O || 0) + (homeTrends?.ou?.O || 0);
  const U = (awayTrends?.ou?.U || 0) + (homeTrends?.ou?.U || 0);
  return { O, U, rate: O + U >= 6 ? O / (O + U) : null };
};

// The total side worth betting, or null.
export const totalBet = ({ game, odds, awayTrends, homeTrends }) => {
  const line = odds?.total?.line;
  if (line === null || line === undefined) return null;
  const proj = projectScores(awayTrends, homeTrends);
  const enoughGames = awayTrends?.games >= 3 && homeTrends?.games >= 3;
  const lateEnough = game?.seasonType === 3 || (game?.week || 0) >= TOTAL_FADE_WEEK;
  let byProjection = null;
  if (proj && enoughGames && lateEnough && Math.abs(proj.total - line) >= TOTAL_FADE_POINTS) {
    byProjection = proj.total > line ? 'under' : 'over';
  }
  const form = ouForm(awayTrends, homeTrends);
  let byForm = null;
  if (form.rate !== null && Math.abs(form.rate - 0.5) >= TOTAL_FORM) byForm = form.rate > 0.5 ? 'under' : 'over';
  if (byProjection && byForm && byProjection !== byForm) return null;
  const side = byProjection || byForm;
  if (!side) return null;
  return { side, byProjection, byForm, proj, form };
};

// Every market of every game gets a pick. Where one of the rules above fires
// it's a BET (\`bet: true\`): those are the picks the money results count. The
// rest are LEANS when no rule applies: to win, the backtested model's value
// side (teamModels.js; often an underdog, tagged UPSET) or else the blended
// favourite; the road team on the spread; the under. They count in the
// prediction record but none of them beat the bookmaker's margin, so they
// aren't bets.

// ---------- matching the moneyline to the spread ----------
// Replaying every game from 2019 to 2026 (scripts/backtest) found two spots
// where the moneyline pick should follow something else:
//   - a line of 3 or less: the game is close to a coin flip, so whoever covers
//     usually wins too. The moneyline goes with the spread pick (-1.0% a pick
//     from 2019-25 against -3.9% for the model's own winner, 673 games).
//   - primetime with the underdog at +150 or shorter: upsets come more often
//     than the price says (-2.8% a pick against -4.2% for the favourite).
// Division games put the spread lean on the underdog (53.1% covers). Together
// these about doubled the model's profit over 2019-25 and added to 2026's.
export const CLOSE_LINE = 3;
export const PRIME_DOG_MAX = 150;

const NFL_DIVISIONS = [
  ['BUF', 'MIA', 'NE', 'NYJ'],
  ['BAL', 'CIN', 'CLE', 'PIT'],
  ['HOU', 'IND', 'JAX', 'TEN'],
  ['DEN', 'KC', 'LV', 'OAK', 'LAC'],
  ['DAL', 'NYG', 'PHI', 'WSH'],
  ['CHI', 'DET', 'GB', 'MIN'],
  ['ATL', 'CAR', 'NO', 'TB'],
  ['ARI', 'LAR', 'SF', 'SEA'],
];
export const isDivisionGame = (game) => {
  const a = game?.away?.team?.abbreviation;
  const h = game?.home?.team?.abbreviation;
  return Boolean(a && h) && NFL_DIVISIONS.some((d) => d.includes(a) && d.includes(h));
};

// The winner pick put on `side`, with why.
const winnerOn = (ctx, side, why, basis = null, firm = false) => {
  const [away, home] = sides(ctx);
  const pick = side === 'home' ? home : away;
  const other = side === 'home' ? away : home;
  const dog = pick.ml > other.ml;
  return {
    headline: `${pick.nickname} TO WIN`,
    side,
    bet: false,
    upset: dog,
    basis,
    firm,
    summary: why(pick, dog),
    strong: false,
    key: 'winner',
    title: 'WINNER',
    pick: pick.team?.displayName || pick.abbr,
    pickAbbr: pick.abbr,
    odds: `ML ${fmtOdds(pick.ml)}`,
    confidence: Math.round(100 - impliedProbability(other.ml)),
    reasons: [],
  };
};

// The winner pick after the two rules above, given the spread pick.
export const matchWinner = (ctx, winner, spread) => {
  if (!winner) return winner;
  const [away, home] = sides(ctx);
  let out = winner;
  const line = ctx.odds?.homeSpread;
  if (spread?.side && line !== null && line !== undefined && Math.abs(line) <= CLOSE_LINE && out.side !== spread.side) {
    out = winnerOn(
      ctx,
      spread.side,
      (pick, dog) =>
        `${dog ? 'Upset lean' : 'Lean'} ${pick.name}: with the line at ${fmtLine(Math.abs(line))} this is close to a coin flip, so the team we like to cover is the one to win too (${fmtOdds(pick.ml)}). From 2019 to 2025 that beat the model's own winner in close games.`,
      `A line of ${CLOSE_LINE} or less: the team we like to cover`,
      true,
    );
  }
  if (isPrimetime(ctx.game) && away.ml !== null && home.ml !== null) {
    const dog = home.ml > away.ml ? home : away;
    if (dog.ml <= PRIME_DOG_MAX && out.side !== dog.side) {
      out = winnerOn(
        ctx,
        dog.side,
        (pick) =>
          `Upset lean ${pick.name} (${fmtOdds(pick.ml)}): primetime underdogs at +150 or shorter win more often than their price says, from 2019 to 2025. A lean, not a bet.`,
        'Primetime underdog at +150 or shorter: wins more than its price says',
        true,
      );
    }
  }
  return out;
};

// ---------- winner ----------

export const pickWinner = (ctx) => {
  const [away, home] = sides(ctx);
  if (away.ml === null || home.ml === null) return null;
  const value = moneylineValue(ctx);
  const market = marketHomeProbability(ctx.odds);

  // the backtested model (market + head-to-head, rest, byes, form, division):
  // its chance for the home team, when the model and both teams' games are loaded
  const tm = ctx.teamModel;
  const mc = tm
    ? teamModelChance(tm, {
        game: ctx.game,
        odds: ctx.odds,
        awayGames: ctx.awayTrends?.last5,
        homeGames: ctx.homeTrends?.last5,
      })
    : null;
  if (mc) mc.x.prime = isPrimetime(ctx.game) ? 1 : 0;
  const modelHome = mc ? finishChance(tm, mc) : null;

  if (!value) {
    // the model's value side: the team whose chance beats its price (an
    // underdog most of the time it fires)
    const v = modelHome !== null ? valueSide(tm, modelHome, ctx.odds) : null;
    if (v) {
      const lean = v.side === 'home' ? home : away;
      const dog = lean.ml > (lean === home ? away.ml : home.ml);
      const needs = Math.round(impliedProbability(lean.ml));
      const extra = [h2hSentence(mc.h2h, ctx.game, lean.side)].filter(Boolean);
      const bits = situationBits(mc, lean.side);
      const sentences = [
        `${dog ? 'Upset lean' : 'Value lean'}: the model has the ${lean.name} at ${Math.round(v.p * 100)}% to win; at ${fmtOdds(lean.ml)} the price only needs ${needs}%.`,
        ...(bits.length ? [`Working for them: ${bits.join('; ')}.`] : []),
        ...extra,
        `Not strong enough to bet: the model's value picks lost about 1% per pick from 2015 to 2026, against 3.6% for always taking the favourite.`,
      ];
      return {
        headline: `${lean.nickname} TO WIN`,
        side: lean.side,
        bet: false,
        firm: true,
        upset: dog,
        basis: `Team model has them ${Math.round(v.p * 100)}%; the price needs ${needs}%`,
        summary: sentences.join(' '),
        strong: false,
        key: 'winner',
        title: 'WINNER',
        pick: lean.team?.displayName || lean.abbr,
        pickAbbr: lean.abbr,
        odds: `ML ${fmtOdds(lean.ml)}`,
        confidence: Math.round(v.p * 100),
        reasons: sentences,
      };
    }

    // lean: the favourite by a 25/75 FPI / market blend
    const pHome =
      market === null
        ? home.ml <= away.ml
          ? 60
          : 40
        : home.prob !== null
          ? VALUE_BLEND * home.prob + (1 - VALUE_BLEND) * market
          : market;
    const lean = pHome >= 50 ? home : away;
    const chance = Math.round(lean === home ? pHome : 100 - pHome);
    const h2hText = mc ? h2hSentence(mc.h2h, ctx.game, lean.side) : null;
    return {
      headline: `${lean.nickname} TO WIN`,
      side: lean.side,
      bet: false,
      basis: `The favourite: about ${chance}% to win`,
      summary: `Lean ${lean.name}: we have them about ${chance}% to win, but at ${fmtOdds(lean.ml)} the price already says so. No value, so not a bet.${h2hText ? ` ${h2hText}` : ''}`,
      strong: false,
      key: 'winner',
      title: 'WINNER',
      pick: lean.team?.displayName || lean.abbr,
      pickAbbr: lean.abbr,
      odds: `ML ${fmtOdds(lean.ml)}`,
      confidence: chance,
      reasons: [],
    };
  }

  const pick = value.side === 'home' ? home : away;
  const chance = Math.round(value.chance);
  const implied = Math.round(value.implied);
  const sentences = [
    `We give the ${pick.name} a ${chance}% chance to win; at ${fmtOdds(value.ml)} the price only needs ${implied}%.`,
  ];
  if (pick.prob !== null && market !== null) {
    const mk = Math.round(pick === home ? market : 100 - market);
    sentences.push(`ESPN's FPI has them at ${Math.round(pick.prob)}%, the betting market at ${mk}%.`);
  }

  return {
    headline: `${pick.nickname} TO WIN`,
    side: pick.side,
    bet: true,
    basis: `Our ${chance}% beats the price's ${implied}% by 2+ points`,
    summary: sentences.join(' '),
    strong: value.edge >= 5,
    key: 'winner',
    title: 'WINNER',
    pick: pick.team?.displayName || pick.abbr,
    pickAbbr: pick.abbr,
    odds: `ML ${fmtOdds(value.ml)}`,
    confidence: value.chance,
    reasons: sentences,
  };
};

// ---------- spread ----------

export const pickSpread = (ctx) => {
  const homeSpread = ctx.odds?.homeSpread;
  if (homeSpread === null || homeSpread === undefined) return null;
  const [away, home] = sides(ctx);
  const bet = spreadBet(ctx);

  if (!bet && isDivisionGame(ctx.game) && homeSpread !== 0) {
    // lean: the division underdog (they know each other; the dog covered 53.1%)
    const dog = homeSpread > 0 ? home : away;
    return {
      headline: `${dog.nickname} TO COVER ${fmtLine(dog.line)}`,
      side: dog.side,
      bet: false,
      basis: 'Division underdog: covered 53.1% from 2019 to 2025',
      summary: `Lean ${dog.name} ${fmtLine(dog.line)}: division rivals know each other, and the underdog covered 53.1% of division games from 2019 to 2025. Not strong enough to bet.`,
      strong: false,
      key: 'spread',
      title: 'SPREAD',
      pick: `${dog.abbr} ${fmtLine(dog.line)}`,
      pickAbbr: dog.abbr,
      odds: realPrice(dog.spreadOdds) ? fmtOdds(dog.spreadOdds) : null,
      confidence: 53,
      reasons: [],
    };
  }

  if (!bet) {
    // lean: the road team
    return {
      headline: `${away.nickname} TO COVER ${fmtLine(away.line)}`,
      side: 'away',
      bet: false,
      basis: 'Road team: covered 52% since 2019',
      summary: `Lean ${away.name} ${fmtLine(away.line)}: road teams have covered 52% of the time since 2019 when nothing else stands out. Not strong enough to bet.`,
      strong: false,
      key: 'spread',
      title: 'SPREAD',
      pick: `${away.abbr} ${fmtLine(away.line)}`,
      pickAbbr: away.abbr,
      odds: realPrice(away.spreadOdds) ? fmtOdds(away.spreadOdds) : null,
      confidence: 52,
      reasons: [],
    };
  }

  const pick = bet.side === 'home' ? home : away;
  const fpiMargin = bet.fpiHomeMargin === null ? null : pick === home ? bet.fpiHomeMargin : -bet.fpiHomeMargin;
  const sentences = [];
  if (bet.reason === 'homeDog') {
    sentences.push(
      `Big home underdogs that ESPN's model has close have covered 56% of the time since 2019.`,
      fpiMargin >= 0
        ? `FPI even has the ${pick.name} winning, and they're getting ${spreadWords(pick.line)}.`
        : `FPI only has the ${pick.name} losing by about ${pts(-fpiMargin)}, inside ${spreadWords(pick.line)}.`,
    );
  } else if (bet.reason === 'fpiFade') {
    const other = pick === home ? away : home;
    const gap = pts((pick === home ? -1 : 1) * (bet.fpiHomeMargin + ctx.odds.homeSpread));
    sentences.push(
      `ESPN's FPI likes the ${other.name} by ${gap} more than the line does. When FPI and the line disagree that much, the line has usually been right: the other side covered 58% of the time since 2019.`,
      `Taking ${pick.line > 0 ? spreadWords(pick.line) : `${fmtLine(pick.line)}`} with the ${pick.name}.`,
    );
  } else {
    sentences.push(
      `Primetime underdogs ${pick === home ? 'at home' : pick.line >= PRIME_DOG_BIG ? `getting ${PRIME_DOG_BIG}+` : 'on a Thursday'} have covered 55% of the time since 2019: national TV games pull public money onto the favorite, which pads the line.`,
      `Taking ${spreadWords(pick.line)} with the ${pick.name}.`,
    );
  }

  return {
    headline: `${pick.nickname} TO COVER ${fmtLine(pick.line)}`,
    side: pick.side,
    bet: true,
    basis:
      bet.reason === 'homeDog'
        ? 'Home underdog of 6.5+ that FPI has close: 58.8% covers'
        : bet.reason === 'fpiFade'
          ? "FPI 3+ points off the line: its other side covered 57.9%"
          : 'Primetime underdog: covered 55.1% since 2019',
    summary: sentences.join(' '),
    strong: bet.reason === 'homeDog',
    key: 'spread',
    title: 'SPREAD',
    pick: `${pick.abbr} ${fmtLine(pick.line)}`,
    pickAbbr: pick.abbr,
    odds: realPrice(pick.spreadOdds) ? fmtOdds(pick.spreadOdds) : null,
    confidence: bet.reason === 'homeDog' ? 59 : bet.reason === 'fpiFade' ? 58 : 55,
    reasons: sentences,
  };
};

// ---------- over / under ----------

export const weatherEffect = (game) => {
  if (game.indoor) return { adj: 0.5, text: 'Played indoors, so weather is not a factor.' };
  const w = game.weather;
  if (!w) return { adj: 0, text: null };
  const temp = w.temperature;
  const where = `${w.text || 'Forecast'}${temp !== null && temp !== undefined ? `, ${temp}°F` : ''}`;
  if (/snow|sleet|ice|storm|thunder/i.test(w.text || ''))
    return { adj: -3, text: `${where}: bad weather usually keeps scoring down.` };
  if (/rain|shower/i.test(w.text || '')) return { adj: -2, text: `${where}: a wet ball tends to slow offenses.` };
  if (temp !== null && temp !== undefined && temp <= 32)
    return { adj: -2, text: `${where}: freezing temperatures tend to lower scoring.` };
  if (temp !== null && temp !== undefined && temp <= 40)
    return { adj: -1, text: `${where}: cold weather can slow scoring a little.` };
  return { adj: 0, text: `${where}: no weather concerns.` };
};

// The over/under lean for games no betting rule covers: a score where over is
// positive. It fades the season-scoring projection (gaps from the line tend to
// close), fades the size of the total (big totals go under, small ones over)
// and nudges dome games over. Weights picked on 2019-2025 (53.8% right on
// every game, vs 51.9% for "always under"); 2026 held out: 56.7%.
const LEAN_GAP_WEIGHT = -0.15;
const LEAN_LINE_WEIGHT = -0.15;
const LEAN_LINE_PIVOT = 44;
const LEAN_DOME = 1;
export const totalLean = ({ game, odds, awayTrends, homeTrends }) => {
  const line = odds?.total?.line;
  if (line === null || line === undefined) return null;
  const proj = awayTrends?.games >= 3 && homeTrends?.games >= 3 ? projectScores(awayTrends, homeTrends) : null;
  const gap = proj ? proj.total - line : 0;
  const score = LEAN_GAP_WEIGHT * gap + LEAN_LINE_WEIGHT * (line - LEAN_LINE_PIVOT) + (game?.indoor ? LEAN_DOME : 0);
  return { side: score > 0 ? 'over' : 'under', score, proj };
};

// the lean's basis: whichever part of its score pushed hardest toward its side
const totalLeanBasis = (lean, line, game) => {
  const over = lean.side === 'over';
  const parts = [
    {
      v: lean.proj ? LEAN_GAP_WEIGHT * (lean.proj.total - line) : 0,
      text: lean.proj ? `Scoring averages say ${Math.round(lean.proj.total)} vs ${line}: gaps like that close the other way` : '',
    },
    {
      v: LEAN_LINE_WEIGHT * (line - LEAN_LINE_PIVOT),
      text: over ? `A low total (${line}): low totals go over more often` : `A big total (${line}): big totals go under more often`,
    },
    { v: game?.indoor ? LEAN_DOME : 0, text: 'A dome game: helps scoring' },
  ].filter((x) => x.text && (over ? x.v > 0 : x.v < 0));
  parts.sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  return parts[0]?.text || `The ${lean.side}: our total lean`;
};

export const pickTotal = (ctx) => {
  const { odds } = ctx;
  const line = odds?.total?.line;
  if (line === null || line === undefined) return null;
  const bet = totalBet(ctx);

  if (!bet) {
    const lean = totalLean(ctx);
    const leanOver = lean.side === 'over';
    const why = [];
    if (lean.proj) {
      const diff = Math.round(lean.proj.total - line);
      if (Math.abs(diff) >= 2)
        why.push(
          `scoring averages say about ${Math.round(lean.proj.total)}, and gaps like that tend to close the other way`,
        );
    }
    if (line >= 47) why.push(`${line} is a big number, and big totals go under more often`);
    else if (line <= 41) why.push(`${line} is a low number, and low totals go over more often`);
    if (ctx.game?.indoor) why.push('a dome game, which helps scoring');
    return {
      headline: `${leanOver ? 'OVER' : 'UNDER'} ${line}`,
      side: lean.side,
      bet: false,
      basis: totalLeanBasis(lean, line, ctx.game),
      summary: `Lean ${lean.side}${why.length ? `: ${why.join('; ')}` : ''}. Not strong enough to bet.`,
      strong: false,
      key: 'total',
      title: 'OVER/UNDER',
      pick: `${leanOver ? 'OVER' : 'UNDER'} ${line}`,
      odds: (() => {
        const price = leanOver ? odds.total.overOdds : odds.total.underOdds;
        return realPrice(price) ? fmtOdds(price) : null;
      })(),
      confidence: 54,
      reasons: [],
    };
  }

  const over = bet.side === 'over';
  const sentences = [];
  if (bet.byProjection) {
    sentences.push(
      `Season scoring averages say about ${Math.round(bet.proj.total)} points against a total of ${line}. Gaps that big usually close, so we take the ${bet.side}.`,
    );
  }
  if (bet.byForm) {
    const streakSide = over ? 'under' : 'over';
    const hits = over ? bet.form.U : bet.form.O;
    sentences.push(
      `These teams' games have gone ${streakSide} ${hits} of ${bet.form.O + bet.form.U} times. The market overreacts to runs like that, so we fade it.`,
    );
  }

  return {
    headline: `${over ? 'OVER' : 'UNDER'} ${line}`,
    side: bet.side,
    bet: true,
    basis: bet.byProjection
      ? `Scoring averages say ${Math.round(bet.proj.total)} vs ${line}: gaps that big close (59.6%)`
      : `Their games went ${over ? 'under' : 'over'} ${over ? bet.form.U : bet.form.O} of ${bet.form.O + bet.form.U}: fade it (59.6%)`,
    summary: sentences.join(' '),
    strong: Boolean(bet.byProjection && bet.byForm),
    key: 'total',
    title: 'OVER/UNDER',
    pick: `${over ? 'OVER' : 'UNDER'} ${line}`,
    odds: fmtOdds(over ? odds.total.overOdds : odds.total.underOdds),
    confidence: 60,
    reasons: sentences,
  };
};

// ---------- players ----------

const ordinalRank = (r) => {
  const suffix = ['th', 'st', 'nd', 'rd'];
  const v = r % 100;
  return `${r}${suffix[(v - 20) % 10] || suffix[v] || suffix[0]}`;
};

// This season's totals for the player card (last season if they haven't played yet).
const STAT_SETS = {
  QB: [
    ['CMP%', (t) => (t.passingAttempts ? `${((t.completions / t.passingAttempts) * 100).toFixed(1)}` : '—')],
    ['PASS YDS', (t) => t.passingYards],
    ['PASS TD', (t) => t.passingTouchdowns],
    ['INT', (t) => t.interceptions],
    ['RUSH YDS', (t) => t.rushingYards],
    ['RUSH TD', (t) => t.rushingTouchdowns],
  ],
  RB: [
    ['CAR', (t) => t.rushingAttempts],
    ['RUSH YDS', (t) => t.rushingYards],
    ['YPC', (t) => (t.rushingAttempts ? (t.rushingYards / t.rushingAttempts).toFixed(1) : '—')],
    ['RUSH TD', (t) => t.rushingTouchdowns],
    ['REC', (t) => t.receptions],
    ['REC YDS', (t) => t.receivingYards],
  ],
  WR: [
    ['TGT', (t) => t.receivingTargets],
    ['REC', (t) => t.receptions],
    ['REC YDS', (t) => t.receivingYards],
    ['Y/R', (t) => (t.receptions ? (t.receivingYards / t.receptions).toFixed(1) : '—')],
    ['REC TD', (t) => t.receivingTouchdowns],
  ],
};
STAT_SETS.TE = STAT_SETS.WR;
STAT_SETS.FB = STAT_SETS.RB;

const STAT_NAMES = [
  'completions',
  'passingAttempts',
  'passingYards',
  'passingTouchdowns',
  'interceptions',
  'rushingAttempts',
  'rushingYards',
  'rushingTouchdowns',
  'receivingTargets',
  'receptions',
  'receivingYards',
  'receivingTouchdowns',
];

export const seasonStatLine = (games, position, season) => {
  let sample = games.filter((g) => g.season === season);
  let label = String(season);
  if (!sample.length) {
    sample = games.filter((g) => g.season === season - 1);
    label = String(season - 1);
  }
  if (!sample.length) return null;
  const totals = Object.fromEntries(STAT_NAMES.map((n) => [n, sample.reduce((t, g) => t + (g.stats?.[n] || 0), 0)]));
  const set = STAT_SETS[position] || STAT_SETS.WR;
  return {
    season: label,
    items: [{ label: 'GP', value: sample.length }, ...set.map(([l, fn]) => ({ label: l, value: fn(totals) ?? 0 }))],
  };
};

// This season's games (the last 10 at most), oldest first, with whether they
// scored. QBs count rushing touchdowns only, like the anytime TD bet.
export const TD_HISTORY_GAMES = 10;
// count: how many of his latest games (the cards' charts: 10; PLAYER STATS >
// TDs' row bars: the whole season)
export const touchdownHistory = (games, position, season, count = TD_HISTORY_GAMES) =>
  games
    .filter((g) => g.season === season)
    .slice(0, count)
    .map((g) => {
      const tds = (g.stats?.rushingTouchdowns || 0) + (position === 'QB' ? 0 : g.stats?.receivingTouchdowns || 0);
      const date = g.date ? new Date(g.date).toLocaleDateString([], { month: 'numeric', day: 'numeric' }) : '';
      const opp = `${g.atVs === '@' ? '@' : 'vs'} ${g.opponentAbbr || ''}`.trim();
      return {
        id: g.eventId,
        tds,
        scored: tds > 0,
        date,
        opp,
        label: `${date} ${opp}: ${tds ? plural(tds, 'TD') : 'no TD'}`.trim(),
      };
    })
    .reverse();

// A team's results before `game` this season, oldest to newest, shaped like a
// player's touchdown history: date and opponent over a W / L / T block.
export const teamResultHistory = (schedule, teamId, game) => {
  const cutoff = game?.date ? new Date(game.date).getTime() : Infinity;
  const rows = (schedule || [])
    .filter((g) => g.status?.state === 'post' && g.id !== game?.id && new Date(g.date).getTime() < cutoff)
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map((g) => {
      const home = g.home?.teamId === teamId;
      const us = home ? g.home : g.away;
      const them = home ? g.away : g.home;
      const ours = Number(us?.score);
      const theirs = Number(them?.score);
      const result = ours > theirs ? 'W' : ours < theirs ? 'L' : 'T';
      const date = g.date ? new Date(g.date).toLocaleDateString([], { month: 'numeric', day: 'numeric' }) : '';
      const opp = `${home ? 'vs' : '@'} ${them?.team?.abbreviation || ''}`.trim();
      return {
        id: g.id,
        week: g.seasonType === 2 ? g.week : null,
        result,
        date,
        opp,
        label: `${date} ${opp}: ${result} ${ours}-${theirs}`.trim(),
      };
    });

  // A regular-season week before this game with no game in it was the bye:
  // it gets its own cell, in its week's place.
  const lastWeek = game?.seasonType === 2 ? (game.week || 1) - 1 : game?.seasonType === 3 ? 18 : 0;
  const played = new Set(rows.map((r) => r.week).filter(Boolean));
  if (!played.size) return rows;
  for (let week = 1; week <= lastWeek; week += 1) {
    if (!played.has(week)) {
      const bye = {
        id: `bye-${week}`,
        week,
        result: 'BYE',
        bye: true,
        date: `WK ${week}`,
        opp: 'BYE',
        label: `Week ${week}: bye`,
      };
      const at = rows.findIndex((r) => r.week && r.week > week);
      if (at < 0) rows.push(bye);
      else rows.splice(at, 0, bye);
    }
  }
  return rows;
};

// NEW TO THE TEAM: within his first NEW_TEAM_GAMES games for `teamAbbr`
// (this game included), having played for another team before. games: his
// game log, newest first (getRecentGames); preseason games don't count.
export const NEW_TEAM_GAMES = 3;
// which of his games with the new team this one is (1, 2 or 3), or 0
export const newTeamGame = (games, teamAbbr) => {
  if (!teamAbbr || !games?.length) return 0;
  const played = games.filter((g) => !g.isPreseason && g.team);
  let withTeam = 0;
  while (withTeam < played.length && played[withTeam].team === teamAbbr) withTeam += 1;
  return withTeam < played.length && withTeam <= NEW_TEAM_GAMES - 1 ? withTeam + 1 : 0;
};
export const newToTeam = (games, teamAbbr) => newTeamGame(games, teamAbbr) > 0;

// A player's pick is just their touchdown chance (and the book's anytime TD price).
export const pickPlayer = ({ player, position, season, oppId, oppAbbr, rankings, bookOdds, teamPoints }) => {
  if (!player) return null;
  const book = playerMarketsFor(bookOdds, player.name);
  const td = touchdownChance({
    games: player.games || [],
    position,
    season,
    oppId,
    oppAbbr,
    rankings,
    teamPoints,
    bookTd: book?.anytimeTd?.yes || null,
  });
  return {
    player,
    position,
    td,
    stats: seasonStatLine(player.games || [], position, season),
    tdHistory: touchdownHistory(player.games || [], position, season),
    tdSeason: touchdownHistory(player.games || [], position, season, Infinity),
  };
};

// ---------- touchdown chance ----------

// Players at or above this chance get the flashing gold border.
export const STRONG_TD_CHANCE = 40;

export const chanceLabel = (probability) =>
  probability >= 45 ? 'LIKELY' : probability >= 30 ? 'GOOD CHANCE' : probability >= 15 ? 'LONG SHOT' : 'UNLIKELY';

// Typical touchdowns per game by position, used to steady small samples.
const TD_PRIOR = { QB: 0.12, RB: 0.38, FB: 0.15, WR: 0.3, TE: 0.22 };
const PRIOR_GAMES = 4;
const LEAGUE_TEAM_POINTS = 22.5;

const tdsIn = (g, position) =>
  (g.stats?.rushingTouchdowns || 0) + (position === 'QB' ? 0 : g.stats?.receivingTouchdowns || 0);

// Chance a player scores a rushing/receiving TD (QBs: rushing only), from
// their TD rate (this season weighted over last), the team's implied points
// from the spread and total, and the opponent's scoring defense. Poisson:
// P(at least one) = 1 - e^(-expected TDs).
export const touchdownChance = ({ games, position, season, oppId, oppAbbr, rankings, teamPoints, bookTd }) => {
  const played = games.filter((g) => g.stats && Object.keys(g.stats).length);
  const thisSeason = played.filter((g) => g.season === season);
  const lastSeason = played.filter((g) => g.season !== season);
  const prior = TD_PRIOR[position] ?? 0.25;

  const tdThis = thisSeason.reduce((t, g) => t + tdsIn(g, position), 0);
  const tdLast = lastSeason.reduce((t, g) => t + tdsIn(g, position), 0);
  // This season counts 3x, last season half; a few "prior" games steady tiny samples.
  const weightedGames = thisSeason.length * 3 + lastSeason.length * 0.5 + PRIOR_GAMES;
  let rate = (tdThis * 3 + tdLast * 0.5 + prior * PRIOR_GAMES) / weightedGames;

  if (teamPoints) rate *= Math.min(Math.max(teamPoints / LEAGUE_TEAM_POINTS, 0.6), 1.5);
  const defRank = rankings?.ranks?.oppPpg?.[oppId] ?? null;
  const teamCount = rankings?.teamCount || 32;
  if (defRank) rate *= 1 + ((defRank - (teamCount + 1) / 2) / (teamCount - 1)) * 0.24;

  const probability = Math.min(Math.max((1 - Math.exp(-rate)) * 100, 2), 85);
  const implied = bookTd?.price !== undefined && bookTd?.price !== null ? impliedProbability(bookTd.price) : null;
  const edge = implied === null ? null : probability - implied;

  let opinion;
  if (edge !== null) opinion = edge >= 6 ? 'BET YES' : edge <= -6 ? 'PASS' : 'FAIR PRICE';
  else
    opinion =
      probability >= 45 ? 'LIKELY' : probability >= 30 ? 'GOOD CHANCE' : probability >= 15 ? 'LONG SHOT' : 'UNLIKELY';

  const recent = thisSeason.slice(0, 5);
  const recentScored = recent.filter((g) => tdsIn(g, position) > 0).length;
  const bits = [];
  if (thisSeason.length) {
    bits.push(
      `${tdThis} ${position === 'QB' ? 'rushing ' : ''}TD${tdThis === 1 ? '' : 's'} in ${thisSeason.length} games this season`,
    );
    if (recent.length >= 3) bits.push(`scored in ${recentScored} of the last ${recent.length}`);
  }
  if (lastSeason.length) bits.push(`${tdLast} in ${lastSeason.length} games last season`);
  if (teamPoints) bits.push(`team projected for ${fmt1(teamPoints)} points`);
  if (defRank) bits.push(`${oppAbbr} ranks ${ordinalRank(defRank)} in points allowed`);
  const verdict = probability >= 45 ? 'Should score' : probability >= 25 ? 'Could score' : 'Unlikely to score';
  let reason = `${verdict}: ${bits.join('; ')}.`;
  if (implied !== null) {
    const compare = edge >= 6 ? 'better than' : edge <= -6 ? 'worse than' : 'close to';
    reason += ` Our ${fmt1(probability)}% is ${compare} the ${fmt1(implied)}% ${BOOK.name}${BOOK.name.endsWith('s') ? "'" : "'s"} ${fmtOdds(bookTd.price)} implies.`;
  }

  // The same evidence as labelled rows, for the player card.
  const factors = [];
  const tdWord = (n) => `${n} ${position === 'QB' ? 'rush ' : ''}TD${n === 1 ? '' : 's'}`;
  if (thisSeason.length) {
    factors.push({
      label: 'This season',
      value: `${tdWord(tdThis)} in ${thisSeason.length} games`,
      tone: null, // plain white, like last season's
    });
  }
  if (lastSeason.length)
    factors.push({ label: 'Last season', value: `${tdWord(tdLast)} in ${lastSeason.length} games`, tone: null });

  return {
    probability,
    opinion,
    reason,
    price: bookTd?.price ?? null,
    link: bookTd?.link || null,
    implied,
    strong: probability >= STRONG_TD_CHANCE,
    edge,
    verdict,
    chance: chanceLabel(probability),
    factors,
    // what went into it, for TDs > PARLAY's reasons (Betting.js)
    context: {
      position,
      tdThis,
      gamesThis: thisSeason.length,
      scoredThis: thisSeason.filter((g) => tdsIn(g, position) > 0).length,
      tdLast,
      gamesLast: lastSeason.length,
      recentScored,
      recentOf: recent.length,
      teamPoints: teamPoints || null,
      leagueTeamPoints: LEAGUE_TEAM_POINTS,
      defRank,
      teamCount,
      oppAbbr: oppAbbr || null,
    },
  };
};

// ---------- everything ----------

// Winner, spread and total for the LINES tab.
// ---------- one team or the other (BETTING MODEL 1.1, Dec 21) ----------
// A winner pick on one team and a spread pick on the other only make sense
// together when both can come in:
//   - the underdog to win with the favourite's spread: never (if the underdog
//     wins, the favourite didn't cover), nor the other team with a pick'em;
//   - the favourite to win with the underdog's points: only if the favourite
//     wins by less than the spread. Kept only when that's a real chance, at
//     least SPLIT_MIDDLE of the favourite's wins by the game's own prices (its
//     no-vig moneyline against its no-vig spread price): a heavy favourite to
//     win and the underdog +10.5 (about 4 in 10 of its wins), not a team to win
//     and the other +3 (about 1 in 7). In hockey and baseball, where the line is
//     always 1.5, it's whether one-goal / one-run wins are common at these
//     prices (hockey's usually are).
// Otherwise the two picks go on one team. In the NFL the winner pick follows the
// spread pick, unless it's a value bet (model 1.5, Dec 23: moving the spread
// lost 6.1u this season and 17.2u over 2019-25; this way the spread went from
// -0.6u to +7.4u and from +24.7u to +47.4u, the winner from +9.2u to +12.2u and
// -7.6u to -13.3u). In the NHL and MLB the weaker pick follows the
// stronger one. A backtested rule is strongest, then a model lean with a
// reason of its own (`firm`: the NFL team model's value side, a primetime
// underdog, the NHL's money move), then a plain lean; with the two even, the
// spread pick follows the winner pick. (NFL lines of 3 or less are matched
// the other way already, by matchWinner, which beat the model's own winner
// there, 2019-25.)
export const SPLIT_MIDDLE = 0.3;
const noVigShare = (mine, theirs) => {
  if (!realPrice(mine) || !realPrice(theirs)) return null;
  const a = impliedProbability(mine);
  const b = impliedProbability(theirs);
  return a / (a + b);
};
// the chance the winner side wins but by less than the spread side's points,
// as a share of the winner side's wins (null when the prices aren't there)
export const splitMiddle = (winnerSide, spreadSide, odds) => {
  const other = spreadSide === 'home' ? 'away' : 'home';
  if (winnerSide !== other) return null;
  const points = odds?.[spreadSide]?.spreadLine ?? (spreadSide === 'home' ? odds?.homeSpread : -odds?.homeSpread);
  if (points === null || points === undefined || !(Number(points) > 0)) return 0;
  const win = noVigShare(odds?.[winnerSide]?.moneyLine, odds?.[spreadSide]?.moneyLine);
  if (win === null || win <= 0) return null;
  const cover = noVigShare(odds?.[winnerSide]?.spreadOdds, odds?.[spreadSide]?.spreadOdds) ?? 0.5;
  return Math.max(0, win - cover) / win;
};
export const splitMakesSense = (winner, spread, odds) => {
  if (!winner?.side || !spread?.side || winner.side === spread.side) return true;
  const middle = splitMiddle(winner.side, spread.side, odds);
  return middle !== null && middle >= SPLIT_MIDDLE;
};
// which pick moves: 'winner' or 'spread'
const weightOf = (p) => (p?.bet ? 2 : p?.firm ? 1 : 0);
export const splitMover = (winner, spread) => (weightOf(spread) > weightOf(winner) ? 'winner' : 'spread');

// the NFL spread pick put on `side` (to go with the winner pick)
const spreadOn = (ctx, side) => {
  const [away, home] = sides(ctx);
  const pick = side === 'home' ? home : away;
  if (pick.line === null || pick.line === undefined) return null;
  return {
    headline: `${pick.nickname} TO COVER ${fmtLine(pick.line)}`,
    side,
    bet: false,
    basis: 'Same team as the winner pick: one team, not a split',
    summary: `Lean ${pick.name} ${fmtLine(pick.line)}: the same team as the winner pick.`,
    strong: false,
    key: 'spread',
    title: 'SPREAD',
    pick: `${pick.abbr} ${fmtLine(pick.line)}`,
    pickAbbr: pick.abbr,
    odds: realPrice(pick.spreadOdds) ? fmtOdds(pick.spreadOdds) : null,
    confidence: 50,
    reasons: [],
  };
};

export const buildLinePicks = ({ game, odds, predictor, awayTrends, homeTrends, teamModel = null }) => {
  const ctx = { game, odds, predictor, awayTrends, homeTrends, teamModel };
  let spread = pickSpread(ctx);
  let winner = matchWinner(ctx, pickWinner(ctx), spread);
  if (winner && spread && !splitMakesSense(winner, spread, odds)) {
    if (winner.bet) spread = spreadOn(ctx, winner.side) || spread;
    else {
      winner = winnerOn(
        ctx,
        spread.side,
        (pick, dog) => `${dog ? 'Upset lean' : 'Lean'} ${pick.name}: the same team as the spread pick (${fmtOdds(pick.ml)}).`,
        'Same team as the spread pick: one team, not a split',
      );
    }
  }
  return { winner, spread, total: pickTotal(ctx) };
};

// The line a pick is graded against: the opening line for picks made at the
// open (atOpen: the NBA picks), otherwise the closing line.
export const pickLine = (pick, odds) => {
  if (!pick) return null;
  if (pick.key === 'spread') {
    const open = odds?.[pick.side]?.openSpreadLine;
    return pick.atOpen && open !== null && open !== undefined ? open : (odds?.[pick.side]?.spreadLine ?? null);
  }
  if (pick.key === 'total') {
    const open = odds?.total?.openLine;
    return pick.atOpen && open !== null && open !== undefined ? open : (odds?.total?.line ?? null);
  }
  return null;
};

// How a line pick did once the game is final: 'W', 'L', 'P' (push) or null
// when there's no score or line to grade it against.
// The side of the game the picked team is on now. ESPN can swap home and
// away after the picks are made (a neutral-site game, Dec 20: OTT @ CHI was
// picked with OTT at home, then listed as the road team), so a pick follows
// its team (pickAbbr) when the sides have swapped. Its line and price stay
// those of the side it was stored on.
export const scoreSide = (pick, game) => {
  const other = pick.side === 'away' ? 'home' : 'away';
  const ab = (s) => game?.[s]?.team?.abbreviation;
  return pick.pickAbbr && ab(pick.side) !== pick.pickAbbr && ab(other) === pick.pickAbbr ? other : pick.side;
};

export const gradeLinePick = (pick, game, odds) => {
  if (!pick || !pick.side || game?.status?.state !== 'post') return null;
  const score = { away: Number(game.away?.score), home: Number(game.home?.score) };
  if (!Number.isFinite(score.away) || !Number.isFinite(score.home)) return null;
  const result = (n) => (n > 0 ? 'W' : n < 0 ? 'L' : 'P');

  if (pick.key === 'winner') {
    const mine = scoreSide(pick, game);
    return result(score[mine] - score[mine === 'away' ? 'home' : 'away']);
  }
  if (pick.key === 'spread') {
    const line = pickLine(pick, odds);
    if (line === null || line === undefined) return null;
    const mine = scoreSide(pick, game);
    return result(score[mine] - score[mine === 'away' ? 'home' : 'away'] + Number(line));
  }
  if (pick.key === 'total') {
    const line = pickLine(pick, odds);
    if (line === null || line === undefined) return null;
    const diff = score.away + score.home - Number(line);
    return result(pick.side === 'over' ? diff : -diff);
  }
  return null;
};

export const gradeLinePicks = (linePicks, game, odds) =>
  linePicks
    ? {
        winner: gradeLinePick(linePicks.winner, game, odds),
        spread: gradeLinePick(linePicks.spread, game, odds),
        total: gradeLinePick(linePicks.total, game, odds),
      }
    : null;

// ---------- flat-stake bets ----------

// Spread and total bets without a posted price are assumed to be the
// standard -110.
const STANDARD_PRICE = -110;

// What a `stake` bet at American odds `price` pays back (stake included):
// a win returns stake + profit, a push returns the stake, a loss nothing.
export const betReturn = (stake, price, result) => {
  if (result === 'P') return stake;
  if (result !== 'W') return 0;
  const profit = price > 0 ? (stake * price) / 100 : (stake * 100) / -price;
  return Math.round((stake + profit) * 100) / 100;
};

// The three line picks as tickets, in moneyline, spread, over/under order:
// what was picked, the pregame price and how it graded (result is null until
// the game is final). Picks with no price (a moneyline with no posted odds)
// are left out.
export const linePickTickets = (linePicks, game, odds) => {
  if (!linePicks) return [];
  const abbr = (side) => game?.[side]?.team?.abbreviation || side.toUpperCase();
  const bet = (key, label, price) => {
    const pick = linePicks[key];
    if (!pick || price === null || price === undefined) return null;
    const result = gradeLinePick(pick, game, odds);
    return { key, label, price, result, bet: pick.bet !== false, ...(pick.upset ? { upset: true } : {}) };
  };
  // every pick is simulated as a bet (BETS and LEANS alike); `bet` says which it was
  const live = (pick) => (pick && pick.side ? pick : null);
  const winner = live(linePicks.winner);
  const spread = live(linePicks.spread);
  const total = live(linePicks.total);
  const real = (n) => n !== null && n !== undefined && Math.abs(n) >= 100;
  const priceOr = (n) => (real(n) ? n : STANDARD_PRICE);
  // picks made at the open are priced at the opening price when ESPN kept it
  const openOr = (pick, open, current) => priceOr(pick.atOpen && real(open) ? open : current);
  return [
    winner &&
      (real(odds?.[winner.side]?.moneyLine) || (winner.atOpen && real(odds?.[winner.side]?.openMoneyLine))) &&
      bet(
        'winner',
        `${winner.pickAbbr || abbr(winner.side)} ML`,
        winner.atOpen && real(odds?.[winner.side]?.openMoneyLine)
          ? odds[winner.side].openMoneyLine
          : odds[winner.side].moneyLine,
      ),
    spread &&
      bet(
        'spread',
        `${spread.pickAbbr || abbr(spread.side)} ${fmtLine(pickLine(spread, odds))}`,
        openOr(spread, odds?.[spread.side]?.openSpreadOdds, odds?.[spread.side]?.spreadOdds),
      ),
    total &&
      bet(
        'total',
        `${total.side === 'over' ? 'OVER' : 'UNDER'} ${pickLine(total, odds) ?? ''}`.trim(),
        openOr(
          total,
          total.side === 'over' ? odds?.total?.openOverOdds : odds?.total?.openUnderOdds,
          total.side === 'over' ? odds?.total?.overOdds : odds?.total?.underOdds,
        ),
      ),
  ].filter(Boolean);
};

// The graded tickets of a finished game (what the model results count).
export const linePickBets = (linePicks, game, odds) => linePickTickets(linePicks, game, odds).filter((t) => t.result);

// QB / RB / WR-TE touchdown picks for the PLAYERS tab. `players` is
// { away: { qb: [...], rb: [...], wr: [...] }, home: { ... } }.
// Points a team is expected to score from the total and its spread.
export const impliedTeamPoints = (odds, side) => {
  const total = odds?.total?.line;
  const line = odds?.[side]?.spreadLine;
  if (total === null || total === undefined || line === null || line === undefined) return null;
  return total / 2 - line / 2;
};

export const buildPlayerPicks = ({ game, players, rankings, bookOdds, odds }) => {
  const group = (key) =>
    ['away', 'home'].flatMap((side) => {
      const other = side === 'away' ? 'home' : 'away';
      return (players?.[side]?.[key] || [])
        .map((player) =>
          pickPlayer({
            player: { ...player, teamSide: side },
            position: player.position || (key === 'qb' ? 'QB' : key === 'rb' ? 'RB' : 'WR'),
            season: game.season,
            oppId: game[other]?.teamId,
            oppAbbr: game[other]?.team?.abbreviation,
            rankings,
            bookOdds,
            teamPoints: impliedTeamPoints(odds, side),
          }),
        )
        .filter(Boolean);
    });
  return { qb: group('qb'), rb: group('rb'), wr: group('wr') };
};
