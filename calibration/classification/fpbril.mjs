import fs from 'node:fs';
import { buildGame, classifyPly, openingFromEco } from '../../extension/analysis.js';
import { Chess } from '../../extension/lib/chess.js';
const D = JSON.parse(fs.readFileSync(process.argv[2]));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^bril-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const hdr = (pgn, k) => pgn.match(new RegExp(`\\[${k} "([^"]*)"`))?.[1];
const out = [];
D.forEach((g, i) => { const e = ev[i], mv = buildGame({ pgn: g.pgn }).moves, book = openingFromEco(hdr(g.pgn, 'ECOUrl') || '').plies;
  mv.forEach((m, k) => { const r = classifyPly(m, e[k], e[k + 1], k, book, 1500, e[k - 1]); if (r.cls !== 'brilliant') return;
    const lab = k === g.ply - 1, reply = e[k + 1][0].pv?.[0], c = new Chess(m.after); let rs = ''; try { rs = c.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply[4] }).san; } catch {}
    const legal = new Chess(m.before).moves().length;
    out.push(`${lab ? 'OK ' : 'FP '} g${i} ${m.before.split(' ')[5]}${m.color === 'w' ? '.' : '...'}${m.san}  risposta ${rs}  pv ${(e[k + 1][0].pv || []).slice(0, 4).join(' ')}  win ${Math.round(r.winPlayed)} legali ${legal}${m.captured ? ' cattura ' + m.captured : ''}`); }); });
console.log(out.filter(x => x.startsWith('FP')).slice(0, 34).join('\n'));
