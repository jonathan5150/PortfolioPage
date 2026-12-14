import { useEffect } from 'react';
import usePersistentState, { readPreference } from '../hooks/usePersistentState';

// WINNER STYLE (SETTINGS): how a finished game's team cells show who won, on
// every sport (UFC's fighters too). TeamCell marks the cells .won / .lost;
// html[data-winner="<key>"] picks the look (styles/WinnerStyles.scss).
// Champion is the default (Dec 13); None sets no attribute: the cells as they
// always were.
//
// Saved on this device and to a signed-in visitor's account (account.js),
// put on before the first paint like FONT / COLORS / STYLE (App.js imports
// this file).
// Champion, the default, first; None last (Dec 13)
export const WINNER_STYLES = [
  { key: 'champion', label: 'Champion', note: 'Gold frame, grey loser' },
  { key: 'arrow', label: 'Arrow', note: 'Pointer by the score' },
  { key: 'goldscore', label: 'Gold Score', note: 'Glowing winning score' },
  { key: 'fade', label: 'Faded Loser', note: 'Loser goes grey' },
  { key: 'frame', label: 'Gold Frame', note: 'Glowing border' },
  { key: 'bar', label: 'Victory Bar', note: 'Gold bar underneath' },
  { key: 'badge', label: 'W Badge', note: 'W by the score' },
  { key: 'trophy', label: 'Trophy', note: 'Trophy by the score' },
  { key: 'shimmer', label: 'Shimmer', note: 'Gold sheen sweeps by' },
  { key: 'none', label: 'None', note: 'Cells as they are' },
]

const KEY = 'winnerStyle';
export const WINNER_STYLE_DEFAULT = 'champion';
const valid = (key) => (WINNER_STYLES.some((s) => s.key === key) ? key : WINNER_STYLE_DEFAULT);

export const applyWinnerStyle = (key) => {
  if (typeof document === 'undefined') return;
  const value = valid(key);
  const root = document.documentElement;
  if (value === 'none') delete root.dataset.winner;
  else root.dataset.winner = value;
};

// the saved choice, on before the first paint
applyWinnerStyle(readPreference(KEY, WINNER_STYLE_DEFAULT));

export const useWinnerStyle = () => {
  const [value, setValue] = usePersistentState(KEY, WINNER_STYLE_DEFAULT);
  const current = valid(value);
  useEffect(() => applyWinnerStyle(current), [current]);
  return [current, setValue];
};
