import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { restartLiveSweep } from '../../shared/utils/syncPulse';
import { resetWinChanceReveals } from '../../shared/components/WinChanceTrace';
import DayWhen from '../../shared/components/DayWhen';
import GameInfoRow from '../../shared/components/GameInfoRow';
import { dayWhen, groupByDay } from '../../shared/utils/dayGroups';
import SlotTime from '../../shared/components/SlotTime';
import NflNavbar from './NflNavbar';
import GameCard from './GameCard';
import LoadingField from '../../shared/components/LoadingField';
import usePersistentState from '../../shared/hooks/usePersistentState';
import { ParlayProvider } from '../../shared/components/ParlayContext';
import ParlayBar from '../../shared/components/ParlayBar';
import ModelResults, { prefetchSeasonGrades } from '../../shared/components/PredictionRecord';
import ParlayResults from '../../shared/components/ParlayResults';
import { graderFor, picksForGame, seasonLoaderFor } from '../../shared/api/modelGrading';
import preloadImages from '../../shared/utils/preloadImages';
import { headshotUrl } from '../../shared/api/endpoints';
import ModelPanel from '../../shared/components/ModelPanel';
import PatternsPanel from '../../shared/components/PatternsPanel';
import { dayPatternsKey, loadDayPatterns } from '../../shared/api/dayPatterns';
import { MODEL_NOTES } from '../../shared/components/modelNotes';
import SettingsPanel from '../../shared/components/SettingsPanel';
import SectionCount from '../../shared/components/SectionCount';
import SlideOpen from '../../shared/components/SlideOpen';
import LastUpdated from '../../shared/components/LastUpdated';
import useGameFocus, { teamLineColor } from '../../shared/hooks/useGameFocus';
import useSectionHold, { keepSections } from '../../shared/hooks/useSectionHold';
import useBackgroundPrefetch, { byPriority } from '../../shared/hooks/useBackgroundPrefetch';
import useEntering from '../../shared/motion/useEntering';
import { getGameSummary, getStartingQb } from '../api/nflDataService';
import { prefetchPlayerStats } from '../../shared/components/PlayerStatsPanel';
import {
  getEventLiveLines,
  getEventOdds,
  getEventPredictor,
  getTeamBettingTrends,
  getTeamPlayers,
  getTeamResultHistory,
} from '../../shared/api/bettingService';
import { getBookOdds } from '../../shared/api/sportsbookOdds';
import { loadTeamModel } from '../../shared/api/teamModels';
import { getTeamStatsTable } from '../../shared/components/TeamStatsCompare';

// What each game's BOX SCORE and LINES tabs load, for loading in the background
// (never the touchdown scorer odds: those wait until PLAYERS / TD ODDS is
// opened). In this order (see backgroundTasks): live and upcoming games'
// lines, then every finished game's box score (a finished game opens on its
// box score), then finished games' lines, then each team's season trends and
// results, which each look up the odds of every game that team has played.
const nflLinesTasks = (game) => {
  const final = game.status?.state === 'post';
  return [
    { key: `nfl:odds:${game.id}`, run: () => getEventOdds(game.id, { final }) },
    { key: `nfl:predictor:${game.id}`, run: () => getEventPredictor(game.id, { final }) },
  ];
};
const nflBoxTask = (game) => ({
  key: `nfl:summary:${game.id}`,
  run: () => getGameSummary(game.id, { final: true }),
});
const nflTeamTasks = (game) =>
  ['away', 'home'].flatMap((side) => [
    { key: `nfl:trends:${game.id}:${side}`, run: () => getTeamBettingTrends(game[side]?.teamId, game) },
    { key: `nfl:results:${game.id}:${side}`, run: () => getTeamResultHistory(game[side]?.teamId, game) },
  ]);

