// Play against a Maia-3 network fine-tuned on your own games (see clone/train_clone.py). Runs fully in the browser.
// It keeps learning: every game you play here is sent to the local helper (clone/helper.py, port 11436), which
// retrains the network on it; meanwhile a "memory" of the moves you actually played in each position is blended in.
import { Chessground } from './lib/chessground.js';
import { Chess } from './lib/chess.js';
import { applyTheme, BRUSHES } from './prefs.js';
import { esc } from './charts.js';
import { store } from './store.js';
import { fetchGames } from './data.js';
import { decodeTCN } from './analysis.js';
import { playMove, play } from './sounds.js';

const HELPER = 'http://127.0.0.1:11436';
const MEMORY_K = 2; // weight of the network vs the memory (measured on one player's newest games: base Maia 55.2% -> 56.2% with it)

const $ = id => document.getElementById(id);
applyTheme();

let meta = null, game = new Chess(), fens = [game.fen()], you = 'white', pending = 0, last = [], temp = 1, helper = null, gameId = Date.now();
// mine: plies chosen by you (your moves + the clone's moves you picked) = training data; asking: the clone waits for your pick
let mine = new Set(), asking = null, resigned = false, ask = store.get('clone:ask') || 'unsure', flipped = false, epoch = 0;
const orient = () => (flipped ? (you === 'white' ? 'black' : 'white') : you);
const over = () => resigned || game.isGameOver();
const memory = new Map(); // position (FEN without move counters) -> Map(uci -> times you played it)
const worker = new Worker(new URL('./lib/maia3/worker.js', import.meta.url), { type: 'module' });
const waiting = new Map();
worker.onmessage = ({ data }) => { waiting.get(data.id)?.(data); waiting.delete(data.id); };
const think = (fensNow, legal, elo) => new Promise(done => {
  const id = ++pending;
  waiting.set(id, done);
  worker.postMessage({ type: 'analyse', id, fens: fensNow, legal, selfElo: elo, oppoElo: elo });
});

const cg = Chessground($('board'), { drawable: { brushes: BRUSHES }, coordinates: true, animation: { duration: 200 }, premovable: { enabled: false }, movable: { free: false, showDests: true, events: { after: onMove } } });
function sync(lastMove) {
  const dests = new Map(), turn = game.turn() === 'w' ? 'white' : 'black';
  for (const m of game.moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) || []), m.to]);
  cg.set({ fen: game.fen(), lastMove, check: game.inCheck(), turnColor: turn, orientation: orient(), movable: { color: over() || (turn !== you && !asking) ? undefined : turn, dests } });
}

// ---------- memory of your own moves ----------
const posKey = fen => fen.split(' ').slice(0, 4).join(' ');
function remember(fen, uci) {
  const m = memory.get(posKey(fen)) ?? new Map();
  m.set(uci, (m.get(uci) || 0) + 1);
  memory.set(posKey(fen), m);
}
const saved = () => store.get('clonegames:' + meta.user) || [];
const learnt = new Set(); // ids of games vs the clone already in memory
function rememberGame(g) {
  if (learnt.has(g.id)) return;
  learnt.add(g.id);
  const c = new Chess();
  const pick = g.mine ? new Set(g.mine) : null;
  for (const [ply, u] of g.uci.entries()) { if (pick ? pick.has(ply) : (c.turn() === 'w') === (g.you === 'white')) remember(c.fen(), u); try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; } }
}
async function buildMemory() {
  saved().forEach(rememberGame);
  try {
    for (const g of await fetchGames(meta.user, 'all')) {
      if (g.time_class === 'daily') continue;
      const c = new Chess(g.initial_setup || undefined), me = g.white.username.toLowerCase() === meta.user ? 'w' : 'b';
      for (const mv of decodeTCN(g.tcn)) { const fen = c.fen(); let m; try { m = c.move(mv); } catch { break; } if (m.color === me) remember(fen, m.from + m.to + (m.promotion || '')); }
    }
  } catch { /* offline: memory from the games played here only */ }
  render();
}

