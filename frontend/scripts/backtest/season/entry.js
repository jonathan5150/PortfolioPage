// Bundled and run by collect.js: for every finished game of a league's
// season, what the app's pick engine saw before it started (lines, ESPN's
// prediction, rest and scoring for the NBA, betting trends for the NFL) and
// what it picked. The strategy search (search.js) works from these files.
import '../../model-results/shim';
import { espnSeasonGames, gradeGame } from '../../../src/sports/shared/api/modelGrading';
import { runWithConcurrency } from '../../../src/sports/shared/api/http';
import {
  dayFromKey,
  dayKey,
  getDayGames,
  getEarlierGames,
  getLeagueOdds,
  getLeaguePredictor,
} from '../../../src/sports/shared/league/leagueApi';
import { restDays } from '../../../src/sports/shared/league/leaguePicks';
import { loadNbaScoring, scoringFor } from '../../../src/sports/shared/league/nbaScoring';
import { getEventOdds, getEventPredictor, getTeamBettingTrends } from '../../../src/sports/shared/api/bettingService';
import {
  getUfcEventDays,
  getUfcFightDetails,
  getUfcFighter,
  getUfcOdds,
  getUfcScoreboard,
} from '../../../src/sports/ufc/api/ufcApi';
import { fightSeconds, gradeUfcPicks, loadUfcModel, resultMethod, ufcPicks } from '../../../src/sports/ufc/api/ufcModel';

const slim = (game) => ({
  id: game.id,
  date: game.date,
  seasonType: game.seasonType ?? null,
  week: game.week ?? null,
  neutral: game.neutralSite ?? game.neutral ?? null,
  name: game.name || game.shortName || null,
  home: game.home && { teamId: game.home.teamId, abbr: game.home.team?.abbreviation, score: Number(game.home.score) },
  away: game.away && { teamId: game.away.teamId, abbr: game.away.team?.abbreviation, score: Number(game.away.score) },
  game,
});

const inputsFor = async (lg, game) => {
  const quiet = (p) => p.catch(() => null);
  if (lg === 'nfl') {
    const [odds, predictor, awayTrends, homeTrends] = await Promise.all([
      quiet(getEventOdds(game.id, { final: true })),
      quiet(getEventPredictor(game.id)),
      quiet(getTeamBettingTrends(game.away?.teamId, game)),
      quiet(getTeamBettingTrends(game.home?.teamId, game)),
    ]);
    return { odds, predictor, awayTrends, homeTrends };
  }
  const [odds, predictor, earlier, scoringData] = await Promise.all([
    quiet(getLeagueOdds(lg, game.id, { final: true })),
    quiet(getLeaguePredictor(lg, game.id)),
    lg === 'nba' ? quiet(getEarlierGames(lg, game)) : null,
    lg === 'nba' ? quiet(loadNbaScoring()) : null,
  ]);
  return {
    odds,
    predictor,
    rest: lg === 'nba' && earlier ? restDays(game, earlier) : null,
    scoring: lg === 'nba' ? scoringFor(scoringData, game) : null,
  };
};

// every finished game (regular season and playoffs) between two days, YYYYMMDD
const gamesBetween = async (lg, from, to) => {
  const keys = [];
  for (let d = dayFromKey(from); dayKey(d) <= to; d.setDate(d.getDate() + 1)) keys.push(dayKey(d));
  const days = await runWithConcurrency(
    keys.map((k) => () => getDayGames(lg, k)),
    4,
  );
  const seen = new Set();
  return days
    .flatMap((r) => (r.ok ? r.value : []))
    .filter((g) => g.status?.state === 'post' && g.seasonType !== 1 && !seen.has(g.id) && seen.add(g.id));
};

// from / to (YYYYMMDD): a past season by dates, instead of ESPN's current one
export const collect = async (lg, { log = () => {}, from = null, to = null } = {}) => {
  const games = from && to ? await gamesBetween(lg, from, to) : await espnSeasonGames(lg);
  log(`${lg}: ${games.length} finished games`);
  let done = 0;
  const rows = await runWithConcurrency(
    games.map((game) => async () => {
      const [inputs, grade] = await Promise.all([inputsFor(lg, game), gradeGame(lg, game).catch(() => null)]);
      done += 1;
      if (done % 100 === 0) log(`${lg}: ${done}/${games.length}`);
      return { ...slim(game), ...inputs, grade };
    }),
    6,
  );
  return rows.map((r) => (r.ok ? r.value : null)).filter(Boolean);
};

// ---------- UFC ----------
// Every finished fight of the events between two days (YYYYMMDD), with the
// model's picks, both prices and how the picks graded.
export const collectUfc = async ({ from, to, log = () => {} }) => {
  const years = [];
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y += 1) years.push(y);
  const days = [];
  for (const y of years) {
    for (let m = 0; m < 12; m += 1) {
      // eslint-disable-next-line no-await-in-loop
      const set = await getUfcEventDays(y, m).catch(() => new Set());
      set.forEach((d) => {
        if (d >= from && d <= to) days.push(d);
      });
    }
  }
  log(`ufc: ${days.length} event days`);
  const model = await loadUfcModel();
  const rows = [];
  for (const day of days.sort()) {
    // eslint-disable-next-line no-await-in-loop
    const board = await getUfcScoreboard(day).catch(() => null);
    const event = board?.event;
    if (!event) continue;
    const finished = event.fights.filter((f) => f.status?.state === 'post');
    // eslint-disable-next-line no-await-in-loop
    const details = await getUfcFightDetails(event.id, finished).catch(() => ({}));
    // eslint-disable-next-line no-await-in-loop
    const graded = await runWithConcurrency(
      finished.map((fight) => async () => {
        const [odds, red, blue] = await Promise.all([
          getUfcOdds(event.id, fight.id, { final: true }).catch(() => null),
          fight.red ? getUfcFighter(fight.red.id).catch(() => null) : null,
          fight.blue ? getUfcFighter(fight.blue.id).catch(() => null) : null,
        ]);
        if (!odds) return null;
        const picks = ufcPicks(model, fight, odds, { red, blue });
        if (!picks) return null;
        const result = details?.[fight.id]?.result || null;
        const w = picks.winner;
        return {
          event: event.name,
          eventId: event.id,
          date: event.date,
          fightId: fight.id,
          weightClass: fight.weightClass,
          rounds: fight.rounds,
          red: { id: fight.red?.id, name: fight.red?.name, winner: !!fight.red?.winner, price: odds.byId[fight.red?.id] },
          blue: { id: fight.blue?.id, name: fight.blue?.name, winner: !!fight.blue?.winner, price: odds.byId[fight.blue?.id] },
          winner: { corner: w.corner, bet: w.bet, price: w.price, chance: w.chance, market: w.market, ev: w.ev },
          roundsPick: { side: picks.rounds.side, line: picks.rounds.line, pOver: picks.rounds.pOver, overOdds: picks.rounds.overOdds, underOdds: picks.rounds.underOdds },
          methodPick: { method: picks.method.method, probs: picks.method.probs },
          result,
          grade: gradeUfcPicks(picks, fight, result),
          seconds: fightSeconds(fight, result),
          resultMethod: resultMethod(result),
        };
      }),
      4,
    );
    graded.forEach((r) => r.ok && r.value && rows.push(r.value));
    log(`ufc: ${day} ${event.name}: ${finished.length} fights`);
  }
  return rows;
};
