/**
 * Wall-clock delta stopwatch controller with target milestone trigger,
 * fumble override adjustments, and bilateral L/R side switching.
 */

export function adjustDurationSec(currentSec, deltaSec) {
  return Math.max(1, Math.round((Number(currentSec) || 0) + Number(deltaSec)));
}

export function resolveDurationOnTimerStop(
  currentDurationSec,
  _stopwatchElapsedSec,
  fallbackSec = 30
) {
  if (Number.isFinite(currentDurationSec) && currentDurationSec > 0) {
    return Math.round(currentDurationSec);
  }
  return Math.max(1, Math.round(Number(fallbackSec) || 30));
}

export function formatDuration(totalSec) {
  const safe = Math.max(0, Math.round(Number(totalSec) || 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export class StopwatchController {
  constructor({
    targetSec = null,
    bothSides = false,
    nowFn = () => Date.now(),
    onMilestone = null
  } = {}) {
    this.targetSec = Number.isFinite(targetSec) && targetSec > 0 ? targetSec : null;
    this.bothSides = Boolean(bothSides);
    this.nowFn = nowFn;
    this.onMilestone = onMilestone;

    this.running = false;
    this.startedAtMs = null;
    this.accumulatedMs = 0;
    this.milestoneFired = false;
    this.recordedSec = null;
    this.sideIndex = 0;
  }

  get currentSide() {
    return this.bothSides ? (this.sideIndex % 2 === 0 ? 'L' : 'R') : null;
  }

  start() {
    if (this.running) return;
    if (this.recordedSec !== null) {
      this.accumulatedMs = 0;
      this.milestoneFired = false;
      this.recordedSec = null;
    }
    this.startedAtMs = this.nowFn();
    this.running = true;
  }

  getElapsedMs() {
    const live = this.running ? Math.max(0, this.nowFn() - this.startedAtMs) : 0;
    return this.accumulatedMs + live;
  }

  getDisplaySec() {
    if (this.recordedSec !== null && !this.running) {
      return this.recordedSec;
    }
    return Math.floor(this.getElapsedMs() / 1000);
  }

  tick() {
    const elapsedMs = this.getElapsedMs();
    const displaySec = Math.floor(elapsedMs / 1000);
    let crossedTarget = false;

    if (this.targetSec && !this.milestoneFired && displaySec >= this.targetSec) {
      this.milestoneFired = true;
      crossedTarget = true;
      if (typeof this.onMilestone === 'function') {
        this.onMilestone(this.targetSec);
      }
    }

    return { elapsedMs, displaySec, crossedTarget };
  }

  stop() {
    if (this.running) {
      this.accumulatedMs += Math.max(0, this.nowFn() - this.startedAtMs);
      this.running = false;
      this.startedAtMs = null;
    }
    this.tick();
    this.recordedSec = Math.max(1, Math.round(this.accumulatedMs / 1000));
    return this.recordedSec;
  }

  reset() {
    this.running = false;
    this.startedAtMs = null;
    this.accumulatedMs = 0;
    this.milestoneFired = false;
    this.recordedSec = null;
  }

  adjustDurationSec(deltaSec) {
    const base = this.recordedSec !== null ? this.recordedSec : Math.max(1, this.getDisplaySec());
    this.recordedSec = adjustDurationSec(base, deltaSec);
    this.accumulatedMs = this.recordedSec * 1000;
    return this.recordedSec;
  }

  nextSide({ autoStart = false } = {}) {
    this.sideIndex += 1;
    this.reset();
    if (autoStart) {
      this.start();
    }
    return this.currentSide;
  }
}
