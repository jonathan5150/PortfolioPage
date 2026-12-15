import React, { useCallback, useEffect, useRef, useState } from 'react';
import useChangeFlash from '../motion/useChangeFlash';

import { getTeamBackgroundStyle, getTeamColor, getTeamBorderColor } from '../utils/teamColors';

// Press-and-hold helper (used by the parlay slip's Holdable picks).

export const useLongPress = (onLongPress, delay = 600) => {
  const timerRef = useRef(null);

  const triggeredRef = useRef(false);

  const clear = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);

      timerRef.current = null;
    }
  }, []);

  useEffect(() => clear, [clear]);

  const start = useCallback(
    (payload) => {
      clear();

      triggeredRef.current = false;

      timerRef.current = setTimeout(() => {
        triggeredRef.current = true;

        timerRef.current = null;

        onLongPress?.(payload);
      }, delay);
    },

    [clear, delay, onLongPress],
  );

  // Swallow the click that follows a long press so the card doesn't toggle.

  const suppressClick = useCallback((e) => {
    if (triggeredRef.current) {
      e.preventDefault();

      e.stopPropagation();

      triggeredRef.current = false;
    }
  }, []);

  return { start, clear, suppressClick };
};

// Per-team colour tweaks for the background logo.

export const WATERMARK_STYLE = {
  LV: { filter: 'brightness(1.7) contrast(1.1)', '--wm-y': '-3px' },

  LAR: { filter: 'grayscale(1) brightness(2.6) sepia(1) saturate(4.5) hue-rotate(12deg)' },

  // whitish grey (about #eee from its solid green), open or closed; it's more
  // solid than the rest (--wm-closed-opacity / --wm-open-opacity), so the
  // green cell behind it doesn't tint it green again
  NYJ: {
    filter: 'grayscale(1) brightness(3.6)',
    '--wm-closed-opacity': 0.8,
    '--wm-open-opacity': 0.97,
    '--wm-y': '-14px',
  },

  // --wm-y: logos that sit off-centre in their image, nudged up (-) or down (+)
  // while the game is closed; an open game's logo is dead centre
  CAR: { '--wm-y': '10px' },
  PHI: { '--wm-y': '-10px' },
  DAL: { '--wm-y': '-7px' },
  MIA: { '--wm-y': '10px' },
  ATL: { '--wm-y': '15px' },
  JAX: { '--wm-y': '10px' },
  DET: { '--wm-y': '15px' },
  CHI: { '--wm-y': '5px' },
  TEN: { '--wm-y': '-5px' },
  ARI: { '--wm-y': '-10px' },
  HOU: { '--wm-y': '-4px' },
  TB: { '--wm-y': '5px' },
  LAC: { '--wm-y': '6px' },
  NE: { '--wm-y': '3px' },
};

// an NFL logo's colour tweak (the Rams' gold), for other places that show the
// same logo small (the score rows, TeamGameCard)
export const logoColorFilter = (team) =>
  !team?.league || team.league === 'nfl' ? WATERMARK_STYLE[team?.abbreviation]?.filter : undefined;

// Some logos read bigger or smaller than the rest at the same size; this

// scales each one so they look even.

const WATERMARK_SIZE = {
  IND: 0.68,

  NO: 0.77,

  ATL: 0.85,

  MIN: 0.83,

  NYG: 0.85,

  CIN: 0.85,

  LV: 0.77,

  ARI: 0.77,

  CHI: 0.77,

  BAL: 1.18,

  DAL: 0.9,

  TB: 0.9,

  HOU: 0.9,

  CLE: 0.9,

  DET: 0.9,

  MIA: 0.9,

  TEN: 0.75,

  PIT: 0.75,
};

// Size used only while the game is closed (open games use WATERMARK_SIZE).

const WATERMARK_CLOSED_SIZE = {
  DAL: 0.82,

  IND: 0.7,
};

// Other leagues' logos read big next to NFL ones: a scale per league, with

// per-team tweaks on top (size multiplier, or a style such as a brighter filter).

// NBA / MLB closed-game logos are zoomed in less than NFL ones, so more of the logo

// shows and it's easier to tell whose it is

const NON_NFL_FADED_ZOOM = 0.8;

const LEAGUE_LOGOS = {
  nba: {
    // an opened game's logos shrink well down, out of the way of its details

    open: 0.72,

    closed: 0.77,

    teams: {
      MIN: { style: { '--wm-y': '13px' } }, // Timberwolves: nudged down while closed

      NO: { size: 1.5 },

      NY: { style: { '--wm-y': '20px' } }, // Knicks: nudged down while closed

      OKC: { size: 1.25 },

      PHI: { style: { '--wm-y': '-10px' } }, // 76ers: nudged up while closed

      UTAH: { style: { filter: 'contrast(0.9) brightness(1.9)' } },
    },
  },

  mlb: {
    open: 0.7,

    closed: 0.7,

    teams: {},
  },

  nhl: {
    open: 0.7,

    closed: 0.74,

    teams: {},
  },
};

// how long the shiny bar's sweep takes (teamCellShine in sports.scss), plus a margin
const SHINE_MS = 2800;

// Before a game: just the moneyline, on one row, centred in the cell.

const fmtMoneyLine = (n) => (n > 0 ? `+${n}` : String(n));

const hasPrice = (n) => n !== null && n !== undefined && Math.abs(n) >= 100;

const OddsStack = ({ moneyLine }) => (
  <div className="team-odds-stack">
    <span className="team-odds-value">{fmtMoneyLine(moneyLine)}</span>
  </div>
);

