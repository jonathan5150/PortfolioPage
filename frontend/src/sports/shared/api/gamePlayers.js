// Both teams' players for a game, each with teamSide ('away' / 'home'): the
// NFL's QBs, RBs, WRs and TEs who aren't ruled out (bettingService), every
// other sport's whole roster. PLAYER STATS lists them.
import { getGameSkillPlayers } from './bettingService';
import { getLeagueRoster } from '../league/leagueApi';

export const getGamePlayers = async (lg, game) => {
  if (lg === 'nfl') return getGameSkillPlayers(game);
  const load = (side) =>
    getLeagueRoster(lg, game[side]?.teamId)
      .then((roster) => roster.map((p) => ({ ...p, teamSide: side })))
      .catch(() => []);
  const [away, home] = await Promise.all([load('away'), load('home')]);
  return [...away, ...home];
};
