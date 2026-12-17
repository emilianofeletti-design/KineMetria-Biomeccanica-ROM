import { PATTERN_FAULT_CATALOG, withAppliedTechnicalFaults } from './biomechanicsRules';
import {
  ALL_EXERCISES,
  DEFAULT_ANTHROPOMETRICS,
  DEFAULT_SETTINGS,
} from './kinematics';
import { Anthropometrics, ExerciseId, ExerciseSettings, TechnicalFaultId } from './types';

const STORAGE_KEY = 'kinemetria:user-state:v1';

export type PersistedInspectorTab = 'setup' | 'coach' | 'anthro';

export interface PersistedAppState {
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  exerciseId: ExerciseId;
  inspectorTab: PersistedInspectorTab;
  ghostIdByExercise: Record<ExerciseId, string>;
}

const VALID_EXERCISES = new Set<ExerciseId>(ALL_EXERCISES.map((ex) => ex.id));
const VALID_FAULTS = new Set<TechnicalFaultId>(
  PATTERN_FAULT_CATALOG.map((f) => f.id)
);

const DEFAULT_GHOSTS: Record<ExerciseId, string> = {
  squat: 'none',
  bench: 'none',
  deadlift: 'none',
  ohp: 'none',
  pullup: 'none',
  crunch: 'none',
};

function sanitizeNumber(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function mergeAnthro(raw: unknown): Anthropometrics {
  if (!raw || typeof raw !== 'object') return DEFAULT_ANTHROPOMETRICS;
  const r = raw as Partial<Anthropometrics>;
  return {
    heightCm: sanitizeNumber(r.heightCm, DEFAULT_ANTHROPOMETRICS.heightCm, 140, 220),
    bodyWeightKg: sanitizeNumber(r.bodyWeightKg, DEFAULT_ANTHROPOMETRICS.bodyWeightKg, 40, 160),
    femurCm: sanitizeNumber(r.femurCm, DEFAULT_ANTHROPOMETRICS.femurCm, 30, 62),
    tibiaCm: sanitizeNumber(r.tibiaCm, DEFAULT_ANTHROPOMETRICS.tibiaCm, 28, 56),
    torsoCm: sanitizeNumber(r.torsoCm, DEFAULT_ANTHROPOMETRICS.torsoCm, 36, 72),
    upperArmCm: sanitizeNumber(r.upperArmCm, DEFAULT_ANTHROPOMETRICS.upperArmCm, 22, 46),
    forearmCm: sanitizeNumber(r.forearmCm, DEFAULT_ANTHROPOMETRICS.forearmCm, 18, 40),
    shoulderWidthCm: sanitizeNumber(r.shoulderWidthCm, DEFAULT_ANTHROPOMETRICS.shoulderWidthCm, 32, 58),
    chestDepthCm: sanitizeNumber(r.chestDepthCm, DEFAULT_ANTHROPOMETRICS.chestDepthCm, 14, 34),
  };
}

function mergeSettings(raw: unknown): ExerciseSettings {
  if (!raw || typeof raw !== 'object') return DEFAULT_SETTINGS;
  const r = raw as Partial<ExerciseSettings>;
  const merged: ExerciseSettings = { ...DEFAULT_SETTINGS };

  for (const key of Object.keys(DEFAULT_SETTINGS) as (keyof ExerciseSettings)[]) {
    const val = r[key];
    if (val === undefined || val === null) continue;
    if (typeof DEFAULT_SETTINGS[key] === 'number') {
      if (typeof val === 'number' && Number.isFinite(val)) {
        (merged[key] as number) = val;
      }
    } else if (typeof val === 'string') {
      (merged[key] as string) = val;
    }
  }

  const rawFaults: TechnicalFaultId[] = [];
  if (Array.isArray(r.activeFaults)) {
    for (const item of r.activeFaults) {
      if (typeof item === 'string' && VALID_FAULTS.has(item as TechnicalFaultId)) {
        rawFaults.push(item as TechnicalFaultId);
      }
    }
  }
  if (
    rawFaults.length === 0 &&
    typeof merged.technicalFault === 'string' &&
    merged.technicalFault !== 'none'
  ) {
    rawFaults.push(merged.technicalFault);
  }
  return withAppliedTechnicalFaults(merged, rawFaults);
}

export function loadPersistedAppState(): PersistedAppState {
  const fallback: PersistedAppState = {
    anthro: DEFAULT_ANTHROPOMETRICS,
    settings: DEFAULT_SETTINGS,
    exerciseId: 'squat',
    inspectorTab: 'setup',
    ghostIdByExercise: { ...DEFAULT_GHOSTS },
  };

  if (typeof window === 'undefined') return fallback;

  try {
    const rawJson = window.localStorage.getItem(STORAGE_KEY);
    if (!rawJson) return fallback;
    const parsed = JSON.parse(rawJson) as Partial<PersistedAppState>;
    if (!parsed || typeof parsed !== 'object') return fallback;

    const exerciseId: ExerciseId =
      typeof parsed.exerciseId === 'string' && VALID_EXERCISES.has(parsed.exerciseId as ExerciseId)
        ? (parsed.exerciseId as ExerciseId)
        : 'squat';

    const inspectorTab: PersistedInspectorTab =
      parsed.inspectorTab === 'anthro'
        ? 'anthro'
        : parsed.inspectorTab === 'coach'
        ? 'coach'
        : 'setup';

    const ghostIdByExercise: Record<ExerciseId, string> = { ...DEFAULT_GHOSTS };
    if (parsed.ghostIdByExercise && typeof parsed.ghostIdByExercise === 'object') {
      for (const id of VALID_EXERCISES) {
        const gVal = parsed.ghostIdByExercise[id];
        if (typeof gVal === 'string') {
          ghostIdByExercise[id] = gVal;
        }
      }
    }

    return {
      anthro: mergeAnthro(parsed.anthro),
      settings: mergeSettings(parsed.settings),
      exerciseId,
      inspectorTab,
      ghostIdByExercise,
    };
  } catch {
    return fallback;
  }
}

export function savePersistedAppState(state: PersistedAppState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore quota or private-mode errors silently
  }
}
