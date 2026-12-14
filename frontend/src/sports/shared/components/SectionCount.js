import React from 'react';

// A game section's count (FINISHED, LIVE, UPCOMING...): how many games it shows,
// with "2 HIDDEN" before it when the FILTER hides some of its games. With
// SETTINGS > FAKE LIVE GAME on, LIVE also says SIMULATED at its far left
// (`simulated`: the section holds the made-up game).
const SectionCount = ({ shown, hidden = 0, simulated = false }) => (
  <>
    {simulated && <span className="game-section-sim">SIMULATED</span>}
    <span className="game-section-counts">
      {hidden > 0 && <span className="game-section-hidden">{hidden} HIDDEN</span>}
      <span className="game-section-count">{shown}</span>
    </span>
  </>
);

export default SectionCount;
