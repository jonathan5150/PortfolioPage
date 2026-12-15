import usePersistentState, { applyPreference, readPreference, writePreference } from '../hooks/usePersistentState';
import motionOn from '../motion/motionOn';

// TIE DYE (SETTINGS > OPTIONS, Dec 14): ON, while a game is open, the site's
// accent colour (SETTINGS > COLORS) gives way to the two teams' colours across
// the whole page: words drawn in it (the title, the sport menu, FILTER, the
// week, section and time headings, picked tabs and buttons) run from the away
// team's colour on the left to the home team's on the right; its borders (the
// title's, picked buttons') are away on the left, home on the right; anything
// else in it takes the away colour, its deep shade the home one
// (html[data-tie-dye], sports.scss). Still once there: it fades in slowly as
// the game opens and back out as it closes. ON is the default (Dec 14).
// OFF: the chosen colour as usual.
// Saved on this device and to a signed-in visitor's account (account.js).
const KEY = 'tieDye';

const isOn = () => readPreference(KEY, true) !== false; // on by default

// "rgb(1, 2, 3)" / "rgba(1, 2, 3, 1)" / "#010203" -> [1, 2, 3]
const parse = (color) => {
  const c = String(color || '').trim();
  const hex = c.match(/^#([0-9a-f]{6})$/i);
  if (hex) return [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16));
  const nums = c.match(/[\d.]+/g);
  return nums && nums.length >= 3 ? nums.slice(0, 3).map(Number) : null;
};

// lifted so words in it still read on the dark page (navy, dark red teams)
const lift = ([r, g, b]) => {
  const max = Math.max(r, g, b, 1);
  const k = max < 200 ? 200 / max : 1;
  return [r, g, b].map((v) => Math.round(Math.min(255, v * k + 20)));
};

// the faded ones: the words' ends, the accent and its deep shade
const VARS = ['--td-away', '--td-home', '--accent-rgb', '--accent-deep-rgb'];

// The colours fade in slowly once the opened game has slid into place, and
// fade back out as it closes: a few dozen steps over FADE_MS (custom colour
// values can't be eased by CSS). Instant with motion off.
const FADE_MS = 700;
const STEP_MS = 50;
const START_DELAY_MS = 700; // the open / close slide first

let shown = null; // VARS' values as drawn now (triplets)
let theme = null; // [accent, deep]: SETTINGS > COLORS's, before tie dye
let timer = null;
let delay = null;
let watch = null; // checks an opened game is still there (see startTieDye)

const triple = (rgb) => rgb.map((v) => Math.round(v)).join(', ');
const read = (name) => parse(`rgb(${getComputedStyle(document.documentElement).getPropertyValue(name)})`);

const paint = (vals) => {
  const root = document.documentElement;
  VARS.forEach((v, i) => root.style.setProperty(v, triple(vals[i])));
  shown = vals;
};

const clearRoot = () => {
  const root = document.documentElement;
  clearInterval(watch);
  watch = null;
  root.removeAttribute('data-tie-dye');
  root.removeAttribute('data-td-theme');
  VARS.forEach((v) => root.style.removeProperty(v));
  shown = null;
  theme = null;
};

const halt = () => {
  clearInterval(timer);
  clearTimeout(delay);
  timer = null;
  delay = null;
};

const fade = (to, done) => {
  halt();
  if (!motionOn()) {
    paint(to);
    done?.();
    return;
  }
  const from = shown;
  const t0 = performance.now();
  const step = () => {
    const p = Math.min(1, (performance.now() - t0) / FADE_MS);
    const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2; // ease in and out
    paint(from.map((c, i) => c.map((v, k) => v + (to[i][k] - v) * e)));
    if (p >= 1) {
      halt();
      done?.();
    }
  };
  step();
  timer = setInterval(step, STEP_MS);
};

// now: put the theme back at once (leaving the page)
export const stopTieDye = (now = false) => {
  halt();
  clearInterval(watch);
  watch = null;
  if (!document.documentElement.hasAttribute('data-tie-dye')) return;
  if (now || !shown || !theme) {
    clearRoot();
    return;
  }
  const [accent, deep] = theme;
  // after the close slide, like the fade in after the open one: a fade during
  // the slide lost its steps on the phone and seemed to snap
  delay = setTimeout(() => fade([accent, accent, accent, deep], clearRoot), motionOn() ? START_DELAY_MS : 0);
};

// away / home: the open game's two ring colours
export const startTieDye = (away, home) => {
  const a = parse(away);
  const h = parse(home);
  if (!a || !h || !isOn()) {
    stopTieDye(true);
    return;
  }
  halt();
  const root = document.documentElement;
  if (!shown) {
    // from SETTINGS > COLORS's colour: both ends start as it
    theme = [read('--accent-rgb'), read('--accent-deep-rgb')];
    if (!theme[0] || !theme[1]) return;
    paint([theme[0], theme[0], theme[0], theme[1]]);
    // the usual colour, for what's drawn once and kept (the background lines,
    // SiteBackground.js): drawn in it, not the teams'
    root.setAttribute('data-td-theme', triple(theme[0]));
    root.setAttribute('data-tie-dye', '');
  }
  // however the game goes away (closed, a new week or day, another section),
  // the colours go back once no game is open
  clearInterval(watch);
  watch = setInterval(() => {
    if (!document.querySelector('.game-slot.open')) stopTieDye();
  }, 1000);
  const A = lift(a);
  const H = lift(h);
  delay = setTimeout(() => fade([A, H, A, H]), motionOn() ? START_DELAY_MS : 0);
};

export const useTieDye = () => {
  const [on] = usePersistentState(KEY, true);
  const set = (value) => {
    writePreference(KEY, !!value);
    applyPreference(KEY, !!value);
    // a game open now follows at once
    const box = document.querySelector('.game-container:has(.game-slot.open)');
    if (!value || !box) stopTieDye();
    else {
      const look = getComputedStyle(box);
      startTieDye(look.getPropertyValue('--ring-away'), look.getPropertyValue('--ring-home'));
    }
  };
  return [on !== false, set];
};
