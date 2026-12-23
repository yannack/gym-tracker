/**
 * Gym Tracker — Main Mobile PWA Application Controller
 */

import {
  parseWeightsList,
  resolveAvailableWeights,
  stepWeight,
  formatWeightLabel
} from './increments.js';
import {
  getLocalTodayYmd,
  getEffectiveCatalog,
  upsertTodayLog,
  undoTodayLog,
  deleteLogById,
  selectVariant,
  togglePriorityOverride,
  setEquipmentOverride,
  setTargetDurationOverride,
  shouldRemindBackup,
  loadStateFromStorage,
  saveStateToStorage
} from './state.js';
import {
  buildSetDots,
  buildRoutineView,
  partitionPhaseForDisplay,
  canShowSwapPill,
  applyVariantSwap,
  formatExerciseCue
} from './routine.js';
import {
  getRecentExerciseLogs,
  groupLogsByDate,
  buildConsistencyStrip
} from './history.js';
import {
  StopwatchController,
  adjustDurationSec,
  formatDuration,
  resolveDurationOnTimerStop
} from './timer.js';
import {
  serializeBackup,
  validateCatalog,
  parseAndValidateBackup,
  importBackupState
} from './backup.js';
import {
  loadSyncConfig,
  saveSyncConfig,
  isSyncConfigured,
  markSyncPending,
  clearSyncBackoff,
  shouldFlushPendingSync,
  pushSyncBackup,
  pullSyncBackup
} from './sync.js';
import { WakeLockManager } from './wakelock.js';
import { FeedbackManager } from './feedback.js';

