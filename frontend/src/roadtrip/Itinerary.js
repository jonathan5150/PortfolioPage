import PlaceSearch from './PlaceSearch';
import { dateOfDay, dayList, dayRange, hours, miles, timeline } from './tripModel';

const US_CENTER = { lat: 39.5, lng: -94, zoom: 4 };

const nightsText = (n) => (n ? `${n} night${n > 1 ? 's' : ''}` : 'passing through');

// ---------- ROUTE: destinations and the drives between them ----------

export function RouteList({ trip, routeStates, onOpen, onAdd, near }) {
  const tl = timeline(trip);
  return (
    <div className="rt-route">
      {!trip.places.length && <p className="rt-empty">Where does the trip start? Search for a city or address, or long-press the map.</p>}
      <ol className="rt-stops-list">
        {trip.places.map((place, i) => {
          const t = tl[i];
          const date = dateOfDay(trip, t.arrive);
          const { route } = place.leg;
          const state = routeStates[place.id];
          return (
            <li key={place.id}>
              {i > 0 && (
                <button type="button" className="rt-leg-row" onClick={() => onOpen({ type: 'leg', id: place.id })}>
                  <span className="rt-leg-line" />
                  <span className="rt-leg-text">
                    <strong>Day {t.arrive}</strong>
                    {route ? ` · ${miles(route.distance)} · ${hours(route.duration)}` : state === 'error' ? ' · no route' : ' · routing…'}
                    {place.leg.stops.length > 0 && ` · ${place.leg.stops.length} stop${place.leg.stops.length > 1 ? 's' : ''}`}
                    {place.leg.notes && ' · ✎'}
                  </span>
                </button>
              )}
              <button type="button" className="rt-place-row" onClick={() => onOpen({ type: 'place', id: place.id })}>
                <span className={`rt-num${i === 0 ? ' is-start' : ''}`}>{i + 1}</span>
                <span className="rt-place-text">
                  <span className="rt-place-name">{place.name}</span>
                  <span className="rt-place-meta">
                    {i === 0 && !place.nights ? 'Start' : `${dayRange(t.arrive, t.depart)} · ${nightsText(place.nights)}`}
                    {date && ` · ${date}`}
                    {place.todos.length > 0 && ` · ${place.todos.length} to do`}
                  </span>
                </span>
                <span className="rt-chevron">›</span>
              </button>
            </li>
          );
        })}
      </ol>
      <div className="rt-add">
        <PlaceSearch placeholder={trip.places.length ? 'Add the next destination' : 'Starting point'} near={near ? { lat: near.lat, lng: near.lng, zoom: 5 } : US_CENTER} onPick={onAdd} />
      </div>
    </div>
  );
}

// ---------- DAYS: the trip one day at a time ----------

export function DaysList({ trip, onOpen }) {
  const days = dayList(trip);
  if (!days.length) return <p className="rt-empty">Add a starting point and a destination to see the trip day by day.</p>;
  return (
    <ol className="rt-days">
      {days.map(({ day, legs, stay, stayIndex }) => {
        const date = dateOfDay(trip, day);
        const stayPlace = stay === null ? null : trip.places[stay];
        const plan = stayPlace?.dayNotes[stayIndex];
        return (
          <li key={day} className="rt-day">
            <div className="rt-day-head">
              <strong>Day {day}</strong>
              {date && <span className="rt-muted"> · {date}</span>}
            </div>
            {legs.map((i) => {
              const place = trip.places[i];
              const { route } = place.leg;
              return (
                <button key={place.id} type="button" className="rt-day-line is-drive" onClick={() => onOpen({ type: 'leg', id: place.id })}>
                  <span className="rt-day-icon">🚗</span>
                  <span>
                    {trip.places[i - 1].name} → {place.name}
                    {route && <span className="rt-muted"> · {miles(route.distance)} · {hours(route.duration)}</span>}
                    {place.leg.stops.length > 0 && <span className="rt-muted"> · via {place.leg.stops.map((s) => s.name).join(', ')}</span>}
                  </span>
                </button>
              );
            })}
            {stayPlace && (
              <button type="button" className="rt-day-line" onClick={() => onOpen({ type: 'place', id: stayPlace.id, day })}>
                <span className="rt-day-icon">{legs.length ? '🛏' : '📍'}</span>
                <span>
                  {legs.length ? `Night in ${stayPlace.name}` : `In ${stayPlace.name}`}
                  {plan && <span className="rt-day-plan-preview">{plan}</span>}
                </span>
              </button>
            )}
            {!stayPlace && !legs.length && <div className="rt-day-line rt-muted">Nothing planned</div>}
          </li>
        );
      })}
    </ol>
  );
}
