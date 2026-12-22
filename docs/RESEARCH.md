# Reproducing the forecasting experiment

[Model explanation](../README.md) · [Architecture](ARCHITECTURE.md)

The checkout includes separate hourly Ridge fits for **1, 6, 12, 24 and 48 hours**, each with graph and plain variants. The original 24-hour reference model and training code are also included. The 72-hour and 168-hour candidates missed the validation criteria and remain excluded. Historical candles are acquired separately.

[Run the models](#try-the-five-forecasts) · [See the chart](#replay-in-ml-insights) · [Rebuild the study](#obtain-inputs-separately)

The model learns close(t+h)/close(t) − 1 separately at each horizon. A rolling graph at each historical cutoff replaced reuse of a recent graph. Training and validation labels end before the next partition begins. Daily data and a serialized anomaly model are unnecessary for a clean start.

The comparison below uses the later 456 hours per asset. The initial test and this extension have both been inspected. Neither remains an untouched holdout. Graph and plain denote Ridge with and without propagation. Mean uses the training return average. Zero predicts the nonpositive direction every time. Scores are percentage points of return error and percent correct. The brackets describe uncertainty in evaluation statistics, never a price band. Overlapping outcomes and common price shocks limit inference. The graph did not demonstrate a reliable predictive advantage.

## December extension

|Hours|Predictor|Samples|MAE [95%]|RMSE [95%]|Direction % [95%]|
|---:|---|---:|---|---|---|
|1|graph|6,370|0.59920 [0.50173, 0.73257]|0.92373 [0.71397, 1.17880]|50.20408 [47.66091, 52.60636]|
|1|plain|6,370|0.59920 [0.50160, 0.73267]|0.92380 [0.71392, 1.17898]|49.68603 [47.06358, 52.26099]|
|1|zero|6,370|0.59791 [0.50077, 0.73095]|0.92267 [0.71359, 1.17700]|51.58556 [48.22606, 55.35322]|
|1|mean|6,370|0.59812 [0.50141, 0.73067]|0.92251 [0.71372, 1.17664]|51.58556 [48.22606, 55.35322]|
|6|graph|6,300|1.52532 [1.21507, 1.99118]|2.28768 [1.66005, 3.05508]|51.20635 [43.86984, 58.49246]|
|6|plain|6,300|1.52526 [1.21486, 1.99097]|2.28767 [1.66006, 3.05536]|51.25397 [43.96349, 58.47698]|
|6|zero|6,300|1.52088 [1.21093, 1.98713]|2.28230 [1.64912, 3.05910]|51.52381 [42.82540, 60.46548]|
|6|mean|6,300|1.52088 [1.20949, 1.98532]|2.27958 [1.64779, 3.05138]|51.52381 [42.82540, 60.46548]|
|12|graph|6,216|2.28323 [1.75608, 3.00622]|3.31020 [2.40011, 4.37324]|53.94144 [44.20849, 63.03250]|
|12|plain|6,216|2.28322 [1.75608, 3.00622]|3.31019 [2.40010, 4.37321]|53.94144 [44.17632, 63.04738]|
|12|zero|6,216|2.27506 [1.75197, 3.00463]|3.29682 [2.38695, 4.37444]|54.05405 [42.79279, 65.44442]|
|12|mean|6,216|2.26999 [1.74921, 2.98833]|3.28913 [2.38834, 4.35048]|54.05405 [42.79279, 65.44442]|
|24|graph|6,048|3.45794 [2.47867, 4.75272]|5.01461 [3.46278, 6.68863]|53.86905 [42.67237, 66.09086]|
|24|plain|6,048|3.45770 [2.47874, 4.75207]|5.01429 [3.46250, 6.68823]|53.85251 [42.57564, 66.17270]|
|24|zero|6,048|3.42683 [2.46589, 4.71297]|4.98842 [3.41346, 6.73460]|53.75331 [41.21900, 68.19114]|
|24|mean|6,048|3.41876 [2.46138, 4.70496]|4.96802 [3.42052, 6.65545]|53.75331 [41.21900, 68.19114]|
|24|original|6,048|3.44140 [2.52386, 4.65486]|4.90720 [3.47592, 6.43536]|54.00132 [41.99735, 67.42766]|
|24|previous|6,048|3.45794 [2.47867, 4.75272]|5.01461 [3.46278, 6.68863]|53.86905 [42.67237, 66.09086]|
|48|graph|5,712|5.29564 [3.12111, 7.65474]|7.08161 [4.07666, 9.68757]|56.09244 [37.39452, 75.40572]|
|48|plain|5,712|5.29554 [3.12111, 7.65446]|7.08155 [4.07679, 9.68751]|56.05742 [37.37701, 75.38778]|
|48|zero|5,712|5.25083 [3.04210, 7.67847]|7.09110 [3.96261, 9.81209]|54.34174 [36.11520, 73.52985]|
|48|mean|5,712|5.22846 [3.07127, 7.58173]|7.01576 [3.97738, 9.62053]|54.34174 [36.11520, 73.52985]|
|72|graph|5,376|6.32747 [3.09183, 8.67169]|8.59735 [4.10727, 11.10835]|57.49628 [43.24544, 75.39062]|
|72|plain|5,376|6.32798 [3.09360, 8.67194]|8.59718 [4.10912, 11.10730]|57.31027 [42.91109, 75.22600]|
|72|zero|5,376|6.32435 [3.10440, 8.86917]|8.66945 [4.02121, 11.41247]|57.16146 [42.72647, 75.11254]|
|72|mean|5,376|6.26228 [3.04522, 8.63251]|8.52841 [3.99912, 11.07782]|57.16146 [42.72647, 75.11254]|
|168|graph|4,032|7.79123 [5.61112, 9.10414]|9.54880 [7.18214, 10.68696]|63.78968 [51.83470, 70.83395]|
|168|plain|4,032|7.79113 [5.61159, 9.10454]|9.54879 [7.18210, 10.68743]|63.78968 [51.83470, 70.83395]|
|168|zero|4,032|8.16553 [5.59049, 9.66416]|10.01816 [6.96520, 11.37427]|63.31845 [51.76091, 70.95734]|
|168|mean|4,032|7.85232 [5.57656, 9.17125]|9.61700 [7.14193, 10.73578]|63.31845 [51.76091, 70.95734]|

## Try the five forecasts

Start in the repository root. Follow the [Python setup](../README.md#try-five-forecasts-without-a-database) once, then activate the same virtual environment in each new terminal.

```sh
source backend/server/ml_service/.venv/bin/activate
python -B tools/forecast_demo.py --symbol ETHUSDT
```

The default sample generates 505 fictional hourly bars per asset using a fixed seed. It exercises the real model code without making a network request. The graph and plain columns show estimated returns over the same period. Graph price equals the reference close multiplied by one plus the graph return. Each estimate starts from that same close. Connecting the points does not predict the path between them.

### Optional historical sample

Where provider terms and network access permit, download the final 505 hours of the original study for each of the 14 pairs. The [downloader](../tools/fetch-history.py) requests the same window from two Binance endpoints, checks agreement and records response hashes. This takes 28 requests. The last bar closes at 23:59:59.999 UTC on 30 November 2026. This is a replay of a previously examined period.

```sh
umask 077
export PREVIEW="$(mktemp -d "$HOME/.cw-preview.XXXXXXXX")/panel"
python -B tools/fetch-history.py --preview "$PREVIEW" &&
  python -B tools/forecast_demo.py --input "$PREVIEW/input.json" --symbol ETHUSDT
```

Keep the directory private. The command creates a new directory containing the panel, pair list and source manifest. It leaves databases untouched. If access fails or a response is incomplete, use the offline example. Choose a new output directory for another attempt. The preview is too short to reproduce training.

### Replay in ML Insights

For the optional browser replay, use a **new isolated macOS installation**. In [installation step 3A](INSTALL.md), set `export PROFILE=isolated` before configuration. Leave automatic jobs disabled. After provisioning and checking the databases, keep the setup terminal’s `BOX` and `PROFILE`. Run the optional historical sample there or set `PREVIEW` to the absolute path of the downloaded panel directory.

Before starting the application servers, run this once from the repository root.

```sh
backend/server/ml_service/.venv/bin/python -B tools/seed_forecast.py "$PREVIEW/input.json"
```

The [importer](../tools/seed_forecast.py) checks the isolated profile, MongoDB process, data directory, generated connection settings and unique candle index. It accepts only the aligned 505-hour panel and inserts **7,070** rows into an empty `Crypto_data.candles` on loopback port 37017. It never updates or deletes records. Keep other writers stopped. An interrupted insert can leave partial data. Inspect the isolated store and use a new isolated setup for a clean retry.

1. Follow step 4 of the installation guide using the isolated ports. Open the frontend on port 15173 and sign in with a synthetic account.
2. Open **ML Insights**. Select the hourly interval, the 24-hour horizon and graph propagation. Set the UTC reference to **30 November 2026, 23:59:59.999**. You can also use midnight UTC at the start of 1 December, which selects the same closed candle.
3. Run a prediction and inspect ETH. Compare the five forecast points with the CLI output for the same panel. Select another horizon to see its feature breakdown. Turn propagation off and rerun to compare the plain fit. The browser saves prediction runs in the isolated environment.

This sample supplies historical candles only. Leave live freshness checks enabled. For the full study, use the separate procedure below.

## Obtain inputs separately

The original study checked 182 monthly Binance Spot archives against their checksums, covering 14 pairs and 9,000 aligned closed hourly bars each from 21 November 2025 through 30 November 2026 UTC. The separate extension covers 1–19 December 2026 UTC. The earlier and later inputs, security features, unreleased fits and unverified serialized models are excluded. Check data-provider terms, geographic access and redistribution rights first. Exact archived snapshots require permission from the project team and provider. Provider revisions can change results.

[fetch-history.py](../tools/fetch-history.py) is an optional REST reconstruction using two public Binance hosts. It records source hashes, compares responses and rejects missing, open, duplicated or invalid bars. It does not import data, use an exchange account or resume partial downloads. It stops on network errors including rate limits. Respect access limits. If unavailable, obtain authorized equivalent inputs using the same ordered pair list, timestamps, OHLCV and millisecond fields. Acquisition requires separate network access. The clean-install test covers synthetic normalization and rejection paths only.

Run these in a separate research workspace with the installed ML virtual environment. Budget space for raw observations, per-row features, the candle sidecar, fitted weights and evaluation. Use an unused private directory. Do not select new hyperparameters on these historical evaluation periods.

```zsh
umask 077
source backend/server/ml_service/.venv/bin/activate
export OUT="$(mktemp -d "$HOME/.cw-research.XXXXXXXX")/panel"
python -B tools/fetch-history.py "$OUT"
export PAIRS="$(python -c 'import json,os; print(",".join(json.load(open(os.environ["OUT"]+"/plan.json"))["pairs"]))')"
cd backend/server/ml_service
python -B build_price_dataset.py --candles "$OUT/input.json" --symbols "$PAIRS" --interval 1h --out "$OUT/panel.jsonl"
python -B train_price_weights.py --in "$OUT/panel.jsonl" --alpha 0.001 --out "$OUT/candidate.json"
mkdir "$OUT/fit"
python -B train_horizons.py "$OUT" models/weights.json "$OUT/later.json" "$OUT/fit"
```

The trainer uses indices 480 through 5572−h (exclusive), validation 5572 through 7286−h, previously inspected test 7286 through 9000−h and extension 9000 through 9456−h. Each forecast origin sees only the prefix through that close. The first Ridge fit reconstructs the earlier comparison using its preselected penalty. Each graph and plain horizon fit selects its own penalty using validation. Inspect evaluation.json, all-weights.json and release.json before any use. Release eligibility is a numerical screen, not proof of trading value. Unavailable inputs must remain missing. Never backfill with synthetic returns.

## Verify the bundled weights

From the repository root on macOS, the two commands below should show the same SHA-256 digest. The file contains symbol names, release metadata and numeric coefficients. It contains no candles or executable model objects.

```sh
(
  cd backend/server/ml_service/models &&
  digest="$(cat forecast-active)" &&
  printf '%s\n' "$digest" &&
  shasum -a 256 "forecast-$digest.json"
)
```

The expected digest for this release is `3e627e16ccb9c478cc2d540792fcbfc84e14c3b8603765e762358a2eb2cff711`. A malformed pointer or digest mismatch causes the registry to reject the request. With no pointer, the legacy model offers only the 24-hour horizon.

## Inspect a separate fit

The [registry](../backend/server/ml_service/forecast_registry.py) reads `models/forecast-active` containing the lowercase SHA-256 hex digest of the exact JSON file `models/forecast-<digest>.json`. Only in a separate research copy after review, compute `shasum -a 256 "$OUT/fit/release.json"`, verify the release provenance, copy that JSON to its digest filename and atomically rename a temporary pointer file into place. Preserve the previous pointer and weights.json. Restart FastAPI and check the available horizons through ML Insights. Restore the earlier pointer or move the new pointer out of models to return to the original 24-hour fallback. Never replace the reference file or load an unknown binary model.

Use the [isolated preview](#replay-in-ml-insights) for the interactive chart. The long research panel stays outside MongoDB. Full mode applies retention and cannot reproduce the long panel.

For optional anomaly research, use only consented synthetic activity in disposable databases. From backend/server run `node scripts/exportSecurityFeatures.js --out "$OUT/events.jsonl"` and inspect sample sufficiency privately. Then use `ml_service/.venv/bin/python ml_service/train_security_anomaly.py --in "$OUT/events.jsonl" --out "$OUT/security.joblib"` offline. Synthetic anomaly checks cannot establish real detection performance. Keep generated artifacts private and disabled.

