import React, { useEffect, useState } from 'react';
import { getTeamBackgroundStyle, getTeamBorderColor, getTeamColor } from '../../shared/utils/teamColors';

// WIN CHANCE TRACE: behind a game's two team rows of the period-by-period
// score box (the NFL's Linescore.js, the NBA's and MLB's in TeamGameCard.js),
// how each team's chance to win has moved through the game, play by play
// (ESPN's chances, from the game summary: parseWinChances; ESPN has none for
// the NHL).
//   - left to right is the game: the start at the left edge, halftime in the
//     middle, the end of regulation at the right edge; the latest chance is
//     carried on to the right edge while a game is on
//   - both rows are filled edge to edge, each side of the line in the wash of
//     the team whose row it's on, the same gradient as its team cell (the away
//     team's above, the home team's below), each filling as much of the box
//     as its chance to win: a team pulling ahead pushes the line into the
//     other team's row
// It sits behind the rows' text (white, haloed), see-through, with rounded
// corners, and never takes a tap.

// the line across the rows' whole width (team names and totals too) rather
// than just the regulation periods' columns
export const TRACE_FULL_WIDTH = true;

const W = 1000;
const H = 100;

// a team's side of the box: the same wash as its team cell (getTeamBackgroundStyle,
// as TeamCell draws it: dark at both ends, brightest in the middle), one
// gradient over the whole box, so there's no seam between the two rows;
// its edge carries the cell's border colour. Both are cut to the team's side
// of the line with a clip-path polygon, so the border shows only along the
// edges that side touches.
const side = (team, clip) => ({
  background: getTeamBackgroundStyle(getTeamColor(team) || 'rgba(120, 120, 120, 1)', { bothSides: true }).background,
  clipPath: clip,
});
// its edge: a separate layer outside the wash's filter, so it's exactly the
// team cell's border colour (the filter brightened it before)
const edge = (team, clip) => ({
  boxShadow: `inset 0 0 0 2px ${getTeamBorderColor(team)}`,
  clipPath: clip,
});

// shown: its score rows are on screen. motion "WIN CHANCE DRAWS" plays
// (m-draw) only the first time a game's rows are: not when a game kept open
// by SHOW SCOREBOARDS is opened, not when the list comes back after a game
// closes (the other games are drawn again), and not on a second opening of
// a game whose fill loaded with the page, hidden in its folded drawer.
// The class comes off once it has played: a game hidden while another is
// open and shown again after would otherwise restart it.
const drawnGames = new Set();
const DRAW_MS = 1800;

const WinChanceTrace = ({ game, chances, shown = true }) => {
  const id = game?.id;
  const [fresh] = useState(() => !drawnGames.has(id));
  const [draw, setDraw] = useState('waiting');
  if (fresh && shown && draw === 'waiting') setDraw('drawing');
  useEffect(() => {
    if (draw !== 'drawing') return undefined;
    drawnGames.add(id);
    const t = setTimeout(() => setDraw('done'), DRAW_MS);
    return () => clearTimeout(t);
  }, [draw, id]);
  if (!chances?.length) return null;
  // the line sits at the away team's chance, down from the top
  const pts = chances.map((c) => [c.t * W, (1 - c.home) * H]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lastX, lastYRaw] = pts[pts.length - 1];
  const lastY = lastYRaw.toFixed(1);
  // the line from the left edge to the right one (flat after now), in percent
  const pct = (n, of) => `${((n / of) * 100).toFixed(2)}%`;
  const border = [[0, pts[0][1]], ...pts, [W, lastYRaw]].map(([x, y]) => `${pct(x, W)} ${pct(y, H)}`).join(', ');
  const awayClip = `polygon(0% 0%, ${border}, 100% 0%)`;
  const homeClip = `polygon(0% 100%, ${border}, 100% 100%)`;
  return (
    <div className={`win-chance-trace ${draw === 'drawing' ? 'm-draw' : ''}`} aria-hidden="true">
      <div className="win-chance-wash" style={side(game.away?.team, awayClip)} />
      <div className="win-chance-wash" style={side(game.home?.team, homeClip)} />
      <div className="win-chance-edge" style={edge(game.away?.team, awayClip)} />
      <div className="win-chance-edge" style={edge(game.home?.team, homeClip)} />
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        {/* pathLength 1: motion "WIN CHANCE DRAWS" draws it with one dash */}
        <polyline points={line} className="win-chance-line" pathLength="1" />
        {/* now: a dot at the end of the line */}
        <line x1={lastX} x2={lastX} y1={lastY} y2={lastY} className="win-chance-now" />
      </svg>
    </div>
  );
};

export default WinChanceTrace;
