/**
 * Local phone state transitions, baseline lookup, and backup reminder rules.
 */

export const STORAGE_KEY = 'gym_tracker_state_v1';

export function getLocalTodayYmd(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function createInitialState() {
  return {
    schemaVersion: 1,
    lastBackupAt: null,
    customCatalog: null,
    equipmentOverrides: {},
    priorityOverrides: {},
    selectedVariants: {},
    targetOverrides: {},
    logs: []
  };
}

export function makeLogId(date, exerciseId) {
  return `${date}:${exerciseId}`;
}

export function getEffectiveCatalog(defaultCatalog, state) {
  return state?.customCatalog || defaultCatalog;
}

export function getTodayLog(logs = [], exerciseId, todayDate) {
  return logs.find((l) => l.exerciseId === exerciseId && l.date === todayDate) || null;
}

export function getLastPerformance(logs = [], exerciseId, todayDate) {
  let latest = null;
  for (const log of logs) {
    if (log.exerciseId !== exerciseId || !log.date || log.date >= todayDate) {
      continue;
    }
    if (
      !latest ||
      log.date > latest.date ||
      (log.date === latest.date && (log.updatedAt || '') > (latest.updatedAt || ''))
    ) {
      latest = log;
    }
  }
  return latest;
}

export function upsertTodayLog(
  state,
  todayDate,
  exerciseId,
  payload = {},
  nowIso = new Date().toISOString()
) {
  const id = makeLogId(todayDate, exerciseId);
  const existing = state.logs.find((l) => l.id === id);
  const entry = {
    id,
    date: todayDate,
    updatedAt: nowIso,
    exerciseId,
    weightLb: payload.weightLb !== undefined ? payload.weightLb : (existing?.weightLb ?? null),
    sets: payload.sets !== undefined ? payload.sets : (existing?.sets ?? null),
    reps: payload.reps !== undefined ? payload.reps : (existing?.reps ?? null),
    durationSec: payload.durationSec !== undefined ? payload.durationSec : (existing?.durationSec ?? null),
    level: payload.level !== undefined ? payload.level : (existing?.level ?? null),
    notes: payload.notes !== undefined ? payload.notes : (existing?.notes ?? '')
  };

  const nextLogs = existing
    ? state.logs.map((l) => (l.id === id ? entry : l))
    : [...state.logs, entry];

  return {
    ...state,
    logs: nextLogs
  };
}

export function undoTodayLog(state, todayDate, exerciseId) {
  const id = makeLogId(todayDate, exerciseId);
  return {
    ...state,
    logs: state.logs.filter((l) => l.id !== id)
  };
}

export function deleteLogById(state, logId) {
  return {
    ...state,
    logs: state.logs.filter((l) => l.id !== logId)
  };
}

export function selectVariant(state, slotPrimaryId, selectedExerciseId) {
  return {
    ...state,
    selectedVariants: {
      ...(state.selectedVariants || {}),
      [slotPrimaryId]: selectedExerciseId
    }
  };
}

export function togglePriorityOverride(state, slotId, currentEffectivePriority) {
  return {
    ...state,
    priorityOverrides: {
      ...(state.priorityOverrides || {}),
      [slotId]: !currentEffectivePriority
    }
  };
}

export function setEquipmentOverride(state, key, weightsArray) {
  const next = { ...(state.equipmentOverrides || {}) };
  if (!Array.isArray(weightsArray) || weightsArray.length === 0) {
    delete next[key];
  } else {
    next[key] = weightsArray;
  }
  return {
    ...state,
    equipmentOverrides: next
  };
}

export function setTargetDurationOverride(state, exerciseId, durationSec) {
  const next = { ...(state.targetOverrides || {}) };
  if (!Number.isFinite(durationSec) || durationSec < 1) {
    delete next[exerciseId];
  } else {
    next[exerciseId] = Math.round(durationSec);
  }
  return {
    ...state,
    targetOverrides: next
  };
}

export function shouldRemindBackup(
  state,
  settings = {},
  nowIso = new Date().toISOString()
) {
  const maxSessions = settings.backupReminderSessions ?? 5;
  const maxDays = settings.backupReminderDays ?? 14;
  const logs = state?.logs || [];

  if (logs.length === 0) {
    return { remind: false, reason: null, sessionsSinceBackup: 0, daysSinceBackup: null };
  }

  const nowMs = Date.parse(nowIso);
  const lastBackupAt = state?.lastBackupAt || null;

  if (!lastBackupAt) {
    const distinctDates = new Set(logs.map((l) => l.date));
    const earliestDate = Array.from(distinctDates).sort()[0];
    const daysSinceFirst = Math.floor((nowMs - Date.parse(`${earliestDate}T00:00:00Z`)) / 86_400_000);
    if (distinctDates.size >= maxSessions) {
      return {
        remind: true,
        reason: 'sessions',
        sessionsSinceBackup: distinctDates.size,
        daysSinceBackup: null
      };
    }
    if (daysSinceFirst >= maxDays) {
      return {
        remind: true,
        reason: 'days',
        sessionsSinceBackup: distinctDates.size,
        daysSinceBackup: daysSinceFirst
      };
    }
    return {
      remind: false,
      reason: null,
      sessionsSinceBackup: distinctDates.size,
      daysSinceBackup: null
    };
  }

  const backupMs = Date.parse(lastBackupAt);
  const backupYmd = lastBackupAt.slice(0, 10);
  const newLogs = logs.filter((l) => {
    if (l.updatedAt) {
      return Date.parse(l.updatedAt) > backupMs;
    }
    return l.date > backupYmd;
  });

  const sessionsSinceBackup = new Set(newLogs.map((l) => l.date)).size;
  const daysSinceBackup = Math.max(0, Math.floor((nowMs - backupMs) / 86_400_000));

  if (sessionsSinceBackup === 0) {
    return { remind: false, reason: null, sessionsSinceBackup: 0, daysSinceBackup };
  }

  if (sessionsSinceBackup >= maxSessions) {
    return { remind: true, reason: 'sessions', sessionsSinceBackup, daysSinceBackup };
  }
  if (daysSinceBackup >= maxDays) {
    return { remind: true, reason: 'days', sessionsSinceBackup, daysSinceBackup };
  }

  return { remind: false, reason: null, sessionsSinceBackup, daysSinceBackup };
}

export function loadStateFromStorage(storage = globalThis.localStorage) {
  if (!storage) return createInitialState();
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw);
    return {
      ...createInitialState(),
      ...parsed,
      logs: Array.isArray(parsed.logs) ? parsed.logs : []
    };
  } catch {
    return createInitialState();
  }
}

export function saveStateToStorage(state, storage = globalThis.localStorage) {
  if (!storage) return;
  storage.setItem(STORAGE_KEY, JSON.stringify(state));
}
