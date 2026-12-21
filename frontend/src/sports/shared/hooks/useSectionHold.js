import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motionOn } from '../motion/motionOn';

// AN OPEN GAME KEEPS ITS SECTION (Dec 20; the NFL list and every other team
// sport's FINISHED / LIVE / UPCOMING sections). A game sits in the section of
// its state, so an open live game that went final used to jump into FINISHED
// (usually collapsed, the open game hidden) and leave a blank screen. Now:
//  - the open game keeps the section it was opened in for as long as it's
//    open, showing its final score and state
//  - once it's closed and the list has slid back (settled), it fades out
//    where it is and the space closes up (its day box, or the whole section,
//    if it was the last game there)
//  - then it shows up in its new section: growing in and fading in if that
//    section is open, with everything it moves gliding instead of jumping.
//    The sections stay open or shut as they were (onRelease), except that
//    its new section opens if none would be left open.
// Games another game was opened over keep their old section until nothing is
// open. A new week / day (resetKey) lets go of them at once.

const FADE_MS = 280;
const CLOSE_MS = 420;
const EASE = 'cubic-bezier(0.45, 0, 0.2, 1)';
const SIZE = ['height', 'marginTop', 'marginBottom', 'paddingTop', 'paddingBottom', 'borderTopWidth', 'borderBottomWidth'];
const SHUT = Object.fromEntries(SIZE.map((p) => [p, '0px']));
const SIZE_TRANSITION = ['height', 'margin', 'padding', 'border-width'].map((p) => `${p} ${CLOSE_MS}ms ${EASE}`).join(', ');
const OURS = ['boxSizing', 'overflow', 'opacity', 'transition', 'transform', ...SIZE];

const ownBox = (el) => getComputedStyle(el).display !== 'contents';
// the boxes an element is drawn as (on a phone a game cell has none of its
// own, display: contents: its children are)
const boxesOf = (el) => (ownBox(el) ? [el] : [...el.children].flatMap(boxesOf));
const sizeOf = (box) => {
  const cs = getComputedStyle(box);
  return {
    height: `${box.offsetHeight}px`,
    marginTop: cs.marginTop,
    marginBottom: cs.marginBottom,
    paddingTop: cs.paddingTop,
    paddingBottom: cs.paddingBottom,
    borderTopWidth: cs.borderTopWidth,
    borderBottomWidth: cs.borderBottomWidth,
  };
};
const letGo = (box) => OURS.forEach((p) => (box.style[p] = ''));
const sel = (v) => (window.CSS?.escape ? window.CSS.escape(String(v)) : String(v));

// What moves for a game in a section: the whole section if the game was its
// last (whole: the section appears or goes), else its day box if it was the
// only game there, else its own cell.
const moverOf = (panel, id, key, whole) => {
  const section = panel.querySelector(`[data-section="${sel(key)}"]`);
  if (!section) return null;
  if (whole) return section;
  const cell = section.querySelector(`[data-game="${sel(id)}"]`);
  if (!cell) return null;
  const day = cell.closest('.game-container');
  return day && day.querySelectorAll('[data-game]').length === 1 ? day : cell;
};

// The thin line between games under one heading (a phone's .game-cell +
// .game-cell::before) goes and comes with its game; when the game is the
// first under its heading, the next game's line does instead.
const markLine = (mover, attr, value = '') => {
  if (!mover?.matches('.game-cell')) return [];
  const marked = [mover];
  const prev = mover.previousElementSibling;
  const next = mover.nextElementSibling;
  if (!prev?.matches('.game-cell') && next?.matches('.game-cell')) marked.push(next);
  marked.forEach((el) => el.setAttribute(attr, value));
  return marked;
};

