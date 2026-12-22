import { Chess } from './lib/chess.js';
import { Chessground } from './lib/chessground.js';
import { Engine } from './engine.js';
import { icon, boardIcon } from './icons.js';
import { applyTheme } from './prefs.js';
import { ask, getCoach } from './coach.js';
import { styleTraits, styleFacts, archetype, verdicts, traitLine, VERDICT, STYLE_SYSTEM } from './style.js';
import { store } from './store.js';
import { getJSON, fetchGames } from './data.js';
import { pgnClocks, clockBefore, applyZeitnot } from './analysis.js';
import { CLS, PIECES, PHASES, SHAPES, decodeTCN, buildGame, openingFromEco, openingFamily, classifyPly, terminalLines, phaseOf, summarize, estimateElo, puzzlesOf, MOTIFS } from './analysis.js';
import { C, esc, columns, stacked, lines, donut, hbars, wdl, wdlLegend, empty, enableTips } from './charts.js';

const $ = id => document.getElementById(id);
const DRAWS = new Set(['agreed', 'repetition', 'stalemated', 'insufficient', '50move', 'timevsinsufficient']);
const END_IT = {
  resigned: 'Abbandono', checkmated: 'Scacco matto', timeout: 'Tempo scaduto', abandoned: 'Partita abbandonata',
  agreed: 'Accordo', repetition: 'Ripetizione', stalemated: 'Stallo', insufficient: 'Materiale insufficiente',
  '50move': 'Regola delle 50 mosse', timevsinsufficient: 'Tempo vs materiale insufficiente',
};
const SHADES = { W: ['#7ff0c8', '#2ee6a6', '#22876a', '#175c49'], D: ['#c3c8cf', '#9aa1ab', '#7c838d', '#525963', '#3a4048', '#2a2f36'], L: ['#ff8fa3', '#ff4d6d', '#b8322b', '#8f2621'] };
const NEED_ENGINE = 'Questa sezione usa l’analisi del motore: premi “Analizza” nella barra in alto.';
let all = [], user = '', loadId = 0, profile = null, stats = null, bulk = null;
const tabs = { acc: 'all', open: 'white', castle: 'phase', cls: null, clsn: 24 };
let styleAI = { busy: false, err: '' };
applyTheme();

const status = t => { if (!bulk) $('engine').innerHTML = `<span class="muted">${t}</span>`; };
const pause = () => new Promise(r => setTimeout(r));

// ---------- data ----------
// Replays a game once and collects per-colour habits (both sides: the opponent is the yardstick in "Il tuo stile").
function parseGame(g) {
  const ch = new Chess(g.initial_setup || undefined), first = [];
  const side = () => ({ pieces: {}, phases: [], castle: null, moves: 0, checks: 0, captures: 0, earlyQ: false });
  const s = { w: side(), b: side() };
  let ply = 0;
  for (const mv of decodeTCN(g.tcn || '')) {
    let m;
    try { m = ch.move(mv); } catch { break; }
    if (ply < 4) first.push(m.san);
    const x = s[m.color];
    x.pieces[m.piece] = (x.pieces[m.piece] || 0) + 1;
    if (!x.castle && /[kq]/.test(m.flags)) x.castle = { side: m.flags.includes('k') ? 'k' : 'q', phase: phaseOf(m.before, ply), move: x.moves + 1 };
    x.phases.push(phaseOf(m.before, ply));
    if (/[+#]/.test(m.san)) x.checks++;
    if (m.captured) x.captures++;
    if (m.piece === 'q' && x.moves < 8) x.earlyQ = true;
    x.moves++;
    ply++;
  }
  return { plies: ply, endPhase: phaseOf(ch.fen(), ply), first, ...s };
}

function clockOf(g, c, phases) {
  const [base, inc = 0] = String(g.time_control).split('+').map(Number);
  if (!base || g.time_class === 'daily' || !g.pgn) return null;
  const clk = [...g.pgn.matchAll(/\[%clk (\d+):(\d+):([\d.]+)\]/g)].map(m => +m[1] * 3600 + +m[2] * 60 + +m[3]);
  const used = [];
  let prev = base, trouble = false, last = base;
  for (let i = c === 'w' ? 0 : 1, j = 0; i < clk.length; i += 2, j++) {
    used.push([Math.max(0, prev - clk[i] + inc), phases[j] || 'm', clk[i] / base]);
    prev = last = clk[i];
    if (clk[i] < base * 0.1) trouble = true;
  }
  return { base, used, trouble, left: last / base };
}

async function load() {
  const token = ++loadId;
  user = $('user').value.trim().toLowerCase();
  if (!user) return;
  store.set('user', user);
  status('Carico il profilo…');
  const enc = encodeURIComponent(user);
  [profile, stats] = await Promise.all([getJSON(`https://api.chess.com/pub/player/${enc}`), getJSON(`https://api.chess.com/pub/player/${enc}/stats`).catch(() => null)]);
  renderProfile();
  const games = await fetchGames(user, $('period').value === 'all' ? 'all' : +$('period').value, status, () => token !== loadId);
  if (!games) return;
  const out = [], lastR = {};
  for (const [i, g] of games.entries()) {
    if (i % 100 === 0) { if (token !== loadId) return; status(`Leggo le partite… ${i}/${games.length}`); await pause(); }
    const color = g.white.username.toLowerCase() === user ? 'white' : 'black', c = color[0], oc = c === 'w' ? 'b' : 'w';
    const my = g[color], opp = g[color === 'white' ? 'black' : 'white'], id = g.url.split('/').pop();
    const eco = openingFromEco(g.eco), P = parseGame(g), rec = store.get('ins4:' + id), ins = rec?.[c] ?? null;
    // The API gives ratings AFTER the game (checked on real games): comparing them biases every "vs rating" stat
    // (a win raises yours, a loss lowers it). Pre-game = my previous rated game in this time class; the opponent's
    // change is taken as the mirror of mine. The first game of each time class in the period keeps the post-game value.
    const myR = g.rated ? lastR[g.time_class] ?? my.rating : my.rating;
    if (g.rated) lastR[g.time_class] = my.rating;
    out.push({
      g, id, c, color, my, opp, end: g.end_time, tc: g.time_class, rated: g.rated, myR, oppR: opp.rating + (my.rating - myR),
      out: my.result === 'win' ? 'W' : DRAWS.has(my.result) ? 'D' : 'L',
      opening: eco.name || '—', family: openingFamily(eco.name), book: eco.plies,
      p: { ...P, ...P[c] }, op: P[oc], t: clockOf(g, c, P[c].phases), ot: clockOf(g, oc, P[oc].phases), ins, oins: rec?.[oc] ?? null,
      acc: g.accuracies?.[color] ?? ins?.acc ?? null,
    });
  }
  if (token !== loadId) return;
  all = out;
  renderEngineBar();
  render();
}

const view = () => {
  const type = $('type').value, tc = $('tc').value;
  return all.filter(x => (type === 'all' || (type === 'rated') === x.rated) && (tc === 'all' || x.tc === tc));
};

// ---------- small helpers ----------
const cnt = (gs, o) => gs.filter(x => x.out === o).length;
const wdlOf = gs => ({ w: cnt(gs, 'W'), d: cnt(gs, 'D'), l: cnt(gs, 'L') });
const score = gs => (gs.length ? (100 * (cnt(gs, 'W') + cnt(gs, 'D') / 2)) / gs.length : 0);
const avg = xs => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const pct = (a, b) => (b ? (100 * a) / b : 0);
const f1 = v => (v == null ? '–' : v.toFixed(1));
const day = x => new Date(x.end * 1000).toLocaleDateString('it-IT');
const group = (gs, key) => { const m = new Map(); for (const x of gs) { const k = key(x); if (k != null) m.set(k, [...(m.get(k) || []), x]); } return m; };
const accOf = gs => avg(gs.map(x => x.acc).filter(a => a != null));
const sq = (o, txt) => `<span class="sq" style="background:${{ W: C.win, D: C.draw, L: C.loss }[o]}">${txt}</span>`;
const tabBar = (g, opts) => `<div class="tabs">Mostra: ${opts.map(([v, l]) => `<button data-tab="${g}:${v}" class="${tabs[g] === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
const section = (id, icon, title, body) => `<section class="section" id="${id}"><h3><span>${icon}</span>${title}</h3>${body}</section>`;
const cat = (id, icon, title, sub) => `<div id="${id}"><h2 class="cat-title">${icon} ${title}</h2><div class="cat-sub">${sub}</div></div>`;
const wdlRow = (label, gs) => `<div class="hbar"><span>${label}</span>${wdl(wdlOf(gs), 14)}<span class="num">${Math.round(score(gs))}% <span class="muted">(${gs.length})</span></span></div>`;
const insGames = gs => gs.filter(x => x.ins);

function timeBuckets(gs) {
  const span = gs.length ? (gs.at(-1).end - gs[0].end) / 86400 : 0;
  const start = d => (span > 120 ? new Date(d.getFullYear(), d.getMonth(), 1) : span > 14 ? new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7)) : new Date(d.getFullYear(), d.getMonth(), d.getDate()));
  const fmt = span > 120 ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' };
  const m = new Map();
  for (const x of gs) {
    const s = start(new Date(x.end * 1000)), k = +s;
    if (!m.has(k)) m.set(k, { label: s.toLocaleDateString('it-IT', fmt), xs: [] });
    m.get(k).xs.push(x);
  }
  return [...m.values()];
}

