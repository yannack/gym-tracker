import test from 'node:test';
import assert from 'node:assert/strict';
import { daysBetweenDates, computeMuscleFreshness } from '../src/js/freshness.js';
import { createSyntheticCatalog } from './fixtures/synthetic_catalog.js';

const catalog = createSyntheticCatalog();

test('daysBetweenDates computes exact calendar day delta across DST boundaries', () => {
  assert.equal(daysBetweenDates('2026-12-14', '2026-12-16'), 2);
  assert.equal(daysBetweenDates('2026-10-31', '2026-11-02'), 2);
  assert.equal(daysBetweenDates('2026-12-16', '2026-12-16'), 0);
});

test('never-trained muscles report daysAgo Infinity and fresh status', () => {
  const f = computeMuscleFreshness(catalog, [], '2026-12-16');
  assert.equal(f.push_a.daysAgo, Infinity);
  assert.equal(f.push_a.status, 'fresh');
});

test('recovery windows honor explicit recoveryDays (2d, 3d) and defaultRecoveryDays fallback', () => {
  // arms_a omits recoveryDays -> falls back to settings.defaultRecoveryDays (3); core_a has recoveryDays = 2
  const logs = [
    { id: '2026-12-15:ex-arms-a', date: '2026-12-15', exerciseId: 'ex-arms-a' },
    { id: '2026-12-15:ex-timed', date: '2026-12-15', exerciseId: 'ex-timed' }
  ];

  // 2 days later: 3d-default arms_a still resting, 2d core_a already fresh
  const day2 = computeMuscleFreshness(catalog, logs, '2026-12-17');
  assert.equal(day2.arms_a.daysAgo, 2);
  assert.equal(day2.arms_a.status, 'resting');
  assert.equal(day2.core_a.daysAgo, 2);
  assert.equal(day2.core_a.status, 'fresh');

  // 3 days later: arms_a recovers
  const day3 = computeMuscleFreshness(catalog, logs, '2026-12-18');
  assert.equal(day3.arms_a.status, 'fresh');
});

test('logging a variantOf exercise marks shared primary muscle hit_today', () => {
  const logs = [{ id: '2026-12-16:ex-timed-alt', date: '2026-12-16', exerciseId: 'ex-timed-alt' }];
  const f = computeMuscleFreshness(catalog, logs, '2026-12-16');
  assert.equal(f.core_a.daysAgo, 0);
  assert.equal(f.core_a.status, 'hit_today');
  assert.equal(f.core_a.trainedToday, true);
});

test('secondary muscle engagement records secondaryDaysAgo without falsely fatiguing primary freshness', () => {
  const logs = [{ id: '2026-12-16:cardio-synergist', date: '2026-12-16', exerciseId: 'cardio-synergist' }];
  const f = computeMuscleFreshness(catalog, logs, '2026-12-16');
  assert.equal(f.pull_a.daysAgo, Infinity);
  assert.equal(f.pull_a.secondaryDaysAgo, 0);
  assert.equal(f.pull_a.status, 'fresh');
  assert.equal(f.legs_a.secondaryDaysAgo, 0);
  assert.equal(f.legs_a.status, 'fresh');
});

test('recoveryDays 0 muscles never enter resting or hit_today fatigue', () => {
  const logs = [
    { id: '2026-12-15:ex-daily-timed', date: '2026-12-15', exerciseId: 'ex-daily-timed' },
    { id: '2026-12-16:ex-daily-reps', date: '2026-12-16', exerciseId: 'ex-daily-reps' }
  ];
  const f = computeMuscleFreshness(catalog, logs, '2026-12-16');
  assert.equal(f.daily_a.status, 'fresh');
  assert.equal(f.daily_b.trainedToday, true);
  assert.equal(f.daily_b.status, 'fresh');
});