// FLIP: what moved when the list changed glides from where it was. Measured
// as sections, the panels under them and (on a wide screen) game cells, each
// relative to its section so nothing moves twice.
const flipTargets = (panel) => [
  ...panel.querySelectorAll('[data-section]'),
  ...[...panel.querySelectorAll('.game-cell')].filter(ownBox),
  ...[...panel.querySelectorAll(':scope > .side-rail')].flatMap(boxesOf),
];
const spotOf = (el) => {
  const r = el.getBoundingClientRect();
  const section = el.matches('[data-section]') ? null : el.closest('[data-section]');
  if (!section) return { x: r.left, y: r.top };
  const s = section.getBoundingClientRect();
  return { x: r.left - s.left, y: r.top - s.top };
};
const measure = (panel) => new Map(flipTargets(panel).map((el) => [el, spotOf(el)]));
// returns the elements it moved (held where they were) and starts their glide
const glide = (panel, before) => {
  const moved = [];
  flipTargets(panel).forEach((el) => {
    const was = before.get(el);
    if (!was) return;
    const now = spotOf(el);
    const dx = was.x - now.x;
    const dy = was.y - now.y;
    if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
    el.style.transition = 'none';
    el.style.transform = `translate(${dx}px, ${dy}px)`;
    moved.push(el);
  });
  return {
    moved,
    start: () =>
      moved.forEach((el) => {
        el.style.transition = `transform ${CLOSE_MS}ms ${EASE}`;
        el.style.transform = '';
      }),
  };
};

