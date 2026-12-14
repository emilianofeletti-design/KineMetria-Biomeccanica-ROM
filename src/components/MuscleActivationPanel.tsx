import React, { useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { MuscleInfo, MuscleVisualRole } from '../biomechanics/muscles';

type MuscleFilter = 'all' | MuscleVisualRole;

interface MuscleActivationPanelProps {
  muscles: MuscleInfo[];
  exerciseName: string;
  phaseLabel: string;
  highlightedMuscleId: string | null;
  onHighlightMuscle: (id: string | null) => void;
}

const ROLE_SCALES: Array<{
  id: MuscleVisualRole;
  label: string;
  gradient: string;
  textTone: string;
}> = [
  {
    id: 'prime',
    label: 'Protagonisti',
    gradient: 'linear-gradient(90deg, #D63A3A 0%, #FF1438 100%)',
    textTone: 'text-red-700',
  },
  {
    id: 'synergist',
    label: 'Sinergici',
    gradient: 'linear-gradient(90deg, #D9941C 0%, #EA580C 100%)',
    textTone: 'text-amber-700',
  },
  {
    id: 'stabilizer',
    label: 'Stabilizzatori',
    gradient: 'linear-gradient(90deg, #148898 0%, #0EA5E9 100%)',
    textTone: 'text-sky-700',
  },
  {
    id: 'inactive',
    label: 'Inattivi (<18%)',
    gradient: 'linear-gradient(90deg, #766C6A 0%, #8C807D 100%)',
    textTone: 'text-stone-600',
  },
];

export const MuscleActivationPanel: React.FC<MuscleActivationPanelProps> = ({
  muscles,
  exerciseName,
  phaseLabel,
  highlightedMuscleId,
  onHighlightMuscle,
}) => {
  const [filter, setFilter] = useState<MuscleFilter>('all');

  const { counts, visibleMuscles } = useMemo(() => {
    const sorted = [...muscles].sort((a, b) => b.activation - a.activation);
    const countMap: Record<MuscleVisualRole, number> = {
      prime: 0,
      synergist: 0,
      stabilizer: 0,
      inactive: 0,
    };
    for (const m of sorted) {
      countMap[m.visualRole] += 1;
    }
    const list = filter === 'all' ? sorted : sorted.filter((m) => m.visualRole === filter);
    return {
      counts: countMap,
      visibleMuscles: list,
    };
  }, [muscles, filter]);

  const filterTabs: Array<{ id: MuscleFilter; label: string; count: number; dotColor?: string }> = [
    { id: 'all', label: 'Tutti', count: muscles.length },
    { id: 'prime', label: 'Protagonisti', count: counts.prime, dotColor: '#DC2626' },
    { id: 'synergist', label: 'Sinergici', count: counts.synergist, dotColor: '#F57612' },
    { id: 'stabilizer', label: 'Stabilizzatori', count: counts.stabilizer, dotColor: '#0284C7' },
    { id: 'inactive', label: 'Inattivi', count: counts.inactive, dotColor: '#78716C' },
  ];

  return (
    <section
      aria-label="Attivazione Muscolare Live"
      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4"
    >
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Flame className="w-3.5 h-3.5 text-red-600" aria-hidden="true" />
            <span className="font-semibold text-slate-900">Attivazione Muscolare Live</span>
            <span aria-hidden="true">·</span>
            <span>{exerciseName}</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {phaseLabel} · Colore e illuminazione 3D indicano il ruolo biomeccanico; seleziona un muscolo per isolarlo.
          </p>
        </div>

        {/* 4-Scale Role Color & Illumination Legend */}
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11px] shrink-0">
          {ROLE_SCALES.map((scale) => (
            <div key={scale.id} className="flex items-center gap-1.5">
              <span
                className="inline-block w-5 h-2 rounded-full shrink-0"
                style={{ background: scale.gradient }}
                aria-hidden="true"
              />
              <span className={`font-medium ${scale.textTone}`}>{scale.label}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Role Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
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

        {highlightedMuscleId && (
          <button
            type="button"
            onClick={() => onHighlightMuscle(null)}
            className="text-xs font-medium text-blue-600 hover:text-blue-700 whitespace-nowrap hover:underline underline-offset-2"
          >
            Mostra tutti in 3D
          </button>
        )}
      </div>

      {/* Clean Interactive Muscle Grid (zero-pill metadata, role color-coded bars) */}
      {visibleMuscles.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500">
          Nessun muscolo in questa categoria nella fase corrente ({phaseLabel}).
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {visibleMuscles.map((m) => {
            const isHighlighted = highlightedMuscleId === m.id;
            const isInactive = m.visualRole === 'inactive';
            return (
              <button
                key={m.id}
                type="button"
                onMouseEnter={() => onHighlightMuscle(m.id)}
                onMouseLeave={() => onHighlightMuscle(null)}
                onClick={() => onHighlightMuscle(isHighlighted ? null : m.id)}
                aria-pressed={isHighlighted}
                className={`text-left rounded-lg border px-3.5 py-2.5 transition-colors flex flex-col gap-2 ${
                  isHighlighted
                    ? 'bg-slate-50 border-slate-900'
                    : isInactive
                    ? 'bg-slate-50/40 border-slate-200/70 hover:border-slate-300'
                    : 'bg-white border-slate-200/80 hover:border-slate-300 hover:bg-slate-50/50'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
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
                      <span aria-hidden="true"> · </span>
                      <span className="italic text-slate-400">{m.latinName}</span>
                    </div>
                  </div>
                  <span
                    className="text-sm font-mono font-bold tabular-nums shrink-0"
                    style={{ color: m.color }}
                  >
                    {m.intensityPercent}%
                  </span>
                </div>

                <div className="w-full h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-150"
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
    </section>
  );
};
