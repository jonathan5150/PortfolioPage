import React, { useEffect, useRef, useState } from 'react';
import SlideOpen from './SlideOpen';
import { useGraphicsQuality } from '../utils/graphicsQuality';
import { useReverseLogoSizes } from '../utils/logoSizes';
import SettingSelect from './SettingSelect';
import { useShowScoreboards } from '../utils/scoreboards';
import keepInPlace from '../utils/keepInPlace';
import { COLORS, FONTS, STYLES, fontStack, loadAllFonts, useSiteColor, useSiteFont, useSiteLook } from '../utils/siteLook';
import { WINNER_STYLES, useWinnerStyle } from '../utils/winnerStyle';
import { useFakeLiveSetting } from '../fakeLive/useFakeLive';
import AccountPanel from '../account/AccountPanel';
import { useShowResults } from '../utils/showResults';
import { useTieDye } from '../utils/tieDye';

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
//   SHOW RESULTS      OFF (the default) or ON: a green / red corner on a
//                     finished game's winner, the model's winner pick right
//                     or wrong (utils/showResults.js)
//   FAKE LIVE GAME    OFF (the default) or ON: a testing tool, one game on
//                     the page played as a made-up live game for a few
//                     minutes, then its final, then again (fakeLive/)
//   FONT              ten typefaces, each shown in itself; Bricolage the default
//   COLORS            colour schemes, each with its accent's swatch; Gold the default
//   STYLE             the page's look: its moving background and how its boxes
//                     are drawn; Classic (the braided lines) the default
//   WINNER STYLE      how a finished game's winner shows on its team cell: nine
//                     looks (Champion the default), or None
//                     (utils/winnerStyle.js)
//   (FONT, COLORS and STYLE are drop-downs, SettingSelect.js; all three in
//   utils/siteLook.js, saved in a cookie and to a signed-in visitor's account)
// Since Dec 14 SETTINGS is the only box under the games: opened, it shows
// four buttons two by two, OPTIONS (the settings above), PATTERNS, MODEL and
// ACCOUNT, each opening its menu under them. The page hands it PATTERNS and
// MODEL (`patterns`, `model`: those panels with `embedded`; left out where
// the page has none, UFC's PATTERNS say).
const OPTIONS = [
  { key: 'high', label: 'HIGH' },
  { key: 'low', label: 'LOW' },
];
const ON_OFF = [
  { key: false, label: 'OFF' },
  { key: true, label: 'ON' },
];

// phone: opening, the box's width eases out first (0.45 s, sports.scss), then
// it opens downward; closing, it folds up first (SlideOpen's 0.5 s), then
// narrows
const WIDTH_MS = 450;
const FOLD_MS = 500;
const phoneWidth = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 899px)').matches;

