import { Chessground } from './lib/chessground.js';
import { Chess } from './lib/chess.js';
import { Engine } from './engine.js';
import { store } from './store.js';
import { icon, boardIcon, navIcon } from './icons.js';
import { ask, getCoach, setCoach, ollamaModels, warmUp } from './coach.js';
import { playMove } from './sounds.js';
import { BOARDS, PIECE_SETS, getTheme, setTheme, applyTheme, BRUSHES } from './prefs.js';
import {
  CLS, PIECES, PHASES, timeClass, clockBefore, applyZeitnot, ZEITNOT_S, buildGame, openingFromEco, classifyPly, gameAccuracy, whiteEval, terminalLines, uciOf, phaseOf, pieceAt, summarize, estimateElo, puzzlesOf, motifOf, pvSan, MOTIFS,
} from './analysis.js';

const DEPTH = { wasm: 16, asm: 12 }; // ponytail: fixed depths (~0.4 s/position WASM); add a selector if deeper reviews are wanted
const LIVE_DEPTH = { wasm: 18, asm: 13 };
const NOTABLE = ['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'];
const WORSE = ['inaccuracy', 'mistake', 'miss', 'blunder'];
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// ---------- game ----------
let info;
try { info = JSON.parse(decodeURIComponent(location.hash.slice(1))); } catch { info = null; }
if (!info?.tcn && !info?.pgn) {
  $('body').innerHTML = '<div class="err">Nessuna partita da analizzare.</div>';
  throw new Error('missing game in URL hash');
}
const game = buildGame(info);
const h = game.headers;
const white = info.white || h.White || 'Bianco', black = info.black || h.Black || 'Nero';
const opening = openingFromEco(info.eco || h.ECOUrl || '');
const result = info.result || h.Result || '*';
const tcls = info.tc || timeClass(info.timeControl || h.TimeControl); // bullet / blitz / rapid / daily, for the Elo estimate
const zclock = tcls === 'daily' ? null : clockBefore(info.clk, info.base); // seconds before each ply: time trouble counts less
const me = (info.me || store.get('user') || '').toLowerCase();
let orientation = me && black.toLowerCase() === me ? 'black' : 'white';
const moves = game.moves, N = moves.length;
const fens = [game.start, ...moves.map(m => m.after)];
const evals = [], res = [];
let cur = Math.min(+info.ply || 0, N), mode = cur ? 'review' : 'summary', variation = null, showBest = true, retry = false, engineError = null, analysing = true;
document.title = `${white} vs ${black} · Analisi partita`;

// ---------- players ----------
const players = {
  white: { name: white, elo: info.whiteElo || h.WhiteElo, score: result === '1-0' ? '1' : result === '0-1' ? '0' : result === '*' ? '' : '½' },
  black: { name: black, elo: info.blackElo || h.BlackElo, score: result === '0-1' ? '1' : result === '1-0' ? '0' : result === '*' ? '' : '½' },
};
const flag = cc => cc && cc.length === 2 ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1a5 + c.charCodeAt(0))) : '';
function renderPlayers() {
  const bar = c => {
    const p = players[c];
    const av = p.avatar ? `<div class="av" style="background-image:url('${esc(p.avatar)}')"></div>` : `<div class="av">${esc(p.name[0]?.toUpperCase())}</div>`;
    return `${av}<div>${p.title ? `<span class="title" style="background:#7a3040;border-radius:3px;padding:0 4px;font-size:12px;font-weight:800;margin-right:5px">${esc(p.title)}</span>` : ''}` +
      `<span class="nm">${esc(p.name)}</span><span class="rt">${p.elo ? '(' + esc(p.elo) + ')' : ''}</span> ${flag(p.country)}</div><div class="res">${p.score}</div>`;
  };
  $('ptop').innerHTML = bar(orientation === 'white' ? 'black' : 'white');
  $('pbot').innerHTML = bar(orientation);
}
renderPlayers();
for (const c of ['white', 'black']) { // avatar/title/flag from the public API (optional)
  fetch(`https://api.chess.com/pub/player/${encodeURIComponent(players[c].name.toLowerCase())}`).then(r => r.ok ? r.json() : null).then(p => {
    if (!p) return;
    Object.assign(players[c], { avatar: p.avatar, title: p.title, country: p.country?.split('/').pop() });
    renderPlayers();
  }).catch(() => {});
}

