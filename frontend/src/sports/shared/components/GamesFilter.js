import React, { useEffect, useRef, useState } from 'react';
import { onOverlay } from '../utils/overlay';
import TeamsMenu from './TeamsMenu';
import FitText from './FitText';
import { getTeamBorderColor, getTeamColor, washOut } from '../utils/teamColors';

// FILTER: the one control at the right of every sports page's header (in place
// of the old TEAMS and GAMES buttons). It opens a menu that asks what to filter
// by, TEAMS or GAMES, each with how many are showing; picking one opens its
// list under them:
//   - TEAMS: the team picker (TeamsMenu), as before
//   - GAMES: every game of the day / week as a cell like a team's (both teams'
//     colours and logos), checked while it's showing; unchecking one hides it
// The two are tied together: a game shows only while it isn't hidden and one
// of its teams is picked, so ticking teams changes the GAMES count, and
// ticking a game back on whose teams are both unpicked picks them again.
// UFC has no teams: only the fights list (label FIGHTS), opened straight away.
//
// props:
//   teams, selectedTeams, onTeamChange(id), onSelectAllTeams, onDeselectAllTeams:
//     the TEAMS side (leave teams out for no TEAMS side)
//   games: every game of the period; isShown(game): whether it's in the list
//   onShowGame(game) / onHideGame(game), onShowAllGames, onHideAllGames
//   counts: { teamsShown, teamsTotal, gamesShown, gamesTotal }
//   gamesLabel: 'GAMES' (UFC: 'FIGHTS'); renderGame(game) / washOf(game): a
//     game's cell content and background, in place of its two teams'
//   onOpen: called as the menu opens (e.g. to close an open game)
//   open / setOpen: to control it from outside (the NFL navbar's menus);
//   rootRef: a ref for its wrapper (the NFL navbar's tap-outside check)
const GameCellContent = ({ game }) => (
  <>
    {game.away?.team?.logo && <img src={game.away.team.logo} alt="" className="teams-menu-logo" draggable={false} />}
    <span className="games-menu-at">@</span>
    {game.home?.team?.logo && <img src={game.home.team.logo} alt="" className="teams-menu-logo" draggable={false} />}
  </>
);

// the cell's wash: a diagonal blend, the away team's colour in the top left
// corner into the home team's in the bottom right
// (each colour lifted a touch, as on the team cells; a plain colour each, as a
// gradient can't hold another gradient). Its border runs the same diagonal in
// the two teams' border colours: the wash fills the inside (padding-box) and
// the border gradient shows only through the transparent border (border-box).
const gameWash = (game) => {
  const away = washOut(getTeamColor(game.away?.team) || 'rgba(120, 120, 120, 1)', 0.1);
  const home = washOut(getTeamColor(game.home?.team) || 'rgba(120, 120, 120, 1)', 0.1);
  return `linear-gradient(135deg, ${away} 0%, ${home} 100%)`;
};
const gameBorder = (game) =>
  `linear-gradient(135deg, ${getTeamBorderColor(game.away?.team)} 0%, ${getTeamBorderColor(game.home?.team)} 100%)`;

export const GamesMenu = ({ games, isShown, onShowGame, onHideGame, onShowAll, onHideAll, renderGame, washOf }) => (
  <div className="nfl-menu teams-menu games-menu">
    <div className="menu-buttons">
      <button type="button" className="select-button" onClick={onShowAll}>
        ALL
      </button>
      <button type="button" className="select-button" onClick={onHideAll}>
        NONE
      </button>
    </div>
    <ul className="games-menu-grid">
      {games.map((game) => {
        const shown = isShown(game);
        const wash = washOf ? washOf(game) : game.away?.team ? gameWash(game) : null;
        const ring = game.away?.team ? gameBorder(game) : wash;
        return (
          <li key={game.id}>
            <label
              className={`teams-menu-cell games-menu-cell ${shown ? '' : 'off'}`}
              style={
                wash ? { background: `${wash} padding-box, ${ring} border-box`, borderColor: 'transparent' } : undefined
              }
              title={game.name || ''}
            >
              <input type="checkbox" checked={shown} onChange={() => (shown ? onHideGame(game) : onShowGame(game))} />
              {renderGame ? renderGame(game) : <GameCellContent game={game} />}
            </label>
          </li>
        );
      })}
    </ul>
  </div>
);

