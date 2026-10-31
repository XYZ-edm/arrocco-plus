// Per player-game features for the "played like" rating (no feature may use the player's own rating).
import fs from 'node:fs';
import { buildGame, uciOf, winPct, gameAccuracy, moveAccuracy, estimateElo, openingFromEco } from '../../extension/analysis.js';
const games = JSON.parse(fs.readFileSync('all.json'));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^evals-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const accW = s => 50 + 50 * (2 / (1 + Math.exp(-0.0006 * Math.max(-1000, Math.min(1000, s.mate != null ? Math.sign(s.mate || -1) * 1000 : s.cp)))) - 1);
const cp = s => (s.mate != null ? (s.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, s.cp)));
const out = [];
for (const g of games) {
  const e = ev[g.url.split('/').pop()]; if (!e) continue;
  const mv = buildGame({ tcn: g.tcn, setup: g.initial_setup }).moves, book = openingFromEco(g.eco).plies;
  const side = c => { const acc = [], loss = [], cpl = []; mv.forEach((m, k) => { if (m.color !== c) return; const b = e[k][0], a = e[k + 1][0], best = uciOf(m) === b.pv?.[0];
      acc.push(moveAccuracy(best ? 0 : Math.max(0, accW(b) - (100 - accW(a)))));
      if (k >= book) { loss.push(best ? 0 : Math.max(0, winPct(b) - (100 - winPct(a)))); cpl.push(best ? 0 : Math.max(0, Math.min(1000, cp(b) + cp(a)))); } });
    return { acc: gameAccuracy(acc), n: acc.length, bl: loss.filter(x => x >= 20).length, mi: loss.filter(x => x >= 10 && x < 20).length, ina: loss.filter(x => x >= 5 && x < 10).length, acpl: cpl.length ? cpl.reduce((a, b) => a + b, 0) / cpl.length : 0, wl: loss.length ? loss.reduce((a, b) => a + b, 0) / loss.length : 0 }; };
  const w = side('w'), b = side('b');
  for (const [me, op, c] of [[w, b, 'white'], [b, w, 'black']]) {
    const oc = c === 'white' ? 'black' : 'white';
    out.push({ gi: out.length >> 1, rating: g[c].rating, opp: g[oc].rating, tc: g.time_class, cc: g.accuracies[c], cco: g.accuracies[oc], ...Object.fromEntries(Object.entries(me).map(([k, v]) => [k, v])), ...Object.fromEntries(Object.entries(op).map(([k, v]) => ['o_' + k, v])), cur: estimateElo(me.acc, g[oc].rating) });
  }
}
fs.writeFileSync('elo.json', JSON.stringify(out));
console.log(out.length, 'righe; MAE formula attuale', Math.round(out.reduce((s, r) => s + Math.abs(r.cur - r.rating), 0) / out.length));
