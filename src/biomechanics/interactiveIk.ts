import {
  BAR_RADIUS_CM,
  angleDegBetweenPoints,
  computeBilateralCompensation,
  computeBodyCoM,
  computeLowerBodyLateralZ,
  computeMinHipClearanceDeg,
  computeSystemCoM,
  cycleToDepth,
  getBenchChestAnchor,
  getConstrainedGripHalfCm,
  getEffectiveStanceWidthCm,
  makeAngleArc,
  segmentAnteriorSurfaceX,
  solveArm3D,
  solveArm3DWithTargetZ,
  solveBenchArm3D,
  solveExerciseFrame,
  solveTwoLinkIK,
} from './kinematics';
import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
  JointAngle,
  JointStressAlert,
  JointTorque,
  KinematicFrame,
  Point2D,
} from './types';

export type DraggableJointId =
  | 'hip'
  | 'knee'
  | 'shoulder'
  | 'elbow'
  | 'wrist'
  | 'bar'
  | 'head'
  | 'ankle';

export interface InteractivePoseState {
  frame: KinematicFrame;
  customElbowZCm?: number;
  resolvedElbowZCm: number;
  lastDraggedJoint: DraggableJointId;
  manualLegsLock?: boolean;
}

const RAD_TO_DEG = 180 / Math.PI;
const DEG_TO_RAD = Math.PI / 180;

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

function getSquatDorsiflexionLimits(settings: ExerciseSettings) {
  const footAngleDeg = settings.footAngleDeg ?? 18;
  const stanceWidthCm = getEffectiveStanceWidthCm('squat', settings);
  const heelLiftCm = clamp(settings.squatHeelLiftCm ?? 0, 0, 2.5);
  const ankleAsymDeg = clamp(settings.ankleAsymmetryDeg ?? 0, -12, 12);
  const footMobBonusDeg =
    footAngleDeg < 0 ? footAngleDeg * 0.45 : Math.min(3.5, footAngleDeg * 0.08);
  const wideStanceShinFactor = clamp(1 - Math.max(0, stanceWidthCm - 46) * 0.0055, 0.72, 1.04);
  const asymPenaltyDeg = Math.abs(ankleAsymDeg) * 0.35;
  const effectiveAnkleDeg = clamp(
    (settings.ankleMobilityDeg ?? 34) - asymPenaltyDeg + heelLiftCm * 4.2 + footMobBonusDeg,
    12,
    46
  );
  const maxShinAngleRad = clamp(effectiveAnkleDeg * DEG_TO_RAD * wideStanceShinFactor, 0.21, 0.80);
  const minShinAngleRad = -4 * DEG_TO_RAD;
  return {
    effectiveAnkleDeg,
    maxShinAngleRad,
    minShinAngleRad,
    heelLiftCm,
  };
}

function clampStandingKneeAndHipForAnkle(
  ankle: Point2D,
  kneeIn: Point2D,
  hipIn: Point2D,
  effTibia: number,
  effFemur: number,
  minShinAngleRad: number,
  maxShinAngleRad: number,
  minHipX: number,
  maxHipX: number,
  minHipY: number
): { knee: Point2D; hip: Point2D } {
  const shinAngle = Math.atan2(kneeIn.x - ankle.x, Math.max(1e-3, kneeIn.y - ankle.y));
  const femurCur = Math.hypot(hipIn.x - kneeIn.x, hipIn.y - kneeIn.y);
  const tibiaCur = Math.hypot(kneeIn.x - ankle.x, kneeIn.y - ankle.y);
  if (
    shinAngle >= minShinAngleRad &&
    shinAngle <= maxShinAngleRad &&
    Math.abs(femurCur - effFemur) < 0.08 &&
    Math.abs(tibiaCur - effTibia) < 0.08 &&
    hipIn.x >= minHipX &&
    hipIn.x <= maxHipX &&
    hipIn.y >= minHipY
  ) {
    return { knee: kneeIn, hip: hipIn };
  }
  const clampedShin = clamp(shinAngle, minShinAngleRad, maxShinAngleRad);
  const knee: Point2D = {
    x: ankle.x + effTibia * Math.sin(clampedShin),
    y: ankle.y + effTibia * Math.cos(clampedShin),
  };
  let hip = clampToCircle(
    knee,
    {
      x: clamp(hipIn.x, minHipX, maxHipX),
      y: Math.max(minHipY, hipIn.y),
    },
    effFemur
  );
  if (hip.y < minHipY) {
    const dy = clamp(minHipY - knee.y, -effFemur * 0.96, effFemur * 0.96);
    const dx = Math.sqrt(Math.max(0, effFemur * effFemur - dy * dy));
    hip = { x: knee.x - dx, y: knee.y + dy };
  }
  if (hip.x > maxHipX) {
    const dx = clamp(maxHipX - knee.x, -effFemur * 0.96, effFemur * 0.96);
    const dy = Math.sqrt(Math.max(0, effFemur * effFemur - dx * dx));
    hip = { x: knee.x + dx, y: Math.max(minHipY, knee.y + dy) };
  }
  if (hip.x < minHipX) {
    const dx = clamp(minHipX - knee.x, -effFemur * 0.96, effFemur * 0.96);
    const dy = Math.sqrt(Math.max(0, effFemur * effFemur - dx * dx));
    hip = { x: knee.x + dx, y: Math.max(minHipY, knee.y + dy) };
  }
  hip = clampToCircle(knee, hip, effFemur);
  return { knee, hip };
}

function closestPointOnSegment(
  p: Point2D,
  a: Point2D,
  b: Point2D
): { closest: Point2D; t: number; dist: number } {
  const vx = b.x - a.x;
  const vy = b.y - a.y;
  const len2 = vx * vx + vy * vy;
  if (len2 < 1e-6) {
    return {
      closest: { x: a.x, y: a.y },
      t: 0,
      dist: Math.hypot(p.x - a.x, p.y - a.y),
    };
  }
  const t = clamp(((p.x - a.x) * vx + (p.y - a.y) * vy) / len2, 0, 1);
  const cx = a.x + t * vx;
  const cy = a.y + t * vy;
  return {
    closest: { x: cx, y: cy },
    t,
    dist: Math.hypot(p.x - cx, p.y - cy),
  };
}

function pushOutOfCircle(
  p: Point2D,
  center: Point2D,
  minRadius: number,
  fallbackDir: Point2D = { x: 1, y: 0 }
): Point2D {
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  const d = Math.hypot(dx, dy);
  if (d >= minRadius) return p;
  if (d > 1e-4) {
    const s = minRadius / d;
    return { x: center.x + dx * s, y: center.y + dy * s };
  }
  const fLen = Math.max(1e-4, Math.hypot(fallbackDir.x, fallbackDir.y));
  return {
    x: center.x + (fallbackDir.x / fLen) * minRadius,
    y: center.y + (fallbackDir.y / fLen) * minRadius,
  };
}

function pushOutOfSegmentCapsule(
  p: Point2D,
  a: Point2D,
  b: Point2D,
  radiusA: number,
  radiusB: number,
  fallbackDir: Point2D = { x: 1, y: 0 }
): Point2D {
  const { closest, t, dist } = closestPointOnSegment(p, a, b);
  const reqRadius = lerp(radiusA, radiusB, t);
  if (dist >= reqRadius) return p;
  if (dist > 1e-4) {
    const dx = p.x - closest.x;
    const dy = p.y - closest.y;
    const s = reqRadius / dist;
    return { x: closest.x + dx * s, y: closest.y + dy * s };
  }
  const fLen = Math.max(1e-4, Math.hypot(fallbackDir.x, fallbackDir.y));
  return {
    x: closest.x + (fallbackDir.x / fLen) * reqRadius,
    y: closest.y + (fallbackDir.y / fLen) * reqRadius,
  };
}

/**
 * Computes exact minimum collision-free barbell center Y in supine Bench Press
 * across cranium, neck, arched sternum/thorax, abdomen/pelvis, thighs, and bench pad.
 */
function getBenchBodySurfaceBarY(
  barX: number,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  hip: Point2D,
  shoulder: Point2D,
  head: Point2D,
  knee: Point2D
): number {
  const anchor = getBenchChestAnchor(anthro, settings);
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const massScale = clamp(Math.pow(Math.max(45, anthro.bodyWeightKg) / 72, 0.28), 0.88, 1.22);

  let minBarY = anchor.benchHeightCm + 10.5 + BAR_RADIUS_CM;
  const sampleXs = [barX - 1.6, barX, barX + 1.6];

  for (const qx of sampleXs) {
    // 1. Cranium / face clearance (9.7cm skull radius + 2.5cm bar = 12.2cm)
    const dxHead = qx - head.x;
    if (Math.abs(dxHead) < 12.2) {
      const headSurf = head.y + Math.sqrt(Math.max(0, 12.2 * 12.2 - dxHead * dxHead));
      if (headSurf > minBarY) minBarY = headSurf;
    }

    // 2. Cervical / neck clearance
    if (qx >= Math.min(shoulder.x, head.x) - 3 && qx <= Math.max(shoulder.x, head.x) + 3) {
      const tNeck = clamp(
        (qx - shoulder.x) / Math.max(4, head.x - shoulder.x),
        0,
        1
      );
      const neckSurf = lerp(shoulder.y + 8.6 * chestScaleX, head.y + 6.8, tNeck) + BAR_RADIUS_CM;
      if (neckSurf > minBarY) minBarY = neckSurf;
    }

    // 3. Spine / ribcage / sternum / abdomen clearance (matches anatomyAtlas3d arch interpolation)
    if (qx >= hip.x - 4 && qx <= shoulder.x + 4) {
      const tTorso = clamp((qx - hip.x) / Math.max(10, shoulder.x - hip.x), 0, 1);
      const thoraxU = clamp((tTorso - 0.6) / 0.4, 0, 1);
      const spineCenterY = lerp(hip.y, shoulder.y, tTorso) + (1 - thoraxU) * anchor.spineArchCm;
      const depthRad = lerp(10.6 * massScale, 12.6 * chestScaleX, smoothstep(0.15, 0.62, tTorso));
      const torsoSurf = spineCenterY + depthRad + BAR_RADIUS_CM;
      if (torsoSurf > minBarY) minBarY = torsoSurf;
    }

    // 4. Pelvis / anterior thigh clearance
    if (qx <= hip.x + 2 && qx >= knee.x - 4) {
      const tLeg = clamp((hip.x - qx) / Math.max(8, hip.x - knee.x), 0, 1);
      const thighSurf = lerp(hip.y + 10.6 * massScale, knee.y + 7.2, tLeg) + BAR_RADIUS_CM;
      if (thighSurf > minBarY) minBarY = thighSurf;
    }
  }

  return minBarY;
}

/**
 * Guarantees Deadlift barbell center stays strictly on the anterior (+X) surface
 * of shins, knees, thighs, pelvis, torso, neck, and skull.
 */
function enforceDeadliftBarClearance(
  anthro: Anthropometrics,
  ankle: Point2D,
  knee: Point2D,
  hip: Point2D,
  shoulder: Point2D,
  head: Point2D,
  bar: Point2D
): Point2D {
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const ys = [bar.y - 2.0, bar.y, bar.y + 2.0];
  let frontSurfaceX = -Infinity;

  for (const qy of ys) {
    frontSurfaceX = Math.max(
      frontSurfaceX,
      segmentAnteriorSurfaceX(ankle, knee, 4.4, 6.6, qy),
      segmentAnteriorSurfaceX(knee, hip, 6.6, 8.8, qy),
      segmentAnteriorSurfaceX(hip, shoulder, 9.2 * chestScaleX, 10.2 * chestScaleX, qy),
      segmentAnteriorSurfaceX(shoulder, head, 7.2, 7.8, qy)
    );
    const dyH = qy - head.y;
    if (Math.abs(dyH) < 9.7) {
      frontSurfaceX = Math.max(
        frontSurfaceX,
        head.x + Math.sqrt(Math.max(0, 9.7 * 9.7 - dyH * dyH))
      );
    }
  }

  let out = { ...bar };
  if (Number.isFinite(frontSurfaceX)) {
    out.x = Math.max(out.x, frontSurfaceX + BAR_RADIUS_CM);
  }
  // Extra 2D skull circle protection
  out = pushOutOfCircle(out, head, 12.2, { x: 1, y: 0.35 });
  if (Number.isFinite(frontSurfaceX)) {
    out.x = Math.max(out.x, frontSurfaceX + BAR_RADIUS_CM);
  }
  return out;
}

/**
 * Guarantees Military Press (OHP) barbell stays strictly outside the torso, neck, face/cranium,
 * and thighs: anterior (+X) below head crown, cleanly deflected over crown overhead.
 */
function enforceOhpBarClearance(
  anthro: Anthropometrics,
  ankle: Point2D,
  knee: Point2D,
  hip: Point2D,
  shoulder: Point2D,
  head: Point2D,
  bar: Point2D
): Point2D {
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  let out = { x: bar.x, y: Math.max(hip.y + 8, bar.y) };

  // Below skull crown: bar must remain strictly on the anterior (+X) side of the body wall
  if (out.y < head.y + 10.6) {
    const ys = [out.y - 1.8, out.y, out.y + 1.8];
    let bodyFrontX = -Infinity;
    for (const qy of ys) {
      bodyFrontX = Math.max(
        bodyFrontX,
        segmentAnteriorSurfaceX(ankle, knee, 4.4, 6.4, qy),
        segmentAnteriorSurfaceX(knee, hip, 6.4, 8.8, qy),
        segmentAnteriorSurfaceX(hip, shoulder, 9.2 * chestScaleX, 10.2 * chestScaleX, qy),
        segmentAnteriorSurfaceX(shoulder, head, 7.6, 8.0, qy)
      );
      const dyH = qy - head.y;
      if (Math.abs(dyH) < 9.7) {
        bodyFrontX = Math.max(
          bodyFrontX,
          head.x + Math.sqrt(Math.max(0, 9.7 * 9.7 - dyH * dyH))
        );
      }
    }
    if (Number.isFinite(bodyFrontX)) {
      const minFrontBarX = bodyFrontX + BAR_RADIUS_CM * 0.72;
      if (out.x < minFrontBarX) {
        // If user dragged above chin/nose toward overhead, allow smoothly stepping over crown instead of warping far right
        if (out.y > head.y + 5.5 && Math.abs(out.x - head.x) < 12.2) {
          out = pushOutOfCircle(out, head, 12.2, { x: 0.4, y: 1 });
        } else {
          out.x = minFrontBarX;
        }
      }
    }
  }

  // Always enforce 360-degree capsule non-penetration around head, neck, and upper thorax
  out = pushOutOfCircle(out, head, 12.2, { x: 0.65, y: 0.75 });
  out = pushOutOfSegmentCapsule(out, shoulder, head, 8.2, 8.2, { x: 1, y: 0 });
  out = pushOutOfSegmentCapsule(
    out,
    hip,
    shoulder,
    9.4 * chestScaleX,
    9.8 * chestScaleX,
    { x: 1, y: 0 }
  );
  return out;
}

