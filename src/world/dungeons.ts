import * as THREE from 'three';
import { CombatAndGuardsManager } from './combatAndGuards';
import { hash2D, terrainHeightAt } from './noise';
import { ProceduralTextures } from './textures';
import { DungeonSpec, DungeonTheme, WORLD_DUNGEONS } from './worldSites';

export interface DungeonPortal {
  dungeonId: string;
  dungeonName: string;
  direction: 'enter' | 'exit';
  x: number;
  y: number;
  z: number;
  destX: number;
  destY: number;
  destZ: number;
  padMesh: THREE.Mesh;
}

export interface DungeonInteractive {
  id: string;
  dungeonId: string;
  kind: 'chest' | 'brazier';
  x: number;
  y: number;
  z: number;
  cooldown: number;
  used: boolean;
  group: THREE.Group;
  glowMesh: THREE.Mesh;
  lidPivot?: THREE.Group;
}

interface MazeBoxCollider {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  minY: number;
  maxY: number;
  disabled?: boolean;
}

interface CrackedWall {
  id: string;
  dungeonId: string;
  x: number;
  y: number;
  z: number;
  hp: number;
  maxHp: number;
  broken: boolean;
  mesh: THREE.Mesh;
  seamMesh: THREE.Mesh;
  collider: MazeBoxCollider;
  stashMesh: THREE.Mesh;
  stashCollected: boolean;
}

interface FloorTrap {
  x: number;
  y: number;
  z: number;
  radius: number;
  phase: number;
  cooldown: number;
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
}

interface DungeonRuneAltar {
  dungeonId: string;
  runeId: string;
  x: number;
  y: number;
  z: number;
  unlocked: boolean;
  collected: boolean;
  group: THREE.Group;
  ring: THREE.Mesh;
  wardDome: THREE.Mesh;
}

interface DungeonSiteGroup {
  spec: DungeonSpec;
  surfGroup: THREE.Group;
  mazeGroup: THREE.Group;
}

interface ThemeMaterials {
  wallMat: THREE.MeshStandardMaterial;
  floorMat: THREE.MeshStandardMaterial;
  trimMat: THREE.MeshStandardMaterial;
  torchMat: THREE.MeshBasicMaterial;
  lightColor: number;
}

const WALL_HEIGHT = 6.2;

export class DungeonMazeManager {
  public readonly root = new THREE.Group();
  public readonly portals: DungeonPortal[] = [];

  private readonly siteGroups: DungeonSiteGroup[] = [];
  private readonly interactives: DungeonInteractive[] = [];
  private readonly wallColliders: MazeBoxCollider[] = [];
  private readonly crackedWalls: CrackedWall[] = [];
  private readonly floorTraps: FloorTrap[] = [];
  private readonly dungeonRunes: DungeonRuneAltar[] = [];
  private readonly collectedIds: Set<string>;
  private readonly disposables: Array<{ dispose: () => void }> = [];

  private readonly themeMats: Record<DungeonTheme, ThemeMaterials>;
  private readonly portalEnterMat: THREE.MeshStandardMaterial;
  private readonly portalExitMat: THREE.MeshStandardMaterial;
  private readonly runeCoreMat: THREE.MeshStandardMaterial;
  private readonly runeRingMat: THREE.MeshStandardMaterial;
  private readonly wardMat: THREE.MeshBasicMaterial;
  private readonly chestWoodMat: THREE.MeshStandardMaterial;
  private readonly chestGoldMat: THREE.MeshStandardMaterial;
  private readonly brazierFlameMat: THREE.MeshBasicMaterial;

