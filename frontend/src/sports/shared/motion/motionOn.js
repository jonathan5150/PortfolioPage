// The motions drawn by code (CountUp, useChangeFlash) move only when the
// page may: not on GRAPHICS > LOW, nor when the phone asks for reduced
// motion, the same as Motion.scss's CSS ones.
const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export const motionOn = () =>
  typeof document !== 'undefined' && document.documentElement.dataset.quality !== 'low' && !reducedMotion();

export default motionOn;
