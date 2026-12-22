# A guided inspection

[Overview](../README.md) · [Installation](INSTALL.md) · [System diagrams](ARCHITECTURE.md)

There are two ways to inspect the project. A fresh copy starts empty and exercises setup, registration, login and access controls. The owner's separate **prepared demonstration** includes synthetic identities, accounts, simulated posts, sealed examples and historical candles. Use only a disposable environment for new submissions, transactions and administrative actions. Never use personal information. Login, review and prediction requests can write records even in controlled mode.

## First pass · inspect the prepared replay

1. **Login** (`/login`). Use the privately supplied approved trader. The home page (`/`) and dashboard (`/dashboard`) show general market information. Quotes from a reachable public provider may be current. They can also be unavailable. The historical archive covers **21 November 2025 through 30 November 2026 UTC**.
2. **Market** (`/market`). Select a covered USDT pair. Choose a one-hour or daily chart and inspect the bar timestamp, open, high, low, close and volume. Try a horizontal drawing. The archive has 9,000 hourly and 375 derived daily candles per asset. Other intervals can depend on external providers. Do not equate the last archived close with today's quote.
3. **Watchlist and news** (`/watchlist`, `/news`). Look for a saved symbol. Adding and removing entries changes the sandbox. An empty news feed is expected when ingestion is disabled.
4. **Wallet** (`/wallet`). Compare the active status with the approved identity status under `/kyc`. Inspect the fictional bank link, deposit, withdrawal and cash history. Look for each transaction's sign and resulting balance.
5. **Trades** (`/trades`). Compare simulated buys and sells in Trade History. Choose **View Receipt** on an older sealed fill. Inspect the source reference, height and proof. A successful new fill may still await settlement. Open Orders shows pending intent separately. The executor stays off.
6. **Portfolio** (`/portfolio`). Inspect holdings, quantity and average cost. Market value and unrealized gains depend on available marks. Use the portfolio Risk tab to explore concentration, volatility and scenario effects. The separate `/risk` page addresses session security. Scoring a new session writes to the sandbox. The serialized anomaly detector is disabled.
7. **Strategies** (`/strategies`). Open a saved crossover test or, only on the disposable demo, try BTCUSDT, 1 January to 29 November 2026, daily bars, windows 50 and 200 and 10,000 fictional starting units. Check the history range before interpreting results. A simulated strategy does not change wallet cash.

## ML Insights · three different questions

Open `/insights`. Use **View** on a saved run if one exists. Select BTC, then ETH. Check the model version, actual input time and run time. All five models ship with the checkout. For a fresh install, [load the optional preview](RESEARCH.md#replay-in-ml-insights) before running a historical prediction.

- **Where are the forecast endpoints?** For a new replay in the demo, select an hourly interval and the last archived close, 30 November 2026 at 23:59:59.999 UTC, or use the prepared cutoff. Select 24 hours, enable graph propagation and run. Inspect the reference close and hover over or tab to the 1, 6, 12, 24 and 48-hour estimates. Each displayed endpoint uses a separate fit. Only the reference price was observed at that cutoff. There are no intermediate predictions or confidence bounds. Change the selected horizon and run again to change the headline model.
- **Which assets are related?** Inspect the influence network. Select a node and compare direct signed edges with indirect paths. Disable propagation and rerun for the plain model. Co-movement can arise from common market conditions. It does not establish causality.
- **What entered the estimate?** Open the model features. Inspect each signed coefficient × feature value and the intercept. Path contributions explain propagation and should not be added again to the model output. The directional score is uncalibrated.

Compare **Run History** with **Market History**. The first uses execution times. The second keeps the latest comparable result per candle using matching model, interval, horizon, propagation setting and symbol set. To see multiple market points, hold those settings fixed and repeat with earlier closed hourly cutoffs in the archive. Load older pages if needed. Repeating one cutoff creates additional runs without adding independent observations. A historical replay can predate the model's training end and cannot establish predictive performance.

## Review and restrictions

Sign out and use the rejected synthetic account. Inspect the locked wallet and KYC status. Do not alter the prepared evidence. Then use the synthetic reviewer on `/admin`.

| Section | Safe inspection |
|---|---|
| Identity / KYC | Compare approved and rejected filters. Review only the supplied fictional evidence. |
| Wallet Ops | Compare transaction and wallet states. Avoid adjustments and reversals. |
| System & Markets | Inspect connectivity and enabled symbols. Do not activate symbols or workers. |
| Security Monitor | Check login and risk information, keeping all identities private. |
| Alerts Center | Inspect status and signal sources. Avoid acknowledging alerts during read-only inspection. |
| Ledger | Inspect the sealed financial block and its items. Use verification, switch to Audit and verify the separate security chain. Avoid commit, unlock, repair and finalize controls. |

## Optional second pass · disposable writes only

- Use `/register` for a new fictional user, a unique invented phone and a private random password. Log out and back in. Expect a locked wallet.
- Submit fictional KYC details, a unique fictional document number and a clearly marked synthetic passport-front test image. In a separate browser profile use the reviewer to approve the pending application. Return to the user and refresh status. To explore rejection, use a different fictional application and check that bank access stays restricted.
- Link a synthetic bank, add a small simulated amount and withdraw a smaller amount. Confirm each entry once. Only try a simulated market buy and partial sale when an acceptable quote exists. If stale or unavailable, inspect the saved fills instead. Never defeat price checks.
- Inspect an unfilled limit order or create one only where execution is disabled. Compare holdings with trades. Do not turn on the scheduler or seal a new block for this walkthrough. Finish by signing out in both profiles.
