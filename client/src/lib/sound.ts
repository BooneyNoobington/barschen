/** Tiny synthesised sound effects (no audio files needed). */
let ctx: AudioContext | null = null;
let enabled = true;
let noise: AudioBuffer | null = null;

export function setSoundEnabled(v: boolean): void {
  enabled = v;
}

function audio(): AudioContext | null {
  if (!enabled) return null;
  try {
    if (!ctx) ctx = new AudioContext();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

function tone(freq: number, dur: number, type: OscillatorType = 'sine', gain = 0.12, delay = 0, slideTo?: number): void {
  const ac = audio();
  if (!ac) return;
  const t = ac.currentTime + delay;
  const osc = ac.createOscillator();
  const g = ac.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(gain, t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ac.destination);
  osc.start(t);
  osc.stop(t + dur + 0.05);
}

function click(delay: number, freq: number, gain = 0.35, dur = 0.04): void {
  const ac = audio();
  if (!ac) return;
  if (!noise) {
    noise = ac.createBuffer(1, ac.sampleRate * 0.2, ac.sampleRate);
    const data = noise.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  }
  const t = ac.currentTime + delay;
  const src = ac.createBufferSource();
  src.buffer = noise;
  const filter = ac.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 4;
  const g = ac.createGain();
  g.gain.setValueAtTime(gain, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  src.connect(filter).connect(g).connect(ac.destination);
  src.start(t, Math.random() * 0.1, dur + 0.02);
}

export const sfx = {
  roll() {
    for (let i = 0; i < 9; i++) click(i * 0.06 + Math.random() * 0.03, 1800 + Math.random() * 2200, 0.25);
  },
  land() {
    click(0, 900, 0.5, 0.06);
    click(0.05, 1400, 0.3, 0.05);
  },
  lock() {
    tone(1250, 0.06, 'square', 0.04);
    tone(1850, 0.08, 'square', 0.035, 0.045);
  },
  tap() {
    tone(700, 0.05, 'triangle', 0.06);
  },
  turn() {
    tone(660, 0.14, 'sine', 0.12);
    tone(990, 0.22, 'sine', 0.1, 0.13);
  },
  ole() {
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, 0.26, 'sawtooth', 0.05, i * 0.11));
    [523.25, 659.25, 783.99].forEach((f) => tone(f * 2, 0.7, 'triangle', 0.05, 0.5));
  },
  sad() {
    [392, 370, 349.2].forEach((f, i) => tone(f, 0.35, 'sawtooth', 0.04, i * 0.32));
    tone(330, 0.9, 'sawtooth', 0.045, 0.96, 300);
  },
  win() {
    const notes = [523.25, 523.25, 523.25, 659.25, 783.99, 659.25, 783.99, 1046.5];
    const times = [0, 0.12, 0.24, 0.36, 0.6, 0.78, 0.9, 1.1];
    notes.forEach((f, i) => tone(f, i === notes.length - 1 ? 0.8 : 0.16, 'square', 0.04, times[i]));
  },
  pop() {
    tone(500, 0.08, 'sine', 0.08, 0, 900);
  },
  message() {
    tone(880, 0.08, 'sine', 0.05);
  },
};
