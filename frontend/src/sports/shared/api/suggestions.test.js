import { findPattern } from './suggestions';

describe('findPattern', () => {
  it('finds a repeating run and what comes next', () => {
    // over, over, under three times, newest last
    const p = findPattern('UOOUOOUOOU');
    expect(p).not.toBeNull();
    expect(p.cycle.length).toBe(3);
    expect(p.length).toBeGreaterThanOrEqual(9);
    expect(p.next).toBe('O');
  });

  it('finds an alternating run', () => {
    const p = findPattern('OUOUOUOU');
    expect(p.cycle.length).toBe(2);
    expect(p.next).toBe('O');
  });

  it('ignores straight streaks and short runs', () => {
    expect(findPattern('OOOOOOOO')).toBeNull();
    expect(findPattern('UOOUOO')).not.toBeNull();
    expect(findPattern('OUOU')).toBeNull();
    expect(findPattern('OOUUOUUUOO')).toBeNull();
  });
});
