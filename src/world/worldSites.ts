import { NpcArchetype } from '../audio/voiceDialogue';

export type CityTier = 'surface' | 'sky' | 'underground';

export interface CityNpcSpec {
  id: string;
  name: string;
  role: string;
  archetype: NpcArchetype;
  localX: number;
  localY: number;
  localZ: number;
  yaw: number;
  greeting: string;
}

export interface CitySpec {
  id: string;
  name: string;
  tier: CityTier;
  x: number;
  y: number;
  z: number;
  radius: number;
  entranceX: number;
  entranceY: number;
  entranceZ: number;
  accentColor: string;
  npcs: CityNpcSpec[];
}

export type DungeonTheme = 'crypt' | 'crystal' | 'obsidian' | 'frost';

export interface DungeonSpec {
  id: string;
  name: string;
  theme: DungeonTheme;
  tier: number;
  entranceX: number;
  entranceY: number;
  entranceZ: number;
  mazeCenterX: number;
  mazeFloorY: number;
  mazeCenterZ: number;
  gridSize: number;
  cellSize: number;
  seed: number;
  runeId: string;
}

/**
 * Explicit generation chances for procedural regional sites outside curated zones.
 * Grid cell size = 540 m across [-2..2] x [-2..2] macro regions.
 */
export const REGION_CELL_SIZE = 540;
export const CITY_SPAWN_CHANCE = 0.42;
export const CITY_TIER_PROBABILITIES = {
  surface: 0.55,
  sky: 0.25,
  underground: 0.20,
} as const;
export const DUNGEON_SPAWN_CHANCE = 0.48;

/**
 * Curated major cities across all 3 tiers + Sanctuary Envoy.
 * Surface cities sit on guaranteed dry plateaus; Sky citadels float above clouds;
 * Underground cities sit in dry vaulted caverns at y = -36..-40 with surface descent gatehouses.
 */
export const WORLD_CITIES: CitySpec[] = [
  {
    id: 'city_covenant_bastion',
    name: 'Светлоград Завета',
    tier: 'surface',
    x: 165,
    y: 13.5,
    z: -145,
    radius: 56,
    entranceX: 165,
    entranceY: 13.5,
    entranceZ: -95,
    accentColor: '#e0a952',
    npcs: [
      {
        id: 'npc_valen_knight',
        name: 'Командор Варен',
        role: 'Капитан городской стражи',
        archetype: 'knight',
        localX: -6,
        localY: 0,
        localZ: 18,
        yaw: 0.25,
        greeting:
          'Здравия желаю, командир. Стены Светлограда держат оборону, но в подземельях на востоке снова шевелятся тени.',
      },
      {
        id: 'npc_elira_mage',
        name: 'Архимаг Элира',
        role: 'Хранительница рунных барьеров',
        archetype: 'archmage',
        localX: 10,
        localY: 0,
        localZ: -6,
        yaw: -0.6,
        greeting:
          'Магические турели и купол города питаются от древних лей-линий. Не провоцируй стражу без нужды, и наши врата всегда будут открыты.',
      },
    ],
  },
  {
    id: 'city_aurum_citadel',
    name: 'Аурум-Форт Золотого Леса',
    tier: 'surface',
    x: -540,
    y: 16.0,
    z: 420,
    radius: 54,
    entranceX: -540,
    entranceY: 16.0,
    entranceZ: 472,
    accentColor: '#f59e0b',
    npcs: [
      {
        id: 'npc_rowan_envoy',
        name: 'Вестник Рован',
        role: 'Торговец и летописец янтарных лесов',
        archetype: 'envoy',
        localX: 4,
        localY: 0,
        localZ: 12,
        yaw: -0.4,
        greeting:
          'Добро пожаловать в Аурум-Форт! Наши стражи бдительны, а под корнями великих кедров скрыт вход в древний лабиринт.',
      },
    ],
  },
  {
    id: 'city_frost_keep',
    name: 'Твердыня Нордгар',
    tier: 'surface',
    x: 680,
    y: 18.0,
    z: 590,
    radius: 54,
    entranceX: 680,
    entranceY: 18.0,
    entranceZ: 642,
    accentColor: '#7dd3fc',
    npcs: [
      {
        id: 'npc_torin_knight',
        name: 'Ярл Торвальд',
        role: 'Защитник северных фьордов',
        archetype: 'knight',
        localX: 0,
        localY: 0,
        localZ: 14,
        yaw: 0,
        greeting:
          'Холод закаляет сталь и магию. Только достойный боец сможет вырвать руну у Хранителя ледяного лабиринта.',
      },
    ],
  },
  {
    id: 'city_aerion_sky',
    name: 'Небесный Свод Аэриона',
    tier: 'sky',
    x: -75,
    y: 96,
    z: -210,
    radius: 52,
    entranceX: -75,
    entranceY: 96,
    entranceZ: -165,
    accentColor: '#67e8f9',
    npcs: [
      {
        id: 'npc_seraphina_sky',
        name: 'Серафина Аэрис',
        role: 'Надзирательница Небесной Цитадели',
        archetype: 'sentinel',
        localX: 0,
        localY: 0,
        localZ: 14,
        yaw: 0.15,
        greeting:
          'С высоты облаков вся Эльдория видна как на ладони. Твой дракон и твоя рунная магия здесь желанны, пока ты хранишь мир на наших мостах.',
      },
      {
        id: 'npc_solon_sky',
        name: 'Магистр Солон',
        role: 'Звездочёт и создатель щитов',
        archetype: 'archmage',
        localX: -14,
        localY: 0,
        localZ: -8,
        yaw: 0.85,
        greeting:
          'Парящие якоря удерживают цитадель над морем. Укрепляй свой рунный эгис — внизу, в каменных лабиринтах, магия станет главным щитом.',
      },
    ],
  },
  {
    id: 'city_kazmora_underground',
    name: 'Подземный Чертог Каз-Мора',
    tier: 'underground',
    x: -145,
    y: -36,
    z: 130,
    radius: 54,
    entranceX: -145,
    entranceY: 14.5,
    entranceZ: 130,
    accentColor: '#fb923c',
    npcs: [
      {
        id: 'npc_dorgun_forge',
        name: 'Мастер Доргун',
        role: 'Главный кузнец Подземного Чертога',
        archetype: 'forgemaster',
        localX: -8,
        localY: 0,
        localZ: 12,
        yaw: 0.4,
        greeting:
          'Добро пожаловать под своды Каз-Мора! Наши каменные купола не пропускают ни капли океана сверху. Кузницы горят жаром недр, а големы берегут покой.',
      },
      {
        id: 'npc_mira_warden',
        name: 'Хранительница Мира',
        role: 'Страж подземных переходов',
        archetype: 'archmage',
        localX: 12,
        localY: 0,
        localZ: -6,
        yaw: -0.7,
        greeting:
          'В глубинных лабиринтах Эльдории спрятаны самые мощные руны силы. Без боевой магии и щита туда лучше не спускаться.',
      },
    ],
  },
];

