// Analyse calibration games with the same engine build as the extension; saves evals per position.
const init = require('./deps/node_modules/stockfish');
const fs = require('fs');
(async () => {
  const { buildGame, terminalLines } = await import(require('url').pathToFileURL(require('path').join(__dirname, '../extension/analysis.js')).href);
  const games = JSON.parse(fs.readFileSync(__dirname + '/calib-games.json'));
  const out = fs.existsSync(__dirname + '/calib-evals-' + process.argv[2] + '.json') ? JSON.parse(fs.readFileSync(__dirname + '/calib-evals-' + process.argv[2] + '.json')) : {};
  const e = await init('lite-single');
  let res, lines;
  e.listener = l => {
    const m = l.match(/^info .*\bmultipv (\d+) score (cp|mate) (-?\d+).*? pv (.+)/);
    if (m) lines[m[1] - 1] = { [m[2]]: +m[3], pv: m[4].split(' ').slice(0, 4) };
    else if (l.startsWith('bestmove')) res(lines.filter(Boolean).length ? lines.filter(Boolean) : [{ cp: 0, pv: [] }]);
  };
  const go = (fen, d) => new Promise(r => { res = r; lines = []; e.sendCommand('position fen ' + fen); e.sendCommand('go depth ' + d); });
  e.sendCommand('uci'); e.sendCommand('setoption name MultiPV value 2');
  for (const [i, g] of games.entries()) {
    const id = g.url.split('/').pop();
    if (out[id] || i % 4 !== +process.argv[2]) continue;
    const gm = buildGame({ tcn: g.tcn, setup: g.initial_setup });
    const fens = [gm.start, ...gm.moves.map(m => m.after)], ev = [];
    for (const f of fens) ev.push(terminalLines(f) ?? await go(f, 14));
    out[id] = ev;
    fs.writeFileSync(__dirname + '/calib-evals-' + process.argv[2] + '.json', JSON.stringify(out));
    console.log(i + 1, '/', games.length);
  }
  process.exit(0);
})();
