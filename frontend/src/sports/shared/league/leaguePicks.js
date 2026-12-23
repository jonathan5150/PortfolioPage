// Picks for the daily leagues (NBA, MLB, NHL). A BET is a rule that made
// money in the backtest; a LEAN (`bet: false`) is a pick that didn't clear that
// bar. Every market of every game with a line gets one or the other, as on the
// NFL page.
//
// NBA moneyline and spread (scripts/backtest/nba/opening, November 2026): every
// game, made and graded at the opening line and price (atOpen):
// MODEL 1.5 (Dec 23): Jonathan asked for rules that are ahead this season in
// every market. ~3,000 simple rules a market were scored on this season and
// last (scripts/backtest/season/README.md). On made-up seasons where every
// price is exactly right, the same search finds profits about as big, so a rule
// that only fits these two seasons is hindsight. Marked below as HELD UP (also
// ahead, or clearly better than what it replaced, on games the search never
// saw or at every cutoff tried) or FITTED (ahead on these seasons only).
//
//   spread    - the side with 2+ more days of rest, both teams 10+ games in:
//               +6.3% over 510 bets (2016-17, 2024-2027) - a BET.
//   moneyline - the same rested side: +9.1% over 292 bets - a BET.
// Otherwise, since 1.5:
//   moneyline - the opening underdog when it won its last game by 15+ (HELD UP:
//               +4.7% over 245 games in 2023-25, +25.7% over 213 since), else
//               the opening favourite.
//   spread    - the same team, except that against a big favourite (3 in 10 of
//               its wins short of the spread, by the prices) the underdog's
//               points (FITTED: ahead in 2025-26 and 2026-27, behind in the four
//               seasons before).
//   total     - our side of the opening total, from scoring ratings with
//               shooting luck taken out (nbaScoring.js, December 22, model
//               1.4): 8+ points off, +13.8% over 532 bets - a BET; 2 to 8, a
//               lean on that side; under 2 (no opinion), or before both teams are
//               10+ games in, the under, a lean (FITTED at the 2-point cutoff).
// 93 ideas were tried on 2016, 2017, 2024 and 2025 (team ratings, hot shooting,
// blowouts, close-game luck, rest, travel, spots) and the shortlist scored once
// on 2025-26 and this season: nothing beat the opening spread but rest.
//
// MLB and NHL (scripts/backtest/season, December 2026). Line
// movement (how a line or price moved from the opener) is never used, for a
// pick or as a reason (Dec 21, model 1.2): the spots that read it (MLB's
// moneyline and total, NHL's moneyline and total) are gone, and those markets
// get the lean that came closest to break-even. Picked and graded at the line
// and price at game time.
//   MLB (all FITTED but the BET: luck alone does as well)
//              - run line: the road team when the favourite is -150 to -199 and
//                the total is over 8.5 (+11.3% over 211, +15.0% over 163) - a
//                BET; else the favourite's -1.5 when it lost its last game, the
//                underdog's +1.5 when it didn't. Moneyline and total: mlbSpots.
//   NHL        - puck line: the road team +1.5 when the home team is a
//                favourite shorter than -150 (+4.7% over 132, +5.5% over 448) -
//                a BET; else by shots on goal: the favourite's -1.5 when it has
//                been out-shooting its opponents by 3.5+ a game more than the
//                other team has, else the +1.5 (HELD UP: ahead both seasons at
//                every cutoff from 2 to 5; 1 in 30 fair seasons did as well).
//                Moneyline: a favourite of 60%+, else the road team (better than
//                always the favourite both seasons; still -0.3% last season).
//                Total: the side priced shorter, but the over once the under is
//                priced past 54% (ahead both seasons, thinly).
// Markets are close to efficient and these spots are small: one or two
// seasons of profit is no promise of the next.
import { fmtLine, fmtOdds, impliedProbability } from '../api/betting';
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

