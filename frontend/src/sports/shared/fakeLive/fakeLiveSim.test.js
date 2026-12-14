// played from kickoff here (the page starts each game three quarters in)
import { FAKE_LIVE_SPORTS, cycleMsFor, fakeGameAt, liveMsFor, timelineFor } from './fakeLiveSim';

const FROM_START = { from: 0 };

const team = (abbreviation) => ({ abbreviation, name: abbreviation, logo: '' });
const baseGame = (id) => ({
  id,
  date: '2026-12-13T18:00:00Z',
  status: { state: 'post', name: 'STATUS_FINAL', period: 4, displayClock: '0:00', isHalftime: false },
  away: { teamId: '1', team: team('AWY'), score: 20, linescores: [7, 7, 3, 3], winner: false, leaders: [] },
  home: { teamId: '2', team: team('HME'), score: 24, linescores: [7, 7, 7, 3], winner: true, leaders: [] },
});
const sum = (list) => list.reduce((n, v) => n + v, 0);

describe('fake live game', () => {
  FAKE_LIVE_SPORTS.forEach((lg) => {
    describe(`${lg}`, () => {
      const game = baseGame(`g-${lg}`);

      it('plays out the same way each time, ending with a winner', () => {
        const a = timelineFor(lg, game, 0);
        expect(a.length).toBeGreaterThan(20);
        const last = a[a.length - 1];
        expect(last.score.away).not.toBe(last.score.home);
        expect(sum(last.lines.away)).toBe(last.score.away);
        expect(sum(last.lines.home)).toBe(last.score.home);
        // plays in order, on the game's own clock
        a.forEach((e, i) => {
          expect(e.t).toBeGreaterThanOrEqual(0);
          expect(e.t).toBeLessThanOrEqual(1);
          expect(e.t).toBeGreaterThanOrEqual(i ? a[i - 1].t : 0);
        });
      });

      it('is live during the run, with the score adding up, then final', () => {
        const LIVE_MS = liveMsFor(lg, game);
        // about a real game's length
        expect(LIVE_MS).toBeGreaterThan(70 * 60 * 1000);
        expect(LIVE_MS).toBeLessThan(200 * 60 * 1000);
        [1000, LIVE_MS / 3, LIVE_MS / 2, LIVE_MS - 1000].forEach((ms) => {
          const g = fakeGameAt(lg, game, ms, FROM_START);
          expect(g.status.state).toBe('in');
          expect(g.id).toBe(game.id);
          expect(g.fake.real).toBe(game);
          expect(sum(g.away.linescores)).toBe(g.away.score);
          expect(sum(g.home.linescores)).toBe(g.home.score);
          expect(g.away.winner || g.home.winner).toBe(false);
          expect(g.situation?.lastPlay).toBeTruthy();
        });
        const end = fakeGameAt(lg, game, LIVE_MS + 1000, FROM_START);
        expect(end.status.state).toBe('post');
        expect(end.situation).toBeNull();
        expect(end.away.winner).toBe(end.away.score > end.home.score);
        expect(end.home.winner).toBe(end.home.score > end.away.score);
        // its win chances end on the winner
        const chances = end.fake.summary.winChances;
        expect(chances[chances.length - 1].home).toBe(end.home.winner ? 1 : 0);
      });

      it('starts a new game after the final', () => {
        const next = fakeGameAt(lg, game, cycleMsFor(lg, game) + 500, FROM_START);
        expect(next.status.state).toBe('in');
        expect(next.away.score + next.home.score).toBeLessThanOrEqual(3);
      });
    });
  });

  it('runs the clock no faster than real time, stopping it, with breaks', () => {
    ['nfl', 'nba', 'nhl'].forEach((lg) => {
      const game = baseGame(`clock-${lg}`);
      const secondsOf = (g) => {
        const [m, sec] = g.status.displayClock.split(':').map(Number);
        return g.status.period * 10000 - (m * 60 + sec);
      };
      const names = new Set();
      // how far the clock ran in each 10 seconds (within a period), and
      // whether the period ever went back
      const ran = [];
      let backwards = false;
      let last = null;
      for (let ms = 0; ms < liveMsFor(lg, game); ms += 10000) {
        const g = fakeGameAt(lg, game, ms, FROM_START);
        names.add(g.status.name);
        if (last && last.status.period === g.status.period) ran.push(secondsOf(g) - secondsOf(last));
        if (last && g.status.period < last.status.period) backwards = true;
        last = g;
      }
      expect(backwards).toBe(false);
      expect(Math.min(...ran)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...ran)).toBeLessThanOrEqual(11);
      // the clock stops a good part of the time, and the breaks show
      expect(ran.filter((n) => n === 0).length).toBeGreaterThan(50);
      expect(names.has('STATUS_END_PERIOD')).toBe(true);
      expect(names.has('STATUS_HALFTIME')).toBe(lg !== 'nhl');
    });
  });

  it('gives the NFL a real down and spot between scores', () => {
    const events = timelineFor('nfl', baseGame('downs'), 0);
    events.forEach((e) => {
      const { down, distance, yardLine } = e.situation;
      expect([-1, 1, 2, 3, 4]).toContain(down);
      // a real down has yards to go
      expect(down < 0 || distance > 0).toBe(true);
      expect(yardLine).toBeGreaterThanOrEqual(0);
      expect(yardLine).toBeLessThanOrEqual(100);
    });
  });

  it('leaves an unknown sport alone', () => {
    const game = baseGame('ufc');
    expect(fakeGameAt('ufc', game, 1000, FROM_START)).toBe(game);
  });

  it('starts each game about three quarters of the way through', () => {
    const game = baseGame('late');
    const g = fakeGameAt('nfl', game, 1000);
    expect(g.status.state).toBe('in');
    expect(g.status.period).toBeGreaterThanOrEqual(3);
    expect(g.away.score + g.home.score).toBeGreaterThan(0);
    // it ends a quarter of a game later, then the next one starts late too
    const end = fakeGameAt('nfl', game, liveMsFor('nfl', game) * 0.25 + 1000);
    expect(end.status.state).toBe('post');
  });
});
