/**
 * Screen Wake Lock controller so Android screen stays awake during planks & workouts.
 */

export class WakeLockManager {
  constructor(onStatusChange = null) {
    this.wakeLock = null;
    this.supported = typeof navigator !== 'undefined' && 'wakeLock' in navigator;
    this.onStatusChange = onStatusChange;
    this.wantLock = false;
  }

  init() {
    if (!this.supported || typeof document === 'undefined') {
      this.notify(false);
      return;
    }

    document.addEventListener(
      'click',
      () => {
        this.wantLock = true;
        this.acquire();
      },
      { once: true }
    );

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && this.wantLock) {
        this.acquire();
      }
    });
  }

  async acquire() {
    this.wantLock = true;
    if (!this.supported || this.wakeLock !== null) return Boolean(this.wakeLock);
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.notify(true);
      this.wakeLock.addEventListener('release', () => {
        this.wakeLock = null;
        this.notify(false);
      });
      return true;
    } catch {
      this.notify(false);
      return false;
    }
  }

  notify(active) {
    if (typeof this.onStatusChange === 'function') {
      this.onStatusChange(active, this.supported);
    }
  }
}
