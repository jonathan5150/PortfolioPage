-- PARLAY, TD PARLAY and LONGSHOTS made once for everyone (Dec 18): one row
-- per game, written by the model-picks job (scripts/model-picks/parlays.js,
-- live database only; the job also creates the table), read by
-- GET /api/parlays/<league>/<game id>. data: the set's JSON
-- (src/sports/shared/api/parlaySets.js makeParlaySet).
CREATE TABLE IF NOT EXISTS parlay_sets (
  league TEXT NOT NULL,
  game_id TEXT NOT NULL,
  start TEXT,
  made_at TEXT NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (league, game_id)
);
