// LABYRINTH // Neon Depths — synthesized sound: WebAudio only, no audio files.
// Every effect is a short oscillator envelope created on first input (browsers
// refuse audio before a gesture). Sound is feedback, never load-bearing: a
// muted or audio-less browser plays the same game.

let audioCtx = null;
let muted = false;

export function setMuted(value) {
  muted = value;
}

export function isMuted() {
  return muted;
}

function tone(freq, duration, type = 'sine', gain = 0.08, slide = 0, delay = 0) {
  if (muted) return;
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const start = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const amp = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), start + duration);
    amp.gain.setValueAtTime(gain, start);
    amp.gain.exponentialRampToValueAtTime(0.0001, start + duration);
    osc.connect(amp).connect(audioCtx.destination);
    osc.start(start);
    osc.stop(start + duration);
  } catch (err) {
    // Audio is decorative; a browser without it still plays.
  }
}

export const sfx = {
  step() {
    tone(210 + Math.random() * 30, 0.04, 'square', 0.012);
  },
  bump() {
    tone(90, 0.07, 'square', 0.05, -30);
  },
  shard(combo) {
    const lift = Math.min(combo, 5) * 90;
    tone(880 + lift, 0.12, 'sine', 0.09);
    tone(1320 + lift, 0.16, 'sine', 0.07, 0, 0.06);
  },
  boost() {
    tone(520, 0.14, 'triangle', 0.08, 520);
    tone(1040, 0.18, 'sine', 0.05, 0, 0.05);
  },
  portalOpen() {
    tone(440, 0.4, 'sawtooth', 0.045, 660);
    tone(660, 0.5, 'sine', 0.05, 440, 0.08);
  },
  hint() {
    tone(740, 0.1, 'sine', 0.06);
    tone(1108, 0.14, 'sine', 0.05, 0, 0.07);
  },
  danger() {
    tone(150, 0.09, 'sawtooth', 0.05, -40);
  },
  hit() {
    tone(160, 0.25, 'sawtooth', 0.11, -110);
    tone(80, 0.3, 'square', 0.07, -40, 0.02);
  },
  dash() {
    tone(520, 0.12, 'sine', 0.045, 380);
  },
  win() {
    [523, 659, 784, 1046].forEach((freq, i) => tone(freq, 0.22, 'triangle', 0.09, 0, i * 0.11));
    tone(1318, 0.4, 'sine', 0.06, 0, 0.46);
  },
  // A medal earned: a bright two-note chime over the win fanfare.
  medal() {
    tone(1568, 0.14, 'triangle', 0.07, 0, 0.55);
    tone(2093, 0.22, 'sine', 0.06, 0, 0.66);
  },
  click() {
    tone(660, 0.05, 'triangle', 0.04);
  },
  key() {
    tone(1175, 0.1, 'triangle', 0.08);
    tone(1568, 0.16, 'sine', 0.07, 0, 0.07);
  },
  vault() {
    tone(392, 0.2, 'triangle', 0.09);
    tone(587, 0.24, 'triangle', 0.08, 0, 0.09);
    tone(880, 0.3, 'sine', 0.07, 0, 0.18);
  },
  spike() {
    tone(220, 0.16, 'sawtooth', 0.1, -140);
    tone(110, 0.2, 'square', 0.06, -50, 0.03);
  },
  alarm() {
    tone(988, 0.09, 'square', 0.06);
    tone(988, 0.09, 'square', 0.06, 0, 0.13);
    tone(1319, 0.12, 'square', 0.05, 0, 0.26);
  },
  mire() {
    tone(180, 0.22, 'sine', 0.07, -90);
    tone(120, 0.26, 'triangle', 0.05, -40, 0.05);
  },
  // A wraith's whisper: a soft falling tone, quieter than the danger pulse,
  // heard when one drifts within four cells — through any wall.
  wraith() {
    tone(660, 0.3, 'sine', 0.028, -320);
    tone(440, 0.36, 'sine', 0.02, -200, 0.08);
  },
};
