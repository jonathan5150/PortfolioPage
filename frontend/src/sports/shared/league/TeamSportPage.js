import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { restartLiveSweep } from '../utils/syncPulse';
import { SHOW_SCOREBOARDS_DEFAULT } from '../utils/scoreboards';
import { resetWinChanceReveals } from '../components/WinChanceTrace';
import SlotTime from '../components/SlotTime';
import DayWhen from '../components/DayWhen';
import GameInfoRow from '../components/GameInfoRow';
import { useFakeLiveGames } from '../fakeLive/useFakeLive';
import { onOverlay } from '../utils/overlay';
import FitText from '../components/FitText';
import SportSwitcher from '../components/SportSwitcher';
import DayCalendar from '../components/DayCalendar';
import { relativeDay } from '../utils/relativeDay';
import { dayWhen, groupByDay } from '../utils/dayGroups';
import SlideOpen from '../components/SlideOpen';
import LastUpdated from '../components/LastUpdated';
import usePersistentState, { readPreference } from '../hooks/usePersistentState';
import useAsyncData from '../hooks/useAsyncData';
import GamesFilter from '../components/GamesFilter';
import SectionCount from '../components/SectionCount';
import LoadingField from '../components/LoadingField';
import useSwapPhase, { useHeld } from '../hooks/useSwapPhase';
import TitleText from '../components/TitleText';
import { ParlayProvider } from '../components/ParlayContext';
import ParlayBar from '../components/ParlayBar';
import { ModelResults } from '../components/PredictionRecord';
import ParlayResults from '../components/ParlayResults';
import ModelPanel from '../components/ModelPanel';
import PatternsPanel from '../components/PatternsPanel';
import { dayPatternsKey, loadDayPatterns } from '../api/dayPatterns';
import { MODEL_NOTES } from '../components/modelNotes';
import SettingsPanel from '../components/SettingsPanel';
import { graderFor, picksForGame, seasonLoaderFor } from '../api/modelGrading';
import { prefetchSeasonGrades } from '../components/PredictionRecord';
import preloadImages from '../utils/preloadImages';
import useEntering from '../motion/useEntering';
import { prefetchPlayerStats } from '../components/PlayerStatsPanel';
import {
  LEAGUES,
  dayFromKey,
  findGameDay,
  dayKey,
  lastSeasonDay,
  getLeagueEventDays,
  getLeagueOdds,
  getLeagueScoreboard,
  getLeagueTeams,
  getLeaguePredictor,
  getLeagueSummary,
  getLeagueTeamSchedule,
} from './leagueApi';
import useBackgroundPrefetch, { byPriority } from '../hooks/useBackgroundPrefetch';
import { loadTeamModel } from '../api/teamModels';
import { preloadOdds } from '../utils/preloadOdds';
import useGameFocus, { teamLineColor } from '../hooks/useGameFocus';
import useSectionHold, { keepSections } from '../hooks/useSectionHold';
import TeamGameCard from './TeamGameCard';
import { getTeamStatsTable } from '../components/TeamStatsCompare';
import '../styles/sports.scss';
import './TeamSport.scss';
import '../styles/SportTitles.scss';

// What each game's BOX SCORE and LINES tabs load, for loading in the background,
// in this order: live and upcoming games' lines, then every finished game's box
// score (a finished game opens on its box score), then finished games' lines,
// then each team's schedule (its results rows and days of rest).
const leagueLinesTasks = (lg) => (game) => [
  {
    key: `${lg}:odds:${game.id}`,
    run: () => getLeagueOdds(lg, game.id, { final: game.status?.state === 'post' }),
  },
  { key: `${lg}:predictor:${game.id}`, run: () => getLeaguePredictor(lg, game.id) },
];
const leagueBoxTask = (lg) => (game) => ({
  key: `${lg}:summary:${game.id}`,
  run: () => getLeagueSummary(lg, game.id, { final: true }),
});
const leagueScheduleTasks = (lg) => (game) =>
  ['away', 'home'].map((side) => ({
    key: `${lg}:schedule:${game[side]?.teamId}:${game.season}`,
    run: () => getLeagueTeamSchedule(lg, game[side]?.teamId, game.season),
  }));
