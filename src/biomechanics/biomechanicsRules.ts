import {
  Anthropometrics,
  BenchGrip,
  ExerciseId,
  ExerciseSettings,
  JointStressAlert,
  Point2D,
  PullupGrip,
  TechnicalFaultId,
} from './types';

export const RAD_TO_DEG = 180 / Math.PI;
export const DEG_TO_RAD = Math.PI / 180;

export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Global biomechanical constants shared across kinematic solvers, interactive IK,
 * 2D/3D renderers, and muscle force/torque attribution.
 */
export const BIOMECHANICS_CONSTANTS = {
  BAR_RADIUS_CM: 1.75,
  BENCH_HEIGHT_CM: 44,
  BENCH_BAR_SHAFT_RADIUS_CM: 1.5,
  BENCH_FOREARM_PALM_OFFSET_CM: 3.0,
  PRESS_VERTICAL_FORE_TOLERANCE_CM: 2.0,
  PRESS_VERTICAL_WARN_OFFSET_CM: 5.0,
  PRESS_VERTICAL_WARN_TILT_DEG: 11.0,
  PULL_LINE_WARN_SAG_CM: 9.0,
  PULL_LINE_WARN_FLARE_CM: 8.5,
  PULL_LINE_WARN_TILT_DEG: 20.0,
} as const;

export type MovementPattern =
  | 'squat'
  | 'hinge'
  | 'press_horizontal'
  | 'press_vertical'
  | 'pull'
  | 'pull_horizontal'
  | 'core';

export type GestureDirection = 'push' | 'pull' | 'squat' | 'hinge' | 'core';
export type EquipmentModality = 'barbell' | 'dumbbell' | 'cable' | 'bodyweight' | 'machine';
export type KinematicAnchorMode =
  | 'standing_floor'
  | 'supine_bench'
  | 'seated_pad'
  | 'fixed_bar_pendulum'
  | 'supine_mat';
export type ForearmAlignmentLaw =
  | 'vertical_sagittal'
  | 'line_of_pull_vertical'
  | 'line_of_pull_horizontal'
  | 'neutral_support';
export type SupportSurface = 'floor' | 'bench' | 'bar' | 'mat' | 'seat';

export interface MovementPatternTemplate {
  pattern: MovementPattern;
  gesture: GestureDirection;
  isPressPattern: boolean;
  isPullPattern: boolean;
  requiresVerticalForearm: boolean;
  forearmAlignmentLaw: ForearmAlignmentLaw;
  pressDirectionX: -1 | 1;
  defaultSupportSurface: SupportSurface;
  defaultAnchorMode: KinematicAnchorMode;
  forearmEffectiveOffsetCm: number;
  defaultStanceWidthCm: number;
  gripRangeCm: [number, number] | null;
  alignmentRuleSummary: string;
}

export interface ExerciseBiomechanicsRule extends MovementPatternTemplate {
  id: ExerciseId;
  modality: EquipmentModality;
  supportSurface: SupportSurface;
  anchorMode: KinematicAnchorMode;
  bilateralCoupled: boolean;
  allowsHandConvergence: boolean;
  requiresCentralShaftClearance: boolean;
}

/**
 * Shared Movement-Pattern Templates:
 * Any new exercise added to the catalog (e.g., Lat Machine -> 'pull' + modality:'cable',
 * Spinte Manubri Panca/OHP -> 'press_horizontal'|'press_vertical' + modality:'dumbbell',
 * Rematore -> 'pull_horizontal') automatically inherits all limb alignment, grip,
 * and torque/muscle attribution laws from its pattern template.
 */
export const MOVEMENT_PATTERN_TEMPLATES: Record<MovementPattern, MovementPatternTemplate> = {
  squat: {
    pattern: 'squat',
    gesture: 'squat',
    isPressPattern: false,
    isPullPattern: false,
    requiresVerticalForearm: false,
    forearmAlignmentLaw: 'neutral_support',
    pressDirectionX: -1,
    defaultSupportSurface: 'floor',
    defaultAnchorMode: 'standing_floor',
    forearmEffectiveOffsetCm: 0,
    defaultStanceWidthCm: 46,
    gripRangeCm: [46, 92],
    alignmentRuleSummary:
      'Baricentro di sistema sul mesopiede, presa oltre i deltoidi, cosce/busto senza compenetrazione.',
  },
  hinge: {
    pattern: 'hinge',
    gesture: 'hinge',
    isPressPattern: false,
    isPullPattern: false,
    requiresVerticalForearm: false,
    forearmAlignmentLaw: 'neutral_support',
    pressDirectionX: 1,
    defaultSupportSurface: 'floor',
    defaultAnchorMode: 'standing_floor',
    forearmEffectiveOffsetCm: 0,
    defaultStanceWidthCm: 32,
    gripRangeCm: [36, 78],
    alignmentRuleSummary:
      'Bilanciere aderente alle tibie/cosce su mesopiede; presa esterna alle ginocchia nel Regular o rigorosamente interna nel Sumo.',
  },
  press_horizontal: {
    pattern: 'press_horizontal',
    gesture: 'push',
    isPressPattern: true,
    isPullPattern: false,
    requiresVerticalForearm: true,
    forearmAlignmentLaw: 'vertical_sagittal',
    pressDirectionX: -1,
    defaultSupportSurface: 'bench',
    defaultAnchorMode: 'supine_bench',
    forearmEffectiveOffsetCm: BIOMECHANICS_CONSTANTS.BENCH_FOREARM_PALM_OFFSET_CM,
    defaultStanceWidthCm: 56,
    gripRangeCm: [40, 82],
    alignmentRuleSummary:
      'Regola universale di spinta (bilanciere e manubri): polso sulla verticale del gomito (dx = 0) dal punto basso fino al lockout; scapole retratte e glutei ancorati.',
  },
  press_vertical: {
    pattern: 'press_vertical',
    gesture: 'push',
    isPressPattern: true,
    isPullPattern: false,
    requiresVerticalForearm: true,
    forearmAlignmentLaw: 'vertical_sagittal',
    pressDirectionX: 1,
    defaultSupportSurface: 'floor',
    defaultAnchorMode: 'standing_floor',
    forearmEffectiveOffsetCm: 0,
    defaultStanceWidthCm: 34,
    gripRangeCm: [40, 76],
    alignmentRuleSummary:
      'Regola universale di spinta verticale (bilanciere e manubri): avambracci verticali sotto i polsi lungo tutta la salita fino al lockout overhead.',
  },
  pull: {
    pattern: 'pull',
    gesture: 'pull',
    isPressPattern: false,
    isPullPattern: true,
    requiresVerticalForearm: true,
    forearmAlignmentLaw: 'line_of_pull_vertical',
    pressDirectionX: 1,
    defaultSupportSurface: 'bar',
    defaultAnchorMode: 'fixed_bar_pendulum',
    forearmEffectiveOffsetCm: 0,
    defaultStanceWidthCm: 22,
    gripRangeCm: [34, 88],
    alignmentRuleSummary:
      'Regola universale di tirata verticale (Trazioni & Lat Machine): gomiti sul piano scapolare allineati alla linea di trazione verticale, depressione scapolare e zero flare eccessivo.',
  },
  pull_horizontal: {
    pattern: 'pull_horizontal',
    gesture: 'pull',
    isPressPattern: false,
    isPullPattern: true,
    requiresVerticalForearm: false,
    forearmAlignmentLaw: 'line_of_pull_horizontal',
    pressDirectionX: 1,
    defaultSupportSurface: 'floor',
    defaultAnchorMode: 'standing_floor',
    forearmEffectiveOffsetCm: 0,
    defaultStanceWidthCm: 34,
    gripRangeCm: [38, 82],
    alignmentRuleSummary:
      'Regola universale di tirata orizzontale (Rematori & Pulley): avambraccio allineato al vettore di trazione, scapole retratte senza iperestensione lombare.',
  },
  core: {
    pattern: 'core',
    gesture: 'core',
    isPressPattern: false,
    isPullPattern: false,
    requiresVerticalForearm: false,
    forearmAlignmentLaw: 'neutral_support',
    pressDirectionX: 1,
    defaultSupportSurface: 'mat',
    defaultAnchorMode: 'supine_mat',
    forearmEffectiveOffsetCm: 0,
    defaultStanceWidthCm: 34,
    gripRangeCm: null,
    alignmentRuleSummary:
      'Bacino e tratto lombare ancorati a terra, flessione segmentale del rachide senza trazione cervicale né distacco da sit-up rigido.',
  },
};

export function createExerciseRuleFromTemplate(
  id: ExerciseId,
  pattern: MovementPattern,
  modality: EquipmentModality,
  overrides: Partial<Omit<ExerciseBiomechanicsRule, 'id' | 'pattern' | 'modality'>> = {}
): ExerciseBiomechanicsRule {
  const tpl = MOVEMENT_PATTERN_TEMPLATES[pattern];
  const isFreeUnilateral = modality === 'dumbbell';
  const supportSurface =
    overrides.supportSurface ??
    (modality === 'cable' && tpl.gesture === 'pull' ? 'seat' : tpl.defaultSupportSurface);
  const anchorMode =
    overrides.anchorMode ??
    (modality === 'cable' && pattern === 'pull' ? 'seated_pad' : tpl.defaultAnchorMode);

  return {
    ...tpl,
    id,
    modality,
    supportSurface,
    anchorMode,
    bilateralCoupled: overrides.bilateralCoupled ?? !isFreeUnilateral,
    allowsHandConvergence: overrides.allowsHandConvergence ?? isFreeUnilateral,
    requiresCentralShaftClearance:
      overrides.requiresCentralShaftClearance ?? (modality === 'barbell' && tpl.gesture === 'push'),
    ...overrides,
  };
}

