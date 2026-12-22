// Opening repertoire from the player's own games: explorer tree, weak spots, and a drill on "your" moves.
import { Chessground } from './lib/chessground.js';
import { Chess } from './lib/chess.js';
import { store } from './store.js';
import { applyTheme, BRUSHES } from './prefs.js';
import { navIcon } from './icons.js';
import { fetchGames } from './data.js';
import { decodeTCN, openingFromEco } from './analysis.js';
import { wdl, enableTips, C, esc } from './charts.js';

const DEPTH = 16;        // plies kept in the tree (8 moves)
const DRAW = new Set(['agreed', 'repetition', 'stalemated', 'insufficient', '50move', 'timevsinsufficient']);
const $ = id => document.getElementById(id);
applyTheme();
enableTips();

let games = [], tree = null, path = [], mode = 'explore', drill = null, loadId = 0;
const ROOT = new Chess().fen();

// node: { fen, n, w, d, l, book (games where this ply was still theory), kids: Map(san -> node) }
function buildTree() {
  const c = $('color').value, tc = $('tc').value, user = store.get('user');
  const root = { fen: ROOT, n: 0, w: 0, d: 0, l: 0, book: 0, kids: new Map() };
  for (const g of games) {
    const color = g.white.username.toLowerCase() === user ? 'w' : 'b';
    if (color !== c || (tc !== 'all' && g.time_class !== tc)) continue;
    const res = g[c === 'w' ? 'white' : 'black'].result, o = res === 'win' ? 'w' : DRAW.has(res) ? 'd' : 'l';
    const book = openingFromEco(g.eco).plies, ch = new Chess(g.initial_setup || undefined);
    let node = root;
    node.n++; node[o]++;
    for (const [i, mv] of decodeTCN(g.tcn).slice(0, DEPTH).entries()) {
      let m;
      try { m = ch.move(mv); } catch { break; }
      if (!node.kids.has(m.san)) node.kids.set(m.san, { fen: m.after, uci: m.from + m.to, ply: i + 1, n: 0, w: 0, d: 0, l: 0, book: 0, kids: new Map() });
      node = node.kids.get(m.san);
      node.n++; node[o]++;
      if (i < book) node.book++;
    }
  }
  return root;
}

const score = n => (n.n ? (100 * (n.w + n.d / 2)) / n.n : 0);
const nodeAt = p => p.reduce((n, san) => n?.kids.get(san), tree);
const myTurn = fen => (fen.split(' ')[1] === $('color').value);
const line = p => p.map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ') || 'Posizione iniziale';

const cg = Chessground($('board'), { drawable: { brushes: BRUSHES }, coordinates: true, viewOnly: false, movable: { free: false, events: { after: onBoardMove } }, animation: { duration: 260 } });
function setBoard(fen, last) {
  const c = new Chess(fen), dests = new Map();
  for (const m of c.moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) || []), m.to]);
  const turn = fen.split(' ')[1] === 'w' ? 'white' : 'black';
  cg.set({ fen, lastMove: last, turnColor: turn, orientation: $('color').value === 'w' ? 'white' : 'black', movable: { color: turn, dests } });
}

// Weak spots: positions with enough games where you score badly.
function weakSpots() {
  const out = [];
  const walk = (n, p) => {
    for (const [san, k] of n.kids) {
      const q = [...p, san];
      if (k.n >= 4 && score(k) <= 40 && q.length >= 2) out.push({ p: q, n: k });
      walk(k, q);
    }
  };
  walk(tree, []);
  return out.sort((a, b) => b.n.n * (50 - score(b.n)) - a.n.n * (50 - score(a.n))).slice(0, 8);
}

function renderExplore() {
  const node = nodeAt(path);
  $('mode').textContent = 'Esplora';
  setBoard(node.fen, path.length ? [node.uci.slice(0, 2), node.uci.slice(2, 4)] : undefined);
  const kids = [...node.kids].sort((a, b) => b[1].n - a[1].n);
  cg.setAutoShapes(kids.slice(0, 4).map(([, k], i) => ({ orig: k.uci.slice(0, 2), dest: k.uci.slice(2, 4), brush: i ? 'paleBlue' : 'blue', modifiers: { lineWidth: Math.max(4, Math.round(14 * k.n / node.n)) } })));
  const weak = weakSpots();
  $('body').innerHTML =
    `<div style="font-weight:700">${esc(line(path))}</div><div class="muted" style="font-size:12px">${node.n} partite in questa posizione · ${myTurn(node.fen) ? 'tocca a te' : 'tocca all’avversario'}` +
    `${path.length && node.book >= node.n / 2 ? ' · 📖 ancora teoria' : path.length ? ' · fuori dalla teoria' : ''}</div>` +
    (kids.length ? `<table class="t"><tr><th>Mossa</th><th class="num">Partite</th><th style="width:34%"></th><th class="num">Punti</th></tr>` +
      kids.map(([san, k]) => `<tr data-san="${esc(san)}" style="cursor:pointer"><td><b>${esc(san)}</b>${k.book >= k.n / 2 ? ' <span title="teoria">📖</span>' : ''}</td><td class="num">${k.n}</td>` +
        `<td>${wdl({ w: k.w, d: k.d, l: k.l }, 10)}</td><td class="num" style="color:${score(k) >= 55 ? C.win : score(k) <= 40 ? C.loss : 'inherit'}">${Math.round(score(k))}%</td></tr>`).join('') + '</table>'
      : '<div class="empty">Nessuna tua partita prosegue da qui.</div>') +
    `<h4 style="margin:6px 0 0">⚠️ Dove perdi più spesso</h4>` +
    (weak.length ? weak.map((w, i) => `<div class="hbar" data-weak="${i}" style="cursor:pointer;grid-template-columns:1fr 70px"><span>${esc(line(w.p))}</span><span class="num" style="color:${C.loss}">${Math.round(score(w.n))}% (${w.n.n})</span></div>`).join('')
      : '<div class="muted" style="font-size:12px">Nessuna posizione con almeno 4 partite sotto il 40% di punti.</div>');
  $('body').onclick = ev => {
    const san = ev.target.closest('[data-san]')?.dataset.san, wi = ev.target.closest('[data-weak]')?.dataset.weak;
    if (san) { path.push(san); renderExplore(); }
    if (wi != null) { path = [...weak[wi].p]; renderExplore(); }
  };
  $('foot').innerHTML = `<div class="nav" style="grid-template-columns:1fr 1fr 2fr"><button class="btn" id="root">${navIcon('first')}</button><button class="btn" id="up">${navIcon('prev')}</button>` +
    `<button class="btn primary" id="drill">🎯 Allenati sul repertorio</button></div>`;
  $('root').onclick = () => { path = []; renderExplore(); };
  $('up').onclick = () => { path.pop(); renderExplore(); };
  $('drill').onclick = startDrill;
}

