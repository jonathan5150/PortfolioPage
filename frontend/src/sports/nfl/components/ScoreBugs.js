import React from 'react';
import TeamCell from '../../shared/components/TeamCell';
import useGameSummary from '../hooks/useGameSummary';
import Linescore from './Linescore';
import Marquee from '../../shared/components/Marquee';
import { headshotUrl } from '../../shared/api/endpoints';
import { STOPPAGE_PLAY } from '../../shared/api/espnParsers';
import { getEventOdds } from '../../shared/api/bettingService';
import { peekOdds } from '../../shared/utils/preloadOdds';
import { getGameConditions, windLevel } from '../api/gameConditions';
import { getStartingQb } from '../api/nflDataService';
import useAsyncData from '../../shared/hooks/useAsyncData';
import { getTeamBorderColor } from '../../shared/utils/teamColors';
import { DRAWER_TRANSITION } from '../../shared/utils/detailsTiming';
import LiveField from './LiveField';
import { WeatherFx, useWeatherFx } from './WeatherFx';
import { useShowScoreboards } from '../../shared/utils/scoreboards';
import { useModelResultMark } from '../../shared/utils/showResults';

// Three score bug variants, matching the MLB app's Before / Live / After bugs.

const gridStyle = {
  display: 'grid',
  gridTemplateColumns: '1fr 1fr',
  cursor: 'pointer',
  userSelect: 'none',
  WebkitUserSelect: 'none',
  WebkitTapHighlightColor: 'transparent',
};

const infoBoxStyle = (corner) => ({
  margin: '2px',
  border: '2px solid #555',
  backgroundColor: 'rgba(70,70,70,1)',
  borderRadius: corner === 'left' ? '0 0 0 6px' : '0 0 6px 0',
  padding: '5px 6px',
  color: '#fff',
  fontSize: '11px',
  lineHeight: 1.3,
  display: 'flex',
  flexDirection: 'column',
  justifyContent: 'center',
  minHeight: '44px',
  minWidth: 0,
});

// Everything below the team cells that only shows once the game is opened.
// It eases its real height (a one-row grid going from 0fr to 1fr), so it opens
// and closes at the same steady speed whatever is in it.
// pinned: kept open by SETTINGS > SHOW SCOREBOARDS, closed or opening (sports.scss
// otherwise folds every drawer until the open game's details take over, which
// made it vanish and come back as a game opened)
const InfoDrawer = ({ open, pinned = false, children }) => (
  <div
    className={`info-drawer ${pinned ? 'pinned' : ''}`}
    style={{
      gridColumn: '1 / span 2',
      display: 'grid',
      gridTemplateRows: open ? '1fr' : '0fr',
      opacity: open ? 1 : 0,
      transition: DRAWER_TRANSITION,
    }}
  >
    <div className="info-drawer-inner">{children}</div>
  </div>
);

// Top bar of a card, always four columns: when (or the final status), stadium,
// sky + temperature at kickoff, and wind (left blank indoors).
const RAIN_WORDS = {
  heavy: 'Heavy rain or snow expected during the game: passing and footing suffer',
  mild: 'Some rain or snow expected during the game',
  light: 'Barely any rain or snow expected during the game',
};
const rainTitle = (w) => (w?.rain ? RAIN_WORDS[w.rain] : undefined);
// the wind's colour (red / orange / yellow / white) and words, by its strongest
// during the game
const windClass = (w, indoor) => (!indoor && windLevel(w) ? `wx-${windLevel(w)}` : '');
const windTitle = (w) => (w && w.wind !== null ? `Strongest wind during the game (from kickoff's direction)` : undefined);
// the number shown is the game's strongest wind, so it matches its colour
const windMph = (w) => Math.round(Math.max(w.wind || 0, w.windMax || 0));