// ---------- recording games for the helper ----------
function record() {
  const uci = game.history({ verbose: true }).map(m => m.from + m.to + (m.promotion || ''));
  if (uci.length < 10) return; // at least 5 moves of yours
  const g = { id: String(gameId), uci, you, mine: [...mine].filter(p => p < uci.length), rating: meta.elo, clone_elo: meta.elo, end: Math.floor(Date.now() / 1000), sent: false };
  const all = saved().filter(x => x.id !== g.id).concat(g).slice(-500);
  store.set('clonegames:' + meta.user, all);
  rememberGame(g); // usable right away, before any retraining
  sendPending();
}
async function sendPending() {
  const all = saved();
  for (const g of all.filter(x => !x.sent)) {
    try {
      const r = await fetch(HELPER + '/clone/games', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...g, user: meta.user }) });
      if (r.ok) g.sent = true;
    } catch { break; } // helper off: retried next time
  }
  store.set('clonegames:' + meta.user, all);
  refreshHelper();
}
async function refreshHelper() {
  try { helper = await (await fetch(HELPER + '/clone/status')).json(); } catch { helper = null; }
  if (helper?.meta && helper.meta.ts !== meta.ts) { // a retrained clone is ready: load it
    meta = { ...helper.meta };
    worker.postMessage({ type: 'load', weights: `${HELPER}/clone/weights?v=${meta.ts}` });
    players();
  }
  render();
  if (helper?.training) setTimeout(refreshHelper, 10000);
}
async function trainNow() {
  try { await fetch(HELPER + '/clone/train', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: meta.user }) }); } catch { /* shown by status */ }
  refreshHelper();
}
function learningBox() {
  if (!helper) return `<div class="muted" style="font-size:12px">Il servizio che fa imparare il clone non risponde: le tue partite qui vengono salvate e gli verranno inviate quando sarà attivo.</div>`;
  const m = helper.meta || meta, newOnes = helper.clone_new + helper.chesscom_new;
  const res = { migliorato: '✅ L’ultimo addestramento ha migliorato il clone.', invariato: 'L’ultimo addestramento non lo ha migliorato: resta il clone di prima (i dati restano e serviranno ai prossimi).', errore: '⚠️ L’ultimo addestramento è fallito.' }[helper.last] || '';
  return `<h4 style="margin:4px 0 0">🧠 Cosa ha imparato</h4>` +
    `<div class="muted" style="font-size:12px">Addestrato il ${new Date((m.ts || 0) * 1000).toLocaleDateString('it-IT')} su ${m.games} partite chess.com + ${m.clone_games || 0} contro di lui. ` +
    `Indovina il <b>${(100 * m.clone_acc).toFixed(1)}%</b> delle tue mosse più recenti (Maia-3 di base ${(100 * m.base_acc).toFixed(1)}%).<br>` +
    (helper.training ? '⏳ Si sta riaddestrando sulle tue nuove partite (1-2 minuti)…'
      : `${newOnes ? `${newOnes} ${newOnes > 1 ? 'partite nuove' : 'partita nuova'} da imparare (${helper.clone_new} qui, ${helper.chesscom_new} su chess.com). ` : 'Nessuna partita nuova da imparare. '}Si riaddestra da solo dopo ${helper.auto_after} partite nuove, quando il Mac è inattivo.`) +
    (res ? `<br>${res}` : '') + `</div>` +
    (helper.training || !newOnes ? '' : `<button class="btn small" id="trainNow">🧠 Impara adesso</button>`);
}

function players() {
  const bar = (name, sub) => `<div class="av">${name === 'Tu' ? '🙂' : '🤖'}</div><div><span class="nm">${esc(name)}</span><span class="rt">${sub}</span></div>`;
  const cl = bar('Clone di ' + (meta?.user ?? '?'), meta ? `(${meta.elo})` : ''), me = bar('Tu', '');
  $('ptop').innerHTML = flipped ? me : cl;
  $('pbot').innerHTML = flipped ? cl : me;
}