export const SANCTUARY_NPC: CityNpcSpec = {
  id: 'npc_sanctuary_elder',
  name: 'Наставница Лира',
  role: 'Хранительница Первого Завета',
  archetype: 'archmage',
  localX: 6.8,
  localY: 0,
  localZ: -5.5,
  yaw: -0.75,
  greeting:
    'Командир, мир Эльдории огромен. Посещай наземные, небесные и подземные города, говори со стражами и спускайся в лабиринты за древними рунами.',
};

/**
 * Curated & procedural Underground Maze Dungeons with surface stone crypt portals and sealed dry stone mazes below y = -46.
 */
export const WORLD_DUNGEONS: DungeonSpec[] = [
  {
    id: 'dungeon_eastern_crypt',
    name: 'Лабиринт Забытого Бастиона',
    theme: 'crypt',
    tier: 1,
    entranceX: 98,
    entranceY: 13.0,
    entranceZ: 52,
    mazeCenterX: 98,
    mazeFloorY: -46,
    mazeCenterZ: 52,
    gridSize: 11,
    cellSize: 7.5,
    seed: 4201,
    runeId: 'dungeon_rune_eastern_crypt',
  },
  {
    id: 'dungeon_crystal_vault',
    name: 'Катакомбы Кристального Сердца',
    theme: 'crystal',
    tier: 2,
    entranceX: -275,
    entranceY: 14.5,
    entranceZ: -260,
    mazeCenterX: -275,
    mazeFloorY: -46,
    mazeCenterZ: -260,
    gridSize: 13,
    cellSize: 7.5,
    seed: 7319,
    runeId: 'dungeon_rune_crystal_vault',
  },
  {
    id: 'dungeon_obsidian_labyrinth',
    name: 'Обсидиановый Лабиринт Теней',
    theme: 'obsidian',
    tier: 3,
    entranceX: 460,
    entranceY: 16.0,
    entranceZ: -380,
    mazeCenterX: 460,
    mazeFloorY: -46,
    mazeCenterZ: -380,
    gridSize: 13,
    cellSize: 7.5,
    seed: 9187,
    runeId: 'dungeon_rune_obsidian_labyrinth',
  },
];