// altLabel: a second label that cross-fades with `label` forever (finished
// games swap "Final" with their original start time).
const KickoffBar = ({ game, label, altLabel }) => {
  const conditions = useAsyncData(() => getGameConditions(game), [game.id]);
  const c = conditions.data;
  const w = c?.weather;
  const indoor = c?.indoor ?? game.indoor;
  const pending = conditions.loading;

  let sky = '—';
  let wind = '—';
  // red / orange / yellow / white: heavy, some, a little or no rain (or snow)
  // during the game
  const rainClass = !indoor && w ? `wx-${w.rain || 'none'}` : '';
  if (indoor) {
    // no weather indoors: leave the sky column empty and say so in the last one
    sky = '';
    wind = '🏟️ Indoors';
  } else if (w) {
    sky = `${w.icon || ''} ${w.temperature !== null ? `${Math.round(w.temperature)}°F` : ''} ${w.sky || ''}`.trim();
    wind = w.wind !== null ? `💨 ${windMph(w)} mph ${w.windFrom}`.trim() : '—';
  } else if (pending) {
    sky = '…';
    wind = '…';
  }

  return (
    <div className="kickoff-bar">
      {altLabel ? (
        <span className="kickoff-when kickoff-swap">
          <span className="kickoff-swap-a">{label}</span>
          <span className="kickoff-swap-b" aria-hidden="true">
            {altLabel}
          </span>
        </span>
      ) : (
        <span className="kickoff-when">{label}</span>
      )}
      {/* the stadium takes turns with the TV network showing the game */}
      {game.broadcast ? (
        <span className="kickoff-where kickoff-swap" title={`${c?.stadium || game.venue || ''} · ${game.broadcast}`}>
          <span className="kickoff-swap-a">{c?.stadium || game.venue || '—'}</span>
          <span className="kickoff-swap-b">📺 {game.broadcast}</span>
        </span>
      ) : (
        <span className="kickoff-where" title={c?.stadium || game.venue}>
          {c?.stadium || game.venue || '—'}
        </span>
      )}
      <span className={`kickoff-sky ${sky ? '' : 'empty'} ${rainClass}`} title={rainTitle(w)}>
        {sky}
      </span>
      <span className={`kickoff-wind ${wind ? '' : 'empty'} ${windClass(w, indoor)}`} title={windTitle(w)}>
        {wind}
      </span>
    </div>
  );
};

// A live game's line above its team cells (GameList), in place of the kickoff
// bar it no longer has: the TV network, the temperature and the wind (and its
// start time first when given a label; the list's hour heading has it now).
export const LiveInfoRow = ({ game, label = null }) => {
  const conditions = useAsyncData(() => getGameConditions(game), [game.id]);
  const c = conditions.data;
  const w = c?.weather;
  const indoor = c?.indoor ?? game.indoor;
  let temp = '';
  let wind = '';
  if (indoor) wind = '🏟️ Indoors';
  else if (w) {
    temp = w.temperature !== null ? `${w.icon || ''} ${Math.round(w.temperature)}°F`.trim() : '';
    wind = w.wind !== null ? `💨 ${windMph(w)} mph ${w.windFrom || ''}`.trim() : '';
  }
  const rainClass = !indoor && w ? `wx-${w.rain || 'none'}` : '';
  return (
    <>
      {label && <span className="live-info-when">{label}</span>}
      <span className={game.broadcast ? '' : 'empty'}>{game.broadcast ? `📺 ${game.broadcast}` : ''}</span>
      {/* an empty column takes the room between, so the temperature and
          wind sit on the far right */}
      <span className="empty live-info-gap" />
      <span className={temp ? rainClass : 'empty'} title={rainTitle(w)}>
        {temp}
      </span>
      <span className={wind ? windClass(w, indoor) : 'empty'} title={windTitle(w)}>
        {wind}
      </span>
    </>
  );
};


const ordinal = (n) => (n === 1 ? '1st' : n === 2 ? '2nd' : n === 3 ? '3rd' : `${n}th`);
export const formatPeriod = (period) => (period > 4 ? (period === 5 ? 'OT' : `${period - 4}OT`) : `Q${period}`);

const passingLeader = (competitor) => competitor?.leaders?.find((l) => /passing/i.test(l.category));

// "154/232, 1795 YDS, 12 TD, 4 INT" -> "1795 YDS, 12 TD, 4 INT"
const qbStatLine = (value) => String(value || '').replace(/^\s*\d+\/\d+\s*,\s*/, '');

// ---------- Pre-game ----------

