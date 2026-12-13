import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
  KinematicFrame,
  Point2D,
} from './types';

export type MuscleRole = 'prime' | 'synergist' | 'stabilizer';

export interface MuscleInfo {
  id: string;
  name: string;
  latinName: string;
  role: MuscleRole;
  roleLabel: string;
  activation: number; // 0.0 to 1.0
  color: string;
  strokeColor: string;
  glowColor: string;
  intensityPercent: number;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Returns dynamic RGB/Hex color based on muscle activation percentage [0.0 - 1.0].
 * Unified Biomechanical Thermal-Anatomical Scale (matches 3D Écorché tissue illumination):
 * 0-20%: Rest Tissue (#8F6A62) -> 20-45%: Warm Amber-Gold (#D89A28) -> 45-70%: Vivid Orange (#F97316)
 * -> 70-88%: Crimson Red (#DC2626) -> 88-100%: Incandescent Scarlet (#FF143C)
 */
export function getActivationColor(activation: number): { fill: string; stroke: string; glow: string } {
  const a = clamp(activation, 0, 1);
  if (a < 0.22) {
    const t = a / 0.22;
    const r = Math.round(lerp(132, 165, t));
    const g = Math.round(lerp(108, 126, t));
    const b = Math.round(lerp(102, 88, t));
    return {
      fill: `rgb(${r}, ${g}, ${b})`,
      stroke: `rgb(${Math.min(255, r + 30)}, ${Math.min(255, g + 26)}, ${Math.min(255, b + 22)})`,
      glow: 'rgba(165, 126, 88, 0.22)',
    };
  } else if (a < 0.48) {
    const t = (a - 0.22) / 0.26;
    const r = Math.round(lerp(185, 224, t));
    const g = Math.round(lerp(136, 152, t));
    const b = Math.round(lerp(56, 26, t));
    return {
      fill: `rgb(${r}, ${g}, ${b})`,
      stroke: '#FDE68A',
      glow: 'rgba(224, 152, 26, 0.42)',
    };
  } else if (a < 0.72) {
    const t = (a - 0.48) / 0.24;
    const r = Math.round(lerp(224, 245, t));
    const g = Math.round(lerp(152, 92, t));
    const b = Math.round(lerp(26, 16, t));
    return {
      fill: `rgb(${r}, ${g}, ${b})`,
      stroke: '#FDBA74',
      glow: 'rgba(245, 92, 16, 0.58)',
    };
  } else if (a < 0.88) {
    const t = (a - 0.72) / 0.16;
    const r = Math.round(lerp(245, 225, t));
    const g = Math.round(lerp(92, 29, t));
    const b = Math.round(lerp(16, 36, t));
    return {
      fill: `rgb(${r}, ${g}, ${b})`,
      stroke: '#FCA5A5',
      glow: 'rgba(225, 29, 36, 0.75)',
    };
  } else {
    const t = (a - 0.88) / 0.12;
    const r = Math.round(lerp(225, 255, t));
    const g = Math.round(lerp(29, 20, t));
    const b = Math.round(lerp(36, 62, t));
    return {
      fill: `rgb(${r}, ${g}, ${b})`,
      stroke: '#FFE4E6',
      glow: 'rgba(255, 20, 62, 0.92)',
    };
  }
}

/**
 * Biomechanical Muscle Activation Engine
 * Computes kinesiological recruitment levels across all major muscle groups
 * based on exercise, anthropometry, technical variants, equipment modifiers, and live rep phase.
 */
export function calculateMuscleActivations(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  frame: KinematicFrame
): MuscleInfo[] {
  const p = frame.progress;
  const rawP = p <= 0.5 ? p * 2 : (1 - p) * 2;
  const depth = 0.5 - 0.5 * Math.cos(Math.PI * rawP);
  const femurTorsoRatio = anthro.femurCm / Math.max(35, anthro.torsoCm);

  const result: MuscleInfo[] = [];

  const add = (
    id: string,
    name: string,
    latinName: string,
    role: MuscleRole,
    rawActivation: number
  ) => {
    const act = clamp(rawActivation, 0.08, 0.99);
    const { fill, stroke, glow } = getActivationColor(act);
    const roleLabel =
      role === 'prime'
        ? 'Agonista Primario'
        : role === 'synergist'
        ? 'Sinergico'
        : 'Stabilizzatore';

    result.push({
      id,
      name,
      latinName,
      role,
      roleLabel,
      activation: act,
      color: fill,
      strokeColor: stroke,
      glowColor: glow,
      intensityPercent: Math.round(act * 100),
    });
  };

  const fault = settings.technicalFault;
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);

  switch (exerciseId) {
    case 'squat': {
      const isConcentric = p > 0.48 && p < 0.96;
      const stickingWave = isConcentric ? Math.sin(clamp((p - 0.48) / 0.46, 0, 1) * Math.PI) : 0;
      const concentricFactor = isConcentric ? 1.0 + 0.14 * stickingWave : 0.86;

      const kneeMoment = frame.metrics.kneeMomentArmCm ?? 18;
      const hipMoment = frame.metrics.hipMomentArmCm ?? 22;
      const torsoLean = frame.metrics.torsoLeanDeg ?? 25;
      const isHighBar = settings.squatBarPos === 'high';
      const heelCm = settings.squatHeelLiftCm || 0;
      const stanceCm = clamp(settings.squatStanceWidthCm || 46, 24, 88);
      const stanceNorm = clamp((stanceCm - 46) / 36, -0.6, 1.0); // -0.6 narrow, +1.0 wide

      // Continuous stance & foot-rotation shift: wider stance + toe-out shifts work from quads to glutes/adductors
      const stanceQuadMod = 1 - stanceNorm * 0.14;
      const stanceGluteMod = 1 + stanceNorm * 0.18 + clamp(footAngleDeg - 15, -20, 25) * 0.003;

      const barQuadMult = isHighBar ? 1.16 : 0.72;
      const barGluteMult = isHighBar ? 0.76 : 1.18;
      const barErectorMult = isHighBar ? 0.64 : 1.24;
      const barHamMult = isHighBar ? 0.62 : 1.22;
      const heelQuadBoost = 1 + heelCm * 0.065;
      const heelHipMod = 1 - heelCm * 0.04;

      // Fault impacts: butt-wink spikes lumbar erectors & drops glutes; knee valgus drops glute stabilization
      const faultErectorBoost = fault === 'butt_wink' ? 1.32 : 1.0;
      const faultGluteMod = fault === 'knee_valgus' ? 0.78 : fault === 'butt_wink' ? 0.86 : 1.0;
      const faultQuadMod = fault === 'knee_valgus' ? 1.08 : 1.0;

      const kneeDrive = clamp(kneeMoment / 20, 0.35, 1.35);
      const hipDrive = clamp(hipMoment / 22, 0.35, 1.35);

      const quadAct =
        (0.14 + 0.72 * Math.pow(depth, 0.88) * kneeDrive) *
        barQuadMult *
        stanceQuadMod *
        heelQuadBoost *
        faultQuadMod *
        concentricFactor;

      const gluteAct =
        (0.12 + 0.74 * Math.pow(depth, 0.92) * hipDrive) *
        barGluteMult *
        stanceGluteMod *
        heelHipMod *
        faultGluteMod *
        (isConcentric ? 1.0 + 0.16 * stickingWave : 0.84);

      const erectorAct =
        (0.16 + 0.62 * Math.pow(depth, 0.85) * clamp(torsoLean / 36, 0.45, 1.45)) *
        barErectorMult *
        faultErectorBoost *
        clamp(femurTorsoRatio / 0.83, 0.86, 1.18);

      const hamstringAct =
        (0.11 + 0.46 * Math.pow(depth, 0.95) * hipDrive) *
        barHamMult *
        (isConcentric ? 1.08 : 0.9);

      const coreAct = (0.18 + 0.42 * depth) * (isHighBar ? 0.94 : 1.08);
      const calvesAct = (0.12 + 0.26 * depth) * (1 - heelCm * 0.12);

      add(
        'quadriceps',
        'Quadricipiti',
        'Quadriceps Femoris',
        isHighBar && stanceNorm < 0.45 ? 'prime' : 'synergist',
        quadAct
      );
      add(
        'gluteus',
        'Gluteo Massimo',
        'Gluteus Maximus',
        !isHighBar || stanceNorm >= 0.45 ? 'prime' : 'synergist',
        gluteAct
      );
      add(
        'erector',
        'Erettori Spinali',
        'Erector Spinae',
        isHighBar && fault !== 'butt_wink' ? 'stabilizer' : 'prime',
        erectorAct
      );
      add(
        'hamstrings',
        'Femorali / Ischiocrurali',
        'Biceps Femoris',
        isHighBar ? 'stabilizer' : 'synergist',
        hamstringAct
      );
      add('core', 'Core Addominale', 'Rectus Abdominis', 'stabilizer', coreAct);
      add('calves', 'Polpacci', 'Gastrocnemius & Soleus', 'stabilizer', calvesAct);
      break;
    }

    case 'bench': {
      const isConcentric = p > 0.48 && p < 0.96;
      const pushWave = isConcentric ? Math.sin(clamp((p - 0.48) / 0.46, 0, 1) * Math.PI) : 0;
      const concentricFactor = isConcentric ? 1.0 + 0.14 * pushWave : 0.84;

      const elbowDeg = frame.metrics.elbowAngleDeg ?? 90;
      const boardCm = settings.benchBoardCm || 0;
      const archMod = settings.benchArch === 'high' ? 0.92 : settings.benchArch === 'flat' ? 1.05 : 1.0;

      // Continuous grip width modulation (40 cm narrow -> 82 cm wide)
      const gripCm = clamp(settings.benchGripWidthCm || 62, 40, 82);
      const gripNorm = clamp((gripCm - 42) / 38, 0, 1); // 0 = narrow, 0.5 = medium, 1 = wide
      const gripPecBias = lerp(0.64, 1.22, gripNorm);
      const gripTriBias = lerp(1.28, 0.62, gripNorm);
      const gripDeltBias =
        lerp(0.94, 1.08, gripNorm) * (fault === 'elbow_flare_90' ? 1.32 : 1.0);

      const boardTriBoost = 1 + boardCm * 0.032;
      const boardPecMod = 1 - boardCm * 0.042;
      const faultForeBoost = fault === 'wrist_collapse' ? 1.48 : 1.0;

      const pecDepthCurve = Math.pow(depth, 0.78);
      const triPushCurve =
        clamp((155 - elbowDeg) / 78, 0.12, 1.0) * (0.45 + 0.55 * (isConcentric ? 1.0 : depth));
      const triActiveWindow = depth < 0.08 ? 0.22 + depth * 2.5 : 1.0;

      const pecAct =
        (0.15 + 0.74 * pecDepthCurve) *
        gripPecBias *
        boardPecMod *
        archMod *
        concentricFactor;

      const tricepsAct =
        (0.16 + 0.7 * triPushCurve) *
        gripTriBias *
        boardTriBoost *
        triActiveWindow *
        (isConcentric ? 1.0 + 0.18 * pushWave : 0.8);

      const deltAct =
        (0.14 + 0.56 * Math.pow(depth, 0.85)) * gripDeltBias * concentricFactor;

      const latAct = 0.18 + 0.28 * depth * (settings.benchArch === 'high' ? 1.18 : 1.0);
      const foreAct = (0.18 + 0.24 * depth) * faultForeBoost * (isConcentric ? 1.12 : 0.92);

      add(
        'pectorals',
        'Gran Pettorale',
        'Pectoralis Major',
        gripNorm < 0.28 ? 'synergist' : 'prime',
        pecAct
      );
      add(
        'triceps',
        'Tricipite Brachiale',
        'Triceps Brachii',
        gripNorm > 0.72 ? 'synergist' : 'prime',
        tricepsAct
      );
      add(
        'deltoids',
        'Deltoide Anteriore',
        'Deltoideus Pars Clavicularis',
        fault === 'elbow_flare_90' ? 'prime' : 'synergist',
        deltAct
      );
      add('lats', 'Dorsali & Scapole', 'Latissimus Dorsi', 'stabilizer', latAct);
      add('forearms', 'Flessori Avambraccio', 'Forearm Flexors', 'stabilizer', foreAct);
      break;
    }

    case 'deadlift': {
      const isConcentricPull = p >= 0.02 && p <= 0.52;
      const pullEffort = isConcentricPull ? 1.08 : 0.82;
      const liftHeight = depth;
      const hipMoment = frame.metrics.hipMomentArmCm ?? 24;
      const torsoLean = frame.metrics.torsoLeanDeg ?? 50;
      const isSumo = settings.deadliftStyle === 'sumo';
      const gripCm = clamp(settings.deadliftGripWidthCm || 50, 36, 78);
      const wideGripFactor = clamp((gripCm - 46) / 30, 0, 1);

      const offFloorFactor = clamp(1.0 - liftHeight * 0.82, 0.16, 1.0);
      const midToLockout = Math.sin(clamp(liftHeight, 0.08, 0.95) * Math.PI);
      const hipDriveCurve =
        0.35 + 0.65 * Math.pow(liftHeight, 0.72) * (1.0 - 0.35 * Math.pow(liftHeight, 4));
      const setupIdleDamp = p < 0.03 || p > 0.97 ? 0.68 : 1.0;

      // Fault impacts: lumbar rounding spikes erectors & drops glutes/quads; bar drift spikes erectors/hams
      const roundErectorBoost =
        fault === 'lumbar_rounding' ? 1.38 : fault === 'bar_drift' ? 1.24 : 1.0;
      const roundGluteMod = fault === 'lumbar_rounding' ? 0.76 : 1.0;
      const roundQuadMod = fault === 'lumbar_rounding' ? 0.7 : 1.0;

      const quadAct =
        (0.14 + 0.76 * offFloorFactor) *
        (isSumo ? 1.15 : 0.56) *
        roundQuadMod *
        pullEffort *
        setupIdleDamp;

      const gluteAct =
        (0.18 + 0.74 * hipDriveCurve) *
        clamp(hipMoment / 22, 0.86, 1.18) *
        (isSumo ? 1.12 : 1.02) *
        roundGluteMod *
        pullEffort *
        setupIdleDamp;

      const hamstringAct =
        (0.16 + 0.74 * (0.65 * offFloorFactor + 0.45 * midToLockout)) *
        (isSumo ? 0.6 : 1.14) *
        (fault === 'bar_drift' ? 1.14 : 1.0) *
        pullEffort *
        setupIdleDamp;

      const erectorAct =
        (0.18 + 0.72 * clamp(torsoLean / 44, 0.25, 1.32) * (0.55 + 0.45 * offFloorFactor)) *
        (isSumo ? 0.62 : 1.18) *
        (1 + wideGripFactor * 0.12) *
        roundErectorBoost *
        pullEffort *
        setupIdleDamp;

      const latAct =
        (0.2 + 0.42 * (0.5 + 0.5 * offFloorFactor)) *
        (isSumo ? 0.88 : 1.05) *
        (1 + wideGripFactor * 0.22) *
        setupIdleDamp;
      const gripAct =
        (0.28 + 0.44 * (0.45 + 0.55 * midToLockout)) *
        (1 + wideGripFactor * 0.1) *
        pullEffort *
        setupIdleDamp;

      add('gluteus', 'Gluteo Massimo', 'Gluteus Maximus', 'prime', gluteAct);
      add(
        'hamstrings',
        'Femorali / Ischiocrurali',
        'Hamstrings',
        isSumo ? 'synergist' : 'prime',
        hamstringAct
      );
      add(
        'erector',
        'Erettori Spinali',
        'Erector Spinae',
        isSumo && fault === 'none' ? 'stabilizer' : 'prime',
        erectorAct
      );
      add(
        'quadriceps',
        'Quadricipiti (Spinta a Terra)',
        'Quadriceps Femoris',
        isSumo ? 'prime' : 'synergist',
        quadAct
      );
      add('lats', 'Dorsali & Trapezio', 'Latissimus & Trapezius', 'stabilizer', latAct);
      add('forearms', 'Presa & Avambracci', 'Finger Flexors', 'stabilizer', gripAct);
      break;
    }

    case 'ohp': {
      const isPushing = p >= 0.02 && p <= 0.52;
      const pushBoost = isPushing ? 1.1 : 0.82;
      const elbowDeg = frame.metrics.elbowAngleDeg ?? 90;
      const gripCm = clamp(settings.ohpGripWidthCm || 54, 40, 76);
      const gripNorm = clamp((gripCm - 42) / 32, 0, 1);

      const gripDeltBias = lerp(0.84, 1.18, gripNorm) * (fault === 'bar_forward' ? 1.22 : 1.0);
      const gripTriBias = lerp(1.26, 0.64, gripNorm);
      const gripTrapBias = lerp(0.82, 1.18, gripNorm);

      const rackIdleDamp = p < 0.03 || p > 0.97 ? 0.55 : 1.0;
      const midPressCurve = 0.45 + 0.55 * Math.sin(clamp(depth, 0.1, 0.95) * Math.PI);
      const tricepsExtensionFactor = clamp((elbowDeg - 65) / 105, 0.08, 1.0);

      const deltAct = (0.2 + 0.72 * midPressCurve) * gripDeltBias * pushBoost * rackIdleDamp;

      const tricepsAct =
        (0.15 + 0.7 * tricepsExtensionFactor * (0.45 + 0.55 * depth)) *
        gripTriBias *
        pushBoost *
        rackIdleDamp;

      const trapAct =
        (0.14 + 0.68 * Math.pow(depth, 1.15)) *
        gripTrapBias *
        (isPushing ? 1.06 : 0.88) *
        rackIdleDamp;

      const coreAct =
        (0.2 + 0.36 * depth) * (fault === 'lumbar_hyperext' ? 0.72 : 1.0) * rackIdleDamp;
      const erectorAct =
        (0.16 + 0.34 * depth) * (fault === 'lumbar_hyperext' ? 1.85 : 1.0) * rackIdleDamp;
      const gluteAct = (0.16 + 0.24 * depth) * rackIdleDamp;

      add('deltoids', 'Deltoidi (Ant. & Lat.)', 'Deltoideus', 'prime', deltAct);
      add(
        'triceps',
        'Tricipite Brachiale',
        'Triceps Brachii',
        gripNorm > 0.72 ? 'synergist' : 'prime',
        tricepsAct
      );
      add('trapezius', 'Trapezio Superiore', 'Trapezius Pars Descendens', 'synergist', trapAct);
      if (fault === 'lumbar_hyperext') {
        add('erector', 'Erettori (Sovraccarico L5)', 'Erector Spinae', 'prime', erectorAct);
      }
      add('core', 'Core & Addominali', 'Core Stabilizers', 'stabilizer', coreAct);
      add('gluteus', 'Glutei (Stabilità Pelvica)', 'Gluteus Medius/Maximus', 'stabilizer', gluteAct);
      break;
    }

    case 'pullup': {
      const isPulling = p >= 0.02 && p <= 0.52;
      const pullBoost = isPulling ? 1.12 : 0.82;
      const pullDrive = Math.pow(depth, 0.85);
      const gripCm = clamp(settings.pullupGripWidthCm || 54, 34, 88);
      const gripNorm = clamp((gripCm - 36) / 48, 0, 1); // 0 narrow -> 1 wide
      const loadBoost = 1 + clamp((settings.pullupAddedKg || 0) / 80, 0, 0.16);

      // Continuous grip width shifts Lat (wide) vs Bicep (narrow); faults degrade lat tension
      const faultLatMod = fault === 'neck_poke' ? 0.68 : fault === 'kipping_swing' ? 0.82 : 1.0;
      const faultTrapBoost = fault === 'neck_poke' ? 1.38 : 1.0;
      const wideLatBoost = lerp(0.74, 1.22, gripNorm) * faultLatMod;
      const narrowBicepBoost = lerp(1.26, 0.6, gripNorm);
      const scapularGripBoost = lerp(0.76, 1.18, gripNorm) * faultTrapBoost;

      const latAct = (0.18 + 0.72 * pullDrive) * wideLatBoost * pullBoost * loadBoost;
      const bicepsAct = (0.12 + 0.72 * pullDrive) * narrowBicepBoost * pullBoost * loadBoost;
      const scapularAct = (0.16 + 0.66 * pullDrive) * scapularGripBoost * pullBoost;
      const postDeltAct = (0.12 + 0.52 * pullDrive) * lerp(0.86, 1.14, gripNorm) * pullBoost;
      const foreAct = (0.28 + 0.36 * pullDrive) * lerp(1.14, 0.94, gripNorm) * loadBoost;
      const coreAct = (0.18 + 0.28 * pullDrive) * (fault === 'kipping_swing' ? 1.35 : 1.0);

      add(
        'lats',
        'Gran Dorsale',
        'Latissimus Dorsi',
        gripNorm < 0.25 || fault === 'neck_poke' ? 'synergist' : 'prime',
        latAct
      );
      add(
        'biceps',
        'Bicipite & Brachiale',
        'Biceps Brachii',
        gripNorm > 0.7 ? 'synergist' : 'prime',
        bicepsAct
      );
      add('trapezius', 'Romboidi & Trapezio', 'Rhomboids & Trapezius', 'synergist', scapularAct);
      add('deltoids', 'Deltoide Posteriore', 'Deltoideus Pars Spinalis', 'synergist', postDeltAct);
      add('forearms', 'Avambracci & Presa', 'Forearm Flexors', 'stabilizer', foreAct);
      add('core', 'Core (Hollow Body)', 'Anterior Core Wall', 'stabilizer', coreAct);
      break;
    }
  }

  return result;
}

/**
 * Geometric Vector Math Helpers for Organic Anatomical Muscle Rendering
 */
export function getSegmentNormal(a: Point2D, b: Point2D): Point2D {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: -dy / len, y: dx / len };
}

export function getSegmentTangent(a: Point2D, b: Point2D): Point2D {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

/**
 * Builds an organic tapered muscle belly SVG path along a bone segment a -> b.
 * side = +1 or -1 offsets the muscle belly along the segment normal.
 */
export function buildMuscleBellyPath(
  a: Point2D,
  b: Point2D,
  startFrac: number,
  endFrac: number,
  innerOffset: number,
  outerBulge: number,
  side: 1 | -1 = 1
): string {
  const n = getSegmentNormal(a, b);
  const nx = n.x * side;
  const ny = n.y * side;

  const ptAt = (f: number, off: number): Point2D => ({
    x: lerp(a.x, b.x, f) + nx * off,
    y: lerp(a.y, b.y, f) + ny * off,
  });

  const midFrac = (startFrac + endFrac) / 2;
  const pStart = ptAt(startFrac, innerOffset);
  const pEnd = ptAt(endFrac, innerOffset);
  const ctrlOuter = ptAt(midFrac, innerOffset + outerBulge);
  const ctrlInner = ptAt(midFrac, innerOffset * 0.65);

  return `M ${pStart.x.toFixed(1)} ${pStart.y.toFixed(1)} Q ${ctrlOuter.x.toFixed(1)} ${ctrlOuter.y.toFixed(1)} ${pEnd.x.toFixed(1)} ${pEnd.y.toFixed(1)} Q ${ctrlInner.x.toFixed(1)} ${ctrlInner.y.toFixed(1)} ${pStart.x.toFixed(1)} ${pStart.y.toFixed(1)} Z`;
}
