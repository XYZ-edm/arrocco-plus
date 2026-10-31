// Tiny SVG/HTML chart builders. Every mark can carry data-tip="..." (one global tooltip).
export const C = { win: '#34b38a', draw: '#9aa1ab', loss: '#e0473d', bar: '#6f6b8f', acc: '#5d9bcb', grid: 'rgba(255,255,255,.08)', axis: 'rgba(255,255,255,.5)' };
export const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const tip = t => (t ? ` data-tip="${esc(t)}"` : '');
const W = 700;

function niceMax(v) {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v)), n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}
// Axis range hugging the data (ratings 3300-3400 must not start at 0).
function niceRange(min, max) {
  const raw = (max - min) / 4 || 1, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map(k => k * p).find(s => s >= raw);
  return [Math.floor(min / step) * step, Math.ceil(max / step) * step || step];
}
const fmtN = v => (Math.abs(v) >= 100000 ? Math.round(v / 1000) + 'k' : Math.abs(v) >= 100 ? Math.round(v).toLocaleString('it-IT') : String(Math.round(v * 10) / 10));
// Thin out x labels so they never collide.
const every = (n, room) => Math.max(1, Math.ceil(n / room));

function frame(H, yMax, yMin, L, fmt) {
  let g = '';
  for (let i = 0; i <= 4; i++) {
    const v = yMin + ((yMax - yMin) * i) / 4, y = 10 + (1 - i / 4) * (H - 32);
    g += `<line x1="${L}" x2="${W}" y1="${y}" y2="${y}" stroke="${C.grid}"/><text x="${L - 6}" y="${y + 4}" text-anchor="end" fill="${C.axis}" font-size="11">${fmt(v)}</text>`;
  }
  return g;
}

// Vertical columns. items: [{label, value, tip}]
export function columns(items, { color = C.bar, H = 200, fmt = fmtN, yMax } = {}) {
  if (!items.length) return empty();
  const L = 40, top = yMax ?? niceMax(Math.max(...items.map(i => i.value))), slot = (W - L) / items.length;
  const bw = Math.min(28, slot * 0.7), sk = every(items.length, 12);
  const bars = items.map((it, i) => {
    const h = (it.value / top) * (H - 32), x = L + i * slot + (slot - bw) / 2, y = H - 22 - h;
    return `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(h, 0)}" rx="3" fill="${color}"${tip(it.tip ?? `${it.label}: ${fmt(it.value)}`)}/>` +
      (i % sk === 0 ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" fill="${C.axis}" font-size="11">${esc(it.label)}</text>` : '');
  }).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${frame(H, top, 0, L, fmt)}${bars}</svg></div>`;
}

// 100% stacked W/D/L columns. items: [{label, w, d, l}]
export function stacked(items, { H = 200 } = {}) {
  items = items.filter(i => i.w + i.d + i.l);
  if (!items.length) return empty();
  const L = 40, slot = (W - L) / items.length, bw = Math.min(28, slot * 0.7), sk = every(items.length, 12), ph = H - 32;
  const cols = items.map((it, i) => {
    const n = it.w + it.d + it.l, x = L + i * slot + (slot - bw) / 2;
    let y = H - 22, out = '';
    for (const [k, col] of [['w', C.win], ['d', C.draw], ['l', C.loss]]) {
      const hh = (it[k] / n) * ph;
      y -= hh;
      if (hh > 0) out += `<rect x="${x}" y="${y}" width="${bw}" height="${Math.max(hh - 1, 0.5)}" fill="${col}"${tip(`${it.label} · ${n} partite\nVinte ${Math.round((100 * it.w) / n)}% · Patte ${Math.round((100 * it.d) / n)}% · Perse ${Math.round((100 * it.l) / n)}%`)}/>`;
    }
    return out + (i % sk === 0 ? `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" fill="${C.axis}" font-size="11">${esc(it.label)}</text>` : '');
  }).join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${frame(H, 100, 0, L, v => v + '%')}${cols}</svg></div>` + wdlLegend();
}

// Lines over a shared category axis. series: [{name, color, values: [number|null]}], labels: [string]
export function lines(series, labels, { H = 220, yMin, yMax, area = false, fmt = fmtN, tipFmt } = {}) {
  const all = series.flatMap(s => s.values).filter(v => v != null);
  if (all.length < 2) return empty('Servono più dati (almeno due punti) per questo grafico.');
  const [nlo, nhi] = niceRange(Math.min(...all), Math.max(...all));
  const L = 40, lo = yMin ?? nlo, hi = yMax ?? nhi;
  const X = i => L + (labels.length < 2 ? 0 : (i / (labels.length - 1)) * (W - L - 8)), Y = v => 10 + (1 - (v - lo) / (hi - lo || 1)) * (H - 32);
  const sk = every(labels.length, 8);
  let out = labels.map((l, i) => (i % sk === 0 ? `<text x="${X(i)}" y="${H - 6}" text-anchor="middle" fill="${C.axis}" font-size="11">${esc(l)}</text>` : '')).join('');
  for (const s of series) {
    const pts = s.values.map((v, i) => (v == null ? null : [X(i), Y(v), v, i])).filter(Boolean);
    if (!pts.length) continue;
    if (area) out += `<polygon fill="${s.color}" opacity=".35" points="${pts[0][0]},${H - 22} ${pts.map(p => p[0] + ',' + p[1]).join(' ')} ${pts.at(-1)[0]},${H - 22}"/>`;
    out += `<polyline fill="none" stroke="${s.color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts.map(p => p[0] + ',' + p[1]).join(' ')}"/>`;
    if (pts.length <= 120) out += pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="7" fill="transparent"${tip(tipFmt ? tipFmt(s, p[3], p[2]) : `${s.name ? s.name + ' · ' : ''}${labels[p[3]]}: ${fmt(p[2])}`)}/>`).join('');
  }
  const legend = series.length > 1 ? `<div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>` : '';
  return `<div class="chart"><svg viewBox="0 0 ${W} ${H}">${frame(H, hi, lo, L, fmt)}${out}</svg></div>${legend}`;
}

