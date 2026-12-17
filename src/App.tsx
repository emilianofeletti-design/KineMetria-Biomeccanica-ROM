import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  MessageSquareText,
  Ruler,
  SlidersHorizontal,
} from 'lucide-react';
import { buildBiomechanicalProfile } from './biomechanics/advisor';
import {
  DraggableJointId,
  InteractivePoseState,
  refreshInteractivePoseMetrics,
  solveInteractiveDrag,
} from './biomechanics/interactiveIk';
import {
  ALL_EXERCISES,
  DEFAULT_ANTHROPOMETRICS,
  analyzeExercise,
  analyzeExerciseDynamics,
  computeManualPoseWork,
  gripWidthCmToPreset,
  presetToGripWidthCm,
  solveExerciseFrame,
} from './biomechanics/kinematics';
import { calculateMuscleActivations } from './biomechanics/muscles';
import {
  PersistedInspectorTab,
  loadPersistedAppState,
  savePersistedAppState,
} from './biomechanics/storage';
import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
  Point2D,
} from './biomechanics/types';
import { AnthropometryPanel } from './components/AnthropometryPanel';
import { BiomechanicalAdvisor } from './components/BiomechanicalAdvisor';
import { ExecutionCoachPanel } from './components/ExecutionCoachPanel';
import {
  ExerciseSetupPanel,
  getGhostOptions,
} from './components/ExerciseSetupPanel';
import { MannequinStage } from './components/MannequinStage';
import { MuscleActivationPanel } from './components/MuscleActivationPanel';
import { TelemetryCharts } from './components/TelemetryCharts';

type InspectorTab = PersistedInspectorTab;

