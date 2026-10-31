Expected-points curve by rating (classification), 2026-10-13. Run from a scratch folder holding a copy of the
extension's lib/stockfish.js renamed stockfish.cjs + stockfish.wasm (the project package.json is "type": "module"):
  node collect.mjs; node collect-low.mjs; node merge.mjs        -> all.json (576 reviewed chess.com games)
  for i in 0..5: node analyse.mjs $i 6                          -> evals-*.json (depth 14, MultiPV 2, ~25 min)
  node rows.mjs; <maia venv>/bin/python -I fit.py               -> beta(r) coefficients (EP_C in analysis.js) + CAPS2 checks
  node compare.mjs; node extra.mjs                              -> old vs new class counts per rating band
Brilliant: dataset chessigma-brilliant-benchmark.json (https://www.chessigma.com/benchmarks/brilliant/data, 100 games, field ply = 1-based ply of chess.com's brilliant); node analyse-bril.mjs i 6 -> bril-*.json; node evalbril.mjs <json>; node gridbril.mjs <json>.
Elo stimato: node elofeat.mjs -> elo.json; python elofit.py / elofit2.py / elofit3.py (stesse 576 partite).
