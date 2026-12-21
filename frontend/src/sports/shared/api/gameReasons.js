// THE REASON ROWS UNDER EVERY PICK (BETTING MODEL 1.1, Dec 21): LINES' winner /
// spread / total picks and PARLAY's game line legs. Short lines, green when
// they back the pick, red when they're against it, the history first:
//   VS <OPP>      head to head over several seasons (SU, against the spread, over/under)
//   AS FAVOURITE / AS UNDERDOG   this season in the same role (by the line)
//   AT HOME / ON THE ROAD        this season at this venue
//   LAST 10       form: straight up, against the spread, over/under
//   AFTER A LOSS / AFTER A WIN   this season after the same result
//   REST          back-to-backs, extra days off; the NFL: a bye, a short week
//   INJURIES      a team's season leader listed out (ESPN's injury report)
//   LINE MOVE     where the line has gone since it opened
// Everything comes from real data: ESPN's team schedules (scores), the lines
// the model stored for each finished game this season (the stored grades: one
// spread and one total per game, with the line), the NFL / NBA head-to-head
// files (public/models, every game since 2020 / 2024 with who covered and
// whether it went over), ESPN's injury report and season leaders, and the
// game's own opening and current lines. A row only shows with enough games
// behind it and a clear lean; nothing is filled in when the data isn't there.
import { fetchJson } from './http';
import { espnUrls } from './endpoints';
import { getTeamSchedule } from './espnService';
import { fmtLine, fmtOdds, impliedProbability } from './betting';
import { dataAbbr, loadTeamModel } from './teamModels';
import { getLeagueTeamSchedule, LEAGUES } from '../league/leagueApi';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const has = (v) => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
const row = (cat, text, tone = null) => ({ cat, text, tone });

// how many games a record needs, and how far it must lean, to be a reason
const MIN = { h2h: 4, form: 6, role: 5, venue: 5, after: 4, season: 10 };
const LEAN = { h2h: 0.7, form: 0.7, role: 0.65, venue: 0.65, after: 0.7, season: 0.62 };
const FORM_GAMES = 10;
const STORED_WINDOW = 40; // the most recent games a team's records look at (MLB / NHL seasons are long)
const H2H_MAX = 8;

// ---------- the data ----------

// The team's games this season (NFL: regular season, plus the playoffs once
// they're on), oldest first.
const scheduleOf = async (lg, teamId, game) => {
  if (!teamId) return [];
  if (lg !== 'nfl') return getLeagueTeamSchedule(lg, teamId, game.season).catch(() => []);
  const parts = await Promise.all([
    getTeamSchedule(teamId, game.season, 2).catch(() => []),
    game.seasonType === 3 ? getTeamSchedule(teamId, game.season, 3).catch(() => []) : [],
  ]);
  return parts.flat();
};

const finished = (g, before) =>
  g?.status?.state === 'post' && has(g.home?.score) && has(g.away?.score) && new Date(g.date).getTime() < before;

// "BOS -5.5" -> { abbr, line }; "OVER 220.5" -> 220.5; "BOS ML" with its price
const parseSpread = (label) => {
  const m = String(label || '').match(/^(\S+)\s+(PK|[+-]?\d+(?:\.\d+)?)$/i);
  return m ? { abbr: m[1], line: /pk/i.test(m[2]) ? 0 : Number(m[2]) } : null;
};
const parseTotal = (label) => {
  const m = String(label || '').match(/^(OVER|UNDER)\s+(\d+(?:\.\d+)?)$/i);
  return m ? Number(m[2]) : null;
};

