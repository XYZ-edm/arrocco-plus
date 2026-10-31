// "Il tuo stile": a player profile where every claim is measured, never guessed. Each habit is compared with the
// player's own opponents in the same games (same level and time control: the fairest yardstick available) or with
// the Elo expectation, and is called a strength/weakness only when the difference is statistically clear.
// Input: the Insights game items (see insights.js load()). Pure, so test/analysis.test.mjs can check it.

const mean = xs => xs.reduce((a, b) => a + b, 0) / xs.length;
const STRONG = 2, HINT = 1.3; // |z| thresholds: clear (~95%) / just a hint

// Paired comparison (same games): mean of you and opponent, z of the mean difference.
function paired(gs, f, min = 8) {
  const a = [], b = [];
  for (const x of gs) { const v = f(x); if (v && v[0] != null && v[1] != null) { a.push(v[0]); b.push(v[1]); } }
  if (a.length < min) return null;
  const d = a.map((v, i) => v - b[i]), m = mean(d), sd = Math.sqrt(d.reduce((s, x) => s + (x - m) ** 2, 0) / (d.length - 1));
  return { you: mean(a), opp: mean(b), n: a.length, z: sd ? m / (sd / Math.sqrt(d.length)) : Math.sign(m) * 99 }; // sd 0: always the same gap
}
// Two proportions, in %: k1/n1 (you) vs k2/n2 (opponents).
function props(k1, n1, k2, n2, min = 5) {
  if (n1 < min || n2 < min) return null;
  const p = (k1 + k2) / (n1 + n2), se = Math.sqrt(p * (1 - p) * (1 / n1 + 1 / n2));
  return { you: (100 * k1) / n1, opp: (100 * k2) / n2, n: n1, z: se ? (k1 / n1 - k2 / n2) / se : 0 };
}
// Points scored vs the Elo expectation from pre-game ratings, in %.
function vsElo(gs) {
  gs = gs.filter(x => x.rated && x.myR && x.oppR);
  if (gs.length < 8) return null;
  let s = 0, e = 0, v = 0;
  for (const x of gs) { const E = 1 / (1 + 10 ** ((x.oppR - x.myR) / 400)); s += x.out === 'W' ? 1 : x.out === 'D' ? 0.5 : 0; e += E; v += E * (1 - E); }
  return { you: (100 * s) / gs.length, opp: (100 * e) / gs.length, n: gs.length, z: v ? (s - e) / Math.sqrt(v) : 0 };
}
const pts = x => (x.out === 'W' ? 1 : x.out === 'D' ? 0.5 : 0);
const phaseAcc = (r, k) => (r.phase[k][1] >= 3 ? r.phase[k][0] / r.phase[k][1] : null);
const secs = t => (t?.used.length ? mean(t.used.map(u => u[0])) : null);

