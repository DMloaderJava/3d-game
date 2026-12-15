import * as THREE from 'three';
import { CityDefenseAnchor } from './cities';
import { RuneVisual } from './chunks';
import { HeroProjectile } from './heroine';
import { CharacterMotion, createCharacterMotion, fitCharacterToHeight, loadCharacterModel } from './modelAssets';
import { terrainHeightAt } from './noise';
import { ProceduralTextures } from './textures';

export type EnemyFaction = 'city_guard' | 'shrine_sentinel' | 'dungeon_guardian';
export type GuardArchetype = 'knight' | 'mage' | 'golem' | 'warden';
export type CombatElement = 'fire' | 'lightning' | 'frost' | 'arcane';

const GUARDIAN_MODEL_URL = '/assets/characters/eldoria_guardian_knight.glb';

export interface CombatUnit {
  id: string;
  faction: EnemyFaction;
  archetype: GuardArchetype;
  cityId?: string;
  runeId?: string;
  dungeonId?: string;
  isBoss?: boolean;
  tier: number;
  homeX: number;
  homeY: number;
  homeZ: number;
  pos: THREE.Vector3;
  yaw: number;
  patrolAngle: number;
  patrolRadius: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  respawnTimer: number;
  attackCooldown: number;
  volleyCount: number;
  burnTimer: number;
  burnDps: number;
  chillTimer: number;
  primedElement: CombatElement | null;
  primedTimer: number;
  hitFlash: number;
  xpReward: number;
  group: THREE.Group;
  modelRoot?: THREE.Group;
  modelMotion?: CharacterMotion;
  leftArm: THREE.Object3D;
  rightArm: THREE.Object3D;
  hpBarFill: THREE.Mesh;
  hpBarGroup: THREE.Group;
}

export interface ArcaneTurret {
  id: string;
  cityId: string;
  pos: THREE.Vector3;
  hp: number;
  maxHp: number;
  alive: boolean;
  cooldown: number;
  group: THREE.Group;
  head: THREE.Group;
  orbMat: THREE.MeshBasicMaterial;
}

export interface CityBarrierDome {
  cityId: string;
  cityName: string;
  center: THREE.Vector3;
  radius: number;
  hp: number;
  maxHp: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

interface EnemyProjectile {
  active: boolean;
  reflected: boolean;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  damage: number;
  life: number;
  mesh: THREE.Mesh;
}

export interface CombatFrameResult {
  playerDamageTaken: number;
  damageSource: string | null;
  xpGained: number;
  unlockedRuneIds: string[];
  defeatedDungeonBosses: Array<{ dungeonId: string; runeId: string }>;
  defeatedCount: number;
  provokedCityName: string | null;
  criticalHits: number;
  combosTriggered: string[];
  parriedBolts: number;
  crackedWallImpactPositions: Array<{ x: number; y: number; z: number; radius: number; damage: number }>;
}

const _dir = new THREE.Vector3();
const _targetVec = new THREE.Vector3();
const _closestSegPt = new THREE.Vector3();
const _weakSpot = new THREE.Vector3();

function distPointToSegmentSq(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  outClosest?: THREE.Vector3,
): number {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const abLenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (abLenSq > 1e-6) {
    t = ((px - ax) * abx + (py - ay) * aby + (pz - az) * abz) / abLenSq;
    if (t < 0) t = 0;
    else if (t > 1) t = 1;
  }
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const cz = az + abz * t;
  if (outClosest) outClosest.set(cx, cy, cz);
  const dx = px - cx;
  const dy = py - cy;
  const dz = pz - cz;
  return dx * dx + dy * dy + dz * dz;
}

function unitHurtboxDims(u: CombatUnit): { radius: number; height: number; weakOffsetY: number; weakRadius: number } {
  const scale = u.isBoss ? 1.52 : u.archetype === 'golem' ? 1.32 : 1.0;
  if (u.archetype === 'warden' || u.isBoss) {
    return { radius: 0.72 * scale, height: 1.92 * scale, weakOffsetY: 1.2 * scale, weakRadius: 0.42 * scale };
  }
  if (u.archetype === 'golem') {
    return { radius: 0.68 * scale, height: 1.88 * scale, weakOffsetY: 1.18 * scale, weakRadius: 0.36 * scale };
  }
  return { radius: 0.52, height: 1.86, weakOffsetY: 1.66, weakRadius: 0.34 };
}

export class CombatAndGuardsManager {
  public readonly root = new THREE.Group();
  public readonly units: CombatUnit[] = [];
  public readonly turrets: ArcaneTurret[] = [];
  public readonly barriers = new Map<string, CityBarrierDome>();
  public readonly alertedCities = new Map<string, number>(); // cityId -> remaining aggro seconds

  private readonly enemyBolts: EnemyProjectile[] = [];
  private readonly spawnedRuneIds = new Set<string>();
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly knightArmorMat: THREE.MeshStandardMaterial;
  private readonly mageRobeMat: THREE.MeshStandardMaterial;
  private readonly golemStoneMat: THREE.MeshStandardMaterial;
  private readonly wardenDarkMat: THREE.MeshStandardMaterial;
  private readonly crimsonTrimMat: THREE.MeshStandardMaterial;
  private readonly goldMat: THREE.MeshStandardMaterial;
  private readonly coreCyanMat: THREE.MeshBasicMaterial;
  private readonly coreCrimsonMat: THREE.MeshBasicMaterial;
  private readonly boltGeo: THREE.SphereGeometry;
  private readonly boltMat: THREE.MeshBasicMaterial;
  private readonly hpBgMat: THREE.MeshBasicMaterial;
  private readonly hpFillMat: THREE.MeshBasicMaterial;