// ---------- appearance ----------
applyTheme();
function renderPrefs() {
  const t = getTheme();
  $('boards').innerHTML = Object.entries(BOARDS).map(([k, [name, l, d]]) =>
    `<button data-b="${k}" title="${name}" class="${t.board === k ? 'on' : ''}" style="background:repeating-conic-gradient(${d} 0% 25%, ${l} 0% 50%) 0 0/50% 50%"></button>`).join('');
  $('pieces').innerHTML = Object.entries(PIECE_SETS).map(([k, n]) => `<option value="${k}"${t.pieces === k ? ' selected' : ''}>${n}</option>`).join('');
  $('sound').checked = t.sound !== false;
  $('pprev').innerHTML = ['wK', 'wQ', 'wN', 'bK', 'bQ', 'bN'].map(p => `<img src="pieces/${t.pieces}/${p}.svg" alt="">`).join('');
}
function renderCoachPrefs() {
  const c = getCoach();
  $('cbackend').value = c.backend;
  $('cmodel').value = c.model;
  $('ckey').value = c.apiKey;
  $('cclaude').value = c.claudeModel;
  $('coll').hidden = c.backend !== 'ollama';
  $('ccl').hidden = c.backend !== 'claude';
  ollamaModels().then(ms => { $('cmodels').innerHTML = ms.map(m => `<option value="${esc(m)}">`).join(''); }).catch(() => {});
}
$('gear').onclick = () => { renderPrefs(); renderCoachPrefs(); $('prefs').showModal(); };
$('cbackend').onchange = ev => { setCoach({ backend: ev.target.value }); renderCoachPrefs(); rerender(); };
$('cmodel').onchange = ev => setCoach({ model: ev.target.value.trim() });
$('ckey').onchange = ev => setCoach({ apiKey: ev.target.value.trim() });
$('cclaude').onchange = ev => setCoach({ claudeModel: ev.target.value.trim() });
$('boards').onclick = ev => { const b = ev.target.closest('[data-b]')?.dataset.b; if (b) { setTheme({ board: b }); renderPrefs(); } };
$('pieces').onchange = ev => { setTheme({ pieces: ev.target.value }); renderPrefs(); };
$('sound').onchange = ev => setTheme({ sound: ev.target.checked });

// ---------- board ----------
const cg = Chessground($('board'), { drawable: { brushes: BRUSHES },
  orientation, coordinates: true, animation: { duration: 260 },
  movable: { free: false, showDests: true, events: { after: onMove } },
  premovable: { enabled: false }, highlight: { lastMove: true, check: true },
});
function setBoard(fen, lastMove, shapes = []) {
  const c = new Chess(fen), dests = new Map(), turn = c.turn() === 'w' ? 'white' : 'black';
  for (const m of c.moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) || []), m.to]);
  cg.set({ fen, lastMove, check: c.inCheck(), turnColor: turn, movable: { color: turn, dests } });
  cg.setAutoShapes(shapes);
}
function setEval(lines, fen) {
  $('evalbar').classList.toggle('flip', orientation === 'black');
  if (!lines) return;
  const e = whiteEval(lines, fen), lbl = $('evaltext'), whiteUp = e.win >= 50;
  $('evalfill').style.height = e.win + '%';
  lbl.textContent = e.label.replace(/^[+-]/, '');
  const atBottom = whiteUp === (orientation === 'white');
  Object.assign(lbl.style, { top: atBottom ? '' : '4px', bottom: atBottom ? '4px' : '', color: whiteUp ? '#2a2446' : '#fff' });
}

// ---------- helpers ----------
const badge = (k, cls = '') => icon(k, cls === 'lg' ? 26 : 20);
const moveNo = m => m.before.split(' ')[5] + (m.color === 'w' ? '. ' : '... ');
const sanOf = (fen, uci) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return ''; } };
const ART = { p: 'il pedone', n: 'il cavallo', b: 'l’alfiere', r: 'la torre', q: 'la donna' };
const side = c => (c === 'w' ? white : black);
const evalLabel = i => (evals[i] ? whiteEval(evals[i], fens[i]).label : '');
const accOf = c => gameAccuracy(res.filter((r, k) => r && moves[k].color === c).map(r => r.acc));

