import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import RoadTripMap from './RoadTripMap';
import { DaysList, RouteList } from './Itinerary';
import { LegDetail, PlaceDetail } from './Details';
import { AccountMenu, TripMenu } from './Menus';
import { clearNotice, resolveConflict, startTrips, updateTrip, useTripStore } from './tripStore';
import { fetchFullRoute, getRoute } from './geo';
import { googleDirections, hours, legPoints, miles, newPlace, newStop, newTodo, routeKey, totalDays, tripTotals } from './tripModel';
import './RoadTrip.scss';

// ROAD TRIP (/roadtrip): plan a drive one destination at a time. The map
// fills the page; the plan sits on top of it (a panel at the left on a wide
// screen, a sheet that slides up from the bottom on a phone).

const WIDE = '(min-width: 900px)';
const PANEL_W = 392;
const PEEK = 150;

const useViewport = () => {
  const [view, setView] = useState(() => ({ wide: window.matchMedia(WIDE).matches, h: window.innerHeight }));
  useEffect(() => {
    const update = () => setView({ wide: window.matchMedia(WIDE).matches, h: window.innerHeight });
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return view;
};

const SAVE_TEXT = {
  local: 'Saved on this device',
  pending: 'Saving…',
  saving: 'Saving…',
  saved: 'Saved',
  offline: 'Offline · will retry',
  conflict: 'Changed elsewhere',
};

const hasContent = (p) => p.notes || p.todos.length || p.dayNotes.some(Boolean) || p.leg.stops.length || p.leg.notes;

export default function RoadTrip() {
  const store = useTripStore();
  const trip = store.current?.data || null;
  const tripId = store.current?.id;
  const { wide, h } = useViewport();

  const [selection, setSelection] = useState(null); // { type: 'place' | 'leg', id, day? }
  const [tab, setTab] = useState('route');
  const [menu, setMenu] = useState(null); // 'trips' | 'account'
  const [panelOpen, setPanelOpen] = useState(true);
  const [sheet, setSheet] = useState('mid'); // 'peek' | 'mid' | 'full'
  const [fitRequest, setFitRequest] = useState(null);
  const [routeStates, setRouteStates] = useState({});
  const [routesTick, setRoutesTick] = useState(0);
  const requested = useRef(new Set());
  const scroller = useRef(null);
  const drag = useRef(null);
  const panelRef = useRef(null);

  const heights = { peek: PEEK, mid: Math.round(h * 0.48), full: h - 64 };
  const sheetH = heights[sheet];

  // ---------- page setup ----------
  useEffect(() => {
    startTrips();
    document.body.classList.add('rt-active');
    const prevTitle = document.title;
    document.title = 'Road Trip · Jonathan Rainey';
    return () => {
      document.body.classList.remove('rt-active');
      document.title = prevTitle;
    };
  }, []);

  // a different trip: show all of it
  useEffect(() => {
    setSelection(null);
    if (tripId) setFitRequest({ kind: 'all', instant: true, n: Date.now() });
  }, [tripId]);

  // the selected thing was removed
  useEffect(() => {
    if (selection && trip && !trip.places.some((p) => p.id === selection.id)) setSelection(null);
  }, [trip, selection]);

  // ---------- driving routes ----------
  useEffect(() => {
    if (!trip) return;
    trip.places.forEach((place, i) => {
      if (i === 0) return;
      const points = legPoints(trip, i);
      const key = routeKey(points);
      if (place.leg.route?.key === key) {
        fetchFullRoute(key, points)
          .then((route) => route && setRoutesTick((t) => t + 1))
          .catch(() => {});
        return;
      }
      if (place.leg.route) {
        // the leg changed: its old route no longer applies
        updateTrip((t) => ({ ...t, places: t.places.map((p) => (p.id === place.id ? { ...p, leg: { ...p.leg, route: null } } : p)) }));
      }
      const tag = `${place.id}|${key}`;
      if (requested.current.has(tag)) return;
      requested.current.add(tag);
      setRouteStates((s) => ({ ...s, [place.id]: 'loading' }));
      getRoute(key, points)
        .then((route) => {
          updateTrip((t) => ({
            ...t,
            places: t.places.map((p, j) =>
              p.id === place.id && routeKey(legPoints(t, j)) === key ? { ...p, leg: { ...p.leg, route } } : p,
            ),
          }));
          setRouteStates((s) => ({ ...s, [place.id]: 'ok' }));
          setRoutesTick((t) => t + 1);
        })
        .catch(() => setRouteStates((s) => ({ ...s, [place.id]: 'error' })));
    });
  }, [trip]);

  // ---------- selecting ----------
  const open = useCallback(
    (sel) => {
      setSelection(sel);
      setMenu(null);
      setFitRequest({ kind: sel.type, id: sel.id, n: Date.now() });
      if (!wide && sheet === 'peek') setSheet('mid');
      if (wide) setPanelOpen(true);
    },
    [wide, sheet],
  );

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    if (selection?.day) {
      const el = document.querySelector(`.rt-day-plan[data-day="${selection.day}"]`);
      el?.scrollIntoView({ block: 'center' });
    }
  }, [selection?.type, selection?.id, selection?.day]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== 'Escape') return;
      if (menu) setMenu(null);
      else setSelection(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menu]);

  // ---------- changing the trip ----------
  const setPlace = (id) => (fn) => updateTrip((t) => ({ ...t, places: t.places.map((p) => (p.id === id ? fn(p) : p)) }));

  const addDestination = (hit) => {
    updateTrip((t) => ({ ...t, places: [...t.places, newPlace(hit)] }));
    setFitRequest({ kind: 'all', n: Date.now() });
  };

  const movePlace = (id, by) =>
    updateTrip((t) => {
      const i = t.places.findIndex((p) => p.id === id);
      const to = i + by;
      if (i < 0 || to < 0 || to >= t.places.length) return t;
      const places = t.places.slice();
      const [p] = places.splice(i, 1);
      places.splice(to, 0, p);
      return { ...t, places };
    });

  const removePlace = (id) => {
    const place = trip.places.find((p) => p.id === id);
    // eslint-disable-next-line no-alert
    if (place && hasContent(place) && !window.confirm(`Remove ${place.name} and its notes?`)) return;
    updateTrip((t) => ({ ...t, places: t.places.filter((p) => p.id !== id) }));
    setSelection(null);
  };

  const focusPoint = (p) => setFitRequest({ kind: 'point', lat: p.lat, lng: p.lng, n: Date.now() });

  // what a long press on the map can add
  const addOptions = () => {
    const options = [{ label: 'Add as a destination', kind: 'destination' }];
    const target = selection && trip?.places.find((p) => p.id === selection.id);
    if (target && selection.type === 'leg') options.unshift({ label: `Add as a stop on the drive to ${target.name}`, kind: 'stop' });
    if (target && selection.type === 'place') options.unshift({ label: `Add to things to do in ${target.name}`, kind: 'todo' });
    return options;
  };

  const onAdd = (kind, hit) => {
    if (kind === 'destination') addDestination(hit);
    else if (kind === 'stop' && selection) setPlace(selection.id)((p) => ({ ...p, leg: { ...p.leg, stops: [...p.leg.stops, newStop(hit)] } }));
    else if (kind === 'todo' && selection) setPlace(selection.id)((p) => ({ ...p, todos: [...p.todos, newTodo(hit.name, hit)] }));
  };

  const getInsets = () =>
    wide ? { top: 64, left: panelOpen ? PANEL_W + 24 : 0, right: 48, bottom: 0 } : { top: 60, left: 0, right: 0, bottom: sheetH };

  // ---------- the phone's sheet ----------
  // Dragged by its handle or anywhere in its top area (the trip's name row,
  // tabs, back row), except on buttons and fields. While dragging, the
  // panel's height is set straight on the element once per frame, without
  // re-rendering the page (and the map) on every move, so it follows the
  // finger. On release it settles at the nearest size, or the next one in
  // the direction of a quick flick.
  const onHandleDown = (e) => {
    if (wide || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const onHandle = Boolean(e.target.closest('.rt-handle'));
    if (!onHandle && e.target.closest('button, input, select, textarea, a, label, [role="tab"]')) return;
    drag.current = { y: e.clientY, h: sheetH, at: sheetH, moved: false, onHandle, v: 0, t: e.timeStamp, ly: e.clientY, frame: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onHandleMove = (e) => {
    const d = drag.current;
    const panel = panelRef.current;
    if (!d || !panel) return;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.abs(dy) > 4) {
      d.moved = true;
      panel.classList.add('is-dragging');
    }
    if (!d.moved) return;
    const dt = e.timeStamp - d.t;
    if (dt > 0) d.v = 0.7 * ((e.clientY - d.ly) / dt) + 0.3 * d.v; // px per ms, + is down
    d.t = e.timeStamp;
    d.ly = e.clientY;
    d.at = Math.max(PEEK - 40, Math.min(heights.full, d.h - dy));
    if (!d.frame) {
      d.frame = requestAnimationFrame(() => {
        d.frame = 0;
        panel.style.height = `${d.at}px`;
      });
    }
  };
  const onHandleUp = () => {
    const d = drag.current;
    drag.current = null;
    const panel = panelRef.current;
    if (!d || !panel) return;
    cancelAnimationFrame(d.frame);
    if (!d.moved) {
      if (d.onHandle) setSheet((s) => ({ peek: 'mid', mid: 'full', full: 'peek' })[s]);
      return;
    }
    const sizes = Object.entries(heights).sort((a, b) => a[1] - b[1]); // smallest first
    let next;
    if (Math.abs(d.v) > 0.4) {
      // a flick: the next size in its direction (up makes it taller)
      next = d.v < 0 ? sizes.find(([, hh]) => hh > d.at + 8) || sizes[sizes.length - 1] : [...sizes].reverse().find(([, hh]) => hh < d.at - 8) || sizes[0];
    } else {
      next = [...sizes].sort((a, b) => Math.abs(a[1] - d.at) - Math.abs(b[1] - d.at))[0];
    }
    panel.classList.remove('is-dragging');
    panel.style.height = `${next[1]}px`; // eases there (the panel's height transition)
    setSheet(next[0]);
  };

  // ---------- drawing ----------
  const index = selection && trip ? trip.places.findIndex((p) => p.id === selection.id) : -1;
  const totals = trip ? tripTotals(trip) : null;
  const days = trip ? totalDays(trip) : 0;
  const whole = trip && trip.places.length > 1 ? googleDirections(trip.places) : null;
  const near = trip?.places.length ? trip.places[trip.places.length - 1] : null;

  const header = trip && (
    <div className="rt-head">
      <input
        className="rt-trip-name"
        value={trip.name}
        aria-label="Trip name"
        onChange={(e) => updateTrip((t) => ({ ...t, name: e.target.value }))}
        onBlur={() => !trip.name.trim() && updateTrip((t) => ({ ...t, name: 'My road trip' }))}
      />
      <div className="rt-head-row">
        <label className="rt-date">
          <span>Starts</span>
          <input type="date" className="rt-input rt-input-date" value={trip.startDate} onChange={(e) => updateTrip((t) => ({ ...t, startDate: e.target.value }))} />
        </label>
        <button type="button" className="rt-btn rt-btn-small" onClick={() => setFitRequest({ kind: 'all', n: Date.now() })} disabled={!trip.places.length}>
          Whole trip
        </button>
        {whole && (
          <a className="rt-btn rt-btn-small rt-btn-google" href={whole} target="_blank" rel="noreferrer" title="Google Maps takes up to 9 stops in between">
            Google Maps ↗
          </a>
        )}
      </div>
      {trip.places.length > 1 && (
        <div className="rt-summary">
          {trip.places.length} places · {miles(totals.distance)} · {hours(totals.duration)} driving · {days} day{days === 1 ? '' : 's'}
          {totals.missing > 0 && ' (routing…)'}
        </div>
      )}
    </div>
  );

  let body;
  if (!trip) body = <p className="rt-empty">{store.loading ? 'Loading your trips…' : 'No trip open.'}</p>;
  else if (index >= 0 && selection.type === 'place')
    body = (
      <PlaceDetail
        trip={trip}
        index={index}
        onPlace={setPlace(selection.id)}
        onMovePlace={(by) => movePlace(selection.id, by)}
        onRemove={() => removePlace(selection.id)}
        onFocus={focusPoint}
        onOpenLeg={(id) => open({ type: 'leg', id })}
      />
    );
  else if (index > 0 && selection.type === 'leg')
    body = (
      <LegDetail
        trip={trip}
        index={index}
        routeState={routeStates[selection.id]}
        onPlace={setPlace(selection.id)}
        onFocus={focusPoint}
        onOpenPlace={(id) => open({ type: 'place', id })}
      />
    );
  else
    body = (
      <>
        <div className="rt-tabs">
          <button type="button" className={`rt-tab${tab === 'route' ? ' is-on' : ''}`} onClick={() => setTab('route')}>
            Route
          </button>
          <button type="button" className={`rt-tab${tab === 'days' ? ' is-on' : ''}`} onClick={() => setTab('days')}>
            Days
          </button>
        </div>
        {tab === 'route' ? (
          <RouteList trip={trip} routeStates={routeStates} onOpen={open} onAdd={addDestination} near={near} />
        ) : (
          <DaysList trip={trip} onOpen={open} />
        )}
        <p className="rt-hint">Tap a destination or a drive to add notes. Long-press the map (right-click on a computer) to add a spot.</p>
      </>
    );

  const detailOpen = index >= 0 && selection;
  const saveText = store.save === 'error' ? store.saveError || "Couldn't save" : SAVE_TEXT[store.save] || '';

  return (
    <div className={`roadtrip${wide ? ' is-wide' : ' is-narrow'}${wide && !panelOpen ? ' panel-closed' : ''}`}>
      <RoadTripMap
        trip={trip}
        selection={selection}
        onSelect={open}
        addOptions={addOptions}
        onAdd={onAdd}
        fitRequest={fitRequest}
        getInsets={getInsets}
        routesTick={routesTick}
      />

      <div className="rt-top">
        <Link to="/home" className="rt-btn rt-top-btn" title="Back to the portfolio">
          ←<span className="rt-wide-only"> Portfolio</span>
        </Link>
        <div className="rt-top-group">
          <button type="button" className={`rt-btn rt-top-btn${menu === 'trips' ? ' is-on' : ''}`} onClick={() => setMenu(menu === 'trips' ? null : 'trips')}>
            Trips ▾
          </button>
          {menu === 'trips' && <TripMenu store={store} onClose={() => setMenu(null)} />}
        </div>
        <div className="rt-top-fill" />
        {saveText && <span className={`rt-save rt-save-${store.save}`}>{saveText}</span>}
        <div className="rt-top-group">
          <button type="button" className={`rt-btn rt-top-btn${menu === 'account' ? ' is-on' : ''}`} onClick={() => setMenu(menu === 'account' ? null : 'account')}>
            {store.account === 'in' ? store.user?.username : 'Sign in'}
          </button>
          {menu === 'account' && <AccountMenu store={store} onClose={() => setMenu(null)} />}
        </div>
      </div>

      {(store.conflict || store.notice) && (
        <div className="rt-banner">
          {store.conflict ? (
            <>
              <span>This trip was changed on another device.</span>
              <button type="button" className="rt-btn rt-btn-small" onClick={() => resolveConflict('theirs')}>
                Use that copy
              </button>
              <button type="button" className="rt-btn rt-btn-small" onClick={() => resolveConflict('mine')}>
                Keep mine
              </button>
            </>
          ) : (
            <>
              <span>{store.notice}</span>
              <button type="button" className="rt-btn rt-btn-icon" aria-label="Dismiss" onClick={clearNotice}>
                ×
              </button>
            </>
          )}
        </div>
      )}

      {wide && !panelOpen && (
        <button type="button" className="rt-btn rt-panel-open" onClick={() => setPanelOpen(true)}>
          Plan ›
        </button>
      )}

      <aside
        ref={panelRef}
        className={`rt-panel${!wide ? ` sheet-${sheet}` : ''}`}
        style={wide ? undefined : { height: sheetH }}
      >
        <div
          className="rt-grab"
          onPointerDown={onHandleDown}
          onPointerMove={onHandleMove}
          onPointerUp={onHandleUp}
          onPointerCancel={onHandleUp}
        >
          {!wide && (
            <div className="rt-handle" role="button" aria-label="Resize the plan" tabIndex={0}>
              <span />
            </div>
          )}
          {detailOpen ? (
            <div className="rt-back-row">
              <button type="button" className="rt-btn rt-btn-small" onClick={() => setSelection(null)}>
                ‹ {trip.name}
              </button>
              {wide && (
                <button type="button" className="rt-btn rt-btn-icon" aria-label="Hide the plan" onClick={() => setPanelOpen(false)}>
                  ‹
                </button>
              )}
            </div>
          ) : (
            <>
              {wide && (
                <button type="button" className="rt-btn rt-btn-icon rt-panel-hide" aria-label="Hide the plan" onClick={() => setPanelOpen(false)}>
                  ‹
                </button>
              )}
              {header}
            </>
          )}
        </div>
        <div className="rt-scroll" ref={scroller}>
          {body}
        </div>
      </aside>
    </div>
  );
}
