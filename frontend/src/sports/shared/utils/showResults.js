import usePersistentState, { applyPreference, writePreference } from '../hooks/usePersistentState';
import useAsyncData from '../hooks/useAsyncData';
import { getStoredPicks, graderFor } from '../api/modelGrading';

// SHOW RESULTS (SETTINGS > OPTIONS, Dec 14): ON puts a corner on a finished
// game's winning team cell, green when the model picked that winner, red when
// it picked the other side: its stored grade of the game's winner pick (BET
// or LEAN), or, until the hourly job has graded the game (GitHub sometimes
// runs it hours late), the stored pick's side against the winner. OFF, the
// default, shows none.
// Saved on this device and to a signed-in visitor's account (account.js).
const KEY = 'showResults';

export const useShowResults = () => {
  const [on] = usePersistentState(KEY, false);
  const set = (value) => {
    writePreference(KEY, !!value);
    applyPreference(KEY, !!value);
  };
  return [!!on, set];
};

// the side ('home' / 'away') a stored winner pick backs; UFC picks name a
// corner (red sits on the left, like the away team)
const pickedSide = (pick) =>
  pick?.side || (pick?.corner === 'red' ? 'away' : pick?.corner === 'blue' ? 'home' : null);

const markFor = async (lg, game, winnerSide) => {
  const grade = await graderFor(lg)(game).catch(() => null);
  if (grade?.winner === 'W') return 'right';
  if (grade?.winner === 'L') return 'wrong';
  if (!winnerSide) return null;
  const stored = await getStoredPicks(lg, game.id).catch(() => null);
  const side = pickedSide(stored?.picks?.winner);
  return side ? (side === winnerSide ? 'right' : 'wrong') : null;
};

// 'right', 'wrong' or null for a finished game's winning cell (`game` needs
// id and status.state; winnerSide: 'home' or 'away')
export const useModelResultMark = (lg, game, winnerSide) => {
  const [on] = useShowResults();
  const enabled = on && game?.status?.state === 'post';
  const mark = useAsyncData(() => markFor(lg, game, winnerSide), [lg, game?.id, winnerSide], { enabled });
  return enabled ? mark.data || null : null;
};
