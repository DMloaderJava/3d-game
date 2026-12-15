import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  BEACON_CELL_SIZE,
  BeaconSite,
  CHUNK_SEGMENTS,
  CHUNK_SIZE,
  FloatingIslandSite,
  WATER_LEVEL,
  addTerrainSculptStamp,
  beaconForCell,
  biomeWeightsAt,
  dominantBiomeAt,
  floatingIslandForChunk,
  getSculptedWaterBasins,
  hash2D,
  terrainHeightAt,
  terrainSlopeAt,
} from './noise';
import { SeasonMode } from './skyAndWeather';
import { SurfaceEffectsMap } from './surfaceEffects';
import { ProceduralTextures } from './textures';
import { loadExternalPbrSet } from './externalTextures';
import { TrampleTrailMap } from './trampleTrail';
import { WORLD_CITIES, WORLD_DUNGEONS } from './worldSites';

const TALL_GRASS_TILE_GLB_URL = '/assets/01_tall_grass_terrain_tile.glb';
const SNOW_TILE_GLB_URL = '/assets/02_snow_terrain_tile.glb';

export interface ActiveBeaconVisual {
  site: BeaconSite;
  group: THREE.Group;
  crystal: THREE.Mesh;
  crystalMat: THREE.MeshStandardMaterial;
  beam: THREE.Mesh;
  beamMat: THREE.MeshBasicMaterial;
  ring: THREE.Mesh;
  light: THREE.PointLight;
  activated: boolean;
}

export interface HealingCrystalVisual {
  id: string;
  x: number;
  y: number;
  z: number;
  mesh: THREE.Mesh;
  cooldownUntil: number;
}

export interface RuneVisual {
  id: string;
  x: number;
  y: number;
  z: number;
  group: THREE.Group;
  ring: THREE.Mesh;
  wardDome: THREE.Mesh | null;
  guarded: boolean;
  unlocked: boolean;
  collected: boolean;
}

export interface ScanTargetMarker {
  id: string;
  kind: 'rune' | 'heal' | 'beacon';
  label: string;
  x: number;
  y: number;
  z: number;
}

export interface ChunkCollider {
  kind: 'trunk' | 'rock' | 'spire' | 'shrine' | 'island';
  cx: number;
  cz: number;
  minY: number;
  maxY: number;
  radius: number;
}

export interface FrostIceFloe {
  x: number;
  y: number;
  z: number;
  radius: number;
  ttl: number;
  maxTtl: number;
  mesh: THREE.Mesh;
}

interface ChunkEntry {
  key: string;
  cx: number;
  cz: number;
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  terrainGeo: THREE.BufferGeometry;
  instancedMeshes: THREE.InstancedMesh[];
  nearDetailMeshes: THREE.InstancedMesh[];
  shadowCastMeshes: THREE.Object3D[];
  extraGeos: THREE.BufferGeometry[];
  healingCrystals: HealingCrystalVisual[];
  runes: RuneVisual[];
  colliders: ChunkCollider[];
  island: FloatingIslandSite | null;
  isNearDetail: boolean;
  nearDetailsBuilt: boolean;
}

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();
const _cTmp = new THREE.Color();

export class InfiniteWorldChunks {
  public readonly root = new THREE.Group();
  public readonly plantedGroup = new THREE.Group();
  public readonly waterMesh: THREE.Mesh;
  public readonly waterMaterial: THREE.MeshPhysicalMaterial;
  public readonly readyPromise: Promise<void>;

  private readonly chunks = new Map<string, ChunkEntry>();
  private readonly beacons = new Map<string, ActiveBeaconVisual>();
  private readonly healingCrystals = new Map<string, HealingCrystalVisual>();
  private readonly runes = new Map<string, RuneVisual>();
  private readonly activeIslands: FloatingIslandSite[] = [];
  private readonly raycastMeshes: THREE.Object3D[] = [];
  private readonly plantedExtras: Array<{ dispose: () => void }> = [];
  private readonly basinPondGroup = new THREE.Group();
  private readonly basinPondGeo: THREE.BufferGeometry;
  private readonly basinPondMeshes: THREE.Mesh[] = [];
  private readonly runeWardGeo: THREE.OctahedronGeometry;
  private readonly runeWardMat: THREE.MeshBasicMaterial;
  private readonly iceFloeGroup = new THREE.Group();
  private readonly iceFloeGeo: THREE.CylinderGeometry;
  private readonly iceFloeMat: THREE.MeshStandardMaterial;
  private readonly iceFloes: FrostIceFloe[] = [];
  private activatedBeaconIds: Set<string>;
  private collectedRuneIds: Set<string>;
  private readonly isSoftwareGl: boolean;
  private readonly maxAnisotropy: number;
  private readonly trampleTrail: TrampleTrailMap;
  private readonly surfaceEffects: SurfaceEffectsMap;
  private disposed = false;
  private readonly assetDisposables: Array<{ dispose: () => void }> = [];

  // 3D Terrain Tile GLB assets (tall grass & snow terrain tiles)
  private tallGrassTileGeo: THREE.BufferGeometry | null = null;
  private tallGrassTileMat: THREE.MeshStandardMaterial | null = null;
  private snowTileGeo: THREE.BufferGeometry | null = null;
  private snowTileMat: THREE.MeshStandardMaterial | null = null;
  private readonly uSnowMap: { value: THREE.Texture };
  private readonly uSnowNormalMap: { value: THREE.Texture };
  private readonly uHasSnowMap = { value: 0.0 };
  private readonly uMeadowMap: { value: THREE.Texture };
  private readonly uMeadowNormalMap: { value: THREE.Texture };
  private readonly uMeadowRoughnessMap: { value: THREE.Texture };
  private readonly uSandMap: { value: THREE.Texture };
  private readonly uSandNormalMap: { value: THREE.Texture };
  private readonly uSandRoughnessMap: { value: THREE.Texture };

  // Shared geometries & materials for instancing
  private readonly terrainMaterial: THREE.MeshStandardMaterial;
  private readonly trunkGeo: THREE.BufferGeometry;
  private readonly trunkMat: THREE.MeshStandardMaterial;
  private readonly foliageGeo: THREE.BufferGeometry;
  private readonly foliageMat: THREE.MeshStandardMaterial;
  private readonly deciduousGeo: THREE.BufferGeometry;
  private readonly deciduousMat: THREE.MeshStandardMaterial;
  private readonly spireGeo: THREE.BufferGeometry;
  private readonly spireMat: THREE.MeshStandardMaterial;
  private readonly grassGeo: THREE.BufferGeometry;
  private readonly grassMat: THREE.MeshStandardMaterial;
  private readonly flowerGeo: THREE.BufferGeometry;
  private readonly flowerMat: THREE.MeshStandardMaterial;
  private readonly fernGeo: THREE.BufferGeometry;
  private readonly fernMat: THREE.MeshStandardMaterial;
  private readonly pebbleGeo: THREE.IcosahedronGeometry;
  private readonly pebbleMat: THREE.MeshStandardMaterial;
  private readonly kelpGeo: THREE.BufferGeometry;
  private readonly kelpMat: THREE.MeshStandardMaterial;
  private readonly coralGeo: THREE.BufferGeometry;
  private readonly coralMat: THREE.MeshStandardMaterial;
  private readonly rockGeo: THREE.IcosahedronGeometry;
  private readonly rockMat: THREE.MeshStandardMaterial;
  private readonly crystalGeo: THREE.OctahedronGeometry;
  private readonly crystalMat: THREE.MeshStandardMaterial;
  private readonly healCrystalGeo: THREE.OctahedronGeometry;
  private readonly healCrystalMat: THREE.MeshStandardMaterial;
  private readonly runeCoreGeo: THREE.OctahedronGeometry;
  private readonly runeRingGeo: THREE.TorusGeometry;
  private readonly runeMat: THREE.MeshStandardMaterial;
  private readonly runeRingMat: THREE.MeshStandardMaterial;
  private readonly islandCapMat: THREE.MeshStandardMaterial;
  private readonly stonePillarMat: THREE.MeshStandardMaterial;

  private lastCenterCx = Number.NaN;
  private lastCenterCz = Number.NaN;
  private readonly pendingChunkQueue: Array<{
    cx: number;
    cz: number;
    key: string;
    isNearDetail: boolean;
  }> = [];
  private shadowsEnabled: boolean;
  private hideMicroClutter = false;

  // Shared live shader uniform references (zero GC)
  private readonly uTime = { value: 0 };
  private readonly uWindStrength = { value: 1.0 };
  private readonly uWetness = { value: 0.0 };
  private readonly uStormFactor = { value: 0.0 };
  private readonly uUnderwater = { value: 0.0 };
  private readonly uLightningFlash = { value: 0.0 };
  private readonly uSeasonWeights = { value: new THREE.Vector4(0, 1, 0, 0) }; // (spring, summer, autumn, winter)
  private readonly uSunDir = { value: new THREE.Vector3(0.4, 0.7, -0.5) };
  private readonly uSkyHorizon = { value: new THREE.Color('#9ec4db') };
  private readonly uDragonWakePos = { value: new THREE.Vector3(0, -100, 0) };
  private readonly uTouchPos = { value: new THREE.Vector3(0, 0, 0) };
  private readonly uTouchRadius = { value: 2.2 };

