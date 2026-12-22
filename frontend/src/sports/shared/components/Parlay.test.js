import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import Parlay from './Parlay';

// a slip as the model made it: -110, -120, +100, -115 pay about +1209
const leg = (key, playerId, price, p) => ({ key, playerId, price, p });
const legs = [
  leg('a|pts|over', 'a', -110, 0.66),
  leg('b|reb|under', 'b', -120, 0.64),
  leg('c|pts|under', 'c', 100, 0.61),
  leg('d|reb|over', 'd', -115, 0.6),
];

const renderSlip = (props = {}) =>
  render(
    <Parlay
      legs={legs}
      result={() => null}
      renderLeg={(l, { n, open, toggle }) => (
        <button key={l.key} type="button" data-testid="card" data-key={l.key} data-open={String(open)} onClick={toggle}>
          LEG {n}
        </button>
      )}
      {...props}
    />,
  );

describe('Parlay slip', () => {
  test("shows the model's legs in order, its price, what $100 pays and our chance", () => {
    renderSlip();
    expect(screen.getAllByTestId('card').map((el) => el.dataset.key)).toEqual(legs.map((l) => l.key));
    expect(screen.getByText('4-LEG PARLAY')).toBeInTheDocument();
    expect(screen.getByText('+1209')).toBeInTheDocument();
    // 0.66 x 0.64 x 0.61 x 0.60 = 15%
    expect(screen.getByText(/\$100 PAYS \$1,309 · OUR CHANCE 15%/)).toBeInTheDocument();
    // read only: nothing to swap, take out or add
    expect(screen.queryByText(/SWAP/)).toBeNull();
    expect(screen.queryByLabelText(/Add the next best leg/)).toBeNull();
  });

  test('a finished slip says WON or LOST', () => {
    const { unmount } = renderSlip({ final: true, result: () => 'won' });
    expect(screen.getByText('WON')).toBeInTheDocument();
    unmount();
    renderSlip({ final: true, result: (l) => (l.playerId === 'b' ? 'lost' : 'won') });
    expect(screen.getByText('LOST')).toBeInTheDocument();
  });

  test('a leg card opens with one tap (chart and reasons) and folds up with the next', () => {
    renderSlip();
    const first = () => screen.getAllByTestId('card')[0];
    expect(first().dataset.open).toBe('false');
    fireEvent.click(first());
    expect(first().dataset.open).toBe('true');
    fireEvent.click(first());
    expect(first().dataset.open).toBe('false');
    expect(screen.getAllByTestId('card')[1].dataset.open).toBe('false');
  });

  test("a person's own legs without our chance: no chance shown; none at all: the empty words", () => {
    const { unmount } = renderSlip({ legs: legs.map((l) => ({ ...l, p: null })) });
    expect(screen.queryByText(/OUR CHANCE/)).toBeNull();
    unmount();
    renderSlip({ legs: [], empty: 'Hold a line to add it.' });
    expect(screen.getByText('Hold a line to add it.')).toBeInTheDocument();
  });
});