// One finished game from the team's side, with the lines the model stored for
// it (its grade) where there are any.
const resultOf = async (g, teamId, grader) => {
  const home = g.home?.teamId === String(teamId);
  const mine = home ? g.home : g.away;
  const opp = home ? g.away : g.home;
  const margin = Number(mine.score) - Number(opp.score);
  const grade = grader ? await grader({ ...g, status: { ...(g.status || {}), state: 'post' } }).catch(() => null) : null;
  const bet = (key) => grade?.bets?.find((b) => b.key === key);
  const sp = parseSpread(bet('spread')?.label);
  let myLine = null;
  if (sp && sp.abbr === mine.team?.abbreviation) myLine = sp.line;
  else if (sp && sp.abbr === opp.team?.abbreviation) myLine = -sp.line;
  const total = parseTotal(bet('total')?.label);
  // favourite or underdog: by the spread, else by the winner pick's price
  let fav = myLine !== null && myLine !== 0 ? myLine < 0 : null;
  const ml = bet('winner');
  if (fav === null && ml && Math.abs(ml.price) >= 100) {
    const mlAbbr = String(ml.label || '').split(' ')[0];
    const pickFav = ml.price < 0;
    fav = mlAbbr === mine.team?.abbreviation ? pickFav : !pickFav;
  }
  return {
    id: g.id,
    date: g.date,
    season: g.season,
    home,
    oppAbbr: opp.team?.abbreviation || '',
    oppId: opp.teamId,
    margin,
    ats: myLine !== null ? margin + myLine : null,
    ou: total !== null ? Number(mine.score) + Number(opp.score) - total : null,
    fav,
  };
};

// The ESPN summary's injury report and each team's season leaders.
const summaryUrl = (lg, id) =>
  lg === 'nfl' ? espnUrls.summary(id) : `https://site.api.espn.com/apis/site/v2/sports/${LEAGUES[lg].path}/summary?event=${id}`;
const LEADER_NAMES = {
  nfl: { passingYards: 'passing leader', rushingYards: 'rushing leader', receivingYards: 'receiving leader' },
  nba: { pointsPerGame: 'top scorer', assistsPerGame: 'assists leader', reboundsPerGame: 'rebounds leader' },
  nhl: { goals: 'goals leader', points: 'points leader', assists: 'assists leader' },
};
const OUT = /^(out|doubtful|injured reserve|suspension|suspended)$/i;
const keyPlayersOut = async (lg, game) => {
  const names = LEADER_NAMES[lg];
  if (!names || game.status?.state !== 'pre') return {};
  const json = await fetchJson(summaryUrl(lg, game.id), { ttlMs: 10 * 60 * 1000 }).catch(() => null);
  if (!json) return {};
  const out = {};
  ['home', 'away'].forEach((side) => {
    const teamId = String(game[side]?.teamId || '');
    const injured = new Map(
      (json.injuries || [])
        .filter((t) => String(t.team?.id) === teamId)
        .flatMap((t) => t.injuries || [])
        .filter((i) => OUT.test(String(i.status || '').trim()))
        .map((i) => [String(i.athlete?.id || ''), i]),
    );
    const leaders = (json.leaders || []).find((t) => String(t.team?.id) === teamId)?.leaders || [];
    const seen = new Set();
    out[side] = leaders
      .filter((c) => names[c.name])
      .map((c) => ({ what: names[c.name], athlete: c.leaders?.[0]?.athlete }))
      .filter((l) => l.athlete?.id && injured.has(String(l.athlete.id)))
      .filter((l) => (seen.has(l.athlete.id) ? false : seen.add(l.athlete.id)))
      .map((l) => ({ name: l.athlete.shortName || l.athlete.displayName, what: l.what }));
  });
  return out;
};

