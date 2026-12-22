import { legsOfGame, propLeg, tdLeg, teamGameLegs } from './parlayLegs';

const game = {
  id: '401',
  status: { state: 'pre' },
  away: { team: { abbreviation: 'DET' } },
  home: { team: { abbreviation: 'OKC' } },
};
const player = { id: 7, name: 'Isaiah Joe', position: 'G', teamSide: 'home' };
const stat = { key: '3pm', label: '3-POINTERS MADE' };

describe('held legs (DATA > PARLAY > USER)', () => {
  test("a player's line: each side its own leg, one market, graded by what it carries", () => {
    const prop = { line: 2.5, over: -170, under: 130 };
    const over = propLeg('nba', game, player, stat, prop, 'over');
    const under = propLeg('nba', game, player, stat, prop, 'under');
    expect(over).toMatchObject({
      id: 'nba:401:prop:7:3pm:over',
      market: 'nba:401:prop:7:3pm',
      gameId: 'nba:401',
      matchup: 'NBA · DET @ OKC',
      label: 'Isaiah Joe Over 2.5',
      detail: '3-POINTERS MADE',
      odds: -170,
      bet: { kind: 'prop', playerId: '7', statKey: '3pm', side: 'over', line: 2.5, atLeast: null, teamSide: 'home' },
    });
    expect(under.market).toBe(over.market);
    expect(under.odds).toBe(130);
    expect(propLeg('nba', game, player, stat, { atLeast: 1, over: 300 }, 'over').label).toBe('Isaiah Joe 1+');
    expect(propLeg('nba', game, player, stat, null)).toBeNull();
  });

  test('an anytime TD and the game lines carry what they are', () => {
    expect(tdLeg(game, player, 150)).toMatchObject({ gameId: 'nfl:401', odds: 150, bet: { kind: 'td', statKey: 'td', side: 'over' } });
    const lines = teamGameLegs('nba', game, {
      home: { moneyLine: -150, spreadLine: -3.5, spreadOdds: -110 },
      total: { line: 224.5, overOdds: -110, underOdds: -110 },
    });
    expect(lines.ml('home').bet).toEqual({ kind: 'ml', side: 'home' });
    expect(lines.spread('home').bet).toEqual({ kind: 'spread', side: 'home', line: -3.5 });
    expect(lines.total('under').bet).toEqual({ kind: 'total', side: 'under', line: 224.5 });
  });

  test("a game's held legs, whichever way its id was written", () => {
    const legs = [{ gameId: 'nba:401' }, { gameId: '401' }, { gameId: 'nba:402' }, { gameId: 'nfl:401x' }];
    expect(legsOfGame(legs, 'nba', game)).toHaveLength(2);
  });
});
