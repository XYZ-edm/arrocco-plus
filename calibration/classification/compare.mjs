// Old (Lichess win%, rating-blind, miss without "opponent's mistake") vs new (expected points by rating) classifications.
import fs from 'node:fs';
import { buildGame, classifyPly, winPct, openingFromEco, uciOf } from '../../extension/analysis.js';
const games = JSON.parse(fs.readFileSync('all.json'));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^evals-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const KEYS = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];
function oldCls(move, before, after, ply, book) { // the v0.6 rules, minus brilliant/great (unchanged logic)
  const best = before[0], wb = winPct(best), wp = 100 - winPct(after[0]), isBest = uciOf(move) === best.pv?.[0], loss = isBest ? 0 : Math.max(0, wb - wp) / 100;
  if (ply < book) return 'book'; if (isBest) return 'best'; if (loss < 0.02) return 'excellent'; if (loss < 0.05) return 'good'; if (loss < 0.10) return 'inaccuracy';
  if (wb >= 65 && wp >= 40) return 'miss'; return loss < 0.20 ? 'mistake' : 'blunder';
}
const B = [[0, 600], [600, 1000], [1000, 1400], [1400, 1800], [1800, 2200], [2200, 4000]];
const tally = B.map(() => ({ old: {}, neu: {}, n: 0, changed: 0, games: 0 }));
for (const g of games) {
  const e = ev[g.url.split('/').pop()]; if (!e) continue;
  const mv = buildGame({ tcn: g.tcn, setup: g.initial_setup }).moves, book = openingFromEco(g.eco).plies;
  const bi = B.findIndex(([a, b]) => (g.white.rating + g.black.rating) / 2 >= a && (g.white.rating + g.black.rating) / 2 < b), t = tally[bi]; t.games++;
  mv.forEach((m, k) => {
    const r = classifyPly(m, e[k], e[k + 1], k, book, g[m.color === 'w' ? 'white' : 'black'].rating, e[k - 1]).cls;
    let o = oldCls(m, e[k], e[k + 1], k, book); if (r === 'brilliant' || r === 'great') o = r;
    t.old[o] = (t.old[o] || 0) + 1; t.neu[r] = (t.neu[r] || 0) + 1; t.n++; if (o !== r) t.changed++;
  });
}
for (const [i, [a, b]] of B.entries()) {
  const t = tally[i]; if (!t.n) continue;
  const per = (o, k) => ((o[k] || 0) / (t.games * 2)).toFixed(1);
  console.log(`${a}-${b} (${t.games} partite): cambiano ${(100 * t.changed / t.n).toFixed(1)}% delle mosse. Per giocatore e partita, vecchio → nuovo:`);
  console.log('   ' + ['excellent', 'good', 'inaccuracy', 'mistake', 'miss', 'blunder'].map(k => `${k} ${per(t.old, k)}→${per(t.neu, k)}`).join(' · '));
}