function reviewLink(x, ply) {
  const g = x.g, result = g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½';
  return 'review.html#' + encodeURIComponent(JSON.stringify({
    id: x.id, tcn: g.tcn, setup: g.initial_setup, white: g.white.username, black: g.black.username, whiteElo: g.white.rating,
    blackElo: g.black.rating, result, eco: g.eco, me: user, end: g.end_time, date: day(x), ply, tc: g.time_class, clk: g.time_class === 'daily' ? undefined : pgnClocks(g.pgn), base: +String(g.time_control).split('+')[0] || undefined,
  }));
}

// ---------- sections ----------
function highlights(gs) {
  const fav = c => { const m = [...group(gs.filter(x => x.c === c), x => x.family)].sort((a, b) => b[1].length - a[1].length)[0]; return m ? { name: m[0], xs: m[1] } : null; };
  const fw = fav('w'), fb = fav('b'), acc = accOf(gs);
  const tile = (v, l, s = '') => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  return section('highlights', '⭐', 'In breve',
    `<div class="tiles">` +
    tile(f1(acc), 'La mia accuratezza', `${gs.filter(x => x.g.accuracies).length} partite misurate da chess.com, ${gs.filter(x => !x.g.accuracies && x.acc != null).length} da Stockfish`) +
    tile(Math.round(score(gs)) + '%', 'Punti fatti', `${cnt(gs, 'W')}V · ${cnt(gs, 'D')}P · ${cnt(gs, 'L')}S`) +
    tile(fw ? esc(fw.name) : '–', 'Apertura più frequente col Bianco', fw ? `${fw.xs.length} partite · ${Math.round(score(fw.xs))}% punti` : '') +
    tile(fb ? esc(fb.name) : '–', 'Apertura più frequente col Nero', fb ? `${fb.xs.length} partite · ${Math.round(score(fb.xs))}% punti` : '') +
    `</div>`);
}

function overview(gs) {
  const o = wdlOf(gs), n = gs.length, b = timeBuckets(gs);
  const accN = o => gs.filter(x => x.out === o && x.acc != null).length, accW = accOf(gs.filter(x => x.out === 'W')), accD = accOf(gs.filter(x => x.out === 'D')), accL = accOf(gs.filter(x => x.out === 'L'));
  // accuracy by move number (engine data)
  const series = [];
  const byMove = xs => { const s = []; for (const x of xs) x.ins.byMove.forEach((a, i) => { if (i < 50) (s[i] ??= []).push(a); }); return s.map(v => (v && v.length >= 3 ? avg(v) : null)); };
  const ig = insGames(gs);
  if (tabs.acc === 'all') series.push({ name: 'Tutte', color: C.acc, values: byMove(ig) });
  else series.push({ name: 'Col Bianco', color: '#e6e9ee', values: byMove(ig.filter(x => x.c === 'w')) }, { name: 'Col Nero', color: '#858c96', values: byMove(ig.filter(x => x.c === 'b')) });
  const nMoves = Math.max(0, ...series.map(s => s.values.length));
  // results by opponent rating
  const rs = gs.map(x => x.oppR), lo = Math.floor(Math.min(...rs) / 100) * 100, hi = Math.max(...rs), step = (hi - lo) / 100 > 16 ? 200 : 100;
  const rb = [];
  for (let r = lo; r <= hi; r += step) { const xs = gs.filter(x => x.oppR >= r && x.oppR < r + step); rb.push({ label: String(r), ...wdlOf(xs) }); }
  return section('overview', '🔍', 'Panoramica',
    `<h4>Partite giocate</h4><div class="split"><div class="bignum">♟ ${n.toLocaleString('it-IT')}</div><div style="min-width:280px">` +
    `<div class="wdlnums">${[['W', '+', o.w, 'Vinte'], ['D', '=', o.d, 'Patte'], ['L', '−', o.l, 'Perse']].map(([k, s, v, l]) => `<div><b>${sq(k, s)}${f1(pct(v, n))}%</b><small>${v} ${l}</small></div>`).join('')}</div>` +
    `<div style="margin-top:6px">${wdl(o)}</div></div></div>` +
    columns(b.map(x => ({ label: x.label, value: x.xs.length, tip: `${x.label}: ${x.xs.length} partite` }))) +
    `<hr><h4>Accuratezza media</h4><div class="split"><div class="bignum">⌖ ${f1(accOf(gs))}</div>` +
    `<div class="wdlnums">${[['W', '+', accW, 'Quando vinci'], ['D', '=', accD, 'Quando pareggi'], ['L', '−', accL, 'Quando perdi']].map(([k, s, v, l]) => `<div><small>${l}</small><b>${sq(k, s)}${f1(v)}</b><small>${accN(k)} ${accN(k) === 1 ? 'partita' : 'partite'}</small></div>`).join('')}</div></div>` +
    lines([{ name: 'Accuratezza', color: C.acc, values: b.map(x => accOf(x.xs)) }], b.map(x => x.label), { area: true, yMin: 0, yMax: 100, fmt: v => Math.round(v) }) +
    `<hr><h4>Accuratezza per numero di mossa</h4>` + tabBar('acc', [['all', 'Complessiva'], ['color', 'Per colore']]) +
    (ig.length ? lines(series, Array.from({ length: nMoves }, (_, i) => String(i + 1)), { yMin: 0, yMax: 100, fmt: v => Math.round(v), tipFmt: (s, i, v) => `${s.name} · mossa ${i + 1}: ${v.toFixed(1)}` }) : empty(NEED_ENGINE)) +
    `<hr><h4>Risultati per rating avversario</h4><p class="muted" style="margin-top:-6px">Rating dell’avversario prima della partita.</p>` + stacked(rb));
}

function ratingSection(gs) {
  const counts = {};
  for (const x of gs) counts[x.tc] = (counts[x.tc] || 0) + 1;
  const tc = $('tc').value !== 'all' ? $('tc').value : Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  const rated = gs.filter(x => x.tc === tc && x.rated);
  const tiles = ['bullet', 'blitz', 'rapid', 'daily'].map(k => {
    const s = stats?.['chess_' + k];
    if (!s) return '';
    const r = s.record || {};
    return `<div class="tile"><div class="l">${k[0].toUpperCase() + k.slice(1)}</div><div class="v">${s.last?.rating ?? '–'}</div>` +
      `<div class="s">Migliore ${s.best?.rating ?? '–'} · da sempre ${r.win ?? 0}V ${r.draw ?? 0}P ${r.loss ?? 0}S</div></div>`;
  }).join('');
  return section('rating', '📈', 'Rating',
    (tiles ? `<div class="tiles">${tiles}</div>` : '') + `<h4>Andamento ${tc ?? ''} nel periodo</h4>` +
    lines([{ name: tc, color: C.acc, values: rated.map(x => x.my.rating) }], rated.map(day), { tipFmt: (s, i, v) => `${day(rated[i])} · ${v} vs ${rated[i].opp.username} (${rated[i].opp.rating})` }));
}

function results(gs) {
  const pie = (o, who, shades) => {
    const m = [...group(gs.filter(x => x.out === o), x => x[who].result)].sort((a, b) => b[1].length - a[1].length);
    return donut(m.map(([k, xs], i) => ({ label: END_IT[k] || k, value: xs.length, color: shades[i % shades.length] })), { unit: ' partite' });
  };
  return section('results', '🏆', 'Risultati delle partite',
    `<h4>Partite vinte per…</h4>${pie('W', 'opp', SHADES.W)}<hr><h4>Partite patte per…</h4>${pie('D', 'my', SHADES.D)}<hr><h4>Partite perse per…</h4>${pie('L', 'my', SHADES.L)}`);
}

