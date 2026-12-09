import usePersistentState, { applyPreference, writePreference } from '../hooks/usePersistentState';

// SHOW SCOREBOARDS (SETTINGS): OFF (the default) shows a game's
// period-by-period score rows (with the win chance fill behind them) only when
// the game is open; ON shows them under every live and finished game on every
// sport, open or not. Saved on this device and to a signed-in visitor's
// account (account.js).
const KEY = 'showScoreboards';

export const useShowScoreboards = () => {
  const [on] = usePersistentState(KEY, false);
  // saved, and passed straight to every other user of the setting on the page
  const set = (value) => {
    writePreference(KEY, !!value);
    applyPreference(KEY, !!value);
  };
  return [!!on, set];
};
