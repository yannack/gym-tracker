import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  serializeBackup,
  validateCatalog,
  parseAndValidateBackup,
  importBackupState
} from '../src/js/backup.js';
import { createInitialState, upsertTodayLog } from '../src/js/state.js';

const catalog = JSON.parse(
  fs.readFileSync(new URL('../src/catalog.json', import.meta.url), 'utf8')
);

test('validateCatalog accepts live src/catalog.json, checks diagram assets & sw.js precache, and flags broken variantOf references', () => {
  const ok = validateCatalog(catalog);
  assert.equal(ok.valid, true);
  assert.deepEqual(ok.errors, []);

  // Generic live catalog integrity: every referenced equipmentProfile, diagram file, and sw.js precache entry must exist
  const swText = fs.readFileSync(new URL('../src/sw.js', import.meta.url), 'utf8');
  for (const ex of catalog.exercises) {
    if (ex.equipmentProfile) {
      assert.ok(
        catalog.equipmentProfiles?.[ex.equipmentProfile],
        `Missing equipmentProfile "${ex.equipmentProfile}" referenced by "${ex.id}"`
      );
    }
    if (ex.diagram) {
      const imgUrl = new URL(`../src/${ex.diagram}`, import.meta.url);
      assert.ok(fs.existsSync(imgUrl), `Missing diagram file src/${ex.diagram} for "${ex.id}"`);
      assert.ok(swText.includes(`./${ex.diagram}`), `Diagram ./${ex.diagram} not precached in src/sw.js`);
    }
  }

  const broken = {
    ...catalog,
    exercises: [
      ...catalog.exercises,
      {
        id: 'bad-ex',
        name: 'Bad Exercise',
        phase: 'strength',
        type: 'weight_reps',
        variantOf: 'non-existent-id',
        primaryMuscles: ['core']
      }
    ]
  };
  const badRes = validateCatalog(broken);
  assert.equal(badRes.valid, false);
  assert.ok(badRes.errors.some((e) => e.includes('non-existent-id')));
});

test('serializeBackup and parseAndValidateBackup round-trip full phone state and reject malformed JSON', () => {
  let state = createInitialState();
  state = upsertTodayLog(state, '2026-12-14', 'db-bench-press', { weightLb: 20, sets: 3, reps: 12 }, '2026-12-14T18:00:00Z');
  state = upsertTodayLog(state, '2026-12-16', 'superman', { weightLb: 0, sets: 3, durationSec: 15 }, '2026-12-16T18:00:00Z');

  const json = serializeBackup(state, '2026-12-16T20:00:00Z');
  const parsed = parseAndValidateBackup(json);

  assert.equal(parsed.valid, true);
  assert.equal(parsed.state.lastBackupAt, '2026-12-16T20:00:00Z');
  assert.equal(parsed.summary.logCount, 2);
  assert.equal(parsed.summary.distinctDays, 2);

  assert.equal(parseAndValidateBackup('{not-valid-json').valid, false);
  assert.equal(parseAndValidateBackup(JSON.stringify({ logs: [{ bad: true }] })).valid, false);
});

test('importBackupState supports replace and newest-updatedAt merge semantics', () => {
  let current = createInitialState();
  current = upsertTodayLog(current, '2026-12-14', 'db-bench-press', { weightLb: 20, sets: 3, reps: 12 }, '2026-12-14T18:00:00Z');
  current = upsertTodayLog(current, '2026-12-16', 'incline-db-curl', { weightLb: 20, sets: 3, reps: 10 }, '2026-12-16T19:00:00Z');

  let incoming = createInitialState();
  // Newer update for Dec 14 bench press (25 lb), older update for Dec 16 curl (15 lb), plus brand-new Dec 15 plank
  incoming = upsertTodayLog(incoming, '2026-12-14', 'db-bench-press', { weightLb: 25, sets: 3, reps: 10 }, '2026-12-14T21:00:00Z');
  incoming = upsertTodayLog(incoming, '2026-12-16', 'incline-db-curl', { weightLb: 15, sets: 3, reps: 10 }, '2026-12-16T17:00:00Z');
  incoming = upsertTodayLog(incoming, '2026-12-15', 'plank', { weightLb: 0, sets: 3, durationSec: 30 }, '2026-12-15T18:00:00Z');

  const merged = importBackupState(current, incoming, 'merge');
  assert.equal(merged.logs.length, 3);
  assert.equal(merged.logs.find((l) => l.id === '2026-12-14:db-bench-press').weightLb, 25);
  assert.equal(merged.logs.find((l) => l.id === '2026-12-16:incline-db-curl').weightLb, 20);

  const replaced = importBackupState(current, incoming, 'replace');
  assert.equal(replaced.logs.length, 3);
  assert.equal(replaced.logs.find((l) => l.id === '2026-12-16:incline-db-curl').weightLb, 15);
});
