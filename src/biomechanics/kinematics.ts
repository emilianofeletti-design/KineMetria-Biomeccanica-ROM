import {
  Anthropometrics,
  BenchGrip,
  DynamicLoadSummary,
  ExerciseAnalysis,
  ExerciseId,
  ExerciseSettings,
  FrontalFrame,
  JointAngle,
  JointStressAlert,
  JointTorque,
  KinematicFrame,
  Point2D,
  PullupGrip,
  TechnicalFaultId,
} from './types';

export const DEFAULT_ANTHROPOMETRICS: Anthropometrics = {
  heightCm: 176,
  bodyWeightKg: 78,
  femurCm: 43,
  tibiaCm: 40,
  torsoCm: 52,
  upperArmCm: 32,
  forearmCm: 26,
  shoulderWidthCm: 42,
  chestDepthCm: 23,
};

export const DEFAULT_SETTINGS: ExerciseSettings = {
  squatDepth: 'parallel',
  squatBarPos: 'high',
  ankleMobilityDeg: 34,
  squatHeelLiftCm: 0,
  squatStanceWidthCm: 46,
  squatGripWidthCm: 68,
  benchGrip: 'medium',
  benchGripWidthCm: 62,
  benchStanceWidthCm: 56,
  benchArch: 'moderate',
  benchBoardCm: 0,
  deadliftStyle: 'conventional',
  deadliftStanceWidthCm: 32,
  sumoStanceWidthCm: 98,
  deadliftGripWidthCm: 50,
  deadliftPlateRadiusCm: 22.5,
  ohpGrip: 'medium',
  ohpGripWidthCm: 54,
  ohpStanceWidthCm: 34,
  pullupGrip: 'shoulder',
  pullupGripWidthCm: 54,
  footAngleDeg: 18,
  technicalFault: 'none',
  barbellLoadKg: 100,
  pullupAddedKg: 0,
};

export interface ExerciseFaultOption {
  id: TechnicalFaultId;
  label: string;
  shortLabel: string;
}

export const EXERCISE_FAULTS: Record<ExerciseId, ExerciseFaultOption[]> = {
  squat: [
    { id: 'none', label: 'Forma Corretta', shortLabel: 'Corretta' },
    { id: 'knee_valgus', label: 'Valgo Ginocchia', shortLabel: 'Valgo' },
    { id: 'butt_wink', label: 'Butt-Wink (Retroversione)', shortLabel: 'Butt-Wink' },
  ],
  bench: [
    { id: 'none', label: 'Forma Corretta', shortLabel: 'Corretta' },
    { id: 'elbow_flare_90', label: 'Gomiti Larghi 90°', shortLabel: 'Gomiti 90°' },
    { id: 'wrist_collapse', label: 'Spinta Fuori Asse', shortLabel: 'Fuori Asse' },
  ],
  deadlift: [
    { id: 'none', label: 'Forma Corretta', shortLabel: 'Corretta' },
    { id: 'lumbar_rounding', label: 'Schiena Curva (Cifosi)', shortLabel: 'Schiena Curva' },
    { id: 'bar_drift', label: 'Bilanciere Lontano', shortLabel: 'Barra Lontana' },
  ],
  ohp: [
    { id: 'none', label: 'Forma Corretta', shortLabel: 'Corretta' },
    { id: 'lumbar_hyperext', label: 'Iperestensione Lombare', shortLabel: 'Iperestensione' },
    { id: 'bar_forward', label: 'Bilanciere Avanti', shortLabel: 'Barra Avanti' },
  ],
  pullup: [
    { id: 'none', label: 'Forma Corretta', shortLabel: 'Corretta' },
    { id: 'neck_poke', label: 'Spalle Chiuse / Collo Avanti', shortLabel: 'Spalle Chiuse' },
    { id: 'kipping_swing', label: 'Oscillazione / Kipping', shortLabel: 'Oscillazione' },
  ],
};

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
    const mult = preset === 'narrow' ? 1.05 : preset === 'wide' ? 1.65 : 1.3;
    return Math.round(clamp(sw * mult, 40, 76));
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
  }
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
    case 'pullup':
      return 22;
  }
}

export interface AnthropometricPreset {
  id: string;
  label: string;
  summary: string;
  values: Anthropometrics;
}

export const ANTHROPOMETRIC_PRESETS: AnthropometricPreset[] = [
  {
    id: 'average',
    label: 'Proporzioni Medie (176 cm)',
    summary: 'Rapporti anatomici bilanciati di riferimento.',
    values: { ...DEFAULT_ANTHROPOMETRICS },
  },
  {
    id: 'long-femur',
    label: 'Femori Lunghi / Busto Corto',
    summary: 'Richiede maggiore inclinazione del busto nello squat.',
    values: {
      heightCm: 180,
      bodyWeightKg: 76,
      femurCm: 48,
      tibiaCm: 42,
      torsoCm: 48,
      upperArmCm: 33,
      forearmCm: 27,
      shoulderWidthCm: 42,
      chestDepthCm: 22,
    },
  },
  {
    id: 'short-femur',
    label: 'Femori Corti / Busto Lungo',
    summary: 'Assetto molto verticale nello squat, ROM ridotto in panca.',
    values: {
      heightCm: 172,
      bodyWeightKg: 74,
      femurCm: 38,
      tibiaCm: 40,
      torsoCm: 55,
      upperArmCm: 30,
      forearmCm: 24,
      shoulderWidthCm: 44,
      chestDepthCm: 26,
    },
  },
  {
    id: 'tall-reach',
    label: 'Statura Alta / Leve Lunghe (190 cm)',
    summary: 'Ampio ROM verticale su tutti i fondamentali.',
    values: {
      heightCm: 190,
      bodyWeightKg: 88,
      femurCm: 49,
      tibiaCm: 45,
      torsoCm: 56,
      upperArmCm: 36,
      forearmCm: 30,
      shoulderWidthCm: 46,
      chestDepthCm: 25,
    },
  },
];

/**
 * Estimates segment lengths from total height using standard Drillis-Contini / Winter ratios.
 */
