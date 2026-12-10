import React, { useLayoutEffect, useRef, useState } from 'react';

// The tabs under an opened game (BOX SCORE, GAME LINES, TEAM STATS, PLAYER
// STATS). motion "TAB GLIDE": a gold underline glides from tab to tab
// (.bet-tabs-glider, measured from the picked tab); with it off, the picked
// tab keeps its own underline as before.
const GameTabsBar = ({ tabs, tab, onChange }) => {
  const barRef = useRef(null);
  const [glider, setGlider] = useState(null);
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (!bar) return undefined;
    const measure = () => {
      const active = bar.querySelector('button.active');
      if (!active) return;
      setGlider((prev) => ({ left: active.offsetLeft, width: active.offsetWidth, moved: Boolean(prev) }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(bar);
    return () => observer.disconnect();
  }, [tab, tabs]);
  return (
    <div className="bet-tabs" role="tablist" ref={barRef}>
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          role="tab"
          aria-selected={tab === t.key}
          className={tab === t.key ? 'active' : ''}
          onClick={() => onChange(t.key)}
        >
          {t.label}
        </button>
      ))}
      <span
        className={`bet-tabs-glider ${glider?.moved ? 'moving' : ''}`}
        aria-hidden="true"
        style={glider ? { width: `${glider.width}px`, transform: `translateX(${glider.left}px)` } : undefined}
      />
    </div>
  );
};

export default GameTabsBar;
