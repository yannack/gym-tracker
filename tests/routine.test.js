import test from 'node:test';
import assert from 'node:assert/strict';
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
import { createSyntheticCatalog } from './fixtures/synthetic_catalog.js';

const catalog = createSyntheticCatalog();
const getPhase = (state, today, phaseId) =>
  buildRoutineView(catalog, state, today).phases.find((p) => p.id === phaseId);

test('buildSetDots generates numbered and bilateral L/R dots', () => {
  assert.deepEqual(buildSetDots(3, false), ['1', '2', '3']);
  assert.deepEqual(buildSetDots(2, true), ['1L', '1R', '2L', '2R']);
});

test('phases preserve order; pick_one_every_session satisfies on 1 log; every_session stays active daily', () => {
  let state = upsertTodayLog(createInitialState(), '2026-12-15', 'ex-daily-timed', { sets: 3, durationSec: 15 });
  const view = buildRoutineView(catalog, state, '2026-12-16');

  assert.deepEqual(view.phases.map((p) => p.id), ['cardio', 'strength', 'finisher']);
  assert.equal(view.phases[0].isPhaseSatisfied, false);
  assert.equal(view.phases[2].isPhaseSatisfied, false);

  state = upsertTodayLog(state, '2026-12-16', 'cardio-plain', { durationSec: 1200, level: 2 });
  assert.equal(getPhase(state, '2026-12-16', 'cardio').isPhaseSatisfied, true);
});

test('variantOf pairs group into one slot with independent histories and cross-type swap support', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-10', 'ex-timed', { sets: 3, durationSec: 35, weightLb: 0 });
  state = upsertTodayLog(state, '2026-12-12', 'ex-timed-alt', { sets: 3, reps: 22, weightLb: 0 });

  let strength = getPhase(state, '2026-12-16', 'strength');
  // 6 primary slots in synthetic strength (2 variantOf children attach, never duplicate)
  assert.deepEqual(strength.slots.map((s) => s.slotId), [
    'ex-push', 'ex-pull', 'ex-arms-a', 'ex-arms-b', 'ex-timed', 'ex-compound'
  ]);

  const timedSlot = strength.slots.find((s) => s.slotId === 'ex-timed');
  assert.deepEqual(timedSlot.variants.map((v) => v.id), ['ex-timed', 'ex-timed-alt']);
  assert.equal(timedSlot.activeExercise.lastPerformance.durationSec, 35);

  state = selectVariant(state, 'ex-timed', 'ex-timed-alt');
  const swapped = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-timed');
  assert.equal(swapped.activeExercise.id, 'ex-timed-alt');
  assert.equal(swapped.activeExercise.lastPerformance.reps, 22);

  state = upsertTodayLog(state, '2026-12-16', 'ex-timed-alt', { sets: 3, reps: 24, weightLb: 0 });
  const done = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-timed');
  assert.equal(done.completedToday, true);
  assert.equal(done.bucket, 'done_today');
});

test('multi-primary compound enters resting if any primary muscle is resting or hit_today by a sibling slot', () => {
  // Logging ex-pull (primary: pull_a) today immediately demotes untouched sibling ex-compound (primary: legs_a, pull_a)
  let state = upsertTodayLog(createInitialState(), '2026-12-16', 'ex-pull', { weightLb: 70, sets: 3, reps: 12 });
  let strength = getPhase(state, '2026-12-16', 'strength');
  assert.deepEqual(strength.doneTodaySlots.map((s) => s.slotId), ['ex-pull']);
  assert.deepEqual(strength.restingSlots.map((s) => s.slotId), ['ex-compound']);

  // Also rests 1 day later while pull_a < 3d even though legs_a was never trained
  // (ex-compound sorts ahead of ex-pull within resting because its secondary muscles are untouched)
  strength = getPhase(state, '2026-12-17', 'strength');
  assert.deepEqual(strength.restingSlots.map((s) => s.slotId), ['ex-compound', 'ex-pull']);
});

