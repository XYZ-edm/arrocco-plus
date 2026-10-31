// chess.com public API: player's standard games over the last N months (sequential: the API throttles bursts).
const months = new Map(); // archive url -> games (session cache)

export async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(r.status === 404 ? 'Utente non trovato' : `API chess.com: HTTP ${r.status}`);
  return r.json();
}

// period: number of months or 'all'. isStale() lets a newer request cancel this one (returns null).
export async function fetchGames(user, period, onStatus = () => {}, isStale = () => false) {
  const { archives } = await getJSON(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
  const pick = period === 'all' ? archives : archives.slice(-period);
  const list = [];
  for (const [i, url] of pick.entries()) {
    if (isStale()) return null;
    onStatus(`Scarico le partite… mese ${i + 1}/${pick.length}`);
    if (!months.has(url)) months.set(url, (await getJSON(url)).games);
    list.push(...months.get(url));
  }
  return list.filter(g => g.rules === 'chess' && g.tcn).sort((a, b) => a.end_time - b.end_time);
}
