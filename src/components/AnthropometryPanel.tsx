import React from 'react';
import { RotateCcw, Calculator } from 'lucide-react';
import {
  ANTHROPOMETRIC_PRESETS,
  estimateFromHeight,
} from '../biomechanics/kinematics';
import { Anthropometrics } from '../biomechanics/types';

interface AnthropometryPanelProps {
  value: Anthropometrics;
  onChange: (next: Anthropometrics) => void;
  onReset: () => void;
}

interface SegmentField {
  key: keyof Anthropometrics;
  label: string;
  hint: string;
  min: number;
  max: number;
  unit?: 'cm' | 'kg';
}

const SEGMENT_FIELDS: SegmentField[] = [
  { key: 'heightCm', label: 'Altezza Totale', hint: 'Statura a piedi scalzi', min: 145, max: 210, unit: 'cm' },
  { key: 'bodyWeightKg', label: 'Peso Corporeo', hint: 'Massa per calcolo coppie & trazioni', min: 45, max: 145, unit: 'kg' },
  { key: 'femurCm', label: 'Lunghezza Femore', hint: 'Trocantere → ginocchio', min: 30, max: 58, unit: 'cm' },
  { key: 'tibiaCm', label: 'Lunghezza Tibia', hint: 'Ginocchio → malleolo', min: 30, max: 54, unit: 'cm' },
  { key: 'torsoCm', label: 'Lunghezza Busto', hint: 'Bacino → spalla (acromion)', min: 40, max: 68, unit: 'cm' },
  { key: 'upperArmCm', label: 'Braccio (Omero)', hint: 'Spalla → gomito', min: 24, max: 42, unit: 'cm' },
  { key: 'forearmCm', label: 'Avambraccio', hint: 'Gomito → centro mano', min: 20, max: 36, unit: 'cm' },
  { key: 'shoulderWidthCm', label: 'Larghezza Spalle', hint: 'Distanza biacromiale', min: 34, max: 54, unit: 'cm' },
  { key: 'chestDepthCm', label: 'Spessore Torace', hint: 'Schiena → sterno (per panca)', min: 16, max: 34, unit: 'cm' },
];

export const AnthropometryPanel: React.FC<AnthropometryPanelProps> = ({
  value,
  onChange,
  onReset,
}) => {
  const handleFieldChange = (key: keyof Anthropometrics, num: number) => {
    const field = SEGMENT_FIELDS.find((f) => f.key === key);
    if (!field) return;
    const clamped = Math.max(field.min, Math.min(field.max, Math.round(num)));
    onChange({ ...value, [key]: clamped });
  };

  const handleAutoEstimate = () => {
    onChange(estimateFromHeight(value.heightCm, value.bodyWeightKg));
  };

  const femurTorsoRatio = value.femurCm / value.torsoCm;
  const totalArmCm = value.upperArmCm + value.forearmCm;
  const legLengthCm = value.femurCm + value.tibiaCm;
  const armHeightRatio = (totalArmCm * 2 + value.shoulderWidthCm) / value.heightCm;

  return (
    <section
      id="antropometria"
      aria-label="Misure Antropometriche"
      className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col gap-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 tracking-tight">
            Profilo Antropometrico
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Inserisci i tuoi segmenti corporei (cm) e peso (kg).
          </p>
        </div>
        <button
          type="button"
          onClick={onReset}
          title="Ripristina valori standard"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Reset
        </button>
      </div>

      {/* Quick Presets */}
      <div className="flex flex-col gap-2">
        <label htmlFor="preset-select" className="text-xs font-medium text-slate-700">
          Profilo Rapido
        </label>
        <div className="flex items-center gap-2">
          <select
            id="preset-select"
            value=""
            onChange={(e) => {
              const found = ANTHROPOMETRIC_PRESETS.find((p) => p.id === e.target.value);
              if (found) onChange({ ...found.values });
            }}
            className="w-full px-3 py-2 text-xs font-medium text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
          >
            <option value="" disabled>
              Carica un profilo di esempio...
            </option>
            {ANTHROPOMETRIC_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={handleAutoEstimate}
            title="Stima i segmenti automaticamente dall'altezza"
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
            Stima da Altezza
          </button>
        </div>
      </div>

      {/* Derived Anthropometric Indices (Clean unboxed metadata) */}
      <div className="py-2.5 px-3 bg-slate-50 border border-slate-200/80 rounded-lg grid grid-cols-3 gap-2 text-center">
        <div>
          <div className="text-[11px] text-slate-500">Femore / Busto</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
            {femurTorsoRatio.toFixed(2)}
          </div>
        </div>
        <div className="border-x border-slate-200">
          <div className="text-[11px] text-slate-500">Arto Inf.</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
            {legLengthCm} <span className="text-[11px] font-normal text-slate-500">cm</span>
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate-500">Indice Ape</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
            {armHeightRatio.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Precision Segment Sliders */}
      <div className="flex flex-col gap-4 pt-1">
        {SEGMENT_FIELDS.map((field) => {
          const val = value[field.key];
          return (
            <div key={field.key} className="flex flex-col gap-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <label
                  htmlFor={`input-${field.key}`}
                  className="text-xs font-medium text-slate-800"
                >
                  {field.label}
                  <span className="text-[11px] font-normal text-slate-400 ml-1.5">
                    {field.hint}
                  </span>
                </label>
                <div className="flex items-center gap-1 shrink-0">
                  <input
                    id={`input-${field.key}`}
                    type="number"
                    min={field.min}
                    max={field.max}
                    value={val}
                    onChange={(e) => {
                      const parsed = Number(e.target.value);
                      if (!Number.isNaN(parsed)) handleFieldChange(field.key, parsed);
                    }}
                    className="w-14 px-1.5 py-0.5 text-right text-xs font-mono font-semibold tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-blue-600"
                  />
                  <span className="text-[11px] font-mono text-slate-400 w-5 text-left">
                    {field.unit ?? 'cm'}
                  </span>
                </div>
              </div>
              <input
                type="range"
                aria-label={field.label}
                min={field.min}
                max={field.max}
                step={1}
                value={val}
                onChange={(e) => handleFieldChange(field.key, Number(e.target.value))}
                className="kin-slider w-full"
              />
            </div>
          );
        })}
      </div>
    </section>
  );
};
