import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getTeamBorderColor, getTeamColor, getTeamRingColors, washOut } from '../../shared/utils/teamColors';
import './LiveField.scss';

// An end zone's two gradients, as a team cell's (getTeamBackgroundStyle with
// bothSides): a grey base fading to a faint team colour at both ends, and the
// washed team colour brightest in the middle, at the cells' 150-degree slant.
const zoneShades = (team) => {
  const color = getTeamColor(team);
  if (!color) return null;
  const washed = washOut(color, 0.1);
  return { washed, faint: washed.replace(/[\d.]+\)$/, '0.2)') };
};

// The field box's border as one gradient (border-image: its left edge takes
// the gradient's first colour, its right edge the last, top and bottom all of
// it): each team's cell border colour along its end zone, grey between.
// zoneFrac: an end zone's share of the field's width.
const FIELD_BORDER = '#555';

// A team cell's border is see-through, drawn over the cell's own team colour;
// over the field's green it came out greener. This is the colour it shows on
// an opened cell, made solid: the border over the cell's colour about where
// the border runs (its washed team colour at ~68%, measured on PIT and JAX).
const CELL_EDGE_SHADE = 0.68;
const solidCellBorder = (team) => {
  const border = getTeamBorderColor(team);
  const color = getTeamColor(team);
  const [r, g, b, a = 1] = (border.match(/[\d.]+/g) || []).map(Number);
  if (!color || a >= 1) return border;
  const under = (washOut(color, 0.1).match(/[\d.]+/g) || []).slice(0, 3).map((v) => Number(v) * CELL_EDGE_SHADE);
  const mix = (top, i) => Math.round(top * a + under[i] * (1 - a));
  return `rgb(${mix(r, 0)}, ${mix(g, 1)}, ${mix(b, 2)})`;
};

const zoneBorder = (game, zoneFrac) => {
  const away = solidCellBorder(game.away?.team);
  const home = solidCellBorder(game.home?.team);
  // the end zone's edge, measured across the box's 2px borders
  const at = `calc(2px + ${(zoneFrac * 100).toFixed(3)}% - ${(zoneFrac * 4).toFixed(3)}px)`;
  const back = `calc(100% - 2px - ${(zoneFrac * 100).toFixed(3)}% + ${(zoneFrac * 4).toFixed(3)}px)`;
  return `linear-gradient(90deg, ${away} 0, ${away} ${at}, ${FIELD_BORDER} ${at}, ${FIELD_BORDER} ${back}, ${home} ${back}, ${home} 100%) 1`;
};

// LIVE FIELD: under a live NFL game's team cells, a small football field
// with each team's end zone, the line of scrimmage, the line to gain and the
// possession arrow (the team with the ball, pointing the way they're going,
// its tail on the ball; it slides to each new spot). Three rows float over
// it, each on a see-through dark chip: on top the down and distance, the
// quarter and clock, and each team's timeouts (at its own end zone); in the
// middle the arrow and markers; at the bottom the latest play. The words come
// from the score bug (ScoreBugs.js: top / clock / play). A tap goes through
// to the score bug, opening or closing the game.
//
// Everything on the field comes from the scoreboard's live situation
// (game.situation): possessionText ("KC 35"), who has the ball, down and
// distance, and the timeouts left.
//
// Field coordinates: x is yards from the away team's goal line (left, 0) to
// the home team's (right, 100); the end zones run to -ZONE and 100 + ZONE.
//
// The field is 64px tall and as wide as the card, so its drawing is always
// 60 units tall (inside its border) and as many wide as the box's shape asks
// (measured): nothing is stretched, the yards just get wider.

const H = 60; // the field fills the whole box, edge to edge
const DEFAULT_W = 460; // until the box is measured: a phone's card
// end zone depth as drawn: 5 yards, half a real one, so the field gets the room
const ZONE = 5;
const geometry = (W) => {
  const PX = W / (100 + 2 * ZONE); // units per yard
  return { W, PX, xOf: (yards) => (yards + ZONE) * PX };
};
const FIELD_TOP = 0;
const FIELD_BOTTOM = H;
const ARROW_Y = H / 2; // the middle row, between the two rows of words
const ARROW_LEN = 36; // px
const ARROW_H = 14;
const ARROW_LOGO = 34; // drawn bigger than the arrow and cropped to its shape
const ZONE_LOGO = 34; // each end zone's logo: on its side, about half the field's height (cropped to the end zone)
const ZONE_TEXT_MAX = 54; // the team name's longest run along the end zone (60 units)
// per-team nudges for that logo, in field px (x: + is right, on the page),
// for logos that sit off-centre in their image
const ZONE_LOGO_NUDGE = {};
const MID_LOGO = 26; // the home team's logo painted at midfield (its stadium)
const TIMEOUTS = 3; // a team's timeouts each half

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

