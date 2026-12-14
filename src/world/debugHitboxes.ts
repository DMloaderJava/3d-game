import * as THREE from 'three';
import { CityWorldManager } from './cities';
import { InfiniteWorldChunks } from './chunks';
import { CombatAndGuardsManager } from './combatAndGuards';
import { DungeonMazeManager } from './dungeons';
import { HeroProjectile } from './heroine';

/**
 * Lazy wireframe debug hitbox visualizer (`F3` toggle).
 * Allocates zero per-frame meshes when disabled and pools line-box / wireframe primitives when active.
 */
export class DebugHitboxVisualizer {
  public readonly root = new THREE.Group();
  public enabled = false;

  private readonly unitBoxGeo = new THREE.BoxGeometry(1, 1, 1);
  private readonly unitCylGeo = new THREE.CylinderGeometry(1, 1, 1, 12, 1, true);
  private readonly unitSphereGeo = new THREE.OctahedronGeometry(1, 1);

  private readonly matFloor = new THREE.MeshBasicMaterial({ color: 0x22c55e, wireframe: true, transparent: true, opacity: 0.6 });
  private readonly matWall = new THREE.MeshBasicMaterial({ color: 0xf59e0b, wireframe: true, transparent: true, opacity: 0.65 });
  private readonly matChunk = new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: true, transparent: true, opacity: 0.55 });
  private readonly matCombat = new THREE.MeshBasicMaterial({ color: 0xef4444, wireframe: true, transparent: true, opacity: 0.72 });
  private readonly matCrit = new THREE.MeshBasicMaterial({ color: 0xfde047, wireframe: true, transparent: true, opacity: 0.85 });

  private readonly boxPool: THREE.Mesh[] = [];
  private readonly cylPool: THREE.Mesh[] = [];
  private readonly spherePool: THREE.Mesh[] = [];

  constructor() {
    this.root.visible = false;
  }

  public setEnabled(next: boolean): void {
    this.enabled = next;
    this.root.visible = next;
    if (!next) {
      this.hideAll();
    }
  }

  private hideAll(): void {
    for (let i = 0; i < this.boxPool.length; i++) this.boxPool[i].visible = false;
    for (let i = 0; i < this.cylPool.length; i++) this.cylPool[i].visible = false;
    for (let i = 0; i < this.spherePool.length; i++) this.spherePool[i].visible = false;
  }

  private takeBox(idx: number, mat: THREE.MeshBasicMaterial): THREE.Mesh {
    while (this.boxPool.length <= idx) {
      const m = new THREE.Mesh(this.unitBoxGeo, mat);
      m.visible = false;
      this.root.add(m);
      this.boxPool.push(m);
    }
    const m = this.boxPool[idx];
    m.material = mat;
    m.visible = true;
    return m;
  }

  private takeCyl(idx: number, mat: THREE.MeshBasicMaterial): THREE.Mesh {
    while (this.cylPool.length <= idx) {
      const m = new THREE.Mesh(this.unitCylGeo, mat);
      m.visible = false;
      this.root.add(m);
      this.cylPool.push(m);
    }
    const m = this.cylPool[idx];
    m.material = mat;
    m.visible = true;
    return m;
  }

  private takeSphere(idx: number, mat: THREE.MeshBasicMaterial): THREE.Mesh {
    while (this.spherePool.length <= idx) {
      const m = new THREE.Mesh(this.unitSphereGeo, mat);
      m.visible = false;
      this.root.add(m);
      this.spherePool.push(m);
    }
    const m = this.spherePool[idx];
    m.material = mat;
    m.visible = true;
    return m;
  }

  public sync(
    playerPos: THREE.Vector3,
    mounted: boolean,
    dragonPos: THREE.Vector3,
    chunks: InfiniteWorldChunks,
    cities: CityWorldManager,
    dungeons: DungeonMazeManager,
    combat: CombatAndGuardsManager,
    heroProjectiles: HeroProjectile[],
  ): void {
    if (!this.enabled) return;

    let bIdx = 0;
    let cIdx = 0;
    let sIdx = 0;

    // 1. Player & Dragon collision capsules
    const pCyl = this.takeCyl(cIdx++, this.matFloor);
    pCyl.position.set(playerPos.x, playerPos.y - 0.8, playerPos.z);
    pCyl.scale.set(0.45, 1.65, 0.45);

    if (mounted) {
      const dCyl = this.takeCyl(cIdx++, this.matChunk);
      dCyl.position.set(dragonPos.x, dragonPos.y + 0.5, dragonPos.z);
      dCyl.scale.set(2.3, 2.4, 2.3);
    }

    // 2. Nearby Chunk obstacles & frost ice floes
    const chunkCols = chunks.getColliderSnapshotsNear(playerPos.x, playerPos.y, playerPos.z, 54);
    for (let i = 0; i < chunkCols.length && cIdx < 180; i++) {
      const c = chunkCols[i];
      const h = Math.max(0.4, c.maxY - c.minY);
      const m = this.takeCyl(cIdx++, this.matChunk);
      m.position.set(c.cx, (c.minY + c.maxY) * 0.5, c.cz);
      m.scale.set(c.radius, h, c.radius);
    }
    const floes = chunks.getActiveIceFloesNear(playerPos.x, playerPos.z, 54);
    for (let i = 0; i < floes.length && cIdx < 200; i++) {
      const f = floes[i];
      const m = this.takeCyl(cIdx++, this.matFloor);
      m.position.set(f.x, f.y, f.z);
      m.scale.set(f.radius, 0.35, f.radius);
    }

    // 3. Nearby City colliders & decks
    const citySnap = cities.getColliderSnapshotsNear(playerPos.x, playerPos.y, playerPos.z, 64);
    for (let i = 0; i < citySnap.boxes.length && bIdx < 160; i++) {
      const b = citySnap.boxes[i];
      const m = this.takeBox(bIdx++, this.matWall);
      m.position.set((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5);
      m.scale.set(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
    }
    for (let i = 0; i < citySnap.cyls.length && cIdx < 240; i++) {
      const c = citySnap.cyls[i];
      const m = this.takeCyl(cIdx++, this.matWall);
      m.position.set(c.cx, (c.minY + c.maxY) * 0.5, c.cz);
      m.scale.set(c.radius, Math.max(0.4, c.maxY - c.minY), c.radius);
    }
    for (let i = 0; i < citySnap.floors.length && cIdx < 256; i++) {
      const f = citySnap.floors[i];
      if (f.type === 'circle' && f.radius) {
        const m = this.takeCyl(cIdx++, this.matFloor);
        m.position.set(f.cx, f.y, f.cz);
        m.scale.set(f.radius, 0.16, f.radius);
      } else if (f.type === 'box' && f.halfW && f.halfD && bIdx < 180) {
        const m = this.takeBox(bIdx++, this.matFloor);
        m.position.set(f.cx, f.y, f.cz);
        m.scale.set(f.halfW * 2, 0.16, f.halfD * 2);
      }
    }

    // 4. Nearby Dungeon wall colliders
    const dngBoxes = dungeons.getColliderSnapshotsNear(playerPos.x, playerPos.y, playerPos.z, 46);
    for (let i = 0; i < dngBoxes.length && bIdx < 240; i++) {
      const b = dngBoxes[i];
      const m = this.takeBox(bIdx++, this.matWall);
      m.position.set((b.minX + b.maxX) * 0.5, (b.minY + b.maxY) * 0.5, (b.minZ + b.maxZ) * 0.5);
      m.scale.set(b.maxX - b.minX, b.maxY - b.minY, b.maxZ - b.minZ);
    }

    // 5. Combat Unit Hurtboxes, Critical Weakspots & Active Projectiles
    const combatSnap = combat.getDebugHitboxesNear(playerPos.x, playerPos.y, playerPos.z, 64);
    for (let i = 0; i < combatSnap.units.length && cIdx < 280; i++) {
      const u = combatSnap.units[i];
      const body = this.takeCyl(cIdx++, this.matCombat);
      body.position.set(u.x, u.y + u.height * 0.5, u.z);
      body.scale.set(u.radius, u.height, u.radius);

      if (sIdx < 96) {
        const weak = this.takeSphere(sIdx++, this.matCrit);
        weak.position.set(u.x, u.weakY, u.z);
        weak.scale.setScalar(u.weakRadius);
      }
    }
    for (let i = 0; i < combatSnap.bolts.length && sIdx < 120; i++) {
      const b = combatSnap.bolts[i];
      const sp = this.takeSphere(sIdx++, this.matCombat);
      sp.position.set(b.x, b.y, b.z);
      sp.scale.setScalar(b.radius);
    }
    for (let i = 0; i < heroProjectiles.length && sIdx < 144; i++) {
      const hp = heroProjectiles[i];
      if (!hp.active) continue;
      const sp = this.takeSphere(sIdx++, this.matCrit);
      sp.position.copy(hp.pos);
      sp.scale.setScalar(hp.radius);
    }

    for (let i = bIdx; i < this.boxPool.length; i++) this.boxPool[i].visible = false;
    for (let i = cIdx; i < this.cylPool.length; i++) this.cylPool[i].visible = false;
    for (let i = sIdx; i < this.spherePool.length; i++) this.spherePool[i].visible = false;
  }

  public dispose(): void {
    this.unitBoxGeo.dispose();
    this.unitCylGeo.dispose();
    this.unitSphereGeo.dispose();
    this.matFloor.dispose();
    this.matWall.dispose();
    this.matChunk.dispose();
    this.matCombat.dispose();
    this.matCrit.dispose();
  }
}
