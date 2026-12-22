# What happens when two withdrawals arrive together?

[CryptoWeb](../README.md) · [Architecture diagrams](ARCHITECTURE.md) · [Verification record](TESTS.md) · [Run locally](INSTALL.md)

In a controlled test, two separate requests each tried to withdraw 80 USDT from a simulated wallet holding 100. One succeeded. The second encountered a balance of 20 and failed. A retry of the successful request posed a different problem. The wallet had to return the recorded result without moving money again.

## Two services, one place to update balances

I built the core API and the handshake with Pranav Varaganti’s market service, Server_3. Zaid Muhammad built the React frontend. Our design lets the interface request wallet operations through the market service while the core owns authorization and accounting.

1. The [wallet client](../frontend/src/api/walletApi.js) sends a request identifier. The [Server_3 gateway](../backend/server/Server_3/services/personA.gateway.js) forwards it with the original bearer token. A separate service credential protects the internal trade executor.
2. The core checks the user’s [active login](../backend/server/src/modules/auth/loginSession.js). Logout closes that session. Replaying a rotated refresh token revokes the affected login family and leaves independent logins intact.
3. [Identity review](../backend/server/src/modules/kyc/kyc.service.js) controls wallet activation. The [document vault](../backend/server/src/modules/kyc/documentVault.js) uses AES-256-GCM envelope encryption for new uploads and authenticates a document before releasing its contents. Use synthetic records only.

## A retry and a second withdrawal need different answers

The [wallet service](../backend/server/src/modules/wallet/wallet.service.js) acquires locks within the MySQL transaction before reading the records that determine the outcome. The example below follows one possible order for the two requests.

| Event | Decision | Balance |
| --- | --- | ---: |
| Request A asks for 80 | Lock the wallet, check funds and commit the debit | 20.00 |
| Request B asks for another 80 | Read the updated balance and reject insufficient funds | 20.00 |
| The client retries A after a lost response | Return A’s original result | 20.00 |
| The client reuses A’s ID for 70 | Reject the conflicting amount | 20.00 |

[Cash posting](../backend/server/src/modules/wallet/cashPosting.js) calculates in integer cents. For the successful withdrawal, the wallet entry is −8,000 cents and the counter-entry is +8,000 cents. The two entries sum to zero. A missing entry rolls back the balance update and transaction header.

For a [trade](../backend/server/src/modules/trade/trade.service.js), the same SQL transaction records cash, accounting lines, the holding and the fill. An authorized [reversal](../backend/server/src/modules/trade/tradeReversal.service.js) adds a compensating record. The original fill remains available for review.

## What does a receipt prove?

SQL commits first. A later settlement groups records into a block. The [ledger service](../backend/server/src/modules/ledger/ledger.service.js) computes a Merkle root, links the block to its predecessor and records evidence in MongoDB. A separate chain holds security events. Controlled startup leaves automatic settlement disabled.

For a settled record, the receipt contains a path from the leaf to the block’s Merkle root. The [integrity checks](../backend/server/src/modules/ledger/integrity.js) also compare the evidence with the source records. Both chains run under the application’s control. A receipt demonstrates inclusion relative to the stored root. It cannot provide independent network consensus or guarantee that a market price was correct.

![Verified receipt for a simulated trade](screenshots/receipt.png)

## Can tomorrow change yesterday’s forecast inputs?

The original training script reused the latest correlation graph for past observations. That allowed later relationships to influence earlier features. The [dataset builder](../backend/server/ml_service/build_price_dataset.py) now rebuilds the graph at each cutoff using 242 closed candles. It propagates returns across three hops and supplies a peer feature to Ridge regression.

The [regression test](../backend/server/ml_service/test_price_temporal.py) changes future prices and volumes in a synthetic data set. Every feature at or before the cutoff must stay identical. A target can change if its prediction window reaches the altered future. Run this test from the project root after installing the Python dependencies.

```sh
(
  cd backend/server/ml_service
  .venv/bin/python -B -m unittest test_price_temporal.TestTemporalTraining.test_future_changes_never_reach_earlier_features
)
```

The study used 126,000 hourly observations across 14 trading pairs. In a later 24-hour forecast evaluation, the graph model’s mean absolute error was **3.4579 percentage points** versus **3.4577** without the graph and **3.4268** for a zero-return forecast. Lower is better. The experiment did not establish a reliable advantage from adding the graph.

[See all horizons and baselines](RESEARCH.md) · [Explore the screenshots](screenshots/README.md) · [Review limitations](RELEASE.md)

The public checkout includes the five reviewed horizon fits, the original 24-hour reference and the training code. [Try the offline demo](RESEARCH.md#try-the-five-forecasts) or supply market history separately. Earlier disposable integration runs covered the financial scenarios above. The public [test guide](TESTS.md) lists the checks you can run from a clone.

— Muhammad Ali