function render(msg = '') {
  if (!meta) {
    $('body').innerHTML = `<div class="empty">Il clone non è ancora stato addestrato.<br><br>Allenalo sulle tue partite chess.com con <code>clone/train_clone.py</code> (istruzioni nel README): impara a giocare come te.</div>`;
    $('foot').innerHTML = '';
    return;
  }
  const result = resigned ? 'Hai abbandonato: vince il clone.' : game.isCheckmate() ? (game.turn() === you[0] ? 'Il clone ha vinto per scacco matto.' : 'Hai vinto per scacco matto! 🎉') : game.isGameOver() ? 'Patta.' : '';
  const side = you === 'white' ? 'il Nero' : 'il Bianco';
  const question = asking && `${asking.always ? 'Che mossa giocheresti tu qui' : 'Sono indeciso: tu cosa giocheresti qui'} con ${side}?` +
    `<div class="acts">${asking.moves.map(m => `<button class="btn small" data-pick="${m.move}">${esc(m.san)}</button>`).join('')}</div>` +
    `<span style="color:#666;font-size:12px">Oppure muovi tu un pezzo di ${side} sulla scacchiera. La tua scelta insegna al clone.</span>`;
  $('body').innerHTML =
    `<div class="coach"><div class="face">🤖</div><div class="bubble">${result || question || msg || (game.turn() === you[0] ? 'Tocca a te.' : 'Il clone sta pensando…')}</div></div>` +
    `<div class="tiles"><div class="tile"><div class="l">Indovina le tue mosse</div><div class="v">${(100 * meta.clone_acc).toFixed(1)}%</div><div class="s">Maia-3 di base: ${(100 * meta.base_acc).toFixed(1)}%</div></div>` +
    `<div class="tile"><div class="l">Addestrato su</div><div class="v">${meta.games}</div><div class="s">partite · ${meta.trained}</div></div></div>` +
    (last.length && !asking ? `<h4 style="margin:4px 0 0">Cosa pensava di giocare</h4>${last.slice(0, 4).map(m => `<div class="hbar" style="grid-template-columns:70px 1fr 60px"><span><b>${esc(m.san)}</b></span><div class="track"><div class="fill" style="width:${100 * m.p}%"></div></div><span class="num">${(100 * m.p).toFixed(0)}%</span></div>`).join('')}` +
      (last.seen ? `<div class="muted" style="font-size:12px">📚 In questa posizione tu hai giocato: ${last.seen}</div>` : '') : '') +
    `<label style="display:grid;gap:4px;font-size:13px;color:var(--ink-2);font-weight:700">Chiedimi che mossa farei io<select id="ask">` +
      [['off', 'Mai: gioca da solo'], ['unsure', 'Quando è indeciso'], ['always', 'A ogni sua mossa']].map(([v, l]) => `<option value="${v}"${ask === v ? ' selected' : ''}>${l}</option>`).join('') + `</select></label>` +
    `<label style="display:grid;gap:4px;font-size:13px;color:var(--ink-2);font-weight:700">Stile del clone<select id="temp"><option value="0"${temp === 0 ? ' selected' : ''}>La tua mossa più tipica</option><option value="1"${temp === 1 ? ' selected' : ''}>Come te, con le tue variazioni</option></select></label>` +
    `<div class="muted" style="font-size:12px">Il clone non calcola le varianti come Stockfish: imita le scelte che faresti tu, errori compresi. Nelle posizioni che hai già giocato usa anche le mosse che hai fatto davvero (${memory.size} posizioni ricordate).</div>` +
    learningBox();
  $('temp').onchange = ev => (temp = +ev.target.value);
  $('ask').onchange = ev => store.set('clone:ask', (ask = ev.target.value));
  $('body').querySelectorAll('[data-pick]').forEach(b => (b.onclick = () => playClone(b.dataset.pick, true)));
  $('trainNow') && ($('trainNow').onclick = trainNow);
  const hist = game.history({ verbose: true }), playing = !over() && hist.length > 0, canUndo = playing && (hist.at(-1).color === you[0] || hist.length >= 2);
  $('foot').innerHTML = `<div class="nav" style="grid-template-columns:${playing ? '1fr 1fr 1fr' : '1fr'}"><button class="btn" id="flip" title="Gira la scacchiera (f)">⇅ Gira</button>` +
    (playing ? `<button class="btn" id="undo"${canUndo ? '' : ' disabled'} title="Ritira la tua ultima mossa (z)">↩ Ritira</button><button class="btn" id="resign">🏳 Abbandona</button>` : '') + `</div>` +
    `<div class="nav" style="grid-template-columns:1fr 1fr 1fr"><button class="btn" id="white">Nuova col Bianco</button><button class="btn" id="black">Nuova col Nero</button><button class="btn" id="review"${game.history().length ? '' : ' disabled'}>★ Analizza</button></div>`;
  $('flip').onclick = flip;
  $('undo') && ($('undo').onclick = undo);
  $('resign') && ($('resign').onclick = () => { if (confirm('Vuoi abbandonare la partita?')) { resigned = true; asking = null; epoch++; record(); sync(); render(); } });
  $('white').onclick = () => newGame('white');
  $('black').onclick = () => newGame('black');
  $('review').onclick = () => { const pgn = game.pgn(); open('review.html#' + encodeURIComponent(JSON.stringify({ pgn, white: you === 'white' ? 'Tu' : 'Clone', black: you === 'black' ? 'Tu' : 'Clone' }))); };
}

function flip() { flipped = !flipped; players(); sync(game.history({ verbose: true }).at(-1) && [game.history({ verbose: true }).at(-1).from, game.history({ verbose: true }).at(-1).to]); }

// Take back your last move (and the clone's reply, if it already answered). Taken-back moves are not recorded or learnt.
function undo() {
  const hist = game.history({ verbose: true });
  if (over() || !hist.length) return;
  const n = hist.at(-1).color === you[0] ? 1 : 2;
  if (n > hist.length) return;
  for (let i = 0; i < n; i++) { game.undo(); fens.pop(); }
  for (const p of [...mine]) if (p >= game.history().length) mine.delete(p);
  epoch++; asking = null; last = [];
  const h = game.history({ verbose: true }).at(-1);
  sync(h && [h.from, h.to]);
  render('Mossa ritirata. Tocca a te.');
}

