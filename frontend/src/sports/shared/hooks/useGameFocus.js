import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { onOverlay } from '../utils/overlay';
import { getTeamRingColors } from '../utils/teamColors';
import { holdBackgroundWork } from './useBackgroundPrefetch';
import { isLowQuality } from '../utils/graphicsQuality';
import { DETAILS_MS } from '../utils/detailsTiming';
import { startTieDye, stopTieDye } from '../utils/tieDye';
import { setMoving } from '../utils/motionGate';

// What happens around an open game on every sports page (NFL, NBA, MLB, UFC).
// The fading of everything else is CSS (.game-focus, see sports.scss); this
// does the rest:
//  - the site's background lines take the open game's two colours (away on one
//    set of lines, home on the other), fading back to gold when it closes
//  - a tap below the open game closes it (its own team cells toggle it too)
//  - the game slides up to the top of the scrolling box (panelRef, just under
//    the pinned header), and closing it slides the box back to where it was
//  - once it's at the top, everything else (already faded out) is taken out
//    of the list (.focus-only), so the list holds just that game: it doesn't
//    scroll at all if the game fits on the screen, and scrolls the whole game
//    natively, stopping at its real ends, if it's taller. Nothing is held in
//    place by code, so there's no bounce. Taking things out and putting them
//    back keeps the game exactly where it is on screen, so nothing jumps.
//  - only then do its details unfold (.focus-details), and they fold away
//    before everything else comes back: unfolding while the whole list was
//    there made a weak phone lay out and redraw all of it every frame
// Returns focusSpace: true while the box needs room at its end (so even the
// last game can reach the top), kept until the slide back has finished.

// A team's colour for the background lines: its border colour made vivid
// enough for thin lines on black (see below). Takes any colour ('#b3262b' or
// 'rgb(...)'/'rgba(...)').
export const lineColorFrom = (color) => {
  const hex = /^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(color || '');
  const [r, g, b] = hex
    ? hex.slice(1).map((h) => parseInt(h, 16))
    : ((color || '').match(/[\d.]+/g) || [245, 209, 107]).map(Number);
  // vivid but readable on black: the team's hue, more saturated, at a
  // brightness that shows up as thin lines (dark navies and blacks lifted,
  // nothing so light it turns pastel)
  const [h, s, l] = toHsl(r / 255, g / 255, b / 255);
  const sat = Math.min(1, s * 1.3 + 0.12);
  const light = Math.min(0.66, Math.max(0.56, l));
  return `hsl(${Math.round(h * 360)}, ${Math.round(sat * 100)}%, ${Math.round(light * 100)}%)`;
};

const toHsl = (r, g, b) => {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? ((g - b) / d + (g < b ? 6 : 0)) / 6 : max === g ? ((b - r) / d + 2) / 6 : ((r - g) / d + 4) / 6;
  return [h, s, l];
};

export const teamLineColor = (team) => lineColorFrom(getTeamRingColors(team)[0]);

const SLIDE_MS = 800; // the longest slide up (slideUpMs)
const FADE_MS = 580; // everything else fades out in 0.55s (sports.scss)
const FOLD_MS = DETAILS_MS + 30; // an open game's details fold away (detailsTiming), then the rest comes back
const GAP = 8; // space between the top of the box and the open game
// once the game is alone at the top, a short pause before its details unfold,
// so the team-coloured background lines can be seen a little longer
const UNFOLD_DELAY_MS = 150;

// The slides, done here rather than by the browser's own smooth scroll (about
// 0.4s up, too quick to watch): opening glides the game up to the top in about
// 0.5-0.8s, and closing glides the list back to where it was in about
// 0.6-1.1s. Longer for longer distances, within limits.
const slideUpMs = (distance) => Math.min(SLIDE_MS, 480 + Math.abs(distance) * 0.25);
const slideBackMs = (distance) => Math.min(1080, 620 + Math.abs(distance) * 0.38);
const SLIDE_EASE = 'cubic-bezier(0.65, 0, 0.35, 1)'; // ease in and out (cubic)
// The slide sets each moving layer's transition inline, which replaces its
// stylesheet one: this keeps the 0.55s fade (sports.scss) in it, so what
// fades as a game opens or closes (MODEL, ACCOUNT, SETTINGS... under the games
// on a phone, which slide as layers of their own) still fades instead of
// jumping, and holding a layer still never cuts a fade short.
const FADE_TRANSITION = 'opacity 0.55s ease';

