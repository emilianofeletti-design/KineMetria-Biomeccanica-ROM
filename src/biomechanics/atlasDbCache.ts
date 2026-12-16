import * as THREE from 'three';

const DB_NAME = 'kinemetria-atlas-cache';
const STORE_NAME = 'geometries';
const CACHE_KEY = 'bodyparts3d-prepared-v5';

export interface SerializedGeometryPayload {
  position: ArrayBuffer;
  normal: ArrayBuffer;
  restPos: ArrayBuffer;
  skinIndex: ArrayBuffer;
  skinWeight: ArrayBuffer;
  boundingSphere?: {
    center: [number, number, number];
    radius: number;
  };
}

export interface SerializedAtlasRecord {
  version: string;
  muscleGroups: Record<string, SerializedGeometryPayload>;
  skeleton: SerializedGeometryPayload;
}

function openAtlasDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = window.indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function serializeGeometry(geo: THREE.BufferGeometry): SerializedGeometryPayload | null {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  const rest = geo.getAttribute('restPos') as THREE.BufferAttribute | undefined;
  const skinIdx = geo.getAttribute('skinIndex') as THREE.BufferAttribute | undefined;
  const skinW = geo.getAttribute('skinWeight') as THREE.BufferAttribute | undefined;
  if (!pos || !norm || !rest || !skinIdx || !skinW) return null;

  const copyBuf = (attr: THREE.BufferAttribute): ArrayBuffer => {
    const arr = attr.array as ArrayBufferView;
    const copy = new Uint8Array(arr.byteLength);
    copy.set(new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength));
    return copy.buffer;
  };

  const sphere = geo.boundingSphere;
  return {
    position: copyBuf(pos),
    normal: copyBuf(norm),
    restPos: copyBuf(rest),
    skinIndex: copyBuf(skinIdx),
    skinWeight: copyBuf(skinW),
    boundingSphere: sphere
      ? {
          center: [sphere.center.x, sphere.center.y, sphere.center.z],
          radius: sphere.radius,
        }
      : undefined,
  };
}

function deserializeGeometry(payload: SerializedGeometryPayload): THREE.BufferGeometry {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(payload.position), 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(payload.normal), 3));
  geo.setAttribute('restPos', new THREE.BufferAttribute(new Float32Array(payload.restPos), 3));
  geo.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(payload.skinIndex), 4));
  geo.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(payload.skinWeight), 4));

  if (payload.boundingSphere) {
    const { center, radius } = payload.boundingSphere;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(center[0], center[1], center[2]), radius);
  } else {
    geo.computeBoundingSphere();
  }
  return geo;
}

export async function readCachedAtlasFromDb(): Promise<{
  muscleGeosByGroup: Record<string, THREE.BufferGeometry>;
  skeletonGeo: THREE.BufferGeometry;
} | null> {
  const db = await openAtlasDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(CACHE_KEY);
      req.onsuccess = () => {
        const record = req.result as SerializedAtlasRecord | undefined;
        db.close();
        if (!record || record.version !== CACHE_KEY || !record.skeleton || !record.muscleGroups) {
          resolve(null);
          return;
        }
        try {
          const muscleGeosByGroup: Record<string, THREE.BufferGeometry> = {};
          for (const [groupId, payload] of Object.entries(record.muscleGroups)) {
            muscleGeosByGroup[groupId] = deserializeGeometry(payload);
          }
          const skeletonGeo = deserializeGeometry(record.skeleton);
          const skRadius = skeletonGeo.boundingSphere?.radius ?? 0;
          if (Object.keys(muscleGeosByGroup).length === 0 || !(skRadius > 0.4 && skRadius < 2.2)) {
            resolve(null);
            return;
          }
          resolve({ muscleGeosByGroup, skeletonGeo });
        } catch {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writeCachedAtlasToDb(
  muscleGeosByGroup: Record<string, THREE.BufferGeometry>,
  skeletonGeo: THREE.BufferGeometry
): Promise<void> {
  const db = await openAtlasDb();
  if (!db) return;

  try {
    const serializedGroups: Record<string, SerializedGeometryPayload> = {};
    for (const [groupId, geo] of Object.entries(muscleGeosByGroup)) {
      const item = serializeGeometry(geo);
      if (!item) {
        db.close();
        return;
      }
      serializedGroups[groupId] = item;
    }
    const serializedSkeleton = serializeGeometry(skeletonGeo);
    if (!serializedSkeleton) {
      db.close();
      return;
    }

    const record: SerializedAtlasRecord = {
      version: CACHE_KEY,
      muscleGroups: serializedGroups,
      skeleton: serializedSkeleton,
    };

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(record, CACHE_KEY);
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => {
          db.close();
          resolve();
        };
      } catch {
        db.close();
        resolve();
      }
    });
  } catch {
    db.close();
  }
}
