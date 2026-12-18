import React, { useLayoutEffect, useRef } from 'react';

// One line of text that shrinks its font until it fits its container, so a
// label like "FRI, NOV 13" is never cut off. It refits when the container
// resizes, when a font finishes loading, and when SETTINGS > FONT changes the
// site's font (siteLook.js: <html data-font> and --site-font).
const FitText = ({ children, min = 8, className = '' }) => {
  const ref = useRef(null);

  useLayoutEffect(() => {
    const el = ref.current;
    const box = el?.parentElement;
    if (!el || !box) return undefined;

    const fit = () => {
      el.style.fontSize = '';
      const cs = getComputedStyle(box);
      const room = box.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      if (room <= 0) return;
      let size = parseFloat(getComputedStyle(el).fontSize);
      // step down until it fits (a few steps at most for these short labels)
      while (el.scrollWidth > room && size > min) {
        size = Math.max(min, size - 0.5);
        el.style.fontSize = `${size}px`;
      }
    };

    fit();
    if (document.fonts?.ready) document.fonts.ready.then(fit).catch(() => {});
    document.fonts?.addEventListener?.('loadingdone', fit);
    const fontObserver = new MutationObserver(fit);
    fontObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-font', 'style'] });
    // A resize refits a frame later: refitting inside the observer changes the
    // box it watches while the browser is still delivering resizes, which
    // Chrome reports as "ResizeObserver loop completed with undelivered
    // notifications" (Dec 17: the dev server showed it full screen when
    // DevTools' device mode resized the page).
    let frame = null;
    const fitSoon = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = null;
        fit();
      });
    };
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fitSoon);
    observer?.observe(box);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      observer?.disconnect();
      fontObserver.disconnect();
      document.fonts?.removeEventListener?.('loadingdone', fit);
    };
  }, [children, min]);

  return (
    <span ref={ref} className={`fit-text ${className}`.trim()}>
      {children}
    </span>
  );
};

export default FitText;
