// Small synthesized sound effects (no audio files). Soft chimes, nothing sharp.
let ctx = null;
let enabled = true;
let master = null;

export function setEnabled(on) { enabled = !!on; }
export function isEnabled() { return enabled; }

// Browsers only allow audio after a tap; call this from a click handler.
export function unlock() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') ctx.resume();
}

function tone(freq, t0, dur, { type = 'sine', vol = 0.3, slideTo = null, bell = false } = {}) {
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(master);
  o.start(t0); o.stop(t0 + dur + 0.05);
  if (bell) tone(freq * 2.01, t0, dur * 0.6, { vol: vol * 0.35 });
}

function swish(t0, dur, vol) {
  const n = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, n, ctx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = ctx.createBufferSource(); s.buffer = buf;
  const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 0.8;
  f.frequency.setValueAtTime(900, t0); f.frequency.exponentialRampToValueAtTime(3200, t0 + dur);
  const g = ctx.createGain(); g.gain.value = vol;
  s.connect(f); f.connect(g); g.connect(master);
  s.start(t0);
}

const N = { C5: 523.25, D5: 587.33, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, E6: 1318.5, G4: 392, E4: 329.63, C4: 261.63 };

const SOUNDS = {
  tick: (t, v) => tone(740, t, 0.07, { vol: 0.14 * v }),
  select: (t, v) => tone(660, t, 0.09, { vol: 0.2 * v, type: 'triangle', slideTo: 880 }),
  deselect: (t, v) => tone(520, t, 0.08, { vol: 0.16 * v, type: 'triangle', slideTo: 420 }),
  draw: (t, v) => { swish(t, 0.14, 0.22 * v); tone(520, t + 0.1, 0.1, { vol: 0.1 * v, type: 'triangle' }); },
  take: (t, v) => { swish(t, 0.2, 0.25 * v); tone(N.E5, t + 0.12, 0.3, { vol: 0.2 * v, bell: true }); tone(N.G5, t + 0.2, 0.35, { vol: 0.18 * v, bell: true }); },
  discard: (t, v) => { tone(190, t, 0.14, { vol: 0.35 * v, slideTo: 80 }); swish(t, 0.06, 0.12 * v); },
  meld: (t, v) => { tone(N.C5, t, 0.4, { vol: 0.22 * v, bell: true }); tone(N.E5, t + 0.08, 0.4, { vol: 0.22 * v, bell: true }); tone(N.G5, t + 0.16, 0.5, { vol: 0.22 * v, bell: true }); },
  canastra: (t, v) => { [N.C5, N.E5, N.G5, N.C6, N.E6].forEach((f, i) => tone(f, t + i * 0.09, 0.6, { vol: 0.22 * v, bell: true })); },
  bonus: (t, v) => { tone(N.G5, t, 0.35, { vol: 0.2 * v, bell: true }); tone(N.C6, t + 0.1, 0.5, { vol: 0.2 * v, bell: true }); },
  red3: (t, v) => { [N.E5, N.G5, N.C6, N.E6, N.G5 * 2].forEach((f, i) => tone(f, t + i * 0.07, 0.45, { vol: 0.17 * v, bell: true })); swish(t, 0.3, 0.1 * v); },
  confetti: (t, v) => { [N.C6, N.E6, N.G5 * 2, N.C6 * 2].forEach((f, i) => tone(f, t + i * 0.06, 0.5, { vol: 0.12 * v, bell: true })); },
  deal: (t, v) => { for (let i = 0; i < 6; i++) swish(t + i * 0.07, 0.09, 0.14 * v); },
  turn: (t, v) => { tone(N.G5, t, 0.25, { vol: 0.14 * v, bell: true }); tone(N.C6, t + 0.11, 0.35, { vol: 0.14 * v, bell: true }); },
  error: (t, v) => { tone(230, t, 0.14, { vol: 0.22 * v, type: 'triangle', slideTo: 170 }); tone(200, t + 0.13, 0.18, { vol: 0.2 * v, type: 'triangle', slideTo: 140 }); },
  win: (t, v) => { [N.C5, N.E5, N.G5, N.C6].forEach((f, i) => tone(f, t + i * 0.15, 0.7, { vol: 0.24 * v, bell: true })); [N.C5, N.E5, N.G5].forEach((f) => tone(f, t + 0.7, 1.1, { vol: 0.14 * v, bell: true })); },
  lose: (t, v) => { [N.G4, N.E4, N.C4].forEach((f, i) => tone(f, t + i * 0.22, 0.7, { vol: 0.2 * v, bell: true })); },
};

// vol: 1 = normal, lower for the computer's moves
export function play(name, vol = 1) {
  if (!enabled || !ctx || !SOUNDS[name]) return;
  try { SOUNDS[name](ctx.currentTime + 0.01, vol); } catch { /* audio is optional */ }
}
