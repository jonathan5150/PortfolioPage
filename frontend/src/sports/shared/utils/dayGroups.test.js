import { groupByDay } from './dayGroups';

const at = (iso, extra = {}) => ({ id: iso, date: iso, status: { state: 'pre', ...extra } });

describe('groupByDay', () => {
  // local times so the test doesn't depend on the machine's time zone
  const local = (d, h, m) => new Date(2026, 10, d, h, m).toISOString();

  it('puts every game of a day in one group, each start time inside it', () => {
    const days = groupByDay([at(local(15, 15, 25)), at(local(15, 8, 30)), at(local(15, 12, 0)), at(local(16, 19, 15))]);
    expect(days).toHaveLength(2);
    expect(days[0].label).toMatch(/^SUN 11\/15$/);
    expect(days[0].slots.map((s) => s.games.length)).toEqual([1, 1, 1]);
    expect(days[1].label).toMatch(/^MON 11\/16$/);
  });

  it('groups only games starting at the same time', () => {
    const days = groupByDay([at(local(15, 19, 0)), at(local(15, 19, 30)), at(local(15, 19, 0))]);
    expect(days[0].slots.map((s) => s.games.length)).toEqual([2, 1]);
    expect(days[0].slots[0].label).toMatch(/^7:00\s?PM$/);
  });

  it('with byHour, groups games starting in the same hour under one time label', () => {
    const days = groupByDay([
      at(local(15, 12, 0)),
      at(local(15, 15, 5)),
      at(local(15, 12, 0)),
      at(local(15, 15, 25)),
      at(local(15, 15, 25)),
      at(local(15, 16, 0)),
    ], { byHour: true });
    expect(days[0].slots.map((s) => s.games.length)).toEqual([2, 3, 1]);
    expect(days[0].slots[0].label).toMatch(/^12:00\s?PM$/);
    expect(days[0].slots[1].label).toMatch(/^3:05\s?PM \/ 3:25\s?PM$/);
  });

  it('shows the first and last time when an hour has three or more', () => {
    const days = groupByDay([at(local(15, 18, 5)), at(local(15, 18, 10)), at(local(15, 18, 40))], { byHour: true });
    expect(days[0].slots).toHaveLength(1);
    expect(days[0].slots[0].label).toMatch(/^6:05\s?PM – 6:40\s?PM$/);
  });

  it('keeps postponed games apart', () => {
    const days = groupByDay([at(local(15, 13, 0), { isPostponed: true, shortDetail: 'Postponed' }), at(local(15, 13, 0))]);
    expect(days.map((d) => d.label)).toEqual(['SUN 11/15', 'Postponed']);
  });
});
