// Flattens games + evals into rows for the fits: positions (eval, rating, result) and per-player move pairs (accuracy).
import fs from 'node:fs';
import { buildGame, uciOf } from '../../extension/analysis.js';
const games = JSON.parse(fs.readFileSync('all.json'));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^evals-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const cp = l => (l.mate != null ? (l.mate > 0 ? 1000 : l.mate < 0 ? -1000 : -1000) : Math.max(-1000, Math.min(1000, l.cp)));
const pos = [], players = [];
const score = r => (r === 'win' ? 1 : ['agreed', 'repetition', 'stalemated', 'insufficient', '50move', 'timevsinsufficient'].includes(r) ? 0.5 : 0);
games.forEach((g, gi) => {
  const e = ev[g.url.split('/').pop()]; if (!e) return;
  const mv = buildGame({ tcn: g.tcn, setup: g.initial_setup }).moves, fens = [mv[0].before, ...mv.map(m => m.after)];
  fens.forEach((f, i) => { const w = f.split(' ')[1] === 'w', side = w ? 'white' : 'black'; if (i >= 8 && i < 160) pos.push([gi, cp(e[i][0]), g[side].rating, score(g[side].result)]); });
  for (const c of ['w', 'b']) {
    const color = c === 'w' ? 'white' : 'black', opp = c === 'w' ? 'black' : 'white', pairs = [];
    mv.forEach((m, k) => { if (m.color !== c) return; const b = e[k][0], a = e[k + 1][0]; pairs.push([cp(b), uciOf(m) === b.pv?.[0] ? cp(b) : -cp(a)]); });
    players.push({ gi, pairs, truth: g.accuracies[color], rating: g[color].rating, opp: g[opp].rating });
  }
});
fs.writeFileSync('rows.json', JSON.stringify({ pos, players }));
console.log('games', Object.keys(ev).length, 'positions', pos.length, 'players', players.length);
