import { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { buildBiomechanicalProfile } from './biomechanics/advisor';
import {
  ALL_EXERCISES,
  DEFAULT_ANTHROPOMETRICS,
  DEFAULT_SETTINGS,
  analyzeExercise,
  analyzeExerciseDynamics,
  presetToGripWidthCm,
  solveExerciseFrame,
} from './biomechanics/kinematics';
import { calculateMuscleActivations } from './biomechanics/muscles';
import {
  Anthropometrics,
  ExerciseId,
  ExerciseSettings,
} from './biomechanics/types';
import { AnthropometryPanel } from './components/AnthropometryPanel';
import { BiomechanicalAdvisor } from './components/BiomechanicalAdvisor';
import { MannequinStage } from './components/MannequinStage';
import { MuscleActivationPanel } from './components/MuscleActivationPanel';
import { TelemetryCharts } from './components/TelemetryCharts';

export default function App() {
  const [anthro, setAnthro] = useState<Anthropometrics>(DEFAULT_ANTHROPOMETRICS);
  const [settings, setSettings] = useState<ExerciseSettings>(DEFAULT_SETTINGS);
  const [exerciseId, setExerciseId] = useState<ExerciseId>('squat');
  const [progress, setProgress] = useState<number>(0.5); // start at peak inversion so user immediately sees angles
  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [speed, setSpeed] = useState<number>(1);
  const [highlightedMuscleId, setHighlightedMuscleId] = useState<string | null>(null);

  // Smooth requestAnimationFrame loop for mannequin playback
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = (now - lastTime) / 1000;
      lastTime = now;
      // Full rep cycle takes ~3.2s at 1x speed
      const delta = (dt * speed) / 3.2;
      setProgress((prev) => (prev + delta) % 1);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, speed]);

  const analysis = useMemo(
    () => analyzeExercise(exerciseId, anthro, settings),
    [exerciseId, anthro, settings]
  );

  const liveFrame = useMemo(
    () => solveExerciseFrame(exerciseId, anthro, settings, progress),
    [exerciseId, anthro, settings, progress]
  );

  const biomechanicalProfile = useMemo(
    () => buildBiomechanicalProfile(anthro, settings),
    [anthro, settings]
  );

  const dynamicSummary = useMemo(
    () => analyzeExerciseDynamics(exerciseId, anthro, settings),
    [exerciseId, anthro, settings]
  );

  const liveMuscles = useMemo(
    () => calculateMuscleActivations(exerciseId, anthro, settings, liveFrame),
    [exerciseId, anthro, settings, liveFrame]
  );

  const scrollToSection = (id: string) => {
    const el = document.getElementById(id);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectExercise = (nextExerciseId: ExerciseId) => {
    setExerciseId(nextExerciseId);
    setSettings((prev) => (prev.technicalFault !== 'none' ? { ...prev, technicalFault: 'none' } : prev));
  };

  const handleApplyVariant = (
    nextExerciseId: ExerciseId,
    patch?: Partial<ExerciseSettings>,
    scrollToStage = false
  ) => {
    setExerciseId(nextExerciseId);
    setSettings((prev) => {
      const next: ExerciseSettings = { ...prev, technicalFault: 'none', ...(patch ?? {}) };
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
      scrollToSection('simulatore');
    }
  };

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
        dyn: analyzeExerciseDynamics('deadlift', anthro, { ...settings, deadliftStyle: 'conventional' }),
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
    ];

    const rows = exportItems.map(({ label, res, dyn }) => [
      label,
      `${res.totalRomCm.toFixed(1)} cm`,
      `${res.startHeightCm.toFixed(1)} cm`,
      `${res.peakHeightCm.toFixed(1)} cm`,
      `${dyn.effectiveLoadKg} kg`,
      `${dyn.mechanicalWorkJ.toFixed(0)} J`,
      `${(dyn.stickingPointProgress * 100).toFixed(0)}% (${dyn.stickingPointBarCm.toFixed(1)} cm)`,
      res.keyAnglesAtPeak.map((a) => `${a.label}: ${a.rangeLabel}`).join(' | '),
    ]);

    const header = [
      `Profilo Antropometrico: Altezza ${anthro.heightCm}cm, Peso ${anthro.bodyWeightKg}kg, Femore ${anthro.femurCm}cm, Tibia ${anthro.tibiaCm}cm, Busto ${anthro.torsoCm}cm, Braccio ${anthro.upperArmCm}cm, Avambraccio ${anthro.forearmCm}cm, Spalle ${anthro.shoulderWidthCm}cm, Torace ${anthro.chestDepthCm}cm`,
      `Profilo Dominanza: ${biomechanicalProfile.dominanceLabel} (Indice ${biomechanicalProfile.dominanceScore})`,
      '',
      'Esercizio,ROM Netto,Quota Inizio,Quota Picco,Carico Effettivo,Lavoro Meccanico,Sticking Point,Angoli Articolari',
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

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1400px] mx-auto px-6 h-14 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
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
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => scrollToSection('simulatore')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Simulatore
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('antropometria')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Misure
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('consigli-biomeccanici')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Consigli
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('analisi-rom')}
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
      <main id="simulatore" className="max-w-[1400px] w-full mx-auto px-6 py-6 flex flex-col gap-6 flex-1">
        {/* Top Exercise Selector & Live KPI Strip */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 tracking-tight text-balance">
              Calcolo ROM & Cinematica Articolare
            </h1>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-1">
              <span>Altezza {anthro.heightCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Peso {anthro.bodyWeightKg} kg</span>
              <span aria-hidden="true">·</span>
              <span>Femore {anthro.femurCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Tibia {anthro.tibiaCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Busto {anthro.torsoCm} cm</span>
              <span aria-hidden="true">·</span>
              <span>Arto Sup. {anthro.upperArmCm + anthro.forearmCm} cm</span>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-slate-700">
                {biomechanicalProfile.dominance === 'hip'
                  ? 'Hip Dominant'
                  : biomechanicalProfile.dominance === 'quad'
                  ? 'Quad Dominant'
                  : 'Bilanciato'}
              </span>
            </div>
          </div>

          {/* Exercise Tabs */}
          <div
            role="tablist"
            aria-label="Seleziona esercizio"
            className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-fit"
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

        {/* Summary KPI Bar for Active Exercise */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
            <div className="text-xs text-slate-500">ROM Verticale Netto</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-blue-600 mt-1">
              {analysis.totalRomCm.toFixed(1)}
              <span className="text-xs font-normal text-slate-400 ml-1">cm</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
            <div className="text-xs text-slate-500">Escursione Quota</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
              {Math.min(analysis.startHeightCm, analysis.peakHeightCm).toFixed(0)}–
              {Math.max(analysis.startHeightCm, analysis.peakHeightCm).toFixed(0)}
              <span className="text-xs font-normal text-slate-400 ml-1">cm</span>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
            <div className="text-xs text-slate-500">Lavoro ({dynamicSummary.effectiveLoadKg} kg)</div>
            <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
              {dynamicSummary.mechanicalWorkJ.toFixed(0)}
              <span className="text-xs font-normal text-slate-400 ml-1">J</span>
            </div>
          </div>

          {liveFrame.angles.slice(0, 2).map((ang) => (
            <div key={ang.id} className="bg-white border border-slate-200 rounded-xl px-4 py-3.5">
              <div className="text-xs text-slate-500 truncate">{ang.label} (Live)</div>
              <div className="text-2xl font-mono font-bold tabular-nums text-slate-900 mt-1">
                {ang.degrees.toFixed(1)}
                <span className="text-xs font-normal text-slate-400 ml-1">°</span>
              </div>
            </div>
          ))}
        </div>

        {/* Asymmetric Split Console: Left Anthropometry Deck + Right Mannequin Stage */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-4">
            <AnthropometryPanel
              value={anthro}
              onChange={setAnthro}
              onReset={() => setAnthro(DEFAULT_ANTHROPOMETRICS)}
            />
          </div>

          <div className="lg:col-span-8 flex flex-col gap-5">
            <MannequinStage
              exerciseId={exerciseId}
              anthro={anthro}
              settings={settings}
              onSettingsChange={setSettings}
              analysis={analysis}
              progress={progress}
              onProgressChange={(p) => {
                setIsPlaying(false);
                setProgress(p);
              }}
              isPlaying={isPlaying}
              onTogglePlay={() => setIsPlaying((prev) => !prev)}
              speed={speed}
              onSpeedChange={setSpeed}
              muscles={liveMuscles}
              highlightedMuscleId={highlightedMuscleId}
              onHighlightMuscle={setHighlightedMuscleId}
            />

            <MuscleActivationPanel
              muscles={liveMuscles}
              exerciseName={analysis.name}
              phaseLabel={liveFrame.phaseLabel}
              highlightedMuscleId={highlightedMuscleId}
              onHighlightMuscle={setHighlightedMuscleId}
            />
          </div>
        </div>

        {/* Personalized Biomechanical Advisor: Hip vs Quad Dominant, Sumo vs Regular, High vs Low Bar */}
        <BiomechanicalAdvisor
          profile={biomechanicalProfile}
          onApplyRecommendation={(id, patch) => handleApplyVariant(id, patch, true)}
        />

        {/* Bottom Telemetry & Comparative Analysis */}
        <TelemetryCharts
          exerciseId={exerciseId}
          onSelectVariant={(id, patch) => handleApplyVariant(id, patch, false)}
          anthro={anthro}
          settings={settings}
          analysis={analysis}
          progress={progress}
          onProgressChange={(p) => {
            setIsPlaying(false);
            setProgress(p);
          }}
        />
      </main>

      <footer className="border-t border-slate-200 bg-white mt-8">
        <div className="max-w-[1400px] mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>KineMetria · Modello cinematico 3D/2D su misure antropometriche reali</span>
          <span>Unità metriche (cm) e angolari (gradi sessagesimali)</span>
        </div>
      </footer>
    </div>
  );
}
