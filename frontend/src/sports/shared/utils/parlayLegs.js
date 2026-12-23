// Parlay legs for the NBA, MLB, NHL and UFC pages, in the same shape the NFL page
// uses, so one DraftKings slip can hold picks from every sport (the slip is
// saved in the browser and shared by all four pages).
// A leg: { id, market, gameId, matchup, label, detail, odds, link, bet }.
// bet says what it is, so DATA > PARLAY > USER can show and grade it:
// { kind: 'ml' | 'spread' | 'total', side, line } for a game line, { kind:
// 'prop', playerId, statKey, side, line, atLeast, name, position, teamSide }
// for a player's line, { kind: 'td', playerId, ... } for an NFL anytime TD.
import { fmtLine } from '../api/betting';

const LEAGUE_LABEL = { nfl: 'NFL', nba: 'NBA', mlb: 'MLB', nhl: 'NHL', ufc: 'UFC' };
const SPREAD_DETAIL = { mlb: 'Run line', nhl: 'Puck line' };
const TOTAL_DETAIL = { mlb: 'Total runs', nhl: 'Total goals' };

// legs only for games that haven't finished
export const canBet = (game) => game?.status?.state !== 'post';

// Moneyline / spread (run line, puck line) / total legs for a team game.
export const teamGameLegs = (lg, game, odds) => {
  const links = odds?.links || {};
  const abbr = (side) => game[side]?.team?.abbreviation;
  const base = {
    gameId: `${lg}:${game.id}`,
    matchup: `${LEAGUE_LABEL[lg]} · ${abbr('away')} @ ${abbr('home')}`,
  };
  const id = (rest) => `${lg}:${game.id}:${rest}`;
  return {
    ml: (side) => ({
      ...base,
      id: id(`ml:${side}`),
      market: id('ml'),
      label: `${abbr(side)} ML`,
      detail: 'Moneyline',
      odds: odds?.[side]?.moneyLine ?? null,
      link: links[`${side}Ml`] || null,
      bet: { kind: 'ml', side },
    }),
    spread: (side) => ({
      ...base,
      id: id(`spread:${side}`),
      market: id('spread'),
      label: `${abbr(side)} ${fmtLine(odds?.[side]?.spreadLine)}`,
      detail: SPREAD_DETAIL[lg] || 'Spread',
      odds: odds?.[side]?.spreadOdds ?? null,
      link: links[`${side}Spread`] || null,
      bet: { kind: 'spread', side, line: Number(odds?.[side]?.spreadLine) },
    }),
    total: (ou) => ({
      ...base,
      id: id(`total:${ou}`),
      market: id('total'),
      label: `${ou === 'over' ? 'Over' : 'Under'} ${odds?.total?.line}`,
      detail: TOTAL_DETAIL[lg] || 'Total points',
      odds: (ou === 'over' ? odds?.total?.overOdds : odds?.total?.underOdds) ?? null,
      link: links[ou] || null,
      bet: { kind: 'total', side: ou, line: Number(odds?.total?.line) },
    }),
  };
};

const has = (v) => v !== null && v !== undefined;
// a line as DraftKings writes it: 2.5, 24 (no + as on a spread)
const lineText = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1));
const matchupOf = (lg, game) =>
  `${LEAGUE_LABEL[lg] || lg.toUpperCase()} · ${game.away?.team?.abbreviation} @ ${game.home?.team?.abbreviation}`;

// A player's line as a leg (hold it anywhere in the game's DATA tab: the
// PLAYERS card's O / U prices, a CHARTS card, a PARLAY leg): the over or the
// under, with DraftKings' price for that side. The other side of the same
// line replaces it (one market).
export const propLeg = (lg, game, player, stat, prop, side = 'over') => {
  if (!game || !player || !stat || !prop) return null;
  const atLeast = has(prop.atLeast) ? prop.atLeast : null;
  const line = has(prop.line) ? prop.line : null;
  if (atLeast === null && line === null) return null;
  const words =
    atLeast !== null ? (side === 'over' ? `${atLeast}+` : `Under ${atLeast}`) : `${side === 'over' ? 'Over' : 'Under'} ${lineText(line)}`;
  const market = `${lg}:${game.id}:prop:${player.id}:${stat.key}`;
  return {
    // (a ladder's "15+" is its own leg, though it replaces the over: one market)
    id: `${market}:${side}${atLeast !== null ? `:${atLeast}+` : ''}`,
    market,
    gameId: `${lg}:${game.id}`,
    matchup: matchupOf(lg, game),
    label: `${player.name} ${words}`,
    detail: stat.label,
    odds: (side === 'over' ? prop.over : prop.under) ?? null,
    link: null,
    bet: {
      kind: 'prop',
      playerId: String(player.id),
      statKey: stat.key,
      side,
      line,
      atLeast,
      name: player.name,
      position: player.position || null,
      teamSide: player.teamSide || null,
    },
  };
};

// an NFL anytime TD as a leg
export const tdLeg = (game, player, price, link = null) =>
  game && player
    ? {
        id: `nfl:${game.id}:td:${player.id}`,
        market: `nfl:${game.id}:td:${player.id}`,
        gameId: `nfl:${game.id}`,
        matchup: matchupOf('nfl', game),
        label: `${player.name} anytime TD`,
        detail: 'Touchdown scorer',
        odds: price ?? null,
        link,
        bet: {
          kind: 'td',
          playerId: String(player.id),
          statKey: 'td',
          side: 'over',
          line: 0.5,
          atLeast: 1,
          name: player.name,
          position: player.position || null,
          teamSide: player.teamSide || null,
        },
      }
    : null;

// the legs held for this game (DATA > PARLAY > USER): the NFL's lines tab
// keys its legs by the bare game id, the rest by "<league>:<game id>"
export const legsOfGame = (legs, lg, game) => {
  const ids = new Set([`${lg}:${game.id}`, String(game.id)]);
  return (legs || []).filter((l) => ids.has(String(l.gameId)));
};

// The leg a team pick card stands for.
export const pickLeg = (legs, pick) => {
  // a market with no pick (pass) has nothing to bet
  if (!pick || !pick.side) return null;
  if (pick.key === 'winner') return legs.ml(pick.side);
  if (pick.key === 'spread') return legs.spread(pick.side);
  return legs.total(pick.side);
};

// UFC: one moneyline leg per fighter.
export const fightLeg = (eventId, fight, fighter, odds) =>
  fighter
    ? {
        id: `ufc:${fight.id}:ml:${fighter.id}`,
        market: `ufc:${fight.id}:ml`,
        gameId: `ufc:${eventId}:${fight.id}`,
        matchup: `UFC · ${fight.red?.lastName || fight.red?.name} vs ${fight.blue?.lastName || fight.blue?.name}`,
        label: `${fighter.name} ML`,
        detail: 'Moneyline',
        odds: odds?.byId?.[fighter.id] ?? null,
        link: odds?.linksById?.[fighter.id] || null,
      }
    : null;
