import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getTeamRingColors } from '../../shared/utils/teamColors';
import './LiveField.scss';

// LIVE FIELD: under a live NFL game's score bug, a
// small football field with each team's end zone, where the ball is, the line
// of scrimmage and the first-down line, and the latest play (the one on the
// ticker) played out on it: a run along the ground, a pass or a kick through
// the air. A tap goes through to the score bug, opening or closing the game.
//
// Everything comes from the scoreboard's live situation (game.situation):
// possessionText ("KC 35"), who has the ball, down and distance, and the
// latest play's text and type. The play is drawn from where the ball was on
// the previous update to where it is now; on the first look, from the yards in
// the play's text ("... for 12 yards").
//
// Field coordinates: x is yards from the away team's goal line (left, 0) to
// the home team's (right, 100); the end zones run to -ZONE and 100 + ZONE.
//
// The field is as tall as a team cell (sports.scss) and as wide as the card,
// so its drawing is always 60 units tall and as many wide as the box's shape
// asks (measured): nothing is stretched, the yards just get wider.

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
const MID_Y = H * 0.66; // the ball's row (the possession arrow sits above it)
const ARROW_Y = H * 0.3;
const ARROW_LEN = 36; // px
const ARROW_H = 14;
const ARROW_LOGO = 34; // drawn bigger than the arrow and cropped to its shape
const ZONE_LOGO = 80; // each end zone's faded logo: on its side, bigger than the end zone and cropped
const ZONE_TEXT_MAX = 54; // the team name's longest run along the end zone (60 units)
// per-team nudges for that logo, in field px (x: + is right, on the page),
// for logos that sit off-centre in their image
const ZONE_LOGO_NUDGE = {};
const PLAY_MS = 1400;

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

// what kind of play, from ESPN's type and text
const playKind = (s) => {
  const t = `${s?.lastPlayType || ''} ${s?.lastPlay || ''}`.toLowerCase();
  if (/kickoff/.test(t)) return 'kickoff';
  if (/punt/.test(t)) return 'punt';
  if (/field goal|extra point/.test(t)) return 'fieldgoal';
  if (/incomplet/.test(t)) return 'incomplete';
  if (/sack/.test(t)) return 'sack';
  if (/pass|intercept/.test(t)) return 'pass';
  if (/rush|run|scramble|kneel|left end|right end|up the middle|left tackle|right tackle|left guard|right guard/.test(t)) {
    return 'rush';
  }
  if (/penalty|timeout|end of|two-minute/.test(t)) return 'none';
  return 'rush';
};

const yardsInText = (text) => {
  if (/for no gain/i.test(text || '')) return 0;
  const m = /for (-?\d+) yards?/i.exec(text || '');
  return m ? Number(m[1]) : null;
};

// the path a play takes: from x0 to x1, with how high it flies (0 = on the
// ground) and, for an incomplete pass, the spot it was thrown to
const pathFor = (kind, x0, x1, dir) => {
  if (kind === 'none') return null;
  if (kind === 'kickoff' || kind === 'punt') return { x0, x1, lift: 34, kind };
  if (kind === 'fieldgoal') return { x0, x1: dir >= 0 ? 100 + ZONE : -ZONE, lift: 30, kind, back: x1 };
  if (kind === 'incomplete') return { x0, x1: x0 + dir * 12, lift: 18, kind, back: x0 };
  if (kind === 'pass') return { x0, x1, lift: clamp(Math.abs(x1 - x0) * 0.9, 8, 26), kind };
  return { x0, x1, lift: 0, kind };
};

const usePlay = (game, s) => {
  const spot = spotOf(game, s);
  const dir = directionOf(game, s);
  const playKey = `${s?.lastPlay || ''}|${s?.possessionText || ''}|${s?.yardLine ?? ''}`;
  const prev = useRef(null); // { key, spot }
  const [play, setPlay] = useState(null);
  const [run, setRun] = useState(0);

  useEffect(() => {
    if (spot === null) return;
    const before = prev.current;
    prev.current = { key: playKey, spot };
    if (before && before.key === playKey) return;
    const kind = playKind(s);
    let x0 = before ? before.spot : null;
    if (x0 === null) {
      // first look: work back from the yards in the play's text
      const yards = yardsInText(s?.lastPlay);
      if (yards === null || !dir || kind === 'kickoff' || kind === 'punt' || kind === 'fieldgoal') {
        setPlay(null);
        return;
      }
      x0 = spot - dir * yards;
    }
    setPlay(pathFor(kind, clamp(x0, 2 - ZONE, 98 + ZONE), spot, dir));
    setRun((n) => n + 1);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey, spot]);

  return { spot, dir, play, run };
};

