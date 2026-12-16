import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3, Crosshair, Table2 } from 'lucide-react';
import {
  analyzeExercise,
  analyzeExerciseDynamics,
  solveExerciseFrame,
} from '../biomechanics/kinematics';
import {
  Anthropometrics,
  DynamicLoadSummary,
  ExerciseAnalysis,
  ExerciseId,
  ExerciseSettings,
} from '../biomechanics/types';
import { ExpandableCard } from './ExpandableCard';

interface TelemetryChartsProps {
  exerciseId: ExerciseId;
  onSelectVariant: (id: ExerciseId, patch?: Partial<ExerciseSettings>) => void;
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  analysis: ExerciseAnalysis;
  dynamicSummary?: DynamicLoadSummary;
  progress: number;
  onProgressChange: (p: number) => void;
  expanded?: boolean;
  onToggleExpand?: () => void;
  expandSignal?: number;
}

type ChartMode = 'angles' | 'torques';

interface CurveSeries {
  id: string;
  label: string;
  color: string;
  points: { t: number; val: number }[];
}

interface ComparativeVariantRow {
  key: string;
  exerciseId: ExerciseId;
  label: string;
  analysis: ExerciseAnalysis;
  workJ: number;
  isActive: boolean;
  patch?: Partial<ExerciseSettings>;
}

interface StaticPlotLayersProps {
  chartW: number;
  chartH: number;
  padL: number;
  padR: number;
  padT: number;
  padB: number;
  plotW: number;
  plotH: number;
  chartMode: ChartMode;
  yMax: number;
  yTicks: number[];
  activeSeries: CurveSeries[];
  stickingPointProgress: number;
}

