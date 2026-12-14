import { analyzeExercise, solveExerciseFrame } from './kinematics';
import {
  Anthropometrics,
  BiomechanicalProfile,
  DominanceType,
  ExerciseRecommendation,
  ExerciseSettings,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/**
 * Generates an evidence-based biomechanical profile and personalized exercise setup recommendations
 * derived directly from the user's anthropometric ratios and simulated kinematic lever arms.
 */
export function buildBiomechanicalProfile(
  anthro: Anthropometrics,
  settings: ExerciseSettings
): BiomechanicalProfile {
  const totalArmCm = anthro.upperArmCm + anthro.forearmCm;
  const totalLegCm = anthro.femurCm + anthro.tibiaCm;

  const femurTorsoRatio = anthro.femurCm / anthro.torsoCm; // Avg ~0.83
  const tibiaFemurRatio = anthro.tibiaCm / anthro.femurCm; // Avg ~0.93
  const apeIndex = (totalArmCm * 2 + anthro.shoulderWidthCm) / anthro.heightCm; // Avg ~1.00
  const armHeightRatio = totalArmCm / anthro.heightCm; // Avg ~0.33
  const chestArmRatio = anthro.chestDepthCm / totalArmCm; // Avg ~0.40

  // Evaluate neutral Parallel High-Bar Squat at bottom (progress = 0.5) to measure true Hip vs Knee moment arms
  const refSquatSettings: ExerciseSettings = {
    ...settings,
    squatDepth: 'parallel',
    squatBarPos: 'high',
  };
  const squatBottom = solveExerciseFrame('squat', anthro, refSquatSettings, 0.5);
  const squatHipMomentArmCm = squatBottom.metrics.hipMomentArmCm ?? 22;
  const squatKneeMomentArmCm = squatBottom.metrics.kneeMomentArmCm ?? 18;

  // Compute Dominance Score: -100 (strongly Quad Dominant) to +100 (strongly Hip Dominant)
  // Factors:
  // 1. Femur / Torso ratio (higher femur relative to torso pushes hip back -> Hip Dominant)
  // 2. Tibia / Femur ratio (shorter tibia relative to femur limits forward knee travel -> Hip Dominant)
  // 3. Real simulated Hip vs Knee horizontal moment arm delta in parallel squat
  // 4. Ankle dorsiflexion mobility (low dorsiflexion forces hip-dominant squat mechanics)
  const femurScore = (femurTorsoRatio - 0.83) * 360; // ±0.10 -> ±36 pts
  const cruralScore = (0.93 - tibiaFemurRatio) * 240; // -0.10 -> +24 pts
  const momentRatio = squatHipMomentArmCm / Math.max(8, squatKneeMomentArmCm);
  const momentScore = (momentRatio - 1.58) * 85;
  const ankleScore = (34 - settings.ankleMobilityDeg) * 1.4;

  const dominanceScore = Math.round(
    clamp(femurScore + cruralScore + momentScore + ankleScore, -100, 100)
  );

  let dominance: DominanceType = 'balanced';
  let dominanceLabel = 'Profilo Bilanciato (Anca / Quadricipiti)';
  let dominanceSummary = '';

  if (dominanceScore >= 18) {
    dominance = 'hip';
    dominanceLabel = 'Hip Dominant (Dominanza Catena Posteriore)';
    dominanceSummary = `Il rapporto femore/busto (${femurTorsoRatio.toFixed(
      2
    )}) e i bracci di leva in accosciata (leva anca ${squatHipMomentArmCm.toFixed(
      1
    )} cm vs ginocchio ${squatKneeMomentArmCm.toFixed(
      1
    )} cm) spostano naturalmente il carico verso glutei, femorali ed erettori spinali.`;
  } else if (dominanceScore <= -18) {
    dominance = 'quad';
    dominanceLabel = 'Quad Dominant (Dominanza Quadricipiti)';
    dominanceSummary = `Con un rapporto femore/busto compatto (${femurTorsoRatio.toFixed(
      2
    )}) e leve tibiali favorevoli (leva ginocchio ${squatKneeMomentArmCm.toFixed(
      1
    )} cm vs anca ${squatHipMomentArmCm.toFixed(
      1
    )} cm), riesci a mantenere il busto molto verticale reclutando fortemente i quadricipiti.`;
  } else {
    dominance = 'balanced';
    dominanceLabel = 'Profilo Bilanciato (Anca / Quadricipiti)';
    dominanceSummary = `Le tue proporzioni (femore/busto ${femurTorsoRatio.toFixed(
      2
    )}, tibia/femore ${tibiaFemurRatio.toFixed(
      2
    )}) offrono leve equilibrate tra estensori dell'anca (${squatHipMomentArmCm.toFixed(
      1
    )} cm) e del ginocchio (${squatKneeMomentArmCm.toFixed(
      1
    )} cm), permettendoti di adattare facilmente lo stile agli obiettivi.`;
  }

  // --- 1. SQUAT RECOMMENDATION: HIGH-BAR vs LOW-BAR ---
  const highBarSettings: ExerciseSettings = { ...settings, squatBarPos: 'high' };
  const lowBarSettings: ExerciseSettings = { ...settings, squatBarPos: 'low' };
  const highBarAnalysis = analyzeExercise('squat', anthro, highBarSettings);
  const lowBarAnalysis = analyzeExercise('squat', anthro, lowBarSettings);
  const highBarBottom = solveExerciseFrame('squat', anthro, highBarSettings, 0.5);
  const lowBarBottom = solveExerciseFrame('squat', anthro, lowBarSettings, 0.5);

  const preferLowBar =
    dominance === 'hip' || femurTorsoRatio >= 0.87 || settings.ankleMobilityDeg < 27;

  const squatRec: ExerciseRecommendation = {
    id: 'rec-squat',
    exerciseId: 'squat',
    category: 'Squat · Posizione Bilanciere',
    recommendedTitle: preferLowBar ? 'Squat Low-Bar Consigliato' : 'Squat High-Bar Consigliato',
    alternativeTitle: preferLowBar ? 'Alternativa: High-Bar con rialzo tacco' : 'Alternativa: Low-Bar per carichi massimali',
    rationale: preferLowBar
      ? `Con femori lunghi rispetto al busto (${femurTorsoRatio.toFixed(
          2
        )}) o caviglia rigida (${settings.ankleMobilityDeg}°), il Low-Bar accorcia il braccio di leva lombare, asseconda la tua naturale inclinazione del busto (${(
          lowBarBottom.metrics.torsoLeanDeg ?? 0
        ).toFixed(0)}°) e riduce il ROM di ${(highBarAnalysis.totalRomCm - lowBarAnalysis.totalRomCm).toFixed(1)} cm.`
      : `Le tue leve ti permettono un'accosciata eretta (${(
          highBarBottom.metrics.torsoLeanDeg ?? 0
        ).toFixed(0)}° di inclinazione busto) ideale per l'High-Bar, massimizzando la flessione del ginocchio e lo stimolo sui quadricipiti senza sovraccaricare la bassa schiena.`,
    metricsComparison: [
      {
        label: 'ROM Verticale',
        primaryValue: `High-Bar ${highBarAnalysis.totalRomCm.toFixed(1)} cm`,
        secondaryValue: `Low-Bar ${lowBarAnalysis.totalRomCm.toFixed(1)} cm`,
      },
      {
        label: 'Inclinazione Busto',
        primaryValue: `High-Bar ${(highBarBottom.metrics.torsoLeanDeg ?? 0).toFixed(0)}°`,
        secondaryValue: `Low-Bar ${(lowBarBottom.metrics.torsoLeanDeg ?? 0).toFixed(0)}°`,
      },
    ],
    practicalTips: preferLowBar
      ? [
          'Usa uno stance leggermente più largo con punte extraruotate (25°–35°) per ridurre la proiezione anteriore del femore.',
          'Se desideri eseguire High-Bar per ipertrofia quadricipiti, usa scarpe da pesistica (tacco 1,8–2,2 cm) per guadagnare dorsiflessione.',
        ]
      : [
          'Sfrutta l\'accosciata profonda (ATG o sotto il parallelo) mantenendo le ginocchia libere di avanzare oltre le punte.',
          'Scarpe piatte o tacco moderato (1,5 cm) sono sufficienti per mantenere il baricentro centrato sul mesopiede.',
        ],
    applySettings: {
      squatBarPos: preferLowBar ? 'low' : 'high',
      squatDepth: preferLowBar ? 'parallel' : 'deep',
    },
  };

  // --- 2. DEADLIFT RECOMMENDATION: SUMO vs REGULAR (CONVENZIONALE) ---
  const regularSettings: ExerciseSettings = { ...settings, deadliftStyle: 'conventional' };
  const sumoSettings: ExerciseSettings = {
    ...settings,
    deadliftStyle: 'sumo',
    sumoStanceWidthCm: settings.sumoStanceWidthCm || 98,
  };
  const regularAnalysis = analyzeExercise('deadlift', anthro, regularSettings);
  const sumoAnalysis = analyzeExercise('deadlift', anthro, sumoSettings);
  const regularStart = solveExerciseFrame('deadlift', anthro, regularSettings, 0);
  const sumoStart = solveExerciseFrame('deadlift', anthro, sumoSettings, 0);

  const romSavedSumo = regularAnalysis.totalRomCm - sumoAnalysis.totalRomCm;
  const torsoToLegRatio = anthro.torsoCm / totalLegCm; // Avg ~0.62

  // Biomechanics decision rule for Sumo vs Regular:
  // - Long arms (armHeightRatio >= 0.338) + short/avg torso favor Regular (great starting leverage, fast lockout).
  // - Shorter arms (armHeightRatio < 0.326), or long torso + long legs, or excessive Regular torso lean (>56°) favor Sumo!
  const regularTorsoLean = regularStart.metrics.torsoLeanDeg ?? 50;
  const sumoScore =
    (0.332 - armHeightRatio) * 900 +
    (torsoToLegRatio - 0.61) * 180 +
    (regularTorsoLean - 52) * 1.6 +
    (dominance === 'quad' ? 12 : -6);

  const preferSumo = sumoScore >= 6;

  const deadliftRec: ExerciseRecommendation = {
    id: 'rec-deadlift',
    exerciseId: 'deadlift',
    category: 'Stacco da Terra · Regular vs Sumo',
    recommendedTitle: preferSumo ? 'Stacco Sumo Consigliato' : 'Stacco Regular (Convenzionale) Consigliato',
    alternativeTitle: preferSumo
      ? 'Alternativa: Regular come complementare catena posteriore'
      : 'Alternativa: Sumo per ridurre stress lombare',
    rationale: preferSumo
      ? `Con braccia ${armHeightRatio < 0.325 ? 'relativamente corte' : 'medie'} (${totalArmCm} cm, Indice Ape ${apeIndex.toFixed(
          2
        )}) e inclinazione busto elevata nel Regular (${regularTorsoLean.toFixed(
          0
        )}°), lo stile Sumo accorcia il ROM di ${romSavedSumo.toFixed(
          1
        )} cm e raddrizza il busto fino a ${(sumoStart.metrics.torsoLeanDeg ?? 0).toFixed(0)}°.`
      : `Le tue leve (braccia ${totalArmCm} cm, Indice Ape ${apeIndex.toFixed(
          2
        )}, profilo ${dominance === 'hip' ? 'Hip Dominant' : 'bilanciato'}) offrono un'ottima linea di spinta nello stacco Regular, sfruttando la catena posteriore con una partenza meccanicamente efficiente.`,
    metricsComparison: [
      {
        label: 'ROM Netto',
        primaryValue: `Regular ${regularAnalysis.totalRomCm.toFixed(1)} cm`,
        secondaryValue: `Sumo ${sumoAnalysis.totalRomCm.toFixed(1)} cm (-${romSavedSumo.toFixed(1)})`,
      },
      {
        label: 'Leva Anca (Partenza)',
        primaryValue: `Regular ${(regularStart.metrics.hipMomentArmCm ?? 0).toFixed(1)} cm`,
        secondaryValue: `Sumo ${(sumoStart.metrics.hipMomentArmCm ?? 0).toFixed(1)} cm`,
      },
    ],
    practicalTips: preferSumo
      ? [
          `Imposta un'apertura piedi intorno a ${settings.sumoStanceWidthCm} cm mantenendo le tibie verticali al momento dello stacco da terra.`,
          'Lavora sulla mobilità in abduzione ed extrarotazione d\'anca per mantenere le ginocchia aperte in linea con le punte.',
        ]
      : [
          'Mantieni il bilanciere a 2–3 cm dalla tibia in partenza per minimizzare il braccio di leva sull\'anca.',
          'Puoi comunque testare il Sumo nei periodi di alto volume per risparmiare affaticamento sugli erettori spinali.',
        ],
    applySettings: {
      deadliftStyle: preferSumo ? 'sumo' : 'conventional',
    },
  };

  // --- 3. BENCH PRESS RECOMMENDATION: GRIP & ARCH ---
  const medBenchAnalysis = analyzeExercise('bench', anthro, {
    ...settings,
    benchGrip: 'medium',
    benchGripWidthCm: Math.round(anthro.shoulderWidthCm * 1.46),
  });
  const wideBenchAnalysis = analyzeExercise('bench', anthro, {
    ...settings,
    benchGrip: 'wide',
    benchGripWidthCm: Math.round(anthro.shoulderWidthCm * 1.82),
  });
  const longArmsForBench = armHeightRatio >= 0.335 || chestArmRatio < 0.38;

  const benchRec: ExerciseRecommendation = {
    id: 'rec-bench',
    exerciseId: 'bench',
    category: 'Panca Piana · Presa e Arco Toracico',
    recommendedTitle: longArmsForBench
      ? 'Presa Larga + Arco Toracico Pronunciato'
      : 'Presa Media Bilanciata + Arco Moderato',
    alternativeTitle: longArmsForBench
      ? 'Alternativa: Presa media per salvaguardare le spalle'
      : 'Alternativa: Presa larga in fase di picco forza',
    rationale: longArmsForBench
      ? `Con arti superiori lunghi (${totalArmCm} cm) rispetto allo spessore toracico (${anthro.chestDepthCm} cm), il ROM base è ampio (${medBenchAnalysis.totalRomCm.toFixed(
          1
        )} cm). Allargare la presa e curare l'arco toracico riduce l'escursione a ${wideBenchAnalysis.totalRomCm.toFixed(
          1
        )} cm migliorando la leva al petto.`
      : `Torace profondo (${anthro.chestDepthCm} cm) e braccia compatte (${totalArmCm} cm) ti garantiscono già un ROM vantaggioso (${medBenchAnalysis.totalRomCm.toFixed(
          1
        )} cm). Una presa media mantiene l'avambraccio verticale e riduce lo stress sulla capsula anteriore della spalla.`,
    metricsComparison: [
      {
        label: 'ROM Panca',
        primaryValue: `Media ${medBenchAnalysis.totalRomCm.toFixed(1)} cm`,
        secondaryValue: `Larga ${wideBenchAnalysis.totalRomCm.toFixed(1)} cm`,
      },
      {
        label: 'Indice Torace/Braccio',
        primaryValue: `${(chestArmRatio * 100).toFixed(0)}%`,
        secondaryValue: longArmsForBench ? 'Leve lunghe' : 'Leve compatte',
      },
    ],
    practicalTips: [
      'Mantieni sempre il polso impilato verticalmente sopra il gomito sia al petto che in spinta.',
      longArmsForBench
        ? 'Cura la retrazione e depressione scapolare per stabilizzare l\'omero nel punto basso di massima escursione.'
        : 'Sfrutta la compattezza delle leve controllando un fermo netto di 1 secondo al petto per massimizzare il transfer di forza.',
    ],
    applySettings: {
      benchGrip: longArmsForBench ? 'wide' : 'medium',
      benchArch: longArmsForBench ? 'high' : 'moderate',
    },
  };

  // --- 4. UPPER BODY VERTICAL (OHP & PULL-UP) RECOMMENDATION ---
  const ohpAnalysis = analyzeExercise('ohp', anthro, settings);
  const pullupAnalysis = analyzeExercise('pullup', anthro, settings);
  const longForearmRatio = anthro.forearmCm / anthro.upperArmCm; // Avg ~0.81

  const verticalRec: ExerciseRecommendation = {
    id: 'rec-vertical',
    exerciseId: 'pullup',
    category: 'Trazioni & Spinta Verticale · Gestione Leve',
    recommendedTitle:
      apeIndex >= 1.02
        ? 'Presa Media-Larga nelle Trazioni · Focus Scapole'
        : 'Presa Larghezza Spalle · Piena Estensione Omerale',
    alternativeTitle: `ROM Trazioni ${pullupAnalysis.totalRomCm.toFixed(1)} cm · OHP ${ohpAnalysis.totalRomCm.toFixed(1)} cm`,
    rationale:
      apeIndex >= 1.02
        ? `Il tuo Indice Ape positivo (${apeIndex.toFixed(
            2
          )}) aumenta il ROM verticale su Trazioni (${pullupAnalysis.totalRomCm.toFixed(
            1
          )} cm) e Military Press (${ohpAnalysis.totalRomCm.toFixed(
            1
          )} cm): una presa leggermente più ampia nelle trazioni e il gomito sempre sotto il bilanciere nell'OHP ottimizzano la linea di spinta.`
        : `Arti superiori proporzionati (Indice Ape ${apeIndex.toFixed(
            2
          )}): eccellenti leve sia in Military Press (${ohpAnalysis.totalRomCm.toFixed(
            1
          )} cm) che nelle Trazioni (${pullupAnalysis.totalRomCm.toFixed(
            1
          )} cm), con chiusura rapida sopra la testa e al mento.`,
    metricsComparison: [
      {
        label: 'ROM Verticali',
        primaryValue: `Trazioni ${pullupAnalysis.totalRomCm.toFixed(1)} cm`,
        secondaryValue: `OHP ${ohpAnalysis.totalRomCm.toFixed(1)} cm`,
      },
      {
        label: 'Avambraccio / Omero',
        primaryValue: longForearmRatio.toFixed(2),
        secondaryValue: longForearmRatio > 0.84 ? 'Avambraccio lungo' : 'Proporzione standard',
      },
    ],
    practicalTips: [
      'Nelle trazioni avvia sempre il movimento deprimendo le scapole e portando i gomiti verso i fianchi, evitando di chiudere solo di bicipite.',
      longForearmRatio > 0.84
        ? 'In Military Press con avambracci lunghi, usa una presa leggermente più ampia delle spalle per mantenere l\'avambraccio perfettamente verticale.'
        : 'In Military Press tieni la presa appena fuori dalle spalle con i gomiti leggermente avanti rispetto alla sbarra in partenza.',
    ],
    applySettings: {
      pullupGrip: apeIndex >= 1.02 ? 'wide' : 'shoulder',
    },
  };

  return {
    dominance,
    dominanceLabel,
    dominanceScore,
    dominanceSummary,
    indices: {
      femurTorsoRatio,
      tibiaFemurRatio,
      apeIndex,
      armHeightRatio,
      chestArmRatio,
      squatHipMomentArmCm,
      squatKneeMomentArmCm,
    },
    recommendations: [squatRec, deadliftRec, benchRec, verticalRec],
  };
}
