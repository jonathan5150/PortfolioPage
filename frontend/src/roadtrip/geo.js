// Place search and driving routes, from free public services (no keys):
//   Photon (photon.komoot.io): place search as you type, and "what's here?"
//   OSRM (router.project-osrm.org): driving routes. Its public server asks for
//   at most one request a second, so routes are fetched one at a time, and
//   kept: a short version in the trip itself (so every device draws it at
//   once) and the full one in this browser.

const PHOTON = 'https://photon.komoot.io';
const OSRM = 'https://router.project-osrm.org/route/v1/driving';

// ---------- search ----------

const US_STATES = {
  Alabama: 'AL', Alaska: 'AK', Arizona: 'AZ', Arkansas: 'AR', California: 'CA', Colorado: 'CO', Connecticut: 'CT',
  Delaware: 'DE', Florida: 'FL', Georgia: 'GA', Hawaii: 'HI', Idaho: 'ID', Illinois: 'IL', Indiana: 'IN', Iowa: 'IA',
  Kansas: 'KS', Kentucky: 'KY', Louisiana: 'LA', Maine: 'ME', Maryland: 'MD', Massachusetts: 'MA', Michigan: 'MI',
  Minnesota: 'MN', Mississippi: 'MS', Missouri: 'MO', Montana: 'MT', Nebraska: 'NE', Nevada: 'NV', 'New Hampshire': 'NH',
  'New Jersey': 'NJ', 'New Mexico': 'NM', 'New York': 'NY', 'North Carolina': 'NC', 'North Dakota': 'ND', Ohio: 'OH',
  Oklahoma: 'OK', Oregon: 'OR', Pennsylvania: 'PA', 'Rhode Island': 'RI', 'South Carolina': 'SC', 'South Dakota': 'SD',
  Tennessee: 'TN', Texas: 'TX', Utah: 'UT', Vermont: 'VT', Virginia: 'VA', Washington: 'WA', 'West Virginia': 'WV',
  Wisconsin: 'WI', Wyoming: 'WY', 'District of Columbia': 'DC',
};

const toHit = (feature) => {
  const p = feature.properties || {};
  const [lng, lat] = feature.geometry?.coordinates || [];
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const us = p.countrycode === 'US';
  const street = [p.housenumber, p.street].filter(Boolean).join(' ');
  const name = p.name || street || p.city || p.county || p.state || 'Dropped pin';
  const state = us ? US_STATES[p.state] || p.state : p.state;
  const parts = [];
  if (street && street !== name) parts.push(street);
  if (p.city && p.city !== name) parts.push(p.city);
  if (state && state !== name) parts.push(state);
  if (!us && p.country && p.country !== name) parts.push(p.country);
  const kind = p.osm_value && !['city', 'town', 'village', 'yes'].includes(p.osm_value) ? p.osm_value.replace(/_/g, ' ') : '';
  return { name, detail: parts.join(', '), kind, lat, lng, key: `${p.osm_type}${p.osm_id}` };
};

export const searchPlaces = async (query, { near, signal } = {}) => {
  const params = new URLSearchParams({ q: query, limit: '7', lang: 'en' });
  if (near) {
    params.set('lat', near.lat.toFixed(4));
    params.set('lon', near.lng.toFixed(4));
    // how far the bias reaches: a region for destinations, a city for things to do
    params.set('zoom', String(near.zoom || 10));
    params.set('location_bias_scale', '0.3');
  }
  const response = await fetch(`${PHOTON}/api/?${params}`, { signal });
  if (!response.ok) throw new Error('Search is unavailable right now.');
  const data = await response.json();
  const seen = new Set();
  return (data.features || [])
    .map(toHit)
    .filter((hit) => hit && !seen.has(`${hit.name}|${hit.detail}`) && seen.add(`${hit.name}|${hit.detail}`));
};

export const whatsHere = async (lat, lng) => {
  try {
    const response = await fetch(`${PHOTON}/reverse?lat=${lat}&lon=${lng}&lang=en`);
    const data = await response.json();
    const hit = data.features?.[0] && toHit(data.features[0]);
    if (hit) return { ...hit, lat, lng };
  } catch {
    // fall through to a plain pin
  }
  return { name: 'Dropped pin', detail: `${lat.toFixed(4)}, ${lng.toFixed(4)}`, lat, lng };
};