// With just one game live, everything it shows when opened goes first: its
// box score, its lines (with ESPN's live odds and the season results its picks
// use) and its TD ODDS players and prices. (Live odds here are ESPN's only:
// the SportsGameOdds backup waits for LINES to be opened.)
const nflLoneLiveTasks = (game) => [
  { key: `nfl:liveSummary:${game.id}`, run: () => getGameSummary(game.id, { live: true, final: false }) },
  ...nflLinesTasks(game),
  { key: `nfl:liveLines:${game.id}`, run: () => getEventLiveLines(game.id) },
  ...nflTeamTasks(game),
  { key: `nfl:tdOdds:${game.id}`, run: () => getBookOdds(game) },
  ...['away', 'home'].map((side) => ({
    key: `nfl:players:${game.id}:${side}`,
    run: () => getTeamPlayers(game[side]?.teamId, game),
  })),
];

// The list is split into FINISHED, LIVE and UPCOMING, and each part groups its
// games by day, then by the hour they start in (one time heading each: the
// 3:05 and 3:25 games share one).
const SECTIONS = [
  { key: 'post', label: 'FINISHED' },
  { key: 'in', label: 'LIVE' },
  { key: 'pre', label: 'UPCOMING' },
];
// the section a game's state puts it in
const sectionOf = (g) => (g.status?.state === 'in' || g.status?.state === 'post' ? g.status.state : 'pre');

// Which sections are collapsed only lasts while you stay on a week: every
// week (and every visit) starts from the default view.
const collapsedCookie = (season, seasonType, week) => `${season}-${seasonType}-${week}`;

