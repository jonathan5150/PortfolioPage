// Evidence for and against a pattern's next step (PLAYER STATS > PATTERNS and
// MODEL > PATTERNS): does anything else say the run will go on, or that it's
// due to break? Each pattern gets notes, each one backing the result that's
// due or going against it, and a verdict when they lean one way:
//   - the opponent's defense against that stat (ESPN's team stats: what each
//     team allows a game, ranked; top or bottom quarter of the league counts)
//   - his games against this opponent, and his season against the line
//   - DraftKings' price for the over / under (no-vig chance)
//   - what the betting lines expect his team (or the game) to score, against
//     their season average
//   - the NFL: a new starting QB for a pass catcher, with his numbers
//   - other patterns in the same game that agree or clash (a QB's passing
//     yards and his receivers', a player's over and the game total's, the two
//     teams' runs in one market)
// A team's run gets its price, its season in that market and, for the total,
// what both teams' scoring says.

import { fetchJson } from './http';
import { fmtOdds } from './betting';
import { picksForGame } from './modelGrading';
import { getStartingQb } from './espnService';
import { getPlayerHistory, madeLine } from './playerProps';

const MIN = 60 * 1000;
const PATH = { nfl: 'football/nfl', nba: 'basketball/nba', mlb: 'baseball/mlb', nhl: 'hockey/nhl' };
const has = (v) => v !== null && v !== undefined && !Number.isNaN(v);
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const ord = (n) => {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`;
};
const implied = (odds) => (odds > 0 ? 100 / (odds + 100) : -odds / (-odds + 100));
// the over's no-vig chance from both prices, or null
const fairOver = (over, under) => {
  if (!has(over) || !has(under)) return null;
  const o = implied(over);
  const u = implied(under);
  return o / (o + u);
};

// ---------- every team's season numbers, and what its opponents did ----------

// { [teamId]: { abbr, 'own.passing': { name: value }, 'opp.passing': {...}, ... } }
// (ESPN's by-team stats: each category for the team and, where it has them,
// for its opponents; the NHL and MLB have only the team's own, which include
// what it allows: goals and shots against, pitching)
const tables = new Map();
export const getTeamTable = (lg, season) => {
  const key = `${lg}:${season}`;
  if (!tables.has(key)) {
    const url = `https://site.web.api.espn.com/apis/common/v3/sports/${PATH[lg]}/statistics/byteam?region=us&lang=en&contentorigin=espn&season=${season}&seasontype=2&limit=50`;
    tables.set(
      key,
      fetchJson(url, { ttlMs: 60 * MIN })
        .then((json) => {
          const names = {};
          (json?.categories || []).forEach((c) => {
            if (c?.name && c.names) names[c.name] = c.names;
          });
          const out = {};
          (json?.teams || []).forEach((entry) => {
            const id = String(entry?.team?.id ?? '');
            if (!id) return;
            const row = { abbr: entry.team.abbreviation || '' };
            (entry.categories || []).forEach((cat) => {
              const side = /^opponent/i.test(cat?.displayName || '') ? 'opp' : 'own';
              const bucket = {};
              (names[cat.name] || []).forEach((n, i) => {
                const v = Number(cat.values?.[i]);
                if (bucket[n] === undefined && Number.isFinite(v)) bucket[n] = v;
              });
              row[`${side}.${cat.name}`] = bucket;
            });
            out[id] = row;
          });
          return out;
        })
        .catch((error) => {
          tables.delete(key);
          throw error;
        }),
    );
  }
  return tables.get(key);
};

const gamesOf = (t) =>
  t?.['own.general']?.gamesPlayed ?? t?.['own.general']?.games ?? t?.['own.batting']?.gamesPlayed ?? null;
const perGame = (t, cat, ...names) => {
  const gp = gamesOf(t);
  const b = t?.[cat];
  if (!gp || !b || names.some((n) => !has(b[n]))) return null;
  return names.reduce((s, n) => s + b[n], 0) / gp;
};
const direct = (t, cat, ...names) => {
  const b = t?.[cat];
  if (!b || names.some((n) => !has(b[n]))) return null;
  return names.reduce((s, n) => s + b[n], 0);
};

