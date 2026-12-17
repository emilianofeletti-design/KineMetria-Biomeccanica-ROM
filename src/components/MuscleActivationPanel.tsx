import React, { useMemo, useState } from 'react';
import { Flame, Info } from 'lucide-react';
import {
  INACTIVE_ACTIVATION_THRESHOLD,
  MUSCLE_ROLE_PALETTE,
  MuscleInfo,
  MuscleVisualRole,
  formatForceN,
  formatTorqueNm,
  formatWorkJ,
} from '../biomechanics/muscles';
import { ExpandableCard } from './ExpandableCard';

type MuscleFilter = 'all' | MuscleVisualRole;
type WorkDisplayMode = 'live' | 'rep';

interface MuscleActivationPanelProps {
  muscles: MuscleInfo[];
  exerciseName: string;
  phaseLabel: string;
  highlightedMuscleId: string | null;
  onHighlightMuscle: (id: string | null) => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  compactColumn?: boolean;
}

const ROLE_SCALES: Array<{
  id: MuscleVisualRole;
  label: string;
  gradient: string;
  textTone: string;
}> = [
  {
    id: 'prime',
    label: MUSCLE_ROLE_PALETTE.prime.label,
    gradient: MUSCLE_ROLE_PALETTE.prime.gradientCss,
    textTone: 'text-red-800',
  },
  {
    id: 'synergist',
    label: MUSCLE_ROLE_PALETTE.synergist.label,
    gradient: MUSCLE_ROLE_PALETTE.synergist.gradientCss,
    textTone: 'text-amber-800',
  },
  {
    id: 'stabilizer',
    label: MUSCLE_ROLE_PALETTE.stabilizer.label,
    gradient: MUSCLE_ROLE_PALETTE.stabilizer.gradientCss,
    textTone: 'text-sky-800',
  },
  {
    id: 'inactive',
    label: MUSCLE_ROLE_PALETTE.inactive.label,
    gradient: MUSCLE_ROLE_PALETTE.inactive.gradientCss,
    textTone: 'text-stone-600',
  },
];

