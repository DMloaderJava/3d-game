import * as THREE from 'three';
import type { ProceduralTextures } from './textures';

type SurfaceKey =
  | 'terrainDetail' | 'terrainNormal' | 'terrainRoughness'
  | 'meadowSurface' | 'meadowNormal' | 'meadowRoughness'
  | 'sandSurface' | 'sandNormal' | 'sandRoughness'
  | 'snowSurface' | 'snowNormal' | 'snowRoughness'
  | 'cryptBrickAo' | 'cobbleAo' | 'roofTileAo' | 'snowAo'
  | 'grassBlade' | 'grassBladeNormal' | 'grassBladeRoughness'
  | 'bark' | 'barkNormal' | 'barkRoughness'
  | 'rock' | 'rockNormal' | 'rockRoughness'
  | 'stucco' | 'stuccoNormal' | 'stuccoRoughness'
  | 'roofTile' | 'roofTileNormal' | 'roofTileRoughness'
  | 'marble' | 'marbleNormal' | 'marbleRoughness'
  | 'armorMetal' | 'armorMetalNormal' | 'armorMetalRoughness'
  | 'runeStone' | 'runeStoneNormal' | 'runeStoneRoughness'
  | 'cryptBrick' | 'cryptBrickNormal' | 'cryptBrickRoughness'
  | 'cobble' | 'cobbleNormal' | 'cobbleRoughness'
  | 'carvedTimber' | 'carvedTimberNormal' | 'carvedTimberRoughness';

const loader = new THREE.TextureLoader();

function loadMap(url: string, color: boolean, anisotropy: number, repeat: number): Promise<THREE.Texture> {
  return new Promise((resolve, reject) => {
    loader.load(url, (texture) => {
      texture.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.repeat.set(repeat, repeat);
      texture.anisotropy = anisotropy;
      texture.generateMipmaps = true;
      texture.minFilter = THREE.LinearMipmapLinearFilter;
      texture.magFilter = THREE.LinearFilter;
      texture.needsUpdate = true;
      resolve(texture);
    }, undefined, reject);
  });
}

