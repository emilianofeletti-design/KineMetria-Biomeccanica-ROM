import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { readCachedAtlasFromDb, writeCachedAtlasToDb } from './atlasDbCache';
import { INACTIVE_ACTIVATION_THRESHOLD, MuscleInfo } from './muscles';
import { Pose3D, Vec3 } from './pose3d';
import { Anthropometrics, ExerciseId } from './types';

export type AnatomyDisplayMode = 'ecorche' | 'xray' | 'skeleton';

// Exact BodyParts3D -> unified KineMetria rest-pose transforms (from manifest.json)
// In KineMetria meters: +X = anterior (facing forward), +Y = up from soles (0), +Z = athlete right, -Z = athlete left
const MUSCLES_CENTER_MM = [-0.6569976806640625, -97.01134777069092, 816.8721876144409] as const;
const MUSCLES_SCALE = 0.004;

const SKELETON_CENTER_MM = [-0.667999267578125, -109.74665069580078, 817.0244853496552] as const;
const SKELETON_SCALE = 0.0025;

// Shared world origin in BodyParts3D millimeters
const ORIGIN_X_MM = -0.657;
const ORIGIN_Y_MM = -97.01135;
const FLOOR_Z_MM = -6.62562;

// 16-Bone Biomechanical Skeleton IDs
export const BONE = {
  PELVIS: 0,
  SPINE_MID: 1,
  THORAX: 2,
  NECK_HEAD: 3,
  THIGH_L: 4,
  THIGH_R: 5,
  SHIN_L: 6,
  SHIN_R: 7,
  FOOT_L: 8,
  FOOT_R: 9,
  UPPER_ARM_L: 10,
  UPPER_ARM_R: 11,
  FOREARM_L: 12,
  FOREARM_R: 13,
  HAND_L: 14,
  HAND_R: 15,
} as const;

const BONE_COUNT = 16;

interface BoneSegmentDef {
  a: [number, number, number];
  b: [number, number, number];
  ant: [number, number, number];
}

// Exact rest-pose skeletal joint landmarks measured directly from BodyParts3D skeleton.glb (in meters)
const REST_BONES: BoneSegmentDef[] = [
  // 0: Pelvis (sacrum / hip bones)
  { a: [-0.02, 0.77, 0], b: [-0.02, 0.94, 0], ant: [1, 0, 0] },
  // 1: SpineMid (lumbar / abdomen)
  { a: [-0.02, 0.93, 0], b: [-0.02, 1.14, 0], ant: [1, 0, 0] },
  // 2: Thorax (ribcage / chest / upper back)
  { a: [-0.02, 1.13, 0], b: [-0.022, 1.345, 0], ant: [1, 0, 0] },
  // 3: NeckHead (cervical spine + cranium)
  { a: [-0.022, 1.345, 0], b: [-0.01, 1.545, 0], ant: [1, 0, 0] },
  // 4: ThighL (left hip -> left knee)
  { a: [-0.02, 0.825, -0.086], b: [-0.025, 0.415, -0.084], ant: [1, 0, 0] },
  // 5: ThighR (right hip -> right knee)
  { a: [-0.02, 0.825, 0.086], b: [-0.025, 0.415, 0.084], ant: [1, 0, 0] },
  // 6: ShinL (left knee -> left ankle)
  { a: [-0.025, 0.415, -0.084], b: [-0.035, 0.064, -0.077], ant: [1, 0, 0] },
  // 7: ShinR (right knee -> right ankle)
  { a: [-0.025, 0.415, 0.084], b: [-0.035, 0.064, 0.077], ant: [1, 0, 0] },
  // 8: FootL (left heel -> left toes, anterior hint = +Y up)
  { a: [-0.068, 0.018, -0.078], b: [0.085, 0.018, -0.084], ant: [0, 1, 0] },
  // 9: FootR (right heel -> right toes)
  { a: [-0.068, 0.018, 0.078], b: [0.085, 0.018, 0.084], ant: [0, 1, 0] },
  // 10: UpperArmL (left glenohumeral -> left elbow)
  { a: [-0.026, 1.32, -0.174], b: [-0.024, 1.055, -0.222], ant: [1, 0, 0] },
  // 11: UpperArmR (right glenohumeral -> right elbow)
  { a: [-0.026, 1.32, 0.174], b: [-0.024, 1.055, 0.222], ant: [1, 0, 0] },
  // 12: ForearmL (left elbow -> exact left capitate wrist center)
  { a: [-0.024, 1.055, -0.222], b: [0.018, 0.810, -0.256], ant: [1, 0, 0] },
  // 13: ForearmR (right elbow -> exact right capitate wrist center)
  { a: [-0.024, 1.055, 0.222], b: [0.018, 0.810, 0.256], ant: [1, 0, 0] },
  // 14: HandL (left capitate -> left middle-finger tip, rest palm facing +X)
  { a: [0.018, 0.810, -0.256], b: [0.086, 0.677, -0.276], ant: [1, 0, 0] },
  // 15: HandR (right capitate -> right middle-finger tip, rest palm facing +X)
  { a: [0.018, 0.810, 0.256], b: [0.086, 0.677, 0.276], ant: [1, 0, 0] },
];

// Neutral anatomical base tones for inactive / resting / dimmed muscles.
// Active role hues & light-to-dark effort ramps are read directly from MuscleInfo (muscles.ts)
// so 3D écorché, 2D SVG, and MuscleActivationPanel share ONE single source of truth.
const REST_MUSCLE_COLOR = new THREE.Color('#98908C');
const PASSIVE_MUSCLE_COLOR = new THREE.Color('#8A827E');
const DIMMED_MUSCLE_COLOR = new THREE.Color('#665E5B');

// Pre-allocated math scratch objects for zero-GC per-frame skinning updates
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();
const _vAxis = new THREE.Vector3();
const _vAnt = new THREE.Vector3();
const _vLat = new THREE.Vector3();
const _vFwd = new THREE.Vector3();
const _vScale = new THREE.Vector3();
const _vTmp1 = new THREE.Vector3();
const _vTmp2 = new THREE.Vector3();
const _vTmp3 = new THREE.Vector3();
const _torsoUp = new THREE.Vector3();
const _torsoAnt = new THREE.Vector3();
const _torsoRight = new THREE.Vector3();
const _femAnt = new THREE.Vector3();
const _tibAnt = new THREE.Vector3();
const _armFlex = new THREE.Vector3();
const _foreAnt = new THREE.Vector3();
const _handAnt = new THREE.Vector3();
const _vUp = new THREE.Vector3(0, 1, 0);
const _matBasis = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _colA = new THREE.Color();
const _colE = new THREE.Color();

/**
 * Maps each of the 177 BodyParts3D muscle/tendon mesh names into 23 distinct
 * biomechanical primary + secondary/deep stabilizer groups (plus tendons & passive anatomy)
 * so every major and secondary muscle lights up independently in 3D.
 */
