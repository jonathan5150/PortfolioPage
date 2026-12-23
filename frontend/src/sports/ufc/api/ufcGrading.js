// UFC picks and model results: a fight's picks (made by the hourly job,
// scripts/model-picks, and frozen once the fight starts), a finished fight
// graded from them, and every finished fight of the year so far (for the
// job's first run). Stored like the other sports' (modelGrading.js:
// GRADES_KEYS.ufc), so every visitor sees the same picks and grades.
import { runWithConcurrency } from '../../shared/api/http';
import { etDay, getUfcFightDetails, getUfcFighter, getUfcOdds, getUfcScoreboard } from './ufcApi';
import { gradeUfcPicks, loadUfcModel, ufcPicks } from './ufcModel';

// A fight (with its eventId): { picks, lines } (lines: its odds), or
// { noOdds: true } when ESPN has no odds for it (it keeps them for only about
// three months). A failed request throws, so nothing is stored and the next
// run tries again. A finished fight from before the end of the fighters' data
// (data_through) is left out the same way: their records already hold its
// result, so a pick made for it now would know who won.
export const makeFightPicks = async (fight) => {
  if (!fight?.eventId) return null;
  const started = fight.status?.state !== 'pre';
  const fighters = await loadUfcModel();
  if (started && fighters && String(fight.date || '') <= `${fighters.model.data_through}T23:59Z`) return { noOdds: true };
  const odds = await getUfcOdds(fight.eventId, fight.id, { final: started });
  if (!odds || !Object.keys(odds.byId || {}).length) return { noOdds: true };
  const [model, red, blue] = await Promise.all([
    fighters,
    fight.red ? getUfcFighter(fight.red.id).catch(() => null) : null,
    fight.blue ? getUfcFighter(fight.blue.id).catch(() => null) : null,
  ]);
  const picks = model ? ufcPicks(model, fight, odds, { red, blue }) : null;
  return picks ? { picks, lines: odds } : null;
};

// A finished fight graded from its picks: { winner, rounds, method: 'W' | 'L'
// | 'P' | null, bets, date, card }. bets holds the winner pick as a flat bet at
// its price (`bet`: one of the model's value bets, or a lean) and the rounds
// pick at its own (since Dec 23); the method pick has no price, so it counts
// in the record only. A fight with
// no odds gets { noOdds: true, date }: stored so it isn't asked about again,
// and left out of every record.
export const gradeFightFromPicks = async (fight, found) => {
  if (!found || fight.status?.state !== 'post') return null;
  if (found.noOdds) return { noOdds: true, date: fight.date || null };
  const details = await getUfcFightDetails(fight.eventId, [fight]);
  const g = gradeUfcPicks(found.picks, fight, details?.[fight.id]?.result);
  if (!g) return null;
  const w = found.picks.winner;
  const name = (w.fighter?.lastName || w.fighter?.name || 'PICK').toUpperCase();
  const r = found.picks.rounds;
  const roundsPrice = r?.side === 'over' ? r?.overOdds : r?.underOdds;
  return {
    ...g,
    bets: [
      w.price && {
        key: 'winner',
        label: `${name} ML`,
        price: w.price,
        result: g.winner,
        bet: Boolean(w.bet),
        ...(w.underdog ? { upset: true } : {}),
      },
      r?.posted && roundsPrice && g.rounds && {
        key: 'rounds',
        label: `${r.side === 'over' ? 'OVER' : 'UNDER'} ${r.line} RDS`,
        price: roundsPrice,
        result: g.rounds,
        bet: false,
      },
    ].filter(Boolean),
    date: fight.date || null,
    card: fight.card || null,
  };
};

// The fights of one card, each with its eventId, card name and date.
const cardFights = (event) =>
  event
    ? event.fights.map((f) => ({ ...f, eventId: event.id, card: event.shortName || event.name, date: f.date || event.date }))
    : [];

// The current (or next) card's fights.
export const currentCardFights = async () => cardFights((await getUfcScoreboard()).event);

// Every finished fight of the year so far (US Eastern days). fromDay
// (YYYYMMDD): only cards from that day on.
export const ufcYearFights = async ({ year = new Date().getFullYear(), fromDay = null } = {}) => {
  const today = etDay(new Date().toISOString());
  const { calendar } = await getUfcScoreboard(String(year));
  const days = [...new Set(calendar.map((c) => c.day))].filter(
    (d) => d.startsWith(String(year)) && d <= today && (!fromDay || d >= fromDay),
  );
  const boards = await runWithConcurrency(
    days.map((d) => () => getUfcScoreboard(d)),
    3,
  );
  return boards.flatMap((r) => (r.ok ? cardFights(r.value.event) : [])).filter((f) => f.status.state === 'post');
};
