// Picks for the daily leagues (NBA, MLB, NHL). A BET is a rule that made
// money in the backtest; a LEAN (`bet: false`) is a pick that didn't clear that
// bar. Every market of every game with a line gets one or the other, as on the
// NFL page.
//
// NBA moneyline and spread (scripts/backtest/nba/opening, November 2026): every
// game, made and graded at the opening line and price (atOpen):
//   spread    - the side with 2+ more days of rest, both teams 10+ games in:
//               +7.4% over 485 bets (2016-17, 2024-2027) - a BET.
//   moneyline - the same rested side: +10.0% over 267 bets - a BET.
// Otherwise both are leans on the opening favourite (-2.2%, -2.7%).
//
// NBA total, MLB and NHL (scripts/backtest/season, December 2026): each market
// is BET only in the spots that made money at the closing price this season
// and last season (search.js, combos.js, final.js); every other game still
// gets a LEAN in that market (see nbaTotal, mlbSpots and nhlSpots for which
// side and how it did), so every sport has a pick in every market. These look at how the line moved from the opener to
// game time, so they're made and graded at the line and price at game time,
// and a pick can still appear or go until the game starts.
//   NBA total  - the total moved up and the home team has had more rest: over
//                (20-11 this season, 90-60 last); the total moved down in a
//                close game (favourite shorter than -150): under (22-14, 63-49).
//                Together +20.1% over 67 bets and +11.9% over 262.
//   MLB        - moneyline: the road team when the total is over 8.5 and the
//                moneyline held within 2 points of win chance of the opener
//                (+4.6% over 421 in 2026, +8.1% over 230 in 2025); run line: the
//                road team when the favourite is -150 to -199 and the total is
//                over 8.5 (+11.3% over 211, +15.0% over 163); total: the under
//                when a total over 8.5 has moved up (+0.9% over 351, +0.8% over 327).
//   NHL        - moneyline: the road team in a close game (favourite shorter than
//                -150) whose moneyline held steady (+3.4% over 103, +6.4% over
//                349); puck line: the road team +1.5 when the home team is a
//                favourite shorter than -150 (+4.7% over 132, +5.5% over 448);
//                total: follow a move of half a goal or more (+18.6% over 79,
//                +4.3% over 371).
// Markets are close to efficient and these spots are small: one or two
// seasons of profit is no promise of the next.
import { fmtLine, fmtOdds } from '../api/betting';
import { marketHomeProbability, splitMakesSense, splitMover } from '../api/picks';
import { LEAGUES } from './leagueApi';

const real = (n) => n !== null && n !== undefined && Math.abs(n) >= 100;
const nick = (team) => (team?.name || team?.abbreviation || '').toUpperCase();
const name = (team) => team?.name || team?.abbreviation || '';

export const winChance = ({ odds, predictor }) => {
  const market = marketHomeProbability(odds);
  const model = predictor?.home ?? null;
  if (market === null && model === null) return null;
  if (market === null) return { home: model, model, market };
  if (model === null) return { home: market, model, market };
  return { home: 0.25 * model + 0.75 * market, model, market };
};

// ---------- line movement (the NBA total, MLB, NHL) ----------
const impliedChance = (price) => (price > 0 ? 100 / (price + 100) : -price / (-price + 100));
// how far the home team's win chance moved from the opening moneyline to now
const moneylineMove = (odds) =>
  real(odds?.home?.openMoneyLine) && real(odds?.home?.moneyLine)
    ? impliedChance(odds.home.moneyLine) - impliedChance(odds.home.openMoneyLine)
    : null;
export const ML_STEADY = 0.02; // a moneyline that moved less than this held steady
const moneylineSteady = (odds) => {
  const mv = moneylineMove(odds);
  return mv !== null && Math.abs(mv) < ML_STEADY;
};
// how far the total moved from the opener to now (points / runs / goals)
const totalMove = (odds) => {
  const t = odds?.total;
  return t && Number.isFinite(t.openLine) && Number.isFinite(t.line) ? t.line - t.openLine : null;
};
const fmtMove = (n) => `${n > 0 ? 'up' : 'down'} ${Math.abs(n)}`;


