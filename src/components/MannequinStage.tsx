import React, { useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Eye,
  Ruler,
  Activity,
  SkipForward,
  Flame,
  Box,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  Move,
} from 'lucide-react';
import { AnatomyDisplayMode } from '../biomechanics/anatomyAtlas3d';
import { DraggableJointId, InteractivePoseState } from '../biomechanics/interactiveIk';
import { Mannequin3DViewport } from './Mannequin3DViewport';
import { GhostOption } from './ExerciseSetupPanel';
import {
  analyzeExercise,
  getBenchChestAnchor,
  solveExerciseFrame,
  solveFrontalFrame,
} from '../biomechanics/kinematics';
import {
  MuscleInfo,
  buildMuscleBellyPath,
  getSegmentNormal,
  getSegmentTangent,
} from '../biomechanics/muscles';
import {
  Anthropometrics,
  ExerciseAnalysis,
  ExerciseId,
  ExerciseSettings,
  JointAngle,
  Point2D,
} from '../biomechanics/types';

interface MannequinStageProps {
  exerciseId: ExerciseId;
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  activeGhost: GhostOption | null;
  analysis: ExerciseAnalysis;
  progress: number;
  onProgressChange: (p: number) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  speed: number;
  onSpeedChange: (s: number) => void;
  muscles: MuscleInfo[];
  highlightedMuscleId: string | null;
  onHighlightMuscle: (id: string | null) => void;
  customPose: InteractivePoseState | null;
  onJointDrag: (jointId: DraggableJointId, targetSagCm: Point2D, targetZCm?: number) => void;
  onFrontalWidthDrag: (kind: 'grip' | 'stance', widthCm: number) => void;
  onResetCustomPose: () => void;
}

type ViewMode = '3d' | 'sagittal' | 'split' | 'frontal';

// Converts biomechanics coordinates (cm, y upward from floor) to SVG space
function toSvgPoint(pt: Point2D, originX: number, floorY: number, scale: number): Point2D {
  return {
    x: originX + pt.x * scale,
    y: floorY - pt.y * scale,
  };
}

function buildArcPath(
  vertexSvg: Point2D,
  fromDeg: number,
  toDeg: number,
  radius: number
): string {
  const startRad = (-fromDeg * Math.PI) / 180;
  const endRad = (-toDeg * Math.PI) / 180;
  const x1 = vertexSvg.x + radius * Math.cos(startRad);
  const y1 = vertexSvg.y + radius * Math.sin(startRad);
  const x2 = vertexSvg.x + radius * Math.cos(endRad);
  const y2 = vertexSvg.y + radius * Math.sin(endRad);
  const diff = Math.abs(toDeg - fromDeg);
  const largeArc = diff > 180 ? 1 : 0;
  const sweep = toDeg >= fromDeg ? 0 : 1;
  return `M ${vertexSvg.x} ${vertexSvg.y} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} ${sweep} ${x2} ${y2} Z`;
}

function buildArcStrokePath(
  vertexSvg: Point2D,
  fromDeg: number,
  toDeg: number,
  radius: number
): string {
  const startRad = (-fromDeg * Math.PI) / 180;
  const endRad = (-toDeg * Math.PI) / 180;
  const x1 = vertexSvg.x + radius * Math.cos(startRad);
  const y1 = vertexSvg.y + radius * Math.sin(startRad);
  const x2 = vertexSvg.x + radius * Math.cos(endRad);
  const y2 = vertexSvg.y + radius * Math.sin(endRad);
  const diff = Math.abs(toDeg - fromDeg);
  const largeArc = diff > 180 ? 1 : 0;
  const sweep = toDeg >= fromDeg ? 0 : 1;
  return `M ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} ${sweep} ${x2} ${y2}`;
}

