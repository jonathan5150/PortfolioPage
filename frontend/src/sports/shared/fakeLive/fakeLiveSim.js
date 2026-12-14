// FAKE LIVE GAME (SETTINGS, a testing tool): one game on the page played out
// as a made-up live game, so a live card can be looked at and worked on when
// nothing is on. The game is the real one's teams, date and id with a
// simulated game laid over it: the score, clock, period, plays (with the
// teams' real leaders' names where ESPN lists them), down and distance or
// count and runners, timeouts, each period's points, and win chances play by
// play (for the scoreboard's fill). It runs at a broadcast's pace (Dec 13):
// the game clock runs in real time between plays and stops where a real one
// does (an incomplete pass, a score, a timeout, a change of possession, free
// throws, a whistle), so an NFL game takes about two hours, the others a bit
// less; breaks are shorter than real ones (5 minute halftimes). Then the
// final shows for FINAL_MS, and a new game starts.
//
// Pure functions (no React): fakeGameAt(lg, game, elapsedMs) gives the game
// as the page would get it from ESPN at that moment, with game.fake = { real,
// summary } (the real game, and what a summary of the fake one would hold:
// winChances, scoringPlays, latestPlay). useFakeLive.js puts it on the page.

export const FINAL_MS = 2 * 60 * 1000; // the final, before the next game starts
// each game joins about three quarters of the way through (Dec 13), so the
// page has a game well under way at once
export const START_SHARE = 0.75;

// the sports on a clock: periods, their length in seconds, and the breaks
// after a period: ['half', seconds] for halftime, ['end', seconds] between
// quarters / an intermission
const CLOCK = {
  nfl: { periods: 4, seconds: 15 * 60, breaks: { 1: ['end', 120], 2: ['half', 300], 3: ['end', 120] } },
  nba: { periods: 4, seconds: 12 * 60, breaks: { 1: ['end', 120], 2: ['half', 300], 3: ['end', 120] } },
  nhl: { periods: 3, seconds: 20 * 60, breaks: { 1: ['end', 300], 2: ['end', 300] } },
};

// How long the clock stays stopped after each kind of play (seconds, give or
// take 30%): the extra point, kickoff and commercial after a touchdown, a
// timeout's break, free throws... (`default`: plays where the clock runs on;
// an NFL play out of bounds stops it, `outOfBounds`). Baseball has no clock:
// each play simply shows this long (a count mid at-bat, its result, an
// inning's change).
const STOPPED = {
  nfl: {
    Kickoff: 25,
    'Pass Incompletion': 30,
    Punt: 50,
    'Field Goal Good': 150,
    'Field Goal Missed': 45,
    'Rushing Touchdown': 180,
    'Passing Touchdown': 180,
    'Pass Interception Return': 60,
    'Fumble Recovery (Opponent)': 60,
    Timeout: 100,
    'Two-minute warning': 130,
    'End of Half': 0,
    default: 0,
    outOfBounds: 30,
  },
  nba: {
    'Made Shot': 6,
    'Missed Shot': 3,
    'Free Throw': 45,
    Turnover: 14,
    Timeout: 130,
    Jumpball: 5,
    'End Period': 0,
    default: 5,
  },
  nhl: { Goal: 75, Penalty: 50, Faceoff: 10, Shot: 18, Hit: 0, 'End Period': 0, default: 8 },
  mlb: { Pitch: 45, 'Play Result': 35, 'Start Inning': 15, 'End Inning': 90, default: 30 },
};
export const FAKE_LIVE_SPORTS = ['nfl', 'nba', 'nhl', 'mlb'];

// ---------- helpers ----------