const useSectionHold = ({ games, allGames = games, sectionOf, openId, settled, panelRef, resetKey, onRelease }) => {
  const [held, setHeld] = useState({}); // game id -> the section it's held in
  let current = held;
  // a new week / day: nothing held
  const [heldFor, setHeldFor] = useState(resetKey);
  if (heldFor !== resetKey) {
    setHeldFor(resetKey);
    current = {};
    if (Object.keys(held).length) setHeld(current);
  }
  // the open game is held in the section it's in now (set while rendering, so
  // there's never a frame with it anywhere else)
  if (openId && !(String(openId) in current)) {
    const game = games.find((g) => String(g.id) === String(openId));
    if (game) {
      current = { ...current, [game.id]: sectionOf(game) };
      setHeld(current);
    }
  }
  const placeOf = useCallback((game) => current[String(game.id)] ?? sectionOf(game), [current, sectionOf]);

  const latest = useRef({});
  latest.current = { games, allGames, sectionOf, onRelease, held: current };
  const timers = useRef([]);
  const later = (fn, ms) => timers.current.push(setTimeout(fn, ms));
  const touched = useRef(new Set()); // elements carrying our inline styles
  const glided = useRef([]); // elements gliding (only their transition is ours to let go)
  const job = useRef(null); // the release under way: { moves, before, existed }
  const leaving = useRef(false);

  const cleanUp = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
    touched.current.forEach((el) => {
      letGo(el);
      ['data-leaving', 'data-arriving'].forEach((a) => el.removeAttribute(a));
    });
    touched.current = new Set();
    glided.current.forEach((el) => {
      el.style.transition = '';
      el.style.transform = '';
    });
    glided.current = [];
  };

  // let go of the held games: everything they leave or join is measured just
  // before (for the glide), then React puts them in their own sections
  const release = (moves, animate) => {
    const panel = panelRef.current;
    const { games: shown, sectionOf: real, onRelease: told } = latest.current;
    leaving.current = false;
    job.current =
      animate && panel
        ? {
            moves,
            before: measure(panel),
            existed: new Set([...panel.querySelectorAll('[data-section]')].map((s) => s.dataset.section)),
          }
        : null;
    if (!animate) cleanUp();
    setHeld({});
    if (moves.length && told) told(moves, [...new Set(shown.map(real))]);
  };

  // closed and settled: the held games that changed section leave theirs
  useEffect(() => {
    if (openId) {
      // a game opened while one was on its way: put it where it goes now
      if (leaving.current) release([], false);
      return;
    }
    const ids = Object.keys(held);
    if (!settled || !ids.length || leaving.current) return;
    const { games: shown, allGames: all, sectionOf: real } = latest.current;
    const byId = new Map(shown.map((g) => [String(g.id), g]));
    const moves = ids
      .map((id) => ({ id, from: held[id], to: byId.has(id) ? real(byId.get(id)) : null }))
      .filter((m) => m.to && m.to !== m.from);
    const panel = panelRef.current;
    if (!moves.length || !panel || !motionOn()) {
      release(moves, false);
      return;
    }
    // what's left in each section afterwards (FILTER-hidden games keep a
    // section's heading)
    const going = new Set(moves.map((m) => m.id));
    const after = (g) => (going.has(String(g.id)) ? real(g) : held[String(g.id)] ?? real(g));
    const movers = moves
      .map((m) => moverOf(panel, m.id, m.from, !all.some((g) => after(g) === m.from)))
      .filter(Boolean);
    leaving.current = true;
    const boxes = movers.flatMap(boxesOf);
    boxes.forEach((b) => {
      touched.current.add(b);
      b.style.transition = `opacity ${FADE_MS}ms ease`;
      b.style.opacity = '0';
    });
    later(() => {
      boxes.forEach((b) => {
        const size = sizeOf(b);
        Object.assign(b.style, { boxSizing: 'border-box', overflow: 'hidden', transition: 'none', ...size });
      });
      movers.forEach((m) => markLine(m, 'data-leaving').forEach((el) => touched.current.add(el)));
      void panel.offsetHeight; // the full size takes effect before it closes up
      boxes.forEach((b) => Object.assign(b.style, { transition: SIZE_TRANSITION, ...SHUT }));
      later(() => release(moves, true), CLOSE_MS + 20);
    }, FADE_MS);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, settled, held]);

  // after the release: anything left over lets go, the games grow in where
  // they now are, and whatever moved glides from where it was
  useLayoutEffect(() => {
    const work = job.current;
    if (!work) return;
    job.current = null;
    const panel = panelRef.current;
    const leftovers = [...touched.current];
    touched.current = new Set();
    leftovers.forEach((el) => {
      if (!el.isConnected) return;
      letGo(el);
      el.removeAttribute('data-leaving');
    });
    if (!panel) return;
    // (a game going into a section that's only now opening isn't there yet:
    // it slides in with the section, SlideOpen)
    const movers = work.moves.map((m) => moverOf(panel, m.id, m.to, !work.existed.has(m.to))).filter(Boolean);
    const boxes = movers.flatMap(boxesOf);
    const sizes = boxes.map(sizeOf);
    boxes.forEach((b) => {
      touched.current.add(b);
      Object.assign(b.style, { boxSizing: 'border-box', overflow: 'hidden', opacity: '0', transition: 'none', ...SHUT });
    });
    movers.forEach((m) => markLine(m, 'data-arriving', 'start').forEach((el) => touched.current.add(el)));
    const { moved, start } = glide(panel, work.before);
    glided.current = moved;
    void panel.offsetHeight;
    start();
    boxes.forEach((b, i) => Object.assign(b.style, { transition: SIZE_TRANSITION, ...sizes[i] }));
    movers.forEach((m) => markLine(m, 'data-arriving', 'go'));
    later(() => {
      boxes.forEach((b) => Object.assign(b.style, { transition: `opacity ${FADE_MS}ms ease`, opacity: '1' }));
    }, CLOSE_MS);
    later(cleanUp, CLOSE_MS + FADE_MS + 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held]);

  // a new week / day, or leaving the page: nothing half done stays behind
  useEffect(() => {
    leaving.current = false;
    job.current = null;
    cleanUp();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => () => cleanUp(), []);

  return { placeOf };
};

// The sections stay open or shut as they were when a held game moves; its
// new section opens only if no section with games would be left open.
// collapsed: the Set in use now; keysAfter: the sections with games after.
export const keepSections = (collapsed, moves, keysAfter) => {
  const next = new Set(collapsed);
  if (!keysAfter.some((k) => !next.has(k))) moves.forEach((m) => next.delete(m.to));
  return next;
};

export default useSectionHold;