const PHRASE = {
  brilliant: 'è una mossa brillante!', great: 'è una grande mossa!', best: 'è la mossa migliore.', excellent: 'è eccellente.',
  good: 'è buona.', book: 'è una mossa di teoria.', inaccuracy: 'è un’imprecisione.', mistake: 'è un errore.',
  miss: 'è un’occasione persa.', blunder: 'è un errore grave.',
};
// Coach line for one move (template-based; chess.com's coach is a closed model).
function coachMove(k) {
  const m = moves[k], r = res[k];
  if (!r) return `<b>${moveNo(m)}${m.san}</b> · analisi in corso…`;
  const PHR = PHRASE;
  const before = evals[k][0], after = evals[k + 1][0], tips = [];
  if (r.cls === 'brilliant') tips.push('Sacrifica materiale ma la posizione regge: ottimo calcolo.');
  if (r.cls === 'great') tips.push('Era l’unica mossa che teneva il vantaggio.');
  if (r.cls === 'book' && opening.name) tips.push(opening.name + '.');
  if (before.mate > 0 && !(after.mate != null && after.mate <= 0)) tips.push(`C’era matto in ${before.mate}!`);
  if (after.mate > 0) tips.push(`Ora l’avversario ha matto in ${after.mate}.`);
  else if (WORSE.includes(r.cls) && after.pv?.[0]) {
    const cap = pieceAt(m.after, after.pv[0].slice(2, 4));
    if (cap && cap !== 'k') tips.push(`Lascia ${ART[cap]} in presa.`);
  }
  if (r.cls === 'miss') tips.push('Potevi punire l’errore dell’avversario.');
  if (WORSE.includes(r.cls) && r.best) tips.push(`Era meglio <b>${r.best}</b>.`);
  else if (['excellent', 'good'].includes(r.cls) && r.best) tips.push(`Il motore preferiva <b>${r.best}</b> (freccia arancione).`);
  return `<span class="eval">${evalLabel(k + 1)}</span>${badge(r.cls)} <b>${moveNo(m)}${m.san}</b> ${PHR[r.cls]}<br>${tips.join(' ')}`;
}

function coachSummary() {
  if (engineError) return 'Non riesco ad avviare il motore in questo browser.';
  const done = res.filter(Boolean).length;
  const win = result === '1-0' ? `${white} ha vinto` : result === '0-1' ? `${black} ha vinto` : result === '*' ? 'Partita' : 'Patta';
  let s = `${opening.name ? `<b>${esc(opening.name)}</b>. ` : ''}${win} in ${Math.ceil(N / 2)} mosse.`;
  if (analysing) return s + `<br>Sto analizzando la partita… (${done}/${N})`;
  const key = res.reduce((b, r, k) => (r && r.cls !== 'book' && (!res[b] || r.loss > res[b].loss) ? k : b), 0);
  if (res[key]?.loss >= 0.1) s += `<br>Momento chiave: <b>${moveNo(moves[key])}${moves[key].san}</b> di ${esc(side(moves[key].color))} (${CLS[res[key].cls].it.toLowerCase()}).`;
  const aw = accOf('w'), ab = accOf('b');
  if (aw != null && ab != null) s += `<br>${esc(aw > ab ? white : black)} ha giocato con più precisione.`;
  return s;
}

