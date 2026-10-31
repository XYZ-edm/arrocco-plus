// Move-classification icons drawn in SVG (coloured discs with white glyphs).
// glyph(k) is the inner markup in a 100x100 box; used both in HTML badges and on the board.
import { CLS } from './analysis.js';

const T = (t, size) => `<text x="50" y="52" text-anchor="middle" dominant-baseline="central" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="${size}" fill="#fff" letter-spacing="-4">${t}</text>`;
const GLYPH = {
  brilliant: T('!!', 54),
  great: T('!', 62),
  best: '<path fill="#fff" d="M50 18l9.4 19.6 21.6 2.6-15.9 14.9 4.1 21.3L50 66 30.8 76.4l4.1-21.3L19 40.2l21.6-2.6z"/>',
  excellent: '<path fill="#fff" d="M27 47h11v29H27zM43 76V48l11-21c3-6 12-4 12 3l-3 13h14c5 0 8 4 7 8l-5 19c-1 4-4 6-8 6z"/>',
  good: '<path fill="none" stroke="#fff" stroke-width="11" stroke-linecap="round" stroke-linejoin="round" d="M28 52l14 14 30-31"/>',
  book: '<path fill="#fff" d="M48 33c-7-6-17-7-26-4v41c9-3 19-2 26 4zM52 33c7-6 17-7 26-4v41c-9-3-19-2-26 4z"/>',
  inaccuracy: T('?!', 52),
  mistake: T('?', 62),
  miss: '<path stroke="#fff" stroke-width="11" stroke-linecap="round" d="M34 34l32 32M66 34L34 66"/>',
  blunder: T('??', 54),
};
export const iconInner = k => `<circle cx="50" cy="50" r="48" fill="${CLS[k].color}"/><circle cx="50" cy="50" r="48" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="4"/>${GLYPH[k]}`;
export const icon = (k, size = 20) => `<svg class="mvicon" width="${size}" height="${size}" viewBox="0 0 100 100" aria-label="${CLS[k].it}" role="img">${iconInner(k)}</svg>`;
// Board navigation glyphs (own SVG): first, prev, next, last, flip.
const NAV = { first: 'M7 5v14M18 6l-7 6 7 6', prev: 'M15 6l-6 6 6 6', next: 'M9 6l6 6-6 6', last: 'M17 5v14M6 6l7 6-7 6', flip: 'M8 4v14M4 14l4 4 4-4M16 20V6M12 10l4-4 4 4' };
export const navIcon = k => `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${NAV[k]}"/></svg>`;
// Top-right corner of a board square.
export const boardIcon = k => `<g transform="translate(64 -14) scale(0.48)" style="filter:drop-shadow(0 2px 2px rgba(0,0,0,.4))">${iconInner(k)}</g>`;
