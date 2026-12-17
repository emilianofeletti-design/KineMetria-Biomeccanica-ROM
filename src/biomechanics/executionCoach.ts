import {
  EXERCISE_BIOMECHANICS_RULES,
  FAULT_CATEGORY_LABELS,
  FaultCategory,
  getActiveFaults,
  getFaultOptionsForExercise,
  PATTERN_FAULT_CATALOG,
  withAppliedTechnicalFaults,
} from './biomechanicsRules';
import { ALL_EXERCISES, presetToGripWidthCm } from './kinematics';
import {
  Anthropometrics,
  BenchArch,
  BenchGrip,
  CrunchArmPosition,
  DeadliftStyle,
  ExerciseId,
  ExerciseSettings,
  PullupGrip,
  SquatBarPosition,
  SquatDepth,
  TechnicalFaultId,
} from './types';

export interface ExecutionSimulationResult {
  exerciseId: ExerciseId;
  settingsPatch: Partial<ExerciseSettings>;
  appliedFaults: TechnicalFaultId[];
  matchedKeywords: string[];
  summaryTitle: string;
  coachFeedback: string;
  biomechanicalEffects: string[];
  confidence: 'exact' | 'guided' | 'fallback';
  futureCatalogHint?: string;
  suggestedCommands?: string[];
}

export interface GuidedStepChoice {
  id: string;
  label: string;
  detail?: string;
  isActive: boolean;
  isFault?: boolean;
  category?: FaultCategory;
  apply: () => Partial<ExerciseSettings>;
}

export interface GuidedExecutionStep {
  id: 'stance_grip' | 'variant_load' | 'faults';
  stepNumber: number;
  title: string;
  subtitle: string;
  multiSelect?: boolean;
  choices: GuidedStepChoice[];
}

export interface ExecutionTranscriptEntry {
  id: string;
  prompt: string;
  result: ExecutionSimulationResult;
}

const EXERCISE_NAME_BY_ID: Record<ExerciseId, string> = ALL_EXERCISES.reduce(
  (acc, item) => {
    acc[item.id] = item.label;
    return acc;
  },
  {} as Record<ExerciseId, string>
);

const FAULT_DEF_BY_ID = new Map(PATTERN_FAULT_CATALOG.map((item) => [item.id, item]));