const playersBoxStyle = (corner) => ({
  ...infoBoxStyle(corner),
  // square on top where it meets the open team cell; rounded at the bottom
  borderRadius: corner === 'left' ? '0 0 0 6px' : '0 0 6px 0',
  margin: '0 2px 2px', // sits right under the team cells
  justifyContent: 'flex-start',
  gap: '5px',
  padding: '5px 8px 5px 5px',
});

const PlayerRow = ({ label, name, statLine, headshot, team }) => (
  <div className="player-row">
    <div className="player-headshot" style={team ? { borderColor: getTeamBorderColor(team) } : undefined}>
      {headshot && (
        <img
          src={headshot}
          alt=""
          draggable={false}
          onError={(e) => {
            e.currentTarget.style.display = 'none';
          }}
        />
      )}
    </div>
    <div className="player-text">
      <div className="ellipsis">
        <span className="player-name">{name || 'N/A'}</span> <span className="player-pos">{label}</span>
      </div>
      {statLine && <div className="ellipsis player-stat-line">{statLine}</div>}
    </div>
  </div>
);

const PlayersBox = ({ rows, corner, team }) => (
  <div style={playersBoxStyle(corner)}>
    {rows.map((row) => (
      <PlayerRow key={row.label} {...row} team={team} />
    ))}
  </div>
);

export const PreGameScoreBug = ({ game, onToggle, showLinescore }) => {
  // rain, snow or wind in the team cells when the kickoff forecast is bad
  const fx = useWeatherFx(game);
  const kickoff = game.date
    ? new Date(game.date).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : 'TBD';

  // the moneylines fill the score spot before kickoff
  const odds = useAsyncData(() => getEventOdds(game.id), [game.id], { initial: peekOdds(`nfl:${game.id}`) });

  // the QB expected to start (depth chart): the scoreboard's passing leader
  // can be one who has since left the team or lost the job
  const starters = {
    away: useAsyncData(() => getStartingQb(game.away?.teamId, game.season), [game.away?.teamId, game.season], {
      enabled: Boolean(game.away?.teamId && game.season),
    }),
    home: useAsyncData(() => getStartingQb(game.home?.teamId, game.season), [game.home?.teamId, game.season], {
      enabled: Boolean(game.home?.teamId && game.season),
    }),
  };

  const rows = (side) => {
    const leader = passingLeader(game[side]);
    const starter = starters[side];
    // until the depth chart is in, a blank row (not a QB who may be gone)
    if (!starter.data && starter.loading) return [{ label: 'QB', name: ' ', statLine: null, headshot: null }];
    const s = starter.data;
    if (s && String(s.id) !== String(leader?.athleteId)) {
      const p = s.passing;
      return [
        {
          label: 'QB',
          name: s.name,
          statLine: p ? `${p.yards} YDS, ${p.touchdowns} TD, ${p.interceptions} INT` : null,
          headshot: headshotUrl(s.id),
        },
      ];
    }
    return [
      {
        label: 'QB',
        name: leader ? leader.athleteFullName || leader.athleteName : null,
        statLine: leader ? qbStatLine(leader.value) : null,
        headshot: leader?.athleteId ? headshotUrl(leader.athleteId) : null,
      },
    ];
  };
  const away = rows('away');
  const home = rows('home');

  return (
    <div className="score-grid" onClick={onToggle} style={{ ...gridStyle, position: 'relative' }}>
      {['away', 'home'].map((side) => {
        return (
          <TeamCell
            key={side}
            side={side}
            competitor={game[side]}
            score=""
            showOdds
            moneyLine={odds.data?.[side]?.moneyLine}
            corner={showLinescore ? 'top' : 'all'}
            expanded={showLinescore}
            overlay={<WeatherFx fx={fx} side={side} />}
          />
        );
      })}
      <InfoDrawer open={showLinescore}>
        <div className="info-drawer-row">
          <PlayersBox rows={away} corner="left" team={game.away?.team} />
          <PlayersBox rows={home} corner="right" team={game.home?.team} />
        </div>
        <KickoffBar game={game} label={game.status.isPostponed ? game.status.shortDetail : kickoff} />
      </InfoDrawer>
    </div>
  );
};

// ---------- Live ----------