// ---------- AI coach (wording by an LLM, facts by Stockfish) ----------
const aiText = (info.id && store.get('coach:' + info.id)) || {};
const aiBusy = new Set();
// Engine score in words, so a small model can't misread the sign.
function evalWords(i) {
  const e = whiteEval(evals[i], fens[i]), w = e.win;
  const who = w >= 50 ? 'il Bianco' : 'il Nero', d = Math.abs(w - 50);
  return (e.label.includes('#') ? `${who} ha un matto forzato` : d < 8 ? 'posizione equilibrata' : d < 20 ? `${who} sta leggermente meglio` : d < 35 ? `${who} sta chiaramente meglio` : `${who} sta vincendo`) + ` (${e.label})`;
}
function factsMove(k) {
  const m = moves[k], r = res[k], before = evals[k], after = evals[k + 1], who = m.color === 'w' ? 'Bianco' : 'Nero', bad = WORSE.includes(r.cls);
  const f = [`Mossa giocata dal ${who}: ${moveNo(m)}${m.san} (giudizio del motore: ${CLS[r.cls].it.toLowerCase()})`,
    `Situazione prima della mossa: ${evalWords(k)}; dopo la mossa: ${evalWords(k + 1)}`,
    `Fase: ${PHASES[phaseOf(m.before, k)].toLowerCase()}${opening.name ? `; apertura: ${opening.name}` : ''}`];
  if (m.captured) f.push(`La mossa cattura ${ART[m.captured] ?? 'un pezzo'}.`);
  const bestLine = pvSan(m.before, before[0].pv, 5), reply = pvSan(m.after, after[0].pv, 4);
  if (uciOf(m) !== before[0].pv?.[0] && bestLine.length) f.push(`Al posto di ${moveNo(m)}${m.san} il motore consiglia ${moveNo(m)}${bestLine[0]} (seguito: ${bestLine.join(' ')})`);
  else if (reply.length) f.push(`È la scelta del motore; seguito previsto: ${reply.join(' ')}`);
  if (bad && reply.length) f.push(`Migliore risposta dell’avversario dopo la mossa: ${reply[0]} (seguito: ${reply.join(' ')})`);
  if (bad) f.push(`Tipo di errore: ${MOTIFS[motifOf(m, before, after)].toLowerCase()}`);
  if (before[0].mate > 0) f.push(`Prima della mossa c’era un matto forzato in ${before[0].mate}.`);
  if (after[0].mate > 0) f.push(`Dopo la mossa l’avversario ha un matto forzato in ${after[0].mate}.`);
  if (r.cls === 'brilliant') f.push('È un sacrificio di materiale corretto.');
  if (r.cls === 'great') f.push('Era l’unica mossa buona: le alternative peggioravano molto la posizione.');
  return 'Fatti dal motore:\n' + f.map(x => '- ' + x).join('\n') + `\nSpiega al giocatore ${bad ? 'perché la mossa è un errore e cosa andava fatto' : 'perché la mossa è buona e qual è l’idea'}.`;
}
function factsSummary() {
  const errs = c => res.map((r, k) => [r, k]).filter(([r, k]) => r && moves[k].color === c && WORSE.includes(r.cls)).sort((a, b) => b[0].loss - a[0].loss).slice(0, 3)
    .map(([r, k]) => `${moveNo(moves[k])}${moves[k].san} (${CLS[r.cls].it.toLowerCase()}, ${MOTIFS[motifOf(moves[k], evals[k], evals[k + 1])].toLowerCase()}${r.best ? `, meglio ${r.best}` : ''})`).join('; ') || 'nessuno';
  return `Fatti dal motore sulla partita:\n- ${white} (Bianco) contro ${black} (Nero), risultato ${result}${opening.name ? `, apertura ${opening.name}` : ''}, ${Math.ceil(N / 2)} mosse\n` +
    `- Accuratezza: Bianco ${accOf('w')?.toFixed(1)}, Nero ${accOf('b')?.toFixed(1)}\n- Errori principali del Bianco: ${errs('w')}\n- Errori principali del Nero: ${errs('b')}\n` +
    'Scrivi un breve commento della partita (come è andata, il momento decisivo) e un consiglio di allenamento per ciascun giocatore.';
}
// One request at a time (a local model on 8 GB can't run two); urgent = the move on screen jumps the queue.
const aiQueue = [];
let aiRun = false;
const autoAI = () => getCoach().backend === 'ollama'; // local and free: explanations appear without clicking
function explain(key, facts, urgent = true) {
  if (aiText[key] || aiBusy.has(key)) return;
  const i = aiQueue.findIndex(q => q.key === key);
  if (i >= 0) { if (urgent) aiQueue.unshift(...aiQueue.splice(i, 1)); } else aiQueue[urgent ? 'unshift' : 'push']({ key, facts });
  rerender();
  pump();
}
async function pump() {
  // 8 GB Macs: the local model (~5 GB) and Stockfish can't start together (Stockfish stalled): AI waits for the analysis.
  if (aiRun || !aiQueue.length || (analysing && autoAI())) return;
  aiRun = true;
  const { key, facts } = aiQueue.shift();
  aiBusy.add(key);
  rerender();
  try {
    aiText[key] = await ask(facts);
    if (info.id) store.set('coach:' + info.id, aiText);
  } catch (e) { aiText[key] = '⚠️ ' + e.message; aiQueue.length = 0; } // coach down: stop the background queue
  aiBusy.delete(key);
  rerender();
  if (aiText[key]?.startsWith('⚠️')) delete aiText[key]; // errors are shown once, not cached
  aiRun = false;
  pump();
}
const rerender = () => (mode === 'review' && !variation && !retry ? renderReview() : mode === 'summary' ? renderSummary() : null);
const aiBlock = key => (aiBusy.has(key) || aiQueue.some(q => q.key === key) ? `<div class="ai">🧠 Il coach ${analysing && autoAI() ? 'scriverà la spiegazione appena finisce l’analisi…' : 'sta preparando la spiegazione…'}</div>` : aiText[key] ? `<div class="ai">🧠 ${esc(aiText[key])}</div>` : '');

// ---------- render ----------
function graphSvg() {
  const xs = i => (N ? (i / N) * 100 : 0);
  const pts = evals.map((l, i) => `${xs(i)},${100 - whiteEval(l, fens[i]).win}`);
  const dots = res.map((r, k) => {
    if (!r || !NOTABLE.includes(r.cls)) return '';
    const y = 100 - whiteEval(evals[k + 1], fens[k + 1]).win;
    return `<line x1="${xs(k + 1)}" x2="${xs(k + 1)}" y1="${y}" y2="${y}" stroke="${CLS[r.cls].color}" stroke-width="7" stroke-linecap="round" vector-effect="non-scaling-stroke"/>`;
  }).join('');
  return `<svg id="graph" viewBox="0 0 100 100" preserveAspectRatio="none"><rect width="100" height="100" fill="#2a2446"/>` +
    (pts.length > 1 ? `<polygon fill="#fff" points="0,100 ${pts.filter(Boolean).join(' ')} ${xs(evals.length - 1)},100"/>` : '') +
    `<line x1="0" x2="100" y1="50" y2="50" stroke="#7c838d" stroke-width="1" vector-effect="non-scaling-stroke"/>` +
    (mode === 'review' ? `<line x1="${xs(cur)}" x2="${xs(cur)}" y1="0" y2="100" stroke="#ec4899" stroke-width="2" vector-effect="non-scaling-stroke"/>` : '') + dots + '</svg>';
}