export function estimateFromHeight(heightCm: number, currentBodyWeightKg?: number): Anthropometrics {
  return {
    heightCm,
    bodyWeightKg: currentBodyWeightKg ?? Math.round(23.5 * (heightCm / 100) ** 2),
    femurCm: Math.round(heightCm * 0.245),
    tibiaCm: Math.round(heightCm * 0.228),
    torsoCm: Math.round(heightCm * 0.295),
    upperArmCm: Math.round(heightCm * 0.182),
    forearmCm: Math.round(heightCm * 0.148),
    shoulderWidthCm: Math.round(heightCm * 0.238),
    chestDepthCm: Math.round(heightCm * 0.132),
  };
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;
const BAR_RADIUS_CM = 1.75; // 28-30mm Olympic bar shaft radius + mesh skin safety margin

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Smooth upper-bound maximum: strictly >= Math.max(a, b) everywhere while remaining C-infinity smooth
 * so collision-free bar trajectories never exhibit sharp angular kinks around the patella or face.
 */
function smoothMax(a: number, b: number, k = 1.1): number {
  const diff = a - b;
  return 0.5 * (a + b + Math.sqrt(diff * diff + k * k));
}

/**
 * Computes the anterior (+X) soft-tissue surface coordinate of a tapered limb segment (a -> b)
 * at a given vertical height queryY, accounting for segment tilt so a barbell at barX >= surfaceX + BAR_RADIUS_CM
 * is physically guaranteed never to penetrate the shin, patella, or anterior thigh.
 */
function segmentAnteriorSurfaceX(
  a: Point2D,
  b: Point2D,
  radiusAtA: number,
  radiusAtB: number,
  queryY: number
): number {
  const minY = Math.min(a.y, b.y);
  const maxY = Math.max(a.y, b.y);
  if (queryY < minY - 2.5 || queryY > maxY + 2.5) return -Infinity;
  const dy = b.y - a.y;
  const dx = b.x - a.x;
  const t = Math.abs(dy) < 1e-4 ? 0.5 : clamp((queryY - a.y) / dy, 0, 1);
  const centerX = a.x + t * dx;
  const radius = radiusAtA + t * (radiusAtB - radiusAtA);
  const segLen = Math.hypot(dx, dy);
  const cosTilt = segLen > 1e-4 ? Math.abs(dy) / segLen : 1;
  return centerX + radius / Math.max(0.55, cosTilt);
}

/**
 * Computes the minimum collision-free sagittal hip angle (femur-to-spine centerline, degrees)
 * so the anterior abdomen/ribcage NEVER penetrates the anterior thighs in 3D.
 * Accounts for lateral thigh abduction (stance width + foot external rotation vs torso width),
 * knee valgus collapse, chest/abdomen depth, and thigh muscle thickness calibrated to BodyParts3D.
 */
function computeMinHipClearanceDeg(
  anthro: Anthropometrics,
  stanceWidthCm: number,
  footAngleDeg: number,
  isValgus: boolean,
  isDeadlift = false
): number {
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const shoulderScaleZ = clamp(anthro.shoulderWidthCm / 38.5, 0.85, 1.35);
  const massScale = clamp(Math.pow(Math.max(45, anthro.bodyWeightKg) / 72, 0.28), 0.88, 1.22);

  const hipHalfCm = Math.max(10.5, anthro.shoulderWidthCm * 0.34);
  const torsoHalfZ = 14.5 * shoulderScaleZ;
  const thighRadiusZ = 7.8 * massScale;

  let kneeHalfZ = Math.max(9.5, stanceWidthCm / 2 + clamp(footAngleDeg, -15, 45) * 0.28);
  if (isValgus) kneeHalfZ *= 0.72;

  const thighMidZ = lerp(hipHalfCm, kneeHalfZ, 0.62);
  const thighInnerEdgeZ = thighMidZ - thighRadiusZ;
  const lateralOverlap = clamp((torsoHalfZ - thighInnerEdgeZ) / (thighRadiusZ * 1.45), 0, 1);

  const tissueScale = clamp(0.54 + 0.29 * chestScaleX + 0.17 * massScale, 0.9, 1.2);
  const baseMinDeg = isDeadlift
    ? lerp(42, 55, lateralOverlap)
    : lerp(46, 62, lateralOverlap);
  return baseMinDeg * tissueScale;
}

/**
 * Multi-segment sagittal Center of Mass (X, Y in cm) using Winter (2009) anthropometric mass fractions.
 */
function computeBodyCoM(joints: {
  head: Point2D;
  shoulder: Point2D;
  hip: Point2D;
  elbow: Point2D;
  wrist: Point2D;
  knee: Point2D;
  ankle: Point2D;
}): Point2D {
  const headX = joints.head.x;
  const headY = joints.head.y;
  const trunkX = lerp(joints.hip.x, joints.shoulder.x, 0.5);
  const trunkY = lerp(joints.hip.y, joints.shoulder.y, 0.5);
  const upperArmX = lerp(joints.shoulder.x, joints.elbow.x, 0.44);
  const upperArmY = lerp(joints.shoulder.y, joints.elbow.y, 0.44);
  const forearmX = lerp(joints.elbow.x, joints.wrist.x, 0.45);
  const forearmY = lerp(joints.elbow.y, joints.wrist.y, 0.45);
  const thighX = lerp(joints.hip.x, joints.knee.x, 0.43);
  const thighY = lerp(joints.hip.y, joints.knee.y, 0.43);
  const shankX = lerp(joints.knee.x, joints.ankle.x, 0.45);
  const shankY = lerp(joints.knee.y, joints.ankle.y, 0.45);
  return {
    x:
      0.081 * headX +
      0.497 * trunkX +
      0.056 * upperArmX +
      0.044 * forearmX +
      0.2 * thighX +
      0.122 * shankX,
    y:
      0.081 * headY +
      0.497 * trunkY +
      0.056 * upperArmY +
      0.044 * forearmY +
      0.2 * thighY +
      0.122 * shankY,
  };
}

function computeSystemCoM(
  bodyCoM: Point2D,
  bodyWeightKg: number,
  loadPos: Point2D,
  loadKg: number
): Point2D {
  const totalKg = Math.max(1, bodyWeightKg + loadKg);
  return {
    x: (bodyCoM.x * bodyWeightKg + loadPos.x * loadKg) / totalKg,
    y: (bodyCoM.y * bodyWeightKg + loadPos.y * loadKg) / totalKg,
  };
}

/**
 * Smooth ease-in-out curve mapping cycle progress [0, 1] -> phase depth [0, 1] -> [0]
 * 0.0 = start, 0.5 = peak/bottom, 1.0 = lockout/end
 */
export function cycleToDepth(progress: number): number {
  const p = clamp(progress, 0, 1);
  const raw = p <= 0.5 ? p * 2 : (1 - p) * 2;
  // Smooth cosine interpolation for realistic deceleration at reversal point
  return 0.5 - 0.5 * Math.cos(Math.PI * raw);
}

function angleDegBetweenPoints(center: Point2D, p1: Point2D, p2: Point2D): number {
  const a1 = Math.atan2(p1.y - center.y, p1.x - center.x);
  const a2 = Math.atan2(p2.y - center.y, p2.x - center.x);
  let diff = Math.abs((a1 - a2) * RAD_TO_DEG);
  if (diff > 180) diff = 360 - diff;
  return diff;
}

function makeAngleArc(
  id: string,
  label: string,
  vertex: Point2D,
  p1: Point2D,
  p2: Point2D,
  color: string
): JointAngle {
  const a1 = Math.atan2(p1.y - vertex.y, p1.x - vertex.x) * RAD_TO_DEG;
  const a2 = Math.atan2(p2.y - vertex.y, p2.x - vertex.x) * RAD_TO_DEG;
  let diff = a2 - a1;
  while (diff > 180) diff -= 360;
  while (diff < -180) diff += 360;

  const fromAngleDeg = diff >= 0 ? a1 : a2;
  const toAngleDeg = diff >= 0 ? a1 + diff : a2 - diff;
  const degrees = Math.abs(diff);

  return {
    id,
    label,
    degrees,
    vertex,
    fromAngleDeg,
    toAngleDeg,
    color,
  };
}

/**
 * Helper: 2-link planar Inverse Kinematics from origin A (len1) to target B (len2).
 * bendSign = +1 bends counterclockwise (+offsetAngle from A->B vector),
 * bendSign = -1 bends clockwise (-offsetAngle from A->B vector).
 */
function solveTwoLinkIK(
  a: Point2D,
  b: Point2D,
  len1: number,
  len2: number,
  bendSign: 1 | -1
): Point2D {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const minDist = Math.max(4, Math.abs(len1 - len2) + 0.5);
  const maxDist = Math.max(minDist + 0.5, len1 + len2 - 0.05);
  const dist = clamp(Math.hypot(dx, dy), minDist, maxDist);

  const cosAngle = clamp(
    (len1 * len1 + dist * dist - len2 * len2) / (2 * len1 * dist),
    -1,
    1
  );
  const baseAngle = Math.atan2(dy, dx);
  const offsetAngle = Math.acos(cosAngle);
  const jointAngle = baseAngle + bendSign * offsetAngle;

  return {
    x: a.x + len1 * Math.cos(jointAngle),
    y: a.y + len1 * Math.sin(jointAngle),
  };
}

/**
 * 2D Sagittal Squat Solver (Coordinates in cm, y = height above floor, x = 0 at midfoot)
 * Athlete faces right (+X).
 */
function solveSquatFrame(
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  const depthFactor = cycleToDepth(progress);
  const heelLiftCm = clamp(settings.squatHeelLiftCm || 0, 0, 2.5);
  const stanceWidthCm = clamp(settings.squatStanceWidthCm || 46, 24, 88);
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);
  const fault = settings.technicalFault;

  const ankleHeight = 8 + heelLiftCm * 0.65; // malleolus height above floor + shoe heel lift
  const ankle: Point2D = { x: -4.8, y: ankleHeight };
  const footHeel: Point2D = { x: -9.5, y: heelLiftCm };
  const footToe: Point2D = { x: 14.0, y: 0 };

  // 3D Stance Width & Foot Extra/Intra-Rotation biomechanics:
  // Widening stance & externally rotating feet abducts femurs laterally -> shortens sagittal femur projection,
  // opening hip clearance and enabling a more upright torso. Toe-in (footAngleDeg < 0) restricts hip clearance.
  const hipHalf = Math.max(10.5, anthro.shoulderWidthCm * 0.34);
  const stanceHalf = stanceWidthCm / 2;
  const lateralKneeOutCm =
    Math.max(0, stanceHalf - hipHalf) + clamp(footAngleDeg, -10, 40) * 0.22;
  const femurSagScale = Math.sqrt(
    Math.max(0.56, 1 - Math.pow(clamp(lateralKneeOutCm * 0.84, 0, anthro.femurCm * 0.65) / anthro.femurCm, 2))
  );
  const tibiaSagScale = Math.sqrt(
    Math.max(0.84, 1 - Math.pow(clamp(Math.max(0, stanceHalf - hipHalf) * 0.35, 0, anthro.tibiaCm * 0.38) / anthro.tibiaCm, 2))
  );
  const effFemur = anthro.femurCm * lerp(1.0, femurSagScale, 0.28 + 0.72 * depthFactor);
  const effTibia = anthro.tibiaCm * lerp(1.0, tibiaSagScale, 0.25 + 0.75 * depthFactor);

  // Max knee forward travel constrained by ankle mobility + heel wedge + foot rotation
  const footMobBonusDeg = footAngleDeg < 0 ? footAngleDeg * 0.45 : Math.min(3.5, footAngleDeg * 0.08);
  const wideStanceShinFactor = clamp(1 - Math.max(0, stanceWidthCm - 46) * 0.0055, 0.72, 1.04);
  const effectiveAnkleDeg = clamp(settings.ankleMobilityDeg + heelLiftCm * 4.2 + footMobBonusDeg, 12, 48);
  const maxDorsiflexionRad = effectiveAnkleDeg * DEG_TO_RAD;
  const maxShinAngleFromVertical = clamp(maxDorsiflexionRad, 0.22, 0.84) * wideStanceShinFactor;
  const shinAngleStart = 0.075;
  const shinAnglePeak =
    settings.squatBarPos === 'high'
      ? maxShinAngleFromVertical * (settings.squatDepth === 'deep' ? 1.0 : 0.88)
      : maxShinAngleFromVertical * 0.72;

  const shinAngle = lerp(shinAngleStart, shinAnglePeak, depthFactor);

  const knee: Point2D = {
    x: ankle.x + effTibia * Math.sin(shinAngle),
    y: ankle.y + effTibia * Math.cos(shinAngle),
  };

  // Femur angle from horizontal at peak depth
  const peakFemurAngleAboveHorizDeg =
    settings.squatDepth === 'half' ? 26 : settings.squatDepth === 'parallel' ? 2 : -14;
  const startFemurAngleDeg = 94.5;
  const nominalFemurAngleDeg = lerp(startFemurAngleDeg, peakFemurAngleAboveHorizDeg, depthFactor);

  // Butt-wink slightly tucks the pelvis posteriorly/inferiorly at deep bottom
  const buttWinkFactor = fault === 'butt_wink' ? smoothstep(0.42, 1.0, depthFactor) : 0;

  // Calibrated BodyParts3D posterior shelf offsets so barbell sits tangentially ON the traps / rear delts
  // (NEVER piercing shoulders or trapezius) and EXACT trigonometric midfoot balance equation:
  //   barX = hip.x + effectiveTorso * sin(theta) - barBackOffset * cos(theta) = targetBarX
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const barTorsoRatio = settings.squatBarPos === 'high' ? 0.96 : 0.84;
  const effectiveTorso = anthro.torsoCm * barTorsoRatio;
  const barBackOffset =
    (settings.squatBarPos === 'high' ? 9.6 : 10.8) * chestScaleX + BAR_RADIUS_CM;
  const barArmR = Math.hypot(effectiveTorso, barBackOffset);
  const barArmPhi = Math.atan2(barBackOffset, effectiveTorso);

  const faultBarShiftX = fault === 'knee_valgus' ? 2.4 * depthFactor : 0;
  const targetBarX = faultBarShiftX;

  const solveHipAndTorso = (fDeg: number) => {
    const fRad = fDeg * DEG_TO_RAD;
    const h: Point2D = {
      x: knee.x - effFemur * Math.cos(fRad) - buttWinkFactor * 3.2,
      y: knee.y + effFemur * Math.sin(fRad) - buttWinkFactor * 1.4,
    };
    const reachC = targetBarX - h.x;
    const rawTheta = Math.asin(clamp(reachC / barArmR, -0.92, 0.92)) + barArmPhi;
    const theta = clamp(rawTheta, 0.08, 1.24);
    const sh: Point2D = {
      x: h.x + anthro.torsoCm * Math.sin(theta),
      y: h.y + anthro.torsoCm * Math.cos(theta),
    };
    return {
      hip: h,
      shoulder: sh,
      torsoLeanRad: theta,
      hipAngle: angleDegBetweenPoints(h, knee, sh),
    };
  };

  // Hard 3D Torso-vs-Thigh non-penetration constraint:
  // If stance/rotation causes abdomen-to-thigh contact, smoothly raise femur angle to maintain real clearance
  const minHipClearanceDeg = computeMinHipClearanceDeg(
    anthro,
    stanceWidthCm,
    footAngleDeg,
    fault === 'knee_valgus',
    false
  );
  let solved = solveHipAndTorso(nominalFemurAngleDeg);
  let thighTorsoClampDeg = 0;
  if (depthFactor > 0.1 && solved.hipAngle < minHipClearanceDeg) {
    let lo = nominalFemurAngleDeg;
    let hi = Math.min(54, nominalFemurAngleDeg + 44);
    let best = solveHipAndTorso(hi);
    if (best.hipAngle >= minHipClearanceDeg) {
      for (let iter = 0; iter < 10; iter++) {
        const mid = 0.5 * (lo + hi);
        const test = solveHipAndTorso(mid);
        if (test.hipAngle >= minHipClearanceDeg) {
          hi = mid;
          best = test;
        } else {
          lo = mid;
        }
      }
    }
    thighTorsoClampDeg = hi - nominalFemurAngleDeg;
    solved = best;
  }

  const { hip, shoulder, torsoLeanRad, hipAngle } = solved;

  const barPosition: Point2D = {
    x: hip.x + effectiveTorso * Math.sin(torsoLeanRad) - barBackOffset * Math.cos(torsoLeanRad),
    y: hip.y + effectiveTorso * Math.cos(torsoLeanRad) + barBackOffset * Math.sin(torsoLeanRad),
  };

  const head: Point2D = {
    x: shoulder.x + 11 * Math.sin(torsoLeanRad * 0.45),
    y: shoulder.y + 15 * Math.cos(torsoLeanRad * 0.45),
  };

  const gripWidthCm = getEffectiveGripWidthCm('squat', anthro, settings);
  const gripLateral = Math.max(0, gripWidthCm / 2 - anthro.shoulderWidthCm / 2);
  const wrist: Point2D = {
    x: barPosition.x,
    y: barPosition.y,
  };
  const projHumerus = Math.sqrt(
    Math.max(110, (anthro.upperArmCm * 0.94) ** 2 - (gripLateral * 0.62) ** 2)
  );
  const projForearm = Math.sqrt(
    Math.max(90, (anthro.forearmCm * 0.94) ** 2 - (gripLateral * 0.35) ** 2)
  );
  const elbowCandA = solveTwoLinkIK(shoulder, wrist, projHumerus, projForearm, 1);
  const elbowCandB = solveTwoLinkIK(shoulder, wrist, projHumerus, projForearm, -1);
  const elbow: Point2D = elbowCandA.y <= elbowCandB.y ? elbowCandA : elbowCandB;

  const kneeAngle = angleDegBetweenPoints(knee, ankle, hip);
  const shinFloorRef: Point2D = { x: ankle.x + 15, y: ankle.y };
  const ankleAngle = 90 - angleDegBetweenPoints(ankle, knee, shinFloorRef);
  const torsoLeanDeg = torsoLeanRad * RAD_TO_DEG;

  const angles: JointAngle[] = [
    makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
    makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
    makeAngleArc('ankle', 'Caviglia (Dorsiflessione)', ankle, knee, { x: ankle.x, y: ankle.y + 20 }, '#D97706'),
  ];

  const hipMomentArmCm = Math.abs(barPosition.x - hip.x);
  const kneeMomentArmCm = Math.abs(knee.x - barPosition.x);
  const l5x = lerp(hip.x, shoulder.x, 0.16) - buttWinkFactor * 4.5;
  const lumbarMomentArmCm = Math.abs(barPosition.x - l5x);

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const concentricBoost = progress > 0.5 && progress < 0.96 ? 1.04 : 1.0;

  const lumbarFaultMult = 1 + buttWinkFactor * 0.38;
  const kneeValgusMult = fault === 'knee_valgus' ? 1 + 0.22 * depthFactor : 1;

  const torques: JointTorque[] = [
    {
      id: 'hip',
      label: 'Anca (Estensori)',
      torqueNm: (((barLoadKg + 0.55 * bwKg) * 9.81 * hipMomentArmCm) / 100) * concentricBoost,
      momentArmCm: hipMomentArmCm,
      color: '#059669',
    },
    {
      id: 'knee',
      label: 'Ginocchio (Quadricipiti)',
      torqueNm:
        (((barLoadKg + 0.76 * bwKg) * 9.81 * kneeMomentArmCm) / 100) *
        concentricBoost *
        kneeValgusMult,
      momentArmCm: kneeMomentArmCm,
      color: '#2563EB',
    },
    {
      id: 'lumbar',
      label: 'Lombare L5/S1',
      torqueNm:
        (((barLoadKg + 0.5 * bwKg) * 9.81 * lumbarMomentArmCm) / 100) *
        concentricBoost *
        lumbarFaultMult,
      momentArmCm: lumbarMomentArmCm,
      color: '#D97706',
    },
  ];

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const com = computeSystemCoM(bodyCoM, bwKg, barPosition, barLoadKg);
  const lumbarCurveOffsetCm = buttWinkFactor * 8.2;

  let jointStress: JointStressAlert | null = null;
  if (fault === 'knee_valgus') {
    jointStress = {
      jointLabel: 'Ginocchio (LCM / LCA)',
      faultLabel: 'Valgo Ginocchia',
      level: 'high',
      stressDeltaLabel: 'Stress Mediale +52%',
      note: 'Collasso mediale delle ginocchia: sovraccarico sul compartimento interno e legamenti crociati.',
    };
  } else if (fault === 'butt_wink') {
    jointStress = {
      jointLabel: 'Rachide Lombare L5/S1',
      faultLabel: 'Butt-Wink (Retroversione)',
      level: 'high',
      stressDeltaLabel: 'Taglio L5/S1 +38%',
      note: 'Retroversione pelvica in buca: perdita della curva neutra con aumento dello stress discale.',
    };
  } else if (footAngleDeg < -4) {
    jointStress = {
      jointLabel: 'Anca & Ginocchio',
      faultLabel: `Intrarotazione Piedi (${footAngleDeg}°)`,
      level: 'caution',
      stressDeltaLabel: 'Conflitto Anca +24%',
      note: 'Punte intraruotate limitano l’apertura dell’anca e aumentano la torsione sul ginocchio.',
    };
  } else if (thighTorsoClampDeg > 2.5) {
    jointStress = {
      jointLabel: 'Anca (Contatto Coscia-Busto)',
      faultLabel: 'Limite Meccanico di Profondità',
      level: 'caution',
      stressDeltaLabel: `Angolo Anca min ${Math.round(minHipClearanceDeg)}°`,
      note: 'Con stance stretto o bassa extrarotazione il busto incontra le cosce: allarga i piedi o apri le punte per scendere più in buca.',
    };
  }

  const phaseLabel =
    progress < 0.08 || progress > 0.92
      ? 'Posizione Iniziale (Lockout)'
      : progress < 0.45
      ? 'Fase Eccentrica (Discesa)'
      : progress <= 0.55
      ? fault === 'butt_wink'
        ? 'Buca · Retroversione Lombare (Butt-Wink)'
        : fault === 'knee_valgus'
        ? 'Buca · Collasso Valgo Ginocchia'
        : 'Punto Morto Inferiore (Buca)'
      : 'Fase Concentrica (Spinta)';

  return {
    progress,
    phaseLabel,
    barPosition,
    com,
    lumbarCurveOffsetCm,
    jointStress,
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
    angles,
    torques,
    metrics: {
      barHeightCm: barPosition.y,
      torsoLeanDeg,
      kneeAngleDeg: kneeAngle,
      hipAngleDeg: hipAngle,
      ankleAngleDeg: Math.abs(ankleAngle),
      hipMomentArmCm,
      kneeMomentArmCm,
    },
  };
}

