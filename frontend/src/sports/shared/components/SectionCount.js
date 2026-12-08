import React from 'react';

// A game section's count (FINISHED, LIVE, UPCOMING...): how many games it shows,
// with "2 HIDDEN" before it when the FILTER hides some of its games.
const SectionCount = ({ shown, hidden = 0 }) => (
  <span className="game-section-counts">
    {hidden > 0 && <span className="game-section-hidden">{hidden} HIDDEN</span>}
    <span className="game-section-count">{shown}</span>
  </span>
);

export default SectionCount;