// kind: 'skill' (good = +1 if higher is better, -1 if lower is better) or 'style' (neither good nor bad).
// ref: what "opp" means for this row. fmt: how to print the two values.
export function styleTraits(gs) {
  const ig = gs.filter(x => x.ins && x.oins), tg = gs.filter(x => x.t && x.ot), T = [];
  const add = (id, label, kind, good, r, fmt, ref = 'avversari', unit = 'partite') => r && T.push({ id, label, kind, good, ref, fmt, unit, ...r });
  const f1 = v => v.toFixed(1), f2 = v => v.toFixed(2), pc = v => Math.round(v) + '%', s1 = v => v.toFixed(1) + ' s';

  // Engine (Stockfish), you vs the opponent in the same analysed games.
  add('acc', 'Accuratezza', 'skill', 1, paired(ig, x => [x.ins.acc, x.oins.acc]), f1);
  for (const [k, l] of [['o', 'in apertura'], ['m', 'nel mediogioco'], ['e', 'nel finale']])
    add('acc-' + k, 'Accuratezza ' + l, 'skill', 1, paired(ig, x => [phaseAcc(x.ins, k), phaseAcc(x.oins, k)], 5), f1);
  add('blunder', 'Errori gravi per partita', 'skill', -1, paired(ig, x => [x.ins.cls.blunder || 0, x.oins.cls.blunder || 0]), f2);
  add('hung', 'Pezzi lasciati in presa per partita', 'skill', -1, paired(ig, x => [x.ins.hung.length, x.oins.hung.length]), f2);
  const motif = (r, m) => (r.errs || []).filter(e => e[2] === m).length;
  add('tactic', 'Tattiche non viste per partita', 'skill', -1, paired(ig.filter(x => x.ins.errs && x.oins.errs), x => [motif(x.ins, 'tattica-mancata'), motif(x.oins, 'tattica-mancata')]), f2);
  add('great', 'Mosse brillanti o “grandi mosse” per partita', 'skill', 1, paired(ig, x => [(x.ins.cls.brilliant || 0) + (x.ins.cls.great || 0), (x.oins.cls.brilliant || 0) + (x.oins.cls.great || 0)]), f2);
  const mates = r => r.mates, mf = ig.flatMap(x => mates(x.ins)), of = ig.flatMap(x => mates(x.oins));
  add('mates', 'Matti forzati trovati', 'skill', 1, props(mf.filter(m => m[1]).length, mf.length, of.filter(m => m[1]).length, of.length), pc, 'avversari', 'matti');
  const fr = ig.flatMap(x => x.ins.free), ofr = ig.flatMap(x => x.oins.free);
  add('free', 'Pezzi regalati che catturi', 'skill', 1, props(fr.filter(m => m[1]).length, fr.length, ofr.filter(m => m[1]).length, ofr.length), pc, 'avversari', 'pezzi');
  // Conversion: points when clearly winning (win% >= 80). For the opponent that is my min win% <= 20.
  const cv = ig.filter(x => x.ins.maxWin != null), up = cv.filter(x => x.ins.maxWin >= 80), down = cv.filter(x => x.ins.minWin <= 20);
  add('convert', 'Punti quando sei in netto vantaggio', 'skill', 1, props(up.reduce((s, x) => s + pts(x), 0), up.length, down.reduce((s, x) => s + 1 - pts(x), 0), down.length), pc);
  add('save', 'Punti quando sei in netto svantaggio', 'skill', 1, props(down.reduce((s, x) => s + pts(x), 0), down.length, up.reduce((s, x) => s + 1 - pts(x), 0), up.length), pc);

  // Results vs what the ratings predicted (pre-game ratings).
  const elo = 'previsti dal rating';
  add('elo', 'Punti fatti', 'skill', 1, vsElo(gs), pc, elo);
  add('elo-up', 'Punti contro avversari più forti (+50)', 'skill', 1, vsElo(gs.filter(x => x.oppR - x.myR >= 50)), pc, elo);
  add('elo-down', 'Punti contro avversari più deboli (−50)', 'skill', 1, vsElo(gs.filter(x => x.myR - x.oppR >= 50)), pc, elo);
  add('elo-w', 'Punti col Bianco', 'skill', 1, vsElo(gs.filter(x => x.c === 'w')), pc, elo);
  add('elo-b', 'Punti col Nero', 'skill', 1, vsElo(gs.filter(x => x.c === 'b')), pc, elo);
  const afterLoss = gs.filter((x, i) => i && x.end - gs[i - 1].end < 1800 && gs[i - 1].out === 'L');
  add('tilt', 'Punti subito dopo una sconfitta', 'skill', 1, vsElo(afterLoss), pc, elo);
  add('long', 'Punti nelle partite lunghe (40+ mosse)', 'skill', 1, vsElo(gs.filter(x => x.p.plies >= 80)), pc, elo);
  for (const tc of ['bullet', 'blitz', 'rapid']) add('elo-' + tc, 'Punti a ' + tc, 'skill', 1, vsElo(gs.filter(x => x.tc === tc)), pc, elo);

  // Clock, you vs the opponent in the same games.
  add('zeitnot', 'Partite in cui finisci sotto il 10% del tempo', 'skill', -1, props(tg.filter(x => x.t.trouble).length, tg.length, tg.filter(x => x.ot.trouble).length, tg.length), pc);
  add('timeloss', 'Partite perse per tempo', 'skill', -1, props(tg.filter(x => x.out === 'L' && x.my.result === 'timeout').length, tg.length, tg.filter(x => x.out === 'W' && x.opp.result === 'timeout').length, tg.length), pc);
  add('speed', 'Secondi per mossa', 'style', 0, paired(tg, x => [secs(x.t), secs(x.ot)]), s1);

  // Habits (all games), you vs the opponent.
  add('checks', 'Scacchi dati per partita', 'style', 0, paired(gs, x => [x.p.checks, x.op.checks]), f1);
  add('captures', 'Catture per partita', 'style', 0, paired(gs, x => [x.p.captures, x.op.captures]), f1);
  add('earlyQ', 'Partite in cui muovi la donna nelle prime 8 mosse', 'style', 0, props(gs.filter(x => x.p.earlyQ).length, gs.length, gs.filter(x => x.op.earlyQ).length, gs.length), pc);
  add('pawns', 'Mosse di pedone (quota)', 'style', 0, paired(gs, x => [(100 * (x.p.pieces.p || 0)) / (x.p.moves || 1), (100 * (x.op.pieces.p || 0)) / (x.op.moves || 1)]), pc);
  add('castle', 'Partite in cui arrocchi', 'style', 0, props(gs.filter(x => x.p.castle).length, gs.length, gs.filter(x => x.op.castle).length, gs.length), pc);
  const cl = gs.filter(x => x.p.castle), ocl = gs.filter(x => x.op.castle);
  add('castle-long', 'Arrocchi lunghi (sugli arrocchi)', 'style', 0, props(cl.filter(x => x.p.castle.side === 'q').length, cl.length, ocl.filter(x => x.op.castle.side === 'q').length, ocl.length), pc, 'avversari', 'arrocchi');
  const lost = gs.filter(x => x.out === 'L'), won = gs.filter(x => x.out === 'W');
  add('resign', 'Sconfitte per abbandono (sulle sconfitte)', 'style', 0, props(lost.filter(x => x.my.result === 'resigned').length, lost.length, won.filter(x => x.opp.result === 'resigned').length, won.length), pc, 'avversari', 'sconfitte');

  for (const t of T) {
    const s = t.kind === 'skill' ? t.z * t.good : t.z, rel = t.opp ? Math.abs(t.you / t.opp - 1) : 1;
    t.verdict = Math.abs(t.z) >= STRONG && rel >= 0.05 ? (s > 0 ? 'plus' : 'minus') : Math.abs(t.z) >= HINT ? (s > 0 ? 'plus?' : 'minus?') : 'same';
  }
  return T;
}

