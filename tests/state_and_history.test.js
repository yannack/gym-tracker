import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

const catalog = JSON.parse(
  fs.readFileSync(new URL('./fixtures/sample_catalog.json', import.meta.url), 'utf8')
);

test('getLastPerformance preserves baseline strictly before todayDate even after editing today weight', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-12', 'incline-db-row', { weightLb: 15, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-16', 'incline-db-row', { weightLb: 20, sets: 3, reps: 10 });
  // Update today's entry again in place
  state = upsertTodayLog(state, '2026-12-16', 'incline-db-row', { weightLb: 25, sets: 3, reps: 10 });

  assert.equal(state.logs.filter((l) => l.date === '2026-12-16').length, 1);
  assert.equal(getTodayLog(state.logs, 'incline-db-row', '2026-12-16').weightLb, 25);
  assert.equal(getLastPerformance(state.logs, 'incline-db-row', '2026-12-16').weightLb, 15);

  // Undo today's log removes only today's entry
  state = undoTodayLog(state, '2026-12-16', 'incline-db-row');
  assert.equal(getTodayLog(state.logs, 'incline-db-row', '2026-12-16'), null);
  assert.equal(getLastPerformance(state.logs, 'incline-db-row', '2026-12-16').weightLb, 15);
});

test('getRecentExerciseLogs, groupLogsByDate, and buildConsistencyStrip format workout log views', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-01', 'db-bench-press', { weightLb: 15, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-05', 'db-bench-press', { weightLb: 17.5, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-10', 'db-bench-press', { weightLb: 20, sets: 3, reps: 10 });
  state = upsertTodayLog(state, '2026-12-16', 'db-bench-press', { weightLb: 20, sets: 3, reps: 12 });
  state = upsertTodayLog(state, '2026-12-16', 'superman', { weightLb: 0, sets: 3, durationSec: 15 });

  // Last 3 logs ordered chronologically for left-to-right progression line
  const recent = getRecentExerciseLogs(state.logs, 'db-bench-press', 3);
  assert.deepEqual(
    recent.map((r) => r.date),
    ['2026-12-05', '2026-12-10', '2026-12-16']
  );

  // Sessions grouped newest date first with enriched names
  const sessions = groupLogsByDate(state.logs, catalog);
  assert.equal(sessions[0].date, '2026-12-16');
  assert.equal(sessions[0].entries.length, 2);
  assert.ok(sessions[0].entries.some((e) => e.exerciseName === 'Dumbbell Bench Press'));

  // 28-day consistency strip ending on todayDate
  const strip = buildConsistencyStrip(state.logs, '2026-12-16', 28);
  assert.equal(strip.length, 28);
  assert.equal(strip[27].date, '2026-12-16');
  assert.equal(strip[27].trained, true);
  assert.equal(strip[27].count, 2);
  assert.equal(strip[26].trained, false);
});

test('shouldRemindBackup triggers after >= 5 workout sessions or >= 14 days with new logs', () => {
  const settings = { backupReminderSessions: 5, backupReminderDays: 14 };
  let state = createInitialState();
  assert.equal(shouldRemindBackup(state, settings, '2026-12-16T18:00:00Z').remind, false);

  const days = ['2026-12-08', '2026-12-10', '2026-12-12', '2026-12-14', '2026-12-16'];
  for (const d of days) {
    state = upsertTodayLog(state, d, 'superman', { sets: 3, durationSec: 15 }, `${d}T18:00:00Z`);
  }
  const bySessions = shouldRemindBackup(state, settings, '2026-12-16T19:00:00Z');
  assert.equal(bySessions.remind, true);
  assert.equal(bySessions.reason, 'sessions');

  // Mark backed up after Dec 16 workout -> 15 days later with ZERO new logs should NOT nag
  state = { ...state, lastBackupAt: '2026-12-16T20:00:00Z' };
  assert.equal(shouldRemindBackup(state, settings, '2026-12-31T21:00:00Z').remind, false);

  // Logging 1 new workout after backup + >= 14 days elapsed -> reminds by days
  state = upsertTodayLog(state, '2026-12-20', 'superman', { sets: 3, durationSec: 15 }, '2026-12-20T18:00:00Z');
  const byDays = shouldRemindBackup(state, settings, '2026-12-31T21:00:00Z');
  assert.equal(byDays.remind, true);
  assert.equal(byDays.reason, 'days');
});