function shapes(gs) {
  const ig = insGames(gs);
  if (!ig.length) return section('shapes', '📐', 'Forme di partita', empty(NEED_ENGINE));
  const m = group(ig, x => x.ins.shape);
  const rows = Object.keys(SHAPES).filter(k => m.has(k)).map(k => {
    const xs = m.get(k);
    return `<tr><td>${SHAPES[k]}</td><td class="num">${xs.length}</td><td style="width:34%">${wdl(wdlOf(xs), 10)}</td><td class="num">${Math.round(score(xs))}%</td><td class="num">${f1(accOf(xs))}</td></tr>`;
  }).join('');
  return section('shapes', '📐', 'Forme di partita',
    `<p class="muted" style="margin-top:-6px">Come è andata la valutazione durante la partita (dal tuo punto di vista).</p>` +
    `<table class="t"><tr><th>Forma</th><th class="num">Partite</th><th>Risultati</th><th class="num">Punti</th><th class="num">Acc.</th></tr>${rows}</table>` +
    `<p class="muted" style="font-size:12px">Regole (probabilità di vittoria secondo Stockfish, dopo la 5ª mossa): altalena = il vantaggio cambia di mano almeno 3 volte; rimonta = scendi sotto il 20% e finisci sopra il 50%; ` +
    `vantaggio sprecato = sali sopra l’80% e finisci sotto il 50%; equilibrata = sempre tra 30% e 70%; dominata da te = mai sotto il 35%; dominata dall’avversario = mai sopra il 65%; combattuta = tutti gli altri casi.</p>`);
}

function phases(gs) {
  const ig = insGames(gs), ended = group(gs, x => x.p.endPhase);
  const icon = { o: '📖', m: '⚔️', e: '♔' };
  const accRows = Object.entries(PHASES).map(([k, it]) => {
    const s = ig.reduce((a, x) => [a[0] + x.ins.phase[k][0], a[1] + x.ins.phase[k][1]], [0, 0]);
    return s[1] ? { label: it, value: s[0] / s[1], text: f1(s[0] / s[1]), n: s[1] + ' mosse', color: C.acc } : null;
  }).filter(Boolean);
  return section('phases', '🧩', 'Fasi della partita',
    `<h4>Partite finite in…</h4><div class="tiles">${Object.entries(PHASES).map(([k, it]) => `<div class="tile"><div class="l">${icon[k]} ${it}</div><div class="v">${(ended.get(k) || []).length}</div><div class="s">${f1(pct((ended.get(k) || []).length, gs.length))}% delle partite</div></div>`).join('')}</div>` +
    `<hr><h4>Accuratezza per fase</h4>${ig.length ? hbars(accRows) : empty(NEED_ENGINE)}` +
    `<hr><h4>Risultati per fase in cui finisce la partita</h4>${Object.entries(PHASES).map(([k, it]) => (ended.get(k) ? wdlRow(it, ended.get(k)) : '')).join('')}${wdlLegend()}`);
}

function openings(gs) {
  const c = tabs.open === 'white' ? 'w' : 'b', mine = gs.filter(x => x.c === c);
  const top = [...group(mine, x => x.family)].sort((a, b) => b[1].length - a[1].length).slice(0, 10);
  const firstMoves = xs => { // most common opening line, numbered: "1. e4 c5 2. Nf3"
    const top = [...group(xs, x => x.p.first.slice(0, 3).join(' '))].sort((a, b) => b[1].length - a[1].length)[0]?.[0] || '';
    return top.split(' ').filter(Boolean).map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ');
  };
  const perf = top.length ? `<table class="t"><tr><th>Apertura</th><th class="num">Partite</th><th style="width:28%"></th><th class="num">V / P / S</th><th class="num">Acc.</th></tr>` +
    top.map(([name, xs]) => { const o = wdlOf(xs); return `<tr><td>${esc(name)}<div class="sub">${esc(firstMoves(xs))}</div></td><td class="num">${xs.length}</td><td>${wdl(o, 10)}</td>` +
      `<td class="num"><span style="color:${C.win}">${Math.round(pct(o.w, xs.length))}%</span> / ${Math.round(pct(o.d, xs.length))}% / <span style="color:${C.loss}">${Math.round(pct(o.l, xs.length))}%</span></td><td class="num">${f1(accOf(xs))}</td></tr>`; }).join('') + '</table>' : empty();
  // Mastery: who leaves book first (book length from chess.com's ECO line).
  const withBook = mine.filter(x => x.book > 0), leave = withBook.filter(x => (x.book % 2 === 0) === (c === 'w'));
  const mast = top.map(([name]) => { const xs = withBook.filter(x => x.family === name), lf = xs.filter(x => (x.book % 2 === 0) === (c === 'w')); return xs.length ? `<tr><td>${esc(name)}</td><td class="num">${xs.length}</td><td class="num">${Math.round(pct(lf.length, xs.length))}%</td><td class="num">${lf.length ? f1(avg(lf.map(x => Math.floor(x.book / 2) + 1))) : '–'}</td></tr>` : ''; }).join('');
  const tb = tabBar('open', [['white', 'Col Bianco'], ['black', 'Col Nero']]);
  return section('openings', '📖', 'Rendimento nelle aperture', tb + `<p class="muted" style="margin-top:-6px">Le 10 aperture più frequenti nelle tue partite (nome dato da chess.com: può essere la difesa scelta dall’avversario).</p>` + perf) +
    section('mastery', '🎓', 'Padronanza', tb +
      `<div class="split"><div><div class="muted">Mosse di teoria medie quando sei tu a uscire per primo dal libro</div><div class="bignum">${leave.length ? f1(avg(leave.map(x => Math.floor(x.book / 2)))) : '–'}</div></div>` +
      `<div class="muted">Su ${withBook.length} partite con linea di teoria nota</div></div>` +
      (mast ? `<table class="t"><tr><th>Apertura</th><th class="num">Partite</th><th class="num">Esci tu per primo</th><th class="num">Mossa media d’uscita</th></tr>${mast}</table>` : empty()));
}

function tactics(gs) {
  const ig = insGames(gs);
  if (!ig.length) return section('tactics', '⚔️', 'Tattica', empty(NEED_ENGINE));
  const fm = (label, f, m) => { const n = f + m; return `<tr><td>${label}</td><td class="num">${n}</td><td style="width:42%"><div class="wdl" style="height:12px"><span style="width:${pct(f, n)}%;background:${C.win}"></span><span style="width:${pct(m, n)}%;background:${C.loss}"></span></div></td>` +
    `<td class="num"><span style="color:${C.win}">${Math.round(pct(f, n))}%</span> / <span style="color:${C.loss}">${Math.round(pct(m, n))}%</span></td></tr>`; };
  const mates = [1, 2, 3, 4, 5].map(k => { const xs = ig.flatMap(x => x.ins.mates).filter(([n]) => (k < 5 ? n === k : n >= 5)); return xs.length ? fm(k < 5 ? `Matto in ${k}` : 'Matto in 5+', xs.filter(x => x[1]).length, xs.filter(x => !x[1]).length) : ''; }).join('');
  const hung = ig.flatMap(x => x.ins.hung), free = ig.flatMap(x => x.ins.free);
  const head = '<tr><th></th><th class="num">Totale</th><th></th><th class="num">Trovati / Mancati</th></tr>';
  return section('tactics', '⚔️', 'Tattica',
    `<p class="muted" style="margin-top:-6px">Su ${ig.length} partite analizzate col motore.</p>` +
    `<h4>Matti: trovati vs mancati</h4>${mates ? `<table class="t">${head}${mates}</table>` : empty('Nessun matto forzato trovato dal motore.')}` +
    `<hr><h4>Pezzi che hai lasciato in presa</h4>${hung.length ? hbars('pnbrq'.split('').map(p => ({ label: PIECES[p], value: pct(hung.filter(x => x === p).length, hung.length), n: hung.filter(x => x === p).length, color: C.loss })).filter(r => r.n)) : empty('Nessun pezzo lasciato in presa. 👏')}` +
    `<hr><h4>Pezzi regalati dall’avversario: presi vs lasciati</h4>${free.length ? `<table class="t">${head}${'pnbrq'.split('').map(p => { const xs = free.filter(x => x[0] === p); return xs.length ? fm(PIECES[p], xs.filter(x => x[1]).length, xs.filter(x => !x[1]).length) : ''; }).join('')}</table>` : empty()}`);
}

