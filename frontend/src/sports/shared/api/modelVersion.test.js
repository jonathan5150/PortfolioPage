import { MODEL_HISTORY, MODEL_VERSION, isOlderModel, modelOf, olderModelLabel } from './modelVersion';
import { splitMakesSense, splitMiddle, splitMover } from './picks';

describe('betting model versions', () => {
  test('the current version is the last in the history', () => {
    expect(MODEL_HISTORY[MODEL_HISTORY.length - 1].version).toBe(MODEL_VERSION);
  });

  test('picks with no stamp are 1.0; older ones get the tag', () => {
    expect(modelOf({ picks: {} })).toBe('1.0');
    expect(isOlderModel({ picks: {} })).toBe(true);
    expect(isOlderModel({ model: MODEL_VERSION })).toBe(false);
    expect(isOlderModel(null)).toBe(false);
    expect(olderModelLabel({})).toBe(`BETTING MODEL 1.0 (NOW ${MODEL_VERSION})`);
    expect(olderModelLabel({ model: MODEL_VERSION })).toBeNull();
    // numbers compare as numbers: 1.10 is newer than 1.9
    expect(isOlderModel({ model: '1.10' })).toBe(false);
  });
});

describe('one team or the other', () => {
  const game = (homeMl, awayMl, homeLine) => ({
    homeSpread: homeLine,
    home: { moneyLine: homeMl, spreadLine: homeLine, spreadOdds: -110 },
    away: { moneyLine: awayMl, spreadLine: -homeLine, spreadOdds: -110 },
  });

  test('a team to win and the other +3: too unlikely together', () => {
    const odds = game(-150, 130, -3);
    expect(splitMiddle('home', 'away', odds)).toBeLessThan(0.2);
    expect(splitMakesSense({ side: 'home' }, { side: 'away' }, odds)).toBe(false);
  });

  test('a heavy favourite to win and the underdog +10.5: kept', () => {
    const odds = game(-500, 375, -10.5);
    expect(splitMiddle('home', 'away', odds)).toBeGreaterThan(0.3);
    expect(splitMakesSense({ side: 'home' }, { side: 'away' }, odds)).toBe(true);
  });

  test("the underdog to win with the favourite's spread can never both come in", () => {
    const odds = game(-500, 375, -10.5);
    expect(splitMakesSense({ side: 'away' }, { side: 'home' }, odds)).toBe(false);
    expect(splitMakesSense({ side: 'home' }, { side: 'home' }, odds)).toBe(true);
  });

  test('the weaker pick follows the stronger one; even: the spread follows the winner', () => {
    expect(splitMover({ bet: true }, { bet: false })).toBe('spread');
    expect(splitMover({ bet: false }, { bet: true })).toBe('winner');
    expect(splitMover({ bet: false }, { bet: false, firm: true })).toBe('winner');
    expect(splitMover({ bet: false, firm: true }, { bet: false })).toBe('spread');
    expect(splitMover({ bet: false }, { bet: false })).toBe('spread');
  });
});

describe('grading follows the picked team', () => {
  // picked with OTT at home; ESPN then listed OTT as the road team (neutral site)
  const { gradeLinePick } = require('./picks');
  const game = {
    status: { state: 'post' },
    away: { score: 5, team: { abbreviation: 'OTT' } },
    home: { score: 2, team: { abbreviation: 'CHI' } },
  };
  const odds = { home: { spreadLine: -1.5 }, away: { spreadLine: 1.5 }, total: { line: 5.5 } };
  test('a swapped game still grades the team that was picked', () => {
    expect(gradeLinePick({ key: 'winner', side: 'home', pickAbbr: 'OTT' }, game, odds)).toBe('W');
    expect(gradeLinePick({ key: 'spread', side: 'home', pickAbbr: 'OTT' }, game, odds)).toBe('W');
    expect(gradeLinePick({ key: 'winner', side: 'home', pickAbbr: 'CHI' }, game, odds)).toBe('L');
  });
});
