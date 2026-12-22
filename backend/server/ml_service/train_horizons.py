"""One-off offline research. Run in an empty output directory via the ML venv."""
import hashlib
import json
import sys
from pathlib import Path

import numpy as np
from sklearn.linear_model import Ridge

import build_price_dataset as B

HOURS = (1, 6, 12, 24, 48, 72, 168)
ALPHAS = (.001, .01, .1, 1, 10, 100, 1000)
METRICS = ['mae', 'rmse', 'direction']
KEYS = ['bias', *B.FEATURES]


def read(path):
    return json.loads(path.read_bytes())


def save(path, data):
    with path.open('x') as out:
        json.dump(data, out, indent=2, allow_nan=False)


def feature_panel(c, v, symbols, anchors):
    per_asset = [B.compute_features(c[:, j], v[:, j], 480) for j in range(len(symbols))]
    returns = np.column_stack([x['ret_1'] for x in per_asset])
    result = np.empty((len(anchors), len(symbols), 6))
    for k, i in enumerate(anchors):
        edges = B.rolling_edges(returns[i-240:i+1], symbols)
        adj = B.build_adjacency(edges, symbols, top_k=8)
        row = {s: {f: float(x[f][i]) for f in B.FEATURES if f != 'nbr_ret_1'}
               for s, x in zip(symbols, per_asset)}
        for j, s in enumerate(symbols):
            row[s]['nbr_ret_1'] = B.diffuse_feature(s, 'ret_1', row, adj, steps=3, decay=.6)
            result[k, j] = [row[s][f] for f in B.FEATURES]
    assert np.isfinite(result).all()
    return result


def predict(x, weights):
    return x @ np.array([weights[f] for f in B.FEATURES]) + weights['bias']


def measures(values):
    values = values.copy()
    values[..., 1] = np.sqrt(values[..., 1])
    return 100 * values


def evaluate(y, predictions, h):
    # Keep whole cross-sections paired, including when truncating the last block.
    loss = []
    for p in predictions.values():
        assert np.isfinite(p).all() and (p > -1).all()
        loss.append(np.stack([abs(y-p), (y-p)**2, (y > 0) == (p > 0)], -1).mean(1))
    arr = np.stack(loss, 1)
    n, b = len(arr), max(24, h)
    rng = np.random.default_rng(5200 + h + n)
    starts = rng.integers(0, n-b+1, size=(2000, (n+b-1)//b))
    ends = starts + b
    ends[:, -1] -= (-n) % b
    cs = np.cumsum(np.concatenate((np.zeros_like(arr[:1]), arr)), axis=0)
    boot = measures((cs[ends]-cs[starts]).sum(1)/n)
    ci = lambda z: np.percentile(z, [2.5, 97.5], axis=0).T.tolist()
    return {key: dict(point=measures(arr[:, j].mean(0)).tolist(),
                      ci=ci(boot[:, j]), graphMinusThis=ci(boot[:, 0]-boot[:, j]))
            for j, key in enumerate(predictions)}


def fit(x, y, train, val, graph):
    cols = [0, 1, 2, 3, 4, 5] if graph else [0, 2, 3, 4, 5]
    a = x[train].reshape(-1, 6)[:, cols]
    candidates = []
    for alpha in ALPHAS:
        m = Ridge(alpha=alpha).fit(a, y[train].ravel())
        beta = np.zeros(6)
        beta[cols] = m.coef_
        w = dict(zip(KEYS, [m.intercept_, *beta]))
        e = predict(x[val], w) - y[val]
        candidates.append((np.mean(abs(e)), np.sqrt(np.mean(e**2)), alpha, w))
    return min(candidates), [r[:3] for r in candidates]


def main(source, legacy, later, out):
    syms = read(source/'plan.json')['pairs']
    payload = read(source/'panel.jsonl.candles.json')
    assert len(payload['items']) == 126000 and len(syms) == 14
    payload['items'].extend(read(later))
    times, bars = B.aligned_bars(payload, syms, '1h', 1797724800000-1)
    assert len(times) == 9456 and times[9000] == 1796083200000
    matrix = lambda f: np.array([[bars[s][t][f] for s in syms] for t in times])
    c, v = matrix('close'), matrix('volume')
    x = np.full((*c.shape, 6), np.nan)
    x[480:] = feature_panel(c, v, syms, range(480, len(times)))
    # Change every future observation across all symbols. Recompute the entire
    # earlier prefix at a validation boundary, plus sampled later origins.
    probes = []
    for i in [5571, 7285, 8860, 8999]:
        cc, vv = c.copy(), v.copy()
        cc[i+1:] *= np.linspace(.4, 2, len(syms))
        vv[i+1:] *= 10
        idx = range(480, i+1) if i == 5571 else [i-24, i-1, i]
        altered = feature_panel(cc, vv, syms, idx)
        np.testing.assert_array_equal(altered, x[list(idx)])
        probes.append((i, altered[-1], cc))
    np.savez_compressed(out/'panel.npz', times=times, close=c, features=x, symbols=syms)
    report, models, allowed = {}, {}, {}
    for h in HOURS:
        y = (c[h:]-c[:-h])/c[:-h]
        train = slice(480, 5572-h)
        splits = dict(validation=slice(5572, 7286-h), reused=slice(7286, 9000-h),
                      later=slice(9000, len(c)-h))
        assert train.stop-train.start >= 4500
        weights, selection, metrics, fails = {}, {}, {}, []
        for name in ['graph', 'plain']:
            best, grid = fit(x, y, train, splits['validation'], name == 'graph')
            selection[name] = dict(alpha=best[2], grid=grid)
            weights[name] = best[3]
            for i, changed, cc in probes:
                assert not np.array_equal(cc[i+h], c[i+h])
                np.testing.assert_array_equal(predict(changed, best[3]), predict(x[i], best[3]))
        for split, sl in splits.items():
            n = sl.stop-sl.start
            p = {name: predict(x[sl], w) for name, w in weights.items()}
            p.update(zero=np.zeros_like(y[sl]), mean=np.full_like(y[sl], y[train].mean()))
            if h == 24:
                p.update(original=predict(x[sl], read(legacy)),
                         previous=predict(x[sl], read(source/'candidate.json')))
            m = evaluate(y[sl], p, h)
            metrics[split] = dict(hours=n, samples=n*14, scores=m)
            extra = split == 'later'
            if extra and n < 5*h:
                continue
            assert extra or n >= 8*h
            for name in weights:
                scores = m[name]['point']
                if not extra and scores[2] < 45:
                    fails.append([split, name, 'direction'])
                refs = ['zero'] if extra else ['zero', 'mean'] + (['plain'] if name == 'graph' else [])
                for ref in refs:
                    for j in (0, 1):
                        if scores[j] > m[ref]['point'][j]*(1.05 if extra else 1.02):
                            fails.append([split, name, ref, METRICS[j]])
        models[h] = weights
        if not fails:
            allowed[h] = weights
        report[h] = dict(trainHours=train.stop-train.start, selection=selection,
                         scores=metrics, failed=fails, independence=[p[0] for p in probes])
        print(h, fails, flush=True)
    save(out/'evaluation.json', report)
    save(out/'all-weights.json', models)
    save(out/'release.json', dict(format=1, interval='1h', symbols=syms, models=allowed))


if __name__ == '__main__':
    main(*map(Path, sys.argv[1:]))