export default function App() {
  const [initialSaved] = useState(() => loadPersistedAppState());
  const [anthro, setAnthro] = useState<Anthropometrics>(initialSaved.anthro);
  const [settings, setSettings] = useState<ExerciseSettings>(initialSaved.settings);
  const [exerciseId, setExerciseId] = useState<ExerciseId>(initialSaved.exerciseId);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>(initialSaved.inspectorTab);
  const [ghostIdByExercise, setGhostIdByExercise] = useState<Record<ExerciseId, string>>(
    initialSaved.ghostIdByExercise
  );
  const [progress, setProgress] = useState<number>(0.5);
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(0.1);
  const [highlightedMuscleId, setHighlightedMuscleId] = useState<string | null>(null);
  const [customPose, setCustomPose] = useState<InteractivePoseState | null>(null);
  const [isStageWide, setIsStageWide] = useState<boolean>(false);
  const [stageExpanded, setStageExpanded] = useState<boolean>(true);
  const [inspectorExpanded, setInspectorExpanded] = useState<boolean>(true);
  const [musclesExpanded, setMusclesExpanded] = useState<boolean>(true);
  const [advisorExpanded, setAdvisorExpanded] = useState<boolean>(true);
  const [telemetryExpandSignal, setTelemetryExpandSignal] = useState<number>(0);

  // Debounced localStorage persistence (zero main-thread jank during slider drags)
  const latestPersistRef = useRef({
    anthro,
    settings,
    exerciseId,
    inspectorTab,
    ghostIdByExercise,
  });
  latestPersistRef.current = {
    anthro,
    settings,
    exerciseId,
    inspectorTab,
    ghostIdByExercise,
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      savePersistedAppState(latestPersistRef.current);
    }, 240);
    return () => window.clearTimeout(timer);
  }, [anthro, settings, exerciseId, inspectorTab, ghostIdByExercise]);

  useEffect(() => {
    const flush = () => savePersistedAppState(latestPersistRef.current);
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  // Smooth requestAnimationFrame loop for mannequin playback
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      const delta = (dt * speed) / 3.2;
      setProgress((prev) => (prev + delta) % 1);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed]);

  // Keyboard playback shortcuts: Space = Play/Pause, Left/Right = step ±5%
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((prev) => {
          if (!prev) setCustomPose(null);
          return !prev;
        });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        setCustomPose(null);
        setProgress((prev) => Math.max(0, Number((prev - 0.05).toFixed(3))));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        setCustomPose(null);
        setProgress((prev) => Math.min(1, Number((prev + 0.05).toFixed(3))));
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const analysis = useMemo(
    () => analyzeExercise(exerciseId, anthro, settings),
    [exerciseId, anthro, settings]
  );

  const liveFrame = useMemo(() => {
    if (customPose) {
      return refreshInteractivePoseMetrics(exerciseId, anthro, settings, customPose);
    }
    return solveExerciseFrame(exerciseId, anthro, settings, progress);
  }, [exerciseId, anthro, settings, progress, customPose]);

  const effectiveCustomPose = useMemo<InteractivePoseState | null>(
    () =>
      customPose
        ? {
            ...customPose,
            frame: liveFrame,
          }
        : null,
    [customPose, liveFrame]
  );

  const deferredAnthro = useDeferredValue(anthro);
  const deferredSettings = useDeferredValue(settings);

  const biomechanicalProfile = useMemo(
    () => buildBiomechanicalProfile(deferredAnthro, deferredSettings),
    [deferredAnthro, deferredSettings]
  );

  const dynamicSummary = useMemo(
    () => analyzeExerciseDynamics(exerciseId, anthro, settings),
    [exerciseId, anthro, settings]
  );

  const manualWork = useMemo(
    () => (customPose ? computeManualPoseWork(exerciseId, anthro, settings, liveFrame) : null),
    [customPose, exerciseId, anthro, settings, liveFrame]
  );

  const deferredDynamicSummary = useMemo(() => {
    const base =
      deferredAnthro === anthro && deferredSettings === settings
        ? dynamicSummary
        : analyzeExerciseDynamics(exerciseId, deferredAnthro, deferredSettings);
    if (!manualWork) return base;
    return {
      ...base,
      mechanicalWorkJ: manualWork.mechanicalWorkJ,
      externalWorkJ: manualWork.externalWorkJ,
      bodyWorkJ: manualWork.bodyWorkJ,
    };
  }, [exerciseId, deferredAnthro, deferredSettings, anthro, settings, dynamicSummary, manualWork]);

  const deferredAnalysis = useMemo(
    () =>
      deferredAnthro === anthro && deferredSettings === settings
        ? analysis
        : analyzeExercise(exerciseId, deferredAnthro, deferredSettings),
    [exerciseId, deferredAnthro, deferredSettings, anthro, settings, analysis]
  );

  const liveMuscles = useMemo(
    () => calculateMuscleActivations(exerciseId, anthro, settings, liveFrame),
    [exerciseId, anthro, settings, liveFrame]
  );

  const ghostOptions = useMemo(
    () => getGhostOptions(exerciseId, settings, anthro),
    [exerciseId, settings, anthro]
  );

  const activeGhostId = ghostIdByExercise[exerciseId] ?? 'none';

  const activeGhost = useMemo(
    () => ghostOptions.find((g) => g.id === activeGhostId) ?? null,
    [ghostOptions, activeGhostId]
  );

  const setActiveGhostForExercise = useCallback(
    (ghostId: string) => {
      setGhostIdByExercise((prev) => ({ ...prev, [exerciseId]: ghostId }));
    },
    [exerciseId]
  );

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectExercise = (nextExerciseId: ExerciseId) => {
    setExerciseId(nextExerciseId);
    setHighlightedMuscleId(null);
    setCustomPose(null);
    setSettings((prev) =>
      prev.technicalFault !== 'none' || (prev.activeFaults && prev.activeFaults.length > 0)
        ? { ...prev, technicalFault: 'none', activeFaults: [] }
        : prev
    );
  };

  const handleSettingsChangeFromPanel = useCallback((nextSettings: ExerciseSettings) => {
    setSettings((prev) => {
      const prevFaultKey = (prev.activeFaults ?? []).join(',');
      const nextFaultKey = (nextSettings.activeFaults ?? []).join(',');
      const structuralReset =
        nextSettings.squatDepth !== prev.squatDepth ||
        nextSettings.squatBarPos !== prev.squatBarPos ||
        nextSettings.deadliftStyle !== prev.deadliftStyle ||
        nextSettings.benchArch !== prev.benchArch ||
        nextSettings.crunchArmPos !== prev.crunchArmPos ||
        nextSettings.technicalFault !== prev.technicalFault ||
        nextFaultKey !== prevFaultKey ||
        nextSettings.deadliftPlateRadiusCm !== prev.deadliftPlateRadiusCm;
      if (structuralReset) {
        setCustomPose(null);
      }
      return nextSettings;
    });
  }, []);

  const handleAnthroChange = useCallback((nextAnthro: Anthropometrics) => {
    setCustomPose(null);
    setAnthro(nextAnthro);
  }, []);

  const handleResetAnthro = useCallback(() => {
    setCustomPose(null);
    setAnthro(DEFAULT_ANTHROPOMETRICS);
  }, []);

  const handleInteractiveDrag = (
    jointId: DraggableJointId,
    targetSagCm: Point2D,
    targetZCm?: number
  ) => {
    setIsPlaying(false);
    setHighlightedMuscleId((prev) => (prev !== null ? null : prev));
    setCustomPose((prev) =>
      solveInteractiveDrag(
        exerciseId,
        anthro,
        settings,
        prev,
        progress,
        jointId,
        targetSagCm,
        targetZCm
      )
    );
  };

  const handleFrontalWidthDrag = (kind: 'grip' | 'stance', widthCm: number) => {
    if (kind === 'grip') {
      setCustomPose((prev) =>
        prev && prev.customElbowZCm !== undefined
          ? { ...prev, customElbowZCm: undefined }
          : prev
      );
    }
    setSettings((prev) => {
      const next = { ...prev };
      if (kind === 'grip') {
        if (exerciseId === 'squat') {
          next.squatGripWidthCm = Math.round(Math.max(46, Math.min(92, widthCm)));
        } else if (exerciseId === 'bench') {
          const clamped = Math.round(Math.max(40, Math.min(82, widthCm)));
          next.benchGripWidthCm = clamped;
          next.benchGrip = gripWidthCmToPreset('bench', clamped, anthro) as ExerciseSettings['benchGrip'];
        } else if (exerciseId === 'deadlift') {
          next.deadliftGripWidthCm = Math.round(Math.max(36, Math.min(78, widthCm)));
        } else if (exerciseId === 'ohp') {
          const clamped = Math.round(Math.max(40, Math.min(76, widthCm)));
          next.ohpGripWidthCm = clamped;
          next.ohpGrip = gripWidthCmToPreset('ohp', clamped, anthro) as ExerciseSettings['ohpGrip'];
        } else if (exerciseId === 'pullup') {
          const clamped = Math.round(Math.max(34, Math.min(88, widthCm)));
          next.pullupGripWidthCm = clamped;
          next.pullupGrip = gripWidthCmToPreset('pullup', clamped, anthro) as ExerciseSettings['pullupGrip'];
        }
      } else {
        if (exerciseId === 'squat') {
          next.squatStanceWidthCm = Math.round(Math.max(24, Math.min(88, widthCm)));
        } else if (exerciseId === 'deadlift') {
          if (prev.deadliftStyle === 'sumo') {
            next.sumoStanceWidthCm = Math.round(Math.max(68, Math.min(126, widthCm)));
          } else {
            next.deadliftStanceWidthCm = Math.round(Math.max(20, Math.min(54, widthCm)));
          }
        } else if (exerciseId === 'ohp') {
          next.ohpStanceWidthCm = Math.round(Math.max(20, Math.min(62, widthCm)));
        } else if (exerciseId === 'bench') {
          next.benchStanceWidthCm = Math.round(Math.max(32, Math.min(84, widthCm)));
        } else if (exerciseId === 'crunch') {
          next.crunchStanceWidthCm = Math.round(Math.max(20, Math.min(56, widthCm)));
        }
      }
      return next;
    });
  };

  const handleApplyVariant = useCallback(
    (
      nextExerciseId: ExerciseId,
      patch?: Partial<ExerciseSettings>,
      scrollToStage = false
    ) => {
      setExerciseId(nextExerciseId);
      setHighlightedMuscleId(null);
      setCustomPose(null);
      setGhostIdByExercise((prev) =>
        prev[nextExerciseId] === 'clean-form' ? { ...prev, [nextExerciseId]: 'none' } : prev
      );
      setSettings((prev) => {
        const next: ExerciseSettings = {
          ...prev,
          technicalFault: 'none',
          activeFaults: [],
          ...(patch ?? {}),
        };
        if (patch?.benchGrip && patch.benchGripWidthCm === undefined) {
          next.benchGripWidthCm = presetToGripWidthCm('bench', patch.benchGrip, anthro);
        }
        if (patch?.ohpGrip && patch.ohpGripWidthCm === undefined) {
          next.ohpGripWidthCm = presetToGripWidthCm('ohp', patch.ohpGrip, anthro);
        }
        if (patch?.pullupGrip && patch.pullupGripWidthCm === undefined) {
          next.pullupGripWidthCm = presetToGripWidthCm('pullup', patch.pullupGrip, anthro);
        }
        return next;
      });
      if (scrollToStage) {
        setStageExpanded(true);
        scrollToSection('simulatore');
      }
    },
    [anthro]
  );

  const handleScrubProgress = useCallback((p: number) => {
    setIsPlaying(false);
    setCustomPose(null);
    setProgress(p);
  }, []);

  const handleApplyAdvisorRec = useCallback(
    (id: ExerciseId, patch: Partial<ExerciseSettings>) => handleApplyVariant(id, patch, true),
    [handleApplyVariant]
  );

  const handleSelectTelemetryVariant = useCallback(
    (id: ExerciseId, patch?: Partial<ExerciseSettings>) => handleApplyVariant(id, patch, false),
    [handleApplyVariant]
  );

  const handleToggleMuscles = useCallback(() => setMusclesExpanded((v) => !v), []);
  const handleToggleAdvisor = useCallback(() => setAdvisorExpanded((v) => !v), []);

  const handleExportCsv = () => {
    const exportItems: {
      label: string;
      res: ReturnType<typeof analyzeExercise>;
      dyn: ReturnType<typeof analyzeExerciseDynamics>;
    }[] = [
      {
        label: 'Squat High-Bar',
        res: analyzeExercise('squat', anthro, { ...settings, squatBarPos: 'high' }),
        dyn: analyzeExerciseDynamics('squat', anthro, { ...settings, squatBarPos: 'high' }),
      },
      {
        label: 'Squat Low-Bar',
        res: analyzeExercise('squat', anthro, { ...settings, squatBarPos: 'low' }),
        dyn: analyzeExerciseDynamics('squat', anthro, { ...settings, squatBarPos: 'low' }),
      },
      {
        label: 'Panca Piana',
        res: analyzeExercise('bench', anthro, settings),
        dyn: analyzeExerciseDynamics('bench', anthro, settings),
      },
      {
        label: 'Stacco da Terra Regular',
        res: analyzeExercise('deadlift', anthro, { ...settings, deadliftStyle: 'conventional' }),
        dyn: analyzeExerciseDynamics('deadlift', anthro, {
          ...settings,
          deadliftStyle: 'conventional',
        }),
      },
      {
        label: `Stacco da Terra Sumo (${settings.sumoStanceWidthCm} cm)`,
        res: analyzeExercise('deadlift', anthro, { ...settings, deadliftStyle: 'sumo' }),
        dyn: analyzeExerciseDynamics('deadlift', anthro, { ...settings, deadliftStyle: 'sumo' }),
      },
      {
        label: 'Military Press',
        res: analyzeExercise('ohp', anthro, settings),
        dyn: analyzeExerciseDynamics('ohp', anthro, settings),
      },
      {
        label: 'Trazioni alla Sbarra',
        res: analyzeExercise('pullup', anthro, settings),
        dyn: analyzeExerciseDynamics('pullup', anthro, settings),
      },
      {
        label: 'Crunch (Braccia Petto)',
        res: analyzeExercise('crunch', anthro, { ...settings, crunchArmPos: 'chest' }),
        dyn: analyzeExerciseDynamics('crunch', anthro, { ...settings, crunchArmPos: 'chest' }),
      },
      {
        label: 'Crunch (Sopra Testa)',
        res: analyzeExercise('crunch', anthro, { ...settings, crunchArmPos: 'overhead' }),
        dyn: analyzeExerciseDynamics('crunch', anthro, { ...settings, crunchArmPos: 'overhead' }),
      },
    ];

    const rows = exportItems.map(({ label, res, dyn }) => [
      label,
      `${res.totalRomCm.toFixed(1)} cm`,
      `${res.startHeightCm.toFixed(1)} cm`,
      `${res.peakHeightCm.toFixed(1)} cm`,
      `${dyn.effectiveLoadKg} kg`,
      `${dyn.mechanicalWorkJ.toFixed(0)} J (${dyn.externalWorkJ.toFixed(0)} J carico + ${dyn.bodyWorkJ.toFixed(0)} J corpo)`,
      `${(dyn.stickingPointProgress * 100).toFixed(0)}% (${dyn.stickingPointBarCm.toFixed(1)} cm)`,
      res.keyAnglesAtPeak.map((a) => `${a.label}: ${a.rangeLabel}`).join(' | '),
    ]);

    const header = [
      `Profilo Antropometrico: Altezza ${anthro.heightCm}cm, Peso ${anthro.bodyWeightKg}kg, Femore ${anthro.femurCm}cm, Tibia ${anthro.tibiaCm}cm, Busto ${anthro.torsoCm}cm, Braccio ${anthro.upperArmCm}cm, Avambraccio ${anthro.forearmCm}cm, Spalle ${anthro.shoulderWidthCm}cm, Torace ${anthro.chestDepthCm}cm, Mobilità Colonna ${settings.spineMobilityDeg ?? 45}°`,
      `Profilo Dominanza: ${biomechanicalProfile.dominanceLabel} (Indice ${biomechanicalProfile.dominanceScore})`,
      '',
      'Esercizio,ROM Netto,Quota Inizio,Quota Picco,Carico Effettivo,Lavoro Concentrico Totale,Sticking Point,Angoli Articolari',
      ...rows.map((r) => r.map((cell) => `"${cell}"`).join(',')),
    ].join('\n');

    const blob = new Blob([header], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `kinemetria-rom-${anthro.heightCm}cm.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const dominanceShortLabel =
    biomechanicalProfile.dominance === 'hip'
      ? 'Hip Dominant'
      : biomechanicalProfile.dominance === 'quad'
      ? 'Quad Dominant'
      : 'Profilo Bilanciato';

  return (
    <div className="min-h-screen bg-[#F4F6F9] text-slate-900 flex flex-col">
      {/* Top Bar Contract: strictly 3 zones separated by gap-8 */}
      <header className="bg-white/95 backdrop-blur-sm border-b border-slate-200 sticky top-0 z-30">
        <div className="w-full mx-auto px-4 sm:px-5 lg:px-6 h-12 flex items-center justify-between gap-8">
          {/* Zone 1: Brand wordmark */}
          <a
            href="#simulatore"
            onClick={(e) => {
              e.preventDefault();
              scrollToSection('simulatore');
            }}
            className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            KineMetria
          </a>

          {/* Zone 2: Concise single-line navigation links */}
          <nav
            aria-label="Navigazione principale"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => {
                setStageExpanded(true);
                scrollToSection('simulatore');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Simulatore
            </button>
            <button
              type="button"
              onClick={() => {
                setInspectorTab('anthro');
                setInspectorExpanded(true);
                scrollToSection('pannello-controllo');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Misure
            </button>
            <button
              type="button"
              onClick={() => {
                setAdvisorExpanded(true);
                scrollToSection('consigli-biomeccanici');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Consigli
            </button>
            <button
              type="button"
              onClick={() => {
                setTelemetryExpandSignal((n) => n + 1);
                scrollToSection('analisi-rom');
              }}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Analisi ROM
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={handleExportCsv}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Esporta CSV
            </button>
          </div>
        </div>
      </header>

      {/* Main Workspace */}
      <main
        id="simulatore"
        className="w-full mx-auto px-4 sm:px-5 lg:px-6 py-3.5 flex flex-col gap-3.5 flex-1"
      >
        {/* Workspace Title + Exercise Selector */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-3">
          <div>
            <h1 className="text-xl lg:text-2xl font-bold text-slate-900 tracking-tight">
              Calcolo ROM & Cinematica Articolare
            </h1>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 mt-1">
              <span>{anthro.heightCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>{anthro.bodyWeightKg} kg</span>
              <span aria-hidden="true">·</span>
              <span>Femore {anthro.femurCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Tibia {anthro.tibiaCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Busto {anthro.torsoCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Arto Sup. {anthro.upperArmCm + anthro.forearmCm} cm</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700">{dominanceShortLabel}</span>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Seleziona esercizio"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/75 rounded-xl w-fit"
          >
            {ALL_EXERCISES.map((ex) => {
              const active = exerciseId === ex.id;
              return (
                <button
                  key={ex.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleSelectExercise(ex.id)}
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {ex.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Unified Hairline-Divided KPI Strip (clean 1-surface metric ribbon) */}
        <div className="bg-white border border-slate-200 rounded-xl grid grid-cols-2 md:grid-cols-5 divide-y md:divide-y-0 md:divide-x divide-slate-200/80">
          <div className="px-3.5 py-2">
            <div className="text-[11px] font-medium text-slate-500">
              {manualWork ? 'ROM Verticale (Live)' : 'ROM Verticale Netto'}
            </div>
            <div className="text-lg lg:text-xl font-mono font-bold tabular-nums text-blue-600 mt-0.5">
              {(manualWork ? manualWork.liveRomCm : analysis.totalRomCm).toFixed(1)}
              <span className="text-xs font-normal text-slate-400 ml-1">cm</span>
            </div>
          </div>

          <div className="px-3.5 py-2">
            <div className="text-[11px] font-medium text-slate-500">
              {exerciseId === 'crunch' ? 'Sollevamento Spalle' : 'Escursione Quota'}
              {manualWork ? ' (Live)' : ''}
            </div>
            <div className="text-lg lg:text-xl font-mono font-bold tabular-nums text-slate-900 mt-0.5">
              {Math.min(
                manualWork ? manualWork.baseHeightCm : analysis.startHeightCm,
                manualWork ? manualWork.liveHeightCm : analysis.peakHeightCm
              ).toFixed(0)}–
              {Math.max(
                manualWork ? manualWork.baseHeightCm : analysis.startHeightCm,
                manualWork ? manualWork.liveHeightCm : analysis.peakHeightCm
              ).toFixed(0)}
              <span className="text-xs font-normal text-slate-400 ml-1">cm</span>
            </div>
          </div>

          {(() => {
            const rawTotalJ = manualWork ? manualWork.mechanicalWorkJ : dynamicSummary.mechanicalWorkJ;
            const rawExtJ = manualWork ? manualWork.externalWorkJ : dynamicSummary.externalWorkJ;
            const totalJ = Math.round(rawTotalJ);
            const extJ = Math.round(rawExtJ);
            const bodyJ = Math.max(0, totalJ - extJ);
            return (
              <div className="px-3.5 py-2">
                <div className="text-[11px] font-medium text-slate-500">
                  {manualWork ? 'Lavoro Concentrico (Live)' : 'Lavoro Concentrico'}
                </div>
                <div className="text-lg lg:text-xl font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                  {totalJ}
                  <span className="text-xs font-normal text-slate-400 ml-1">J</span>
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5 truncate">
                  {extJ >= 1
                    ? `${extJ} carico + ${bodyJ} corpo`
                    : `${bodyJ} J corpo (${anthro.bodyWeightKg} kg)`}
                </div>
              </div>
            );
          })()}

          {liveFrame.angles.slice(0, 2).map((ang) => (
            <div key={ang.id} className="px-3.5 py-2">
              <div className="text-[11px] font-medium text-slate-500 truncate">
                {ang.label} (Live)
              </div>
              <div className="text-lg lg:text-xl font-mono font-bold tabular-nums text-slate-900 mt-0.5">
                {ang.degrees.toFixed(1)}
                <span className="text-xs font-normal text-slate-400 ml-1">°</span>
              </div>
            </div>
          ))}
        </div>

        {/* Asymmetric Split Console: Inspector + Live Muscles (Left) + Sticky 3D Stage (Right) */}
        <div
          className={`grid grid-cols-1 gap-4 items-start ${
            isStageWide
              ? ''
              : 'lg:grid-cols-[400px_minmax(0,1fr)] xl:grid-cols-[440px_minmax(0,1fr)] 2xl:grid-cols-[520px_minmax(0,1fr)]'
          }`}
        >
          {/* Left Deck: Assetto/Misure + Attivazione Muscolare (stacks cleanly side-by-side below stage when wide view is active) */}
          <div
            className={
              isStageWide
                ? 'order-2 grid grid-cols-1 lg:grid-cols-[420px_minmax(0,1fr)] xl:grid-cols-[460px_minmax(0,1fr)] gap-4 items-start'
                : 'flex flex-col gap-3.5'
            }
          >
            <aside
              id="pannello-controllo"
              aria-label="Ispettore configurazione biomeccanica"
              className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col"
            >
              {/* 3-Tab Switcher + Collapse Toggle */}
              <div className="flex items-stretch border-b border-slate-200 bg-slate-50/70">
                <div
                  role="tablist"
                  aria-label="Pannello configurazione"
                  className="grid grid-cols-3 flex-1"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === 'setup'}
                    onClick={() => {
                      setInspectorTab('setup');
                      setInspectorExpanded(true);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                      inspectorTab === 'setup'
                        ? 'border-blue-600 text-blue-700 bg-white'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Assetto
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === 'coach'}
                    onClick={() => {
                      setInspectorTab('coach');
                      setInspectorExpanded(true);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                      inspectorTab === 'coach'
                        ? 'border-blue-600 text-blue-700 bg-white'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    <MessageSquareText className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Simula &amp; Chat
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={inspectorTab === 'anthro'}
                    onClick={() => {
                      setInspectorTab('anthro');
                      setInspectorExpanded(true);
                    }}
                    className={`flex items-center justify-center gap-1.5 py-2.5 px-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap ${
                      inspectorTab === 'anthro'
                        ? 'border-blue-600 text-blue-700 bg-white'
                        : 'border-transparent text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    <Ruler className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Misure
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setInspectorExpanded((v) => !v)}
                  aria-expanded={inspectorExpanded}
                  aria-label={
                    inspectorExpanded
                      ? 'Comprimi pannello configurazione'
                      : 'Espandi pannello configurazione'
                  }
                  title={inspectorExpanded ? 'Comprimi pannello' : 'Espandi pannello'}
                  className="px-3 border-l border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100/80 transition-colors flex items-center justify-center shrink-0"
                >
                  <ChevronDown
                    className={`w-4 h-4 transition-transform duration-150 ${
                      inspectorExpanded ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
              </div>

              {inspectorExpanded ? (
                <div
                  className={`p-4 kin-scroll ${
                    isStageWide ? '' : 'lg:max-h-[42vh] lg:overflow-y-auto'
                  }`}
                >
                  {inspectorTab === 'setup' ? (
                    <ExerciseSetupPanel
                      exerciseId={exerciseId}
                      exerciseName={analysis.name}
                      anthro={anthro}
                      settings={settings}
                      onSettingsChange={handleSettingsChangeFromPanel}
                      ghostOptions={ghostOptions}
                      activeGhostId={activeGhostId}
                      onSelectGhost={setActiveGhostForExercise}
                    />
                  ) : inspectorTab === 'coach' ? (
                    <ExecutionCoachPanel
                      exerciseId={exerciseId}
                      exerciseName={analysis.name}
                      anthro={anthro}
                      settings={settings}
                      activeGhostId={activeGhostId}
                      onSelectGhost={setActiveGhostForExercise}
                      onApplySimulation={(nextId, patch) =>
                        handleApplyVariant(nextId, patch, false)
                      }
                      onSettingsChange={handleSettingsChangeFromPanel}
                    />
                  ) : (
                    <AnthropometryPanel
                      value={anthro}
                      onChange={handleAnthroChange}
                      onReset={handleResetAnthro}
                    />
                  )}
                </div>
              ) : (
                <div className="px-4 py-2.5 text-xs text-slate-500 bg-slate-50/50 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    {inspectorTab === 'setup'
                      ? analysis.name
                      : inspectorTab === 'coach'
                      ? `Simula & Chat · ${analysis.name}`
                      : 'Antropometria'}{' '}
                    ·{' '}
                    <span className="font-mono tabular-nums text-slate-700">
                      {anthro.heightCm} cm · {anthro.bodyWeightKg} kg
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setInspectorExpanded(true)}
                    className="text-blue-700 font-medium hover:underline underline-offset-2"
                  >
                    Espandi parametri
                  </button>
                </div>
              )}
            </aside>

            <div>
              <MuscleActivationPanel
                muscles={liveMuscles}
                exerciseName={analysis.name}
                phaseLabel={liveFrame.phaseLabel}
                highlightedMuscleId={highlightedMuscleId}
                onHighlightMuscle={setHighlightedMuscleId}
                expanded={musclesExpanded}
                onToggleExpand={handleToggleMuscles}
                compactColumn={!isStageWide}
              />
            </div>
          </div>

          {/* Right Sticky 3D Stage */}
          <div
            className={`flex flex-col gap-3.5 ${
              isStageWide
                ? 'order-1'
                : 'lg:sticky lg:top-[3.5rem]'
            }`}
          >
            <MannequinStage
              exerciseId={exerciseId}
              anthro={anthro}
              settings={settings}
              activeGhost={activeGhost}
              analysis={analysis}
              progress={progress}
              onProgressChange={handleScrubProgress}
              isPlaying={isPlaying}
              onTogglePlay={() =>
                setIsPlaying((prev) => {
                  if (!prev) setCustomPose(null);
                  return !prev;
                })
              }
              speed={speed}
              onSpeedChange={setSpeed}
              muscles={liveMuscles}
              highlightedMuscleId={highlightedMuscleId}
              onHighlightMuscle={setHighlightedMuscleId}
              customPose={effectiveCustomPose}
              onJointDrag={handleInteractiveDrag}
              onFrontalWidthDrag={handleFrontalWidthDrag}
              onResetCustomPose={() => setCustomPose(null)}
              isWide={isStageWide}
              onToggleWide={() => setIsStageWide((v) => !v)}
              expanded={stageExpanded}
              onToggleExpand={() => setStageExpanded((v) => !v)}
            />
          </div>
        </div>

        {/* Personalized Biomechanical Advisor */}
        <BiomechanicalAdvisor
          profile={biomechanicalProfile}
          activeExerciseId={exerciseId}
          onApplyRecommendation={handleApplyAdvisorRec}
          expanded={advisorExpanded}
          onToggleExpand={handleToggleAdvisor}
        />

        {/* Telemetry Curves & Cross-Exercise Comparative Table */}
        <TelemetryCharts
          exerciseId={exerciseId}
          onSelectVariant={handleSelectTelemetryVariant}
          anthro={deferredAnthro}
          settings={deferredSettings}
          analysis={deferredAnalysis}
          dynamicSummary={deferredDynamicSummary}
          progress={progress}
          onProgressChange={handleScrubProgress}
          expandSignal={telemetryExpandSignal}
        />
      </main>

      <footer className="border-t border-slate-200 bg-white mt-4">
        <div className="w-full mx-auto px-4 sm:px-5 lg:px-6 py-3 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>KineMetria · Modello cinematico 3D su misure antropometriche reali</span>
          <span>Unità metriche (cm, °, N·m) · Spazio: Play/Pausa · ←/→: ±5%</span>
        </div>
      </footer>
    </div>
  );
}