function classifyMuscleGroup(name: string): string {
  const n = name.toLowerCase();

  // Ivory tendons & aponeuroses
  if (
    n === 'calcaneal-tendon' ||
    n === 'epicranial-aponeurosis' ||
    n === 'linea-alba'
  ) {
    return 'tendons';
  }

  // Quadriceps Femoris (anterior thigh prime extensors)
  if (
    n === 'rectus-femoris' ||
    n === 'vastus-lateralis' ||
    n === 'vastus-medialis' ||
    n === 'vastus-intermedius'
  ) {
    return 'quadriceps';
  }

  // Hip Adductors (medial thigh — major hip extensors in deep/wide squat & sumo deadlift)
  if (
    (n.startsWith('adductor-') && !n.includes('pollicis') && !n.includes('hallucis')) ||
    n === 'gracilis' ||
    n === 'pectineus'
  ) {
    return 'adductors';
  }

  // Hip Abductors & Deep External Rotators (Gluteus Medius/Minimus, TFL, Piriformis)
  if (
    n === 'gluteus-medius' ||
    n === 'gluteus-minimus' ||
    n === 'tensor-fasciae-latae' ||
    n === 'piriformis' ||
    n.startsWith('gemellus-') ||
    n.startsWith('obturator-') ||
    n === 'quadratus-femoris'
  ) {
    return 'abductors';
  }

  // Hip Flexors (Iliopsoas & Sartorius)
  if (n === 'psoas-major' || n === 'iliacus' || n === 'sartorius') {
    return 'hip_flexors';
  }

  // Hamstrings (posterior thigh)
  if (
    n === 'biceps-femoris' ||
    n === 'semitendinosus' ||
    n === 'semimembranosus' ||
    n === 'popliteus'
  ) {
    return 'hamstrings';
  }

  // Gluteus Maximus
  if (n === 'gluteus-maximus') {
    return 'gluteus';
  }

  // Calves (posterior lower leg plantarflexors)
  if (
    n === 'gastrocnemius' ||
    n === 'soleus' ||
    n === 'plantaris' ||
    n === 'flexor-digitorum-longus' ||
    n === 'flexor-hallucis-longus'
  ) {
    return 'calves';
  }

  // Anterior & Lateral Lower Leg (Tibialis Anterior/Posterior & Peroneals — dorsiflexion & foot tripod)
  if (
    n.startsWith('tibialis-') ||
    n.startsWith('fibularis-') ||
    n === 'extensor-digitorum-longus' ||
    n === 'extensor-hallucis-longus'
  ) {
    return 'tibialis';
  }

  // Pectoralis Major
  if (n === 'pectoralis-major' || n === 'subclavius') {
    return 'pectorals';
  }

  // Serratus Anterior & Pectoralis Minor (scapular upward rotation & protraction)
  if (n === 'serratus-anterior' || n === 'pectoralis-minor') {
    return 'serratus';
  }

  // Latissimus Dorsi & Teres Major
  if (
    n === 'latissimus-dorsi' ||
    n === 'teres-major' ||
    n === 'serratus-posterior-inferior'
  ) {
    return 'lats';
  }

  // Rotator Cuff (Infraspinatus, Supraspinatus, Subscapularis, Teres Minor)
  if (
    n === 'infraspinatus' ||
    n === 'supraspinatus' ||
    n === 'subscapularis' ||
    n === 'teres-minor'
  ) {
    return 'rotator_cuff';
  }

  // Trapezius
  if (n === 'trapezius' || n === 'serratus-posterior-superior') {
    return 'trapezius';
  }

  // Rhomboids & Levator Scapulae (scapular retraction & downward rotation)
  if (n.startsWith('rhomboid-') || n === 'levator-scapulae') {
    return 'rhomboids';
  }

  // Erector Spinae & paraspinal deep extensors
  if (
    n === 'iliocostalis' ||
    n === 'longissimus' ||
    n === 'spinalis' ||
    n === 'semispinalis' ||
    n === 'multifidus' ||
    n === 'rotatores' ||
    n === 'interspinales' ||
    n === 'intertransversarii' ||
    n === 'levatores-costarum'
  ) {
    return 'erector';
  }

  // Obliques, Transversus Abdominis & Quadratus Lumborum (lateral bracing wall)
  if (
    n === 'external-oblique' ||
    n === 'internal-oblique' ||
    n === 'transversus-abdominis' ||
    n === 'quadratus-lumborum'
  ) {
    return 'obliques';
  }

  // Anterior Core (Rectus Abdominis, Diaphragm & Intercostals)
  if (
    n === 'rectus-abdominis' ||
    n === 'pyramidalis' ||
    n.includes('intercostal') ||
    n === 'transversus-thoracis' ||
    n === 'diaphragm'
  ) {
    return 'core';
  }

  // Deltoids
  if (n === 'deltoid') {
    return 'deltoids';
  }

  // Biceps Brachii
  if (n === 'biceps-brachii') {
    return 'biceps';
  }

  // Brachialis, Brachioradialis & Coracobrachialis (deep elbow flexors & pronated pulling)
  if (n === 'brachialis' || n === 'brachioradialis' || n === 'coracobrachialis') {
    return 'brachialis';
  }

  // Triceps Brachii & Anconeus
  if (n === 'triceps-brachii' || n === 'anconeus') {
    return 'triceps';
  }

  // Forearm wrist/finger flexors & extensors
  if (
    n === 'pronator-teres' ||
    n === 'pronator-quadratus' ||
    n === 'supinator' ||
    n === 'palmaris-longus' ||
    n.includes('carpi-') ||
    n === 'flexor-digitorum-superficialis' ||
    n === 'flexor-digitorum-profundus' ||
    n === 'flexor-pollicis-longus' ||
    n === 'extensor-digitorum' ||
    n === 'extensor-digiti-minimi' ||
    n === 'abductor-pollicis-longus' ||
    n === 'extensor-pollicis-brevis' ||
    n === 'extensor-pollicis-longus' ||
    n === 'extensor-indicis'
  ) {
    return 'forearms';
  }

  // Cervical Stabilizers (SCM, Splenius, Scalenes)
  if (
    n === 'sternocleidomastoid' ||
    n.startsWith('splenius-') ||
    n.startsWith('scalenus-') ||
    n === 'longus-capitis' ||
    n === 'longus-colli'
  ) {
    return 'neck';
  }

  // Facial, intrinsic hands & feet, pelvic floor
  return 'passive_anatomy';
}

type AnatomicalZone =
  | 'head_neck'
  | 'torso'
  | 'shoulder_bridge'
  | 'upper_arm'
  | 'forearm'
  | 'hand'
  | 'hip_bridge'
  | 'thigh'
  | 'shin'
  | 'foot';

/**
 * Classifies every muscle or bone mesh by exact anatomical name into a clean kinematic zone
 * so arm vertices NEVER accidentally weight to torso and left/right limbs NEVER cross-bleed.
 */