function phaseBadge(c, ph) {
  const accs = res.filter((r, k) => r && moves[k].color === c && phaseOf(moves[k].before, k) === ph).map(r => r.acc);
  if (!accs.length) return '<span class="muted">–</span>';
  const a = gameAccuracy(accs);
  const k = a >= 90 ? 'best' : a >= 80 ? 'excellent' : a >= 70 ? 'good' : a >= 60 ? 'inaccuracy' : a >= 45 ? 'mistake' : 'blunder';
  return `<span title="${a.toFixed(1)}">${badge(k, 'lg')}</span>`;
}

function renderSummary() {
  const count = (c, k) => res.filter((r, i) => r && r.cls === k && moves[i].color === c).length;
  const fmt = a => (a == null ? '–' : a.toFixed(1));
  $('headTitle').textContent = 'Analisi partita';
  $('body').classList.remove('rev');
  $('body').innerHTML =
    `<div class="coach"><div class="face">♞</div><div class="bubble">${coachSummary()}${aiBlock('sum')}` +
    (analysing || aiText.sum || aiBusy.has('sum') || getCoach().backend === 'off' ? '' : `<div class="acts"><button class="btn small" id="aisum">🧠 Commento del coach AI</button></div>`) + `</div></div>` +
    (engineError ? `<div class="err"><b>Motore non disponibile.</b><br>${esc(engineError)}<br>Mandami uno screenshot di questo riquadro.</div>` : '') +
    (analysing ? `<div class="progress"><div style="width:${(100 * evals.filter(Boolean).length) / (N + 1)}%"></div></div>` : '') +
    graphSvg() +
    `<div class="players"><div></div><div class="h">${esc(white)}</div><div class="h">${esc(black)}</div>` +
    `<div class="muted" style="font-weight:700">Accuratezza</div><div class="accbox w">${fmt(accOf('w'))}</div><div class="accbox b">${fmt(accOf('b'))}</div>` +
    (analysing ? '' : `<div class="muted" style="font-weight:700" title="Il rating dei giocatori che di solito giocano con questa accuratezza a questa cadenza. Su una sola partita è indicativo (può sbagliare di parecchie centinaia di punti): la media su molte partite negli Insights è più affidabile.">Elo stimato</div>` +
      `<div class="accbox w" style="font-size:17px">${estimateElo(accOf('w'), +players.black.elo, tcls) ?? '–'}</div><div class="accbox b" style="font-size:17px">${estimateElo(accOf('b'), +players.white.elo, tcls) ?? '–'}</div>`) + `</div>` +
    `<table class="ctable">${Object.keys(CLS).map(k => `<tr><td style="color:${CLS[k].color}">${CLS[k].it}</td>` +
      `<td class="n">${count('w', k)}</td><td class="ic">${badge(k)}</td><td class="n">${count('b', k)}</td></tr>`).join('')}</table>` +
    `<table class="ctable phases">${Object.entries(PHASES).map(([p, it]) => `<tr><td class="lbl">${it}</td>` +
      `<td class="n">${phaseBadge('w', p)}</td><td class="ic"></td><td class="n">${phaseBadge('b', p)}</td></tr>`).join('')}</table>` +
    (res.some(r => r?.zeit) ? `<div class="muted" style="font-size:12px">⏱ Mosse giocate con meno di ${ZEITNOT_S} s sull’orologio: ${esc(white)} ${res.filter((r, k) => r?.zeit && moves[k].color === 'w').length}, ${esc(black)} ${res.filter((r, k) => r?.zeit && moves[k].color === 'b').length}. Nell’accuratezza i loro errori pesano la metà.</div>` : '') +
    (engine?.kind === 'asm' ? '<div class="muted" style="font-size:12px">Motore in modalità compatibilità (più lento).</div>' : '');
  $('aisum') && ($('aisum').onclick = () => explain('sum', factsSummary()));
  $('foot').innerHTML = `<button class="btn primary big" id="start">Inizia la review</button>`;
  $('start').onclick = () => { mode = 'review'; show(cur || 1); };
  bindGraph();
}