// ---- the open game's width (wide screens) ----
// On a wide screen games sit side by side in a grid (Desktop.scss), and an open
// game takes the whole width once it's alone in the list. These slide its cell
// between the two sizes instead of letting it jump. On a phone the cell takes
// no part in the layout (no size of its own), so nothing changes and nothing
// slides.
const WIDTH_MS = 450;
const WIDTH_EASE = 'cubic-bezier(0.45, 0, 0.2, 1)';
const sizeOf = (cell) => {
  const r = cell.getBoundingClientRect();
  return { left: r.left, width: r.width };
};
const sameSize = (a, b) => Math.abs(a.width - b.width) < 2 && Math.abs(a.left - b.left) < 2;
// the open game's cell, if it has a box of its own (a wide screen); on a phone
// none, so nothing is measured (each measurement lays out the whole list)
const sizedCell = (slot) => {
  const cell = slot?.closest('.game-cell');
  return cell && getComputedStyle(cell).display !== 'contents' ? cell : null;
};
// holds the cell at `from` (its left edge and width, on screen), then slides
// it to `to`; `to` is given relative to where the cell's grid space starts
const slideCell = (cell, from, to, origin) => {
  const s = cell.style;
  s.transition = 'none';
  s.width = `${from.width}px`;
  s.marginLeft = `${from.left - origin}px`;
  void cell.offsetWidth; // the starting size takes effect before the slide begins
  s.transition = `width ${WIDTH_MS}ms ${WIDTH_EASE}, margin-left ${WIDTH_MS}ms ${WIDTH_EASE}`;
  s.width = `${to.width}px`;
  s.marginLeft = `${to.left - origin}px`;
};
const releaseCell = (cell) => {
  cell.style.transition = '';
  cell.style.width = '';
  cell.style.marginLeft = '';
};