const GamesFilter = ({
  teams = null,
  selectedTeams = [],
  onTeamChange,
  onSelectAllTeams,
  onDeselectAllTeams,
  games,
  isShown,
  onShowGame,
  onHideGame,
  onShowAllGames,
  onHideAllGames,
  counts,
  gamesLabel = 'GAMES',
  renderGame = null,
  washOf = null,
  onOpen = null,
  open: openProp,
  setOpen: setOpenProp,
  rootRef = null,
}) => {
  const [ownOpen, setOwnOpen] = useState(false);
  const open = openProp ?? ownOpen;
  const setOpen = setOpenProp ?? setOwnOpen;
  const hasTeams = Array.isArray(teams);
  // which list is showing; without teams (UFC) the games list straight away
  const [mode, setMode] = useState(hasTeams ? null : 'games');
  const ownRef = useRef(null);
  const ref = rootRef || ownRef;

  // a tap anywhere else closes it
  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (!ref.current?.contains(e.target) && !onOverlay(e.target)) setOpen(false);
    };
    document.addEventListener('pointerdown', close, true);
    return () => document.removeEventListener('pointerdown', close, true);
  }, [open, setOpen, ref]);
  // each time it opens it asks again (UFC: straight to its fights)
  useEffect(() => {
    if (open) setMode(hasTeams ? null : 'games');
  }, [open, hasTeams]);

  const filtered = counts && (counts.gamesShown < counts.gamesTotal || (hasTeams && counts.teamsShown < counts.teamsTotal));

  return (
    <div className="teams-dropdown-wrapper filter-wrapper" ref={ref}>
      {/* styled like the sport picker opposite it: the same size, lettering and caret */}
      <button
        type="button"
        className={`nfl-control-button filter-button ${open ? 'open' : ''} ${filtered ? 'filtered' : ''}`}
        aria-expanded={open}
        onClick={() => {
          if (!open) onOpen?.();
          setOpen(!open);
        }}
      >
        {/* the sport picker's 19px lettering, shrunk only as far as it must to
            fit its half of the row (FILTER is twice as long as NBA) */}
        <span className="filter-label">
          <FitText min={11}>FILTER</FitText>
        </span>
        <span className="sport-switcher-caret" aria-hidden="true" />
      </button>
      {open && (
        // choosing: only the two options, stacked like the sport menu's and
        // hanging from FILTER; a list picked widens it to the whole row (Dec 15)
        <div className={`nfl-dropdown-menu filter-dropdown ${hasTeams && !mode ? 'choosing' : ''}`}>
          {hasTeams && (
            <div className="filter-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'teams'}
                className={`filter-tab ${mode === 'teams' ? 'active' : ''}`}
                onClick={() => setMode('teams')}
              >
                <span className="filter-option-label">TEAMS</span>
                {counts && (
                  <span className="filter-option-count">
                    {counts.teamsShown}/{counts.teamsTotal}
                  </span>
                )}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'games'}
                className={`filter-tab ${mode === 'games' ? 'active' : ''}`}
                onClick={() => setMode('games')}
              >
                <span className="filter-option-label">{gamesLabel}</span>
                {counts && (
                  <span className="filter-option-count">
                    {counts.gamesShown}/{counts.gamesTotal}
                  </span>
                )}
              </button>
            </div>
          )}
          {mode === 'teams' && (
            <TeamsMenu
              teams={teams}
              selectedTeams={selectedTeams}
              onTeamChange={onTeamChange}
              onSelectAll={onSelectAllTeams}
              onDeselectAll={onDeselectAllTeams}
            />
          )}
          {mode === 'games' && (
            <GamesMenu
              games={games}
              isShown={isShown}
              onShowGame={onShowGame}
              onHideGame={onHideGame}
              onShowAll={onShowAllGames}
              onHideAll={onHideAllGames}
              renderGame={renderGame}
              washOf={washOf}
            />
          )}
        </div>
      )}
    </div>
  );
};

export default GamesFilter;
