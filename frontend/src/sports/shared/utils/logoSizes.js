import { useEffect, useState } from 'react';

// REVERSE LOGO SIZES (SETTINGS, under MODEL): OFF (the default) or ON. ON swaps
// the team logos' two sizes: a closed game shows them at the size an open game
// normally does (fitted to the cell), and opening a game zooms them in the way
// a closed game normally does. Remembered on this device; marks the page
// <html data-logo-sizes="reversed"> (see SiteStyle.css).

const KEY = 'reverseLogoSizes';
const listeners = new Set();

const saved = () => {
  try {
    return window.localStorage.getItem(KEY) === 'on';
  } catch {
    return false;
  }
};

const apply = (on) => {
  if (on) document.documentElement.dataset.logoSizes = 'reversed';
  else delete document.documentElement.dataset.logoSizes;
};

export const setReverseLogoSizes = (value) => {
  const on = !!value;
  apply(on);
  try {
    if (on) window.localStorage.setItem(KEY, 'on');
    else window.localStorage.removeItem(KEY);
  } catch {
    // storage blocked: it still applies for this visit
  }
  listeners.forEach((fn) => fn(on));
};

export const useReverseLogoSizes = () => {
  const [on, setOn] = useState(saved);
  useEffect(() => {
    listeners.add(setOn);
    return () => listeners.delete(setOn);
  }, []);
  return [on, setReverseLogoSizes];
};

// applied before the first paint, so the logos never start at the wrong size
if (typeof document !== 'undefined') apply(saved());