function renderReview() {
  $('headTitle').textContent = 'Review';
  let bubble;
  if (variation) {
    const v = variation, e = v.lines && whiteEval(v.lines, v.fen), best = v.lines?.[0].pv[0], r = v.res;
    const head = r ? `<span class="eval">${e.label}</span>${badge(r.cls)} <b style="color:${CLS[r.cls].color}">${esc(v.move.san)} ${PHRASE[r.cls]}</b>` +
      (WORSE.includes(r.cls) || ['excellent', 'good'].includes(r.cls) ? (r.best ? ` Il motore preferiva <b>${esc(r.best)}</b>.` : '') : '') + '<br>' : '';
    bubble = head + (v.found === true && !r ? '<b style="color:#26946f">✓ Giusto, è la mossa migliore!</b><br>' : '') +
      `Variante: ${v.sans.join(' ')}<br>` + (e ? `${r ? '' : `Valutazione <b>${e.label}</b>`}${best ? `${r ? '' : ' · '}Ora la migliore è <b>${sanOf(v.fen, best)}</b>` : ''}` : 'Il motore sta pensando…') +
      `<div class="acts"><button class="btn small" id="back">↩ Torna alla partita</button></div>`;
  } else if (retry) {
    bubble = `<b>Riprova:</b> trova la mossa migliore per ${esc(side(moves[cur].color))}.<div class="acts"><button class="btn small" id="sol">Mostra soluzione</button></div>`;
  } else if (cur === 0) {
    bubble = `${opening.name ? esc(opening.name) + '. ' : ''}Usa ← → o i pulsanti sotto. Puoi muovere i pezzi per provare varianti.`;
  } else {
    const r = res[cur - 1];
    bubble = coachMove(cur - 1) + aiBlock(cur - 1) + `<div class="acts">` +
      (r && !aiText[cur - 1] && !aiBusy.has(cur - 1) && getCoach().backend !== 'off' ? `<button class="btn small" id="ai">🧠 Spiega</button>` : '') +
      (r && evals[cur - 1]?.[0].pv[0] !== uciOf(moves[cur - 1]) ? `<button class="btn small" id="best">${showBest ? 'Nascondi' : 'Mostra'} migliore</button>` : '') +
      (r && WORSE.includes(r.cls) ? `<button class="btn small" id="retry">↻ Riprova</button>` : '') +
      `<button class="btn small" id="nextkey">Prossimo momento chiave ›</button></div>`;
  }
  let rows = '', row = '';
  moves.forEach((m, i) => {
    if (m.color === 'w' || i === 0) {
      if (row) rows += row + '</li>';
      row = `<li><span class="n">${m.before.split(' ')[5]}.</span>` + (m.color === 'b' ? '<span></span>' : '');
    }
    const r = res[i];
    row += `<span class="mv${cur === i + 1 && !variation && !retry ? ' on' : ''}" data-p="${i + 1}">${r && NOTABLE.includes(r.cls) ? badge(r.cls) : ''}${m.san}</span>`;
  });
  $('body').classList.add('rev');
  $('body').innerHTML = `<div class="coach"><div class="face">♞</div><div class="bubble">${bubble}</div></div>` + graphSvg() + `<ol class="moves" id="moves">${rows}${row}</li></ol>`;
  $('foot').innerHTML = `<div class="nav"><button class="btn" id="first" title="Inizio">${navIcon('first')}</button><button class="btn" id="prev" title="Indietro (←)">${navIcon('prev')}</button>` +
    `<button class="btn" id="next" title="Avanti (→)">${navIcon('next')}</button><button class="btn" id="last" title="Fine">${navIcon('last')}</button><button class="btn" id="flip" title="Gira (f)">${navIcon('flip')}</button></div>` +
    `<button class="btn" id="tosum">Riepilogo</button>`;
  bindGraph();
  $('moves').onclick = ev => { const p = ev.target.closest('[data-p]')?.dataset.p; if (p) show(+p); };
  $('first').onclick = () => show(0);
  $('prev').onclick = () => show(variation || retry ? variation?.start ?? cur : cur - 1);
  $('next').onclick = () => show(variation || retry ? variation?.start ?? cur : cur + 1);
  $('last').onclick = () => show(N);
  $('flip').onclick = flip;
  $('tosum').onclick = () => { mode = 'summary'; variation = null; retry = false; renderSummary(); };
  $('back') && ($('back').onclick = () => show(variation.start));
  $('best') && ($('best').onclick = () => { showBest = !showBest; show(cur); });
  $('retry') && ($('retry').onclick = () => { show(cur - 1); retry = true; cg.setAutoShapes([]); renderReview(); });
  $('sol') && ($('sol').onclick = () => { retry = false; show(cur + 1); });
  $('ai') && ($('ai').onclick = () => explain(cur - 1, factsMove(cur - 1)));
  $('nextkey') && ($('nextkey').onclick = () => {
    const k = res.findIndex((r, i) => i >= cur && r && NOTABLE.includes(r.cls));
    show(k < 0 ? N : k + 1);
  });
  document.querySelector('.mv.on')?.scrollIntoView({ block: 'nearest' });
}

