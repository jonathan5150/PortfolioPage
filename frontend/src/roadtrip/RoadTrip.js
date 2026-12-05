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
  const [dragH, setDragH] = useState(null);
  const [fitRequest, setFitRequest] = useState(null);
  const [routeStates, setRouteStates] = useState({});
  const [routesTick, setRoutesTick] = useState(0);
  const requested = useRef(new Set());
  const scroller = useRef(null);
  const drag = useRef(null);

  const heights = { peek: PEEK, mid: Math.round(h * 0.48), full: h - 64 };
  const sheetH = dragH ?? heights[sheet];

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
  const onHandleDown = (e) => {
    drag.current = { y: e.clientY, h: sheetH, moved: false };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onHandleMove = (e) => {
    const d = drag.current;
    if (!d) return;
    const dy = e.clientY - d.y;
    if (Math.abs(dy) > 5) d.moved = true;
    if (d.moved) setDragH(Math.max(PEEK - 40, Math.min(heights.full, d.h - dy)));
  };
  const onHandleUp = () => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      setSheet((s) => ({ peek: 'mid', mid: 'full', full: 'peek' })[s]);
      return;
    }
    const at = dragH ?? d.h;
    const nearest = Object.entries(heights).sort((a, b) => Math.abs(a[1] - at) - Math.abs(b[1] - at))[0][0];
    setSheet(nearest);
    setDragH(null);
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
        className={`rt-panel${dragH !== null ? ' is-dragging' : ''}${!wide ? ` sheet-${sheet}` : ''}`}
        style={wide ? undefined : { height: sheetH }}
      >
        {!wide && (
          <div
            className="rt-handle"
            role="button"
            aria-label="Resize the plan"
            tabIndex={0}
            onPointerDown={onHandleDown}
            onPointerMove={onHandleMove}
            onPointerUp={onHandleUp}
            onPointerCancel={onHandleUp}
          >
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
        <div className="rt-scroll" ref={scroller}>
          {body}
        </div>
      </aside>
    </div>
  );
}
