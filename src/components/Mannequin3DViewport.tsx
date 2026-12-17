import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Compass, AlertTriangle, Crosshair, Move } from 'lucide-react';
import {
  AnatomyAtlasRig,
  AnatomyDisplayMode,
  createAnatomyAtlasRig,
  loadAnatomyAtlasCache,
  updateAnatomyAtlasRig,
} from '../biomechanics/anatomyAtlas3d';
import { DraggableJointId, InteractivePoseState } from '../biomechanics/interactiveIk';
import { getBenchChestAnchor, getCrunchPlateDimensionsCm } from '../biomechanics/kinematics';
import { MuscleInfo } from '../biomechanics/muscles';
import { sampleTrajectory3D, solvePose3D } from '../biomechanics/pose3d';
import { Anthropometrics, ExerciseId, ExerciseSettings, Point2D } from '../biomechanics/types';

export type CameraPresetId = 'hero' | 'side' | 'front' | 'back' | 'top';

interface Mannequin3DViewportProps {
  exerciseId: ExerciseId;
  anthro: Anthropometrics;
  settings: ExerciseSettings;
  ghostSettings: ExerciseSettings | null;
  progress: number;
  muscles: MuscleInfo[];
  displayMode: AnatomyDisplayMode;
  showMuscles: boolean;
  showPath: boolean;
  showAngles: boolean;
  showCoM: boolean;
  highlightedMuscleId: string | null;
  onHighlightMuscle: (id: string | null) => void;
  ghostDeltaSummary: {
    label: string;
    romText: string;
    torsoText: string | null;
    hipArmText: string | null;
  } | null;
  customPose: InteractivePoseState | null;
  onJointDrag: (jointId: DraggableJointId, targetSagCm: Point2D, targetZCm?: number) => void;
  onFrontalWidthDrag?: (kind: 'grip' | 'stance', widthCm: number) => void;
  isWide?: boolean;
}

function createMetricFloorTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#EEF2F7';
    ctx.fillRect(0, 0, size, size);

    // Subtle 25cm subdivision lines (tile represents 1m x 1m)
    ctx.strokeStyle = '#E1E7F0';
    ctx.lineWidth = 1.5;
    const step = size / 4;
    for (let i = 0; i <= 4; i++) {
      const p = i * step;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(size, p);
      ctx.stroke();
    }

    // Refined 1m calibration major gridline
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(12, 12);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const grad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, size / 2);
    grad.addColorStop(0.0, 'rgba(15, 23, 42, 0.32)');
    grad.addColorStop(0.55, 'rgba(15, 23, 42, 0.14)');
    grad.addColorStop(1.0, 'rgba(15, 23, 42, 0.0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function getCameraPresetVectors(
  preset: CameraPresetId,
  exerciseId: ExerciseId
): { pos: [number, number, number]; target: [number, number, number] } {
  const isSupine = exerciseId === 'bench' || exerciseId === 'crunch';
  const targetY =
    exerciseId === 'pullup'
      ? 1.72
      : exerciseId === 'ohp'
      ? 1.24
      : exerciseId === 'bench'
      ? 0.72
      : exerciseId === 'crunch'
      ? 0.34
      : 0.88;
  const targetX = exerciseId === 'bench' ? -0.16 : exerciseId === 'crunch' ? -0.1 : 0.0;
  const dist =
    exerciseId === 'pullup'
      ? 4.25
      : exerciseId === 'ohp'
      ? 3.95
      : exerciseId === 'bench'
      ? 2.68
      : exerciseId === 'crunch'
      ? 2.38
      : 3.15;

  switch (preset) {
    case 'hero':
      return {
        pos: [
          targetX + dist * (isSupine ? -0.44 : 0.64),
          targetY + (exerciseId === 'crunch' ? 0.68 : exerciseId === 'bench' ? 0.78 : 0.32),
          dist * (isSupine ? 0.84 : 0.72),
        ],
        target: [targetX, targetY, 0],
      };
    case 'side':
      return {
        pos: [targetX, targetY + 0.06, dist],
        target: [targetX, targetY, 0],
      };
    case 'front':
      return {
        pos: [targetX + dist, targetY + 0.08, 0.02],
        target: [targetX, targetY, 0],
      };
    case 'back':
      return {
        pos: [targetX - dist, targetY + 0.12, 0.02],
        target: [targetX, targetY, 0],
      };
    case 'top':
      return {
        pos: [targetX + 0.55, targetY + dist * 0.9, 0.55],
        target: [targetX, targetY - 0.1, 0],
      };
  }
}