function bindGraph() {
  const g = $('graph');
  g.onclick = ev => { mode = 'review'; show(Math.round(((ev.clientX - g.getBoundingClientRect().left) / g.clientWidth) * N)); };
}

let heard = 0; // last position a sound was played for (show() also re-renders during the analysis)
function show(i) {
  cur = Math.max(0, Math.min(N, i));
  if (cur !== heard && mode === 'review') { playMove(moves[cur - 1], cur === N && new Chess(fens[N]).isGameOver()); heard = cur; }
  variation = null; retry = false;
  const mv = moves[cur - 1], r = res[cur - 1], shapes = [];
  if (r && mode === 'review') {
    shapes.push({ orig: mv.to, customSvg: { html: boardIcon(r.cls) } });
    const bu = evals[cur - 1][0].pv[0];
    if (bu && showBest && bu !== uciOf(mv)) shapes.push({ orig: bu.slice(0, 2), dest: bu.slice(2, 4), brush: 'green' }); // engine's move, every time it differs
  }
  setBoard(fens[cur], mv && [mv.from, mv.to], shapes);
  setEval(evals[cur], fens[cur]);
  mode === 'review' ? renderReview() : renderSummary();
  if (mode === 'review' && cur !== shown) celebrate(r, mv);
  shown = cur;
  const at = cur; // auto-explain the move the user stops on
  if (r && mode === 'review' && autoAI()) setTimeout(() => at === cur && mode === 'review' && !variation && explain(at - 1, factsMove(at - 1)), 700);
}

// One-shot effects when you land on a move: the coach slides in, notable moves light up the board.
let shown;
function celebrate(r, mv) {
  $('body').querySelector('.coach')?.animate([{ opacity: 0, transform: 'translateX(14px)' }, { opacity: 1, transform: 'none' }], { duration: 260, easing: 'ease-out' });
  const mate = mv?.san.endsWith('#');
  if (!r || !(mate || NOTABLE.includes(r.cls))) return;
  const color = mate ? '#ffb020' : CLS[r.cls].color;
  $('board').animate([{ boxShadow: `0 0 0 6px ${color}, 0 0 70px 18px ${color}` }, { boxShadow: getComputedStyle($('board')).boxShadow }], { duration: 800, easing: 'ease-out' });
  if (mate || ['brilliant', 'great'].includes(r.cls)) burst(mv.to);
}
function burst(square) {
  const box = $('board').getBoundingClientRect(), size = box.width / 8, white = orientation === 'white';
  const file = square.charCodeAt(0) - 97, rank = +square[1] - 1;
  const x = box.left + size * ((white ? file : 7 - file) + 0.5), y = box.top + size * ((white ? 7 - rank : rank) + 0.5);
  for (let i = 0; i < 28; i++) {
    const p = document.body.appendChild(Object.assign(document.createElement('span'), { className: 'fx' }));
    p.style.cssText = `left:${x}px;top:${y}px;background:${['#ffb020', '#ec4899', '#38d5ff', '#2ee6a6', '#fff'][i % 5]}`;
    const a = (i / 28) * 2 * Math.PI, d = size * (0.9 + (i % 4) * 0.35);
    p.animate([{ transform: 'translate(-50%, -50%) rotate(0)', opacity: 1 }, { transform: `translate(${Math.cos(a) * d}px, ${Math.sin(a) * d + size / 2}px) rotate(${i * 50}deg)`, opacity: 0 }],
      { duration: 900, easing: 'cubic-bezier(.15,.7,.4,1)' }).onfinish = () => p.remove();
  }
}

function flip() {
  orientation = orientation === 'white' ? 'black' : 'white';
  cg.set({ orientation });
  renderPlayers();
  setEval(evals[cur], fens[cur]);
}