/**
 * Declarative Biomechanics Rulebook for all active exercises.
 * Future catalog entries (e.g., lat_pulldown via pattern:'pull' + modality:'cable',
 * dumbbell_bench via pattern:'press_horizontal' + modality:'dumbbell') instantiate directly
 * via `createExerciseRuleFromTemplate`.
 */
export const EXERCISE_BIOMECHANICS_RULES: Record<ExerciseId, ExerciseBiomechanicsRule> = {
  squat: createExerciseRuleFromTemplate('squat', 'squat', 'barbell'),
  bench: createExerciseRuleFromTemplate('bench', 'press_horizontal', 'barbell'),
  deadlift: createExerciseRuleFromTemplate('deadlift', 'hinge', 'barbell'),
  ohp: createExerciseRuleFromTemplate('ohp', 'press_vertical', 'barbell'),
  pullup: createExerciseRuleFromTemplate('pullup', 'pull', 'bodyweight'),
  crunch: createExerciseRuleFromTemplate('crunch', 'core', 'bodyweight'),
};

export type FaultCategory = 'limbs' | 'spine' | 'balance' | 'rom';

export const FAULT_CATEGORY_LABELS: Record<FaultCategory, string> = {
  limbs: 'Allineamento Arti',
  spine: 'Rachide & Tronco',
  balance: 'Assetto & Appoggi',
  rom: 'Traiettoria & ROM',
};

export interface PatternFaultDefinition {
  id: TechnicalFaultId;
  label: string;
  shortLabel: string;
  category: FaultCategory;
  patterns: MovementPattern[];
  mechanicalNote: string;
}

export const PATTERN_FAULT_CATALOG: PatternFaultDefinition[] = [
  {
    id: 'knee_valgus',
    label: 'Valgo Ginocchia',
    shortLabel: 'Valgo',
    category: 'limbs',
    patterns: ['squat'],
    mechanicalNote: 'Collasso mediale delle ginocchia in discesa e risalita: aumenta lo stress legamentoso al ginocchio.',
  },
  {
    id: 'knee_varus',
    label: 'Varo Ginocchia (Aperture Eccessive)',
    shortLabel: 'Varo Ginocchia',
    category: 'limbs',
    patterns: ['squat'],
    mechanicalNote: 'Spinta laterale eccessiva delle ginocchia oltre la linea del piede: sovraccarica compartimento laterale e abduttori.',
  },
  {
    id: 'butt_wink',
    label: 'Butt-Wink (Retroversione)',
    shortLabel: 'Butt-Wink',
    category: 'spine',
    patterns: ['squat'],
    mechanicalNote: 'Perdita della curva lombare in buca: aumenta il taglio sui dischi L4–S1.',
  },
  {
    id: 'good_morning_squat',
    label: 'Squat Schienato (Alzata Anche)',
    shortLabel: 'Schienata',
    category: 'spine',
    patterns: ['squat'],
    mechanicalNote: 'Estensione anticipata delle ginocchia in risalita con bacino che sale prima del petto: raddoppia il momento su L4–S1 e femorali.',
  },
  {
    id: 'heel_rise',
    label: 'Talloni Sollevati',
    shortLabel: 'Talloni Alti',
    category: 'balance',
    patterns: ['squat'],
    mechanicalNote: 'Distacco dei talloni da terra senza scarpa tecnica: spinge le ginocchia avanti e destabilizza l’appoggio.',
  },
  {
    id: 'forward_lean_shift',
    label: 'Peso sulle Punte (Avanti)',
    shortLabel: 'Peso Avanti',
    category: 'balance',
    patterns: ['squat', 'hinge'],
    mechanicalNote: 'Deriva anteriore del baricentro verso le dita dei piedi: aumenta il braccio di leva su anca, lombari e tendine rotuleo.',
  },
  {
    id: 'backward_heel_shift',
    label: 'Peso sui Talloni (Sbilanciato Indietro)',
    shortLabel: 'Peso Indietro',
    category: 'balance',
    patterns: ['squat', 'hinge'],
    mechanicalNote: 'Spostamento posteriore del baricentro con punte alleggerite: irrigidisce la caviglia e forza un compenso del tronco.',
  },
  {
    id: 'lumbar_rounding',
    label: 'Schiena Curva (Cifosi)',
    shortLabel: 'Schiena Curva',
    category: 'spine',
    patterns: ['hinge'],
    mechanicalNote: 'Flessione lombare sotto carico: trasferisce stress passivo sui legamenti spinali.',
  },
  {
    id: 'bar_drift',
    label: 'Bilanciere Lontano',
    shortLabel: 'Barra Lontana',
    category: 'balance',
    patterns: ['hinge'],
    mechanicalNote: 'Sbarra staccata da tibie e cosce: amplifica enormemente il momento torcente (N·m) su anca e lombari.',
  },
  {
    id: 'hip_shoot_early',
    label: 'Scodata Iniziale (Anche Alte)',
    shortLabel: 'Scodata',
    category: 'spine',
    patterns: ['hinge'],
    mechanicalNote: 'Salita prematura del bacino allo stacco da terra: annulla la spinta di quadricipiti trasformando il movimento in tirata di schiena.',
  },
  {
    id: 'lumbar_hyperext_hinge',
    label: 'Iperestensione Lombare in Chiusura',
    shortLabel: 'Iperest. Chiusura',
    category: 'spine',
    patterns: ['hinge'],
    mechanicalNote: 'Sbandieramento posteriore del busto a fine alzata oltre il blocco fisiologico: comprime le faccette articolari L5–S1.',
  },
  {
    id: 'shrugged_deadlift',
    label: 'Spalle Incassate / Braccia Flesse',
    shortLabel: 'Braccia Flesse',
    category: 'limbs',
    patterns: ['hinge'],
    mechanicalNote: 'Flessione involontaria dei gomiti e scrollata di trapezi allo stacco: rischio elevato sul tendine distale del bicipite.',
  },
  {
    id: 'elbow_flare_90',
    label: 'Gomiti Larghi 90°',
    shortLabel: 'Gomiti 90°',
    category: 'limbs',
    patterns: ['press_horizontal', 'press_vertical'],
    mechanicalNote: 'Abduzione eccessiva dell’omero a T: riduce lo spazio subacromiale e sovraccarica la cuffia dei rotatori.',
  },
  {
    id: 'excessive_tuck',
    label: 'Gomiti Troppo Chiusi (Under-Tuck)',
    shortLabel: 'Gomiti Chiusi',
    category: 'limbs',
    patterns: ['press_horizontal'],
    mechanicalNote: 'Gomiti serrati verso i fianchi con perdita di verticale sotto al bilanciere: toglie leva al pettorale e sovraccarica spalla anteriore e tricipiti.',
  },
  {
    id: 'wrist_collapse',
    label: 'Spinta Fuori Asse',
    shortLabel: 'Fuori Asse',
    category: 'limbs',
    patterns: ['press_horizontal'],
    mechanicalNote: 'Perdita della verticale polso-gomito: genera coppia parassita su avambraccio, gomito e spalla.',
  },
  {
    id: 'glutes_off_bench',
    label: 'Glutei Alzati (Ponte)',
    shortLabel: 'Glutei Alti',
    category: 'balance',
    patterns: ['press_horizontal'],
    mechanicalNote: 'Bacino staccato dalla panca con ponte lombare eccessivo: sovraccarica gli erettori spinali.',
  },
  {
    id: 'head_lift_bench',
    label: 'Testa Sollevata dalla Panca',
    shortLabel: 'Testa Alzata',
    category: 'spine',
    patterns: ['press_horizontal'],
    mechanicalNote: 'Flessione cervicale guardando il petto durante la spinta: appiattisce l’arco toracico e sovraccarica il tratto cervicale.',
  },
  {
    id: 'chest_bounce',
    label: 'Rimbalzo sul Petto',
    shortLabel: 'Rimbalzo',
    category: 'rom',
    patterns: ['press_horizontal'],
    mechanicalNote: 'Impatto elastico sullo sterno al punto morto inferiore: riduce la tensione muscolare controllata e stressa lo sterno.',
  },
  {
    id: 'protracted_shoulders',
    label: 'Scapole Protratte (Spalle Avanti)',
    shortLabel: 'Scapole Aperte',
    category: 'spine',
    patterns: ['press_horizontal', 'press_vertical'],
    mechanicalNote: 'Perdita di adduzione e depressione scapolare: sposta il lavoro dal pettorale/dorsale al deltoide anteriore.',
  },
  {
    id: 'lumbar_hyperext',
    label: 'Iperestensione Lombare',
    shortLabel: 'Iperestensione',
    category: 'spine',
    patterns: ['press_vertical'],
    mechanicalNote: 'Inarcamento lombare compensatorio per aggirare rigidità toracica o di spalla.',
  },
  {
    id: 'bar_forward',
    label: 'Bilanciere Avanti',
    shortLabel: 'Barra Avanti',
    category: 'balance',
    patterns: ['press_vertical'],
    mechanicalNote: 'Traiettoria avanzata davanti al piano frontale: avambraccio inclinato e perdita di spinta verticale.',
  },
  {
    id: 'elbow_drop_press',
    label: 'Gomiti Arretrati (Polso Obliquo)',
    shortLabel: 'Gomiti Arretrati',
    category: 'limbs',
    patterns: ['press_vertical'],
    mechanicalNote: 'Gomiti lasciati dietro al piano del bilanciere: rompe la verticale polso-gomito e disperde forza su polso e cuffia.',
  },
  {
    id: 'knees_push_press',
    label: 'Spinta di Gambe (Slancio Push-Press)',
    shortLabel: 'Slancio Gambe',
    category: 'balance',
    patterns: ['press_vertical'],
    mechanicalNote: 'Piegamento e rimbalzo delle ginocchia allo stacco: trasforma la Military strict in un Push-Press con inerzia.',
  },
  {
    id: 'neck_poke',
    label: 'Spalle Chiuse / Collo Avanti',
    shortLabel: 'Spalle Chiuse',
    category: 'spine',
    patterns: ['pull', 'pull_horizontal'],
    mechanicalNote: 'Anteposizione cervicale con gomiti fuori linea: riduce il reclutamento del gran dorsale.',
  },
  {
    id: 'kipping_swing',
    label: 'Oscillazione / Kipping',
    shortLabel: 'Oscillazione',
    category: 'balance',
    patterns: ['pull'],
    mechanicalNote: 'Slancio pendolare del baricentro sotto la sbarra per superare lo sticking point con inerzia.',
  },
  {
    id: 'biceps_arm_pull',
    label: 'Tirata di Braccia (Spalle Alte)',
    shortLabel: 'Solo Braccia',
    category: 'limbs',
    patterns: ['pull', 'pull_horizontal'],
    mechanicalNote: 'Mancata depressione scapolare: lavoro ridotto sul gran dorsale e picco su bicipiti, avambracci e trapezio superiore.',
  },
  {
    id: 'chin_only_short_pull',
    label: 'Chiusura Incompleta in Alto',
    shortLabel: 'Chiusura Corta',
    category: 'rom',
    patterns: ['pull', 'pull_horizontal'],
    mechanicalNote: 'Salita fermata prima di portare il petto/mento sopra la sbarra: esclude la massima accorciatura di dorsali e romboidi.',
  },
  {
    id: 'lumbar_hyperext_pull',
    label: 'Sella Lombare / Gambe Indietro',
    shortLabel: 'Sella Lombare',
    category: 'spine',
    patterns: ['pull'],
    mechanicalNote: 'Ginocchia piegate indietro con colonna iperestesa al posto della hollow body: disattiva il core e sovraccarica i lombari.',
  },
  {
    id: 'neck_pull',
    label: 'Trazione Cervicale',
    shortLabel: 'Collo',
    category: 'spine',
    patterns: ['core'],
    mechanicalNote: 'Trazione del capo con le mani invece di flettere il tratto toracico con gli addominali.',
  },
  {
    id: 'hip_flexor_situp',
    label: 'Sit-Up Rigido (Ileopsoas)',
    shortLabel: 'Sit-Up',
    category: 'spine',
    patterns: ['core'],
    mechanicalNote: 'Sollevamento rigido di bacino e tronco guidato dai flessori dell’anca più che dalla flessione spinale.',
  },
  {
    id: 'pelvis_lift_crunch',
    label: 'Bacino Sollevato dal Tappetino',
    shortLabel: 'Bacino Alzato',
    category: 'balance',
    patterns: ['core'],
    mechanicalNote: 'Distacco dei glutei e del sacro da terra durante la chiusura: aumenta il taglio lombare e la dominanza dell’ileopsoas.',
  },
  {
    id: 'elbow_swing_crunch',
    label: 'Slancio di Braccia & Gomiti',
    shortLabel: 'Slancio Braccia',
    category: 'limbs',
    patterns: ['core'],
    mechanicalNote: 'Proiezione in avanti di braccia e gomiti per creare inerzia: riduce la coppia reale sui retti dell’addome.',
  },
  {
    id: 'half_rom_cut',
    label: 'Mezzo ROM (Corsa Ridotta)',
    shortLabel: 'Mezzo ROM',
    category: 'rom',
    patterns: ['squat', 'hinge', 'press_horizontal', 'press_vertical', 'pull', 'pull_horizontal', 'core'],
    mechanicalNote: 'Interruzione anticipata al ~62% dell’escursione completa: minor lavoro meccanico e minore tensione in allungamento.',
  },
  {
    id: 'incomplete_lockout',
    label: 'Chiusura Incompleta (No Lockout)',
    shortLabel: 'No Lockout',
    category: 'rom',
    patterns: ['squat', 'hinge', 'press_horizontal', 'press_vertical'],
    mechanicalNote: 'Mancata distensione articolare completa al termine della fase concentrica: mantiene tensione continua ma abbrevia il ciclo meccanico.',
  },
  {
    id: 'asym_tilt_overload',
    label: 'Spinta/Tirata Asimmetrica SX-DX',
    shortLabel: 'Asimmetria SX-DX',
    category: 'balance',
    patterns: ['squat', 'hinge', 'press_horizontal', 'press_vertical', 'pull'],
    mechanicalNote: 'Sbilanciamento laterale del carico tra lato destro e sinistro: genera torsione asimmetrica su bacino, rachide e cingolo scapolare.',
  },
];

