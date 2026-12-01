-- Model results: how each league's picks did on finished games, kept so the
-- MODEL panel's SEASON TO DATE comes straight from here instead of every
-- visitor grading the season (functions/api/[[path]].js: /api/model-results).

-- One row per graded game. grades_key is the version of the league's pick rules
-- (GRADES_KEYS in src/sports/shared/api/modelGrading.js, e.g. nbaGradedPicks:v7):
-- new rules get a new key, so old grades are never mixed in. grade is the JSON
-- the page uses: { winner, spread, total, bets, date }.
CREATE TABLE IF NOT EXISTS model_grades (
  grades_key TEXT NOT NULL,
  game_id TEXT NOT NULL,
  league TEXT NOT NULL,
  game_date TEXT,
  grade TEXT NOT NULL,
  graded_at INTEGER NOT NULL,
  PRIMARY KEY (grades_key, game_id)
);
CREATE INDEX IF NOT EXISTS model_grades_league ON model_grades(league, grades_key);

-- Which builds' graded files (/model-results/<league>.json, written at build
-- time by scripts/model-results/precompute.js) have been taken in, by the
-- file's ETag, so each one is read only once.
CREATE TABLE IF NOT EXISTS model_imports (
  grades_key TEXT NOT NULL,
  file_tag TEXT NOT NULL,
  games INTEGER NOT NULL,
  imported_at INTEGER NOT NULL,
  PRIMARY KEY (grades_key, file_tag)
);
