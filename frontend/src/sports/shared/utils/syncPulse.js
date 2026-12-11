// Live things move together.
//  - Every live red dot pulses together (the LIVE section heading's, each live
//    game's: `nflPulse` in sports.scss, and the circle around LIVE's count,
//    `liveCountPulse`), every live logo
//    breathes together (`m-breathe`, Motion.scss) and the scoreboards' "now"
//    lines breathe with them (`winChanceNow`): each is pinned to the page's
//    own clock (startTime 0) as it appears.
//  - Live games' team cells sweep together (`m-live-shine`) on a beat that
//    starts when their games appear: the page or a new day opening, or LIVE
//    being opened (restartLiveSweep: the next live sweep to appear sets the
//    beat), so the first sweep plays right then and repeats from there.
// A CSS animation starts when its element appears (or comes back from
// display: none, as the other games do when an open game closes), so ones
// that appeared at different times would be out of step.
const ON_PAGE_CLOCK = new Set(['nflPulse', 'liveCountPulse', 'm-breathe', 'winChanceNow']);
const LIVE_SWEEP = 'm-live-shine';

let sweepStart = null; // the live sweep's beat, on the page's clock
export const restartLiveSweep = () => {
  sweepStart = null;
};

let queued = false;
const sync = () => {
  queued = false;
  document.getAnimations().forEach((a) => {
    if (ON_PAGE_CLOCK.has(a.animationName)) {
      if (a.startTime !== 0) a.startTime = 0;
    } else if (a.animationName === LIVE_SWEEP) {
      if (sweepStart === null) sweepStart = document.timeline?.currentTime ?? 0;
      if (a.startTime !== sweepStart) a.startTime = sweepStart;
    }
  });
};
const queue = () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(sync);
};

if (typeof document !== 'undefined' && typeof document.getAnimations === 'function') {
  new MutationObserver(queue).observe(document.documentElement, {
    childList: true,
    subtree: true,
    // classes too: things shown again (display: none -> shown) restart
    attributes: true,
    attributeFilter: ['class'],
  });
  queue();
}
