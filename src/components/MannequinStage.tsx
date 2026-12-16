import React, { useMemo, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Eye,
  Activity,
  SkipForward,
  Flame,
  Crosshair,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Maximize2,
  Minimize2,
  Minus,
  Plus,
} from 'lucide-react';
import { AnatomyDisplayMode } from '../biomechanics/anatomyAtlas3d';
import { DraggableJointId, InteractivePoseState } from '../biomechanics/interactiveIk';
import { Mannequin3DViewport } from './Mannequin3DViewport';
import { GhostOption } from './ExerciseSetupPanel';
import { analyzeExercise, solveExerciseFrame } from '../biomechanics/kinematics';
import { MuscleInfo } from '../biomechanics/muscles';
import {
  Anthropometrics,
  ExerciseAnalysis,
  ExerciseId,
  ExerciseSettings,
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
  isWide?: boolean;
  onToggleWide?: () => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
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
  isWide = false,
  onToggleWide,
  expanded: controlledExpanded,
  onToggleExpand,
}) => {
  const [localExpanded, setLocalExpanded] = useState(true);
  const isStageOpen = controlledExpanded !== undefined ? controlledExpanded : localExpanded;
  const handleToggleStageExpand = () => {
    if (onToggleExpand) onToggleExpand();
    else setLocalExpanded((v) => !v);
  };

  const [showAngles, setShowAngles] = useState(true);
  const [showPath, setShowPath] = useState(true);
  const [showMuscles, setShowMuscles] = useState(true);
  const [showCoM, setShowCoM] = useState(true);
  const [displayMode, setDisplayMode] = useState<AnatomyDisplayMode>('ecorche');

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

  return (
    <div className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
      {/* Unified Single-Row 3D Stage Control Bar (Anatomical Layer + Visual Overlays) */}
      <div className="px-3.5 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* 3D Anatomical Layer Switcher (Écorché / X-Ray / Scheletro) */}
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

          {onToggleWide && isStageOpen && (
            <button
              type="button"
              onClick={onToggleWide}
              aria-pressed={isWide}
              title={
                isWide
                  ? 'Ripristina larghezza standard del simulatore'
                  : 'Espandi simulatore a tutta larghezza'
              }
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                isWide
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-600 border-slate-200 hover:text-slate-900'
              }`}
            >
              {isWide ? (
                <Minimize2 className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              {isWide ? 'Vista normale' : 'Espandi vista'}
            </button>
          )}

          <button
            type="button"
            onClick={handleToggleStageExpand}
            aria-expanded={isStageOpen}
            aria-label={isStageOpen ? 'Comprimi simulatore 3D' : 'Espandi simulatore 3D'}
            title={isStageOpen ? 'Comprimi simulatore' : 'Espandi simulatore'}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <span>{isStageOpen ? 'Comprimi' : 'Espandi'}</span>
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isStageOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {/* Collapsed One-Line Summary Strip (keeps WebGL context alive underneath) */}
      {!isStageOpen && (
        <div className="px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <span className="font-semibold text-slate-900">{analysis.name}</span>
            <span aria-hidden="true">·</span>
            <span>{frame.phaseLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-slate-700">
              Ciclo {(progress * 100).toFixed(0)}%
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums text-blue-700 font-semibold">
              ROM {analysis.totalRomCm.toFixed(1)} cm
            </span>
          </div>
          <span className="text-[11px] text-slate-500">
            Clicca Espandi per riaprire la scena 3D
          </span>
        </div>
      )}

      {/* Interactive Biomechanical 3D Stage & Transport Bar (kept mounted to preserve WebGL atlas) */}
      <div className={isStageOpen ? 'block' : 'hidden'}>
        <div className="relative bg-[#F1F5F9] border-b border-slate-200">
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
            onFrontalWidthDrag={onFrontalWidthDrag}
            isWide={isWide}
          />
        </div>

        {/* Precision Playback & Frame-Stepping Transport Bar */}
        <div className="px-3.5 py-2.5 bg-white flex flex-wrap items-center justify-between gap-3">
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
            <button
              type="button"
              disabled={speed <= 0.101}
              onClick={() =>
                onSpeedChange(Math.max(0.1, Number((speed - 0.1).toFixed(1))))
              }
              title="Riduci velocità (-0.1x)"
              aria-label="Riduci velocità di 0.1x"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded-md transition-colors disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <span
              aria-live="polite"
              className="px-2 py-1 text-xs font-mono font-semibold tabular-nums text-slate-900 bg-white rounded-md shadow-xs min-w-[3.25rem] text-center select-none"
            >
              {speed.toFixed(1)}x
            </span>
            <button
              type="button"
              disabled={speed >= 1.499}
              onClick={() =>
                onSpeedChange(Math.min(1.5, Number((speed + 0.1).toFixed(1))))
              }
              title="Aumenta velocità (+0.1x)"
              aria-label="Aumenta velocità di 0.1x"
              className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-white rounded-md transition-colors disabled:opacity-35 disabled:hover:bg-transparent disabled:cursor-not-allowed"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
