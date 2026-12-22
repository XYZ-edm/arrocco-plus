// Adds an "Analizza con Arrocco" button on finished-game pages. Data comes only from chess.com's PUBLIC API (the monthly game
// archives), which only contains finished games: no engine help during play (fair play).
const api = globalThis.browser ?? chrome;
const gameId = () => location.pathname.match(/\/game\/(?:(live|daily)\/)?(\d+)/);
const LABEL = '★ Analizza con Arrocco';
const btn = Object.assign(document.createElement('button'), { textContent: LABEL, hidden: true });
btn.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;padding:12px 18px;border:0;border-radius:10px;' +
  'background:linear-gradient(100deg,#8b5cf6,#ec4899);color:#fff;font:800 16px system-ui;cursor:pointer;text-shadow:0 1px 0 rgba(0,0,0,.2);' +
  'box-shadow:inset 0 1px 0 rgba(255,255,255,.3),inset 0 -1px 0 #5b21b6,0 2px 8px rgba(0,0,0,.4)';
document.body.append(btn);
setInterval(() => (btn.hidden = !gameId()), 1000); // chess.com is a SPA: the URL changes without page loads

const getJSON = async url => { const r = await fetch(url); if (!r.ok) throw new Error(r.status); return r.json(); };
// The players' usernames: from the tab title ("Chess: A vs B - 1234 - Chess.com"), else from the player bars.
function players() {
  const t = document.title.match(/:\s*(\S+)\s+vs\.?\s+(\S+)/i);
  const bars = [...document.querySelectorAll('.cc-user-username-component')].map(e => e.textContent.trim()).filter(u => u && !/^(player|opponent)$/i.test(u));
  return [...new Set([...(t ? [t[1], t[2]] : []), ...bars].map(u => u.toLowerCase()))];
}
// The game in a player's last two monthly archives (public API, finished games only).
async function findGame(id) {
  for (const u of players()) {
    try {
      const { archives } = await getJSON(`https://api.chess.com/pub/player/${encodeURIComponent(u)}/games/archives`);
      for (const a of archives.slice(-2).reverse()) {
        const g = (await getJSON(a)).games.find(x => x.url.endsWith('/' + id));
        if (g) return g;
      }
    } catch { /* next player */ }
  }
  throw new Error('partita non trovata nell’archivio pubblico di chess.com. Se è appena finita riprova tra un minuto; le partite in corso non si possono analizzare (fair play).');
}
const clocks = pgn => [...(pgn || '').matchAll(/\[%clk (\d+):(\d+):([\d.]+)\]/g)].map(m => +m[1] * 3600 + +m[2] * 60 + +m[3]);

btn.onclick = async () => {
  const [, , id] = gameId();
  const tab = window.open('about:blank'); // open now: popup blockers (Safari) drop window.open calls made after an await
  btn.textContent = '…';
  try {
    const g = await findGame(id);
    if (g.rules !== 'chess') throw new Error('per ora solo scacchi standard (niente 960/varianti).');
    const result = g.white.result === 'win' ? '1-0' : g.black.result === 'win' ? '0-1' : '½-½';
    const info = {
      id, tcn: g.tcn, setup: g.initial_setup || undefined, white: g.white.username, black: g.black.username, whiteElo: g.white.rating,
      blackElo: g.black.rating, result, eco: g.eco, end: g.end_time, date: new Date(g.end_time * 1000).toLocaleDateString('it-IT'),
      tc: g.time_class, timeControl: g.time_control, clk: g.time_class === 'daily' ? undefined : clocks(g.pgn), base: +String(g.time_control).split('+')[0] || undefined,
    };
    const url = api.runtime.getURL('review.html') + '#' + encodeURIComponent(JSON.stringify(info));
    if (tab) tab.location.href = url;
    else location.href = url; // popup blocked: open the review in this tab
  } catch (e) {
    tab?.close();
    alert('Arrocco Plus: ' + e.message);
  } finally {
    btn.textContent = LABEL;
  }
};