// a seeded random number generator (mulberry32), so a game plays out the same
// way every time it's drawn
const hash = (text) => {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};
const seeded = (seed) => {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};
const between = (rng, lo, hi) => lo + Math.floor(rng() * (hi - lo + 1));
const pickOne = (rng, list) => list[Math.floor(rng() * list.length)];
const gauss = (rng, mean, sd) => {
  const u = Math.max(rng(), 1e-9);
  const v = rng();
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const ordinal = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
const mmss = (secs) => `${Math.floor(secs / 60)}:${String(Math.floor(secs % 60)).padStart(2, '0')}`;
const other = (side) => (side === 'away' ? 'home' : 'away');
const yardsText = (n) => `${n} yard${Math.abs(n) === 1 ? '' : 's'}`;

// The home team's chance to win: the lead against how much the margin can
// still move in the time left (each sport's spread of final margins), as a
// logistic curve; 0.01-0.99 until the game is over.
const MARGIN_SD = { nfl: 13.5, nba: 12, nhl: 2.3, mlb: 4 };
const winChance = (lg, lead, left) => {
  if (left <= 0) return lead > 0 ? 1 : lead < 0 ? 0 : 0.5;
  const sd = MARGIN_SD[lg] * Math.sqrt(left) + 0.35;
  return clamp(1 / (1 + Math.exp((-1.7 * lead) / sd)), 0.01, 0.99);
};

// players' names for the plays: the team's leaders on ESPN's scoreboard (the
// team's own, or the game's for that team, as the NFL lists them), matching
// `re` first, then plain placeholders ("KC WR")
const leaderNames = (game, side, re) => {
  const own = game[side]?.leaders || [];
  const teamId = game[side]?.teamId;
  const shared = (game.leaders || []).filter((l) => teamId && l.teamId === teamId);
  const leaders = [...own, ...shared];
  const matched = leaders.filter((l) => re.test(`${l.category || ''} ${l.label || ''}`));
  return [...matched, ...leaders].map((l) => l.athleteName).filter(Boolean);
};
const nameFor = (game, side, re, role) =>
  leaderNames(game, side, re)[0] || `${game[side]?.team?.abbreviation || ''} ${role}`.trim();
const rosterFor = (game, side, roles) => {
  const names = [...new Set(leaderNames(game, side, /./))];
  const abbr = game[side]?.team?.abbreviation || '';
  return roles.map((role, i) => names[i] || `${abbr} ${role}`.trim());
};

// ---------- the NFL ----------

const nflTimeline = (game, rng) => {
  const { periods, seconds } = CLOCK.nfl;
  const TOTAL = periods * seconds;
  const abbr = { away: game.away?.team?.abbreviation || 'AWY', home: game.home?.team?.abbreviation || 'HME' };
  const who = (side) => ({
    qb: nameFor(game, side, /pass/i, 'QB'),
    rb: nameFor(game, side, /rush/i, 'RB'),
    wr: [nameFor(game, side, /receiv/i, 'WR'), `${abbr[side]} TE`, `${abbr[side]} WR2`],
    k: `${abbr[side]} K`,
    p: `${abbr[side]} P`,
    d: [`${abbr[side]} LB`, `${abbr[side]} CB`, `${abbr[side]} S`],
  });
  const names = { away: who('away'), home: who('home') };
  const events = [];
  const score = { away: 0, home: 0 };
  const lines = { away: [0], home: [0] };
  const timeouts = { away: 3, home: 3 };
  let T = 0;
  let poss = rng() < 0.5 ? 'away' : 'home';
  const firstReceiver = poss;
  let x = 25; // yards from the away team's goal line
  let down = 1;
  let dist = 10;
  let warned = { 1: false, 2: false };
  // whether the clock is running between plays (after a play that ended in
  // bounds): the time before the next snap then comes off it
  let running = false;

  const dir = (side) => (side === 'away' ? 1 : -1);
  const toGoal = () => (poss === 'away' ? 100 - x : x);
  const spotOn = (side, ownYard) => (side === 'away' ? ownYard : 100 - ownYard);
  const spotText = (at) => (at === 50 ? '50' : at < 50 ? `${abbr.away} ${at}` : `${abbr.home} ${100 - at}`);
  // a play ending on a period's last second belongs to that period
  const periodOf = (t) => Math.min(periods, Math.floor(Math.max(0, t - 1) / seconds) + 1);
  const clockAt = (t) => mmss(Math.max(0, periodOf(t) * seconds - t));
  const stamp = () => `(${clockAt(T)})`;
  const addPoints = (side, n) => {
    score[side] += n;
    const p = periodOf(T);
    while (lines[side].length < p) lines[side].push(0);
    lines[side][p - 1] += n;
  };

  const push = (text, type, { noDown = false, scoring = null, oob = false } = {}) => {
    const p = periodOf(T);
    ['away', 'home'].forEach((side) => {
      while (lines[side].length < p) lines[side].push(0);
    });
    const left = 1 - T / TOTAL;
    const g = toGoal();
    // the team with the ball is worth the points its drive is expected to
    // score from here (more near the goal, less on 3rd and long; none just
    // after a score), so the chance drifts play by play, as ESPN's does
    let ep = 0;
    if (!noDown && left > 0) ep = 6.3 - 0.075 * g - (down - 1) * 0.35 * Math.min(1.5, dist / 10);
    else if (type === 'Kickoff' && left > 0) ep = 0.7;
    const lead = score.home - score.away + (poss === 'home' ? ep : -ep);
    const home = winChance('nfl', lead, left);
    const goalToGo = dist >= g;
    const short = noDown ? '' : `${ordinal(down)} & ${goalToGo ? 'Goal' : dist}`;
    events.push({
      t: T / TOTAL,
      period: p,
      score: { ...score },
      lines: { away: [...lines.away], home: [...lines.home] },
      text,
      type,
      scoring,
      oob,
      winHome: home,
      situation: {
        down: noDown ? -1 : down,
        distance: noDown ? 0 : dist,
        yardLine: 100 - x,
        downDistanceText: short ? `${short} at ${spotText(x)}` : '',
        shortDownDistanceText: short,
        possessionText: spotText(x),
        possessionTeamId: game[poss]?.teamId || null,
        possessionAbbr: abbr[poss],
        isRedZone: !noDown && g <= 20,
        homeTimeouts: timeouts.home,
        awayTimeouts: timeouts.away,
        lastPlay: text,
        lastPlayType: type,
        winProbability: { home: home * 100, away: (1 - home) * 100 },
      },
    });
  };

  const kickoff = (receiver) => {
    const kicker = other(receiver);
    poss = receiver;
    x = spotOn(receiver, 25);
    down = 1;
    dist = 10;
    push(
      `${stamp()} ${names[kicker].k} kicks 65 yards from ${abbr[kicker]} 35 to end zone, Touchback.`,
      'Kickoff',
    );
  };
  // a score is followed by a kickoff, unless it ended a half
  const halfOver = (ended) => ended === TOTAL / 2 || ended === TOTAL;
  const turnover = (newX) => {
    poss = other(poss);
    x = clamp(newX, 1, 99);
    down = 1;
    dist = Math.min(10, toGoal());
  };
  // the clock runs; a half or the game ends at its last second
  const run = (secs) => {
    const before = T;
    T += secs;
    const end = Math.ceil((before + 1) / seconds) * seconds;
    if (T >= end) T = end;
    // the two-minute warning, once a half
    [1, 2].forEach((half) => {
      const at = half * (TOTAL / 2) - 120;
      if (!warned[half] && before < at && T >= at) {
        warned = { ...warned, [half]: true };
        T = Math.max(T, at);
        push('Two-Minute Warning', 'Two-minute warning');
        running = false;
      }
    });
    return T === end ? end : 0;
  };
  // a timeout now and then late in a half
  const maybeTimeout = () => {
    const halfLeft = (T < TOTAL / 2 ? TOTAL / 2 : TOTAL) - T;
    const side = rng() < 0.5 ? 'away' : 'home';
    if (halfLeft < 240 && timeouts[side] > 0 && rng() < 0.12) {
      timeouts[side] -= 1;
      push(`Timeout #${3 - timeouts[side]} by ${abbr[side]} at ${clockAt(T)}.`, 'Timeout');
      running = false;
    }
  };

  kickoff(poss);
  let halftimeDone = false;
  let guard = 0;
  while (T < TOTAL && guard < 400) {
    guard += 1;
    const g = toGoal();
    const n = names[poss];
    let ended = 0;
    // the time before the snap, off the clock only while it's running
    const pre = running ? between(rng, 22, 36) : 0;
    running = false;
    if (down === 4 && !(dist <= 2 && g <= 55 && rng() < 0.4)) {
      if (g <= 37) {
        const yards = g + 17;
        const good = rng() < 0.92 - (yards - 30) * 0.012;
        ended = run(pre + between(rng, 4, 6));
        if (good) {
          addPoints(poss, 3);
          push(`${stamp()} ${n.k} ${yards} yard field goal is GOOD.`, 'Field Goal Good', {
            noDown: true,
            scoring: { type: 'FG', side: poss },
          });
          if (!halfOver(ended)) kickoff(other(poss));
        } else {
          push(`${stamp()} ${n.k} ${yards} yard field goal is No Good, Wide Right.`, 'Field Goal Missed');
          turnover(x);
        }
      } else {
        const yards = between(rng, 36, 50);
        let to = x + dir(poss) * yards;
        const recv = other(poss);
        const touchback = (recv === 'away' && to <= 0) || (recv === 'home' && to >= 100);
        if (touchback) to = spotOn(recv, 20);
        ended = run(pre + between(rng, 6, 9));
        push(
          `${stamp()} ${n.p} punts ${yards} yards to ${spotText(clamp(to, 1, 99))}, ${touchback ? 'Touchback' : 'fair catch'}.`,
          'Punt',
        );
        turnover(to);
      }
    } else {
      const pass = rng() < 0.56;
      const sub = rng();
      const side = pickOne(rng, ['left', 'middle', 'right']);
      let gain = 0;
      let text = '';
      let type = '';
      let secs = between(rng, 4, 8);
      let lost = false;
      if (pass && sub < 0.06) {
        gain = -between(rng, 4, 9);
        text = `${n.qb} sacked at ${spotText(clamp(x + dir(poss) * gain, 1, 99))} for ${yardsText(gain)}`;
        type = 'Sack';
      } else if (pass && sub < 0.085) {
        const at = clamp(x + dir(poss) * between(rng, 8, 25), 2, 98);
        text = `${n.qb} pass deep ${side} intended for ${pickOne(rng, n.wr)} INTERCEPTED by ${pickOne(rng, names[other(poss)].d)} at ${spotText(at)}.`;
        type = 'Pass Interception Return';
        lost = true;
        gain = at;
        secs = between(rng, 8, 14);
      } else if (pass && sub < 0.42) {
        text = `${n.qb} pass incomplete short ${side} to ${pickOne(rng, n.wr)}.`;
        type = 'Pass Incompletion';
        secs = between(rng, 4, 7);
      } else if (pass) {
        gain = rng() < 0.07 ? between(rng, 20, 50) : Math.max(-2, Math.round(gauss(rng, 8, 6)));
        type = 'Pass Reception';
        text = `${n.qb} pass ${gain > 15 ? 'deep' : 'short'} ${side} to ${pickOne(rng, n.wr)}`;
      } else if (sub < 0.012) {
        gain = between(rng, 0, 4);
        text = `${n.rb} up the middle, FUMBLES, RECOVERED by ${abbr[other(poss)]}-${pickOne(rng, names[other(poss)].d)}.`;
        type = 'Fumble Recovery (Opponent)';
        lost = true;
        gain = clamp(x + dir(poss) * gain, 2, 98);
      } else {
        gain = rng() < 0.04 ? between(rng, 15, 45) : clamp(Math.round(gauss(rng, 4, 3.6)), -4, 14);
        type = 'Rush';
        text = `${n.rb} ${pickOne(rng, ['left end', 'up the middle', 'right tackle', 'left guard', 'right end'])}`;
      }
      if (lost) {
        ended = run(pre + secs);
        push(`${stamp()} ${text}`, type);
        turnover(gain);
      } else if (type === 'Pass Reception' || type === 'Rush' || type === 'Sack') {
        if (gain >= g) {
          // touchdown, and the extra point
          ended = run(pre + secs);
          addPoints(poss, 6);
          const pat = rng() < 0.95;
          if (pat) addPoints(poss, 1);
          push(
            `${stamp()} ${text} for ${yardsText(g)}, TOUCHDOWN. ${n.k} extra point is ${pat ? 'GOOD' : 'No Good'}.`,
            type === 'Rush' ? 'Rushing Touchdown' : 'Passing Touchdown',
            { noDown: true, scoring: { type: 'TD', side: poss } },
          );
          if (!halfOver(ended)) kickoff(other(poss));
        } else {
          // never back past its own goal line (no safeties here)
          const own = poss === 'away' ? x + gain : 100 - x + gain;
          const moved = Math.max(1, own);
          const real = moved - (poss === 'away' ? x : 100 - x);
          x = spotOn(poss, moved);
          if (real >= dist) {
            down = 1;
            dist = Math.min(10, toGoal());
          } else {
            down += 1;
            dist -= real;
          }
          ended = run(pre + secs);
          const words = type === 'Sack' ? text : `${text} to ${spotText(x)} for ${real === 0 ? 'no gain' : yardsText(real)}`;
          if (down > 4) {
            push(`${stamp()} ${words}. Turnover on downs.`, type);
            turnover(x);
          } else {
            // now and then out of bounds: the clock stops
            const oob = type !== 'Sack' && rng() < 0.2;
            push(`${stamp()} ${words}${oob ? ', pushed out of bounds' : ''}.`, type, { oob });
            running = !oob;
          }
        }
      } else {
        // an incomplete pass
        down += 1;
        ended = run(pre + secs);
        if (down > 4) {
          push(`${stamp()} ${text} Turnover on downs.`, type);
          turnover(x);
        } else push(`${stamp()} ${text}`, type);
      }
    }
    maybeTimeout();
    // the end of a half: halftime, then the other team receives
    if (ended === TOTAL / 2 && !halftimeDone) {
      halftimeDone = true;
      push('End of 2nd Quarter', 'End of Half');
      timeouts.away = 3;
      timeouts.home = 3;
      T += 1;
      kickoff(other(firstReceiver));
    }
  }
  // no ties: a last-second field goal settles it
  if (score.away === score.home) {
    T = TOTAL;
    const side = rng() < 0.5 ? 'away' : 'home';
    poss = side;
    addPoints(side, 3);
    push(`(0:00) ${names[side].k} 44 yard field goal is GOOD.`, 'Field Goal Good', {
      noDown: true,
      scoring: { type: 'FG', side },
    });
  }
  return events;
};

// ---------- the NBA ----------

const SHOTS = [
  ['makes', 2, 'driving layup'],
  ['makes', 2, '14-foot pullup jump shot'],
  ['makes', 2, 'dunk'],
  ['makes', 3, '26-foot three point jumper'],
  ['makes', 3, '24-foot step back jumpshot'],
];
const nbaTimeline = (game, rng) => {
  const { periods, seconds } = CLOCK.nba;
  const TOTAL = periods * seconds;
  const roster = {
    away: rosterFor(game, 'away', ['G', 'F', 'C', 'G2', 'F2']),
    home: rosterFor(game, 'home', ['G', 'F', 'C', 'G2', 'F2']),
  };
  const score = { away: 0, home: 0 };
  const lines = { away: [0], home: [0] };
  const events = [];
  let T = 0;
  let poss = rng() < 0.5 ? 'away' : 'home';
  const periodAt = (t) => Math.min(periods, Math.floor(Math.max(0, t - 1) / seconds) + 1);
  const push = (text, type, scoring = null) => {
    const p = periodAt(T);
    ['away', 'home'].forEach((side) => {
      while (lines[side].length < p) lines[side].push(0);
    });
    const home = winChance('nba', score.home - score.away, 1 - T / TOTAL);
    events.push({
      t: T / TOTAL,
      period: p,
      score: { ...score },
      lines: { away: [...lines.away], home: [...lines.home] },
      text,
      type,
      scoring,
      winHome: home,
      situation: { lastPlay: text, winProbability: { home: home * 100, away: (1 - home) * 100 } },
    });
  };
  const add = (side, n) => {
    score[side] += n;
    const p = periodAt(T);
    while (lines[side].length < p) lines[side].push(0);
    lines[side][p - 1] += n;
  };
  push(`${pickOne(rng, roster.away)} vs. ${pickOne(rng, roster.home)} (${pickOne(rng, roster[poss])} gains possession)`, 'Jumpball');
  while (T < TOTAL) {
    const before = T;
    T = Math.min(TOTAL, T + between(rng, 9, 21));
    const end = Math.ceil((before + 1) / seconds) * seconds;
    if (T > end) T = end;
    const shooter = pickOne(rng, roster[poss]);
    const r = rng();
    if (r < 0.31) {
      const [, pts, kind] = pickOne(rng, SHOTS.slice(0, 3));
      add(poss, pts);
      const helper = rng() < 0.6 ? ` (${pickOne(rng, roster[poss].filter((n) => n !== shooter))} assists)` : '';
      push(`${shooter} makes ${kind}${helper}`, 'Made Shot', { side: poss });
    } else if (r < 0.43) {
      const [, pts, kind] = pickOne(rng, SHOTS.slice(3));
      add(poss, pts);
      push(`${shooter} makes ${kind}`, 'Made Shot', { side: poss });
    } else if (r < 0.5) {
      const made = (rng() < 0.78 ? 1 : 0) + (rng() < 0.78 ? 1 : 0);
      add(poss, made);
      push(`${shooter} ${made ? 'makes' : 'misses'} free throw 2 of 2`, 'Free Throw', made ? { side: poss } : null);
    } else if (r < 0.62) {
      push(`${shooter} bad pass (${pickOne(rng, roster[other(poss)])} steals)`, 'Turnover');
    } else {
      push(`${shooter} misses ${pickOne(rng, ['26-foot three point jumper', '18-foot jumper', 'layup'])}`, 'Missed Shot');
    }
    poss = other(poss);
    if (T === end && T < TOTAL) push(`End of the ${ordinal(periodAt(T))} Quarter`, 'End Period');
    else if (rng() < 0.05) {
      const side = rng() < 0.5 ? 'away' : 'home';
      push(`${game[side]?.team?.name || game[side]?.team?.abbreviation || ''} Full timeout`.trim(), 'Timeout');
    }
  }
  if (score.away === score.home) {
    const side = rng() < 0.5 ? 'away' : 'home';
    add(side, 1);
    push(`${pickOne(rng, roster[side])} makes free throw 1 of 1`, 'Free Throw', { side });
  }
  return events;
};

// ---------- the NHL ----------

const nhlTimeline = (game, rng) => {
  const { periods, seconds } = CLOCK.nhl;
  const TOTAL = periods * seconds;
  const roster = {
    away: rosterFor(game, 'away', ['C', 'LW', 'RW', 'D', 'D2']),
    home: rosterFor(game, 'home', ['C', 'LW', 'RW', 'D', 'D2']),
  };
  const goalie = (side) => game[side]?.probable?.shortName || game[side]?.probable?.name || `${game[side]?.team?.abbreviation || ''} G`;
  const score = { away: 0, home: 0 };
  const lines = { away: [0], home: [0] };
  const events = [];
  let T = 0;
  const periodAt = (t) => Math.min(periods, Math.floor(Math.max(0, t - 1) / seconds) + 1);
  const push = (text, type, scoring = null) => {
    const p = periodAt(T);
    ['away', 'home'].forEach((side) => {
      while (lines[side].length < p) lines[side].push(0);
    });
    const home = winChance('nhl', score.home - score.away, 1 - T / TOTAL);
    events.push({
      t: T / TOTAL,
      period: p,
      score: { ...score },
      lines: { away: [...lines.away], home: [...lines.home] },
      text,
      type,
      scoring,
      winHome: home,
      situation: { lastPlay: text, winProbability: { home: home * 100, away: (1 - home) * 100 } },
    });
  };
  const goal = (side) => {
    score[side] += 1;
    const p = periodAt(T);
    while (lines[side].length < p) lines[side].push(0);
    lines[side][p - 1] += 1;
    const [scorer, helper] = [pickOne(rng, roster[side]), pickOne(rng, roster[side])];
    push(`Goal scored by ${scorer}${helper !== scorer ? ` assisted by ${helper}` : ''}`, 'Goal', { side });
  };
  push(`${pickOne(rng, roster.away)} won faceoff against ${pickOne(rng, roster.home)}`, 'Faceoff');
  while (T < TOTAL) {
    const before = T;
    T = Math.min(TOTAL, T + between(rng, 22, 55));
    const end = Math.ceil((before + 1) / seconds) * seconds;
    if (T > end) T = end;
    const side = rng() < 0.5 ? 'away' : 'home';
    const r = rng();
    if (r < 0.065) goal(side);
    else if (r < 0.6) push(`Shot on goal by ${pickOne(rng, roster[side])} saved by ${goalie(other(side))}`, 'Shot');
    else if (r < 0.68) push(`${pickOne(rng, roster[side])} Tripping against ${pickOne(rng, roster[other(side)])} (2 min)`, 'Penalty');
    else if (r < 0.84) push(`${pickOne(rng, roster[side])} hit ${pickOne(rng, roster[other(side)])}`, 'Hit');
    else push(`${pickOne(rng, roster[side])} won faceoff against ${pickOne(rng, roster[other(side)])}`, 'Faceoff');
    if (T === end && T < TOTAL) push(`End of ${ordinal(periodAt(T))} Period`, 'End Period');
  }
  if (score.away === score.home) {
    T = TOTAL - 1;
    goal(rng() < 0.5 ? 'away' : 'home');
  }
  return events;
};

// ---------- MLB ----------

// runs a batting team can expect for the rest of its half inning, by runners
// (1st = 1, 2nd = 2, 3rd = 4, added) and outs (0-2): the usual MLB table
const RUN_EXPECTANCY = [
  [0.48, 0.25, 0.1],
  [0.85, 0.5, 0.22],
  [1.06, 0.64, 0.31],
  [1.44, 0.88, 0.43],
  [1.3, 0.9, 0.35],
  [1.75, 1.12, 0.48],
  [1.96, 1.38, 0.55],
  [2.25, 1.5, 0.75],
];

const mlbTimeline = (game, rng) => {
  const lineup = {
    away: rosterFor(game, 'away', ['1B', '2B', 'SS', '3B', 'LF', 'CF', 'RF', 'C', 'DH']),
    home: rosterFor(game, 'home', ['1B', '2B', 'SS', '3B', 'LF', 'CF', 'RF', 'C', 'DH']),
  };
  const pitcher = (side) => game[side]?.probable?.shortName || game[side]?.probable?.name || `${game[side]?.team?.abbreviation || ''} P`;
  const next = { away: 0, home: 0 };
  const score = { away: 0, home: 0 };
  const lines = { away: [], home: [] };
  const events = [];
  let half = 0; // 0 top 1st, 1 bottom 1st, ...
  let outs = 0;
  let bases = [false, false, false];
  const inning = () => Math.floor(half / 2) + 1;
  const batting = () => (half % 2 === 0 ? 'away' : 'home');
  const push = (text, type, { count = [0, 0], prefix = null, scoring = null } = {}) => {
    const side = batting();
    const left = Math.max(0, 1 - (half + outs / 3) / 18);
    // the batting team is worth the runs it can expect from its outs and
    // runners (a run expectancy table), so the chance moves with every pitch
    const runners = (bases[0] ? 1 : 0) + (bases[1] ? 2 : 0) + (bases[2] ? 4 : 0);
    const expected = outs < 3 ? RUN_EXPECTANCY[runners][outs] : 0;
    const lead = score.home - score.away + (side === 'home' ? expected : -expected);
    const home = winChance('mlb', lead, left);
    events.push({
      half,
      period: inning(),
      prefix: prefix || (half % 2 === 0 ? 'Top' : 'Bottom'),
      score: { ...score },
      lines: { away: [...lines.away], home: [...lines.home] },
      text,
      type,
      scoring,
      winHome: home,
      situation: {
        balls: count[0],
        strikes: count[1],
        outs,
        onFirst: bases[0],
        onSecond: bases[1],
        onThird: bases[2],
        batter: lineup[side][next[side] % 9],
        pitcher: pitcher(other(side)),
        lastPlay: text,
        winProbability: { home: home * 100, away: (1 - home) * 100 },
      },
    });
  };
  const runs = (n) => {
    const side = batting();
    score[side] += n;
    lines[side][inning() - 1] += n;
  };
  const over = () => {
    // walk-off, or the home team ahead after the top of the 9th or later
    if (half >= 17 && half % 2 === 1 && score.home > score.away) return true;
    return false;
  };
  let guard = 0;
  while (guard < 600) {
    guard += 1;
    const side = batting();
    if (lines[side].length < inning()) lines[side].push(0);
    if (outs === 0 && bases.every((b) => !b) && events.length && events[events.length - 1].half !== half) {
      push(`${side === 'away' ? 'Top' : 'Bottom'} of the ${ordinal(inning())}`, 'Start Inning');
    }
    const batter = lineup[side][next[side] % 9];
    // part way through the at-bat: the count
    const count = [between(rng, 0, 3), between(rng, 0, 2)];
    push(events.length ? events[events.length - 1].text : `${batter} up to bat.`, 'Pitch', { count });
    const r = rng();
    let text;
    const before = score[side];
    if (r < 0.22) {
      outs += 1;
      text = `${batter} struck out ${rng() < 0.5 ? 'swinging' : 'looking'}.`;
    } else if (r < 0.67) {
      outs += 1;
      if (bases[2] && outs < 3 && rng() < 0.3) {
        bases[2] = false;
        runs(1);
        text = `${batter} hit a sacrifice fly to center, runner scored.`;
      } else text = `${batter} ${pickOne(rng, ['grounded out to shortstop', 'flied out to left', 'lined out to second', 'popped out to first'])}.`;
    } else if (r < 0.755) {
      // a walk: forced runners move up
      if (bases[0] && bases[1] && bases[2]) runs(1);
      else if (bases[0] && bases[1]) bases[2] = true;
      else if (bases[0]) bases[1] = true;
      bases[0] = true;
      text = `${batter} walked.`;
    } else if (r < 0.905) {
      // a single: the runner on third scores, from second usually, first to second
      let n = bases[2] ? 1 : 0;
      const after = [true, bases[0], false];
      if (bases[1]) {
        if (rng() < 0.6) n += 1;
        else after[2] = true;
      }
      bases = after;
      if (n) runs(n);
      text = `${batter} singled to ${pickOne(rng, ['left', 'center', 'right'])}${n ? `, ${n} run${n > 1 ? 's' : ''} scored` : ''}.`;
    } else if (r < 0.955) {
      // a double: runners on second and third score, from first sometimes
      let n = (bases[2] ? 1 : 0) + (bases[1] ? 1 : 0);
      const after = [false, true, false];
      if (bases[0]) {
        if (rng() < 0.4) n += 1;
        else after[2] = true;
      }
      bases = after;
      if (n) runs(n);
      text = `${batter} doubled to ${pickOne(rng, ['left', 'right center', 'deep left center'])}${n ? `, ${n} run${n > 1 ? 's' : ''} scored` : ''}.`;
    } else if (r < 0.96) {
      const n = bases.filter(Boolean).length;
      bases = [false, false, true];
      if (n) runs(n);
      text = `${batter} tripled to right${n ? `, ${n} run${n > 1 ? 's' : ''} scored` : ''}.`;
    } else {
      const n = bases.filter(Boolean).length + 1;
      bases = [false, false, false];
      runs(n);
      text = `${batter} homered to ${pickOne(rng, ['left', 'center', 'right'])} (${pickOne(rng, [362, 388, 405, 421, 437])} feet)${n > 1 ? `, ${n} runs scored` : ''}.`;
    }
    next[side] += 1;
    push(text, 'Play Result', { scoring: score[side] > before ? { side } : null });
    if (over()) break;
    if (outs >= 3) {
      // the home team doesn't bat in the 9th (or later) when it's ahead
      const endOfTopLate = half % 2 === 0 && inning() >= 9 && score.home > score.away;
      const endOfBottomLate = half % 2 === 1 && inning() >= 9 && score.home !== score.away;
      outs = 0;
      bases = [false, false, false];
      push(`${half % 2 === 0 ? 'Middle' : 'End'} of the ${ordinal(inning())}`, 'End Inning', {
        prefix: half % 2 === 0 ? 'Mid' : 'End',
      });
      if (endOfTopLate || endOfBottomLate) break;
      // twelve innings at most: a tie after the 12th is settled below
      if (half >= 23 && half % 2 === 1) break;
      half += 1;
    }
  }
  if (score.away === score.home) {
    while (lines.home.length < inning()) lines.home.push(0);
    score.home += 1;
    lines.home[lines.home.length - 1] += 1;
    push(`${lineup.home[next.home % 9]} homered to left, walk-off.`, 'Play Result', { scoring: { side: 'home' } });
  }
  // where each play sits in the game for the win chance fill: its half inning,
  // spread evenly over that half's plays
  const halves = new Map();
  events.forEach((e) => halves.set(e.half, (halves.get(e.half) || 0) + 1));
  const seen = new Map();
  events.forEach((e) => {
    const i = (seen.get(e.half) || 0) + 1;
    seen.set(e.half, i);
    // eslint-disable-next-line no-param-reassign
    e.t = Math.min(1, (e.half + i / halves.get(e.half)) / 18);
  });
  return events;
};

const BUILDERS = { nfl: nflTimeline, nba: nbaTimeline, nhl: nhlTimeline, mlb: mlbTimeline };

// how long the clock stays stopped after a play (seconds)
const stoppedFor = (lg, e, rng) => {
  const table = STOPPED[lg];
  let base = table[e.type];
  if (e.oob) base = table.outOfBounds;
  else if (/turnover on downs/i.test(e.text)) base = 45;
  if (base === undefined) base = table.default;
  return base * (0.7 + 0.6 * rng());
};

// A game's run in real time: the timeline, and segments of real seconds, in
// order, each saying which play is the latest and where the clock is:
// 'stop' (stopped at g), 'run' (running from g), or 'break' (a period's end,
// `rest` 'half' or 'end'). Made once per game and cycle.
const plans = new Map();
const planFor = (lg, game, cycle) => {
  const key = `${lg}:${game.id}:${cycle}`;
  if (plans.has(key)) return plans.get(key);
  if (plans.size > 20) plans.clear();
  const events = BUILDERS[lg](game, seeded(hash(key)));
  const rng = seeded(hash(`${key}:pace`));
  const segments = [];
  let r = 0;
  const add = (seg, secs) => {
    if (secs <= 0) return;
    segments.push({ ...seg, r0: r, r1: r + secs });
    r += secs;
  };
  const clock = CLOCK[lg];
  const TOTAL = clock ? clock.periods * clock.seconds : 0;
  events.forEach((e, i) => {
    add({ kind: 'stop', index: i, g: e.t * TOTAL }, Math.max(1, stoppedFor(lg, e, rng)));
    if (!clock) return;
    // then the clock runs to the next play (or the end), with a break at each
    // period's end on the way; a break comes after the last play at that time
    let g = e.t * TOTAL;
    const next = i + 1 < events.length ? events[i + 1].t * TOTAL : TOTAL;
    for (let p = 1; p < clock.periods; p += 1) {
      const end = p * clock.seconds;
      if (end >= g && end < next) {
        add({ kind: 'run', index: i, g }, end - g);
        if (clock.breaks[p]) add({ kind: 'break', index: i, g: end, rest: clock.breaks[p][0] }, clock.breaks[p][1]);
        g = end;
      }
    }
    add({ kind: 'run', index: i, g }, next - g);
  });
  const plan = { events, segments, liveMs: r * 1000, total: TOTAL };
  plans.set(key, plan);
  return plan;
};

// each game's plays, made once per game and cycle
export const timelineFor = (lg, game, cycle = 0) => planFor(lg, game, cycle).events;
// how long a game is live (its first cycle), and a whole run with its final
export const liveMsFor = (lg, game) => planFor(lg, game, 0).liveMs;
export const cycleMsFor = (lg, game) => liveMsFor(lg, game) + FINAL_MS;

// Which cycle `ms` falls in, and how far into it.
// Each cycle starts `from` (a share) of the way into its game.
const locate = (lg, game, ms, from) => {
  let start = 0;
  for (let cycle = 0; cycle < 500; cycle += 1) {
    const plan = planFor(lg, game, cycle);
    const skip = plan.liveMs * from;
    if (ms < start + plan.liveMs - skip + FINAL_MS) return { plan, into: ms - start + skip };
    start += plan.liveMs - skip + FINAL_MS;
  }
  return { plan: planFor(lg, game, 0), into: 0 };
};

// the segment `secs` into the live part
const segmentAt = (segments, secs) => {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (segments[mid].r0 <= secs) lo = mid;
    else hi = mid - 1;
  }
  return segments[lo];
};

