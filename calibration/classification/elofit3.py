import json, numpy as np
R = json.load(open('elo.json')); y = np.array([r['rating'] for r in R], float); g = np.array([r['gi'] for r in R]); folds = g % 5
opp = np.array([r['opp'] for r in R], float)
V = {'acc': lambda r: [1, r['acc']], 'acc+tc': lambda r: [1, r['acc'], r['tc'] == 'bullet', r['tc'] == 'rapid'],
     'acc2+tc': lambda r: [1, r['acc'], r['acc'] ** 2, r['tc'] == 'bullet', r['tc'] == 'rapid'],
     'full': lambda r: [1, r['acc'], np.log1p(r['acpl']), r['bl'] / r['n'], r['mi'] / r['n'], r['tc'] == 'bullet', r['tc'] == 'rapid']}
for name, f in V.items():
    X = np.array([f(r) for r in R], float); est = np.zeros(len(y))
    for k in range(5):
        tr, te = folds != k, folds == k; w = np.linalg.lstsq(X[tr], y[tr], rcond=None)[0]; q = X @ w; b, a = np.polyfit(y[tr], q[tr], 1); est[te] = (q[te] - a) / b
    cl = np.clip(est, opp - 600, opp + 600)
    print(f'{name:8s} corr {np.corrcoef(est, y)[0,1]:.3f} MAE {np.mean(abs(est-y)):.0f} | con limite ±600 dall\'avversario MAE {np.mean(abs(cl-y)):.0f}')
    w = np.linalg.lstsq(X, y, rcond=None)[0]; q = X @ w; b, a = np.polyfit(y, q, 1); print('   coeff', [round(v, 5) for v in w], 'a', round(a, 3), 'b', round(b, 5))
