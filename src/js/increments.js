/**
 * Machine stack weight stepping, custom increment parsing, and weight formatting.
 */

export function parseWeightsList(inputString) {
  if (typeof inputString !== 'string' || !inputString.trim()) {
    return [];
  }
  const nums = inputString
    .split(/[\s,;]+/)
    .map((token) => Number(token.trim()))
    .filter((n) => Number.isFinite(n) && n > 0)
    .map((n) => Math.round(n * 100) / 100);

  return Array.from(new Set(nums)).sort((a, b) => a - b);
}

export function resolveAvailableWeights(
  exercise = {},
  equipmentProfiles = {},
  equipmentOverrides = {}
) {
  const overrideKey = exercise.equipmentProfile || exercise.id;
  if (overrideKey && Array.isArray(equipmentOverrides[overrideKey]) && equipmentOverrides[overrideKey].length > 0) {
    return equipmentOverrides[overrideKey];
  }
  if (Array.isArray(exercise.availableWeights) && exercise.availableWeights.length > 0) {
    return exercise.availableWeights;
  }
  const profile = exercise.equipmentProfile ? equipmentProfiles[exercise.equipmentProfile] : null;
  if (profile && Array.isArray(profile.availableWeights) && profile.availableWeights.length > 0) {
    return profile.availableWeights;
  }
  return null;
}

export function resolveStepLb(exercise = {}, equipmentProfiles = {}) {
  if (Number.isFinite(exercise.stepLb) && exercise.stepLb > 0) {
    return exercise.stepLb;
  }
  const profile = exercise.equipmentProfile ? equipmentProfiles[exercise.equipmentProfile] : null;
  if (profile && Number.isFinite(profile.stepLb) && profile.stepLb > 0) {
    return profile.stepLb;
  }
  return 5;
}

export function stepWeight(
  currentLb,
  direction,
  exercise = {},
  equipmentProfiles = {},
  equipmentOverrides = {}
) {
  const dir = direction >= 0 ? 1 : -1;
  const weights = resolveAvailableWeights(exercise, equipmentProfiles, equipmentOverrides);
  const step = resolveStepLb(exercise, equipmentProfiles);

  if (currentLb === null || currentLb === undefined || !Number.isFinite(currentLb)) {
    if (weights && weights.length > 0) {
      return weights[0];
    }
    if (Number.isFinite(exercise.defaults?.weightLb)) {
      return exercise.defaults.weightLb;
    }
    return dir > 0 ? step : 0;
  }

  if (weights && weights.length > 0) {
    if (dir > 0) {
      const next = weights.find((w) => w > currentLb + 1e-9);
      return next !== undefined ? next : weights[weights.length - 1];
    }
    for (let i = weights.length - 1; i >= 0; i -= 1) {
      if (weights[i] < currentLb - 1e-9) {
        return weights[i];
      }
    }
    return weights[0];
  }

  const next = Math.round((currentLb + dir * step) * 100) / 100;
  return Math.max(0, next);
}

export function formatWeightLabel(weightLb, exercise = {}, unit = 'lb') {
  if (weightLb === null || weightLb === undefined || !Number.isFinite(weightLb)) {
    return 'Set weight';
  }
  if (weightLb === 0) {
    return 'Bodyweight';
  }
  if (exercise.perSideWeight) {
    return `${weightLb} ${unit} / hand`;
  }
  return `${weightLb} ${unit}`;
}