  constructor(
    textures: ProceduralTextures,
    trampleTrail: TrampleTrailMap,
    surfaceEffects: SurfaceEffectsMap,
    activatedBeaconIds: Set<string>,
    collectedRuneIds: Set<string>,
    isSoftwareGl: boolean,
    maxAnisotropy = 4,
  ) {
    this.trampleTrail = trampleTrail;
    this.surfaceEffects = surfaceEffects;
    this.activatedBeaconIds = activatedBeaconIds;
    this.collectedRuneIds = collectedRuneIds;
    this.isSoftwareGl = isSoftwareGl;
    this.maxAnisotropy = maxAnisotropy;
    this.shadowsEnabled = !isSoftwareGl;
    this.uSnowMap = { value: textures.snowSurface ?? textures.terrainDetail };
    this.uSnowNormalMap = { value: textures.snowNormal ?? textures.terrainNormal };
    this.uMeadowMap = { value: textures.meadowSurface };
    this.uMeadowNormalMap = { value: textures.meadowNormal };
    this.uMeadowRoughnessMap = { value: textures.meadowRoughness };
    this.uSandMap = { value: textures.sandSurface ?? textures.terrainDetail };
    this.uSandNormalMap = { value: textures.sandNormal ?? textures.terrainNormal };
    this.uSandRoughnessMap = { value: textures.sandRoughness ?? textures.terrainRoughness };
    this.readyPromise = this.loadTerrainTileAssets();
    this.root.add(this.plantedGroup);
    this.root.add(this.basinPondGroup);
    this.root.add(this.iceFloeGroup);
    this.basinPondGeo = this.buildSubdividedDiscGeo(1, 10, 32);
    this.iceFloeGeo = new THREE.CylinderGeometry(1, 0.92, 0.36, 10);
    this.iceFloeMat = new THREE.MeshStandardMaterial({
      color: 0xd9f2ff,
      emissive: 0x164e63,
      emissiveIntensity: 0.35,
      roughness: 0.14,
      metalness: 0.12,
      flatShading: true,
    });
    this.runeWardGeo = new THREE.OctahedronGeometry(2.1, 1);
    this.runeWardMat = new THREE.MeshBasicMaterial({
      color: 0xf87171,
      wireframe: true,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    });

    // 1. World-Space Biome + 1024px Micro-Relief + Triplanar Cliffs + Snow Normals + Seasonal Terrain Material
    this.terrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: textures.terrainDetail,
      normalMap: textures.terrainNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: textures.terrainRoughness,
      roughness: 0.92,
      metalness: 0.04,
    });
    this.terrainMaterial.customProgramCacheKey = () => 'eldoria-terrain-biomes-v8';

    this.terrainMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uWaterLevel = { value: WATER_LEVEL };
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uWetness = this.uWetness;
      shader.uniforms.uSeasonWeights = this.uSeasonWeights;
      shader.uniforms.uSnowMap = this.uSnowMap;
      shader.uniforms.uSnowNormalMap = this.uSnowNormalMap;
      shader.uniforms.uHasSnowMap = this.uHasSnowMap;
      shader.uniforms.uMeadowMap = this.uMeadowMap;
      shader.uniforms.uMeadowNormalMap = this.uMeadowNormalMap;
      shader.uniforms.uMeadowRoughnessMap = this.uMeadowRoughnessMap;
      shader.uniforms.uSandMap = this.uSandMap;
      shader.uniforms.uSandNormalMap = this.uSandNormalMap;
      shader.uniforms.uSandRoughnessMap = this.uSandRoughnessMap;
      shader.uniforms.uTrailTex = { value: this.trampleTrail.texture };
      shader.uniforms.uTrailOrigin = this.trampleTrail.uOrigin;
      shader.uniforms.uTrailSpan = this.trampleTrail.uSpan;
      shader.uniforms.uEffectTex = { value: this.surfaceEffects.texture };
      shader.uniforms.uEffectOrigin = this.surfaceEffects.uOrigin;
      shader.uniforms.uEffectSpan = this.surfaceEffects.uSpan;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        attribute vec4 biomeData;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        varying vec4 vBiomeData;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vTerrainWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vTerrainWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
        vBiomeData = biomeData;`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uWaterLevel;
        uniform float uTime;
        uniform float uWetness;
        uniform vec4 uSeasonWeights;
        uniform sampler2D uSnowMap;
        uniform sampler2D uSnowNormalMap;
        uniform float uHasSnowMap;
        uniform sampler2D uMeadowMap;
        uniform sampler2D uMeadowNormalMap;
        uniform sampler2D uMeadowRoughnessMap;
        uniform sampler2D uSandMap;
        uniform sampler2D uSandNormalMap;
        uniform sampler2D uSandRoughnessMap;
        uniform sampler2D uTrailTex;
        uniform vec2 uTrailOrigin;
        uniform float uTrailSpan;
        uniform sampler2D uEffectTex;
        uniform vec2 uEffectOrigin;
        uniform float uEffectSpan;
        varying vec3 vTerrainWorldPos;
        varying vec3 vTerrainWorldNormal;
        varying vec4 vBiomeData;

        float hash21T(vec2 p) {
          p = fract(p * vec2(123.34, 456.21));
          p += dot(p, p + 45.32);
          return fract(p.x * p.y);
        }
        float noise2T(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = hash21T(i);
          float b = hash21T(i + vec2(1.0, 0.0));
          float c = hash21T(i + vec2(0.0, 1.0));
          float d = hash21T(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float macroNoise = noise2T(vTerrainWorldPos.xz * 0.065) * 0.58 + noise2T(vTerrainWorldPos.xz * 0.24) * 0.28 + noise2T(vTerrainWorldPos.xz * 1.15) * 0.14;
        diffuseColor.rgb *= (0.84 + macroNoise * 0.32);
        float meadowMask = clamp(1.0 - vBiomeData.x - vBiomeData.y - vBiomeData.z - vBiomeData.w, 0.0, 1.0);
        if (meadowMask > 0.03) {
          vec3 meadowTex = texture2D(uMeadowMap, vTerrainWorldPos.xz * 0.16).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, meadowTex, meadowMask * 0.78);
        }

        // Stratified cliff banding + triplanar rock projection on steep slopes (prevents vertical UV stretching)
        float slopeAmt = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
        if (slopeAmt > 0.24) {
          vec3 triW = pow(abs(vTerrainWorldNormal), vec3(4.0));
          triW /= max(0.001, triW.x + triW.y + triW.z);
          float cliffX = noise2T(vTerrainWorldPos.zy * 0.42) * 0.65 + noise2T(vTerrainWorldPos.zy * 1.45) * 0.35;
          float cliffZ = noise2T(vTerrainWorldPos.xy * 0.42) * 0.65 + noise2T(vTerrainWorldPos.xy * 1.45) * 0.35;
          float cliffTex = cliffX * triW.x + macroNoise * triW.y + cliffZ * triW.z;
          float strata = sin(vTerrainWorldPos.y * 2.8 + cliffTex * 4.2) * 0.5 + 0.5;
          float cliffTone = 0.72 + strata * 0.30 + cliffTex * 0.16;
          diffuseColor.rgb *= mix(1.0, cliffTone, smoothstep(0.24, 0.56, slopeAmt));
        }

        // Seasonal biome color evolution (Spring bloom, Autumn ochre, Winter snow mantle)
        float seaSpring = uSeasonWeights.x;
        float seaAutumn = uSeasonWeights.z;
        float seaWinter = uSeasonWeights.w;
        float temperateMask = (1.0 - smoothstep(0.32, 0.56, vBiomeData.x)) * (1.0 - smoothstep(0.38, 0.62, vBiomeData.z)) * smoothstep(uWaterLevel + 0.9, uWaterLevel + 3.2, vTerrainWorldPos.y) * (1.0 - smoothstep(0.28, 0.52, slopeAmt));
        if (seaSpring > 0.01) {
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.95, 1.14, 0.92), seaSpring * temperateMask * 0.65);
        }
        if (seaAutumn > 0.01) {
          vec3 autumnSoil = mix(vec3(0.46, 0.30, 0.14), vec3(0.58, 0.38, 0.16), macroNoise);
          diffuseColor.rgb = mix(diffuseColor.rgb, autumnSoil, seaAutumn * temperateMask * 0.56);
        }
        float seasonSnowLine = mix(40.0, 3.2, seaWinter) - seaAutumn * 5.0 + seaSpring * 4.0;
        float winterBlanket = seaWinter * smoothstep(seasonSnowLine - 1.5, seasonSnowLine + 5.0, vTerrainWorldPos.y) * (1.0 - smoothstep(0.36, 0.62, slopeAmt)) * (1.0 - smoothstep(0.38, 0.65, vBiomeData.x));
        if (winterBlanket > 0.01) {
          vec3 winterSnowCol = vec3(0.84, 0.89, 0.95) * (0.92 + macroNoise * 0.12);
          diffuseColor.rgb = mix(diffuseColor.rgb, winterSnowCol, clamp(winterBlanket * 0.90, 0.0, 0.94));
        }

        // Sand wind-ripple grain & 02_snow_terrain_tile PBR snow drift surface
        bool isSnowSurface = (vTerrainWorldPos.y > seasonSnowLine || vBiomeData.z > 0.45 || winterBlanket > 0.35) && slopeAmt < 0.48;
        if (isSnowSurface && uHasSnowMap > 0.5) {
          float snowTileBlend = clamp(
            max(max(winterBlanket, smoothstep(0.40, 0.72, vBiomeData.z)), smoothstep(seasonSnowLine - 1.0, seasonSnowLine + 5.0, vTerrainWorldPos.y)),
            0.0,
            0.92
          ) * (1.0 - smoothstep(0.34, 0.52, slopeAmt));
          vec3 snowTileTex = texture2D(uSnowMap, vTerrainWorldPos.xz * 0.16).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, snowTileTex * vec3(0.95, 0.98, 1.03), snowTileBlend * 0.74);
        }
        bool isSandSurface = vTerrainWorldPos.y >= uWaterLevel - 0.15 && vTerrainWorldPos.y < uWaterLevel + 1.85 && vBiomeData.x < 0.42 && winterBlanket < 0.3;
        if (isSandSurface) {
          vec3 sandTex = texture2D(uSandMap, vTerrainWorldPos.xz * 0.16).rgb;
          diffuseColor.rgb = mix(diffuseColor.rgb, sandTex * vec3(1.06, 1.02, 0.94), 0.82);
          float ripple = sin(vTerrainWorldPos.x * 4.5 + vTerrainWorldPos.z * 1.8 + macroNoise * 2.5) * 0.5 + 0.5;
          diffuseColor.rgb *= (0.92 + ripple * 0.14);
        }

        // Persistent footprints & trampled mini-paths on grass, beach sand, and snowfields
        vec2 tUv = (vTerrainWorldPos.xz - uTrailOrigin) / uTrailSpan;
        float tBounds = step(0.01, tUv.x) * step(tUv.x, 0.99) * step(0.01, tUv.y) * step(tUv.y, 0.99);
        float tSample = texture2D(uTrailTex, clamp(tUv, 0.0, 1.0)).r * tBounds;

        if (tSample > 0.04 && vTerrainWorldPos.y > uWaterLevel - 0.15 && slopeAmt < 0.48) {
          if (isSnowSurface) {
            float snowStep = smoothstep(0.14, 0.65, tSample);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.60, 0.71, 0.87), snowStep * 0.64);
          } else if (isSandSurface) {
            float sandStep = smoothstep(0.14, 0.65, tSample);
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.64, 0.56, 0.44), sandStep * 0.58);
          } else {
            diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.66, 0.58, 0.47), tSample * 0.58);
          }
        }

        // Elemental surface decals: scorch (R), frost nova ice (G), crater magma (B)
        vec2 eUv = (vTerrainWorldPos.xz - uEffectOrigin) / uEffectSpan;
        float eBounds = step(0.01, eUv.x) * step(eUv.x, 0.99) * step(0.01, eUv.y) * step(eUv.y, 0.99);
        vec3 eff = texture2D(uEffectTex, clamp(eUv, 0.0, 1.0)).rgb * eBounds;
        if (eff.r > 0.02) {
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.09, 0.08, 0.08), clamp(eff.r * 0.88, 0.0, 0.88));
        }
        if (eff.g > 0.02) {
          float iceCrystal = noise2T(vTerrainWorldPos.xz * 2.2);
          vec3 iceCol = mix(vec3(0.62, 0.84, 0.96), vec3(0.92, 0.97, 1.0), iceCrystal);
          diffuseColor.rgb = mix(diffuseColor.rgb, iceCol, clamp(eff.g * 0.82, 0.0, 0.85));
        }

        // Wet shoreline darkening outside volcanic lava basins
        float volcanicW = vBiomeData.x;
        if (volcanicW < 0.42) {
          float wetBand = 1.0 - smoothstep(uWaterLevel - 0.3, uWaterLevel + 1.05, vTerrainWorldPos.y);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.54, wetBand * 0.78);
        }

        // Underwater seafloor caustic shimmer
        if (vTerrainWorldPos.y < uWaterLevel - 0.2 && volcanicW < 0.42) {
          float uwDepth = clamp((uWaterLevel - vTerrainWorldPos.y) / 14.0, 0.0, 1.0);
          float uwCaus = noise2T(vTerrainWorldPos.xz * 0.55 + vec2(uTime * 0.45, -uTime * 0.35));
          float uwRing = smoothstep(0.58, 0.88, uwCaus) * (1.0 - uwDepth * 0.75);
          diffuseColor.rgb += vec3(0.12, 0.34, 0.38) * uwRing;
        }

        // Rain & thunderstorm global surface moisture + puddles
        float puddleNoise = noise2T(vTerrainWorldPos.xz * 0.14 + 3.7);
        float puddleMask = smoothstep(0.56, 0.78, puddleNoise) * (1.0 - smoothstep(0.06, 0.24, slopeAmt)) * uWetness * (1.0 - volcanicW);
        if (uWetness > 0.01 && vTerrainWorldPos.y > uWaterLevel + 0.1) {
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.64, uWetness * 0.62 * (1.0 - volcanicW));
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 0.78 + vec3(0.04, 0.06, 0.09), puddleMask * 0.65);
        }

        // Volcanic molten magma crust & snow glint
        float lavaMask = max(
          smoothstep(0.40, 0.55, volcanicW) * (1.0 - smoothstep(uWaterLevel - 0.1, uWaterLevel + 0.42, vTerrainWorldPos.y)),
          eff.b * (1.0 - smoothstep(uWaterLevel - 0.1, uWaterLevel + 0.65, vTerrainWorldPos.y))
        );
        if (lavaMask > 0.01) {
          float flow = noise2T(vTerrainWorldPos.xz * 0.42 + vec2(uTime * 0.12, -uTime * 0.09));
          float cracks = smoothstep(0.45, 0.68, flow);
          vec3 crust = vec3(0.09, 0.06, 0.06);
          vec3 molten = vec3(1.0, 0.42, 0.06);
          diffuseColor.rgb = mix(diffuseColor.rgb, mix(molten, crust, cracks), lavaMask);
        } else if (isSnowSurface || eff.g > 0.2) {
          float snowZone = max(max(smoothstep(40.0, 48.0, vTerrainWorldPos.y), smoothstep(0.45, 0.72, vBiomeData.z)), eff.g);
          float glint = pow(max(1e-4, hash21T(floor(vTerrainWorldPos.xz * 5.0))), 18.0);
          diffuseColor.rgb += vec3(0.28, 0.34, 0.42) * glint * snowZone;
        }`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float nMeadowMask = clamp(1.0 - vBiomeData.x - vBiomeData.y - vBiomeData.z - vBiomeData.w, 0.0, 1.0);
        if (nMeadowMask > 0.03) {
          vec3 meadowN = texture2D(uMeadowNormalMap, vTerrainWorldPos.xz * 0.16).xyz * 2.0 - 1.0;
          normal = normalize(normal + vec3(meadowN.x, 0.0, meadowN.y) * (nMeadowMask * 0.24));
        }
        float nShore = (vTerrainWorldPos.y >= uWaterLevel - 0.15 && vTerrainWorldPos.y < uWaterLevel + 1.85 && vBiomeData.x < 0.42) ? 1.0 : 0.0;
        if (nShore > 0.5) {
          vec3 sandN = texture2D(uSandNormalMap, vTerrainWorldPos.xz * 0.16).xyz * 2.0 - 1.0;
          normal = normalize(normal + vec3(sandN.x, 0.0, sandN.y) * 0.22);
        }
        if (uHasSnowMap > 0.5) {
          float nSlope = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
          float nSeaSnowLine = mix(40.0, 3.2, uSeasonWeights.w) - uSeasonWeights.z * 5.0 + uSeasonWeights.x * 4.0;
          float nWinter = uSeasonWeights.w * smoothstep(nSeaSnowLine - 1.5, nSeaSnowLine + 5.0, vTerrainWorldPos.y) * (1.0 - smoothstep(0.36, 0.62, nSlope)) * (1.0 - smoothstep(0.38, 0.65, vBiomeData.x));
          float nSnowMask = clamp(max(max(nWinter, smoothstep(0.42, 0.72, vBiomeData.z)), smoothstep(nSeaSnowLine - 1.0, nSeaSnowLine + 5.0, vTerrainWorldPos.y)), 0.0, 0.85) * (1.0 - smoothstep(0.32, 0.52, nSlope));
          if (nSnowMask > 0.05) {
            vec3 snN = texture2D(uSnowNormalMap, vTerrainWorldPos.xz * 0.16).xyz * 2.0 - 1.0;
            normal = normalize(normal + vec3(snN.x, snN.y, 0.0) * (nSnowMask * 0.28));
          }
        }`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        float rMeadowMask = clamp(1.0 - vBiomeData.x - vBiomeData.y - vBiomeData.z - vBiomeData.w, 0.0, 1.0);
        roughnessFactor = mix(roughnessFactor, texture2D(uMeadowRoughnessMap, vTerrainWorldPos.xz * 0.16).r, rMeadowMask * 0.78);
        float rShoreMask = vTerrainWorldPos.y >= uWaterLevel - 0.15 && vTerrainWorldPos.y < uWaterLevel + 1.85 && vBiomeData.x < 0.42 ? 1.0 : 0.0;
        roughnessFactor = mix(roughnessFactor, texture2D(uSandRoughnessMap, vTerrainWorldPos.xz * 0.16).r, rShoreMask * 0.82);
        float wetRough = 1.0 - smoothstep(uWaterLevel - 0.2, uWaterLevel + 0.95, vTerrainWorldPos.y);
        roughnessFactor = mix(roughnessFactor, 0.16, wetRough * 0.85 * (1.0 - vBiomeData.x));
        vec2 rEUv = (vTerrainWorldPos.xz - uEffectOrigin) / uEffectSpan;
        float rEBounds = step(0.01, rEUv.x) * step(rEUv.x, 0.99) * step(0.01, rEUv.y) * step(rEUv.y, 0.99);
        float rFrost = texture2D(uEffectTex, clamp(rEUv, 0.0, 1.0)).g * rEBounds;
        if (rFrost > 0.04) {
          roughnessFactor = mix(roughnessFactor, 0.12, clamp(rFrost, 0.0, 0.92));
        }
        if (uWetness > 0.01 && vTerrainWorldPos.y > uWaterLevel + 0.1) {
          float rSlope = 1.0 - clamp(vTerrainWorldNormal.y, 0.0, 1.0);
          float rPuddle = smoothstep(0.56, 0.78, noise2T(vTerrainWorldPos.xz * 0.14 + 3.7)) * (1.0 - smoothstep(0.06, 0.24, rSlope)) * uWetness * (1.0 - vBiomeData.x);
          roughnessFactor = mix(roughnessFactor, 0.24, uWetness * 0.72 * (1.0 - vBiomeData.x));
          roughnessFactor = mix(roughnessFactor, 0.05, rPuddle);
        }`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
        vec2 emUv = (vTerrainWorldPos.xz - uEffectOrigin) / uEffectSpan;
        float emBounds = step(0.01, emUv.x) * step(emUv.x, 0.99) * step(0.01, emUv.y) * step(emUv.y, 0.99);
        vec3 emEff = texture2D(uEffectTex, clamp(emUv, 0.0, 1.0)).rgb * emBounds;
        float volcLava = max(
          smoothstep(0.40, 0.55, vBiomeData.x) * (1.0 - smoothstep(uWaterLevel - 0.1, uWaterLevel + 0.42, vTerrainWorldPos.y)),
          emEff.b * (1.0 - smoothstep(uWaterLevel - 0.1, uWaterLevel + 0.65, vTerrainWorldPos.y))
        );
        if (volcLava > 0.01) {
          float flowE = noise2T(vTerrainWorldPos.xz * 0.42 + vec2(uTime * 0.12, -uTime * 0.09));
          float glowE = (1.0 - smoothstep(0.36, 0.64, flowE)) * (0.85 + 0.15 * sin(uTime * 2.4 + vTerrainWorldPos.x));
          totalEmissiveRadiance += vec3(2.1, 0.58, 0.08) * glowE * volcLava;
        }
        if (emEff.b > 0.05 && volcLava < 0.05) {
          totalEmissiveRadiance += vec3(1.1, 0.28, 0.03) * emEff.b * 0.45;
        }
        if (vBiomeData.y > 0.45) {
          float vein = pow(max(1e-4, noise2T(vTerrainWorldPos.xz * 0.35 + uTime * 0.04)), 4.0);
          totalEmissiveRadiance += vec3(0.08, 0.42, 0.46) * vein * smoothstep(0.45, 0.85, vBiomeData.y);
        }`,
      );
    };

    // 2. Organic Flared Root-Buttress Pine Trunk with 1024px Furrowed Bark + Roughness
    const trunkProfile = [
      new THREE.Vector2(0.46, 0.0),
      new THREE.Vector2(0.32, 0.45),
      new THREE.Vector2(0.24, 1.35),
      new THREE.Vector2(0.19, 2.55),
      new THREE.Vector2(0.14, 3.65),
      new THREE.Vector2(0.08, 4.65),
    ];
    this.trunkGeo = new THREE.LatheGeometry(trunkProfile, 12);
    const tPos = this.trunkGeo.attributes.position;
    for (let i = 0; i < tPos.count; i++) {
      const vx = tPos.getX(i);
      const vy = tPos.getY(i);
      const vz = tPos.getZ(i);
      const angle = Math.atan2(vz, vx);
      const rootFlare = vy < 0.75 ? 1.0 + 0.18 * Math.cos(angle * 4.0) * (1.0 - vy / 0.75) : 1.0;
      const sway = Math.sin(vy * 0.85) * 0.04;
      tPos.setXYZ(i, vx * rootFlare + sway, vy, vz * rootFlare + sway * 0.5);
    }
    this.trunkGeo.computeVertexNormals();
    this.trunkMat = new THREE.MeshStandardMaterial({
      map: textures.bark,
      normalMap: textures.barkNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: textures.barkRoughness,
      color: 0x7c604c,
      roughness: 0.94,
      metalness: 0.02,
    });

    // 3. Textured Pine/Autumn Needle Bough Canopy + Deciduous Broadleaf Canopy + Biome Spires with Seasonal Shaders
    this.foliageGeo = this.buildCompositePineCanopy();
    this.foliageMat = new THREE.MeshStandardMaterial({
      map: textures.pineNeedles,
      normalMap: textures.pineNeedlesNormal,
      normalScale: new THREE.Vector2(1.25, 1.25),
      alphaTest: 0.34,
      side: THREE.DoubleSide,
      color: 0xffffff,
      roughness: 0.78,
      metalness: 0.02,
    });
    this.foliageMat.customProgramCacheKey = () => 'eldoria-foliage-v4';
    this.foliageMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uWindStrength = this.uWindStrength;
      shader.uniforms.uSeasonWeights = this.uSeasonWeights;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        varying vec3 vCanopyLocalNorm;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCanopyLocalNorm = normalize(objectNormal);
        vec3 instOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          instOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float canopyHeightFactor = smoothstep(2.0, 9.2, position.y);
        float gust = sin(uTime * 1.85 + instOrigin.x * 0.14 + instOrigin.z * 0.11)
                   + 0.45 * cos(uTime * 3.1 - instOrigin.z * 0.22);
        transformed.x += gust * 0.18 * canopyHeightFactor * uWindStrength;
        transformed.z += gust * 0.10 * canopyHeightFactor * uWindStrength;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform vec4 uSeasonWeights;
        varying vec3 vCanopyLocalNorm;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.06, 1.15, 0.92), uSeasonWeights.x * 0.55);
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.25, 0.84, 0.45), uSeasonWeights.z * 0.65);
        float snowCap = smoothstep(0.18, 0.68, vCanopyLocalNorm.y) * uSeasonWeights.w;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.91, 0.96), snowCap * 0.85);`,
      );
    };

    this.deciduousGeo = this.buildDeciduousCanopyGeo();
    this.deciduousMat = new THREE.MeshStandardMaterial({
      map: textures.grassBlade,
      normalMap: textures.grassBladeNormal,
      normalScale: new THREE.Vector2(1.1, 1.1),
      color: 0xffffff,
      roughness: 0.74,
      metalness: 0.02,
    });
    this.deciduousMat.customProgramCacheKey = () => 'eldoria-deciduous-v1';
    this.deciduousMat.onBeforeCompile = this.foliageMat.onBeforeCompile;

    this.spireGeo = this.buildBiomeSpireGeo();
    this.spireMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      normalScale: new THREE.Vector2(1.6, 1.6),
      roughnessMap: textures.rockRoughness,
      color: 0xffffff,
      roughness: 0.66,
      metalness: 0.24,
    });

    // 4. Ultra-Detailed 7-Blade Grass Tuft with 1024px Midrib/Dew PBR + Backlit Translucency + Trample + Scorch/Frost
    this.grassGeo = this.buildGrassTuftGeo();
    this.grassMat = new THREE.MeshStandardMaterial({
      map: textures.grassBlade,
      normalMap: textures.grassBladeNormal,
      normalScale: new THREE.Vector2(1.5, 1.5),
      roughnessMap: textures.grassBladeRoughness,
      alphaTest: 0.32,
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.grassMat.customProgramCacheKey = () => 'eldoria-grass-trample-v4';
    this.grassMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uWindStrength = this.uWindStrength;
      shader.uniforms.uSunDir = this.uSunDir;
      shader.uniforms.uSeasonWeights = this.uSeasonWeights;
      shader.uniforms.uTrailTex = { value: this.trampleTrail.texture };
      shader.uniforms.uTrailOrigin = this.trampleTrail.uOrigin;
      shader.uniforms.uTrailSpan = this.trampleTrail.uSpan;
      shader.uniforms.uEffectTex = { value: this.surfaceEffects.texture };
      shader.uniforms.uEffectOrigin = this.surfaceEffects.uOrigin;
      shader.uniforms.uEffectSpan = this.surfaceEffects.uSpan;
      shader.uniforms.uTouchPos = this.uTouchPos;
      shader.uniforms.uTouchRadius = this.uTouchRadius;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;
        uniform sampler2D uTrailTex;
        uniform vec2 uTrailOrigin;
        uniform float uTrailSpan;
        uniform sampler2D uEffectTex;
        uniform vec2 uEffectOrigin;
        uniform float uEffectSpan;
        uniform vec3 uTouchPos;
        uniform float uTouchRadius;
        varying float vGrassHeight;
        varying float vTrample;
        varying vec2 vGrassEff;
        varying vec3 vGrassWorldPos;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        float bladeH = clamp(position.y / 1.20, 0.0, 1.0);
        vGrassHeight = bladeH;

        vec3 instCenter = vec3(0.0);
        #ifdef USE_INSTANCING
          instCenter = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #else
          instCenter = position;
        #endif

        vec2 trailUv = (instCenter.xz - uTrailOrigin) / uTrailSpan;
        float inTrailBounds = step(0.01, trailUv.x) * step(trailUv.x, 0.99)
                            * step(0.01, trailUv.y) * step(trailUv.y, 0.99);
        vec4 trampleSample = texture2D(uTrailTex, clamp(trailUv, 0.0, 1.0));
        float trample = trampleSample.r * inTrailBounds;
        vec2 trampleDir = trampleSample.gb * 2.0 - 1.0;
        vTrample = trample;

        vec2 effUv = (instCenter.xz - uEffectOrigin) / uEffectSpan;
        float inEffBounds = step(0.01, effUv.x) * step(effUv.x, 0.99)
                          * step(0.01, effUv.y) * step(effUv.y, 0.99);
        vec2 effSample = texture2D(uEffectTex, clamp(effUv, 0.0, 1.0)).rg * inEffBounds;
        vGrassEff = effSample;

        // Permanently flatten & shrink trampled or scorched grass
        float flattenAmt = max(trample, effSample.r * 0.72);
        transformed.y *= mix(1.0, 0.22, flattenAmt);
        transformed.xz += trampleDir * trample * bladeH * 0.44;

        // Live touch rustle & parting around player or low dragon
        vec2 diffTouch = instCenter.xz - uTouchPos.xz;
        float touchDist = length(diffTouch);
        float heightGate = smoothstep(5.5, 0.2, abs(instCenter.y - uTouchPos.y));
        float touchFactor = smoothstep(uTouchRadius, 0.25, touchDist) * heightGate;
        vec2 pushOut = touchDist > 0.001 ? diffTouch / touchDist : vec2(1.0, 0.0);
        float rustleTremor = sin(uTime * 15.0 + instCenter.x * 5.2 + instCenter.z * 4.7) * 0.11 * touchFactor;
        transformed.xz += (pushOut * touchFactor * 0.32 + rustleTremor) * bladeH;

        // Natural wind gust wave
        float windWave = sin(uTime * 2.4 + instCenter.x * 0.22 + instCenter.z * 0.17)
                       + 0.5 * sin(uTime * 4.3 + instCenter.x * 0.55 - instCenter.z * 0.42);
        float bend = bladeH * bladeH * 0.36 * uWindStrength * mix(1.0, 0.22, flattenAmt);
        transformed.x += windWave * bend;
        transformed.z += windWave * bend * 0.55;
        vGrassWorldPos = instCenter + transformed;`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform vec3 uSunDir;
        uniform vec4 uSeasonWeights;
        varying float vGrassHeight;
        varying float vTrample;
        varying vec2 vGrassEff;
        varying vec3 vGrassWorldPos;`,
      );
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 rootShade = diffuseColor.rgb * 0.36;
        vec3 tipTint = diffuseColor.rgb * vec3(1.26, 1.32, 0.90);
        vec3 bladeCol = mix(rootShade, tipTint, smoothstep(0.0, 1.0, vGrassHeight));

        // Seasonal grass shifts
        bladeCol = mix(bladeCol, bladeCol * vec3(0.95, 1.18, 0.88), uSeasonWeights.x * 0.6);
        bladeCol = mix(bladeCol, bladeCol * vec3(1.32, 0.86, 0.46), uSeasonWeights.z * 0.72);
        bladeCol = mix(bladeCol, vec3(0.74, 0.83, 0.92), uSeasonWeights.w * (0.35 + vGrassHeight * 0.52));

        // Subsurface sunlit leaf translucency
        vec3 gViewDir = normalize(cameraPosition - vGrassWorldPos);
        float backlit = pow(max(1e-4, dot(-gViewDir, normalize(uSunDir))), 3.5) * vGrassHeight;
        bladeCol += vec3(0.28, 0.38, 0.10) * backlit * 0.55 * (1.0 - uSeasonWeights.w * 0.75);

        // Trampled path, scorch char, and frost-coated tips
        vec3 trampledTone = bladeCol * vec3(0.76, 0.72, 0.58);
        bladeCol = mix(bladeCol, trampledTone, vTrample * 0.7);
        bladeCol = mix(bladeCol, vec3(0.08, 0.07, 0.06), clamp(vGrassEff.r * 0.9, 0.0, 0.9));
        bladeCol = mix(bladeCol, vec3(0.78, 0.92, 1.0), clamp(vGrassEff.g * vGrassHeight, 0.0, 0.88));
        diffuseColor.rgb = bladeCol;`,
      );
    };

    // 4b. Swaying Wildflowers, Forest Ferns & River Pebbles
    this.flowerGeo = this.buildWildflowerGeo();
    this.flowerMat = new THREE.MeshStandardMaterial({
      normalMap: textures.grassBladeNormal,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: textures.grassBladeRoughness,
      color: 0xffffff,
      roughness: 0.55,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.flowerMat.customProgramCacheKey = () => 'eldoria-flower-v2';
    this.flowerMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uWindStrength = this.uWindStrength;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform float uWindStrength;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 fOrig = vec3(0.0);
        #ifdef USE_INSTANCING
          fOrig = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float fh = clamp(position.y / 0.58, 0.0, 1.0);
        float fw = sin(uTime * 2.8 + fOrig.x * 0.3 + fOrig.z * 0.25) * 0.14 * fh * uWindStrength;
        transformed.x += fw;
        transformed.z += fw * 0.6;`,
      );
    };

    this.fernGeo = this.buildFernClusterGeo();
    this.fernMat = new THREE.MeshStandardMaterial({
      map: textures.pineNeedles,
      normalMap: textures.pineNeedlesNormal,
      alphaTest: 0.32,
      color: 0xffffff,
      roughness: 0.68,
      side: THREE.DoubleSide,
    });

    this.pebbleGeo = new THREE.IcosahedronGeometry(0.24, 1);
    this.pebbleGeo.scale(1.2, 0.58, 0.95);
    this.pebbleMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      roughnessMap: textures.rockRoughness,
      color: 0xffffff,
      roughness: 0.72,
      metalness: 0.06,
    });

    // 5. High-Detail Stratified Granite / Basalt Boulder (1024px Rock PBR)
    this.rockGeo = new THREE.IcosahedronGeometry(1.15, 2);
    const rPos = this.rockGeo.attributes.position;
    for (let i = 0; i < rPos.count; i++) {
      const vx = rPos.getX(i);
      const vy = rPos.getY(i);
      const vz = rPos.getZ(i);
      const n =
        0.80 +
        0.24 * Math.sin(vx * 2.8 + vy * 2.2 + vz * 3.7) +
        0.12 * Math.cos(vx * 5.6 - vz * 4.9);
      rPos.setXYZ(i, vx * n, vy * n * 0.76, vz * n);
    }
    this.rockGeo.computeVertexNormals();
    this.rockMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      normalScale: new THREE.Vector2(1.4, 1.4),
      roughnessMap: textures.rockRoughness,
      color: 0xffffff,
      roughness: 0.88,
      metalness: 0.08,
    });

    // 6. Arcane Crystal & Healing Life Crystal
    this.crystalGeo = new THREE.OctahedronGeometry(0.55, 0);
    this.crystalGeo.scale(0.65, 1.85, 0.65);
    this.crystalGeo.translate(0, 0.9, 0);
    this.crystalMat = new THREE.MeshStandardMaterial({
      color: 0x6ee7e0,
      emissive: 0x269490,
      emissiveIntensity: 1.45,
      roughness: 0.14,
      metalness: 0.25,
    });

    this.healCrystalGeo = new THREE.OctahedronGeometry(0.65, 0);
    this.healCrystalGeo.scale(0.68, 1.75, 0.68);
    this.healCrystalMat = new THREE.MeshStandardMaterial({
      color: 0x6ee7b7,
      emissive: 0x10b981,
      emissiveIntensity: 1.9,
      roughness: 0.12,
      metalness: 0.2,
    });

    // Ancient Rune of Power (collectible progression relic)
    this.runeCoreGeo = new THREE.OctahedronGeometry(0.62, 0);
    this.runeCoreGeo.scale(0.75, 1.45, 0.75);
    this.runeRingGeo = new THREE.TorusGeometry(1.1, 0.09, 8, 24);
    this.runeMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.3,
      roughness: 0.14,
      metalness: 0.65,
    });
    this.runeRingMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.65,
      roughness: 0.2,
      metalness: 0.75,
    });

    this.islandCapMat = new THREE.MeshStandardMaterial({
      map: textures.terrainDetail,
      normalMap: textures.terrainNormal,
      normalScale: new THREE.Vector2(1.2, 1.2),
      roughnessMap: textures.terrainRoughness,
      color: 0x5c8a56,
      roughness: 0.88,
      metalness: 0.04,
    });

    // Underwater swaying kelp & reef coral
    this.kelpGeo = this.buildKelpBladeGeo();
    this.kelpMat = new THREE.MeshStandardMaterial({
      normalMap: textures.grassBladeNormal,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: textures.grassBladeRoughness,
      color: 0xffffff,
      roughness: 0.62,
      metalness: 0.02,
      side: THREE.DoubleSide,
    });
    this.kelpMat.customProgramCacheKey = () => 'eldoria-kelp-v1';
    this.kelpMat.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;`,
      );
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 kOrigin = vec3(0.0);
        #ifdef USE_INSTANCING
          kOrigin = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
        #endif
        float kh = clamp(position.y / 3.4, 0.0, 1.0);
        float sway = sin(uTime * 1.9 + kOrigin.x * 0.25 + kOrigin.z * 0.22 + kh * 3.0) * 0.42 * kh;
        float swayZ = cos(uTime * 1.45 - kOrigin.z * 0.3 + kh * 2.5) * 0.28 * kh;
        transformed.x += sway;
        transformed.z += swayZ;`,
      );
    };

    this.coralGeo = this.buildCoralClusterGeo();
    this.coralMat = new THREE.MeshStandardMaterial({
      normalMap: textures.rockNormal,
      normalScale: new THREE.Vector2(1.15, 1.15),
      roughnessMap: textures.rockRoughness,
      color: 0xffffff,
      roughness: 0.52,
      metalness: 0.08,
      emissive: 0x0b2630,
      emissiveIntensity: 0.55,
      flatShading: true,
    });

    this.stonePillarMat = new THREE.MeshStandardMaterial({
      map: textures.runeStone,
      normalMap: textures.runeStoneNormal,
      normalScale: new THREE.Vector2(1.45, 1.45),
      roughnessMap: textures.runeStoneRoughness,
      color: 0x878f9b,
      roughness: 0.82,
      metalness: 0.14,
    });

    // 7. Realistic Reflective + Rain-Rippled + Shoreline-Foam Gerstner Water Shader (128x128 Nyquist-matched mesh)
    const waterGeo = new THREE.PlaneGeometry(720, 720, 128, 128);
    waterGeo.rotateX(-Math.PI / 2);
    const waterPosAttr = waterGeo.attributes.position;
    const waterWaveScale = new Float32Array(waterPosAttr.count).fill(1.0);
    waterGeo.setAttribute('aWaveScale', new THREE.BufferAttribute(waterWaveScale, 1));

    this.waterMaterial = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color('#134b5f'),
      roughness: 0.05,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 0.98,
      transparent: true,
      opacity: 0.88,
      side: THREE.DoubleSide,
    });
    this.waterMaterial.customProgramCacheKey = () => 'eldoria-water-v5';

    this.waterMaterial.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = this.uTime;
      shader.uniforms.uSunDir = this.uSunDir;
      shader.uniforms.uSkyHorizon = this.uSkyHorizon;
      shader.uniforms.uDragonWakePos = this.uDragonWakePos;
      shader.uniforms.uStormFactor = this.uStormFactor;
      shader.uniforms.uWetness = this.uWetness;
      shader.uniforms.uUnderwater = this.uUnderwater;
      shader.uniforms.uLightningFlash = this.uLightningFlash;

      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>
        attribute float aWaveScale;
        uniform float uTime;
        uniform float uStormFactor;
        uniform vec3 uDragonWakePos;
        varying vec3 vWaterWorldPos;
        varying float vWaveCrest;

        vec3 gerstnerWave(vec2 pos, vec2 dir, float steepness, float wavelength, float speedScale, inout vec3 tangent, inout vec3 binormal) {
          float k = 6.2831853 / wavelength;
          float c = sqrt(9.8 / k) * speedScale;
          vec2 d = normalize(dir);
          float f = k * (dot(d, pos) - c * uTime);
          float st = steepness * (1.0 + uStormFactor * 0.85);
          float a = st / k;

          tangent += vec3(
            -d.x * d.x * (st * sin(f)),
            d.x * (st * cos(f)),
            -d.x * d.y * (st * sin(f))
          );
          binormal += vec3(
            -d.x * d.y * (st * sin(f)),
            d.y * (st * cos(f)),
            -d.y * d.y * (st * sin(f))
          );
          return vec3(
            d.x * (a * cos(f)),
            a * sin(f),
            d.y * (a * cos(f))
          );
        }`,
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
        vec4 baseWPos = modelMatrix * vec4(position, 1.0);
        vec3 gTangent = vec3(1.0, 0.0, 0.0);
        vec3 gBinormal = vec3(0.0, 0.0, 1.0);
        vec3 waveOffset = vec3(0.0);
        waveOffset += gerstnerWave(baseWPos.xz, vec2(1.0, 0.35), 0.13, 20.0, 0.65, gTangent, gBinormal);
        waveOffset += gerstnerWave(baseWPos.xz, vec2(-0.6, 0.8), 0.10, 13.5, 0.85, gTangent, gBinormal);
        waveOffset += gerstnerWave(baseWPos.xz, vec2(0.3, -0.95), 0.07, 9.5, 1.05, gTangent, gBinormal);
        waveOffset += gerstnerWave(baseWPos.xz, vec2(-0.9, -0.4), 0.05, 7.4, 1.2, gTangent, gBinormal);
        waveOffset *= aWaveScale;

        float wakeDist = length(baseWPos.xz - uDragonWakePos.xz);
        float wakeStrength = clamp(1.0 - max(0.0, uDragonWakePos.y) / 14.0, 0.0, 1.0);
        float wakeRipple = sin(wakeDist * 0.9 - uTime * 9.0) * exp(-wakeDist * 0.08) * 0.32 * wakeStrength * aWaveScale;
        waveOffset.y += wakeRipple;

        objectNormal = normalize(mix(vec3(0.0, 1.0, 0.0), cross(gBinormal, gTangent), aWaveScale));`,
      );

      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vec3 localWave = vec3(waveOffset.x * aWaveScale, waveOffset.y, waveOffset.z * aWaveScale);
        transformed += localWave;
        vWaterWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;
        vWaveCrest = clamp(waveOffset.y * 2.0, 0.0, 1.0);`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <common>',
        `#include <common>
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform vec3 uSkyHorizon;
        uniform float uStormFactor;
        uniform float uWetness;
        uniform float uUnderwater;
        uniform float uLightningFlash;
        varying vec3 vWaterWorldPos;
        varying float vWaveCrest;

        float causticPattern(vec2 uv, float t) {
          vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
          vec2 i = p;
          float c = 1.0;
          float inten = 0.005;
          for (int n = 0; n < 3; n++) {
            float time = t * (1.0 - (3.5 / float(n + 1)));
            i = p + vec2(cos(time - i.x) + sin(time + i.y), sin(time - i.y) + cos(time + i.x));
            float sx = sin(i.x + time);
            float cy = cos(i.y + time);
            vec2 denom = vec2(
              (sx >= 0.0 ? max(sx, 0.015) : min(sx, -0.015)) / inten,
              (cy >= 0.0 ? max(cy, 0.015) : min(cy, -0.015)) / inten
            );
            c += 1.0 / max(0.05, length(p / denom));
          }
          c /= 3.0;
          c = clamp(1.17 - pow(max(1e-4, c), 1.4), 0.0, 1.25);
          return clamp(pow(max(1e-4, c), 7.0), 0.0, 1.5);
        }

        float rainRingWater(vec2 p, float t) {
          vec2 cell = floor(p);
          vec2 f = fract(p) - 0.5;
          float h = fract(sin(dot(cell, vec2(127.1, 311.7))) * 43758.5453);
          float phase = fract(t * 1.45 + h * 6.283);
          float d = length(f);
          float ring = exp(-abs(d - phase * 0.45) * 32.0) * (1.0 - phase);
          return ring;
        }`,
      );

      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 viewDirW = normalize(cameraPosition - vWaterWorldPos);
        // Fine sub-meter surface micro-ripple normal for crisp specular glint without vertex aliasing
        float rpx = sin(vWaterWorldPos.x * 2.1 + uTime * 2.3) * 0.045 + cos(vWaterWorldPos.z * 3.1 - uTime * 1.8) * 0.035;
        float rpz = cos(vWaterWorldPos.z * 2.4 + uTime * 2.0) * 0.045 + sin(vWaterWorldPos.x * 2.8 + uTime * 1.6) * 0.035;
        vec3 microN = normalize(vec3(rpx * (1.0 + uStormFactor), 1.0, rpz * (1.0 + uStormFactor)));
        float ndotv = abs(dot(viewDirW, microN));
        float fresnel = pow(max(1e-4, 1.0 - clamp(ndotv, 0.0, 1.0)), 3.6);

        vec3 deepWater = vec3(0.03, 0.14, 0.22);
        vec3 shallowWater = vec3(0.11, 0.44, 0.49);
        vec3 waterCol = mix(deepWater, shallowWater, 0.32 + vWaveCrest * 0.48);

        float caus = causticPattern(vWaterWorldPos.xz * 0.035, uTime * 0.55);
        waterCol += vec3(0.16, 0.45, 0.48) * caus * 0.58;

        // Raindrop impact rings across water surface during rain & storm
        if (uWetness > 0.05 && uUnderwater < 0.5) {
          float r1 = rainRingWater(vWaterWorldPos.xz * 0.75, uTime);
          float r2 = rainRingWater(vWaterWorldPos.xz * 1.15 + 4.3, uTime * 1.2);
          waterCol += vec3(0.28, 0.36, 0.44) * (r1 + r2) * uWetness * 0.42;
        }

        // Crisp sky/sun/lightning mirror reflection
        vec3 reflDir = reflect(-viewDirW, microN);
        float sunSpec = pow(max(1e-4, dot(reflDir, normalize(uSunDir))), 96.0);
        vec3 skyRefl = uSkyHorizon * (0.85 + uLightningFlash * 1.4) + vec3(1.0, 0.9, 0.72) * sunSpec * 1.6;
        waterCol = mix(waterCol, skyRefl, fresnel * 0.78);

        float foamMask = smoothstep(0.56 - uStormFactor * 0.15, 0.95, vWaveCrest);
        waterCol = mix(waterCol, vec3(0.88, 0.94, 0.98), foamMask * (0.52 + uStormFactor * 0.35));

        if (uUnderwater > 0.5) {
          float snell = smoothstep(0.32, 0.78, ndotv);
          waterCol = mix(vec3(0.06, 0.28, 0.36), uSkyHorizon * 0.95 + vec3(0.18, 0.52, 0.56) * caus, snell);
          diffuseColor.a = mix(0.92, 0.45, snell);
        } else {
          diffuseColor.a = mix(0.80, 0.97, fresnel);
        }
        diffuseColor.rgb = waterCol;`,
      );
    };

    this.waterMesh = new THREE.Mesh(waterGeo, this.waterMaterial);
    this.waterMesh.position.y = WATER_LEVEL;
    this.waterMesh.receiveShadow = !isSoftwareGl;
    this.root.add(this.waterMesh);

    this.buildStartingSanctuary();
  }

  /**
   * Tall segmented underwater kelp frond geometry for swaying seabed forests.
   */
  private buildKelpBladeGeo(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const segs = 5;
    const totalH = 3.4;
    for (let i = 0; i < segs; i++) {
      const t0 = i / segs;
      const t1 = (i + 1) / segs;
      const y0 = t0 * totalH;
      const y1 = t1 * totalH;
      const w0 = 0.22 * (1 - t0 * 0.65);
      const w1 = 0.22 * (1 - t1 * 0.65);
      const xOff0 = Math.sin(t0 * 4.2) * 0.14;
      const xOff1 = Math.sin(t1 * 4.2) * 0.14;

      positions.push(
        xOff0 - w0, y0, 0, xOff0 + w0, y0, 0, xOff1 + w1, y1, 0,
        xOff0 - w0, y0, 0, xOff1 + w1, y1, 0, xOff1 - w1, y1, 0,
      );
      uvs.push(
        0, t0, 1, t0, 1, t1,
        0, t0, 1, t1, 0, t1,
      );
      for (let k = 0; k < 6; k++) normals.push(0, 0.2, 0.98);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  /**
   * Branching low-poly reef coral cluster geometry.
   */
  private buildCoralClusterGeo(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const branches = [
      { rx: 0, rz: 0, h: 1.05, r: 0.22, ox: 0, oz: 0 },
      { rx: 0.38, rz: 0.22, h: 0.85, r: 0.18, ox: 0.18, oz: 0.1 },
      { rx: -0.35, rz: 0.3, h: 0.78, r: 0.16, ox: -0.15, oz: 0.12 },
      { rx: 0.15, rz: -0.42, h: 0.74, r: 0.16, ox: 0.05, oz: -0.18 },
    ];
    for (const b of branches) {
      const cone = new THREE.CylinderGeometry(b.r * 1.15, b.r * 0.65, b.h, 6);
      cone.translate(0, b.h * 0.5, 0);
      cone.rotateX(b.rx);
      cone.rotateZ(b.rz);
      cone.translate(b.ox, 0, b.oz);
      const nonIdx = cone.toNonIndexed();
      const posAttr = nonIdx.attributes.position;
      const normAttr = nonIdx.attributes.normal;
      const uvAttr = nonIdx.attributes.uv;
      for (let i = 0; i < posAttr.count; i++) {
        positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
        normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
        uvs.push(uvAttr ? uvAttr.getX(i) : 0.5, uvAttr ? uvAttr.getY(i) : 0.5);
      }
      cone.dispose();
      nonIdx.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  /**
   * 7-blade curved botanical grass tuft with 3 vertical segments and UV blade mapping.
   */
  private buildGrassTuftGeo(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    const blades = [
      { angle: 0.0, ox: 0.0, oz: 0.0, arch: 0.26, h: 1.18, w: 0.09 },
      { angle: 0.95, ox: 0.09, oz: 0.05, arch: 0.28, h: 0.96, w: 0.08 },
      { angle: 1.9, ox: -0.08, oz: 0.09, arch: 0.25, h: 1.04, w: 0.082 },
      { angle: 2.85, ox: 0.05, oz: -0.1, arch: 0.24, h: 0.88, w: 0.075 },
      { angle: 3.85, ox: -0.11, oz: -0.06, arch: 0.3, h: 1.12, w: 0.085 },
      { angle: 4.8, ox: 0.12, oz: -0.04, arch: 0.22, h: 0.8, w: 0.072 },
      { angle: 5.65, ox: -0.02, oz: 0.12, arch: 0.27, h: 0.98, w: 0.078 },
    ];

    for (const b of blades) {
      const ca = Math.cos(b.angle);
      const sa = Math.sin(b.angle);
      const hw = b.w;

      const p0x = b.ox - hw * ca, p0z = b.oz - hw * sa;
      const p1x = b.ox + hw * ca, p1z = b.oz + hw * sa;

      const y1 = b.h * 0.42;
      const off1 = b.arch * 0.24;
      const p2x = b.ox - hw * 0.72 * ca - sa * off1, p2z = b.oz - hw * 0.72 * sa + ca * off1;
      const p3x = b.ox + hw * 0.72 * ca - sa * off1, p3z = b.oz + hw * 0.72 * sa + ca * off1;

      const y2 = b.h * 0.78;
      const off2 = b.arch * 0.62;
      const p4x = b.ox - hw * 0.38 * ca - sa * off2, p4z = b.oz - hw * 0.38 * sa + ca * off2;
      const p5x = b.ox + hw * 0.38 * ca - sa * off2, p5z = b.oz + hw * 0.38 * sa + ca * off2;

      const tipX = b.ox - sa * b.arch;
      const tipZ = b.oz + ca * b.arch;

      const nx = -sa;
      const nz = ca;

      positions.push(
        p0x, 0, p0z, p1x, 0, p1z, p3x, y1, p3z,
        p0x, 0, p0z, p3x, y1, p3z, p2x, y1, p2z,
        p2x, y1, p2z, p3x, y1, p3z, p5x, y2, p5z,
        p2x, y1, p2z, p5x, y2, p5z, p4x, y2, p4z,
        p4x, y2, p4z, p5x, y2, p5z, tipX, b.h, tipZ,
      );
      uvs.push(
        0, 0, 1, 0, 1, 0.42,
        0, 0, 1, 0.42, 0, 0.42,
        0, 0.42, 1, 0.42, 1, 0.78,
        0, 0.42, 1, 0.78, 0, 0.78,
        0, 0.78, 1, 0.78, 0.5, 1.0,
      );

      for (let k = 0; k < 15; k++) {
        normals.push(nx * 0.35, 0.94, nz * 0.35);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  /**
   * 4-petal wildflower bloom + slender stem geometry.
   */
  private buildWildflowerGeo(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const stemW = 0.018;
    const h = 0.44;
    positions.push(
      -stemW, 0, 0, stemW, 0, 0, stemW * 0.6, h, 0,
      -stemW, 0, 0, stemW * 0.6, h, 0, -stemW * 0.6, h, 0,
    );
    uvs.push(
      0, 0, 1, 0, 1, 0.7,
      0, 0, 1, 0.7, 0, 0.7,
    );
    for (let i = 0; i < 6; i++) normals.push(0, 0.25, 0.97);

    const petals = 5;
    for (let p = 0; p < petals; p++) {
      const a = (p / petals) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rx = -sa * 0.065;
      const rz = ca * 0.065;
      const tipX = ca * 0.16;
      const tipZ = sa * 0.16;
      positions.push(0, h, 0, tipX + rx, h + 0.05, tipZ + rz, tipX - rx, h + 0.05, tipZ - rz);
      uvs.push(0.5, 0.72, 0.1, 1.0, 0.9, 1.0);
      for (let k = 0; k < 3; k++) normals.push(ca * 0.2, 0.96, sa * 0.2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  /**
   * Arched forest fern cluster with UV-mapped textured fronds.
   */
  private buildFernClusterGeo(): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const fronds = 5;
    for (let i = 0; i < fronds; i++) {
      const a = (i / fronds) * Math.PI * 2 + 0.3;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const rx = -sa * 0.34;
      const rz = ca * 0.34;
      const midX = ca * 0.55;
      const midZ = sa * 0.55;
      const tipX = ca * 1.05;
      const tipZ = sa * 1.05;

      positions.push(
        -rx * 0.4, 0.05, -rz * 0.4, rx * 0.4, 0.05, rz * 0.4, midX + rx, 0.42, midZ + rz,
        -rx * 0.4, 0.05, -rz * 0.4, midX + rx, 0.42, midZ + rz, midX - rx, 0.42, midZ - rz,
        midX - rx, 0.42, midZ - rz, midX + rx, 0.42, midZ + rz, tipX, 0.18, tipZ,
      );
      uvs.push(
        0, 0, 1, 0, 1, 0.55,
        0, 0, 1, 0.55, 0, 0.55,
        0, 0.55, 1, 0.55, 0.5, 1,
      );
      for (let k = 0; k < 9; k++) normals.push(ca * 0.2, 0.95, sa * 0.2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return geo;
  }

  /**
   * Sculpted 5-tier evergreen conifer crown with fluted bough silhouettes, underside shadow caps,
   * and non-hollow organic volume.
   */
  private buildCompositePineCanopy(): THREE.BufferGeometry {
    const tiers = [
      { r: 2.65, h: 2.35, baseY: 2.35, rot: 0.0 },
      { r: 2.25, h: 2.25, baseY: 3.55, rot: 0.42 },
      { r: 1.82, h: 2.15, baseY: 4.75, rot: 0.88 },
      { r: 1.35, h: 1.95, baseY: 5.95, rot: 1.32 },
      { r: 0.86, h: 1.85, baseY: 7.15, rot: 1.75 },
    ];
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    const appendGeometry = (geo: THREE.BufferGeometry, uvMulX: number) => {
      const nonIdx = geo.toNonIndexed();
      const posAttr = nonIdx.attributes.position;
      const normAttr = nonIdx.attributes.normal;
      const uvAttr = nonIdx.attributes.uv;
      for (let i = 0; i < posAttr.count; i++) {
        positions.push(posAttr.getX(i), posAttr.getY(i), posAttr.getZ(i));
        normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
        uvs.push(uvAttr.getX(i) * uvMulX, uvAttr.getY(i));
      }
      nonIdx.dispose();
    };

    for (let idx = 0; idx < tiers.length; idx++) {
      const tier = tiers[idx];
      const cone = new THREE.ConeGeometry(tier.r, tier.h, 12, 3, false);
      cone.rotateY(tier.rot);
      cone.translate(0, tier.baseY + tier.h * 0.5, 0);

      const posAttr = cone.attributes.position;
      for (let i = 0; i < posAttr.count; i++) {
        const vx = posAttr.getX(i);
        const vy = posAttr.getY(i);
        const vz = posAttr.getZ(i);
        const horiz = Math.hypot(vx, vz);
        if (horiz > 0.05) {
          const ang = Math.atan2(vz, vx);
          // Bough droop and scalloped lobe silhouette so trees read lush from every angle
          const relY = THREE.MathUtils.clamp((vy - tier.baseY) / tier.h, 0, 1);
          const boughLobe = 1.0 + 0.16 * Math.sin(ang * 6.0 + idx * 1.4) + 0.07 * Math.cos(ang * 3.0);
          const droop = (1.0 - relY) * -0.18 * (horiz / tier.r);
          const flare = relY < 0.25 ? 1.06 : 1.0;
          posAttr.setXYZ(i, vx * boughLobe * flare, vy + droop, vz * boughLobe * flare);
        }
      }
      cone.computeVertexNormals();
      appendGeometry(cone, 2.2);
      cone.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    return merged;
  }

  /**
   * Subdivided concentric radial water disc for highland lakes with damped rim-tapered waves.
   */
  private buildSubdividedDiscGeo(radius: number, rings: number, segs: number): THREE.BufferGeometry {
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const waveScales: number[] = [];
    const indices: number[] = [];

    for (let r = 0; r <= rings; r++) {
      const frac = r / rings;
      const rad = frac * radius;
      const taper = frac <= 0.70 ? 1.0 : Math.max(0.0, 1.0 - (frac - 0.70) / 0.22);
      const wScale = 0.32 * taper;
      for (let s = 0; s <= segs; s++) {
        const ang = (s / segs) * Math.PI * 2;
        const x = Math.cos(ang) * rad;
        const z = Math.sin(ang) * rad;
        positions.push(x, 0, z);
        normals.push(0, 1, 0);
        uvs.push(0.5 + x * 0.5, 0.5 + z * 0.5);
        waveScales.push(wScale);
      }
    }
    const stride = segs + 1;
    for (let r = 0; r < rings; r++) {
      for (let s = 0; s < segs; s++) {
        const a = r * stride + s;
        const b = a + 1;
        const c = (r + 1) * stride + s;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setAttribute('aWaveScale', new THREE.Float32BufferAttribute(waveScales, 1));
    geo.setIndex(indices);
    return geo;
  }

  /**
   * Multi-lobed broadleaf deciduous oak/maple crown for meadow & autumn variety.
   */
  private buildDeciduousCanopyGeo(): THREE.BufferGeometry {
    const lobes = [
      { x: 0, y: 5.5, z: 0, rx: 2.35, ry: 1.85, rz: 2.35 },
      { x: 1.35, y: 4.9, z: 0.75, rx: 1.55, ry: 1.25, rz: 1.55 },
      { x: -1.35, y: 4.95, z: 0.65, rx: 1.55, ry: 1.25, rz: 1.55 },
      { x: 0.25, y: 4.85, z: -1.4, rx: 1.65, ry: 1.3, rz: 1.65 },
      { x: 0, y: 6.75, z: 0, rx: 1.45, ry: 1.2, rz: 1.45 },
    ];
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];

    for (const lobe of lobes) {
      const sph = new THREE.IcosahedronGeometry(1, 2);
      sph.scale(lobe.rx, lobe.ry, lobe.rz);
      sph.translate(lobe.x, lobe.y, lobe.z);
      const nonIdx = sph.toNonIndexed();
      const posAttr = nonIdx.attributes.position;
      const normAttr = nonIdx.attributes.normal;
      const uvAttr = nonIdx.attributes.uv;
      for (let i = 0; i < posAttr.count; i++) {
        const px = posAttr.getX(i);
        const py = posAttr.getY(i);
        const pz = posAttr.getZ(i);
        const ruff = 1 + 0.08 * Math.sin(px * 2.4 + py * 1.9 - pz * 2.1);
        positions.push(px * ruff, py, pz * ruff);
        normals.push(normAttr.getX(i), normAttr.getY(i), normAttr.getZ(i));
        uvs.push(uvAttr.getX(i) * 2.0, uvAttr.getY(i) * 2.0);
      }
      nonIdx.dispose();
      sph.dispose();
    }

    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    merged.computeVertexNormals();
    return merged;
  }

  /**
   * Faceted hexagonal geological basalt/crystal spire for volcanic & crystal biome landmarks.
   */
  private buildBiomeSpireGeo(): THREE.BufferGeometry {
    const geo = new THREE.CylinderGeometry(0.18, 1.35, 7.4, 6, 3);
    geo.translate(0, 3.6, 0);
    const pos = geo.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const lean = (py / 7.4) * 0.55;
      pos.setXYZ(i, px + lean, py, pz - lean * 0.35);
    }
    geo.computeVertexNormals();
    return geo;
  }

  private async loadTerrainTileAssets(): Promise<void> {
    const loader = new GLTFLoader();
    const loadOne = (url: string) =>
      new Promise<THREE.Mesh | null>((resolve) => {
        loader.load(
          url,
          (gltf) => {
            let found: THREE.Mesh | null = null;
            gltf.scene.traverse((obj) => {
              if (!found && (obj as THREE.Mesh).isMesh) {
                found = obj as THREE.Mesh;
              }
            });
            resolve(found);
          },
          undefined,
          (err) => {
            console.warn(`Optional terrain tile fallback (${url}):`, err);
            resolve(null);
          },
        );
      });

    const configureGlbTex = (
      tex: THREE.Texture | null | undefined,
      isColor: boolean,
      repeat = false,
    ): THREE.Texture | null => {
      if (!tex) return null;
      tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      if (repeat) {
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
      }
      tex.anisotropy = this.maxAnisotropy;
      tex.needsUpdate = true;
      this.assetDisposables.push(tex);
      return tex;
    };

    const [grassMesh, snowMesh, grassPbr, snowPbr] = await Promise.all([
      loadOne(TALL_GRASS_TILE_GLB_URL),
      loadOne(SNOW_TILE_GLB_URL),
      loadExternalPbrSet('01_tall_grass_terrain_tile', this.maxAnisotropy),
      loadExternalPbrSet('02_snow_terrain_tile', this.maxAnisotropy),
    ]);
    if (this.disposed) return;

    // 1. 01_tall_grass_terrain_tile.glb -> Slope-aligned, wind-swaying, seasonal 3D meadow turf patches
    if (grassMesh) {
      const geo = grassMesh.geometry.clone();
      geo.computeBoundingBox();
      if (geo.boundingBox) {
        const cx = (geo.boundingBox.min.x + geo.boundingBox.max.x) * 0.5;
        const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5;
        const baseShift = -geo.boundingBox.min.y * 0.58;
        geo.translate(-cx, baseShift, -cz);
      }
      geo.scale(2.25, 2.35, 2.25);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const rawMat = Array.isArray(grassMesh.material) ? grassMesh.material[0] : grassMesh.material;
      const std = rawMat as THREE.MeshStandardMaterial | undefined;
      const cMap = grassPbr.color ?? configureGlbTex(std?.map, true);
      const nMap = grassPbr.normal ?? configureGlbTex(std?.normalMap, false);
      const rMap = grassPbr.orm ?? configureGlbTex(std?.roughnessMap ?? std?.metalnessMap, false);
      for (const texture of [grassPbr.color, grassPbr.normal, grassPbr.orm]) {
        if (texture) this.assetDisposables.push(texture);
      }

      const mat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: cMap,
        normalMap: nMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: rMap,
        roughness: 0.84,
        metalness: 0.02,
        envMapIntensity: 0.52,
        side: THREE.DoubleSide,
      });
      mat.customProgramCacheKey = () => 'eldoria-tall-grass-tile-v1';
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uTime = this.uTime;
        shader.uniforms.uWindStrength = this.uWindStrength;
        shader.uniforms.uSeasonWeights = this.uSeasonWeights;
        shader.uniforms.uTrailTex = { value: this.trampleTrail.texture };
        shader.uniforms.uTrailOrigin = this.trampleTrail.uOrigin;
        shader.uniforms.uTrailSpan = this.trampleTrail.uSpan;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          `#include <common>
          uniform float uTime;
          uniform float uWindStrength;
          uniform sampler2D uTrailTex;
          uniform vec2 uTrailOrigin;
          uniform float uTrailSpan;
          varying float vTileTip;`,
        );
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float tipH = clamp(position.y / 0.52, 0.0, 1.0);
          vTileTip = tipH;
          vec3 tInst = vec3(0.0);
          #ifdef USE_INSTANCING
            tInst = vec3(instanceMatrix[3][0], instanceMatrix[3][1], instanceMatrix[3][2]);
          #endif
          vec2 tTrailUv = (tInst.xz - uTrailOrigin) / uTrailSpan;
          float inB = step(0.01, tTrailUv.x) * step(tTrailUv.x, 0.99) * step(0.01, tTrailUv.y) * step(tTrailUv.y, 0.99);
          float trample = texture2D(uTrailTex, clamp(tTrailUv, 0.0, 1.0)).r * inB;
          transformed.y *= mix(1.0, 0.35, trample);
          float gust = sin(uTime * 2.2 + tInst.x * 0.24 + tInst.z * 0.19) * 0.14 * tipH * tipH * uWindStrength * (1.0 - trample * 0.75);
          transformed.x += gust;
          transformed.z += gust * 0.6;`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <common>',
          `#include <common>
          uniform vec4 uSeasonWeights;
          varying float vTileTip;`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <color_fragment>',
          `#include <color_fragment>
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.95, 1.15, 0.88), uSeasonWeights.x * 0.55);
          diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.24, 0.86, 0.44), uSeasonWeights.z * 0.68);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.76, 0.84, 0.93), uSeasonWeights.w * (0.28 + vTileTip * 0.58));`,
        );
      };

      this.tallGrassTileGeo = geo;
      this.tallGrassTileMat = mat;
    }

    // 2. 02_snow_terrain_tile.glb -> Oriented +Y-up (+X -> +Y via rotateZ(PI/2)) + World terrain snow texture
    if (snowMesh) {
      const geo = snowMesh.geometry.clone();
      geo.rotateZ(Math.PI / 2);
      geo.computeBoundingBox();
      if (geo.boundingBox) {
        const cx = (geo.boundingBox.min.x + geo.boundingBox.max.x) * 0.5;
        const cz = (geo.boundingBox.min.z + geo.boundingBox.max.z) * 0.5;
        const baseShift = -geo.boundingBox.min.y * 0.5;
        geo.translate(-cx, baseShift, -cz);
      }
      geo.scale(2.75, 2.15, 2.75);
      geo.computeBoundingBox();
      geo.computeBoundingSphere();

      const rawMat = Array.isArray(snowMesh.material) ? snowMesh.material[0] : snowMesh.material;
      const std = rawMat as THREE.MeshStandardMaterial | undefined;
      const cMap = snowPbr.color ?? configureGlbTex(std?.map, true, true);
      const nMap = snowPbr.normal ?? configureGlbTex(std?.normalMap, false, true);
      const rMap = snowPbr.orm ?? configureGlbTex(std?.roughnessMap ?? std?.metalnessMap, false, true);
      for (const texture of [snowPbr.color, snowPbr.normal, snowPbr.orm]) {
        if (texture) this.assetDisposables.push(texture);
      }

      if (cMap) {
        this.uSnowMap.value = cMap;
        this.uHasSnowMap.value = 1.0;
      }
      if (nMap) {
        this.uSnowNormalMap.value = nMap;
      }

      const mat = new THREE.MeshStandardMaterial({
        color: 0xf4f8fc,
        map: cMap,
        normalMap: nMap,
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: rMap,
        roughness: 0.72,
        metalness: 0.04,
        envMapIntensity: 0.68,
      });
      mat.customProgramCacheKey = () => 'eldoria-snow-tile-v1';
      mat.onBeforeCompile = (shader) => {
        shader.uniforms.uSeasonWeights = this.uSeasonWeights;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <common>',
          `#include <common>
          attribute float aPermanentSnow;
          uniform vec4 uSeasonWeights;`,
        );
        shader.vertexShader = shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
          float snowVis = max(aPermanentSnow, smoothstep(0.18, 0.72, uSeasonWeights.w));
          transformed *= snowVis;`,
        );
      };

      this.snowTileGeo = geo;
      this.snowTileMat = mat;
    }
  }

  private buildStartingSanctuary(): void {
    const group = new THREE.Group();
    const centerY = terrainHeightAt(0, 0);
    group.position.set(0, centerY, 0);

    const daisGeo = new THREE.CylinderGeometry(8.2, 9.0, 0.7, 24);
    const dais = new THREE.Mesh(daisGeo, this.stonePillarMat);
    dais.position.y = 0.18;
    dais.receiveShadow = !this.isSoftwareGl;
    dais.castShadow = !this.isSoftwareGl;
    group.add(dais);

    const innerRingGeo = new THREE.RingGeometry(4.6, 5.2, 32);
    innerRingGeo.rotateX(-Math.PI / 2);
    const innerRingMat = new THREE.MeshStandardMaterial({
      color: 0x5bc0be,
      emissive: 0x2a7d7c,
      emissiveIntensity: 0.95,
      roughness: 0.3,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    innerRing.position.y = 0.55;
    group.add(innerRing);

    const monolithCount = 6;
    for (let i = 0; i < monolithCount; i++) {
      const angle = (i / monolithCount) * Math.PI * 2 + 0.52;
      const dist = 7.8;
      const mx = Math.cos(angle) * dist;
      const mz = Math.sin(angle) * dist;
      const mh = 2.6 + (i % 3) * 0.7;

      const pillarGeo = new THREE.BoxGeometry(0.95, mh, 0.72);
      const pillar = new THREE.Mesh(pillarGeo, this.stonePillarMat);
      pillar.position.set(mx, mh * 0.5 + 0.15, mz);
      pillar.rotation.y = -angle + Math.PI / 2;
      pillar.rotation.z = (i % 2 === 0 ? 1 : -1) * 0.04;
      pillar.castShadow = !this.isSoftwareGl;
      pillar.receiveShadow = !this.isSoftwareGl;
      group.add(pillar);
    }

    this.root.add(group);
  }

  public update(
    playerX: number,
    playerZ: number,
    touchPos: THREE.Vector3,
    touchRadius: number,
    elapsed: number,
    windStrength = 1.0,
    sunDir?: THREE.Vector3,
    horizonColor?: THREE.Color,
    dragonPos?: THREE.Vector3,
    wetness = 0,
    stormFactor = 0,
    underwater = false,
    lightningFlash = 0,
    inSubterranean = false,
    season: SeasonMode = 'summer',
    dt = 0.016,
  ): void {
    this.uTime.value = elapsed;
    this.uWindStrength.value = windStrength;
    this.uWetness.value = wetness;
    this.uStormFactor.value = stormFactor;
    this.uUnderwater.value = underwater && !inSubterranean ? 1 : 0;
    this.uLightningFlash.value = lightningFlash;
    this.uTouchPos.value.copy(touchPos);
    this.uTouchRadius.value = touchRadius;
    if (sunDir) this.uSunDir.value.copy(sunDir);
    if (horizonColor) this.uSkyHorizon.value.copy(horizonColor);
    if (dragonPos) this.uDragonWakePos.value.copy(dragonPos);

    this.uSeasonWeights.value.set(
      THREE.MathUtils.damp(this.uSeasonWeights.value.x, season === 'spring' ? 1 : 0, 2.2, dt),
      THREE.MathUtils.damp(this.uSeasonWeights.value.y, season === 'summer' ? 1 : 0, 2.2, dt),
      THREE.MathUtils.damp(this.uSeasonWeights.value.z, season === 'autumn' ? 1 : 0, 2.2, dt),
      THREE.MathUtils.damp(this.uSeasonWeights.value.w, season === 'winter' ? 1 : 0, 2.2, dt),
    );

    this.trampleTrail.updateWindowCenter(playerX, playerZ);
    this.surfaceEffects.updateWindowCenter(playerX, playerZ);

    this.waterMesh.visible = !inSubterranean;
    this.basinPondGroup.visible = !inSubterranean;
    this.iceFloeGroup.visible = !inSubterranean;
    for (let i = this.iceFloes.length - 1; i >= 0; i--) {
      const floe = this.iceFloes[i];
      floe.ttl -= dt;
      if (floe.ttl <= 0) {
        this.iceFloeGroup.remove(floe.mesh);
        this.iceFloes.splice(i, 1);
        continue;
      }
      const fadeScale = floe.ttl < 2.2 ? Math.max(0.1, floe.ttl / 2.2) : 1.0;
      floe.mesh.scale.set(floe.radius * fadeScale, 1, floe.radius * fadeScale);
    }
    const wx = Math.round(playerX / 16) * 16;
    const wz = Math.round(playerZ / 16) * 16;
    this.waterMesh.position.x = wx;
    this.waterMesh.position.z = wz;

    this.syncSculptedBasins();

    const cx = Math.floor(playerX / CHUNK_SIZE);
    const cz = Math.floor(playerZ / CHUNK_SIZE);

    if (cx !== this.lastCenterCx || cz !== this.lastCenterCz) {
      this.lastCenterCx = cx;
      this.lastCenterCz = cz;
      this.refreshChunks(cx, cz, false);
      this.refreshBeacons(playerX, playerZ);
    }

    // Staggered streaming: build at most 1 queued chunk OR 1 promoted near-detail layer per frame
    if (this.pendingChunkQueue.length > 0) {
      const next = this.pendingChunkQueue.shift()!;
      if (!this.chunks.has(next.key)) {
        const entry = this.buildChunk(next.cx, next.cz, next.key, next.isNearDetail);
        this.registerBuiltChunk(entry);
        this.rebuildRaycastMeshes();
      }
    } else {
      for (const entry of this.chunks.values()) {
        if (entry.isNearDetail && !entry.nearDetailsBuilt) {
          this.populateNearDetails(entry);
          break;
        }
      }
    }

    for (const beacon of this.beacons.values()) {
      beacon.crystal.rotation.y = elapsed * (beacon.activated ? 1.35 : 0.55);
      beacon.crystal.position.y = 5.2 + Math.sin(elapsed * 2.1 + beacon.site.x) * 0.32;
      beacon.ring.rotation.z = elapsed * (beacon.activated ? 0.9 : 0.25);
    }

    for (const hc of this.healingCrystals.values()) {
      const ready = elapsed >= hc.cooldownUntil;
      hc.mesh.visible = ready;
      if (ready) {
        hc.mesh.rotation.y = elapsed * 1.4;
        hc.mesh.position.y = hc.y + 1.15 + Math.sin(elapsed * 2.5 + hc.x) * 0.2;
      }
    }

    for (const rune of this.runes.values()) {
      if (rune.collected) {
        rune.group.visible = false;
        continue;
      }
      rune.group.visible = !inSubterranean;
      rune.group.position.y = rune.y + 1.45 + Math.sin(elapsed * 2.2 + rune.x * 0.1) * 0.24;
      rune.group.rotation.y = elapsed * 1.1;
      rune.ring.rotation.x = Math.PI * 0.35 + Math.sin(elapsed * 1.5) * 0.2;
      rune.ring.rotation.z = elapsed * 1.6;
      if (rune.wardDome) {
        rune.wardDome.visible = rune.guarded && !rune.unlocked;
        rune.wardDome.rotation.y = -elapsed * 0.65;
      }
    }
  }

  private syncSculptedBasins(): void {
    const basins = getSculptedWaterBasins();
    while (this.basinPondMeshes.length < basins.length) {
      const m = new THREE.Mesh(this.basinPondGeo, this.waterMaterial);
      m.receiveShadow = !this.isSoftwareGl;
      this.basinPondMeshes.push(m);
      this.basinPondGroup.add(m);
    }
    for (let i = 0; i < this.basinPondMeshes.length; i++) {
      const m = this.basinPondMeshes[i];
      if (i < basins.length) {
        const b = basins[i];
        m.visible = true;
        m.position.set(b.x, b.surfaceY, b.z);
        m.scale.set(b.radius, 1, b.radius);
      } else {
        m.visible = false;
      }
    }
  }

  private isInsideBuiltClearing(x: number, z: number, extraPad = 0): boolean {
    if (Math.hypot(x, z) < 12 + extraPad) return true;
    for (let i = 0; i < WORLD_CITIES.length; i++) {
      const c = WORLD_CITIES[i];
      if (c.tier === 'surface') {
        if (Math.hypot(x - c.x, z - c.z) < c.radius + 6 + extraPad) return true;
      } else if (c.tier === 'underground') {
        if (Math.hypot(x - c.entranceX, z - c.entranceZ) < 18 + extraPad) return true;
      }
    }
    for (let i = 0; i < WORLD_DUNGEONS.length; i++) {
      const d = WORLD_DUNGEONS[i];
      if (Math.hypot(x - d.entranceX, z - d.entranceZ) < 16 + extraPad) return true;
    }
    return false;
  }

  /**
   * Returns the walkable top Y of a nearby floating sky island if (x, z) is above/near it.
   */
  public getFloatingIslandSurfaceAt(x: number, z: number): FloatingIslandSite | null {
    for (const island of this.activeIslands) {
      const dist = Math.hypot(x - island.x, z - island.z);
      if (dist <= island.radius * 0.96) {
        return island;
      }
    }
    return null;
  }

  public tryCollectHealingCrystal(x: number, y: number, z: number, elapsed: number): boolean {
    for (const hc of this.healingCrystals.values()) {
      if (elapsed < hc.cooldownUntil) continue;
      const dist = Math.hypot(hc.x - x, hc.z - z);
      const dy = Math.abs(hc.y + 1.4 - y);
      if (dist < 4.5 && dy < 5.5) {
        hc.cooldownUntil = elapsed + 40;
        hc.mesh.visible = false;
        return true;
      }
    }
    return false;
  }

  public getActiveRunes(): Iterable<RuneVisual> {
    return this.runes.values();
  }

  public unlockRune(id: string): void {
    const r = this.runes.get(id);
    if (r) {
      r.unlocked = true;
      if (r.wardDome) r.wardDome.visible = false;
    }
  }

  public tryCollectRune(x: number, y: number, z: number): { status: 'none' | 'locked' | 'collected'; id?: string } {
    for (const rune of this.runes.values()) {
      if (rune.collected) continue;
      const dist = Math.hypot(rune.x - x, rune.z - z);
      const dy = Math.abs(rune.y + 1.4 - y);
      if (dist < 4.8 && dy < 5.5) {
        if (rune.guarded && !rune.unlocked) {
          return { status: 'locked', id: rune.id };
        }
        rune.collected = true;
        rune.group.visible = false;
        this.collectedRuneIds.add(rune.id);
        return { status: 'collected', id: rune.id };
      }
    }
    return { status: 'none' };
  }

  public forceRefreshAt(x: number, z: number): void {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    this.lastCenterCx = cx;
    this.lastCenterCz = cz;
    this.refreshChunks(cx, cz, true);
    this.refreshBeacons(x, z);
  }

  public setGraphicsQuality(quality: 'cinema' | 'standard' | 'performance'): void {
    this.shadowsEnabled = !this.isSoftwareGl && quality !== 'performance';
    this.hideMicroClutter = quality === 'performance';

    for (const entry of this.chunks.values()) {
      entry.terrainMesh.receiveShadow = this.shadowsEnabled;
      const cast = this.shadowsEnabled && entry.isNearDetail;
      for (const obj of entry.shadowCastMeshes) {
        obj.castShadow = cast;
        obj.receiveShadow = this.shadowsEnabled;
      }
      for (const im of entry.nearDetailMeshes) {
        const isMicro =
          im.geometry === this.flowerGeo ||
          im.geometry === this.fernGeo ||
          im.geometry === this.pebbleGeo ||
          im.geometry === this.tallGrassTileGeo ||
          im.geometry === this.snowTileGeo;
        im.visible = entry.isNearDetail && !(this.hideMicroClutter && isMicro);
      }
    }
  }

  private registerBuiltChunk(entry: ChunkEntry): void {
    this.chunks.set(entry.key, entry);
    for (const hc of entry.healingCrystals) {
      this.healingCrystals.set(hc.id, hc);
    }
    for (const r of entry.runes) {
      this.runes.set(r.id, r);
    }
    if (entry.island) this.activeIslands.push(entry.island);
    this.root.add(entry.group);
  }

  private rebuildRaycastMeshes(): void {
    this.raycastMeshes.length = 0;
    this.raycastMeshes.push(this.waterMesh);
    for (const entry of this.chunks.values()) {
      this.raycastMeshes.push(entry.terrainMesh);
    }
  }

  private refreshChunks(centerCx: number, centerCz: number, immediate: boolean): void {
    const radius = 2;
    const needed = new Set<string>();
    this.activeIslands.length = 0;
    this.pendingChunkQueue.length = 0;

    const toQueue: Array<{ cx: number; cz: number; key: string; isNearDetail: boolean; distSq: number }> = [];

    for (let dx = -radius; dx <= radius; dx++) {
      for (let dz = -radius; dz <= radius; dz++) {
        const cx = centerCx + dx;
        const cz = centerCz + dz;
        const key = `${cx},${cz}`;
        needed.add(key);
        const existing = this.chunks.get(key);
        const isNearDetail = Math.abs(dx) <= 1 && Math.abs(dz) <= 1;
        if (!existing) {
          if (immediate) {
            const entry = this.buildChunk(cx, cz, key, isNearDetail);
            this.registerBuiltChunk(entry);
          } else {
            toQueue.push({ cx, cz, key, isNearDetail, distSq: dx * dx + dz * dz });
          }
        } else {
          existing.isNearDetail = isNearDetail;
          if (existing.island) this.activeIslands.push(existing.island);
          if (immediate && isNearDetail && !existing.nearDetailsBuilt) {
            this.populateNearDetails(existing);
          }
          const cast = this.shadowsEnabled && isNearDetail;
          for (const obj of existing.shadowCastMeshes) {
            obj.castShadow = cast;
          }
          for (const im of existing.nearDetailMeshes) {
            const isMicro =
              im.geometry === this.flowerGeo ||
              im.geometry === this.fernGeo ||
              im.geometry === this.pebbleGeo ||
              im.geometry === this.tallGrassTileGeo ||
              im.geometry === this.snowTileGeo;
            im.visible = isNearDetail && !(this.hideMicroClutter && isMicro);
          }
        }
      }
    }

    if (toQueue.length > 0) {
      toQueue.sort((a, b) => a.distSq - b.distSq);
      for (const item of toQueue) {
        this.pendingChunkQueue.push({
          cx: item.cx,
          cz: item.cz,
          key: item.key,
          isNearDetail: item.isNearDetail,
        });
      }
    }

    for (const [key, entry] of this.chunks.entries()) {
      if (!needed.has(key)) {
        this.root.remove(entry.group);
        for (const hc of entry.healingCrystals) {
          this.healingCrystals.delete(hc.id);
        }
        for (const r of entry.runes) {
          this.runes.delete(r.id);
        }
        entry.terrainGeo.dispose();
        for (const im of entry.instancedMeshes) im.dispose();
        for (const g of entry.extraGeos) g.dispose();
        this.chunks.delete(key);
      }
    }

    this.rebuildRaycastMeshes();
  }

  private buildChunk(cx: number, cz: number, key: string, grassVisible: boolean): ChunkEntry {
    const group = new THREE.Group();
    const startX = cx * CHUNK_SIZE;
    const startZ = cz * CHUNK_SIZE;

    const geo = new THREE.PlaneGeometry(CHUNK_SIZE, CHUNK_SIZE, CHUNK_SEGMENTS, CHUNK_SEGMENTS);
    geo.rotateX(-Math.PI / 2);

    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const biomeVec4 = new Float32Array(pos.count * 4); // (volcanic, crystal, frost, autumn)

    const cSand = new THREE.Color('#b6a57c');
    const cSilt = new THREE.Color('#354846');
    const cMeadow = new THREE.Color('#3d6138');
    const cLush = new THREE.Color('#2c4d31');
    const cAutumn = new THREE.Color('#8e6426');
    const cAutumnDeep = new THREE.Color('#6b3b1e');
    const cCrystal = new THREE.Color('#235458');
    const cCrystalGlow = new THREE.Color('#2d7477');
    const cFrost = new THREE.Color('#cbd8e3');
    const cFrostRock = new THREE.Color('#5a6b7d');
    const cVolcanicAsh = new THREE.Color('#2a2629');
    const cVolcanicBasalt = new THREE.Color('#19171a');
    const cCliff = new THREE.Color('#4f535b');
    const cHighRock = new THREE.Color('#686e78');
    const cSnow = new THREE.Color('#e6edf2');

    for (let i = 0; i < pos.count; i++) {
      const lx = pos.getX(i) + CHUNK_SIZE * 0.5;
      const lz = pos.getZ(i) + CHUNK_SIZE * 0.5;
      const wx = startX + lx;
      const wz = startZ + lz;

      const bw = biomeWeightsAt(wx, wz);
      const h = terrainHeightAt(wx, wz, bw);
      pos.setXYZ(i, wx, h, wz);

      const slope = terrainSlopeAt(wx, wz, h, bw);

      biomeVec4[i * 4] = bw.volcanic;
      biomeVec4[i * 4 + 1] = bw.crystal;
      biomeVec4[i * 4 + 2] = bw.frost;
      biomeVec4[i * 4 + 3] = bw.autumn;

      // Compute biome surface base color blend
      _color.copy(cMeadow).multiplyScalar(bw.meadow);
      _cTmp.copy(cAutumn).multiplyScalar(bw.autumn);
      _color.add(_cTmp);
      _cTmp.copy(cCrystal).multiplyScalar(bw.crystal);
      _color.add(_cTmp);
      _cTmp.copy(cFrost).multiplyScalar(bw.frost);
      _color.add(_cTmp);
      _cTmp.copy(cVolcanicAsh).multiplyScalar(bw.volcanic);
      _color.add(_cTmp);

      // Elevation & slope modifiers blended cleanly
      if (h < WATER_LEVEL - 0.8 && bw.volcanic < 0.42) {
        _color.copy(cSilt);
      } else if (h < WATER_LEVEL + 1.5 && bw.volcanic < 0.42 && bw.frost < 0.48) {
        const t = Math.max(0, (h - (WATER_LEVEL - 0.8)) / 2.3);
        _color.copy(cSilt).lerp(cSand, t);
      } else if (slope > 0.46) {
        const t = Math.min(1, (slope - 0.46) / 0.25);
        const cliffTarget = bw.volcanic > 0.4 ? cVolcanicBasalt : bw.frost > 0.45 ? cFrostRock : cCliff;
        _color.lerp(cliffTarget, t);
      } else if (h > 40) {
        const snowBlend = Math.min(1, (h - 40) / 14) * (1 - Math.min(1, slope * 1.4));
        const highBase = bw.volcanic > 0.42 ? cVolcanicBasalt : cHighRock;
        _color.copy(highBase).lerp(bw.volcanic > 0.55 ? cVolcanicAsh : cSnow, snowBlend);
      } else if (h > 22) {
        const altT = (h - 22) / 18;
        const midTarget =
          bw.autumn > 0.38
            ? cAutumnDeep
            : bw.crystal > 0.38
              ? cCrystalGlow
              : bw.volcanic > 0.38
                ? cVolcanicBasalt
                : cLush;
        _color.lerp(midTarget, altT * 0.55);
        if (slope > 0.3) _color.lerp(cCliff, (slope - 0.3) * 1.8);
      } else if (slope > 0.3) {
        _color.lerp(bw.volcanic > 0.4 ? cVolcanicBasalt : cCliff, (slope - 0.3) * 2.0);
      }

      colors[i * 3] = _color.r;
      colors[i * 3 + 1] = _color.g;
      colors[i * 3 + 2] = _color.b;
    }

    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.setAttribute('biomeData', new THREE.BufferAttribute(biomeVec4, 4));
    geo.computeVertexNormals();

    const terrainMesh = new THREE.Mesh(geo, this.terrainMaterial);
    terrainMesh.receiveShadow = this.shadowsEnabled;
    terrainMesh.castShadow = false;
    group.add(terrainMesh);

    const instancedMeshes: THREE.InstancedMesh[] = [];
    const nearDetailMeshes: THREE.InstancedMesh[] = [];
    const shadowCastMeshes: THREE.Object3D[] = [];
    const extraGeos: THREE.BufferGeometry[] = [];
    const healingCrystals: HealingCrystalVisual[] = [];
    const runes: RuneVisual[] = [];
    const colliders: ChunkCollider[] = [];

    const treeTransforms: Array<{
      x: number;
      y: number;
      z: number;
      s: number;
      ry: number;
      tint: number;
      biome: string;
    }> = [];
    const rockTransforms: Array<{
      x: number;
      y: number;
      z: number;
      sx: number;
      sy: number;
      sz: number;
      ry: number;
      tint: number;
      biome: string;
    }> = [];
    const crystalTransforms: Array<{ x: number; y: number; z: number; s: number; ry: number }> = [];

    // Trees per biome
    for (let i = 0; i < 42; i++) {
      const rx = hash2D(cx * 97 + i, cz * 131 + i * 3, 401);
      const rz = hash2D(cx * 53 + i * 7, cz * 89 + i, 503);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 4)) continue;

      const h = terrainHeightAt(wx, wz);
      const slope = terrainSlopeAt(wx, wz, h);
      const biome = dominantBiomeAt(wx, wz);

      if (biome === 'volcanic' && hash2D(cx + i, cz + i, 611) > 0.28) continue;

      if (h > WATER_LEVEL + 2.2 && h < 36 && slope < 0.38) {
        const scale = 0.85 + hash2D(cx + i, cz - i, 709) * 0.48;
        const ry = hash2D(cx - i, cz + i, 809) * Math.PI * 2;
        const tint = hash2D(cx * 3 + i, cz * 5 - i, 907);
        treeTransforms.push({ x: wx, y: h - 0.15, z: wz, s: scale, ry, tint, biome });
      }
    }

    // Rocks
    for (let i = 0; i < 22; i++) {
      const rx = hash2D(cx * 41 + i * 11, cz * 67 + i, 613);
      const rz = hash2D(cx * 73 + i, cz * 29 + i * 13, 733);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 3)) continue;

      const h = terrainHeightAt(wx, wz);
      if (h > WATER_LEVEL - 0.4) {
        const baseScale = 0.65 + hash2D(cx + i * 2, cz + i, 127) * 1.45;
        const ry = hash2D(cx + i, cz - i * 2, 239) * Math.PI * 2;
        const tint = hash2D(cx - i, cz + i * 3, 353);
        const biome = dominantBiomeAt(wx, wz);
        rockTransforms.push({
          x: wx,
          y: h - 0.28 * baseScale,
          z: wz,
          sx: baseScale * (0.9 + tint * 0.4),
          sy: baseScale * (0.7 + (1 - tint) * 0.35),
          sz: baseScale * (0.9 + (1 - tint) * 0.3),
          ry,
          tint,
          biome,
        });
      }
    }

    // Mana Crystals (extra dense in crystal groves)
    for (let i = 0; i < 10; i++) {
      const rx = hash2D(cx * 19 + i, cz * 31 + i, 997);
      const rz = hash2D(cx * 37 + i, cz * 23 + i, 883);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 2)) continue;
      const biome = dominantBiomeAt(wx, wz);
      if (biome !== 'crystal' && i >= 3) continue;
      const h = terrainHeightAt(wx, wz);
      const slope = terrainSlopeAt(wx, wz, h);
      if (h > 2.5 && h < 45 && slope < 0.42 && Math.hypot(wx, wz) > 13) {
        crystalTransforms.push({
          x: wx,
          y: h - 0.08,
          z: wz,
          s: (biome === 'crystal' ? 1.15 : 0.75) + rx * 0.85,
          ry: rz * Math.PI * 2,
        });
      }
    }

    // Interactive Emerald Healing Life Crystals (1 per chunk on dry walkable ground)
    {
      const rx = hash2D(cx * 101, cz * 107, 1777);
      const rz = hash2D(cx * 113, cz * 127, 1889);
      const wx = startX + (0.2 + rx * 0.6) * CHUNK_SIZE;
      const wz = startZ + (0.2 + rz * 0.6) * CHUNK_SIZE;
      const h = terrainHeightAt(wx, wz);
      const slope = terrainSlopeAt(wx, wz, h);
      if (!this.isInsideBuiltClearing(wx, wz, 4) && h > WATER_LEVEL + 2.0 && h < 42 && slope < 0.4) {
        const mesh = new THREE.Mesh(this.healCrystalGeo, this.healCrystalMat);
        mesh.position.set(wx, h + 1.15, wz);
        group.add(mesh);
        healingCrystals.push({
          id: `heal_${cx}_${cz}`,
          x: wx,
          y: h,
          z: wz,
          mesh,
          cooldownUntil: 0,
        });
      }
    }

    // Guarded Ancient Rune Shrines (on floating sky islands or guarded stone shrines, never free on grass)
    const island = floatingIslandForChunk(cx, cz);
    if (island || hash2D(cx, cz, 7717) > 0.78) {
      let rx = startX + (0.25 + hash2D(cx, cz, 7817) * 0.5) * CHUNK_SIZE;
      let rz = startZ + (0.25 + hash2D(cx, cz, 7919) * 0.5) * CHUNK_SIZE;
      let ry = terrainHeightAt(rx, rz);
      const groundY = ry;
      let overWater = false;
      if (island) {
        rx = island.x + 2.5;
        rz = island.z - 2.0;
        ry = island.topY;
      } else if (ry < WATER_LEVEL + 1.5) {
        if (groundY < WATER_LEVEL - 6.5) {
          ry = Number.NaN;
        } else {
          ry = WATER_LEVEL + 1.5;
          overWater = true;
        }
      }
      const runeId = `rune_${cx}_${cz}`;
      if (!Number.isNaN(ry) && (island || !this.isInsideBuiltClearing(rx, rz, 14))) {
        const collected = this.collectedRuneIds.has(runeId);
        // Stone Shrine Altar Pedestal + 4 Guard Pillars (grounded by a column if over shallow water)
        const shrineGeo = new THREE.CylinderGeometry(2.6, 3.2, 0.75, 8);
        const pillarGeo = new THREE.BoxGeometry(0.48, 2.5, 0.48);
        extraGeos.push(shrineGeo, pillarGeo);

        if (overWater) {
          const colHeight = Math.max(1.2, ry - groundY + 0.8);
          const supportGeo = new THREE.CylinderGeometry(2.85, 3.45, colHeight, 8);
          extraGeos.push(supportGeo);
          const supportCol = new THREE.Mesh(supportGeo, this.stonePillarMat);
          supportCol.position.set(rx, groundY + colHeight * 0.5 - 0.55, rz);
          supportCol.receiveShadow = this.shadowsEnabled;
          supportCol.castShadow = this.shadowsEnabled && grassVisible;
          group.add(supportCol);
          shadowCastMeshes.push(supportCol);
        }

        const shrineBase = new THREE.Mesh(shrineGeo, this.stonePillarMat);
        shrineBase.position.set(rx, ry + 0.25, rz);
        shrineBase.receiveShadow = this.shadowsEnabled;
        shrineBase.castShadow = this.shadowsEnabled && grassVisible;
        group.add(shrineBase);
        shadowCastMeshes.push(shrineBase);
        colliders.push({
          kind: 'shrine',
          cx: rx,
          cz: rz,
          minY: overWater ? groundY - 0.6 : ry - 0.4,
          maxY: ry + 0.65,
          radius: 3.1,
        });

        for (let p = 0; p < 4; p++) {
          const pa = (p / 4) * Math.PI * 2 + Math.PI * 0.25;
          const px = rx + Math.cos(pa) * 2.15;
          const pz = rz + Math.sin(pa) * 2.15;
          const pil = new THREE.Mesh(pillarGeo, this.stonePillarMat);
          pil.position.set(px, ry + 1.45, pz);
          pil.rotation.y = -pa;
          pil.castShadow = this.shadowsEnabled && grassVisible;
          group.add(pil);
          shadowCastMeshes.push(pil);
          colliders.push({
            kind: 'shrine',
            cx: px,
            cz: pz,
            minY: ry,
            maxY: ry + 2.8,
            radius: 0.48,
          });
        }

        const rGroup = new THREE.Group();
        rGroup.position.set(rx, ry + 1.45, rz);
        const core = new THREE.Mesh(this.runeCoreGeo, this.runeMat);
        const ring = new THREE.Mesh(this.runeRingGeo, this.runeRingMat);
        const wardDome = new THREE.Mesh(this.runeWardGeo, this.runeWardMat);
        rGroup.add(core, ring, wardDome);
        rGroup.visible = !collected;
        group.add(rGroup);
        runes.push({
          id: runeId,
          x: rx,
          y: ry,
          z: rz,
          group: rGroup,
          ring,
          wardDome,
          guarded: true,
          unlocked: false,
          collected,
        });
      }
    }

    if (treeTransforms.length > 0) {
      const pineTransforms: typeof treeTransforms = [];
      const decidTransforms: typeof treeTransforms = [];
      for (const t of treeTransforms) {
        const useDecid = (t.biome === 'meadow' && t.tint > 0.52) || (t.biome === 'autumn' && t.tint > 0.34);
        if (useDecid) decidTransforms.push(t);
        else pineTransforms.push(t);
      }

      const trunks = new THREE.InstancedMesh(this.trunkGeo, this.trunkMat, treeTransforms.length);
      trunks.castShadow = this.shadowsEnabled && grassVisible;
      trunks.receiveShadow = this.shadowsEnabled;

      const foliageMeadowA = new THREE.Color('#24472c');
      const foliageMeadowB = new THREE.Color('#356337');
      const foliageAutumnA = new THREE.Color('#b5561c');
      const foliageAutumnB = new THREE.Color('#d99026');
      const foliageCrystalA = new THREE.Color('#1d5e63');
      const foliageCrystalB = new THREE.Color('#358c96');
      const foliageFrostA = new THREE.Color('#53727d');
      const foliageFrostB = new THREE.Color('#9cb4c2');
      const foliageVolcanicA = new THREE.Color('#2e2524');
      const foliageVolcanicB = new THREE.Color('#472f29');

      const applyCanopyColor = (t: (typeof treeTransforms)[number]) => {
        if (t.biome === 'autumn') _color.copy(foliageAutumnA).lerp(foliageAutumnB, t.tint);
        else if (t.biome === 'crystal') _color.copy(foliageCrystalA).lerp(foliageCrystalB, t.tint);
        else if (t.biome === 'frost') _color.copy(foliageFrostA).lerp(foliageFrostB, t.tint);
        else if (t.biome === 'volcanic') _color.copy(foliageVolcanicA).lerp(foliageVolcanicB, t.tint);
        else _color.copy(foliageMeadowA).lerp(foliageMeadowB, t.tint);
      };

      treeTransforms.forEach((t, idx) => {
        _dummy.position.set(t.x, t.y, t.z);
        _dummy.rotation.set(0, t.ry, 0);
        _dummy.scale.setScalar(t.s);
        _dummy.updateMatrix();
        trunks.setMatrixAt(idx, _dummy.matrix);
        colliders.push({
          kind: 'trunk',
          cx: t.x,
          cz: t.z,
          minY: t.y,
          maxY: t.y + 4.4 * t.s,
          radius: 0.44 * t.s,
        });
      });
      trunks.instanceMatrix.needsUpdate = true;
      trunks.computeBoundingSphere();
      group.add(trunks);
      instancedMeshes.push(trunks);
      shadowCastMeshes.push(trunks);

      if (pineTransforms.length > 0) {
        const canopies = new THREE.InstancedMesh(this.foliageGeo, this.foliageMat, pineTransforms.length);
        canopies.castShadow = this.shadowsEnabled && grassVisible;
        canopies.receiveShadow = this.shadowsEnabled;
        pineTransforms.forEach((t, idx) => {
          _dummy.position.set(t.x, t.y, t.z);
          _dummy.rotation.set(0, t.ry, 0);
          _dummy.scale.setScalar(t.s);
          _dummy.updateMatrix();
          canopies.setMatrixAt(idx, _dummy.matrix);
          applyCanopyColor(t);
          canopies.setColorAt(idx, _color);
        });
        canopies.instanceMatrix.needsUpdate = true;
        if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
        canopies.computeBoundingSphere();
        group.add(canopies);
        instancedMeshes.push(canopies);
        shadowCastMeshes.push(canopies);
      }

      if (decidTransforms.length > 0) {
        const decidCanopies = new THREE.InstancedMesh(this.deciduousGeo, this.deciduousMat, decidTransforms.length);
        decidCanopies.castShadow = this.shadowsEnabled && grassVisible;
        decidCanopies.receiveShadow = this.shadowsEnabled;
        decidTransforms.forEach((t, idx) => {
          _dummy.position.set(t.x, t.y, t.z);
          _dummy.rotation.set(0, t.ry, 0);
          _dummy.scale.set(t.s * 1.06, t.s * 0.96, t.s * 1.06);
          _dummy.updateMatrix();
          decidCanopies.setMatrixAt(idx, _dummy.matrix);
          applyCanopyColor(t);
          decidCanopies.setColorAt(idx, _color);
        });
        decidCanopies.instanceMatrix.needsUpdate = true;
        if (decidCanopies.instanceColor) decidCanopies.instanceColor.needsUpdate = true;
        decidCanopies.computeBoundingSphere();
        group.add(decidCanopies);
        instancedMeshes.push(decidCanopies);
        shadowCastMeshes.push(decidCanopies);
      }
    }

    // Geological Basalt / Crystal / Frost Spires for Biome Landmark Variety
    const spireTransforms: Array<{ x: number; y: number; z: number; s: number; ry: number; biome: string }> = [];
    for (let i = 0; i < 6; i++) {
      const rx = hash2D(cx * 31 + i, cz * 59 + i * 7, 5113);
      const rz = hash2D(cx * 47 + i * 5, cz * 23 + i, 5227);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 4)) continue;
      const biome = dominantBiomeAt(wx, wz);
      if (biome !== 'volcanic' && biome !== 'crystal' && biome !== 'frost') continue;
      const h = terrainHeightAt(wx, wz);
      if (h > WATER_LEVEL + 0.5 && h < 42) {
        spireTransforms.push({ x: wx, y: h - 0.6, z: wz, s: 0.75 + rx * 0.9, ry: rz * Math.PI * 2, biome });
      }
    }
    if (spireTransforms.length > 0) {
      const spires = new THREE.InstancedMesh(this.spireGeo, this.spireMat, spireTransforms.length);
      spires.castShadow = this.shadowsEnabled && grassVisible;
      spires.receiveShadow = this.shadowsEnabled;
      const cVolcSpire = new THREE.Color('#221f26');
      const cCrysSpire = new THREE.Color('#2d747a');
      const cFrostSpire = new THREE.Color('#8ea5b8');
      spireTransforms.forEach((sp, idx) => {
        _dummy.position.set(sp.x, sp.y, sp.z);
        _dummy.rotation.set(0.05, sp.ry, -0.04);
        _dummy.scale.set(sp.s, sp.s * 1.15, sp.s);
        _dummy.updateMatrix();
        spires.setMatrixAt(idx, _dummy.matrix);
        spires.setColorAt(
          idx,
          sp.biome === 'volcanic' ? cVolcSpire : sp.biome === 'crystal' ? cCrysSpire : cFrostSpire,
        );
        colliders.push({
          kind: 'spire',
          cx: sp.x,
          cz: sp.z,
          minY: sp.y,
          maxY: sp.y + 5.8 * sp.s,
          radius: 1.05 * sp.s,
        });
      });
      spires.instanceMatrix.needsUpdate = true;
      if (spires.instanceColor) spires.instanceColor.needsUpdate = true;
      spires.computeBoundingSphere();
      group.add(spires);
      instancedMeshes.push(spires);
      shadowCastMeshes.push(spires);
    }

    if (rockTransforms.length > 0) {
      const rocks = new THREE.InstancedMesh(this.rockGeo, this.rockMat, rockTransforms.length);
      rocks.castShadow = this.shadowsEnabled && grassVisible;
      rocks.receiveShadow = this.shadowsEnabled;

      const rockA = new THREE.Color('#5a5f68');
      const rockB = new THREE.Color('#757b84');
      const rockVolc = new THREE.Color('#242024');
      const rockFrost = new THREE.Color('#8a9dad');

      rockTransforms.forEach((r, idx) => {
        _dummy.position.set(r.x, r.y, r.z);
        _dummy.rotation.set(r.tint * 0.4, r.ry, (1 - r.tint) * 0.35);
        _dummy.scale.set(r.sx, r.sy, r.sz);
        _dummy.updateMatrix();
        rocks.setMatrixAt(idx, _dummy.matrix);
        if (r.biome === 'volcanic') _color.copy(rockVolc).lerp(rockA, r.tint * 0.35);
        else if (r.biome === 'frost') _color.copy(rockA).lerp(rockFrost, 0.4 + r.tint * 0.45);
        else _color.copy(rockA).lerp(rockB, r.tint);
        rocks.setColorAt(idx, _color);
        colliders.push({
          kind: 'rock',
          cx: r.x,
          cz: r.z,
          minY: r.y - 0.45 * r.sy,
          maxY: r.y + 0.88 * r.sy,
          radius: Math.max(r.sx, r.sz) * 0.94,
        });
      });
      rocks.instanceMatrix.needsUpdate = true;
      if (rocks.instanceColor) rocks.instanceColor.needsUpdate = true;
      rocks.computeBoundingSphere();
      group.add(rocks);
      instancedMeshes.push(rocks);
      shadowCastMeshes.push(rocks);
    }

    if (crystalTransforms.length > 0) {
      const crystals = new THREE.InstancedMesh(this.crystalGeo, this.crystalMat, crystalTransforms.length);
      crystalTransforms.forEach((c, idx) => {
        _dummy.position.set(c.x, c.y, c.z);
        _dummy.rotation.set(0.08, c.ry, -0.05);
        _dummy.scale.setScalar(c.s);
        _dummy.updateMatrix();
        crystals.setMatrixAt(idx, _dummy.matrix);
      });
      crystals.instanceMatrix.needsUpdate = true;
      crystals.computeBoundingSphere();
      group.add(crystals);
      instancedMeshes.push(crystals);
    }

    if (island) {
      const islandGroup = this.buildFloatingIsland(island.x, island.y, island.z, island.radius, extraGeos);
      group.add(islandGroup);
      colliders.push({
        kind: 'island',
        cx: island.x,
        cz: island.z,
        minY: island.topY - island.radius * 1.45,
        maxY: island.topY + 0.85,
        radius: island.radius * 0.96,
      });
    }

    const entry: ChunkEntry = {
      key,
      cx,
      cz,
      group,
      terrainMesh,
      terrainGeo: geo,
      instancedMeshes,
      nearDetailMeshes,
      shadowCastMeshes,
      extraGeos,
      healingCrystals,
      runes,
      colliders,
      island,
      isNearDetail: grassVisible,
      nearDetailsBuilt: false,
    };

    if (grassVisible) {
      this.populateNearDetails(entry);
    }

    return entry;
  }

  private populateNearDetails(entry: ChunkEntry): void {
    if (entry.nearDetailsBuilt) return;
    entry.nearDetailsBuilt = true;

    const { cx, cz, group, instancedMeshes, nearDetailMeshes } = entry;
    const startX = cx * CHUNK_SIZE;
    const startZ = cz * CHUNK_SIZE;

    const grassTransforms: Array<{
      x: number;
      y: number;
      z: number;
      s: number;
      ry: number;
      tint: number;
      biome: string;
    }> = [];
    const flowerTransforms: Array<{
      x: number;
      y: number;
      z: number;
      s: number;
      ry: number;
      tint: number;
      biome: string;
    }> = [];
    const fernTransforms: Array<{ x: number; y: number; z: number; s: number; ry: number; tint: number }> = [];
    const pebbleTransforms: Array<{ x: number; y: number; z: number; s: number; ry: number; tint: number }> = [];
    const kelpTransforms: Array<{ x: number; y: number; z: number; s: number; ry: number; tint: number }> = [];
    const coralTransforms: Array<{ x: number; y: number; z: number; s: number; ry: number; tint: number }> = [];

    // Biome-Sensitive 7-Blade Grass Carpets (520 tufts per near chunk)
    for (let i = 0; i < 520; i++) {
      const rx = hash2D(cx * 173 + i, cz * 211 + i * 5, 1103);
      const rz = hash2D(cx * 149 + i * 3, cz * 197 + i, 1201);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, -1)) continue;

      const bw = biomeWeightsAt(wx, wz);
      if (bw.volcanic > 0.48 && i > 40) continue;
      if (bw.frost > 0.52 && i > 120) continue;

      const h = terrainHeightAt(wx, wz, bw);
      const slope = terrainSlopeAt(wx, wz, h, bw);
      if (h > WATER_LEVEL + 1.35 && h < 31 && slope < 0.36) {
        let biome = 'meadow';
        let bestW = bw.meadow;
        if (bw.autumn > bestW) { biome = 'autumn'; bestW = bw.autumn; }
        if (bw.crystal > bestW) { biome = 'crystal'; bestW = bw.crystal; }
        if (bw.frost > bestW) { biome = 'frost'; bestW = bw.frost; }
        if (bw.volcanic > bestW) { biome = 'volcanic'; }

        const scale = 0.94 + hash2D(cx + i * 4, cz - i * 3, 1307) * 0.65;
        const ry = hash2D(cx - i * 5, cz + i * 2, 1409) * Math.PI * 2;
        const tint = hash2D(cx * 7 + i, cz * 3 - i, 1511);
        grassTransforms.push({ x: wx, y: h - 0.05, z: wz, s: scale, ry, tint, biome });
      }
    }

    // Wildflowers & Forest Ferns (96 flowers + 48 ferns per near chunk)
    for (let i = 0; i < 96; i++) {
      const rx = hash2D(cx * 193 + i, cz * 227 + i * 3, 3109);
      const rz = hash2D(cx * 167 + i * 5, cz * 239 + i, 3203);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 0)) continue;
      const bw = biomeWeightsAt(wx, wz);
      if (bw.volcanic > 0.45) continue;
      const h = terrainHeightAt(wx, wz, bw);
      const slope = terrainSlopeAt(wx, wz, h, bw);
      if (h > WATER_LEVEL + 1.6 && h < 28 && slope < 0.32) {
        const biome = dominantBiomeAt(wx, wz);
        const s = 0.85 + hash2D(cx + i, cz - i, 3301) * 0.7;
        const ry = hash2D(cx - i, cz + i, 3407) * Math.PI * 2;
        const tint = hash2D(cx * 5 + i, cz * 3, 3511);
        flowerTransforms.push({ x: wx, y: h - 0.03, z: wz, s, ry, tint, biome });
      }
    }

    for (let i = 0; i < 48; i++) {
      const rx = hash2D(cx * 137 + i, cz * 179 + i * 7, 3607);
      const rz = hash2D(cx * 157 + i * 3, cz * 199 + i, 3701);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 1)) continue;
      const h = terrainHeightAt(wx, wz);
      const slope = terrainSlopeAt(wx, wz, h);
      const biome = dominantBiomeAt(wx, wz);
      if (biome !== 'volcanic' && biome !== 'frost' && h > WATER_LEVEL + 2.0 && h < 26 && slope < 0.35) {
        fernTransforms.push({
          x: wx,
          y: h - 0.04,
          z: wz,
          s: 0.78 + hash2D(cx + i, cz + i, 3803) * 0.65,
          ry: hash2D(cx - i, cz, 3907) * Math.PI * 2,
          tint: hash2D(cx, cz + i, 3989),
        });
      }
    }

    // Shoreline & Trail Pebbles (56 per near chunk)
    for (let i = 0; i < 56; i++) {
      const rx = hash2D(cx * 83 + i, cz * 109 + i * 5, 4111);
      const rz = hash2D(cx * 71 + i * 3, cz * 97 + i, 4211);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      if (this.isInsideBuiltClearing(wx, wz, 0)) continue;
      const h = terrainHeightAt(wx, wz);
      const slope = terrainSlopeAt(wx, wz, h);
      if (h > WATER_LEVEL - 0.5 && h < WATER_LEVEL + 3.2 && slope < 0.42) {
        pebbleTransforms.push({
          x: wx,
          y: h - 0.04,
          z: wz,
          s: 0.65 + hash2D(cx + i, cz - i, 4337) * 1.15,
          ry: hash2D(cx, cz + i, 4441) * Math.PI * 2,
          tint: hash2D(cx + i, cz, 4513),
        });
      }
    }

    // Underwater Kelp & Reef Corals (rendered on inner 3x3 chunks)
    for (let i = 0; i < 48; i++) {
      const rx = hash2D(cx * 163 + i, cz * 191 + i * 3, 2111);
      const rz = hash2D(cx * 139 + i * 5, cz * 181 + i, 2221);
      const wx = startX + rx * CHUNK_SIZE;
      const wz = startZ + rz * CHUNK_SIZE;
      const bw = biomeWeightsAt(wx, wz);
      if (bw.volcanic > 0.42) continue;
      const h = terrainHeightAt(wx, wz, bw);
      if (h < WATER_LEVEL - 1.4 && h > WATER_LEVEL - 26) {
        const s = 0.7 + hash2D(cx + i, cz - i, 2333) * 0.9;
        const ry = hash2D(cx - i, cz + i, 2441) * Math.PI * 2;
        const tint = hash2D(cx * 3 + i, cz * 7 - i, 2557);
        if (i % 3 === 0) {
          coralTransforms.push({ x: wx, y: h - 0.05, z: wz, s: s * 0.85, ry, tint });
        } else {
          kelpTransforms.push({ x: wx, y: h - 0.1, z: wz, s, ry, tint });
        }
      }
    }

    if (grassTransforms.length > 0) {
      const grassMesh = new THREE.InstancedMesh(this.grassGeo, this.grassMat, grassTransforms.length);
      grassMesh.receiveShadow = false;
      grassMesh.castShadow = false;
      grassMesh.visible = entry.isNearDetail;

      const grassMeadowA = new THREE.Color('#3c6832');
      const grassMeadowB = new THREE.Color('#64883e');
      const grassAutumnA = new THREE.Color('#9a6922');
      const grassAutumnB = new THREE.Color('#c98e2c');
      const grassCrystalA = new THREE.Color('#276c6a');
      const grassCrystalB = new THREE.Color('#449d95');
      const grassFrostA = new THREE.Color('#7f9aa3');
      const grassFrostB = new THREE.Color('#b0c8cf');
      const grassVolcA = new THREE.Color('#42342c');
      const grassVolcB = new THREE.Color('#5c4030');

      grassTransforms.forEach((g, idx) => {
        _dummy.position.set(g.x, g.y, g.z);
        _dummy.rotation.set(0, g.ry, 0);
        _dummy.scale.set(g.s, g.s * (0.9 + g.tint * 0.4), g.s);
        _dummy.updateMatrix();
        grassMesh.setMatrixAt(idx, _dummy.matrix);

        if (g.biome === 'autumn') _color.copy(grassAutumnA).lerp(grassAutumnB, g.tint);
        else if (g.biome === 'crystal') _color.copy(grassCrystalA).lerp(grassCrystalB, g.tint);
        else if (g.biome === 'frost') _color.copy(grassFrostA).lerp(grassFrostB, g.tint);
        else if (g.biome === 'volcanic') _color.copy(grassVolcA).lerp(grassVolcB, g.tint);
        else _color.copy(grassMeadowA).lerp(grassMeadowB, g.tint);

        grassMesh.setColorAt(idx, _color);
      });

      grassMesh.instanceMatrix.needsUpdate = true;
      if (grassMesh.instanceColor) grassMesh.instanceColor.needsUpdate = true;
      grassMesh.computeBoundingSphere();
      group.add(grassMesh);
      instancedMeshes.push(grassMesh);
      nearDetailMeshes.push(grassMesh);
    }

    if (flowerTransforms.length > 0) {
      const flowerMesh = new THREE.InstancedMesh(this.flowerGeo, this.flowerMat, flowerTransforms.length);
      flowerMesh.visible = entry.isNearDetail && !this.hideMicroClutter;
      const flMeadowA = new THREE.Color('#f7d046');
      const flMeadowB = new THREE.Color('#c88ef5');
      const flAutumnA = new THREE.Color('#e86a33');
      const flCrystal = new THREE.Color('#5ef2ea');
      const flFrost = new THREE.Color('#dbeafe');

      flowerTransforms.forEach((f, idx) => {
        _dummy.position.set(f.x, f.y, f.z);
        _dummy.rotation.set(0, f.ry, 0);
        _dummy.scale.setScalar(f.s);
        _dummy.updateMatrix();
        flowerMesh.setMatrixAt(idx, _dummy.matrix);

        if (f.biome === 'autumn') _color.copy(flAutumnA);
        else if (f.biome === 'crystal') _color.copy(flCrystal);
        else if (f.biome === 'frost') _color.copy(flFrost);
        else _color.copy(f.tint > 0.5 ? flMeadowA : flMeadowB);
        flowerMesh.setColorAt(idx, _color);
      });
      flowerMesh.instanceMatrix.needsUpdate = true;
      if (flowerMesh.instanceColor) flowerMesh.instanceColor.needsUpdate = true;
      flowerMesh.computeBoundingSphere();
      group.add(flowerMesh);
      instancedMeshes.push(flowerMesh);
      nearDetailMeshes.push(flowerMesh);
    }

    if (fernTransforms.length > 0) {
      const fernMesh = new THREE.InstancedMesh(this.fernGeo, this.fernMat, fernTransforms.length);
      fernMesh.visible = entry.isNearDetail && !this.hideMicroClutter;
      const fnA = new THREE.Color('#2d592d');
      const fnB = new THREE.Color('#477a3a');
      fernTransforms.forEach((fn, idx) => {
        _dummy.position.set(fn.x, fn.y, fn.z);
        _dummy.rotation.set(0, fn.ry, 0);
        _dummy.scale.setScalar(fn.s);
        _dummy.updateMatrix();
        fernMesh.setMatrixAt(idx, _dummy.matrix);
        _color.copy(fnA).lerp(fnB, fn.tint);
        fernMesh.setColorAt(idx, _color);
      });
      fernMesh.instanceMatrix.needsUpdate = true;
      if (fernMesh.instanceColor) fernMesh.instanceColor.needsUpdate = true;
      fernMesh.computeBoundingSphere();
      group.add(fernMesh);
      instancedMeshes.push(fernMesh);
      nearDetailMeshes.push(fernMesh);
    }

    if (pebbleTransforms.length > 0) {
      const pebbleMesh = new THREE.InstancedMesh(this.pebbleGeo, this.pebbleMat, pebbleTransforms.length);
      pebbleMesh.visible = entry.isNearDetail && !this.hideMicroClutter;
      const pbA = new THREE.Color('#747a82');
      const pbB = new THREE.Color('#9e9585');
      pebbleTransforms.forEach((p, idx) => {
        _dummy.position.set(p.x, p.y, p.z);
        _dummy.rotation.set(p.tint * 0.5, p.ry, 0);
        _dummy.scale.setScalar(p.s);
        _dummy.updateMatrix();
        pebbleMesh.setMatrixAt(idx, _dummy.matrix);
        _color.copy(pbA).lerp(pbB, p.tint);
        pebbleMesh.setColorAt(idx, _color);
      });
      pebbleMesh.instanceMatrix.needsUpdate = true;
      if (pebbleMesh.instanceColor) pebbleMesh.instanceColor.needsUpdate = true;
      pebbleMesh.computeBoundingSphere();
      group.add(pebbleMesh);
      instancedMeshes.push(pebbleMesh);
      nearDetailMeshes.push(pebbleMesh);
    }

    if (kelpTransforms.length > 0) {
      const kelpMesh = new THREE.InstancedMesh(this.kelpGeo, this.kelpMat, kelpTransforms.length);
      kelpMesh.visible = entry.isNearDetail;
      const kA = new THREE.Color('#195944');
      const kB = new THREE.Color('#2c8c68');
      kelpTransforms.forEach((k, idx) => {
        _dummy.position.set(k.x, k.y, k.z);
        _dummy.rotation.set(0, k.ry, 0);
        _dummy.scale.setScalar(k.s);
        _dummy.updateMatrix();
        kelpMesh.setMatrixAt(idx, _dummy.matrix);
        _color.copy(kA).lerp(kB, k.tint);
        kelpMesh.setColorAt(idx, _color);
      });
      kelpMesh.instanceMatrix.needsUpdate = true;
      if (kelpMesh.instanceColor) kelpMesh.instanceColor.needsUpdate = true;
      kelpMesh.computeBoundingSphere();
      group.add(kelpMesh);
      instancedMeshes.push(kelpMesh);
      nearDetailMeshes.push(kelpMesh);
    }

    if (coralTransforms.length > 0) {
      const coralMesh = new THREE.InstancedMesh(this.coralGeo, this.coralMat, coralTransforms.length);
      coralMesh.visible = entry.isNearDetail;
      const cA = new THREE.Color('#d95f69');
      const cB = new THREE.Color('#e89948');
      const cC = new THREE.Color('#42b8b5');
      coralTransforms.forEach((c, idx) => {
        _dummy.position.set(c.x, c.y, c.z);
        _dummy.rotation.set(0, c.ry, 0);
        _dummy.scale.setScalar(c.s);
        _dummy.updateMatrix();
        coralMesh.setMatrixAt(idx, _dummy.matrix);
        if (c.tint < 0.33) _color.copy(cA).lerp(cB, c.tint * 3);
        else if (c.tint < 0.66) _color.copy(cB).lerp(cC, (c.tint - 0.33) * 3);
        else _color.copy(cC).lerp(cA, (c.tint - 0.66) * 3);
        coralMesh.setColorAt(idx, _color);
      });
      coralMesh.instanceMatrix.needsUpdate = true;
      if (coralMesh.instanceColor) coralMesh.instanceColor.needsUpdate = true;
      coralMesh.computeBoundingSphere();
      group.add(coralMesh);
      instancedMeshes.push(coralMesh);
      nearDetailMeshes.push(coralMesh);
    }

    // 3D Tall Grass Terrain Tile Patches (01_tall_grass_terrain_tile.glb)
    if (this.tallGrassTileGeo && this.tallGrassTileMat) {
      const grassTileCount = this.isSoftwareGl ? 10 : 26;
      const tileTransforms: Array<{
        x: number;
        y: number;
        z: number;
        rx: number;
        ry: number;
        rz: number;
        s: number;
        biome: string;
        tint: number;
      }> = [];

      for (let i = 0; i < grassTileCount; i++) {
        const rx = hash2D(cx * 233 + i, cz * 271 + i * 3, 6101);
        const rz = hash2D(cx * 251 + i * 5, cz * 283 + i, 6203);
        const wx = startX + rx * CHUNK_SIZE;
        const wz = startZ + rz * CHUNK_SIZE;
        if (this.isInsideBuiltClearing(wx, wz, 2)) continue;
        const bw = biomeWeightsAt(wx, wz);
        if (bw.meadow + bw.autumn < 0.48) continue;
        const h = terrainHeightAt(wx, wz, bw);
        const slope = terrainSlopeAt(wx, wz, h, bw);
        if (h > WATER_LEVEL + 1.5 && h < 27 && slope < 0.28) {
          const hxp = terrainHeightAt(wx + 0.65, wz);
          const hxm = terrainHeightAt(wx - 0.65, wz);
          const hzp = terrainHeightAt(wx, wz + 0.65);
          const hzm = terrainHeightAt(wx, wz - 0.65);
          const pitch = Math.atan2(hzp - hzm, 1.3);
          const roll = -Math.atan2(hxp - hxm, 1.3);
          const s = 0.85 + hash2D(cx + i, cz - i, 6311) * 0.55;
          const ry = hash2D(cx - i, cz + i, 6421) * Math.PI * 2;
          const tint = hash2D(cx * 5 + i, cz * 7, 6521);
          tileTransforms.push({
            x: wx,
            y: h - 0.08,
            z: wz,
            rx: pitch,
            ry,
            rz: roll,
            s,
            biome: bw.autumn > bw.meadow ? 'autumn' : 'meadow',
            tint,
          });
        }
      }

      if (tileTransforms.length > 0) {
        const tileMesh = new THREE.InstancedMesh(this.tallGrassTileGeo, this.tallGrassTileMat, tileTransforms.length);
        tileMesh.visible = entry.isNearDetail && !this.hideMicroClutter;
        tileMesh.receiveShadow = this.shadowsEnabled;
        tileMesh.castShadow = false;
        const cMeadowA = new THREE.Color('#eef7e6');
        const cMeadowB = new THREE.Color('#d4ecc0');
        const cAutumn = new THREE.Color('#f5deb3');
        tileTransforms.forEach((t, idx) => {
          _dummy.position.set(t.x, t.y, t.z);
          _dummy.rotation.set(t.rx, t.ry, t.rz, 'YXZ');
          _dummy.scale.set(t.s, t.s * (0.9 + t.tint * 0.35), t.s);
          _dummy.updateMatrix();
          tileMesh.setMatrixAt(idx, _dummy.matrix);
          if (t.biome === 'autumn') _color.copy(cAutumn);
          else _color.copy(cMeadowA).lerp(cMeadowB, t.tint);
          tileMesh.setColorAt(idx, _color);
        });
        tileMesh.instanceMatrix.needsUpdate = true;
        if (tileMesh.instanceColor) tileMesh.instanceColor.needsUpdate = true;
        tileMesh.computeBoundingSphere();
        group.add(tileMesh);
        instancedMeshes.push(tileMesh);
        nearDetailMeshes.push(tileMesh);
      }
    }

    // 3D Snow Terrain Tile Drifts (02_snow_terrain_tile.glb) — permanent in Frost/Alpine & dynamically emergent in Winter
    if (this.snowTileGeo && this.snowTileMat) {
      const snowTileCount = this.isSoftwareGl ? 8 : 22;
      const snowTransforms: Array<{
        x: number;
        y: number;
        z: number;
        rx: number;
        ry: number;
        rz: number;
        s: number;
        perm: number;
      }> = [];

      for (let i = 0; i < snowTileCount; i++) {
        const rx = hash2D(cx * 311 + i, cz * 337 + i * 3, 6607);
        const rz = hash2D(cx * 349 + i * 5, cz * 367 + i, 6709);
        const wx = startX + rx * CHUNK_SIZE;
        const wz = startZ + rz * CHUNK_SIZE;
        if (this.isInsideBuiltClearing(wx, wz, 2)) continue;
        const bw = biomeWeightsAt(wx, wz);
        if (bw.volcanic > 0.38) continue;
        const h = terrainHeightAt(wx, wz, bw);
        const slope = terrainSlopeAt(wx, wz, h, bw);
        const isPermanent = bw.frost > 0.36 || h > 26.0;
        const isWinterEligible = h > WATER_LEVEL + 2.2 && slope < 0.28;
        if ((isPermanent && slope < 0.32) || isWinterEligible) {
          const hxp = terrainHeightAt(wx + 0.75, wz);
          const hxm = terrainHeightAt(wx - 0.75, wz);
          const hzp = terrainHeightAt(wx, wz + 0.75);
          const hzm = terrainHeightAt(wx, wz - 0.75);
          const pitch = Math.atan2(hzp - hzm, 1.5);
          const roll = -Math.atan2(hxp - hxm, 1.5);
          const s = 0.88 + hash2D(cx + i, cz + i, 6823) * 0.55;
          const ry = hash2D(cx - i, cz - i, 6917) * Math.PI * 2;
          snowTransforms.push({
            x: wx,
            y: h - 0.12,
            z: wz,
            rx: pitch,
            ry,
            rz: roll,
            s,
            perm: isPermanent ? 1.0 : 0.0,
          });
        }
      }

      if (snowTransforms.length > 0) {
        const snowGeoInst = this.snowTileGeo.clone();
        const permArr = new Float32Array(snowTransforms.length);
        snowTransforms.forEach((st, idx) => {
          permArr[idx] = st.perm;
        });
        snowGeoInst.setAttribute('aPermanentSnow', new THREE.InstancedBufferAttribute(permArr, 1));
        entry.extraGeos.push(snowGeoInst);

        const snowMesh = new THREE.InstancedMesh(snowGeoInst, this.snowTileMat, snowTransforms.length);
        snowMesh.visible = entry.isNearDetail && !this.hideMicroClutter;
        snowMesh.receiveShadow = this.shadowsEnabled;
        snowMesh.castShadow = false;
        snowTransforms.forEach((st, idx) => {
          _dummy.position.set(st.x, st.y, st.z);
          _dummy.rotation.set(st.rx, st.ry, st.rz, 'YXZ');
          _dummy.scale.setScalar(st.s);
          _dummy.updateMatrix();
          snowMesh.setMatrixAt(idx, _dummy.matrix);
        });
        snowMesh.instanceMatrix.needsUpdate = true;
        snowMesh.computeBoundingSphere();
        group.add(snowMesh);
        instancedMeshes.push(snowMesh);
        nearDetailMeshes.push(snowMesh);
      }
    }
  }

  public getRaycastMeshes(): THREE.Object3D[] {
    return this.raycastMeshes;
  }

  /**
   * Real-time terrain sculpting brush across active loaded chunks.
   */
  public sculptTerrainAt(
    worldX: number,
    worldZ: number,
    radius: number,
    deltaHeight: number,
    isLavaCrater = false,
  ): void {
    const changed = addTerrainSculptStamp(worldX, worldZ, radius, deltaHeight, isLavaCrater);
    if (!changed) return;

    const cSand = new THREE.Color('#b6a57c');
    const cSilt = new THREE.Color('#354846');
    const cMeadow = new THREE.Color('#3d6138');
    const cAutumn = new THREE.Color('#8e6426');
    const cCrystal = new THREE.Color('#235458');
    const cFrost = new THREE.Color('#cbd8e3');
    const cVolcanicAsh = new THREE.Color('#2a2629');
    const cCliff = new THREE.Color('#4f535b');
    const cSnow = new THREE.Color('#e6edf2');

    const pad = radius + 4;
    for (const entry of this.chunks.values()) {
      const startX = entry.cx * CHUNK_SIZE;
      const startZ = entry.cz * CHUNK_SIZE;
      if (
        worldX + pad < startX ||
        worldX - pad > startX + CHUNK_SIZE ||
        worldZ + pad < startZ ||
        worldZ - pad > startZ + CHUNK_SIZE
      ) {
        continue;
      }

      const pos = entry.terrainGeo.attributes.position as THREE.BufferAttribute;
      const col = entry.terrainGeo.attributes.color as THREE.BufferAttribute;
      let dirty = false;

      for (let i = 0; i < pos.count; i++) {
        const vx = pos.getX(i);
        const vz = pos.getZ(i);
        if (Math.hypot(vx - worldX, vz - worldZ) <= pad) {
          const bw = biomeWeightsAt(vx, vz);
          const nh = terrainHeightAt(vx, vz, bw);
          pos.setY(i, nh);
          const slope = terrainSlopeAt(vx, vz, nh, bw);

          _color.copy(cMeadow).multiplyScalar(bw.meadow);
          _cTmp.copy(cAutumn).multiplyScalar(bw.autumn);
          _color.add(_cTmp);
          _cTmp.copy(cCrystal).multiplyScalar(bw.crystal);
          _color.add(_cTmp);
          _cTmp.copy(cFrost).multiplyScalar(bw.frost);
          _color.add(_cTmp);
          _cTmp.copy(cVolcanicAsh).multiplyScalar(bw.volcanic);
          _color.add(_cTmp);

          if (nh < WATER_LEVEL - 0.8 && bw.volcanic < 0.42) _color.copy(cSilt);
          else if (nh < WATER_LEVEL + 1.5 && bw.volcanic < 0.42 && bw.frost < 0.48) {
            _color.copy(cSilt).lerp(cSand, Math.max(0, (nh - (WATER_LEVEL - 0.8)) / 2.3));
          } else if (slope > 0.44) {
            _color.lerp(cCliff, Math.min(1, (slope - 0.44) / 0.25));
          } else if (nh > 40) {
            _color.lerp(cSnow, Math.min(1, (nh - 40) / 14));
          }
          col.setXYZ(i, _color.r, _color.g, _color.b);
          dirty = true;
        }
      }

      if (dirty) {
        pos.needsUpdate = true;
        col.needsUpdate = true;
        entry.terrainGeo.computeVertexNormals();
        entry.terrainGeo.computeBoundingSphere();

        for (let ci = 0; ci < entry.colliders.length; ci++) {
          const c = entry.colliders[ci];
          if (c.kind === 'island' || c.kind === 'shrine') continue;
          if (Math.hypot(c.cx - worldX, c.cz - worldZ) <= pad) {
            const nh = terrainHeightAt(c.cx, c.cz);
            const span = c.maxY - c.minY;
            c.minY = nh - (c.kind === 'rock' ? 0.55 : 0.15);
            c.maxY = c.minY + span;
          }
        }
      }
    }
  }

  /**
   * Plants grass clusters, wildflowers, boulders, or trees directly at cursor target.
   */
  public plantDetailAt(
    worldX: number,
    worldZ: number,
    kind: 'grass' | 'tree' | 'rock' | 'flower',
    radius: number,
  ): void {
    const baseH = terrainHeightAt(worldX, worldZ);
    if (baseH < WATER_LEVEL + 0.3 && kind !== 'rock') return;

    if (kind === 'tree') {
      const s = 0.85 + Math.random() * 0.45;
      const trunk = new THREE.Mesh(this.trunkGeo, this.trunkMat);
      const canopy = new THREE.Mesh(this.foliageGeo, this.foliageMat);
      trunk.position.set(worldX, baseH - 0.15, worldZ);
      canopy.position.set(worldX, baseH - 0.15, worldZ);
      trunk.scale.setScalar(s);
      canopy.scale.setScalar(s);
      trunk.rotation.y = Math.random() * Math.PI * 2;
      canopy.rotation.y = trunk.rotation.y;
      trunk.castShadow = !this.isSoftwareGl;
      canopy.castShadow = !this.isSoftwareGl;
      this.plantedGroup.add(trunk, canopy);
      return;
    }

    if (kind === 'rock') {
      const s = 0.65 + Math.random() * 0.95;
      const rock = new THREE.Mesh(this.rockGeo, this.rockMat);
      rock.position.set(worldX, baseH - 0.22 * s, worldZ);
      rock.scale.set(s * 1.1, s * 0.78, s);
      rock.rotation.set(Math.random() * 0.4, Math.random() * Math.PI * 2, Math.random() * 0.3);
      rock.castShadow = !this.isSoftwareGl;
      rock.receiveShadow = !this.isSoftwareGl;
      this.plantedGroup.add(rock);
      return;
    }

    const count = kind === 'grass' ? 28 : 14;
    const geo = kind === 'grass' ? this.grassGeo : this.flowerGeo;
    const mat = kind === 'grass' ? this.grassMat : this.flowerMat;
    const im = new THREE.InstancedMesh(geo, mat, count);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * Math.max(1.5, radius * 0.72);
      const px = worldX + Math.cos(a) * r;
      const pz = worldZ + Math.sin(a) * r;
      const py = terrainHeightAt(px, pz) - 0.04;
      _dummy.position.set(px, py, pz);
      _dummy.rotation.set(0, Math.random() * Math.PI * 2, 0);
      _dummy.scale.setScalar(0.85 + Math.random() * 0.6);
      _dummy.updateMatrix();
      im.setMatrixAt(i, _dummy.matrix);
      _color.set(kind === 'grass' ? (i % 2 === 0 ? '#4d823b' : '#6ca346') : i % 2 === 0 ? '#f7d046' : '#c084fc');
      im.setColorAt(i, _color);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    this.plantedGroup.add(im);
    this.plantedExtras.push(im);
  }

  /**
   * Returns nearby Runes, Healing Crystals & Beacons for the Rune Scanner tool.
   */
  public getScanTargetsNear(x: number, y: number, z: number, maxDist = 260, elapsed = 0): ScanTargetMarker[] {
    const out: ScanTargetMarker[] = [];
    for (const r of this.runes.values()) {
      if (r.collected) continue;
      if (Math.hypot(r.x - x, r.y - y, r.z - z) <= maxDist) {
        out.push({ id: r.id, kind: 'rune', label: 'Древняя руна', x: r.x, y: r.y + 1.5, z: r.z });
      }
    }
    for (const hc of this.healingCrystals.values()) {
      if (elapsed < hc.cooldownUntil) continue;
      if (Math.hypot(hc.x - x, hc.y - y, hc.z - z) <= maxDist * 0.65) {
        out.push({ id: hc.id, kind: 'heal', label: 'Кристалл жизни', x: hc.x, y: hc.y + 1.2, z: hc.z });
      }
    }
    for (const b of this.beacons.values()) {
      if (b.activated) continue;
      if (Math.hypot(b.site.x - x, b.site.z - z) <= maxDist * 1.4) {
        out.push({ id: b.site.id, kind: 'beacon', label: b.site.name, x: b.site.x, y: b.site.y + 5.2, z: b.site.z });
      }
    }
    return out;
  }

  private buildFloatingIsland(
    x: number,
    y: number,
    z: number,
    radius: number,
    extraGeos: THREE.BufferGeometry[],
  ): THREE.Group {
    const island = new THREE.Group();
    island.position.set(x, y, z);

    const spireGeo = new THREE.ConeGeometry(radius, radius * 1.45, 9, 2);
    spireGeo.rotateX(Math.PI);
    const sPos = spireGeo.attributes.position;
    for (let i = 0; i < sPos.count; i++) {
      const vx = sPos.getX(i);
      const vy = sPos.getY(i);
      const vz = sPos.getZ(i);
      const n = 0.85 + 0.25 * Math.sin(vx * 0.6 + vz * 0.7);
      sPos.setXYZ(i, vx * n, vy, vz * n);
    }
    spireGeo.computeVertexNormals();
    extraGeos.push(spireGeo);

    const spireMesh = new THREE.Mesh(spireGeo, this.stonePillarMat);
    spireMesh.position.y = -radius * 0.72;
    spireMesh.castShadow = !this.isSoftwareGl;
    island.add(spireMesh);

    const capGeo = new THREE.CylinderGeometry(radius * 0.96, radius * 1.02, 1.4, 10);
    extraGeos.push(capGeo);
    const capMesh = new THREE.Mesh(capGeo, this.islandCapMat);
    capMesh.position.y = 0.5;
    capMesh.receiveShadow = !this.isSoftwareGl;
    island.add(capMesh);

    const orb = new THREE.Mesh(this.crystalGeo, this.crystalMat);
    orb.position.set(0, 1.1, 0);
    orb.scale.setScalar(1.4);
    island.add(orb);

    return island;
  }

  private refreshBeacons(playerX: number, playerZ: number): void {
    const cgx = Math.floor(playerX / BEACON_CELL_SIZE);
    const cgz = Math.floor(playerZ / BEACON_CELL_SIZE);
    const needed = new Set<string>();

    for (let dx = -2; dx <= 2; dx++) {
      for (let dz = -2; dz <= 2; dz++) {
        const site = beaconForCell(cgx + dx, cgz + dz);
        if (!site) continue;
        needed.add(site.id);
        if (!this.beacons.has(site.id)) {
          const visual = this.createBeaconVisual(site);
          this.beacons.set(site.id, visual);
          this.root.add(visual.group);
        }
      }
    }

    for (const [id, visual] of this.beacons.entries()) {
      if (!needed.has(id)) {
        this.root.remove(visual.group);
        this.beacons.delete(id);
      }
    }
  }

  private createBeaconVisual(site: BeaconSite): ActiveBeaconVisual {
    const activated = this.activatedBeaconIds.has(site.id);
    const group = new THREE.Group();
    group.position.set(site.x, site.y, site.z);

    const base = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 4.1, 1.1, 8), this.stonePillarMat);
    base.position.y = 0.45;
    base.receiveShadow = !this.isSoftwareGl;
    base.castShadow = !this.isSoftwareGl;
    group.add(base);

    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.8, 0.65), this.stonePillarMat);
      pillar.position.set(Math.cos(a) * 2.55, 2.2, Math.sin(a) * 2.55);
      pillar.rotation.y = -a;
      pillar.castShadow = !this.isSoftwareGl;
      group.add(pillar);
    }

    const crystalMat = new THREE.MeshStandardMaterial({
      color: activated ? 0x5bc0be : 0xe0a952,
      emissive: activated ? 0x35b8b4 : 0xc97b1e,
      emissiveIntensity: activated ? 2.4 : 1.15,
      roughness: 0.12,
      metalness: 0.3,
    });
    const crystal = new THREE.Mesh(new THREE.OctahedronGeometry(1.05, 0), crystalMat);
    crystal.scale.set(0.75, 1.5, 0.75);
    crystal.position.y = 5.2;
    group.add(crystal);

    const ringMat = new THREE.MeshStandardMaterial({
      color: activated ? 0x93f2ef : 0xcfa464,
      emissive: activated ? 0x2ca6a2 : 0x5c3e14,
      emissiveIntensity: activated ? 1.3 : 0.45,
      roughness: 0.3,
      metalness: 0.78,
    });
    const ring = new THREE.Mesh(new THREE.TorusGeometry(2.1, 0.11, 8, 28), ringMat);
    ring.position.y = 5.2;
    ring.rotation.x = Math.PI * 0.38;
    group.add(ring);

    const beamMat = new THREE.MeshBasicMaterial({
      color: activated ? 0x62f2ea : 0xf2ba5c,
      transparent: true,
      opacity: activated ? 0.38 : 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 1.2, 130, 12, 1, true), beamMat);
    beam.position.y = 66;
    group.add(beam);

    const light = new THREE.PointLight(activated ? 0x5bc0be : 0xe0a952, activated ? 8 : 3, 38, 1.6);
    light.position.y = 5.5;
    group.add(light);

    return {
      site,
      group,
      crystal,
      crystalMat,
      beam,
      beamMat,
      ring,
      light,
      activated,
    };
  }

  public activateBeacon(id: string): BeaconSite | null {
    const visual = this.beacons.get(id);
    if (!visual || visual.activated) return null;
    visual.activated = true;
    this.activatedBeaconIds.add(id);

    visual.crystalMat.color.setHex(0x5bc0be);
    visual.crystalMat.emissive.setHex(0x35b8b4);
    visual.crystalMat.emissiveIntensity = 2.6;
    visual.beamMat.color.setHex(0x62f2ea);
    visual.beamMat.opacity = 0.42;
    visual.light.color.setHex(0x5bc0be);
    visual.light.intensity = 10;

    return visual.site;
  }

  public getNearestUnactivatedOrAnyBeacon(x: number, z: number): ActiveBeaconVisual | null {
    let best: ActiveBeaconVisual | null = null;
    let bestDist = Infinity;
    for (const b of this.beacons.values()) {
      const d = Math.hypot(b.site.x - x, b.site.z - z);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    return best;
  }

  public spawnIceFloe(x: number, z: number, radius = 4.6, ttl = 18): void {
    for (let i = 0; i < this.iceFloes.length; i++) {
      const f = this.iceFloes[i];
      if (Math.hypot(f.x - x, f.z - z) < 2.6) {
        f.ttl = Math.max(f.ttl, ttl);
        f.maxTtl = Math.max(f.maxTtl, ttl);
        return;
      }
    }
    if (this.iceFloes.length >= 24) {
      const oldest = this.iceFloes.shift()!;
      this.iceFloeGroup.remove(oldest.mesh);
    }
    const mesh = new THREE.Mesh(this.iceFloeGeo, this.iceFloeMat);
    mesh.position.set(x, WATER_LEVEL + 0.04, z);
    mesh.rotation.y = ((x * 0.37 + z * 0.53) % (Math.PI * 2));
    mesh.scale.set(radius, 1, radius);
    mesh.receiveShadow = this.shadowsEnabled;
    this.iceFloeGroup.add(mesh);
    this.iceFloes.push({
      x,
      y: WATER_LEVEL + 0.22,
      z,
      radius,
      ttl,
      maxTtl: ttl,
      mesh,
    });
  }

  public getIceFloeYAt(x: number, z: number): number | null {
    for (let i = 0; i < this.iceFloes.length; i++) {
      const f = this.iceFloes[i];
      const fadeScale = f.ttl < 2.2 ? Math.max(0.1, f.ttl / 2.2) : 1.0;
      if (Math.hypot(x - f.x, z - f.z) <= f.radius * fadeScale * 0.94) {
        return f.y;
      }
    }
    return null;
  }

  public clearIceFloes(): void {
    for (const f of this.iceFloes) {
      this.iceFloeGroup.remove(f.mesh);
    }
    this.iceFloes.length = 0;
  }

  public resolveHorizontalCollision(pos: THREE.Vector3, radius: number): void {
    const feetY = pos.y - 1.55;
    const headY = pos.y + 0.15;
    const cx = Math.floor(pos.x / CHUNK_SIZE);
    const cz = Math.floor(pos.z / CHUNK_SIZE);

    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const entry = this.chunks.get(`${cx + dx},${cz + dz}`);
        if (!entry) continue;
        const list = entry.colliders;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (headY < c.minY || feetY > c.maxY - 0.32) continue;
          const rx = pos.x - c.cx;
          const rz = pos.z - c.cz;
          const minR = c.radius + radius;
          const dSq = rx * rx + rz * rz;
          if (dSq < minR * minR) {
            const d = Math.sqrt(dSq);
            if (d > 1e-4) {
              const push = (minR - d) / d;
              pos.x += rx * push;
              pos.z += rz * push;
            } else {
              pos.x += minR;
            }
          }
        }
      }
    }
  }

  public isPointBlocked(x: number, y: number, z: number, pad = 0.2): boolean {
    const cx = Math.floor(x / CHUNK_SIZE);
    const cz = Math.floor(z / CHUNK_SIZE);
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const entry = this.chunks.get(`${cx + dx},${cz + dz}`);
        if (!entry) continue;
        const list = entry.colliders;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          if (y < c.minY - pad || y > c.maxY + pad) continue;
          const r = c.radius + pad;
          const rx = x - c.cx;
          const rz = z - c.cz;
          if (rx * rx + rz * rz <= r * r) return true;
        }
      }
    }
    return false;
  }

  public isSegmentBlocked(
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    pad = 0.2,
  ): boolean {
    const dist = Math.hypot(bx - ax, by - ay, bz - az);
    const steps = Math.max(1, Math.min(12, Math.ceil(dist / 1.1)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      const sx = ax + (bx - ax) * t;
      const sy = ay + (by - ay) * t;
      const sz = az + (bz - az) * t;
      if (this.isPointBlocked(sx, sy, sz, pad)) return true;
    }
    return false;
  }

  public getColliderSnapshotsNear(
    x: number,
    y: number,
    z: number,
    maxDist = 72,
  ): Array<{ kind: ChunkCollider['kind']; cx: number; cz: number; minY: number; maxY: number; radius: number }> {
    const out: Array<{ kind: ChunkCollider['kind']; cx: number; cz: number; minY: number; maxY: number; radius: number }> = [];
    for (const entry of this.chunks.values()) {
      for (let i = 0; i < entry.colliders.length; i++) {
        const c = entry.colliders[i];
        if (Math.hypot(c.cx - x, c.cz - z) <= maxDist && y >= c.minY - 30 && y <= c.maxY + 35) {
          out.push(c);
        }
      }
    }
    return out;
  }

  public getActiveIceFloesNear(x: number, z: number, maxDist = 72): FrostIceFloe[] {
    return this.iceFloes.filter((f) => Math.hypot(f.x - x, f.z - z) <= maxDist);
  }

  public dispose(): void {
    this.disposed = true;
    for (const entry of this.chunks.values()) {
      entry.terrainGeo.dispose();
      for (const im of entry.instancedMeshes) im.dispose();
      for (const g of entry.extraGeos) g.dispose();
    }
    for (const pe of this.plantedExtras) pe.dispose();
    this.plantedExtras.length = 0;
    this.chunks.clear();
    this.healingCrystals.clear();
    this.runes.clear();
    this.iceFloes.length = 0;
    this.iceFloeGeo.dispose();
    this.iceFloeMat.dispose();
    this.waterMesh.geometry.dispose();
    this.waterMaterial.dispose();
    this.terrainMaterial.dispose();
    this.trunkGeo.dispose();
    this.trunkMat.dispose();
    this.foliageGeo.dispose();
    this.foliageMat.dispose();
    this.deciduousGeo.dispose();
    this.deciduousMat.dispose();
    this.spireGeo.dispose();
    this.spireMat.dispose();
    this.grassGeo.dispose();
    this.grassMat.dispose();
    this.flowerGeo.dispose();
    this.flowerMat.dispose();
    this.fernGeo.dispose();
    this.fernMat.dispose();
    this.pebbleGeo.dispose();
    this.pebbleMat.dispose();
    this.kelpGeo.dispose();
    this.kelpMat.dispose();
    this.coralGeo.dispose();
    this.coralMat.dispose();
    this.rockGeo.dispose();
    this.rockMat.dispose();
    this.crystalGeo.dispose();
    this.crystalMat.dispose();
    this.healCrystalGeo.dispose();
    this.healCrystalMat.dispose();
    this.runeCoreGeo.dispose();
    this.runeRingGeo.dispose();
    this.runeMat.dispose();
    this.runeRingMat.dispose();
    this.basinPondGeo.dispose();
    this.runeWardGeo.dispose();
    this.runeWardMat.dispose();
    this.islandCapMat.dispose();
    this.stonePillarMat.dispose();
    this.tallGrassTileGeo?.dispose();
    this.tallGrassTileMat?.dispose();
    this.snowTileGeo?.dispose();
    this.snowTileMat?.dispose();
    for (const d of this.assetDisposables) d.dispose();
  }
}