function onBoardMove(orig, dest) {
  if (mode === 'drill') return answerDrill(orig, dest);
  const node = nodeAt(path), m = new Chess(node.fen).move({ from: orig, to: dest, promotion: 'q' });
  if (node.kids.has(m.san)) { path.push(m.san); renderExplore(); } else { renderExplore(); }
}

// Drill: your-turn positions you reach often; the answer is your move that scores best there (played >= 2 times).
function startDrill() {
  const qs = [];
  const walk = (n, p) => {
    if (myTurn(n.fen) && n.n >= 3) {
      const good = [...n.kids].filter(([, k]) => k.n >= 2).sort((a, b) => score(b[1]) - score(a[1]) || b[1].n - a[1].n)[0];
      if (good && score(good[1]) >= 50) qs.push({ p, fen: n.fen, san: good[0], k: good[1], n: n.n });
    }
    for (const [san, k] of n.kids) walk(k, [...p, san]);
  };
  walk(tree, []);
  qs.sort((a, b) => b.n - a.n);
  drill = { qs: qs.slice(0, 12).sort(() => Math.random() - 0.5), i: 0, ok: 0, tried: false };
  mode = 'drill';
  renderDrill();
}

function renderDrill(msg = '') {
  const q = drill.qs[drill.i];
  $('mode').textContent = 'Allenamento repertorio';
  if (!q) {
    $('body').innerHTML = `<div class="coach"><div class="face">♞</div><div class="bubble">${drill.qs.length ? `Fatto! <b>${drill.ok}/${drill.qs.length}</b> al primo colpo.` : 'Servono più partite per creare l’allenamento.'}</div></div>`;
    $('foot').innerHTML = `<button class="btn primary" id="out">Torna all’esplorazione</button>`;
    $('out').onclick = () => { mode = 'explore'; renderExplore(); };
    return;
  }
  setBoard(q.fen);
  cg.setAutoShapes([]);
  $('body').innerHTML = `<div class="coach"><div class="face">♞</div><div class="bubble">${msg || `Dopo <b>${esc(line(q.p))}</b>: cosa giochi qui?<br><span style="color:#666">Posizione raggiunta in ${q.n} tue partite.</span>`}</div></div>` +
    `<div class="tiles"><div class="tile"><div class="l">Domanda</div><div class="v">${drill.i + 1}/${drill.qs.length}</div></div><div class="tile"><div class="l">Al primo colpo</div><div class="v">${drill.ok}</div></div></div>`;
  $('foot').innerHTML = `<div class="nav" style="grid-template-columns:1fr 1fr"><button class="btn" id="show">Mostra</button><button class="btn" id="out">Esci</button></div>`;
  $('show').onclick = () => { drill.tried = true; cg.setAutoShapes([{ orig: q.k.uci.slice(0, 2), dest: q.k.uci.slice(2, 4), brush: 'green' }]); };
  $('out').onclick = () => { mode = 'explore'; renderExplore(); };
}

function answerDrill(orig, dest) {
  const q = drill.qs[drill.i], m = new Chess(q.fen).move({ from: orig, to: dest, promotion: 'q' });
  if (m.san === q.san) {
    if (!drill.tried) drill.ok++;
    drill.i++; drill.tried = false;
    return setTimeout(() => renderDrill(), 450);
  }
  drill.tried = true;
  const k = nodeAt(q.p).kids.get(m.san);
  renderDrill(`<b>${esc(m.san)}</b>: ${k ? `l’hai giocata ${k.n} volte con il ${Math.round(score(k))}% di punti, ma` : 'non l’hai mai giocata qui, e'} <b>${esc(q.san)}</b> ti rende di più (${Math.round(score(q.k))}% in ${q.k.n} partite). Riprova!`);
}

async function load() {
  const token = ++loadId, user = $('user').value.trim().toLowerCase();
  if (!user) return;
  store.set('user', user);
  $('body').innerHTML = '<div class="empty">Carico le partite…</div>';
  try {
    const gs = await fetchGames(user, $('period').value === 'all' ? 'all' : +$('period').value, t => ($('body').innerHTML = `<div class="empty">${t}</div>`), () => token !== loadId);
    if (!gs) return;
    games = gs;
    refresh();
  } catch (e) { $('body').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
}
function refresh() { tree = buildTree(); path = []; mode = 'explore'; renderExplore(); }

$('form').addEventListener('submit', ev => { ev.preventDefault(); load(); });
$('period').onchange = () => $('form').requestSubmit();
$('color').onchange = $('tc').onchange = () => games.length && refresh();
$('user').value = store.get('user') || '';
if ($('user').value) load();