export function hasFaultIn(
  faultInput: TechnicalFaultId | readonly TechnicalFaultId[],
  target: TechnicalFaultId
): boolean {
  if (Array.isArray(faultInput)) {
    return faultInput.includes(target);
  }
  return faultInput === target;
}

export function getActiveFaults(
  settings: Pick<ExerciseSettings, 'technicalFault' | 'activeFaults'>
): TechnicalFaultId[] {
  const list = Array.isArray(settings.activeFaults)
    ? settings.activeFaults.filter((f) => f && f !== 'none')
    : [];
  const merged = new Set<TechnicalFaultId>(list);
  if (settings.technicalFault && settings.technicalFault !== 'none') {
    merged.add(settings.technicalFault);
  }
  return Array.from(merged);
}

export function hasTechnicalFault(
  settings: Pick<ExerciseSettings, 'technicalFault' | 'activeFaults'>,
  faultId: TechnicalFaultId
): boolean {
  if (faultId === 'none') {
    return getActiveFaults(settings).length === 0;
  }
  if (settings.technicalFault === faultId) return true;
  return Array.isArray(settings.activeFaults) && settings.activeFaults.includes(faultId);
}

export function withAppliedTechnicalFaults(
  settings: ExerciseSettings,
  faults: readonly TechnicalFaultId[]
): ExerciseSettings {
  const cleaned = Array.from(new Set(faults.filter((f) => f && f !== 'none')));
  return {
    ...settings,
    technicalFault: cleaned[0] ?? 'none',
    activeFaults: cleaned,
  };
}

export function withToggledTechnicalFault(
  settings: ExerciseSettings,
  faultId: TechnicalFaultId
): ExerciseSettings {
  if (faultId === 'none') {
    return withAppliedTechnicalFaults(settings, []);
  }
  const current = getActiveFaults(settings);
  const next = current.includes(faultId)
    ? current.filter((id) => id !== faultId)
    : [...current, faultId];
  return withAppliedTechnicalFaults(settings, next);
}

export function getFaultOptionsForPattern(pattern: MovementPattern): PatternFaultDefinition[] {
  return PATTERN_FAULT_CATALOG.filter((f) => f.patterns.includes(pattern));
}

export function getFaultOptionsForExercise(exerciseId: ExerciseId): PatternFaultDefinition[] {
  return getFaultOptionsForPattern(EXERCISE_BIOMECHANICS_RULES[exerciseId].pattern);
}

export function getForearmEffectiveCm(
  exerciseId: ExerciseId,
  forearmCm: number
): number {
  return forearmCm + EXERCISE_BIOMECHANICS_RULES[exerciseId].forearmEffectiveOffsetCm;
}

/**
 * Shared Crunch weight-plate geometry (in cm) consumed by kinematics, interactive IK,
 * 3D Three.js plate mesh, and 2D sagittal renderer as a single source of truth.
 */
export function getCrunchPlateDimensionsCm(addedKg: number): {
  radiusCm: number;
  thicknessCm: number;
} {
  const kg = clamp(addedKg || 0, 0, 25);
  if (kg <= 0) return { radiusCm: 0, thicknessCm: 0 };
  return {
    radiusCm: 9.5 + Math.min(8.5, kg * 0.34),
    thicknessCm: 2.2 + Math.min(2.4, kg * 0.1),
  };
}

export function getEffectiveStanceWidthCm(
  exerciseId: ExerciseId,
  settings: ExerciseSettings
): number {
  switch (exerciseId) {
    case 'squat':
      return clamp(settings.squatStanceWidthCm || 46, 24, 88);
    case 'deadlift':
      return settings.deadliftStyle === 'sumo'
        ? clamp(settings.sumoStanceWidthCm || 98, 68, 126)
        : clamp(settings.deadliftStanceWidthCm || 32, 20, 54);
    case 'ohp':
      return clamp(settings.ohpStanceWidthCm || 34, 20, 62);
    case 'bench':
      return clamp(settings.benchStanceWidthCm || 56, 32, 84);
    case 'crunch':
      return clamp(settings.crunchStanceWidthCm || 34, 20, 56);
    case 'pullup':
      return 22;
  }
}

