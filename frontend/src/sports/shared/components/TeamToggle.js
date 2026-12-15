import React from 'react';
import { getTeamBackgroundStyle, getTeamBorderColor, getTeamColor, washOut } from '../utils/teamColors';

const teamAccent = (team) => washOut(getTeamColor(team) || 'rgba(120,120,120,0.6)', 0.15).replace(/[\d.]+\)$/, '1)');
// BOX SCORE / TD ODDS (`filled`): the selected team gets its team-cell border and
// the same colour wash as an opened game's team cell.
const teamFill = (team) => getTeamBackgroundStyle(getTeamColor(team) || 'rgba(120, 120, 120, 1)').background;

// Sideways away | home picker with team logos (TD ODDS and BOX SCORE).
// `below` adds a full-width option as its own button under the two teams, e.g.
// { key: 'scoring', label: 'SCORING PLAYS' } in the box score.
// `middle` adds an option between the two teams, the same size, e.g.
// { key: 'all', label: 'ALL' } in TD ODDS: grey, gold while selected.
// `filled` (BOX SCORE, TEAM STATS, PLAYER STATS): each team's button is
// always in its colours (its team cell's wash and border); the selected one
// gets a gold border instead (Dec 13), as does the `below` one when it's
// picked. They don't squish when pressed, and `below` is as tall as them.
const TeamToggle = ({ game, teamSide, onChange, dimmed = false, below = null, middle = null, filled = false }) => {
  const row = (
    <div className={`search-team-toggle ${filled ? 'filled' : ''}`} role="tablist" aria-label="Team">
      {(middle ? ['away', middle.key, 'home'] : ['away', 'home']).map((side) => {
        if (middle && side === middle.key) {
          return (
            <button
              key={side}
              type="button"
              role="tab"
              aria-selected={teamSide === side}
              className={`team-toggle-middle ${teamSide === side && !dimmed ? 'active' : ''}`}
              onClick={() => onChange(side)}
            >
              <span className="btn-word">{middle.label}</span>
            </button>
          );
        }
        const team = game[side]?.team;
        const active = teamSide === side && !dimmed;
        return (
          <button
            key={side}
            type="button"
            role="tab"
            aria-selected={teamSide === side}
            className={active ? 'active' : ''}
            onClick={() => onChange(side)}
            // filled: always in the team's colours (gold border while selected,
            // sports.scss); otherwise only the selected one is coloured
            style={
              filled
                ? { borderColor: active ? undefined : getTeamBorderColor(team), background: teamFill(team) }
                : active
                  ? { borderColor: teamAccent(team) }
                  : undefined
            }
          >
            {team?.logo && <img src={team.logo} alt="" draggable={false} />}
            {team?.abbreviation}
          </button>
        );
      })}
    </div>
  );
  if (!below) return row;

  const active = teamSide === below.key && !dimmed;
  return (
    <div className="team-toggle-stack">
      {row}
      <button
        type="button"
        role="tab"
        aria-selected={teamSide === below.key}
        className={`team-toggle-below ${filled ? 'filled' : ''} ${active ? 'active' : ''}`}
        onClick={() => onChange(below.key)}
      >
        {below.label}
      </button>
    </div>
  );
};

export default TeamToggle;
