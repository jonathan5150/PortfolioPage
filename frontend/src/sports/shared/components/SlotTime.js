import React from 'react';
import StartsIn from './StartsIn';

// One gold time heading over the games that start at the same time
// ("7:00PM"; the NFL's are by the hour: "3:05PM / 3:25PM", dayGroups'
// timeSlots), as the lists used to have before each game got its own. While
// the group's next game is within the hour it says how long until it starts
// and pulses (motion STARTING SOON).
const HOUR_MS = 60 * 60 * 1000;

const nextStart = (games) =>
  games
    .filter((g) => g.status?.state === 'pre' && g.date)
    .reduce((best, g) => (!best || new Date(g.date) < new Date(best.date) ? g : best), null);

// noTime: the games show their own start times (the NFL's live and upcoming
// info rows), so only STARTS IN is shown, and only within the hour
const SlotTime = ({ slot, noTime = false }) => {
  if (!slot?.label) return null;
  const next = nextStart(slot.games);
  const soon = !!next && new Date(next.date).getTime() - Date.now() < HOUR_MS;
  if (noTime) {
    return soon ? (
      <div className="game-group-subtime slot-time soon starts-only">
        <StartsIn game={next} />
      </div>
    ) : null;
  }
  return (
    <div className={`game-group-subtime slot-time ${soon ? 'soon' : ''}`}>
      {slot.label}
      {next && <StartsIn game={next} />}
    </div>
  );
};

export default SlotTime;
