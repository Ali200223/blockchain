# Run CryptoWeb locally

[Overview](../README.md) · [Verification](TESTS.md) · [Market history and models](RESEARCH.md)

These instructions target macOS with zsh. Open the **project root** in VS Code. No recovery directories, external launchers, Docker or exchange account are required. Use only synthetic identities and funds. Even a login writes to the database.

## 1. Get the code and prerequisites

Run these commands from a directory that does not already contain a `blockchain` folder. For a fork, replace `Ali200223` with your GitHub username.

```zsh
git clone https://github.com/Ali200223/blockchain.git
cd blockchain
code .
```

**Upgrading from the earlier backend-only version?** Keep the old checkout and its private files until you have verified the new installation. The former `server/` directory is now [backend/server](../backend/server), with the React client in [frontend](../frontend). Start in a fresh directory to avoid mixing old dependencies and secrets with the restored services. Use section 3A with fresh data for a first run. For existing data, back up your databases and keys first and follow section 3B. Some SQL files were renumbered. The [migration name map](../backend/server/src/db/migration-names.json) records the previous names. Never rerun initialization or seeding against an existing database.

Use installed tools where possible. One Homebrew route for missing tools is below. Use VS Code's Open Folder if its shell command is absent. Install these formulae only when needed. Do not initialize a second database on occupied ports.

```zsh
brew install node@24 python@3.11 mysql@8.4
brew tap mongodb/brew
brew install mongodb/brew/mongodb-community@8.0
export MYSQL_BASE="$(brew --prefix mysql@8.4)"
export PATH="$(brew --prefix node@24)/bin:$(brew --prefix python@3.11)/bin:$MYSQL_BASE/bin:$(brew --prefix mongodb-community@8.0)/bin:$PATH"
node -v
npm -v
python3.11 -V
mysqld --version
mongod --version
```

Make these tools visible to every terminal and VS Code task. The verification used Node 24, npm 11 and Python 3.11 on Apple silicon. Use a short path without spaces for private database storage. All shell examples start at the repository root unless a directory change is shown.

## 2. Install the four lockfiles and Python packages