export interface BenchChestAnchor {
  benchHeightCm: number;
  shoulderXCm: number;
  shoulderYCm: number;
  hipXCm: number;
  hipYCm: number;
  touchXCm: number;
  chestSurfaceYCm: number;
  spineArchCm: number;
}

/**
 * Single source of truth for supine Bench Press anatomy, thoracic arch deformation,
 * lower-sternum touch coordinate, and exact anterior pectoralis surface height
 * (calibrated to BodyParts3D thorax/pectoralis-major mesh).
 * Used identically by the bar contact solver, 3D static bench board, and 2D SVG overlay.
 */
export function getBenchChestAnchor(
  anthro: Anthropometrics,
  settings: ExerciseSettings
): BenchChestAnchor {
  const benchHeightCm = 44;
  const fault = settings.technicalFault;
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const massScale = clamp(Math.pow(Math.max(45, anthro.bodyWeightKg) / 72, 0.28), 0.88, 1.22);

  // Scapulae retracted cleanly onto bench pad; glutes anchored on pad
  const shoulderYCm = benchHeightCm + 8.6 * chestScaleX;
  const hipYCm = benchHeightCm + 7.6 * massScale;
  const shoulderXCm = -10;
  const torsoSpan = anthro.torsoCm * (settings.benchArch === 'high' ? 0.92 : 0.97);
  const hipXCm = shoulderXCm - torsoSpan;

  // Real 3D thoracic arch elevation applied to BodyParts3D spine/thorax bones
  const spineArchCm =
    settings.benchArch === 'flat' ? 0 : settings.benchArch === 'moderate' ? 4.4 : 8.8;

  const gripWidthCm = getEffectiveGripWidthCm('bench', anthro, settings);
  const gripNorm = clamp((gripWidthCm - 42) / 38, 0, 1);

  // Lower-sternum / inferior pectoralis touch point: narrower grip touches lower, wide grip higher
  const touchOffsetFromShoulder = clamp(
    lerp(16.2, 10.6, gripNorm) -
      (settings.benchArch === 'high' ? 1.5 : 0) -
      (fault === 'elbow_flare_90' ? 4.8 : 0) +
      (fault === 'wrist_collapse' ? 4.0 : 0),
    6.5,
    20.0
  );
  const touchXCm = shoulderXCm - touchOffsetFromShoulder;

  // Exact bone-centerline height at touchXCm matching anatomyAtlas3d.ts THORAX interpolation (t in [0.60, 1.0])
  const tTouch = clamp((touchXCm - hipXCm) / Math.max(10, shoulderXCm - hipXCm), 0.55, 0.92);
  const thoraxU = clamp((tTouch - 0.6) / 0.4, 0, 1);
  const spineCenterYAtTouch =
    lerp(hipYCm, shoulderYCm, tTouch) + (1 - thoraxU) * spineArchCm;

  // Anterior pectoralis major surface height right on the sternal/lower-pec touch line
  const chestSurfaceYCm = spineCenterYAtTouch + 12.6 * chestScaleX;

  return {
    benchHeightCm,
    shoulderXCm,
    shoulderYCm,
    hipXCm,
    hipYCm,
    touchXCm,
    chestSurfaceYCm,
    spineArchCm,
  };
}

/**
 * Exact 3D rigid two-link arm IK for supine Bench Press (Shoulder -> Elbow -> Bar Grip Point).
 * Guarantees exact humerus length (upperArmCm) and forearm-to-palm length (forearmCm + 3.0 cm)
 * while aligning the elbow naturally below the bar with realistic 40°-65° humeral tuck (or 80°+ flare fault).
 */
