// Search brilliant-rule variants against chess.com's labels (Chessigma benchmark). Half the games tune, half test.
import fs from 'node:fs';
import { Chess } from '../../extension/lib/chess.js';
import { buildGame, openingFromEco, winPct, uciOf } from '../../extension/analysis.js';
const D = JSON.parse(fs.readFileSync(process.argv[2]));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^bril-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const mat = (fen, c) => { let s = 0; for (const ch of fen.split(' ')[0]) { const v = VAL[ch.toLowerCase()]; if (v != null) s += (ch === ch.toUpperCase()) === (c === 'w') ? v : -v; } return s; };
const hanging = (fen, color, min) => { const c = new Chess(fen), opp = color === 'w' ? 'b' : 'w', out = new Map();
  for (const row of c.board()) for (const p of row) { if (!p || p.color !== color || VAL[p.type] < min) continue; const att = c.attackers(p.square, opp); if (!att.length) continue;
    const cheap = Math.min(...att.map(s => VAL[c.get(s).type] || 100)); if (cheap < VAL[p.type] || !c.attackers(p.square, color).length) out.set(p.square, VAL[p.type]); } return out; };
// Static exchange: material the opponent nets by starting captures on sq (0 if they shouldn't take). No x-rays.
const see = (fen, sq, color) => { const c = new Chess(fen), opp = color === 'w' ? 'b' : 'w', p = c.get(sq); if (!p) return 0;
  const A = c.attackers(sq, opp).map(s => VAL[c.get(s).type] || 100).sort((a, b) => a - b), B = c.attackers(sq, color).map(s => VAL[c.get(s).type] || 100).sort((a, b) => a - b);
  if (!A.length) return 0; const gain = [VAL[p.type]]; let occ = A[0], ai = 1, bi = 0, ours = true;
  for (;;) { const L = ours ? B : A, j = ours ? bi : ai; if (j >= L.length) break; gain.push(occ - gain.at(-1)); occ = L[j]; ours ? bi++ : ai++; ours = !ours; }
  for (let d = gain.length - 1; d > 0; d--) gain[d - 1] = -Math.max(-gain[d - 1], gain[d]); return Math.max(0, gain[0]); };
const seeSac = (m) => { const got = VAL[m.captured] ?? 0, c = new Chess(m.after); let worst = 0;
  for (const row of c.board()) for (const p of row) { if (!p || p.color !== m.color || p.type === 'k') continue;
    const now = see(m.after, p.square, m.color), was = p.square === m.to ? 0 : see(m.before, p.square, m.color); worst = Math.max(worst, now - was); }
  return worst - got; };
const traj = (m, pv) => { const c = new Chess(m.after), base = mat(m.before, m.color), out = []; for (const u of pv.slice(0, 4)) { try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; } out.push(mat(c.fen(), m.color) - base); } return out; };
const hdr = (pgn, k) => pgn.match(new RegExp(`\\[${k} "([^"]*)"`))?.[1];
// precompute per-move features
const rows = [];
D.forEach((g, i) => { const e = ev[i]; if (!e) return; const mv = buildGame({ pgn: g.pgn }).moves, book = openingFromEco(hdr(g.pgn, 'ECOUrl') || '').plies;
  mv.forEach((m, k) => { if (k < book) return; const b = e[k][0], wb = winPct(b), wp = 100 - winPct(e[k + 1][0]), alt = e[k][1] ? winPct(e[k][1]) : wb, best = uciOf(m) === b.pv?.[0];
    const got = VAL[m.captured] ?? 0, hb = hanging(m.before, m.color, 3), ha = hanging(m.after, m.color, 3);
    const newHang = [...ha].some(([sq, v]) => !hb.has(sq) && v > got), t = traj(m, e[k + 1][0].pv || []);
    rows.push({ i, wb, label: k === g.ply - 1, seeLoss: seeSac(m), legal: new Chess(m.before).moves().length, drop: best ? 0 : wb - wp, wp, alt, newHang, t2: t[1] ?? t.at(-1) ?? 0, t1: t[0] ?? 0, tmin: Math.min(0, ...t.filter((_, j) => j % 2 === 1)), check: m.san.includes('+') }); }); });
const sacs = { cur: r => r.newHang || r.t2 <= -2, hang: r => r.newHang,
  see2: r => r.seeLoss >= 2, see3: r => r.seeLoss >= 3, see2pv: r => r.seeLoss >= 2 || r.t2 <= -2, see2f: r => r.seeLoss >= 2 && r.legal > 3, see2pvf: r => (r.seeLoss >= 2 || r.t2 <= -2) && r.legal > 3,
  see1f: r => r.seeLoss >= 1 && r.legal > 3 };
const score = (rs, f) => { let tp = 0, fp = 0, n = 0, pos = 0; for (const r of rs) { n++; if (r.label) pos++; if (f(r)) r.label ? tp++ : fp++; } return { rec: tp / pos, fpk: 1000 * fp / n, tp, fp }; };
const A = rows.filter(r => r.i % 2 === 0), B = rows.filter(r => r.i % 2 === 1), res = [];
for (const [sn, sac] of Object.entries(sacs)) for (const tol of [2, 3, 5, 8]) for (const minW of [40, 45, 50]) for (const maxA of [95, 98, 101]) {
  const f = r => r.drop <= tol && r.wp >= minW && r.alt < maxA && sac(r);
  res.push({ sn, tol, minW, maxA, a: score(A, f), b: score(B, f), all: score(rows, f) }); }