function newGame(color) {
  record();
  epoch++;
  you = color; game = new Chess(); fens = [game.fen()]; last = []; gameId = Date.now(); mine = new Set(); asking = null; resigned = false; flipped = false;
  players(); sync(); render(); play('start');
  if (you === 'black') cloneMove();
}

async function cloneMove() {
  if (over()) return render();
  render();
  const id = epoch;
  const res = await think(fens.slice(-8), game.moves({ verbose: true }).map(m => m.from + m.to + (m.promotion || '')), meta.elo);
  if (id !== epoch || over()) return; // new game, resigned or move taken back while it was thinking
  if (res.type === 'error') return render('Errore del clone: ' + esc(res.error));
  // Memory: in a position you have played before, mix in what you actually played: p = (times + K·p_net) / (n + K).
  const seen = memory.get(posKey(game.fen())), n = seen ? [...seen.values()].reduce((a, b) => a + b, 0) : 0;
  const moves = (n ? res.moves.map(m => ({ ...m, p: ((seen.get(m.move) || 0) + MEMORY_K * m.p) / (n + MEMORY_K) })) : res.moves).sort((a, b) => b.p - a.p);
  // ponytail: temperature 1 = sample from the policy (human-like variety), 0 = most likely move
  let pick = moves[0].move;
  if (temp) { let r = Math.random(); for (const m of moves) { r -= m.p; if (r <= 0) { pick = m.move; break; } } }
  const san = u => { try { return new Chess(game.fen()).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch { return u; } };
  last = moves.slice(0, 4).map(m => ({ ...m, san: san(m.move) }));
  last.seen = n ? [...seen].sort((a, b) => b[1] - a[1]).map(([u, k]) => `${esc(san(u))} ${k} ${k > 1 ? 'volte' : 'volta'}`).join(', ') : '';
  // Ask mode: show you 2-3 candidates (without the percentages, not to steer you). "Undecided" = no move above 45%
  // or the top two within 15 points.
  const options = moves.filter((m, i) => i < 3 && (i < 2 || m.p >= 0.05));
  if (ask === 'always' || (ask === 'unsure' && moves.length > 1 && (moves[0].p < 0.45 || moves[0].p - moves[1].p < 0.15))) {
    asking = { always: ask === 'always', moves: options.map(m => ({ ...m, san: san(m.move) })), all: moves };
    sync(); return render();
  }
  playClone(pick, false);
}

// A clone move: its own pick, or yours when it asked (then it is also training data, like your own moves).
function playClone(uci, yours) {
  let mv;
  try { mv = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return sync(); }
  playMove(mv, game.isGameOver());
  if (yours) {
    mine.add(game.history().length - 1);
    const p = asking.all.find(m => m.move === mv.from + mv.to + (mv.promotion || ''))?.p ?? 0;
    asking = null;
    render(`Hai scelto <b>${esc(mv.san)}</b>: ${p >= 0.01 ? `il clone le dava il ${Math.round(100 * p)}%` : 'il clone non ci aveva quasi pensato'}. Me lo ricorderò. Tocca a te.`);
  }
  fens.push(game.fen());
  sync([mv.from, mv.to]);
  if (!yours) render();
  if (game.isGameOver()) { record(); render(); }
}

function onMove(orig, dest) {
  if (asking) return playClone(orig + dest + (game.get(orig)?.type === 'p' && /[18]$/.test(dest) ? 'q' : ''), true); // picked on the board
  let mv;
  try { mv = game.move({ from: orig, to: dest, promotion: 'q' }); } catch { return sync(); }
  playMove(mv, game.isGameOver());
  mine.add(game.history().length - 1);
  fens.push(game.fen());
  sync([mv.from, mv.to]);
  if (game.isGameOver()) { record(); return render(); }
  setTimeout(cloneMove, 150);
}

// The helper's clone (retrained on your newest games) if it is running, else the one bundled with the extension.
(async () => {
  try { helper = await (await fetch(HELPER + '/clone/status')).json(); } catch { helper = null; }
  meta = helper?.meta ?? await fetch('clone/clone.json').then(r => (r.ok ? r.json() : null)).catch(() => null);
  if (meta) worker.postMessage({ type: 'load', weights: helper?.meta ? `${HELPER}/clone/weights?v=${meta.ts}` : new URL('clone/clone.int8.bin', location.href).href });
  players(); sync(); render();
  if (!meta) return;
  addEventListener('pagehide', record); // a game left halfway still teaches the clone
  sendPending();
  buildMemory();
})();
addEventListener('keydown', ev => {
  if (ev.target.closest('input, textarea, select') || ev.metaKey || ev.ctrlKey) return;
  if (ev.key === 'f') flip(); else if (ev.key === 'z') undo();
});
