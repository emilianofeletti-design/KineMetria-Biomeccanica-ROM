import { solveExerciseFrame, solveFrontalFrame } from './kinematics';
import { Anthropometrics, ExerciseId, ExerciseSettings, KinematicFrame } from './types';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BilateralPair {
  left: Vec3;
  right: Vec3;
}

export interface Pose3D {
  frame: KinematicFrame;
  com: Vec3;
  lumbarCurveOffsetM: number;
  footAngleDeg: number;
  pelvisCenter: Vec3;
  thoraxCenter: Vec3;
  neckBase: Vec3;
  head: Vec3;
  shoulders: BilateralPair;
  elbows: BilateralPair;
  wrists: BilateralPair;
  hips: BilateralPair;
  knees: BilateralPair;
  ankles: BilateralPair;
  footHeels: BilateralPair;
  footToes: BilateralPair;
  barCenter: Vec3;
  barHalfLengthM: number;
  plateRadiusM: number;
  plateThicknessM: number;
}

const CM_TO_M = 0.01;
const DEG_TO_RAD = Math.PI / 180;

function pairFromSagAndZ(xCm: number, yCm: number, halfZCm: number): BilateralPair {
  const x = xCm * CM_TO_M;
  const y = yCm * CM_TO_M;
  const z = Math.abs(halfZCm) * CM_TO_M;
  return {
    left: { x, y, z: -z },
    right: { x, y, z },
  };
}

/**
 * Computes a full right-handed 3D bilateral pose (in meters) by fusing the sagittal
 * kinematic solver (X forward, Y up) with the frontal bilateral solver (±Z lateral).
 */
