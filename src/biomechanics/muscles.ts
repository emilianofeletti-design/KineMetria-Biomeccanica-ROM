import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
  KinematicFrame,
  Point2D,
} from './types';

export type MuscleRole = 'prime' | 'synergist' | 'stabilizer';
export type MuscleCategory = 'primary' | 'secondary';

export interface MuscleInfo {
  id: string;
  name: string;
  latinName: string;
  role: MuscleRole;
  roleLabel: string;
  category: MuscleCategory;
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
 * Computes kinesiological recruitment levels across primary AND secondary/deep stabilizer
 * muscle groups based on exercise, anthropometry, stance, foot rotation, grip width,
 * technical faults, equipment modifiers, and live rep phase.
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
    rawActivation: number,
    category: MuscleCategory = 'primary'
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
      category,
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
      const isEccentric = p > 0.04 && p <= 0.48;
      const stickingWave = isConcentric ? Math.sin(clamp((p - 0.48) / 0.46, 0, 1) * Math.PI) : 0;
      const concentricFactor = isConcentric ? 1.0 + 0.14 * stickingWave : 0.86;

      const kneeMoment = frame.metrics.kneeMomentArmCm ?? 18;
      const hipMoment = frame.metrics.hipMomentArmCm ?? 22;
      const torsoLean = frame.metrics.torsoLeanDeg ?? 25;
      const isHighBar = settings.squatBarPos === 'high';
      const heelCm = settings.squatHeelLiftCm || 0;
      const stanceCm = clamp(settings.squatStanceWidthCm || 46, 24, 88);
      const gripCm = clamp(settings.squatGripWidthCm || 68, 46, 92);
      const stanceNorm = clamp((stanceCm - 46) / 36, -0.6, 1.0); // -0.6 narrow, +1.0 wide
      const narrowGripFactor = clamp((76 - gripCm) / 28, 0, 1);

      // Continuous stance & foot-rotation shift
      const stanceQuadMod = 1 - stanceNorm * 0.14;
      const stanceGluteMod = 1 + stanceNorm * 0.18 + clamp(footAngleDeg - 15, -20, 25) * 0.003;

      const barQuadMult = isHighBar ? 1.16 : 0.74;
      const barGluteMult = isHighBar ? 0.78 : 1.18;
      const barErectorMult = isHighBar ? 0.66 : 1.24;
      const barHamMult = isHighBar ? 0.64 : 1.22;
      const heelQuadBoost = 1 + heelCm * 0.065;
      const heelHipMod = 1 - heelCm * 0.04;

      const faultErectorBoost = fault === 'butt_wink' ? 1.32 : 1.0;
      const faultGluteMod = fault === 'knee_valgus' ? 0.76 : fault === 'butt_wink' ? 0.86 : 1.0;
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

      // Secondary & Deep Stabilizers in Squat:
      // 1) Adductor Magnus/Longus: powerful hip extensor out of the hole, surges with wide stance & deep ATG!
      const depthBonus = settings.squatDepth === 'deep' ? 1.2 : settings.squatDepth === 'half' ? 0.74 : 1.0;
      const adductorAct =
        (0.14 + 0.64 * Math.pow(depth, 0.94) * hipDrive) *
        (1 + stanceNorm * 0.34 + clamp(footAngleDeg - 15, -15, 25) * 0.005) *
        depthBonus *
        (isHighBar ? 0.92 : 1.1) *
        concentricFactor;

      // 2) Hip Abductors & External Rotators (Gluteus Medius/Minimus/TFL): control knee tracking; DROP on valgus!
      const abductorAct =
        (0.16 + 0.46 * depth) *
        (1 + stanceNorm * 0.22 + clamp(footAngleDeg, -10, 35) * 0.006) *
        (fault === 'knee_valgus' ? 0.46 : 1.08);

