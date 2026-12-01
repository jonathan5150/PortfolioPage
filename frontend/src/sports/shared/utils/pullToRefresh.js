// Pull down to refresh, on the sports pages. They scroll inside their own box
// (.nfl-scroll-panel, under the pinned header) and that box keeps its scrolling
// to itself (overscroll-behavior: contain), so the browser's own pull-to-refresh
// never fires there, and a home-screen web app has none at all. This is the
// site's own: with the list scrolled to the top, pulling it down brings a gold
// refresh arrow down after the finger; let go past the line and the page
// reloads (picking up new scores and a new version of the site), let go before
// it and the arrow goes back up.
//
// Touch only. One listener set for the whole document (startPullToRefresh is
// called by every sport page and runs once); nothing changes how the list
// scrolls, so it can't get in the way of scrolling or of opening a game.

const TRIGGER = 72; // px of (damped) pull that refreshes
const MAX = 110; // the arrow never comes further down than this
const START = 8; // px down before it counts as a pull and not a tap

let indicator = null;
const ensureIndicator = () => {
  if (indicator) return indicator;
  indicator = document.createElement('div');
  indicator.className = 'pull-refresh';
  indicator.setAttribute('aria-hidden', 'true');
  indicator.innerHTML =
    '<svg viewBox="0 0 24 24" class="pull-refresh-icon"><path d="M12 4a8 8 0 1 0 7.75 10" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><path d="M20.5 3.5v5.5H15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  document.body.appendChild(indicator);
  return indicator;
};

// finger travel -> how far the arrow comes down (it slows as it goes)
const damp = (dy) => Math.min(MAX, dy * 0.55);

const show = (panel, pulled, ready) => {
  const el = ensureIndicator();
  const top = panel.getBoundingClientRect().top;
  el.style.top = `${top}px`;
  el.style.transform = `translate(-50%, ${pulled - 44}px) rotate(${pulled * 3.2}deg)`;
  el.style.opacity = String(Math.min(1, pulled / 40));
  el.classList.toggle('ready', ready);
  el.classList.add('pulling');
};

const hide = () => {
  if (!indicator) return;
  indicator.classList.remove('pulling', 'ready');
  indicator.style.transform = 'translate(-50%, -44px)';
  indicator.style.opacity = '0';
};

let started = false;
export const startPullToRefresh = () => {
  if (started || typeof document === 'undefined' || !('ontouchstart' in window)) return;
  started = true;

  let panel = null;
  let startX = 0;
  let startY = null; // set once the list is at its top
  let pulling = false;
  let pulled = 0;

  const reset = () => {
    panel = null;
    startY = null;
    pulling = false;
    pulled = 0;
  };

  document.addEventListener(
    'touchstart',
    (e) => {
      reset();
      if (e.touches.length !== 1) return;
      const target = e.target instanceof Element ? e.target : null;
      // not from inside a menu, a picker or a text box that scrolls on its own
      if (!target || target.closest('.nfl-dropdown-menu, input, select, textarea')) return;
      panel = target.closest('.nfl-scroll-panel');
      if (!panel) return;
      startX = e.touches[0].clientX;
      if (panel.scrollTop <= 0) startY = e.touches[0].clientY;
    },
    { passive: true },
  );

  document.addEventListener(
    'touchmove',
    (e) => {
      if (!panel || e.touches.length !== 1) return;
      const { clientX, clientY } = e.touches[0];
      if (panel.scrollTop > 0) {
        // scrolled down part way through: a pull can start when it's back at the top
        if (pulling) hide();
        startY = null;
        pulling = false;
        return;
      }
      if (startY === null) startY = clientY;
      const dy = clientY - startY;
      if (!pulling) {
        if (dy < START || Math.abs(clientX - startX) > dy) return;
        pulling = true;
      }
      pulled = damp(Math.max(0, dy - START));
      show(panel, pulled, pulled >= TRIGGER);
    },
    { passive: true },
  );

  const end = () => {
    if (pulling && pulled >= TRIGGER) {
      const el = ensureIndicator();
      el.classList.add('refreshing');
      el.style.transform = `translate(-50%, ${TRIGGER - 44}px)`;
      window.location.reload();
      return;
    }
    if (pulling) hide();
    reset();
  };
  document.addEventListener('touchend', end, { passive: true });
  document.addEventListener('touchcancel', () => {
    hide();
    reset();
  });
};
