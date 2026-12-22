# Architecture and trust boundaries

[Project overview](../README.md) · [Local setup](INSTALL.md) · [Walkthrough](WALKTHROUGH.md)

Each diagram follows the current source. Arrows between stores indicate application-managed references. SQL commit, trade projection and blockchain settlement are distinct operations.

## 1. System overview

```mermaid
flowchart TB
  UI[React and Vite] -->|Session and wallet reads| Core[Core Express API]
  UI -->|Markets, orders and wallet writes| G[Server_3 Express API]
  G -->|Confirm session and delegate| Core
  Core --> SQL[(MySQL crypto_platform)]
  Core --> L[(MongoDB secure_blockchain)]
  Core --> Vault[Encrypted upload files]
  Core -->|ML service key| ML[FastAPI]
  ML -->|Market service key| G
  G --> M[(MongoDB Crypto_data)]
  Core -->|Price check| P[Public market endpoints]
  G -->|Quotes and candles| P
```

The [React client](../frontend/src/api/apiClient.js) selects one of two base URLs. See [core mounts](../backend/server/src/app.js), [market mounts](../backend/server/Server_3/app.js) and the [FastAPI data client](../backend/server/ml_service/data_client.py). Only the Node services talk to the browser on the application's API paths. Public price reads can still require network access during controlled operation.

## 2. Database relationships

```mermaid
flowchart TB
  subgraph SQL[MySQL]
    U[users] --> S[auth_sessions]
    U --> R[refresh_tokens]
    S -. session prefix .-> R
    U --> K[kyc_applications]
    K --> D[kyc_documents]
    U --> W[wallets]
    U --> B[withdrawal_accounts]
    U --> T[wallet_transactions]
    T --> L[wallet_transaction_lines]
    U --> F[trade_fills]
    F -->|wallet_tx_id| T
    U --> H[portfolio_holdings]
    U --> E[security_logs]
  end
  subgraph BC[secure_blockchain]
    I[ledger_items] --> LB[ledger_blocks]
    J[audit_items] --> AB[audit_blocks]
    P[ml_predictions]
  end
  subgraph Market[Crypto_data]
    Q[orders and trades]
    C[candles and market symbols]
    A[watchlists and backtests]
  end
  T -. source ID .-> I
  F -. source ID .-> I
  E -. source ID .-> J
  F -. projection .-> Q
  U -. user ID .-> P
  U -. user ID .-> A
```

Selected relationships only. The session prefix is in the token fingerprint. Security events can lack a user, and an order may never produce a fill. See [schema evolution](../backend/server/src/db/migrations), [core collection definitions](../backend/server/src/config/mongo.js) and [trade projection](../backend/server/Server_3/services/tradeProjection.js).

## 3. Authentication and refresh

```mermaid
sequenceDiagram
  participant UI as React
  participant A as Core
  participant DB as MySQL
  UI->>A: Login
  A->>DB: Verify account and bcrypt hash
  A->>DB: Open login sid and store refresh fingerprint
  A-->>UI: Signed access and refresh with distinct IDs
  UI->>A: Protected request with access token
  A->>DB: Check active login, user and role
  UI->>A: Refresh after eligible 401
  A->>DB: Lock family and inspect stored fingerprint
  alt Valid unconsumed refresh
    A->>DB: Revoke old and store replacement in one transaction
    A-->>UI: New pair for same sid
  else Consumed refresh replay
    A->>DB: Close that login and record replay
    A-->>UI: Rejected
  end
  UI->>A: Logout with refresh
  A->>DB: Close corresponding login family
```

[Session handling](../backend/server/src/modules/auth/loginSession.js) implements `openLogin`, `issue` and `consume`. The [access middleware](../backend/server/src/middlewares/authJwt.js) verifies the signed credential and checks current session state. The [browser interceptor](../frontend/src/api/apiClient.js) coordinates refresh and guards against retry under a changed login. Server checks still decide authorization.

## 4. KYC and activation

```mermaid
flowchart TD
  R[Register] --> L[Application and locked wallet]
  L --> U[Upload fictional passport front]
  U --> F[Seal file and bind evidence to application and owner]
  F --> N[Normalize number, encrypt and check unique digest]
  N --> P[Submit for review]
  P --> D{Administrator decision}
  D -->|Reject| X[Rejected and locked]
  X -->|Resubmit| U
  D -->|Approve| V{Evidence still matches}
  V -->|Yes| A[Approved and active in SQL transaction]
  V -->|No| C[Conflict, no activation]
```

