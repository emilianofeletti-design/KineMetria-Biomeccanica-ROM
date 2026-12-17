import {
  getActiveFaults,
  hasTechnicalFault,
  validateLimbAlignment,
  validatePressForearmAlignment,
} from './biomechanicsRules';
import {
  analyzeExerciseDynamics,
  computeManualPoseWork,
  getBenchChestAnchor,
  getConstrainedGripHalfCm,
  solveExerciseFrame,
} from './kinematics';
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

export const INACTIVE_ACTIVATION_THRESHOLD = 0.16;

export type RgbTuple = [number, number, number];

export interface MuscleInfo {
  id: string;
  name: string;
  latinName: string;
  role: MuscleRole;
  visualRole: MuscleVisualRole;
  roleLabel: string;
  category: MuscleCategory;
  activation: number; // 0.0 to 1.0 (instantaneous torque / lever-arm demand)
  color: string;
  strokeColor: string;
  glowColor: string;
  rgb: RgbTuple;
  emissiveHex: string;
  intensityPercent: number;
  workJ: number; // Live cumulative mechanical work in Joules (+ in concentric / manual, - in eccentric braking)
  repWorkJ: number; // Full concentric repetition mechanical work in Joules (>= 0)
  workSharePct: number; // % of total exercise mechanical work attributable to this muscle
  workPhase: 'concentric' | 'eccentric' | 'manual';
  isLiveManualWork: boolean; // true when workJ reflects live excursion of a manually dragged pose
  isIsometric: boolean; // true when active muscle primarily stabilizes (Δθ ≈ 0° or tendon-compliance dominant)
  romDeg: number; // Angular excursion (Δθ°) of primary driving joint(s) over the movement
  torqueNm: number; // Instantaneous individual muscle torque share (N·m) in this frame
  jointTorqueNm: number; // Total instantaneous joint torque (N·m) at primary driving joint
  internalMomentArmCm: number; // Physiological internal moment arm r_int(θ) in cm
  lineOfPullPct: number; // Geometric 3D Line of Pull alignment efficiency (0-100%)
  muscleForceN: number; // Estimated internal muscle/tendon tensile force τ / r_int (N)
  mechanicalFactorNote: string; // Active biomechanical, moment-arm & line-of-pull factors
}

/**
 * SINGLE SOURCE OF TRUTH for muscle role hues & light-to-dark effort ramps.
 * Consumed identically by the 3D BodyParts3D écorché rig, 2D SVG mannequin, and MuscleActivationPanel.
 * LIGHT = low instantaneous effort (small lever arm) -> DEEP DARK = peak lever-arm torque.
 */
export const MUSCLE_ROLE_PALETTE = {
  prime: {
    label: 'Protagonisti',
    low: [252, 165, 165] as RgbTuple,       // Pale Rose-Coral
    mid: [220, 38, 38] as RgbTuple,         // Vivid Crimson
    peak: [96, 7, 16] as RgbTuple,          // Deep Dark Burgundy
    strokeLow: [248, 113, 113] as RgbTuple,
    strokeMid: [153, 27, 27] as RgbTuple,
    strokePeak: [69, 10, 10] as RgbTuple,
    emissiveHex: '#2E0307',
    dotHex: '#DC2626',
    gradientCss: 'linear-gradient(90deg, #FCA5A5 0%, #DC2626 50%, #600710 100%)',
  },
  synergist: {
    label: 'Sinergici',
    low: [253, 224, 138] as RgbTuple,       // Pale Warm Amber
    mid: [234, 88, 12] as RgbTuple,         // Vivid Orange
    peak: [108, 36, 12] as RgbTuple,        // Deep Dark Burnt-Sienna
    strokeLow: [245, 158, 11] as RgbTuple,
    strokeMid: [154, 52, 18] as RgbTuple,
    strokePeak: [67, 20, 7] as RgbTuple,
    emissiveHex: '#331003',
    dotHex: '#EA580C',
    gradientCss: 'linear-gradient(90deg, #FDE08A 0%, #EA580C 50%, #6C240C 100%)',
  },
  stabilizer: {
    label: 'Stabilizzatori',
    low: [186, 230, 253] as RgbTuple,       // Pale Ice-Sky
    mid: [2, 132, 199] as RgbTuple,         // Vivid Cerulean
    peak: [10, 48, 82] as RgbTuple,         // Deep Dark Cobalt-Navy
    strokeLow: [56, 189, 248] as RgbTuple,
    strokeMid: [7, 89, 133] as RgbTuple,
    strokePeak: [8, 47, 73] as RgbTuple,
    emissiveHex: '#041729',
    dotHex: '#0284C7',
    gradientCss: 'linear-gradient(90deg, #BAE6FD 0%, #0284C7 50%, #0A3052 100%)',
  },
  inactive: {
    label: 'Inattivi (<16%)',
    low: [176, 170, 166] as RgbTuple,
    peak: [148, 140, 136] as RgbTuple,
    stroke: 'rgb(168, 162, 158)',
    emissiveHex: '#000000',
    dotHex: '#78716C',
    gradientCss: 'linear-gradient(90deg, #B0AAA6 0%, #948C88 100%)',
  },
} as const;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

export function formatWorkJ(workJ: number, showPlusForPositive = false): string {
  if (!Number.isFinite(workJ) || Math.abs(workJ) < 0.05) return '0 J';
  const sign = workJ < 0 ? '−' : showPlusForPositive ? '+' : '';
  const abs = Math.abs(workJ);
  if (abs < 10) return `${sign}${abs.toFixed(1)} J`;
  return `${sign}${Math.round(abs)} J`;
}

export function formatTorqueNm(torqueNm: number): string {
  if (!Number.isFinite(torqueNm) || torqueNm < 0.25) return '0 N·m';
  if (torqueNm < 10) return `${torqueNm.toFixed(1)} N·m`;
  return `${Math.round(torqueNm)} N·m`;
}

export function formatForceN(forceN: number): string {
  if (!Number.isFinite(forceN) || forceN < 1) return '0 N';
  return `${Math.round(forceN)} N`;
}

function lerpRgbTuple(c1: RgbTuple, c2: RgbTuple, t: number): RgbTuple {
  const k = clamp(t, 0, 1);
  return [
    Math.round(lerp(c1[0], c2[0], k)),
    Math.round(lerp(c1[1], c2[1], k)),
    Math.round(lerp(c1[2], c2[2], k)),
  ];
}

