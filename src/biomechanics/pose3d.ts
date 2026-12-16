import {
  cycleToDepth,
  solveArm3DWithTargetZ,
  solveExerciseFrame,
  solveFrontalFrame,
  solveTwoLinkIK,
} from './kinematics';
import { Anthropometrics, ExerciseId, ExerciseSettings, KinematicFrame, Point2D } from './types';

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
  thoracicCurveOffsetM: number;
  spineFlexionDeg: number;
  footAngleDeg: number;
  barRollRad: number;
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

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function clampDistToAnnulus(origin: Point2D, target: Point2D, minR: number, maxR: number): Point2D {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-4) return { x: origin.x, y: origin.y + minR };
  if (d < minR) {
    const s = minR / d;
    return { x: origin.x + dx * s, y: origin.y + dy * s };
  }
  if (d > maxR) {
    const s = maxR / d;
    return { x: origin.x + dx * s, y: origin.y + dy * s };
  }
  return target;
}

function solveAsymmetricSideArm(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  depthFactor: number,
  shSag: Point2D,
  shZ: number,
  wrSag: Point2D,
  wrZ: number,
  targetElbowZ: number,
  elbowSag: Point2D
): { shoulder: Vec3; elbow: Vec3; wrist: Vec3 } {
  const L1 = anthro.upperArmCm;
  const L2 = exerciseId === 'bench' ? anthro.forearmCm + 3.0 : anthro.forearmCm;
  let sx = shSag.x;
  let sy = shSag.y;
  let sz = shZ;
  let wx = wrSag.x;
  let wy = wrSag.y;
  let wz = wrZ;

  const dx = wx - sx;
  const dy = wy - sy;
  const dz = wz - sz;
  const dist3 = Math.hypot(dx, dy, dz);
  const minD = Math.max(4, Math.abs(L1 - L2) + 0.45);
  const maxD = L1 + L2 - 0.15;
  if (dist3 > maxD && dist3 > 1e-4) {
    const scale = maxD / dist3;
    if (exerciseId === 'pullup') {
      sx = wx - dx * scale;
      sy = wy - dy * scale;
      sz = wz - dz * scale;
    } else {
      wx = sx + dx * scale;
      wy = sy + dy * scale;
      wz = sz + dz * scale;
    }
  } else if (dist3 < minD && dist3 > 1e-4) {
    const scale = minD / dist3;
    wx = sx + dx * scale;
    wy = sy + dy * scale;
    wz = sz + dz * scale;
  }

  let poleX =
    exerciseId === 'squat'
      ? -0.55
      : exerciseId === 'deadlift'
      ? -0.5
      : exerciseId === 'bench'
      ? -0.3
      : exerciseId === 'pullup'
      ? 0.35
      : 0.55 - 0.33 * depthFactor;
  let poleY =
    exerciseId === 'deadlift'
      ? -0.1
      : exerciseId === 'ohp'
      ? -0.9 + 0.55 * depthFactor
      : -0.95;

  if (exerciseId === 'crunch') {
    // Anchor 3D elbow pole directly to the torso-aligned sagittal elbow so it rotates with the spine
    // and can never pass through collinearity with the shoulder->wrist axis near peak curl.
    const midSagX = (shSag.x + wrSag.x) * 0.5;
    const midSagY = (shSag.y + wrSag.y) * 0.5;
    const px = elbowSag.x - midSagX;
    const py = elbowSag.y - midSagY;
    const pLen = Math.hypot(px, py);
    if (pLen > 1e-2) {
      poleX = px / pLen;
      poleY = py / pLen;
    } else if (settings.crunchArmPos === 'head') {
      poleX = -0.18;
      poleY = 0.35;
    } else if (settings.crunchArmPos === 'overhead') {
      poleX = -0.22;
      poleY = 0.52;
    } else {
      poleX = -0.7;
      poleY = -0.7;
    }
  }

  const solved = solveArm3DWithTargetZ(
    sx,
    sy,
    sz,
    wx,
    wy,
    wz,
    L1,
    L2,
    poleX,
    poleY,
    targetElbowZ
  );

  return {
    shoulder: { x: sx * CM_TO_M, y: sy * CM_TO_M, z: sz * CM_TO_M },
    elbow: { x: solved.x * CM_TO_M, y: solved.y * CM_TO_M, z: solved.z * CM_TO_M },
    wrist: { x: wx * CM_TO_M, y: wy * CM_TO_M, z: wz * CM_TO_M },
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
  progress: number,
  customPose?: { overrideFrame?: KinematicFrame; customElbowZCm?: number }
): Pose3D {
  const frame =
    customPose?.overrideFrame ?? solveExerciseFrame(exerciseId, anthro, settings, progress);
  const frontal = solveFrontalFrame(exerciseId, anthro, settings, frame.progress, customPose);
  const depthFactor = cycleToDepth(frame.progress);

  const hipPt = frame.joints.hip;
  const shoulderPt = frame.joints.shoulder;
  const kneePt = frame.joints.knee ?? { x: hipPt.x, y: hipPt.y - anthro.femurCm };
  const anklePt = frame.joints.ankle ?? { x: kneePt.x, y: 8 };
  const heelPt = frame.joints.footHeel ?? { x: anklePt.x - 5, y: 0 };
  const toePt = frame.joints.footToe ?? { x: anklePt.x + 15, y: 0 };

  const footAngleDeg =
    exerciseId === 'pullup' ? 8 : clamp(settings.footAngleDeg ?? 18, -15, 45);
  const footRad = footAngleDeg * DEG_TO_RAD;
  const cosF = Math.cos(footRad);
  const sinF = Math.sin(footRad);

  const isSupine = exerciseId === 'bench' || exerciseId === 'crunch';
  const heelDx = heelPt.x - anklePt.x;
  const toeDx = toePt.x - anklePt.x;
  const dirSign = isSupine ? -1 : 1;

  const leftAnkleZ = frontal.ankles[0].x;
  const rightAnkleZ = frontal.ankles[1].x;
  const leftAnkleY = frontal.ankles[0].y;
  const rightAnkleY = frontal.ankles[1].y;

  const heelLiftL = frontal.heelLiftCm?.[0] ?? 0;
  const heelLiftR = frontal.heelLiftCm?.[1] ?? 0;
  const baseShoeHeel = exerciseId === 'squat' ? clamp(settings.squatHeelLiftCm || 0, 0, 2.5) : 0;

  const leftHeelX = anklePt.x + heelDx * cosF;
  const rightHeelX = anklePt.x + heelDx * cosF;
  const leftToeX = anklePt.x + toeDx * cosF;
  const rightToeX = anklePt.x + toeDx * cosF;
  const leftHeelZ = Math.min(-4.5, leftAnkleZ - dirSign * heelDx * sinF);
  const rightHeelZ = Math.max(4.5, rightAnkleZ + dirSign * heelDx * sinF);
  const leftToeZ = Math.min(-4.5, leftAnkleZ - dirSign * toeDx * sinF);
  const rightToeZ = Math.max(4.5, rightAnkleZ + dirSign * toeDx * sinF);

  const footHeels: BilateralPair = {
    left: {
      x: leftHeelX * CM_TO_M,
      y: (exerciseId === 'squat' ? baseShoeHeel + heelLiftL : heelPt.y) * CM_TO_M,
      z: leftHeelZ * CM_TO_M,
    },
    right: {
      x: rightHeelX * CM_TO_M,
      y: (exerciseId === 'squat' ? baseShoeHeel + heelLiftR : heelPt.y) * CM_TO_M,
      z: rightHeelZ * CM_TO_M,
    },
  };
  const footToes: BilateralPair = {
    left: { x: leftToeX * CM_TO_M, y: toePt.y * CM_TO_M, z: leftToeZ * CM_TO_M },
    right: { x: rightToeX * CM_TO_M, y: toePt.y * CM_TO_M, z: rightToeZ * CM_TO_M },
  };

  // Detect any lateral or vertical asymmetry so both sides conserve exact 3D bone lengths
  const pelvisZCm = frontal.pelvisCenter.x;
  const neckZCm = frontal.neckBase.x;
  const headZCm = frontal.head.x;
  const barRollDeg = frontal.barRollDeg ?? 0;

  const hasLegAsym =
    Math.abs(pelvisZCm) > 0.05 ||
    Math.abs(frontal.knees[0].x + frontal.knees[1].x) > 0.05 ||
    Math.abs(leftAnkleY - rightAnkleY) > 0.05;

  let hips: BilateralPair;
  let knees: BilateralPair;
  let ankles: BilateralPair;

  if (exerciseId === 'pullup') {
    // Hanging legs shift uniformly with the pelvis laterally, preserving exact 3D length
    hips = {
      left: { x: hipPt.x * CM_TO_M, y: hipPt.y * CM_TO_M, z: frontal.hips[0].x * CM_TO_M },
      right: { x: hipPt.x * CM_TO_M, y: hipPt.y * CM_TO_M, z: frontal.hips[1].x * CM_TO_M },
    };
    knees = {
      left: { x: kneePt.x * CM_TO_M, y: kneePt.y * CM_TO_M, z: frontal.knees[0].x * CM_TO_M },
      right: { x: kneePt.x * CM_TO_M, y: kneePt.y * CM_TO_M, z: frontal.knees[1].x * CM_TO_M },
    };
    ankles = {
      left: { x: anklePt.x * CM_TO_M, y: anklePt.y * CM_TO_M, z: leftAnkleZ * CM_TO_M },
      right: { x: anklePt.x * CM_TO_M, y: anklePt.y * CM_TO_M, z: rightAnkleZ * CM_TO_M },
    };
  } else {
    const solveLegSide = (sideIdx: 0 | 1) => {
      const hZ = frontal.hips[sideIdx].x;
      const kZ = frontal.knees[sideIdx].x;
      const aZ = frontal.ankles[sideIdx].x;
      const aY = frontal.ankles[sideIdx].y;
      const dZFem = kZ - hZ;
      const dZTib = aZ - kZ;
      const effFem = Math.sqrt(Math.max(64, anthro.femurCm * anthro.femurCm - dZFem * dZFem));
      const effTib = Math.sqrt(Math.max(64, anthro.tibiaCm * anthro.tibiaCm - dZTib * dZTib));
      const minR = Math.abs(effFem - effTib) + 0.15;
      const maxR = effFem + effTib - 0.06;

      if (isSupine) {
        const aSag = clampDistToAnnulus(hipPt, { x: anklePt.x, y: aY }, minR, maxR);
        const kSag = solveTwoLinkIK(hipPt, aSag, effFem, effTib, -1);
        return {
          hip: { x: hipPt.x * CM_TO_M, y: hipPt.y * CM_TO_M, z: hZ * CM_TO_M },
          knee: { x: kSag.x * CM_TO_M, y: kSag.y * CM_TO_M, z: kZ * CM_TO_M },
          ankle: { x: aSag.x * CM_TO_M, y: aSag.y * CM_TO_M, z: aZ * CM_TO_M },
        };
      }
      const aSag: Point2D = { x: anklePt.x, y: aY };
      const hSag = clampDistToAnnulus(aSag, hipPt, minR, maxR);
      const kSag = solveTwoLinkIK(aSag, hSag, effTib, effFem, -1);
      return {
        hip: { x: hSag.x * CM_TO_M, y: hSag.y * CM_TO_M, z: hZ * CM_TO_M },
        knee: { x: kSag.x * CM_TO_M, y: kSag.y * CM_TO_M, z: kZ * CM_TO_M },
        ankle: { x: aSag.x * CM_TO_M, y: aSag.y * CM_TO_M, z: aZ * CM_TO_M },
      };
    };

    const leftLeg = solveLegSide(0);
    const rightLeg = solveLegSide(1);
    hips = { left: leftLeg.hip, right: rightLeg.hip };
    knees = { left: leftLeg.knee, right: rightLeg.knee };
    ankles = { left: leftLeg.ankle, right: rightLeg.ankle };
  }

  const armL = solveAsymmetricSideArm(
    exerciseId,
    anthro,
    settings,
    depthFactor,
    shoulderPt,
    frontal.shoulders[0].x,
    { x: frame.joints.wrist.x, y: frontal.wrists[0].y },
    frontal.wrists[0].x,
    frontal.elbows[0].x,
    frame.joints.elbow
  );
  const armR = solveAsymmetricSideArm(
    exerciseId,
    anthro,
    settings,
    depthFactor,
    shoulderPt,
    frontal.shoulders[1].x,
    { x: frame.joints.wrist.x, y: frontal.wrists[1].y },
    frontal.wrists[1].x,
    frontal.elbows[1].x,
    frame.joints.elbow
  );
  const shoulders: BilateralPair = { left: armL.shoulder, right: armR.shoulder };
  const elbows: BilateralPair = { left: armL.elbow, right: armR.elbow };
  const wrists: BilateralPair = { left: armL.wrist, right: armR.wrist };

  const pelvisCenter: Vec3 = {
    x: ((hips.left.x + hips.right.x) * 0.5),
    y: ((hips.left.y + hips.right.y) * 0.5),
    z: pelvisZCm * CM_TO_M,
  };

  const neckBase: Vec3 = {
    x: ((shoulders.left.x + shoulders.right.x) * 0.5),
    y: ((shoulders.left.y + shoulders.right.y) * 0.5),
    z: neckZCm * CM_TO_M,
  };

  const thoraxCenter: Vec3 = {
    x: pelvisCenter.x + (neckBase.x - pelvisCenter.x) * 0.66,
    y: pelvisCenter.y + (neckBase.y - pelvisCenter.y) * 0.66,
    z: pelvisCenter.z + (neckBase.z - pelvisCenter.z) * 0.66,
  };

  const head: Vec3 = {
    x: frame.joints.head.x * CM_TO_M,
    y: frame.joints.head.y * CM_TO_M,
    z: headZCm * CM_TO_M,
  };

  const com: Vec3 = {
    x: frame.com.x * CM_TO_M,
    y: frame.com.y * CM_TO_M,
    z: (pelvisZCm * 0.52 + neckZCm * 0.48) * CM_TO_M,
  };

  const barCenter: Vec3 =
    exerciseId === 'pullup' || exerciseId === 'crunch'
      ? { x: frame.joints.wrist.x * CM_TO_M, y: frame.joints.wrist.y * CM_TO_M, z: 0 }
      : {
          x: frame.barPosition.x * CM_TO_M,
          y: ((wrists.left.y + wrists.right.y) * 0.5),
          z: 0,
        };

  const wristHalfZ = Math.max(Math.abs(frontal.wrists[0].x), Math.abs(frontal.wrists[1].x));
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
    thoracicCurveOffsetM: (frame.thoracicCurveOffsetCm ?? (frame.lumbarCurveOffsetCm ?? 0) * 0.72) * CM_TO_M,
    spineFlexionDeg: frame.spineFlexionDeg ?? frame.metrics.spineFlexionDeg ?? 0,
    footAngleDeg,
    barRollRad: exerciseId === 'pullup' || exerciseId === 'crunch' ? 0 : barRollDeg * DEG_TO_RAD,
    pelvisCenter,
    thoraxCenter,
    neckBase,
    head,
    shoulders,
    elbows,
    wrists,
    hips,
    knees,
    ankles,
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
