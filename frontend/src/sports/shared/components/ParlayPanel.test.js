/* eslint-disable testing-library/no-node-access */
// (cards and record rows are found by their class: no roles to query them by)
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ParlayProvider } from './ParlayContext';
import ParlayBar from './ParlayBar';
import PlayerStatsPanel from './PlayerStatsPanel';
import ParlayResults from './ParlayResults';
import { hydrateParlaySet } from '../api/parlaySets';

// DATA > PARLAY's STARS / ALL PLAYERS / USER and MODEL > PARLAY RESULTS on a
// made-up NBA game, with every request stubbed

const game = {
  id: '401',
  date: '2026-12-23T00:30:00Z',
  status: { state: 'pre' },
  away: { teamId: '8', team: { abbreviation: 'DET', displayName: 'Detroit Pistons' } },
  home: { teamId: '25', team: { abbreviation: 'OKC', displayName: 'Oklahoma City Thunder' } },
};
const final = { ...game, id: '402', status: { state: 'post' } };

const P = (id, name, side) => ({ id, name, shortName: name, position: 'G', teamSide: side });
const people = [P('1', 'Star One', 'home'), P('2', 'Star Two', 'home'), P('3', 'Road Star', 'away'), P('4', 'Bench Guy', 'away'), P('5', 'Role Man', 'away')];
const pastGames = Array.from({ length: 12 }, (_, i) => ({
  id: `g${i}`,
  date: `2026-12-${String(10 - Math.floor(i / 2)).padStart(2, '0')}T00:00:00Z`,
  stats: { points: 20 + (i % 5), rebounds: 5, assists: 4 },
}));
const rawLeg = (playerId, statKey, side, line, price, p, star) => ({
  key: `${playerId}|${statKey}|${side}`,
  kind: 'prop',
  playerId,
  team: people.find((x) => x.id === playerId).teamSide,
  group: null,
  side,
  statKey,
  prop: { line, atLeast: null, over: side === 'over' ? price : -110, under: side === 'under' ? price : -110 },
  price,
  p,
  fair: p,
  ev: 0,
  star,
  rows: [{ cat: 'SEASON', text: 'Over in 8 of 10', tone: 'for' }],
});
const setFor = (g) =>
  hydrateParlaySet({
    v: 2,
    model: '1.3',
    lg: 'nba',
    gameId: g.id,
    madeAt: '2026-12-22T12:00:00Z',
    players: Object.fromEntries(people.map((x) => [x.id, { ...x, games: pastGames }])),
    legs: [
      rawLeg('1', 'pts', 'over', 21.5, -150, 0.6, 1),
      rawLeg('2', 'reb', 'under', 5.5, -140, 0.58, 2),
      rawLeg('3', 'ast', 'over', 3.5, -160, 0.61, 1),
      rawLeg('4', 'pts', 'under', 12.5, -200, 0.66, 4),
      rawLeg('5', 'reb', 'over', 4.5, -130, 0.56, 3),
    ],
    slips: { stars: ['3|ast|over', '1|pts|over', '2|reb|under', '5|reb|over'], all: ['4|pts|under', '3|ast|over', '1|pts|over', '2|reb|under'] },
  });

jest.mock('../api/parlaySets', () => {
  const actual = jest.requireActual('../api/parlaySets');
  return { ...actual, loadParlaySet: jest.fn() };
});
jest.mock('../api/gamePlayers', () => ({ getGamePlayers: jest.fn() }));
jest.mock('../api/playerProps', () => {
  const actual = jest.requireActual('../api/playerProps');
  return {
    ...actual,
    getPlayerProps: jest.fn(),
    getGameStats: jest.fn(),
    getPlayerGames: jest.fn(),
    getPlayerHistory: jest.fn(),
  };
});

const { loadParlaySet } = jest.requireMock('../api/parlaySets');
const props = jest.requireMock('../api/playerProps');
const { getGameStats } = props;
const { getGamePlayers } = jest.requireMock('../api/gamePlayers');

