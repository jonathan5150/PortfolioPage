import { buildLeaguePicks, restDays, winChance } from './leaguePicks';
import { gradeLinePicks, linePickBets } from '../api/picks';

const team = (abbreviation, name) => ({ abbreviation, name, displayName: name, league: 'nba' });
const game = (state = 'pre', awayScore = null, homeScore = null) => ({
  status: { state },
  away: { team: team('MIL', 'Bucks'), score: awayScore },
  home: { team: team('NY', 'Knicks'), score: homeScore },
});
const odds = {
  homeSpread: -6.5,
  home: { moneyLine: -250, spreadLine: -6.5, spreadOdds: -110 },
  away: { moneyLine: 205, spreadLine: 6.5, spreadOdds: -110 },
  total: { line: 221.5, overOdds: -110, underOdds: -110 },
};

describe('league picks (NBA / MLB / NHL)', () => {
  const seasoned = { total: 221.5, homeGames: 12, awayGames: 12 };
  // the same prices with the opening line and moneyline saved: bets are made at the opener
  const opening = {
    ...odds,
    home: { ...odds.home, openSpreadLine: -6.5, openSpreadOdds: -110, openMoneyLine: -250 },
    away: { ...odds.away, openSpreadLine: 6.5, openSpreadOdds: -110, openMoneyLine: 205 },
  };

  it('NBA: the moneyline and the spread go on the same team: the favourite, or the better-rested side', () => {
    const even = buildLeaguePicks({ lg: 'nba', game: game(), odds: opening, predictor: null, rest: { home: 2, away: 2 }, scoring: seasoned });
    expect(even.winner).toMatchObject({ side: 'home', headline: 'KNICKS TO WIN', odds: 'ML -250', bet: false });
    expect(even.spread).toMatchObject({ side: 'home', bet: false });
    // the Bucks have had 3 more days off: both picks move to them, and both are bets
    const rested = buildLeaguePicks({ lg: 'nba', game: game(), odds: opening, predictor: null, rest: { home: 1, away: 4 }, scoring: seasoned });
    // no opener saved for the game: the same side, but only a lean
    const noOpener = buildLeaguePicks({ lg: 'nba', game: game(), odds, predictor: null, rest: { home: 1, away: 4 }, scoring: seasoned });
    expect(noOpener.spread).toMatchObject({ side: 'away', bet: false, atOpen: false });
    expect(rested.winner).toMatchObject({ side: 'away', upset: true, headline: 'BUCKS TO WIN', odds: 'ML +205', bet: true });
    expect(rested.spread).toMatchObject({ side: 'away', bet: true });
  });

  it('blends ESPN and the market 25/75, or uses the market alone', () => {
    const both = winChance({ odds, predictor: { home: 80, away: 20 } });
    expect(both.home).toBeCloseTo(0.25 * 80 + 0.75 * both.market, 5);
    expect(winChance({ odds, predictor: null }).home).toBeCloseTo(both.market, 5);
  });

  it('every market gets a pick: a bet in its spot, a lean otherwise', () => {
    const picks = buildLeaguePicks({ lg: 'nba', game: game(), odds, predictor: { home: 70, away: 30 } });
    expect(picks.winner).toMatchObject({ side: 'home', bet: false, headline: 'KNICKS TO WIN', odds: 'ML -250' });
    expect(picks.spread).toMatchObject({ side: 'home', bet: false, title: 'SPREAD' });
    // no opening total to compare with: lean the under
    expect(picks.total).toMatchObject({ side: 'under', bet: false, headline: 'UNDER 221.5' });
    // a -250 favourite, a 221.5 total, no openers: none of the MLB spots apply, so leans;
    // the home team to win and the underdog's points would split the teams with the
    // favourite winning by less than the line too unlikely (betting model 1.1), so the
    // run line follows the winner pick
    const mlb = buildLeaguePicks({ lg: 'mlb', game: game(), odds, predictor: null });
    expect(mlb.winner).toMatchObject({ side: 'home', bet: false });
    expect(mlb.spread).toMatchObject({ title: 'RUN LINE', side: 'home', bet: false });
    expect(mlb.total).toMatchObject({ side: 'under', bet: false });
  });

  it('MLB: the road team with a high, steady total; the under when a high total moves up', () => {
    const mlbOdds = {
      homeSpread: -1.5,
      home: { moneyLine: -170, openMoneyLine: -168, spreadLine: -1.5, spreadOdds: 140 },
      away: { moneyLine: 150, openMoneyLine: 148, spreadLine: 1.5, spreadOdds: -160 },
      total: { line: 9.5, openLine: 9, overOdds: -105, underOdds: -115 },
    };
    const picks = buildLeaguePicks({ lg: 'mlb', game: game(), odds: mlbOdds, predictor: null });
    expect(picks.winner).toMatchObject({ side: 'away', bet: true, upset: true, odds: 'ML +150' });
    expect(picks.spread).toMatchObject({ side: 'away', bet: true, headline: 'BUCKS +1.5', odds: '-160' });
    expect(picks.total).toMatchObject({ side: 'under', bet: true, headline: 'UNDER 9.5', odds: '-115' });
    // a low total: no bets, a lean in every market (home team, the dog's +1.5, the under)
    const low = buildLeaguePicks({ lg: 'mlb', game: game(), odds: { ...mlbOdds, total: { ...mlbOdds.total, line: 7.5, openLine: 7 } }, predictor: null });
    expect([low.winner, low.spread, low.total].map((p) => [p.side, p.bet])).toEqual([['home', false], ['away', false], ['under', false]]);
    // graded at the line at game time: the road team won 5-3 and covered +1.5
    const bets = linePickBets(picks, game('post', 5, 3), mlbOdds);
    expect(bets.map((b) => [b.key, b.result])).toEqual([['winner', 'W'], ['spread', 'W'], ['total', 'W']]);
  });

  it('NHL: the road team in a steady close game, its +1.5 against a small home favourite, totals follow a move; leans elsewhere', () => {
    const nhlOdds = {
      homeSpread: -1.5,
      home: { moneyLine: -135, openMoneyLine: -134, spreadLine: -1.5, spreadOdds: 190 },
      away: { moneyLine: 115, openMoneyLine: 114, spreadLine: 1.5, spreadOdds: -230 },
      total: { line: 6.5, openLine: 6, overOdds: -110, underOdds: -110 },
    };
    const picks = buildLeaguePicks({ lg: 'nhl', game: game(), odds: nhlOdds, predictor: null });
    expect(picks.winner).toMatchObject({ side: 'away', bet: true });
    expect(picks.spread).toMatchObject({ side: 'away', bet: true, headline: 'BUCKS +1.5' });
    expect(picks.total).toMatchObject({ side: 'over', bet: true, headline: 'OVER 6.5' });
    // the moneyline moved 6 points toward the home team, and the total didn't move
    const moved = buildLeaguePicks({
      lg: 'nhl',
      game: game(),
      odds: { ...nhlOdds, home: { ...nhlOdds.home, openMoneyLine: -110 }, total: { ...nhlOdds.total, openLine: 6.5 } },
      predictor: null,
    });
    // no bet there, but still a lean in every market: the side the money moved to, the shorter-priced total
    expect(moved.winner).toMatchObject({ side: 'home', bet: false });
    expect(moved.total).toMatchObject({ side: 'over', bet: false });
    expect(moved.spread).toMatchObject({ side: 'away', bet: true });
  });

  it('NBA: the better-rested side (2+ more days, both teams 10+ games in), else the opening favourite', () => {
    const pick = (rest, scoring = seasoned, o = opening) => buildLeaguePicks({ lg: 'nba', game: game(), odds: o, predictor: null, rest, scoring });
    expect(pick({ home: 3, away: 1 }).spread).toMatchObject({ side: 'home', bet: true });
    expect(pick({ home: 1, away: 4 }).spread).toMatchObject({ side: 'away', bet: true });
    expect(pick({ home: 2, away: 1 }).spread).toMatchObject({ side: 'home', bet: false });
    // early in the season (a team under 10 games in) the rest days aren't trusted: the favourite, a lean
    const early = pick({ home: 1, away: 4 }, { total: 221.5, homeGames: 12, awayGames: 9 });
    expect(early.spread).toMatchObject({ side: 'home', bet: false });
    expect(early.winner).toMatchObject({ side: 'home', bet: false });
    expect(pick({ home: 1, away: 4 }, null).spread).toMatchObject({ side: 'home', bet: false });
    // the Knicks are favoured now, but the Bucks opened as the favourite
    const flipped = {
      ...odds,
      home: { ...odds.home, openSpreadLine: 1.5, openMoneyLine: 110 },
      away: { ...odds.away, openSpreadLine: -1.5, openMoneyLine: -130 },
    };
    const opener = pick({ home: 2, away: 2 }, seasoned, flipped);
    expect(opener.winner).toMatchObject({ side: 'away', bet: false, atOpen: true, odds: 'ML -130' });
    expect(opener.spread).toMatchObject({ side: 'away', headline: 'BUCKS -1.5', atOpen: true });
  });

  it('NBA totals: only once the total has moved, up with the home team more rested or down in a close game', () => {
    const moved = (openLine) => ({ ...odds, total: { ...odds.total, openLine } });
    const pick = (o, rest, extra = {}) => buildLeaguePicks({ lg: 'nba', game: game(), odds: { ...o, ...extra }, predictor: null, rest }).total;
    // up from 219.5 and the Knicks (home) have had a day more: the over, at the line now
    expect(pick(moved(219.5), { home: 2, away: 1 })).toMatchObject({ side: 'over', bet: true, atOpen: false, headline: 'OVER 221.5', odds: '-110' });
    // up, but the home team isn't more rested: lean the under
    expect(pick(moved(219.5), { home: 1, away: 1 })).toMatchObject({ side: 'under', bet: false });
    // down from 223.5, but the Knicks are -250 (not a close game): lean the under
    expect(pick(moved(223.5), { home: 1, away: 1 })).toMatchObject({ side: 'under', bet: false });
    // down in a close game: the under
    const close = { home: { ...odds.home, moneyLine: -130 }, away: { ...odds.away, moneyLine: 110 } };
    expect(pick(moved(223.5), { home: 1, away: 1 }, close)).toMatchObject({ side: 'under', bet: true, headline: 'UNDER 221.5' });
    // no move: lean the under, graded like any pick (108-112 = 220, under 221.5)
    expect(pick(moved(221.5), { home: 3, away: 1 })).toMatchObject({ side: 'under', bet: false });
    const tickets = linePickBets(
      buildLeaguePicks({ lg: 'nba', game: game(), odds: moved(221.5), predictor: null }),
      game('post', 108, 112),
      moved(221.5),
    );
    expect(tickets.map((t) => [t.key, t.bet])).toEqual([['winner', false], ['spread', false], ['total', false]]);
    expect(tickets.find((t) => t.key === 'total').result).toBe('W');
  });

  it('NBA: the moneyline is priced at the opener', () => {
    const opened = { ...odds, home: { ...odds.home, openMoneyLine: -220, openSpreadLine: -5.5 }, away: { ...odds.away, openMoneyLine: 180, openSpreadLine: 5.5 } };
    const picks = buildLeaguePicks({ lg: 'nba', game: game(), odds: opened, predictor: null });
    const ticket = linePickBets(picks, game('post', 100, 110), opened).find((t) => t.key === 'winner');
    expect(ticket).toMatchObject({ label: 'NY ML', price: -220, result: 'W', bet: false });
  });

  it('NBA: the rest bet is made and graded at the opening line and price', () => {
    const opened = {
      ...odds,
      home: { ...odds.home, openSpreadLine: -4.5, openSpreadOdds: -105 },
      away: { ...odds.away, openSpreadLine: 4.5, openSpreadOdds: -115 },
    };
    const picks = buildLeaguePicks({ lg: 'nba', game: game(), odds: opened, predictor: null, rest: { home: 3, away: 1 }, scoring: seasoned });
    expect(picks.spread).toMatchObject({ side: 'home', bet: true, atOpen: true, headline: 'KNICKS -4.5', odds: '-105' });
    // Knicks by 5: a cover at the opener (-4.5), a loss at the close (-6.5)
    const final = game('post', 100, 105);
    const ticket = linePickBets(picks, final, opened).find((t) => t.key === 'spread');
    expect(ticket).toMatchObject({ label: 'NY -4.5', price: -105, result: 'W', bet: true });
  });

  it('rest days come from the earlier games', () => {
    const g = { date: '2026-11-10T00:00Z', home: { teamId: '1' }, away: { teamId: '2' } };
    const earlier = [
      { date: '2026-11-07T00:00Z', homeId: '1', awayId: '9' },
      { date: '2026-11-09T00:00Z', homeId: '8', awayId: '2' },
    ];
    expect(restDays(g, earlier)).toEqual({ home: 3, away: 1 });
  });

  it('grades with the shared grader once the game is final', () => {
    const final = game('post', 100, 110);
    const withOpener = { ...odds, total: { ...odds.total, openLine: 219.5 } };
    const picks = buildLeaguePicks({ lg: 'nba', game: final, odds: withOpener, predictor: null, rest: { home: 2, away: 1 } });
    expect(gradeLinePicks(picks, final, withOpener).winner).toBe('W');
    expect(linePickBets(picks, final, withOpener)).toHaveLength(3);
  });
});
