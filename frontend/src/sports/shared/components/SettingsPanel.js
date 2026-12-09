import React, { useState } from 'react';
import SlideOpen from './SlideOpen';
import { useGraphicsQuality } from '../utils/graphicsQuality';
import { useReverseLogoSizes } from '../utils/logoSizes';
import AccountPanel from '../account/AccountPanel';
import SettingSelect from './SettingSelect';
import { useShowScoreboards } from '../utils/scoreboards';
import keepInPlace from '../utils/keepInPlace';
import { COLORS, FONTS, STYLES, fontStack, loadAllFonts, useSiteColor, useSiteFont, useSiteLook } from '../utils/siteLook';

// SETTINGS, under MODEL on every sports page: a gold box that opens to the
// site's settings, each remembered on this device:
//   GRAPHICS QUALITY  HIGH (the default) or LOW, which swaps the heavier
//                     animations and effects for simple, snappy ones
//                     (graphicsQuality.js)
//   REVERSE LOGO SIZES  OFF (the default) or ON, which swaps the team logos'
//                     closed and open sizes (logoSizes.js)
//   SHOW SCOREBOARDS  OFF (the default): a game's score rows (and win chance
//                     fill) only when it's open; ON: under every live and
//                     finished game (utils/scoreboards.js)
//   FONT              ten typefaces, each shown in itself; Bricolage the default
//   COLORS            colour schemes, each with its accent's swatch; Gold the default
//   STYLE             the page's look: its moving background and how its boxes
//                     are drawn; Classic (the braided lines) the default
//   (FONT, COLORS and STYLE are drop-downs, SettingSelect.js; all three in
//   utils/siteLook.js, saved in a cookie and to a signed-in visitor's account)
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
  const [font, setFont] = useSiteFont();
  const [color, setColor] = useSiteColor();
  const [look, setLook] = useSiteLook();
  const [showBoards, setShowBoards] = useShowScoreboards();
  // which drop-down is open (one at a time)
  const [menu, setMenu] = useState(null);
  const toggleMenu = (name) => () => setMenu((m) => (m === name ? null : name));
  return (
    <>
      <AccountPanel />
      <div className="gold-box prediction-record-outer settings-panel">
        <div className="prediction-record">
          <button
            type="button"
            className={`bet-results-toggle gold-box-text ${open ? 'open' : ''}`}
            aria-expanded={open}
            onClick={() => {
              // each FONT choice is written in its own font: fetch them as it opens
              if (!open) loadAllFonts();
              setOpen((o) => !o);
            }}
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
              <div className="settings-row">
                <span className="model-filter-title">SHOW SCOREBOARDS</span>
                <div className="bet-filter settings-choices" aria-label="Show scoreboards">
                  {ON_OFF.map((o) => (
                    <button
                      key={o.label}
                      type="button"
                      className={`bet-filter-btn ${showBoards === o.key ? 'active' : ''}`}
                      aria-pressed={showBoards === o.key}
                      onClick={(e) => {
                        // every game's score rows open or close above: hold
                        // this row where it is on screen while they do
                        if (showBoards !== o.key) keepInPlace(e.currentTarget);
                        setShowBoards(o.key);
                      }}
                    >
                      {o.label}
                    </button>
                  ))}
                </div>
              </div>
              <SettingSelect
                title="FONT"
                options={FONTS}
                value={font}
                onChange={setFont}
                open={menu === 'font'}
                onToggle={toggleMenu('font')}
                renderOption={(f, inButton) => (
                  // each font's name in that font; the button also gets a Tt icon
                  <span className="setting-with-icon">
                    {inButton && (
                      <span className="setting-icon setting-font-icon" aria-hidden="true">
                        Tt
                      </span>
                    )}
                    <span className="font-preview setting-font" style={{ '--preview-font': fontStack(f) }}>
                      {f.label}
                    </span>
                  </span>
                )}
              />
              <SettingSelect
                title="COLORS"
                options={COLORS}
                value={color}
                onChange={setColor}
                open={menu === 'color'}
                onToggle={toggleMenu('color')}
                renderOption={(c) => (
                  <span className="setting-color setting-with-icon" style={{ '--swatch': c.swatch }}>
                    <span className="setting-icon" aria-hidden="true">
                      <span className="settings-swatch" />
                    </span>
                    {c.label}
                  </span>
                )}
              />
              <SettingSelect
                title="STYLE"
                options={STYLES}
                value={look}
                onChange={setLook}
                open={menu === 'look'}
                onToggle={toggleMenu('look')}
                renderOption={(st) => (
                  <span className="setting-look setting-with-icon">
                    <span className="setting-icon" aria-hidden="true">
                      <span className={`setting-look-preview look-preview-${st.key}`} />
                    </span>
                    <span className="setting-look-text">
                      {st.label}
                      <span className="setting-look-note">{st.note}</span>
                    </span>
                  </span>
                )}
              />
              {/* the sport menu's photos (SportTexture.js): their licences ask for credit */}
              <div className="settings-credits">
                <a href={`${process.env.PUBLIC_URL || ''}/images/sports/credits.html`} target="_blank" rel="noreferrer">
                  Sport photo credits
                </a>
              </div>
            </div>
          </SlideOpen>
        </div>
      </div>
    </>
  );
};

export default SettingsPanel;