function normalizeCommandText(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^\w\s+.,°-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function getGuidedStepsForExercise(
  exerciseId: ExerciseId,
  settings: ExerciseSettings,
  anthro: Anthropometrics
): GuidedExecutionStep[] {
  const rules = EXERCISE_BIOMECHANICS_RULES[exerciseId];
  const activeFaults = getActiveFaults(settings);
  const patternFaults = getFaultOptionsForExercise(exerciseId);

  const stanceGripChoices: GuidedStepChoice[] = [];
  const variantLoadChoices: GuidedStepChoice[] = [];

  if (exerciseId === 'squat') {
    const barPosOpts: Array<{ id: SquatBarPosition; label: string; detail: string }> = [
      { id: 'high', label: 'High-Bar', detail: 'Busto più verticale · focus quadricipiti' },
      { id: 'low', label: 'Low-Bar', detail: 'Leva d’anca maggiore · catena posteriore' },
    ];
    for (const opt of barPosOpts) {
      stanceGripChoices.push({
        id: `bar-${opt.id}`,
        label: opt.label,
        detail: opt.detail,
        isActive: settings.squatBarPos === opt.id,
        apply: () => ({ squatBarPos: opt.id }),
      });
    }

    const stanceOpts = [
      { id: 'stance-narrow', label: 'Stance Stretto', cm: 36, toe: 12 },
      { id: 'stance-mid', label: 'Stance Medio', cm: 48, toe: 20 },
      { id: 'stance-wide', label: 'Stance Largo', cm: 68, toe: 32 },
    ];
    for (const st of stanceOpts) {
      stanceGripChoices.push({
        id: st.id,
        label: st.label,
        detail: `${st.cm} cm`,
        isActive: Math.abs((settings.squatStanceWidthCm || 48) - st.cm) <= 6,
        apply: () => ({ squatStanceWidthCm: st.cm, footAngleDeg: st.toe }),
      });
    }

    const depthOpts: Array<{ id: SquatDepth; label: string }> = [
      { id: 'half', label: 'Mezzo Squat' },
      { id: 'parallel', label: 'Parallelo' },
      { id: 'deep', label: 'ATG Profondo' },
    ];
    for (const d of depthOpts) {
      variantLoadChoices.push({
        id: `depth-${d.id}`,
        label: d.label,
        isActive: settings.squatDepth === d.id,
        apply: () => ({ squatDepth: d.id }),
      });
    }
    variantLoadChoices.push(
      {
        id: 'heel-flat',
        label: 'Scalzo (0 cm)',
        isActive: (settings.squatHeelLiftCm || 0) < 0.5,
        apply: () => ({ squatHeelLiftCm: 0 }),
      },
      {
        id: 'heel-shoe',
        label: 'Scarpa Tacco +2 cm',
        isActive: (settings.squatHeelLiftCm || 0) >= 1.5,
        apply: () => ({ squatHeelLiftCm: 2.0 }),
      }
    );
  } else if (exerciseId === 'bench') {
    const gripOpts: Array<{ id: BenchGrip; label: string }> = [
      { id: 'narrow', label: 'Presa Stretta' },
      { id: 'medium', label: 'Presa Media' },
      { id: 'wide', label: 'Presa Larga' },
    ];
    for (const g of gripOpts) {
      const widthCm = presetToGripWidthCm('bench', g.id, anthro);
      stanceGripChoices.push({
        id: `grip-${g.id}`,
        label: g.label,
        detail: `${widthCm} cm`,
        isActive: settings.benchGrip === g.id,
        apply: () => ({ benchGrip: g.id, benchGripWidthCm: widthCm }),
      });
    }

    const archOpts: Array<{ id: BenchArch; label: string }> = [
      { id: 'flat', label: 'Schiena Piatta' },
      { id: 'moderate', label: 'Arco Moderato' },
      { id: 'high', label: 'Arco Pronunciato' },
    ];
    for (const a of archOpts) {
      variantLoadChoices.push({
        id: `arch-${a.id}`,
        label: a.label,
        isActive: settings.benchArch === a.id,
        apply: () => ({ benchArch: a.id }),
      });
    }
    variantLoadChoices.push(
      {
        id: 'board-0',
        label: 'Al Petto (0 cm)',
        isActive: (settings.benchBoardCm || 0) === 0,
        apply: () => ({ benchBoardCm: 0 }),
      },
      {
        id: 'board-4',
        label: 'Board 4 cm',
        isActive: (settings.benchBoardCm || 0) >= 3,
        apply: () => ({ benchBoardCm: 4 }),
      }
    );
  } else if (exerciseId === 'deadlift') {
    const styleOpts: Array<{ id: DeadliftStyle; label: string; detail: string }> = [
      { id: 'conventional', label: 'Stile Regular', detail: 'Presa esterna alle ginocchia' },
      { id: 'sumo', label: 'Stile Sumo', detail: 'Stance ampio · presa interna' },
    ];
    for (const st of styleOpts) {
      stanceGripChoices.push({
        id: `style-${st.id}`,
        label: st.label,
        detail: st.detail,
        isActive: settings.deadliftStyle === st.id,
        apply: () => ({ deadliftStyle: st.id }),
      });
    }
    stanceGripChoices.push(
      {
        id: 'dl-foot-neutral',
        label: 'Punte Neutre (14°)',
        isActive: Math.abs((settings.footAngleDeg ?? 18) - 14) <= 6,
        apply: () => ({ footAngleDeg: 14 }),
      },
      {
        id: 'dl-foot-out',
        label: 'Punte Extraruotate (32°)',
        isActive: (settings.footAngleDeg ?? 18) >= 28,
        apply: () => ({ footAngleDeg: 32 }),
      }
    );

    variantLoadChoices.push(
      {
        id: 'dl-deficit',
        label: 'Deficit (18 cm)',
        isActive: (settings.deadliftPlateRadiusCm || 22.5) <= 19,
        apply: () => ({ deadliftPlateRadiusCm: 18 }),
      },
      {
        id: 'dl-std',
        label: 'Dischi Standard (22,5 cm)',
        isActive: Math.abs((settings.deadliftPlateRadiusCm || 22.5) - 22.5) < 1.5,
        apply: () => ({ deadliftPlateRadiusCm: 22.5 }),
      },
      {
        id: 'dl-blocks',
        label: 'Dai Blocchi (27 cm)',
        isActive: (settings.deadliftPlateRadiusCm || 22.5) >= 26,
        apply: () => ({ deadliftPlateRadiusCm: 27 }),
      }
    );
  } else if (exerciseId === 'ohp') {
    const gripOpts: Array<{ id: BenchGrip; label: string }> = [
      { id: 'narrow', label: 'Presa Stretta' },
      { id: 'medium', label: 'Presa Media' },
      { id: 'wide', label: 'Presa Larga' },
    ];
    for (const g of gripOpts) {
      const widthCm = presetToGripWidthCm('ohp', g.id, anthro);
      stanceGripChoices.push({
        id: `ohp-grip-${g.id}`,
        label: g.label,
        detail: `${widthCm} cm`,
        isActive: settings.ohpGrip === g.id,
        apply: () => ({ ohpGrip: g.id, ohpGripWidthCm: widthCm }),
      });
    }

    const loadOpts = [40, 60, 80, 100];
    for (const kg of loadOpts) {
      variantLoadChoices.push({
        id: `ohp-load-${kg}`,
        label: `${kg} kg`,
        isActive: Math.abs((settings.barbellLoadKg || 60) - kg) <= 5,
        apply: () => ({ barbellLoadKg: kg }),
      });
    }
  } else if (exerciseId === 'pullup') {
    const gripOpts: Array<{ id: PullupGrip; label: string }> = [
      { id: 'narrow', label: 'Presa Stretta' },
      { id: 'shoulder', label: 'Presa Spalle' },
      { id: 'wide', label: 'Presa Larga' },
    ];
    for (const g of gripOpts) {
      const widthCm = presetToGripWidthCm('pullup', g.id, anthro);
      stanceGripChoices.push({
        id: `pull-grip-${g.id}`,
        label: g.label,
        detail: `${widthCm} cm`,
        isActive: settings.pullupGrip === g.id,
        apply: () => ({ pullupGrip: g.id, pullupGripWidthCm: widthCm }),
      });
    }

    const addedOpts = [0, 10, 20, 35];
    for (const kg of addedOpts) {
      variantLoadChoices.push({
        id: `pull-kg-${kg}`,
        label: kg === 0 ? 'Corpo Libero' : `Zavorra +${kg} kg`,
        isActive: Math.abs((settings.pullupAddedKg || 0) - kg) <= 3,
        apply: () => ({ pullupAddedKg: kg }),
      });
    }
  } else {
    // Crunch
    const armOpts: Array<{ id: CrunchArmPosition; label: string; detail: string }> = [
      { id: 'chest', label: 'Braccia al Petto', detail: 'Leva ridotta · carico progressivo' },
      { id: 'head', label: 'Mani alla Nuca', detail: 'Leva intermedia' },
      { id: 'overhead', label: 'Sopra la Testa', detail: 'Braccio di leva massimo' },
    ];
    for (const a of armOpts) {
      stanceGripChoices.push({
        id: `crunch-arm-${a.id}`,
        label: a.label,
        detail: a.detail,
        isActive: (settings.crunchArmPos ?? 'chest') === a.id,
        apply: () => ({ crunchArmPos: a.id }),
      });
    }

    const addedOpts = [0, 5, 10, 20];
    for (const kg of addedOpts) {
      variantLoadChoices.push({
        id: `crunch-kg-${kg}`,
        label: kg === 0 ? 'Corpo Libero' : `Disco +${kg} kg`,
        isActive: Math.abs((settings.crunchAddedKg ?? 0) - kg) <= 2,
        apply: () => ({ crunchAddedKg: kg }),
      });
    }
  }

  // Add barbell load presets for squat / bench / deadlift if space allows
  if (exerciseId === 'squat' || exerciseId === 'bench' || exerciseId === 'deadlift') {
    for (const kg of [60, 100, 140]) {
      variantLoadChoices.push({
        id: `load-${kg}`,
        label: `${kg} kg`,
        isActive: Math.abs((settings.barbellLoadKg || 100) - kg) <= 8,
        apply: () => ({ barbellLoadKg: kg }),
      });
    }
  }

  const faultChoices: GuidedStepChoice[] = [
    {
      id: 'fault-none',
      label: 'Esecuzione Corretta',
      detail: 'Allineamento articolare ottimale senza compensi',
      isActive: activeFaults.length === 0,
      isFault: false,
      apply: () => ({ technicalFault: 'none', activeFaults: [] }),
    },
    ...patternFaults.map((f) => {
      const isSelected = activeFaults.includes(f.id);
      return {
        id: `fault-${f.id}`,
        label: f.shortLabel,
        detail: `${FAULT_CATEGORY_LABELS[f.category]} · ${f.mechanicalNote}`,
        isActive: isSelected,
        isFault: true,
        category: f.category,
        apply: () => {
          const next = isSelected
            ? activeFaults.filter((id) => id !== f.id)
            : [...activeFaults, f.id];
          const patched = withAppliedTechnicalFaults(settings, next);
          return {
            technicalFault: patched.technicalFault,
            activeFaults: patched.activeFaults,
          };
        },
      };
    }),
  ];

  const patternHint = rules.isPressPattern
    ? 'Regola spinta: polso in verticale sul gomito durante tutta la traiettoria'
    : rules.isPullPattern
    ? 'Regola tirata: gomiti allineati nel piano scapolare per massimo gran dorsale'
    : 'Regola pattern condivisa su appoggio e leva articolare';

  return [
    {
      id: 'stance_grip',
      stepNumber: 1,
      title: exerciseId === 'crunch' ? 'Posizione Braccia' : 'Presa & Stance',
      subtitle: patternHint,
      choices: stanceGripChoices,
    },
    {
      id: 'variant_load',
      stepNumber: 2,
      title: 'Variante & Carico',
      subtitle: 'Adatta geometria del gesto e carico esterno simulato',
      choices: variantLoadChoices,
    },
    {
      id: 'faults',
      stepNumber: 3,
      title: 'Errori Tecnici (Combinabili)',
      subtitle: 'Attiva uno o più errori insieme per osservare leve e sovraccarichi',
      multiSelect: true,
      choices: faultChoices,
    },
  ];
}

interface FaultKeywordPattern {
  id: TechnicalFaultId;
  patterns: RegExp[];
  tag: string;
}

const FAULT_KEYWORD_PATTERNS: FaultKeywordPattern[] = [
  {
    id: 'knee_valgus',
    patterns: [/\bvalg/, /ginocchi[ao]\s*(in\s*)?dentr/, /ginocchi[ao]\s*chiu/, /croll[ao]\s*ginocch/],
    tag: 'valgismo ginocchia',
  },
  {
    id: 'knee_varus',
    patterns: [/\bvar[oi]\b/, /ginocchi[ao]\s*(tropp[oa]\s*)?fuori/, /aperture?\s*eccessiv/],
    tag: 'varo ginocchia',
  },
  {
    id: 'butt_wink',
    patterns: [/butt\s*wink/, /retroversion/, /scodinzol/, /arrotond.*\bbuc/],
    tag: 'butt wink',
  },
  {
    id: 'good_morning_squat',
    patterns: [/schienat/, /good\s*morning/, /alza.*\s*anche/, /sedere\s*prim/],
    tag: 'squat schienato',
  },
  {
    id: 'heel_rise',
    patterns: [/tallon[ei]\s*(alzat|staccat|sollev)/, /(stacc|alza|sollev).*\s*tallon/],
    tag: 'talloni alzati',
  },
  {
    id: 'forward_lean_shift',
    patterns: [
      /(?:peso|baricentr[oi]|carico)\s*(in\s*)?avant/,
      /sbilanci.*\s*avant/,
      /sulle\s*punt/,
    ],
    tag: 'peso in avanti',
  },
  {
    id: 'backward_heel_shift',
    patterns: [
      /(?:peso|baricentr[oi]|carico)\s*(sui\s*tallon|indietr)/,
      /punte\s*alzat/,
      /sbilanci.*\s*indietr/,
    ],
    tag: 'peso sui talloni',
  },
  {
    id: 'lumbar_rounding',
    patterns: [/schiena\s*curv/, /lombare?\s*(curv|arrotond)/, /arrotond.*\s*(schiena|lomb)/, /\bgobba\b/],
    tag: 'arrotondamento lombare',
  },
  {
    id: 'bar_drift',
    patterns: [/bilanciere\s*lontan/, /barra\s*lontan/, /\bderiva\b/, /stacc.*\s*tibi/],
    tag: 'bilanciere lontano',
  },
  {
    id: 'hip_shoot_early',
    patterns: [
      /scodat/,
      /anche\s*alt[ea]/,
      /fianch[io].*\bsalg/,
      /anche.*\bprim/,
      /part[ei]\s*(con\s*il\s*|di\s*)?sedere/,
      /sedere\s*(subito|prim)/,
    ],
    tag: 'scodata / anche alte',
  },
  {
    id: 'lumbar_hyperext_hinge',
    patterns: [
      /iperestension.*\s*chiusur/,
      /sbandier.*\s*indietr/,
      /schiena.*\s*(indietr|dietro).*\s*(chiusur|stacc)/,
      /iperestend.*\s*chiusur/,
    ],
    tag: 'iperestensione in chiusura',
  },
  {
    id: 'shrugged_deadlift',
    patterns: [
      /scrollat/,
      /spalle\s*(incassat|alz|sollev)/,
      /braccia\s*fless/,
      /tirat[ae]\s*(di\s*)?bracci/,
      /pieg[ao]\s*(i\s*)?gomit.*\s*stacc/,
    ],
    tag: 'spalle scrollate / gomiti flessi',
  },
  {
    id: 'elbow_flare_90',
    patterns: [/gomit[oi]\s*larg/, /gomit[oi]\s*apert/, /90\s*(°|gradi)?/, /\bflare\b/, /apri.*\s*gomit/],
    tag: 'gomiti larghi 90°',
  },
  {
    id: 'excessive_tuck',
    patterns: [/excessive\s*tuck/, /under\s*tuck/, /gomit[oi]\s*(tropp[oi]\s*)?chius/, /serr[ai].*\s*gomit/, /gomit[oi]\s*strett/],
    tag: 'gomiti troppo chiusi',
  },
  {
    id: 'wrist_collapse',
    patterns: [/pols[oi]\s*(piegat|croll|fuori|ced|estesi|rotti)/, /fuori\s*linea/, /extracors/, /\bpols[oi]\b/],
    tag: 'polsi / gomiti fuori linea',
  },
  {
    id: 'glutes_off_bench',
    patterns: [
      /glutei\s*(alz|stacc|sollev)/,
      /(stacc|alza|sollev).*\s*(glutei|sedere)/,
      /sedere\s*(alz|stacc|sollev)/,
    ],
    tag: 'glutei staccati',
  },
  {
    id: 'head_lift_bench',
    patterns: [/testa\s*(alzat|sollevat|staccat)/, /(alza|sollev|stacc).*\s*(testa|capo)/, /guard.*\s*petto/],
    tag: 'testa alzata',
  },
  {
    id: 'chest_bounce',
    patterns: [/rimbalz/, /sbatt.*\s*pett/, /no\s*ferm/],
    tag: 'rimbalzo al petto',
  },
  {
    id: 'protracted_shoulders',
    patterns: [
      /spalle\s*(alz|protratt|antepost|avant|chiuse)/,
      /perd\w*\s*(le\s*)?scapol/,
      /scapol[ea]\s*apert/,
      /alza.*\s*spall/,
    ],
    tag: 'spalle protratte/alzate',
  },
  {
    id: 'lumbar_hyperext',
    patterns: [/iperestension(?!.*\s*chiusur)/, /inarca.*\s*(schiena|lomb)/, /schiena\s*indietr/, /arco\s*eccessiv/],
    tag: 'iperestensione lombare',
  },
  {
    id: 'bar_forward',
    patterns: [
      /bilanciere\s*(in\s*)?avant/,
      /barra\s*(in\s*)?avant/,
      /sping\w*\s*(in\s*)?avant/,
      /lontan\w*\s*(dal\s*)?(viso|facc)/,
      /fuori\s*asse/,
    ],
    tag: 'bilanciere avanti',
  },
  {
    id: 'elbow_drop_press',
    patterns: [
      /gomit[oi]\s*(bass[oi]|arretr|cadent)/,
      /gomit[oi]\s*(in\s*)?indietr/,
      /gomit[oi]\s*dietr/,
      /pols.*\s*obliqu/,
    ],
    tag: 'gomiti arretrati',
  },
  {
    id: 'knees_push_press',
    patterns: [
      /push\s*press/,
      /spint[ae]\s*(con\s*le\s*|di\s*)?gamb/,
      /slancio\s*(con\s*le\s*|di\s*)?(ginocch|gamb)/,
      /pieg[ao]\s*(le\s*)?ginocch/,
      /uso\s*gamb/,
    ],
    tag: 'spinta gambe (push press)',
  },
  {
    id: 'neck_poke',
    patterns: [
      /mento\s*avant/,
      /testa\s*(in\s*)?avant/,
      /collo\s*(in\s*)?avant/,
      /(sporg|allung).*\s*(test|coll|ment)/,
    ],
    tag: 'protrazione collo',
  },
  {
    id: 'kipping_swing',
    patterns: [/oscill/, /kipping/, /\bslancio\b(?!.*\s*(bracc|gomit|ginocch))/, /dondol/],
    tag: 'oscillazione kipping',
  },
  {
    id: 'biceps_arm_pull',
    patterns: [/solo\s*(di\s*)?bracci/, /tira.*\s*bracci/, /\bbicipit/, /gomiti\s*alti/, /senza\s*dorsal/],
    tag: 'trazione solo di braccia',
  },
  {
    id: 'chin_only_short_pull',
    patterns: [/chiusura\s*cort/, /solo\s*(al\s*)?ment/, /non\s*sal.*\s*tutt/, /non\s*arriva.*\s*pett/],
    tag: 'chiusura corta al mento',
  },
  {
    id: 'lumbar_hyperext_pull',
    patterns: [
      /sella\s*lomb/,
      /gambe\s*(in\s*)?dietr/,
      /incroc.*\s*pied/,
      /piedi\s*dietro/,
      /inarca.*\s*(trazion|lomb)/,
    ],
    tag: 'sella lombare (piedi dietro)',
  },
  {
    id: 'hip_flexor_situp',
    patterns: [/sit\s*up/, /ileopsoas/, /blocco\s*dritt/, /stacca.*\s*lomb/],
    tag: 'sit-up flessori anca',
  },
  {
    id: 'neck_pull',
    patterns: [/tira.*\s*coll/, /tira.*\s*test/, /mento.*\s*pett/],
    tag: 'trazione cervicale',
  },
  {
    id: 'pelvis_lift_crunch',
    patterns: [/bacin[oi]\s*(alz|sollev|stacc)/, /(stacc|alza|sollev).*\s*bacin/, /ponte\s*crunch/],
    tag: 'bacino alzato',
  },
  {
    id: 'elbow_swing_crunch',
    patterns: [
      /slanci[oa]\s*(con\s*le\s*|di\s*|con\s*i\s*)?(bracc|gomit)/,
      /slanc.*\s*gomit/,
      /sping.*\s*braccia\s*avant/,
    ],
    tag: 'slancio braccia avanti',
  },
  {
    id: 'half_rom_cut',
    patterns: [
      /mezz[ao]\s*(rom|rep|escursion)/,
      /rom\s*(ridott|tagliat|cort)/,
      /non\s*scend/,
      /\bparzial/,
      /a\s*meta/,
      /mezze\s*ripetizion/,
    ],
    tag: 'mezzo ROM',
  },
  {
    id: 'incomplete_lockout',
    patterns: [
      /no\s*lockout/,
      /chiusura\s*incomp/,
      /non\s*chiud/,
      /senza\s*(chiud|distend|chiusur)/,
      /chiusura\s*mancat/,
      /manc\w*\s*chiusur/,
    ],
    tag: 'chiusura incompleta',
  },
  {
    id: 'asym_tilt_overload',
    patterns: [/asimmetr/, /stort[oa]/, /pend[eo]\w*\s*(su\s*un\s*|da\s*un\s*)?lat/, /sping.*\s*piu\s*(destr|sinistr)/, /carico\s*stort/],
    tag: 'spinta asimmetrica',
  },
];

export function parseExecutionCommand(
  rawInput: string,
  currentExerciseId: ExerciseId,
  currentSettings: ExerciseSettings,
  anthro: Anthropometrics
): ExecutionSimulationResult {
  const norm = normalizeCommandText(rawInput);
  if (!norm) {
    return {
      exerciseId: currentExerciseId,
      settingsPatch: {},
      appliedFaults: getActiveFaults(currentSettings),
      matchedKeywords: [],
      summaryTitle: 'Comando vuoto',
      coachFeedback:
        'Scrivi un comando per simulare presa, variante, carico o uno o più errori tecnici insieme.',
      biomechanicalEffects: [],
      confidence: 'fallback',
      suggestedCommands: getSampleCommandsForExercise(currentExerciseId).slice(0, 3),
    };
  }

  const matchedKeywords: string[] = [];
  let targetExercise: ExerciseId = currentExerciseId;
  let futureCatalogHint: string | undefined;

  if (/\bsquat\b|accosciat/.test(norm)) {
    targetExercise = 'squat';
    matchedKeywords.push('squat');
  } else if (/\bpanca\b|bench|distensioni\s*panca/.test(norm)) {
    targetExercise = 'bench';
    matchedKeywords.push('panca');
    if (/manubr|dumbbell|spinte/.test(norm)) {
      futureCatalogHint =
        'Spinte manubri condivide con Panca le regole di spinta (polso in verticale sul gomito e controllo scapolare). Simulazione applicata sul modello Panca.';
    }
  } else if (/manubr|spinte\s*manubr|dumbbell\s*press/.test(norm)) {
    targetExercise = 'bench';
    matchedKeywords.push('spinte manubri → panca');
    futureCatalogHint =
      'Spinte manubri non è ancora un preset separato, ma condivide le stesse regole biomeccaniche di spinta orizzontale della Panca Piana.';
  } else if (/\bstacco\b|deadlift|stacchi/.test(norm)) {
    targetExercise = 'deadlift';
    matchedKeywords.push('stacco');
    if (/rumeno|\brdl\b/.test(norm)) {
      futureCatalogHint =
        'Stacco Rumeno condivide la catena di cerniera d’anca (hip hinge) dello Stacco.';
    }
  } else if (/lat\s*machine|pulldown|lat\s*pull/.test(norm)) {
    targetExercise = 'pullup';
    matchedKeywords.push('lat machine → tirata verticale');
    futureCatalogHint =
      'Lat Machine applica le stesse regole condivise di tirata verticale delle Trazioni (gomito nel piano scapolare e controllo bicipite/dorsale).';
  } else if (/remator|\brow\b/.test(norm)) {
    targetExercise = 'deadlift';
    matchedKeywords.push('rematore → cerniera d’anca');
    futureCatalogHint =
      'Il Rematore erediterà il busto inclinato e le regole di tirata del catalogo esteso; mostrato assetto cerniera sullo Stacco.';
  } else if (/\bmilitary\b|\bohp\b|lento\s*avanti|overhead/.test(norm)) {
    targetExercise = 'ohp';
    matchedKeywords.push('military press');
  } else if (/\btrazioni\b|pull\s*up|chin\s*up|\bsbarra\b/.test(norm)) {
    targetExercise = 'pullup';
    matchedKeywords.push('trazioni');
  } else if (/\bcrunch\b|addominal/.test(norm)) {
    targetExercise = 'crunch';
    matchedKeywords.push('crunch');
  }

  const exerciseSwitched = targetExercise !== currentExerciseId;
  const patch: Partial<ExerciseSettings> = {};
  const effects: string[] = [];

  // Technique & Equipment
  if (targetExercise === 'squat') {
    if (/high\s*bar|barra\s*alt/.test(norm)) {
      patch.squatBarPos = 'high';
      matchedKeywords.push('high-bar');
      effects.push('Bilanciere sui trapezi alti: busto più verticale e maggiore leva sul ginocchio.');
    } else if (/low\s*bar|barra\s*bass/.test(norm)) {
      patch.squatBarPos = 'low';
      matchedKeywords.push('low-bar');
      effects.push('Bilanciere basso: maggiore flessione d’anca e reclutamento catena posteriore.');
    }

    if (/atg|profond|accosciata\s*complet/.test(norm)) {
      patch.squatDepth = 'deep';
      matchedKeywords.push('ATG profondo');
    } else if (/mezzo\s*squat|\bhalf\b/.test(norm)) {
      patch.squatDepth = 'half';
      matchedKeywords.push('mezzo squat');
    } else if (/parallel/.test(norm)) {
      patch.squatDepth = 'parallel';
      matchedKeywords.push('parallelo');
    }

    if (/scalz|senza\s*tacc/.test(norm)) {
      patch.squatHeelLiftCm = 0;
      matchedKeywords.push('scalzo');
    } else if (/tacc|rialz|scarpe/.test(norm)) {
      patch.squatHeelLiftCm = 2.0;
      matchedKeywords.push('tacco +2 cm');
      effects.push('Rialzo tallone +2 cm: aumenta l’escursione anteriore del ginocchio.');
    }

    if (/stance\s*strett|piedi\s*strett/.test(norm)) {
      patch.squatStanceWidthCm = 36;
      patch.footAngleDeg = 12;
      matchedKeywords.push('stance stretto');
    } else if (/stance\s*larg|piedi\s*larg/.test(norm)) {
      patch.squatStanceWidthCm = 68;
      patch.footAngleDeg = 32;
      matchedKeywords.push('stance largo');
    } else if (/stance\s*medi/.test(norm)) {
      patch.squatStanceWidthCm = 48;
      patch.footAngleDeg = 20;
      matchedKeywords.push('stance medio');
    }
  } else if (targetExercise === 'bench') {
    if (/arco\s*(alt|pronunciat|accentuat)/.test(norm)) {
      patch.benchArch = 'high';
      matchedKeywords.push('arco pronunciato');
      effects.push('Arco toracico alto: riduce il ROM verticale e migliora il trasferimento di spinta.');
    } else if (/schiena\s*piatt|senza\s*arc|arco\s*(bass|piatt)|\bflat\b/.test(norm)) {
      patch.benchArch = 'flat';
      matchedKeywords.push('schiena piatta');
    } else if (/arco\s*moderat/.test(norm)) {
      patch.benchArch = 'moderate';
      matchedKeywords.push('arco moderato');
    }

    if (/board/.test(norm)) {
      patch.benchBoardCm = 4;
      matchedKeywords.push('board 4 cm');
    } else if (/al\s*pett/.test(norm)) {
      patch.benchBoardCm = 0;
      matchedKeywords.push('al petto');
    }
  } else if (targetExercise === 'deadlift') {
    if (/\bsumo\b/.test(norm)) {
      patch.deadliftStyle = 'sumo';
      matchedKeywords.push('sumo');
      effects.push('Stacco Sumo: stance ampio e busto più verticale rispetto al Regular.');
    } else if (/\bregular\b|classic|convenzional/.test(norm)) {
      patch.deadliftStyle = 'conventional';
      matchedKeywords.push('regular');
    }
    if (/deficit/.test(norm)) {
      patch.deadliftPlateRadiusCm = 18;
      matchedKeywords.push('deficit');
    } else if (/blocch|rialzat/.test(norm)) {
      patch.deadliftPlateRadiusCm = 27;
      matchedKeywords.push('dai blocchi');
    }
  } else if (targetExercise === 'crunch') {
    if (/sopra\s*(la\s*)?test|braccia\s*tes|overhead/.test(norm)) {
      patch.crunchArmPos = 'overhead';
      matchedKeywords.push('braccia sopra la testa');
    } else if (/dietro\s*(la\s*)?(nuca|test)/.test(norm)) {
      patch.crunchArmPos = 'head';
      matchedKeywords.push('mani alla nuca');
    } else if (/al\s*pett/.test(norm)) {
      patch.crunchArmPos = 'chest';
      matchedKeywords.push('braccia al petto');
    }
  }

  // Grip presets (for Upper Press / Vertical Pull)
  const gripPreset: BenchGrip | PullupGrip | null =
    /(presa\s*strett|\bstrett[ao]\b)/.test(norm) && !/stance\s*strett/.test(norm)
      ? 'narrow'
      : /(presa\s*larg|\blarg[ao]\b|\bampi[ao]\b)/.test(norm) &&
        !/stance\s*larg/.test(norm) &&
        !/gomit[oi]\s*larg/.test(norm)
      ? 'wide'
      : /(presa\s*medi|\bmedia\b)/.test(norm) && !/stance\s*medi/.test(norm)
      ? 'medium'
      : null;

  if (gripPreset) {
    if (targetExercise === 'bench') {
      const cm = presetToGripWidthCm('bench', gripPreset, anthro);
      patch.benchGrip = gripPreset;
      patch.benchGripWidthCm = cm;
      matchedKeywords.push(`presa ${gripPreset} (${cm} cm)`);
    } else if (targetExercise === 'ohp') {
      const cm = presetToGripWidthCm('ohp', gripPreset, anthro);
      patch.ohpGrip = gripPreset;
      patch.ohpGripWidthCm = cm;
      matchedKeywords.push(`presa ${gripPreset} (${cm} cm)`);
    } else if (targetExercise === 'pullup') {
      const pullPreset: PullupGrip = gripPreset === 'medium' ? 'shoulder' : gripPreset;
      const cm = presetToGripWidthCm('pullup', pullPreset, anthro);
      patch.pullupGrip = pullPreset;
      patch.pullupGripWidthCm = cm;
      matchedKeywords.push(`presa ${pullPreset} (${cm} cm)`);
    }
  }

  // Numeric Load parsing ("120 kg", "zavorra 20 kg", "+15kg")
  const kgMatch = norm.match(/(?:\+|zavorra\s*)?(\d+(?:[.,]\d+)?)\s*kg\b/);
  if (kgMatch) {
    const kg = Math.round(parseFloat(kgMatch[1].replace(',', '.')));
    if (Number.isFinite(kg) && kg >= 0) {
      if (targetExercise === 'pullup') {
        const clamped = Math.max(0, Math.min(80, kg));
        patch.pullupAddedKg = clamped;
        matchedKeywords.push(`zavorra +${clamped} kg`);
      } else if (targetExercise === 'crunch') {
        const clamped = Math.max(0, Math.min(25, kg));
        patch.crunchAddedKg = clamped;
        matchedKeywords.push(`disco +${clamped} kg`);
      } else {
        const clamped = Math.max(20, Math.min(350, kg));
        patch.barbellLoadKg = clamped;
        matchedKeywords.push(`carico ${clamped} kg`);
      }
    }
  }

  // Technical Fault Detection (combinable across pattern!)
  const wantsReset =
    /\bcorrett[ao]\b|\breset\b|\bpulit[ao]\b|pulisci|senza\s*error|togli\s*error|nessun\s*error/.test(
      norm
    );
  const wantsMerge = /\baggiung|\banche\b|\bpiu\b/.test(norm) && !exerciseSwitched && !wantsReset;

  const allowedForExercise = new Set(
    getFaultOptionsForExercise(targetExercise).map((f) => f.id)
  );
  const detectedFaults: TechnicalFaultId[] = [];
  const ignoredFaultLabels: string[] = [];

  for (const rule of FAULT_KEYWORD_PATTERNS) {
    if (rule.patterns.some((rx) => rx.test(norm))) {
      if (allowedForExercise.has(rule.id)) {
        if (!detectedFaults.includes(rule.id)) {
          detectedFaults.push(rule.id);
          matchedKeywords.push(rule.tag);
        }
      } else {
        const def = FAULT_DEF_BY_ID.get(rule.id);
        if (def) ignoredFaultLabels.push(def.shortLabel);
      }
    }
  }

  let appliedFaults: TechnicalFaultId[];
  if (wantsReset) {
    appliedFaults = [];
    matchedKeywords.push('forma corretta');
  } else if (detectedFaults.length > 0) {
    const base = wantsMerge ? getActiveFaults(currentSettings) : [];
    appliedFaults = Array.from(new Set([...base, ...detectedFaults])).filter((id) =>
      allowedForExercise.has(id)
    );
  } else if (exerciseSwitched) {
    appliedFaults = [];
  } else {
    appliedFaults = getActiveFaults(currentSettings).filter((id) =>
      allowedForExercise.has(id)
    );
  }

  const normalizedFaultSettings = withAppliedTechnicalFaults(
    { ...currentSettings, ...patch },
    appliedFaults
  );
  patch.technicalFault = normalizedFaultSettings.technicalFault;
  patch.activeFaults = normalizedFaultSettings.activeFaults;

  for (const fId of appliedFaults) {
    const def = FAULT_DEF_BY_ID.get(fId);
    if (def) {
      effects.push(`${def.label}: ${def.mechanicalNote}`);
    }
  }
  if (ignoredFaultLabels.length > 0) {
    effects.push(
      `Nota pattern: "${ignoredFaultLabels.join(', ')}" non appartiene al pattern di ${EXERCISE_NAME_BY_ID[targetExercise]}.`
    );
  }

  const hasRecognition = matchedKeywords.length > 0;
  const exLabel = EXERCISE_NAME_BY_ID[targetExercise];

  if (!hasRecognition) {
    return {
      exerciseId: currentExerciseId,
      settingsPatch: {},
      appliedFaults: getActiveFaults(currentSettings),
      matchedKeywords: [],
      summaryTitle: 'Comando non riconosciuto',
      coachFeedback:
        'Non ho individuato parametri o errori noti nel testo. Prova con un esercizio, una presa o un errore combinato (es. "panca presa stretta gomiti larghi 90 e glutei alzati").',
      biomechanicalEffects: [],
      confidence: 'fallback',
      suggestedCommands: getSampleCommandsForExercise(currentExerciseId),
    };
  }

  const faultNames = appliedFaults
    .map((id) => FAULT_DEF_BY_ID.get(id)?.shortLabel ?? id)
    .filter(Boolean);

  const summaryTitle =
    faultNames.length > 0
      ? `${exLabel} · ${faultNames.join(' + ')}`
      : `${exLabel} · Esecuzione Corretta`;

  const coachFeedback =
    appliedFaults.length > 1
      ? `Simulazione multi-errore attiva su ${exLabel} (${appliedFaults.length} compensi combinati): osserva nel modello 3D e nei N·m come cambiano leve e distribuzione muscolare.`
      : appliedFaults.length === 1
      ? `Simulato compenso "${faultNames[0]}" su ${exLabel}. Confronta il sovraccarico articolare rispetto alla forma corretta.`
      : wantsReset
      ? `Ripristinata la forma corretta su ${exLabel}: allineamento polso-gomito / anca-spalla ottimizzato.`
      : `Assetto aggiornato su ${exLabel} (${matchedKeywords.join(', ')}).`;

  return {
    exerciseId: targetExercise,
    settingsPatch: patch,
    appliedFaults,
    matchedKeywords,
    summaryTitle,
    coachFeedback,
    biomechanicalEffects: effects,
    confidence: futureCatalogHint ? 'guided' : 'exact',
    futureCatalogHint,
  };
}

export function getSampleCommandsForExercise(exerciseId: ExerciseId): string[] {
  switch (exerciseId) {
    case 'squat':
      return [
        'squat low bar schienata e butt wink',
        'squat high bar talloni alzati e varo ginocchia',
        'squat mezzo rom chiusura incompleta 140 kg',
        'forma corretta',
      ];
    case 'bench':
      return [
        'panca presa stretta gomiti larghi 90 e rimbalzo petto',
        'panca arco pronunciato testa alzata e glutei staccati',
        'panca gomiti troppo chiusi senza lockout 120 kg',
        'panca corretta',
      ];
    case 'deadlift':
      return [
        'stacco regular scodata e schiena curva',
        'stacco regular scrollata e bilanciere lontano',
        'stacco sumo iperestensione chiusura 160 kg',
        'stacco corretto',
      ];
    case 'ohp':
      return [
        'military press bilanciere avanti e iperestensione lombare',
        'military gomiti arretrati con push press gambe',
        'military presa stretta spalle alzate senza lockout 70 kg',
        'military corretta',
      ];
    case 'pullup':
      return [
        'trazioni presa stretta chiusura corta con sella lombare',
        'trazioni presa larga solo di braccia con oscillazione 20 kg',
        'lat machine mento avanti asimmetrica',
        'trazioni corrette',
      ];
    case 'crunch':
      return [
        'crunch mani alla nuca tira il collo e bacino alzato',
        'crunch sopra la testa slancio braccia avanti',
        'crunch al petto assetto sit up disco 10 kg',
        'crunch corretto',
      ];
  }
}