function solveBenchArm3D(
  shoulderX: number,
  shoulderY: number,
  shoulderZ: number,
  barX: number,
  barY: number,
  handZ: number,
  upperArmCm: number,
  forearmCm: number,
  depthFactor: number,
  fault: TechnicalFaultId
): { x: number; y: number; z: number; elbowDeg: number } {
  const L1 = upperArmCm;
  const L2 = forearmCm + 3.0; // elbow olecranon -> mid-palm grip pocket around bar shaft

  const dx = barX - shoulderX;
  const dy = barY - shoulderY;
  const dz = handZ - shoulderZ;
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.max(5, Math.abs(L1 - L2) + 0.5);
  const maxD = L1 + L2 - 0.15;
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

  // Ideal elbow target directly beneath the bar (vertical forearm stack), shifted for technical faults
  const idealX =
    fault === 'elbow_flare_90'
      ? lerp(barX, shoulderX - 3.5, depthFactor)
      : fault === 'wrist_collapse'
      ? barX - 7.0 * depthFactor
      : barX;
  const idealY = barY - L2;
  const idealZ =
    fault === 'elbow_flare_90'
      ? lerp(handZ, shoulderZ + L1 * 0.92, depthFactor)
      : Math.max(shoulderZ + 3.5, handZ + 1.0);

  let vx = idealX - mx;
  let vy = idealY - my;
  let vz = idealZ - mz;
  const dot = vx * ux + vy * uy + vz * uz;
  vx -= dot * ux;
  vy -= dot * uy;
  vz -= dot * uz;
  const vLen = Math.hypot(vx, vy, vz);

  if (vLen < 1e-4) {
    return { x: mx, y: my - h, z: mz, elbowDeg };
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
 * 3D-Consistent Supine Bench Press Solver with Authentic Powerlifting J-Curve Bar Path
 * - Athlete lies supine on bench: head on right (+X), hips on left (-X), feet planted on floor.
 * - Lockout (0% & 100%): barbell stacked vertically over the glenohumeral shoulder joint (barX === shoulder.x).
 * - Touch point (50%): barbell rests directly ON the lower sternum / pectoralis major surface (or top of static board)
 *   with zero floating gap, matching the live 3D thoracic arch deformation.
 * - Eccentric (0% -> 50%): controlled diagonal descent from shoulders to lower sternum.
 * - Concentric (50% -> 100%): classic powerlifting J-Curve pressing up-and-back over shoulders early off the chest.
 */
function solveBenchFrame(
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  const depthFactor = cycleToDepth(progress);
  const fault = settings.technicalFault;
  const anchor = getBenchChestAnchor(anthro, settings);

  const gripWidthCm = getEffectiveGripWidthCm('bench', anthro, settings);
  const handHalfSpan = gripWidthCm / 2;
  const shoulderHalfWidth = anthro.shoulderWidthCm / 2;
  const lateralDelta = Math.max(0, handHalfSpan - shoulderHalfWidth);

  const shoulder: Point2D = { x: anchor.shoulderXCm, y: anchor.shoulderYCm };
  const hip: Point2D = { x: anchor.hipXCm, y: anchor.hipYCm };
  const head: Point2D = { x: shoulder.x + 15, y: anchor.benchHeightCm + 9.4 };

  // Lower body stance width gently alters sagittal femur projection on the floor
  const stanceWidthCm = clamp(settings.benchStanceWidthCm || 56, 32, 84);
  const legSpreadFactor = clamp(1 - Math.max(0, stanceWidthCm - 44) * 0.003, 0.85, 1.0);
  const ankle: Point2D = {
    x: hip.x - anthro.femurCm * 0.62 * legSpreadFactor,
    y: 7,
  };
  const knee = solveTwoLinkIK(hip, ankle, anthro.femurCm * legSpreadFactor, anthro.tibiaCm, -1);

  const footHeel: Point2D = { x: ankle.x + 5, y: 0 };
  const footToe: Point2D = { x: ankle.x - 15, y: 0 };

  // Lockout height: full arm extension stacked vertically over shoulder joint
  const totalArmReach = anthro.upperArmCm + (anthro.forearmCm + 3.0) - 0.8;
  const barLockoutY =
    shoulder.y + Math.sqrt(Math.max(400, totalArmReach * totalArmReach - lateralDelta * lateralDelta));

  // Exact chest contact height: bar shaft radius (1.5 cm) sits tangentially ON the chest surface (or static board)
  const boardCm = clamp(settings.benchBoardCm || 0, 0, 10);
  const BAR_SHAFT_RADIUS_CM = 1.5;
  const barChestY = clamp(
    anchor.chestSurfaceYCm + boardCm + BAR_SHAFT_RADIUS_CM,
    shoulder.y + 11,
    barLockoutY - 6
  );

  // Authentic Powerlifting J-Curve trajectory:
  // - Eccentric (0 -> 0.5): smooth diagonal descent from shoulder lockout to lower sternum touch point
  // - Concentric (0.5 -> 1.0): presses UP & BACK over the shoulders early off the chest (true J-hook!)
  const barY = lerp(barLockoutY, barChestY, depthFactor);
  const isConcentric = progress > 0.5;
  const xCurveFactor = isConcentric
    ? Math.pow(depthFactor, 1.85) // rapid horizontal recovery back toward shoulders off the chest
    : Math.pow(depthFactor, 0.88); // controlled diagonal descent down to lower sternum

  const barX = lerp(shoulder.x, anchor.touchXCm, xCurveFactor);
  const barPosition: Point2D = { x: barX, y: barY };
  const wrist: Point2D = { x: barX, y: barY };

  // Exact 3D rigid-length arm IK for realistic humeral tuck & forearm alignment
  const elbow3D = solveBenchArm3D(
    shoulder.x,
    shoulder.y,
    shoulderHalfWidth,
    barX,
    barY,
    handHalfSpan,
    anthro.upperArmCm,
    anthro.forearmCm,
    depthFactor,
    fault
  );
  const elbow: Point2D = { x: elbow3D.x, y: elbow3D.y };

  const elbowFlexDeg = elbow3D.elbowDeg;
  const shoulderFlexDeg = angleDegBetweenPoints(shoulder, hip, elbow);

  const angles: JointAngle[] = [
    makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
    makeAngleArc('shoulder', 'Spalla (Omero-Tronco)', shoulder, hip, elbow, '#059669'),
  ];

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const concentricBoost = progress > 0.5 && progress < 0.96 ? 1.04 : 1.0;

  const flareStressMult = fault === 'elbow_flare_90' ? 1 + 0.46 * depthFactor : 1;
  const stackStressMult = fault === 'wrist_collapse' ? 1 + 0.35 * depthFactor : 1;

  const effLat = Math.max(0, elbow3D.z - shoulderHalfWidth);
  const shoulderMomentArmCm =
    Math.hypot(Math.abs(shoulder.x - barPosition.x), effLat * 0.42) +
    (fault === 'elbow_flare_90' ? 4.2 * depthFactor : 0);
  const elbowMomentArmCm =
    Math.abs(barPosition.x - elbow.x) * 0.82 +
    (anthro.forearmCm * 0.2 + lateralDelta * 0.25) *
      Math.sin(clamp(180 - elbowFlexDeg, 0, 150) * DEG_TO_RAD);

  const torques: JointTorque[] = [
    {
      id: 'shoulder',
      label: 'Spalla (Flessione / Add.)',
      torqueNm:
        ((barLoadKg * 9.81 * shoulderMomentArmCm) / 100) * concentricBoost * flareStressMult,
      momentArmCm: shoulderMomentArmCm,
      color: '#059669',
    },
    {
      id: 'elbow',
      label: 'Gomito (Tricipiti)',
      torqueNm:
        ((barLoadKg * 9.81 * elbowMomentArmCm) / 100) * concentricBoost * stackStressMult,
      momentArmCm: elbowMomentArmCm,
      color: '#2563EB',
    },
  ];

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const com = computeSystemCoM(bodyCoM, bwKg, barPosition, barLoadKg);

  let jointStress: JointStressAlert | null = null;
  if (fault === 'elbow_flare_90') {
    jointStress = {
      jointLabel: 'Spalla Anteriore (Cuffia)',
      faultLabel: 'Gomiti Larghi 90°',
      level: 'high',
      stressDeltaLabel: 'Impingement Spalla +46%',
      note: 'Abduzione omerale a 90°: compressione subacromiale e stress sulla capsula anteriore.',
    };
  } else if (fault === 'wrist_collapse') {
    jointStress = {
      jointLabel: 'Polso & Gomito',
      faultLabel: 'Avambraccio Fuori Asse',
      level: 'high',
      stressDeltaLabel: 'Taglio Gomito +35%',
      note: 'Perdita dell’impilamento verticale polso-gomito: momento parassita su avambraccio e spalla.',
    };
  }

  const phaseLabel =
    progress < 0.08 || progress > 0.92
      ? 'Lockout (Bilanciere sopra le Spalle)'
      : progress < 0.45
      ? fault === 'wrist_collapse'
        ? 'Discesa · Avambraccio Fuori Asse'
        : 'Fase Eccentrica (Discesa allo Sterno)'
      : progress <= 0.55
      ? fault === 'elbow_flare_90'
        ? 'Contatto Petto Alto · Gomiti 90°'
        : boardCm > 0
        ? `Fermo su Board ${boardCm} cm`
        : 'Fermo al Petto (Sterno Inferiore)'
      : 'Fase Concentrica (Curva a J verso le Spalle)';

  return {
    progress,
    phaseLabel,
    barPosition,
    com,
    lumbarCurveOffsetCm: -anchor.spineArchCm,
    jointStress,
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
    angles,
    torques,
    metrics: {
      barHeightCm: barPosition.y,
      elbowAngleDeg: elbowFlexDeg,
      shoulderAngleDeg: shoulderFlexDeg,
    },
  };
}

/**
 * 2D Sagittal Deadlift Solver (Floor pull to lockout) with Hard Bar-to-Body Non-Penetration Envelope
 * - Midfoot sits at x = 0; ankle malleolus sits posteriorly at x = -5.5 cm so the bar starts cleanly
 *   over the midfoot right in front of the shins.
 * - Shins pull smoothly back to vertical BEFORE the barbell reaches patella height so the bar path
 *   stays tight and near-vertical while NEVER penetrating tibia, patella, or anterior thigh.
 * - A 2-pass geometric constraint enforces barPosition.x >= max(shinFront, patellaFront, thighFront) + BAR_RADIUS_CM
 *   at every progress frame, allowing the app to compute the true collision-free bar trajectory.
 */
function solveDeadliftFrame(
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  const liftFactor = cycleToDepth(progress); // 0 = floor, 1 = lockout
  const barRadiusCm = clamp(settings.deadliftPlateRadiusCm || 22.5, 14, 38);
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);
  const fault = settings.technicalFault;

  const ankleHeight = 8;
  const ankle: Point2D = { x: -5.5, y: ankleHeight };
  const footHeel: Point2D = { x: -10.5, y: 0 };
  const footToe: Point2D = { x: 13.5, y: 0 };

  const armLength = anthro.upperArmCm + anthro.forearmCm;
  const hipWidthHalfCm = Math.max(12, anthro.shoulderWidthCm * 0.36);

  // Continuous Grip Width effect: wider grip (snatch-grip direction) reduces vertical arm reach
  const gripWidthCm = getEffectiveGripWidthCm('deadlift', anthro, settings);
  const lateralGripDelta = Math.max(0, gripWidthCm / 2 - anthro.shoulderWidthCm / 2);
  const effArmLen = Math.sqrt(
    Math.max(400, armLength * armLength - lateralGripDelta * lateralGripDelta)
  );

  // Continuous Stance Width + Foot External Rotation 3D geometry (both Sumo & Regular):
  const totalLegLen = anthro.femurCm + anthro.tibiaCm;
  const stanceWidth = getEffectiveStanceWidthCm('deadlift', settings);
  const lateralSpreadPerSide = Math.max(0, stanceWidth / 2 - hipWidthHalfCm);
  const verticalLegFactor =
    Math.sqrt(
      Math.max(400, totalLegLen * totalLegLen - lateralSpreadPerSide * lateralSpreadPerSide)
    ) / totalLegLen;

  // Foot external rotation opens hips & shortens sagittal femur projection; toe-in pushes knees forward
  const footRotFactor = clamp(footAngleDeg, -15, 45) * 0.0022;
  let femurSetupFactor = clamp(1.0 - lateralSpreadPerSide * 0.0045 - footRotFactor, 0.72, 1.03);
  let tibiaSetupFactor = clamp(1.0 - lateralSpreadPerSide * 0.0012, 0.92, 1.0);

  if (settings.deadliftStyle === 'sumo') {
    const stanceNorm = clamp((stanceWidth - 68) / 56, 0, 1);
    femurSetupFactor = clamp(lerp(0.84, 0.69, stanceNorm) - footRotFactor * 1.15, 0.64, 0.9);
    tibiaSetupFactor = lerp(0.97, 0.93, stanceNorm);
  }

  const effFemur = anthro.femurCm * lerp(femurSetupFactor, verticalLegFactor, liftFactor);
  const effTibia = anthro.tibiaCm * lerp(tibiaSetupFactor, verticalLegFactor, liftFactor);

  // Standing lockout heights
  const lockoutHipY = ankleHeight + totalLegLen * verticalLegFactor;
  const lockoutShoulderY = lockoutHipY + anthro.torsoCm;
  const armReachFactor = settings.deadliftStyle === 'sumo' ? 0.99 : 0.978;
  const armReach = effArmLen * armReachFactor;
  const lockoutArmDx = 8.5;
  const lockoutArmDy = Math.sqrt(Math.max(100, armReach * armReach - lockoutArmDx * lockoutArmDx));
  const lockoutBarY = Math.max(barRadiusCm + 8, lockoutShoulderY - lockoutArmDy);

  const barY = lerp(barRadiusCm, lockoutBarY, liftFactor);

  // Knee-clearing shin kinematics (fault lumbar_rounding shoots hips up early with straighter shins)
  const baseSetupShin = settings.deadliftStyle === 'sumo' ? 0.065 : 0.19;
  const toeInShinPenalty = footAngleDeg < 0 ? Math.abs(footAngleDeg) * 0.004 : 0;
  const setupShinAngle =
    fault === 'lumbar_rounding' ? baseSetupShin * 0.45 : baseSetupShin + toeInShinPenalty;
  const shinClearProgress = smoothstep(0.0, 0.44, liftFactor);
  const nominalShinAngle = lerp(setupShinAngle, -0.015, shinClearProgress);

  // Anterior soft-tissue thicknesses (calibrated to BodyParts3D anatomical mesh)
  const ankleAntR = 4.4;
  const patellaAntR = 6.6;
  const thighUpperAntR = 8.8;

  // Fault: bar_drift pushes bar +8.5 cm forward away from the shins (never INTO the shins!)
  const driftExtraX = fault === 'bar_drift' ? 8.5 * (1 - smoothstep(0.0, 0.92, liftFactor)) : 0;
  const nominalBarX = lerp(3.8, 5.6, smoothstep(0.2, 0.95, liftFactor)) + driftExtraX;

  // Kyphotic rounding shortens effective straight-line torso cord slightly & shifts shoulders forward
  const roundingIntensity =
    fault === 'lumbar_rounding' ? 1 - smoothstep(0.05, 0.92, liftFactor) : 0;
  const effectiveTorsoLen = anthro.torsoCm * (1 - 0.065 * roundingIntensity);

  const solveShoulderForBar = (bx: number): Point2D => {
    const setupShoulderAhead =
      (settings.deadliftStyle === 'sumo' ? 1.0 : 2.6) + roundingIntensity * 3.8;
    const lockoutShoulderX = ankle.x + 2.0;
    const sx = lerp(bx + setupShoulderAhead, lockoutShoulderX, smoothstep(0.0, 0.92, liftFactor));
    const dx = clamp(sx - bx, -armReach * 0.75, armReach * 0.75);
    const sy = barY + Math.sqrt(Math.max(100, armReach * armReach - dx * dx));
    return { x: sx, y: sy };
  };

  const solveDeadliftPoseForShin = (sAngle: number) => {
    const kn: Point2D = {
      x: ankle.x + effTibia * Math.sin(sAngle),
      y: ankle.y + effTibia * Math.cos(sAngle),
    };
    const legFront = (hp: Point2D): number => {
      const ys = [barY - 2.4, barY, barY + 2.4];
      let maxX = -Infinity;
      for (const qy of ys) {
        const sX = segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, qy);
        const tX = segmentAnteriorSurfaceX(kn, hp, patellaAntR, thighUpperAntR, qy);
        if (sX > maxX) maxX = sX;
        if (tX > maxX) maxX = tX;
      }
      return maxX;
    };
    const shinFront = Math.max(
      segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, barY - 2.4),
      segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, barY),
      segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, barY + 2.4)
    );
    let bx = Number.isFinite(shinFront)
      ? smoothMax(nominalBarX, shinFront + BAR_RADIUS_CM, 0.9)
      : nominalBarX;
    let sh = solveShoulderForBar(bx);
    let hp = solveTwoLinkIK(kn, sh, effFemur, effectiveTorsoLen, 1);

    // Pass 2: hard non-penetration against BOTH shin/patella AND anterior thigh
    const lf1 = legFront(hp);
    if (Number.isFinite(lf1)) {
      const cx1 = smoothMax(bx, lf1 + BAR_RADIUS_CM, 0.9);
      if (cx1 > bx + 0.05) {
        bx = cx1;
        sh = solveShoulderForBar(bx);
        hp = solveTwoLinkIK(kn, sh, effFemur, effectiveTorsoLen, 1);
        const lf2 = legFront(hp);
        if (Number.isFinite(lf2) && lf2 + BAR_RADIUS_CM > bx) {
          bx = lf2 + BAR_RADIUS_CM;
          sh = solveShoulderForBar(bx);
        }
      }
    }
    return {
      knee: kn,
      hip: hp,
      shoulder: sh,
      barX: bx,
      hipAngle: angleDegBetweenPoints(hp, kn, sh),
      computeLegFront: legFront,
    };
  };

  // Hard 3D Torso-vs-Thigh non-penetration in Deadlift setup (narrow stance, toe-in, or deficit pull):
  // If abdomen collides with anterior thighs, smoothly pull shins slightly more vertical to raise hips cleanly.
  const minDeadliftHipDeg = computeMinHipClearanceDeg(
    anthro,
    stanceWidth,
    footAngleDeg,
    false,
    true
  );
  let dlSolved = solveDeadliftPoseForShin(nominalShinAngle);
  if (liftFactor < 0.72 && dlSolved.hipAngle < minDeadliftHipDeg) {
    let hi = nominalShinAngle;
    let lo = Math.max(-0.04, nominalShinAngle - 0.24);
    let best = solveDeadliftPoseForShin(lo);
    if (best.hipAngle >= minDeadliftHipDeg) {
      for (let iter = 0; iter < 8; iter++) {
        const mid = 0.5 * (lo + hi);
        const test = solveDeadliftPoseForShin(mid);
        if (test.hipAngle >= minDeadliftHipDeg) {
          lo = mid;
          best = test;
        } else {
          hi = mid;
        }
      }
    }
    dlSolved = best;
  }

  const knee = dlSolved.knee;
  let hip = dlSolved.hip;
  const shoulder = dlSolved.shoulder;
  let barX = dlSolved.barX;
  const computeLegFrontX = dlSolved.computeLegFront;

  const lockoutBlend = smoothstep(0.88, 1.0, liftFactor);
  if (lockoutBlend > 0) {
    const uprightHip: Point2D = {
      x: lerp(knee.x, shoulder.x, effFemur / (effFemur + anthro.torsoCm)) - 0.8,
      y: knee.y + effFemur * 0.998,
    };
    hip = {
      x: lerp(hip.x, uprightHip.x, lockoutBlend),
      y: lerp(hip.y, uprightHip.y, lockoutBlend),
    };
    const finalLegFront = computeLegFrontX(hip);
    if (finalLegFront + BAR_RADIUS_CM > barX) {
      barX = finalLegFront + BAR_RADIUS_CM;
    }
  }

  const barPosition: Point2D = { x: barX, y: barY };
  const torsoLeanRad = Math.atan2(shoulder.x - hip.x, shoulder.y - hip.y);

  const armDx = barPosition.x - shoulder.x;
  const armDy = barPosition.y - shoulder.y;
  const armRatio = anthro.upperArmCm / armLength;
  const elbow: Point2D = {
    x: shoulder.x + armDx * armRatio,
    y: shoulder.y + armDy * armRatio,
  };
  const wrist: Point2D = { ...barPosition };

  const head: Point2D = {
    x: shoulder.x + 11 * Math.sin(torsoLeanRad * 0.65),
    y: shoulder.y + 15 * Math.cos(torsoLeanRad * 0.65),
  };

  const hipAngle = angleDegBetweenPoints(hip, knee, shoulder);
  const kneeAngle = angleDegBetweenPoints(knee, ankle, hip);
  const torsoLeanDeg = Math.abs(torsoLeanRad * RAD_TO_DEG);

  const angles: JointAngle[] = [
    makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
    makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
  ];

  const hipMomentArmCm = Math.abs(barPosition.x - hip.x);
  const kneeMomentArmCm = Math.abs(knee.x - barPosition.x);
  const l5x = lerp(hip.x, shoulder.x, 0.16) - roundingIntensity * 5.2;
  const lumbarMomentArmCm = Math.abs(barPosition.x - l5x);

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const concentricBoost = progress > 0.02 && progress < 0.48 ? 1.04 : 1.0;
  const lumbarShearMult = 1 + roundingIntensity * 0.48;

  const torques: JointTorque[] = [
    {
      id: 'hip',
      label: 'Anca (Estensori)',
      torqueNm: (((barLoadKg + 0.55 * bwKg) * 9.81 * hipMomentArmCm) / 100) * concentricBoost,
      momentArmCm: hipMomentArmCm,
      color: '#059669',
    },
    {
      id: 'lumbar',
      label: 'Lombare L5/S1',
      torqueNm:
        (((barLoadKg + 0.5 * bwKg) * 9.81 * lumbarMomentArmCm) / 100) *
        concentricBoost *
        lumbarShearMult,
      momentArmCm: lumbarMomentArmCm,
      color: '#D97706',
    },
    {
      id: 'knee',
      label: 'Ginocchio',
      torqueNm: (((barLoadKg + 0.72 * bwKg) * 9.81 * kneeMomentArmCm) / 100) * concentricBoost,
      momentArmCm: kneeMomentArmCm,
      color: '#2563EB',
    },
  ];

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const com = computeSystemCoM(bodyCoM, bwKg, barPosition, barLoadKg);
  const lumbarCurveOffsetCm = roundingIntensity * 10.5;

  let jointStress: JointStressAlert | null = null;
  if (fault === 'lumbar_rounding') {
    jointStress = {
      jointLabel: 'Rachide Lombare L5/S1',
      faultLabel: 'Schiena Curva (Cifosi)',
      level: 'high',
      stressDeltaLabel: 'Taglio L5/S1 +48%',
      note: 'Flessione lombare sotto carico con anche alte: picco di forza di taglio sui dischi L4–S1.',
    };
  } else if (fault === 'bar_drift') {
    jointStress = {
      jointLabel: 'Anca & Lombare L5/S1',
      faultLabel: 'Bilanciere Lontano dalle Tibie',
      level: 'high',
      stressDeltaLabel: 'Leva Lombare +44%',
      note: 'Il bilanciere scivola +8 cm avanti: raddoppia la coppia parassita su erettori e catena posteriore.',
    };
  } else if (settings.deadliftStyle === 'sumo' && footAngleDeg < 10) {
    jointStress = {
      jointLabel: 'Anca & Ginocchio (Sumo)',
      faultLabel: `Extrarotazione Insufficiente (${footAngleDeg}°)`,
      level: 'caution',
      stressDeltaLabel: 'Leva Anca +18%',
      note: 'Nello stile Sumo punte < 10° spingono le ginocchia contro il bilanciere e allontanano le anche.',
    };
  }

  const styleTag = settings.deadliftStyle === 'sumo' ? 'Sumo' : 'Regular';
  const phaseLabel =
    progress < 0.08 || progress > 0.92
      ? fault === 'lumbar_rounding'
        ? `Setup (${styleTag}) · Cifosi Lombare`
        : fault === 'bar_drift'
        ? `Setup (${styleTag}) · Barra Lontana`
        : `Setup a Terra (${styleTag})`
      : progress < 0.45
      ? `Fase Concentrica (${styleTag})`
      : progress <= 0.55
      ? 'Lockout Completo (Chiusura)'
      : 'Discesa Controllata';

  return {
    progress,
    phaseLabel,
    barPosition,
    com,
    lumbarCurveOffsetCm,
    jointStress,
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
    angles,
    torques,
    metrics: {
      barHeightCm: barPosition.y,
      torsoLeanDeg,
      hipAngleDeg: hipAngle,
      kneeAngleDeg: kneeAngle,
      hipMomentArmCm,
      kneeMomentArmCm,
    },
  };
}

