import usePersistentState, { applyPreference, writePreference } from '../hooks/usePersistentState';

// SHOW SCOREBOARDS (SETTINGS): ON shows every finished game's period-by-period
// score rows (with the win chance fill behind them) on every sport, open or
// not; OFF (the default for anyone who hasn't chosen, since Dec 13) shows them
// only when the game is open. Live games always show theirs (Dec 13). Saved on
// this device and to a signed-in visitor's account (account.js).
const KEY = 'showScoreboards';
export const SHOW_SCOREBOARDS_DEFAULT = false;

export const useShowScoreboards = () => {
  const [on] = usePersistentState(KEY, SHOW_SCOREBOARDS_DEFAULT);
  // saved, and passed straight to every other user of the setting on the page
  const set = (value) => {
    writePreference(KEY, !!value);
    applyPreference(KEY, !!value);
  };
  return [!!on, set];
};

// whether a game's score rows stay open while it's closed: always when it's
// live, with the setting on when it's finished
export const boardPinned = (showBoards, state) => state === 'in' || (showBoards && state === 'post');
