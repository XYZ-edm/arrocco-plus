"""Fine-tune Maia-3 5M on one chess.com player's games: a "clone" that predicts (and plays) their moves.

Usage:  ~/Library/Caches/ArroccoPlus-maia/venv/bin/python clone/train_clone.py <username> [--epochs 2] [--extra games.json] [--refresh]

--extra: games played against the clone in the extension (sent there by clone/helper.py), always used for training.
--refresh: download the chess.com games again even if the cache is less than a day old.
A previous clone is replaced only if the new one predicts the (new) test set at least as well.

Steps: download the player's public games -> positions where the player moved (last 8 positions as history,
as Maia-3 expects) -> chronological split (newest 10% of games = test) -> measure base Maia-3 top-1 accuracy
-> fine-tune -> measure again -> save the best checkpoint + a metrics JSON for the extension.
"""
import argparse, json, random, sys, time, urllib.request
from collections import deque
from pathlib import Path
from types import SimpleNamespace

import chess, numpy as np, torch
import torch.nn.functional as F
from huggingface_hub import hf_hub_download
from maia3.dataset import tokenize_board, get_legal_moves_mask
from maia3.model_registry import MODEL_SPECS
from maia3.models import MAIA3Model
from maia3.utils import get_all_possible_moves, mirror_move

HERE = Path(__file__).resolve().parent
ALL_MOVES = get_all_possible_moves()
MOVE_IDX = {m: i for i, m in enumerate(ALL_MOVES)}
HIST = 8  # Maia-3 history length (positions)
TCN = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++="


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "arrocco-plus-clone"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def fetch_games(user, refresh=False):
    cache = HERE / "data" / f"{user}.json"
    if not refresh and cache.exists() and time.time() - cache.stat().st_mtime < 86400:
        return json.loads(cache.read_text())
    games = []
    for url in get(f"https://api.chess.com/pub/player/{user}/games/archives")["archives"]:
        games += [g for g in get(url)["games"] if g.get("rules") == "chess" and g.get("tcn") and g.get("time_class") != "daily"]
        print(f"\r  scaricate {len(games)} partite", end="", flush=True)
    print()
    cache.parent.mkdir(exist_ok=True)
    cache.write_text(json.dumps(games))
    return games