function movesSection(gs) {
  const ig = insGames(gs), tot = {};
  for (const x of ig) for (const [k, v] of Object.entries(x.ins.cls)) tot[k] = (tot[k] || 0) + v;
  const n = Object.values(tot).reduce((a, b) => a + b, 0);
  const quality = n ? `<p class="muted" style="margin-top:-6px">Clicca una riga per vedere in quali partite hai giocato quel tipo di mossa.</p><table class="t"><tr><th>Mossa</th><th class="num">Percentuale</th><th class="num">Totale</th><th></th></tr>${Object.keys(CLS).filter(k => tot[k]).map(k =>
    `<tr class="pick${tabs.cls === k ? ' on' : ''}" data-tab="cls:${k}"><td><span style="display:inline-flex;gap:8px;align-items:center">${icon(k)}${CLS[k].it}</span></td><td class="num">${f1(pct(tot[k], n))}%</td><td class="num">${tot[k]}</td><td class="num muted">${tabs.cls === k ? '▾' : '›'}</td></tr>` +
    (tabs.cls === k ? `<tr><td colspan="4" style="padding:0">${gallery(ig, k)}</td></tr>` : '')).join('')}</table>` : empty(NEED_ENGINE);
  const b = timeBuckets(ig), errRate = xs => { let e = 0, m = 0; for (const x of xs) for (const [k, v] of Object.entries(x.ins.cls)) { m += v; if (['mistake', 'blunder', 'miss'].includes(k)) e += v; } return m ? (100 * e) / m : null; };
  const pm = {};
  for (const x of gs) for (const [k, v] of Object.entries(x.p.pieces)) pm[k] = (pm[k] || 0) + v;
  const pn = Object.values(pm).reduce((a, b) => a + b, 0);
  const pa = {};
  for (const x of ig) for (const [k, [s, c]] of Object.entries(x.ins.piece)) { pa[k] ??= [0, 0]; pa[k][0] += s; pa[k][1] += c; }
  const castle = tabs.castle === 'phase'
    ? [...Object.entries(PHASES).map(([k, it]) => [it, gs.filter(x => x.p.castle?.phase === k)]), ['Non hai arroccato', gs.filter(x => !x.p.castle)]]
    : [['Arrocco corto (O-O)', gs.filter(x => x.p.castle?.side === 'k')], ['Arrocco lungo (O-O-O)', gs.filter(x => x.p.castle?.side === 'q')], ['Non hai arroccato', gs.filter(x => !x.p.castle)]];
  return section('quality', '✨', 'Qualità delle mosse', quality + (b.length > 1 && n ? `<h4>Errori ogni 100 mosse nel tempo</h4>${lines([{ name: 'Errori', color: C.loss, values: b.map(x => errRate(x.xs)) }], b.map(x => x.label), { yMin: 0, fmt: v => v.toFixed(1) })}` : '')) +
    section('pieces', '♞', 'Pezzi',
      `<h4>Mosse per pezzo</h4>${hbars('pnbrqk'.split('').map(k => ({ label: PIECES[k], value: pct(pm[k] || 0, pn), text: f1(pct(pm[k] || 0, pn)) + '%', n: pm[k] || 0 })))}` +
      `<hr><h4>Accuratezza media per pezzo</h4>${ig.length ? hbars('pnbrqk'.split('').filter(k => pa[k]).map(k => ({ label: PIECES[k], value: pa[k][0] / pa[k][1], text: f1(pa[k][0] / pa[k][1]), n: pa[k][1] }))) : empty(NEED_ENGINE)}`) +
    section('castling', '🏰', 'Arrocco', tabBar('castle', [['phase', 'Per fase'], ['side', 'Corto vs lungo']]) +
      `<h4>Risultati quando hai arroccato…</h4>${castle.filter(([, xs]) => xs.length).map(([l, xs]) => wdlRow(l, xs)).join('')}${wdlLegend()}`);
}

// Every position where a move of class k was played: square tiles (game, date, move) with a mini board; click = review at that move.
const replays = new Map();
function gallery(ig, k) {
  const occ = [];
  for (const x of [...ig].reverse()) for (const ply of x.ins.at?.[k] ?? []) occ.push([x, ply]);
  const old = ig.filter(x => !x.ins.at).length;
  const tiles = occ.slice(0, tabs.clsn).map(([x, ply]) => {
    if (!replays.has(x.id)) replays.set(x.id, buildGame({ tcn: x.g.tcn, setup: x.g.initial_setup }).moves);
    const m = replays.get(x.id)[ply];
    if (!m) return '';
    return `<a class="mtile" href="${reviewLink(x, ply + 1)}" target="_blank" title="Apri l’analisi di questa mossa">` +
      `<div class="mini" data-fen="${m.after}" data-last="${m.from}${m.to}" data-o="${x.color}" data-cls="${k}"></div>` +
      `<div class="mt-name">${esc(x.g.white.username)} – ${esc(x.g.black.username)}</div>` +
      `<div class="mt-sub">${day(x)} · <b>${m.before.split(' ')[5]}${m.color === 'w' ? '.' : '…'} ${esc(m.san)}</b></div></a>`;
  }).join('');
  return `<div class="gallery">${tiles || empty('Nessuna mossa di questo tipo nelle partite rianalizzate.')}</div>` +
    (occ.length > tabs.clsn ? `<div style="text-align:center;margin:10px 0"><button class="btn small" data-tab="clsn:${tabs.clsn + 24}">Mostra altre (${occ.length - tabs.clsn})</button></div>` : '') +
    (old ? `<p class="muted" style="font-size:12px;margin:8px 4px">${old} partite sono state analizzate con una versione precedente e non sono incluse: premi “Analizza” in alto per aggiungerle.</p>` : '');
}
function mountMinis() {
  for (const el of document.querySelectorAll('.mini:not(.cg-wrap)')) {
    const { fen, last, o, cls } = el.dataset;
    Chessground(el, { fen, orientation: o, viewOnly: true, coordinates: false, lastMove: [last.slice(0, 2), last.slice(2, 4)],
      drawable: { enabled: false, autoShapes: [{ orig: last.slice(2, 4), customSvg: { html: boardIcon(cls) } }] } });
  }
}

function timeSection(gs) {
  const tg = gs.filter(x => x.t);
  if (!tg.length) return section('time', '⏱️', 'Gestione del tempo', empty('Nessuna partita a tempo (le Daily non hanno orologio).'));
  const used = tg.flatMap(x => x.t.used), lossT = gs.filter(x => x.out === 'L' && x.my.result === 'timeout').length, winT = gs.filter(x => x.out === 'W' && x.opp.result === 'timeout').length;
  const tile = (v, l, s = '') => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const byPh = Object.entries(PHASES).map(([k, it]) => { const xs = used.filter(u => u[1] === k).map(u => u[0]); return xs.length ? { label: it, v: avg(xs), n: xs.length } : null; }).filter(Boolean);
  const mx = Math.max(...byPh.map(r => r.v), 1);
  const leftW = avg(tg.filter(x => x.out === 'W').map(x => x.t.left)), leftL = avg(tg.filter(x => x.out === 'L').map(x => x.t.left));
  return section('time', '⏱️', 'Gestione del tempo',
    `<div class="tiles">${tile(f1(avg(used.map(u => u[0]))) + ' s', 'Tempo medio per mossa')}${tile(Math.round(pct(tg.filter(x => x.t.trouble).length, tg.length)) + '%', 'Partite in zeitnot', 'sotto il 10% del tempo')}` +
    `${tile(lossT, 'Sconfitte a tempo', `${Math.round(pct(lossT, cnt(gs, 'L')))}% delle sconfitte`)}${tile(winT, 'Vittorie a tempo', `${Math.round(pct(winT, cnt(gs, 'W')))}% delle vittorie`)}</div>` +
    `<h4>Tempo medio per mossa, per fase</h4>${hbars(byPh.map(r => ({ label: r.label, value: (100 * r.v) / mx, text: r.v.toFixed(1) + ' s', n: r.n + ' mosse' })))}` +
    `<hr><h4>Risultati con e senza zeitnot</h4>${wdlRow('In zeitnot', tg.filter(x => x.t.trouble))}${wdlRow('Tempo sufficiente', tg.filter(x => !x.t.trouble))}${wdlLegend()}` +
    `<hr><h4>Orologio rimasto a fine partita</h4>${hbars([['Quando vinci', leftW], ['Quando perdi', leftL]].filter(r => r[1] != null).map(([l, v]) => ({ label: l, value: 100 * v, text: Math.round(100 * v) + '%', color: l.includes('vinci') ? C.win : C.loss })))}`);
}

