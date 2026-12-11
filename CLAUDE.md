# Working in this repo

## Project brief

**What it is:** Jonathan's portfolio site with sports pages (NFL, NBA, MLB, NHL, UFC): game cards, box scores, model picks, accounts; and a Road Trip Planner at `/roadtrip`. Create React App (`frontend/`) on Cloudflare Pages, with Pages Functions and D1 for accounts and model results.

**How to run it:**
- `npm --prefix frontend start` → dev server on 127.0.0.1:3000 (or the `frontend` entry in `.claude/launch.json`). `npm test`, `npm run build` as usual.
- Phone preview: Tailscale Serve (tailnet only) → dev gateway on 127.0.0.1:3099 → dev server. The gateway (`tools/dev-gateway/`, `install.ps1` / `-Uninstall`) starts the dev server when the page is opened and it isn't running; it starts at Windows logon. `frontend/scripts/phone-preview.ps1` prints the phone address.
- Voice panel: `tools\claude-voice\start-voice.ps1` in a terminal (Serve path `/__claude-voice` → 127.0.0.1:8790). Token and settings in `tools/claude-voice/config.json` and `frontend/.env.development.local`, both git-ignored.
- Optional local API: `wrangler pages dev` on 8788.

**Current state:**
- Live and test run the Dec 4 push: Dart Sass (`sass` 1.77.8 instead of `node-sass`; the PC's Node is 26), team cell shine (once when cells appear), and the voice panel rework 2: a two-part pill (mic / chat) that morphs into the chat, chat mic, effort drop-down (applies on the next `start-voice.ps1` start), 5-hour / weekly usage from the voice session's status line (`statusline.js`), live progress line, chat kept 6 h, CLEAR, compact empty chat. Earlier: Dec 3 voice confirm card, dev gateway, logo nudges.
- Road Trip Planner (`src/roadtrip/`, live and test since Dec 5; sheet drag and non-overlapping map labels added by voice): Leaflet map (Esri tiles; CARTO now needs a key), Photon search, OSRM routes, Google Maps links. Trips save to accounts in the live database on every copy of the site (test site via the `TRIPS_DB` binding, dev server via `setupProxy.js` → test site; `ROADTRIP_API` overrides). `0003_trips.sql` is applied to both databases; signed out it saves in the browser.
- Dec 6 push: voice chat keeps a typed message and shows why when sending fails (usually the voice session isn't running).
- Dec 7 push (406fc57f, live and test): picks and grades made centrally by an hourly GitHub Actions job (`frontend/scripts/model-picks/`, `.github/workflows/model-picks.yml`, :17 past each hour; Actions was switched on for the repo) into D1 (`model_picks`, migration 0004, applied to both databases), frozen when a game starts, graded when final; pages only read them. Secrets CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (D1 edit) are set in the repo. First run graded every season (NFL 192, NBA 336, MLB 2,498 last season, NHL 482, UFC 581). Same push: retuned NFL bet rules, ML LIMIT default -200, PICKS filter everywhere, leans in every market for NBA totals / MLB / NHL, UFC month and year to date, new grades keys.
- Dec 8 push: win chance trace behind every sport's period-by-period score rows (ESPN's per-play chances; NFL, NBA, MLB; the NHL has none), white haloed scores, score rows as wide as the team cells, panels under the games fade again while sliding. Then the NFL live field (`LiveField.js`: end zones, ball, line of scrimmage, line to gain, possession arrow, latest play animated) went live on both sites too. Then: an NHL estimate was tried and removed (ESPN has no hockey win chances; ours looked bad), so the NHL has no trace; the trace spans the rows' full width (`TRACE_FULL_WIDTH`) and fills both rows: each team's side covers as much of the box as its win chance (away from the top, home from the bottom), filled with its team cell's gradient (one over the whole box) and edged in its cell border colour; team cells and the fill are dark at both sides, brightest in the middle (`getTeamBackgroundStyle(…, { bothSides: true })`); no line between the score rows and no team-coloured bar by their logos; the Rams' score-row logo is gold like its cell (`logoColorFilter`); no dashed midline; no gold tint on the leader's total.
- Dec 8 push: FILTER replaces TEAMS + GAMES on every sport (`GamesFilter.js`: TEAMS / GAMES lists, linked counts, "N HIDDEN" on sections via `SectionCount.js`; the old per-card hide mode is gone); sport menu options show free sport photos (`SportTexture.js`, `public/images/sports/`, credits page linked from the menu); UFC's MAIN EVENT tag hides on an opened fight.
- Dec 8 push 2: SETTINGS gets FONT (10 Google fonts), COLORS (14 schemes, html[data-color]; the sports pages' gold is now `--accent-rgb` / `--accent-deep-rgb`) and STYLE (10 page looks with their own animated backgrounds, html[data-look], `SiteBackground/SiteLooks.css`) as drop-downs (`SettingSelect.js`), all in `utils/siteLook.js`, saved in cookies and synced to accounts; holding a sport menu option shows its photo credit (credits link in SETTINGS).
- Dec 9 push: SETTINGS > SHOW SCOREBOARDS (`utils/scoreboards.js`, synced): ON keeps every live and finished game's score rows open on every sport (drawers marked `.pinned`), and the loading screen preloads their win chances (via `preloadOdds`, keys `nflsummary:` / `summary:<lg>:`); win chance border drawn unfiltered so it matches the cell; FONT button has a Tt icon, drop-down icons aligned, lists stay open after a pick; voice chat box: Enter adds a line, only SEND sends.
- Dec 9 push 2: scoreboards kept open by SHOW SCOREBOARDS wait for their win chances; every started game's summary loads with the page (awaited with the setting on, in the background otherwise), so opened games have their fill at once; sport menu photos preload with the page. The old CRA `App.test.js` was deleted (it couldn't parse axios and checked for the starter page); all tests pass.
- Dec 9 push 3 (main only; test stays at push 2): new FONT list (Montserrat, Poppins, Open Sans, Roboto Condensed, Nunito, Roboto Slab, Playfair Display, JetBrains Mono, Orbitron) loaded as size-matched FontFace copies so switching moves nothing (`siteLook.js`); SHOW SCOREBOARDS toggle holds the settings row in place (`utils/keepInPlace.js`); menus preloaded (`useAsyncData` remembers results and draws instant loads mid-slide, more background prefetch, `utils/preloadImages.js`); model alternatives tested, none better, so no pick changes (backtest README).
- Dec 10 push (main only): every sport but UFC has four game tabs, BOX SCORE (a note before the game) / GAME LINES / TEAM STATS / PLAYER STATS. PLAYER STATS (`PlayerStatsPanel.js`, `playerProps.js`): STAT drop-down, then PLAYER (only those with a DraftKings line in it, or ALL PLAYERS: rows with last-10 hit pill, line, O/U prices); a player's card has a season row under the photo and his last 10 games as gold/grey bars with the line dotted ("1+" markets drawn at 1). Once a game starts, a player who made his line in it gets the green corner (box score via `getGameStats`, or his game log once it has the game; Dec 10 push 2). Lines come free from ESPN's core API (`odds/100/propBets`); NFL prices from the SportsGameOdds slate, which now also asks for 11 NFL prop stats (same request; the free plan counts games). NFL ANYTIME TD keeps the TD list; TD cards use the same bar chart. NFL pre-game QB is the depth chart starter (`getStartingQb`). Rams logo gold everywhere (CSS on its logo URL). Voice chat: box stays one size, COLLAPSE / EXPAND beside CLEAR, and tapping or typing in it leaves the page alone (`data-overlay`, `utils/overlay.js`).
- Dec 10 push 3 (main only): the overnight animation pass is kept whole: 18 motions (`src/sports/shared/motion/Motion.scss`, imported in App.js; CountUp, useChangeFlash, useEntering), on everywhere except GRAPHICS > LOW and reduced motion (`motionOn.js`); the dev-only MOTION LAB switches are gone. Also: opening FILTER no longer closes the open game; the win chance fill draws only the first time it shows (`WinChanceTrace` `shown`), and score rows no longer fade in again when the list comes back after a game closes.
- Dec 10 push 5 (main only): STARTING SOON pulse animates colour only (it kept times visible as a game opened); live team cells: one sweep band crosses both cells every 6.5 s and logos breathe through `--wm-breathe` (centred), all in step (`utils/syncPulse.js` pins `nflPulse` / `m-breathe` / `m-live-shine` to one clock, live dots included); NBA live scoreboard every 10 s (ESPN's feed refreshes about that often), others 20 s; STARTS IN X MINUTES beside start times within the hour (`StartsIn.js`); NFL kickoff shows breathing blanks instead of ESPN's "Game" (`noPlayYet`). Voice chat: every progress note stays as a thinking line; the server tracks whether Claude is working (hello `busy`, `turn` events) so a reload shows it; UserPromptSubmit / Stop hooks (`tools/claude-voice/hook.js`, added to `voice-settings.json` by `start-voice.ps1`, secret in git-ignored `hook.json`) put messages typed in the Claude app and Claude's answers in the chat; server and hooks take effect at the next `start-voice.ps1` start.
- Dec 10 push 6 (main only): live NFL card is team cells, play box, field (50px, square corners, end zones 5 yards deep with faint sideways logos and team names), then the scoreboard; live games' TV / temperature / wind sit on the gold time line (`LiveInfoRow`), no kickoff bar. Every sport's scoreboard: no heading row, 50px, fill to the box edges, rounded underneath; the win chance colours only up to now (grey breathing now line, `.win-chance-nowline`), finished games to the right edge, revealed left to right easing into now the first time (reset when switching sports). 2px gaps between team cells and rows. BOX SCORE starts on the away team until there are scoring plays. Only LIVE open by default when games are live. MLB opens on this year's last game day until Jan 1 (`lastSeasonDay`, one request). SHOW SCOREBOARDS on by default. Fixed: an opened game jumping back right after load (the scroll panel's React className wiped useGameFocus's classes; `data-entering` now).
- Dec 10 push 7 (main only): finished/upcoming games sweep once across both team cells (same band and path as live, `--sweep-from/--sweep-to` in sports.scss); live sweeps restart when LIVE opens or the day changes (`restartLiveSweep`, syncPulse.js); section counts are 20px circles with a gold ring (LIVE: red, breathing ring); shorter league live play box.
- Dec 11 pushes (main only): NFL box score REC/T column with YDS and TD lined up across passing / rushing / receiving (receiving SHR = target share); the time / venue / weather row only on an opened NFL game (gone from NBA, MLB, NHL); live win chance line clipped at the now line; fill at 95%; MODEL's unit size starts at $100; THIS DAY'S / WEEK'S RESULTS lines each end with their profit (no separate period profit row), and MARKET filters those lines. Voice chat effort menu types `/effort <level>` into the running voice session (`tools/claude-voice/type-into-session.ps1`, Jonathan's one approved exception to never typing into that terminal) and saves it for the next start.
- Dec 11 push (overnight): PLAYER STATS opens on SUGGESTED (every sport with player stats): up to 10 player prop bets for the game from DraftKings' lines (NFL: SGO prices + ANYTIME TD), each with the bet, its price, the player's last-10 bar chart (an UNDER's bars gold where he stayed under) and plain-words reasons: last-10 and season hit rates, averages, games vs this opponent, form, streaks, a repeating over/under PATTERN and what it says is due, our chance against the price's (`shared/api/suggestions.js`, `getPlayerHistory` adds last season's game log and drops preseason games). Backtested on this season's finished games (NBA 352 games: 51.9%, -1.2% a bet, unders about even; NHL 457: -6%); defaults (`TUNE`) leave out comebacks, odd lines, -150 or shorter and big claimed edges, and lean to unders. Harness: scratchpad sbt/ (not in the repo). PATTERNS (right under SUGGESTED): up to 10 repeating over/under runs (last 20 games, 2 per player), longest first, each with the side that's due, its price and the usual 10-game chart, stretched over the whole run when it's longer (up to 20 games, `dense` chart).
- `scripts/backtest/season/collect.js` fails to bundle: `entry.js` still imports `../../model-results/shim` (now `model-picks/shim`).
- Nothing known broken.

**Key decisions:**
- Dart Sass (`sass`) instead of `node-sass`: works on any Node version; pinned to 1.77 to avoid the newer versions' legacy-API warning flood.
- Background lines are canvases, not CSS mask layers: the masks used ~100 MB of GPU tiles on the phone and caused missing-tile flicker.
- Open/close slide is a transform on the panel's children after jumping `scrollTop`: the main thread can't keep up with the 120 Hz phone screen.
- Dev gateway runs detached (started through WMI) so it survives Claude app restarts.
- Voice uses Claude Code Channels; Jonathan confirms the dev-channel prompt and tool approvals himself, never automated.
- Tailscale Serve only, never Funnel: the dev server must not be public.
- Road trips always use the live database (own cookie `tsid`): the only way one trip opens on dev, test and live.
- Leaflet + free map services, Google only via links: no API key or billing needed.
- Since Dec 9 pushes go to `main` only (`git push origin test:main`); the test site is kept but unused, since phone testing happens on the dev server over Tailscale.

**Next steps / open questions:**
- Grading lag: GitHub ran the hourly model-picks cron only twice on Dec 10 (scheduled runs get throttled), so finished games waited ~12 h. Planned (Jonathan: "tomorrow"): a Cloudflare Worker cron every ~10 min dispatching the workflow, with a GitHub token (Actions write) Jonathan adds as a secret himself.
- The voice session still needs `start-voice.ps1` run by hand after a reboot or a server.js change (the dev-channel prompt is Jonathan's to answer); a panel restart button was tried and removed for that reason.
- Try the voice rework on the phone (it was tested in the PC browser).

Last updated: 2026-12-11. PLAYER STATS > SUGGESTED and PATTERNS.

## Deploy workflow: test first, then main

The site deploys from Cloudflare Pages:

| Branch | Address | Purpose |
|---|---|---|
| `main` | https://jonathanrainey.dev | Live site |
| `test` | https://test.jonathanrainey.dev (also https://test.portfoliopage2.pages.dev) | Test copy for checking changes on a phone before they go live |

Rules:

- **"Push to test"** means: commit the changes to the `test` branch and push it. Before committing, bring `test` up to date with `main` (merge `origin/main` into `test`) so the test site matches live plus the new changes. After pushing, wait for the Cloudflare Pages check on the commit to finish and report the result and the test address.
- **"Push to main"** means: merge `test` into `main` (fast-forward when possible) and push `main`. Only do this when Jonathan explicitly says so.
- Never push directly to `main` without that instruction, even for small fixes.
- Feature branches are fine for work in progress, but changes reach `main` only through `test`.

## Project layout

- `frontend/` is a Create React App project (`npm start`, `npm test`, `npm run build`).
- `frontend/functions/` holds Cloudflare Pages Functions (same-origin proxies for ESPN and nflverse). `functions/` at the repo root re-exports them.
- `frontend/src/setupProxy.js` serves the same proxy paths under `npm start`.

## Phone preview (dev server over Tailscale)

- Jonathan works from the Claude app on his phone (Remote Control) and watches changes live on the phone at `https://<this PC>.<tailnet>.ts.net/`, which `tailscale serve` forwards to the dev server. Only devices on his Tailscale account can open it; never use `tailscale funnel` (public).
- Start the dev server with the `frontend` entry in `.claude/launch.json` (preview_start), which runs `npm start`. `frontend/.env.development` keeps it on 127.0.0.1 and points the live-update socket at whatever address the page was opened from, so saving a file updates the phone too.
- `frontend/scripts/phone-preview.ps1` checks Tailscale, sets up the share if it's missing and prints the phone address (`-Stop` turns the share off).

## Claude voice (dev site microphone, development only)

- `tools/claude-voice/` (channel server + launcher, see its README) and `frontend/src/devtools/claudeVoice/` (the panel). `src/index.js` loads the panel only under `npm start` with `REACT_APP_CLAUDE_VOICE=on` in the git-ignored `.env.development.local`; production builds drop it.
- Start the voice session with `tools\claude-voice\start-voice.ps1` in a terminal. Claude Code asks the user to confirm the development channel on every start; never answer that prompt or tool approvals for him.
- Never commit `tools/claude-voice/config.json`, `mcp.json`, `history.jsonl` or `.env.development.local` (token and chat).

## Accounts and model results (Cloudflare D1)

- `wrangler.toml` (repo root) is the Pages project's config for the build output, compatibility date and D1 bindings: the live site (`main`) uses the database `portfolio-accounts` (id `38414b3a-bc74-4195-8a3a-2494c2c2969f`), the test site (every other branch, `env.preview`) uses `portfolio-accounts-test` (id `d0739c44-5ee2-4226-abc4-a790b5d2b1ec`). Both are bound as `DB`. Once deployed the file is the source of truth (the dashboard can't edit those settings); the secrets (`SGO_API_KEY`, `ODDS_API_KEY`) stay in the dashboard. The phone dashboard has no Production / Preview switch, so change bindings here.
- Schema: `frontend/migrations/` (apply new files to both databases).
- `frontend/functions/api/[[path]].js`: accounts (sign up / in / out, change password, delete account, saved choices) and `GET /api/model-results/<league>?key=<grades key>`.
- The ACCOUNT panel is `frontend/src/sports/shared/account/`. A signed-in visitor's TEAMS choices (`selectedTeams`, `selectedTeams:<league>`) sync to their account (`account.js`).
- Model results: each build grades the games the site's database doesn't have yet (`scripts/model-results/precompute.js`, reading the live or test site's `/api/model-results`) and writes them all to `/model-results/<league>.json`; the first request after a deploy reads that file into the database. The MODEL panel's SEASON TO DATE comes from the database. Changing a league's pick rules means bumping its key in `GRADES_KEYS` (`src/sports/shared/api/modelGrading.js`).
- Local: `npm start` passes `/api` to `wrangler pages dev` on port 8788 if one is running (see `setupProxy.js`).

## Backtests

- `frontend/scripts/backtest/season/`: `collect.js` saves every finished game of a league's season with what the pick engine saw (`node --experimental-fetch` on Node 16); `search.js`, `combos.js`, `final.js`, `ufc.js` score rules on it. Keep the data files out of git (write them to a temp folder).
