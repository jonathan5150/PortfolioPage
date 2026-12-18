import React, { useMemo } from 'react';
import useAsyncData from '../../shared/hooks/useAsyncData';
import { getGameConditions } from '../api/gameConditions';
import './WeatherFx.scss';

// Bad weather drawn in an NFL game's team cells (the STORM look, chosen Dec
// 14 out of five): heavy rain that splashes at the bottom, a darker sky and
// now and then lightning, slanted by the wind; snow falls as drifting dots;
// wind on its own blows gust lines across. Upcoming and live games only
// (ScoreBugs.js: not FinalScoreBug).

// Wind at or above this (mph, as shown) counts as bad weather: over 15, where
// its text turns red.
export const WINDY_MPH = 16;

// how heavy the drawing is, by how hard it rains or snows during the game
const LEVEL = { light: 0.45, mild: 0.75, heavy: 1 };

// The game's bad weather (kickoff to three hours later), or null:
// { kind: 'rain' | 'snow' | 'wind', level: 0..1 (how heavy), slant (degrees) }
export const badWeather = (weather) => {
  if (!weather) return null;
  const level = LEVEL[weather.rain] || 0;
  const wind = Math.max(weather.wind || 0, weather.windMax || 0);
  if (!level && Math.round(wind) < WINDY_MPH) return null;
  return {
    // snow when what falls is mostly snow (gameConditions isSnow), else rain
    kind: level ? ((weather.snow ?? /snow/i.test(weather.sky)) ? 'snow' : 'rain') : 'wind',
    level: level || 0.5,
    // the wind leans the rain: up to 30 degrees
    slant: Math.min(30, Math.round(wind * 1.1)),
  };
};

// The effect for one game's cells (null: none). Indoor games have no weather.
export const useWeatherFx = (game) => {
  const conditions = useAsyncData(() => getGameConditions(game), [game.id]);
  return conditions.data?.indoor ? null : badWeather(conditions.data?.weather);
};

// steady made-up numbers 0..1, so the drops stay where they are on re-renders
const seeded = (seed) => {
  let s = seed;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
};

const DROPS = 30; // at the heaviest
const SNOW_FALL_S = 3.2; // one flake's fall at speed 1 (WeatherFx.scss)

// fx: from useWeatherFx; side: 'away' / 'home' (the two cells fall differently)
export const WeatherFx = ({ fx, side = 'away' }) => {
  const falling = Boolean(fx) && fx.kind !== 'wind';
  const level = fx?.level;
  const drops = useMemo(() => {
    if (!falling) return [];
    const rnd = seeded(side === 'home' ? 7 : 3);
    const n = Math.round(DROPS * (0.55 + level * 0.45));
    const snow = fx?.kind === 'snow';
    return Array.from({ length: n }, (_, i) => {
      const x = ((i + rnd() * 0.9) / n) * 100;
      const phase = rnd();
      const speed = 0.75 + rnd() * 0.5;
      return {
        x,
        // snow: each flake starts anywhere along its own fall (SNOW_FALL_S at
        // speed 1, as in WeatherFx.scss), so the snow is even from the first
        // moment and never comes in waves; every flake comes in above the
        // cell and leaves below it, so its loop never shows (Dec 17)
        delay: snow ? -phase * (SNOW_FALL_S / speed) : -phase * 2,
        speed,
        size: 0.7 + rnd() * 0.6,
      };
    });
  }, [falling, level, side, fx?.kind]);
  const gusts = useMemo(() => {
    if (fx?.kind !== 'wind') return [];
    const rnd = seeded(side === 'home' ? 11 : 5);
    return Array.from({ length: 4 }, () => ({ y: 10 + rnd() * 80, delay: -rnd() * 4, speed: 0.8 + rnd() * 0.6 }));
  }, [fx?.kind, side]);
  if (!fx) return null;

  return (
    <span
      className={`weather-fx wfx-${fx.kind} wfx-${side}`}
      aria-hidden="true"
      style={{ '--wfx-slant': `${fx.slant}deg`, '--wfx-level': fx.level }}
    >
      {falling && (
        <span className="wfx-sky">
          {drops.map((d, i) => (
            <span
              key={i}
              className="wfx-lane"
              style={{ left: `${d.x}%`, '--f': d.x / 100, '--d': `${d.delay}s`, '--s': d.speed, '--z': d.size }}
            >
              <span className="wfx-drop" />
              {fx.kind === 'rain' && <span className="wfx-splash" />}
            </span>
          ))}
        </span>
      )}
      {gusts.map((g, i) => (
        <span key={`g${i}`} className="wfx-gust" style={{ top: `${g.y}%`, '--d': `${g.delay}s`, '--s': g.speed }} />
      ))}
      {fx.kind === 'rain' && <span className="wfx-flash" />}
    </span>
  );
};

export default WeatherFx;