function calendar(gs) {
  const DAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
  const hour = x => new Date(x.end * 1000).getHours(), wd = x => (new Date(x.end * 1000).getDay() + 6) % 7;
  const H = Array.from({ length: 24 }, (_, i) => gs.filter(x => hour(x) === i)), D = DAYS.map((_, i) => gs.filter(x => wd(x) === i));
  const block = (arr, labels, what) => `<h4>Partite per ${what}</h4>${columns(arr.map((xs, i) => ({ label: labels[i], value: xs.length, tip: `${labels[i]}: ${xs.length} partite` })))}` +
    `<h4>Accuratezza per ${what}</h4>${columns(arr.map((xs, i) => { const a = accOf(xs), n = xs.filter(x => x.acc != null).length; return { label: labels[i], value: a ?? 0, tip: a == null ? `${labels[i]}: nessuna partita con accuratezza` : `${labels[i]}: ${f1(a)} (${n} partite)` }; }), { color: C.acc, yMax: 100, fmt: v => Math.round(v) })}` +
    `<h4>Risultati per ${what}</h4>${stacked(arr.map((xs, i) => ({ label: labels[i], ...wdlOf(xs) })))}`;
  return section('calendar', '📅', 'Ora del giorno', block(H, H.map((_, i) => i + ':00'), 'ora')) +
    section('weekday', '🗓️', 'Giorno della settimana', block(D, DAYS, 'giorno'));
}

function opponents(gs) {
  const row = x => `<tr><td>${day(x)}</td><td>${esc(x.opp.username)} <span class="sub">${x.oppR}</span></td><td>${esc(x.family)}</td><td class="num">${x.tc}</td><td class="num"><a class="btn small" href="${reviewLink(x)}" target="_blank">Analizza</a></td></tr>`;
  const t = xs => (xs.length ? `<table class="t">${xs.map(row).join('')}</table>` : empty());
  const best = gs.filter(x => x.out === 'W' && x.rated).sort((a, b) => b.oppR - a.oppR).slice(0, 5);
  const worst = gs.filter(x => x.out === 'L' && x.rated).sort((a, b) => a.oppR - b.oppR).slice(0, 5);
  const freq = [...group(gs, x => x.opp.username)].filter(([, xs]) => xs.length > 1).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
  const BK = [[-1e9, -200, '< −200'], [-200, -100, '−200…−100'], [-100, 0, '−100…0'], [0, 100, '0…+100'], [100, 200, '+100…+200'], [200, 1e9, '> +200']];
  return section('opponents', '👥', 'Avversari',
    `<h4>Punti per differenza di rating</h4>${BK.map(([a, b, l]) => { const xs = gs.filter(x => x.rated && x.oppR - x.myR >= a && x.oppR - x.myR < b); return xs.length ? wdlRow(l, xs) : ''; }).join('')}${wdlLegend()}<p class="muted" style="font-size:12px">Partite valutate, rating di entrambi prima della partita.</p>` +
    `<hr><h4>Le tue vittorie migliori</h4>${t(best)}<hr><h4>Le sconfitte peggiori</h4>${t(worst)}<p class="muted" style="font-size:12px">Solo partite valutate; rating dell’avversario prima della partita.</p>` +
    `<hr><h4>Avversari più frequenti</h4>${freq.length ? `<table class="t">${freq.map(([u, xs]) => `<tr><td>${esc(u)}</td><td class="num">${xs.length} partite</td><td style="width:34%">${wdl(wdlOf(xs), 10)}</td><td class="num">${cnt(xs, 'W')}V ${cnt(xs, 'D')}P ${cnt(xs, 'L')}S</td></tr>`).join('')}</table>` : empty()}`);
}

function gamesList(gs) {
  const recent = gs.slice(-50).reverse();
  return section('games', '📋', 'Partite recenti',
    `<table class="t"><tr><th>Data</th><th>Avversario</th><th>Esito</th><th>Apertura</th><th class="num">Acc.</th><th></th></tr>` +
    recent.map(x => `<tr><td>${day(x)}<div class="sub">${x.tc}</div></td><td>${x.c === 'w' ? '⚪' : '⚫'} ${esc(x.opp.username)} <span class="sub">${x.opp.rating}</span></td>` +
      `<td style="color:${{ W: C.win, D: C.draw, L: C.loss }[x.out]};font-weight:700">${{ W: 'Vittoria', D: 'Patta', L: 'Sconfitta' }[x.out]}</td>` +
      `<td>${esc(x.family)}${x.ins ? `<div class="sub">${SHAPES[x.ins.shape] || ''}</div>` : ''}</td><td class="num">${f1(x.acc)}</td>` +
      `<td class="num"><a class="btn small" href="${reviewLink(x)}" target="_blank">Analizza</a></td></tr>`).join('') + '</table>');
}

// ---------- page ----------
function renderProfile() {
  const p = profile, cc = p.country?.split('/').pop() || '';
  const flagE = cc.length === 2 ? String.fromCodePoint(...[...cc].map(c => 0x1f1a5 + c.charCodeAt(0))) : '';
  $('profile').innerHTML = `<div class="av" style="${p.avatar ? `background-image:url('${esc(p.avatar)}')` : ''}">${p.avatar ? '' : esc(p.username[0].toUpperCase())}</div>` +
    `<div><div class="nm">${p.title ? `<span class="title">${esc(p.title)}</span>` : ''}${esc(p.username)} ${flagE}</div><div class="muted">${esc(p.name || '')}</div></div>`;
}


// ---------- advanced ----------
function form(gs) {
  let best = 0, worst = 0, run = 0, runO = null;
  for (const x of gs) {
    if (x.out === runO) run++; else { run = 1; runO = x.out; }
    if (runO === 'W') best = Math.max(best, run);
    if (runO === 'L') worst = Math.max(worst, run);
  }
  const cur = runO ? `${run} ${{ W: run > 1 ? 'vittorie' : 'vittoria', D: run > 1 ? 'patte' : 'patta', L: run > 1 ? 'sconfitte' : 'sconfitta' }[runO]}` : '–';
  // sessions: games less than 30 minutes apart
  const after = { W: [], D: [], L: [] }, byIdx = [[], [], [], [], []];
  let idx = 0;
  gs.forEach((x, i) => {
    const prev = gs[i - 1], sameSession = prev && x.end - prev.end < 1800;
    idx = sameSession ? idx + 1 : 0;
    byIdx[Math.min(idx, 4)].push(x);
    if (sameSession) after[prev.out].push(x);
  });
  const rg = gs.filter(x => x.rated), opp = avg(rg.map(x => x.oppR)), tpr = rg.length ? Math.round(opp + (400 * (cnt(rg, 'W') - cnt(rg, 'L'))) / rg.length) : '–';
  const tile = (v, l, s = '') => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  return section('streaks', '🔥', 'Forma e serie',
    `<div class="tiles">${tile(best, 'Serie di vittorie più lunga')}${tile(worst, 'Serie di sconfitte più lunga')}${tile(cur, 'Serie attuale')}` +
    `${tile(tpr, 'Performance rating', rg.length ? `partite valutate · avversario medio ${Math.round(opp)}` : '')}</div>` +
    `<h4>Come giochi dopo l’ultima partita (stessa sessione)</h4>${['W', 'D', 'L'].map(o => (after[o].length ? wdlRow({ W: 'Dopo una vittoria', D: 'Dopo una patta', L: 'Dopo una sconfitta' }[o], after[o]) : '')).join('')}${wdlLegend()}` +
    `<p class="muted" style="font-size:12px">Se dopo una sconfitta il punteggio crolla, è il segnale del “tilt”: meglio una pausa.</p>` +
    `<hr><h4>Risultati per numero di partita nella sessione</h4>${byIdx.map((xs, i) => (xs.length ? wdlRow(i < 4 ? `${i + 1}ª partita` : '5ª e oltre', xs) : '')).join('')}`);
}

function timeClasses(gs) {
  const rows = ['bullet', 'blitz', 'rapid', 'daily'].map(tc => [tc, gs.filter(x => x.tc === tc)]).filter(([, xs]) => xs.length);
  const delta = xs => { const r = xs.filter(x => x.rated); return r.length > 1 ? r.at(-1).my.rating - r[0].myR : null; };
  return section('tclass', '⚡', 'Per cadenza',
    `<table class="t"><tr><th>Cadenza</th><th class="num">Partite</th><th style="width:26%"></th><th class="num">Punti</th><th class="num">Acc.</th><th class="num">Avv. medio</th><th class="num">Δ rating</th></tr>` +
    rows.map(([tc, xs]) => { const d = delta(xs); return `<tr><td>${tc[0].toUpperCase() + tc.slice(1)}</td><td class="num">${xs.length}</td><td>${wdl(wdlOf(xs), 10)}</td><td class="num">${Math.round(score(xs))}%</td>` +
      `<td class="num">${f1(accOf(xs))}</td><td class="num">${Math.round(avg(xs.map(x => x.oppR)))}</td><td class="num" style="color:${d > 0 ? C.win : d < 0 ? C.loss : 'inherit'}">${d == null ? '–' : (d > 0 ? '+' : '') + d}</td></tr>`; }).join('') + '</table>');
}