// What the opponent gives up in a stat, a game (higher: easier for the
// player): [value(team row), words(abbr, value)]
const NFL_ALLOWS = (label, value) => [value, (a, v) => `${a} gives up ${fmt(v)} ${label} a game`];
const DEFENSE = {
  nfl: {
    passYds: NFL_ALLOWS('passing yards', (t) => direct(t, 'opp.passing', 'passingYardsPerGame')),
    passRush: NFL_ALLOWS('passing yards', (t) => direct(t, 'opp.passing', 'passingYardsPerGame')),
    comp: NFL_ALLOWS('completions', (t) => perGame(t, 'opp.passing', 'completions')),
    att: NFL_ALLOWS('pass attempts', (t) => perGame(t, 'opp.passing', 'passingAttempts')),
    passTd: NFL_ALLOWS('passing TDs', (t) => perGame(t, 'opp.passing', 'passingTouchdowns')),
    int: NFL_ALLOWS('interceptions', (t) => perGame(t, 'opp.passing', 'interceptions')),
    rushYds: NFL_ALLOWS('rushing yards', (t) => direct(t, 'opp.rushing', 'rushingYardsPerGame')),
    carries: NFL_ALLOWS('rushing yards', (t) => direct(t, 'opp.rushing', 'rushingYardsPerGame')),
    recYds: NFL_ALLOWS('receiving yards', (t) => direct(t, 'opp.receiving', 'receivingYardsPerGame')),
    rec: NFL_ALLOWS('catches', (t) => perGame(t, 'opp.receiving', 'receptions')),
    rushRec: NFL_ALLOWS('rushing + receiving yards', (t) => {
      const r = direct(t, 'opp.rushing', 'rushingYardsPerGame');
      const c = direct(t, 'opp.receiving', 'receivingYardsPerGame');
      return has(r) && has(c) ? r + c : null;
    }),
    td: NFL_ALLOWS('rushing + receiving TDs', (t) => {
      const r = perGame(t, 'opp.rushing', 'rushingTouchdowns');
      const c = perGame(t, 'opp.receiving', 'receivingTouchdowns');
      return has(r) && has(c) ? r + c : null;
    }),
  },
  nba: {
    pts: NFL_ALLOWS('points', (t) => direct(t, 'opp.offensive', 'avgPoints')),
    reb: NFL_ALLOWS('rebounds', (t) => direct(t, 'opp.general', 'avgRebounds')),
    ast: NFL_ALLOWS('assists', (t) => direct(t, 'opp.offensive', 'avgAssists')),
    '3pm': NFL_ALLOWS('threes', (t) => direct(t, 'opp.offensive', 'avgThreePointFieldGoalsMade')),
    pra: NFL_ALLOWS('points + rebounds + assists', (t) => {
      const a = direct(t, 'opp.offensive', 'avgPoints', 'avgAssists');
      const r = direct(t, 'opp.general', 'avgRebounds');
      return has(a) && has(r) ? a + r : null;
    }),
    pr: NFL_ALLOWS('points + rebounds', (t) => {
      const a = direct(t, 'opp.offensive', 'avgPoints');
      const r = direct(t, 'opp.general', 'avgRebounds');
      return has(a) && has(r) ? a + r : null;
    }),
    pa: NFL_ALLOWS('points + assists', (t) => direct(t, 'opp.offensive', 'avgPoints', 'avgAssists')),
    ra: NFL_ALLOWS('rebounds + assists', (t) => {
      const a = direct(t, 'opp.offensive', 'avgAssists');
      const r = direct(t, 'opp.general', 'avgRebounds');
      return has(a) && has(r) ? a + r : null;
    }),
  },
  nhl: {
    pts: NFL_ALLOWS('goals', (t) => direct(t, 'own.defensive', 'avgGoalsAgainst')),
    goals: NFL_ALLOWS('goals', (t) => direct(t, 'own.defensive', 'avgGoalsAgainst')),
    ast: NFL_ALLOWS('goals', (t) => direct(t, 'own.defensive', 'avgGoalsAgainst')),
    sog: NFL_ALLOWS('shots', (t) => perGame(t, 'own.defensive', 'shotsAgainst')),
    saves: [(t) => perGame(t, 'own.offensive', 'shotsTotal'), (a, v) => `${a} takes ${fmt(v)} shots a game`],
    ga: [(t) => direct(t, 'own.offensive', 'avgGoals'), (a, v) => `${a} scores ${fmt(v)} goals a game`],
  },
  mlb: {
    hits: NFL_ALLOWS('hits', (t) => perGame(t, 'own.pitching', 'hits')),
    tb: NFL_ALLOWS('hits', (t) => perGame(t, 'own.pitching', 'hits')),
    hr: NFL_ALLOWS('home runs', (t) => perGame(t, 'own.pitching', 'homeRuns')),
    rbi: NFL_ALLOWS('earned runs', (t) => perGame(t, 'own.pitching', 'earnedRuns')),
    runs: NFL_ALLOWS('earned runs', (t) => perGame(t, 'own.pitching', 'earnedRuns')),
    hrr: NFL_ALLOWS('hits', (t) => perGame(t, 'own.pitching', 'hits')),
    bb: NFL_ALLOWS('walks', (t) => perGame(t, 'own.pitching', 'walks')),
    k: [(t) => perGame(t, 'own.batting', 'strikeouts'), (a, v) => `${a}'s hitters strike out ${fmt(v)} times a game`],
    ha: [(t) => perGame(t, 'own.batting', 'hits'), (a, v) => `${a} gets ${fmt(v)} hits a game`],
    er: [(t) => perGame(t, 'own.batting', 'runs'), (a, v) => `${a} scores ${fmt(v)} runs a game`],
    bba: [(t) => perGame(t, 'own.batting', 'walks'), (a, v) => `${a} draws ${fmt(v)} walks a game`],
  },
};

