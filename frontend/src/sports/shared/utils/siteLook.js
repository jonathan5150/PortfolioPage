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

// Each face but the default is drawn the size of Bricolage, so switching
// fonts doesn't move anything on the page: size (CSS size-adjust) scales it so
// a line of the site's usual text (capitals, names and numbers, bold) is as
// wide as in Bricolage, without its capitals growing more than 10% taller;
// ascent / descent (ascent- and descent-override, which size-adjust scales
// too) give every line exactly Bricolage's height and baseline. Measured in
// the browser from each font's own metrics (December 2026).
export const FONTS = [
  { key: 'bricolage', label: 'Bricolage', family: 'Bricolage Grotesque' },
  { key: 'montserrat', label: 'Montserrat', family: 'Montserrat', google: 'Montserrat:wght@300..900', size: 93.4, ascent: 99.6, descent: 28.9 },
  { key: 'poppins', label: 'Poppins', family: 'Poppins', google: 'Poppins:wght@300;400;500;600;700;800;900', size: 98.1, ascent: 94.8, descent: 27.5 },
  { key: 'opensans', label: 'Open Sans', family: 'Open Sans', google: 'Open+Sans:wght@300..800', size: 99.3, ascent: 93.6, descent: 27.2 },
  { key: 'robotocondensed', label: 'Roboto Condensed', family: 'Roboto Condensed', google: 'Roboto+Condensed:wght@300..900', size: 102.3, ascent: 91.0, descent: 26.4 },
  { key: 'nunito', label: 'Nunito', family: 'Nunito', google: 'Nunito:wght@300..1000', size: 99.0, ascent: 94.0, descent: 27.3 },
  { key: 'robotoslab', label: 'Roboto Slab', family: 'Roboto Slab', google: 'Roboto+Slab:wght@300..900', size: 99.8, ascent: 93.2, descent: 27.1 },
  { key: 'playfair', label: 'Playfair Display', family: 'Playfair Display', google: 'Playfair+Display:wght@400..900', size: 102.3, ascent: 91.0, descent: 26.4 },
  { key: 'jetbrains', label: 'JetBrains Mono', family: 'JetBrains Mono', google: 'JetBrains+Mono:wght@300..800', size: 89.0, ascent: 104.5, descent: 30.3 },
  { key: 'orbitron', label: 'Orbitron', family: 'Orbitron', google: 'Orbitron:wght@400..900', size: 83.2, ascent: 111.7, descent: 32.4 },
];

// the CSS font-family list a font is used by: its size-matched copy, then
// Bricolage (same size, so nothing moves while the copy loads)
const BASE = "'Bricolage Grotesque', sans-serif";
const alias = (font) => `Site ${font.family}`;
export const fontStack = (font) => {
  if (!font.google) return BASE;
  // Google's own copy, at the font's own size, if ours couldn't be made
  return font.unmatched ? `'${alias(font)}', '${font.family}', ${BASE}` : `'${alias(font)}', ${BASE}`;
};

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

// Google's stylesheet for the font, read here and turned into faces of our
// own (FontFace) under the font's alias, with its size and line metrics
// matched to Bricolage. The latin faces are fetched straight away (the other
// alphabets only if a page needs them). If that fails, the stylesheet goes in
// as is: the font still shows, just at its own size.
const loading = new Map();
// the basic latin face (the browser writes its range U+0-FF, Google U+0000-00FF)
const LATIN = /U\+0+-0*FF(?![0-9A-F])/i;
const loadFont = (font) => {
  if (!font?.google || typeof document === 'undefined') return Promise.resolve();
  if (loading.has(font.key)) return loading.get(font.key);
  const url = `https://fonts.googleapis.com/css2?family=${font.google}&display=swap`;
  const fallback = () => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = url;
    document.head.appendChild(link);
    // eslint-disable-next-line no-param-reassign
    font.unmatched = true;
    if (document.documentElement.dataset.font === font.key) {
      document.documentElement.style.setProperty('--site-font', fontStack(font));
    }
  };
  const done = (typeof FontFace === 'undefined' ? Promise.reject(new Error('no FontFace')) : fetch(url))
    .then((res) => (res.ok ? res.text() : Promise.reject(new Error(`fonts ${res.status}`))))
    .then((css) => {
      const faces = (css.match(/@font-face\s*{[^}]*}/g) || []).map((block) => {
        const get = (prop) => (block.match(new RegExp(`${prop}:\\s*([^;]+);`)) || [])[1];
        return new FontFace(alias(font), get('src'), {
          style: get('font-style') || 'normal',
          weight: get('font-weight') || '400',
          unicodeRange: get('unicode-range') || 'U+0-10FFFF',
          display: 'swap',
          sizeAdjust: `${font.size}%`,
          ascentOverride: `${font.ascent}%`,
          descentOverride: `${font.descent}%`,
          lineGapOverride: '0%',
        });
      });
      if (!faces.length) throw new Error('no faces');
      faces.forEach((face) => document.fonts.add(face));
      return Promise.all(faces.filter((f) => LATIN.test(f.unicodeRange)).map((f) => f.load().catch(() => {})));
    })
    .catch(fallback);
  loading.set(font.key, done);
  return done;
};

// every face, for the FONT choices (each written in its own font)
export const loadAllFonts = () => Promise.all(FONTS.map(loadFont));

export const applyFont = (key) => {
  const font = FONTS.find((f) => f.key === valid(FONTS, key));
  loadFont(font);
  const root = document.documentElement;
  root.dataset.font = font.key;
  root.style.setProperty('--site-font', fontStack(font));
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