const FALLBACK_DIAGRAM_URI =
  'data:image/svg+xml;utf8,' +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 160 120">
      <rect width="160" height="120" fill="#1e293b"/>
      <rect x="52" y="55" width="56" height="10" rx="4" fill="#64748b"/>
      <rect x="35" y="32" width="15" height="56" rx="5" fill="#38bdf8"/>
      <rect x="110" y="32" width="15" height="56" rx="5" fill="#38bdf8"/>
      <rect x="22" y="42" width="10" height="36" rx="4" fill="#fb923c"/>
      <rect x="128" y="42" width="10" height="36" rx="4" fill="#fb923c"/>
    </svg>`
  );

let defaultCatalog = null;
let appState = loadStateFromStorage();
let syncConfig = loadSyncConfig();
let syncDebounceTimer = null;
let syncInFlight = false;
const feedback = new FeedbackManager();
const wakeLock = new WakeLockManager((active) => {
  const pill = document.getElementById('wakelock-pill');
  if (!pill) return;
  pill.classList.toggle('active', active);
  pill.title = active ? 'Screen Wake Lock active' : 'Screen Wake Lock inactive';
});

const ui = {
  activeTab: 'today',
  selectedMuscleFilter: null,
  expandedSlotId: null,
  anchoredBucketBySlot: {},
  anchoredOrderByBucket: {},
  phase1ForceOpen: false,
  showVarietyByPhase: {},
  drafts: {},
  checkedDots: {},
  stopwatches: {},
  activeTimerId: null,
  timerInterval: null,
  stackModalContext: null,
  pendingImportState: null,
  toastTimer: null
};

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(ui.toastTimer);
  ui.toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function persistState(nextState, { markDirty = true } = {}) {
  appState = nextState;
  saveStateToStorage(appState);
  if (markDirty && isSyncConfigured(syncConfig)) {
    syncConfig = markSyncPending(syncConfig);
    saveSyncConfig(syncConfig);
    scheduleBackgroundSync();
  }
}

function scheduleBackgroundSync(delayMs = 2500) {
  if (syncDebounceTimer) {
    clearTimeout(syncDebounceTimer);
  }
  syncDebounceTimer = setTimeout(() => {
    syncDebounceTimer = null;
    runSyncPush({ manual: false });
  }, delayMs);
}

async function runSyncPush({ manual = false } = {}) {
  if (!isSyncConfigured(syncConfig)) return;
  if (syncInFlight) return;
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  if (!manual && !shouldFlushPendingSync(syncConfig, isOnline)) {
    return;
  }

  syncInFlight = true;
  if (manual) updateSyncModalFields(false);
  try {
    const res = await pushSyncBackup(appState, syncConfig);
    syncConfig = res.nextConfig;
    saveSyncConfig(syncConfig);
    if (res.ok) {
      persistState(res.nextState, { markDirty: false });
      renderAll();
      if (manual) showToast('Synced backup to server!');
    } else if (manual) {
      showToast(res.error || 'Sync failed');
    }
  } finally {
    syncInFlight = false;
    updateBackupModalStatus();
    updateSyncModalFields(false);
  }
}

function getCatalog() {
  return getEffectiveCatalog(defaultCatalog, appState);
}

function getDraftForExercise(ex) {
  if (!ui.drafts[ex.id]) {
    ui.drafts[ex.id] = { ...ex.initialValues };
  } else if (ex.type === 'timed') {
    ui.drafts[ex.id] = {
      ...ui.drafts[ex.id],
      sets: ex.todayLog?.sets ?? ui.drafts[ex.id].sets ?? ex.initialValues.sets,
      durationSec: ex.initialValues.durationSec
    };
  } else if (ex.todayLog) {
    ui.drafts[ex.id] = {
      weightLb: ex.todayLog.weightLb,
      sets: ex.todayLog.sets ?? ex.initialValues.sets,
      reps: ex.todayLog.reps ?? ex.initialValues.reps,
      durationSec: ex.todayLog.durationSec ?? ex.initialValues.durationSec,
      level: ex.todayLog.level ?? ex.initialValues.level
    };
  }
  return ui.drafts[ex.id];
}

function formatSummaryRight(ex, values, unit = 'lb') {
  if (ex.type === 'cardio') {
    const mins = Math.max(1, Math.round((values.durationSec || 600) / 60));
    const lvlLabel = ex.levelLabel || 'Level';
    const lvl = values.level !== null && values.level !== undefined ? `${lvlLabel} ${values.level}` : '';
    return { primary: `${mins} min`, secondary: lvl };
  }
  if (ex.type === 'timed') {
    const dur = formatDuration(values.durationSec || 30);
    const sets = values.sets || 1;
    const sideSuffix = ex.bothSides ? ' / side' : '';
    return {
      primary: `${sets} × ${dur}${sideSuffix}`,
      secondary: values.weightLb ? formatWeightLabel(values.weightLb, ex, unit) : 'Timed hold'
    };
  }
  const wLabel = formatWeightLabel(values.weightLb, ex, unit);
  const needsWeight = values.weightLb === null || values.weightLb === undefined;
  const sets = values.sets || 1;
  const reps = values.reps || 10;
  const sideSuffix = ex.bothSides ? ' / side' : '';
  return {
    primary: wLabel,
    needsWeight,
    secondary: `${sets} × ${reps}${sideSuffix}`
  };
}

function formatLogOneLiner(log, ex, unit = 'lb') {
  if (!log) return 'None yet';
  if (ex.type === 'cardio') {
    const mins = Math.max(1, Math.round((log.durationSec || 600) / 60));
    const lvl = log.level !== null && log.level !== undefined ? ` · ${ex.levelLabel || 'Lvl'} ${log.level}` : '';
    return `${mins} min${lvl}`;
  }
  if (ex.type === 'timed') {
    return `${log.sets || 1}×${formatDuration(log.durationSec || 0)}${ex.bothSides ? '/side' : ''}`;
  }
  return `${formatWeightLabel(log.weightLb, ex, unit)} · ${log.sets || 1}×${log.reps || 0}`;
}

function formatShortDate(ymd) {
  if (!ymd) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatLongDate(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

function formatFreshnessBadge(slot) {
  if (slot.completedToday) {
    return `<span class="badge badge-done">✓ Done today</span>`;
  }
  if (slot.phase !== 'strength') {
    return `<span class="badge badge-fresh">Every session</span>`;
  }
  const d = slot.minPrimaryDaysAgo;
  const taxedPill = slot.taxedToday
    ? ` <span class="badge badge-taxed">Taxed today</span>`
    : '';
  if (!Number.isFinite(d)) {
    return `<span class="badge badge-fresh">Fresh · New</span>${taxedPill}`;
  }
  if (slot.bucket === 'resting') {
    return `<span class="badge badge-resting">${d === 0 ? 'Hit today' : `Hit ${d}d ago`}</span>`;
  }
  return `<span class="badge badge-fresh">Fresh · ${d}d</span>${taxedPill}`;
}

function getOrCreateStopwatch(ex, draft) {
  const targetSec = draft.durationSec || ex.lastPerformance?.durationSec || ex.defaults?.durationSec || 30;
  let sw = ui.stopwatches[ex.id];
  if (!sw) {
    sw = new StopwatchController({
      targetSec,
      bothSides: ex.bothSides,
      onMilestone: () => {
        feedback.playMilestoneChime();
      }
    });
    ui.stopwatches[ex.id] = sw;
  } else {
    sw.targetSec = targetSec;
  }
  return sw;
}

function syncStopwatchLoop() {
  const runningEntries = Object.entries(ui.stopwatches).filter(([, sw]) => sw.running);
  if (runningEntries.length === 0) {
    if (ui.timerInterval) {
      clearInterval(ui.timerInterval);
      ui.timerInterval = null;
    }
    return;
  }
  if (!ui.timerInterval) {
    ui.timerInterval = setInterval(() => {
      for (const [exId, sw] of Object.entries(ui.stopwatches)) {
        if (!sw.running) continue;
        const { displaySec } = sw.tick();
        const clockEl = document.querySelector(`[data-sw-clock="${exId}"]`);
        const statusEl = document.querySelector(`[data-sw-status="${exId}"]`);
        if (clockEl) {
          clockEl.textContent = formatDuration(displaySec);
          clockEl.classList.toggle('milestone-hit', sw.milestoneFired);
        }
        if (statusEl && sw.milestoneFired) {
          statusEl.textContent = `Target ${formatDuration(sw.targetSec)} reached! Keep holding or tap Stop.`;
        }
      }
    }, 150);
  }
}

function autoLogExercise(slot, ex, draft) {
  const todayDate = getLocalTodayYmd();
  if (ui.expandedSlotId === slot.slotId && !ui.anchoredBucketBySlot[slot.slotId]) {
    ui.anchoredBucketBySlot[slot.slotId] = slot.bucket;
  }
  const next = upsertTodayLog(appState, todayDate, ex.id, draft);
  persistState(next);
}

const ICON_SOUND_ON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>`;
const ICON_SOUND_OFF = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>`;

function renderHeader(routineView, catalog) {
  const subtitle = document.getElementById('header-subtitle');
  if (subtitle) {
    const count = routineView.totalDoneToday;
    subtitle.textContent =
      count === 0
        ? `${formatShortDate(routineView.todayDate)} · Ready to train`
        : `${formatShortDate(routineView.todayDate)} · ${count} logged today`;
  }

  const muteBtn = document.getElementById('btn-mute');
  if (muteBtn) {
    muteBtn.innerHTML = feedback.muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
  }

  const backupCheck = shouldRemindBackup(appState, catalog.settings);
  const dot = document.getElementById('backup-dot');
  const banner = document.getElementById('backup-banner');
  if (dot) dot.classList.toggle('hidden', !backupCheck.remind);
  if (banner) {
    if (backupCheck.remind) {
      const msg =
        backupCheck.reason === 'sessions'
          ? `${backupCheck.sessionsSinceBackup} workout sessions since last backup.`
          : `${backupCheck.daysSinceBackup} days since your last Drive/JSON backup.`;
      banner.innerHTML = `
        <span>💾 ${escapeHtml(msg)}</span>
        <button type="button" data-action="quick-backup">Save to Drive</button>
      `;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }
}

function renderMuscleStrip(routineView, catalog) {
  const stripEl = document.getElementById('muscle-strip');
  if (!stripEl) return;

  const strengthMuscles = Object.values(routineView.muscleFreshness).filter(
    (m) => (catalog.muscles[m.id]?.recoveryDays ?? 3) > 0
  );

  strengthMuscles.sort((a, b) => {
    if (a.status !== b.status) {
      const rank = { fresh: 0, resting: 1, hit_today: 2 };
      return (rank[a.status] ?? 0) - (rank[b.status] ?? 0);
    }
    return b.daysAgo - a.daysAgo;
  });

  const chips = [
    `<button type="button" class="muscle-chip ${!ui.selectedMuscleFilter ? 'active' : ''}" data-muscle-filter="">All Muscles</button>`
  ];

  for (const m of strengthMuscles) {
    const active = ui.selectedMuscleFilter === m.id ? 'active' : '';
    let ageText = 'New';
    if (Number.isFinite(m.daysAgo)) {
      ageText = m.daysAgo === 0 ? '✓' : `${m.daysAgo}d`;
    }
    chips.push(`
      <button type="button" class="muscle-chip ${active}" data-muscle-filter="${escapeHtml(m.id)}">
        <span class="chip-dot ${escapeHtml(m.status)}"></span>
        ${escapeHtml(m.label)} · ${escapeHtml(ageText)}
      </button>
    `);
  }

  stripEl.innerHTML = chips.join('');
}

function renderExpandedBody(slot, catalog) {
  const ex = slot.activeExercise;
  const unit = catalog.settings?.unit || 'lb';
  const draft = getDraftForExercise(ex);
  const lastText = ex.lastPerformance
    ? `${formatLogOneLiner(ex.lastPerformance, ex, unit)} (${formatShortDate(ex.lastPerformance.date)})`
    : 'No previous log — starter baseline loaded';

  const primaryLabels = slot.primaryMuscleInfos.map((m) => m.label).join(', ');
  const secondaryLabels = slot.secondaryMuscleInfos.map((m) => m.label).join(', ');

  const profileKey = ex.equipmentProfile || ex.id;
  const stackWeights = resolveAvailableWeights(ex, catalog.equipmentProfiles, appState.equipmentOverrides);
  const stackChipText = stackWeights
    ? `⚙ Stack (${stackWeights.length} wts)`
    : `⚙ Calibrate ${ex.equipmentProfile ? 'stack' : 'increments'}`;

  let controlsHtml = '';

  if (ex.type === 'weight_reps') {
    const wLabel = formatWeightLabel(draft.weightLb, ex, unit);
    const dots = buildSetDots(draft.sets || 1, ex.bothSides);
    const checkedSet = ui.checkedDots[ex.id] || new Set();

    controlsHtml = `
      <div class="controls-grid">
        <div class="stepper-row">
          <button type="button" class="stepper-btn" data-action="step-weight" data-slot="${escapeHtml(slot.slotId)}" data-dir="-1" aria-label="Decrease weight">−</button>
          <div class="stepper-center" data-action="prompt-weight" data-slot="${escapeHtml(slot.slotId)}" title="Tap to enter exact weight">
            <div class="stepper-value">${escapeHtml(wLabel)}</div>
            <div class="stepper-label">Tap number to type exact ${escapeHtml(unit)} (0 = Bodyweight)</div>
          </div>
          <button type="button" class="stepper-btn" data-action="step-weight" data-slot="${escapeHtml(slot.slotId)}" data-dir="1" aria-label="Increase weight">+</button>
        </div>

        <div class="dual-steppers">
          <div class="stepper-row">
            <button type="button" class="stepper-btn" data-action="step-sets" data-slot="${escapeHtml(slot.slotId)}" data-dir="-1">−</button>
            <div class="stepper-center">
              <div class="stepper-value">${escapeHtml(draft.sets || 1)}</div>
              <div class="stepper-label">Sets</div>
            </div>
            <button type="button" class="stepper-btn" data-action="step-sets" data-slot="${escapeHtml(slot.slotId)}" data-dir="1">+</button>
          </div>

          <div class="stepper-row">
            <button type="button" class="stepper-btn" data-action="step-reps" data-slot="${escapeHtml(slot.slotId)}" data-dir="-1">−</button>
            <div class="stepper-center">
              <div class="stepper-value">${escapeHtml(draft.reps || 10)}</div>
              <div class="stepper-label">Reps${ex.bothSides ? ' / side' : ''}</div>
            </div>
            <button type="button" class="stepper-btn" data-action="step-reps" data-slot="${escapeHtml(slot.slotId)}" data-dir="1">+</button>
          </div>
        </div>
      </div>

      <div class="set-dots-row">
        <span class="set-dots-label">Set counter:</span>
        ${dots
          .map(
            (d) => `
          <button type="button" class="set-dot-btn ${checkedSet.has(d) ? 'checked' : ''}" data-action="toggle-dot" data-slot="${escapeHtml(slot.slotId)}" data-dot="${escapeHtml(d)}">${escapeHtml(d)}</button>
        `
          )
          .join('')}
      </div>
    `;
  } else if (ex.type === 'timed') {
    const sw = getOrCreateStopwatch(ex, draft);
    const savedSec = draft.durationSec || ex.defaults?.durationSec || 30;
    const liveSec = sw.running || sw.recordedSec !== null ? sw.getDisplaySec() : 0;
    const targetSec = sw.targetSec || savedSec;
    const dots = buildSetDots(draft.sets || 1, ex.bothSides);
    const checkedSet = ui.checkedDots[ex.id] || new Set();
    const sideBadge = ex.bothSides ? `<span>Side: <strong>${sw.currentSide === 'L' ? 'Left' : 'Right'}</strong></span>` : '<span>Isometric / Timed Hold</span>';
    const statusText = sw.running
      ? 'Screen stay-awake active...'
      : sw.recordedSec !== null
        ? `Last run: ${formatDuration(sw.recordedSec)} · Saved duration: ${formatDuration(savedSec)}`
        : `Saved duration: ${formatDuration(savedSec)} (adjust manually below)`;

    controlsHtml = `
      <div class="stopwatch-panel">
        <div class="stopwatch-top">
          ${sideBadge}
          <span>Target: <strong>${formatDuration(targetSec)}</strong></span>
        </div>
        <div class="stopwatch-clock ${sw.milestoneFired ? 'milestone-hit' : ''}" data-sw-clock="${escapeHtml(ex.id)}">${formatDuration(liveSec)}</div>
        <div class="stopwatch-status" data-sw-status="${escapeHtml(ex.id)}">
          ${statusText}
        </div>
        <div class="stopwatch-btns">
          ${
            sw.running
              ? `<button type="button" class="btn btn-danger" data-action="sw-stop" data-slot="${escapeHtml(slot.slotId)}">⏹ Stop</button>`
              : `<button type="button" class="btn btn-primary" data-action="sw-start" data-slot="${escapeHtml(slot.slotId)}">▶ Start Timer</button>`
          }
          ${
            ex.bothSides
              ? `<button type="button" class="btn btn-secondary" data-action="sw-next-side" data-slot="${escapeHtml(slot.slotId)}">⇄ Next Side (${sw.currentSide === 'L' ? 'R' : 'L'})</button>`
              : ''
          }
        </div>
        <div class="override-bar">
          <button type="button" class="override-btn" data-action="adjust-sec" data-slot="${escapeHtml(slot.slotId)}" data-delta="-5">-5s</button>
          <button type="button" class="override-btn" data-action="adjust-sec" data-slot="${escapeHtml(slot.slotId)}" data-delta="-1">-1s</button>
          <button type="button" class="override-btn" data-action="prompt-sec" data-slot="${escapeHtml(slot.slotId)}" title="Tap to type duration">${formatDuration(savedSec)}</button>
          <button type="button" class="override-btn" data-action="adjust-sec" data-slot="${escapeHtml(slot.slotId)}" data-delta="1">+1s</button>
          <button type="button" class="override-btn" data-action="adjust-sec" data-slot="${escapeHtml(slot.slotId)}" data-delta="5">+5s</button>
        </div>
      </div>

      <div class="stepper-row">
        <button type="button" class="stepper-btn" data-action="step-sets" data-slot="${escapeHtml(slot.slotId)}" data-dir="-1">−</button>
        <div class="stepper-center">
          <div class="stepper-value">${escapeHtml(draft.sets || 1)}</div>
          <div class="stepper-label">Sets${ex.bothSides ? ' (Left + Right each)' : ''}</div>
        </div>
        <button type="button" class="stepper-btn" data-action="step-sets" data-slot="${escapeHtml(slot.slotId)}" data-dir="1">+</button>
      </div>

      <div class="set-dots-row">
        <span class="set-dots-label">Set counter:</span>
        ${dots
          .map(
            (d) => `
          <button type="button" class="set-dot-btn ${checkedSet.has(d) ? 'checked' : ''}" data-action="toggle-dot" data-slot="${escapeHtml(slot.slotId)}" data-dot="${escapeHtml(d)}">${escapeHtml(d)}</button>
        `
          )
          .join('')}
      </div>
    `;
  } else if (ex.type === 'cardio') {
    const mins = Math.max(1, Math.round((draft.durationSec || 600) / 60));
    const lvlLabel = ex.levelLabel || 'Level';
    controlsHtml = `
      <div class="controls-grid">
        <div class="stepper-row">
          <button type="button" class="stepper-btn" data-action="step-cardio-min" data-slot="${escapeHtml(slot.slotId)}" data-delta="-5">-5m</button>
          <button type="button" class="stepper-btn" data-action="step-cardio-min" data-slot="${escapeHtml(slot.slotId)}" data-delta="-1">-1m</button>
          <div class="stepper-center">
            <div class="stepper-value">${mins} min</div>
            <div class="stepper-label">Duration</div>
          </div>
          <button type="button" class="stepper-btn" data-action="step-cardio-min" data-slot="${escapeHtml(slot.slotId)}" data-delta="1">+1m</button>
          <button type="button" class="stepper-btn" data-action="step-cardio-min" data-slot="${escapeHtml(slot.slotId)}" data-delta="5">+5m</button>
        </div>

        <div class="stepper-row">
          <button type="button" class="stepper-btn" data-action="step-level" data-slot="${escapeHtml(slot.slotId)}" data-dir="-1">−</button>
          <div class="stepper-center">
            <div class="stepper-value">${escapeHtml(draft.level ?? 1)}</div>
            <div class="stepper-label">${escapeHtml(lvlLabel)}</div>
          </div>
          <button type="button" class="stepper-btn" data-action="step-level" data-slot="${escapeHtml(slot.slotId)}" data-dir="1">+</button>
        </div>
      </div>
    `;
  }

  const recentLogs = getRecentExerciseLogs(appState.logs, ex.id, 3);
  const recentHtml =
    recentLogs.length > 0
      ? `<div class="recent-progression">Recent: ${recentLogs
          .map((l) => `${escapeHtml(formatShortDate(l.date))}: <strong>${escapeHtml(formatLogOneLiner(l, ex, unit))}</strong>`)
          .join(' → ')}</div>`
      : '';

  const footerHtml = slot.completedToday
    ? `
      <div class="card-footer-actions">
        <div class="saved-indicator">✓ Logged for today (auto-saves edits)</div>
        <button type="button" class="btn btn-ghost undo-btn" data-action="undo-log" data-slot="${escapeHtml(slot.slotId)}">↩ Undo</button>
      </div>
    `
    : `
      <div class="card-footer-actions">
        <button type="button" class="btn btn-success" data-action="log-done" data-slot="${escapeHtml(slot.slotId)}">✓ Done Today</button>
      </div>
    `;

  return `
    <div class="slot-body">
      <div class="diagram-cue-box">
        <button type="button" class="diagram-preview-btn" data-action="open-diagram" data-ex="${escapeHtml(ex.id)}" aria-label="Enlarge exercise diagram">
          <img src="${escapeHtml(ex.diagram || FALLBACK_DIAGRAM_URI)}" alt="${escapeHtml(ex.name)}" onerror="this.onerror=null;this.src='${FALLBACK_DIAGRAM_URI}'">
          <span class="zoom-hint">🔍 Zoom</span>
        </button>
        <div class="cue-details">
          <p class="cue-text">${escapeHtml(formatExerciseCue(ex.cue, draft))}</p>
          <p class="cue-sub">Primary: <strong>${escapeHtml(primaryLabels)}</strong>${secondaryLabels ? ` · Secondary: ${escapeHtml(secondaryLabels)}` : ''}</p>
          <div class="cue-tools">
            <button type="button" class="mini-tool-btn ${slot.priority ? 'starred' : ''}" data-action="toggle-priority" data-slot="${escapeHtml(slot.slotId)}">
              ${slot.priority ? '⭐ Priority' : '☆ Variety'}
            </button>
            ${
              ex.type === 'weight_reps'
                ? `<button type="button" class="mini-tool-btn" data-action="open-stack" data-profile="${escapeHtml(profileKey)}" data-ex="${escapeHtml(ex.id)}">${escapeHtml(stackChipText)}</button>`
                : ''
            }
          </div>
        </div>
      </div>

      <div class="last-time-bar">
        <span>Last time:</span>
        <strong>${escapeHtml(lastText)}</strong>
      </div>

      ${controlsHtml}
      ${footerHtml}
      ${recentHtml}
    </div>
  `;
}

function renderSlotCard(slot, catalog) {
  const ex = slot.activeExercise;
  const unit = catalog.settings?.unit || 'lb';
  const isExpanded = ui.expandedSlotId === slot.slotId;
  const draft = getDraftForExercise(ex);
  const displayValues = slot.completedToday ? draft : ex.initialValues;
  const summary = formatSummaryRight(ex, displayValues, unit);
  const muscleNames = slot.primaryMuscleInfos.map((m) => m.label).join(', ');

  const otherVariants = slot.variants.filter((v) => v.id !== ex.id);
  const swapBarHtml =
    canShowSwapPill(slot, isExpanded) && otherVariants.length > 0
      ? `<div class="swap-bar">
          ${otherVariants
            .map(
              (v) => `
            <button type="button" class="swap-pill" data-action="swap-variant" data-slot="${escapeHtml(slot.slotId)}" data-variant="${escapeHtml(v.id)}">
              ⇄ Swap: ${escapeHtml(v.name)}
            </button>
          `
            )
            .join('')}
        </div>`
      : '';

  const cardClasses = [
    'slot-card',
    slot.completedToday ? 'done-today' : '',
    slot.bucket === 'resting' && !slot.completedToday ? 'resting-card' : '',
    isExpanded ? 'expanded' : ''
  ]
    .filter(Boolean)
    .join(' ');

  return `
    <article class="${cardClasses}" data-slot-card="${escapeHtml(slot.slotId)}">
      <div class="slot-summary" data-action="toggle-expand" data-slot="${escapeHtml(slot.slotId)}">
        <img class="slot-thumb" src="${escapeHtml(ex.diagram || FALLBACK_DIAGRAM_URI)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='${FALLBACK_DIAGRAM_URI}'">
        <div class="slot-info">
          <div class="slot-title-row">
            <span class="slot-name">${escapeHtml(ex.name)}</span>
            ${ex.bothSides ? '<span class="badge badge-sides">L+R</span>' : ''}
          </div>
          <div class="slot-meta">
            <span>${escapeHtml(ex.equipment || '')}</span>
            <span>·</span>
            <span>${escapeHtml(muscleNames)}</span>
            ${formatFreshnessBadge(slot)}
          </div>
        </div>
        <div class="slot-stats">
          <div class="stat-primary ${summary.needsWeight ? 'needs-weight' : ''}">${escapeHtml(summary.primary)}</div>
          <div class="stat-secondary">${escapeHtml(summary.secondary)}</div>
        </div>
      </div>
      ${swapBarHtml}
      ${isExpanded ? renderExpandedBody(slot, catalog) : ''}
    </article>
  `;
}

function slotMatchesMuscleFilter(slot) {
  if (!ui.selectedMuscleFilter) return true;
  return slot.activeExercise.primaryMuscles?.includes(ui.selectedMuscleFilter);
}

function renderPhaseSlotList(slots, phaseId, catalog) {
  const priority = slots.filter((s) => s.priority);
  const variety = slots.filter((s) => !s.priority);
  const showVar = Boolean(ui.showVarietyByPhase[phaseId]);

  let html = `<div class="slots-list">${priority.map((s) => renderSlotCard(s, catalog)).join('')}</div>`;
  if (variety.length > 0) {
    html += `
      <button type="button" class="variety-toggle-btn" data-action="toggle-variety" data-phase="${escapeHtml(phaseId)}">
        ${showVar ? `▾ Hide extra variety (${variety.length})` : `+ Show extra variety exercises (${variety.length})`}
      </button>
      ${
        showVar
          ? `<div class="slots-list" style="margin-top:0.5rem">${variety.map((s) => renderSlotCard(s, catalog)).join('')}</div>`
          : ''
      }
    `;
  }
  return html;
}

function renderTodayView(routineView, catalog) {
  renderMuscleStrip(routineView, catalog);
  const container = document.getElementById('phases-container');
  if (!container) return;

  const blocks = [];

  for (const phase of routineView.phases) {
    if (ui.selectedMuscleFilter && phase.id !== 'strength') {
      continue;
    }

    if (phase.mode === 'pick_one_every_session' && phase.isPhaseSatisfied && !ui.phase1ForceOpen) {
      const doneSlot = phase.slots.find((s) => s.completedToday);
      const ex = doneSlot?.activeExercise;
      const summary = ex ? formatLogOneLiner(doneSlot.todayLog, ex) : 'Completed';
      blocks.push(`
        <section class="phase-block">
          <button type="button" class="phase-collapsed-bar" data-action="toggle-phase1">
            <span>✓ ${escapeHtml(phase.title)} — ${escapeHtml(ex?.name || 'Done')} (${escapeHtml(summary)})</span>
            <span class="phase-collapsed-action">Edit ▾</span>
          </button>
        </section>
      `);
      continue;
    }

    let innerHtml = '';

    if (phase.mode === 'freshness_auto') {
      const { fresh, done, resting, totalCount } = partitionPhaseForDisplay(phase, {
        expandedSlotId: ui.expandedSlotId,
        anchoredBucketBySlot: ui.anchoredBucketBySlot,
        anchoredOrderByBucket: ui.anchoredOrderByBucket,
        selectedMuscleFilter: ui.selectedMuscleFilter
      });

      if (fresh.length > 0) {
        innerHtml += `
          <div class="bucket-label">🟢 Focus Today · Rested Muscles (${fresh.length})</div>
          ${renderPhaseSlotList(fresh, `${phase.id}-fresh`, catalog)}
        `;
      }
      if (done.length > 0) {
        innerHtml += `
          <div class="bucket-label">✅ Logged Today (${done.length})</div>
          <div class="slots-list">${done.map((s) => renderSlotCard(s, catalog)).join('')}</div>
        `;
      }
      if (resting.length > 0) {
        innerHtml += `
          <div class="bucket-label">🌙 Recently Hit · Resting (${resting.length})</div>
          ${renderPhaseSlotList(resting, `${phase.id}-resting`, catalog)}
        `;
      }
      if (totalCount === 0) {
        innerHtml += `<div class="empty-state">No exercises match this muscle filter.</div>`;
      }
    } else {
      innerHtml = renderPhaseSlotList(phase.slots, phase.id, catalog);
    }

    const collapseChip =
      phase.mode === 'pick_one_every_session' && phase.isPhaseSatisfied
        ? `<button type="button" class="mini-tool-btn" data-action="toggle-phase1">Collapse ▴</button>`
        : '';

    blocks.push(`
      <section class="phase-block">
        <div class="phase-header">
          <div>
            <h2 class="phase-title">${escapeHtml(phase.title)}</h2>
            <p class="phase-subtitle">${escapeHtml(phase.subtitle || '')}</p>
          </div>
          ${collapseChip}
        </div>
        ${innerHtml}
      </section>
    `);
  }

  container.innerHTML = blocks.join('');
}

function renderLogView(catalog) {
  const todayDate = getLocalTodayYmd();
  const strip = buildConsistencyStrip(appState.logs, todayDate, 28);
  const trainedDays = strip.filter((d) => d.trained).length;
  const sessions = groupLogsByDate(appState.logs, catalog);
  const unit = catalog.settings?.unit || 'lb';

  const cardEl = document.getElementById('consistency-card');
  if (cardEl) {
    cardEl.innerHTML = `
      <div class="consistency-header">
        <h2 class="consistency-title">Last 28 Days Consistency</h2>
        <span class="consistency-sub">${trainedDays} workout day${trainedDays === 1 ? '' : 's'} · ${appState.logs.length} total logs</span>
      </div>
      <div class="consistency-grid">
        ${strip
          .map(
            (d) => `
          <div class="day-cell ${d.trained ? 'trained' : ''} ${d.date === todayDate ? 'today' : ''}" title="${escapeHtml(d.date)}: ${d.count} logged"></div>
        `
          )
          .join('')}
      </div>
    `;
  }

  const listEl = document.getElementById('history-list');
  if (!listEl) return;

  if (sessions.length === 0) {
    listEl.innerHTML = `<div class="empty-state">No logged workouts yet. Tap any exercise on <strong>Today</strong> to start tracking!</div>`;
    return;
  }

  listEl.innerHTML = sessions
    .map(
      (session) => `
      <article class="session-card">
        <div class="session-date-header">
          <span class="session-date-title">${escapeHtml(formatLongDate(session.date))}</span>
          <span class="session-count">${session.entries.length} exercise${session.entries.length === 1 ? '' : 's'}</span>
        </div>
        ${session.entries
          .map(
            (entry) => `
          <div class="session-entry-row">
            <span class="session-entry-name">${escapeHtml(entry.exerciseName)}</span>
            <span class="session-entry-right">
              <span>${escapeHtml(formatLogOneLiner(entry, entry, unit))}</span>
              <button type="button" class="del-log-btn" data-action="delete-history-log" data-log-id="${escapeHtml(entry.id)}" title="Delete entry">✕</button>
            </span>
          </div>
        `
          )
          .join('')}
      </article>
    `
    )
    .join('');
}

function renderAll() {
  const catalog = getCatalog();
  const todayDate = getLocalTodayYmd();
  const routineView = buildRoutineView(catalog, appState, todayDate);

  renderHeader(routineView, catalog);

  const todayPanel = document.getElementById('view-today');
  const logPanel = document.getElementById('view-log');
  document.getElementById('tab-today')?.classList.toggle('active', ui.activeTab === 'today');
  document.getElementById('tab-log')?.classList.toggle('active', ui.activeTab === 'log');
  todayPanel?.classList.toggle('hidden', ui.activeTab !== 'today');
  logPanel?.classList.toggle('hidden', ui.activeTab !== 'log');

  if (ui.activeTab === 'today') {
    renderTodayView(routineView, catalog);
  } else {
    renderLogView(catalog);
  }
}

function findSlot(slotId) {
  const catalog = getCatalog();
  const view = buildRoutineView(catalog, appState, getLocalTodayYmd());
  for (const p of view.phases) {
    const found = p.slots.find((s) => s.slotId === slotId);
    if (found) return { slot: found, catalog };
  }
  return { slot: null, catalog };
}

function downloadJsonFile(filename, content) {
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

async function shareOrDownloadBackup(preferShare = true) {
  const nowIso = new Date().toISOString();
  const todayYmd = getLocalTodayYmd();
  const filename = `gym-tracker-backup-${todayYmd}.json`;
  const json = serializeBackup(appState, nowIso);

  if (preferShare && navigator.canShare && typeof File !== 'undefined') {
    try {
      const file = new File([json], filename, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'Gym Tracker Backup',
          text: `Gym Tracker backup (${todayYmd})`,
          files: [file]
        });
        persistState({ ...appState, lastBackupAt: nowIso });
        renderAll();
        updateBackupModalStatus();
        showToast('Backup shared!');
        return;
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return;
      }
    }
  }

  downloadJsonFile(filename, json);
  persistState({ ...appState, lastBackupAt: nowIso });
  renderAll();
  updateBackupModalStatus();
  showToast('Backup JSON downloaded');
}

function exportMergedCatalogJson() {
  const base = JSON.parse(JSON.stringify(getCatalog()));
  base.equipmentProfiles = base.equipmentProfiles || {};
  for (const [key, weights] of Object.entries(appState.equipmentOverrides || {})) {
    if (base.equipmentProfiles[key]) {
      base.equipmentProfiles[key].availableWeights = weights;
    } else {
      const ex = base.exercises.find((e) => e.id === key);
      if (ex) ex.availableWeights = weights;
    }
  }
  for (const [slotId, isPrio] of Object.entries(appState.priorityOverrides || {})) {
    const ex = base.exercises.find((e) => e.id === slotId);
    if (ex) ex.priority = Boolean(isPrio);
  }
  for (const [exId, sec] of Object.entries(appState.targetOverrides || {})) {
    const ex = base.exercises.find((e) => e.id === exId);
    if (ex && ex.defaults) ex.defaults.durationSec = sec;
  }
  downloadJsonFile(`gym-tracker-catalog-${getLocalTodayYmd()}.json`, JSON.stringify(base, null, 2));
  showToast('Catalog JSON exported');
}

function openDiagramModal(exerciseId) {
  const catalog = getCatalog();
  const ex = catalog.exercises.find((e) => e.id === exerciseId);
  if (!ex) return;
  const activeValues = ui.drafts[ex.id] || {
    ...(ex.defaults || {}),
    durationSec:
      ex.type === 'timed'
        ? (appState.targetOverrides?.[ex.id] ?? ex.defaults?.durationSec)
        : ex.defaults?.durationSec
  };
  document.getElementById('diagram-modal-title').textContent = ex.name;
  const img = document.getElementById('diagram-modal-img');
  img.src = ex.diagram || FALLBACK_DIAGRAM_URI;
  img.alt = ex.name;
  img.onerror = () => {
    img.src = FALLBACK_DIAGRAM_URI;
  };
  document.getElementById('diagram-modal-cue').textContent = formatExerciseCue(ex.cue, activeValues);
  const pLabels = (ex.primaryMuscles || []).map((m) => catalog.muscles[m]?.label || m).join(', ');
  const sLabels = (ex.secondaryMuscles || []).map((m) => catalog.muscles[m]?.label || m).join(', ');
  document.getElementById('diagram-modal-muscles').textContent =
    `Primary: ${pLabels}` + (sLabels ? ` · Secondary: ${sLabels}` : '');
  document.getElementById('diagram-modal').classList.remove('hidden');
}

function openStackModal(profileKey, exerciseId) {
  const catalog = getCatalog();
  const ex = catalog.exercises.find((e) => e.id === exerciseId);
  if (!ex) return;
  const profile = ex.equipmentProfile ? catalog.equipmentProfiles?.[ex.equipmentProfile] : null;
  const currentWeights = resolveAvailableWeights(ex, catalog.equipmentProfiles, appState.equipmentOverrides);

  const sharedNames = ex.equipmentProfile
    ? catalog.exercises.filter((e) => e.equipmentProfile === ex.equipmentProfile).map((e) => e.name)
    : [ex.name];

  ui.stackModalContext = { key: profileKey };
  document.getElementById('stack-modal-title').textContent = profile
    ? `Calibrate ${profile.label}`
    : `Increments: ${ex.name}`;
  document.getElementById('stack-modal-desc').textContent =
    `Used by: ${sharedNames.join(', ')}. +/- buttons will snap directly to these weights.`;
  document.getElementById('stack-weights-input').value = currentWeights ? currentWeights.join(', ') : '';
  document.getElementById('stack-modal').classList.remove('hidden');
}

function updateBackupModalStatus() {
  const el = document.getElementById('backup-status-text');
  if (!el) return;
  const distinctDays = new Set(appState.logs.map((l) => l.date)).size;
  const last = appState.lastBackupAt
    ? new Date(appState.lastBackupAt).toLocaleString()
    : 'Never backed up yet';
  el.textContent = `${appState.logs.length} logged exercises across ${distinctDays} workout days · Last backup: ${last}`;
}

function updateSyncModalFields(populateInputs = true) {
  if (populateInputs) {
    const enabledEl = document.getElementById('sync-enabled');
    const urlEl = document.getElementById('sync-url');
    const tokenEl = document.getElementById('sync-token');
    if (enabledEl) enabledEl.checked = Boolean(syncConfig.enabled);
    if (urlEl) urlEl.value = syncConfig.url || '';
    if (tokenEl) tokenEl.value = syncConfig.token || '';
  }

  const statusEl = document.getElementById('sync-status-text');
  if (!statusEl) return;
  statusEl.className = 'sync-status-line';

  if (syncInFlight) {
    statusEl.textContent = 'Syncing with server...';
    statusEl.classList.add('sync-pending');
    return;
  }

  if (!isSyncConfigured(syncConfig)) {
    statusEl.textContent = syncConfig.enabled
      ? 'Enter a valid https:// URL and secret token to activate.'
      : 'Auto-sync is off.';
    return;
  }

  const lastText = syncConfig.lastSyncedAt
    ? new Date(syncConfig.lastSyncedAt).toLocaleString()
    : 'Never synced yet';

  if (syncConfig.lastSyncError) {
    statusEl.textContent = `Pending retry (${syncConfig.lastSyncError}) · Last synced: ${lastText}`;
    statusEl.classList.add('sync-error');
  } else if (syncConfig.pendingSync) {
    statusEl.textContent = `Changes queued to sync when connected · Last synced: ${lastText}`;
    statusEl.classList.add('sync-pending');
  } else {
    statusEl.textContent = `✓ Synced · Last synced: ${lastText}`;
    statusEl.classList.add('sync-ok');
  }
}

function showImportPreview(res, sourceLabel = 'backup') {
  const box = document.getElementById('import-preview-box');
  if (!box) return;
  if (!res.valid) {
    box.innerHTML = `<strong style="color:var(--danger)">Invalid ${escapeHtml(sourceLabel)}:</strong> ${escapeHtml(res.errors.join(' '))}`;
    box.classList.remove('hidden');
    return;
  }
  ui.pendingImportState = res.state;
  box.innerHTML = `
    <p style="margin:0 0 0.55rem">Found <strong>${res.summary.logCount}</strong> logged sets across <strong>${res.summary.distinctDays}</strong> workout days (${escapeHtml(sourceLabel)}).</p>
    <div class="modal-actions">
      <button type="button" class="btn btn-primary" id="btn-confirm-merge">Merge (Recommended)</button>
      <button type="button" class="btn btn-ghost" id="btn-confirm-replace">Replace All</button>
    </div>
  `;
  box.classList.remove('hidden');

  document.getElementById('btn-confirm-merge')?.addEventListener('click', () => {
    persistState(importBackupState(appState, ui.pendingImportState, 'merge'));
    ui.pendingImportState = null;
    box.classList.add('hidden');
    updateBackupModalStatus();
    renderAll();
    showToast('Backup merged successfully!');
  });

  document.getElementById('btn-confirm-replace')?.addEventListener('click', () => {
    if (!window.confirm('Replace all existing logs on this phone with this backup?')) return;
    persistState(importBackupState(appState, ui.pendingImportState, 'replace'));
    ui.pendingImportState = null;
    box.classList.add('hidden');
    updateBackupModalStatus();
    renderAll();
    showToast('State replaced from backup!');
  });
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const tabBtn = event.target.closest('[data-tab]');
    if (tabBtn) {
      ui.activeTab = tabBtn.dataset.tab;
      renderAll();
      return;
    }

    const filterBtn = event.target.closest('[data-muscle-filter]');
    if (filterBtn) {
      const m = filterBtn.dataset.muscleFilter || null;
      ui.selectedMuscleFilter = ui.selectedMuscleFilter === m ? null : m;
      renderAll();
      return;
    }

    const closeBtn = event.target.closest('[data-close-modal]');
    if (closeBtn) {
      document.getElementById(closeBtn.dataset.closeModal)?.classList.add('hidden');
      return;
    }

    if (event.target.classList.contains('modal-backdrop')) {
      event.target.classList.add('hidden');
      return;
    }

    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'quick-backup') {
      shareOrDownloadBackup(true);
      return;
    }

    if (action === 'toggle-phase1') {
      ui.phase1ForceOpen = !ui.phase1ForceOpen;
      renderAll();
      return;
    }

    if (action === 'toggle-variety') {
      const phaseKey = actionEl.dataset.phase;
      ui.showVarietyByPhase[phaseKey] = !ui.showVarietyByPhase[phaseKey];
      renderAll();
      return;
    }

    if (action === 'toggle-expand') {
      const slotId = actionEl.dataset.slot;
      if (ui.expandedSlotId === slotId) {
        delete ui.anchoredBucketBySlot[slotId];
        ui.anchoredOrderByBucket = {};
        ui.expandedSlotId = null;
      } else {
        ui.anchoredBucketBySlot = {};
        ui.anchoredOrderByBucket = {};
        const { slot, catalog } = findSlot(slotId);
        if (slot) {
          ui.anchoredBucketBySlot[slotId] = slot.bucket;
          const view = buildRoutineView(catalog, appState, getLocalTodayYmd());
          const phase = view.phases.find((p) => p.id === slot.phase);
          if (phase && phase.mode === 'freshness_auto') {
            const snap = partitionPhaseForDisplay(phase, {
              selectedMuscleFilter: ui.selectedMuscleFilter
            });
            ui.anchoredOrderByBucket = {
              fresh: snap.fresh.map((s) => s.slotId),
              resting: snap.resting.map((s) => s.slotId)
            };
          }
        }
        ui.expandedSlotId = slotId;
      }
      renderAll();
      return;
    }

    if (action === 'swap-variant') {
      event.stopPropagation();
      const slotId = actionEl.dataset.slot;
      const variantId = actionEl.dataset.variant;
      const { slot } = findSlot(slotId);
      if (!slot) return;

      const targetVariant = slot.variants.find((v) => v.id === variantId);
      const res = applyVariantSwap(
        appState,
        slot,
        variantId,
        getLocalTodayYmd(),
        (s) =>
          window.confirm(
            `You already logged ${s.activeExercise.name} today. Switch to ${targetVariant?.name || 'this variant'} and clear today's log?`
          )
      );
      if (!res.swapped) return;

      persistState(res.state);
      if (res.clearedLog) {
        delete ui.checkedDots[slot.activeExercise.id];
        showToast('Swapped variant (cleared previous log for slot)');
      }
      feedback.hapticTap();
      renderAll();
      return;
    }

    if (action === 'open-diagram') {
      openDiagramModal(actionEl.dataset.ex);
      return;
    }

    if (action === 'open-stack') {
      openStackModal(actionEl.dataset.profile, actionEl.dataset.ex);
      return;
    }

    if (action === 'toggle-priority') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      persistState(togglePriorityOverride(appState, slot.slotId, slot.priority));
      feedback.hapticTap();
      renderAll();
      return;
    }

    if (action === 'step-weight') {
      const { slot, catalog } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      draft.weightLb = stepWeight(
        draft.weightLb,
        Number(actionEl.dataset.dir),
        ex,
        catalog.equipmentProfiles,
        appState.equipmentOverrides
      );
      feedback.hapticTap();
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'prompt-weight') {
      const { slot, catalog } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      const unit = catalog.settings?.unit || 'lb';
      const raw = window.prompt(
        `Enter weight in ${unit}${ex.perSideWeight ? ' (per hand)' : ''} — enter 0 for Bodyweight:`,
        draft.weightLb ?? ''
      );
      if (raw === null || !raw.trim()) return;
      const num = Number(raw.trim());
      if (!Number.isFinite(num) || num < 0) {
        showToast('Please enter a valid non-negative number');
        return;
      }
      draft.weightLb = Math.round(num * 100) / 100;
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'step-sets') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      draft.sets = Math.max(1, (Number(draft.sets) || 1) + Number(actionEl.dataset.dir));
      feedback.hapticTap();
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'step-reps') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      draft.reps = Math.max(1, (Number(draft.reps) || 1) + Number(actionEl.dataset.dir));
      feedback.hapticTap();
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'step-cardio-min') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      const curMin = Math.max(1, Math.round((draft.durationSec || 600) / 60));
      const nextMin = Math.max(1, curMin + Number(actionEl.dataset.delta));
      draft.durationSec = nextMin * 60;
      feedback.hapticTap();
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'step-level') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      draft.level = Math.max(1, (Number(draft.level) || 1) + Number(actionEl.dataset.dir));
      feedback.hapticTap();
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'toggle-dot') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const dot = actionEl.dataset.dot;
      if (!ui.checkedDots[ex.id]) ui.checkedDots[ex.id] = new Set();
      if (ui.checkedDots[ex.id].has(dot)) {
        ui.checkedDots[ex.id].delete(dot);
      } else {
        ui.checkedDots[ex.id].add(dot);
        autoLogExercise(slot, ex, getDraftForExercise(ex));
      }
      feedback.hapticTap();
      renderAll();
      return;
    }

    if (action === 'sw-start') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      feedback.ensureContext();
      wakeLock.acquire();
      const sw = getOrCreateStopwatch(ex, draft);
      sw.start();
      syncStopwatchLoop();
      feedback.hapticTap(20);
      renderAll();
      return;
    }

    if (action === 'sw-stop') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      const sw = getOrCreateStopwatch(ex, draft);
      const elapsed = sw.stop();
      draft.durationSec = resolveDurationOnTimerStop(
        draft.durationSec,
        elapsed,
        ex.defaults?.durationSec || 30
      );
      syncStopwatchLoop();
      autoLogExercise(slot, ex, draft);
      feedback.hapticTap(25);
      renderAll();
      return;
    }

    if (action === 'sw-next-side') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      feedback.ensureContext();
      wakeLock.acquire();
      const sw = getOrCreateStopwatch(ex, draft);
      if (sw.running) {
        const elapsed = sw.stop();
        draft.durationSec = resolveDurationOnTimerStop(
          draft.durationSec,
          elapsed,
          ex.defaults?.durationSec || 30
        );
        autoLogExercise(slot, ex, draft);
      }
      sw.nextSide({ autoStart: true });
      syncStopwatchLoop();
      feedback.hapticTap(20);
      renderAll();
      return;
    }

    if (action === 'adjust-sec') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      const delta = Number(actionEl.dataset.delta);
      draft.durationSec = adjustDurationSec(draft.durationSec || ex.defaults?.durationSec || 30, delta);
      persistState(setTargetDurationOverride(appState, ex.id, draft.durationSec));
      const sw = getOrCreateStopwatch(ex, draft);
      sw.targetSec = draft.durationSec;
      feedback.hapticTap();
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'prompt-sec') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      const raw = window.prompt('Enter target hold duration in seconds:', draft.durationSec || 30);
      if (raw === null || !raw.trim()) return;
      const sec = Math.round(Number(raw.trim()));
      if (!Number.isFinite(sec) || sec < 1) {
        showToast('Enter seconds >= 1');
        return;
      }
      draft.durationSec = sec;
      persistState(setTargetDurationOverride(appState, ex.id, sec));
      const sw = ui.stopwatches[ex.id];
      if (sw) sw.targetSec = sec;
      autoLogExercise(slot, ex, draft);
      renderAll();
      return;
    }

    if (action === 'log-done') {
      const { slot, catalog } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      const draft = getDraftForExercise(ex);
      if (ex.type === 'weight_reps' && (draft.weightLb === null || draft.weightLb === undefined)) {
        draft.weightLb = stepWeight(null, 1, ex, catalog.equipmentProfiles, appState.equipmentOverrides);
      }
      autoLogExercise(slot, ex, draft);
      feedback.hapticTap(20);
      showToast(`Logged ${ex.name}`);
      renderAll();
      return;
    }

    if (action === 'undo-log') {
      const { slot } = findSlot(actionEl.dataset.slot);
      if (!slot) return;
      const ex = slot.activeExercise;
      delete ui.checkedDots[ex.id];
      delete ui.anchoredBucketBySlot[slot.slotId];
      persistState(undoTodayLog(appState, getLocalTodayYmd(), ex.id));
      showToast(`Removed today's ${ex.name} log`);
      renderAll();
      return;
    }

    if (action === 'delete-history-log') {
      const logId = actionEl.dataset.logId;
      if (window.confirm('Delete this logged exercise entry?')) {
        persistState(deleteLogById(appState, logId));
        renderAll();
      }
    }
  });

  document.getElementById('btn-mute')?.addEventListener('click', () => {
    const muted = feedback.toggleMute();
    const btn = document.getElementById('btn-mute');
    if (btn) btn.innerHTML = muted ? ICON_SOUND_OFF : ICON_SOUND_ON;
    showToast(muted ? 'Sound & vibration muted' : 'Sound & vibration enabled');
  });

  document.getElementById('btn-data')?.addEventListener('click', () => {
    updateBackupModalStatus();
    updateSyncModalFields(true);
    document.getElementById('import-preview-box')?.classList.add('hidden');
    document.getElementById('data-modal')?.classList.remove('hidden');
  });

  document.getElementById('btn-sync-save')?.addEventListener('click', async () => {
    const enabled = Boolean(document.getElementById('sync-enabled')?.checked);
    const url = (document.getElementById('sync-url')?.value || '').trim();
    const token = (document.getElementById('sync-token')?.value || '').trim();
    syncConfig = {
      ...syncConfig,
      enabled,
      url,
      token,
      nextRetryAfter: null,
      lastSyncError: null
    };
    saveSyncConfig(syncConfig);
    updateSyncModalFields(false);

    if (!enabled) {
      showToast('Auto-sync disabled');
      return;
    }
    if (!isSyncConfigured(syncConfig)) {
      showToast('Enter a valid https:// URL and secret token');
      return;
    }
    await runSyncPush({ manual: true });
  });

  document.getElementById('btn-sync-pull')?.addEventListener('click', async () => {
    const enabled = Boolean(document.getElementById('sync-enabled')?.checked);
    const url = (document.getElementById('sync-url')?.value || '').trim();
    const token = (document.getElementById('sync-token')?.value || '').trim();
    const candidate = { ...syncConfig, enabled: true, url, token };
    if (!isSyncConfigured(candidate)) {
      showToast('Enter your Sync Endpoint URL and Secret Token first');
      return;
    }
    syncConfig = { ...syncConfig, enabled, url, token };
    saveSyncConfig(syncConfig);
    showToast('Fetching backup from server...');
    const res = await pullSyncBackup(candidate);
    if (!res.ok) {
      showToast(res.error || 'Failed to fetch remote backup');
      return;
    }
    showImportPreview({ valid: true, state: res.state, summary: res.summary }, 'server backup');
    document.getElementById('import-preview-box')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });

  document.getElementById('btn-stack-save')?.addEventListener('click', () => {
    if (!ui.stackModalContext) return;
    const raw = document.getElementById('stack-weights-input').value;
    const parsed = parseWeightsList(raw);
    persistState(setEquipmentOverride(appState, ui.stackModalContext.key, parsed));
    document.getElementById('stack-modal').classList.add('hidden');
    showToast(parsed.length ? `Saved ${parsed.length} stack weights` : 'Reverted to step increments');
    renderAll();
  });

  document.getElementById('btn-stack-reset')?.addEventListener('click', () => {
    if (!ui.stackModalContext) return;
    persistState(setEquipmentOverride(appState, ui.stackModalContext.key, null));
    document.getElementById('stack-modal').classList.add('hidden');
    showToast('Reset to catalog default weights');
    renderAll();
  });

  document.getElementById('btn-export-backup')?.addEventListener('click', () => shareOrDownloadBackup(true));
  document.getElementById('btn-download-backup')?.addEventListener('click', () => shareOrDownloadBackup(false));

  document.getElementById('input-import-backup')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const res = parseAndValidateBackup(text);
    showImportPreview(res, 'backup file');
  });

  document.getElementById('btn-export-catalog')?.addEventListener('click', exportMergedCatalogJson);

  document.getElementById('input-import-catalog')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const obj = JSON.parse(await file.text());
      const check = validateCatalog(obj);
      if (!check.valid) {
        showToast(`Invalid catalog: ${check.errors[0]}`);
        return;
      }
      persistState({ ...appState, customCatalog: obj });
      ui.drafts = {};
      renderAll();
      showToast(`Loaded custom catalog (${obj.exercises.length} exercises)`);
    } catch (err) {
      showToast(`Catalog JSON error: ${err.message}`);
    }
  });

  document.getElementById('btn-reset-catalog')?.addEventListener('click', () => {
    if (!window.confirm('Reset exercise catalog & overrides to built-in defaults? (Your workout logs are kept safe.)')) {
      return;
    }
    persistState({
      ...appState,
      customCatalog: null,
      equipmentOverrides: {},
      priorityOverrides: {},
      targetOverrides: {}
    });
    ui.drafts = {};
    renderAll();
    showToast('Catalog reset to built-in default');
  });
}