// a team's points (goals, runs) a game, and what it allows
const SCORING = {
  nfl: [(t) => direct(t, 'own.passing', 'totalPointsPerGame'), (t) => direct(t, 'opp.passing', 'totalPointsPerGame')],
  nba: [(t) => direct(t, 'own.offensive', 'avgPoints'), (t) => direct(t, 'opp.offensive', 'avgPoints')],
  nhl: [(t) => direct(t, 'own.offensive', 'avgGoals'), (t) => direct(t, 'own.defensive', 'avgGoalsAgainst')],
  mlb: [(t) => perGame(t, 'own.batting', 'runs'), (t) => perGame(t, 'own.pitching', 'earnedRuns')],
};
const UNIT = { nfl: 'points', nba: 'points', nhl: 'goals', mlb: 'runs' };

// the stats that go with how much his team scores (not a goalie's, a
// pitcher's or a QB's interceptions)
const SCORING_STATS = {
  nfl: ['passYds', 'rushYds', 'recYds', 'rec', 'passTd', 'comp', 'att', 'carries', 'passRush', 'rushRec', 'td'],
  nba: ['pts', 'ast', '3pm', 'pra', 'pr', 'pa'],
  nhl: ['pts', 'goals', 'ast', 'sog'],
  mlb: ['hits', 'tb', 'hr', 'rbi', 'runs', 'hrr', 'bb'],
};
const NFL_PASS = ['passYds', 'comp', 'att', 'passTd', 'passRush'];
const NFL_CATCH = ['recYds', 'rec'];

// ---------- one pattern's notes ----------

// a note: { dir: +1 (says over / win / cover) | -1 | 0, text }
const note = (dir, text) => ({ dir, text });

