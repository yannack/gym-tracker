import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseWeightsList,
  resolveAvailableWeights,
  stepWeight,
  formatWeightLabel
} from '../src/js/increments.js';

const profiles = {
  dumbbells: {
    label: 'Dumbbells',
    stepLb: 5,
    availableWeights: [5, 10, 12.5, 15, 17.5, 20, 25, 30]
  },
  cable_pulldown: {
    label: 'Lat Pulldown Stack',
    stepLb: 5,
    availableWeights: null
  },
  custom_stack: {
    label: 'Custom Cable',
    stepLb: 5,
    availableWeights: [10, 15, 22.5, 30, 37.5]
  }
};

test('parseWeightsList parses, deduplicates, filters invalid values, and sorts ascending', () => {
  assert.deepEqual(
    parseWeightsList('10, 17.5, 25, 17.5, foo, -5, 0, 32.5, 12.25'),
    [10, 12.25, 17.5, 25, 32.5]
  );
  assert.deepEqual(parseWeightsList('   '), []);
  assert.deepEqual(parseWeightsList(''), []);
});

test('stepWeight snaps cleanly across non-linear availableWeights stacks and clamps at bounds', () => {
  const ex = { id: 'face-pull', equipmentProfile: 'custom_stack', stepLb: 5 };
  assert.equal(stepWeight(15, +1, ex, profiles), 22.5);
  assert.equal(stepWeight(22.5, -1, ex, profiles), 15);
  // Off-grid values snap to nearest neighbor in step direction
  assert.equal(stepWeight(20, +1, ex, profiles), 22.5);
  assert.equal(stepWeight(20, -1, ex, profiles), 15);
  // Clamping at bottom and top of defined stack
  assert.equal(stepWeight(10, -1, ex, profiles), 10);
  assert.equal(stepWeight(37.5, +1, ex, profiles), 37.5);
});

test('equipmentOverrides override profile availableWeights when calibrated on phone', () => {
  const ex = { id: 'cable-lat-pulldown', equipmentProfile: 'cable_pulldown', stepLb: 5 };
  // Before calibration: falls back to stepLb = 5
  assert.equal(resolveAvailableWeights(ex, profiles, {}), null);
  assert.equal(stepWeight(35, +1, ex, profiles, {}), 40);

  // After user enters stack increments on phone
  const overrides = { cable_pulldown: [15, 25, 35, 42.5, 50] };
  assert.deepEqual(resolveAvailableWeights(ex, profiles, overrides), [15, 25, 35, 42.5, 50]);
  assert.equal(stepWeight(35, +1, ex, profiles, overrides), 42.5);
  assert.equal(stepWeight(35, -1, ex, profiles, overrides), 25);
});

test('stepWeight falls back to stepLb clamping at 0 and initializes null Set-weight values', () => {
  const stepEx = { id: 'generic', stepLb: 5, defaults: { weightLb: null } };
  assert.equal(stepWeight(0, -1, stepEx, profiles), 0);
  assert.equal(stepWeight(10, -1, stepEx, profiles), 5);
  assert.equal(stepWeight(null, +1, stepEx, profiles), 5);
  assert.equal(stepWeight(null, -1, stepEx, profiles), 0);

  const stackEx = { id: 'rdl', equipmentProfile: 'dumbbells', defaults: { weightLb: null } };
  assert.equal(stepWeight(null, +1, stackEx, profiles), 5);
});

test('formatWeightLabel distinguishes Set weight, Bodyweight, per-hand dumbbells, and stack weights', () => {
  assert.equal(formatWeightLabel(null, { perSideWeight: true }), 'Set weight');
  assert.equal(formatWeightLabel(0, { perSideWeight: true }), 'Bodyweight');
  assert.equal(formatWeightLabel(15, { perSideWeight: true }), '15 lb / hand');
  assert.equal(formatWeightLabel(35, { perSideWeight: false }), '35 lb');
});
