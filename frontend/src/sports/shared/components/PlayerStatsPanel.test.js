// PLAYER STATS > PLAYERS with ANYTIME TD picked (NFL): switching players
// once left every earlier player's THIS SEASON / LAST SEASON box on the page
// (the TD card and the season rows shared a React key).
import React from 'react';
import { render, fireEvent, screen, waitFor } from '@testing-library/react';
import PlayerStatsPanel from './PlayerStatsPanel';

const PLAYERS = [
  { id: '11', name: 'Al Wide', shortName: 'A. Wide', position: 'WR', teamSide: 'away' },
  { id: '12', name: 'Bo Full', shortName: 'B. Full', position: 'FB', teamSide: 'away' },
  { id: '13', name: 'Cy Tight', shortName: 'C. Tight', position: 'TE', teamSide: 'away' },
  { id: '14', name: 'Di Run', shortName: 'D. Run', position: 'RB', teamSide: 'home' },
];
jest.mock('../api/gamePlayers', () => ({ getGamePlayers: async () => PLAYERS }));
jest.mock('../api/playerProps', () => {
  const actual = jest.requireActual('../api/playerProps');
  const game = (season, i) => ({
    id: `${season}${i}`,
    season,
    date: `${season}-10-${10 + i}T17:00Z`,
    opp: 'vs X',
    stats: { receptions: 3, receivingYards: 30, rushingAttempts: 2, rushingYards: 8, receivingTargets: 4 },
  });
  return {
    ...actual,
    getPlayerProps: async () => ({}),
    getGameStats: async () => ({}),
    getPlayerHistory: async () => [1, 2, 3].map((i) => game(2026, i)).concat([1, 2].map((i) => game(2025, i))),
    getPlayerGames: async () => [1, 2, 3].map((i) => game(2026, i)),
  };
});

const GAME = {
  id: '999',
  season: 2026,
  date: '2026-12-20T18:00Z',
  status: { state: 'pre' },
  away: { teamId: '25', team: { abbreviation: 'SF', id: '25' } },
  home: { teamId: '24', team: { abbreviation: 'LAC', id: '24' } },
};
const EXTRA = {
  key: 'td',
  label: 'ANYTIME TD',
  fits: () => true,
  price: () => null,
  all: () => <div>tds</div>,
  // as Betting.js does: the TD card keyed by the player's id
  player: (player) => (
    <div key={player.id} data-testid="td-card">
      {player.name}
    </div>
  ),
};

it('keeps one season box while switching players on ANYTIME TD', async () => {
  render(<PlayerStatsPanel lg="nfl" game={GAME} extra={EXTRA} />);
  fireEvent.click(screen.getByRole('tab', { name: /PLAYERS/ }));
  const playerSelect = await screen.findByLabelText('Player');
  const boxes = () => screen.queryAllByText('THIS SEASON').length;
  await waitFor(() => expect(boxes()).toBe(1));
  expect(screen.getByLabelText('Stat')).toHaveValue('td');
  const counts = [];
  for (const id of ['12', '13', '14', '11', '12']) {
    fireEvent.change(playerSelect, { target: { value: id } });
    // eslint-disable-next-line no-await-in-loop
    await screen.findByText('LAST SEASON');
    // eslint-disable-next-line no-await-in-loop
    await waitFor(() => expect(screen.getByTestId('td-card')).toHaveTextContent(PLAYERS.find((p) => p.id === id).name));
    counts.push(boxes());
  }
  expect(counts).toEqual([1, 1, 1, 1, 1]);
});