// NBA rule thresholds (see above)
export const NBA_REST_EDGE = 2;
export const NBA_MIN_GAMES = 10; // games each team has played before the rest and totals bets apply

// Days since each team's last game before `game` (7 when there wasn't one
// this season), from a list of earlier games: [{ date, homeId, awayId }].
export const restDays = (game, earlier) => {
  const at = new Date(game.date).getTime();
  const last = (teamId) => {
    let best = null;
    earlier.forEach((g) => {
      const t = new Date(g.date).getTime();
      if (t < at - 3600000 && (g.homeId === teamId || g.awayId === teamId) && (best === null || t > best)) best = t;
    });
    return best === null ? 7 : Math.round((at - best) / 86400000);
  };
  return { home: last(game.home?.teamId), away: last(game.away?.teamId) };
};

// A team schedule (parseTeamSchedule) as the earlier-games list restDays reads.
export const scheduleGames = (schedule) =>
  (schedule || []).map((g) => ({
    date: g.date,
    homeId: g.home?.teamId,
    awayId: g.away?.teamId,
  }));

// NBA: the side with 2+ more days of rest, or null.
const restedSide = (rest) => {
  if (!rest) return null;
  const edge = rest.home - rest.away;
  return edge >= NBA_REST_EDGE ? 'home' : edge <= -NBA_REST_EDGE ? 'away' : null;
};

// NBA: both teams have played enough games for the rest and totals bets
const seasoned = (scoring) => !!scoring && scoring.homeGames >= NBA_MIN_GAMES && scoring.awayGames >= NBA_MIN_GAMES;

// NBA: the moneyline favourite (by price), or null without prices.
const favouriteSide = (odds) =>
  real(odds?.home?.moneyLine) && real(odds?.away?.moneyLine)
    ? odds.home.moneyLine <= odds.away.moneyLine
      ? 'home'
      : 'away'
    : null;

// NBA: the favourite at the opening line (by the home team's opening spread,
// a pick'em counting as the away side, as the backtest did), else by the
// current prices or line.
const openFavourite = (odds) => {
  const open = odds?.home?.openSpreadLine;
  if (open !== null && open !== undefined) return open < 0 ? 'home' : 'away';
  if (favouriteSide(odds)) return favouriteSide(odds);
  return odds?.homeSpread !== null && odds?.homeSpread !== undefined ? (odds.homeSpread <= 0 ? 'home' : 'away') : null;
};