function regionHash(rx: number, rz: number, salt: number): number {
  let n = Math.imul(rx, 374761393) + Math.imul(rz, 668265263) + Math.imul(salt, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

const SURFACE_CITY_NAMES = [
  'Солнечный Предел',
  'Крепость Ветров',
  'Златоград',
  'Дозорный Холм',
  'Бастион Рассвета',
  'Рубеж Древних',
];
const SKY_CITY_NAMES = ['Парящий Эфир', 'Облачный Шпиль', 'Цитадель Заря', 'Небесная Корона'];
const UNDERGROUND_CITY_NAMES = [
  'Глубинный Крон-Гар',
  'Подземный Бастион Ноктурн',
  'Недра Рудных Залов',
  'Чертог Базальтового Пламени',
];
const DUNGEON_NAMES_BY_THEME: Record<DungeonTheme, string[]> = {
  crypt: ['Склеп Погибших Стражей', 'Катакомбы Старой Короны', 'Гробница Рунных Клятв'],
  crystal: ['Грот Эфирных Кристаллов', 'Хрустальные Чертоги Недр', 'Лабиринт Бирюзового Свода'],
  obsidian: ['Провал Пепельного Огня', 'Обсидиановая Цитадель Тьмы', 'Базальтовые Чертоги Угля'],
  frost: ['Ледяной Лабиринт Инея', 'Крио-Склеп Вечной Зимы', 'Подземелье Ледникового Пика'],
};

function isNearExistingSite(x: number, z: number, minPad: number): boolean {
  if (Math.hypot(x, z) < 220) return true;
  if (Math.hypot(x - 10, z + 78) < 120) return true;
  for (const c of WORLD_CITIES) {
    if (Math.hypot(x - c.x, z - c.z) < minPad || Math.hypot(x - c.entranceX, z - c.entranceZ) < minPad) {
      return true;
    }
  }
  for (const d of WORLD_DUNGEONS) {
    if (Math.hypot(x - d.entranceX, z - d.entranceZ) < minPad) return true;
  }
  return false;
}

// Deterministic macro-regional procedural world expansion across 5x5 regions (~[-1350..+1350] m)
(function populateRegionalSites(): void {
  let surfIdx = 0;
  let skyIdx = 0;
  let ugIdx = 0;
  const themeCounters: Record<DungeonTheme, number> = { crypt: 0, crystal: 0, obsidian: 0, frost: 0 };
  const themes: DungeonTheme[] = ['crypt', 'crystal', 'obsidian', 'frost'];

  for (let rx = -2; rx <= 2; rx++) {
    for (let rz = -2; rz <= 2; rz++) {
      if (rx === 0 && rz === 0) continue;

      const baseX = rx * REGION_CELL_SIZE;
      const baseZ = rz * REGION_CELL_SIZE;

      // 1. Procedural City Roll (42% per region)
      const cityRoll = regionHash(rx, rz, 101);
      if (cityRoll < CITY_SPAWN_CHANCE) {
        const cx = Math.round(baseX + (regionHash(rx, rz, 203) - 0.5) * 260);
        const cz = Math.round(baseZ + (regionHash(rx, rz, 307) - 0.5) * 260);
        if (!isNearExistingSite(cx, cz, 185)) {
          const tierRoll = regionHash(rx, rz, 409);
          const tier: CityTier =
            tierRoll < CITY_TIER_PROBABILITIES.surface
              ? 'surface'
              : tierRoll < CITY_TIER_PROBABILITIES.surface + CITY_TIER_PROBABILITIES.sky
                ? 'sky'
                : 'underground';

          const radius = 50 + Math.round(regionHash(rx, rz, 503) * 6);
          const dryPlateauY = Number((13.5 + regionHash(rx, rz, 607) * 5.0).toFixed(1));
          const skyY = Math.round(92 + regionHash(rx, rz, 701) * 26);
          const ugY = -36 - Math.round(regionHash(rx, rz, 809) * 4); // strictly deep underground (-36..-40)

          const cityY = tier === 'surface' ? dryPlateauY : tier === 'sky' ? skyY : ugY;
          const name =
            tier === 'surface'
              ? SURFACE_CITY_NAMES[surfIdx++ % SURFACE_CITY_NAMES.length]
              : tier === 'sky'
                ? SKY_CITY_NAMES[skyIdx++ % SKY_CITY_NAMES.length]
                : UNDERGROUND_CITY_NAMES[ugIdx++ % UNDERGROUND_CITY_NAMES.length];
          const accent =
            tier === 'surface' ? '#e0a952' : tier === 'sky' ? '#67e8f9' : '#fb923c';

          WORLD_CITIES.push({
            id: `city_reg_${rx}_${rz}`,
            name,
            tier,
            x: cx,
            y: cityY,
            z: cz,
            radius,
            entranceX: cx,
            entranceY: tier === 'sky' ? skyY : dryPlateauY,
            entranceZ: tier === 'underground' ? cz : cz + (radius - 4),
            accentColor: accent,
            npcs: [
              {
                id: `npc_reg_${rx}_${rz}`,
                name: tier === 'underground' ? 'Мастер Горн' : tier === 'sky' ? 'Страж Эйрин' : 'Капитан Алрик',
                role:
                  tier === 'underground'
                    ? 'Смотритель подземных чертогов'
                    : tier === 'sky'
                      ? 'Хранитель небесного шпиля'
                      : 'Наместник регионального города',
                archetype: tier === 'underground' ? 'forgemaster' : tier === 'sky' ? 'sentinel' : 'knight',
                localX: -4,
                localY: 0,
                localZ: 14,
                yaw: 0.2,
                greeting:
                  tier === 'underground'
                    ? `Добро пожаловать в ${name}. Наши каменные своды глубоко под землёй полностью защищены от внешнего моря.`
                    : `Приветствую в ${name}, командир! Окрестные земли полны рунных испытаний и древних подземелий.`,
              },
            ],
          });
        }
      }

      // 2. Procedural Dungeon Roll (48% per region)
      const dngRoll = regionHash(rx, rz, 911);
      if (dngRoll < DUNGEON_SPAWN_CHANCE) {
        const dx = Math.round(baseX + (regionHash(rx, rz, 1013) - 0.5) * 320);
        const dz = Math.round(baseZ + (regionHash(rx, rz, 1117) - 0.5) * 320);
        if (!isNearExistingSite(dx, dz, 145)) {
          const tIdx = Math.floor(regionHash(rx, rz, 1217) * themes.length) % themes.length;
          const theme = themes[tIdx];
          const nameList = DUNGEON_NAMES_BY_THEME[theme];
          const name = nameList[themeCounters[theme]++ % nameList.length];
          const distTier = Math.hypot(rx, rz) > 1.8 ? 3 : 2;
          const gridSize = distTier >= 3 ? 13 : 11;
          const entranceY = Number((13.0 + regionHash(rx, rz, 1319) * 4.5).toFixed(1));
          const seed = Math.abs(rx * 1931 + rz * 2749) + 5000;

          WORLD_DUNGEONS.push({
            id: `dng_reg_${rx}_${rz}`,
            name,
            theme,
            tier: distTier,
            entranceX: dx,
            entranceY,
            entranceZ: dz,
            mazeCenterX: dx,
            mazeFloorY: -46,
            mazeCenterZ: dz,
            gridSize,
            cellSize: 7.5,
            seed,
            runeId: `dungeon_rune_reg_${rx}_${rz}`,
          });
        }
      }
    }
  }
})();

/**
 * Returns true if the world position sits inside any dry subterranean city cavern or underground labyrinth.
 * Used to disable surface ocean rendering, underwater fog, swimming, and drowning below y = 0.
 */
export function isInsideSubterraneanZone(x: number, y: number, z: number): boolean {
  if (y > -10) return false;

  for (let i = 0; i < WORLD_CITIES.length; i++) {
    const c = WORLD_CITIES[i];
    if (c.tier !== 'underground') continue;
    const dist = Math.hypot(x - c.x, z - c.z);
    if (dist <= c.radius + 16 && y >= c.y - 6 && y <= c.y + 30) {
      return true;
    }
  }

  for (let i = 0; i < WORLD_DUNGEONS.length; i++) {
    const d = WORLD_DUNGEONS[i];
    const halfSpan = (d.gridSize * d.cellSize) * 0.5 + 14;
    if (
      Math.abs(x - d.mazeCenterX) <= halfSpan &&
      Math.abs(z - d.mazeCenterZ) <= halfSpan &&
      y >= d.mazeFloorY - 4 &&
      y <= d.mazeFloorY + 18
    ) {
      return true;
    }
  }

  return false;
}
