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

  // line movement is never read (betting model 1.2): the same picks whatever the openers were
  const strip = (picks) => JSON.stringify(picks);
  const reopened = (o, ml, total) => ({
    ...o,
    home: { ...o.home, openMoneyLine: ml[0] },
    away: { ...o.away, openMoneyLine: ml[1] },
    total: { ...o.total, openLine: total },
  });

  it('MLB: the road run line with a -150 to -199 favourite and a high total; leans elsewhere; no line moves', () => {
    const mlbOdds = {
      homeSpread: -1.5,
      home: { moneyLine: -170, openMoneyLine: -168, spreadLine: -1.5, spreadOdds: 140 },
      away: { moneyLine: 150, openMoneyLine: 148, spreadLine: 1.5, spreadOdds: -160 },
      total: { line: 9.5, openLine: 9, overOdds: -105, underOdds: -115 },
    };
    const picks = buildLeaguePicks({ lg: 'mlb', game: game(), odds: mlbOdds, predictor: null });
    expect(picks.spread).toMatchObject({ side: 'away', bet: true, headline: 'BUCKS +1.5', odds: '-160' });
    expect(picks.winner).toMatchObject({ bet: false });
    expect(picks.total).toMatchObject({ side: 'under', bet: false, headline: 'UNDER 9.5', odds: '-115' });
    const moved = buildLeaguePicks({ lg: 'mlb', game: game(), odds: reopened(mlbOdds, [-120, 100], 8), predictor: null });
    expect(strip(moved)).toBe(strip(picks));
    // a low total: no bets, a lean in every market (home team, the dog's +1.5, the under)
    const low = buildLeaguePicks({ lg: 'mlb', game: game(), odds: { ...mlbOdds, total: { ...mlbOdds.total, line: 7.5, openLine: 7 } }, predictor: null });
    expect([low.winner, low.spread, low.total].map((p) => [p.side, p.bet])).toEqual([['home', false], ['away', false], ['under', false]]);
    // graded at the line at game time: the road team won 5-3 and covered +1.5; 8 runs, under 9.5
    const bets = linePickBets(picks, game('post', 5, 3), mlbOdds);
    expect(bets.find((b) => b.key === 'spread').result).toBe('W');
    expect(bets.find((b) => b.key === 'total').result).toBe('W');
  });

  it('NHL: the road +1.5 against a small home favourite; the favourite and the shorter-priced total as leans; no line moves', () => {
    const nhlOdds = {
      homeSpread: -1.5,
      home: { moneyLine: -135, openMoneyLine: -134, spreadLine: -1.5, spreadOdds: 190 },
      away: { moneyLine: 115, openMoneyLine: 114, spreadLine: 1.5, spreadOdds: -230 },
      total: { line: 6.5, openLine: 6, overOdds: -115, underOdds: -105 },
    };
    const picks = buildLeaguePicks({ lg: 'nhl', game: game(), odds: nhlOdds, predictor: null });
    expect(picks.spread).toMatchObject({ side: 'away', bet: true, headline: 'BUCKS +1.5' });
    expect(picks.winner).toMatchObject({ bet: false });
    expect(picks.total).toMatchObject({ side: 'over', bet: false, headline: 'OVER 6.5' });
    // the moneyline "moved" 6 points and the total half a goal: nothing changes
    const moved = buildLeaguePicks({ lg: 'nhl', game: game(), odds: reopened(nhlOdds, [-110, -110], 7), predictor: null });
    expect(strip(moved)).toBe(strip(picks));
    // a big home favourite: no bet; the favourite and its puck line, leans
    const big = { ...nhlOdds, home: { ...nhlOdds.home, moneyLine: -220 }, away: { ...nhlOdds.away, moneyLine: 180 } };
    const leans = buildLeaguePicks({ lg: 'nhl', game: game(), odds: big, predictor: null });
    expect(leans.winner).toMatchObject({ side: 'home', bet: false });
    expect(leans.spread).toMatchObject({ side: 'home', bet: false });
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

  it('NBA totals: our side of the opening total, a bet at 8+ points; early in the season the under', () => {
    const moved = (openLine) => ({ ...odds, total: { ...odds.total, openLine, openOverOdds: -105, openUnderOdds: -115 } });
    const pick = (total, o = moved(219.5), games = 12) =>
      buildLeaguePicks({ lg: 'nba', game: game(), odds: o, predictor: null, scoring: { total, homeGames: games, awayGames: 12 } }).total;
    // measured from the opener (219.5), not the line now (221.5)
    expect(pick(227.6)).toMatchObject({ side: 'over', bet: true, atOpen: true, headline: 'OVER 219.5', odds: '-105' });
    expect(pick(227.4)).toMatchObject({ side: 'over', bet: false, atOpen: true });
    expect(pick(210)).toMatchObject({ side: 'under', bet: true, headline: 'UNDER 219.5', odds: '-115' });
    // how far it's worth taking: 2 points worse than the opener
    expect(pick(230).summary).toContain("worth it to 221.5");
    expect(pick(208).summary).toContain("worth it to 217.5");
    // no opener kept: never a bet
    expect(pick(235, odds)).toMatchObject({ side: 'over', bet: false, atOpen: false, headline: 'OVER 221.5' });
    // a team under 10 games in: the under, a lean, whatever our number says
    expect(pick(235, moved(219.5), 9)).toMatchObject({ side: 'under', bet: false, headline: 'UNDER 219.5' });
    // graded at the opener: 108-112 = 220, over 219.5
    const over = buildLeaguePicks({ lg: 'nba', game: game(), odds: moved(219.5), predictor: null, scoring: { total: 230, homeGames: 12, awayGames: 12 } });
    expect(linePickBets(over, game('post', 108, 112), moved(219.5)).find((t) => t.key === 'total')).toMatchObject({ label: 'OVER 219.5', price: -105, result: 'W', bet: true });
    // graded like any pick (108-112 = 220, under 221.5)
    const tickets = linePickBets(
      buildLeaguePicks({ lg: 'nba', game: game(), odds: moved(221.5), predictor: null }),
      game('post', 108, 112),
      moved(221.5),
    );
    expect(tickets.map((t) => [t.key, t.bet])).toEqual([['winner', false], ['spread', false], ['total', false]]);
    expect(tickets.find((t) => t.key === 'total').result).toBe('W');
  });

  describe('model 1.5: how the teams have been playing', () => {
    const f = (home, away, scoring = 0) => ({ home: { lastMargin: null, lastOpponent: null, shotEdge: 0, ...home }, away: { lastMargin: null, lastOpponent: null, shotEdge: 0, ...away }, scoring });
    const teams = { ...game(), home: { ...game().home, teamId: 'H' }, away: { ...game().away, teamId: 'A' } };

    it('NBA: an underdog off a 15+ point win; the points against a big favourite', () => {
      const pick = (form, o = opening, rest = null) => buildLeaguePicks({ lg: 'nba', game: teams, odds: o, predictor: null, rest, scoring: seasoned, form });
      const hot = pick(f({}, { lastMargin: 15 }));
      expect(hot.winner).toMatchObject({ side: 'away', bet: true, upset: true, odds: 'ML +205' });
      expect(hot.spread).toMatchObject({ side: 'away', bet: false });
      expect(pick(f({}, { lastMargin: 14 })).winner).toMatchObject({ side: 'home', bet: false });
      // rest comes first
      expect(pick(f({}, { lastMargin: 30 }), opening, { home: 4, away: 1 }).winner).toMatchObject({ side: 'home', bet: true });
      // a -250 favourite wins too rarely by less than the spread; a -600 one often does
      expect(pick(f({}, {})).spread.side).toBe('home');
      const big = { ...opening, home: { ...opening.home, openMoneyLine: -600, openSpreadLine: -12.5 }, away: { ...opening.away, openMoneyLine: 430, openSpreadLine: 12.5 } };
      const points = pick(f({}, {}), big);
      expect(points.winner.side).toBe('home');
      expect(points.spread).toMatchObject({ side: 'away', bet: false, headline: 'BUCKS +12.5' });
    });

    const nhl = (h, a, over = -110, under = -110) => ({ homeSpread: h <= a ? -1.5 : 1.5, home: { moneyLine: h, spreadLine: h <= a ? -1.5 : 1.5, spreadOdds: 150 }, away: { moneyLine: a, spreadLine: h <= a ? 1.5 : -1.5, spreadOdds: -180 }, total: { line: 6.5, overOdds: over, underOdds: under } });
    it('NHL: the puck line by shots, a clear favourite or the road team, and the total by price', () => {
      const pick = (form, o) => buildLeaguePicks({ lg: 'nhl', game: teams, odds: o, predictor: null, form });
      const big = nhl(-220, 180);
      expect(pick(f({ shotEdge: 3 }, { shotEdge: -1 }), big).spread).toMatchObject({ side: 'home', bet: false });
      expect(pick(f({ shotEdge: 2 }, { shotEdge: 0 }), big).spread).toMatchObject({ side: 'away' });
      expect(pick(f({}, {}), big).winner.side).toBe('home');
      // a close game: the road team, and with a short home favourite the road +1.5 is still the bet
      const close = pick(f({}, {}), nhl(-125, 105));
      expect(close.winner.side).toBe('away');
      expect(close.spread).toMatchObject({ side: 'away', bet: true });
      expect(pick(f({}, {}), nhl(-220, 180, -120, 100)).total.side).toBe('over');
      expect(pick(f({}, {}), nhl(-220, 180, 105, -125)).total.side).toBe('under');
      expect(pick(f({}, {}), nhl(-220, 180, 125, -150)).total.side).toBe('over');
    });

    it('MLB: scoring, the last game and the series', () => {
      const o = { homeSpread: -1.5, home: { moneyLine: -130, spreadLine: -1.5, spreadOdds: 160 }, away: { moneyLine: 110, spreadLine: 1.5, spreadOdds: -190 }, total: { line: 8, overOdds: -110, underOdds: -110 } };
      const pick = (form) => buildLeaguePicks({ lg: 'mlb', game: teams, odds: o, predictor: null, form });
      const sides = (p) => [p.winner.side, p.spread.side, p.total.side];
      expect(sides(pick(f({ lastMargin: 2 }, {}, 8)))).toEqual(['away', 'away', 'over']); // a new series: the dog, +1.5, over
      expect(sides(pick(f({ lastMargin: -3 }, {}, 8)))).toEqual(['home', 'home', 'over']); // the favourite off a loss
      expect(sides(pick(f({ lastMargin: -3, lastOpponent: 'A' }, {}, 9)))[0]).toBe('away'); // high scoring, just lost to them
      expect(pick(f({ lastMargin: -3, lastOpponent: 'A' }, {}, 9)).total.side).toBe('under');
      expect(pick(f({ lastMargin: 3, lastOpponent: 'A' }, {}, 7)).total.side).toBe('over');
      expect(pick(f({ lastMargin: 3, lastOpponent: 'A' }, {}, 9)).total.side).toBe('under');
      // no form yet: the old leans
      expect(sides(pick(null))).toEqual(['home', 'away', 'under'].map((x, k) => (k === 1 ? sides(pick(null))[1] : x)));
    });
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