function classifyAnatomicalZone(name: string, isBone: boolean): AnatomicalZone {
  const n = name.toLowerCase();

  if (isBone) {
    if (
      n.includes('frontal') ||
      n.includes('parietal') ||
      n.includes('occipital') ||
      n.includes('temporal') ||
      n.includes('sphenoid') ||
      n.includes('ethmoid') ||
      n.includes('nasal') ||
      n.includes('lacrimal') ||
      n.includes('zygomatic') ||
      n.includes('maxilla') ||
      n.includes('palatine') ||
      n.includes('vomer') ||
      n.includes('mandible') ||
      n.includes('hyoid') ||
      n.includes('atlas') ||
      n.includes('axis') ||
      n.includes('cervical') ||
      n.includes('-c2-') ||
      n.includes('-c3-') ||
      n.includes('-c4-') ||
      n.includes('-c5-') ||
      n.includes('-c6-')
    ) {
      return 'head_neck';
    }
    if (n.includes('humerus')) return 'upper_arm';
    if (n.includes('radius') || n.includes('ulna')) return 'forearm';
    if (
      n.includes('scaphoid') ||
      n.includes('lunate') ||
      n.includes('triquetral') ||
      n.includes('pisiform') ||
      n.includes('trapezium') ||
      n.includes('trapezoid') ||
      n.includes('capitate') ||
      n.includes('hamate') ||
      n.includes('metacarpal') ||
      n.includes('thumb-') ||
      n.includes('finger-')
    ) {
      return 'hand';
    }
    if (n.includes('femur')) return 'thigh';
    if (n.includes('tibia') || n.includes('fibula') || n.includes('patella')) return 'shin';
    if (
      n.includes('talus') ||
      n.includes('calcaneus') ||
      n.includes('navicular') ||
      n.includes('cuboid') ||
      n.includes('cuneiform') ||
      n.includes('metatarsal') ||
      n.includes('toe-') ||
      n.includes('foot')
    ) {
      return 'foot';
    }
    return 'torso';
  }

  // Muscle zones
  if (
    n.includes('-hand') ||
    n === 'palmar-interossei' ||
    n === 'abductor-pollicis-brevis' ||
    n === 'flexor-pollicis-brevis' ||
    n === 'opponens-pollicis' ||
    n === 'adductor-pollicis'
  ) {
    return 'hand';
  }
  if (
    n.includes('-foot') ||
    n === 'plantar-interossei' ||
    n === 'abductor-hallucis' ||
    n === 'adductor-hallucis' ||
    n === 'flexor-hallucis-brevis' ||
    n === 'extensor-hallucis-brevis' ||
    n === 'flexor-digitorum-brevis' ||
    n === 'extensor-digitorum-brevis' ||
    n === 'quadratus-plantae'
  ) {
    return 'foot';
  }
  if (
    n === 'brachioradialis' ||
    n === 'pronator-teres' ||
    n === 'pronator-quadratus' ||
    n === 'supinator' ||
    n === 'palmaris-longus' ||
    n.includes('carpi-') ||
    n === 'flexor-digitorum-superficialis' ||
    n === 'flexor-digitorum-profundus' ||
    n === 'flexor-pollicis-longus' ||
    n === 'extensor-digitorum' ||
    n === 'extensor-digiti-minimi' ||
    n === 'abductor-pollicis-longus' ||
    n === 'extensor-pollicis-brevis' ||
    n === 'extensor-pollicis-longus' ||
    n === 'extensor-indicis'
  ) {
    return 'forearm';
  }
  if (
    n === 'biceps-brachii' ||
    n === 'brachialis' ||
    n === 'coracobrachialis' ||
    n === 'triceps-brachii' ||
    n === 'anconeus'
  ) {
    return 'upper_arm';
  }
  if (
    n === 'deltoid' ||
    n === 'pectoralis-major' ||
    n === 'latissimus-dorsi' ||
    n === 'teres-major' ||
    n === 'teres-minor' ||
    n === 'infraspinatus' ||
    n === 'supraspinatus' ||
    n === 'subscapularis'
  ) {
    return 'shoulder_bridge';
  }
  if (
    n === 'gastrocnemius' ||
    n === 'soleus' ||
    n === 'plantaris' ||
    n === 'calcaneal-tendon' ||
    n === 'popliteus' ||
    n.startsWith('tibialis-') ||
    n.startsWith('fibularis-') ||
    n === 'extensor-digitorum-longus' ||
    n === 'extensor-hallucis-longus' ||
    n === 'flexor-digitorum-longus' ||
    n === 'flexor-hallucis-longus'
  ) {
    return 'shin';
  }
  if (
    n === 'rectus-femoris' ||
    n.startsWith('vastus-') ||
    n === 'sartorius' ||
    n === 'gracilis' ||
    n === 'pectineus' ||
    (n.startsWith('adductor-') && !n.includes('pollicis') && !n.includes('hallucis')) ||
    n === 'biceps-femoris' ||
    n === 'semitendinosus' ||
    n === 'semimembranosus'
  ) {
    return 'thigh';
  }
  if (
    n.startsWith('gluteus-') ||
    n === 'tensor-fasciae-latae' ||
    n === 'piriformis' ||
    n.startsWith('gemellus-') ||
    n.startsWith('obturator-') ||
    n === 'quadratus-femoris' ||
    n === 'iliacus' ||
    n === 'psoas-major'
  ) {
    return 'hip_bridge';
  }
  if (
    n === 'frontalis' ||
    n === 'occipitalis' ||
    n === 'epicranial-aponeurosis' ||
    n === 'temporoparietalis' ||
    n.includes('oculi') ||
    n.includes('supercilii') ||
    n === 'procerus' ||
    n.includes('nasi') ||
    n.includes('labii') ||
    n.includes('zygomaticus') ||
    n.includes('oris') ||
    n === 'risorius' ||
    n === 'buccinator' ||
    n === 'mentalis' ||
    n === 'masseter' ||
    n === 'temporalis' ||
    n.includes('pterygoid') ||
    n === 'platysma' ||
    n === 'sternocleidomastoid' ||
    n.includes('hyoid') ||
    n === 'sternothyroid' ||
    n === 'digastric' ||
    n.startsWith('scalenus-') ||
    n.includes('capitis') ||
    n === 'longus-colli' ||
    n === 'splenius-cervicis'
  ) {
    return 'head_neck';
  }

  return 'torso';
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes clean 4-bone Linear Blend Skinning indices and normalized weights for a vertex
 * in unified KineMetria rest-pose meters, guided strictly by its anatomical zone.
 */
function computeVertexSkinWeights(
  x: number,
  y: number,
  z: number,
  zone: AnatomicalZone,
  meshName: string,
  outIdx: [number, number, number, number],
  outW: [number, number, number, number]
) {
  // Right = +Z, Left = -Z
  const isRight = meshName.startsWith('right-')
    ? true
    : meshName.startsWith('left-')
    ? false
    : z >= 0;

  const thighB = isRight ? BONE.THIGH_R : BONE.THIGH_L;
  const shinB = isRight ? BONE.SHIN_R : BONE.SHIN_L;
  const footB = isRight ? BONE.FOOT_R : BONE.FOOT_L;
  const uArmB = isRight ? BONE.UPPER_ARM_R : BONE.UPPER_ARM_L;
  const fArmB = isRight ? BONE.FOREARM_R : BONE.FOREARM_L;
  const handB = isRight ? BONE.HAND_R : BONE.HAND_L;

  outIdx[0] = 0;
  outIdx[1] = 0;
  outIdx[2] = 0;
  outIdx[3] = 0;
  outW[0] = 1;
  outW[1] = 0;
  outW[2] = 0;
  outW[3] = 0;

  switch (zone) {
    case 'head_neck': {
      // Blend lower neck cleanly into Thorax
      const wHead = smoothstep(1.31, 1.4, y);
      outIdx[0] = BONE.NECK_HEAD;
      outIdx[1] = BONE.THORAX;
      outW[0] = wHead;
      outW[1] = 1 - wHead;
      return;
    }

    case 'torso': {
      // Smooth vertical spine weighting across Pelvis -> SpineMid -> Thorax -> NeckHead
      if (y < 0.96) {
        const t = smoothstep(0.84, 0.96, y);
        outIdx[0] = BONE.PELVIS;
        outIdx[1] = BONE.SPINE_MID;
        outW[0] = 1 - t;
        outW[1] = t;
      } else if (y < 1.18) {
        const t = smoothstep(1.03, 1.18, y);
        outIdx[0] = BONE.SPINE_MID;
        outIdx[1] = BONE.THORAX;
        outW[0] = 1 - t;
        outW[1] = t;
      } else if (y > 1.36) {
        const t = smoothstep(1.36, 1.46, y);
        outIdx[0] = BONE.THORAX;
        outIdx[1] = BONE.NECK_HEAD;
        outW[0] = 1 - t;
        outW[1] = t;
      } else {
        outIdx[0] = BONE.THORAX;
        outW[0] = 1;
      }
      return;
    }

    case 'shoulder_bridge': {
      // Deltoid, Pectoralis Major, Latissimus Dorsi, Rotator Cuff:
      // Smoothly transition from Spine/Thorax on medial side to UpperArm at lateral humeral insertion
      const absZ = Math.abs(z);
      const isDeltoid = meshName === 'deltoid';
      const armW = isDeltoid
        ? smoothstep(0.135, 0.2, absZ) * (1 - smoothstep(1.33, 1.38, y) * 0.35)
        : meshName === 'pectoralis-major'
        ? smoothstep(0.125, 0.195, absZ) * 0.78
        : meshName === 'latissimus-dorsi'
        ? smoothstep(0.12, 0.185, absZ) * smoothstep(1.06, 1.24, y) * 0.72
        : smoothstep(0.12, 0.18, absZ) * 0.65;

      const torsoRemain = Math.max(0, 1 - armW);
      if (y < 1.06) {
        const t = smoothstep(0.88, 1.06, y);
        outIdx[0] = uArmB;
        outIdx[1] = BONE.PELVIS;
        outIdx[2] = BONE.SPINE_MID;
        outW[0] = armW;
        outW[1] = torsoRemain * (1 - t);
        outW[2] = torsoRemain * t;
      } else if (y < 1.19) {
        const t = smoothstep(1.06, 1.19, y);
        outIdx[0] = uArmB;
        outIdx[1] = BONE.SPINE_MID;
        outIdx[2] = BONE.THORAX;
        outW[0] = armW;
        outW[1] = torsoRemain * (1 - t);
        outW[2] = torsoRemain * t;
      } else {
        outIdx[0] = uArmB;
        outIdx[1] = BONE.THORAX;
        outW[0] = armW;
        outW[1] = torsoRemain;
      }
      return;
    }

    case 'upper_arm': {
      if (y > 1.28) {
        // Upper shoulder attachment blends slightly into Thorax
        const wThorax = smoothstep(1.28, 1.36, y) * 0.45;
        outIdx[0] = uArmB;
        outIdx[1] = BONE.THORAX;
        outW[0] = 1 - wThorax;
        outW[1] = wThorax;
      } else if (y < 1.09) {
        // Distal elbow attachment blends smoothly into Forearm
        const wFore = smoothstep(1.09, 1.01, y) * 0.55;
        outIdx[0] = uArmB;
        outIdx[1] = fArmB;
        outW[0] = 1 - wFore;
        outW[1] = wFore;
      } else {
        outIdx[0] = uArmB;
        outW[0] = 1;
      }
      return;
    }

    case 'forearm': {
      if (y > 1.02) {
        // Brachioradialis/flexors cross elbow slightly onto UpperArm
        const wUp = smoothstep(1.02, 1.12, y) * 0.65;
        outIdx[0] = fArmB;
        outIdx[1] = uArmB;
        outW[0] = 1 - wUp;
        outW[1] = wUp;
      } else if (y < 0.835) {
        // Distal wrist blend smoothly reaches 100% Hand on palm & fingers (y <= 0.76)
        const wHand = smoothstep(0.835, 0.76, y);
        outIdx[0] = fArmB;
        outIdx[1] = handB;
        outW[0] = 1 - wHand;
        outW[1] = wHand;
      } else {
        outIdx[0] = fArmB;
        outW[0] = 1;
      }
      return;
    }

    case 'hand': {
      const wFore = smoothstep(0.79, 0.83, y) * 0.35;
      outIdx[0] = handB;
      outIdx[1] = fArmB;
      outW[0] = 1 - wFore;
      outW[1] = wFore;
      return;
    }

    case 'hip_bridge': {
      // Glutes & hip flexors smoothly bridge Pelvis -> Thigh across hip level y ~ 0.70..0.87
      const wThigh = smoothstep(0.87, 0.7, y) * 0.66;
      outIdx[0] = BONE.PELVIS;
      outIdx[1] = thighB;
      outW[0] = 1 - wThigh;
      outW[1] = wThigh;
      return;
    }

    case 'thigh': {
      if (y > 0.78) {
        const wPelvis = smoothstep(0.78, 0.87, y) * 0.6;
        outIdx[0] = thighB;
        outIdx[1] = BONE.PELVIS;
        outW[0] = 1 - wPelvis;
        outW[1] = wPelvis;
      } else if (y < 0.46) {
        const wShin = smoothstep(0.46, 0.37, y) * 0.52;
        outIdx[0] = thighB;
        outIdx[1] = shinB;
        outW[0] = 1 - wShin;
        outW[1] = wShin;
      } else {
        outIdx[0] = thighB;
        outW[0] = 1;
      }
      return;
    }

    case 'shin': {
      if (y > 0.39) {
        // Gastrocnemius origins & patella blend slightly across knee onto Thigh
        const wThigh = smoothstep(0.39, 0.46, y) * 0.45;
        outIdx[0] = shinB;
        outIdx[1] = thighB;
        outW[0] = 1 - wThigh;
        outW[1] = wThigh;
      } else if (y < 0.105) {
        // Distal ankle/toe tendons (EDL, EHL, FDL, FHL, tibialis, fibularis) transition smoothly
        // to 100% Foot weight across the ankle crease (ankle rest pos: x ≈ -0.035, y ≈ 0.064)
        // so toe tendons never detach from the foot skeleton at extreme plantarflexion/dorsiflexion.
        const wFootY = smoothstep(0.095, 0.048, y);
        const wFootX = smoothstep(-0.005, 0.035, x) * smoothstep(0.105, 0.062, y);
        const wFoot = Math.max(wFootY, wFootX);
        outIdx[0] = shinB;
        outIdx[1] = footB;
        outW[0] = 1 - wFoot;
        outW[1] = wFoot;
      } else {
        outIdx[0] = shinB;
        outW[0] = 1;
      }
      return;
    }

    case 'foot': {
      // Only the talar dome directly inside the ankle mortise blends lightly onto Shin;
      // midfoot, forefoot, sole, and toes stay 100% rigid with Foot bone.
      const wShin = smoothstep(0.058, 0.088, y) * smoothstep(0.015, -0.015, x) * 0.22;
      outIdx[0] = footB;
      outIdx[1] = shinB;
      outW[0] = 1 - wShin;
      outW[1] = wShin;
      return;
    }
  }
}

/**
 * Converts a single BodyParts3D BufferGeometry into unified KineMetria rest-pose meters,
 * adds `restPos` (for 3D striated muscle grain without UVs), and attaches exact
 * `skinIndex` + `skinWeight` attributes for GPU Linear Blend Skinning.
 */
const _prepVec = new THREE.Vector3();
const _prepNorm = new THREE.Vector3();
const _prepNormMat = new THREE.Matrix3();

function prepareAnatomicalGeometry(
  rawGeo: THREE.BufferGeometry,
  meshName: string,
  isBone: boolean,
  matrixWorld: THREE.Matrix4
): THREE.BufferGeometry {
  const srcGeo = rawGeo.index ? rawGeo.toNonIndexed() : rawGeo;
  const srcPos = srcGeo.getAttribute('position');
  const srcNorm = srcGeo.getAttribute('normal');
  const count = srcPos.count;

  const scale = isBone ? SKELETON_SCALE : MUSCLES_SCALE;
  const center = isBone ? SKELETON_CENTER_MM : MUSCLES_CENTER_MM;
  const zone = classifyAnatomicalZone(meshName, isBone);

  const positions = new Float32Array(count * 3);
  const normals = srcNorm ? new Float32Array(count * 3) : null;
  const restPositions = new Float32Array(count * 3);
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);

  const idxTuple: [number, number, number, number] = [0, 0, 0, 0];
  const wTuple: [number, number, number, number] = [1, 0, 0, 0];
  _prepNormMat.getNormalMatrix(matrixWorld);

  for (let i = 0; i < count; i++) {
    // Decode quantized/interleaved local coordinates cleanly into Float32 scene space
    _prepVec.fromBufferAttribute(srcPos, i).applyMatrix4(matrixWorld);

    // Recover exact BodyParts3D source millimeters
    const srcX = _prepVec.x / scale + center[0];
    const srcZ = _prepVec.y / scale + center[2];
    const srcY = -_prepVec.z / scale + center[1];

    // Map into right-handed KineMetria meters (+X anterior, +Y up from soles, +Z right)
    const kx = -(srcY - ORIGIN_Y_MM) * 0.001;
    const ky = (srcZ - FLOOR_Z_MM) * 0.001;
    const kz = -(srcX - ORIGIN_X_MM) * 0.001;

    const i3 = i * 3;
    positions[i3] = kx;
    positions[i3 + 1] = ky;
    positions[i3 + 2] = kz;

    restPositions[i3] = kx;
    restPositions[i3 + 1] = ky;
    restPositions[i3 + 2] = kz;

    if (srcNorm && normals) {
      _prepNorm.fromBufferAttribute(srcNorm, i).applyMatrix3(_prepNormMat).normalize();
      // Matching +90° Y rotation on normals (determinant = +1)
      normals[i3] = _prepNorm.z;
      normals[i3 + 1] = _prepNorm.y;
      normals[i3 + 2] = -_prepNorm.x;
    }

    computeVertexSkinWeights(kx, ky, kz, zone, meshName, idxTuple, wTuple);
    const i4 = i * 4;
    skinIndices[i4] = idxTuple[0];
    skinIndices[i4 + 1] = idxTuple[1];
    skinIndices[i4 + 2] = idxTuple[2];
    skinIndices[i4 + 3] = idxTuple[3];

    skinWeights[i4] = wTuple[0];
    skinWeights[i4 + 1] = wTuple[1];
    skinWeights[i4 + 2] = wTuple[2];
    skinWeights[i4 + 3] = wTuple[3];
  }

  if (srcGeo !== rawGeo) {
    srcGeo.dispose();
  }

  const outGeo = new THREE.BufferGeometry();
  outGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  if (normals) {
    outGeo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  } else {
    outGeo.computeVertexNormals();
  }
  outGeo.setAttribute('restPos', new THREE.BufferAttribute(restPositions, 3));
  outGeo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  outGeo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));

  return outGeo;
}

