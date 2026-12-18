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

  test('+ adds, SWAP replaces, ✕ takes any leg out down to the last one', () => {
    renderSlip();
    fireEvent.click(screen.getByLabelText('Add the next best leg'));
    expect(legsShown()).toEqual(['a|pts|over', 'b|reb|under', 'c|pts|under', 'd|reb|over', 'e|pts|over']);
    // swap b: the next best not on the slip that keeps +1000 is f
    fireEvent.click(screen.getAllByText('SWAP')[1]);
    expect(legsShown()).toEqual(['a|pts|over', 'f|pts|over', 'c|pts|under', 'd|reb|over', 'e|pts|over']);
    // take legs out, below 4 and +1000 too, never topped back up
    ['Remove this leg', 'Remove this leg', 'Remove this leg', 'Remove this leg'].forEach((l) =>
      fireEvent.click(screen.getAllByLabelText(l)[0]),
    );
    expect(legsShown()).toEqual(['e|pts|over']);
    // the last leg can only be swapped
    expect(screen.getByLabelText('Remove this leg')).toBeDisabled();
    expect(screen.getByTitle('Swap for the next best leg')).not.toBeDisabled();
  });

  test('a finished game seals the slip; an edited one can be compared with the model', () => {
    const storeKey = `test-${Math.random()}`;
    const { unmount } = renderSlip({ storeKey });
    fireEvent.click(screen.getAllByLabelText('Remove this leg')[0]);
    expect(legsShown()).toEqual(['b|reb|under', 'c|pts|under', 'd|reb|over']);
    unmount();
    renderSlip({ storeKey, final: true });
    // no SWAP, ✕ or + once it's final; the edited slip, then the model's
    expect(screen.queryByText('SWAP')).toBeNull();
    expect(screen.queryByLabelText('Add the next best leg')).toBeNull();
    expect(legsShown()).toEqual(['b|reb|under', 'c|pts|under', 'd|reb|over']);
    fireEvent.click(screen.getByText('MODEL'));
    expect(legsShown()).toEqual(['a|pts|over', 'b|reb|under', 'c|pts|under', 'd|reb|over']);
    fireEvent.click(screen.getByText('YOURS'));
    expect(legsShown()).toHaveLength(3);
  });

  test('an edited upcoming slip: YOURS / MODEL (read only) and RESET TO MODEL', () => {
    renderSlip();
    expect(screen.queryByText('MODEL')).toBeNull();
    expect(screen.queryByText('RESET TO MODEL')).toBeNull();
    fireEvent.click(screen.getAllByLabelText('Remove this leg')[0]);
    expect(legsShown()).toEqual(['b|reb|under', 'c|pts|under', 'd|reb|over']);
    fireEvent.click(screen.getByText('MODEL'));
    expect(legsShown()).toEqual(['a|pts|over', 'b|reb|under', 'c|pts|under', 'd|reb|over']);
    expect(screen.queryByText('SWAP')).toBeNull();
    expect(screen.queryByLabelText('Add the next best leg')).toBeNull();
    fireEvent.click(screen.getByText('YOURS'));
    fireEvent.click(screen.getByText(/RESET TO MODEL/));
    expect(legsShown()).toEqual(['a|pts|over', 'b|reb|under', 'c|pts|under', 'd|reb|over']);
    expect(screen.queryByText('MODEL')).toBeNull();
  });

  test('an unedited finished slip has no YOURS / MODEL buttons', () => {
    renderSlip({ final: true });
    expect(screen.queryByText('MODEL')).toBeNull();
  });

  test('a finished slip says WON or LOST', () => {
    const { unmount } = renderSlip({ final: true, result: () => 'won' });
    expect(screen.getByText('WON')).toBeInTheDocument();
    unmount();
    renderSlip({ final: true, result: (l) => (l.playerId === 'b' ? 'lost' : 'won') });
    expect(screen.getByText('LOST')).toBeInTheDocument();
  });

  test('a leg card opens with one tap (chart and reasons) and folds up with the next', () => {
    render(
      <Parlay
        storeKey={`test-${Math.random()}`}
        ranked={ranked}
        result={() => null}
        renderLeg={(leg, { n, open, toggle }) => (
          <button key={leg.key} type="button" data-testid="card" data-open={String(open)} onClick={toggle}>
            LEG {n}
          </button>
        )}
      />,
    );
    const first = () => screen.getAllByTestId('card')[0];
    expect(first().dataset.open).toBe('false');
    fireEvent.click(first());
    expect(first().dataset.open).toBe('true');
    fireEvent.click(first());
    expect(first().dataset.open).toBe('false');
    expect(screen.getAllByTestId('card')[1].dataset.open).toBe('false');
  });

  test('leg type buttons: lit when on, a tap switches one', () => {
    const toggled = [];
    renderSlip({ kinds: new Set(['over', 'ml']), onToggleKind: (k) => toggled.push(k) });
    expect(screen.getByText('OVERS')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('UNDERS')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('O/U')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByText('UNDERS'));
    expect(toggled).toEqual(['under']);
  });
});
