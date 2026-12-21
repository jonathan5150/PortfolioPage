import { historyRows, modelRows, rowCounts } from './gameReasons';

// a team's finished games from its side: margin, against the spread, over/under
const r = (margin, ats, ou, { home = true, fav = true } = {}) => ({ margin, ats, ou, home, fav });

const game = { home: { team: { abbreviation: 'BOS' } }, away: { team: { abbreviation: 'NY' } } };
const odds = {
  homeSpread: -5.5,
  home: { moneyLine: -220, spreadLine: -5.5, openSpreadLine: -3.5 },
  away: { moneyLine: 180, spreadLine: 5.5, openSpreadLine: 3.5 },
  total: { line: 220.5, openLine: 218.5 },
};
const facts = {
  // BOS (home) has won 5 of the last 6 meetings and covered 4 of 6; 5 of 6 went over
  h2h: [r(5, 2, 3), r(-4, -3, -2), r(8, 4, 6), r(10, 7, 1), r(3, -1, 5), r(12, 9, 4)],
  home: {
    abbr: 'BOS',
    seasonGames: 20,
    restDays: 3,
    // 8-2 straight up and 7-3 against the spread in the last 10; favourites every time
    results: [...Array(10)].map(() => r(-3, -2, 2)).concat([...Array(8)].map(() => r(6, 3, -4)), [r(-2, -4, 3), r(-1, -1, 2)]),
  },
  away: { abbr: 'NY', seasonGames: 20, restDays: 1, results: [...Array(20)].map((_, i) => r(i % 2 ? 2 : -2, i % 2 ? 1 : -1, 1, { home: false, fav: false })) },
  out: { away: [{ name: 'J. Brunson', what: 'top scorer' }] },
};

describe('reason rows', () => {
  test('a winner pick: head to head, rest, injuries and the line move, green when they back it', () => {
    const rows = historyRows('nba', game, facts, 'winner', 'home', odds);
    const cats = rows.map((x) => x.cat);
    expect(rows[0]).toMatchObject({ cat: 'VS NY', tone: 'for' });
    expect(rows[0].text).toMatch(/^BOS 5-1 in the last 6 meetings/);
    expect(cats).toContain('REST');
    expect(rows.find((x) => x.cat === 'REST')).toMatchObject({ text: 'NY on a back-to-back, BOS 2 days off', tone: 'for' });
    expect(rows.find((x) => x.cat === 'INJURIES')).toMatchObject({ tone: 'for' });
    expect(rows.length).toBeLessThanOrEqual(6);
  });

  test('the same rows turn red for the other side', () => {
    const rows = historyRows('nba', game, facts, 'winner', 'away', odds);
    expect(rows.find((x) => x.cat === 'VS BOS')).toMatchObject({ tone: 'against' });
    expect(rows.find((x) => x.cat === 'REST')).toMatchObject({ tone: 'against' });
    expect(rowCounts(rows).against).toBeGreaterThan(rowCounts(rows).for);
  });

  test("a record that doesn't lean far enough isn't a reason", () => {
    const flat = { ...facts, h2h: [r(1, 1, 1), r(-1, -1, -1), r(1, 1, 1), r(-1, -1, -1)] };
    expect(historyRows('nba', game, flat, 'spread', 'home', odds).some((x) => x.cat === 'VS NY')).toBe(false);
  });

  test('a total: the meetings went over; the line moved up, but line moves are never a reason', () => {
    const rows = historyRows('nba', game, facts, 'total', 'over', odds);
    expect(rows.find((x) => x.cat === 'NY @ BOS')).toMatchObject({ tone: 'for' });
    expect(rows.some((x) => x.cat === 'LINE MOVE')).toBe(false);
    // nor on the spread (opened 3.5, now 5.5) or the winner
    ['spread', 'winner'].forEach((m) => expect(historyRows('nba', game, facts, m, 'home', odds).some((x) => x.cat === 'LINE MOVE')).toBe(false));
    // NY's games all went over
    expect(rows.find((x) => x.text.startsWith('NY games'))).toMatchObject({ tone: 'for' });
  });

  test("the model's own rows: SPOT for a backtested rule, BASIS otherwise", () => {
    expect(modelRows({ key: 'spread', side: 'home', bet: true, basis: 'Rested side' }, odds)[0]).toMatchObject({ cat: 'SPOT', tone: 'for' });
    expect(modelRows({ key: 'spread', side: 'home', bet: false, basis: 'Road team' }, odds)[0]).toMatchObject({ cat: 'BASIS', tone: null });
  });
});
