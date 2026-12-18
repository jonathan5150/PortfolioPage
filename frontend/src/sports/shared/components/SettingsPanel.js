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
import { MIC_AVAILABLE, useClaudeMic } from '../utils/claudeMic';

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
//   CLAUDE MIC        the dev server only: the floating Claude voice panel
//                     ON or OFF, in a cookie (utils/claudeMic.js)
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
// Opening SETTINGS or one of its four menus scrolls the page along as it
// slides open, so the whole of what opened shows; never so far that the four
// buttons go off the top (a long menu stops with them at the top; Dec 15),
// except SETTINGS itself and OPTIONS, which go right to the bottom.
const MARGIN = 10;
const scrollerOf = (el) => {
  for (let node = el?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    // (it may not overflow yet: SETTINGS opening is what makes it)
    if (overflowY === 'auto' || overflowY === 'scroll') return node;
  }
  return document.scrollingElement || document.documentElement;
};
const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
// opening: the slide growing open; closing: any slides shutting meanwhile
const revealOpening = (panel, opening, closing = [], { whole = false, head = false } = {}) => {
  const scroller = scrollerOf(panel);
  const page = scroller === document.scrollingElement || scroller === document.documentElement;
  const view = page ? { top: 0, bottom: window.innerHeight } : scroller.getBoundingClientRect();
  const height = (slide) => slide.getBoundingClientRect().height;
  const grow = opening.firstElementChild.scrollHeight - height(opening) - closing.reduce((sum, c) => sum + height(c), 0);
  const bottom = panel.getBoundingClientRect().bottom + grow;
  // head: stop with the SETTINGS box's own top in view instead of the buttons'
  const grid = (!head && panel.querySelector('.settings-hub-grid')) || panel;
  const most = grid.getBoundingClientRect().top - (view.top + MARGIN);
  // whole: right to the end of the scrolling box (what's under the panel too)
  const end = scroller.scrollHeight + grow - scroller.clientHeight - scroller.scrollTop;
  const by = whole ? end : Math.min(bottom - (view.bottom - MARGIN), most);
  if (by < 2) return () => {};
  const from = scroller.scrollTop;
  const start = performance.now();
  let frame = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
  };
  ['wheel', 'touchstart'].forEach((e) => window.addEventListener(e, stop, { passive: true, once: true }));
  const step = (now) => {
    if (stopped) return;
    const t = Math.min(1, (now - start) / SLIDE_MS);
    scroller.scrollTop = from + by * easeInOut(t);
    if (t < 1) frame = requestAnimationFrame(step);
  };
  frame = requestAnimationFrame(step);
  return () => {
    cancelAnimationFrame(frame);
    ['wheel', 'touchstart'].forEach((e) => window.removeEventListener(e, stop));
  };
};
const SLIDE_MS = 500;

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
  const [claudeMic, setClaudeMic] = useClaudeMic();
  const [winnerStyle, setWinnerStyle] = useWinnerStyle();
  // which drop-down is open (one at a time)
  const [menu, setMenu] = useState(null);
  const toggleMenu = (name) => () => setMenu((m) => (m === name ? null : name));
  // the four buttons (PATTERNS and MODEL only where the page has them) and
  // the one that's open
  const [tab, setTab] = useState(null);
  const tabs = [
    { key: 'options', label: 'OPTIONS' },
    // ALL GAMES (Dec 15; was PATTERNS): STREAKS / HOT / COLD / PATTERNS across the games shown
    patterns && { key: 'patterns', label: 'ALL GAMES', content: patterns },
    model && { key: 'model', label: 'MODEL', content: model },
    { key: 'account', label: 'ACCOUNT', content: <AccountPanel embedded /> },
  ].filter(Boolean);
  // scroll along as SETTINGS or a menu opens (revealOpening above)
  const panelRef = useRef(null);
  useEffect(() => {
    const panel = panelRef.current;
    if (!open || !panel) return undefined;
    let undo = () => {};
    // two frames: the opening slide's contents are in, not yet grown
    const frame = requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        const outer = panel.querySelector(':scope > .prediction-record > .model-results-body');
        const bodies = [...panel.querySelectorAll('.settings-hub-body')];
        const at = tabs.findIndex((t) => t.key === tab);
        if (!outer) return;
        if (!revealed.current) {
          revealed.current = true;
          // SETTINGS itself: all the way down too (Dec 15)
          undo = revealOpening(panel, outer, [], { whole: true });
        } else if (at >= 0 && bodies[at]) {
          undo = revealOpening(
            panel,
            bodies[at],
            bodies.filter((b, i) => i !== at && b.getBoundingClientRect().height > 0),
            // OPTIONS goes all the way to its bottom (it's only a little
            // taller than the screen; Jonathan, Dec 15)
            // PATTERNS keeps the top of the SETTINGS box in view (Dec 15)
            { whole: tab === 'options', head: tab === 'patterns' },
          );
        }
      }),
    );
    return () => {
      cancelAnimationFrame(frame);
      undo();
    };
    // tabs is rebuilt every render; only what's open matters
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, tab]);
  const revealed = useRef(false);
  useEffect(() => {
    if (!open) revealed.current = false;
  }, [open]);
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
      {MIC_AVAILABLE && (
        <div className="settings-row">
          <span className="model-filter-title">CLAUDE MIC</span>
          <div className="bet-filter settings-choices" aria-label="Claude voice panel">
            {ON_OFF.map((o) => (
              <button
                key={o.label}
                type="button"
                className={`bet-filter-btn ${claudeMic === o.key ? 'active' : ''}`}
                aria-pressed={claudeMic === o.key}
                onClick={() => setClaudeMic(o.key)}
              >
                {o.label}
              </button>
            ))}
          </div>
        </div>
      )}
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
    </>
  );
  return (
    <div ref={panelRef} className={`gold-box prediction-record-outer settings-panel ${wide ? 'open' : ''}`}>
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
