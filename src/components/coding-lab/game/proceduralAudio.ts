/**
 * Procedural Web Audio synthesizer for Jaystarbliss Coding Lab 3D game feedback.
 * Zero external audio assets required; fails silently if Web Audio is unavailable.
 */

export type GameSoundEffect =
  | 'step'
  | 'turn'
  | 'jump'
  | 'collect'
  | 'door'
  | 'switch'
  | 'collision'
  | 'victory'
  | 'click';

class ProceduralAudioEngine {
  private ctx: AudioContext | null = null;
  private muted = false;

  public setMuted(muted: boolean) {
    this.muted = muted;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  private getContext(): AudioContext | null {
    if (this.muted || typeof window === 'undefined') return null;
    try {
      if (!this.ctx) {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    } catch {
      return null;
    }
  }

  private playTone(
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    type: OscillatorType,
    volume: number,
    delaySec = 0
  ) {
    const ctx = this.getContext();
    if (!ctx) return;
    try {
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, now);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), now + durationSec);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    } catch {
      // Ignore audio errors on locked contexts
    }
  }

  public play(effect: GameSoundEffect) {
    if (this.muted) return;
    switch (effect) {
      case 'step':
        this.playTone(280, 340, 0.07, 'triangle', 0.08);
        break;
      case 'turn':
        this.playTone(420, 310, 0.08, 'sine', 0.06);
        break;
      case 'jump':
        this.playTone(260, 620, 0.16, 'sine', 0.09);
        break;
      case 'collect':
        this.playTone(660, 880, 0.1, 'triangle', 0.11, 0);
        this.playTone(880, 1175, 0.14, 'triangle', 0.1, 0.07);
        break;
      case 'door':
        this.playTone(320, 520, 0.14, 'sawtooth', 0.06, 0);
        this.playTone(520, 740, 0.16, 'triangle', 0.08, 0.09);
        break;
      case 'switch':
        this.playTone(500, 750, 0.09, 'square', 0.05);
        break;
      case 'collision':
        this.playTone(170, 90, 0.18, 'sawtooth', 0.09);
        break;
      case 'victory':
        this.playTone(523.25, 523.25, 0.12, 'triangle', 0.11, 0);
        this.playTone(659.25, 659.25, 0.12, 'triangle', 0.11, 0.11);
        this.playTone(783.99, 783.99, 0.14, 'triangle', 0.11, 0.22);
        this.playTone(1046.5, 1046.5, 0.28, 'triangle', 0.13, 0.34);
        break;
      case 'click':
        this.playTone(600, 500, 0.04, 'sine', 0.05);
        break;
    }
  }
}

export const gameAudio = new ProceduralAudioEngine();
