import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildSetDots, buildRoutineView } from '../src/js/routine.js';
import {
  createInitialState,
  upsertTodayLog,
  selectVariant,
  togglePriorityOverride
} from '../src/js/state.js';

const catalog = JSON.parse(
  fs.readFileSync(new URL('../src/catalog.json', import.meta.url), 'utf8')
);

test('buildSetDots produces numbered dots and L/R bilateral dots when bothSides is true', () => {
  assert.deepEqual(buildSetDots(3, false), ['1', '2', '3']);
  assert.deepEqual(buildSetDots(3, true), ['1L', '1R', '2L', '2R', '3L', '3R']);
});

test('buildRoutineView preserves 3-phase order and collapses Phase 1 once one cardio is logged', () => {
  let state = createInitialState();
  let view = buildRoutineView(catalog, state, '2026-12-16');

  assert.deepEqual(
    view.phases.map((p) => p.id),
    ['cardio', 'strength', 'finisher']
  );
  assert.equal(view.phases[0].isPhaseSatisfied, false);

  state = upsertTodayLog(state, '2026-12-16', 'elliptical', { durationSec: 1500, level: 2 });
  view = buildRoutineView(catalog, state, '2026-12-16');
  assert.equal(view.phases[0].isPhaseSatisfied, true);
});

test('variantOf pairs group into single mutually-exclusive slots with independent history and swap support', () => {
  let state = createInitialState();
  // Prior history: Forearm Plank did 3x35s on Dec 10; Dynamic Planks did 3x22 on Dec 12
  state = upsertTodayLog(state, '2026-12-10', 'plank', { sets: 3, durationSec: 35, weightLb: 0 });
  state = upsertTodayLog(state, '2026-12-12', 'dynamic-plank', { sets: 3, reps: 22, weightLb: 0 });

  let view = buildRoutineView(catalog, state, '2026-12-16');
  const strength = view.phases.find((p) => p.id === 'strength');

  // 11 slots total in strength (variants never duplicate as separate standalone cards)
  assert.equal(strength.slots.length, 11);
  assert.equal(strength.slots.some((s) => s.slotId === 'dynamic-plank'), false);

  const plankSlot = strength.slots.find((s) => s.slotId === 'plank');
  assert.ok(plankSlot);
  assert.deepEqual(
    plankSlot.variants.map((v) => v.id),
    ['plank', 'dynamic-plank']
  );
  assert.equal(plankSlot.activeExercise.id, 'plank');
  assert.equal(plankSlot.activeExercise.lastPerformance.durationSec, 35);

  // Swap slot to Dynamic Planks -> preserves Dynamic Planks' own 3x22 history
  state = selectVariant(state, 'plank', 'dynamic-plank');
  view = buildRoutineView(catalog, state, '2026-12-16');
  const swappedSlot = view.phases.find((p) => p.id === 'strength').slots.find((s) => s.slotId === 'plank');
  assert.equal(swappedSlot.activeExercise.id, 'dynamic-plank');
  assert.equal(swappedSlot.activeExercise.lastPerformance.reps, 22);

  // Logging Dynamic Planks today satisfies the entire Plank slot for today
  state = upsertTodayLog(state, '2026-12-16', 'dynamic-plank', { sets: 3, reps: 24, weightLb: 0 });
  view = buildRoutineView(catalog, state, '2026-12-16');
  const completedSlot = view.phases.find((p) => p.id === 'strength').slots.find((s) => s.slotId === 'plank');
  assert.equal(completedSlot.completedToday, true);
  assert.equal(completedSlot.bucket, 'done_today');
});

test('Phase 2 auto-sorts fresh muscles oldest-trained first, uses secondary muscles as tie-breaker, and demotes resting muscles', () => {
  let state = createInitialState();
  // Biceps trained 1d ago (resting); Chest trained 4d ago (fresh, 4d); Lats trained 7d ago (fresh, 7d)
  state = upsertTodayLog(state, '2026-12-15', 'incline-db-curl', { weightLb: 20, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-12', 'db-bench-press', { weightLb: 20, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-09', 'cable-lat-pulldown', { weightLb: 35, sets: 3, reps: 11 });
  // Rowing today taxes mid_back as secondary muscle, while triceps has Infinity primary AND Infinity secondary
  state = upsertTodayLog(state, '2026-12-16', 'rowing-machine', { durationSec: 600, level: 5 });

  const view = buildRoutineView(catalog, state, '2026-12-16');
  const strength = view.phases.find((p) => p.id === 'strength');

  // Resting contains incline-db-curl
  assert.deepEqual(
    strength.restingSlots.map((s) => s.slotId),
    ['incline-db-curl']
  );

  const freshIds = strength.freshSlots.map((s) => s.slotId);
  // Untouched triceps (Infinity primary, Infinity secondary) sorts ahead of mid_back (Infinity primary, 0d secondary from rowing)
  assert.ok(freshIds.indexOf('cable-triceps-pushdown') < freshIds.indexOf('incline-db-row'));
  // 7d-rested lats sorts ahead of 4d-rested chest
  assert.ok(freshIds.indexOf('cable-lat-pulldown') < freshIds.indexOf('db-bench-press'));
});

test('Phase 3 finisher slots remain active every session even if completed yesterday, and respect priorityOverrides', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-15', 'superman', { sets: 3, durationSec: 15, weightLb: 0 });
  state = upsertTodayLog(state, '2026-12-15', 'cobra-child-pose', { sets: 1, reps: 20, weightLb: 0 });
  state = upsertTodayLog(state, '2026-12-15', 'in-corner-stretch', { sets: 3, durationSec: 30, weightLb: 0 });

  let view = buildRoutineView(catalog, state, '2026-12-16');
  let finisher = view.phases.find((p) => p.id === 'finisher');
  assert.equal(finisher.isPhaseSatisfied, false);
  assert.equal(finisher.slots.every((s) => !s.completedToday), true);

  state = togglePriorityOverride(state, 'in-corner-stretch', true);
  view = buildRoutineView(catalog, state, '2026-12-16');
  finisher = view.phases.find((p) => p.id === 'finisher');
  assert.equal(finisher.varietySlots.some((s) => s.slotId === 'in-corner-stretch'), true);
});
