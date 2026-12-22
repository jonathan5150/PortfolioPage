import { MODEL_VERSION } from './modelVersion';
import {
  americanOdds,
  buildParlay,
  canRemove,
  decimalOdds,
  legReasons,
  longshotsOf,
  meetsMinimum,
  slipShort,
  sameStatClash,
  statFamilies,
  nflConflict,
  parlaySummary,
  slipDecimal,
  surname,
  swapLeg,
  tdAngles,
  dueOf,
  TD_PARLAY_MIN,
  tdParlayLegs,
  parlayRanked,
  legKind,
  lineLegResult,
  gameLineLegs,
} from './parlay';
import { keepStored, opensFull, setCounts, thinSet, wantsSet } from './parlaySets';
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
    expect(legs.length).toBe(4);
    expect(slipDecimal(legs)).toBeGreaterThanOrEqual(11);
    expect(legs.filter((l) => l.team === 'home').length).toBeLessThanOrEqual(3);
    expect(meetsMinimum(legs)).toBe(true);
    // ✕ on any leg, down to the last one
    keys.forEach((k) => expect(canRemove(ranked, keys, k)).toBe(true));
    expect(canRemove(ranked, [keys[0]], keys[0])).toBe(false);
    // a swap keeps it at the minimum
    const swapped = swapLeg(ranked, keys, keys[0], { rules: { perTeam: 3 } });
    expect(meetsMinimum(swapped.keys.map((k) => ranked.find((l) => l.key === k)))).toBe(true);
    expect(swapped.keys).not.toContain(keys[0]);
  });

  test('an opening slip is exactly 4 legs, never 5: short of +1000 it swaps, it never adds', () => {
    // every leg short: 4 of them can't reach +1000, and a 5th would
    const ranked = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map((k, i) => L(k, i % 2 ? 'home' : 'away', -150 + i * 5, 0.6 - i * 0.005));
    const keys = buildParlay(ranked, { rules: { perTeam: 3 } });
    expect(keys).toHaveLength(4);
    expect(slipShort(keys.map((k) => ranked.find((l) => l.key === k)))).toBe(false);
    // the TD PARLAY isn't capped: it may still add a 4th leg when no swap helps
    expect(TD_PARLAY_MIN.max).toBeUndefined();
  });

  test('teammates never compete for one stat unless we are very sure of both; never 3 of one stat', () => {
    const R = (key, team, p, statKey = 'recYds') => L(key, team, 110, p, { statKey, side: 'over' });
    // two home receivers' yards (and a home receptions over) at ordinary chances: one of them only
    const ranked = [R('w1', 'home', 0.6), R('w2', 'home', 0.59), R('w3', 'home', 0.58, 'rec'), R('r1', 'away', 0.55, 'rushYds'), R('p1', 'away', 0.54, 'passYds'), R('x1', 'away', 0.53, 'carries')];
    const legs = buildParlay(ranked, { rules: { perTeam: 3 } }).map((k) => ranked.find((l) => l.key === k));
    expect(legs.filter((l) => statFamilies(l).includes('rec') && l.team === 'home')).toHaveLength(1);
    // the away rusher's yards and carries compete too: one of them, so only 3 legs exist here
    expect(legs.filter((l) => statFamilies(l).includes('rush'))).toHaveLength(1);
    expect(legs.map((l) => l.key).sort()).toEqual(['p1', 'r1', 'w1']);
    // very sure of both: two are fine, a third never
    const sure = [R('a', 'home', 0.7), R('b', 'home', 0.68), R('c', 'away', 0.69), R('d', 'away', 0.6, 'passYds'), R('e', 'away', 0.55, 'rushYds')];
    const keys = buildParlay(sure, { rules: { perTeam: 3 } });
    expect(keys).toEqual(expect.arrayContaining(['a', 'b']));
    expect(keys).not.toContain('c');
    // NBA combos count toward each of their stats
    expect(sameStatClash(L('q', 'home', 100, 0.6, { statKey: 'pra', side: 'over' }), [L('z', 'home', 100, 0.6, { statKey: 'reb', side: 'over' })])).toBe(true);
    expect(sameStatClash(L('q', 'away', 100, 0.6, { statKey: 'pra', side: 'over' }), [L('z', 'home', 100, 0.6, { statKey: 'reb', side: 'over' })])).toBe(false);
  });

  test('ALL GAMES: one leg a game; nothing picked from a started game', () => {
    const G = (key, gameId, price, p) => ({ ...L(`${gameId}#${key}`, `${gameId}#home`, price, p), gameId });
    const ranked = [G('a', 'g1', 150, 0.6), G('b', 'g1', 160, 0.59), G('c', 'g2', 170, 0.58), G('d', 'g3', 180, 0.57), G('e', 'g4', 190, 0.56), G('f', 'g5', 200, 0.55)];
    const rules = { perTeam: 2, perGame: 1 };
    const keys = buildParlay(ranked, { rules });
    const games = keys.map((k) => k.split('#')[0]);
    expect(new Set(games).size).toBe(games.length);
    // g4 started: a swap never brings in its leg
    const open = { ...rules, open: (l) => l.gameId !== 'g4' };
    const off = keys.find((k) => !k.startsWith('g4'));
    const next = swapLeg(ranked, keys, off, { rules: open });
    expect(next.keys.filter((k) => k.startsWith('g4#') && !keys.includes(k))).toEqual([]);
  });

  test('the opening slip has one game line; SWAP works on every leg and comes back round', () => {
    const ranked = [
      L('a', 'home', 150, 0.6),
      L('b', 'away', 160, 0.58),
      L('c', 'home', 170, 0.56),
      L('d', 'away', 180, 0.55),
      L('e', 'home', 190, 0.54),
      { key: 'game|ml|home', kind: 'ml', playerId: 'game:result', team: 'home', side: 'home', price: -120, p: 0.57 },
      { key: 'game|total|over', kind: 'total', playerId: 'game:total', team: null, side: 'over', price: -110, p: 0.54 },
    ];
    const keys = buildParlay(ranked, { rules: { perTeam: 3 } });
    expect(keys.filter((k) => k.startsWith('game|'))).toEqual(['game|ml|home']);
    // the top leg: swapped through every other, then back to where it began
    let cur = { keys, dismissed: [] };
    const seen = [];
    for (let i = 0; i < 6; i += 1) {
      cur = swapLeg(ranked, cur.keys, cur.keys[0], { rules: { perTeam: 3 }, dismissed: new Set(cur.dismissed) });
      seen.push(cur.keys[0]);
    }
    expect(seen.slice(0, 2)).toEqual(['game|total|over', 'game|ml|home']);
    // an ordinary leg cycles through the ordinary legs off the slip
    const at = keys.find((k) => !k.startsWith('game|'));
    cur = { keys, dismissed: [] };
    const round = [];
    for (let i = 0; i < 4; i += 1) {
      const i0 = cur.keys.indexOf(round.length ? round[round.length - 1] : at);
      cur = swapLeg(ranked, cur.keys, cur.keys[i0], { rules: { perTeam: 3 }, dismissed: new Set(cur.dismissed) });
      round.push(cur.keys[i0]);
    }
    expect(round).toContain(at);
    // a lone leg can still be swapped
    expect(swapLeg(ranked, ['a'], 'a', {})).not.toBeNull();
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

  // SF @ LAC, Dec 17 2026: our chances, with the prices early in the day
  // (Kittle +200, Hampton +150) and Juszczyk at +500. The TD PARLAY picked
  // Juszczyk, Kittle and Hampton (Juszczyk and Kittle scored); Grimm (+3300)
  // and Robinson (+1270) are too long for it (+600 at most)
  const sfLac = [
    ['grimm', 'home', 'WR', 3300, 13.5],
    ['robinson', 'away', 'WR', 1270, 19.8],
    ['mccaffrey', 'away', 'RB', -265, 79.3],
    ['juszczyk', 'away', 'FB', 500, 25.9],
    ['deebo', 'away', 'WR', 250, 49.8],
    ['kittle', 'away', 'TE', 200, 62.6],
    ['evans', 'away', 'WR', 146, 41.8],
    ['hampton', 'home', 'RB', 150, 32.1],
    ['mcconkey', 'home', 'WR', 185, 27.5],
    ['purdy', 'away', 'QB', 425, 21.8],
    ['allen', 'away', 'WR', 235, 21.9],
    ['herbert', 'home', 'QB', 380, 16.7],
    ['johnston', 'home', 'WR', 309, 18],
  ].map(([id, side, position, price, probability]) => ({
    key: id,
    price,
    player: { id, name: id, teamSide: side, position },
    pick: { td: { probability }, position },
    angles: [],
  }));
  const TD_RULES = { perTeam: 2, groups: true };
  const tdSlip = (entries) =>
    buildParlay(tdParlayLegs(entries), { rules: TD_RULES, min: TD_PARLAY_MIN, preferSwaps: true });

  test('TD PARLAY: 3 realistic legs (+600 or shorter), swapped up to +1000 rather than adding a 4th', () => {
    const legs = tdParlayLegs(sfLac);
    expect(legs.map((l) => l.key)).not.toEqual(expect.arrayContaining(['grimm']));
    expect(legs.every((l) => l.price <= 600)).toBe(true);
    const slip = tdSlip(sfLac);
    expect(slip.sort()).toEqual(['hampton', 'juszczyk', 'kittle']);
    // Juszczyk past +600 (his price at the close was +737): out of it
    const later = sfLac.map((e) => (e.key === 'juszczyk' ? { ...e, price: 737 } : e));
    expect(tdSlip(later)).not.toContain('juszczyk');
    expect(tdSlip(later)).toHaveLength(3);
  });

  test('longshots: a player with no touchdown yet whose price expects one is in', () => {
    const noneYet = { key: 'n', price: 180, player: { teamSide: 'home' }, pick: { td: { probability: 40 } }, angles: [{ key: 'noneyet', weight: 2.5 }] };
    const long = { key: 'l', price: 900, player: { teamSide: 'away' }, pick: { td: { probability: 8 } }, angles: [] };
    const shots = longshotsOf([noneYet, long]);
    expect(shots.map((e) => e.key)).toEqual(['l', 'n']);
    expect(shots[1].overdue).toBe(true);
  });

  test('one under at most, and only a very likely one', () => {
    const ranked = [
      L('o1', 'home', -110, 0.55, { side: 'over' }),
      L('u1', 'home', -110, 0.7, { side: 'under' }),
      L('u2', 'away', -110, 0.69, { side: 'under' }),
      L('u3', 'away', -110, 0.68, { side: 'under' }),
      L('o2', 'away', 120, 0.5, { side: 'over' }),
    ];
    const slip = buildParlay(ranked, { rules: { perTeam: 3 } });
    expect(slip.filter((k) => k.startsWith('u'))).toHaveLength(1);
  });

  test('leg types: switched off, those legs leave the slip and the next best take their place', () => {
    const legs = [
      L('o1', 'home', -110, 0.6, { side: 'over', conf: 0.6 }),
      L('o2', 'away', -110, 0.58, { side: 'over', conf: 0.58 }),
      L('o3', 'home', 120, 0.5, { side: 'over', conf: 0.5 }),
      L('u1', 'away', -150, 0.66, { side: 'under', conf: 0.66 }),
    ];
    const lines = [
      { key: 'ml', kind: 'ml', playerId: 'game:result', team: 'home', side: 'home', price: -150, p: 0.64, conf: 0.64 },
      { key: 'to', kind: 'total', playerId: 'game:total', team: null, side: 'over', price: -110, p: 0.54, conf: 0.54 },
    ];
    expect(legKind(lines[0])).toBe('ml');
    expect(legKind(legs[3])).toBe('under');
    const all = parlayRanked(legs, lines, new Set(['over', 'under', 'ml', 'spread', 'total']));
    // overs (and the game lines) by confidence, the under last
    expect(all.map((l) => l.key)).toEqual(['ml', 'o1', 'o2', 'to', 'o3', 'u1']);
    const noMl = parlayRanked(legs, lines, new Set(['over', 'under', 'spread', 'total']));
    expect(noMl.map((l) => l.key)).not.toContain('ml');
    const slip = buildParlay(noMl, { rules: { perTeam: 3 } });
    expect(slip).not.toContain('ml');
    expect(slip.length).toBeGreaterThanOrEqual(4);
  });

  test("a game line leg is graded from the final score (a push is void)", () => {
    const game = { status: { state: 'post' }, away: { score: 20 }, home: { score: 24 } };
    expect(lineLegResult({ kind: 'ml', side: 'home' }, game)).toBe('won');
    expect(lineLegResult({ kind: 'spread', side: 'away', line: 3.5 }, game)).toBe('lost');
    expect(lineLegResult({ kind: 'spread', side: 'home', line: -4 }, game)).toBe('dnp');
    expect(lineLegResult({ kind: 'total', side: 'over', line: 43.5 }, game)).toBe('won');
    expect(lineLegResult({ kind: 'total', side: 'under', line: 43.5 }, game)).toBe('lost');
    expect(lineLegResult({ kind: 'ml', side: 'home' }, { ...game, status: { state: 'in' } })).toBeNull();
  });

  test("the game's lines become legs: our chance between the price's and ESPN's", () => {
    const game = { away: { team: { abbreviation: 'AAA' } }, home: { team: { abbreviation: 'HHH' } } };
    const odds = {
      homeSpread: -3.5,
      away: { moneyLine: 150, spreadLine: 3.5, spreadOdds: -110 },
      home: { moneyLine: -175, spreadLine: -3.5, spreadOdds: -110 },
      total: { line: 44.5, overOdds: -110, underOdds: -110 },
    };
    const legs = gameLineLegs({ lg: 'nfl', game, odds, predictor: { home: 70, away: 30 } });
    const ml = legs.find((l) => l.kind === 'ml');
    expect(ml.side).toBe('home');
    expect(ml.p).toBeGreaterThan(0.6);
    expect(ml.rows.map((r) => r.cat)).toEqual(expect.arrayContaining(['MARKET', 'ESPN MODEL', 'PRICE']));
    // an under total only when very likely: not at even prices
    expect(legs.some((l) => l.kind === 'total' && l.side === 'under')).toBe(false);
  });

  test('central sets: made early, again about daily, final 3 hours before the start', () => {
    const H = 3600 * 1000;
    const now = Date.UTC(2026, 11, 18, 12);
    const game = (hours) => ({ status: { state: 'pre' }, date: new Date(now + hours * H).toISOString() });
    const made = (hoursAgo) => ({ madeAt: new Date(now - hoursAgo * H).toISOString(), model: MODEL_VERSION });
    expect(wantsSet('nba', game(30), null, now)).toBe(true); // first look
    expect(wantsSet('nba', game(48), null, now)).toBe(false); // too far off
    expect(wantsSet('nba', game(30), made(5), now)).toBe(false); // made today
    expect(wantsSet('nba', game(30), made(21), now)).toBe(true); // a day old
    expect(wantsSet('nba', game(7), made(8), now)).toBe(true); // the last look before the lock
    expect(wantsSet('nba', game(7), made(2), now)).toBe(false);
    expect(wantsSet('nba', game(2), made(30), now)).toBe(false); // locked
    expect(wantsSet('nba', game(2), null, now)).toBe(true); // none yet: its first
    expect(wantsSet('nba', { ...game(2), status: { state: 'in' } }, null, now)).toBe(false);
    expect(wantsSet('nfl', game(100), null, now)).toBe(true);
    expect(wantsSet('nba', game(30), { ...made(2), thin: true }, now)).toBe(true); // no player lines yet
    // a set an older betting model made: made again at once, even inside the lock, until the start
    expect(wantsSet('nba', game(30), { madeAt: made(1).madeAt }, now)).toBe(true);
    expect(wantsSet('nba', game(30), { ...made(1), model: '1.0' }, now)).toBe(true);
    expect(wantsSet('nba', game(2), { madeAt: made(1).madeAt }, now)).toBe(true);
    expect(wantsSet('nba', { ...game(2), status: { state: 'in' } }, { madeAt: made(1).madeAt }, now)).toBe(false);
  });

  test('FILL legs only once no usual leg is left, so a slip still gets its 4 legs', () => {
    const L2 = (key, team, price, p, extra = {}) => ({ key, playerId: key, team, price, p, kind: 'prop', side: 'over', ...extra });
    const usual = [L2('a', 'home', -150, 0.62), L2('b', 'away', -140, 0.6)];
    const fills = [
      L2('f1', 'home', 240, 0.33, { fill: true }),
      L2('f2', 'away', 200, 0.36, { fill: true }),
      L2('f3', 'home', 150, 0.42, { fill: true }),
    ];
    const ranked = parlayRanked([...fills, ...usual], [], null);
    expect(ranked.map((l) => l.key).slice(0, 2)).toEqual(['a', 'b']); // usual first
    const keys = buildParlay(ranked, { rules: { perTeam: 3 } });
    expect(keys.length).toBeGreaterThanOrEqual(4);
    expect(keys.slice(0, 2)).toEqual(['a', 'b']);
    // with enough usual legs no FILL leg is taken
    const many = [0, 1, 2, 3, 4, 5].map((i) => L2(`u${i}`, i % 2 ? 'home' : 'away', -110, 0.56));
    const keys2 = buildParlay(parlayRanked([...fills, ...many], [], null), { rules: { perTeam: 3 } });
    expect(keys2.some((k) => k.startsWith('f'))).toBe(false);
  });

  test('thin sets: made again, never written over a fuller one, and made on the page meanwhile', () => {
    const legs = (n, extra = {}) => Array.from({ length: n }, (_, i) => ({ key: `k${i}`, kind: 'prop', ...extra }));
    const full = { lg: 'nba', legs: legs(6), lines: [{ kind: 'ml' }] };
    const early = { lg: 'nba', legs: legs(1), lines: [{ kind: 'ml' }] };
    const filled = { lg: 'nba', legs: [...legs(2), ...legs(2, { fill: true })], lines: [] };
    expect(thinSet('nba', setCounts(full))).toBe(false);
    expect(thinSet('nba', setCounts(early))).toBe(true);
    expect(thinSet('nba', setCounts(filled))).toBe(true); // only 2 usual legs: tried again
    expect(thinSet('nfl', setCounts({ ...full, td: { parlay: [] } }))).toBe(true); // no TD legs yet
    expect(thinSet('nfl', setCounts({ ...full, td: { parlay: [1, 2, 3] }, noBook: true }))).toBe(true);
    // the job: a thin new set never replaces a full one, nor a thin one with more legs
    expect(keepStored('nba', setCounts(full), setCounts(early))).toBe(true);
    expect(keepStored('nba', setCounts(early), setCounts(full))).toBe(false);
    expect(keepStored('nba', setCounts(filled), setCounts(early))).toBe(true);
    expect(keepStored('nba', setCounts(early), setCounts(filled))).toBe(false);
    expect(keepStored('nba', null, setCounts(early))).toBe(false);
    // the page: can it open a full slip? (player legs and one game line)
    expect(opensFull(full)).toBe(true);
    expect(opensFull(early)).toBe(false);
    expect(opensFull(filled)).toBe(true);
    expect(opensFull({ legs: legs(3), lines: [{ kind: 'ml' }, { kind: 'total' }] })).toBe(true);
    expect(opensFull(null)).toBe(false);
  });

  test('short of player legs, a slip takes the game\'s other line: the total, never ML with spread', () => {
    const ml = { key: 'game|ml|home', kind: 'ml', playerId: 'game:result', side: 'home', team: 'home', price: -150, p: 0.62, slot: 0.05 };
    const spread = { key: 'game|spread|home', kind: 'spread', playerId: 'game:result', side: 'home', team: 'home', price: 150, p: 0.42, slot: 0.04 };
    const total = { key: 'game|total|over', kind: 'total', playerId: 'game:total', team: null, side: 'over', price: -110, p: 0.55, slot: 0.03 };
    const props = [
      { key: 'a', playerId: 'a', team: 'away', kind: 'prop', side: 'over', price: 200, p: 0.36, fill: true },
      { key: 'b', playerId: 'b', team: 'home', kind: 'prop', side: 'over', price: 220, p: 0.33, fill: true },
    ];
    const keys = buildParlay(parlayRanked(props, [ml, spread, total], null), { rules: { perTeam: 3 } });
    expect(keys).toHaveLength(4);
    expect(keys).toContain('game|ml|home');
    expect(keys).toContain('game|total|over');
    expect(keys).not.toContain('game|spread|home');
  });
});