      // 3) Hip Flexors (Iliopsoas/Sartorius): active during eccentric descent & deep hip control
      const hipFlexorAct =
        (0.12 + 0.36 * Math.pow(depth, 0.85)) *
        (isEccentric ? 1.24 : 0.84) *
        (settings.squatDepth === 'deep' ? 1.16 : 0.96);

      // 4) Obliques & Transversus (IAP bracing belt)
      const obliqueAct = (0.2 + 0.44 * depth) * (isHighBar ? 0.96 : 1.12);

      // 5) Tibialis Anterior (active dorsiflexion pulling tibia forward)
      const tibialisAct =
        (0.14 + 0.34 * depth) * (1 - heelCm * 0.14) * (isHighBar ? 1.12 : 0.88);

      // 6) Upper-back bar-shelf stabilizers: Rhomboids, Trapezius, Rotator Cuff
      const rhomboidAct = (0.22 + 0.34 * depth) * (isHighBar ? 0.96 : 1.18) * (1 + narrowGripFactor * 0.18);
      const trapAct = (0.24 + 0.32 * depth) * (isHighBar ? 1.14 : 0.94);
      const rotatorCuffAct = (0.18 + 0.28 * depth) * (isHighBar ? 0.88 : 1.22) * (1 + narrowGripFactor * 0.22);
      const neckAct = (0.14 + 0.2 * depth) * (isHighBar ? 1.05 : 1.15);

      // Primary movers
      add('quadriceps', 'Quadricipiti', 'Quadriceps Femoris', isHighBar && stanceNorm < 0.45 ? 'prime' : 'synergist', quadAct, 'primary');
      add('gluteus', 'Gluteo Massimo', 'Gluteus Maximus', !isHighBar || stanceNorm >= 0.45 ? 'prime' : 'synergist', gluteAct, 'primary');
      add('adductors', 'Adduttori dell’Anca', 'Adductor Magnus & Longus', stanceNorm > 0.3 ? 'prime' : 'synergist', adductorAct, 'primary');
      add('erector', 'Erettori Spinali', 'Erector Spinae', isHighBar && fault !== 'butt_wink' ? 'stabilizer' : 'prime', erectorAct, 'primary');
      add('hamstrings', 'Femorali / Ischiocrurali', 'Biceps Femoris', isHighBar ? 'stabilizer' : 'synergist', hamstringAct, 'primary');
      add('core', 'Retto Addominale', 'Rectus Abdominis', 'stabilizer', coreAct, 'primary');