/**
 * Creates a photorealistic PBR anatomical striated muscle material using MeshPhysicalMaterial
 * extended via onBeforeCompile with seamless 3D rest-pose myofibril fiber striations,
 * biological tissue sheen, and crisp direct illumination.
 */
function createStriatedMuscleMaterial(baseColor: THREE.Color, isGhost: boolean): THREE.MeshPhysicalMaterial {
  if (isGhost) {
    return new THREE.MeshPhysicalMaterial({
      color: '#F59E0B',
      emissive: new THREE.Color('#D97706'),
      emissiveIntensity: 0.3,
      roughness: 0.42,
      metalness: 0.04,
      transparent: true,
      opacity: 0.28,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
  }

  const uActivation = { value: 0.0 };
  const uWindowMode = { value: 0.0 }; // 0=solid, 1=lats lumbar erector window, 2=trapezius thoracic/rhomboid window
  const uWindowStrength = { value: 0.0 };
  const mat = new THREE.MeshPhysicalMaterial({
    color: baseColor.clone(),
    roughness: 0.48,
    metalness: 0.02,
    clearcoat: 0.08,
    clearcoatRoughness: 0.56,
    sheen: 0.03,
    sheenRoughness: 0.72,
    sheenColor: new THREE.Color('#3A3230'),
    emissive: new THREE.Color('#000000'),
    emissiveIntensity: 0,
  });
  mat.userData.uActivation = uActivation;
  mat.userData.uWindowMode = uWindowMode;
  mat.userData.uWindowStrength = uWindowStrength;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uActivation = uActivation;
    shader.uniforms.uWindowMode = uWindowMode;
    shader.uniforms.uWindowStrength = uWindowStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 restPos;
        varying vec3 vRestPos;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vRestPos = restPos;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform float uActivation;
        uniform float uWindowMode;
        uniform float uWindowStrength;
        varying vec3 vRestPos;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        // Anatomical deep-muscle windows:
        // - Mode 1: lumbar erector window beneath latissimus-dorsi thoracolumbar aponeurosis
        // - Mode 2/3: thoracic erector / rhomboid window beneath trapezius
        // - Mode 4: anterior rectus-sheath window along linea semilunaris of obliques so
        //           rectus-abdominis (core) shows its exact true color on the front abdomen
        float windowEdge = 0.0;
        if (uWindowStrength > 0.5) {
          if (uWindowMode > 3.5) {
            if (vRestPos.x > 0.048 && vRestPos.y > 0.815 && vRestPos.y < 1.205) {
              float lowTaper = smoothstep(0.815, 0.94, vRestPos.y);
              float topFade = 1.0 - smoothstep(1.13, 1.205, vRestPos.y);
              float halfW = mix(0.036, 0.072, lowTaper) * topFade;
              float distToEdge = abs(vRestPos.z) - halfW;
              if (distToEdge < 0.0) discard;
              windowEdge = 1.0 - smoothstep(0.0, 0.007, distToEdge);
            }
          } else if (vRestPos.x < -0.018) {
            if (uWindowMode > 0.5 && uWindowMode < 1.5 && vRestPos.y > 0.82 && vRestPos.y < 1.21) {
              float topFade = 1.0 - smoothstep(1.07, 1.21, vRestPos.y);
              float botFade = smoothstep(0.82, 0.90, vRestPos.y);
              float halfW = 0.076 * topFade * botFade;
              float distToEdge = abs(vRestPos.z) - halfW;
              if (distToEdge < 0.0) discard;
              windowEdge = 1.0 - smoothstep(0.0, 0.008, distToEdge);
            } else if (uWindowMode > 1.5 && vRestPos.y > 1.05 && vRestPos.y < 1.35) {
              float targetW = uWindowMode > 2.5 ? 0.082 : 0.056;
              float topFade = 1.0 - smoothstep(1.24, 1.35, vRestPos.y);
              float botFade = smoothstep(1.05, 1.13, vRestPos.y);
              float halfW = targetW * topFade * botFade;
              float distToEdge = abs(vRestPos.z) - halfW;
              if (distToEdge < 0.0) discard;
              windowEdge = 1.0 - smoothstep(0.0, 0.007, distToEdge);
            }
          }
        }
        // Fine anatomical myofibril striations (2-4mm fascicle grain) locked to 3D rest-pose coords
        float flow = sin(vRestPos.y * 24.0 + vRestPos.x * 16.0) * 0.28 + cos(vRestPos.y * 13.0 - vRestPos.z * 18.0) * 0.22;
        float microA = sin((vRestPos.x * 340.0 + vRestPos.z * 340.0) + flow * 5.0);
        float microB = sin((vRestPos.x * 580.0 - vRestPos.z * 520.0) + vRestPos.y * 42.0);
        float bundle = sin((vRestPos.x * 165.0 + vRestPos.z * 165.0) + flow * 3.2);
        // Subtle darker inter-fascicular grooves + clean organic fiber highlights across all role hues
        float fiberContrast = 1.0 + uActivation * 0.38;
        float fiberShade = 0.92 + (0.065 * microA + 0.035 * microB + 0.045 * bundle) * fiberContrast;
        float groove = smoothstep(0.68, 0.98, abs(bundle));
        diffuseColor.rgb *= fiberShade * (1.0 - groove * 0.09);
        // Subtle silvery aponeurosis rim along dissection edge
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.82, 0.80), windowEdge * 0.45);
        // Ultra-subtle silvery epimysium sheen along fine tendon transitions (kept subtle to preserve chroma)
        float epimysium = smoothstep(0.92, 0.995, microA * bundle);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.84, 0.84, 0.86), epimysium * (0.045 - uActivation * 0.03));`
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        // Modulate direct tissue self-illumination along actual myofibril bundles so fibers glow organically from within
        float emFiber = 0.86 + 0.18 * (0.5 + 0.5 * sin((vRestPos.x * 340.0 + vRestPos.z * 340.0) + vRestPos.y * 22.0))
                             + 0.12 * (0.5 + 0.5 * sin((vRestPos.x * 165.0 + vRestPos.z * 165.0) - vRestPos.y * 14.0));
        totalEmissiveRadiance *= mix(1.0, emFiber, clamp(uActivation * 1.25, 0.0, 1.0));`
      );
  };
  mat.customProgramCacheKey = () => 'kinemetria-striated-ecorche-v7';

  return mat;
}

