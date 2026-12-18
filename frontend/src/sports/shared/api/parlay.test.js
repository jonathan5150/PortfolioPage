import {
  americanOdds,
  buildParlay,
  canRemove,
  decimalOdds,
  legReasons,
  longshotsOf,
  meetsMinimum,
  nflConflict,
  parlaySummary,
  slipDecimal,
  surname,
  swapLeg,
  tdAngles,
  dueOf,
} from './parlay';
import { pregameFromItems } from './playerProps';

describe('parlay', () => {
  test('odds combine as decimals and come back American', () => {
    expect(decimalOdds(-110)).toBeCloseTo(1.909, 3);
    expect(decimalOdds(150)).toBe(2.5);
    expect(americanOdds(2.5)).toBe(150);
    expect(americanOdds(1.5)).toBe(-200);
    // four -110 legs pay about +1228
    const legs = [1, 2, 3, 4].map((i) => ({ key: String(i), price: -110, p: 0.6 }));
    const sum = parlaySummary(legs, () => null, false);
    expect(sum.odds).toBeGreaterThanOrEqual(1227);
    expect(sum.odds).toBeLessThanOrEqual(1229);
    expect(sum.chance).toBeCloseTo(0.1296, 4);
    expect(sum.status).toBeNull();
  });

  test('a lost leg loses it, a did-not-play leg drops out of the price', () => {
    const legs = [
      { key: 'a', price: -110, p: 0.6 },
      { key: 'b', price: 150, p: 0.45 },
      { key: 'c', price: -200, p: 0.7 },
    ];
    const results = { a: 'won', b: 'dnp', c: 'won' };
    const won = parlaySummary(legs, (l) => results[l.key], true);
    expect(won.status).toBe('won');
    expect(won.counts).toEqual({ won: 2, lost: 0, dnp: 1, of: 2 });
    expect(won.odds).toBe(americanOdds(decimalOdds(-110) * decimalOdds(-200)));
    expect(parlaySummary(legs, (l) => (l.key === 'c' ? 'lost' : null), false).status).toBe('lost');
    expect(parlaySummary(legs, (l) => (l.key === 'a' ? 'won' : null), false).status).toBe('live');
    expect(parlaySummary(legs, () => 'dnp', true).status).toBe('void');
  });

  test('longshots: long prices only, best value first', () => {
    const e = (id, price, probability) => ({ key: id, price, player: { id }, pick: { td: { probability } } });
    const shots = longshotsOf([e('fav', -150, 55), e('a', 300, 30), e('b', 400, 18), e('c', 260, 30), e('d', 500, 21)]);
    // worth d: +0.26, a: +0.20, c: +0.08, b: -0.10 a dollar
    expect(shots.map((s) => s.key)).toEqual(['d', 'a', 'c']);
  });

  test('pregame lines: the closing line unless it moved after the start, then the opening one', () => {
    const start = Date.parse('2026-12-16T00:00:00Z');
    const item = (athlete, target, price, updated, open, openPrice) => ({
      athlete: { $ref: `https://x/athletes/${athlete}` },
      type: { id: '1' },
      current: { target: { value: target } },
      odds: { american: { value: price, open: openPrice } },
      open: { target: { value: open } },
      lastUpdated: updated,
    });
    const lines = pregameFromItems(
      [
        item(1, 24.5, '-115', '2026-12-15T20:00:00Z', 23.5, '-110'),
        item(1, 24.5, '-105', '2026-12-15T20:00:00Z', 23.5, '-110'),
        item(2, 9.5, '+150', '2026-12-16T01:00:00Z', 14.5, '-120'),
        item(2, 9.5, '-190', '2026-12-16T01:00:00Z', 14.5, '-102'),
      ],
      start,
    );
    expect(lines[1][1]).toMatchObject({ line: 24.5, over: -115, under: -105 });
    expect(lines[2][1]).toMatchObject({ line: 14.5, over: -120, under: -102 });
  });

  test('a leg reads as category rows, a run on its own side a warning', () => {
    const leg = {
      player: { id: '9', name: 'Jayson Tatum Jr.', teamSide: 'home' },
      stat: { key: 'pts', label: 'POINTS' },
      prop: { line: 26.5, over: -115, under: -105 },
      side: 'over',
      price: -115,
      p: 0.62,
      fair: 0.52,
      ev: 0.159,
      due: { runSide: 'under', length: 6, otherRate: 0.62, odds: 0.003, due: true },
      facts: { hits10: 4, of10: 10, hitsS: 18, ofS: 25, seasonLabel: 'this season', avg10: 24.4, seasonAvg: 28.1, vsValues: [], vsHits: 0 },
      context: { long: { hits: 40, of: 60 } },
    };
    const rows = Object.fromEntries(legReasons(leg).rows.map((r) => [r.cat, r]));
    expect(surname('Jayson Tatum Jr.')).toBe('Tatum');
    expect(rows.SEASON).toEqual({ cat: 'SEASON', text: 'Over 26.5 in 18 of 25', tone: 'for' });
    expect(rows['2 SEASONS'].text).toBe('Over 26.5 in 40 of 60');
    expect(rows['LAST 10']).toEqual({ cat: 'LAST 10', text: 'Over 26.5 in 4 of 10', tone: null });
    expect(rows.AVERAGE).toEqual({ cat: 'AVERAGE', text: '28.1 a game vs the 26.5 line', tone: 'for' });
    expect(rows.DUE).toEqual({ cat: 'DUE', text: 'Under in 6 straight; over in 62% of his games', tone: 'for' });
    expect(rows.PRICE).toEqual({ cat: 'PRICE', text: 'Our 62% vs 52% implied (-115)', tone: 'for' });
    const same = Object.fromEntries(legReasons({ ...leg, due: { ...leg.due, runSide: 'over' } }).rows.map((r) => [r.cat, r]));
    expect(same.DUE.tone).toBe('against');
    // a half-point line (interceptions): "None in 6 straight; 1+ in 45%"
    const ints = legReasons({
      ...leg,
      stat: { key: 'int', label: 'INTERCEPTIONS' },
      prop: { line: 0.5, over: 130, under: -160 },
      due: { runSide: 'under', length: 6, otherRate: 0.45, odds: 0.03, due: true },
    }).rows.find((r) => r.cat === 'DUE');
    expect(ints.text).toBe('None in 6 straight; 1+ in 45% of his games');
  });

  test('due: a dry spell long for his own rate', () => {
    const stat = { value: (s) => s.int };
    const prop = { line: 0.5 };
    const games = [0, 0, 0, 0, 0, 0, 3, 1, 0, 1, 1, 0, 1, 0, 1, 0, 2, 0, 1, 1].map((n) => ({ stats: { int: n } }));
    const d = dueOf(games, stat, prop);
    expect(d).toMatchObject({ runSide: 'under', length: 6, due: true });
    expect(d.otherRate).toBeCloseTo(0.45, 2); // 9 of 20
    // a player who rarely does it isn't due
    const rare = Array.from({ length: 20 }, (_, i) => ({ stats: { int: i === 15 ? 1 : 0 } }));
    expect(dueOf(rare, stat, prop).due).toBe(false);
  });

  test('overs first: an under only when no over is left', () => {
    const ranked = [
      { key: 'u1', playerId: 'u1', team: 'home', side: 'under', price: -110, p: 0.7 },
      { key: 'o1', playerId: 'o1', team: 'home', side: 'over', price: -110, p: 0.55 },
      { key: 'o2', playerId: 'o2', team: 'away', side: 'over', price: -110, p: 0.55 },
      { key: 'o3', playerId: 'o3', team: 'away', side: 'over', price: -110, p: 0.55 },
      { key: 'o4', playerId: 'o4', team: 'away', side: 'over', price: 100, p: 0.53 },
    ];
    expect(buildParlay(ranked, { rules: { perTeam: 3 } })).not.toContain('u1');
    expect(buildParlay(ranked.slice(0, 4), { rules: { perTeam: 3 } })).toContain('u1');
  });

  // legs: [key, team, price, p, extra]
  const L = (key, team, price, p, extra = {}) => ({ key, playerId: key, team, price, p, kind: 'prop', ...extra });

  test('a parlay opens at 4 legs and +1000 at least, spread over both teams', () => {
    const ranked = [
      L('a', 'home', -200, 0.7),
      L('b', 'home', -190, 0.69),
      L('c', 'home', -180, 0.68),
      L('d', 'home', -170, 0.67),
      L('e', 'away', -110, 0.58),
      L('f', 'away', 120, 0.5),
      L('g', 'away', -105, 0.56),
      L('h', 'home', 110, 0.52),
    ];
    const keys = buildParlay(ranked, { rules: { perTeam: 3 } });
    const legs = keys.map((k) => ranked.find((l) => l.key === k));
    expect(legs.length).toBeGreaterThanOrEqual(4);
    expect(slipDecimal(legs)).toBeGreaterThanOrEqual(11);
    expect(legs.filter((l) => l.team === 'home').length).toBeLessThanOrEqual(3);
    expect(meetsMinimum(legs)).toBe(true);
    // ✕ only while it stays at the minimum
    keys.forEach((k) => expect(canRemove(ranked, keys, k)).toBe(meetsMinimum(legs.filter((l) => l.key !== k))));
    // a swap keeps it at the minimum
    const swapped = swapLeg(ranked, keys, keys[0], { rules: { perTeam: 3 } });
    expect(meetsMinimum(swapped.keys.map((k) => ranked.find((l) => l.key === k)))).toBe(true);
    expect(swapped.keys).not.toContain(keys[0]);
  });

  test("the NFL's parlay keeps one TD leg; a TD parlay never doubles a position on a team", () => {
    const ranked = [
      L('a', 'home', -150, 0.64),
      L('b', 'away', -140, 0.63),
      L('c', 'home', -130, 0.62),
      L('d', 'away', -120, 0.6),
      L('e', 'home', 100, 0.55),
      L('t1', 'home', 110, 0.45, { kind: 'td', group: 'RB' }),
      L('t2', 'away', 150, 0.4, { kind: 'td', group: 'REC' }),
    ];
    const keys = buildParlay(ranked, { rules: { perTeam: 3 }, tdSlot: true });
    expect(keys.filter((k) => k.startsWith('t'))).toEqual(['t1']);
    const tds = [
      L('r1', 'home', 100, 0.5, { kind: 'td', group: 'RB' }),
      L('r2', 'home', 110, 0.48, { kind: 'td', group: 'RB' }),
      L('w1', 'home', 120, 0.46, { kind: 'td', group: 'REC' }),
      L('w2', 'home', 130, 0.44, { kind: 'td', group: 'REC' }),
      L('r3', 'away', 140, 0.42, { kind: 'td', group: 'RB' }),
      L('w3', 'away', 150, 0.4, { kind: 'td', group: 'REC' }),
      L('q3', 'away', 300, 0.25, { kind: 'td', group: 'QB' }),
    ];
    const picked = buildParlay(tds, { rules: { perTeam: 2, groups: true } });
    expect(picked).toEqual(expect.arrayContaining(['r1', 'w1', 'r3', 'w3']));
    expect(picked).not.toContain('r2');
  });

  test("an NFL QB's under doesn't go with his receiver's over", () => {
    const qb = { team: 'home', statKey: 'passYds', side: 'under' };
    expect(nflConflict(qb, { team: 'home', statKey: 'recYds', side: 'over' })).toBe(true);
    expect(nflConflict(qb, { team: 'home', statKey: 'recYds', side: 'under' })).toBe(false);
    expect(nflConflict(qb, { team: 'away', statKey: 'recYds', side: 'over' })).toBe(false);
    expect(nflConflict(qb, { team: 'home', kind: 'td', group: 'REC', statKey: 'td', side: 'over' })).toBe(true);
  });

  test('TD angles: a revenge game and a big scorer gone dry', () => {
    const g = (season, team, opp, td, rec = 20) => ({
      season,
      team,
      opponentAbbr: opp,
      stats: { rushingTouchdowns: td, rushingYards: rec, rushingAttempts: 15, receptions: 2 },
    });
    const games = [
      ...Array.from({ length: 7 }, () => g(2026, 'NYJ', 'MIA', 0)),
      ...Array.from({ length: 12 }, () => g(2025, 'BUF', 'MIA', 1)),
    ];
    const angles = tdAngles({ games, season: 2026, position: 'RB', oppAbbr: 'BUF', teamGames: 7 });
    const keys = angles.map((a) => a.key);
    expect(keys).toEqual(expect.arrayContaining(['revenge', 'due', 'usage']));
    expect(angles.find((a) => a.key === 'revenge')).toMatchObject({ cat: 'REVENGE', text: 'Played for BUF last season: 12 TDs in 12 games' });
    expect(angles.find((a) => a.key === 'due')).toMatchObject({ cat: 'DUE', text: '12 TDs last season, none in 7 games this year (every game)' });
  });
});
