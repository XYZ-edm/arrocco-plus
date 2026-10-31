// Pure game-review logic (no DOM, no engine): shared by review.js and test/analysis.test.mjs.
import { Chess } from './lib/chess.js';

// Move categories, chess.com-style. Thresholds are chess.com's published expected-points cutoffs.
export const CLS = {
  brilliant:  { it: 'Brillante',        sym: '!!', color: '#22b6d6' },
  great:      { it: 'Grande mossa',     sym: '!',  color: '#5b8fd6' },
  best:       { it: 'Migliore',         sym: '★',  color: '#34b38a' },
  excellent:  { it: 'Eccellente',       sym: '👍', color: '#34b38a' },
  good:       { it: 'Buona',            sym: '✓',  color: '#7fb8a4' },
  book:       { it: 'Teoria',           sym: '📖', color: '#a88865' },
  inaccuracy: { it: 'Imprecisione',     sym: '?!', color: '#e9b949' },
  mistake:    { it: 'Errore',           sym: '?',  color: '#f08a4b' },
  miss:       { it: 'Occasione persa',  sym: '✕',  color: '#e8646a' },
  blunder:    { it: 'Errore grave',     sym: '??', color: '#e0473d' },
};

// chess.com TCN move encoding (2 chars per move, same scheme as the chess-tcn package). Drops (crazyhouse) unsupported.
const T = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
export function decodeTCN(s) {
  const moves = [];
  for (let i = 0; i < s.length; i += 2) {
    const a = T.indexOf(s[i]);
    let b = T.indexOf(s[i + 1]), promotion;
    if (b > 63) {
      promotion = 'qnrbkp'[Math.floor((b - 64) / 3)];
      b = a + (a < 16 ? -8 : 8) + ((b - 1) % 3) - 1;
    }
    moves.push({ from: T[a % 8] + (Math.floor(a / 8) + 1), to: T[b % 8] + (Math.floor(b / 8) + 1), promotion });
  }
  return moves;
}

export const uciOf = m => m.from + m.to + (m.promotion || '');
const uciMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

// info: {tcn | pgn, setup?} -> { start, moves (chess.js verbose history), headers }
export function buildGame(info) {
  const c = new Chess(info.setup || undefined);
  if (info.pgn) c.loadPgn(info.pgn);
  else for (const m of decodeTCN(info.tcn)) c.move(m);
  const moves = c.history({ verbose: true });
  return { start: moves[0]?.before ?? c.fen(), moves, headers: c.getHeaders() };
}

// chess.com ECO url -> { name, plies }. Slug ends with the book line, e.g. "Caro-Kann-Defense-2.Nf3-d5" = 4 plies.
export function openingFromEco(url = '') {
  const slug = decodeURIComponent(url.split('/openings/')[1] || '');
  const name = slug.split(/-\d+\.|\.\.\./)[0].replaceAll('-', ' ')
    .replace(/\b(King|Queen|Bishop|Alekhine|Petrov|Bird|Owen|Philidor|Larsen)s\b/g, '$1\'s').replace('Caro Kann', 'Caro-Kann');
  const s = slug.replace(/O-O-O/g, 'OOO').replace(/O-O/g, 'OO');
  const all = [...s.matchAll(/(\d+)\.(\.\.)?/g)];
  if (!all.length) return { name, plies: 0 };
  const last = all.at(-1);
  const rest = s.slice(last.index + last[0].length).split('-').filter(Boolean);
  return { name, plies: (last[1] - 1) * 2 + (last[2] ? 1 : 0) + rest.length };
}

// Opening family, chess.com Insights style: "Alapin Sicilian Defense Barmen Defense" -> "Alapin Sicilian Defense".
export const openingFamily = name => name.match(/^.*?\b(Defense|Opening|Game|Attack|Gambit|System|Countergambit)\b/)?.[0] || name || '—';

// Lichess win% model. Score is from the side to move: {cp} or {mate}.
export const winPct = s => s.mate != null ? (s.mate > 0 ? 100 : 0)
  : 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, s.cp)))) - 1);

