import { buildForm, formBefore } from './teamForm';

const g = (date, homeId, awayId, h, a, extra = {}) => ({ date, homeId, awayId, home: { score: h, ...extra.home }, away: { score: a, ...extra.away } });
const next = (date, home, away) => ({ date, home: { teamId: home }, away: { teamId: away } });

describe('team form', () => {
  const games = [
    g('2026-10-10T00:00Z', 'A', 'B', 5, 2, { home: { saves: 20 }, away: { saves: 30 } }), // A: 35 shots to 22
    g('2026-10-12T00:00Z', 'B', 'A', 4, 1, { home: { saves: 25 }, away: { saves: 25 } }), // B: 29 shots to 26
    g('2026-10-13T00:00Z', 'A', 'C', 0, 0), // postponed: ESPN's 0-0
  ];
  const form = buildForm(games);

  test('last game, who it was against, and shots, from finished games only', () => {
    const f = formBefore('nhl', form, next('2026-10-14T00:00Z', 'A', 'B'));
    expect(f.home).toMatchObject({ games: 2, lastMargin: -3, lastOpponent: 'B' });
    // 13 more shots, then 3 fewer, pulled toward even by 10 games
    expect(f.home.shotEdge).toBeCloseTo((13 - 3) / 12, 5);
    expect(f.away.shotEdge).toBeCloseTo((-13 + 3) / 12, 5);
    expect(formBefore('nhl', form, next('2026-10-14T00:00Z', 'Z', 'B')).home).toMatchObject({ games: 0, lastMargin: null, lastOpponent: null });
  });

  test('nothing from the game itself, later games, or one still being played', () => {
    expect(formBefore('nhl', form, next('2026-10-12T00:00Z', 'B', 'A')).home).toMatchObject({ games: 1, lastMargin: -3 });
    expect(formBefore('nhl', form, next('2026-10-10T02:00Z', 'C', 'A')).away.games).toBe(0);
  });

  test('scoring averages start at the league and move toward the team', () => {
    const early = formBefore('mlb', buildForm([]), next('2026-04-01T00:00Z', 'A', 'B'));
    expect(early.scoring).toBeCloseTo(2 * 4.45, 5);
    const high = buildForm(Array.from({ length: 40 }, (_, i) => g(new Date(Date.UTC(2026, 3, 1 + i)).toISOString(), 'A', 'B', 9, 8)));
    expect(formBefore('mlb', high, next('2026-06-01T00:00Z', 'A', 'B')).scoring).toBeGreaterThan(13);
  });
});
