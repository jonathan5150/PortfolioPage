import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import Parlay from './Parlay';

// legs best first; a has two lines. Four -110s pay about +1200
const leg = (key, playerId, team, price, p) => ({ key, playerId, team, price, p });
const ranked = [
  leg('a|pts|over', 'a', 'home', -110, 0.66),
  leg('b|reb|under', 'b', 'home', -120, 0.64),
  leg('a|ast|over', 'a', 'home', -105, 0.63),
  leg('c|pts|under', 'c', 'away', 100, 0.61),
  leg('d|reb|over', 'd', 'away', -115, 0.6),
  leg('e|pts|over', 'e', 'away', -110, 0.58),
  leg('f|pts|over', 'f', 'away', 120, 0.5),
];

const legsShown = () => screen.getAllByTestId('leg').map((el) => el.dataset.key);

const renderSlip = (props = {}) =>
  render(
    <Parlay
      storeKey={`test-${Math.random()}`}
      ranked={ranked}
      result={() => null}
      renderLeg={(leg, { n, actions }) => (
        <div key={leg.key} data-testid="leg" data-key={leg.key}>
          LEG {n}
          {actions}
        </div>
      )}
      {...props}
    />,
  );

describe('Parlay slip', () => {
  test('opens at 4 legs and +1000, one leg a player', () => {
    renderSlip();
    // -110, -120, +100, -115: 1.909 x 1.833 x 2 x 1.870 = 13.09 -> +1209
    expect(legsShown()).toEqual(['a|pts|over', 'b|reb|under', 'c|pts|under', 'd|reb|over']);
    expect(screen.getByText('4-LEG PARLAY')).toBeInTheDocument();
    expect(screen.getByText('+1209')).toBeInTheDocument();
    expect(screen.queryByText(/ IN$/)).toBeNull();
  });

  test('+ adds, SWAP replaces, ✕ only while it stays at 4 legs and +1000', () => {
    renderSlip();
    // at 4 legs nothing can come out
    screen.getAllByLabelText('Remove this leg').forEach((b) => expect(b).toBeDisabled());
    fireEvent.click(screen.getByLabelText('Add the next best leg'));
    expect(legsShown()).toEqual(['a|pts|over', 'b|reb|under', 'c|pts|under', 'd|reb|over', 'e|pts|over']);
    // swap b: the next best not on the slip that keeps +1000 is f
    fireEvent.click(screen.getAllByText('SWAP')[1]);
    expect(legsShown()).toEqual(['a|pts|over', 'f|pts|over', 'c|pts|under', 'd|reb|over', 'e|pts|over']);
    // take out a: still 4 legs and over +1000
    fireEvent.click(screen.getAllByLabelText('Remove this leg')[0]);
    expect(legsShown()).toEqual(['f|pts|over', 'c|pts|under', 'd|reb|over', 'e|pts|over']);
    fireEvent.click(screen.getByLabelText('Add the next best leg'));
    expect(legsShown()).toEqual(['f|pts|over', 'c|pts|under', 'd|reb|over', 'e|pts|over', 'a|ast|over']);
    expect(screen.getByLabelText('Add the next best leg')).toBeDisabled();
    expect(screen.getByText('NO MORE LEGS')).toBeInTheDocument();
  });

  test('a finished slip says WON or LOST', () => {
    const { unmount } = renderSlip({ final: true, result: () => 'won' });
    expect(screen.getByText('WON')).toBeInTheDocument();
    unmount();
    renderSlip({ final: true, result: (l) => (l.playerId === 'b' ? 'lost' : 'won') });
    expect(screen.getByText('LOST')).toBeInTheDocument();
  });
});
