// The road trip itself: plain data, saved whole (locally or to the account).
//
// trip = {
//   v: 1, name, startDate: 'YYYY-MM-DD' | '',
//   places: [            // in driving order; places[0] is where the trip starts
//     { id, name, detail, lat, lng,
//       nights,          // nights spent here (0: passing through)
//       notes,
//       todos: [ { id, text, done, name?, detail?, lat?, lng? } ],   // things to do here
//       dayNotes: [ '' ], // a plan for each day here (one per night)
//       leg: {           // the drive here from the place before (unused on places[0])
//         notes,
//         stops: [ { id, name, detail, lat, lng, notes } ],          // stops along the way
//         route: { key, distance, duration, poly } | null,           // cached driving route
//       } },
//   ],
// }
//
// Days: the trip starts on day 1 at places[0]. Arriving at a place on day d
// with n nights, you leave (and drive the next leg) on day d + n.

export const newId = (length = 14) => {
  const bytes = new Uint8Array(length);
  window.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => '0123456789abcdefghijklmnopqrstuvwxyz'[b % 36]).join('');
};

export const emptyTrip = (name = 'My road trip') => ({ v: 1, name, startDate: '', places: [] });

export const newPlace = (hit) => ({
  id: newId(10),
  name: hit.name,
  detail: hit.detail || '',
  lat: hit.lat,
  lng: hit.lng,
  nights: 0,
  notes: '',
  todos: [],
  dayNotes: [],
  leg: { notes: '', stops: [], route: null },
});

export const newStop = (hit) => ({ id: newId(10), name: hit.name, detail: hit.detail || '', lat: hit.lat, lng: hit.lng, notes: '' });

export const newTodo = (text, hit) =>
  hit
    ? { id: newId(10), text: hit.name, done: false, name: hit.name, detail: hit.detail || '', lat: hit.lat, lng: hit.lng }
    : { id: newId(10), text, done: false };

// a trip read from storage or the server, with anything missing filled in
export const normalizeTrip = (data, fallbackName = 'My road trip') => {
  const trip = data && typeof data === 'object' ? data : {};
  return {
    v: 1,
    name: typeof trip.name === 'string' && trip.name.trim() ? trip.name : fallbackName,
    startDate: typeof trip.startDate === 'string' ? trip.startDate : '',
    places: (Array.isArray(trip.places) ? trip.places : [])
      .filter((p) => p && Number.isFinite(p.lat) && Number.isFinite(p.lng))
      .map((p) => ({
        ...newPlace({ name: p.name || 'Somewhere', detail: p.detail, lat: p.lat, lng: p.lng }),
        ...p,
        nights: Math.max(0, Math.min(60, Number(p.nights) || 0)),
        todos: Array.isArray(p.todos) ? p.todos : [],
        dayNotes: Array.isArray(p.dayNotes) ? p.dayNotes : [],
        leg: { notes: '', route: null, ...(p.leg || {}), stops: Array.isArray(p.leg?.stops) ? p.leg.stops : [] },
      })),
  };
};

// ---------- days ----------

// for each place: the day you get there and the day you leave
export const timeline = (trip) => {
  let day = 1;
  return trip.places.map((p) => {
    const arrive = day;
    day += p.nights || 0;
    return { arrive, depart: day, nights: p.nights || 0 };
  });
};

export const totalDays = (trip) => {
  const tl = timeline(trip);
  return tl.length ? tl[tl.length - 1].depart : 0;
};

// every day of the trip: the drives that day and where you spend the night
export const dayList = (trip) => {
  const tl = timeline(trip);
  const days = [];
  for (let d = 1; d <= totalDays(trip); d += 1) {
    const legs = [];
    let stay = null;
    tl.forEach((t, i) => {
      if (i > 0 && t.arrive === d) legs.push(i);
      if (t.arrive <= d && d < t.depart) stay = i;
    });
    days.push({ day: d, legs, stay, stayIndex: stay === null ? null : d - tl[stay].arrive });
  }
  return days;
};

const parseDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

// "Sat, Jun 5" for a day of the trip, or '' with no start date
export const dateOfDay = (trip, day, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => {
  const start = parseDate(trip.startDate);
  if (!start) return '';
  const date = new Date(start.getFullYear(), start.getMonth(), start.getDate() + day - 1);
  return date.toLocaleDateString(undefined, opts);
};

export const dayRange = (a, b) => (a === b ? `Day ${a}` : `Days ${a}–${b}`);

// ---------- numbers ----------

export const miles = (meters) => {
  if (!Number.isFinite(meters)) return '';
  const mi = meters / 1609.344;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi).toLocaleString()} mi`;
};

export const hours = (seconds) => {
  if (!Number.isFinite(seconds)) return '';
  const total = Math.round(seconds / 60);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
};

export const tripTotals = (trip) => {
  let distance = 0;
  let duration = 0;
  let missing = 0;
  trip.places.slice(1).forEach((p) => {
    if (p.leg.route) {
      distance += p.leg.route.distance;
      duration += p.leg.route.duration;
    } else missing += 1;
  });
  return { distance, duration, missing };
};

// ---------- the route a leg follows ----------

export const legPoints = (trip, index) => {
  const from = trip.places[index - 1];
  const to = trip.places[index];
  if (!from || !to) return [];
  return [from, ...to.leg.stops, to].map((p) => [p.lat, p.lng]);
};

export const routeKey = (points) => points.map(([lat, lng]) => `${lat.toFixed(5)},${lng.toFixed(5)}`).join(';');

// ---------- Google Maps links (no key needed) ----------

const ll = (p) => `${p.lat},${p.lng}`;

export const googlePlace = (p) => {
  const text = [p.name, p.detail].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(text || ll(p))}`;
};

export const googleDirections = (points) => {
  if (points.length < 2) return null;
  const [origin, ...rest] = points;
  const destination = rest.pop();
  // Google takes up to 9 stops in between
  const via = rest.slice(0, 9);
  const params = new URLSearchParams({ api: '1', origin: ll(origin), destination: ll(destination), travelmode: 'driving' });
  if (via.length) params.set('waypoints', via.map(ll).join('|'));
  return `https://www.google.com/maps/dir/?${params}`;
};

export const googleLeg = (trip, index) => {
  const from = trip.places[index - 1];
  const to = trip.places[index];
  return from && to ? googleDirections([from, ...to.leg.stops, to]) : null;
};
