// Our brilliant detector vs chess.com's labels (Chessigma benchmark: 100 games, one chess.com brilliant each).
import fs from 'node:fs';
import { buildGame, classifyPly, openingFromEco, winPct, uciOf } from '../../extension/analysis.js';
const D = JSON.parse(fs.readFileSync(process.argv[2]));
const ev = Object.assign({}, ...fs.readdirSync('.').filter(f => /^bril-\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(f))));
const hdr = (pgn, k) => pgn.match(new RegExp(`\\[${k} "([^"]*)"`))?.[1];
let games = 0, moves = 0, hit0 = 0, hit1 = 0, fp = 0; const miss = [];
D.forEach((g, i) => {
  const e = ev[i]; if (!e) return; games++;
  const mv = buildGame({ pgn: g.pgn }).moves, book = openingFromEco(hdr(g.pgn, 'ECOUrl') || '').plies;
  const elo = { w: +hdr(g.pgn, 'WhiteElo'), b: +hdr(g.pgn, 'BlackElo') };
  const br = new Set(mv.map((m, k) => classifyPly(m, e[k], e[k + 1], k, book, elo[m.color], e[k - 1]).cls === 'brilliant' ? k : -1).filter(k => k >= 0));
  moves += mv.length;
  if (br.has(g.ply)) hit0++;
  if (br.has(g.ply - 1)) hit1++;
  const k = g.ply - 1; // decided below which convention holds
  fp += [...br].filter(x => x !== k).length;
  if (!br.has(k) && mv[k]) {
    const m = mv[k], b = e[k][0], wb = winPct(b), wp = 100 - winPct(e[k + 1][0]), alt = e[k][1] ? winPct(e[k][1]) : wb;
    miss.push({ i, san: m.san, color: m.color, elo: elo[m.color], best: uciOf(m) === b.pv?.[0], drop: +(wb - wp).toFixed(1), winPlayed: +wp.toFixed(0), winAlt: +alt.toFixed(0), cap: m.captured || '' });
  }
});
console.log(`partite ${games}, mosse ${moves}; trovati col ply 0-based ${hit0}, 1-based ${hit1}; brillanti in più ${fp} (${(1000 * fp / moves).toFixed(1)} ogni 1000 mosse)`);
const why = { notBest: miss.filter(x => !x.best && x.drop > 2).length, losing: miss.filter(x => x.winPlayed < 50).length, alreadyWon: miss.filter(x => x.winAlt >= 95).length, noSac: miss.filter(x => !x.sac).length };
console.log('mancati', miss.length, 'motivi', why);
console.log(miss.slice(0, 40).map(x => JSON.stringify(x)).join('\n'));
