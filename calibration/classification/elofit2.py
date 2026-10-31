import json, numpy as np
R = json.load(open('elo.json')); y = np.array([r['rating'] for r in R], float); g = np.array([r['gi'] for r in R]); folds = g % 5
tc = np.array([r['tc'] for r in R])
def X(r): return [1, r['acc'], np.log1p(r['acpl']), r['bl'] / r['n'], r['mi'] / r['n'], r['tc'] == 'bullet', r['tc'] == 'rapid']
X = np.array([X(r) for r in R], float)
# Q = least-squares quality score (rating units, shrunk); then de-shrink: est = (Q - a) / b with E[Q | r] = a + b r
est = np.zeros(len(y)); Q = np.zeros(len(y))
for k in range(5):
    tr, te = folds != k, folds == k
    w = np.linalg.lstsq(X[tr], y[tr], rcond=None)[0]; q = X @ w
    b, a = np.polyfit(y[tr], q[tr], 1); est[te] = (q[te] - a) / b; Q[te] = q[te]
print('per partita: MAE stima de-shrink', round(np.mean(abs(est - y))), ' bias', round(np.mean(est - y)), ' MAE Q (regressione)', round(np.mean(abs(Q - y))))
print('  correlazione stima/rating', round(np.corrcoef(est, y)[0, 1], 3))
for a_, b_ in [(0, 800), (800, 1400), (1400, 2000), (2000, 4000)]:
    m = (y >= a_) & (y < b_); print(f'  {a_}-{b_}: media stima {est[m].mean():.0f} vs rating medio {y[m].mean():.0f}, MAE {np.mean(abs(est - y)[m]):.0f}')
# averaging over N games of players with similar rating: simulate by random groups within 100-Elo bins
rng = np.random.default_rng(0)
for N in (5, 10, 20, 40):
    errs = []
    for _ in range(2000):
        i = rng.integers(len(y)); m = np.where(abs(y - y[i]) <= 50)[0]
        if len(m) < N: continue
        s = rng.choice(m, N, replace=False); errs.append(abs(est[s].mean() - y[s].mean()))
    print(f'  media di {N} partite: errore medio {np.mean(errs):.0f}')
w = np.linalg.lstsq(X, y, rcond=None)[0]; q = X @ w; b, a = np.polyfit(y, q, 1)
print('coeff Q', [round(v, 4) for v in w], 'a', round(a, 2), 'b', round(b, 4))
print('sd residua per partita', round(np.std(est - y)))
