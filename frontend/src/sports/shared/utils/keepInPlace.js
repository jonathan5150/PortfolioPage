// Keeps an element where it is on screen while things above it grow or shrink
// (SETTINGS > SHOW SCOREBOARDS opening or closing every game's score rows
// further up the list): every frame, the box it scrolls in is scrolled by as
// much as the element moved, so the person's view doesn't jump.
//
// It keeps at it while things are still moving (the rows ease open, and some
// wait for their data), until nothing has moved for QUIET_MS, at most MAX_MS,
// and stops at once if the person scrolls or touches the page themselves.

const QUIET_MS = 900;
const MAX_MS = 8000;

const scrollParent = (el) => {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node;
  }
  return document.scrollingElement || document.documentElement;
};

let stopCurrent = null;

const keepInPlace = (el) => {
  if (!el || typeof window === 'undefined') return;
  stopCurrent?.();
  const box = scrollParent(el);
  const target = el.getBoundingClientRect().top;
  const start = performance.now();
  let lastMove = start;
  let frame = 0;
  let done = false;

  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(frame);
    ['wheel', 'touchstart', 'keydown'].forEach((type) => window.removeEventListener(type, stop, true));
    if (stopCurrent === stop) stopCurrent = null;
  };
  stopCurrent = stop;
  ['wheel', 'touchstart', 'keydown'].forEach((type) => window.addEventListener(type, stop, { capture: true, passive: true }));

  const step = (now) => {
    if (done) return;
    const moved = el.getBoundingClientRect().top - target;
    if (Math.abs(moved) >= 0.5) {
      box.scrollTop += moved;
      lastMove = now;
    }
    if (now - lastMove > QUIET_MS || now - start > MAX_MS) stop();
    else frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
};

export default keepInPlace;
