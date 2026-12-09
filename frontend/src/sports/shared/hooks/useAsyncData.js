import { useEffect, useState } from 'react';
import { whenStill } from '../utils/motionGate';

// Runs an async loader whenever deps change; ignores stale responses.
// Pass enabled=false to defer loading (e.g. until a card is expanded).
// initial: data already on hand (e.g. odds fetched during the loading screen),
// shown from the first render and kept while the loader refreshes it.
//
// Every result is also remembered here (by the loader's code and its deps), so
// a panel shown again, or a second panel needing the same thing, starts with
// it at once instead of a loading message, while it refreshes quietly. And a
// load that comes straight back (from the request cache, loaded in the
// background by useBackgroundPrefetch) is drawn at once, even in the middle of
// a game sliding open: that's the panel's first drawing anyway, so it doesn't
// cost an extra one mid-slide. Only slower loads wait for the slide to end.

const FAST_MS = 80;
const MAX_REMEMBERED = 400;
const remembered = new Map(); // key -> data

const keyOf = (loader, deps) => {
  try {
    return `${loader.toString()}|${JSON.stringify(deps)}`;
  } catch {
    return null; // deps that can't be written out: not remembered
  }
};

const remember = (key, data) => {
  if (!key || data === undefined || data === null) return;
  remembered.delete(key);
  remembered.set(key, data);
  if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value);
};

const useAsyncData = (loader, deps, { enabled = true, keepPrevious = false, initial } = {}) => {
  const hasInitial = initial !== undefined && initial !== null;
  if (hasInitial) keepPrevious = true; // eslint-disable-line no-param-reassign
  const [state, setState] = useState(() => {
    const known = !hasInitial && enabled ? remembered.get(keyOf(loader, deps)) : undefined;
    const data = hasInitial ? initial : (known ?? null);
    return { data, error: null, loading: enabled && data === null };
  });

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const key = keyOf(loader, deps);
    const known = remembered.get(key);

    // something remembered for these deps: shown straight away, kept while it
    // refreshes
    setState((prev) => {
      if (known !== undefined) return { data: known, error: null, loading: true };
      return { data: keepPrevious ? prev.data : null, error: null, loading: true };
    });

    const started = Date.now();
    loader()
      .then((data) => {
        remember(key, data);
        const show = () => {
          if (active) setState({ data, error: null, loading: false });
        };
        // came straight back: drawn now; otherwise once any game sliding open
        // or closed has come to rest (motionGate)
        if (Date.now() - started < FAST_MS) show();
        else whenStill(show);
      })
      .catch((error) => {
        console.warn('NFL data load failed:', error);
        if (active) {
          setState((prev) => ({ data: keepPrevious || known !== undefined ? prev.data : null, error, loading: false }));
        }
      });

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, enabled]);

  return state;
};

export default useAsyncData;
