export interface Anthropometrics {
  heightCm: number;
  bodyWeightKg: number;
  femurCm: number;
  tibiaCm: number;
  torsoCm: number;
  upperArmCm: number;
  forearmCm: number;
  shoulderWidthCm: number;
  chestDepthCm: number;
}

export type ExerciseId = 'squat' | 'bench' | 'deadlift' | 'ohp' | 'pullup' | 'crunch';

export type SquatDepth = 'half' | 'parallel' | 'deep';
export type SquatBarPosition = 'high' | 'low';
export type BenchGrip = 'narrow' | 'medium' | 'wide';
export type BenchArch = 'flat' | 'moderate' | 'high';
export type DeadliftStyle = 'conventional' | 'sumo';
export type PullupGrip = 'narrow' | 'shoulder' | 'wide';
export type CrunchArmPosition = 'chest' | 'head' | 'overhead';

export type TechnicalFaultId =
  | 'none'
  | 'knee_valgus'
  | 'knee_varus'
  | 'butt_wink'
  | 'good_morning_squat'
  | 'forward_lean_shift'
  | 'backward_heel_shift'
  | 'heel_rise'
  | 'lumbar_rounding'
  | 'bar_drift'
  | 'hip_shoot_early'
  | 'lumbar_hyperext_hinge'
  | 'shrugged_deadlift'
  | 'elbow_flare_90'
  | 'excessive_tuck'
  | 'wrist_collapse'
  | 'glutes_off_bench'
  | 'head_lift_bench'
  | 'chest_bounce'
  | 'protracted_shoulders'
  | 'lumbar_hyperext'
  | 'bar_forward'
  | 'elbow_drop_press'
  | 'knees_push_press'
  | 'neck_poke'
  | 'kipping_swing'
  | 'biceps_arm_pull'
  | 'chin_only_short_pull'
  | 'lumbar_hyperext_pull'
  | 'neck_pull'
  | 'hip_flexor_situp'
  | 'pelvis_lift_crunch'
  | 'elbow_swing_crunch'
  | 'half_rom_cut'
  | 'incomplete_lockout'
  | 'asym_tilt_overload';

export interface JointStressAlert {
  jointLabel: string;
  faultLabel: string;
  level: 'caution' | 'high';
  stressDeltaLabel: string;
  note: string;
}

export interface ExerciseSettings {
  squatDepth: SquatDepth;
  squatBarPos: SquatBarPosition;
  ankleMobilityDeg: number; // max dorsiflexion angle
  squatHeelLiftCm: number; // weightlifting shoe heel elevation (0 - 2.5 cm)
  squatStanceWidthCm: number; // ankle-to-ankle stance width in Squat (24 - 88 cm)
  squatGripWidthCm: number; // hand-to-hand grip width on bar in Squat (46 - 92 cm)
  benchGrip: BenchGrip;
  benchGripWidthCm: number; // continuous grip width on bar in Bench (40 - 82 cm)
  benchStanceWidthCm: number; // foot stance width in Bench (32 - 84 cm)
  benchArch: BenchArch;
  benchBoardCm: number; // board / block height on chest (0, 4, 8 cm)
  deadliftStyle: DeadliftStyle;
  deadliftStanceWidthCm: number; // regular deadlift stance width (20 - 54 cm)
  sumoStanceWidthCm: number; // ankle-to-ankle stance width in Sumo deadlift (68 - 126 cm)
  deadliftGripWidthCm: number; // continuous grip width on bar in Deadlift (36 - 78 cm)
  deadliftPlateRadiusCm: number; // bar starting height from floor (18 = deficit, 22.5 = standard, 30 = blocks)
  ohpGrip: BenchGrip;
  ohpGripWidthCm: number; // continuous grip width in OHP (40 - 76 cm)
  ohpStanceWidthCm: number; // foot stance width in OHP (20 - 62 cm)
  pullupGrip: PullupGrip;
  pullupGripWidthCm: number; // continuous grip width on pull-up bar (34 - 88 cm)
  footAngleDeg: number; // foot rotation: -15° (intrarotazione) to +45° (extrarotazione)
  hipMobilityDeg: number; // max hip flexion ROM before posterior pelvic compensation (85 - 135 deg)
  shoulderMobilityDeg: number; // max overhead shoulder elevation ROM (145 - 185 deg)
  spineMobilityDeg: number; // segmental thoracolumbar spine flexion/extension ROM (20 - 65 deg)
  ankleAsymmetryDeg: number; // L/R ankle mobility delta: -12° (SX rigida) .. +12° (DX rigida)
  unilateralBiasPct: number; // L/R drive bias: -25% (SX) .. +25% (DX)
  technicalFault: TechnicalFaultId;
  activeFaults?: TechnicalFaultId[];
  barbellLoadKg: number; // external barbell load in kg (20 - 300)
  pullupAddedKg: number; // added dip-belt weight in kg (0 - 60)
  crunchArmPos: CrunchArmPosition; // arm lever position in Crunch (chest / head / overhead)
  crunchAddedKg: number; // optional plate load held in Crunch (0 - 25 kg)
  crunchStanceWidthCm: number; // foot stance width in Crunch (20 - 56 cm)
}