// Head to head: the NFL / NBA files (every game since 2020 / 2024, with who
// covered and whether it went over), plus this season's meetings after the
// file ends; MLB / NHL: the home team's schedules this season and the two
// before (straight up; against the line and the total where the model stored
// that game's lines). From the home team's side, newest last.
const headToHead = async (lg, game, homeResults, grader, season) => {
  const homeAbbr = game.home?.team?.abbreviation;
  const awayAbbr = game.away?.team?.abbreviation;
  const awayId = String(game.away?.teamId || '');
  const before = new Date(game.date).getTime() - 3 * HOUR;
  const thisSeason = homeResults.filter((r) => String(r.oppId) === awayId);
  if (lg === 'nfl' || lg === 'nba') {
    const tm = await loadTeamModel(lg).catch(() => null);
    const h = dataAbbr(lg, homeAbbr);
    const a = dataAbbr(lg, awayAbbr);
    const through = tm?.history?.through || '';
    const rows = (tm?.history?.h2h?.[[h, a].sort().join('|')] || []).filter((r) => r[6] && new Date(r[6]).getTime() < before - 12 * HOUR);
    const fromFile = rows.map((r) => {
      const homeSide = r[1] === h; // r[1] is that game's home team
      const won = r[2] === h;
      return {
        season: r[0],
        date: r[6],
        home: homeSide,
        margin: won ? Math.abs(r[3]) : -Math.abs(r[3]),
        ats: r[4] ? (r[4] === h ? 1 : -1) : null,
        ou: r[5] === 1 ? 1 : r[5] === 0 ? -1 : null,
      };
    });
    const later = thisSeason.filter((r) => !through || String(r.date).slice(0, 10) > through);
    return [...fromFile, ...later].slice(-H2H_MAX);
  }
  // (a day's games carry no season number: it comes from the team's schedule;
  // without one, only this season's meetings)
  if (!Number.isFinite(Number(season))) return thisSeason.slice(-H2H_MAX);
  const past = await Promise.all(
    [1, 2].map((back) =>
      getLeagueTeamSchedule(lg, game.home?.teamId, Number(season) - back)
        .then((gs) => gs.filter((g) => finished(g, before) && (g.home?.teamId === awayId || g.away?.teamId === awayId)))
        .catch(() => []),
    ),
  );
  const older = await Promise.all(past.flat().map((g) => resultOf(g, game.home?.teamId, grader)));
  const seen = new Set();
  return [...older, ...thisSeason]
    .filter((r) => (seen.has(r.id) ? false : seen.add(r.id)))
    .sort((x, y) => new Date(x.date) - new Date(y.date))
    .slice(-H2H_MAX);
};

// Everything the rows are made from, for one game: { home, away, h2h, out }.
// grader: modelGrading's graderFor(lg) (the stored grades: past games' lines).
const factsMemo = new Map();
export const gameFacts = (lg, game, { grader = null } = {}) => {
  const key = `${lg}:${game.id}:${game.status?.state}`;
  const hit = factsMemo.get(key);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.promise;
  const promise = (async () => {
    const before = new Date(game.date).getTime() - 3 * HOUR;
    const teams = {};
    await Promise.all(
      ['home', 'away'].map(async (side) => {
        const teamId = game[side]?.teamId;
        const ids = new Set();
        const sched = (await scheduleOf(lg, teamId, game)).filter(
          (g) => finished(g, before) && g.id !== game.id && (ids.has(g.id) ? false : ids.add(g.id)),
        );
        const recent = sched.slice(-STORED_WINDOW);
        const results = await Promise.all(recent.map((g) => resultOf(g, teamId, grader)));
        const last = sched[sched.length - 1];
        teams[side] = {
          abbr: game[side]?.team?.abbreviation || side.toUpperCase(),
          results,
          seasonGames: sched.length,
          restDays: last ? Math.round((new Date(game.date).getTime() - new Date(last.date).getTime()) / DAY) : null,
        };
      }),
    );
    const season = game.season || teams.home.results[teams.home.results.length - 1]?.season || null;
    const [h2h, out] = await Promise.all([
      headToHead(lg, game, teams.home.results, grader, season).catch(() => []),
      keyPlayersOut(lg, game).catch(() => ({})),
    ]);
    return { lg, home: teams.home, away: teams.away, h2h, out };
  })();
  factsMemo.set(key, { at: Date.now(), promise });
  promise.catch(() => factsMemo.delete(key));
  return promise;
};

// ---------- records ----------

const sign = (v) => (v > 0 ? 1 : v < 0 ? -1 : 0);
// { w, l, p, n } over the games that have the value
const tally = (list, field) => {
  const vals = list.map((r) => r[field]).filter((v) => v !== null && v !== undefined);
  const w = vals.filter((v) => sign(v) > 0).length;
  const l = vals.filter((v) => sign(v) < 0).length;
  return { w, l, p: vals.length - w - l, n: vals.length };
};
const rateOf = (t) => (t.w + t.l ? t.w / (t.w + t.l) : null);
const rec = (t) => `${t.w}-${t.l}${t.p ? `-${t.p}` : ''}`;
// green when the record backs the pick, red when it's against it, null when
// it doesn't lean far enough (mine: the record is the picked team's / side's)
const toneOf = (t, lean, mine) => {
  const r = rateOf(t);
  if (r === null) return null;
  if (r >= lean) return mine ? 'for' : 'against';
  if (r <= 1 - lean) return mine ? 'against' : 'for';
  return null;
};
const leans = (t, min, lean) => t.n >= min && toneOf(t, lean, true) !== null;