/** Replaces stylized fallback maps only when a complete local PBR set loads. */
export async function applyRealisticPbrTextures(
  textures: ProceduralTextures,
  maxAnisotropy: number,
): Promise<void> {
  const sets: Array<{ file: string; color: SurfaceKey; normal: SurfaceKey; roughness: SurfaceKey; repeat: number }> = [
    { file: 'soil', color: 'terrainDetail', normal: 'terrainNormal', roughness: 'terrainRoughness', repeat: 18 },
    { file: 'grass', color: 'meadowSurface', normal: 'meadowNormal', roughness: 'meadowRoughness', repeat: 1 },
    { file: 'bark', color: 'bark', normal: 'barkNormal', roughness: 'barkRoughness', repeat: 1 },
    { file: 'rock', color: 'rock', normal: 'rockNormal', roughness: 'rockRoughness', repeat: 2 },
    { file: 'plaster', color: 'stucco', normal: 'stuccoNormal', roughness: 'stuccoRoughness', repeat: 2 },
    { file: 'metal', color: 'armorMetal', normal: 'armorMetalNormal', roughness: 'armorMetalRoughness', repeat: 2 },
    { file: 'wood', color: 'carvedTimber', normal: 'carvedTimberNormal', roughness: 'carvedTimberRoughness', repeat: 2 },
  ];
  const ambientSets: Array<{ file: string; color: SurfaceKey; normal: SurfaceKey; roughness: SurfaceKey; ao?: SurfaceKey; repeat: number }> = [
    { file: 'brick', color: 'cryptBrick', normal: 'cryptBrickNormal', roughness: 'cryptBrickRoughness', ao: 'cryptBrickAo', repeat: 2 },
    { file: 'paving', color: 'cobble', normal: 'cobbleNormal', roughness: 'cobbleRoughness', ao: 'cobbleAo', repeat: 5 },
    { file: 'roof', color: 'roofTile', normal: 'roofTileNormal', roughness: 'roofTileRoughness', ao: 'roofTileAo', repeat: 2 },
    { file: 'marble', color: 'marble', normal: 'marbleNormal', roughness: 'marbleRoughness', repeat: 2 },
    { file: 'snow', color: 'snowSurface', normal: 'snowNormal', roughness: 'snowRoughness', ao: 'snowAo', repeat: 4 },
    { file: 'sand', color: 'sandSurface', normal: 'sandNormal', roughness: 'sandRoughness', repeat: 4 },
  ];
  const loaded: THREE.Texture[] = [];
  const applied: Array<{ keys: [SurfaceKey, SurfaceKey, SurfaceKey]; maps: [THREE.Texture, THREE.Texture, THREE.Texture] }> = [];

  await Promise.all([
    ...sets.map(async (set) => {
      try {
        const [color, normal, roughness] = await Promise.all([
          loadMap(`/assets/textures/pbr/${set.file}_albedo_tile.webp`, true, maxAnisotropy, set.repeat),
          loadMap(`/assets/textures/pbr/${set.file}_normal.webp`, false, maxAnisotropy, set.repeat),
          loadMap(`/assets/textures/pbr/${set.file}_roughness.webp`, false, maxAnisotropy, set.repeat),
        ]);
        applied.push({ keys: [set.color, set.normal, set.roughness], maps: [color, normal, roughness] });
        loaded.push(color, normal, roughness);
      } catch {
        // Keep the procedural fallback if a generated map is absent or fails to load.
      }
    }),
    ...ambientSets.map(async (set) => {
      try {
        const [color, normal, roughness, ao] = await Promise.all([
          loadMap(`/assets/textures/ambientcg/${set.file}_color.webp`, true, maxAnisotropy, set.repeat),
          loadMap(`/assets/textures/ambientcg/${set.file}_normal.webp`, false, maxAnisotropy, set.repeat),
          loadMap(`/assets/textures/ambientcg/${set.file}_roughness.webp`, false, maxAnisotropy, set.repeat),
          set.ao ? loadMap(`/assets/textures/ambientcg/${set.file}_ao.webp`, false, maxAnisotropy, set.repeat) : Promise.resolve(null),
        ]);
        applied.push({ keys: [set.color, set.normal, set.roughness], maps: [color, normal, roughness] });
        loaded.push(color, normal, roughness);
        if (set.ao && ao) {
          ao.channel = 1;
          ao.needsUpdate = true;
          (textures as unknown as Record<string, THREE.Texture>)[set.ao] = ao;
          loaded.push(ao);
        }
      } catch {
        // Keep the procedural fallback if a CC0 set is incomplete or fails to load.
      }
    }),
  ]);

  if (applied.length === 0) return;
  const target = textures as unknown as Record<string, THREE.Texture>;
  for (const { keys, maps } of applied) {
    target[keys[0]] = maps[0];
    target[keys[1]] = maps[1];
    target[keys[2]] = maps[2];
  }
  const rockSet = applied.find(({ keys }) => keys[0] === 'rock');
  if (rockSet) {
    const aliases: Array<[SurfaceKey, SurfaceKey, SurfaceKey]> = [
      ['runeStone', 'runeStoneNormal', 'runeStoneRoughness'],
    ];
    for (const keys of aliases) {
      const clones = rockSet.maps.map((map) => map.clone()) as [THREE.Texture, THREE.Texture, THREE.Texture];
      clones.forEach((map) => { map.needsUpdate = true; loaded.push(map); });
      target[keys[0]] = clones[0];
      target[keys[1]] = clones[1];
      target[keys[2]] = clones[2];
    }
  }
  const disposeOriginal = textures.dispose;
  textures.dispose = () => {
    disposeOriginal();
    loaded.forEach((texture) => texture.dispose());
  };
}