// ---------- polylines (Google's encoding, 5 decimals) ----------

export const decodePolyline = (text) => {
  const points = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < text.length) {
    for (let k = 0; k < 2; k += 1) {
      let shift = 0;
      let result = 0;
      let byte;
      do {
        byte = text.charCodeAt(index) - 63;
        index += 1;
        result |= (byte & 0x1f) << shift;
        shift += 5;
      } while (byte >= 0x20 && index < text.length);
      const delta = result & 1 ? ~(result >> 1) : result >> 1;
      if (k === 0) lat += delta;
      else lng += delta;
    }
    points.push([lat / 1e5, lng / 1e5]);
  }
  return points;
};

const encodeValue = (value) => {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let out = '';
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  return out + String.fromCharCode(v + 63);
};

export const encodePolyline = (points) => {
  let lastLat = 0;
  let lastLng = 0;
  return points
    .map(([lat, lng]) => {
      const a = Math.round(lat * 1e5);
      const b = Math.round(lng * 1e5);
      const piece = encodeValue(a - lastLat) + encodeValue(b - lastLng);
      lastLat = a;
      lastLng = b;
      return piece;
    })
    .join('');
};

// fewer points that still follow the line within `tolerance` degrees
const simplify = (points, tolerance) => {
  if (points.length < 3) return points;
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const [ay, ax] = points[first];
    const [by, bx] = points[last];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy || 1e-12;
    let maxD = 0;
    let at = -1;
    for (let i = first + 1; i < last; i += 1) {
      const [py, px] = points[i];
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
      const ex = ax + t * dx - px;
      const ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > maxD) {
        maxD = d;
        at = i;
      }
    }
    if (at > 0 && maxD > tolerance * tolerance) {
      keep[at] = 1;
      stack.push([first, at], [at, last]);
    }
  }
  return points.filter((_, i) => keep[i]);
};

// ---------- routes ----------

const FULL_KEY = 'roadtrip:routes';
const FULL_MAX = 60;
let full = null; // key -> encoded full polyline, most recent last

const fullCache = () => {
  if (!full) {
    try {
      full = new Map(JSON.parse(window.localStorage.getItem(FULL_KEY) || '[]'));
    } catch {
      full = new Map();
    }
  }
  return full;
};

const rememberFull = (key, poly) => {
  const cache = fullCache();
  cache.delete(key);
  cache.set(key, poly);
  while (cache.size > FULL_MAX) cache.delete(cache.keys().next().value);
  try {
    window.localStorage.setItem(FULL_KEY, JSON.stringify([...cache]));
  } catch {
    // full storage: the short version in the trip still draws
    cache.clear();
    window.localStorage.removeItem(FULL_KEY);
  }
};

export const fullRoute = (key) => {
  const poly = fullCache().get(key);
  return poly ? decodePolyline(poly) : null;
};

// one request at a time, a little over a second apart
let queue = Promise.resolve();
let lastAt = 0;
const inFlight = new Map();

const fetchRoute = (key, points) => {
  if (inFlight.has(key)) return inFlight.get(key);
  const job = (queue = queue
    .catch(() => {})
    .then(async () => {
      const wait = lastAt + 1100 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      lastAt = Date.now();
      const coords = points.map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';');
      const response = await fetch(`${OSRM}/${coords}?overview=full&geometries=polyline`);
      const data = await response.json().catch(() => null);
      if (!response.ok || data?.code !== 'Ok' || !data.routes?.[0]) {
        throw new Error(data?.message || 'No driving route found.');
      }
      const route = data.routes[0];
      rememberFull(key, route.geometry);
      const line = decodePolyline(route.geometry);
      return {
        key,
        distance: route.distance,
        duration: route.duration,
        poly: encodePolyline(simplify(line, 0.004)),
      };
    }));
  inFlight.set(key, job);
  job.finally(() => inFlight.delete(key)).catch(() => {});
  return job;
};

export const getRoute = (key, points) => fetchRoute(key, points);

// a route the trip already has, missing only its full drawing on this device
export const fetchFullRoute = (key, points) => (fullCache().has(key) ? Promise.resolve() : fetchRoute(key, points));
