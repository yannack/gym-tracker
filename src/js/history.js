/**
 * Workout log grouping, 28-day consistency strip, and per-exercise mini-progression.
 */

import { parseUtcYmd } from './freshness.js';

export function formatUtcYmd(utcMs) {
  const dt = new Date(utcMs);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getRecentExerciseLogs(logs = [], exerciseId, limit = 3) {
  const matching = logs
    .filter((l) => l.exerciseId === exerciseId && l.date)
    .sort((a, b) => (a.date === b.date ? (a.updatedAt || '').localeCompare(b.updatedAt || '') : a.date.localeCompare(b.date)));

  return matching.slice(-limit);
}

export function groupLogsByDate(logs = [], catalog = null) {
  const exById = new Map((catalog?.exercises || []).map((ex) => [ex.id, ex]));
  const byDate = new Map();

  for (const log of logs) {
    if (!log || !log.date) continue;
    const ex = exById.get(log.exerciseId);
    const enriched = {
      ...log,
      exerciseName: ex?.name || log.exerciseId,
      phase: ex?.phase || 'strength',
      type: ex?.type || 'weight_reps',
      perSideWeight: Boolean(ex?.perSideWeight),
      bothSides: Boolean(ex?.bothSides),
      levelLabel: ex?.levelLabel || 'Level'
    };
    if (!byDate.has(log.date)) {
      byDate.set(log.date, []);
    }
    byDate.get(log.date).push(enriched);
  }

  return Array.from(byDate.entries())
    .sort((a, b) => b[0].localeCompare(a[0]))
    .map(([date, entries]) => ({
      date,
      entries: entries.sort((a, b) => (a.updatedAt || '').localeCompare(b.updatedAt || ''))
    }));
}

export function buildConsistencyStrip(logs = [], todayDate, numDays = 28) {
  const countsByDate = new Map();
  for (const log of logs) {
    if (!log?.date) continue;
    countsByDate.set(log.date, (countsByDate.get(log.date) || 0) + 1);
  }

  const endUtc = parseUtcYmd(todayDate);
  const msPerDay = 86_400_000;
  const strip = [];

  for (let offset = numDays - 1; offset >= 0; offset -= 1) {
    const date = formatUtcYmd(endUtc - offset * msPerDay);
    const count = countsByDate.get(date) || 0;
    strip.push({
      date,
      trained: count > 0,
      count
    });
  }

  return strip;
}
