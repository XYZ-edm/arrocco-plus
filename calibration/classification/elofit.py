import json, numpy as np
R = json.load(open('elo.json')); y = np.array([r['rating'] for r in R], float); g = np.array([r['gi'] for r in R])
def F(name):
    f = {
     'opp': lambda r: [1, r['opp']],
     'cur': lambda r: [1, r['acc'], r['acc']**2, r['opp']],
     'rel': lambda r: [1, r['opp'], r['acc'], r['acc']**2, r['o_acc'], r['acc'] - r['o_acc']],
     'full': lambda r: [1, r['opp'], r['acc'], r['acc']**2, r['o_acc'], np.log1p(r['acpl']), np.log1p(r['o_acpl']), r['bl'] / r['n'], r['o_bl'] / r['n'], np.log(r['n']), r['tc'] == 'bullet', r['tc'] == 'rapid'],
     'noopp': lambda r: [1, r['acc'], r['acc']**2, np.log1p(r['acpl']), r['bl'] / r['n'], r['mi'] / r['n'], np.log(r['n']), r['tc'] == 'bullet', r['tc'] == 'rapid'],
     'noopp_rel': lambda r: [1, r['acc'], r['acc']**2, r['o_acc'], r['o_acc']**2, np.log1p(r['acpl']), np.log1p(r['o_acpl']), r['bl'] / r['n'], np.log(r['n']), r['tc'] == 'bullet', r['tc'] == 'rapid'],
    }[name]
    return np.array([f(r) for r in R], float)
folds = g % 5
def cv(X, lam=1e-6):
    pred = np.zeros(len(y))
    for k in range(5):
        tr, te = folds != k, folds == k
        mu, sd = X[tr].mean(0), X[tr].std(0); sd[sd == 0] = 1; mu[0] = 0; sd[0] = 1
        Z = (X - mu) / sd; A = Z[tr]; w = np.linalg.solve(A.T @ A + lam * np.eye(A.shape[1]), A.T @ y[tr]); pred[te] = Z[te] @ w
    return pred
cur = np.array([r['cur'] for r in R])
print('formula attuale MAE', round(np.mean(abs(cur - y))))
for n in ['opp', 'cur', 'rel', 'full', 'noopp', 'noopp_rel']:
    p = cv(F(n)); print(f'{n:10s} CV MAE {np.mean(abs(p - y)):.0f}   per fascia', [round(np.mean(abs(p - y)[(y >= a) & (y < b)])) for a, b in [(0, 800), (800, 1400), (1400, 2000), (2000, 4000)]])
print('formula attuale per fascia', [round(np.mean(abs(cur - y)[(y >= a) & (y < b)])) for a, b in [(0, 800), (800, 1400), (1400, 2000), (2000, 4000)]])
