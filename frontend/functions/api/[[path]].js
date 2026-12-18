// Cloudflare Pages Function: accounts for the sports pages, on the D1 database
// bound as DB (schema: frontend/migrations/0001_accounts.sql).
//
//   GET  /api/auth/me        who's signed in, and their saved choices
//   POST /api/auth/signup    { username, password }
//   POST /api/auth/login     { username, password }
//   POST /api/auth/logout
//   POST /api/auth/password  { current, next }   change password (signs out other devices)
//   POST /api/auth/delete    { password }        delete the account and everything saved
//   PUT  /api/prefs          { prefs: { key: value | null } }   save (null removes)
//   GET  /api/model-results/<league>?key=<grades key>   every stored graded game
//   GET  /api/model-picks/<league>?key=<grades key>&ids=<id,id,...>   stored picks (up to 50 games)
//   GET  /api/prop-lines/<league>                     what's stored of the league's player prop lines
//   GET  /api/prop-lines/<league>?athlete=<id>&limit=<n>   one player's stored lines, newest first
//   GET  /api/parlays/<league>/<game id>              the game's PARLAY / TD PARLAY / LONGSHOTS set
//
// Road trips (/roadtrip), in the trips database with their own sign-in cookie:
//   GET  /api/trips/auth/me, POST /api/trips/auth/signup | login | logout
//   GET  /api/trips                 the signed-in account's trips (no contents)
//   GET  /api/trips/<id>            one trip
//   PUT  /api/trips/<id>            { name, data, version, force? }   save
//   DELETE /api/trips/<id>
//
// Passwords are stored only as salted PBKDF2-SHA256 hashes. A signed-in browser
// holds a random token in an HttpOnly cookie; the database keeps just its
// SHA-256. Every request that changes something must be JSON from this site's
// own pages (Origin check), so another site can't act for a signed-in visitor.

// Two kinds of sign-in share the users table. The sports pages' session lives
// in this site's own database (DB) under the cookie sid. The road trip page's
// session lives in the trips database (TRIPS_DB: the live database, also on the
// test site; DB when not bound) under its own cookie, so the test site can hold
// both at once without one replacing the other.
const SPORTS = { cookie: 'sid', path: '/', prefs: true };
const TRIPS = { cookie: 'tsid', path: '/api/trips', prefs: false };
const SESSION_DAYS = 30;
const RENEW_BELOW_DAYS = 20; // a session used with less than this left is extended
const PBKDF2_ITERATIONS = 100000; // the most Workers allows
const DAY = 86400000;

const LIMITS = {
  // failed sign-ins: per username and per network address, in 15 minutes
  failsPerUser: 8,
  failsPerIp: 30,
  failWindow: 15 * 60000,
  // new accounts per network address, per hour
  signupsPerIp: 5,
  signupWindow: 60 * 60000,
};

const USERNAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{2,19}$/;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
const PREF_KEY = /^[A-Za-z0-9:_.-]{1,64}$/;
const PREF_MAX_BYTES = 16 * 1024;
const PREF_MAX_KEYS = 50;

// ---------- responses ----------

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  });

const fail = (status, error) => json({ error }, status);

const sessionCookie = (token, maxAgeSeconds, realm = SPORTS) =>
  `${realm.cookie}=${token}; Path=${realm.path}; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSeconds}`;

const clearCookie = (realm = SPORTS) => sessionCookie('', 0, realm);

// ---------- encoding / crypto ----------

const enc = new TextEncoder();

const toB64 = (bytes) => {
  let s = '';
  new Uint8Array(bytes).forEach((b) => {
    s += String.fromCharCode(b);
  });
  return btoa(s);
};

const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

const toHex = (bytes) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');

const randomBytes = (n) => crypto.getRandomValues(new Uint8Array(n));

const sha256Hex = async (text) => toHex(await crypto.subtle.digest('SHA-256', enc.encode(text)));

