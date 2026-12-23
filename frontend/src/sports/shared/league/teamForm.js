// How each team has been playing before a game, from this season's finished
// games only: what the NBA, NHL and MLB picks read besides the prices
// (leaguePicks.js, model 1.5). The hourly job and the season replay
// (scripts/backtest/season/replay.js) both build it here, so a pick made live
// and the same pick replayed see the same numbers.
import { getLastSeasonFinished, getSeasonFinished } from './leagueApi';

const HOUR = 3600 * 1000;
// a game counts once it's over: it started at least this long before
const DONE_HOURS = 4;
// scoring averages: a team's last 60 games, pulled toward the league's average
// as if it had 25 more average ones; the league's own starts here each season
const LAST = 60;
const PULL = 25;
const LEAGUE_START = { nba: 114, nhl: 3.05, mlb: 4.45 };
const LEAGUE_PULL = 60; // team games
// NHL shots: pulled toward even as if it had 10 more even games
const SHOTS_PULL = 10;

const score = (v) => {
  const n = Number(v?.value ?? v);
  return Number.isFinite(n) ? n : null;
};
const sum = (xs) => xs.reduce((a, b) => a + b, 0);

// games: finished games (compact: homeId, awayId, home / away { score, saves? })
// -> { teams: Map(id -> [{ t, scored, allowed, margin, opponent, shots }]), all }
export const buildForm = (games) => {
  const teams = new Map();
  const all = [];
  [...(games || [])]
    .filter((g) => g?.date && g.homeId && g.awayId)
    .sort((a, b) => new Date(a.date) - new Date(b.date))
    .forEach((g) => {
      const h = score(g.home?.score);
      const a = score(g.away?.score);
      if (h === null || a === null || h + a === 0) return;
      const t = new Date(g.date).getTime();
      // shots on goal: the other goalie's saves and the goals against him
      const saves = [g.home?.saves, g.away?.saves].every(Number.isFinite);
      const shots = saves ? g.away.saves + h - (g.home.saves + a) : null;
      const add = (id, opponent, scored, allowed, edge) => {
        if (!teams.has(id)) teams.set(id, []);
        teams.get(id).push({ t, opponent, scored, allowed, margin: scored - allowed, shots: edge });
      };
      add(g.homeId, g.awayId, h, a, shots);
      add(g.awayId, g.homeId, a, h, shots === null ? null : -shots);
      all.push({ t, points: h + a });
    });
  return { teams, all };
};

// before: only games over by then (ms)
const teamBefore = (form, id, before, average) => {
  const games = (form.teams.get(id) || []).filter((g) => g.t < before);
  const recent = games.slice(-LAST);
  const avg = (key) => (sum(recent.map((g) => g[key])) + PULL * average) / (recent.length + PULL);
  const shots = games.map((g) => g.shots).filter((v) => v !== null);
  const last = games[games.length - 1] || null;
  return {
    games: games.length,
    scored: avg('scored'),
    allowed: avg('allowed'),
    shotEdge: sum(shots) / (shots.length + SHOTS_PULL),
    lastMargin: last ? last.margin : null,
    lastOpponent: last ? last.opponent : null,
  };
};

// { home, away, scoring } for a game: each team's form before it, and the
// total the two teams' scoring averages point to
export const formBefore = (lg, form, game) => {
  if (!form || !game?.date) return null;
  const before = new Date(game.date).getTime() - DONE_HOURS * HOUR;
  const past = form.all.filter((g) => g.t < before);
  const average = (sum(past.map((g) => g.points)) + LEAGUE_PULL * LEAGUE_START[lg]) / (2 * past.length + LEAGUE_PULL);
  const home = teamBefore(form, game.home?.teamId, before, average);
  const away = teamBefore(form, game.away?.teamId, before, average);
  return { home, away, scoring: (home.scored + home.allowed + away.scored + away.allowed) / 2 };
};

// this season's form (in an offseason, the season just finished: regrading
// MLB in December reads 2026's), loaded once a page or a job run
const loads = {};
export const loadTeamForm = (lg) => {
  if (!loads[lg]) {
    loads[lg] = getSeasonFinished(lg)
      .then((games) => (games.length ? games : getLastSeasonFinished(lg)))
      .then(buildForm)
      .catch((error) => {
        delete loads[lg];
        throw error;
      });
  }
  return loads[lg];
};
