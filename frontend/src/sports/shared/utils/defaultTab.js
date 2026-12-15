import { useRef } from 'react';
import usePersistentState, { applyPreference, readPreference, writePreference } from '../hooks/usePersistentState';

// Defaults picked by holding a button (Dec 14), each marked with a really
// tiny star (DefaultStar): the tab an opened game starts on
// (BOX SCORE, GAME LINES, TEAM STATS, PLAYER STATS: GameTabsBar) and the
// PLAYER STATS button it starts on (TDs, PLAYERS, STREAKS, PATTERNS, HOT,
// COLD). Saved on this device and to a signed-in visitor's account
// (account.js).
const KEY = 'defaultGameTab';
const TABS = ['boxscore', 'lines', 'stats', 'players'];
const MODE_KEY = 'defaultPlayerMode';

// holding a button this long makes it the default
export const HOLD_MS = 500;

// the default tab (the one with the star) for a game in `state` ('pre' /
// 'in' / 'post'): the one held, else BOX SCORE for live and finished games,
// GAME LINES for upcoming ones
export const starredTab = (state, saved = readPreference(KEY, null)) =>
  TABS.includes(saved) ? saved : state === 'pre' ? 'lines' : 'boxscore';

// the tab it opens on: the starred one, except that an upcoming game has no
// box score yet, so a held BOX SCORE opens it on GAME LINES (the star stays
// on BOX SCORE; Jonathan, Dec 14)
export const openingTab = (state, saved = readPreference(KEY, null)) => {
  const tab = starredTab(state, saved);
  return tab === 'boxscore' && state === 'pre' ? 'lines' : tab;
};

// the PLAYER STATS button it opens on, among `modes` (keys): the one held,
// else TDs where there is one (the NFL), else PLAYERS
export const openingMode = (modes, saved = readPreference(MODE_KEY, null)) =>
  modes.includes(saved) ? saved : modes.includes('tds') ? 'tds' : 'players';

const useSaved = (key, valid) => {
  const [saved] = usePersistentState(key, null);
  const set = (value) => {
    if (!valid(value)) return;
    writePreference(key, value);
    applyPreference(key, value);
  };
  return [valid(saved) ? saved : null, set];
};

export const useDefaultTab = () => useSaved(KEY, (t) => TABS.includes(t));
export const useDefaultMode = () => useSaved(MODE_KEY, (m) => typeof m === 'string' && m.length > 0);

// Hold-to-set on a row of buttons: holdProps(key) goes on each button.
export const useHoldToSet = (onSet) => {
  const timer = useRef(null);
  const end = () => {
    clearTimeout(timer.current);
    timer.current = null;
  };
  const holdProps = (key) => ({
    onPointerDown: () => {
      end();
      timer.current = setTimeout(() => {
        timer.current = null;
        onSet(key);
        if (navigator.vibrate) navigator.vibrate(12);
      }, HOLD_MS);
    },
    onPointerUp: end,
    onPointerLeave: end,
    onPointerCancel: end,
    onContextMenu: (e) => e.preventDefault(),
  });
  return { holdProps };
};