const sameBytes = (a, b) => {
  if (a.byteLength !== b.byteLength) return false;
  if (crypto.subtle.timingSafeEqual) return crypto.subtle.timingSafeEqual(a, b);
  let diff = 0;
  for (let i = 0; i < a.byteLength; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
};

const pbkdf2 = async (password, salt, iterations) => {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
};

const hashPassword = async (password) => {
  const salt = randomBytes(16);
  const hash = await pbkdf2(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${toB64(salt)}$${toB64(hash)}`;
};

// A stored hash for accounts that don't exist, so a wrong username takes as
// long to answer as a wrong password and doesn't reveal which usernames exist.
let decoyHash = null;

const checkPassword = async (password, stored) => {
  if (!stored) {
    decoyHash = decoyHash || (await hashPassword('decoy-password'));
    await checkPassword(password, decoyHash);
    return false;
  }
  const [scheme, iterations, salt, hash] = stored.split('$');
  if (scheme !== 'pbkdf2-sha256') return false;
  const actual = await pbkdf2(password, fromB64(salt), Number(iterations));
  return sameBytes(actual, fromB64(hash));
};

// ---------- request helpers ----------

const readCookie = (request, name) => {
  const header = request.headers.get('cookie') || '';
  const match = header.split(/;\s*/).find((part) => part.startsWith(`${name}=`));
  return match ? match.slice(name.length + 1) : null;
};

const clientIp = (request) => request.headers.get('cf-connecting-ip') || 'local';

// Anything that changes something: JSON, sent by this site's own pages.
// Browsers say where a request came from in Sec-Fetch-Site (and Origin);
// anything but this same site is refused.
const fromOwnPage = (request) => {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin') return false;
  const origin = request.headers.get('origin');
  if (origin) {
    try {
      if (new URL(origin).host !== new URL(request.url).host) return false;
    } catch {
      return false;
    }
  }
  return (request.headers.get('content-type') || '').startsWith('application/json');
};

const readBody = async (request) => {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch {
    return {};
  }
};

const cleanUsername = (value) => (typeof value === 'string' ? value.trim() : '');

// ---------- sessions ----------

const startSession = async (db, userId, request, realm = SPORTS) => {
  const token = toHex(randomBytes(32));
  const now = Date.now();
  await db
    .prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256Hex(token), userId, now, now + SESSION_DAYS * DAY, (request.headers.get('user-agent') || '').slice(0, 200))
    .run();
  return sessionCookie(token, SESSION_DAYS * 86400, realm);
};

// The signed-in user for this request (or null), and a renewed cookie when the
// session was getting old.
const currentSession = async (db, request, realm = SPORTS) => {
  const token = readCookie(request, realm.cookie);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return { user: null };
  const tokenHash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT s.expires_at, u.id, u.username, u.created_at, u.password_hash IS NOT NULL AS has_password
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`,
    )
    .bind(tokenHash)
    .first();
  const now = Date.now();
  if (!row || row.expires_at <= now) {
    if (row) await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return { user: null, expired: true };
  }
  let cookie = null;
  if (row.expires_at - now < RENEW_BELOW_DAYS * DAY) {
    await db
      .prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?')
      .bind(now + SESSION_DAYS * DAY, tokenHash)
      .run();
    cookie = sessionCookie(token, SESSION_DAYS * 86400, realm);
  }
  return { user: row, tokenHash, cookie };
};

const publicUser = (row) => ({
  username: row.username,
  createdAt: row.created_at,
  hasPassword: Boolean(row.has_password ?? row.password_hash),
});

const loadPrefs = async (db, userId) => {
  const { results } = await db.prepare('SELECT key, value FROM prefs WHERE user_id = ?').bind(userId).all();
  const prefs = {};
  (results || []).forEach(({ key, value }) => {
    try {
      prefs[key] = JSON.parse(value);
    } catch {
      // a bad row is skipped rather than breaking sign-in
    }
  });
  return prefs;
};

// ---------- rate limits ----------

const countAttempts = async (db, kind, column, value, since) => {
  const row = await db
    .prepare(`SELECT COUNT(*) AS n FROM auth_attempts WHERE kind = ? AND ${column} = ? AND at > ?`)
    .bind(kind, value, since)
    .first();
  return row?.n || 0;
};

const noteAttempt = (db, kind, usernameKey, ip) =>
  db.batch([
    db.prepare('INSERT INTO auth_attempts (kind, username_key, ip, at) VALUES (?, ?, ?, ?)').bind(kind, usernameKey, ip, Date.now()),
    db.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(Date.now() - DAY),
  ]);

// ---------- handlers ----------

const me = async (db, request, realm = SPORTS) => {
  const session = await currentSession(db, request, realm);
  if (!session.user) {
    return json({ user: null }, 200, session.expired ? { 'set-cookie': clearCookie(realm) } : {});
  }
  const prefs = realm.prefs ? await loadPrefs(db, session.user.id) : {};
  return json(
    { user: publicUser(session.user), prefs },
    200,
    session.cookie ? { 'set-cookie': session.cookie } : {},
  );
};

const validateCredentials = (username, password) => {
  if (!USERNAME.test(username)) {
    return 'Usernames are 3 to 20 letters, numbers, dots, dashes or underscores, starting with a letter or number.';
  }
  if (typeof password !== 'string' || password.length < PASSWORD_MIN) {
    return `Passwords need at least ${PASSWORD_MIN} characters.`;
  }
  if (password.length > PASSWORD_MAX) return `Passwords can be at most ${PASSWORD_MAX} characters.`;
  return null;
};

const signup = async (db, request, realm = SPORTS) => {
  const body = await readBody(request);
  const username = cleanUsername(body.username);
  const { password } = body;
  const problem = validateCredentials(username, password);
  if (problem) return fail(400, problem);
  if (password.toLowerCase() === username.toLowerCase()) return fail(400, "Your password can't be your username.");

  const ip = clientIp(request);
  if ((await countAttempts(db, 'signup', 'ip', ip, Date.now() - LIMITS.signupWindow)) >= LIMITS.signupsPerIp) {
    return fail(429, 'Too many new accounts from here. Try again in an hour.');
  }

  const usernameKey = username.toLowerCase();
  const taken = await db.prepare('SELECT 1 FROM users WHERE username_key = ?').bind(usernameKey).first();
  if (taken) return fail(409, 'That username is taken.');

  const now = Date.now();
  const passwordHash = await hashPassword(password);
  let result;
  try {
    result = await db
      .prepare(
        'INSERT INTO users (username, username_key, password_hash, created_at, updated_at, last_login_at) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .bind(username, usernameKey, passwordHash, now, now, now)
      .run();
  } catch (error) {
    if (/UNIQUE/i.test(String(error?.message))) return fail(409, 'That username is taken.');
    throw error;
  }
  await noteAttempt(db, 'signup', usernameKey, ip);
  const userId = result.meta.last_row_id;
  const cookie = await startSession(db, userId, request, realm);
  return json(
    { user: { username, createdAt: now, hasPassword: true }, prefs: {} },
    201,
    { 'set-cookie': cookie },
  );
};

const login = async (db, request, realm = SPORTS) => {
  const body = await readBody(request);
  const username = cleanUsername(body.username);
  const { password } = body;
  if (!username || typeof password !== 'string' || !password) return fail(400, 'Enter your username and password.');
  if (password.length > PASSWORD_MAX) return fail(401, 'Wrong username or password.');

  const usernameKey = username.toLowerCase();
  const ip = clientIp(request);
  const since = Date.now() - LIMITS.failWindow;
  const [userFails, ipFails] = await Promise.all([
    countAttempts(db, 'login_fail', 'username_key', usernameKey, since),
    countAttempts(db, 'login_fail', 'ip', ip, since),
  ]);
  if (userFails >= LIMITS.failsPerUser || ipFails >= LIMITS.failsPerIp) {
    return fail(429, 'Too many tries. Wait 15 minutes and try again.');
  }

  const row = await db
    .prepare('SELECT id, username, created_at, password_hash FROM users WHERE username_key = ?')
    .bind(usernameKey)
    .first();
  const ok = await checkPassword(password, row?.password_hash);
  if (!row || !ok) {
    await noteAttempt(db, 'login_fail', usernameKey, ip);
    return fail(401, 'Wrong username or password.');
  }

  const now = Date.now();
  await db.batch([
    db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').bind(now, row.id),
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND expires_at <= ?').bind(row.id, now),
    db.prepare("DELETE FROM auth_attempts WHERE kind = 'login_fail' AND username_key = ?").bind(usernameKey),
  ]);
  const cookie = await startSession(db, row.id, request, realm);
  const prefs = realm.prefs ? await loadPrefs(db, row.id) : {};
  return json({ user: publicUser(row), prefs }, 200, { 'set-cookie': cookie });
};

const logout = async (db, request, realm = SPORTS) => {
  const token = readCookie(request, realm.cookie);
  if (token && /^[0-9a-f]{64}$/.test(token)) {
    await db.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256Hex(token)).run();
  }
  return json({ ok: true }, 200, { 'set-cookie': clearCookie(realm) });
};

const changePassword = async (db, request) => {
  const session = await currentSession(db, request);
  if (!session.user) return fail(401, 'Sign in first.');
  const body = await readBody(request);
  const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(session.user.id).first();
  if (row?.password_hash && !(await checkPassword(String(body.current || ''), row.password_hash))) {
    return fail(401, 'Your current password is wrong.');
  }
  const problem = validateCredentials(session.user.username, body.next);
  if (problem) return fail(400, problem);
  if (body.next.toLowerCase() === session.user.username.toLowerCase()) {
    return fail(400, "Your password can't be your username.");
  }
  const now = Date.now();
  await db.batch([
    db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').bind(await hashPassword(body.next), now, session.user.id),
    // every other device has to sign in again with the new password
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').bind(session.user.id, session.tokenHash),
  ]);
  return json({ ok: true });
};

const deleteAccount = async (db, request) => {
  const session = await currentSession(db, request);
  if (!session.user) return fail(401, 'Sign in first.');
  const body = await readBody(request);
  const row = await db.prepare('SELECT password_hash FROM users WHERE id = ?').bind(session.user.id).first();
  if (row?.password_hash && !(await checkPassword(String(body.password || ''), row.password_hash))) {
    return fail(401, 'Wrong password.');
  }
  const id = session.user.id;
  await db.batch([
    db.prepare('DELETE FROM prefs WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(id),
    db.prepare('DELETE FROM users WHERE id = ?').bind(id),
  ]);
  return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
};

const savePrefs = async (db, request) => {
  const session = await currentSession(db, request);
  if (!session.user) return fail(401, 'Sign in first.');
  const body = await readBody(request);
  const entries = Object.entries(body.prefs && typeof body.prefs === 'object' ? body.prefs : {});
  if (!entries.length) return json({ ok: true });
  if (entries.length > PREF_MAX_KEYS) return fail(400, 'Too many settings at once.');

  const id = session.user.id;
  const now = Date.now();
  const statements = [];
  for (const [key, value] of entries) {
    if (!PREF_KEY.test(key)) return fail(400, `Bad setting name: ${key.slice(0, 64)}`);
    if (value === null || value === undefined) {
      statements.push(db.prepare('DELETE FROM prefs WHERE user_id = ? AND key = ?').bind(id, key));
    } else {
      const text = JSON.stringify(value);
      if (text.length > PREF_MAX_BYTES) return fail(413, `The setting ${key} is too large.`);
      statements.push(
        db
          .prepare(
            `INSERT INTO prefs (user_id, key, value, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          )
          .bind(id, key, text, now),
      );
    }
  }
  const adding = entries.filter(([, v]) => v !== null && v !== undefined).map(([k]) => k);
  if (adding.length) {
    const placeholders = adding.map(() => '?').join(', ');
    const row = await db
      .prepare(`SELECT COUNT(*) AS n FROM prefs WHERE user_id = ? AND key NOT IN (${placeholders})`)
      .bind(id, ...adding)
      .first();
    if ((row?.n || 0) + adding.length > PREF_MAX_KEYS) return fail(400, 'Too many saved settings.');
  }
  await db.batch(statements);
  return json({ ok: true }, 200, session.cookie ? { 'set-cookie': session.cookie } : {});
};

// ---------- model results ----------
//
// Model picks and results (schema: migrations/0002 and 0004). Both are made
// in one place, the hourly job in scripts/model-picks (GitHub Actions), which
// writes them straight into the database: each game's picks are remade every
// hour until it starts, then frozen, and graded once it's final. These only
// read them, so every visitor sees the same picks and grades. Shared by
// everyone and cached at the edge for a minute or two.

const MODEL_LEAGUES = new Set(['nfl', 'nba', 'mlb', 'nhl', 'ufc']);
const GRADES_KEY = /^[a-z]{0,6}[gG]radedPicks:v\d{1,4}$/;
const GAME_ID = /^\d{1,15}$/;
const MAX_PICK_IDS = 50;

const edgeCached = async (request, waitUntil, maxAge, make) => {
  const cache = typeof caches !== 'undefined' ? caches.default : null;
  const cacheKey = new Request(new URL(request.url).toString(), { method: 'GET' });
  const hit = cache && (await cache.match(cacheKey));
  if (hit) return hit;
  const response = new Response(await make(), {
    headers: { 'content-type': 'application/json', 'cache-control': `public, max-age=${maxAge}` },
  });
  if (cache) waitUntil(cache.put(cacheKey, response.clone()));
  return response;
};

// Every graded game of a league under one version of its pick rules, for the
// MODEL panel's results.
const modelResults = async (db, request, waitUntil, lg) => {
  const key = new URL(request.url).searchParams.get('key') || '';
  if (!MODEL_LEAGUES.has(lg) || !GRADES_KEY.test(key)) return fail(400, 'Unknown league or rules version.');
  return edgeCached(request, waitUntil, 120, async () => {
    const { results } = await db
      .prepare('SELECT game_id, grade FROM model_grades WHERE grades_key = ?')
      .bind(key)
      .all();
    // the stored JSON goes out as it is (no parsing: a season is thousands of games)
    const parts = (results || []).map((r) => `${JSON.stringify(r.game_id)}:${r.grade}`);
    return `{"key":${JSON.stringify(key)},"league":"${lg}","games":${parts.length},"grades":{${parts.join(',')}}}`;
  });
};

// The stored picks for some games: { picks: { [id]: { picks, updatedAt,
// frozenAt } } } (picks: { picks, lines }; frozenAt null while they can change).
const modelPicks = async (db, request, waitUntil, lg) => {
  const url = new URL(request.url);
  const key = url.searchParams.get('key') || '';
  const ids = [...new Set((url.searchParams.get('ids') || '').split(',').filter((id) => GAME_ID.test(id)))];
  if (!MODEL_LEAGUES.has(lg) || !GRADES_KEY.test(key)) return fail(400, 'Unknown league or rules version.');
  if (!ids.length || ids.length > MAX_PICK_IDS) return fail(400, `Ask for 1 to ${MAX_PICK_IDS} games.`);
  return edgeCached(request, waitUntil, 60, async () => {
    const { results } = await db
      .prepare(
        `SELECT game_id, picks, updated_at, frozen_at FROM model_picks WHERE grades_key = ? AND game_id IN (${ids.map(() => '?').join(',')})`,
      )
      .bind(key, ...ids)
      .all();
    const parts = (results || []).map(
      (r) =>
        `${JSON.stringify(r.game_id)}:{"picks":${r.picks},"updatedAt":${Number(r.updated_at) || null},"frozenAt":${Number(r.frozen_at) || null}}`,
    );
    return `{"key":${JSON.stringify(key)},"league":"${lg}","picks":{${parts.join(',')}}}`;
  });
};

// ---------- player prop lines ----------
//
// DraftKings' player prop lines for every NFL, NBA, MLB and NHL game, stored
// by the hourly job (scripts/model-picks/propLines.js, schema
// migrations/0005_prop_lines.sql) in the live database, so a player's past
// games can be checked against the line he had in each. PROPS_DB is the live
// database on the test site; the live site uses DB.

const PROP_LEAGUES = new Set(['nfl', 'nba', 'mlb', 'nhl']);

// A game's parlay set (PARLAY, TD PARLAY, LONGSHOTS), made once for everyone
// by the model-picks job (migrations/0006_parlay_sets.sql): { set } (null
// before the job has made one). The stored JSON goes out as it is.
const parlaySet = async (db, request, waitUntil, lg, gameId) => {
  if (!PROP_LEAGUES.has(lg) || !GAME_ID.test(gameId)) return fail(400, 'Unknown league or game.');
  return edgeCached(request, waitUntil, 60, async () => {
    const row = await db
      .prepare('SELECT data FROM parlay_sets WHERE league = ? AND game_id = ?')
      .bind(lg, gameId)
      .first()
      .catch((error) => {
        if (/no such table/i.test(String(error?.message))) return null;
        throw error;
      });
    return row?.data ? `{"set":${row.data}}` : '{"set":null}';
  });
};
const ATHLETE_ID = /^\d{1,12}$/;
const MAX_PROP_GAMES = 400;

// { league, athlete, games: [{ gameId, date, final, lines }] }, newest first.
// lines: { typeId: [[target, price], ...] } (a third value 1: the line it
// opened at, where the closing line wasn't kept, then ESPN's last line and
// price), read with propsFromPairs;
// final: false while it's only a pregame snapshot. With no athlete, how much
// is stored: games looked at, games with lines, final ones, ones with prices,
// player rows, markets and how many of them are opening lines, the first and
// last game, and how far back the fill of past games has got.
const propLines = async (db, request, waitUntil, lg) => {
  if (!PROP_LEAGUES.has(lg)) return fail(400, 'Unknown league.');
  const url = new URL(request.url);
  const athlete = url.searchParams.get('athlete');
  if (athlete === null) {
    return edgeCached(request, waitUntil, 600, async () => {
      const [games, backfill] = await db.batch([
        db
          .prepare(
            `SELECT COUNT(*) AS games, SUM(players > 0) AS withLines, SUM(final) AS final, SUM(priced) AS priced,
             SUM(players) AS rows, SUM(markets) AS markets, SUM(opening) AS opening,
             MIN(game_date) AS first, MAX(game_date) AS last FROM prop_games WHERE league = ?`,
          )
          .bind(lg),
        db.prepare('SELECT day, done FROM prop_backfill WHERE league = ?').bind(lg),
      ]);
      const g = games.results?.[0] || {};
      const b = backfill.results?.[0];
      const n = (v) => Number(v) || 0;
      return JSON.stringify({
        league: lg,
        games: n(g.games),
        withLines: n(g.withLines),
        final: n(g.final),
        priced: n(g.priced),
        rows: n(g.rows),
        markets: n(g.markets),
        opening: n(g.opening),
        first: g.first || null,
        last: g.last || null,
        backfill: b ? (n(b.done) ? 'done' : `next day ${b.day}`) : 'not started',
      });
    });
  }
  if (!ATHLETE_ID.test(athlete)) return fail(400, 'Unknown player.');
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit')) || 60, 1), MAX_PROP_GAMES);
  return edgeCached(request, waitUntil, 300, async () => {
    const { results } = await db
      .prepare(
        'SELECT game_id, game_date, lines, final FROM prop_lines WHERE league = ? AND athlete_id = ? ORDER BY game_date DESC LIMIT ?',
      )
      .bind(lg, athlete, limit)
      .all();
    // the stored JSON goes out as it is
    const parts = (results || []).map(
      (r) =>
        `{"gameId":${JSON.stringify(r.game_id)},"date":${JSON.stringify(r.game_date || null)},"final":${Number(r.final) === 1},"lines":${r.lines}}`,
    );
    return `{"league":"${lg}","athlete":${JSON.stringify(athlete)},"games":[${parts.join(',')}]}`;
  });
};

// ---------- road trips ----------
//
// A trip is saved whole (data is the trip as JSON). version is the version the
// browser's copy was based on: a save over a newer version (made on another
// device) is refused with 409 and the newer copy, unless force is set.

const TRIP_ID = /^[a-z0-9]{10,32}$/;
const TRIP_NAME_MAX = 80;
const TRIP_MAX_BYTES = 512 * 1024;
const TRIPS_PER_USER = 40;

const tripOut = (row) => {
  let data = null;
  try {
    data = JSON.parse(row.data);
  } catch {
    data = null;
  }
  return { id: row.id, name: row.name, version: row.version, updatedAt: row.updated_at, createdAt: row.created_at, data };
};

const listTrips = async (db, userId) => {
  const { results } = await db
    .prepare('SELECT id, name, version, created_at, updated_at FROM trips WHERE user_id = ? ORDER BY updated_at DESC')
    .bind(userId)
    .all();
  return (results || []).map((r) => ({ id: r.id, name: r.name, version: r.version, updatedAt: r.updated_at, createdAt: r.created_at }));
};

const readTrip = (db, id) => db.prepare('SELECT * FROM trips WHERE id = ?').bind(id).first();

const saveTrip = async (db, request, userId, id) => {
  const body = await readBody(request);
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, TRIP_NAME_MAX) : '';
  if (!name) return fail(400, 'Give the trip a name.');
  if (!body.data || typeof body.data !== 'object') return fail(400, 'Nothing to save.');
  const data = JSON.stringify(body.data);
  if (data.length > TRIP_MAX_BYTES) return fail(413, 'This trip is too large to save.');
  const base = Number(body.version) || 0;
  const now = Date.now();

  const existing = await readTrip(db, id);
  if (existing && existing.user_id !== userId) return fail(404, 'Trip not found.');
  if (!existing) {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM trips WHERE user_id = ?').bind(userId).first();
    if ((count?.n || 0) >= TRIPS_PER_USER) return fail(400, `You can keep up to ${TRIPS_PER_USER} trips.`);
    try {
      await db
        .prepare('INSERT INTO trips (id, user_id, name, data, version, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)')
        .bind(id, userId, name, data, now, now)
        .run();
    } catch (error) {
      if (/UNIQUE|PRIMARY/i.test(String(error?.message))) return fail(409, 'That trip already exists.');
      throw error;
    }
    return json({ id, version: 1, updatedAt: now }, 201);
  }
  if (!body.force && existing.version !== base) {
    return json({ error: 'This trip was changed on another device.', trip: tripOut(existing) }, 409);
  }
  const result = await db
    .prepare('UPDATE trips SET name = ?, data = ?, version = version + 1, updated_at = ? WHERE id = ? AND user_id = ? AND version = ?')
    .bind(name, data, now, id, userId, existing.version)
    .run();
  if (!result.meta?.changes) {
    const latest = await readTrip(db, id);
    return json({ error: 'This trip was changed on another device.', trip: latest ? tripOut(latest) : null }, 409);
  }
  return json({ id, version: existing.version + 1, updatedAt: now });
};

const trips = async (db, request, rest) => {
  if (rest[0] === 'auth' && rest.length === 2) {
    const handler = { 'GET me': me, 'POST signup': signup, 'POST login': login, 'POST logout': logout }[
      `${request.method} ${rest[1]}`
    ];
    return handler ? handler(db, request, TRIPS) : fail(404, 'Not found');
  }
  if (rest.length > 1) return fail(404, 'Not found');
  const session = await currentSession(db, request, TRIPS);
  if (!session.user) return fail(401, 'Sign in first.');
  const userId = session.user.id;
  const extra = session.cookie ? { 'set-cookie': session.cookie } : {};

  if (!rest.length) {
    if (request.method !== 'GET') return fail(405, 'Not allowed.');
    return json({ trips: await listTrips(db, userId) }, 200, extra);
  }
  const id = rest[0];
  if (!TRIP_ID.test(id)) return fail(404, 'Trip not found.');
  if (request.method === 'GET') {
    const row = await readTrip(db, id);
    if (!row || row.user_id !== userId) return fail(404, 'Trip not found.');
    return json({ trip: tripOut(row) }, 200, extra);
  }
  if (request.method === 'PUT') return saveTrip(db, request, userId, id);
  if (request.method === 'DELETE') {
    await db.prepare('DELETE FROM trips WHERE id = ? AND user_id = ?').bind(id, userId).run();
    return json({ ok: true });
  }
  return fail(405, 'Not allowed.');
};

const ROUTES = {
  'GET auth/me': me,
  'POST auth/signup': signup,
  'POST auth/login': login,
  'POST auth/logout': logout,
  'POST auth/password': changePassword,
  'POST auth/delete': deleteAccount,
  'PUT prefs': savePrefs,
};

export async function onRequest({ request, params, env, waitUntil }) {
  const parts = Array.isArray(params.path) ? params.path : [params.path];
  if ((parts[0] === 'model-results' || parts[0] === 'model-picks') && parts.length === 2) {
    if (request.method !== 'GET') return fail(405, 'Not allowed.');
    if (!env.DB) return fail(503, 'Model results are not set up on this copy of the site yet.');
    try {
      const read = parts[0] === 'model-results' ? modelResults : modelPicks;
      return await read(env.DB, request, waitUntil || (() => {}), parts[1]);
    } catch (error) {
      console.error('model picks error', error);
      return fail(500, 'Something went wrong. Try again.');
    }
  }
  if (parts[0] === 'prop-lines' && parts.length === 2) {
    if (request.method !== 'GET') return fail(405, 'Not allowed.');
    const db = env.PROPS_DB || env.DB;
    if (!db) return fail(503, 'Prop lines are not set up on this copy of the site yet.');
    try {
      return await propLines(db, request, waitUntil || (() => {}), parts[1]);
    } catch (error) {
      if (/no such table/i.test(String(error?.message))) return fail(503, 'No prop lines stored yet.');
      console.error('prop lines error', error);
      return fail(500, 'Something went wrong. Try again.');
    }
  }
  if (parts[0] === 'parlays' && parts.length === 3) {
    if (request.method !== 'GET') return fail(405, 'Not allowed.');
    // the live database (the test site has it as PROPS_DB)
    const db = env.PROPS_DB || env.DB;
    if (!db) return fail(503, 'Parlays are not set up on this copy of the site yet.');
    try {
      return await parlaySet(db, request, waitUntil || (() => {}), parts[1], parts[2]);
    } catch (error) {
      console.error('parlays error', error);
      return fail(500, 'Something went wrong. Try again.');
    }
  }
  if (parts[0] === 'trips') {
    const db = env.TRIPS_DB || env.DB;
    if (!db) return fail(503, 'Trips are not set up on this copy of the site yet.');
    if (request.method !== 'GET' && !fromOwnPage(request)) return fail(403, 'Not allowed.');
    try {
      return await trips(db, request, parts.slice(1).filter(Boolean));
    } catch (error) {
      console.error('trips error', error);
      return fail(500, 'Something went wrong. Try again.');
    }
  }
  const route = ROUTES[`${request.method} ${parts.join('/')}`];
  if (!route) return fail(404, 'Not found');
  if (!env.DB) return fail(503, 'Accounts are not set up on this copy of the site yet.');
  if (request.method !== 'GET' && !fromOwnPage(request)) return fail(403, 'Not allowed.');
  try {
    return await route(env.DB, request);
  } catch (error) {
    console.error('accounts error', error);
    return fail(500, 'Something went wrong. Try again.');
  }
}
