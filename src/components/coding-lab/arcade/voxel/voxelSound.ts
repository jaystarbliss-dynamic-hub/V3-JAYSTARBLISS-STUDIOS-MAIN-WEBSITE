/**
 * Web Audio Procedural Sound & Multi-Instrument Synthesizer for the Coding Lab Voxel Arcade.
 * Zero external audio files, proper AudioContext lifecycle, safe mute toggle.
 */

let sharedCtx: AudioContext | null = null;
let muted = false;

function getCtx(): AudioContext | null {
  if (muted || typeof window === 'undefined') return null;
  if (!sharedCtx) {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {});
  }
  return sharedCtx;
}

export function isVoxelSoundMuted(): boolean {
  return muted;
}

export function setVoxelSoundMuted(next: boolean): void {
  muted = next;
}

export function playBlockPlace(pitchScale = 1): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(190 * pitchScale, now);
  osc.frequency.exponentialRampToValueAtTime(95 * pitchScale, now + 0.08);
  gain.gain.setValueAtTime(0.16, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.1);
}

export function playVoxelChime(freq = 587.33, duration = 0.22, type: OscillatorType = 'triangle', volume = 0.14): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + duration + 0.02);
}

export function playSuccessChord(): void {
  const notes = [523.25, 659.25, 783.99, 1046.5];
  notes.forEach((f, idx) => {
    window.setTimeout(() => playVoxelChime(f, 0.28, 'triangle', 0.12), idx * 55);
  });
}

export function playVictoryFanfare(): void {
  const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
  notes.forEach((f, idx) => {
    window.setTimeout(() => playVoxelChime(f, 0.36, 'triangle', 0.13), idx * 75);
  });
}

export function playErrorBuzz(): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(160, now);
  osc.frequency.linearRampToValueAtTime(110, now + 0.18);
  gain.gain.setValueAtTime(0.1, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + 0.2);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + 0.21);
}

export type DrumVoice = 'kick' | 'snare' | 'hihat' | 'tom' | 'marimba' | 'synth' | 'bass' | 'bell';

export function playDrumOrInstrument(
  voice: DrumVoice,
  freq = 440,
  pan = 0,
  volume = 0.18
): void {
  const ctx = getCtx();
  if (!ctx) return;
  const now = ctx.currentTime;
  const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
  if (panner) {
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, pan)), now);
    panner.connect(ctx.destination);
  }
  const dest: AudioNode = panner || ctx.destination;

  if (voice === 'kick') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.14);
    gain.gain.setValueAtTime(volume * 1.4, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.2);
    return;
  }

  if (voice === 'snare' || voice === 'hihat') {
    const len = voice === 'snare' ? Math.floor(ctx.sampleRate * 0.14) : Math.floor(ctx.sampleRate * 0.05);
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.35));
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = voice === 'hihat' ? 'highpass' : 'bandpass';
    filter.frequency.setValueAtTime(voice === 'hihat' ? 6800 : 1800, now);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume * (voice === 'snare' ? 1.1 : 0.7), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (voice === 'snare' ? 0.15 : 0.06));
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    noise.start(now);
    return;
  }

  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  if (voice === 'tom') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq || 190, now);
    osc.frequency.exponentialRampToValueAtTime((freq || 190) * 0.55, now + 0.18);
  } else if (voice === 'marimba') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
  } else if (voice === 'bass') {
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq * 0.5, now);
  } else if (voice === 'bell') {
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 2, now);
  } else {
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);
  }

  const dur = voice === 'bell' ? 0.42 : voice === 'bass' ? 0.28 : 0.24;
  gain.gain.setValueAtTime(0.001, now);
  gain.gain.linearRampToValueAtTime(volume, now + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(now);
  osc.stop(now + dur + 0.03);
}

export function playBirdCall(pattern: number[]): void {
  pattern.forEach((hz, i) => {
    window.setTimeout(() => {
      playVoxelChime(hz, 0.14, 'sine', 0.12);
    }, i * 115);
  });
}

export function playEffectCue(cue: 'rain' | 'bell' | 'train' | 'clock' | 'bubbles' | 'siren' | 'laser' | 'chime'): void {
  const ctx = getCtx();
  if (!ctx) return;
  if (cue === 'clock') {
    playBlockPlace(1.4);
    window.setTimeout(() => playBlockPlace(1.0), 220);
  } else if (cue === 'bell') {
    playDrumOrInstrument('bell', 587, 0, 0.16);
    window.setTimeout(() => playDrumOrInstrument('bell', 880, 0, 0.12), 180);
  } else if (cue === 'train') {
    playVoxelChime(311, 0.35, 'sawtooth', 0.08);
    playVoxelChime(392, 0.35, 'sawtooth', 0.08);
  } else if (cue === 'bubbles') {
    [340, 480, 620, 780].forEach((f, i) => window.setTimeout(() => playVoxelChime(f, 0.08, 'sine', 0.1), i * 65));
  } else if (cue === 'siren') {
    [520, 740, 520, 740].forEach((f, i) => window.setTimeout(() => playVoxelChime(f, 0.14, 'triangle', 0.1), i * 140));
  } else if (cue === 'laser') {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.22);
    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
  } else if (cue === 'rain') {
    for (let i = 0; i < 6; i += 1) {
      window.setTimeout(() => playDrumOrInstrument('hihat', 0, (Math.random() - 0.5) * 1.2, 0.06), i * 70);
    }
  } else {
    playSuccessChord();
  }
}