[Registration](../backend/server/src/modules/auth/auth.service.js) creates the initial rows. [KYC service](../backend/server/src/modules/kyc/kyc.service.js) binds the front document at upload, submission and approval. [Vault](../backend/server/src/modules/kyc/documentVault.js) uses a fresh 32-byte data key, separate AES-GCM wrapping and content nonces, and authenticated metadata. New uploads are encrypted. The compatibility reader does not migrate old files.

## 5. Wallet delegation

```mermaid
sequenceDiagram
  participant UI as React
  participant G as Server_3
  participant A as Core
  participant DB as MySQL
  UI->>A: Balance, transactions and KYC status
  UI->>G: Bank or cash request with access token
  G->>G: Verify signature, type and session claims
  G->>A: GET /api/auth/me with bearer token
  A->>DB: Check session and current account
  A-->>G: Identity and role
  G->>A: Forward original bearer and cash request ID
  A->>DB: Validate eligibility and apply authorized operation
  A-->>G: Result or denial
  G-->>UI: Mapped result or safe error
```

[Wallet client](../frontend/src/api/walletApi.js), [gateway middleware](../backend/server/Server_3/middleware/authJwt.js), [delegation functions](../backend/server/Server_3/services/personA.gateway.js) and [core policy](../backend/server/src/modules/wallet/wallet.routes.js) show the split. The bank request does not need the cash idempotency header. A session lookup failure stops delegation. Internal execution uses a separate key on [internal routes](../backend/server/src/modules/trade/trade.internal.routes.js) and still checks the owner.

## 6. Financial posting

```mermaid
flowchart TD
  Cash[Deposit or withdrawal] --> Lock[Begin SQL transaction and lock owner]
  Trade[User trade or authorized executor] --> Price[Check reference and obtain quote if new]
  Price --> Lock
  Lock --> Check{Eligible and new request}
  Check -->|Exact replay| Existing[Return prior result]
  Check -->|Conflict or denied| Reject[Reject without new posting]
  Check -->|New| Rules[Check cents, bank for withdrawal, position for trade]
  Rules --> Header[Update wallet and insert transaction]
  Header --> Legs[USER_WALLET delta and SYSTEM_CASH opposite]
  Legs -->|Trade| Fill[Update position and insert fill]
  Legs -->|Cash| Commit[Commit SQL]
  Fill --> Commit
  Commit --> Projection[Project delegated fill if applicable]
  Commit --> Later[Await settlement]
```

Errors inside the write transaction roll back. [Cash posting](../backend/server/src/modules/wallet/cashPosting.js) requires both legs and bounded cash. [Wallet service](../backend/server/src/modules/wallet/wallet.service.js) handles bank and request rules. [Trade execution](../backend/server/src/modules/trade/trade.service.js) repeats the reference lookup under the [owner lock](../backend/server/src/modules/trade/trade.repository.js). [Server_3](../backend/server/Server_3/controllers/trade.controller.js) can report pending projection following a committed fill. [Reversals](../backend/server/src/modules/trade/tradeReversal.service.js) use compensation.

## 7. Settlement and receipt verification

```mermaid
flowchart TD
  Admin[Explicit authorized commit] --> Lease[Administration action and settlement lease]
  Lease --> Rows[Unpointed SQL wallet transactions and trade fills]
  Rows -->|Nonempty batch| Leaves[Normalize, sort and hash payloads]
  Leaves --> Root[Merkle root and previous block hash]
  Root --> Block[Insert ledger_blocks header then ledger_items]
  Block --> SQL[Update SQL pointers then cursors]
  SQL --> Action[Finish administration action]
  Block --> Verify[Check header, leaves, links and SQL evidence]
  Verify --> Receipt[Receipt with Merkle path]
```

[Ledger service](../backend/server/src/modules/ledger/ledger.service.js) implements `commitNextBlock`, `verifyChain` and receipt construction. [Integrity checks](../backend/server/src/modules/ledger/integrity.js) compare canonical hashes and source evidence. Empty input creates no block. A partial write can leave uncertain evidence across databases. It must be inspected before recovery. The [controlled wallet handler](../backend/server/src/modules/wallet/wallet.controller.js) leaves new postings pending settlement.

## 8. Security audit chain