For a forecast without installing the full application, follow the [standalone Python demo](../README.md#try-five-forecasts-without-a-database). For the optional historical chart, choose `PROFILE=isolated` before generating the configuration in step 3A.

```zsh
for d in backend backend/server backend/server/Server_3 frontend
do
  (cd "$d" && npm ci --ignore-scripts --no-fund --no-audit && npm ls --all >/dev/null) || break
done
(
  cd backend/server/ml_service &&
  python3.11 -m venv .venv &&
  source .venv/bin/activate &&
  python -m pip install --only-binary=:all: -r requirements.txt -c constraints-macos-py311.txt &&
  python -m pip check
)
```

Stop on errors. Select `backend/server/ml_service/.venv/bin/python` in VS Code. Package registries or complete caches are required. Do not copy installed dependencies between operating systems.

## 3. Choose exactly one database path

| Service | Standard | Isolated verification |
|---|---:|---:|
| MySQL · crypto_platform | 3306 | 13306 |
| MongoDB · secure_blockchain and Crypto_data | 27017 | 37017 |
| FastAPI | 8000 | 18000 |
| Core | 5001 | 15001 |
| Server_3 | 4000 | 14000 |
| Vite | 5173 | 15173 |

### A. New installation with persistent local stores

Use a fresh clone. This route uses the installed database binaries with new private data directories. Use `standard` only with six free ports. Set `PROFILE=isolated` instead for a separate test. The Python helper copies the four committed templates, fills secrets independently and refuses existing overrides. Never set `BOX` to an existing MySQL or MongoDB directory.

**Database terminal** — keep this folder for later starts and securely back it up with the local configuration. Save its printed path privately. Do not publish the storage folder, which contains database files, bootstrap SQL, keys, logs and passwords.

```zsh
umask 077
export BOX="$(mktemp -d "$HOME/.cw.XXXXXXXX")"
export PROFILE=standard
export MYSQL_BASE="$(brew --prefix mysql@8.4)"
printf '%s\n' "$BOX"
backend/server/ml_service/.venv/bin/python tools/configure.py &&
  node tools/check-env.cjs &&
  zsh tools/local-db.zsh init
```

Wait for the listening ports. In another **setup terminal**, set BOX to the same absolute directory. Use normal Python without optimization. Do not export database connection, seed or dotenv overrides. Provision once, directly after initialization, in a trusted local environment. The first MongoDB user is created through its localhost bootstrap mechanism.

```zsh
export BOX='/absolute/path/printed/above'
export PROFILE="$(cat "$BOX/profile")"
backend/server/ml_service/.venv/bin/python tools/provision.py
node tools/check-databases.cjs
```

The local wrapper starts MySQL and MongoDB bound to 127.0.0.1. MySQL's bootstrap SQL only applies to the newly initialized directory. It creates a DML-only runtime login and a separate schema migration login. Provisioning verifies both listeners and their open data files, creates two scoped MongoDB logins, runs [the migration runner](../backend/server/src/db/runMigrations.js) with separate one-time inputs, then initializes core and market indexes. Expect 16 migrations under [src/db/migrations](../backend/server/src/db/migrations), 17 tables, four views and 14 plus eight collections. The synthetic reviewer login is `reviewer@example.invalid`. Retrieve the `reviewer` entry in `$BOX/private.json` privately. Register a separate fictional standard user through the UI.

**Optional historical forecast chart.** After provisioning a new isolated profile and before starting application servers, follow the [preview and import steps](RESEARCH.md#optional-historical-sample). Standard profiles are excluded from this import. The models load from the checkout without retraining.

**Later starts** use the saved BOX and the same binaries. Start only these stores with the following command and proceed to step 4. Never repeat init or provisioning. A failed initialization may have committed partial DDL. Keep the failed directory private, inspect the failing step and use a separate empty directory and fresh clone for a clean retry.

```zsh
export BOX='/absolute/path/printed/above'
export MYSQL_BASE="$(brew --prefix mysql@8.4)"
zsh tools/local-db.zsh start
```

### B. Already initialized databases

Use this route for an existing installation. Never run the fresh-store tools on existing databases. Start the existing instances as usual, for example with `brew services start mysql@8.4` then `brew services start mongodb-community@8.0` **only** if those are their installed service names and they are stopped. Check `brew services list` and the ports. For a new source copy without local files, create private configuration copies once.

```zsh
umask 077
for d in backend/server backend/server/Server_3 backend/server/ml_service frontend
do
  cp -n "$d/.env.example" "$d/.env"
done
```

Fill the blanks privately. Existing installations must keep their actual database accounts, key material, salts, document storage and matching service settings. Do not re-seed an existing administrator. Keep [one-time inputs](../backend/server/one-time.inputs.example) outside normal runtime. Prefer a new isolated setup if keys or permissions are unavailable. Core loads process variables before local overrides and base configuration. Use the four base files alone for a clean install. Recheck shell exports and local overrides when values disagree.

### Credential map

The [generator](../tools/configure.py) uses a separate `secrets.token_hex(24)` call for each signing secret, service credential, password and uniqueness salt. It generates an independent base64-encoded random 32-byte passport key and a different raw 32-byte file wrapping key in a private directory with owner-only access. Reproduce this locally for a new installation using Python's secrets module. Write directly to private files with umask 077. Keep separate recovery copies. Losing or regenerating encryption material can make existing data unreadable.

| Configuration | Ownership |
|---|---|
| [Core](../backend/server/.env.example) | MySQL app account, secure_blockchain URI, refresh signing secret, KYC_DOC_NUMBER_SALT, KYC_DOC_ENC_KEY_BASE64, KYC_FILE_KEY_DIR containing v1.key |
| [Server_3](../backend/server/Server_3/.env.example) | Crypto_data URI including authSource. Match JWT_ACCESS_SECRET and INTERNAL_EXECUTOR_KEY with core. The two values must differ. |
| [FastAPI](../backend/server/ml_service/.env.example) | ML_SERVICE_API_KEY matches core. MARKET_DATA_SERVICE_API_KEY matches Server_3 and core. Use separate values and matching header names. Leave SECURITY_MODEL_PATH empty. |
| [React](../frontend/.env.example) | Public API origins only. VITE_ settings are exposed to browsers. Match both APIs' CORS_ORIGINS. |

### Check your configuration

From the repository root run `node tools/check-env.cjs`. Node 24 can run this check without any npm packages. It reads the four base files, checks required settings and compares shared values. It never writes configuration, connects to a service or prints credential values. Check shell variables and local overrides separately.

- **Missing file** — for a new installation use the generator in 3A. For an existing installation use the copy step in 3B.
- **Key mismatch** — match the named setting across the services in the table. Give each service role its own key.
- **Missing wrapping key** — verify the directory, version and backup. Existing documents require their original key.
- **Empty market page** — the initial database contains no candles. See [market data and models](RESEARCH.md) for the next steps.

## 4. Manual VS Code startup

Start MySQL then MongoDB as above. Check both listeners. Use separate VS Code terminals for each remaining command block. Leave each running. For the isolated profile substitute port 18000 for FastAPI and use `npm run dev -- --port 15173` for Vite. The two Node processes read their generated ports automatically.

```zsh
lsof -nP -iTCP:3306 -sTCP:LISTEN
lsof -nP -iTCP:27017 -sTCP:LISTEN
```

**FastAPI**

```zsh
cd backend/server/ml_service
source .venv/bin/activate
SECURITY_MODEL_PATH='' ALLOW_DEBUG_INJECTION=false python -B -m uvicorn main:app --host 127.0.0.1 --port 8000 --no-access-log
```

**Core**

```zsh
cd backend/server
npm run dev
```

**Market and trade gateway**

```zsh
cd backend/server/Server_3
npm run dev
```

**React**

```zsh
cd frontend
npm run dev
```

Open [the login screen](http://127.0.0.1:5173/login) or use port 15173 for the isolated profile. On standard ports, VS Code's Run Task menu provides individual [startup tasks](../.vscode/tasks.json). Start only one instance of each service.

**Controlled mode** — both Node dev scripts force scheduled jobs off. Explicit UI operations still write. The system uses simulated funds in every mode.

**Full simulation** — only on an approved local instance with backups. Stop both Node dev terminals first. Run `npm run full` instead of `npm run dev` in **each** Node directory. Keep FastAPI and Vite as above. This opts into public data requests, retention deletes, pending-order execution, synchronization, reconciliation, both chain commits and scheduled training. Hourly retention is 60 days in full mode. Preserve research history elsewhere. Set ML_PYTHON_PATH to the absolute venv interpreter for the training worker. Training needs sufficient aligned data and eligible security events. The bundled forecast registry works in controlled mode independently of the training worker. Full mode is outside the installation test.

## 5. Verify, troubleshoot and stop

```zsh
curl -fsS http://127.0.0.1:8000/health
curl -fsS http://127.0.0.1:5001/health/deep
curl -fsS http://127.0.0.1:4000/health
curl -fsS -o /dev/null http://127.0.0.1:5173/login
```

- On the isolated profile use the table's alternate ports. The core deep check should report both databases healthy. If configured, use the private health header. Inspect schemas through Workbench and the scoped MongoDB databases through Compass. Never share connection strings.
- For occupied ports, identify the owner with lsof. Stop your own application terminal or use isolation. Never reset a database. On bootstrap failure check the BOX path, directory permissions, free ports, installed binary paths, template values and readiness of both stores.
- For authorization errors check role, session expiry, service-specific key pairs, URI authSource and CORS origins. Restart Vite after changing public values. A locked wallet needs synthetic KYC review. Empty charts and rejected stale quotes are expected without market history.
- Run the [tests](TESTS.md). Stop React, Server_3, core and FastAPI in reverse order with Control-C. Use Control-C in the database terminal only for the stores started by the project wrapper. Leave existing system databases running.

