// Evals (MultiPV 2, depth 14) for every position of the collected games, with the extension's own Stockfish build.
// Usage: node analyse-bril.mjs <shard> <shards> <chessigma-brilliant-benchmark.json>
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { buildGame, terminalLines } from '../../extension/analysis.js';
const [shard, shards] = process.argv.slice(2).map(Number);
const games = JSON.parse(fs.readFileSync(process.argv[4] || 'chessigma-brilliant-benchmark.json')), file = `bril-${shard}.json`;
const out = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file)) : {};
const sf = spawn('node', ['stockfish.cjs']);
let buf = '', res, lines;
sf.stdout.on('data', d => {
  buf += d; let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const l = buf.slice(0, i); buf = buf.slice(i + 1);
    const m = l.match(/^info .*\bmultipv (\d+) score (cp|mate) (-?\d+).*? pv (.+)/);
    if (m) lines[m[1] - 1] = { [m[2]]: +m[3], pv: m[4].split(' ').slice(0, 6) };
    else if (l.startsWith('bestmove') && res) { const r = res; res = null; r(lines.filter(Boolean).length ? lines.filter(Boolean) : [{ cp: 0, pv: [] }]); }
  }
});
const send = c => sf.stdin.write(c + '\n');
const go = fen => new Promise(r => { res = r; lines = []; send('position fen ' + fen); send('go depth 14'); });
send('uci'); send('setoption name MultiPV value 2'); send('setoption name Hash value 32');
for (const [i, g] of games.entries()) {
  const id = String(i);
  if (i % shards !== shard || out[id]) continue;
  const gm = buildGame({ pgn: g.pgn }), fens = [gm.start, ...gm.moves.map(m => m.after)], ev = [];
  for (const f of fens) ev.push(terminalLines(f) ?? await go(f));
  out[id] = ev;
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(shard, Object.keys(out).length);
}
send('quit'); process.exit(0);
