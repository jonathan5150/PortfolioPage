import React from 'react';

// Under a game's picks: where they came from. The site's server makes them
// (scripts/model-picks, hourly) and locks them once the game starts; a past
// game picked again by today's model says so (late); on the dev server a game
// the server hasn't done yet shows picks made here.
const PicksStamp = ({ found }) => {
  if (!found) return null;
  let text;
  if (found.local) text = `Local preview of betting model ${found.model || ''}: the server hasn't made this game's picks with it yet.`;
  else if (found.late) text = `Model ${found.model || ''} picked this one after the fact.`;
  else if (found.frozen) text = 'Locked when the game started.';
  else {
    const at = found.updatedAt
      ? new Date(found.updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      : null;
    text = `${at ? `Updated ${at}. ` : ''}The picks are remade hourly and lock when the game starts.`;
  }
  return <div className="pick-stamp">{text}</div>;
};

export default PicksStamp;
