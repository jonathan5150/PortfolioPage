// NBA scoring ratings for the totals pick (scripts/backtest/nba, November 2026;
// shooting luck taken out since December 22, model 1.4).
//
// Every team gets an offence and a defence rating, fitted to this season's
// finished games before the day of the game being picked:
//   home points = mu + offence(home) - defence(away) + homeEdge/2
//   away points = mu + offence(away) - defence(home) - homeEdge/2
// shrunk toward half of last season's final ratings (public/models/
// nba-od-prior.json), so a team's first weeks lean on last season. The game's
// projected total is the two projected scores added up; the NBA total pick
// (leaguePicks.js) takes its side of the opening total.
//
// The scores are fitted without shooting luck (withoutLuck): three quarters of
// what each team made on 3-pointers and free throws above (or below) the
// league's percentages, on the shots it took, is taken out first. A hot
// shooting night says little about the next one, but it moves the books'
// opening totals. Against the opener, 8+ points off, over six seasons: 532
// totals, 60.7% right, +13.8% (every season ahead); the same idea on the plain
// scores about +6%, and behind this season. By the closing line it's gone
// (about even): the edge is only at the opening number.
import { fetchJson } from '../api/http';
import { getSeasonFinished } from './leagueApi';

const LAMBDA = 10;
const PRIOR_SHARE = 0.5;

// Gaussian elimination with partial pivoting (A is n x n and is overwritten)
const solve = (A, b) => {
  const n = b.length;
  for (let c = 0; c < n; c += 1) {
    let p = c;
    for (let r = c + 1; r < n; r += 1) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    const d = A[c][c] || 1e-12;
    for (let r = c + 1; r < n; r += 1) {
      const f = A[r][c] / d;
      if (!f) continue;
      for (let k = c; k < n; k += 1) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r -= 1) {
    let s = b[r];
    for (let k = r + 1; k < n; k += 1) s -= A[r][k] * x[k];
    x[r] = s / (A[r][r] || 1e-12);
  }
  return x;
};

const LUCK_SHARE = 0.75;
const THREE = { pct: 0.36, after: 500 }; // the league's percentages until it has this many attempts
const FREE = { pct: 0.78, after: 300 };

const score = (v) => {
  const n = Number(v?.value ?? v);
  return Number.isFinite(n) ? n : null;
};

// The season's finished games with each side's points as they'd be without
// most of its shooting luck (`points`; a game with no shots kept: its score),
// each against the league's percentages up to that day.
export const withoutLuck = (games) => {
  const lg = { tpm: 0, tpa: 0, ftm: 0, fta: 0 };
  const lucky = (s) => {
    const three = lg.tpa > THREE.after ? lg.tpm / lg.tpa : THREE.pct;
    const free = lg.fta > FREE.after ? lg.ftm / lg.fta : FREE.pct;
    return LUCK_SHARE * (3 * (s.tpm - s.tpa * three) + (s.ftm - s.fta * free));
  };
  const side = (s) => {
    const pts = score(s?.score);
    return pts === null || !s.shots ? s : { ...s, points: pts - lucky(s.shots) };
  };
  return [...games]
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .map((g) => {
      const out = { ...g, home: side(g.home), away: side(g.away) };
      [g.home?.shots, g.away?.shots].filter(Boolean).forEach((s) => Object.keys(lg).forEach((k) => (lg[k] += s[k])));
      return out;
    });
};
const pointsOf = (s) => (Number.isFinite(s?.points) ? s.points : score(s?.score));

// Offence / defence ratings from finished games ({ homeId, awayId, home: { score },
// away: { score } }), shrunk toward prior.teams (scaled by PRIOR_SHARE).
export const fitScoring = (games, prior) => {
  const played = games.filter((g) => g.homeId && g.awayId && score(g.home?.score) !== null && score(g.away?.score) !== null);
  const ids = [...new Set([...played.flatMap((g) => [g.homeId, g.awayId]), ...Object.keys(prior?.teams || {})])].sort();
  const at = new Map(ids.map((id, i) => [id, i]));
  const T = ids.length;
  const n = 2 * T + 2; // offences, defences, mu, home edge
  const MU = 2 * T;
  const HP = 2 * T + 1;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  const add = (x, y) => {
    for (const [i, xi] of x) {
      b[i] += xi * y;
      for (const [j, xj] of x) A[i][j] += xi * xj;
    }
  };
  const count = new Map();
  played.forEach((g) => {
    const h = at.get(g.homeId);
    const a = at.get(g.awayId);
    add(
      new Map([
        [h, 1],
        [T + a, -1],
        [MU, 1],
        [HP, 0.5],
      ]),
      pointsOf(g.home),
    );
    add(
      new Map([
        [a, 1],
        [T + h, -1],
        [MU, 1],
        [HP, -0.5],
      ]),
      pointsOf(g.away),
    );
    count.set(g.homeId, (count.get(g.homeId) || 0) + 1);
    count.set(g.awayId, (count.get(g.awayId) || 0) + 1);
  });
  ids.forEach((id, i) => {
    const [o, d] = prior?.teams?.[id] || [0, 0];
    A[i][i] += LAMBDA;
    b[i] += LAMBDA * o * PRIOR_SHARE;
    A[T + i][T + i] += LAMBDA;
    b[T + i] += LAMBDA * d * PRIOR_SHARE;
  });
  A[MU][MU] += 0.01;
  b[MU] += 0.01 * 110;
  A[HP][HP] += 1;
  b[HP] += 2.5;
  const x = solve(A, b);
  return { at, x, T, count };
};

// The projected total for a game, or null when either team isn't rated
export const projectTotal = (fit, homeId, awayId) => {
  const h = fit.at.get(homeId);
  const a = fit.at.get(awayId);
  if (h === undefined || a === undefined) return null;
  const { x, T } = fit;
  return 2 * x[2 * T] + (x[h] - x[T + a]) + (x[a] - x[T + h]);
};

// ---------- loading ----------

let priorLoad = null;
const loadPrior = () => {
  if (!priorLoad) {
    priorLoad = fetchJson(`${process.env.PUBLIC_URL || ''}/models/nba-od-prior.json`, { ttlMs: 12 * 60 * 60 * 1000 }).catch(
      () => null,
    );
  }
  return priorLoad;
};

// { prior, games } once per page: last season's ratings and this season's finished games
let dataLoad = null;
export const loadNbaScoring = () => {
  if (!dataLoad) {
    dataLoad = Promise.all([loadPrior(), getSeasonFinished('nba')])
      .then(([prior, games]) => ({ prior, games: withoutLuck(games.filter((g) => g.seasonType !== 3)) }))
      .catch((error) => {
        dataLoad = null;
        throw error;
      });
  }
  return dataLoad;
};

// The day a game is on (UTC, as the backtest keyed it): a game's ratings use the
// games finished before that day.
const dayOf = (iso) => String(iso || '').slice(0, 10);
const fits = new Map(); // day -> fit
export const scoringFor = (data, game) => {
  if (!data || !game?.date) return null;
  const day = dayOf(game.date);
  if (!fits.has(day)) fits.set(day, fitScoring(data.games.filter((g) => dayOf(g.date) < day), data.prior));
  const fit = fits.get(day);
  const homeId = game.home?.teamId;
  const awayId = game.away?.teamId;
  const total = projectTotal(fit, homeId, awayId);
  if (total === null) return null;
  return { total, homeGames: fit.count.get(homeId) || 0, awayGames: fit.count.get(awayId) || 0 };
};