// "3rd & 7" for a live game. Between plays (kickoffs, extra points, timeouts)
// ESPN sends down -1 and distance 0, sometimes with text like "-1th and 0", so
// only a real down (1st-4th) is shown; otherwise the clock / quarter.
const BROKEN_DOWN_TEXT = /-\s*\d|\b0th\b|\b[05-9]th\b/i;
export const situationText = (s, status) => {
  const fallback = status?.isHalftime ? 'Halftime' : status?.shortDetail || '';
  if (!s || !(s.down >= 1 && s.down <= 4)) return fallback;
  const text = s.shortDownDistanceText || s.downDistanceText;
  if (text && !BROKEN_DOWN_TEXT.test(text)) return text;
  if (s.distance === null || s.distance === undefined || s.distance < 0) return fallback;
  return `${ordinal(s.down)} & ${s.distance === 0 ? 'Goal' : s.distance}`;
};

// Between a score and the next snap there's no down to show, so the top left
// says what's coming instead. ESPN folds the extra point (or two-point try)
// into the touchdown play: until its text mentions the try, the try is still
// to come; once it does (or after a made field goal), a kickoff is next.
const TRY_DONE = /extra point|two-point|two point|2-pt|conversion/i;
export const betweenPlaysText = (s, possessorAbbr) => {
  if (!s || (s.down >= 1 && s.down <= 4)) return '';
  if (/touchdown/i.test(s.lastPlayType || '')) {
    if (TRY_DONE.test(s.lastPlay || '')) return 'Kickoff';
    return `PAT Attempt${possessorAbbr ? ` · ${possessorAbbr}` : ''}`;
  }
  if (/field goal good/i.test(s.lastPlayType || '')) return 'Kickoff';
  return '';
};

// Stoppages (TV / team timeouts, end of a quarter, two-minute warning) say
// nothing about the game, so the score bug shows the last real play before
// it instead (from the play-by-play), or failing that the latest score.
export const isStoppage = (s) => Boolean(s) && STOPPAGE_PLAY.test(`${s.lastPlayType || ''} ${s.lastPlay || ''}`);