const GameList = ({
  loading,
  swap,
  games,
  totalGames,
  weekGames,
  teams,
  teamsById,
  selectedTeams,
  onTeamChange,
  onSelectAll,
  onDeselectAll,
  onSelectTeams,
  calendar,
  seasons,
  season,
  currentSeason,
  seasonType,
  week,
  onSelectWeek,
  onSelectSeason,
  isTeamsMenuOpen,
  setIsTeamsMenuOpen,
  isWeekMenuOpen,
  setIsWeekMenuOpen,
  rankings,
  onGameOpened,
  lastUpdated,
}) => {
  // SET / OPEN / CLOSE buttons on one card broadcast to every card.
  const [syncCommand, setSyncCommand] = useState(null);
  const suppressNextToggleRef = useRef(false);

  // Only one game is open at a time: opening a game closes whichever was open.
  const [openGameId, setOpenGameId] = useState(null);
  // another week picked closes the open game, so coming back to its week
  // shows all its games again (set while rendering: no frame with it open)
  const weekKey = `${season}-${seasonType}-${week}`;
  const [openWeek, setOpenWeek] = useState(weekKey);
  if (openWeek !== weekKey) {
    setOpenWeek(weekKey);
    if (openGameId) setOpenGameId(null);
  }
  // the first opened game asks the page for the data only open games use
  useEffect(() => {
    if (openGameId) onGameOpened?.();
  }, [openGameId, onGameOpened]);
  const handleUserToggle = useCallback((gameId, open) => {
    setOpenGameId((prev) => (open ? gameId : prev === gameId ? null : prev));
  }, []);

  const broadcast = useCallback((type, sourceGameId, panelKey) => {
    if (type === 'close-all') setOpenGameId(null);
    setSyncCommand({ type, sourceGameId, panelKey, nonce: Date.now() + Math.random() });
  }, []);

  // FILTER > GAMES: games unchecked there are hidden, remembered across visits.
  // A game shows while it isn't hidden and one of its teams is picked (TEAMS);
  // showing one whose teams are both unpicked picks them again.
  const [hiddenIds, setHiddenIds] = usePersistentState('hiddenGames', []);
  const hiddenSet = useMemo(() => new Set(hiddenIds), [hiddenIds]);
  const pickedTeams = useMemo(() => new Set(selectedTeams), [selectedTeams]);
  const isShown = useCallback(
    (g) => !hiddenSet.has(g.id) && (pickedTeams.has(g.away?.teamId) || pickedTeams.has(g.home?.teamId)),
    [hiddenSet, pickedTeams],
  );
  const showGames = useCallback(
    (list) => {
      const ids = new Set(list.map((g) => g.id));
      setHiddenIds((prev) => prev.filter((id) => !ids.has(id)));
      const add = list
        .filter((g) => !(pickedTeams.has(g.away?.teamId) || pickedTeams.has(g.home?.teamId)))
        .flatMap((g) => [g.away?.teamId, g.home?.teamId])
        .filter(Boolean);
      if (add.length) onSelectTeams?.([...new Set([...selectedTeams, ...add])]);
    },
    [setHiddenIds, pickedTeams, selectedTeams, onSelectTeams],
  );
  const hideGames = useCallback(
    (list) => setHiddenIds((prev) => [...new Set([...prev, ...list.map((g) => g.id)])]),
    [setHiddenIds],
  );

  // Games that start together share one container, headed by the start time.
  // Hidden games drop out of the list entirely.
  const shownGames = useMemo(() => games.filter((g) => !hiddenSet.has(g.id)), [games, hiddenSet]);
  // the week's games shown (MODEL > PATTERNS)
  const patternGames = useMemo(() => (weekGames || games).filter(isShown), [weekGames, games, isShown]);

  // Only counts while that game is actually in the list (switching weeks with a
  // game open shouldn't leave the new week faded).
  const hasOpenGame = Boolean(openGameId) && shownGames.some((g) => g.id === openGameId);

  // BOX SCORE and LINES for every game shown, loaded quietly in the background
  // (see useBackgroundPrefetch). With live games on, it waits while one is open;
  // with none, it keeps going even then.
  const liveGames = shownGames.filter((g) => g.status?.state === 'in');
  const upcoming = byPriority(shownGames.filter((g) => g.status?.state === 'pre'));
  // FILTER > TEAMS and GAMES draw every team's logo: fetched ahead, while idle
  useEffect(() => {
    preloadImages([
      ...(teams || []).map((t) => t.logo),
      ...games.flatMap((g) => [g.away?.team?.logo, g.home?.team?.logo]),
    ]);
  }, [teams, games]);
  const hasLive = liveGames.length > 0;
  // Motion.scss's entrances play while a new week's (or FILTER's) games arrive
  const entering = useEntering(`${season}-${seasonType}-${week}|${shownGames.map((g) => g.id).join(',')}`);
  useBackgroundPrefetch(
    [
      ...(liveGames.length === 1 ? nflLoneLiveTasks(liveGames[0]) : []),
      // each upcoming game's starting QBs (the card's QB row, shown on opening)
      ...upcoming.flatMap((game) =>
        ['away', 'home'].map((side) => ({
          key: `nfl:startingQb:${game[side]?.teamId}:${game.season}`,
          run: () => getStartingQb(game[side]?.teamId, game.season),
        })),
      ),
      ...byPriority(shownGames.filter((g) => g.status?.state !== 'post')).flatMap(nflLinesTasks),
      // every team's season stats (one download), for upcoming games' STATS
      ...(shownGames.some((g) => g.status?.state === 'pre')
        ? [{ key: 'nfl:teamStats', run: () => getTeamStatsTable('nfl') }]
        : []),
      ...shownGames.filter((g) => g.status?.state === 'post').map(nflBoxTask),
      ...shownGames.filter((g) => g.status?.state === 'post').flatMap(nflLinesTasks),
      { key: 'nfl:teamModel', run: () => loadTeamModel('nfl') },
      // LINES waits on the sportsbook's slate (one download for the whole
      // week, kept for a while), and every game's picks, asked for together
      ...(upcoming.length ? [{ key: 'nfl:bookSlate', run: () => getBookOdds(upcoming[0]) }] : []),
      ...(shownGames.length
        ? [
            {
              key: `nfl:picks:${shownGames.map((g) => g.id).join(',')}`,
              run: () => Promise.all(shownGames.map((g) => picksForGame('nfl', g))),
            },
          ]
        : []),
      // MODEL > SEASON TO DATE
      { key: 'nfl:seasonGrades', run: () => prefetchSeasonGrades(seasonLoaderFor('nfl'), graderFor('nfl')) },
      ...byPriority(shownGames).flatMap(nflTeamTasks),
      // PLAYER STATS for the next two games to start: rosters and DraftKings'
      // player lines (about 1 MB a game, so not for every game)
      ...upcoming.slice(0, 2).map((game) => ({
        key: `nfl:playerStats:${game.id}`,
        run: () => prefetchPlayerStats('nfl', game, { logs: 0 }),
      })),
      // its ANYTIME TD list for the same two games (each team's players are a
      // big load, so not for every game)
      ...upcoming.slice(0, 2).flatMap((game) =>
        ['away', 'home'].map((side) => ({
          key: `nfl:players:${game.id}:${side}`,
          run: async () => {
            const players = await getTeamPlayers(game[side]?.teamId, game);
            // and their headshots
            preloadImages(
              Object.values(players || {})
                .flat()
                .filter(Boolean)
                .map((p) => p.headshot || headshotUrl(p.id)),
            );
          },
        })),
      ),
      // MODEL > PATTERNS, last: the longest runs in the week's games shown,
      // one game at a time, so it's usually ready when it's opened
      ...(patternGames.length
        ? [
            {
              key: `patterns:${dayPatternsKey('nfl', patternGames)}`,
              run: () => loadDayPatterns({ lg: 'nfl', games: patternGames, background: true }),
            },
          ]
        : []),
    ],
    { paused: hasLive && hasOpenGame },
  );

  // around the open game: team-coloured lines, tap outside to close, the slide
  // up to the top of the scrolling box and back (see useGameFocus)
  const cardRef = useRef(null);
  const panelRef = useRef(null);
  const openGame = hasOpenGame ? shownGames.find((g) => g.id === openGameId) : null;
  // leaving the NFL page (another sport): the scoreboards reveal their win
  // chances again next time
  useEffect(() => () => resetWinChanceReveals(), []);
  // a new week: its live games' sweep starts when they appear
  useEffect(() => restartLiveSweep(), [season, seasonType, week]);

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
    allGames: weekGames || games,
    sectionOf,
    openId: openGameId,
    settled: !focusSpace,
    panelRef,
    resetKey: weekKey,
    onRelease: (moves, keysAfter) => setSavedCollapsed(keepSections(collapsed, moves, keysAfter)),
  });

  // The user's own open / closed choice for this week (null until they make one).
  const cookieName = collapsedCookie(season, seasonType, week);
  const [savedCollapsed, setSavedCollapsed] = useState(null);
  useEffect(() => setSavedCollapsed(null), [cookieName]);

  // TEAMS / GAMES counts for the navbar, out of everyone playing this week.
  // They follow the user's choices live: teams ticked in the teams menu, and
  // games checked off in HIDE GAMES (counted as they're checked, before DONE).
  const counts = useMemo(() => {
    const week = weekGames || games;
    const visible = week.filter((g) => !hiddenSet.has(g.id));
    const selected = new Set(selectedTeams);
    const weekTeams = new Set(week.flatMap((g) => [g.away?.teamId, g.home?.teamId]).filter(Boolean));
    const shownTeams = new Set(
      visible.flatMap((g) => [g.away?.teamId, g.home?.teamId]).filter((id) => id && selected.has(id)),
    );
    const gamesShown = visible.filter((g) => selected.has(g.away?.teamId) || selected.has(g.home?.teamId)).length;
    return { teamsShown: shownTeams.size, teamsTotal: weekTeams.size, gamesShown, gamesTotal: totalGames };
  }, [weekGames, games, hiddenSet, selectedTeams, totalGames]);

  // each section with its shown games and how many of its games the FILTER
  // hides (by game or by team), out of the whole week's
  const sections = useMemo(() => {
    const inSection = (key) => (g) => placeOf(g) === key;
    const week = weekGames || games;
    return SECTIONS.map((section) => {
      const shown = shownGames.filter(inSection(section.key));
      const days = groupByDay(shown, { byHour: true });
      const hidden = week.filter(inSection(section.key)).length - shown.length;
      return { ...section, days, slots: days.flatMap((d) => d.slots), hidden };
    }).filter((section) => section.slots.length > 0 || section.hidden > 0);
  }, [shownGames, weekGames, games, placeOf]);

  // Until the user opens or closes a section themselves, only one is open: LIVE
  // when games are on, otherwise UPCOMING, otherwise FINISHED.
  const defaultCollapsed = useMemo(() => {
    const keys = sections.map((s) => s.key);
    // live games: only LIVE open; otherwise UPCOMING, else FINISHED
    const open = keys.includes('in') ? ['in'] : keys.includes('pre') ? ['pre'] : ['post'];
    return new Set(keys.filter((k) => !open.includes(k)));
  }, [sections]);
  const collapsed = savedCollapsed || defaultCollapsed;

  const toggleSection = useCallback(
    (key, sectionGames) => {
      const next = new Set(collapsed);
      if (next.has(key)) {
        next.delete(key);
        // LIVE opening: its games sweep now, and every few seconds from now
        if (key === 'in') restartLiveSweep();
      } else next.add(key);
      setSavedCollapsed(next);
      // remembered for this week, "none" when everything is open
      // collapsing the section that holds the open game closes that game
      if (sectionGames.some((g) => g.id === openGameId)) setOpenGameId(null);
    },
    [collapsed, openGameId],
  );

  // A tap that only closes a navbar menu shouldn't also open a game card.
  const handleOutsideClose = useCallback(() => {
    suppressNextToggleRef.current = true;
    setTimeout(() => {
      suppressNextToggleRef.current = false;
    }, 400);
  }, []);

  return (
    <ParlayProvider>
      {/* game-focus: while a game is open everything else in the list fades away
          (keeping its space, so nothing moves) to show the team-coloured lines */}
      <div
        ref={cardRef}
        className={`matchup-card fade-in ${hasOpenGame ? 'game-focus' : ''} ${focusSpace ? 'focus-space' : ''}`}
      >
        <NflNavbar
          teams={teams}
          selectedTeams={selectedTeams}
          onTeamChange={onTeamChange}
          onSelectAll={onSelectAll}
          onDeselectAll={onDeselectAll}
          calendar={calendar}
          seasons={seasons}
          season={season}
          seasonType={seasonType}
          week={week}
          onSelectWeek={onSelectWeek}
          onSelectSeason={onSelectSeason}
          isTeamsMenuOpen={isTeamsMenuOpen}
          setIsTeamsMenuOpen={setIsTeamsMenuOpen}
          isWeekMenuOpen={isWeekMenuOpen}
          setIsWeekMenuOpen={setIsWeekMenuOpen}
          onOutsideClose={handleOutsideClose}
          counts={counts}
          games={weekGames || games}
          isShown={isShown}
          onShowGames={showGames}
          onHideGames={hideGames}
        />

        {/* everything under the pinned header scrolls inside this faint box, so
            what scrolls up is cut off cleanly at its top edge; while a game is
            open it stops scrolling (see game focus below) */}
        <div
          className="nfl-scroll-panel"
          ref={panelRef}
          data-swap={swap}
          // an attribute, not a class: useGameFocus adds classes to this box
          // (focus-only, focus-details) that a changing className would wipe
          data-entering={entering ? '' : undefined}
        >
          <div className={`matchup-container ${hasOpenGame ? 'has-open' : ''}`}>
            {loading ? (
              <LoadingField className="inline-loading" />
            ) : shownGames.length === 0 ? (
              <p className="noGames">
                {totalGames === 0
                  ? 'No games are scheduled for this week.'
                  : games.length === 0
                    ? 'No games for your selected teams this week.'
                    : 'Every game this week is hidden. Use FILTER to bring them back.'}
              </p>
            ) : (
              sections.map((section) => (
                // the gold box holds the heading and, when open, that section's games
                <div
                  key={section.key}
                  data-section={section.key}
                  className={`game-section ${collapsed.has(section.key) ? 'collapsed' : ''}`}
                >
                  <button
                    type="button"
                    className={`game-section-label ${section.key} ${collapsed.has(section.key) ? 'collapsed' : ''}`}
                    aria-expanded={!collapsed.has(section.key)}
                    onClick={() =>
                      toggleSection(
                        section.key,
                        section.slots.flatMap((slot) => slot.games),
                      )
                    }
                  >
                    {/* the name sits dead centre with its arrow just off its right side;
                      the game count is pinned to the far right */}
                    <span className="game-section-name">
                      {section.label}
                      <span className="gold-caret" aria-hidden="true" />
                    </span>
                    <SectionCount
                      shown={section.slots.reduce((n, slot) => n + slot.games.length, 0)}
                      hidden={section.hidden}
                      simulated={section.slots.some((slot) => slot.games.some((g) => g.fake))}
                    />
                  </button>
                  <SlideOpen open={!collapsed.has(section.key)} className="game-section-body">
                    {/* one container per day (SUN 11/15 ... TODAY), each start hour inside it */}
                    {section.days.map((day) => (
                      <div key={day.key} className="game-container game-group">
                        <div className="game-group-time">
                          <span>{day.label}</span>
                          <DayWhen word={dayWhen(day, openGameId)} />
                        </div>
                        {day.slots.map((slot) => (
                          <React.Fragment key={slot.key}>
                            {/* one gold start time over the games starting in that hour;
                                every game has its own time in its info row, so it
                                shows only STARTS IN (within the hour) */}
                            <SlotTime
                              slot={slot}
                              noTime={slot.games.every((g) => g.date)}
                            />
                            {slot.games.map((game) => (
                              // game-cell: one game (one cell of the grid on a wide screen)
                              <div key={game.id} className="game-cell" data-game={game.id}>
                                {game.date && (
                                  // every game (finished too, Dec 14): start time | TV
                                  // network on the left, temperature | wind on the right
                                  <GameInfoRow game={game} weather />
                                )}
                                <GameCard
                                  key={game.id}
                                  game={game}
                                  teamsById={teamsById}
                                  season={season}
                                  currentSeason={currentSeason}
                                  rankings={rankings}
                                  syncCommand={syncCommand}
                                  onBroadcast={broadcast}
                                  suppressNextToggleRef={suppressNextToggleRef}
                                  isOpen={openGameId === game.id}
                                  onUserToggle={handleUserToggle}
                                />
                              </div>
                            ))}
                          </React.Fragment>
                        ))}
                      </div>
                    ))}
                  </SlideOpen>
                </div>
              ))
            )}
          </div>

          {/* side-rail: beside the games on a wide screen, under them on a phone */}
          {/* SETTINGS, the only box (since Dec 14): OPTIONS, PATTERNS (the
              longest repeating runs in the week's games shown), MODEL and
              ACCOUNT inside it */}
          <div className="side-rail">
            {!loading && (
              <SettingsPanel
                patterns={<PatternsPanel lg="nfl" games={patternGames} embedded />}
                model={
                  <ModelPanel embedded>
                    {({ unit, filter, minOdds }) => (
                      <ModelResults
                        games={weekGames || games}
                        stake={unit}
                        filter={filter}
                        minOdds={minOdds}
                        note={MODEL_NOTES.nfl}
                        parlays={<ParlayResults lg="nfl" games={weekGames || games} stake={unit} />}
                      />
                    )}
                  </ModelPanel>
                }
              />
            )}
            {!loading && <LastUpdated />}
          </div>
        </div>
        <ParlayBar />
      </div>
    </ParlayProvider>
  );
};

export default GameList;
