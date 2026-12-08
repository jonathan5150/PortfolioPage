import { useEffect } from 'react';
import { readCookie, writeCookie } from './cookies';
import usePersistentState, { readPreference } from '../hooks/usePersistentState';

// FONT, COLORS and STYLE (SETTINGS): the site's typeface, colour scheme and look.
//
// FONT swaps --site-font on <html> (SiteStyle.css sets every element in that
// font), loading the face from Google Fonts the first time it's picked.
// COLORS sets <html data-color="..."> (SiteStyle.css): the accent (the gold
// everywhere on the sports pages, --accent-rgb), the cards, controls and menus,
// and the page behind the moving background (which takes the accent too).
// STYLE sets <html data-look="...">: the moving background (SiteBackground)
// and how the boxes are drawn. The first of each list is the site as it was,
// the default.
//
// Saved in a cookie for everyone (a year), and for a signed-in visitor in
// their account as well (siteFont / siteColor / siteLook, synced by
// account/account.js);
// an account's choice wins on sign-in.

export const FONTS = [
  { key: 'bricolage', label: 'Bricolage', family: "'Bricolage Grotesque', sans-serif", google: 'Bricolage+Grotesque:wght@300;400;500;600;700;800' },
  { key: 'inter', label: 'Inter', family: "'Inter', sans-serif", google: 'Inter:wght@300;400;500;600;700;800;900' },
  { key: 'oswald', label: 'Oswald', family: "'Oswald', sans-serif", google: 'Oswald:wght@300;400;500;600;700' },
  { key: 'barlow', label: 'Barlow Condensed', family: "'Barlow Condensed', sans-serif", google: 'Barlow+Condensed:wght@300;400;500;600;700;800;900' },
  { key: 'kanit', label: 'Kanit', family: "'Kanit', sans-serif", google: 'Kanit:wght@300;400;500;600;700;800;900' },
  { key: 'saira', label: 'Saira', family: "'Saira', sans-serif", google: 'Saira:wght@300;400;500;600;700;800;900' },
  { key: 'chakra', label: 'Chakra Petch', family: "'Chakra Petch', sans-serif", google: 'Chakra+Petch:wght@300;400;500;600;700' },
  { key: 'sora', label: 'Sora', family: "'Sora', sans-serif", google: 'Sora:wght@300;400;500;600;700;800' },
  { key: 'outfit', label: 'Outfit', family: "'Outfit', sans-serif", google: 'Outfit:wght@300;400;500;600;700;800;900' },
  { key: 'teko', label: 'Teko', family: "'Teko', sans-serif", google: 'Teko:wght@300;400;500;600;700' },
];

// COLORS: swatch is the accent shown beside its name (the colours themselves
// are in SiteStyle.css, html[data-color])
export const COLORS = [
  { key: 'gold', label: 'Gold', swatch: '#f5d16b' },
  { key: 'midnight', label: 'Midnight', swatch: '#7db0ff' },
  { key: 'emerald', label: 'Emerald', swatch: '#34d399' },
  { key: 'crimson', label: 'Crimson', swatch: '#f87171' },
  { key: 'royal', label: 'Royal', swatch: '#c494ff' },
  { key: 'ice', label: 'Ice', swatch: '#67e8f9' },
  { key: 'sunset', label: 'Sunset', swatch: '#fb923c' },
  { key: 'mono', label: 'Mono', swatch: '#e5e5e5' },
  { key: 'neon', label: 'Neon', swatch: '#bef264' },
  { key: 'rose', label: 'Rose', swatch: '#f472b6' },
  { key: 'teal', label: 'Teal', swatch: '#2dd4bf' },
  { key: 'copper', label: 'Copper', swatch: '#d9895a' },
  { key: 'sky', label: 'Sky', swatch: '#38bdf8' },
  { key: 'ruby', label: 'Ruby', swatch: '#e11d48' },
];

// STYLES: the page's whole look: its moving background and how the boxes on
// it are drawn (SiteStyle.css and SiteBackground.css, html[data-look])
export const STYLES = [
  { key: 'classic', label: 'Classic', note: 'Braided lines' },
  { key: 'aurora', label: 'Aurora', note: 'Drifting light' },
  { key: 'stars', label: 'Starfield', note: 'Twinkling stars' },
  { key: 'grid', label: 'Retro Grid', note: 'Scrolling horizon' },
  { key: 'waves', label: 'Waves', note: 'Rolling tide' },
  { key: 'bokeh', label: 'Bokeh', note: 'Floating lights' },
  { key: 'rain', label: 'Rain', note: 'Falling streaks' },
  { key: 'pulse', label: 'Pulse', note: 'Radiating rings' },
  { key: 'glass', label: 'Glass', note: 'Frosted panels' },
  { key: 'flat', label: 'Flat', note: 'Still and square' },
];

const FONT_KEY = 'siteFont';
const COLOR_KEY = 'siteColor';
const LOOK_KEY = 'siteLook';
const valid = (list, key) => (list.some((x) => x.key === key) ? key : list[0].key);

// ---------- applying ----------

const loaded = new Set(['bricolage']); // index.html loads the default
const loadFont = (font) => {
  if (loaded.has(font.key) || typeof document === 'undefined') return;
  loaded.add(font.key);
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`;
  link.dataset.siteFont = font.key;
  document.head.appendChild(link);
};

// every face, for the FONT choices (each written in its own font)
export const loadAllFonts = () => FONTS.forEach(loadFont);

export const applyFont = (key) => {
  const font = FONTS.find((f) => f.key === valid(FONTS, key));
  loadFont(font);
  const root = document.documentElement;
  root.dataset.font = font.key;
  root.style.setProperty('--site-font', font.family);
};

// the first (the default) sets no attribute: the site as it was
const applyAttribute = (name, list) => (key) => {
  const value = valid(list, key);
  const root = document.documentElement;
  if (value === list[0].key) delete root.dataset[name];
  else root.dataset[name] = value;
};
export const applyColor = applyAttribute('color', COLORS);
export const applyLook = applyAttribute('look', STYLES);

// ---------- saved choice ----------

// the cookie, else this device's saved setting (an account's lands there too)
const saved = (key, list) => valid(list, readCookie(key) || readPreference(key, null));

// applied before the first paint (this file is imported by App.js), so the
// page never shows in the default look first
if (typeof document !== 'undefined') {
  applyFont(saved(FONT_KEY, FONTS));
  applyColor(saved(COLOR_KEY, COLORS));
  applyLook(saved(LOOK_KEY, STYLES));
}

// [value, set] for a setting: set saves the cookie and the preference (which
// an account then saves too); a value arriving from an account is applied and
// written to the cookie as well
const useLookSetting = (key, list, apply) => {
  const [value, setValue] = usePersistentState(key, () => saved(key, list));
  const current = valid(list, value);
  useEffect(() => {
    apply(current);
    writeCookie(key, current, 365);
  }, [current, key, apply]);
  return [current, setValue];
};

export const useSiteFont = () => useLookSetting(FONT_KEY, FONTS, applyFont);
export const useSiteColor = () => useLookSetting(COLOR_KEY, COLORS, applyColor);
export const useSiteLook = () => useLookSetting(LOOK_KEY, STYLES, applyLook);