// Free moves: the game move steps forward, anything else opens a variation analysed live (doubles as "Riprova").
let live, liveGen = 0;
async function onMove(orig, dest) {
  mode = 'review';
  const c = new Chess(variation ? variation.fen : fens[cur]);
  let m;
  try { m = c.move({ from: orig, to: dest, promotion: 'q' }); } catch { return show(cur); } // ponytail: auto-queen
  const bestUci = !variation && evals[cur]?.[0].pv[0];
  if (!variation && !retry && cur < N && uciOf(m) === uciOf(moves[cur])) return show(cur + 1);
  playMove(m, c.isGameOver());
  // lines of the position before this move: the game's (first move of a variation) or the variation's previous ones
  const prevLines = variation ? variation.lines : evals[cur], ply = (variation?.start ?? cur) + (variation?.sans.length ?? 0);
  variation = { fen: c.fen(), start: variation?.start ?? cur, sans: [...(variation?.sans || []), m.san], found: variation ? variation.found : bestUci ? uciOf(m) === bestUci : null, move: m, prevLines, ply };
  retry = false;
  setBoard(variation.fen, [m.from, m.to]);
  renderReview();
  const gen = ++liveGen, fen = variation.fen;
  live ??= new Engine();
  live.stop();
  try {
    await live.ready;
    const lines = terminalLines(fen) ?? await live.analyze(fen, LIVE_DEPTH[live.kind]);
    if (gen !== liveGen || !variation) return;
    variation.lines = lines;
    const v = variation; // classify the move tried, like the game's moves (no book, no "miss": no previous position)
    if (v.prevLines) v.res = classifyPly(v.move, v.prevLines, lines, v.ply, 0, +players[v.move.color === 'w' ? 'white' : 'black'].elo || 1500, null);
    setEval(lines, fen);
    if (v.res) setBoard(v.fen, [v.move.from, v.move.to], [{ orig: v.move.to, customSvg: { html: boardIcon(v.res.cls) } },
      ...(showBest && v.prevLines[0].pv?.[0] && v.prevLines[0].pv[0] !== uciOf(v.move) ? [{ orig: v.prevLines[0].pv[0].slice(0, 2), dest: v.prevLines[0].pv[0].slice(2, 4), brush: 'green' }] : [])]);
    renderReview();
  } catch (e) { engineError = e.message; }
}

document.addEventListener('keydown', ev => {
  if (ev.target.closest('input, textarea')) return;
  if (ev.key === 'f') return flip();
  const step = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
  if (ev.key === 'Home') show(0); else if (ev.key === 'End') show(N);
  else if (step) { mode = 'review'; show(variation ? variation.start : cur + step); }
  else return;
  ev.preventDefault();
});

// ---------- analysis ----------
let engine;
const key = info.id && `rev:${info.id}`;
async function analyzeAll() {
  const cached = key && store.get(key);
  show(cur);
  if (!cached) engine = new Engine();
  try {
    if (engine) await engine.ready;
    const depth = cached?.depth ?? DEPTH[engine.kind];
    // Opened on a move (from Insights): analyse that move's two positions first, then the whole game in order.
    const order = [...new Set([...(cur ? [Math.max(0, cur - 2), cur - 1, cur] : []), ...fens.keys()])];
    for (const [n, i] of order.entries()) {
      evals[i] = cached?.evals[i] ?? terminalLines(fens[i]) ?? await engine.analyze(fens[i], depth);
      // a move needs the positions before and after it, and the one before the opponent's last move (for "Miss")
      for (const k of [i - 1, i, i + 1]) if (k >= 0 && k < N && !res[k] && evals[k] && evals[k + 1] && (k === 0 || evals[k - 1]))
        res[k] = applyZeitnot(classifyPly(moves[k], evals[k], evals[k + 1], k, opening.plies, +players[moves[k].color === 'w' ? 'white' : 'black'].elo || 1500, evals[k - 1]), zclock?.[k]);
      if (variation || retry) continue;
      if (mode === 'summary') { if (!cached || n === N) renderSummary(); }
      else if (i === cur || i === cur - 1 || n % 4 === 0 || n === N) show(cur);
    }
    analysing = false;
    engine?.terminate();
    if (!variation && !retry) show(cur);
    pump();
    if (autoAI()) { // prepare the summary and the key moments in the background
      warmUp();
      explain('sum', factsSummary(), false);
      res.forEach((r, k) => NOTABLE.includes(r.cls) && (![white, black].some(n => n.toLowerCase() === me) || side(moves[k].color).toLowerCase() === me) && explain(k, factsMove(k), false));
    }
    if (!key) return;
    if (!cached) store.set(key, { depth, evals: evals.map(ls => ls.map(l => ({ ...l, pv: l.pv.slice(0, 4) }))) });
    store.set('ins4:' + info.id, { t: info.end || Date.now() / 1000, w: summarize(moves, evals, res, 'w'), b: summarize(moves, evals, res, 'b') });
    // Puzzles from the reviewing player's own mistakes (both sides if we don't know who that is).
    const mine = me ? [white.toLowerCase() === me ? 'w' : black.toLowerCase() === me ? 'b' : null].filter(Boolean) : ['w', 'b'];
    store.set('puz:' + info.id, mine.flatMap(c => puzzlesOf(moves, evals, res, c, info.id)));
  } catch (e) {
    engineError = e.message;
    analysing = false;
    mode = 'summary';
    renderSummary();
  }
}
analyzeAll();
