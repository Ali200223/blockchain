![CryptoWeb project banner](docs/architecture/banner.svg)

# CryptoWeb

**Trading simulation, blockchain receipts and graph-based forecasting**

What happens when two withdrawals of 80 USDT arrive at the same time and the wallet holds 100? In our concurrency test, one succeeded and the balance ended at **20 USDT**. Follow a withdrawal through two Node.js services to its MySQL accounting entries, then see how a later settlement produces a verifiable receipt.

[Engineering walkthrough](docs/ENGINEERING.md) · [Run locally](docs/INSTALL.md) · [Architecture](docs/ARCHITECTURE.md) · [Gallery](docs/screenshots/README.md) · [ML research](docs/RESEARCH.md) · [Tests](docs/TESTS.md)

| Simulated portfolio | Graph-based forecast |
| --- | --- |
| ![Portfolio holdings in the synthetic demo](docs/screenshots/portfolio.png) | ![Forecast points from five bundled research models](docs/screenshots/forecast.png) |

University research project with fictional balances and identities. The screenshots use a populated demo. The five forecast models are included. A fresh database starts empty. Use fictional accounts and identity documents only. See [release scope and security limitations](docs/RELEASE.md) before running the project.

**Built by Muhammad Ali, Pranav Varaganti and Zaid Muhammad.** [My role and team credits](#original-student-team) · [Application walkthrough](docs/WALKTHROUGH.md)

## Try five forecasts without a database

From the repository root with Python 3.11, run the following commands. The example uses the same Ridge coefficients as ML Insights. It generates **fictional prices** locally and needs no credentials, exchange connection or running services after installation.

```sh
python3.11 -m venv backend/server/ml_service/.venv
source backend/server/ml_service/.venv/bin/activate
python -m pip install -r backend/server/ml_service/requirements.txt
python -B tools/forecast_demo.py --symbol BTCUSDT
```

Compare the estimated returns with and without graph propagation at **1, 6, 12, 24 and 48 hours**. Each row also shows a target time and the graph model’s price estimate. To try market observations or view the interactive chart, follow the [historical replay guide](docs/RESEARCH.md#try-the-five-forecasts).

## First run after cloning

This is the full CryptoWeb project in the original `Ali200223/blockchain` repository. If you have an older checkout with a top-level `server/` folder, read the [upgrade note](docs/INSTALL.md#1-get-the-code-and-prerequisites) before connecting your databases.

Start with the [macOS installation guide](docs/INSTALL.md). Install the dependencies, then choose **one** setup path in section 3.

- **New local databases** — follow section 3A. The setup script generates four private `.env` files from the examples below and creates matching keys. Leave the files uncreated until you run the script.
- **Existing CryptoWeb databases** — follow section 3B. Copy the templates beside the originals and fill in your existing credentials and encryption keys. Skip database initialization and seeding.

| Template | What it configures |
| --- | --- |
| [Core API](backend/server/.env.example) | MySQL, ledger MongoDB, login sessions, KYC keys and service credentials |
| [Server_3](backend/server/Server_3/.env.example) | Market MongoDB, core URL and wallet delegation |
| [FastAPI](backend/server/ml_service/.env.example) | Forecast defaults, service keys and market API |
| [React](frontend/.env.example) | Public API addresses and optional historical cutoff |
| [One-time inputs](backend/server/one-time.inputs.example) | Optional manual migration and administrator setup only |

From the repository root, run `node tools/check-env.cjs` with Node 24 after configuration. It checks the four base files without printing secrets or contacting a database. Then follow the startup commands in section 4 of the guide. Keep all filled copies private.

## My contribution · Muhammad Ali

I designed and built the core backend, authentication, KYC workflow, wallet accounting and the two blockchain ledgers. I built the handshake that lets Server_3 request wallet operations while the core API checks authorization and updates balances.

- **Financial consistency.** The [wallet service](backend/server/src/modules/wallet/wallet.service.js) locks records and checks request references so retries can return an existing result. The [trade service](backend/server/src/modules/trade/trade.service.js) updates cash, holdings and fills together.
- **Security and audit.** I connected [session validation](backend/server/src/modules/auth/loginSession.js) to protected APIs and used separate hash chains for financial settlement and security events.
- **Applied machine learning.** I integrated a signed correlation graph, three propagation steps and Ridge regression with a Python inference API. I used AI tools to help debug the project.

### Original student team

| Contributor | Responsibility |
| --- | --- |
| **Muhammad Ali** | Core API, security, identity, wallet accounting, blockchain, ML and integration |
| **Pranav Varaganti** | Server_3, market ingestion, analytics, portfolio risk, backtesting, news, trading services and the initial wallet interface |
| **Zaid Muhammad** | React frontend, dashboards, wallet, portfolio, administrator interface, risk views and interactive ML charts |

The [team proposal](backend/test_scripts/%E2%80%9CSecure%20Blockchain%20proposal.txt) records the original scope. Later work on the restored application covered session revocation, document encryption, accounting consistency, historical prediction cutoffs, multi-horizon models and regression testing.

## System architecture

```mermaid
flowchart LR
  UI[React] -->|Identity and balances| A[Core API]
  UI -->|Markets and orders| C[Server_3]
  C -->|Forward JWT or internal executor| A
  A --> SQL[(MySQL)]
  A --> Ledger[(MongoDB · evidence)]
  C --> Market[(MongoDB · market)]
  A --> ML[FastAPI]
  ML -->|Features at cutoff| C
```

[Trace the trust boundaries and lifecycle diagrams](docs/ARCHITECTURE.md).

## Follow one transaction

1. **Identity.** The core creates a user, an application and a locked wallet. It verifies signed tokens against an active login session. Each refresh consumes one stored digest. Reuse closes that login family. Other devices have distinct sessions.
2. **Review.** Passport numbers have two representations, reversible AES-GCM encryption for authorized review and a salted digest of the normalized number for uniqueness. New document contents use a separate encrypted file envelope. Approval requires bound evidence and activates the wallet. Rejection locks it.
3. **Money.** React reads balances and history from the core. Bank linking, deposits and withdrawals go through Server_3, which confirms the login and forwards the bearer token. The core checks eligibility again. A cash posting of +100.00 credits USER_WALLET and debits SYSTEM_CASH by 100.00. The SQL transaction must save both legs and the header together.
4. **Trading.** A simulated fill changes the position and the cash balance in the same SQL transaction. Repeating a matching reference returns the existing result. A conflicting reuse is rejected. Server_3 stores a projection for analysis. Pending orders are separate from fills. Controlled startup leaves automatic execution off.
5. **Evidence.** A later settlement can group wallet transactions and fills under a Merkle root and link the block to its predecessor. A second chain covers security events. Receipts tie individual source rows to blocks. These are application-managed hash chains in a central deployment. There is no distributed consensus or public network.

## Where the code runs

| Component | Responsibility and entry point |
|---|---|
| React + Vite | [Routes](frontend/src/App.jsx), [shared API client](frontend/src/api/apiClient.js), portfolio, admin and interactive ML charts |
| Express core | [Startup](backend/server/src/server.js), [HTTP routes](backend/server/src/app.js), session and role checks, SQL transactions, evidence and ML requests |
| Express Server_3 | [Startup](backend/server/Server_3/server.js), [gateway](backend/server/Server_3/services/personA.gateway.js), public quotes, candles, watchlists, orders and portfolio projections |
| FastAPI | [Inference](backend/server/ml_service/main.py), signed graph propagation, linear explanations and optional anomaly scoring |
| MySQL | [16 migrations](backend/server/src/db/migrations) for identity, sessions, cash ledger, holdings, fills and security events |
| MongoDB | [Core indexes](backend/server/src/config/mongo.js) for two chains, alerts, signals and prediction history. [Market models](backend/server/Server_3/models) for candles, symbols, simulations and projections |

The [risk service](backend/server/Server_3/services/portfolioRisk.service.js) combines return volatility, concentration and scenario information. The [backtest simulator](backend/server/Server_3/utils/backtestSimulator.js) evaluates a moving-average crossover on historical bars without posting wallet entries. The separate security risk page concerns login activity. Its optional Isolation Forest artifact is excluded and remains disabled.

## What the ML experiment measured

For each hourly close the training code forms a graph from 241 aligned return observations. It uses signed Pearson correlations at lags zero and one, filters by magnitude, retains up to eight incoming edges per destination and normalizes by their absolute sum. For the vector of current returns `r` and adjacency matrix `A`, the neighbor feature is

```text
neighbor = (A + 0.6 A² + 0.36 A³) r
target(t,h) = close(t+h) / close(t) − 1
return_hat = intercept + sum(feature_i × coefficient_i)
price_hat(t+h) = close(t) × (1 + return_hat)
```

The other inputs are the asset's own return, momentum, moving-average trend, volatility and relative volume. [Ridge regression](backend/server/ml_service/train_horizons.py) fits a separate coefficient vector per horizon, penalizing squared coefficients. This is a linear model with a graph-derived feature. No neural graph layers are trained. The score `sigmoid(35 × return_hat)` is uncalibrated. A score of 0.6 does not imply a measured 60% success rate.

The private study used 126,000 closed hourly candles across 14 USDT pairs. Splits were chronological with a horizon-sized gap at each boundary. Model selection used validation data. The earlier test period had previously been examined. A later comparison used 456 additional hours per asset from 1–19 December 2026 UTC. This period has now also been examined.

**24-hour comparison on the later period** · 6,048 aligned asset-hours · return errors in percentage points

| Model | MAE | RMSE | Direction |
|---|---:|---:|---:|
| Original saved coefficients | 3.4414 | 4.9072 | 54.00% |
| Rolling graph Ridge | 3.4579 | 5.0146 | 53.87% |
| Ridge without graph | 3.4577 | 5.0143 | 53.85% |
| Zero return | 3.4268 | 4.9884 | 53.75% |
| Training mean | 3.4188 | 4.9680 | 53.75% |

Direction compares positive against nonpositive, so zero always predicts the nonpositive class. Overlapping targets and correlated assets reduce the effective sample size. Original training overlap is uncertain. **No incremental predictive benefit from the graph has been established.** None of the five demo horizons beat zero on later-period MAE. The 72- and 168-hour candidates missed validation criteria. Daily history was too short for the 480-bar input.

The [forecast registry](backend/server/ml_service/forecast_registry.py) loads five pairs of graph and plain coefficients from a verified JSON file. The original 24-hour model remains available for legacy requests. The 72-hour and 168-hour candidates missed the validation criteria. The checkout excludes raw market history, trained security objects, user records and credentials. See the [walkthrough](docs/WALKTHROUGH.md) for the application views.

## Run from VS Code

Begin with [installation, credential generation and database setup](docs/INSTALL.md). Use MySQL on 3306 and MongoDB on 27017. Open a separate terminal at the project root for each application process in order.

| Process | Directory | Command |
|---|---|---|
| FastAPI · 8000 | `backend/server/ml_service` | `source .venv/bin/activate` then `SECURITY_MODEL_PATH='' ALLOW_DEBUG_INJECTION=false python -B -m uvicorn main:app --host 127.0.0.1 --port 8000 --no-access-log` |
| Core · 5001 | `backend/server` | `npm run dev` |
| Server_3 · 4000 | `backend/server/Server_3` | `npm run dev` |
| React · 5173 | `frontend` | `npm run dev` |

Use [the login page](http://127.0.0.1:5173/login). The default mode disables scheduled work. Explicit registration, review and trading actions still write. Review the [full simulation precautions](docs/INSTALL.md) before opting into background jobs.

## Explore the application

| Influence graph | Trade receipt |
| --- | --- |
| ![Direct influences](docs/screenshots/influence.png) | ![Verified trade receipt](docs/screenshots/receipt.png) |

[Browse all 12 screenshots](docs/screenshots/README.md) · [Follow the demo walkthrough](docs/WALKTHROUGH.md)

## Verification and next steps

The clean controlled install checked authentication, session revocation through Server_3, schema creation and model availability. The included suites cover time alignment, scheduler serialization and prediction history. Earlier private tests also covered competing withdrawals, duplicate references, rollback, KYC protection and chain verification. [Test scope and commands](docs/TESTS.md) · [Per-horizon comparisons and reproduction](docs/RESEARCH.md).

Further work includes validating forecasts on new market periods, testing recovery after sleep during database writes, isolating browser tokens from scripts and rehearsing key recovery for legacy uploads. See [the security checklist](docs/RELEASE.md) before considering any wider deployment.
