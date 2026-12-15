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
    {label}
  </>
);

export default DefaultStar;
