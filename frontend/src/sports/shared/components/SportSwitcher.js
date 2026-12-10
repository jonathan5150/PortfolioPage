import React, { useEffect, useRef, useState } from 'react';
import { onOverlay } from '../utils/overlay';
import { useNavigate } from 'react-router-dom';
import { SPORTS, savePreferredSport, sportPath } from '../utils/sports';
import SportTexture, { SPORT_PHOTOS } from './SportTexture';
import '../styles/SportSwitcher.scss';

// The sport picker in each sport's navbar (left of FILTER). Picking a sport
// remembers it, so /sports opens on it from then on. Holding an option down
// shows its photo's credit instead of picking it (the photos' licences ask for
// credit; SETTINGS also links the full credits page).
const HOLD_MS = 550;
const SportSwitcher = ({ current }) => {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const navigate = useNavigate();
  const [credit, setCredit] = useState(null); // the option showing its photo credit
  const hold = useRef({ timer: 0, shown: false });
  useEffect(() => {
    if (!open) setCredit(null);
  }, [open]);
  const startHold = (key) => {
    clearTimeout(hold.current.timer);
    hold.current.shown = false;
    hold.current.timer = setTimeout(() => {
      hold.current.shown = true;
      setCredit(key);
    }, HOLD_MS);
  };
  const endHold = () => clearTimeout(hold.current.timer);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (!ref.current?.contains(e.target) && !onOverlay(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [open]);

  const pick = (key) => {
    savePreferredSport(key);
    setOpen(false);
    if (key !== current) navigate(sportPath(key));
  };

  const label = SPORTS.find((s) => s.key === current)?.label || 'SPORT';
  return (
    <div className="sport-switcher" ref={ref}>
      <button
        type="button"
        className={`sport-switcher-button ${open ? 'open' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <span className="sport-switcher-label">{label}</span>
        <span className="sport-switcher-caret" aria-hidden="true" />
      </button>
      {open && (
        <ul className="sport-switcher-menu" role="listbox" aria-label="Sport">
          {[...SPORTS]
            .sort((a, b) => a.label.localeCompare(b.label))
            .map((s) => (
              <li key={s.key}>
                <button
                  type="button"
                  role="option"
                  aria-selected={s.key === current}
                  className={`sport-switcher-option textured ${s.key === current ? 'active' : ''}`}
                  onPointerDown={() => startHold(s.key)}
                  onPointerUp={endHold}
                  onPointerLeave={endHold}
                  onPointerCancel={endHold}
                  // a long press shows the credit (and the phone's own menu stays shut)
                  onContextMenu={(e) => e.preventDefault()}
                  onClick={() => {
                    // the press that showed the credit doesn't pick the sport
                    if (hold.current.shown) {
                      hold.current.shown = false;
                      return;
                    }
                    pick(s.key);
                  }}
                >
                  {/* a close-up of the sport's ball (or ring) behind its name */}
                  <SportTexture sport={s.key} />
                  <span className="sport-switcher-option-label">{s.label}</span>
                  <span className="sport-switcher-option-name">{s.name}</span>
                  {credit === s.key && SPORT_PHOTOS[s.key] && (
                    <span className="sport-switcher-credit">{SPORT_PHOTOS[s.key].credit}</span>
                  )}
                </button>
              </li>
            ))}
        </ul>
      )}
    </div>
  );
};

export default SportSwitcher;