export const MuscleActivationPanel: React.FC<MuscleActivationPanelProps> = React.memo(({
  muscles,
  exerciseName,
  phaseLabel,
  highlightedMuscleId,
  onHighlightMuscle,
  expanded: controlledExpanded,
  onToggleExpand,
  compactColumn = false,
}) => {
  const [filter, setFilter] = useState<MuscleFilter>('all');
  const [workMode, setWorkMode] = useState<WorkDisplayMode>('live');
  const [internalExpanded, setInternalExpanded] = useState(true);
  const expanded = controlledExpanded ?? internalExpanded;
  const handleToggle = onToggleExpand ?? (() => setInternalExpanded((v) => !v));

  const {
    counts,
    visibleMuscles,
    topSummary,
    liveTotalWorkJ,
    repTotalWorkJ,
    workPhase,
    isLiveManual,
    inspectedMuscle,
  } = useMemo(() => {
    const sorted = [...muscles].sort((a, b) => b.activation - a.activation);
    const countMap: Record<MuscleVisualRole, number> = {
      prime: 0,
      synergist: 0,
      stabilizer: 0,
      inactive: 0,
    };
    let liveSum = 0;
    let repSum = 0;
    let manualFlag = false;
    let phase: MuscleInfo['workPhase'] = 'concentric';
    for (const m of sorted) {
      countMap[m.visualRole] += 1;
      liveSum += m.workJ;
      repSum += m.repWorkJ;
      if (m.isLiveManualWork) manualFlag = true;
      phase = m.workPhase;
    }
    const list = filter === 'all' ? sorted : sorted.filter((m) => m.visualRole === filter);
    const showLive = manualFlag || workMode === 'live';
    const topStr = sorted
      .slice(0, 3)
      .map((m) => {
        const j = showLive ? m.workJ : m.repWorkJ;
        return `${m.name} ${formatTorqueNm(m.torqueNm)} · ${formatWorkJ(j, showLive && !manualFlag)}`;
      })
      .join(' · ');

    const inspected =
      (highlightedMuscleId ? sorted.find((m) => m.id === highlightedMuscleId) : null) ??
      list[0] ??
      sorted[0] ??
      null;

    return {
      counts: countMap,
      visibleMuscles: list,
      topSummary: topStr,
      liveTotalWorkJ: liveSum,
      repTotalWorkJ: repSum,
      workPhase: phase,
      isLiveManual: manualFlag,
      inspectedMuscle: inspected,
    };
  }, [muscles, filter, workMode, highlightedMuscleId]);

  const effectiveLiveMode = isLiveManual || workMode === 'live';

  const subtitleText = useMemo(() => {
    if (isLiveManual) {
      return `${phaseLabel} · N·m = coppia muscolo (Line of Pull + leva interna) · J = posa manuale (${formatWorkJ(liveTotalWorkJ)} tot.)`;
    }
    if (workMode === 'live') {
      const phaseDesc =
        workPhase === 'eccentric'
          ? `Eccentrica: ${formatWorkJ(liveTotalWorkJ, true)} / ${formatWorkJ(repTotalWorkJ)} rip`
          : `Concentrica: ${formatWorkJ(liveTotalWorkJ, true)} / ${formatWorkJ(repTotalWorkJ)} rip`;
      return `${phaseLabel} · ${phaseDesc} · N·m = coppia muscolo istantanea (LoP + braccio interno)`;
    }
    return `${phaseLabel} · Totale ripetizione concentrica (${formatWorkJ(repTotalWorkJ)}) · N·m = coppia muscolo istantanea (LoP + braccio interno)`;
  }, [isLiveManual, workMode, workPhase, liveTotalWorkJ, repTotalWorkJ, phaseLabel]);

  const filterTabs: Array<{ id: MuscleFilter; label: string; count: number; dotColor?: string }> = [
    { id: 'all', label: 'Tutti', count: muscles.length },
    { id: 'prime', label: 'Protagonisti', count: counts.prime, dotColor: MUSCLE_ROLE_PALETTE.prime.dotHex },
    { id: 'synergist', label: 'Sinergici', count: counts.synergist, dotColor: MUSCLE_ROLE_PALETTE.synergist.dotHex },
    { id: 'stabilizer', label: 'Stabilizzatori', count: counts.stabilizer, dotColor: MUSCLE_ROLE_PALETTE.stabilizer.dotHex },
    { id: 'inactive', label: 'Inattivi', count: counts.inactive, dotColor: MUSCLE_ROLE_PALETTE.inactive.dotHex },
  ];

  return (
    <ExpandableCard
      id="attivazione-muscolare"
      icon={<Flame className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />}
      title={`Attivazione Muscolare Live · ${exerciseName}`}
      subtitle={subtitleText}
      summary={topSummary}
      expanded={expanded}
      onToggle={handleToggle}
      compact={compactColumn}
    >
      <div
        className={`flex flex-wrap items-center justify-between gap-2 ${
          compactColumn ? 'pb-2.5' : 'pb-3'
        } border-b border-slate-100`}
      >
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="tablist"
            aria-label="Filtra muscoli per ruolo"
            className="flex flex-wrap items-center bg-slate-100 rounded-lg p-0.5 gap-0.5"
          >
            {filterTabs.map((tab) => {
              const active = filter === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setFilter(tab.id)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.dotColor && (
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: tab.dotColor }}
                      aria-hidden="true"
                    />
                  )}
                  <span>{tab.label}</span>
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      active ? 'text-slate-700' : 'text-slate-400'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>

          {!isLiveManual && (
            <div
              role="group"
              aria-label="Modalità calcolo Joule"
              className="flex items-center bg-slate-100 rounded-lg p-0.5 gap-0.5"
            >
              <button
                type="button"
                aria-pressed={workMode === 'live'}
                onClick={() => setWorkMode('live')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  workMode === 'live'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                J Live
              </button>
              <button
                type="button"
                aria-pressed={workMode === 'rep'}
                onClick={() => setWorkMode('rep')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  workMode === 'rep'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Totale Rip
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[11px]">
          {ROLE_SCALES.map((scale) => (
            <div key={scale.id} className="flex items-center gap-1.5">
              <span
                className="inline-block w-4 h-1.5 rounded-full shrink-0"
                style={{ background: scale.gradient }}
                aria-hidden="true"
              />
              <span className={`font-medium ${scale.textTone}`}>{scale.label}</span>
            </div>
          ))}
          {highlightedMuscleId && (
            <button
              type="button"
              onClick={() => onHighlightMuscle(null)}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap hover:underline underline-offset-2 ml-1"
            >
              Mostra tutti in 3D
            </button>
          )}
        </div>
      </div>

      {/* Clean Interactive Muscle Grid (zero-pill metadata, role color-coded bars + Joules) */}
      {visibleMuscles.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500">
          Nessun muscolo in questa categoria nella fase corrente ({phaseLabel}).
        </div>
      ) : (
        <div
          className={
            compactColumn
              ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 2xl:grid-cols-2 gap-1.5'
              : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2'
          }
        >
          {visibleMuscles.map((m) => {
            const isHighlighted = highlightedMuscleId === m.id;
            const isInactive = m.visualRole === 'inactive';
            const shownWorkJ = effectiveLiveMode ? m.workJ : m.repWorkJ;
            const showIsoTag = m.isIsometric && m.activation >= INACTIVE_ACTIVATION_THRESHOLD;
            return (
              <button
                key={m.id}
                type="button"
                onMouseEnter={() => onHighlightMuscle(m.id)}
                onMouseLeave={() => onHighlightMuscle(null)}
                onClick={() => onHighlightMuscle(isHighlighted ? null : m.id)}
                aria-pressed={isHighlighted}
                title={`${m.name} (${m.latinName}) — Coppia muscolo: ${formatTorqueNm(m.torqueNm)}${
                  m.jointTorqueNm > m.torqueNm * 1.05 ? ` su ${formatTorqueNm(m.jointTorqueNm)} art.` : ''
                } (${m.intensityPercent}%) · Braccio interno r=${m.internalMomentArmCm.toFixed(1)} cm · Line of pull: ${m.lineOfPullPct}% · Tensione stimata: ${formatForceN(m.muscleForceN)} · ${
                  m.isIsometric ? 'Tenuta isometrica (Δθ ≈ 0°)' : `Escursione articolare: ${m.romDeg}°`
                } · Lavoro: ${formatWorkJ(shownWorkJ, effectiveLiveMode && !isLiveManual)} (${m.workSharePct}% del totale)`}
                className={`text-left rounded-lg border transition-colors flex flex-col ${
                  compactColumn ? 'px-2.5 py-2 gap-1.5' : 'px-3.5 py-2.5 gap-2'
                } ${
                  isHighlighted
                    ? 'bg-slate-50 border-slate-900'
                    : isInactive
                    ? 'bg-slate-50/40 border-slate-200/70 hover:border-slate-300'
                    : 'bg-white border-slate-200/80 hover:border-slate-300 hover:bg-slate-50/50'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: m.color }}
                        aria-hidden="true"
                      />
                      <span
                        className={`text-xs font-semibold truncate ${
                          isInactive ? 'text-slate-600' : 'text-slate-900'
                        }`}
                      >
                        {m.name}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      <span>{m.roleLabel}</span>
                      {showIsoTag && <span className="text-slate-500"> · Isom.</span>}
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono tabular-nums text-slate-400">
                        LoP {m.lineOfPullPct}%
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-col items-end shrink-0 leading-tight">
                    <span
                      className="text-sm font-mono font-bold tabular-nums"
                      style={{ color: m.visualRole === 'inactive' ? '#78716C' : m.strokeColor }}
                    >
                      {m.intensityPercent}%
                    </span>
                    <span
                      className={`text-[11px] font-mono font-medium tabular-nums mt-0.5 ${
                        shownWorkJ < -0.05 ? 'text-amber-700' : 'text-slate-600'
                      }`}
                    >
                      {formatTorqueNm(m.torqueNm)}
                      <span className="text-slate-400 font-normal"> · </span>
                      {formatWorkJ(shownWorkJ, effectiveLiveMode && !isLiveManual)}
                    </span>
                  </div>
                </div>

                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${m.intensityPercent}%`,
                      backgroundColor: m.color,
                    }}
                  />
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Scientific Formula Breakdown Inspector + Methodology Note */}
      {inspectedMuscle && (
        <div
          className={`${
            compactColumn ? 'mt-2 pt-2.5' : 'mt-3 pt-3'
          } border-t border-slate-100 flex flex-col gap-1.5 text-[11px]`}
        >
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-slate-700">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-semibold text-slate-900">{inspectedMuscle.name}:</span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {formatTorqueNm(inspectedMuscle.torqueNm)}
              </span>
              {inspectedMuscle.jointTorqueNm > inspectedMuscle.torqueNm * 1.05 && (
                <span className="font-mono tabular-nums text-slate-500">
                  (su {formatTorqueNm(inspectedMuscle.jointTorqueNm)} art.)
                </span>
              )}
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono tabular-nums text-slate-700">
                r={inspectedMuscle.internalMomentArmCm.toFixed(1)} cm · LoP {inspectedMuscle.lineOfPullPct}%
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono tabular-nums text-slate-800">
                F={formatForceN(inspectedMuscle.muscleForceN)}
              </span>
              <span aria-hidden="true" className="text-slate-400">×</span>
              <span className="font-mono tabular-nums text-slate-800">
                {inspectedMuscle.isIsometric
                  ? 'Isom. (Δθ ≈ 0°)'
                  : `${inspectedMuscle.romDeg}°`}
              </span>
              <span aria-hidden="true" className="text-slate-400">=</span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">
                {formatWorkJ(
                  effectiveLiveMode ? inspectedMuscle.workJ : inspectedMuscle.repWorkJ,
                  effectiveLiveMode && !isLiveManual
                )}
              </span>
              {!isLiveManual && workMode === 'live' && (
                <span className="font-mono tabular-nums text-slate-500">
                  ({formatWorkJ(inspectedMuscle.repWorkJ)}/rip · {inspectedMuscle.workSharePct}%)
                </span>
              )}
            </div>
            {inspectedMuscle.mechanicalFactorNote && (
              <span className="text-slate-500">{inspectedMuscle.mechanicalFactorNote}</span>
            )}
          </div>
          <div className="flex items-start gap-1.5 text-slate-400 leading-relaxed">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Modello segmentale di Winter (2009), <strong className="font-medium text-slate-500">Line of Pull 3D</strong> e bracci interni r_int(θ): i N·m mostrano la coppia istantanea del singolo muscolo (tensione F = τ / r_int in Newton), mentre i Joule integrano il lavoro meccanico netto lungo l’escursione (W = ∫ τ_m·dθ; + concentrica, − eccentrica).
            </span>
          </div>
        </div>
      )}
    </ExpandableCard>
  );
});