// Expected points, chess.com "Classification V2" style: winning chances from the engine eval AND the player's rating
// (chess.com: "data science to determine a player's winning chances based on their rating and the engine evaluation").
// Our curve is fitted on real chess.com games (results vs Stockfish eval, see lascito §8g):
// EP = 1 / (1 + exp(-beta(r)·cp)), beta(r) = exp(c0 + c1·z + c2·z²), z = (rating - 1500) / 500. Mate = 1 / 0.
const EP_C = [-5.9079, 0.1256, -0.0396];
export const epBeta = (r = 1500) => { const z = (Math.max(100, Math.min(3200, r || 1500)) - 1500) / 500; return Math.exp(EP_C[0] + EP_C[1] * z + EP_C[2] * z * z); };
export const expPts = (s, r) => (s.mate != null ? (s.mate > 0 ? 1 : 0) : 1 / (1 + Math.exp(-epBeta(r) * Math.max(-1000, Math.min(1000, s.cp)))));

// Accuracy calibrated on 230 real chess.com players (115 public games, Oct 2026) against chess.com's own
// accuracy (CAPS2, closed): MAE 4.9 points vs 9.9 with the Lichess formula. Flatter win curve than winPct
// (mates count as +/-1000 cp), steeper per-move decay, 75/25 blend of arithmetic and harmonic mean.
const accWin = s => 50 + 50 * (2 / (1 + Math.exp(-0.0006 * Math.max(-1000, Math.min(1000, s.mate != null ? Math.sign(s.mate || -1) * 1000 : s.cp)))) - 1);
export const moveAccuracy = drop => Math.max(0, Math.min(100, 100 * Math.exp(-0.4 * drop)));

export function gameAccuracy(accs) {
  if (!accs.length) return null;
  const mean = accs.reduce((a, b) => a + b, 0) / accs.length;
  const harmonic = accs.length / accs.reduce((a, b) => a + 1 / Math.max(1, b), 0);
  return 0.75 * mean + 0.25 * harmonic;
}

// "Played like" rating: the rating whose players typically reach this accuracy at this time control. Fitted on 1,152
// player-games of 576 reviewed chess.com games (2026-10-13, lascito §8h): rating -> mean accuracy is linear, ~13 accuracy
// points per 1000 Elo, bullet "worth" +1180 and rapid -1120 at equal accuracy; this inverts it. One game says little (±800
// typical error): with the opponent's rating it is kept within ±400 of it, the same bound as a tournament performance rating
// (all wins = opponent + 400). The old formula (0.875 x opponent's rating + accuracy) barely reacted to how you played. Averages
// over many games are what to trust.
export function estimateElo(acc, oppElo, tc = 'blitz') {
  if (acc == null) return null;
  let e = 77.31 * acc - 3871.4 + (tc === 'bullet' ? 1180 : tc === 'rapid' || tc === 'daily' ? -1119.5 : 0);
  if (oppElo) e = Math.max(oppElo - 400, Math.min(oppElo + 400, e));
  return Math.round(Math.max(100, Math.min(3000, e)) / 50) * 50;
}
// chess.com time class from a PGN TimeControl ("180+2", "600", "1/86400"): estimated duration = base + 40 x increment.
// Time trouble (user's choice): a move started with less than 20 s on the clock costs half the accuracy it normally would
// (accuracy drop halved: 100·e^(-0.4·drop/2) = 10·√acc). Classification is unchanged: a blunder stays a blunder.
export const ZEITNOT_S = 20;
export const zeitnotAcc = acc => 10 * Math.sqrt(acc);
// Seconds on the mover's clock before each ply, from the clock after each ply. null when unknown.
export const clockBefore = (clk, base) => (clk?.length && base ? clk.map((_, k) => (k >= 2 ? clk[k - 2] : base)) : null);
// Clocks after each ply from a chess.com PGN ([%clk h:mm:ss.s]).
export const pgnClocks = pgn => [...(pgn || '').matchAll(/\[%clk (\d+):(\d+):([\d.]+)\]/g)].map(m => +m[1] * 3600 + +m[2] * 60 + +m[3]);
export const applyZeitnot = (r, secs) => (secs != null && secs < ZEITNOT_S ? { ...r, acc: zeitnotAcc(r.acc), zeit: true } : r);

export function timeClass(tcStr = '') {
  if (tcStr.includes('/')) return 'daily';
  const [base, inc = 0] = tcStr.split('+').map(Number);
  if (!base) return 'blitz';
  const t = base + 40 * inc;
  return t < 180 ? 'bullet' : t < 600 ? 'blitz' : 'rapid';
}

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
function material(fen, color) {
  let s = 0;
  for (const ch of fen.split(' ')[0]) {
    const v = VAL[ch.toLowerCase()];
    if (v != null) s += (ch === ch.toUpperCase()) === (color === 'w') ? v : -v;
  }
  return s;
}