// (CRA resets mocks before every test)
beforeEach(() => {
  localStorage.clear();
  loadParlaySet.mockImplementation((lg, g) => Promise.resolve(setFor(g)));
  getGamePlayers.mockImplementation(() => Promise.resolve([]));
  props.getPlayerProps.mockImplementation(() => Promise.resolve(null));
  getGameStats.mockImplementation(() => Promise.resolve({}));
  props.getPlayerGames.mockImplementation(() => Promise.resolve([]));
  props.getPlayerHistory.mockImplementation(() => Promise.resolve([]));
});

const openParlay = async () => {
  render(
    <div className="nfl-data-container">
      <ParlayProvider>
        <PlayerStatsPanel lg="nba" game={game} />
        <ParlayBar />
      </ParlayProvider>
    </div>,
  );
  fireEvent.click(screen.getByRole('tab', { name: /PARLAY/ }));
  // (the last view picked comes back while the page is open: STARS here)
  fireEvent.click(screen.getByRole('tab', { name: 'STARS' }));
  await screen.findByText('4-LEG STARS PARLAY');
};

describe('DATA > PARLAY', () => {
  test('STARS by default, ALL PLAYERS from everyone, USER empty until a hold', async () => {
    await openParlay();
    const views = screen.getAllByRole('tab').filter((t) => ['STARS', 'ALL PLAYERS', 'USER'].includes(t.textContent));
    expect(views.map((t) => t.textContent)).toEqual(['STARS', 'ALL PLAYERS', 'USER']);
    expect(screen.queryByText('OVERS')).toBeNull();
    expect(screen.getByText('Road Star')).toBeInTheDocument();
    expect(screen.queryByText('Bench Guy')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'ALL PLAYERS' }));
    expect(screen.getByText('4-LEG PARLAY')).toBeInTheDocument();
    expect(screen.getByText('Bench Guy')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'USER' }));
    expect(screen.getByText(/Hold any line in the game to add it/)).toBeInTheDocument();
  });

  test('holding a leg adds it to USER (and the slip at the bottom); holding again takes it out', async () => {
    jest.useFakeTimers();
    try {
      await openParlay();
      const card = () => screen.getByText('Road Star').closest('.parlay-leg');
      const hold = () => {
        const el = card();
        fireEvent.pointerDown(el);
        act(() => {
          jest.advanceTimersByTime(1000);
        });
        fireEvent.pointerUp(el);
      };
      hold();
      expect(card().className).toMatch(/selected/);
      const user = screen.getByRole('tab', { name: /USER/ });
      expect(within(user).getByText('1')).toBeInTheDocument();
      fireEvent.click(user);
      expect(screen.getByText('1-LEG PARLAY')).toBeInTheDocument();
      expect(screen.getAllByText('Road Star').length).toBeGreaterThan(0);
      // the floating slip has it too
      expect(screen.getByText('1 leg')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: 'STARS' }));
      hold();
      expect(card().className).not.toMatch(/selected/);
      expect(within(screen.getByRole('tab', { name: /USER/ })).queryByText('1')).toBeNull();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('MODEL > PARLAY RESULTS', () => {
  test("each game's two slips and the record once they're settled", async () => {
    getGameStats.mockImplementation(() =>
      Promise.resolve({
        1: { points: 25, rebounds: 5, assists: 4 },
        2: { points: 10, rebounds: 4, assists: 1 },
        3: { points: 10, rebounds: 2, assists: 6 },
        4: { points: 8, rebounds: 2, assists: 1 },
        5: { points: 8, rebounds: 2, assists: 1 },
      }),
    );
    render(
      <div className="nfl-data-container">
        <ParlayResults lg="nba" games={[game, final]} stake={100} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: /PARLAY RESULTS/ }));
    // the finished game: STARS lost (Role Man's rebounds), ALL PLAYERS won
    await screen.findByText('LOST');
    expect(screen.getByText('WON')).toBeInTheDocument();
    const rows = screen.getAllByText(/^(STARS|ALL PLAYERS)$/).map((el) => el.closest('.prediction-record-row'));
    expect(within(rows[0]).getByText('0-1')).toBeInTheDocument();
    expect(within(rows[1]).getByText('1-0')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: /DET @ OKC/ })[1]);
    expect(screen.getAllByText('✕').length).toBeGreaterThan(0);
  });
});
