import React from 'react';

// Marks the default (utils/defaultTab.js): a really tiny star just left of
// the word, level with it, in the site's accent colour (SETTINGS > COLORS);
// the two are centred together.
const DefaultStar = ({ label, on }) => (
  <>
    {on && (
      <span className="default-star" aria-label="default">
        ★
      </span>
    )}
    {/* the word in its own box (TIE DYE runs its colours across the word) */}
    <span className="btn-word">{label}</span>
  </>
);

export default DefaultStar;
