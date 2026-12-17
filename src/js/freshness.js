/**
 * Muscle group recovery & freshness calculation.
 */

export function parseUtcYmd(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function daysBetweenDates(earlierYmd, laterYmd) {
  const msPerDay = 86_400_000;
  return Math.round((parseUtcYmd(laterYmd) - parseUtcYmd(earlierYmd)) / msPerDay);
}

export function computeMuscleFreshness(catalog, logs = [], todayDate) {
  const defaultRecoveryDays = catalog?.settings?.defaultRecoveryDays ?? 3;
  const exercisesById = new Map((catalog?.exercises || []).map((ex) => [ex.id, ex]));
  const lastPrimary = new Map();
  const lastSecondary = new Map();

  for (const log of logs) {
    if (!log || !log.date || log.date > todayDate) continue;
    const ex = exercisesById.get(log.exerciseId);
    if (!ex) continue;

    for (const m of ex.primaryMuscles || []) {
      const prev = lastPrimary.get(m);
      if (!prev || log.date > prev) {
        lastPrimary.set(m, log.date);
      }
    }
    for (const m of ex.secondaryMuscles || []) {
      const prev = lastSecondary.get(m);
      if (!prev || log.date > prev) {
        lastSecondary.set(m, log.date);
      }
    }
  }

  const result = {};
  for (const [muscleId, def] of Object.entries(catalog?.muscles || {})) {
    const recoveryDays = def.recoveryDays ?? defaultRecoveryDays;
    const lastTrainedDate = lastPrimary.get(muscleId) || null;
    const lastSecondaryDate = lastSecondary.get(muscleId) || null;
    const daysAgo = lastTrainedDate ? daysBetweenDates(lastTrainedDate, todayDate) : Infinity;
    const secondaryDaysAgo = lastSecondaryDate ? daysBetweenDates(lastSecondaryDate, todayDate) : Infinity;
    const trainedToday = daysAgo === 0;

    let status = 'fresh';
    if (recoveryDays > 0) {
      if (daysAgo === 0) {
        status = 'hit_today';
      } else if (daysAgo < recoveryDays) {
        status = 'resting';
      } else {
        status = 'fresh';
      }
    }

    result[muscleId] = {
      id: muscleId,
      label: def.label || muscleId,
      recoveryDays,
      lastTrainedDate,
      daysAgo,
      lastSecondaryDate,
      secondaryDaysAgo,
      trainedToday,
      status
    };
  }

  return result;
}