const StaticPlotLayers: React.FC<StaticPlotLayersProps> = React.memo(({
  chartW,
  chartH,
  padL,
  padR,
  padT,
  padB,
  plotW,
  plotH,
  chartMode,
  yMax,
  yTicks,
  activeSeries,
  stickingPointProgress,
}) => {
  const toX = (t: number) => padL + t * plotW;
  const toY = (val: number) =>
    padT + (1 - Math.min(yMax, Math.max(0, val)) / yMax) * plotH;

  return (
    <>
      {/* Horizontal gridlines */}
      {yTicks.map((val) => {
        const y = toY(val);
        return (
          <g key={val}>
            <line
              x1={padL}
              y1={y}
              x2={chartW - padR}
              y2={y}
              stroke="#E2E8F0"
              strokeWidth={1}
              strokeDasharray={val === 0 ? undefined : '3 3'}
            />
            <text
              x={padL - 8}
              y={y + 3}
              textAnchor="end"
              className="text-[10px] font-mono fill-slate-400"
            >
              {chartMode === 'angles' ? `${val}°` : `${val}`}
            </text>
          </g>
        );
      })}

      {chartMode === 'torques' && (
        <text x={8} y={padT + 4} className="text-[9px] font-mono fill-slate-400">
          N·m
        </text>
      )}

      {/* Vertical phase markers */}
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const x = toX(t);
        return (
          <g key={t}>
            <line x1={x} y1={padT} x2={x} y2={chartH - padB} stroke="#F1F5F9" strokeWidth={1} />
            <text x={x} y={chartH - 8} textAnchor="middle" className="text-[10px] font-mono fill-slate-400">
              {Math.round(t * 100)}%
            </text>
          </g>
        );
      })}

      {/* Sticking Point Vertical Marker */}
      {chartMode === 'torques' && (
        <g className="pointer-events-none">
          <line
            x1={toX(stickingPointProgress)}
            y1={padT}
            x2={toX(stickingPointProgress)}
            y2={chartH - padB}
            stroke="#E11D48"
            strokeWidth={1.5}
            strokeDasharray="4 3"
          />
          <rect
            x={Math.min(chartW - padR - 92, Math.max(padL, toX(stickingPointProgress) - 46))}
            y={padT - 14}
            width={92}
            height={15}
            rx={3}
            fill="#E11D48"
          />
          <text
            x={Math.min(chartW - padR - 46, Math.max(padL + 46, toX(stickingPointProgress)))}
            y={padT - 3.5}
            textAnchor="middle"
            className="text-[9px] font-mono font-semibold fill-white"
          >
            Sticking {(stickingPointProgress * 100).toFixed(0)}%
          </text>
        </g>
      )}

      {/* Subtle Area Fill + Curves */}
      {activeSeries.map((s) => {
        const lineD = s.points
          .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.t).toFixed(1)} ${toY(pt.val).toFixed(1)}`)
          .join(' ');
        const areaD = `${lineD} L ${toX(1).toFixed(1)} ${(chartH - padB).toFixed(1)} L ${toX(0).toFixed(1)} ${(chartH - padB).toFixed(1)} Z`;
        return (
          <g key={s.id}>
            <path d={areaD} fill={s.color} fillOpacity={0.05} />
            <path
              d={lineD}
              fill="none"
              stroke={s.color}
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        );
      })}
    </>
  );
});

interface ComparativeTableCardProps {
  exerciseId: ExerciseId;
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  analysis: ExerciseAnalysis;
  expanded: boolean;
  onToggle: () => void;
  onSelectVariant: (id: ExerciseId, patch?: Partial<ExerciseSettings>) => void;
}

const ComparativeTableCard: React.FC<ComparativeTableCardProps> = React.memo(({
  exerciseId,
  anthro,
  settings,
  analysis,
  expanded,
  onToggle,
  onSelectVariant,
}) => {
  const comparativeRows: ComparativeVariantRow[] = useMemo(() => {
    const buildRow = (
      key: string,
      id: ExerciseId,
      label: string,
      isActive: boolean,
      patch?: Partial<ExerciseSettings>
    ): ComparativeVariantRow => {
      const merged = patch ? { ...settings, ...patch } : settings;
      return {
        key,
        exerciseId: id,
        label,
        analysis: analyzeExercise(id, anthro, merged),
        workJ: analyzeExerciseDynamics(id, anthro, merged).mechanicalWorkJ,
        isActive,
        patch,
      };
    };

    return [
      buildRow('squat-high', 'squat', 'Squat High-Bar', exerciseId === 'squat' && settings.squatBarPos === 'high', { squatBarPos: 'high' }),
      buildRow('squat-low', 'squat', 'Squat Low-Bar', exerciseId === 'squat' && settings.squatBarPos === 'low', { squatBarPos: 'low' }),
      buildRow('bench', 'bench', 'Panca Piana', exerciseId === 'bench'),
      buildRow('deadlift-reg', 'deadlift', 'Stacco Regular', exerciseId === 'deadlift' && settings.deadliftStyle === 'conventional', { deadliftStyle: 'conventional' }),
      buildRow('deadlift-sumo', 'deadlift', `Stacco Sumo (${settings.sumoStanceWidthCm} cm)`, exerciseId === 'deadlift' && settings.deadliftStyle === 'sumo', { deadliftStyle: 'sumo' }),
      buildRow('ohp', 'ohp', 'Military Press', exerciseId === 'ohp'),
      buildRow('pullup', 'pullup', 'Trazioni alla Sbarra', exerciseId === 'pullup'),
      buildRow('crunch-chest', 'crunch', 'Crunch (Braccia Petto)', exerciseId === 'crunch' && (settings.crunchArmPos ?? 'chest') !== 'overhead', { crunchArmPos: 'chest' }),
      buildRow('crunch-overhead', 'crunch', 'Crunch (Sopra Testa)', exerciseId === 'crunch' && settings.crunchArmPos === 'overhead', { crunchArmPos: 'overhead' }),
    ];
  }, [anthro, settings, exerciseId]);

  return (
    <ExpandableCard
      className="lg:col-span-6"
      icon={<Table2 className="w-3.5 h-3.5 text-emerald-600" aria-hidden="true" />}
      title="Confronto ROM & Lavoro sui Fondamentali"
      subtitle={`Riepilogo sulle tue misure (${anthro.heightCm} cm · ${anthro.bodyWeightKg} kg). Clicca una riga per simularla.`}
      summary={`${analysis.name} · ROM ${analysis.totalRomCm.toFixed(1)} cm · ${comparativeRows.length} varianti`}
      expanded={expanded}
      onToggle={onToggle}
    >
      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-slate-200 text-[11px] font-medium text-slate-500">
              <th className="py-2 pr-3">Esercizio</th>
              <th className="py-2 px-3 text-right">ROM Netto</th>
              <th className="py-2 px-3 text-right">Lavoro / Rep</th>
              <th className="py-2 pl-3 text-right">Escursione Angolare</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {comparativeRows.map((row) => {
              const { analysis: rowAnalysis, isActive, workJ } = row;
              const primaryAngle = rowAnalysis.keyAnglesAtPeak[0];
              return (
                <tr
                  key={row.key}
                  onClick={() => onSelectVariant(row.exerciseId, row.patch)}
                  className={`cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-blue-50/70 text-slate-900'
                      : 'hover:bg-slate-50 text-slate-700'
                  }`}
                >
                  <td className="py-2.5 pr-3 font-medium">
                    <span className={isActive ? 'text-blue-700 font-semibold' : ''}>
                      {row.label}
                    </span>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                    {rowAnalysis.totalRomCm.toFixed(1)} cm
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-600">
                    {workJ.toFixed(0)} J
                  </td>
                  <td className="py-2.5 pl-3 text-right font-mono tabular-nums text-slate-700">
                    {primaryAngle ? primaryAngle.rangeLabel : '—'}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Hairline-Divided Selected Exercise Peak Angle Summary */}
      <div className="mt-auto pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 divide-x divide-slate-200/80">
        {analysis.keyAnglesAtPeak.map((item, idx) => (
          <div key={item.label} className={idx === 0 ? 'pr-3' : 'px-3'}>
            <div className="text-[11px] text-slate-500 truncate">{item.label}</div>
            <div className="text-base font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {item.valueDeg.toFixed(0)}°
            </div>
            <div className="text-[11px] font-mono tabular-nums text-slate-500">
              {item.rangeLabel}
            </div>
          </div>
        ))}
      </div>
    </ExpandableCard>
  );
});

export const TelemetryCharts: React.FC<TelemetryChartsProps> = React.memo(({
  exerciseId,
  onSelectVariant,
  anthro,
  settings,
  analysis,
  dynamicSummary: providedDynamicSummary,
  progress,
  onProgressChange,
  expanded: controlledExpanded,
  onToggleExpand,
  expandSignal,
}) => {
  const [chartMode, setChartMode] = useState<ChartMode>('torques');
  const [hoverProgress, setHoverProgress] = useState<number | null>(null);
  const [chartExpanded, setChartExpanded] = useState(true);
  const [tableExpanded, setTableExpanded] = useState(true);

  useEffect(() => {
    if (expandSignal && expandSignal > 0) {
      setChartExpanded(true);
      setTableExpanded(true);
    }
  }, [expandSignal]);

  const isChartOpen = controlledExpanded === false ? false : chartExpanded;
  const isTableOpen = controlledExpanded === false ? false : tableExpanded;
  const toggleChart = () => {
    if (controlledExpanded === false && onToggleExpand) onToggleExpand();
    setChartExpanded((v) => !v);
  };
  const toggleTable = () => {
    if (controlledExpanded === false && onToggleExpand) onToggleExpand();
    setTableExpanded((v) => !v);
  };

  const dynamicSummary = useMemo(
    () => providedDynamicSummary ?? analyzeExerciseDynamics(exerciseId, anthro, settings),
    [providedDynamicSummary, exerciseId, anthro, settings]
  );

  // Sample 50 frames across the repetition cycle [0, 1] only when exercise/anthro/settings change
  const { angleSeries, torqueSeries, maxTorqueScale } = useMemo(() => {
    const samples = 50;
    const frames = Array.from({ length: samples + 1 }, (_, i) =>
      solveExerciseFrame(exerciseId, anthro, settings, i / samples)
    );

    const angleMeta = frames[0].angles.map((a) => ({
      id: a.id,
      label: a.label,
      color: a.color,
    }));

    const aSeries: CurveSeries[] = angleMeta.map((meta) => ({
      ...meta,
      points: frames.map((f) => {
        const found = f.angles.find((a) => a.id === meta.id);
        return {
          t: f.progress,
          val: found ? found.degrees : 0,
        };
      }),
    }));

    const torqueMeta = frames[0].torques.map((tq) => ({
      id: tq.id,
      label: tq.label,
      color: tq.color,
    }));

    let peakVal = 80;
    const tSeries: CurveSeries[] = torqueMeta.map((meta) => ({
      ...meta,
      points: frames.map((f) => {
        const found = f.torques.find((tq) => tq.id === meta.id);
        const val = found ? found.torqueNm : 0;
        if (val > peakVal) peakVal = val;
        return {
          t: f.progress,
          val,
        };
      }),
    }));

    const step = peakVal < 140 ? 20 : 50;
    const roundedMax = Math.max(60, Math.ceil((peakVal * 1.15) / step) * step);

    return {
      angleSeries: aSeries,
      torqueSeries: tSeries,
      maxTorqueScale: roundedMax,
    };
  }, [exerciseId, anthro, settings]);

  const inspectFrame = useMemo(() => {
    const activeT = hoverProgress ?? progress;
    return solveExerciseFrame(exerciseId, anthro, settings, activeT);
  }, [exerciseId, anthro, settings, progress, hoverProgress]);

  const chartW = 540;
  const chartH = 200;
  const padL = 46;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = chartW - padL - padR;
  const plotH = chartH - padT - padB;

  const activeSeries = chartMode === 'angles' ? angleSeries : torqueSeries;
  const yMax = chartMode === 'angles' ? 180 : maxTorqueScale;

  const toX = (t: number) => padL + t * plotW;
  const toY = (val: number) =>
    padT + (1 - Math.min(yMax, Math.max(0, val)) / yMax) * plotH;

  const yTicks = useMemo(() => {
    if (chartMode === 'angles') return [0, 45, 90, 135, 180];
    return [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(yMax * f));
  }, [chartMode, yMax]);

  const getChartTFromEvent = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const relX = ((e.clientX - rect.left) / rect.width) * chartW;
    return Math.max(0, Math.min(1, (relX - padL) / plotW));
  };

  const handleChartClick = (e: React.MouseEvent<SVGSVGElement>) => {
    onProgressChange(getChartTFromEvent(e));
  };

  const handleChartMove = (e: React.MouseEvent<SVGSVGElement>) => {
    setHoverProgress(getChartTFromEvent(e));
  };

  const primaryPeakTorque = useMemo(() => {
    return [...dynamicSummary.peakTorques].sort((a, b) => b.peakNm - a.peakNm)[0];
  }, [dynamicSummary.peakTorques]);

  const displayProgress = hoverProgress ?? progress;

  return (
    <div id="analisi-rom" className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Joint Angles OR Joint Torques & Sticking Point Chart */}
      <ExpandableCard
        className="lg:col-span-6"
        icon={<BarChart3 className="w-3.5 h-3.5 text-blue-600" aria-hidden="true" />}
        title={
          chartMode === 'angles'
            ? 'Curva Angoli Articolari nel Ciclo'
            : 'Coppie Articolari (N·m) & Sticking Point'
        }
        subtitle={
          chartMode === 'angles'
            ? 'Passa o clicca sul grafico per ispezionare qualsiasi istante.'
            : `Carico effettivo ${dynamicSummary.effectiveLoadKg} kg (peso ${anthro.bodyWeightKg} kg).`
        }
        summary={`Lavoro ${dynamicSummary.mechanicalWorkJ.toFixed(0)} J · Sticking ${(
          dynamicSummary.stickingPointProgress * 100
        ).toFixed(0)}% · Picco ${primaryPeakTorque ? primaryPeakTorque.peakNm.toFixed(0) : '0'} N·m`}
        expanded={isChartOpen}
        onToggle={toggleChart}
        headerRight={
          <div className="flex items-center gap-0.5 p-0.5 bg-slate-100 rounded-lg shrink-0">
            <button
              type="button"
              onClick={() => setChartMode('torques')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMode === 'torques'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Coppie (N·m)
            </button>
            <button
              type="button"
              onClick={() => setChartMode('angles')}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMode === 'angles'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Angoli (°)
            </button>
          </div>
        }
      >

        {/* Live Interactive Legend */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="flex flex-wrap items-center gap-3.5">
            {activeSeries.map((s) => {
              const curVal =
                chartMode === 'angles'
                  ? inspectFrame.angles.find((a) => a.id === s.id)?.degrees ?? 0
                  : inspectFrame.torques.find((t) => t.id === s.id)?.torqueNm ?? 0;
              return (
                <div key={s.id} className="flex items-center gap-1.5">
                  <span
                    className="inline-block w-3 h-0.5 rounded-full"
                    style={{ backgroundColor: s.color }}
                    aria-hidden="true"
                  />
                  <span>{s.label}:</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {chartMode === 'angles' ? `${curVal.toFixed(0)}°` : `${curVal.toFixed(0)} N·m`}
                  </span>
                </div>
              );
            })}
          </div>

          {chartMode === 'torques' && (
            <button
              type="button"
              onClick={() => onProgressChange(dynamicSummary.stickingPointProgress)}
              className="inline-flex items-center gap-1 text-xs font-medium text-rose-700 hover:text-rose-800 hover:underline underline-offset-2 whitespace-nowrap shrink-0"
            >
              <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
              Sticking ({(dynamicSummary.stickingPointProgress * 100).toFixed(0)}%)
            </button>
          )}
        </div>

        <svg
          viewBox={`0 0 ${chartW} ${chartH}`}
          onClick={handleChartClick}
          onMouseMove={handleChartMove}
          onMouseLeave={() => setHoverProgress(null)}
          className="w-full h-auto cursor-crosshair select-none"
          role="img"
          aria-label={
            chartMode === 'angles'
              ? 'Grafico angoli articolari lungo la ripetizione'
              : 'Grafico coppie articolari N·m e sticking point lungo la ripetizione'
          }
        >
          <StaticPlotLayers
            chartW={chartW}
            chartH={chartH}
            padL={padL}
            padR={padR}
            padT={padT}
            padB={padB}
            plotW={plotW}
            plotH={plotH}
            chartMode={chartMode}
            yMax={yMax}
            yTicks={yTicks}
            activeSeries={activeSeries}
            stickingPointProgress={dynamicSummary.stickingPointProgress}
          />

          {/* Hover Crosshair & Active Playhead Scrub Cursor */}
          {hoverProgress !== null && (
            <line
              x1={toX(hoverProgress)}
              y1={padT}
              x2={toX(hoverProgress)}
              y2={chartH - padB}
              stroke="#64748B"
              strokeWidth={1}
              strokeDasharray="2 2"
            />
          )}

          <line
            x1={toX(displayProgress)}
            y1={padT}
            x2={toX(displayProgress)}
            y2={chartH - padB}
            stroke="#0F172A"
            strokeWidth={1.5}
          />
          {activeSeries.map((s) => {
            const curVal =
              chartMode === 'angles'
                ? inspectFrame.angles.find((a) => a.id === s.id)?.degrees ?? 0
                : inspectFrame.torques.find((t) => t.id === s.id)?.torqueNm ?? 0;
            return (
              <circle
                key={s.id}
                cx={toX(displayProgress)}
                cy={toY(curVal)}
                r={4}
                fill={s.color}
                stroke="#FFFFFF"
                strokeWidth={1.5}
              />
            );
          })}
        </svg>

        {/* Hairline-Divided Quantitative Strip */}
        <div className="grid grid-cols-3 divide-x divide-slate-200/80 py-2.5 border-y border-slate-100">
          {(() => {
            const totalJ = Math.round(dynamicSummary.mechanicalWorkJ);
            const extJ = Math.round(dynamicSummary.externalWorkJ);
            const bodyJ = Math.max(0, totalJ - extJ);
            return (
              <div className="pr-3">
                <div className="text-[11px] text-slate-500">Lavoro Concentrico</div>
                <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
                  {totalJ}
                  <span className="text-[11px] font-normal text-slate-400 ml-1">J / rep</span>
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500 mt-0.5 truncate">
                  {extJ >= 1 ? `${extJ} carico + ${bodyJ} corpo` : `${bodyJ} J corpo`}
                </div>
              </div>
            );
          })()}

          <div className="px-3">
            <div className="text-[11px] text-slate-500">Sticking Point</div>
            <div className="text-sm font-mono font-semibold tabular-nums text-rose-700 mt-0.5">
              {(dynamicSummary.stickingPointProgress * 100).toFixed(0)}%{' '}
              <span className="text-[11px] font-normal text-slate-500">
                ({dynamicSummary.stickingPointBarCm.toFixed(0)} cm)
              </span>
            </div>
          </div>

          <div className="pl-3">
            <div className="text-[11px] text-slate-500 truncate">
              Picco {primaryPeakTorque ? primaryPeakTorque.label.split(' ')[0] : 'Coppia'}
            </div>
            <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
              {primaryPeakTorque ? primaryPeakTorque.peakNm.toFixed(0) : '0'}
              <span className="text-[11px] font-normal text-slate-400 ml-1">N·m</span>
            </div>
          </div>
        </div>

        {/* Lever insight callout */}
        <p className="text-xs text-slate-600 leading-relaxed">{analysis.leverRatioNote}</p>
      </ExpandableCard>

      {/* Right: Comparative ROM & Work Table across all gym exercises */}
      <ComparativeTableCard
        exerciseId={exerciseId}
        anthro={anthro}
        settings={settings}
        analysis={analysis}
        expanded={isTableOpen}
        onToggle={toggleTable}
        onSelectVariant={onSelectVariant}
      />
    </div>
  );
});