// scoring: the NBA projected total and games played (nbaScoring.js scoringFor), or null
export const buildLeaguePicks = ({ lg, game, odds, predictor, rest = null, scoring = null }) => {
  const league = LEAGUES[lg];
  const nba = lg === 'nba';
  const out = { winner: null, spread: null, total: null };
  if (!odds) return out;

  // NBA winner at the opening price: the better-rested team (a BET once both
  // teams are 10+ games in), else the opening favourite (a lean); the spread
  // pick below goes on the same team
  const ready = nba && seasoned(scoring);
  const restSide = ready ? restedSide(rest) : null;
  const nbaSide = nba ? restSide || openFavourite(odds) : null;
  if (nbaSide) {
    const side = nbaSide;
    const other = side === 'home' ? 'away' : 'home';
    const team = game[side]?.team;
    const rested = restSide === side;
    const atOpen = real(odds[side]?.openMoneyLine);
    const price = (s) => (atOpen && real(odds[s]?.openMoneyLine) ? odds[s].openMoneyLine : odds[s]?.moneyLine);
    const dog = real(price(side)) && real(price(other)) && price(side) > price(other);
    const at = real(price(side)) ? ` at ${atOpen ? 'the opening price, ' : ''}${fmtOdds(price(side))}` : '';
    out.winner = {
      key: 'winner',
      title: 'WINNER',
      side,
      bet: rested && atOpen,
      atOpen,
      upset: dog,
      basis: rested && atOpen
        ? `${rest[side]} days off to ${rest[other]}: the rested side paid +10.0% over 267 games`
        : 'Opening favourite: won 68% of games but -2.7% at the prices',
      headline: `${nick(team)} TO WIN`,
      summary: rested && atOpen
        ? `Bet ${name(team)}${at}: they've had ${rest[side]} days off to their opponent's ${rest[other]}. A team with 2+ more days of rest, once both were 10+ games in, won at prices that paid +10.0% over 267 games from 2024 to 2027, though it swings from season to season. The earlier the better.`
        : `Lean ${name(team)}${at}: the opening favourite, the same team as the spread pick. Favourites won 68% of NBA games from 2024 to 2027 but not often enough for what their prices cost (-2.7%), so it's a lean.`,
      odds: real(price(side)) ? `ML ${fmtOdds(price(side))}` : null,
      pick: team?.displayName || team?.abbreviation,
      pickAbbr: team?.abbreviation,
    };
  }

  // MLB / NHL: each market only in its backtested spot (see the top)
  if (lg === 'mlb' || lg === 'nhl') return { ...out, ...spotPicks({ lg, game, odds, league }) };

  // NBA spread at the opening line: the better-rested side (a BET once both
  // teams are 10+ games in), else the opening favourite (a lean): always the
  // moneyline pick's team
  if (nba && odds.homeSpread !== null && odds.homeSpread !== undefined) {
    const side = nbaSide || (odds.homeSpread <= 0 ? 'home' : 'away');
    const other = side === 'home' ? 'away' : 'home';
    const team = game[side]?.team;
    const rested = restSide === side;
    const current = odds[side]?.spreadLine ?? (side === 'home' ? odds.homeSpread : -odds.homeSpread);
    // the pick is at the opening line (and price) when ESPN kept it
    const opener = odds[side]?.openSpreadLine;
    const atOpen = opener !== null && opener !== undefined;
    const line = atOpen ? opener : current;
    const price = atOpen && real(odds[side]?.openSpreadOdds) ? odds[side].openSpreadOdds : odds[side]?.spreadOdds;
    const nowText = atOpen && opener !== current ? ` (opened ${fmtLine(opener)}, now ${fmtLine(current)})` : '';
    out.spread = {
      key: 'spread',
      title: league.lineLabel,
      side,
      bet: rested && atOpen,
      atOpen,
      basis: rested && atOpen
        ? `${rest[side]} days off to ${rest[other]}: the rested side covered +7.4% over 485 games`
        : 'Opening favourite: covered 51% (-2.2% at the prices)',
      headline: `${nick(team)} ${fmtLine(line)}`,
      summary: rested && atOpen
        ? `Bet ${name(team)} ${fmtLine(line)}${atOpen ? ' at the opening line' : ''}${nowText}: they've had ${rest[side]} days off to their opponent's ${rest[other]}. At the opening line the better-rested side covered +7.4% over 485 games once both teams were 10+ games in (2016-17 and 2024-2027), and the line moved toward them 67% of the time, so the earlier the better.`
        : `Lean ${name(team)} ${fmtLine(line)}${atOpen ? ' at the opening line' : ''}${nowText}: the opening favourite, the same team as the moneyline pick. No rest edge here (or it's early in the season), and favourites covered 51% over the six seasons with saved openers, just short of beating the prices (-2.2%), so it's a lean.`,
      odds: real(price) ? fmtOdds(price) : null,
      pick: `${team?.abbreviation} ${fmtLine(line)}`,
      pickAbbr: team?.abbreviation,
    };
  }

  // NBA total: only once the total has moved, in the two spots that held up
  if (nba && odds.total?.line !== null && odds.total?.line !== undefined) out.total = nbaTotal({ game, odds, rest });
  return out;
};

