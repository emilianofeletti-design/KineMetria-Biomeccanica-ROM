import React from 'react';
import { Flame } from 'lucide-react';
import { MuscleInfo } from '../biomechanics/muscles';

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
  const sorted = [...muscles].sort((a, b) => b.activation - a.activation);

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
            {phaseLabel} — Passa il cursore o clicca un muscolo per evidenziarlo sul manichino.
          </p>
        </div>

        {/* Heat Scale Legend */}
        <div className="flex items-center gap-2 text-[11px] text-slate-500 shrink-0">
          <span>Riposo</span>
          <div
            className="w-32 h-2 rounded-full"
            style={{
              background:
                'linear-gradient(90deg, #8D6A62 0%, #D89A28 32%, #F97316 58%, #DC2626 82%, #FF143C 100%)',
            }}
            aria-hidden="true"
          />
          <span className="font-medium text-red-700">Picco</span>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {sorted.map((m) => {
          const isHighlighted = highlightedMuscleId === m.id;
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
                  <div className="text-xs font-semibold text-slate-900 truncate">{m.name}</div>
                  <div className="text-[11px] text-slate-500 truncate">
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
