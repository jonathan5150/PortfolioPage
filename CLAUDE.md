# Working in this repo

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

## Accounts (sign-in)

- `frontend/functions/api/[[path]].js` is the accounts API (sign up / in / out, change password, delete account, saved choices). It uses a Cloudflare D1 database bound to the Pages project as `DB`; the schema is in `frontend/migrations/`.
- The ACCOUNT panel is `frontend/src/sports/shared/account/`. A signed-in visitor's TEAMS choices (`selectedTeams`, `selectedTeams:<league>`) sync to their account (`account.js`).
- D1 database `portfolio-accounts-test` (id `d0739c44-5ee2-4226-abc4-a790b5d2b1ec`) is bound as `DB` for the Pages **Production** environment, so the live site uses it (since 2026-12-01). The **Preview** environment (the test site) has no `DB` binding yet: the phone dashboard showed no Production / Preview switch. Plan: give the live site its own database later and bind this one to Preview.
- Without a `DB` binding the panel says accounts aren't available, and `/api` answers 503 with the deployment's binding names.
- The project is configured in the dashboard, not a `wrangler.toml`: adding one would make it the source of truth and could drop dashboard variables.
- Local: `npm start` passes `/api` to `wrangler pages dev` on port 8788 if one is running (see `setupProxy.js`).
