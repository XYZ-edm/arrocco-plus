// Stockfish in a Web Worker: WASM build first, pure-JS (asm.js) build as fallback when WASM can't start
// (Safari extensions: MIME/CSP quirks). Start-up errors are kept so the page can show them.
const lib = new URL('./lib/', import.meta.url).href;

function boot(url, ms) {
  return new Promise((resolve, reject) => {
    let w;
    try { w = new Worker(url); } catch (e) { return reject(e); }
    const fail = msg => { clearTimeout(t); w.terminate(); reject(new Error(msg)); };
    const t = setTimeout(() => fail(`nessuna risposta in ${ms / 1000}s`), ms);
    w.onerror = e => { e.preventDefault?.(); fail(e.message || 'errore nel worker'); };
    w.onmessage = ({ data }) => {
      if (data !== 'uciok') return;
      clearTimeout(t);
      w.onerror = null;
      resolve(w);
    };
    w.postMessage('uci');
  });
}

export class Engine {
  constructor(multipv = 2) {
    this.kind = null;
    this.errors = [];
    // The wasm URL is passed in the hash: the loader would otherwise derive it from location.origin.
    this.ready = boot(lib + 'stockfish.js#' + encodeURIComponent(lib + 'stockfish.wasm'), 30000)
      .then(w => ((this.kind = 'wasm'), w))
      .catch(e => {
        this.errors.push('WASM: ' + e.message);
        return boot(lib + 'stockfish-asm.js', 40000).then(w => ((this.kind = 'asm'), w));
      })
      .catch(e => { this.errors.push('JS: ' + e.message); throw new Error(this.errors.join(' · ')); })
      .then(w => { w.postMessage('setoption name MultiPV value ' + multipv); this.w = w; return w; });
    this.q = this.ready;
  }
  stop() { this.w?.postMessage('stop'); }
  terminate() { this.ready.then(w => w.terminate(), () => {}); }
  // One search at a time; resolves with [{cp|mate, pv}] per MultiPV line, side-to-move perspective.
  analyze(fen, depth) {
    return (this.q = this.q.then(() => new Promise(done => {
      const lines = [];
      this.w.onmessage = ({ data }) => {
        if (typeof data !== 'string') return;
        const m = data.match(/^info .*\bmultipv (\d+) score (cp|mate) (-?\d+).*? pv (.+)/);
        if (m) lines[m[1] - 1] = { [m[2]]: +m[3], pv: m[4].split(' ') };
        else if (data.startsWith('bestmove')) done(lines.length ? lines.filter(Boolean) : [{ cp: 0, pv: [] }]);
      };
      this.w.postMessage('position fen ' + fen);
      this.w.postMessage('go depth ' + depth);
    })));
  }
}