export const Mannequin3DViewport: React.FC<Mannequin3DViewportProps> = ({
  exerciseId,
  anthro,
  settings,
  ghostSettings,
  progress,
  muscles,
  displayMode,
  showMuscles,
  showPath,
  showAngles,
  showCoM,
  highlightedMuscleId,
  onHighlightMuscle,
  ghostDeltaSummary,
  customPose,
  onJointDrag,
  onFrontalWidthDrag,
  isWide = false,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [activePreset, setActivePreset] = useState<CameraPresetId>('hero');
  const [atlasStatus, setAtlasStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [webglLost, setWebglLost] = useState(false);
  const [hoveredJoint, setHoveredJoint] = useState<DraggableJointId | null>(null);
  const [draggingJoint, setDraggingJoint] = useState<DraggableJointId | null>(null);

  // Store live React props in ref so WebGL scene never tears down on state changes
  const stateRef = useRef({
    exerciseId,
    anthro,
    settings,
    ghostSettings,
    progress,
    muscles,
    showMuscles,
    showPath,
    showCoM,
    displayMode,
    highlightedMuscleId,
    onHighlightMuscle,
    customPose,
    onJointDrag,
    onFrontalWidthDrag,
  });
  stateRef.current = {
    exerciseId,
    anthro,
    settings,
    ghostSettings,
    progress,
    muscles,
    showMuscles,
    showPath,
    showCoM,
    displayMode,
    highlightedMuscleId,
    onHighlightMuscle,
    customPose,
    onJointDrag,
    onFrontalWidthDrag,
  };

  // Camera transition target ref (null = free user orbit)
  const cameraGoalRef = useRef<{
    pos: THREE.Vector3;
    target: THREE.Vector3;
  } | null>(null);

  // Synchronous immediate-draw hook so slider drags, joint drags, and hover updates flush with 0-frame lag
  const renderNowRef = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    renderNowRef.current?.();
  }, [
    exerciseId,
    anthro,
    settings,
    ghostSettings,
    progress,
    muscles,
    displayMode,
    showMuscles,
    showPath,
    showCoM,
    highlightedMuscleId,
    customPose,
  ]);

  const triggerPreset = (preset: CameraPresetId) => {
    setActivePreset(preset);
    const { pos, target } = getCameraPresetVectors(preset, stateRef.current.exerciseId);
    cameraGoalRef.current = {
      pos: new THREE.Vector3(...pos),
      target: new THREE.Vector3(...target),
    };
  };

  // Smoothly re-frame camera target height when switching exercises
  const prevExerciseRef = useRef<ExerciseId>(exerciseId);
  useEffect(() => {
    if (prevExerciseRef.current !== exerciseId) {
      prevExerciseRef.current = exerciseId;
      const { pos, target } = getCameraPresetVectors(activePreset, exerciseId);
      cameraGoalRef.current = {
        pos: new THREE.Vector3(...pos),
        target: new THREE.Vector3(...target),
      };
    }
  }, [exerciseId, activePreset]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    // Software WebGL detection from GPU renderer string (never UA)
    const isSoftwareGl = (() => {
      const probe = document.createElement('canvas').getContext('webgl2');
      if (!probe) return true;
      const ext = probe.getExtension('WEBGL_debug_renderer_info');
      const param = ext ? ext.UNMASKED_RENDERER_WEBGL : probe.RENDERER;
      const gpu = String(probe.getParameter(param));
      probe.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = Math.max(300, container.clientWidth);
    const height = Math.max(380, container.clientHeight);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#F1F5F9');
    scene.fog = new THREE.Fog('#F1F5F9', 7.2, 16.5);

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 40);
    camera.layers.enable(2); // Enable interactive IK joint handle layer
    const initCam = getCameraPresetVectors('hero', stateRef.current.exerciseId);
    camera.position.set(...initCam.pos);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.setSize(width, height);
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.98;
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglLost(true);
    };
    const handleContextRestored = () => {
      setWebglLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    // Mandatory studio environment reflection via RoomEnvironment
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envRT = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envRT.texture;
    scene.environmentIntensity = 0.44;
    pmremGenerator.dispose();

    // Anatomical Medical Museum 3-Point Studio Lighting (carves deep relief without washing out muscle chroma)
    const hemiLight = new THREE.HemisphereLight('#F8FAFC', '#CBD5E1', 0.72);
    hemiLight.position.set(0, 8, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#FFF6ED', 1.85);
    keyLight.position.set(3.2, 5.4, 3.2);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2.4;
    keyLight.shadow.camera.right = 2.4;
    keyLight.shadow.camera.top = 3.0;
    keyLight.shadow.camera.bottom = -1.2;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    // Cool sculptural rim light defining back, erectors, lats, glutes & hamstrings
    const rimLight = new THREE.DirectionalLight('#E2F0FF', 1.05);
    rimLight.position.set(-3.2, 4.1, -2.6);
    scene.add(rimLight);

    // Subtle lateral/dorsal fill to illuminate lumbar spine, obliques & lateral deltoid contours
    const fillLight = new THREE.DirectionalLight('#FEF3C7', 0.42);
    fillLight.position.set(-1.6, 2.6, 3.2);
    scene.add(fillLight);

    // OrbitControls for 360-degree user inspection
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(...initCam.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.enablePan = true;
    controls.minDistance = 0.95;
    controls.maxDistance = 6.2;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.update();

    const handleControlsStart = () => {
      cameraGoalRef.current = null;
    };
    controls.addEventListener('start', handleControlsStart);

    // Metric Calibration Floor Plane + Soft Contact Grounding Shadow + Midfoot Axis
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
    const floorTex = createMetricFloorTexture(maxAnisotropy);
    const floorGeo = new THREE.PlaneGeometry(12, 12);
    const floorMat = new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.88,
      metalness: 0.03,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    const contactTex = createContactShadowTexture();
    const contactGeo = new THREE.PlaneGeometry(1.5, 1.5);
    const contactMat = new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      depthWrite: false,
    });
    const contactShadow = new THREE.Mesh(contactGeo, contactMat);
    contactShadow.rotation.x = -Math.PI / 2;
    contactShadow.position.y = 0.003;
    scene.add(contactShadow);

    const axisGeo = new THREE.PlaneGeometry(0.016, 2.6);
    const axisMat = new THREE.MeshBasicMaterial({
      color: '#64748B',
      transparent: true,
      opacity: 0.38,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const axisStrip = new THREE.Mesh(axisGeo, axisMat);
    axisStrip.rotation.x = -Math.PI / 2;
    axisStrip.position.y = 0.004;
    scene.add(axisStrip);

    // Shared basic geometries for gym apparatus & barbell
    const appBoxGeo = new THREE.BoxGeometry(1, 1, 1);
    const appCylGeo = new THREE.CylinderGeometry(1, 1, 1, 20);

    // Apparatus Group (Bench, Pull-up Rig, Squat Heel Wedges, Bench Board, Deadlift Blocks)
    const apparatusGroup = new THREE.Group();
    scene.add(apparatusGroup);

    const steelMat = new THREE.MeshStandardMaterial({
      color: '#475569',
      roughness: 0.34,
      metalness: 0.74,
    });
    const padMat = new THREE.MeshStandardMaterial({
      color: '#1E293B',
      roughness: 0.72,
      metalness: 0.06,
    });
    const modifierMat = new THREE.MeshStandardMaterial({
      color: '#D97706',
      roughness: 0.46,
      metalness: 0.14,
    });

    // Bench Press Sub-Group
    const benchGroup = new THREE.Group();
    const benchPad = new THREE.Mesh(appBoxGeo, padMat);
    benchPad.scale.set(1.22, 0.075, 0.31);
    benchPad.position.set(-0.32, 0.402, 0);
    benchPad.castShadow = true;
    benchPad.receiveShadow = true;
    benchGroup.add(benchPad);

    const benchLegFront = new THREE.Mesh(appBoxGeo, steelMat);
    benchLegFront.scale.set(0.065, 0.365, 0.24);
    benchLegFront.position.set(-0.78, 0.182, 0);
    benchGroup.add(benchLegFront);

    const benchLegRear = new THREE.Mesh(appBoxGeo, steelMat);
    benchLegRear.scale.set(0.065, 0.365, 0.24);
    benchLegRear.position.set(0.12, 0.182, 0);
    benchGroup.add(benchLegRear);

    const benchRackL = new THREE.Mesh(appBoxGeo, steelMat);
    benchRackL.scale.set(0.045, 0.98, 0.045);
    benchRackL.position.set(0.24, 0.49, -0.58);
    benchGroup.add(benchRackL);

    const benchRackR = new THREE.Mesh(appBoxGeo, steelMat);
    benchRackR.scale.set(0.045, 0.98, 0.045);
    benchRackR.position.set(0.24, 0.49, 0.58);
    benchGroup.add(benchRackR);

    const benchBoard = new THREE.Mesh(appBoxGeo, modifierMat);
    benchBoard.visible = false;
    benchGroup.add(benchBoard);
    apparatusGroup.add(benchGroup);

    // Pull-up Rig Sub-Group (wide unobstructed competition rig frame)
    const pullupGroup = new THREE.Group();
    const pullupBar = new THREE.Mesh(appCylGeo, steelMat);
    pullupBar.rotation.x = Math.PI / 2;
    pullupBar.scale.set(0.017, 1.88, 0.017);
    pullupBar.position.set(0, 2.6, 0);
    pullupGroup.add(pullupBar);

    const pullupPostL = new THREE.Mesh(appBoxGeo, steelMat);
    pullupPostL.scale.set(0.052, 2.64, 0.052);
    pullupPostL.position.set(0, 1.32, -0.94);
    pullupGroup.add(pullupPostL);

    const pullupPostR = new THREE.Mesh(appBoxGeo, steelMat);
    pullupPostR.scale.set(0.052, 2.64, 0.052);
    pullupPostR.position.set(0, 1.32, 0.94);
    pullupGroup.add(pullupPostR);

    const dipBeltPlate = new THREE.Mesh(appCylGeo, modifierMat);
    dipBeltPlate.rotation.z = Math.PI / 2;
    dipBeltPlate.visible = false;
    pullupGroup.add(dipBeltPlate);
    apparatusGroup.add(pullupGroup);

    // Squat Heel Wedges Sub-Group
    const heelWedgeGroup = new THREE.Group();
    const wedgeL = new THREE.Mesh(appBoxGeo, modifierMat);
    const wedgeR = new THREE.Mesh(appBoxGeo, modifierMat);
    heelWedgeGroup.add(wedgeL, wedgeR);
    apparatusGroup.add(heelWedgeGroup);

    // Deadlift Blocks Sub-Group
    const deadliftBlocksGroup = new THREE.Group();
    const blockL = new THREE.Mesh(appBoxGeo, steelMat);
    const blockR = new THREE.Mesh(appBoxGeo, steelMat);
    deadliftBlocksGroup.add(blockL, blockR);
    apparatusGroup.add(deadliftBlocksGroup);

    // Crunch Floor Exercise Mat & Optional Chest/Overhead Weight Plate Sub-Group
    const matMat = new THREE.MeshStandardMaterial({
      color: '#1E3A5F',
      roughness: 0.84,
      metalness: 0.04,
    });
    const matTrimMat = new THREE.MeshStandardMaterial({
      color: '#334155',
      roughness: 0.72,
      metalness: 0.08,
    });
    const crunchMatGroup = new THREE.Group();
    const crunchMatPad = new THREE.Mesh(appBoxGeo, matMat);
    crunchMatPad.scale.set(1.88, 0.02, 0.74);
    crunchMatPad.position.set(-0.1, 0.01, 0);
    crunchMatPad.receiveShadow = true;
    crunchMatGroup.add(crunchMatPad);

    const matRailFront = new THREE.Mesh(appBoxGeo, matTrimMat);
    matRailFront.scale.set(1.9, 0.021, 0.018);
    matRailFront.position.set(-0.1, 0.0105, 0.37);
    crunchMatGroup.add(matRailFront);

    const matRailBack = new THREE.Mesh(appBoxGeo, matTrimMat);
    matRailBack.scale.set(1.9, 0.021, 0.018);
    matRailBack.position.set(-0.1, 0.0105, -0.37);
    crunchMatGroup.add(matRailBack);

    const crunchPlateGroup = new THREE.Group();
    const crunchPlateDisc = new THREE.Mesh(appCylGeo, modifierMat);
    crunchPlateDisc.castShadow = true;
    const crunchPlateHub = new THREE.Mesh(appCylGeo, steelMat);
    crunchPlateGroup.add(crunchPlateDisc, crunchPlateHub);
    crunchPlateGroup.visible = false;
    crunchMatGroup.add(crunchPlateGroup);
    crunchMatGroup.visible = false;
    apparatusGroup.add(crunchMatGroup);

    // Pre-allocated scratch vectors for zero-GC Crunch plate orientation & skull-clearance guard
    const _plateMid = new THREE.Vector3();
    const _plateTorso = new THREE.Vector3();
    const _plateForearm = new THREE.Vector3();
    const _plateArmNormal = new THREE.Vector3();
    const _plateHeadAxis = new THREE.Vector3();
    const _plateHeadAnt = new THREE.Vector3();
    const _plateHeadNorm = new THREE.Vector3();
    const _plateSkullCenter = new THREE.Vector3();
    const _plateD = new THREE.Vector3();
    const _plateInPlane = new THREE.Vector3();
    const _platePush = new THREE.Vector3();
    const _plateNormal = new THREE.Vector3();
    const _plateUp = new THREE.Vector3(0, 1, 0);
    const _plateZ = new THREE.Vector3(0, 0, 1);
    const _plateQuat = new THREE.Quaternion();

    // 3D Bar Trajectory Lines (Primary Blue & Ghost Amber)
    const trajSamples = 48;
    const primaryTrajGeo = new THREE.BufferGeometry();
    primaryTrajGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((trajSamples + 1) * 3), 3)
    );
    const primaryTrajMat = new THREE.LineBasicMaterial({ color: '#2563EB' });
    const primaryTrajLine = new THREE.Line(primaryTrajGeo, primaryTrajMat);
    scene.add(primaryTrajLine);

    const ghostTrajGeo = new THREE.BufferGeometry();
    ghostTrajGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array((trajSamples + 1) * 3), 3)
    );
    const ghostTrajMat = new THREE.LineBasicMaterial({
      color: '#F59E0B',
      transparent: true,
      opacity: 0.65,
    });
    const ghostTrajLine = new THREE.Line(ghostTrajGeo, ghostTrajMat);
    scene.add(ghostTrajLine);

    // 3D Live Center-of-Mass (CoM) & Lever-Arm Vector Overlay (zero-GC pre-allocated primitives)
    const comLeverGroup = new THREE.Group();
    scene.add(comLeverGroup);

    const comSphereGeo = new THREE.SphereGeometry(0.036, 18, 14);
    const comHaloGeo = new THREE.TorusGeometry(0.056, 0.006, 10, 28);
    const comFloorRingGeo = new THREE.RingGeometry(0.055, 0.092, 32);
    const comFloorDotGeo = new THREE.CircleGeometry(0.024, 20);
    const leverEndGeo = new THREE.SphereGeometry(0.018, 12, 10);

    const comCoreMat = new THREE.MeshStandardMaterial({
      color: '#10B981',
      emissive: new THREE.Color('#059669'),
      emissiveIntensity: 0.55,
      roughness: 0.25,
      metalness: 0.15,
    });
    const comAccentMat = new THREE.MeshBasicMaterial({
      color: '#10B981',
      transparent: true,
      opacity: 0.85,
      depthTest: true,
    });
    const comFloorMat = new THREE.MeshBasicMaterial({
      color: '#10B981',
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    const comPlumbMat = new THREE.MeshBasicMaterial({
      color: '#10B981',
      transparent: true,
      opacity: 0.65,
    });

    const comSphere = new THREE.Mesh(comSphereGeo, comCoreMat);
    comSphere.renderOrder = 4;
    comLeverGroup.add(comSphere);

    const comHalo = new THREE.Mesh(comHaloGeo, comAccentMat);
    comHalo.renderOrder = 4;
    comLeverGroup.add(comHalo);

    const comPlumbShaft = new THREE.Mesh(appCylGeo, comPlumbMat);
    comPlumbShaft.renderOrder = 3;
    comLeverGroup.add(comPlumbShaft);

    const comFloorRing = new THREE.Mesh(comFloorRingGeo, comFloorMat);
    comFloorRing.rotation.x = -Math.PI / 2;
    comFloorRing.position.y = 0.007;
    comFloorRing.renderOrder = 2;
    comLeverGroup.add(comFloorRing);

    const comFloorDot = new THREE.Mesh(comFloorDotGeo, comFloorMat);
    comFloorDot.rotation.x = -Math.PI / 2;
    comFloorDot.position.y = 0.008;
    comFloorDot.renderOrder = 2;
    comLeverGroup.add(comFloorDot);

    // 3 Color-coded horizontal 3D Lever-Arm Vector Bars (Hip/Shoulder = emerald, Knee/Elbow = blue, L5/S1 = amber)
    const leverColors = ['#059669', '#2563EB', '#D97706'];
    const leverMats = leverColors.map(
      (hex) =>
        new THREE.MeshBasicMaterial({
          color: hex,
          transparent: true,
          opacity: 0.92,
        })
    );
    const leverBars = leverMats.map((mat) => {
      const bar = new THREE.Mesh(appCylGeo, mat);
      bar.rotation.z = Math.PI / 2;
      bar.renderOrder = 4;
      comLeverGroup.add(bar);
      return bar;
    });
    const leverJointDots = leverMats.map((mat) => {
      const dot = new THREE.Mesh(leverEndGeo, mat);
      dot.renderOrder = 4;
      comLeverGroup.add(dot);
      return dot;
    });
    const leverAxisDots = leverMats.map((mat) => {
      const dot = new THREE.Mesh(leverEndGeo, mat);
      dot.renderOrder = 4;
      comLeverGroup.add(dot);
      return dot;
    });

    const _colBalanced = new THREE.Color('#10B981');
    const _colCaution = new THREE.Color('#F59E0B');
    const _colHigh = new THREE.Color('#EF4444');

    // Async load real 419-structure BodyParts3D GPU-Skinned Medical Atlas (cached across remounts)
    let primaryRig: AnatomyAtlasRig | null = null;
    let ghostRig: AnatomyAtlasRig | null = null;
    let disposed = false;

    loadAnatomyAtlasCache()
      .then((cache) => {
        if (disposed) return;
        primaryRig = createAnatomyAtlasRig(cache, false, { cylinder: appCylGeo });
        scene.add(primaryRig.root);

        ghostRig = createAnatomyAtlasRig(cache, true, { cylinder: appCylGeo });
        ghostRig.root.visible = false;
        scene.add(ghostRig.root);

        if (!isSoftwareGl) {
          renderer.compile(scene, camera);
        }
        setAtlasStatus('ready');
        renderNowRef.current?.();
      })
      .catch(() => {
        if (!disposed) setAtlasStatus('error');
      });

    // 3D Interactive Joint Drag Handles (Dedicated Layer 2 so handles stay decoupled from muscle raycasting)
    const dragHandlesGroup = new THREE.Group();
    scene.add(dragHandlesGroup);

    const handleCoreGeo = new THREE.SphereGeometry(0.017, 14, 12);
    const handleRingGeo = new THREE.SphereGeometry(0.036, 14, 12);
    const handleHitGeo = new THREE.SphereGeometry(0.058, 12, 10);

    const handleHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.0,
      depthWrite: false,
    });

    interface HandleNode {
      jointId: DraggableJointId;
      hitMesh: THREE.Mesh;
      coreMesh: THREE.Mesh;
      ringMesh: THREE.Mesh;
      coreMat: THREE.MeshBasicMaterial;
      ringMat: THREE.MeshBasicMaterial;
      getPos: (pose: ReturnType<typeof solvePose3D>) => THREE.Vector3 | null;
      isVisibleForExercise: (ex: ExerciseId) => boolean;
    }

    const _vTmp = new THREE.Vector3();
    const createHandleNode = (
      jointId: DraggableJointId,
      getPos: HandleNode['getPos'],
      isVisibleForExercise: HandleNode['isVisibleForExercise'] = () => true
    ): HandleNode => {
      const coreMat = new THREE.MeshBasicMaterial({
        color: '#FFFFFF',
        transparent: true,
        opacity: 0.88,
        depthTest: false,
      });
      const ringMat = new THREE.MeshBasicMaterial({
        color: '#2563EB',
        transparent: true,
        opacity: 0.28,
        depthTest: false,
      });
      const hitMesh = new THREE.Mesh(handleHitGeo, handleHitMat);
      hitMesh.layers.set(2);
      hitMesh.userData.jointId = jointId;

      const ringMesh = new THREE.Mesh(handleRingGeo, ringMat);
      ringMesh.layers.set(2);
      ringMesh.renderOrder = 6;

      const coreMesh = new THREE.Mesh(handleCoreGeo, coreMat);
      coreMesh.layers.set(2);
      coreMesh.renderOrder = 7;

      hitMesh.add(ringMesh);
      hitMesh.add(coreMesh);
      dragHandlesGroup.add(hitMesh);

      return {
        jointId,
        hitMesh,
        coreMesh,
        ringMesh,
        coreMat,
        ringMat,
        getPos,
        isVisibleForExercise,
      };
    };

    const handleNodes: HandleNode[] = [
      createHandleNode('hip', (p) => _vTmp.set(p.pelvisCenter.x, p.pelvisCenter.y, p.pelvisCenter.z)),
      createHandleNode('knee', (p) => _vTmp.set(p.knees.right.x, p.knees.right.y, p.knees.right.z)),
      createHandleNode('knee', (p) => _vTmp.set(p.knees.left.x, p.knees.left.y, p.knees.left.z)),
      createHandleNode('shoulder', (p) => _vTmp.set(p.shoulders.right.x, p.shoulders.right.y, p.shoulders.right.z)),
      createHandleNode('shoulder', (p) => _vTmp.set(p.shoulders.left.x, p.shoulders.left.y, p.shoulders.left.z)),
      createHandleNode('elbow', (p) => _vTmp.set(p.elbows.right.x, p.elbows.right.y, p.elbows.right.z)),
      createHandleNode('elbow', (p) => _vTmp.set(p.elbows.left.x, p.elbows.left.y, p.elbows.left.z)),
      createHandleNode('head', (p) => _vTmp.set(p.head.x, p.head.y, p.head.z)),
      createHandleNode(
        'bar',
        (p) => _vTmp.set(p.barCenter.x, p.barCenter.y, p.barCenter.z),
        (ex) => ex !== 'pullup' && ex !== 'crunch'
      ),
      createHandleNode(
        'wrist',
        (p) => _vTmp.set(p.wrists.right.x, p.wrists.right.y, p.wrists.right.z)
      ),
      createHandleNode(
        'wrist',
        (p) => _vTmp.set(p.wrists.left.x, p.wrists.left.y, p.wrists.left.z)
      ),
      createHandleNode(
        'ankle',
        (p) => _vTmp.set(p.ankles.right.x, p.ankles.right.y, p.ankles.right.z),
        (ex) => ex === 'pullup'
      ),
      createHandleNode(
        'ankle',
        (p) => _vTmp.set(p.ankles.left.x, p.ankles.left.y, p.ankles.left.z),
        (ex) => ex === 'pullup'
      ),
    ];

    const handleHitMeshes = handleNodes.map((n) => n.hitMesh);

    // Raycasters: layer 1 for muscle inspection, layer 2 for IK joint dragging
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const handleRaycaster = new THREE.Raycaster();
    handleRaycaster.layers.set(2);
    const pointer = new THREE.Vector2();
    let pointerDownX = 0;
    let pointerDownY = 0;
    let pointerDownHitHandle = false;
    let hoveredJointLocal: DraggableJointId | null = null;
    const _camForward = new THREE.Vector3();
    const _planeHit = new THREE.Vector3();
    let activeDrag: {
      jointId: DraggableJointId;
      dragPlane: THREE.Plane;
      grabOffset: THREE.Vector3;
    } | null = null;

    const updatePointerNdc = (e: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const handlePointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      pointerDownHitHandle = false;
      updatePointerNdc(e);
      handleRaycaster.setFromCamera(pointer, camera);
      const hits = handleRaycaster.intersectObjects(handleHitMeshes, false);
      const hit = hits.find((h) => h.object.visible && typeof h.object.userData.jointId === 'string');
      if (hit) {
        const jointId = hit.object.userData.jointId as DraggableJointId;
        pointerDownHitHandle = true;
        e.stopPropagation();
        e.stopImmediatePropagation();
        controls.enabled = false;
        renderer.domElement.setPointerCapture(e.pointerId);

        camera.getWorldDirection(_camForward);
        const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
          _camForward.clone().negate(),
          hit.object.position
        );
        const grabOffset = new THREE.Vector3();
        if (handleRaycaster.ray.intersectPlane(dragPlane, _planeHit)) {
          grabOffset.subVectors(hit.object.position, _planeHit);
        }

        activeDrag = { jointId, dragPlane, grabOffset };
        hoveredJointLocal = jointId;
        setHoveredJoint(jointId);
        setDraggingJoint(jointId);
        renderer.domElement.style.cursor = 'grabbing';
      }
    };

    const handlePointerMove = (e: PointerEvent) => {
      updatePointerNdc(e);
      handleRaycaster.setFromCamera(pointer, camera);

      if (activeDrag) {
        if (handleRaycaster.ray.intersectPlane(activeDrag.dragPlane, _planeHit)) {
          _planeHit.add(activeDrag.grabOffset);
          if (activeDrag.jointId === 'wrist' && stateRef.current.exerciseId !== 'crunch') {
            stateRef.current.onFrontalWidthDrag?.('grip', Math.abs(_planeHit.z * 100) * 2);
            return;
          }
          const targetSagCm = {
            x: _planeHit.x * 100,
            y: _planeHit.y * 100,
          };
          const targetZCm =
            activeDrag.jointId === 'elbow' ? Math.abs(_planeHit.z * 100) : undefined;
          stateRef.current.onJointDrag(activeDrag.jointId, targetSagCm, targetZCm);
        }
        return;
      }

      const hits = handleRaycaster.intersectObjects(handleHitMeshes, false);
      const hit = hits.find((h) => h.object.visible && typeof h.object.userData.jointId === 'string');
      const nextHover = hit ? (hit.object.userData.jointId as DraggableJointId) : null;
      if (nextHover !== hoveredJointLocal) {
        hoveredJointLocal = nextHover;
        setHoveredJoint(nextHover);
      }
      renderer.domElement.style.cursor = nextHover ? 'pointer' : 'grab';
    };

    const stopJointDrag = (e: PointerEvent) => {
      if (!activeDrag) return;
      if (renderer.domElement.hasPointerCapture(e.pointerId)) {
        renderer.domElement.releasePointerCapture(e.pointerId);
      }
      activeDrag = null;
      controls.enabled = true;
      setDraggingJoint(null);
      renderer.domElement.style.cursor = hoveredJointLocal ? 'pointer' : 'grab';
    };

    const handlePointerClick = (e: PointerEvent) => {
      if (!primaryRig || stateRef.current.displayMode === 'skeleton') return;
      // Ignore joint handle interactions, orbit drags, or joint drags
      if (pointerDownHitHandle || Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY) > 6) {
        pointerDownHitHandle = false;
        return;
      }
      updatePointerNdc(e);
      raycaster.setFromCamera(pointer, camera);
      const hits = raycaster.intersectObjects(primaryRig.interactiveMeshes, false);
      const activeIds = new Set(stateRef.current.muscles.map((m) => m.id));
      for (const hit of hits) {
        if (hit.object.visible && typeof hit.object.userData.muscleId === 'string') {
          const hitId = hit.object.userData.muscleId;
          // Ignore non-participating muscles so clicking passive regions never grays out the whole figure
          if (!activeIds.has(hitId)) continue;
          const cur = stateRef.current.highlightedMuscleId;
          stateRef.current.onHighlightMuscle(cur === hitId ? null : hitId);
          return;
        }
      }
      if (stateRef.current.highlightedMuscleId) {
        stateRef.current.onHighlightMuscle(null);
      }
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', handlePointerDown, { capture: true });
    renderer.domElement.addEventListener('pointermove', handlePointerMove);
    renderer.domElement.addEventListener('pointerup', stopJointDrag);
    renderer.domElement.addEventListener('pointercancel', stopJointDrag);
    renderer.domElement.addEventListener('click', handlePointerClick);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(240, Math.floor(entry.contentRect.width));
      const h = Math.max(340, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let lastTrajKey = '';
    let frameId = 0;
    let lastTickTime = performance.now();
    let syncPending = false;
    let idleTimerId = 0;
    let dirtyQueued = false;

    const afterDraw = (cb: () => void) => {
      syncPending = true;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 4);
        } else {
          if (sync) gl.deleteSync(sync);
          syncPending = false;
          if (dirtyQueued) {
            dirtyQueued = false;
            cb();
          } else {
            idleTimerId = window.setTimeout(cb, 32);
          }
        }
      };
      frameId = window.setTimeout(poll, 4);
    };

    const updateTrajectoryBuffer = (
      geo: THREE.BufferGeometry,
      ex: ExerciseId,
      an: Anthropometrics,
      st: ExerciseSettings
    ) => {
      const pts = sampleTrajectory3D(ex, an, st, trajSamples);
      const attr = geo.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < pts.length; i++) {
        attr.setXYZ(i, pts[i].x, pts[i].y, pts[i].z);
      }
      attr.needsUpdate = true;
    };

    // Pre-allocated spherical scratch objects for zero-GC orbital camera preset transitions
    const _curOffset = new THREE.Vector3();
    const _goalOffset = new THREE.Vector3();
    const _curSph = new THREE.Spherical();
    const _goalSph = new THREE.Spherical();

    const drawFrame = () => {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.1, (now - lastTickTime) / 1000);
      lastTickTime = now;

      const s = stateRef.current;

      // Smooth damped spherical orbital camera preset transitions (never cuts through the body!)
      const goal = cameraGoalRef.current;
      if (goal) {
        if (isSoftwareGl) {
          // Crisp immediate framing on software renderers so presets never linger mid-transition
          controls.target.copy(goal.target);
          camera.position.copy(goal.pos);
          cameraGoalRef.current = null;
        } else {
          const lambda = 8.5;
          _curOffset.subVectors(camera.position, controls.target);
          _goalOffset.subVectors(goal.pos, goal.target);
          _curSph.setFromVector3(_curOffset);
          _goalSph.setFromVector3(_goalOffset);

          let dTheta = _goalSph.theta - _curSph.theta;
          while (dTheta > Math.PI) dTheta -= Math.PI * 2;
          while (dTheta < -Math.PI) dTheta += Math.PI * 2;

          _curSph.radius = THREE.MathUtils.damp(_curSph.radius, _goalSph.radius, lambda, dt);
          _curSph.phi = THREE.MathUtils.damp(_curSph.phi, _goalSph.phi, lambda, dt);
          _curSph.theta = _curSph.theta + (1 - Math.exp(-lambda * dt)) * dTheta;

          controls.target.x = THREE.MathUtils.damp(controls.target.x, goal.target.x, lambda, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, goal.target.y, lambda, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, goal.target.z, lambda, dt);

          _curOffset.setFromSpherical(_curSph);
          camera.position.copy(controls.target).add(_curOffset);

          if (
            camera.position.distanceTo(goal.pos) < 0.015 &&
            controls.target.distanceTo(goal.target) < 0.015
          ) {
            camera.position.copy(goal.pos);
            controls.target.copy(goal.target);
            cameraGoalRef.current = null;
          }
        }
      }

      controls.update();

      const customArg = s.customPose
        ? {
            overrideFrame: s.customPose.frame,
            customElbowZCm: s.customPose.customElbowZCm ?? s.customPose.resolvedElbowZCm,
          }
        : undefined;
      const pose = solvePose3D(s.exerciseId, s.anthro, s.settings, s.progress, customArg);
      contactShadow.position.x =
        s.exerciseId === 'bench'
          ? -0.32
          : s.exerciseId === 'crunch'
          ? -0.1
          : pose.pelvisCenter.x * 0.5;

      // Position & highlight 3D interactive joint handles
      const activeJId = activeDrag?.jointId ?? hoveredJointLocal;
      for (const node of handleNodes) {
        const vis = node.isVisibleForExercise(s.exerciseId);
        node.hitMesh.visible = vis;
        if (!vis) continue;
        const pos = node.getPos(pose);
        if (pos) {
          node.hitMesh.position.copy(pos);
        }
        const isHigh = activeJId === node.jointId;
        node.coreMat.color.set(isHigh ? '#2563EB' : '#FFFFFF');
        node.ringMat.opacity = isHigh ? 0.55 : 0.24;
        const sc = isHigh ? 1.38 : 1.0;
        node.ringMesh.scale.setScalar(sc);
        node.coreMesh.scale.setScalar(isHigh ? 1.25 : 1.0);
      }

      // Drive GPU-skinned BodyParts3D anatomical rigs
      if (primaryRig) {
        updateAnatomyAtlasRig(
          primaryRig,
          pose,
          s.exerciseId,
          s.anthro,
          s.muscles,
          s.showMuscles,
          s.displayMode,
          s.highlightedMuscleId
        );
      }

      if (ghostRig) {
        if (s.ghostSettings) {
          const gPose = solvePose3D(s.exerciseId, s.anthro, s.ghostSettings, s.progress);
          ghostRig.root.visible = true;
          updateAnatomyAtlasRig(
            ghostRig,
            gPose,
            s.exerciseId,
            s.anthro,
            [],
            false,
            'ecorche',
            null
          );
        } else {
          ghostRig.root.visible = false;
        }
      }

      // Update apparatus visibility & equipment modifiers
      benchGroup.visible = s.exerciseId === 'bench';
      if (s.exerciseId === 'bench') {
        const boardCm = s.settings.benchBoardCm || 0;
        benchBoard.visible = boardCm > 0;
        if (boardCm > 0) {
          const anchor = getBenchChestAnchor(s.anthro, s.settings);
          const boardH = boardCm * 0.01;
          const chestTopM = anchor.chestSurfaceYCm * 0.01;
          benchBoard.scale.set(0.13, boardH, 0.25);
          // Statically anchored on the athlete's lower sternum/chest (NEVER moves with the barbell!)
          benchBoard.position.set(anchor.touchXCm * 0.01, chestTopM + boardH / 2, 0);
        }
      }

      pullupGroup.visible = s.exerciseId === 'pullup';
      if (s.exerciseId === 'pullup') {
        const addedKg = s.settings.pullupAddedKg || 0;
        dipBeltPlate.visible = addedKg > 0;
        if (addedKg > 0) {
          const r = 0.09 + Math.min(0.11, addedKg * 0.002);
          dipBeltPlate.scale.set(r, 0.045, r);
          dipBeltPlate.position.set(pose.pelvisCenter.x, pose.pelvisCenter.y - 0.24, 0);
        }
      }

      const heelCm = s.exerciseId === 'squat' ? s.settings.squatHeelLiftCm || 0 : 0;
      heelWedgeGroup.visible = heelCm > 0;
      if (heelCm > 0) {
        const hM = heelCm * 0.01;
        wedgeL.scale.set(0.1, hM, 0.1);
        wedgeL.position.set(pose.footHeels.left.x, hM / 2, pose.footHeels.left.z);
        wedgeR.scale.set(0.1, hM, 0.1);
        wedgeR.position.set(pose.footHeels.right.x, hM / 2, pose.footHeels.right.z);
      }

      const blockExtraCm =
        s.exerciseId === 'deadlift' ? Math.max(0, (s.settings.deadliftPlateRadiusCm || 22.5) - 22.5) : 0;
      deadliftBlocksGroup.visible = blockExtraCm > 0;
      if (blockExtraCm > 0) {
        const bH = blockExtraCm * 0.01;
        const pZ = pose.barHalfLengthM - 0.14;
        blockL.scale.set(0.36, bH, 0.28);
        blockL.position.set(pose.barCenter.x, bH / 2, -pZ);
        blockR.scale.set(0.36, bH, 0.28);
        blockR.position.set(pose.barCenter.x, bH / 2, pZ);
      }

      crunchMatGroup.visible = s.exerciseId === 'crunch';
      if (s.exerciseId === 'crunch') {
        const addedKg = s.settings.crunchAddedKg || 0;
        crunchPlateGroup.visible = addedKg > 0;
        if (addedKg > 0) {
          const { radiusCm, thicknessCm } = getCrunchPlateDimensionsCm(addedKg);
          const r = radiusCm * 0.01;
          const thick = thicknessCm * 0.01;
          const ht = thick * 0.5;
          crunchPlateDisc.scale.set(r, thick, r);
          crunchPlateHub.scale.set(r * 0.28, thick * 1.18, r * 0.28);

          _plateMid.addVectors(pose.wrists.left, pose.wrists.right).multiplyScalar(0.5);
          _plateTorso.subVectors(pose.neckBase, pose.pelvisCenter);
          if (_plateTorso.lengthSq() < 1e-6) _plateTorso.set(1, 0, 0);
          _plateTorso.normalize();
          // Anterior torso normal in supine Crunch points up (+Y) and slightly toward -X as torso curls
          _plateNormal.crossVectors(_plateZ, _plateTorso).normalize();
          if (_plateNormal.y < 0) _plateNormal.negate();

          // Exact 3D neck->head axis and anterior head normal
          _plateHeadAxis.subVectors(pose.head, pose.neckBase);
          if (_plateHeadAxis.lengthSq() < 1e-6) _plateHeadAxis.copy(_plateTorso);
          else _plateHeadAxis.normalize();
          _plateHeadAnt.crossVectors(_plateZ, _plateHeadAxis).normalize();
          if (_plateHeadAnt.y < 0) _plateHeadAnt.negate();
          // Behind-the-head (Nuca) cradle normal: tilted 18° anteriorly from head axis
          _plateHeadNorm
            .copy(_plateHeadAxis)
            .multiplyScalar(Math.cos((18 * Math.PI) / 180))
            .addScaledVector(_plateHeadAnt, Math.sin((18 * Math.PI) / 180))
            .normalize();

          // Average forearm direction (elbow -> wrist) to seat the plate cleanly between the palms
          _plateForearm.set(
            pose.wrists.left.x - pose.elbows.left.x + (pose.wrists.right.x - pose.elbows.right.x),
            pose.wrists.left.y - pose.elbows.left.y + (pose.wrists.right.y - pose.elbows.right.y),
            pose.wrists.left.z - pose.elbows.left.z + (pose.wrists.right.z - pose.elbows.right.z)
          );
          if (_plateForearm.lengthSq() < 1e-6) _plateForearm.copy(_plateTorso);
          else _plateForearm.normalize();
          _plateArmNormal.crossVectors(_plateZ, _plateForearm).normalize();
          if (_plateArmNormal.y < 0) _plateArmNormal.negate();

          // Determine regime smoothly: chest rest vs behind-head (Nuca) cradle vs extended overhead
          const distFromChest = Math.hypot(
            _plateMid.x - pose.thoraxCenter.x,
            _plateMid.y - pose.thoraxCenter.y
          );
          const relMidX = _plateMid.x - pose.neckBase.x;
          const relMidY = _plateMid.y - pose.neckBase.y;
          const sMid = relMidX * _plateHeadAxis.x + relMidY * _plateHeadAxis.y;
          const aMid = relMidX * _plateHeadAnt.x + relMidY * _plateHeadAnt.y;

          let chestW = 1 - THREE.MathUtils.clamp((distFromChest - 0.2) / 0.12, 0, 1);
          let nucaW = 0;
          let overheadW = 0;
          if (s.settings.crunchArmPos === 'head' && !s.customPose) {
            chestW = 0;
            nucaW = 1;
            overheadW = 0;
          } else if (s.settings.crunchArmPos === 'chest' && !s.customPose) {
            chestW = 1;
            nucaW = 0;
            overheadW = 0;
          } else {
            const nucaZone =
              THREE.MathUtils.clamp((sMid - 0.22) / 0.08, 0, 1) *
              (1 - THREE.MathUtils.clamp((sMid - 0.43) / 0.08, 0, 1)) *
              (1 - THREE.MathUtils.clamp((aMid - 0.22) / 0.1, 0, 1));
            nucaW = (1 - chestW) * nucaZone;
            overheadW = (1 - chestW) * (1 - nucaZone);
          }

          _plateNormal
            .multiplyScalar(chestW)
            .addScaledVector(_plateHeadNorm, nucaW)
            .addScaledVector(_plateArmNormal, overheadW);
          if (_plateNormal.lengthSq() < 1e-6) _plateNormal.copy(_plateHeadNorm);
          else _plateNormal.normalize();

          const chestOffset = 0.036 * chestW;
          const palmShift = 0.015 * chestW + 0.012 * nucaW + 0.068 * overheadW;
          crunchPlateGroup.position
            .copy(_plateMid)
            .addScaledVector(_plateForearm, palmShift)
            .addScaledVector(_plateNormal, chestOffset);

          // Universal 3D solid-disc vs full-body (skull, neck/throat, thorax/abdomen, thighs, mat) non-penetration guard
          const hScale = THREE.MathUtils.clamp((s.anthro.heightCm || 176) / 168, 0.88, 1.2);
          const chestScale = THREE.MathUtils.clamp((s.anthro.chestDepthCm || 22) / 22.0, 0.82, 1.32);
          const massScale = THREE.MathUtils.clamp(
            Math.pow(Math.max(45, s.anthro.bodyWeightKg || 78) / 72, 0.28),
            0.88,
            1.22
          );
          _plateSkullCenter
            .copy(pose.neckBase)
            .addScaledVector(_plateHeadAxis, 0.212 * hScale);

          const pushDiscOutOfSphere = (cx: number, cy: number, cz: number, minClear: number) => {
            _plateD.set(
              cx - crunchPlateGroup.position.x,
              cy - crunchPlateGroup.position.y,
              cz - crunchPlateGroup.position.z
            );
            const dN = _plateD.dot(_plateNormal);
            _plateInPlane.copy(_plateD).addScaledVector(_plateNormal, -dN);
            const dR = _plateInPlane.length();
            const cN = THREE.MathUtils.clamp(dN, -ht, ht);
            const cR = Math.min(dR, r);

            _platePush.copy(_plateD).addScaledVector(_plateNormal, -cN);
            if (dR > 1e-5) {
              _platePush.addScaledVector(_plateInPlane, -cR / dR);
            }
            const dist = _platePush.length();
            if (dist < minClear) {
              if (dist > 1e-4) {
                crunchPlateGroup.position.addScaledVector(
                  _platePush,
                  -(minClear - dist) / dist
                );
              } else {
                const pushSign = dN >= 0 ? -1 : 1;
                crunchPlateGroup.position.addScaledVector(
                  _plateNormal,
                  pushSign * (minClear + ht - Math.abs(dN))
                );
              }
            }
          };

          const minSkullClear = 0.114 * hScale + 0.010;
          const neckClear = 0.070 * hScale + 0.008;
          for (let pass = 0; pass < 3; pass++) {
            // 1. Cranium
            pushDiscOutOfSphere(
              _plateSkullCenter.x,
              _plateSkullCenter.y,
              _plateSkullCenter.z,
              minSkullClear
            );
            // 2. Neck / throat (3 spheres along neckBase -> skullCenter)
            for (let i = 1; i <= 3; i++) {
              const t = i / 4;
              pushDiscOutOfSphere(
                THREE.MathUtils.lerp(pose.neckBase.x, _plateSkullCenter.x, t),
                THREE.MathUtils.lerp(pose.neckBase.y, _plateSkullCenter.y, t),
                THREE.MathUtils.lerp(pose.neckBase.z, _plateSkullCenter.z, t),
                neckClear
              );
            }
            // 3. Pelvis / abdomen / ribcage / sternum (5 spheres along pelvisCenter -> neckBase)
            for (let i = 0; i <= 4; i++) {
              const t = i / 4;
              const u = THREE.MathUtils.clamp((t - 0.15) / 0.57, 0, 1);
              const su = u * u * (3 - 2 * u);
              const bodyClear = THREE.MathUtils.lerp(0.096 * massScale, 0.112 * chestScale, su);
              pushDiscOutOfSphere(
                THREE.MathUtils.lerp(pose.pelvisCenter.x, pose.neckBase.x, t),
                THREE.MathUtils.lerp(pose.pelvisCenter.y, pose.neckBase.y, t),
                THREE.MathUtils.lerp(pose.pelvisCenter.z, pose.neckBase.z, t),
                bodyClear
              );
            }
            // 4. Left & right thighs (3 spheres each)
            for (let i = 1; i <= 3; i++) {
              const t = i / 3;
              const thighClear = THREE.MathUtils.lerp(0.088 * massScale, 0.062, t);
              pushDiscOutOfSphere(
                THREE.MathUtils.lerp(pose.hips.left.x, pose.knees.left.x, t),
                THREE.MathUtils.lerp(pose.hips.left.y, pose.knees.left.y, t),
                THREE.MathUtils.lerp(pose.hips.left.z, pose.knees.left.z, t),
                thighClear
              );
              pushDiscOutOfSphere(
                THREE.MathUtils.lerp(pose.hips.right.x, pose.knees.right.x, t),
                THREE.MathUtils.lerp(pose.hips.right.y, pose.knees.right.y, t),
                THREE.MathUtils.lerp(pose.hips.right.z, pose.knees.right.z, t),
                thighClear
              );
            }
            // 5. Floor-mat non-penetration guard for the lowest rim of the tilted disc
            const downReach =
              r * Math.sqrt(Math.max(0, 1 - _plateNormal.y * _plateNormal.y)) +
              ht * Math.abs(_plateNormal.y);
            const minPlateCenterY = 0.028 + downReach;
            if (crunchPlateGroup.position.y < minPlateCenterY) {
              crunchPlateGroup.position.y = minPlateCenterY;
            }
          }

          _plateQuat.setFromUnitVectors(_plateUp, _plateNormal);
          crunchPlateGroup.quaternion.copy(_plateQuat);
        }
      }

      // Update 3D bar trajectory lines only when parameters change
      const trajKey = JSON.stringify([s.exerciseId, s.anthro, s.settings, s.ghostSettings]);
      if (trajKey !== lastTrajKey) {
        lastTrajKey = trajKey;
        updateTrajectoryBuffer(primaryTrajGeo, s.exerciseId, s.anthro, s.settings);
        if (s.ghostSettings) {
          updateTrajectoryBuffer(ghostTrajGeo, s.exerciseId, s.anthro, s.ghostSettings);
        }
      }
      primaryTrajLine.visible = s.showPath;
      ghostTrajLine.visible = s.showPath && Boolean(s.ghostSettings);

      // Update 3D Live Center-of-Mass Marker, Plumb Line & Color-Coded Lever-Arm Vectors
      comLeverGroup.visible = s.showCoM;
      if (s.showCoM) {
        const comX = pose.com.x;
        const comY = pose.com.y;
        const driftCm = Math.abs(pose.frame.com.x);
        const isSupineEx = s.exerciseId === 'bench' || s.exerciseId === 'crunch';
        const statusColor = isSupineEx
          ? _colBalanced
          : driftCm <= 5.5
          ? _colBalanced
          : driftCm <= 9.5
          ? _colCaution
          : _colHigh;

        comCoreMat.color.copy(statusColor);
        comCoreMat.emissive.copy(statusColor);
        comAccentMat.color.copy(statusColor);
        comFloorMat.color.copy(statusColor);
        comPlumbMat.color.copy(statusColor);

        // Place CoM marker slightly offset in +Z (0.28 m) on side plane so it stays crisp and unobstructed
        const overlayZ = isSupineEx ? 0.34 : 0.28;
        comSphere.position.set(comX, comY, overlayZ);
        comHalo.position.set(comX, comY, overlayZ);

        // Vertical plumb line & floor target ring (not applicable to supine exercises)
        comPlumbShaft.visible = !isSupineEx;
        comFloorRing.visible = !isSupineEx;
        comFloorDot.visible = !isSupineEx;
        if (!isSupineEx) {
          // In pull-up connects CoM up to overhead bar (2.60 m) AND down to floor
          const plumbTopY = s.exerciseId === 'pullup' ? 2.6 : comY;
          const plumbBotY = 0.008;
          const plumbH = Math.max(0.05, plumbTopY - plumbBotY);
          comPlumbShaft.scale.set(0.006, plumbH, 0.006);
          comPlumbShaft.position.set(comX, (plumbTopY + plumbBotY) * 0.5, overlayZ);

          comFloorRing.position.set(comX, 0.007, 0);
          comFloorDot.position.set(comX, 0.008, 0);
        }

        // Lever-arm horizontal bars between active load line (barX or upper-body CoM in Crunch) and key joints
        const crunchT12X = THREE.MathUtils.lerp(pose.pelvisCenter.x, pose.neckBase.x, 0.26);
        const crunchSpineArmM =
          (pose.frame.torques.find((t) => t.id === 'spine')?.momentArmCm ?? 22) * 0.01;
        const loadLineX =
          s.exerciseId === 'pullup'
            ? 0
            : s.exerciseId === 'crunch'
            ? crunchT12X + crunchSpineArmM
            : pose.barCenter.x;
        const updateLeverBar = (idx: number, jointX: number, jointY: number, active: boolean) => {
          const span = Math.abs(loadLineX - jointX);
          const vis = active && span > 0.015;
          leverBars[idx].visible = vis;
          leverJointDots[idx].visible = vis;
          leverAxisDots[idx].visible = vis;
          if (!vis) return;
          const midX = (loadLineX + jointX) * 0.5;
          const barZ = overlayZ + idx * 0.014;
          leverBars[idx].scale.set(0.0085, span, 0.0085);
          leverBars[idx].position.set(midX, jointY, barZ);
          leverJointDots[idx].position.set(jointX, jointY, barZ);
          leverAxisDots[idx].position.set(loadLineX, jointY, barZ);
        };

        if (s.exerciseId === 'squat' || s.exerciseId === 'deadlift') {
          const l5X = THREE.MathUtils.lerp(pose.pelvisCenter.x, pose.neckBase.x, 0.18);
          const l5Y = THREE.MathUtils.lerp(pose.pelvisCenter.y, pose.neckBase.y, 0.18);
          updateLeverBar(0, pose.pelvisCenter.x, pose.pelvisCenter.y, true); // Hip (Emerald)
          updateLeverBar(1, pose.knees.right.x, pose.knees.right.y, true); // Knee (Blue)
          updateLeverBar(2, l5X, l5Y, true); // Lumbar L5/S1 (Amber)
        } else if (s.exerciseId === 'crunch') {
          const t12Y = THREE.MathUtils.lerp(pose.pelvisCenter.y, pose.neckBase.y, 0.26);
          updateLeverBar(0, pose.pelvisCenter.x, pose.pelvisCenter.y, true); // Hip / Pelvis (Emerald)
          updateLeverBar(1, 0, 0, false);
          updateLeverBar(2, crunchT12X, t12Y, true); // Spine T12/L1 (Amber)
        } else {
          updateLeverBar(0, pose.neckBase.x, pose.neckBase.y, true); // Shoulder (Emerald)
          updateLeverBar(1, pose.elbows.right.x, pose.elbows.right.y, true); // Elbow (Blue)
          updateLeverBar(2, 0, 0, false);
        }
      }

      renderer.render(scene, camera);
    };

    const tick = () => {
      if (disposed) return;
      drawFrame();
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    renderNowRef.current = () => {
      if (disposed) return;
      if (isSoftwareGl) {
        if (syncPending) {
          dirtyQueued = true;
          return;
        }
        if (idleTimerId) {
          clearTimeout(idleTimerId);
          idleTimerId = 0;
          drawFrame();
          afterDraw(tick);
          return;
        }
      }
      drawFrame();
    };

    tick();

    return () => {
      disposed = true;
      renderNowRef.current = null;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      clearTimeout(idleTimerId);
      resizeObserver.disconnect();
      controls.removeEventListener('start', handleControlsStart);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      renderer.domElement.removeEventListener('pointermove', handlePointerMove);
      renderer.domElement.removeEventListener('pointerup', stopJointDrag);
      renderer.domElement.removeEventListener('pointercancel', stopJointDrag);
      renderer.domElement.removeEventListener('click', handlePointerClick);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      primaryRig?.dispose();
      ghostRig?.dispose();
      handleCoreGeo.dispose();
      handleRingGeo.dispose();
      handleHitGeo.dispose();
      handleHitMat.dispose();
      handleNodes.forEach((n) => {
        n.coreMat.dispose();
        n.ringMat.dispose();
      });
      steelMat.dispose();
      padMat.dispose();
      modifierMat.dispose();
      matMat.dispose();
      matTrimMat.dispose();
      appBoxGeo.dispose();
      appCylGeo.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      floorTex.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      contactTex.dispose();
      axisGeo.dispose();
      axisMat.dispose();
      primaryTrajGeo.dispose();
      primaryTrajMat.dispose();
      ghostTrajGeo.dispose();
      ghostTrajMat.dispose();
      comSphereGeo.dispose();
      comHaloGeo.dispose();
      comFloorRingGeo.dispose();
      comFloorDotGeo.dispose();
      leverEndGeo.dispose();
      comCoreMat.dispose();
      comAccentMat.dispose();
      comFloorMat.dispose();
      comPlumbMat.dispose();
      leverMats.forEach((m) => m.dispose());
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  const livePose = solvePose3D(
    exerciseId,
    anthro,
    settings,
    progress,
    customPose
      ? {
          overrideFrame: customPose.frame,
          customElbowZCm: customPose.customElbowZCm ?? customPose.resolvedElbowZCm,
        }
      : undefined
  );

  const liveGripWidthCm = Math.round(
    Math.abs(livePose.wrists.right.z - livePose.wrists.left.z) * 100
  );
  const JOINT_LABELS_3D: Record<DraggableJointId, string> = {
    hip: 'Anca / Bacino',
    knee: 'Ginocchio',
    shoulder: 'Spalla / Busto',
    elbow: 'Gomito',
    wrist:
      exerciseId === 'crunch'
        ? 'Mano / Disco'
        : `Presa (${liveGripWidthCm} cm)`,
    bar: 'Bilanciere / Mano',
    head: 'Testa / Collo',
    ankle: 'Piedi / Gambe',
  };

  return (
    <div
      className={`relative w-full ${
        isWide
          ? 'h-[520px] lg:h-[clamp(540px,calc(100vh-11.5rem),860px)]'
          : 'h-[480px] lg:h-[clamp(500px,calc(100vh-13.5rem),800px)]'
      } bg-[#F1F5F9] overflow-hidden select-none`}
    >
      {/* Dedicated Isolated WebGL Canvas Mount */}
      <div
        ref={mountRef}
        className="w-full h-full"
        title="Trascina per ruotare a 360° · Rotellina per zoom · Clicca un muscolo per ispezionarlo"
      />

      {/* Initial Atlas Load Overlay */}
      {atlasStatus === 'loading' && (
        <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-[#F1F5F9]/95 text-slate-700 gap-2">
          <div className="text-sm font-semibold text-slate-900">
            Caricamento Atlante Anatomico 3D...
          </div>
          <div className="text-xs text-slate-500">
            177 muscoli e tendini + 242 ossa (BodyParts3D)
          </div>
        </div>
      )}

      {atlasStatus === 'error' && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#F1F5F9]/95 text-red-700 text-xs font-medium px-6 text-center">
          Impossibile caricare il modello anatomico 3D. Ricarica la pagina per riprovare.
        </div>
      )}

      {/* WebGL Context Lost Fallback */}
      {webglLost && (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-slate-100/95 text-slate-700 text-xs font-medium">
          Contesto 3D WebGL in ripristino...
        </div>
      )}

      {/* Top-Left Compact Phase, CoM Alignment & Active Fault HUD */}
      <div className="absolute top-3.5 left-4 z-10 pointer-events-none flex flex-col gap-2 max-w-[320px]">
        <div className="bg-white/90 backdrop-blur-sm border border-slate-200/80 rounded-lg px-3 py-2 flex flex-col gap-0.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
            <span>Ciclo</span>
            <span className="font-mono font-semibold tabular-nums text-slate-800">
              {(progress * 100).toFixed(0)}%
            </span>
            {showCoM && (
              <>
                <span aria-hidden="true">·</span>
                <Crosshair className="w-3 h-3 text-emerald-600 shrink-0" aria-hidden="true" />
                {exerciseId === 'bench' ? (
                  <span className="font-medium text-emerald-700">Panca Stabile</span>
                ) : exerciseId === 'crunch' ? (
                  <span className="font-mono tabular-nums text-emerald-700 font-medium">
                    Colonna{' '}
                    {livePose.frame.spineFlexionDeg !== undefined
                      ? `${livePose.frame.spineFlexionDeg >= 0 ? '+' : ''}${livePose.frame.spineFlexionDeg.toFixed(0)}°`
                      : '0°'}
                  </span>
                ) : (
                  <span className="font-mono tabular-nums text-slate-700">
                    CoM {livePose.frame.com.x >= 0 ? '+' : ''}
                    {livePose.frame.com.x.toFixed(1)} cm{' '}
                    <span
                      className={
                        Math.abs(livePose.frame.com.x) <= 5.5
                          ? 'font-sans font-semibold text-emerald-700'
                          : Math.abs(livePose.frame.com.x) <= 9.5
                          ? 'font-sans font-semibold text-amber-700'
                          : 'font-sans font-semibold text-red-700'
                      }
                    >
                      {Math.abs(livePose.frame.com.x) <= 5.5
                        ? 'Centrato'
                        : Math.abs(livePose.frame.com.x) <= 9.5
                        ? 'Deriva'
                        : 'Fuori asse'}
                    </span>
                  </span>
                )}
              </>
            )}
          </div>

          <div className="text-xs font-semibold text-slate-900">{livePose.frame.phaseLabel}</div>

          {ghostDeltaSummary && (
            <div className="mt-0.5 pt-1 border-t border-slate-200/70 flex flex-wrap items-center gap-1.5 text-[11px] font-mono text-amber-700">
              <span className="font-sans font-semibold">vs {ghostDeltaSummary.label}:</span>
              <span>{ghostDeltaSummary.romText}</span>
              {ghostDeltaSummary.torsoText && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{ghostDeltaSummary.torsoText}</span>
                </>
              )}
            </div>
          )}
        </div>

        {/* Explicit Joint Stress / Technical Fault Alert (icon + text, never color-only) */}
        {livePose.frame.jointStress && (
          <div
            className={`rounded-lg border px-3 py-2 flex items-start gap-2 backdrop-blur-sm ${
              livePose.frame.jointStress.level === 'high'
                ? 'bg-red-50/95 border-red-300 text-red-900'
                : 'bg-amber-50/95 border-amber-300 text-amber-900'
            }`}
          >
            <AlertTriangle
              className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${
                livePose.frame.jointStress.level === 'high' ? 'text-red-600' : 'text-amber-600'
              }`}
              aria-hidden="true"
            />
            <div className="flex flex-col gap-0.5 text-[11px] leading-snug">
              <div className="font-semibold flex flex-wrap items-center gap-1.5">
                <span>{livePose.frame.jointStress.faultLabel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-[10px]">
                  {livePose.frame.jointStress.stressDeltaLabel}
                </span>
              </div>
              <div className="text-[10px] opacity-90">{livePose.frame.jointStress.note}</div>
            </div>
          </div>
        )}
      </div>

      {/* Bottom-Left Unified Readout Bar (Angles, Levers & Attribution) */}
      <div className="absolute bottom-3.5 left-4 z-10 pointer-events-none flex flex-col items-start gap-1.5 max-w-[58%]">
        {(showAngles || showMuscles || (showCoM && livePose.frame.torques.length > 0)) && (
          <div className="bg-white/90 backdrop-blur-sm border border-slate-200/80 rounded-lg px-3 py-1.5 flex flex-col gap-1">
            {showAngles && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px]">
                {livePose.frame.angles.map((ang) => (
                  <span key={ang.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
                    <span
                      className="w-2 h-0.5 rounded-full shrink-0"
                      style={{ backgroundColor: ang.color }}
                      aria-hidden="true"
                    />
                    <span className="text-slate-500">{ang.label.split(' ')[0]}</span>
                    <span className="font-mono font-semibold tabular-nums text-slate-900">
                      {ang.degrees.toFixed(0)}°
                    </span>
                  </span>
                ))}
              </div>
            )}
            {showCoM && livePose.frame.torques.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[10px] text-slate-600">
                {livePose.frame.torques.map((tq) => {
                  const firstWord = tq.label.split(' ')[0];
                  const shortJoint =
                    firstWord === 'Lombare'
                      ? 'L5/S1'
                      : firstWord === 'Colonna'
                      ? 'T12/L1'
                      : firstWord;
                  return (
                    <span key={tq.id} className="inline-flex items-center gap-1 whitespace-nowrap">
                      <span
                        className="w-2 h-0.5 rounded-full shrink-0"
                        style={{ backgroundColor: tq.color }}
                        aria-hidden="true"
                      />
                      <span className="text-slate-500">{shortJoint}</span>
                      <span className="font-mono font-medium tabular-nums text-slate-800">
                        {tq.momentArmCm.toFixed(1)} cm · {tq.torqueNm.toFixed(0)} Nm
                      </span>
                    </span>
                  );
                })}
              </div>
            )}
            {showMuscles && (
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-slate-600 pt-0.5 border-t border-slate-200/60">
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span
                    className="w-3.5 h-1.5 rounded-full shrink-0"
                    style={{ background: 'linear-gradient(90deg, #FCA5A5 0%, #DC2626 50%, #6B0812 100%)' }}
                    aria-hidden="true"
                  />
                  Protagonisti
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span
                    className="w-3.5 h-1.5 rounded-full shrink-0"
                    style={{ background: 'linear-gradient(90deg, #FDE08A 0%, #EA580C 50%, #7C2D12 100%)' }}
                    aria-hidden="true"
                  />
                  Sinergici
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span
                    className="w-3.5 h-1.5 rounded-full shrink-0"
                    style={{ background: 'linear-gradient(90deg, #BAE6FD 0%, #0284C7 50%, #0C3B5E 100%)' }}
                    aria-hidden="true"
                  />
                  Stabilizzatori
                </span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap text-slate-500">
                  Chiaro = basso · Scuro = picco leva
                </span>
              </div>
            )}
          </div>
        )}
        <div className="text-[10px] text-slate-400 px-0.5">
          BodyParts3D © DBCLS · Trascina per ruotare 360° · Clicca un muscolo
        </div>
      </div>

      {/* Top-Right Hover / Active Joint Drag Indicator & Isolated Muscle Reset */}
      <div className="absolute top-3.5 right-4 z-10 flex flex-col items-end gap-1.5 pointer-events-none">
        {(draggingJoint || hoveredJoint) && (
          <div className="inline-flex items-center gap-1.5 bg-slate-900/90 text-white text-[11px] font-medium px-2.5 py-1 rounded-md shadow-xs">
            <Move className="w-3 h-3 text-blue-300" aria-hidden="true" />
            <span>
              {draggingJoint
                ? `Trascinando: ${JOINT_LABELS_3D[draggingJoint]}`
                : `Trascina snodo: ${JOINT_LABELS_3D[hoveredJoint!]}`}
            </span>
          </div>
        )}
        {highlightedMuscleId && (
          <button
            type="button"
            onClick={() => onHighlightMuscle(null)}
            className="pointer-events-auto inline-flex items-center gap-1.5 bg-white/95 hover:bg-white text-slate-800 border border-slate-300 text-[11px] font-medium px-2.5 py-1 rounded-md shadow-xs transition-colors"
          >
            <span>
              Isolato: {muscles.find((m) => m.id === highlightedMuscleId)?.name ?? highlightedMuscleId}
            </span>
            <span className="text-blue-600 font-semibold">Mostra tutti</span>
          </button>
        )}
      </div>

      {/* Bottom-Right Camera 360° Preset Dock */}
      <div className="absolute bottom-3.5 right-4 z-10">
        <div className="flex items-center gap-0.5 p-1 bg-white/92 backdrop-blur-sm border border-slate-200/90 rounded-lg shadow-xs">
          <span className="inline-flex items-center gap-1 px-1.5 text-[11px] font-medium text-slate-500 whitespace-nowrap">
            <Compass className="w-3.5 h-3.5" aria-hidden="true" />
          </span>
          {(
            [
              { id: 'hero', label: '3/4' },
              { id: 'side', label: 'Laterale' },
              { id: 'front', label: 'Frontale' },
              { id: 'back', label: 'Retro' },
              { id: 'top', label: 'Alto' },
            ] as { id: CameraPresetId; label: string }[]
          ).map((cam) => (
            <button
              key={cam.id}
              type="button"
              onClick={() => triggerPreset(cam.id)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activePreset === cam.id
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
              }`}
            >
              {cam.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
