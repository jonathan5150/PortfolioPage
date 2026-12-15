// Kickoff conditions for the top of each game card: stadium, sky, temperature
// and wind. Weather comes from Open-Meteo (open-meteo.com: free, no API key,
// browser-friendly): the stadium's city is geocoded once, then the hourly
// forecast is read at the kickoff hour (temperature and wind) and across the
// whole game, kickoff to three hours later (the sky shown is the game's worst,
// and how hard it rains or snows). Indoor stadiums skip the weather.
import { fetchJson } from '../../shared/api/http';

const HOUR = 60 * 60 * 1000;
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';

const STATES = {
  AL: 'Alabama', AZ: 'Arizona', CA: 'California', CO: 'Colorado', FL: 'Florida', GA: 'Georgia',
  IL: 'Illinois', IN: 'Indiana', LA: 'Louisiana', MA: 'Massachusetts', MD: 'Maryland', MI: 'Michigan',
  MN: 'Minnesota', MO: 'Missouri', NC: 'North Carolina', NJ: 'New Jersey', NV: 'Nevada', NY: 'New York',
  OH: 'Ohio', PA: 'Pennsylvania', TN: 'Tennessee', TX: 'Texas', WA: 'Washington', WI: 'Wisconsin',
  DC: 'District of Columbia', VA: 'Virginia',
};

// WMO weather codes -> short label and icon.
export const describeWeatherCode = (code) => {
  if (code === null || code === undefined) return null;
  if (code === 0) return { text: 'Clear', icon: '☀️' };
  if (code <= 2) return { text: 'Partly cloudy', icon: '⛅' };
  if (code === 3) return { text: 'Cloudy', icon: '☁️' };
  if (code <= 48) return { text: 'Fog', icon: '🌫️' };
  if (code <= 57) return { text: 'Drizzle', icon: '🌦️' };
  if (code <= 67) return { text: 'Rain', icon: '🌧️' };
  if (code <= 77) return { text: 'Snow', icon: '❄️' };
  if (code <= 82) return { text: 'Showers', icon: '🌧️' };
  if (code <= 86) return { text: 'Snow showers', icon: '🌨️' };
  return { text: 'Storms', icon: '⛈️' };
};

// the eight main points only (no "ENE")
const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
export const compass = (degrees) =>
  degrees === null || degrees === undefined ? '' : COMPASS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8];

const geocodeCache = new Map();

// "Kansas City", "MO" -> { latitude, longitude }
const locate = (city, state) => {
  const key = `${city}|${state || ''}`;
  if (!geocodeCache.has(key)) {
    const query = new URLSearchParams({ name: city, count: '10', language: 'en', format: 'json', countryCode: 'US' });
    geocodeCache.set(
      key,
      fetchJson(`${GEOCODE}?${query}`, { ttlMs: 24 * HOUR }).then((json) => {
        const results = json?.results || [];
        const stateName = STATES[state] || state;
        const match = results.find((r) => !stateName || r.admin1 === stateName) || results[0];
        return match ? { latitude: match.latitude, longitude: match.longitude } : null;
      })
    );
  }
  return geocodeCache.get(key);
};

// How long a game's weather is read for: kickoff to three hours later.
export const GAME_HOURS = 3;

// Weather codes heavy enough on their own (heavy rain, freezing rain or snow,
// violent showers, heavy snow showers, thunderstorms) and moderate ones.
const HEAVY_CODES = new Set([65, 67, 75, 82, 86, 95, 96, 99]);
const MODERATE_CODES = new Set([57, 63, 66, 73, 81, 85]);

// How hard it rains (or snows) during the game, from the hours it covers:
// 'heavy' (passing and footing suffer: 4+ mm in an hour, 8+ mm over the game,
// or a heavy / thunderstorm code), 'mild' (1+ mm an hour, 2.5+ mm, or a
// moderate code), 'light' (any at all), or null (dry).
export const rainLevel = (hours) => {
  const amounts = hours.map((h) => h.precipitation || 0);
  const codes = hours.map((h) => h.code ?? 0);
  const peak = Math.max(0, ...amounts);
  const total = amounts.reduce((a, b) => a + b, 0);
  if (peak >= 4 || total >= 8 || codes.some((c) => HEAVY_CODES.has(c))) return 'heavy';
  if (peak >= 1 || total >= 2.5 || codes.some((c) => MODERATE_CODES.has(c))) return 'mild';
  if (total > 0.05 || codes.some((c) => c >= 51)) return 'light';
  return null;
};

