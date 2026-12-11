import usePersistentState, { applyPreference, writePreference } from '../hooks/usePersistentState';

// SHOW SCOREBOARDS (SETTINGS): ON (the default for anyone who hasn't chosen)
// shows every live and finished game's period-by-period score rows (with the
// win chance fill behind them) on every sport, open or not; OFF shows them
// only when the game is open. Saved on this device and to a signed-in
// visitor's account (account.js).
const KEY = 'showScoreboards';
export const SHOW_SCOREBOARDS_DEFAULT = true;

export const useShowScoreboards = () => {
  const [on] = usePersistentState(KEY, SHOW_SCOREBOARDS_DEFAULT);
  // saved, and passed straight to every other user of the setting on the page
  const set = (value) => {
    writePreference(KEY, !!value);
    applyPreference(KEY, !!value);
  };
  return [!!on, set];
};
