# 1) Expected points from data: P(score | eval, rating) = sigmoid(beta(r) * cp), beta(r) = exp(c0 + c1 z + c2 z^2), z = (r-1500)/500.
# 2) Check: does chess.com's own accuracy (CAPS2) agree better with expected points by rating than with our current curve?
import json, numpy as np, torch
D = json.load(open('rows.json'))
P = np.array(D['pos'], dtype=float); g, cp, r, s = P.T
def beta(c, rr): z = (rr - 1500) / 500; return np.exp(c[0] + c[1] * z + c[2] * z * z)
def fit_beta(idx):
    c = torch.tensor([np.log(0.003), 0., 0.], requires_grad=True, dtype=torch.float64)
    x, rr, y = (torch.tensor(a[idx]) for a in (cp, r, s))
    opt = torch.optim.LBFGS([c], max_iter=200, line_search_fn='strong_wolfe')
    def clos():
        opt.zero_grad(); z = (rr - 1500) / 500; b = torch.exp(c[0] + c[1] * z + c[2] * z * z)
        p = torch.sigmoid(b * x).clamp(1e-6, 1 - 1e-6); loss = -(y * torch.log(p) + (1 - y) * torch.log(1 - p)).mean(); loss.backward(); return loss
    opt.step(clos); return c.detach().numpy()
c = fit_beta(np.arange(len(cp)))
print('beta(r) coeffs', c.round(4))
for rr in [400, 800, 1000, 1200, 1500, 1800, 2200, 2600]: print(f'  rating {rr}: beta {beta(c, rr):.5f}  -> +100cp = {100/(1+np.exp(-beta(c,rr)*100)):.1f}%  +300cp = {100/(1+np.exp(-beta(c,rr)*300)):.1f}%')
print('  lichess curve: beta 0.00368 -> +100cp = %.1f%%, +300cp = %.1f%%' % (100/(1+np.exp(-0.368)), 100/(1+np.exp(-1.104))))
# bucketed check of the functional form
for lo, hi in [(0, 700), (700, 1100), (1100, 1500), (1500, 1900), (1900, 2300), (2300, 3500)]:
    m = (r >= lo) & (r < hi)
    if m.sum() < 500: continue
    best = min(np.linspace(0.0005, 0.008, 76), key=lambda b: -np.mean(s[m] * np.log(np.clip(1/(1+np.exp(-b*cp[m])),1e-6,1)) + (1-s[m]) * np.log(np.clip(1-1/(1+np.exp(-b*cp[m])),1e-6,1))))
    print(f'  bucket {lo}-{hi}: n={m.sum()} best beta {best:.4f}  model {beta(c, (lo+hi)/2):.4f}')
json.dump({'beta': c.tolist()}, open('beta.json', 'w'))

# 2) CAPS2 agreement. Per move: drop = EP(before) - EP(after) in % with a given curve; acc = 100*exp(-k*drop); game = w*mean + (1-w)*harmonic
pl = D['players']
def game_acc(pairs, bet, k, w):
    a = np.array(pairs, dtype=float); eb = 100/(1+np.exp(-bet*a[:,0])); ea = 100/(1+np.exp(-bet*a[:,1]))
    acc = 100*np.exp(-k*np.maximum(0, eb-ea)); return w*acc.mean() + (1-w)*len(acc)/np.sum(1/np.maximum(1, acc))
def mae(rows, curve, k, w): return np.mean([abs(game_acc(p['pairs'], curve(p), k, w) - p['truth']) for p in rows])
A = [p for p in pl if p['gi'] % 2 == 0]; B = [p for p in pl if p['gi'] % 2 == 1]
grid = [(k, w) for k in np.linspace(0.05, 0.8, 31) for w in (0.5, 0.75, 1.0)]
def cv(curve_fn_family):
    best = min(((mae(A, cf, k, w), name, k, w) for name, cf in curve_fn_family for k, w in grid))
    _, name, k, w = best
    cf = dict(curve_fn_family)[name]
    return name, k, w, mae(B, cf, k, w)
fixed = [(f'fixed {b}', (lambda b: lambda p: b)(b)) for b in (0.0006, 0.001, 0.0015, 0.002, 0.003, 0.00368)]
print('CAPS2, fixed curve (best on half A, tested on half B):', cv(fixed))
print('CAPS2, expected points by rating (fitted from results):', cv([('by rating', lambda p: beta(c, p['rating']))]))
for lo, hi in [(0, 800), (800, 1400), (1400, 2000), (2000, 3500)]:
    sub = [p for p in B if lo <= p['rating'] < hi]
    if sub: print(f'  {lo}-{hi}: n={len(sub)}  current formula {mae(sub, lambda p: 0.0006, 0.4*1.0, 0.75):.1f}')

# 3) Does chess.com's accuracy itself prefer a curve that changes with rating? Fit beta(r) = b1500 * exp(c1 z) directly on CAPS2.
best = None
for b0 in (0.0006, 0.0008, 0.001, 0.0013, 0.0017, 0.0022):
    for c1 in (-0.6, -0.3, 0.0, 0.3, 0.6):
        cf = (lambda b0, c1: lambda p: b0 * np.exp(c1 * (p['rating'] - 1500) / 500))(b0, c1)
        for k in np.linspace(0.05, 0.8, 16):
            for w in (0.5, 0.75, 1.0):
                e = mae(A, cf, k, w)
                if best is None or e < best[0]: best = (e, b0, c1, k, w, cf)
e, b0, c1, k, w, cf = best
print(f'CAPS2 free rating curve: beta1500 {b0}, c1 {c1} (0 = no rating effect), k {k:.3f}, w {w}: test MAE {mae(B, cf, k, w):.2f}')