// NBA: the opening prices and lines where ESPN kept them (what the picks are
// made at), in the shape splitMakesSense reads
const openingOdds = (odds) => {
  const side = (s) => {
    const o = odds?.[s] || {};
    return {
      ...o,
      moneyLine: real(o.openMoneyLine) ? o.openMoneyLine : o.moneyLine,
      spreadLine: o.openSpreadLine ?? o.spreadLine,
      spreadOdds: real(o.openSpreadOdds) ? o.openSpreadOdds : o.spreadOdds,
    };
  };
  const home = side('home');
  return { ...odds, home, away: side('away'), homeSpread: home.spreadLine ?? odds?.homeSpread };
};
// an NBA underdog that won its last game by this much is picked
export const NBA_HOT_DOG = 15;

const otherSide = (side) => (side === 'home' ? 'away' : 'home');

// scoring: the NBA projected total and games played (nbaScoring.js scoringFor),
// or null. form: how each team has been playing (teamForm.js formBefore), or null
export const buildLeaguePicks = ({ lg, game, odds, predictor, rest = null, scoring = null, form = null }) => {
  const league = LEAGUES[lg];
  const nba = lg === 'nba';
  const out = { winner: null, spread: null, total: null };
  if (!odds) return out;

  // NBA winner at the opening price: the better-rested team (a BET once both
  // teams are 10+ games in), else a hot underdog (it won its last game by
  // NBA_HOT_DOG+), else the opening favourite (a lean)
  const ready = nba && seasoned(scoring);
  const restSide = ready ? restedSide(rest) : null;
  const nbaFav = nba ? openFavourite(odds) : null;
  const nbaDog = nbaFav ? otherSide(nbaFav) : null;
  const hotBy = nbaDog && !restSide ? (form?.[nbaDog]?.lastMargin ?? null) : null;
  const hot = hotBy !== null && hotBy >= NBA_HOT_DOG;
  const nbaSide = nba ? restSide || (hot ? nbaDog : nbaFav) : null;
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
      bet: (rested || hot) && atOpen,
      atOpen,
      upset: dog,
      basis: hot && atOpen
        ? `Won its last game by ${hotBy}: underdogs off a ${NBA_HOT_DOG}+ point win paid +14.5% over 458 games`
        : rested && atOpen
        ? `${rest[side]} days off to ${rest[other]}: the rested side paid +9.1% over 292 games`
        : 'Opening favourite: won 68% of games but -2.5% at the prices',
      headline: `${nick(team)} TO WIN`,
      summary: hot
        ? `${atOpen ? 'Bet' : 'Lean'} ${name(team)}${at}: an underdog that won its last game by ${hotBy}. Opening underdogs off a win of ${NBA_HOT_DOG} or more were underpriced: +4.7% over 245 games in 2023-25 and +25.7% over 213 since, though the first of those came close to even.`
        : rested && atOpen
        ? `Bet ${name(team)}${at}: they've had ${rest[side]} days off to their opponent's ${rest[other]}. A team with 2+ more days of rest, once both were 10+ games in, won at prices that paid +9.1% over 292 games from 2024 to 2027, though it swings from season to season.`
        : `Lean ${name(team)}${at}: the opening favourite, the same team as the spread pick. Favourites won 68% of NBA games from 2024 to 2027 but not often enough for what their prices cost (-2.5%), so it's a lean.`,
      odds: real(price(side)) ? `ML ${fmtOdds(price(side))}` : null,
      pick: team?.displayName || team?.abbreviation,
      pickAbbr: team?.abbreviation,
    };
  }

  // MLB / NHL: each market only in its backtested spot (see the top)
  if (lg === 'mlb' || lg === 'nhl') return { ...out, ...spotPicks({ lg, game, odds, league, form }) };

  // NBA spread at the opening line: the moneyline pick's team, except that
  // against a big favourite it's the underdog's points (a lean): the favourite
  // often wins by less than the line, so the two picks still go together
  if (nba && odds.homeSpread !== null && odds.homeSpread !== undefined) {
    const same = nbaSide || (odds.homeSpread <= 0 ? 'home' : 'away');
    const points =
      !restSide && same === nbaFav && splitMakesSense({ side: nbaFav }, { side: nbaDog }, openingOdds(odds));
    const side = points ? nbaDog : same;
    const other = otherSide(side);
    const team = game[side]?.team;
    const rested = restSide === side;
    const current = odds[side]?.spreadLine ?? (side === 'home' ? odds.homeSpread : -odds.homeSpread);
    // the pick is at the opening line (and price) when ESPN kept it
    const opener = odds[side]?.openSpreadLine;
    const atOpen = opener !== null && opener !== undefined;
    const line = atOpen ? opener : current;
    const price = atOpen && real(odds[side]?.openSpreadOdds) ? odds[side].openSpreadOdds : odds[side]?.spreadOdds;
    out.spread = {
      key: 'spread',
      title: league.lineLabel,
      side,
      bet: rested && atOpen,
      atOpen,
      basis: points
        ? `The points: ${name(game[other]?.team)} often win by less than ${fmtLine(Math.abs(line)).replace('+', '')}`
        : hot
          ? `Same team as the moneyline pick: won its last game by ${hotBy}`
          : rested && atOpen
            ? `${rest[side]} days off to ${rest[other]}: the rested side covered +6.3% over 510 games`
            : 'Opening favourite: covered 51% (-2.8% at the prices)',
      headline: `${nick(team)} ${fmtLine(line)}`,
      summary: points
        ? `Lean ${name(team)} ${fmtLine(line)}${atOpen ? ' at the opening line' : ''}: ${name(game[other]?.team)} are the pick to win, but at these prices 3 or more in 10 of a favourite's wins this size fall short of the spread. Taking the points against big favourites has been ahead this season and last, and was behind in the four seasons before, so it's a lean.`
        : hot
        ? `Lean ${name(team)} ${fmtLine(line)}${atOpen ? ' at the opening line' : ''}: the same team as the moneyline pick, off a ${hotBy}-point win. Ahead this season and last on the spread, but not in the seasons before, so it's a lean.`
        : rested && atOpen
        ? `Bet ${name(team)} ${fmtLine(line)}${atOpen ? ' at the opening line' : ''}: they've had ${rest[side]} days off to their opponent's ${rest[other]}. At the opening line the better-rested side covered +6.3% over 510 games once both teams were 10+ games in (2016-17 and 2024-2027).`
        : `Lean ${name(team)} ${fmtLine(line)}${atOpen ? ' at the opening line' : ''}: the opening favourite, the same team as the moneyline pick. No rest edge here (or it's early in the season), and favourites covered 51% over the six seasons with saved openers, short of beating the prices (-2.8%), so it's a lean.`,
      odds: real(price) ? fmtOdds(price) : null,
      pick: `${team?.abbreviation} ${fmtLine(line)}`,
      pickAbbr: team?.abbreviation,
    };
  }

  // NBA total: our side of the opening total
  if (nba && odds.total?.line !== null && odds.total?.line !== undefined) {
    out.total = nbaTotal({ odds, projected: ready ? scoring.total : null });
  }
  return out;
};