// Material change for `color` after playing `plies` of `pv` from `start`, measured against `base`.
function swing(base, start, pv, color, plies = 2) {
  const c = new Chess(start);
  for (const u of pv.slice(0, plies)) {
    try { c.move(uciMove(u)); } catch { break; }
  }
  return material(c.fen(), color) - material(base, color);
}

// A sacrifice: after the opponent's best reply and our best answer we are >= 2 points down vs before the move.
// Squares of `color`'s minor/major pieces left en prise: attacked by a cheaper piece, or attacked and undefended.
function hanging(fen, color) {
  const c = new Chess(fen), opp = color === 'w' ? 'b' : 'w', out = new Map();
  for (const row of c.board()) for (const p of row) {
    if (!p || p.color !== color || VAL[p.type] < 3) continue;
    const att = c.attackers(p.square, opp);
    if (!att.length) continue;
    const cheapest = Math.min(...att.map(s => VAL[c.get(s).type] || 100));
    if (cheapest < VAL[p.type] || !c.attackers(p.square, color).length) out.set(p.square, VAL[p.type]);
  }
  return out;
}

// A sacrifice: the move leaves a piece (>= 3) en prise that wasn't before, worth more than what it captured.
// (The old extra rule "the engine line leaves us >= 2 points down" only added false brilliants on the benchmark, §8g.)
function isSacrifice(move) {
  const before = hanging(move.before, move.color), got = VAL[move.captured] ?? 0;
  for (const [sq, v] of hanging(move.after, move.color)) if (!before.has(sq) && v > got) return true;
  return false;
}

export function pieceAt(fen, sq) {
  let f = 0;
  for (const ch of fen.split(' ')[0].split('/')[8 - sq[1]]) {
    if (ch >= '1' && ch <= '8') f += +ch;
    else if (f++ === sq.charCodeAt(0) - 97) return ch.toLowerCase();
  }
  return null;
}

// ponytail: phases by heuristic (chess.com doesn't publish theirs): endgame <= 6 pieces besides kings/pawns, opening = first 10 moves.
export function phaseOf(fen, ply) {
  let pieces = 0;
  for (const ch of fen.split(' ')[0]) if ('nbrqNBRQ'.includes(ch)) pieces++;
  return pieces <= 6 ? 'e' : ply < 20 ? 'o' : 'm';
}
export const PHASES = { o: 'Apertura', m: 'Mediogioco', e: 'Finale' };
export const PIECES = { p: 'Pedone', n: 'Cavallo', b: 'Alfiere', r: 'Torre', q: 'Donna', k: 'Re' };

// Game "shape" from the player's win% curve (our own categories, in the spirit of chess.com Insights).
export const SHAPES = {
  equilibrata: 'Equilibrata', dominata: 'Dominata da te', subita: 'Dominata dall’avversario',
  rimonta: 'Rimonta', sprecata: 'Vantaggio sprecato', altalena: 'Altalena', combattuta: 'Combattuta',
};
export function gameShape(w) {
  const mid = w.slice(Math.min(10, w.length - 1));
  const max = Math.max(...mid), min = Math.min(...mid), end = w.at(-1);
  let cross = 0, side = 0;
  for (const x of mid) {
    const s = x > 60 ? 1 : x < 40 ? -1 : 0;
    if (s && side && s !== side) cross++;
    if (s) side = s;
  }
  if (cross >= 3) return 'altalena';
  if (min <= 20 && end >= 50) return 'rimonta';
  if (max >= 80 && end <= 50) return 'sprecata';
  if (max <= 70 && min >= 30) return 'equilibrata';
  if (min >= 35) return 'dominata';
  if (max <= 65) return 'subita';
  return 'combattuta';
}

