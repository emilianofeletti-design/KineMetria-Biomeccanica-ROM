import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
  KinematicFrame,
  Point2D,
} from './types';

export type MuscleRole = 'prime' | 'synergist' | 'stabilizer';
export type MuscleVisualRole = MuscleRole | 'inactive';
export type MuscleCategory = 'primary' | 'secondary';

export const INACTIVE_ACTIVATION_THRESHOLD = 0.18;

export interface MuscleInfo {
  id: string;
  name: string;
  latinName: string;
  role: MuscleRole;
  visualRole: MuscleVisualRole;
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

function lerpRgb(
  c1: [number, number, number],
  c2: [number, number, number],
  t: number
): string {
  const k = clamp(t, 0, 1);
  const r = Math.round(lerp(c1[0], c2[0], k));
  const g = Math.round(lerp(c1[1], c2[1], k));
  const b = Math.round(lerp(c1[2], c2[2], k));
  return `rgb(${r}, ${g}, ${b})`;
}

/**
 * Returns dynamic RGB/Hex color differentiated by kinesiological role + activation [0.0 - 1.0]:
 * - Inactive (< 18%): Calm muted neutral slate-taupe (no glow)
 * - Protagonista (prime): Warm Coral-Crimson -> Deep Crimson -> Incandescent Scarlet
 * - Sinergico (synergist): Burnished Gold-Amber -> Vivid Orange -> Deep Tangerine
 * - Stabilizzatore (stabilizer): Cool Teal -> Electric Cyan-Blue -> Luminous Azure
 */
export function getActivationColor(
  activation: number,
  role: MuscleRole = 'prime'
): { fill: string; stroke: string; glow: string; visualRole: MuscleVisualRole } {
  const a = clamp(activation, 0, 1);

  if (a < INACTIVE_ACTIVATION_THRESHOLD) {
    const t = a / INACTIVE_ACTIVATION_THRESHOLD;
    return {
      fill: lerpRgb([118, 108, 106], [140, 128, 125], t),
      stroke: 'rgb(162, 152, 148)',
      glow: 'rgba(120, 113, 108, 0.14)',
      visualRole: 'inactive',
    };
  }

  const intensity = clamp((a - INACTIVE_ACTIVATION_THRESHOLD) / (1 - INACTIVE_ACTIVATION_THRESHOLD), 0, 1);

  if (role === 'prime') {
    if (intensity < 0.52) {
      const t = intensity / 0.52;
      return {
        fill: lerpRgb([214, 58, 58], [220, 38, 38], t),
        stroke: '#FCA5A5',
        glow: 'rgba(220, 38, 38, 0.58)',
        visualRole: 'prime',
      };
    }
    const t = (intensity - 0.52) / 0.48;
    return {
      fill: lerpRgb([220, 38, 38], [255, 20, 56], t),
      stroke: '#FFE4E6',
      glow: 'rgba(255, 20, 56, 0.90)',
      visualRole: 'prime',
    };
  }

  if (role === 'synergist') {
    if (intensity < 0.55) {
      const t = intensity / 0.55;
      return {
        fill: lerpRgb([217, 148, 28], [245, 118, 18], t),
        stroke: '#FDE68A',
        glow: 'rgba(245, 130, 18, 0.52)',
        visualRole: 'synergist',
      };
    }
    const t = (intensity - 0.55) / 0.45;
    return {
      fill: lerpRgb([245, 118, 18], [234, 88, 12], t),
      stroke: '#FED7AA',
      glow: 'rgba(234, 88, 12, 0.78)',
      visualRole: 'synergist',
    };
  }

  // Stabilizer scale: Cool Teal -> Electric Cyan-Blue -> Bright Azure
  if (intensity < 0.55) {
    const t = intensity / 0.55;
    return {
      fill: lerpRgb([20, 136, 152], [2, 132, 199], t),
      stroke: '#A5F3FC',
      glow: 'rgba(14, 165, 233, 0.48)',
      visualRole: 'stabilizer',
    };
  }
  const t = (intensity - 0.55) / 0.45;
  return {
    fill: lerpRgb([2, 132, 199], [14, 165, 233], t),
    stroke: '#BAE6FD',
    glow: 'rgba(14, 165, 233, 0.74)',
    visualRole: 'stabilizer',
  };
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
  const cycleDepth = 0.5 - 0.5 * Math.cos(Math.PI * rawP);
  const isCustom = Boolean(frame.isCustomPose);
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
    const { fill, stroke, glow, visualRole } = getActivationColor(act, role);
    const baseRoleName =
      role === 'prime'
        ? 'Protagonista'
        : role === 'synergist'
        ? 'Sinergico'
        : 'Stabilizzatore';
    const roleLabel =
      visualRole === 'inactive' ? `Inattivo (${baseRoleName})` : baseRoleName;

    result.push({
      id,
      name,
      latinName,
      role,
      visualRole,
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
  const lumbarCompCm = Math.abs(frame.lumbarCurveOffsetCm ?? 0);
  const asymNorm = clamp(
    (Math.abs(settings.unilateralBiasPct ?? 0) / 25) * 0.72 +
      (Math.abs(settings.ankleAsymmetryDeg ?? 0) / 12) * 0.45,
    0,
    1
  );
  const compHeelCm = frame.compensation
    ? Math.max(frame.compensation.leftHeelLiftCm, frame.compensation.rightHeelLiftCm)
    : 0;
  const barLoadKg = clamp(settings.barbellLoadKg ?? 100, 20, 350);
  const barbellLoadScale = clamp(1 + (barLoadKg - 100) * 0.00045, 0.96, 1.07);

  switch (exerciseId) {
    case 'squat': {
      const kneeDeg = frame.metrics.kneeAngleDeg ?? 120;
      const hipDeg = frame.metrics.hipAngleDeg ?? 120;
      const kneeDepth = isCustom ? clamp((170 - kneeDeg) / 96, 0.04, 1.08) : cycleDepth;
      const hipDepth = isCustom ? clamp((170 - hipDeg) / 106, 0.04, 1.08) : cycleDepth;
      const depth = isCustom ? Math.max(kneeDepth, hipDepth) : cycleDepth;
      const isConcentric = !isCustom && p > 0.48 && p < 0.96;
      const isEccentric = !isCustom && p > 0.04 && p <= 0.48;
      const stickingWave = isConcentric ? Math.sin(clamp((p - 0.48) / 0.46, 0, 1) * Math.PI) : 0;
      const concentricFactor = isCustom
        ? 1.0
        : isConcentric
        ? 1.0 + 0.14 * stickingWave
        : 0.86;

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

      const barQuadMult = isHighBar ? 1.22 : 0.74;
      const barGluteMult = isHighBar ? 0.88 : 1.18;
      const barErectorMult = isHighBar ? 0.68 : 1.24;
      const barHamMult = isHighBar ? 0.64 : 1.22;
      const heelQuadBoost = 1 + heelCm * 0.065;
      const heelHipMod = 1 - heelCm * 0.04;

      const faultErectorBoost =
        (fault === 'butt_wink' ? 1.32 : 1.0) * (1 + clamp(lumbarCompCm * 0.032, 0, 0.28));
      const faultGluteMod = fault === 'knee_valgus' ? 0.76 : fault === 'butt_wink' ? 0.86 : 1.0;
      const faultQuadMod = fault === 'knee_valgus' ? 1.08 : 1.0;

      const kneeDrive = isCustom ? clamp(kneeMoment / 14.5, 0.4, 1.48) : clamp(kneeMoment / 14.5, 0.45, 1.35);
      const hipDrive = isCustom ? clamp(hipMoment / 22, 0.35, 1.48) : clamp(hipMoment / 22, 0.35, 1.35);

      const quadAct =
        (0.22 + 0.65 * Math.pow(kneeDepth, 0.86) * kneeDrive) *
        barQuadMult *
        stanceQuadMod *
        heelQuadBoost *
        faultQuadMod *
        (1 + compHeelCm * 0.05) *
        barbellLoadScale *
        concentricFactor;

      const deepGluteBoost =
        settings.squatDepth === 'deep' || (isCustom && hipDepth > 0.95) ? 1.08 : 1.0;
      const gluteAct =
        (0.20 + 0.63 * Math.pow(hipDepth, 0.9) * hipDrive) *
        barGluteMult *
        deepGluteBoost *
        stanceGluteMod *
        heelHipMod *
        faultGluteMod *
        barbellLoadScale *
        (isConcentric ? 1.0 + 0.16 * stickingWave : isCustom ? 1.0 : 0.86);

      const torsoDepthDrive = isCustom
        ? Math.max(hipDepth * 0.72, clamp(torsoLean / 52, 0.15, 1.15))
        : depth;
      const erectorAct =
        (0.14 + 0.62 * Math.pow(torsoDepthDrive, 0.85) * clamp(torsoLean / 36, 0.45, 1.55)) *
        barErectorMult *
        faultErectorBoost *
        clamp(femurTorsoRatio / 0.83, 0.86, 1.18);

      const hamstringAct =
        (0.11 + 0.46 * Math.pow(hipDepth, 0.95) * hipDrive) *
        barHamMult *
        (isConcentric ? 1.08 : 0.9);

      const coreAct = (0.14 + 0.42 * depth) * (isHighBar ? 0.94 : 1.08);
      const calvesAct =
        (0.11 + 0.26 * kneeDepth) * (1 - heelCm * 0.12) * (1 + compHeelCm * 0.22);

      // Secondary & Deep Stabilizers in Squat:
      const depthBonus = settings.squatDepth === 'deep' ? 1.12 : settings.squatDepth === 'half' ? 0.74 : 1.0;
      const adductorAct =
        (0.12 + 0.50 * Math.pow(hipDepth, 0.94) * hipDrive) *
        (1 + stanceNorm * 0.34 + clamp(footAngleDeg - 15, -15, 25) * 0.005 + asymNorm * 0.14) *
        depthBonus *
        (isHighBar ? 0.92 : 1.08) *
        concentricFactor;

      const abductorAct =
        (0.12 + 0.34 * depth) *
        (1 + stanceNorm * 0.20 + clamp(footAngleDeg, -10, 35) * 0.005 + asymNorm * 0.22) *
        (fault === 'knee_valgus' ? 0.46 : 1.04);

      const hipFlexorAct =
        (0.11 + 0.34 * Math.pow(depth, 0.85)) *
        (isEccentric ? 1.24 : 0.84) *
        (settings.squatDepth === 'deep' ? 1.14 : 0.96);

      const obliqueAct =
        (0.13 + 0.38 * depth) * (isHighBar ? 0.96 : 1.12) * (1 + asymNorm * 0.22);

      const tibialisAct =
        (0.12 + 0.32 * depth) * (1 - heelCm * 0.14) * (isHighBar ? 1.12 : 0.88);

      // 6) Upper-back bar-shelf stabilizers: Rhomboids, Trapezius, Rotator Cuff
      const rhomboidAct = (0.13 + 0.38 * depth) * (isHighBar ? 0.96 : 1.18) * (1 + narrowGripFactor * 0.16);
      const trapAct = (0.14 + 0.36 * depth) * (isHighBar ? 1.14 : 0.94);
      const rotatorCuffAct = (0.12 + 0.30 * depth) * (isHighBar ? 0.88 : 1.2) * (1 + narrowGripFactor * 0.2);
      const neckAct = (0.11 + 0.2 * depth) * (isHighBar ? 1.05 : 1.15);

      // Primary movers (adapt dynamically to anomalous hip-dominant/good-morning or knee-dominant drags)
      const isHipDominant = isCustom && hipMoment > kneeMoment * 1.42 && (hipMoment > 22 || kneeDeg > 105);
      const squatQuadRole: MuscleRole =
        quadAct >= Math.max(0.75, gluteAct * 1.1) ||
        (!isHipDominant &&
          ((isHighBar && (stanceNorm < 0.45 || heelCm >= 1.0 || quadAct >= gluteAct * 0.92)) ||
            quadAct >= Math.max(0.48, gluteAct * 1.15) ||
            (isCustom && kneeMoment > hipMoment * 0.95 && kneeDeg < 115)))
          ? 'prime'
          : 'synergist';
      const squatGluteRole: MuscleRole =
        isHipDominant || !isHighBar || stanceNorm >= 0.45 || settings.squatDepth === 'deep' || hipDepth >= 0.92
          ? 'prime'
          : 'synergist';
      const squatAdductorRole: MuscleRole =
        stanceNorm > 0.3 || (isHipDominant && adductorAct >= 0.82) ? 'prime' : 'synergist';
      const squatErectorRole: MuscleRole =
        erectorAct >= 0.72 || (isCustom && torsoLean >= 42) || !isHighBar || fault === 'butt_wink'
          ? 'prime'
          : 'stabilizer';
      add('quadriceps', 'Quadricipiti', 'Quadriceps Femoris', squatQuadRole, quadAct, 'primary');
      add('gluteus', 'Gluteo Massimo', 'Gluteus Maximus', squatGluteRole, gluteAct, 'primary');
      add('adductors', 'Adduttori dell’Anca', 'Adductor Magnus & Longus', squatAdductorRole, adductorAct, 'primary');
      add('erector', 'Erettori Spinali', 'Erector Spinae', squatErectorRole, erectorAct, 'primary');
      add('hamstrings', 'Femorali / Ischiocrurali', 'Biceps Femoris', isHipDominant || !isHighBar ? 'synergist' : 'stabilizer', hamstringAct, 'primary');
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
      const elbowDeg = frame.metrics.elbowAngleDeg ?? 90;
      const shoulderDeg = frame.metrics.shoulderAngleDeg ?? 55;
      const shMoment = frame.metrics.shoulderMomentArmCm ?? 8;
      const depth = isCustom ? clamp((168 - elbowDeg) / 92, 0.04, 1.05) : cycleDepth;
      const isConcentric = !isCustom && p > 0.48 && p < 0.96;
      const pushWave = isConcentric ? Math.sin(clamp((p - 0.48) / 0.46, 0, 1) * Math.PI) : 0;
      const concentricFactor = isCustom ? 1.0 : isConcentric ? 1.0 + 0.14 * pushWave : 0.84;

      const boardCm = settings.benchBoardCm || 0;
      const archMod = settings.benchArch === 'high' ? 0.92 : settings.benchArch === 'flat' ? 1.05 : 1.0;
      const archBoost = settings.benchArch === 'high' ? 1.24 : settings.benchArch === 'moderate' ? 1.08 : 0.86;

      const gripCm = clamp(settings.benchGripWidthCm || 62, 40, 82);
      const gripNorm = clamp((gripCm - 42) / 38, 0, 1);
      const customFlareBoost = isCustom ? 1 + clamp((shoulderDeg - 64) / 32, 0, 0.38) : 1.0;
      const customShMomentMod = isCustom ? clamp(0.82 + shMoment / 26, 0.78, 1.32) : 1.0;
      const gripPecBias = lerp(0.64, 1.22, gripNorm) * (isCustom ? lerp(1.06, 0.86, clamp((shoulderDeg - 65) / 30, 0, 1)) : 1.0);
      const gripTriBias = lerp(1.28, 0.62, gripNorm);
      const gripDeltBias =
        lerp(0.94, 1.08, gripNorm) *
        (fault === 'elbow_flare_90' ? 1.32 : 1.0) *
        customFlareBoost *
        customShMomentMod;

      const boardTriBoost = 1 + boardCm * 0.032;
      const boardPecMod = 1 - boardCm * 0.042;
      const faultForeBoost = fault === 'wrist_collapse' ? 1.48 : 1.0;

      const pecDepthCurve = Math.pow(depth, 0.78);
      const triPushCurve =
        clamp((155 - elbowDeg) / 78, 0.12, 1.0) * (0.45 + 0.55 * (isConcentric ? 1.0 : depth));
      const triActiveWindow = depth < 0.08 ? lerp(0.82, 1.0, depth / 0.08) : 1.0;

      const barOverHeadBias = isCustom
        ? clamp((frame.joints.wrist.x - frame.joints.shoulder.x + 2) / 22, -0.4, 1.0)
        : 0;
      const hipBridgeLiftBoost = isCustom
        ? clamp((frame.joints.hip.y - 51) / 14, 0, 0.45)
        : 0;

      const pecAct =
        (0.25 + 0.67 * pecDepthCurve) *
        gripPecBias *
        boardPecMod *
        archMod *
        (1 - Math.max(0, barOverHeadBias) * 0.22 + (barOverHeadBias < 0 ? 0.08 : 0)) *
        barbellLoadScale *
        concentricFactor;

      const tricepsAct =
        (0.26 + 0.64 * triPushCurve) *
        gripTriBias *
        boardTriBoost *
        triActiveWindow *
        (1 + (barOverHeadBias < 0 ? Math.abs(barOverHeadBias) * 0.22 : 0)) *
        barbellLoadScale *
        (isConcentric ? 1.0 + 0.18 * pushWave : isCustom ? 1.0 : 0.86);

      const deltAct =
        (0.16 + 0.56 * Math.pow(depth, 0.85)) *
        gripDeltBias *
        (1 + Math.max(0, barOverHeadBias) * 0.38) *
        barbellLoadScale *
        concentricFactor;

      const latAct =
        (0.12 + 0.34 * depth) *
        archBoost *
        (1 + (barOverHeadBias < 0 ? Math.abs(barOverHeadBias) * 0.32 : 0));
      const foreAct = (0.12 + 0.28 * depth) * faultForeBoost * (isConcentric ? 1.12 : 0.92);

      // Secondary & Deep Stabilizers in Bench Press:
      const benchShMobDeficit = Math.max(0, 165 - (settings.shoulderMobilityDeg ?? 180)) * depth;
      const rotatorCuffAct =
        (0.12 + 0.36 * depth) *
        lerp(0.92, 1.1, gripNorm) *
        (fault === 'elbow_flare_90' ? 1.32 : 1.0) *
        clamp(customFlareBoost, 1.0, 1.18) *
        (1 + Math.max(0, barOverHeadBias) * 0.18) *
        (1 + benchShMobDeficit * 0.012 + asymNorm * 0.2);
      // 2) Serratus Anterior & Pec Minor: scapular control at lockout & active press
      const serratusAct =
        (0.11 + 0.26 * (0.25 + 0.75 * Math.pow(depth, 0.72))) *
        concentricFactor *
        (1 + asymNorm * 0.16);
      // 3) Rhomboids & Mid Trapezius: scapular retraction pinned to bench
      const rhomboidAct = (0.12 + 0.38 * depth) * archBoost;
      // 4) Biceps Brachii (long head dynamic humeral head stabilizer during eccentric)
      const bicepsAct = (0.1 + 0.3 * depth) * (isConcentric ? 0.88 : 1.18);
      // 5) Obliques & Core + Dynamic Leg Drive (Glutes, Quads, Abductors, Adductors)
      const obliqueAct = (0.16 + 0.28 * depth) * archBoost * (1 + asymNorm * 0.24);
      const erectorAct =
        (0.14 + 0.28 * depth) *
        (settings.benchArch === 'high' ? 1.48 : settings.benchArch === 'moderate' ? 1.06 : 0.65) *
        (1 + hipBridgeLiftBoost * 1.1);
      const benchStanceNorm = clamp(((settings.benchStanceWidthCm || 56) - 32) / 52, 0, 1);
      const benchFootExtNorm = clamp((clamp(settings.footAngleDeg ?? 18, -15, 45) + 15) / 60, 0, 1);
      const legDriveBase =
        (0.16 + 0.34 * depth) *
        archBoost *
        (1 + hipBridgeLiftBoost * 1.25) *
        (isConcentric ? 1.12 : 0.92);
      const gluteLegDrive = legDriveBase * (0.86 + 0.34 * benchStanceNorm + 0.14 * benchFootExtNorm);
      const quadLegDrive = legDriveBase * (1.24 - 0.38 * benchStanceNorm);
      const abductorLegDrive =
        legDriveBase * (0.68 + 0.48 * benchStanceNorm + 0.24 * benchFootExtNorm);
      const adductorLegDrive = legDriveBase * (0.52 + 0.56 * benchStanceNorm);

      // Primary movers (adapt dynamically if bar drifts over neck/face or hips bridge heavily)
      const benchDeltPrime =
        fault === 'elbow_flare_90' ||
        (isCustom && ((shoulderDeg > 76 && deltAct >= 0.56) || (barOverHeadBias > 0.2 && deltAct >= pecAct * 1.1)));
      add('pectorals', 'Gran Pettorale', 'Pectoralis Major', gripNorm < 0.28 && !benchDeltPrime ? 'synergist' : 'prime', pecAct, 'primary');
      add('triceps', 'Tricipite Brachiale', 'Triceps Brachii', gripNorm > 0.72 && !benchDeltPrime ? 'synergist' : 'prime', tricepsAct, 'primary');
      add('deltoids', 'Deltoide Anteriore', 'Deltoideus Pars Clavicularis', benchDeltPrime ? 'prime' : 'synergist', deltAct, 'primary');
      add('lats', 'Gran Dorsale (Setup)', 'Latissimus Dorsi', 'stabilizer', latAct, 'primary');
      add('forearms', 'Flessori Avambraccio', 'Forearm Flexors', 'stabilizer', foreAct, 'primary');

      // Secondary & Deep Stabilizers
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Subscapularis & Infraspinatus', fault === 'elbow_flare_90' || benchDeltPrime ? 'synergist' : 'stabilizer', rotatorCuffAct, 'secondary');
      add('serratus', 'Gran Dentato (Serrato Ant.)', 'Serratus Anterior & Pec Minor', 'stabilizer', serratusAct, 'secondary');
      add('rhomboids', 'Romboidi (Retrazione)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('biceps', 'Bicipite (Stab. Omerale)', 'Biceps Brachii Caput Longum', 'stabilizer', bicepsAct, 'secondary');
      add('obliques', 'Obliqui & Core', 'Obliquus Externus/Internus', 'stabilizer', obliqueAct, 'secondary');
      add('erector', 'Erettori (Arco Toracico)', 'Erector Spinae', hipBridgeLiftBoost > 0.25 ? 'synergist' : 'stabilizer', erectorAct, 'secondary');
      add('gluteus', 'Glutei (Leg Drive)', 'Gluteus Maximus', hipBridgeLiftBoost > 0.25 ? 'synergist' : 'stabilizer', gluteLegDrive, 'secondary');
      add('quadriceps', 'Quadricipiti (Leg Drive)', 'Quadriceps Femoris', 'stabilizer', quadLegDrive, 'secondary');
      add('abductors', 'Abduttori Anca (Spinta Piedi)', 'Gluteus Medius & TFL', 'stabilizer', abductorLegDrive, 'secondary');
      add('adductors', 'Adduttori (Stabilità Leg Drive)', 'Adductor Magnus & Longus', 'stabilizer', adductorLegDrive, 'secondary');
      break;
    }

    case 'deadlift': {
      const isConcentricPull = !isCustom && p >= 0.02 && p <= 0.52;
      const pullEffort = isCustom ? 1.0 : isConcentricPull ? 1.08 : 0.82;
      const standingBarEst = Math.max(
        52,
        8 + anthro.tibiaCm + anthro.femurCm + anthro.torsoCm - (anthro.upperArmCm + anthro.forearmCm)
      );
      const barFloorCm = settings.deadliftPlateRadiusCm || 22.5;
      const liftHeight = isCustom
        ? clamp((frame.metrics.barHeightCm - barFloorCm) / Math.max(20, standingBarEst - barFloorCm), 0, 1)
        : cycleDepth;
      const depth = liftHeight;
      const hipMoment = frame.metrics.hipMomentArmCm ?? 24;
      const kneeMoment = frame.metrics.kneeMomentArmCm ?? 15;
      const kneeDeg = frame.metrics.kneeAngleDeg ?? 135;
      const shoulderDeg = frame.metrics.shoulderAngleDeg ?? 45;
      const torsoLean = frame.metrics.torsoLeanDeg ?? 50;
      const isSumo = settings.deadliftStyle === 'sumo';
      const gripCm = clamp(settings.deadliftGripWidthCm || 50, 36, 78);
      const wideGripFactor = clamp((gripCm - 46) / 30, 0, 1);

      const offFloorFactor = clamp(1.0 - liftHeight * 0.82, 0.16, 1.0);
      const midToLockout = Math.sin(clamp(liftHeight, 0.08, 0.95) * Math.PI);
      const hipDriveCurve =
        0.35 + 0.65 * Math.pow(liftHeight, 0.72) * (1.0 - 0.35 * Math.pow(liftHeight, 4));
      const setupIdleDamp = isCustom ? 1.0 : p < 0.03 || p > 0.97 ? 0.68 : 1.0;

      const roundErectorBoost =
        (fault === 'lumbar_rounding' ? 1.38 : fault === 'bar_drift' ? 1.24 : 1.0) *
        (1 + clamp(lumbarCompCm * 0.036, 0, 0.34));
      const roundGluteMod =
        (fault === 'lumbar_rounding' ? 0.76 : 1.0) * (1 - clamp(lumbarCompCm * 0.018, 0, 0.16));
      const roundQuadMod = fault === 'lumbar_rounding' ? 0.7 : 1.0;

      const customQuadKneeScale = isCustom
        ? clamp((174 - kneeDeg) / 56, 0.24, 1.35) * clamp(kneeMoment / 18, 0.55, 1.32)
        : 1.0;
      const quadAct =
        (0.14 + 0.76 * offFloorFactor) *
        (isSumo ? 1.15 : 0.56) *
        customQuadKneeScale *
        roundQuadMod *
        pullEffort *
        setupIdleDamp;

      const gluteAct =
        (0.18 + 0.74 * hipDriveCurve) *
        clamp(hipMoment / 22, 0.86, 1.26) *
        (isSumo ? 1.12 : 1.02) *
        roundGluteMod *
        barbellLoadScale *
        pullEffort *
        setupIdleDamp;

      const customStiffLegHamBoost = isCustom
        ? clamp(1 + (kneeDeg - 135) / 85, 0.85, 1.28) * clamp(hipMoment / 26, 0.86, 1.25)
        : 1.0;
      const hamstringAct =
        (0.16 + 0.74 * (0.65 * offFloorFactor + 0.45 * midToLockout)) *
        (isSumo ? 0.62 : 1.14) *
        customStiffLegHamBoost *
        (fault === 'bar_drift' ? 1.14 : 1.0) *
        barbellLoadScale *
        pullEffort *
        setupIdleDamp;

      const customErectorMomentBoost = isCustom ? clamp(hipMoment / 26, 0.78, 1.48) : 1.0;
      const erectorAct =
        (0.18 + 0.72 * clamp(torsoLean / 44, 0.25, 1.36) * (0.55 + 0.45 * offFloorFactor)) *
        (isSumo ? 0.62 : 1.18) *
        customErectorMomentBoost *
        (1 + wideGripFactor * 0.12) *
        roundErectorBoost *
        barbellLoadScale *
        pullEffort *
        setupIdleDamp;

      const customBarDriftLatBoost = isCustom ? 1 + clamp((shoulderDeg - 38) / 42, 0, 0.42) : 1.0;
      const latAct =
        (0.2 + 0.44 * (0.5 + 0.5 * offFloorFactor)) *
        (isSumo ? 0.88 : 1.08) *
        customBarDriftLatBoost *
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
        (1 + asymNorm * 0.22) *
        setupIdleDamp;

      // 3) Trapezius & Rhomboids: heavy isometric scapular anti-protraction load!
      const trapAct =
        (0.24 + 0.48 * (0.4 + 0.6 * midToLockout)) *
        (1 + wideGripFactor * 0.24 + asymNorm * 0.14) *
        pullEffort *
        setupIdleDamp;
      const rhomboidAct =
        (0.22 + 0.42 * (0.45 + 0.55 * midToLockout)) *
        (1 + wideGripFactor * 0.22) *
        (fault === 'bar_drift' ? 1.15 : 1.0) *
        setupIdleDamp;

      // 4) Obliques & Core Bracing + Brachialis (isometric elbow) + Calves/Tibialis + Rotator Cuff
      const obliqueAct =
        (0.2 + 0.44 * (0.5 + 0.5 * offFloorFactor)) * (1 + asymNorm * 0.28) * setupIdleDamp;
      const coreAct = (0.18 + 0.36 * (0.5 + 0.5 * offFloorFactor)) * setupIdleDamp;
      const brachialisAct = (0.18 + 0.3 * (0.4 + 0.6 * midToLockout)) * setupIdleDamp;
      const rotatorCuffAct = (0.16 + 0.28 * (0.5 + 0.5 * midToLockout)) * setupIdleDamp;
      const calvesAct = (0.14 + 0.3 * offFloorFactor) * setupIdleDamp;
      const tibialisAct = (0.12 + 0.24 * offFloorFactor) * (isSumo ? 1.12 : 0.92) * setupIdleDamp;
      const neckAct = (0.16 + 0.22 * (0.5 + 0.5 * midToLockout)) * setupIdleDamp;

      // Primary movers (dynamically reflect squatty vs stiff-leg vs bar-drift drags)
      const dlErectorRole: MuscleRole =
        isSumo && fault === 'none' && (!isCustom || erectorAct < 0.72)
          ? 'stabilizer'
          : erectorAct >= 0.68 || !isSumo
          ? 'prime'
          : 'synergist';
      const dlQuadRole: MuscleRole =
        isSumo || (isCustom && kneeDeg < 118 && quadAct >= 0.68)
          ? 'prime'
          : quadAct >= 0.36
          ? 'synergist'
          : 'stabilizer';
      add('gluteus', 'Gluteo Massimo', 'Gluteus Maximus', 'prime', gluteAct, 'primary');
      add('hamstrings', 'Femorali / Ischiocrurali', 'Hamstrings', isSumo ? 'synergist' : 'prime', hamstringAct, 'primary');
      add('erector', 'Erettori Spinali', 'Erector Spinae', dlErectorRole, erectorAct, 'primary');
      add('quadriceps', 'Quadricipiti (Spinta a Terra)', 'Quadriceps Femoris', dlQuadRole, quadAct, 'primary');
      add('adductors', 'Adduttori dell’Anca', 'Adductor Magnus & Longus', isSumo ? 'prime' : 'synergist', adductorAct, 'primary');
      add('lats', 'Gran Dorsale', 'Latissimus Dorsi', isCustom && shoulderDeg >= 58 ? 'prime' : 'synergist', latAct, 'primary');

      // Secondary & Deep Stabilizers
      add('trapezius', 'Trapezio (Tenuta Carico)', 'Trapezius', 'synergist', trapAct, 'secondary');
      if (isCustom && shoulderDeg >= 55) {
        add(
          'deltoids',
          'Deltoide (Controllo Deriva)',
          'Deltoideus',
          'synergist',
          0.34 + clamp((shoulderDeg - 52) / 35, 0, 0.52),
          'secondary'
        );
      }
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
      const elbowDeg = frame.metrics.elbowAngleDeg ?? 90;
      const shMoment = frame.metrics.shoulderMomentArmCm ?? 6;
      const torsoLean = Math.abs(frame.metrics.torsoLeanDeg ?? 6);
      const depth = isCustom ? clamp((elbowDeg - 26) / 142, 0.04, 1.0) : cycleDepth;
      const isPushing = !isCustom && p >= 0.02 && p <= 0.52;
      const pushBoost = isCustom ? 1.0 : isPushing ? 1.1 : 0.82;
      const gripCm = clamp(settings.ohpGripWidthCm || 54, 40, 76);
      const gripNorm = clamp((gripCm - 42) / 32, 0, 1);

      const customForwardShiftBoost = isCustom ? clamp(0.88 + shMoment / 22, 0.85, 1.38) : 1.0;
      const customLaybackErectorBoost = isCustom ? 1 + clamp((torsoLean - 12) / 18, 0, 0.85) : 1.0;
      const gripDeltBias =
        lerp(0.84, 1.18, gripNorm) *
        (fault === 'bar_forward' ? 1.22 : 1.0) *
        customForwardShiftBoost;
      const gripTriBias = lerp(1.26, 0.64, gripNorm);
      const gripTrapBias = lerp(0.82, 1.18, gripNorm);

      const rackIdleDamp = isCustom ? 1.0 : p < 0.03 || p > 0.97 ? 0.55 : 1.0;
      const midPressCurve = 0.56 + 0.44 * Math.sin(clamp(depth, 0.1, 0.92) * Math.PI);
      const tricepsExtensionFactor = clamp((elbowDeg - 65) / 105, 0.08, 1.0);

      const deltAct =
        (0.22 + 0.7 * midPressCurve) * gripDeltBias * barbellLoadScale * pushBoost * rackIdleDamp;

      const tricepsAct =
        (0.15 + 0.7 * tricepsExtensionFactor * (0.45 + 0.55 * depth)) *
        gripTriBias *
        barbellLoadScale *
        pushBoost *
        rackIdleDamp;

      const trapAct =
        (0.12 + 0.54 * Math.pow(depth, 1.15)) *
        lerp(0.84, 1.14, gripNorm) *
        (isPushing ? 1.04 : isCustom ? 1.0 : 0.88) *
        rackIdleDamp;

      const ohpMobHyperext = fault !== 'lumbar_hyperext' && lumbarCompCm > 1.5;
      const erectorMobBoost = ohpMobHyperext ? 1 + clamp(lumbarCompCm * 0.085, 0, 0.72) : 1.0;

      const coreAct =
        (0.2 + 0.36 * depth) *
        (fault === 'lumbar_hyperext' ? 0.72 : ohpMobHyperext ? 0.82 : 1.0) *
        rackIdleDamp;
      const erectorAct =
        (0.16 + 0.34 * depth) *
        (fault === 'lumbar_hyperext' ? 1.85 : erectorMobBoost) *
        customLaybackErectorBoost *
        rackIdleDamp;
      const gluteAct = (0.16 + 0.28 * depth) * rackIdleDamp;

      // Secondary & Deep Stabilizers in Military Press:
      // 1) Serratus Anterior: critical upward scapular rotator overhead!
      const serratusAct = (0.18 + 0.54 * Math.pow(depth, 0.95)) * pushBoost * rackIdleDamp;
      // 2) Rotator Cuff (Supraspinatus, Infraspinatus, Subscapularis): overhead humeral centration
      const rotatorCuffAct =
        (0.16 + 0.42 * midPressCurve) *
        (fault === 'bar_forward' ? 1.24 : 1.0) *
        (1 + clamp(lumbarCompCm * 0.032, 0, 0.2) + asymNorm * 0.2) *
        clamp(customForwardShiftBoost, 0.9, 1.2) *
        rackIdleDamp;
      // 3) Upper Pectoralis (clavicular head assists initial drive & incline layback)
      const upperPecAct =
        (0.16 + 0.42 * (1 - depth * 0.55)) *
        lerp(1.14, 0.86, gripNorm) *
        (isCustom ? 1 + clamp((torsoLean - 10) / 22, 0, 0.55) : 1.0) *
        pushBoost *
        rackIdleDamp;
      // 4) Obliques, Rhomboids, Forearms, Neck, Hip Abductors & Calves (full-body standing pillar)
      const obliqueAct =
        (0.2 + 0.38 * depth) *
        (fault === 'lumbar_hyperext' ? 0.78 : 1.08) *
        (1 + asymNorm * 0.26) *
        rackIdleDamp;
      const rhomboidAct = (0.16 + 0.28 * depth) * rackIdleDamp;
      const foreAct = (0.18 + 0.26 * midPressCurve) * rackIdleDamp;
      const neckAct = (0.14 + 0.24 * depth) * (fault === 'lumbar_hyperext' ? 1.32 : 1.0) * rackIdleDamp;
      const abductorAct = (0.14 + 0.24 * depth) * rackIdleDamp;
      const calvesAct = (0.12 + 0.22 * depth) * rackIdleDamp;

      // Primary movers (escalate erectors cleanly when torso leans back into lumbar hyperextension)
      const ohpErectorOverload = fault === 'lumbar_hyperext' || (isCustom && (torsoLean >= 16 || erectorAct >= 0.72));
      const ohpErectorRole: MuscleRole = ohpErectorOverload
        ? 'prime'
        : isCustom && (torsoLean >= 10 || erectorAct >= 0.52)
        ? 'synergist'
        : 'stabilizer';
      add('deltoids', 'Deltoidi (Ant. & Lat.)', 'Deltoideus', 'prime', deltAct, 'primary');
      add('triceps', 'Tricipite Brachiale', 'Triceps Brachii', gripNorm > 0.72 ? 'synergist' : 'prime', tricepsAct, 'primary');
      add('trapezius', 'Trapezio Superiore', 'Trapezius Pars Descendens', 'synergist', trapAct, 'primary');
      add('serratus', 'Gran Dentato (Rot. Scapolare)', 'Serratus Anterior', 'synergist', serratusAct, 'primary');
      if (ohpErectorRole !== 'stabilizer') {
        add('erector', 'Erettori (Sovraccarico L5)', 'Erector Spinae', ohpErectorRole, erectorAct, 'primary');
      }
      add('core', 'Core & Addominali', 'Rectus Abdominis', 'stabilizer', coreAct, 'primary');

      // Secondary & Deep Stabilizers
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Supraspinatus & Infraspinatus', fault === 'bar_forward' || (isCustom && shMoment > 14) ? 'synergist' : 'stabilizer', rotatorCuffAct, 'secondary');
      add('pectorals', 'Pettorale Clavicolare', 'Pectoralis Major Clavicularis', 'synergist', upperPecAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      if (ohpErectorRole === 'stabilizer') {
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
      const isPulling = !isCustom && p >= 0.02 && p <= 0.52;
      const pullBoost = isCustom ? 1.0 : isPulling ? 1.12 : 0.82;
      const elbowDeg = frame.metrics.elbowAngleDeg ?? 120;
      const shoulderDeg = frame.metrics.shoulderAngleDeg ?? 110;
      const hipDeg = frame.metrics.hipAngleDeg ?? 172;

      // Actual 3D joint closures measured from the kinematic solver
      const shoulderExtensionFrac = clamp((172 - shoulderDeg) / 135, 0, 1);
      const elbowFlexFrac = clamp((172 - elbowDeg) / 138, 0, 1);
      const depth = isCustom ? Math.max(shoulderExtensionFrac, elbowFlexFrac) : cycleDepth;
      const pullDrive = Math.pow(
        clamp(0.42 * depth + 0.58 * Math.max(shoulderExtensionFrac, elbowFlexFrac), 0, 1),
        0.88
      );
      const hollowLSit = isCustom ? clamp((165 - hipDeg) / 68, 0, 1) : 0;
      const swingCoreBoost = isCustom ? 1 + clamp(Math.abs(frame.com.x) / 22, 0, 0.45) + hollowLSit * 0.4 : 1.0;

      const gripCm = clamp(settings.pullupGripWidthCm || 54, 34, 88);
      const gripNorm = clamp((gripCm - 36) / 48, 0, 1);
      const loadBoost = 1 + clamp((settings.pullupAddedKg || 0) / 80, 0, 0.16);

      const faultLatMod = fault === 'neck_poke' ? 0.66 : fault === 'kipping_swing' ? 0.82 : 1.0;
      const faultTrapBoost = fault === 'neck_poke' ? 1.42 : 1.0;
      const wideLatBoost = lerp(0.84, 1.16, gripNorm) * faultLatMod;
      const narrowBicepBoost = lerp(1.18, 0.72, gripNorm);
      const scapularGripBoost = lerp(0.78, 1.16, gripNorm) * faultTrapBoost;

      const latDrive = 0.55 * pullDrive + 0.45 * shoulderExtensionFrac;
      const armDrive = 0.45 * pullDrive + 0.55 * elbowFlexFrac;

      const latAct = (0.20 + 0.70 * latDrive) * wideLatBoost * pullBoost * loadBoost;
      const bicepsAct = (0.14 + 0.64 * armDrive) * narrowBicepBoost * pullBoost * loadBoost;
      // Pronated pull-ups recruit Brachialis & Brachioradialis strongly!
      const brachialisAct =
        (0.18 + 0.67 * armDrive) * lerp(1.14, 0.84, gripNorm) * pullBoost * loadBoost;
      const trapAct = (0.14 + 0.50 * pullDrive) * scapularGripBoost * pullBoost;
      const rhomboidAct =
        (0.14 + 0.48 * pullDrive) *
        lerp(0.82, 1.10, gripNorm) *
        (fault === 'neck_poke' ? 0.74 : 1.0) *
        pullBoost;
      const postDeltAct = (0.12 + 0.52 * latDrive) * lerp(0.86, 1.14, gripNorm) * pullBoost;
      const foreAct = (0.18 + 0.44 * pullDrive) * lerp(1.12, 0.94, gripNorm) * loadBoost;
      const coreAct =
        (0.18 + 0.34 * pullDrive) * (fault === 'kipping_swing' ? 1.38 : 1.0) * swingCoreBoost;

      // Secondary & Deep Stabilizers in Pull-up:
      // 1) Rotator Cuff (Infraspinatus, Subscapularis, Teres Minor): high shoulder stability
      const rotatorCuffAct =
        (0.2 + 0.48 * pullDrive) *
        (fault === 'neck_poke' ? 1.32 : 1.0) *
        (1 + clamp(lumbarCompCm * 0.035, 0, 0.22) + asymNorm * 0.24) *
        pullBoost;
      // 2) Pec Minor / Serratus & Lower Pec (scapular depression & humeral adduction assist)
      const serratusAct = (0.16 + 0.38 * pullDrive) * pullBoost;
      const pecAssistAct = (0.12 + 0.32 * latDrive) * lerp(1.16, 0.85, gripNorm) * pullBoost;
      // 3) Hip Flexors (Iliopsoas) & Obliques: holding forward leg pendulum / L-sit counterweight!
      const hipFlexorAct =
        (0.14 + 0.4 * pullDrive + hollowLSit * 0.34) *
        (fault === 'kipping_swing' ? 1.48 : 1.08) *
        swingCoreBoost;
      const obliqueAct =
        (0.18 + 0.34 * pullDrive) *
        (fault === 'kipping_swing' ? 1.32 : 1.0) *
        (1 + asymNorm * 0.28) *
        swingCoreBoost;
      // 4) Adductors & Neck stabilizers
      const adductorAct = 0.14 + 0.24 * pullDrive + hollowLSit * 0.18;
      const neckAct = (0.14 + 0.26 * pullDrive) * (fault === 'neck_poke' ? 1.75 : 0.92);

      // Primary movers (Gran Dorsale is prime; if L-sit hollow is dragged heavily, core/hip flexors escalate!)
      add('lats', 'Gran Dorsale & Grande Rotondo', 'Latissimus Dorsi & Teres Major', fault === 'neck_poke' ? 'synergist' : 'prime', latAct, 'primary');
      add('brachialis', 'Brachiale & Brachioradiale', 'Brachialis & Brachioradialis', 'prime', brachialisAct, 'primary');
      add('biceps', 'Bicipite Brachiale', 'Biceps Brachii', gripNorm > 0.65 ? 'synergist' : 'prime', bicepsAct, 'primary');
      add('rhomboids', 'Romboidi (Adduzione Scapole)', 'Rhomboideus Major/Minor', 'synergist', rhomboidAct, 'primary');
      add('trapezius', 'Trapezio Inferiore/Medio', 'Trapezius', 'synergist', trapAct, 'primary');
      add('deltoids', 'Deltoide Posteriore', 'Deltoideus Pars Spinalis', 'synergist', postDeltAct, 'primary');

      // Secondary & Deep Stabilizers
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Teres Minor', 'synergist', rotatorCuffAct, 'secondary');
      add('forearms', 'Avambracci & Presa', 'Finger & Wrist Flexors', 'stabilizer', foreAct, 'secondary');
      add('serratus', 'Gran Dentato & Piccolo Pett.', 'Serratus Anterior & Pec Minor', 'stabilizer', serratusAct, 'secondary');
      add('pectorals', 'Pettorale (Adduzione Omero)', 'Pectoralis Major', 'stabilizer', pecAssistAct, 'secondary');
      add('core', 'Core (Hollow Body)', 'Rectus Abdominis', hollowLSit > 0.5 ? 'synergist' : 'stabilizer', coreAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      add('hip_flexors', 'Flessori Anca (Equilibrio Gambe)', 'Iliopsoas & Sartorius', hollowLSit > 0.45 ? 'synergist' : 'stabilizer', hipFlexorAct, 'secondary');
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
