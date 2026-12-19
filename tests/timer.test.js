import test from 'node:test';
import assert from 'node:assert/strict';
import {
  StopwatchController,
  adjustDurationSec,
  formatDuration,
  resolveDurationOnTimerStop
} from '../src/js/timer.js';

test('StopwatchController uses wall-clock delta and fires target milestone chime exactly once', () => {
  let nowMs = 1_000_000;
  const fired = [];
  const sw = new StopwatchController({
    targetSec: 30,
    nowFn: () => nowMs,
    onMilestone: (sec) => fired.push(sec)
  });

  sw.start();
  nowMs += 15_200;
  assert.equal(sw.tick().displaySec, 15);
  assert.equal(fired.length, 0);

  // Crosses 30s milestone despite background tab jump directly to 32.4s
  nowMs += 17_200;
  const tick1 = sw.tick();
  assert.equal(tick1.displaySec, 32);
  assert.equal(tick1.crossedTarget, true);
  assert.deepEqual(fired, [30]);

  // Subsequent ticks do not re-fire milestone
  nowMs += 3_000;
  const tick2 = sw.tick();
  assert.equal(tick2.crossedTarget, false);
  assert.deepEqual(fired, [30]);

  const recorded = sw.stop();
  assert.equal(recorded, 35);
});

test('fumble override adjustDurationSec adjusts stopped duration and clamps to >= 1s', () => {
  assert.equal(adjustDurationSec(35, -5), 30);
  assert.equal(adjustDurationSec(30, +5), 35);
  assert.equal(adjustDurationSec(4, -10), 1);

  let nowMs = 5_000;
  const sw = new StopwatchController({ targetSec: 30, nowFn: () => nowMs });
  sw.start();
  nowMs += 36_000;
  sw.stop();
  assert.equal(sw.adjustDurationSec(-5), 31);
  assert.equal(sw.recordedSec, 31);
});

test('nextSide toggles L/R side for bilateral holds and resets milestone trigger', () => {
  let nowMs = 10_000;
  let count = 0;
  const sw = new StopwatchController({
    targetSec: 30,
    bothSides: true,
    nowFn: () => nowMs,
    onMilestone: () => { count += 1; }
  });

  assert.equal(sw.currentSide, 'L');
  sw.start();
  nowMs += 30_000;
  sw.tick();
  sw.stop();
  assert.equal(count, 1);

  sw.nextSide({ autoStart: true });
  assert.equal(sw.currentSide, 'R');
  assert.equal(sw.getDisplaySec(), 0);
  nowMs += 30_000;
  sw.tick();
  assert.equal(count, 2);
});

test('formatDuration renders mm:ss zero-padded strings', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(15), '00:15');
  assert.equal(formatDuration(65), '01:05');
  assert.equal(formatDuration(1500), '25:00');
});

test('resolveDurationOnTimerStop preserves manual saved duration instead of overwriting with stopwatch elapsed time', () => {
  // User set 30s target, stopped stopwatch late at 34s -> saved duration stays 30s
  assert.equal(resolveDurationOnTimerStop(30, 34, 30), 30);
  // User stopped early at 12s -> saved duration still stays 30s until manually edited
  assert.equal(resolveDurationOnTimerStop(30, 12, 30), 30);
  // Only falls back to defaultSec when no saved duration exists yet
  assert.equal(resolveDurationOnTimerStop(null, 34, 30), 30);
  assert.equal(resolveDurationOnTimerStop(undefined, 20, 15), 15);
});
