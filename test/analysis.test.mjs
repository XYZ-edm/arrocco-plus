// Run: node test/analysis.test.mjs
import assert from 'node:assert/strict';
import { decodeTCN, buildGame, openingFromEco, classifyPly, winPct, gameAccuracy } from '../extension/analysis.js';

// Real chess.com game (Hikaru - Narek_Ghimoyan, 2026-10-03): TCN must replay to the API's final FEN.
const tcn = 'mCZRlB!TbsYQnDXHft6Egv0KBKRKpxEvdv5Zeg9RDL3VghWGiyHzsbZIblItkt8!lr!3cu70ac96oETZckQIrlZ5lA5QLT2TAP32P464kn';
const g = buildGame({ tcn });
assert.equal(g.moves.length, 53);
assert.equal(g.moves.at(-1).after, 'r7/4qpk1/2nb1p1p/p1p1p3/Pp2P1P1/3PBQ1P/1P3R2/5R1K b - - 1 27');
assert.deepEqual(decodeTCN('mC'), [{ from: 'e2', to: 'e4', promotion: undefined }]);

// Promotion: black pawn b2 captures a1 and queens.
const P = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
const b2 = 9; // index of b2
const promoTcn = P[b2] + P[64 + 0 * 3 + 0]; // queen, capture towards a-file
assert.equal(buildGame({ setup: '4k3/8/8/8/8/8/1p6/R3K3 b - - 0 1', tcn: promoTcn }).moves[0].san, 'bxa1=Q+');

assert.deepEqual(openingFromEco('https://www.chess.com/openings/Caro-Kann-Defense-2.Nf3-d5'), { name: 'Caro-Kann Defense', plies: 4 });
assert.equal(openingFromEco('https://www.chess.com/openings/Bishops-Opening-Berlin-Vienna-Hybrid-Variation-4...Bc5').plies, 8);
assert.equal(openingFromEco('https://www.chess.com/openings/Alapin-Sicilian-Defense-Barmen-Defense...10.O-O-Bxc3-11.bxc3-Ba6').plies, 22);
assert.equal(openingFromEco('https://www.chess.com/openings/Closed-Sicilian-Defense-Grand-Prix-Variation').plies, 0);

assert.equal(winPct({ cp: 0 }), 50);
assert.equal(winPct({ mate: 3 }), 100);
assert.equal(winPct({ mate: -2 }), 0);

// Classification with synthetic engine lines (side-to-move perspective).
const m = buildGame({ pgn: '1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6' }).moves; // 3...Nf6?? allows Qxf7#
const blunder = classifyPly(m[5], [{ cp: -50, pv: ['g7g6'] }, { cp: -60, pv: ['d8e7'] }], [{ mate: 1, pv: ['h5f7'] }], 5);
assert.equal(blunder.cls, 'blunder');
assert.equal(blunder.best, 'g6');
const best = classifyPly(m[0], [{ cp: 30, pv: ['e2e4'] }], [{ cp: -30, pv: ['e7e5'] }], 0);
assert.equal(best.cls, 'best');
assert.equal(classifyPly(m[0], [{ cp: 30, pv: ['e2e4'] }], [{ cp: -30, pv: [] }], 0, 4).cls, 'book');

// Brilliant: Greek-gift style sac that the engine likes (Bxh7+ Kxh7 Ng5+ leaves White a bishop down).
const sacFen = 'rnbq1rk1/pppn1ppp/4p3/3pP3/1b1P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 0 1';
const sac = buildGame({ setup: sacFen, pgn: `[SetUp "1"]\n[FEN "${sacFen}"]\n\n1. Bxh7+` }).moves[0];
const br = classifyPly(sac, [{ cp: 150, pv: ['d3h7'] }, { cp: 60, pv: ['e1g1'] }], [{ cp: -160, pv: ['g8h7', 'f3g5'] }], 20);
assert.equal(br.cls, 'brilliant');

assert.equal(gameAccuracy([100, 100]), 100);
assert.ok(gameAccuracy([100, 0]) < 50);
console.log('ok');

