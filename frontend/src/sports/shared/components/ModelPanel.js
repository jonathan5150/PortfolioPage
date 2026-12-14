import React, { useState } from 'react';
import SlideOpen from './SlideOpen';
import { Filters, UNITS } from './modelFilters';

// The MODEL dropdown under each sport's games: one gold box with the filters
// always across its top (a row of small dropdowns: unit size, all picks or
// bets only, market, moneyline limit) and, under them, collapsible sections that
// are all shut when it opens.
//
// children(settings) renders the sections; settings is
// { unit, scope, filter, minOdds }. They're mounted only while the dropdown is
// open, so nothing is loaded or graded until it's opened.
// marketOptions: the MARKET list, when it isn't moneyline / spread / O/U (UFC).
export { UNITS };

// embedded: just its contents, open, for SETTINGS > MODEL (SettingsPanel.js)
const ModelPanel = ({ children, spreadLabel = 'Spread', marketOptions = null, embedded = false }) => {
  const [open, setOpen] = useState(false);
  const [unit, setUnit] = useState(100); // $100 a bet to start (the largest unit)
  const [scope, setScope] = useState('all');
  const [filter, setFilter] = useState('all');
  // ML LIMIT starts at -200: on every sport's graded season it made as much or
  // more than OFF, -300 or -500 (Dec 2026), all picks and bets only alike
  const [minOdds, setMinOdds] = useState(-200);
  const content = (
    <div className="model-results-content">
      <Filters
        unit={unit}
        setUnit={setUnit}
        scope={scope}
        setScope={setScope}
        filter={filter}
        setFilter={setFilter}
        minOdds={minOdds}
        setMinOdds={setMinOdds}
        spreadLabel={spreadLabel}
        marketOptions={marketOptions}
      />
      {children({ unit, scope, filter, minOdds })}
    </div>
  );
  if (embedded) return <div className="model-panel embedded">{content}</div>;
  return (
    <div className="gold-box prediction-record-outer model-panel">
      <div className="prediction-record">
        <button
          type="button"
          className={`bet-results-toggle gold-box-text ${open ? 'open' : ''}`}
          aria-expanded={open}
          onClick={() => setOpen((o) => !o)}
        >
          <span className="game-section-name">
            MODEL
            <span className="gold-caret" aria-hidden="true" />
          </span>
        </button>
        <SlideOpen open={open} className="model-results-body">
          {content}
        </SlideOpen>
      </div>
    </div>
  );
};

export default ModelPanel;