export const MannequinStage: React.FC<MannequinStageProps> = ({
  exerciseId,
  anthro,
  settings,
  activeGhost,
  analysis,
  progress,
  onProgressChange,
  isPlaying,
  onTogglePlay,
  speed,
  onSpeedChange,
  muscles,
  highlightedMuscleId,
  onHighlightMuscle,
  customPose,
  onJointDrag,
  onFrontalWidthDrag,
  onResetCustomPose,
}) => {
  const [showAngles, setShowAngles] = useState(true);
  const [showLengths, setShowLengths] = useState(false);
  const [showPath, setShowPath] = useState(true);
  const [showMuscles, setShowMuscles] = useState(true);
  const [showCoM, setShowCoM] = useState(true);
  const [viewMode, setViewMode] = useState<ViewMode>('3d');
  const [displayMode, setDisplayMode] = useState<AnatomyDisplayMode>('ecorche');
  const [hoveredSagJoint, setHoveredSagJoint] = useState<DraggableJointId | null>(null);
  const [activeSagDrag, setActiveSagDrag] = useState<{
    jointId: DraggableJointId;
    offsetCm: Point2D;
  } | null>(null);
  const [hoveredFrontHandle, setHoveredFrontHandle] = useState<'grip' | 'stance' | null>(null);
  const [activeFrontDrag, setActiveFrontDrag] = useState<'grip' | 'stance' | null>(null);
  const sagSvgRef = useRef<SVGSVGElement | null>(null);
  const frontSvgRef = useRef<SVGSVGElement | null>(null);

  const muscleMap = useMemo(() => {
    const map = new Map<string, MuscleInfo>();
    for (const m of muscles) map.set(m.id, m);
    return map;
  }, [muscles]);

  const ghostSettings = useMemo(
    () => (activeGhost ? { ...settings, ...activeGhost.patch } : null),
    [settings, activeGhost]
  );

  const frame = useMemo(
    () => customPose?.frame ?? solveExerciseFrame(exerciseId, anthro, settings, progress),
    [exerciseId, anthro, settings, progress, customPose]
  );

  const ghostFrame = useMemo(
    () => (ghostSettings ? solveExerciseFrame(exerciseId, anthro, ghostSettings, progress) : null),
    [exerciseId, anthro, ghostSettings, progress]
  );

  const ghostAnalysis = useMemo(
    () => (ghostSettings ? analyzeExercise(exerciseId, anthro, ghostSettings) : null),
    [exerciseId, anthro, ghostSettings]
  );

  const frontalFrame = useMemo(
    () =>
      solveFrontalFrame(
        exerciseId,
        anthro,
        settings,
        frame.progress,
        customPose
          ? {
              overrideFrame: customPose.frame,
              customElbowZCm: customPose.customElbowZCm ?? customPose.resolvedElbowZCm,
            }
          : undefined
      ),
    [exerciseId, anthro, settings, frame, customPose]
  );

  const ghostFrontalFrame = useMemo(
    () => (ghostSettings ? solveFrontalFrame(exerciseId, anthro, ghostSettings, progress) : null),
    [exerciseId, anthro, ghostSettings, progress]
  );

  const trajectoryPoints = useMemo(() => {
    const pts: Point2D[] = [];
    for (let i = 0; i <= 40; i++) {
      const f = solveExerciseFrame(exerciseId, anthro, settings, i / 40);
      pts.push(f.barPosition);
    }
    return pts;
  }, [exerciseId, anthro, settings]);

  const ghostTrajectoryPoints = useMemo(() => {
    if (!ghostSettings) return [];
    const pts: Point2D[] = [];
    for (let i = 0; i <= 40; i++) {
      const f = solveExerciseFrame(exerciseId, anthro, ghostSettings, i / 40);
      pts.push(f.barPosition);
    }
    return pts;
  }, [exerciseId, anthro, ghostSettings]);

  // Sagittal SVG viewport geometry
  const svgW = 720;
  const svgH = 490;
  const floorY = 445;
  const scale = exerciseId === 'pullup' ? 1.46 : exerciseId === 'ohp' ? 1.52 : 1.9;
  const originX = exerciseId === 'bench' ? 430 : 370;

  const clientToSagCm = (clientX: number, clientY: number): Point2D | null => {
    const svg = sagSvgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return {
      x: (svgPt.x - originX) / scale,
      y: (floorY - svgPt.y) / scale,
    };
  };

  const p = (pt?: Point2D) => (pt ? toSvgPoint(pt, originX, floorY, scale) : undefined);

  const hip = p(frame.joints.hip)!;
  const shoulder = p(frame.joints.shoulder)!;
  const elbow = p(frame.joints.elbow)!;
  const wrist = p(frame.joints.wrist)!;
  const head = p(frame.joints.head)!;
  const knee = p(frame.joints.knee);
  const ankle = p(frame.joints.ankle);
  const heel = p(frame.joints.footHeel);
  const toe = p(frame.joints.footToe);
  const barSvg = p(frame.barPosition)!;
  const comSvg = p(frame.com)!;

  const gHip = ghostFrame ? p(ghostFrame.joints.hip) : undefined;
  const gShoulder = ghostFrame ? p(ghostFrame.joints.shoulder) : undefined;
  const gElbow = ghostFrame ? p(ghostFrame.joints.elbow) : undefined;
  const gWrist = ghostFrame ? p(ghostFrame.joints.wrist) : undefined;
  const gHead = ghostFrame ? p(ghostFrame.joints.head) : undefined;
  const gKnee = ghostFrame ? p(ghostFrame.joints.knee) : undefined;
  const gAnkle = ghostFrame ? p(ghostFrame.joints.ankle) : undefined;
  const gHeel = ghostFrame ? p(ghostFrame.joints.footHeel) : undefined;
  const gToe = ghostFrame ? p(ghostFrame.joints.footToe) : undefined;
  const gBarSvg = ghostFrame ? p(ghostFrame.barPosition) : undefined;

  const pathD = useMemo(() => {
    return trajectoryPoints
      .map((pt, idx) => {
        const sp = toSvgPoint(pt, originX, floorY, scale);
        return `${idx === 0 ? 'M' : 'L'} ${sp.x.toFixed(1)} ${sp.y.toFixed(1)}`;
      })
      .join(' ');
  }, [trajectoryPoints, originX, floorY, scale]);

  const ghostPathD = useMemo(() => {
    return ghostTrajectoryPoints
      .map((pt, idx) => {
        const sp = toSvgPoint(pt, originX, floorY, scale);
        return `${idx === 0 ? 'M' : 'L'} ${sp.x.toFixed(1)} ${sp.y.toFixed(1)}`;
      })
      .join(' ');
  }, [ghostTrajectoryPoints, originX, floorY, scale]);

  const gridHeightsCm = [0, 25, 50, 75, 100, 125, 150, 175, 200, 225, 250, 275];

  const getMuscleOpacity = (m: MuscleInfo) => {
    if (highlightedMuscleId && highlightedMuscleId !== m.id) return 0.22;
    if (highlightedMuscleId === m.id) return 0.96;
    if (m.visualRole === 'inactive') return 0.36;
    return 0.56 + m.activation * 0.38;
  };

  const renderMuscleShape = (
    id: string,
    shape: React.ReactNode,
    keySuffix = '',
    filterId = 'muscleGlow'
  ) => {
    const m = muscleMap.get(id);
    if (!m) return null;
    const isHighlighted = highlightedMuscleId === id;
    const shouldGlow = isHighlighted || (m.visualRole !== 'inactive' && m.activation >= 0.44);
    return (
      <g
        key={`${id}${keySuffix}`}
        opacity={getMuscleOpacity(m)}
        filter={shouldGlow ? `url(#${filterId})` : undefined}
        className="cursor-pointer transition-opacity duration-150"
        onMouseEnter={() => {
          if (!activeSagDrag && !activeFrontDrag) onHighlightMuscle(id);
        }}
        onMouseLeave={() => {
          if (!activeSagDrag && !activeFrontDrag) onHighlightMuscle(null);
        }}
        onClick={() => onHighlightMuscle(isHighlighted ? null : id)}
      >
        <title>{`${m.name} (${m.intensityPercent}% · ${m.roleLabel})`}</title>
        {shape}
      </g>
    );
  };

  const renderSagittalMuscles = () => {
    const isSupine = exerciseId === 'bench';
    const antTorsoSide: 1 | -1 = isSupine ? -1 : 1;
    const postTorsoSide: 1 | -1 = isSupine ? 1 : -1;

    // Universal elbow flexor/extensor side via dot product with wrist direction
    const armN = getSegmentNormal(shoulder, elbow);
    const wristDot = (wrist.x - elbow.x) * armN.x + (wrist.y - elbow.y) * armN.y;
    const bicepsSide: 1 | -1 =
      Math.abs(wristDot) > 1.5
        ? wristDot >= 0
          ? 1
          : -1
        : exerciseId === 'pullup'
        ? 1
        : -1;
    const tricepsSide: 1 | -1 = bicepsSide === 1 ? -1 : 1;

    const torsoN = getSegmentNormal(hip, shoulder);
    const torsoT = getSegmentTangent(hip, shoulder);

    const gluteM = muscleMap.get('gluteus');
    const deltM = muscleMap.get('deltoids');
    const quadM = muscleMap.get('quadriceps');
    const hamM = muscleMap.get('hamstrings');
    const calfM = muscleMap.get('calves');
    const erectorM = muscleMap.get('erector');
    const coreM = muscleMap.get('core');
    const pecM = muscleMap.get('pectorals');
    const latM = muscleMap.get('lats');
    const trapM = muscleMap.get('trapezius');
    const bicepsM = muscleMap.get('biceps');
    const tricepsM = muscleMap.get('triceps');
    const forearmM = muscleMap.get('forearms');

    const gluteCenter: Point2D = {
      x: hip.x + torsoN.x * postTorsoSide * 8 - torsoT.x * 5,
      y: hip.y + torsoN.y * postTorsoSide * 8 - torsoT.y * 5,
    };

    return (
      <g>
        {/* Quadriceps (anterior femur) */}
        {quadM &&
          knee &&
          renderMuscleShape(
            'quadriceps',
            <path
              d={buildMuscleBellyPath(hip, knee, 0.08, 0.88, 3, 14.5, isSupine ? 1 : -1)}
              fill={quadM.color}
              stroke={quadM.strokeColor}
              strokeWidth={1.3}
            />
          )}

        {/* Hamstrings (posterior femur) */}
        {hamM &&
          knee &&
          renderMuscleShape(
            'hamstrings',
            <path
              d={buildMuscleBellyPath(hip, knee, 0.12, 0.86, 3, 11.5, isSupine ? -1 : 1)}
              fill={hamM.color}
              stroke={hamM.strokeColor}
              strokeWidth={1.2}
            />
          )}

        {/* Calves (posterior tibia) */}
        {calfM &&
          knee &&
          ankle &&
          renderMuscleShape(
            'calves',
            <path
              d={buildMuscleBellyPath(knee, ankle, 0.1, 0.72, 2.5, 10.5, 1)}
              fill={calfM.color}
              stroke={calfM.strokeColor}
              strokeWidth={1.1}
            />
          )}

        {/* Gluteus Maximus */}
        {gluteM &&
          renderMuscleShape(
            'gluteus',
            <circle
              cx={gluteCenter.x}
              cy={gluteCenter.y}
              r={12.5}
              fill={gluteM.color}
              stroke={gluteM.strokeColor}
              strokeWidth={1.4}
            />
          )}

        {/* Latissimus Dorsi (broad posterior/lateral back) */}
        {latM &&
          renderMuscleShape(
            'lats',
            <path
              d={buildMuscleBellyPath(hip, shoulder, 0.34, 0.9, 3.0, 14.5, postTorsoSide)}
              fill={latM.color}
              stroke={latM.strokeColor}
              strokeWidth={1.3}
            />
          )}

        {/* Erector Spinae (posterior lower/mid lumbar column) */}
        {erectorM &&
          renderMuscleShape(
            'erector',
            <path
              d={buildMuscleBellyPath(hip, shoulder, 0.06, 0.74, 2.5, 9.8, postTorsoSide)}
              fill={erectorM.color}
              stroke={erectorM.strokeColor}
              strokeWidth={1.2}
            />
          )}

        {/* Upper/Mid Trapezius */}
        {trapM &&
          renderMuscleShape(
            'trapezius',
            <path
              d={buildMuscleBellyPath(shoulder, head, 0.0, 0.65, 2, 11, postTorsoSide)}
              fill={trapM.color}
              stroke={trapM.strokeColor}
              strokeWidth={1.2}
            />
          )}

        {/* Pectoralis Major (anterior upper chest) */}
        {pecM &&
          renderMuscleShape(
            'pectorals',
            <path
              d={buildMuscleBellyPath(hip, shoulder, 0.52, 0.96, 4, 16, antTorsoSide)}
              fill={pecM.color}
              stroke={pecM.strokeColor}
              strokeWidth={1.4}
            />
          )}

        {/* Core / Rectus Abdominis (anterior lower-mid torso) */}
        {coreM &&
          renderMuscleShape(
            'core',
            <path
              d={buildMuscleBellyPath(hip, shoulder, 0.1, 0.62, 4, 10, antTorsoSide)}
              fill={coreM.color}
              stroke={coreM.strokeColor}
              strokeWidth={1.2}
            />
          )}

        {/* Biceps Brachii */}
        {bicepsM &&
          renderMuscleShape(
            'biceps',
            <path
              d={buildMuscleBellyPath(shoulder, elbow, 0.14, 0.84, 2, 9.5, bicepsSide)}
              fill={bicepsM.color}
              stroke={bicepsM.strokeColor}
              strokeWidth={1.2}
            />
          )}

        {/* Triceps Brachii */}
        {tricepsM &&
          renderMuscleShape(
            'triceps',
            <path
              d={buildMuscleBellyPath(shoulder, elbow, 0.14, 0.84, 2, 9.5, tricepsSide)}
              fill={tricepsM.color}
              stroke={tricepsM.strokeColor}
              strokeWidth={1.2}
            />
          )}

        {/* Deltoid Cap */}
        {deltM &&
          renderMuscleShape(
            'deltoids',
            <circle
              cx={shoulder.x + (elbow.x - shoulder.x) * 0.1}
              cy={shoulder.y + (elbow.y - shoulder.y) * 0.1}
              r={10.5}
              fill={deltM.color}
              stroke={deltM.strokeColor}
              strokeWidth={1.3}
            />
          )}

        {/* Forearms */}
        {forearmM &&
          renderMuscleShape(
            'forearms',
            <>
              <path
                d={buildMuscleBellyPath(elbow, wrist, 0.06, 0.76, 1.5, 6, 1)}
                fill={forearmM.color}
                stroke={forearmM.strokeColor}
                strokeWidth={1}
              />
              <path
                d={buildMuscleBellyPath(elbow, wrist, 0.06, 0.76, 1.5, 6, -1)}
                fill={forearmM.color}
                stroke={forearmM.strokeColor}
                strokeWidth={1}
              />
            </>
          )}
      </g>
    );
  };

  const renderMidSegmentLabel = (a: Point2D, b: Point2D, label: string, offsetX = 12, offsetY = 0) => {
    const mx = (a.x + b.x) / 2 + offsetX;
    const my = (a.y + b.y) / 2 + offsetY;
    return (
      <g className="pointer-events-none">
        <rect
          x={mx - 22}
          y={my - 9}
          width={44}
          height={17}
          rx={4}
          fill="#FFFFFF"
          fillOpacity={0.92}
          stroke="#CBD5E1"
          strokeWidth={0.8}
        />
        <text
          x={mx}
          y={my + 3}
          textAnchor="middle"
          className="text-[10px] font-mono font-medium fill-slate-700"
        >
          {label}
        </text>
      </g>
    );
  };

  const renderJointAngleOverlay = (ang: JointAngle) => {
    const vSvg = toSvgPoint(ang.vertex, originX, floorY, scale);
    const radius = 26;
    const midDeg = (ang.fromAngleDeg + ang.toAngleDeg) / 2;
    const labelRad = (-midDeg * Math.PI) / 180;
    const labelX = vSvg.x + (radius + 20) * Math.cos(labelRad);
    const labelY = vSvg.y + (radius + 20) * Math.sin(labelRad);

    return (
      <g key={ang.id} className="pointer-events-none">
        <path
          d={buildArcPath(vSvg, ang.fromAngleDeg, ang.toAngleDeg, radius)}
          fill={ang.color}
          fillOpacity={0.14}
        />
        <path
          d={buildArcStrokePath(vSvg, ang.fromAngleDeg, ang.toAngleDeg, radius)}
          fill="none"
          stroke={ang.color}
          strokeWidth={2}
        />
        <rect
          x={labelX - 20}
          y={labelY - 10}
          width={40}
          height={19}
          rx={4}
          fill="#0F172A"
          fillOpacity={0.9}
        />
        <text
          x={labelX}
          y={labelY + 3}
          textAnchor="middle"
          className="text-[11px] font-mono font-semibold fill-white"
        >
          {ang.degrees.toFixed(0)}°
        </text>
      </g>
    );
  };

  const ghostDeltaSummary = useMemo(() => {
    if (!activeGhost || !ghostAnalysis || !ghostFrame) return null;
    const romDiff = ghostAnalysis.totalRomCm - analysis.totalRomCm;
    const romSign = romDiff >= 0 ? '+' : '';
    const torsoPrimary = frame.metrics.torsoLeanDeg;
    const torsoGhost = ghostFrame.metrics.torsoLeanDeg;
    const torsoDiff =
      torsoPrimary !== undefined && torsoGhost !== undefined ? torsoGhost - torsoPrimary : null;
    const hipArmPrimary = frame.metrics.hipMomentArmCm;
    const hipArmGhost = ghostFrame.metrics.hipMomentArmCm;
    const hipArmDiff =
      hipArmPrimary !== undefined && hipArmGhost !== undefined ? hipArmGhost - hipArmPrimary : null;

    return {
      label: activeGhost.label,
      romText: `${romSign}${romDiff.toFixed(1)} cm ROM`,
      torsoText:
        torsoDiff !== null ? `${torsoDiff >= 0 ? '+' : ''}${torsoDiff.toFixed(0)}° Busto` : null,
      hipArmText:
        hipArmDiff !== null ? `${hipArmDiff >= 0 ? '+' : ''}${hipArmDiff.toFixed(1)} cm Leva Anca` : null,
    };
  }, [activeGhost, ghostAnalysis, ghostFrame, analysis.totalRomCm, frame.metrics]);

  // Frontal SVG geometry
  const fW = 360;
  const fH = 490;
  const fOriginX = fW / 2;
  const fFloorY = 445;
  const fScale = exerciseId === 'pullup' ? 1.46 : exerciseId === 'ohp' ? 1.52 : 1.72;
  const fp = (pt: Point2D) => toSvgPoint(pt, fOriginX, fFloorY, fScale);

  const clientToFrontCm = (clientX: number, clientY: number): Point2D | null => {
    const svg = frontSvgRef.current;
    if (!svg) return null;
    const ctm = svg.getScreenCTM();
    if (!ctm) return null;
    const pt = svg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    const svgPt = pt.matrixTransform(ctm.inverse());
    return {
      x: (svgPt.x - fOriginX) / fScale,
      y: (fFloorY - svgPt.y) / fScale,
    };
  };

  const JOINT_DISPLAY_NAMES: Record<DraggableJointId, string> = {
    hip: 'Anca / Bacino',
    knee: 'Ginocchio',
    shoulder: 'Spalla / Busto',
    elbow: 'Gomito',
    wrist: 'Polso',
    bar: 'Bilanciere / Mano',
    head: 'Testa / Collo',
    ankle: exerciseId === 'pullup' ? 'Piedi / Gambe' : 'Caviglia',
  };

  const renderFrontalSkeleton = (
    ff: ReturnType<typeof solveFrontalFrame>,
    isGhost: boolean
  ) => {
    const lSh = fp(ff.shoulders[0]);
    const rSh = fp(ff.shoulders[1]);
    const lEl = fp(ff.elbows[0]);
    const rEl = fp(ff.elbows[1]);
    const lWr = fp(ff.wrists[0]);
    const rWr = fp(ff.wrists[1]);
    const lHip = fp(ff.hips[0]);
    const rHip = fp(ff.hips[1]);
    const lKn = fp(ff.knees[0]);
    const rKn = fp(ff.knees[1]);
    const lAn = fp(ff.ankles[0]);
    const rAn = fp(ff.ankles[1]);
    const lFt = fp(ff.feetOuter[0]);
    const rFt = fp(ff.feetOuter[1]);
    const fHead = fp(ff.head);
    const fNeck = fp(ff.neckBase);
    const barY = fFloorY - ff.barY * fScale;

    const strokeBone = isGhost ? '#F59E0B' : '#334155';
    const strokeTorso = isGhost ? '#F59E0B' : '#0F172A';
    const strokeArm = isGhost ? '#F59E0B' : '#475569';
    const strokeOpacity = isGhost ? 0.42 : 1;

    const pecM = muscleMap.get('pectorals');
    const latM = muscleMap.get('lats');
    const trapM = muscleMap.get('trapezius');
    const coreM = muscleMap.get('core');
    const erectorM = muscleMap.get('erector');
    const deltM = muscleMap.get('deltoids');
    const quadM = muscleMap.get('quadriceps');
    const gluteM = muscleMap.get('gluteus');
    const calfM = muscleMap.get('calves');
    const armPrimeM = muscleMap.get('biceps') ?? muscleMap.get('triceps');
    const foreM = muscleMap.get('forearms');

    const torsoH = Math.max(12, Math.abs(lHip.y - lSh.y));

    return (
      <g opacity={strokeOpacity}>
        {/* Torso & Pelvis */}
        <polygon
          points={`${lSh.x},${lSh.y} ${rSh.x},${rSh.y} ${rHip.x},${rHip.y} ${lHip.x},${lHip.y}`}
          fill={isGhost ? '#F59E0B' : '#1E293B'}
          fillOpacity={isGhost ? 0.12 : 0.86}
          stroke={strokeTorso}
          strokeWidth={isGhost ? 2 : 2.5}
          strokeDasharray={isGhost ? '4 3' : undefined}
          strokeLinejoin="round"
        />

        {/* Bilateral Frontal Anatomical Muscles */}
        {!isGhost && showMuscles && (
          <g>
            {/* Lats flare wings */}
            {latM &&
              renderMuscleShape(
                'lats',
                <>
                  <path
                    d={`M ${lSh.x} ${lSh.y + torsoH * 0.14} Q ${lSh.x - 10} ${lSh.y + torsoH * 0.46} ${lHip.x} ${lHip.y - torsoH * 0.12} Z`}
                    fill={latM.color}
                    stroke={latM.strokeColor}
                    strokeWidth={1.1}
                  />
                  <path
                    d={`M ${rSh.x} ${rSh.y + torsoH * 0.14} Q ${rSh.x + 10} ${rSh.y + torsoH * 0.46} ${rHip.x} ${rHip.y - torsoH * 0.12} Z`}
                    fill={latM.color}
                    stroke={latM.strokeColor}
                    strokeWidth={1.1}
                  />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}

            {/* Upper Trapezius */}
            {trapM &&
              renderMuscleShape(
                'trapezius',
                <polygon
                  points={`${fNeck.x - 6},${fNeck.y - 10} ${fNeck.x + 6},${fNeck.y - 10} ${rSh.x - 2},${rSh.y + 2} ${lSh.x + 2},${lSh.y + 2}`}
                  fill={trapM.color}
                  stroke={trapM.strokeColor}
                  strokeWidth={1.1}
                />,
                '-frontal',
                'frontalMuscleGlow'
              )}

            {/* Pectorals */}
            {pecM &&
              (() => {
                const chestMidX = (lSh.x + rSh.x) * 0.5;
                return renderMuscleShape(
                  'pectorals',
                  <>
                    <ellipse
                      cx={(lSh.x + chestMidX) / 2 - 1}
                      cy={lSh.y + torsoH * 0.24}
                      rx={Math.max(8, Math.abs(chestMidX - lSh.x) * 0.44)}
                      ry={Math.max(6, torsoH * 0.16)}
                      fill={pecM.color}
                      stroke={pecM.strokeColor}
                      strokeWidth={1.1}
                    />
                    <ellipse
                      cx={(rSh.x + chestMidX) / 2 + 1}
                      cy={rSh.y + torsoH * 0.24}
                      rx={Math.max(8, Math.abs(rSh.x - chestMidX) * 0.44)}
                      ry={Math.max(6, torsoH * 0.16)}
                      fill={pecM.color}
                      stroke={pecM.strokeColor}
                      strokeWidth={1.1}
                    />
                  </>,
                  '-frontal',
                  'frontalMuscleGlow'
                );
              })()}

            {/* Core or Erector Spinae center torso column */}
            {(coreM || erectorM) &&
              (() => {
                const target = coreM ?? erectorM!;
                const torsoMidX = (lSh.x + rSh.x + lHip.x + rHip.x) * 0.25;
                const halfHipSpan = Math.max(8, Math.abs(rHip.x - lHip.x) * 0.29);
                return renderMuscleShape(
                  target.id,
                  <rect
                    x={torsoMidX - halfHipSpan}
                    y={(lSh.y + rSh.y) * 0.5 + torsoH * 0.36}
                    width={halfHipSpan * 2}
                    height={Math.max(12, torsoH * 0.52)}
                    rx={5}
                    fill={target.color}
                    stroke={target.strokeColor}
                    strokeWidth={1.1}
                  />,
                  '-frontal',
                  'frontalMuscleGlow'
                );
              })()}

            {/* Glutes outer hip caps */}
            {gluteM &&
              renderMuscleShape(
                'gluteus',
                <>
                  <ellipse cx={lHip.x - 4} cy={lHip.y + 2} rx={8} ry={10} fill={gluteM.color} stroke={gluteM.strokeColor} strokeWidth={1.1} />
                  <ellipse cx={rHip.x + 4} cy={rHip.y + 2} rx={8} ry={10} fill={gluteM.color} stroke={gluteM.strokeColor} strokeWidth={1.1} />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}

            {/* Bilateral Quadriceps */}
            {quadM &&
              renderMuscleShape(
                'quadriceps',
                <>
                  <path d={buildMuscleBellyPath(lHip, lKn, 0.1, 0.88, 1.5, 9, 1)} fill={quadM.color} stroke={quadM.strokeColor} strokeWidth={1} />
                  <path d={buildMuscleBellyPath(lHip, lKn, 0.1, 0.88, 1.5, 7, -1)} fill={quadM.color} stroke={quadM.strokeColor} strokeWidth={1} />
                  <path d={buildMuscleBellyPath(rHip, rKn, 0.1, 0.88, 1.5, 9, -1)} fill={quadM.color} stroke={quadM.strokeColor} strokeWidth={1} />
                  <path d={buildMuscleBellyPath(rHip, rKn, 0.1, 0.88, 1.5, 7, 1)} fill={quadM.color} stroke={quadM.strokeColor} strokeWidth={1} />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}

            {/* Bilateral Calves */}
            {calfM &&
              renderMuscleShape(
                'calves',
                <>
                  <path d={buildMuscleBellyPath(lKn, lAn, 0.12, 0.72, 1.5, 6.5, 1)} fill={calfM.color} stroke={calfM.strokeColor} strokeWidth={1} />
                  <path d={buildMuscleBellyPath(rKn, rAn, 0.12, 0.72, 1.5, 6.5, -1)} fill={calfM.color} stroke={calfM.strokeColor} strokeWidth={1} />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}
          </g>
        )}

        {/* Neck & Head */}
        <line
          x1={fNeck.x}
          y1={fNeck.y}
          x2={fHead.x}
          y2={fHead.y}
          stroke={strokeBone}
          strokeWidth={5}
          strokeLinecap="round"
        />
        <circle
          cx={fHead.x}
          cy={fHead.y}
          r={10.5 * fScale * 0.88}
          fill={isGhost ? '#FEF3C7' : '#E2E8F0'}
          stroke={strokeTorso}
          strokeWidth={2.2}
          strokeDasharray={isGhost ? '3 2' : undefined}
        />

        {/* Legs */}
        <line x1={lHip.x} y1={lHip.y} x2={lKn.x} y2={lKn.y} stroke={strokeTorso} strokeWidth={10} strokeLinecap="round" />
        <line x1={rHip.x} y1={rHip.y} x2={rKn.x} y2={rKn.y} stroke={strokeTorso} strokeWidth={10} strokeLinecap="round" />
        <line x1={lKn.x} y1={lKn.y} x2={lAn.x} y2={lAn.y} stroke={strokeBone} strokeWidth={8.5} strokeLinecap="round" />
        <line x1={rKn.x} y1={rKn.y} x2={rAn.x} y2={rAn.y} stroke={strokeBone} strokeWidth={8.5} strokeLinecap="round" />

        {/* Feet */}
        <line x1={lAn.x} y1={lAn.y} x2={lFt.x} y2={lFt.y} stroke={strokeTorso} strokeWidth={6} strokeLinecap="round" />
        <line x1={rAn.x} y1={rAn.y} x2={rFt.x} y2={rFt.y} stroke={strokeTorso} strokeWidth={6} strokeLinecap="round" />

        {/* Arms */}
        <line x1={lSh.x} y1={lSh.y} x2={lEl.x} y2={lEl.y} stroke={strokeArm} strokeWidth={7.5} strokeLinecap="round" />
        <line x1={rSh.x} y1={rSh.y} x2={rEl.x} y2={rEl.y} stroke={strokeArm} strokeWidth={7.5} strokeLinecap="round" />
        <line x1={lEl.x} y1={lEl.y} x2={lWr.x} y2={lWr.y} stroke={strokeArm} strokeWidth={6.5} strokeLinecap="round" />
        <line x1={rEl.x} y1={rEl.y} x2={rWr.x} y2={rWr.y} stroke={strokeArm} strokeWidth={6.5} strokeLinecap="round" />

        {/* Frontal Upper-Limb Muscles (Delts, Biceps/Triceps, Forearms) */}
        {!isGhost && showMuscles && (
          <g>
            {armPrimeM &&
              renderMuscleShape(
                armPrimeM.id,
                <>
                  <path d={buildMuscleBellyPath(lSh, lEl, 0.15, 0.85, 1.5, 7, 1)} fill={armPrimeM.color} stroke={armPrimeM.strokeColor} strokeWidth={1} />
                  <path d={buildMuscleBellyPath(rSh, rEl, 0.15, 0.85, 1.5, 7, -1)} fill={armPrimeM.color} stroke={armPrimeM.strokeColor} strokeWidth={1} />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}
            {foreM &&
              renderMuscleShape(
                'forearms',
                <>
                  <path d={buildMuscleBellyPath(lEl, lWr, 0.08, 0.78, 1.5, 5.5, 1)} fill={foreM.color} stroke={foreM.strokeColor} strokeWidth={0.9} />
                  <path d={buildMuscleBellyPath(rEl, rWr, 0.08, 0.78, 1.5, 5.5, -1)} fill={foreM.color} stroke={foreM.strokeColor} strokeWidth={0.9} />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}
            {deltM &&
              renderMuscleShape(
                'deltoids',
                <>
                  <circle cx={lSh.x - 2} cy={lSh.y} r={8.5} fill={deltM.color} stroke={deltM.strokeColor} strokeWidth={1.2} />
                  <circle cx={rSh.x + 2} cy={rSh.y} r={8.5} fill={deltM.color} stroke={deltM.strokeColor} strokeWidth={1.2} />
                </>,
                '-frontal',
                'frontalMuscleGlow'
              )}
          </g>
        )}

        {/* Lateral Pelvis Shift & Heel Lift Indicator */}
        {!isGhost && Math.abs(ff.pelvisCenter.x) > 0.6 && (
          <g>
            <line
              x1={fOriginX + ff.pelvisCenter.x * fScale}
              y1={Math.min(lHip.y, rHip.y)}
              x2={fOriginX + ff.pelvisCenter.x * fScale}
              y2={fFloorY}
              stroke="#D97706"
              strokeWidth={1.4}
              strokeDasharray="3 3"
              opacity={0.78}
            />
            <circle
              cx={fOriginX + ff.pelvisCenter.x * fScale}
              cy={(lHip.y + rHip.y) * 0.5}
              r={4}
              fill="#D97706"
              stroke="#FFFFFF"
              strokeWidth={1.2}
            />
            <text
              x={fOriginX + ff.pelvisCenter.x * fScale}
              y={fFloorY - 8}
              textAnchor="middle"
              className="text-[10px] font-mono font-bold fill-amber-700"
            >
              Shift {ff.pelvisCenter.x >= 0 ? '+' : ''}
              {ff.pelvisCenter.x.toFixed(1)} cm
            </text>
          </g>
        )}

        {/* Barbell shaft & plates (tilts on Frontal plane during asymmetrical drive) */}
        {exerciseId !== 'pullup' ? (() => {
          const barRollDeg = ff.barRollDeg ?? 0;
          const rollRad = (barRollDeg * Math.PI) / 180;
          const barLeftX = fOriginX - ff.barHalfWidthCm * fScale;
          const barRightX = fOriginX + ff.barHalfWidthCm * fScale;
          const barLeftY = barY + ff.barHalfWidthCm * Math.sin(rollRad) * fScale;
          const barRightY = barY - ff.barHalfWidthCm * Math.sin(rollRad) * fScale;
          const plateH = 42 * fScale * 0.72;
          return (
            <g>
              <line
                x1={barLeftX}
                y1={barLeftY}
                x2={barRightX}
                y2={barRightY}
                stroke={isGhost ? '#D97706' : '#1E293B'}
                strokeWidth={isGhost ? 2.5 : 4}
                strokeDasharray={isGhost ? '4 3' : undefined}
                strokeLinecap="round"
              />
              {!isGhost && (
                <>
                  <rect
                    x={barLeftX - 4}
                    y={barLeftY - plateH * 0.5}
                    width={7}
                    height={plateH}
                    rx={2}
                    fill="#0F172A"
                    transform={`rotate(${(-barRollDeg).toFixed(2)} ${barLeftX} ${barLeftY})`}
                  />
                  <rect
                    x={barRightX - 3}
                    y={barRightY - plateH * 0.5}
                    width={7}
                    height={plateH}
                    rx={2}
                    fill="#0F172A"
                    transform={`rotate(${(-barRollDeg).toFixed(2)} ${barRightX} ${barRightY})`}
                  />
                </>
              )}
            </g>
          );
        })() : null}

        {/* Joint Pins (with direct Grip & Stance horizontal drag handles in Frontal view) */}
        {!isGhost && (
          <g>
            {[lSh, rSh, lEl, rEl, lHip, rHip, lKn, rKn].map((pt, idx) => (
              <circle
                key={`fp-${idx}`}
                cx={pt.x}
                cy={pt.y}
                r={4.2}
                fill="#FFFFFF"
                stroke="#0F172A"
                strokeWidth={1.8}
              />
            ))}

            {[lWr, rWr].map((pt, idx) => {
              const active = hoveredFrontHandle === 'grip' || activeFrontDrag === 'grip';
              return (
                <g
                  key={`fw-${idx}`}
                  className={activeFrontDrag === 'grip' ? 'cursor-ew-resize' : 'cursor-grab'}
                  style={{ touchAction: 'none' }}
                  onPointerEnter={() => setHoveredFrontHandle('grip')}
                  onPointerLeave={() => {
                    if (!activeFrontDrag) setHoveredFrontHandle(null);
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    (e.currentTarget as Element).setPointerCapture(e.pointerId);
                    setActiveFrontDrag('grip');
                  }}
                >
                  <title>Trascina orizzontalmente per regolare la larghezza presa</title>
                  <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />
                  {active && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={9}
                      fill="#2563EB"
                      fillOpacity={0.18}
                      stroke="#2563EB"
                      strokeWidth={1.4}
                    />
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={5}
                    fill={active ? '#2563EB' : '#FFFFFF'}
                    stroke={active ? '#FFFFFF' : '#2563EB'}
                    strokeWidth={2}
                  />
                </g>
              );
            })}

            {[lAn, rAn].map((pt, idx) => {
              const canDragStance = exerciseId !== 'pullup';
              const active = canDragStance && (hoveredFrontHandle === 'stance' || activeFrontDrag === 'stance');
              return (
                <g
                  key={`fa-${idx}`}
                  className={
                    canDragStance
                      ? activeFrontDrag === 'stance'
                        ? 'cursor-ew-resize'
                        : 'cursor-grab'
                      : undefined
                  }
                  style={canDragStance ? { touchAction: 'none' } : undefined}
                  onPointerEnter={() => canDragStance && setHoveredFrontHandle('stance')}
                  onPointerLeave={() => {
                    if (canDragStance && !activeFrontDrag) setHoveredFrontHandle(null);
                  }}
                  onPointerDown={(e) => {
                    if (!canDragStance) return;
                    e.stopPropagation();
                    (e.currentTarget as Element).setPointerCapture(e.pointerId);
                    setActiveFrontDrag('stance');
                  }}
                >
                  {canDragStance && (
                    <title>Trascina orizzontalmente per regolare l’apertura dei piedi (stance)</title>
                  )}
                  {canDragStance && <circle cx={pt.x} cy={pt.y} r={14} fill="transparent" />}
                  {active && (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      r={9}
                      fill="#059669"
                      fillOpacity={0.18}
                      stroke="#059669"
                      strokeWidth={1.4}
                    />
                  )}
                  <circle
                    cx={pt.x}
                    cy={pt.y}
                    r={canDragStance ? 4.8 : 4.2}
                    fill={active ? '#059669' : '#FFFFFF'}
                    stroke={canDragStance ? (active ? '#FFFFFF' : '#059669') : '#0F172A'}
                    strokeWidth={1.9}
                  />
                </g>
              );
            })}
          </g>
        )}

        {/* Primary Grip & Stance Dimension Callouts */}
        {!isGhost && (
          <g className="pointer-events-none">
            <line x1={lWr.x} y1={lWr.y - 16} x2={rWr.x} y2={rWr.y - 16} stroke="#2563EB" strokeWidth={1.3} />
            <line x1={lWr.x} y1={lWr.y - 20} x2={lWr.x} y2={lWr.y - 12} stroke="#2563EB" strokeWidth={1.3} />
            <line x1={rWr.x} y1={rWr.y - 20} x2={rWr.x} y2={rWr.y - 12} stroke="#2563EB" strokeWidth={1.3} />
            <rect x={fOriginX - 30} y={lWr.y - 25} width={60} height={16} rx={4} fill="#2563EB" />
            <text
              x={fOriginX}
              y={lWr.y - 14}
              textAnchor="middle"
              className="text-[10px] font-mono font-semibold fill-white"
            >
              Presa {(ff.handHalfSpanCm * 2).toFixed(0)}
            </text>

            <line x1={lAn.x} y1={fFloorY + 18} x2={rAn.x} y2={fFloorY + 18} stroke="#059669" strokeWidth={1.3} />
            <line x1={lAn.x} y1={fFloorY + 14} x2={lAn.x} y2={fFloorY + 22} stroke="#059669" strokeWidth={1.3} />
            <line x1={rAn.x} y1={fFloorY + 14} x2={rAn.x} y2={fFloorY + 22} stroke="#059669" strokeWidth={1.3} />
            <rect x={fOriginX - 34} y={fFloorY + 10} width={68} height={16} rx={4} fill="#059669" />
            <text
              x={fOriginX}
              y={fFloorY + 21}
              textAnchor="middle"
              className="text-[10px] font-mono font-semibold fill-white"
            >
              Piedi {(ff.stanceHalfWidthCm * 2).toFixed(0)} cm
            </text>
          </g>
        )}
      </g>
    );
  };

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
      {/* Unified Single-Row Stage Control Bar (Projection + Anatomical Layer + Visual Overlays) */}
      <div className="px-4 py-2.5 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          {/* Projection Mode */}
          <div
            role="tablist"
            aria-label="Modalità proiezione"
            className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg"
          >
            {(
              [
                { id: '3d', label: '3D 360°' },
                { id: 'sagittal', label: 'Sagittale' },
                { id: 'split', label: 'Doppia' },
                { id: 'frontal', label: 'Frontale' },
              ] as { id: ViewMode; label: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                role="tab"
                aria-selected={viewMode === m.id}
                onClick={() => setViewMode(m.id)}
                className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  viewMode === m.id
                    ? m.id === '3d'
                      ? 'bg-blue-600 text-white shadow-xs'
                      : 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {m.id === '3d' && <Box className="w-3.5 h-3.5" aria-hidden="true" />}
                {m.label}
              </button>
            ))}
          </div>

          {/* 3D Anatomical Layer Switcher (Écorché / X-Ray / Scheletro) */}
          {viewMode === '3d' && (
            <div
              role="tablist"
              aria-label="Strato anatomico 3D"
              className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg"
            >
              {(
                [
                  { id: 'ecorche', label: 'Écorché' },
                  { id: 'xray', label: 'X-Ray' },
                  { id: 'skeleton', label: 'Scheletro' },
                ] as { id: AnatomyDisplayMode; label: string }[]
              ).map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  role="tab"
                  aria-selected={displayMode === mode.id}
                  onClick={() => setDisplayMode(mode.id)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    displayMode === mode.id
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Clean Visual Layer Toggles */}
        <div className="flex flex-wrap items-center gap-1.5">
          {customPose && (
            <button
              type="button"
              onClick={onResetCustomPose}
              title="Ripristina posa automatica del ciclo"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Ripristina Auto
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowCoM((v) => !v)}
            aria-pressed={showCoM}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showCoM
                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
            Baricentro
          </button>
          <button
            type="button"
            onClick={() => setShowMuscles((v) => !v)}
            aria-pressed={showMuscles}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showMuscles
                ? 'bg-orange-50 text-orange-800 border-orange-200'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900'
            }`}
          >
            <Flame className="w-3.5 h-3.5" aria-hidden="true" />
            Muscoli
          </button>
          <button
            type="button"
            onClick={() => setShowAngles((v) => !v)}
            aria-pressed={showAngles}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showAngles
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900'
            }`}
          >
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
            Angoli
          </button>
          {viewMode !== '3d' && (
            <button
              type="button"
              onClick={() => setShowLengths((v) => !v)}
              aria-pressed={showLengths}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                showLengths
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900'
              }`}
            >
              <Ruler className="w-3.5 h-3.5" aria-hidden="true" />
              Misure
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowPath((v) => !v)}
            aria-pressed={showPath}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
              showPath
                ? 'bg-blue-50 text-blue-800 border-blue-200'
                : 'bg-white text-slate-500 border-slate-200 hover:text-slate-900'
            }`}
          >
            <Activity className="w-3.5 h-3.5" aria-hidden="true" />
            Traiettoria
          </button>
        </div>
      </div>

      {/* Interactive Biomechanical 3D / 2D Stage */}
      <div className="relative bg-[#F1F5F9] border-b border-slate-200">
        {viewMode === '3d' ? (
          <Mannequin3DViewport
            exerciseId={exerciseId}
            anthro={anthro}
            settings={settings}
            ghostSettings={ghostSettings}
            progress={progress}
            muscles={muscles}
            displayMode={displayMode}
            showMuscles={showMuscles}
            showPath={showPath}
            showAngles={showAngles}
            showCoM={showCoM}
            highlightedMuscleId={highlightedMuscleId}
            onHighlightMuscle={onHighlightMuscle}
            ghostDeltaSummary={ghostDeltaSummary}
            customPose={customPose}
            onJointDrag={onJointDrag}
          />
        ) : (
        <div
          className={
            viewMode === 'split'
              ? 'grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200'
              : 'block'
          }
        >
          {/* SAGITTAL VIEW */}
          {viewMode !== 'frontal' && (
            <div className={`relative ${viewMode === 'split' ? 'lg:col-span-8' : 'w-full'}`}>
              <div className="absolute top-3 left-4 z-10 pointer-events-none flex flex-col gap-0.5">
                <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500">
                  <span>
                    Vista Sagittale ·{' '}
                    <span className="font-mono text-slate-700">{(progress * 100).toFixed(0)}%</span>
                  </span>
                  {showCoM && exerciseId !== 'bench' && (
                    <span className="font-mono tabular-nums text-slate-700">
                      · CoM {frame.com.x >= 0 ? '+' : ''}
                      {frame.com.x.toFixed(1)} cm{' '}
                      <span
                        className={
                          Math.abs(frame.com.x) <= 5.5
                            ? 'font-sans font-semibold text-emerald-700'
                            : Math.abs(frame.com.x) <= 9.5
                            ? 'font-sans font-semibold text-amber-700'
                            : 'font-sans font-semibold text-red-700'
                        }
                      >
                        {Math.abs(frame.com.x) <= 5.5
                          ? 'Centrato'
                          : Math.abs(frame.com.x) <= 9.5
                          ? 'Deriva'
                          : 'Fuori asse'}
                      </span>
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold text-slate-900">{frame.phaseLabel}</div>
                {ghostDeltaSummary && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] font-mono text-amber-700">
                    <span className="font-sans font-semibold">Fantasma ({ghostDeltaSummary.label}):</span>
                    <span>{ghostDeltaSummary.romText}</span>
                    {ghostDeltaSummary.torsoText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{ghostDeltaSummary.torsoText}</span>
                      </>
                    )}
                    {ghostDeltaSummary.hipArmText && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{ghostDeltaSummary.hipArmText}</span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {(activeSagDrag || hoveredSagJoint) && (
                <div className="absolute top-3 right-3 z-10 pointer-events-none inline-flex items-center gap-1.5 bg-slate-900/90 text-white text-[11px] font-medium px-2.5 py-1 rounded-md shadow-xs">
                  <Move className="w-3 h-3 text-blue-300" aria-hidden="true" />
                  <span>
                    {activeSagDrag
                      ? `Trascinando: ${JOINT_DISPLAY_NAMES[activeSagDrag.jointId]}`
                      : `Trascina snodo: ${JOINT_DISPLAY_NAMES[hoveredSagJoint!]}`}
                  </span>
                </div>
              )}

              <svg
                ref={sagSvgRef}
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="w-full h-auto max-h-[470px] block select-none"
                role="img"
                aria-label={`Simulazione biomeccanica sagittale ${analysis.name}`}
                style={{ touchAction: activeSagDrag ? 'none' : 'auto' }}
                onPointerMove={(e) => {
                  if (!activeSagDrag) return;
                  const ptCm = clientToSagCm(e.clientX, e.clientY);
                  if (!ptCm) return;
                  onJointDrag(activeSagDrag.jointId, {
                    x: ptCm.x + activeSagDrag.offsetCm.x,
                    y: ptCm.y + activeSagDrag.offsetCm.y,
                  });
                }}
                onPointerUp={() => setActiveSagDrag(null)}
                onPointerCancel={() => setActiveSagDrag(null)}
              >
                <defs>
                  <pattern
                    id="metricGrid"
                    width={25 * scale}
                    height={25 * scale}
                    patternUnits="userSpaceOnUse"
                    x={originX % (25 * scale)}
                    y={floorY % (25 * scale)}
                  >
                    <path
                      d={`M ${25 * scale} 0 L 0 0 0 ${25 * scale}`}
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="0.7"
                    />
                  </pattern>
                  <filter id="muscleGlow" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="2.6" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                <rect width={svgW} height={svgH} fill="url(#metricGrid)" />

                {gridHeightsCm.map((cm) => {
                  const yPos = floorY - cm * scale;
                  if (yPos < 25 || yPos > floorY + 5) return null;
                  return (
                    <g key={cm}>
                      <line
                        x1={38}
                        y1={yPos}
                        x2={svgW - 20}
                        y2={yPos}
                        stroke={cm === 0 ? '#64748B' : '#E2E8F0'}
                        strokeWidth={cm === 0 ? 1.8 : 0.8}
                        strokeDasharray={cm === 0 ? undefined : '3 4'}
                      />
                      <text
                        x={32}
                        y={yPos + 3}
                        textAnchor="end"
                        className="text-[10px] font-mono fill-slate-400"
                      >
                        {cm}
                      </text>
                    </g>
                  );
                })}
                <text x={14} y={65} className="text-[10px] font-mono fill-slate-400">
                  cm
                </text>

                {(exerciseId === 'squat' || exerciseId === 'deadlift' || exerciseId === 'ohp') && (
                  <g>
                    <line
                      x1={originX}
                      y1={42}
                      x2={originX}
                      y2={floorY}
                      stroke="#94A3B8"
                      strokeWidth={1}
                      strokeDasharray="5 5"
                    />
                    <text
                      x={originX + 6}
                      y={floorY - 6}
                      className="text-[10px] font-mono fill-slate-500"
                    >
                      Asse Baricentro (Mesopiede)
                    </text>
                  </g>
                )}

                {exerciseId === 'squat' && settings.squatHeelLiftCm > 0 && heel && toe && (
                  <g>
                    <polygon
                      points={`${heel.x - 4},${floorY} ${toe.x - 10},${floorY} ${heel.x - 4},${heel.y}`}
                      fill="#D97706"
                      fillOpacity={0.38}
                      stroke="#B45309"
                      strokeWidth={1.5}
                      strokeLinejoin="round"
                    />
                  </g>
                )}

                {exerciseId === 'squat' &&
                  settings.squatHeelLiftCm === 0 &&
                  heel &&
                  Math.max(frame.compensation?.leftHeelLiftCm ?? 0, frame.compensation?.rightHeelLiftCm ?? 0) > 0.45 && (
                    <g>
                      <line
                        x1={heel.x}
                        y1={heel.y + 1}
                        x2={heel.x}
                        y2={floorY}
                        stroke="#D97706"
                        strokeWidth={1.8}
                        strokeDasharray="2 2"
                      />
                      <text
                        x={heel.x - 6}
                        y={(heel.y + floorY) * 0.5 + 3}
                        textAnchor="end"
                        className="text-[9px] font-mono font-semibold fill-amber-700"
                      >
                        +{Math.max(frame.compensation?.leftHeelLiftCm ?? 0, frame.compensation?.rightHeelLiftCm ?? 0).toFixed(1)} cm
                      </text>
                    </g>
                  )}

                {exerciseId === 'bench' && (
                  <g>
                    <rect
                      x={originX - (anthro.torsoCm + 24) * scale}
                      y={floorY - 44 * scale}
                      width={(anthro.torsoCm + 46) * scale}
                      height={8 * scale}
                      rx={4}
                      fill="#334155"
                    />
                    <rect
                      x={originX - (anthro.torsoCm + 12) * scale}
                      y={floorY - 36 * scale}
                      width={8}
                      height={36 * scale}
                      fill="#64748B"
                    />
                    <rect
                      x={originX + 4 * scale}
                      y={floorY - 36 * scale}
                      width={8}
                      height={36 * scale}
                      fill="#64748B"
                    />
                    <line
                      x1={originX + 8}
                      y1={floorY - 118 * scale}
                      x2={originX + 8}
                      y2={floorY}
                      stroke="#94A3B8"
                      strokeWidth={4}
                    />
                    <line
                      x1={originX - 4}
                      y1={floorY}
                      x2={originX + 20}
                      y2={floorY}
                      stroke="#64748B"
                      strokeWidth={4}
                    />
                  </g>
                )}

                {exerciseId === 'pullup' && (
                  <g>
                    <line
                      x1={originX - 80}
                      y1={floorY - 260 * scale}
                      x2={originX + 80}
                      y2={floorY - 260 * scale}
                      stroke="#1E293B"
                      strokeWidth={6}
                      strokeLinecap="round"
                    />
                    <line
                      x1={originX - 80}
                      y1={floorY - 260 * scale}
                      x2={originX - 80}
                      y2={floorY}
                      stroke="#94A3B8"
                      strokeWidth={4}
                    />
                    <line
                      x1={originX + 80}
                      y1={floorY - 260 * scale}
                      x2={originX + 80}
                      y2={floorY}
                      stroke="#94A3B8"
                      strokeWidth={4}
                    />
                  </g>
                )}

                {/* ROM Vertical Bracket Indicator */}
                {(() => {
                  const startY = floorY - analysis.startHeightCm * scale;
                  const peakY = floorY - analysis.peakHeightCm * scale;
                  const bracketX = svgW - 86;
                  const topY = Math.min(startY, peakY);
                  const botY = Math.max(startY, peakY);
                  const midY = (topY + botY) / 2;
                  return (
                    <g className="pointer-events-none">
                      <line
                        x1={barSvg.x}
                        y1={topY}
                        x2={bracketX}
                        y2={topY}
                        stroke="#2563EB"
                        strokeOpacity={0.35}
                        strokeWidth={1}
                        strokeDasharray="3 3"
                      />
                      <line
                        x1={barSvg.x}
                        y1={botY}
                        x2={bracketX}
                        y2={botY}
                        stroke="#2563EB"
                        strokeOpacity={0.35}
                        strokeWidth={1}
                        strokeDasharray="3 3"
                      />
                      <line x1={bracketX} y1={topY} x2={bracketX} y2={botY} stroke="#2563EB" strokeWidth={2} />
                      <line x1={bracketX - 5} y1={topY} x2={bracketX + 5} y2={topY} stroke="#2563EB" strokeWidth={2} />
                      <line x1={bracketX - 5} y1={botY} x2={bracketX + 5} y2={botY} stroke="#2563EB" strokeWidth={2} />
                      <rect x={bracketX - 36} y={midY - 13} width={72} height={26} rx={5} fill="#2563EB" />
                      <text
                        x={bracketX}
                        y={midY + 4}
                        textAnchor="middle"
                        className="text-[11px] font-mono font-semibold fill-white"
                      >
                        ROM {analysis.totalRomCm.toFixed(1)}
                      </text>
                    </g>
                  );
                })()}

                {showPath && ghostFrame && ghostPathD && (
                  <path
                    d={ghostPathD}
                    fill="none"
                    stroke="#F59E0B"
                    strokeWidth={2}
                    strokeOpacity={0.55}
                    strokeDasharray="4 4"
                  />
                )}

                {showPath && (
                  <path
                    d={pathD}
                    fill="none"
                    stroke="#2563EB"
                    strokeWidth={2.5}
                    strokeOpacity={0.45}
                    strokeDasharray="4 4"
                  />
                )}

                {/* GHOST MANNEQUIN OVERLAY */}
                {ghostFrame && gHip && gShoulder && gElbow && gWrist && gHead && (
                  <g opacity={0.45} className="pointer-events-none">
                    {gAnkle && gHeel && gToe && (
                      <polygon
                        points={`${gHeel.x},${gHeel.y} ${gToe.x},${gToe.y} ${gAnkle.x},${gAnkle.y}`}
                        fill="#F59E0B"
                        fillOpacity={0.35}
                        stroke="#D97706"
                        strokeWidth={2}
                        strokeDasharray="3 2"
                      />
                    )}
                    {gAnkle && gKnee && (
                      <line x1={gAnkle.x} y1={gAnkle.y} x2={gKnee.x} y2={gKnee.y} stroke="#F59E0B" strokeWidth={9} strokeLinecap="round" />
                    )}
                    {gKnee && (
                      <line x1={gKnee.x} y1={gKnee.y} x2={gHip.x} y2={gHip.y} stroke="#D97706" strokeWidth={11} strokeLinecap="round" />
                    )}
                    <line x1={gHip.x} y1={gHip.y} x2={gShoulder.x} y2={gShoulder.y} stroke="#D97706" strokeWidth={14} strokeLinecap="round" />
                    <line x1={gShoulder.x} y1={gShoulder.y} x2={gHead.x} y2={gHead.y} stroke="#F59E0B" strokeWidth={5.5} strokeLinecap="round" />
                    <circle cx={gHead.x} cy={gHead.y} r={11 * scale * 0.88} fill="#FEF3C7" stroke="#D97706" strokeWidth={2} strokeDasharray="3 2" />
                    <line x1={gShoulder.x} y1={gShoulder.y} x2={gElbow.x} y2={gElbow.y} stroke="#F59E0B" strokeWidth={8} strokeLinecap="round" />
                    <line x1={gElbow.x} y1={gElbow.y} x2={gWrist.x} y2={gWrist.y} stroke="#FBBF24" strokeWidth={6.5} strokeLinecap="round" />
                    {exerciseId !== 'pullup' && gBarSvg && (
                      <circle cx={gBarSvg.x} cy={gBarSvg.y} r={18 * scale} fill="#F59E0B" fillOpacity={0.14} stroke="#D97706" strokeWidth={2} strokeDasharray="4 3" />
                    )}
                  </g>
                )}

                {/* PRIMARY MANNEQUIN SKELETON SEGMENTS */}
                {ankle && heel && toe && (
                  <polygon
                    points={`${heel.x},${heel.y} ${toe.x},${toe.y} ${ankle.x},${ankle.y}`}
                    fill="#334155"
                    stroke="#0F172A"
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                )}

                {ankle && knee && (
                  <line x1={ankle.x} y1={ankle.y} x2={knee.x} y2={knee.y} stroke="#334155" strokeWidth={10} strokeLinecap="round" />
                )}

                {knee && (
                  <line x1={knee.x} y1={knee.y} x2={hip.x} y2={hip.y} stroke="#1E293B" strokeWidth={12} strokeLinecap="round" />
                )}

                <line x1={hip.x} y1={hip.y} x2={shoulder.x} y2={shoulder.y} stroke="#0F172A" strokeWidth={15} strokeLinecap="round" />

                {exerciseId === 'bench' &&
                  (() => {
                    const anchor = getBenchChestAnchor(anthro, settings);
                    const touchSvg = toSvgPoint(
                      { x: anchor.touchXCm, y: anchor.chestSurfaceYCm },
                      originX,
                      floorY,
                      scale
                    );
                    const chestTopY = touchSvg.y;
                    const touchSvgX = touchSvg.x;
                    const hipEndX = hip.x + (shoulder.x - hip.x) * 0.22;
                    const hipEndY = hip.y - 4;
                    const ctrlY = 2 * chestTopY - 0.5 * (shoulder.y + hipEndY);
                    return (
                      <g>
                        <path
                          d={`M ${shoulder.x} ${shoulder.y} Q ${touchSvgX} ${ctrlY} ${hipEndX} ${hipEndY}`}
                          fill="#CBD5E1"
                          fillOpacity={0.35}
                          stroke="#475569"
                          strokeWidth={3}
                          strokeLinecap="round"
                        />
                        {settings.benchBoardCm > 0 && (
                          <rect
                            x={touchSvgX - 6.5 * scale}
                            y={chestTopY - settings.benchBoardCm * scale}
                            width={13 * scale}
                            height={settings.benchBoardCm * scale}
                            rx={3}
                            fill="#F59E0B"
                            fillOpacity={0.55}
                            stroke="#B45309"
                            strokeWidth={1.6}
                          />
                        )}
                      </g>
                    );
                  })()}

                <line x1={shoulder.x} y1={shoulder.y} x2={head.x} y2={head.y} stroke="#334155" strokeWidth={6} strokeLinecap="round" />
                <circle cx={head.x} cy={head.y} r={11 * scale * 0.88} fill="#E2E8F0" stroke="#0F172A" strokeWidth={2.5} />

                <line x1={shoulder.x} y1={shoulder.y} x2={elbow.x} y2={elbow.y} stroke="#475569" strokeWidth={8.5} strokeLinecap="round" />
                <line x1={elbow.x} y1={elbow.y} x2={wrist.x} y2={wrist.y} stroke="#64748B" strokeWidth={7} strokeLinecap="round" />

                {/* LIVE ANATOMICAL MUSCLE HEATMAP LAYER */}
                {showMuscles && renderSagittalMuscles()}

                {showAngles && frame.angles.map((ang) => renderJointAngleOverlay(ang))}

                {/* LIVE 2D CENTER OF MASS & PLUMB LINE */}
                {showCoM && (
                  <g className="pointer-events-none">
                    {(() => {
                      const driftCm = Math.abs(frame.com.x);
                      const comColor =
                        exerciseId === 'bench'
                          ? '#10B981'
                          : driftCm <= 5.5
                          ? '#10B981'
                          : driftCm <= 9.5
                          ? '#F59E0B'
                          : '#EF4444';
                      const topY = exerciseId === 'pullup' ? floorY - 260 * scale : comSvg.y;
                      return (
                        <>
                          {exerciseId !== 'bench' && (
                            <>
                              <line
                                x1={comSvg.x}
                                y1={topY}
                                x2={comSvg.x}
                                y2={floorY}
                                stroke={comColor}
                                strokeWidth={1.6}
                                strokeDasharray="4 3"
                              />
                              <circle
                                cx={comSvg.x}
                                cy={floorY}
                                r={4.5}
                                fill={comColor}
                                stroke="#FFFFFF"
                                strokeWidth={1.4}
                              />
                            </>
                          )}
                          <circle
                            cx={comSvg.x}
                            cy={comSvg.y}
                            r={11}
                            fill={comColor}
                            fillOpacity={0.22}
                            stroke={comColor}
                            strokeWidth={1.4}
                          />
                          <circle
                            cx={comSvg.x}
                            cy={comSvg.y}
                            r={5}
                            fill={comColor}
                            stroke="#FFFFFF"
                            strokeWidth={1.5}
                          />
                        </>
                      );
                    })()}
                  </g>
                )}

                {/* NON-DRAGGABLE / ANCHOR JOINT PINS + INTERACTIVE DRAG-AND-DROP HANDLES */}
                {(() => {
                  const sagHandles: {
                    id: DraggableJointId;
                    svgPt: Point2D | undefined;
                    cmPt: Point2D | undefined;
                  }[] = [
                    {
                      id: 'ankle',
                      svgPt: ankle,
                      cmPt: frame.joints.ankle,
                    },
                    { id: 'knee', svgPt: knee, cmPt: frame.joints.knee },
                    { id: 'hip', svgPt: hip, cmPt: frame.joints.hip },
                    { id: 'shoulder', svgPt: shoulder, cmPt: frame.joints.shoulder },
                    { id: 'elbow', svgPt: elbow, cmPt: frame.joints.elbow },
                    { id: 'head', svgPt: head, cmPt: frame.joints.head },
                  ];

                  return sagHandles.map(({ id, svgPt, cmPt }) => {
                    if (!svgPt || !cmPt) return null;
                    const draggable =
                      id !== 'ankle' || exerciseId === 'pullup';
                    if (!draggable) {
                      return (
                        <circle
                          key={id}
                          cx={svgPt.x}
                          cy={svgPt.y}
                          r={5.5}
                          fill="#FFFFFF"
                          stroke="#0F172A"
                          strokeWidth={2.2}
                        />
                      );
                    }
                    const isActive =
                      hoveredSagJoint === id || activeSagDrag?.jointId === id;
                    return (
                      <g
                        key={id}
                        className={
                          activeSagDrag?.jointId === id
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                        }
                        style={{ touchAction: 'none' }}
                        onPointerEnter={() => setHoveredSagJoint(id)}
                        onPointerLeave={() => {
                          if (!activeSagDrag) setHoveredSagJoint(null);
                        }}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          const svgEl = sagSvgRef.current;
                          if (svgEl) svgEl.setPointerCapture(e.pointerId);
                          const pCm = clientToSagCm(e.clientX, e.clientY);
                          const offsetCm = pCm
                            ? { x: cmPt.x - pCm.x, y: cmPt.y - pCm.y }
                            : { x: 0, y: 0 };
                          setActiveSagDrag({ jointId: id, offsetCm });
                          setHoveredSagJoint(id);
                        }}
                      >
                        <title>{`Trascina ${JOINT_DISPLAY_NAMES[id]}`}</title>
                        <circle cx={svgPt.x} cy={svgPt.y} r={16} fill="transparent" />
                        <circle
                          cx={svgPt.x}
                          cy={svgPt.y}
                          r={isActive ? 11.5 : 8.5}
                          fill="#2563EB"
                          fillOpacity={isActive ? 0.24 : 0.08}
                          stroke="#2563EB"
                          strokeOpacity={isActive ? 0.9 : 0.35}
                          strokeWidth={isActive ? 1.8 : 1.1}
                        />
                        <circle
                          cx={svgPt.x}
                          cy={svgPt.y}
                          r={5.8}
                          fill={isActive ? '#2563EB' : '#FFFFFF'}
                          stroke={isActive ? '#FFFFFF' : '#0F172A'}
                          strokeWidth={2.2}
                        />
                      </g>
                    );
                  });
                })()}

                {exerciseId !== 'pullup' && (() => {
                  const isBarActive =
                    hoveredSagJoint === 'bar' || activeSagDrag?.jointId === 'bar';
                  return (
                    <g
                      className={
                        activeSagDrag?.jointId === 'bar' ? 'cursor-grabbing' : 'cursor-grab'
                      }
                      style={{ touchAction: 'none' }}
                      onPointerEnter={() => setHoveredSagJoint('bar')}
                      onPointerLeave={() => {
                        if (!activeSagDrag) setHoveredSagJoint(null);
                      }}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        const svgEl = sagSvgRef.current;
                        if (svgEl) svgEl.setPointerCapture(e.pointerId);
                        const pCm = clientToSagCm(e.clientX, e.clientY);
                        const offsetCm = pCm
                          ? { x: frame.barPosition.x - pCm.x, y: frame.barPosition.y - pCm.y }
                          : { x: 0, y: 0 };
                        setActiveSagDrag({ jointId: 'bar', offsetCm });
                        setHoveredSagJoint('bar');
                      }}
                    >
                      <title>Trascina il Bilanciere / Mani</title>
                      {exerciseId === 'deadlift' ? (
                        <>
                          <circle
                            cx={barSvg.x}
                            cy={barSvg.y}
                            r={Math.min(22.5, settings.deadliftPlateRadiusCm) * scale}
                            fill="#1E293B"
                            fillOpacity={0.14}
                            stroke="#1E293B"
                            strokeWidth={3}
                          />
                          {settings.deadliftPlateRadiusCm > 22.5 && (
                            <rect
                              x={barSvg.x - 16 * scale}
                              y={floorY - (settings.deadliftPlateRadiusCm - 22.5) * scale}
                              width={32 * scale}
                              height={(settings.deadliftPlateRadiusCm - 22.5) * scale}
                              rx={2}
                              fill="#94A3B8"
                              fillOpacity={0.45}
                              stroke="#64748B"
                              strokeWidth={1.5}
                            />
                          )}
                        </>
                      ) : (
                        <circle
                          cx={barSvg.x}
                          cy={barSvg.y}
                          r={18 * scale}
                          fill="#1E293B"
                          fillOpacity={0.12}
                          stroke="#334155"
                          strokeWidth={2.5}
                          strokeDasharray="4 3"
                        />
                      )}
                      <circle cx={barSvg.x} cy={barSvg.y} r={18} fill="transparent" />
                      {isBarActive && (
                        <circle
                          cx={barSvg.x}
                          cy={barSvg.y}
                          r={13}
                          fill="#2563EB"
                          fillOpacity={0.22}
                          stroke="#2563EB"
                          strokeWidth={1.8}
                        />
                      )}
                      <circle
                        cx={barSvg.x}
                        cy={barSvg.y}
                        r={isBarActive ? 7.8 : 6.8}
                        fill="#2563EB"
                        stroke="#FFFFFF"
                        strokeWidth={2.2}
                      />
                    </g>
                  );
                })()}

                {showLengths && (
                  <>
                    {ankle && knee && renderMidSegmentLabel(ankle, knee, `${anthro.tibiaCm} cm`, -32, 0)}
                    {knee && renderMidSegmentLabel(knee, hip, `${anthro.femurCm} cm`, 0, -18)}
                    {renderMidSegmentLabel(hip, shoulder, `${anthro.torsoCm} cm`, -36, -6)}
                    {renderMidSegmentLabel(shoulder, elbow, `${anthro.upperArmCm} cm`, 26, -4)}
                    {renderMidSegmentLabel(elbow, wrist, `${anthro.forearmCm} cm`, 26, 4)}
                  </>
                )}
              </svg>
            </div>
          )}

          {/* FRONTAL VIEW (SYNCHRONIZED) */}
          {viewMode !== 'sagittal' && (
            <div className={`relative ${viewMode === 'split' ? 'lg:col-span-4' : 'w-full'}`}>
              <div className="absolute top-3 left-4 z-10 pointer-events-none flex flex-col gap-0.5">
                <div className="text-[11px] font-medium text-slate-500">
                  Vista Frontale ·{' '}
                  <span className="font-mono text-slate-700">Bilaterale</span>
                </div>
                <div className="text-xs font-semibold text-slate-900">
                  Presa {(frontalFrame.handHalfSpanCm * 2).toFixed(0)} cm · Stance{' '}
                  {(frontalFrame.stanceHalfWidthCm * 2).toFixed(0)} cm
                </div>
              </div>

              {(activeFrontDrag || hoveredFrontHandle) && (
                <div className="absolute top-3 right-3 z-10 pointer-events-none inline-flex items-center gap-1.5 bg-slate-900/90 text-white text-[11px] font-medium px-2.5 py-1 rounded-md shadow-xs">
                  <Move className="w-3 h-3 text-emerald-300" aria-hidden="true" />
                  <span>
                    {activeFrontDrag === 'grip' || hoveredFrontHandle === 'grip'
                      ? 'Trascina: Larghezza Presa'
                      : 'Trascina: Apertura Piedi'}
                  </span>
                </div>
              )}

              <svg
                ref={frontSvgRef}
                viewBox={`0 0 ${fW} ${fH}`}
                className="w-full h-auto max-h-[470px] block select-none"
                role="img"
                aria-label={`Vista frontale sincronizzata ${analysis.name}`}
                style={{ touchAction: activeFrontDrag ? 'none' : 'auto' }}
                onPointerMove={(e) => {
                  if (!activeFrontDrag) return;
                  const ptCm = clientToFrontCm(e.clientX, e.clientY);
                  if (!ptCm) return;
                  const spanCm = Math.abs(ptCm.x) * 2;
                  onFrontalWidthDrag(activeFrontDrag, spanCm);
                }}
                onPointerUp={() => setActiveFrontDrag(null)}
                onPointerCancel={() => setActiveFrontDrag(null)}
              >
                <defs>
                  <pattern
                    id="frontalGrid"
                    width={25 * fScale}
                    height={25 * fScale}
                    patternUnits="userSpaceOnUse"
                    x={fOriginX % (25 * fScale)}
                    y={fFloorY % (25 * fScale)}
                  >
                    <path
                      d={`M ${25 * fScale} 0 L 0 0 0 ${25 * fScale}`}
                      fill="none"
                      stroke="#E2E8F0"
                      strokeWidth="0.7"
                    />
                  </pattern>
                  <filter id="frontalMuscleGlow" x="-30%" y="-30%" width="160%" height="160%">
                    <feGaussianBlur stdDeviation="2.2" result="blur" />
                    <feMerge>
                      <feMergeNode in="blur" />
                      <feMergeNode in="SourceGraphic" />
                    </feMerge>
                  </filter>
                </defs>

                <rect width={fW} height={fH} fill="url(#frontalGrid)" />

                <line x1={16} y1={fFloorY} x2={fW - 16} y2={fFloorY} stroke="#64748B" strokeWidth={1.8} />
                <line x1={fOriginX} y1={36} x2={fOriginX} y2={fFloorY} stroke="#CBD5E1" strokeWidth={1} strokeDasharray="4 4" />

                {exerciseId === 'bench' && (
                  <rect
                    x={fOriginX - 15 * fScale}
                    y={fFloorY - 44 * fScale}
                    width={30 * fScale}
                    height={44 * fScale}
                    rx={3}
                    fill="#334155"
                    fillOpacity={0.22}
                    stroke="#475569"
                    strokeWidth={1.5}
                  />
                )}

                {exerciseId === 'pullup' && (
                  <g>
                    <line
                      x1={fOriginX - frontalFrame.barHalfWidthCm * fScale}
                      y1={fFloorY - 260 * fScale}
                      x2={fOriginX + frontalFrame.barHalfWidthCm * fScale}
                      y2={fFloorY - 260 * fScale}
                      stroke="#1E293B"
                      strokeWidth={5.5}
                      strokeLinecap="round"
                    />
                    <line
                      x1={fOriginX - frontalFrame.barHalfWidthCm * fScale}
                      y1={fFloorY - 260 * fScale}
                      x2={fOriginX - frontalFrame.barHalfWidthCm * fScale}
                      y2={fFloorY}
                      stroke="#94A3B8"
                      strokeWidth={3.5}
                    />
                    <line
                      x1={fOriginX + frontalFrame.barHalfWidthCm * fScale}
                      y1={fFloorY - 260 * fScale}
                      x2={fOriginX + frontalFrame.barHalfWidthCm * fScale}
                      y2={fFloorY}
                      stroke="#94A3B8"
                      strokeWidth={3.5}
                    />
                  </g>
                )}

                {ghostFrontalFrame && renderFrontalSkeleton(ghostFrontalFrame, true)}
                {renderFrontalSkeleton(frontalFrame, false)}
              </svg>
            </div>
          )}
        </div>
        )}
      </div>

      {/* Precision Playback & Frame-Stepping Transport Bar */}
      <div className="px-4 py-3 bg-white flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            title="Play / Pausa (Spazio)"
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isPlaying ? (
              <>
                <Pause className="w-3.5 h-3.5" aria-hidden="true" />
                Pausa
              </>
            ) : (
              <>
                <Play className="w-3.5 h-3.5" aria-hidden="true" />
                Avvia
              </>
            )}
          </button>

          <div className="flex items-center bg-slate-100 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => onProgressChange(Math.max(0, Number((progress - 0.05).toFixed(3))))}
              title="Indietro di 5% (Freccia Sinistra)"
              aria-label="Indietro del 5%"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded-md transition-colors"
            >
              <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => onProgressChange(Math.min(1, Number((progress + 0.05).toFixed(3))))}
              title="Avanti di 5% (Freccia Destra)"
              aria-label="Avanti del 5%"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded-md transition-colors"
            >
              <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => onProgressChange(0.5)}
            title="Vai al punto di massima escursione (50%)"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
            Picco
          </button>

          <button
            type="button"
            onClick={() => onProgressChange(0)}
            title="Torna alla posizione iniziale (0%)"
            className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Inizio
          </button>
        </div>

        <div className="flex-1 min-w-[180px] flex items-center gap-2.5">
          <span className="text-[11px] font-mono font-semibold tabular-nums text-slate-800 w-9 text-right shrink-0">
            {(progress * 100).toFixed(0)}%
          </span>
          <input
            type="range"
            aria-label="Progresso ripetizione"
            min={0}
            max={1}
            step={0.005}
            value={progress}
            style={{ '--slider-pct': `${progress * 100}%` } as React.CSSProperties}
            onChange={(e) => onProgressChange(Number(e.target.value))}
            className="kin-slider kin-scrubber w-full"
          />
        </div>

        <div
          aria-label="Velocità riproduzione"
          className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg shrink-0"
        >
          {[0.25, 0.5, 1, 1.5].map((spd) => (
            <button
              key={spd}
              type="button"
              onClick={() => onSpeedChange(spd)}
              className={`px-2 py-1 text-xs font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                speed === spd
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {spd}x
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