function lengthSection(gs) {
  const mv = x => Math.ceil(x.p.plies / 2);
  const B = [[0, 20, 'Meno di 20 mosse'], [20, 30, '20–29 mosse'], [30, 40, '30–39 mosse'], [40, 60, '40–59 mosse'], [60, 1e9, '60 mosse o più']];
  const t = (o, l) => { const xs = gs.filter(x => x.out === o); return `<div class="tile"><div class="l">${l}</div><div class="v">${xs.length ? Math.round(avg(xs.map(mv))) : '–'}</div><div class="s">mosse in media</div></div>`; };
  return section('length', '📏', 'Durata delle partite',
    `<div class="tiles">${t('W', 'Quando vinci')}${t('D', 'Quando pareggi')}${t('L', 'Quando perdi')}</div>` +
    `<h4>Risultati per durata</h4>${B.map(([a, b, l]) => { const xs = gs.filter(x => mv(x) >= a && mv(x) < b); return xs.length ? wdlRow(l, xs) : ''; }).join('')}${wdlLegend()}`);
}

function firstMoves(gs) {
  const fmt = arr => arr.map((m, i) => (i % 2 ? m : `${i / 2 + 1}. ${m}`)).join(' ');
  const table = (xs, key, limit = 6) => { const m = [...group(xs, key)].sort((a, b) => b[1].length - a[1].length).slice(0, limit);
    return m.length ? m.map(([k, ys]) => wdlRow(esc(k), ys)).join('') + wdlLegend() : empty(); };
  const w = gs.filter(x => x.c === 'w' && x.p.first.length), b = gs.filter(x => x.c === 'b' && x.p.first.length >= 2);
  const vs = m => b.filter(x => x.p.first[0] === m);
  return section('firstmoves', '🎬', 'Prime mosse',
    `<h4>Col Bianco: la tua prima mossa</h4>${table(w, x => fmt(x.p.first.slice(0, 1)))}` +
    `<hr><h4>Col Nero contro 1. e4</h4>${table(vs('e4'), x => fmt(x.p.first.slice(0, 2)))}` +
    `<hr><h4>Col Nero contro 1. d4</h4>${table(vs('d4'), x => fmt(x.p.first.slice(0, 2)))}` +
    `<hr><h4>Col Nero contro le altre aperture</h4>${table(b.filter(x => !['e4', 'd4'].includes(x.p.first[0])), x => fmt(x.p.first.slice(0, 1)))}`);
}

function engineAdvanced(gs) {
  const ig = insGames(gs), cv = ig.filter(x => x.ins.maxWin != null);
  // every game with an accuracy (chess.com's or ours), not only the ones analysed here
  const elo = xs => { const v = xs.map(x => estimateElo(x.acc ?? x.ins?.acc, x.oppR, x.tc)).filter(Boolean); return v.length ? avg(v) : null; };
  const ag = gs.filter(x => x.acc != null), ab = timeBuckets(ag);
  if (!ig.length) return section('conversion', '🧠', 'Conversione e rimonte', (ag.length ? `<div class="tiles"><div class="tile"><div class="l">Elo stimato medio</div><div class="v">${Math.round(elo(ag))}</div><div class="s">come hai giocato, su ${ag.length} partite</div></div></div>` : '') + empty(NEED_ENGINE));
  const won = cv.filter(x => x.ins.maxWin >= 80), lost = cv.filter(x => x.ins.minWin <= 20);
  const tile = (v, l, s) => `<div class="tile"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s}</div></div>`;
  const perGame = k => avg(ig.map(x => x.ins.err?.[k] ?? 0));
  return section('conversion', '🧠', 'Conversione e rimonte',
    `<div class="tiles">` +
    tile(won.length ? Math.round(score(won)) + '%' : '–', 'Conversione', `punti nelle ${won.length} partite in cui eri nettamente in vantaggio`) +
    tile(lost.length ? Math.round(score(lost)) + '%' : '–', 'Capacità di salvarti', `punti nelle ${lost.length} partite in cui eri nettamente sotto`) +
    tile(f1(avg(ig.map(x => (x.ins.cls.blunder || 0) + (x.ins.cls.miss || 0)))), 'Errori gravi per partita', 'errori gravi + occasioni perse') +
    tile(elo(ag) ? Math.round(elo(ag)) : '–', 'Elo stimato medio', `come hai giocato, su ${ag.length} partite`) + `</div>` +
    (cv.length ? '' : `<p class="muted" style="font-size:12px">Conversione e rimonte usano le partite analizzate da questa versione: ripremi “Analizza”.</p>`) +
    `<h4>Errori per partita, per fase</h4>${hbars(Object.entries(PHASES).map(([k, it]) => { const v = perGame(k); return { label: it, value: Math.min(100, v * 25), text: v.toFixed(2), color: C.loss }; }))}` +
    (ab.length > 1 ? `<hr><h4>Elo stimato nel tempo</h4>${lines([{ name: 'Elo stimato', color: C.acc, values: ab.map(x => elo(x.xs)) }], ab.map(x => x.label), { fmt: v => Math.round(v) })}<p class="muted" style="font-size:12px">Il rating dei giocatori che di solito giocano con la tua accuratezza alla stessa cadenza. Una partita da sola dice poco; la media su 20+ partite sbaglia in media di circa 300 punti.</p>` : ''));
}

// ---------- weakness map ----------
const ADVICE = {
  'pezzo-in-presa': ['Pezzi lasciati in presa', 'Prima di ogni mossa fai il “controllo di sicurezza”: dopo questa mossa, quali miei pezzi sono attaccati e non abbastanza difesi?'],
  'tattica-mancata': ['Tattiche non viste', 'Ad ogni mossa dell’avversario cerca in ordine scacchi, catture e minacce: spesso c’è materiale gratis.'],
  'matto-mancato': ['Matti non visti', 'Quando il re avversario è scoperto, calcola tutti gli scacchi forzanti prima di scegliere una mossa tranquilla.'],
  'matto-concesso': ['Matti subiti', 'Controlla la sicurezza del tuo re: case deboli intorno, traversa scoperta, pezzi avversari che puntano verso di lui.'],
  posizionale: ['Errori posizionali', 'Nelle posizioni tranquille fatti un piano: pezzo peggiore da migliorare, colonne aperte, debolezze da attaccare.'],
  zeitnot: ['Errori in zeitnot', 'Gestisci l’orologio: meno tempo nelle mosse ovvie, più nei momenti critici; non arrivare sotto il 10%.'],
  finale: ['Errori nei finali', 'Ripassa i finali base (re e pedone, torre contro pedone, Lucena/Philidor): sono punti persi facili da recuperare.'],
};
// Error counts per kind (per 10 games) for one side's records; t = that side's clock (zeitnot errors).
function errCounts(xs, side, clock) {
  const cnt = {}, pieceErr = {}, pieceMoves = {};
  for (const x of xs) {
    const r = x[side];
    for (const [i, , motif, ph, piece] of r.errs) {
      cnt[motif] = (cnt[motif] || 0) + 1;
      if (ph === 'e') cnt.finale = (cnt.finale || 0) + 1;
      if (x[clock]?.used[i]?.[2] < 0.1) cnt.zeitnot = (cnt.zeitnot || 0) + 1;
      pieceErr[piece] = (pieceErr[piece] || 0) + 1;
    }
    for (const [k, [, n]] of Object.entries(r.piece)) pieceMoves[k] = (pieceMoves[k] || 0) + n;
  }
  return { per10: k => (10 * (cnt[k] || 0)) / xs.length, pieceErr, pieceMoves };
}
function weaknesses(gs) {
  const ig = insGames(gs).filter(x => x.ins.errs);
  if (!ig.length) return section('weak', '🩺', 'Punti deboli e piano di allenamento', empty(NEED_ENGINE));
  const me = errCounts(ig, 'ins', 't'), og = ig.filter(x => x.oins?.errs), op = og.length ? errCounts(og, 'oins', 'ot') : null;
  const { pieceErr, pieceMoves } = me;
  // Ranked by how much more often than your opponents you make that error (raw counts alone put "positional
  // errors" first for everyone: at amateur level they are the most common kind on both sides).
  const rank = Object.keys(ADVICE).map(k => ({ k, v: me.per10(k), o: op?.per10(k) })).filter(r => r.v > 0).sort((a, b) => b.v - (b.o ?? 0) - (a.v - (a.o ?? 0)));
  const plan = rank.filter(r => r.o == null || r.v > r.o).slice(0, 3);
  const max = Math.max(...rank.map(r => Math.max(r.v, r.o ?? 0)), 0.1);
  const link = k => (k === 'zeitnot' || k === 'finale' ? '' : ` · <a href="puzzles.html?motif=${k}" style="color:var(--green);font-weight:700">allenati su questi puzzle ›</a>`);
  return section('weak', '🩺', 'Punti deboli e piano di allenamento',
    `<p class="muted" style="margin-top:-6px">Su ${ig.length} partite analizzate: quanti errori di ogni tipo fai ogni 10 partite (barra rossa) e quanti ne fanno i tuoi avversari nelle stesse partite (barra grigia). In ordine: prima dove sbagli più di loro.</p>` +
    rank.map(r => `<div class="hbar" style="grid-template-columns:190px 1fr 110px"><span>${ADVICE[r.k][0]}</span><div style="display:grid;gap:2px"><div class="track" style="height:9px"><div class="fill" style="width:${(100 * r.v) / max}%;background:${C.loss}"></div></div>` +
      (r.o != null ? `<div class="track" style="height:5px"><div class="fill" style="width:${(100 * r.o) / max}%;background:${C.draw}"></div></div>` : '') + `</div>` +
      `<span class="num">${r.v.toFixed(1)}${r.o != null ? ` <span class="muted">avv. ${r.o.toFixed(1)}</span>` : ''}</span></div>`).join('') +
    `<hr><h4>Il tuo piano per le prossime settimane</h4>` +
    (plan.length ? '' : '<p class="muted">Non c’è un tipo di errore che fai più dei tuoi avversari: allenati sui più frequenti.</p>') +
    (plan.length ? plan : rank.slice(0, 3)).map((r, i) => `<div class="tile" style="margin:8px 0"><div class="l">Priorità ${i + 1} · ${r.v.toFixed(1)} ogni 10 partite${r.o != null ? ` (avversari ${r.o.toFixed(1)})` : ''}</div><div style="font-weight:800;font-size:16px;margin:2px 0">${ADVICE[r.k][0]}</div><div class="s">${ADVICE[r.k][1]}${link(r.k)}</div></div>`).join('') +
    `<hr><h4>Con quali pezzi sbagli di più</h4>${hbars('pnbrqk'.split('').filter(k => pieceMoves[k]).map(k => { const v = (100 * (pieceErr[k] || 0)) / pieceMoves[k]; return { label: PIECES[k], value: Math.min(100, v * 10), text: v.toFixed(1) + '%', n: (pieceErr[k] || 0) + ' errori', color: C.loss }; }))}` +
    `<p class="muted" style="font-size:12px">Percentuale delle mosse di quel pezzo che sono errori, errori gravi o occasioni perse.</p>`);
}

