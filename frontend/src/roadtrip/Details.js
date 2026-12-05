import { useLayoutEffect, useRef } from 'react';
import PlaceSearch from './PlaceSearch';
import { dateOfDay, dayRange, googleLeg, googlePlace, hours, miles, newStop, newTodo, timeline } from './tripModel';

// A text box that grows with what's written in it.
export function Note({ value, onChange, placeholder, minRows = 2 }) {
  const box = useRef(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [value]);
  return (
    <textarea
      ref={box}
      className="rt-input rt-note"
      rows={minRows}
      value={value || ''}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

const MapsLink = ({ href, children = 'Google Maps' }) =>
  href ? (
    <a className="rt-btn rt-btn-small rt-btn-google" href={href} target="_blank" rel="noreferrer">
      {children} ↗
    </a>
  ) : null;

const move = (list, index, by) => {
  const to = index + by;
  if (to < 0 || to >= list.length) return list;
  const next = list.slice();
  const [item] = next.splice(index, 1);
  next.splice(to, 0, item);
  return next;
};

// ---------- a destination ----------

export function PlaceDetail({ trip, index, onPlace, onMovePlace, onRemove, onFocus, onOpenLeg }) {
  const place = trip.places[index];
  const tl = timeline(trip)[index];
  const days = [];
  for (let k = 0; k < place.nights; k += 1) days.push(tl.arrive + k);
  const first = dateOfDay(trip, tl.arrive);
  const last = dateOfDay(trip, tl.depart);
  const setTodos = (fn) => onPlace((p) => ({ ...p, todos: fn(p.todos) }));

  let when;
  if (index === 0) when = place.nights ? `Start · ${dayRange(tl.arrive, tl.depart)}` : 'Start · Day 1';
  else if (!place.nights) when = `Day ${tl.arrive} · passing through`;
  else when = `${dayRange(tl.arrive, tl.depart)} · ${place.nights} night${place.nights > 1 ? 's' : ''}`;
  const dates = first && (place.nights ? `${first} – ${last}` : first);

  return (
    <div className="rt-detail">
      <div className="rt-detail-head">
        <span className={`rt-num${index === 0 ? ' is-start' : ''}`}>{index + 1}</span>
        <div className="rt-detail-title">
          <input
            className="rt-title-input"
            value={place.name}
            aria-label="Name"
            onChange={(e) => onPlace((p) => ({ ...p, name: e.target.value }))}
          />
          {place.detail && <div className="rt-sub">{place.detail}</div>}
        </div>
      </div>

      <div className="rt-when">
        <span>{when}</span>
        {dates && <span className="rt-muted"> · {dates}</span>}
      </div>

      <div className="rt-row rt-nights">
        <span className="rt-label-text">Nights here</span>
        <div className="rt-stepper">
          <button type="button" className="rt-btn rt-btn-icon" aria-label="One night less" disabled={!place.nights} onClick={() => onPlace((p) => ({ ...p, nights: Math.max(0, p.nights - 1) }))}>
            −
          </button>
          <span className="rt-stepper-value">{place.nights}</span>
          <button type="button" className="rt-btn rt-btn-icon" aria-label="One more night" onClick={() => onPlace((p) => ({ ...p, nights: Math.min(60, p.nights + 1) }))}>
            +
          </button>
        </div>
        {index < trip.places.length - 1 && <span className="rt-muted rt-small">Leave on day {tl.depart}</span>}
      </div>

      <div className="rt-actions">
        <MapsLink href={googlePlace(place)} />
        {index > 0 && (
          <button type="button" className="rt-btn rt-btn-small" onClick={() => onOpenLeg(place.id)}>
            Drive here
          </button>
        )}
        <button type="button" className="rt-btn rt-btn-small" disabled={index === 0} onClick={() => onMovePlace(-1)}>
          ↑ Earlier
        </button>
        <button type="button" className="rt-btn rt-btn-small" disabled={index === trip.places.length - 1} onClick={() => onMovePlace(1)}>
          ↓ Later
        </button>
        <button type="button" className="rt-btn rt-btn-small rt-btn-danger" onClick={onRemove}>
          Remove
        </button>
      </div>

      <section className="rt-section">
        <h3>Notes</h3>
        <Note value={place.notes} placeholder="Where you're staying, reservations, anything…" onChange={(notes) => onPlace((p) => ({ ...p, notes }))} />
      </section>

      <section className="rt-section">
        <h3>Things to do{place.todos.length ? ` · ${place.todos.filter((t) => t.done).length}/${place.todos.length}` : ''}</h3>
        <PlaceSearch
          placeholder={`Search near ${place.name} or type a note`}
          near={{ lat: place.lat, lng: place.lng, zoom: 12 }}
          allowText
          onPick={(hit) => setTodos((list) => [...list, newTodo(hit.name, hit)])}
          onText={(text) => setTodos((list) => [...list, newTodo(text)])}
        />
        {place.todos.length > 0 && (
          <ul className="rt-list">
            {place.todos.map((todo, i) => (
              <li key={todo.id} className={`rt-item${todo.done ? ' is-done' : ''}`}>
                <input
                  type="checkbox"
                  className="rt-check"
                  checked={todo.done}
                  aria-label="Done"
                  onChange={() => setTodos((list) => list.map((t) => (t.id === todo.id ? { ...t, done: !t.done } : t)))}
                />
                <div className="rt-item-body">
                  <input
                    className="rt-item-text"
                    value={todo.text}
                    onChange={(e) => setTodos((list) => list.map((t) => (t.id === todo.id ? { ...t, text: e.target.value } : t)))}
                  />
                  {todo.detail && <div className="rt-sub">{todo.detail}</div>}
                </div>
                <div className="rt-item-tools">
                  {Number.isFinite(todo.lat) && (
                    <>
                      <button type="button" className="rt-btn rt-btn-icon" title="Show on the map" onClick={() => onFocus(todo)}>
                        ◎
                      </button>
                      <a className="rt-btn rt-btn-icon" title="Open in Google Maps" href={googlePlace(todo)} target="_blank" rel="noreferrer">
                        ↗
                      </a>
                    </>
                  )}
                  <button type="button" className="rt-btn rt-btn-icon" title="Move up" disabled={i === 0} onClick={() => setTodos((list) => move(list, i, -1))}>
                    ↑
                  </button>
                  <button type="button" className="rt-btn rt-btn-icon" title="Remove" onClick={() => setTodos((list) => list.filter((t) => t.id !== todo.id))}>
                    ×
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {days.length > 0 && (
        <section className="rt-section">
          <h3>Day by day</h3>
          {days.map((d, k) => (
            <div key={d} className="rt-day-plan" data-day={d}>
              <div className="rt-day-plan-title">
                Day {d}
                {dateOfDay(trip, d) && <span className="rt-muted"> · {dateOfDay(trip, d)}</span>}
                {k === 0 && index > 0 && <span className="rt-muted"> · arrive</span>}
              </div>
              <Note
                value={place.dayNotes[k]}
                minRows={1}
                placeholder="The plan for this day"
                onChange={(text) =>
                  onPlace((p) => {
                    const dayNotes = p.dayNotes.slice();
                    while (dayNotes.length <= k) dayNotes.push('');
                    dayNotes[k] = text;
                    return { ...p, dayNotes };
                  })
                }
              />
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

// ---------- the drive to a destination ----------

export function LegDetail({ trip, index, routeState, onPlace, onFocus, onOpenPlace }) {
  const from = trip.places[index - 1];
  const to = trip.places[index];
  const { leg } = to;
  const day = timeline(trip)[index].arrive;
  const date = dateOfDay(trip, day, { weekday: 'long', month: 'short', day: 'numeric' });
  const setLeg = (fn) => onPlace((p) => ({ ...p, leg: fn(p.leg) }));
  const setStops = (fn) => setLeg((l) => ({ ...l, stops: fn(l.stops) }));
  const middle = { lat: (from.lat + to.lat) / 2, lng: (from.lng + to.lng) / 2, zoom: 7 };

  let stats;
  if (routeState === 'loading' && !leg.route) stats = 'Finding the driving route…';
  else if (routeState === 'error') stats = "Couldn't find a driving route (shown as a straight line).";
  else if (leg.route) stats = `${miles(leg.route.distance)} · ${hours(leg.route.duration)} driving`;
  else stats = 'Finding the driving route…';

  return (
    <div className="rt-detail">
      <div className="rt-when rt-when-top">
        Day {day}
        {date && <span className="rt-muted"> · {date}</span>}
      </div>
      <div className="rt-leg-title">
        <button type="button" className="rt-link" onClick={() => onOpenPlace(from.id)}>
          {from.name}
        </button>
        <span className="rt-arrow">→</span>
        <button type="button" className="rt-link" onClick={() => onOpenPlace(to.id)}>
          {to.name}
        </button>
      </div>
      <div className="rt-stats">{stats}</div>
      <div className="rt-actions">
        <MapsLink href={googleLeg(trip, index)}>Directions in Google Maps</MapsLink>
      </div>

      <section className="rt-section">
        <h3>Stops along the way</h3>
        <PlaceSearch placeholder="Add a stop: gas, food, a sight…" near={middle} onPick={(hit) => setStops((list) => [...list, newStop(hit)])} />
        {leg.stops.length > 0 && (
          <ol className="rt-list rt-stops">
            {leg.stops.map((stop, i) => (
              <li key={stop.id} className="rt-item rt-stop-item">
                <span className="rt-stop-mark" />
                <div className="rt-item-body">
                  <button type="button" className="rt-link rt-item-name" onClick={() => onFocus(stop)}>
                    {stop.name}
                  </button>
                  {stop.detail && <div className="rt-sub">{stop.detail}</div>}
                  <input
                    className="rt-input rt-input-small"
                    value={stop.notes}
                    placeholder="Note"
                    onChange={(e) => setStops((list) => list.map((s) => (s.id === stop.id ? { ...s, notes: e.target.value } : s)))}
                  />
                </div>
                <div className="rt-item-tools">
                  <a className="rt-btn rt-btn-icon" title="Open in Google Maps" href={googlePlace(stop)} target="_blank" rel="noreferrer">
                    ↗
                  </a>
                  <button type="button" className="rt-btn rt-btn-icon" title="Earlier" disabled={i === 0} onClick={() => setStops((list) => move(list, i, -1))}>
                    ↑
                  </button>
                  <button type="button" className="rt-btn rt-btn-icon" title="Later" disabled={i === leg.stops.length - 1} onClick={() => setStops((list) => move(list, i, 1))}>
                    ↓
                  </button>
                  <button type="button" className="rt-btn rt-btn-icon" title="Remove" onClick={() => setStops((list) => list.filter((s) => s.id !== stop.id))}>
                    ×
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
      </section>

      <section className="rt-section">
        <h3>Notes for the drive</h3>
        <Note value={leg.notes} placeholder="Leave by 8, playlist, who's driving…" onChange={(notes) => setLeg((l) => ({ ...l, notes }))} />
      </section>
    </div>
  );
}
