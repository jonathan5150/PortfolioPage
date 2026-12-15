// Games grouped by day, then by start time within the day:
// [{ key, label: 'SUN 11/15', when: 'TODAY', slots: [{ key, label: '12:00PM', games }] }]
// Games starting at the same time share one time heading. With `byHour` (the
// NFL) every game starting in the same clock hour does: "12:00PM",
// "3:05PM / 3:25PM", or with three or more start times "6:05PM - 6:45PM".
// Postponed / undated games get a group of their own.
import { relativeDay } from './relativeDay';

export const clockLabel = (d) => d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s+/g, '');

export const dayHeading = (d) =>
  `${d.toLocaleDateString([], { weekday: 'short' }).toUpperCase()} ${d.getMonth() + 1}/${d.getDate()}`;

// one heading for a group's start times (see above)
export const timesLabel = (starts) => {
  const times = [...new Set(starts.map((d) => d.getTime()))].sort((a, b) => a - b).map((t) => clockLabel(new Date(t)));
  if (times.length <= 2) return times.join(' / ');
  return `${times[0]} – ${times[times.length - 1]}`;
};

// Games next to each other in `games` (in that order) that start at the same
// time (`byHour`: in the same clock hour of the same day), as
// [{ key, label, games }]; postponed or undated games share a slot with no
// label.
export const timeSlots = (games, { byHour = false } = {}) => {
  const slots = [];
  games.forEach((game) => {
    const start = game?.date && !game.status?.isPostponed ? new Date(game.date) : null;
    const key = !start ? 'none' : byHour ? `${start.toDateString()} ${start.getHours()}` : String(start.getTime());
    let slot = slots[slots.length - 1];
    if (!slot || slot.key !== key) {
      slot = { key, starts: [], games: [] };
      slots.push(slot);
    }
    slot.games.push(game);
    if (start) slot.starts.push(start);
  });
  // keys stay unique even if an hour comes back later in an unsorted list
  return slots.map(({ key, starts, games: list }, i) => ({ key: `${key}#${i}`, label: timesLabel(starts), games: list }));
};

export const groupByDay = (games, { byHour = false } = {}) => {
  const days = [];
  const other = new Map(); // postponed / TBD, by their status text
  [...games]
    .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0))
    .forEach((game) => {
      if (game.status?.isPostponed || !game.date) {
        const label = game.status?.isPostponed ? game.status.shortDetail || 'Postponed' : 'TBD';
        if (!other.has(label)) other.set(label, []);
        other.get(label).push(game);
        return;
      }
      const start = new Date(game.date);
      const key = start.toDateString();
      let day = days[days.length - 1];
      if (!day || day.key !== key) {
        day = { key, label: dayHeading(start), when: relativeDay(start), games: [] };
        days.push(day);
      }
      day.games.push(game);
    });
  const out = days.map(({ games: list, ...day }) => ({ ...day, slots: timeSlots(list, { byHour }) }));
  other.forEach((list, label) =>
    out.push({ key: `other:${label}`, label, when: null, slots: [{ key: 'all', label: '', games: list }] }),
  );
  return out;
};

// The day heading's right-hand word: TODAY / N DAYS FROM NOW..., but LIVE or
// FINAL while one of its games is open and live or over (Dec 14).
export const dayWhen = (day, openGameId) => {
  const open = openGameId ? day.slots.flatMap((slot) => slot.games).find((g) => g.id === openGameId) : null;
  const state = open?.status?.state;
  if (state === 'in') return 'LIVE';
  if (state === 'post') return 'FINAL';
  return day.when;
};
