// All sound is synthesised with the Web Audio API — no asset downloads.
import { useSyncExternalStore } from 'react';

type Sfx =
  | 'click'
  | 'confirm'
  | 'error'
  | 'tick'
  | 'tickUrgent'
  | 'join'
  | 'mission'
  | 'revealAgent'
  | 'revealTraitor'
  | 'whoosh'
  | 'victory'
  | 'defeat'
  | 'vote'
  | 'hover'
  | 'transition'
  | 'charge'
  | 'decrypt';

interface Prefs {
  sfx: boolean;
  music: boolean;
}
const KEY = 'pd.audio';
let prefs: Prefs = { sfx: true, music: false };
try {
  prefs = { ...prefs, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
} catch {
  /* private mode */
}
const listeners = new Set<() => void>();

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let musicNodes: { stop: () => void } | null = null;

function ac(): AudioContext | null {
  if (!ctx) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = 0.55;
    master.connect(ctx.destination);
  }
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

// Unlock audio on the first user gesture (mobile browsers require it).
const unlock = () => {
  ac();
  if (prefs.music) startMusic();
  window.removeEventListener('pointerdown', unlock);
};
window.addEventListener('pointerdown', unlock);

function tone(freq: number, len: number, opts: { type?: OscillatorType; vol?: number; at?: number; slide?: number } = {}) {
  const c = ac();
  if (!c || !master) return;
  const t = c.currentTime + (opts.at ?? 0);
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = opts.type ?? 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (opts.slide) o.frequency.exponentialRampToValueAtTime(opts.slide, t + len);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(opts.vol ?? 0.2, t + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + len + 0.05);
}

function noise(len: number, opts: { vol?: number; at?: number; from?: number; to?: number } = {}) {
  const c = ac();
  if (!c || !master) return;
  const t = c.currentTime + (opts.at ?? 0);
  const buf = c.createBuffer(1, Math.floor(c.sampleRate * len), c.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource();
  src.buffer = buf;
  const f = c.createBiquadFilter();
  f.type = 'bandpass';
  f.frequency.setValueAtTime(opts.from ?? 400, t);
  f.frequency.exponentialRampToValueAtTime(opts.to ?? 4000, t + len);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(opts.vol ?? 0.15, t + len * 0.6);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

export function sfx(name: Sfx) {
  if (!prefs.sfx) return;
  switch (name) {
    case 'click':
      return tone(1400, 0.04, { type: 'square', vol: 0.04 });
    case 'hover':
      return tone(2600, 0.018, { type: 'sine', vol: 0.012 });
    case 'transition':
      noise(0.7, { vol: 0.05, from: 6000, to: 300 });
      return tone(90, 0.6, { type: 'sine', vol: 0.12, slide: 60 });
    case 'charge':
      return tone(180, 0.95, { type: 'sawtooth', vol: 0.035, slide: 900 });
    case 'decrypt':
      for (let i = 0; i < 8; i++) tone(900 + Math.random() * 1400, 0.03, { type: 'square', vol: 0.025, at: i * 0.045 });
      return;
    case 'confirm':
      tone(660, 0.08, { type: 'triangle', vol: 0.12 });
      return tone(990, 0.12, { type: 'triangle', vol: 0.12, at: 0.07 });
    case 'error':
      return tone(140, 0.22, { type: 'sawtooth', vol: 0.08 });
    case 'tick':
      return tone(1800, 0.03, { type: 'sine', vol: 0.06 });
    case 'tickUrgent':
      return tone(880, 0.09, { type: 'square', vol: 0.07 });
    case 'join':
      tone(520, 0.1, { vol: 0.1 });
      return tone(780, 0.16, { vol: 0.1, at: 0.08 });
    case 'whoosh':
      return noise(0.5, { vol: 0.08, from: 300, to: 5000 });
    case 'vote':
      tone(300, 0.3, { type: 'triangle', vol: 0.15, slide: 600 });
      return noise(0.3, { vol: 0.05 });
    case 'mission':
      noise(0.9, { vol: 0.07, from: 200, to: 6000 });
      tone(110, 1.2, { type: 'sawtooth', vol: 0.08, slide: 220 });
      tone(440, 0.15, { type: 'square', vol: 0.06, at: 0.9 });
      return tone(660, 0.3, { type: 'square', vol: 0.06, at: 1.05 });
    case 'revealAgent':
      tone(55, 1.6, { type: 'sine', vol: 0.35, slide: 40 });
      noise(1.2, { vol: 0.06, from: 2000, to: 200 });
      [523, 659, 784].forEach((f, i) => tone(f, 1.2, { type: 'triangle', vol: 0.08, at: 0.5 + i * 0.12 }));
      return;
    case 'revealTraitor':
      tone(55, 2, { type: 'sine', vol: 0.4, slide: 30 });
      noise(1.4, { vol: 0.07, from: 3000, to: 150 });
      [440, 466, 622].forEach((f, i) => tone(f, 1.6, { type: 'sawtooth', vol: 0.045, at: 0.5 + i * 0.15 }));
      return;
    case 'victory':
      [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.5, { type: 'triangle', vol: 0.12, at: i * 0.13 }));
      return tone(1046, 1.4, { type: 'sine', vol: 0.08, at: 0.55 });
    case 'defeat':
      [392, 349, 311, 262].forEach((f, i) => tone(f, 0.6, { type: 'sawtooth', vol: 0.05, at: i * 0.2 }));
      return tone(65, 1.6, { vol: 0.25, at: 0.6 });
  }
}

function startMusic() {
  const c = ac();
  if (!c || !master || musicNodes) return;
  // Slow, tense ambient bed: detuned low pads + filtered pulse.
  const out = c.createGain();
  out.gain.value = 0;
  out.gain.linearRampToValueAtTime(0.18, c.currentTime + 3);
  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.value = 520;
  lp.connect(out).connect(master);
  const lfo = c.createOscillator();
  const lfoGain = c.createGain();
  lfo.frequency.value = 0.07;
  lfoGain.gain.value = 260;
  lfo.connect(lfoGain).connect(lp.frequency);
  const oscs = [55, 55.4, 82.4, 110.3].map((f, i) => {
    const o = c.createOscillator();
    o.type = i < 2 ? 'sawtooth' : 'triangle';
    o.frequency.value = f;
    const g = c.createGain();
    g.gain.value = i < 2 ? 0.25 : 0.12;
    o.connect(g).connect(lp);
    o.start();
    return o;
  });
  lfo.start();
  // heartbeat pulse
  const pulse = window.setInterval(() => {
    if (!prefs.music || !ctx || !master) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.setValueAtTime(70, t);
    o.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.12, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.3);
    o.connect(g).connect(out);
    o.start(t);
    o.stop(t + 0.35);
  }, 2400);
  musicNodes = {
    stop: () => {
      clearInterval(pulse);
      const t = c.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.linearRampToValueAtTime(0, t + 0.8);
      setTimeout(() => {
        oscs.forEach((o) => o.stop());
        lfo.stop();
        out.disconnect();
      }, 900);
    },
  };
}

function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}

export function setSfx(on: boolean) {
  prefs = { ...prefs, sfx: on };
  save();
}
export function setMusic(on: boolean) {
  prefs = { ...prefs, music: on };
  if (on) startMusic();
  else {
    musicNodes?.stop();
    musicNodes = null;
  }
  save();
}

export function useAudioPrefs(): Prefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

export function buzz(pattern: number | number[]) {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}