const FIELD = { winner: 'margin', spread: 'ats' };
// against the line: ATS (NFL, NBA), on the puck line / run line (always 1.5)
const LINE_WORD = { nhl: 'PL', mlb: 'RL' };
const lineWord = (lg) => LINE_WORD[lg] || 'ATS';
const days = (n) => `${n} day${n === 1 ? '' : 's'} off`;
const sinceOf = (list) => {
  const first = list[0];
  if (!first) return '';
  const y = first.date ? new Date(first.date).getFullYear() : first.season;
  return y ? ` since ${y}` : '';
};

// the team's role in this game by the line (spread, else moneyline)
const roleOf = (odds, side) => {
  const line = odds?.[side]?.spreadLine ?? (side === 'home' ? odds?.homeSpread : has(odds?.homeSpread) ? -odds.homeSpread : null);
  if (has(line) && Number(line) !== 0 && Math.abs(line) !== 1.5) return Number(line) < 0 ? 'fav' : 'dog';
  const me = odds?.[side]?.moneyLine;
  const them = odds?.[side === 'home' ? 'away' : 'home']?.moneyLine;
  if (has(me) && has(them) && Math.abs(me) >= 100 && Math.abs(them) >= 100) return me < them ? 'fav' : 'dog';
  return null;
};

// ---------- rows for a pick ----------

