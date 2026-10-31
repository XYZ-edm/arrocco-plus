// Collect public games that carry chess.com's own accuracies (ground truth for calibration).
import fs from 'node:fs';
const get = async u => { const r = await fetch(u, { headers: { 'User-Agent': 'arrocco-plus-calibration' } }); if (!r.ok) throw new Error(r.status); return r.json(); };
const players = (await get('https://api.chess.com/pub/country/IT/players')).players;
const out = [];
const seen = new Set();
for (let i = 0; out.length < 90 && i < 400; i++) {
  const u = players[Math.floor(Math.random() * players.length)];
  if (seen.has(u)) continue; seen.add(u);
  try {
    const { archives } = await get(`https://api.chess.com/pub/player/${u}/games/archives`);
    if (!archives.length) continue;
    const { games } = await get(archives.at(-1));
    const g = games.filter(g => g.rules === 'chess' && g.accuracies && g.tcn && g.tcn.length >= 40 && g.time_class !== 'daily').at(-1);
    if (g) { out.push(g); process.stdout.write(`${out.length} ${g.white.rating}/${g.black.rating}\n`); }
  } catch {}
}
fs.writeFileSync('calib-games.json', JSON.stringify(out));