  constructor(
    textures: ProceduralTextures,
    defenseAnchors: CityDefenseAnchor[],
    isSoftwareGl: boolean,
  ) {
    this.knightArmorMat = new THREE.MeshStandardMaterial({
      map: textures.armorMetal,
      normalMap: textures.armorMetalNormal,
      roughnessMap: textures.armorMetalRoughness,
      color: 0xa2acb8,
      roughness: 0.36,
      metalness: 0.82,
    });
    this.mageRobeMat = new THREE.MeshStandardMaterial({
      map: textures.stucco,
      normalMap: textures.stuccoNormal,
      color: 0x2a406e,
      roughness: 0.72,
      metalness: 0.14,
    });
    this.golemStoneMat = new THREE.MeshStandardMaterial({
      map: textures.rock,
      normalMap: textures.rockNormal,
      roughnessMap: textures.rockRoughness,
      color: 0x575f6d,
      roughness: 0.86,
      metalness: 0.22,
    });
    this.wardenDarkMat = new THREE.MeshStandardMaterial({
      map: textures.armorMetal,
      normalMap: textures.armorMetalNormal,
      roughnessMap: textures.armorMetalRoughness,
      color: 0x2b1e34,
      emissive: 0x1a091e,
      emissiveIntensity: 0.32,
      roughness: 0.45,
      metalness: 0.65,
    });
    this.crimsonTrimMat = new THREE.MeshStandardMaterial({
      map: textures.stucco,
      color: 0x8d2121,
      roughness: 0.62,
      metalness: 0.14,
    });
    this.goldMat = new THREE.MeshStandardMaterial({
      map: textures.armorMetal,
      normalMap: textures.armorMetalNormal,
      roughnessMap: textures.armorMetalRoughness,
      color: 0xe6b95c,
      roughness: 0.24,
      metalness: 0.86,
    });
    this.coreCyanMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    this.coreCrimsonMat = new THREE.MeshBasicMaterial({ color: 0xf87171 });
    this.boltGeo = new THREE.SphereGeometry(0.24, 8, 8);
    this.boltMat = new THREE.MeshBasicMaterial({ color: 0xfb7185 });
    this.hpBgMat = new THREE.MeshBasicMaterial({ color: 0x0b0f14 });
    this.hpFillMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

    this.disposables.push(
      this.knightArmorMat,
      this.mageRobeMat,
      this.golemStoneMat,
      this.wardenDarkMat,
      this.crimsonTrimMat,
      this.goldMat,
      this.coreCyanMat,
      this.coreCrimsonMat,
      this.boltGeo,
      this.boltMat,
      this.hpBgMat,
      this.hpFillMat,
    );

    for (let i = 0; i < 48; i++) {
      const m = new THREE.Mesh(this.boltGeo, this.boltMat);
      m.visible = false;
      this.root.add(m);
      this.enemyBolts.push({
        active: false,
        reflected: false,
        pos: new THREE.Vector3(),
        prevPos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        damage: 10,
        life: 0,
        mesh: m,
      });
    }

    // Populate City Guards (Knights, Archmages, Rune Golems), Arcane Turrets & Magic Barrier Domes
    for (const anchor of defenseAnchors) {
      const { city, turretSpots, barrierCenter } = anchor;

      const guardSpecs: Array<{ arch: GuardArchetype; lx: number; lz: number; patrol: number }> = [
        { arch: 'knight', lx: city.tier === 'sky' ? -4.2 : -4.8, lz: city.tier === 'sky' ? 21 : 34, patrol: city.tier === 'sky' ? 2.4 : 4 },
        { arch: 'knight', lx: city.tier === 'sky' ? 4.2 : 4.8, lz: city.tier === 'sky' ? 21 : 34, patrol: city.tier === 'sky' ? 2.4 : 4 },
        { arch: 'mage', lx: -14, lz: 4, patrol: 6 },
        { arch: 'golem', lx: 14, lz: -8, patrol: 5 },
      ];
      guardSpecs.forEach((gs, idx) => {
        const wx = city.x + gs.lx;
        const wz = city.z + gs.lz;
        const wy = city.tier === 'surface' ? city.y + 0.4 : city.y;
        this.spawnUnit({
          id: `guard_${city.id}_${idx}`,
          faction: 'city_guard',
          archetype: gs.arch,
          cityId: city.id,
          x: wx,
          y: wy,
          z: wz,
          patrolRadius: gs.patrol,
          isSoftwareGl,
        });
      });

      turretSpots.forEach((spot, idx) => {
        this.spawnTurret(`turret_${city.id}_${idx}`, city.id, spot.x, spot.y, spot.z);
      });

      const bGeo = this.addGeo(new THREE.IcosahedronGeometry(barrierCenter.radius, 2));
      const bMat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        wireframe: true,
        transparent: true,
        opacity: 0.04,
        depthWrite: false,
      });
      this.disposables.push(bMat);
      const bMesh = new THREE.Mesh(bGeo, bMat);
      bMesh.position.set(barrierCenter.x, barrierCenter.y, barrierCenter.z);
      this.root.add(bMesh);

