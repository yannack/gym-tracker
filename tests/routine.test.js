import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  buildSetDots,
  buildRoutineView,
  partitionPhaseForDisplay,
  canShowSwapPill,
  applyVariantSwap,
  formatExerciseCue
} from '../src/js/routine.js';
import {
  createInitialState,
  upsertTodayLog,
  selectVariant,
  togglePriorityOverride,
  setTargetDurationOverride
} from '../src/js/state.js';
import { stepWeight } from '../src/js/increments.js';

const catalog = JSON.parse(
  fs.readFileSync(new URL('./fixtures/sample_catalog.json', import.meta.url), 'utf8')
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
  assert.ok(freshIds.indexOf('cable-triceps-pushdown') < freshIds.indexOf('low-row-machine'));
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

test('slots whose primary muscle was taxed as a secondary muscle today slide to lower half of Focus Today even with more primary rest days', () => {
  let state = createInitialState();
  // Biceps trained 5d ago, Mid-Back trained 6d ago, Chest trained 4d ago (all fresh >= 3d)
  state = upsertTodayLog(state, '2026-12-10', 'incline-db-row', { weightLb: 15, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-11', 'incline-db-curl', { weightLb: 20, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-12', 'db-bench-press', { weightLb: 20, sets: 3, reps: 12 });

  // Before Rowing today: 6d Mid-Back and 5d Biceps sort ahead of 4d Chest
  let strength = buildRoutineView(catalog, state, '2026-12-16').phases.find((p) => p.id === 'strength');
  let freshIds = strength.freshSlots.map((s) => s.slotId);
  assert.ok(freshIds.indexOf('low-row-machine') < freshIds.indexOf('db-bench-press'));
  assert.ok(freshIds.indexOf('incline-db-curl') < freshIds.indexOf('db-bench-press'));

  // Log Rowing today (secondary: mid_back, quads, glutes_hips, biceps)
  state = upsertTodayLog(state, '2026-12-16', 'rowing-machine', { durationSec: 600, level: 5 });
  strength = buildRoutineView(catalog, state, '2026-12-16').phases.find((p) => p.id === 'strength');
  freshIds = strength.freshSlots.map((s) => s.slotId);

  const rowSlot = strength.freshSlots.find((s) => s.slotId === 'low-row-machine');
  const curlSlot = strength.freshSlots.find((s) => s.slotId === 'incline-db-curl');
  const benchSlot = strength.freshSlots.find((s) => s.slotId === 'db-bench-press');

  assert.equal(rowSlot.taxedToday, true);
  assert.equal(curlSlot.taxedToday, true);
  assert.equal(benchSlot.taxedToday, false);

  // Untouched 4d Chest now floats above taxed-today 6d Mid-Back and 5d Biceps
  assert.ok(freshIds.indexOf('db-bench-press') < freshIds.indexOf('low-row-machine'));
  assert.ok(freshIds.indexOf('db-bench-press') < freshIds.indexOf('incline-db-curl'));
});

test('partitionPhaseForDisplay preserves sorted freshSlots/restingSlots order and anchors expanded card', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-16', 'rowing-machine', { durationSec: 600, level: 5 });

  let strength = buildRoutineView(catalog, state, '2026-12-16').phases.find((p) => p.id === 'strength');
  let display = partitionPhaseForDisplay(strength);

  // UI render list must match sorted freshSlots (Bench Press ahead of Low Row), NOT static catalog order
  const renderedFreshIds = display.fresh.map((s) => s.slotId);
  assert.deepEqual(
    renderedFreshIds,
    strength.freshSlots.map((s) => s.slotId)
  );
  assert.ok(renderedFreshIds.indexOf('db-bench-press') < renderedFreshIds.indexOf('low-row-machine'));

  // When an expanded card in 'fresh' is auto-saved today, anchoring keeps it in 'fresh' until collapsed
  state = upsertTodayLog(state, '2026-12-16', 'db-bench-press', { weightLb: 25, sets: 3, reps: 12 });
  strength = buildRoutineView(catalog, state, '2026-12-16').phases.find((p) => p.id === 'strength');
  const anchoredDisplay = partitionPhaseForDisplay(strength, {
    expandedSlotId: 'db-bench-press',
    anchoredBucketBySlot: { 'db-bench-press': 'fresh' }
  });
  assert.equal(anchoredDisplay.fresh.some((s) => s.slotId === 'db-bench-press'), true);
  assert.equal(anchoredDisplay.done.some((s) => s.slotId === 'db-bench-press'), false);
});

test('canShowSwapPill hides swap button on collapsed completed cards to prevent accidental taps', () => {
  let state = createInitialState();
  let strength = buildRoutineView(catalog, state, '2026-12-19').phases.find((p) => p.id === 'strength');
  let plankSlot = strength.slots.find((s) => s.slotId === 'plank');
  const benchSlot = strength.slots.find((s) => s.slotId === 'db-bench-press');

  // Single-variant slot never shows swap pill
  assert.equal(canShowSwapPill(benchSlot, false), false);
  // Unlogged multi-variant slot shows swap pill whether collapsed or expanded
  assert.equal(canShowSwapPill(plankSlot, false), true);
  assert.equal(canShowSwapPill(plankSlot, true), true);

  // Once logged today, hide swap pill when collapsed; only allow when explicitly expanded
  state = upsertTodayLog(state, '2026-12-19', 'plank', { sets: 3, durationSec: 30, weightLb: 0 });
  strength = buildRoutineView(catalog, state, '2026-12-19').phases.find((p) => p.id === 'strength');
  plankSlot = strength.slots.find((s) => s.slotId === 'plank');
  assert.equal(canShowSwapPill(plankSlot, false), false);
  assert.equal(canShowSwapPill(plankSlot, true), true);
});

test('applyVariantSwap protects completed logs with confirmation and preserves log on cancel', () => {
  let state = createInitialState();
  let strength = buildRoutineView(catalog, state, '2026-12-19').phases.find((p) => p.id === 'strength');
  let plankSlot = strength.slots.find((s) => s.slotId === 'plank');

  // Unlogged slot swaps immediately without needing confirmation
  let confirmCalls = 0;
  const unloggedSwap = applyVariantSwap(state, plankSlot, 'dynamic-plank', '2026-12-19', () => {
    confirmCalls += 1;
    return false;
  });
  assert.equal(unloggedSwap.swapped, true);
  assert.equal(unloggedSwap.clearedLog, false);
  assert.equal(confirmCalls, 0);

  // Logged slot: canceling confirmation must NOT delete today's log or swap variant
  state = upsertTodayLog(createInitialState(), '2026-12-19', 'plank', { sets: 3, durationSec: 30, weightLb: 0 });
  strength = buildRoutineView(catalog, state, '2026-12-19').phases.find((p) => p.id === 'strength');
  plankSlot = strength.slots.find((s) => s.slotId === 'plank');

  const canceled = applyVariantSwap(state, plankSlot, 'dynamic-plank', '2026-12-19', () => false);
  assert.equal(canceled.swapped, false);
  assert.equal(canceled.clearedLog, false);
  assert.equal(canceled.state.logs.length, 1);
  assert.equal(canceled.state.logs[0].exerciseId, 'plank');

  // Logged slot: confirming swaps variant and clears the replaced today log
  const confirmed = applyVariantSwap(state, plankSlot, 'dynamic-plank', '2026-12-19', () => true);
  assert.equal(confirmed.swapped, true);
  assert.equal(confirmed.clearedLog, true);
  assert.equal(confirmed.state.logs.length, 0);
  assert.equal(confirmed.state.selectedVariants.plank, 'dynamic-plank');
});

test('timed exercise main card duration uses target override or catalog default rather than prior logged duration', () => {
  let state = createInitialState();
  // Prior session logged 34s (stopped 4s late), while catalog default target is 30s
  state = upsertTodayLog(state, '2026-12-17', 'plank', { sets: 3, durationSec: 34, weightLb: 0 });

  let strength = buildRoutineView(catalog, state, '2026-12-19').phases.find((p) => p.id === 'strength');
  let plank = strength.slots.find((s) => s.slotId === 'plank').activeExercise;
  // Historical log still preserved for Log / Last time
  assert.equal(plank.lastPerformance.durationSec, 34);
  // Main card / target stays at 30s default rather than drifting to 34s
  assert.equal(plank.initialValues.durationSec, 30);

  // Manual target bump to 45s persists across sessions
  state = setTargetDurationOverride(state, 'plank', 45);
  strength = buildRoutineView(catalog, state, '2026-12-19').phases.find((p) => p.id === 'strength');
  plank = strength.slots.find((s) => s.slotId === 'plank').activeExercise;
  assert.equal(plank.initialValues.durationSec, 45);
});

test('formatExerciseCue interpolates {duration}, {reps}, and {sets} templates dynamically', () => {
  assert.equal(
    formatExerciseCue('Hold with long neck for {duration}.', { durationSec: 15 }),
    'Hold with long neck for 15s.'
  );
  assert.equal(
    formatExerciseCue('Hold for {duration}.', { durationSec: 60 }),
    'Hold for 1m.'
  );
  assert.equal(
    formatExerciseCue('Hold for {duration}.', { durationSec: 75 }),
    'Hold for 1m 15s.'
  );
  assert.equal(
    formatExerciseCue('Flow smoothly ({reps} cycles).', { reps: 25 }),
    'Flow smoothly (25 cycles).'
  );
  assert.equal(
    formatExerciseCue('Plain cue with no tokens.', { durationSec: 30 }),
    'Plain cue with no tokens.'
  );
});

test('low-row-machine defaults to 70 lb 3x12 with 15 lb stack increments and swaps with incline-db-row', () => {
  const state = createInitialState();
  const strength = buildRoutineView(catalog, state, '2026-12-22').phases.find((p) => p.id === 'strength');
  const rowSlot = strength.slots.find((s) => s.slotId === 'low-row-machine');
  assert.ok(rowSlot);
  assert.deepEqual(
    rowSlot.variants.map((v) => v.id),
    ['low-row-machine', 'incline-db-row']
  );
  const ex = rowSlot.activeExercise;
  assert.equal(ex.initialValues.weightLb, 70);
  assert.equal(ex.initialValues.sets, 3);
  assert.equal(ex.initialValues.reps, 12);
  assert.equal(stepWeight(70, -1, ex, catalog.equipmentProfiles), 55);
  assert.equal(stepWeight(70, +1, ex, catalog.equipmentProfiles), 85);
  assert.equal(stepWeight(25, -1, ex, catalog.equipmentProfiles), 25);
});

test('partitionPhaseForDisplay keeps expanded card at exact index when first edit logs it today (no card jump)', () => {
  let state = createInitialState();
  let strength = buildRoutineView(catalog, state, '2026-12-22').phases.find((p) => p.id === 'strength');
  const initialOrder = partitionPhaseForDisplay(strength).fresh.map((s) => s.slotId);
  const initialIndex = initialOrder.indexOf('db-bench-press');
  assert.ok(initialIndex >= 0 && initialIndex < initialOrder.length - 1);

  // First + tap auto-logs today -> chest.daysAgo drops from Infinity to 0
  state = upsertTodayLog(state, '2026-12-22', 'db-bench-press', { weightLb: 25, sets: 3, reps: 12 });
  strength = buildRoutineView(catalog, state, '2026-12-22').phases.find((p) => p.id === 'strength');

  const anchored = partitionPhaseForDisplay(strength, {
    expandedSlotId: 'db-bench-press',
    anchoredBucketBySlot: { 'db-bench-press': 'fresh' },
    anchoredOrderByBucket: { fresh: initialOrder }
  });

  // Must stay at the exact same index while expanded instead of jumping to bottom of Focus Today
  assert.equal(anchored.fresh.map((s) => s.slotId).indexOf('db-bench-press'), initialIndex);
  assert.deepEqual(anchored.fresh.map((s) => s.slotId), initialOrder);
});
