"""Arrocco Plus helper: lets the clone keep learning, with no Terminal and no app rebuild.

Started at login by ~/Library/LaunchAgents/com.arrocco.helper.plist (port 11436, only the extension's origins).
- POST /clone/games    a finished game played against the clone (the player's moves are training data)
- GET  /clone/status   metrics of the clone in use, new data waiting, training state
- GET  /clone/weights  the newest clone weights (the extension falls back to the bundled ones)
- POST /clone/train    retrain now
Every hour it also retrains by itself when there are >= 3 new games (chess.com or vs the clone) and the Mac has
been idle for 10 minutes. Training starts from Maia-3 again on all the data and the new clone replaces the old one
only if it predicts the player's newest games at least as well (train_clone.py exits 3 otherwise).
Runs with the system python3 (stdlib only); training runs in the Maia venv. Installed by clone/install_helper.sh into
~/Library/Application Support/ArroccoPlus/bin (a login agent can't read ~/Desktop without a privacy prompt).
"""
import json, subprocess, sys, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
SUPPORT = Path.home() / "Library/Application Support/ArroccoPlus"
PY = Path.home() / "Library/Caches/ArroccoPlus-maia/venv/bin/python"
ORIGINS = ("safari-web-extension://", "chrome-extension://", "moz-extension://")
NEW_GAMES, IDLE_S = 3, 600
SUPPORT.mkdir(parents=True, exist_ok=True)
lock, state = threading.Lock(), {"training": False, "last": None}


def user():
    return json.loads((SUPPORT / "user.json").read_text())["user"] if (SUPPORT / "user.json").exists() else None


def games_file(u):
    return SUPPORT / f"clone-games-{u}.json"


def load_games(u):
    f = games_file(u)
    return json.loads(f.read_text()) if f.exists() else []


def meta(u):
    f = SUPPORT / f"{u}.json"
    return json.loads(f.read_text()) if f.exists() else None


def new_chesscom_games(u, since):
    """Finished standard non-daily games after `since` in the current and previous monthly archives."""
    req = lambda url: json.load(urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "arrocco-plus-helper"}), timeout=30))
    archives = req(f"https://api.chess.com/pub/player/{u}/games/archives")["archives"][-2:]
    return sum(1 for a in archives for g in req(a)["games"]
               if g.get("rules") == "chess" and g.get("time_class") != "daily" and g["end_time"] > since)


def pending(u):
    m = meta(u) or {}
    clone_new = sum(1 for g in load_games(u) if g["end"] > m.get("seen", m.get("ts", 0)))
    try:
        cc_new = new_chesscom_games(u, m.get("seen_game", m.get("last_game", 0)))
    except Exception:
        cc_new = 0
    return clone_new, cc_new


def train(u, why):
    with lock:
        if state["training"]:
            return False
        state["training"] = True
    def run():
        log = (SUPPORT / "train.log").open("w")
        log.write(f"{time.ctime()} · {why}\n"); log.flush()
        extra = SUPPORT / "extra.json"
        extra.write_text(json.dumps(load_games(u)))
        r = subprocess.run(["caffeinate", "-i", str(PY), "-u", str(HERE / "train_clone.py"), u, "--refresh", "--extra", str(extra)],
                           stdout=log, stderr=subprocess.STDOUT, cwd=HERE.parent)
        if r.returncode == 0:
            r = subprocess.run([str(PY), str(HERE / "export_clone.py"), u, str(SUPPORT / "out")], stdout=log, stderr=subprocess.STDOUT)
            if r.returncode == 0:
                (SUPPORT / "out/clone.int8.bin").replace(SUPPORT / f"{u}.int8.bin")
                (SUPPORT / "out/clone.json").replace(SUPPORT / f"{u}.json")
                state["last"] = "migliorato"
        else:
            state["last"] = "invariato" if r.returncode == 3 else "errore"
            if r.returncode == 3:  # no improvement: the clone stays, but this data counts as seen (no retrain loop)
                m = meta(u)
                if m:
                    data = HERE / "data" / f"{u}.json"
                    m["seen"] = int(time.time())
                    m["seen_game"] = max((g["end_time"] for g in json.loads(data.read_text())), default=0) if data.exists() else m.get("last_game", 0)
                    (SUPPORT / f"{u}.json").write_text(json.dumps(m, indent=1))
        log.write(f"{time.ctime()} · fine: {state['last']}\n"); log.close()
        state["training"] = False  # last: the status never shows "done" before the metadata is written
    threading.Thread(target=run, daemon=True).start()
    return True


def idle_seconds():
    out = subprocess.run(["ioreg", "-c", "IOHIDSystem"], capture_output=True, text=True).stdout
    for line in out.splitlines():
        if "HIDIdleTime" in line:
            return int(line.split("=")[-1]) / 1e9
    return 0


