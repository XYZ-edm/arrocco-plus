<h1 align="center">♜ Arrocco Plus</h1>

<p align="center"><b>Free, unlimited analysis of your online chess games — computed on your own computer.</b><br>
Move-by-move review, deep statistics, puzzles from your own mistakes, and an AI that plays like you.</p>

<p align="center">
  <img src="https://img.shields.io/badge/price-free-26946f?style=flat-square">
  <img src="https://img.shields.io/badge/engine-Stockfish%2019%20(WASM)-34b38a?style=flat-square">
  <img src="https://img.shields.io/badge/runs-100%25%20local-5b8fd6?style=flat-square">
  <img src="https://img.shields.io/badge/license-AGPL--3.0-9aa1ab?style=flat-square">
</p>

<p align="center"><img src="docs/review.png" alt="Move-by-move review of Morphy's Opera Game (1858): 16. Qb8+ marked as a brilliant move, with the evaluation graph and the move list" width="100%"></p>

- **No limits, no account, no server.** Stockfish 19 runs inside your browser, so you can analyse every game you have ever played.
- **It explains, it doesn't just score.** Each move gets a verdict (brilliant … blunder), the better move as an arrow, and the key moments of the game. You can try your own lines and see them judged live.
- **It learns how you play.** A small neural network (Maia-3) is fine-tuned on your games, so you can play against a copy of yourself.

> The interface is in Italian. Games are read from chess.com's **public** API, the only site supported today. Independent hobby project: not affiliated with, endorsed by or connected to chess.com or any other chess website.

## Quick start

1. Download `arrocco-plus-extension.zip` from the [latest release](https://github.com/XYZ-edm/arrocco-plus/releases/latest) and unzip it.
2. **Chrome / Edge / Brave:** open `chrome://extensions`, turn on *Developer mode*, click *Load unpacked* and pick the unzipped folder.
   **Safari (macOS):** clone this repository and run `./build-safari.sh` (needs Xcode).
3. Open one of your **finished** games and press **★ Analizza con Arrocco**, or open the extension popup and paste any PGN.

## What's inside

| | |
|---|---|
| **Review** | Accuracy, estimated rating, eval graph, best-move arrows, key moments, your own variations classified as you play them. |
| **Statistics** | 24 sections over all your games: openings, phases, clock use, opponents, tilt, conversion, a **weakness map** with a training plan, and "Your style", where every claim is tested against your own opponents. |
| **Puzzles** | Generated from your own mistakes, with spaced repetition. |
| **Repertoire** | Your opening tree with scores, weak spots and a drill on your own moves. |
| **Clone** | Play against a Maia-3 network fine-tuned on your games; it keeps learning from the games you play against it. |
| **AI coach** *(optional)* | Plain-language explanations from a local LLM (Ollama) or Claude with your own key. The model only rewords facts computed by Stockfish, so it can't invent lines. |

## Numbers, not vibes

Every heuristic was tuned on real data with a script you can rerun (`calibration/`):

- **Accuracy:** mean error 4.9 points against reference accuracies published with 115 public games (4.7 on a second sample of 576).
- **Move verdicts:** based on *expected points lost*, with winning chances that depend on rating, fitted on 35,137 positions.
- **Brilliant moves:** 51 of 100 found on a public benchmark of labelled brilliancies, 2.9 false alarms per 1,000 moves.
- **Clone:** on a public test player (3,170 games), Maia-3 guesses 51.9% of their moves; the fine-tuned clone **58.7%**.

## Privacy and fair play

- Your games, statistics and clone stay on your computer. The only network calls are the site's **public** game archive, `127.0.0.1` for the optional coach and clone services, and Anthropic's API only if you choose the Claude coach with your own key.
- Public game archives contain **finished games only**, so the extension cannot help during a game.
- No assets from any chess website are included: pieces are open-source sets, sounds are synthesized in the browser.

## Optional: train your clone

```bash
python3 -m venv --system-site-packages ~/Library/Caches/ArroccoPlus-maia/venv
~/Library/Caches/ArroccoPlus-maia/venv/bin/pip install torch python-chess huggingface_hub
git clone https://github.com/CSSLab/maia3 && ~/Library/Caches/ArroccoPlus-maia/venv/bin/pip install -e maia3
~/Library/Caches/ArroccoPlus-maia/venv/bin/python clone/train_clone.py <your-username>
~/Library/Caches/ArroccoPlus-maia/venv/bin/python clone/export_clone.py <your-username>
clone/install_helper.sh <your-username>
```

`install_helper.sh` adds a small local service (port 11436) that retrains the clone when you have played enough new games against it. A new clone replaces the old one only if it predicts your latest games at least as well.

## Development

```bash
npm test   # classification, accuracy, rating estimate, style statistics, time trouble
```

To try the pages without installing anything, serve `extension/` with any static server and open `review.html` or `insights.html?u=<username>`.

## Credits and license

Built on [Stockfish](https://stockfishchess.org), [chessground](https://github.com/lichess-org/chessground), [chess.js](https://github.com/jhlywa/chess.js), [Maia-3](https://github.com/CSSLab/maia3) and open-source piece sets from the Lichess project; full list in [`THIRD_PARTY.md`](THIRD_PARTY.md).

AGPL-3.0, see [`LICENSE`](LICENSE). Product and site names belong to their respective owners and are used only to describe compatibility.
