// Puzzles from the player's own mistakes, scheduled with a Leitner box (spaced repetition).
import { Chessground } from './lib/chessground.js';
import { Chess } from './lib/chess.js';
import { Engine } from './engine.js';
import { store } from './store.js';
import { applyTheme, BRUSHES } from './prefs.js';
import { icon } from './icons.js';
import { MOTIFS, PHASES, winPct, uciOf, pvSan } from './analysis.js';
import { playMove, play } from './sounds.js';

const DAYS = [0, 1, 3, 7, 14, 30, 60]; // review interval per box
const NEW_PER_DAY = 25;
const $ = id => document.getElementById(id);
applyTheme();

const all = Object.keys(localStorage).filter(k => k.startsWith('puz:')).flatMap(k => store.get(k) || []);
const srs = store.get('srs') || {};
const params = new URLSearchParams(location.search);
let motif = params.get('motif') || 'all', queue = [], cur = null, step = 0, failed = false, engine;

function buildQueue() {
  const now = Date.now(), today = new Date().toDateString();
  const pool = all.filter(p => motif === 'all' || p.motif === motif);
  const due = pool.filter(p => srs[p.id] && srs[p.id].due <= now).sort((a, b) => srs[a.id].due - srs[b.id].due);
  const newToday = Object.values(srs).filter(s => s.first === today).length;
  const fresh = pool.filter(p => !srs[p.id]).slice(0, Math.max(0, NEW_PER_DAY - newToday));
  queue = [...due, ...fresh];
}

function grade(ok) {
  const s = srs[cur.id] ?? { box: 0, seen: 0, ok: 0, first: new Date().toDateString() };
  s.seen++;
  if (ok) { s.ok++; s.box = Math.min(DAYS.length - 1, s.box + 1); } else s.box = 0;
  s.due = Date.now() + DAYS[s.box] * 86400000 + (ok ? 0 : 10 * 60000); // a miss comes back in 10 minutes
  srs[cur.id] = s;
  store.set('srs', srs);
}

const cg = Chessground($('board'), { drawable: { brushes: BRUSHES },
  coordinates: true, animation: { duration: 180 }, premovable: { enabled: false },
  movable: { free: false, showDests: true, events: { after: onMove } },
});
const turnOf = fen => (fen.split(' ')[1] === 'w' ? 'white' : 'black');
function setBoard(fen, lastMove) {
  const c = new Chess(fen), dests = new Map();
  for (const m of c.moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) || []), m.to]);
  cg.set({ fen, lastMove, check: c.inCheck(), turnColor: turnOf(fen), movable: { color: turnOf(fen), dests } });
  cg.setAutoShapes([]);
}