# Watchdog for the AI coach: after a reboot (2026-10-16) the login agent com.arrocco.ollama was not loaded at all,
# while this helper was. Every 30 s: if nothing answers on 11435, (re)load that agent; if launchd refuses, start the
# same server directly with the same settings (see ~/Library/LaunchAgents/com.arrocco.ollama.plist).
OLLAMA_ENV = {"OLLAMA_HOST": "127.0.0.1:11435", "OLLAMA_ORIGINS": "safari-web-extension://*,chrome-extension://*,moz-extension://*",
              "OLLAMA_CONTEXT_LENGTH": "4096", "OLLAMA_MAX_LOADED_MODELS": "1", "LLAMA_ARG_CACHE_RAM": "0", "OLLAMA_KEEP_ALIVE": "5m"}


def coach_up():
    try:
        urllib.request.urlopen("http://127.0.0.1:11435/api/version", timeout=3).read()
        return True
    except Exception:
        return False


def coach_watchdog():
    import os
    plist, uid = Path.home() / "Library/LaunchAgents/com.arrocco.ollama.plist", os.getuid()
    while True:
        if not coach_up():
            subprocess.run(["launchctl", "bootstrap", f"gui/{uid}", str(plist)], capture_output=True)
            time.sleep(8)
            if not coach_up():
                log = open("/tmp/arrocco-ollama.log", "a")
                subprocess.Popen(["/Applications/Ollama.app/Contents/Resources/ollama", "serve"], env={**os.environ, **OLLAMA_ENV},
                                 stdout=log, stderr=log, start_new_session=True)
        time.sleep(30)


def scheduler():
    while True:
        time.sleep(3600)
        u = user()
        if u and not state["training"] and idle_seconds() >= IDLE_S and sum(pending(u)) >= NEW_GAMES:
            train(u, "automatico")


class H(BaseHTTPRequestHandler):
    def head(self, code, ctype=None, length=0):
        """Status + CORS headers; False (and 403) when the caller is not the extension."""
        o = self.headers.get("Origin", "")
        if not o.startswith(ORIGINS):
            self.send_response(403); self.send_header("Content-Length", "0"); self.end_headers()
            return False
        self.send_response(code)
        self.send_header("Access-Control-Allow-Origin", o)
        self.send_header("Access-Control-Allow-Methods", "GET, POST")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")
        if ctype:
            self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(length))
        self.end_headers()
        return True

    def reply(self, obj=None, body=None, ctype="application/json"):
        body = body if body is not None else json.dumps(obj).encode()
        if self.head(200, ctype, len(body)):
            self.wfile.write(body)

    def fail(self, code):
        self.head(code)

    def do_OPTIONS(self):
        self.head(204)

    def do_GET(self):
        u = user()
        if self.path.startswith("/clone/status"):
            c, n = pending(u) if u else (0, 0)
            return self.reply({"user": u, "meta": meta(u) if u else None, "training": state["training"], "last": state["last"],
                               "clone_new": c, "chesscom_new": n, "clone_games": len(load_games(u)) if u else 0, "auto_after": NEW_GAMES})
        if self.path.startswith("/clone/weights") and u and (SUPPORT / f"{u}.int8.bin").exists():
            return self.reply(body=(SUPPORT / f"{u}.int8.bin").read_bytes(), ctype="application/octet-stream")
        self.fail(404)

    def do_POST(self):
        try:
            data = json.loads(self.rfile.read(min(int(self.headers.get("Content-Length", 0)), 1_000_000)) or b"{}")
        except ValueError:
            return self.fail(400)
        if self.path == "/clone/games":
            u = str(data.get("user", "")).lower()
            g = {k: data.get(k) for k in ("id", "uci", "you", "rating", "clone_elo", "end", "mine")}
            if not u or g["you"] not in ("white", "black") or not isinstance(g["uci"], list) or not g["id"] or not isinstance(g["mine"], (list, type(None))):
                return self.fail(400)
            (SUPPORT / "user.json").write_text(json.dumps({"user": u}))
            games = [x for x in load_games(u) if x["id"] != g["id"]] + [g]
            games_file(u).write_text(json.dumps(games))
            return self.reply({"ok": True, "clone_games": len(games)})
        if self.path == "/clone/train":
            u = str(data.get("user") or user() or "").lower()
            if not u:
                return self.fail(400)
            (SUPPORT / "user.json").write_text(json.dumps({"user": u}))
            return self.reply({"started": train(u, "richiesto dall'utente")})
        self.fail(404)

    def log_message(self, *a):
        pass


if __name__ == "__main__":
    threading.Thread(target=scheduler, daemon=True).start()
    threading.Thread(target=coach_watchdog, daemon=True).start()
    ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1]) if len(sys.argv) > 1 else 11436), H).serve_forever()
