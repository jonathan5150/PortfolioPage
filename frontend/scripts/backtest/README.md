# Betting model backtests

Each script builds its model from public historical data, tests it walk-forward
(every season or year predicted only by a model trained on earlier ones), scores
it on a held-out stretch it never saw, and writes the JSON the app loads from
`public/models/`. Every feature comes from games played *before* the one being
predicted.

Needs Python 3 with pandas, numpy and scikit-learn (tested with 3.0 / 2.5 / 1.9).

| Sport | Script | Data | Writes |
|---|---|---|---|
| NFL | `nfl/backtest_nfl.py --games games.csv --out DIR` | `data/games.csv` from [nflverse/nfldata](https://github.com/nflverse/nfldata) (closing lines, rest, roof, weather, referee) | `nfl-model.json`, `nfl-history.json`, `nfl-backtest-report.json` |
| NBA | `nba/backtest_nba.py --data nba.csv --out DIR` | `data/nba.csv` from [ethanbell528-cmd/fda-project-1](https://github.com/ethanbell528-cmd/fda-project-1) (SportsbookReviewsOnline and hoopR/ESPN lines, CC BY) | `nba-model.json`, `nba-history.json`, `nba-backtest-report.json` |
| UFC | `ufc/backtest_ufc.py --data ufc_all_fights_wide.csv --out DIR` | [nlbair/ufc-data](https://github.com/nlbair/ufc-data) (CC BY 4.0; BestFightOdds lines) | `ufc-model.json`, `ufc-fighters.json`, `ufc-backtest-report.json` |

Copy the `*-model.json`, `*-history.json` and `ufc-fighters.json` files into
`frontend/public/models/` and the reports next to their scripts. When a model
changes, bump the cached-grades keys (`gradedPicks:vN` in PredictionRecord.js,
`${lg}GradedPicks:vN` in TeamSportPage.js) so the model results regrade.

## What the backtests found (November 2026)

All three markets are close to efficient: always taking the favourite, the
underdog, the home team or the over loses roughly the bookmaker's margin.
The models are built to find the games where the price is off, which is
often on the underdog.

**NFL** (walk-forward 2015-2024, holdout 2025 + 2026 to date)
- Winner: the model's value side (chance x price >= 1) lost 0.7% per pick over
  1,309 picks, 60% of them underdogs; always taking the favourite lost 3.6%.
  Holdout: -1.7% over 99 picks. Shown as a lean; tagged UPSET when it's the dog.
- Head-to-head dominance (+0.14), a visitor off a bye (-0.18) and division
  games (-0.10) were the features the market under-weights most.
- Totals: wind lowers scoring (-0.19 per 10 mph) and cold games went over a
  little more, but adding weather to the existing total lean didn't improve it
  out of sample, so weather stays in the explanation only.
- Spread: the model's side did worse than the existing road-team lean, so the
  existing spread rules stay.

**NBA** (walk-forward 2012-13 to 2021-22 for moneylines, 2013-14 to 2023-24 for
spreads and totals; holdout 2024-25 and 2025-26)
- The existing rest rule (home team with 2+ more days of rest) covered 56.6%
  over 129 holdout games and 57.5% over 2022-26, but only 49.2% in 2007-14 and
  52.0% in 2015-21, so it may be a recent pattern rather than a lasting one.
- The road team with 2+ more days of rest covered 53.5% (2007-14), 52.5%
  (2015-21) and 52.6% (2022-26): a small edge, but the only spread spot that
  cleared the 52.4% a -110 price needs in every stretch. Added as a second BET.
- Over three dozen other situational spots (back-to-backs, 3-in-4 nights, big
  favourites, head-to-head streaks, revenge, totals by size) didn't hold up
  in all three stretches (`nba/situational_spots.py`).
- Winner value side: -4.7% over 2,359 picks (54% underdogs) vs -4.4% for every
  favourite. A lean.
- The spread and total models hit about 50-51% walk-forward and 49% in the
  holdout, short of the 52.4% a -110 price needs, so they aren't used.

**UFC** (walk-forward 2018-2025, holdout the last 12 months)
- Winner bets (edge >= 4%): +0.6% over 908 walk-forward bets, 54% underdogs;
  -0.3% over 82 holdout bets in a year when every favourite returned +2.7% and
  every underdog -18.1%.
- Rounds over/under: right 59.8% (60%+ confidence: 64.6%) vs 53.0% for the
  majority side. Method of victory: 49.3% vs 42.4% for always "decision".

None of this is betting advice: the edges are small and the samples noisy.

## Strategy search (November 2026)

Two Node scripts score whole strategies the way the app's season record does
(a pick in every market of every game, flat stakes, closing prices):

- `nba/strategies.js` - NBA side-choosing rules over 2022-23..2025-26, with
  2026-27 to date as the check (`node collect.js 2027` refreshes it).
- `nfl/replay.js` - replays the app's own NFL picks (`buildLinePicks`, bundled
  on the fly) over every 2019-2026 regular-season game in `data/`, then tries
  tweaks on top.

**NBA.** No strategy makes money on every game; every market is within a few
percent of break-even. The app's spread default (the home team) lost 10.7% a
pick in 2026-27 (96-109) and the moneyline value side lost more than the
favourite over 2022-26. Now the moneyline and the spread always go on the
same team (the side with 2+ more days of rest, else the favourite: -3.1% and
-3.6% a pick over 2022-26, -2.3% / -3.6% in 2026-27) and totals follow a 3+
point move either way, else the under at 235+, else the over (-0.5% over
2022-26, +0.7% in 2026-27, against -1.6% / -1.9%). Taking the favourite on
the spread whenever the line is 3.5 or less, a team's head-to-head record,
back-to-backs and fading line moves didn't help.

**NFL.** Three tweaks, each better in 6 of the 8 seasons, together took the
model from +46.4 to +101.6 units over 2019-25 and from +32.9 to +41.2 in 2026
to date (1-unit flat stakes, all three markets):
- line of 3 or less: the moneyline goes on the spread pick's team (-1.0% a
  pick vs -3.9% for the model's own winner, 673 games);
- division games: the spread lean is the underdog (53.1% covers);
- primetime with the underdog at +150 or shorter: the moneyline on the
  underdog (-2.8% vs -4.2% for the favourite, 145 games).
Backing a team that won 3 of the last 4 meetings (or fading it), putting the
spread on the moneyline team, primetime unders and division unders did worse
or didn't hold up in 2026. Quarterback-vs-defence history isn't in the saved
data, so it wasn't tested. The team model was trained on 2015-2024, so its
own moneyline picks look better than they really were in those seasons; the
tweaks are measured against that, so their gains are if anything understated.

## This season's spots (December 2026)

`season/` scores rules on what the app's own pick engine saw for every
finished game (`collect.js`), at flat 1-unit stakes, this season and last
season (`--from/--to --suffix=-prev`). `search.js` tries single rules,
`combos.js` every pair of simple conditions ranked by the worse of the two
seasons, `final.js` the rules now in `leaguePicks.js`, `ufc.js` the UFC winner
picks. Rules that use the line's move are graded at the closing price (you
can only know the move at game time); grading them at the opener would be
lookahead.

| Market | Rule | This season | Last season |
|---|---|---|---|
| NBA total | moved up + home more rested: over; moved down in a close game: under | 42-25, +13.5u | 153-109, +31.0u |
| MLB moneyline | road team, total over 8.5, price steady | 220-196, +19.4u | 124-103, +18.6u |
| MLB run line | road team, favourite -150..-199, total over 8.5 | 130-81, +23.8u | 104-59, +24.4u |
| MLB total | under when a total over 8.5 moved up | 180-157, +3.0u | 178-149, +2.5u |
| NHL moneyline | road team, favourite shorter than -150, price steady | 55-48, +3.5u | 189-159, +22.2u |
| NHL puck line | road +1.5 when the home team is a favourite shorter than -150 | 97-35, +6.2u | 331-117, +24.4u |
| NHL total | follow a move of half a goal or more | 45-34, +14.7u | 188-183, +15.9u |

Everything else in those markets is a PASS. The NFL picks (+9.5u, +11.9u,
+10.7u this season) and the NBA moneyline and spread (+13.8u, +0.7u) were
already ahead and are unchanged; the NBA rest spread BET is 9-14 this season
(23 bets) after +9.8u last season and +7.4% over six seasons, and was left
alone rather than fitted to 23 games. UFC (only September-November 2026 have
prices on ESPN): winner picks +1.3u over 129 fights, the value BETs 16-8
(+7.9u), rounds 66%, method 51%; unchanged. With two seasons and many rules
tried, some of this is luck: treat it as a shortlist, not a guarantee.

## Second look (December 9, 2026): nothing beat the current picks

Ideas from the betting-market research (favourite-longshot bias, model-market
disagreement, overreaction to big line moves, key numbers, early-season NBA
totals, late-season NFL spots) were scored against what the app picks now, at
flat 1-unit stakes, every game. A change had to beat the current pick in each
season on its own, not just in total. None did, so the picks are unchanged.

- **MLB** (2025 and 2026, every game, leans plus the BET spots): the moneyline
  lean on the home team (+10.4u / -37.6u) beat the favourite, heavy favourites
  only, ESPN's predictor side (with and without a 3% edge) and following or
  fading 3-point price moves; the run line lean on the +1.5 side (+61.1u /
  -53.3u) beat the home team, the predictor side and the -1.5 on heavy
  favourites; the total lean on the under beat following or fading the move,
  overs on low totals and the shorter-priced side. Some won one season and
  lost the other by more.
- **NBA** (2025-26 and 2026-27 to date): taking ESPN's predictor side on the
  spread looked better at the opening line (-3.7% vs -5.2%, +1.2% vs -3.9%)
  but worse at the closing line (-6.7% vs -5.8%, -13.8% vs -9.6%): the
  predictor updates with news that also moves the line, so at the opener it
  was seeing the future. The underdog when the opening spread is 8+ covered
  47.3%, 49.0%, 51.0% and 50.0% over four seasons: a coin flip. The total
  under lean beat the projected total, following the move, early-season overs
  and big-total unders.
- **NFL** (replay.js, 2019-2025 and 2026): moneyline on the favourite when the
  dog is +250 or more (+1.7u over 2019-25, -2.5u in 2026), the dog at +7
  (-4.3u, +1.9u), fading a 1.5-point total move (+5.1u, -23.2u), the FPI side
  when it disagrees with the price by 5-8%, dogs at +3, road dogs, following or
  fading spread moves, unders on 49+, overs on 38 or less and late-season dogs
  all did worse overall or in 2026.