// Where the ball is, in yards from the away goal line: from "KC 35" ("50" is
// midfield), else from yardLine, which ESPN counts from the home team's goal
// line (checked against plays: "DAL 47" in DAL @ PHI is yardLine 53). Between
// plays ESPN often sends no possessionText.
const spotOf = (game, s) => {
  const text = (s?.possessionText || '').trim();
  if (text === '50') return 50;
  const m = /^([A-Z]{2,4})\s+(\d{1,2})$/.exec(text);
  if (m) {
    const yard = Number(m[2]);
    if (m[1] === game.away?.team?.abbreviation) return yard;
    if (m[1] === game.home?.team?.abbreviation) return 100 - yard;
  }
  const yl = Number(s?.yardLine);
  return Number.isFinite(yl) && yl >= 0 && yl <= 100 ? 100 - yl : null;
};

// +1: the team with the ball is going right (toward the home end zone)
const directionOf = (game, s) => {
  if (!s?.possessionTeamId) return 0;
  if (s.possessionTeamId === game.away?.teamId) return 1;
  if (s.possessionTeamId === game.home?.teamId) return -1;
  return 0;
};

// The possession arrow: in the team's colour with its logo, its tail on the
// line of scrimmage and pointing the way they're going. Placed with a CSS
// transform so it slides to each new spot (and flips over on a change of
// possession); LiveField.scss keeps it still when motion is off.
const PossessionArrow = ({ id, x, dir, team, color, W }) => {
  const head = 7;
  const len = ARROW_LEN;
  // drawn pointing right from 0, then flipped for a team going left
  const top = ARROW_Y - ARROW_H / 2;
  const bottom = ARROW_Y + ARROW_H / 2;
  const points = [
    [0, top],
    [len - head, top],
    [len, ARROW_Y],
    [len - head, bottom],
    [0, bottom],
  ]
    .map(([px, py]) => `${px},${py}`)
    .join(' ');
  const size = ARROW_LOGO; // oversized, cropped to the arrow
  // keep the whole arrow on the field near either end zone
  const start = dir > 0 ? clamp(x, 0, W - len) : clamp(x, len, W);
  return (
    <g className="live-field-arrow" style={{ transform: `translate(${start}px, 0px) scale(${dir > 0 ? 1 : -1}, 1)` }}>
      <clipPath id={id}>
        <polygon points={points} />
      </clipPath>
      <polygon points={points} fill={color} />
      {team?.logo && (
        <g clipPath={`url(#${id})`}>
          <image
            href={team.logo}
            x={(len - head) / 2 - size / 2}
            y={ARROW_Y - size / 2}
            width={size}
            height={size}
            // the logo reads the right way round on an arrow pointing left
            transform={dir > 0 ? undefined : `translate(${len - head}, 0) scale(-1, 1)`}
          />
        </g>
      )}
      <polygon points={points} fill="none" stroke="rgba(255,255,255,0.85)" strokeWidth="1" />
    </g>
  );
};

// A team's timeouts left this half: three small bars, the used ones faint.
const Timeouts = ({ left, side }) => {
  if (!Number.isFinite(left)) return null;
  const n = clamp(left, 0, TIMEOUTS);
  return (
    <span className={`live-field-chip live-field-timeouts ${side}`} title={`${n} timeout${n === 1 ? '' : 's'} left`}>
      {Array.from({ length: TIMEOUTS }, (_, i) => (
        <i key={i} className={i < n ? 'left' : 'used'} />
      ))}
    </span>
  );
};

