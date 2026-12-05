import { useEffect, useRef, useState } from 'react';
import { searchPlaces } from './geo';

// A search box for places, with suggestions as you type (near `near` first).
// With allowText, Enter adds what was typed as plain text (a thing to do that
// isn't a place on the map).
export default function PlaceSearch({ placeholder, near, onPick, onText, allowText = false, autoFocus = false }) {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const input = useRef(null);
  const nearRef = useRef(near);
  nearRef.current = near;

  useEffect(() => {
    const q = query.trim();
    if (q.length < 3) {
      setHits([]);
      setBusy(false);
      setError('');
      return undefined;
    }
    const controller = new AbortController();
    setBusy(true);
    const timer = setTimeout(async () => {
      try {
        const results = await searchPlaces(q, { near: nearRef.current, signal: controller.signal });
        setHits(results);
        setError(results.length ? '' : 'No places found.');
        setActive(-1);
      } catch (e) {
        if (e.name !== 'AbortError') setError('Search is unavailable right now.');
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }, 320);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const reset = () => {
    setQuery('');
    setHits([]);
    setActive(-1);
  };

  const pick = (hit) => {
    onPick(hit);
    reset();
    input.current?.blur();
  };

  const onKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(hits.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (active >= 0 && hits[active]) pick(hits[active]);
      else if (allowText && query.trim()) {
        onText(query.trim());
        reset();
      } else if (hits[0]) pick(hits[0]);
    } else if (e.key === 'Escape') {
      reset();
      input.current?.blur();
    }
  };

  const showList = open && query.trim().length >= 3;

  return (
    <div className="rt-search">
      <div className="rt-search-row">
        <input
          ref={input}
          className="rt-input"
          type="search"
          value={query}
          placeholder={placeholder}
          autoFocus={autoFocus}
          enterKeyHint={allowText ? 'done' : 'search'}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
        />
        {allowText && query.trim() && (
          <button
            type="button"
            className="rt-btn rt-btn-small"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onText(query.trim());
              reset();
            }}
          >
            Add
          </button>
        )}
      </div>
      {showList && (
        <ul className="rt-search-list" role="listbox">
          {allowText && (
            <li>
              <button
                type="button"
                className="rt-search-hit rt-search-text"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onText(query.trim());
                  reset();
                }}
              >
                <span className="rt-search-name">Add “{query.trim()}”</span>
                <span className="rt-search-detail">as a note, without a map pin</span>
              </button>
            </li>
          )}
          {hits.map((hit, i) => (
            <li key={`${hit.key}-${i}`}>
              <button
                type="button"
                className={`rt-search-hit${i === active ? ' is-active' : ''}`}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(hit)}
              >
                <span className="rt-search-name">{hit.name}</span>
                <span className="rt-search-detail">{[hit.kind, hit.detail].filter(Boolean).join(' · ')}</span>
              </button>
            </li>
          ))}
          {busy && !hits.length && <li className="rt-search-msg">Searching…</li>}
          {!busy && error && <li className="rt-search-msg">{error}</li>}
        </ul>
      )}
    </div>
  );
}
