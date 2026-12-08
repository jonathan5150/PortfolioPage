import { GRADES_KEYS, getStoredPicks, graderFor, storedGradesInfo } from './modelGrading';

// what the site's database hands out (filled by the hourly job, scripts/model-picks)
const grades = { key: GRADES_KEYS.nba, league: 'nba', games: 1, grades: { 11: { winner: 'W', spread: 'L', total: 'W', bets: [] } } };
const picks = {
  key: GRADES_KEYS.nba,
  league: 'nba',
  picks: {
    21: { picks: { picks: { winner: { side: 'home' } }, lines: { homeSpread: -3 } }, updatedAt: 1700000000000, frozenAt: null },
    22: { picks: { picks: { winner: { side: 'away' } }, lines: {} }, updatedAt: 1700000000000, frozenAt: 1700000100000 },
  },
};

describe('model grading (read from the server)', () => {
  let asked;
  beforeEach(() => {
    window.localStorage.clear();
    asked = [];
    global.fetch = async (url) => {
      asked.push(url);
      const body = url.includes('/api/model-results/nba') ? grades : url.includes('/api/model-picks/nba') ? picks : null;
      return { ok: Boolean(body), status: body ? 200 : 404, text: async () => JSON.stringify(body) };
    };
  });

  test('a finished game comes from the stored grades and is never graded on the device', async () => {
    const grade = graderFor('nba');
    expect(await grade({ id: '11', status: { state: 'post' } })).toMatchObject({ winner: 'W', spread: 'L' });
    // not graded yet on the server: nothing, rather than a grade made here
    expect(await grade({ id: '12', status: { state: 'post' } })).toBeNull();
    expect(await storedGradesInfo('nba')).toEqual({ games: 1 });
  });

  test('picks asked for together come back from one request, frozen or not', async () => {
    const [a, b, c] = await Promise.all([getStoredPicks('nba', '21'), getStoredPicks('nba', '22'), getStoredPicks('nba', '23')]);
    expect(a).toMatchObject({ picks: { winner: { side: 'home' } }, lines: { homeSpread: -3 }, frozen: false });
    expect(b).toMatchObject({ frozen: true });
    expect(c).toBeNull();
    expect(asked.filter((u) => u.includes('/api/model-picks/'))).toHaveLength(1);
  });
});