/**
 * 2D Sagittal Military Press (OHP) Solver with System Center-of-Mass Equilibrium & Face Non-Penetration
 * Athlete faces right (+X); midfoot balance target is x = 0.
 * - Front rack & face-clearing phase: hips glide slightly forward (+X) while upper thoracic spine lays back (-X)
 *   so System CoM (Body + Barbell) remains balanced over midfoot AND the chin/nose clear the near-vertical bar path.
 * - Hard non-penetration clearance enforces barX >= max(chestFrontX, faceFrontX) + BAR_RADIUS_CM.
 * - Above the forehead ("head through the window"): torso & head stack upright beneath the bar for vertical lockout.
 */
function solveOhpFrame(
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  const pushFactor = cycleToDepth(progress); // 0 = front rack, 1 = overhead lockout
  const fault = settings.technicalFault;
  const ankleHeight = 8;
  const ankle: Point2D = { x: -2.5, y: ankleHeight };
  const footHeel: Point2D = { x: -8, y: 0 };
  const footToe: Point2D = { x: 14, y: 0 };

  // Continuous grip width cm directly controls 3D humerus lateral delta
  const gripWidthCm = getEffectiveGripWidthCm('ohp', anthro, settings);
  const lateralDelta = Math.max(0, gripWidthCm / 2 - anthro.shoulderWidthCm / 2);

  // Stance width adjusts standing leg vertical height subtly via frontal leg spread
  const stanceWidthCm = clamp(settings.ohpStanceWidthCm || 34, 20, 62);
  const hipHalf = Math.max(10.5, anthro.shoulderWidthCm * 0.34);
  const legSpread = Math.max(0, stanceWidthCm / 2 - hipHalf);
  const legHeightFactor = Math.sqrt(
    Math.max(0.88, 1 - Math.pow(legSpread / (anthro.femurCm + anthro.tibiaCm), 2))
  );

  const rackScapularFlare = lerp(9.0, 0.0, smoothstep(0.1, 0.85, pushFactor));
  const effLateral = lateralDelta + rackScapularFlare;
  const sagHumerusLen = Math.sqrt(
    Math.max(120, anthro.upperArmCm * anthro.upperArmCm - effLateral * effLateral)
  );
  const lockoutSagHumerus = Math.sqrt(
    Math.max(120, anthro.upperArmCm * anthro.upperArmCm - lateralDelta * lateralDelta)
  );

  // Thoracic layback & "head through the window" phase curve
  const clearWave = Math.sin(clamp(pushFactor / 0.6, 0, 1) * Math.PI);
  const rackLaybackDecay = 1 - smoothstep(0.34, 0.76, pushFactor);
  const hyperExtBonus = fault === 'lumbar_hyperext' ? 14.5 + 4.0 * pushFactor : 0;
  const torsoLaybackDeg = 9.0 * rackLaybackDecay + 6.4 * clearWave + hyperExtBonus;
  const torsoLaybackRad = torsoLaybackDeg * DEG_TO_RAD;

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const loadRatio = clamp(barLoadKg / (bwKg + barLoadKg), 0.2, 0.7);
  const hipForwardShift =
    (4.8 + 2.4 * loadRatio) * rackLaybackDecay +
    3.0 * clearWave +
    (fault === 'lumbar_hyperext' ? 7.2 : 0);

  const effTibia = anthro.tibiaCm * legHeightFactor;
  const effFemur = anthro.femurCm * legHeightFactor;

  const knee: Point2D = {
    x: ankle.x + hipForwardShift * 0.42,
    y: ankleHeight + effTibia * Math.cos(clamp((hipForwardShift * 0.42) / effTibia, -0.25, 0.25)),
  };
  const hipDxFromKnee = hipForwardShift * 0.58;
  const hip: Point2D = {
    x: knee.x + hipDxFromKnee,
    y: knee.y + Math.sqrt(Math.max(100, effFemur * effFemur - hipDxFromKnee * hipDxFromKnee)),
  };

  const shoulder: Point2D = {
    x: hip.x - anthro.torsoCm * Math.sin(torsoLaybackRad),
    y: hip.y + anthro.torsoCm * Math.cos(torsoLaybackRad),
  };

  const headThroughWindow =
    fault === 'bar_forward' || fault === 'lumbar_hyperext'
      ? smoothstep(0.52, 0.9, pushFactor) * 0.25
      : smoothstep(0.52, 0.9, pushFactor);
  const head: Point2D = {
    x: shoulder.x - 4.2 * (1 - headThroughWindow) + 1.4 * headThroughWindow,
    y: shoulder.y + 15.8,
  };

  const lockoutShoulderY = ankleHeight + effTibia + effFemur + anthro.torsoCm;
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const startBarY = shoulder.y + 5.2;
  const topBarY =
    lockoutShoulderY +
    lockoutSagHumerus +
    anthro.forearmCm -
    0.8 -
    (fault === 'lumbar_hyperext' ? 3.2 : 0);
  const barY = lerp(startBarY, topBarY, pushFactor);

  // Hard collision-free horizontal bar trajectory calibrated to BodyParts3D clavicle/anterior-delt surface
  const chestFrontX = shoulder.x + 13.6 * chestScaleX;
  const faceFrontX = head.x + 13.4;
  const faceBand = 1 - smoothstep(14.0, 22.5, Math.abs(barY - head.y));
  const chestBand = 1 - smoothstep(8.0, 18.0, Math.max(0, barY - shoulder.y));

  // Fault: bar_forward presses +10 cm ahead of stacked shoulder/midfoot line
  const forwardDriftX = fault === 'bar_forward' ? 9.8 * (0.35 + 0.65 * pushFactor) : 0;
  const desiredBarX = lerp(6.2, shoulder.x + 0.6, smoothstep(0.48, 0.92, pushFactor)) + forwardDriftX;
  let barX = desiredBarX;
  if (chestBand > 0.01) {
    barX = Math.max(barX, lerp(desiredBarX, chestFrontX + BAR_RADIUS_CM, chestBand));
  }
  if (faceBand > 0.01) {
    barX = Math.max(barX, lerp(desiredBarX, faceFrontX + BAR_RADIUS_CM, faceBand));
  }
  const maxReach = sagHumerusLen + anthro.forearmCm - 0.3;
  const distToBar = Math.hypot(barX - shoulder.x, barY - shoulder.y);
  if (distToBar > maxReach) {
    const scale = maxReach / distToBar;
    barX = shoulder.x + (barX - shoulder.x) * scale;
  }

  const barPosition: Point2D = { x: barX, y: barY };
  const wrist: Point2D = { x: barX, y: barY };
  const elbow = solveTwoLinkIK(shoulder, wrist, sagHumerusLen, anthro.forearmCm, -1);

  const dist3DSq =
    (wrist.x - shoulder.x) ** 2 + (wrist.y - shoulder.y) ** 2 + lateralDelta ** 2;
  const cosElbow3D = clamp(
    (anthro.upperArmCm ** 2 + anthro.forearmCm ** 2 - dist3DSq) /
      (2 * anthro.upperArmCm * anthro.forearmCm),
    -1,
    1
  );
  const elbowFlexDeg = Math.acos(cosElbow3D) * RAD_TO_DEG;
  const shoulderFlexDeg = angleDegBetweenPoints(shoulder, hip, elbow);

  const angles: JointAngle[] = [
    makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
    makeAngleArc('shoulder', 'Spalla', shoulder, hip, elbow, '#059669'),
  ];

  const concentricBoost = progress > 0.02 && progress < 0.48 ? 1.04 : 1.0;
  const shoulderMomentArmCm = Math.hypot(Math.abs(barPosition.x - shoulder.x), lateralDelta * 0.25);
  const elbowMomentArmCm =
    Math.abs(barPosition.x - elbow.x) * 0.65 +
    (anthro.forearmCm * 0.16 + lateralDelta * 0.2) *
      Math.sin(clamp(180 - elbowFlexDeg, 0, 150) * DEG_TO_RAD);

  const torques: JointTorque[] = [
    {
      id: 'shoulder',
      label: 'Spalla (Deltoide Ant.)',
      torqueNm: ((barLoadKg * 9.81 * shoulderMomentArmCm) / 100) * concentricBoost,
      momentArmCm: shoulderMomentArmCm,
      color: '#059669',
    },
    {
      id: 'elbow',
      label: 'Gomito (Tricipiti)',
      torqueNm: ((barLoadKg * 9.81 * elbowMomentArmCm) / 100) * concentricBoost,
      momentArmCm: elbowMomentArmCm,
      color: '#2563EB',
    },
  ];

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const com = computeSystemCoM(bodyCoM, bwKg, barPosition, barLoadKg);
  const lumbarCurveOffsetCm = fault === 'lumbar_hyperext' ? -8.5 : 0;

  let jointStress: JointStressAlert | null = null;
  if (fault === 'lumbar_hyperext') {
    jointStress = {
      jointLabel: 'Rachide Lombare L5/S1',
      faultLabel: 'Iperestensione Lombare',
      level: 'high',
      stressDeltaLabel: 'Compressione L5 +54%',
      note: 'Inclinazione posteriore eccessiva: compressione delle faccette articolari lombari.',
    };
  } else if (fault === 'bar_forward') {
    jointStress = {
      jointLabel: 'Spalla Anteriore & Core',
      faultLabel: 'Bilanciere Fuori Linea',
      level: 'high',
      stressDeltaLabel: 'Leva Spalla +62%',
      note: 'Traiettoria troppo avanzata: aumenta il braccio di leva sul deltoide e sposta il baricentro.',
    };
  }

  const phaseLabel =
    progress < 0.08 || progress > 0.92
      ? 'Front Rack (Baricentro sul Mesopiede)'
      : progress < 0.28
      ? 'Spinta & Superamento Viso (Estensione Toracica)'
      : progress < 0.45
      ? 'Passaggio Testa & Chiusura Verticale'
      : progress <= 0.55
      ? fault === 'lumbar_hyperext'
        ? 'Lockout · Iperestensione Lombare'
        : fault === 'bar_forward'
        ? 'Lockout · Bilanciere Fuori Asse'
        : 'Lockout Overhead (Allineamento Baricentrico)'
      : 'Fase Eccentrica Controllata';

  return {
    progress,
    phaseLabel,
    barPosition,
    com,
    lumbarCurveOffsetCm,
    jointStress,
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
    angles,
    torques,
    metrics: {
      barHeightCm: barPosition.y,
      elbowAngleDeg: elbowFlexDeg,
      shoulderAngleDeg: shoulderFlexDeg,
      torsoLeanDeg: torsoLaybackDeg,
    },
  };
}

