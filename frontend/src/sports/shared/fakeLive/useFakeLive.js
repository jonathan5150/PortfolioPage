import { useEffect, useMemo, useRef, useState } from 'react';
import usePersistentState, { applyPreference, writePreference } from '../hooks/usePersistentState';
import { FAKE_LIVE_SPORTS, fakeGameAt } from './fakeLiveSim';

// SETTINGS > FAKE LIVE GAME: ON plays one game on the page as a made-up live
// game (fakeLiveSim.js), on the NFL, NBA, MLB and NHL pages. Kept on this
// device only (not in an account): it's a testing tool. Turning it on starts
// the run from the first play; it carries on across reloads in this tab.
const KEY = 'fakeLive';
const STARTED = 'fakeLiveStartedAt';

const startedAt = () => {
  try {
    const saved = Number(window.sessionStorage.getItem(STARTED));
    if (saved > 0) return saved;
  } catch {
    // no session storage: start now
  }
  const now = Date.now();
  try {
    window.sessionStorage.setItem(STARTED, String(now));
  } catch {
    // fine: it starts over on a reload
  }
  return now;
};

export const useFakeLiveSetting = () => {
  const [on] = usePersistentState(KEY, false);
  const set = (value) => {
    try {
      // every time it's turned on the game starts from its first play
      if (value) window.sessionStorage.removeItem(STARTED);
    } catch {
      // nothing to clear
    }
    writePreference(KEY, !!value);
    applyPreference(KEY, !!value);
  };
  return [!!on, set];
};

// The game to play: the one played before if it's still on the page, else the
// page's first finished game (its tabs then have a real box score to show), else
// its first upcoming one. A game that's really live is never replaced.
const pickGame = (games, previousId) => {
  const kept = previousId && games.find((g) => g.id === previousId && g.status?.state !== 'in');
  return kept || games.find((g) => g.status?.state === 'post') || games.find((g) => g.status?.state === 'pre') || null;
};

const TICK_MS = 1000;

// `games` with one of them replaced by the fake live game while the setting is
// on (the same list, untouched, while it's off); redrawn every second.
export const useFakeLiveGames = (lg, games) => {
  const [on] = useFakeLiveSetting();
  const active = on && FAKE_LIVE_SPORTS.includes(lg);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return undefined;
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [active]);
  const picked = useRef(null);
  return useMemo(() => {
    if (!active || !games?.length) return games;
    const base = pickGame(games, picked.current);
    if (!base) return games;
    picked.current = base.id;
    const fake = fakeGameAt(lg, base, now - startedAt());
    return games.map((g) => (g === base ? fake : g));
  }, [active, games, lg, now]);
};

export const isFakeGame = (game) => Boolean(game?.fake);
