# Third-party components

Arrocco Plus is licensed under the GNU AGPL v3 (see `LICENSE`). It bundles the following components, each under its own license.

| Component | Where | Author | License |
|---|---|---|---|
| Stockfish.js 19 (lite, single-threaded WASM + asm.js build) | `extension/lib/stockfish*` | Chess.com LLC / nmrugg, based on Stockfish by the Stockfish developers; net by Chris Bao | GPL-3.0 |
| chessground 9.2.1 | `extension/lib/chessground*` | Lichess | GPL-3.0 |
| chess.js 1.4.0 | `extension/lib/chess.js` | Jeff Hlywa | BSD-2-Clause |
| maia3-web (TypeScript port of Maia-3) | `extension/lib/maia3/` | Geoffrey Plitt; Maia-3 by the University of Toronto CSSLab | AGPL-3.0 (see `extension/lib/maia3/NOTICE`) |
| Anthropic TypeScript SDK 0.133.0 (bundled) | `extension/lib/anthropic.js` | Anthropic | MIT |

`extension/lib/stockfish.js` is patched: the WASM is loaded with `arrayBuffer` + `instantiate` instead of `instantiateStreaming` (Safari).

## Piece sets (`extension/pieces/`, from the Lichess project)

| Set | Author | License |
|---|---|---|
| cburnett | Colin M.L. Burnett | GPLv2+ |
| merida | Armando Hernandez Marroquin | GPLv2+ |
| chessnut | Alexis Luengas | Apache-2.0 |
| staunty, maestro, cardinal | sadsnake1 | CC BY-NC-SA 4.0 (non-commercial) |
| california | Jerry S. | CC BY-NC-SA 4.0 (non-commercial) |

The CC BY-NC-SA sets may not be used commercially; remove them from any commercial fork.

## Not included

- No assets from any chess website: no pieces, fonts, icons, images or sound files. Move sounds are synthesized in the browser (`extension/sounds.js`).
- No trained model weights. The "clone" is trained locally on each user's own games (see README).