/**
 * 2D Sagittal-Projected Pull-up Solver with Pendulum Center-of-Mass Equilibrium (CoM_x === 0)
 * Athlete faces right (+X), gripping fixed bar at (0, 260).
 * - Physics equilibrium: when freely suspended from a fixed overhead bar at x = 0, the total multi-segment
 *   Center of Mass (including optional dip-belt weight at the pelvis) MUST remain vertically aligned under x = 0.
 * - As the athlete pulls up, the chest & shoulders travel behind the bar with a natural ~20° thoracic lean-back
 *   (and hard bar-to-head non-penetration clearance), while the completely straight/extended legs (180° knees)
 *   dynamically swing forward (+X) via a binary-search equilibrium solver so System CoM_x === 0!
 */
function solvePullupFrame(
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  const pullFactor = cycleToDepth(progress); // 0 = dead hang, 1 = chin over bar
  const fault = settings.technicalFault;
  const fixedBarY = 260;
  const wrist: Point2D = { x: 0, y: fixedBarY };

  // Continuous grip width cm directly drives 3D arm geometry & pull ROM
  const gripWidthCm = getEffectiveGripWidthCm('pullup', anthro, settings);
  const lateralDelta = Math.max(0, gripWidthCm / 2 - anthro.shoulderWidthCm / 2);
  const gripNorm = clamp((gripWidthCm - 36) / 48, 0, 1);

  const projFore = Math.sqrt(
    Math.max(40, anthro.forearmCm ** 2 - (lateralDelta * 0.25) ** 2)
  );
  const peakScapularAbduction = lerp(17.5, 13.5, gripNorm);
  const effLateralUpper = lateralDelta * 0.6 + peakScapularAbduction * smoothstep(0.05, 0.95, pullFactor);
  const projUpper = Math.sqrt(
    Math.max(110, anthro.upperArmCm ** 2 - effLateralUpper ** 2)
  );

  const forearmTiltBackDeg = lerp(0, lerp(6.2, 2.8, gripNorm), pullFactor);
  const forearmAngleRad = (-90 - forearmTiltBackDeg) * DEG_TO_RAD;

  const elbow: Point2D = {
    x: wrist.x + projFore * Math.cos(forearmAngleRad),
    y: wrist.y + projFore * Math.sin(forearmAngleRad),
  };

  // Neck-poke elevates/shrugs shoulders higher & pulls less deep into scapular depression
  const targetPeakShoulderY =
    fixedBarY - lerp(8.5, 10.8, gripNorm) + (fault === 'neck_poke' ? 2.5 : 0);
  const neededSin = clamp((targetPeakShoulderY - elbow.y) / projUpper, -0.92, 0.92);
  const peakElbowToShoulderDeg = -180 - Math.asin(neededSin) * RAD_TO_DEG;

  const latDrive = Math.pow(pullFactor, 0.92);
  const elbowToShoulderDeg = lerp(-90.5, peakElbowToShoulderDeg, latDrive);
  const elbowToShoulderRad = elbowToShoulderDeg * DEG_TO_RAD;

  const shoulder: Point2D = {
    x: elbow.x + projUpper * Math.cos(elbowToShoulderRad),
    y: elbow.y + projUpper * Math.sin(elbowToShoulderRad),
  };

  // Natural thoracic lean-back (~20° at peak); neck_poke flattens chest arch & rounds upper back
  const peakLeanDeg = fault === 'neck_poke' ? 7.5 : 20.5;
  const torsoLeanBackDeg = lerp(0.5, peakLeanDeg, smoothstep(0.0, 0.95, pullFactor));
  const torsoLeanRad = torsoLeanBackDeg * DEG_TO_RAD;

  const hip: Point2D = {
    x: shoulder.x + anthro.torsoCm * Math.sin(torsoLeanRad),
    y: shoulder.y - anthro.torsoCm * Math.cos(torsoLeanRad),
  };

  // Head stays cleanly behind the steel pull-up bar (hard clearance: head.x <= -10.2 when near bar height)
  const pokeExtraX = fault === 'neck_poke' ? 4.8 * pullFactor : 0;
  const rawHeadX = shoulder.x + lerp(0.5, 3.8, pullFactor) + pokeExtraX;
  const headY = shoulder.y + 15.5;
  const headNearBar = Math.abs(headY - fixedBarY) < 14;
  const head: Point2D = {
    x: headNearBar ? Math.min(rawHeadX, -10.2) : rawHeadX,
    y: headY,
  };

  // Pendulum System CoM Equilibrium (CoM_x === 0 under bar; kipping_swing intentionally oscillates CoM off plumb!)
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const addedKg = clamp(settings.pullupAddedKg || 0, 0, 80);

  const evalLegsForAngle = (angleDeg: number) => {
    const rad = angleDeg * DEG_TO_RAD;
    const kn: Point2D = {
      x: hip.x + anthro.femurCm * Math.sin(rad),
      y: hip.y - anthro.femurCm * Math.cos(rad),
    };
    const an: Point2D = {
      x: kn.x + anthro.tibiaCm * Math.sin(rad),
      y: kn.y - anthro.tibiaCm * Math.cos(rad),
    };
    const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee: kn, ankle: an });
    const sysCoM = computeSystemCoM(bodyCoM, bwKg, hip, addedKg);
    return { kn, an, sysCoM, rad };
  };

  // Target System CoM_x: 0.0 cm in clean strict pull-up; sinusoidal kipping wave in kipping_swing fault
  const targetCoMX =
    fault === 'kipping_swing' ? Math.sin(progress * Math.PI * 2) * 14.5 : 0;

  let lo = -18;
  let hi = 46;
  for (let iter = 0; iter < 14; iter++) {
    const mid = (lo + hi) * 0.5;
    if (evalLegsForAngle(mid).sysCoM.x < targetCoMX) lo = mid;
    else hi = mid;
  }
  const solvedLegAngleDeg =
    fault === 'kipping_swing'
      ? (lo + hi) * 0.5
      : lerp(0, (lo + hi) * 0.5, smoothstep(0.0, 0.14, pullFactor));
  const { kn: knee, an: ankle, sysCoM: com, rad: legLineAngleRad } = evalLegsForAngle(solvedLegAngleDeg);

  const footHeel: Point2D = {
    x: ankle.x - 4 * Math.cos(legLineAngleRad),
    y: ankle.y - 4 * Math.sin(legLineAngleRad),
  };
  const footToe: Point2D = {
    x: ankle.x + 13 * Math.cos(legLineAngleRad),
    y: ankle.y - 6,
  };

  const dist3DSq =
    (wrist.x - shoulder.x) ** 2 + (wrist.y - shoulder.y) ** 2 + lateralDelta ** 2;
  const cosElbow3D = clamp(
    (anthro.upperArmCm ** 2 + anthro.forearmCm ** 2 - dist3DSq) /
      (2 * anthro.upperArmCm * anthro.forearmCm),
    -1,
    1
  );
  const elbowFlexDeg = Math.acos(cosElbow3D) * RAD_TO_DEG;
  const shoulderFlexDeg = angleDegBetweenPoints(shoulder, hip, elbow);

  const angles: JointAngle[] = [
    makeAngleArc('shoulder', 'Spalla (Chiusura Omero-Busto)', shoulder, hip, elbow, '#059669'),
    makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
  ];

  const liftedMassKg = (bwKg + addedKg) * 0.94;
  const concentricBoost = progress > 0.02 && progress < 0.48 ? 1.04 : 1.0;

  const shoulderMomentArmCm = Math.hypot(
    Math.abs(elbow.x - shoulder.x),
    lateralDelta * 0.6 * Math.sin(clamp(shoulderFlexDeg, 0, 180) * DEG_TO_RAD)
  );
  const elbowMomentArmCm =
    Math.abs(wrist.x - elbow.x) +
    anthro.forearmCm * 0.16 * Math.sin(clamp(180 - elbowFlexDeg, 0, 160) * DEG_TO_RAD);

  const torques: JointTorque[] = [
    {
      id: 'shoulder',
      label: 'Spalla (Gran Dorsale)',
      torqueNm: ((liftedMassKg * 9.81 * shoulderMomentArmCm) / 100) * concentricBoost,
      momentArmCm: shoulderMomentArmCm,
      color: '#059669',
    },
    {
      id: 'elbow',
      label: 'Gomito (Flessori)',
      torqueNm: ((liftedMassKg * 9.81 * elbowMomentArmCm) / 100) * concentricBoost,
      momentArmCm: elbowMomentArmCm,
      color: '#2563EB',
    },
  ];

  const lumbarCurveOffsetCm = fault === 'neck_poke' ? 6.8 * pullFactor : 0;

  let jointStress: JointStressAlert | null = null;
  if (fault === 'neck_poke') {
    jointStress = {
      jointLabel: 'Spalla Ant. & Cervicale',
      faultLabel: 'Spalle Chiuse / Collo Avanti',
      level: 'high',
      stressDeltaLabel: 'Stress Spalla Ant. +36%',
      note: 'Scapole elevate e anteposte: ridotto reclutamento del gran dorsale e sovraccarico su cuffia e trapezio.',
    };
  } else if (fault === 'kipping_swing') {
    jointStress = {
      jointLabel: 'Spalla & Core (Pendolo)',
      faultLabel: 'Oscillazione / Kipping',
      level: 'caution',
      stressDeltaLabel: `Deriva CoM ${com.x >= 0 ? '+' : ''}${com.x.toFixed(0)} cm`,
      note: 'Il baricentro esce dalla verticale della sbarra generando slancio balistico e minore tensione controllata.',
    };
  }

  const phaseLabel =
    progress < 0.08 || progress > 0.92
      ? 'Sospensione Attiva (Dead Hang)'
      : progress < 0.22
      ? 'Depressione Scapolare & Avvio Dorsale'
      : progress < 0.45
      ? fault === 'kipping_swing'
        ? 'Oscillazione / Slancio Fuori Asse'
        : 'Trazione al Petto (Equilibrio Baricentro)'
      : progress <= 0.55
      ? fault === 'neck_poke'
        ? 'Mento alla Sbarra · Spalle Ante-Elevate'
        : 'Mento alla Sbarra (CoM sotto Sbarra)'
      : 'Fase Eccentrica Controllata';

  return {
    progress,
    phaseLabel,
    barPosition: { x: shoulder.x, y: shoulder.y },
    com,
    lumbarCurveOffsetCm,
    jointStress,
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
    angles,
    torques,
    metrics: {
      barHeightCm: shoulder.y,
      elbowAngleDeg: elbowFlexDeg,
      shoulderAngleDeg: shoulderFlexDeg,
      torsoLeanDeg: torsoLeanBackDeg,
    },
  };
}

