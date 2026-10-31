// Stratified sample of public chess.com games that chess.com already reviewed (they carry "accuracies").
import fs from 'node:fs';
const get = async u => { for (let t = 0; t < 3; t++) { const r = await fetch(u, { headers: { 'User-Agent': 'arrocco-plus-calibration' } }); if (r.ok) return r.json(); if (r.status === 404) throw new Error(404); await new Promise(s => setTimeout(s, 2000)); } throw new Error('fail'); };
const B = [[0, 600], [600, 1000], [1000, 1400], [1400, 1800], [1800, 2200], [2200, 3500]], PER = 70;
const out = B.map(() => []), seenG = new Set(), seenP = new Set();
const queue = process.argv[2] ? [process.argv[2]] : []; // optional seed player
for (const t of ['CM', 'FM', 'NM']) queue.push(...(await get(`https://api.chess.com/pub/titled/${t}`)).players.sort(() => Math.random() - 0.5).slice(0, 25));
queue.push(...(await get('https://api.chess.com/pub/country/IT/players')).players.sort(() => Math.random() - 0.5).slice(0, 40));
const full = () => out.every(b => b.length >= PER);
const t0 = Date.now();
while (queue.length && !full() && Date.now() - t0 < 20 * 60e3) { // ponytail: 20 min cap, partial buckets are fine
  const u = queue.splice(Math.floor(Math.random() * Math.min(queue.length, 30)), 1)[0].toLowerCase();
  if (seenP.has(u)) continue; seenP.add(u);
  try {
    const { archives } = await get(`https://api.chess.com/pub/player/${u}/games/archives`);
    if (!archives.length) continue;
    const { games } = await get(archives.at(-1));
    let taken = 0;
    for (const g of games.reverse()) {
      queue.push(g.white.username, g.black.username);
      if (taken >= 2 || g.rules !== 'chess' || !g.accuracies || !g.tcn || g.tcn.length < 40 || g.time_class === 'daily' || g.initial_setup && !g.initial_setup.startsWith('rnbqkbnr/pppppppp')) continue;
      const id = g.url.split('/').pop(); if (seenG.has(id)) continue;
      const avg = (g.white.rating + g.black.rating) / 2, bi = B.findIndex(([a, b]) => avg >= a && avg < b);
      if (bi < 0 || out[bi].length >= PER || Math.abs(g.white.rating - g.black.rating) > 300) continue;
      seenG.add(id); out[bi].push(g); taken++;
    }
    fs.writeFileSync('progress.txt', `${out.map(b => b.length).join(' ')} players ${seenP.size}`);
    if (seenP.size % 20 === 0) fs.writeFileSync('games.json', JSON.stringify(out.flat()));
  } catch {}
}
fs.writeFileSync('games.json', JSON.stringify(out.flat()));
console.log('\nsaved', out.flat().length);