export const LiveScoreBug = ({ game, onToggle, showLinescore }) => {
  // rain, snow or wind in the team cells when the kickoff forecast is bad
  const fx = useWeatherFx(game);
  const s = game.situation;
  const status = game.status;
  const stoppage = isStoppage(s);
  // the summary carries the play-by-play win chances (the trace over the
  // quarter-by-quarter rows, every minute) and, during a stoppage, the last
  // real play for the ticker (every 15s); both also refresh on every score /
  // quarter change
  // A live game's score rows always show, even while it's closed (Dec 13;
  // SETTINGS > SHOW SCOREBOARDS is for finished games): once its win chances
  // are in (an opened game shows its rows at once)
  const summary = useGameSummary(game, true, stoppage ? 15000 : 60000);
  const board = showLinescore || !!summary.data || !!summary.error;
  const lastScore = summary.data?.scoringPlays?.[summary.data.scoringPlays.length - 1]?.text;
  const playText = stoppage ? summary.data?.latestPlay || lastScore || s?.lastPlay : s?.lastPlay;

  // On the field's top row: the down and distance (only when there's a real
  // down) on the left, quarter and clock on the right. The play goes on its
  // bottom row, the full width.
  const hasDown = !status.isHalftime && s?.down >= 1 && s?.down <= 4;
  const downText = hasDown ? situationText(s, status) : '';
  // "LAR @ SF 13": the team with the ball, then where the ball is.
  const possessor = ['away', 'home'].find((side) => s?.possessionTeamId && s.possessionTeamId === game[side]?.teamId);
  const possessorAbbr = possessor ? game[possessor]?.team?.abbreviation : null;
  const ballText = s?.possessionText ? `${possessorAbbr ? `${possessorAbbr} @ ` : ''}${s.possessionText}` : '';
  // live win chances (after the latest play), shown in place of the play at halftime
  const winChance = s?.winProbability || null;
  const clockText = status.isHalftime ? 'Halftime' : `${formatPeriod(status.period)} ${status.displayClock}`;
  // the very start, before the first play (ESPN's "last play" is just
  // "Game"): no words, just breathing blanks where the down and the play
  // will go
  const noPlayYet =
    !status.isHalftime && !hasDown && !stoppage && (!s?.lastPlay || /^\s*(start of )?game\s*$/i.test(s.lastPlay));

  return (
    <div className="score-grid" onClick={onToggle} style={gridStyle}>
      {['away', 'home'].map((side) => (
        <TeamCell
          key={side}
          side={side}
          competitor={game[side]}
          score={game[side]?.score ?? 0}
          expanded={showLinescore}
          overlay={<WeatherFx fx={fx} side={side} />}
        />
      ))}

      {/* under the team cells: the field, with the down, clock, timeouts and
          the latest play floating over it (no box of its own any more), then
          (opened, or kept open by SHOW SCOREBOARDS) the scoreboard; rounded
          underneath when it ends the card */}
      <LiveField
        game={game}
        last={!board}
        top={
          status.isHalftime ? null : noPlayYet ? (
            <span className="live-skeleton live-skeleton-down" aria-hidden="true" />
          ) : downText || betweenPlaysText(s, possessorAbbr) ? (
            <>
              {downText || betweenPlaysText(s, possessorAbbr)}
              {hasDown && ballText ? ` · ${ballText}` : ''}
              {hasDown && s?.isRedZone && <span className="red-zone-tag">RZ</span>}
            </>
          ) : null
        }
        clock={
          <>
            <span className="live-indicator">●</span>&nbsp;{clockText}
          </>
        }
        play={
          status.isHalftime ? (
            winChance && (
              // halftime: no play; the bottom row's whole width shows each
              // team's live win chance instead, quiet label first, the team
              // that's ahead brighter
              <div className="last-play halftime-odds">
                <span className="halftime-label">Win probability</span>
                {['away', 'home'].map((side, i) => (
                  <React.Fragment key={side}>
                    {i > 0 && <span className="halftime-sep">·</span>}
                    <span className={`halftime-team ${winChance[side] >= 50 ? 'ahead' : ''}`}>
                      {game[side]?.team?.abbreviation} <b>{winChance[side].toFixed(1)}%</b>
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )
          ) : noPlayYet ? (
            <div className="last-play">
              <span className="live-skeleton live-skeleton-play" aria-hidden="true" />
            </div>
          ) : playText ? (
            <Marquee className="last-play" text={playText} />
          ) : null
        }
      />

      <InfoDrawer open={board} pinned>
        {/* no kickoff bar: its TV network, temperature and wind are on the
            line above the team cells (LiveInfoRow) */}
        <Linescore game={game} chances={summary.data?.winChances} shown={board} />
      </InfoDrawer>
    </div>
  );
};

// ---------- Final ----------

export const FinalScoreBug = ({ game, onToggle, showLinescore }) => {
  // the whole game's win chances, for the trace over the quarter rows (loaded
  // once, when they open)
  const [showBoards] = useShowScoreboards();
  const summary = useGameSummary(game, showLinescore || showBoards);
  const board = showLinescore || (showBoards && (!!summary.data || !!summary.error));
  const awayWon = game.away?.winner;
  const homeWon = game.home?.winner;
  // SETTINGS > SHOW RESULTS: the model's winner pick, right or wrong
  const mark = useModelResultMark('nfl', game, awayWon ? 'away' : homeWon ? 'home' : null);

  return (
    <div className="score-grid" onClick={onToggle} style={{ ...gridStyle, position: 'relative' }}>
      {['away', 'home'].map((side) => (
        <TeamCell
          key={side}
          side={side}
          // square underneath while the scoreboard sits right under them
          corner={board ? 'top' : 'all'}
          competitor={game[side]}
          score={game[side]?.score ?? '-'}
          isWinner={side === 'away' ? awayWon : homeWon}
          isLoser={side === 'away' ? homeWon : awayWon}
          result={(side === 'away' ? awayWon : homeWon) ? mark : null}
          expanded={showLinescore}
        />
      ))}
      <InfoDrawer open={board} pinned={showBoards}>
        <Linescore game={game} chances={summary.data?.winChances} shown={board} />
      </InfoDrawer>
      {/* when, where and the weather: only on the game that's open (a
          scoreboard kept open by SHOW SCOREBOARDS shows without it) */}
      <InfoDrawer open={showLinescore}>
        <KickoffBar
          game={game}
          label={game.status.shortDetail || 'Final'}
          altLabel={
            game.date
              ? new Date(game.date).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
              : null
          }
        />
      </InfoDrawer>
    </div>
  );
};
