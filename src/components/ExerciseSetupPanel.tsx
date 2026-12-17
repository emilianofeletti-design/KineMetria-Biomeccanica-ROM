import React, { useState } from 'react';
import { AlertTriangle, ChevronDown, Layers, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  FAULT_CATEGORY_LABELS,
  FaultCategory,
  getActiveFaults,
  withAppliedTechnicalFaults,
  withToggledTechnicalFault,
} from '../biomechanics/biomechanicsRules';
import {
  DEFAULT_SETTINGS,
  EXERCISE_FAULTS,
  getGripConstraintInfo,
  gripWidthCmToPreset,
  presetToGripWidthCm,
} from '../biomechanics/kinematics';
import {
  Anthropometrics,
  BenchArch,
  BenchGrip,
  CrunchArmPosition,
  DeadliftStyle,
  ExerciseId,
  ExerciseSettings,
  PullupGrip,
  SquatBarPosition,
  SquatDepth,
} from '../biomechanics/types';

export interface GhostOption {
  id: string;
  label: string;
  patch: Partial<ExerciseSettings>;
}

export function getGhostOptions(
  exerciseId: ExerciseId,
  settings: ExerciseSettings,
  anthro: Anthropometrics
): GhostOption[] {
  const activeFaults = getActiveFaults(settings);
  const faultBase: GhostOption[] =
    activeFaults.length > 0
      ? [
          {
            id: 'clean-form',
            label: 'Forma Corretta',
            patch: { technicalFault: 'none', activeFaults: [] },
          },
        ]
      : [];

  switch (exerciseId) {
    case 'squat':
      return [
        ...faultBase,
        {
          id: 'alt-bar',
          label: settings.squatBarPos === 'high' ? 'Low-Bar' : 'High-Bar',
          patch: { squatBarPos: settings.squatBarPos === 'high' ? 'low' : 'high' },
        },
        {
          id: 'heel-2',
          label: settings.squatHeelLiftCm > 0.5 ? 'Scalzo (0 cm)' : 'Tacco +2,0 cm',
          patch: { squatHeelLiftCm: settings.squatHeelLiftCm > 0.5 ? 0 : 2.0 },
        },
        {
          id: 'stance',
          label: settings.squatStanceWidthCm > 58 ? 'Stance Stretto' : 'Stance Largo',
          patch: {
            squatStanceWidthCm: settings.squatStanceWidthCm > 58 ? 36 : 70,
            footAngleDeg: settings.squatStanceWidthCm > 58 ? 12 : 32,
          },
        },
      ];
    case 'bench': {
      const nextGrip: BenchGrip = settings.benchGrip === 'wide' ? 'medium' : 'wide';
      return [
        ...faultBase,
        {
          id: 'grip',
          label: nextGrip === 'medium' ? 'Presa Media' : 'Presa Larga',
          patch: {
            benchGrip: nextGrip,
            benchGripWidthCm: presetToGripWidthCm('bench', nextGrip, anthro),
          },
        },
        {
          id: 'arch',
          label: settings.benchArch === 'high' ? 'Arco Basso' : 'Arco Pronunciato',
          patch: { benchArch: settings.benchArch === 'high' ? 'flat' : 'high' },
        },
        {
          id: 'board',
          label: settings.benchBoardCm >= 4 ? 'Al Petto' : 'Board 4 cm',
          patch: { benchBoardCm: settings.benchBoardCm >= 4 ? 0 : 4 },
        },
      ];
    }
    case 'deadlift':
      return [
        ...faultBase,
        {
          id: 'style',
          label: settings.deadliftStyle === 'sumo' ? 'Regular' : 'Stile Sumo',
          patch: { deadliftStyle: settings.deadliftStyle === 'sumo' ? 'conventional' : 'sumo' },
        },
        {
          id: 'deficit',
          label: settings.deadliftPlateRadiusCm <= 19 ? 'Standard 22,5' : 'Deficit 18 cm',
          patch: { deadliftPlateRadiusCm: settings.deadliftPlateRadiusCm <= 19 ? 22.5 : 18 },
        },
      ];
    case 'ohp': {
      const nextGrip: BenchGrip = settings.ohpGrip === 'wide' ? 'narrow' : 'wide';
      return [
        ...faultBase,
        {
          id: 'grip',
          label: nextGrip === 'narrow' ? 'Presa Stretta' : 'Presa Larga',
          patch: {
            ohpGrip: nextGrip,
            ohpGripWidthCm: presetToGripWidthCm('ohp', nextGrip, anthro),
          },
        },
      ];
    }
    case 'pullup': {
      const nextGrip: PullupGrip = settings.pullupGrip === 'wide' ? 'narrow' : 'wide';
      return [
        ...faultBase,
        {
          id: 'grip',
          label: nextGrip === 'narrow' ? 'Presa Stretta' : 'Presa Larga',
          patch: {
            pullupGrip: nextGrip,
            pullupGripWidthCm: presetToGripWidthCm('pullup', nextGrip, anthro),
          },
        },
      ];
    }
    case 'crunch':
      return [
        ...faultBase,
        {
          id: 'arm-lever',
          label:
            settings.crunchArmPos === 'overhead' ? 'Braccia Petto' : 'Braccia Sopra Testa',
          patch: {
            crunchArmPos: settings.crunchArmPos === 'overhead' ? 'chest' : 'overhead',
          },
        },
        {
          id: 'spine-mob',
          label: (settings.spineMobilityDeg ?? 45) >= 52 ? 'Colonna 30°' : 'Colonna 60°',
          patch: {
            spineMobilityDeg: (settings.spineMobilityDeg ?? 45) >= 52 ? 30 : 60,
          },
        },
        {
          id: 'weighted',
          label: (settings.crunchAddedKg ?? 0) >= 5 ? 'Corpo Libero' : 'Disco +10 kg',
          patch: {
            crunchAddedKg: (settings.crunchAddedKg ?? 0) >= 5 ? 0 : 10,
          },
        },
      ];
  }
}

