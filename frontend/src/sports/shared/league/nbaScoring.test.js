import { fitScoring, projectTotal, withoutLuck } from './nbaScoring';

const game = (homeId, awayId, hs, as) => ({ homeId, awayId, home: { score: hs }, away: { score: as } });

describe('NBA scoring ratings', () => {
  test('a high-scoring team and a leaky defence project a higher total', () => {
    const games = [];
    for (let i = 0; i < 12; i += 1) {
      games.push(game('A', 'B', 130, 125)); // A and B: lots of points
      games.push(game('C', 'D', 100, 98)); // C and D: few
      games.push(game('B', 'C', 120, 104));
      games.push(game('D', 'A', 108, 126));
    }
    const fit = fitScoring(games, null);
    const high = projectTotal(fit, 'A', 'B');
    const low = projectTotal(fit, 'C', 'D');
    expect(high).toBeGreaterThan(low + 20);
    expect(projectTotal(fit, 'A', 'Z')).toBeNull();
  });

  test("with no games yet, a team's projection is half of last season's rating", () => {
    const prior = { teams: { A: [6, 0], B: [4, 0] } };
    const fit = fitScoring([], prior);
    // mu ~110 a side; A and B score 3 and 2 above it
    expect(projectTotal(fit, 'A', 'B')).toBeCloseTo(225, 0);
  });

  test('shooting luck comes out of the scores: a hot night counts for less, bad free throws for more', () => {
    const side = (score, tpm, ftm) => ({ score, shots: { tpm, tpa: 40, ftm, fta: 20 } });
    const g = { date: '2026-10-21', homeId: 'A', awayId: 'B', home: side(130, 22, 15.6), away: side(100, 14.4, 11.6) };
    const [out] = withoutLuck([g]);
    // 22 of 40 threes against 36%: 7.6 more than usual, 22.8 points; three quarters of them out
    expect(out.home.points).toBeCloseTo(130 - 0.75 * 22.8, 5);
    // an average night from three, 4 free throws short of 78%: 3 points back
    expect(out.away.points).toBeCloseTo(103, 5);
    expect(out.home.score).toBe(130);
    // no shots kept: the score as it was, and the fit still reads it
    const plain = withoutLuck([{ ...g, home: { score: 130 }, away: { score: 100 } }]);
    expect(plain[0].home.points).toBeUndefined();
    expect(projectTotal(fitScoring(plain, null), 'A', 'B')).toBeGreaterThan(projectTotal(fitScoring([out], null), 'A', 'B'));
  });
});
