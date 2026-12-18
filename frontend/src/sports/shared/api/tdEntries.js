import { getRecentGames, getGameSkillPlayers, TD_SHOWN } from './bettingService';
import { playerMarketsFor } from './sportsbookOdds';
import { pickPlayer, impliedTeamPoints, newToTeam } from './picks';
import { tdAngles } from './parlay';

// The NFL's anytime touchdown players for a game (TDs: ALL, TD PARLAY and
// LONGSHOTS), shared by the page (Betting.js TdScorers) and the model-picks
// job, which makes TD PARLAY and LONGSHOTS once for everyone (parlaySets.js).

// the season-leader lists the picks come from (picks.js buildPlayerPicks)
export const TD_FROM = ['qb', 'rb', 'wr'];

const tdPriceOf = (bookOdds, name) => playerMarketsFor(bookOdds, name)?.anytimeTd?.yes?.price ?? null;

// Everyone else on either roster DraftKings prices to score: the lists come
// from each team's season leaders, which miss anyone new to the team (J.K.
// Dobbins, just signed by the Jaguars, scored in his first game with them
// unlisted). -> pickPlayer results
export const loadTdExtras = async ({ game, playerPicks, bookOdds, rankings, odds }) => {
  const priced = Object.keys(bookOdds?.players || {}).length > 0;
  if (!priced || !playerPicks) return [];
  const loaded = new Set(TD_FROM.flatMap((key) => (playerPicks[key] || []).map((p) => String(p.player.id))));
  const roster = await getGameSkillPlayers(game);
  const missing = roster.filter((p) => !loaded.has(String(p.id)) && tdPriceOf(bookOdds, p.name) !== null);
  const picked = await Promise.all(
    missing.map(async (p) => {
      const other = p.teamSide === 'away' ? 'home' : 'away';
      const games = await getRecentGames(p.id, game).catch(() => []);
      return pickPlayer({
        player: { ...p, games },
        position: p.position,
        season: game.season,
        oppId: game[other]?.teamId,
        oppAbbr: game[other]?.team?.abbreviation,
        bookOdds,
        rankings,
        teamPoints: impliedTeamPoints(odds, p.teamSide),
      });
    }),
  );
  return picked.filter(Boolean);
};

// why he might score beyond his rate (parlay.js tdAngles): a revenge game, a
// big scorer last season gone dry, no touchdown yet though his price expects
// one, yards without touchdowns, his workload, his games against them, the
// points his team is expected to score, the defense (rankings: 1 = allows the
// most points)
export const tdAnglesOf = (entry, game, all) => {
  const { pick, player } = entry;
  const c = pick.context || {};
  const side = player.teamSide;
  const opp = game[side === 'away' ? 'home' : 'away']?.team?.abbreviation;
  const thisSeason = (p) =>
    (p.player.games || []).filter((g) => Number(g.season) === Number(game.season) && !g.isPreseason && g.stats).length;
  const teamGames = Math.max(0, ...all.filter((e) => e.player.teamSide === side).map((e) => thisSeason(e.pick)));
  return tdAngles({
    games: player.games,
    season: game.season,
    position: pick.position || player.position,
    oppAbbr: opp,
    teamGames,
    teamPoints: c.teamPoints || null,
    normPoints: c.leagueTeamPoints || 22.5,
    defense: c.defRank && c.teamCount ? { most: c.teamCount + 1 - c.defRank, of: c.teamCount, what: 'points' } : null,
    price: entry.price,
  });
};

const byPrice = (a, b) => (a.price ?? Infinity) - (b.price ?? Infinity) || a.player.name.localeCompare(b.player.name);

// The game's TD entries, shortest price first: [{ key, player, price,
// history, isNew, pick, angles }]. Once DraftKings has TD prices for the game
// only priced players (everyone with one); with none, each team's top QB, 2
// RBs and 5 WR/TEs.
export const tdEntriesOf = ({ game, playerPicks, bookOdds, extras = [], teamSide = 'all' }) => {
  if (!playerPicks) return [];
  const priced = Object.keys(bookOdds?.players || {}).length > 0;
  const seen = new Set();
  return TD_FROM.flatMap((key) =>
    ['away', 'home'].flatMap((side) =>
      (playerPicks[key] || [])
        .filter((p) => p.player.teamSide === side)
        .filter((p) => !priced || (p.td.price !== null && p.td.price !== undefined))
        .slice(0, priced ? Infinity : (TD_SHOWN[key] ?? Infinity)),
    ),
  )
    .concat((extras || []).filter(Boolean))
    .filter((p) => teamSide === 'all' || p.player.teamSide === teamSide)
    .map((p) => ({
      key: `${p.player.teamSide}-${p.player.id}`,
      player: p.player,
      price: p.td.price,
      history: p.tdSeason,
      isNew: newToTeam(p.player.games, game[p.player.teamSide]?.team?.abbreviation),
      pick: p,
    }))
    .map((e, _, all) => ({ ...e, angles: tdAnglesOf(e, game, all) }))
    .filter((e) => {
      if (seen.has(e.key)) return false;
      seen.add(e.key);
      return true;
    })
    .sort(byPrice);
};
