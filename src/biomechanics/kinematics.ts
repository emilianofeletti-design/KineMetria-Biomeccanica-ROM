import {
  Anthropometrics,
  BenchGrip,
  BilateralCompensation,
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
  hipMobilityDeg: 125,
  shoulderMobilityDeg: 180,
  spineMobilityDeg: 45,
  ankleAsymmetryDeg: 0,
  unilateralBiasPct: 0,
  technicalFault: 'none',
  barbellLoadKg: 100,
  pullupAddedKg: 0,
  crunchArmPos: 'chest',
  crunchAddedKg: 0,
  crunchStanceWidthCm: 34,
};

export function computeBilateralCompensation(
  exerciseId: ExerciseId,
  settings: ExerciseSettings,
  depthFactor: number
): BilateralCompensation {
  const ankleAsym = clamp(settings.ankleAsymmetryDeg ?? 0, -12, 12);
  const biasPct = clamp(settings.unilateralBiasPct ?? 0, -25, 25);
  const biasNorm = biasPct / 25;
  const baseAnkle = clamp(settings.ankleMobilityDeg ?? 34, 16, 44);
  const heelWedge = clamp(settings.squatHeelLiftCm ?? 0, 0, 2.5);

  let pelvisShiftZCm = 0;
  let torsoCounterShiftZCm = 0;
  let leftHeelLiftCm = 0;
  let rightHeelLiftCm = 0;
  let leftKneeExtraValgusCm = 0;
  let rightKneeExtraValgusCm = 0;
  let barRollDeg = 0;
  let leftArmDropCm = 0;
  let rightArmDropCm = 0;
  let leftElbowFlareExtraCm = 0;
  let rightElbowFlareExtraCm = 0;
  const notes: string[] = [];

  if (exerciseId === 'squat') {
    const leftMob = clamp(baseAnkle - (ankleAsym < 0 ? Math.abs(ankleAsym) : 0) + heelWedge * 4.2, 10, 48);
    const rightMob = clamp(baseAnkle - (ankleAsym > 0 ? Math.abs(ankleAsym) : 0) + heelWedge * 4.2, 10, 48);
    const reqAnkleDeg =
      (settings.squatDepth === 'deep' ? 29 : settings.squatDepth === 'parallel' ? 23.5 : 17.5) *
      (settings.squatBarPos === 'low' ? 0.8 : 1.0);
    const activePhase = smoothstep(0.22, 1.0, depthFactor);
    const leftDef = Math.max(0, reqAnkleDeg - leftMob) * activePhase;
    const rightDef = Math.max(0, reqAnkleDeg - rightMob) * activePhase;

    // Lateral hip shift away from stiffer ankle and toward dominant drive leg
    const ankleShiftZ = -(ankleAsym / 12) * 5.0 * activePhase;
    const biasShiftZ = biasNorm * 5.2 * (0.25 + 0.75 * depthFactor);
    pelvisShiftZCm = clamp(ankleShiftZ + biasShiftZ, -6.8, 6.8);
    torsoCounterShiftZCm = pelvisShiftZCm * 0.42;

    const symLift = heelWedge < 1.2 ? clamp(Math.min(leftDef, rightDef) * 0.38, 0, 3.6) : 0;
    leftHeelLiftCm = clamp(symLift + Math.max(0, leftDef - rightDef) * 0.38, 0, 3.8);
    rightHeelLiftCm = clamp(symLift + Math.max(0, rightDef - leftDef) * 0.38, 0, 3.8);

    leftKneeExtraValgusCm = clamp(
      ((ankleAsym < 0 ? Math.abs(ankleAsym) / 12 : 0) * 3.0 + (biasNorm > 0 ? biasNorm * 2.5 : 0)) *
        depthFactor,
      0,
      4.5
    );
    rightKneeExtraValgusCm = clamp(
      ((ankleAsym > 0 ? Math.abs(ankleAsym) / 12 : 0) * 3.0 + (biasNorm < 0 ? Math.abs(biasNorm) * 2.5 : 0)) *
        depthFactor,
      0,
      4.5
    );
    barRollDeg = clamp(-ankleShiftZ * 0.28 + biasNorm * 2.2, -4.5, 4.5);

    if (Math.abs(ankleAsym) >= 4 && activePhase > 0.2) {
      notes.push(
        ankleAsym > 0
          ? `Caviglia DX più rigida (${Math.round(rightMob)}°): bacino shiftato a SX e tallone DX compensato`
          : `Caviglia SX più rigida (${Math.round(leftMob)}°): bacino shiftato a DX e tallone SX compensato`
      );
    } else if (symLift > 0.45) {
      notes.push('Caviglia rigida: sollevamento compensatorio del tallone in buca');
    }
    if (Math.abs(biasPct) >= 8) {
      notes.push(
        biasPct > 0
          ? `Spinta asimmetrica (+${biasPct}% DX): sovraccarico su anca e ginocchio destro`
          : `Spinta asimmetrica (+${Math.abs(biasPct)}% SX): sovraccarico su anca e ginocchio sinistro`
      );
    }
  } else if (exerciseId === 'deadlift') {
    const setupWeight = 1 - 0.55 * depthFactor;
    pelvisShiftZCm = clamp((biasNorm * 4.8 - (ankleAsym / 12) * 2.0) * setupWeight, -5.8, 5.8);
    torsoCounterShiftZCm = pelvisShiftZCm * 0.48;
    barRollDeg = clamp(biasNorm * 2.4 * (0.35 + 0.65 * depthFactor), -3.5, 3.5);
    leftKneeExtraValgusCm = biasNorm > 0 ? biasNorm * 2.2 * setupWeight : 0;
    rightKneeExtraValgusCm = biasNorm < 0 ? Math.abs(biasNorm) * 2.2 * setupWeight : 0;
    if (Math.abs(biasPct) >= 8) {
      notes.push(
        biasPct > 0
          ? `Tirata asimmetrica (+${biasPct}% DX): leggera inclinazione del bilanciere e rotazione pelvica`
          : `Tirata asimmetrica (+${Math.abs(biasPct)}% SX): leggera inclinazione del bilanciere e rotazione pelvica`
      );
    }
  } else if (exerciseId === 'bench') {
    // In 3D supine Bench (head +X, chest +Y), anatomical SX = +Z (frontal[1]) and anatomical DX = -Z (frontal[0])
    pelvisShiftZCm = clamp(-biasNorm * 2.0, -2.4, 2.4);
    torsoCounterShiftZCm = pelvisShiftZCm * 0.65;
    barRollDeg = clamp(-biasNorm * 4.4 * (0.35 + 0.65 * depthFactor), -4.8, 4.8);
    rightArmDropCm = biasNorm > 0 ? -biasNorm * 2.4 * depthFactor : 0;
    leftArmDropCm = biasNorm < 0 ? -Math.abs(biasNorm) * 2.4 * depthFactor : 0;
    rightElbowFlareExtraCm = biasNorm > 0 ? biasNorm * 4.0 * depthFactor : 0;
    leftElbowFlareExtraCm = biasNorm < 0 ? Math.abs(biasNorm) * 4.0 * depthFactor : 0;
    if (Math.abs(biasPct) >= 8) {
      notes.push(
        biasPct > 0
          ? `Spinta asimmetrica (+${biasPct}% DX): ritardo braccio SX e compenso deltoide/cuffia`
          : `Spinta asimmetrica (+${Math.abs(biasPct)}% SX): ritardo braccio DX e compenso deltoide/cuffia`
      );
    }
  } else if (exerciseId === 'ohp') {
    pelvisShiftZCm = clamp(biasNorm * 3.2, -3.8, 3.8);
    torsoCounterShiftZCm = pelvisShiftZCm * 0.65;
    barRollDeg = clamp(biasNorm * 4.4 * (0.35 + 0.65 * depthFactor), -4.8, 4.8);
    leftArmDropCm = biasNorm > 0 ? -biasNorm * 2.4 * depthFactor : 0;
    rightArmDropCm = biasNorm < 0 ? -Math.abs(biasNorm) * 2.4 * depthFactor : 0;
    leftElbowFlareExtraCm = biasNorm > 0 ? biasNorm * 4.0 * depthFactor : 0;
    rightElbowFlareExtraCm = biasNorm < 0 ? Math.abs(biasNorm) * 4.0 * depthFactor : 0;
    if (Math.abs(biasPct) >= 8) {
      notes.push(
        biasPct > 0
          ? `Spinta asimmetrica (+${biasPct}% DX): ritardo braccio SX e compenso deltoide/cuffia`
          : `Spinta asimmetrica (+${Math.abs(biasPct)}% SX): ritardo braccio DX e compenso deltoide/cuffia`
      );
    }
  } else if (exerciseId === 'crunch') {
    // Supine crunch: lateral bias shifts upper trunk slightly toward dominant oblique side
    pelvisShiftZCm = clamp(-biasNorm * 1.4 * depthFactor, -2.0, 2.0);
    torsoCounterShiftZCm = clamp(-biasNorm * 3.2 * depthFactor, -4.0, 4.0);
    if (Math.abs(biasPct) >= 8) {
      notes.push(
        biasPct > 0
          ? `Flessione asimmetrica (+${biasPct}% DX): maggiore reclutamento obliquo destro e lieve deviazione toracica`
          : `Flessione asimmetrica (+${Math.abs(biasPct)}% SX): maggiore reclutamento obliquo sinistro e lieve deviazione toracica`
      );
    }
  } else {
    // Pull-up
    pelvisShiftZCm = clamp(biasNorm * 5.6 * (0.3 + 0.7 * depthFactor), -6.2, 6.2);
    torsoCounterShiftZCm = clamp(biasNorm * 4.2 * (0.3 + 0.7 * depthFactor), -4.8, 4.8);
    leftElbowFlareExtraCm = biasNorm > 0 ? biasNorm * 3.8 * depthFactor : 0;
    rightElbowFlareExtraCm = biasNorm < 0 ? Math.abs(biasNorm) * 3.8 * depthFactor : 0;
    if (Math.abs(biasPct) >= 8) {
      notes.push(
        biasPct > 0
          ? `Trazione asimmetrica (+${biasPct}% DX): deriva laterale verso il braccio destro`
          : `Trazione asimmetrica (+${Math.abs(biasPct)}% SX): deriva laterale verso il braccio sinistro`
      );
    }
  }

  return {
    pelvisShiftZCm,
    torsoCounterShiftZCm,
    leftHeelLiftCm,
    rightHeelLiftCm,
    leftKneeExtraValgusCm,
    rightKneeExtraValgusCm,
    barRollDeg,
    leftArmDropCm,
    rightArmDropCm,
    leftElbowFlareExtraCm,
    rightElbowFlareExtraCm,
    compensationSummary: notes.length > 0 ? notes[0] : undefined,
  };
}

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
  crunch: [
    { id: 'none', label: 'Forma Corretta', shortLabel: 'Corretta' },
    { id: 'neck_pull', label: 'Trazione Cervicale', shortLabel: 'Collo' },
    { id: 'hip_flexor_situp', label: 'Sit-Up Rigido (Ileopsoas)', shortLabel: 'Sit-Up' },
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

/**
 * Computes Crunch 'head' (Nuca) wrist/hand target in sagittal cm:
 * - Bodyweight (0 kg): fingertips rest beside the ears/occiput (hands sit laterally outside the skull at ±13.5 cm).
 * - Weighted (> 0 kg): weight plate is cradled cleanly behind the skull crown (normal tilted 18° toward face/ceiling),
 *   strictly clearing both the 3D BodyParts3D cranium volume and the floor mat at every curl angle and plate weight.
 */
export function computeCrunchHeadWrist(
  shoulder: Point2D,
  head: Point2D,
  headAngleRad: number,
  heightCm: number,
  addedKg: number,
  matTopY: number,
  isNeckPullFault: boolean
): Point2D {
  const hDirX = Math.cos(headAngleRad);
  const hDirY = Math.sin(headAngleRad);
  const hAntX = -hDirY;
  const hAntY = hDirX;

  if (addedKg <= 0) {
    if (isNeckPullFault) {
      return {
        x: head.x - 3.6 * hDirX - 1.8 * hAntX,
        y: Math.max(matTopY + 5.5, head.y - 3.6 * hDirY - 1.8 * hAntY),
      };
    }
    return {
      x: head.x - 1.8 * hDirX + 1.8 * hAntX,
      y: Math.max(matTopY + 6.5, head.y - 1.8 * hDirY + 1.8 * hAntY),
    };
  }

  // Exact BodyParts3D cranium extent along NECK_HEAD axis (matches anatomyAtlas3d.ts heightScale)
  const hScale = clamp((heightCm || 176) / 168, 0.88, 1.2);
  const sCrown = 31.8 * hScale;
  const { radiusCm, thicknessCm } = getCrunchPlateDimensionsCm(addedKg);

  // Plate cradles behind the crown with its normal tilted 18° anteriorly from headDir
  const tiltRad = 18 * DEG_TO_RAD;
  const plateNormRad = headAngleRad + tiltRad;
  const sCenter = sCrown + thicknessCm * 0.5 + 3.4;
  const aBase = isNeckPullFault ? 1.5 : 2.8;

  let wx = shoulder.x + sCenter * hDirX + aBase * hAntX;
  let wy = shoulder.y + sCenter * hDirY + aBase * hAntY;

  // Ensure the lowest rim of the tilted plate clears the exercise mat cleanly
  const downReach =
    radiusCm * Math.abs(Math.cos(plateNormRad)) +
    thicknessCm * 0.5 * Math.abs(Math.sin(plateNormRad));
  const minPlateY = matTopY + 1.6 + downReach;
  if (wy < minPlateY) {
    const liftY = minPlateY - wy;
    if (hAntY > 0.45) {
      const deltaA = liftY / hAntY;
      wx += deltaA * hAntX;
      wy += deltaA * hAntY;
    } else {
      wy = minPlateY;
    }
  }
  return { x: wx, y: wy };
}

/**
 * Single source of truth for the true 3D BodyParts3D cranium center, cranium radius,
 * and cervical neck capsule along the shoulder -> head axis (matches anatomyAtlas3d.ts).
 */
export function getTrueSkullAndNeckCm(
  shoulder: Point2D,
  head: Point2D,
  heightCm: number
): {
  hScale: number;
  hDir: Point2D;
  skullCenter: Point2D;
  skullRadiusCm: number;
  neckRadiusCm: number;
} {
  const hScale = clamp((heightCm || 176) / 168, 0.88, 1.2);
  const hDx = head.x - shoulder.x;
  const hDy = head.y - shoulder.y;
  const hLen = Math.max(1e-3, Math.hypot(hDx, hDy));
  const hDir: Point2D = { x: hDx / hLen, y: hDy / hLen };
  return {
    hScale,
    hDir,
    skullCenter: {
      x: shoulder.x + 21.2 * hScale * hDir.x,
      y: shoulder.y + 21.2 * hScale * hDir.y,
    },
    skullRadiusCm: 10.6 * hScale,
    neckRadiusCm: 6.4 * hScale,
  };
}

/**
 * Shared sagittal Crunch weight-plate normal vector used identically by kinematics,
 * interactive IK collision avoidance, and the 3D Three.js plate mesh.
 */
export function getCrunchPlateNormal2D(
  hip: Point2D,
  shoulder: Point2D,
  head: Point2D,
  elbow: Point2D | null,
  wrist: Point2D,
  armPos: 'chest' | 'head' | 'overhead',
  isManualPose: boolean
): { normal: Point2D; chestW: number; nucaW: number; overheadW: number } {
  const tDx = shoulder.x - hip.x;
  const tDy = shoulder.y - hip.y;
  const tLen = Math.max(1e-3, Math.hypot(tDx, tDy));
  const torsoDirX = tDx / tLen;
  const torsoDirY = tDy / tLen;
  let torsoNormX = -torsoDirY;
  let torsoNormY = torsoDirX;
  if (torsoNormY < 0) {
    torsoNormX = -torsoNormX;
    torsoNormY = -torsoNormY;
  }

  const hDx = head.x - shoulder.x;
  const hDy = head.y - shoulder.y;
  const hLen = Math.max(1e-3, Math.hypot(hDx, hDy));
  const headDirX = hDx / hLen;
  const headDirY = hDy / hLen;
  let headAntX = -headDirY;
  let headAntY = headDirX;
  if (headAntY < 0) {
    headAntX = -headAntX;
    headAntY = -headAntY;
  }
  const tilt18 = 18 * DEG_TO_RAD;
  const headNormX = headDirX * Math.cos(tilt18) + headAntX * Math.sin(tilt18);
  const headNormY = headDirY * Math.cos(tilt18) + headAntY * Math.sin(tilt18);

  let armNormX = torsoNormX;
  let armNormY = torsoNormY;
  if (elbow) {
    const fDx = wrist.x - elbow.x;
    const fDy = wrist.y - elbow.y;
    const fLen = Math.hypot(fDx, fDy);
    if (fLen > 1e-2) {
      armNormX = -fDy / fLen;
      armNormY = fDx / fLen;
      if (armNormY < 0) {
        armNormX = -armNormX;
        armNormY = -armNormY;
      }
    }
  }

  // Thorax center approximation along upper torso (~68% from hip to shoulder)
  const thoraxX = lerp(hip.x, shoulder.x, 0.68);
  const thoraxY = lerp(hip.y, shoulder.y, 0.68);
  const distFromChest = Math.hypot(wrist.x - thoraxX, wrist.y - thoraxY);

  const relX = wrist.x - shoulder.x;
  const relY = wrist.y - shoulder.y;
  const sMid = relX * headDirX + relY * headDirY;
  const aMid = relX * headAntX + relY * headAntY;

  let chestW = 1 - clamp((distFromChest - 20) / 12, 0, 1);
  let nucaW = 0;
  let overheadW = 0;
  if (armPos === 'head' && !isManualPose) {
    chestW = 0;
    nucaW = 1;
    overheadW = 0;
  } else if (armPos === 'chest' && !isManualPose) {
    chestW = 1;
    nucaW = 0;
    overheadW = 0;
  } else {
    const nucaZone =
      clamp((sMid - 22) / 8, 0, 1) *
      (1 - clamp((sMid - 43) / 8, 0, 1)) *
      (1 - clamp((aMid - 22) / 10, 0, 1));
    nucaW = (1 - chestW) * nucaZone;
    overheadW = (1 - chestW) * (1 - nucaZone);
  }

  let nx = torsoNormX * chestW + headNormX * nucaW + armNormX * overheadW;
  let ny = torsoNormY * chestW + headNormY * nucaW + armNormY * overheadW;
  const nLen = Math.hypot(nx, ny);
  if (nLen < 1e-4) {
    nx = headNormX;
    ny = headNormY;
  } else {
    nx /= nLen;
    ny /= nLen;
  }
  return { normal: { x: nx, y: ny }, chestW, nucaW, overheadW };
}

/**
 * Slides a Crunch weight plate (solid oriented disc of radiusCm x thicknessCm) cleanly outside
 * the ENTIRE supine mannequin volume: cranium, neck/throat, curved sternum/ribcage/abdomen,
 * pelvis, thighs/knees, and floor mat — eliminating decapitation or body-piercing in both
 * automatic cycles and manual dragging.
 */
export function pushCrunchWristOutOfBody(
  wrist: Point2D,
  hip: Point2D,
  knee: Point2D,
  shoulder: Point2D,
  head: Point2D,
  elbow: Point2D | null,
  anthro: Anthropometrics,
  addedKg: number,
  matTopY: number,
  armPos: 'chest' | 'head' | 'overhead',
  isManualPose: boolean
): Point2D {
  if (addedKg <= 0) return wrist;
  const { radiusCm, thicknessCm } = getCrunchPlateDimensionsCm(addedKg);
  const ht = thicknessCm * 0.5;
  const chestScaleX = clamp((anthro.chestDepthCm || 22) / 22.0, 0.82, 1.32);
  const massScale = clamp(Math.pow(Math.max(45, anthro.bodyWeightKg || 78) / 72, 0.28), 0.88, 1.22);
  const { skullCenter, skullRadiusCm, neckRadiusCm, hDir } = getTrueSkullAndNeckCm(
    shoulder,
    head,
    anthro.heightCm
  );
  const headAnt: Point2D = {
    x: -hDir.y >= 0 ? -hDir.y : hDir.y,
    y: hDir.x >= 0 ? hDir.x : -hDir.x,
  };

  // Build full anatomical obstacle spheres (cranium, cervical neck/throat, torso/chest/abdomen, thighs)
  const obstacles: { x: number; y: number; r: number; fallbackX: number; fallbackY: number }[] = [
    // 1. True 3D cranium volume
    {
      x: skullCenter.x,
      y: skullCenter.y,
      r: skullRadiusCm + 1.4,
      fallbackX: hDir.x * 0.6 + headAnt.x * 0.8,
      fallbackY: hDir.y * 0.6 + headAnt.y * 0.8,
    },
  ];
  // 2. Neck / throat / jaw spheres along shoulder -> skullCenter (blocks guillotine throat clipping!)
  for (let i = 1; i <= 3; i++) {
    const t = i / 4;
    obstacles.push({
      x: lerp(shoulder.x, skullCenter.x, t),
      y: lerp(shoulder.y, skullCenter.y, t),
      r: lerp(neckRadiusCm + 1.8, neckRadiusCm + 1.4, t),
      fallbackX: headAnt.x,
      fallbackY: Math.max(0.6, headAnt.y),
    });
  }
  // 3. Spine / ribcage / sternum / abdomen / pelvis spheres along hip -> shoulder
  const tDx = shoulder.x - hip.x;
  const tDy = shoulder.y - hip.y;
  const tLen = Math.max(1e-3, Math.hypot(tDx, tDy));
  let torsoAntX = -tDy / tLen;
  let torsoAntY = tDx / tLen;
  if (torsoAntY < 0) {
    torsoAntX = -torsoAntX;
    torsoAntY = -torsoAntY;
  }
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    const rad = lerp(9.8 * massScale, 11.4 * chestScaleX, smoothstep(0.15, 0.72, t));
    obstacles.push({
      x: lerp(hip.x, shoulder.x, t),
      y: lerp(hip.y, shoulder.y, t),
      r: rad,
      fallbackX: torsoAntX,
      fallbackY: Math.max(0.7, torsoAntY),
    });
  }
  // 4. Thighs / knees spheres along hip -> knee
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    obstacles.push({
      x: lerp(hip.x, knee.x, t),
      y: lerp(hip.y, knee.y, t),
      r: lerp(9.0 * massScale, 6.4, t),
      fallbackX: 0.25,
      fallbackY: 0.96,
    });
  }

  let out: Point2D = { ...wrist };
  for (let pass = 0; pass < 8; pass++) {
    const { normal } = getCrunchPlateNormal2D(
      hip,
      shoulder,
      head,
      elbow,
      out,
      armPos,
      isManualPose
    );
    const tx = -normal.y;
    const ty = normal.x;
    const downReach = radiusCm * Math.abs(normal.x) + ht * Math.abs(normal.y);
    const minPlateY = matTopY + 1.4 + downReach;

    // Solid-disc vs sphere exact shortest distance in sagittal cross-section
    for (const obs of obstacles) {
      const dx = obs.x - out.x;
      const dy = obs.y - out.y;
      const dN = dx * normal.x + dy * normal.y;
      const dT = dx * tx + dy * ty;
      const cN = clamp(dN, -ht, ht);
      const cT = clamp(dT, -radiusCm, radiusCm);
      const sepN = dN - cN;
      const sepT = dT - cT;
      const dist = Math.hypot(sepN, sepT);
      if (dist < obs.r) {
        const deficit = obs.r - dist + 0.25;
        if (dist > 1e-3) {
          // Vector pointing away from obstacle center
          let pushX = -(sepN * normal.x + sepT * tx) / dist;
          let pushY = -(sepN * normal.y + sepT * ty) / dist;
          // Never squeeze the plate downward into the mat underneath the skull/neck/torso!
          if (pushY < 0 && out.y - Math.abs(pushY) * deficit < minPlateY + 1.5) {
            const fl = Math.max(1e-3, Math.hypot(obs.fallbackX, obs.fallbackY));
            pushX = obs.fallbackX / fl;
            pushY = Math.max(0.75, obs.fallbackY / fl);
            const pl = Math.hypot(pushX, pushY);
            pushX /= pl;
            pushY /= pl;
          }
          out.x += pushX * deficit;
          out.y += pushY * deficit;
        } else {
          // Disc intersects sphere center: push strictly upward/anteriorly out of the body
          const fl = Math.max(1e-3, Math.hypot(obs.fallbackX, obs.fallbackY));
          out.x += (obs.fallbackX / fl) * deficit;
          out.y += (obs.fallbackY / fl) * deficit;
        }
      }
    }

    // Keep lowest rim of the tilted plate strictly above the exercise mat
    if (out.y < minPlateY) {
      out.y = minPlateY;
    }
  }
  return out;
}