      this.barriers.set(city.id, {
        cityId: city.id,
        cityName: city.name,
        center: new THREE.Vector3(barrierCenter.x, barrierCenter.y, barrierCenter.z),
        radius: barrierCenter.radius,
        hp: 360,
        maxHp: 360,
        mesh: bMesh,
        mat: bMat,
      });
    }
  }

  private addGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.disposables.push(g);
    return g;
  }

  public spawnUnit(opts: {
    id: string;
    faction: EnemyFaction;
    archetype: GuardArchetype;
    cityId?: string;
    runeId?: string;
    dungeonId?: string;
    tier?: number;
    isBoss?: boolean;
    x: number;
    y: number;
    z: number;
    patrolRadius: number;
    isSoftwareGl: boolean;
  }): CombatUnit {
    const tier = Math.max(1, opts.tier ?? 1);
    const scale = opts.isBoss ? 1.52 : opts.archetype === 'golem' ? 1.32 : 1.0;
    const baseHp = opts.isBoss
      ? 260 + (tier - 1) * 75
      : opts.archetype === 'golem'
        ? 155 + (tier - 1) * 20
        : opts.archetype === 'knight'
          ? 95 + (tier - 1) * 15
          : 78 + (tier - 1) * 12;
    const xpReward = opts.isBoss
      ? 160 + (tier - 1) * 45
      : opts.archetype === 'golem'
        ? 65
        : 38;

    const group = new THREE.Group();
    const fallback = new THREE.Group();
    group.add(fallback);
    group.position.set(opts.x, opts.y, opts.z);
    group.scale.setScalar(scale);

    const bodyMat =
      opts.archetype === 'warden'
        ? this.wardenDarkMat
        : opts.archetype === 'golem'
          ? this.golemStoneMat
          : opts.archetype === 'mage'
            ? this.mageRobeMat
            : this.knightArmorMat;

    const legs = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(0.24, 0.28, 0.85, 8)), bodyMat);
    legs.position.y = 0.42;
    fallback.add(legs);

    const chest = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(0.62, 0.68, 0.38)), bodyMat);
    chest.position.y = 1.15;
    chest.castShadow = !opts.isSoftwareGl;
    fallback.add(chest);

    if (opts.archetype === 'golem' || opts.archetype === 'warden') {
      const core = new THREE.Mesh(
        this.addGeo(new THREE.OctahedronGeometry(0.18, 0)),
        opts.faction === 'city_guard' ? this.coreCyanMat : this.coreCrimsonMat,
      );
      core.position.set(0, 1.18, 0.22);
      fallback.add(core);
    }

    const head = new THREE.Mesh(this.addGeo(new THREE.SphereGeometry(0.2, 10, 10)), bodyMat);
    head.position.y = 1.68;
    fallback.add(head);

    if (opts.archetype === 'knight' || opts.archetype === 'warden') {
      const crest = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(0.08, 0.24, 0.3)), this.crimsonTrimMat);
      crest.position.set(0, 1.88, 0);
      fallback.add(crest);
    }

    const leftArm = new THREE.Group();
    leftArm.position.set(-0.42, 1.38, 0);
    const lArmMesh = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(0.18, 0.65, 0.18)), bodyMat);
    lArmMesh.position.y = -0.28;
    leftArm.add(lArmMesh);
    if (opts.archetype === 'knight') {
      const shield = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(0.08, 0.72, 0.5)), this.goldMat);
      shield.position.set(-0.1, -0.32, 0.12);
      leftArm.add(shield);
    }
    fallback.add(leftArm);

    const rightArm = new THREE.Group();
    rightArm.position.set(0.42, 1.38, 0);
    const rArmMesh = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(0.18, 0.65, 0.18)), bodyMat);
    rArmMesh.position.y = -0.28;
    rightArm.add(rArmMesh);
    if (opts.archetype === 'mage') {
      const staff = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(0.03, 0.03, 1.75, 6)), this.goldMat);
      staff.position.set(0, -0.1, 0.22);
      staff.rotation.x = 0.25;
      rightArm.add(staff);
      const orb = new THREE.Mesh(
        this.addGeo(new THREE.OctahedronGeometry(0.14, 0)),
        opts.faction === 'city_guard' ? this.coreCyanMat : this.coreCrimsonMat,
      );
      orb.position.set(0, 0.72, 0.44);
      rightArm.add(orb);
    } else {
      const blade = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(0.08, 0.95, 0.14)), this.knightArmorMat);
      blade.position.set(0, -0.55, 0.35);
      blade.rotation.x = Math.PI * 0.42;
      rightArm.add(blade);
    }
    fallback.add(rightArm);

    // Floating HP bar overhead
    const hpBarGroup = new THREE.Group();
    hpBarGroup.position.set(0, 2.28, 0);
    const hpBg = new THREE.Mesh(this.addGeo(new THREE.PlaneGeometry(1.1, 0.12)), this.hpBgMat);
    const hpBarFill = new THREE.Mesh(this.addGeo(new THREE.PlaneGeometry(1.04, 0.08)), this.hpFillMat);
    hpBarFill.position.z = 0.01;
    hpBarGroup.add(hpBg, hpBarFill);
    hpBarGroup.visible = false;
    group.add(hpBarGroup);

    this.root.add(group);

    const unit: CombatUnit = {
      id: opts.id,
      faction: opts.faction,
      archetype: opts.archetype,
      cityId: opts.cityId,
      runeId: opts.runeId,
      dungeonId: opts.dungeonId,
      isBoss: opts.isBoss,
      tier,
      homeX: opts.x,
      homeY: opts.y,
      homeZ: opts.z,
      pos: new THREE.Vector3(opts.x, opts.y, opts.z),
      yaw: 0,
      patrolAngle: Math.random() * Math.PI * 2,
      patrolRadius: opts.patrolRadius,
      hp: baseHp,
      maxHp: baseHp,
      alive: true,
      respawnTimer: 0,
      attackCooldown: 0.6 + Math.random() * 0.8,
      volleyCount: 0,
      burnTimer: 0,
      burnDps: 0,
      chillTimer: 0,
      primedElement: null,
      primedTimer: 0,
      hitFlash: 0,
      xpReward,
      group,
      leftArm,
      rightArm,
      hpBarFill,
      hpBarGroup,
    };
    this.units.push(unit);
    if (opts.archetype === 'knight' || opts.archetype === 'warden') {
      loadCharacterModel(GUARDIAN_MODEL_URL).then((model) => {
        if (!unit.group.parent) return;
        fitCharacterToHeight(model, 1.9);
        const modelRoot = new THREE.Group();
        modelRoot.add(model);
        unit.group.add(modelRoot);
        unit.modelRoot = modelRoot;
        unit.modelMotion = createCharacterMotion(modelRoot, 'guard');
        fallback.visible = false;
      }).catch((error) => {
        console.warn('Guardian knight GLB fallback active:', error);
      });
    }
    return unit;
  }

  private spawnTurret(id: string, cityId: string, x: number, y: number, z: number): void {
    const group = new THREE.Group();
    group.position.set(x, y, z);

    const base = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(0.9, 1.15, 1.2, 8)), this.golemStoneMat);
    base.position.y = 0.6;
    group.add(base);

    const head = new THREE.Group();
    head.position.y = 1.65;
    const ring = new THREE.Mesh(this.addGeo(new THREE.TorusGeometry(0.75, 0.1, 6, 16)), this.goldMat);
    const orbMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    this.disposables.push(orbMat);
    const orb = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(0.45, 0)), orbMat);
    head.add(ring, orb);
    group.add(head);

    this.root.add(group);
    this.turrets.push({
      id,
      cityId,
      pos: new THREE.Vector3(x, y + 1.65, z),
      hp: 115,
      maxHp: 115,
      alive: true,
      cooldown: 1.0,
      group,
      head,
      orbMat,
    });
  }

  public syncShrineSentinels(activeRunes: Iterable<RuneVisual>, isSoftwareGl: boolean): void {
    for (const r of activeRunes) {
      if (r.collected || r.unlocked || this.spawnedRuneIds.has(r.id)) continue;
      this.spawnedRuneIds.add(r.id);

      const arch: GuardArchetype = r.y > 50 ? 'mage' : 'golem';
      this.spawnUnit({
        id: `shrine_guard_${r.id}`,
        faction: 'shrine_sentinel',
        archetype: arch,
        runeId: r.id,
        x: r.x + 4.2,
        y: r.y,
        z: r.z + 2.0,
        patrolRadius: 5.5,
        isSoftwareGl,
      });
    }
  }

  public provokeCity(cityId: string): string | null {
    const wasAlerted = (this.alertedCities.get(cityId) ?? 0) > 0;
    this.alertedCities.set(cityId, 28);
    if (!wasAlerted) {
      return this.barriers.get(cityId)?.cityName ?? null;
    }
    return null;
  }

  public clearCityAggro(): void {
    this.alertedCities.clear();
  }

  public getNearestBossStatus(x: number, y: number, z: number): { name: string; hp: number; maxHp: number } | null {
    let best: CombatUnit | null = null;
    let bestD = 32;
    for (const u of this.units) {
      if (!u.alive || !u.isBoss) continue;
      const d = Math.hypot(u.pos.x - x, u.pos.y - y, u.pos.z - z);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    if (!best) return null;
    return {
      name: `Хранитель Лабиринта (${best.tier} ур.)`,
      hp: Math.ceil(best.hp),
      maxHp: best.maxHp,
    };
  }

  public applyElementalAoe(
    hitPos: THREE.Vector3,
    radius: number,
    damage: number,
    result: CombatFrameResult,
    element: CombatElement = 'arcane',
  ): void {
    for (const u of this.units) {
      if (!u.alive) continue;
      if (u.pos.distanceTo(hitPos) <= radius + 1.4) {
        this.damageUnit(u, damage, result, element);
      }
    }
    for (const t of this.turrets) {
      if (!t.alive) continue;
      if (t.pos.distanceTo(hitPos) <= radius + 1.6) {
        const mult = element === 'lightning' ? 1.3 : 1.0;
        this.damageTurret(t, damage * mult, result);
      }
    }
    for (const b of this.barriers.values()) {
      if (b.hp <= 0) continue;
      const d = b.center.distanceTo(hitPos);
      if (Math.abs(hitPos.y - b.center.y) < 24 && Math.abs(d - b.radius) <= radius * 0.45 + 1.2) {
        const mult = element === 'lightning' ? 1.3 : 1.0;
        b.hp = Math.max(0, b.hp - damage * mult);
        const name = this.provokeCity(b.cityId);
        if (name) result.provokedCityName = name;
      }
    }
  }

  private damageUnit(
    u: CombatUnit,
    amount: number,
    result: CombatFrameResult,
    element: CombatElement = 'arcane',
    isCrit = false,
  ): void {
    let mult = element === 'lightning' && u.archetype === 'golem' ? 1.3 : 1.0;
    if (isCrit) {
      mult *= 1.75;
      result.criticalHits += 1;
    }

    // Elemental Combo Reactions (Frost+Lightning = Superconduct, Fire+Lightning = Overload, Frost+Fire = Thermal Shock)
    let comboBonus = 0;
    if (element !== 'arcane' && u.primedElement && u.primedTimer > 0 && u.primedElement !== element) {
      const pair = `${u.primedElement}+${element}`;
      if (pair === 'frost+lightning' || pair === 'lightning+frost') {
        comboBonus = amount * 0.45 + 14;
        result.combosTriggered.push('Сверхпроводник');
        u.primedElement = null;
        u.primedTimer = 0;
      } else if (pair === 'fire+lightning' || pair === 'lightning+fire') {
        comboBonus = amount * 0.40 + 12;
        result.combosTriggered.push('Перегрузка');
        u.primedElement = null;
        u.primedTimer = 0;
      } else if (pair === 'frost+fire' || pair === 'fire+frost') {
        comboBonus = amount * 0.5 + 16;
        result.combosTriggered.push('Термошок');
        u.primedElement = null;
        u.primedTimer = 0;
      }
    } else if (element === 'fire' || element === 'frost' || element === 'lightning') {
      u.primedElement = element;
      u.primedTimer = 5.0;
    }

    u.hp -= amount * mult + comboBonus;
    u.hitFlash = 0.25;

    if (element === 'frost') {
      u.chillTimer = Math.max(u.chillTimer, 2.8);
    } else if (element === 'fire') {
      u.burnTimer = Math.max(u.burnTimer, 3.2);
      u.burnDps = Math.max(u.burnDps, 6.5);
    }

    if (u.faction === 'city_guard' && u.cityId) {
      const name = this.provokeCity(u.cityId);
      if (name) result.provokedCityName = name;
    }
    if (u.hp <= 0) {
      u.hp = 0;
      u.alive = false;
      u.burnTimer = 0;
      u.chillTimer = 0;
      u.primedElement = null;
      u.primedTimer = 0;
      u.group.visible = false;
      u.respawnTimer = u.faction === 'city_guard' ? 40 : 999999;
      result.xpGained += u.xpReward;
      result.defeatedCount += 1;

      if (u.faction === 'shrine_sentinel' && u.runeId) {
        const stillGuarded = this.units.some(
          (other) => other.alive && other.runeId === u.runeId && other.id !== u.id,
        );
        if (!stillGuarded) {
          result.unlockedRuneIds.push(u.runeId);
        }
      }
      if (u.faction === 'dungeon_guardian' && u.isBoss && u.dungeonId && u.runeId) {
        result.defeatedDungeonBosses.push({ dungeonId: u.dungeonId, runeId: u.runeId });
      }
    }
  }

  private damageTurret(t: ArcaneTurret, amount: number, result: CombatFrameResult): void {
    t.hp -= amount;
    const name = this.provokeCity(t.cityId);
    if (name) result.provokedCityName = name;
    if (t.hp <= 0) {
      t.hp = 0;
      t.alive = false;
      t.group.visible = false;
      result.xpGained += 45;
      result.defeatedCount += 1;
    }
  }

  public update(
    dt: number,
    elapsed: number,
    playerPos: THREE.Vector3,
    cameraPos: THREE.Vector3,
    projectiles: HeroProjectile[],
    dragonPos: THREE.Vector3,
    dragonBreathActive: boolean,
    dragonYaw: number,
    dragonPitch: number,
    dragonFireScale: number,
    dragonElement: CombatElement,
    worldCollision?: {
      resolveSolid?: (pos: THREE.Vector3, radius: number) => void;
      isBlockedPoint?: (x: number, y: number, z: number) => boolean;
      isBlockedSegment?: (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => boolean;
    },
    parryActive = false,
  ): CombatFrameResult {
    const result: CombatFrameResult = {
      playerDamageTaken: 0,
      damageSource: null,
      xpGained: 0,
      unlockedRuneIds: [],
      defeatedDungeonBosses: [],
      defeatedCount: 0,
      provokedCityName: null,
      criticalHits: 0,
      combosTriggered: [],
      parriedBolts: 0,
      crackedWallImpactPositions: [],
    };

    // Decay city alert timers
    for (const [cid, rem] of this.alertedCities.entries()) {
      const next = rem - dt;
      if (next <= 0) {
        this.alertedCities.delete(cid);
        const barrier = this.barriers.get(cid);
        if (barrier) barrier.hp = barrier.maxHp;
      } else {
        this.alertedCities.set(cid, next);
      }
    }

    // Dragon breath AOE damage along 3D dragon aim vector
    if (dragonBreathActive) {
      const cosP = Math.cos(dragonPitch);
      const bx = dragonPos.x + Math.sin(dragonYaw) * cosP * 14;
      const by = dragonPos.y + 1.2 - Math.sin(dragonPitch) * 14;
      const bz = dragonPos.z + Math.cos(dragonYaw) * cosP * 14;
      _dir.set(bx, by, bz);
      this.applyElementalAoe(_dir, 7.2 * dragonFireScale, 36 * dragonFireScale * dt, result, dragonElement);
      result.crackedWallImpactPositions.push({
        x: bx,
        y: by,
        z: bz,
        radius: 6.2 * dragonFireScale,
        damage: 45 * dragonFireScale * dt,
      });
    }

    // Player Heroine Spell Projectile Collisions (swept prevPos -> pos vs archetype hurtbox + crits + wall sweep)
    for (let i = 0; i < projectiles.length; i++) {
      const p = projectiles[i];
      if (!p.active) continue;

      const projElem = (p.element as CombatElement) ?? 'arcane';
      let hit = false;

      for (const u of this.units) {
        if (!u.alive) continue;
        const dims = unitHurtboxDims(u);
        const midY = u.pos.y + dims.height * 0.52;
        const bodyRadius = dims.radius + p.radius * 0.65;
        const distSq = distPointToSegmentSq(
          u.pos.x,
          midY,
          u.pos.z,
          p.prevPos.x,
          p.prevPos.y,
          p.prevPos.z,
          p.pos.x,
          p.pos.y,
          p.pos.z,
          _closestSegPt,
        );
        // Also test near upper & lower capsule bounds for tall golems/wardens
        const topDistSq = distPointToSegmentSq(
          u.pos.x,
          u.pos.y + dims.height * 0.85,
          u.pos.z,
          p.prevPos.x,
          p.prevPos.y,
          p.prevPos.z,
          p.pos.x,
          p.pos.y,
          p.pos.z,
        );
        if (Math.min(distSq, topDistSq) <= bodyRadius * bodyRadius) {
          _weakSpot.set(u.pos.x, u.pos.y + dims.weakOffsetY, u.pos.z);
          const critSq = distPointToSegmentSq(
            _weakSpot.x,
            _weakSpot.y,
            _weakSpot.z,
            p.prevPos.x,
            p.prevPos.y,
            p.prevPos.z,
            p.pos.x,
            p.pos.y,
            p.pos.z,
          );
          const isCrit = critSq <= (dims.weakRadius + p.radius * 0.35) ** 2;
          this.damageUnit(u, p.damage, result, projElem, isCrit);
          if (projElem !== 'arcane') {
            this.applyElementalAoe(_closestSegPt, 3.2, p.damage * 0.28, result, projElem);
          }
          hit = true;
          break;
        }
      }

      if (!hit) {
        for (const t of this.turrets) {
          if (!t.alive) continue;
          const tSq = distPointToSegmentSq(
            t.pos.x,
            t.pos.y,
            t.pos.z,
            p.prevPos.x,
            p.prevPos.y,
            p.prevPos.z,
            p.pos.x,
            p.pos.y,
            p.pos.z,
          );
          if (tSq <= (p.radius + 1.05) ** 2) {
            const mult = projElem === 'lightning' ? 1.3 : 1.0;
            this.damageTurret(t, p.damage * mult, result);
            hit = true;
            break;
          }
        }
      }

      if (!hit) {
        for (const b of this.barriers.values()) {
          if (b.hp <= 0) continue;
          const alerted = (this.alertedCities.get(b.cityId) ?? 0) > 0;
          if (!alerted) continue;
          const d = p.pos.distanceTo(b.center);
          if (Math.abs(d - b.radius) < 1.8) {
            const mult = projElem === 'lightning' ? 1.3 : 1.0;
            b.hp = Math.max(0, b.hp - p.damage * mult);
            hit = true;
            break;
          }
        }
      }

      const blockedWall = worldCollision?.isBlockedSegment
        ? worldCollision.isBlockedSegment(p.prevPos.x, p.prevPos.y, p.prevPos.z, p.pos.x, p.pos.y, p.pos.z)
        : worldCollision?.isBlockedPoint?.(p.pos.x, p.pos.y, p.pos.z);

      if (!hit && blockedWall) {
        result.crackedWallImpactPositions.push({
          x: p.pos.x,
          y: p.pos.y,
          z: p.pos.z,
          radius: 1.8,
          damage: p.damage,
        });
        hit = true;
      }

      if (!hit && p.pos.y > -8 && p.pos.y <= terrainHeightAt(p.pos.x, p.pos.z)) {
        result.crackedWallImpactPositions.push({
          x: p.pos.x,
          y: p.pos.y,
          z: p.pos.z,
          radius: 2.2,
          damage: p.damage * 0.7,
        });
        hit = true;
      }

      if (hit) {
        p.active = false;
        p.mesh.visible = false;
      }
    }

    // Update Combat Units AI (Patrol, Elemental Status, Hostile Tactics)
    for (let i = 0; i < this.units.length; i++) {
      const u = this.units[i];
      if (!u.alive) {
        if (u.faction === 'city_guard') {
          u.respawnTimer -= dt;
          if (u.respawnTimer <= 0) {
            u.alive = true;
            u.hp = u.maxHp;
            u.pos.set(u.homeX, u.homeY, u.homeZ);
            u.group.position.copy(u.pos);
            u.group.visible = true;
          }
        }
        continue;
      }

      if (u.primedTimer > 0) {
        u.primedTimer = Math.max(0, u.primedTimer - dt);
        if (u.primedTimer <= 0) u.primedElement = null;
      }

      // Burn DoT tick
      if (u.burnTimer > 0) {
        u.burnTimer -= dt;
        this.damageUnit(u, u.burnDps * dt, result, 'arcane');
        if (!u.alive) continue;
      }

      const chilled = u.chillTimer > 0;
      if (u.chillTimer > 0) u.chillTimer = Math.max(0, u.chillTimer - dt);
      const speedMult = chilled ? 0.56 : 1.0;
      const cdRate = chilled ? 0.65 : 1.0;

      if (u.hitFlash > 0) u.hitFlash -= dt;
      if (u.attackCooldown > 0) u.attackCooldown -= dt * cdRate;

      const distToPlayer = u.pos.distanceTo(playerPos);
      if (distToPlayer > 140) {
        u.group.visible = false;
        continue;
      }
      u.group.visible = true;

      const isCityHostile = u.faction === 'city_guard' && u.cityId ? (this.alertedCities.get(u.cityId) ?? 0) > 0 : false;
      const isAlwaysHostile = u.faction === 'shrine_sentinel' || u.faction === 'dungeon_guardian';
      const aggroRange = u.faction === 'dungeon_guardian' ? 24 : 36;
      const shouldAttack =
        (isCityHostile || isAlwaysHostile) &&
        distToPlayer <= aggroRange &&
        Math.abs(u.pos.y - playerPos.y) < 16;

      if (shouldAttack) {
        const dx = playerPos.x - u.pos.x;
        const dz = playerPos.z - u.pos.z;
        const horizDist = Math.hypot(dx, dz) || 0.001;
        u.yaw = Math.atan2(dx, dz);

        const baseSpd = u.archetype === 'golem' ? 3.8 : u.isBoss ? 5.2 : 4.7;
        const spd = baseSpd * speedMult;

        if (u.archetype === 'mage') {
          if (horizDist > 15.5) {
            u.pos.x += (dx / horizDist) * spd * dt;
            u.pos.z += (dz / horizDist) * spd * dt;
          } else if (horizDist < 6.5) {
            u.pos.x -= (dx / horizDist) * spd * 0.72 * dt;
            u.pos.z -= (dz / horizDist) * spd * 0.72 * dt;
          }
        } else if (horizDist > 2.3) {
          u.pos.x += (dx / horizDist) * spd * dt;
          u.pos.z += (dz / horizDist) * spd * dt;
        }

        if (u.faction === 'shrine_sentinel' && u.homeY < 45) {
          u.pos.y = Math.max(1.2, terrainHeightAt(u.pos.x, u.pos.z));
        }

        if (u.attackCooldown <= 0) {
          if (u.isBoss && horizDist > 3.6) {
            u.volleyCount += 1;
            const dmg = 14 + (u.tier - 1) * 3;
            const phase = u.hp < u.maxHp * 0.5 ? 2 : 1;
            if (u.volleyCount % 4 === 0 && phase === 2) {
              // Phase 2 enraged 5-bolt radial nova
              this.fireEnemyBoltSpread(
                u.pos.x,
                u.pos.y + 1.55,
                u.pos.z,
                playerPos,
                dmg * 0.85,
                [-0.42, -0.21, 0, 0.21, 0.42],
              );
              u.attackCooldown = 2.1;
            } else if (u.volleyCount % 3 === 0) {
              // 3-bolt fan volley
              this.fireEnemyBoltSpread(u.pos.x, u.pos.y + 1.45, u.pos.z, playerPos, dmg * 0.85, [-0.18, 0, 0.18]);
              u.attackCooldown = 1.9;
            } else {
              this.fireEnemyBolt(u.pos.x, u.pos.y + 1.45, u.pos.z, playerPos, dmg);
              u.attackCooldown = 1.4;
            }
          } else if (u.archetype === 'mage') {
            this.fireEnemyBolt(u.pos.x, u.pos.y + 1.35, u.pos.z, playerPos, 11 + (u.tier - 1) * 2);
            u.attackCooldown = 1.9;
          } else if (horizDist <= 3.1 && Math.abs(u.pos.y + 1.0 - playerPos.y) < 3.0) {
            result.playerDamageTaken += u.isBoss
              ? 18 + (u.tier - 1) * 3
              : u.archetype === 'golem'
                ? 14
                : 9;
            result.damageSource = u.isBoss
              ? 'Хранитель лабиринта'
              : u.faction === 'city_guard'
                ? 'Городская стража'
                : 'Страж руны';
            u.attackCooldown = 1.3;
            u.rightArm.rotation.x = -1.6;
          }
        }
      } else {
        u.patrolAngle += dt * 0.45 * speedMult;
        const targetX = u.homeX + Math.cos(u.patrolAngle) * u.patrolRadius;
        const targetZ = u.homeZ + Math.sin(u.patrolAngle) * u.patrolRadius;
        const dx = targetX - u.pos.x;
        const dz = targetZ - u.pos.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.25) {
          u.yaw = Math.atan2(dx, dz);
          u.pos.x += (dx / d) * 1.9 * speedMult * dt;
          u.pos.z += (dz / d) * 1.9 * speedMult * dt;
          if (u.faction === 'shrine_sentinel' && u.homeY < 45) {
            u.pos.y = Math.max(1.2, terrainHeightAt(u.pos.x, u.pos.z));
          }
        }
      }

      if (worldCollision?.resolveSolid) {
        _dir.set(u.pos.x, u.pos.y + 1.55, u.pos.z);
        worldCollision.resolveSolid(_dir, 0.55);
        u.pos.x = _dir.x;
        u.pos.z = _dir.z;
      }
      u.group.position.copy(u.pos);
      u.group.rotation.y = u.yaw;
      u.rightArm.rotation.x += (0 - u.rightArm.rotation.x) * Math.min(1, dt * 6);
      u.leftArm.rotation.x = Math.sin(elapsed * 4 + i) * 0.15;

      if (u.modelMotion) {
        u.modelMotion.mixer.update(dt);
        if (u.hitFlash > 0.24 && !u.modelMotion.oneShot) {
          u.modelMotion.play('hurt', true);
        } else if (u.rightArm.rotation.x < -0.7 && !u.modelMotion.oneShot) {
          u.modelMotion.play('slash', true);
        } else if (!u.modelMotion.oneShot) {
          const moving = shouldAttack ? distToPlayer > 3.1 : u.patrolRadius > 0;
          u.modelMotion.play(moving ? 'walk' : 'idle');
        }
      }

      const showBar = u.hp < u.maxHp || shouldAttack;
      u.hpBarGroup.visible = showBar;
      if (showBar) {
        const ratio = Math.max(0.02, u.hp / u.maxHp);
        u.hpBarFill.scale.x = ratio;
        u.hpBarFill.position.x = -(1 - ratio) * 0.52;
        u.hpBarGroup.lookAt(cameraPos);
      }
    }

    // Update City Arcane Turrets
    for (const t of this.turrets) {
      if (!t.alive) continue;
      if (t.cooldown > 0) t.cooldown -= dt;
      const alerted = (this.alertedCities.get(t.cityId) ?? 0) > 0;
      t.orbMat.color.setHex(alerted ? 0xf87171 : 0x38bdf8);
      t.head.rotation.y += dt * (alerted ? 2.5 : 0.7);
      if (alerted && t.cooldown <= 0 && t.pos.distanceTo(playerPos) < 58) {
        this.fireEnemyBolt(t.pos.x, t.pos.y, t.pos.z, playerPos, 13);
        t.cooldown = 1.45;
      }
    }

    // Update City Magic Barrier Domes
    for (const b of this.barriers.values()) {
      const alerted = (this.alertedCities.get(b.cityId) ?? 0) > 0;
      b.mesh.visible = b.hp > 0;
      if (b.hp > 0) {
        b.mat.color.setHex(alerted ? 0xf87171 : 0x38bdf8);
        b.mat.opacity = alerted ? 0.18 + Math.sin(elapsed * 8) * 0.05 : 0.035;
        b.mesh.rotation.y = elapsed * 0.08;
      }
    }

    // Update Enemy Projectiles (swept segment wall occlusion + shield parry reflection)
    for (let i = 0; i < this.enemyBolts.length; i++) {
      const eb = this.enemyBolts[i];
      if (!eb.active) continue;
      eb.life -= dt;
      if (eb.life <= 0) {
        eb.active = false;
        eb.mesh.visible = false;
        continue;
      }
      eb.prevPos.copy(eb.pos);
      eb.pos.addScaledVector(eb.vel, dt);
      eb.mesh.position.copy(eb.pos);

      const wallHit = worldCollision?.isBlockedSegment
        ? worldCollision.isBlockedSegment(eb.prevPos.x, eb.prevPos.y, eb.prevPos.z, eb.pos.x, eb.pos.y, eb.pos.z)
        : worldCollision?.isBlockedPoint?.(eb.pos.x, eb.pos.y, eb.pos.z);

      if (wallHit || (eb.pos.y > -8 && eb.pos.y <= terrainHeightAt(eb.pos.x, eb.pos.z))) {
        eb.active = false;
        eb.mesh.visible = false;
        continue;
      }

      if (eb.reflected) {
        let hitEnemy = false;
        for (const u of this.units) {
          if (!u.alive) continue;
          const dims = unitHurtboxDims(u);
          const sq = distPointToSegmentSq(
            u.pos.x,
            u.pos.y + dims.height * 0.55,
            u.pos.z,
            eb.prevPos.x,
            eb.prevPos.y,
            eb.prevPos.z,
            eb.pos.x,
            eb.pos.y,
            eb.pos.z,
          );
          if (sq <= (dims.radius + 0.55) ** 2) {
            this.damageUnit(u, eb.damage, result, 'arcane', true);
            hitEnemy = true;
            break;
          }
        }
        if (hitEnemy) {
          eb.active = false;
          eb.mesh.visible = false;
        }
        continue;
      }

      const playerHitSq = distPointToSegmentSq(
        playerPos.x,
        playerPos.y - 0.55,
        playerPos.z,
        eb.prevPos.x,
        eb.prevPos.y,
        eb.prevPos.z,
        eb.pos.x,
        eb.pos.y,
        eb.pos.z,
      );
      if (playerHitSq <= (parryActive ? 2.15 : 1.25) ** 2) {
        if (parryActive) {
          eb.reflected = true;
          eb.damage *= 1.5;
          eb.vel.multiplyScalar(-1.55);
          eb.life = 2.0;
          result.parriedBolts += 1;
        } else {
          result.playerDamageTaken += eb.damage;
          result.damageSource = 'Магический залп защиты';
          eb.active = false;
          eb.mesh.visible = false;
        }
      }
    }

    return result;
  }

  public getDebugHitboxesNear(
    x: number,
    y: number,
    z: number,
    maxDist = 72,
  ): {
    units: Array<{
      x: number;
      y: number;
      z: number;
      radius: number;
      height: number;
      weakY: number;
      weakRadius: number;
    }>;
    bolts: Array<{ x: number; y: number; z: number; radius: number }>;
  } {
    const units: Array<{
      x: number;
      y: number;
      z: number;
      radius: number;
      height: number;
      weakY: number;
      weakRadius: number;
    }> = [];
    for (const u of this.units) {
      if (!u.alive) continue;
      if (Math.hypot(u.pos.x - x, u.pos.z - z) > maxDist || Math.abs(u.pos.y - y) > 30) continue;
      const d = unitHurtboxDims(u);
      units.push({
        x: u.pos.x,
        y: u.pos.y,
        z: u.pos.z,
        radius: d.radius,
        height: d.height,
        weakY: u.pos.y + d.weakOffsetY,
        weakRadius: d.weakRadius,
      });
    }
    const bolts: Array<{ x: number; y: number; z: number; radius: number }> = [];
    for (const eb of this.enemyBolts) {
      if (!eb.active) continue;
      if (Math.hypot(eb.pos.x - x, eb.pos.z - z) <= maxDist) {
        bolts.push({ x: eb.pos.x, y: eb.pos.y, z: eb.pos.z, radius: 0.35 });
      }
    }
    return { units, bolts };
  }

  private fireEnemyBolt(ox: number, oy: number, oz: number, target: THREE.Vector3, damage: number): void {
    let slot = this.enemyBolts.find((b) => !b.active);
    if (!slot) slot = this.enemyBolts[0];
    slot.active = true;
    slot.reflected = false;
    slot.damage = damage;
    slot.life = 2.6;
    slot.pos.set(ox, oy, oz);
    slot.prevPos.set(ox, oy, oz);
    _dir.set(target.x - ox, target.y - 0.3 - oy, target.z - oz).normalize();
    slot.vel.copy(_dir).multiplyScalar(28);
    slot.mesh.position.copy(slot.pos);
    slot.mesh.visible = true;
  }

  private fireEnemyBoltSpread(
    ox: number,
    oy: number,
    oz: number,
    target: THREE.Vector3,
    damage: number,
    yawOffsets: number[],
  ): void {
    const baseDx = target.x - ox;
    const baseDz = target.z - oz;
    const baseDist = Math.hypot(baseDx, baseDz) || 1;
    const baseYaw = Math.atan2(baseDx, baseDz);

    for (const off of yawOffsets) {
      const yaw = baseYaw + off;
      _targetVec.set(ox + Math.sin(yaw) * baseDist, target.y, oz + Math.cos(yaw) * baseDist);
      this.fireEnemyBolt(ox, oy, oz, _targetVec, damage);
    }
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
