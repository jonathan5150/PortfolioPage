import { useEffect, useState } from 'react';
import { whenStill } from '../../shared/utils/motionGate';
import { getGameSummary } from '../api/nflDataService';
import { peekGameSummary } from '../../shared/api/espnService';
import { peekOdds } from '../../shared/utils/preloadOdds';

// every 8 s while live (the summary is large; the scoreboard, every 5 s, often
// brings the latest play first)
const LIVE_SUMMARY_POLL_MS = 8000;

// Loads the ESPN game summary (box score) for a game while `enabled`.
// Live games keep refreshing (every pollMs, and whenever the score or quarter
// changes); final games are fetched once.
//
// SETTINGS > FAKE LIVE GAME: for the fake game, the real game's summary (its
// box score) is loaded as the real game is, with the fake game's win chances,
// scoring plays and latest play over it (fakeLive/fakeLiveSim.js).
const useGameSummary = (fakeOrReal, enabled, pollMs = LIVE_SUMMARY_POLL_MS) => {
  const fake = fakeOrReal.fake || null;
  const game = fake ? fake.real : fakeOrReal;
  const isLive = game.status.state === 'in';
  const isPre = game.status.state === 'pre';
  const isFinal = game.status.state === 'post';
  // a finished game's box score that's already loaded (in the background, say)
  // shows straight away, with no loading message
  const [state, setState] = useState(() => ({
    // (or one loaded with the page, NflPage's preload)
    data: peekOdds(`nflsummary:${game.id}`) || (isFinal ? peekGameSummary(game.id) || null : null),
    error: null,
    loading: false,
  }));
  // When the scoreboard poll shows the score/quarter changed, refresh immediately.
  const scoreKey = `${game.status.state}|${game.status.period}|${game.away?.score}|${game.home?.score}`;

  useEffect(() => {
    if (!enabled || isPre) return undefined;
    let active = true;

    const load = async (live) => {
      try {
        const data = await getGameSummary(game.id, { live, final: isFinal });
        // drawn once any game sliding open or closed has come to rest (motionGate)
        whenStill(() => {
          if (active) setState({ data, error: null, loading: false });
        });
      } catch (error) {
        console.warn(`Box score unavailable for game ${game.id}:`, error);
        if (active) setState((prev) => ({ data: prev.data, error, loading: false }));
      }
    };

    setState((prev) => ({ ...prev, loading: !prev.data }));
    load(isLive);

    if (!isLive)
      return () => {
        active = false;
      };

    const id = setInterval(() => {
      if (document.visibilityState !== 'hidden') load(true);
    }, pollMs);

    return () => {
      active = false;
      clearInterval(id);
    };
  }, [enabled, isPre, isLive, isFinal, game.id, scoreKey, pollMs]);

  // the fake game: the real summary (if any) with the fake one's plays over it
  if (fake) return { data: { ...(state.data || {}), ...fake.summary }, error: null, loading: false };
  // fetched with the page (or in the background after it, NflPage) since this
  // card appeared: shown until its own load lands
  if (!state.data && enabled) {
    const ready = peekOdds(`nflsummary:${game.id}`);
    if (ready) return { ...state, data: ready, loading: false };
  }
  return state;
};

export default useGameSummary;