  constructor(
    textures: ProceduralTextures,
    combat: CombatAndGuardsManager,
    collectedRuneIds: Set<string>,
    isSoftwareGl: boolean,
  ) {
    this.collectedIds = collectedRuneIds;

    this.themeMats = {
      crypt: {
        wallMat: new THREE.MeshStandardMaterial({
          map: textures.cryptBrick,
          normalMap: textures.cryptBrickNormal,
          aoMap: textures.cryptBrickAo,
          aoMapIntensity: 0.55,
          normalScale: new THREE.Vector2(1.4, 1.4),
          roughnessMap: textures.cryptBrickRoughness,
          color: 0x7b8494,
          roughness: 0.88,
          metalness: 0.12,
        }),
        floorMat: new THREE.MeshStandardMaterial({
          map: textures.runeStone,
          normalMap: textures.runeStoneNormal,
          roughnessMap: textures.runeStoneRoughness,
          color: 0x454d5a,
          roughness: 0.84,
          metalness: 0.18,
        }),
        trimMat: new THREE.MeshStandardMaterial({
          map: textures.armorMetal,
          normalMap: textures.armorMetalNormal,
          color: 0x8d7b54,
          roughness: 0.45,
          metalness: 0.65,
        }),
        torchMat: new THREE.MeshBasicMaterial({ color: 0xffb347 }),
        lightColor: 0xffa94d,
      },
      crystal: {
        wallMat: new THREE.MeshStandardMaterial({
          map: textures.rock,
          normalMap: textures.rockNormal,
          roughnessMap: textures.rockRoughness,
          color: 0x434a70,
          emissive: 0x10183a,
          emissiveIntensity: 0.35,
          roughness: 0.68,
          metalness: 0.25,
        }),
        floorMat: new THREE.MeshStandardMaterial({
          map: textures.runeStone,
          normalMap: textures.runeStoneNormal,
          roughnessMap: textures.runeStoneRoughness,
          color: 0x2c3c55,
          roughness: 0.56,
          metalness: 0.28,
        }),
        trimMat: new THREE.MeshStandardMaterial({
          map: textures.rock,
          normalMap: textures.rockNormal,
          roughnessMap: textures.rockRoughness,
          color: 0x67e8f9,
          emissive: 0x0284c7,
          emissiveIntensity: 0.9,
          roughness: 0.2,
          metalness: 0.35,
        }),
        torchMat: new THREE.MeshBasicMaterial({ color: 0x38bdf8 }),
        lightColor: 0x38bdf8,
      },
      obsidian: {
        wallMat: new THREE.MeshStandardMaterial({
          map: textures.obsidianBasalt,
          normalMap: textures.obsidianBasaltNormal,
          normalScale: new THREE.Vector2(1.5, 1.5),
          roughnessMap: textures.obsidianBasaltRoughness,
          color: 0x786876,
          emissive: 0x240b05,
          emissiveIntensity: 0.34,
          roughness: 0.78,
          metalness: 0.24,
        }),
        floorMat: new THREE.MeshStandardMaterial({
          map: textures.obsidianBasalt,
          normalMap: textures.obsidianBasaltNormal,
          roughnessMap: textures.obsidianBasaltRoughness,
          color: 0x564c58,
          roughness: 0.74,
          metalness: 0.28,
        }),
        trimMat: new THREE.MeshStandardMaterial({
          map: textures.obsidianBasalt,
          normalMap: textures.obsidianBasaltNormal,
          roughnessMap: textures.obsidianBasaltRoughness,
          color: 0xfb923c,
          emissive: 0xea580c,
          emissiveIntensity: 1.0,
          roughness: 0.35,
          metalness: 0.45,
        }),
        torchMat: new THREE.MeshBasicMaterial({ color: 0xf97316 }),
        lightColor: 0xfb923c,
      },
      frost: {
        wallMat: new THREE.MeshStandardMaterial({
          map: textures.frostBrick,
          normalMap: textures.frostBrickNormal,
          normalScale: new THREE.Vector2(1.35, 1.35),
          roughnessMap: textures.frostBrickRoughness,
          color: 0xb6d6ef,
          emissive: 0x0e253b,
          emissiveIntensity: 0.34,
          roughness: 0.36,
          metalness: 0.16,
        }),
        floorMat: new THREE.MeshStandardMaterial({
          map: textures.frostBrick,
          normalMap: textures.frostBrickNormal,
          roughnessMap: textures.frostBrickRoughness,
          color: 0x89aecb,
          roughness: 0.38,
          metalness: 0.22,
        }),
        trimMat: new THREE.MeshStandardMaterial({
          map: textures.frostBrick,
          normalMap: textures.frostBrickNormal,
          roughnessMap: textures.frostBrickRoughness,
          color: 0xbae6fd,
          emissive: 0x38bdf8,
          emissiveIntensity: 0.72,
          roughness: 0.22,
          metalness: 0.25,
        }),
        torchMat: new THREE.MeshBasicMaterial({ color: 0x7dd3fc }),
        lightColor: 0x7dd3fc,
      },
    };

    this.portalEnterMat = new THREE.MeshStandardMaterial({
      color: 0xa78bfa,
      emissive: 0x7c3aed,
      emissiveIntensity: 2.1,
      roughness: 0.2,
    });
    this.portalExitMat = new THREE.MeshStandardMaterial({
      color: 0x67e8f9,
      emissive: 0x06b6d4,
      emissiveIntensity: 2.0,
      roughness: 0.2,
    });
    this.runeCoreMat = new THREE.MeshStandardMaterial({
      color: 0xfde68a,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.4,
      roughness: 0.16,
      metalness: 0.65,
    });
    this.runeRingMat = new THREE.MeshStandardMaterial({
      color: 0x7dd3fc,
      emissive: 0x0ea5e9,
      emissiveIntensity: 1.7,
      roughness: 0.2,
    });
    this.wardMat = new THREE.MeshBasicMaterial({
      color: 0xf87171,
      wireframe: true,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this.chestWoodMat = new THREE.MeshStandardMaterial({
      map: textures.carvedTimber,
      normalMap: textures.carvedTimberNormal,
      roughnessMap: textures.carvedTimberRoughness,
      color: 0x9b6e47,
      roughness: 0.74,
      metalness: 0.08,
    });
    this.chestGoldMat = new THREE.MeshStandardMaterial({
      map: textures.armorMetal,
      normalMap: textures.armorMetalNormal,
      color: 0xe6b95c,
      roughness: 0.28,
      metalness: 0.85,
    });
    this.brazierFlameMat = new THREE.MeshBasicMaterial({ color: 0x34d399 });

    for (const tm of Object.values(this.themeMats)) {
      this.disposables.push(tm.wallMat, tm.floorMat, tm.trimMat, tm.torchMat);
    }
    this.disposables.push(
      this.portalEnterMat,
      this.portalExitMat,
      this.runeCoreMat,
      this.runeRingMat,
      this.wardMat,
      this.chestWoodMat,
      this.chestGoldMat,
      this.brazierFlameMat,
    );

    for (const dng of WORLD_DUNGEONS) {
      this.buildDungeonSite(dng, combat, isSoftwareGl);
    }
  }

  private addGeo<T extends THREE.BufferGeometry>(g: T): T {
    const uv = g.getAttribute('uv');
    if (uv && !g.getAttribute('uv2')) g.setAttribute('uv2', uv.clone());
    this.disposables.push(g);
    return g;
  }

  private generateMazeGrid(n: number, seed: number): {
    grid: number[][];
    alcoveChestCell: [number, number];
    brazierCell: [number, number];
    crackedCells: Array<[number, number]>;
  } {
    // 1 = solid stone wall, 0 = walkable corridor
    const grid: number[][] = Array.from({ length: n }, () => Array<number>(n).fill(1));
    let rng = seed;
    const nextRand = () => {
      rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
      return rng / 4294967296;
    };

    const stack: Array<[number, number]> = [[1, 1]];
    grid[1][1] = 0;

    const dirs: Array<[number, number]> = [
      [0, -2],
      [2, 0],
      [0, 2],
      [-2, 0],
    ];

    while (stack.length > 0) {
      const [cx, cz] = stack[stack.length - 1];
      const candidates: Array<[number, number, number, number]> = [];
      for (const [dx, dz] of dirs) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (nx > 0 && nx < n - 1 && nz > 0 && nz < n - 1 && grid[nz][nx] === 1) {
          candidates.push([nx, nz, cx + dx / 2, cz + dz / 2]);
        }
      }
      if (candidates.length === 0) {
        stack.pop();
      } else {
        const pick = candidates[Math.floor(nextRand() * candidates.length)];
        grid[pick[3]][pick[2]] = 0;
        grid[pick[1]][pick[0]] = 0;
        stack.push([pick[0], pick[1]]);
      }
    }

    // 3x3 Boss Vault near far corner (n - 4 .. n - 2)
    for (let z = n - 4; z <= n - 2; z++) {
      for (let x = n - 4; x <= n - 2; x++) {
        if (x > 0 && z > 0) grid[z][x] = 0;
      }
    }

    // 2x2 Treasure Alcove in upper-right wing
    const alcX = Math.max(2, n - 4);
    const alcZ = 1;
    for (let z = alcZ; z <= alcZ + 1; z++) {
      for (let x = alcX; x <= Math.min(n - 2, alcX + 1); x++) {
        grid[z][x] = 0;
      }
    }
    grid[alcZ][Math.max(1, alcX - 1)] = 0;

    // 2x2 Sanctuary Brazier Alcove in lower-left wing
    const brX = 1;
    const brZ = Math.max(2, n - 4);
    for (let z = brZ; z <= Math.min(n - 2, brZ + 1); z++) {
      for (let x = brX; x <= brX + 1; x++) {
        grid[z][x] = 0;
      }
    }
    grid[Math.max(1, brZ - 1)][brX] = 0;

    // Extra corridor loops for tactical flanking
    for (let i = 0; i < 5; i++) {
      const rx = 2 + Math.floor(nextRand() * (n - 4));
      const rz = 2 + Math.floor(nextRand() * (n - 4));
      if ((rx % 2 === 1 || rz % 2 === 1) && rx > 0 && rz > 0 && rx < n - 1 && rz < n - 1) {
        grid[rz][rx] = 0;
      }
    }

    // Pick 1-2 breakable cracked interior walls separating walkable corridors
    const crackedCells: Array<[number, number]> = [];
    for (let z = 2; z <= n - 3 && crackedCells.length < 2; z++) {
      for (let x = 2; x <= n - 3 && crackedCells.length < 2; x++) {
        if (grid[z][x] !== 1) continue;
        const horizSplit = grid[z][x - 1] === 0 && grid[z][x + 1] === 0;
        const vertSplit = grid[z - 1][x] === 0 && grid[z + 1][x] === 0;
        if ((horizSplit || vertSplit) && hash2D(x + seed, z, 919) > 0.45) {
          crackedCells.push([x, z]);
        }
      }
    }

    return {
      grid,
      alcoveChestCell: [Math.min(n - 2, alcX + 1), alcZ],
      brazierCell: [brX, Math.min(n - 2, brZ + 1)],
      crackedCells,
    };
  }

  private buildDungeonSite(
    dng: DungeonSpec,
    combat: CombatAndGuardsManager,
    isSoftwareGl: boolean,
  ): void {
    const theme = this.themeMats[dng.theme];

    // 1. Surface Stone Crypt Portal Gatehouse
    const surf = new THREE.Group();
    surf.position.set(dng.entranceX, dng.entranceY, dng.entranceZ);
    this.root.add(surf);

    const plinth = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(6.5, 7.8, 0.75, 10)), theme.wallMat);
    plinth.position.y = 0.25;
    surf.add(plinth);