// Error motif of a bad move (used by puzzles, the weakness map and the coach).
export const MOTIFS = {
  'matto-concesso': 'Matto concesso', 'matto-mancato': 'Matto non visto', 'pezzo-in-presa': 'Pezzo lasciato in presa',
  'tattica-mancata': 'Tattica non vista', posizionale: 'Errore posizionale',
};
export function motifOf(m, before, after) {
  const b = before[0], a = after[0];
  if (a.mate > 0) return 'matto-concesso';
  if (b.mate > 0) return 'matto-mancato';
  const au = a.pv?.[0], cap = au && pieceAt(m.after, au.slice(2, 4));
  if (cap && cap !== 'k' && swing(m.before, m.after, a.pv, m.color) <= (cap === 'p' ? -1 : -2)) return 'pezzo-in-presa';
  try { const bm = new Chess(m.before).move(uciMove(b.pv[0])); if (bm.captured || /[+#]/.test(bm.san)) return 'tattica-mancata'; } catch { /* no pv */ }
  return 'posizionale';
}

// SAN of an engine line from a position (stops at the first illegal/unknown move).
export function pvSan(fen, pv = [], n = 6) {
  const c = new Chess(fen), out = [];
  for (const u of pv.slice(0, n)) { try { out.push(c.move(uciMove(u)).san); } catch { break; } }
  return out;
}

// Puzzles from a player's own mistakes: positions where a clearly better move existed.
export function puzzlesOf(moves, evals, res, c, gameId) {
  const out = [];
  moves.forEach((m, k) => {
    const r = res[k];
    if (m.color !== c || !r || !['mistake', 'blunder', 'miss'].includes(r.cls) || r.loss < 0.15 || r.winBest < 40) return;
    const pv = evals[k][0].pv || [];
    if (!pv.length) return;
    out.push({ id: `${gameId}:${k}`, fen: m.before, sol: pv.slice(0, 3), played: m.san, cls: r.cls, motif: motifOf(m, evals[k], evals[k + 1]), phase: phaseOf(m.before, k) });
  });
  return out;
}

// Per-player Insights record of one analysed game (c = 'w' | 'b'). Small on purpose: it lives in localStorage.
export function summarize(moves, evals, res, c) {
  const r = { acc: null, cls: {}, at: {}, phase: { o: [0, 0], m: [0, 0], e: [0, 0] }, err: { o: 0, m: 0, e: 0 }, errs: [], piece: {}, byMove: [], mates: [], hung: [], free: [], shape: null };
  const accs = [];
  let mating = null;
  moves.forEach((m, k) => {
    const x = res[k];
    if (m.color !== c || !x) return;
    const a = Math.round(x.acc);
    accs.push(x.acc);
    r.byMove.push(a);
    r.cls[x.cls] = (r.cls[x.cls] || 0) + 1;
    (r.at[x.cls] ??= []).push(k); // plies, so Insights can show every game where a move of this kind was played
    const phk = phaseOf(m.before, k), ph = r.phase[phk]; ph[0] += a; ph[1]++;
    if (['mistake', 'blunder', 'miss'].includes(x.cls)) { r.err[phk]++; r.errs.push([r.byMove.length - 1, x.cls, motifOf(m, evals[k], evals[k + 1]), phk, m.piece]); }
    const pc = (r.piece[m.piece] ??= [0, 0]); pc[0] += a; pc[1]++;
    const best = evals[k][0], after = evals[k + 1][0];
    // Mates: one entry per streak of positions with a forced mate; found = the mate was kept on every move of the streak.
    if (best.mate > 0) {
      if (!mating) r.mates.push(mating = [best.mate, 1]);
      if (!(after.mate != null && after.mate <= 0)) { mating[1] = 0; mating = null; }
    } else mating = null;
    // Free piece: the opponent's last move left material to win (trades excluded: measured from before their move).
    const bu = best.pv?.[0];
    if (bu && best.mate == null) {
      const cap = pieceAt(m.before, bu.slice(2, 4));
      if (cap && cap !== 'k' && swing(moves[k - 1]?.before ?? m.before, m.before, best.pv, c) >= (cap === 'p' ? 1 : 2))
        r.free.push([cap, m.to === bu.slice(2, 4) && m.captured ? 1 : 0]);
    }
    // Hung piece: a bad move after which the opponent's best reply wins material by capturing.
    const au = after.pv?.[0];
    if (au && x.loss >= 0.10) {
      const cap = pieceAt(m.after, au.slice(2, 4));
      if (cap && cap !== 'k' && swing(m.before, m.after, after.pv, c) <= (cap === 'p' ? -1 : -2)) r.hung.push(cap);
    }
  });
  r.acc = gameAccuracy(accs);
  const fens = [moves[0]?.before, ...moves.map(m => m.after)];
  const w = evals.map((l, i) => { const v = whiteEval(l, fens[i]).win; return c === 'w' ? v : 100 - v; });
  r.shape = gameShape(w);
  const mid = w.slice(Math.min(10, w.length - 1));
  r.maxWin = Math.round(Math.max(...mid)); r.minWin = Math.round(Math.min(...mid)); // conversion / comebacks
  return r;
}

// Engine lines for the position at either side of `move` (side-to-move perspective, lines[0] = best).
// elo = the mover's rating (expected points depend on it, like chess.com); prev = lines of the position before the
// opponent's last move (for "Miss": chess.com calls it a miss only when you fail to punish the opponent's mistake).
// Returns { cls, loss (expected points lost, 0..1), acc, best (SAN of engine best), winBest, winPlayed (EP in %) }.
export function classifyPly(move, before, after, ply, bookPlies = 0, elo = 1500, prev = null) {
  const best = before[0];
  const epBest = expPts(best, elo), epPlayed = 1 - expPts(after[0], elo);
  const isBest = uciOf(move) === best.pv?.[0];
  const loss = isBest ? 0 : Math.max(0, epBest - epPlayed);
  let bestSan;
  try { bestSan = new Chess(move.before).move(uciMove(best.pv[0])).san; } catch { /* terminal or no pv */ }
  const accDrop = isBest ? 0 : Math.max(0, accWin(best) - (100 - accWin(after[0])));
  const out = { loss, acc: moveAccuracy(accDrop), best: bestSan, winBest: 100 * epBest, winPlayed: 100 * epPlayed };

  if (ply < bookPlies) return { ...out, cls: 'book' };
  // chess.com: a good piece sacrifice, best or nearly best, not in a bad position after it, not already completely winning anyway.
  // Thresholds tuned on chess.com's own labels (Chessigma benchmark: 100 games with a chess.com brilliant, §8g), on the
  // Lichess win% scale: near-best = within 5%, after it >= 40%, second line < 95% and >= 1% worse than the best (the
  // sacrifice is needed), at least 6 legal moves (not forced). Benchmark: 51/100 found, 3.1 false per 1000 moves (was 48, 4.9).
  const winBest = winPct(best), winPlayed = 100 - winPct(after[0]), winAlt = before[1] ? winPct(before[1]) : 100;
  if ((isBest || winBest - winPlayed <= 5) && winPlayed >= 40 && winAlt < 95 && winBest - winAlt >= 1 &&
      new Chess(move.before).moves().length >= 6 && isSacrifice(move))
    return { ...out, cls: 'brilliant' };
  // ponytail: "only move" = 2nd line >= 20 Lichess win% worse; captures and check evasions skipped (trivial recaptures). Unverified.
  if (isBest && before[1] && winBest - winPct(before[1]) >= 20 && !move.captured && !new Chess(move.before).inCheck())
    return { ...out, cls: 'great' };
  if (isBest) return { ...out, cls: 'best' };
  if (loss < 0.02) return { ...out, cls: 'excellent' };
  if (loss < 0.05) return { ...out, cls: 'good' };
  if (loss < 0.10) return { ...out, cls: 'inaccuracy' };
  // Miss (chess.com: "failing to capitalize on your opponent's mistake"): the opponent's last move handed you >= 0.10
  // expected points and a winning position (EP >= 0.65), and you let it go without ending up lost.
  const gift = prev ? epBest - (1 - expPts(prev[0], elo)) : 0;
  if (gift >= 0.10 && epBest >= 0.65 && epPlayed >= 0.40) return { ...out, cls: 'miss' };
  return { ...out, cls: loss < 0.20 ? 'mistake' : 'blunder' };
}

// White-perspective eval of a position: { win (0..100), label }.
export function whiteEval(lines, fen) {
  const s = lines[0], white = fen.split(' ')[1] === 'w';
  const win = white ? winPct(s) : 100 - winPct(s);
  if (s.mate != null) {
    const m = white ? s.mate : -s.mate;
    return { win, label: s.mate === 0 ? (win > 50 ? '1-0' : '0-1') : (m > 0 ? '#' : '#-') + Math.abs(m) };
  }
  const cp = (white ? s.cp : -s.cp) / 100;
  return { win, label: (cp > 0 ? '+' : '') + cp.toFixed(1) };
}

// Terminal positions need no engine: mate = side to move lost, other game-overs = draw.
export function terminalLines(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return [{ mate: 0, pv: [] }];
  if (c.isGameOver()) return [{ cp: 0, pv: [] }];
  return null;
}