export function presetToGripWidthCm(
  exerciseId: 'bench' | 'ohp' | 'pullup',
  preset: BenchGrip | PullupGrip,
  anthro: Anthropometrics
): number {
  const sw = anthro.shoulderWidthCm || 42;
  if (exerciseId === 'bench') {
    const mult = preset === 'narrow' ? 1.05 : preset === 'wide' ? 1.82 : 1.46;
    return Math.round(clamp(sw * mult, 40, 82));
  }
  if (exerciseId === 'ohp') {
    const mult = preset === 'narrow' ? 1.06 : preset === 'wide' ? 1.65 : 1.32;
    return Math.round(clamp(Math.max(sw + 2, sw * mult), 40, 76));
  }
  const mult = preset === 'narrow' ? 0.94 : preset === 'wide' ? 1.72 : 1.28;
  return Math.round(clamp(sw * mult, 34, 88));
}

export function gripWidthCmToPreset(
  exerciseId: 'bench' | 'ohp' | 'pullup',
  gripWidthCm: number,
  anthro: Anthropometrics
): BenchGrip | PullupGrip {
  const ratio = gripWidthCm / Math.max(32, anthro.shoulderWidthCm || 42);
  if (exerciseId === 'bench') {
    if (ratio < 1.25) return 'narrow';
    if (ratio > 1.64) return 'wide';
    return 'medium';
  }
  if (exerciseId === 'ohp') {
    if (ratio < 1.18) return 'narrow';
    if (ratio > 1.48) return 'wide';
    return 'medium';
  }
  if (ratio < 1.1) return 'narrow';
  if (ratio > 1.5) return 'wide';
  return 'shoulder';
}

export function getEffectiveGripWidthCm(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): number {
  const sw = anthro.shoulderWidthCm || 42;
  switch (exerciseId) {
    case 'squat':
      return clamp(
        settings.squatGripWidthCm || (settings.squatBarPos === 'low' ? sw + 34 : sw + 22),
        46,
        92
      );
    case 'bench':
      return clamp(
        settings.benchGripWidthCm || presetToGripWidthCm('bench', settings.benchGrip, anthro),
        40,
        82
      );
    case 'deadlift':
      return clamp(
        settings.deadliftGripWidthCm || (settings.deadliftStyle === 'sumo' ? sw - 3 : sw + 8),
        36,
        78
      );
    case 'ohp':
      return clamp(
        settings.ohpGripWidthCm || presetToGripWidthCm('ohp', settings.ohpGrip, anthro),
        40,
        76
      );
    case 'pullup':
      return clamp(
        settings.pullupGripWidthCm || presetToGripWidthCm('pullup', settings.pullupGrip, anthro),
        34,
        88
      );
    case 'crunch': {
      const addedKg = clamp(settings.crunchAddedKg ?? 0, 0, 25);
      if (addedKg > 0) {
        const { radiusCm } = getCrunchPlateDimensionsCm(addedKg);
        if (settings.crunchArmPos === 'head') return clamp(radiusCm * 2 + 2.4, 24, 40);
        if (settings.crunchArmPos === 'overhead') return clamp(radiusCm * 2 + 2.4, 24, 42);
        return clamp(radiusCm * 2 + 1.6, 22, 38);
      }
      if (settings.crunchArmPos === 'head') return 27;
      if (settings.crunchArmPos === 'overhead') return clamp(sw * 0.9, 30, 44);
      return 18;
    }
  }
}

/**
 * Shared 3D bilateral lower-body geometry (hipHalf, kneeHalf, stanceHalf in cm) and exact
 * Pythagorean sagittal projections (effFemur, effTibia) so 3D rigid bone lengths are conserved
 * identically to 0.0 cm across Squat, Deadlift (Sumo & Regular), Bench, OHP, Crunch, and Pull-up.
 */
export function computeLowerBodyLateralZ(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  depthFactor: number
): {
  hipHalf: number;
  kneeHalf: number;
  stanceHalf: number;
  effFemur: number;
  effTibia: number;
} {
  const hipHalf = Math.max(10.5, anthro.shoulderWidthCm * 0.34);
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);
  const kneeTrackRad = clamp(footAngleDeg, -15, 42) * DEG_TO_RAD;
  const hasKneeValgus = hasTechnicalFault(settings, 'knee_valgus');
  const hasKneeVarus = hasTechnicalFault(settings, 'knee_varus');

  const rawStanceHalf = getEffectiveStanceWidthCm(exerciseId, settings) / 2;
  const maxFemDelta = anthro.femurCm * 0.72;
  const maxTibDelta = anthro.tibiaCm * 0.56;

  let stanceHalf = rawStanceHalf;
  let kneeHalf = rawStanceHalf;

  if (exerciseId === 'squat') {
    stanceHalf = clamp(rawStanceHalf, 12, hipHalf + maxFemDelta * 0.85 + maxTibDelta * 0.45);
    const kneeForwardEst = lerp(2.5, 19.0, depthFactor);
    const naturalKneeHalf = Math.max(9.5, stanceHalf + kneeForwardEst * Math.sin(kneeTrackRad) * 0.52);
    const valgusCollapseCm = hasKneeValgus
      ? Math.min(Math.max(0, naturalKneeHalf - 9.5), 11.0 * Math.pow(depthFactor, 0.85))
      : 0;
    const varusFlareCm = hasKneeVarus
      ? 7.8 * Math.pow(depthFactor, 0.8)
      : 0;
    kneeHalf = clamp(
      naturalKneeHalf - valgusCollapseCm + varusFlareCm,
      9.5,
      Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
    );
    kneeHalf = clamp(kneeHalf, Math.max(9.5, stanceHalf - maxTibDelta), stanceHalf + maxTibDelta);
  } else if (exerciseId === 'deadlift') {
    if (settings.deadliftStyle === 'sumo') {
      stanceHalf = clamp(rawStanceHalf, hipHalf + 10, hipHalf + maxFemDelta * 0.92 + maxTibDelta * 0.35);
      const lockoutKnee = lerp(
        hipHalf,
        stanceHalf,
        anthro.femurCm / (anthro.femurCm + anthro.tibiaCm)
      );
      const setupKnee = clamp(
        stanceHalf * 0.86 + Math.sin(kneeTrackRad) * 6.5,
        hipHalf + 4,
        Math.min(hipHalf + maxFemDelta, stanceHalf + 3)
      );
      kneeHalf = clamp(
        lerp(setupKnee, lockoutKnee, depthFactor),
        Math.max(9.5, stanceHalf - maxTibDelta),
        Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
      );
    } else {
      stanceHalf = clamp(rawStanceHalf, 10, hipHalf + maxFemDelta * 0.65);
      const kneeForwardEst = lerp(11.0, 0.0, depthFactor);
      kneeHalf = clamp(
        stanceHalf + kneeForwardEst * Math.sin(kneeTrackRad) * 0.42,
        Math.max(9.5, stanceHalf - maxTibDelta),
        Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
      );
    }
  } else if (exerciseId === 'bench') {
    stanceHalf = clamp(rawStanceHalf, 16, hipHalf + maxFemDelta * 0.78 + maxTibDelta * 0.35);
    const rawBenchKnee = Math.max(17.5, stanceHalf * 0.92 + Math.sin(kneeTrackRad) * 5.0);
    kneeHalf = clamp(
      rawBenchKnee,
      Math.max(17.5, stanceHalf - maxTibDelta),
      Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
    );
    stanceHalf = clamp(stanceHalf, Math.max(15, kneeHalf - maxTibDelta), kneeHalf + maxTibDelta);
  } else if (exerciseId === 'ohp') {
    stanceHalf = clamp(rawStanceHalf, 10, hipHalf + maxFemDelta * 0.65);
    kneeHalf = clamp(
      stanceHalf + Math.sin(kneeTrackRad) * 1.6,
      Math.max(9.5, stanceHalf - maxTibDelta),
      Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
    );
  } else if (exerciseId === 'crunch') {
    stanceHalf = clamp(rawStanceHalf, 10, hipHalf + maxFemDelta * 0.65);
    kneeHalf = clamp(
      Math.max(10.5, stanceHalf + Math.sin(kneeTrackRad) * 3.2),
      Math.max(10.0, stanceHalf - maxTibDelta),
      Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
    );
  } else {
    stanceHalf = hipHalf * 0.72;
    kneeHalf = hipHalf * 0.8;
  }

  const dZFem = kneeHalf - hipHalf;
  const dZTib = stanceHalf - kneeHalf;
  const effFemur = Math.sqrt(Math.max(100, anthro.femurCm * anthro.femurCm - dZFem * dZFem));
  const effTibia = Math.sqrt(Math.max(100, anthro.tibiaCm * anthro.tibiaCm - dZTib * dZTib));

  return { hipHalf, kneeHalf, stanceHalf, effFemur, effTibia };
}

export interface GripConstraintInfo {
  requestedCm: number;
  effectiveCm: number;
  wasConstrained: boolean;
  reason: string | null;
  alignmentHint: string;
}