      // Secondary & Deep Stabilizers
      add('abductors', 'Abduttori & Medio Gluteo', 'Gluteus Medius & TFL', 'stabilizer', abductorAct, 'secondary');
      add('hip_flexors', 'Flessori Anca (Ileopsoas)', 'Iliopsoas & Sartorius', 'stabilizer', hipFlexorAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      add('calves', 'Polpacci (Gastrocnemio)', 'Gastrocnemius & Soleus', 'stabilizer', calvesAct, 'secondary');
      add('tibialis', 'Tibiale Anteriore & Peronieri', 'Tibialis Anterior', 'stabilizer', tibialisAct, 'secondary');
      add('rhomboids', 'Romboidi (Scaffale Barra)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('trapezius', 'Trapezio Superiore/Medio', 'Trapezius', 'stabilizer', trapAct, 'secondary');
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Subscapularis', 'stabilizer', rotatorCuffAct, 'secondary');
      add('neck', 'Stabilizzatori Cervicali', 'Sternocleidomastoid & Splenius', 'stabilizer', neckAct, 'secondary');
      break;
    }

    case 'bench': {
      const isConcentric = p > 0.48 && p < 0.96;
      const pushWave = isConcentric ? Math.sin(clamp((p - 0.48) / 0.46, 0, 1) * Math.PI) : 0;
      const concentricFactor = isConcentric ? 1.0 + 0.14 * pushWave : 0.84;

      const elbowDeg = frame.metrics.elbowAngleDeg ?? 90;
      const boardCm = settings.benchBoardCm || 0;
      const archMod = settings.benchArch === 'high' ? 0.92 : settings.benchArch === 'flat' ? 1.05 : 1.0;
      const archBoost = settings.benchArch === 'high' ? 1.24 : settings.benchArch === 'moderate' ? 1.08 : 0.86;

      const gripCm = clamp(settings.benchGripWidthCm || 62, 40, 82);
      const gripNorm = clamp((gripCm - 42) / 38, 0, 1);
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

      const latAct = (0.18 + 0.3 * depth) * archBoost;
      const foreAct = (0.18 + 0.24 * depth) * faultForeBoost * (isConcentric ? 1.12 : 0.92);

      // Secondary & Deep Stabilizers in Bench Press:
      // 1) Rotator Cuff: huge glenohumeral stabilization (spikes strongly on 90° elbow flare!)
      const rotatorCuffAct =
        (0.2 + 0.42 * depth) *
        lerp(0.92, 1.12, gripNorm) *
        (fault === 'elbow_flare_90' ? 1.38 : 1.0);
      // 2) Serratus Anterior & Pec Minor: scapular control at lockout & press
      const serratusAct = (0.18 + 0.36 * (0.35 + 0.65 * (1 - depth * 0.4))) * concentricFactor;
      // 3) Rhomboids & Mid Trapezius: scapular retraction pinned to bench
      const rhomboidAct = (0.22 + 0.34 * depth) * archBoost;
      // 4) Biceps Brachii (long head dynamic humeral head stabilizer during eccentric)
      const bicepsAct = (0.14 + 0.28 * depth) * (isConcentric ? 0.88 : 1.18);
      // 5) Obliques & Core + Leg Drive (Glutes, Quads, Abductors, Hip Flexors)
      const obliqueAct = (0.16 + 0.28 * depth) * archBoost;
      const erectorAct = (0.14 + 0.26 * depth) * (settings.benchArch === 'high' ? 1.45 : settings.benchArch === 'moderate' ? 1.05 : 0.65);
      const stanceWide = clamp(((settings.benchStanceWidthCm || 56) - 44) / 36, -0.3, 1.0);
      const gluteLegDrive = (0.16 + 0.26 * depth) * archBoost;
      const quadLegDrive = (0.14 + 0.24 * depth) * (1 - stanceWide * 0.12) * archBoost;
      const abductorLegDrive = (0.12 + 0.22 * depth) * (1 + stanceWide * 0.28);

      // Primary movers
      add('pectorals', 'Gran Pettorale', 'Pectoralis Major', gripNorm < 0.28 ? 'synergist' : 'prime', pecAct, 'primary');
      add('triceps', 'Tricipite Brachiale', 'Triceps Brachii', gripNorm > 0.72 ? 'synergist' : 'prime', tricepsAct, 'primary');
      add('deltoids', 'Deltoide Anteriore', 'Deltoideus Pars Clavicularis', fault === 'elbow_flare_90' ? 'prime' : 'synergist', deltAct, 'primary');
      add('lats', 'Gran Dorsale (Setup)', 'Latissimus Dorsi', 'stabilizer', latAct, 'primary');
      add('forearms', 'Flessori Avambraccio', 'Forearm Flexors', 'stabilizer', foreAct, 'primary');

      // Secondary & Deep Stabilizers
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Subscapularis & Infraspinatus', fault === 'elbow_flare_90' ? 'synergist' : 'stabilizer', rotatorCuffAct, 'secondary');
      add('serratus', 'Gran Dentato (Serrato Ant.)', 'Serratus Anterior & Pec Minor', 'stabilizer', serratusAct, 'secondary');
      add('rhomboids', 'Romboidi (Retrazione)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('biceps', 'Bicipite (Stab. Omerale)', 'Biceps Brachii Caput Longum', 'stabilizer', bicepsAct, 'secondary');
      add('obliques', 'Obliqui & Core', 'Obliquus Externus/Internus', 'stabilizer', obliqueAct, 'secondary');
      add('erector', 'Erettori (Arco Toracico)', 'Erector Spinae', 'stabilizer', erectorAct, 'secondary');
      add('gluteus', 'Glutei (Leg Drive)', 'Gluteus Maximus', 'stabilizer', gluteLegDrive, 'secondary');
      add('quadriceps', 'Quadricipiti (Leg Drive)', 'Quadriceps Femoris', 'stabilizer', quadLegDrive, 'secondary');
      add('abductors', 'Abduttori Anca (Spinta Piedi)', 'Gluteus Medius & TFL', 'stabilizer', abductorLegDrive, 'secondary');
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
        (isSumo ? 0.62 : 1.14) *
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
        (0.2 + 0.44 * (0.5 + 0.5 * offFloorFactor)) *
        (isSumo ? 0.88 : 1.08) *
        (1 + wideGripFactor * 0.22) *
        setupIdleDamp;
      const gripAct =
        (0.28 + 0.44 * (0.45 + 0.55 * midToLockout)) *
        (1 + wideGripFactor * 0.1) *
        pullEffort *
        setupIdleDamp;

      // Secondary & Deep Stabilizers in Deadlift:
      // 1) Adductors: massive agonist/synergist in Sumo (hip extension + medial thigh), moderate in Regular
      const sumoStanceBoost = isSumo
        ? 1 + clamp(((settings.sumoStanceWidthCm || 98) - 86) / 36, -0.15, 0.3)
        : 0.72;
      const adductorAct =
        (0.18 + 0.62 * (0.6 * offFloorFactor + 0.4 * hipDriveCurve)) *
        sumoStanceBoost *
        (1 + clamp(footAngleDeg - 15, -15, 25) * 0.005) *
        pullEffort *
        setupIdleDamp;

      // 2) Hip Abductors & External Rotators (Glute Medius / Piriformis): huge in Sumo keeping knees out!
      const abductorAct =
        (0.16 + 0.44 * (0.55 * offFloorFactor + 0.45 * midToLockout)) *
        (isSumo ? 1.32 : 0.82) *
        setupIdleDamp;

      // 3) Trapezius & Rhomboids: heavy isometric scapular anti-protraction load!
      const trapAct =
        (0.24 + 0.48 * (0.4 + 0.6 * midToLockout)) *
        (1 + wideGripFactor * 0.24) *
        pullEffort *
        setupIdleDamp;
      const rhomboidAct =
        (0.22 + 0.42 * (0.45 + 0.55 * midToLockout)) *
        (1 + wideGripFactor * 0.22) *
        (fault === 'bar_drift' ? 1.15 : 1.0) *
        setupIdleDamp;

      // 4) Obliques & Core Bracing + Brachialis (isometric elbow) + Calves/Tibialis + Rotator Cuff
      const obliqueAct = (0.2 + 0.44 * (0.5 + 0.5 * offFloorFactor)) * setupIdleDamp;
      const coreAct = (0.18 + 0.36 * (0.5 + 0.5 * offFloorFactor)) * setupIdleDamp;
      const brachialisAct = (0.18 + 0.3 * (0.4 + 0.6 * midToLockout)) * setupIdleDamp;
      const rotatorCuffAct = (0.16 + 0.28 * (0.5 + 0.5 * midToLockout)) * setupIdleDamp;
      const calvesAct = (0.14 + 0.3 * offFloorFactor) * setupIdleDamp;
      const tibialisAct = (0.12 + 0.24 * offFloorFactor) * (isSumo ? 1.12 : 0.92) * setupIdleDamp;
      const neckAct = (0.16 + 0.22 * (0.5 + 0.5 * midToLockout)) * setupIdleDamp;

      // Primary movers
      add('gluteus', 'Gluteo Massimo', 'Gluteus Maximus', 'prime', gluteAct, 'primary');
      add('hamstrings', 'Femorali / Ischiocrurali', 'Hamstrings', isSumo ? 'synergist' : 'prime', hamstringAct, 'primary');
      add('erector', 'Erettori Spinali', 'Erector Spinae', isSumo && fault === 'none' ? 'stabilizer' : 'prime', erectorAct, 'primary');
      add('quadriceps', 'Quadricipiti (Spinta a Terra)', 'Quadriceps Femoris', isSumo ? 'prime' : 'synergist', quadAct, 'primary');
      add('adductors', 'Adduttori dell’Anca', 'Adductor Magnus & Longus', isSumo ? 'prime' : 'synergist', adductorAct, 'primary');
      add('lats', 'Gran Dorsale', 'Latissimus Dorsi', 'synergist', latAct, 'primary');

      // Secondary & Deep Stabilizers
      add('trapezius', 'Trapezio (Tenuta Carico)', 'Trapezius', 'synergist', trapAct, 'secondary');
      add('rhomboids', 'Romboidi & Retrattori', 'Rhomboideus & Levator Scapulae', 'stabilizer', rhomboidAct, 'secondary');
      add('abductors', 'Abduttori & Medio Gluteo', 'Gluteus Medius & Piriformis', 'stabilizer', abductorAct, 'secondary');
      add('forearms', 'Presa & Avambracci', 'Finger & Wrist Flexors', 'stabilizer', gripAct, 'secondary');
      add('obliques', 'Obliqui & Quadrato Lombi', 'Obliquus & Quadratus Lumborum', 'stabilizer', obliqueAct, 'secondary');
      add('core', 'Core Addominale (IAP)', 'Rectus Abdominis', 'stabilizer', coreAct, 'secondary');
      add('brachialis', 'Brachiale & Brachioradiale', 'Brachialis & Brachioradialis', 'stabilizer', brachialisAct, 'secondary');
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Supraspinatus', 'stabilizer', rotatorCuffAct, 'secondary');
      add('calves', 'Polpacci (Equilibrio)', 'Gastrocnemius & Soleus', 'stabilizer', calvesAct, 'secondary');
      add('tibialis', 'Tibiale & Peronieri', 'Tibialis Anterior & Fibularis', 'stabilizer', tibialisAct, 'secondary');
      add('neck', 'Stabilizzatori Cervicali', 'Splenius & Scalenes', 'stabilizer', neckAct, 'secondary');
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
      const gluteAct = (0.16 + 0.28 * depth) * rackIdleDamp;

      // Secondary & Deep Stabilizers in Military Press:
      // 1) Serratus Anterior: critical upward scapular rotator overhead!
      const serratusAct = (0.2 + 0.58 * Math.pow(depth, 0.95)) * pushBoost * rackIdleDamp;
      // 2) Rotator Cuff (Supraspinatus, Infraspinatus, Subscapularis): overhead humeral centration
      const rotatorCuffAct =
        (0.22 + 0.48 * midPressCurve) *
        (fault === 'bar_forward' ? 1.28 : 1.0) *
        rackIdleDamp;
      // 3) Upper Pectoralis (clavicular head assists initial drive off rack)
      const upperPecAct =
        (0.16 + 0.42 * (1 - depth * 0.55)) * lerp(1.14, 0.86, gripNorm) * pushBoost * rackIdleDamp;
      // 4) Obliques, Rhomboids, Forearms, Neck, Hip Abductors & Calves (full-body standing pillar)
      const obliqueAct = (0.2 + 0.38 * depth) * (fault === 'lumbar_hyperext' ? 0.78 : 1.08) * rackIdleDamp;
      const rhomboidAct = (0.16 + 0.28 * depth) * rackIdleDamp;
      const foreAct = (0.18 + 0.26 * midPressCurve) * rackIdleDamp;
      const neckAct = (0.14 + 0.24 * depth) * (fault === 'lumbar_hyperext' ? 1.32 : 1.0) * rackIdleDamp;
      const abductorAct = (0.14 + 0.24 * depth) * rackIdleDamp;
      const calvesAct = (0.12 + 0.22 * depth) * rackIdleDamp;

      // Primary movers
      add('deltoids', 'Deltoidi (Ant. & Lat.)', 'Deltoideus', 'prime', deltAct, 'primary');
      add('triceps', 'Tricipite Brachiale', 'Triceps Brachii', gripNorm > 0.72 ? 'synergist' : 'prime', tricepsAct, 'primary');
      add('trapezius', 'Trapezio Superiore', 'Trapezius Pars Descendens', 'synergist', trapAct, 'primary');
      add('serratus', 'Gran Dentato (Rot. Scapolare)', 'Serratus Anterior', 'synergist', serratusAct, 'primary');
      if (fault === 'lumbar_hyperext') {
        add('erector', 'Erettori (Sovraccarico L5)', 'Erector Spinae', 'prime', erectorAct, 'primary');
      }
      add('core', 'Core & Addominali', 'Rectus Abdominis', 'stabilizer', coreAct, 'primary');

      // Secondary & Deep Stabilizers
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Supraspinatus & Infraspinatus', 'synergist', rotatorCuffAct, 'secondary');
      add('pectorals', 'Pettorale Clavicolare', 'Pectoralis Major Clavicularis', 'synergist', upperPecAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      if (fault !== 'lumbar_hyperext') {
        add('erector', 'Erettori Spinali', 'Erector Spinae', 'stabilizer', erectorAct, 'secondary');
      }
      add('rhomboids', 'Romboidi (Scapole)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('gluteus', 'Glutei (Stabilità Pelvica)', 'Gluteus Maximus', 'stabilizer', gluteAct, 'secondary');
      add('abductors', 'Medio Gluteo (Equilibrio)', 'Gluteus Medius & TFL', 'stabilizer', abductorAct, 'secondary');
      add('forearms', 'Avambracci (Presa)', 'Wrist Stabilizers', 'stabilizer', foreAct, 'secondary');
      add('neck', 'Stabilizzatori Cervicali', 'SCM & Scalenes', 'stabilizer', neckAct, 'secondary');
      add('calves', 'Polpacci (Base Appoggio)', 'Gastrocnemius & Soleus', 'stabilizer', calvesAct, 'secondary');
      break;
    }

    case 'pullup': {
      const isPulling = p >= 0.02 && p <= 0.52;
      const pullBoost = isPulling ? 1.12 : 0.82;
      const pullDrive = Math.pow(depth, 0.85);
      const gripCm = clamp(settings.pullupGripWidthCm || 54, 34, 88);
      const gripNorm = clamp((gripCm - 36) / 48, 0, 1);
      const loadBoost = 1 + clamp((settings.pullupAddedKg || 0) / 80, 0, 0.16);

      const faultLatMod = fault === 'neck_poke' ? 0.68 : fault === 'kipping_swing' ? 0.82 : 1.0;
      const faultTrapBoost = fault === 'neck_poke' ? 1.38 : 1.0;
      const wideLatBoost = lerp(0.74, 1.22, gripNorm) * faultLatMod;
      const narrowBicepBoost = lerp(1.26, 0.62, gripNorm);
      const scapularGripBoost = lerp(0.76, 1.18, gripNorm) * faultTrapBoost;

      const latAct = (0.18 + 0.72 * pullDrive) * wideLatBoost * pullBoost * loadBoost;
      const bicepsAct = (0.12 + 0.66 * pullDrive) * narrowBicepBoost * pullBoost * loadBoost;
      // Pronated pull-ups recruit Brachialis & Brachioradialis strongly!
      const brachialisAct =
        (0.16 + 0.7 * pullDrive) * lerp(1.18, 0.82, gripNorm) * pullBoost * loadBoost;
      const trapAct = (0.16 + 0.6 * pullDrive) * scapularGripBoost * pullBoost;
      const rhomboidAct =
        (0.18 + 0.64 * pullDrive) *
        lerp(0.84, 1.18, gripNorm) *
        (fault === 'neck_poke' ? 0.76 : 1.08) *
        pullBoost;
      const postDeltAct = (0.12 + 0.52 * pullDrive) * lerp(0.86, 1.14, gripNorm) * pullBoost;
      const foreAct = (0.28 + 0.36 * pullDrive) * lerp(1.14, 0.94, gripNorm) * loadBoost;
      const coreAct = (0.18 + 0.34 * pullDrive) * (fault === 'kipping_swing' ? 1.38 : 1.0);

      // Secondary & Deep Stabilizers in Pull-up:
      // 1) Rotator Cuff (Infraspinatus, Subscapularis, Teres Minor): high shoulder stability
      const rotatorCuffAct =
        (0.2 + 0.48 * pullDrive) * (fault === 'neck_poke' ? 1.28 : 1.0) * pullBoost;
      // 2) Pec Minor / Serratus & Lower Pec (scapular depression & humeral adduction assist)
      const serratusAct = (0.16 + 0.38 * pullDrive) * pullBoost;
      const pecAssistAct = (0.12 + 0.32 * pullDrive) * lerp(1.18, 0.85, gripNorm) * pullBoost;
      // 3) Hip Flexors (Iliopsoas) & Obliques: holding straight forward leg pendulum counterweight!
      const hipFlexorAct =
        (0.14 + 0.4 * pullDrive) * (fault === 'kipping_swing' ? 1.48 : 1.08);
      const obliqueAct = (0.18 + 0.34 * pullDrive) * (fault === 'kipping_swing' ? 1.32 : 1.0);
      // 4) Adductors (keeping legs pressed together cleanly in hollow body) & Neck stabilizers
      const adductorAct = 0.14 + 0.24 * pullDrive;
      const neckAct = (0.14 + 0.26 * pullDrive) * (fault === 'neck_poke' ? 1.75 : 0.92);

      // Primary movers
      add('lats', 'Gran Dorsale & Grande Rotondo', 'Latissimus Dorsi & Teres Major', gripNorm < 0.25 || fault === 'neck_poke' ? 'synergist' : 'prime', latAct, 'primary');
      add('brachialis', 'Brachiale & Brachioradiale', 'Brachialis & Brachioradialis', 'prime', brachialisAct, 'primary');
      add('biceps', 'Bicipite Brachiale', 'Biceps Brachii', gripNorm > 0.7 ? 'synergist' : 'prime', bicepsAct, 'primary');
      add('rhomboids', 'Romboidi (Adduzione Scapole)', 'Rhomboideus Major/Minor', 'synergist', rhomboidAct, 'primary');
      add('trapezius', 'Trapezio Inferiore/Medio', 'Trapezius', 'synergist', trapAct, 'primary');
      add('deltoids', 'Deltoide Posteriore', 'Deltoideus Pars Spinalis', 'synergist', postDeltAct, 'primary');

      // Secondary & Deep Stabilizers
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Teres Minor', 'synergist', rotatorCuffAct, 'secondary');
      add('forearms', 'Avambracci & Presa', 'Finger & Wrist Flexors', 'stabilizer', foreAct, 'secondary');
      add('serratus', 'Gran Dentato & Piccolo Pett.', 'Serratus Anterior & Pec Minor', 'stabilizer', serratusAct, 'secondary');
      add('pectorals', 'Pettorale (Adduzione Omero)', 'Pectoralis Major', 'stabilizer', pecAssistAct, 'secondary');
      add('core', 'Core (Hollow Body)', 'Rectus Abdominis', 'stabilizer', coreAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      add('hip_flexors', 'Flessori Anca (Equilibrio Gambe)', 'Iliopsoas & Sartorius', 'stabilizer', hipFlexorAct, 'secondary');
      add('adductors', 'Adduttori (Tenuta Gambe)', 'Adductor Longus & Magnus', 'stabilizer', adductorAct, 'secondary');
      add('neck', 'Cervicali (Controllo Testa)', 'SCM & Splenius', fault === 'neck_poke' ? 'synergist' : 'stabilizer', neckAct, 'secondary');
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