console.log('moves after book', rows.length, 'labels', rows.filter(r => r.label).length);
const cur = res.find(x => x.sn === 'cur' && x.tol === 2 && x.minW === 50 && x.maxA === 95);
const fmt = x => `${x.sn} tol${x.tol} min${x.minW} alt<${x.maxA}: tune rec ${(100 * x.a.rec).toFixed(0)}% fp ${x.a.fpk.toFixed(1)}‰ | test rec ${(100 * x.b.rec).toFixed(0)}% fp ${x.b.fpk.toFixed(1)}‰`;
console.log('ATTUALE', fmt(cur));
// best by F-like objective on the tuning half: recall minus fp per mille / 10
for (const lam of [0.05, 0.1, 0.2]) { const b = res.sort((x, y) => (y.a.rec - lam * y.a.fpk) - (x.a.rec - lam * x.a.fpk))[0]; console.log(`lambda ${lam}:`, fmt(b)); }
console.log('--- per regola (tutte le 100 partite), migliori soglie:');
for (const sn of Object.keys(sacs)) { const xs = res.filter(x => x.sn === sn).sort((x, y) => (y.all.rec - 0.1 * y.all.fpk) - (x.all.rec - 0.1 * x.all.fpk)).slice(0, 2); for (const x of xs) console.log(`  ${sn} tol${x.tol} min${x.minW} alt<${x.maxA}: rec ${(100 * x.all.rec).toFixed(0)}% fp ${x.all.fpk.toFixed(1)}‰`); }
const lab = rows.filter(r => r.label); console.log('etichette: seeLoss>=2', lab.filter(r => r.seeLoss >= 2).length, 'newHang', lab.filter(r => r.newHang).length, 't2<=-2', lab.filter(r => r.t2 <= -2).length, 'tmin<=-2', lab.filter(r => r.tmin <= -2).length, 'any', lab.filter(r => r.seeLoss >= 2 || r.newHang || r.tmin <= -2).length);
const non = rows.filter(r => !r.label); console.log('non etichettate: seeLoss>=2', non.filter(r => r.seeLoss >= 2).length, 'newHang', non.filter(r => r.newHang).length, 't2<=-2', non.filter(r => r.t2 <= -2).length, 'su', non.length);
// candidate pool: any sacrifice signal, move near-best; compare feature distributions labels vs others
const pool = rows.filter(r => (r.seeLoss >= 2 || r.newHang || r.tmin <= -2) && r.drop <= 8);
const q = (xs, f) => { const v = xs.map(f).sort((a, b) => a - b); return [0.1, 0.25, 0.5, 0.75, 0.9].map(p => Math.round(v[Math.floor(p * (v.length - 1))])).join('/'); };
for (const [name, f] of [['wp (win dopo)', r => r.wp], ['alt (2a linea)', r => r.alt], ['gap best-2a', r => r.wb - r.alt], ['drop', r => r.drop], ['legali', r => r.legal], ['seeLoss', r => r.seeLoss], ['wb (prima)', r => r.wb]])
  console.log(`${name}: etichette ${q(pool.filter(r => r.label), f)}  | altre ${q(pool.filter(r => !r.label), f)}  (percentili 10/25/50/75/90)`);
console.log('pool', pool.filter(r => r.label).length, 'etichette,', pool.filter(r => !r.label).length, 'altre');
console.log('--- con "mossa necessaria" (distacco dalla 2a linea) e "non forzata" (mosse legali):');
const res2 = [];
for (const [sn, sac] of Object.entries({ hang: sacs.hang, see2: sacs.see2, any: r => r.seeLoss >= 2 || r.newHang || r.tmin <= -2, cur: sacs.cur }))
  for (const tol of [2, 3, 5]) for (const minW of [40, 45, 50]) for (const maxA of [90, 95, 101]) for (const gap of [0, 1, 2, 3, 5]) for (const leg of [0, 6, 12]) {
    const f = r => r.drop <= tol && r.wp >= minW && r.alt < maxA && (r.wb - r.alt >= gap) && r.legal >= leg && sac(r);
    res2.push({ sn, tol, minW, maxA, gap, leg, a: score(A, f), b: score(B, f), all: score(rows, f) }); }
const f2 = x => `${x.sn} tol${x.tol} min${x.minW} alt<${x.maxA} gap>=${x.gap} legali>=${x.leg}: tune rec ${(100 * x.a.rec).toFixed(0)}% fp ${x.a.fpk.toFixed(1)}‰ | test rec ${(100 * x.b.rec).toFixed(0)}% fp ${x.b.fpk.toFixed(1)}‰ | tutte rec ${(100 * x.all.rec).toFixed(0)}% fp ${x.all.fpk.toFixed(1)}‰`;
for (const lam of [0.05, 0.1, 0.2, 0.4]) { const b = res2.sort((x, y) => (y.a.rec - lam * y.a.fpk) - (x.a.rec - lam * x.a.fpk))[0]; console.log(`lambda ${lam}:`, f2(b)); }
