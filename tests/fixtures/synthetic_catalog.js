/**
 * Minimal, diverse synthetic catalog fixture for domain unit tests.
 * Intentionally decoupled from src/catalog.json so personal gym catalog edits
 * never break logic tests, while covering all domain edge cases:
 * - All 3 phase modes (pick_one_every_session, freshness_auto, every_session)
 * - Recovery windows: 0d (daily), 2d (short), 3d (explicit), and defaultRecoveryDays fallback
 * - Multi-primary-muscle compound exercise + sibling primary muscle demotion
 * - Same-type and cross-type (timed <-> weight_reps) variantOf swap pairs
 * - Standalone priority: false variety slot
 */

export function createSyntheticCatalog() {
  return {
    catalogVersion: 1,
    title: 'Synthetic Test Catalog',
    settings: {
      unit: 'lb',
      defaultRecoveryDays: 3,
      backupReminderSessions: 5,
      backupReminderDays: 14
    },
    equipmentProfiles: {
      db_5: { label: 'Dumbbells', stepLb: 5, availableWeights: [5, 10, 15, 20, 25] },
      stack_15: { label: 'Cable 15lb', stepLb: 15, availableWeights: [25, 40, 55, 70, 85] }
    },
    muscles: {
      cardio: { label: 'Cardio', recoveryDays: 0 },
      push_a: { label: 'Push A', recoveryDays: 3 },
      pull_a: { label: 'Pull A', recoveryDays: 3 },
      arms_a: { label: 'Arms A' }, // omits recoveryDays -> uses settings.defaultRecoveryDays (3)
      arms_b: { label: 'Arms B', recoveryDays: 3 },
      legs_a: { label: 'Legs A', recoveryDays: 3 },
      core_a: { label: 'Core A', recoveryDays: 2 },
      daily_a: { label: 'Daily A', recoveryDays: 0 },
      daily_b: { label: 'Daily B', recoveryDays: 0 }
    },
    phases: [
      { id: 'cardio', title: '1. Cardio', mode: 'pick_one_every_session' },
      { id: 'strength', title: '2. Strength', mode: 'freshness_auto' },
      { id: 'finisher', title: '3. Finisher', mode: 'every_session' }
    ],
    exercises: [
      {
        id: 'cardio-plain',
        name: 'Plain Cardio',
        phase: 'cardio',
        type: 'cardio',
        priority: true,
        primaryMuscles: ['cardio'],
        secondaryMuscles: [],
        defaults: { durationSec: 1200, level: 2, sets: 1 }
      },
      {
        id: 'cardio-synergist',
        name: 'Synergist Cardio',
        phase: 'cardio',
        type: 'cardio',
        priority: true,
        primaryMuscles: ['cardio'],
        secondaryMuscles: ['pull_a', 'legs_a'],
        defaults: { durationSec: 600, level: 5, sets: 1 }
      },
      {
        id: 'ex-push',
        name: 'Push Exercise',
        phase: 'strength',
        type: 'weight_reps',
        equipmentProfile: 'db_5',
        perSideWeight: true,
        priority: true,
        primaryMuscles: ['push_a'],
        secondaryMuscles: ['arms_b'],
        defaults: { weightLb: 20, sets: 3, reps: 10 }
      },
      {
        id: 'ex-pull',
        name: 'Pull Exercise',
        phase: 'strength',
        type: 'weight_reps',
        equipmentProfile: 'stack_15',
        priority: true,
        primaryMuscles: ['pull_a'],
        secondaryMuscles: ['arms_a'],
        defaults: { weightLb: 70, sets: 3, reps: 12 }
      },
      {
        id: 'ex-pull-alt',
        name: 'Pull Variant',
        phase: 'strength',
        type: 'weight_reps',
        equipmentProfile: 'db_5',
        variantOf: 'ex-pull',
        priority: false,
        primaryMuscles: ['pull_a'],
        secondaryMuscles: ['arms_a'],
        defaults: { weightLb: 15, sets: 3, reps: 12 }
      },
      {
        id: 'ex-arms-a',
        name: 'Arms A Isolation',
        phase: 'strength',
        type: 'weight_reps',
        equipmentProfile: 'db_5',
        priority: true,
        primaryMuscles: ['arms_a'],
        secondaryMuscles: [],
        defaults: { weightLb: 15, sets: 3, reps: 10 }
      },
      {
        id: 'ex-arms-b',
        name: 'Arms B Isolation',
        phase: 'strength',
        type: 'weight_reps',
        equipmentProfile: 'stack_15',
        priority: true,
        primaryMuscles: ['arms_b'],
        secondaryMuscles: [],
        defaults: { weightLb: 40, sets: 3, reps: 10 }
      },
      {
        id: 'ex-timed',
        name: 'Timed Core Hold',
        phase: 'strength',
        type: 'timed',
        bothSides: true,
        priority: true,
        primaryMuscles: ['core_a'],
        secondaryMuscles: [],
        defaults: { durationSec: 30, sets: 3, weightLb: 0 }
      },
      {
        id: 'ex-timed-alt',
        name: 'Dynamic Core Reps',
        phase: 'strength',
        type: 'weight_reps',
        variantOf: 'ex-timed',
        priority: false,
        primaryMuscles: ['core_a'],
        secondaryMuscles: [],
        defaults: { weightLb: 0, sets: 3, reps: 20 }
      },
      {
        id: 'ex-compound',
        name: 'Compound Legs + Pull',
        phase: 'strength',
        type: 'weight_reps',
        priority: false,
        primaryMuscles: ['legs_a', 'pull_a'],
        secondaryMuscles: [],
        defaults: { weightLb: null, sets: 3, reps: 8 }
      },
      {
        id: 'ex-daily-timed',
        name: 'Daily Timed Hold',
        phase: 'finisher',
        type: 'timed',
        priority: true,
        primaryMuscles: ['daily_a'],
        secondaryMuscles: [],
        defaults: { durationSec: 15, sets: 3, weightLb: 0 }
      },
      {
        id: 'ex-daily-reps',
        name: 'Daily Mobility Flow',
        phase: 'finisher',
        type: 'weight_reps',
        priority: true,
        primaryMuscles: ['daily_b'],
        secondaryMuscles: [],
        defaults: { weightLb: 0, sets: 1, reps: 20 }
      }
    ]
  };
}