const useGameFocus = ({ openKey, lineA, lineB, onClose, panelRef }) => {
  const isOpen = Boolean(openKey);

  // ---- the background lines ----
  // Two sets of lines are stacked: gold and team-coloured. Opening a game
  // fades the team set in over the gold (only its opacity changes, which the
  // phone's GPU does without redrawing anything); closing fades it back out.
  // Its colours stay put while it fades out, so it never flashes gold. Set on
  // the background itself, not the whole page: a colour set on the page is
  // passed down to everything on it, which made the phone restyle every
  // element at the moment a game opened or closed.
  useEffect(() => {
    const bg = document.querySelector('.site-background');
    if (!bg) return;
    if (isOpen && lineA && lineB) {
      bg.style.setProperty('--bg-team-a', lineA);
      bg.style.setProperty('--bg-team-b', lineB);
      bg.classList.add('team-on');
    } else {
      bg.classList.remove('team-on');
    }
  }, [isOpen, lineA, lineB]);
  // leaving the page puts them back to gold
  useEffect(() => () => document.querySelector('.site-background')?.classList.remove('team-on'), []);
  // TIE DYE (started when a game opens, below) stops when it closes
  useEffect(() => {
    if (!isOpen) stopTieDye();
  }, [isOpen]);
  useEffect(() => () => stopTieDye(true), []);

  // ---- tap below the game to close ----
  // Only the empty background below the open game closes it (its own score
  // area toggles it too). Nothing above its bottom edge does - not the header,
  // not the faded-out space above it - so a tap there is never mistaken for a
  // tap on the background. The parlay slip and DONE bar never close it.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  // FILTER and the day picker leave it open too: a tap inside their drop-down,
  // or one that only dismisses it, closes the drop-down and nothing else.
  useEffect(() => {
    if (!isOpen) return undefined;
    // noted on window, ahead of the drop-downs' own pointerdown that closes them
    let menuAtDown = false;
    const noteMenu = () => {
      menuAtDown = !!document.querySelector('.nfl-dropdown-menu');
    };
    const closeOnTapBelow = (e) => {
      const dismissedMenu = menuAtDown;
      menuAtDown = false;
      if (dismissedMenu) return;
      if (
        e.target.closest?.('.game-slot.open, .parlay-bar, .hide-done-bar, .side-rail, .filter-wrapper, .nfl-dropdown-menu') ||
        onOverlay(e.target)
      )
        return;
      const slot = document.querySelector('.game-slot.open');
      if (!slot || e.clientY <= slot.getBoundingClientRect().bottom) return;
      closeRef.current();
    };
    window.addEventListener('pointerdown', noteMenu, true);
    document.addEventListener('click', closeOnTapBelow, true);
    return () => {
      window.removeEventListener('pointerdown', noteMenu, true);
      document.removeEventListener('click', closeOnTapBelow, true);
    };
  }, [isOpen]);

  // ---- scrollbars only while scrolling (wide screens) ----
  // A desktop browser draws a scrollbar whenever the list can scroll, so one
  // popped up as a game opened or the list changed height. Desktop.scss keeps
  // the scrollbars' space but draws them see-through; this marks the box (or
  // the MODEL / SETTINGS rail) while the user scrolls it - wheel, touch or
  // keys - so its scrollbar shows then, and goes again a moment after.
  // Scrolling done by the page itself (a game sliding to the top) shows none.
  useEffect(() => {
    const box = panelRef.current;
    if (!box) return undefined;
    // phones draw their own scrollbars only while scrolling, so nothing to do
    // there (and marking the box restyles the whole list)
    const wide = window.matchMedia('(min-width: 900px)');
    const timers = new Map();
    const show = (el) => {
      if (!wide.matches) return;
      el.classList.add('user-scrolling');
      clearTimeout(timers.get(el));
      timers.set(el, setTimeout(() => el.classList.remove('user-scrolling'), 900));
    };
    const fromEvent = (e) => {
      const rail = e.target.closest?.('.side-rail');
      show(rail && rail.scrollHeight > rail.clientHeight ? rail : box);
    };
    const SCROLL_KEYS = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '];
    const onKey = (e) => {
      if (SCROLL_KEYS.includes(e.key) && !e.target.closest?.('input, select, textarea')) show(box);
    };
    box.addEventListener('wheel', fromEvent, { passive: true });
    box.addEventListener('touchmove', fromEvent, { passive: true });
    window.addEventListener('keydown', onKey);
    return () => {
      box.removeEventListener('wheel', fromEvent);
      box.removeEventListener('touchmove', fromEvent);
      window.removeEventListener('keydown', onKey);
      timers.forEach((t) => clearTimeout(t));
    };
  }, [panelRef]);

  // ---- slide up, just the game, slide back ----
  const returnTo = useRef(null);
  // the open game's day box was gathered round it (games above it in the box
  // were taken out): its heading, fill and ring faded meanwhile
  const gathered = useRef(false);
  const target = useRef(null); // the open game's slot (marked data-focus-target: an attribute, as React rewrites its class list when it closes)
  const [focusSpace, setFocusSpace] = useState(false);
  // layout effect: the list is changed before the screen is drawn, so taking
  // things out or putting them back never shows a frame out of place
  useLayoutEffect(() => {
    const box = panelRef.current;
    if (!box) return undefined;
    const low = isLowQuality();
    // No scrolling by hand while the game slides (a scroll mid-slide fights
    // it). Done by refusing the gesture rather than switching the box's
    // scrolling off: switching that off and on made the phone redraw the whole
    // list each time, which showed as a flash.
    const blockWheel = (e) => e.preventDefault();
    const lock = () => {
      setMoving(true);
      box.classList.add('focus-sliding');
      box.addEventListener('wheel', blockWheel, { passive: false });
    };
    const unlock = () => {
      setMoving(false);
      box.classList.remove('focus-sliding');
      box.removeEventListener('wheel', blockWheel);
    };
    // keeps the game's spot on screen while things are taken out / put back
    const keepingPlace = (slot, change) => {
      const before = slot.getBoundingClientRect().top;
      change();
      box.scrollTop += slot.getBoundingClientRect().top - before;
    };
    const timers = [];
    const later = (fn, ms) => timers.push(setTimeout(fn, ms));
    let frame = 0;
    // Glides the box to top over duration(distance) ms, then runs done. The
    // GPU does the gliding: the box jumps straight to where it's going while
    // the list is held where it was with a transform, which then eases away.
    // The phone's compositor runs that at the screen's own rate (120 times a
    // second on a Pixel) whatever the main thread is doing. Moving the box a
    // step on each animation frame from here (as before) only moved when the
    // main thread had a frame free, about 46 times a second on a Pixel while a
    // game opened, with gaps of 25-45ms: the slide skipped.
    let sliding = null;
    // What moves with the list: the box's children, and for a box with no box
    // of its own (display: contents, like .side-rail on a phone, holding MODEL,
    // ACCOUNT, SETTINGS...) its children instead, since a transform on it does
    // nothing (they jumped straight to their new spot instead of gliding).
    // Not anything that sticks in place (the rail on a wide screen).
    const slidingLayers = (parent) =>
      [...parent.children].flatMap((el) => {
        const style = getComputedStyle(el);
        if (style.display === 'contents') return slidingLayers(el);
        return /^(sticky|fixed)$/.test(style.position) ? [] : [el];
      });
    const endSlide = () => {
      if (!sliding) return;
      sliding.forEach((el) => {
        el.style.transition = '';
        el.style.transform = '';
      });
      sliding = null;
    };
    const slideTo = (top, duration, done) => {
      const from = box.scrollTop;
      box.scrollTop = top;
      const distance = box.scrollTop - from; // as far as the box could go
      if (Math.abs(distance) < 1) {
        done();
        return;
      }
      const ms = Math.round(duration(distance));
      const layers = slidingLayers(box);
      layers.forEach((el) => {
        el.style.transition = FADE_TRANSITION;
        el.style.transform = `translate3d(0, ${distance}px, 0)`;
      });
      void box.offsetHeight; // held where it was before the glide starts
      layers.forEach((el) => {
        el.style.transition = `transform ${ms}ms ${SLIDE_EASE}, ${FADE_TRANSITION}`;
        el.style.transform = 'translate3d(0, 0, 0)';
      });
      sliding = layers;
      later(() => {
        endSlide();
        done();
      }, ms + 20);
    };
    const cleanup = () => {
      timers.forEach(clearTimeout);
      cancelAnimationFrame(frame);
      endSlide();
      unlock();
    };

    if (isOpen) {
      // the open game's team-coloured ring is drawn around its whole day box
      // (sports.scss): the box takes the game's two ring colours
      const openSlot = box.querySelector('.game-slot.open');
      const dayBox = openSlot?.closest('.game-container');
      if (dayBox) {
        const look = getComputedStyle(openSlot);
        ['--ring-away', '--ring-home'].forEach((v) => dayBox.style.setProperty(v, look.getPropertyValue(v)));
        // SETTINGS > TIE DYE: the accent colour in the two teams' colours
        startTieDye(look.getPropertyValue('--ring-away'), look.getPropertyValue('--ring-home'));
      }
      // a game closed a moment ago and still settling lets go of its layer
      box.querySelectorAll('[data-focus-settling]').forEach((el) => el.removeAttribute('data-focus-settling'));
      holdBackgroundWork(SLIDE_MS + 1000);
      if (returnTo.current === null) returnTo.current = box.scrollTop;
      setFocusSpace(true);
      lock();
      const startedAt = performance.now();
      // At the top: just the game stays in the list, which then scrolls it
      // natively, and its details unfold (cheap now, with nothing else in the
      // list to lay out again). Never before the rest has finished fading
      // out, so nothing vanishes while it can still be seen.
      const settle = () => {
        const wait = low ? 0 : FADE_MS - (performance.now() - startedAt);
        if (wait > 0) {
          later(settle, wait);
          return;
        }
        const slot = box.querySelector('.game-slot.open');
        if (!slot) return;
        slot.setAttribute('data-focus-target', '');
        target.current = slot;
        const cell = low ? null : sizedCell(slot);
        const narrow = cell && sizeOf(cell);
        keepingPlace(slot, () => box.classList.add('focus-only'));
        // the day box, now closed up round the game, fades its heading, fill
        // and ring back in (they were faded while games above it went)
        box.classList.remove('focus-gathering');
        // a wide screen: the game grows from its spot in the grid to the
        // whole width, and its details unfold once it's there
        const wide = cell && sizeOf(cell);
        const widening = Boolean(cell) && !sameSize(narrow, wide);
        if (widening) {
          slideCell(cell, narrow, wide, wide.left);
          later(() => releaseCell(cell), WIDTH_MS + 20);
        }
        // Data that came in during the slide is drawn now, while nothing
        // moves, and the details unfold two frames later, once that's done:
        // drawing it (and restyling the page for .focus-details) in the
        // unfold's first frames made a phone stall just as it began.
        // Anything newer waits until the details have unfolded.
        unlock();
        setMoving(true);
        const unfold = () => {
          frame = requestAnimationFrame(() => {
            frame = requestAnimationFrame(() => {
              frame = 0;
              box.classList.add('focus-details');
              later(() => setMoving(false), DETAILS_MS + 50);
            });
          });
        };
        later(unfold, (widening ? WIDTH_MS : 0) + UNFOLD_DELAY_MS);
      };
      later(() => {
        const slot = box.querySelector('.game-slot.open');
        if (!slot) return;
        // The game's day box comes with it: its heading and the game's info
        // row stay above it. The game slides straight to where it will sit
        // once the rest is taken out (measured that way for a moment, before
        // anything is drawn). With other games above it in the box, the box
        // closes up round it at the top: its heading, fill and ring fade out
        // meanwhile and back in once it has (.focus-gathering), so nothing
        // snaps into place.
        const dayBox = slot.closest('.game-container');
        // where the game sits below the box's top once it's alone in the list
        // (scrolled to the top; taking the rest out drops the scroll position,
        // so it's put back after measuring)
        let spot = GAP;
        if (dayBox) {
          const keep = box.scrollTop;
          const now = slot.getBoundingClientRect().top - dayBox.getBoundingClientRect().top;
          const tall = dayBox.getBoundingClientRect().height;
          slot.setAttribute('data-focus-target', '');
          box.classList.add('focus-only');
          box.scrollTop = 0;
          const above = slot.getBoundingClientRect().top - dayBox.getBoundingClientRect().top;
          const alone = dayBox.getBoundingClientRect().height;
          spot = slot.getBoundingClientRect().top - box.getBoundingClientRect().top;
          box.classList.remove('focus-only');
          slot.removeAttribute('data-focus-target');
          box.scrollTop = keep;
          // games above it in the box, or below it (the top game of a day:
          // the box's fill and ring otherwise stayed as long as the whole day
          // while it slid, then snapped short; Dec 14)
          gathered.current = now - above > 2 || tall - alone > 2;
          if (gathered.current) box.classList.add('focus-gathering');
        }
        const top = Math.max(
          0,
          Math.round(box.scrollTop + slot.getBoundingClientRect().top - box.getBoundingClientRect().top - spot),
        );
        if (Math.abs(top - box.scrollTop) < 2) {
          settle();
          return;
        }
        if (low) {
          box.scrollTop = top;
          settle();
          return;
        }
        slideTo(top, slideUpMs, settle);
      }, 30);
      return cleanup;
    }

    // Closing. The game's details first fold away while it's still the only
    // thing in the list (cheap), then everything else is put back
    // faded out (.focus-fading) and let go, so it fades in together instead of
    // popping in at full strength (something that wasn't on the page has
    // nothing to fade from); the game keeps its spot on screen meanwhile. Then
    // the box glides back to where it was.
    if (returnTo.current === null) return undefined;
    holdBackgroundWork(FOLD_MS + WIDTH_MS + 1080 + 900);
    const back = returnTo.current;
    lock();
    const wasFocused = Boolean(target.current) && box.classList.contains('focus-details');
    box.classList.remove('focus-details');
    // a day box gathered round the game: its heading, fill and ring fade out
    // while the details fold, so the games coming back above it don't push
    // them away with a snap; they fade back in with everything else
    if (gathered.current) box.classList.add('focus-gathering');
    const restore = () => {
      const slot = target.current;
      // the game keeps its own layer (sports.scss) through everything coming
      // back, until the list is at rest again
      if (slot) slot.setAttribute('data-focus-settling', '');
      if (slot && box.classList.contains('focus-only')) {
        box.classList.add('focus-fading');
        // measuring (in keepingPlace) settles the faded look before it's let go
        keepingPlace(slot, () => box.classList.remove('focus-only'));
      }
      box.classList.remove('focus-only', 'focus-fading', 'focus-gathering');
      gathered.current = false;
      if (slot) slot.removeAttribute('data-focus-target');
      target.current = null;
      returnTo.current = null;
      const done = () => {
        box.scrollTop = back;
        unlock();
        later(() => {
          setFocusSpace(false);
          if (slot) slot.removeAttribute('data-focus-settling');
        }, 100);
      };
      if (Math.abs(back - box.scrollTop) < 2) {
        later(done, low ? 0 : FADE_MS);
        return;
      }
      if (low) {
        box.scrollTop = back;
        done();
        return;
      }
      slideTo(back, slideBackMs, done);
    };
    // a wide screen: once the details have folded, the game shrinks back to
    // its spot in the grid while it's still alone, then everything comes back
    const narrowThenRestore = () => {
      const cell = low ? null : sizedCell(target.current);
      if (!cell || !box.classList.contains('focus-only')) {
        restore();
        return;
      }
      const wide = sizeOf(cell);
      const origin = cell.getBoundingClientRect().left - (parseFloat(cell.style.marginLeft) || 0);
      // where it'll sit: measured with everything back for a moment (and any
      // slide still under way let go), before anything is drawn
      releaseCell(cell);
      box.classList.remove('focus-only');
      const narrow = sizeOf(cell);
      box.classList.add('focus-only');
      if (sameSize(wide, narrow)) {
        restore();
        return;
      }
      slideCell(cell, wide, narrow, origin);
      later(() => {
        releaseCell(cell);
        restore();
      }, WIDTH_MS);
    };
    if (wasFocused && !low) later(narrowThenRestore, FOLD_MS);
    else narrowThenRestore();
    return cleanup;
  }, [isOpen, openKey, panelRef]);

  return { focusSpace };
};

export default useGameFocus;