// The ball, flying along a play's path once per `run`.
const Ball = ({ spot, play, run, xOf }) => {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !play) return undefined;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const place = (x, lift) => el.setAttribute('transform', `translate(${xOf(x)}, ${MID_Y - lift})`);
    if (reduce) {
      place(spot, 0);
      return undefined;
    }
    let frame = 0;
    const started = performance.now();
    const back = play.back !== undefined;
    const tick = (now) => {
      const t = clamp((now - started) / PLAY_MS, 0, 1);
      if (back && t > 0.72) {
        // an incomplete pass / a kick through the posts: back to the new spot
        const u = (t - 0.72) / 0.28;
        place(play.x1 + (play.back - play.x1) * u, 0);
        el.style.opacity = String(0.35 + 0.65 * u);
      } else {
        const u = back ? t / 0.72 : t;
        const e = 1 - (1 - u) * (1 - u); // ease out
        place(play.x0 + (play.x1 - play.x0) * e, play.lift * 4 * u * (1 - u));
        el.style.opacity = '1';
      }
      if (t < 1) frame = requestAnimationFrame(tick);
      else place(spot, 0);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [play, run, spot, xOf]);
  return (
    <g ref={ref} transform={`translate(${xOf(spot)}, ${MID_Y})`} className="live-field-ball">
      <ellipse rx="4.6" ry="2.9" fill="#8b4a22" stroke="#3a1d0b" strokeWidth="0.7" />
      <line x1="-1.8" y1="0" x2="1.8" y2="0" stroke="#f3eee6" strokeWidth="0.6" />
    </g>
  );
};

// The possession arrow: in the team's colour with its logo, its tail on the
// line of scrimmage and pointing the way they're going.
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
    <g className="live-field-arrow" transform={`translate(${start}, 0) scale(${dir > 0 ? 1 : -1}, 1)`}>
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

const LiveField = ({ game, last = false }) => {
  const s = game.situation;
  const { spot, dir, play, run } = usePlay(game, s);
  // the drawing's width for the box's shape (see above)
  const boxRef = useRef(null);
  const [W, setW] = useState(DEFAULT_W);
  const visible = game.status?.state === 'in' && !game.status?.isHalftime && !!s;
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
    <div className={`live-field ${last ? 'live-field-last' : ''}`} aria-hidden="true">
      <svg ref={boxRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet">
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
        {/* end zones in each team's colour */}
        <rect x={0} y={FIELD_TOP} width={ZONE * PX} height={FIELD_BOTTOM - FIELD_TOP} fill={awayColor} opacity="0.85" />
        <rect x={xOf(100)} y={FIELD_TOP} width={ZONE * PX} height={FIELD_BOTTOM - FIELD_TOP} fill={homeColor} opacity="0.85" />
        {/* each end zone: the team's logo, on its side, very faint, and its
            name over it in faint capitals, running along the end zone with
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
              {/* the team's logo, super-sized and much fainter than a team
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
        {[10, 20, 30, 40, 50, 60, 70, 80, 90].map((y) => (
          <text key={y} className="live-field-number" x={xOf(y)} y={FIELD_BOTTOM - 3}>
            {y > 50 ? 100 - y : y}
          </text>
        ))}
        <line x1={xOf(0)} x2={xOf(0)} y1={FIELD_TOP} y2={FIELD_BOTTOM} stroke="#fff" strokeWidth="1" />
        <line x1={xOf(100)} x2={xOf(100)} y1={FIELD_TOP} y2={FIELD_BOTTOM} stroke="#fff" strokeWidth="1" />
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
        {spot !== null && <Ball spot={spot} play={play} run={run} xOf={xOf} />}
      </svg>
    </div>
  );
};

export default LiveField;
