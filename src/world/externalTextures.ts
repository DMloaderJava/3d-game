import * as THREE from 'three';

type PbrMapKind = 'color' | 'orm' | 'normal';

export interface ExternalPbrSet {
  color: THREE.Texture | null;
  orm: THREE.Texture | null;
  normal: THREE.Texture | null;
}

const loader = new THREE.TextureLoader();
const cache = new Map<string, Promise<THREE.Texture | null>>();

function load(url: string | undefined, kind: PbrMapKind, anisotropy: number): Promise<THREE.Texture | null> {
  if (!url) return Promise.resolve(null);
  const key = `${kind}:${url}`;
  const cached = cache.get(key);
  if (cached) return cached;
  const promise = new Promise<THREE.Texture | null>((resolve) => {
    loader.load(
      url,
      (texture) => {
        texture.colorSpace = kind === 'color' ? THREE.SRGBColorSpace : THREE.NoColorSpace;
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
        resolve(texture);
      },
      undefined,
      () => resolve(null),
    );
  });
  cache.set(key, promise);
  return promise;
}

export async function loadExternalPbrSet(
  materialId: string,
  anisotropy: number,
): Promise<ExternalPbrSet> {
  try {
    const response = await fetch('/assets/texture-manifest.json');
    if (!response.ok) throw new Error(`Texture manifest HTTP ${response.status}`);
    const manifest = (await response.json()) as {
      entries?: Array<{ material?: string; maps?: Record<PbrMapKind, string | undefined> }>;
    };
    const entry = manifest.entries?.find((candidate) => candidate.material === materialId);
    if (!entry?.maps) return { color: null, orm: null, normal: null };
    const [color, orm, normal] = await Promise.all([
      load(entry.maps.color, 'color', anisotropy),
      load(entry.maps.orm, 'orm', anisotropy),
      load(entry.maps.normal, 'normal', anisotropy),
    ]);
    return { color, orm, normal };
  } catch {
    return { color: null, orm: null, normal: null };
  }
}
