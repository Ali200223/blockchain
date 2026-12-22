# Verification record

[Setup](INSTALL.md) · [Architecture](ARCHITECTURE.md) · [Release decisions](RELEASE.md)

## Bundled forecast release

Run `backend/server/ml_service/.venv/bin/python -B tools/test_forecast_demo.py` from the repository root. These offline checks cover the release digest, an invalid registry, preview acquisition with simulated provider responses, rejected inputs and database targets, and FastAPI with a simulated market service. The test compares prices, returns and timestamps for 14 assets × 5 horizons × 2 graph settings. It uses a mock candle collection. Live provider availability and the macOS database import require separate verification.

## Fresh macOS copy · earlier packaging pass

The clean installation used four separate lockfiles and a fresh Python virtual environment. All four `npm ls --all` checks and `pip check` passed. The application was started with a clean process environment and isolated localhost ports. The isolated profile used a generated private configuration, a first boot and a database restart. Access to the working tree, prior publication and recovery directories was denied by a macOS sandbox. Database counts were checked with the newly scoped accounts.

| Check | Observed |
|---|---|
| MySQL | 16 migration records, 17 base tables and four views |
| MongoDB | 14 collections with 55 indexes in secure_blockchain, eight with 33 in Crypto_data, counting default indexes |
| Startup | Six isolated listeners, health responses from all four HTTP processes, both core database checks healthy |
| Integration | Synthetic reviewer and standard-user login, standard registration, session profile, authenticated watchlist, model metadata, logout and gateway rejection after logout |
| Frontend | Vite production build passed with a main bundle warning above 500 kB. ESLint passed with zero warnings and errors. Six prediction history checks passed. |
| Source checks | Three scheduler tests, three offline candle checks and 11 Python temporal tests |
| Prior verification only | 80 controlled startup and shutdown assertions, 51 model API checks, document response guards and slot cleanup passed |
| Documentation | Eleven architecture diagrams and the README overview in Mermaid diagrams rendered successfully in offline Chrome |

## Earlier disposable regression results

| Suite | Passing assertions | Scope |
|---|---:|---|
| Wallet | 355 | Sessions, KYC, authorization, bank links, cash posting, request conflicts and concurrency |
| Trading | 294 | Execution, pending orders, positions, retries and compensation |
| Chains | 301 | Settlement, audit, receipts, partial failures and integrity checks |
| Market analytics | 227 | Market input validation, chart data, backtests, risk and influence inputs |
| ML integration | 76 | Service contracts, cutoffs, model validation and history |
| Smoke safeguards | 17 | Scoped disposable targets and blocked unsafe configuration |
| Total | **1,270** | Assertions overlap across suites |

These integration runs used a private verification harness, real disposable MySQL and MongoDB stores, synthetic users and controlled external responses. The harness and private evidence remain outside this source package. The clean application does not import them. These results are not a claim that the source alone includes a turnkey copy of the full private suite.

## Repeatable checks included here

After the [local installation](INSTALL.md), run from the project root.

```zsh
(cd backend/server/ml_service && .venv/bin/python -B -m unittest test_price_temporal)
backend/server/ml_service/.venv/bin/python -B tools/test_history.py
backend/server/ml_service/.venv/bin/python -B tools/test_forecast_demo.py
(cd backend/server/ml_service && .venv/bin/python -m pip check)
(cd backend/server && node --test test/serialIntervals.node.cjs)
(cd frontend && node --test test/history.test.mjs)
(cd frontend && npm run lint -- --max-warnings 0)
(cd frontend && npm run build)
for d in backend backend/server backend/server/Server_3 frontend
do
  (cd "$d" && npm ls --all >/dev/null && npm audit --omit=dev)
done
```

With a fresh isolated profile running and BOX and PROFILE exported in the setup terminal, run `backend/server/ml_service/.venv/bin/python tools/check-local.py` from the root. This registers a new synthetic user, signs in both roles, checks both watchlists and the five bundled forecast horizons, then tests session revocation. Use only a trusted isolated installation. This writes login and registration records. It expects the checked-in model pointer and empty watchlists.

Run `npm audit` separately in each directory to include development packages. Nonzero exit codes are expected for open findings. Builds write local generated files. Use a private test copy.

The [smoke suite](../backend/server/test/smoke.test.js) needs its own [verified disposable socket and credentials](../backend/server/test/disposableDatabase.js). It requires NODE_ENV=test, SMOKE_DISPOSABLE=yes, SMOKE_SOCKET, SMOKE_DATABASE, SMOKE_USER, SMOKE_PASSWORD and SMOKE_SERVER_UUID with no ordinary MySQL settings. The interactive setup is deliberately ineligible. Never point smoke tests at the working database or prepared demo. The [offline research script](../backend/server/ml_service/train_horizons.py) also needs separately approved artifacts, including the original panel and pair plan, a prior comparison candidate, the original weights, a later hourly panel and a new output directory. Neither training nor a data import is part of startup.

## Limits

The clean application started empty. The private historical demo was verified separately. Full browser journeys were exercised in earlier phases. This preparation pass checked HTTP startup, API behavior, test fixtures and diagram rendering. It did not repeat every page interaction, assess real-money behavior, migrate legacy documents or run automatic jobs. Dependency results cover installed application packages and the Python environment, excluding a comprehensive OS, browser or infrastructure audit.
