-- Road trips (the /roadtrip project page), one row per trip, owned by an
-- account in the users table. Every copy of the site (live, test, the dev
-- server) keeps trips in the live database (portfolio-accounts): the test site
-- reaches it through the TRIPS_DB binding in wrangler.toml, the dev server
-- through setupProxy.js. Apply to both databases anyway, so the schema matches.
--
-- id is made by the browser (random, so a trip can be created offline);
-- data is the whole trip as JSON (places, legs, notes, cached routes);
-- version goes up by one on every save, so two devices editing the same trip
-- notice each other instead of silently overwriting.
CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data TEXT NOT NULL,
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS trips_user ON trips(user_id, updated_at);
