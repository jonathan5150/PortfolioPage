import { betFilters, inScope } from './modelFilters';

describe('model filters', () => {
  test('the markets', () => {
    expect(betFilters('Spread').map((o) => o.key)).toEqual(['all', 'winner', 'spread', 'total']);
  });

  test('every pick counts (betting model 1.1: no BETS ONLY)', () => {
    const bets = [
      { key: 'spread', bet: true },
      { key: 'total', bet: false },
      { key: 'winner', bet: true },
    ];
    expect(inScope(bets)).toHaveLength(3);
    expect(inScope(undefined)).toEqual([]);
  });
});
