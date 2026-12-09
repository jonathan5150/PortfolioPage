// Fetches pictures ahead of time (team logos for the FILTER lists, player
// headshots...), a few at a time while the phone is idle, so a menu opens
// with them already drawn. Each address only once per visit.
const seen = new Set();
const queue = [];
let running = false;

const idle = (fn) =>
  typeof window.requestIdleCallback === 'function' ? window.requestIdleCallback(fn, { timeout: 3000 }) : setTimeout(fn, 200);

const pump = () => {
  if (!queue.length) {
    running = false;
    return;
  }
  running = true;
  idle(() => {
    const batch = queue.splice(0, 6);
    Promise.all(
      batch.map(
        (url) =>
          new Promise((resolve) => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = resolve;
            img.onerror = resolve;
            img.src = url;
          }),
      ),
    ).then(pump);
  });
};

const preloadImages = (urls) => {
  if (typeof window === 'undefined') return;
  (urls || []).forEach((url) => {
    if (url && !seen.has(url)) {
      seen.add(url);
      queue.push(url);
    }
  });
  if (!running) pump();
};

export default preloadImages;
