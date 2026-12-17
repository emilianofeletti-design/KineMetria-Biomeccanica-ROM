import {
  EXERCISE_BIOMECHANICS_RULES,
  getActiveFaults,
  getForearmEffectiveCm,
  hasTechnicalFault,
  solveVerticalPullArm3D,
  validateLimbAlignment,
  validatePressForearmAlignment,
} from './biomechanicsRules';
import {
  BAR_RADIUS_CM,
  angleDegBetweenPoints,
  computeBilateralCompensation,
  computeBodyCoM,
  computeCrunchHeadWrist,
  computeLowerBodyLateralZ,
  computeMinHipClearanceDeg,
  computeSystemCoM,
  cycleToDepth,
  getBenchChestAnchor,
  getConstrainedGripHalfCm,
  getCrunchPlateDimensionsCm,
  getEffectiveStanceWidthCm,
  getTrueSkullAndNeckCm,
  makeAngleArc,
  pushCrunchWristOutOfBody,
  segmentAnteriorSurfaceX,
  solveArm3D,
  solveArm3DWithTargetZ,
  solveBenchArm3D,
  solveCrunchArm3D,
  solveExerciseFrame,
  solveOhpArm3D,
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
  const safeMinShin = Math.max(minShinAngleRad, -0.02);
  const shinAngle = Math.atan2(kneeIn.x - ankle.x, Math.max(1e-3, kneeIn.y - ankle.y));
  const femurCur = Math.hypot(hipIn.x - kneeIn.x, hipIn.y - kneeIn.y);
  const tibiaCur = Math.hypot(kneeIn.x - ankle.x, kneeIn.y - ankle.y);
  // Anatomical standing knee law: knee cannot bend backward behind hip->ankle chord (cross <= 0)
  const crossIn =
    (kneeIn.x - hipIn.x) * (ankle.y - kneeIn.y) - (kneeIn.y - hipIn.y) * (ankle.x - kneeIn.x);
  if (
    shinAngle >= safeMinShin &&
    shinAngle <= maxShinAngleRad &&
    crossIn <= 2.0 &&
    Math.abs(femurCur - effFemur) < 0.08 &&
    Math.abs(tibiaCur - effTibia) < 0.08 &&
    hipIn.x >= minHipX &&
    hipIn.x <= maxHipX &&
    hipIn.y >= minHipY
  ) {
    return { knee: kneeIn, hip: hipIn };
  }
  const clampedShin = clamp(shinAngle, safeMinShin, maxShinAngleRad);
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

  // Strictly enforce non-hyperextended standing knee: femurBearing <= shinAngle (no backward bend!)
  const femurBearing = Math.atan2(hip.x - knee.x, Math.max(1e-3, hip.y - knee.y));
  if (femurBearing > clampedShin - 0.015) {
    const safeBear = clampedShin - 0.015;
    hip = {
      x: knee.x + effFemur * Math.sin(safeBear),
      y: knee.y + effFemur * Math.cos(safeBear),
    };
  }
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
 * Rotates head around shoulder (preserving exact neckLen) so BOTH the true 3D BodyParts3D
 * cranium center (21.2 * hScale from shoulder) AND the neck capsule (shoulder -> cranium)
 * strictly clear a horizontal bar / barbell obstacle.
 */
function pushHeadClearOfBar(
  shoulder: Point2D,
  headIn: Point2D,
  bar: Point2D,
  neckLen: number,
  heightCm: number,
  fallbackDir: Point2D,
  barRadiusCm: number = BAR_RADIUS_CM
): Point2D {
  let out = clampToCircle(shoulder, headIn, neckLen);
  const hScale = clamp((heightCm || 176) / 168, 0.88, 1.2);
  const skullDist = 21.2 * hScale;

  // Analytically keeps a point at fixed distance rFromSh from shoulder outside obstacle circle (bar, minClear)
  const clampAngleAwayFromObstacle = (
    curPt: Point2D,
    rFromSh: number,
    minClear: number
  ): Point2D | null => {
    const dxB = bar.x - shoulder.x;
    const dyB = bar.y - shoulder.y;
    const dShBar = Math.hypot(dxB, dyB);
    if (dShBar < 1e-4) return null;
    if (dShBar - rFromSh >= minClear) return null;

    const barAng = Math.atan2(dyB, dxB);
    const curAng = Math.atan2(curPt.y - shoulder.y, curPt.x - shoulder.x);
    let diff = curAng - barAng;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;

    if (dShBar + rFromSh <= minClear) {
      // Even directly opposite the bar is inside minClear -> point away from bar
      const oppAng = barAng + Math.PI;
      return {
        x: shoulder.x + neckLen * Math.cos(oppAng),
        y: shoulder.y + neckLen * Math.sin(oppAng),
      };
    }

    const cosBeta = clamp(
      (dShBar * dShBar + rFromSh * rFromSh - minClear * minClear) / (2 * dShBar * rFromSh),
      -1,
      1
    );
    const minAbsDiff = Math.acos(cosBeta) + 0.02;
    if (Math.abs(diff) >= minAbsDiff) return null;

    let sign = diff >= 0 ? 1 : -1;
    if (Math.abs(diff) < 0.03) {
      const fbCross = dxB * fallbackDir.y - dyB * fallbackDir.x;
      sign = fbCross >= 0 ? 1 : -1;
    }
    const safeAng = barAng + sign * minAbsDiff;
    return {
      x: shoulder.x + neckLen * Math.cos(safeAng),
      y: shoulder.y + neckLen * Math.sin(safeAng),
    };
  };

  for (let pass = 0; pass < 6; pass++) {
    const { skullCenter, skullRadiusCm, neckRadiusCm } = getTrueSkullAndNeckCm(
      shoulder,
      out,
      heightCm
    );
    const reqSkull = skullRadiusCm + barRadiusCm + 0.6;
    const reqNeck = neckRadiusCm + barRadiusCm + 0.4;
    let moved = false;

    // 1. True 3D cranium sphere clearance (exact analytical arc outside bar circle)
    const dSk = Math.hypot(skullCenter.x - bar.x, skullCenter.y - bar.y);
    if (dSk < reqSkull) {
      const rotOut = clampAngleAwayFromObstacle(out, skullDist, reqSkull);
      if (rotOut) {
        out = rotOut;
      } else {
        const pushedSk = pushOutOfCircle(skullCenter, bar, reqSkull, fallbackDir);
        out = clampToCircle(shoulder, pushedSk, neckLen);
      }
      moved = true;
    }

    // 2. Chin / jaw joint clearance
    const dHd = Math.hypot(out.x - bar.x, out.y - bar.y);
    if (dHd < reqNeck + 2.2) {
      const rotOut = clampAngleAwayFromObstacle(out, neckLen, reqNeck + 2.2);
      if (rotOut) {
        out = rotOut;
      } else {
        out = pushOutOfCircle(out, bar, reqNeck + 2.2, fallbackDir);
        out = clampToCircle(shoulder, out, neckLen);
      }
      moved = true;
    }

    // 3. Neck capsule clearance (shoulder -> skullCenter)
    const { skullCenter: sk2 } = getTrueSkullAndNeckCm(shoulder, out, heightCm);
    const nc = closestPointOnSegment(bar, shoulder, sk2);
    if (nc.dist < reqNeck && nc.t > 0.15) {
      const rSeg = clamp(nc.t * skullDist, 4, skullDist);
      const rotOut = clampAngleAwayFromObstacle(out, rSeg, reqNeck);
      if (rotOut) {
        out = rotOut;
      } else {
        const fLen = Math.max(1e-4, Math.hypot(fallbackDir.x, fallbackDir.y));
        const nx = nc.dist > 1e-4 ? (nc.closest.x - bar.x) / nc.dist : fallbackDir.x / fLen;
        const ny = nc.dist > 1e-4 ? (nc.closest.y - bar.y) / nc.dist : fallbackDir.y / fLen;
        const push = (reqNeck - nc.dist) * 1.25;
        out = clampToCircle(shoulder, { x: out.x + nx * push, y: out.y + ny * push }, neckLen);
      }
      moved = true;
    }
    if (!moved) break;
  }
  return out;
}

/**
 * Computes exact minimum collision-free barbell center Y in supine Bench Press
 * across true 3D cranium, neck, arched sternum/thorax, abdomen/pelvis, thighs, and bench pad.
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
  const { skullCenter, skullRadiusCm, neckRadiusCm } = getTrueSkullAndNeckCm(
    shoulder,
    head,
    anthro.heightCm
  );
  const reqSkull = skullRadiusCm + BAR_RADIUS_CM + 0.5;

  let minBarY = anchor.benchHeightCm + 10.5 + BAR_RADIUS_CM;
  const sampleXs = [barX - 1.6, barX, barX + 1.6];

  for (const qx of sampleXs) {
    // 1. True 3D cranium / face clearance (both head joint AND true cranium center at 21.2*hScale!)
    const dxSkull = qx - skullCenter.x;
    if (Math.abs(dxSkull) < reqSkull) {
      const skSurf = skullCenter.y + Math.sqrt(Math.max(0, reqSkull * reqSkull - dxSkull * dxSkull));
      if (skSurf > minBarY) minBarY = skSurf;
    }
    const dxHead = qx - head.x;
    if (Math.abs(dxHead) < 12.2) {
      const headSurf = head.y + Math.sqrt(Math.max(0, 12.2 * 12.2 - dxHead * dxHead));
      if (headSurf > minBarY) minBarY = headSurf;
    }

    // 2. Cervical / neck clearance (shoulder -> skullCenter)
    if (qx >= Math.min(shoulder.x, skullCenter.x) - 3 && qx <= Math.max(shoulder.x, skullCenter.x) + 3) {
      const tNeck = clamp(
        (qx - shoulder.x) / Math.max(4, skullCenter.x - shoulder.x),
        0,
        1
      );
      const neckSurf =
        lerp(shoulder.y + 8.6 * chestScaleX, skullCenter.y + neckRadiusCm + 0.8, tNeck) +
        BAR_RADIUS_CM;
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
 * of shins, knees, thighs, pelvis, torso, neck, and true 3D skull.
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
  const { skullCenter, skullRadiusCm, neckRadiusCm } = getTrueSkullAndNeckCm(
    shoulder,
    head,
    anthro.heightCm
  );
  const ys = [bar.y - 2.0, bar.y, bar.y + 2.0];
  let frontSurfaceX = -Infinity;

  for (const qy of ys) {
    frontSurfaceX = Math.max(
      frontSurfaceX,
      segmentAnteriorSurfaceX(ankle, knee, 4.4, 6.6, qy),
      segmentAnteriorSurfaceX(knee, hip, 6.6, 9.0, qy),
      segmentAnteriorSurfaceX(hip, shoulder, 9.2 * chestScaleX, 10.2 * chestScaleX, qy),
      segmentAnteriorSurfaceX(shoulder, skullCenter, neckRadiusCm + 0.8, neckRadiusCm + 1.0, qy)
    );
    const dyS = qy - skullCenter.y;
    if (Math.abs(dyS) < skullRadiusCm) {
      frontSurfaceX = Math.max(
        frontSurfaceX,
        skullCenter.x + Math.sqrt(Math.max(0, skullRadiusCm * skullRadiusCm - dyS * dyS))
      );
    }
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
  out = pushOutOfCircle(out, skullCenter, skullRadiusCm + BAR_RADIUS_CM + 0.4, { x: 1, y: 0.35 });
  out = pushOutOfCircle(out, head, 12.2, { x: 1, y: 0.35 });
  if (Number.isFinite(frontSurfaceX)) {
    out.x = Math.max(out.x, frontSurfaceX + BAR_RADIUS_CM);
  }
  return out;
}

/**
 * Guarantees Military Press (OHP) barbell stays strictly outside the torso, neck, face/true 3D cranium,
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
  const { skullCenter, skullRadiusCm, neckRadiusCm } = getTrueSkullAndNeckCm(
    shoulder,
    head,
    anthro.heightCm
  );
  const reqSkull = skullRadiusCm + BAR_RADIUS_CM + 0.6;
  const reqNeck = neckRadiusCm + BAR_RADIUS_CM + 0.5;
  let out = { x: bar.x, y: Math.max(hip.y + 8, bar.y) };

  // Below skull crown: bar must remain strictly on the anterior (+X) side of the body wall
  if (out.y < skullCenter.y + skullRadiusCm + 1.0) {
    const ys = [out.y - 1.8, out.y, out.y + 1.8];
    let bodyFrontX = -Infinity;
    for (const qy of ys) {
      bodyFrontX = Math.max(
        bodyFrontX,
        segmentAnteriorSurfaceX(ankle, knee, 4.4, 6.4, qy),
        segmentAnteriorSurfaceX(knee, hip, 6.4, 8.8, qy),
        segmentAnteriorSurfaceX(hip, shoulder, 9.2 * chestScaleX, 10.2 * chestScaleX, qy),
        segmentAnteriorSurfaceX(shoulder, skullCenter, neckRadiusCm + 0.8, neckRadiusCm + 1.0, qy)
      );
      const dyS = qy - skullCenter.y;
      if (Math.abs(dyS) < skullRadiusCm) {
        bodyFrontX = Math.max(
          bodyFrontX,
          skullCenter.x + Math.sqrt(Math.max(0, skullRadiusCm * skullRadiusCm - dyS * dyS))
        );
      }
    }
    if (Number.isFinite(bodyFrontX)) {
      const minFrontBarX = bodyFrontX + BAR_RADIUS_CM * 0.85;
      if (out.x < minFrontBarX) {
        if (out.y > skullCenter.y + 2.0 && Math.abs(out.x - skullCenter.x) < reqSkull) {
          out = pushOutOfCircle(out, skullCenter, reqSkull, { x: 0.4, y: 1 });
        } else {
          out.x = minFrontBarX;
        }
      }
    }
  }

  // Always enforce 360-degree capsule non-penetration around true 3D cranium, neck, and thorax
  out = pushOutOfCircle(out, skullCenter, reqSkull, { x: 0.65, y: 0.75 });
  out = pushOutOfCircle(out, head, 12.2, { x: 0.65, y: 0.75 });
  out = pushOutOfSegmentCapsule(out, shoulder, skullCenter, reqNeck, reqNeck, { x: 1, y: 0 });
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
  const forearmEff = getForearmEffectiveCm(exerciseId, anthro.forearmCm);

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
    const squatGripRatio = (handHalf * 2) / Math.max(32, anthro.shoulderWidthCm || 42);
    const squatGripNorm = clamp((squatGripRatio - 1.35) / 0.6, 0, 1);
    const squatMobStiffExtra = clamp((162 - (settings.shoulderMobilityDeg ?? 180)) * 0.14, 0, 3.8);
    const targetSquatElbowZ = Math.max(
      shoulderHalf + 1.8,
      handHalf + lerp(0.8, 3.2, squatGripNorm) + squatMobStiffExtra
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
      -0.58 - 0.16 * Math.sin(0.42),
      -1.0,
      targetSquatElbowZ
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
  const activeFaults = getActiveFaults(settings);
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
      activeFaults
    );
  }
  if (exerciseId === 'ohp') {
    return solveOhpArm3D(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      depthFactor,
      activeFaults
    );
  }
  if (exerciseId === 'crunch') {
    const upperTanRad = clamp(depthFactor * 0.72, 0, 1.05);
    return solveCrunchArm3D(
      shoulder.x,
      shoulder.y,
      shoulderHalf,
      wrist.x,
      wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      settings.crunchArmPos ?? 'chest',
      upperTanRad
    );
  }

  // Pull-up & future vertical pull (Lat Machine): shared scapular-plane vertical-pull solver
  const pullGuess = clamp((shoulder.y - (260 - (anthro.upperArmCm + forearmEff))) / 50, 0, 1);
  return solveVerticalPullArm3D({
    shoulderX: shoulder.x,
    shoulderY: shoulder.y,
    shoulderZ: shoulderHalf,
    wristX: wrist.x,
    wristY: wrist.y,
    wristZ: handHalf,
    upperArmCm: anthro.upperArmCm,
    forearmEffCm: forearmEff,
    pullFactor: pullGuess,
    fault: activeFaults,
  });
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
  const L2 = getForearmEffectiveCm(exerciseId, anthro.forearmCm);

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

  // Build orthonormal tangent basis (e1, e2) in the 3D swivel circle plane perpendicular to u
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

  const evalCircle = (phi: number) => {
    const c = Math.cos(phi);
    const s = Math.sin(phi);
    return {
      x: mx + h * (c * e1x + s * e2x),
      y: my + h * (c * e1y + s * e2y),
      z: mz + h * (c * e1z + s * e2z),
    };
  };

  // Previous elbow swivel angle for smooth continuity (prevents 180° antipodal flips!)
  const prevZ = prevElbowZ ?? Math.max(handHalf, shoulderHalf + 4);
  const pvx = prevElbow.x - mx;
  const pvy = prevElbow.y - my;
  const pvz = prevZ - mz;
  const p1 = pvx * e1x + pvy * e1y + pvz * e1z;
  const p2 = pvx * e2x + pvy * e2y + pvz * e2z;
  const hasPrevPhi = Math.hypot(p1, p2) > 1e-4;
  const prevPhi = hasPrevPhi ? Math.atan2(p2, p1) : Math.atan2(-e2y + 0.5 * e2z, -e1y + 0.5 * e1z);

  const desiredZ =
    targetZCm !== undefined
      ? Math.max(6, Math.abs(targetZCm))
      : prevZ;

  // Floor/mat/surface & ribcage clearance for elbows so manual dragging never sinks underground or enters thorax
  const minSafeZ = exerciseId === 'crunch' ? Math.max(10.0, shoulderHalf * 0.68) : 5.0;
  const maxSafeZ = shoulderHalf + L1;
  const minSafeY =
    exerciseId === 'crunch'
      ? 5.5
      : exerciseId === 'bench'
      ? 14.0
      : exerciseId === 'pullup'
      ? 40.0
      : 12.0;

  // Search the 3D swivel circle smoothly near prevPhi (prevents sudden 180° antipodal flips!)
  const cursorDist = Math.hypot(targetSag.x - mx, targetSag.y - my);
  const stepMaxRad = cursorDist > 12 ? 0.85 : 0.45;
  const samples = 48;
  const prevPt = evalCircle(prevPhi);
  const prevSevereViol = prevPt.y < minSafeY - 4.0 || prevPt.z < minSafeZ - 3.0;
  let bestPt = prevPt;
  let bestScore = Infinity;

  const scoreCandidate = (pt: { x: number; y: number; z: number }, phi: number) => {
    let dPhi = phi - prevPhi;
    while (dPhi > Math.PI) dPhi -= Math.PI * 2;
    while (dPhi < -Math.PI) dPhi += Math.PI * 2;
    const distTarget =
      Math.hypot(pt.x - targetSag.x, pt.y - targetSag.y) +
      (targetZCm !== undefined ? Math.abs(pt.z - desiredZ) * 0.75 : 0);
    const zViol =
      pt.z < minSafeZ ? (minSafeZ - pt.z) * 40 : pt.z > maxSafeZ ? (pt.z - maxSafeZ) * 40 : 0;
    const yViol = pt.y < minSafeY ? (minSafeY - pt.y) * 50 : 0;
    const jumpPen =
      !prevSevereViol && Math.abs(dPhi) > stepMaxRad ? (Math.abs(dPhi) - stepMaxRad) * 75 : 0;
    return distTarget + zViol + yViol + jumpPen + Math.abs(dPhi) * (prevSevereViol ? 12 : 2.5);
  };

  for (let i = 0; i < samples; i++) {
    const phi = prevPhi - Math.PI + (i / samples) * Math.PI * 2;
    const pt = evalCircle(phi);
    const sc = scoreCandidate(pt, phi);
    if (sc < bestScore) {
      bestScore = sc;
      bestPt = pt;
    }
  }
  // Fine local refinement around best sample (±8°)
  const bestPhi = Math.atan2(
    (bestPt.x - mx) * e2x + (bestPt.y - my) * e2y + (bestPt.z - mz) * e2z,
    (bestPt.x - mx) * e1x + (bestPt.y - my) * e1y + (bestPt.z - mz) * e1z
  );
  for (let i = -8; i <= 8; i++) {
    const phi = bestPhi + (i / 8) * 0.14;
    const pt = evalCircle(phi);
    const sc = scoreCandidate(pt, phi);
    if (sc < bestScore) {
      bestScore = sc;
      bestPt = pt;
    }
  }

  return {
    elbow: { x: bestPt.x, y: bestPt.y },
    customElbowZCm: clamp(bestPt.z, minSafeZ, maxSafeZ),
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
  if (exerciseId === 'crunch') {
    const elevDeg =
      Math.atan2(joints.shoulder.y - joints.hip.y, Math.max(1e-3, joints.shoulder.x - joints.hip.x)) *
      RAD_TO_DEG;
    const maxElev = Math.max(12, clamp(settings.spineMobilityDeg ?? 45, 20, 65) * 0.62);
    return clamp((elevDeg - 1.5) / maxElev, 0, 1);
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
    exerciseId === 'crunch'
      ? Math.atan2(shoulder.y - hip.y, Math.max(1e-3, shoulder.x - hip.x)) * RAD_TO_DEG
      : exerciseId === 'pullup'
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

  let crunchSpineNodes: [Point2D, Point2D] | undefined;
  if (exerciseId === 'crunch') {
    const spineMobCrunch = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
    const situpBlendCrunch =
      hasTechnicalFault(settings, 'hip_flexor_situp')
        ? 1
        : clamp((torsoLeanDeg - (spineMobCrunch * 0.68 + 2)) / 14, 0, 1);
    const curlFlexCrunch = clamp(torsoLeanDeg * 1.56, 0, spineMobCrunch);
    const situpFlexCrunch = clamp(torsoLeanDeg * 0.24, 0, 12);
    const phiCrunch = lerp(curlFlexCrunch, situpFlexCrunch, situpBlendCrunch) * DEG_TO_RAD;
    const f0 = lerp(0.07, 0.04, situpBlendCrunch) * phiCrunch;
    const f1 = lerp(0.50, 0.45, situpBlendCrunch) * phiCrunch;
    const f2 = 1.0 * phiCrunch;
    // Unit 3-segment spine chain (0.25, 0.35, 0.40) rotated & scaled to match exact hip->shoulder chord
    const u1x = 0.25 * Math.cos(f0);
    const u1y = 0.25 * Math.sin(f0);
    const u2x = u1x + 0.35 * Math.cos(f1);
    const u2y = u1y + 0.35 * Math.sin(f1);
    const uEndX = u2x + 0.40 * Math.cos(f2);
    const uEndY = u2y + 0.40 * Math.sin(f2);
    const uChordLen = Math.max(1e-4, Math.hypot(uEndX, uEndY));
    const uChordAng = Math.atan2(uEndY, uEndX);
    const actualDx = shoulder.x - hip.x;
    const actualDy = shoulder.y - hip.y;
    const actualLen = Math.max(1e-4, Math.hypot(actualDx, actualDy));
    const actualAng = Math.atan2(actualDy, actualDx);
    const scale = actualLen / uChordLen;
    const rot = actualAng - uChordAng;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    crunchSpineNodes = [
      {
        x: hip.x + scale * (u1x * cosR - u1y * sinR),
        y: hip.y + scale * (u1x * sinR + u1y * cosR),
      },
      {
        x: hip.x + scale * (u2x * cosR - u2y * sinR),
        y: hip.y + scale * (u2x * sinR + u2y * cosR),
      },
    ];
  }

  const bodyCoM = computeBodyCoM(
    { head, shoulder, hip, elbow, wrist, knee, ankle, footToe: joints.footToe },
    crunchSpineNodes
  );
  const addedLoadPos =
    exerciseId === 'pullup' ? hip : exerciseId === 'crunch' ? wrist : barPosition;
  const effectiveBarLoadKg =
    exerciseId === 'pullup'
      ? clamp(settings.pullupAddedKg || 0, 0, 80)
      : exerciseId === 'crunch'
      ? clamp(settings.crunchAddedKg || 0, 0, 25)
      : barLoadKg;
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

    const armShoulderMassKg = 0.072 * bwKg;
    const armElbowMassKg = 0.025 * bwKg;
    const benchAlign = validatePressForearmAlignment(
      'bench',
      elbow,
      wrist,
      elbowZCm,
      handHalf,
      getActiveFaults(settings)
    );
    const benchStackMult = benchAlign.isOutOfPressLine
      ? 1 + clamp(0.14 + benchAlign.parasiticElbowFactor * 0.28, 0.14, 0.42)
      : 1;
    torques = [
      {
        id: 'shoulder',
        label: 'Spalla (Flessione / Add.)',
        torqueNm: ((barLoadKg + armShoulderMassKg) * 9.81 * shoulderMomentArmCm) / 100,
        momentArmCm: shoulderMomentArmCm,
        color: '#059669',
      },
      {
        id: 'elbow',
        label: 'Gomito (Tricipiti)',
        torqueNm:
          (((barLoadKg + armElbowMassKg) * 9.81 * elbowMomentArmCm) / 100) * benchStackMult,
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
      Math.hypot(Math.abs(barPosition.x - elbow.x), Math.abs(handHalf - elbowZCm) * 0.55) * 0.72 +
      (anthro.forearmCm * 0.14 + lateralDelta * 0.18) *
        Math.sin(clamp(180 - elbowDegMeasured, 0, 150) * DEG_TO_RAD);

    const armShoulderMassKg = 0.072 * bwKg;
    const armElbowMassKg = 0.025 * bwKg;
    const ohpAlign = validatePressForearmAlignment(
      'ohp',
      elbow,
      wrist,
      elbowZCm,
      handHalf,
      getActiveFaults(settings)
    );
    const ohpStackMult = ohpAlign.isOutOfPressLine
      ? 1 + clamp(0.14 + ohpAlign.parasiticElbowFactor * 0.28, 0.14, 0.42)
      : 1;
    torques = [
      {
        id: 'shoulder',
        label: 'Spalla (Deltoide Ant.)',
        torqueNm: ((barLoadKg + armShoulderMassKg) * 9.81 * shoulderMomentArmCm) / 100,
        momentArmCm: shoulderMomentArmCm,
        color: '#059669',
      },
      {
        id: 'elbow',
        label: 'Gomito (Tricipiti)',
        torqueNm: (((barLoadKg + armElbowMassKg) * 9.81 * elbowMomentArmCm) / 100) * ohpStackMult,
        momentArmCm: elbowMomentArmCm,
        color: '#2563EB',
      },
    ];
  } else if (exerciseId === 'crunch') {
    const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
    const addedKg = clamp(settings.crunchAddedKg ?? 0, 0, 25);
    const isSitup =
      hasTechnicalFault(settings, 'hip_flexor_situp') || torsoLeanDeg > spineMobDeg * 0.72 + 4;
    const estSpineFlexDeg = isSitup
      ? clamp(torsoLeanDeg * 0.22, 0, 12)
      : clamp(torsoLeanDeg * 1.56, 0, spineMobDeg);
    const p1: Point2D = {
      x: lerp(hip.x, shoulder.x, 0.26),
      y: lerp(hip.y, shoulder.y, 0.26),
    };
    const spineOverlay = makeAngleArc(
      'spine',
      'Flessione Colonna',
      p1,
      { x: p1.x + 22, y: p1.y },
      shoulder,
      '#DC2626'
    );
    spineOverlay.degrees = estSpineFlexDeg;
    angles = [
      spineOverlay,
      makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
      makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
    ];

    const upperTorsoMass = bwKg * 0.28;
    const headMass = bwKg * 0.08;
    const armsMass = bwKg * 0.10;
    const totalUpperMass = upperTorsoMass + headMass + armsMass + addedKg;
    const upperCoMX =
      (lerp(p1.x, shoulder.x, 0.56) * upperTorsoMass +
        head.x * headMass +
        lerp(shoulder.x, wrist.x, 0.55) * armsMass +
        wrist.x * addedKg) /
      Math.max(1, totalUpperMass);
    const spineMomentArmCm = Math.max(3.5, upperCoMX - p1.x);
    hipMomentArmCm = Math.max(6, upperCoMX - hip.x);
    const liftEngagement = smoothstep(2, 12, torsoLeanDeg);
    const spineTorqueNm =
      ((totalUpperMass * 9.81 * spineMomentArmCm) / 100) *
      (0.14 + 0.86 * (isSitup ? liftEngagement * 0.65 : liftEngagement));
    const hipTorqueNm =
      ((totalUpperMass * 9.81 * hipMomentArmCm) / 100) *
      (isSitup ? 0.92 * liftEngagement : 0.24 * clamp(torsoLeanDeg / 32, 0, 1));

    torques = [
      {
        id: 'spine',
        label: 'Colonna (Retto Add.)',
        torqueNm: spineTorqueNm,
        momentArmCm: spineMomentArmCm,
        color: '#DC2626',
      },
      {
        id: 'hip',
        label: 'Anca (Ileopsoas)',
        torqueNm: hipTorqueNm,
        momentArmCm: hipMomentArmCm,
        color: '#059669',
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

    const pullAlign = validateLimbAlignment(
      'pullup',
      elbow,
      wrist,
      elbowZCm,
      handHalf,
      getActiveFaults(settings)
    );
    const pullStackMult = pullAlign.isOutOfPullLine
      ? 1 + clamp(0.12 + pullAlign.parasiticElbowFactor * 0.24, 0.12, 0.36)
      : 1;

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
        torqueNm: ((liftedMassKg * 9.81 * elbowMomentArmCm) / 100) * pullStackMult,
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
  } else if (exerciseId === 'crunch') {
    const maxElev = Math.max(12, clamp(settings.spineMobilityDeg ?? 45, 20, 65) * 0.62);
    depthFactor = clamp((torsoLeanDeg - 1.5) / maxElev, 0, 1);
  } else {
    const shEx = clamp((172 - shoulderFlexDeg) / 135, 0, 1);
    const elFl = clamp((172 - elbowDegMeasured) / 138, 0, 1);
    depthFactor = Math.max(shEx, elFl);
  }
  const comp = computeBilateralCompensation(exerciseId, settings, depthFactor);

  // Evaluate mobility constraints and bilateral compensations during interactive pose drag
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
  let lumbarCurveOffsetCm = 0;
  let thoracicCurveOffsetCm = 0;
  let spineFlexionDeg = 0;
  let ankleDeficit = false;
  let shoulderMobDeficit = 0;

  if (exerciseId === 'bench') {
    const anchor = getBenchChestAnchor(anthro, settings);
    const hipLiftCm = Math.max(0, hip.y - anchor.hipYCm);
    lumbarCurveOffsetCm = -(anchor.spineArchCm + hipLiftCm * 0.38);
    thoracicCurveOffsetCm = -(anchor.spineArchCm * 0.82 + hipLiftCm * 0.14);
    spineFlexionDeg = -((anchor.spineArchCm + hipLiftCm * 0.45) / 8.8) * 32;
    const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
    shoulderMobDeficit = Math.max(0, 165 - shMobDeg) * depthFactor;
  } else if (exerciseId === 'crunch') {
    const situpThresholdDeg = spineMobDeg * 0.68 + 2;
    const situpBlend =
      hasTechnicalFault(settings, 'hip_flexor_situp')
        ? 1
        : clamp((torsoLeanDeg - situpThresholdDeg) / 14, 0, 1);
    const curlFlexDeg = clamp(torsoLeanDeg * 1.56, 0, spineMobDeg);
    const situpFlexDeg = clamp(torsoLeanDeg * 0.24, 0, 12);
    spineFlexionDeg = lerp(curlFlexDeg, situpFlexDeg, situpBlend);
    lumbarCurveOffsetCm = lerp(clamp((curlFlexDeg / 45) * 7.8, 0, 13.5), 0.7, situpBlend);
    thoracicCurveOffsetCm = lerp(clamp((curlFlexDeg / 45) * 8.4, 0, 13.8), 0.6, situpBlend);
  } else if (exerciseId === 'squat') {
    const hipMobLimitDeg = clamp(settings.hipMobilityDeg ?? 125, 85, 135);
    const hipFlexionDemandDeg = 180 - hipAngle - 24;
    const hipDef = Math.max(0, hipFlexionDemandDeg - hipMobLimitDeg);
    const mobButtWink = hipDef > 2.5 ? clamp(hipDef / 20, 0, 0.95) : 0;
    const thStiff = Math.max(0, 38 - spineMobDeg) * 0.14 * depthFactor;
    lumbarCurveOffsetCm = mobButtWink * 9.5 + thStiff * 0.28;
    thoracicCurveOffsetCm = mobButtWink * 2.8 + thStiff - Math.max(0, spineMobDeg - 42) * 0.08;
    spineFlexionDeg = clamp(lumbarCurveOffsetCm * 2.3 + thoracicCurveOffsetCm * 1.15, -14, 36);
    const { effectiveAnkleDeg } = getSquatDorsiflexionLimits(settings);
    const hitAnkleCap = Math.abs(ankleAngle) >= effectiveAnkleDeg - 1.0 && depthFactor > 0.25;
    ankleDeficit = Math.max(comp.leftHeelLiftCm, comp.rightHeelLiftCm) > 0.45 || hitAnkleCap;
  } else if (exerciseId === 'deadlift') {
    const hipMobLimitDeg = clamp(settings.hipMobilityDeg ?? 125, 85, 135);
    const hipFlexionDemandDeg = 180 - hipAngle - 18;
    const hipDef = Math.max(0, hipFlexionDemandDeg - hipMobLimitDeg);
    const mobRound = hipDef > 2.5 ? clamp(hipDef / 20, 0, 0.92) : 0;
    const thStiff = Math.max(0, 38 - spineMobDeg) * 0.16 * depthFactor;
    lumbarCurveOffsetCm = mobRound * 10.5 + thStiff * 0.25;
    thoracicCurveOffsetCm = mobRound * 5.8 + thStiff - Math.max(0, spineMobDeg - 42) * 0.09;
    spineFlexionDeg = clamp(lumbarCurveOffsetCm * 2.4 + thoracicCurveOffsetCm * 1.25, -16, 44);
  } else if (exerciseId === 'ohp') {
    const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
    const thOhpDef = Math.max(0, 42 - spineMobDeg) * smoothstep(0.28, 1.0, depthFactor);
    const overheadDef = Math.max(0, 174 - shMobDeg) * smoothstep(0.32, 1.0, depthFactor) + thOhpDef * 0.55;
    shoulderMobDeficit = overheadDef;
    lumbarCurveOffsetCm = overheadDef > 2 ? -clamp(overheadDef * 0.34, 0, 8.4) : 0;
    thoracicCurveOffsetCm = thOhpDef * 0.14 - Math.max(0, spineMobDeg - 44) * 0.08 * depthFactor;
    spineFlexionDeg = clamp(lumbarCurveOffsetCm * 2.6 + thoracicCurveOffsetCm * 1.1, -34, 16);
  } else {
    const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
    shoulderMobDeficit = Math.max(0, 170 - shMobDeg) * (1 - depthFactor * 0.7);
    const pullThStiff = Math.max(0, 38 - spineMobDeg) * 0.16 * depthFactor;
    const pullThArch = Math.max(0, spineMobDeg - 34) * 0.14 * depthFactor;
    lumbarCurveOffsetCm = -pullThArch * 0.45 + pullThStiff * 0.35;
    thoracicCurveOffsetCm = pullThStiff - pullThArch;
    spineFlexionDeg = clamp(lumbarCurveOffsetCm * 2.1 + thoracicCurveOffsetCm * 1.4, -24, 28);
  }

  const pressAlignment = validatePressForearmAlignment(
    exerciseId,
    elbow,
    wrist,
    elbowZCm,
    handHalf,
    getActiveFaults(settings)
  );
  let jointStress: JointStressAlert | null = null;
  if (exerciseId === 'crunch') {
    const upperTanDeg = torsoLeanDeg + spineFlexionDeg * 0.45;
    const headAngleDeg =
      Math.atan2(head.y - shoulder.y, Math.max(1e-3, head.x - shoulder.x)) * RAD_TO_DEG;
    const cervicalFlex = headAngleDeg - upperTanDeg;
    if (cervicalFlex > 26) {
      jointStress = {
        jointLabel: 'Rachide Cervicale (C4–C7)',
        faultLabel: `Flessione Collo ${cervicalFlex.toFixed(0)}°`,
        level: 'high',
        stressDeltaLabel: 'Trazione Cervicale',
        note: 'Mento troppo chiuso verso lo sterno: rilassa il collo e guida la salita con lo sterno e le coste inferiori.',
      };
    } else if (torsoLeanDeg > spineMobDeg * 0.72 + 4) {
      jointStress = {
        jointLabel: 'Lombare L5/S1 & Ileopsoas',
        faultLabel: 'Assetto Sit-Up (Flessione Anca)',
        level: 'high',
        stressDeltaLabel: `Elevazione ${torsoLeanDeg.toFixed(0)}°`,
        note: 'Busto sollevato oltre il limite di flessione spinale: la zona lombare si stacca dal tappetino e il lavoro si sposta sull’ileopsoas.',
      };
    } else if (hip.y > 15.5) {
      jointStress = {
        jointLabel: 'Bacino & Lombare',
        faultLabel: 'Bacino Sollevato dal Tappetino',
        level: 'caution',
        stressDeltaLabel: 'Ancoraggio Ridotto',
        note: 'Mantieni il sacro e la zona lombare appoggiati al tappetino per massimizzare il reclutamento del retto addominale.',
      };
    }
  } else if (exerciseId !== 'bench' && Math.abs(com.x) > 8.5) {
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
    exerciseId === 'bench' &&
    hip.y - getBenchChestAnchor(anthro, settings).hipYCm >= 3.0
  ) {
    const benchHipLift = hip.y - getBenchChestAnchor(anthro, settings).hipYCm;
    jointStress = {
      jointLabel: 'Lombare & Bacino (Ponte)',
      faultLabel: 'Glutei Sollevati dalla Panca',
      level: benchHipLift >= 6.5 ? 'high' : 'caution',
      stressDeltaLabel: `Bridge +${benchHipLift.toFixed(1)} cm`,
      note: 'Spalle ancorate ma bacino sollevato dal cuscino: gli erettori spinali lavorano in iperestensione a ponte. Riappoggia i glutei per una spinta valida.',
    };
  } else if (exerciseId === 'bench' && head.y > shoulder.y + 1.8) {
    jointStress = {
      jointLabel: 'Cervicale C3–C7',
      faultLabel: 'Testa Sollevata dalla Panca',
      level: 'caution',
      stressDeltaLabel: 'Tensione Cervicale',
      note: 'Capo staccato dal cuscino: riduce il leg drive e sovraccarica i flessori del collo. Mantieni occipite e scapole a contatto con la panca.',
    };
  } else if (pressAlignment.stressAlert) {
    jointStress = pressAlignment.stressAlert;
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
    phaseLabel:
      exerciseId === 'crunch'
        ? `Posa Manuale · Flessione Colonna ${spineFlexionDeg.toFixed(0)}°`
        : `Posa Manuale · CoM ${com.x >= 0 ? '+' : ''}${com.x.toFixed(1)} cm`,
    barPosition:
      exerciseId === 'pullup' || exerciseId === 'crunch'
        ? { x: shoulder.x, y: shoulder.y }
        : barPosition,
    com,
    lumbarCurveOffsetCm,
    thoracicCurveOffsetCm,
    spineFlexionDeg,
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
      barHeightCm:
        exerciseId === 'pullup' || exerciseId === 'crunch' ? shoulder.y : barPosition.y,
      torsoLeanDeg,
      spineFlexionDeg,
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
      hasTechnicalFault(settings, 'knee_valgus'),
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
    (exerciseId === 'deadlift' || exerciseId === 'bench' || exerciseId === 'ohp' || exerciseId === 'crunch') &&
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
  const forearmEff = getForearmEffectiveCm(exerciseId, anthro.forearmCm);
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
  barPos =
    exerciseId === 'pullup' || exerciseId === 'crunch'
      ? { x: joints.shoulder.x, y: joints.shoulder.y }
      : joints.wrist;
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
  const forearmEff = getForearmEffectiveCm(exerciseId, anthro.forearmCm);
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

  // On pressing lifts, dragging bar/wrist/torso automatically restores vertical forearm alignment
  // unless the user is explicitly dragging the elbow to inspect out-of-line mechanics.
  let customElbowZCm =
    EXERCISE_BIOMECHANICS_RULES[exerciseId].isPressPattern && jointId !== 'elbow'
      ? undefined
      : currentPose?.customElbowZCm;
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
      head = pushHeadClearOfBar(sh, head, pullBar, headDist, anthro.heightCm, { x: -1, y: -0.25 }, 2.2);
    }
  };

  // Dragging HEAD directly rotates cervical vector around shoulder while keeping true 3D cranium + neck clear of equipment
  if (jointId === 'head') {
    const neckLen = clamp(
      Math.hypot(prevJoints.head.x - shoulder.x, prevJoints.head.y - shoulder.y),
      14,
      16.5
    );
    let desired = clampToCircle(shoulder, targetSagCm, neckLen);
    if (exerciseId === 'bench') {
      const anchor = getBenchChestAnchor(anthro, settings);
      shoulder = {
        x: clamp(shoulder.x, anchor.shoulderXCm - 5, anchor.shoulderXCm + 3),
        y: anchor.shoulderYCm,
      };
      desired = clampToCircle(shoulder, targetSagCm, neckLen);
      desired.x = Math.max(shoulder.x + 6, desired.x);
      desired.y = clamp(desired.y, anchor.benchHeightCm + 9.2, anchor.shoulderYCm + 7.5);
      desired = pushHeadClearOfBar(shoulder, desired, barPosition, neckLen, anthro.heightCm, { x: 1, y: -1 });
      desired.y = clamp(desired.y, anchor.benchHeightCm + 9.2, anchor.shoulderYCm + 7.5);
      desired = clampToCircle(shoulder, desired, neckLen);
    } else if (exerciseId === 'crunch') {
      const matTopY = 2.0;
      const chordAngle = Math.atan2(shoulder.y - hip.y, Math.max(1e-3, shoulder.x - hip.x));
      const desiredAngle = Math.atan2(desired.y - shoulder.y, desired.x - shoulder.x);
      const clampedAngle = clamp(
        desiredAngle,
        Math.max(-0.18, chordAngle - 16 * DEG_TO_RAD),
        Math.min(1.52, chordAngle + 52 * DEG_TO_RAD)
      );
      desired = {
        x: shoulder.x + neckLen * Math.cos(clampedAngle),
        y: Math.max(matTopY + 9.0, shoulder.y + neckLen * Math.sin(clampedAngle)),
      };
      desired = clampToCircle(shoulder, desired, neckLen);
      // If a weight plate is loaded, slide the held plate cleanly away from the moved skull/neck!
      const addedKgCrunch = clamp(settings.crunchAddedKg ?? 0, 0, 25);
      if (addedKgCrunch > 0) {
        const crunchMinReach = Math.max(minReachSag, 14.5);
        wrist = pushCrunchWristOutOfBody(
          wrist,
          hip,
          knee,
          shoulder,
          desired,
          elbow,
          anthro,
          addedKgCrunch,
          matTopY,
          settings.crunchArmPos ?? 'chest',
          true
        );
        wrist = clampToAnnulus(shoulder, wrist, crunchMinReach, maxReachSag);
      }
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
        desired.y = Math.max(shoulder.y + 5.5, desired.y);
        desired = clampToCircle(shoulder, desired, neckLen);
        desired = pushHeadClearOfBar(
          shoulder,
          desired,
          pullBar,
          neckLen,
          anthro.heightCm,
          { x: -1, y: -0.25 },
          2.2
        );
      } else {
        const fallback = exerciseId === 'squat' ? { x: 1, y: 0.4 } : { x: -1, y: 0.4 };
        desired = pushHeadClearOfBar(
          shoulder,
          desired,
          barPosition,
          neckLen,
          anthro.heightCm,
          fallback
        );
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
      hasTechnicalFault(settings, 'knee_valgus'),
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
      if (jointId === 'hip' || jointId === 'knee' || jointId === 'shoulder') {
        // When dragging shoulder, hip, or knee, first restore balance via torso lean (prevents hip teleport!)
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
        jointId !== 'shoulder' &&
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
      const clearedDlBar = enforceDeadliftBarClearance(anthro, ankle, kn, hp, shoulder, head, barPosition);
      barPosition = clampToCircle(shoulder, clearedDlBar, armLenSag);
      if (barPosition.x < clearedDlBar.x) {
        const dxClear = clearedDlBar.x - shoulder.x;
        if (Math.abs(dxClear) < armLenSag) {
          barPosition = {
            x: clearedDlBar.x,
            y: Math.max(
              barFloorMinY,
              shoulder.y - Math.sqrt(Math.max(0, armLenSag * armLenSag - dxClear * dxClear))
            ),
          };
        }
      }
      if (barPosition.y < barFloorMinY) {
        const dyFloor = shoulder.y - barFloorMinY;
        const dxFloor = Math.sqrt(Math.max(0, armLenSag * armLenSag - dyFloor * dyFloor));
        barPosition = {
          x: clamp(shoulder.x + (barPosition.x >= shoulder.x ? dxFloor : -dxFloor), ankle.x - 2, ankle.x + 20),
          y: barFloorMinY,
        };
        barPosition = clampToAnnulus(shoulder, barPosition, minReachSag, armLenSag);
        barPosition.y = Math.max(barFloorMinY, barPosition.y);
      }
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
      const rawKn = clampToCircle(
        ankle,
        {
          x: clamp(targetSagCm.x, ankle.x - 0.8, Math.max(ankle.x, maxKneeX)),
          y: Math.max(ankle.y + effTibia * 0.58, targetSagCm.y),
        },
        effTibia
      );
      // Enforce non-hyperextended standing knee (knee can never bend backward behind hip->ankle chord)
      const clampedLeg = clampStandingKneeAndHipForAnkle(
        ankle,
        rawKn,
        {
          x: clamp(hip.x, minDlHipX, maxDlHipX),
          y: clamp(hip.y, minDlHipY, Math.max(minDlHipY, maxHipYForCurrentBar)),
        },
        effTibia,
        effFemur,
        -0.02,
        Math.asin(clamp((maxKneeX - ankle.x) / effTibia, 0.05, 0.65)),
        minDlHipX,
        maxDlHipX,
        minDlHipY
      );
      knee = clampedLeg.knee;
      hip = clampedLeg.hip;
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
      // Strict floor-plate non-penetration guarantee (plates can never sink below barFloorMinY)
      if (barPosition.y < barFloorMinY) {
        const dyFloor = Math.abs(shoulder.y - barFloorMinY);
        if (dyFloor < armLenSag) {
          const dxFloor = Math.sqrt(Math.max(0, armLenSag * armLenSag - dyFloor * dyFloor));
          barPosition = {
            x: clamp(shoulder.x + (barPosition.x >= shoulder.x ? dxFloor : -dxFloor), ankle.x - 2, ankle.x + 20),
            y: barFloorMinY,
          };
        } else {
          barPosition.y = barFloorMinY;
        }
        barPosition = clampToAnnulus(shoulder, barPosition, minReachSag, armLenSag);
        barPosition.y = Math.max(barFloorMinY, barPosition.y);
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
      const barStepDy = desiredBar.y - barPosition.y;
      const desiredHipY = lerp(
        ankle.y + (effTibia + effFemur) * 0.62,
        ankle.y + effTibia + effFemur - 2,
        liftFrac
      );
      const targetHipForBar: Point2D = {
        x: clamp(lerp(hip.x, ankle.x + 1.0, clamp(Math.abs(barStepDy) / 30, 0.08, 0.35)), minDlHipX, maxDlHipX),
        y: clamp(
          hip.y + clamp(desiredHipY - hip.y, -10, 10),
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
        if (barPosition.x < nextBar.x) {
          const dxClear = nextBar.x - shoulder.x;
          if (Math.abs(dxClear) < armLenSag) {
            barPosition = {
              x: nextBar.x,
              y: Math.max(
                barFloorMinY,
                shoulder.y - Math.sqrt(Math.max(0, armLenSag * armLenSag - dxClear * dxClear))
              ),
            };
          }
        }
        if (barPosition.y < barFloorMinY) {
          const dx = Math.sqrt(Math.max(0, armLenSag * armLenSag - (barFloorMinY - shoulder.y) ** 2));
          barPosition = {
            x: Math.max(
              nextBar.x,
              clamp(shoulder.x + (barPosition.x >= shoulder.x ? dx : -dx), ankle.x - 2, ankle.x + 20)
            ),
            y: barFloorMinY,
          };
          if (Math.hypot(barPosition.x - shoulder.x, barPosition.y - shoulder.y) > armLenSag) {
            shoulder = clampDeadliftShoulderAngle(
              hip,
              solveTwoLinkPreferHigherY(hip, barPosition, anthro.torsoCm, armLenSag)
            );
            updateHeadFromTorso(shoulder, hip);
            barPosition = clampToAnnulus(shoulder, barPosition, minReachSag, armLenSag);
            barPosition.y = Math.max(barFloorMinY, barPosition.y);
          }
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

    // Final Deadlift bar-vs-body non-penetration guarantee (re-seats shoulder if arms cannot reach past thigh/shin)
    const finalDlClear = enforceDeadliftBarClearance(
      anthro,
      ankle,
      knee,
      hip,
      shoulder,
      head,
      barPosition
    );
    if (finalDlClear.x > barPosition.x + 0.1) {
      if (Math.hypot(finalDlClear.x - shoulder.x, finalDlClear.y - shoulder.y) <= armLenSag) {
        barPosition = finalDlClear;
        wrist = { ...barPosition };
      } else {
        const dxC = finalDlClear.x - shoulder.x;
        if (Math.abs(dxC) < armLenSag - 0.5) {
          barPosition = {
            x: finalDlClear.x,
            y: Math.max(
              barFloorMinY,
              shoulder.y - Math.sqrt(Math.max(0, armLenSag * armLenSag - dxC * dxC))
            ),
          };
          barPosition = enforceDeadliftBarClearance(
            anthro,
            ankle,
            knee,
            hip,
            shoulder,
            head,
            barPosition
          );
          if (Math.hypot(barPosition.x - shoulder.x, barPosition.y - shoulder.y) > armLenSag) {
            shoulder = clampDeadliftShoulderAngle(
              hip,
              solveTwoLinkPreferHigherY(hip, barPosition, anthro.torsoCm, armLenSag)
            );
            updateHeadFromTorso(shoulder, hip);
            if (Math.hypot(barPosition.x - shoulder.x, barPosition.y - shoulder.y) > armLenSag) {
              const dxRem = barPosition.x - shoulder.x;
              if (Math.abs(dxRem) < armLenSag) {
                const dyNeed = Math.sqrt(Math.max(0, armLenSag * armLenSag - dxRem * dxRem));
                barPosition = {
                  x: barPosition.x,
                  y: Math.max(barFloorMinY, shoulder.y - dyNeed),
                };
              } else {
                barPosition = clampToAnnulus(shoulder, barPosition, minReachSag, armLenSag);
              }
            }
          }
          wrist = { ...barPosition };
        } else {
          connectShoulderToBar(hip, knee, finalDlClear);
        }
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
    const maxHipY = Math.min(anchor.benchHeightCm + 18.5, 7 + effFemur + effTibia - 1.5);
    const minHipY = Math.min(anchor.hipYCm, maxHipY);

    // Keep scapulae/shoulders firmly anchored onto the bench pad surface (no floating upper torso!)
    shoulder = {
      x: clamp(shoulder.x, anchor.shoulderXCm - 5, anchor.shoulderXCm + 3),
      y: anchor.shoulderYCm,
    };

    const syncBenchLegsForHip = (hp: Point2D) => {
      const maxAnkleSpanX = Math.sqrt(
        Math.max(1, (effFemur + effTibia - 0.5) ** 2 - (hp.y - 7) ** 2)
      );
      const minAnkleSpanX =
        Math.abs(effFemur - effTibia) > Math.abs(hp.y - 7)
          ? Math.sqrt((Math.abs(effFemur - effTibia) + 0.5) ** 2 - (hp.y - 7) ** 2)
          : 0;
      const curSpanX = hp.x - ankle.x;
      const clampedSpanX = clamp(curSpanX, minAnkleSpanX, maxAnkleSpanX);
      ankle = { x: hp.x - clampedSpanX, y: 7 };
      knee = solveTwoLinkIK(hp, ankle, effFemur, effTibia, -1);
      footHeel = { x: ankle.x + 5, y: 0 };
      footToe = { x: ankle.x - 15, y: 0 };
    };

    if (jointId === 'shoulder') {
      // Allow slight horizontal scapular retraction/slide along the bench pad while keeping shoulders planted at anchor.shoulderYCm
      const nextShX = clamp(targetSagCm.x, anchor.shoulderXCm - 5, anchor.shoulderXCm + 3);
      shoulder = {
        x: nextShX,
        y: anchor.shoulderYCm,
      };
      const hpY = clamp(hip.y, minHipY, maxHipY);
      const dxTorso = Math.sqrt(Math.max(100, benchTorsoLen * benchTorsoLen - (shoulder.y - hpY) ** 2));
      hip = {
        x: shoulder.x - dxTorso,
        y: hpY,
      };
      updateHeadFromTorso(shoulder, hip);
      syncBenchLegsForHip(hip);
    } else if (jointId === 'hip') {
      const hpY = clamp(targetSagCm.y, minHipY, maxHipY);
      const dxTorso = Math.sqrt(Math.max(100, benchTorsoLen * benchTorsoLen - (shoulder.y - hpY) ** 2));
      hip = {
        x: shoulder.x - dxTorso,
        y: hpY,
      };
      updateHeadFromTorso(shoulder, hip);
      syncBenchLegsForHip(hip);
    } else if (jointId === 'knee') {
      const hpY = clamp(hip.y, minHipY, maxHipY);
      const dxTorso = Math.sqrt(Math.max(100, benchTorsoLen * benchTorsoLen - (shoulder.y - hpY) ** 2));
      hip = {
        x: shoulder.x - dxTorso,
        y: hpY,
      };
      updateHeadFromTorso(shoulder, hip);
      // Anatomical supine knee hinge: knee must stay at or ABOVE the straight hip->floor line (never bends backward!)
      const straightKneeY = hip.y - (hip.y - 7) * (effFemur / (effFemur + effTibia));
      const minKneeY = Math.max(straightKneeY + 1.2, hip.y - effFemur * 0.86);
      const maxKneeY = Math.min(hip.y + effFemur * 0.28, 7 + effTibia - 0.6);
      const desiredKneeY = clamp(targetSagCm.y, minKneeY, Math.max(minKneeY, maxKneeY));
      const dxFem = Math.sqrt(Math.max(0, effFemur * effFemur - (desiredKneeY - hip.y) ** 2));
      // Keep knee strictly in front of hip (-X leg side of bench)
      knee = { x: hip.x - dxFem, y: desiredKneeY };
      const dxFloor = Math.sqrt(Math.max(0, effTibia * effTibia - (knee.y - 7) ** 2));
      // Choose foot side preserving anatomical posterior knee flexion (cross >= 0) AND continuity with previous ankle
      const candLeft: Point2D = { x: knee.x - dxFloor, y: 7 };
      const candRight: Point2D = { x: knee.x + dxFloor, y: 7 };
      const crossOf = (ank: Point2D) =>
        (knee.x - hip.x) * (ank.y - knee.y) - (knee.y - hip.y) * (ank.x - knee.x);
      const leftValid = crossOf(candLeft) >= 0;
      const rightValid = crossOf(candRight) >= 0 && candRight.x < hip.x + 8;
      const prevAnkX = prevJoints.ankle?.x ?? candRight.x;
      if (leftValid && rightValid) {
        ankle =
          Math.abs(candRight.x - prevAnkX) <= Math.abs(candLeft.x - prevAnkX)
            ? candRight
            : candLeft;
      } else if (rightValid) {
        ankle = candRight;
      } else if (leftValid) {
        ankle = candLeft;
      } else {
        ankle = candRight;
      }
      footHeel = { x: ankle.x + 5, y: 0 };
      footToe = { x: ankle.x - 15, y: 0 };
    } else {
      const hpY = clamp(hip.y, minHipY, maxHipY);
      const dxTorso = Math.sqrt(Math.max(100, benchTorsoLen * benchTorsoLen - (shoulder.y - hpY) ** 2));
      hip = {
        x: shoulder.x - dxTorso,
        y: hpY,
      };
      updateHeadFromTorso(shoulder, hip);
      syncBenchLegsForHip(hip);
    }

    // Iterate barbell surface clamp + shoulder reach annulus so bar NEVER enters chest/head/abdomen/legs
    const benchSkull = getTrueSkullAndNeckCm(shoulder, head, anthro.heightCm);
    const reqBenchSkull = benchSkull.skullRadiusCm + BAR_RADIUS_CM + 0.6;
    let nextBar =
      jointId === 'bar' || jointId === 'wrist'
        ? { x: clamp(targetSagCm.x, hip.x + 4, head.x + 12), y: targetSagCm.y }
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
      nextBar = pushOutOfCircle(nextBar, benchSkull.skullCenter, reqBenchSkull, { x: -0.4, y: 1 });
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
    nextBar = pushOutOfCircle(nextBar, benchSkull.skullCenter, reqBenchSkull, { x: -0.35, y: 1 });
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
      const rawKn = clampToCircle(
        ankle,
        {
          x: clamp(targetSagCm.x, ankle.x - 0.8, ankle.x + effTibia * 0.42),
          y: Math.max(ankle.y + effTibia * 0.78, targetSagCm.y),
        },
        effTibia
      );
      // Enforce non-hyperextended standing knee (zero backward flamingo bend in Military Press)
      const clampedLeg = clampStandingKneeAndHipForAnkle(
        ankle,
        rawKn,
        { x: clamp(hip.x, minOhpHipX, maxOhpHipX), y: Math.max(minOhpHipY, hip.y) },
        effTibia,
        effFemur,
        -0.02,
        0.44,
        minOhpHipX,
        maxOhpHipX,
        minOhpHipY
      );
      knee = clampedLeg.knee;
      translateUpper(clampedLeg.hip);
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
      let safeBar: Point2D = { x: barPosition.x, y: Math.max(shoulder.y - 11, barPosition.y) };
      for (let pass = 0; pass < 3; pass++) {
        safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
        safeBar.y = Math.max(shoulder.y - 11, safeBar.y);
        safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      }
      safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
      safeBar.y = Math.max(shoulder.y - 11, safeBar.y);
      safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      barPosition = safeBar;
      wrist = { ...barPosition };
    } else {
      // 'bar' / 'wrist': keep barbell within overhead/front-rack press corridor (clavicle shelf -> overhead lockout)
      let safeBar: Point2D = {
        x: clamp(targetSagCm.x, shoulder.x - 12, shoulder.x + 22),
        y: Math.max(shoulder.y - 10, targetSagCm.y),
      };
      for (let pass = 0; pass < 3; pass++) {
        safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
        safeBar.y = Math.max(shoulder.y - 10, safeBar.y);
        safeBar = enforceOhpBarClearance(anthro, ankle, knee, hip, shoulder, head, safeBar);
      }
      safeBar = clampToAnnulus(shoulder, safeBar, minReachSag, maxReachSag);
      safeBar.y = Math.max(shoulder.y - 10, safeBar.y);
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
          y: Math.max(shoulder.y - 11, barPosition.y),
        };
        nudgedBar = clampToAnnulus(shoulder, nudgedBar, minReachSag, maxReachSag);
        nudgedBar.y = Math.max(shoulder.y - 11, nudgedBar.y);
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
  } else if (exerciseId === 'pullup') {
    // Pull-up (wrist anchored on rigid overhead bar x=0, y=260)
    wrist = { x: 0, y: 260 };
    const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
    const torsoClearR = 11.2 * chestScaleX;
    const MAX_BACK_LEAN_RAD = 38 * DEG_TO_RAD;
    const MAX_FWD_LEAN_RAD = 32 * DEG_TO_RAD;
    const bwKgPull = clamp(anthro.bodyWeightKg || 78, 40, 160);
    const addedKgPull = clamp(settings.pullupAddedKg || 0, 0, 80);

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

    // Universal anatomical knee hinge law:
    // A human knee flexes ONLY posteriorly (0° = straight leg, up to 142° heel-to-glute).
    // Hyperextension (< 0°, forward-bending "flamingo knee") is mathematically impossible.
    const getAnatomicalKneeFlexDeg = (hp: Point2D, kn: Point2D, ank: Point2D): number => {
      const tx = kn.x - hp.x;
      const ty = kn.y - hp.y;
      const tLen = Math.max(1e-4, Math.hypot(tx, ty));
      const utx = tx / tLen;
      const uty = ty / tLen;
      // Posterior hamstring direction (90° clockwise from hip->knee in +X anterior, +Y up)
      const upx = uty;
      const upy = -utx;
      const sx = ank.x - kn.x;
      const sy = ank.y - kn.y;
      const sFwd = sx * utx + sy * uty;
      const sPost = sx * upx + sy * upy;
      return Math.atan2(sPost, sFwd) * RAD_TO_DEG;
    };

    const placeAnkleAtKneeFlex = (
      hp: Point2D,
      kn: Point2D,
      flexDeg: number,
      tibLen: number
    ): Point2D => {
      const tx = kn.x - hp.x;
      const ty = kn.y - hp.y;
      const tLen = Math.max(1e-4, Math.hypot(tx, ty));
      const utx = tx / tLen;
      const uty = ty / tLen;
      const upx = uty;
      const upy = -utx;
      const rad = clamp(flexDeg, 0, 142) * DEG_TO_RAD;
      return {
        x: kn.x + tibLen * (Math.cos(rad) * utx + Math.sin(rad) * upx),
        y: kn.y + tibLen * (Math.cos(rad) * uty + Math.sin(rad) * upy),
      };
    };

    const clampAnatomicalKneeShin = (
      hp: Point2D,
      kn: Point2D,
      ank: Point2D,
      tibLen: number
    ): Point2D => {
      const flexDeg = getAnatomicalKneeFlexDeg(hp, kn, ank);
      return placeAnkleAtKneeFlex(hp, kn, clamp(flexDeg, 0, 142), tibLen);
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
      // Allow max 18 deg posterior hip extension and up to 122 deg anterior hollow/L-sit flexion
      const clampedRelRad = clamp(relDeg, -18, 122) * DEG_TO_RAD;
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
                x: clamp(shoulder.x + deficitVec.x, -42, 20),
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
        head = pushHeadClearOfBar(
          shoulder,
          head,
          wrist,
          neckLen,
          anthro.heightCm,
          { x: -1, y: -0.25 },
          2.2
        );
        const pullSkull = getTrueSkullAndNeckCm(shoulder, head, anthro.heightCm);
        const reqPullSkull = pullSkull.skullRadiusCm + 2.5;
        const dSkBar = Math.hypot(
          pullSkull.skullCenter.x - wrist.x,
          pullSkull.skullCenter.y - wrist.y
        );
        if (dSkBar < reqPullSkull || Math.hypot(head.x - wrist.x, head.y - wrist.y) < 11.4) {
          const shiftBack = Math.max(2.5, reqPullSkull - dSkBar + 1.5);
          shoulder = clampToAnnulus(
            wrist,
            {
              x: clamp(shoulder.x - shiftBack, -42, 20),
              y: Math.min(shoulder.y - 1.0, wrist.y - 4.5),
            },
            minReachSag,
            maxReachSag
          );
          hip = clampPullupTorsoHip(shoulder, { x: hip.x - shiftBack * 0.5, y: hip.y });
          updateHeadFromTorso(shoulder, hip);
          head = pushHeadClearOfBar(
            shoulder,
            head,
            wrist,
            neckLen,
            anthro.heightCm,
            { x: -1, y: -0.25 },
            2.2
          );
        }
        head = clampToCircle(shoulder, head, neckLen);
      }
      hip = clampPullupTorsoHip(shoulder, hip);
    };

    const solvePullupElbowNow = () => {
      const pullGuess = clamp(
        (shoulder.y - (260 - (anthro.upperArmCm + forearmEff))) / 50,
        0,
        1
      );
      const armSolved = solveVerticalPullArm3D({
        shoulderX: shoulder.x,
        shoulderY: shoulder.y,
        shoulderZ: shoulderHalf,
        wristX: wrist.x,
        wristY: wrist.y,
        wristZ: handHalf,
        upperArmCm: anthro.upperArmCm,
        forearmEffCm: forearmEff,
        pullFactor: pullGuess,
        fault: getActiveFaults(settings),
        customElbowZCm,
        prevElbowOffset: {
          x: elbow.x - (shoulder.x + wrist.x) * 0.5,
          y: elbow.y - (shoulder.y + wrist.y) * 0.5,
        },
      });
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;
    };

    // Unified Gravitational Pendulum Equilibrium Engine for Hanging Pull-up:
    // Rotates the entire suspended body (shoulder, head, hip, knee, ankle) as a coupled
    // pendulum around the rigid bar pivot wrist=(0, 260) so total System CoM (body + dip belt)
    // settles directly underneath the bar (sysCoM.x === 0), while conserving 100% of bone
    // lengths, anatomical hip/knee joint angles, and bar clearance.
    const enforcePullupPendulumEquilibrium = () => {
      const rotAroundBar = (pt: Point2D, rad: number): Point2D => {
        const c = Math.cos(rad);
        const s = Math.sin(rad);
        const dx = pt.x - wrist.x;
        const dy = pt.y - wrist.y;
        return {
          x: wrist.x + dx * c - dy * s,
          y: wrist.y + dx * s + dy * c,
        };
      };

      let totalLegDeltaDeg = 0;
      for (let pass = 0; pass < 8; pass++) {
        solvePullupElbowNow();
        computePullupFeet(ankle, knee);
        const bCoM = computeBodyCoM({
          head,
          shoulder,
          hip,
          elbow,
          wrist,
          knee,
          ankle,
          footToe,
        });
        const sCoM = computeSystemCoM(bCoM, bwKgPull, hip, addedKgPull);
        if (Math.abs(sCoM.x) < 0.25) break;

        // Exact closed-form pendulum rotation angle bringing sCoM.x -> 0 around bar pivot
        const rawPhi = -Math.atan2(sCoM.x - wrist.x, Math.max(24, wrist.y - sCoM.y));
        const curTorsoAngle = Math.atan2(hip.x - shoulder.x, Math.max(1e-3, -(hip.y - shoulder.y)));
        const minDeltaPhi = -MAX_FWD_LEAN_RAD - curTorsoAngle;
        const maxDeltaPhi = MAX_BACK_LEAN_RAD - curTorsoAngle;
        let stepPhi = clamp(rawPhi, minDeltaPhi, maxDeltaPhi);
        stepPhi = clamp(stepPhi, -34 * DEG_TO_RAD, 34 * DEG_TO_RAD);

        const prevKneeFlex = clamp(getAnatomicalKneeFlexDeg(hip, knee, ankle), 0, 142);

        if (Math.abs(stepPhi) >= 0.002) {
          const candSh = rotAroundBar(shoulder, stepPhi);
          if (candSh.y > wrist.y - 4.5) {
            stepPhi *= 0.4;
          }

          shoulder = rotAroundBar(shoulder, stepPhi);
          head = rotAroundBar(head, stepPhi);
          hip = rotAroundBar(hip, stepPhi);
          knee = rotAroundBar(knee, stepPhi);
          ankle = rotAroundBar(ankle, stepPhi);

          // Enforce strict bar non-penetration & preserve exact bone lengths and knee hinge
          const shBeforeClear = { ...shoulder };
          const hipBeforeClear = { ...hip };
          enforcePullupBarNoPierce();
          const clearShiftX = hip.x - hipBeforeClear.x;
          const clearShiftY = hip.y - hipBeforeClear.y;
          if (
            Math.hypot(clearShiftX, clearShiftY) > 0.05 ||
            Math.hypot(shoulder.x - shBeforeClear.x, shoulder.y - shBeforeClear.y) > 0.05
          ) {
            knee = clampPullupThighToTorso(
              hip,
              clampToCircle(hip, { x: knee.x + clearShiftX, y: knee.y + clearShiftY }, effFemur),
              shoulder,
              effFemur
            );
            ankle = placeAnkleAtKneeFlex(hip, knee, prevKneeFlex, effTibia);
          } else {
            knee = clampToCircle(hip, knee, effFemur);
            ankle = clampAnatomicalKneeShin(hip, knee, ankle, effTibia);
          }
        }

        // If torso lean or bar clearance saturates while CoM is still off-center, smoothly counter-swing
        // the femur at the hip (capped at ±10° total per drag step to prevent sudden leg kicks!)
        if (pass >= 3 && Math.abs(totalLegDeltaDeg) < 10) {
          solvePullupElbowNow();
          computePullupFeet(ankle, knee);
          const sCoM2 = computeSystemCoM(
            computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle, footToe }),
            bwKgPull,
            hip,
            addedKgPull
          );
          if (Math.abs(sCoM2.x) > 1.2) {
            const upX = (shoulder.x - hip.x) / Math.max(1e-4, Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y));
            const upY = (shoulder.y - hip.y) / Math.max(1e-4, Math.hypot(shoulder.x - hip.x, shoulder.y - hip.y));
            const antX = upY;
            const antY = -upX;
            const kx = knee.x - hip.x;
            const ky = knee.y - hip.y;
            const kLen = Math.max(1e-4, Math.hypot(kx, ky));
            const curRelDeg = Math.atan2((kx * antX + ky * antY) / kLen, (kx * -upX + ky * -upY) / kLen) * RAD_TO_DEG;
            const remBudget = 10 - Math.abs(totalLegDeltaDeg);
            const deltaLegDeg = clamp(-sCoM2.x * 1.4, -Math.min(4, remBudget), Math.min(4, remBudget));
            totalLegDeltaDeg += deltaLegDeg;
            const nextRelRad = clamp(curRelDeg + deltaLegDeg, -18, 122) * DEG_TO_RAD;
            knee = {
              x: hip.x + effFemur * (Math.cos(nextRelRad) * -upX + Math.sin(nextRelRad) * antX),
              y: hip.y + effFemur * (Math.cos(nextRelRad) * -upY + Math.sin(nextRelRad) * antY),
            };
            ankle = placeAnkleAtKneeFlex(hip, knee, prevKneeFlex, effTibia);
          }
        }
      }
      solvePullupElbowNow();
    };

    if (jointId === 'shoulder') {
      const prevHipOffset = { x: hip.x - shoulder.x, y: hip.y - shoulder.y };
      const prevKneeFlex = clamp(
        getAnatomicalKneeFlexDeg(prevJoints.hip, prevJoints.knee!, prevJoints.ankle!),
        0,
        142
      );
      const nextSh = clampToAnnulus(
        wrist,
        { x: clamp(targetSagCm.x, -24, 12), y: Math.min(wrist.y - 4.5, targetSagCm.y) },
        minReachSag,
        maxReachSag
      );
      shoulder = nextSh;
      const prevHipTarget = { x: shoulder.x + prevHipOffset.x, y: shoulder.y + prevHipOffset.y };
      hip = clampPullupTorsoHip(shoulder, prevHipTarget);
      enforcePullupBarNoPierce();

      // Always preserve existing bent-knee leg flexion smoothly (zero sudden straightening snap!)
      const dHip = { x: hip.x - prevJoints.hip.x, y: hip.y - prevJoints.hip.y };
      knee = clampPullupThighToTorso(
        hip,
        clampToCircle(hip, { x: knee.x + dHip.x, y: knee.y + dHip.y }, effFemur),
        shoulder,
        effFemur
      );
      ankle = placeAnkleAtKneeFlex(hip, knee, prevKneeFlex, effTibia);
      enforcePullupPendulumEquilibrium();
    } else if (jointId === 'hip') {
      const prevKneeFlex = clamp(
        getAnatomicalKneeFlexDeg(prevJoints.hip, prevJoints.knee!, prevJoints.ankle!),
        0,
        142
      );
      hip = clampPullupTorsoHip(shoulder, targetSagCm);
      enforcePullupBarNoPierce();

      // Always preserve existing leg posture smoothly and settle hanging pendulum under the bar
      const dHip = { x: hip.x - prevJoints.hip.x, y: hip.y - prevJoints.hip.y };
      knee = clampPullupThighToTorso(
        hip,
        clampToCircle(hip, { x: knee.x + dHip.x, y: knee.y + dHip.y }, effFemur),
        shoulder,
        effFemur
      );
      ankle = placeAnkleAtKneeFlex(hip, knee, prevKneeFlex, effTibia);
      enforcePullupPendulumEquilibrium();
    } else if (jointId === 'knee') {
      manualLegsLock = true;
      // Preserve existing anatomical knee flexion angle (strictly [0°, 142°]) so shin NEVER hyperextends!
      const prevKneeFlex = clamp(
        getAnatomicalKneeFlexDeg(prevJoints.hip, prevJoints.knee!, prevJoints.ankle!),
        0,
        142
      );
      let nextKn = clampToCircle(hip, targetSagCm, effFemur);
      nextKn = clampPullupThighToTorso(hip, nextKn, shoulder, effFemur);
      nextKn = pushOutOfCircle(nextKn, wrist, 10.5, { x: 1, y: -1 });
      nextKn = clampPullupThighToTorso(hip, clampToCircle(hip, nextKn, effFemur), shoulder, effFemur);
      knee = nextKn;
      ankle = placeAnkleAtKneeFlex(hip, knee, prevKneeFlex, effTibia);
      ankle = pushOutOfCircle(ankle, wrist, 8.5, { x: 1, y: -1 });
      ankle = clampAnatomicalKneeShin(hip, knee, ankle, effTibia);

      // Adapt the entire hanging body around the bar so total System CoM stays balanced under wrist!
      enforcePullupPendulumEquilibrium();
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
      // bendSign = +1 guarantees human anterior knee flexion (kneecap forward, heel flexes back)
      let nextKn = solveTwoLinkIK(hip, nextAnk, effFemur, effTibia, 1);
      const clampedKn = clampPullupThighToTorso(hip, nextKn, shoulder, effFemur);
      if (Math.hypot(clampedKn.x - nextKn.x, clampedKn.y - nextKn.y) > 0.25) {
        nextKn = clampedKn;
      }
      // Strictly enforce human posterior-only knee hinge [0°, 142°] — ZERO hyperextension possible!
      nextAnk = clampAnatomicalKneeShin(hip, nextKn, nextAnk, effTibia);
      knee = nextKn;
      ankle = nextAnk;

      // Adapt the entire hanging body around the bar so total System CoM stays balanced under wrist!
      enforcePullupPendulumEquilibrium();
    } else {
      // Bar / wrist fixed on pull-up bar
      solvePullupElbowNow();
    }

    computePullupFeet(ankle, knee);
    barPosition = { ...shoulder };
  } else if (exerciseId === 'crunch') {
    const matTopY = 2.0;
    const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
    const massScale = clamp(Math.pow(Math.max(45, anthro.bodyWeightKg) / 72, 0.28), 0.88, 1.22);
    const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
    const armPos = settings.crunchArmPos ?? 'chest';
    const addedKg = clamp(settings.crunchAddedKg ?? 0, 0, 25);

    const minHipY = matTopY + 7.6 * massScale;
    const minShY = matTopY + 8.6 * chestScaleX;
    const ankleY = matTopY + 7.0;

    const placeCrunchHeadAndArms = (sh: Point2D, hp: Point2D, updateWrist: boolean) => {
      const chordElevRad = Math.atan2(sh.y - hp.y, Math.max(1e-3, sh.x - hp.x));
      const chordElevDeg = chordElevRad * RAD_TO_DEG;
      const situpBlend =
        hasTechnicalFault(settings, 'hip_flexor_situp')
          ? 1
          : clamp((chordElevDeg - (spineMobDeg * 0.68 + 2)) / 14, 0, 1);
      const curlFlexRad = clamp(chordElevRad * 1.56, 0, spineMobDeg * DEG_TO_RAD);
      const situpFlexRad = clamp(chordElevRad * 0.24, 0, 12 * DEG_TO_RAD);
      const spineFlexRad = lerp(curlFlexRad, situpFlexRad, situpBlend);
      const upperTanRad = clamp(
        chordElevRad + spineFlexRad * lerp(0.45, 0.05, situpBlend),
        0,
        1.32
      );
      const tanX = Math.cos(upperTanRad);
      const tanY = Math.sin(upperTanRad);
      const antX = -tanY;
      const antY = tanX;

      const headAngleRad =
        upperTanRad + (hasTechnicalFault(settings, 'neck_pull') ? 0.48 : 0.14);
      head = {
        x: sh.x + 15.2 * Math.cos(headAngleRad),
        y: Math.max(matTopY + 9.0, sh.y + 15.2 * Math.sin(headAngleRad)),
      };

      const enforceCrunchPlateClearance = (
        rawTarget: Point2D,
        refElbow: Point2D | null,
        isManualDrag: boolean
      ): Point2D => {
        const minWristY = matTopY + 5.5;
        const crunchMinReach = Math.max(minReachSag, 14.5);
        let w: Point2D = { x: rawTarget.x, y: Math.max(minWristY, rawTarget.y) };
        for (let pass = 0; pass < 4; pass++) {
          if (addedKg > 0) {
            w = pushCrunchWristOutOfBody(
              w,
              hp,
              knee,
              sh,
              head,
              refElbow,
              anthro,
              addedKg,
              matTopY,
              armPos,
              isManualDrag
            );
          }
          const beforeClamp = { ...w };
          w = clampToAnnulus(sh, w, crunchMinReach, maxReachSag);
          // If arm-reach clamping pulled the plate back into skull/neck/torso, sweep elevation upward
          // along the exact reach arc around shoulder into open air!
          if (
            addedKg > 0 &&
            Math.hypot(w.x - beforeClamp.x, w.y - beforeClamp.y) > 0.35
          ) {
            const rArc = clamp(Math.hypot(w.x - sh.x, w.y - sh.y), crunchMinReach, maxReachSag);
            let ang = Math.atan2(w.y - sh.y, w.x - sh.x);
            const targetUp = Math.PI * 0.5;
            for (let step = 0; step < 12; step++) {
              const cand: Point2D = {
                x: sh.x + rArc * Math.cos(ang),
                y: sh.y + rArc * Math.sin(ang),
              };
              const test = pushCrunchWristOutOfBody(
                cand,
                hp,
                knee,
                sh,
                head,
                refElbow,
                anthro,
                addedKg,
                matTopY,
                armPos,
                isManualDrag
              );
              if (Math.hypot(test.x - cand.x, test.y - cand.y) < 0.25) {
                w = cand;
                break;
              }
              // Step elevation angle smoothly toward ceiling (pi/2) where space above body is always open
              const delta = targetUp - ang;
              ang += clamp(delta, -0.18, 0.18);
              w = {
                x: sh.x + rArc * Math.cos(ang),
                y: sh.y + rArc * Math.sin(ang),
              };
            }
          }
          if (w.y < minWristY) {
            const dy = minWristY - sh.y;
            const dxSign = w.x >= sh.x ? 1 : -1;
            const absDx = Math.abs(w.x - sh.x);
            const minDx = Math.sqrt(Math.max(0, crunchMinReach * crunchMinReach - dy * dy));
            const maxDx = Math.sqrt(Math.max(0, maxReachSag * maxReachSag - dy * dy));
            w = {
              x: sh.x + dxSign * clamp(absDx, minDx, Math.max(minDx, maxDx)),
              y: minWristY,
            };
          }
        }
        return w;
      };

      const solveCrunchElbowForWrist = (wPt: Point2D, smoothFromPrev: boolean) => {
        let solved = solveCrunchArm3D(
          sh.x,
          sh.y,
          shoulderHalf,
          wPt.x,
          wPt.y,
          handHalf,
          anthro.upperArmCm,
          anthro.forearmCm,
          armPos,
          upperTanRad
        );
        if (smoothFromPrev || solved.y < 5.5) {
          const blendTarget = smoothFromPrev
            ? {
                x: lerp(elbow.x, solved.x, 0.25),
                y: Math.max(6.0, lerp(elbow.y, Math.max(6.0, solved.y), 0.25)),
              }
            : { x: solved.x, y: Math.max(6.0, solved.y) };
          const blendZ = smoothFromPrev ? lerp(solvedElbowZ, solved.z, 0.25) : solved.z;
          const continuous = solveCustomElbowPoint(
            'crunch',
            anthro,
            settings,
            sh,
            wPt,
            elbow,
            solvedElbowZ,
            blendTarget,
            blendZ
          );
          solved = {
            x: continuous.elbow.x,
            y: continuous.elbow.y,
            z: continuous.customElbowZCm,
            elbowDeg: continuous.elbowDeg,
          };
        }
        return solved;
      };

      if (updateWrist) {
        let rawW: Point2D;
        if (armPos === 'head') {
          rawW = computeCrunchHeadWrist(
            sh,
            head,
            headAngleRad,
            anthro.heightCm,
            addedKg,
            matTopY,
            hasTechnicalFault(settings, 'neck_pull')
          );
        } else if (armPos === 'overhead') {
          const extReach = Math.min(maxReachSag * 0.91, (anthro.upperArmCm + anthro.forearmCm) * 0.88);
          const armElev = upperTanRad + 10 * DEG_TO_RAD;
          rawW = {
            x: sh.x + extReach * Math.cos(armElev),
            y: Math.max(matTopY + 6.5, sh.y + extReach * Math.sin(armElev)),
          };
        } else {
          const { thicknessCm: chestPlateThick } = getCrunchPlateDimensionsCm(addedKg);
          const chestOff = 12.6 * chestScaleX + (addedKg > 0 ? chestPlateThick * 0.5 + 2.4 : 0);
          rawW = {
            x: sh.x - 14.5 * tanX + chestOff * antX,
            y: Math.max(matTopY + 12.0, sh.y - 14.5 * tanY + chestOff * antY),
          };
        }
        wrist = enforceCrunchPlateClearance(rawW, null, false);
      } else {
        wrist = enforceCrunchPlateClearance(wrist, elbow, true);
      }

      // Solve elbow and run one synced verification pass so the final plate normal (derived from final elbow) is 100% clear!
      let armSolved = solveCrunchElbowForWrist(wrist, !updateWrist);
      if (addedKg > 0) {
        const syncedWrist = enforceCrunchPlateClearance(
          wrist,
          { x: armSolved.x, y: armSolved.y },
          !updateWrist
        );
        if (Math.hypot(syncedWrist.x - wrist.x, syncedWrist.y - wrist.y) > 0.2) {
          wrist = syncedWrist;
          armSolved = solveCrunchElbowForWrist(wrist, !updateWrist);
        }
      }
      elbow = { x: armSolved.x, y: armSolved.y };
      measuredElbowDeg = armSolved.elbowDeg;
      solvedElbowZ = armSolved.z;
    };

    if (jointId === 'shoulder') {
      // Curl/extend upper torso along physiological arc (up to spineMobilityDeg or sit-up ~54°)
      const maxElevRad = Math.max(spineMobDeg * 0.68, 48) * DEG_TO_RAD;
      const desiredAngle = Math.atan2(targetSagCm.y - hip.y, Math.max(4, targetSagCm.x - hip.x));
      const minElevRad = Math.asin(clamp((minShY - hip.y) / anthro.torsoCm, -0.1, 0.15));
      const clampedAngle = clamp(desiredAngle, minElevRad, maxElevRad);
      // Natural chord shortening as thoracic spine curls
      const curlFrac = clamp((clampedAngle - minElevRad) / Math.max(0.25, maxElevRad - minElevRad), 0, 1);
      const effectiveChord = anthro.torsoCm * lerp(1.0, 0.94, curlFrac);
      shoulder = {
        x: hip.x + effectiveChord * Math.cos(clampedAngle),
        y: Math.max(minShY, hip.y + effectiveChord * Math.sin(clampedAngle)),
      };
      placeCrunchHeadAndArms(shoulder, hip, true);
    } else if (jointId === 'hip') {
      const clampedHip: Point2D = {
        x: clamp(targetSagCm.x, -26, 2),
        y: clamp(targetSagCm.y, minHipY, minHipY + 8),
      };
      const constrainedHip = clampToAnnulus(
        ankle,
        clampedHip,
        Math.abs(effFemur - effTibia) + 4,
        effFemur + effTibia - 2.5
      );
      const dx = constrainedHip.x - hip.x;
      const dy = constrainedHip.y - hip.y;
      hip = constrainedHip;
      knee = solveTwoLinkIK(hip, ankle, effFemur, effTibia, -1);
      shoulder = { x: shoulder.x + dx, y: Math.max(minShY, shoulder.y + dy) };
      placeCrunchHeadAndArms(shoulder, hip, true);
    } else if (jointId === 'knee') {
      const desiredKnee = clampToCircle(
        hip,
        {
          x: clamp(targetSagCm.x, hip.x - effFemur * 0.98, hip.x - effFemur * 0.2),
          y: Math.max(matTopY + 14, targetSagCm.y),
        },
        effFemur
      );
      // Slide ankle cleanly along the floor mat so exact effTibia is conserved
      const dyKneeAnkle = desiredKnee.y - ankleY;
      if (dyKneeAnkle < effTibia - 1.5) {
        knee = desiredKnee;
        const dxAnk = Math.sqrt(Math.max(16, effTibia * effTibia - dyKneeAnkle * dyKneeAnkle));
        ankle = { x: knee.x - dxAnk, y: ankleY };
        footHeel = { x: ankle.x + 5, y: matTopY };
        footToe = { x: ankle.x - 15, y: matTopY };
      }
      placeCrunchHeadAndArms(shoulder, hip, false);
    } else {
      // Dragging wrist / plate in Crunch glides the solid plate cleanly around skull, neck,
      // chest/abdomen, thighs, and floor mat while maintaining exact 3D arm reach!
      wrist = { x: targetSagCm.x, y: Math.max(matTopY + 5.5, targetSagCm.y) };
      placeCrunchHeadAndArms(shoulder, hip, false);
    }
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
