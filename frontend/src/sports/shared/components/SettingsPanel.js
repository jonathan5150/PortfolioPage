import React, { useState } from 'react';
import SlideOpen from './SlideOpen';
import { useGraphicsQuality } from '../utils/graphicsQuality';
import { useReverseLogoSizes } from '../utils/logoSizes';
import AccountPanel from '../account/AccountPanel';

// SETTINGS, under MODEL on every sports page: a gold box that opens to the
// site's settings, each remembered on this device:
//   GRAPHICS QUALITY  HIGH (the default) or LOW, which swaps the heavier
//                     animations and effects for simple, snappy ones
//                     (graphicsQuality.js)
//   REVERSE LOGO SIZES  OFF (the default) or ON, which swaps the team logos'
//                     closed and open sizes (logoSizes.js)
// ACCOUNT sits just above it (account/AccountPanel.js).
const OPTIONS = [
  { key: 'high', label: 'HIGH' },
  { key: 'low', label: 'LOW' },
];
const ON_OFF = [
  { key: false, label: 'OFF' },
  { key: true, label: 'ON' },
];

const SettingsPanel = () => {
  const [open, setOpen] = useState(false);
  const [quality, setQuality] = useGraphicsQuality();
  const [reverseLogos, setReverseLogos] = useReverseLogoSizes();
  return (
    <>
      <AccountPanel />
      <div className="gold-box prediction-record-outer settings-panel">
        <div className="prediction-record">
          <button
            type="button"
            className={`bet-results-toggle gold-box-text ${open ? 'open' : ''}`}
            aria-expanded={open}
            onClick={() => setOpen((o) => !o)}
          >
            <span className="game-section-name">
              SETTINGS
              <span className="gold-caret" aria-hidden="true" />
            </span>
          </button>
          <SlideOpen open={open} className="model-results-body">
            <div className="model-results-content">
              <div className="settings-row">
                <span className="model-filter-title">GRAPHICS QUALITY</span>
                <div className="bet-filter settings-choices" aria-label="Graphics quality">
                  {OPTIONS.map((o) => (
                    <button
                      key={o.key}
                      type="button"
                      className={`bet-filter-btn ${quality === o.key ? 'active' : ''}`}
                      onClick={() => setQuality(o.key)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-row">
                <span className="model-filter-title">REVERSE LOGO SIZES</span>
                <div className="bet-filter settings-choices" aria-label="Reverse logo sizes">
                  {ON_OFF.map((o) => (
                    <button
                      key={o.label}
                      type="button"
                      className={`bet-filter-btn ${reverseLogos === o.key ? 'active' : ''}`}
                      aria-pressed={reverseLogos === o.key}
                      onClick={() => setReverseLogos(o.key)}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </SlideOpen>
        </div>
      </div>
    </>
  );
};

export default SettingsPanel;
