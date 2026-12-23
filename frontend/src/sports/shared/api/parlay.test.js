import { MODEL_VERSION } from './modelVersion';
import {
  americanOdds,
  buildSlip,
  decimalOdds,
  isUnderLeg,
  attractiveLegs,
  legChance,
  legReasons,
  lineLegResult,
  modelSlip,
  nflConflict,
  parlaySummary,
  rungChance,
  sameStatClash,
  seasonOf,
  sideRates,
  slipDecimal,
  starRanks,
  statFamilies,
  surname,
  tdAngles,
  tooManyUnders,
} from './parlay';
import { hydrateParlaySet, keepStored, opensFull, setCounts, slipsOf, thinSet, wantsSet } from './parlaySets';
import { pregameFromItems } from './playerProps';

// a leg: key, team, price, our chance, the rest
const L = (key, team, price, p, extra = {}) => ({ key, playerId: key, team, price, p, kind: 'prop', ...extra });
const legsOf = (keys, list) => keys.map((k) => list.find((l) => l.key === k));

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

  test('a leg reads as category rows; no DUE or PATTERN rows since 1.3', () => {
    const leg = {
      player: { id: '9', name: 'Jayson Tatum Jr.', teamSide: 'home' },
      stat: { key: 'pts', label: 'POINTS' },
      prop: { line: 26.5, over: -115, under: -105 },
      side: 'over',
      price: -115,
      p: 0.62,
      fair: 0.52,
      ev: 0.159,
      facts: {
        hits10: 4,
        of10: 10,
        hitsS: 18,
        ofS: 25,
        seasonLabel: 'this season',
        avg10: 24.4,
        seasonAvg: 28.1,
        vsValues: [],
        vsHits: 0,
        pattern: { length: 9, next: 'O' },
      },
      context: { long: { hits: 40, of: 60 } },
    };
    const rows = Object.fromEntries(legReasons(leg).rows.map((r) => [r.cat, r]));
    expect(surname('Jayson Tatum Jr.')).toBe('Tatum');
    expect(rows.SEASON).toEqual({ cat: 'SEASON', text: 'Over 26.5 in 18 of 25', tone: 'for' });
    expect(rows['2 SEASONS'].text).toBe('Over 26.5 in 40 of 60');
    expect(rows['LAST 10']).toEqual({ cat: 'LAST 10', text: 'Over 26.5 in 4 of 10', tone: null });
    expect(rows.AVERAGE).toEqual({ cat: 'AVERAGE', text: '28.1 a game vs the 26.5 line', tone: 'for' });
    expect(rows.PRICE).toEqual({ cat: 'PRICE', text: 'Our 62% vs 52% implied (-115)', tone: 'for' });
    expect(rows.DUE).toBeUndefined();
    expect(rows.PATTERN).toBeUndefined();
  });

  test("a leg's chance: the price's own, moved only by what held up in the backtest", () => {
    // the NBA: the price, nudged by his two-season hit rate
    expect(legChance('nba', 0.55, { h10: 0.5, hL: 0.5 })).toBeCloseTo(0.5495, 3);
    expect(legChance('nba', 0.55, { h10: 0.1, hL: 0.8 })).toBeCloseTo(0.5599, 3);
    // the NHL: short prices come in more often than they say, long ones less
    expect(legChance('nhl', 0.7)).toBeGreaterThan(0.71);
    expect(legChance('nhl', 0.3)).toBeLessThan(0.29);
    // the NFL: his last 10 and last 60
    expect(legChance('nfl', 0.5, { h10: 0.9, hL: 0.7 })).toBeCloseTo(0.5354, 3);
    expect(legChance('nfl', 0.5)).toBeCloseTo(0.5, 6);
    // hit rates over his last 10 and 60 games, newest first
    const stat = { key: 'pts', value: (s) => s.pts };
    const games = [30, 20, 28, 31, 10, 29, 27, 12, 30, 33, 5, 5].map((pts) => ({ stats: { pts } }));
    const r = sideRates(games, stat, { line: 25.5 }, 'over');
    expect(r).toMatchObject({ h10: 0.7, of10: 10, ofL: 12 });
    expect(r.hL).toBeCloseTo(7 / 12, 6);
    expect(sideRates(games.slice(0, 4), stat, { line: 25.5 }, 'over')).toBeNull();
  });

  test("a game's season from its date (ESPN leaves it off NBA / NHL games)", () => {
    expect(seasonOf('nba', { date: '2026-12-22T00:00:00Z' })).toBe(2027);
    expect(seasonOf('nhl', { date: '2027-03-01T00:00:00Z' })).toBe(2027);
    expect(seasonOf('nfl', { date: '2027-01-03T18:00:00Z' })).toBe(2026);
    expect(seasonOf('nfl', { date: '2026-09-13T18:00:00Z' })).toBe(2026);
    expect(seasonOf('mlb', { date: '2026-07-04T18:00:00Z' })).toBe(2026);
    expect(seasonOf('nba', { season: 2025, date: '2026-12-22T00:00:00Z' })).toBe(2025);
  });

  test("STARS: each team's players by their biggest headline line", () => {
    const c = (id, side, key, line) => ({ player: { id, teamSide: side }, stat: { key }, prop: { line } });
    const ranks = starRanks('nba', [
      c('bench', 'home', 'pts', 8.5),
      c('star', 'home', 'pts', 27.5),
      c('star', 'home', 'reb', 9.5),
      c('second', 'home', 'pts', 18.5),
      c('big', 'home', 'reb', 12.5),
      c('guard', 'away', 'pts', 22.5),
    ]);
    expect(ranks.get('star')).toBe(1);
    expect(ranks.get('second')).toBe(2);
    expect(ranks.get('bench')).toBe(3);
    // no points line: behind everyone who has one
    expect(ranks.get('big')).toBe(4);
    expect(ranks.get('guard')).toBe(1);
  });

  test('a slip is the 4 likeliest legs that still pay +300', () => {
    const list = [
      L('a', 'home', -250, 0.7),
      L('b', 'home', -250, 0.7),
      L('c', 'away', -250, 0.7),
      L('d', 'away', -250, 0.7),
      L('e', 'away', -250, 0.69),
      L('g', 'home', -110, 0.52),
      L('f', 'away', 100, 0.48),
    ];
    // four -250s pay only +284: three of them and the likelier of the others
    const keys = buildSlip(list);
    expect(keys).toEqual(['a', 'b', 'c', 'g']);
    expect(slipDecimal(legsOf(keys, list))).toBeGreaterThanOrEqual(4);
    // with no floor, the four likeliest
    expect(buildSlip(list, { floor: 1 })).toEqual(['a', 'b', 'c', 'd']);
    // nothing reaches the floor: the likeliest slip anyway
    const short = ['p', 'q', 'r', 's', 't'].map((k) => L(k, 'home', -400, 0.78));
    expect(buildSlip(short)).toEqual(['p', 'q', 'r', 's']);
    // too few legs: as many as there are
    expect(buildSlip(short.slice(0, 2))).toEqual(['p', 'q']);
    expect(buildSlip([])).toEqual([]);
  });

  test('one leg a player (and with perGame, one a game)', () => {
    const list = [
      L('a1', 'home', -200, 0.66, { playerId: 'a' }),
      L('a2', 'home', -200, 0.65, { playerId: 'a' }),
      L('b', 'home', -150, 0.6),
      L('c', 'away', -150, 0.59),
      L('d', 'away', -150, 0.58),
    ];
    expect(buildSlip(list).sort()).toEqual(['a1', 'b', 'c', 'd']);
    const games = [
      L('x1', 'h', -200, 0.66, { gameId: 1 }),
      L('x2', 'a', -200, 0.65, { gameId: 1 }),
      L('y1', 'h', -200, 0.64, { gameId: 2 }),
      L('z1', 'h', -200, 0.6, { gameId: 3 }),
      L('w1', 'h', -200, 0.55, { gameId: 4 }),
    ];
    expect(buildSlip(games, { perGame: true }).sort()).toEqual(['w1', 'x1', 'y1', 'z1']);
  });

  test("ladder rungs: a chance from the price alone, and slips that land near +300 instead of far past it", () => {
    // DraftKings' cut out: -240 says 70.6%, really about 68%; long rungs lose far more
    expect(rungChance(-240)).toBeGreaterThan(0.66);
    expect(rungChance(-240)).toBeLessThan(0.7);
    expect(rungChance(100)).toBeLessThan(0.48);
    const main = ['a', 'b', 'c', 'd', 'e'].map((k, i) => L(k, i % 2 ? 'home' : 'away', -115, 0.51, { star: 1, statKey: `s${i}`, side: 'over' }));
    const rungs = main.map((l) => ({ ...l, key: `${l.key}+`, price: -240, p: rungChance(-240), rung: 15 }));
    const all = [...main, ...rungs];
    const slip = legsOf(modelSlip(all), all);
    expect(slip.every((l) => l.rung)).toBe(true);
    expect(slipDecimal(slip)).toBeGreaterThanOrEqual(4);
    expect(slipDecimal(slip)).toBeLessThan(4.2);
    // lots of shorter prices don't push the floor out of reach
    const short = Array.from({ length: 40 }, (_, i) => L(`z${i}`, 'home', -500, 0.82, { star: 1, statKey: `t${i}`, side: 'over' }));
    const pool = [...short, ...rungs, ...main.map((l) => ({ ...l, price: 100, p: 0.47 }))];
    expect(slipDecimal(legsOf(buildSlip(pool), pool))).toBeGreaterThanOrEqual(4);
  });

  test('at least half of a slip is overs (a TD or 1+ leg counts as one)', () => {
    const U = (key, p) => L(key, 'home', -200, p, { side: 'under', statKey: `u${key}` });
    const O = (key, p, extra = {}) => L(key, 'away', -150, p, { side: 'over', statKey: `o${key}`, ...extra });
    // the five likeliest are unders; the overs sit further down
    const list = [U('u1', 0.72), U('u2', 0.71), U('u3', 0.7), U('u4', 0.69), U('u5', 0.68), O('o1', 0.6), O('o2', 0.58), O('o3', 0.55)];
    const keys = buildSlip(list);
    expect(keys).toEqual(['u1', 'u2', 'o1', 'o2']);
    expect(tooManyUnders(legsOf(keys, list))).toBe(false);
    // an over only reached past the `look` likeliest legs is still found
    const many = [...Array.from({ length: 30 }, (_, i) => U(`x${i}`, 0.8 - i / 1000)), O('far1', 0.5), O('far2', 0.49)];
    expect(buildSlip(many)).toEqual(expect.arrayContaining(['far1', 'far2']));
    // short of legs: 3 legs take one under at most, 1 leg none
    expect(legsOf(buildSlip(list.slice(0, 5).concat(O('o9', 0.5)), { size: 3, floor: 1 }), list.concat(O('o9', 0.5))).filter((l) => l.side === 'under')).toHaveLength(1);
    expect(buildSlip([U('a', 0.8), O('b', 0.5)], { size: 1 })).toEqual(['b']);
    // TDs and 1+ legs count as overs; game lines don't count
    expect(isUnderLeg({ kind: 'td', side: 'over' })).toBe(false);
    expect(tooManyUnders([U('a', 0.7), U('b', 0.7), { kind: 'td' }, O('c', 0.5, { atLeast: true })])).toBe(false);
    expect(tooManyUnders([U('a', 0.7), U('b', 0.7), O('c', 0.5)])).toBe(true);
    expect(tooManyUnders([U('a', 0.7), { kind: 'total', side: 'under' }, O('c', 0.5)])).toBe(false);
  });

  test('teammates never compete for one stat unless we are very sure of both; never 3 of one stat', () => {
    const R = (key, team, p, statKey = 'recYds') => L(key, team, 110, p, { statKey, side: 'over' });
    const ranked = [
      R('w1', 'home', 0.6),
      R('w2', 'home', 0.59),
      R('w3', 'home', 0.58, 'rec'),
      R('r1', 'away', 0.55, 'rushYds'),
      R('p1', 'away', 0.54, 'passYds'),
      R('x1', 'away', 0.53, 'carries'),
    ];
    const legs = legsOf(buildSlip(ranked, { floor: 1 }), ranked);
    expect(legs.filter((l) => statFamilies(l).includes('rec') && l.team === 'home')).toHaveLength(1);
    // the away rusher's yards and carries compete too: one of them, so only 3 legs exist here
    expect(legs.filter((l) => statFamilies(l).includes('rush'))).toHaveLength(1);
    expect(legs.map((l) => l.key).sort()).toEqual(['p1', 'r1', 'w1']);
    // very sure of both: two are fine, a third never (with c instead of b the slip is less likely)
    const sure = [R('a', 'home', 0.7), R('b', 'home', 0.68), R('c', 'away', 0.66), R('d', 'away', 0.6, 'passYds'), R('e', 'away', 0.55, 'rushYds')];
    const keys = buildSlip(sure, { floor: 1 });
    expect(keys).toEqual(expect.arrayContaining(['a', 'b']));
    expect(keys).not.toContain('c');
    // NBA combos count toward each of their stats
    expect(sameStatClash(L('q', 'home', 100, 0.6, { statKey: 'pra', side: 'over' }), [L('z', 'home', 100, 0.6, { statKey: 'reb', side: 'over' })])).toBe(true);
    expect(sameStatClash(L('q', 'away', 100, 0.6, { statKey: 'pra', side: 'over' }), [L('z', 'home', 100, 0.6, { statKey: 'reb', side: 'over' })])).toBe(false);
  });

  test("an NFL QB's under doesn't go with his receiver's over", () => {
    const qb = { team: 'home', statKey: 'passYds', side: 'under' };
    expect(nflConflict(qb, { team: 'home', statKey: 'recYds', side: 'over' })).toBe(true);
    expect(nflConflict(qb, { team: 'home', statKey: 'recYds', side: 'under' })).toBe(false);
    expect(nflConflict(qb, { team: 'away', statKey: 'recYds', side: 'over' })).toBe(false);
    expect(nflConflict(qb, { team: 'home', kind: 'td', group: 'REC', statKey: 'td', side: 'over' })).toBe(true);
    const list = [
      L('qb', 'home', -150, 0.62, { statKey: 'passYds', side: 'under' }),
      L('wr', 'home', -150, 0.61, { statKey: 'recYds', side: 'over' }),
      L('a', 'away', -150, 0.58, { statKey: 'rushYds', side: 'over' }),
      L('b', 'away', -150, 0.57, { statKey: 'pts', side: 'over' }),
      L('c', 'away', -150, 0.56, { statKey: 'ast', side: 'over' }),
    ];
    expect(buildSlip(list)).not.toEqual(expect.arrayContaining(['qb', 'wr']));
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

  test('a game line leg is graded from the final score (a push is void)', () => {
    const game = { status: { state: 'post' }, away: { score: 20 }, home: { score: 24 } };
    expect(lineLegResult({ kind: 'ml', side: 'home' }, game)).toBe('won');
    expect(lineLegResult({ kind: 'spread', side: 'away', line: 3.5 }, game)).toBe('lost');
    expect(lineLegResult({ kind: 'spread', side: 'home', line: -4 }, game)).toBe('dnp');
    expect(lineLegResult({ kind: 'total', side: 'over', line: 43.5 }, game)).toBe('won');
    expect(lineLegResult({ kind: 'total', side: 'under', line: 43.5 }, game)).toBe('lost');
    expect(lineLegResult({ kind: 'ml', side: 'home' }, { ...game, status: { state: 'in' } })).toBeNull();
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
    expect(wantsSet('nba', game(30), { ...made(1), model: '1.2' }, now)).toBe(true);
    expect(wantsSet('nba', game(2), { madeAt: made(1).madeAt }, now)).toBe(true);
    expect(wantsSet('nba', { ...game(2), status: { state: 'in' } }, { madeAt: made(1).madeAt }, now)).toBe(false);
  });

  test('the MODEL slip: the stars, and one lesser name at most on an attractive line', () => {
    const V = (key, team, price, p, star) => L(key, team, price, p, { star, ev: p * decimalOdds(price) - 1 });
    const stars = [
      V('s1', 'home', -200, 0.64, 1), // -4%
      V('s2', 'home', -150, 0.57, 2), // -5%
      V('s3', 'away', -150, 0.57, 1),
      V('s4', 'away', -150, 0.56, 3),
    ];
    // likelier than the stars but no better value: not on the slip
    const plain = [V('bench', 'home', -400, 0.76, 7), V('role', 'away', -300, 0.71, 5)];
    expect(attractiveLegs([...stars, ...plain])).toEqual([]);
    expect(slipsOf([...stars, ...plain]).model).toEqual(['s1', 's2', 's3', 's4']);
    // worth more for the price than any star's line: on it, but only one of them
    const good = [V('good1', 'home', -200, 0.68, 5), V('good2', 'away', -200, 0.67, 6)];
    expect(attractiveLegs([...stars, ...good]).map((l) => l.key)).toEqual(['good1', 'good2']);
    expect(modelSlip([...stars, ...good])).toEqual(['good1', 's1', 's2', 's3']);
    // too few stars with lines: anyone, rather than a short slip
    expect(modelSlip([...stars.slice(0, 2), ...plain]).sort()).toEqual(['bench', 'role', 's1', 's2']);
    // across games a line is measured against its own game's stars
    const other = V('x1', 'home', -110, 0.5, 1);
    const lines = [...stars.map((l) => ({ ...l, gameId: 1 })), { ...good[0], gameId: 2 }, { ...other, gameId: 2 }];
    expect(attractiveLegs(lines).map((l) => l.key)).toEqual(['good1']);
  });

  test('thin sets: made again, never written over a fuller one, and made on the page meanwhile', () => {
    const set = (legs, slip, extra = {}) => ({
      lg: 'nba',
      legs: Array.from({ length: legs }, (_, i) => ({ key: `k${i}` })),
      slips: { model: Array.from({ length: slip }, (_, i) => `k${i}`) },
      ...extra,
    });
    const full = set(30, 4);
    const early = set(3, 2);
    expect(thinSet('nba', setCounts(full))).toBe(false);
    expect(thinSet('nba', setCounts(early))).toBe(true);
    expect(thinSet('nba', setCounts(set(30, 3)))).toBe(true); // short of 4
    expect(thinSet('nfl', setCounts(set(30, 4, { noBook: true })))).toBe(true); // no NFL prices
    // a 1.3 set (STARS and ALL PLAYERS): its STARS slip is the MODEL slip
    expect(setCounts({ legs: [], slips: { stars: ['a', 'b', 'c', 'd'], all: [] } }).model).toBe(4);
    expect(hydrateParlaySet({ v: 2, lg: 'nba', legs: [], slips: { stars: ['a'], all: ['b'] } }).slips).toEqual({ model: ['a'] });
    // the job: a thin new set never replaces a full one, nor a thin one with more legs
    expect(keepStored('nba', setCounts(full), setCounts(early))).toBe(true);
    expect(keepStored('nba', setCounts(early), setCounts(full))).toBe(false);
    expect(keepStored('nba', setCounts(set(9, 2)), setCounts(early))).toBe(true);
    expect(keepStored('nba', null, setCounts(early))).toBe(false);
    // the page: can it open a full slip?
    expect(opensFull(full)).toBe(true);
    expect(opensFull(early)).toBe(false);
    expect(opensFull(null)).toBe(false);
  });
});