/**
 * Computes an orthonormal rest or live transform matrix for a bone segment A -> B
 * with local +Y along (B - A), local +X toward anteriorHint, local +Z = X x Y.
 */
function buildBoneTransformMatrix(
  a: Vec3,
  b: Vec3,
  anteriorHint: THREE.Vector3,
  scaleX: number,
  scaleY: number,
  scaleZ: number,
  targetMat: THREE.Matrix4
) {
  _vA.set(a.x, a.y, a.z);
  _vB.set(b.x, b.y, b.z);
  _vAxis.subVectors(_vB, _vA);
  const len = Math.max(0.02, _vAxis.length());
  _vAxis.divideScalar(len);

  // Orthonormal basis: Y = _vAxis, Z = normalize(ant x Y), X = normalize(Y x Z)
  _vLat.crossVectors(anteriorHint, _vAxis);
  if (_vLat.lengthSq() < 1e-5) {
    _vLat.set(0, 0, 1);
  } else {
    _vLat.normalize();
  }
  _vFwd.crossVectors(_vAxis, _vLat).normalize();

  _matBasis.makeBasis(_vFwd, _vAxis, _vLat);
  _quat.setFromRotationMatrix(_matBasis);
  _vScale.set(scaleX, scaleY, scaleZ);
  targetMat.compose(_vA, _quat, _vScale);
}

export interface AnatomyAtlasCache {
  muscleGeosByGroup: Record<string, THREE.BufferGeometry>;
  skeletonGeo: THREE.BufferGeometry;
  restMatrices: THREE.Matrix4[];
  bindInverses: THREE.Matrix4[];
  restLengths: number[];
}

// Compute exact rest-pose matrices & inverse bind matrices once
function createRestBindInverses(): {
  restMatrices: THREE.Matrix4[];
  inverses: THREE.Matrix4[];
  restLengths: number[];
} {
  const restMatrices: THREE.Matrix4[] = [];
  const inverses: THREE.Matrix4[] = [];
  const restLengths: number[] = [];

  for (let i = 0; i < BONE_COUNT; i++) {
    const def = REST_BONES[i];
    const a: Vec3 = { x: def.a[0], y: def.a[1], z: def.a[2] };
    const b: Vec3 = { x: def.b[0], y: def.b[1], z: def.b[2] };
    const len = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    restLengths.push(len);

    const restMat = new THREE.Matrix4();
    _vAnt.set(def.ant[0], def.ant[1], def.ant[2]).normalize();
    buildBoneTransformMatrix(a, b, _vAnt, 1, 1, 1, restMat);
    restMatrices.push(restMat);
    inverses.push(restMat.clone().invert());
  }

  return { restMatrices, inverses, restLengths };
}

// Module-level cached promise so switching between 2D and 3D views never re-downloads or re-parses the GLBs!
let atlasLoadPromise: Promise<AnatomyAtlasCache> | null = null;

export function loadAnatomyAtlasCache(): Promise<AnatomyAtlasCache> {
  if (atlasLoadPromise) return atlasLoadPromise;

  atlasLoadPromise = (async () => {
    const cached = await readCachedAtlasFromDb();
    if (cached) {
      const { restMatrices, inverses, restLengths } = createRestBindInverses();
      return {
        muscleGeosByGroup: cached.muscleGeosByGroup,
        skeletonGeo: cached.skeletonGeo,
        restMatrices,
        bindInverses: inverses,
        restLengths,
      };
    }

    await MeshoptDecoder.ready;
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    const baseUrl = import.meta.env.BASE_URL || '/';
    const [musclesGltf, skeletonGltf] = await Promise.all([
      loader.loadAsync(`${baseUrl}models/muscles.glb`),
      loader.loadAsync(`${baseUrl}models/skeleton.glb`),
    ]);

    musclesGltf.scene.updateMatrixWorld(true);
    skeletonGltf.scene.updateMatrixWorld(true);

    // Group & skin all 177 real MRI muscles by KineMetria muscle group
    const groupedMuscleGeos: Record<string, THREE.BufferGeometry[]> = {};
    musclesGltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        const groupId = classifyMuscleGroup(mesh.name);
        const prepared = prepareAnatomicalGeometry(mesh.geometry, mesh.name, false, mesh.matrixWorld);
        if (!groupedMuscleGeos[groupId]) groupedMuscleGeos[groupId] = [];
        groupedMuscleGeos[groupId].push(prepared);
        mesh.geometry.dispose();
      }
    });

    const muscleGeosByGroup: Record<string, THREE.BufferGeometry> = {};
    for (const [groupId, list] of Object.entries(groupedMuscleGeos)) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      if (merged) {
        merged.computeBoundingSphere();
        muscleGeosByGroup[groupId] = merged;
      }
    }

    // Merge all 242 real MRI human bones into 1 single GPU-skinned osteology mesh
    const boneGeos: THREE.BufferGeometry[] = [];
    skeletonGltf.scene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        boneGeos.push(prepareAnatomicalGeometry(mesh.geometry, mesh.name, true, mesh.matrixWorld));
        mesh.geometry.dispose();
      }
    });
    const skeletonGeo = mergeGeometries(boneGeos, false);
    boneGeos.forEach((g) => g.dispose());
    if (!skeletonGeo) {
      throw new Error('Failed to merge BodyParts3D skeleton geometry');
    }
    skeletonGeo.computeBoundingSphere();

    // Persist GPU-ready buffers asynchronously so future visits start without downloading or merging
    void writeCachedAtlasToDb(muscleGeosByGroup, skeletonGeo);

    const { restMatrices, inverses, restLengths } = createRestBindInverses();

    return {
      muscleGeosByGroup,
      skeletonGeo,
      restMatrices,
      bindInverses: inverses,
      restLengths,
    };
  })().catch((err) => {
    atlasLoadPromise = null;
    throw err;
  });

  return atlasLoadPromise;
}

export interface AnatomyAtlasRig {
  root: THREE.Group;
  isGhost: boolean;
  bones: THREE.Bone[];
  skeleton: THREE.Skeleton;
  restLengths: number[];
  skeletonMesh: THREE.SkinnedMesh;
  skeletonMat: THREE.MeshPhysicalMaterial;
  muscleMeshesByGroup: Record<string, THREE.SkinnedMesh>;
  muscleMaterialsByGroup: Record<string, THREE.MeshPhysicalMaterial>;
  interactiveMeshes: THREE.SkinnedMesh[];
  // Barbell assembly
  barGroup: THREE.Group;
  barShaft: THREE.Mesh;
  plateL: THREE.Mesh;
  plateR: THREE.Mesh;
  plateRingL: THREE.Mesh;
  plateRingR: THREE.Mesh;
  dispose: () => void;
}

