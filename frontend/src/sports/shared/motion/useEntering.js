import { useEffect, useState } from 'react';

// True for a moment after `key` changes (a new day or week, the games
// arriving, a FILTER change): the list wears data-entering meanwhile, and
// Motion.scss's entrances (GAMES CASCADE IN, ODDS ROLL IN, WIN CHANCE DRAWS)
// only play then. Games hide (display: none) while another is open and
// would otherwise replay them each time it closes.
const ENTER_MS = 1800;

const useEntering = (key) => {
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    setEntering(true);
    const timer = setTimeout(() => setEntering(false), ENTER_MS);
    return () => clearTimeout(timer);
  }, [key]);
  return entering;
};

export default useEntering;