const PLAYER_STATS_AHEAD = 4;
const leagueBackgroundTasks = (lg, games) => {
  const finished = games.filter((g) => g.status?.state === 'post');
  return [
    ...byPriority(games.filter((g) => g.status?.state !== 'post')).flatMap(leagueLinesTasks(lg)),
    // every team's season stats (one download), for upcoming games' STATS
    ...(games.some((g) => g.status?.state === 'pre')
      ? [{ key: `${lg}:teamStats`, run: () => getTeamStatsTable(lg) }]
      : []),
    ...finished.map(leagueBoxTask(lg)),
    ...finished.flatMap(leagueLinesTasks(lg)),
    ...(lg === 'nba' ? [{ key: 'nba:teamModel', run: () => loadTeamModel('nba') }] : []),
    // every game's picks (LINES), asked for together: one request
    ...(games.length
      ? [
          {
            key: `${lg}:picks:${games.map((g) => g.id).join(',')}`,
            run: () => Promise.all(games.map((g) => picksForGame(lg, g))),
          },
        ]
      : []),
    // MODEL > SEASON TO DATE
    { key: `${lg}:seasonGrades`, run: () => prefetchSeasonGrades(seasonLoaderFor(lg), graderFor(lg)) },
    ...byPriority(games).flatMap(leagueScheduleTasks(lg)),
    // PLAYER STATS for the first few games: both rosters, DraftKings' player
    // lines (a big download, so not for every game), and the game logs and
    // headshots of the players ALL PLAYERS lists first
    ...byPriority(games)
      .slice(0, PLAYER_STATS_AHEAD)
      .map((game) => ({ key: `${lg}:playerStats:${game.id}`, run: () => prefetchPlayerStats(lg, game) })),
    // MODEL > PATTERNS, last: the longest runs in the games shown, one game at
    // a time, so it's usually ready when it's opened
    ...(games.length
      ? [{ key: `patterns:${dayPatternsKey(lg, games)}`, run: () => loadDayPatterns({ lg, games, background: true }) }]
      : []),
  ];
};

const SECTIONS = [
  { key: 'post', label: 'FINISHED' },
  { key: 'in', label: 'LIVE' },
  { key: 'pre', label: 'UPCOMING' },
];
// the section a game's state puts it in
const sectionOf = (g) => (g.status?.state === 'in' || g.status?.state === 'post' ? g.status.state : 'pre');
// a live day's scoreboard: every 10 s for the NBA (points come every few
// seconds; ESPN's own pages refresh about that often, one small request per
// open page), 20 s for the rest
const LIVE_POLL_MS = { nba: 10000 };
const LIVE_POLL_DEFAULT_MS = 20000;
const IDLE_POLL_MS = 5 * 60 * 1000;

const dayLabel = (key) =>
  dayFromKey(key).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' }).toUpperCase();

// ---------- model results: the NFL panel, graded with this league's engine ----------

// what each league calls its spread
const SPREAD_LABEL = { mlb: 'Run line', nhl: 'Puck line' };

// ---------- the page ----------