// ---------- the NBA total ----------
const nbaTotal = ({ game, odds, rest }) => {
  const tl = odds.total;
  const mv = totalMove(odds);
  const homeRested = !!rest && rest.home - rest.away >= 1;
  const fav = favouriteSide(odds);
  const close = !!fav && odds[fav].moneyLine > -150;
  const side = mv > 0 && homeRested ? 'over' : mv < 0 && close ? 'under' : null;
  if (!side) {
    // no bet: lean the under (+4.1% over 259 games this season, -1.1% over 996
    // last season; the over lost 13.1% and 8.1%)
    let why;
    if (mv === null) why = "there's no opening total to compare with";
    else if (mv === 0) why = `it hasn't moved from the opening ${tl.openLine}`;
    else if (mv > 0) why = `it has moved ${fmtMove(mv)}, but the home team hasn't had more rest`;
    else why = `it has moved ${fmtMove(mv)}, but the favourite is -150 or more`;
    return {
      key: 'total',
      title: 'OVER/UNDER',
      side: 'under',
      bet: false,
      atOpen: false,
      basis: 'Unders were about even (+4.1%, -1.1%); overs lost 8-13%',
      headline: `UNDER ${tl.line}`,
      summary: `Lean the under ${tl.line}: the total is only bet once it has moved from the opener, up with the home team more rested (the over) or down in a close game (the under), and here ${why}. Otherwise unders were about break-even (+4.1% this season, -1.1% last) while overs lost 8-13%, so it's a lean.`,
      odds: real(tl.underOdds) ? fmtOdds(tl.underOdds) : null,
      pick: `UNDER ${tl.line}`,
    };
  }
  const word = side === 'over' ? 'OVER' : 'UNDER';
  const price = side === 'over' ? tl.overOdds : tl.underOdds;
  return {
    key: 'total',
    title: 'OVER/UNDER',
    side,
    bet: true,
    atOpen: false,
    basis:
      side === 'over'
        ? `Up from ${tl.openLine} with the home team more rested: over 20-11, 90-60`
        : `Down from ${tl.openLine} in a close game: under 22-14, 63-49`,
    headline: `${word} ${tl.line}`,
    summary:
      side === 'over'
        ? `Bet the over ${tl.line}: the total has moved up from the opening ${tl.openLine} and ${name(game.home?.team)} have had more rest (${rest.home} days off to ${rest.away}). Totals that moved up with the home team more rested went over 20-11 this season and 90-60 last season, at the line at game time.`
        : `Bet the under ${tl.line}: the total has moved down from the opening ${tl.openLine} in a close game (the favourite is ${fmtOdds(odds[fav].moneyLine)}). Totals that moved down in close games went under 22-14 this season and 63-49 last season, at the line at game time.`,
    odds: real(price) ? fmtOdds(price) : null,
    pick: `${word} ${tl.line}`,
  };
};

// ---------- MLB and NHL: a bet in each market's spot, a lean everywhere else ----------
const winnerPick = (game, odds, side, summary, bet = true, basis = null) => {
  const team = game[side]?.team;
  const other = side === 'home' ? 'away' : 'home';
  return {
    key: 'winner',
    title: 'WINNER',
    side,
    bet,
    atOpen: false,
    upset: odds[side].moneyLine > odds[other].moneyLine,
    basis,
    headline: `${nick(team)} TO WIN`,
    summary,
    odds: `ML ${fmtOdds(odds[side].moneyLine)}`,
    pick: team?.displayName || team?.abbreviation,
    pickAbbr: team?.abbreviation,
  };
};

const spreadPick = (game, odds, league, side, summary, bet = true, basis = null) => {
  const team = game[side]?.team;
  const line = odds[side]?.spreadLine ?? (side === 'home' ? odds.homeSpread : -odds.homeSpread);
  return {
    key: 'spread',
    title: league.lineLabel,
    side,
    bet,
    atOpen: false,
    basis,
    headline: `${nick(team)} ${fmtLine(line)}`,
    summary,
    odds: real(odds[side]?.spreadOdds) ? fmtOdds(odds[side].spreadOdds) : null,
    pick: `${team?.abbreviation} ${fmtLine(line)}`,
    pickAbbr: team?.abbreviation,
  };
};

