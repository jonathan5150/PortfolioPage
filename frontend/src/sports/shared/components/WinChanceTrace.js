import React, { useId } from 'react';
import { getTeamRingColors } from '../../shared/utils/teamColors';

// WIN CHANCE TRACE: behind a game's period-by-period rows (the NFL's
// Linescore.js, the other sports' in TeamGameCard.js), across the regulation
// periods' columns, how each team's chance to win has moved through the game,
// play by play (ESPN's chances, from the game summary: parseWinChances).
//   - left to right is the game: the start at the left edge, halftime in the
//     middle, the end of regulation at the right edge (so the line reaches the
//     middle at halftime and grows from there)
//   - the middle (where the two rows meet) is 50/50; the away team's chance runs
//     up toward the top (the top edge is 100% for them), the home team's down
//     toward the bottom (100% for them)
//   - the space between the line and the middle is the leading team's colour
// It sits behind the rows' text, see-through, and never takes a tap.
// Trying it out: the line across the rows' whole width (team names and totals
// too) instead of just the regulation periods' columns.
export const TRACE_FULL_WIDTH = true;

const W = 1000;
const H = 100;
const MID = H / 2;

const WinChanceTrace = ({ game, chances }) => {
  const id = `wct-${useId().replace(/:/g, '')}`;
  if (!chances?.length) return null;
  const awayColor = getTeamRingColors(game.away?.team)[0];
  const homeColor = getTeamRingColors(game.home?.team)[0];
  // away's chance up, home's down
  const pts = chances.map((c) => [c.t * W, MID - (1 - c.home - 0.5) * H]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const lastX = pts[pts.length - 1][0];
  const area = `${pts[0][0].toFixed(1)},${MID} ${line} ${lastX.toFixed(1)},${MID}`;
  return (
    <div className="win-chance-trace" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <clipPath id={`${id}-top`}>
            <rect x="0" y="0" width={W} height={MID} />
          </clipPath>
          <clipPath id={`${id}-bottom`}>
            <rect x="0" y={MID} width={W} height={MID} />
          </clipPath>
        </defs>
        {/* the leading team's colour between the line and 50/50 */}
        <polygon points={area} fill={awayColor} className="win-chance-fill" clipPath={`url(#${id}-top)`} />
        <polygon points={area} fill={homeColor} className="win-chance-fill" clipPath={`url(#${id}-bottom)`} />
        <polyline points={line} className="win-chance-line" />
        {/* now: a dot at the end of the line */}
        <line
          x1={lastX}
          x2={lastX}
          y1={pts[pts.length - 1][1]}
          y2={pts[pts.length - 1][1]}
          className="win-chance-now"
        />
      </svg>
    </div>
  );
};

export default WinChanceTrace;
