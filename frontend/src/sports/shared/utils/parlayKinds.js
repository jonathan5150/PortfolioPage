import usePersistentState, { applyPreference, writePreference } from '../hooks/usePersistentState';
import { LEG_KINDS } from '../api/parlay';

// PARLAY's leg types (OVERS, UNDERS, ML, SPREAD, O/U; Dec 18): the ones
// switched off, so a type added later starts on. All on by default. Saved on
// this device and to a signed-in visitor's account (account.js).
const KEY = 'parlayKindsOff';

export const useParlayKinds = () => {
  const [off] = usePersistentState(KEY, []);
  const offSet = new Set(Array.isArray(off) ? off : []);
  const kinds = new Set(LEG_KINDS.map((k) => k.key).filter((k) => !offSet.has(k)));
  const toggle = (key) => {
    const next = offSet.has(key) ? [...offSet].filter((k) => k !== key) : [...offSet, key];
    writePreference(KEY, next);
    applyPreference(KEY, next);
  };
  return [kinds, toggle];
};
