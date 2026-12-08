-- Model picks: every game's picks, made in one place (scripts/model-picks, run
-- hourly by GitHub Actions: .github/workflows/model-picks.yml) so every
-- visitor sees the same ones. Before a game they're remade each hour; the
-- first run after it starts freezes them, and they never change again. Once
-- the game is final the frozen picks are graded into model_grades (0002).
-- The page reads them from /api/model-picks (functions/api/[[path]].js).

-- One row per game and version of the league's pick rules (grades_key, as in
-- model_grades). picks is the JSON the page shows and grades from:
-- { picks, lines } (the picks and the lines they were made against).
-- frozen_at: null while the picks can still change.
CREATE TABLE IF NOT EXISTS model_picks (
  grades_key TEXT NOT NULL,
  game_id TEXT NOT NULL,
  league TEXT NOT NULL,
  game_date TEXT,
  picks TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  frozen_at INTEGER,
  PRIMARY KEY (grades_key, game_id)
);
CREATE INDEX IF NOT EXISTS model_picks_league ON model_picks(league, grades_key, game_date);
