/**
 * Synthesized Web Audio chimes and Android haptic vibration feedback.
 */

const MUTE_KEY = 'gym_tracker_muted_v1';

export class FeedbackManager {
  constructor() {
    this.ctx = null;
    this.muted = this.loadMuted();
  }

  loadMuted() {
    try {
      return globalThis.localStorage?.getItem(MUTE_KEY) === '1';
    } catch {
      return false;
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    try {
      globalThis.localStorage?.setItem(MUTE_KEY, this.muted ? '1' : '0');
    } catch {
      // Ignore private mode restrictions
    }
    if (!this.muted) {
      this.hapticTap();
    }
    return this.muted;
  }

  ensureContext() {
    if (this.muted) return null;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this.ctx) {
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  hapticTap(ms = 12) {
    if (this.muted) return;
    try {
      globalThis.navigator?.vibrate?.(ms);
    } catch {
      // Ignore unsupported devices
    }
  }

  playMilestoneChime() {
    if (this.muted) return;
    try {
      globalThis.navigator?.vibrate?.([160, 70, 160, 70, 240]);
    } catch {
      // Ignore
    }
    const ctx = this.ensureContext();
    if (!ctx) return;

    let dest = ctx.destination;
    if (typeof ctx.createDynamicsCompressor === 'function') {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.setValueAtTime(-14, ctx.currentTime);
      comp.knee.setValueAtTime(12, ctx.currentTime);
      comp.ratio.setValueAtTime(6, ctx.currentTime);
      comp.attack.setValueAtTime(0.003, ctx.currentTime);
      comp.release.setValueAtTime(0.15, ctx.currentTime);
      comp.connect(ctx.destination);
      dest = comp;
    }

    // Two-burst high-clarity gym chime (A5 -> D6 -> G6 triangle wave @ 0.78 peak gain)
    const now = ctx.currentTime;
    const bursts = [0, 0.44];
    const notes = [880.0, 1174.66, 1567.98];

    bursts.forEach((burstOffset) => {
      notes.forEach((freq, idx) => {
        const startAt = now + burstOffset + idx * 0.105;
        const duration = idx === 2 ? 0.24 : 0.14;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, startAt);

        gain.gain.setValueAtTime(0.001, startAt);
        gain.gain.linearRampToValueAtTime(0.78, startAt + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.001, startAt + duration);

        osc.connect(gain);
        gain.connect(dest);
        osc.start(startAt);
        osc.stop(startAt + duration + 0.02);
      });
    });
  }
}
