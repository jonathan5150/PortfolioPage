import { useEffect } from 'react';
import motionOn from '../motion/motionOn';

// A sideways bar chart (ChartFrame) that someone slid away from its newest
// games glides gently back to them once it's been left alone for `wait` ms
// (Dec 17). Touching it (or scrolling it with a wheel) stops a glide where it
// is and starts the wait again; it waits while a finger is on it.
// The scroller runs right to left, so its starting place is scrollLeft 0 and
// slid-back places are negative.
export const GLIDE_WAIT_MS = 7000;

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
// longer slides take a little longer to come back, within 1-2 s
const glideMs = (distance) => Math.min(2000, Math.max(1000, distance * 2.4));

export default function useGlideBack(ref, wait = GLIDE_WAIT_MS) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    let timer = null;
    let frame = null;
    let gliding = false;
    let touching = false;

    const atStart = () => Math.abs(el.scrollLeft) < 1;
    const clearWait = () => {
      if (timer) clearTimeout(timer);
      timer = null;
    };
    const stopGlide = () => {
      if (frame) cancelAnimationFrame(frame);
      frame = null;
      gliding = false;
    };
    const glide = () => {
      timer = null;
      if (touching || atStart()) return;
      if (!motionOn()) {
        el.scrollLeft = 0;
        return;
      }
      const from = el.scrollLeft;
      const ms = glideMs(Math.abs(from));
      const t0 = performance.now();
      gliding = true;
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        el.scrollLeft = from * (1 - easeInOut(t));
        if (t < 1) {
          frame = requestAnimationFrame(step);
        } else {
          frame = null;
          gliding = false;
        }
      };
      frame = requestAnimationFrame(step);
    };
    // (re)start the wait: from the last touch or scroll (a fling's coasting included)
    const startWait = () => {
      clearWait();
      if (!touching && !atStart()) timer = setTimeout(glide, wait);
    };

    const onScroll = () => {
      if (!gliding) startWait();
    };
    const onDown = () => {
      touching = true;
      stopGlide();
      clearWait();
    };
    const onUp = () => {
      if (!touching) return;
      touching = false;
      startWait();
    };
    const onWheel = () => {
      stopGlide();
      startWait();
    };

    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('touchstart', onDown, { passive: true });
    el.addEventListener('touchend', onUp, { passive: true });
    el.addEventListener('touchcancel', onUp, { passive: true });
    el.addEventListener('mousedown', onDown);
    window.addEventListener('mouseup', onUp);
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => {
      clearWait();
      stopGlide();
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('touchstart', onDown);
      el.removeEventListener('touchend', onUp);
      el.removeEventListener('touchcancel', onUp);
      el.removeEventListener('mousedown', onDown);
      window.removeEventListener('mouseup', onUp);
      el.removeEventListener('wheel', onWheel);
    };
  }, [ref, wait]);
}
