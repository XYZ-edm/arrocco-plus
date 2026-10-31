import fs from 'node:fs';
const seen = new Set(), out = [];
for (const f of ['games.json', 'games-low.json']) if (fs.existsSync(f)) for (const g of JSON.parse(fs.readFileSync(f))) { const id = g.url.split('/').pop(); if (!seen.has(id)) { seen.add(id); out.push(g); } }
fs.writeFileSync('all.json', JSON.stringify(out));
const B = [0, 600, 1000, 1400, 1800, 2200, 4000];
console.log(out.length, 'games;', B.slice(0, -1).map((b, i) => `${b}-${B[i + 1]}: ${out.filter(g => (g.white.rating + g.black.rating) / 2 >= b && (g.white.rating + g.black.rating) / 2 < B[i + 1]).length}`).join(', '));
