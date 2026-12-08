import React from 'react';
import { getTeamRingColors } from '../../shared/utils/teamColors';

// WIN CHANCE TRACE: behind a game's two team rows of the period-by-period
// score box (the NFL's Linescore.js, the NBA's and MLB's in TeamGameCard.js),
// how each team's chance to win has moved through the game, play by play
// (ESPN's chances, from the game summary: parseWinChances; ESPN has none for
// the NHL).
//   - left to right is the game: the start at the left edge, halftime in the
//     middle, the end of regulation at the right edge; the latest chance is
//     carried on to the right edge while a game is on
//   - both rows are filled edge to edge, each side of the line in the colour
//     of the team whose row it's on (the away team's above, the home team's
//     below), each filling as much of the box as its chance to win: a team
//     pulling ahead pushes the line into the other team's row
// It sits behind the rows' text (white, haloed), see-through, with rounded
// corners, and never takes a tap.

// the line across the rows' whole width (team names and totals too) rather
// than just the regulation periods' columns
export const TRACE_FULL_WIDTH = true;

const W = 1000;
const H = 100;

const WinChanceTrace = ({ game, chances }) => {
  if (!chances?.length) return null;
  const awayColor = getTeamRingColors(game.away?.team)[0];
  const homeColor = getTeamRingColors(game.home?.team)[0];
  // the line sits at the away team's chance, down from the top
  const pts = chances.map((c) => [c.t * W, (1 - c.home) * H]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lastX, lastYRaw] = pts[pts.length - 1];
  const lastY = lastYRaw.toFixed(1);
  // the line from the left edge to the right one (flat after now)
  const edge = `0,${pts[0][1].toFixed(1)} ${line} ${W},${lastY}`;
  return (
    <div className="win-chance-trace" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <polygon points={`0,0 ${edge} ${W},0`} fill={awayColor} className="win-chance-fill" />
        <polygon points={`0,${H} ${edge} ${W},${H}`} fill={homeColor} className="win-chance-fill" />
        <polyline points={line} className="win-chance-line" />
        {/* now: a dot at the end of the line */}
        <line x1={lastX} x2={lastX} y1={lastY} y2={lastY} className="win-chance-now" />
      </svg>
    </div>
  );
};

export default WinChanceTrace;
