// Every live red dot pulses together (the LIVE section heading's and each live
// game's, `nflPulse` in sports.scss), and every live logo breathes together
// (`m-breathe`, Motion.scss), and their team cells sweep together
// (`m-live-shine`), and the scoreboards' "now" lines breathe together
// (`winChanceNow`). A CSS animation starts when its element
// appears, so ones that appeared at different times were out of step.
// Each one is pinned to the page's own clock (startTime 0) as it appears, so
// they all share one beat.
const SYNCED = new Set(['nflPulse', 'm-breathe', 'm-live-shine', 'winChanceNow']);

let queued = false;
const sync = () => {
  queued = false;
  document.getAnimations().forEach((a) => {
    if (SYNCED.has(a.animationName) && a.startTime !== 0) a.startTime = 0;
  });
};
const queue = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(sync);
};

if (typeof document !== 'undefined' && typeof document.getAnimations === 'function') {
  new MutationObserver(queue).observe(document.documentElement, { childList: true, subtree: true });
  queue();
}
