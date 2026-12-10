import React from 'react';

// BOX SCORE before a game starts: when it does.
const START = { nfl: 'kickoff', nba: 'tip-off', mlb: 'first pitch', nhl: 'puck drop' };

const NoBoxScoreYet = ({ lg, game }) => {
  const when = game.date
    ? new Date(game.date).toLocaleString([], { weekday: 'short', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    : null;
  return (
    <div className="bet-message small no-box-score">
      The box score starts at {START[lg] || 'game time'}
      {when ? ` (${when})` : ''}.
    </div>
  );
};

export default NoBoxScoreYet;