export function solvePose3D(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): Pose3D {
  const frame = solveExerciseFrame(exerciseId, anthro, settings, progress);
  const frontal = solveFrontalFrame(exerciseId, anthro, settings, progress);

  const shoulderHalfZ = frontal.shoulders[1].x;
  const elbowHalfZ = frontal.elbows[1].x;
  const wristHalfZ = frontal.wrists[1].x;
  const hipHalfZ = frontal.hips[1].x;
  const kneeHalfZ = frontal.knees[1].x;
  const ankleHalfZ = frontal.ankles[1].x;

  const hipPt = frame.joints.hip;
  const shoulderPt = frame.joints.shoulder;
  const kneePt = frame.joints.knee ?? { x: hipPt.x, y: hipPt.y - anthro.femurCm };
  const anklePt = frame.joints.ankle ?? { x: kneePt.x, y: 8 };
  const heelPt = frame.joints.footHeel ?? { x: anklePt.x - 5, y: 0 };
  const toePt = frame.joints.footToe ?? { x: anklePt.x + 15, y: 0 };

  // True trigonometric 3D foot rotation around each ankle vertical axis:
  // +footAngleDeg = extrarotazione (toes outward away from midline, heels inward),
  // -footAngleDeg = intrarotazione (toes inward toward midline).
  const footAngleDeg =
    exerciseId === 'pullup' ? 8 : Math.max(-15, Math.min(45, settings.footAngleDeg ?? 18));
  const footRad = footAngleDeg * DEG_TO_RAD;
  const cosF = Math.cos(footRad);
  const sinF = Math.sin(footRad);

  const isBench = exerciseId === 'bench';
  const heelDx = heelPt.x - anklePt.x;
  const toeDx = toePt.x - anklePt.x;

  // Standing (+X forward): positive angle swings toe toward +Z (right foot) and heel toward -Z.
  // Supine Bench (-X forward): positive angle still swings toe outward (+Z on right foot).
  const dirSign = isBench ? -1 : 1;
  const rightHeelX = anklePt.x + heelDx * cosF;
  const rightToeX = anklePt.x + toeDx * cosF;
  const rightHeelZ = Math.max(4.5, ankleHalfZ + dirSign * heelDx * sinF);
  const rightToeZ = Math.max(4.5, ankleHalfZ + dirSign * toeDx * sinF);

  const footHeels: BilateralPair = {
    left: { x: rightHeelX * CM_TO_M, y: heelPt.y * CM_TO_M, z: -rightHeelZ * CM_TO_M },
    right: { x: rightHeelX * CM_TO_M, y: heelPt.y * CM_TO_M, z: rightHeelZ * CM_TO_M },
  };
  const footToes: BilateralPair = {
    left: { x: rightToeX * CM_TO_M, y: toePt.y * CM_TO_M, z: -rightToeZ * CM_TO_M },
    right: { x: rightToeX * CM_TO_M, y: toePt.y * CM_TO_M, z: rightToeZ * CM_TO_M },
  };

  const pelvisCenter: Vec3 = {
    x: hipPt.x * CM_TO_M,
    y: hipPt.y * CM_TO_M,
    z: 0,
  };

  const thoraxCenter: Vec3 = {
    x: (hipPt.x + (shoulderPt.x - hipPt.x) * 0.66) * CM_TO_M,
    y: (hipPt.y + (shoulderPt.y - hipPt.y) * 0.66) * CM_TO_M,
    z: 0,
  };

  const neckBase: Vec3 = {
    x: shoulderPt.x * CM_TO_M,
    y: shoulderPt.y * CM_TO_M,
    z: 0,
  };

  const head: Vec3 = {
    x: frame.joints.head.x * CM_TO_M,
    y: frame.joints.head.y * CM_TO_M,
    z: 0,
  };

  const com: Vec3 = {
    x: frame.com.x * CM_TO_M,
    y: frame.com.y * CM_TO_M,
    z: 0,
  };

  const barCenter: Vec3 =
    exerciseId === 'pullup'
      ? { x: frame.joints.wrist.x * CM_TO_M, y: frame.joints.wrist.y * CM_TO_M, z: 0 }
      : { x: frame.barPosition.x * CM_TO_M, y: frame.barPosition.y * CM_TO_M, z: 0 };

  const loadKg = settings.barbellLoadKg || 100;
  const plateRadiusM =
    exerciseId === 'deadlift'
      ? Math.min(22.5, settings.deadliftPlateRadiusCm || 22.5) * CM_TO_M
      : 0.21;
  const plateThicknessM = Math.max(0.035, Math.min(0.24, ((loadKg - 20) / 240) * 0.2 + 0.035));

  return {
    frame,
    com,
    lumbarCurveOffsetM: (frame.lumbarCurveOffsetCm ?? 0) * CM_TO_M,
    footAngleDeg,
    pelvisCenter,
    thoraxCenter,
    neckBase,
    head,
    shoulders: pairFromSagAndZ(shoulderPt.x, shoulderPt.y, shoulderHalfZ),
    elbows: pairFromSagAndZ(frame.joints.elbow.x, frame.joints.elbow.y, elbowHalfZ),
    wrists: pairFromSagAndZ(frame.joints.wrist.x, frame.joints.wrist.y, wristHalfZ),
    hips: pairFromSagAndZ(hipPt.x, hipPt.y, hipHalfZ),
    knees: pairFromSagAndZ(kneePt.x, kneePt.y, kneeHalfZ),
    ankles: pairFromSagAndZ(anklePt.x, anklePt.y, ankleHalfZ),
    footHeels,
    footToes,
    barCenter,
    barHalfLengthM: Math.max(0.95, wristHalfZ * CM_TO_M + 0.44),
    plateRadiusM,
    plateThicknessM,
  };
}

/**
 * Precomputes 3D bar/CoM trajectory points (in meters) across a full repetition cycle.
 */
export function sampleTrajectory3D(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  samples = 48
): Vec3[] {
  const pts: Vec3[] = [];
  for (let i = 0; i <= samples; i++) {
    const f = solveExerciseFrame(exerciseId, anthro, settings, i / samples);
    pts.push({
      x: f.barPosition.x * CM_TO_M,
      y: f.barPosition.y * CM_TO_M,
      z: 0,
    });
  }
  return pts;
}