function clampToCircle(origin: Point2D, target: Point2D, radius: number): Point2D {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-4) {
    return { x: origin.x, y: origin.y + radius };
  }
  const s = radius / len;
  return { x: origin.x + dx * s, y: origin.y + dy * s };
}

function clampToAnnulus(
  origin: Point2D,
  target: Point2D,
  minRadius: number,
  maxRadius: number
): Point2D {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  const len = Math.hypot(dx, dy);
  const minR = Math.min(minRadius, maxRadius);
  if (len < 1e-4) {
    return { x: origin.x, y: origin.y + minR };
  }
  if (len < minR) {
    const s = minR / len;
    return { x: origin.x + dx * s, y: origin.y + dy * s };
  }
  if (len > maxRadius) {
    const s = maxRadius / len;
    return { x: origin.x + dx * s, y: origin.y + dy * s };
  }
  return { x: target.x, y: target.y };
}

function solveTwoLinkPreferHigherY(
  origin: Point2D,
  target: Point2D,
  len1: number,
  len2: number
): Point2D {
  const a = solveTwoLinkIK(origin, target, len1, len2, 1);
  const b = solveTwoLinkIK(origin, target, len1, len2, -1);
  return a.y >= b.y ? a : b;
}

function getArmReachBoundsSag(
  upperArmCm: number,
  forearmEffCm: number,
  shoulderHalf: number,
  handHalf: number
): { minReachSag: number; maxReachSag: number; lateralDelta: number } {
  const lateralDelta = Math.abs(handHalf - shoulderHalf);
  const max3D = upperArmCm + forearmEffCm - 0.2;
  const min3D = Math.abs(upperArmCm - forearmEffCm) + 0.8;
  const maxReachSag = Math.sqrt(Math.max(100, max3D * max3D - lateralDelta * lateralDelta));
  const minReachSag = Math.sqrt(Math.max(9, min3D * min3D - lateralDelta * lateralDelta));
  return { minReachSag, maxReachSag, lateralDelta };
}

function solveExerciseArm(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  shoulder: Point2D,
  wrist: Point2D,
  depthFactor: number,
  customElbowZCm?: number
): { x: number; y: number; z: number; elbowDeg: number } {
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm(exerciseId, anthro, settings);
  const forearmEff = exerciseId === 'bench' ? anthro.forearmCm + 3.0 : anthro.forearmCm;

  if (customElbowZCm !== undefined) {
    const poleX =
      exerciseId === 'squat'
        ? -0.55
        : exerciseId === 'deadlift'
        ? -0.5
        : exerciseId === 'bench'
        ? -0.3
        : 0.35;
    const poleY = exerciseId === 'deadlift' ? -0.1 : -0.9;
    return solveArm3DWithTargetZ(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      forearmEff,
      poleX,
      poleY,
      customElbowZCm
    );
  }

  if (exerciseId === 'squat') {
    return solveArm3D(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      -0.55 - 0.15 * Math.sin(0.42),
      -1.0,
      0.42
    );
  }
  if (exerciseId === 'deadlift') {
    return solveArm3D(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      -0.5,
      -0.1,
      0.35
    );
  }
  if (exerciseId === 'bench') {
    return solveBenchArm3D(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      depthFactor,
      settings.technicalFault
    );
  }
  if (exerciseId === 'ohp') {
    return solveArm3D(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      lerp(0.55, 0.22, depthFactor),
      lerp(-0.9, -0.35, depthFactor),
      lerp(0.24, 0.45, depthFactor)
    );
  }

  // Pull-up: vertical forearms beneath hands
  const gripNorm = clamp((handHalf * 2 - 36) / 48, 0, 1);
  const pullGuess = clamp((shoulder.y - (260 - (anthro.upperArmCm + anthro.forearmCm))) / 50, 0, 1);
  const targetPullElbowZ = Math.max(
    shoulderHalf + 2.5 * pullGuess,
    handHalf + lerp(3.5, -1.0, gripNorm) * Math.min(1, pullGuess * 1.4)
  );
  return solveArm3DWithTargetZ(
    shoulder.x,
    shoulder.y,
    shoulderHalf,
    wrist.x,
    wrist.y,
    handHalf,
    anthro.upperArmCm,
    anthro.forearmCm,
    0.38,
    -1.0,
    targetPullElbowZ
  );
}

function solveCustomElbowPoint(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  shoulder: Point2D,
  wrist: Point2D,
  prevElbow: Point2D,
  prevElbowZ: number | undefined,
  targetSag: Point2D,
  targetZCm?: number
): { elbow: Point2D; customElbowZCm: number; elbowDeg: number } {
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm(exerciseId, anthro, settings);
  const L1 = anthro.upperArmCm;
  const L2 = exerciseId === 'bench' ? anthro.forearmCm + 3.0 : anthro.forearmCm;

  const dx = wrist.x - shoulder.x;
  const dy = wrist.y - shoulder.y;
  const dz = handHalf - shoulderHalf;
  const rawDist = Math.hypot(dx, dy, dz);
  const minD = Math.max(4, Math.abs(L1 - L2) + 0.5);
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

  const mx = shoulder.x + a * ux;
  const my = shoulder.y + a * uy;
  const mz = shoulderHalf + a * uz;

  // Build orthonormal tangent basis (e1, e2) in the circle plane perpendicular to u
  const upx = Math.abs(uy) < 0.9 ? 0 : 1;
  const upy = Math.abs(uy) < 0.9 ? 1 : 0;
  const upz = 0;

  let e1x = uy * upz - uz * upy;
  let e1y = uz * upx - ux * upz;
  let e1z = ux * upy - uy * upx;
  const e1Len = Math.max(1e-6, Math.hypot(e1x, e1y, e1z));
  e1x /= e1Len;
  e1y /= e1Len;
  e1z /= e1Len;

  const e2x = uy * e1z - uz * e1y;
  const e2y = uz * e1x - ux * e1z;
  const e2z = ux * e1y - uy * e1x;

  // Project desired cursor vector into the tangent circle plane
  let vx = targetSag.x - mx;
  let vy = targetSag.y - my;
  const desiredZ =
    targetZCm !== undefined
      ? Math.max(6, Math.abs(targetZCm))
      : prevElbowZ ?? Math.max(handHalf, shoulderHalf + 4);
  let vz = desiredZ - mz;

  if (Math.hypot(vx, vy) < 0.25) {
    vx = prevElbow.x - mx;
    vy = prevElbow.y - my;
  }

  let c1 = vx * e1x + vy * e1y + vz * e1z;
  let c2 = vx * e2x + vy * e2y + vz * e2z;
  let cLen = Math.hypot(c1, c2);
  if (cLen < 1e-4) {
    c1 = -e1y + 0.5 * e1z;
    c2 = -e2y + 0.5 * e2z;
    cLen = Math.max(1e-4, Math.hypot(c1, c2));
  }

  const u1 = c1 / cLen;
  const u2 = c2 / cLen;
  let ex = mx + h * (u1 * e1x + u2 * e2x);
  let ey = my + h * (u1 * e1y + u2 * e2y);
  let ez = mz + h * (u1 * e1z + u2 * e2z);

  const minSafeZ = 5.0;
  const maxSafeZ = shoulderHalf + L1;
  if (ez < minSafeZ || ez > maxSafeZ) {
    const spanZ = Math.hypot(e1z, e2z);
    if (spanZ > 1e-4 && h > 1e-4) {
      const zMinCircle = mz - h * spanZ * 0.9999;
      const zMaxCircle = mz + h * spanZ * 0.9999;
      const validLo = Math.max(minSafeZ, zMinCircle);
      const validHi = Math.min(maxSafeZ, zMaxCircle);
      const clampedEz =
        validLo <= validHi ? clamp(ez, validLo, validHi) : clamp(ez, zMinCircle, zMaxCircle);

      const alpha = Math.atan2(e1z, e2z);
      const sinArg = clamp((clampedEz - mz) / (h * spanZ), -1, 1);
      const phiA = Math.asin(sinArg) - alpha;
      const phiB = Math.PI - Math.asin(sinArg) - alpha;

      const ax = mx + h * (Math.cos(phiA) * e1x + Math.sin(phiA) * e2x);
      const ay = my + h * (Math.cos(phiA) * e1y + Math.sin(phiA) * e2y);
      const az = mz + h * (Math.cos(phiA) * e1z + Math.sin(phiA) * e2z);

      const bx = mx + h * (Math.cos(phiB) * e1x + Math.sin(phiB) * e2x);
      const by = my + h * (Math.cos(phiB) * e1y + Math.sin(phiB) * e2y);
      const bz = mz + h * (Math.cos(phiB) * e1z + Math.sin(phiB) * e2z);

      const distA = Math.hypot(ax - targetSag.x, ay - targetSag.y);
      const distB = Math.hypot(bx - targetSag.x, by - targetSag.y);
      if (distA <= distB) {
        ex = ax;
        ey = ay;
        ez = az;
      } else {
        ex = bx;
        ey = by;
        ez = bz;
      }
    } else {
      ez = clamp(ez, minSafeZ, maxSafeZ);
    }
  }

  return {
    elbow: { x: ex, y: ey },
    customElbowZCm: ez,
    elbowDeg,
  };
}

function computeLiveDepthFactor(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  frame: KinematicFrame,
  elbowDegMeasured?: number
): number {
  const joints = frame.joints;
  const knee = joints.knee ?? { x: joints.hip.x, y: joints.hip.y - anthro.femurCm };
  const ankle = joints.ankle ?? { x: knee.x, y: 8 };
  const kneeDeg = angleDegBetweenPoints(knee, ankle, joints.hip);
  const hipDeg = angleDegBetweenPoints(joints.hip, knee, joints.shoulder);
  const elbowDeg =
    elbowDegMeasured ??
    frame.metrics.elbowAngleDeg ??
    angleDegBetweenPoints(joints.elbow, joints.shoulder, joints.wrist);
  const shDeg =
    frame.metrics.shoulderAngleDeg ??
    angleDegBetweenPoints(joints.shoulder, joints.hip, joints.elbow);

  if (exerciseId === 'squat') {
    return clamp(Math.max((170 - kneeDeg) / 96, (170 - hipDeg) / 108), 0, 1);
  }
  if (exerciseId === 'deadlift') {
    const standingBarEst = Math.max(
      52,
      8 + anthro.tibiaCm + anthro.femurCm + anthro.torsoCm - (anthro.upperArmCm + anthro.forearmCm)
    );
    const barFloorCm = settings.deadliftPlateRadiusCm || 22.5;
    const liftFrac = clamp(
      (frame.barPosition.y - barFloorCm) / Math.max(20, standingBarEst - barFloorCm),
      0,
      1
    );
    return 1 - liftFrac;
  }
  if (exerciseId === 'bench') {
    return clamp((168 - elbowDeg) / 92, 0, 1);
  }
  if (exerciseId === 'ohp') {
    return clamp((elbowDeg - 26) / 142, 0, 1);
  }
  const shEx = clamp((172 - shDeg) / 135, 0, 1);
  const elFl = clamp((172 - elbowDeg) / 138, 0, 1);
  return Math.max(shEx, elFl);
}

