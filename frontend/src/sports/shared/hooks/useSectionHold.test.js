import { keepSections } from './useSectionHold';

describe('keepSections', () => {
  test('keeps every section as it was when one with games stays open', () => {
    // LIVE open, FINISHED shut; another live game keeps LIVE
    const next = keepSections(new Set(['post', 'pre']), [{ from: 'in', to: 'post' }], ['post', 'in', 'pre']);
    expect([...next].sort()).toEqual(['post', 'pre']);
  });

  test('opens the new section when no section with games would be open', () => {
    // the last live game finished: LIVE goes, FINISHED and UPCOMING were shut
    const next = keepSections(new Set(['post', 'pre']), [{ from: 'in', to: 'post' }], ['post', 'pre']);
    expect([...next]).toEqual(['pre']);
  });

  test('a section that only now appears is open unless it was shut before', () => {
    // the first finished game of the day: FINISHED wasn't there, so isn't in the shut set
    const next = keepSections(new Set(['pre']), [{ from: 'in', to: 'post' }], ['post', 'pre']);
    expect(next.has('post')).toBe(false);
  });
});