interface PrecisionSliderProps {
  id: string;
  label: string;
  valueLabel: string;
  valueTone?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  minCaption?: string;
  maxCaption?: string;
  onChange: (val: number) => void;
}

const PrecisionSlider: React.FC<PrecisionSliderProps> = ({
  id,
  label,
  valueLabel,
  valueTone = 'text-slate-900',
  min,
  max,
  step = 1,
  value,
  minCaption,
  maxCaption,
  onChange,
}) => {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-slate-700">
          {label}
        </label>
        <span className={`text-xs font-mono font-semibold tabular-nums ${valueTone}`}>
          {valueLabel}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        className="kin-slider w-full"
      />
      {(minCaption || maxCaption) && (
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span>{minCaption}</span>
          <span>{maxCaption}</span>
        </div>
      )}
    </div>
  );
};

interface SetupAccordionProps {
  title: React.ReactNode;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

const SetupAccordion: React.FC<SetupAccordionProps> = ({
  title,
  summary,
  expanded,
  onToggle,
  children,
}) => (
  <div className="pt-3 border-t border-slate-100">
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={expanded}
      className="w-full flex items-center justify-between gap-2 py-1 text-left group rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
    >
      <span className="text-xs font-semibold text-slate-800 group-hover:text-blue-700 transition-colors flex items-center gap-1.5 min-w-0">
        {title}
      </span>
      <span className="inline-flex items-center gap-1.5 shrink-0">
        {!expanded && (
          <span className="text-[11px] font-mono tabular-nums text-slate-500 max-w-[135px] truncate">
            {summary}
          </span>
        )}
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 transition-transform duration-150 ${
            expanded ? 'rotate-180' : 'rotate-0'
          }`}
          aria-hidden="true"
        />
      </span>
    </button>
    {expanded && <div className="flex flex-col gap-3.5 mt-3">{children}</div>}
  </div>
);

interface ExerciseSetupPanelProps {
  exerciseId: ExerciseId;
  exerciseName: string;
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  onSettingsChange: (next: ExerciseSettings) => void;
  ghostOptions: GhostOption[];
  activeGhostId: string;
  onSelectGhost: (ghostId: string) => void;
}

type SetupGroupId = 'variant' | 'geometry' | 'mobility' | 'fault' | 'ghost';

export const ExerciseSetupPanel: React.FC<ExerciseSetupPanelProps> = React.memo(({
  exerciseId,
  exerciseName,
  anthro,
  settings,
  onSettingsChange,
  ghostOptions,
  activeGhostId,
  onSelectGhost,
}) => {
  const [openGroups, setOpenGroups] = useState<Record<SetupGroupId, boolean>>({
    variant: true,
    geometry: true,
    mobility: false,
    fault: true,
    ghost: false,
  });

  const toggleGroup = (id: SetupGroupId) => {
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const hasFeet = exerciseId !== 'pullup';
  const hasGrip = exerciseId !== 'crunch';

  const stanceCfg =
    exerciseId === 'squat'
      ? {
          value: settings.squatStanceWidthCm,
          min: 24,
          max: 88,
          onChange: (v: number) => onSettingsChange({ ...settings, squatStanceWidthCm: v }),
        }
      : exerciseId === 'deadlift' && settings.deadliftStyle === 'sumo'
      ? {
          value: settings.sumoStanceWidthCm,
          min: 68,
          max: 126,
          onChange: (v: number) => onSettingsChange({ ...settings, sumoStanceWidthCm: v }),
        }
      : exerciseId === 'deadlift'
      ? {
          value: settings.deadliftStanceWidthCm,
          min: 20,
          max: 54,
          onChange: (v: number) => onSettingsChange({ ...settings, deadliftStanceWidthCm: v }),
        }
      : exerciseId === 'ohp'
      ? {
          value: settings.ohpStanceWidthCm,
          min: 20,
          max: 62,
          onChange: (v: number) => onSettingsChange({ ...settings, ohpStanceWidthCm: v }),
        }
      : exerciseId === 'crunch'
      ? {
          value: settings.crunchStanceWidthCm ?? 32,
          min: 20,
          max: 56,
          onChange: (v: number) => onSettingsChange({ ...settings, crunchStanceWidthCm: v }),
        }
      : {
          value: settings.benchStanceWidthCm,
          min: 32,
          max: 84,
          onChange: (v: number) => onSettingsChange({ ...settings, benchStanceWidthCm: v }),
        };

  const gripCfg =
    exerciseId === 'squat'
      ? {
          label: 'Larghezza Presa Bilanciere',
          value: settings.squatGripWidthCm,
          min: 46,
          max: 92,
          onChange: (v: number) => onSettingsChange({ ...settings, squatGripWidthCm: v }),
        }
      : exerciseId === 'bench'
      ? {
          label: 'Larghezza Presa Bilanciere',
          value: settings.benchGripWidthCm,
          min: 40,
          max: 82,
          onChange: (v: number) =>
            onSettingsChange({
              ...settings,
              benchGripWidthCm: v,
              benchGrip: gripWidthCmToPreset('bench', v, anthro) as BenchGrip,
            }),
        }
      : exerciseId === 'deadlift'
      ? {
          label: 'Larghezza Presa Bilanciere',
          value: settings.deadliftGripWidthCm,
          min: 36,
          max: 78,
          onChange: (v: number) => onSettingsChange({ ...settings, deadliftGripWidthCm: v }),
        }
      : exerciseId === 'ohp'
      ? {
          label: 'Larghezza Presa Bilanciere',
          value: settings.ohpGripWidthCm,
          min: 40,
          max: 76,
          onChange: (v: number) =>
            onSettingsChange({
              ...settings,
              ohpGripWidthCm: v,
              ohpGrip: gripWidthCmToPreset('ohp', v, anthro) as BenchGrip,
            }),
        }
      : {
          label: 'Larghezza Presa Sbarra',
          value: settings.pullupGripWidthCm,
          min: 34,
          max: 88,
          onChange: (v: number) =>
            onSettingsChange({
              ...settings,
              pullupGripWidthCm: v,
              pullupGrip: gripWidthCmToPreset('pullup', v, anthro) as PullupGrip,
            }),
        };

  const footLabel =
    settings.footAngleDeg > 2
      ? `+${settings.footAngleDeg}° Extra`
      : settings.footAngleDeg < -2
      ? `${settings.footAngleDeg}° Intra`
      : `${settings.footAngleDeg}° Neutro`;

  const faultOptions = EXERCISE_FAULTS[exerciseId];

  const handleResetExercise = () => {
    onSelectGhost('none');
    onSettingsChange({
      ...DEFAULT_SETTINGS,
      benchGripWidthCm: presetToGripWidthCm('bench', DEFAULT_SETTINGS.benchGrip, anthro),
      ohpGripWidthCm: presetToGripWidthCm('ohp', DEFAULT_SETTINGS.ohpGrip, anthro),
      pullupGripWidthCm: presetToGripWidthCm('pullup', DEFAULT_SETTINGS.pullupGrip, anthro),
    });
  };

  const variantSummary =
    exerciseId === 'squat'
      ? `${settings.squatDepth === 'half' ? 'Mezzo' : settings.squatDepth === 'deep' ? 'Profondo' : 'Parallelo'} · ${
          settings.squatBarPos === 'high' ? 'High-Bar' : 'Low-Bar'
        }`
      : exerciseId === 'bench'
      ? `${settings.benchGrip === 'wide' ? 'Larga' : settings.benchGrip === 'narrow' ? 'Stretta' : 'Media'} · Arco ${
          settings.benchArch === 'high' ? 'Alto' : settings.benchArch === 'flat' ? 'Basso' : 'Medio'
        }`
      : exerciseId === 'deadlift'
      ? `${settings.deadliftStyle === 'sumo' ? 'Sumo' : 'Regular'} · ${settings.deadliftPlateRadiusCm} cm`
      : exerciseId === 'ohp'
      ? `Presa ${settings.ohpGrip === 'wide' ? 'Larga' : settings.ohpGrip === 'narrow' ? 'Stretta' : 'Spalle'}`
      : exerciseId === 'pullup'
      ? `Presa ${settings.pullupGrip === 'wide' ? 'Larga' : settings.pullupGrip === 'narrow' ? 'Stretta' : 'Media'}`
      : `Braccia ${
          settings.crunchArmPos === 'head'
            ? 'Nuca'
            : settings.crunchArmPos === 'overhead'
            ? 'Sopra Testa'
            : 'Petto'
        }`;

  const gripInfo = hasGrip ? getGripConstraintInfo(exerciseId, anthro, settings) : null;
  const effectiveGripDisplayCm = gripInfo ? Math.round(gripInfo.effectiveCm) : gripCfg.value;

  const geometrySummary =
    exerciseId === 'pullup'
      ? `+${settings.pullupAddedKg} kg · ${effectiveGripDisplayCm} cm`
      : exerciseId === 'crunch'
      ? `${(settings.crunchAddedKg ?? 0) > 0 ? `+${settings.crunchAddedKg} kg` : 'Libero'} · ${stanceCfg.value} cm`
      : `${settings.barbellLoadKg} kg · ${effectiveGripDisplayCm} cm`;

  const mobilitySummary =
    exerciseId === 'squat'
      ? `Cav. ${settings.ankleMobilityDeg}° · Col. ${settings.spineMobilityDeg ?? 45}°`
      : `Colonna ${settings.spineMobilityDeg ?? 45}°`;

  const activeFaults = getActiveFaults(settings);
  const activeFaultObjs = faultOptions.filter(
    (f) => f.id !== 'none' && activeFaults.includes(f.id)
  );
  const faultSummary =
    activeFaultObjs.length === 0
      ? 'Corretta'
      : activeFaultObjs.length === 1
      ? activeFaultObjs[0].shortLabel
      : `${activeFaultObjs.length} errori`;
  const activeGhostObj = ghostOptions.find((g) => g.id === activeGhostId);
  const ghostSummary = activeGhostObj ? `vs ${activeGhostObj.label}` : 'Disattivo';

  return (
    <div className="flex flex-col gap-3.5">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
            Assetto · {exerciseName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Ogni regolazione ricalcola in tempo reale leve, angoli e muscoli 3D.
          </p>
        </div>
        <button
          type="button"
          onClick={handleResetExercise}
          title="Ripristina parametri esercizio"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Reset
        </button>
      </div>

      {/* Group 1: Exercise-Specific Technique & Equipment */}
      <SetupAccordion
        title="Variante & Attrezzatura"
        summary={variantSummary}
        expanded={openGroups.variant}
        onToggle={() => toggleGroup('variant')}
      >

        {exerciseId === 'squat' && (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Profondità</span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'half', label: 'Mezzo' },
                    { id: 'parallel', label: 'Parallelo' },
                    { id: 'deep', label: 'Profondo' },
                  ] as { id: SquatDepth; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSettingsChange({ ...settings, squatDepth: opt.id })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      settings.squatDepth === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Posizione Bilanciere</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'high', label: 'High-Bar (Trapezio)' },
                    { id: 'low', label: 'Low-Bar (Deltoidi)' },
                  ] as { id: SquatBarPosition; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSettingsChange({ ...settings, squatBarPos: opt.id })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap truncate ${
                      settings.squatBarPos === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {exerciseId === 'bench' && (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Preset Presa</span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'narrow', label: 'Stretta' },
                    { id: 'medium', label: 'Media' },
                    { id: 'wide', label: 'Larga' },
                  ] as { id: BenchGrip; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() =>
                      onSettingsChange({
                        ...settings,
                        benchGrip: opt.id,
                        benchGripWidthCm: presetToGripWidthCm('bench', opt.id, anthro),
                      })
                    }
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      settings.benchGrip === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Arco Toracico</span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'flat', label: 'Basso' },
                    { id: 'moderate', label: 'Medio' },
                    { id: 'high', label: 'Pronunciato' },
                  ] as { id: BenchArch; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSettingsChange({ ...settings, benchArch: opt.id })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      settings.benchArch === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Board sul Petto</span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { val: 0, label: 'Al Petto' },
                  { val: 4, label: 'Board 4 cm' },
                  { val: 8, label: 'Board 8 cm' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => onSettingsChange({ ...settings, benchBoardCm: opt.val })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      settings.benchBoardCm === opt.val
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {exerciseId === 'deadlift' && (
          <>
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Stile di Tirata</span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'conventional', label: 'Regular (Classico)' },
                    { id: 'sumo', label: 'Stile Sumo' },
                  ] as { id: DeadliftStyle; label: string }[]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => onSettingsChange({ ...settings, deadliftStyle: opt.id })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      settings.deadliftStyle === opt.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-slate-500">Altezza di Partenza</span>
              <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
                {[
                  { val: 18, label: 'Deficit 18' },
                  { val: 22.5, label: 'Regol. 22,5' },
                  { val: 30, label: 'Blocchi 30' },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => onSettingsChange({ ...settings, deadliftPlateRadiusCm: opt.val })}
                    className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      settings.deadliftPlateRadiusCm === opt.val
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}

        {exerciseId === 'ohp' && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-slate-500">Preset Presa</span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'narrow', label: 'Stretta' },
                  { id: 'medium', label: 'Spalle' },
                  { id: 'wide', label: 'Larga' },
                ] as { id: BenchGrip; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onSettingsChange({
                      ...settings,
                      ohpGrip: opt.id,
                      ohpGripWidthCm: presetToGripWidthCm('ohp', opt.id, anthro),
                    })
                  }
                  className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    settings.ohpGrip === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {exerciseId === 'pullup' && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-slate-500">Preset Presa Sbarra</span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'narrow', label: 'Stretta' },
                  { id: 'shoulder', label: 'Media' },
                  { id: 'wide', label: 'Larga' },
                ] as { id: PullupGrip; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() =>
                    onSettingsChange({
                      ...settings,
                      pullupGrip: opt.id,
                      pullupGripWidthCm: presetToGripWidthCm('pullup', opt.id, anthro),
                    })
                  }
                  className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    settings.pullupGrip === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
        {exerciseId === 'crunch' && (
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-slate-500">Posizione Braccia (Leva Toracica)</span>
            <div className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg">
              {(
                [
                  { id: 'chest', label: 'Petto' },
                  { id: 'head', label: 'Nuca' },
                  { id: 'overhead', label: 'Sopra Testa' },
                ] as { id: CrunchArmPosition; label: string }[]
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onSettingsChange({ ...settings, crunchArmPos: opt.id })}
                  className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    (settings.crunchArmPos ?? 'chest') === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        )}
      </SetupAccordion>

      {/* Group 2: Full-Width Precision Geometry & Load Sliders */}
      <SetupAccordion
        title="Geometria & Carico"
        summary={geometrySummary}
        expanded={openGroups.geometry}
        onToggle={() => toggleGroup('geometry')}
      >

        {exerciseId === 'pullup' ? (
          <PrecisionSlider
            id="pullup-load"
            label="Zavorra Cintura"
            valueLabel={`+${settings.pullupAddedKg} kg`}
            min={0}
            max={60}
            step={2.5}
            value={settings.pullupAddedKg}
            minCaption="Corpo libero"
            maxCaption="+60 kg"
            onChange={(v) => onSettingsChange({ ...settings, pullupAddedKg: v })}
          />
        ) : exerciseId === 'crunch' ? (
          <PrecisionSlider
            id="crunch-load"
            label="Sovraccarico (Disco)"
            valueLabel={
              (settings.crunchAddedKg ?? 0) > 0 ? `+${settings.crunchAddedKg} kg` : 'Corpo libero'
            }
            min={0}
            max={25}
            step={2.5}
            value={settings.crunchAddedKg ?? 0}
            minCaption="Corpo libero"
            maxCaption="+25 kg"
            onChange={(v) => onSettingsChange({ ...settings, crunchAddedKg: v })}
          />
        ) : (
          <PrecisionSlider
            id="barbell-load"
            label="Carico Bilanciere"
            valueLabel={`${settings.barbellLoadKg} kg`}
            min={20}
            max={260}
            step={5}
            value={settings.barbellLoadKg}
            minCaption="20 kg"
            maxCaption="260 kg"
            onChange={(v) => onSettingsChange({ ...settings, barbellLoadKg: v })}
          />
        )}

        {hasGrip && gripInfo && (
          <div className="flex flex-col gap-1">
            <PrecisionSlider
              id="grip-width-slider"
              label={gripCfg.label}
              valueLabel={
                gripInfo.wasConstrained
                  ? `${Math.round(gripInfo.effectiveCm)} cm (eff.)`
                  : `${gripCfg.value} cm`
              }
              valueTone={gripInfo.wasConstrained ? 'text-amber-700' : 'text-slate-900'}
              min={gripCfg.min}
              max={gripCfg.max}
              step={2}
              value={gripCfg.value}
              minCaption={`${gripCfg.min} cm`}
              maxCaption={`${gripCfg.max} cm`}
              onChange={gripCfg.onChange}
            />
            <p
              className={`text-[11px] leading-snug ${
                gripInfo.wasConstrained ? 'text-amber-700' : 'text-slate-500'
              }`}
            >
              {gripInfo.wasConstrained && gripInfo.reason
                ? `Richiesta ${Math.round(gripInfo.requestedCm)} cm → ${gripInfo.reason}.`
                : gripInfo.alignmentHint}
            </p>
          </div>
        )}

        {hasFeet && (
          <PrecisionSlider
            id="stance-width-slider"
            label="Distanza Piedi (Stance)"
            valueLabel={`${stanceCfg.value} cm`}
            min={stanceCfg.min}
            max={stanceCfg.max}
            step={2}
            value={stanceCfg.value}
            minCaption={`${stanceCfg.min} cm`}
            maxCaption={`${stanceCfg.max} cm`}
            onChange={stanceCfg.onChange}
          />
        )}

        {hasFeet && (
          <PrecisionSlider
            id="foot-angle-slider"
            label="Rotazione Punte Piedi"
            valueLabel={footLabel}
            valueTone={settings.footAngleDeg < -4 ? 'text-amber-700' : 'text-slate-900'}
            min={-15}
            max={45}
            step={1}
            value={settings.footAngleDeg}
            minCaption="-15° Intra"
            maxCaption="+45° Extra"
            onChange={(v) => onSettingsChange({ ...settings, footAngleDeg: v })}
          />
        )}
      </SetupAccordion>

      {/* Group 2B: Real Joint Mobility Limits & L/R Bilateral Asymmetries */}
      <SetupAccordion
        title="Vincoli di Mobilità & Asimmetrie"
        summary={mobilitySummary}
        expanded={openGroups.mobility}
        onToggle={() => toggleGroup('mobility')}
      >

        {exerciseId === 'squat' && (
          <>
            <PrecisionSlider
              id="ankle-mob"
              label="Mobilità Caviglia (Dorsiflessione)"
              valueLabel={`${settings.ankleMobilityDeg}°`}
              valueTone={settings.ankleMobilityDeg < 26 ? 'text-amber-700' : 'text-slate-900'}
              min={18}
              max={42}
              step={1}
              value={settings.ankleMobilityDeg}
              minCaption="18° Rigida"
              maxCaption="42° Ampia"
              onChange={(v) => onSettingsChange({ ...settings, ankleMobilityDeg: v })}
            />
            <PrecisionSlider
              id="heel-lift"
              label="Rialzo Tacco (Scarpe WL)"
              valueLabel={`${settings.squatHeelLiftCm.toFixed(1)} cm`}
              min={0}
              max={2.5}
              step={0.5}
              value={settings.squatHeelLiftCm}
              minCaption="0 cm Scalzo"
              maxCaption="2,5 cm"
              onChange={(v) => onSettingsChange({ ...settings, squatHeelLiftCm: v })}
            />
          </>
        )}

        {(exerciseId === 'squat' || exerciseId === 'deadlift') && (
          <PrecisionSlider
            id="hip-mob"
            label="Mobilità Anca (Flessione)"
            valueLabel={`${settings.hipMobilityDeg ?? 125}°`}
            valueTone={(settings.hipMobilityDeg ?? 125) < 110 ? 'text-amber-700' : 'text-slate-900'}
            min={85}
            max={135}
            step={1}
            value={settings.hipMobilityDeg ?? 125}
            minCaption="85° Rigida"
            maxCaption="135° Ampia"
            onChange={(v) => onSettingsChange({ ...settings, hipMobilityDeg: v })}
          />
        )}

        {(exerciseId === 'ohp' || exerciseId === 'bench' || exerciseId === 'pullup') && (
          <PrecisionSlider
            id="shoulder-mob"
            label="Mobilità Spalla Overhead"
            valueLabel={`${settings.shoulderMobilityDeg ?? 180}°`}
            valueTone={
              (settings.shoulderMobilityDeg ?? 180) < 166 ? 'text-amber-700' : 'text-slate-900'
            }
            min={145}
            max={185}
            step={1}
            value={settings.shoulderMobilityDeg ?? 180}
            minCaption="145° Limitata"
            maxCaption="185° Piena"
            onChange={(v) => onSettingsChange({ ...settings, shoulderMobilityDeg: v })}
          />
        )}

        <PrecisionSlider
          id="spine-mob"
          label={
            exerciseId === 'crunch'
              ? 'Mobilità Colonna (Flessione)'
              : exerciseId === 'bench'
              ? 'Mobilità Colonna (Arco Toracico)'
              : 'Mobilità Colonna (Toraco-Lombare)'
          }
          valueLabel={`${settings.spineMobilityDeg ?? 45}°`}
          valueTone={(settings.spineMobilityDeg ?? 45) < 32 ? 'text-amber-700' : 'text-slate-900'}
          min={20}
          max={65}
          step={1}
          value={settings.spineMobilityDeg ?? 45}
          minCaption="20° Rigida"
          maxCaption="65° Ampia"
          onChange={(v) => onSettingsChange({ ...settings, spineMobilityDeg: v })}
        />

        {(exerciseId === 'squat' || exerciseId === 'deadlift') && (
          <PrecisionSlider
            id="ankle-asym"
            label="Asimmetria Caviglia (SX ↔ DX)"
            valueLabel={
              (settings.ankleAsymmetryDeg ?? 0) === 0
                ? 'Simmetrica'
                : (settings.ankleAsymmetryDeg ?? 0) < 0
                ? `SX ${settings.ankleAsymmetryDeg}°`
                : `DX +${settings.ankleAsymmetryDeg}°`
            }
            valueTone={
              Math.abs(settings.ankleAsymmetryDeg ?? 0) >= 4
                ? 'text-amber-700'
                : 'text-slate-900'
            }
            min={-12}
            max={12}
            step={1}
            value={settings.ankleAsymmetryDeg ?? 0}
            minCaption="SX -12°"
            maxCaption="DX +12°"
            onChange={(v) => onSettingsChange({ ...settings, ankleAsymmetryDeg: v })}
          />
        )}

        <PrecisionSlider
          id="unilateral-bias"
          label="Asimmetria Spinta / Carico (SX ↔ DX)"
          valueLabel={
            (settings.unilateralBiasPct ?? 0) === 0
              ? '50 / 50'
              : (settings.unilateralBiasPct ?? 0) < 0
              ? `SX +${Math.abs(settings.unilateralBiasPct ?? 0)}%`
              : `DX +${settings.unilateralBiasPct}%`
          }
          valueTone={
            Math.abs(settings.unilateralBiasPct ?? 0) >= 6
              ? 'text-amber-700'
              : 'text-slate-900'
          }
          min={-25}
          max={25}
          step={1}
          value={settings.unilateralBiasPct ?? 0}
          minCaption="SX Dominante"
          maxCaption="DX Dominante"
          onChange={(v) => onSettingsChange({ ...settings, unilateralBiasPct: v })}
        />
      </SetupAccordion>

      {/* Group 3: Technical Fault Simulator (Combinable by Pattern) */}
      <SetupAccordion
        title={
          <>
            {activeFaults.length === 0 ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" aria-hidden="true" />
            )}
            <span>Simulatore Errori (Combinabili)</span>
          </>
        }
        summary={faultSummary}
        expanded={openGroups.fault}
        onToggle={() => toggleGroup('fault')}
      >
        <div className="flex flex-col gap-2.5">
          {(() => {
            const resetOpt = faultOptions.find((o) => o.id === 'none');
            const categoryOrder: FaultCategory[] = ['limbs', 'spine', 'balance', 'rom'];
            const renderFaultBtn = (opt: (typeof faultOptions)[number], isReset: boolean) => {
              const isActive = isReset
                ? activeFaults.length === 0
                : activeFaults.includes(opt.id);
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    const nextSettings = isReset
                      ? withAppliedTechnicalFaults(settings, [])
                      : withToggledTechnicalFault(settings, opt.id);
                    onSettingsChange(nextSettings);
                    if (
                      getActiveFaults(nextSettings).length === 0 &&
                      activeGhostId === 'clean-form'
                    ) {
                      onSelectGhost('none');
                    }
                  }}
                  className={`py-1.5 px-2.5 text-xs font-medium rounded-md border transition-colors whitespace-nowrap truncate ${
                    isReset ? 'w-full' : ''
                  } ${
                    isActive
                      ? isReset
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-red-600 text-white border-red-600'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              );
            };
            return (
              <>
                {resetOpt && renderFaultBtn(resetOpt, true)}
                {categoryOrder.map((cat) => {
                  const catOpts = faultOptions.filter((o) => o.id !== 'none' && o.category === cat);
                  if (catOpts.length === 0) return null;
                  return (
                    <div key={cat} className="flex flex-col gap-1">
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        {FAULT_CATEGORY_LABELS[cat]}
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        {catOpts.map((opt) => renderFaultBtn(opt, false))}
                      </div>
                    </div>
                  );
                })}
              </>
            );
          })()}
          {activeFaultObjs.length > 0 && (
            <div className="text-[11px] text-slate-600 bg-red-50/60 border border-red-200/80 rounded-md px-2.5 py-2 space-y-1">
              {activeFaultObjs.map((f) => (
                <p key={f.id}>
                  <span className="font-semibold text-red-900">{f.shortLabel}:</span>{' '}
                  {f.mechanicalNote}
                </p>
              ))}
            </div>
          )}
        </div>
      </SetupAccordion>

      {/* Group 4: Ghost Comparison Overlay */}
      <SetupAccordion
        title={
          <>
            <Layers className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
            <span>Confronto Fantasma (Overlay)</span>
          </>
        }
        summary={ghostSummary}
        expanded={openGroups.ghost}
        onToggle={() => toggleGroup('ghost')}
      >
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => onSelectGhost('none')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
              activeGhostId === 'none'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-600 border-slate-200 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            Disattivo
          </button>
          {ghostOptions.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onSelectGhost(opt.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                activeGhostId === opt.id
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-white text-slate-600 border-slate-200 hover:border-amber-300 hover:text-slate-900'
              }`}
            >
              vs {opt.label}
            </button>
          ))}
        </div>
      </SetupAccordion>
    </div>
  );
});