const totalPick = (odds, side, summary, bet = true, basis = null) => {
  const word = side === 'over' ? 'OVER' : 'UNDER';
  const price = side === 'over' ? odds.total.overOdds : odds.total.underOdds;
  return {
    key: 'total',
    title: 'OVER/UNDER',
    side,
    bet,
    atOpen: false,
    basis,
    headline: `${word} ${odds.total.line}`,
    summary,
    odds: real(price) ? fmtOdds(price) : null,
    pick: `${word} ${odds.total.line}`,
  };
};

const homeLineOf = (odds) => odds?.home?.spreadLine ?? odds?.homeSpread;
const hasMoneyline = (odds) => real(odds?.home?.moneyLine) && real(odds?.away?.moneyLine);
const hasSpread = (odds) => Number.isFinite(homeLineOf(odds));
const hasTotal = (odds) => Number.isFinite(odds?.total?.line);

export const MLB_HIGH_TOTAL = 8.5; // "over 8.5": a total of 9 or more
export const CLOSE_GAME = -150; // a favourite shorter than this makes a close game

// MLB leans (scripts/backtest/season, December 2026): where no bet rule
// applies, every market still gets a pick. None beat the prices over 2025 and
// 2026, so they're leans: the home team to win (-0.4%, -2.7%; the favourite
// -6.6%, -2.5%), the underdog's +1.5 run line (+1.6%, -3.4%) and the under
// (-1.0%, -4.9%; the over -8.0%, -3.6%).
const mlbSpots = ({ game, odds, league }) => {
  const out = { winner: null, spread: null, total: null };
  const total = odds.total?.line;
  const high = hasTotal(odds) && total > MLB_HIGH_TOTAL;
  const road = name(game.away?.team);
  if (hasMoneyline(odds)) {
    out.winner =
      high && moneylineSteady(odds)
        ? winnerPick(
            game,
            odds,
            'away',
            `Bet ${road}: the total is ${total} and the moneyline has held steady since it opened. The road team in games like this (a total over 8.5, the price within 2 points of win chance of the opener) returned +4.6% over 421 games in 2026 and +8.1% over 230 in 2025.`,
            true,
            'Road team, total over 8.5, steady price: +4.6% (2026), +8.1% (2025)',
          )
        : winnerPick(
            game,
            odds,
            'home',
            `Lean ${name(game.home?.team)}, the home team: the moneyline is only bet in games with a total over 8.5 whose price has held steady (the road team), and ${
              high ? "this one's price has moved" : `this total is ${hasTotal(odds) ? total : 'not posted'}`
            }. Otherwise home teams came closest to break-even (-0.4% in 2025, -2.7% in 2026), so it's a lean.`,
            false,
            'Home team: closest to even (-0.4%, -2.7%)',
          );
  }
  if (hasSpread(odds) && hasMoneyline(odds)) {
    const favPrice = odds[favouriteSide(odds)].moneyLine;
    // the run line's underdog (+1.5): normally the moneyline underdog
    const dogSide = homeLineOf(odds) > 0 ? 'home' : homeLineOf(odds) < 0 ? 'away' : favouriteSide(odds) === 'home' ? 'away' : 'home';
    out.spread =
      high && favPrice > -200 && favPrice <= CLOSE_GAME
        ? spreadPick(
            game,
            odds,
            league,
            'away',
            `Bet ${road} on the run line: the favourite is ${fmtOdds(favPrice)} and the total is ${total}. With a -150 to -199 favourite and a total over 8.5, the road team's run line returned +11.3% over 211 games in 2026 and +15.0% over 163 in 2025.`,
            true,
            'Road run line, -150 to -199 favourite, total over 8.5: +11.3%, +15.0%',
          )
        : spreadPick(
            game,
            odds,
            league,
            dogSide,
            `Lean ${name(game[dogSide]?.team)} on the run line, the underdog's +1.5: the run line is only bet when the favourite is -150 to -199 and the total is over 8.5. Otherwise the +1.5 side came closest to break-even (+1.6% in 2025, -3.4% in 2026), so it's a lean.`,
            false,
            'Underdog +1.5: closest to even (+1.6%, -3.4%)',
          );
  }
  if (hasTotal(odds)) {
    const mv = totalMove(odds);
    out.total =
      high && mv > 0
        ? totalPick(
            odds,
            'under',
            `Bet the under ${total}: the total opened at ${odds.total.openLine} and has moved up. Unders on totals over 8.5 that moved up went 180-157 in 2026 and 178-149 in 2025, a thin edge (+0.9% and +0.8%).`,
            true,
            `Over 8.5 and up from ${odds.total.openLine}: under 180-157, 178-149`,
          )
        : totalPick(
            odds,
            'under',
            `Lean the under ${total}: the total is only bet when it is over 8.5 and has moved up from the opener. Otherwise unders came closer to break-even than overs (-1.0% and -4.9% in 2025 and 2026, overs -8.0% and -3.6%), so it's a lean.`,
            false,
            'Under: closer to even than overs (-1.0%, -4.9%)',
          );
  }
  return out;
};

