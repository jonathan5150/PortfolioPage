import React, { useEffect, useRef, useState } from 'react';

// The day heading's right-hand word (TODAY / LIVE / FINAL...). A change made
// by opening or closing a game waits until the heading is hidden (the day box
// fades it out while it closes up round the game), so the new word is already
// there when it fades back in. If the heading never hides (a box with only
// that game), the word swaps with a quick fade once the slide is done (Dec 14).
const WAIT_MS = 700;
const FADE_MS = 160;

export default function DayWhen({ word }) {
  const [shown, setShown] = useState(word);
  const [fading, setFading] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    if (word === shown) return undefined;
    const heading = ref.current?.closest('.game-group-time');
    let frame = 0;
    let timer = 0;
    const start = performance.now();
    const look = () => {
      const hidden = !heading || Number(getComputedStyle(heading).opacity) < 0.05;
      if (hidden) {
        setShown(word);
        return;
      }
      if (performance.now() - start > WAIT_MS) {
        setFading(true);
        timer = setTimeout(() => {
          setShown(word);
          setFading(false);
        }, FADE_MS);
        return;
      }
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
    };
  }, [word, shown]);

  // kept (empty) when there's no word, so a word coming in can find its
  // heading to wait on
  return (
    <span
      ref={ref}
      className="game-group-when"
      style={{ opacity: fading ? 0 : 1, transition: `opacity ${FADE_MS}ms ease` }}
    >
      {shown}
    </span>
  );
}