function rgbToCss(rgb: RgbTuple): string {
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

/**
 * Returns the single canonical RGB/CSS/emissive appearance for a muscle from its
 * kinesiological role + instantaneous effort [0.0 - 1.0].
 * Shared verbatim by 3D BodyParts3D shaders, 2D SVG overlays, and UI activation cards.
 */
export function getActivationColor(
  activation: number,
  role: MuscleRole = 'prime'
): {
  fill: string;
  stroke: string;
  glow: string;
  rgb: RgbTuple;
  emissiveHex: string;
  visualRole: MuscleVisualRole;
} {
  const a = clamp(activation, 0, 1);

  if (a < INACTIVE_ACTIVATION_THRESHOLD) {
    const t = a / INACTIVE_ACTIVATION_THRESHOLD;
    const rgb = lerpRgbTuple(
      MUSCLE_ROLE_PALETTE.inactive.low,
      MUSCLE_ROLE_PALETTE.inactive.peak,
      t
    );
    return {
      fill: rgbToCss(rgb),
      stroke: MUSCLE_ROLE_PALETTE.inactive.stroke,
      glow: 'rgba(120, 113, 108, 0.10)',
      rgb,
      emissiveHex: MUSCLE_ROLE_PALETTE.inactive.emissiveHex,
      visualRole: 'inactive',
    };
  }

  const intensity = clamp(
    (a - INACTIVE_ACTIVATION_THRESHOLD) / (1 - INACTIVE_ACTIVATION_THRESHOLD),
    0,
    1
  );
  const pal = MUSCLE_ROLE_PALETTE[role];
  const glowBase =
    role === 'prime'
      ? '185, 28, 28'
      : role === 'synergist'
      ? '194, 65, 12'
      : '2, 132, 199';

  if (intensity < 0.5) {
    const t = intensity / 0.5;
    const rgb = lerpRgbTuple(pal.low, pal.mid, t);
    const strokeRgb = lerpRgbTuple(pal.strokeLow, pal.strokeMid, t);
    return {
      fill: rgbToCss(rgb),
      stroke: rgbToCss(strokeRgb),
      glow: `rgba(${glowBase}, ${(0.16 + t * 0.28).toFixed(2)})`,
      rgb,
      emissiveHex: pal.emissiveHex,
      visualRole: role,
    };
  }

  const t = (intensity - 0.5) / 0.5;
  const rgb = lerpRgbTuple(pal.mid, pal.peak, t);
  const strokeRgb = lerpRgbTuple(pal.strokeMid, pal.strokePeak, t);
  return {
    fill: rgbToCss(rgb),
    stroke: rgbToCss(strokeRgb),
    glow: `rgba(${glowBase}, ${(0.44 + t * 0.34).toFixed(2)})`,
    rgb,
    emissiveHex: pal.emissiveHex,
    visualRole: role,
  };
}

/**
 * Biomechanical Lever-Arm & Joint-Torque Muscle Activation Engine
 * Computes instantaneous muscular effort across every primary and secondary muscle
 * directly from live joint torques (τ = F · d_lever) and moment arms in `frame.torques`,
 * rather than fixed cycle-depth / peak-contraction curves.
 */
function computeRawMuscleActivations(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  frame: KinematicFrame
): MuscleInfo[] {
  const p = frame.progress;
  const isCustom = Boolean(frame.isCustomPose);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const femurTorsoRatio = anthro.femurCm / Math.max(35, anthro.torsoCm);

  const getTorqueNm = (id: string): number =>
    frame.torques.find((t) => t.id === id)?.torqueNm ?? 0;
  const getMomentCm = (id: string): number =>
    frame.torques.find((t) => t.id === id)?.momentArmCm ?? 0;

  // Smooth response curve preserving wide light-to-dark dynamic range from near-zero lever arm to peak torque
  const torqueToEffort = (torqueNm: number, refNm: number): number => {
    const ratio = clamp(torqueNm / Math.max(8, refNm), 0, 1.32);
    return clamp(Math.pow(ratio, 0.86), 0, 1.18);
  };

  const result: MuscleInfo[] = [];

  const buildMuscleInfo = (
    id: string,
    name: string,
    latinName: string,
    role: MuscleRole,
    rawActivation: number,
    category: MuscleCategory = 'primary'
  ): MuscleInfo => {
    const act = clamp(rawActivation, 0.05, 0.99);
    const { fill, stroke, glow, rgb, emissiveHex, visualRole } = getActivationColor(act, role);
    const baseRoleName =
      role === 'prime'
        ? 'Protagonista'
        : role === 'synergist'
        ? 'Sinergico'
        : 'Stabilizzatore';
    const roleLabel =
      visualRole === 'inactive' ? `Inattivo (${baseRoleName})` : baseRoleName;

    return {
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
      rgb,
      emissiveHex,
      intensityPercent: Math.round(act * 100),
      workJ: 0,
      repWorkJ: 0,
      workSharePct: 0,
      workPhase: isCustom ? 'manual' : 'concentric',
      isLiveManualWork: isCustom,
      isIsometric: role === 'stabilizer',
      romDeg: 0,
      torqueNm: 0,
      jointTorqueNm: 0,
      internalMomentArmCm: 0,
      lineOfPullPct: 100,
      muscleForceN: 0,
      mechanicalFactorNote: '',
    };
  };

  const add = (
    id: string,
    name: string,
    latinName: string,
    role: MuscleRole,
    rawActivation: number,
    category: MuscleCategory = 'primary'
  ) => {
    result.push(buildMuscleInfo(id, name, latinName, role, rawActivation, category));
  };

  const activeFaults = getActiveFaults(settings);
  const hasFault = (id: Parameters<typeof hasTechnicalFault>[1]) =>
    hasTechnicalFault(settings, id);
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);
  const lumbarCompCm = Math.abs(frame.lumbarCurveOffsetCm ?? 0);
  const hasAsymTilt = hasFault('asym_tilt_overload');
  const rawAsymNorm = clamp(
    (Math.abs(settings.unilateralBiasPct ?? 0) / 25) * 0.72 +
      (Math.abs(settings.ankleAsymmetryDeg ?? 0) / 12) * 0.45,
    0,
    1
  );
  const asymNorm = hasAsymTilt ? Math.max(rawAsymNorm, 0.62) : rawAsymNorm;
  const hasIncompleteLockout = hasFault('incomplete_lockout');
  const compHeelCm = frame.compensation
    ? Math.max(frame.compensation.leftHeelLiftCm, frame.compensation.rightHeelLiftCm)
    : 0;
  const barLoadKg = clamp(settings.barbellLoadKg ?? 100, 20, 350);
  // Load intensity scales visual effort realistically between empty bar (20 kg) and heavy loads (180+ kg)
  const barbellLoadScale = clamp(0.8 + (barLoadKg / 125) * 0.25, 0.8, 1.14);

  switch (exerciseId) {
    case 'squat': {
      const kneeDeg = frame.metrics.kneeAngleDeg ?? 120;
      const hipDeg = frame.metrics.hipAngleDeg ?? 120;
      const torsoLean = frame.metrics.torsoLeanDeg ?? 25;
      const isConcentric = !isCustom && p > 0.5 && p < 0.96;
      const isEccentric = !isCustom && p > 0.04 && p <= 0.5;
      const phaseMult = isCustom
        ? 1.0
        : isConcentric
        ? 1.06
        : isEccentric
        ? 0.86
        : hasIncompleteLockout
        ? 0.9
        : 0.78;

      // Instantaneous joint torques & moment arms from the kinematic solver
      const hipTorque = getTorqueNm('hip');
      const kneeTorque = getTorqueNm('knee');
      const lumbarTorque = getTorqueNm('lumbar');
      const hipMoment = getMomentCm('hip') || (frame.metrics.hipMomentArmCm ?? 0);
      const kneeMoment = getMomentCm('knee') || (frame.metrics.kneeMomentArmCm ?? 0);

      // Anthropometry- & load-scaled reference torque capacities (peak anatomical lever arm)
      const hipRefNm = (barLoadKg + 0.55 * bwKg) * 9.81 * ((anthro.femurCm * 0.68) / 100);
      const kneeRefNm = (barLoadKg + 0.76 * bwKg) * 9.81 * ((anthro.femurCm * 0.42) / 100);
      const lumbarRefNm = (barLoadKg + 0.5 * bwKg) * 9.81 * ((anthro.torsoCm * 0.5) / 100);

      const hipEffort = torqueToEffort(hipTorque, hipRefNm);
      const kneeEffort = torqueToEffort(kneeTorque, kneeRefNm);
      const lumbarEffort = torqueToEffort(lumbarTorque, lumbarRefNm);
      const systemEffort = Math.max(hipEffort, kneeEffort, lumbarEffort);

      const isHighBar = settings.squatBarPos === 'high';
      const heelCm = settings.squatHeelLiftCm || 0;
      const stanceCm = clamp(settings.squatStanceWidthCm || 46, 24, 88);
      const gripCm = getConstrainedGripHalfCm('squat', anthro, settings) * 2;
      const stanceNorm = clamp((stanceCm - 46) / 36, -0.6, 1.0);
      const squatGripRatio = gripCm / Math.max(32, anthro.shoulderWidthCm || 42);
      const narrowGripFactor = clamp((1.75 - squatGripRatio) / 0.55, 0, 1);
      const squatShMobDeficit = Math.max(0, 165 - (settings.shoulderMobilityDeg ?? 180));

      const stanceQuadMod = 1 - stanceNorm * 0.14;
      const stanceGluteMod = 1 + stanceNorm * 0.18 + clamp(footAngleDeg - 15, -20, 25) * 0.003;
      const barQuadMult = isHighBar ? 1.12 : 0.82;
      const barGluteMult = isHighBar ? 0.92 : 1.12;
      const barErectorMult = isHighBar ? 0.78 : 1.16;
      const barHamMult = isHighBar ? 0.72 : 1.14;

      const hasButtWink = hasFault('butt_wink');
      const hasKneeValgus = hasFault('knee_valgus');
      const hasKneeVarus = hasFault('knee_varus');
      const hasForwardLean = hasFault('forward_lean_shift');
      const hasBackwardHeel = hasFault('backward_heel_shift');
      const hasHeelRise = hasFault('heel_rise');
      const hasGoodMorning = hasFault('good_morning_squat');
      const goodMorningConc =
        !isCustom && hasGoodMorning
          ? smoothstep(0.46, 0.64, p) * (1 - smoothstep(0.84, 0.98, p))
          : 0;

      const faultErectorBoost =
        (hasButtWink ? 1.24 : 1.0) *
        (hasForwardLean ? 1.16 : 1.0) *
        (hasGoodMorning ? 1.12 + 0.36 * goodMorningConc : 1.0) *
        (1 + clamp(lumbarCompCm * 0.028, 0, 0.24));
      const faultGluteMod =
        (hasKneeValgus ? 0.78 : 1.0) *
        (hasButtWink ? 0.88 : 1.0) *
        (hasHeelRise ? 0.92 : 1.0);

      // Every muscle scales directly with its crossing joint's instantaneous lever-arm torque!
      const quadAct =
        (0.05 + 0.88 * kneeEffort) *
        barQuadMult *
        stanceQuadMod *
        (1 + heelCm * 0.04 + compHeelCm * 0.04) *
        (hasKneeValgus ? 1.06 : 1.0) *
        (hasKneeVarus ? 0.93 : 1.0) *
        (hasBackwardHeel ? 0.92 : 1.0) *
        (hasGoodMorning ? 1 - 0.18 * goodMorningConc : 1.0) *
        (hasHeelRise ? 1.12 : 1.0) *
        barbellLoadScale *
        phaseMult;

      const gluteAct =
        (0.05 + 0.88 * hipEffort) *
        barGluteMult *
        stanceGluteMod *
        (1 - heelCm * 0.03) *
        faultGluteMod *
        barbellLoadScale *
        phaseMult;

      const erectorAct =
        (0.06 + 0.82 * lumbarEffort) *
        barErectorMult *
        faultErectorBoost *
        clamp(femurTorsoRatio / 0.83, 0.88, 1.15) *
        barbellLoadScale *
        phaseMult;

      const hamstringAct =
        (0.05 + 0.62 * hipEffort) *
        barHamMult *
        (hasForwardLean ? 1.12 : 1.0) *
        (hasBackwardHeel ? 1.12 : 1.0) *
        (hasGoodMorning ? 1.1 + 0.28 * goodMorningConc : 1.0) *
        barbellLoadScale *
        phaseMult;

      const adductorAct =
        (0.05 + 0.74 * hipEffort) *
        (1 + stanceNorm * 0.3 + clamp(footAngleDeg - 15, -15, 25) * 0.004 + asymNorm * 0.14) *
        (isHighBar ? 0.94 : 1.06) *
        (hasKneeVarus ? 0.82 : 1.0) *
        barbellLoadScale *
        phaseMult;

      const coreAct =
        (0.08 + 0.56 * Math.max(lumbarEffort, systemEffort * 0.75)) *
        (isHighBar ? 0.94 : 1.08) *
        barbellLoadScale;

      const abductorAct =
        (0.06 + 0.48 * hipEffort) *
        (1 + stanceNorm * 0.2 + clamp(footAngleDeg, -10, 35) * 0.004 + asymNorm * 0.22) *
        (hasKneeValgus ? 0.48 : hasKneeVarus ? 1.44 : 1.02);

      const hipFlexorAct =
        (0.05 + 0.42 * hipEffort) * (isEccentric ? 1.24 : 0.82);

      const obliqueAct =
        (0.07 + 0.5 * lumbarEffort) * (isHighBar ? 0.96 : 1.1) * (1 + asymNorm * 0.26);

      const calvesAct =
        (0.06 + 0.36 * kneeEffort) *
        (1 - heelCm * 0.12) *
        (1 + compHeelCm * 0.22) *
        (hasHeelRise ? 1.48 : hasForwardLean ? 1.26 : hasBackwardHeel ? 0.8 : 1.0);

      const tibialisAct =
        (0.05 + 0.42 * kneeEffort) *
        (1 - heelCm * 0.14) *
        (isHighBar ? 1.1 : 0.88) *
        (hasBackwardHeel ? 1.48 : hasHeelRise ? 1.22 : 1.0);

      // Upper-back bar-shelf: axial compression is always present, intensifies as torso leans forward (lumbarEffort)
      const shelfAxialBase = 0.14 * barbellLoadScale;
      const rhomboidAct =
        (shelfAxialBase + 0.4 * lumbarEffort) *
        (isHighBar ? 0.96 : 1.16) *
        (1 + narrowGripFactor * 0.22);
      const trapAct =
        (shelfAxialBase + 0.38 * lumbarEffort) *
        (isHighBar ? 1.14 : 0.94) *
        (1 + narrowGripFactor * 0.1);
      const rotatorCuffAct =
        (0.1 + 0.34 * lumbarEffort) *
        (isHighBar ? 0.88 : 1.18) *
        (1 + narrowGripFactor * 0.24 + squatShMobDeficit * 0.014 * (0.4 + narrowGripFactor) + asymNorm * 0.14);
      const neckAct = (0.08 + 0.24 * lumbarEffort) * (isHighBar ? 1.04 : 1.12);

      // Role classification: stable across automatic rep (no mid-rep orange/red flashing),
      // dynamically adapts in Posa Manuale when dragged into hip-dominant / good-morning postures
      const isHipDominant = isCustom && hipMoment > kneeMoment * 1.45 && (hipMoment > 20 || kneeDeg > 105);
      const squatQuadRole: MuscleRole =
        !isHipDominant &&
        (isHighBar || stanceNorm < 0.35 || heelCm >= 1.0 || hasHeelRise || quadAct >= gluteAct * 0.92)
          ? 'prime'
          : 'synergist';
      const squatGluteRole: MuscleRole =
        isHipDominant || !isHighBar || stanceNorm >= 0.35 || settings.squatDepth !== 'half'
          ? 'prime'
          : 'synergist';
      const squatAdductorRole: MuscleRole =
        stanceNorm > 0.3 || (isHipDominant && adductorAct >= 0.72) ? 'prime' : 'synergist';
      const squatErectorRole: MuscleRole =
        (isCustom && (erectorAct >= 0.68 || torsoLean >= 42)) ||
        !isHighBar ||
        hasButtWink ||
        hasForwardLean ||
        hasGoodMorning
          ? 'prime'
          : 'stabilizer';

      add('quadriceps', 'Quadricipiti', 'Quadriceps Femoris', squatQuadRole, quadAct, 'primary');
      add('gluteus', 'Gluteo Massimo', 'Gluteus Maximus', squatGluteRole, gluteAct, 'primary');
      add('adductors', 'Adduttori dell’Anca', 'Adductor Magnus & Longus', squatAdductorRole, adductorAct, 'primary');
      add('erector', 'Erettori Spinali', 'Erector Spinae', squatErectorRole, erectorAct, 'primary');
      add('hamstrings', 'Femorali / Ischiocrurali', 'Biceps Femoris', isHipDominant || !isHighBar || hasGoodMorning ? 'synergist' : 'stabilizer', hamstringAct, 'primary');
      add('core', 'Retto Addominale', 'Rectus Abdominis', 'stabilizer', coreAct, 'primary');

      add('abductors', 'Abduttori & Medio Gluteo', 'Gluteus Medius & TFL', hasKneeVarus ? 'synergist' : 'stabilizer', abductorAct, 'secondary');
      add('hip_flexors', 'Flessori Anca (Ileopsoas)', 'Iliopsoas & Sartorius', 'stabilizer', hipFlexorAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      add('calves', 'Polpacci (Gastrocnemio)', 'Gastrocnemius & Soleus', hasHeelRise ? 'synergist' : 'stabilizer', calvesAct, 'secondary');
      add('tibialis', 'Tibiale Anteriore & Peronieri', 'Tibialis Anterior', hasBackwardHeel ? 'synergist' : 'stabilizer', tibialisAct, 'secondary');
      add('rhomboids', 'Romboidi (Scaffale Barra)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('trapezius', 'Trapezio Superiore/Medio', 'Trapezius', 'stabilizer', trapAct, 'secondary');
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Subscapularis', 'stabilizer', rotatorCuffAct, 'secondary');
      add('neck', 'Stabilizzatori Cervicali', 'Sternocleidomastoid & Splenius', 'stabilizer', neckAct, 'secondary');
      break;
    }

    case 'bench': {
      const shoulderDeg = frame.metrics.shoulderAngleDeg ?? 55;
      const isConcentric = !isCustom && p > 0.5 && p < 0.96;
      const isEccentric = !isCustom && p > 0.04 && p <= 0.5;
      const phaseMult = isCustom
        ? 1.0
        : isConcentric
        ? 1.07
        : isEccentric
        ? 0.85
        : hasIncompleteLockout
        ? 0.9
        : 0.78;

      // Instantaneous shoulder & elbow lever-arm torques from solver
      const shTorque = getTorqueNm('shoulder');
      const elTorque = getTorqueNm('elbow');
      const shRefNm = (barLoadKg + 0.072 * bwKg) * 9.81 * ((anthro.upperArmCm * 0.54) / 100);
      const elRefNm = (barLoadKg + 0.025 * bwKg) * 9.81 * ((anthro.forearmCm * 0.56) / 100);

      const shEffort = torqueToEffort(shTorque, shRefNm);
      const elEffort = torqueToEffort(elTorque, elRefNm);
      const pressEffort = Math.max(shEffort, elEffort);

      const boardCm = settings.benchBoardCm || 0;
      const archMod = settings.benchArch === 'high' ? 0.94 : settings.benchArch === 'flat' ? 1.04 : 1.0;
      const archBoost = settings.benchArch === 'high' ? 1.24 : settings.benchArch === 'moderate' ? 1.08 : 0.86;
      const gripCm = getConstrainedGripHalfCm('bench', anthro, settings) * 2;
      const gripNorm = clamp((gripCm - 42) / 38, 0, 1);

      const hasBenchFlare = hasFault('elbow_flare_90');
      const hasExcessiveTuck = hasFault('excessive_tuck');
      const hasWristCollapse = hasFault('wrist_collapse');
      const hasProtractedBench = hasFault('protracted_shoulders');
      const hasGlutesOff = hasFault('glutes_off_bench');
      const hasHeadLiftBench = hasFault('head_lift_bench');
      const hasChestBounce = hasFault('chest_bounce');
      const bounceDipWindow =
        !isCustom && hasChestBounce
          ? smoothstep(0.36, 0.5, p) * (1 - smoothstep(0.5, 0.66, p))
          : 0;

      const benchGripHalf = gripCm / 2;
      const benchAlign = validatePressForearmAlignment(
        'bench',
        frame.joints.elbow,
        frame.joints.wrist,
        benchGripHalf,
        benchGripHalf,
        activeFaults
      );
      const benchOutOfLineBoost = benchAlign.isOutOfPressLine
        ? 1 + benchAlign.parasiticElbowFactor * 0.45
        : 1.0;

      const customFlareBoost = isCustom ? 1 + clamp((shoulderDeg - 64) / 32, 0, 0.36) : 1.0;
      const gripPecBias =
        lerp(0.7, 1.18, gripNorm) *
        (hasProtractedBench ? 0.85 : 1.0) *
        (hasExcessiveTuck ? 0.8 : 1.0) *
        (isCustom ? lerp(1.06, 0.86, clamp((shoulderDeg - 65) / 30, 0, 1)) : 1.0);
      const gripTriBias = lerp(1.22, 0.7, gripNorm) * (hasExcessiveTuck ? 1.2 : 1.0);
      const gripDeltBias =
        lerp(0.92, 1.1, gripNorm) *
        (hasBenchFlare ? 1.28 : 1.0) *
        (hasExcessiveTuck ? 1.24 : 1.0) *
        (hasProtractedBench ? 1.24 : 1.0) *
        (benchAlign.isOutOfPressLine ? 1 + benchAlign.parasiticElbowFactor * 0.18 : 1.0) *
        customFlareBoost;

      const benchAnchor = getBenchChestAnchor(anthro, settings);
      const hipLiftCm = Math.max(
        hasGlutesOff ? 3.5 : 0,
        frame.joints.hip.y - benchAnchor.hipYCm
      );

      const barOverHeadBias = isCustom
        ? clamp((frame.joints.wrist.x - frame.joints.shoulder.x + 2) / 22, -0.4, 1.0)
        : 0;
      const hipBridgeLiftBoost = clamp(hipLiftCm / 7.5, 0, 1.35);

      // Pectoralis & Deltoids track shoulder moment arm directly; Triceps track elbow moment arm directly!
      const pecAct =
        (0.05 + 0.88 * shEffort) *
        gripPecBias *
        (1 - boardCm * 0.03) *
        archMod *
        (1 - 0.22 * bounceDipWindow) *
        (1 - Math.max(0, barOverHeadBias) * 0.22 + (barOverHeadBias < 0 ? 0.08 : 0)) *
        barbellLoadScale *
        phaseMult;

      const tricepsAct =
        (0.05 + 0.88 * elEffort) *
        gripTriBias *
        (1 + boardCm * 0.025) *
        (1 - 0.18 * bounceDipWindow) *
        (1 + (barOverHeadBias < 0 ? Math.abs(barOverHeadBias) * 0.2 : 0)) *
        barbellLoadScale *
        phaseMult;

      const deltAct =
        (0.05 + 0.74 * shEffort) *
        gripDeltBias *
        (1 + Math.max(0, barOverHeadBias) * 0.34) *
        barbellLoadScale *
        phaseMult;

      const latAct =
        (0.06 + 0.46 * shEffort) *
        archBoost *
        (hasProtractedBench ? 0.72 : 1.0) *
        (1 + (barOverHeadBias < 0 ? Math.abs(barOverHeadBias) * 0.3 : 0));

      const foreAct =
        (0.09 + 0.38 * elEffort) *
        Math.max(hasWristCollapse ? 1.45 : 1.0, benchOutOfLineBoost) *
        barbellLoadScale;

      const benchShMobDeficit = Math.max(0, 165 - (settings.shoulderMobilityDeg ?? 180)) * shEffort;
      const rotatorCuffAct =
        (0.07 + 0.48 * shEffort) *
        lerp(0.92, 1.1, gripNorm) *
        (hasBenchFlare ? 1.3 : 1.0) *
        (hasExcessiveTuck ? 1.16 : 1.0) *
        (hasProtractedBench ? 1.26 : 1.0) *
        (1 + 0.2 * bounceDipWindow) *
        (benchAlign.isOutOfPressLine ? 1 + benchAlign.parasiticElbowFactor * 0.22 : 1.0) *
        clamp(customFlareBoost, 1.0, 1.18) *
        (1 + Math.max(0, barOverHeadBias) * 0.16) *
        (1 + benchShMobDeficit * 0.012 + asymNorm * 0.2);

      const serratusAct =
        (0.07 + 0.38 * pressEffort) *
        (hasProtractedBench ? 1.25 : 1.0) *
        phaseMult *
        (1 + asymNorm * 0.16);
      const rhomboidAct =
        (0.08 + 0.44 * shEffort) *
        archBoost *
        (hasProtractedBench ? 0.58 : 1.0) *
        (hasHeadLiftBench ? 0.82 : 1.0);
      const bicepsAct = (0.06 + 0.36 * elEffort) * (isEccentric ? 1.2 : 0.88);
      const obliqueAct =
        (0.08 + 0.36 * pressEffort) * archBoost * (1 + asymNorm * 0.26) +
        smoothstep(1.0, 7.0, hipLiftCm) * 0.18;

      const baseArchErector =
        (0.08 + 0.34 * pressEffort) *
        (settings.benchArch === 'high' ? 1.56 : settings.benchArch === 'moderate' ? 1.04 : 0.68) *
        (hasHeadLiftBench ? 0.86 : 1.0);
      const bridgeErectorAct =
        smoothstep(0.6, 5.5, hipLiftCm) *
        (0.68 + 0.24 * clamp((hipLiftCm - 3.0) / 7.5, 0, 1)) *
        (0.92 + 0.1 * barbellLoadScale);
      const erectorAct = clamp(
        Math.max(baseArchErector * (1 + hipBridgeLiftBoost * 0.45), bridgeErectorAct) *
          (1 + asymNorm * 0.12) +
          (hipLiftCm > 0.8 ? 0.08 * pressEffort : 0),
        0,
        0.98
      );

      const benchStanceNorm = clamp(((settings.benchStanceWidthCm || 56) - 32) / 52, 0, 1);
      const benchFootExtNorm = clamp((clamp(settings.footAngleDeg ?? 18, -15, 45) + 15) / 60, 0, 1);
      const legDriveBase =
        (0.08 + 0.42 * pressEffort) *
        archBoost *
        (1 + hipBridgeLiftBoost * 0.85) *
        (hasHeadLiftBench ? 0.88 : 1.0) *
        (isConcentric ? 1.1 : 0.9);

      const gluteBridgeBoost = smoothstep(0.8, 6.0, hipLiftCm) * 0.46;
      const gluteLegDrive = clamp(
        legDriveBase * (0.86 + 0.34 * benchStanceNorm + 0.14 * benchFootExtNorm) + gluteBridgeBoost,
        0,
        0.94
      );
      const quadLegDrive = legDriveBase * (1.22 - 0.36 * benchStanceNorm);
      const abductorLegDrive =
        legDriveBase * (0.68 + 0.48 * benchStanceNorm + 0.24 * benchFootExtNorm) * (1 + asymNorm * 0.18);
      const adductorLegDrive = legDriveBase * (0.52 + 0.56 * benchStanceNorm);

      const benchDeltPrime =
        hasBenchFlare ||
        hasProtractedBench ||
        (hasExcessiveTuck && deltAct >= pecAct * 0.95) ||
        (isCustom && ((shoulderDeg > 76 && deltAct >= 0.52) || (barOverHeadBias > 0.2 && deltAct >= pecAct * 1.08)));

      const erectorBenchRole: MuscleRole =
        hipLiftCm >= 2.8 || erectorAct >= 0.68
          ? 'prime'
          : hipLiftCm >= 1.0 || settings.benchArch === 'high'
          ? 'synergist'
          : 'stabilizer';
      const gluteBenchRole: MuscleRole =
        hipLiftCm >= 6.5 || gluteLegDrive >= 0.7
          ? 'prime'
          : hipLiftCm >= 2.2
          ? 'synergist'
          : 'stabilizer';

      add('pectorals', 'Gran Pettorale', 'Pectoralis Major', (gripNorm < 0.28 || hasProtractedBench || hasExcessiveTuck) && !benchDeltPrime ? 'synergist' : 'prime', pecAct, 'primary');
      add('triceps', 'Tricipite Brachiale', 'Triceps Brachii', gripNorm > 0.72 && !benchDeltPrime && !hasExcessiveTuck ? 'synergist' : 'prime', tricepsAct, 'primary');
      add('deltoids', 'Deltoide Anteriore', 'Deltoideus Pars Clavicularis', benchDeltPrime ? 'prime' : 'synergist', deltAct, 'primary');
      add('lats', 'Gran Dorsale (Setup)', 'Latissimus Dorsi', 'stabilizer', latAct, 'primary');
      add('forearms', 'Flessori Avambraccio', 'Forearm Flexors', 'stabilizer', foreAct, 'primary');

      add('rotator_cuff', 'Cuffia dei Rotatori', 'Subscapularis & Infraspinatus', hasBenchFlare || hasProtractedBench || hasExcessiveTuck || benchDeltPrime ? 'synergist' : 'stabilizer', rotatorCuffAct, 'secondary');
      add('serratus', 'Gran Dentato (Serrato Ant.)', 'Serratus Anterior & Pec Minor', 'stabilizer', serratusAct, 'secondary');
      add('rhomboids', 'Romboidi (Retrazione)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('biceps', 'Bicipite (Stab. Omerale)', 'Biceps Brachii Caput Longum', 'stabilizer', bicepsAct, 'secondary');
      add('obliques', 'Obliqui & Core', 'Obliquus Externus/Internus', 'stabilizer', obliqueAct, 'secondary');
      if (hasHeadLiftBench) {
        add('neck', 'Flessori Cervicali (Capo Sollevato)', 'Sternocleidomastoideus', 'synergist', (0.52 + 0.34 * pressEffort) * phaseMult, 'secondary');
      }
      add('erector', hipLiftCm >= 2.8 ? 'Erettori Spinali (Ponte Lombare)' : 'Erettori (Arco Toracico)', 'Erector Spinae', erectorBenchRole, erectorAct, 'secondary');
      add('gluteus', hipLiftCm >= 2.8 ? 'Glutei (Ponte / Leg Drive)' : 'Glutei (Leg Drive)', 'Gluteus Maximus', gluteBenchRole, gluteLegDrive, 'secondary');
      add('quadriceps', 'Quadricipiti (Leg Drive)', 'Quadriceps Femoris', 'stabilizer', quadLegDrive, 'secondary');
      add('abductors', 'Abduttori Anca (Spinta Piedi)', 'Gluteus Medius & TFL', 'stabilizer', abductorLegDrive, 'secondary');
      add('adductors', 'Adduttori (Stabilità Leg Drive)', 'Adductor Magnus & Longus', 'stabilizer', adductorLegDrive, 'secondary');
      break;
    }

    case 'deadlift': {
      const isConcentricPull = !isCustom && p >= 0.02 && p <= 0.52;
      const isEccentricLower = !isCustom && p > 0.52 && p <= 0.97;
      const phaseMult = isCustom ? 1.0 : isConcentricPull ? 1.06 : isEccentricLower ? 0.85 : 0.72;
      const barFloorCm = settings.deadliftPlateRadiusCm || 22.5;
      // Pure vertical hanging tension (grip/traps/rhomboids stay loaded even at lockout when lever arms collapse!)
      const barOffFloorFrac = isCustom
        ? clamp((frame.metrics.barHeightCm - barFloorCm + 2) / 10, 0.35, 1.0)
        : p < 0.02 || p > 0.98
        ? 0.35
        : 1.0;

      // Instantaneous joint torques from solver: PEAK off floor/below knee, collapse sharply at lockout!
      const hipTorque = getTorqueNm('hip');
      const lumbarTorque = getTorqueNm('lumbar');
      const kneeTorque = getTorqueNm('knee');
      const kneeDeg = frame.metrics.kneeAngleDeg ?? 135;
      const shoulderDeg = frame.metrics.shoulderAngleDeg ?? 45;

      const hipRefNm = (barLoadKg + 0.55 * bwKg) * 9.81 * ((anthro.femurCm * 1.12) / 100);
      const lumbarRefNm = (barLoadKg + 0.48 * bwKg) * 9.81 * ((anthro.torsoCm * 0.8) / 100);
      const kneeRefNm = (barLoadKg + 0.72 * bwKg) * 9.81 * ((anthro.femurCm * 0.36) / 100);

      const hipEffort = torqueToEffort(hipTorque, hipRefNm);
      const lumbarEffort = torqueToEffort(lumbarTorque, lumbarRefNm);
      const kneeEffort = torqueToEffort(kneeTorque, kneeRefNm);

      const isSumo = settings.deadliftStyle === 'sumo';
      const gripCm = getConstrainedGripHalfCm('deadlift', anthro, settings) * 2;
      const wideGripFactor = clamp((gripCm - 46) / 30, 0, 1);

      const hasRounding = hasFault('lumbar_rounding');
      const hasBarDrift = hasFault('bar_drift');
      const hasForwardLeanDl = hasFault('forward_lean_shift');
      const hasBackwardHeelDl = hasFault('backward_heel_shift');
      const hasHipShoot = hasFault('hip_shoot_early');
      const hasHyperextHinge = hasFault('lumbar_hyperext_hinge');
      const hasShruggedDl = hasFault('shrugged_deadlift');

      const hipShootConc =
        !isCustom && hasHipShoot
          ? smoothstep(0.02, 0.2, p) * (1 - smoothstep(0.36, 0.52, p))
          : 0;
      const topHyperZone =
        !isCustom && hasHyperextHinge
          ? smoothstep(0.34, 0.5, p) * (1 - smoothstep(0.5, 0.68, p))
          : 0;

      const roundErectorBoost =
        (hasRounding ? 1.28 : 1.0) *
        (hasBarDrift ? 1.2 : 1.0) *
        (hasForwardLeanDl ? 1.15 : 1.0) *
        (hasHipShoot ? 1.12 + 0.3 * hipShootConc : 1.0) *
        (1 + clamp(lumbarCompCm * 0.032, 0, 0.3));
      const roundGluteMod =
        (hasRounding ? 0.78 : 1.0) *
        (hasHipShoot ? 0.86 : 1.0) *
        (1 - 0.14 * topHyperZone) *
        (1 - clamp(lumbarCompCm * 0.016, 0, 0.14));

      // All posterior-chain & leg prime movers strictly follow instantaneous lever-arm torque!
      const gluteAct =
        (0.06 + 0.86 * hipEffort) *
        (isSumo ? 1.08 : 1.0) *
        (hasBackwardHeelDl ? 1.06 : 1.0) *
        roundGluteMod *
        barbellLoadScale *
        phaseMult;

      const stiffLegHamMod = isCustom ? clamp(1 + (kneeDeg - 135) / 90, 0.86, 1.24) : 1.0;
      const hamstringAct =
        (0.06 + 0.84 * hipEffort) *
        (isSumo ? 0.68 : 1.08) *
        stiffLegHamMod *
        (hasBarDrift ? 1.12 : 1.0) *
        (hasForwardLeanDl ? 1.1 : 1.0) *
        (hasBackwardHeelDl ? 1.08 : 1.0) *
        (hasHipShoot ? 1.12 + 0.24 * hipShootConc : 1.0) *
        barbellLoadScale *
        phaseMult;

      const erectorAct = clamp(
        (0.06 + 0.86 * lumbarEffort) *
          (isSumo ? 0.68 : 1.08) *
          (1 + wideGripFactor * 0.1) *
          roundErectorBoost *
          barbellLoadScale *
          phaseMult +
          0.44 * topHyperZone,
        0,
        0.98
      );

      const dlKneeFlexGate = clamp((174 - kneeDeg) / 26, 0.16, 1.0);
      const quadAct =
        (0.05 + 0.84 * kneeEffort * dlKneeFlexGate) *
        (isSumo ? 1.14 : 0.72) *
        (hasRounding ? 0.72 : 1.0) *
        (hasHipShoot ? 0.62 : 1.0) *
        (hasBackwardHeelDl ? 0.9 : 1.0) *
        barbellLoadScale *
        phaseMult;

      const sumoStanceBoost = isSumo
        ? 1 + clamp(((settings.sumoStanceWidthCm || 98) - 86) / 36, -0.14, 0.28)
        : 0.72;
      const adductorAct =
        (0.05 + 0.76 * hipEffort) *
        sumoStanceBoost *
        (1 + clamp(footAngleDeg - 15, -15, 25) * 0.004) *
        barbellLoadScale *
        phaseMult;

      const abductorAct =
        (0.05 + 0.52 * hipEffort) *
        (isSumo ? 1.28 : 0.8) *
        (1 + asymNorm * 0.22);

      // Lats resist horizontal bar drift (scales with lumbar/hip lever arm & shoulder angle)
      const barDriftLatBoost = isCustom ? 1 + clamp((shoulderDeg - 38) / 42, 0, 0.4) : 1.0;
      const latAct =
        (0.1 + 0.56 * lumbarEffort) *
        (isSumo ? 0.88 : 1.08) *
        barDriftLatBoost *
        (hasShruggedDl ? 0.84 : 1.0) *
        (1 + wideGripFactor * 0.2);

      // Grip & Upper Traps carry direct vertical gravitational tension whenever the bar is off the floor!
      const gripAct =
        (0.12 + 0.64 * barOffFloorFrac) *
        (1 + wideGripFactor * 0.1) *
        (hasShruggedDl ? 1.14 : 1.0) *
        barbellLoadScale *
        (isConcentricPull ? 1.06 : 0.94);

      const trapAct =
        (0.12 + 0.56 * barOffFloorFrac + 0.16 * lumbarEffort) *
        (1 + wideGripFactor * 0.22 + asymNorm * 0.12) *
        (hasShruggedDl ? 1.44 : 1.0) *
        barbellLoadScale;

      const rhomboidAct =
        (0.1 + 0.36 * barOffFloorFrac + 0.26 * lumbarEffort) *
        (1 + wideGripFactor * 0.2) *
        (hasBarDrift ? 1.15 : 1.0) *
        (hasShruggedDl ? 1.18 : 1.0);

      const obliqueAct = (0.08 + 0.54 * lumbarEffort) * (1 + asymNorm * 0.26);
      const coreAct = (0.08 + 0.48 * lumbarEffort) * (1 - 0.34 * topHyperZone);
      const brachialisAct =
        (0.08 + 0.36 * barOffFloorFrac) * (hasShruggedDl ? 1.48 : 1.0) * barbellLoadScale;
      const rotatorCuffAct = 0.08 + 0.26 * barOffFloorFrac + 0.16 * lumbarEffort;
      const calvesAct =
        (0.06 + 0.38 * kneeEffort) *
        (hasForwardLeanDl ? 1.24 : hasBackwardHeelDl ? 0.8 : 1.0);
      const tibialisAct =
        (0.05 + 0.32 * kneeEffort) *
        (isSumo ? 1.12 : 0.92) *
        (hasBackwardHeelDl ? 1.46 : 1.0);
      const neckAct = 0.07 + 0.24 * lumbarEffort + 0.1 * barOffFloorFrac;

      const dlErectorRole: MuscleRole =
        isSumo && activeFaults.length === 0 && (!isCustom || erectorAct < 0.68)
          ? 'stabilizer'
          : erectorAct >= 0.58 || !isSumo || hasHipShoot || hasHyperextHinge
          ? 'prime'
          : 'synergist';
      const dlQuadRole: MuscleRole =
        isSumo || (isCustom && kneeDeg < 118 && quadAct >= 0.62)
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

      add('trapezius', hasShruggedDl ? 'Trapezio (Scrollata Carico)' : 'Trapezio (Tenuta Carico)', 'Trapezius', hasShruggedDl ? 'prime' : 'synergist', trapAct, 'secondary');
      if (hasShruggedDl) {
        add('biceps', 'Bicipite (Flessione Gomito Sotto Carico)', 'Biceps Brachii', 'synergist', (0.52 + 0.28 * barOffFloorFrac) * barbellLoadScale, 'secondary');
      }
      if (isCustom && shoulderDeg >= 55) {
        add(
          'deltoids',
          'Deltoide (Controllo Deriva)',
          'Deltoideus',
          'synergist',
          0.24 + clamp((shoulderDeg - 52) / 38, 0, 0.62),
          'secondary'
        );
      }
      add('rhomboids', 'Romboidi & Retrattori', 'Rhomboideus & Levator Scapulae', 'stabilizer', rhomboidAct, 'secondary');
      add('abductors', 'Abduttori & Medio Gluteo', 'Gluteus Medius & Piriformis', 'stabilizer', abductorAct, 'secondary');
      add('forearms', 'Presa & Avambracci', 'Finger & Wrist Flexors', 'stabilizer', gripAct, 'secondary');
      add('obliques', 'Obliqui & Quadrato Lombi', 'Obliquus & Quadratus Lumborum', 'stabilizer', obliqueAct, 'secondary');
      add('core', 'Core Addominale (IAP)', 'Rectus Abdominis', 'stabilizer', coreAct, 'secondary');
      add('brachialis', 'Brachiale & Brachioradiale', 'Brachialis & Brachioradialis', hasShruggedDl ? 'synergist' : 'stabilizer', brachialisAct, 'secondary');
      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Supraspinatus', 'stabilizer', rotatorCuffAct, 'secondary');
      add('calves', 'Polpacci (Equilibrio)', 'Gastrocnemius & Soleus', 'stabilizer', calvesAct, 'secondary');
      add('tibialis', 'Tibiale & Peronieri', 'Tibialis Anterior & Fibularis', hasBackwardHeelDl ? 'synergist' : 'stabilizer', tibialisAct, 'secondary');
      add('neck', 'Stabilizzatori Cervicali', 'Splenius & Scalenes', 'stabilizer', neckAct, 'secondary');
      break;
    }

    case 'ohp': {
      const elbowDeg = frame.metrics.elbowAngleDeg ?? 90;
      const shMoment = getMomentCm('shoulder') || (frame.metrics.shoulderMomentArmCm ?? 6);
      const torsoLean = Math.abs(frame.metrics.torsoLeanDeg ?? 6);
      const isPushing = !isCustom && p >= 0.02 && p <= 0.52;
      const isLowering = !isCustom && p > 0.52 && p <= 0.97;
      const phaseMult = isCustom
        ? 1.0
        : isPushing
        ? 1.07
        : isLowering
        ? 0.85
        : hasIncompleteLockout
        ? 0.88
        : 0.74;

      // Instantaneous shoulder & elbow lever-arm torques: PEAK around forehead sticking point, DROP sharply at stacked overhead lockout!
      const shTorque = getTorqueNm('shoulder');
      const elTorque = getTorqueNm('elbow');
      const shRefNm = (barLoadKg + 0.072 * bwKg) * 9.81 * ((anthro.upperArmCm * 0.5) / 100);
      const elRefNm = (barLoadKg + 0.025 * bwKg) * 9.81 * ((anthro.forearmCm * 0.52) / 100);

      const shEffort = torqueToEffort(shTorque, shRefNm);
      const elEffort = torqueToEffort(elTorque, elRefNm);
      const overheadStack = clamp((elbowDeg - 110) / 60, 0, 1);

      const hasBarForwardOhp = hasFault('bar_forward');
      const hasHyperextOhp = hasFault('lumbar_hyperext');
      const hasProtractedOhp = hasFault('protracted_shoulders');
      const hasFlareOhp = hasFault('elbow_flare_90');
      const hasElbowDropOhp = hasFault('elbow_drop_press');
      const hasKneesPushPress = hasFault('knees_push_press');
      const pushDipWindow =
        !isCustom && hasKneesPushPress
          ? smoothstep(0.02, 0.22, p) * (1 - smoothstep(0.24, 0.42, p))
          : 0;

      const gripCm = getConstrainedGripHalfCm('ohp', anthro, settings) * 2;
      const ohpGripHalf = gripCm / 2;
      const ohpAlign = validatePressForearmAlignment(
        'ohp',
        frame.joints.elbow,
        frame.joints.wrist,
        ohpGripHalf,
        ohpGripHalf,
        activeFaults
      );
      const gripNorm = clamp((gripCm - 42) / 32, 0, 1);
      const gripDeltBias =
        lerp(0.86, 1.14, gripNorm) *
        (hasBarForwardOhp ? 1.18 : 1.0) *
        (hasProtractedOhp ? 1.16 : 1.0) *
        (hasFlareOhp ? 1.14 : 1.0) *
        (hasElbowDropOhp ? 0.9 : 1.0) *
        (1 - 0.26 * pushDipWindow) *
        (ohpAlign.isOutOfPressLine && !hasBarForwardOhp
          ? 1 + ohpAlign.parasiticElbowFactor * 0.16
          : 1.0);
      const gripTriBias =
        lerp(1.18, 0.72, gripNorm) * (hasElbowDropOhp ? 1.12 : 1.0) * (1 - 0.2 * pushDipWindow);

      // Deltoids & Triceps follow true instantaneous lever-arm torque (darkest at sticking point, pale at overhead stack!)
      const deltAct =
        (0.06 + 0.88 * shEffort) * gripDeltBias * barbellLoadScale * phaseMult;

      const tricepsAct =
        (0.06 + 0.88 * elEffort) * gripTriBias * barbellLoadScale * phaseMult;

      // Trapezius & Serratus drive upward scapular rotation & overhead axial stacking
      const trapAct =
        (0.1 + 0.36 * shEffort + 0.34 * overheadStack) *
        lerp(0.86, 1.14, gripNorm) *
        (hasProtractedOhp ? 1.32 : 1.0) *
        barbellLoadScale;
      const serratusAct =
        (0.1 + 0.38 * shEffort + 0.34 * overheadStack) *
        (hasProtractedOhp ? 1.16 : 1.0) *
        barbellLoadScale;

      const upperPecAct =
        (0.05 + 0.58 * shEffort * (1 - overheadStack * 0.45)) *
        lerp(1.12, 0.86, gripNorm) *
        (isCustom ? 1 + clamp((torsoLean - 10) / 22, 0, 0.5) : 1.0) *
        phaseMult;

      const rotatorCuffAct =
        (0.08 + 0.56 * shEffort + 0.14 * overheadStack) *
        Math.max(
          hasBarForwardOhp ? 1.2 : 1.0,
          hasProtractedOhp || hasFlareOhp || hasElbowDropOhp ? 1.26 : 1.0,
          1 + ohpAlign.parasiticElbowFactor * 0.24
        ) *
        (1 + clamp(lumbarCompCm * 0.03, 0, 0.2) + asymNorm * 0.2);

      // Spine stabilizers respond to horizontal bar-to-lumbar lever arm + hyperextension layback
      const spineLeverEffort = clamp(
        shEffort * 0.55 + clamp(torsoLean / 24, 0, 0.9) * 0.55 + clamp(lumbarCompCm / 10, 0, 0.5),
        0.08,
        1.15
      );
      const ohpMobHyperext = !hasHyperextOhp && lumbarCompCm > 1.5;
      const erectorAct =
        (0.08 + 0.54 * spineLeverEffort) *
        (hasHyperextOhp ? 1.65 : ohpMobHyperext ? 1.28 : 1.0) *
        barbellLoadScale;
      const coreAct =
        (0.1 + 0.46 * Math.max(shEffort, overheadStack * 0.65)) *
        (hasHyperextOhp ? 0.72 : 1.0);
      const obliqueAct =
        (0.1 + 0.44 * Math.max(shEffort, overheadStack * 0.6)) *
        (hasHyperextOhp ? 0.78 : 1.06) *
        (1 + asymNorm * 0.26);
      const gluteAct = 0.09 + 0.34 * Math.max(shEffort, overheadStack * 0.6);
      const rhomboidAct =
        (0.08 + 0.34 * Math.max(shEffort, overheadStack * 0.55)) *
        (hasProtractedOhp ? 0.64 : 1.0);
      const foreAct =
        (0.1 + 0.38 * elEffort + 0.12 * overheadStack) *
        Math.max(hasBarForwardOhp || hasElbowDropOhp ? 1.26 : 1.0, 1 + ohpAlign.parasiticElbowFactor * 0.44) *
        barbellLoadScale;
      const neckAct =
        (0.07 + 0.3 * shEffort + 0.1 * overheadStack) *
        (hasHyperextOhp || hasProtractedOhp ? 1.32 : 1.0);
      const abductorAct = 0.08 + 0.28 * Math.max(shEffort, overheadStack * 0.5);
      const calvesAct =
        (0.07 + 0.24 * Math.max(shEffort, overheadStack * 0.45)) *
        (1 + 1.15 * pushDipWindow);
      const quadPushAct = 0.14 + 0.68 * pushDipWindow;

      const ohpErectorOverload =
        hasHyperextOhp || (isCustom && (torsoLean >= 16 || erectorAct >= 0.72));
      const ohpErectorRole: MuscleRole = ohpErectorOverload
        ? 'prime'
        : isCustom && (torsoLean >= 10 || erectorAct >= 0.52)
        ? 'synergist'
        : 'stabilizer';

      add('deltoids', 'Deltoidi (Ant. & Lat.)', 'Deltoideus', 'prime', deltAct, 'primary');
      add('triceps', 'Tricipite Brachiale', 'Triceps Brachii', gripNorm > 0.72 ? 'synergist' : 'prime', tricepsAct, 'primary');
      add('trapezius', 'Trapezio Superiore', 'Trapezius Pars Descendens', hasProtractedOhp ? 'prime' : 'synergist', trapAct, 'primary');
      add('serratus', 'Gran Dentato (Rot. Scapolare)', 'Serratus Anterior', 'synergist', serratusAct, 'primary');
      if (ohpErectorRole !== 'stabilizer') {
        add('erector', 'Erettori (Sovraccarico L5)', 'Erector Spinae', ohpErectorRole, erectorAct, 'primary');
      }
      add('core', 'Core & Addominali', 'Rectus Abdominis', 'stabilizer', coreAct, 'primary');

      add('rotator_cuff', 'Cuffia dei Rotatori', 'Supraspinatus & Infraspinatus', hasBarForwardOhp || hasProtractedOhp || hasFlareOhp || hasElbowDropOhp || ohpAlign.isOutOfPressLine || (isCustom && shMoment > 14) ? 'synergist' : 'stabilizer', rotatorCuffAct, 'secondary');
      add('pectorals', 'Pettorale Clavicolare', 'Pectoralis Major Clavicularis', 'synergist', upperPecAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      if (ohpErectorRole === 'stabilizer') {
        add('erector', 'Erettori Spinali', 'Erector Spinae', 'stabilizer', erectorAct, 'secondary');
      }
      if (hasKneesPushPress) {
        add('quadriceps', 'Quadricipiti (Push-Press Gambe)', 'Quadriceps Femoris', pushDipWindow > 0.18 ? 'synergist' : 'stabilizer', quadPushAct, 'secondary');
      }
      add('rhomboids', 'Romboidi (Scapole)', 'Rhomboideus Major/Minor', 'stabilizer', rhomboidAct, 'secondary');
      add('gluteus', 'Glutei (Stabilità Pelvica)', 'Gluteus Maximus', 'stabilizer', gluteAct, 'secondary');
      add('abductors', 'Medio Gluteo (Equilibrio)', 'Gluteus Medius & TFL', 'stabilizer', abductorAct, 'secondary');
      add('forearms', 'Avambracci (Presa)', 'Wrist Stabilizers', 'stabilizer', foreAct, 'secondary');
      add('neck', 'Stabilizzatori Cervicali', 'SCM & Scalenes', 'stabilizer', neckAct, 'secondary');
      add('calves', 'Polpacci (Base Appoggio)', 'Gastrocnemius & Soleus', hasKneesPushPress && pushDipWindow > 0.18 ? 'synergist' : 'stabilizer', calvesAct, 'secondary');
      break;
    }

    case 'pullup': {
      const isPulling = !isCustom && p >= 0.02 && p <= 0.52;
      const isLowering = !isCustom && p > 0.52 && p <= 0.97;
      const phaseMult = isCustom ? 1.0 : isPulling ? 1.07 : isLowering ? 0.85 : 0.72;
      const hipDeg = frame.metrics.hipAngleDeg ?? 172;
      const addedKg = clamp(settings.pullupAddedKg || 0, 0, 80);
      const totalPullMassKg = bwKg + addedKg;
      const loadBoost = clamp(0.92 + (totalPullMassKg / 100) * 0.14, 0.9, 1.15);

      // Instantaneous shoulder & elbow lever-arm torques:
      // Near 0 at dead hang, PEAK in mid-pull (20-35% sticking zone), drop at chin-over-bar as elbows tuck!
      const shTorque = getTorqueNm('shoulder');
      const elTorque = getTorqueNm('elbow');
      const shRefNm = totalPullMassKg * 9.81 * ((anthro.upperArmCm * 0.98) / 100);
      const elRefNm = totalPullMassKg * 9.81 * ((anthro.forearmCm * 0.82) / 100);

      const shEffort = torqueToEffort(shTorque, shRefNm);
      const elEffort = torqueToEffort(elTorque, elRefNm);
      const pullEffort = Math.max(shEffort, elEffort);

      const hollowLSit = isCustom ? clamp((165 - hipDeg) / 68, 0, 1) : 0;
      const swingCoreBoost = isCustom
        ? 1 + clamp(Math.abs(frame.com.x) / 22, 0, 0.45) + hollowLSit * 0.4
        : 1.0;

      const hasNeckPoke = hasFault('neck_poke');
      const hasKipping = hasFault('kipping_swing');
      const hasBicepsArmPull = hasFault('biceps_arm_pull');
      const hasChinOnly = hasFault('chin_only_short_pull');
      const hasHyperextPull = hasFault('lumbar_hyperext_pull');

      const gripCm = getConstrainedGripHalfCm('pullup', anthro, settings) * 2;
      const pullGripHalf = gripCm / 2;
      const pullAlign = validateLimbAlignment(
        'pullup',
        frame.joints.elbow,
        frame.joints.wrist,
        pullGripHalf,
        pullGripHalf,
        activeFaults
      );
      const gripNorm = clamp((gripCm - 36) / 48, 0, 1);

      const faultLatMod =
        (hasNeckPoke ? 0.68 : 1.0) *
        (hasKipping ? 0.82 : 1.0) *
        (hasBicepsArmPull ? 0.76 : 1.0) *
        (hasChinOnly ? 0.8 : 1.0) *
        (pullAlign.isOutOfPullLine ? 1 - pullAlign.parasiticElbowFactor * 0.22 : 1.0);
      const faultTrapBoost =
        (hasNeckPoke ? 1.38 : 1.0) * (hasBicepsArmPull ? 1.28 : 1.0) * (hasChinOnly ? 0.82 : 1.0);
      const wideLatBoost = lerp(0.86, 1.14, gripNorm) * faultLatMod;
      const narrowBicepBoost =
        lerp(1.16, 0.76, gripNorm) *
        (hasBicepsArmPull ? 1.28 : 1.0) *
        (hasChinOnly ? 1.08 : 1.0);

      // Lats & scapular retractors follow shoulder lever-arm torque; Biceps & Brachialis follow elbow lever-arm torque!
      const latAct = (0.05 + 0.88 * shEffort) * wideLatBoost * loadBoost * phaseMult;
      const brachialisAct =
        (0.05 + 0.88 * elEffort) *
        lerp(1.12, 0.86, gripNorm) *
        (hasBicepsArmPull ? 1.24 : 1.0) *
        (hasChinOnly ? 1.06 : 1.0) *
        loadBoost *
        phaseMult;
      const bicepsAct = (0.05 + 0.82 * elEffort) * narrowBicepBoost * loadBoost * phaseMult;

      const rhomboidAct =
        (0.05 + 0.68 * shEffort) *
        lerp(0.84, 1.1, gripNorm) *
        (hasNeckPoke ? 0.74 : 1.0) *
        (hasBicepsArmPull ? 0.76 : 1.0) *
        (hasChinOnly ? 0.72 : 1.0) *
        phaseMult;
      const trapAct = (0.05 + 0.66 * shEffort) * lerp(0.82, 1.14, gripNorm) * faultTrapBoost * phaseMult;
      const postDeltAct = (0.05 + 0.66 * shEffort) * lerp(0.86, 1.14, gripNorm) * phaseMult;

      // Forearms/Grip sustain continuous vertical hanging tension even at dead hang!
      const foreAct =
        (0.46 + 0.32 * elEffort) *
        lerp(1.08, 0.94, gripNorm) *
        (hasBicepsArmPull ? 1.28 : 1.0) *
        (pullAlign.isOutOfPullLine ? 1 + pullAlign.parasiticElbowFactor * 0.28 : 1.0) *
        loadBoost;

      const rotatorCuffAct =
        (0.09 + 0.56 * shEffort) *
        Math.max(
          hasNeckPoke || hasBicepsArmPull ? 1.28 : 1.0,
          pullAlign.isOutOfPullLine ? 1 + pullAlign.parasiticElbowFactor * 0.26 : 1.0
        ) *
        (1 + clamp(lumbarCompCm * 0.032, 0, 0.2) + asymNorm * 0.22);
      const serratusAct = (0.06 + 0.44 * shEffort) * phaseMult;
      const pecAssistAct = (0.05 + 0.4 * shEffort) * lerp(1.14, 0.86, gripNorm) * phaseMult;

      const coreAct =
        (0.08 + 0.46 * pullEffort) *
        (hasKipping ? 1.35 : 1.0) *
        (hasHyperextPull ? 0.68 : 1.0) *
        swingCoreBoost;
      const hipFlexorAct =
        (0.07 + 0.46 * pullEffort + hollowLSit * 0.38) *
        (hasKipping ? 1.44 : 1.05) *
        (hasHyperextPull ? 0.72 : 1.0) *
        swingCoreBoost;
      const obliqueAct =
        (0.08 + 0.44 * pullEffort) *
        (hasKipping ? 1.3 : 1.0) *
        (hasHyperextPull ? 0.74 : 1.0) *
        (1 + asymNorm * 0.26) *
        swingCoreBoost;
      const adductorAct = 0.07 + 0.28 * pullEffort + hollowLSit * 0.18;
      const neckAct = (0.06 + 0.3 * shEffort) * (hasNeckPoke ? 1.7 : 0.94);

      add('lats', 'Gran Dorsale & Grande Rotondo', 'Latissimus Dorsi & Teres Major', hasNeckPoke || hasBicepsArmPull ? 'synergist' : 'prime', latAct, 'primary');
      add('brachialis', 'Brachiale & Brachioradiale', 'Brachialis & Brachioradialis', 'prime', brachialisAct, 'primary');
      add('biceps', 'Bicipite Brachiale', 'Biceps Brachii', gripNorm > 0.65 && !hasBicepsArmPull ? 'synergist' : 'prime', bicepsAct, 'primary');
      add('rhomboids', 'Romboidi (Adduzione Scapole)', 'Rhomboideus Major/Minor', 'synergist', rhomboidAct, 'primary');
      add('trapezius', 'Trapezio Inferiore/Medio', 'Trapezius', 'synergist', trapAct, 'primary');
      add('deltoids', 'Deltoide Posteriore', 'Deltoideus Pars Spinalis', 'synergist', postDeltAct, 'primary');

      add('rotator_cuff', 'Cuffia dei Rotatori', 'Infraspinatus & Teres Minor', 'synergist', rotatorCuffAct, 'secondary');
      add('forearms', 'Avambracci & Presa', 'Finger & Wrist Flexors', hasBicepsArmPull ? 'synergist' : 'stabilizer', foreAct, 'secondary');
      add('serratus', 'Gran Dentato & Piccolo Pett.', 'Serratus Anterior & Pec Minor', 'stabilizer', serratusAct, 'secondary');
      add('pectorals', 'Pettorale (Adduzione Omero)', 'Pectoralis Major', 'stabilizer', pecAssistAct, 'secondary');
      add('core', 'Core (Hollow Body)', 'Rectus Abdominis', hollowLSit > 0.5 ? 'synergist' : 'stabilizer', coreAct, 'secondary');
      add('obliques', 'Obliqui & Trasverso', 'Obliquus & Transversus', 'stabilizer', obliqueAct, 'secondary');
      add('hip_flexors', 'Flessori Anca (Equilibrio Gambe)', 'Iliopsoas & Sartorius', hollowLSit > 0.45 ? 'synergist' : 'stabilizer', hipFlexorAct, 'secondary');
      add('adductors', 'Adduttori (Tenuta Gambe)', 'Adductor Longus & Magnus', 'stabilizer', adductorAct, 'secondary');
      add('neck', 'Cervicali (Controllo Testa)', 'SCM & Splenius', hasNeckPoke ? 'synergist' : 'stabilizer', neckAct, 'secondary');
      break;
    }

    case 'crunch': {
      const spineFlexDeg = Math.max(0, frame.metrics.spineFlexionDeg ?? frame.spineFlexionDeg ?? 0);
      const torsoElevDeg = Math.max(0, frame.metrics.torsoLeanDeg ?? 0);
      const armPos = settings.crunchArmPos ?? 'chest';
      const addedKg = clamp(settings.crunchAddedKg ?? 0, 0, 25);

      const isSitup =
        hasFault('hip_flexor_situp') || (isCustom && torsoElevDeg > 34 && spineFlexDeg < 14);
      const isNeckPull = hasFault('neck_pull');
      const hasPelvisLift = hasFault('pelvis_lift_crunch');
      const hasElbowSwing = hasFault('elbow_swing_crunch');
      const isConcentric = !isCustom && p >= 0.02 && p <= 0.52;
      const isEccentric = !isCustom && p > 0.52 && p <= 0.97;
      const phaseMult = isCustom ? 1.0 : isConcentric ? 1.06 : isEccentric ? 0.85 : 0.7;

      // Instantaneous gravitational spinal-flexion & hip-flexion torques from solver:
      // In supine crunch, horizontal lever arm cos(θ) PEAKS right after scapulae clear the mat (12-25%)
      // and SHRINKS as the torso rises steeper toward 50%!
      const spineTorque = getTorqueNm('spine');
      const hipTorque = getTorqueNm('hip');
      const baseUpperMass = bwKg * 0.46;
      // Reference torque normalized to chest-arms bodyweight peak so overhead arms / plate visibly darken further!
      const spineRefNm = baseUpperMass * 9.81 * ((anthro.torsoCm * 0.59) / 100);
      const hipRefNm = (baseUpperMass + addedKg) * 9.81 * ((anthro.torsoCm * 0.72) / 100);

      const spineEffort = torqueToEffort(spineTorque, spineRefNm);
      const hipEffort = torqueToEffort(hipTorque, hipRefNm);
      const overallEffort = Math.max(spineEffort, hipEffort);

      // Rectus Abdominis & Obliques track real gravitational spine lever-arm torque!
      const coreAct =
        (0.05 + 0.86 * spineEffort) *
        (isSitup ? 0.66 : isNeckPull || hasElbowSwing ? 0.82 : 1.0) *
        (hasPelvisLift ? 0.74 : 1.0) *
        phaseMult;

      const obliqueAct =
        (0.05 + 0.78 * spineEffort) *
        (1 + asymNorm * 0.26) *
        (isSitup ? 0.72 : hasPelvisLift ? 0.78 : hasElbowSwing ? 0.86 : 1.0) *
        phaseMult;

      // Hip flexors track real instantaneous hip torque (low in strict crunch, DARKEST peak in rigid Sit-Up!)
      const hipFlexorAct = isSitup
        ? (0.06 + 0.88 * Math.max(hipEffort, spineEffort * 0.85)) * phaseMult
        : clamp(
            (0.05 + 0.62 * hipEffort + 0.14 * spineEffort) *
              (hasPelvisLift ? 1.42 : 1.0) *
              phaseMult +
              (hasPelvisLift ? 0.16 : 0),
            0,
            0.96
          );

      // Live geometric arm elevation & real shoulder gravitational torque (reacts immediately in Posa Manuale!)
      const armReachCm = Math.max(20, anthro.upperArmCm + anthro.forearmCm);
      const wristBehindShX = frame.joints.wrist.x - frame.joints.shoulder.x;
      const wristAboveShY = frame.joints.wrist.y - frame.joints.shoulder.y;
      const liveOverheadFrac = clamp((wristBehindShX + 2) / (armReachCm * 0.72), 0, 1);
      const liveChestFrac =
        clamp((10 - wristBehindShX) / 24, 0, 1) *
        clamp(1 - Math.max(0, wristAboveShY - 22) / 26, 0, 1);
      const armMassKg = bwKg * 0.1;
      const axialHoldCm = Math.max(0, wristAboveShY) * 0.32;
      const armComDxCm = Math.hypot(
        Math.abs((frame.joints.wrist.x - frame.joints.shoulder.x) * 0.52),
        axialHoldCm * 0.55
      );
      const diskDxCm = Math.hypot(
        Math.abs(frame.joints.wrist.x - frame.joints.shoulder.x),
        axialHoldCm
      );
      const shoulderHoldTorqueNm =
        (armMassKg * 9.81 * armComDxCm + addedKg * 9.81 * diskDxCm) / 100;
      const shoulderHoldRefNm =
        (armMassKg * 0.55 + 10) * 9.81 * ((armReachCm * 0.62) / 100);
      const shoulderHoldEffort = torqueToEffort(shoulderHoldTorqueNm, shoulderHoldRefNm);
      const isEffectivelyOverhead =
        liveOverheadFrac >= 0.42 ||
        (wristAboveShY > armReachCm * 0.45 && wristBehindShX > -4) ||
        (!isCustom && armPos === 'overhead');

      const neckAct = isNeckPull
        ? (0.08 + 0.84 * overallEffort) * phaseMult
        : (0.05 + 0.36 * spineEffort) * (1 + 0.18 * liveOverheadFrac);

      const serratusAct =
        (0.05 + 0.42 * spineEffort + 0.24 * shoulderHoldEffort) *
        (1 + 0.2 * liveOverheadFrac);

      const deltAct = clamp(
        (0.05 + 0.72 * shoulderHoldEffort + 0.14 * spineEffort * (0.4 + 0.6 * liveOverheadFrac)) *
          (hasElbowSwing ? 1.42 : 1.0) +
          (hasElbowSwing ? 0.16 : 0),
        0,
        0.92
      );

      const pecAct = clamp(
        (0.05 + 0.26 * spineEffort + (addedKg > 0 ? 0.14 * liveChestFrac : 0)) *
          (0.75 + 0.42 * liveChestFrac) *
          (hasElbowSwing ? 1.5 : 1.0) +
          (hasElbowSwing ? 0.18 : 0),
        0,
        0.88
      );

      const erectorAct = isSitup
        ? 0.08 + 0.56 * hipEffort
        : clamp((0.05 + 0.26 * spineEffort) * (hasPelvisLift ? 1.48 : 1.0) + (hasPelvisLift ? 0.16 : 0), 0, 0.92);
      const quadAct = isSitup
        ? 0.08 + 0.58 * hipEffort
        : 0.05 + 0.26 * hipEffort + 0.1 * spineEffort;
      // Hamstrings & Tibialis Anterior anchor the heels and feet down against hip-flexor lift (especially in Sit-Up!)
      const hamAct = isSitup
        ? 0.08 + 0.42 * hipEffort
        : 0.05 + 0.32 * overallEffort;
      const tibialisAct = isSitup
        ? 0.08 + 0.54 * hipEffort
        : 0.05 + 0.24 * hipEffort + 0.08 * spineEffort;
      const calvesAct = isSitup
        ? 0.06 + 0.22 * hipEffort
        : 0.05 + 0.14 * overallEffort;
      const adductorAct = 0.05 + 0.24 * overallEffort;
      const gluteAct = clamp(
        (0.05 + 0.22 * overallEffort) * (hasPelvisLift ? 1.52 : 1.0) + (hasPelvisLift ? 0.18 : 0),
        0,
        0.88
      );
      const foreAct =
        addedKg > 0
          ? 0.08 + 0.22 * spineEffort + 0.36 * clamp(addedKg / 15, 0.25, 1.0) * (0.55 + 0.45 * shoulderHoldEffort)
          : 0.05 + 0.18 * spineEffort;

      add('core', 'Retto Addominale', 'Rectus Abdominis', isSitup || hasPelvisLift ? 'synergist' : 'prime', coreAct, 'primary');
      add('obliques', 'Obliqui Esterni & Trasverso', 'Obliquus Externus & Transversus', isSitup || hasPelvisLift ? 'synergist' : 'prime', obliqueAct, 'primary');
      add('hip_flexors', 'Flessori Anca (Ileopsoas)', 'Iliopsoas & Rectus Femoris', isSitup || hasPelvisLift ? 'prime' : 'synergist', hipFlexorAct, 'primary');
      add('neck', 'Flessori Cervicali (SCM)', 'Sternocleidomastoideus', isNeckPull ? 'prime' : 'stabilizer', neckAct, 'primary');
      add('serratus', 'Gran Dentato (Serrato Ant.)', 'Serratus Anterior', 'synergist', serratusAct, 'secondary');
      add(
        'deltoids',
        hasElbowSwing
          ? 'Deltoide (Slancio Braccia)'
          : isEffectivelyOverhead
          ? 'Deltoide (Tenuta Overhead)'
          : 'Deltoide Anteriore',
        'Deltoideus',
        hasElbowSwing || (isEffectivelyOverhead && deltAct >= 0.4) ? 'synergist' : 'stabilizer',
        deltAct,
        'secondary'
      );
      add('pectorals', hasElbowSwing ? 'Gran Pettorale (Slancio Avanti)' : 'Gran Pettorale (Chiusura)', 'Pectoralis Major', hasElbowSwing ? 'synergist' : 'stabilizer', pecAct, 'secondary');
      add('erector', isSitup || hasPelvisLift ? 'Erettori (Ponte / Taglio Lombare)' : 'Erettori Spinali (Eccentrica)', 'Erector Spinae', isSitup || hasPelvisLift ? 'synergist' : 'stabilizer', erectorAct, 'secondary');
      add('quadriceps', 'Quadricipiti (Retto Femorale)', 'Quadriceps Femoris', isSitup ? 'synergist' : 'stabilizer', quadAct, 'secondary');
      add('hamstrings', 'Femorali (Ancoraggio Talloni)', 'Biceps Femoris & Semitendinosus', 'stabilizer', hamAct, 'secondary');
      add(
        'tibialis',
        isSitup ? 'Tibiale Ant. (Ancoraggio Piedi)' : 'Tibiale Anteriore',
        'Tibialis Anterior',
        isSitup ? 'synergist' : 'stabilizer',
        tibialisAct,
        'secondary'
      );
      add('calves', 'Polpacci (Appoggio Piede)', 'Gastrocnemius & Soleus', 'stabilizer', calvesAct, 'secondary');
      add('adductors', 'Adduttori (Stabilità Bacino)', 'Adductor Longus & Magnus', 'stabilizer', adductorAct, 'secondary');
      add('gluteus', hasPelvisLift ? 'Glutei (Stacco Bacino)' : 'Glutei (Retroversione Pelvica)', 'Gluteus Maximus', hasPelvisLift ? 'synergist' : 'stabilizer', gluteAct, 'secondary');
      if (addedKg > 0 || armPos === 'head') {
        add(
          'forearms',
          addedKg > 0 ? 'Avambracci (Presa Disco)' : 'Avambracci & Polsi',
          'Forearm Flexors',
          'stabilizer',
          foreAct,
          'secondary'
        );
      }
      break;
    }
  }

  // =========================================================================
  // UNIVERSAL FULL-BODY PER-MUSCLE INVERSE-DYNAMICS ENGINE (SINGLE TRUTH)
  // Evaluates signed Newtonian gravitational torques across ALL open-chain limbs
  // (free arms AND free/hanging legs) for EVERY exercise & EVERY manual pose.
  // Guarantees 100% 1-to-1 physical & visual agreement across 3D, 2D, and Panel:
  // - Crunch overhead/forward arms -> Triceps, Biceps, Brachialis, Lats, Rotator Cuff
  // - Pull-up L-Sit / knee raise / arched hang -> Hip Flexors, Quadriceps (Rectus Femoris
  //   & Vasti holding shins horizontal!), Core, Obliques, Adductors, Tibialis, or
  //   Gluteus/Hamstrings/Erector when legs swing behind the hip!
  // =========================================================================
  const isSupineEx = exerciseId === 'bench' || exerciseId === 'crunch';
  const sagFacingSign = isSupineEx ? -1 : 1; // +1: chest faces +X; -1: supine (head +X, chest +Y)

  // --- A) Free Upper Limbs (active when hands are NOT externally reaction-loaded by bar) ---
  const hasFreeArms = exerciseId === 'crunch';
  const rawFreeHandLoadKg =
    exerciseId === 'crunch' ? clamp(settings.crunchAddedKg ?? 0, 0, 25) : 0;
  // When a Crunch plate rests flush on the sternum, the ribcage carries most of its vertical weight
  const chestMidX = lerp(frame.joints.hip.x, frame.joints.shoulder.x, 0.72);
  const chestMidY = lerp(frame.joints.hip.y, frame.joints.shoulder.y, 0.72);
  const handDistFromChestCm = Math.hypot(
    frame.joints.wrist.x - chestMidX,
    frame.joints.wrist.y - chestMidY
  );
  const chestRestSupport =
    exerciseId === 'crunch'
      ? clamp((24 - handDistFromChestCm) / 9, 0, 1) *
        clamp((8 - (frame.joints.wrist.x - frame.joints.shoulder.x)) / 14, 0, 1)
      : 0;
  const freeHandLoadKg = rawFreeHandLoadKg * (1 - 0.88 * chestRestSupport);

  const upperArmMassKg = bwKg * 0.056; // Winter (2009) bilateral upper arms
  const forearmMassKg = bwKg * 0.044; // Winter (2009) bilateral forearms + hands
  const forearmCoMX = lerp(frame.joints.elbow.x, frame.joints.wrist.x, 0.45);
  const upperArmCoMX = lerp(frame.joints.shoulder.x, frame.joints.elbow.x, 0.44);

  // Signed elbow gravitational flexion moment (bilateral N·m):
  //   > 0 => gravity tries to FLEX elbow (overhead Crunch / French press) => TRICEPS resists
  //   < 0 => gravity tries to EXTEND elbow (forearm angled forward) => BICEPS/BRACHIALIS resist
  const elbowGravFlexNm =
    (-sagFacingSign *
      (forearmMassKg * (1 - 0.65 * chestRestSupport) * (forearmCoMX - frame.joints.elbow.x) +
        freeHandLoadKg * (frame.joints.wrist.x - frame.joints.elbow.x)) *
      9.81) /
    100;

  // Signed shoulder gravitational overhead-flexion moment (bilateral N·m):
  //   > 0 => gravity pulls arm overhead/behind head => LATS + TRICEPS LONG HEAD + ROTATOR CUFF resist
  //   < 0 => gravity pulls arm down toward chest/anterior => ANTERIOR DELTOID + PECS resist
  const shoulderGravPulloverNm =
    (-sagFacingSign *
      (upperArmMassKg * (upperArmCoMX - frame.joints.shoulder.x) +
        forearmMassKg * (1 - 0.55 * chestRestSupport) * (forearmCoMX - frame.joints.shoulder.x) +
        freeHandLoadKg * (frame.joints.wrist.x - frame.joints.shoulder.x)) *
      9.81) /
    100;

  const freeElbowRefNm =
    15.5 * (Math.max(18, anthro.forearmCm) / 27) * (bwKg / 78);
  const freeShoulderRefNm =
    32.0 * (Math.max(38, anthro.upperArmCm + anthro.forearmCm) / 58) * (bwKg / 78);

  const freeElbowExtEffort = torqueToEffort(Math.max(0, elbowGravFlexNm), freeElbowRefNm);
  const freeElbowFlexEffort = torqueToEffort(Math.max(0, -elbowGravFlexNm), freeElbowRefNm);
  const freeShPulloverEffort = torqueToEffort(
    Math.max(0, shoulderGravPulloverNm),
    freeShoulderRefNm
  );
  const freeShAntEffort = torqueToEffort(
    Math.max(0, -shoulderGravPulloverNm),
    freeShoulderRefNm
  );

  // --- B) Free / Hanging Lower Limbs (active whenever feet are suspended off the ground, e.g. Pull-up!) ---
  const jKnee = frame.joints.knee;
  const jAnkle = frame.joints.ankle;
  const jFootHeel = frame.joints.footHeel;
  const jFootToe = frame.joints.footToe;
  const hasFreeLegs = Boolean(
    jKnee &&
      jAnkle &&
      (exerciseId === 'pullup' ||
        (isCustom &&
          exerciseId !== 'bench' &&
          jAnkle.y > 14 &&
          (jFootHeel ? jFootHeel.y > 10 : true)))
  );

  const thighMassKg = bwKg * 0.20; // Winter (2009) bilateral thighs
  const shinMassKg = bwKg * 0.093; // Winter (2009) bilateral shins
  const footMassKg = bwKg * 0.029; // Winter (2009) bilateral feet
  const kneeX = jKnee ? jKnee.x : frame.joints.hip.x;
  const ankleX = jAnkle ? jAnkle.x : kneeX;
  const toeX = jFootToe ? jFootToe.x : ankleX + 10 * sagFacingSign;
  const thighCoMX = lerp(frame.joints.hip.x, kneeX, 0.433);
  const shinCoMX = lerp(kneeX, ankleX, 0.433);
  const footCoMX = lerp(ankleX, toeX, 0.5);

  // Signed bilateral gravitational hip-flexion demand (N·m):
  //   > 0 => legs held in FRONT of hip (L-Sit / hanging leg raise) => HIP FLEXORS + RECTUS FEMORIS + CORE resist
  //   < 0 => legs arched BEHIND hip (banana/superman hang) => GLUTES + HAMSTRINGS + ERECTOR resist
  const legHipGravFlexNm = hasFreeLegs
    ? (sagFacingSign *
        (thighMassKg * (thighCoMX - frame.joints.hip.x) +
          shinMassKg * (shinCoMX - frame.joints.hip.x) +
          footMassKg * (footCoMX - frame.joints.hip.x)) *
        9.81) /
      100
    : 0;

  // Signed bilateral gravitational knee-extension demand (N·m):
  //   > 0 => shins extended horizontally in front of knees (straight-leg L-Sit!) => QUADRICEPS (Vasti + Rectus Femoris) resist gravity!
  //   < 0 => shins tucked/held horizontally behind knees => HAMSTRINGS resist gravity!
  const legKneeGravExtNm = hasFreeLegs
    ? (sagFacingSign *
        (shinMassKg * (shinCoMX - kneeX) + footMassKg * (footCoMX - kneeX)) *
        9.81) /
      100
    : 0;

  // Ankle gravitational dorsiflexion demand when foot extends horizontally in front of ankle
  const legAnkleGravDorsiNm = hasFreeLegs
    ? (sagFacingSign * footMassKg * (footCoMX - ankleX) * 9.81) / 100
    : 0;

  const legHipRefNm =
    (thighMassKg * anthro.femurCm * 0.43 +
      shinMassKg * (anthro.femurCm + anthro.tibiaCm * 0.43) +
      footMassKg * (anthro.femurCm + anthro.tibiaCm + 6)) *
    (9.81 / 100);
  const legKneeRefNm =
    (shinMassKg * anthro.tibiaCm * 0.43 + footMassKg * (anthro.tibiaCm + 6)) *
    (9.81 / 100);
  const legAnkleRefNm = Math.max(1.8, footMassKg * 0.11 * 9.81);

  const legHipFlexEffort = torqueToEffort(Math.max(0, legHipGravFlexNm), legHipRefNm * 0.85);
  const legHipExtEffort = torqueToEffort(Math.max(0, -legHipGravFlexNm), legHipRefNm * 0.85);
  const legKneeExtEffort = torqueToEffort(Math.max(0, legKneeGravExtNm), legKneeRefNm * 0.85);
  const legKneeFlexEffort = torqueToEffort(Math.max(0, -legKneeGravExtNm), legKneeRefNm * 0.85);
  const legAnkleDorsiEffort = torqueToEffort(Math.max(0, legAnkleGravDorsiNm), legAnkleRefNm * 1.4);

  interface UniversalMuscleEval {
    id: string;
    name: string;
    latinName: string;
    role: MuscleRole;
    activation: number;
    category: MuscleCategory;
    upgradeRole?: boolean;
  }

  const rolePriority: Record<MuscleRole, number> = {
    stabilizer: 0,
    synergist: 1,
    prime: 2,
  };

  const universalModels: Array<() => UniversalMuscleEval | null> = [
    // 1. Triceps Brachii (Free-Arm Elbow Extensor + Long Head Shoulder Pullover)
    () => {
      if (!hasFreeArms) return null;
      const act = 0.05 + 0.72 * freeElbowExtEffort + 0.16 * freeShPulloverEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'triceps',
        name:
          freeHandLoadKg > 0
            ? 'Tricipite (Estensione Disco)'
            : 'Tricipite (Tenuta Gomito)',
        latinName: 'Triceps Brachii',
        role: act >= 0.42 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 2. Biceps Brachii (Free-Arm Elbow Flexor + Anterior Shoulder Stabilizer)
    () => {
      if (!hasFreeArms) return null;
      const act = 0.05 + 0.68 * freeElbowFlexEffort + 0.1 * freeShAntEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'biceps',
        name:
          freeHandLoadKg > 0
            ? 'Bicipite (Tenuta Disco)'
            : 'Bicipite Brachiale',
        latinName: 'Biceps Brachii',
        role: act >= 0.44 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 3. Brachialis & Brachioradialis (Free-Arm Pure Elbow Flexor)
    () => {
      if (!hasFreeArms) return null;
      const act = 0.05 + 0.64 * freeElbowFlexEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'brachialis',
        name: 'Brachiale & Brachioradiale',
        latinName: 'Brachialis & Brachioradialis',
        role: act >= 0.48 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 4. Latissimus Dorsi (Free-Arm Overhead Pullover Shoulder Extension)
    () => {
      if (!hasFreeArms) return null;
      const act = 0.05 + 0.56 * freeShPulloverEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'lats',
        name: 'Gran Dorsale (Controllo Overhead)',
        latinName: 'Latissimus Dorsi',
        role: act >= 0.42 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 5. Rotator Cuff (Free-Arm Glenohumeral Centration)
    () => {
      if (!hasFreeArms) return null;
      const shTotal = Math.max(freeShPulloverEffort, freeShAntEffort * 0.75);
      const act = 0.05 + 0.48 * shTotal;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'rotator_cuff',
        name: 'Cuffia dei Rotatori (Stab. Spalla)',
        latinName: 'Infraspinatus & Supraspinatus',
        role: 'stabilizer',
        activation: act,
        category: 'secondary',
      };
    },
    // 6. Quadriceps Femoris — Rectus Femoris (Hip Flexor!) + Vasti (Straight-Leg Knee Extensor!) in L-Sit / Leg Raise
    () => {
      if (!hasFreeLegs) return null;
      // Straight horizontal legs create BOTH high knee-extension torque (Vasti) AND hip-flexion torque (Rectus Femoris)
      const act = 0.05 + 0.54 * legKneeExtEffort + 0.36 * legHipFlexEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'quadriceps',
        name:
          legKneeExtEffort >= 0.35
            ? 'Quadricipiti (Estensione L-Sit)'
            : 'Quadricipiti (Retto Femorale)',
        latinName: 'Rectus Femoris & Vasti',
        role: act >= 0.45 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 7. Hip Flexors (Iliopsoas & Sartorius) — Driven directly by true gravitational leg-lift torque!
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.05 + 0.90 * legHipFlexEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'hip_flexors',
        name: 'Flessori Anca (Tenuta Gambe)',
        latinName: 'Iliopsoas & Sartorius',
        role: act >= 0.48 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 8. Rectus Abdominis (Core) — Resists anterior pelvic tilt produced by hanging leg flexion torque!
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.06 + 0.78 * legHipFlexEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'core',
        name: 'Core (Tenuta L-Sit / Hollow)',
        latinName: 'Rectus Abdominis',
        role: act >= 0.48 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 9. Obliques & Transversus — Co-contract with Rectus Abdominis during high L-Sit pelvic stabilization!
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.06 + 0.68 * legHipFlexEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'obliques',
        name: 'Obliqui & Trasverso',
        latinName: 'Obliquus & Transversus',
        role: act >= 0.56 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 10. Adductors — Hold raised legs tightly together in L-Sit / Hollow hang
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.05 + 0.44 * legHipFlexEffort + 0.16 * legKneeExtEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'adductors',
        name: 'Adduttori (Tenuta Gambe)',
        latinName: 'Adductor Longus & Magnus',
        role: 'stabilizer',
        activation: act,
        category: 'secondary',
      };
    },
    // 11. Tibialis Anterior — Supports horizontal foot alignment during raised-leg L-Sit
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.05 + 0.34 * legAnkleDorsiEffort * clamp(legKneeExtEffort + 0.3, 0, 1);
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'tibialis',
        name: 'Tibiale Anteriore (Controllo Piede)',
        latinName: 'Tibialis Anterior',
        role: 'stabilizer',
        activation: act,
        category: 'secondary',
      };
    },
    // 12. Gluteus Maximus — Activates when hanging legs arch backward behind the pelvis!
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.05 + 0.74 * legHipExtEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'gluteus',
        name: 'Gluteo Massimo (Estensione Anca)',
        latinName: 'Gluteus Maximus',
        role: act >= 0.46 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 13. Hamstrings — Activates when knees curl back behind hips or legs extend posteriorly!
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.05 + 0.56 * legKneeFlexEffort + 0.48 * legHipExtEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'hamstrings',
        name: 'Femorali (Flessione Ginocchio / Est. Anca)',
        latinName: 'Biceps Femoris & Semitendinosus',
        role: act >= 0.48 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
    // 14. Erector Spinae — Activates in arched/banana hanging posture!
    () => {
      if (!hasFreeLegs) return null;
      const act = 0.05 + 0.62 * legHipExtEffort;
      if (act < INACTIVE_ACTIVATION_THRESHOLD) return null;
      return {
        id: 'erector',
        name: 'Erettori Spinali (Estensione Lombare)',
        latinName: 'Erector Spinae',
        role: act >= 0.5 ? 'synergist' : 'stabilizer',
        activation: act,
        category: 'secondary',
        upgradeRole: true,
      };
    },
  ];

  for (const evalMuscle of universalModels) {
    const u = evalMuscle();
    if (!u) continue;
    const existingIdx = result.findIndex((m) => m.id === u.id);
    if (existingIdx === -1) {
      add(u.id, u.name, u.latinName, u.role, u.activation, u.category);
    } else {
      const prev = result[existingIdx];
      const nextAct = Math.max(prev.activation, u.activation);
      const nextRole =
        u.upgradeRole && rolePriority[u.role] > rolePriority[prev.role]
          ? u.role
          : prev.role;
      const nextName =
        u.activation > prev.activation + 0.08 ? u.name : prev.name;
      if (nextAct !== prev.activation || nextRole !== prev.role || nextName !== prev.name) {
        result[existingIdx] = buildMuscleInfo(
          prev.id,
          nextName,
          prev.latinName,
          nextRole,
          nextAct,
          prev.category
        );
      }
    }
  }

  return result;
}

interface MuscleWorkDistribution {
  workById: Record<string, number>;
  cumSnapshots: Array<Record<string, number>>; // length steps + 1: cumulative scaled J at each sub-step
  totalWorkJ: number;
  romDegById: Record<string, number>;
  isIsometricById: Record<string, boolean>;
}

interface RepMuscleWorkBundle {
  concentric: MuscleWorkDistribution;
  eccentric: MuscleWorkDistribution;
}

const repWorkCache = new Map<string, RepMuscleWorkBundle>();

function angleDeg3Pts(v: Point2D, a: Point2D, b: Point2D): number {
  const ax = a.x - v.x;
  const ay = a.y - v.y;
  const bx = b.x - v.x;
  const by = b.y - v.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-4 || lb < 1e-4) return 180;
  return Math.acos(clamp((ax * bx + ay * by) / (la * lb), -1, 1)) * RAD_TO_DEG;
}

function getHumerusUnit3D(
  shoulder: Point2D,
  elbow: Point2D,
  upperArmCm: number
): [number, number, number] {
  const dx = elbow.x - shoulder.x;
  const dy = elbow.y - shoulder.y;
  const xySq = dx * dx + dy * dy;
  const lSq = upperArmCm * upperArmCm;
  const dz = Math.sqrt(Math.max(0, lSq - xySq));
  const len = Math.max(1e-4, Math.hypot(dx, dy, dz));
  return [dx / len, dy / len, dz / len];
}

function interpolateManualFrame(
  a: KinematicFrame,
  b: KinematicFrame,
  t: number
): KinematicFrame {
  const lerpPt = (p1: Point2D, p2: Point2D): Point2D => ({
    x: lerp(p1.x, p2.x, t),
    y: lerp(p1.y, p2.y, t),
  });
  const ankle =
    a.joints.ankle && b.joints.ankle
      ? lerpPt(a.joints.ankle, b.joints.ankle)
      : b.joints.ankle ?? a.joints.ankle;
  const knee =
    a.joints.knee && b.joints.knee
      ? lerpPt(a.joints.knee, b.joints.knee)
      : b.joints.knee ?? a.joints.knee;
  const hip = lerpPt(a.joints.hip, b.joints.hip);
  const shoulder = lerpPt(a.joints.shoulder, b.joints.shoulder);
  const elbow = lerpPt(a.joints.elbow, b.joints.elbow);
  const wrist = lerpPt(a.joints.wrist, b.joints.wrist);
  const head = lerpPt(a.joints.head, b.joints.head);
  const footHeel =
    a.joints.footHeel && b.joints.footHeel
      ? lerpPt(a.joints.footHeel, b.joints.footHeel)
      : b.joints.footHeel ?? a.joints.footHeel;
  const footToe =
    a.joints.footToe && b.joints.footToe
      ? lerpPt(a.joints.footToe, b.joints.footToe)
      : b.joints.footToe ?? a.joints.footToe;

  const torques = b.torques.map((tb) => {
    const ta = a.torques.find((x) => x.id === tb.id);
    return {
      ...tb,
      torqueNm: lerp(ta?.torqueNm ?? tb.torqueNm, tb.torqueNm, t),
      momentArmCm: lerp(ta?.momentArmCm ?? tb.momentArmCm, tb.momentArmCm, t),
    };
  });

  return {
    ...b,
    progress: lerp(a.progress, b.progress, t),
    barPosition: lerpPt(a.barPosition, b.barPosition),
    com: lerpPt(a.com, b.com),
    lumbarCurveOffsetCm: lerp(a.lumbarCurveOffsetCm ?? 0, b.lumbarCurveOffsetCm ?? 0, t),
    thoracicCurveOffsetCm: lerp(a.thoracicCurveOffsetCm ?? 0, b.thoracicCurveOffsetCm ?? 0, t),
    spineFlexionDeg: lerp(
      a.spineFlexionDeg ?? a.metrics.spineFlexionDeg ?? 0,
      b.spineFlexionDeg ?? b.metrics.spineFlexionDeg ?? 0,
      t
    ),
    joints: {
      ankle,
      knee,
      hip,
      shoulder,
      elbow,
      wrist,
      head,
      footHeel,
      footToe,
    },
    torques,
    metrics: {
      ...b.metrics,
      barHeightCm: lerp(a.metrics.barHeightCm, b.metrics.barHeightCm, t),
      torsoLeanDeg: lerp(a.metrics.torsoLeanDeg ?? 0, b.metrics.torsoLeanDeg ?? 0, t),
      spineFlexionDeg: lerp(a.metrics.spineFlexionDeg ?? 0, b.metrics.spineFlexionDeg ?? 0, t),
      hipAngleDeg: angleDeg3Pts(hip, knee ?? { x: hip.x, y: hip.y - 30 }, shoulder),
      kneeAngleDeg:
        knee && ankle ? angleDeg3Pts(knee, ankle, hip) : lerp(a.metrics.kneeAngleDeg ?? 170, b.metrics.kneeAngleDeg ?? 170, t),
      ankleAngleDeg:
        ankle && knee && footToe
          ? angleDeg3Pts(ankle, knee, footToe)
          : lerp(a.metrics.ankleAngleDeg ?? 100, b.metrics.ankleAngleDeg ?? 100, t),
      elbowAngleDeg: angleDeg3Pts(elbow, shoulder, wrist),
      shoulderAngleDeg: lerp(a.metrics.shoulderAngleDeg ?? 55, b.metrics.shoulderAngleDeg ?? 55, t),
    },
  };
}

interface MuscleMechProfile {
  rIntCm: number; // Anatomical internal moment arm r_int(θ) in cm
  lop: number; // 3D Line of Pull geometric alignment [0.25..1.0]
  torqueNm: number; // Individual muscle instantaneous torque share (N·m)
  jointTorqueNm: number; // Total instantaneous joint torque (N·m) on primary joint
  forceN: number; // Estimated tendon / muscle tensile force = τ / (r_int / 100)
  factorNote: string;
  // Individual joint torque shares (N·m) for exact W = ∫ τ_m · dθ integration
  hipNm: number;
  kneeNm: number;
  ankleNm: number;
  trunkNm: number;
  shoulderNm: number;
  elbowNm: number;
  freeArmNm: number;
  freeLegNm: number;
  hangNm: number;
}

interface FrameMechanicsSummary {
  byId: Record<string, MuscleMechProfile>;
  effShoulderNm: number;
  effElbowNm: number;
  ankleTorqueNm: number;
}

function computeFrameLineOfPullAndTorque(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  frame: KinematicFrame,
  muscles: MuscleInfo[]
): FrameMechanicsSummary {
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const extLoadKg =
    exerciseId === 'pullup'
      ? clamp(settings.pullupAddedKg || 0, 0, 80)
      : exerciseId === 'crunch'
      ? clamp(settings.crunchAddedKg || 0, 0, 25)
      : clamp(settings.barbellLoadKg || 100, 20, 350);
  const sysForceN = (bwKg + extLoadKg) * 9.81;
  const hasLopFault = (id: Parameters<typeof hasTechnicalFault>[1]) =>
    hasTechnicalFault(settings, id);
  const isSupine = exerciseId === 'bench' || exerciseId === 'crunch';
  const facingSign = isSupine ? -1 : 1;

  const femurScale = clamp((anthro.femurCm || 44) / 44, 0.78, 1.26);
  const tibiaScale = clamp((anthro.tibiaCm || 39) / 39, 0.78, 1.26);
  const armScale = clamp((anthro.upperArmCm || 32) / 32, 0.78, 1.26);
  const torsoScale = clamp((anthro.torsoCm || 52) / 52, 0.78, 1.26);

  // --- 1. Live Joint Angles & Posture Metrics ---
  const hipDeg =
    frame.metrics.hipAngleDeg ??
    angleDeg3Pts(
      frame.joints.hip,
      frame.joints.knee ?? { x: frame.joints.hip.x, y: frame.joints.hip.y - 30 },
      frame.joints.shoulder
    );
  const kneeDeg =
    frame.metrics.kneeAngleDeg ??
    (frame.joints.knee && frame.joints.ankle
      ? angleDeg3Pts(frame.joints.knee, frame.joints.ankle, frame.joints.hip)
      : 170);
  const elbowDeg =
    frame.metrics.elbowAngleDeg ??
    angleDeg3Pts(frame.joints.elbow, frame.joints.shoulder, frame.joints.wrist);

  const hipFlexDeg = clamp(180 - hipDeg, 0, 145);
  const kneeFlexDeg = clamp(180 - kneeDeg, 0, 145);
  const elbowFlexDeg = clamp(180 - elbowDeg, 0, 150);
  const shAbductDeg = clamp(frame.metrics.shoulderAngleDeg ?? 55, 0, 180);
  const lumbarCompCm = Math.abs(frame.lumbarCurveOffsetCm ?? 0);
  const rawAsymNorm = clamp(
    (Math.abs(settings.unilateralBiasPct ?? 0) / 25) * 0.72 +
      (Math.abs(settings.ankleAsymmetryDeg ?? 0) / 12) * 0.45,
    0,
    1
  );
  const asymNorm = hasLopFault('asym_tilt_overload') ? Math.max(rawAsymNorm, 0.62) : rawAsymNorm;

  // --- 2. 3D Trunk Basis & 3D Humerus Vector (Real Line of Pull Projections) ---
  const trDx = frame.joints.shoulder.x - frame.joints.hip.x;
  const trDy = frame.joints.shoulder.y - frame.joints.hip.y;
  const trLen = Math.max(1e-4, Math.hypot(trDx, trDy));
  const uUp: [number, number, number] = [trDx / trLen, trDy / trLen, 0];
  // Chest normal in torso frame (supine chest faces +Y, standing chest faces +X)
  const uAnt: [number, number, number] = isSupine
    ? [-uUp[1], uUp[0], 0]
    : [uUp[1], -uUp[0], 0];
  const uHum = getHumerusUnit3D(frame.joints.shoulder, frame.joints.elbow, anthro.upperArmCm);
  const humUp = uHum[0] * uUp[0] + uHum[1] * uUp[1];
  const humAnt = uHum[0] * uAnt[0] + uHum[1] * uAnt[1];
  const humLat = Math.abs(uHum[2]);

  // Grip & Stance Normalizations
  const squatStanceNorm = clamp(((settings.squatStanceWidthCm || 46) - 24) / 64, 0, 1);
  const deadliftSumoNorm =
    settings.deadliftStyle === 'sumo'
      ? clamp(((settings.sumoStanceWidthCm || 98) - 68) / 58, 0.4, 1.2)
      : 0.25;
  const benchStanceNorm = clamp(((settings.benchStanceWidthCm || 56) - 32) / 52, 0, 1);
  const pullGripNorm = clamp(
    (getConstrainedGripHalfCm('pullup', anthro, settings) * 2 - 34) / 54,
    0,
    1
  );
  const benchGripNorm = clamp(
    (getConstrainedGripHalfCm('bench', anthro, settings) * 2 - 40) / 42,
    0,
    1
  );
  const ohpGripNorm = clamp(
    (getConstrainedGripHalfCm('ohp', anthro, settings) * 2 - 40) / 36,
    0,
    1
  );
  const heelLiftCm = settings.squatHeelLiftCm || 0;
  const footOutNorm = clamp(((settings.footAngleDeg ?? 18) + 10) / 50, 0, 1);

  // --- 3. Physiological Internal Moment Arms (cm) & 3D Line of Pull Factors ---
  const stanceFactor =
    exerciseId === 'squat'
      ? 0.8 + 0.45 * squatStanceNorm
      : exerciseId === 'deadlift'
      ? 0.65 + 0.72 * deadliftSumoNorm
      : 0.82;

  const gluteRIntCm =
    (4.0 + 2.9 * Math.sin(clamp((hipFlexDeg + 15) / 136, 0.08, 0.94) * Math.PI)) * femurScale;
  const gluteLop =
    clamp(
      (0.72 + 0.25 * Math.sin(clamp((hipFlexDeg + 16) / 132, 0.08, 0.94) * Math.PI)) *
        (hasLopFault('knee_valgus') ? 0.78 : 1.0) *
        (hasLopFault('butt_wink') ? 0.88 : 1.0) *
        (0.92 + 0.08 * squatStanceNorm),
      0.45,
      0.98
    );

  const adductorRIntCm =
    (1.4 + 3.0 * smoothstep(26, 102, hipFlexDeg)) *
    clamp(0.78 + 0.26 * stanceFactor + 0.1 * footOutNorm, 0.72, 1.2) *
    femurScale;
  const adductorLop = clamp(
    (0.32 + 0.56 * smoothstep(24, 98, hipFlexDeg) * clamp(stanceFactor, 0.65, 1.15)) *
      (hasLopFault('knee_varus') ? 0.84 : 1.0),
    0.28,
    0.94
  );

  // Lombard's Paradox: hamstrings keep high net hip-extensor effectiveness when knee stays straighter
  const hamRIntCm =
    (5.0 + 1.65 * Math.sin(clamp(hipFlexDeg / 100, 0.08, 0.92) * Math.PI)) * femurScale;
  const hamLop = clamp(
    (0.98 - 0.52 * smoothstep(38, 112, kneeFlexDeg)) * (0.56 + 0.44 * smoothstep(8, 76, hipFlexDeg)),
    0.34,
    0.97
  );

  const quadPatellaRIntCm =
    (3.4 + 1.65 * Math.sin(clamp(kneeFlexDeg / 124, 0.06, 0.94) * Math.PI)) * femurScale;
  const quadLop = clamp(
    (0.76 + 0.22 * Math.sin(clamp(kneeFlexDeg / 118, 0.1, 0.92) * Math.PI)) *
      (exerciseId === 'squat' && settings.squatBarPos === 'high' ? 1.03 : 0.97) *
      (hasLopFault('knee_varus') ? 0.92 : 1.0),
    0.6,
    0.98
  );

  const hipFlexorRIntCm =
    (2.6 + 1.3 * Math.sin(clamp(hipFlexDeg / 102, 0.08, 0.92) * Math.PI)) * femurScale;
  const hipFlexorLop = clamp(0.64 + 0.3 * smoothstep(10, 78, hipFlexDeg), 0.52, 0.95);

  const abductorRIntCm = 4.3 * femurScale;
  const abductorLop = clamp(
    (0.56 + 0.32 * stanceFactor) *
      (hasLopFault('knee_valgus') ? 0.62 : hasLopFault('knee_varus') ? 0.72 : 1.0),
    0.38,
    0.92
  );

  const calvesRIntCm = 4.8 * tibiaScale;
  const calvesLop = clamp(0.84 - heelLiftCm * 0.03, 0.64, 0.92);
  const tibialisRIntCm = 3.2 * tibiaScale;
  const tibialisLop = hasLopFault('backward_heel_shift') ? 0.86 : 0.76;

  const erectorRIntCm = clamp(
    (5.5 - Math.min(1.2, lumbarCompCm * 0.1)) * torsoScale,
    3.6,
    6.8
  );
  const erectorLop = clamp(
    (0.94 - lumbarCompCm * 0.025) *
      (hasLopFault('good_morning_squat') || hasLopFault('hip_shoot_early') ? 0.9 : 1.0),
    0.6,
    0.96
  );

  const coreRIntCm = 9.4 * torsoScale;
  const coreLop =
    exerciseId === 'crunch'
      ? clamp(
          (hasLopFault('hip_flexor_situp')
            ? 0.7
            : 0.95 - Math.max(0, torsoLeanFromFrame(frame) - 42) * 0.005) *
            (hasLopFault('pelvis_lift_crunch') ? 0.8 : 1.0),
          0.54,
          0.96
        )
      : 0.82;
  const obliquesRIntCm = 7.6 * torsoScale;
  const obliquesLop = clamp(0.68 + 0.16 * asymNorm + (exerciseId === 'crunch' ? 0.12 : 0), 0.6, 0.92);

  // 3D Shoulder Muscles (Pectoralis, Deltoid, Lats)
  const pecBenchLop = clamp(
    (0.58 + 0.4 * humLat) *
      (1 - Math.max(0, humUp - 0.16) * 0.62) *
      (1 - Math.max(0, shAbductDeg - 64) / 88) *
      (hasLopFault('protracted_shoulders') ? 0.86 : 1.0) *
      (hasLopFault('excessive_tuck') ? 0.78 : 1.0) *
      lerp(0.82, 1.06, benchGripNorm),
    0.34,
    0.97
  );
  const pecLop =
    exerciseId === 'bench'
      ? pecBenchLop
      : exerciseId === 'ohp'
      ? clamp((0.68 - 0.34 * Math.max(0, humUp)) * lerp(1.08, 0.78, ohpGripNorm), 0.32, 0.82)
      : exerciseId === 'pullup'
      ? clamp(0.52 + 0.28 * Math.max(0, humUp), 0.4, 0.78)
      : clamp(0.58 + 0.25 * Math.max(0, humAnt), 0.4, 0.85);
  const pecRIntCm =
    (exerciseId === 'bench' ? 3.8 + 1.8 * pecLop : 3.4 + 1.2 * pecLop) * armScale;

  const deltLop =
    exerciseId === 'bench'
      ? clamp(
          0.5 + 0.34 * clamp((shAbductDeg - 42) / 48, 0, 1) + 0.24 * Math.max(0, humUp),
          0.46,
          0.95
        )
      : exerciseId === 'ohp'
      ? clamp(
          (0.68 + 0.28 * Math.sin(clamp(shAbductDeg / 150, 0.15, 0.95) * Math.PI)) *
            (hasLopFault('elbow_drop_press') ? 0.84 : 1.0),
          0.56,
          0.96
        )
      : exerciseId === 'pullup'
      ? clamp(0.54 + 0.3 * (1 - clamp(humUp, 0, 1)), 0.45, 0.88)
      : 0.66;
  const deltRIntCm =
    (2.3 + 1.25 * Math.sin(clamp(shAbductDeg / 135, 0.15, 0.95) * Math.PI)) * armScale;

  const latsLop =
    exerciseId === 'pullup'
      ? clamp(
          0.62 +
            0.34 * Math.sin(clamp((shAbductDeg - 10) / 140, 0.12, 0.94) * Math.PI) *
              lerp(0.88, 1.06, pullGripNorm),
          0.5,
          0.97
        )
      : exerciseId === 'deadlift'
      ? clamp(0.76 + 0.18 * clamp(shAbductDeg / 55, 0, 1), 0.65, 0.94)
      : clamp(0.56 + 0.32 * Math.max(0, humUp), 0.45, 0.92);
  const latsRIntCm =
    (3.3 + 1.9 * Math.sin(clamp((shAbductDeg - 10) / 140, 0.1, 0.94) * Math.PI)) * armScale;

  // Elbow Muscles (Triceps, Biceps, Brachialis)
  const triRIntCm =
    (2.0 + 1.15 * Math.sin(clamp(elbowFlexDeg / 124, 0.08, 0.95) * Math.PI)) * armScale;
  const triGripNorm = exerciseId === 'bench' ? benchGripNorm : exerciseId === 'ohp' ? ohpGripNorm : 0.45;
  const triLop = clamp(lerp(0.95, 0.68, triGripNorm), 0.62, 0.97);

  const bicepRIntCm =
    (1.7 + 2.8 * Math.sin(clamp(elbowFlexDeg / 122, 0.08, 0.95) * Math.PI)) * armScale;
  const bicepLop = clamp(lerp(0.94, 0.66, pullGripNorm), 0.58, 0.96);

  const brachRIntCm =
    (1.7 + 1.35 * Math.sin(clamp(elbowFlexDeg / 124, 0.1, 0.95) * Math.PI)) * armScale;
  const brachLop = clamp(lerp(0.84, 0.96, pullGripNorm), 0.78, 0.97);

  const getRawMeta = (id: string): { rIntCm: number; lop: number } => {
    switch (id) {
      case 'quadriceps':
        return {
          rIntCm: exerciseId === 'crunch' || exerciseId === 'pullup' ? 3.9 * femurScale : quadPatellaRIntCm,
          lop: exerciseId === 'crunch' || exerciseId === 'pullup' ? 0.78 : quadLop,
        };
      case 'gluteus':
        return { rIntCm: gluteRIntCm, lop: gluteLop };
      case 'adductors':
        return { rIntCm: adductorRIntCm, lop: adductorLop };
      case 'hamstrings':
        return { rIntCm: hamRIntCm, lop: hamLop };
      case 'hip_flexors':
        return { rIntCm: hipFlexorRIntCm, lop: hipFlexorLop };
      case 'abductors':
        return { rIntCm: abductorRIntCm, lop: abductorLop };
      case 'calves':
        return { rIntCm: calvesRIntCm, lop: calvesLop };
      case 'tibialis':
        return { rIntCm: tibialisRIntCm, lop: tibialisLop };
      case 'erector':
        return { rIntCm: erectorRIntCm, lop: erectorLop };
      case 'core':
        return { rIntCm: coreRIntCm, lop: coreLop };
      case 'obliques':
        return { rIntCm: obliquesRIntCm, lop: obliquesLop };
      case 'pectorals':
        return { rIntCm: pecRIntCm, lop: pecLop };
      case 'deltoids':
        return { rIntCm: deltRIntCm, lop: deltLop };
      case 'lats':
        return { rIntCm: latsRIntCm, lop: latsLop };
      case 'triceps':
        return { rIntCm: triRIntCm, lop: triLop };
      case 'biceps':
        return { rIntCm: bicepRIntCm, lop: bicepLop };
      case 'brachialis':
        return { rIntCm: brachRIntCm, lop: brachLop };
      case 'rotator_cuff':
        return { rIntCm: 2.3 * armScale, lop: 0.84 };
      case 'serratus':
        return { rIntCm: 4.1 * torsoScale, lop: 0.82 };
      case 'rhomboids':
        return { rIntCm: 3.6 * torsoScale, lop: 0.8 };
      case 'trapezius':
        return { rIntCm: 3.8 * torsoScale, lop: 0.82 };
      case 'forearms':
        return { rIntCm: 2.6 * armScale, lop: 0.9 };
      case 'neck':
        return { rIntCm: 3.4 * torsoScale, lop: 0.78 };
      default:
        return { rIntCm: 3.5, lop: 0.8 };
    }
  };

  // --- 4. Effective Joint Torques (including 3D grip plane for Bench / OHP) ---
  const getT = (id: string): number => frame.torques.find((t) => t.id === id)?.torqueNm ?? 0;
  const rawHipNm = getT('hip');
  const rawKneeNm = getT('knee');
  const rawLumbarNm = getT('lumbar');
  const rawSpineNm = getT('spine');
  const rawShNm = getT('shoulder');
  const rawElNm = getT('elbow');

  const effShoulderNm =
    exerciseId === 'bench'
      ? rawShNm * lerp(1.04, 1.72, benchGripNorm)
      : exerciseId === 'ohp'
      ? rawShNm * lerp(1.16, 1.6, ohpGripNorm)
      : rawShNm;
  const effElbowNm =
    exerciseId === 'bench'
      ? rawElNm * lerp(1.05, 0.62, benchGripNorm)
      : exerciseId === 'ohp'
      ? rawElNm * lerp(1.02, 0.68, ohpGripNorm)
      : rawElNm;

  const heelRed = clamp(1 - heelLiftCm * 0.12, 0.65, 1.0);
  const ankleTorqueNm =
    (exerciseId === 'squat' || exerciseId === 'deadlift' || exerciseId === 'ohp') && frame.joints.ankle
      ? sysForceN *
        clamp(Math.abs(frame.com.x - frame.joints.ankle.x) / 100 + 0.032, 0.025, 0.13) *
        heelRed
      : 0;
  const benchHipLiftCm =
    exerciseId === 'bench'
      ? Math.max(0, frame.joints.hip.y - getBenchChestAnchor(anthro, settings).hipYCm)
      : 0;
  const benchBridgeTrunkNm =
    exerciseId === 'bench'
      ? (0.48 * bwKg * 9.81 * (Math.abs(frame.joints.shoulder.x - frame.joints.hip.x) * 0.42 / 100)) *
          clamp(benchHipLiftCm / 3.5, 0, 1.35) +
        (settings.benchArch === 'high' ? 0.22 * bwKg * 9.81 * 0.14 : 0)
      : 0;
  const trunkTorqueNm = rawSpineNm + rawLumbarNm + benchBridgeTrunkNm;

  // --- 5. Partition Each Joint's Torque Among Its Crossing Muscles Using Internal Moment Arm × LoP ---
  const actMap = new Map<string, MuscleInfo>();
  for (const m of muscles) actMap.set(m.id, m);

  const byId: Record<string, MuscleMechProfile> = {};
  for (const m of muscles) {
    const meta = getRawMeta(m.id);
    byId[m.id] = {
      rIntCm: meta.rIntCm,
      lop: meta.lop,
      torqueNm: 0,
      jointTorqueNm: 0,
      forceN: 0,
      factorNote: '',
      hipNm: 0,
      kneeNm: 0,
      ankleNm: 0,
      trunkNm: 0,
      shoulderNm: 0,
      elbowNm: 0,
      freeArmNm: 0,
      freeLegNm: 0,
      hangNm: 0,
    };
  }

  type JointSlotKey =
    | 'hipNm'
    | 'kneeNm'
    | 'ankleNm'
    | 'trunkNm'
    | 'shoulderNm'
    | 'elbowNm'
    | 'freeArmNm'
    | 'freeLegNm'
    | 'hangNm';

  const splitJointTorque = (
    jointTorqueNm: number,
    slotKey: JointSlotKey,
    refArmCm: number,
    entries: Array<[string, number]>
  ) => {
    if (jointTorqueNm <= 1e-4) return;
    let totalW = 0;
    const scored: Array<[string, number]> = [];
    for (const [id, biomechWeight] of entries) {
      const m = actMap.get(id);
      const prof = byId[id];
      if (!m || !prof || biomechWeight <= 0) continue;
      const effAct = Math.max(0.02, m.activation - 0.04);
      const leverFactor = clamp(prof.rIntCm / Math.max(1.2, refArmCm), 0.35, 1.85) * prof.lop;
      const w = effAct * leverFactor * biomechWeight;
      if (w > 0) {
        scored.push([id, w]);
        totalW += w;
      }
    }
    if (totalW <= 1e-6) return;
    for (const [id, w] of scored) {
      const shareNm = jointTorqueNm * (w / totalW);
      const prof = byId[id];
      prof[slotKey] += shareNm;
      prof.torqueNm += shareNm;
      if (jointTorqueNm > prof.jointTorqueNm) {
        prof.jointTorqueNm = jointTorqueNm;
      }
    }
  };

  // A) Hip Joint
  if (rawHipNm > 1e-3) {
    if (exerciseId === 'crunch') {
      const isSitup = hasLopFault('hip_flexor_situp') || hipFlexDeg > 58;
      const isPelvisLift = hasLopFault('pelvis_lift_crunch');
      splitJointTorque(rawHipNm, 'hipNm', 3.4 * femurScale, [
        ['hip_flexors', isSitup || isPelvisLift ? 1.32 : 1.05],
        ['quadriceps', isSitup ? 0.52 : 0.38],
        ['tibialis', isSitup ? 0.34 : 0.2],
        ['hamstrings', 0.2],
        ['adductors', 0.14],
      ]);
    } else {
      const gmOrShoot =
        (exerciseId === 'squat' && hasLopFault('good_morning_squat')) ||
        (exerciseId === 'deadlift' && hasLopFault('hip_shoot_early'));
      splitJointTorque(rawHipNm, 'hipNm', 5.2 * femurScale, [
        ['gluteus', 1.38],
        ['adductors', exerciseId === 'squat' ? 0.88 : exerciseId === 'deadlift' ? 0.82 : 0.62],
        ['hamstrings', exerciseId === 'deadlift' ? (gmOrShoot ? 1.28 : 1.14) : gmOrShoot ? 1.04 : 0.72],
        ['abductors', hasLopFault('knee_varus') ? 0.34 : 0.22],
      ]);
    }
  }

  // B) Knee Joint
  if (rawKneeNm > 1e-3) {
    splitJointTorque(rawKneeNm, 'kneeNm', 4.4 * femurScale, [
      ['quadriceps', 1.24],
      ['calves', 0.08],
      ['hamstrings', 0.06],
    ]);
  }

  // C) Ankle Joint
  if (ankleTorqueNm > 1e-3) {
    const isBackHeel = hasLopFault('backward_heel_shift');
    splitJointTorque(ankleTorqueNm, 'ankleNm', 4.4 * tibiaScale, [
      ['calves', isBackHeel ? 0.76 : 1.2],
      ['tibialis', isBackHeel ? 1.18 : 0.68],
    ]);
  }

  // D) Spine / Trunk
  const dlHyperTrunkNm =
    exerciseId === 'deadlift' && hasLopFault('lumbar_hyperext_hinge')
      ? (0.38 * bwKg + 0.15 * extLoadKg) * 9.81 * 0.065 * smoothstep(0.35, 0.5, frame.progress) * (1 - smoothstep(0.5, 0.66, frame.progress))
      : 0;
  const effTrunkNm = trunkTorqueNm + dlHyperTrunkNm;
  if (effTrunkNm > 1e-3) {
    if (exerciseId === 'crunch') {
      const isSitup = hasLopFault('hip_flexor_situp');
      splitJointTorque(effTrunkNm, 'trunkNm', 8.8 * torsoScale, [
        ['core', isSitup || hasLopFault('pelvis_lift_crunch') ? 0.88 : 1.35],
        ['obliques', 0.96],
        ['serratus', 0.2],
        ['neck', hasLopFault('neck_pull') ? 0.56 : 0.1],
      ]);
    } else if (exerciseId === 'bench') {
      splitJointTorque(effTrunkNm, 'trunkNm', 5.4 * torsoScale, [
        ['erector', benchHipLiftCm >= 2.0 || hasLopFault('glutes_off_bench') ? 1.65 : 1.32],
        ['gluteus', benchHipLiftCm >= 2.0 || hasLopFault('glutes_off_bench') ? 0.78 : 0.22],
        ['obliques', 0.26],
      ]);
    } else {
      const erectorFault =
        hasLopFault('butt_wink') ||
        hasLopFault('lumbar_rounding') ||
        hasLopFault('good_morning_squat') ||
        hasLopFault('hip_shoot_early') ||
        hasLopFault('lumbar_hyperext_hinge');
      splitJointTorque(effTrunkNm, 'trunkNm', 5.5 * torsoScale, [
        ['erector', erectorFault ? 1.66 : 1.4],
        ['core', 0.24],
        ['obliques', 0.22],
      ]);
    }
  }

  // E) 3D Shoulder Joint
  if (exerciseId === 'deadlift') {
    const dlHangTorqueNm =
      (extLoadKg + bwKg * 0.1) * 9.81 * 0.065 * (frame.metrics.barHeightCm > 24 ? 1.0 : 0.5);
    const isSumo = settings.deadliftStyle === 'sumo';
    const isShrugged = hasLopFault('shrugged_deadlift');
    splitJointTorque(dlHangTorqueNm, 'hangNm', 3.4 * armScale, [
      ['lats', isSumo ? 0.85 : isShrugged ? 0.88 : 1.1],
      ['trapezius', isShrugged ? 1.42 : 0.95],
      ['forearms', isShrugged ? 0.72 : 0.58],
      ['rhomboids', isShrugged ? 0.44 : 0.36],
      ['rotator_cuff', 0.22],
      ...(isShrugged ? ([['biceps', 0.46], ['brachialis', 0.36]] as Array<[string, number]>) : []),
    ]);
  } else if (effShoulderNm > 1e-3) {
    if (exerciseId === 'bench') {
      const isTuck = hasLopFault('excessive_tuck');
      splitJointTorque(effShoulderNm, 'shoulderNm', 4.2 * armScale, [
        ['pectorals', isTuck ? 1.08 : 1.42],
        ['deltoids', (isTuck ? 1.24 : 0.96) + Math.max(0, shAbductDeg - 60) / 38],
        ['rotator_cuff', 0.24],
        ['lats', 0.16],
        ['serratus', 0.14],
        ['rhomboids', 0.1],
      ]);
    } else if (exerciseId === 'ohp') {
      const overFrac = clamp((180 - elbowFlexDeg) / 90, 0, 1);
      const scapUpRot = 0.55 + 0.45 * (1 - overFrac);
      splitJointTorque(effShoulderNm, 'shoulderNm', 3.4 * armScale, [
        ['deltoids', lerp(1.02, 1.32, ohpGripNorm) * (hasLopFault('elbow_drop_press') ? 1.18 : 1.35)],
        ['pectorals', (0.34 + 0.36 * overFrac) * lerp(1.12, 0.82, ohpGripNorm)],
        ['trapezius', 0.46 * scapUpRot],
        ['serratus', 0.44 * scapUpRot],
        ['rotator_cuff', hasLopFault('elbow_drop_press') ? 0.34 : 0.24],
      ]);
    } else if (exerciseId === 'pullup') {
      splitJointTorque(effShoulderNm, 'shoulderNm', 4.2 * armScale, [
        ['lats', lerp(0.98, 1.32, pullGripNorm) * (hasLopFault('chin_only_short_pull') ? 1.04 : 1.28)],
        ['rhomboids', hasLopFault('chin_only_short_pull') ? 0.36 : 0.5],
        ['trapezius', 0.46],
        ['deltoids', 0.48],
        ['rotator_cuff', 0.26],
        ['serratus', 0.15],
        ['pectorals', 0.15],
      ]);
    } else if (exerciseId === 'squat') {
      splitJointTorque(effShoulderNm * 0.35, 'shoulderNm', 3.6 * armScale, [
        ['lats', 0.9],
        ['rhomboids', 0.65],
        ['trapezius', 0.6],
        ['deltoids', 0.4],
      ]);
    }
  }

  // F) 3D Elbow Joint
  if (effElbowNm > 1e-3) {
    if (exerciseId === 'bench') {
      splitJointTorque(effElbowNm, 'elbowNm', 2.7 * armScale, [
        ['triceps', hasLopFault('excessive_tuck') ? 1.48 : 1.34],
        ['forearms', 0.12],
        ['biceps', 0.06],
      ]);
    } else if (exerciseId === 'ohp') {
      splitJointTorque(effElbowNm, 'elbowNm', 2.7 * armScale, [
        ['triceps', hasLopFault('elbow_drop_press') ? 1.44 : 1.32],
        ['forearms', hasLopFault('elbow_drop_press') ? 0.18 : 0.11],
      ]);
    } else if (exerciseId === 'pullup') {
      splitJointTorque(effElbowNm, 'elbowNm', 3.1 * armScale, [
        ['brachialis', 1.05],
        ['biceps', 1.05],
        ['forearms', 0.24],
      ]);
    }
  }

  // G) Free Open-Chain Upper Limbs (Crunch arms & plate)
  if (exerciseId === 'crunch') {
    const rawLoad = clamp(settings.crunchAddedKg ?? 0, 0, 25);
    const chestMidX = lerp(frame.joints.hip.x, frame.joints.shoulder.x, 0.72);
    const chestMidY = lerp(frame.joints.hip.y, frame.joints.shoulder.y, 0.72);
    const wristDistChest = Math.hypot(
      frame.joints.wrist.x - chestMidX,
      frame.joints.wrist.y - chestMidY
    );
    const chestRest =
      clamp((24 - wristDistChest) / 9, 0, 1) *
      clamp((8 - (frame.joints.wrist.x - frame.joints.shoulder.x)) / 14, 0, 1);
    const freeLoadKg = rawLoad * (1 - 0.88 * chestRest);
    const uaMassKg = bwKg * 0.056;
    const faMassKg = bwKg * 0.044;
    const faCoMX = lerp(frame.joints.elbow.x, frame.joints.wrist.x, 0.45);
    const uaCoMX = lerp(frame.joints.shoulder.x, frame.joints.elbow.x, 0.44);

    const elGravNm =
      (-facingSign *
        (faMassKg * (1 - 0.65 * chestRest) * (faCoMX - frame.joints.elbow.x) +
          freeLoadKg * (frame.joints.wrist.x - frame.joints.elbow.x)) *
        9.81) /
      100;
    const shGravNm =
      (-facingSign *
        (uaMassKg * (uaCoMX - frame.joints.shoulder.x) +
          faMassKg * (1 - 0.55 * chestRest) * (faCoMX - frame.joints.shoulder.x) +
          freeLoadKg * (frame.joints.wrist.x - frame.joints.shoulder.x)) *
        9.81) /
      100;

    if (Math.abs(elGravNm) > 0.2) {
      if (elGravNm > 0) {
        splitJointTorque(Math.abs(elGravNm), 'freeArmNm', 2.7 * armScale, [
          ['triceps', 1.25],
          ['forearms', 0.16],
        ]);
      } else {
        splitJointTorque(Math.abs(elGravNm), 'freeArmNm', 3.1 * armScale, [
          ['biceps', 1.08],
          ['brachialis', 0.94],
          ['forearms', 0.16],
        ]);
      }
    }
    if (Math.abs(shGravNm) > 0.25) {
      if (shGravNm > 0) {
        splitJointTorque(Math.abs(shGravNm), 'freeArmNm', 4.0 * armScale, [
          ['lats', 1.05],
          ['triceps', 0.5],
          ['rotator_cuff', 0.42],
          ['deltoids', 0.4],
          ['serratus', 0.3],
        ]);
      } else {
        splitJointTorque(Math.abs(shGravNm), 'freeArmNm', 3.8 * armScale, [
          ['deltoids', 1.1],
          ['pectorals', 0.72],
          ['serratus', 0.34],
          ['rotator_cuff', 0.28],
        ]);
      }
    }
  }

  // H) Free Suspended Lower Limbs (Pull-up L-Sit / knee raise / arched hang)
  if (
    frame.joints.knee &&
    frame.joints.ankle &&
    (exerciseId === 'pullup' ||
      (frame.isCustomPose && exerciseId !== 'bench' && frame.joints.ankle.y > 14))
  ) {
    const thighM = bwKg * 0.2;
    const shinM = bwKg * 0.093;
    const footM = bwKg * 0.029;
    const kx = frame.joints.knee.x;
    const ax = frame.joints.ankle.x;
    const tx = frame.joints.footToe ? frame.joints.footToe.x : ax + 10 * facingSign;
    const thighX = lerp(frame.joints.hip.x, kx, 0.433);
    const shinX = lerp(kx, ax, 0.433);
    const footX = lerp(ax, tx, 0.5);

    const legHipNm =
      (facingSign *
        (thighM * (thighX - frame.joints.hip.x) +
          shinM * (shinX - frame.joints.hip.x) +
          footM * (footX - frame.joints.hip.x)) *
        9.81) /
      100;
    const legKneeNm =
      (facingSign * (shinM * (shinX - kx) + footM * (footX - kx)) * 9.81) / 100;

    if (Math.abs(legHipNm) > 0.6) {
      if (legHipNm > 0) {
        splitJointTorque(Math.abs(legHipNm), 'freeLegNm', 4.5 * femurScale, [
          ['hip_flexors', 1.18],
          ['core', 0.82],
          ['quadriceps', 0.72],
          ['obliques', 0.56],
          ['adductors', 0.24],
        ]);
      } else {
        splitJointTorque(Math.abs(legHipNm), 'freeLegNm', 5.0 * femurScale, [
          ['gluteus', 1.12],
          ['hamstrings', 0.82],
          ['erector', 0.72],
        ]);
      }
    }
    if (Math.abs(legKneeNm) > 0.4) {
      if (legKneeNm > 0) {
        splitJointTorque(Math.abs(legKneeNm), 'freeLegNm', 4.0 * femurScale, [
          ['quadriceps', 1.22],
          ['tibialis', 0.14],
        ]);
      } else {
        splitJointTorque(Math.abs(legKneeNm), 'freeLegNm', 5.2 * femurScale, [['hamstrings', 1.15]]);
      }
    }
  }

  // --- 6. Isometric / Postural Stabilizer Torque Fallback & Force Calculation (F = τ / r_int) ---
  for (const m of muscles) {
    const prof = byId[m.id];
    if (prof.torqueNm < 0.3 && m.activation >= INACTIVE_ACTIVATION_THRESHOLD) {
      // Pure isometric stabilizers (bar-shelf in Squat, bench leg-drive, pull-up grip, neck control)
      let isoTorqueNm = 0;
      let isoJointNm = 0;
      if (exerciseId === 'squat' && (m.id === 'rhomboids' || m.id === 'trapezius' || m.id === 'rotator_cuff' || m.id === 'neck')) {
        isoJointNm = rawLumbarNm * 0.45 + extLoadKg * 0.35;
        isoTorqueNm = isoJointNm * m.activation * 0.42;
      } else if (exerciseId === 'bench' && (m.id === 'gluteus' || m.id === 'quadriceps' || m.id === 'abductors' || m.id === 'adductors' || m.id === 'erector' || m.id === 'obliques')) {
        isoJointNm = bwKg * 0.38 * 9.81 * 0.1;
        isoTorqueNm = isoJointNm * m.activation * 0.75;
      } else if (exerciseId === 'pullup' && (m.id === 'forearms' || m.id === 'core' || m.id === 'obliques' || m.id === 'hip_flexors' || m.id === 'adductors' || m.id === 'neck')) {
        const pullLoadN = (bwKg + extLoadKg) * 9.81;
        isoJointNm = m.id === 'forearms' ? pullLoadN * 0.026 : pullLoadN * 0.055;
        isoTorqueNm = isoJointNm * clamp(m.activation * 0.95, 0.2, 1.0);
      } else if (exerciseId === 'ohp' && (m.id === 'core' || m.id === 'obliques' || m.id === 'erector' || m.id === 'gluteus' || m.id === 'abductors' || m.id === 'calves' || m.id === 'neck' || m.id === 'rhomboids')) {
        isoJointNm = sysForceN * 0.055;
        isoTorqueNm = isoJointNm * m.activation * 0.52;
      } else if (exerciseId === 'deadlift' && (m.id === 'brachialis' || m.id === 'calves' || m.id === 'tibialis' || m.id === 'neck')) {
        isoJointNm = (extLoadKg + bwKg * 0.1) * 9.81 * 0.04;
        isoTorqueNm = isoJointNm * m.activation * 0.48;
      } else if (exerciseId === 'crunch') {
        isoJointNm = Math.max(4, rawSpineNm + rawHipNm);
        isoTorqueNm = isoJointNm * m.activation * 0.18;
      }
      if (isoTorqueNm > 0) {
        prof.torqueNm = isoTorqueNm;
        prof.jointTorqueNm = Math.max(prof.jointTorqueNm, isoJointNm);
      }
    }

    const rMeters = Math.max(0.014, prof.rIntCm / 100);
    prof.forceN = prof.torqueNm / rMeters;

    // Concise Biomechanical Factor Explanation
    const rLabel = `r=${prof.rIntCm.toFixed(1)} cm · LoP ${Math.round(prof.lop * 100)}%`;
    if (exerciseId === 'squat') {
      const barLabel = settings.squatBarPos === 'high' ? 'High-Bar' : 'Low-Bar';
      if (m.id === 'quadriceps') {
        prof.factorNote = `Leva rotulea (${rLabel}) · ${barLabel}` + (heelLiftCm > 0 ? ` + tacco ${heelLiftCm} cm` : '');
      } else if (m.id === 'hamstrings') {
        prof.factorNote = `Paradosso di Lombard (${rLabel})`;
      } else if (m.id === 'adductors') {
        prof.factorNote = `Stance ${settings.squatStanceWidthCm || 46} cm + flessione anca (${rLabel})`;
      } else if (m.id === 'gluteus' || m.id === 'abductors') {
        prof.factorNote = `Estensione anca ${barLabel} (${rLabel})`;
      } else if (m.id === 'erector' || m.id === 'core' || m.id === 'obliques') {
        prof.factorNote = `Momento L5/S1 (${rLabel})`;
      } else {
        prof.factorNote = `Stabilità & tenuta carico (${rLabel})`;
      }
    } else if (exerciseId === 'bench') {
      const gripCm = settings.benchGripWidthCm || 62;
      if (m.id === 'pectorals') {
        prof.factorNote = `Adduzione 3D + presa ${gripCm} cm (${rLabel})`;
      } else if (m.id === 'deltoids') {
        prof.factorNote = `Flessione/flare spalla (${rLabel})`;
      } else if (m.id === 'triceps') {
        prof.factorNote = `Leva olecranica gomito (${rLabel})`;
      } else if (m.id === 'erector') {
        prof.factorNote =
          benchHipLiftCm >= 2.5
            ? `Ponte lombare +${benchHipLiftCm.toFixed(1)} cm bacino (${rLabel})`
            : `Tenuta arco toracico (${rLabel})`;
      } else {
        prof.factorNote = `Controllo scapole / leg drive (${rLabel})`;
      }
    } else if (exerciseId === 'deadlift') {
      const styleLabel = settings.deadliftStyle === 'sumo' ? `Sumo ${settings.sumoStanceWidthCm || 98} cm` : 'Regular';
      if (m.id === 'hamstrings') {
        prof.factorNote = `Paradosso di Lombard ${styleLabel} (${rLabel})`;
      } else if (m.id === 'gluteus' || m.id === 'adductors') {
        prof.factorNote = `Estensione anca ${styleLabel} (${rLabel})`;
      } else if (m.id === 'quadriceps') {
        prof.factorNote = `Spinta ginocchio ${styleLabel} (${rLabel})`;
      } else if (m.id === 'erector' || m.id === 'core' || m.id === 'obliques') {
        prof.factorNote = `Momento lombare L5/S1 (${rLabel})`;
      } else {
        prof.factorNote = `Sospensione bilanciere (${rLabel})`;
      }
    } else if (exerciseId === 'ohp') {
      if (m.id === 'deltoids' || m.id === 'pectorals' || m.id === 'trapezius' || m.id === 'serratus') {
        prof.factorNote = `Elevazione 3D spalla (${rLabel})`;
      } else if (m.id === 'triceps') {
        prof.factorNote = `Estensione olecranica gomito (${rLabel})`;
      } else {
        prof.factorNote = `Stabilità assiale tronco (${rLabel})`;
      }
    } else if (exerciseId === 'pullup') {
      if (m.id === 'lats' || m.id === 'rhomboids' || m.id === 'trapezius' || m.id === 'deltoids') {
        prof.factorNote = `Line of pull 3D omero (${rLabel})`;
      } else if (m.id === 'biceps' || m.id === 'brachialis') {
        prof.factorNote = `Leva flessoria gomito (${rLabel})`;
      } else {
        prof.factorNote = `Presa & tenuta corpo sospeso (${rLabel})`;
      }
    } else {
      if (m.id === 'core' || m.id === 'obliques') {
        prof.factorNote = `Flessione spinale (${rLabel})`;
      } else if (m.id === 'hip_flexors') {
        prof.factorNote = `Leva anca (${rLabel})`;
      } else {
        prof.factorNote = `Controllo segmenti / disco (${rLabel})`;
      }
    }
  }

  return { byId, effShoulderNm, effElbowNm, ankleTorqueNm };
}

function torsoLeanFromFrame(frame: KinematicFrame): number {
  return Math.abs(frame.metrics.torsoLeanDeg ?? 0);
}

function integrateTrajectoryMuscleWork(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  frames: KinematicFrame[],
  targetTotalBudgetJ: number | null
): MuscleWorkDistribution {
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const extLoadKg =
    exerciseId === 'pullup'
      ? clamp(settings.pullupAddedKg || 0, 0, 80)
      : exerciseId === 'crunch'
      ? clamp(settings.crunchAddedKg || 0, 0, 25)
      : clamp(settings.barbellLoadKg || 100, 20, 350);
  const sysForceN = (bwKg + extLoadKg) * 9.81;
  const hasWorkFault = (id: Parameters<typeof hasTechnicalFault>[1]) =>
    hasTechnicalFault(settings, id);
  const steps = Math.max(1, frames.length - 1);

  const rawById: Record<string, number> = {};
  const dynById: Record<string, number> = {};
  const stabById: Record<string, number> = {};
  const rawSnapshots: Array<Record<string, number>> = [{}];

  const addWork = (id: string, amount: number, isDynamic = true) => {
    if (amount > 0 && Number.isFinite(amount)) {
      rawById[id] = (rawById[id] || 0) + amount;
      if (isDynamic) {
        dynById[id] = (dynById[id] || 0) + amount;
      } else {
        stabById[id] = (stabById[id] || 0) + amount;
      }
    }
  };

  const benchStanceNorm = clamp(((settings.benchStanceWidthCm || 56) - 32) / 52, 0, 1);

  const jointTotalsDeg = {
    hip: 0,
    knee: 0,
    ankle: 0,
    trunk: 0,
    shoulder: 0,
    elbow: 0,
  };

  for (let k = 0; k < steps; k++) {
    const fA = frames[k];
    const fB = frames[k + 1];
    const fMid = interpolateManualFrame(fA, fB, 0.5);
    const midMuscles = computeRawMuscleActivations(exerciseId, anthro, settings, fMid);
    const mech = computeFrameLineOfPullAndTorque(
      exerciseId,
      anthro,
      settings,
      fMid,
      midMuscles
    );

    // --- 1. Exact Angular Displacements (radians) ---
    const hipA =
      fA.metrics.hipAngleDeg ??
      angleDeg3Pts(
        fA.joints.hip,
        fA.joints.knee ?? { x: fA.joints.hip.x, y: fA.joints.hip.y - 30 },
        fA.joints.shoulder
      );
    const hipB =
      fB.metrics.hipAngleDeg ??
      angleDeg3Pts(
        fB.joints.hip,
        fB.joints.knee ?? { x: fB.joints.hip.x, y: fB.joints.hip.y - 30 },
        fB.joints.shoulder
      );
    const dHipRad = Math.abs(hipB - hipA) * DEG_TO_RAD;

    const kneeA =
      fA.metrics.kneeAngleDeg ??
      (fA.joints.knee && fA.joints.ankle
        ? angleDeg3Pts(fA.joints.knee, fA.joints.ankle, fA.joints.hip)
        : 170);
    const kneeB =
      fB.metrics.kneeAngleDeg ??
      (fB.joints.knee && fB.joints.ankle
        ? angleDeg3Pts(fB.joints.knee, fB.joints.ankle, fB.joints.hip)
        : 170);
    const dKneeRad = Math.abs(kneeB - kneeA) * DEG_TO_RAD;

    const ankleA =
      fA.metrics.ankleAngleDeg ??
      (fA.joints.ankle && fA.joints.knee && fA.joints.footToe
        ? angleDeg3Pts(fA.joints.ankle, fA.joints.knee, fA.joints.footToe)
        : 100);
    const ankleB =
      fB.metrics.ankleAngleDeg ??
      (fB.joints.ankle && fB.joints.knee && fB.joints.footToe
        ? angleDeg3Pts(fB.joints.ankle, fB.joints.knee, fB.joints.footToe)
        : 100);
    const dAnkleRad = Math.abs(ankleB - ankleA) * DEG_TO_RAD;

    const elbowA =
      fA.metrics.elbowAngleDeg ??
      angleDeg3Pts(fA.joints.elbow, fA.joints.shoulder, fA.joints.wrist);
    const elbowB =
      fB.metrics.elbowAngleDeg ??
      angleDeg3Pts(fB.joints.elbow, fB.joints.shoulder, fB.joints.wrist);
    const dElbowRad = Math.abs(elbowB - elbowA) * DEG_TO_RAD;

    const torsoA =
      fA.metrics.torsoLeanDeg ??
      Math.abs(
        Math.atan2(fA.joints.shoulder.x - fA.joints.hip.x, fA.joints.shoulder.y - fA.joints.hip.y) *
          RAD_TO_DEG
      );
    const torsoB =
      fB.metrics.torsoLeanDeg ??
      Math.abs(
        Math.atan2(fB.joints.shoulder.x - fB.joints.hip.x, fB.joints.shoulder.y - fB.joints.hip.y) *
          RAD_TO_DEG
      );
    const dTorsoRad = Math.abs(torsoB - torsoA) * DEG_TO_RAD;

    const spineA = Math.abs(fA.spineFlexionDeg ?? fA.metrics.spineFlexionDeg ?? 0);
    const spineB = Math.abs(fB.spineFlexionDeg ?? fB.metrics.spineFlexionDeg ?? 0);
    const dSpineRad = Math.abs(spineB - spineA) * DEG_TO_RAD;

    const uA = getHumerusUnit3D(fA.joints.shoulder, fA.joints.elbow, anthro.upperArmCm);
    const uB = getHumerusUnit3D(fB.joints.shoulder, fB.joints.elbow, anthro.upperArmCm);
    const dSh3DRad = Math.acos(
      clamp(uA[0] * uB[0] + uA[1] * uB[1] + uA[2] * uB[2], -1, 1)
    );

    const effSpineRad =
      exerciseId === 'crunch'
        ? dSpineRad + 0.35 * dTorsoRad
        : exerciseId === 'squat' || exerciseId === 'deadlift'
        ? dSpineRad + 0.56 * dTorsoRad
        : dSpineRad + 0.26 * dTorsoRad;

    const neckAngA = Math.atan2(
      fA.joints.head.y - fA.joints.shoulder.y,
      fA.joints.head.x - fA.joints.shoulder.x
    );
    const neckAngB = Math.atan2(
      fB.joints.head.y - fB.joints.shoulder.y,
      fB.joints.head.x - fB.joints.shoulder.x
    );
    let dNeckRad = Math.abs(neckAngB - neckAngA);
    if (dNeckRad > Math.PI) dNeckRad = Math.PI * 2 - dNeckRad;

    // --- 2. Unified Per-Muscle Rotational Mechanical Work W = ∫ (τ_muscle · dθ) ---
    const dBarY_m = Math.max(0, (fB.metrics.barHeightCm - fA.metrics.barHeightCm) / 100);
    const dFreeArmRad = Math.max(dElbowRad, dSh3DRad, 0.05 / steps);
    const dFreeLegRad = Math.max(dHipRad, dKneeRad, 0.035 / steps);

    for (const [id, prof] of Object.entries(mech.byId)) {
      if (prof.hipNm > 1e-4 && dHipRad > 1e-4) {
        addWork(id, prof.hipNm * dHipRad, true);
      }
      if (prof.kneeNm > 1e-4 && dKneeRad > 1e-4) {
        addWork(id, prof.kneeNm * dKneeRad, true);
      }
      if (prof.ankleNm > 1e-4 && dAnkleRad > 1e-4) {
        addWork(id, prof.ankleNm * dAnkleRad, true);
      }
      if (prof.trunkNm > 1e-4 && effSpineRad > 1e-4) {
        addWork(id, prof.trunkNm * effSpineRad, true);
      }
      if (prof.shoulderNm > 1e-4 && dSh3DRad > 1e-4) {
        addWork(id, prof.shoulderNm * dSh3DRad, true);
      }
      if (prof.elbowNm > 1e-4 && dElbowRad > 1e-4) {
        addWork(id, prof.elbowNm * dElbowRad, true);
      }
      if (prof.freeArmNm > 1e-4) {
        addWork(id, prof.freeArmNm * dFreeArmRad, true);
      }
      if (prof.freeLegNm > 1e-4) {
        addWork(id, prof.freeLegNm * dFreeLegRad, true);
      }
      if (prof.hangNm > 1e-4 && dBarY_m > 1e-4) {
        // Scale hang work smoothly over bar vertical travel
        addWork(id, prof.hangNm * (dBarY_m / 0.16), true);
      }
    }

    if (exerciseId === 'crunch' && hasWorkFault('neck_pull') && dNeckRad > 1e-4) {
      addWork('neck', Math.max(3, extLoadKg * 0.4 + 4.5) * 9.81 * 0.14 * dNeckRad, true);
    }

    // Accumulate total joint ROM (deg) across trajectory
    jointTotalsDeg.hip += dHipRad * RAD_TO_DEG;
    jointTotalsDeg.knee += dKneeRad * RAD_TO_DEG;
    jointTotalsDeg.ankle += dAnkleRad * RAD_TO_DEG;
    jointTotalsDeg.trunk += effSpineRad * RAD_TO_DEG;
    jointTotalsDeg.shoulder += dSh3DRad * RAD_TO_DEG;
    jointTotalsDeg.elbow += dElbowRad * RAD_TO_DEG;

    // --- 3. Tendon / Isometric Stabilization Micro-Work ---
    const romScaleM = Math.max(
      0.08,
      Math.abs(fB.metrics.barHeightCm - fA.metrics.barHeightCm) / 100 + 0.012 / steps
    );
    const stabBudgetStepJ = sysForceN * Math.min(0.024 / steps, romScaleM * 0.045);
    const stabWeights: Array<[string, number]> = [];
    let stabWeightSum = 0;
    for (const m of midMuscles) {
      if (m.activation <= INACTIVE_ACTIVATION_THRESHOLD) continue;
      const roleMult =
        m.role === 'stabilizer' ? 1.0 : m.role === 'synergist' ? 0.35 : 0.12;
      const benchDriveMult =
        exerciseId === 'bench' &&
        (m.id === 'gluteus' || m.id === 'quadriceps' || m.id === 'abductors' || m.id === 'adductors')
          ? 0.9 + 0.5 * benchStanceNorm
          : 1.0;
      const w = Math.pow(m.activation - 0.12, 1.15) * roleMult * benchDriveMult;
      if (w > 0) {
        stabWeights.push([m.id, w]);
        stabWeightSum += w;
      }
    }
    if (stabWeightSum > 1e-6) {
      for (const [id, w] of stabWeights) {
        addWork(id, stabBudgetStepJ * (w / stabWeightSum), false);
      }
    }

    rawSnapshots.push({ ...rawById });
  }

  let rawTotalJ = 0;
  for (const val of Object.values(rawById)) rawTotalJ += val;

  if (rawTotalJ <= 1e-4) {
    return {
      workById: {},
      cumSnapshots: Array.from({ length: steps + 1 }, () => ({})),
      totalWorkJ: 0,
      romDegById: {},
      isIsometricById: {},
    };
  }

  const finalTotalJ =
    targetTotalBudgetJ !== null
      ? targetTotalBudgetJ >= rawTotalJ * 0.38
        ? targetTotalBudgetJ
        : Math.max(targetTotalBudgetJ, rawTotalJ)
      : rawTotalJ;

  const scale = finalTotalJ / rawTotalJ;
  const workById: Record<string, number> = {};
  for (const [id, val] of Object.entries(rawById)) {
    workById[id] = val * scale;
  }
  const cumSnapshots = rawSnapshots.map((snap) => {
    const scaled: Record<string, number> = {};
    for (const [id, val] of Object.entries(snap)) {
      scaled[id] = val * scale;
    }
    return scaled;
  });

  const romDegById: Record<string, number> = {};
  const isIsometricById: Record<string, boolean> = {};
  const muscleIds = new Set([...Object.keys(rawById), ...Object.keys(stabById)]);

  const getPrimaryJointRomForMuscle = (id: string): number => {
    switch (id) {
      case 'quadriceps':
        return exerciseId === 'crunch' || exerciseId === 'pullup'
          ? Math.max(jointTotalsDeg.hip, jointTotalsDeg.knee)
          : jointTotalsDeg.knee;
      case 'gluteus':
      case 'hamstrings':
      case 'adductors':
      case 'abductors':
      case 'hip_flexors':
        return jointTotalsDeg.hip;
      case 'calves':
      case 'tibialis':
        return jointTotalsDeg.ankle;
      case 'erector':
      case 'core':
      case 'obliques':
        return exerciseId === 'crunch'
          ? jointTotalsDeg.trunk
          : exerciseId === 'squat' || exerciseId === 'deadlift'
          ? id === 'erector'
            ? jointTotalsDeg.trunk
            : Math.min(jointTotalsDeg.trunk, 8)
          : 0;
      case 'pectorals':
      case 'deltoids':
      case 'lats':
      case 'rhomboids':
      case 'trapezius':
      case 'serratus':
      case 'rotator_cuff':
        return exerciseId === 'squat' || exerciseId === 'deadlift' ? 0 : jointTotalsDeg.shoulder;
      case 'triceps':
      case 'biceps':
      case 'brachialis':
        return exerciseId === 'deadlift' || exerciseId === 'squat' ? 0 : jointTotalsDeg.elbow;
      default:
        return 0;
    }
  };

  for (const id of muscleIds) {
    const dynJ = dynById[id] || 0;
    const stabJ = stabById[id] || 0;
    const jointRom = getPrimaryJointRomForMuscle(id);
    const isoByWork = stabJ > dynJ * 1.45;
    const isoByRoleAndJoint =
      jointRom < 5 ||
      ((exerciseId === 'squat' || exerciseId === 'deadlift') &&
        (id === 'core' ||
          id === 'obliques' ||
          id === 'forearms' ||
          id === 'trapezius' ||
          id === 'rhomboids' ||
          id === 'rotator_cuff' ||
          id === 'neck')) ||
      ((exerciseId === 'bench' || exerciseId === 'ohp') &&
        (id === 'core' ||
          id === 'obliques' ||
          id === 'forearms' ||
          id === 'gluteus' ||
          id === 'quadriceps' ||
          id === 'abductors' ||
          id === 'adductors' ||
          id === 'erector' ||
          id === 'neck')) ||
      (exerciseId === 'pullup' &&
        (id === 'forearms' ||
          id === 'core' ||
          id === 'obliques' ||
          id === 'hip_flexors' ||
          id === 'adductors' ||
          id === 'neck'));

    const isIso = isoByWork || isoByRoleAndJoint;
    isIsometricById[id] = isIso;
    romDegById[id] = isIso ? Math.min(jointRom, 4) : Math.round(jointRom);
  }

  return {
    workById,
    cumSnapshots,
    totalWorkJ: finalTotalJ,
    romDegById,
    isIsometricById,
  };
}

function getExerciseMuscleBundle(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): RepMuscleWorkBundle {
  const cacheKey = JSON.stringify([exerciseId, anthro, settings]);
  const cached = repWorkCache.get(cacheKey);
  if (cached) return cached;

  const steps = 32;
  const isEccentricFirst = exerciseId === 'squat' || exerciseId === 'bench';
  const concStart = isEccentricFirst ? 0.5 : 0.0;
  const concEnd = isEccentricFirst ? 1.0 : 0.5;
  const eccStart = isEccentricFirst ? 0.0 : 0.5;
  const eccEnd = isEccentricFirst ? 0.5 : 1.0;

  const concFrames = Array.from({ length: steps + 1 }, (_, i) =>
    solveExerciseFrame(exerciseId, anthro, settings, lerp(concStart, concEnd, i / steps))
  );
  const eccFrames = Array.from({ length: steps + 1 }, (_, i) =>
    solveExerciseFrame(exerciseId, anthro, settings, lerp(eccStart, eccEnd, i / steps))
  );
  const dyn = analyzeExerciseDynamics(exerciseId, anthro, settings);
  const bundle: RepMuscleWorkBundle = {
    concentric: integrateTrajectoryMuscleWork(
      exerciseId,
      anthro,
      settings,
      concFrames,
      dyn.mechanicalWorkJ
    ),
    eccentric: integrateTrajectoryMuscleWork(
      exerciseId,
      anthro,
      settings,
      eccFrames,
      dyn.mechanicalWorkJ
    ),
  };

  if (repWorkCache.size >= 36) {
    const oldest = repWorkCache.keys().next().value;
    if (oldest !== undefined) repWorkCache.delete(oldest);
  }
  repWorkCache.set(cacheKey, bundle);
  return bundle;
}

function interpolateSnapshotValue(
  snapshots: Array<Record<string, number>>,
  id: string,
  t: number
): number {
  const lastIdx = snapshots.length - 1;
  if (lastIdx <= 0) return 0;
  const clamped = clamp(t, 0, 1);
  const pos = clamped * lastIdx;
  const idx0 = Math.floor(pos);
  const idx1 = Math.min(lastIdx, idx0 + 1);
  const frac = pos - idx0;
  return lerp(snapshots[idx0][id] ?? 0, snapshots[idx1][id] ?? 0, frac);
}

/**
 * Biomechanical Lever-Arm, Line-of-Pull & Joint-Torque Muscle Activation Engine
 * Computes instantaneous muscular effort (%) across every primary and secondary muscle
 * directly from live joint torques (τ = F · d_lever) AND enriches every muscle with:
 * - Individual muscle instantaneous torque share (torqueNm) & total joint torque (jointTorqueNm)
 * - Physiological internal moment arm r_int(θ) in cm & 3D Line of Pull alignment (%)
 * - Estimated internal tendon/muscle tensile force (N)
 * - Live cumulative mechanical work (workJ: + in concentric/manual, - in eccentric) & repWorkJ.
 */
export function calculateMuscleActivations(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  frame: KinematicFrame
): MuscleInfo[] {
  const result = computeRawMuscleActivations(exerciseId, anthro, settings, frame);
  const liveMech = computeFrameLineOfPullAndTorque(
    exerciseId,
    anthro,
    settings,
    frame,
    result
  );
  const isCustom = Boolean(frame.isCustomPose);

  if (isCustom) {
    const baseFrame = solveExerciseFrame(exerciseId, anthro, settings, 0);
    const manualSummary = computeManualPoseWork(exerciseId, anthro, settings, frame);
    const steps = 14;
    const traj = Array.from({ length: steps + 1 }, (_, i) =>
      interpolateManualFrame(baseFrame, frame, i / steps)
    );
    const workDist = integrateTrajectoryMuscleWork(
      exerciseId,
      anthro,
      settings,
      traj,
      manualSummary.mechanicalWorkJ
    );
    const denomJ = Math.max(1e-4, workDist.totalWorkJ);

    return result.map((m) => {
      const workJ = workDist.workById[m.id] ?? 0;
      const workSharePct =
        workDist.totalWorkJ > 0.05 ? Math.round((workJ / denomJ) * 100) : 0;
      const isIso = workDist.isIsometricById[m.id] ?? m.role === 'stabilizer';
      const romDeg = workDist.romDegById[m.id] ?? 0;
      const prof = liveMech.byId[m.id];
      return {
        ...m,
        workJ,
        repWorkJ: workJ,
        workSharePct,
        workPhase: 'manual',
        isLiveManualWork: true,
        isIsometric: isIso,
        romDeg,
        torqueNm: prof?.torqueNm ?? 0,
        jointTorqueNm: prof?.jointTorqueNm ?? 0,
        internalMomentArmCm: prof?.rIntCm ?? 3.5,
        lineOfPullPct: Math.round((prof?.lop ?? 0.8) * 100),
        muscleForceN: prof?.forceN ?? 0,
        mechanicalFactorNote: prof?.factorNote ?? '',
      };
    });
  }

  const bundle = getExerciseMuscleBundle(exerciseId, anthro, settings);
  const p = clamp(frame.progress, 0, 1);
  const isEccentricFirst = exerciseId === 'squat' || exerciseId === 'bench';
  const workPhase: 'concentric' | 'eccentric' = isEccentricFirst
    ? p > 0.5
      ? 'concentric'
      : 'eccentric'
    : p <= 0.5
    ? 'concentric'
    : 'eccentric';
  const phaseT = isEccentricFirst
    ? workPhase === 'eccentric'
      ? clamp(p / 0.5, 0, 1)
      : clamp((p - 0.5) / 0.5, 0, 1)
    : workPhase === 'concentric'
    ? clamp(p / 0.5, 0, 1)
    : clamp((p - 0.5) / 0.5, 0, 1);

  const activeDist = workPhase === 'concentric' ? bundle.concentric : bundle.eccentric;
  const repDist = bundle.concentric;
  const denomJ = Math.max(1e-4, repDist.totalWorkJ);

  return result.map((m) => {
    const repWorkJ = repDist.workById[m.id] ?? 0;
    const rawCumJ = interpolateSnapshotValue(activeDist.cumSnapshots, m.id, phaseT);
    const liveWorkJ = workPhase === 'eccentric' ? -rawCumJ : rawCumJ;
    const workSharePct =
      repDist.totalWorkJ > 0.05 ? Math.round((repWorkJ / denomJ) * 100) : 0;
    const isIso = repDist.isIsometricById[m.id] ?? m.role === 'stabilizer';
    const romDeg = repDist.romDegById[m.id] ?? 0;
    const prof = liveMech.byId[m.id];
    return {
      ...m,
      workJ: liveWorkJ,
      repWorkJ,
      workSharePct,
      workPhase,
      isLiveManualWork: false,
      isIsometric: isIso,
      romDeg,
      torqueNm: prof?.torqueNm ?? 0,
      jointTorqueNm: prof?.jointTorqueNm ?? 0,
      internalMomentArmCm: prof?.rIntCm ?? 3.5,
      lineOfPullPct: Math.round((prof?.lop ?? 0.8) * 100),
      muscleForceN: prof?.forceN ?? 0,
      mechanicalFactorNote: prof?.factorNote ?? '',
    };
  });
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
