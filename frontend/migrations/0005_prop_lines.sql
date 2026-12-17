-- Player prop lines: DraftKings' lines for every player in every NFL, NBA, MLB
-- and NHL game (from ESPN's feed), kept so a player's past games can be
-- checked against the line he actually had in each one, not only today's.
-- Written by the hourly job (scripts/model-picks/propLines.js, GitHub
-- Actions), into the live database only; the job creates these tables
-- itself, so this file is the record of them. Read at /api/prop-lines.
--
-- ESPN goes on updating a game's lines while it's played (in-game lines), so
-- a finished game's line is only its pregame line where it wasn't updated
-- after the start. Before a game the job keeps a snapshot (rewritten each run
-- until the start); once it's final each market gets its closing line, else
-- the snapshot's, else the line it opened at (marked). Past games are filled
-- in newest first, as far back as ESPN keeps them (about 7 months) or a year.

-- One row per player and game. lines: { typeId: [[target, price], ...] }, as
-- ESPN lists them (an over/under's over first; a milestone ladder's rungs;
-- target null for a yes/no market; a third value 1 when it's the opening
-- line, then ESPN's last line and price, which may be an in-game one), read
-- back with propsFromPairs (src/sports/shared/api/playerProps.js).
-- final: 0 while it's a pregame snapshot. No other index: the primary key
-- serves "a player's games".
CREATE TABLE IF NOT EXISTS prop_lines (
  league TEXT NOT NULL,
  athlete_id TEXT NOT NULL,
  game_id TEXT NOT NULL,
  game_date TEXT,
  lines TEXT NOT NULL,
  final INTEGER NOT NULL,
  captured_at INTEGER NOT NULL,
  PRIMARY KEY (league, athlete_id, game_id)
) WITHOUT ROWID;

-- One row per game looked at: players with lines (0: ESPN had none), their
-- markets and how many of those are opening lines, whether any prices were
-- kept, whether it's final, and each stored player's fingerprint (to skip
-- rewriting unchanged rows, and to remove a player whose lines were taken
-- down before the start).
CREATE TABLE IF NOT EXISTS prop_games (
  league TEXT NOT NULL,
  game_id TEXT NOT NULL,
  game_date TEXT,
  players INTEGER NOT NULL,
  markets INTEGER NOT NULL,
  opening INTEGER NOT NULL,
  priced INTEGER NOT NULL,
  final INTEGER NOT NULL,
  athletes TEXT NOT NULL,
  captured_at INTEGER NOT NULL,
  PRIMARY KEY (league, game_id)
) WITHOUT ROWID;

-- How far back each league's fill of past games has got: day (YYYYMMDD) is
-- the next day to look at, going backwards; done once it's a year back or
-- ESPN had no lines for 7 game days in a row (empty); used_rows: rows written
-- by the fill on used_day (capped a day, to stay well inside D1's limits).
CREATE TABLE IF NOT EXISTS prop_backfill (
  league TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  done INTEGER NOT NULL,
  empty INTEGER NOT NULL,
  used_day TEXT NOT NULL,
  used_rows INTEGER NOT NULL
);