const SettingsPanel = ({ patterns = null, model = null }) => {
  // wide: the box's width (and the caret); open: the contents, which follow
  // once the width has finished changing
  const [wide, setWide] = useState(false);
  const [open, setOpen] = useState(false);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const [closing, setClosing] = useState(false);
  const toggle = () => {
    clearTimeout(timer.current);
    const phone = phoneWidth();
    if (!wide || closing) {
      // open: wide first, then the contents
      setClosing(false);
      setWide(true);
      if (phone && !wide) timer.current = setTimeout(() => setOpen(true), WIDTH_MS);
      else setOpen(true);
      return;
    }
    // close: the contents first, then narrow; once folded, no menu is picked
    // (it opens next time on the four buttons alone)
    setOpen(false);
    if (!phone) {
      setWide(false);
      timer.current = setTimeout(() => {
        setTab(null);
        setMenu(null);
      }, FOLD_MS);
      return;
    }
    setClosing(true);
    timer.current = setTimeout(() => {
      setClosing(false);
      setWide(false);
      setTab(null);
      setMenu(null);
    }, FOLD_MS);
  };
  // the caret and the toggle's state follow what was asked for
  const shown = wide && !closing;
  const [quality, setQuality] = useGraphicsQuality();
  const [reverseLogos, setReverseLogos] = useReverseLogoSizes();
  const [font, setFont] = useSiteFont();
  const [color, setColor] = useSiteColor();
  const [look, setLook] = useSiteLook();
  const [showBoards, setShowBoards] = useShowScoreboards();
  const [fakeLive, setFakeLive] = useFakeLiveSetting();
  const [showResults, setShowResults] = useShowResults();
  const [tieDye, setTieDye] = useTieDye();
  const [winnerStyle, setWinnerStyle] = useWinnerStyle();
  // which drop-down is open (one at a time)
  const [menu, setMenu] = useState(null);
  const toggleMenu = (name) => () => setMenu((m) => (m === name ? null : name));
  // the four buttons (PATTERNS and MODEL only where the page has them) and
  // the one that's open
  const [tab, setTab] = useState(null);
  const tabs = [
    { key: 'options', label: 'OPTIONS' },
    patterns && { key: 'patterns', label: 'PATTERNS', content: patterns },
    model && { key: 'model', label: 'MODEL', content: model },
    { key: 'account', label: 'ACCOUNT', content: <AccountPanel embedded /> },
  ].filter(Boolean);
  const pick = (key) => {
    // each FONT choice is written in its own font: fetch them as OPTIONS opens
    if (key === 'options') loadAllFonts();
    setTab((t) => (t === key ? null : key));
  };
  const optionsBody = (
    <>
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
      <div className="settings-row">
        <span className="model-filter-title">SHOW RESULTS</span>
        <div className="bet-filter settings-choices" aria-label="Show results">
          {ON_OFF.map((o) => (
            <button
              key={o.label}
              type="button"
              className={`bet-filter-btn ${showResults === o.key ? 'active' : ''}`}
              aria-pressed={showResults === o.key}
              onClick={() => setShowResults(o.key)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <span className="model-filter-title">TIE DYE</span>
        <div className="bet-filter settings-choices" aria-label="Tie dye: the colour in the two teams' colours">
          {ON_OFF.map((o) => (
            <button
              key={o.label}
              type="button"
              className={`bet-filter-btn ${tieDye === o.key ? 'active' : ''}`}
              aria-pressed={tieDye === o.key}
              onClick={() => setTieDye(o.key)}
            >
              {o.label}
            </button>
          ))}
        </div>
      </div>
      <div className="settings-row">
        <span className="model-filter-title">FAKE LIVE GAME</span>
        <div className="bet-filter settings-choices" aria-label="Fake live game">
          {ON_OFF.map((o) => (
            <button
              key={o.label}
              type="button"
              className={`bet-filter-btn ${fakeLive === o.key ? 'active' : ''}`}
              aria-pressed={fakeLive === o.key}
              onClick={() => setFakeLive(o.key)}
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
      <SettingSelect
        title="WINNER STYLE"
        options={WINNER_STYLES}
        value={winnerStyle}
        onChange={setWinnerStyle}
        open={menu === 'winner'}
        onToggle={toggleMenu('winner')}
        renderOption={(w) => (
          // a little W over L drawn in that style, then the name and a note
          <span className="setting-look setting-with-icon">
            <span className="setting-icon" aria-hidden="true">
              <span className={`setting-winner-preview winner-preview-${w.key}`}>
                <span className="wp-w">W</span>
                <span className="wp-l">L</span>
              </span>
            </span>
            <span className="setting-look-text">
              {w.label}
              <span className="setting-look-note">{w.note}</span>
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
    </>
  );
  return (
    <div className={`gold-box prediction-record-outer settings-panel ${wide ? 'open' : ''}`}>
      <div className="prediction-record">
        <button
          type="button"
          className={`bet-results-toggle gold-box-text ${shown ? 'open' : ''}`}
          aria-expanded={shown}
          onClick={toggle}
        >
          <span className="game-section-name">
            SETTINGS
            <span className="gold-caret" aria-hidden="true" />
          </span>
        </button>
        <SlideOpen open={open} className="model-results-body">
          <div className="model-results-content">
            {/* OPTIONS, PATTERNS, MODEL, ACCOUNT: two by two; each opens its
                menu under them (tapping the open one closes it) */}
            <div className="settings-hub-grid" role="tablist" aria-label="Settings">
              {tabs.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.key}
                  className={`bet-filter-btn settings-hub-btn ${tab === t.key ? 'active' : ''}`}
                  onClick={() => pick(t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
            {tabs.map((t) => (
              <SlideOpen key={t.key} open={tab === t.key} className="settings-hub-body">
                {t.key === 'options' ? <div className="settings-options">{optionsBody}</div> : t.content}
              </SlideOpen>
            ))}
          </div>
        </SlideOpen>
      </div>
    </div>
  );
};

export default SettingsPanel;
