import fs from 'node:fs';
import { buildGame, classifyPly, openingFromEco } from '../../extension/analysis.js';
const games = JSON.parse(fs.readFileSync('all.json'));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^evals-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const B = [[0, 1000], [1000, 1800], [1800, 4000]], t = B.map(() => ({ g: 0, n: 0, brilliant: 0, great: 0, book: 0, best: 0 }));
for (const g of games) {
  const e = ev[g.url.split('/').pop()]; if (!e) continue;
  const mv = buildGame({ tcn: g.tcn, setup: g.initial_setup }).moves, book = openingFromEco(g.eco).plies;
  const x = t[B.findIndex(([a, b]) => (g.white.rating + g.black.rating) / 2 >= a && (g.white.rating + g.black.rating) / 2 < b)]; x.g++;
  mv.forEach((m, k) => { const c = classifyPly(m, e[k], e[k + 1], k, book, g[m.color === 'w' ? 'white' : 'black'].rating, e[k - 1]).cls; x.n++; if (c in x) x[c]++; });
}
for (const [i, [a, b]] of B.entries()) { const x = t[i]; console.log(`${a}-${b}: per giocatore e partita brillanti ${(x.brilliant / x.g / 2).toFixed(2)}, grandi mosse ${(x.great / x.g / 2).toFixed(2)}, teoria ${(x.book / x.g / 2).toFixed(1)}, migliori ${(x.best / x.g / 2).toFixed(1)}, mosse ${(x.n / x.g / 2).toFixed(1)}`); }