const TeamSportPage = ({ lg }) => {
  const league = LEAGUES[lg];
  const [day, setDay] = useState(null); // YYYYMMDD; null until ESPN says which day is current
  const [board, setBoard] = useState(null);
  const [error, setError] = useState(null);
  const [refresh, setRefresh] = useState(0);
  // another day was picked and its games aren't in yet: the loading screen
  // shows under the header, with everything else hidden
  const [switching, setSwitching] = useState(false);
  // the old day fades out to the loading screen, the new one fades in
  const swap = useSwapPhase(switching);
  const showLoader = swap === 'loader';

  // the current day (ESPN's pick) on first load, then whichever day is chosen;
  // learning the day from that first board mustn't download it a second time
  const seededDay = useRef(null);
  useEffect(() => {
    if (day && seededDay.current === day) {
      seededDay.current = null;
      return undefined;
    }
    seededDay.current = null;
    let active = true;
    getLeagueScoreboard(lg, day, { live: refresh > 0 })
      // the loading screen stays up until the day's pregame moneylines are in
      .then((data) =>
        (refresh > 0
          ? Promise.resolve()
          : (() => {
              const odds = preloadOdds(
                (data.events || [])
                  .filter((g) => g.status?.state === 'pre')
                  .map((g) => ({ key: `${lg}:${g.id}`, load: () => getLeagueOdds(lg, g.id) })),
              );
              // the started games' win chances too: waited for on live games
              // (their score rows always show) and, with SHOW SCOREBOARDS on,
              // finished ones (the fill is there when the games appear);
              // fetched in the background otherwise (there when one opens)
              const summaries = (state) =>
                preloadOdds(
                  (data.events || [])
                    .filter((g) => g.status?.state === state)
                    .map((g) => ({
                      key: `summary:${lg}:${g.id}`,
                      load: () => getLeagueSummary(lg, g.id, { live: state === 'in', final: state === 'post' }),
                    })),
                );
              const live = summaries('in');
              const finished = summaries('post');
              // (the NHL has no win chances: its summaries are only for BOX SCORE)
              if (lg === 'nhl') return odds;
              return Promise.all([
                odds,
                live,
                readPreference('showScoreboards', SHOW_SCOREBOARDS_DEFAULT) ? finished : null,
              ]);
            })()
        ).then(() => data),
      )
      .then(async (data) => {
        if (!active) return;
        // MLB between the World Series and January 1st: ESPN's "current" day
        // is next spring's first game; the page shows this year's last game
        // day instead (ESPN's list of this season's game days, one small
        // request; a search back from today only if that fails)
        const thisYear = String(new Date().getFullYear());
        if (!day && lg === 'mlb' && data.day && data.day.slice(0, 4) > thisYear) {
          const today = dayKey(new Date());
          const last =
            (await lastSeasonDay(lg, thisYear, today).catch(() => null)) ||
            (await findGameDay(lg, today, -1).catch(() => null));
          if (!active) return;
          if (last && last.slice(0, 4) === thisYear) {
            setDay(last); // loads that day (the loading screen stays up meanwhile)
            return;
          }
        }
        setSwitching(false);
        setBoard(data);
        setError(null);
        if (!day && data.day) {
          seededDay.current = data.day;
          setDay(data.day);
        }
      })
      .catch((e) => {
        if (!active) return;
        setSwitching(false);
        setError(e);
      });
    return () => {
      active = false;
    };
  }, [lg, day, refresh]);

  // the old day's games stay while they fade out, even if the new ones are in
  const shownBoard = useHeld(board, swap === 'out');
  const realGames = useMemo(() => shownBoard?.events || [], [shownBoard]);
  // SETTINGS > FAKE LIVE GAME: one of the day's games played as a made-up
  // live game (the list as it is while that's off)
  const games = useFakeLiveGames(lg, realGames);
  // polled fast only while a game is really live (not the fake one)
  const anyLive = realGames.some((g) => g.status.state === 'in');
  useEffect(() => {
    const id = setInterval(
      () => {
        if (document.visibilityState !== 'hidden') setRefresh((r) => r + 1);
      },
      anyLive ? LIVE_POLL_MS[lg] || LIVE_POLL_DEFAULT_MS : IDLE_POLL_MS,
    );
    return () => clearInterval(id);
  }, [anyLive, lg]);

  // ---- teams filter ----
  const teams = useAsyncData(() => getLeagueTeams(lg), [lg]);
  // FILTER > TEAMS and GAMES draw every team's logo: fetched ahead, while idle
  useEffect(() => {
    preloadImages((teams.data || []).map((t) => t.logo));
  }, [teams.data]);
  const [savedTeams, setSavedTeams] = usePersistentState(`selectedTeams:${lg}`, null);
  const allTeamIds = useMemo(() => (teams.data || []).map((t) => t.id), [teams.data]);
  const selectedTeams = Array.isArray(savedTeams) ? savedTeams : allTeamIds;
  const selected = useMemo(() => new Set(selectedTeams), [selectedTeams]);

  // ---- hidden games (FILTER > GAMES) ----
  const [hiddenIds, setHiddenIds] = usePersistentState(`hiddenGames:${lg}`, []);
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);

  const teamGames = useMemo(
    () => (selected.size ? games.filter((g) => selected.has(g.away?.teamId) || selected.has(g.home?.teamId)) : []),
    [games, selected],
  );
  const shownGames = useMemo(() => teamGames.filter((g) => !hiddenSet.has(g.id)), [teamGames, hiddenSet]);
  // FILTER > GAMES: a game shows while it isn't hidden and one of its teams is
  // picked; showing one whose teams are both unpicked picks them again
  const isShown = useCallback(
    (g) => !hiddenSet.has(g.id) && (selected.has(g.away?.teamId) || selected.has(g.home?.teamId)),
    [hiddenSet, selected],
  );
  const showGames = useCallback(
    (list) => {
      const ids = new Set(list.map((g) => g.id));
      setHiddenIds((prev) => prev.filter((id) => !ids.has(id)));
      const add = list
        .filter((g) => !(selected.has(g.away?.teamId) || selected.has(g.home?.teamId)))
        .flatMap((g) => [g.away?.teamId, g.home?.teamId])
        .filter(Boolean);
      if (add.length) setSavedTeams([...new Set([...selectedTeams, ...add])]);
    },
    [setHiddenIds, selected, selectedTeams, setSavedTeams],
  );
  const hideGames = useCallback(
    (list) => setHiddenIds((prev) => [...new Set([...prev, ...list.map((g) => g.id)])]),
    [setHiddenIds],
  );
  const counts = useMemo(() => {
    const visible = games.filter((g) => !hiddenSet.has(g.id));
    const weekTeams = new Set(games.flatMap((g) => [g.away?.teamId, g.home?.teamId]).filter(Boolean));
    const shownTeams = new Set(
      visible.flatMap((g) => [g.away?.teamId, g.home?.teamId]).filter((id) => id && selected.has(id)),
    );
    return {
      teamsShown: shownTeams.size,
      teamsTotal: weekTeams.size,
      gamesShown: visible.filter((g) => selected.has(g.away?.teamId) || selected.has(g.home?.teamId)).length,
      gamesTotal: games.length,
    };
  }, [games, hiddenSet, selected]);

  // ---- open game ----
  const [openGameId, setOpenGameId] = useState(null);
  // another day picked closes the open game, so coming back to its day shows
  // all its games again (set while rendering: no frame with it still open)
  const [openDay, setOpenDay] = useState(day);
  if (openDay !== day) {
    setOpenDay(day);
    if (openGameId) setOpenGameId(null);
  }
  const onUserToggle = useCallback((id, open) => setOpenGameId((prev) => (open ? id : prev === id ? null : prev)), []);
  const hasOpenGame = Boolean(openGameId) && shownGames.some((g) => g.id === openGameId);

  // around the open game: everything else fades (.game-focus), team-coloured
  // lines, tap outside to close, the slide up to the top of the scrolling box
  // and back (see useGameFocus)
  const panelRef = useRef(null);
  const openGame = hasOpenGame ? shownGames.find((g) => g.id === openGameId) : null;
  // BOX SCORE and LINES for every game shown, loaded quietly in the background
  // (see useBackgroundPrefetch). With live games on, it waits while one is open;
  // with none, it keeps going even then.
  const hasLive = shownGames.some((g) => g.status?.state === 'in');
  // Motion.scss's entrances play while a new day's (or FILTER's) games arrive
  const entering = useEntering(`${day}|${shownGames.map((g) => g.id).join(',')}`);
  useBackgroundPrefetch(leagueBackgroundTasks(lg, shownGames), { paused: hasLive && hasOpenGame });
  // FILTER > GAMES: the day's games' logos
  useEffect(() => {
    preloadImages(games.flatMap((g) => [g.away?.team?.logo, g.home?.team?.logo]));
  }, [games]);
  // leaving this sport (another sport, or this page closing): the scoreboards
  // reveal their win chances again next time
  useEffect(() => () => resetWinChanceReveals(), [lg]);
  // a new sport or day: its live games' sweep starts when they appear
  useEffect(() => restartLiveSweep(), [lg, day]);

  const { focusSpace } = useGameFocus({
    openKey: openGame?.id,
    lineA: openGame ? teamLineColor(openGame.away?.team) : null,
    lineB: openGame ? teamLineColor(openGame.home?.team) : null,
    onClose: () => setOpenGameId(null),
    panelRef,
  });
  // an open game keeps its section until it's closed (a live game going
  // final stays put), then moves to its own (see useSectionHold)
  const { placeOf } = useSectionHold({
    games: shownGames,
    allGames: games,
    sectionOf,
    openId: openGameId,
    settled: !focusSpace,
    panelRef,
    resetKey: `${lg}|${day}`,
    onRelease: (moves, keysAfter) => setSavedCollapsed(keepSections(collapsed, moves, keysAfter)),
  });

  // ---- sections ----
  // each with its shown games and how many of its games the FILTER hides (a
  // section whose games are all hidden still shows its heading and count)
  const inSection = (key) => (g) => placeOf(g) === key;
  const sections = useMemo(
    () =>
      SECTIONS.map((s) => {
        const days = groupByDay(shownGames.filter(inSection(s.key)));
        const hidden =
          games.filter(inSection(s.key)).length -
          days.reduce((n, d) => n + d.slots.reduce((m, sl) => m + sl.games.length, 0), 0);
        return { ...s, days, slots: days.flatMap((d) => d.slots), hidden };
      }).filter((s) => s.slots.length || s.hidden),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownGames, games, placeOf],
  );
  const cookieName = `${lg}Collapsed_${day}`;
  const [savedCollapsed, setSavedCollapsed] = useState(null);
  // not saved anywhere: every new day starts from the default view
  useEffect(() => setSavedCollapsed(null), [cookieName]);
  const defaultCollapsed = useMemo(() => {
    const keys = sections.map((s) => s.key);
    // live games: only LIVE open; otherwise UPCOMING, else FINISHED
    const open = keys.includes('in') ? ['in'] : keys.includes('pre') ? ['pre'] : ['post'];
    return new Set(keys.filter((k) => !open.includes(k)));
  }, [sections]);
  const collapsed = savedCollapsed || defaultCollapsed;
  const toggleSection = (key, list) => {
    const next = new Set(collapsed);
    if (next.has(key)) {
      next.delete(key);
      // LIVE opening: its games sweep now, and every few seconds from now
      if (key === 'in') restartLiveSweep();
    } else next.add(key);
    setSavedCollapsed(next);
    if (list.some((g) => g.id === openGameId)) setOpenGameId(null);
  };

  // ---- day navigation: the nearest earlier / later day that has games ----
  const [stepping, setStepping] = useState(false);
  const step = (dir) => {
    if (!day || stepping) return;
    setStepping(true);
    // the list starts fading out at the tap, while the next day is looked up
    setSwitching(true);
    findGameDay(lg, day, dir)
      .then((next) => {
        if (next && next !== day) {
          setDay(next);
          setOpenGameId(null);
        } else {
          setSwitching(false); // nowhere to go: the list fades back in
        }
      })
      .catch(() => setSwitching(false))
      .finally(() => setStepping(false));
  };
  const [pickingDay, setPickingDay] = useState(false);
  const dayRef = useRef(null);
  useEffect(() => {
    if (!pickingDay) return undefined;
    const close = (e) => {
      if (!dayRef.current?.contains(e.target) && !onOverlay(e.target)) setPickingDay(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [pickingDay]);
  const loadEventDays = useCallback((y, m) => getLeagueEventDays(lg, y, m), [lg]);
  const pickDay = (key) => {
    if (key !== day) setSwitching(true);
    setDay(key);
    setPickingDay(false);
    setOpenGameId(null);
  };

  if (error && !board) {
    return (
      <div className="nfl-data-container">
        <p className="noGames">Couldn't load the {league.label} schedule.</p>
      </div>
    );
  }
  if (!board) {
    return (
      <div className="nfl-data-container loading-background">
        <LoadingField />
      </div>
    );
  }

  return (
    <ParlayProvider>
      {/* pinned layout: the header stays put and everything under it scrolls in
          its own box; game-focus fades everything but an open game */}
      <div className="nfl-data-container pinned-layout">
        <div>
          <div className={`matchup-card fade-in ${hasOpenGame ? 'game-focus' : ''} ${focusSpace ? 'focus-space' : ''}`}>
            <div className="nflDataNavbar pinned-header">
              <h1 className={`nfl-title sport-title-${lg}`}>
                <span className="nfl-title-badge">{league.label}</span>
                <TitleText>Stats Guide</TitleText>
              </h1>
              <div className="controls">
                <div className="controls-left">
                  <SportSwitcher current={lg} />
                </div>
                <div className="week-control" ref={dayRef}>
                  <button
                    type="button"
                    className="nfl-control-button week-step"
                    aria-label="Previous day"
                    onClick={() => step(-1)}
                  >
                    ◀
                  </button>
                  <button
                    type="button"
                    className="nfl-control-button week-button"
                    onClick={() => setPickingDay((o) => !o)}
                  >
                    <FitText>{day ? dayLabel(day) : 'TODAY'}</FitText>
                  </button>
                  <button
                    type="button"
                    className="nfl-control-button week-step"
                    aria-label="Next day"
                    onClick={() => step(1)}
                  >
                    ▶
                  </button>
                  {pickingDay && (
                    <div className="nfl-dropdown-menu week-dropdown league-day-picker">
                      <DayCalendar
                        value={day}
                        onPick={pickDay}
                        onToday={() => pickDay(null)}
                        loadEventDays={loadEventDays}
                      />
                    </div>
                  )}
                </div>
                <div className="controls-right">
                  <GamesFilter
                    teams={teams.data || []}
                    selectedTeams={selectedTeams}
                    onTeamChange={(id) =>
                      setSavedTeams(
                        selectedTeams.includes(id) ? selectedTeams.filter((x) => x !== id) : [...selectedTeams, id],
                      )
                    }
                    onSelectAllTeams={() => setSavedTeams(allTeamIds)}
                    onDeselectAllTeams={() => setSavedTeams([])}
                    games={games}
                    isShown={isShown}
                    onShowGame={(g) => showGames([g])}
                    onHideGame={(g) => hideGames([g])}
                    onShowAllGames={() => showGames(games)}
                    onHideAllGames={() => hideGames(games)}
                    counts={counts}
                    sport={lg}
                  />
                </div>
              </div>
            </div>

            <div
              className="nfl-scroll-panel"
              ref={panelRef}
              data-swap={swap}
              // an attribute, not a class: useGameFocus adds classes to this box
              // (focus-only, focus-details) that a changing className would wipe
              data-entering={entering ? '' : undefined}
            >
              {showLoader && <LoadingField className="inline-loading" />}
              {!showLoader && (
                <div className={`matchup-container ${hasOpenGame ? 'has-open' : ''}`}>
                  {!shownGames.length ? (
                    <p className="noGames">
                      {!games.length
                        ? `No ${league.label} games on ${day ? dayLabel(day) : 'this day'}.`
                        : !teamGames.length
                          ? 'No games for your selected teams on this day.'
                          : 'Every game on this day is hidden. Use FILTER to bring them back.'}
                    </p>
                  ) : (
                    sections.map((section) => {
                      const list = section.slots.flatMap((s) => s.games);
                      return (
                        <div
                          key={section.key}
                          data-section={section.key}
                          className={`game-section ${collapsed.has(section.key) ? 'collapsed' : ''}`}
                        >
                          <button
                            type="button"
                            className={`game-section-label ${section.key} ${collapsed.has(section.key) ? 'collapsed' : ''}`}
                            aria-expanded={!collapsed.has(section.key)}
                            onClick={() => toggleSection(section.key, list)}
                          >
                            <span className="game-section-name">
                              {section.key === 'pre' && day && relativeDay(dayFromKey(day)) !== 'TODAY'
                                ? relativeDay(dayFromKey(day)) || section.label
                                : section.label}
                              <span className="gold-caret" aria-hidden="true" />
                            </span>
                            <SectionCount
                              shown={list.length}
                              hidden={section.hidden}
                              simulated={list.some((g) => g.fake)}
                            />
                          </button>
                          <SlideOpen open={!collapsed.has(section.key)} className="game-section-body">
                            {/* one container per day (WED 11/11 ... TODAY), each start time inside it */}
                            {section.days.map((d) => (
                              <div key={d.key} className="game-container game-group">
                                <div className="game-group-time">
                                  <span>{d.label}</span>
                                  <DayWhen word={dayWhen(d, openGameId)} />
                                </div>
                                {d.slots.map((slot) => (
                                  <React.Fragment key={slot.key}>
                                    {/* one gold start time over the games starting at that
                                        time; every game has its own time in its info row, so
                                        it shows only STARTS IN (within the hour) */}
                                    <SlotTime slot={slot} noTime={slot.games.every((g) => g.date)} />
                                    {slot.games.map((game) => (
                                      // game-cell: one game (one cell of the grid on a wide screen)
                                      <div key={game.id} className="game-cell" data-game={game.id}>
                                        {/* like the NFL's: start time | TV network, and the
                                            temperature | wind for baseball (outdoors) */}
                                        {game.date && <GameInfoRow game={game} weather={lg === 'mlb'} />}
                                        <TeamGameCard
                                          key={game.id}
                                          lg={lg}
                                          game={game}
                                          isOpen={openGameId === game.id}
                                          onUserToggle={onUserToggle}
                                        />
                                      </div>
                                    ))}
                                  </React.Fragment>
                                ))}
                              </div>
                            ))}
                          </SlideOpen>
                        </div>
                      );
                    })
                  )}
                </div>
              )}

              {/* side-rail: beside the games on a wide screen, under them on a phone */}
              {/* SETTINGS, the only box (since Dec 14): OPTIONS, PATTERNS (the
                  longest repeating runs in the games shown), MODEL and
                  ACCOUNT inside it */}
              <div className="side-rail">
                {!showLoader && (
                  <SettingsPanel
                    patterns={day ? <PatternsPanel lg={lg} games={shownGames} embedded /> : null}
                    model={
                      day ? (
                        <ModelPanel spreadLabel={SPREAD_LABEL[lg] || 'Spread'} embedded>
                          {({ unit, filter, minOdds }) => (
                            <>
                              <ModelResults
                                games={games}
                                stake={unit}
                                filter={filter}
                                minOdds={minOdds}
                                gradeGame={graderFor(lg)}
                                lg={lg}
                                loadSeason={seasonLoaderFor(lg)}
                                period="DAY"
                                spreadLabel={SPREAD_LABEL[lg] || 'Spread'}
                                note={MODEL_NOTES[lg]}
                                parlays={lg === 'ufc' ? null : <ParlayResults lg={lg} games={games} stake={unit} />}
                              />
                            </>
                          )}
                        </ModelPanel>
                      ) : null
                    }
                  />
                )}
                {!showLoader && <LastUpdated />}
              </div>
            </div>
            <ParlayBar />
          </div>
        </div>
      </div>
    </ParlayProvider>
  );
};

export default TeamSportPage;
