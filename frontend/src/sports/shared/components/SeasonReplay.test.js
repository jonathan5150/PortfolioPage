import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import SeasonReplay from './SeasonReplay';

jest.mock('../api/http', () => ({ ...jest.requireActual('../api/http'), fetchJson: jest.fn() }));
const { fetchJson } = jest.requireMock('../api/http');

const file = {
  model: '1.5',
  leagues: { nba: { games: 3, from: '2026-10-20T19:00Z', to: '2026-12-22T19:00Z', markets: { winner: [[150, 'W'], [-400, 'W'], [-110, 'L']], total: [[-110, 'P'], [100, 'W']] } } },
};
const MARKETS = [{ key: 'winner', label: 'Moneyline' }, { key: 'spread', label: 'Spread' }, { key: 'total', label: 'O/U' }];
beforeEach(() => fetchJson.mockImplementation(() => Promise.resolve(file)));

test('the replay adds up at the unit and always says it is one', async () => {
  render(<SeasonReplay lg="nba" markets={MARKETS} stake={100} />);
  expect(await screen.findByText(/MODEL 1.5 REPLAYED · 3 GAMES/)).toBeInTheDocument();
  expect(screen.getByText('2-1')).toBeInTheDocument();
  expect(screen.getByText('+$75.00')).toBeInTheDocument(); // +150, +25, -100
  expect(screen.getByText('+$100.00')).toBeInTheDocument();
  expect(screen.getByText('+$175.00')).toBeInTheDocument();
  expect(screen.getByText(/A replay, not a track record/)).toBeInTheDocument();
  expect(screen.queryByText('Spread')).toBeNull();
});

test('the MARKET and ML LIMIT filters apply; nothing for a sport it lacks', async () => {
  const { rerender, container } = render(<SeasonReplay lg="nba" markets={MARKETS} stake={100} filter="winner" minOdds={-300} />);
  expect(await screen.findByText('1-1')).toBeInTheDocument();
  expect(screen.queryByText('Total')).toBeNull();
  rerender(<SeasonReplay lg="mlb" markets={MARKETS} stake={100} />);
  await waitFor(() => expect(container).toBeEmptyDOMElement());
});