function buildInteractiveTelemetry(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  joints: KinematicFrame['joints'],
  barPosition: Point2D,
  progress: number,
  elbowDegMeasured: number,
  elbowZCm: number
): KinematicFrame {
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm(exerciseId, anthro, settings);
  const lateralDelta = Math.abs(handHalf - shoulderHalf);

  const ankle = joints.ankle!;
  const knee = joints.knee!;
  const { hip, shoulder, elbow, wrist, head } = joints;

  const torsoLeanDeg =
    exerciseId === 'pullup'
      ? Math.atan2(hip.x - shoulder.x, Math.max(1e-3, shoulder.y - hip.y)) * RAD_TO_DEG
      : exerciseId === 'ohp'
      ? Math.atan2(hip.x - shoulder.x, Math.max(1e-3, shoulder.y - hip.y)) * RAD_TO_DEG
      : Math.abs(Math.atan2(shoulder.x - hip.x, shoulder.y - hip.y) * RAD_TO_DEG);

  const kneeAngle = angleDegBetweenPoints(knee, ankle, hip);
  const hipAngle = angleDegBetweenPoints(hip, knee, shoulder);
  const shinFloorRef: Point2D = { x: ankle.x + 15, y: ankle.y };
  const ankleAngle = 90 - angleDegBetweenPoints(ankle, knee, shinFloorRef);

  // True 3D shoulder humerothoracic angle
  const hx3 = hip.x - shoulder.x;
  const hy3 = hip.y - shoulder.y;
  const hLen3 = Math.max(1e-4, Math.hypot(hx3, hy3));
  const ex3 = elbow.x - shoulder.x;
  const ey3 = elbow.y - shoulder.y;
  const ez3 = elbowZCm - shoulderHalf;
  const eLen3 = Math.max(1e-4, Math.hypot(ex3, ey3, ez3));
  const shoulderFlexDeg =
    Math.acos(clamp((hx3 * ex3 + hy3 * ey3) / (hLen3 * eLen3), -1, 1)) * RAD_TO_DEG;

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const addedLoadPos = exerciseId === 'pullup' ? hip : barPosition;
  const effectiveBarLoadKg =
    exerciseId === 'pullup' ? clamp(settings.pullupAddedKg || 0, 0, 80) : barLoadKg;
  const com = computeSystemCoM(bodyCoM, bwKg, addedLoadPos, effectiveBarLoadKg);

  let angles: JointAngle[] = [];
  let torques: JointTorque[] = [];
  let hipMomentArmCm: number | undefined;
  let kneeMomentArmCm: number | undefined;
  let shoulderMomentArmCm: number | undefined;
  let elbowMomentArmCm: number | undefined;

  if (exerciseId === 'squat' || exerciseId === 'deadlift') {
    angles =
      exerciseId === 'squat'
        ? [
            makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
            makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
            makeAngleArc(
              'ankle',
              'Caviglia (Dorsiflessione)',
              ankle,
              knee,
              { x: ankle.x, y: ankle.y + 20 },
              '#D97706'
            ),
          ]
        : [
            makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
            makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
          ];

    hipMomentArmCm = Math.abs(barPosition.x - hip.x);
    kneeMomentArmCm = Math.abs(knee.x - barPosition.x);
    const l5x = lerp(hip.x, shoulder.x, 0.16);
    const lumbarMomentArmCm = Math.abs(barPosition.x - l5x);

    torques =
      exerciseId === 'squat'
        ? [
            {
              id: 'hip',
              label: 'Anca (Estensori)',
              torqueNm: ((barLoadKg + 0.55 * bwKg) * 9.81 * hipMomentArmCm) / 100,
              momentArmCm: hipMomentArmCm,
              color: '#059669',
            },
            {
              id: 'knee',
              label: 'Ginocchio (Quadricipiti)',
              torqueNm: ((barLoadKg + 0.76 * bwKg) * 9.81 * kneeMomentArmCm) / 100,
              momentArmCm: kneeMomentArmCm,
              color: '#2563EB',
            },
            {
              id: 'lumbar',
              label: 'Lombare L5/S1',
              torqueNm: ((barLoadKg + 0.5 * bwKg) * 9.81 * lumbarMomentArmCm) / 100,
              momentArmCm: lumbarMomentArmCm,
              color: '#D97706',
            },
          ]
        : [
            {
              id: 'hip',
              label: 'Anca (Estensori)',
              torqueNm: ((barLoadKg + 0.55 * bwKg) * 9.81 * hipMomentArmCm) / 100,
              momentArmCm: hipMomentArmCm,
              color: '#059669',
            },
            {
              id: 'lumbar',
              label: 'Lombare L5/S1',
              torqueNm: ((barLoadKg + 0.5 * bwKg) * 9.81 * lumbarMomentArmCm) / 100,
              momentArmCm: lumbarMomentArmCm,
              color: '#D97706',
            },
            {
              id: 'knee',
              label: 'Ginocchio',
              torqueNm: ((barLoadKg + 0.72 * bwKg) * 9.81 * kneeMomentArmCm) / 100,
              momentArmCm: kneeMomentArmCm,
              color: '#2563EB',
            },
          ];
  } else if (exerciseId === 'bench') {
    const shOverlay = makeAngleArc(
      'shoulder',
      'Spalla (Omero-Tronco)',
      shoulder,
      hip,
      elbow,
      '#059669'
    );
    shOverlay.degrees = shoulderFlexDeg;
    angles = [
      makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
      shOverlay,
    ];
    const effLat = Math.max(0, elbowZCm - shoulderHalf);
    shoulderMomentArmCm = Math.hypot(Math.abs(shoulder.x - barPosition.x), effLat * 0.42);
    elbowMomentArmCm =
      Math.abs(barPosition.x - elbow.x) * 0.82 +
      (anthro.forearmCm * 0.2 + lateralDelta * 0.25) *
        Math.sin(clamp(180 - elbowDegMeasured, 0, 150) * DEG_TO_RAD);

    torques = [
      {
        id: 'shoulder',
        label: 'Spalla (Flessione / Add.)',
        torqueNm: (barLoadKg * 9.81 * shoulderMomentArmCm) / 100,
        momentArmCm: shoulderMomentArmCm,
        color: '#059669',
      },
      {
        id: 'elbow',
        label: 'Gomito (Tricipiti)',
        torqueNm: (barLoadKg * 9.81 * elbowMomentArmCm) / 100,
        momentArmCm: elbowMomentArmCm,
        color: '#2563EB',
      },
    ];
  } else if (exerciseId === 'ohp') {
    angles = [
      makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
      makeAngleArc('shoulder', 'Spalla', shoulder, hip, elbow, '#059669'),
    ];
    shoulderMomentArmCm = Math.hypot(Math.abs(barPosition.x - shoulder.x), lateralDelta * 0.25);
    elbowMomentArmCm =
      Math.abs(barPosition.x - elbow.x) * 0.65 +
      (anthro.forearmCm * 0.16 + lateralDelta * 0.2) *
        Math.sin(clamp(180 - elbowDegMeasured, 0, 150) * DEG_TO_RAD);

    torques = [
      {
        id: 'shoulder',
        label: 'Spalla (Deltoide Ant.)',
        torqueNm: (barLoadKg * 9.81 * shoulderMomentArmCm) / 100,
        momentArmCm: shoulderMomentArmCm,
        color: '#059669',
      },
      {
        id: 'elbow',
        label: 'Gomito (Tricipiti)',
        torqueNm: (barLoadKg * 9.81 * elbowMomentArmCm) / 100,
        momentArmCm: elbowMomentArmCm,
        color: '#2563EB',
      },
    ];
  } else {
    // Pull-up
    const shOverlay = makeAngleArc(
      'shoulder',
      'Spalla (Chiusura Omero-Busto)',
      shoulder,
      hip,
      elbow,
      '#059669'
    );
    shOverlay.degrees = shoulderFlexDeg;
    angles = [
      shOverlay,
      makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
    ];
    const liftedMassKg = (bwKg + clamp(settings.pullupAddedKg || 0, 0, 80)) * 0.94;
    shoulderMomentArmCm = Math.hypot(
      Math.abs(elbow.x - shoulder.x),
      Math.abs(elbowZCm - shoulderHalf) * 0.72 * Math.sin(clamp(shoulderFlexDeg, 0, 180) * DEG_TO_RAD)
    );
    elbowMomentArmCm =
      Math.hypot(Math.abs(wrist.x - elbow.x), Math.abs(handHalf - elbowZCm) * 0.5) +
      anthro.forearmCm * 0.14 * Math.sin(clamp(180 - elbowDegMeasured, 0, 160) * DEG_TO_RAD);

    torques = [
      {
        id: 'shoulder',
        label: 'Spalla (Gran Dorsale)',
        torqueNm: (liftedMassKg * 9.81 * shoulderMomentArmCm) / 100,
        momentArmCm: shoulderMomentArmCm,
        color: '#059669',
      },
      {
        id: 'elbow',
        label: 'Gomito (Flessori)',
        torqueNm: (liftedMassKg * 9.81 * elbowMomentArmCm) / 100,
        momentArmCm: elbowMomentArmCm,
        color: '#2563EB',
      },
    ];
  }

  let depthFactor = cycleToDepth(progress);
  if (exerciseId === 'squat') {
    depthFactor = clamp(Math.max((170 - kneeAngle) / 96, (170 - hipAngle) / 108), 0, 1);
  } else if (exerciseId === 'deadlift') {
    const standingBarEst = Math.max(
      52,
      8 + anthro.tibiaCm + anthro.femurCm + anthro.torsoCm - (anthro.upperArmCm + anthro.forearmCm)
    );
    const barFloorCm = settings.deadliftPlateRadiusCm || 22.5;
    const liftFrac = clamp(
      (barPosition.y - barFloorCm) / Math.max(20, standingBarEst - barFloorCm),
      0,
      1
    );
    depthFactor = 1 - liftFrac;
  } else if (exerciseId === 'bench') {
    depthFactor = clamp((168 - elbowDegMeasured) / 92, 0, 1);
  } else if (exerciseId === 'ohp') {
    depthFactor = clamp((elbowDegMeasured - 26) / 142, 0, 1);
  } else {
    const shEx = clamp((172 - shoulderFlexDeg) / 135, 0, 1);
    const elFl = clamp((172 - elbowDegMeasured) / 138, 0, 1);
    depthFactor = Math.max(shEx, elFl);
  }
  const comp = computeBilateralCompensation(exerciseId, settings, depthFactor);

  // Evaluate mobility constraints and bilateral compensations during interactive pose drag
  let lumbarCurveOffsetCm = 0;
  let ankleDeficit = false;
  let shoulderMobDeficit = 0;

  if (exerciseId === 'bench') {
    lumbarCurveOffsetCm = -getBenchChestAnchor(anthro, settings).spineArchCm;
    const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
    shoulderMobDeficit = Math.max(0, 165 - shMobDeg) * depthFactor;
  } else if (exerciseId === 'squat') {
    const hipMobLimitDeg = clamp(settings.hipMobilityDeg ?? 125, 85, 135);
    const hipFlexionDemandDeg = 180 - hipAngle - 24;
    const hipDef = Math.max(0, hipFlexionDemandDeg - hipMobLimitDeg);
    const mobButtWink = hipDef > 2.5 ? clamp(hipDef / 20, 0, 0.95) : 0;
    lumbarCurveOffsetCm = mobButtWink * 9.5;
    const { effectiveAnkleDeg } = getSquatDorsiflexionLimits(settings);
    const hitAnkleCap = Math.abs(ankleAngle) >= effectiveAnkleDeg - 1.0 && depthFactor > 0.25;
    ankleDeficit = Math.max(comp.leftHeelLiftCm, comp.rightHeelLiftCm) > 0.45 || hitAnkleCap;
  } else if (exerciseId === 'deadlift') {
    const hipMobLimitDeg = clamp(settings.hipMobilityDeg ?? 125, 85, 135);
    const hipFlexionDemandDeg = 180 - hipAngle - 18;
    const hipDef = Math.max(0, hipFlexionDemandDeg - hipMobLimitDeg);
    const mobRound = hipDef > 2.5 ? clamp(hipDef / 20, 0, 0.92) : 0;
    lumbarCurveOffsetCm = mobRound * 10.5;
  } else if (exerciseId === 'ohp') {
    const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
    const overheadDef = Math.max(0, 174 - shMobDeg) * smoothstep(0.32, 1.0, depthFactor);
    shoulderMobDeficit = overheadDef;
    lumbarCurveOffsetCm = overheadDef > 2 ? -clamp(overheadDef * 0.3, 0, 8.2) : 0;
  } else {
    const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
    shoulderMobDeficit = Math.max(0, 170 - shMobDeg) * (1 - depthFactor * 0.7);
  }

  let jointStress: JointStressAlert | null = null;
  if (exerciseId !== 'bench' && Math.abs(com.x) > 8.5) {
    const absDrift = Math.abs(com.x);
    jointStress = {
      jointLabel: exerciseId === 'pullup' ? 'Pendolo Baricentrico' : 'Equilibrio sul Mesopiede',
      faultLabel: absDrift > 12.5 ? 'Baricentro Fuori Asse' : 'Deriva del Baricentro',
      level: absDrift > 12.5 ? 'high' : 'caution',
      stressDeltaLabel: `CoM ${com.x >= 0 ? '+' : ''}${com.x.toFixed(1)} cm`,
      note:
        exerciseId === 'pullup'
          ? 'Il baricentro è spostato rispetto alla verticale della sbarra: genera momento pendolare sul corpo.'
          : 'Il baricentro esce dal centro del piede: rischio di perdita di equilibrio e aumento della coppia correttiva.',
    };
  } else if (exerciseId === 'bench' && shoulderFlexDeg > 80) {
    jointStress = {
      jointLabel: 'Spalla Anteriore (Cuffia)',
      faultLabel: `Abduzione Omerale ${shoulderFlexDeg.toFixed(0)}°`,
      level: shoulderFlexDeg > 87 ? 'high' : 'caution',
      stressDeltaLabel: 'Impingement Elevato',
      note: 'Gomiti troppo aperti rispetto al busto: riduci l’angolo portando il bilanciere verso lo sterno inferiore.',
    };
  } else if (
    exerciseId === 'squat' &&
    (Math.abs(settings.ankleAsymmetryDeg ?? 0) >= 4 || ankleDeficit)
  ) {
    const asym = settings.ankleAsymmetryDeg ?? 0;
    const { effectiveAnkleDeg } = getSquatDorsiflexionLimits(settings);
    const hasHeelLiftComp = Math.max(comp.leftHeelLiftCm, comp.rightHeelLiftCm) > 0.45;
    jointStress = {
      jointLabel: 'Caviglia & Simmetria Pelvica',
      faultLabel:
        Math.abs(asym) >= 4
          ? 'Asimmetria Caviglia DX/SX'
          : hasHeelLiftComp
          ? `Caviglia Rigida (${settings.ankleMobilityDeg}°)`
          : 'Limite Dorsiflessione Caviglia',
      level: Math.abs(asym) >= 8 || comp.leftHeelLiftCm > 2.2 ? 'high' : 'caution',
      stressDeltaLabel:
        Math.abs(asym) >= 4
          ? `Shift ${Math.abs(comp.pelvisShiftZCm).toFixed(1)} cm`
          : hasHeelLiftComp
          ? `Tallone +${Math.max(comp.leftHeelLiftCm, comp.rightHeelLiftCm).toFixed(1)} cm`
          : `Caviglia ${Math.abs(ankleAngle).toFixed(0)}° / max ${effectiveAnkleDeg.toFixed(0)}°`,
      note:
        comp.compensationSummary ??
        'Dorsiflessione al limite della mobilità impostata: oltre questo angolo il tallone tende ad alzarsi o il bacino arretra.',
    };
  } else if ((exerciseId === 'squat' || exerciseId === 'deadlift') && lumbarCurveOffsetCm > 2.4) {
    jointStress = {
      jointLabel: 'Anca & Lombare L5/S1',
      faultLabel: `Compenso Mobilità Anca (${Math.round(settings.hipMobilityDeg ?? 125)}°)`,
      level: lumbarCurveOffsetCm > 5 ? 'high' : 'caution',
      stressDeltaLabel: 'Retroversione / Cifosi L5',
      note: 'La flessione d’anca supera la mobilità articolare disponibile: il tratto lombare compensa in flessione.',
    };
  } else if ((exerciseId === 'squat' || exerciseId === 'deadlift') && hipAngle < 32) {
    jointStress = {
      jointLabel: 'Anca & Lombare L5/S1',
      faultLabel: 'Chiusura Anca Estrema',
      level: 'caution',
      stressDeltaLabel: `Angolo Anca ${hipAngle.toFixed(0)}°`,
      note: 'Chiusura molto stretta tra coscia e busto: elevato momento di taglio su anca e tratto lombare.',
    };
  } else if (
    (exerciseId === 'ohp' && shoulderMobDeficit > 4.5) ||
    (exerciseId === 'bench' && shoulderMobDeficit > 5) ||
    (exerciseId === 'pullup' && shoulderMobDeficit > 6)
  ) {
    jointStress = {
      jointLabel: 'Spalla & Rachide',
      faultLabel: `Mobilità Spalla Ridotta (${Math.round(settings.shoulderMobilityDeg ?? 180)}°)`,
      level: shoulderMobDeficit > 12 ? 'high' : 'caution',
      stressDeltaLabel:
        exerciseId === 'ohp' ? `Iperlordosi +${Math.round(shoulderMobDeficit * 1.9)}%` : 'Compenso Scapolare',
      note: 'Mobilità in elevazione limitata: possibili compensi lombari o anteriorizzazione della spalla.',
    };
  } else if (comp.compensationSummary) {
    jointStress = {
      jointLabel: 'Simmetria & Stabilità',
      faultLabel: 'Compenso Asimmetrico',
      level:
        Math.abs(settings.unilateralBiasPct ?? 0) >= 16 ||
        Math.abs(settings.ankleAsymmetryDeg ?? 0) >= 8
          ? 'high'
          : 'caution',
      stressDeltaLabel: `Shift ${Math.abs(comp.pelvisShiftZCm).toFixed(1)} cm`,
      note: comp.compensationSummary,
    };
  }

  return {
    progress,
    isCustomPose: true,
    phaseLabel: `Posa Manuale · CoM ${com.x >= 0 ? '+' : ''}${com.x.toFixed(1)} cm`,
    barPosition: exerciseId === 'pullup' ? { x: shoulder.x, y: shoulder.y } : barPosition,
    com,
    lumbarCurveOffsetCm,
    jointStress,
    compensation: comp,
    joints: {
      ...joints,
      ankle,
      knee,
    },
    angles,
    torques,
    metrics: {
      barHeightCm: exerciseId === 'pullup' ? shoulder.y : barPosition.y,
      torsoLeanDeg,
      kneeAngleDeg: kneeAngle,
      hipAngleDeg: hipAngle,
      ankleAngleDeg: Math.abs(ankleAngle),
      elbowAngleDeg: elbowDegMeasured,
      shoulderAngleDeg: shoulderFlexDeg,
      hipMomentArmCm,
      kneeMomentArmCm,
      shoulderMomentArmCm,
      elbowMomentArmCm,
    },
  };
}

