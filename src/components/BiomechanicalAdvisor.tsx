import React from 'react';
import { ArrowUpRight, CheckCircle2, Compass, Scale } from 'lucide-react';
import {
  BiomechanicalProfile,
  ExerciseId,
  ExerciseSettings,
} from '../biomechanics/types';

interface BiomechanicalAdvisorProps {
  profile: BiomechanicalProfile;
  onApplyRecommendation: (exerciseId: ExerciseId, patch: Partial<ExerciseSettings>) => void;
}

export const BiomechanicalAdvisor: React.FC<BiomechanicalAdvisorProps> = ({
  profile,
  onApplyRecommendation,
}) => {
  // Position on the Quad (-100) <-> Hip (+100) spectrum bar [0..100%]
  const markerPercent = Math.max(4, Math.min(96, (profile.dominanceScore + 100) / 2));

  const dominanceTone =
    profile.dominance === 'hip'
      ? 'text-emerald-700'
      : profile.dominance === 'quad'
      ? 'text-blue-700'
      : 'text-slate-900';

  return (
    <section
      id="consigli-biomeccanici"
      aria-label="Consigli Biomeccanici Personalizzati"
      className="flex flex-col gap-5"
    >
      {/* Top Diagnostic Banner: Hip Dominant vs Quad Dominant */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-5">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
          <div className="max-w-3xl">
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <Compass className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />
              <span>Profilazione Antropometrica</span>
              <span aria-hidden="true">·</span>
              <span>Analisi Bracci di Leva & Dominanza</span>
            </div>
            <h2 className={`text-lg font-bold tracking-tight mt-1 ${dominanceTone}`}>
              {profile.dominanceLabel}
            </h2>
            <p className="text-sm text-slate-600 leading-relaxed mt-1.5">
              {profile.dominanceSummary}
            </p>
          </div>

          {/* Hairline-Divided Quantitative Ratios Strip (no nested cards) */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-t sm:border-t-0 sm:border-l border-slate-200 pt-3 sm:pt-0 sm:pl-5 shrink-0">
            <div className="py-1 sm:py-0 sm:pr-4">
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Leva Anca (Squat)</div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {profile.indices.squatHipMomentArmCm.toFixed(1)}
                <span className="text-[11px] font-normal text-slate-400 ml-1">cm</span>
              </div>
            </div>
            <div className="py-1 sm:py-0 sm:px-4">
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Leva Ginocchio</div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {profile.indices.squatKneeMomentArmCm.toFixed(1)}
                <span className="text-[11px] font-normal text-slate-400 ml-1">cm</span>
              </div>
            </div>
            <div className="py-1 sm:py-0 sm:px-4">
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Femore / Busto</div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {profile.indices.femurTorsoRatio.toFixed(2)}
              </div>
            </div>
            <div className="py-1 sm:py-0 sm:pl-4">
              <div className="text-[11px] text-slate-500 whitespace-nowrap">Tibia / Femore</div>
              <div className="text-base font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                {profile.indices.tibiaFemurRatio.toFixed(2)}
              </div>
            </div>
          </div>
        </div>

        {/* Continuous Quad <-> Balanced <-> Hip Dominance Scale */}
        <div className="pt-2 border-t border-slate-100">
          <div className="flex items-center justify-between text-xs font-medium text-slate-600 mb-2">
            <span className={profile.dominance === 'quad' ? 'text-blue-700 font-semibold' : ''}>
              Quad Dominant
            </span>
            <span className="inline-flex items-center gap-1 text-slate-500">
              <Scale className="w-3.5 h-3.5" aria-hidden="true" />
              Bilanciato
            </span>
            <span className={profile.dominance === 'hip' ? 'text-emerald-700 font-semibold' : ''}>
              Hip Dominant
            </span>
          </div>

          <div className="relative h-2.5 rounded-full bg-gradient-to-r from-blue-200 via-slate-200 to-emerald-200">
            <div
              className="absolute top-0 bottom-0 left-1/2 w-px bg-slate-400/70"
              aria-hidden="true"
            />
            <div
              className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-slate-900 border-2 border-white shadow-sm transition-all duration-200"
              style={{ left: `${markerPercent}%` }}
              role="img"
              aria-label={`Indice di dominanza: ${profile.dominanceLabel}`}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mt-1.5">
            <span>Busto verticale · Flessione ginocchio</span>
            <span>
              Indice: {profile.dominanceScore > 0 ? `+${profile.dominanceScore}` : profile.dominanceScore}
            </span>
            <span>Inclinazione busto · Catena posteriore</span>
          </div>
        </div>
      </div>

      {/* Personalized Recommendations Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {profile.recommendations.map((rec) => (
          <article
            key={rec.id}
            className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-xs text-slate-500">{rec.category}</div>
                <h3 className="text-base font-semibold text-slate-900 mt-0.5">
                  {rec.recommendedTitle}
                </h3>
                <div className="text-xs text-slate-500 mt-0.5">{rec.alternativeTitle}</div>
              </div>

              <button
                type="button"
                onClick={() => onApplyRecommendation(rec.exerciseId, rec.applySettings)}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                Simula
                <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">{rec.rationale}</p>

            {/* Hairline-Divided Side-by-Side Comparison (zero nested cards) */}
            <div className="grid grid-cols-2 divide-x divide-slate-200/80 py-2.5 border-y border-slate-100">
              {rec.metricsComparison.map((mc, idx) => (
                <div key={mc.label} className={idx === 0 ? 'pr-3' : 'pl-3'}>
                  <div className="text-[11px] text-slate-500">{mc.label}</div>
                  <div className="text-xs font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                    {mc.primaryValue}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                    {mc.secondaryValue}
                  </div>
                </div>
              ))}
            </div>

            {/* Actionable Coaching Cues */}
            <ul className="flex flex-col gap-1.5 text-xs text-slate-600">
              {rec.practicalTips.map((tip, idx) => (
                <li key={idx} className="flex items-start gap-2">
                  <CheckCircle2
                    className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5"
                    aria-hidden="true"
                  />
                  <span>{tip}</span>
                </li>
              ))}
            </ul>
          </article>
        ))}
      </div>
    </section>
  );
};