// Donut with side legend. items: [{label, value, color}]
export function donut(items, { unit = '' } = {}) {
  items = items.filter(i => i.value > 0);
  const tot = items.reduce((a, i) => a + i.value, 0);
  if (!tot) return empty();
  let a0 = -Math.PI / 2, arcs = '';
  for (const it of items) {
    const a1 = a0 + (2 * Math.PI * it.value) / tot, big = a1 - a0 > Math.PI ? 1 : 0;
    const p = (r, a) => `${100 + r * Math.cos(a)} ${100 + r * Math.sin(a)}`;
    const t = `${it.label}: ${Math.round((1000 * it.value) / tot) / 10}% (${it.value}${unit})`;
    arcs += items.length === 1
      ? `<circle cx="100" cy="100" r="66" fill="none" stroke="${it.color}" stroke-width="48"${tip(t)}/>`
      : `<path d="M${p(90, a0)}A90 90 0 ${big} 1 ${p(90, a1)}L${p(42, a1)}A42 42 0 ${big} 0 ${p(42, a0)}Z" fill="${it.color}" stroke="#12151a" stroke-width="2"${tip(t)}/>`;
    a0 = a1;
  }
  const legend = items.map(it => `<div style="display:flex;gap:8px;align-items:center;margin:5px 0"><i style="width:10px;height:10px;border-radius:2px;background:${it.color}"></i>` +
    `<span style="flex:1">${esc(it.label)}</span><b>${Math.round((1000 * it.value) / tot) / 10}%</b><span class="muted" style="width:52px;text-align:right">${it.value}</span></div>`).join('');
  return `<div class="chart" style="display:grid;grid-template-columns:180px 1fr;gap:20px;align-items:center;padding:14px 18px">` +
    `<svg viewBox="0 0 200 200">${arcs}</svg><div style="font-size:13px">${legend}</div></div>`;
}

// HTML horizontal bars. rows: [{label, value (0..100 width), text, n, color}]
export const hbars = rows => (rows.length ? rows.map(r => `<div class="hbar"><span>${r.label}</span>` +
  `<div class="track"><div class="fill" style="width:${Math.max(r.value, 0.5)}%;background:${r.color || C.acc}"></div></div>` +
  `<span class="num">${r.text ?? Math.round(r.value) + '%'}${r.n != null ? ` <span class="muted">(${r.n})</span>` : ''}</span></div>`).join('') : empty());

// W/D/L track. o: {w, d, l}
export function wdl(o, h = 8) {
  const n = o.w + o.d + o.l || 1;
  return `<div class="wdl" style="height:${h}px"${tip(`Vinte ${o.w} · Patte ${o.d} · Perse ${o.l}`)}>` +
    ['w', 'd', 'l'].map(k => (o[k] ? `<span style="width:${(100 * o[k]) / n}%;background:${{ w: C.win, d: C.draw, l: C.loss }[k]}"></span>` : '')).join('') + '</div>';
}
export const wdlLegend = () => `<div class="legend"><span><i style="background:${C.win}"></i>Vinte</span><span><i style="background:${C.draw}"></i>Patte</span><span><i style="background:${C.loss}"></i>Perse</span></div>`;
export const empty = (msg = 'Nessun dato per questi filtri.') => `<div class="empty">${msg}</div>`;

// One tooltip for the whole page.
export function enableTips() {
  const el = document.getElementById('tip');
  document.addEventListener('mousemove', ev => {
    const t = ev.target.closest?.('[data-tip]');
    if (!t) return (el.style.display = 'none');
    el.textContent = t.dataset.tip;
    Object.assign(el.style, { display: 'block', left: Math.min(ev.clientX + 14, innerWidth - el.offsetWidth - 8) + 'px', top: ev.clientY - 36 + 'px' });
  });
}