/**
 * Re-evaluates torques, CoM, and clinical alerts when external load or grip/stance changes
 * while keeping the user's manually dragged body joints intact.
 */
export function refreshInteractivePoseMetrics(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  poseState: InteractivePoseState
): KinematicFrame {
  const f = poseState.frame;
  const depthFactor = computeLiveDepthFactor(exerciseId, anthro, settings, f);
  let joints = { ...f.joints };
  let barPos = exerciseId === 'pullup' ? { x: joints.shoulder.x, y: joints.shoulder.y } : { ...f.barPosition };

  if (exerciseId === 'squat' && joints.ankle && joints.knee) {
    const { maxShinAngleRad, minShinAngleRad, heelLiftCm } = getSquatDorsiflexionLimits(settings);
    const comp = computeBilateralCompensation('squat', settings, depthFactor);
    const symCompHeelLift = Math.min(comp.leftHeelLiftCm, comp.rightHeelLiftCm);
    const effectiveVisualHeelLift = heelLiftCm + symCompHeelLift;
    const targetAnkleY = 8 + effectiveVisualHeelLift * 0.65;
    const prevAnkleY = joints.ankle.y;
    const curShinAngle = Math.atan2(
      joints.knee.x - joints.ankle.x,
      Math.max(1e-3, joints.knee.y - joints.ankle.y)
    );
    const legs = computeLowerBodyLateralZ('squat', anthro, settings, depthFactor);
    const tibiaErr = Math.abs(Math.hypot(joints.knee.x - joints.ankle.x, joints.knee.y - joints.ankle.y) - legs.effTibia);
    const femurErr = Math.abs(Math.hypot(joints.hip.x - joints.knee.x, joints.hip.y - joints.knee.y) - legs.effFemur);

    const minSquatBalX = (joints.footHeel?.x ?? joints.ankle.x - 5) - 0.5;
    const maxSquatBalX = (joints.footToe?.x ?? joints.ankle.x + 15) - 0.5;
    const minHipDeg = computeMinHipClearanceDeg(
      anthro,
      legs.stanceHalf * 2,
      settings.footAngleDeg,
      settings.technicalFault === 'knee_valgus',
      false
    );
    const curHipDeg = angleDegBetweenPoints(joints.hip, joints.knee, joints.shoulder);

    if (
      curShinAngle > maxShinAngleRad + 0.005 ||
      curShinAngle < minShinAngleRad - 0.005 ||
      Math.abs(targetAnkleY - prevAnkleY) > 0.05 ||
      tibiaErr > 0.35 ||
      femurErr > 0.35 ||
      f.com.x < minSquatBalX - 0.1 ||
      f.com.x > maxSquatBalX + 0.1 ||
      curHipDeg < minHipDeg - 0.8
    ) {
      // Re-solve via squat drag pipeline around current hip so shin/ankle mobility, heel lift, hip clearance, and CoM stay synced
      const updatedState = solveInteractiveDrag(
        exerciseId,
        anthro,
        settings,
        {
          ...poseState,
          frame: {
            ...f,
            joints: {
              ...joints,
              ankle: { x: joints.ankle.x, y: targetAnkleY },
              footHeel: { x: joints.footHeel?.x ?? -9.5, y: effectiveVisualHeelLift },
              footToe: { x: joints.footToe?.x ?? 14.0, y: 0 },
            },
          },
        },
        f.progress,
        'hip',
        joints.hip
      );
      return updatedState.frame;
    }
  } else if (
    (exerciseId === 'deadlift' || exerciseId === 'bench' || exerciseId === 'ohp') &&
    joints.ankle &&
    joints.knee
  ) {
    const legs = computeLowerBodyLateralZ(exerciseId, anthro, settings, depthFactor);
    const tibiaErr = Math.abs(
      Math.hypot(joints.knee.x - joints.ankle.x, joints.knee.y - joints.ankle.y) - legs.effTibia
    );
    const femurErr = Math.abs(
      Math.hypot(joints.hip.x - joints.knee.x, joints.hip.y - joints.knee.y) - legs.effFemur
    );
    if (tibiaErr > 0.35 || femurErr > 0.35) {
      const updatedState = solveInteractiveDrag(
        exerciseId,
        anthro,
        settings,
        poseState,
        f.progress,
        'hip',
        joints.hip
      );
      return updatedState.frame;
    }
  }

  // Clamp wrist/shoulder to exact sagittal 3D arm reach when grip width or anthropometry changes
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm(exerciseId, anthro, settings);
  const forearmEff = exerciseId === 'bench' ? anthro.forearmCm + 3.0 : anthro.forearmCm;
  const { minReachSag, maxReachSag } = getArmReachBoundsSag(
    anthro.upperArmCm,
    forearmEff,
    shoulderHalf,
    handHalf
  );
  if (exerciseId === 'pullup') {
    const clampedSh = clampToAnnulus(joints.wrist, joints.shoulder, minReachSag, maxReachSag);
    if (Math.hypot(clampedSh.x - joints.shoulder.x, clampedSh.y - joints.shoulder.y) > 0.05) {
      const dx = clampedSh.x - joints.shoulder.x;
      const dy = clampedSh.y - joints.shoulder.y;
      joints = {
        ...joints,
        shoulder: clampedSh,
        hip: { x: joints.hip.x + dx, y: joints.hip.y + dy },
        head: { x: joints.head.x + dx, y: joints.head.y + dy },
        knee: joints.knee ? { x: joints.knee.x + dx, y: joints.knee.y + dy } : joints.knee,
        ankle: joints.ankle ? { x: joints.ankle.x + dx, y: joints.ankle.y + dy } : joints.ankle,
        footHeel: joints.footHeel ? { x: joints.footHeel.x + dx, y: joints.footHeel.y + dy } : joints.footHeel,
        footToe: joints.footToe ? { x: joints.footToe.x + dx, y: joints.footToe.y + dy } : joints.footToe,
      };
    }
  } else {
    const clampedWrist = clampToAnnulus(joints.shoulder, joints.wrist, minReachSag, maxReachSag);
    if (Math.hypot(clampedWrist.x - joints.wrist.x, clampedWrist.y - joints.wrist.y) > 0.05) {
      joints = { ...joints, wrist: clampedWrist };
    }
  }

  const elbowSolved = solveExerciseArm(
    exerciseId,
    anthro,
    settings,
    joints.shoulder,
    joints.wrist,
    depthFactor,
    poseState.customElbowZCm
  );
  joints = { ...joints, elbow: { x: elbowSolved.x, y: elbowSolved.y } };
  barPos = exerciseId === 'pullup' ? { x: joints.shoulder.x, y: joints.shoulder.y } : joints.wrist;
  return buildInteractiveTelemetry(
    exerciseId,
    anthro,
    settings,
    joints,
    barPos,
    f.progress,
    elbowSolved.elbowDeg,
    elbowSolved.z
  );
}

/**
 * Direct Anatomical Drag-and-Drop Constrained Inverse Kinematics Reconstructor.
 * Moves the requested joint/barbell toward (targetSagCm, targetZCm) while strictly
 * conserving rigid anthropometric bone lengths (tibia, femur, torso, upperArm, forearm)
 * and physical anchors (planted feet, bench support, fixed pull-up bar).
 */