async function registerOfflinePwa() {
  if (navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }
  if (!('serviceWorker' in navigator)) return;

  const isDevPort = location.port === '3090' || location.hostname === '192.168.0.104';
  if (isDevPort) {
    // Ensure live zero-build dev server never serves stale Service Worker caches
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const r of regs) await r.unregister();
    return;
  }

  if (location.protocol === 'https:' || location.hostname === 'localhost') {
    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
    navigator.serviceWorker
      .register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            reg.update().catch(() => {});
          }
        });
      })
      .catch((err) => {
        console.warn('SW registration skipped:', err);
      });
  }
}

function renderBuildFooter() {
  const footer = document.getElementById('build-footer');
  if (!footer) return;
  const iso = footer.dataset.buildTs || '';
  if (!iso || iso.includes('__BUILD_')) {
    footer.textContent = 'dev build';
    return;
  }
  const dt = new Date(iso);
  if (!Number.isNaN(dt.getTime())) {
    footer.textContent = `build ${dt.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    })}`;
  }
}

function bindAutoSyncLifecycle() {
  const flushOnNetworkChange = () => {
    if (!isSyncConfigured(syncConfig) || !syncConfig.pendingSync) return;
    syncConfig = clearSyncBackoff(syncConfig);
    saveSyncConfig(syncConfig);
    runSyncPush({ manual: false });
  };

  window.addEventListener('online', flushOnNetworkChange);
  navigator.connection?.addEventListener?.('change', flushOnNetworkChange);

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      runSyncPush({ manual: false });
    }
  });
}

async function initApp() {
  renderBuildFooter();
  wakeLock.init();
  bindEvents();
  bindAutoSyncLifecycle();
  registerOfflinePwa();

  try {
    const res = await fetch('./catalog.json', { cache: 'no-cache' });
    defaultCatalog = await res.json();
  } catch (err) {
    console.error('Failed to load catalog.json:', err);
    document.getElementById('phases-container').innerHTML =
      `<div class="empty-state">Failed to load catalog.json. Please refresh.</div>`;
    return;
  }

  renderAll();
  runSyncPush({ manual: false });
}

initApp();