// How much the wind matters, from its strongest during the game (mph):
// 'heavy' (over 15: red), 'mild' (11-15: orange), else 'none' (10 or less:
// white). Jonathan's bands, Dec 14 (no yellow for wind).
export const WIND_HEAVY_MPH = 16;
export const WIND_MILD_MPH = 11;
export const WIND_LIGHT_MPH = Infinity;
export const windLevel = (w) => {
  if (!w || (w.wind === null && w.windMax === null)) return null;
  // rounded like the number shown ("11 mph" is orange even at 10.6)
  const top = Math.round(Math.max(w.wind || 0, w.windMax || 0));
  if (top >= WIND_HEAVY_MPH) return 'heavy';
  if (top >= WIND_MILD_MPH) return 'mild';
  if (top >= WIND_LIGHT_MPH) return 'light';
  return 'none';
};

// Whether what falls during the game is mostly snow: Open-Meteo's snowfall (cm
// of snow; about 0.7 cm a mm of water) against all the precipitation (mm of
// water), or, with no amounts, snow weather codes (71-77, 85-86) outnumbering
// rain ones (51-67, 80-82, 95-99). (The sky shown is the worst code, which
// can be rain showers on a mostly snowy day, Dec 14.)
const SNOW_CODE = (c) => (c >= 71 && c <= 77) || c === 85 || c === 86;
const RAIN_CODE = (c) => (c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95;
export const isSnow = (hours) => {
  const water = hours.reduce((n, h) => n + (h.precipitation || 0), 0);
  const snowWater = hours.reduce((n, h) => n + (h.snowfall || 0), 0) / 0.7;
  if (water > 0.05) return snowWater >= water / 2;
  const snowy = hours.filter((h) => SNOW_CODE(h.code)).length;
  return snowy > 0 && snowy >= hours.filter((h) => RAIN_CODE(h.code)).length;
};

// Temperature and wind at the forecast hour closest to kickoff; the sky (the
// worst weather code), rain level and strongest wind over the game's hours.
export const conditionsAtKickoff = (json, kickoff) => {
  const times = json?.hourly?.time || [];
  if (!times.length) return null;
  const target = new Date(kickoff).getTime();
  let best = 0;
  times.forEach((t, i) => {
    if (Math.abs(new Date(`${t}Z`).getTime() - target) < Math.abs(new Date(`${times[best]}Z`).getTime() - target)) best = i;
  });
  const h = json.hourly;
  // the game's hours: the kickoff hour and the ones that start before it ends
  const end = target + GAME_HOURS * HOUR;
  const startHour = new Date(`${times[best]}Z`).getTime();
  const game = [];
  times.forEach((t, i) => {
    const at = new Date(`${t}Z`).getTime();
    if (at >= startHour && at < end) {
      game.push({
        code: h.weather_code?.[i] ?? null,
        precipitation: h.precipitation?.[i] ?? 0,
        snowfall: h.snowfall?.[i] ?? 0,
        wind: h.wind_speed_10m?.[i],
      });
    }
  });
  const worst = Math.max(...game.map((g) => g.code ?? -1));
  const sky = describeWeatherCode(worst >= 0 ? worst : h.weather_code?.[best]);
  const winds = game.map((g) => g.wind).filter((v) => v !== null && v !== undefined);
  return {
    temperature: h.temperature_2m?.[best] ?? null,
    wind: h.wind_speed_10m?.[best] ?? null,
    windFrom: compass(h.wind_direction_10m?.[best]),
    sky: sky?.text || null,
    icon: sky?.icon || null,
    rain: rainLevel(game),
    snow: isSnow(game),
    windMax: winds.length ? Math.max(...winds) : null,
  };
};

// { stadium, indoor, weather: { temperature, wind, windFrom, sky, icon, rain, snow, windMax } | null }
export const getGameConditions = async (game) => {
  const base = { stadium: game.venue || null, indoor: Boolean(game.indoor), weather: null };
  if (base.indoor || !game.venueCity || !game.date) return base;

  const kickoff = new Date(game.date);
  // The forecast covers about the last 3 months and the next 16 days.
  const days = (kickoff.getTime() - Date.now()) / (24 * HOUR);
  if (days > 15 || days < -85) return base;

  try {
    const place = await locate(game.venueCity, game.venueState);
    if (!place) return base;
    const day = kickoff.toISOString().slice(0, 10);
    // a late kickoff runs past midnight UTC: read the next day's hours too
    const lastDay = new Date(kickoff.getTime() + GAME_HOURS * HOUR).toISOString().slice(0, 10);
    const query = new URLSearchParams({
      latitude: String(place.latitude),
      longitude: String(place.longitude),
      hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,weather_code,precipitation,snowfall',
      temperature_unit: 'fahrenheit',
      wind_speed_unit: 'mph',
      timezone: 'UTC',
      start_date: day,
      end_date: lastDay,
    });
    const json = await fetchJson(`${FORECAST}?${query}`, { ttlMs: game.status?.state === 'post' ? 24 * HOUR : HOUR });
    return { ...base, weather: conditionsAtKickoff(json, kickoff) };
  } catch (error) {
    console.warn('Weather unavailable:', error.message);
    return base;
  }
};
