/**
 * 3-Phase Routine View-Model Builder with variantOf Swap Slots & Muscle Freshness Sorting.
 */

import { computeMuscleFreshness } from './freshness.js';
import {
  getLastPerformance,
  getTodayLog,
  selectVariant,
  undoTodayLog
} from './state.js';

export function buildSetDots(sets = 1, bothSides = false) {
  const count = Math.max(1, Number(sets) || 1);
  const dots = [];
  for (let i = 1; i <= count; i += 1) {
    if (bothSides) {
      dots.push(`${i}L`, `${i}R`);
    } else {
      dots.push(`${i}`);
    }
  }
  return dots;
}

export function formatExerciseCue(cueTemplate, values = {}) {
  if (!cueTemplate) return '';
  const sec = Number(values.durationSec);
  let durationLabel = '';
  if (Number.isFinite(sec) && sec > 0) {
    const rounded = Math.round(sec);
    const mins = Math.floor(rounded / 60);
    const rem = rounded % 60;
    if (mins === 0) {
      durationLabel = `${rem}s`;
    } else if (rem === 0) {
      durationLabel = `${mins}m`;
    } else {
      durationLabel = `${mins}m ${rem}s`;
    }
  }

  return String(cueTemplate)
    .replace(/\{duration\}/g, durationLabel || `${values.durationSec ?? ''}s`)
    .replace(/\{reps\}/g, values.reps !== null && values.reps !== undefined ? String(values.reps) : '')
    .replace(/\{sets\}/g, values.sets !== null && values.sets !== undefined ? String(values.sets) : '');
}

function hydrateExercise(ex, logs, todayDate, targetOverrides = {}) {
  const lastPerformance = getLastPerformance(logs, ex.id, todayDate);
  const todayLog = getTodayLog(logs, ex.id, todayDate);
  const source = todayLog || lastPerformance || ex.defaults || {};

  const timedTargetSec =
    Number.isFinite(targetOverrides?.[ex.id]) && targetOverrides[ex.id] > 0
      ? Math.round(targetOverrides[ex.id])
      : (ex.defaults?.durationSec ?? 30);

  const initialValues = {
    weightLb: source.weightLb !== undefined ? source.weightLb : (ex.defaults?.weightLb ?? null),
    sets: source.sets ?? ex.defaults?.sets ?? 1,
    reps: source.reps ?? ex.defaults?.reps ?? null,
    durationSec:
      ex.type === 'timed'
        ? timedTargetSec
        : (source.durationSec ?? ex.defaults?.durationSec ?? null),
    level: source.level ?? ex.defaults?.level ?? null
  };

  return {
    ...ex,
    lastPerformance,
    todayLog,
    initialValues,
    setDots: buildSetDots(initialValues.sets || 1, Boolean(ex.bothSides))
  };
}

function compareFreshnessScore(a, b) {
  if (Boolean(a.taxedToday) !== Boolean(b.taxedToday)) {
    return a.taxedToday ? 1 : -1;
  }
  if (a.minPrimaryDaysAgo !== b.minPrimaryDaysAgo) {
    return b.minPrimaryDaysAgo - a.minPrimaryDaysAgo;
  }
  if (a.minSecondaryDaysAgo !== b.minSecondaryDaysAgo) {
    return b.minSecondaryDaysAgo - a.minSecondaryDaysAgo;
  }
  if (a.priority !== b.priority) {
    return a.priority ? -1 : 1;
  }
  return a.catalogOrder - b.catalogOrder;
}

export function partitionPhaseForDisplay(
  phase,
  {
    expandedSlotId = null,
    anchoredBucketBySlot = {},
    anchoredOrderByBucket = {},
    selectedMuscleFilter = null
  } = {}
) {
  const matchesFilter = (slot) =>
    !selectedMuscleFilter ||
    Boolean(slot.activeExercise?.primaryMuscles?.includes(selectedMuscleFilter));

  const effectiveBucket = (slot) => {
    if (slot.slotId === expandedSlotId && anchoredBucketBySlot[slot.slotId]) {
      return anchoredBucketBySlot[slot.slotId];
    }
    return slot.bucket;
  };

  const ordered = [
    ...(phase.freshSlots || []),
    ...(phase.doneTodaySlots || []),
    ...(phase.restingSlots || [])
  ].filter(matchesFilter);

  const sortBucket = (slots, bucketName) => {
    const anchoredIds = expandedSlotId ? anchoredOrderByBucket?.[bucketName] : null;
    if (Array.isArray(anchoredIds) && anchoredIds.length > 0) {
      const rank = new Map(anchoredIds.map((id, idx) => [id, idx]));
      return slots.sort((a, b) => {
        const ra = rank.has(a.slotId) ? rank.get(a.slotId) : Infinity;
        const rb = rank.has(b.slotId) ? rank.get(b.slotId) : Infinity;
        if (ra !== rb) return ra - rb;
        return compareFreshnessScore(a, b);
      });
    }
    return slots.sort(compareFreshnessScore);
  };

  const fresh = sortBucket(
    ordered.filter((s) => effectiveBucket(s) === 'fresh'),
    'fresh'
  );
  const done = ordered.filter((s) => effectiveBucket(s) === 'done_today');
  const resting = sortBucket(
    ordered.filter((s) => effectiveBucket(s) === 'resting'),
    'resting'
  );

  return { fresh, done, resting, totalCount: ordered.length };
}

export function canShowSwapPill(slot, isExpanded = false) {
  if (!slot || !Array.isArray(slot.variants) || slot.variants.length <= 1) {
    return false;
  }
  if (slot.completedToday && !isExpanded) {
    return false;
  }
  return true;
}