export function createAnatomyAtlasRig(
  cache: AnatomyAtlasCache,
  isGhost: boolean,
  barGeos: { cylinder: THREE.BufferGeometry }
): AnatomyAtlasRig {
  const root = new THREE.Group();

  // Create flat 16-bone hierarchy initialized in exact rest pose
  const bones: THREE.Bone[] = [];
  for (let i = 0; i < BONE_COUNT; i++) {
    const b = new THREE.Bone();
    b.matrixAutoUpdate = false;
    b.matrix.copy(cache.restMatrices[i]);
    b.matrixWorld.copy(cache.restMatrices[i]);
    root.add(b);
    bones.push(b);
  }
  const bindInverses = cache.bindInverses.map((m) => m.clone());
  const skeleton = new THREE.Skeleton(bones, bindInverses);
  // Explicit identity bindMatrix prevents Three.js SkinnedMesh.bind() from wiping custom bindInverses!
  const identityBindMatrix = new THREE.Matrix4();

  // 1) Real 242-Bone MRI Human Skeleton SkinnedMesh
  const skeletonMat = isGhost
    ? new THREE.MeshPhysicalMaterial({
        color: '#FBBF24',
        emissive: new THREE.Color('#B45309'),
        emissiveIntensity: 0.28,
        roughness: 0.44,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    : new THREE.MeshPhysicalMaterial({
        color: '#E9E1D2',
        roughness: 0.54,
        metalness: 0.02,
        clearcoat: 0.14,
        clearcoatRoughness: 0.52,
        sheen: 0.18,
        sheenColor: new THREE.Color('#FFFBF2'),
      });

  const skeletonMesh = new THREE.SkinnedMesh(cache.skeletonGeo, skeletonMat);
  skeletonMesh.bind(skeleton, identityBindMatrix);
  skeletonMesh.frustumCulled = false;
  skeletonMesh.castShadow = !isGhost;
  skeletonMesh.receiveShadow = !isGhost;
  if (isGhost) skeletonMesh.renderOrder = 3;
  root.add(skeletonMesh);

  // 2) 177 Real MRI Muscles grouped into 15 GPU-Skinned Anatomical Meshes
  const muscleMeshesByGroup: Record<string, THREE.SkinnedMesh> = {};
  const muscleMaterialsByGroup: Record<string, THREE.MeshPhysicalMaterial> = {};
  const interactiveMeshes: THREE.SkinnedMesh[] = [];

  for (const [groupId, geo] of Object.entries(cache.muscleGeosByGroup)) {
    // For the ghost silhouette, only include primary body groups to keep draw cost light
    if (isGhost && groupId === 'tendons') continue;

    let mat: THREE.MeshPhysicalMaterial;
    if (groupId === 'tendons') {
      mat = new THREE.MeshPhysicalMaterial({
        color: '#EFE9DE',
        roughness: 0.42,
        metalness: 0.02,
        clearcoat: 0.2,
        clearcoatRoughness: 0.4,
      });
    } else if (groupId === 'passive_anatomy') {
      mat = createStriatedMuscleMaterial(PASSIVE_MUSCLE_COLOR, isGhost);
    } else {
      mat = createStriatedMuscleMaterial(REST_MUSCLE_COLOR, isGhost);
    }

    const skinned = new THREE.SkinnedMesh(geo, mat);
    skinned.bind(skeleton, identityBindMatrix);
    skinned.frustumCulled = false;
    skinned.castShadow = !isGhost;
    skinned.receiveShadow = !isGhost;
    if (isGhost) skinned.renderOrder = 3;

    if (!isGhost && groupId !== 'tendons' && groupId !== 'passive_anatomy') {
      skinned.userData.muscleId = groupId;
      skinned.layers.enable(1); // dedicated raycasting layer for clicking real muscles
      interactiveMeshes.push(skinned);
    }

    root.add(skinned);
    muscleMeshesByGroup[groupId] = skinned;
    muscleMaterialsByGroup[groupId] = mat;
  }

  // 3) Olympic Barbell Assembly
  const barGroup = new THREE.Group();
  const shaftMat = isGhost
    ? skeletonMat
    : new THREE.MeshStandardMaterial({
        color: '#E2E8F0',
        roughness: 0.16,
        metalness: 0.94,
      });
  const plateMat = isGhost
    ? skeletonMat
    : new THREE.MeshStandardMaterial({
        color: '#1E293B',
        roughness: 0.56,
        metalness: 0.22,
      });
  const plateAccentMat = isGhost
    ? skeletonMat
    : new THREE.MeshStandardMaterial({
        color: '#2563EB',
        roughness: 0.34,
        metalness: 0.34,
      });

  const barShaft = new THREE.Mesh(barGeos.cylinder, shaftMat);
  barShaft.rotation.x = Math.PI / 2;
  barShaft.castShadow = !isGhost;
  barGroup.add(barShaft);

  const plateL = new THREE.Mesh(barGeos.cylinder, plateMat);
  plateL.rotation.x = Math.PI / 2;
  plateL.castShadow = !isGhost;
  barGroup.add(plateL);

  const plateR = new THREE.Mesh(barGeos.cylinder, plateMat);
  plateR.rotation.x = Math.PI / 2;
  plateR.castShadow = !isGhost;
  barGroup.add(plateR);

  const plateRingL = new THREE.Mesh(barGeos.cylinder, plateAccentMat);
  plateRingL.rotation.x = Math.PI / 2;
  barGroup.add(plateRingL);

  const plateRingR = new THREE.Mesh(barGeos.cylinder, plateAccentMat);
  plateRingR.rotation.x = Math.PI / 2;
  barGroup.add(plateRingR);

  root.add(barGroup);

  return {
    root,
    isGhost,
    bones,
    skeleton,
    restLengths: cache.restLengths,
    skeletonMesh,
    skeletonMat,
    muscleMeshesByGroup,
    muscleMaterialsByGroup,
    interactiveMeshes,
    barGroup,
    barShaft,
    plateL,
    plateR,
    plateRingL,
    plateRingR,
    dispose: () => {
      skeletonMat.dispose();
      Object.values(muscleMaterialsByGroup).forEach((m) => m.dispose());
      if (!isGhost) {
        shaftMat.dispose();
        plateMat.dispose();
        plateAccentMat.dispose();
      }
      skeleton.dispose();
    },
  };
}

const _segUp = new THREE.Vector3();
const _pelvisAnt = new THREE.Vector3();
const _spineMidAnt = new THREE.Vector3();
const _thoraxAnt = new THREE.Vector3();
const _headAnt = new THREE.Vector3();

/**
 * Drives all 16 biomechanical skeleton bones from solvePose3D (with exact user anthropometric
 * bone lengths and proportional mass scaling), and updates direct muscle-tissue illumination.
 */
export function updateAnatomyAtlasRig(
  rig: AnatomyAtlasRig,
  pose: Pose3D,
  exerciseId: ExerciseId,
  anthro: Anthropometrics,
  muscles: MuscleInfo[],
  showMuscles: boolean,
  displayMode: AnatomyDisplayMode,
  highlightedMuscleId: string | null
) {
  const isSupine = exerciseId === 'bench' || exerciseId === 'crunch';

  // Proportional anthropometric radial scaling (referenced to BodyParts3D 165cm / 68kg base)
  const chestScaleX = THREE.MathUtils.clamp(anthro.chestDepthCm / 22.0, 0.82, 1.32);
  const shoulderScaleZ = THREE.MathUtils.clamp(anthro.shoulderWidthCm / 38.5, 0.85, 1.35);
  const massScale = THREE.MathUtils.clamp(
    Math.pow(Math.max(45, anthro.bodyWeightKg) / 72, 0.28),
    0.88,
    1.22
  );
  const heightScale = THREE.MathUtils.clamp(anthro.heightCm / 168, 0.88, 1.2);

  // Torso axis, anterior facing normal & continuous torsoRight vector (supports 3D lateral shift/tilt)
  _torsoUp
    .set(
      pose.neckBase.x - pose.pelvisCenter.x,
      pose.neckBase.y - pose.pelvisCenter.y,
      pose.neckBase.z - pose.pelvisCenter.z
    )
    .normalize();
  if (isSupine) {
    _torsoAnt.set(-_torsoUp.y, _torsoUp.x, 0);
  } else {
    _torsoAnt.set(_torsoUp.y, -_torsoUp.x, 0);
  }
  _torsoAnt.addScaledVector(_torsoUp, -_torsoAnt.dot(_torsoUp));
  if (_torsoAnt.lengthSq() < 1e-4) {
    _torsoAnt.set(isSupine ? 0 : 1, isSupine ? 1 : 0, 0);
  } else {
    _torsoAnt.normalize();
  }
  _torsoRight.crossVectors(_torsoAnt, _torsoUp).normalize();

  const lerpPt = (a: Vec3, b: Vec3, t: number): Vec3 => ({
    x: THREE.MathUtils.lerp(a.x, b.x, t),
    y: THREE.MathUtils.lerp(a.y, b.y, t),
    z: THREE.MathUtils.lerp(a.z, b.z, t),
  });

  const setBone = (
    idx: number,
    a: Vec3,
    b: Vec3,
    antHint: THREE.Vector3,
    sx: number,
    sz: number,
    forceLenScale?: number
  ) => {
    const dist = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    const sy = forceLenScale ?? THREE.MathUtils.clamp(dist / Math.max(0.05, rig.restLengths[idx]), 0.55, 1.65);
    buildBoneTransformMatrix(a, b, antHint, sx, sy, sz, rig.bones[idx].matrix);
    rig.bones[idx].matrixWorld.copy(rig.bones[idx].matrix);
  };

  // =========================================================================
  // 1) MULTI-SEGMENT VERTEBRAL COLUMN: PELVIS, LUMBAR/SPINE_MID, THORAX & HEAD
  // =========================================================================
  // pose.lumbarCurveOffsetM > 0 bows mid-spine posteriorly (-_torsoAnt: kyphosis / butt-wink / crunch curl),
  // pose.lumbarCurveOffsetM < 0 bows mid-spine anteriorly (+_torsoAnt: hyperlordosis / bench arch).
  // pose.thoracicCurveOffsetM refines upper-thoracic curve independently (proud chest extension vs kyphosis/curl).
  const lumbarM = pose.lumbarCurveOffsetM || 0;
  const thoracicM = pose.thoracicCurveOffsetM ?? lumbarM * 0.72;

  const pelvisTopRaw = lerpPt(pose.pelvisCenter, pose.neckBase, 0.25);
  const pelvisTop: Vec3 = {
    x: pelvisTopRaw.x - _torsoAnt.x * lumbarM * 0.56,
    y: pelvisTopRaw.y - _torsoAnt.y * lumbarM * 0.56,
    z: pelvisTopRaw.z - _torsoAnt.z * lumbarM * 0.56,
  };
  const spineTopRaw = lerpPt(pose.pelvisCenter, pose.neckBase, 0.59);
  const spineTopOff = lumbarM * 0.76 + thoracicM * 0.30;
  const spineTop: Vec3 = {
    x: spineTopRaw.x - _torsoAnt.x * spineTopOff,
    y: spineTopRaw.y - _torsoAnt.y * spineTopOff,
    z: spineTopRaw.z - _torsoAnt.z * spineTopOff,
  };

  // Orient lower pelvis tail along the true lower-lumbar tangent so pelvis stays anchored on mat during Crunch
  _segUp.set(
    pelvisTop.x - pose.pelvisCenter.x,
    pelvisTop.y - pose.pelvisCenter.y,
    pelvisTop.z - pose.pelvisCenter.z
  );
  if (_segUp.lengthSq() > 1e-6) _segUp.normalize();
  else _segUp.copy(_torsoUp);
  const pelvisBot: Vec3 = {
    x: pose.pelvisCenter.x - _segUp.x * 0.06,
    y: pose.pelvisCenter.y - _segUp.y * 0.06,
    z: pose.pelvisCenter.z - _segUp.z * 0.06,
  };

  const headTop: Vec3 = {
    x: pose.neckBase.x + (pose.head.x - pose.neckBase.x) * 1.15,
    y: pose.neckBase.y + (pose.head.y - pose.neckBase.y) * 1.15,
    z: pose.neckBase.z + (pose.head.z - pose.neckBase.z) * 1.15,
  };

  // Per-segment exact orthogonal anterior normals: cross(_segUp, _torsoRight) === local anterior chest normal
  // in BOTH upright and supine frames without any sign flips or shear!
  const computeSegmentAnt = (a: Vec3, b: Vec3, out: THREE.Vector3) => {
    _segUp.set(b.x - a.x, b.y - a.y, b.z - a.z);
    if (_segUp.lengthSq() < 1e-6) {
      out.copy(_torsoAnt);
      return out;
    }
    _segUp.normalize();
    out.crossVectors(_segUp, _torsoRight);
    if (out.lengthSq() < 1e-4) out.copy(_torsoAnt);
    else out.normalize();
    return out;
  };

  computeSegmentAnt(pelvisBot, pelvisTop, _pelvisAnt);
  computeSegmentAnt(pelvisTop, spineTop, _spineMidAnt);
  computeSegmentAnt(spineTop, pose.neckBase, _thoraxAnt);
  computeSegmentAnt(pose.neckBase, headTop, _headAnt);

  setBone(BONE.PELVIS, pelvisBot, pelvisTop, _pelvisAnt, chestScaleX * 0.96, shoulderScaleZ * 0.94);
  setBone(BONE.SPINE_MID, pelvisTop, spineTop, _spineMidAnt, chestScaleX * 0.98, shoulderScaleZ * 0.95);
  setBone(BONE.THORAX, spineTop, pose.neckBase, _thoraxAnt, chestScaleX, shoulderScaleZ);
  if (isSupine) {
    setBone(BONE.NECK_HEAD, pose.neckBase, headTop, _headAnt, heightScale, heightScale, heightScale);
  } else {
    _vTmp1.set(1, 0, 0).lerp(_headAnt, 0.45).normalize();
    setBone(BONE.NECK_HEAD, pose.neckBase, headTop, _vTmp1, heightScale, heightScale, heightScale);
  }

  // =========================================================================
  // 2) LEGS (THIGH, SHIN, FOOT)
  // =========================================================================
  const updateLeg = (
    thighIdx: number,
    shinIdx: number,
    footIdx: number,
    hip: Vec3,
    knee: Vec3,
    ankle: Vec3,
    heel: Vec3,
    toe: Vec3
  ) => {
    // Femur anterior normal
    _vTmp1.set(knee.x - hip.x, knee.y - hip.y, knee.z - hip.z).normalize();
    _femAnt.set(-_vTmp1.y, _vTmp1.x, 0);
    if (_femAnt.lengthSq() < 1e-4) _femAnt.copy(_torsoAnt);
    else _femAnt.normalize();
    if (isSupine) _femAnt.negate();

    setBone(thighIdx, hip, knee, _femAnt, massScale, massScale);

    // Shin anterior normal (points +X standing, -X supine on bench/mat)
    _vTmp2.set(ankle.x - knee.x, ankle.y - knee.y, ankle.z - knee.z).normalize();
    _tibAnt.set(-_vTmp2.y, _vTmp2.x, 0);
    if (_tibAnt.lengthSq() < 1e-4) _tibAnt.set(isSupine ? -1 : 1, 0, 0);
    else _tibAnt.normalize();
    if (isSupine ? _tibAnt.x > 0.15 : _tibAnt.x < -0.15) _tibAnt.negate();

    setBone(shinIdx, knee, ankle, _tibAnt, massScale, massScale);

    // Foot (heel -> toe, anterior hint = +Y upward)
    const heelLift: Vec3 = { x: heel.x, y: heel.y + 0.018, z: heel.z };
    const toeLift: Vec3 = { x: toe.x, y: toe.y + 0.018, z: toe.z };
    setBone(footIdx, heelLift, toeLift, _vUp, heightScale, heightScale);
  };

  // On supine exercises (Bench & Crunch: head +X, chest +Y), anatomical Right = -Z (pose.*.left)
  // and anatomical Left = +Z (pose.*.right), keeping left/right limbs 100% aligned with the supine torso!
  const legL = isSupine
    ? {
        hip: pose.hips.right,
        knee: pose.knees.right,
        ankle: pose.ankles.right,
        heel: pose.footHeels.right,
        toe: pose.footToes.right,
      }
    : {
        hip: pose.hips.left,
        knee: pose.knees.left,
        ankle: pose.ankles.left,
        heel: pose.footHeels.left,
        toe: pose.footToes.left,
      };
  const legR = isSupine
    ? {
        hip: pose.hips.left,
        knee: pose.knees.left,
        ankle: pose.ankles.left,
        heel: pose.footHeels.left,
        toe: pose.footToes.left,
      }
    : {
        hip: pose.hips.right,
        knee: pose.knees.right,
        ankle: pose.ankles.right,
        heel: pose.footHeels.right,
        toe: pose.footToes.right,
      };

  updateLeg(BONE.THIGH_L, BONE.SHIN_L, BONE.FOOT_L, legL.hip, legL.knee, legL.ankle, legL.heel, legL.toe);
  updateLeg(BONE.THIGH_R, BONE.SHIN_R, BONE.FOOT_R, legR.hip, legR.knee, legR.ankle, legR.heel, legR.toe);

  // =========================================================================
  // 3) ARMS (UPPER ARM, FOREARM, HAND)
  // =========================================================================
  const updateArm = (
    uArmIdx: number,
    fArmIdx: number,
    handIdx: number,
    shoulder: Vec3,
    elbow: Vec3,
    wrist: Vec3
  ) => {
    // Exact bar shaft contact point at this hand's lateral Z coordinate (tracks asymmetric bar roll)
    const gripX = exerciseId === 'pullup' ? 0 : wrist.x;
    const gripY = exerciseId === 'pullup' ? 2.6 : wrist.y;
    const gripPt: Vec3 = { x: gripX, y: gripY, z: wrist.z };

    _vTmp1.set(elbow.x - shoulder.x, elbow.y - shoulder.y, elbow.z - shoulder.z).normalize();
    _vTmp2.set(gripPt.x - elbow.x, gripPt.y - elbow.y, gripPt.z - elbow.z);
    const elbowToBarLen = Math.max(0.08, _vTmp2.length());
    _vTmp3.copy(_vTmp2).divideScalar(elbowToBarLen);

    // Continuous 360° anatomical biceps reference: torsoRight x humerusDir never flips overhead or supine
    _armFlex.crossVectors(_torsoRight, _vTmp1);
    if (_armFlex.lengthSq() < 1e-4) {
      _armFlex.copy(_torsoAnt);
    } else {
      _armFlex.normalize();
    }
    // Blend gently toward actual elbow flexion vector when elbow is clearly bent
    const proj = _vTmp2.dot(_vTmp1);
    _vTmp2.addScaledVector(_vTmp1, -proj);
    const bendMag = _vTmp2.length();
    if (bendMag > 0.04) {
      _vTmp2.divideScalar(bendMag);
      if (_vTmp2.dot(_armFlex) > -0.2) {
        const blend = THREE.MathUtils.clamp((bendMag - 0.04) / 0.14, 0, 0.7);
        _armFlex.lerp(_vTmp2, blend).normalize();
      }
    }

    setBone(uArmIdx, shoulder, elbow, _armFlex, massScale, massScale);

    // Exercise-specific anatomical palm normal:
    // Pull-up / OHP / Squat: palm faces +X; Bench & Deadlift: palm faces -X; Crunch: relaxed palm facing thorax/inward
    if (exerciseId === 'crunch') {
      _handAnt.copy(_thoraxAnt).negate();
    } else if (exerciseId === 'bench' || exerciseId === 'deadlift') {
      _handAnt.set(-1, 0, 0);
    } else {
      _handAnt.set(1, 0, 0);
    }
    // Project palm normal orthogonal to forearm axis so wrist & hand share a twist-free anatomical basis
    const hProj = _handAnt.dot(_vTmp3);
    _handAnt.addScaledVector(_vTmp3, -hProj);
    if (_handAnt.lengthSq() < 1e-4) {
      _handAnt.copy(_torsoAnt);
    } else {
      _handAnt.normalize();
    }

    // Pull carpal wrist joint proximal to bar shaft (in Crunch, hands rest open on sternum/temples/overhead)
    const proximalOffset =
      exerciseId === 'crunch'
        ? 0.012
        : exerciseId === 'deadlift'
        ? 0.050
        : exerciseId === 'pullup'
        ? 0.044
        : exerciseId === 'squat'
        ? 0.044
        : 0.042;
    const dorsalClearance =
      exerciseId === 'crunch'
        ? 0.0
        : exerciseId === 'pullup'
        ? 0.013
        : 0.012;
    const safeProximal = Math.min(proximalOffset, elbowToBarLen * 0.26);

    const actualWrist: Vec3 = {
      x: gripPt.x - _vTmp3.x * safeProximal - _handAnt.x * dorsalClearance,
      y: gripPt.y - _vTmp3.y * safeProximal - _handAnt.y * dorsalClearance,
      z: gripPt.z - _vTmp3.z * safeProximal - _handAnt.z * dorsalClearance,
    };

    // Forearm connects elbow -> actualWrist (aligned cleanly with pronated hand orientation)
    _foreAnt.copy(_handAnt);
    setBone(fArmIdx, elbow, actualWrist, _foreAnt, massScale, massScale);

    // Compact closed-fist grip on barbell/bar vs relaxed open palm in Crunch
    const tipForward = exerciseId === 'crunch' ? 0.068 : 0.032;
    const tipAnt = exerciseId === 'crunch' ? 0.008 : 0.026;
    const handTip: Vec3 = {
      x: gripPt.x + _vTmp3.x * tipForward + _handAnt.x * tipAnt,
      y: gripPt.y + _vTmp3.y * tipForward + _handAnt.y * tipAnt,
      z: gripPt.z + _vTmp3.z * tipForward + _handAnt.z * tipAnt,
    };
    setBone(
      handIdx,
      actualWrist,
      handTip,
      _handAnt,
      heightScale * 0.92,
      heightScale * 0.92,
      exerciseId === 'crunch' ? heightScale * 0.78 : heightScale * 0.56
    );
  };

  const armL = isSupine
    ? { shoulder: pose.shoulders.right, elbow: pose.elbows.right, wrist: pose.wrists.right }
    : { shoulder: pose.shoulders.left, elbow: pose.elbows.left, wrist: pose.wrists.left };
  const armR = isSupine
    ? { shoulder: pose.shoulders.left, elbow: pose.elbows.left, wrist: pose.wrists.left }
    : { shoulder: pose.shoulders.right, elbow: pose.elbows.right, wrist: pose.wrists.right };

  updateArm(BONE.UPPER_ARM_L, BONE.FOREARM_L, BONE.HAND_L, armL.shoulder, armL.elbow, armL.wrist);
  updateArm(BONE.UPPER_ARM_R, BONE.FOREARM_R, BONE.HAND_R, armR.shoulder, armR.elbow, armR.wrist);

  // Sync GPU bone texture
  rig.skeleton.update();

  // =========================================================================
  // 4) BARBELL PLACEMENT
  // =========================================================================
  const hasBarbell = exerciseId !== 'pullup' && exerciseId !== 'crunch';
  rig.barGroup.visible = hasBarbell;
  if (hasBarbell) {
    rig.barGroup.position.set(pose.barCenter.x, pose.barCenter.y, pose.barCenter.z);
    rig.barGroup.rotation.set(-(pose.barRollRad || 0), 0, 0);
    const halfLen = pose.barHalfLengthM;
    rig.barShaft.scale.set(0.015, halfLen * 2, 0.015);
    const plateZ = halfLen - 0.14;
    rig.plateL.position.set(0, 0, -plateZ);
    rig.plateL.scale.set(pose.plateRadiusM, pose.plateThicknessM, pose.plateRadiusM);
    rig.plateR.position.set(0, 0, plateZ);
    rig.plateR.scale.set(pose.plateRadiusM, pose.plateThicknessM, pose.plateRadiusM);

    const ringR = pose.plateRadiusM * 0.72;
    rig.plateRingL.position.set(0, 0, -plateZ - pose.plateThicknessM * 0.51);
    rig.plateRingL.scale.set(ringR, 0.008, ringR);
    rig.plateRingR.position.set(0, 0, plateZ + pose.plateThicknessM * 0.51);
    rig.plateRingR.scale.set(ringR, 0.008, ringR);
  }

  // =========================================================================
  // 5) DISPLAY MODE (ÉCORCHÉ / X-RAY / SKELETON) & DIRECT MUSCLE ILLUMINATION
  // =========================================================================
  if (!rig.isGhost) {
    const muscleLookup = new Map<string, MuscleInfo>();
    for (const info of muscles) muscleLookup.set(info.id, info);

    rig.skeletonMesh.visible = true;
    const isXray = displayMode === 'xray';
    const isSkeletonOnly = displayMode === 'skeleton';

    const erectorInfo = muscleLookup.get('erector');
    const latsInfo = muscleLookup.get('lats');
    const trapInfo = muscleLookup.get('trapezius');
    const rhomboidsInfo = muscleLookup.get('rhomboids');
    const coreInfo = muscleLookup.get('core');

    const erectorActive = Boolean(
      showMuscles && erectorInfo && erectorInfo.activation >= INACTIVE_ACTIVATION_THRESHOLD
    );
    const coreActive = Boolean(
      showMuscles && coreInfo && coreInfo.activation >= INACTIVE_ACTIVATION_THRESHOLD
    );
    const openLumbarWindow = Boolean(
      showMuscles &&
        !isXray &&
        (highlightedMuscleId === 'erector' ||
          (erectorActive &&
            (erectorInfo!.role === 'prime' ||
              !latsInfo ||
              latsInfo.activation < INACTIVE_ACTIVATION_THRESHOLD ||
              erectorInfo!.activation >= latsInfo.activation - 0.12)))
    );
    const openThoracicRhomboids = Boolean(
      showMuscles &&
        !isXray &&
        (highlightedMuscleId === 'rhomboids' ||
          (rhomboidsInfo &&
            rhomboidsInfo.role === 'prime' &&
            rhomboidsInfo.activation > (trapInfo?.activation ?? 0) + 0.1))
    );
    const openThoracicErector = Boolean(
      showMuscles &&
        !isXray &&
        (highlightedMuscleId === 'erector' ||
          (erectorActive &&
            erectorInfo!.role === 'prime' &&
            erectorInfo!.activation >= 0.72 &&
            erectorInfo!.activation > (trapInfo?.activation ?? 0) + 0.12))
    );
    const openRectusSheathWindow = Boolean(
      showMuscles &&
        !isXray &&
        highlightedMuscleId !== 'obliques' &&
        (highlightedMuscleId === 'core' || coreActive)
    );

    for (const [groupId, mesh] of Object.entries(rig.muscleMeshesByGroup)) {
      const mat = rig.muscleMaterialsByGroup[groupId];
      if (!mat) continue;

      mesh.visible = !isSkeletonOnly;
      if (isSkeletonOnly) continue;

      if (groupId === 'tendons' || groupId === 'passive_anatomy') {
        const wantTransparent = isXray;
        if (mat.transparent !== wantTransparent) {
          mat.transparent = wantTransparent;
          mat.depthWrite = !wantTransparent;
          mat.needsUpdate = true;
        }
        mat.opacity = isXray ? 0.16 : 1.0;
        continue;
      }

      const info = muscleLookup.get(groupId);
      const isHighlighted = highlightedMuscleId === groupId;
      const isDimmed = Boolean(highlightedMuscleId && !isHighlighted);

      // Update deep-muscle anatomical dissection windows on superficial layers
      const uWinMode = mat.userData.uWindowMode as { value: number } | undefined;
      const uWinStr = mat.userData.uWindowStrength as { value: number } | undefined;
      if (uWinMode && uWinStr) {
        if (groupId === 'lats') {
          uWinMode.value = 1.0;
          uWinStr.value = openLumbarWindow ? 1.0 : 0.0;
        } else if (groupId === 'trapezius') {
          uWinMode.value = openThoracicRhomboids ? 3.0 : openThoracicErector ? 2.0 : 0.0;
          uWinStr.value = openThoracicRhomboids || openThoracicErector ? 1.0 : 0.0;
        } else if (groupId === 'obliques') {
          uWinMode.value = 4.0;
          uWinStr.value = openRectusSheathWindow ? 1.0 : 0.0;
        } else {
          uWinStr.value = 0.0;
        }
      }

      // Handle X-Ray translucency cleanly
      const wantTransparent = isXray;
      if (mat.transparent !== wantTransparent) {
        mat.transparent = wantTransparent;
        mat.depthWrite = !wantTransparent;
        mat.needsUpdate = true;
      }
      mat.opacity = isXray ? (isHighlighted ? 0.72 : 0.24) : 1.0;

      const uAct = mat.userData.uActivation as { value: number } | undefined;

      if (!showMuscles || !info) {
        mat.color.copy(isDimmed ? DIMMED_MUSCLE_COLOR : REST_MUSCLE_COLOR);
        mat.emissive.setRGB(0, 0, 0);
        mat.emissiveIntensity = 0;
        mat.roughness = 0.54;
        if (uAct) uAct.value = 0;
        continue;
      }

      const act = THREE.MathUtils.clamp(info.activation, 0, 1);
      const norm = THREE.MathUtils.clamp(
        (act - INACTIVE_ACTIVATION_THRESHOLD) / (1 - INACTIVE_ACTIVATION_THRESHOLD),
        0,
        1
      );

      // Single Source of Truth: apply the EXACT canonical sRGB color & emissive from MuscleInfo
      _colA.setRGB(
        info.rgb[0] / 255,
        info.rgb[1] / 255,
        info.rgb[2] / 255,
        THREE.SRGBColorSpace
      );

      if (isHighlighted) {
        if (info.visualRole === 'inactive' || act < INACTIVE_ACTIVATION_THRESHOLD) {
          mat.color.copy(REST_MUSCLE_COLOR);
          mat.emissive.set('#44403C');
          mat.emissiveIntensity = 0.14;
        } else {
          mat.color.copy(_colA);
          mat.emissive.copy(_colA);
          mat.emissiveIntensity = 0.16;
        }
        mat.roughness = 0.34;
        if (uAct) uAct.value = 0.85;
      } else if (isDimmed) {
        mat.color.copy(DIMMED_MUSCLE_COLOR);
        mat.emissive.setRGB(0, 0, 0);
        mat.emissiveIntensity = 0;
        mat.roughness = 0.6;
        if (uAct) uAct.value = 0;
      } else if (info.visualRole === 'inactive' || act < INACTIVE_ACTIVATION_THRESHOLD) {
        // Inactive / Resting muscle (<16%): calm light neutral stone-taupe (zero glow)
        mat.color.copy(_colA);
        mat.emissive.setRGB(0, 0, 0);
        mat.emissiveIntensity = 0;
        mat.roughness = 0.56;
        if (uAct) uAct.value = 0;
      } else {
        // Active muscle: exact canonical light -> mid -> deep-dark color from MuscleInfo
        mat.color.copy(_colA);
        _colE.set(info.emissiveHex);
        // Keep emissive dark & restrained so peak contraction reads unmistakably DARKER (never washed-out neon)
        mat.emissive.copy(_colE);
        mat.emissiveIntensity = 0.03 + norm * 0.14;
        mat.roughness = 0.52 - norm * 0.22;
        if (uAct) uAct.value = 0.15 + norm * 0.85;
      }
    }
  }
}