const teamRows = (lg, game, facts, market, side, odds) => {
  const other = side === 'home' ? 'away' : 'home';
  const T = facts[side];
  const O = facts[other];
  const field = FIELD[market];
  const rows = [];
  const add = (r) => r && rows.push(r);

  // head to head (from the home team's side in facts.h2h)
  const meet = facts.h2h.map((r) => (side === 'home' ? r : { ...r, margin: -r.margin, ats: r.ats === null ? null : -r.ats }));
  const h = tally(meet, field);
  if (leans(h, MIN.h2h, LEAN.h2h)) {
    const withLine = meet.filter((r) => r[field] !== null && r[field] !== undefined);
    add(row(`VS ${O.abbr}`, `${T.abbr} ${rec(h)}${market === 'spread' ? ` ${lineWord(lg)}` : ''} in the last ${h.n} meetings${sinceOf(withLine)}`, toneOf(h, LEAN.h2h, true)));
  }

  // this season in the same role (by the line): against the spread for both
  // markets (straight up shown beside it for the moneyline)
  [
    [side, true],
    [other, false],
  ].forEach(([s, mine]) => {
    const role = roleOf(odds, s);
    if (!role) return;
    const team = facts[s];
    const inRole = team.results.filter((r) => r.fav === (role === 'fav'));
    const ats = tally(inRole, 'ats');
    const su = tally(inRole, 'margin');
    // judged against the line (a favourite's or an underdog's wins aren't
    // 50-50), except a hockey / baseball moneyline: its line is always 1.5,
    // so wins tell more there
    const judge = market === 'winner' && LINE_WORD[lg] ? su : ats;
    if (!leans(judge, MIN.role, LEAN.role)) return;
    const words = role === 'fav' ? 'as a favourite' : 'as an underdog';
    const L = lineWord(lg);
    add(
      row(
        role === 'fav' ? 'AS FAVOURITE' : 'AS UNDERDOG',
        market === 'winner' ? `${team.abbr} ${rec(su)}${ats.n ? `, ${rec(ats)} ${L}` : ''} ${words}` : `${team.abbr} ${rec(ats)} ${L} ${words}`,
        toneOf(judge, LEAN.role, mine),
      ),
    );
  });

  // at this venue
  [
    [side, true],
    [other, false],
  ].forEach(([s, mine]) => {
    const team = facts[s];
    const atHome = s === 'home';
    const t = tally(team.results.filter((r) => r.home === atHome), field);
    if (leans(t, MIN.venue, LEAN.venue)) {
      add(row(atHome ? 'AT HOME' : 'ON THE ROAD', `${team.abbr} ${rec(t)}${market === 'spread' ? ` ${lineWord(lg)}` : ''} ${atHome ? 'at home' : 'on the road'}`, toneOf(t, LEAN.venue, mine)));
    }
  });

  // form: the last 10
  [
    [side, true],
    [other, false],
  ].forEach(([s, mine]) => {
    const team = facts[s];
    const t = tally(team.results.slice(-FORM_GAMES), field);
    if (leans(t, MIN.form, LEAN.form)) add(row('LAST 10', `${team.abbr} ${rec(t)}${market === 'spread' ? ` ${lineWord(lg)}` : ''} in the last ${t.n}`, toneOf(t, LEAN.form, mine)));
  });

  // after the same result as their last game
  [
    [side, true],
    [other, false],
  ].forEach(([s, mine]) => {
    const team = facts[s];
    const list = team.results;
    const last = list[list.length - 1];
    if (!last || last.margin === 0) return;
    const lost = last.margin < 0;
    const after = list.slice(1).filter((r, i) => (lost ? list[i].margin < 0 : list[i].margin > 0));
    const t = tally(after, field);
    if (leans(t, MIN.after, LEAN.after)) {
      add(row(lost ? 'AFTER A LOSS' : 'AFTER A WIN', `${team.abbr} ${rec(t)}${market === 'spread' ? ` ${lineWord(lg)}` : ''} after a ${lost ? 'loss' : 'win'}`, toneOf(t, LEAN.after, mine)));
    }
  });

  // rest (the NBA and NHL: back-to-backs and extra days off; the NFL: a bye, a short week)
  const rT = T.restDays;
  const rO = O.restDays;
  if (has(rT) && has(rO) && T.seasonGames && O.seasonGames) {
    if (lg === 'nba' || lg === 'nhl') {
      if (rT === 1 && rO > 1) add(row('REST', `${T.abbr} on a back-to-back, ${O.abbr} ${days(rO - 1)}`, 'against'));
      else if (rO === 1 && rT > 1) add(row('REST', `${O.abbr} on a back-to-back, ${T.abbr} ${days(rT - 1)}`, 'for'));
      else if (Math.abs(rT - rO) >= 2 && Math.min(rT, rO) <= 3) {
        add(row('REST', `${rT > rO ? T.abbr : O.abbr} ${days(Math.max(rT, rO) - 1)}, ${rT > rO ? O.abbr : T.abbr} ${Math.min(rT, rO) - 1}`, rT > rO ? 'for' : 'against'));
      }
    } else if (lg === 'nfl') {
      const bye = (r) => r >= 13;
      const short = (r) => r <= 5;
      if (bye(rT) && !bye(rO)) add(row('REST', `${T.abbr} off a bye`, 'for'));
      if (bye(rO) && !bye(rT)) add(row('REST', `${O.abbr} off a bye`, 'against'));
      if (short(rT) && !short(rO)) add(row('REST', `${T.abbr} on a short week (${rT} days)`, 'against'));
      if (short(rO) && !short(rT)) add(row('REST', `${O.abbr} on a short week (${rO} days)`, 'for'));
    }
  }

  // key players out
  [
    [other, 'for'],
    [side, 'against'],
  ].forEach(([s, tone]) => {
    const out = facts.out?.[s] || [];
    if (out.length) add(row('INJURIES', `${facts[s].abbr} without ${out.slice(0, 2).map((p) => `${p.name} (${p.what})`).join(', ')}`, tone));
  });

  // line move since the open
  if (market === 'spread' && lg !== 'mlb' && lg !== 'nhl') {
    const open = odds?.[side]?.openSpreadLine;
    const now = odds?.[side]?.spreadLine;
    if (has(open) && has(now) && Math.abs(now - open) >= 1) {
      add(row('LINE MOVE', `${T.abbr} opened ${fmtLine(open)}, now ${fmtLine(now)}`, now < open ? 'for' : 'against'));
    }
  } else {
    const open = odds?.[side]?.openMoneyLine;
    const now = odds?.[side]?.moneyLine;
    if (has(open) && has(now) && Math.abs(open) >= 100 && Math.abs(now) >= 100) {
      const moved = impliedProbability(now) - impliedProbability(open);
      if (Math.abs(moved) >= 3) add(row('LINE MOVE', `${T.abbr} opened ${fmtOdds(open)}, now ${fmtOdds(now)}`, moved > 0 ? 'for' : 'against'));
    }
  }
  return rows;
};

