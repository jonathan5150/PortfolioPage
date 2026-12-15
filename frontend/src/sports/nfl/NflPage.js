import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SHOW_SCOREBOARDS_DEFAULT } from '../shared/utils/scoreboards';
import { typingInOverlay } from '../shared/utils/overlay';
import '../shared/styles/sports.scss';
import LoadingField from '../shared/components/LoadingField';
import useSwapPhase, { useHeld } from '../shared/hooks/useSwapPhase';
import GameList from './components/GameList';
import usePersistentState, { readPreference } from '../shared/hooks/usePersistentState';
import { getTeams, getScoreboard, getTeamRankings, getGameSummary } from './api/nflDataService';
import { weekAfterFinished } from './api/currentWeek';
import { isLiveStatus } from '../shared/api/espnParsers';
import { getEventOdds } from '../shared/api/bettingService';
import { preloadOdds } from '../shared/utils/preloadOdds';
import { useFakeLiveGames } from '../shared/fakeLive/useFakeLive';

// the moneylines the team cells show before kickoff, fetched during the loading
// screen; every live game's summary too (its win chances, the fill behind the
// score rows a live game always shows), and with SETTINGS > SHOW SCOREBOARDS
// on every finished game's, so the scoreboards appear complete with the games
// (with it off those are still fetched, in the background, so a game opens
// with its fill already there)
const summaryFor = (e) => ({
  key: `nflsummary:${e.id}`,
  load: () => getGameSummary(e.id, { live: e.status.state === 'in', final: e.status.state === 'post' }),
});
const preloadWeekOdds = (events) => {
  const odds = preloadOdds(
    (events || [])
      .filter((e) => e.status?.state === 'pre')
      .map((e) => ({ key: `nfl:${e.id}`, load: () => getEventOdds(e.id) })),
  );
  const live = preloadOdds((events || []).filter((e) => e.status?.state === 'in').map(summaryFor));
  const finished = preloadOdds((events || []).filter((e) => e.status?.state === 'post').map(summaryFor));
  return Promise.all([odds, live, readPreference('showScoreboards', SHOW_SCOREBOARDS_DEFAULT) ? finished : null]);
};

// live: every 5 s (Dec 14; ESPN's feeds take a new play 5-10 s apart, and the
// edge proxy keeps a copy 5 s)
const LIVE_POLL_MS = 5000;
const PREGAME_POLL_MS = 30000;
const SEASONS_BACK = 6;

// How often to refresh the scoreboard: fast while games are live, slower when a
// kickoff is close, and not at all otherwise.
export const getPollInterval = (events, now = Date.now()) => {
  if (events.some((e) => isLiveStatus(e.status))) return LIVE_POLL_MS;
  const kickoffSoon = events.some((e) => {
    if (e.status.state !== 'pre' || !e.date) return false;
    const kickoff = new Date(e.date).getTime();
    return kickoff - now < 20 * 60 * 1000 && now - kickoff < 4 * 60 * 60 * 1000;
  });
  return kickoffSoon ? PREGAME_POLL_MS : null;
};

// Fallback team list built from the week's games (used if the teams endpoint fails).
export const teamsFromEvents = (events) => {
  const byId = new Map();
  events.forEach((e) =>
    [e.away?.team, e.home?.team].forEach((t) => {
      if (t?.id && !byId.has(t.id)) byId.set(t.id, t);
    }),
  );
  return [...byId.values()].sort((a, b) => a.abbreviation.localeCompare(b.abbreviation));
};

export const LoadingFootball = () => <LoadingField />;