// where a value ranks among the league's teams (1: the most)
const rankOf = (table, measure, teamId) => {
  const values = Object.entries(table)
    .map(([id, t]) => [id, measure(t)])
    .filter(([, v]) => has(v));
  const mine = values.find(([id]) => id === String(teamId));
  if (!mine || values.length < 8) return null;
  const sorted = [...values].sort((a, b) => b[1] - a[1]);
  const avg = values.reduce((s, [, v]) => s + v, 0) / values.length;
  return { rank: sorted.findIndex(([id]) => id === String(teamId)) + 1, of: values.length, value: mine[1], avg };
};

// where the opponent ranks in what it gives up in a stat (PARLAY's reasons
// too): { rank (1: gives up the most), of, value, avg, words ("MIA gives up
// 118.2 points a game") } or null
export const defenseRank = (lg, table, statKey, oppTeam) => {
  const d = DEFENSE[lg]?.[statKey];
  if (!d || !table || !oppTeam?.id) return null;
  const r = rankOf(table, d[0], oppTeam.id);
  return r ? { ...r, words: d[1](oppTeam.abbreviation, r.value) } : null;
};

const defenseNote = (lg, table, statKey, oppTeam) => {
  const r = defenseRank(lg, table, statKey, oppTeam);
  if (!r) return null;
  const quarter = Math.ceil(r.of / 4);
  const { words } = r;
  if (r.rank <= quarter) {
    return note(1, `${words}, the ${ord(r.rank)} most in the league (average ${fmt(r.avg)}).`);
  }
  if (r.rank > r.of - quarter) {
    return note(-1, `${words}, the ${ord(r.of + 1 - r.rank)} fewest in the league (average ${fmt(r.avg)}).`);
  }
  return null;
};

// what the betting lines expect a team to score, against its season average:
// { abbr, expect, avg }; the NHL and MLB (run and puck lines are always 1.5):
// the game total against both teams' averages: { total, both, unit }; or null
// (PARLAY's reasons too)
export const scoringOutlook = (lg, table, game, side, lines) => {
  const total = lines?.total?.line;
  if (!has(total) || !table || !SCORING[lg]) return null;
  const [own] = SCORING[lg];
  const mine = table[game[side]?.teamId];
  const other = table[game[side === 'home' ? 'away' : 'home']?.teamId];
  if (lg === 'nfl' || lg === 'nba') {
    const spread = lines?.[side]?.spreadLine;
    const avg = own(mine);
    if (!has(spread) || !has(avg)) return null;
    return { abbr: game[side]?.team?.abbreviation, expect: total / 2 - spread / 2, avg, unit: UNIT[lg] };
  }
  const a = own(mine);
  const b = own(other);
  if (!has(a) || !has(b)) return null;
  return { total, both: a + b, unit: UNIT[lg] };
};

// the stats that go with how much his team scores (scoringOutlook)
export const scoresWithTeam = (lg, statKey) => Boolean(SCORING_STATS[lg]?.includes(statKey));

const scoringNote = (lg, table, game, side, lines) => {
  const o = scoringOutlook(lg, table, game, side, lines);
  if (!o) return null;
  const { unit } = o;
  if (has(o.expect)) {
    const { expect, avg, abbr } = o;
    if (expect >= avg * 1.08)
      return note(1, `The betting lines expect ${abbr} to score ${fmt(expect)}, over their ${fmt(avg)} average.`);
    if (expect <= avg * 0.92)
      return note(-1, `The betting lines expect ${abbr} to score ${fmt(expect)}, under their ${fmt(avg)} average.`);
    return null;
  }
  const { total, both } = o;
  if (total >= both * 1.08)
    return note(1, `The total of ${fmt(total)} is over these teams' combined ${fmt(both)} ${unit} a game.`);
  if (total <= both * 0.92)
    return note(-1, `The total of ${fmt(total)} is under these teams' combined ${fmt(both)} ${unit} a game.`);
  return null;
};