// Deterministic archetype from the style rows (the AI only puts it into words).
export function archetype(T) {
  const v = id => { const t = T.find(x => x.id === id); return !t ? 0 : t.verdict === 'plus' || t.verdict === 'plus?' ? 1 : t.verdict === 'minus' || t.verdict === 'minus?' ? -1 : 0; };
  const aggr = v('checks') + v('captures') + v('earlyQ') + v('castle-long') - v('castle'), tempo = v('speed');
  if (aggr >= 1) return tempo < 0 ? 'Attaccante d’istinto' : tempo > 0 ? 'Attaccante calcolatore' : 'Giocatore aggressivo';
  if (aggr <= -1) return tempo > 0 ? 'Stratega paziente' : 'Giocatore prudente';
  return tempo < 0 ? 'Giocatore rapido e pratico' : tempo > 0 ? 'Giocatore riflessivo' : 'Giocatore equilibrato';
}

export const VERDICT = {
  plus: ['Punto di forza', '#34b38a'], minus: ['Punto debole', '#e0473d'], 'plus?': ['Tendenza positiva', '#a3c97a'],
  'minus?': ['Tendenza negativa', '#f08a4b'], same: ['Nella media', '#7c838d'],
};
const DIR = { plus: 'meglio di loro (certo)', 'plus?': 'un po’ meglio (indizio)', minus: 'peggio di loro (certo)', 'minus?': 'un po’ peggio (indizio)' };
const HAB = { plus: 'molto più dei tuoi avversari', 'plus?': 'un po’ più dei tuoi avversari', minus: 'molto meno dei tuoi avversari', 'minus?': 'un po’ meno dei tuoi avversari' };
export const traitLine = t => `${t.label}: tu ${t.fmt(t.you)}, ${t.ref} ${t.fmt(t.opp)} (su ${t.n} ${t.unit})`;

