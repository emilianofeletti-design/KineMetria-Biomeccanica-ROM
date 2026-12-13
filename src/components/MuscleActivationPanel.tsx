import React, { useMemo, useState } from 'react';
import { Flame } from 'lucide-react';
import { MuscleInfo } from '../biomechanics/muscles';

type MuscleFilter = 'all' | 'primary' | 'secondary';

interface MuscleActivationPanelProps {
  muscles: MuscleInfo[];
  exerciseName: string;
  phaseLabel: string;
  highlightedMuscleId: string | null;
  onHighlightMuscle: (id: string | null) => void;
}

export const MuscleActivationPanel: React.FC<MuscleActivationPanelProps> = ({
  muscles,
  exerciseName,
  phaseLabel,
  highlightedMuscleId,
  onHighlightMuscle,
}) => {
  const [filter, setFilter] = useState<MuscleFilter>('all');

  const { primaryCount, secondaryCount, visibleMuscles } = useMemo(() => {
    const sorted = [...muscles].sort((a, b) => b.activation - a.activation);
    const prim = sorted.filter((m) => m.category === 'primary');
    const sec = sorted.filter((m) => m.category === 'secondary');
    const list =
      filter === 'primary' ? prim : filter === 'secondary' ? sec : sorted;
    return {
      primaryCount: prim.length,
      secondaryCount: sec.length,
      visibleMuscles: list,
    };
  }, [muscles, filter]);

  const filterTabs: Array<{ id: MuscleFilter; label: string; count: number }> = [
    { id: 'all', label: 'Tutti', count: muscles.length },
    { id: 'primary', label: 'Principali', count: primaryCount },
    { id: 'secondary', label: 'Secondari & Stabilizzatori', count: secondaryCount },
  ];

  return (
    <section
      aria-label="Attivazione Muscolare Live"
      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Flame className="w-3.5 h-3.5 text-orange-600" aria-hidden="true" />
            <span className="font-medium text-slate-900">Mappa Attivazione Muscolare Live</span>
            <span aria-hidden="true">·</span>
            <span>{exerciseName}</span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            {phaseLabel} — Passa il cursore o clicca un muscolo (principale o profondo) per evidenziarlo in 3D.
          </p>
        </div>

        {/* Heat Scale Legend */}
        <div className="flex items-center gap-2 text-[11px] text-slate-500 shrink-0">
          <span>Riposo</span>
          <div
            className="w-28 h-2 rounded-full"
            style={{
              background:
                'linear-gradient(90deg, #8D6A62 0%, #D89A28 32%, #F97316 58%, #DC2626 82%, #FF143C 100%)',
            }}
            aria-hidden="true"
          />
          <span className="font-medium text-red-700">Picco</span>
        </div>
      </div>

      {/* Category Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
        <div
          role="tablist"
          aria-label="Filtra muscoli per categoria"
          className="inline-flex items-center bg-slate-100 rounded-lg p-0.5 gap-0.5"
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
                className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap transition-colors flex items-center gap-1.5 ${
                  active
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded ${
                    active ? 'bg-slate-100 text-slate-700' : 'text-slate-400'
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
            className="text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap underline underline-offset-2"
          >
            Mostra tutti in 3D
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {visibleMuscles.map((m) => {
          const isHighlighted = highlightedMuscleId === m.id;
          const isSecondary = m.category === 'secondary';
          return (
            <button
              key={m.id}
              type="button"
              onMouseEnter={() => onHighlightMuscle(m.id)}
              onMouseLeave={() => onHighlightMuscle(null)}
              onClick={() => onHighlightMuscle(isHighlighted ? null : m.id)}
              className={`text-left rounded-lg border px-3.5 py-2.5 transition-all flex flex-col gap-1.5 ${
                isHighlighted
                  ? 'bg-slate-50 border-slate-900 ring-1 ring-slate-900/15'
                  : 'bg-white border-slate-200/80 hover:border-slate-300 hover:bg-slate-50/60'
              }`}
            >
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {m.name}
                    </span>
                    {isSecondary && (
                      <span className="text-[10px] font-medium text-slate-500 bg-slate-100 px-1.5 py-0.5 rounded whitespace-nowrap shrink-0">
                        Secondario
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {m.roleLabel} · <span className="italic">{m.latinName}</span>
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
                  className="h-full rounded-full transition-all duration-100"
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
    </section>
  );
};