    for (const side of [-1, 1]) {
      const pillar = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(1.5, 5.4, 1.5)), theme.wallMat);
      pillar.position.set(side * 3.2, 2.7, -1.6);
      pillar.castShadow = !isSoftwareGl;
      surf.add(pillar);

      const trim = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(0.42, 0)), theme.trimMat);
      trim.position.set(side * 3.2, 5.7, -1.6);
      surf.add(trim);

      const px = dng.entranceX + side * 3.2;
      const py = dng.entranceY + 2.7;
      const pz = dng.entranceZ - 1.6;
      this.wallColliders.push({
        minX: px - 0.75,
        maxX: px + 0.75,
        minY: py - 2.7,
        maxY: py + 2.7,
        minZ: pz - 0.75,
        maxZ: pz + 0.75,
      });
    }
    const arch = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(8.4, 1.5, 2.0)), theme.wallMat);
    arch.position.set(0, 5.6, -1.6);
    surf.add(arch);

    const enterPad = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(2.1, 2.4, 0.25, 20)), this.portalEnterMat);
    enterPad.position.set(0, 0.65, 0);
    surf.add(enterPad);

    // 2. Subterranean Maze Structure
    const { grid, alcoveChestCell, brazierCell, crackedCells } = this.generateMazeGrid(dng.gridSize, dng.seed);
    const crackedSet = new Set(crackedCells.map(([cx, cz]) => `${cx},${cz}`));
    const totalSpan = dng.gridSize * dng.cellSize;
    const halfSpan = totalSpan * 0.5;

    const mazeGroup = new THREE.Group();
    mazeGroup.position.set(dng.mazeCenterX, dng.mazeFloorY, dng.mazeCenterZ);
    this.root.add(mazeGroup);
    this.siteGroups.push({ spec: dng, surfGroup: surf, mazeGroup });

    // Sealed Floor & Ceiling Slabs
    const floor = new THREE.Mesh(
      this.addGeo(new THREE.BoxGeometry(totalSpan + 6, 1.4, totalSpan + 6)),
      theme.floorMat,
    );
    floor.position.y = -0.7;
    floor.receiveShadow = !isSoftwareGl;
    mazeGroup.add(floor);

    const ceiling = new THREE.Mesh(
      this.addGeo(new THREE.BoxGeometry(totalSpan + 6, 1.4, totalSpan + 6)),
      theme.wallMat,
    );
    ceiling.position.y = WALL_HEIGHT + 0.7;
    mazeGroup.add(ceiling);

    const cellToWorld = (gx: number, gz: number) => ({
      x: dng.mazeCenterX - halfSpan + (gx + 0.5) * dng.cellSize,
      z: dng.mazeCenterZ - halfSpan + (gz + 0.5) * dng.cellSize,
      lx: -halfSpan + (gx + 0.5) * dng.cellSize,
      lz: -halfSpan + (gz + 0.5) * dng.cellSize,
    });

    const wallGeo = this.addGeo(new THREE.BoxGeometry(dng.cellSize, WALL_HEIGHT, dng.cellSize));
    const pillarTrimGeo = this.addGeo(new THREE.BoxGeometry(dng.cellSize + 0.25, 0.55, dng.cellSize + 0.25));
    const seamGeo = this.addGeo(new THREE.BoxGeometry(dng.cellSize + 0.14, 0.28, dng.cellSize + 0.14));
    const torchGeo = this.addGeo(new THREE.SphereGeometry(0.24, 6, 6));
    const crystalTrimGeo = this.addGeo(new THREE.OctahedronGeometry(0.45, 0));
    const trapGeo = this.addGeo(new THREE.CylinderGeometry(1.75, 1.85, 0.08, 16));

    let openCount = 0;
    for (let gz = 0; gz < dng.gridSize; gz++) {
      for (let gx = 0; gx < dng.gridSize; gx++) {
        const pos = cellToWorld(gx, gz);
        if (grid[gz][gx] === 1) {
          const isCracked = crackedSet.has(`${gx},${gz}`);
          const wall = new THREE.Mesh(wallGeo, theme.wallMat);
          wall.position.set(pos.lx, WALL_HEIGHT * 0.5, pos.lz);
          mazeGroup.add(wall);

          const collider: MazeBoxCollider = {
            minX: pos.x - dng.cellSize * 0.5,
            maxX: pos.x + dng.cellSize * 0.5,
            minZ: pos.z - dng.cellSize * 0.5,
            maxZ: pos.z + dng.cellSize * 0.5,
            minY: dng.mazeFloorY - 1,
            maxY: dng.mazeFloorY + WALL_HEIGHT,
          };
          this.wallColliders.push(collider);

          if (isCracked) {
            const cwId = `cracked_${dng.id}_${gx}_${gz}`;
            const broken = this.collectedIds.has(cwId);
            const stashId = `stash_${cwId}`;
            const stashCollected = this.collectedIds.has(stashId);

            const seamMesh = new THREE.Mesh(seamGeo, this.emberMatSafe());
            seamMesh.position.set(pos.lx, 2.3, pos.lz);
            seamMesh.rotation.z = 0.24;
            mazeGroup.add(seamMesh);

            const stashMesh = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(0.55, 0)), this.runeCoreMat);
            stashMesh.position.set(pos.lx, 1.25, pos.lz);
            stashMesh.visible = broken && !stashCollected;
            mazeGroup.add(stashMesh);

            if (broken) {
              wall.visible = false;
              seamMesh.visible = false;
              collider.disabled = true;
            }

            this.crackedWalls.push({
              id: cwId,
              dungeonId: dng.id,
              x: pos.x,
              y: dng.mazeFloorY,
              z: pos.z,
              hp: 55,
              maxHp: 55,
              broken,
              mesh: wall,
              seamMesh,
              collider,
              stashMesh,
              stashCollected,
            });
          } else if ((gx + gz) % 4 === 0) {
            const cap = new THREE.Mesh(pillarTrimGeo, theme.trimMat);
            cap.position.set(pos.lx, WALL_HEIGHT - 0.35, pos.lz);
            mazeGroup.add(cap);
          }
        } else {
          openCount++;
          const isStart = gx === 1 && gz === 1;
          const isBossRoom = gx >= dng.gridSize - 4 && gz >= dng.gridSize - 4;
          const isAlcove =
            (gx === alcoveChestCell[0] && gz === alcoveChestCell[1]) ||
            (gx === brazierCell[0] && gz === brazierCell[1]);

          if (openCount % 4 === 0) {
            const torch = new THREE.Mesh(torchGeo, theme.torchMat);
            torch.position.set(pos.lx, 4.1, pos.lz);
            mazeGroup.add(torch);

            if (dng.theme === 'crystal' || dng.theme === 'frost') {
              const spire = new THREE.Mesh(crystalTrimGeo, theme.trimMat);
              spire.scale.set(0.65, 1.8, 0.65);
              spire.position.set(pos.lx, 4.8, pos.lz);
              mazeGroup.add(spire);
            }

            if (!isSoftwareGl && openCount % 12 === 0) {
              const pt = new THREE.PointLight(theme.lightColor, 11, 24, 1.45);
              pt.position.set(pos.lx, 4.3, pos.lz);
              mazeGroup.add(pt);
            }
          }

          // Floor Rune Traps in mid corridors
          if (!isStart && !isBossRoom && !isAlcove && hash2D(gx + dng.seed, gz, 519) > 0.85) {
            const tMat = new THREE.MeshBasicMaterial({ color: 0xf87171, transparent: true, opacity: 0.72 });
            this.disposables.push(tMat);
            const tMesh = new THREE.Mesh(trapGeo, tMat);
            tMesh.position.set(pos.lx, 0.05, pos.lz);
            mazeGroup.add(tMesh);
            this.floorTraps.push({
              x: pos.x,
              y: dng.mazeFloorY,
              z: pos.z,
              radius: 1.85,
              phase: hash2D(gx, gz, 99) * Math.PI * 2,
              cooldown: 0,
              mesh: tMesh,
              mat: tMat,
            });
          }

          // Corridor Guardians (scaled with dungeon tier)
          if (!isStart && !isBossRoom && !isAlcove && hash2D(gx, gz + dng.seed, 811) > 0.84) {
            combat.spawnUnit({
              id: `dng_guard_${dng.id}_${gx}_${gz}`,
              faction: 'dungeon_guardian',
              archetype: openCount % 3 === 0 ? 'golem' : openCount % 2 === 0 ? 'knight' : 'mage',
              dungeonId: dng.id,
              tier: dng.tier,
              x: pos.x,
              y: dng.mazeFloorY,
              z: pos.z,
              patrolRadius: 2.0,
              isSoftwareGl,
            });
          }
        }
      }
    }

    // Entry Chamber Return Portal at (1, 1)
    const startCell = cellToWorld(1, 1);
    const exitPad = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(1.9, 2.2, 0.25, 20)), this.portalExitMat);
    exitPad.position.set(startCell.lx, 0.12, startCell.lz);
    mazeGroup.add(exitPad);

    this.portals.push({
      dungeonId: dng.id,
      dungeonName: dng.name,
      direction: 'enter',
      x: dng.entranceX,
      y: dng.entranceY + 0.65,
      z: dng.entranceZ,
      destX: startCell.x,
      destY: dng.mazeFloorY + 1.85,
      destZ: startCell.z,
      padMesh: enterPad,
    });
    const exitY = Math.max(dng.entranceY, terrainHeightAt(dng.entranceX, dng.entranceZ + 4.8)) + 2.1;
    this.portals.push({
      dungeonId: dng.id,
      dungeonName: dng.name,
      direction: 'exit',
      x: startCell.x,
      y: dng.mazeFloorY,
      z: startCell.z,
      destX: dng.entranceX,
      destY: exitY,
      destZ: dng.entranceZ + 4.8,
      padMesh: exitPad,
    });

    // Interactive Treasure Chest in Alcove
    const chestPos = cellToWorld(alcoveChestCell[0], alcoveChestCell[1]);
    const chestId = `chest_${dng.id}`;
    const chestUsed = this.collectedIds.has(chestId);
    const chestGroup = new THREE.Group();
    chestGroup.position.set(chestPos.lx, 0, chestPos.lz);
    const chestBase = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(1.5, 0.72, 1.0)), this.chestWoodMat);
    chestBase.position.y = 0.36;
    const chestTrim = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(1.56, 0.18, 1.06)), this.chestGoldMat);
    chestTrim.position.y = 0.68;
    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.72, -0.5);
    const lid = new THREE.Mesh(this.addGeo(new THREE.BoxGeometry(1.52, 0.34, 1.02)), this.chestGoldMat);
    lid.position.set(0, 0.16, 0.5);
    lidPivot.add(lid);
    if (chestUsed) lidPivot.rotation.x = -1.1;
    const chestGlow = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(0.32, 0)), this.runeCoreMat);
    chestGlow.position.y = 1.45;
    chestGlow.visible = !chestUsed;
    chestGroup.add(chestBase, chestTrim, lidPivot, chestGlow);
    mazeGroup.add(chestGroup);

    this.interactives.push({
      id: chestId,
      dungeonId: dng.id,
      kind: 'chest',
      x: chestPos.x,
      y: dng.mazeFloorY,
      z: chestPos.z,
      cooldown: 0,
      used: chestUsed,
      group: chestGroup,
      glowMesh: chestGlow,
      lidPivot,
    });

    // Interactive Healing Brazier in Second Alcove
    const brPos = cellToWorld(brazierCell[0], brazierCell[1]);
    const brazierId = `brazier_${dng.id}`;
    const brGroup = new THREE.Group();
    brGroup.position.set(brPos.lx, 0, brPos.lz);
    const bowl = new THREE.Mesh(this.addGeo(new THREE.CylinderGeometry(1.05, 0.65, 1.1, 10)), theme.wallMat);
    bowl.position.y = 0.55;
    const rim = new THREE.Mesh(this.addGeo(new THREE.TorusGeometry(0.95, 0.12, 8, 16)), theme.trimMat);
    rim.rotation.x = Math.PI * 0.5;
    rim.position.y = 1.1;
    const flame = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(0.45, 0)), this.brazierFlameMat);
    flame.scale.set(0.85, 1.45, 0.85);
    flame.position.y = 1.55;
    brGroup.add(bowl, rim, flame);
    mazeGroup.add(brGroup);

    this.interactives.push({
      id: brazierId,
      dungeonId: dng.id,
      kind: 'brazier',
      x: brPos.x,
      y: dng.mazeFloorY,
      z: brPos.z,
      cooldown: 0,
      used: false,
      group: brGroup,
      glowMesh: flame,
    });

    // Boss Chamber Warden & Vault Rune at (n - 3, n - 3) center of 3x3 boss room
    const bossCell = cellToWorld(dng.gridSize - 3, dng.gridSize - 3);
    const bossCollected = this.collectedIds.has(dng.runeId);

    const rGroup = new THREE.Group();
    rGroup.position.set(bossCell.lx, 1.5, bossCell.lz);
    const core = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(0.68, 0)), this.runeCoreMat);
    const ring = new THREE.Mesh(this.addGeo(new THREE.TorusGeometry(1.18, 0.09, 8, 24)), this.runeRingMat);
    const wardDome = new THREE.Mesh(this.addGeo(new THREE.OctahedronGeometry(2.15, 1)), this.wardMat);
    rGroup.add(core, ring, wardDome);
    rGroup.visible = !bossCollected;
    mazeGroup.add(rGroup);

    if (!isSoftwareGl) {
      const bossLight = new THREE.PointLight(theme.lightColor, 18, 28, 1.35);
      bossLight.position.set(bossCell.lx, 4.4, bossCell.lz);
      mazeGroup.add(bossLight);
    }

    this.dungeonRunes.push({
      dungeonId: dng.id,
      runeId: dng.runeId,
      x: bossCell.x,
      y: dng.mazeFloorY,
      z: bossCell.z,
      unlocked: false,
      collected: bossCollected,
      group: rGroup,
      ring,
      wardDome,
    });

    if (!bossCollected) {
      combat.spawnUnit({
        id: `dng_boss_${dng.id}`,
        faction: 'dungeon_guardian',
        archetype: 'warden',
        dungeonId: dng.id,
        runeId: dng.runeId,
        tier: dng.tier,
        isBoss: true,
        x: bossCell.x - 2.8,
        y: dng.mazeFloorY,
        z: bossCell.z - 2.8,
        patrolRadius: 3.0,
        isSoftwareGl,
      });
    }
  }

  public getNearestInteractive(x: number, y: number, z: number, maxDist = 3.8): DungeonInteractive | null {
    let best: DungeonInteractive | null = null;
    let bestD = maxDist;
    for (const item of this.interactives) {
      if (item.kind === 'chest' && item.used) continue;
      const d = Math.hypot(item.x - x, item.z - z);
      if (d < bestD && Math.abs(item.y + 1.2 - y) < 4.0) {
        bestD = d;
        best = item;
      }
    }
    return best;
  }

  public activateInteractive(id: string): {
    status: 'none' | 'chest' | 'brazier' | 'cooldown';
    cooldownLeft?: number;
  } {
    const item = this.interactives.find((it) => it.id === id);
    if (!item) return { status: 'none' };

    if (item.kind === 'chest') {
      if (item.used) return { status: 'none' };
      item.used = true;
      item.glowMesh.visible = false;
      if (item.lidPivot) item.lidPivot.rotation.x = -1.1;
      this.collectedIds.add(item.id);
      return { status: 'chest' };
    }

    if (item.cooldown > 0) {
      return { status: 'cooldown', cooldownLeft: Math.ceil(item.cooldown) };
    }
    item.cooldown = 45;
    item.glowMesh.visible = false;
    return { status: 'brazier' };
  }

  public unlockDungeonRune(dungeonId: string): void {
    const r = this.dungeonRunes.find((dr) => dr.dungeonId === dungeonId);
    if (r) {
      r.unlocked = true;
      r.wardDome.visible = false;
    }
  }

  public tryCollectDungeonRune(x: number, y: number, z: number): { status: 'none' | 'locked' | 'collected'; id?: string } {
    for (const r of this.dungeonRunes) {
      if (r.collected) continue;
      if (Math.hypot(r.x - x, r.z - z) < 4.0 && Math.abs(r.y + 1.5 - y) < 4.5) {
        if (!r.unlocked) return { status: 'locked', id: r.runeId };
        r.collected = true;
        r.group.visible = false;
        this.collectedIds.add(r.runeId);
        return { status: 'collected', id: r.runeId };
      }
    }
    return { status: 'none' };
  }

  public getNearestPortal(x: number, y: number, z: number, maxDist = 4.2): DungeonPortal | null {
    let best: DungeonPortal | null = null;
    let bestD = maxDist;
    for (const p of this.portals) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD && Math.abs(p.y + 1.2 - y) < 4.5) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  public getWalkableFloorAt(x: number, y: number, z: number): number | null {
    for (const dng of WORLD_DUNGEONS) {
      if (y < dng.mazeFloorY - 4 || y > dng.mazeFloorY + 9) continue;
      const halfSpan = dng.gridSize * dng.cellSize * 0.5 + 3;
      if (Math.abs(x - dng.mazeCenterX) <= halfSpan && Math.abs(z - dng.mazeCenterZ) <= halfSpan) {
        return dng.mazeFloorY;
      }
    }
    return null;
  }

  public getDungeonAt(x: number, y: number, z: number): DungeonSpec | null {
    for (const dng of WORLD_DUNGEONS) {
      if (y < dng.mazeFloorY - 4 || y > dng.mazeFloorY + 9) continue;
      const halfSpan = dng.gridSize * dng.cellSize * 0.5 + 3;
      if (Math.abs(x - dng.mazeCenterX) <= halfSpan && Math.abs(z - dng.mazeCenterZ) <= halfSpan) {
        return dng;
      }
    }
    return null;
  }

  public resolveVerticalBounds(pos: THREE.Vector3): boolean {
    const dng = this.getDungeonAt(pos.x, pos.y, pos.z);
    if (!dng) return false;
    const maxEyeY = dng.mazeFloorY + WALL_HEIGHT - 0.45;
    if (pos.y > maxEyeY) {
      pos.y = maxEyeY;
      return true;
    }
    return false;
  }

  public resolveHorizontalCollision(pos: THREE.Vector3, radius: number): void {
    const feetY = pos.y - 1.55;
    const headY = pos.y + 0.12;
    for (let i = 0; i < this.wallColliders.length; i++) {
      const b = this.wallColliders[i];
      if (b.disabled) continue;
      if (headY < b.minY || feetY > b.maxY) continue;
      const minX = b.minX - radius;
      const maxX = b.maxX + radius;
      const minZ = b.minZ - radius;
      const maxZ = b.maxZ + radius;
      if (pos.x > minX && pos.x < maxX && pos.z > minZ && pos.z < maxZ) {
        const dl = pos.x - minX;
        const dr = maxX - pos.x;
        const dt = pos.z - minZ;
        const db = maxZ - pos.z;
        const m = Math.min(dl, dr, dt, db);
        if (m === dl) pos.x = minX;
        else if (m === dr) pos.x = maxX;
        else if (m === dt) pos.z = minZ;
        else pos.z = maxZ;
      }
    }
  }

  public isPointBlocked(x: number, y: number, z: number, pad = 0.25): boolean {
    for (let i = 0; i < this.wallColliders.length; i++) {
      const b = this.wallColliders[i];
      if (b.disabled) continue;
      if (
        x >= b.minX - pad &&
        x <= b.maxX + pad &&
        y >= b.minY - pad &&
        y <= b.maxY + pad &&
        z >= b.minZ - pad &&
        z <= b.maxZ + pad
      ) {
        return true;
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
    pad = 0.25,
  ): boolean {
    const dist = Math.hypot(bx - ax, by - ay, bz - az);
    const steps = Math.max(1, Math.min(12, Math.ceil(dist / 0.85)));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      if (this.isPointBlocked(ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t, pad)) {
        return true;
      }
    }
    return false;
  }

  public damageCrackedWallsAt(x: number, y: number, z: number, radius: number, damage: number): { broken: boolean; x?: number; y?: number; z?: number } {
    for (const cw of this.crackedWalls) {
      if (cw.broken) continue;
      if (Math.hypot(cw.x - x, cw.z - z) <= radius + 3.1 && y >= cw.y - 1 && y <= cw.y + WALL_HEIGHT + 1) {
        cw.hp -= damage;
        if (cw.hp <= 0) {
          cw.broken = true;
          cw.mesh.visible = false;
          cw.seamMesh.visible = false;
          cw.collider.disabled = true;
          cw.stashMesh.visible = !cw.stashCollected;
          this.collectedIds.add(cw.id);
          return { broken: true, x: cw.x, y: cw.y + 1.2, z: cw.z };
        }
      }
    }
    return { broken: false };
  }

  public tryCollectSecretStash(x: number, y: number, z: number): boolean {
    for (const cw of this.crackedWalls) {
      if (!cw.broken || cw.stashCollected) continue;
      if (Math.hypot(cw.x - x, cw.z - z) <= 2.4 && Math.abs(cw.y + 1.2 - y) <= 3.0) {
        cw.stashCollected = true;
        cw.stashMesh.visible = false;
        this.collectedIds.add(`stash_${cw.id}`);
        return true;
      }
    }
    return false;
  }

  public getColliderSnapshotsNear(x: number, y: number, z: number, maxDist = 72): MazeBoxCollider[] {
    return this.wallColliders.filter(
      (b) => !b.disabled && Math.hypot((b.minX + b.maxX) * 0.5 - x, (b.minZ + b.maxZ) * 0.5 - z) <= maxDist && y >= b.minY - 22 && y <= b.maxY + 22,
    );
  }

  private emberMatSafe(): THREE.MeshBasicMaterial {
    if (!this.crackedSeamMat) {
      this.crackedSeamMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true });
      this.disposables.push(this.crackedSeamMat);
    }
    return this.crackedSeamMat;
  }

  private crackedSeamMat: THREE.MeshBasicMaterial | null = null;

  public update(dt: number, elapsed: number, playerPos: THREE.Vector3): { trapDamage: number } {
    let trapDamage = 0;

    for (const sg of this.siteGroups) {
      const distGate = Math.hypot(sg.spec.entranceX - playerPos.x, sg.spec.entranceZ - playerPos.z);
      const distMaze = Math.hypot(sg.spec.mazeCenterX - playerPos.x, sg.spec.mazeCenterZ - playerPos.z);
      sg.surfGroup.visible = distGate < 360 && playerPos.y > -20;
      sg.mazeGroup.visible = distMaze < 220 && playerPos.y < -10;
    }

    for (const p of this.portals) {
      p.padMesh.rotation.y = elapsed * 1.1;
    }

    for (const item of this.interactives) {
      if (item.kind === 'chest') {
        if (!item.used) {
          item.glowMesh.rotation.y = elapsed * 2.0;
          item.glowMesh.position.y = 1.45 + Math.sin(elapsed * 2.6 + item.x) * 0.14;
        }
      } else {
        if (item.cooldown > 0) {
          item.cooldown = Math.max(0, item.cooldown - dt);
          if (item.cooldown <= 0) {
            item.glowMesh.visible = true;
          }
        }
        if (item.glowMesh.visible) {
          item.glowMesh.rotation.y = elapsed * 2.2;
          item.glowMesh.scale.y = 1.35 + Math.sin(elapsed * 7 + item.z) * 0.18;
        }
      }
    }

    for (const r of this.dungeonRunes) {
      if (r.collected) continue;
      r.group.position.y = 1.5 + Math.sin(elapsed * 2.2) * 0.2;
      r.group.rotation.y = elapsed * 1.1;
      r.ring.rotation.z = elapsed * 1.6;
      r.wardDome.visible = !r.unlocked;
      r.wardDome.rotation.y = -elapsed * 0.7;
    }

    for (const trap of this.floorTraps) {
      if (trap.cooldown > 0) trap.cooldown -= dt;
      const pulse = Math.sin(elapsed * 3.2 + trap.phase) * 0.5 + 0.5;
      const armed = pulse > 0.38;
      trap.mat.color.setHex(armed ? 0xf87171 : 0x78350f);
      trap.mat.opacity = armed ? 0.85 : 0.32;

      if (
        armed &&
        trap.cooldown <= 0 &&
        Math.hypot(playerPos.x - trap.x, playerPos.z - trap.z) <= trap.radius &&
        Math.abs(playerPos.y - 1.62 - trap.y) < 1.8
      ) {
        trap.cooldown = 1.6;
        trapDamage += 14;
      }
    }

    for (const cw of this.crackedWalls) {
      if (cw.broken && !cw.stashCollected) {
        cw.stashMesh.rotation.y = elapsed * 2.4;
        cw.stashMesh.position.y = 1.25 + Math.sin(elapsed * 3.1 + cw.x) * 0.16;
      }
    }

    return { trapDamage };
  }

  public dispose(): void {
    for (const d of this.disposables) d.dispose();
  }
}
