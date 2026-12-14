import React, { useEffect, useRef, useState } from 'react';
import { getTeamBackgroundStyle, getTeamBorderColor, getTeamColor } from '../../shared/utils/teamColors';

// WIN CHANCE TRACE: behind a game's two team rows of the period-by-period
// score box (the NFL's Linescore.js, the NBA's and MLB's in TeamGameCard.js),
// how each team's chance to win has moved through the game, play by play
// (ESPN's chances, from the game summary: parseWinChances; ESPN has none for
// the NHL).
//   - left to right is the game: the start at the left edge, halftime in the
//     middle, the end of regulation at the right edge; while a game is on,
//     the colour stops at its latest chance (the dot) and the rest of the box
//     stays uncoloured, filling in left to right as the game goes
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
// (m-draw) the first time a game's rows show on the page, and again every
// time they open after being hidden (Dec 13: each opening of a game whose
// rows weren't already showing); not when a game whose rows already show (a
// live game, or a finished one with SHOW SCOREBOARDS on) is opened, and not
// when the list comes back after a game closes (the other games are drawn
// again). The class comes off once it has played.
// On an opening it waits, hidden (m-pending), until the scoreboard itself
// starts to show: the list has slid away and the game's details begin to
// unfold (.focus-details on the scroll panel, then UNFOLD_START_MS).
const drawnGames = new Set();
const DRAW_MS = 3800;
const UNFOLD_START_MS = 100;
const OPEN_WAIT_MAX_MS = 2500; // never waits longer than this
// switching sports starts over: every scoreboard reveals again on the next
// sport's page, and on coming back (each sports page calls this as it goes)
export const resetWinChanceReveals = () => drawnGames.clear();

const WinChanceTrace = ({ game, chances, shown = true }) => {
  const id = game?.id;
  const [draw, setDraw] = useState(() => (shown && !drawnGames.has(id) ? 'drawing' : 'waiting'));
  // the rows opening after being hidden: draw it again, once the game is open
  const [wasShown, setWasShown] = useState(shown);
  if (shown !== wasShown) {
    setWasShown(shown);
    if (shown) setDraw('pending');
  }
  const box = useRef(null);
  useEffect(() => {
    if (draw !== 'pending') return undefined;
    let unfoldTimer = null;
    const go = () => setDraw('drawing');
    const giveUp = setTimeout(go, OPEN_WAIT_MAX_MS);
    const panel = box.current?.closest('.nfl-scroll-panel');
    const unfolding = () => {
      if (unfoldTimer === null && panel?.classList.contains('focus-details')) unfoldTimer = setTimeout(go, UNFOLD_START_MS);
    };
    const watch = panel ? new MutationObserver(unfolding) : null;
    if (panel) {
      watch.observe(panel, { attributes: true, attributeFilter: ['class'] });
      unfolding();
    }
    return () => {
      clearTimeout(giveUp);
      if (unfoldTimer !== null) clearTimeout(unfoldTimer);
      if (watch) watch.disconnect();
    };
  }, [draw]);
  useEffect(() => {
    if (draw !== 'drawing') return undefined;
    drawnGames.add(id);
    const t = setTimeout(() => setDraw('done'), DRAW_MS);
    return () => clearTimeout(t);
  }, [draw, id]);
  if (!chances?.length) return null;
  // the line sits at the away team's chance, down from the top
  const pts = chances.map((c) => [c.t * W, (1 - c.home) * H]);
  // a finished game's last chance is carried on to the right edge (its last
  // play can come a little before the end of the box), so the fill runs the
  // whole width; a live game's stops at now
  const [lastPlayX, lastY] = pts[pts.length - 1];
  if (game.status?.state === 'post' && lastPlayX < W) pts.push([W, lastY]);
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const [lastX] = pts[pts.length - 1];
  // the line from the left edge to now (the right edge once the game's over),
  // in percent: each side is coloured only that far
  const pct = (n, of) => `${((n / of) * 100).toFixed(2)}%`;
  const border = [[0, pts[0][1]], ...pts].map(([x, y]) => `${pct(x, W)} ${pct(y, H)}`).join(', ');
  const nowX = pct(lastX, W);
  const awayClip = `polygon(0% 0%, ${border}, ${nowX} 0%)`;
  const homeClip = `polygon(0% 100%, ${border}, ${nowX} 100%)`;
  return (
    <div
      ref={box}
      className={`win-chance-trace ${draw === 'drawing' ? 'm-draw' : ''} ${draw === 'pending' ? 'm-pending' : ''}`}
      aria-hidden="true"
      // how far in from the right the game is now: the first-view reveal
      // (Motion.scss) eases to a stop exactly there
      style={{ '--now-right': `${(100 - (lastX / W) * 100).toFixed(2)}%` }}
    >
      <div className="win-chance-wash" style={side(game.away?.team, awayClip)} />
      <div className="win-chance-wash" style={side(game.home?.team, homeClip)} />
      <div className="win-chance-edge" style={edge(game.away?.team, awayClip)} />
      <div className="win-chance-edge" style={edge(game.home?.team, homeClip)} />
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        // live: the probability line stops where the grey now line starts
        style={
          game.status?.state === 'in'
            ? { clipPath: `inset(0 calc(${(100 - (lastX / W) * 100).toFixed(2)}% + 2px) 0 0)` }
            : undefined
        }
      >
        {/* the first time it shows, the whole trace is revealed left to right (Motion.scss) */}
        <polyline points={line} className="win-chance-line" pathLength="1" />
      </svg>
      {/* a live game: a thin grey line where the game is now (the colour
          stops there), just inside the fill so it breathes in place */}
      {game.status?.state === 'in' && (
        <div className="win-chance-nowline" style={{ left: `calc(${pct(lastX, W)} - 2px)` }} />
      )}
    </div>
  );
};

export default WinChanceTrace;
