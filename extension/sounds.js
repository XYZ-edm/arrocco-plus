// Board sounds synthesized with Web Audio (no audio files are bundled or loaded). Modal synthesis: each sound is a few
// damped sine "modes" of a wooden knock, tuned by ear for this extension: [frequency Hz, level dB, decay dB per 20 ms].
// Muted with getTheme().sound === false.
import { getTheme } from './prefs.js';

const MOVE = [[809, 0, -25.8], [410, -0.3, -26.1], [1154, -6.4, -30.6], [519, -7.5, -32.9], [938, -7.6, -30.2], [146, -8.2, -20.9],
  [620, -9, -25.4], [264, -13.2, -17.5], [1597, -17, -37.7], [1378, -19.6, -14.8]];
const CAPTURE = [[995, 0, -21.5], [1299, -0.3, -21.2], [809, -0.7, -18.3], [567, -2.2, -29.4], [1154, -3.1, -10.2], [1695, -3.2, -26.7],
  [422, -3.9, -20.2], [164, -4.2, -23.7], [1550, -8.1, -24.8], [2024, -10.9, -26.6]];
const CHECK = [[884, 0, -28.9], [585, -2.6, -47.5], [1261, -3.2, -35.7], [1964, -11.5, -39.5], [3877, -13.2, -39.4], [2801, -14.8, -31.5],
  [2640, -15, -47.7], [5527, -16.2, -34.3], [3344, -16.4, -37.1], [288, -16.6, -19.4]];
// promote / end ticks: per-mode decays re-fitted on the 5 ms envelope (the 20 ms windows overlapped the pre-hit / were too long)
const PROMOTE = [[174, 0, -22], [1907, -1.1, -22], [2024, -1.5, -22], [2563, -5.4, -24], [1337, -6.3, -22], [1597, -7, -22],
  [1462, -7.3, -22], [305, -7.7, -24], [3444, -9.9, -26]];
const TICK_END = [[551, 0, -60], [995, -40, -40], [1550, -40, -50]], TICK_START = [[324, 0, -60], [602, -40, -40], [911, -37, -50]];

let ctx;
const ac = () => (ctx ??= new (window.AudioContext || window.webkitAudioContext)());

// One knock at time t: modes with exponential decay (time constant from dB per 20 ms) + a 2 ms noise click for the attack.
function knock(t, modes, gain = 0.5, pitch = 1) {
  const c = ac(), out = c.createGain();
  out.gain.value = gain; out.connect(c.destination);
  for (const [f, db, decay] of modes) {
    const o = c.createOscillator(), g = c.createGain(), tau = Math.min(0.08, -0.02 / Math.log(10 ** (Math.min(decay, -3) / 20)));
    o.frequency.value = f * pitch;
    g.gain.setValueAtTime(10 ** (db / 20) * 0.35, t);
    g.gain.setTargetAtTime(0, t, tau);
    o.connect(g).connect(out); o.start(t); o.stop(t + tau * 9);
  }
  const n = c.createBuffer(1, Math.ceil(c.sampleRate * 0.004), c.sampleRate), d = n.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) * 0.3;
  const src = c.createBufferSource(), hp = c.createBiquadFilter();
  src.buffer = n; hp.type = 'highpass'; hp.frequency.value = 1500;
  src.connect(hp).connect(out); src.start(t);
}

// Timing and relative loudness of the hits, as measured (castle: soft hit then the main one 90 ms later, etc.).
const SOUNDS = {
  move: t => knock(t, MOVE),
  capture: t => { knock(t + 0.005, CAPTURE, 0.6); knock(t + 0.03, MOVE, 0.06, 1.2); },
  check: t => knock(t + 0.005, CHECK, 0.55),
  castle: t => { knock(t + 0.03, MOVE, 0.09, 0.9); knock(t + 0.09, MOVE, 0.5); },
  promote: t => { knock(t, MOVE, 0.05); knock(t + 0.055, PROMOTE, 0.35); },
  end: t => { knock(t, TICK_END, 0.6); knock(t + 0.125, TICK_END, 0.6); },
  start: t => { knock(t, TICK_START, 0.6); knock(t + 0.125, TICK_START, 0.6); },
};

export function play(kind) {
  if (getTheme().sound === false) return;
  try { const c = ac(); c.resume?.(); SOUNDS[kind]?.(c.currentTime + 0.01); } catch { /* no audio */ }
}

// Sound for a chess.js verbose move; gameOver = the position after it is mate/stalemate/draw.
export const kindOf = (m, gameOver = false) => (gameOver || m.san.includes('#') ? 'end' : m.san.includes('+') ? 'check'
  : /[kq]/.test(m.flags) ? 'castle' : m.promotion ? 'promote' : m.captured ? 'capture' : 'move');
// Mate / end of game: the move's own sound first, then the end-of-game ticks.
export const playMove = (m, gameOver) => {
  if (!m) return;
  const k = kindOf(m, gameOver);
  if (k !== 'end') return play(k);
  play(m.san.includes('+') || m.san.includes('#') ? 'check' : m.captured ? 'capture' : 'move');
  setTimeout(() => play('end'), 250);
};
