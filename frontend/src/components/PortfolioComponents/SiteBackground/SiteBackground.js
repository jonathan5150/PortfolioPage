import React, { useEffect, useRef } from 'react';
import '../../../sports/shared/utils/graphicsQuality';
import './SiteBackground.css';
import './SiteLooks.css';

// The site's background on every page: "tight braid", two sets of thin
// contour lines rolling sideways past each other in opposite directions over
// near-black. The drawings are repeating tiles in public/bg/ (each line carries
// across the tile's edges, so every line is unbroken); each layer is a tile
// wider than the screen and moves exactly one tile per loop, so it never jumps.
// Only transform animates, so the phone's GPU moves the layers without
// repainting the page. The pages themselves are see-through (--pv-page in
// SiteStyle.css) so this shows behind them.
//
// Each set of lines is there twice: soft gold, and a team-coloured copy on top
// that's invisible until a game is open (useGameFocus marks the background
// .team-on and sets --bg-team-a / -b on it). Switching between them only fades
// opacity, which the GPU does without redrawing the lines.
//
// The lines are drawn once into canvases (the tile filled with the line
// colour, repeated), not drawn by the page as CSS-masked boxes. As masked
// boxes, the page drew each of the four layers into its own tiles at the
// phone's full sharpness (about 2,500 x 2,500 pixels each on a Pixel), which
// used up the GPU memory the page's tiles share: opening and closing a game,
// and a box score unfolding, then had to wait for memory and were drawn with
// pieces missing, which showed as the game's panels flashing or vanishing for
// a moment. A canvas is one picture with memory of its own, drawn at most
// twice as sharp as the page (the lines are hairlines, so they look the same),
// and the team-coloured pair is only drawn while a game is open.

// a choice from the old background picker, no longer used
try {
  window.localStorage.removeItem('siteBackground');
} catch {
  // storage blocked
}

const TILE_W = 400;
const TILE_H = 200;
const FILES = { a: '/bg/braid-tight-a.svg', b: '/bg/braid-tight-b.svg' };
const GOLD = '#f5d16b';
// the lines' colour: the STYLE's accent (SiteStyle.css: --accent-rgb), gold by default
// (with TIE DYE showing an open game's colours, the usual one: data-td-theme)
const accentColor = () => {
  const root = document.documentElement;
  const rgb = root.getAttribute('data-td-theme') || getComputedStyle(root).getPropertyValue('--accent-rgb').trim();
  return rgb ? `rgb(${rgb})` : GOLD;
};
const TEAM_FADE_MS = 900; // the team set fades out in 0.8s (SiteBackground.css)

// how sharp the canvases are drawn: the screen's own sharpness, at most 2x
// (and in halves, so a 400px tile is always a whole number of pixels)
const drawScale = () => Math.min(2, Math.max(1, Math.round((window.devicePixelRatio || 1) * 2) / 2));

const loadImage = (src) =>
  new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

// one tile of the lines in `color`, at `scale`
const colouredTile = (img, color, scale) => {
  const tile = document.createElement('canvas');
  tile.width = Math.round(TILE_W * scale);
  tile.height = Math.round(TILE_H * scale);
  const ctx = tile.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, tile.width, tile.height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, tile.width, tile.height);
  return tile;
};

// fills a layer's canvas with the tile, repeated, at its current size
const paint = (canvas, img, color) => {
  if (!canvas || !img) return;
  const scale = drawScale();
  const width = Math.round(canvas.offsetWidth * scale);
  const height = Math.round(canvas.offsetHeight * scale);
  if (!width || !height) return;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  const tile = ctx && colouredTile(img, color, scale);
  if (!tile) return;
  ctx.fillStyle = ctx.createPattern(tile, 'repeat');
  ctx.fillRect(0, 0, width, height);
  canvas.dataset.painted = `${color}@${width}x${height}`;
};

// lets a canvas's picture go (a hidden team layer), freeing its memory
const clear = (canvas) => {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
  delete canvas.dataset.painted;
};

const SiteBackground = () => {
  const root = useRef(null);
  const layers = useRef({});
  const set = (key) => (el) => {
    layers.current[key] = el;
  };

  useEffect(() => {
    const bg = root.current;
    if (!bg) return undefined;
    let images = null;
    let freeTimer = 0;
    let frame = 0;
    let cancelled = false;
    const L = layers.current;
    const teamColours = () => ({
      a: bg.style.getPropertyValue('--bg-team-a').trim() || accentColor(),
      b: bg.style.getPropertyValue('--bg-team-b').trim() || accentColor(),
    });
    const paintTeam = () => {
      const { a, b } = teamColours();
      paint(L.teamA, images.a, a);
      paint(L.teamB, images.b, b);
    };
    const update = () => {
      if (!images) return;
      const on = bg.classList.contains('team-on');
      const { a, b } = teamColours();
      // the team pair: drawn in the open game's colours as soon as it's
      // marked (before it starts fading in), let go once it has faded out
      if (on) {
        clearTimeout(freeTimer);
        freeTimer = 0;
        const want = (canvas, color) => !(canvas?.dataset.painted || '').startsWith(`${color}@`);
        if (want(L.teamA, a) || want(L.teamB, b)) paintTeam();
      } else if (L.teamA?.dataset.painted && !freeTimer) {
        freeTimer = setTimeout(() => {
          freeTimer = 0;
          if (!bg.classList.contains('team-on')) {
            clear(L.teamA);
            clear(L.teamB);
          }
        }, TEAM_FADE_MS);
      }
    };
    const paintAll = () => {
      if (!images) return;
      paint(L.goldA, images.a, accentColor());
      paint(L.goldB, images.b, accentColor());
      if (bg.classList.contains('team-on')) paintTeam();
    };

    Promise.all([loadImage(FILES.a), loadImage(FILES.b)])
      .then(([a, b]) => {
        if (cancelled) return;
        images = { a, b };
        paintAll();
        update();
      })
      .catch(() => {
        // no lines: the plain dark background still shows
      });

    // the team colours and .team-on are set on the background by useGameFocus
    const observer = new MutationObserver(update);
    observer.observe(bg, { attributes: true, attributeFilter: ['class', 'style'] });
    // new COLORS (SETTINGS): the lines are drawn again in its accent
    const styleObserver = new MutationObserver(() => paintAll());
    styleObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-color'] });

    // a new size (a turned phone, a resized window): drawn again to fit. The
    // layers are as tall as the screen with the address bar hidden (100lvh),
    // so it showing and hiding as the page scrolls changes nothing here.
    const sizeKey = () => `${L.goldA?.offsetWidth}x${L.goldA?.offsetHeight}@${drawScale()}`;
    let lastSize = '';
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const size = sizeKey();
        if (size === lastSize) return;
        lastSize = size;
        paintAll();
      });
    };
    lastSize = sizeKey();
    window.addEventListener('resize', onResize);

    return () => {
      cancelled = true;
      observer.disconnect();
      styleObserver.disconnect();
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frame);
      clearTimeout(freeTimer);
    };
  }, []);

  return (
    <div className="site-background" aria-hidden="true" ref={root}>
      <canvas className="site-background-layer rolls-right gold" ref={set('goldA')} />
      <canvas className="site-background-layer rolls-right team" ref={set('teamA')} />
      <canvas className="site-background-layer rolls-left gold" ref={set('goldB')} />
      <canvas className="site-background-layer rolls-left team" ref={set('teamB')} />
      {/* SETTINGS > STYLE: every style but Classic draws its background here (SiteLooks.css) */}
      <div className="site-look-layer site-look-a" />
      <div className="site-look-layer site-look-b" />
    </div>
  );
};

export default SiteBackground;
