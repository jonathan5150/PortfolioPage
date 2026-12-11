import { useEffect, useState } from 'react';

// "STARTS IN 12 MINUTES" beside an upcoming game's start time, once it's
// within the hour ("STARTING NOW" from its start until ESPN marks it live).
// Counts down on its own (every 15 s), whatever the page's polling does.
const WINDOW_MS = 60 * 60 * 1000;
const TICK_MS = 15 * 1000;

const StartsIn = ({ game }) => {
  const start = game?.status?.state === 'pre' && game.date ? new Date(game.date).getTime() : null;
  const [now, setNow] = useState(() => Date.now());
  const near = start !== null && start - now < WINDOW_MS + TICK_MS;
  useEffect(() => {
    if (!near) return undefined;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [near]);
  // far off: look again when it comes within the hour
  useEffect(() => {
    if (start === null || near) return undefined;
    const id = setTimeout(() => setNow(Date.now()), Math.min(start - Date.now() - WINDOW_MS, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [start, near]);
  if (start === null) return null;
  const left = start - now;
  if (left > WINDOW_MS) return null;
  const minutes = Math.ceil(left / 60000);
  return (
    <span className="starts-in">
      {minutes <= 0 ? 'STARTING NOW' : `STARTS IN ${minutes} ${minutes === 1 ? 'MINUTE' : 'MINUTES'}`}
    </span>
  );
};

export default StartsIn;