export function resolveGripConstraint(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): {
  handHalfCm: number;
  requestedCm: number;
  reason: string | null;
  alignmentHint: string;
} {
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const armTotal = anthro.upperArmCm + anthro.forearmCm;
  const requestedCm = getEffectiveGripWidthCm(exerciseId, anthro, settings);
  const requestedHalf = requestedCm / 2;

  if (exerciseId === 'crunch') {
    const handHalfCm = clamp(requestedHalf, 8, shoulderHalf + armTotal * 0.52);
    return {
      handHalfCm,
      requestedCm,
      reason: null,
      alignmentHint: 'Leva braccia sincronizzata con la posizione selezionata',
    };
  }

  if (exerciseId === 'deadlift') {
    const setupLegs = computeLowerBodyLateralZ('deadlift', anthro, settings, 0);
    const lockoutLegs = computeLowerBodyLateralZ('deadlift', anthro, settings, 1);
    const maxArmSpread = armTotal * 0.56;
    if (settings.deadliftStyle === 'sumo') {
      const minKneeHalf = Math.min(setupLegs.kneeHalf, lockoutLegs.kneeHalf);
      const maxInsideKnees = Math.max(11.5, minKneeHalf - 5.2);
      const upperArmCap = shoulderHalf + maxArmSpread;
      const upperCap = Math.min(maxInsideKnees, upperArmCap);
      const handHalfCm = clamp(requestedHalf, 11.5, Math.max(11.5, upperCap));
      let reason: string | null = null;
      if (requestedHalf > maxInsideKnees + 0.45 && maxInsideKnees <= upperArmCap) {
        reason = 'Mantenuta interna alle ginocchia (stile Sumo)';
      } else if (requestedHalf > upperArmCap + 0.45) {
        reason = 'Limitata all’apertura anatomica delle braccia';
      }
      return {
        handHalfCm,
        requestedCm,
        reason,
        alignmentHint: 'Presa interna alle ginocchia · braccia verticali a filo cosce',
      };
    }

    const maxKneeHalf = Math.max(setupLegs.kneeHalf, lockoutLegs.kneeHalf);
    const minOutsideKnees = maxKneeHalf + 5.0;
    const upperCap = Math.max(minOutsideKnees, shoulderHalf + maxArmSpread);
    const handHalfCm = clamp(requestedHalf, minOutsideKnees, upperCap);
    let reason: string | null = null;
    if (requestedHalf < minOutsideKnees - 0.45) {
      reason = 'Allargata all’esterno di tibie e ginocchia';
    } else if (requestedHalf > upperCap + 0.45) {
      reason = 'Limitata all’apertura anatomica delle braccia';
    }
    const effRatio = (handHalfCm * 2) / Math.max(32, anthro.shoulderWidthCm);
    const alignmentHint =
      effRatio >= 1.55
        ? 'Presa larga (stile Snatch) · aumenta il lavoro di trapezio e gran dorsale'
        : 'Presa esterna alle ginocchia · braccia quasi verticali e percorso corto';
    return { handHalfCm, requestedCm, reason, alignmentHint };
  }

  if (exerciseId === 'squat') {
    const minClearHalf = Math.max(23, shoulderHalf + 4.0);
    const maxArmHalf = Math.min(46, shoulderHalf + armTotal * 0.62);
    const handHalfCm = clamp(requestedHalf, minClearHalf, Math.max(minClearHalf, maxArmHalf));
    let reason: string | null = null;
    if (requestedHalf < minClearHalf - 0.45) {
      reason = 'Allargata oltre i deltoidi per evitare collisioni sul bilanciere';
    } else if (requestedHalf > maxArmHalf + 0.45) {
      reason = 'Limitata all’apertura anatomica delle braccia';
    }
    const ratio = (handHalfCm * 2) / Math.max(32, anthro.shoulderWidthCm);
    const alignmentHint =
      ratio < 1.46
        ? 'Presa compatta · massima retrazione scapolare, maggiore domanda su spalle'
        : ratio > 1.82
        ? 'Presa ampia · riduce stress su polsi e cuffia, scaffale dorsale meno compatto'
        : 'Presa bilanciata · avambracci allineati sotto il bilanciere';
    return { handHalfCm, requestedCm, reason, alignmentHint };
  }

  if (exerciseId === 'ohp') {
    const minClearHalf = Math.max(19.5, shoulderHalf + 0.5);
    const maxArmHalf = Math.min(39, shoulderHalf + armTotal * 0.58);
    const handHalfCm = clamp(requestedHalf, minClearHalf, Math.max(minClearHalf, maxArmHalf));
    let reason: string | null = null;
    if (requestedHalf < minClearHalf - 0.45) {
      reason = 'Allargata all’esterno dei deltoidi anteriori (Front Rack)';
    } else if (requestedHalf > maxArmHalf + 0.45) {
      reason = 'Limitata all’estensione anatomica delle braccia';
    }
    const ratio = (handHalfCm * 2) / Math.max(32, anthro.shoulderWidthCm);
    const alignmentHint =
      ratio < 1.2
        ? 'Presa stretta · avambracci verticali al petto, enfasi su tricipiti e deltoide ant.'
        : ratio > 1.5
        ? 'Presa larga · ROM verticale ridotto, maggiore abduzione omerale'
        : 'Presa larghezza spalle · spinta verticale con gomiti impilati sotto i polsi';
    return { handHalfCm, requestedCm, reason, alignmentHint };
  }

  if (exerciseId === 'bench') {
    const minCloseHalf = Math.max(16, shoulderHalf * 0.72);
    const maxWideHalf = Math.min(42, shoulderHalf + armTotal * 0.64);
    const handHalfCm = clamp(requestedHalf, minCloseHalf, Math.max(minCloseHalf, maxWideHalf));
    let reason: string | null = null;
    if (requestedHalf < minCloseHalf - 0.45) {
      reason = 'Limitata al minimo anatomico per la spinta';
    } else if (requestedHalf > maxWideHalf + 0.45) {
      reason = 'Limitata all’apertura massima delle braccia';
    }
    const ratio = (handHalfCm * 2) / Math.max(32, anthro.shoulderWidthCm);
    const alignmentHint =
      ratio < 1.24
        ? 'Presa stretta · gomiti raccolti, avambracci verticali sotto i polsi, focus tricipiti'
        : ratio > 1.64
        ? 'Presa larga · ROM verticale ridotto al petto, avambracci impilati sul pettorale'
        : 'Presa media · polso esattamente sulla verticale del gomito dal fermo al lockout';
    return { handHalfCm, requestedCm, reason, alignmentHint };
  }

  // Pull-up
  const minPullHalf = Math.max(15, shoulderHalf * 0.68);
  const maxPullHalf = Math.min(46, shoulderHalf + armTotal * 0.62);
  const handHalfCm = clamp(requestedHalf, minPullHalf, Math.max(minPullHalf, maxPullHalf));
  let reason: string | null = null;
  if (requestedHalf < minPullHalf - 0.45) {
    reason = 'Limitata alla larghezza minima di presa alla sbarra';
  } else if (requestedHalf > maxPullHalf + 0.45) {
    reason = 'Limitata all’apertura anatomica delle braccia';
  }
  const ratio = (handHalfCm * 2) / Math.max(32, anthro.shoulderWidthCm);
  const alignmentHint =
    ratio < 1.1
      ? 'Presa stretta · maggiore flessione di gomito e contributo bicipite/brachiale'
      : ratio > 1.5
      ? 'Presa larga · adduzione omerale pura sul gran dorsale, ROM ridotto'
      : 'Presa media · linea di trazione naturale sul piano scapolare';
  return { handHalfCm, requestedCm, reason, alignmentHint };
}

export function getConstrainedGripHalfCm(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): number {
  return resolveGripConstraint(exerciseId, anthro, settings).handHalfCm;
}

export function getGripConstraintInfo(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): GripConstraintInfo {
  const { handHalfCm, requestedCm, reason, alignmentHint } = resolveGripConstraint(
    exerciseId,
    anthro,
    settings
  );
  const effectiveCm = handHalfCm * 2;
  return {
    requestedCm,
    effectiveCm,
    wasConstrained: reason !== null && Math.abs(effectiveCm - requestedCm) >= 0.8,
    reason,
    alignmentHint,
  };
}

/**
 * Singularity-free 3D rigid two-link arm IK (Shoulder -> Elbow -> Wrist).
 * Guarantees exact 3D segment lengths (upperArmCm and forearmCm) using a directional
 * pole vector (poleDirX, poleDirY, poleDirZ) so elbows never flip or jump near 180° lockout.
 */
export function solveArm3D(
  shoulderX: number,
  shoulderY: number,
  shoulderZ: number,
  wristX: number,
  wristY: number,
  wristZ: number,
  upperArmCm: number,
  forearmCm: number,
  poleDirX: number,
  poleDirY: number,
  poleDirZ: number
): { x: number; y: number; z: number; elbowDeg: number } {
  const L1 = upperArmCm;
  const L2 = forearmCm;

  const dx = wristX - shoulderX;
  const dy = wristY - shoulderY;
  const dz = wristZ - shoulderZ;
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.max(4, Math.abs(L1 - L2) + 0.4);
  const maxD = L1 + L2 - 0.02;
  const d = clamp(rawDist, minD, maxD);

  const cosElbow = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);
  const elbowDeg = Math.acos(cosElbow) * RAD_TO_DEG;

  const a = (L1 * L1 + d * d - L2 * L2) / (2 * d);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const invD = rawDist > 1e-4 ? 1 / rawDist : 1;
  const ux = dx * invD;
  const uy = dy * invD;
  const uz = dz * invD;

  const mx = shoulderX + a * ux;
  const my = shoulderY + a * uy;
  const mz = shoulderZ + a * uz;

  let vx = poleDirX;
  let vy = poleDirY;
  let vz = poleDirZ;
  let dot = vx * ux + vy * uy + vz * uz;
  vx -= dot * ux;
  vy -= dot * uy;
  vz -= dot * uz;
  let vLen = Math.hypot(vx, vy, vz);

  if (vLen < 1e-3) {
    vx = 0;
    vy = -1;
    vz = 0.35;
    dot = vx * ux + vy * uy + vz * uz;
    vx -= dot * ux;
    vy -= dot * uy;
    vz -= dot * uz;
    vLen = Math.hypot(vx, vy, vz);
    if (vLen < 1e-3) {
      vx = -1;
      vy = 0;
      vz = 0.2;
      dot = vx * ux + vy * uy + vz * uz;
      vx -= dot * ux;
      vy -= dot * uy;
      vz -= dot * uz;
      vLen = Math.max(1e-4, Math.hypot(vx, vy, vz));
    }
  }

  const invV = h / vLen;
  return {
    x: mx + vx * invV,
    y: my + vy * invV,
    z: mz + vz * invV,
    elbowDeg,
  };
}

