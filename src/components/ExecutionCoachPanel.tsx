import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Layers,
  MessageSquareText,
  RotateCcw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import {
  FAULT_CATEGORY_LABELS,
  FaultCategory,
  getActiveFaults,
  getFaultOptionsForExercise,
} from '../biomechanics/biomechanicsRules';
import {
  ExecutionSimulationResult,
  ExecutionTranscriptEntry,
  getGuidedStepsForExercise,
  getSampleCommandsForExercise,
  parseExecutionCommand,
} from '../biomechanics/executionCoach';
import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
} from '../biomechanics/types';

interface ExecutionCoachPanelProps {
  exerciseId: ExerciseId;
  exerciseName: string;
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  activeGhostId: string;
  onSelectGhost: (ghostId: string) => void;
  onApplySimulation: (
    nextExerciseId: ExerciseId,
    patch: Partial<ExerciseSettings>
  ) => void;
  onSettingsChange: (next: ExerciseSettings) => void;
}

type CoachSubMode = 'guided' | 'chat';

export const ExecutionCoachPanel: React.FC<ExecutionCoachPanelProps> = ({
  exerciseId,
  exerciseName,
  anthro,
  settings,
  activeGhostId,
  onSelectGhost,
  onApplySimulation,
  onSettingsChange,
}) => {
  const [subMode, setSubMode] = useState<CoachSubMode>('guided');
  const [chatInput, setChatInput] = useState<string>('');
  const [transcript, setTranscript] = useState<ExecutionTranscriptEntry[]>([]);

  const activeFaults = useMemo(() => getActiveFaults(settings), [settings]);
  const patternFaults = useMemo(
    () => getFaultOptionsForExercise(exerciseId),
    [exerciseId]
  );
  const guidedSteps = useMemo(
    () => getGuidedStepsForExercise(exerciseId, settings, anthro),
    [exerciseId, settings, anthro]
  );
  const sampleCommands = useMemo(
    () => getSampleCommandsForExercise(exerciseId),
    [exerciseId]
  );

  const activeFaultMeta = useMemo(
    () => patternFaults.filter((f) => activeFaults.includes(f.id)),
    [patternFaults, activeFaults]
  );

  const runCommand = (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) return;
    const result: ExecutionSimulationResult = parseExecutionCommand(
      trimmed,
      exerciseId,
      settings,
      anthro
    );
    const entry: ExecutionTranscriptEntry = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      prompt: trimmed,
      result,
    };
    setTranscript((prev) => [entry, ...prev].slice(0, 8));
    if (result.confidence !== 'fallback') {
      onApplySimulation(result.exerciseId, result.settingsPatch);
    }
    setChatInput('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runCommand(chatInput);
  };

  const isCleanGhostOn = activeGhostId === 'clean-form';

  return (
    <div className="flex flex-col gap-3">
      {/* Header + Sub-mode Switcher */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
            Simula &amp; Chat · {exerciseName}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Configura il gesto passo-passo o simula errori multipli con comandi testuali.
          </p>
        </div>
        {activeFaults.length > 0 && (
          <button
            type="button"
            onClick={() => {
              onSettingsChange({
                ...settings,
                technicalFault: 'none',
                activeFaults: [],
              });
              if (isCleanGhostOn) onSelectGhost('none');
            }}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            Pulisci
          </button>
        )}
      </div>

      {/* Mode Switcher */}
      <div
        role="tablist"
        aria-label="Modalità simulatore esecuzione"
        className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-lg"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'guided'}
          onClick={() => setSubMode('guided')}
          className={`flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            subMode === 'guided'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          Procedura Guidata
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'chat'}
          onClick={() => setSubMode('chat')}
          className={`flex items-center justify-center gap-1.5 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
            subMode === 'chat'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <MessageSquareText className="w-3.5 h-3.5" aria-hidden="true" />
          Chat Comandi
        </button>
      </div>

      {/* Active Fault Banner + Quick Ghost Compare */}
      <div
        className={`rounded-lg border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
          activeFaults.length > 0
            ? 'border-red-200 bg-red-50/70 text-red-900'
            : 'border-slate-200 bg-slate-50/80 text-slate-700'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          {activeFaults.length > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 text-red-600 shrink-0" aria-hidden="true" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" aria-hidden="true" />
          )}
          <span className="font-medium truncate">
            {activeFaultMeta.length > 0
              ? activeFaultMeta.map((f) => f.shortLabel).join(' + ')
              : 'Esecuzione Corretta (0 compensi)'}
          </span>
        </div>

        {activeFaults.length > 0 && (
          <button
            type="button"
            onClick={() => onSelectGhost(isCleanGhostOn ? 'none' : 'clean-form')}
            className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold rounded border transition-colors whitespace-nowrap shrink-0 ${
              isCleanGhostOn
                ? 'bg-amber-600 text-white border-amber-600'
                : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
            }`}
          >
            <Layers className="w-3 h-3" aria-hidden="true" />
            {isCleanGhostOn ? 'Ghost Corretto On' : 'Confronta Corretta'}
          </button>
        )}
      </div>

      {subMode === 'guided' ? (
        <div className="flex flex-col gap-3">
          {guidedSteps.map((step) => (
            <section
              key={step.id}
              className="border border-slate-200 rounded-lg p-3 bg-white flex flex-col gap-2"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    {step.stepNumber}. {step.title}
                  </h3>
                  {step.multiSelect && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {activeFaults.length} attivi
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">{step.subtitle}</p>
              </div>

              {step.id === 'faults' ? (
                <div className="flex flex-col gap-2">
                  {(() => {
                    const resetChoice = step.choices.find((c) => !c.isFault);
                    const categoryOrder: FaultCategory[] = ['limbs', 'spine', 'balance', 'rom'];
                    const renderChoice = (choice: (typeof step.choices)[number], fullWidth: boolean) => (
                      <button
                        key={choice.id}
                        type="button"
                        onClick={() => {
                          const patch = choice.apply();
                          const next = { ...settings, ...patch };
                          onSettingsChange(next);
                          if (!choice.isFault && isCleanGhostOn) {
                            onSelectGhost('none');
                          }
                        }}
                        className={`text-left px-2.5 py-1.5 rounded-md border text-xs transition-colors flex flex-col gap-0.5 ${
                          fullWidth ? 'w-full' : ''
                        } ${
                          choice.isActive
                            ? choice.isFault
                              ? 'bg-red-600 text-white border-red-600'
                              : 'bg-blue-600 text-white border-blue-600'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                        }`}
                      >
                        <span className="font-medium leading-tight truncate">{choice.label}</span>
                      </button>
                    );
                    return (
                      <>
                        {resetChoice && renderChoice(resetChoice, true)}
                        {categoryOrder.map((cat) => {
                          const catChoices = step.choices.filter(
                            (c) => c.isFault && c.category === cat
                          );
                          if (catChoices.length === 0) return null;
                          return (
                            <div key={cat} className="flex flex-col gap-1">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                {FAULT_CATEGORY_LABELS[cat]}
                              </div>
                              <div className="grid grid-cols-2 gap-1.5">
                                {catChoices.map((c) => renderChoice(c, false))}
                              </div>
                            </div>
                          );
                        })}
                      </>
                    );
                  })()}
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1.5">
                  {step.choices.map((choice) => (
                    <button
                      key={choice.id}
                      type="button"
                      onClick={() => {
                        const patch = choice.apply();
                        const next = { ...settings, ...patch };
                        onSettingsChange(next);
                      }}
                      className={`text-left px-2.5 py-2 rounded-md border text-xs transition-colors flex flex-col gap-0.5 ${
                        choice.isActive
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <span className="font-medium leading-tight">{choice.label}</span>
                      {choice.detail && (
                        <span
                          className={`text-[10px] leading-tight ${
                            choice.isActive ? 'text-blue-100' : 'text-slate-500'
                          }`}
                        >
                          {choice.detail}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </section>
          ))}

          {activeFaultMeta.length > 0 && (
            <div className="border border-slate-200 rounded-lg p-3 bg-slate-50/70 flex flex-col gap-1.5">
              <div className="text-[11px] font-semibold text-slate-700">
                Impatto Biomeccanico Attivo
              </div>
              {activeFaultMeta.map((f) => (
                <p key={f.id} className="text-xs text-slate-600 leading-relaxed">
                  <span className="font-semibold text-slate-900">{f.label}:</span>{' '}
                  {f.mechanicalNote}
                </p>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <form onSubmit={handleSubmit} className="flex gap-1.5">
            <label htmlFor="coach-chat-input" className="sr-only">
              Descrivi come eseguire l&apos;esercizio
            </label>
            <input
              id="coach-chat-input"
              type="text"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder='Es. "panca presa stretta gomiti larghi 90 e glutei alzati"'
              className="flex-1 min-w-0 px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={!chatInput.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-45 disabled:pointer-events-none transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Simula
            </button>
          </form>

          {/* Deterministic Keyword Examples */}
          <div className="flex flex-col gap-1.5">
            <div className="text-[11px] font-medium text-slate-500">
              Esempi rapidi per {exerciseName}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {sampleCommands.map((cmd) => (
                <button
                  key={cmd}
                  type="button"
                  onClick={() => runCommand(cmd)}
                  className="text-left px-2.5 py-1.5 text-[11px] font-medium text-slate-700 bg-slate-100 hover:bg-slate-200/80 hover:text-slate-900 rounded-md transition-colors"
                >
                  {cmd}
                </button>
              ))}
            </div>
          </div>

          {/* Simulation Log */}
          {transcript.length > 0 ? (
            <div className="flex flex-col gap-2">
              {transcript.map((item) => {
                const isFallback = item.result.confidence === 'fallback';
                return (
                  <article
                    key={item.id}
                    className={`border rounded-lg p-3 text-xs flex flex-col gap-1.5 ${
                      isFallback
                        ? 'border-amber-200 bg-amber-50/70'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="text-[11px] text-slate-500 font-medium">
                      “{item.prompt}”
                    </div>
                    <div className="flex items-center gap-1.5 font-semibold text-slate-900">
                      {isFallback ? (
                        <AlertTriangle
                          className="w-3.5 h-3.5 text-amber-600 shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-blue-600 shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <span>{item.result.summaryTitle}</span>
                    </div>
                    <p className="text-slate-700 leading-relaxed">
                      {item.result.coachFeedback}
                    </p>
                    {item.result.futureCatalogHint && (
                      <p className="text-[11px] text-blue-800 bg-blue-50 border border-blue-200 rounded px-2 py-1.5">
                        {item.result.futureCatalogHint}
                      </p>
                    )}
                    {item.result.matchedKeywords.length > 0 && (
                      <div className="text-[11px] text-slate-500">
                        Parole rilevate:{' '}
                        <span className="text-slate-700 font-medium">
                          {item.result.matchedKeywords.join(' · ')}
                        </span>
                      </div>
                    )}
                    {item.result.biomechanicalEffects.length > 0 && (
                      <ul className="list-disc pl-4 text-[11px] text-slate-600 space-y-0.5 pt-0.5">
                        {item.result.biomechanicalEffects.map((eff, idx) => (
                          <li key={idx}>{eff}</li>
                        ))}
                      </ul>
                    )}
                    {item.result.suggestedCommands && (
                      <div className="flex flex-wrap gap-1 pt-1">
                        {item.result.suggestedCommands.map((sug) => (
                          <button
                            key={sug}
                            type="button"
                            onClick={() => runCommand(sug)}
                            className="px-2 py-1 text-[11px] font-medium bg-white border border-amber-300 text-amber-900 rounded hover:bg-amber-100/70 transition-colors"
                          >
                            {sug}
                          </button>
                        ))}
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="border border-dashed border-slate-200 rounded-lg p-3 text-xs text-slate-500 leading-relaxed">
              Scrivi come vuoi eseguire il movimento: puoi cambiare esercizio, presa o stance,
              carico in kg e combinare più errori insieme (es.{' '}
              <span className="text-slate-700 font-medium">
                &ldquo;trazioni presa stretta solo di braccia con oscillazione&rdquo;
              </span>
              ).
            </div>
          )}
        </div>
      )}
    </div>
  );
};
