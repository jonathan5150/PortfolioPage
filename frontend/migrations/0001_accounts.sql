-- Accounts for the sports pages (Cloudflare D1, bound to the Pages Functions as DB).
-- Applied to the test database (portfolio-accounts-test) by hand; apply the same
-- file to the live database before the login code reaches main.

-- One row per account. username keeps the capitals the person typed;
-- username_key is the lower-case copy that has to be unique, so "Jon" and "jon"
-- can't both exist. password_hash is "pbkdf2-sha256$<iterations>$<salt>$<hash>"
-- (base64), never the password itself. google_sub / email are for Google
-- sign-in later; a Google-only account has no password_hash.
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  username_key TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  email TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_login_at INTEGER
);

-- Signed-in browsers. The browser holds a random token in an HttpOnly cookie;
-- only its SHA-256 is stored here, so a copy of this table can't sign anyone in.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);

-- Saved choices that follow the account between devices, one JSON value per
-- key: selectedTeams (NFL) and selectedTeams:nba / :mlb / :nhl so far.
CREATE TABLE IF NOT EXISTS prefs (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, key)
);

-- Recent sign-in failures and sign-ups, to slow down password guessing and
-- mass sign-ups (see LIMITS in functions/api/[[path]].js). kind is 'login_fail'
-- or 'signup'. Rows older than a day are cleared as it goes.
CREATE TABLE IF NOT EXISTS auth_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  username_key TEXT,
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS auth_attempts_user ON auth_attempts(kind, username_key, at);
CREATE INDEX IF NOT EXISTS auth_attempts_ip ON auth_attempts(kind, ip, at);