// ---------- your style ----------
function styleCtx(gs) {
  const tcs = [...group(gs, x => x.tc)].map(([k, xs]) => `${xs.length} ${k}`).join(', ');
  const ratings = ['bullet', 'blitz', 'rapid'].map(k => stats?.['chess_' + k]?.last?.rating && `${k} ${stats['chess_' + k].last.rating}`).filter(Boolean).join(', ');
  const fav = c => [...group(gs.filter(x => x.c === c), x => x.family)].sort((a, b) => b[1].length - a[1].length).slice(0, 3)
    .map(([k, xs]) => `${k} (${xs.length} partite, ${Math.round(score(xs))}% punti)`).join('; ');
  const w = gs.filter(x => x.c === 'w' && x.p.first[0]), top = [...group(w, x => x.p.first[0])].sort((a, b) => b[1].length - a[1].length)[0];
  return {
    summary: `${gs.length} partite (${tcs}); rating attuale ${ratings || 'n.d.'}; ${cnt(gs, 'W')} vinte, ${cnt(gs, 'D')} patte, ${cnt(gs, 'L')} perse; ${insGames(gs).filter(x => x.oins).length} partite analizzate con Stockfish.`,
    openings: `col Bianco ${fav('w') || 'n.d.'}${top ? `; prima mossa più usata 1.${top[0]} (${Math.round(pct(top[1].length, w.length))}%)` : ''}. Col Nero ${fav('b') || 'n.d.'}.`,
  };
}
function styleSection(gs) {
  const T = styleTraits(gs), saved = store.get('style:' + user), c = getCoach();
  const row = t => `<tr><td>${t.label}</td><td class="num"><b>${t.fmt(t.you)}</b></td><td class="num">${t.fmt(t.opp)}<div class="sub">${t.ref}</div></td><td class="num">${t.n}<div class="sub">${t.unit}</div></td>` +
    `<td class="num"><span class="chip" style="background:${VERDICT[t.verdict][1]}">${t.kind === 'style' ? (t.verdict === 'same' ? 'Come loro' : t.verdict.startsWith('plus') ? 'Più di loro' : 'Meno di loro') : VERDICT[t.verdict][0]}</span></td></tr>`;
  const order = ['plus', 'minus', 'plus?', 'minus?', 'same'];
  const skills = T.filter(t => t.kind === 'skill').sort((a, b) => order.indexOf(a.verdict) - order.indexOf(b.verdict) || Math.abs(b.z) - Math.abs(a.z));
  const head = '<tr><th></th><th class="num">Tu</th><th class="num">Confronto</th><th class="num">Su</th><th></th></tr>';
  const V = verdicts(T), li = t => `<li>${esc(traitLine(t))}${t.verdict.endsWith('?') ? ' <span class="muted">(indizio)</span>' : ''}</li>`;
  const ai = styleAI.busy ? `<p class="muted">🧠 Il coach sta scrivendo la descrizione… (meno di un minuto)</p>`
    : saved?.text ? `<p>${esc(saved.text)}</p><div class="muted" style="font-size:12px">Descrizione scritta dal coach AI il ${new Date(saved.t).toLocaleDateString('it-IT')} su ${saved.n} partite, usando solo i dati qui sotto.</div>` : '';
  return section('style', '🧬', 'Il tuo stile di gioco',
    `<div class="split"><div><div class="muted">Profilo calcolato dalle tue partite</div><div class="bignum" style="font-size:30px">${archetype(T)}</div></div>` +
    (c.backend === 'off' ? '<div class="muted">Attiva il coach AI (⚙ nell’analisi partita) per la descrizione scritta.</div>'
      : `<button class="btn small${saved?.text ? '' : ' primary'}" id="styleBtn"${styleAI.busy ? ' disabled' : ''}>🧠 ${saved?.text ? 'Riscrivi la descrizione' : 'Descrivi il mio stile'}</button>`) + `</div>` +
    (styleAI.err ? `<div class="err">${esc(styleAI.err)}</div>` : '') +
    (T.length ? `<div class="ai">${ai}<h5>💪 Punti di forza</h5>${V.strong.length ? `<ul>${V.strong.map(li).join('')}</ul>` : '<p class="muted">Nessuno chiaro per ora: in tutto il resto sei in linea con i tuoi avversari.</p>'}` +
      `<h5>⚠️ Punti deboli</h5>${V.weak.length ? `<ul>${V.weak.map(li).join('')}</ul>` : '<p class="muted">Nessuno chiaro per ora.</p>'}` +
      (V.train.length ? `<h5>🎯 Da allenare</h5><ul>${V.train.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '') + `</div>` : '') +
    `<p class="muted" style="font-size:12px">Niente è inventato: ogni riga confronta te con i <b>tuoi avversari nelle stesse partite</b> (stesso livello e cadenza) o con i <b>punti previsti dal rating</b>. ` +
    `“Punto di forza/debole” solo se la differenza è statisticamente chiara (oltre il 95%); “Tendenza” = indizio da confermare con più partite. Il coach AI scrive solo la descrizione, partendo da questa tabella.</p>` +
    (T.length ? `<h4>Abilità</h4><table class="t">${head}${skills.map(row).join('')}</table><h4>Abitudini</h4><table class="t">${head}${T.filter(t => t.kind === 'style').map(row).join('')}</table>`
      : empty('Servono almeno 8 partite (e qualche partita analizzata col motore) per il profilo.')));
}
async function writeStyle() {
  if (bulk && getCoach().backend === 'ollama') { styleAI = { busy: false, err: 'Aspetta che finisca l’analisi col motore: su questo Mac non c’è memoria per entrambi.' }; return render(); }
  const gs = view(), T = styleTraits(gs);
  styleAI = { busy: true, err: '' };
  render();
  try {
    const text = (await ask(styleFacts(T, styleCtx(gs)), STYLE_SYSTEM)).replace(/\s*\n+\s*/g, ' ').replace(/[*#]/g, '');
    store.set('style:' + user, { text, t: Date.now(), n: gs.length });
    styleAI = { busy: false, err: '' };
  } catch (e) { styleAI = { busy: false, err: e.message }; }
  const y = scrollY; render(); scrollTo(0, y);
}

const NAV = [
  ['style', '🧬', 'Il tuo stile', []],
  ['weak', '🩺', 'Punti deboli', []],
  ['cat-games', '🎯', 'Partite', [['highlights', 'In breve'], ['overview', 'Panoramica'], ['rating', 'Rating'], ['results', 'Risultati'], ['shapes', 'Forme di partita'], ['phases', 'Fasi']]],
  ['cat-open', '📖', 'Aperture', [['openings', 'Rendimento'], ['mastery', 'Padronanza']]],
  ['tactics', '⚔️', 'Tattica', []],
  ['cat-moves', '♟', 'Mosse', [['quality', 'Qualità'], ['pieces', 'Pezzi'], ['castling', 'Arrocco']]],
  ['time', '⏱️', 'Tempo', []],
  ['cat-cal', '📅', 'Calendario', [['calendar', 'Ora del giorno'], ['weekday', 'Giorno della settimana']]],
  ['opponents', '👥', 'Avversari', []],
  ['cat-adv', '🧠', 'Analisi avanzate', [['streaks', 'Forma e serie'], ['conversion', 'Conversione e rimonte'], ['tclass', 'Per cadenza'], ['length', 'Durata'], ['firstmoves', 'Prime mosse']]],
  ['games', '📋', 'Partite recenti', []],
];

function render() {
  const gs = view();
  const per = $('period').selectedOptions[0].text;
  $('nav').innerHTML = `<div class="sum"><div><span>Periodo</span>${per}</div><div style="text-align:right"><span>Partite</span>${gs.length.toLocaleString('it-IT')}</div></div>` +
    NAV.map(([id, ic, l, subs]) => `<a href="#${id}">${ic} ${l}</a>` + subs.map(([s, sl]) => `<a class="subl" href="#${s}">${sl}</a>`).join('')).join('');
  if (!gs.length) { $('out').innerHTML = section('none', '🤷', 'Nessuna partita', empty('Nessuna partita con questi filtri.')); return; }
  $('out').innerHTML =
    cat('cat-style', '🧬', 'Il tuo stile', 'Chi sei alla scacchiera, con i numeri') + styleSection(gs) +
    cat('cat-weak', '🩺', 'Punti deboli', 'Su cosa allenarti per migliorare') + weaknesses(gs) +
    cat('cat-games', '🎯', 'Partite', 'Come stai giocando?') + highlights(gs) + overview(gs) + ratingSection(gs) + results(gs) + shapes(gs) + phases(gs) +
    cat('cat-open', '📖', 'Aperture', 'Come giochi le aperture?') + openings(gs) +
    cat('cat-tactics', '⚔️', 'Tattica', 'Quanto spesso trovi le mosse vincenti?') + tactics(gs) +
    cat('cat-moves', '♟', 'Mosse', 'Punti di forza e cose da migliorare') + movesSection(gs) +
    cat('cat-time', '⏱️', 'Tempo', 'Come usi l’orologio?') + timeSection(gs) +
    cat('cat-cal', '📅', 'Calendario', 'Quando giochi meglio?') + calendar(gs) +
    cat('cat-opp', '👥', 'Avversari', 'Contro chi vinci e perdi') + opponents(gs) +
    cat('cat-adv', '🧠', 'Analisi avanzate', 'Forma, tilt, conversione e abitudini') + form(gs) + engineAdvanced(gs) + timeClasses(gs) + lengthSection(gs) + firstMoves(gs) +
    gamesList(gs);
  mountMinis();
  if ($('styleBtn')) $('styleBtn').onclick = writeStyle;
}

// Analysed = Insights record with per-move data AND the evaluations cached for an instant Game Review.
const analysed = x => x.ins?.at && localStorage.getItem('rev:' + x.id) !== null;

function renderEngineBar() {
  const gs = view(), done = gs.filter(analysed).length;
  if (bulk) {
    const p = bulk.total ? ((bulk.done + (bulk.plies ? bulk.ply / bulk.plies : 0)) / bulk.total) * 100 : 0;
    $('engine').innerHTML = `<b>Analisi motore</b><span class="muted">partita ${Math.min(bulk.done + 1, bulk.total)}/${bulk.total}${bulk.kind === 'asm' ? ' · modalità compatibilità' : ''}</span>` +
      `<div class="progress"><div style="width:${p}%"></div></div><button class="btn small" id="stop">Stop</button>`;
    $('stop').onclick = () => (bulk.stop = true);
    return;
  }
  $('engine').innerHTML = `<b>Analisi motore</b><span class="muted">${done}/${gs.length} partite analizzate · serve per accuratezza per fase/pezzo, tattica, qualità mosse e forme</span>` +
    `<span style="margin-left:auto;display:flex;gap:8px"><button class="btn small primary" id="an20">Analizza 20 partite</button><button class="btn small" id="anAll">Analizza tutte</button></span>`;
  $('an20').onclick = () => analyzeMany(20);
  $('anAll').onclick = () => analyzeMany(Infinity);
}

async function analyzeMany(limit) {
  const todo = view().filter(x => !analysed(x)).reverse().slice(0, limit); // newest first; also records from older versions
  if (!todo.length) return;
  bulk = { stop: false, done: 0, total: todo.length };
  renderEngineBar();
  const engine = new Engine();
  try {
    await engine.ready;
    bulk.kind = engine.kind;
    const depth = engine.kind === 'asm' ? 9 : 12; // ponytail: shallow on purpose for bulk; Game Review uses 16
    let last = 0;
    for (const x of todo) {
      const gm = buildGame({ tcn: x.g.tcn, setup: x.g.initial_setup }), fens = [gm.start, ...gm.moves.map(m => m.after)], ev = [];
      const reviewed = store.get('rev:' + x.id)?.evals; // a Game Review already ran (deeper): reuse it
      bulk.plies = fens.length;
      for (let i = 0; i < fens.length && !bulk.stop; i++) {
        ev[i] = reviewed?.[i] ?? terminalLines(fens[i]) ?? await engine.analyze(fens[i], depth);
        bulk.ply = i;
        if (i % 5 === 0) renderEngineBar();
      }
      if (bulk.stop) break;
      const zb = x.tc === 'daily' ? null : clockBefore(pgnClocks(x.g.pgn), +String(x.g.time_control).split('+')[0]);
      const res = gm.moves.map((m, k) => applyZeitnot(classifyPly(m, ev[k], ev[k + 1], k, x.book, x.g[m.color === 'w' ? 'white' : 'black'].rating, ev[k - 1]), zb?.[k]));
      const rec = { t: x.end, w: summarize(gm.moves, ev, res, 'w'), b: summarize(gm.moves, ev, res, 'b') };
      store.set('ins4:' + x.id, rec);
      // keep the evaluations too, in the Game Review's format: opening this game's review is then instant
      if (!reviewed) store.set('rev:' + x.id, { depth, evals: ev.map(ls => ls.map(l => ({ ...l, pv: (l.pv || []).slice(0, 4) }))) });
      store.set('puz:' + x.id, puzzlesOf(gm.moves, ev, res, x.c, x.id));
      for (const y of all) if (y.id === x.id) { y.ins = rec[y.c]; y.oins = rec[y.c === 'w' ? 'b' : 'w']; y.acc ??= y.ins.acc; }
      bulk.done++;
      if (Date.now() - last > 3000) { render(); last = Date.now(); } // keep scrolling smooth
    }
  } catch (e) {
    alert('Motore non disponibile: ' + e.message);
  }
  engine.terminate();
  bulk = null;
  renderEngineBar();
  render();
}

document.addEventListener('click', ev => {
  const t = ev.target.closest('[data-tab]');
  if (!t) return;
  const [g, v] = t.dataset.tab.split(':');
  if (g === 'cls') { tabs.cls = tabs.cls === v ? null : v; tabs.clsn = 24; } else tabs[g] = g === 'clsn' ? +v : v;
  const y = scrollY;
  render();
  scrollTo(0, y);
});
$('form').addEventListener('submit', ev => { ev.preventDefault(); load().catch(e => status('⚠️ ' + e.message)); });
for (const id of ['type', 'tc']) $(id).addEventListener('change', () => { if (all.length) { render(); if (!bulk) renderEngineBar(); } });
$('period').addEventListener('change', () => $('form').requestSubmit());
enableTips();
$('user').value = new URLSearchParams(location.search).get('u') || store.get('user') || '';
if ($('user').value) $('form').requestSubmit();
