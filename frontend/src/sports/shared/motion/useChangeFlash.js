import { useEffect, useRef, useState } from 'react';
import { motionOn } from './motionOn';

// SCORE POP (and anything else that should flash when its
// value changes): true for a moment after `value` changes, never on the
// first render, so a score only pops when it goes up during a game.
const FLASH_MS = 1400;

const useChangeFlash = (value) => {
  const previous = useRef(value);
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    const before = previous.current;
    previous.current = value;
    if (before === value || before === undefined || before === null || before === '' || !motionOn()) {
      return undefined;
    }
    setFlash(true);
    const timer = setTimeout(() => setFlash(false), FLASH_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return flash;
};

export default useChangeFlash;
