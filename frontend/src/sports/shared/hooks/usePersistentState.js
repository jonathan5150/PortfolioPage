import { useCallback, useEffect, useRef, useState } from 'react';

// User preferences for the NFL app live in localStorage under one namespace,
// so they never collide with the MLB app's cookies.
const NAMESPACE = 'nflStatsWizard:';

export const readPreference = (key, fallback) => {
  try {
    const raw = window.localStorage.getItem(NAMESPACE + key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
};

// Signed-in visitors' choices also go to their account (account/account.js
// listens here), and come back from it: applyPreference sets a value from the
// account and tells every hook showing that key.
let onWrite = null;
export const setPreferenceWriteListener = (fn) => {
  onWrite = fn;
};

const subscribers = new Map(); // key -> Set of setters
const subscribe = (key, fn) => {
  if (!subscribers.has(key)) subscribers.set(key, new Set());
  subscribers.get(key).add(fn);
  return () => subscribers.get(key)?.delete(fn);
};

const store = (key, value) => {
  try {
    window.localStorage.setItem(NAMESPACE + key, JSON.stringify(value));
  } catch {
    // storage full or disabled (private mode) – preferences just won't persist
  }
};

export const writePreference = (key, value) => {
  store(key, value);
  onWrite?.(key, value);
};

// a value from the account: saved on this device and shown at once, without
// being sent back to the account
export const applyPreference = (key, value) => {
  store(key, value);
  subscribers.get(key)?.forEach((fn) => fn(value));
};

// Like useState, but the value survives reloads.
const usePersistentState = (key, initialValue) => {
  const [value, setValue] = useState(() =>
    readPreference(key, typeof initialValue === 'function' ? initialValue() : initialValue),
  );
  const keyRef = useRef(key);

  useEffect(() => subscribe(key, setValue), [key]);

  useEffect(() => {
    if (keyRef.current !== key) {
      keyRef.current = key;
      setValue(readPreference(key, typeof initialValue === 'function' ? initialValue() : initialValue));
    }
    // initialValue is intentionally not a dependency: it's only a default
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const update = useCallback((next) => {
    setValue((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      writePreference(keyRef.current, resolved);
      return resolved;
    });
  }, []);

  return [value, update];
};

// Per-game preferences (e.g. which panel each game card shows) stored in one map,
// trimmed so it can't grow without bound across a season.
const MAX_MAP_ENTRIES = 120;

export const usePersistentMapEntry = (mapKey, entryKey, fallback, maxEntries = MAX_MAP_ENTRIES) => {
  const [value, setValue] = useState(() => readPreference(mapKey, {})?.[entryKey] ?? fallback);

  const update = useCallback(
    (next) => {
      setValue((prev) => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        const map = readPreference(mapKey, {}) || {};
        delete map[entryKey];
        map[entryKey] = resolved;
        const keys = Object.keys(map);
        if (keys.length > maxEntries) {
          keys.slice(0, keys.length - maxEntries).forEach((k) => delete map[k]);
        }
        writePreference(mapKey, map);
        return resolved;
      });
    },
    [mapKey, entryKey, maxEntries],
  );

  return [value, update];
};

export default usePersistentState;
