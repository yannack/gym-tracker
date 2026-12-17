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
      globalThis.navigator?.vibrate?.([90, 50, 120]);
    } catch {
      // Ignore
    }
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99]; // C5 -> E5 -> G5
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);

      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.18, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.28);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.3);
    });
  }
}