// top: the down and distance (or what's next) for the top left; clock: the
// quarter and clock for the top right; play: the latest play for the bottom
// row (all from the score bug)
const LiveField = ({ game, last = false, top = null, clock = null, play = null }) => {
  const s = game.situation;
  const spot = spotOf(game, s);
  const dir = directionOf(game, s);
  // the drawing's width for the box's shape (see above)
  const boxRef = useRef(null);
  const [W, setW] = useState(DEFAULT_W);
  // every live moment, halftime and before the first snap included: the
  // field now carries the clock and the play
  const visible = game.status?.state === 'in';
  useEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const measure = () => {
      const { width, height } = el.getBoundingClientRect();
      if (width > 0 && height > 0) setW(Math.round((H * width) / height));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [visible]);
  const { PX, xOf } = useMemo(() => geometry(W), [W]);
  const awayColor = getTeamRingColors(game.away?.team)[0];
  const homeColor = getTeamRingColors(game.home?.team)[0];
  const hasDown = s?.down >= 1 && s?.down <= 4;
  const toGo = hasDown && dir && spot !== null ? clamp(spot + dir * (s.distance || 0), 0, 100) : null;
  const holder = dir > 0 ? game.away?.team : dir < 0 ? game.home?.team : null;
  const clip = `live-field-${game.id}`; // clip-path ids, one set per game on the page

  const lines = useMemo(() => {
    const out = [];
    for (let y = 5; y < 100; y += 5) out.push(y);
    return out;
  }, []);

  if (!visible) return null;

  return (
    <div
      className={`live-field ${last ? 'live-field-last' : ''}`}
      // the box's border around each end zone (its back and its top and
      // bottom edges) in that team cell's border colour, grey along the field
      style={{ borderImage: zoneBorder(game, (ZONE * PX) / W) }}
    >
      <svg ref={boxRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {/* grass, in 10-yard stripes */}
        {Array.from({ length: 10 }, (_, i) => (
          <rect
            key={i}
            x={xOf(i * 10)}
            y={FIELD_TOP}
            width={10 * PX}
            height={FIELD_BOTTOM - FIELD_TOP}
            fill={i % 2 ? '#1f5a2c' : '#246533'}
          />
        ))}
        {/* end zones shaded like each team's cell: dark at both ends, the
            team colour brightest in the middle */}
        {[
          ['away', 0],
          ['home', xOf(100)],
        ].map(([side, x]) => {
          const shades = zoneShades(game[side]?.team);
          const id = `${clip}-zone-${side}`;
          const w = ZONE * PX;
          const top = FIELD_TOP;
          const h = FIELD_BOTTOM - FIELD_TOP;
          // the cells' 150deg: down the end zone, leaning right
          const vector = { x1: x, y1: top, x2: x + h * 0.577, y2: top + h, gradientUnits: 'userSpaceOnUse' };
          if (!shades) {
            const fallback = side === 'away' ? awayColor : homeColor;
            return <rect key={side} x={x} y={top} width={w} height={h} fill={fallback} opacity="0.85" />;
          }
          return (
            <g key={side}>
              <defs>
                <linearGradient id={`${id}-base`} {...vector}>
                  <stop offset="0" stopColor={shades.faint} />
                  <stop offset="0.5" stopColor="rgb(70,70,70)" />
                  <stop offset="1" stopColor={shades.faint} />
                </linearGradient>
                <linearGradient id={`${id}-glow`} {...vector}>
                  <stop offset="0.06" stopColor={shades.washed} stopOpacity="0" />
                  <stop offset="0.5" stopColor={shades.washed} />
                  <stop offset="0.94" stopColor={shades.washed} stopOpacity="0" />
                </linearGradient>
              </defs>
              {/* the cell's dark card under its see-through ends, not grass */}
              <rect x={x} y={top} width={w} height={h} fill="#1e1e1e" />
              <rect x={x} y={top} width={w} height={h} fill={`url(#${id}-base)`} />
              <rect x={x} y={top} width={w} height={h} fill={`url(#${id}-glow)`} />
            </g>
          );
        })}
        {/* each end zone: the team's logo, on its side, as strong as an
            opened team cell's, and its name over it in solid white
            capitals, running along the end zone with
            its bottom toward midfield, as painted on a real field */}
        {[
          ['away', (ZONE * PX) / 2, -90],
          ['home', xOf(100) + (ZONE * PX) / 2, 90],
        ].map(([side, cx, turn]) => {
          const left = cx - (ZONE * PX) / 2;
          const logo = game[side]?.team?.logo;
          const name = (game[side]?.team?.name || game[side]?.team?.abbreviation || '').toUpperCase();
          // as big as the narrow end zone allows, smaller for a long name
          const size = Math.min(12, ZONE_TEXT_MAX / Math.max(1, name.length * 0.72));
          return (
            <g key={side}>
              {/* the team's logo, as strong as an opened team
                  cell's, on its side, cropped to the end zone */}
              {logo && (
                <>
                  <clipPath id={`${clip}-${side}`}>
                    <rect x={left} y={FIELD_TOP} width={ZONE * PX} height={FIELD_BOTTOM - FIELD_TOP} />
                  </clipPath>
                  {/* on its side like the name; cropped by the end zone (the clip
                      sits on a group so the rotation doesn't turn it too) */}
                  <g clipPath={`url(#${clip}-${side})`}>
                    <image
                      className="live-field-zone-logo"
                      href={logo}
                      x={-ZONE_LOGO / 2}
                      y={-ZONE_LOGO / 2}
                      width={ZONE_LOGO}
                      height={ZONE_LOGO}
                      transform={`translate(${cx + (ZONE_LOGO_NUDGE[game[side]?.team?.abbreviation]?.x || 0)}, ${
                        H / 2 + (ZONE_LOGO_NUDGE[game[side]?.team?.abbreviation]?.y || 0)
                      }) rotate(${turn})`}
                    />
                  </g>
                </>
              )}
              {name && (
                <text
                  className="live-field-zone"
                  style={{ fontSize: `${size}px` }}
                  transform={`translate(${cx}, ${H / 2}) rotate(${turn})`}
                >
                  {name}
                </text>
              )}
            </g>
          );
        })}
        {/* the home team's logo at midfield, painted on the grass as in its
            own stadium (under the yard lines; it stands in for the 50) */}
        {game.home?.team?.logo && (
          <image
            className="live-field-mid-logo"
            href={game.home.team.logo}
            x={xOf(50) - MID_LOGO / 2}
            y={H / 2 - MID_LOGO / 2}
            width={MID_LOGO}
            height={MID_LOGO}
          />
        )}
        {/* yard lines and numbers */}
        {lines.map((y) => (
          <line
            key={y}
            x1={xOf(y)}
            x2={xOf(y)}
            y1={FIELD_TOP}
            y2={FIELD_BOTTOM}
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={y % 10 ? 0.35 : 0.7}
          />
        ))}
        {[10, 20, 30, 40, ...(game.home?.team?.logo ? [] : [50]), 60, 70, 80, 90].map((y) => (
          // in the middle row, faint, so the arrow and the markers stand out
          <text key={y} className="live-field-number" x={xOf(y)} y={H / 2}>
            {y > 50 ? 100 - y : y}
          </text>
        ))}
        <line x1={xOf(0)} x2={xOf(0)} y1={FIELD_TOP} y2={FIELD_BOTTOM} stroke="#fff" strokeWidth="0.5" />
        <line x1={xOf(100)} x2={xOf(100)} y1={FIELD_TOP} y2={FIELD_BOTTOM} stroke="#fff" strokeWidth="0.5" />
        {/* line of scrimmage (blue) and the line to gain (yellow) */}
        {spot !== null && hasDown && (
          <line x1={xOf(spot)} x2={xOf(spot)} y1={FIELD_TOP} y2={FIELD_BOTTOM} stroke="#3d8bff" strokeWidth="1.4" />
        )}
        {toGo !== null && s.distance > 0 && (
          <line x1={xOf(toGo)} x2={xOf(toGo)} y1={FIELD_TOP} y2={FIELD_BOTTOM} stroke="#f5d16b" strokeWidth="1.4" />
        )}
        {/* who has the ball, and which way they're going */}
        {spot !== null && holder && (
          <PossessionArrow
            id={`${clip}-arrow`}
            x={xOf(spot)}
            dir={dir}
            team={holder}
            color={dir > 0 ? awayColor : homeColor}
            W={W}
          />
        )}
      </svg>
      {/* the words, floating over the field of play (not the end zones) on
          see-through chips: away timeouts, down and distance ... clock, home
          timeouts; then the latest play at the bottom */}
      <div className="live-field-rows">
        <div className="live-field-row live-field-top">
          <Timeouts left={s?.awayTimeouts} side="away" />
          {top && <span className="live-field-chip live-field-down ellipsis">{top}</span>}
          <span className="live-field-gap" />
          {clock && <span className="live-field-chip live-field-clock">{clock}</span>}
          <Timeouts left={s?.homeTimeouts} side="home" />
        </div>
        <div className="live-field-row live-field-bottom">
          {play && <div className="live-field-chip live-field-play">{play}</div>}
        </div>
      </div>
    </div>
  );
};

export default LiveField;
