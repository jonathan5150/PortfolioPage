import React, { useLayoutEffect, useRef, useState } from 'react';
import { starredTab, useDefaultTab, useHoldToSet } from '../utils/defaultTab';
import DefaultStar from './DefaultStar';

// The tabs under an opened game (BOX SCORE, GAME LINES, TEAM STATS, PLAYER
// STATS). motion "TAB GLIDE": a gold underline glides from tab to tab
// (.bet-tabs-glider, measured from the picked tab); with it off, the picked
// tab keeps its own underline as before.
// state: the game's ('pre' / 'in' / 'post'): the tab games open on has a tiny
// star (DefaultStar); holding a tab makes it that default for every game.
const GameTabsBar = ({ tabs, tab, onChange, state = null }) => {
  const barRef = useRef(null);
  const [saved, setDefault] = useDefaultTab();
  const starred = starredTab(state, saved);
  const { holdProps } = useHoldToSet((key) => {
    setDefault(key);
    onChange(key);
  });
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
          {...holdProps(t.key)}
          title={starred === t.key ? 'Games open on this tab (hold another to change)' : 'Hold to open games on this tab'}
        >
          <DefaultStar label={t.label} on={starred === t.key} />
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