export function applyVariantSwap(state, slot, variantId, todayDate, confirmFn = null) {
  if (!slot || !variantId || slot.activeExercise?.id === variantId) {
    return { state, swapped: false, clearedLog: false };
  }
  if (slot.completedToday) {
    const approved = typeof confirmFn === 'function' ? Boolean(confirmFn(slot, variantId)) : false;
    if (!approved) {
      return { state, swapped: false, clearedLog: false };
    }
    const cleared = undoTodayLog(state, todayDate, slot.activeExercise.id);
    return {
      state: selectVariant(cleared, slot.slotId, variantId),
      swapped: true,
      clearedLog: true
    };
  }
  return {
    state: selectVariant(state, slot.slotId, variantId),
    swapped: true,
    clearedLog: false
  };
}

export function buildRoutineView(catalog, state, todayDate) {
  const logs = state?.logs || [];
  const muscleFreshness = computeMuscleFreshness(catalog, logs, todayDate);
  const exercises = catalog?.exercises || [];

  // Group variantOf children under their primary exercise ID
  const childrenByParent = new Map();
  for (const ex of exercises) {
    if (ex.variantOf) {
      if (!childrenByParent.has(ex.variantOf)) {
        childrenByParent.set(ex.variantOf, []);
      }
      childrenByParent.get(ex.variantOf).push(ex);
    }
  }

  const phases = (catalog?.phases || []).map((phaseDef) => {
    const primaryExercises = exercises.filter(
      (ex) => ex.phase === phaseDef.id && !ex.variantOf
    );

    const slots = primaryExercises.map((primaryEx, index) => {
      const rawVariants = [primaryEx, ...(childrenByParent.get(primaryEx.id) || [])];
      const variants = rawVariants.map((v) =>
        hydrateExercise(v, logs, todayDate, state?.targetOverrides || {})
      );

      const loggedVariant = variants.find((v) => v.todayLog !== null) || null;
      const selectedId = state?.selectedVariants?.[primaryEx.id];
      const selectedVariant = variants.find((v) => v.id === selectedId) || null;
      const activeExercise = loggedVariant || selectedVariant || variants[0];

      const completedToday = loggedVariant !== null;
      const priority =
        state?.priorityOverrides?.[primaryEx.id] !== undefined
          ? Boolean(state.priorityOverrides[primaryEx.id])
          : Boolean(primaryEx.priority);

      const primaryMuscleInfos = (activeExercise.primaryMuscles || []).map(
        (m) => muscleFreshness[m] || { id: m, label: m, daysAgo: Infinity, secondaryDaysAgo: Infinity, status: 'fresh' }
      );
      const secondaryMuscleInfos = (activeExercise.secondaryMuscles || []).map(
        (m) => muscleFreshness[m] || { id: m, label: m, daysAgo: Infinity, secondaryDaysAgo: Infinity, status: 'fresh' }
      );

      const minPrimaryDaysAgo = primaryMuscleInfos.length
        ? Math.min(...primaryMuscleInfos.map((m) => m.daysAgo))
        : Infinity;

      const secondaryCandidates = [
        ...primaryMuscleInfos.map((m) => m.secondaryDaysAgo),
        ...secondaryMuscleInfos.map((m) => Math.min(m.daysAgo, m.secondaryDaysAgo))
      ];
      const minSecondaryDaysAgo = secondaryCandidates.length
        ? Math.min(...secondaryCandidates)
        : Infinity;

      const hasFatiguedPrimary = primaryMuscleInfos.some(
        (m) => m.status === 'resting' || m.status === 'hit_today'
      );

      const taxedToday =
        !completedToday &&
        primaryMuscleInfos.some((m) => (m.recoveryDays ?? 3) > 0 && m.secondaryDaysAgo === 0);

      let bucket = 'fresh';
      if (completedToday) {
        bucket = 'done_today';
      } else if (phaseDef.mode === 'freshness_auto' && hasFatiguedPrimary) {
        bucket = 'resting';
      }

      return {
        slotId: primaryEx.id,
        phase: phaseDef.id,
        catalogOrder: index,
        priority,
        variants,
        activeExercise,
        completedToday,
        taxedToday,
        todayLog: loggedVariant?.todayLog || null,
        primaryMuscleInfos,
        secondaryMuscleInfos,
        minPrimaryDaysAgo,
        minSecondaryDaysAgo,
        bucket
      };
    });

    const freshSlots = slots
      .filter((s) => s.bucket === 'fresh')
      .sort(compareFreshnessScore);
    const restingSlots = slots
      .filter((s) => s.bucket === 'resting')
      .sort(compareFreshnessScore);
    const doneTodaySlots = slots.filter((s) => s.bucket === 'done_today');

    const prioritySlots = slots.filter((s) => s.priority);
    const varietySlots = slots.filter((s) => !s.priority);

    let isPhaseSatisfied = false;
    if (phaseDef.mode === 'pick_one_every_session') {
      isPhaseSatisfied = slots.some((s) => s.completedToday);
    } else if (phaseDef.mode === 'every_session') {
      isPhaseSatisfied =
        prioritySlots.length > 0
          ? prioritySlots.every((s) => s.completedToday)
          : slots.some((s) => s.completedToday);
    } else {
      isPhaseSatisfied = freshSlots.filter((s) => s.priority).length === 0 && doneTodaySlots.length > 0;
    }

    return {
      ...phaseDef,
      slots,
      freshSlots,
      restingSlots,
      doneTodaySlots,
      prioritySlots,
      varietySlots,
      isPhaseSatisfied
    };
  });

  const totalDoneToday = logs.filter((l) => l.date === todayDate).length;

  return {
    todayDate,
    totalDoneToday,
    muscleFreshness,
    phases
  };
}
