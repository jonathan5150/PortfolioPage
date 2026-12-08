// NHL win chances, worked out here: ESPN publishes play-by-play win chances
// for the NFL, NBA and MLB but none for hockey, so the win chance trace
// (WinChanceTrace) gets the site's own estimate instead.
//
// The model: goals come at random (a Poisson process), about 6.1 a game
// between the two teams, split between them so that before the puck drops the
// home team's chance matches the betting market's (the pregame moneylines,
// with the bookmaker's margin taken out; 50/50 without them). At any moment
// the chance is what the goals still to come in regulation could do to the
// current score; a tie at the end of regulation goes to overtime / a shootout
// at the same split. After each goal the line jumps.
//
// Output, like parseWinChances: [{ t, home }], t the share of regulation
// played (0-1; overtime stays at 1) and home the home team's chance 0-1, a
// point every minute plus one either side of each goal.

const GOALS_PER_GAME = 6.1;
const MINUTES = 60;
const MAX_GOALS = 14; // per team, for the sums (beyond this the odds are nil)

const poisson = (lambda) => {
  const out = [Math.exp(-lambda)];
  for (let k = 1; k <= MAX_GOALS; k += 1) out.push((out[k - 1] * lambda) / k);
  return out;
};

// the home team's chance, `lead` goals up (negative: down) with `left` of the
// 60 minutes to play, when it scores `share` of the goals
export const homeChance = (lead, left, share) => {
  const goals = GOALS_PER_GAME * Math.max(0, left);
  const home = poisson(goals * share);
  const away = poisson(goals * (1 - share));
  let win = 0;
  let tie = 0;
  for (let h = 0; h <= MAX_GOALS; h += 1) {
    for (let a = 0; a <= MAX_GOALS; a += 1) {
      const p = home[h] * away[a];
      const final = lead + h - a;
      if (final > 0) win += p;
      else if (final === 0) tie += p;
    }
  }
  return Math.min(1, Math.max(0, win + tie * share));
};

// the share of goals that makes the pregame chance match the market's
const shareFor = (pregame) => {
  let lo = 0.2;
  let hi = 0.8;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (homeChance(0, 1, mid) < pregame) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
};

const implied = (price) => (price > 0 ? 100 / (price + 100) : -price / (-price + 100));
const realPrice = (n) => Number.isFinite(n) && Math.abs(n) >= 100;

// the market's pregame chance for the home team, from the summary's pickcenter
const pregameChance = (json) => {
  const odds = (json?.pickcenter || []).find(
    (o) => realPrice(Number(o?.homeTeamOdds?.moneyLine)) && realPrice(Number(o?.awayTeamOdds?.moneyLine)),
  );
  if (!odds) return 0.5;
  const h = implied(Number(odds.homeTeamOdds.moneyLine));
  const a = implied(Number(odds.awayTeamOdds.moneyLine));
  return h / (h + a);
};

// minutes played at a play: NHL play clocks count up within each 20-minute period
const minuteOf = (p) => {
  const period = Number(p?.period?.number);
  const m = /^(\d{1,2}):(\d{2})/.exec(p?.clock?.displayValue || '');
  if (!Number.isFinite(period) || !m) return null;
  if (period > 3) return MINUTES;
  return Math.min(MINUTES, (period - 1) * 20 + Number(m[1]) + Number(m[2]) / 60);
};

export const nhlWinChances = (json) => {
  const plays = Array.isArray(json?.plays) ? json.plays : [];
  if (!plays.length) return [];
  const comp = json?.header?.competitions?.[0];
  const homeId = String(comp?.competitors?.find((c) => c.homeAway === 'home')?.id ?? '');
  const share = shareFor(pregameChance(json));
  const state = comp?.status?.type?.state;

  // goals in regulation, in order: when and who (shootout goals don't count)
  const goals = plays
    .filter((p) => p?.scoringPlay && !p?.shootoutPlay)
    .map((p) => ({ at: minuteOf(p), home: String(p?.team?.id ?? '') === homeId, period: Number(p?.period?.number) }))
    .filter((g) => g.at !== null);
  const lastPlay = [...plays].reverse().map(minuteOf).find((m) => m !== null) ?? 0;
  const until = state === 'post' ? MINUTES : Math.min(MINUTES, lastPlay);

  const out = [];
  const add = (minute, lead) =>
    out.push({ t: minute / MINUTES, home: homeChance(lead, (MINUTES - minute) / MINUTES, share) });
  let lead = 0;
  let next = 0;
  for (let minute = 0; minute <= until; minute += 1) {
    // the goals before this minute: a point just before and just after each
    while (next < goals.length && goals[next].period <= 3 && goals[next].at <= minute) {
      add(goals[next].at, lead);
      lead += goals[next].home ? 1 : -1;
      add(goals[next].at, lead);
      next += 1;
    }
    add(minute, lead);
  }
  // live, part way through a minute: the line runs right up to now
  if (until % 1) add(until, lead);
  // a finished game ends at its result (overtime and shootouts included)
  if (state === 'post') {
    const homeWon = comp?.competitors?.find((c) => c.homeAway === 'home')?.winner;
    out.push({ t: 1, home: homeWon ? 1 : 0 });
  }
  return out;
};