const SHORT_PERIOD = { nfl: (p) => ordinal(p), nba: (p) => ordinal(p), nhl: (p) => ordinal(p) };

// The game as the page would get it from ESPN, `elapsedMs` into the run.
// `from`: how far into each game it starts (START_SHARE; 0 from kickoff).
export const fakeGameAt = (lg, game, elapsedMs, { from = START_SHARE } = {}) => {
  if (!BUILDERS[lg] || !game) return game;
  const { plan, into } = locate(lg, game, Math.max(0, elapsedMs), from);
  const { events } = plan;
  const final = into >= plan.liveMs;
  const seg = final ? null : segmentAt(plan.segments, into / 1000);
  let status;
  let index;
  let periodPrefix = game.periodPrefix || '';
  if (final) {
    index = events.length - 1;
    const e = events[index];
    status = {
      state: 'post',
      name: 'STATUS_FINAL',
      detail: 'Final',
      shortDetail: 'Final',
      completed: true,
      period: e.period,
      displayClock: '0:00',
      isHalftime: false,
      isPostponed: false,
    };
  } else if (CLOCK[lg]) {
    index = seg.index;
    const { seconds, periods } = CLOCK[lg];
    // the game clock: where it stopped, or running on from there
    const g = Math.min(plan.total, seg.kind === 'run' ? seg.g + (into / 1000 - seg.r0) : seg.g);
    const period = Math.min(periods, Math.floor(Math.max(0, g - 0.001) / seconds) + 1);
    const pos = { period, secondsLeft: Math.max(0, Math.ceil(period * seconds - g)), rest: seg.rest || null };
    const clock = mmss(pos.secondsLeft);
    const name =
      pos.rest === 'half' ? 'STATUS_HALFTIME' : pos.rest === 'end' ? 'STATUS_END_PERIOD' : 'STATUS_IN_PROGRESS';
    const shortDetail =
      pos.rest === 'half'
        ? 'Halftime'
        : pos.rest === 'end'
          ? `End of ${SHORT_PERIOD[lg](pos.period)}`
          : `${clock} - ${SHORT_PERIOD[lg](pos.period)}`;
    status = {
      state: 'in',
      name,
      detail: shortDetail,
      shortDetail,
      completed: false,
      period: pos.period,
      displayClock: clock,
      isHalftime: pos.rest === 'half',
      isPostponed: false,
    };
  } else {
    index = seg.index;
    const e = events[index];
    periodPrefix = e.prefix;
    const shortDetail = `${e.prefix} ${ordinal(e.period)}`;
    status = {
      state: 'in',
      name: 'STATUS_IN_PROGRESS',
      detail: shortDetail,
      shortDetail,
      completed: false,
      period: e.period,
      displayClock: '',
      isHalftime: false,
      isPostponed: false,
    };
  }
  const e = events[index];
  const shown = events.slice(0, index + 1);
  const won = (side) => final && e.score[side] > e.score[other(side)];
  // a period's column shows from the moment it starts (ESPN's linescores)
  const linesFor = (side) => {
    const list = [...e.lines[side]];
    if (!final && CLOCK[lg]) while (list.length < status.period) list.push(0);
    return list;
  };
  const summary = {
    winChances: [{ t: 0, home: 0.5 }, ...shown.map((x) => ({ t: x.t, home: final && x === e ? (e.score.home > e.score.away ? 1 : 0) : x.winHome }))],
    scoringPlays: shown
      .filter((x) => x.scoring)
      .map((x, i) => ({
        id: `fake-${i}`,
        period: x.period,
        clock: '',
        text: x.text,
        type: x.scoring.type || '',
        teamId: game[x.scoring.side]?.teamId || null,
        awayScore: x.score.away,
        homeScore: x.score.home,
      })),
    latestPlay: [...shown].reverse().find((x) => !/timeout|end of|two-minute|start inning|end inning|pitch/i.test(`${x.type} ${x.text}`))?.text || '',
  };
  return {
    ...game,
    status,
    periodPrefix,
    situation: final ? null : e.situation,
    away: { ...game.away, score: e.score.away, linescores: linesFor('away'), winner: won('away') },
    home: { ...game.home, score: e.score.home, linescores: linesFor('home'), winner: won('home') },
    fake: { real: game, summary },
  };
};
