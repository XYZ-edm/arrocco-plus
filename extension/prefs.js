// Board colours and piece sets (open-source sets from lichess, see pieces/). Saved per browser.
import { store } from './store.js';

export const BOARDS = {
  verde: ['Verde', '#ebecd0', '#739552'], marrone: ['Marrone', '#f0d9b5', '#b58863'], blu: ['Blu', '#dee3e6', '#8ca2ad'],
  legno: ['Legno', '#e8c99b', '#a8774e'], grigio: ['Grigio', '#e0e0e0', '#8f8f8f'], viola: ['Viola', '#efe6f7', '#9a85c6'],
  ghiaccio: ['Ghiaccio', '#dfecf5', '#7ea7c4'],
};
export const PIECE_SETS = {
  cburnett: 'Classici', staunty: 'Staunty', maestro: 'Maestro', california: 'California', cardinal: 'Cardinal',
  merida: 'Merida', chessnut: 'Chessnut',
};
const ROLE = { P: 'pawn', N: 'knight', B: 'bishop', R: 'rook', Q: 'queen', K: 'king' };

export const getTheme = () => ({ board: 'ghiaccio', pieces: 'staunty', sound: true, ...(store.get('theme') || {}) });
// Arrows: light teal, slightly transparent (chessground's default green is very dark).
export const BRUSHES = { green: { key: 'g', color: '#34b38a', opacity: 0.85, lineWidth: 10 }, paleBlue: { key: 'pb', color: '#5d9bcb', opacity: 0.5, lineWidth: 12 }, blue: { key: 'b', color: '#5d9bcb', opacity: 0.85, lineWidth: 10 } };

export function applyTheme(t = getTheme()) {
  const [, light, dark] = BOARDS[t.board] || BOARDS.ghiaccio;
  document.documentElement.style.setProperty('--sq-light', light);
  document.documentElement.style.setProperty('--sq-dark', dark);
  let css = '';
  if (PIECE_SETS[t.pieces] && t.pieces !== 'cburnett')
    for (const c of 'wb') for (const [k, r] of Object.entries(ROLE))
      css += `.cg-wrap piece.${r}.${c === 'w' ? 'white' : 'black'}{background-image:url('pieces/${t.pieces}/${c}${k}.svg')}`;
  const el = document.getElementById('pieceset') ?? document.head.appendChild(Object.assign(document.createElement('style'), { id: 'pieceset' }));
  el.textContent = css;
}

export function setTheme(patch) {
  const t = { ...getTheme(), ...patch };
  store.set('theme', t);
  applyTheme(t);
}