// The NFL: a pass catcher whose team starts a QB who missed most of his run
const qbNote = async (lg, entry, table) => {
  const { player, stat, game, pattern } = entry;
  if (lg !== 'nfl' || !['recYds', 'rec', 'rushRec', 'td'].includes(stat.key)) return null;
  if (!['WR', 'TE', 'RB'].includes(player.position)) return null;
  const teamId = game[player.teamSide]?.teamId;
  const qb = await getStartingQb(teamId, game.season).catch(() => null);
  if (!qb?.id || String(qb.id) === String(player.id)) return null;
  const qbGames = await getPlayerHistory('nfl', qb.id, game.season).catch(() => []);
  const started = (g) => (g.stats?.passingAttempts || 0) >= 10;
  const run = (entry.games || []).slice(0, pattern.length);
  if (run.length < 4) return null;
  const qbStarts = new Set(qbGames.filter(started).map((g) => g.id));
  const inRun = run.filter((g) => qbStarts.has(g.id)).length;
  if (inRun >= run.length / 2) return null;
  const starts = qbGames.filter((g) => started(g) && g.season === game.season);
  const name = qb.name || 'The starting QB';
  if (!starts.length) return note(0, `New QB: ${name} hasn't started a game this season.`);
  const ypg = starts.reduce((s, g) => s + (g.stats?.passingYards || 0), 0) / starts.length;
  const teamAvg = direct(table?.[teamId], 'own.passing', 'passingYardsPerGame');
  const share = inRun ? `only ${inRun} of the ${run.length}` : `none of the ${run.length}`;
  const base = `New QB: ${name} started ${share} games in his run (${fmt(ypg)} passing yards a start`;
  if (has(teamAvg) && ypg <= teamAvg * 0.9) return note(-1, `${base}, the team averages ${fmt(teamAvg)}).`);
  if (has(teamAvg) && ypg >= teamAvg * 1.1) return note(1, `${base}, the team averages ${fmt(teamAvg)}).`);
  return note(0, `${base}).`);
};

const playerNotes = async (lg, entry, table, lines) => {
  const { player, stat, prop, game } = entry;
  const notes = [];
  const oppSide = player.teamSide === 'away' ? 'home' : 'away';
  const oppTeam = game[oppSide]?.team;
  const value = (g) => stat.value(g.stats || {});
  const games = entry.games || [];
  // the opponent's defense
  notes.push(defenseNote(lg, table, stat.key, oppTeam));
  // his games against them
  const vs = oppTeam ? games.filter((g) => (g.opp || '').split(' ').pop() === oppTeam.abbreviation) : [];
  if (vs.length >= 2) {
    const hits = vs.filter((g) => madeLine(value(g), prop)).length;
    const list = vs
      .slice(0, 4)
      .map((g) => fmt(value(g) || 0))
      .join(', ');
    const said = `Against ${oppTeam.abbreviation}: over in ${hits} of ${vs.length} (${list}${vs.length > 4 ? '…' : ''}).`;
    if (hits / vs.length >= 0.75) notes.push(note(1, said));
    else if (hits / vs.length <= 0.25) notes.push(note(-1, said));
  }
  // his season against the line (two-sided lines)
  if (!has(prop.atLeast)) {
    const season = games.filter((g) => g.season === game.season || !g.season);
    if (season.length >= 5) {
      const hits = season.filter((g) => madeLine(value(g), prop)).length;
      const avg = season.reduce((s, g) => s + (value(g) || 0), 0) / season.length;
      const said = `This season: averaging ${fmt(avg)}, over the line in ${hits} of ${season.length}.`;
      if (hits / season.length >= 0.62) notes.push(note(1, said));
      else if (hits / season.length <= 0.38) notes.push(note(-1, said));
    }
    // the price
    const p = fairOver(prop.over, prop.under);
    if (has(p) && p >= 0.58) notes.push(note(1, `DraftKings' prices make the over ${Math.round(p * 100)}% likely.`));
    else if (has(p) && p <= 0.42)
      notes.push(note(-1, `DraftKings' prices make the under ${Math.round((1 - p) * 100)}% likely.`));
  }
  // how much his team is expected to score
  if (SCORING_STATS[lg]?.includes(stat.key)) notes.push(scoringNote(lg, table, game, player.teamSide, lines));
  // a new QB
  notes.push(await qbNote(lg, entry, table).catch(() => null));
  return notes.filter(Boolean);
};