const totalRows = (lg, game, facts, side, odds) => {
  const over = side === 'over';
  const rows = [];
  const add = (r) => r && rows.push(r);
  // each record counts overs; it backs an over pick when overs lead
  const h = tally(facts.h2h, 'ou');
  if (leans(h, MIN.h2h, LEAN.h2h)) {
    add(row(`${facts.away.abbr} @ ${facts.home.abbr}`, `Over ${rec(h)} in the last ${h.n} meetings${sinceOf(facts.h2h.filter((r) => r.ou !== null))}`, toneOf(h, LEAN.h2h, over)));
  }
  ['away', 'home'].forEach((s) => {
    const team = facts[s];
    const last = tally(team.results.slice(-FORM_GAMES), 'ou');
    if (leans(last, MIN.form, LEAN.form)) {
      add(row('LAST 10', `${team.abbr} games: over ${rec(last)} in the last ${last.n}`, toneOf(last, LEAN.form, over)));
      return;
    }
    const all = tally(team.results, 'ou');
    if (leans(all, MIN.season, LEAN.season)) {
      add(row(team.seasonGames > STORED_WINDOW ? `LAST ${all.n}` : 'THIS SEASON', `${team.abbr} games: over ${rec(all)}`, toneOf(all, LEAN.season, over)));
    }
  });
  const scorers = ['away', 'home'].flatMap((s) => (facts.out?.[s] || []).filter((p) => /scorer|goals|points|passing|receiving|rushing/.test(p.what)).map((p) => `${facts[s].abbr} ${p.name}`));
  if (scorers.length) add(row('INJURIES', `Out: ${scorers.slice(0, 2).join(', ')}`, over ? 'against' : 'for'));
  const open = odds?.total?.openLine;
  const now = odds?.total?.line;
  const step = lg === 'mlb' || lg === 'nhl' ? 0.5 : 1;
  if (has(open) && has(now) && Math.abs(now - open) >= step) {
    add(row('LINE MOVE', `Opened ${open}, now ${now}`, (now > open) === over ? 'for' : 'against'));
  }
  return rows;
};

const HISTORY_ROWS = 6; // the most history rows a pick shows

// The history rows for one side of one market: market 'winner' | 'spread'
// (side 'home' | 'away') or 'total' (side 'over' | 'under').
export const historyRows = (lg, game, facts, market, side, odds) => {
  if (!facts) return [];
  const rows = market === 'total' ? totalRows(lg, game, facts, side, odds) : teamRows(lg, game, facts, market, side, odds);
  return rows.slice(0, HISTORY_ROWS);
};

// how many of the rows back the pick (and go against it)
export const rowCounts = (rows) => ({
  for: (rows || []).filter((r) => r.tone === 'for').length,
  against: (rows || []).filter((r) => r.tone === 'against').length,
});

// ---------- the model's own rows (after the history) ----------

const noVig = (mine, theirs) => {
  if (!has(mine) || !has(theirs) || Math.abs(mine) < 100 || Math.abs(theirs) < 100) return null;
  const a = impliedProbability(mine);
  const b = impliedProbability(theirs);
  return (a / (a + b)) * 100;
};

// SPOT (a backtested rule, green) or BASIS (what a pick with no rule goes on),
// ESPN's win chance against the market's, and the price.
export const modelRows = (pick, odds, predictor = null) => {
  if (!pick) return [];
  const rows = [];
  if (pick.basis) rows.push(row(pick.bet ? 'SPOT' : 'BASIS', pick.basis, pick.bet ? 'for' : null));
  if (pick.key === 'winner' && (pick.side === 'home' || pick.side === 'away')) {
    const other = pick.side === 'home' ? 'away' : 'home';
    const market = noVig(odds?.[pick.side]?.moneyLine, odds?.[other]?.moneyLine);
    const espn = has(predictor?.home) ? (pick.side === 'home' ? predictor.home : 100 - predictor.home) : null;
    if (market !== null && espn !== null) {
      const gap = espn - market;
      rows.push(row('ESPN MODEL', `${Math.round(espn)}% to win; the price says ${Math.round(market)}%`, gap >= 3 ? 'for' : gap <= -3 ? 'against' : null));
    }
  }
  return rows;
};

// A pick's rows: the history first, then the model's.
export const pickRows = (lg, game, facts, pick, odds, predictor = null) => {
  if (!pick?.side) return [];
  return [...historyRows(lg, game, facts, pick.key, pick.side, odds), ...modelRows(pick, odds, predictor)];
};