function render(msg = '', tone = '') {
  const done = Object.values(srs).filter(s => s.seen).length, okPct = done ? Math.round((100 * Object.values(srs).reduce((a, s) => a + s.ok, 0)) / Object.values(srs).reduce((a, s) => a + s.seen, 0)) : 0;
  const counts = Object.fromEntries(Object.keys(MOTIFS).map(k => [k, all.filter(p => p.motif === k).length]));
  $('body').innerHTML =
    `<label style="display:grid;gap:6px;font-weight:700;color:var(--ink-2);font-size:13px">Allenati su<select id="motif"><option value="all">Tutti gli errori (${all.length})</option>` +
    Object.entries(MOTIFS).map(([k, l]) => `<option value="${k}"${motif === k ? ' selected' : ''}>${l} (${counts[k]})</option>`).join('') + `</select></label>` +
    (cur ? `<div class="coach"><div class="face">♞</div><div class="bubble">` +
      (msg || `<b>Tocca al ${cur.fen.split(' ')[1] === 'w' ? 'Bianco' : 'Nero'}.</b> Trova la mossa migliore.<br><span style="color:#666">Nella partita hai giocato <b>${cur.played}</b> ${icon(cur.cls, 16)} · ${PHASES[cur.phase]}</span>`) +
      `</div></div>` : `<div class="empty">${all.length ? 'Per oggi hai finito! 🎉 Torna domani per i ripassi.' : 'Ancora nessun puzzle: analizza qualche tua partita (Analisi partita o Statisticheights → Analizza) e qui compariranno i tuoi errori da ripassare.'}</div>`) +
    `<div class="tiles"><div class="tile"><div class="l">In coda oggi</div><div class="v">${queue.length}</div></div>` +
    `<div class="tile"><div class="l">Successo</div><div class="v">${done ? okPct + '%' : '–'}</div><div class="s">${done} puzzle visti</div></div></div>` +
    `<div class="muted" style="font-size:12px">Ripetizione a intervalli: un puzzle risolto torna dopo 1, 3, 7, 14, 30, 60 giorni; uno sbagliato torna subito.</div>`;
  if (tone) $('body').querySelector('.bubble')?.style.setProperty('border-left', `5px solid ${tone}`);
  $('motif').onchange = ev => { motif = ev.target.value; history.replaceState(null, '', '?motif=' + motif); buildQueue(); next(); };
  $('foot').innerHTML = cur
    ? `<div class="nav" style="grid-template-columns:1fr 1fr 1fr"><button class="btn" id="hint">💡 Suggerimento</button><button class="btn" id="sol">Soluzione</button><button class="btn primary" id="next">Prossimo ›</button></div>`
    : '';
  if (!cur) return;
  $('hint').onclick = () => { failed = true; cg.setAutoShapes([{ orig: cur.sol[step].slice(0, 2), brush: 'yellow' }]); };
  $('sol').onclick = () => {
    if (!failed) grade(false);
    failed = true;
    const line = pvSan(cur.fen, cur.sol, 3).join(' ');
    cg.setAutoShapes([{ orig: cur.sol[step].slice(0, 2), dest: cur.sol[step].slice(2, 4), brush: 'green' }]);
    render(`La soluzione era <b>${line}</b>.`, '#e0473d');
  };
  $('next').onclick = next;
}

function next() {
  cur = queue.shift() ?? null; step = 0; failed = false;
  if (cur) {
    cg.set({ orientation: turnOf(cur.fen) });
    setBoard(cur.fen);
  }
  render();
}

async function onMove(orig, dest) {
  const c = new Chess(stepFen());
  let m;
  try { m = c.move({ from: orig, to: dest, promotion: 'q' }); } catch { return setBoard(stepFen()); }
  playMove(m, c.isGameOver());
  const want = cur.sol[step];
  let ok = uciOf(m) === want;
  if (!ok) { // another move can be just as good: ask the engine
    render('Controllo la tua mossa…');
    engine ??= new Engine(1);
    try {
      await engine.ready;
      const best = (await engine.analyze(stepFen(), 12))[0], mine = (await engine.analyze(c.fen(), 12))[0];
      ok = winPct(best) - (100 - winPct(mine)) <= 3;
    } catch { /* engine unavailable: exact match only */ }
  }
  if (!ok) {
    if (!failed) grade(false);
    failed = true;
    setBoard(stepFen());
    return render(`<b>${m.san}</b> non è la mossa giusta. Riprova, oppure chiedi un suggerimento.`, '#e0473d');
  }
  // Forcing first move with a known continuation: play the reply and ask for the follow-up.
  if (step === 0 && cur.sol[2] && /[+x#]/.test(m.san) && uciOf(m) === want) {
    const reply = new Chess(c.fen()).move({ from: cur.sol[1].slice(0, 2), to: cur.sol[1].slice(2, 4), promotion: cur.sol[1][4] });
    step = 2;
    cur.stepFen = reply.after;
    setTimeout(() => { setBoard(reply.after, [reply.from, reply.to]); playMove(reply); }, 300);
    return render(`<b>${m.san}</b>, bene! L’avversario risponde <b>${reply.san}</b>: e ora?`, '#34b38a');
  }
  setBoard(c.fen(), [m.from, m.to]);
  cg.set({ movable: { color: undefined } });
  if (!failed) grade(true);
  setTimeout(() => play('end'), 150); // solved
  render(`${icon('best', 18)} <b>${m.san}</b> — ${failed ? 'giusto, ma con aiuto: lo ripasserai presto.' : 'esatto!'}`, '#34b38a');
}
const stepFen = () => (step ? cur.stepFen : cur.fen);

buildQueue();
next();