const teamNotes = (lg, entry, table, lines) => {
  const { market, side, game } = entry;
  const notes = [];
  const other = side === 'home' ? 'away' : 'home';
  const abbr = game[side]?.team?.abbreviation;
  if (market === 'winner') {
    const mine = lines?.[side]?.moneyLine;
    const theirs = lines?.[other]?.moneyLine;
    const p = fairOver(mine, theirs);
    if (has(p) && p >= 0.62) notes.push(note(1, `DraftKings makes ${abbr} a ${Math.round(p * 100)}% chance to win.`));
    else if (has(p) && p <= 0.38)
      notes.push(note(-1, `DraftKings makes ${abbr} only a ${Math.round(p * 100)}% chance to win.`));
  }
  // their season in this market
  const rows = (entry.games || []).filter((r) => has(r[market]) && r[market] !== 0);
  if (rows.length >= 6 && market !== 'total') {
    const yes = rows.filter((r) => r[market] > 0).length;
    const word = market === 'winner' ? 'won' : 'covered';
    const said = `They've ${word} ${yes} of their last ${rows.length}.`;
    if (yes / rows.length >= 0.65) notes.push(note(1, said));
    else if (yes / rows.length <= 0.35) notes.push(note(-1, said));
  }
  if (market === 'total' && table && has(lines?.total?.line)) {
    const [own, allows] = SCORING[lg];
    const a = table[game[side]?.teamId];
    const b = table[game[other]?.teamId];
    const parts = [own(a), allows(b), own(b), allows(a)];
    if (parts.every(has)) {
      const expect = (parts[0] + parts[1]) / 2 + (parts[2] + parts[3]) / 2;
      const total = lines.total.line;
      const margin = lg === 'nfl' || lg === 'nba' ? 1.04 : 1.07;
      const said = `What both teams score and allow points to about ${fmt(expect)} ${UNIT[lg]}, against the total of ${fmt(total)}.`;
      if (expect >= total * margin) notes.push(note(1, said));
      else if (expect <= total / margin) notes.push(note(-1, said));
    }
  }
  return notes;
};

// ---------- patterns that go together ----------

const dirOf = (e) => (e.kind === 'team' ? (e.next === 'O' ? 1 : -1) : e.side === 'over' ? 1 : -1);
const nameOf = (e) => {
  if (e.kind !== 'team') return `${e.player.name}'s ${e.stat.label.toLowerCase()} (${e.side.toUpperCase()} due)`;
  const abbr = e.team?.abbreviation || '';
  const words = { winner: ['a win', 'a loss'], spread: ['a cover', 'no cover'], total: ['an over', 'an under'] }[
    e.market
  ];
  const what = { winner: 'moneyline', spread: 'spread', total: 'over/under' }[e.market];
  return `${abbr}'s ${what} run (${e.next === 'O' ? words[0] : words[1]} due)`;
};

// +1: the two say the same thing, -1: they clash, 0: unrelated
const linkOf = (lg, a, b) => {
  if (a === b || String(a.game?.id) !== String(b.game?.id)) return 0;
  const team = (e) => (e.kind === 'team' ? e.side : e.player.teamSide);
  if (a.kind === 'team' && b.kind === 'team') {
    if (a.market !== b.market || a.side === b.side) return 0;
    // one game total: both say over (or under); moneyline / spread: one wins as the other loses
    return a.market === 'total' ? dirOf(a) * dirOf(b) : -dirOf(a) * dirOf(b);
  }
  const [t, p] = a.kind === 'team' ? [a, b] : b.kind === 'team' ? [b, a] : [null, null];
  if (t) {
    return t.market === 'total' && SCORING_STATS[lg]?.includes(p.stat.key) ? dirOf(t) * dirOf(p) : 0;
  }
  if (lg === 'nfl' && team(a) === team(b)) {
    const pair =
      (NFL_PASS.includes(a.stat.key) && NFL_CATCH.includes(b.stat.key)) ||
      (NFL_CATCH.includes(a.stat.key) && NFL_PASS.includes(b.stat.key));
    return pair ? dirOf(a) * dirOf(b) : 0;
  }
  return 0;
};