/**
 * Singularity-free 3D rigid two-link arm IK targeting a biomechanically natural lateral elbow plane
 * (targetElbowZ) while preserving exact 3D upperArmCm and forearmCm lengths (0.0 cm stretch).
 */
export function solveArm3DWithTargetZ(
  shoulderX: number,
  shoulderY: number,
  shoulderZ: number,
  wristX: number,
  wristY: number,
  wristZ: number,
  upperArmCm: number,
  forearmCm: number,
  poleDirX: number,
  poleDirY: number,
  targetElbowZ: number
): { x: number; y: number; z: number; elbowDeg: number } {
  const L1 = upperArmCm;
  const L2 = forearmCm;

  const dx = wristX - shoulderX;
  const dy = wristY - shoulderY;
  const dz = wristZ - shoulderZ;
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.max(4, Math.abs(L1 - L2) + 0.4);
  const maxD = L1 + L2 - 0.02;
  const d = clamp(rawDist, minD, maxD);

  const cosElbow = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);
  const elbowDeg = Math.acos(cosElbow) * RAD_TO_DEG;

  const a = (L1 * L1 + d * d - L2 * L2) / (2 * d);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const invD = rawDist > 1e-4 ? 1 / rawDist : 1;
  const ux = dx * invD;
  const uy = dy * invD;
  const uz = dz * invD;

  const mx = shoulderX + a * ux;
  const my = shoulderY + a * uy;
  const mz = shoulderZ + a * uz;

  let e1x = poleDirX;
  let e1y = poleDirY;
  let e1z = 0;
  let dot1 = e1x * ux + e1y * uy;
  e1x -= dot1 * ux;
  e1y -= dot1 * uy;
  e1z -= dot1 * uz;
  let len1 = Math.hypot(e1x, e1y, e1z);
  if (len1 < 1e-4) {
    e1x = 1;
    e1y = 0;
    e1z = 0;
    dot1 = ux;
    e1x -= dot1 * ux;
    e1y -= dot1 * uy;
    e1z -= dot1 * uz;
    len1 = Math.max(1e-4, Math.hypot(e1x, e1y, e1z));
  }
  e1x /= len1;
  e1y /= len1;
  e1z /= len1;

  let e2x = uy * e1z - uz * e1y;
  let e2y = uz * e1x - ux * e1z;
  let e2z = ux * e1y - uy * e1x;
  const len2 = Math.max(1e-4, Math.hypot(e2x, e2y, e2z));
  e2x /= len2;
  e2y /= len2;
  e2z /= len2;
  if (e2z < 0) {
    e2x = -e2x;
    e2y = -e2y;
    e2z = -e2z;
  }

  const spanZ = Math.hypot(e1z, e2z);
  let phi = 0;
  if (spanZ > 1e-4 && h > 1e-4) {
    const maxDz = spanZ * h * 0.92;
    const reqDz = clamp(targetElbowZ - mz, -maxDz, maxDz);
    const alpha = Math.atan2(e1z, e2z);
    const sinArg = clamp(reqDz / (h * spanZ), -0.92, 0.92);
    phi = Math.asin(sinArg) - alpha;
  }

  const c = Math.cos(phi);
  const s = Math.sin(phi);
  return {
    x: mx + h * (c * e1x + s * e2x),
    y: my + h * (c * e1y + s * e2y),
    z: mz + h * (c * e1z + s * e2z),
    elbowDeg,
  };
}

export interface VerticalForearmPressInput {
  shoulder: Point2D;
  shoulderZCm: number;
  handZCm: number;
  targetElbowZCm: number;
  barYCm: number;
  upperArmCm: number;
  forearmEffCm: number;
  pressDirX: -1 | 1;
  sagittalFaultOffsetXCm?: number;
}

export interface VerticalForearmPressSolution {
  barXCm: number;
  barYCm: number;
  elbowXCm: number;
  elbowYCm: number;
  elbowZCm: number;
  maxBarYCm: number;
}

/**
 * UNIVERSAL VERTICAL-FOREARM PRESSING LAW (Bench Press, Military Press, and all future presses):
 * Given bar height `barYCm` and lateral elbow plane `targetElbowZCm`, computes the exact
 * sagittal bar coordinate `barXCm` such that the wrist sits strictly on the vertical line
 * directly above the elbow (`elbow.x === wrist.x`) while conserving rigid 3D bone lengths L1 & L2.
 */
export function solveVerticalForearmPressBarPoint(
  input: VerticalForearmPressInput
): VerticalForearmPressSolution {
  const {
    shoulder,
    shoulderZCm,
    handZCm,
    targetElbowZCm,
    barYCm,
    upperArmCm: L1,
    forearmEffCm: L2,
    pressDirX,
    sagittalFaultOffsetXCm = 0,
  } = input;

  const minZFore = handZCm - Math.max(1, L2 - 2.0);
  const maxZFore = handZCm + Math.max(1, L2 - 2.0);
  const minZHum = shoulderZCm - Math.max(1, L1 - 1.5);
  const maxZHum = shoulderZCm + Math.max(1, L1 - 1.5);
  const lowZ = Math.max(minZFore, minZHum);
  const highZ = Math.min(maxZFore, maxZHum);
  const elbowZCm =
    lowZ <= highZ
      ? clamp(targetElbowZCm, lowZ, highZ)
      : clamp(targetElbowZCm, Math.min(minZFore, minZHum), Math.max(maxZFore, maxZHum));

  const dzFore = handZCm - elbowZCm;
  const dyFore = Math.sqrt(Math.max(16, L2 * L2 - dzFore * dzFore));
  const dzHum = elbowZCm - shoulderZCm;
  const maxDyHum = Math.sqrt(Math.max(1, L1 * L1 - dzHum * dzHum));
  const maxBarYCm = shoulder.y + maxDyHum + dyFore;

  const clampedBarY = Math.min(barYCm, maxBarYCm);
  const elbowYCm = clampedBarY - dyFore;
  const dyHum = elbowYCm - shoulder.y;
  const remSq = Math.max(0, L1 * L1 - dyHum * dyHum - dzHum * dzHum);
  const plumbBarX = shoulder.x + pressDirX * Math.sqrt(remSq);

  return {
    barXCm: plumbBarX + sagittalFaultOffsetXCm,
    barYCm: clampedBarY,
    elbowXCm: plumbBarX,
    elbowYCm,
    elbowZCm,
    maxBarYCm,
  };
}

/**
 * UNIVERSAL 3D PRESSING ELBOW SOLVER:
 * Conserves exact 3D segment lengths (L1, L2) on the shoulder->wrist swivel circle while
 * locking `elbow.x === wrist.x` (forearm strictly vertical in sagittal view) whenever
 * geometrically reachable and not overridden by an intentional out-of-line fault.
 */
