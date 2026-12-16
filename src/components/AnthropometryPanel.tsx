import React, { useState } from 'react';
import { RotateCcw, Calculator, ChevronDown } from 'lucide-react';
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

const SEGMENT_GROUPS: { title: string; fields: SegmentField[] }[] = [
  {
    title: 'Statura & Massa',
    fields: [
      { key: 'heightCm', label: 'Altezza Totale', hint: 'A piedi scalzi', min: 145, max: 210, unit: 'cm' },
      { key: 'bodyWeightKg', label: 'Peso Corporeo', hint: 'Coppie & trazioni', min: 45, max: 145, unit: 'kg' },
    ],
  },
  {
    title: 'Arti Inferiori',
    fields: [
      { key: 'femurCm', label: 'Femore', hint: 'Trocantere → ginocchio', min: 30, max: 58, unit: 'cm' },
      { key: 'tibiaCm', label: 'Tibia', hint: 'Ginocchio → malleolo', min: 30, max: 54, unit: 'cm' },
    ],
  },
  {
    title: 'Tronco & Arti Superiori',
    fields: [
      { key: 'torsoCm', label: 'Busto', hint: 'Bacino → acromion', min: 40, max: 68, unit: 'cm' },
      { key: 'upperArmCm', label: 'Braccio (Omero)', hint: 'Spalla → gomito', min: 24, max: 42, unit: 'cm' },
      { key: 'forearmCm', label: 'Avambraccio', hint: 'Gomito → mano', min: 20, max: 36, unit: 'cm' },
      { key: 'shoulderWidthCm', label: 'Larghezza Spalle', hint: 'Biacromiale', min: 34, max: 54, unit: 'cm' },
      { key: 'chestDepthCm', label: 'Spessore Torace', hint: 'Schiena → sterno', min: 16, max: 34, unit: 'cm' },
    ],
  },
];

const ALL_FIELDS = SEGMENT_GROUPS.flatMap((g) => g.fields);

const PRESET_SHORT_LABELS: Record<string, string> = {
  average: 'Media (176 cm)',
  'long-femur': 'Femori Lunghi',
  'short-femur': 'Femori Corti',
  'tall-reach': 'Alto (190 cm)',
};

export const AnthropometryPanel: React.FC<AnthropometryPanelProps> = React.memo(({
  value,
  onChange,
  onReset,
}) => {
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    'Statura & Massa': true,
    'Arti Inferiori': true,
    'Tronco & Arti Superiori': false,
  });

  const toggleGroup = (title: string) => {
    setOpenGroups((prev) => ({ ...prev, [title]: !prev[title] }));
  };

  const handleFieldChange = (key: keyof Anthropometrics, num: number) => {
    const field = ALL_FIELDS.find((f) => f.key === key);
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

  const isPresetActive = (vals: Anthropometrics) =>
    vals.heightCm === value.heightCm &&
    vals.femurCm === value.femurCm &&
    vals.torsoCm === value.torsoCm;

  const groupSummaries: Record<string, string> = {
    'Statura & Massa': `${value.heightCm} cm · ${value.bodyWeightKg} kg`,
    'Arti Inferiori': `F ${value.femurCm} · T ${value.tibiaCm} cm`,
    'Tronco & Arti Superiori': `Busto ${value.torsoCm} · Arto ${totalArmCm} cm`,
  };

  return (
    <div id="antropometria" className="flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 tracking-tight">
            Profilo Antropometrico
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Personalizza segmenti ossei (cm) e massa corporea (kg).
          </p>
        </div>
        <button
          type="button"
          onClick={onReset}
          title="Ripristina valori standard"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
          Reset
        </button>
      </div>

      {/* Quick Presets as Tactile Buttons + Auto-Estimate */}
      <div className="flex flex-col gap-2.5 pt-3 border-t border-slate-100">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-800">Profili Rapidi</span>
          <button
            type="button"
            onClick={handleAutoEstimate}
            title="Ricalcola i segmenti dalle proporzioni medie per la tua altezza"
            className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700 hover:underline underline-offset-2 whitespace-nowrap shrink-0"
          >
            <Calculator className="w-3.5 h-3.5" aria-hidden="true" />
            Stima da Altezza
          </button>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {ANTHROPOMETRIC_PRESETS.map((preset) => {
            const active = isPresetActive(preset.values);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChange({ ...preset.values })}
                className={`px-2.5 py-2 text-xs font-medium rounded-lg border text-left transition-colors truncate ${
                  active
                    ? 'bg-blue-50/80 border-blue-600 text-blue-900'
                    : 'bg-white border-slate-200 text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                }`}
              >
                {PRESET_SHORT_LABELS[preset.id] ?? preset.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Derived Anthropometric Indices (Hairline-divided strip, no nested card box) */}
      <div className="py-3 border-y border-slate-100 grid grid-cols-3 divide-x divide-slate-200/80 text-center">
        <div className="px-1">
          <div className="text-[11px] text-slate-500">Femore / Busto</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
            {femurTorsoRatio.toFixed(2)}
          </div>
        </div>
        <div className="px-1">
          <div className="text-[11px] text-slate-500">Arto Inf.</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
            {legLengthCm} <span className="text-[11px] font-normal text-slate-400">cm</span>
          </div>
        </div>
        <div className="px-1">
          <div className="text-[11px] text-slate-500">Indice Ape</div>
          <div className="text-sm font-mono font-semibold tabular-nums text-slate-900 mt-0.5">
            {armHeightRatio.toFixed(2)}
          </div>
        </div>
      </div>

      {/* Grouped Collapsible Precision Segment Sliders */}
      <div className="flex flex-col gap-3.5">
        {SEGMENT_GROUPS.map((group, gIdx) => {
          const isOpen = openGroups[group.title] ?? true;
          return (
            <div
              key={group.title}
              className={`flex flex-col ${gIdx > 0 ? 'pt-3 border-t border-slate-100' : ''}`}
            >
              <button
                type="button"
                onClick={() => toggleGroup(group.title)}
                aria-expanded={isOpen}
                className="w-full flex items-center justify-between gap-2 py-1 text-left group rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
              >
                <span className="text-xs font-semibold text-slate-800 group-hover:text-blue-700 transition-colors">
                  {group.title}
                </span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  {!isOpen && (
                    <span className="text-[11px] font-mono tabular-nums text-slate-500">
                      {groupSummaries[group.title]}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-slate-400 group-hover:text-slate-700 transition-transform duration-150 ${
                      isOpen ? 'rotate-180' : 'rotate-0'
                    }`}
                    aria-hidden="true"
                  />
                </span>
              </button>

              {isOpen && (
                <div className="flex flex-col gap-3.5 mt-3">
                  {group.fields.map((field) => {
                    const val = value[field.key];
                    const pct = Math.max(
                      0,
                      Math.min(100, ((val - field.min) / (field.max - field.min)) * 100)
                    );
                    return (
                      <div key={field.key} className="flex flex-col gap-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <label
                            htmlFor={`input-${field.key}`}
                            className="text-xs font-medium text-slate-700 truncate"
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
                              className="w-13 px-1.5 py-0.5 text-right text-xs font-mono font-semibold tabular-nums text-slate-900 bg-slate-50 border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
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
                          style={{ '--slider-pct': `${pct}%` } as React.CSSProperties}
                          onChange={(e) => handleFieldChange(field.key, Number(e.target.value))}
                          className="kin-slider w-full"
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
});
