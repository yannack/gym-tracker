import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialState,
  getLastPerformance,
  getTodayLog,
  upsertTodayLog,
  undoTodayLog,
  shouldRemindBackup
} from '../src/js/state.js';
import {
  getRecentExerciseLogs,
  groupLogsByDate,
  buildConsistencyStrip
} from '../src/js/history.js';
import { createSyntheticCatalog } from './fixtures/synthetic_catalog.js';

const catalog = createSyntheticCatalog();

test('getLastPerformance preserves baseline strictly before todayDate even after editing or undoing today', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-12', 'ex-pull', { weightLb: 55, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-16', 'ex-pull', { weightLb: 70, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-16', 'ex-pull', { weightLb: 85, sets: 3, reps: 10 });

  assert.equal(state.logs.filter((l) => l.date === '2026-12-16').length, 1);
  assert.equal(getTodayLog(state.logs, 'ex-pull', '2026-12-16').weightLb, 85);
  assert.equal(getLastPerformance(state.logs, 'ex-pull', '2026-12-16').weightLb, 55);

  state = undoTodayLog(state, '2026-12-16', 'ex-pull');
  assert.equal(getTodayLog(state.logs, 'ex-pull', '2026-12-16'), null);
  assert.equal(getLastPerformance(state.logs, 'ex-pull', '2026-12-16').weightLb, 55);
});

test('getRecentExerciseLogs, groupLogsByDate, and buildConsistencyStrip format workout history', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-01', 'ex-push', { weightLb: 15, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-05', 'ex-push', { weightLb: 20, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-10', 'ex-push', { weightLb: 25, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-16', 'ex-push', { weightLb: 25, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-16', 'ex-daily-timed', { weightLb: 0, sets: 3, durationSec: 15 });

  assert.deepEqual(
    getRecentExerciseLogs(state.logs, 'ex-push', 3).map((r) => r.date),
    ['2026-12-05', '2026-12-10', '2026-12-16']
  );

  const sessions = groupLogsByDate(state.logs, catalog);
  assert.equal(sessions[0].date, '2026-12-16');
  assert.equal(sessions[0].entries.length, 2);
  assert.ok(sessions[0].entries.some((e) => e.exerciseName === 'Push Exercise'));

  const strip = buildConsistencyStrip(state.logs, '2026-12-16', 28);
  assert.equal(strip.length, 28);
  assert.equal(strip[27].date, '2026-12-16');
  assert.equal(strip[27].trained, true);
  assert.equal(strip[27].count, 2);
  assert.equal(strip[26].trained, false);
});

test('shouldRemindBackup triggers after >= 5 sessions or >= 14 days with new logs', () => {
  const settings = { backupReminderSessions: 5, backupReminderDays: 14 };
  let state = createInitialState();
  assert.equal(shouldRemindBackup(state, settings, '2026-12-16T18:00:00Z').remind, false);

  for (const d of ['2026-12-08', '2026-12-10', '2026-12-12', '2026-12-14', '2026-12-16']) {
    state = upsertTodayLog(state, d, 'ex-daily-timed', { sets: 3, durationSec: 15 }, `${d}T18:00:00Z`);
  }
  assert.equal(shouldRemindBackup(state, settings, '2026-12-16T19:00:00Z').reason, 'sessions');

  state = { ...state, lastBackupAt: '2026-12-16T20:00:00Z' };
  assert.equal(shouldRemindBackup(state, settings, '2026-12-31T21:00:00Z').remind, false);

  state = upsertTodayLog(state, '2026-12-20', 'ex-daily-timed', { sets: 3, durationSec: 15 }, '2026-12-20T18:00:00Z');
  assert.equal(shouldRemindBackup(state, settings, '2026-12-31T21:00:00Z').reason, 'days');
});
