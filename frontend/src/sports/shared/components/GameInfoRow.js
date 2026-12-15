import React, { useState } from 'react';
import { getGameConditions } from '../../nfl/api/gameConditions';
import networkLogo from '../api/networkLogos';
import useAsyncData from '../hooks/useAsyncData';
import { clockLabel } from '../utils/dayGroups';

// Every game's line above its team cells, every sport (Dec 14): start time and
// TV network on the left; the temperature and wind on the right where the
// weather matters (the NFL and MLB: `weather`), else nothing there.

// The weather's words (titles).
const RAIN_WORDS = {
  heavy: 'Heavy rain or snow expected during the game',
  mild: 'Some rain or snow expected during the game',
  light: 'Barely any rain or snow expected during the game',
};
const rainTitle = (w) => (w?.rain ? RAIN_WORDS[w.rain] : undefined);
const windTitle = (w) => (w && w.wind !== null ? 'Strongest wind during the game' : undefined);
// the number shown is the game's strongest wind
const windMph = (w) => Math.round(Math.max(w.wind || 0, w.windMax || 0));

// One network: its logo alone, or its name when there's no logo or it
// fails to load.
const Network = ({ name }) => {
  const [failed, setFailed] = useState(false);
  const logo = networkLogo(name);
  if (!logo || failed) return <span className="live-info-network-name">{name}</span>;
  return (
    <img
      className="live-info-network-logo"
      src={logo.src}
      style={{ height: logo.height, filter: logo.filter }}
      alt={name}
      title={name}
      onError={() => setFailed(true)}
    />
  );
};

const NO_CONDITIONS = () => Promise.resolve(null);

const GameInfoRow = ({ game, weather = false }) => {
  const conditions = useAsyncData(weather ? () => getGameConditions(game) : NO_CONDITIONS, [game.id, weather]);
  const c = conditions.data;
  const w = c?.weather;
  const indoor = weather && (c?.indoor ?? game.indoor);
  let temp = '';
  let wind = '';
  if (indoor) wind = 'Indoors';
  else if (w) {
    temp = w.temperature !== null ? `${w.icon || ''} ${Math.round(w.temperature)}°F`.trim() : '';
    wind = w.wind !== null ? `${windMph(w)} mph` : '';
  }
  return (
    <div className="game-group-subtime live-info with-when">
      <span className="live-info-when">{game.date ? clockLabel(new Date(game.date)) : 'TBD'}</span>
      <span className={game.broadcast ? 'live-info-network' : 'empty'}>
        {/* each network's logo ("ESPN, ABC": both), its name only without one */}
        {String(game.broadcast || '')
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean)
          .map((n) => (
            <Network key={n} name={n} />
          ))}
      </span>
      {/* an empty column takes the room between, so the temperature and
          wind sit on the far right */}
      <span className="empty live-info-gap" />
      {indoor ? (
        // "Indoors" across both weather columns, so the wind's can be as
        // narrow as two digits
        <span className="live-info-indoors">{wind}</span>
      ) : (
        <>
          <span className={temp ? '' : 'empty'} title={rainTitle(w)}>
            {temp}
          </span>
          <span className={`live-info-wind ${wind ? '' : 'empty'}`} title={windTitle(w)}>
            {wind}
          </span>
        </>
      )}
    </div>
  );
};

export default GameInfoRow;