// Insights record: phases, pieces, hanging piece and mate detection on the Qh5 game above.
import { summarize, phaseOf, pieceAt, gameShape } from '../extension/analysis.js';
assert.equal(pieceAt('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e1'), 'k');
assert.equal(pieceAt('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 'e4'), null);
assert.equal(phaseOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 0), 'o');
assert.equal(phaseOf('4k3/8/8/8/8/8/8/R3K3 w - - 0 1', 60), 'e');
const ev = [
  [{ cp: 30, pv: ['e2e4'] }], [{ cp: -30, pv: ['e7e5'] }], [{ cp: 30, pv: ['d1h5'] }], [{ cp: -20, pv: ['b8c6'] }],
  [{ cp: 10, pv: ['f1c4'] }], [{ cp: -50, pv: ['g7g6'] }], [{ mate: 1, pv: ['h5f7'] }],
];
const rs = m.map((mv, k) => classifyPly(mv, ev[k], ev[k + 1], k));
const blackRec = summarize(m, ev, rs, 'b');
assert.equal(blackRec.cls.blunder, 1);
assert.equal(blackRec.byMove.length, 3);
const whiteRec = summarize(m, ev, rs, 'w');
assert.deepEqual(whiteRec.mates, []); // white never had a mate on its own turn in these plies
assert.equal(gameShape([50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 55, 45, 50]), 'equilibrata');
assert.equal(gameShape([50, 50, 50, 50, 50, 50, 50, 50, 50, 50, 10, 30, 70, 90]), 'rimonta');
console.log('ok insights');

// Hanging / free pieces: 2.Qg4?? hangs the queen to Bxg4, which Black takes.
const hq = buildGame({ pgn: '1. e4 d5 2. Qg4 Bxg4' }).moves;
const hev = [[{ cp: 30, pv: ['e2e4'] }], [{ cp: -40, pv: ['d7d5'] }], [{ cp: 40, pv: ['e4d5'] }],
  [{ cp: 900, pv: ['c8g4', 'e4d5'] }], [{ cp: -900, pv: ['e4d5'] }]];
const hres = hq.map((mv, k) => classifyPly(mv, hev[k], hev[k + 1], k));
assert.deepEqual(summarize(hq, hev, hres, 'w').hung, ['q']);
assert.deepEqual(summarize(hq, hev, hres, 'b').free, [['q', 1]]);
console.log('ok tactics');
import { openingFamily } from '../extension/analysis.js';
assert.equal(openingFamily(openingFromEco('https://www.chess.com/openings/Kings-Indian-Attack-Double-Fianchetto-Pachman-System-6.e4').name), "King's Indian Attack");
assert.equal(openingFamily('Alapin Sicilian Defense Barmen Defense'), 'Alapin Sicilian Defense');
console.log('ok openings');

// Brilliant without capture in the PV: 5.Ng5!? leaves the knight en prise to h6xg5 (declined in the engine line).
const nf = 'r1bqkb1r/pppp1pp1/2n2n1p/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 5';
const ng5 = buildGame({ setup: nf, pgn: `[SetUp "1"]\n[FEN "${nf}"]\n\n5. Ng5` }).moves[0];
assert.equal(classifyPly(ng5, [{ cp: 60, pv: ['f3g5'] }, { cp: 20, pv: ['e1g1'] }], [{ cp: -60, pv: ['d7d5'] }], 20).cls, 'brilliant');
const oo = buildGame({ setup: nf, pgn: `[SetUp "1"]\n[FEN "${nf}"]\n\n5. O-O` }).moves[0];
assert.equal(classifyPly(oo, [{ cp: 60, pv: ['e1g1'] }, { cp: 20, pv: ['d2d3'] }], [{ cp: -60, pv: ['d7d6'] }], 20).cls, 'best');
console.log('ok brilliant');

// Motifs and puzzles: 2.Qg4?? hangs the queen; 3...Nf6?? allows Qxf7#.
import { motifOf, puzzlesOf, pvSan } from '../extension/analysis.js';
assert.equal(motifOf(hq[2], hev[2], hev[3]), 'pezzo-in-presa');
assert.equal(motifOf(m[5], [{ cp: -50, pv: ['g7g6'] }], [{ mate: 1, pv: ['h5f7'] }]), 'matto-concesso');
const pz = puzzlesOf(hq, hev, hres, 'w', 'g1');
assert.equal(pz.length, 1); assert.equal(pz[0].id, 'g1:2'); assert.deepEqual(pz[0].sol, ['e4d5']);
assert.deepEqual(pvSan(hq[2].before, ['e4d5', 'd8d5']), ['exd5', 'Qxd5']);
assert.equal(summarize(hq, hev, hres, 'w').errs[0][2], 'pezzo-in-presa');
console.log('ok puzzles');

// Insights: plies per move class (gallery) and mate streaks (a mate kept once and then lost = missed).
const sw = summarize(hq, hev, hres, 'w');
assert.deepEqual(sw.at, { best: [0], blunder: [2] });
const mev = [[{ mate: 3, pv: [] }], [{ mate: -2, pv: [] }], [{ mate: 2, pv: [] }], [{ cp: 100, pv: [] }], [{ cp: -100, pv: [] }]];
const mres = hq.map((mv, k) => classifyPly(mv, mev[k], mev[k + 1], k));
assert.deepEqual(summarize(hq, mev, mres, 'w').mates, [[3, 0]]);
console.log('ok insights v4');

// "Il tuo stile": verdicts only where the data is clear.
import { styleTraits, archetype } from '../extension/style.js';
const side = (o = {}) => ({ pieces: { p: 10, n: 10 }, moves: 20, checks: 2, captures: 8, earlyQ: false, castle: { side: 'k' }, ...o });
const clk = trouble => ({ trouble, used: [[5, 'm', 0.5]] });
const fake = Array.from({ length: 30 }, (_, i) => ({
  c: i % 2 ? 'b' : 'w', tc: 'blitz', rated: true, myR: 1000, oppR: 1000, end: i * 7200, out: i % 2 ? 'L' : 'W',
  my: { result: i % 2 ? 'resigned' : 'win' }, opp: { result: i % 2 ? 'win' : 'resigned' },
  p: { ...side({ checks: 5 + (i % 3), earlyQ: true }), plies: 60, first: [] }, op: side({ checks: i % 3 }), t: clk(true), ot: clk(false), ins: null, oins: null,
}));
const T = styleTraits(fake), v = id => T.find(t => t.id === id)?.verdict;
assert.equal(v('zeitnot'), 'minus');         // always in time trouble vs never
assert.equal(v('elo'), 'same');              // 50% scored, 50% expected
assert.equal(v('elo-w'), 'plus'); assert.equal(v('elo-b'), 'minus');
assert.equal(v('checks'), 'plus'); assert.equal(v('captures'), 'same');
assert.equal(T.find(t => t.id === 'acc'), undefined); // no engine data: no claim
assert.equal(archetype(T), 'Giocatore aggressivo');
console.log('ok style');

// Expected points by rating (chess.com Classification V2): flatter for weaker players; Miss only after the opponent's mistake.
import { expPts } from '../extension/analysis.js';
assert.equal(expPts({ cp: 0 }, 1000), 0.5);
assert.ok(expPts({ cp: 300 }, 800) < expPts({ cp: 300 }, 2000) && expPts({ cp: 300 }, 2000) < 0.75); // Lichess: 0.75
assert.equal(expPts({ mate: 2 }, 1000), 1); assert.equal(expPts({ mate: 0 }, 1000), 0);
const ms = m[2], winning = [{ cp: 400, pv: ['a2a3'] }], thrown = [{ cp: -50, pv: [] }];
assert.equal(classifyPly(ms, winning, thrown, 10, 0, 1000, [{ cp: 0, pv: [] }]).cls, 'miss');   // the opponent just gave it away
assert.equal(classifyPly(ms, winning, thrown, 10, 0, 1000, [{ cp: -400, pv: [] }]).cls, 'mistake'); // it was already winning
console.log('ok expected points');

// "Played like" rating: always available, depends on accuracy and time class, kept within ±400 of the opponent.
import { estimateElo, timeClass } from '../extension/analysis.js';
assert.equal(timeClass('180+2'), 'blitz'); assert.equal(timeClass('60'), 'bullet'); assert.equal(timeClass('600'), 'rapid'); assert.equal(timeClass('1/86400'), 'daily');
assert.equal(estimateElo(70), 1550);
assert.ok(estimateElo(70, null, 'bullet') > estimateElo(70) && estimateElo(70) > estimateElo(70, null, 'rapid'));
assert.equal(estimateElo(95, 1000), 1400); assert.equal(estimateElo(null, 1000), null);
console.log('ok elo');

// Time trouble: under 20 s the accuracy loss is halved; classification untouched.
import { applyZeitnot, clockBefore, pgnClocks } from '../extension/analysis.js';
assert.deepEqual(clockBefore([179, 178, 150, 12], 180), [180, 180, 179, 178]);
assert.deepEqual(pgnClocks('1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:00:19.5]}'), [179.9, 19.5]);
const zb = applyZeitnot({ acc: 49, cls: 'blunder' }, 12);
assert.equal(zb.acc, 70); assert.equal(zb.cls, 'blunder'); assert.equal(applyZeitnot({ acc: 49 }, 25).acc, 49);
console.log('ok zeitnot');