// Strengths / weaknesses are chosen by the numbers, never by the AI (a 4B model reads "76.1 vs 75.9" as a strength).
export function verdicts(T) {
  const skill = T.filter(t => t.kind === 'skill'), by = vs => skill.filter(t => vs.includes(t.verdict)).sort((a, b) => vs.indexOf(a.verdict) - vs.indexOf(b.verdict) || Math.abs(b.z) - Math.abs(a.z));
  const weak = by(['minus', 'minus?']);
  return { strong: by(['plus', 'plus?']), weak, train: [...new Set(weak.map(t => TRAIN[t.id]).filter(Boolean))].slice(0, 3) };
}
const TRAIN = {
  zeitnot: 'Orologio: gioca più in fretta le mosse ovvie (ricatture, mosse forzate) e tieni da parte il tempo per i momenti critici; obiettivo: non scendere sotto il 20%.',
  timeloss: 'Quando resta poco tempo, semplifica: cambia pezzi e gioca mosse sicure e veloci invece di cercare la mossa perfetta.',
  'elo-b': 'Col Nero: scegli una sola difesa contro 1.e4 e una contro 1.d4 e allenale nel 📖 Repertorio finché le giochi a memoria.',
  'elo-w': 'Col Bianco: fissa un’apertura sola e allenala nel 📖 Repertorio.',
  'acc-o': 'Aperture: allenati nel 📖 Repertorio sulle posizioni dove perdi più spesso.',
  'acc-m': 'Mediogioco: prima di ogni mossa cerca scacchi, catture e minacce, tue e dell’avversario.',
  'acc-e': 'Finali: ripassa i finali base (re e pedone, torre contro pedone, Lucena e Philidor).',
  convert: 'Quando sei in vantaggio: cambia i pezzi, togli all’avversario le sue minacce e non complicare.',
  save: 'Quando sei in svantaggio: crea complicazioni e minacce, non arrenderti presto.',
  hung: 'Prima di ogni mossa fai il controllo di sicurezza: quali miei pezzi restano attaccati e non difesi? 🧩 Puzzle: “Pezzo lasciato in presa”.',
  blunder: 'Errori gravi: rallenta nelle posizioni tese e controlla la risposta più forte dell’avversario prima di muovere.',
  tactic: 'Tattica: fai i 🧩 Puzzle dai tuoi errori (“Tattica non vista”) ogni giorno.',
  mates: 'Matti: quando il re avversario è scoperto calcola tutti gli scacchi prima di una mossa tranquilla.',
  'elo-up': 'Contro i più forti: non cercare complicazioni premature, gioca solido e aspetta il loro errore.',
  'elo-down': 'Contro i più deboli: non sottovalutarli, gioca con la stessa attenzione.',
  tilt: 'Dopo una sconfitta fai una pausa di qualche minuto prima della partita successiva.',
  long: 'Partite lunghe: allenati sui finali e tieni tempo per la seconda metà della partita.',
};

// Facts for the AI writer: only the clear differences, already worded, so a small model can't misread a comparison.
export function styleFacts(T, ctx) {
  const pick = (kind, vs) => T.filter(t => t.kind === kind && vs.includes(t.verdict));
  const sk = t => `- ${traitLine(t)} → ${t.verdict.startsWith('plus') ? 'MEGLIO' : 'PEGGIO'}`;
  const hb = t => `- ${traitLine(t)} → tu ${t.verdict.startsWith('plus') ? 'PIÙ' : 'MENO'} dei tuoi avversari`;
  const list = xs => xs.join('\n') || '- nessuno';
  return [
    `Dati su di te: ${ctx.summary}`,
    `Il tuo profilo: ${archetype(T)}.`,
    `FATTI CERTI (scrivili come certezze):\n${list([...pick('skill', ['plus', 'minus']).map(sk), ...pick('style', ['plus', 'minus']).map(hb)])}`,
    `INDIZI (scrivili con "sembra che" o "forse"):\n${list([...pick('skill', ['plus?', 'minus?']).map(sk), ...pick('style', ['plus?', 'minus?']).map(hb)])}`,
    ctx.openings ? `Aperture: ${ctx.openings}` : '',
    'Tutto ciò che non è in queste liste è nella media: non parlarne.',
  ].filter(Boolean).join('\n\n');
}

export const STYLE_SYSTEM = 'Sei un allenatore di scacchi e parli direttamente al tuo allievo, dandogli del tu (usa "tu", "giochi", "sei"; mai il suo nome, ' +
  'mai la terza persona). Scrivi in italiano UN SOLO paragrafo di 4-6 frasi sulla sua personalità scacchistica: come gioca, che rischi prende, come usa il tempo, ' +
  'come reagisce quando è in vantaggio o in svantaggio. Usa SOLO i fatti forniti, con il verso indicato (MEGLIO/PEGGIO, PIÙ/MENO); i FATTI CERTI come certezze, ' +
  'gli INDIZI con "sembra che" o "forse". Non aggiungere qualità o difetti assenti dalla lista. Cita 2 o 3 numeri esattamente come sono scritti. ' +
  'Niente elenchi, titoli, markdown o saluti.';