const TeamCell = ({
  competitor,

  side,

  score,

  scoreIsSpread,

  subScore,

  showOdds = false,

  moneyLine,

  isWinner,

  // a finished game's other team won: with isWinner, the cell is marked .won
  // or .lost, and SETTINGS > WINNER STYLE (utils/winnerStyle.js,
  // styles/WinnerStyles.scss) decides how that shows
  isLoser = false,
  // SETTINGS > SHOW RESULTS: 'right' / 'wrong', the model's winner pick's
  // corner on the winning cell (utils/showResults.js)
  result = null,

  corner = 'top',

  expanded = false,

  // drawn first inside the cell, under its logo, name and score (the NFL's
  // bad weather, WeatherFx.js)
  overlay = null,
}) => {
  const team = competitor?.team;
  // motion "SCORE POP": the score just changed (not a spread or odds)
  const scoreFlash = useChangeFlash(scoreIsSpread ? null : score);

  // the per-team logo tweaks above are for NFL teams; other leagues share abbreviations

  const nflTuned = !team?.league || team.league === 'nfl';

  const leagueLogo = LEAGUE_LOGOS[team?.league] || null;

  const teamTweak = leagueLogo?.teams[team?.abbreviation] || null;

  const leagueScale = leagueLogo
    ? { open: leagueLogo.open * (teamTweak?.size ?? 1), closed: leagueLogo.closed * (teamTweak?.size ?? 1) }
    : null;

  // the shiny bar (sports.scss, .shine) sweeps once when the cell first appears.
  // The class comes off after the sweep: closing a game shows the other games
  // again (they were display: none), which would restart a CSS animation.
  const [shine, setShine] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setShine(false), SHINE_MS);
    return () => clearTimeout(timer);
  }, []);

  const radius =
    corner === 'all' ? (side === 'away' ? '6px 0 0 6px' : '0 6px 6px 0') : side === 'away' ? '6px 0 0 0' : '0 6px 0 0';

  return (
    <div
      className={`team-cell ${expanded ? 'expanded' : ''} ${isWinner ? 'won' : ''} ${isLoser && !isWinner ? 'lost' : ''}`}

      onContextMenu={(e) => e.preventDefault()}

      // 2px between the two cells, the same as between the rows under them
      // (1px each side); 2px at the outer edges, lined up with those rows
      style={{ display: 'flex', position: 'relative', margin: side === 'home' ? '1px 2px 1px 1px' : '1px 1px 1px 2px' }}
    >
      <div
        className="team-cell-bg"

        style={{
          ...getTeamBackgroundStyle(getTeamColor(team), { bothSides: true }),

          borderRadius: radius,

          // only opacity eases, which the phone's GPU does on its own. The

          // colour (filter) and the corners switch at once: easing the filter

          // redrew both team cells on every frame of opening and closing a

          // game (sports.scss means the same; this inline style overrode it)

          transition: 'opacity 0.6s ease',
        }}
      />

      <div
        className={`team-info-container ${shine ? 'shine' : ''}`}

        style={{
          '--cell-border': getTeamBorderColor(team), // border drawn in CSS

          borderRadius: radius,

          // the border switches between its closed and open colours at once:

          // easing it redrew the cell (logo and all) on every frame

          transition: 'opacity 0.6s ease',

          overflow: 'hidden',
        }}
      >
        {overlay}
        {team?.logo && (
          <img
            src={team.logo}

            alt=""

            aria-hidden="true"

            className={`team-logo-watermark ${side}`}

            style={{
              ...(nflTuned ? WATERMARK_STYLE[team.abbreviation] : teamTweak?.style),

              '--wm-size': nflTuned ? (WATERMARK_SIZE[team.abbreviation] ?? 1) : (leagueScale?.open ?? 1),

              '--wm-closed-size': nflTuned
                ? (WATERMARK_CLOSED_SIZE[team.abbreviation] ?? WATERMARK_SIZE[team.abbreviation] ?? 1)
                : (leagueScale?.closed ?? 1),

              // Poster's zoomed-in closed logo: the same zoom for every league

              // (the league sizes above shrink logos to sit inside the cell).

              // One plain variable: nested var() fallbacks inside calc() trip

              // the production CSS minifier.

              '--wm-poster-closed': nflTuned
                ? (WATERMARK_CLOSED_SIZE[team.abbreviation] ?? WATERMARK_SIZE[team.abbreviation] ?? 1)
                : (teamTweak?.size ?? 1) * NON_NFL_FADED_ZOOM,
            }}

            draggable={false}
          />
        )}

        {/* the winner's light (WINNER STYLE: Shimmer): over the
            logo, under the text */}
        {isWinner && <span className="team-win-glow" aria-hidden="true" />}
        {result && <span className={`pick-result ${result}`} aria-hidden="true" />}

        {/* name, record and score share one layer, so dimming a cell fades a

            single element instead of each piece of text */}

        <div className="team-text">
          <div className="team-abbr-block" title={team?.displayName}>
            <div className="abbreviation">{team?.abbreviation}</div>

            {team?.name && <div className="team-full-name">{team.name}</div>}

            <div className="team-record">{competitor?.record || '0-0'}</div>
          </div>

          {showOdds && hasPrice(moneyLine) ? (
            <OddsStack moneyLine={moneyLine} />
          ) : (
            <div
              className={`team-score ${isWinner ? 'winner' : ''} ${scoreIsSpread ? 'spread' : ''} ${scoreFlash ? 'm-flash' : ''}`}
            >
              {score}

              {/* WINNER STYLE's arrow, W or trophy beside the winning score */}
              {isWinner && <span className="team-win-mark" aria-hidden="true" />}

              {subScore && <div className="team-moneyline">{subScore}</div>}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default TeamCell;