export function solvePressElbow3D(params: {
  shoulderX: number;
  shoulderY: number;
  shoulderZ: number;
  wristX: number;
  wristY: number;
  wristZ: number;
  upperArmCm: number;
  forearmEffCm: number;
  targetElbowZ: number;
  poleDirX: number;
  poleDirY: number;
  enforceVerticalForearm: boolean;
}): { x: number; y: number; z: number; elbowDeg: number } {
  const {
    shoulderX,
    shoulderY,
    shoulderZ,
    wristX,
    wristY,
    wristZ,
    upperArmCm: L1,
    forearmEffCm: L2,
    targetElbowZ,
    poleDirX,
    poleDirY,
    enforceVerticalForearm,
  } = params;

  if (!enforceVerticalForearm) {
    return solveArm3DWithTargetZ(
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      wristZ,
      L1,
      L2,
      poleDirX,
      poleDirY,
      targetElbowZ
    );
  }

  const dx = wristX - shoulderX;
  const dy = wristY - shoulderY;
  const dz = wristZ - shoulderZ;
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.max(4, Math.abs(L1 - L2) + 0.4);
  const maxD = L1 + L2 - 0.02;
  const d = clamp(rawDist, minD, maxD);

  const cosElbow = clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1);
  const elbowDeg = Math.acos(cosElbow) * RAD_TO_DEG;

  const a = (L1 * L1 + d * d - L2 * L2) / (2 * d);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const invD = rawDist > 1e-4 ? 1 / rawDist : 1;
  const ux = dx * invD;
  const uy = dy * invD;
  const uz = dz * invD;

  const mx = shoulderX + a * ux;
  const my = shoulderY + a * uy;
  const mz = shoulderZ + a * uz;

  if (h < 1e-4) {
    return { x: mx, y: my, z: mz, elbowDeg };
  }

  // Orthonormal tangent basis (e1, e2) in the 3D swivel circle plane perpendicular to u
  let e1x = poleDirX;
  let e1y = poleDirY;
  let e1z = 0;
  let dot1 = e1x * ux + e1y * uy;
  e1x -= dot1 * ux;
  e1y -= dot1 * uy;
  e1z -= dot1 * uz;
  let len1 = Math.hypot(e1x, e1y, e1z);
  if (len1 < 1e-4) {
    e1x = 1;
    e1y = 0;
    e1z = 0;
    dot1 = ux;
    e1x -= dot1 * ux;
    e1y -= dot1 * uy;
    e1z -= dot1 * uz;
    len1 = Math.max(1e-4, Math.hypot(e1x, e1y, e1z));
  }
  e1x /= len1;
  e1y /= len1;
  e1z /= len1;

  let e2x = uy * e1z - uz * e1y;
  let e2y = uz * e1x - ux * e1z;
  let e2z = ux * e1y - uy * e1x;
  const len2 = Math.max(1e-4, Math.hypot(e2x, e2y, e2z));
  e2x /= len2;
  e2y /= len2;
  e2z /= len2;

  const evalCircle = (phi: number) => {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return {
      x: mx + h * (c * e1x + s * e2x),
      y: my + h * (c * e1y + s * e2y),
      z: mz + h * (c * e1z + s * e2z),
      elbowDeg,
    };
  };

  // Solve pt.x(phi) = wristX along the 3D swivel circle:
  // mx + h * (cos(phi)*e1x + sin(phi)*e2x) = wristX
  const spanX = Math.hypot(e1x, e2x);
  if (spanX > 1e-4) {
    const targetSin = clamp((wristX - mx) / (h * spanX), -1, 1);
    const alphaX = Math.atan2(e1x, e2x);
    const phiA = Math.asin(targetSin) - alphaX;
    const phiB = Math.PI - Math.asin(targetSin) - alphaX;
    const candA = evalCircle(phiA);
    const candB = evalCircle(phiB);

    const score = (pt: { x: number; y: number; z: number }) => {
      // Strictly prefer elbow BELOW wrist (pt.y < wristY), lateral side of torso (pt.z >= shoulderZ - 3),
      // vertical alignment error = 0, and closest Z to biomechanically desired targetElbowZ
      const aboveWristPen = pt.y > wristY - 2 ? (pt.y - (wristY - 2)) * 25 : 0;
      const medialClipPen = pt.z < shoulderZ - 3.5 ? (shoulderZ - 3.5 - pt.z) * 35 : 0;
      const xErr = Math.abs(pt.x - wristX) * 18;
      const zErr = Math.abs(pt.z - targetElbowZ);
      return aboveWristPen + medialClipPen + xErr + zErr;
    };

    return score(candA) <= score(candB) ? candA : candB;
  }

  return solveArm3DWithTargetZ(
    shoulderX,
    shoulderY,
    shoulderZ,
    wristX,
    wristY,
    wristZ,
    L1,
    L2,
    poleDirX,
    poleDirY,
    targetElbowZ
  );
}

/**
 * Shared Press Hand Convergence Law (Barbell vs Dumbbell / Independent Handles):
 * - Barbell: handZ stays locked to grip half-width across 100% of rep (`bilateralCoupled = true`).
 * - Dumbbells (`allowsHandConvergence = true`): hands naturally converge inward near lockout
 *   while preserving exact sagittal vertical-forearm wrist-over-elbow stacking (`wrist.x === elbow.x`).
 */
export function resolvePressHandTrajectoryZ(
  rule: Pick<ExerciseBiomechanicsRule, 'allowsHandConvergence' | 'pattern'>,
  baseHandHalfCm: number,
  shoulderHalfCm: number,
  lockoutFraction: number // 0 = bottom chest/clavicles, 1 = full lockout
): number {
  if (!rule.allowsHandConvergence) return baseHandHalfCm;
  const minLockZ = Math.max(13.5, shoulderHalfCm - 1.5);
  const convergedZ = lerp(baseHandHalfCm, clamp(shoulderHalfCm + 1.2, minLockZ, baseHandHalfCm), 0.72);
  return lerp(baseHandHalfCm, convergedZ, smoothstep(0.35, 0.96, lockoutFraction));
}

/**
 * UNIVERSAL VERTICAL-PULL LIMB RULE (Pull-up, Chin-up, & Lat Machine / Pulldown):
 * Computes the scapular-plane lateral elbow plane (`targetElbowZ`) so forearms track nearly
 * vertically along the pull line without excessive outward internal-rotation flare, except on
 * scapular dysfunction (`neck_poke`). Works identically whether hands are fixed (Pull-up)
 * or torso is seated while cable bar travels down (Lat Machine).
 */
export function getVerticalPullTargetElbowZ(
  shoulderZ: number,
  handZ: number,
  pullFactor: number,
  fault: TechnicalFaultId | readonly TechnicalFaultId[] = 'none'
): number {
  const gripNorm = clamp((handZ * 2 - 36) / 48, 0, 1);
  // Natural scapular-plane elbow Z relative to grip width:
  // - Narrow grip: elbows stay tucked forward/down (~3-5.5 cm outside hands, never flared 13 cm wide)
  // - Shoulder/wide grip: elbows track ~30-35° in the scapular plane near or slightly outside handZ
  const midPullBell = Math.sin(clamp(pullFactor, 0, 1) * Math.PI);
  const lateralAllowFromHand =
    lerp(5.2, -0.5, gripNorm) * smoothstep(0.05, 0.55, pullFactor) +
    lerp(1.2, 2.5, gripNorm) * midPullBell;
  const minFromShoulder = shoulderZ + lerp(2.5, 5.5, gripNorm) * smoothstep(0.05, 0.45, pullFactor);
  const cleanPullElbowZ = Math.max(minFromShoulder, handZ + lateralAllowFromHand);
  const neckPokeExtra = hasFaultIn(fault, 'neck_poke') ? 8.2 * smoothstep(0.05, 0.8, pullFactor) : 0;
  const armPullOffset = hasFaultIn(fault, 'biceps_arm_pull') ? -2.2 * smoothstep(0.1, 0.8, pullFactor) : 0;
  return cleanPullElbowZ + neckPokeExtra + armPullOffset;
}

/**
 * Shared 3D Rigid Two-Link Arm Solver for Vertical Pulling Movements (Pull-up & Lat Machine).
 * Ensures exact 0.0 cm 3D bone length conservation (`upperArmCm`, `forearmEffCm`), clean
 * scapular-plane elbow tracking, and optional vertical pull-line forearm alignment.
 */
export function solveVerticalPullArm3D(params: {
  shoulderX: number;
  shoulderY: number;
  shoulderZ: number;
  wristX: number;
  wristY: number;
  wristZ: number;
  upperArmCm: number;
  forearmEffCm: number;
  pullFactor: number;
  fault?: TechnicalFaultId | readonly TechnicalFaultId[];
  customElbowZCm?: number;
  prevElbowOffset?: Point2D;
}): { x: number; y: number; z: number; elbowDeg: number } {
  const {
    shoulderX,
    shoulderY,
    shoulderZ,
    wristX,
    wristY,
    wristZ,
    upperArmCm,
    forearmEffCm,
    pullFactor,
    fault = 'none',
    customElbowZCm,
    prevElbowOffset,
  } = params;

  const targetPullElbowZ =
    customElbowZCm ?? getVerticalPullTargetElbowZ(shoulderZ, wristZ, pullFactor, fault);

  let poleX = lerp(0.28, 0.36, pullFactor);
  let poleY = -1.0;
  if (prevElbowOffset) {
    const prevLen = Math.hypot(prevElbowOffset.x, prevElbowOffset.y);
    if (prevLen > 2) {
      poleX = lerp(0.34, prevElbowOffset.x / prevLen, 0.35);
      poleY = lerp(-1.0, Math.min(-0.25, prevElbowOffset.y / prevLen), 0.35);
    }
  }

  return solveArm3DWithTargetZ(
    shoulderX,
    shoulderY,
    shoulderZ,
    wristX,
    wristY,
    wristZ,
    upperArmCm,
    forearmEffCm,
    poleX,
    poleY,
    targetPullElbowZ
  );
}

/**
 * Pattern-level 3D Arm Solver Dispatcher:
 * Routes any push or pull gesture (current or future catalog exercise) through its shared limb law.
 */
export function solvePatternArm3D(params: {
  pattern: MovementPattern;
  shoulderX: number;
  shoulderY: number;
  shoulderZ: number;
  wristX: number;
  wristY: number;
  wristZ: number;
  upperArmCm: number;
  forearmEffCm: number;
  phaseFactor: number;
  fault?: TechnicalFaultId | readonly TechnicalFaultId[];
  customElbowZCm?: number;
}): { x: number; y: number; z: number; elbowDeg: number } {
  const {
    pattern,
    shoulderX,
    shoulderY,
    shoulderZ,
    wristX,
    wristY,
    wristZ,
    upperArmCm,
    forearmEffCm,
    phaseFactor,
    fault = 'none',
    customElbowZCm,
  } = params;

  if (pattern === 'pull' || pattern === 'pull_horizontal') {
    return solveVerticalPullArm3D({
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      wristZ,
      upperArmCm,
      forearmEffCm,
      pullFactor: phaseFactor,
      fault,
      customElbowZCm,
    });
  }

  if (pattern === 'press_horizontal' || pattern === 'press_vertical') {
    if (customElbowZCm !== undefined) {
      return solveArm3DWithTargetZ(
        shoulderX,
        shoulderY,
        shoulderZ,
        wristX,
        wristY,
        wristZ,
        upperArmCm,
        forearmEffCm,
        pattern === 'press_horizontal' ? -0.35 : 0.35,
        -0.9,
        customElbowZCm
      );
    }
    const lockElZ = lerp(shoulderZ, wristZ, upperArmCm / (upperArmCm + forearmEffCm));
    const safeTargetZ = clamp(
      wristZ,
      shoulderZ - Math.max(1, upperArmCm - 2.0),
      shoulderZ + Math.max(1, upperArmCm - 2.0)
    );
    const targetElbowZ = lerp(lockElZ, safeTargetZ, smoothstep(0.0, 0.25, phaseFactor));
    return solvePressElbow3D({
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      wristZ,
      upperArmCm,
      forearmEffCm,
      targetElbowZ,
      poleDirX: pattern === 'press_horizontal' ? -0.42 : lerp(0.6, 0.24, phaseFactor),
      poleDirY: pattern === 'press_horizontal' ? -1.0 : lerp(-0.9, -0.35, phaseFactor),
      enforceVerticalForearm:
        !hasFaultIn(fault, 'wrist_collapse') &&
        !hasFaultIn(fault, 'elbow_flare_90') &&
        !hasFaultIn(fault, 'excessive_tuck') &&
        !hasFaultIn(fault, 'bar_forward') &&
        !hasFaultIn(fault, 'elbow_drop_press'),
    });
  }

  return solveArm3DWithTargetZ(
    shoulderX,
    shoulderY,
    shoulderZ,
    wristX,
    wristY,
    wristZ,
    upperArmCm,
    forearmEffCm,
    -0.5,
    -1.0,
    wristZ
  );
}