export function solveInteractiveDrag(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  currentPose: InteractivePoseState | null,
  fallbackProgress: number,
  jointId: DraggableJointId,
  targetSagCm: Point2D,
  targetZCm?: number
): InteractivePoseState {
  const baseFrame =
    currentPose?.frame ?? solveExerciseFrame(exerciseId, anthro, settings, fallbackProgress);
  const depthFactor = currentPose
    ? computeLiveDepthFactor(exerciseId, anthro, settings, baseFrame)
    : cycleToDepth(baseFrame.progress);
  const legs = computeLowerBodyLateralZ(exerciseId, anthro, settings, depthFactor);
  const effTibia = legs.effTibia;
  const effFemur = legs.effFemur;

  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm(exerciseId, anthro, settings);
  const forearmEff = exerciseId === 'bench' ? anthro.forearmCm + 3.0 : anthro.forearmCm;
  const { minReachSag, maxReachSag } = getArmReachBoundsSag(
    anthro.upperArmCm,
    forearmEff,
    shoulderHalf,
    handHalf
  );

  const prevJoints = baseFrame.joints;
  let ankle: Point2D = { ...(prevJoints.ankle ?? { x: -4.8, y: 8 }) };
  let knee: Point2D = { ...(prevJoints.knee ?? { x: ankle.x, y: ankle.y + effTibia }) };
  let hip: Point2D = { ...prevJoints.hip };
  let shoulder: Point2D = { ...prevJoints.shoulder };
  let elbow: Point2D = { ...prevJoints.elbow };
  let wrist: Point2D = { ...prevJoints.wrist };
  let head: Point2D = { ...prevJoints.head };
  let barPosition: Point2D = { ...baseFrame.barPosition };
  let footHeel = prevJoints.footHeel ? { ...prevJoints.footHeel } : undefined;
  let footToe = prevJoints.footToe ? { ...prevJoints.footToe } : undefined;

  let customElbowZCm = currentPose?.customElbowZCm;
  let manualLegsLock = currentPose?.manualLegsLock ?? false;
  let measuredElbowDeg = baseFrame.metrics.elbowAngleDeg ?? 160;
  let solvedElbowZ =
    customElbowZCm ??
    solveExerciseArm(exerciseId, anthro, settings, shoulder, wrist, depthFactor).z;

  const updateHeadFromTorso = (sh: Point2D, hp: Point2D) => {
    if (exerciseId === 'bench') {
      const anchor = getBenchChestAnchor(anthro, settings);
      const neckLen = 15.5;
      const minHeadY = anchor.benchHeightCm + 9.2;
      const rawHead = { x: sh.x + 15, y: Math.max(minHeadY, sh.y - 3.5) };
      head = clampToCircle(sh, rawHead, neckLen);
      if (head.y < minHeadY) {
        const dy = clamp(minHeadY - sh.y, -neckLen + 0.5, neckLen - 0.5);
        const dx = Math.sqrt(Math.max(0, neckLen * neckLen - dy * dy));
        head = { x: sh.x + dx, y: sh.y + dy };
      }
      return;
    }
    const leanRad = Math.atan2(sh.x - hp.x, Math.max(1e-3, sh.y - hp.y));
    const headDist = 15.5;
    const headTilt = clamp(leanRad * 0.55, -0.44, 0.72);
    head = {
      x: sh.x + headDist * Math.sin(headTilt),
      y: sh.y + headDist * Math.cos(headTilt),
    };
    if (exerciseId === 'pullup') {
      const pullBar: Point2D = { x: 0, y: 260 };
      const dyHB = head.y - pullBar.y;
      const minClear = 11.4;
      if (Math.abs(dyHB) < minClear) {
        const maxSafeX = -Math.sqrt(minClear * minClear - dyHB * dyHB);
        if (head.x > maxSafeX) {
          head = clampToCircle(sh, { x: maxSafeX, y: head.y }, headDist);
          head = pushOutOfCircle(head, pullBar, minClear, { x: -1, y: -0.25 });
          head = clampToCircle(sh, head, headDist);
        }
      }
    }
  };

  // Dragging HEAD directly rotates cervical vector around shoulder while keeping skull clear of equipment
  if (jointId === 'head') {
    const neckLen = clamp(
      Math.hypot(prevJoints.head.x - shoulder.x, prevJoints.head.y - shoulder.y),
      14,
      16.5
    );
    let desired = clampToCircle(shoulder, targetSagCm, neckLen);
    if (exerciseId === 'bench') {
      const anchor = getBenchChestAnchor(anthro, settings);
      desired.x = Math.max(shoulder.x + 6, desired.x);
      desired.y = Math.max(anchor.benchHeightCm + 8.5, desired.y);
      desired = pushOutOfCircle(desired, barPosition, 12.2, { x: 1, y: -1 });
      desired = clampToCircle(shoulder, desired, neckLen);
      desired = pushOutOfCircle(desired, barPosition, 12.2, { x: 1, y: -1 });
      desired.y = Math.max(anchor.benchHeightCm + 8.5, desired.y);
      desired = clampToCircle(shoulder, desired, neckLen);
    } else {
      // Enforce realistic cervical ROM (±38° around torso axis) so neck never folds into chest or snaps backward
      const tx = shoulder.x - hip.x;
      const ty = shoulder.y - hip.y;
      const torsoBearing = Math.atan2(tx, Math.max(1e-3, ty));
      const headBearing = Math.atan2(desired.x - shoulder.x, desired.y - shoulder.y);
      let relNeck = headBearing - torsoBearing;
      while (relNeck > Math.PI) relNeck -= Math.PI * 2;
      while (relNeck < -Math.PI) relNeck += Math.PI * 2;
      const clampedNeck = clamp(relNeck, -38 * DEG_TO_RAD, 38 * DEG_TO_RAD);
      const safeBearing = torsoBearing + clampedNeck;
      desired = {
        x: shoulder.x + neckLen * Math.sin(safeBearing),
        y: Math.max(shoulder.y + 8.5, shoulder.y + neckLen * Math.cos(safeBearing)),
      };
      desired = clampToCircle(shoulder, desired, neckLen);

      if (exerciseId === 'pullup') {
        const pullBar: Point2D = { x: 0, y: 260 };
        for (let p = 0; p < 5; p++) {
          desired = pushOutOfCircle(desired, pullBar, 11.4, { x: -1, y: -0.2 });
          const nc = closestPointOnSegment(pullBar, shoulder, desired);
          if (nc.dist < 8.2) {
            const awayX = nc.closest.x <= pullBar.x ? -1 : 1;
            const nx = nc.dist > 1e-4 ? (nc.closest.x - pullBar.x) / nc.dist : awayX;
            const ny = nc.dist > 1e-4 ? (nc.closest.y - pullBar.y) / nc.dist : -0.3;
            const push = (8.25 - nc.dist) * 1.25;
            desired = { x: desired.x + nx * push, y: desired.y + ny * push };
          }
          desired = clampToCircle(shoulder, desired, neckLen);
        }
        desired.y = Math.max(shoulder.y + 7.5, desired.y);
        desired = clampToCircle(shoulder, desired, neckLen);
      } else {
        const fallback = exerciseId === 'squat' ? { x: 1, y: 0.4 } : { x: -1, y: 0.4 };
        desired = pushOutOfCircle(desired, barPosition, 12.2, fallback);
        desired = clampToCircle(shoulder, desired, neckLen);
      }
    }
    head = desired;
    const armSolved = solveExerciseArm(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      depthFactor,
      customElbowZCm
    );
    elbow = { x: armSolved.x, y: armSolved.y };
    measuredElbowDeg = armSolved.elbowDeg;
    solvedElbowZ = armSolved.z;
  } else if (jointId === 'ankle' && exerciseId !== 'pullup') {
    const armSolved = solveExerciseArm(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      depthFactor,
      customElbowZCm
    );
    elbow = { x: armSolved.x, y: armSolved.y };
    measuredElbowDeg = armSolved.elbowDeg;
    solvedElbowZ = armSolved.z;
  } else if (jointId === 'elbow') {
    const res = solveCustomElbowPoint(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      elbow,
      customElbowZCm ?? solvedElbowZ,
      targetSagCm,
      targetZCm
    );
    elbow = res.elbow;
    customElbowZCm = res.customElbowZCm;
    measuredElbowDeg = res.elbowDeg;
    solvedElbowZ = res.customElbowZCm;
  } else if (exerciseId === 'squat') {
    const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
    const barTorsoRatio = settings.squatBarPos === 'high' ? 0.96 : 0.84;
    const effectiveTorso = anthro.torsoCm * barTorsoRatio;
    const barBackOffset =
      (settings.squatBarPos === 'high' ? 9.6 : 10.8) * chestScaleX + BAR_RADIUS_CM;
    const barArmR = Math.hypot(effectiveTorso, barBackOffset);
    const barArmPhi = Math.atan2(barBackOffset, effectiveTorso);
    const minHipDeg = computeMinHipClearanceDeg(
      anthro,
      legs.stanceHalf * 2,
      settings.footAngleDeg,
      settings.technicalFault === 'knee_valgus',
      false
    );

    const clampSquatThetaForThigh = (hp: Point2D, kn: Point2D, desiredTheta: number): number => {
      // Standing squat forward torso lean: 0° upright .. 62° steep low-bar/good-morning (never backward hyperextension)
      let th = clamp(desiredTheta, 0.0, 1.08);
      const testSh: Point2D = {
        x: hp.x + anthro.torsoCm * Math.sin(th),
        y: hp.y + anthro.torsoCm * Math.cos(th),
      };
      const curHipDeg = angleDegBetweenPoints(hp, kn, testSh);
      if (curHipDeg < minHipDeg) {
        const thighVecX = kn.x - hp.x;
        const thighVecY = kn.y - hp.y;
        const thighBearing = Math.atan2(thighVecX, thighVecY); // toward knee (+X, usually ~+100..+140 deg)
        const maxTorsoTheta = thighBearing - minHipDeg * DEG_TO_RAD;
        th = clamp(Math.min(th, maxTorsoTheta), 0.0, 1.08);
      }
      return th;
    };

    const applySquatTorso = (hp: Point2D, kn: Point2D, thetaRad: number) => {
      const th = clampSquatThetaForThigh(hp, kn, thetaRad);
      shoulder = {
        x: hp.x + anthro.torsoCm * Math.sin(th),
        y: hp.y + anthro.torsoCm * Math.cos(th),
      };
      barPosition = {
        x: hp.x + effectiveTorso * Math.sin(th) - barBackOffset * Math.cos(th),
        y: Math.max(ankle.y + 18, hp.y + effectiveTorso * Math.cos(th) + barBackOffset * Math.sin(th)),
      };
      wrist = { ...barPosition };
      updateHeadFromTorso(shoulder, hp);
      head = pushOutOfCircle(head, barPosition, 12.2, { x: 1, y: 0.4 });
    };

    const prevTheta = Math.atan2(shoulder.x - hip.x, Math.max(1e-3, shoulder.y - hip.y));
    const { maxShinAngleRad, minShinAngleRad, heelLiftCm } = getSquatDorsiflexionLimits(settings);
    const compSq = computeBilateralCompensation('squat', settings, depthFactor);
    const symCompHeelLiftSq = Math.min(compSq.leftHeelLiftCm, compSq.rightHeelLiftCm);
    const effectiveVisualHeelLiftSq = heelLiftCm + symCompHeelLiftSq;
    ankle = { x: ankle.x, y: 8 + effectiveVisualHeelLiftSq * 0.65 };
    footHeel = { x: footHeel?.x ?? -9.5, y: effectiveVisualHeelLiftSq };
    footToe = { x: footToe?.x ?? 14.0, y: 0 };

    const minSquatHipY = ankle.y + Math.max(18, effTibia * 0.50);
    const minSquatHipX = ankle.x - effFemur * 0.82;
    const maxSquatHipX = ankle.x + 6;

    const projectSquatKneeAndHip = (knIn: Point2D, hpIn: Point2D) =>
      clampStandingKneeAndHipForAnkle(
        ankle,
        knIn,
        hpIn,
        effTibia,
        effFemur,
        minShinAngleRad,
        maxShinAngleRad,
        minSquatHipX,
        maxSquatHipX,
        minSquatHipY
      );

    if (jointId === 'hip') {
      const clampedHip = clampToAnnulus(
        ankle,
        {
          x: clamp(targetSagCm.x, minSquatHipX, maxSquatHipX),
          y: Math.max(minSquatHipY, targetSagCm.y),
        },
        Math.abs(effTibia - effFemur) + 2,
        effTibia + effFemur - 0.15
      );
      const rawKn = solveTwoLinkIK(ankle, clampedHip, effTibia, effFemur, -1);
      const constrained = projectSquatKneeAndHip(rawKn, clampedHip);
      knee = constrained.knee;
      hip = constrained.hip;
      applySquatTorso(hip, knee, prevTheta);
    } else if (jointId === 'knee') {
      const targetKn = clampToCircle(
        ankle,
        {
          x: clamp(
            targetSagCm.x,
            ankle.x + effTibia * Math.sin(minShinAngleRad),
            ankle.x + effTibia * Math.sin(maxShinAngleRad)
          ),
          y: Math.max(ankle.y + effTibia * Math.cos(maxShinAngleRad), targetSagCm.y),
        },
        effTibia
      );
      const rawKn = clampStandingKneeAndHipForAnkle(
        ankle,
        targetKn,
        hip,
        effTibia,
        effFemur,
        minShinAngleRad,
        maxShinAngleRad,
        minSquatHipX,
        maxSquatHipX,
        minSquatHipY
      );
      knee = rawKn.knee;
      hip = rawKn.hip;
      applySquatTorso(hip, knee, prevTheta);
    } else if (jointId === 'shoulder') {
      const constrained = projectSquatKneeAndHip(knee, hip);
      knee = constrained.knee;
      hip = constrained.hip;
      const theta = Math.atan2(targetSagCm.x - hip.x, Math.max(8, targetSagCm.y - hip.y));
      applySquatTorso(hip, knee, theta);
    } else {
      // 'bar' or 'wrist': move bar shelf within balanced foot-support corridor while respecting dorsiflexion & torso lean
      const desiredBarX = clamp(targetSagCm.x, ankle.x - 16, ankle.x + 20);
      const desiredHip = {
        x: clamp(hip.x + (desiredBarX - barPosition.x) * 0.35, minSquatHipX, maxSquatHipX),
        y: Math.max(minSquatHipY, targetSagCm.y - effectiveTorso * Math.cos(clamp(prevTheta, 0.05, 1.08))),
      };
      const clampedHip = clampToAnnulus(
        ankle,
        desiredHip,
        Math.abs(effTibia - effFemur) + 2,
        effTibia + effFemur - 0.15
      );
      const rawKn = solveTwoLinkIK(ankle, clampedHip, effTibia, effFemur, -1);
      const constrained = projectSquatKneeAndHip(rawKn, clampedHip);
      knee = constrained.knee;
      hip = constrained.hip;
      const rawTheta =
        Math.asin(clamp((desiredBarX - hip.x) / barArmR, -0.88, 0.88)) + barArmPhi;
      applySquatTorso(hip, knee, rawTheta);
    }

    // Sagittal base-of-support CoM guard: keep system CoM strictly over physical foot footprint
    const minSquatBalX = (footHeel?.x ?? ankle.x - 5) - 0.5;
    const maxSquatBalX = (footToe?.x ?? ankle.x + 15) - 0.5;
    const maxSquatHipReachY = ankle.y + effTibia + effFemur - 0.25;
    const bwKgSq = anthro.bodyWeightKg || 78;
    const barKgSq = clamp(settings.barbellLoadKg || 100, 20, 320);
    for (let balPass = 0; balPass < 20; balPass++) {
      const armTmp = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      const comTmp = computeSystemCoM(
        computeBodyCoM({
          head,
          shoulder,
          hip,
          elbow: { x: armTmp.x, y: armTmp.y },
          wrist,
          knee,
          ankle,
        }),
        bwKgSq,
        barPosition,
        barKgSq
      );
      if (comTmp.x >= minSquatBalX && comTmp.x <= maxSquatBalX) break;
      const err = comTmp.x < minSquatBalX ? minSquatBalX - comTmp.x : maxSquatBalX - comTmp.x;
      const curTheta = Math.atan2(shoulder.x - hip.x, Math.max(1e-3, shoulder.y - hip.y));
      const prevHipSnap = { ...hip };
      if (jointId === 'hip' || jointId === 'knee') {
        const nextTheta = curTheta + clamp(err * 0.036, -0.4, 0.4);
        applySquatTorso(hip, knee, nextTheta);
        const appliedTheta = Math.atan2(shoulder.x - hip.x, Math.max(1e-3, shoulder.y - hip.y));
        const thetaDelta = Math.abs(appliedTheta - curTheta);
        if (thetaDelta < 0.025 || balPass >= 4) {
          const nxtHp = clampToAnnulus(
            ankle,
            {
              x: clamp(hip.x + err * 0.9, minSquatHipX, maxSquatHipX),
              y: Math.max(minSquatHipY, hip.y),
            },
            Math.abs(effTibia - effFemur) + 2,
            effTibia + effFemur - 0.15
          );
          const rawKn = solveTwoLinkIK(ankle, nxtHp, effTibia, effFemur, -1);
          const constrained = projectSquatKneeAndHip(rawKn, nxtHp);
          knee = constrained.knee;
          hip = constrained.hip;
          applySquatTorso(hip, knee, appliedTheta);
        }
      } else {
        const prevHipX = hip.x;
        const nxtHp = clampToAnnulus(
          ankle,
          {
            x: clamp(hip.x + err * 1.0, minSquatHipX, maxSquatHipX),
            y: Math.max(minSquatHipY, hip.y),
          },
          Math.abs(effTibia - effFemur) + 2,
          effTibia + effFemur - 0.15
        );
        const rawKn = solveTwoLinkIK(ankle, nxtHp, effTibia, effFemur, -1);
        const constrained = projectSquatKneeAndHip(rawKn, nxtHp);
        knee = constrained.knee;
        hip = constrained.hip;
        const hipMoved = Math.abs(hip.x - prevHipX);
        const nextTheta =
          hipMoved < 0.4 || balPass >= 4
            ? curTheta + clamp(err * 0.036, -0.4, 0.4)
            : curTheta;
        applySquatTorso(hip, knee, nextTheta);
      }

      // If stiff ankles + narrow/toe-in stance block both forward knee travel and torso lean,
      // rotate femur upward around knee along effFemur arc so hip shifts forward & up monotonically without oscillation.
      if (
        comTmp.x < minSquatBalX - 0.1 &&
        (Math.hypot(hip.x - prevHipSnap.x, hip.y - prevHipSnap.y) < 0.35 || balPass >= 2)
      ) {
        const curFemurBearing = Math.atan2(hip.x - knee.x, hip.y - knee.y); // negative (-130°..-20°)
        const stepRad = clamp(err * 0.025, 0.08, 0.24);
        const nextFemurBearing = Math.min(-0.08, curFemurBearing + stepRad);
        const candHip: Point2D = {
          x: clamp(knee.x + effFemur * Math.sin(nextFemurBearing), minSquatHipX, maxSquatHipX),
          y: Math.max(minSquatHipY, knee.y + effFemur * Math.cos(nextFemurBearing)),
        };
        const constrainedLifted = projectSquatKneeAndHip(knee, candHip);
        knee = constrainedLifted.knee;
        hip = constrainedLifted.hip;
        const appliedTheta = Math.atan2(shoulder.x - hip.x, Math.max(1e-3, shoulder.y - hip.y));
        applySquatTorso(hip, knee, appliedTheta);
      }
    }

    const armSolved = solveExerciseArm(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      depthFactor,
      customElbowZCm
    );
    elbow = { x: armSolved.x, y: armSolved.y };
    measuredElbowDeg = armSolved.elbowDeg;
    solvedElbowZ = armSolved.z;
  } else if (exerciseId === 'deadlift') {
    const barFloorMinY = clamp(settings.deadliftPlateRadiusCm || 22.5, 14, 38);
    const armLenSag = maxReachSag * 0.985;
    const minHipDeg = computeMinHipClearanceDeg(
      anthro,
      legs.stanceHalf * 2,
      settings.footAngleDeg,
      false,
      true
    );

    const clampDeadliftShoulderAngle = (hp: Point2D, sh: Point2D): Point2D => {
      const lean = Math.atan2(sh.x - hp.x, sh.y - hp.y);
      const clamped = clamp(lean, -5 * DEG_TO_RAD, 80 * DEG_TO_RAD);
      return {
        x: hp.x + anthro.torsoCm * Math.sin(clamped),
        y: hp.y + anthro.torsoCm * Math.cos(clamped),
      };
    };

    const connectShoulderToBar = (hp: Point2D, kn: Point2D, targetBar: Point2D) => {
      let curBar: Point2D = { x: targetBar.x, y: Math.max(barFloorMinY, targetBar.y) };
      let curSh = shoulder;
      let curHd = head;
      for (let pass = 0; pass < 3; pass++) {
        curBar = clampToAnnulus(
          hp,
          curBar,
          Math.abs(anthro.torsoCm - armLenSag) + 2,
          anthro.torsoCm + armLenSag - 0.35
        );
        curBar.y = Math.max(barFloorMinY, curBar.y);
        curSh = solveTwoLinkPreferHigherY(hp, curBar, anthro.torsoCm, armLenSag);
        curSh = clampDeadliftShoulderAngle(hp, curSh);
        // Prevent abdomen-thigh collision on steep hinge
        if (angleDegBetweenPoints(hp, kn, curSh) < minHipDeg) {
          const thighBearing = Math.atan2(kn.x - hp.x, kn.y - hp.y);
          const minShAngle = clamp(thighBearing - minHipDeg * DEG_TO_RAD, -5 * DEG_TO_RAD, 80 * DEG_TO_RAD);
          curSh = {
            x: hp.x + anthro.torsoCm * Math.sin(minShAngle),
            y: hp.y + anthro.torsoCm * Math.cos(minShAngle),
          };
          curBar = clampToCircle(curSh, { x: curBar.x, y: Math.max(barFloorMinY, curBar.y) }, armLenSag);
          curBar.y = Math.max(barFloorMinY, curBar.y);
        }
        const leanRad = Math.atan2(curSh.x - hp.x, Math.max(1e-3, curSh.y - hp.y));
        curHd = {
          x: curSh.x + 11 * Math.sin(leanRad * 0.5),
          y: curSh.y + 15.5 * Math.cos(leanRad * 0.5),
        };
        curBar = enforceDeadliftBarClearance(anthro, ankle, kn, hp, curSh, curHd, curBar);
      }
      // Final exact rigid projection onto torso/arm after surface clamp
      curBar = clampToAnnulus(
        hp,
        curBar,
        Math.abs(anthro.torsoCm - armLenSag) + 2,
        anthro.torsoCm + armLenSag - 0.35
      );
      curBar.y = Math.max(barFloorMinY, curBar.y);
      barPosition = curBar;
      wrist = { ...barPosition };
      shoulder = clampDeadliftShoulderAngle(
        hp,
        solveTwoLinkPreferHigherY(hp, barPosition, anthro.torsoCm, armLenSag)
      );
      barPosition = clampToCircle(shoulder, { x: barPosition.x, y: Math.max(barFloorMinY, barPosition.y) }, armLenSag);
      barPosition.y = Math.max(barFloorMinY, barPosition.y);
      barPosition = enforceDeadliftBarClearance(anthro, ankle, kn, hp, shoulder, head, barPosition);
      barPosition = clampToCircle(shoulder, barPosition, armLenSag);
      wrist = { ...barPosition };
      updateHeadFromTorso(shoulder, hp);
    };

    const minDlHipY = ankle.y + (effTibia + effFemur) * 0.42;
    const minDlHipX = ankle.x - effFemur * 0.80;
    const maxDlHipX = ankle.x + 4;
    const maxHipYForCurrentBar = Math.min(
      ankle.y + effTibia + effFemur - 0.15,
      barPosition.y + armLenSag * 0.94 - anthro.torsoCm * 0.16
    );

    if (jointId === 'hip') {
      hip = clampToAnnulus(
        ankle,
        {
          x: clamp(targetSagCm.x, minDlHipX, maxDlHipX),
          y: clamp(targetSagCm.y, minDlHipY, Math.max(minDlHipY, maxHipYForCurrentBar)),
        },
        Math.abs(effTibia - effFemur) + 2,
        effTibia + effFemur - 0.15
      );
      knee = solveTwoLinkIK(ankle, hip, effTibia, effFemur, -1);
      connectShoulderToBar(hip, knee, {
        x: clamp(barPosition.x, ankle.x - 2, ankle.x + 20),
        y: barPosition.y,
      });
    } else if (jointId === 'knee') {
      // Clamp knee behind stationary bar if knee is at bar height so shin cannot clip bar
      let maxKneeX = ankle.x + effTibia * 0.56;
      if (Math.abs(targetSagCm.y - barPosition.y) < 12) {
        maxKneeX = Math.min(maxKneeX, barPosition.x - (6.6 + BAR_RADIUS_CM));
      }
      knee = clampToCircle(
        ankle,
        {
          x: clamp(targetSagCm.x, ankle.x - 2.5, Math.max(ankle.x - 1, maxKneeX)),
          y: Math.max(ankle.y + effTibia * 0.58, targetSagCm.y),
        },
        effTibia
      );
      hip = clampToCircle(
        knee,
        {
          x: clamp(hip.x, minDlHipX, maxDlHipX),
          y: clamp(hip.y, minDlHipY, Math.max(minDlHipY, maxHipYForCurrentBar)),
        },
        effFemur
      );
      connectShoulderToBar(hip, knee, {
        x: clamp(barPosition.x, ankle.x - 2, ankle.x + 20),
        y: barPosition.y,
      });
    } else if (jointId === 'shoulder') {
      // Torso angle in deadlift: max -5° lockout to +80° forward hinge (never folds upside-down or bends backward)
      shoulder = clampToCircle(
        hip,
        {
          x: clamp(targetSagCm.x, hip.x - 3.5, hip.x + anthro.torsoCm * 0.98),
          y: Math.max(hip.y + anthro.torsoCm * 0.18, targetSagCm.y),
        },
        anthro.torsoCm
      );
      shoulder = clampDeadliftShoulderAngle(hip, shoulder);
      if (angleDegBetweenPoints(hip, knee, shoulder) < minHipDeg) {
        const thighBearing = Math.atan2(knee.x - hip.x, knee.y - hip.y);
        const safeAngle = clamp(thighBearing - minHipDeg * DEG_TO_RAD, -5 * DEG_TO_RAD, 80 * DEG_TO_RAD);
        shoulder = {
          x: hip.x + anthro.torsoCm * Math.sin(safeAngle),
          y: hip.y + anthro.torsoCm * Math.cos(safeAngle),
        };
      }
      let nextBar = clampToCircle(
        shoulder,
        {
          x: clamp(shoulder.x + (barPosition.x - prevJoints.shoulder.x), ankle.x - 2, ankle.x + 20),
          y: Math.max(barFloorMinY, shoulder.y - armLenSag),
        },
        armLenSag
      );
      nextBar.y = Math.max(barFloorMinY, nextBar.y);
      nextBar = clampToCircle(shoulder, nextBar, armLenSag);
      if (nextBar.y < barFloorMinY) {
        const dx = Math.sqrt(Math.max(0, armLenSag * armLenSag - (barFloorMinY - shoulder.y) ** 2));
        nextBar = {
          x: clamp(shoulder.x + (targetSagCm.x >= shoulder.x ? dx : -dx), ankle.x - 2, ankle.x + 20),
          y: barFloorMinY,
        };
      }
      updateHeadFromTorso(shoulder, hip);
      nextBar = enforceDeadliftBarClearance(anthro, ankle, knee, hip, shoulder, head, nextBar);
      barPosition = clampToCircle(shoulder, nextBar, armLenSag);
      if (barPosition.x < nextBar.x) {
        const dxClear = Math.max(0.5, nextBar.x - shoulder.x);
        if (dxClear < armLenSag) {
          barPosition = {
            x: nextBar.x,
            y: Math.max(
              barFloorMinY,
              shoulder.y - Math.sqrt(Math.max(0, armLenSag * armLenSag - dxClear * dxClear))
            ),
          };
        }
      }
      wrist = { ...barPosition };
    } else {
      // Dragging 'bar' / 'wrist': keep barbell within physically balanced foot/shin corridor (max +20 cm past ankle)
      const desiredBar = {
        x: clamp(targetSagCm.x, ankle.x - 2, ankle.x + 20),
        y: clamp(targetSagCm.y, barFloorMinY, ankle.y + effTibia + effFemur + anthro.torsoCm - 12),
      };
      const maxStandingBarY = ankle.y + effTibia + effFemur + anthro.torsoCm - armLenSag;
      const liftFrac = clamp(
        (desiredBar.y - barFloorMinY) / Math.max(15, maxStandingBarY - barFloorMinY),
        0,
        1
      );
      const targetHipForBar: Point2D = {
        x: clamp(lerp(hip.x, ankle.x + 1.5, liftFrac * 0.35), minDlHipX, maxDlHipX),
        y: clamp(
          lerp(hip.y, ankle.y + effTibia + effFemur - 2, liftFrac * 0.55),
          minDlHipY,
          ankle.y + effTibia + effFemur - 0.15
        ),
      };
      hip = clampToAnnulus(
        ankle,
        targetHipForBar,
        Math.abs(effTibia - effFemur) + 2,
        effTibia + effFemur - 0.15
      );
      const maxHipBarDist = anthro.torsoCm + armLenSag - 0.4;
      if (Math.hypot(desiredBar.x - hip.x, desiredBar.y - hip.y) > maxHipBarDist) {
        hip = clampToAnnulus(
          ankle,
          clampToAnnulus(desiredBar, hip, 12, maxHipBarDist),
          Math.abs(effTibia - effFemur) + 2,
          effTibia + effFemur - 0.15
        );
      }
      knee = solveTwoLinkIK(ankle, hip, effTibia, effFemur, -1);
      connectShoulderToBar(hip, knee, desiredBar);
    }

    // Sagittal base-of-support CoM guard: keep deadlift system CoM strictly over physical foot footprint
    const minDlBalX = (footHeel?.x ?? ankle.x - 5) - 0.5;
    const maxDlBalX = (footToe?.x ?? ankle.x + 15) - 0.5;
    const bwKgDl = anthro.bodyWeightKg || 78;
    const barKgDl = clamp(settings.barbellLoadKg || 100, 20, 320);
    for (let balPass = 0; balPass < 14; balPass++) {
      const armTmp = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      const comTmp = computeSystemCoM(
        computeBodyCoM({
          head,
          shoulder,
          hip,
          elbow: { x: armTmp.x, y: armTmp.y },
          wrist,
          knee,
          ankle,
        }),
        bwKgDl,
        barPosition,
        barKgDl
      );
      if (comTmp.x >= minDlBalX && comTmp.x <= maxDlBalX) break;
      const err = comTmp.x < minDlBalX ? minDlBalX - comTmp.x : maxDlBalX - comTmp.x;
      if (jointId === 'shoulder') {
        const prevHipX = hip.x;
        const nextHip = clampToAnnulus(
          ankle,
          {
            x: clamp(hip.x + err * 0.95, minDlHipX, maxDlHipX),
            y: Math.max(minDlHipY, hip.y),
          },
          Math.abs(effTibia - effFemur) + 2,
          effTibia + effFemur - 0.15
        );
        const dxH = nextHip.x - prevHipX;
        const dyH = nextHip.y - hip.y;
        hip = nextHip;
        knee = solveTwoLinkIK(ankle, hip, effTibia, effFemur, -1);
        shoulder = { x: shoulder.x + dxH, y: shoulder.y + dyH };
        if (Math.abs(dxH) < 0.4 || balPass >= 4) {
          shoulder = clampToCircle(
            hip,
            {
              x: clamp(shoulder.x + err * 0.75, hip.x - 3.5, hip.x + anthro.torsoCm * 0.98),
              y: Math.max(hip.y + anthro.torsoCm * 0.18, shoulder.y),
            },
            anthro.torsoCm
          );
        }
        shoulder = clampDeadliftShoulderAngle(hip, shoulder);
        if (angleDegBetweenPoints(hip, knee, shoulder) < minHipDeg) {
          const thighBearing = Math.atan2(knee.x - hip.x, knee.y - hip.y);
          const safeAngle = clamp(thighBearing - minHipDeg * DEG_TO_RAD, -5 * DEG_TO_RAD, 80 * DEG_TO_RAD);
          shoulder = {
            x: hip.x + anthro.torsoCm * Math.sin(safeAngle),
            y: hip.y + anthro.torsoCm * Math.cos(safeAngle),
          };
        }
        updateHeadFromTorso(shoulder, hip);
        let nextBar = clampToCircle(
          shoulder,
          {
            x: clamp(barPosition.x + err * 0.6, ankle.x - 2, ankle.x + 20),
            y: Math.max(barFloorMinY, Math.min(barPosition.y, shoulder.y - armLenSag * 0.5)),
          },
          armLenSag
        );
        nextBar.y = Math.max(barFloorMinY, nextBar.y);
        nextBar = enforceDeadliftBarClearance(anthro, ankle, knee, hip, shoulder, head, nextBar);
        barPosition = clampToCircle(shoulder, nextBar, armLenSag);
        if (barPosition.y < barFloorMinY) {
          const dx = Math.sqrt(Math.max(0, armLenSag * armLenSag - (barFloorMinY - shoulder.y) ** 2));
          barPosition = {
            x: clamp(shoulder.x + (barPosition.x >= shoulder.x ? dx : -dx), ankle.x - 2, ankle.x + 20),
            y: barFloorMinY,
          };
        }
        wrist = { ...barPosition };
      } else {
        hip = clampToAnnulus(
          ankle,
          {
            x: clamp(hip.x + err * 0.9, minDlHipX, maxDlHipX),
            y: clamp(hip.y, minDlHipY, Math.max(minDlHipY, maxHipYForCurrentBar)),
          },
          Math.abs(effTibia - effFemur) + 2,
          effTibia + effFemur - 0.15
        );
        knee = solveTwoLinkIK(ankle, hip, effTibia, effFemur, -1);
        const nextBarTarget: Point2D = {
          x: clamp(barPosition.x + err * 0.65, ankle.x - 2, ankle.x + 20),
          y: barPosition.y,
        };
        connectShoulderToBar(hip, knee, nextBarTarget);
      }
    }

    const armSolved = solveExerciseArm(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      depthFactor,
      customElbowZCm
    );
    elbow = { x: armSolved.x, y: armSolved.y };
    measuredElbowDeg = armSolved.elbowDeg;
    solvedElbowZ = armSolved.z;
  } else if (exerciseId === 'bench') {
    const anchor = getBenchChestAnchor(anthro, settings);
    const benchTorsoLen = Math.hypot(
      anchor.shoulderXCm - anchor.hipXCm,
      anchor.shoulderYCm - anchor.hipYCm
    );

    if (jointId === 'shoulder') {
      const shY = clamp(targetSagCm.y, anchor.benchHeightCm + 6.5, anchor.benchHeightCm + 16.5);
      const dxTorso = Math.sqrt(Math.max(100, benchTorsoLen * benchTorsoLen - (shY - hip.y) ** 2));
      shoulder = {
        x: hip.x + dxTorso,
        y: shY,
      };
      updateHeadFromTorso(shoulder, hip);
    } else if (jointId === 'hip') {
      const maxHipY = Math.min(anchor.benchHeightCm + 14.5, 7 + effFemur + effTibia - 1.5);
      const hpY = clamp(targetSagCm.y, Math.min(anchor.benchHeightCm + 6.5, maxHipY), maxHipY);
      const dxTorso = Math.sqrt(Math.max(100, benchTorsoLen * benchTorsoLen - (shoulder.y - hpY) ** 2));
      hip = {
        x: shoulder.x - dxTorso,
        y: hpY,
      };
      updateHeadFromTorso(shoulder, hip);
      const maxAnkleSpanX = Math.sqrt(
        Math.max(1, (effFemur + effTibia - 0.5) ** 2 - (hip.y - 7) ** 2)
      );
      const minAnkleSpanX =
        Math.abs(effFemur - effTibia) > Math.abs(hip.y - 7)
          ? Math.sqrt((Math.abs(effFemur - effTibia) + 0.5) ** 2 - (hip.y - 7) ** 2)
          : 0;
      const curSpanX = hip.x - ankle.x;
      const clampedSpanX = clamp(curSpanX, minAnkleSpanX, maxAnkleSpanX);
      ankle = { x: hip.x - clampedSpanX, y: 7 };
      knee = solveTwoLinkIK(hip, ankle, effFemur, effTibia, -1);
      footHeel = { x: ankle.x + 5, y: 0 };
      footToe = { x: ankle.x - 15, y: 0 };
    } else if (jointId === 'knee') {
      const maxHipY = Math.min(anchor.benchHeightCm + 14.5, 7 + effFemur + effTibia - 1.5);
      hip = {
        x: anchor.hipXCm,
        y: clamp(hip.y, Math.min(anchor.benchHeightCm + 6.5, maxHipY), maxHipY),
      };
      const minKneeY = Math.max(11, hip.y - effFemur * 0.995);
      const maxKneeY = Math.min(hip.y + effFemur * 0.25, 7 + effTibia - 0.5);
      const desiredKneeY = clamp(targetSagCm.y, minKneeY, Math.max(minKneeY, maxKneeY));
      const dxFem = Math.sqrt(Math.max(0, effFemur * effFemur - (desiredKneeY - hip.y) ** 2));
      const kneeXLeft = hip.x - dxFem;
      const kneeXRight = hip.x + dxFem;
      const clampedTargetX = clamp(
        targetSagCm.x,
        kneeXLeft,
        Math.min(kneeXRight, hip.x + effFemur * 0.22)
      );
      const pickedKneeX =
        Math.abs(clampedTargetX - kneeXLeft) <= Math.abs(clampedTargetX - kneeXRight) ||
        kneeXRight > hip.x + effFemur * 0.22
          ? kneeXLeft
          : kneeXRight;
      knee = { x: pickedKneeX, y: desiredKneeY };
      const dxFloor = Math.sqrt(Math.max(0, effTibia * effTibia - (knee.y - 7) ** 2));
      const footSide =
        prevJoints.ankle &&
        prevJoints.knee &&
        prevJoints.ankle.x > prevJoints.knee.x &&
        targetSagCm.x < knee.x
          ? 1
          : -1;
      ankle = { x: knee.x + footSide * dxFloor, y: 7 };
      footHeel = { x: ankle.x + 5, y: 0 };
      footToe = { x: ankle.x - 15, y: 0 };
    }

    // Iterate barbell surface clamp + shoulder reach annulus so bar NEVER enters chest/head/abdomen/legs
    let nextBar =
      jointId === 'bar' || jointId === 'wrist'
        ? { x: clamp(targetSagCm.x, hip.x + 4, head.x + 10), y: targetSagCm.y }
        : { ...barPosition };
    for (let pass = 0; pass < 3; pass++) {
      const minSurfY = getBenchBodySurfaceBarY(
        nextBar.x,
        anthro,
        settings,
        hip,
        shoulder,
        head,
        knee
      );
      nextBar = clampToAnnulus(
        shoulder,
        { x: nextBar.x, y: Math.max(minSurfY, nextBar.y) },
        minReachSag,
        maxReachSag
      );
      const minSurfAfter = getBenchBodySurfaceBarY(
        nextBar.x,
        anthro,
        settings,
        hip,
        shoulder,
        head,
        knee
      );
      if (nextBar.y < minSurfAfter) {
        nextBar.y = minSurfAfter;
      }
      nextBar = pushOutOfCircle(nextBar, head, 12.2, { x: -0.4, y: 1 });
    }
    nextBar = clampToAnnulus(shoulder, nextBar, minReachSag, maxReachSag);
    const finalSurfY = getBenchBodySurfaceBarY(
      nextBar.x,
      anthro,
      settings,
      hip,
      shoulder,
      head,
      knee
    );
    if (nextBar.y < finalSurfY) {
      nextBar.y = finalSurfY;
      const dyReq = nextBar.y - shoulder.y;
      const curDist = Math.hypot(nextBar.x - shoulder.x, dyReq);
      if (curDist > maxReachSag && maxReachSag > Math.abs(dyReq)) {
        const dxMax = Math.sqrt(Math.max(0, maxReachSag * maxReachSag - dyReq * dyReq));
        nextBar.x = shoulder.x + (nextBar.x >= shoulder.x ? dxMax : -dxMax);
      }
    }
    barPosition = nextBar;
    wrist = { ...barPosition };

    const armSolved = solveExerciseArm(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      depthFactor,
      customElbowZCm
    );
    elbow = { x: armSolved.x, y: armSolved.y };
    measuredElbowDeg = armSolved.elbowDeg;
    solvedElbowZ = armSolved.z;
  } else if (exerciseId === 'ohp') {
    const translateUpper = (nextHip: Point2D) => {
      const dx = nextHip.x - hip.x;
      const dy = nextHip.y - hip.y;
      hip = nextHip;
      shoulder = { x: shoulder.x + dx, y: shoulder.y + dy };
      head = { x: head.x + dx, y: head.y + dy };
      barPosition = { x: barPosition.x + dx, y: barPosition.y + dy };
      wrist = { ...barPosition };
    };

    const minOhpHipY = ankle.y + (effTibia + effFemur) * 0.74;
    const minOhpHipX = ankle.x - 12;
    const maxOhpHipX = ankle.x + 8;

    if (jointId === 'hip') {
      const nextHip = clampToAnnulus(
        ankle,
        {
          x: clamp(targetSagCm.x, minOhpHipX, maxOhpHipX),
          y: Math.max(minOhpHipY, targetSagCm.y),
        },
        Math.abs(effTibia - effFemur) + 2,
        effTibia + effFemur - 0.15
      );
      knee = solveTwoLinkIK(ankle, nextHip, effTibia, effFemur, -1);
      translateUpper(nextHip);
    } else if (jointId === 'knee') {
      knee = clampToCircle(
        ankle,
        {
          x: clamp(targetSagCm.x, ankle.x - 2.5, ankle.x + effTibia * 0.42),
          y: Math.max(ankle.y + effTibia * 0.78, targetSagCm.y),
        },
        effTibia
      );
      const nextHip = clampToCircle(
        knee,
        { x: clamp(hip.x, minOhpHipX, maxOhpHipX), y: Math.max(minOhpHipY, hip.y) },
        effFemur
      );
      translateUpper(nextHip);
    } else if (jointId === 'shoulder') {
      // Realistic Military Press spinal lean: -20° backward layback .. +16° forward (prevents snapping spine backward)
      const rawLean = Math.atan2(targetSagCm.x - hip.x, Math.max(12, targetSagCm.y - hip.y));
      const clampedLean = clamp(rawLean, -20 * DEG_TO_RAD, 16 * DEG_TO_RAD);
      const rawSh: Point2D = {
        x: hip.x + anthro.torsoCm * Math.sin(clampedLean),
        y: hip.y + anthro.torsoCm * Math.cos(clampedLean),
      };
      const dx = rawSh.x - shoulder.x;
      const dy = rawSh.y - shoulder.y;
      shoulder = rawSh;
      head = { x: head.x + dx, y: head.y + dy };
      updateHeadFromTorso(shoulder, hip);
      let safeBar = barPosition;
      for (let pass = 0; pass < 3; pass++) {
        safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
        safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      }
      safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
      safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      barPosition = safeBar;
      wrist = { ...barPosition };
    } else {
      // 'bar' / 'wrist': keep barbell within overhead/front-rack press corridor
      let safeBar: Point2D = {
        x: clamp(targetSagCm.x, shoulder.x - 12, shoulder.x + 22),
        y: Math.max(shoulder.y - 16, targetSagCm.y),
      };
      for (let pass = 0; pass < 3; pass++) {
        safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
        safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      }
      safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
      safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      barPosition = safeBar;
      wrist = { ...barPosition };
    }

    // Sagittal base-of-support CoM guard for Military Press
    const minOhpBalX = (footHeel?.x ?? ankle.x - 5) - 0.5;
    const maxOhpBalX = (footToe?.x ?? ankle.x + 15) - 0.5;
    const bwKgOhp = anthro.bodyWeightKg || 78;
    const barKgOhp = clamp(settings.barbellLoadKg || 100, 20, 320);
    for (let balPass = 0; balPass < 10; balPass++) {
      const armTmp = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      const comTmp = computeSystemCoM(
        computeBodyCoM({
          head,
          shoulder,
          hip,
          elbow: { x: armTmp.x, y: armTmp.y },
          wrist,
          knee,
          ankle,
        }),
        bwKgOhp,
        barPosition,
        barKgOhp
      );
      if (comTmp.x >= minOhpBalX && comTmp.x <= maxOhpBalX) break;
      const err = comTmp.x < minOhpBalX ? minOhpBalX - comTmp.x : maxOhpBalX - comTmp.x;
      const nextHip = clampToAnnulus(
        ankle,
        {
          x: clamp(hip.x + err * 0.9, minOhpHipX, maxOhpHipX),
          y: Math.max(minOhpHipY, hip.y),
        },
        Math.abs(effTibia - effFemur) + 2,
        effTibia + effFemur - 0.15
      );
      knee = solveTwoLinkIK(ankle, nextHip, effTibia, effFemur, -1);
      translateUpper(nextHip);
      if (balPass >= 2) {
        let nudgedBar: Point2D = {
          x: clamp(barPosition.x + err * 0.75, shoulder.x - 12, shoulder.x + 22),
          y: barPosition.y,
        };
        nudgedBar = clampToAnnulus(shoulder, nudgedBar, minReachSag, maxReachSag);
        nudgedBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, nudgedBar);
        barPosition = nudgedBar;
        wrist = { ...barPosition };
      }
    }

    const armSolved = solveExerciseArm(
      exerciseId,
      anthro,
      settings,
      shoulder,
      wrist,
      depthFactor,
      customElbowZCm
    );
    elbow = { x: armSolved.x, y: armSolved.y };
    measuredElbowDeg = armSolved.elbowDeg;
    solvedElbowZ = armSolved.z;
  } else {
    // Pull-up (wrist anchored on rigid overhead bar x=0, y=260)
    wrist = { x: 0, y: 260 };
    const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
    const torsoClearR = 11.2 * chestScaleX;
    const MAX_BACK_LEAN_RAD = 32 * DEG_TO_RAD;
    const MAX_FWD_LEAN_RAD = 24 * DEG_TO_RAD;

    const computePullupFeet = (ank: Point2D, kn: Point2D) => {
      const sdx = kn.x - ank.x;
      const sdy = kn.y - ank.y;
      const sLen = Math.max(1e-4, Math.hypot(sdx, sdy));
      const ux = sdx / sLen;
      const uy = sdy / sLen;
      const ax = uy;
      const ay = -ux;
      footHeel = {
        x: ank.x - ax * 4.0 - ux * 1.5,
        y: ank.y - ay * 4.0 - uy * 1.5,
      };
      footToe = {
        x: ank.x + ax * 12.5 - ux * 5.8,
        y: ank.y + ay * 12.5 - uy * 5.8,
      };
    };

    const clampPullupTorsoHip = (sh: Point2D, hp: Point2D): Point2D => {
      const dx = hp.x - sh.x;
      const dy = hp.y - sh.y;
      // Straight-down reference from shoulder is -Y: bearing 0 = straight down, +angle = hip forward (+X)
      const backAngle = Math.atan2(dx, Math.max(1e-3, -dy));
      const clampedAngle = clamp(backAngle, -MAX_FWD_LEAN_RAD, MAX_BACK_LEAN_RAD);
      return {
        x: sh.x + anthro.torsoCm * Math.sin(clampedAngle),
        y: sh.y - anthro.torsoCm * Math.cos(clampedAngle),
      };
    };

    const clampPullupThighToTorso = (
      hp: Point2D,
      kn: Point2D,
      sh: Point2D,
      femLen: number
    ): Point2D => {
      // Compute thigh bearing relative to -torsoUp (0 = straight line with torso; + = anterior hollow-body flexion; - = posterior arch)
      const upX = (sh.x - hp.x) / Math.max(1e-4, Math.hypot(sh.x - hp.x, sh.y - hp.y));
      const upY = (sh.y - hp.y) / Math.max(1e-4, Math.hypot(sh.x - hp.x, sh.y - hp.y));
      const antX = upY;
      const antY = -upX;
      const kx = kn.x - hp.x;
      const ky = kn.y - hp.y;
      const kLen = Math.max(1e-4, Math.hypot(kx, ky));
      const kAnt = (kx * antX + ky * antY) / kLen;
      const kDown = (kx * (-upX) + ky * (-upY)) / kLen;
      const relDeg = Math.atan2(kAnt, kDown) * RAD_TO_DEG;
      // Allow max 15 deg posterior hip extension and up to 118 deg anterior hollow/L-sit flexion
      const clampedRelRad = clamp(relDeg, -15, 118) * DEG_TO_RAD;
      const dirX = Math.cos(clampedRelRad) * (-upX) + Math.sin(clampedRelRad) * antX;
      const dirY = Math.cos(clampedRelRad) * (-upY) + Math.sin(clampedRelRad) * antY;
      return {
        x: hp.x + dirX * femLen,
        y: hp.y + dirY * femLen,
      };
    };

    const enforcePullupBarNoPierce = () => {
      // Keep torso capsule [hip -> shoulder], neck capsule [shoulder -> head], and skull clear of bar (0, 260)
      for (let pass = 0; pass < 5; pass++) {
        const { closest, t, dist } = closestPointOnSegment(wrist, hip, shoulder);
        if (dist < torsoClearR) {
          const pushX = closest.x <= 0 ? -1 : 1;
          const deficitVec =
            dist > 1e-4
              ? {
                  x: ((closest.x - wrist.x) / dist) * (torsoClearR - dist),
                  y: ((closest.y - wrist.y) / dist) * (torsoClearR - dist),
                }
              : { x: pushX * torsoClearR, y: -torsoClearR * 0.4 };
          if (t >= 0.45) {
            shoulder = clampToAnnulus(
              wrist,
              {
                x: clamp(shoulder.x + deficitVec.x, -36, 20),
                y: Math.min(wrist.y - 4.5, shoulder.y + deficitVec.y),
              },
              minReachSag,
              maxReachSag
            );
            hip = clampPullupTorsoHip(shoulder, {
              x: hip.x + deficitVec.x * 0.4,
              y: hip.y + deficitVec.y * 0.4,
            });
          } else {
            hip = clampPullupTorsoHip(shoulder, {
              x: hip.x + deficitVec.x,
              y: hip.y + deficitVec.y,
            });
          }
        }
        updateHeadFromTorso(shoulder, hip);
        const neckLen = 15.5;
        for (let np = 0; np < 5; np++) {
          head = pushOutOfCircle(head, wrist, 11.4, { x: -1, y: -0.2 });
          const neckCheck = closestPointOnSegment(wrist, shoulder, head);
          if (neckCheck.dist < 8.2) {
            const awayX = neckCheck.closest.x <= 0 ? -1 : 1;
            const nx = neckCheck.dist > 1e-4 ? (neckCheck.closest.x - wrist.x) / neckCheck.dist : awayX;
            const ny = neckCheck.dist > 1e-4 ? (neckCheck.closest.y - wrist.y) / neckCheck.dist : -0.3;
            const push = (8.25 - neckCheck.dist) * 1.3;
            head = { x: head.x + nx * push, y: head.y + ny * push };
            if (shoulder.x > -4 && shoulder.y > wrist.y - 20) {
              shoulder = clampToAnnulus(
                wrist,
                { x: Math.min(-5, shoulder.x - 3.0), y: shoulder.y - 1.5 },
                minReachSag,
                maxReachSag
              );
              hip = clampPullupTorsoHip(shoulder, hip);
            }
          }
          head = clampToCircle(shoulder, head, neckLen);
        }
        // Final strict neck-length & bar-clearance equilibrium
        if (Math.hypot(head.x - wrist.x, head.y - wrist.y) < 11.4) {
          shoulder = clampToAnnulus(
            wrist,
            { x: Math.min(shoulder.x - 3.0, -5), y: Math.min(shoulder.y - 2.0, wrist.y - 12) },
            minReachSag,
            maxReachSag
          );
          hip = clampPullupTorsoHip(shoulder, hip);
          updateHeadFromTorso(shoulder, hip);
        }
        head = clampToCircle(shoulder, head, neckLen);
      }
      hip = clampPullupTorsoHip(shoulder, hip);
    };

    const updatePullupLegsPendulum = (hp: Point2D, sh: Point2D, el: Point2D, hd: Point2D) => {
      const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
      const addedKg = clamp(settings.pullupAddedKg || 0, 0, 80);
      const upX = (sh.x - hp.x) / Math.max(1e-4, Math.hypot(sh.x - hp.x, sh.y - hp.y));
      const upY = (sh.y - hp.y) / Math.max(1e-4, Math.hypot(sh.x - hp.x, sh.y - hp.y));
      const antX = upY;
      const antY = -upX;

      const evalLegsRel = (relDeg: number) => {
        const rad = relDeg * DEG_TO_RAD;
        const dirX = Math.cos(rad) * (-upX) + Math.sin(rad) * antX;
        const dirY = Math.cos(rad) * (-upY) + Math.sin(rad) * antY;
        const kn: Point2D = {
          x: hp.x + effFemur * dirX,
          y: hp.y + effFemur * dirY,
        };
        const an: Point2D = {
          x: kn.x + effTibia * dirX,
          y: kn.y + effTibia * dirY,
        };
        const bodyCoM = computeBodyCoM({ head: hd, shoulder: sh, hip: hp, elbow: el, wrist, knee: kn, ankle: an });
        const sysCoM = computeSystemCoM(bodyCoM, bwKg, hp, addedKg);
        return { kn, an, sysCoM };
      };
      // Search strictly within anatomical hip extension/flexion range [-15°, +82°] relative to torso
      let lo = -15;
      let hi = 82;
      for (let iter = 0; iter < 15; iter++) {
        const mid = (lo + hi) * 0.5;
        if (evalLegsRel(mid).sysCoM.x < 0) lo = mid;
        else hi = mid;
      }
      const res = evalLegsRel((lo + hi) * 0.5);
      knee = res.kn;
      ankle = res.an;
    };

    if (jointId === 'shoulder') {
      const prevHipOffset = { x: hip.x - shoulder.x, y: hip.y - shoulder.y };
      const nextSh = clampToAnnulus(
        wrist,
        { x: clamp(targetSagCm.x, -28, 16), y: Math.min(wrist.y - 4.5, targetSagCm.y) },
        minReachSag,
        maxReachSag
      );
      shoulder = nextSh;
      const prevHipTarget = { x: shoulder.x + prevHipOffset.x, y: shoulder.y + prevHipOffset.y };
      hip = clampPullupTorsoHip(shoulder, prevHipTarget);
      enforcePullupBarNoPierce();

      const armSolved = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;

      if (manualLegsLock) {
        const dHip = { x: hip.x - prevJoints.hip.x, y: hip.y - prevJoints.hip.y };
        const shinVec = { x: ankle.x - knee.x, y: ankle.y - knee.y };
        knee = clampPullupThighToTorso(
          hip,
          clampToCircle(hip, { x: knee.x + dHip.x, y: knee.y + dHip.y }, effFemur),
          shoulder,
          effFemur
        );
        ankle = clampToCircle(knee, { x: knee.x + shinVec.x, y: knee.y + shinVec.y }, effTibia);
      } else {
        updatePullupLegsPendulum(hip, shoulder, elbow, head);
      }
    } else if (jointId === 'hip') {
      hip = clampPullupTorsoHip(shoulder, targetSagCm);
      enforcePullupBarNoPierce();

      const armSolved = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;

      if (manualLegsLock) {
        const dHip = { x: hip.x - prevJoints.hip.x, y: hip.y - prevJoints.hip.y };
        const shinVec = { x: ankle.x - knee.x, y: ankle.y - knee.y };
        knee = clampPullupThighToTorso(
          hip,
          clampToCircle(hip, { x: knee.x + dHip.x, y: knee.y + dHip.y }, effFemur),
          shoulder,
          effFemur
        );
        ankle = clampToCircle(knee, { x: knee.x + shinVec.x, y: knee.y + shinVec.y }, effTibia);
      } else {
        updatePullupLegsPendulum(hip, shoulder, elbow, head);
      }
    } else if (jointId === 'knee') {
      manualLegsLock = true;
      const shinOffset = { x: ankle.x - knee.x, y: ankle.y - knee.y };
      let nextKn = clampToCircle(hip, targetSagCm, effFemur);
      nextKn = clampPullupThighToTorso(hip, nextKn, shoulder, effFemur);
      nextKn = pushOutOfCircle(nextKn, wrist, 10.5, { x: 1, y: -1 });
      nextKn = clampPullupThighToTorso(hip, clampToCircle(hip, nextKn, effFemur), shoulder, effFemur);
      knee = nextKn;
      ankle = clampToCircle(knee, { x: knee.x + shinOffset.x, y: knee.y + shinOffset.y }, effTibia);
      ankle = pushOutOfCircle(ankle, wrist, 8.5, { x: 1, y: -1 });
      ankle = clampToCircle(knee, ankle, effTibia);

      const armSolved = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;
    } else if (jointId === 'ankle') {
      manualLegsLock = true;
      let nextAnk = clampToAnnulus(
        hip,
        targetSagCm,
        Math.abs(effFemur - effTibia) + 2,
        effFemur + effTibia - 0.1
      );
      nextAnk = pushOutOfCircle(nextAnk, wrist, 8.5, { x: 1, y: -1 });
      nextAnk = clampToAnnulus(
        hip,
        nextAnk,
        Math.abs(effFemur - effTibia) + 2,
        effFemur + effTibia - 0.1
      );
      // bendSign = +1 guarantees human anterior knee flexion (kneecap stays forward, heel flexes back)
      let nextKn = solveTwoLinkIK(hip, nextAnk, effFemur, effTibia, 1);
      const clampedKn = clampPullupThighToTorso(hip, nextKn, shoulder, effFemur);
      if (Math.hypot(clampedKn.x - nextKn.x, clampedKn.y - nextKn.y) > 0.25) {
        nextKn = clampedKn;
        nextAnk = clampToCircle(nextKn, nextAnk, effTibia);
      }
      knee = nextKn;
      ankle = nextAnk;

      const armSolved = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;
    } else {
      // Bar / wrist fixed on pull-up bar
      const armSolved = solveExerciseArm(
        exerciseId,
        anthro,
        settings,
        shoulder,
        wrist,
        depthFactor,
        customElbowZCm
      );
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;
    }

    computePullupFeet(ankle, knee);
    barPosition = { ...shoulder };
  }

  const nextFrame = buildInteractiveTelemetry(
    exerciseId,
    anthro,
    settings,
    {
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
    barPosition,
    baseFrame.progress,
    measuredElbowDeg,
    solvedElbowZ
  );

  return {
    frame: nextFrame,
    customElbowZCm,
    resolvedElbowZCm: solvedElbowZ,
    lastDraggedJoint: jointId,
    manualLegsLock,
  };
}