```mermaid
flowchart LR
  E[Login, review or security event] --> S[(SQL security_logs)]
  S -->|Unpointed rows| A[Separate audit lease and batch]
  A --> H[Payload hashes and audit Merkle root]
  H --> B[audit_blocks and audit_items]
  B --> P[SQL pointers and audit cursor]
  B --> V[Audit verification and security receipt]
  S -. source evidence .-> V
```

[Security logging](../backend/server/src/modules/security/securityLog.service.js) feeds `commitNextAuditBlock` in the [ledger service](../backend/server/src/modules/ledger/ledger.service.js). `verifyAuditChain` selects distinct collections. Financial and audit administration share [guarded action completion](../backend/server/src/modules/ledger/adminAction.js). A recorded operation and a sealed block are different kinds of evidence.

## 9. Training and inference

```mermaid
flowchart TB
  Raw[Offline time-stamped hourly panel] --> Past[480 closed bars per asset]
  Past --> G[Rolling Pearson graph and six features]
  G --> Fit[Time splits with label gaps and Ridge selection]
  Future[Future close used only as label] --> Fit
  Fit --> Review[Evaluate and review releases offline]
  UI[Insights] --> Core[Core price prediction]
  Core --> ML[FastAPI predict]
  ML -->|One closed-bar cutoff| Gateway[Server_3 latest features and influence graph]
  Gateway --> Candles[(Archived candles)]
  Gateway -->|Aligned snapshots| X[Adapt inputs and diffuse three hops]
  X --> Score[Selected coefficients and contributions]
  Review -. separately approved release .-> Score
  Score --> Valid[Core response validation]
  Valid --> History[(Best-effort prediction and signal storage)]
  Valid --> UI
```

The [dataset builder](../backend/server/ml_service/build_price_dataset.py) and [horizon trainer](../backend/server/ml_service/train_horizons.py) run offline. At inference [FastAPI](../backend/server/ml_service/main.py) calls [market data](../backend/server/Server_3/controllers/mlData.controller.js) and [influence calculations](../backend/server/Server_3/services/mlInfluenceGraph.service.js) with a shared cutoff. [Propagation](../backend/server/ml_service/propagation.py) is optional. [Core validation](../backend/server/src/modules/ml/ml.service.js) precedes persistence. A successful response alone does not prove a history insert.

## 10. Horizon selection and visualization

```mermaid
flowchart TD
  UI[Read forecast models] --> R{Registry pointer}
  R -->|Absent| Legacy[Original hourly model, 24 steps]
  R -->|Present| Check[Digest, schema, version and supported hours]
  Check -->|Invalid| Stop[Reject request]
  Check -->|Valid| Pair[Graph or plain fit for each released horizon]
  Pair --> X[Same aligned feature snapshot]
  X --> Selected[Selected return, score and drivers]
  X --> Points[Independent endpoint estimates at close plus h hours]
  Points --> Chart[Forecast chart with observed reference]
  Legacy --> History[Saved results]
  Selected --> History
  History --> Runs[Run History by execution time]
  History --> Market[Market History by comparable candle time]
```

[Registry](../backend/server/ml_service/forecast_registry.py) selects separate coefficients and computes future prices. [Insights](../frontend/src/pages/Insights.jsx) keeps the [forecast points](../frontend/src/pages/ForecastChart.jsx), [history grouping](../frontend/src/pages/predictionHistory.js), [timeline](../frontend/src/pages/AdvancedLineChart.jsx) and network views distinct. The graph of asset relationships describes propagation. Contribution bars explain model terms. Neither plot is a price forecast.

## 11. Service credentials and the prediction request

```mermaid
sequenceDiagram
  participant UI as React
  participant A as Core
  participant ML as FastAPI
  participant G as Server_3
  participant M as MongoDB
  UI->>A: Authenticated prediction and reference time
  A->>A: Validate user session and request
  A->>ML: ML service credential
  ML->>G: Market credential and historical cutoff
  G->>M: Read eligible market observations
  M-->>G: Candle windows
  G-->>ML: Features and influence inputs
  ML-->>A: Model estimates and attribution
  A->>A: Validate response
  A->>M: Attempt to save prediction history
  A-->>UI: Prediction response
```

The two MongoDB roles above use different databases. Server_3 queries Crypto_data and the core owns prediction records in secure_blockchain. The [internal executor](../backend/server/Server_3/services/personA.gateway.js) uses a separate key for scheduled trade execution. It does not authenticate market queries or forecasts. See the [service configuration map](INSTALL.md).