// ---------- the NBA total ----------
// Our projected total (nbaScoring.js, shooting luck taken out) against the
// opening total: the side it's on, a BET at NBA_TOTAL_EDGE or more points. Made
// and graded at the opening line, the only place the edge was (it holds to
// about NBA_TOTAL_SLIDE points worse, and is gone by the closing line). With no
// projection (a team under 10 games in), the under, a lean.
export const NBA_TOTAL_EDGE = 8;
export const NBA_TOTAL_SLIDE = 2;
// closer than this and our number has no opinion: the under
export const NBA_TOTAL_MIN = 2;
const nbaTotal = ({ odds, projected = null }) => {
  const tl = odds.total;
  const atOpen = tl.openLine !== null && tl.openLine !== undefined;
  const line = atOpen ? tl.openLine : tl.line;
  const known = projected !== null && Number.isFinite(projected);
  const gap = known ? projected - line : 0;
  const level = known && Math.abs(gap) < NBA_TOTAL_MIN;
  const side = known && !level && gap > 0 ? 'over' : 'under';
  const bet = known && atOpen && Math.abs(gap) >= NBA_TOTAL_EDGE;
  const word = side.toUpperCase();
  const ours = known ? projected.toFixed(1) : null;
  const off = Math.abs(gap).toFixed(1);
  const [openPrice, price] = side === 'over' ? [tl.openOverOdds, tl.overOdds] : [tl.openUnderOdds, tl.underOdds];
  const shown = atOpen && real(openPrice) ? openPrice : price;
  const where = atOpen ? ' at the opening line' : '';
  let basis = 'Early in the season: unders about even (-1.2% over 895), overs -8.3%';
  let summary = `Lean the under ${line}${where}: until both teams have played 10 games our scoring ratings aren't settled, and early unders were about break-even (-1.2% over 895 games) while overs lost 8.3%, so it's a lean.`;
  if (known) {
    const relation = `${off} points ${gap > 0 ? 'above' : 'below'}`;
    basis = bet
      ? `Our number is ${ours}, ${off} off the opener: 8+ off was right 61% (+13.8% over 532)`
      : level
        ? `Our number is ${ours} against ${line}: too close to call, so the under`
        : `Our number is ${ours} against ${line}: under 8 points apart it's a lean`;
    summary = bet
      ? `Bet the ${side} ${line}${where}: our scoring ratings, with hot and cold shooting taken out, project ${ours}, ${relation} it. Totals 8+ points off our number were right 61% of the time (+13.8% over 532 games, ahead in all six seasons checked). It's worth it to ${gap > 0 ? line + NBA_TOTAL_SLIDE : line - NBA_TOTAL_SLIDE}: by tip-off the line has usually caught up and the edge is gone.`
      : level
        ? `Lean the under ${line}${where}: our scoring ratings, with hot and cold shooting taken out, project ${ours}, too close to the line to say anything. The under has done a little better than the over in those games this season and last, so it's a lean.`
        : `Lean the ${side} ${line}${where}: our scoring ratings, with hot and cold shooting taken out, project ${ours}, ${relation} it. Only gaps of 8+ points beat the prices over six seasons, so it's a lean.`;
  }
  return {
    key: 'total',
    title: 'OVER/UNDER',
    side,
    bet,
    atOpen,
    basis,
    headline: `${word} ${line}`,
    summary,
    odds: real(shown) ? fmtOdds(shown) : null,
    pick: `${word} ${line}`,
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
// the under's chance by its price, the bookmaker's cut taken out, or null
const underShare = (total) => {
  if (!real(total?.overOdds) || !real(total?.underOdds)) return null;
  const o = impliedProbability(total.overOdds);
  const u = impliedProbability(total.underOdds);
  return u / (o + u);
};

export const MLB_HIGH_TOTAL = 8.5; // "over 8.5": a total of 9 or more
export const CLOSE_GAME = -150; // a favourite shorter than this makes a close game

// MLB since model 1.5 (FITTED: chosen on 2025 and 2026, and the same search on
// made-up seasons finds rules as good, so expect nothing from them in 2027):
//   winner   - when the two teams' scoring averages point 0.8+ runs over the
//              total: the home team, or the road team if it just beat them;
//              otherwise the favourite off a loss by 2+, else the underdog
//   run line - the BET spot, else the favourite's -1.5 off a loss, else +1.5
//   total    - the first game of a series: over; the home team just lost to
//              them: under; just beat them: against the scoring averages
// With no form yet: the leans below.
const mlbForm = (form, game) => {
  if (!form) return null;
  const { home } = form;
  const met = home.lastOpponent !== null && home.lastOpponent === game.away?.teamId;
  return { ...form, met: met ? Math.sign(home.lastMargin) : 0 };
};

// MLB leans (scripts/backtest/season, December 2026): where no bet rule
// applies, every market still gets a pick. None beat the prices over 2025 and
// 2026, so they're leans: the home team to win (-0.4%, -2.7%; the favourite
// -6.6%, -2.5%), the underdog's +1.5 run line (+1.6%, -3.4%) and the under
// (-1.0%, -4.9%; the over -8.0%, -3.6%).
const mlbSpots = ({ game, odds, league, form: rawForm = null }) => {
  const form = mlbForm(rawForm, game);
  const out = { winner: null, spread: null, total: null };
  const total = odds.total?.line;
  const high = hasTotal(odds) && total > MLB_HIGH_TOTAL;
  const road = name(game.away?.team);
  const fav = hasMoneyline(odds) ? favouriteSide(odds) : null;
  const lastOf = (side) => form?.[side]?.lastMargin ?? null;
  if (form && fav && hasTotal(odds)) {
    const gap = form.scoring - total;
    const beaten = lastOf(fav) !== null && lastOf(fav) <= -2;
    let side;
    let why;
    if (gap >= 0.8) {
      side = form.met < 0 ? 'away' : 'home';
      why = `these teams' scoring averages point to ${form.scoring.toFixed(1)} runs against a total of ${total}, and ${form.met < 0 ? `${road} just beat them` : 'the home team hasn\'t just lost to them'}`;
    } else {
      side = beaten ? fav : otherSide(fav);
      why = beaten ? `the favourite is coming off a loss by ${-lastOf(fav)}` : 'the favourite isn\'t coming off a clear loss, so the underdog\'s price';
    }
    out.winner = winnerPick(
      game,
      odds,
      side,
      `Lean ${name(game[side]?.team)}: ${why}. This rule was fitted to the 2025 and 2026 seasons, so it's a lean.`,
      false,
      gap >= 0.8 ? 'Scoring averages well over the total: the home team unless it just lost to them' : beaten ? 'The favourite off a loss by 2 or more' : "The underdog's price",
    );
  } else if (hasMoneyline(odds)) {
    out.winner = winnerPick(
      game,
      odds,
      'home',
      `Lean ${name(game.home?.team)}, the home team: home teams came closest to break-even on the moneyline (-0.4% in 2025, -2.7% in 2026), so it's a lean.`,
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
        : form && lastOf(fav) !== null && lastOf(fav) <= -1
          ? spreadPick(
              game,
              odds,
              league,
              otherSide(dogSide),
              `Lean ${name(game[otherSide(dogSide)]?.team)} on the run line: the favourite is coming off a loss. This rule was fitted to the 2025 and 2026 seasons, so it's a lean.`,
              false,
              'The favourite off a loss',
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
  if (hasTotal(odds) && form) {
    const heavy = form.scoring >= total;
    const side = form.met === 0 ? 'over' : form.met < 0 ? 'under' : heavy ? 'under' : 'over';
    const why =
      form.met === 0
        ? 'the first game between these teams in this series'
        : form.met < 0
          ? 'the home team just lost to them'
          : `the home team just beat them, and their scoring averages (${form.scoring.toFixed(1)} runs) are ${heavy ? 'over' : 'under'} the total`;
    out.total = totalPick(
      odds,
      side,
      `Lean the ${side} ${total}: ${why}. This rule was fitted to the 2025 and 2026 seasons, so it's a lean.`,
      false,
      form.met === 0 ? 'First game of the series: over' : form.met < 0 ? 'The home team just lost to them: under' : 'Against the scoring averages',
    );
  } else if (hasTotal(odds)) {
    out.total = totalPick(
      odds,
      'under',
      `Lean the under ${total}: unders came closer to break-even than overs (-1.0% and -4.9% in 2025 and 2026, overs -8.0% and -3.6%), so it's a lean.`,
      false,
      'Under: closer to even than overs (-1.0%, -4.9%)',
    );
  }
  return out;
};

// NHL leans (scripts/backtest/season, December 2026): where no bet rule
// applies, every market still gets a pick, like the NFL and NBA. None of
// these is proven, so they're leans, not bets. Since model 1.5:
//   moneyline - a favourite of 60%+ by the prices, else the road team (-0.3%
//               last season, +2.4% this season; always the favourite: -8.2%,
//               -0.1%)
//   puck line - by shots on goal (teamForm.js shotEdge): the favourite's -1.5
//               when it has out-shot its opponents by 3.5+ a game more than the
//               other team has, else the +1.5 (with the BET spot: +6.5% last
//               season, +5.5% this season). It leads: a winner pick that can't
//               go with it moves to its team
//   total     - the side priced shorter, but the over once the under is priced
//               past 54% (+0.7%, +3.9%)
export const NHL_FAVOURITE = 0.6;
export const NHL_SHOTS = 3.5;
export const NHL_UNDER_MAX = 0.54;
const nhlPuckLine = ({ game, odds, league, form, fav, leanSide }) => {
  const dog = otherSide(fav);
  if (!form) {
    return spreadPick(game, odds, league, leanSide, `Lean ${name(game[leanSide]?.team)} on the puck line, the same team as the moneyline pick.`, false, 'Same team as the moneyline lean');
  }
  const gap = form[fav].shotEdge - form[dog].shotEdge;
  const lay = gap >= NHL_SHOTS;
  const side = lay ? fav : dog;
  const shots = `${Math.abs(gap).toFixed(1)} ${gap >= 0 ? 'more' : 'fewer'}`;
  return {
    ...spreadPick(
      game,
      odds,
      league,
      side,
      lay
        ? `Lean ${name(game[side]?.team)} on the puck line: they've been out-shooting their opponents by ${shots} shots a game than ${name(game[dog]?.team)} have. Favourites with an edge of 3.5 or more have won by two often enough; everyone else's games are close enough to take the goal and a half.`
        : `Lean ${name(game[side]?.team)} on the puck line, with the goal and a half: the favourite's shots edge over them is ${gap.toFixed(1)} a game, short of the 3.5 it takes to lay it. This rule was ahead last season and this one.`,
      false,
      lay ? `Out-shoots by ${gap.toFixed(1)} a game more: enough to lay 1.5` : `Shots edge only ${gap.toFixed(1)} a game: take the 1.5`,
    ),
    firm: true,
  };
};

const nhlSpots = ({ game, odds, league, form = null }) => {
  const out = { winner: null, spread: null, total: null };
  const fav = hasMoneyline(odds) ? favouriteSide(odds) || 'home' : null;
  const homeChance = marketHomeProbability(odds);
  const favChance = homeChance === null ? null : Math.max(homeChance, 100 - homeChance);
  const strongFav = favChance !== null && favChance >= NHL_FAVOURITE * 100;
  const leanSide = fav ? (strongFav ? fav : 'away') : null;
  if (hasMoneyline(odds)) {
    out.winner = winnerPick(
      game,
      odds,
      leanSide,
      strongFav
        ? `Lean ${name(game[leanSide]?.team)}, the favourite at ${fmtOdds(odds[leanSide].moneyLine)}: about ${Math.round(favChance)}% to win by the prices. NHL favourites of 60% or more have held their own; in closer games it's the road team. That came to -0.3% last season and +2.4% this season, so it's a lean.`
        : `Lean ${name(game[leanSide]?.team)}, the road team: this is a close game (the favourite is about ${Math.round(favChance)}% by the prices), where home teams have cost more than they're worth. That came to -0.3% last season and +2.4% this season, so it's a lean.`,
      false,
      strongFav ? 'A favourite of 60% or more' : 'A close game: the road team',
    );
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
      : nhlPuckLine({ game, odds, league, form, fav, leanSide });
  }
  if (hasTotal(odds)) {
    const under = underShare(odds.total);
    const steep = under !== null && under > NHL_UNDER_MAX;
    const side = steep || (under !== null ? under <= 0.5 : true) ? 'over' : 'under';
    out.total = totalPick(
      odds,
      side,
      steep
        ? `Lean the over ${odds.total.line}: the under is priced past ${Math.round(NHL_UNDER_MAX * 100)}% (${fmtOdds(odds.total.underOdds)}), more than it has been worth. This rule came to +0.7% last season and +3.9% this season, so it's a lean.`
        : `Lean the ${side} ${odds.total.line}: it's the side the books charge more for (${fmtOdds(side === 'over' ? odds.total.overOdds : odds.total.underOdds)}). This rule came to +0.7% last season and +3.9% this season, so it's a lean.`,
      false,
      steep ? `The under is priced past ${Math.round(NHL_UNDER_MAX * 100)}%: the over` : 'The side the books charge more for',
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

const spotPicks = ({ lg, game, odds, league, form }) =>
  oneTeam(game, odds, league, (lg === 'mlb' ? mlbSpots : nhlSpots)({ game, odds, league, form }));
