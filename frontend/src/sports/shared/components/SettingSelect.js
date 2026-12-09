import React from 'react';
import SlideOpen from './SlideOpen';

// One SETTINGS row with a drop-down: the setting's name on the left, the
// current choice in a button on the right; tapping it opens the choices in a
// list under the row; tapping one picks it and leaves the list open (the
// button, or another drop-down, closes it). Only one list is open at a time
// (SettingsPanel keeps which).
//   options: [{ key, label }]; renderOption(option): what each choice shows
//   (the font in itself, the colour's swatch...), also used for the button
const SettingSelect = ({ title, options, value, onChange, open, onToggle, renderOption = null, columns = 2 }) => {
  const current = options.find((o) => o.key === value) || options[0];
  const show = (o, inButton = false) => (renderOption ? renderOption(o, inButton) : o.label);
  return (
    <div className={`setting-select ${open ? 'open' : ''}`}>
      <div className="settings-row">
        <span className="model-filter-title">{title}</span>
        <button
          type="button"
          className="setting-select-button"
          aria-haspopup="listbox"
          aria-expanded={open}
          onClick={onToggle}
        >
          <span className="setting-select-current">{show(current, true)}</span>
          <span className="bet-results-caret" aria-hidden="true" />
        </button>
      </div>
      <SlideOpen open={open} className="setting-select-body">
        <div className="setting-select-list" role="listbox" aria-label={title} style={{ '--columns': columns }}>
          {options.map((o) => (
            <button
              key={o.key}
              type="button"
              role="option"
              aria-selected={o.key === current.key}
              className={`bet-filter-btn setting-select-option ${o.key === current.key ? 'active' : ''}`}
              onClick={() => onChange(o.key)}
            >
              {show(o)}
            </button>
          ))}
        </div>
      </SlideOpen>
    </div>
  );
};

export default SettingSelect;
