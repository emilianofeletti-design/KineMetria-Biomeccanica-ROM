import React, { useEffect, useState } from 'react';
import { ArrowUpRight, CheckCircle2, ChevronDown, Compass, Scale } from 'lucide-react';
import {
  BiomechanicalProfile,
  ExerciseId,
  ExerciseSettings,
} from '../biomechanics/types';
import { ExpandableCard } from './ExpandableCard';

interface BiomechanicalAdvisorProps {
  profile: BiomechanicalProfile;
  activeExerciseId: ExerciseId;
  onApplyRecommendation: (exerciseId: ExerciseId, patch: Partial<ExerciseSettings>) => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
}

export const BiomechanicalAdvisor: React.FC<BiomechanicalAdvisorProps> = React.memo(({
  profile,
  activeExerciseId,
  onApplyRecommendation,
  expanded: controlledExpanded,
  onToggleExpand,
}) => {
  const [internalExpanded, setInternalExpanded] = useState(true);
  const sectionExpanded = controlledExpanded ?? internalExpanded;
  const handleToggleSection = onToggleExpand ?? (() => setInternalExpanded((v) => !v));

  const [bannerExpanded, setBannerExpanded] = useState(true);
  const [expandedCards, setExpandedCards] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const rec of profile.recommendations) {
      init[rec.id] = rec.exerciseId === activeExerciseId;
    }
    return init;
  });

  // Automatically expand the recommendation card matching the newly selected exercise
  useEffect(() => {
    setExpandedCards((prev) => {
      const matching = profile.recommendations.find((r) => r.exerciseId === activeExerciseId);
      if (!matching || prev[matching.id]) return prev;
      return { ...prev, [matching.id]: true };
    });
  }, [activeExerciseId, profile.recommendations]);

  const toggleCard = (id: string) => {
    setExpandedCards((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const allCardsExpanded = profile.recommendations.every((r) => Boolean(expandedCards[r.id]));
  const toggleAllCards = () => {
    const nextVal = !allCardsExpanded;
    const next: Record<string, boolean> = {};
    for (const rec of profile.recommendations) {
      next[rec.id] = nextVal;
    }
    setExpandedCards(next);
  };

  // Position on the Quad (-100) <-> Hip (+100) spectrum bar [0..100%]
  const markerPercent = Math.max(4, Math.min(96, (profile.dominanceScore + 100) / 2));

  const dominanceTone =
    profile.dominance === 'hip'
      ? 'text-emerald-700'
      : profile.dominance === 'quad'
      ? 'text-blue-700'
      : 'text-slate-900';

  return (
    <ExpandableCard
      id="consigli-biomeccanici"
      icon={<Compass className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
      title="Consigli Biomeccanici Personalizzati"
      subtitle="Analisi antropometrica, bracci di leva e setup consigliati per ogni esercizio."
      summary={`${profile.dominanceLabel} · Femore/Busto ${profile.indices.femurTorsoRatio.toFixed(
        2
      )} · ${profile.recommendations.length} schede`}
      expanded={sectionExpanded}
      onToggle={handleToggleSection}
      headerRight={
        sectionExpanded ? (
          <button
            type="button"
            onClick={toggleAllCards}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap"
          >
            {allCardsExpanded ? 'Comprimi schede' : 'Espandi tutte'}
          </button>
        ) : undefined
      }
    >
      {/* Collapsible Top Diagnostic Banner: Hip Dominant vs Quad Dominant */}
      <div className="bg-slate-50/60 border border-slate-200 rounded-xl overflow-hidden">
        <button
          type="button"
          onClick={() => setBannerExpanded((v) => !v)}
          aria-expanded={bannerExpanded}
          className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left group hover:bg-slate-50 transition-colors"
        >
          <div className="min-w-0">
            <div className="text-xs text-slate-500">
              Profilazione Antropometrica · Analisi Bracci di Leva & Dominanza
            </div>
            <h2 className={`text-base font-bold tracking-tight mt-0.5 ${dominanceTone}`}>
              {profile.dominanceLabel}
            </h2>
          </div>

          <span className="inline-flex items-center gap-2 shrink-0 text-xs font-medium text-slate-500 group-hover:text-slate-900 whitespace-nowrap">
            {!bannerExpanded && (
              <span className="hidden sm:inline font-mono tabular-nums text-slate-600">
                Indice {profile.dominanceScore > 0 ? `+${profile.dominanceScore}` : profile.dominanceScore}
              </span>
            )}
            <ChevronDown
              className={`w-4 h-4 transition-transform duration-150 ${
                bannerExpanded ? 'rotate-180' : 'rotate-0'
              }`}
              aria-hidden="true"
            />
          </span>
        </button>

        {bannerExpanded && (
          <div className="px-4 pb-4 pt-3 border-t border-slate-200/80 bg-white flex flex-col gap-4">
            <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
              <p className="text-sm text-slate-600 leading-relaxed max-w-3xl">
                {profile.dominanceSummary}
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 border-t sm:border-t-0 sm:border-l border-slate-200 pt-3 sm:pt-0 sm:pl-5 shrink-0">
                <div className="py-1 sm:py-0 sm:pr-4">
                  <div className="text-[11px] text-slate-500 whitespace-nowrap">
                    Leva Anca (Squat)
                  </div>
                  <div className="text-base font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                    {profile.indices.squatHipMomentArmCm.toFixed(1)}
                    <span className="text-[11px] font-normal text-slate-400 ml-1">cm</span>
                  </div>
                </div>
                <div className="py-1 sm:py-0 sm:px-4">
                  <div className="text-[11px] text-slate-500 whitespace-nowrap">
                    Leva Ginocchio
                  </div>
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
                  Indice:{' '}
                  {profile.dominanceScore > 0 ? `+${profile.dominanceScore}` : profile.dominanceScore}
                </span>
                <span>Inclinazione busto · Catena posteriore</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Individually Expandable Recommendation Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
        {profile.recommendations.map((rec) => {
          const isOpen = Boolean(expandedCards[rec.id]);
          const isActiveExercise = rec.exerciseId === activeExerciseId;
          return (
            <article
              key={rec.id}
              className={`border rounded-xl overflow-hidden flex flex-col transition-colors ${
                isActiveExercise ? 'border-blue-300 bg-blue-50/15' : 'border-slate-200 bg-white'
              }`}
            >
              <div className="p-4 flex items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => toggleCard(rec.id)}
                  aria-expanded={isOpen}
                  className="flex-1 min-w-0 text-left group rounded-lg -m-1 p-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-slate-500 truncate">{rec.category}</div>
                    <ChevronDown
                      className={`w-4 h-4 text-slate-400 group-hover:text-slate-700 shrink-0 transition-transform duration-150 ${
                        isOpen ? 'rotate-180' : 'rotate-0'
                      }`}
                      aria-hidden="true"
                    />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900 group-hover:text-blue-700 transition-colors mt-0.5">
                    {rec.recommendedTitle}
                  </h3>
                  <div className="text-xs text-slate-500 mt-0.5 line-clamp-1">
                    {rec.alternativeTitle}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => onApplyRecommendation(rec.exerciseId, rec.applySettings)}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  Simula
                  <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              </div>

              {isOpen && (
                <div className="px-4 pb-4 pt-3 border-t border-slate-100 bg-white flex flex-col gap-3.5">
                  <p className="text-xs text-slate-600 leading-relaxed">{rec.rationale}</p>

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
                </div>
              )}
            </article>
          );
        })}
      </div>
    </ExpandableCard>
  );
});
