import fs from 'node:fs';
import { buildGame, uciOf } from '../extension/analysis.js';
const games = JSON.parse(fs.readFileSync('calib-games.json'));
const evals = Object.assign({}, ...fs.readdirSync('.').filter(f => /^calib-evals.*\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const cp = l => (l.mate != null ? (l.mate > 0 ? 1e4 : -1e4) : l.cp);
const rows = [];
games.forEach((g, gi) => {
  const ev = evals[g.url.split('/').pop()]; if (!ev) return;
  const mv = buildGame({ tcn: g.tcn, setup: g.initial_setup }).moves;
  for (const c of ['w', 'b']) {
    const pairs = [];
    mv.forEach((m, k) => { if (m.color !== c) return; const b = ev[k][0], a = ev[k + 1][0]; pairs.push([cp(b), uciOf(m) === b.pv?.[0] ? cp(b) : -cp(a)]); });
    const color = c === 'w' ? 'white' : 'black', opp = c === 'w' ? 'black' : 'white';
    rows.push({ gi, pairs, truth: g.accuracies[color], rating: g[color].rating, opp: g[opp].rating });
  }
});
const win = (x, s) => 50 + 50 * (2 / (1 + Math.exp(-s * Math.max(-1000, Math.min(1000, x)))) - 1);
function acc(pairs, P) {
  const a = pairs.map(([b, p]) => { const d = Math.max(0, win(b, P.s) - win(p, P.s)); return Math.max(0, Math.min(100, P.A * Math.exp(-P.k * d) - (P.A - 100))); });
  const mean = a.reduce((x, y) => x + y, 0) / a.length, harm = a.length / a.reduce((x, y) => x + 1 / Math.max(1, y), 0);
  return P.w * mean + (1 - P.w) * harm;
}
const err = (P, rs) => rs.reduce((s, r) => s + Math.abs(acc(r.pairs, P) - r.truth), 0) / rs.length;
const grid = []; for (const s of [0.0006, 0.0008, 0.001, 0.0012, 0.0015, 0.0018]) for (const k of [0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.4]) for (const A of [100, 100.5, 101, 102, 104]) for (const w of [0, 0.25, 0.5, 0.75, 1]) grid.push({ s, k, A, w });
const fit = rs => grid.reduce((b, P) => { const e = err(P, rs); return e < b.e ? { ...P, e } : b; }, { e: 1e9 });
const A = rows.filter(r => r.gi % 2 === 0), B = rows.filter(r => r.gi % 2 === 1);
const base = { s: 0.00368208, k: 0.04354, A: 103.1668, w: 0.5 };
const fA = fit(A);
console.log('rows', rows.length, '| lichess formula MAE', err(base, rows).toFixed(2), '| fit on A, test on B MAE', err(fA, B).toFixed(2));
const all = fit(rows);
console.log('final', all, 'bias', (rows.reduce((s, r) => s + acc(r.pairs, all) - r.truth, 0) / rows.length).toFixed(2));
// error by rating band
for (const [lo, hi] of [[0, 800], [800, 1400], [1400, 2200], [2200, 4000]]) { const rs = rows.filter(r => r.rating >= lo && r.rating < hi); if (rs.length) console.log(`  ${lo}-${hi}: n=${rs.length} MAE ${err(all, rs).toFixed(1)} (lichess ${err(base, rs).toFixed(1)})`); }
// Elo: linear least squares on features
const ls = (X, y) => { const n = X[0].length, M = Array.from({ length: n }, () => Array(n).fill(0)), v = Array(n).fill(0);
  X.forEach((x, i) => { for (let a = 0; a < n; a++) { v[a] += x[a] * y[i]; for (let b = 0; b < n; b++) M[a][b] += x[a] * x[b]; } });
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) { const f = M[j][i] / M[i][i]; for (let k = i; k < n; k++) M[j][k] -= f * M[i][k]; v[j] -= f * v[i]; }
  const c = Array(n).fill(0); for (let i = n - 1; i >= 0; i--) c[i] = (v[i] - M[i].slice(i + 1).reduce((a, m, j) => a + m * c[i + 1 + j], 0)) / M[i][i]; return c; };
const feats = {
  acc2: r => { const a = acc(r.pairs, all); return [1, a, a * a]; },
  accLoss: r => { const a = acc(r.pairs, all); const l = r.pairs.map(([b, p]) => Math.min(1000, Math.max(0, b - p))); const acpl = l.reduce((x, y) => x + y, 0) / l.length; return [1, a, a * a, Math.log1p(acpl)]; },
  accOpp: r => { const a = acc(r.pairs, all); return [1, a, a * a, r.opp]; },
};
for (const [name, f] of Object.entries(feats)) {
  const c = ls(A.map(f), A.map(r => r.rating)), e = B.reduce((s, r) => s + Math.abs(f(r).reduce((x, v, i) => x + v * c[i], 0) - r.rating), 0) / B.length;
  const cAll = ls(rows.map(f), rows.map(r => r.rating));
  console.log('elo', name, 'test MAE', e.toFixed(0), 'coeffs', cAll.map(x => +x.toPrecision(5)).join(', '));
}