/**
 * Backwards-compatible wrapper that keeps Crunch wrist/plate outside skull + mat.
 */
export function pushCrunchWristOutOfSkull(
  wrist: Point2D,
  shoulder: Point2D,
  head: Point2D,
  heightCm: number,
  addedKg: number,
  matTopY: number
): Point2D {
  if (addedKg <= 0) return wrist;
  const { skullCenter, skullRadiusCm, hDir } = getTrueSkullAndNeckCm(shoulder, head, heightCm);
  const { thicknessCm } = getCrunchPlateDimensionsCm(addedKg);
  const hAntX = -hDir.y;
  const hAntY = hDir.x;
  const minDist = skullRadiusCm + thicknessCm * 0.5 + 2.4;

  const dx = wrist.x - skullCenter.x;
  const dy = wrist.y - skullCenter.y;
  const dist = Math.hypot(dx, dy);
  if (dist >= minDist) return wrist;

  let dirX: number;
  let dirY: number;
  if (dist > 1e-2) {
    dirX = dx / dist;
    dirY = dy / dist;
  } else {
    dirX = hDir.x * 0.7 + hAntX * 0.7;
    dirY = hDir.y * 0.7 + hAntY * 0.7;
    const n = Math.hypot(dirX, dirY) || 1;
    dirX /= n;
    dirY /= n;
  }
  return {
    x: skullCenter.x + dirX * minDist,
    y: Math.max(matTopY + 5.5, skullCenter.y + dirY * minDist),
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
export const BAR_RADIUS_CM = 1.75; // 28-30mm Olympic bar shaft radius + mesh skin safety margin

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
export function segmentAnteriorSurfaceX(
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
export function computeMinHipClearanceDeg(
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
  const torsoHalfZ = 11.8 * shoulderScaleZ;
  const thighRadiusZ = 7.4 * massScale;

  let kneeHalfZ = Math.max(9.5, stanceWidthCm / 2 + clamp(footAngleDeg, -15, 45) * 0.28);
  if (isValgus) kneeHalfZ *= 0.72;

  const thighMidZ = lerp(hipHalfCm, kneeHalfZ, 0.62);
  const thighInnerEdgeZ = thighMidZ - thighRadiusZ;
  const lateralOverlap = clamp((torsoHalfZ - thighInnerEdgeZ) / (thighRadiusZ * 1.35), 0, 1);

  const tissueScale = clamp(0.56 + 0.27 * chestScaleX + 0.17 * massScale, 0.9, 1.18);
  const baseMinDeg = isDeadlift
    ? lerp(32, 48, lateralOverlap)
    : lerp(28, 52, lateralOverlap);
  return baseMinDeg * tissueScale;
}

/**
 * Multi-segment sagittal Center of Mass (X, Y in cm) using Winter (2009) anthropometric mass fractions.
 */
export function computeBodyCoM(
  joints: {
    head: Point2D;
    shoulder: Point2D;
    hip: Point2D;
    elbow: Point2D;
    wrist: Point2D;
    knee: Point2D;
    ankle: Point2D;
    footToe?: Point2D;
  },
  curvedSpineNodes?: [Point2D, Point2D]
): Point2D {
  const headX = joints.head.x;
  const headY = joints.head.y;
  let trunkX: number;
  let trunkY: number;
  if (curvedSpineNodes) {
    const [p1, p2] = curvedSpineNodes;
    // 3-segment trunk mass distribution (lower lumbar 35%, mid-trunk 35%, upper thorax 30%)
    const lowX = 0.5 * (joints.hip.x + p1.x);
    const lowY = 0.5 * (joints.hip.y + p1.y);
    const midX = 0.5 * (p1.x + p2.x);
    const midY = 0.5 * (p1.y + p2.y);
    const upX = 0.5 * (p2.x + joints.shoulder.x);
    const upY = 0.5 * (p2.y + joints.shoulder.y);
    trunkX = 0.35 * lowX + 0.35 * midX + 0.3 * upX;
    trunkY = 0.35 * lowY + 0.35 * midY + 0.3 * upY;
  } else {
    trunkX = lerp(joints.hip.x, joints.shoulder.x, 0.5);
    trunkY = lerp(joints.hip.y, joints.shoulder.y, 0.5);
  }
  const upperArmX = lerp(joints.shoulder.x, joints.elbow.x, 0.44);
  const upperArmY = lerp(joints.shoulder.y, joints.elbow.y, 0.44);
  const forearmX = lerp(joints.elbow.x, joints.wrist.x, 0.45);
  const forearmY = lerp(joints.elbow.y, joints.wrist.y, 0.45);
  const thighX = lerp(joints.hip.x, joints.knee.x, 0.433);
  const thighY = lerp(joints.hip.y, joints.knee.y, 0.433);
  const shankX = lerp(joints.knee.x, joints.ankle.x, 0.433);
  const shankY = lerp(joints.knee.y, joints.ankle.y, 0.433);
  const footX = joints.footToe
    ? lerp(joints.ankle.x, joints.footToe.x, 0.5)
    : shankX;
  const footY = joints.footToe
    ? lerp(joints.ankle.y, joints.footToe.y, 0.5)
    : shankY;
  return {
    x:
      0.081 * headX +
      0.497 * trunkX +
      0.056 * upperArmX +
      0.044 * forearmX +
      0.2 * thighX +
      0.093 * shankX +
      0.029 * footX,
    y:
      0.081 * headY +
      0.497 * trunkY +
      0.056 * upperArmY +
      0.044 * forearmY +
      0.2 * thighY +
      0.093 * shankY +
      0.029 * footY,
  };
}

export function computeSystemCoM(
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

export function angleDegBetweenPoints(center: Point2D, p1: Point2D, p2: Point2D): number {
  const a1 = Math.atan2(p1.y - center.y, p1.x - center.x);
  const a2 = Math.atan2(p2.y - center.y, p2.x - center.x);
  let diff = Math.abs((a1 - a2) * RAD_TO_DEG);
  if (diff > 180) diff = 360 - diff;
  return diff;
}

export function makeAngleArc(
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
export function solveTwoLinkIK(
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
  const maxD = L1 + L2 - 0.1;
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

  // Project pole direction perpendicular to shoulder -> wrist axis
  let vx = poleDirX;
  let vy = poleDirY;
  let vz = poleDirZ;
  let dot = vx * ux + vy * uy + vz * uz;
  vx -= dot * ux;
  vy -= dot * uy;
  vz -= dot * uz;
  let vLen = Math.hypot(vx, vy, vz);

  if (vLen < 1e-3) {
    // Deterministic orthogonal fallback if pole is nearly collinear with shoulder -> wrist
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
 * (targetElbowZ), keeping forearms cleanly aligned beneath the hands without anomalous lateral flare
 * while preserving exact 3D upperArmCm and forearmCm lengths (0.0 cm stretch).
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
  const maxD = L1 + L2 - 0.1;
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

  // Orthonormal frame perpendicular to shoulder -> wrist axis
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

/**
 * Shared 3D bilateral lower-body geometry (hipHalf, kneeHalf, stanceHalf in cm) and exact
 * Pythagorean sagittal projections (effFemur, effTibia) so 3D rigid bone lengths are conserved
 * identically to 0.0 cm across Squat, Deadlift (Sumo & Regular), Bench, OHP, and Pull-up.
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
  const fault = settings.technicalFault;

  const rawStanceHalf = getEffectiveStanceWidthCm(exerciseId, settings) / 2;
  const maxFemDelta = anthro.femurCm * 0.72;
  const maxTibDelta = anthro.tibiaCm * 0.56;

  let stanceHalf = rawStanceHalf;
  let kneeHalf = rawStanceHalf;

  if (exerciseId === 'squat') {
    // Clamp stance half to anatomical 3D leg reach (prevents femur/tibia stretch on petite athletes at 88 cm)
    stanceHalf = clamp(rawStanceHalf, 12, hipHalf + maxFemDelta * 0.85 + maxTibDelta * 0.45);
    const kneeForwardEst = lerp(2.5, 19.0, depthFactor);
    const naturalKneeHalf = Math.max(9.5, stanceHalf + kneeForwardEst * Math.sin(kneeTrackRad) * 0.52);
    const valgusCollapseCm =
      fault === 'knee_valgus'
        ? Math.min(Math.max(0, naturalKneeHalf - 9.5), 11.0 * Math.pow(depthFactor, 0.85))
        : 0;
    // Hard medial clearance >= 9.5 cm so left/right knees never interpenetrate in narrow valgus
    kneeHalf = clamp(
      naturalKneeHalf - valgusCollapseCm,
      9.5,
      Math.min(hipHalf + maxFemDelta, stanceHalf + maxTibDelta)
    );
    // Keep tibia lateral delta physically valid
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
    // Hard lateral clearance >= 17.5 cm so knees never clip into the 30 cm bench pad edge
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
    // Pull-up hanging legs
    stanceHalf = hipHalf * 0.72;
    kneeHalf = hipHalf * 0.8;
  }

  const dZFem = kneeHalf - hipHalf;
  const dZTib = stanceHalf - kneeHalf;
  const effFemur = Math.sqrt(Math.max(100, anthro.femurCm * anthro.femurCm - dZFem * dZFem));
  const effTibia = Math.sqrt(Math.max(100, anthro.tibiaCm * anthro.tibiaCm - dZTib * dZTib));

  return { hipHalf, kneeHalf, stanceHalf, effFemur, effTibia };
}

/**
 * Physically valid bilateral hand half-span (cm) shared between sagittal and frontal solvers.
 * Enforces:
 * - Sumo Deadlift: hands strictly INSIDE the knees/thighs (handHalf <= kneeHalfSetup - 5.2 cm)
 * - Regular Deadlift: hands strictly OUTSIDE the knees/shins (handHalf >= kneeHalfSetup + 5.0 cm)
 * - All exercises: lateral shoulder-to-hand span stays within real anatomical arm reach.
 */
export function getConstrainedGripHalfCm(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings
): number {
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const armTotal = anthro.upperArmCm + anthro.forearmCm;
  const requestedHalf = getEffectiveGripWidthCm(exerciseId, anthro, settings) / 2;

  if (exerciseId === 'crunch') {
    return clamp(requestedHalf, 8, shoulderHalf + armTotal * 0.52);
  }

  if (exerciseId === 'deadlift') {
    const setupLegs = computeLowerBodyLateralZ('deadlift', anthro, settings, 0);
    const lockoutLegs = computeLowerBodyLateralZ('deadlift', anthro, settings, 1);
    const maxArmSpread = armTotal * 0.56;
    if (settings.deadliftStyle === 'sumo') {
      const minKneeHalf = Math.min(setupLegs.kneeHalf, lockoutLegs.kneeHalf);
      const maxInsideKnees = Math.max(11.5, minKneeHalf - 5.2);
      return clamp(requestedHalf, 11.5, Math.min(maxInsideKnees, shoulderHalf + maxArmSpread));
    } else {
      const maxKneeHalf = Math.max(setupLegs.kneeHalf, lockoutLegs.kneeHalf);
      const minOutsideKnees = maxKneeHalf + 5.0;
      const upperCap = Math.max(minOutsideKnees, shoulderHalf + maxArmSpread);
      return clamp(requestedHalf, minOutsideKnees, upperCap);
    }
  }

  const maxSpread =
    exerciseId === 'squat'
      ? armTotal * 0.68
      : exerciseId === 'pullup'
      ? armTotal * 0.64
      : armTotal * 0.68;
  return clamp(requestedHalf, 14, shoulderHalf + maxSpread);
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

  const ankleAsymDeg = clamp(settings.ankleAsymmetryDeg ?? 0, -12, 12);
  const comp = computeBilateralCompensation('squat', settings, depthFactor);
  const symCompHeelLift = Math.min(comp.leftHeelLiftCm, comp.rightHeelLiftCm);
  const effectiveVisualHeelLift = heelLiftCm + symCompHeelLift;

  const ankleHeight = 8 + effectiveVisualHeelLift * 0.65; // malleolus height above floor + shoe/comp heel lift
  const ankle: Point2D = { x: -4.8, y: ankleHeight };
  const footHeel: Point2D = { x: -9.5, y: effectiveVisualHeelLift };
  const footToe: Point2D = { x: 14.0, y: 0 };

  // Exact 3D bilateral lower-body sagittal projections (zero 3D femur/tibia stretch!)
  const legs = computeLowerBodyLateralZ('squat', anthro, settings, depthFactor);
  const effFemur = legs.effFemur;
  const effTibia = legs.effTibia;

  // Max knee forward travel constrained by ankle mobility + heel wedge + foot rotation + asymmetry
  const footMobBonusDeg = footAngleDeg < 0 ? footAngleDeg * 0.45 : Math.min(3.5, footAngleDeg * 0.08);
  const wideStanceShinFactor = clamp(1 - Math.max(0, stanceWidthCm - 46) * 0.0055, 0.72, 1.04);
  const asymPenaltyDeg = Math.abs(ankleAsymDeg) * 0.35;
  const effectiveAnkleDeg = clamp(
    settings.ankleMobilityDeg - asymPenaltyDeg + heelLiftCm * 4.2 + footMobBonusDeg,
    12,
    48
  );
  const maxDorsiflexionRad = effectiveAnkleDeg * DEG_TO_RAD;
  const maxShinAngleFromVertical = clamp(maxDorsiflexionRad, 0.22, 0.84) * wideStanceShinFactor;
  const shinAngleStart = 0.075;
  const shinAnglePeak =
    settings.squatBarPos === 'high'
      ? maxShinAngleFromVertical * (settings.squatDepth === 'deep' ? 1.0 : settings.squatDepth === 'parallel' ? 0.86 : 0.68)
      : maxShinAngleFromVertical * (settings.squatDepth === 'deep' ? 0.80 : 0.72);

  const shinAngle = lerp(shinAngleStart, shinAnglePeak, depthFactor);

  const knee: Point2D = {
    x: ankle.x + effTibia * Math.sin(shinAngle),
    y: ankle.y + effTibia * Math.cos(shinAngle),
  };

  // Femur angle from horizontal at peak depth:
  // Half: +26° above horizontal | Parallel: 0° (hip joint level on horizontal knee line) | Deep: -15° high-bar (-9° low-bar)
  const peakFemurAngleAboveHorizDeg =
    settings.squatDepth === 'half'
      ? 26
      : settings.squatDepth === 'parallel'
      ? 0
      : settings.squatBarPos === 'low'
      ? -9
      : -15;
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
    // Butt-wink tucks pelvis slightly lower along the exact effFemur arc (0.0 cm femur stretch)
    const fRad = (fDeg - buttWinkFactor * 3.8) * DEG_TO_RAD;
    const h: Point2D = {
      x: knee.x - effFemur * Math.cos(fRad),
      y: knee.y + effFemur * Math.sin(fRad),
    };
    const reachC = targetBarX - h.x;
    const rawTheta = Math.asin(clamp(reachC / barArmR, -0.92, 0.92)) + barArmPhi;
    const theta = clamp(rawTheta, 0.08, 1.10);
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

  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm('squat', anthro, settings);
  const wrist: Point2D = {
    x: barPosition.x,
    y: barPosition.y,
  };
  const squatElbow3D = solveArm3D(
    shoulder.x,
    shoulder.y,
    shoulderHalf,
    wrist.x,
    wrist.y,
    handHalf,
    anthro.upperArmCm,
    anthro.forearmCm,
    -0.55 - 0.15 * Math.sin(torsoLeanRad),
    -1.0,
    0.42
  );
  const elbow: Point2D = { x: squatElbow3D.x, y: squatElbow3D.y };

  const kneeAngle = angleDegBetweenPoints(knee, ankle, hip);
  const shinFloorRef: Point2D = { x: ankle.x + 15, y: ankle.y };
  const ankleAngle = 90 - angleDegBetweenPoints(ankle, knee, shinFloorRef);
  const torsoLeanDeg = torsoLeanRad * RAD_TO_DEG;

  const angles: JointAngle[] = [
    makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
    makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
    makeAngleArc('ankle', 'Caviglia (Dorsiflessione)', ankle, knee, { x: ankle.x, y: ankle.y + 20 }, '#D97706'),
  ];

  const hipMobLimitDeg = clamp(settings.hipMobilityDeg ?? 125, 85, 135);
  const hipFlexionDemandDeg = 180 - hipAngle - 24;
  const hipMobilityDeficitDeg = Math.max(0, hipFlexionDemandDeg - hipMobLimitDeg);
  const mobButtWinkFactor =
    hipMobilityDeficitDeg > 2.0
      ? clamp(hipMobilityDeficitDeg / 18, 0, 0.95) * smoothstep(0.28, 1.0, depthFactor)
      : 0;
  const effectiveButtWink = Math.max(buttWinkFactor, mobButtWinkFactor);

  const hipMomentArmCm = Math.abs(barPosition.x - hip.x);
  const kneeMomentArmCm = Math.abs(knee.x - barPosition.x);
  const l5x = lerp(hip.x, shoulder.x, 0.16) - effectiveButtWink * 4.5;
  const lumbarMomentArmCm = Math.abs(barPosition.x - l5x);

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const concentricBoost = progress > 0.5 && progress < 0.96 ? 1.04 : 1.0;

  const lumbarFaultMult = 1 + effectiveButtWink * 0.38;
  const kneeValgusMult =
    fault === 'knee_valgus'
      ? 1 + 0.22 * depthFactor
      : 1 + clamp((comp.leftKneeExtraValgusCm + comp.rightKneeExtraValgusCm) * 0.025, 0, 0.18);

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
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
  const thoracicStiffRoundCm = Math.max(0, 38 - spineMobDeg) * 0.14 * depthFactor;
  const proudChestExtCm = Math.max(0, spineMobDeg - 42) * 0.08 * (1 - effectiveButtWink * 0.7);
  const lumbarCurveOffsetCm = effectiveButtWink * 8.2 + thoracicStiffRoundCm * 0.28;
  const thoracicCurveOffsetCm =
    effectiveButtWink * 2.8 + thoracicStiffRoundCm - proudChestExtCm;
  const spineFlexionDeg = clamp(
    lumbarCurveOffsetCm * 2.3 + thoracicCurveOffsetCm * 1.15,
    -14,
    36
  );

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
  } else if (Math.abs(ankleAsymDeg) >= 4 && depthFactor > 0.25) {
    const stiffSide = ankleAsymDeg > 0 ? 'DX' : 'SX';
    const mobileSide = ankleAsymDeg > 0 ? 'SX' : 'DX';
    jointStress = {
      jointLabel: `Caviglia ${stiffSide} & Bacino`,
      faultLabel: `Asimmetria Caviglia (${Math.abs(ankleAsymDeg)}° ${stiffSide})`,
      level: Math.abs(ankleAsymDeg) >= 8 ? 'high' : 'caution',
      stressDeltaLabel: `Shift Bacino ${Math.abs(comp.pelvisShiftZCm).toFixed(1)} cm ${mobileSide}`,
      note: `La caviglia ${stiffSide} rigida forza lo spostamento laterale del bacino verso ${mobileSide} e il sollevamento compensatorio del tallone.`,
    };
  } else if (symCompHeelLift > 0.45) {
    jointStress = {
      jointLabel: 'Caviglia & Ginocchio',
      faultLabel: `Caviglia Rigida (${settings.ankleMobilityDeg}°)`,
      level: symCompHeelLift > 1.8 ? 'high' : 'caution',
      stressDeltaLabel: `Tallone +${symCompHeelLift.toFixed(1)} cm`,
      note: 'Dorsiflessione insufficiente per la profondità scelta: il tallone si solleva in buca. Aggiungi scarpe con tacco o passa a Low-Bar.',
    };
  } else if (mobButtWinkFactor > 0.25) {
    jointStress = {
      jointLabel: 'Anca & Lombare L5/S1',
      faultLabel: `Compenso Mobilità Anca (${hipMobLimitDeg}°)`,
      level: mobButtWinkFactor > 0.52 ? 'high' : 'caution',
      stressDeltaLabel: `Retroversione +${Math.round(mobButtWinkFactor * 38)}% L5/S1`,
      note: 'La flessione d’anca richiesta supera il limite impostato: il bacino ruota posteriormente (butt-wink). Prova stance più largo o mezzo squat.',
    };
  } else if (thoracicStiffRoundCm > 1.4 && depthFactor > 0.35) {
    jointStress = {
      jointLabel: 'Rachide Toracico (T4–T12)',
      faultLabel: `Colonna Rigida (${spineMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: `Cifosi Toracica +${thoracicStiffRoundCm.toFixed(1)} cm`,
      note: 'Estensione toracica limitata sotto carico: il busto tende a chiudersi in avanti in buca. Lavora su mobilità toracica e scaffale scapolare.',
    };
  } else if (Math.abs(settings.unilateralBiasPct ?? 0) >= 8) {
    const domSide = (settings.unilateralBiasPct ?? 0) > 0 ? 'DX' : 'SX';
    jointStress = {
      jointLabel: `Anca & Ginocchio ${domSide}`,
      faultLabel: `Asimmetria Spinta (+${Math.abs(settings.unilateralBiasPct)}% ${domSide})`,
      level: Math.abs(settings.unilateralBiasPct) >= 16 ? 'high' : 'caution',
      stressDeltaLabel: `Deriva Laterale ${Math.abs(comp.pelvisShiftZCm).toFixed(1)} cm`,
      note: `Carico sbilanciato sull’arto ${domSide}: shift pelvico laterale e coppia asimmetrica su ginocchio e lombare.`,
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
      ? fault === 'butt_wink' || mobButtWinkFactor > 0.35
        ? 'Buca · Retroversione Lombare (Butt-Wink)'
        : fault === 'knee_valgus'
        ? 'Buca · Collasso Valgo Ginocchia'
        : Math.abs(comp.pelvisShiftZCm) > 2.0
        ? 'Buca · Compenso Asimmetrico Bacino'
        : 'Punto Morto Inferiore (Buca)'
      : 'Fase Concentrica (Spinta)';

  return {
    progress,
    phaseLabel,
    barPosition,
    com,
    lumbarCurveOffsetCm,
    thoracicCurveOffsetCm,
    spineFlexionDeg,
    jointStress,
    compensation: comp,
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
      spineFlexionDeg,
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
  archDeficitCm: number;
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
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);

  // Scapulae retracted cleanly onto bench pad; glutes anchored on pad
  const shoulderYCm = benchHeightCm + 8.6 * chestScaleX;
  const hipYCm = benchHeightCm + 7.6 * massScale;
  const shoulderXCm = -10;

  // Real 3D thoracic arch elevation governed by both benchArch preset and spineMobilityDeg
  const maxArchByMobility = clamp((spineMobDeg - 16) * 0.30, 1.2, 10.6);
  const desiredArchCm =
    settings.benchArch === 'flat'
      ? 0
      : settings.benchArch === 'moderate'
      ? 4.4
      : spineMobDeg >= 52
      ? 8.8 + (spineMobDeg - 52) * 0.11
      : 8.8;
  const spineArchCm = Math.min(desiredArchCm, maxArchByMobility);
  const archDeficitCm = Math.max(0, desiredArchCm - spineArchCm);

  const archChordShrink = clamp(spineArchCm / 8.8, 0, 1.2);
  const torsoSpan = anthro.torsoCm * lerp(0.98, 0.91, clamp(archChordShrink, 0, 1));
  const hipXCm = shoulderXCm - torsoSpan;

  const gripWidthCm = getEffectiveGripWidthCm('bench', anthro, settings);
  const gripNorm = clamp((gripWidthCm - 42) / 38, 0, 1);

  // Lower-sternum / inferior pectoralis touch point: narrower grip touches lower, wide grip higher
  const touchOffsetFromShoulder = clamp(
    lerp(16.2, 10.6, gripNorm) -
      (spineArchCm > 6.5 ? 1.5 : 0) -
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
    archDeficitCm,
  };
}

/**
 * Singularity-free 3D rigid two-link arm IK for supine Bench Press (Shoulder -> Elbow -> Bar Grip).
 * Uses smooth directional poles so elbows never jump near 180° lockout (including elbow_flare_90).
 */
export function solveBenchArm3D(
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
  let poleX = lerp(-0.22, -0.42, depthFactor);
  let poleY = -1.0;
  let poleZ = lerp(0.55, 0.72, depthFactor);

  if (fault === 'elbow_flare_90') {
    poleX = lerp(-0.08, 0.14, depthFactor);
    poleY = -0.68;
    poleZ = lerp(0.82, 1.38, depthFactor);
  } else if (fault === 'wrist_collapse') {
    poleX = lerp(-0.28, -0.88, depthFactor);
    poleY = -0.92;
    poleZ = lerp(0.5, 0.68, depthFactor);
  }

  return solveArm3D(
    shoulderX,
    shoulderY,
    shoulderZ,
    barX,
    barY,
    handZ,
    upperArmCm,
    forearmCm + 3.0,
    poleX,
    poleY,
    poleZ
  );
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

  const handHalfSpan = getConstrainedGripHalfCm('bench', anthro, settings);
  const shoulderHalfWidth = anthro.shoulderWidthCm / 2;
  const lateralDelta = Math.max(0, handHalfSpan - shoulderHalfWidth);

  const shoulder: Point2D = { x: anchor.shoulderXCm, y: anchor.shoulderYCm };
  const hip: Point2D = { x: anchor.hipXCm, y: anchor.hipYCm };
  const head: Point2D = { x: shoulder.x + 15, y: anchor.benchHeightCm + 9.4 };

  // Exact 3D bilateral lower-body sagittal projections (zero femur stretch, knee clears bench pad!)
  const legs = computeLowerBodyLateralZ('bench', anthro, settings, depthFactor);
  const effFemur = legs.effFemur;
  const effTibia = legs.effTibia;
  const maxAnkleReachX = Math.sqrt(
    Math.max(100, (effFemur + effTibia - 2.5) ** 2 - (hip.y - 7) ** 2)
  );
  const ankle: Point2D = {
    x: hip.x - Math.min(effFemur * 0.62, maxAnkleReachX),
    y: 7,
  };
  const knee = solveTwoLinkIK(hip, ankle, effFemur, effTibia, -1);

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

  const armShoulderMassKg = 0.072 * bwKg;
  const armElbowMassKg = 0.025 * bwKg;
  const torques: JointTorque[] = [
    {
      id: 'shoulder',
      label: 'Spalla (Flessione / Add.)',
      torqueNm:
        (((barLoadKg + armShoulderMassKg) * 9.81 * shoulderMomentArmCm) / 100) *
        concentricBoost *
        flareStressMult,
      momentArmCm: shoulderMomentArmCm,
      color: '#059669',
    },
    {
      id: 'elbow',
      label: 'Gomito (Tricipiti)',
      torqueNm:
        (((barLoadKg + armElbowMassKg) * 9.81 * elbowMomentArmCm) / 100) *
        concentricBoost *
        stackStressMult,
      momentArmCm: elbowMomentArmCm,
      color: '#2563EB',
    },
  ];

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const com = computeSystemCoM(bodyCoM, bwKg, barPosition, barLoadKg);

  const comp = computeBilateralCompensation('bench', settings, depthFactor);
  const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
  const shMobDeficit = Math.max(0, 165 - shMobDeg) * depthFactor;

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
  } else if (shMobDeficit > 5) {
    jointStress = {
      jointLabel: 'Capsula Anteriore Spalla',
      faultLabel: `Mobilità Spalla Ridotta (${shMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: `Stress Cuffia +${Math.round(shMobDeficit * 1.6)}%`,
      note: 'Estensione gleno-omerale limitata al contatto al petto: usa una board o presa leggermente più stretta.',
    };
  } else if (anchor.archDeficitCm > 1.8) {
    const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
    jointStress = {
      jointLabel: 'Rachide Toracico (Arco Panca)',
      faultLabel: `Mobilità Colonna Ridotta (${spineMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: `Arco -${anchor.archDeficitCm.toFixed(1)} cm`,
      note: 'Estensione toraco-lombare insufficiente per l’arco scelto: il ROM al petto aumenta leggermente e la retrazione scapolare è più impegnativa.',
    };
  } else if (Math.abs(settings.unilateralBiasPct ?? 0) >= 8) {
    const lagSide = (settings.unilateralBiasPct ?? 0) > 0 ? 'SX' : 'DX';
    jointStress = {
      jointLabel: `Spalla & Pettorale ${lagSide}`,
      faultLabel: `Spinta Asimmetrica (Inclinazione ${Math.abs(comp.barRollDeg).toFixed(1)}°)`,
      level: Math.abs(settings.unilateralBiasPct) >= 16 ? 'high' : 'caution',
      stressDeltaLabel: `Ritardo Braccio ${lagSide}`,
      note: `Bilanciere inclinato sul piano frontale: il gomito ${lagSide} si apre per compensare il deficit di spinta.`,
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

  const benchSpineFlexDeg = -(anchor.spineArchCm / 8.8) * 32;

  return {
    progress,
    phaseLabel,
    barPosition,
    com,
    lumbarCurveOffsetCm: -anchor.spineArchCm,
    thoracicCurveOffsetCm: -anchor.spineArchCm * 0.82,
    spineFlexionDeg: benchSpineFlexDeg,
    jointStress,
    compensation: comp,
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
      spineFlexionDeg: benchSpineFlexDeg,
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
  const shoulderHalf = anthro.shoulderWidthCm / 2;

  // Physically constrained grip width: strictly inside knees (Sumo) or outside knees (Regular)
  const handHalf = getConstrainedGripHalfCm('deadlift', anthro, settings);
  const lateralGripDelta = Math.abs(handHalf - shoulderHalf);
  const effArmLen = Math.sqrt(
    Math.max(400, armLength * armLength - lateralGripDelta * lateralGripDelta)
  );

  // Exact 3D bilateral lower-body lockout projections (zero femur/tibia stretch in Sumo & Regular!)
  const lockoutLegs = computeLowerBodyLateralZ('deadlift', anthro, settings, 1);

  // Anterior soft-tissue thicknesses (calibrated to BodyParts3D anatomical mesh)
  const ankleAntR = 4.4;
  const patellaAntR = 6.6;
  const thighUpperAntR = 8.8;

  // Kyphotic rounding shortens effective straight-line torso cord slightly & shifts shoulders forward
  const roundingIntensity =
    fault === 'lumbar_rounding' ? 1 - smoothstep(0.05, 0.92, liftFactor) : 0;

  // Standing lockout target matched identically to rigid 3D femur + torso + arm projections
  const lockoutShinAngle = -0.012;
  const lockoutKnee: Point2D = {
    x: ankle.x + lockoutLegs.effTibia * Math.sin(lockoutShinAngle),
    y: ankle.y + lockoutLegs.effTibia * Math.cos(lockoutShinAngle),
  };
  const lockoutHipDx = 0.9;
  const lockoutHip: Point2D = {
    x: lockoutKnee.x + lockoutHipDx,
    y: lockoutKnee.y + Math.sqrt(Math.max(100, lockoutLegs.effFemur * lockoutLegs.effFemur - lockoutHipDx * lockoutHipDx)),
  };
  const lockoutShoulderDx = 1.5;
  const lockoutShoulderX = lockoutHip.x + lockoutShoulderDx;
  const lockoutShoulderY =
    lockoutHip.y +
    Math.sqrt(Math.max(100, anthro.torsoCm * anthro.torsoCm - lockoutShoulderDx * lockoutShoulderDx));

  const lockoutThighFrontX = lockoutHip.x + thighUpperAntR + BAR_RADIUS_CM;
  const lockoutBarX = Math.max(5.6, lockoutThighFrontX);
  const lockoutArmDx = lockoutBarX - lockoutShoulderX;
  const armReachFactor = settings.deadliftStyle === 'sumo' ? 0.992 : 0.985;
  const armReach = effArmLen * armReachFactor;
  const lockoutArmDy = Math.sqrt(Math.max(100, armReach * armReach - lockoutArmDx * lockoutArmDx));
  const lockoutBarY = Math.max(barRadiusCm + 8, lockoutShoulderY - lockoutArmDy);

  const barY = lerp(barRadiusCm, lockoutBarY, liftFactor);

  // Knee-clearing shin kinematics: shins pull vertical by knee height so bar never bumps the patella
  const baseSetupShin = settings.deadliftStyle === 'sumo' ? 0.065 : 0.19;
  const toeInShinPenalty = footAngleDeg < 0 ? Math.abs(footAngleDeg) * 0.004 : 0;
  const rawSetupShinAngle =
    fault === 'lumbar_rounding' ? baseSetupShin * 0.45 : baseSetupShin + toeInShinPenalty;
  const shinClearProgress = smoothstep(0.0, 0.34, liftFactor);

  const solveDeadliftAt = (lf: number, sAngle: number) => {
    const curBarY = lerp(barRadiusCm, lockoutBarY, lf);
    const curDriftX = fault === 'bar_drift' ? 8.5 * (1 - smoothstep(0.0, 0.92, lf)) : 0;
    const curNominalBarX = lerp(3.8, lockoutBarX, smoothstep(0.2, 0.95, lf)) + curDriftX;
    const curRound = fault === 'lumbar_rounding' ? 1 - smoothstep(0.05, 0.92, lf) : 0;
    const curTorsoLen = anthro.torsoCm * (1 - 0.065 * curRound);
    const curLegs = computeLowerBodyLateralZ('deadlift', anthro, settings, lf);
    const curFem = curLegs.effFemur;
    const curTib = curLegs.effTibia;

    const solveShoulder = (bx: number): Point2D => {
      const setupShoulderAhead =
        (settings.deadliftStyle === 'sumo' ? 1.0 : 2.6) + curRound * 3.8;
      const sx = lerp(bx + setupShoulderAhead, lockoutShoulderX, smoothstep(0.0, 0.94, lf));
      const dx = clamp(sx - bx, -armReach * 0.75, armReach * 0.75);
      const sy = curBarY + Math.sqrt(Math.max(100, armReach * armReach - dx * dx));
      return { x: sx, y: sy };
    };

    const kn: Point2D = {
      x: ankle.x + curTib * Math.sin(sAngle),
      y: ankle.y + curTib * Math.cos(sAngle),
    };
    const legFront = (hp: Point2D): number => {
      const ys = [curBarY - 2.4, curBarY, curBarY + 2.4];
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
      segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, curBarY - 2.4),
      segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, curBarY),
      segmentAnteriorSurfaceX(ankle, kn, ankleAntR, patellaAntR, curBarY + 2.4)
    );
    let bx = Number.isFinite(shinFront)
      ? smoothMax(curNominalBarX, shinFront + BAR_RADIUS_CM, 0.9)
      : curNominalBarX;

    // Guarantee knee -> shoulder never exceeds rigid (curFem + curTorsoLen) envelope
    const maxChainDist = curFem + curTorsoLen - 0.08;
    const minChainDist = Math.abs(curFem - curTorsoLen) + 0.6;
    const clampShoulderReach = (targetSh: Point2D): Point2D => {
      const kdx = targetSh.x - kn.x;
      const kdy = targetSh.y - kn.y;
      const kDist = Math.hypot(kdx, kdy);
      if (kDist > maxChainDist && kDist > 1e-4) {
        const kScale = maxChainDist / kDist;
        return { x: kn.x + kdx * kScale, y: kn.y + kdy * kScale };
      }
      if (kDist < minChainDist && kDist > 1e-4) {
        const kScale = minChainDist / kDist;
        return { x: kn.x + kdx * kScale, y: kn.y + kdy * kScale };
      }
      return targetSh;
    };

    let sh = clampShoulderReach(solveShoulder(bx));
    let hp = solveTwoLinkIK(kn, sh, curFem, curTorsoLen, 1);

    // Pass 2: hard non-penetration against BOTH shin/patella AND anterior thigh
    const lf1 = legFront(hp);
    if (Number.isFinite(lf1)) {
      const cx1 = smoothMax(bx, lf1 + BAR_RADIUS_CM, 0.9);
      if (cx1 > bx + 0.05) {
        bx = cx1;
        sh = clampShoulderReach(solveShoulder(bx));
        hp = solveTwoLinkIK(kn, sh, curFem, curTorsoLen, 1);
        const lf2 = legFront(hp);
        if (Number.isFinite(lf2) && lf2 + BAR_RADIUS_CM > bx) {
          bx = lf2 + BAR_RADIUS_CM;
          sh = clampShoulderReach(solveShoulder(bx));
          hp = solveTwoLinkIK(kn, sh, curFem, curTorsoLen, 1);
        }
      }
    }
    return {
      knee: kn,
      hip: hp,
      shoulder: sh,
      barX: bx,
      hipAngle: angleDegBetweenPoints(hp, kn, sh),
    };
  };

  // Compute torso-vs-thigh clearance shin angle at setup (liftFactor = 0) so shins pull smoothly back monotonically
  const setupMinHipDeg = computeMinHipClearanceDeg(
    anthro,
    computeLowerBodyLateralZ('deadlift', anthro, settings, 0).stanceHalf * 2,
    footAngleDeg,
    false,
    true
  );
  let clampedSetupShinAngle = rawSetupShinAngle;
  const setupCheck = solveDeadliftAt(0, rawSetupShinAngle);
  if (setupMinHipDeg > 5 && setupCheck.hipAngle < setupMinHipDeg) {
    let hi = rawSetupShinAngle;
    let lo = Math.max(-0.04, rawSetupShinAngle - 0.24);
    const loCheck = solveDeadliftAt(0, lo);
    if (loCheck.hipAngle >= setupMinHipDeg) {
      for (let iter = 0; iter < 8; iter++) {
        const mid = 0.5 * (lo + hi);
        if (solveDeadliftAt(0, mid).hipAngle >= setupMinHipDeg) {
          lo = mid;
        } else {
          hi = mid;
        }
      }
      clampedSetupShinAngle = lo;
    } else {
      clampedSetupShinAngle = lo;
    }
  }

  const nominalShinAngle = lerp(clampedSetupShinAngle, lockoutShinAngle, shinClearProgress);
  const dlSolved = solveDeadliftAt(liftFactor, nominalShinAngle);

  const knee = dlSolved.knee;
  const hip = dlSolved.hip;
  const shoulder = dlSolved.shoulder;
  const barX = dlSolved.barX;

  const barPosition: Point2D = { x: barX, y: barY };
  const torsoLeanRad = Math.atan2(shoulder.x - hip.x, shoulder.y - hip.y);

  // Exact 3D rigid arm IK for deadlift (preserves exact upperArm & forearm lengths even at wide snatch grip)
  const wrist: Point2D = { ...barPosition };
  const dlElbow3D = solveArm3D(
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
  const elbow: Point2D = { x: dlElbow3D.x, y: dlElbow3D.y };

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

  const comp = computeBilateralCompensation('deadlift', settings, liftFactor);
  const hipMobLimitDeg = clamp(settings.hipMobilityDeg ?? 125, 85, 135);
  const hipFlexionDemandDeg = 180 - hipAngle - 18;
  const hipFlexDeficitDeg = Math.max(0, hipFlexionDemandDeg - hipMobLimitDeg);
  const mobRounding =
    hipFlexDeficitDeg > 2.0
      ? clamp(hipFlexDeficitDeg / 18, 0, 0.92) * (1 - smoothstep(0.18, 0.88, liftFactor))
      : 0;
  const effectiveRounding = Math.max(roundingIntensity, mobRounding);

  const hipMomentArmCm = Math.abs(barPosition.x - hip.x);
  const kneeMomentArmCm = Math.abs(knee.x - barPosition.x);
  const l5x = lerp(hip.x, shoulder.x, 0.16) - effectiveRounding * 5.2;
  const lumbarMomentArmCm = Math.abs(barPosition.x - l5x);

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const concentricBoost = progress > 0.02 && progress < 0.48 ? 1.04 : 1.0;
  const lumbarShearMult = 1 + effectiveRounding * 0.48;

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
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
  const setupWeight = 1 - smoothstep(0.1, 0.88, liftFactor);
  const dlThoracicStiffCm = Math.max(0, 38 - spineMobDeg) * 0.16 * setupWeight;
  const dlProudChestCm = Math.max(0, spineMobDeg - 42) * 0.09 * (1 - effectiveRounding * 0.8);
  const lumbarCurveOffsetCm = effectiveRounding * 10.5 + dlThoracicStiffCm * 0.25;
  const thoracicCurveOffsetCm =
    effectiveRounding * 5.8 + dlThoracicStiffCm - dlProudChestCm;
  const dlSpineFlexDeg = clamp(
    lumbarCurveOffsetCm * 2.4 + thoracicCurveOffsetCm * 1.25,
    -16,
    44
  );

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
  } else if (mobRounding > 0.22) {
    jointStress = {
      jointLabel: 'Anca & Lombare L5/S1',
      faultLabel: `Compenso Mobilità Anca (${hipMobLimitDeg}°)`,
      level: mobRounding > 0.5 ? 'high' : 'caution',
      stressDeltaLabel: `Cifosi Setup +${Math.round(mobRounding * 48)}% L5/S1`,
      note: 'La flessione d’anca in partenza supera la mobilità impostata: la schiena compensa flettendosi. Prova lo stile Sumo o i blocchi 30 cm.',
    };
  } else if (dlThoracicStiffCm > 1.5 && setupWeight > 0.35) {
    jointStress = {
      jointLabel: 'Rachide Toracico (Setup)',
      faultLabel: `Estensione Toracica Ridotta (${spineMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: `Cifosi Dorsale +${dlThoracicStiffCm.toFixed(1)} cm`,
      note: 'Mobilità toracica rigida in partenza: difficoltà a mantenere il petto aperto e i dorsali in tensione prima dello stacco da terra.',
    };
  } else if (Math.abs(settings.unilateralBiasPct ?? 0) >= 8) {
    const domSide = (settings.unilateralBiasPct ?? 0) > 0 ? 'DX' : 'SX';
    jointStress = {
      jointLabel: `Anca & Lombare (${domSide})`,
      faultLabel: `Tirata Asimmetrica (+${Math.abs(settings.unilateralBiasPct)}% ${domSide})`,
      level: Math.abs(settings.unilateralBiasPct) >= 16 ? 'high' : 'caution',
      stressDeltaLabel: `Tilt Barra ${Math.abs(comp.barRollDeg).toFixed(1)}°`,
      note: `Spinta dominante a ${domSide}: shift pelvico e lieve inclinazione del bilanciere nello stacco da terra.`,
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
      ? fault === 'lumbar_rounding' || mobRounding > 0.3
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
    thoracicCurveOffsetCm,
    spineFlexionDeg: dlSpineFlexDeg,
    jointStress,
    compensation: comp,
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
      spineFlexionDeg: dlSpineFlexDeg,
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
  const ankle: Point2D = { x: -4.2, y: ankleHeight };
  const footHeel: Point2D = { x: -9.5, y: 0 };
  const footToe: Point2D = { x: 13.5, y: 0 };

  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm('ohp', anthro, settings);
  const lateralDelta = Math.abs(handHalf - shoulderHalf);

  // Exact 3D bilateral lower-body sagittal projections
  const legs = computeLowerBodyLateralZ('ohp', anthro, settings, pushFactor);
  const effTibia = legs.effTibia;
  const effFemur = legs.effFemur;

  // Thoracic layback & "head through the window" phase curve + overhead shoulder & spine mobility compensation
  const comp = computeBilateralCompensation('ohp', settings, pushFactor);
  const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
  const thoracicOhpDeficitDeg = Math.max(0, 42 - spineMobDeg) * smoothstep(0.28, 1.0, pushFactor);
  const overheadDeficitDeg =
    Math.max(0, 174 - shMobDeg) * smoothstep(0.32, 1.0, pushFactor) + thoracicOhpDeficitDeg * 0.55;

  const clearWave = Math.sin(clamp(pushFactor / 0.6, 0, 1) * Math.PI);
  const rackLaybackDecay = 1 - smoothstep(0.34, 0.76, pushFactor);
  const hyperExtBonus = (fault === 'lumbar_hyperext' ? 14.5 + 4.0 * pushFactor : 0) + overheadDeficitDeg * 0.56;
  const torsoLaybackDeg = 9.0 * rackLaybackDecay + 6.4 * clearWave + hyperExtBonus;
  const torsoLaybackRad = torsoLaybackDeg * DEG_TO_RAD;

  const barLoadKg = clamp(settings.barbellLoadKg || 100, 20, 350);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const loadRatio = clamp(barLoadKg / (bwKg + barLoadKg), 0.2, 0.7);
  // Balanced midfoot CoM hip shift (prevents forward CoM drift on short-femur / deep-chest athletes)
  const hipForwardShift =
    (2.4 + 1.4 * loadRatio) * rackLaybackDecay +
    2.2 * clearWave +
    (fault === 'lumbar_hyperext' ? 6.8 : 0) +
    overheadDeficitDeg * 0.22;

  // Slight anterior shin share (> 0.5) guarantees neutral/micro-flexed knee (never hyperextended backward)
  const shinDx = hipForwardShift * 0.54;
  const knee: Point2D = {
    x: ankle.x + shinDx,
    y: ankleHeight + Math.sqrt(Math.max(100, effTibia * effTibia - shinDx * shinDx)),
  };
  const hipDxFromKnee = hipForwardShift * 0.46;
  const hip: Point2D = {
    x: knee.x + hipDxFromKnee,
    y: knee.y + Math.sqrt(Math.max(100, effFemur * effFemur - hipDxFromKnee * hipDxFromKnee)),
  };

  const shoulder: Point2D = {
    x: hip.x - anthro.torsoCm * Math.sin(torsoLaybackRad),
    y: hip.y + anthro.torsoCm * Math.cos(torsoLaybackRad),
  };

  const headThroughWindow =
    fault === 'bar_forward' || fault === 'lumbar_hyperext' || overheadDeficitDeg > 6
      ? smoothstep(0.52, 0.9, pushFactor) * 0.25
      : smoothstep(0.52, 0.9, pushFactor);
  const head: Point2D = {
    x: shoulder.x - 4.2 * (1 - headThroughWindow) + 1.4 * headThroughWindow,
    y: shoulder.y + 15.8,
  };

  const lockoutShoulderY = ankleHeight + effTibia + effFemur + anthro.torsoCm;
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const syThorax = (0.4 * anthro.torsoCm) / 21.5;

  // Exact BodyParts3D clavicular / upper-chest shelf helper in tilted torso coordinates
  const getClavicularShelfPoint = (shPt: Point2D, laybackRad: number): Point2D => {
    const upX = -Math.sin(laybackRad);
    const upY = Math.cos(laybackRad);
    const antX = Math.cos(laybackRad);
    const antY = Math.sin(laybackRad);
    const shelfAntCm = 8.95 * chestScaleX + BAR_RADIUS_CM;
    const shelfUpCm = -0.85 * syThorax;
    return {
      x: shPt.x + shelfAntCm * antX + shelfUpCm * upX,
      y: shPt.y + shelfAntCm * antY + shelfUpCm * upY,
    };
  };

  // Fixed setup rack anchor (pushFactor = 0) so the barbell starts resting flush on the upper chest / clavicles
  const setupLaybackDeg = 9.0 + (fault === 'lumbar_hyperext' ? 14.5 : 0);
  const setupLaybackRad = setupLaybackDeg * DEG_TO_RAD;
  const setupHipShift = 2.4 + 1.4 * loadRatio + (fault === 'lumbar_hyperext' ? 6.8 : 0);
  const setupKneeX = ankle.x + setupHipShift * 0.42;
  const setupKneeY = ankleHeight + effTibia * Math.cos(clamp((setupHipShift * 0.42) / effTibia, -0.25, 0.25));
  const setupHipDx = setupHipShift * 0.58;
  const setupHipX = setupKneeX + setupHipDx;
  const setupHipY = setupKneeY + Math.sqrt(Math.max(100, effFemur * effFemur - setupHipDx * setupHipDx));
  const setupShoulder: Point2D = {
    x: setupHipX - anthro.torsoCm * Math.sin(setupLaybackRad),
    y: setupHipY + anthro.torsoCm * Math.cos(setupLaybackRad),
  };
  const setupShelf = getClavicularShelfPoint(setupShoulder, setupLaybackRad);
  const liveShelf = getClavicularShelfPoint(shoulder, torsoLaybackRad);

  const startBarY = setupShelf.y;
  const totalArmReach = anthro.upperArmCm + anthro.forearmCm - 0.8;
  const topBarY =
    lockoutShoulderY +
    Math.sqrt(Math.max(250, totalArmReach * totalArmReach - lateralDelta * lateralDelta)) -
    (fault === 'lumbar_hyperext' ? 3.0 : 0) -
    overheadDeficitDeg * 0.14;
  let barY = lerp(startBarY, topBarY, pushFactor);

  // Hard collision-free horizontal bar trajectory: vertical off clavicles, clearing face, then head through the window
  const faceFrontX = head.x + 12.4;
  const faceBand = 1 - smoothstep(14.0, 22.5, Math.abs(barY - head.y));
  const chestBand = 1 - smoothstep(5.5, 13.5, Math.max(0, barY - liveShelf.y));

  // Fault: bar_forward presses +9.8 cm ahead of stacked shoulder/midfoot line; shoulder mobility deficit shifts bar forward slightly
  const forwardDriftX =
    (fault === 'bar_forward' ? 9.8 * (0.35 + 0.65 * pushFactor) : 0) + overheadDeficitDeg * 0.24;
  const desiredBarX = lerp(setupShelf.x, shoulder.x + 0.6, smoothstep(0.46, 0.92, pushFactor)) + forwardDriftX;
  let barX = desiredBarX;
  if (chestBand > 0.01) {
    barX = Math.max(barX, lerp(desiredBarX, liveShelf.x, chestBand));
  }
  if (faceBand > 0.01) {
    barX = Math.max(barX, lerp(desiredBarX, faceFrontX + BAR_RADIUS_CM, faceBand));
  }

  // Exact 3D reach envelope clamp (guarantees |L1 - L2| + 0.8 <= dist3(shoulder, wrist) <= L1 + L2 - 0.35)
  const maxReachSag = Math.sqrt(
    Math.max(120, (anthro.upperArmCm + anthro.forearmCm - 0.35) ** 2 - lateralDelta * lateralDelta)
  );
  const minReach3D = Math.abs(anthro.upperArmCm - anthro.forearmCm) + 0.8;
  const minReachSag = Math.sqrt(Math.max(0, minReach3D * minReach3D - lateralDelta * lateralDelta));
  const distToBar = Math.hypot(barX - shoulder.x, barY - shoulder.y);
  if (distToBar > maxReachSag && distToBar > 1e-4) {
    const scale = maxReachSag / distToBar;
    barX = shoulder.x + (barX - shoulder.x) * scale;
    barY = shoulder.y + (barY - shoulder.y) * scale;
  } else if (distToBar < minReachSag && distToBar > 1e-4) {
    const scale = minReachSag / distToBar;
    barX = shoulder.x + (barX - shoulder.x) * scale;
    barY = shoulder.y + (barY - shoulder.y) * scale;
  }

  const barPosition: Point2D = { x: barX, y: barY };
  const wrist: Point2D = { x: barX, y: barY };

  // Singularity-free 3D rigid arm IK for OHP (elbows slightly ahead of bar at clavicular rack, stacking smoothly overhead)
  const ohpElbow3D = solveArm3D(
    shoulder.x,
    shoulder.y,
    shoulderHalf,
    wrist.x,
    wrist.y,
    handHalf,
    anthro.upperArmCm,
    anthro.forearmCm,
    lerp(0.55, 0.22, pushFactor),
    lerp(-0.90, -0.35, pushFactor),
    lerp(0.24, 0.45, pushFactor)
  );
  const elbow: Point2D = { x: ohpElbow3D.x, y: ohpElbow3D.y };
  const elbowFlexDeg = ohpElbow3D.elbowDeg;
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

  const armShoulderMassKg = 0.072 * bwKg;
  const armElbowMassKg = 0.025 * bwKg;
  const torques: JointTorque[] = [
    {
      id: 'shoulder',
      label: 'Spalla (Deltoide Ant.)',
      torqueNm:
        (((barLoadKg + armShoulderMassKg) * 9.81 * shoulderMomentArmCm) / 100) * concentricBoost,
      momentArmCm: shoulderMomentArmCm,
      color: '#059669',
    },
    {
      id: 'elbow',
      label: 'Gomito (Tricipiti)',
      torqueNm:
        (((barLoadKg + armElbowMassKg) * 9.81 * elbowMomentArmCm) / 100) * concentricBoost,
      momentArmCm: elbowMomentArmCm,
      color: '#2563EB',
    },
  ];

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle });
  const com = computeSystemCoM(bodyCoM, bwKg, barPosition, barLoadKg);
  const lumbarCurveOffsetCm =
    fault === 'lumbar_hyperext' ? -8.5 : -clamp(overheadDeficitDeg * 0.34, 0, 8.4);
  const thoracicCurveOffsetCm =
    thoracicOhpDeficitDeg * 0.14 - Math.max(0, spineMobDeg - 44) * 0.08 * pushFactor;
  const ohpSpineFlexDeg = clamp(lumbarCurveOffsetCm * 2.6 + thoracicCurveOffsetCm * 1.1, -34, 16);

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
  } else if (thoracicOhpDeficitDeg > 7 && shMobDeg >= 168) {
    jointStress = {
      jointLabel: 'Rachide Toracico & Lombare L5',
      faultLabel: `Estensione Toracica Ridotta (${spineMobDeg}°)`,
      level: thoracicOhpDeficitDeg > 14 ? 'high' : 'caution',
      stressDeltaLabel: `Iperlordosi Compensatoria`,
      note: 'La rigidità dorsale impedisce di aprire il petto sotto la barra: il tratto lombare compensa inarcandosi in chiusura overhead.',
    };
  } else if (overheadDeficitDeg > 4.5) {
    jointStress = {
      jointLabel: 'Spalla & Lombare L5/S1',
      faultLabel: `Compenso Mobilità Spalla (${shMobDeg}°)`,
      level: overheadDeficitDeg > 13 ? 'high' : 'caution',
      stressDeltaLabel: `Iperlordosi +${Math.round(overheadDeficitDeg * 1.9)}%`,
      note: 'Flessione overhead limitata: il tratto lombare si inarca per portare il bilanciere sopra la base di appoggio.',
    };
  } else if (Math.abs(settings.unilateralBiasPct ?? 0) >= 8) {
    const lagSide = (settings.unilateralBiasPct ?? 0) > 0 ? 'SX' : 'DX';
    jointStress = {
      jointLabel: `Spalla & Braccio ${lagSide}`,
      faultLabel: `Spinta Asimmetrica (Tilt ${Math.abs(comp.barRollDeg).toFixed(1)}°)`,
      level: Math.abs(settings.unilateralBiasPct) >= 16 ? 'high' : 'caution',
      stressDeltaLabel: `Compenso ${lagSide}`,
      note: `Spinta dominante sul lato opposto: il bilanciere si inclina sopra la testa e sovraccarica cuffia e trapezio.`,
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
      ? fault === 'lumbar_hyperext' || overheadDeficitDeg > 8
        ? 'Lockout · Compenso Iperestensione Lombare'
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
    thoracicCurveOffsetCm,
    spineFlexionDeg: ohpSpineFlexDeg,
    jointStress,
    compensation: comp,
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
      spineFlexionDeg: ohpSpineFlexDeg,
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

  // Exact 3D grip width & arm geometry (zero 3D humerus stretch across all grip widths!)
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm('pullup', anthro, settings);
  const lateralDelta = Math.abs(handHalf - shoulderHalf);
  const gripNorm = clamp((handHalf * 2 - 36) / 48, 0, 1);

  const totalArmReach = anthro.upperArmCm + anthro.forearmCm - 0.25;
  const deadHangDrop = Math.sqrt(
    Math.max(250, totalArmReach * totalArmReach - lateralDelta * lateralDelta)
  );
  const startShoulderY = fixedBarY - deadHangDrop;

  // Chin-over-bar peak height: ensures chin cleanly clears the bar even on petite athletes & neck_poke
  const peakShoulderY =
    fixedBarY - lerp(5.0, 6.8, gripNorm) - (fault === 'neck_poke' ? 0.8 : 0);

  const latDrive = Math.pow(pullFactor, 0.94);
  let shoulderY = lerp(startShoulderY, peakShoulderY, latDrive);

  // Smooth horizontal chest-behind-bar arc so head clears the bar naturally while staying compact under CoM
  let shoulderX =
    -lerp(0.0, lerp(14.5, 12.2, gripNorm), smoothstep(0.03, 0.88, pullFactor)) -
    (fault === 'neck_poke' ? 0 : 1.4 * pullFactor);

  // Clamp shoulder within strict 3D arm reach so solveArm3DWithTargetZ preserves exact bone lengths (0.0 cm error)
  const maxSagReach = Math.sqrt(
    Math.max(120, (anthro.upperArmCm + anthro.forearmCm - 0.15) ** 2 - lateralDelta * lateralDelta)
  );
  const minSagReach = Math.max(
    4,
    Math.sqrt(
      Math.max(
        16,
        (Math.abs(anthro.upperArmCm - anthro.forearmCm) + 1.2) ** 2 - lateralDelta * lateralDelta
      )
    )
  );
  const sagDist = Math.hypot(shoulderX - wrist.x, shoulderY - wrist.y);
  if (sagDist > maxSagReach) {
    const s = maxSagReach / sagDist;
    shoulderX = wrist.x + (shoulderX - wrist.x) * s;
    shoulderY = wrist.y + (shoulderY - wrist.y) * s;
  } else if (sagDist < minSagReach) {
    const s = minSagReach / Math.max(0.5, sagDist);
    shoulderX = wrist.x + (shoulderX - wrist.x) * s;
    shoulderY = wrist.y + (shoulderY - wrist.y) * s;
  }

  const shoulder: Point2D = { x: shoulderX, y: shoulderY };

  // Scapular-plane 3D rigid arm IK for Pull-up:
  // Keeps forearms aligned nearly vertically beneath the hands without abnormal outward elbow flare,
  // while neck_poke fault ("spalle chiuse") visibly flares elbows outward.
  const cleanPullElbowZ = Math.max(
    shoulderHalf + 2.5 * pullFactor,
    handHalf + lerp(3.5, -1.0, gripNorm) * smoothstep(0.05, 0.65, pullFactor)
  );
  const targetPullElbowZ =
    cleanPullElbowZ + (fault === 'neck_poke' ? 7.5 * smoothstep(0.05, 0.8, pullFactor) : 0);

  const pullElbow3D = solveArm3DWithTargetZ(
    shoulder.x,
    shoulder.y,
    shoulderHalf,
    wrist.x,
    wrist.y,
    handHalf,
    anthro.upperArmCm,
    anthro.forearmCm,
    lerp(0.32, 0.42, pullFactor),
    -1.0,
    targetPullElbowZ
  );
  const elbow: Point2D = { x: pullElbow3D.x, y: pullElbow3D.y };

  // Natural thoracic lean-back modulated by spinal mobility; neck_poke flattens chest arch & rounds upper back
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
  const spineMobBonusDeg = clamp((spineMobDeg - 45) * 0.22, -6.0, 4.5);
  const peakLeanDeg = fault === 'neck_poke' ? 8.5 : clamp(19.5 + spineMobBonusDeg, 12.5, 24.0);
  const torsoLeanBackDeg = lerp(0.5, peakLeanDeg, smoothstep(0.0, 0.95, pullFactor));
  const torsoLeanRad = torsoLeanBackDeg * DEG_TO_RAD;

  const hip: Point2D = {
    x: shoulder.x + anthro.torsoCm * Math.sin(torsoLeanRad),
    y: shoulder.y - anthro.torsoCm * Math.cos(torsoLeanRad),
  };

  // Hard radial Head + True 3D Cranium-to-Bar non-penetration clearance
  // Ensures the forehead/cranium (centered 21.2*hScale above shoulder) NEVER clips the pull-up bar!
  const pokeExtraX = fault === 'neck_poke' ? 3.2 * pullFactor : 0;
  const rawHeadX = shoulder.x + lerp(0.5, 3.2, pullFactor) + pokeExtraX;
  const headY = shoulder.y + 15.5;
  const hScale = clamp((anthro.heightCm || 176) / 168, 0.88, 1.2);
  const skullClearR = 10.6 * hScale + 2.4; // cranium radius + bar radius + margin
  let headX = rawHeadX;

  // 1. Check head/chin joint at 15.5 cm
  const dyHeadBar = headY - fixedBarY;
  if (Math.abs(dyHeadBar) < 11.4) {
    const maxSafeX = -Math.sqrt(11.4 * 11.4 - dyHeadBar * dyHeadBar);
    headX = Math.min(headX, maxSafeX);
  }
  // 2. Check true 3D cranium center at 21.2 * hScale along shoulder -> head vector
  for (let pass = 0; pass < 4; pass++) {
    const hDx = headX - shoulder.x;
    const hDy = headY - shoulder.y;
    const hLen = Math.max(1e-3, Math.hypot(hDx, hDy));
    const skX = shoulder.x + (21.2 * hScale * hDx) / hLen;
    const skY = shoulder.y + (21.2 * hScale * hDy) / hLen;
    const dBar = Math.hypot(skX - 0, skY - fixedBarY);
    if (dBar < skullClearR) {
      const dySk = skY - fixedBarY;
      if (Math.abs(dySk) < skullClearR) {
        const safeSkX = -Math.sqrt(Math.max(0, skullClearR * skullClearR - dySk * dySk));
        if (skX > safeSkX) {
          // Tilt head posteriorly behind the bar while maintaining exact neck length
          const scaleRatio = 15.5 / (21.2 * hScale);
          headX = shoulder.x + (safeSkX - shoulder.x) * scaleRatio;
        }
      }
    } else {
      break;
    }
  }
  const head: Point2D = { x: headX, y: headY };

  // Exact Pendulum System CoM Equilibrium (CoM_x === 0 under bar on ALL clean configs!)
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const addedKg = clamp(settings.pullupAddedKg || 0, 0, 80);

  const pullLegs = computeLowerBodyLateralZ('pullup', anthro, settings, pullFactor);
  const evalLegsForAngle = (angleDeg: number) => {
    const rad = angleDeg * DEG_TO_RAD;
    const kn: Point2D = {
      x: hip.x + pullLegs.effFemur * Math.sin(rad),
      y: hip.y - pullLegs.effFemur * Math.cos(rad),
    };
    const an: Point2D = {
      x: kn.x + pullLegs.effTibia * Math.sin(rad),
      y: kn.y - pullLegs.effTibia * Math.cos(rad),
    };
    const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee: kn, ankle: an });
    const sysCoM = computeSystemCoM(bodyCoM, bwKg, hip, addedKg);
    return { kn, an, sysCoM, rad };
  };

  // Target System CoM_x: 0.0 cm in clean strict pull-up; sinusoidal kipping wave in kipping_swing fault
  const targetCoMX =
    fault === 'kipping_swing' ? Math.sin(progress * Math.PI * 2) * 14.0 : 0;

  let lo = -30;
  let hi = 72;
  for (let iter = 0; iter < 16; iter++) {
    const mid = (lo + hi) * 0.5;
    if (evalLegsForAngle(mid).sysCoM.x < targetCoMX) lo = mid;
    else hi = mid;
  }
  const solvedLegAngleDeg = (lo + hi) * 0.5;
  const { kn: knee, an: ankle, sysCoM: com, rad: legLineAngleRad } = evalLegsForAngle(solvedLegAngleDeg);

  const footHeel: Point2D = {
    x: ankle.x - 4 * Math.cos(legLineAngleRad),
    y: ankle.y - 4 * Math.sin(legLineAngleRad),
  };
  const footToe: Point2D = {
    x: ankle.x + 13 * Math.cos(legLineAngleRad),
    y: ankle.y - 6,
  };

  const elbowFlexDeg = pullElbow3D.elbowDeg;
  // True 3D humerothoracic angle (accounts for frontal Z abduction in wide/shoulder grips, never understated by 2D projection)
  const hx3 = hip.x - shoulder.x;
  const hy3 = hip.y - shoulder.y;
  const hLen3 = Math.max(1e-4, Math.hypot(hx3, hy3));
  const ex3 = pullElbow3D.x - shoulder.x;
  const ey3 = pullElbow3D.y - shoulder.y;
  const ez3 = pullElbow3D.z - shoulderHalf;
  const eLen3 = Math.max(1e-4, Math.hypot(ex3, ey3, ez3));
  const shoulderFlexDeg =
    Math.acos(clamp((hx3 * ex3 + hy3 * ey3) / (hLen3 * eLen3), -1, 1)) * RAD_TO_DEG;

  const shoulderAngleOverlay = makeAngleArc(
    'shoulder',
    'Spalla (Chiusura Omero-Busto)',
    shoulder,
    hip,
    elbow,
    '#059669'
  );
  shoulderAngleOverlay.degrees = shoulderFlexDeg;

  const angles: JointAngle[] = [
    shoulderAngleOverlay,
    makeAngleArc('elbow', 'Gomito', elbow, shoulder, wrist, '#2563EB'),
  ];

  const liftedMassKg = (bwKg + addedKg) * 0.94;
  const concentricBoost = progress > 0.02 && progress < 0.48 ? 1.04 : 1.0;

  const shoulderMomentArmCm = Math.hypot(
    Math.abs(elbow.x - shoulder.x),
    Math.abs(pullElbow3D.z - shoulderHalf) * 0.72 * Math.sin(clamp(shoulderFlexDeg, 0, 180) * DEG_TO_RAD)
  );
  const elbowMomentArmCm =
    Math.hypot(Math.abs(wrist.x - elbow.x), Math.abs(handHalf - pullElbow3D.z) * 0.5) +
    anthro.forearmCm * 0.14 * Math.sin(clamp(180 - elbowFlexDeg, 0, 160) * DEG_TO_RAD);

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

  const comp = computeBilateralCompensation('pullup', settings, pullFactor);
  const shMobDeg = clamp(settings.shoulderMobilityDeg ?? 180, 145, 185);
  const pullHangMobDeficit = Math.max(0, 170 - shMobDeg) * (1 - pullFactor * 0.7);

  const pullThoracicStiffCm = Math.max(0, 38 - spineMobDeg) * 0.16 * pullFactor;
  const pullThoracicArchCm =
    fault === 'neck_poke' ? 0 : Math.max(0, spineMobDeg - 34) * 0.14 * pullFactor;

  const lumbarCurveOffsetCm =
    fault === 'neck_poke'
      ? 6.8 * pullFactor
      : pullHangMobDeficit > 4
      ? pullHangMobDeficit * 0.25
      : -pullThoracicArchCm * 0.45 + pullThoracicStiffCm * 0.35;
  const thoracicCurveOffsetCm =
    fault === 'neck_poke'
      ? 7.2 * pullFactor
      : pullThoracicStiffCm - pullThoracicArchCm;
  const pullSpineFlexDeg = clamp(
    lumbarCurveOffsetCm * 2.1 + thoracicCurveOffsetCm * 1.4,
    -24,
    28
  );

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
  } else if (pullHangMobDeficit > 6) {
    jointStress = {
      jointLabel: 'Spalla & Gran Dorsale',
      faultLabel: `Mobilità Overhead Ridotta (${shMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: 'Sospensione Compensata',
      note: 'Flessione overhead limitata in sospensione: il rachide compensa in cifosi e aumenta la tensione sul capo lungo del bicipite.',
    };
  } else if (pullThoracicStiffCm > 1.5 && pullFactor > 0.4) {
    jointStress = {
      jointLabel: 'Rachide Toracico (Chiusura)',
      faultLabel: `Colonna Toracica Rigida (${spineMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: 'Chiusura Petto Limitata',
      note: 'Estensione toracica ridotta in alto: il petto fatica ad aprirsi verso la sbarra riducendo il braccio di leva del gran dorsale.',
    };
  } else if (Math.abs(settings.unilateralBiasPct ?? 0) >= 8) {
    const domSide = (settings.unilateralBiasPct ?? 0) > 0 ? 'DX' : 'SX';
    jointStress = {
      jointLabel: `Dorsale & Spalla ${domSide}`,
      faultLabel: `Trazione Asimmetrica (+${Math.abs(settings.unilateralBiasPct)}% ${domSide})`,
      level: Math.abs(settings.unilateralBiasPct) >= 16 ? 'high' : 'caution',
      stressDeltaLabel: `Shift Laterale ${Math.abs(comp.pelvisShiftZCm).toFixed(1)} cm`,
      note: `Trazione dominante a ${domSide}: traslazione laterale del bacino e apertura asimmetrica dei gomiti.`,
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
    thoracicCurveOffsetCm,
    spineFlexionDeg: pullSpineFlexDeg,
    jointStress,
    compensation: comp,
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
      spineFlexionDeg: pullSpineFlexDeg,
    },
  };
}

/**
 * Singularity-free 3D rigid arm IK for supine Abdominal Crunch across arm positions
 * ('chest' crossed over sternum, 'head' fingertips by temples, 'overhead' extended lever).
 */
export function solveCrunchArm3D(
  shoulderX: number,
  shoulderY: number,
  shoulderZ: number,
  wristX: number,
  wristY: number,
  handZ: number,
  upperArmCm: number,
  forearmCm: number,
  armPos: ExerciseSettings['crunchArmPos'],
  upperTanRad: number
): { x: number; y: number; z: number; elbowDeg: number } {
  const tanX = Math.cos(upperTanRad);
  const tanY = Math.sin(upperTanRad);
  const antX = -tanY;
  const antY = tanX;

  let solved: { x: number; y: number; z: number; elbowDeg: number };
  if (armPos === 'head') {
    // Elbows flared laterally wide so arms clear temples & shoulders naturally
    solved = solveArm3D(
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      handZ,
      upperArmCm,
      forearmCm,
      antX * 0.25 - tanX * 0.1,
      antY * 0.25 - tanY * 0.1 + 0.18,
      1.35
    );
  } else if (armPos === 'overhead') {
    // Arms nearly extended overhead with soft lateral/anterior elbow micro-bend
    solved = solveArm3D(
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      handZ,
      upperArmCm,
      forearmCm,
      antX * 0.45,
      antY * 0.45 + 0.2,
      0.85
    );
  } else {
    // 'chest': elbows tucked comfortably beside lower ribs, clear of floor mat
    solved = solveArm3D(
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      handZ,
      upperArmCm,
      forearmCm,
      -tanX * 0.85 + antX * 0.18,
      -tanY * 0.85 + antY * 0.18,
      0.82
    );
  }

  // Floor-mat clearance guard: elbows in supine Crunch can never sink below matTopY (2 cm) + humerus radius
  if (solved.y < 5.2) {
    const lifted = solveArm3D(
      shoulderX,
      shoulderY,
      shoulderZ,
      wristX,
      wristY,
      handZ,
      upperArmCm,
      forearmCm,
      -tanX * 0.25,
      0.92,
      0.95
    );
    if (lifted.y > solved.y) solved = lifted;
  }
  return solved;
}

/**
 * Multi-Segment Supine Abdominal Crunch Solver (Floor Mat, Bent Knees)
 * - Athlete lies supine on a 2 cm exercise mat: head toward +X, pelvis anchored at hip.x = -12 cm,
 *   knees flexed ~86° pointing UP (+Y), feet planted flat on the mat.
 * - True segmental vertebral flexion: lower lumbar (L5–L3) stays pressed against the mat while
 *   thoracolumbar (L2–T8) and upper thorax (T7–C7) roll upward along an exact constant-arc-length
 *   chain governed by settings.spineMobilityDeg (20°–65°).
 * - Fault 'hip_flexor_situp': locks spine rigid and hinges at the hip (classic sit-up), spiking iliopsoas & L5 shear.
 * - Fault 'neck_pull': reduces thoracic curl while yanking cervical spine sharply into flexion.
 */
function solveCrunchFrame(
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  progress: number
): KinematicFrame {
  const curlFactor = cycleToDepth(progress); // 0 = supine rest, 1 = peak crunch contraction
  const fault = settings.technicalFault;
  const armPos = settings.crunchArmPos ?? 'chest';
  const spineMobDeg = clamp(settings.spineMobilityDeg ?? 45, 20, 65);
  const addedKg = clamp(settings.crunchAddedKg ?? 0, 0, 25);
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);

  const matTopY = 2.0;
  const chestScaleX = clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const massScale = clamp(Math.pow(Math.max(45, bwKg) / 72, 0.28), 0.88, 1.22);

  // Pelvis anchored on mat; knees bent ~86°; feet flat on mat
  const hip: Point2D = { x: -12.0, y: matTopY + 7.8 * massScale };
  const legs = computeLowerBodyLateralZ('crunch', anthro, settings, curlFactor);
  const effFemur = legs.effFemur;
  const effTibia = legs.effTibia;
  const ankleY = matTopY + 7.0;

  const targetKneeRad = 86 * DEG_TO_RAD;
  const targetHipAnkleDist = Math.sqrt(
    effFemur * effFemur + effTibia * effTibia - 2 * effFemur * effTibia * Math.cos(targetKneeRad)
  );
  const clampedHipAnkleDist = clamp(
    targetHipAnkleDist,
    Math.abs(effFemur - effTibia) + 4,
    effFemur + effTibia - 3
  );
  const hipAnkleDx = Math.sqrt(
    Math.max(100, clampedHipAnkleDist * clampedHipAnkleDist - (hip.y - ankleY) ** 2)
  );
  const ankle: Point2D = { x: hip.x - hipAnkleDx, y: ankleY };
  const knee = solveTwoLinkIK(hip, ankle, effFemur, effTibia, -1);
  const footHeel: Point2D = { x: ankle.x + 5, y: matTopY };
  const footToe: Point2D = { x: ankle.x - 15, y: matTopY };

  // Resting supine torso baseline elevation (slight slope from sacrum to scapulae)
  const restShoulderY = matTopY + 8.8 * chestScaleX;
  const baseElevRad = Math.asin(clamp((restShoulderY - hip.y) / anthro.torsoCm, -0.12, 0.12));

  // Multi-segment constant-arc-length spinal curl vs rigid sit-up fault
  const isSitupFault = fault === 'hip_flexor_situp';
  const isNeckPullFault = fault === 'neck_pull';
  const targetSpineFlexDeg = isSitupFault
    ? 6.5 * curlFactor
    : (isNeckPullFault ? spineMobDeg * 0.72 : spineMobDeg) * curlFactor;
  const phi = targetSpineFlexDeg * DEG_TO_RAD;

  const L0 = anthro.torsoCm * 0.25; // lower lumbar (L5–L3)
  const L1 = anthro.torsoCm * 0.35; // thoracolumbar (L2–T8)
  const L2 = anthro.torsoCm * 0.40; // upper thorax (T7–C7)

  const situpHipLiftRad = isSitupFault ? 52 * DEG_TO_RAD * curlFactor : 0;
  const th0 = baseElevRad + situpHipLiftRad + (isSitupFault ? 0.04 : 0.07) * phi;
  const th1 = baseElevRad + situpHipLiftRad + (isSitupFault ? 0.45 : 0.50) * phi;
  const th2 = baseElevRad + situpHipLiftRad + 1.0 * phi;

  const p1: Point2D = {
    x: hip.x + L0 * Math.cos(th0),
    y: hip.y + L0 * Math.sin(th0),
  };
  const p2: Point2D = {
    x: p1.x + L1 * Math.cos(th1),
    y: p1.y + L1 * Math.sin(th1),
  };
  const shoulder: Point2D = {
    x: p2.x + L2 * Math.cos(th2),
    y: p2.y + L2 * Math.sin(th2),
  };

  // Compute exact perpendicular posterior bow of mid-spine relative to straight hip->shoulder chord
  const chordDx = shoulder.x - hip.x;
  const chordDy = shoulder.y - hip.y;
  const chordLen = Math.max(10, Math.hypot(chordDx, chordDy));
  const chordUpX = chordDx / chordLen;
  const chordUpY = chordDy / chordLen;
  // Supine anterior (chest) normal = (-upY, +upX) pointing UP (+Y)
  const chordAntX = -chordUpY;
  const chordAntY = chordUpX;

  const t1 = ((p1.x - hip.x) * chordUpX + (p1.y - hip.y) * chordUpY) / chordLen;
  const t2 = ((p2.x - hip.x) * chordUpX + (p2.y - hip.y) * chordUpY) / chordLen;
  const chordAt1X = hip.x + chordDx * t1;
  const chordAt1Y = hip.y + chordDy * t1;
  const chordAt2X = hip.x + chordDx * t2;
  const chordAt2Y = hip.y + chordDy * t2;

  // Positive offset = posterior flexion bow (lumbar pressed down into mat while thorax curls up)
  const bowLumbar = -((p1.x - chordAt1X) * chordAntX + (p1.y - chordAt1Y) * chordAntY);
  const bowMid = -((p2.x - chordAt2X) * chordAntX + (p2.y - chordAt2Y) * chordAntY);
  const lumbarCurveOffsetCm = clamp(Math.max(bowLumbar, bowMid) * 1.15, 0, 14.5);
  const thoracicCurveOffsetCm = clamp(
    bowMid * 1.18 + (isSitupFault ? 0.3 : phi * 3.8),
    0,
    14.0
  );

  // Head & cervical spine following upper thoracic tangent (with excessive chin-tuck in neck_pull)
  const upperTanRad = th2;
  const tanX = Math.cos(upperTanRad);
  const tanY = Math.sin(upperTanRad);
  const antX = -tanY;
  const antY = tanX;

  const cervicalFlexRad =
    (isNeckPullFault ? 38 * curlFactor : 9 * curlFactor) * DEG_TO_RAD;
  const headAngleRad = upperTanRad + cervicalFlexRad;
  const neckLen = 15.2;
  const head: Point2D = {
    x: shoulder.x + neckLen * Math.cos(headAngleRad),
    y: Math.max(matTopY + 9.2, shoulder.y + neckLen * Math.sin(headAngleRad)),
  };

  // Exact 3D arm & hand positioning by variant ('chest', 'head', 'overhead')
  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const handHalf = getConstrainedGripHalfCm('crunch', anthro, settings);
  const lateralDelta = Math.abs(handHalf - shoulderHalf);
  const maxArmSag = Math.sqrt(
    Math.max(100, (anthro.upperArmCm + anthro.forearmCm - 0.5) ** 2 - lateralDelta * lateralDelta)
  );
  const minArm3D = Math.abs(anthro.upperArmCm - anthro.forearmCm) + 1.2;
  const minArmSag = Math.sqrt(Math.max(0, minArm3D * minArm3D - lateralDelta * lateralDelta));

  let rawWrist: Point2D;
  if (armPos === 'head') {
    rawWrist = computeCrunchHeadWrist(
      shoulder,
      head,
      headAngleRad,
      anthro.heightCm,
      addedKg,
      matTopY,
      isNeckPullFault
    );
  } else if (armPos === 'overhead') {
    const extReach = Math.min(maxArmSag * 0.91, (anthro.upperArmCm + anthro.forearmCm) * 0.88);
    const armElevRad = upperTanRad + 10 * DEG_TO_RAD;
    rawWrist = {
      x: shoulder.x + extReach * Math.cos(armElevRad),
      y: Math.max(matTopY + 6.5, shoulder.y + extReach * Math.sin(armElevRad)),
    };
  } else {
    // 'chest': hands crossed over upper sternum / holding plate cleanly ON TOP of sternum
    const { thicknessCm: chestPlateThick } = getCrunchPlateDimensionsCm(addedKg);
    const chestOff = 12.6 * chestScaleX + (addedKg > 0 ? chestPlateThick * 0.5 + 2.4 : 0);
    rawWrist = {
      x: shoulder.x - 14.5 * tanX + chestOff * antX,
      y: Math.max(matTopY + 12.0, shoulder.y - 14.5 * tanY + chestOff * antY),
    };
  }

  // Enforce solid-disc vs full-body (skull, neck, torso, thighs, mat) clearance when plate is loaded
  if (addedKg > 0) {
    rawWrist = pushCrunchWristOutOfBody(
      rawWrist,
      hip,
      knee,
      shoulder,
      head,
      null,
      anthro,
      addedKg,
      matTopY,
      armPos,
      false
    );
  }

  // Strictly enforce 3D arm reach annulus (0.0 cm bone stretch)
  const wDx = rawWrist.x - shoulder.x;
  const wDy = rawWrist.y - shoulder.y;
  const wDist = Math.hypot(wDx, wDy);
  let wrist: Point2D = rawWrist;
  if (wDist > maxArmSag && wDist > 1e-4) {
    const s = maxArmSag / wDist;
    wrist = { x: shoulder.x + wDx * s, y: shoulder.y + wDy * s };
  } else if (wDist < minArmSag && wDist > 1e-4) {
    const s = minArmSag / wDist;
    wrist = { x: shoulder.x + wDx * s, y: shoulder.y + wDy * s };
  }

  const elbow3D = solveCrunchArm3D(
    shoulder.x,
    shoulder.y,
    shoulderHalf,
    wrist.x,
    wrist.y,
    handHalf,
    anthro.upperArmCm,
    anthro.forearmCm,
    armPos,
    upperTanRad
  );
  const elbow: Point2D = { x: elbow3D.x, y: elbow3D.y };

  // Joint angles & spinal curl telemetry
  const hipAngle = angleDegBetweenPoints(hip, knee, shoulder);
  const kneeAngle = angleDegBetweenPoints(knee, ankle, hip);
  const torsoElevationDeg = Math.atan2(shoulder.y - hip.y, Math.max(1e-3, shoulder.x - hip.x)) * RAD_TO_DEG;

  const spinePivot: Point2D = { x: p1.x, y: p1.y };
  const spineRefHoriz: Point2D = { x: p1.x + 22, y: p1.y };
  const spineAngleOverlay = makeAngleArc(
    'spine',
    'Flessione Colonna',
    spinePivot,
    spineRefHoriz,
    shoulder,
    '#DC2626'
  );
  spineAngleOverlay.degrees = targetSpineFlexDeg;

  const angles: JointAngle[] = [
    spineAngleOverlay,
    makeAngleArc('hip', 'Anca', hip, knee, shoulder, '#059669'),
    makeAngleArc('knee', 'Ginocchio', knee, ankle, hip, '#2563EB'),
  ];

  // Real biomechanical torques around thoracolumbar fulcrum (T12/L1) and Hip (Iliopsoas)
  const upperTorsoMass = bwKg * 0.28;
  const headMass = bwKg * 0.08;
  const armsMass = bwKg * 0.10;
  const upperTorsoCoMX = lerp(p1.x, shoulder.x, 0.56);
  const armsCoMX = lerp(shoulder.x, wrist.x, 0.55);
  const totalUpperMass = upperTorsoMass + headMass + armsMass + addedKg;
  const upperCoMX =
    (upperTorsoCoMX * upperTorsoMass +
      head.x * headMass +
      armsCoMX * armsMass +
      wrist.x * addedKg) /
    Math.max(1, totalUpperMass);

  // Fulcrum at T12/L1 for Rectus Abdominis spinal flexion torque
  const spineFulcrumX = p1.x;
  const spineMomentArmCm = Math.max(3.5, upperCoMX - spineFulcrumX);
  const concentricBoost = progress > 0.02 && progress < 0.48 ? 1.06 : 0.94;
  // At rest (0%) supine on mat the floor supports upper body; torque engages immediately on scapular lift
  const liftEngagement = isSitupFault
    ? smoothstep(0.0, 0.14, curlFactor) * 0.65
    : smoothstep(0.0, 0.12, curlFactor);
  const spineTorqueNm =
    ((totalUpperMass * 9.81 * spineMomentArmCm) / 100) *
    (0.14 + 0.86 * liftEngagement) *
    concentricBoost;

  // Hip flexor torque: low isometric stabilization in true Crunch, massive spike in rigid Sit-Up fault
  const hipMomentArmCm = Math.max(6, upperCoMX - hip.x);
  const hipFlexorShare = isSitupFault ? 0.94 * smoothstep(0.0, 0.15, curlFactor) : 0.24 * curlFactor;
  const hipTorqueNm =
    ((totalUpperMass * 9.81 * hipMomentArmCm) / 100) * hipFlexorShare * concentricBoost;

  const torques: JointTorque[] = [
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

  const bodyCoM = computeBodyCoM({ head, shoulder, hip, elbow, wrist, knee, ankle }, [p1, p2]);
  const com = computeSystemCoM(bodyCoM, bwKg, wrist, addedKg);
  const comp = computeBilateralCompensation('crunch', settings, curlFactor);

  let jointStress: JointStressAlert | null = null;
  if (isNeckPullFault) {
    jointStress = {
      jointLabel: 'Rachide Cervicale (C4–C7)',
      faultLabel: 'Trazione Cervicale',
      level: 'high',
      stressDeltaLabel: 'Flessione Collo +38°',
      note: 'Le mani tirano la nuca in avanti chiudendo il mento sullo sterno: sovraccarico cervicale e minore flessione toracica.',
    };
  } else if (isSitupFault) {
    jointStress = {
      jointLabel: 'Lombare L5/S1 & Ileopsoas',
      faultLabel: 'Sit-Up Rigido (Busto Dritto)',
      level: 'high',
      stressDeltaLabel: 'Taglio L5 +64% · Psoas',
      note: 'Colonna bloccata dritta e flessione concentrata sull’anca: l’ileopsoas tira anteriormente le vertebre lombari riducendo l’isolamento addominale.',
    };
  } else if (spineMobDeg < 30 && curlFactor > 0.35) {
    jointStress = {
      jointLabel: 'Rachide Toraco-Lombare',
      faultLabel: `Mobilità Colonna Rigida (${spineMobDeg}°)`,
      level: 'caution',
      stressDeltaLabel: `Curl Limitato a ${spineMobDeg}°`,
      note: 'Flessione segmentale limitata: le scapole si staccano poco dal tappetino. Esegui curl lenti con espirazione profonda per mobilizzare T6–L2.',
    };
  } else if (Math.abs(settings.unilateralBiasPct ?? 0) >= 8) {
    const domSide = (settings.unilateralBiasPct ?? 0) > 0 ? 'DX' : 'SX';
    jointStress = {
      jointLabel: `Obliqui & Rachide (${domSide})`,
      faultLabel: `Flessione Asimmetrica (+${Math.abs(settings.unilateralBiasPct)}% ${domSide})`,
      level: Math.abs(settings.unilateralBiasPct) >= 16 ? 'high' : 'caution',
      stressDeltaLabel: `Shift Torace ${Math.abs(comp.torsoCounterShiftZCm).toFixed(1)} cm`,
      note: `Contrazione sbilanciata verso il lato ${domSide}: deviazione laterale della gabbia toracica durante la salita.`,
    };
  }

  const phaseLabel =
    progress < 0.08 || progress > 0.92
      ? 'Posizione Supina (Lombare al Tappetino)'
      : progress < 0.45
      ? isSitupFault
        ? 'Salita Rigida · Dominanza Ileopsoas'
        : isNeckPullFault
        ? 'Salita · Trazione Cervicale'
        : 'Fase Concentrica (Arrotolamento Toracico)'
      : progress <= 0.55
      ? isSitupFault
        ? 'Picco Sit-Up · Lombare Staccata'
        : isNeckPullFault
        ? 'Picco · Eccessiva Flessione Cervicale'
        : `Picco Contrazione (Flessione ${targetSpineFlexDeg.toFixed(0)}°)`
      : 'Fase Eccentrica (Srotolamento Controllato)';

  return {
    progress,
    phaseLabel,
    barPosition: { x: shoulder.x, y: shoulder.y },
    com,
    lumbarCurveOffsetCm,
    thoracicCurveOffsetCm,
    spineFlexionDeg: targetSpineFlexDeg,
    jointStress,
    compensation: comp,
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
      torsoLeanDeg: torsoElevationDeg,
      spineFlexionDeg: targetSpineFlexDeg,
      hipAngleDeg: hipAngle,
      kneeAngleDeg: kneeAngle,
      elbowAngleDeg: elbow3D.elbowDeg,
      hipMomentArmCm,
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
    case 'crunch':
      return solveCrunchFrame(anthro, settings, progress);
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

  if (exerciseId === 'crunch') {
    const armLabel =
      settings.crunchArmPos === 'overhead'
        ? 'braccia tese sopra la testa'
        : settings.crunchArmPos === 'head'
        ? 'mani dietro la nuca'
        : 'braccia al petto';
    const peakSpineDeg = peakFrame.metrics.spineFlexionDeg ?? 0;
    const peakSpineTorque = peakFrame.torques.find((t) => t.id === 'spine')?.torqueNm ?? 0;
    return {
      id: 'crunch',
      name: 'Crunch Addominale',
      planeLabel: 'Piano Sagittale (Supino su Tappetino)',
      description:
        'Flessione segmentale del rachide toraco-lombare con bacino e zona lombare ancorati a terra per isolare il retto addominale.',
      totalRomCm,
      startHeightCm: startFrame.metrics.barHeightCm,
      peakHeightCm: peakFrame.metrics.barHeightCm,
      leverRatioNote: `Busto ${anthro.torsoCm} cm con ${armLabel} e mobilità colonna ${settings.spineMobilityDeg}°: arrotolamento toracico di ${peakSpineDeg.toFixed(0)}°, sollevamento scapolare netto ${totalRomCm.toFixed(1)} cm e coppia addominale di ${peakSpineTorque.toFixed(0)} N·m.`,
      keyAnglesAtPeak: [
        {
          label: 'Flessione Colonna (Curl)',
          valueDeg: peakSpineDeg,
          rangeLabel: `0° → ${peakSpineDeg.toFixed(0)}°`,
        },
        {
          label: 'Chiusura Anca',
          valueDeg: peakFrame.metrics.hipAngleDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.hipAngleDeg ?? 140).toFixed(0)}° → ${(peakFrame.metrics.hipAngleDeg ?? 110).toFixed(0)}°`,
        },
        {
          label: 'Elevazione Torace',
          valueDeg: peakFrame.metrics.torsoLeanDeg ?? 0,
          rangeLabel: `${(startFrame.metrics.torsoLeanDeg ?? 1).toFixed(0)}° → ${(peakFrame.metrics.torsoLeanDeg ?? 28).toFixed(0)}°`,
        },
      ],
      mechanicalWorkIndex: Math.round((totalRomCm / 26) * 100),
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
  { id: 'crunch', label: 'Crunch', shortLabel: 'Crunch' },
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
  progress: number,
  customPose?: { overrideFrame?: KinematicFrame; customElbowZCm?: number }
): FrontalFrame {
  const sag = customPose?.overrideFrame ?? solveExerciseFrame(exerciseId, anthro, settings, progress);
  const depthFactor = cycleToDepth(sag.progress);

  const shoulderHalf = anthro.shoulderWidthCm / 2;
  const footAngleDeg = clamp(settings.footAngleDeg ?? 18, -15, 45);
  const fault = settings.technicalFault;
  const kneeTrackRad = clamp(footAngleDeg, -15, 42) * DEG_TO_RAD;

  // Synchronized 3D bilateral lower-body coordinates (identical to sagittal solver -> 0.0 cm stretch!)
  const legs = computeLowerBodyLateralZ(exerciseId, anthro, settings, depthFactor);
  const hipHalf = legs.hipHalf;
  const kneeHalf = legs.kneeHalf;
  const stanceHalf = legs.stanceHalf;

  // Synchronized physically constrained grip width (identical to sagittal solver!)
  const handHalf = getConstrainedGripHalfCm(exerciseId, anthro, settings);
  let elbowHalf = handHalf;

  if (customPose?.customElbowZCm !== undefined) {
    elbowHalf = customPose.customElbowZCm;
  } else if (exerciseId === 'squat') {
    const torsoLeanRad = (sag.metrics.torsoLeanDeg ?? 25) * DEG_TO_RAD;
    elbowHalf = solveArm3D(
      sag.joints.shoulder.x,
      sag.joints.shoulder.y,
      shoulderHalf,
      sag.joints.wrist.x,
      sag.joints.wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      -0.55 - 0.15 * Math.sin(torsoLeanRad),
      -1.0,
      0.42
    ).z;
  } else if (exerciseId === 'deadlift') {
    elbowHalf = solveArm3D(
      sag.joints.shoulder.x,
      sag.joints.shoulder.y,
      shoulderHalf,
      sag.joints.wrist.x,
      sag.joints.wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      -0.5,
      -0.1,
      0.35
    ).z;
  } else if (exerciseId === 'bench') {
    elbowHalf = solveBenchArm3D(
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
    ).z;
  } else if (exerciseId === 'ohp') {
    elbowHalf = solveArm3D(
      sag.joints.shoulder.x,
      sag.joints.shoulder.y,
      shoulderHalf,
      sag.joints.wrist.x,
      sag.joints.wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      lerp(0.55, 0.22, depthFactor),
      lerp(-0.90, -0.35, depthFactor),
      lerp(0.24, 0.45, depthFactor)
    ).z;
  } else if (exerciseId === 'pullup') {
    const gripNorm = clamp((handHalf * 2 - 36) / 48, 0, 1);
    const cleanPullElbowZ = Math.max(
      shoulderHalf + 2.5 * depthFactor,
      handHalf + lerp(3.5, -1.0, gripNorm) * smoothstep(0.05, 0.65, depthFactor)
    );
    const targetPullElbowZ =
      cleanPullElbowZ + (fault === 'neck_poke' ? 7.5 * smoothstep(0.05, 0.8, depthFactor) : 0);
    elbowHalf = solveArm3DWithTargetZ(
      sag.joints.shoulder.x,
      sag.joints.shoulder.y,
      shoulderHalf,
      sag.joints.wrist.x,
      sag.joints.wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      lerp(0.32, 0.42, depthFactor),
      -1.0,
      targetPullElbowZ
    ).z;
  } else if (exerciseId === 'crunch') {
    const upperTanRad =
      Math.atan2(
        sag.joints.shoulder.y - sag.joints.hip.y,
        Math.max(1e-3, sag.joints.shoulder.x - sag.joints.hip.x)
      ) +
      ((sag.spineFlexionDeg ?? 0) * 0.45 * DEG_TO_RAD);
    elbowHalf = solveCrunchArm3D(
      sag.joints.shoulder.x,
      sag.joints.shoulder.y,
      shoulderHalf,
      sag.joints.wrist.x,
      sag.joints.wrist.y,
      handHalf,
      anthro.upperArmCm,
      anthro.forearmCm,
      settings.crunchArmPos ?? 'chest',
      upperTanRad
    ).z;
  }

  const ankleY = sag.joints.ankle?.y ?? 8;
  const kneeY = sag.joints.knee?.y ?? ankleY + anthro.tibiaCm;
  const hipY = sag.joints.hip.y;
  const shoulderY = sag.joints.shoulder.y;
  const elbowY = sag.joints.elbow.y;
  const wristY = sag.joints.wrist.y;
  const headY = sag.joints.head.y;
  const footY = Math.min(sag.joints.footHeel?.y ?? 0, sag.joints.footToe?.y ?? 0);

  const comp = sag.compensation ?? computeBilateralCompensation(exerciseId, settings, depthFactor);
  const pelvisShiftX = comp.pelvisShiftZCm;
  const torsoShiftX = comp.torsoCounterShiftZCm;
  const barRollRad = comp.barRollDeg * DEG_TO_RAD;
  const noBarRoll = exerciseId === 'pullup' || exerciseId === 'crunch';
  const leftWristDeltaY = noBarRoll ? 0 : -handHalf * Math.sin(barRollRad);
  const rightWristDeltaY = noBarRoll ? 0 : handHalf * Math.sin(barRollRad);
  const symHeelLift = Math.min(comp.leftHeelLiftCm, comp.rightHeelLiftCm);
  const leftAnkleExtraY =
    exerciseId === 'squat' ? Math.max(0, comp.leftHeelLiftCm - symHeelLift) * 0.65 : 0;
  const rightAnkleExtraY =
    exerciseId === 'squat' ? Math.max(0, comp.rightHeelLiftCm - symHeelLift) * 0.65 : 0;

  const toeLateralExtra = Math.sin(kneeTrackRad) * 13.5;

  const legPelvisShiftX = exerciseId === 'pullup' ? pelvisShiftX : pelvisShiftX * 0.35;
  const footPelvisShiftX = exerciseId === 'pullup' ? pelvisShiftX : 0;

  const leftKneeX = -Math.max(8.5, kneeHalf - comp.leftKneeExtraValgusCm) + legPelvisShiftX;
  const rightKneeX = Math.max(8.5, kneeHalf - comp.rightKneeExtraValgusCm) + legPelvisShiftX;

  return {
    barY: noBarRoll ? wristY : sag.barPosition.y,
    barRollDeg: noBarRoll ? 0 : comp.barRollDeg,
    heelLiftCm: [comp.leftHeelLiftCm, comp.rightHeelLiftCm],
    barHalfWidthCm: Math.max(66, handHalf + 26),
    handHalfSpanCm: handHalf,
    stanceHalfWidthCm: stanceHalf,
    head: { x: torsoShiftX * 0.78, y: headY },
    neckBase: { x: torsoShiftX, y: shoulderY + 2 },
    pelvisCenter: { x: pelvisShiftX, y: hipY },
    shoulders: [
      { x: -shoulderHalf + torsoShiftX, y: shoulderY },
      { x: shoulderHalf + torsoShiftX, y: shoulderY },
    ],
    elbows: [
      { x: -elbowHalf - comp.leftElbowFlareExtraCm + torsoShiftX * 0.45, y: elbowY + comp.leftArmDropCm * 0.4 },
      { x: elbowHalf + comp.rightElbowFlareExtraCm + torsoShiftX * 0.45, y: elbowY + comp.rightArmDropCm * 0.4 },
    ],
    wrists: [
      { x: -handHalf, y: wristY + leftWristDeltaY },
      { x: handHalf, y: wristY + rightWristDeltaY },
    ],
    hips: [
      { x: -hipHalf + pelvisShiftX, y: hipY },
      { x: hipHalf + pelvisShiftX, y: hipY },
    ],
    knees: [
      { x: leftKneeX, y: kneeY },
      { x: rightKneeX, y: kneeY },
    ],
    ankles: [
      { x: -stanceHalf + footPelvisShiftX, y: ankleY + leftAnkleExtraY },
      { x: stanceHalf + footPelvisShiftX, y: ankleY + rightAnkleExtraY },
    ],
    feetOuter: [
      { x: -Math.max(4.5, stanceHalf + toeLateralExtra) + footPelvisShiftX, y: footY },
      { x: Math.max(4.5, stanceHalf + toeLateralExtra) + footPelvisShiftX, y: footY },
    ],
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
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const externalLoadKg =
    exerciseId === 'pullup'
      ? clamp(settings.pullupAddedKg || 0, 0, 80)
      : exerciseId === 'crunch'
      ? clamp(settings.crunchAddedKg || 0, 0, 25)
      : clamp(settings.barbellLoadKg || 100, 20, 350);

  const effectiveLoadKg =
    exerciseId === 'pullup'
      ? bwKg + externalLoadKg
      : exerciseId === 'crunch'
      ? Math.round(bwKg * 0.46) + externalLoadKg
      : externalLoadKg;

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
  // Squat & Bench: 0.50 -> 1.00 (ascent); Deadlift, OHP, Pullup & Crunch: 0.00 -> 0.50
  const halfIdx = fullSamples / 2;
  const startIdx = exerciseId === 'squat' || exerciseId === 'bench' ? halfIdx : 0;
  const endIdx = exerciseId === 'squat' || exerciseId === 'bench' ? fullSamples : halfIdx;

  // Exact concentric gravitational work (W = ΔU_external + ΔU_bodyCoM = (m_body + m_ext) * g * Δy_sysCoM)
  const concStart = frames[startIdx];
  const concEnd = frames[endIdx];
  const extStartY =
    exerciseId === 'pullup'
      ? concStart.joints.hip.y
      : exerciseId === 'crunch'
      ? concStart.joints.wrist.y
      : concStart.barPosition.y;
  const extEndY =
    exerciseId === 'pullup'
      ? concEnd.joints.hip.y
      : exerciseId === 'crunch'
      ? concEnd.joints.wrist.y
      : concEnd.barPosition.y;

  const externalWorkJ = externalLoadKg * 9.81 * (Math.max(0, extEndY - extStartY) / 100);
  const totalSysDeltaYCm = Math.max(0, concEnd.com.y - concStart.com.y);
  const totalSystemWorkJ = (bwKg + externalLoadKg) * 9.81 * (totalSysDeltaYCm / 100);
  const bodyWorkJ = Math.max(0, totalSystemWorkJ - externalWorkJ);
  const mechanicalWorkJ = externalWorkJ + bodyWorkJ;

  let stickingPointProgress = frames[startIdx].progress;
  let stickingPointBarCm = frames[startIdx].metrics.barHeightCm;
  let maxDemand = -1;

  for (let i = startIdx; i <= endIdx; i++) {
    const f = frames[i];
    let totalTorque = 0;
    for (let j = 0; j < f.torques.length; j++) {
      totalTorque += f.torques[j].torqueNm;
    }
    if (totalTorque > maxDemand) {
      maxDemand = totalTorque;
      stickingPointProgress = f.progress;
      stickingPointBarCm = f.metrics.barHeightCm;
    }
  }

  return {
    effectiveLoadKg,
    mechanicalWorkJ,
    externalWorkJ,
    bodyWorkJ,
    stickingPointProgress,
    stickingPointBarCm,
    peakTorques: torqueMeta,
  };
}

export interface ManualPoseWorkSummary {
  mechanicalWorkJ: number;
  externalWorkJ: number;
  bodyWorkJ: number;
  liveRomCm: number;
  baseHeightCm: number;
  liveHeightCm: number;
}

/**
 * Computes live concentric gravitational work (W = ΔU_ext + ΔU_body) and vertical excursion
 * for a manually dragged pose relative to the exercise's concentric anchor (lockout for Squat/Bench;
 * start position for Deadlift/OHP/Pull-up/Crunch).
 */
export function computeManualPoseWork(
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  settings: ExerciseSettings,
  manualFrame: KinematicFrame
): ManualPoseWorkSummary {
  const bwKg = clamp(anthro.bodyWeightKg || 78, 40, 160);
  const externalLoadKg =
    exerciseId === 'pullup'
      ? clamp(settings.pullupAddedKg || 0, 0, 80)
      : exerciseId === 'crunch'
      ? clamp(settings.crunchAddedKg || 0, 0, 25)
      : clamp(settings.barbellLoadKg || 100, 20, 350);

  const baseFrame = solveExerciseFrame(exerciseId, anthro, settings, 0);
  const isEccentricFirst = exerciseId === 'squat' || exerciseId === 'bench';

  const baseExtY =
    exerciseId === 'pullup'
      ? baseFrame.joints.hip.y
      : exerciseId === 'crunch'
      ? baseFrame.joints.wrist.y
      : baseFrame.barPosition.y;
  const liveExtY =
    exerciseId === 'pullup'
      ? manualFrame.joints.hip.y
      : exerciseId === 'crunch'
      ? manualFrame.joints.wrist.y
      : manualFrame.barPosition.y;

  const extDeltaYCm = isEccentricFirst
    ? Math.max(0, baseExtY - liveExtY)
    : Math.max(0, liveExtY - baseExtY);
  const sysDeltaYCm = isEccentricFirst
    ? Math.max(0, baseFrame.com.y - manualFrame.com.y)
    : Math.max(0, manualFrame.com.y - baseFrame.com.y);

  const externalWorkJ = externalLoadKg * 9.81 * (extDeltaYCm / 100);
  const totalSystemWorkJ = (bwKg + externalLoadKg) * 9.81 * (sysDeltaYCm / 100);
  const bodyWorkJ = Math.max(0, totalSystemWorkJ - externalWorkJ);
  const mechanicalWorkJ = externalWorkJ + bodyWorkJ;

  const baseHeightCm = baseFrame.metrics.barHeightCm;
  const liveHeightCm = manualFrame.metrics.barHeightCm;
  const liveRomCm = Math.abs(liveHeightCm - baseHeightCm);

  return {
    mechanicalWorkJ,
    externalWorkJ,
    bodyWorkJ,
    liveRomCm,
    baseHeightCm,
    liveHeightCm,
  };
}