export interface PressForearmAlignmentCheck {
  isPressExercise: boolean;
  isPullExercise?: boolean;
  sagittalOffsetCm: number; // wrist.x - elbow.x (0 = vertically stacked)
  frontalOffsetCm: number; // wristZ - elbowZ
  tiltDeg: number; // forearm deviation angle from true vertical/pull-line in sagittal view
  isOutOfPressLine: boolean;
  isOutOfPullLine?: boolean;
  parasiticElbowFactor: number; // 0..1 normalized extra parasitic shear on elbow/forearm/shoulder
  stressAlert: JointStressAlert | null;
}

/**
 * Shared Push & Pull Limb Alignment Validator:
 * - For ALL Pushing Movements (Bench, OHP, Dumbbell Presses, Incline, Machine Press):
 *   validates strict vertical wrist-over-elbow stacking (`wrist.x === elbow.x`).
 * - For Vertical Pulling Movements (Pull-up, Lat Machine):
 *   validates forearm alignment with the vertical pull vector (`wrist -> elbow`), catching
 *   excessive backward/forward elbow drift or lateral flare (`neck_poke` or manual drag).
 */
export function validateLimbAlignment(
  exerciseId: ExerciseId,
  elbow: Point2D,
  wrist: Point2D,
  elbowZCm: number,
  handZCm: number,
  fault: TechnicalFaultId | readonly TechnicalFaultId[]
): PressForearmAlignmentCheck {
  const rule = EXERCISE_BIOMECHANICS_RULES[exerciseId];
  const sagittalOffsetCm = wrist.x - elbow.x;
  const frontalOffsetCm = handZCm - elbowZCm;
  const dy = Math.max(4, Math.abs(wrist.y - elbow.y));
  const absSag = Math.abs(sagittalOffsetCm);
  const absLat = Math.abs(frontalOffsetCm);
  const tiltDeg = Math.atan2(absSag, dy) * RAD_TO_DEG;

  if (rule.isPullPattern) {
    const isFaultPreset = hasFaultIn(fault, 'neck_poke') || hasFaultIn(fault, 'biceps_arm_pull');
    // In vertical pulls (Pull-up / Lat Machine), anatomical 3D triangle geometry at mid-pull
    // places the elbow slightly forward of the bar (0..+17 cm, i.e. sagittalOffsetCm in [-17, +4]).
    // Excess beyond that natural scapular pull corridor OR excessive lateral/medial flare flags a pull-line fault.
    const elbowForwardCm = elbow.x - wrist.x;
    const sagExcessCm =
      elbowForwardCm > 18.5
        ? elbowForwardCm - 18.5
        : elbowForwardCm < -6.0
        ? -6.0 - elbowForwardCm
        : 0;
    const flareOutCm = Math.max(0, elbowZCm - handZCm - 7.5);
    const collapseInCm = Math.max(0, handZCm - elbowZCm - 7.0);
    const latExcessCm = Math.max(flareOutCm, collapseInCm);
    const effectiveDev = Math.hypot(sagExcessCm, latExcessCm);
    const totalTiltDeg = Math.atan2(
      Math.hypot(Math.max(0, absSag - 14), Math.max(0, absLat - 5.5)),
      dy
    ) * RAD_TO_DEG;

    const isOutOfPullLine =
      isFaultPreset ||
      sagExcessCm >= 2.0 ||
      latExcessCm >= 2.0 ||
      absLat >= BIOMECHANICS_CONSTANTS.PULL_LINE_WARN_FLARE_CM + 1.0;

    const parasiticElbowFactor = clamp(
      Math.max(sagExcessCm / 10, latExcessCm / 8, isFaultPreset ? 0.45 : 0),
      0,
      1
    );

    let stressAlert: JointStressAlert | null = null;
    if (isOutOfPullLine && !isFaultPreset) {
      const level: 'caution' | 'high' =
        sagExcessCm >= 5.5 || latExcessCm >= 4.5 ? 'high' : 'caution';
      const extraPct = Math.round(clamp(14 + parasiticElbowFactor * 36, 14, 52));
      const devDisplay = Math.max(effectiveDev, Math.max(0, absLat - 5));
      const tiltDisplay = Math.max(totalTiltDeg, Math.atan2(devDisplay, dy) * RAD_TO_DEG);
      stressAlert = {
        jointLabel: 'Gomito & Spalla (Tirata)',
        faultLabel: 'Avambraccio Fuori Trazione',
        level,
        stressDeltaLabel: `Fuori Linea ${devDisplay.toFixed(1)} cm (${tiltDisplay.toFixed(0)}°) · +${extraPct}%`,
        note: 'Gomiti disallineati rispetto alla verticale di trazione: perdita di efficienza del gran dorsale e maggiore stress su cuffia e flessori del gomito.',
      };
    }

    return {
      isPressExercise: false,
      isPullExercise: true,
      sagittalOffsetCm,
      frontalOffsetCm,
      tiltDeg: totalTiltDeg,
      isOutOfPressLine: false,
      isOutOfPullLine,
      parasiticElbowFactor,
      stressAlert,
    };
  }

  if (!rule.isPressPattern || !rule.requiresVerticalForearm) {
    return {
      isPressExercise: false,
      isPullExercise: false,
      sagittalOffsetCm,
      frontalOffsetCm,
      tiltDeg: 0,
      isOutOfPressLine: false,
      isOutOfPullLine: false,
      parasiticElbowFactor: 0,
      stressAlert: null,
    };
  }

  const isFaultPreset =
    (exerciseId === 'bench' &&
      (hasFaultIn(fault, 'wrist_collapse') || hasFaultIn(fault, 'excessive_tuck'))) ||
    (exerciseId === 'ohp' &&
      (hasFaultIn(fault, 'bar_forward') || hasFaultIn(fault, 'elbow_drop_press')));

  const isOutOfPressLine =
    isFaultPreset ||
    (absSag >= BIOMECHANICS_CONSTANTS.PRESS_VERTICAL_WARN_OFFSET_CM &&
      tiltDeg >= BIOMECHANICS_CONSTANTS.PRESS_VERTICAL_WARN_TILT_DEG);

  const parasiticElbowFactor = clamp(
    Math.max(
      (absSag - BIOMECHANICS_CONSTANTS.PRESS_VERTICAL_FORE_TOLERANCE_CM) / 14,
      (tiltDeg - 6) / 30
    ),
    0,
    1
  );

  let stressAlert: JointStressAlert | null = null;
  if (isOutOfPressLine && absSag >= 3.2) {
    const dirLabel =
      rule.pattern === 'press_horizontal'
        ? sagittalOffsetCm > 0
          ? 'gomiti indietro verso i fianchi'
          : 'gomiti avanti verso il collo'
        : sagittalOffsetCm > 0
        ? 'carico avanti rispetto ai gomiti'
        : 'gomiti troppo avanzati rispetto al carico';
    const level: 'caution' | 'high' =
      isFaultPreset || absSag >= 9.0 || tiltDeg >= 20 ? 'high' : 'caution';
    const extraPct = Math.round(clamp(16 + parasiticElbowFactor * 42, 16, 60));

    stressAlert = {
      jointLabel: 'Polso & Gomito (Spinta)',
      faultLabel: 'Avambraccio Fuori Spinta',
      level,
      stressDeltaLabel: `Fuori Verticale ${absSag.toFixed(1)} cm (${tiltDeg.toFixed(0)}°) · +${extraPct}%`,
      note: `Perdita dell’impilamento verticale polso-gomito (${dirLabel}): parte della spinta si disperde in momento parassita su gomito, avambraccio e spalla anteriore.`,
    };
  }

  return {
    isPressExercise: true,
    isPullExercise: false,
    sagittalOffsetCm,
    frontalOffsetCm,
    tiltDeg,
    isOutOfPressLine,
    isOutOfPullLine: false,
    parasiticElbowFactor,
    stressAlert,
  };
}

/**
 * Shared Pressing & Pulling Alignment Validator (backwards-compatible alias for `validateLimbAlignment`).
 */
export const validatePressForearmAlignment = validateLimbAlignment;