// ---------- all together ----------

// the bet if the pattern breaks: "UNDER 274.5 PASSING YARDS (-109)", "CAR +5.5 (-112)"
const breakBetText = (e) => {
  if (e.kind === 'team') {
    const b = e.breakBet;
    return b ? `${b.text}${has(b.price) ? ` (${fmtOdds(b.price)})` : ''}` : '';
  }
  const flip = e.side === 'over' ? 'under' : 'over';
  const price = flip === 'over' ? e.prop.over : e.prop.under;
  const line =
    has(e.prop.atLeast) && flip === 'over' ? `${e.prop.atLeast}+` : `${flip.toUpperCase()} ${fmt(e.prop.line)}`;
  return `${line} ${e.stat.label}${has(price) ? ` (${fmtOdds(price)})` : ''}`;
};

// Adds entry.evidence = { notes: [{ kind: 'for' | 'against' | 'note' | 'with' |
// 'clash' (another pattern in the game that agrees / clashes), text }],
// verdict: null | { kind: 'break' | 'backed', text } } to each of `entries`;
// pool: every pattern found (for the ones that go together), default entries.
export const addEvidence = async ({ lg, entries, pool = entries }) => {
  if (!entries.length) return entries;
  const season = entries[0].game?.season;
  const table = season ? await getTeamTable(lg, season).catch(() => null) : null;
  const linesOf = new Map();
  const lines = (game) => {
    if (!linesOf.has(game.id))
      linesOf.set(
        game.id,
        picksForGame(lg, game)
          .then((p) => p?.lines || null)
          .catch(() => null),
      );
    return linesOf.get(game.id);
  };
  await Promise.all(
    entries.map(async (entry) => {
      const gameLines = await lines(entry.game);
      const raw =
        entry.kind === 'team'
          ? teamNotes(lg, entry, table, gameLines)
          : await playerNotes(lg, entry, table, gameLines).catch(() => []);
      const due = dirOf(entry);
      // patterns in the same game that go with it, or against it
      const agree = [];
      const clash = [];
      pool.forEach((other) => {
        const link = linkOf(lg, entry, other);
        if (link > 0) agree.push(nameOf(other));
        else if (link < 0) clash.push(nameOf(other));
      });
      const notes = raw.map((n) => ({
        kind: n.dir === 0 ? 'note' : n.dir === due ? 'for' : 'against',
        text: n.text,
      }));
      // other patterns are mentioned, but only the evidence counts toward the verdict
      const backing = notes.filter((n) => n.kind === 'for').length;
      const against = notes.filter((n) => n.kind === 'against').length;
      if (agree.length) notes.push({ kind: 'with', text: `${agree.slice(0, 3).join(', ')}.` });
      if (clash.length) notes.push({ kind: 'clash', text: `${clash.slice(0, 3).join(', ')}.` });
      let verdict = null;
      if (against >= 2 && against >= backing * 2) {
        const bet = breakBetText(entry);
        verdict = {
          kind: 'break',
          text: `LIKELY TO BREAK: ${against} signs point the other way${bet ? `, to ${bet}` : ''}.`,
        };
      } else if (backing >= 2 && backing >= against * 2) {
        verdict = { kind: 'backed', text: `BACKED UP: ${backing} signs agree with it.` };
      }
      // eslint-disable-next-line no-param-reassign
      entry.evidence = { notes, verdict };
    }),
  );
  return entries;
};