// NHL leans (scripts/backtest/season, December 2026): where no bet rule
// applies, every market still gets a pick, like the NFL and NBA. None of
// these beat the prices over two seasons, so they're leans, not bets:
//   moneyline - the team the price has moved toward since it opened (else the
//               favourite): -1.6% over 997 games last season, +0.6% over 371
//               this season (always the favourite: -9.4%, +5.3%)
//   puck line - the same team, at its puck line (-3.5%, +4.1%)
//   total     - the side priced shorter (the one the books charge more for):
//               -1.1% and +0.4% (always the over: -4.5%, -1.5%)
const nhlLeanSide = (odds) => {
  const mv = moneylineMove(odds);
  if (mv === null || mv === 0) return favouriteSide(odds) || 'home';
  return mv > 0 ? 'home' : 'away';
};
const nhlLeanWhy = (odds, side) => {
  const mv = moneylineMove(odds);
  return mv === null || mv === 0
    ? "the favourite, since the price hasn't moved since it opened"
    : `the price has moved toward them since it opened (${fmtOdds(odds[side].openMoneyLine)} to ${fmtOdds(odds[side].moneyLine)})`;
};

const nhlSpots = ({ game, odds, league }) => {
  const out = { winner: null, spread: null, total: null };
  const road = name(game.away?.team);
  const leanSide = hasMoneyline(odds) ? nhlLeanSide(odds) : null;
  if (hasMoneyline(odds)) {
    const favPrice = odds[favouriteSide(odds)].moneyLine;
    out.winner =
      favPrice > CLOSE_GAME && moneylineSteady(odds)
        ? winnerPick(
            game,
            odds,
            'away',
            `Bet ${road}: a close game (the favourite is ${fmtOdds(favPrice)}) whose moneyline has held steady since it opened. The road team in those games returned +3.4% over 103 games this season and +6.4% over 349 last season.`,
            true,
            'Road team in a close game, steady price: +3.4%, +6.4%',
          )
        : winnerPick(
            game,
            odds,
            leanSide,
            `Lean ${name(game[leanSide]?.team)}: ${nhlLeanWhy(odds, leanSide)}. The moneyline is only bet in close games (favourite shorter than -150) whose price has held steady; elsewhere following the money was about break-even over the last two seasons (-1.6%, +0.6%), so it's a lean.`,
            false,
            moneylineMove(odds) ? 'Where the money moved: about even (-1.6%, +0.6%)' : "The favourite: the price hasn't moved",
          );
    // following the money is a reason of its own (picks.js splitMover)
    if (!out.winner.bet && moneylineMove(odds)) out.winner.firm = true;
  }
  if (hasSpread(odds) && hasMoneyline(odds)) {
    const homeFav = favouriteSide(odds) === 'home' && odds.home.moneyLine > CLOSE_GAME;
    // the puck line's underdog: normally the road team at +1.5
    const side = homeLineOf(odds) < 0 ? 'away' : homeLineOf(odds) > 0 ? 'home' : 'away';
    out.spread = homeFav
      ? spreadPick(
          game,
          odds,
          league,
          side,
          `Bet ${name(game[side]?.team)} on the puck line: the home team is only a ${fmtOdds(odds.home.moneyLine)} favourite. Taking the road team's +1.5 when the home team is a favourite shorter than -150 returned +4.7% over 132 games this season and +5.5% over 448 last season.`,
          true,
          'Road +1.5 against a home favourite shorter than -150: +4.7%, +5.5%',
        )
      : spreadPick(
          game,
          odds,
          league,
          leanSide,
          `Lean ${name(game[leanSide]?.team)} on the puck line, the same team as the moneyline pick: ${nhlLeanWhy(odds, leanSide)}. The puck line is only bet when the home team is a favourite shorter than -150; this lean was -3.5% last season and +4.1% this season, so it's a lean.`,
          false,
          'Same team as the moneyline lean (-3.5%, +4.1%)',
        );
  }
  if (hasTotal(odds)) {
    const mv = totalMove(odds);
    const shorter = (odds.total.overOdds ?? 0) <= (odds.total.underOdds ?? 0) ? 'over' : 'under';
    out.total =
      mv !== null && Math.abs(mv) >= 0.5
        ? totalPick(
            odds,
            mv > 0 ? 'over' : 'under',
            `Bet the ${mv > 0 ? 'over' : 'under'} ${odds.total.line}: the total has moved ${fmtMove(mv)} from the opening ${odds.total.openLine}. Following a move of half a goal or more went 45-34 this season (+18.6%) and 188-183 last season (+4.3%).`,
            true,
            `Moved ${fmtMove(mv)} from ${odds.total.openLine}: following it went 45-34, 188-183`,
          )
        : totalPick(
            odds,
            shorter,
            `Lean the ${shorter} ${odds.total.line}: it's the side the books charge more for (${fmtOdds(shorter === 'over' ? odds.total.overOdds : odds.total.underOdds)}), a hint of where the money is. The total is only bet once it has moved half a goal from the opener; this lean was about break-even over the last two seasons (-1.1%, +0.4%), so it's a lean.`,
            false,
            'The side the books charge more for: about even (-1.1%, +0.4%)',
          );
  }
  return out;
};

// one team or the other (picks.js splitMakesSense): a winner pick and a run /
// puck line pick on different teams stay only when a one-run / one-goal win
// is a real chance at these prices
const oneTeam = (game, odds, league, out) => {
  if (!out.winner || !out.spread || splitMakesSense(out.winner, out.spread, odds)) return out;
  if (splitMover(out.winner, out.spread) === 'spread') {
    const side = out.winner.side;
    return {
      ...out,
      spread: spreadPick(game, odds, league, side, `Lean ${name(game[side]?.team)} on the ${league.lineLabel.toLowerCase()}: the same team as the winner pick.`, false, 'Same team as the winner pick: one team, not a split'),
    };
  }
  const side = out.spread.side;
  return {
    ...out,
    winner: winnerPick(game, odds, side, `Lean ${name(game[side]?.team)}: the same team as the ${league.lineLabel.toLowerCase()} pick.`, false, 'Same team as the line pick: one team, not a split'),
  };
};

const spotPicks = ({ lg, game, odds, league }) =>
  oneTeam(game, odds, league, lg === 'mlb' ? mlbSpots({ game, odds, league }) : nhlSpots({ game, odds, league }));
