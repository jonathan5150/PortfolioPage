import { PLAYER_STATS, parsePropBets, groupPropBets, propsFromPairs, propOfPairs, rungsFor } from './playerProps';

const item = (athlete, type, target, price) => ({
  athlete: { $ref: `http://sports.core.api.espn.com/v2/sports/basketball/leagues/nba/athletes/${athlete}?lang=en` },
  type: { id: type },
  ...(target === undefined ? {} : { current: { target: { value: target } } }),
  odds: { american: { value: price } },
});

const ITEMS = [
  item(1, '1', 24.5, '-115'),
  item(1, '1', 24.5, 'EVEN'),
  item(1, '230', '1+', '+150'),
  item(1, '230', '2+', '+600'),
  item(2, '999', undefined, '+300'),
];

describe('player prop lines', () => {
  it('reads over/unders, milestones and yes/no markets', () => {
    expect(parsePropBets(ITEMS)).toEqual({
      1: {
        1: { line: 24.5, over: -115, under: 100 },
        230: { line: 0.5, atLeast: 1, over: 150, under: null, milestone: true, rungs: [[1, 150], [2, 600]] },
      },
      2: { 999: { line: 0.5, atLeast: 1, over: 300, under: null } },
    });
  });

  it('reads stored lines (as the hourly job keeps them) the same way', () => {
    const stored = JSON.parse(JSON.stringify(groupPropBets(ITEMS)));
    expect(stored['1']['1']).toEqual([
      [24.5, -115],
      [24.5, 100],
    ]);
    const parsed = parsePropBets(ITEMS);
    Object.keys(stored).forEach((athlete) => expect(propsFromPairs(stored[athlete])).toEqual(parsed[athlete]));
  });

  it("a player's ladder for a stat, lowest rung first (NBA only)", () => {
    const props = parsePropBets([item(7, '218', '20+', '+140'), item(7, '218', '10+', '-900'), item(7, '218', '15+', '-240')]);
    const pts = PLAYER_STATS.nba.find((x) => x.key === 'pts');
    expect(rungsFor(props, 7, pts)).toEqual([[10, -900], [15, -240], [20, 140]]);
    expect(rungsFor(props, 8, pts)).toEqual([]);
    expect(rungsFor(props, 7, PLAYER_STATS.nhl[0])).toEqual([]);
  });

  it('marks an opening line', () => {
    expect(
      propOfPairs([
        [19.5, -103, 1],
        [19.5, -117, 1],
      ]),
    ).toEqual({ line: 19.5, over: -103, under: -117, opening: true });
  });
});