test('freshness sorting prioritizes untouched > taxedToday, oldest primary rest, secondary tie-breaker, and priority', () => {
  let state = createInitialState();
  // Set distinct rest ages: push_a (4d), pull_a (6d), arms_b (7d), arms_a (1d -> resting)
  state = upsertTodayLog(state, '2026-12-15', 'ex-arms-a', { weightLb: 15, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-12', 'ex-push', { weightLb: 20, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-10', 'ex-pull', { weightLb: 70, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-09', 'ex-arms-b', { weightLb: 40, sets: 3, reps: 10 });

  // Before cardio-synergist: 7d arms_b > 6d pull_a > 4d push_a
  let ids = getPhase(state, '2026-12-16', 'strength').freshSlots.map((s) => s.slotId);
  assert.ok(ids.indexOf('ex-arms-b') < ids.indexOf('ex-pull'));
  assert.ok(ids.indexOf('ex-pull') < ids.indexOf('ex-push'));

  // Logging cardio-synergist today taxes pull_a & legs_a as secondary -> 6d pull_a drops below untouched 4d push_a
  state = upsertTodayLog(state, '2026-12-16', 'cardio-synergist', { durationSec: 600, level: 5 });
  const strength = getPhase(state, '2026-12-16', 'strength');
  ids = strength.freshSlots.map((s) => s.slotId);

  assert.deepEqual(strength.restingSlots.map((s) => s.slotId), ['ex-arms-a']);
  assert.equal(strength.freshSlots.find((s) => s.slotId === 'ex-pull').taxedToday, true);
  assert.equal(strength.freshSlots.find((s) => s.slotId === 'ex-push').taxedToday, false);
  assert.ok(ids.indexOf('ex-push') < ids.indexOf('ex-pull'));

  // Priority override promotes standalone variety slot ex-compound
  state = togglePriorityOverride(state, 'ex-compound', false);
  const promoted = getPhase(state, '2026-12-16', 'strength').prioritySlots.some((s) => s.slotId === 'ex-compound');
  assert.equal(promoted, true);
});

test('partitionPhaseForDisplay preserves freshness sort and freezes bucket order while expanded (no card jump)', () => {
  let state = upsertTodayLog(createInitialState(), '2026-12-16', 'cardio-synergist', { durationSec: 600, level: 5 });
  let strength = getPhase(state, '2026-12-16', 'strength');

  const initialOrder = partitionPhaseForDisplay(strength).fresh.map((s) => s.slotId);
  assert.deepEqual(initialOrder, strength.freshSlots.map((s) => s.slotId));
  const benchIdx = initialOrder.indexOf('ex-push');
  assert.ok(benchIdx >= 0 && benchIdx < initialOrder.length - 1);

  // First + tap auto-logs ex-push today -> anchored order keeps it at exact benchIdx without jumping
  state = upsertTodayLog(state, '2026-12-16', 'ex-push', { weightLb: 25, sets: 3, reps: 10 });
  strength = getPhase(state, '2026-12-16', 'strength');
  const anchored = partitionPhaseForDisplay(strength, {
    expandedSlotId: 'ex-push',
    anchoredBucketBySlot: { 'ex-push': 'fresh' },
    anchoredOrderByBucket: { fresh: initialOrder }
  });
  assert.deepEqual(anchored.fresh.map((s) => s.slotId), initialOrder);
  assert.equal(anchored.done.length, 0);
});

test('canShowSwapPill and applyVariantSwap protect completed logs from accidental taps', () => {
  let state = createInitialState();
  let slot = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-timed');
  const singleSlot = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-push');

  assert.equal(canShowSwapPill(singleSlot, false), false);
  assert.equal(canShowSwapPill(slot, false), true);

  // Unlogged slot swaps without prompting
  let prompts = 0;
  const unlogged = applyVariantSwap(state, slot, 'ex-timed-alt', '2026-12-16', () => { prompts += 1; return false; });
  assert.equal(unlogged.swapped, true);
  assert.equal(prompts, 0);

  // Logged slot: hide pill when collapsed, require confirm when expanded, keep log on cancel
  state = upsertTodayLog(createInitialState(), '2026-12-16', 'ex-timed', { sets: 3, durationSec: 30 });
  slot = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-timed');
  assert.equal(canShowSwapPill(slot, false), false);
  assert.equal(canShowSwapPill(slot, true), true);

  const canceled = applyVariantSwap(state, slot, 'ex-timed-alt', '2026-12-16', () => false);
  assert.equal(canceled.swapped, false);
  assert.equal(canceled.state.logs.length, 1);

  const confirmed = applyVariantSwap(state, slot, 'ex-timed-alt', '2026-12-16', () => true);
  assert.equal(confirmed.swapped, true);
  assert.equal(confirmed.clearedLog, true);
  assert.equal(confirmed.state.logs.length, 0);
});

test('timed exercise targets stay decoupled from prior logged duration and formatExerciseCue interpolates templates', () => {
  let state = upsertTodayLog(createInitialState(), '2026-12-14', 'ex-timed', { sets: 3, durationSec: 34 });
  let ex = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-timed').activeExercise;
  assert.equal(ex.lastPerformance.durationSec, 34);
  assert.equal(ex.initialValues.durationSec, 30);

  state = setTargetDurationOverride(state, 'ex-timed', 45);
  ex = getPhase(state, '2026-12-16', 'strength').slots.find((s) => s.slotId === 'ex-timed').activeExercise;
  assert.equal(ex.initialValues.durationSec, 45);

  assert.equal(formatExerciseCue('Hold {duration} ({sets}x)', { durationSec: 15, sets: 3 }), 'Hold 15s (3x)');
  assert.equal(formatExerciseCue('Hold {duration}', { durationSec: 60 }), 'Hold 1m');
  assert.equal(formatExerciseCue('Hold {duration}', { durationSec: 75 }), 'Hold 1m 15s');
  assert.equal(formatExerciseCue('Do {reps} reps', { reps: 20 }), 'Do 20 reps');
});
