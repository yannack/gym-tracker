import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { daysBetweenDates, computeMuscleFreshness } from '../src/js/freshness.js';

const catalog = JSON.parse(
  fs.readFileSync(new URL('./fixtures/sample_catalog.json', import.meta.url), 'utf8')
);

test('daysBetweenDates computes exact calendar day delta across DST boundaries', () => {
  assert.equal(daysBetweenDates('2026-12-14', '2026-12-16'), 2);
  assert.equal(daysBetweenDates('2026-10-31', '2026-11-02'), 2);
  assert.equal(daysBetweenDates('2026-12-16', '2026-12-16'), 0);
});

test('never-trained muscles report daysAgo Infinity and fresh status', () => {
  const freshness = computeMuscleFreshness(catalog, [], '2026-12-16');
  assert.equal(freshness.biceps.daysAgo, Infinity);
  assert.equal(freshness.biceps.status, 'fresh');
  assert.equal(freshness.chest.status, 'fresh');
});

test('primary muscles enter resting (< recoveryDays) and recover once >= recoveryDays', () => {
  // Biceps recoveryDays = 3; trained Tuesday Dec 15 -> checked Thursday Dec 17 (2d < 3d)
  const logs = [{ id: '2026-12-15:incline-db-curl', date: '2026-12-15', exerciseId: 'incline-db-curl' }];
  const thu = computeMuscleFreshness(catalog, logs, '2026-12-17');
  assert.equal(thu.biceps.daysAgo, 2);
  assert.equal(thu.biceps.status, 'resting');

  // Checked Friday Dec 18 (3d >= 3d) -> fresh again
  const fri = computeMuscleFreshness(catalog, logs, '2026-12-18');
  assert.equal(fri.biceps.daysAgo, 3);
  assert.equal(fri.biceps.status, 'fresh');
});

test('logging either a primary exercise or its variantOf alternative today marks primary muscle hit_today', () => {
  const logs = [{ id: '2026-12-16:dynamic-plank', date: '2026-12-16', exerciseId: 'dynamic-plank' }];
  const freshness = computeMuscleFreshness(catalog, logs, '2026-12-16');
  assert.equal(freshness.core.daysAgo, 0);
  assert.equal(freshness.core.status, 'hit_today');
  assert.equal(freshness.core.trainedToday, true);
});

test('10m Rowing warm-up records secondary muscle engagement without falsely fatiguing Phase 2 primary muscles', () => {
  const logs = [{ id: '2026-12-16:rowing-machine', date: '2026-12-16', exerciseId: 'rowing-machine' }];
  const freshness = computeMuscleFreshness(catalog, logs, '2026-12-16');

  assert.equal(freshness.mid_back.daysAgo, Infinity);
  assert.equal(freshness.mid_back.secondaryDaysAgo, 0);
  assert.equal(freshness.mid_back.status, 'fresh');

  assert.equal(freshness.quads.status, 'fresh');
  assert.equal(freshness.quads.secondaryDaysAgo, 0);
  assert.equal(freshness.biceps.status, 'fresh');
});

test('recoveryDays 0 muscles (lower_back, mobility, cardio) never enter resting or hit_today fatigue', () => {
  const logs = [
    { id: '2026-12-15:superman', date: '2026-12-15', exerciseId: 'superman' },
    { id: '2026-12-16:in-corner-stretch', date: '2026-12-16', exerciseId: 'in-corner-stretch' }
  ];
  const freshness = computeMuscleFreshness(catalog, logs, '2026-12-16');
  assert.equal(freshness.lower_back.daysAgo, 1);
  assert.equal(freshness.lower_back.status, 'fresh');
  assert.equal(freshness.mobility.daysAgo, 0);
  assert.equal(freshness.mobility.trainedToday, true);
  assert.equal(freshness.mobility.status, 'fresh');
});