function NFLData() {
  const [teams, setTeams] = useState([]);
  const [currentSeason, setCurrentSeason] = useState(null);
  const [selection, setSelection] = useState(null); // { season, seasonType, week }
  const [scoreboard, setScoreboard] = useState({ events: [], calendar: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [rankings, setRankings] = useState(null);
  const [rankingsWanted, setRankingsWanted] = useState(false);
  const [isTeamsMenuOpen, setIsTeamsMenuOpen] = useState(false);
  const [isWeekMenuOpen, setIsWeekMenuOpen] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(null);

  // null = "never chosen" -> show every team
  const [savedSelectedTeams, setSavedSelectedTeams] = usePersistentState('selectedTeams', null);
  const selectedTeams = useMemo(
    () => (Array.isArray(savedSelectedTeams) ? savedSelectedTeams : teams.map((t) => t.id)),
    [savedSelectedTeams, teams],
  );

  const selectionRef = useRef(selection);
  selectionRef.current = selection;

  // Mobile browsers: keep full-height layout correct when the URL bar shows/hides.
  useEffect(() => {
    // (not while typing in the Claude chat: the phone keyboard opening there
    // mustn't shrink the page)
    const update = () => {
      if (typingInOverlay()) return;
      document.documentElement.style.setProperty('--vh', `${window.innerHeight * 0.01}px`);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Initial load: teams + the current week's scoreboard.
  useEffect(() => {
    let active = true;

    (async () => {
      try {
        let [teamsResult, board] = await Promise.all([
          getTeams().catch((err) => {
            console.warn('Team list unavailable, using teams from the scoreboard:', err);
            return null;
          }),
          getScoreboard(),
        ]);
        if (!active) return;
        // ESPN's current week until midweek; once it's played out, the next
        // week's games instead (see currentWeek.js)
        const nextWeek = weekAfterFinished(board);
        if (nextWeek) {
          const upcoming = await getScoreboard(nextWeek).catch(() => null);
          if (!active) return;
          if (upcoming?.events?.length) {
            board = { ...upcoming, calendar: upcoming.calendar.length ? upcoming.calendar : board.calendar };
          }
        }
        await preloadWeekOdds(board.events);
        if (!active) return;
        setTeams(teamsResult?.length ? teamsResult : teamsFromEvents(board.events));
        setScoreboard(board);
        setCurrentSeason(board.season);
        setSelection({ season: board.season, seasonType: board.seasonType, week: board.week });
        setLastUpdated(new Date());
      } catch (err) {
        console.error('Failed to load NFL data:', err);
        if (active) setError('Could not reach the NFL data service. Please try again in a moment.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, []);

  // Load the scoreboard whenever the user picks a different week/season.
  const loadScoreboard = useCallback(async (sel, { live = false } = {}) => {
    const board = await getScoreboard(sel, { live });
    // a newly picked week keeps the loading screen up until its odds are in
    if (!live) await preloadWeekOdds(board.events);
    // ignore responses for a week the user already navigated away from
    const current = selectionRef.current;
    if (
      current &&
      (current.season !== sel.season || current.seasonType !== sel.seasonType || current.week !== sel.week)
    ) {
      return;
    }
    setScoreboard((prev) => ({ ...board, calendar: board.calendar.length ? board.calendar : prev.calendar }));
    setLastUpdated(new Date());
  }, []);

  const isFirstSelection = useRef(true);
  useEffect(() => {
    if (!selection) return;
    if (isFirstSelection.current) {
      isFirstSelection.current = false; // initial board already loaded
      return;
    }
    setLoading(true);
    loadScoreboard(selection)
      .catch((err) => {
        console.error('Failed to load week:', err);
        setScoreboard((prev) => ({ ...prev, events: [] }));
      })
      .finally(() => setLoading(false));
  }, [selection, loadScoreboard]);

  // another week: the old week's games fade out to the loading screen (and
  // stay while they do, even if the new week is already in), then the new
  // week's fade in
  const swap = useSwapPhase(loading);
  const realWeekEvents = useHeld(scoreboard.events, swap === 'out');
  // SETTINGS > FAKE LIVE GAME: one of the week's games played as a made-up
  // live game (the list as it is while that's off)
  const weekEvents = useFakeLiveGames('nfl', realWeekEvents);
  const shownTeams = useCallback(
    (g) => selectedTeams.includes(g.away?.teamId) || selectedTeams.includes(g.home?.teamId),
    [selectedTeams],
  );
  const visibleGames = useMemo(() => weekEvents.filter(shownTeams), [weekEvents, shownTeams]);

  // Live updates: poll only while games you're viewing are really on (not the
  // fake one); pause when the tab is hidden.
  const pollInterval = useMemo(() => getPollInterval(realWeekEvents.filter(shownTeams)), [realWeekEvents, shownTeams]);

  useEffect(() => {
    if (!pollInterval || !selection) return undefined;

    const tick = () => {
      if (document.visibilityState === 'hidden') return;
      loadScoreboard(selection, { live: true }).catch((err) => console.warn('Live refresh failed:', err));
    };

    const id = setInterval(tick, pollInterval);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [pollInterval, selection, loadScoreboard]);

  // Team rankings for the season being viewed (shared by every card).
  const rankingsSeason = selection?.season;
  useEffect(() => {
    if (!rankingsSeason || !teams.length || !rankingsWanted) return undefined;
    let active = true;
    setRankings(null);
    getTeamRankings(rankingsSeason, teams)
      .then((r) => active && setRankings(r))
      .catch((err) => {
        console.warn('Team rankings unavailable:', err);
        if (active) setRankings({ error: true });
      });
    return () => {
      active = false;
    };
  }, [rankingsSeason, teams, rankingsWanted]);

  const teamsById = useMemo(() => Object.fromEntries(teams.map((t) => [t.id, t])), [teams]);

  const seasons = useMemo(() => {
    if (!currentSeason) return [];
    return Array.from({ length: SEASONS_BACK + 1 }, (_, i) => currentSeason - i);
  }, [currentSeason]);

  const handleTeamChange = (teamId) => {
    setSavedSelectedTeams((prev) => {
      const base = Array.isArray(prev) ? prev : teams.map((t) => t.id);
      return base.includes(teamId) ? base.filter((id) => id !== teamId) : [...base, teamId];
    });
  };

  const handleSelectWeek = (seasonType, week) => setSelection((prev) => ({ ...prev, seasonType, week }));

  const handleSelectSeason = (season) => setSelection({ season, seasonType: 2, week: 1 });

  if (error) {
    return (
      <div className="nfl-data-container">
        <p className="noGames">{error}</p>
      </div>
    );
  }

  return (
    // pinned-layout: the header stays put and the games scroll in their own box (GameList)
    <div
      className={`nfl-data-container ${loading && !selection ? 'loading-background' : ''} ${selection ? 'pinned-layout' : ''}`}
    >
      {!selection ? (
        <LoadingFootball />
      ) : (
        <GameList
          loading={swap === 'loader'}
          swap={swap}
          games={visibleGames}
          totalGames={weekEvents.length}
          weekGames={weekEvents}
          teams={teams}
          teamsById={teamsById}
          selectedTeams={selectedTeams}
          onTeamChange={handleTeamChange}
          onSelectAll={() => setSavedSelectedTeams(teams.map((t) => t.id))}
          onDeselectAll={() => setSavedSelectedTeams([])}
          onSelectTeams={(ids) => setSavedSelectedTeams(ids)}
          calendar={scoreboard.calendar}
          seasons={seasons}
          season={selection.season}
          currentSeason={currentSeason}
          seasonType={selection.seasonType}
          week={selection.week}
          onSelectWeek={handleSelectWeek}
          onSelectSeason={handleSelectSeason}
          isTeamsMenuOpen={isTeamsMenuOpen}
          setIsTeamsMenuOpen={setIsTeamsMenuOpen}
          isWeekMenuOpen={isWeekMenuOpen}
          setIsWeekMenuOpen={setIsWeekMenuOpen}
          rankings={rankings}
          onGameOpened={() => setRankingsWanted(true)}
          hasLiveGames={pollInterval === LIVE_POLL_MS}
          lastUpdated={lastUpdated}
        />
      )}
    </div>
  );
}

export default NFLData;
