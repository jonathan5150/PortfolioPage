import { homeChance, nhlWinChances } from './nhlWinChance';

describe('NHL win chance estimate', () => {
  test('a level game is the pregame split; a lead late is nearly safe', () => {
    expect(homeChance(0, 1, 0.5)).toBeCloseTo(0.5, 3);
    expect(homeChance(1, 10 / 60, 0.5)).toBeGreaterThan(0.8);
    expect(homeChance(2, 5 / 60, 0.5)).toBeGreaterThan(0.97);
    expect(homeChance(-1, 0, 0.5)).toBe(0);
  });

  test('starts at the market, jumps with goals and ends at the result', () => {
    const play = (period, clock, extra = {}) => ({ period: { number: period }, clock: { displayValue: clock }, ...extra });
    const json = {
      header: {
        competitions: [
          {
            status: { type: { state: 'post' } },
            competitors: [
              { homeAway: 'home', id: '1', winner: true },
              { homeAway: 'away', id: '5', winner: false },
            ],
          },
        ],
      },
      pickcenter: [{ homeTeamOdds: { moneyLine: -150 }, awayTeamOdds: { moneyLine: 130 } }],
      plays: [play(1, '0:00'), play(2, '5:00', { scoringPlay: true, team: { id: '1' } }), play(3, '20:00')],
    };
    const out = nhlWinChances(json);
    expect(out[0].t).toBe(0);
    expect(out[0].home).toBeGreaterThan(0.55); // the home favourite
    const before = out.filter((p) => p.t <= 25 / 60);
    // the goal at 25:00 (2nd period, 5:00) lifts the line
    expect(before[before.length - 1].home).toBeGreaterThan(before[before.length - 3].home);
    expect(out[out.length - 1]).toEqual({ t: 1, home: 1 });
  });
});
