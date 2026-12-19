/**
 * Phone state backup serialization, schema validation, Merge/Replace import,
 * and catalog JSON validation.
 */

import { createInitialState, makeLogId } from './state.js';

const VALID_TYPES = new Set(['cardio', 'weight_reps', 'timed']);
const YMD_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateCatalog(catalogObj) {
  const errors = [];
  if (!catalogObj || typeof catalogObj !== 'object') {
    return { valid: false, errors: ['Catalog must be a JSON object.'] };
  }
  if (!Array.isArray(catalogObj.phases) || catalogObj.phases.length === 0) {
    errors.push('Catalog must define a non-empty phases array.');
  }
  if (!catalogObj.muscles || typeof catalogObj.muscles !== 'object') {
    errors.push('Catalog must define a muscles dictionary.');
  }
  if (!Array.isArray(catalogObj.exercises) || catalogObj.exercises.length === 0) {
    errors.push('Catalog must define a non-empty exercises array.');
  } else {
    const ids = new Set(catalogObj.exercises.map((e) => e?.id).filter(Boolean));
    const phaseIds = new Set((catalogObj.phases || []).map((p) => p?.id).filter(Boolean));

    for (const ex of catalogObj.exercises) {
      if (!ex || typeof ex !== 'object') {
        errors.push('Invalid exercise entry in exercises array.');
        continue;
      }
      if (!ex.id || typeof ex.id !== 'string') {
        errors.push('Every exercise must have a string id.');
      }
      if (!ex.name || typeof ex.name !== 'string') {
        errors.push(`Exercise "${ex.id || '?'}" is missing a name.`);
      }
      if (!phaseIds.has(ex.phase)) {
        errors.push(`Exercise "${ex.id}" references unknown phase "${ex.phase}".`);
      }
      if (!VALID_TYPES.has(ex.type)) {
        errors.push(`Exercise "${ex.id}" has unsupported type "${ex.type}".`);
      }
      if (!Array.isArray(ex.primaryMuscles) || ex.primaryMuscles.length === 0) {
        errors.push(`Exercise "${ex.id}" must list at least one primaryMuscle.`);
      }
      if (ex.variantOf && !ids.has(ex.variantOf)) {
        errors.push(`Exercise "${ex.id}" has variantOf pointing to unknown exercise "${ex.variantOf}".`);
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

export function serializeBackup(state, exportedAt = new Date().toISOString()) {
  const stampedState = {
    ...createInitialState(),
    ...state,
    lastBackupAt: exportedAt
  };
  return JSON.stringify(
    {
      format: 'gym-tracker-backup',
      backupVersion: 1,
      exportedAt,
      state: stampedState
    },
    null,
    2
  );
}

export function parseAndValidateBackup(jsonString) {
  let raw;
  try {
    raw = JSON.parse(jsonString);
  } catch (err) {
    return { valid: false, errors: [`Invalid JSON: ${err.message}`] };
  }

  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Backup payload must be a JSON object.'] };
  }

  const candidate = raw.format === 'gym-tracker-backup' ? raw.state : raw;
  if (!candidate || typeof candidate !== 'object' || !Array.isArray(candidate.logs)) {
    return { valid: false, errors: ['Backup does not contain a valid state.logs array.'] };
  }

  const errors = [];
  const normalizedLogs = [];
  for (const log of candidate.logs) {
    if (!log || typeof log !== 'object' || !YMD_RE.test(log.date || '') || typeof log.exerciseId !== 'string' || !log.exerciseId) {
      errors.push('Every log entry must include a valid YYYY-MM-DD date and exerciseId.');
      break;
    }
    normalizedLogs.push({
      id: log.id || makeLogId(log.date, log.exerciseId),
      date: log.date,
      updatedAt: log.updatedAt || `${log.date}T12:00:00.000Z`,
      exerciseId: log.exerciseId,
      weightLb: log.weightLb ?? null,
      sets: log.sets ?? null,
      reps: log.reps ?? null,
      durationSec: log.durationSec ?? null,
      level: log.level ?? null,
      notes: log.notes ?? ''
    });
  }

  if (candidate.customCatalog) {
    const catCheck = validateCatalog(candidate.customCatalog);
    if (!catCheck.valid) {
      errors.push(...catCheck.errors);
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const state = {
    ...createInitialState(),
    ...candidate,
    logs: normalizedLogs
  };

  const distinctDays = new Set(normalizedLogs.map((l) => l.date)).size;

  return {
    valid: true,
    errors: [],
    state,
    summary: {
      logCount: normalizedLogs.length,
      distinctDays,
      hasCustomCatalog: Boolean(state.customCatalog)
    }
  };
}

export function importBackupState(currentState, importedState, mode = 'merge') {
  if (mode === 'replace') {
    return {
      ...createInitialState(),
      ...importedState,
      logs: [...(importedState.logs || [])]
    };
  }

  const byId = new Map();
  for (const log of currentState?.logs || []) {
    const id = log.id || makeLogId(log.date, log.exerciseId);
    byId.set(id, { ...log, id });
  }
  for (const log of importedState?.logs || []) {
    const id = log.id || makeLogId(log.date, log.exerciseId);
    const existing = byId.get(id);
    if (!existing || (log.updatedAt || '') >= (existing.updatedAt || '')) {
      byId.set(id, { ...log, id });
    }
  }

  const mergedLogs = Array.from(byId.values()).sort((a, b) =>
    a.date === b.date ? a.exerciseId.localeCompare(b.exerciseId) : a.date.localeCompare(b.date)
  );

  const lastBackupAt =
    [currentState?.lastBackupAt, importedState?.lastBackupAt]
      .filter(Boolean)
      .sort()
      .pop() || null;

  return {
    ...createInitialState(),
    ...currentState,
    lastBackupAt,
    customCatalog: importedState?.customCatalog || currentState?.customCatalog || null,
    equipmentOverrides: {
      ...(currentState?.equipmentOverrides || {}),
      ...(importedState?.equipmentOverrides || {})
    },
    priorityOverrides: {
      ...(currentState?.priorityOverrides || {}),
      ...(importedState?.priorityOverrides || {})
    },
    selectedVariants: {
      ...(currentState?.selectedVariants || {}),
      ...(importedState?.selectedVariants || {})
    },
    targetOverrides: {
      ...(currentState?.targetOverrides || {}),
      ...(importedState?.targetOverrides || {})
    },
    logs: mergedLogs
  };
}