export interface Point2D {
  x: number;
  y: number;
}

export interface JointAngle {
  id: string;
  label: string;
  degrees: number;
  vertex: Point2D;
  fromAngleDeg: number;
  toAngleDeg: number;
  color: string;
}

export interface JointTorque {
  id: string;
  label: string;
  torqueNm: number;
  momentArmCm: number;
  color: string;
}

export interface BilateralCompensation {
  pelvisShiftZCm: number; // +Z toward right, -Z toward left
  torsoCounterShiftZCm: number;
  leftHeelLiftCm: number;
  rightHeelLiftCm: number;
  leftKneeExtraValgusCm: number;
  rightKneeExtraValgusCm: number;
  barRollDeg: number; // + = right end higher
  leftArmDropCm: number;
  rightArmDropCm: number;
  leftElbowFlareExtraCm: number;
  rightElbowFlareExtraCm: number;
  compensationSummary?: string;
}

export interface KinematicFrame {
  progress: number; // 0 to 1 (0 = start, 0.5 = peak/bottom, 1 = end)
  isCustomPose?: boolean;
  phaseLabel: string;
  barPosition: Point2D;
  com: Point2D; // System Center of Mass (Body + Load) in sagittal cm
  lumbarCurveOffsetCm?: number; // +cm posterior rounding (kyphosis/butt-wink/flexion), -cm anterior extension/arch
  thoracicCurveOffsetCm?: number; // +cm upper thoracic flexion/curl, -cm thoracic extension/proud chest
  spineFlexionDeg?: number; // signed segmental spinal flexion (+ flexion/curl, - extension/arch)
  jointStress?: JointStressAlert | null;
  compensation?: BilateralCompensation | null;
  joints: {
    ankle?: Point2D;
    knee?: Point2D;
    hip: Point2D;
    shoulder: Point2D;
    elbow: Point2D;
    wrist: Point2D;
    head: Point2D;
    footHeel?: Point2D;
    footToe?: Point2D;
  };
  angles: JointAngle[];
  torques: JointTorque[];
  metrics: {
    barHeightCm: number;
    torsoLeanDeg?: number;
    spineFlexionDeg?: number;
    kneeAngleDeg?: number;
    hipAngleDeg?: number;
    ankleAngleDeg?: number;
    elbowAngleDeg?: number;
    shoulderAngleDeg?: number;
    hipMomentArmCm?: number;
    kneeMomentArmCm?: number;
    shoulderMomentArmCm?: number;
    elbowMomentArmCm?: number;
  };
}

export interface FrontalFrame {
  barY: number;
  barRollDeg?: number;
  heelLiftCm?: [number, number];
  barHalfWidthCm: number;
  handHalfSpanCm: number;
  stanceHalfWidthCm: number;
  head: Point2D;
  neckBase: Point2D;
  pelvisCenter: Point2D;
  shoulders: [Point2D, Point2D];
  elbows: [Point2D, Point2D];
  wrists: [Point2D, Point2D];
  hips: [Point2D, Point2D];
  knees: [Point2D, Point2D];
  ankles: [Point2D, Point2D];
  feetOuter: [Point2D, Point2D];
}

export interface DynamicLoadSummary {
  effectiveLoadKg: number;
  mechanicalWorkJ: number;
  externalWorkJ: number;
  bodyWorkJ: number;
  stickingPointProgress: number;
  stickingPointBarCm: number;
  peakTorques: {
    id: string;
    label: string;
    peakNm: number;
    atProgress: number;
    color: string;
  }[];
}

export interface ExerciseAnalysis {
  id: ExerciseId;
  name: string;
  planeLabel: string;
  description: string;
  totalRomCm: number;
  startHeightCm: number;
  peakHeightCm: number;
  leverRatioNote: string;
  keyAnglesAtPeak: {
    label: string;
    valueDeg: number;
    rangeLabel: string;
  }[];
  mechanicalWorkIndex: number; // normalized relative work score based on ROM
}

export type DominanceType = 'quad' | 'balanced' | 'hip';

export interface ExerciseRecommendation {
  id: string;
  exerciseId: ExerciseId;
  category: string;
  recommendedTitle: string;
  alternativeTitle: string;
  rationale: string;
  metricsComparison: {
    label: string;
    primaryValue: string;
    secondaryValue: string;
  }[];
  practicalTips: string[];
  applySettings: Partial<ExerciseSettings>;
}

export interface BiomechanicalProfile {
  dominance: DominanceType;
  dominanceLabel: string;
  dominanceScore: number; // -100 (strong quad) to +100 (strong hip)
  dominanceSummary: string;
  indices: {
    femurTorsoRatio: number;
    tibiaFemurRatio: number;
    apeIndex: number;
    armHeightRatio: number;
    chestArmRatio: number;
    squatHipMomentArmCm: number;
    squatKneeMomentArmCm: number;
  };
  recommendations: ExerciseRecommendation[];
}