export function solveExerciseFrame(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  switch (exerciseId) {
    case 'squat':
      return solveSquatFrame(anthro, settings, progress);
    case 'bench':
      return solveBenchFrame(anthro, settings, progress);
    case 'deadlift':
      return solveDeadliftFrame(anthro, settings, progress);
    case 'ohp':
      return solveOhpFrame(anthro, settings, progress);
    case 'pullup':
      return solvePullupFrame(anthro, settings, progress);
  }
}

export function analyzeExercise(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): ExerciseAnalysis {
  const startFrame = solveExerciseFrame(exerciseId, anthro, settings, 0);
  const peakFrame = solveExerciseFrame(exerciseId, anthro, settings, 0.5);

  const totalRomCm = Math.abs(startFrame.metrics.barHeightCm - peakFrame.metrics.barHeightCm);

  if (exerciseId === 'squat') {
    const femurTorsoRatio = anthro.femurCm / anthro.torsoCm;
    const leverRatioNote =
      femurTorsoRatio > 0.92
        ? `Rapporto femore/busto elevato (${femurTorsoRatio.toFixed(2)}): richiede maggiore inclinazione anteriore del busto (${(peakFrame.metrics.torsoLeanDeg ?? 0).toFixed(0)}°) per mantenere il baricentro sul mesopiede.`
        : femurTorsoRatio < 0.78
        ? `Rapporto femore/busto favorevole (${femurTorsoRatio.toFixed(2)}): consente un busto più verticale (${(peakFrame.metrics.torsoLeanDeg ?? 0).toFixed(0)}°) e un minore braccio di leva lombare.`
        : `Rapporto femore/busto equilibrato (${femurTorsoRatio.toFixed(2)}): distribuzione bilanciata tra estensori di ginocchio e anca.`;

    return {
      id: 'squat',
      name: 'Squat (Bilanciere)',
      planeLabel: 'Piano Sagittale (Vista Laterale)',
      description: 'Accosciata con vincolo di proiezione del bilanciere sul mesopiede.',
      totalRomCm,
      startHeightCm: startFrame.metrics.barHeightCm,
      peakHeightCm: peakFrame.metrics.barHeightCm,
      leverRatioNote,
      keyAnglesAtPeak: [
        {
          label: 'Flessione Ginocchio',
          valueDeg: peakFrame.metrics.kneeAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.kneeAngleDeg ?? 175).toFixed(0)}° → ${(peakFrame.metrics.kneeAngleDeg ?? 0).toFixed(0)}°`,
        },
        {
          label: 'Chiusura Anca',
          valueDeg: peakFrame.metrics.hipAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.hipAngleDeg ?? 175).toFixed(0)}° → ${(peakFrame.metrics.hipAngleDeg ?? 0).toFixed(0)}°`,
        },
        {
          label: 'Inclinazione Busto',
          valueDeg: peakFrame.metrics.torsoLeanDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.torsoLeanDeg ?? 2).toFixed(0)}° → ${(peakFrame.metrics.torsoLeanDeg ?? 0).toFixed(0)}°`,
        },
      ],
      mechanicalWorkIndex: Math.round((totalRomCm / 70) * 100),
    };
  }

  if (exerciseId === 'bench') {
    const totalArm = anthro.upperArmCm + anthro.forearmCm;
    const leverRatioNote = `Braccio totale ${totalArm} cm e spessore toracico ${anthro.chestDepthCm} cm: la presa ${
      settings.benchGrip === 'wide' ? 'larga' : settings.benchGrip === 'narrow' ? 'stretta' : 'media'
    } determina un'escursione verticale netta di ${totalRomCm.toFixed(1)} cm.`;

    return {
      id: 'bench',
      name: 'Panca Piana',
      planeLabel: 'Piano Sagittale (Proiezione 3D Presa)',
      description: 'Distensione su panca con calcolo trigonometrico della larghezza presa e spessore torace.',
      totalRomCm,
      startHeightCm: startFrame.metrics.barHeightCm,
      peakHeightCm: peakFrame.metrics.barHeightCm,
      leverRatioNote,
      keyAnglesAtPeak: [
        {
          label: 'Flessione Gomito (al petto)',
          valueDeg: peakFrame.metrics.elbowAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.elbowAngleDeg ?? 175).toFixed(0)}° → ${(peakFrame.metrics.elbowAngleDeg ?? 0).toFixed(0)}°`,
        },
        {
          label: 'Angolo Spalla-Tronco',
          valueDeg: peakFrame.metrics.shoulderAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.shoulderAngleDeg ?? 88).toFixed(0)}° → ${(peakFrame.metrics.shoulderAngleDeg ?? 0).toFixed(0)}°`,
        },
      ],
      mechanicalWorkIndex: Math.round((totalRomCm / 42) * 100),
    };
  }

  if (exerciseId === 'deadlift') {
    const isSumo = settings.deadliftStyle === 'sumo';
    const armRatio = (anthro.upperArmCm + anthro.forearmCm) / anthro.heightCm;
    const leverRatioNote = isSumo
      ? `Stacco Sumo con apertura piedi ${settings.sumoStanceWidthCm} cm e altezza bilanciere ${settings.deadliftPlateRadiusCm} cm: riduce la proiezione sagittale del femore portando l'anca più vicina al bilanciere (leva anca ${(startFrame.metrics.hipMomentArmCm ?? 0).toFixed(1)} cm, busto ${(startFrame.metrics.torsoLeanDeg ?? 0).toFixed(0)}°).`
      : armRatio > 0.34
      ? `Braccia lunghe (${anthro.upperArmCm + anthro.forearmCm} cm): partenza più favorevole nel Regular con busto a ${(startFrame.metrics.torsoLeanDeg ?? 0).toFixed(0)}° e leva anca di ${(startFrame.metrics.hipMomentArmCm ?? 0).toFixed(1)} cm.`
      : `Braccia compatte (${anthro.upperArmCm + anthro.forearmCm} cm): partenza più bassa nel Regular (leva anca ${(startFrame.metrics.hipMomentArmCm ?? 0).toFixed(1)} cm) e ROM esteso di ${totalRomCm.toFixed(1)} cm.`;

    return {
      id: 'deadlift',
      name: isSumo ? 'Stacco da Terra (Sumo)' : 'Stacco da Terra (Regular)',
      planeLabel: isSumo
        ? `Piano Sagittale (Proiezione 3D Stance ${settings.sumoStanceWidthCm} cm)`
        : 'Piano Sagittale (Vista Laterale)',
      description: isSumo
        ? `Alzata Sumo da ${settings.deadliftPlateRadiusCm} cm con calcolo trigonometrico dell'apertura piedi (${settings.sumoStanceWidthCm} cm).`
        : `Alzata Convenzionale (Regular) da ${settings.deadliftPlateRadiusCm} cm fino alla completa estensione.`,
      totalRomCm,
      startHeightCm: startFrame.metrics.barHeightCm,
      peakHeightCm: peakFrame.metrics.barHeightCm,
      leverRatioNote,
      keyAnglesAtPeak: [
        {
          label: 'Angolo Anca in Partenza',
          valueDeg: startFrame.metrics.hipAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.hipAngleDeg ?? 0).toFixed(0)}° → ${(peakFrame.metrics.hipAngleDeg ?? 175).toFixed(0)}°`,
        },
        {
          label: 'Angolo Ginocchio Partenza',
          valueDeg: startFrame.metrics.kneeAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.kneeAngleDeg ?? 0).toFixed(0)}° → ${(peakFrame.metrics.kneeAngleDeg ?? 175).toFixed(0)}°`,
        },
        {
          label: 'Inclinazione Busto Partenza',
          valueDeg: startFrame.metrics.torsoLeanDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.torsoLeanDeg ?? 0).toFixed(0)}° → ${(peakFrame.metrics.torsoLeanDeg ?? 3).toFixed(0)}°`,
        },
      ],
      mechanicalWorkIndex: Math.round((totalRomCm / 58) * 100),
    };
  }

  if (exerciseId === 'ohp') {
    const totalArm = anthro.upperArmCm + anthro.forearmCm;
    const leverRatioNote = `Lunghezza arto superiore (${totalArm} cm) proporzionale al ROM verticale sopra la testa (${totalRomCm.toFixed(1)} cm).`;

    return {
      id: 'ohp',
      name: 'Military Press (OHP)',
      planeLabel: 'Piano Sagittale (Vista Laterale)',
      description: 'Spinta verticale dalle clavicole fino alla chiusura completa sopra il centro di massa.',
      totalRomCm,
      startHeightCm: startFrame.metrics.barHeightCm,
      peakHeightCm: peakFrame.metrics.barHeightCm,
      leverRatioNote,
      keyAnglesAtPeak: [
        {
          label: 'Estensione Gomito (Top)',
          valueDeg: peakFrame.metrics.elbowAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.elbowAngleDeg ?? 0).toFixed(0)}° → ${(peakFrame.metrics.elbowAngleDeg ?? 178).toFixed(0)}°`,
        },
        {
          label: 'Flessione Spalla (Top)',
          valueDeg: peakFrame.metrics.shoulderAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.shoulderAngleDeg ?? 0).toFixed(0)}° → ${(peakFrame.metrics.shoulderAngleDeg ?? 175).toFixed(0)}°`,
        },
      ],
      mechanicalWorkIndex: Math.round((totalRomCm / 55) * 100),
    };
  }

  // Pullup
  const totalArm = anthro.upperArmCm + anthro.forearmCm;
  return {
    id: 'pullup',
    name: 'Trazioni alla Sbarra',
    planeLabel: 'Piano Sagittale (Sbarra Fissa)',
    description:
      'Trazione guidata da depressione scapolare ed estensione/adduzione omerale (gran dorsale), con gomiti che scendono verso i fianchi.',
    totalRomCm,
    startHeightCm: startFrame.metrics.barHeightCm,
    peakHeightCm: peakFrame.metrics.barHeightCm,
    leverRatioNote: `Escursione omero-tronco da ${(startFrame.metrics.shoulderAngleDeg ?? 175).toFixed(0)}° a ${(peakFrame.metrics.shoulderAngleDeg ?? 32).toFixed(0)}° (lavoro primario del gran dorsale) con corsa verticale delle spalle di ${totalRomCm.toFixed(1)} cm su arto superiore di ${totalArm} cm.`,
    keyAnglesAtPeak: [
      {
        label: 'Estensione Spalla (Dorsale)',
        valueDeg: peakFrame.metrics.shoulderAngleDeg ?? 0,
        rangeLabel: `${(startFrame.metrics.shoulderAngleDeg ?? 175).toFixed(0)}° → ${(peakFrame.metrics.shoulderAngleDeg ?? 0).toFixed(0)}°`,
      },
      {
        label: 'Flessione Gomito (Top)',
        valueDeg: peakFrame.metrics.elbowAngleDeg ?? 0,
        rangeLabel: `${(startFrame.metrics.elbowAngleDeg ?? 175).toFixed(0)}° → ${(peakFrame.metrics.elbowAngleDeg ?? 0).toFixed(0)}°`,
      },
      {
        label: 'Arco Toracico (Inclinazione)',
        valueDeg: peakFrame.metrics.torsoLeanDeg ?? 0,
        rangeLabel: `${(startFrame.metrics.torsoLeanDeg ?? 1).toFixed(0)}° → ${(peakFrame.metrics.torsoLeanDeg ?? 19).toFixed(0)}°`,
      },
    ],
    mechanicalWorkIndex: Math.round((totalRomCm / 50) * 100),
  };
}

export const ALL_EXERCISES: { id: ExerciseId; label: string; shortLabel: string }[] = [
  { id: 'squat', label: 'Squat', shortLabel: 'Squat' },
  { id: 'bench', label: 'Panca Piana', shortLabel: 'Panca' },
  { id: 'deadlift', label: 'Stacco da Terra', shortLabel: 'Stacco' },
  { id: 'ohp', label: 'Military Press', shortLabel: 'OHP' },
  { id: 'pullup', label: 'Trazioni', shortLabel: 'Trazioni' },
];

/**
 * Synchronized Bilateral Frontal-Plane Solver
 * Derives vertical joint heights directly from the sagittal solver and computes
 * true bilateral horizontal spans (stance width, knee tracking, shoulder width, grip width, elbow flare).
 */
export function solveFrontalFrame(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): FrontalFrame {
  const sag = solveExerciseFrame(exerciseId, anthro, settings, progress);
  const depthFactor = cycleToDepth(progress);

  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const hipHalf = Math.max(10.5, anthro.shoulderWidthCm * 0.34);
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);
  const fault = settings.technicalFault;

  let stanceHalf = getEffectiveStanceWidthCm(exerciseId, settings) / 2;
  let kneeHalf = stanceHalf;
  let handHalf = getEffectiveGripWidthCm(exerciseId, anthro, settings) / 2;
  let elbowHalf = handHalf;

  // Toe-out guides knees smoothly outward over the toes; toe-in draws knees medially inward
  const kneeTrackRad = clamp(footAngleDeg, -15, 42) * DEG_TO_RAD;

  if (exerciseId === 'squat') {
    const kneeForwardCm = Math.max(0, (sag.joints.knee?.x ?? 0) - (sag.joints.ankle?.x ?? 0));
    const naturalKneeHalf = Math.max(9.5, stanceHalf + kneeForwardCm * Math.sin(kneeTrackRad) * 0.62);
    // Knee valgus collapses both knees sharply medially inward at bottom depth
    const valgusCollapseCm =
      fault === 'knee_valgus' ? Math.min(naturalKneeHalf - 7.5, 11.5 * Math.pow(depthFactor, 0.85)) : 0;
    kneeHalf = Math.max(7.2, naturalKneeHalf - valgusCollapseCm);
    elbowHalf = handHalf + 1.5;
  } else if (exerciseId === 'deadlift') {
    if (settings.deadliftStyle === 'sumo') {
      const lockoutKnee = lerp(hipHalf, stanceHalf, anthro.femurCm / (anthro.femurCm + anthro.tibiaCm));
      const setupKnee = clamp(
        stanceHalf * 0.86 + Math.sin(kneeTrackRad) * 7.5,
        hipHalf + 4,
        stanceHalf + 4
      );
      kneeHalf = lerp(setupKnee, lockoutKnee, depthFactor);
      elbowHalf = handHalf;
    } else {
      const kneeForwardCm = Math.max(0, (sag.joints.knee?.x ?? 0) - (sag.joints.ankle?.x ?? 0));
      kneeHalf = Math.max(9, stanceHalf + kneeForwardCm * Math.sin(kneeTrackRad) * 0.45);
      // In Regular deadlift, hands cannot clip inside the knees/shins
      handHalf = Math.max(handHalf, stanceHalf + 6.5);
      elbowHalf = handHalf + 0.5;
    }
  } else if (exerciseId === 'bench') {
    const elbow3D = solveBenchArm3D(
      sag.joints.shoulder.x,
      sag.joints.shoulder.y,
      shoulderHalf,
      sag.barPosition.x,
      sag.barPosition.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      depthFactor,
      fault
    );
    elbowHalf = elbow3D.z;
    kneeHalf = Math.max(12, stanceHalf * 0.92 + Math.sin(kneeTrackRad) * 5.0);
  } else if (exerciseId === 'ohp') {
    elbowHalf = lerp(Math.max(shoulderHalf * 0.9, handHalf * 0.9), handHalf, depthFactor);
    kneeHalf = Math.max(9, stanceHalf + Math.sin(kneeTrackRad) * 1.6);
  } else if (exerciseId === 'pullup') {
    const hangElbow = shoulderHalf + (handHalf - shoulderHalf) * 0.54;
    const peakElbow =
      shoulderHalf +
      clamp((handHalf - shoulderHalf) * 0.45, 2.5, 11.5) +
      (fault === 'neck_poke' ? 5.0 : 0);
    elbowHalf = lerp(hangElbow, peakElbow, depthFactor);
    stanceHalf = hipHalf * 0.72;
    kneeHalf = hipHalf * 0.8;
  }

  const ankleY = sag.joints.ankle?.y ?? 8;
  const kneeY = sag.joints.knee?.y ?? ankleY + anthro.tibiaCm;
  const hipY = sag.joints.hip.y;
  const shoulderY = sag.joints.shoulder.y;
  const elbowY = sag.joints.elbow.y;
  const wristY = sag.joints.wrist.y;
  const headY = sag.joints.head.y;
  const footY = Math.min(sag.joints.footHeel?.y ?? 0, sag.joints.footToe?.y ?? 0);

  const pair = (xAbs: number, y: number): [Point2D, Point2D] => [
    { x: -xAbs, y },
    { x: xAbs, y },
  ];

  const toeLateralExtra = Math.sin(kneeTrackRad) * 13.5;

  return {
    barY: exerciseId === 'pullup' ? wristY : sag.barPosition.y,
    barHalfWidthCm: Math.max(66, handHalf + 26),
    handHalfSpanCm: handHalf,
    stanceHalfWidthCm: stanceHalf,
    head: { x: 0, y: headY },
    neckBase: { x: 0, y: shoulderY + 2 },
    pelvisCenter: { x: 0, y: hipY },
    shoulders: pair(shoulderHalf, shoulderY),
    elbows: pair(elbowHalf, elbowY),
    wrists: pair(handHalf, wristY),
    hips: pair(hipHalf, hipY),
    knees: pair(kneeHalf, kneeY),
    ankles: pair(stanceHalf, ankleY),
    feetOuter: pair(Math.max(4.5, stanceHalf + toeLateralExtra), footY),
  };
}

/**
 * Dynamic Load, Joint Torque Peak & Sticking Point Analyzer
 * Evaluates concentric mechanical work (Joules) and identifies the point in the concentric
 * phase where combined prime-mover joint torque reaches maximum demand.
 */
export function analyzeExerciseDynamics(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): DynamicLoadSummary {
  const analysis = analyzeExercise(exerciseId, anthro, settings);
  const effectiveLoadKg =
    exerciseId === 'pullup'
      ? clamp(anthro.bodyWeightKg || 78, 40, 160) + clamp(settings.pullupAddedKg || 0, 0, 80)
      : clamp(settings.barbellLoadKg || 100, 20, 350);

  const mechanicalWorkJ = effectiveLoadKg * 9.81 * (analysis.totalRomCm / 100);

  const fullSamples = 60;
  const frames = Array.from({ length: fullSamples + 1 }, (_, i) =>
    solveExerciseFrame(exerciseId, anthro, settings, i / fullSamples)
  );

  // Track peak torque per joint across the full cycle
  const torqueMeta = frames[0].torques.map((t) => ({
    id: t.id,
    label: t.label,
    color: t.color,
    peakNm: 0,
    atProgress: 0,
  }));

  for (const frame of frames) {
    for (const t of frame.torques) {
      const target = torqueMeta.find((m) => m.id === t.id);
      if (target && t.torqueNm > target.peakNm) {
        target.peakNm = t.torqueNm;
        target.atProgress = frame.progress;
      }
    }
  }

  // Concentric phase window:
  // Squat & Bench: 0.50 -> 1.00 (ascent); Deadlift, OHP & Pullup: 0.00 -> 0.50 (lift/press/pull)
  const concentricStart = exerciseId === 'squat' || exerciseId === 'bench' ? 0.5 : 0.0;
  const concentricEnd = exerciseId === 'squat' || exerciseId === 'bench' ? 1.0 : 0.5;

  let stickingPointProgress = concentricStart;
  let stickingPointBarCm = frames[0].metrics.barHeightCm;
  let maxDemand = -1;

  for (let i = 0; i <= 40; i++) {
    const p = lerp(concentricStart, concentricEnd, i / 40);
    const f = solveExerciseFrame(exerciseId, anthro, settings, p);
    const totalTorque = f.torques.reduce((acc, t) => acc + t.torqueNm, 0);
    if (totalTorque > maxDemand) {
      maxDemand = totalTorque;
      stickingPointProgress = p;
      stickingPointBarCm = f.metrics.barHeightCm;
    }
  }

  return {
    effectiveLoadKg,
    mechanicalWorkJ,
    stickingPointProgress,
    stickingPointBarCm,
    peakTorques: torqueMeta,
  };
}

