import fs from 'node:fs';
import { buildGame, classifyPly, gameAccuracy, openingFromEco, estimateElo } from '../extension/analysis.js';
const games = JSON.parse(fs.readFileSync('calib-games.json'));
const evals = Object.assign({}, ...fs.readdirSync('.').filter(f => /^calib-evals.*\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
let e = 0, n = 0, eloE = 0, bril = 0, moves = 0;
for (const g of games) {
  const ev = evals[g.url.split('/').pop()]; if (!ev) continue;
  const mv = buildGame({ tcn: g.tcn, setup: g.initial_setup }).moves;
  const res = mv.map((m, k) => classifyPly(m, ev[k], ev[k + 1], k, openingFromEco(g.eco).plies));
  bril += res.filter(r => r.cls === 'brilliant').length; moves += res.length;
  for (const c of ['w', 'b']) {
    const color = c === 'w' ? 'white' : 'black', opp = c === 'w' ? 'black' : 'white';
    const a = gameAccuracy(res.filter((r, k) => mv[k].color === c).map(r => r.acc));
    e += Math.abs(a - g.accuracies[color]); eloE += Math.abs(estimateElo(a, g[opp].rating) - g[color].rating); n++;
  }
}
console.log('players', n, 'accuracy MAE', (e / n).toFixed(2), 'elo MAE', Math.round(eloE / n), 'brilliants', bril, 'per', moves, 'moves');