def decode_tcn(s):  # chess.com move encoding -> UCI (same as analysis.js)
    out = []
    for i in range(0, len(s), 2):
        a, b = TCN.index(s[i]), TCN.index(s[i + 1])
        promo = ""
        if b > 63:
            promo = "qnrbkp"[(b - 64) // 3]
            b = a + (-8 if a < 16 else 8) + (b - 1) % 3 - 1
        out.append(TCN[a % 8] + str(a // 8 + 1) + TCN[b % 8] + str(b // 8 + 1) + promo)
    return out


def samples_of(game, user, history):
    """(tokens, self_elo, oppo_elo, target index, legal mask) for every move the player made.
    Games against the clone carry "mine": the plies the player chose (their own moves and the ones they picked for the
    clone in "ask me" mode); otherwise the player's moves are those of their colour."""
    me = "white" if game["white"]["username"].lower() == user else "black"
    opp = "black" if me == "white" else "white"
    mine = set(game["mine"]) if game.get("mine") is not None else None
    board = chess.Board(game.get("initial_setup") or chess.STARTING_FEN)
    hist = deque([tokenize_board(board)], maxlen=history)
    out = []
    for ply, uci in enumerate(game.get("uci") or decode_tcn(game["tcn"])):  # "uci": games against the clone
        move = chess.Move.from_uci(uci)
        if move not in board.legal_moves:
            break
        if (ply in mine) if mine is not None else (board.turn == chess.WHITE) == (me == "white"):
            key = uci if board.turn == chess.WHITE else mirror_move(uci)
            if key in MOVE_IDX:
                toks = torch.cat(list(hist), dim=1)
                if len(hist) < history:  # pad with the earliest position, like Maia-3 inference
                    toks = torch.cat([hist[0].repeat(1, history - len(hist)), toks], dim=1)
                legal = get_legal_moves_mask(board, MOVE_IDX).nonzero().flatten().tolist()
                # compact storage (8 GB Macs): bit-packed planes + legal move indices
                out.append((np.packbits(toks.numpy().astype(np.uint8)), game[me]["rating"], game[opp]["rating"], MOVE_IDX[key], legal))
        board.push(move)
        hist.append(tokenize_board(board))
    return out


def batches(data, size, shuffle):
    idx = list(range(len(data)))
    if shuffle:
        random.shuffle(idx)
    for i in range(0, len(idx), size):
        b = [data[j] for j in idx[i:i + size]]
        toks = torch.from_numpy(np.stack([np.unpackbits(x[0])[:64 * 12 * HIST] for x in b]).reshape(len(b), 64, 12 * HIST)).float()
        mask = torch.zeros(len(b), len(ALL_MOVES), dtype=torch.bool)
        for r, x in enumerate(b):
            mask[r, x[4]] = True
        yield toks, torch.tensor([x[1] for x in b]), torch.tensor([x[2] for x in b]), torch.tensor([x[3] for x in b]), mask


@torch.no_grad()
def accuracy(model, data, device):
    model.eval()
    ok = n = 0
    for toks, se, oe, y, mask in batches(data, 512, False):
        logits = model(toks.to(device), se.to(device), oe.to(device))[0].float()
        logits = logits.masked_fill(~mask.to(device), float("-inf"))
        ok += (logits.argmax(1).cpu() == y).sum().item()
        n += len(y)
    return ok / max(n, 1)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("user")
    ap.add_argument("--epochs", type=int, default=2)  # best test accuracy came after epoch 1 (58.7%), then overfitting
    ap.add_argument("--lr", type=float, default=5e-5)
    ap.add_argument("--extra")
    ap.add_argument("--refresh", action="store_true")
    args = ap.parse_args()
    user = args.user.lower()
    random.seed(0); torch.manual_seed(0)
    device = "mps" if torch.backends.mps.is_available() else "cpu"

    spec = next(s for s in MODEL_SPECS if s.name == "maia3-5m")
    cfg = SimpleNamespace(**spec.config)
    model = MAIA3Model(cfg)
    sd = torch.load(hf_hub_download(spec.repo_id, spec.checkpoint_filename), map_location="cpu", weights_only=True)
    sd = sd.get("model_state_dict", sd)
    model.load_state_dict({k.replace("smolgen", "gab"): v for k, v in sd.items()}, strict=False)
    model.to(device)

    games = sorted(fetch_games(user, args.refresh), key=lambda g: g["end_time"])
    extra = json.loads(Path(args.extra).read_text()) if args.extra and Path(args.extra).exists() else []
    if len(games) < 50:
        sys.exit(f"Solo {len(games)} partite: troppo poche per un clone affidabile.")
    cut = int(len(games) * 0.9)
    print(f"{len(games)} partite: {cut} per l'addestramento, {len(games) - cut} (le più recenti) per il test")
    train, test = [], []
    for i, g in enumerate(games):
        (train if i < cut else test).extend(samples_of(g, user, cfg.history))
        if i % 200 == 0:
            print(f"\r  preparo le posizioni… {i}/{len(games)}", end="", flush=True)
    for g in extra:  # {uci: [...], you: 'white'|'black', rating, clone_elo}: the player's moves only
        me, opp = (user, "clone") if g["you"] == "white" else ("clone", user)
        # mine: also the clone's moves the player picked; for those, "self" is still the player (ratings swapped would be wrong)
        train.extend(samples_of({"uci": g["uci"], "mine": g.get("mine"), "white": {"username": me, "rating": g["rating"] if g["you"] == "white" else g["clone_elo"]},
                                 "black": {"username": opp, "rating": g["clone_elo"] if g["you"] == "white" else g["rating"]}}, user, cfg.history))
    print()
    print(f"{len(train)} mosse di addestramento ({len(extra)} partite contro il clone), {len(test)} di test")

    base = accuracy(model, test, device)
    print(f"Maia-3 base: indovina il {base:.1%} delle tue mosse")
    out = HERE / "models"
    prev = None  # the clone in use, measured on today's test set: a retrain must not make it worse
    if (out / f"{user}.pt").exists():
        old = MAIA3Model(cfg)
        old.load_state_dict(torch.load(out / f"{user}.pt", map_location="cpu", weights_only=True), strict=False)
        prev = accuracy(old.to(device), test, device)
        del old
        print(f"Clone attuale: {prev:.1%}")
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr, weight_decay=0.01)
    best, best_sd, history = base, {k: v.clone() for k, v in model.state_dict().items()}, []
    for ep in range(args.epochs):
        model.train()
        t0, tot = time.time(), 0.0
        for i, (toks, se, oe, y, mask) in enumerate(batches(train, 128, True)):
            if i % 100 == 0:
                print(f"\r  epoca {ep + 1}: batch {i}/{len(train) // 128}", end="", flush=True)
            logits = model(toks.to(device), se.to(device), oe.to(device))[0]
            logits = logits.masked_fill(~mask.to(device), -1e4)
            loss = F.cross_entropy(logits, y.to(device))
            opt.zero_grad(); loss.backward(); opt.step()
            tot += loss.item()
        acc = accuracy(model, test, device)
        history.append(round(acc, 4))
        print(f"\repoca {ep + 1}: loss {tot / (i + 1):.3f}, test {acc:.1%} ({time.time() - t0:.0f}s)")
        if acc > best:
            best, best_sd = acc, {k: v.detach().cpu().clone() for k, v in model.state_dict().items()}

    out.mkdir(exist_ok=True)
    if prev is not None and best < prev:
        print(f"KEEP: il nuovo clone ({best:.1%}) non batte quello attuale ({prev:.1%}): resta quello attuale")
        sys.exit(3)
    torch.save(best_sd, out / f"{user}.pt")
    elo = games[-1]["white" if games[-1]["white"]["username"].lower() == user else "black"]["rating"]
    meta = {"user": user, "games": len(games), "clone_games": len(extra), "train_moves": len(train), "test_moves": len(test),
            "base_acc": round(base, 4), "prev_acc": prev and round(prev, 4), "clone_acc": round(best, 4), "epochs": history, "elo": elo,
            "trained": time.strftime("%Y-%m-%d"), "ts": int(time.time()), "last_game": games[-1]["end_time"]}
    (out / f"{user}.json").write_text(json.dumps(meta, indent=1))
    print(f"Clone: {best:.1%} (base {base:.1%}) -> {out / (user + '.pt')}")


if __name__ == "__main__":
    main()
