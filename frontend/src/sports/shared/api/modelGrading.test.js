import { GRADES_KEYS, PREVIOUS_KEYS, getStoredPicks, gradeFromPicks, graderFor, storedGradesInfo } from './modelGrading';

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

  test('a grade says which model picked the game, and whether after the fact', async () => {
    const found = { picks: { winner: { key: 'winner', side: 'home' } }, lines: {}, model: '1.5' };
    const game = { id: '9', date: '2026-12-20T18:00Z', status: { state: 'post' }, away: { score: 1 }, home: { score: 3 } };
    const before = await gradeFromPicks('nba', game, found);
    expect(before).toMatchObject({ winner: 'W', model: '1.5' });
    expect(before.late).toBeUndefined();
    expect(await gradeFromPicks('nba', game, { ...found, late: true })).toMatchObject({ winner: 'W', model: '1.5', late: true });
  });
});

describe('until the job has regraded the season under a new rules version', () => {
  const load = async (answers) => {
    jest.resetModules();
    const asked = [];
    global.fetch = async (url) => {
      asked.push(url);
      const hit = answers.find(([part]) => url.includes(part));
      if (!hit || !hit[1]) return { ok: false, status: 500, text: async () => '' };
      return { ok: true, status: 200, text: async () => JSON.stringify(hit[1]) };
    };
    // eslint-disable-next-line global-require
    return { ...require('./modelGrading'), asked };
  };
  const q = encodeURIComponent;
  const now = GRADES_KEYS.nhl;
  const old = PREVIOUS_KEYS.nhl;
  const oldGrades = { key: old, grades: { 5: { winner: 'L', bets: [] } } };
  const oldPicks = { picks: { 5: { picks: { picks: { winner: { side: 'away' } }, lines: {} }, updatedAt: 1, frozenAt: 2 } } };

  test("the version before's grades and picks stand in", async () => {
    const m = await load([
      [`model-results/nhl?key=${q(now)}`, { key: now, grades: {} }],
      [`model-results/nhl?key=${q(old)}`, oldGrades],
      [`model-picks/nhl?key=${q(now)}`, { picks: {} }],
      [`model-picks/nhl?key=${q(old)}`, oldPicks],
    ]);
    expect(await m.graderFor('nhl')({ id: '5', status: { state: 'post' } })).toMatchObject({ winner: 'L' });
    expect(await m.getStoredPicks('nhl', '5')).toMatchObject({ picks: { winner: { side: 'away' } }, frozen: true });
  });

  test('once it has, the old ones are never asked for', async () => {
    const m = await load([
      [`model-results/nhl?key=${q(now)}`, { key: now, grades: { 5: { winner: 'W', bets: [] } } }],
      [`model-picks/nhl?key=${q(now)}`, { picks: {} }],
    ]);
    expect(await m.graderFor('nhl')({ id: '5', status: { state: 'post' } })).toMatchObject({ winner: 'W' });
    expect(await m.getStoredPicks('nhl', '6')).toBeNull();
    expect(m.asked.some((u) => u.includes(q(old)))).toBe(false);
  });

  test("a failed request doesn't bring the old ones back", async () => {
    const m = await load([[`model-results/nhl?key=${q(old)}`, oldGrades]]);
    expect(await m.graderFor('nhl')({ id: '5', status: { state: 'post' } })).toBeNull();
    expect(m.asked.some((u) => u.includes(q(old)))).toBe(false);
  });
});
