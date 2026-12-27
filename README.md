# COURTSIDE IQ

[![CI](https://github.com/krisfigueiredo-ui/courtside-iq/actions/workflows/ci.yml/badge.svg)](https://github.com/krisfigueiredo-ui/courtside-iq/actions/workflows/ci.yml)
[![Preview](https://github.com/krisfigueiredo-ui/courtside-iq/actions/workflows/pages.yml/badge.svg)](https://krisfigueiredo-ui.github.io/courtside-iq/)
![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-pgvector-4169E1?logo=postgresql&logoColor=white)

**Live site: https://krisfigueiredo-ui.github.io/courtside-iq/** (real games, rebuilt every two hours, live scores in the browser)

Basketball analytics platform for the NBA and NCAA Division I men's basketball, running on real data: schedules, live scores, final scores, team and player box scores, DraftKings opening and closing lines (game lines, first-half and team totals, NBA player props), the NBA injury report and NBA rosters from ESPN's public APIs. It combines a live scoreboard, league-specific machine-learning projections, Monte Carlo simulation, sportsbook market comparison, player prop distributions, a trends lab, a permanent prediction archive with automated grading, a data import and cleaning pipeline, and an AI research assistant that answers questions from the platform's own records.

![Command Center](docs/screenshots/command-center.png)

> COURTSIDE IQ is research and analysis software. Forecasts are probability estimates and are not betting or financial advice. The application never places wagers.

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Getting started](#getting-started)
- [Configuration](#configuration)
- [Data](#data)
- [Modeling](#modeling)
- [Prediction archive and grading](#prediction-archive-and-grading)
- [Data management](#data-management)
- [COURTSIDE AI](#courtside-ai)
- [Testing](#testing)
- [Deployment](#deployment)
- [Limitations](#limitations)

## Features

| Workspace | What it does |
|---|---|
| Command Center | Today's slate as one sortable table of model against market (spread, total, win probability, deltas), largest disagreements, rolling track record, latest graded forecasts, projected scorers |
| Live Games | Live terminal per game: scoreboard and linescore, ESPN's per-play win probability with the score margin underneath and the model's pre-game line, inferred possession, live pace against expected pace, interactive shot chart with zone splits, virtualised play-by-play, player box score. NBA and NCAA tabs hold slates, schedules, efficiency standings and directories |
| Market Intelligence | Line screen with model lines, cover and push probabilities, EV and no-vig prices; line movement on TradingView Lightweight Charts (open, every observed change, close, model price line); totals lab; player prop distributions |
| Research Lab | Team and player trends, sortable directories with conference filters, team and player comparisons, data import and export |
| Picks & Performance | Model picks: open bets and leans with a countdown to tip-off, the worst price to accept and a live check against the current DraftKings line; the side of the line the model's own projection is on for every upcoming spread, total and close moneyline, and for NBA player props priced near even, with the record of those sides; and the live record by kind of pick, for forecasts frozen before tip-off since November 26, 2026; graded forecast archive, calibration, accuracy by market, streaks and splits by team, player and conference (current and longest runs, last 10, over/under splits, results against the closing line), closing line value, picks journal, error analysis |
| Model Intelligence | Version registry and comparison, held-out metrics and benchmarks, walk-forward and season backtests, reliability diagrams, feature importance, SHAP explanations, Optuna tuning, simulation explorer |
| COURTSIDE AI | Collapsible side panel that knows the selected game, team, player and market; answers separate verified data, model estimates and interpretation, with record citations |

Global search and a command palette (`⌘K` or `/`) jump to any game, team, player or workspace. A league filter, the data status (source, build time, freshness, active models) and a light or dark theme live in the top bar.

## Screenshots

| Live Games | Game detail |
|---|---|
| ![Live Games](docs/screenshots/live-games.png) | ![Game detail](docs/screenshots/game-detail.png) |
| **Streaks & splits** | **Market Intelligence** |
| ![Streaks and splits](docs/screenshots/streaks.png) | ![Market Intelligence](docs/screenshots/markets.png) |
| **Model Intelligence** | **Team page** |
| ![Model Intelligence](docs/screenshots/model-intelligence.png) | ![Team page](docs/screenshots/team.png) |
| **Light theme** | |
| ![Live Games, light theme](docs/screenshots/live-games-light.png) | |

<img src="docs/screenshots/mobile.png" alt="Mobile game view" width="300">

## Architecture

```
courtside-iq/
├── backend/                 FastAPI service (Python 3.12+)
│   ├── app/
│   │   ├── models.py        SQLAlchemy schema (26 tables)
│   │   ├── registry/        NBA franchises, NCAA schools and conferences, NBA seed roster
│   │   ├── providers/       ESPN client and sync (default); BALLDONTLIE and The Odds API clients
│   │   ├── ml/              Point-in-time features, game model, props model, simulator, metrics
│   │   ├── services/        Modeling, market math, settlement, performance, trends, diagnostics
│   │   ├── data_mgmt/       Import pipeline, exports, dataset snapshots
│   │   ├── ai/              Retrieval (pgvector), read-only tools, Claude tool-use loop
│   │   ├── api/routes.py    REST API and SSE ticker
│   │   ├── scheduler.py     Data refresh, forecast archiving, settlement
│   │   ├── static_export.py Static preview data export
│   │   └── cli.py           Operations CLI
│   ├── alembic/             Database migrations
│   ├── data/espn_snapshot/  Committed real dataset (gzipped CSV + manifest)
│   ├── data/demo_snapshot/  Synthetic dataset used by the test suite
│   └── tests/               Backend test suite
├── frontend/                Next.js 15 app: workspaces, design system, charts, Storybook stories, Playwright tests
├── docs/                    Deployment guide, dataset reference, screenshots
├── .github/workflows/       CI and GitHub Pages preview deployment
└── docker-compose.yml       PostgreSQL + pgvector, Redis, API, worker, web
```

| Layer | Technology |
|---|---|
| API | FastAPI, SQLAlchemy 2, Alembic, Pydantic |
| Storage | PostgreSQL 16 with pgvector (SQLite supported for development), Redis cache |
| Modeling | LightGBM, CatBoost, XGBoost (benchmark), scikit-learn, SHAP, Optuna, NumPy, pandas, SciPy |
| AI | Anthropic Claude API, pgvector retrieval |
| Frontend | Next.js 15, React 19, Tailwind CSS design tokens, Radix UI with shadcn-style components, Apache ECharts, TradingView Lightweight Charts, TanStack Query, Table and Virtual, Zustand, cmdk, Framer Motion, Lucide, Geist and Geist Mono |
| Frontend quality | Vitest, Playwright (desktop, tablet, mobile), Storybook |
| Delivery | Docker, GitHub Actions |

## Getting started

### Live site

https://krisfigueiredo-ui.github.io/courtside-iq/ is rebuilt by `.github/workflows/pages.yml` on every push to `main` and every two hours. Each build restores the committed real-data snapshot, syncs everything since then from ESPN, retrains the models, re-runs the walk-forward backtest and freezes forecasts for upcoming games. Between builds the browser refreshes the score, period and clock of games in progress directly from ESPN. Features that write data (picks, imports, retraining) and the AI assistant require the full application.

### Docker

```bash
git clone https://github.com/krisfigueiredo-ui/courtside-iq.git
cd courtside-iq
cp .env.example .env
docker compose up --build
```

- Web: http://localhost:3000
- API documentation: http://localhost:8000/docs

On first start the API restores the committed real-data snapshot, syncs the days since it was taken from ESPN, trains both leagues' models and builds the prediction archive. This takes about two minutes. No API key is needed.

### Local development

Requirements: Python 3.12+, Node.js 22.

```bash
make install        # Python virtualenv + npm dependencies
make api            # http://localhost:8000 (SQLite by default)
make web            # http://localhost:3000 (second terminal)
```

Run `make help` for all targets.

## Configuration

Settings are read from environment variables (see `.env.example`). API keys are used only by the server and are never sent to the browser.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | SQLAlchemy URL. Default `sqlite:///./courtside.db` |
| `REDIS_URL` | Optional provider response cache |
| `DATA_SOURCE` | `espn` (default): real data from ESPN's public API, no key. `demo`: the synthetic dataset |
| `ESPN_SEASONS_NBA`, `ESPN_SEASONS_CBB` | Seasons of history to load on first run (default 3 and 2) |
| `ESPN_POLL_SECONDS` | Live refresh interval for scores and lines (default 60) |
| `BALLDONTLIE_API_KEY` | Optional alternative feed for games, box scores, rosters, injuries |
| `ODDS_API_KEY` | Optional: more sportsbooks and alternate lines (The Odds API v4) |
| `SPORTSDATAIO_API_KEY` | Health checks only; endpoint mapping depends on the subscription |
| `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `AI_EFFORT` | COURTSIDE AI |
| `LICENSED_LOGO_BASE_URL` | Base URL of a licensed logo CDN (`{slug}.svg`) |
| `LIVE_POLL_SECONDS`, `ODDS_POLL_SECONDS` | Refresh cadence |
| `MONTE_CARLO_SIMS`, `RANDOM_SEED` | Simulation size and reproducibility |
| `USE_DEMO_SNAPSHOT` | With `DATA_SOURCE=demo`, load the committed synthetic dataset (default `true`) |
| `ADMIN_TOKEN` | Protects retrain, tune, refresh and asset registration endpoints |
| `MLFLOW_TRACKING_URI` | Optional experiment tracking |

### Data sources

With `DATA_SOURCE=espn` (the default) the scheduler:

- refreshes scores, game status and DraftKings lines for yesterday, today and tomorrow every minute, and the next seven days of schedule every hour
- loads team and player box scores for each game as it goes final
- refreshes the NBA injury report every 30 minutes and records each upcoming game's injury impact
- verifies NBA rosters against ESPN every six hours
- freezes pre-game forecasts and grades them after the final

Every hour it also loads DraftKings player props, first-half totals and team totals for NBA games tipping off in the next 36 hours (and the closing props of games that have finished) from ESPN's core API. With `ODDS_API_KEY` set it adds more sportsbooks and alternate lines.

`DATA_SOURCE=demo` runs on a synthetic dataset instead. The interface then shows a demo banner and `DEMO` labels, and every demo row carries `is_demo = true`. The test suite uses this mode so it runs offline.

## Data

The repository includes a snapshot of the real dataset in `backend/data/espn_snapshot/`, as gzipped CSV files with a manifest of row counts and SHA-256 checksums (taken November 26, 2026):

| Table | Rows |
|---|---|
| Games: NBA 2024-25, 2025-26 and 2026-27 to date; Division I 2025-26 and 2026-27 to date | 10,150 |
| Team box scores | 19,494 |
| Player game logs (NBA) | 62,682 |
| DraftKings line snapshots (spread, total, moneyline, first-half and team totals; opening and closing) | 86,168 |
| DraftKings player prop lines (points, rebounds, assists, threes, PRA; opening and closing) | 22,885 |
| Teams (30 NBA, 365 Division I) and conferences | 395 / 34 |
| Players, verified roster memberships, injury reports | 766 / 539 / 114 |
| Archived predictions (export only) | 17,050 |

Sources: ESPN's public site API (`site.api.espn.com`) and core API (`sports.core.api.espn.com`, player props), which need no key but are unofficial and undocumented. Notes:

- Closing lines carry no timestamp. They are recorded five minutes before tip-off, opening lines 24 hours before.
- ESPN has no lines for the 2024-25 NBA season or the first weeks of 2025-26, so those games are training data only.
- Team logos and player headshots are linked from ESPN's image CDN, not bundled.

`docs/DATA.md` documents the files and columns. To refresh or reload the data:

```bash
cd backend
python -m app.cli bootstrap            # sync from ESPN, train, backtest
python -m app.cli export-snapshot      # database -> backend/data/espn_snapshot
python -m app.cli load-snapshot --dir data/espn_snapshot   # snapshot -> empty database
```

The synthetic dataset used by the test suite is in `backend/data/demo_snapshot/` (generated by `backend/app/ml/synthetic.py`). Other historical data can be imported through Data Management.

## Modeling

### Features

Features are computed strictly in chronological order: each game uses only games completed before it. A test asserts that changing a later result never changes an earlier game's features.

- Opponent-adjusted offensive and defensive efficiency
- Pace and four factors on both ends (eFG%, turnover rate, offensive rebound rate, free throw rate)
- Recent form (last 5 and 10 games), home and road splits, rest days and back-to-backs, travel distance
- Pre-game injury impact, lineup changes, strength of schedule
- College only: conference strength, non-conference performance, neutral sites, roster continuity, and empirical-Bayes shrinkage toward a conference prior for small samples

Games with a final score but no box score (score-only imports, feeds without box scores) still update efficiency, using points over expected possessions, and count as training data.

### Game model

1. A structural baseline: expected pace multiplied by opponent-adjusted points per possession.
2. LightGBM and CatBoost regressors learn the residual on top of the baseline for margin, total and first-half total; the projection is their average, scaled by a weight between 0 and 1 fit on the calibration fold (how much of the learned adjustment holds up out of sample). XGBoost is trained as a benchmark.
3. Each game is simulated 10,000 times (configurable) from a bivariate normal distribution of margin and total, with spread and correlation estimated on an out-of-sample calibration fold. Scores are rounded to integers, ties go to simulated overtime, and seeds are fixed per game.
4. Win probability is recalibrated with isotonic or Platt scaling only when that beats no recalibration on cross-validated Brier score by at least 0.002. Cover, push and over/under probabilities come from the simulated outcomes, so any alternate line can be priced.

Spread and total probabilities use a market-informed mean: `w * model + (1 - w) * market line`. The weight `w` is fit on the calibration fold. The pure model projection is still the line shown against the sportsbook.

### Validation

- Earlier seasons train the model; the current season is a walk-forward backtest. Each current-season forecast is frozen at tip-off and graded against the DraftKings closing line
- Within the training seasons, a chronological split: 70% train, 15% calibration, 15% test
- Four expanding-window walk-forward folds
- A season-by-season backtest: train on every earlier season, test on the next
- Metrics: MAE, RMSE, Brier score, log loss, expected calibration error, hit rate with Wilson intervals
- Hyperparameter search with Optuna on a chronological validation fold

### Results on real games

Held-out test fold (the last 15% of the training seasons):

| League | Test games | Margin MAE (ensemble / XGBoost / baseline) | Total MAE (ensemble / XGBoost / baseline) | Win Brier |
|---|---|---|---|---|
| NBA | 383 | 11.93 / 12.59 / 11.77 | 15.03 / 15.50 / 15.30 | 0.172 |
| CBB | 767 | 9.19 / 9.48 / 9.22 | 13.57 / 13.94 / 14.37 | 0.196 |

2026-27 season to date, walk-forward and graded against DraftKings closing lines (snapshot of November 26, 2026):

| League | Games | Moneyline | Spread | Total |
|---|---|---|---|---|
| NBA | 270 | 187-83 (69.3%) | 135-135 (50.0%) | 133-137 (49.3%) |
| CBB | 1,115 | 843-272 (75.6%) | 555-559 (49.8%) | 620-494 (55.7%) |

NBA player props against the DraftKings closing prop line: points 1,738-1,657 (51.2%), rebounds 1,136-1,091 (51.0%), assists 850-770 (52.5%), threes 887-788 (53.0%), PRA 1,377-1,266 (52.1%). First-half totals 140-120 (53.8%). The fitted prop blend puts no weight on the model for points and rebounds (the closing line alone predicts best), about 0.1 for assists, and keeps the 0.5 prior for threes.

The closing line is hard to beat. Against the spread, both leagues are at coin-flip level, props are a point or two above 50% before the vig, and the fitted market weight for NBA spreads and totals is zero: the model adds no information beyond the NBA closing line. The tree ensemble improves college totals clearly over the efficiency baseline, and college totals are 55.7% over 1,114 games, with overs and unders hitting at similar rates while games split 50.5% under. That is one month of one season, so treat it as a lead to keep testing, not a proven edge. The live site recomputes these figures on every build.

### Player props

1. Minutes: LightGBM on recent and season minutes, rest, blowout risk (absolute projected spread), teammate injuries and sample size.
2. Opportunity: per-minute production rates, shrunk toward the season rate and adjusted for pace and opponent defense.
3. Outcomes: Negative Binomial simulations that share a game-flow multiplier, so points, assists and threes are positively correlated. PRA is summed per simulation.

DraftKings prop lines (points, rebounds, assists, threes, PRA) come from ESPN's core API. ESPN does not label which of the two prices is the over: lines are exact, so grading is exact, but prices are approximate (averaged when the two are close; when lopsided, assigned using the player's own recent game log, and the prop is skipped when that is ambiguous). When a sportsbook line exists, the mean is anchored to it with a per-stat weight. The weight is fit on the oldest 70% of settled prop forecasts and checked on the newest 30%. It is adopted only when it beats the default weight of 0.5 on that holdout, and it applies to new forecasts only.

## Model picks and the live record

The Model picks tab (and the Command Center and each game page) states what the model would bet. A pick is the model's official pre-game forecast with its expected value at the posted price. The model's own EV is not trusted on its own, because high-EV forecasts have not reliably done better (NBA props rated above 10% EV returned about −1% over 3,750 backtest picks). Each pick is tiered by how past forecasts of the same league, market and EV range actually did:

| Call | Rule | Stake |
|---|---|---|
| Bet | EV of at least 2% and comparable past picks (50 or more) made money | 1 unit |
| Lean | positive EV but fewer than 50 comparable past picks | 0.5 unit |
| Pass | no positive EV, or comparable past picks lost money | none |

Two kinds of forecast are always a pass, whatever their EV:

- Prices outside -150 to +150. The page is for near-even bets, so heavy favorites and long shots never become calls and their prices are not shown.
- Game lines where the fitted weight on the model against the market line is under 10%. The side is then the market line plus simulation noise. The NBA game model is currently at zero weight, so NBA sides and totals cannot be called.

**Projections against the line.** The page also shows which side of the posted line the model's own projection is on, before it is blended with the market (`services/projections.py`). These are graded separately from the archived picks, at near-even prices only, and are not bets: from November 26 to December 26, 2026 they won about half the time in every large group, below the break-even rate. A wider gap is not a signal on its own either: NBA totals projected 2 to 7 points from the line went 66-36 in that month but 333-354 on earlier games, using models trained only on the games before them.

**Acting on a call.** Each bet and lean carries `worst_price`, the last price at which the full tier rule still gives the same call. The page reads the current DraftKings number from ESPN's public scoreboard every minute and marks a call "Skip this one" when the price is past that limit or the line has moved against it. If the line can't be read it says so. Calls disappear at tip-off even when the site has not been rebuilt. Passes are tagged "No bet" and are never counted as bets in the results.

**Live record.** Forecasts frozen in real time before tip-off (not backtests) are kept in an append-only ledger. The tier is stamped when a forecast is frozen and never changed. The static site rebuilds its database on every run, so the Pages workflow restores the ledger from the `ledger` branch, freezes new forecasts, grades finished games and pushes the ledger back; the branch history shows when each forecast existed. The live record (by call, market and day) starts on November 26, 2026 and is shown separately from the backtest. The ledger file is also published with the site (`data/live_predictions.jsonl.gz`).

Forecasts are probabilities, not guarantees. Most markets sit close to the break-even line and small samples swing widely.

## Prediction archive and grading

- **Append-only archive.** `predictions` stores each forecast's timestamp, data timestamp, model version, market, selection, probability, line, price and sportsbook. Retraining never modifies existing rows.
- **Settlement rules.** Settlement adds a `settlements` row with the rule applied:
  - moneyline includes overtime
  - a result landing exactly on the line is a push
  - first-half markets use first-half scores
  - a player prop on a player who did not play is void
- **What gets scored.** Performance uses the latest forecast made before tip-off for each game, market and player.
- **Closing line value.** Each spread, total and moneyline forecast is compared with the consensus of each sportsbook's last pre-game snapshot.
- **Diagnostics.** Errors are aggregated (pace and total bias, margin bias, calibration by market, minutes errors on props, errors by conference) with sample sizes and two-standard-error tests. Models are never changed automatically from diagnostics.

## Data management

Uploads (CSV, XLSX or JSON) go through these steps:

1. The original file is stored with its SHA-256 checksum.
2. Columns are standardized and mapped to the canonical schema.
3. Types are coerced and timestamps converted to UTC.
4. Teams, schools and players are matched to registry IDs.
5. Rows are checked for duplicates, missing values, invalid scores, probability ranges, odds formats, late odds timestamps, outlying player statistics and player-team affiliation conflicts.
6. Unresolved rows are quarantined. Destructive corrections wait for approval, and every decision is logged.

A data quality scorecard summarizes each import. Exports are available in CSV, XLSX (formatted, with a README sheet) and JSON.

## COURTSIDE AI

The assistant runs a tool-use loop against the Anthropic Messages API (`claude-opus-5-5` by default). It has ten read-only tools covering:

- projections with SHAP drivers
- odds movement
- efficiency tables
- player trends
- performance breakdowns
- market disagreements
- diagnostics
- recent results
- semantic document search

Retrieval covers methodology documents, model cards, daily performance digests, game recaps, diagnostics and league leaders. These are rebuilt from database records after each settlement.

Every answer includes citations to the records used. The system prompt does not allow figures that no tool returned. Set `ANTHROPIC_API_KEY` to enable the assistant.

## Testing

```bash
make test                     # backend (SQLite) + frontend
make test-postgres            # backend against PostgreSQL + pgvector (TEST_DATABASE_URL)
```

The backend suite covers:

- odds math and settlement rules
- feature leakage
- training, benchmarks and simulation reproducibility
- the prediction archive and the props model
- ESPN mapping on recorded payloads (scores, box scores, closing lines, Division I filtering, injuries) and other provider syncs
- live-mode enrichment, alternate lines and version comparison
- the import pipeline, exports and dataset snapshots
- the AI tool loop (with a mocked client)
- the API

The frontend has unit tests (Vitest), browser tests against the static build at desktop, tablet and mobile sizes (Playwright), and a component workbench (Storybook):

```bash
cd frontend
npm test                   # unit tests
npm run test:e2e           # Playwright; needs a static build in frontend/out
npm run storybook          # component workbench on http://localhost:6006
```

GitHub Actions runs the backend on SQLite and PostgreSQL, the frontend type check, unit tests, production build and Storybook build, and both Docker image builds. The Pages workflow runs the Playwright suite against each build before publishing it.

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). To build the static site locally:

```bash
cd backend && python -m app.cli bootstrap && python -m app.cli export-static --out ../frontend/public/data
cd ../frontend && STATIC_EXPORT=1 NEXT_PUBLIC_STATIC=1 npm run build    # output in frontend/out
```

## Limitations

- ESPN's site API is public but unofficial: it has no published terms for this use, field names can change without notice, and closing lines are not timestamped. The sync is defensive and covered by tests on recorded payloads.
- ESPN provides DraftKings lines only. Other sportsbooks and alternate lines need The Odds API. Player prop prices are approximate because ESPN does not label the over and under (see Player props).
- College player box scores are not loaded; college props are not modeled.
- Historical injury reports are not available, so the injury features only affect upcoming games.
- Team logos and player headshots are trademarks and likenesses of their owners. They are linked from ESPN's CDN for identification and are not bundled; if an image fails to load, an original crest or illustration is shown.
- Shot charts require shot coordinates, which the integrated feeds do not provide.
- Authentication is limited to an admin token for mutating endpoints. Multi-user deployments should run behind an identity-aware proxy.
