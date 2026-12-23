import { GRADES_KEYS, getStoredPicks, gradeFromPicks, graderFor, storedGradesInfo } from './modelGrading';

// what the site's database hands out (filled by the hourly job, scripts/model-picks)
const grades = { key: GRADES_KEYS.nba, league: 'nba', games: 1, grades: { 11: { winner: 'W', spread: 'L', total: 'W', bets: [] } } };
const picks = {
  key: GRADES_KEYS.nba,
  league: 'nba',
  picks: {
    21: { picks: { picks: { winner: { side: 'home' } }, lines: { homeSpread: -3 } }, updatedAt: 1700000000000, frozenAt: null },
    22: { picks: { picks: { winner: { key: 'winner', side: 'away' } }, lines: {} }, updatedAt: 1700000000000, frozenAt: 1700000100000 },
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

  test('a finished game comes from the stored grades, else is graded here from its stored picks', async () => {
    const grade = graderFor('nba');
    expect(await grade({ id: '11', status: { state: 'post' } })).toMatchObject({ winner: 'W', spread: 'L' });
    // not graded yet on the server and no score to grade from: nothing
    expect(await grade({ id: '12', status: { state: 'post' } })).toBeNull();
    // not graded yet on the server, but final with its stored picks: graded
    // here at once, the way the job will grade it (home won 110-100)
    const final = { id: '22', status: { state: 'post' }, away: { score: '100' }, home: { score: '110' } };
    expect(await grade(final)).toMatchObject({ winner: 'L' });
    // still going: never graded
    expect(await grade({ ...final, status: { state: 'in' } })).toBeNull();
    // no stored picks: nothing to grade from
    expect(await grade({ ...final, id: '23' })).toBeNull();
    expect(await storedGradesInfo('nba')).toEqual({ games: 1 });
  });

  test('picks asked for together come back from one request, frozen or not', async () => {
    const [a, b, c] = await Promise.all([getStoredPicks('nba', '21'), getStoredPicks('nba', '22'), getStoredPicks('nba', '23')]);
    expect(a).toMatchObject({ picks: { winner: { side: 'home' } }, lines: { homeSpread: -3 }, frozen: false });
    expect(b).toMatchObject({ frozen: true });
    expect(c).toBeNull();
    expect(asked.filter((u) => u.includes('/api/model-picks/'))).toHaveLength(1);
  });

  test("a postponed game (ESPN's 0-0 final) is never graded", async () => {
    const found = { picks: { total: { key: 'total', side: 'under' } }, lines: { total: { line: 8.5, overOdds: -110, underOdds: -110 } } };
    const game = { id: '9', status: { state: 'post' }, away: { score: 0 }, home: { score: 0 } };
    expect(await gradeFromPicks('mlb', { ...game, off: true }, found)).toBeNull();
    expect(await gradeFromPicks('nfl', { ...game, status: { state: 'post', completed: false } }, found)).toBeNull();
    expect(await gradeFromPicks('mlb', { ...game, home: { score: 3 } }, found)).toMatchObject({ total: 'W' });
  });
});
