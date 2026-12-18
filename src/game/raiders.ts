import {
  BANDIT_GANG_PRESETS,
  MORALE_CFG,
  RAIDER_FACTION,
  TERRAIN_MOVE_COST,
  isRaiderOwner,
} from './constants';
import {
  computeCombatPreview,
  computeDetection,
  getEntrenchCap,
  type DetectionInfo,
} from './combat';
import { buildModelStats, getUnitMaxAp, getUnitModel } from './design';
import { createRng, getNeighbors, hexDistance, hexKey } from './hexMath';
import { reclaimTerritory } from './logistics';
import type {
  BanditGang,
  GameState,
  HexTile,
  LootRegion,
  Unit,
  UnitModel,
  UnitType,
} from './types';

interface RaiderArchetype {
  id: string;
  name: string;
  chassis: UnitType;
  weaponTier: number;
  armorTier: number;
  mobilityTier: number;
  step: number;
  sizes: number[];
  weight: number;
  minTurn?: number;
}

const RAIDER_ARCHETYPES: RaiderArchetype[] = [
  {
    id: 'raider-bandits-light',
    name: 'Шайка бандитов',
    chassis: 'inf',
    weaponTier: 0,
    armorTier: 0,
    mobilityTier: 1,
    step: 50,
    sizes: [500, 650, 800, 1000, 1250, 1500],
    weight: 30,
  },
  {
    id: 'raider-bandits',
    name: 'Бандиты',
    chassis: 'inf',
    weaponTier: 1,
    armorTier: 0,
    mobilityTier: 1,
    step: 50,
    sizes: [500, 700, 900, 1100, 1300, 1500],
    weight: 28,
  },
  {
    id: 'raider-marauders',
    name: 'Мародёры',
    chassis: 'inf',
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
    step: 50,
    sizes: [600, 800, 1000, 1200, 1400, 1500],
    weight: 22,
  },
  {
    id: 'raider-cutthroats',
    name: 'Головорезы',
    chassis: 'inf',
    weaponTier: 2,
    armorTier: 1,
    mobilityTier: 1,
    step: 50,
    sizes: [600, 800, 1000, 1200, 1400, 1500],
    weight: 10,
    minTurn: 5,
  },
  {
    id: 'raider-buggies',
    name: 'Рейдеры-налётчики',
    chassis: 'recon',
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
    step: 5,
    sizes: [10, 15, 20, 30, 40],
    weight: 16,
  },
  {
    id: 'raider-armored',
    name: 'Бронебанда',
    chassis: 'tank',
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
    step: 5,
    sizes: [10, 15, 20, 30],
    weight: 6,
    minTurn: 8,
  },
];

export function createRaiderModels(): UnitModel[] {
  return RAIDER_ARCHETYPES.map((arch) => {
    const built = buildModelStats({
      id: arch.id,
      lineageId: `lin-${arch.id}`,
      faction: RAIDER_FACTION,
      chassis: arch.chassis,
      name: arch.name,
      weaponTier: arch.weaponTier,
      armorTier: arch.armorTier,
      mobilityTier: arch.mobilityTier,
      designRoll: 1.0,
      fieldXp: 0,
      designVersion: 1,
    });
    return {
      ...built,
      // Raider infantry formations can be larger than the regular 500-person chassis.
      fullSize: arch.chassis === 'inf' ? 1500 : built.fullSize,
      step: arch.step,
      minFormSize: arch.step,
    };
  });
}

export function ensureRaiderModels(state: GameState): void {
  const existingIds = new Set(state.models.map((m) => m.id));
  for (const rm of createRaiderModels()) {
    if (!existingIds.has(rm.id)) {
      state.models.push(rm);
    }
  }
}

export function ensureLootRegionsAndGangs(state: GameState): void {
  // 1. Random bandit gangs
  if (!state.banditGangs || state.banditGangs.length === 0) {
    const r = createRng((state.config.seed ^ 0x9e3779b9) >>> 0);
    const pool = [...BANDIT_GANG_PRESETS];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const gangCount = Math.min(
      pool.length,
      Math.max(3, Math.min(5, Math.round((state.width * state.height) / 90)))
    );
    const gangs: BanditGang[] = [];
    for (let i = 0; i < gangCount; i++) {
      gangs.push({
        id: -(i + 1),
        name: pool[i].name,
        color: pool[i].color,
        fillColor: pool[i].fillColor,
      });
    }
    state.banditGangs = gangs;
  }

  // Ensure any pre-existing units with owner < 0 map cleanly to a gang
  const gangIds = new Set(state.banditGangs.map((g) => g.id));
  const gangList = state.banditGangs;
  if (gangList.length > 0) {
    const rReassign = createRng((state.config.seed ^ 0x3b4d2a11) >>> 0);
    for (const u of state.units) {
      if (isRaiderOwner(u.owner) && !gangIds.has(u.owner)) {
        u.owner = gangList[Math.floor(rReassign() * gangList.length)].id;
      }
    }
  }

  // 2. Hidden ~15-hex loot regions across passable land tiles
  const needsRegions =
    !state.lootRegions ||
    state.lootRegions.length === 0 ||
    state.tiles.some((t) => TERRAIN_MOVE_COST[t.terrain] < 9 && t.lootRegionId === undefined);

  if (!needsRegions) return;

  const landTiles = state.tiles.filter((t) => TERRAIN_MOVE_COST[t.terrain] < 9);
  if (landTiles.length === 0) {
    state.lootRegions = [];
    return;
  }

  const r = createRng((state.config.seed ^ 0x7f4a7c15) >>> 0);
  const numRegions = Math.max(1, Math.round(landTiles.length / 15));

  // Farthest-point sampling for ~15-hex balanced clusters
  const seeds: HexTile[] = [];
  seeds.push(landTiles[Math.floor(r() * landTiles.length)]);

  while (seeds.length < numRegions && seeds.length < landTiles.length) {
    let bestTile: HexTile | null = null;
    let bestScore = -1;
    for (const t of landTiles) {
      if (seeds.includes(t)) continue;
      let minDist = Infinity;
      for (const s of seeds) {
        const d = hexDistance(t.x, t.y, s.x, s.y, state.width);
        if (d < minDist) minDist = d;
      }
      const jitter = r() * 0.25;
      if (minDist + jitter > bestScore) {
        bestScore = minDist + jitter;
        bestTile = t;
      }
    }
    if (!bestTile) break;
    seeds.push(bestTile);
  }

  // Clear previous IDs
  for (const t of state.tiles) {
    t.lootRegionId = undefined;
  }

  // Multi-source BFS so regions are contiguous ~15-hex territories
  const bfsQueue: { x: number; y: number; regionId: number }[] = [];
  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    s.lootRegionId = i;
    bfsQueue.push({ x: s.x, y: s.y, regionId: i });
  }

  let head = 0;
  while (head < bfsQueue.length) {
    const cur = bfsQueue[head++];
    for (const [nx, ny] of getNeighbors(cur.x, cur.y, state.width, state.height)) {
      const nt = state.tiles[ny * state.width + nx];
      if (!nt || TERRAIN_MOVE_COST[nt.terrain] > 9) continue;
      if (nt.lootRegionId !== undefined) continue;
      nt.lootRegionId = cur.regionId;
      bfsQueue.push({ x: nx, y: ny, regionId: cur.regionId });
    }
  }

  // Fallback for any disconnected islands
  for (const t of landTiles) {
    if (t.lootRegionId !== undefined) continue;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < seeds.length; i++) {
      const d = hexDistance(t.x, t.y, seeds[i].x, seeds[i].y, state.width);
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    t.lootRegionId = bestIdx;
  }

  const regionTiles = new Map<number, HexTile[]>();
  for (const t of landTiles) {
    const rid = t.lootRegionId!;
    const arr = regionTiles.get(rid) ?? [];
    arr.push(t);
    regionTiles.set(rid, arr);
  }

  const lootRegions: LootRegion[] = [];
  for (let i = 0; i < seeds.length; i++) {
    const rTiles = regionTiles.get(i) ?? [];
    const tileCount = rTiles.length;
    if (tileCount === 0) continue;

    const rTileSet = new Set(rTiles.map((t) => hexKey(t.x, t.y)));
    const villagesNearby = state.villages.filter(
      (v) =>
        rTileSet.has(hexKey(v.x, v.y)) ||
        rTiles.some((t) => hexDistance(t.x, t.y, v.x, v.y, state.width) <= 1)
    );
    const hasVillage = villagesNearby.length > 0;
    const ruinsCount = rTiles.filter((t) => Boolean(t.ruins)).length;

    const maxLoot = Number(
      (
        tileCount * 1.9 +
        ruinsCount * 3.5 +
        (hasVillage ? 24 + villagesNearby.length * 10 : 0)
      ).toFixed(1)
    );
    const regenPerTurn = Number(
      (maxLoot * (hasVillage ? 0.055 : 0.028)).toFixed(2)
    );

    lootRegions.push({
      id: i,
      centerX: seeds[i].x,
      centerY: seeds[i].y,
      tileCount,
      loot: maxLoot,
      maxLoot,
      regenPerTurn,
      hasVillage,
    });
  }

  state.lootRegions = lootRegions;
}

export function getRaiderSupplyCap(
  model: Pick<UnitModel, 'supplyCapacity' | 'fullSize'>,
  unit: Pick<Unit, 'size'>
): number {
  return Number((model.supplyCapacity * (unit.size / Math.max(1, model.fullSize))).toFixed(2));
}

export function getRaiderSupplyFrac(
  model: Pick<UnitModel, 'supplyCapacity' | 'fullSize' | 'fuelPerMove'>,
  unit: Pick<Unit, 'size' | 'food' | 'fuel'>
): number {
  const cap = getRaiderSupplyCap(model, unit);
  if (cap <= 0.01) return 0;
  const minBuf = model.fuelPerMove > 0 ? Math.min(unit.food, unit.fuel) : unit.food;
  return Math.max(0, Math.min(1, minBuf / cap));
}

export function getRaiderResupplyTurnsLeft(
  model: Pick<UnitModel, 'supplyCapacity' | 'fullSize' | 'fuelPerMove'>,
  unit: Pick<Unit, 'size' | 'food' | 'fuel' | 'ammo'>
): number {
  const cap = getRaiderSupplyCap(model, unit);
  if (cap <= 0.01) return 0;
  const minAll = Math.min(
    unit.food,
    unit.ammo,
    model.fuelPerMove > 0 ? unit.fuel : cap
  );
  const deficitFrac = Math.max(0, 1 - minAll / cap);
  if (deficitFrac <= 0.02) return 0;
  return Math.max(1, Math.min(3, Math.ceil(deficitFrac / 0.35)));
}

function pickRaiderArchetype(r: () => number, turn: number): RaiderArchetype {
  const pool = RAIDER_ARCHETYPES.filter((a) => (a.minTurn ?? 1) <= turn);
  const totalW = pool.reduce((s, a) => s + a.weight, 0);
  let roll = r() * totalW;
  for (const a of pool) {
    roll -= a.weight;
    if (roll <= 0) return a;
  }
  return pool[0];
}

function createRaiderUnit(
  state: GameState,
  arch: RaiderArchetype,
  x: number,
  y: number,
  gangId: number,
  r: () => number,
  initialSupplyFrac: number
): Unit {
  const model =
    state.models.find((m) => m.id === arch.id) ??
    createRaiderModels().find((m) => m.id === arch.id)!;
  const size = arch.sizes[Math.floor(r() * arch.sizes.length)] ?? model.fullSize;
  const cap = getRaiderSupplyCap(model, { size });
  const supply = Number((cap * initialSupplyFrac).toFixed(2));
  const morale = Math.round(48 + r() * 20);
  const readiness = Math.round(58 + r() * 22);
  const experience = Math.round(r() * 14);
  const tile = state.tiles[y * state.width + x];

  return {
    id: state.nextUnitId++,
    modelId: model.id,
    type: model.chassis,
    x,
    y,
    owner: gangId,
    size,
    mv: getUnitMaxAp({ readiness }, model),
    attacked: false,
    morale,
    readiness,
    experience,
    entrenchment: 0,
    fuel: supply,
    ammo: cap,
    food: supply,
    breakthrough: 0,
    suppression: 0,
    recentLossFrac: 0,
    carriedBy: null,
    cargoUnitId: null,
    isHq: false,
    hqId: null,
    attachedIds: [],
    movedThisTurn: false,
    disembarkedThisTurn: false,
    raiderResupplying: false,
    raiderGoalRegionId: tile?.lootRegionId ?? null,
    patrolTarget: null,
  };
}

const MIN_RAIDER_SPAWN_INTERVAL = 10;

function getMainlandTileSet(state: GameState): Set<string> {
  const mainland = new Set<string>();
  const queue: [number, number][] = [];

  for (const city of state.cities) {
    const tile = state.tiles[city.y * state.width + city.x];
    if (!tile || tile.terrain === 0 || tile.terrain === 6 || tile.terrain === 7) continue;
    const key = hexKey(city.x, city.y);
    if (!mainland.has(key)) {
      mainland.add(key);
      queue.push([city.x, city.y]);
    }
  }

  let head = 0;
  while (head < queue.length) {
    const [cx, cy] = queue[head++];
    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nt = state.tiles[ny * state.width + nx];
      if (!nt || nt.terrain === 0 || nt.terrain === 6 || nt.terrain === 7) continue;
      if (TERRAIN_MOVE_COST[nt.terrain] > 9) continue;
      const nk = hexKey(nx, ny);
      if (!mainland.has(nk)) {
        mainland.add(nk);
        queue.push([nx, ny]);
      }
    }
  }

  return mainland;
}

function isValidRaiderSpawnTile(
  state: GameState,
  tile: HexTile | undefined,
  model: UnitModel,
  occupied: Set<string>,
  cityKeys: Set<string>,
  mainlandKeys: Set<string>
): tile is HexTile {
  if (!tile) return false;
  if (tile.terrain === 0 || tile.terrain === 6 || tile.terrain === 7) return false;
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) return false;
  if (model.kind === 'vehicle' && tile.terrain === 4) return false;

  const hk = hexKey(tile.x, tile.y);
  if (!mainlandKeys.has(hk)) return false;

  if (tile.owner !== -1 || tile.regionCityId !== null) return false;
  if (occupied.has(hk) || cityKeys.has(hk)) return false;
  if (tile.buildings.length > 0 || tile.buildingProjects.length > 0) return false;

  const hasOpenNeutralNeighbor = getNeighbors(tile.x, tile.y, state.width, state.height).some(
    ([nx, ny]) => {
      const nt = state.tiles[ny * state.width + nx];
      if (!nt || nt.owner !== -1) return false;
      if (nt.terrain === 0 || nt.terrain === 6 || nt.terrain === 7) return false;
      if (model.kind === 'vehicle' && nt.terrain === 4) return false;
      return true;
    }
  );
  return hasOpenNeutralNeighbor;
}

function pickBalancedGangId(state: GameState, r: () => number): number {
  const gangs = state.banditGangs ?? [];
  if (gangs.length === 0) return RAIDER_FACTION;
  const counts = new Map<number, number>(gangs.map((g) => [g.id, 0]));
  for (const u of state.units) {
    if (isRaiderOwner(u.owner) && u.carriedBy === null && counts.has(u.owner)) {
      counts.set(u.owner, (counts.get(u.owner) ?? 0) + 1);
    }
  }
  const minCount = Math.min(...counts.values());
  const candidates = gangs.filter((g) => (counts.get(g.id) ?? 0) <= minCount + 1);
  const pick = candidates[Math.floor(r() * candidates.length)] ?? gangs[0];
  return pick.id;
}

export function spawnInitialRaiders(state: GameState): void {
  ensureRaiderModels(state);
  ensureLootRegionsAndGangs(state);

  const r = createRng((state.config.seed ^ 0x5a17d9) >>> 0);
  const scale = (state.width * state.height) / 330;
  // Strictly limited initial bandit spawn
  const targetCount = [7, 10, 15][state.config.size] ?? Math.max(7, Math.round(5 * scale));

  const occupied = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );
  const cityKeys = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
  const mainlandKeys = getMainlandTileSet(state);
  const raiderSpots: [number, number][] = [];

  for (let attempt = 0; attempt < 500 && raiderSpots.length < targetCount; attempt++) {
    const arch = pickRaiderArchetype(r, 1);
    const model = state.models.find((m) => m.id === arch.id)!;

    let bestTile: { x: number; y: number; score: number } | null = null;
    for (let k = 0; k < 8; k++) {
      const tx = Math.floor(r() * state.width);
      const ty = Math.floor(r() * state.height);
      const tile = state.tiles[ty * state.width + tx];
      if (!isValidRaiderSpawnTile(state, tile, model, occupied, cityKeys, mainlandKeys)) continue;
      if (state.cities.some((c) => hexDistance(c.x, c.y, tx, ty, state.width) < 4)) continue;
      if (state.units.some((u) => u.owner >= 0 && hexDistance(u.x, u.y, tx, ty, state.width) < 3)) continue;
      if (raiderSpots.some(([rx, ry]) => hexDistance(rx, ry, tx, ty, state.width) < 2)) continue;

      let score = r() * 2;
      if (tile.ruins) score += 2.5;
      if (tile.terrain === 2 || tile.terrain === 3) score += 1.2;
      if (state.villages.some((v) => hexDistance(v.x, v.y, tx, ty, state.width) <= 2)) score += 6;

      if (!bestTile || score > bestTile.score) {
        bestTile = { x: tx, y: ty, score };
      }
    }

    if (bestTile) {
      const gangId = pickBalancedGangId(state, r);
      const initSupply = 0.65 + r() * 0.35;
      const unit = createRaiderUnit(state, arch, bestTile.x, bestTile.y, gangId, r, initSupply);
      state.units.push(unit);
      occupied.add(hexKey(bestTile.x, bestTile.y));
      raiderSpots.push([bestTile.x, bestTile.y]);
    }
  }

  state.lastRaiderSpawnTurn = state.turn;
  reclaimTerritory(state);
}

export function maybeSpawnWildRaider(state: GameState): void {
  const lastSpawnTurn = state.lastRaiderSpawnTurn ?? 1;
  if (state.turn - lastSpawnTurn < MIN_RAIDER_SPAWN_INTERVAL) return;
  ensureRaiderModels(state);
  ensureLootRegionsAndGangs(state);

  const scale = (state.width * state.height) / 330;
  // Strict cap & lower spawn rate
  const maxRaiders = [12, 18, 27][state.config.size] ?? Math.max(12, Math.round(5.5 * scale));
  const currentRaiders = state.units.filter(
    (u) => isRaiderOwner(u.owner) && u.carriedBy === null
  );
  if (currentRaiders.length >= maxRaiders) return;

  const r = createRng(
    (state.config.seed ^ (state.turn * 7919) ^ (state.nextUnitId * 313)) >>> 0
  );
  const spawnChance = currentRaiders.length < maxRaiders * 0.5 ? 0.45 : 0.25;
  if (r() > spawnChance) return;

  const regionById = new Map((state.lootRegions ?? []).map((reg) => [reg.id, reg]));
  const arch = pickRaiderArchetype(r, state.turn);
  const model = state.models.find((m) => m.id === arch.id)!;
  const occupied = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );
  const cityKeys = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
  const mainlandKeys = getMainlandTileSet(state);

  const candidates: { x: number; y: number; weight: number }[] = [];
  for (const tile of state.tiles) {
    if (!isValidRaiderSpawnTile(state, tile, model, occupied, cityKeys, mainlandKeys)) continue;
    if (state.cities.some((c) => c.owner >= 0 && hexDistance(c.x, c.y, tile.x, tile.y, state.width) < 5)) continue;
    if (state.cities.some((c) => hexDistance(c.x, c.y, tile.x, tile.y, state.width) < 2)) continue;
    if (state.units.some((u) => u.owner >= 0 && hexDistance(u.x, u.y, tile.x, tile.y, state.width) < 4)) continue;

    // Require healthy loot in the region (> 35%)
    const reg = tile.lootRegionId !== undefined ? regionById.get(tile.lootRegionId) : undefined;
    if (reg && reg.loot < reg.maxLoot * 0.35) continue;

    let weight = 1;
    if (reg?.hasVillage) weight += 3;
    if (state.villages.some((v) => hexDistance(v.x, v.y, tile.x, tile.y, state.width) <= 2)) {
      weight += 4;
    }
    candidates.push({ x: tile.x, y: tile.y, weight });
  }

  if (candidates.length === 0) return;
  const totalWeight = candidates.reduce((s, c) => s + c.weight, 0);
  let roll = r() * totalWeight;
  let picked = candidates[0];
  for (const c of candidates) {
    roll -= c.weight;
    if (roll <= 0) {
      picked = c;
      break;
    }
  }

  const gangId = pickBalancedGangId(state, r);
  const initSupply = 0.72 + r() * 0.28;
  const unit = createRaiderUnit(state, arch, picked.x, picked.y, gangId, r, initSupply);
  state.units.push(unit);
  state.lastRaiderSpawnTurn = state.turn;
  reclaimTerritory(state);
}

function chooseTargetRegion(
  state: GameState,
  unit: Unit,
  curRegion: LootRegion | undefined,
  regions: LootRegion[],
  r: () => number
): LootRegion | undefined {
  if (regions.length === 0) return undefined;

  const curFrac = curRegion ? curRegion.loot / Math.max(1, curRegion.maxLoot) : 0;
  const mustLeave = !curRegion || curFrac < 0.2 || curRegion.loot < 0.5;

  let bestReg: LootRegion | undefined;
  let bestScore = -Infinity;

  for (const reg of regions) {
    const frac = reg.loot / Math.max(1, reg.maxLoot);
    if (mustLeave && reg.id === curRegion?.id) continue;
    if (frac < 0.15 && reg.loot < 1) continue;

    const dist = hexDistance(unit.x, unit.y, reg.centerX, reg.centerY, state.width);
    const sameGangUnits = state.units.filter((u) => {
      if (u.id === unit.id || u.owner !== unit.owner || u.carriedBy !== null) return false;
      const ut = state.tiles[u.y * state.width + u.x];
      return ut?.lootRegionId === reg.id;
    }).length;
    const rivalUnits = state.units.filter((u) => {
      if (!isRaiderOwner(u.owner) || u.owner === unit.owner || u.carriedBy !== null) return false;
      const ut = state.tiles[u.y * state.width + u.x];
      return ut?.lootRegionId === reg.id;
    }).length;

    let score = frac * 22 + (reg.hasVillage ? 28 : 0) - dist * 1.4 - sameGangUnits * 7;
    // Slight preference to stay if current region still has healthy loot (unless a rich village region is close)
    if (!mustLeave && curRegion && reg.id === curRegion.id) {
      score += 10;
    }
    // Competing for village regions against rivals is desirable, but avoid dogpiling into overwhelming odds
    if (rivalUnits > 0) {
      score += reg.hasVillage ? 3 : -2 * rivalUnits;
    }
    score += r() * 1.5;

    if (score > bestScore) {
      bestScore = score;
      bestReg = reg;
    }
  }

  // If all regions were empty (<15%), fallback to highest absolute loot
  if (!bestReg) {
    bestReg = [...regions].sort((a, b) => b.loot - a.loot)[0];
  }
  return bestReg;
}

function pickLocalGoalTile(
  state: GameState,
  unit: Unit,
  model: UnitModel,
  targetRegion: LootRegion | undefined,
  r: () => number
): [number, number] | null {
  const candidates: { x: number; y: number; score: number }[] = [];

  for (const t of state.tiles) {
    if (TERRAIN_MOVE_COST[t.terrain] > 9) continue;
    if (model.kind === 'vehicle' && t.terrain === 4) continue;
    if (state.cities.some((c) => c.x === t.x && c.y === t.y)) continue;
    if (targetRegion && t.lootRegionId !== targetRegion.id) continue;

    // Bandits strongly prefer sitting around villages (distance 1..2 from a village)
    let minVillageDist = Infinity;
    for (const v of state.villages) {
      const d = hexDistance(t.x, t.y, v.x, v.y, state.width);
      if (d < minVillageDist) minVillageDist = d;
    }

    let score = r() * 1.5;
    if (minVillageDist === 1) score += 26;
    else if (minVillageDist === 2) score += 22;
    else if (minVillageDist === 0) score += 12; // prefer surrounding villages rather than standing directly on top if possible
    else if (minVillageDist <= 4) score += 8;

    if (t.ruins) score += 3;
    if (t.terrain === 2 || t.terrain === 3) score += 2;
    if (t.owner === -1) score += 1.5;
    if (state.units.some((u) => u.owner >= 0 && u.carriedBy === null && u.x === t.x && u.y === t.y)) {
      score -= 15;
    }

    candidates.push({ x: t.x, y: t.y, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ? [candidates[0].x, candidates[0].y] : null;
}

export interface RaiderTurnHelpers {
  computeReach: (
    state: GameState,
    unit: Unit,
    detectionMap?: Map<number, DetectionInfo>
  ) => Map<string, number>;
  moveUnit: (
    state: GameState,
    unit: Unit,
    targetX: number,
    targetY: number,
    remainingMv: number
  ) => boolean;
  resolveAttack: (
    state: GameState,
    attackerId: number,
    defenderId: number
  ) => void;
}

export function runRaidersTurn(state: GameState, helpers: RaiderTurnHelpers): void {
  ensureRaiderModels(state);
  ensureLootRegionsAndGangs(state);

  // 1. Gradual hidden loot regeneration across all regions
  const regions = state.lootRegions ?? [];
  for (const reg of regions) {
    reg.loot = Math.min(reg.maxLoot, Number((reg.loot + reg.regenPerTurn).toFixed(2)));
  }
  const regionById = new Map(regions.map((reg) => [reg.id, reg]));

  const raiderIds = state.units
    .filter((u) => isRaiderOwner(u.owner) && u.carriedBy === null)
    .map((u) => u.id);

  if (raiderIds.length === 0) return;

  // Deterministic turn-shuffled order so gangs don't get permanent turn-order bias
  const orderRng = createRng((state.config.seed ^ (state.turn * 12347)) >>> 0);
  for (let i = raiderIds.length - 1; i > 0; i--) {
    const j = Math.floor(orderRng() * (i + 1));
    [raiderIds[i], raiderIds[j]] = [raiderIds[j], raiderIds[i]];
  }

  const detCache = new Map<number, Map<number, DetectionInfo>>();
  const getDetMap = (gangId: number) => {
    let dm = detCache.get(gangId);
    if (!dm) {
      dm = computeDetection(state, gangId);
      detCache.set(gangId, dm);
    }
    return dm;
  };

  const toCollapse = new Set<number>();

  for (const uid of raiderIds) {
    const unit = state.units.find((u) => u.id === uid);
    if (!unit || unit.carriedBy !== null) continue;

    const model = getUnitModel(state, unit);
    const cap = getRaiderSupplyCap(model, unit);
    const maxAp = getUnitMaxAp(unit, model);

    unit.mv = maxAp;
    unit.attacked = false;
    unit.movedThisTurn = false;
    unit.disembarkedThisTurn = false;

    const r = createRng(
      (state.config.seed ^ (state.turn * 65537) ^ (unit.id * 4099)) >>> 0
    );

    const curTile = state.tiles[unit.y * state.width + unit.x];
    const curRegion =
      curTile?.lootRegionId !== undefined ? regionById.get(curTile.lootRegionId) : undefined;
    const regionLootFrac = curRegion ? curRegion.loot / Math.max(1, curRegion.maxLoot) : 0;
    const curSupplyFrac = getRaiderSupplyFrac(model, unit);

    // Pick or re-evaluate desired region (villages + loot + competition)
    const goalRegion = chooseTargetRegion(state, unit, curRegion, regions, r);
    unit.raiderGoalRegionId = goalRegion?.id ?? null;

    const isMigrating = Boolean(goalRegion && curRegion && goalRegion.id !== curRegion.id);
    // Bandits do NOT actively attack the player unless their region has <20% loot left AND they need to reach another region
    const allowBreakoutVsPlayer = Boolean(
      curRegion && regionLootFrac < 0.2 && isMigrating
    );

    // Rest/forage in place when low on personal supplies AND current region still has loot (and not forced to migrate)
    const canForageHere = Boolean(curRegion && curRegion.loot >= 0.4 && !isMigrating);
    if (curSupplyFrac < 0.25 && canForageHere) {
      unit.raiderResupplying = true;
      unit.patrolTarget = null;
    } else if (
      !unit.raiderResupplying ||
      !canForageHere ||
      (unit.food >= cap * 0.9 &&
        unit.ammo >= cap * 0.9 &&
        (model.fuelPerMove <= 0 || unit.fuel >= cap * 0.9))
    ) {
      unit.raiderResupplying = false;
    }

    const detMap = getDetMap(unit.owner);

    // Find rival bandit gang units (always valid enemies)
    const rivalBandits = state.units
      .filter(
        (e) =>
          isRaiderOwner(e.owner) &&
          e.owner !== unit.owner &&
          e.carriedBy === null
      )
      .sort(
        (a, b) =>
          hexDistance(unit.x, unit.y, a.x, a.y, state.width) -
          hexDistance(unit.x, unit.y, b.x, b.y, state.width)
      );

    // Find player units (ONLY valid targets when < 20% region loot breakthrough applies)
    const playerUnits = state.units
      .filter((e) => e.owner >= 0 && e.carriedBy === null)
      .sort(
        (a, b) =>
          hexDistance(unit.x, unit.y, a.x, a.y, state.width) -
          hexDistance(unit.x, unit.y, b.x, b.y, state.width)
      );

    const isAdjacentOrInRange = (target: Unit) =>
      hexDistance(unit.x, unit.y, target.x, target.y, state.width) <= model.range;

    const tryAttackTarget = (target: Unit): boolean => {
      if (unit.ammo <= 0.01 || unit.readiness < 15 || unit.mv <= 0.01) return false;
      const preview = computeCombatPreview(state, unit.id, target.id, unit.owner);
      if (preview.canAttack && preview.probableOutcome !== 'atk_retreat') {
        helpers.resolveAttack(state, unit.id, target.id);
        detCache.clear();
        return true;
      }
      return false;
    };

    const nearVillageInCurRegion = state.villages.some(
      (v) => hexDistance(unit.x, unit.y, v.x, v.y, state.width) <= 2
    );

    if (!unit.raiderResupplying) {
      let attackedBeforeMove = false;

      // Priority 1: Fight rival bandit gangs in range
      const adjRival = rivalBandits.find((e) => isAdjacentOrInRange(e));
      if (adjRival) {
        attackedBeforeMove = tryAttackTarget(adjRival);
      }

      // Priority 2: Only if <20% region loot & migrating out, check if a player unit blocks path
      const stillAlivePre = state.units.some((u) => u.id === unit.id);
      if (stillAlivePre && !attackedBeforeMove && allowBreakoutVsPlayer && goalRegion) {
        const curDistToGoal = hexDistance(
          unit.x,
          unit.y,
          goalRegion.centerX,
          goalRegion.centerY,
          state.width
        );
        const blockingPlayer = playerUnits.find(
          (e) =>
            isAdjacentOrInRange(e) &&
            hexDistance(e.x, e.y, goalRegion.centerX, goalRegion.centerY, state.width) <=
              curDistToGoal
        );
        if (blockingPlayer) {
          attackedBeforeMove = tryAttackTarget(blockingPlayer);
        }
      }

      // Movement
      const stillAlive = state.units.some((u) => u.id === unit.id);
      if (stillAlive && !attackedBeforeMove && unit.mv > 0.01) {
        const reach = helpers.computeReach(state, unit, getDetMap(unit.owner));

        // Never accidentally step onto any player unit hex (even undetected) unless in <20% breakthrough
        if (!allowBreakoutVsPlayer) {
          const playerHexKeys = new Set(
            state.units
              .filter((u) => u.owner >= 0 && u.carriedBy === null)
              .map((u) => hexKey(u.x, u.y))
          );
          for (const pk of playerHexKeys) {
            reach.delete(pk);
          }
        }

        if (reach.size > 0) {
          // Contest rival gangs within 5 hexes or inside the desired region
          const targetRival = rivalBandits.find((e) => {
            if (!state.units.some((u) => u.id === e.id)) return false;
            const d = hexDistance(unit.x, unit.y, e.x, e.y, state.width);
            if (d <= 5) return true;
            const et = state.tiles[e.y * state.width + e.x];
            return Boolean(goalRegion && et?.lootRegionId === goalRegion.id);
          });

          // Decide whether bandit is already happily camped around a village in its target region
          const settledAtVillage =
            !isMigrating && !targetRival && nearVillageInCurRegion && regionLootFrac >= 0.2;

          if (!settledAtVillage) {
            let goal: [number, number] | null = null;
            if (targetRival) {
              goal = [targetRival.x, targetRival.y];
            } else if (isMigrating && goalRegion) {
              goal =
                pickLocalGoalTile(state, unit, model, goalRegion, r) ?? [
                  goalRegion.centerX,
                  goalRegion.centerY,
                ];
            } else {
              if (
                !unit.patrolTarget ||
                hexDistance(unit.x, unit.y, unit.patrolTarget[0], unit.patrolTarget[1], state.width) <= 1 ||
                (curRegion &&
                  state.tiles[unit.patrolTarget[1] * state.width + unit.patrolTarget[0]]
                    ?.lootRegionId !== curRegion.id)
              ) {
                unit.patrolTarget = pickLocalGoalTile(state, unit, model, curRegion, r);
              }
              goal = unit.patrolTarget ?? null;
            }

            let bestPos: [number, number, number] | null = null;
            if (goal) {
              const curDist = hexDistance(unit.x, unit.y, goal[0], goal[1], state.width);
              let bestDist = curDist;
              for (const [k, rem] of reach.entries()) {
                const [rx, ry] = k.split(',').map(Number);
                const d = hexDistance(rx, ry, goal[0], goal[1], state.width);
                if (d < bestDist) {
                  bestDist = d;
                  bestPos = [rx, ry, rem];
                }
              }
            }

            if (!bestPos && isMigrating) {
              // Escape movement if direct line is terrain-blocked
              const entries = Array.from(reach.entries());
              const pick = entries[Math.floor(r() * entries.length)];
              if (pick) {
                const [rx, ry] = pick[0].split(',').map(Number);
                bestPos = [rx, ry, pick[1]];
              }
            }

            if (bestPos) {
              const moved = helpers.moveUnit(state, unit, bestPos[0], bestPos[1], bestPos[2]);
              if (moved) detCache.clear();
            }
          }
        }

        // Post-move attack
        if (
          state.units.some((u) => u.id === unit.id) &&
          !unit.attacked &&
          unit.mv > 0.01 &&
          unit.ammo > 0.01 &&
          unit.readiness >= 15
        ) {
          const postRival = state.units.find(
            (e) =>
              isRaiderOwner(e.owner) &&
              e.owner !== unit.owner &&
              e.carriedBy === null &&
              isAdjacentOrInRange(e)
          );
          if (postRival) {
            tryAttackTarget(postRival);
          } else if (allowBreakoutVsPlayer && goalRegion) {
            const curDistToGoal = hexDistance(
              unit.x,
              unit.y,
              goalRegion.centerX,
              goalRegion.centerY,
              state.width
            );
            const postPlayer = state.units.find(
              (e) =>
                e.owner >= 0 &&
                e.carriedBy === null &&
                isAdjacentOrInRange(e) &&
                hexDistance(e.x, e.y, goalRegion.centerX, goalRegion.centerY, state.width) <=
                  curDistToGoal
            );
            if (postPlayer) {
              tryAttackTarget(postPlayer);
            }
          }
        }
      }
    }

    // End of turn: supply consumption, foraging from hidden region loot, and starvation attrition
    const surviving = state.units.find((u) => u.id === unit.id);
    if (!surviving) continue;

    const postCap = getRaiderSupplyCap(model, surviving);
    const tile = state.tiles[surviving.y * state.width + surviving.x];
    const postRegion =
      tile?.lootRegionId !== undefined ? regionById.get(tile.lootRegionId) : undefined;

    // 1. Supply drain: baseline upkeep + movement fuel/food drain
    const baseFoodDrain = Number(
      (model.foodPerTurn * (surviving.size / Math.max(1, model.fullSize)) * 0.65).toFixed(2)
    );
    let totalFoodDrain = baseFoodDrain;
    if (surviving.movedThisTurn) {
      const mvSpent = Math.max(0.5, maxAp - surviving.mv);
      const mvRatio = Math.min(1, mvSpent / Math.max(1, maxAp));
      totalFoodDrain = Number((baseFoodDrain + postCap * (0.08 + 0.06 * mvRatio)).toFixed(2));
      if (model.fuelPerMove > 0) {
        const fuelDrain = Number((postCap * (0.2 + 0.08 * mvRatio)).toFixed(2));
        surviving.fuel = Math.max(0, Number((surviving.fuel - fuelDrain).toFixed(2)));
      }
      surviving.entrenchment = 0;
    }
    surviving.food = Math.max(0, Number((surviving.food - totalFoodDrain).toFixed(2)));

    // 2. Consume hidden region loot to replenish supplies
    const needFood = Math.max(0, postCap - surviving.food);
    const needFuel = model.fuelPerMove > 0 ? Math.max(0, postCap - surviving.fuel) : 0;
    const needAmmo = Math.max(0, postCap - surviving.ammo);
    const maxForageThisTurn = surviving.movedThisTurn ? postCap * 0.22 : postCap * 0.72;

    if (postRegion && postRegion.loot > 0.01) {
      let budget = Math.min(postRegion.loot, maxForageThisTurn);
      let spent = 0;

      if (needFood > 0 && budget > 0) {
        const take = Math.min(needFood, budget);
        surviving.food = Math.min(postCap, Number((surviving.food + take).toFixed(2)));
        budget -= take;
        spent += take;
      }
      if (needFuel > 0 && budget > 0) {
        const take = Math.min(needFuel, budget);
        surviving.fuel = Math.min(postCap, Number((surviving.fuel + take).toFixed(2)));
        budget -= take;
        spent += take;
      }
      if (needAmmo > 0 && budget > 0 && !surviving.attacked) {
        const take = Math.min(needAmmo, budget);
        surviving.ammo = Math.min(postCap, Number((surviving.ammo + take).toFixed(2)));
        budget -= take;
        spent += take;
      }

      if (spent > 0) {
        postRegion.loot = Math.max(0, Number((postRegion.loot - spent).toFixed(2)));
      }
    }

    // 3. Recovery when resting in camp (if supplied) OR starvation attrition when out of supplies
    const foodEmpty = surviving.food <= 0.01;
    const fuelEmpty = model.fuelPerMove > 0 && surviving.fuel <= 0.01;

    if (foodEmpty || fuelEmpty) {
      surviving.morale = Math.max(
        0,
        Number((surviving.morale - (foodEmpty ? 8 : 4)).toFixed(1))
      );
      surviving.readiness = Math.max(
        0,
        Number((surviving.readiness - (foodEmpty ? 10 : 5)).toFixed(1))
      );
      if (foodEmpty) {
        const lost = Math.max(1, Math.round(surviving.size * 0.12));
        surviving.size = Math.max(0, surviving.size - lost);
      }
    } else if (!surviving.movedThisTurn && !surviving.attacked) {
      surviving.morale = Math.min(
        Math.max(MORALE_CFG.start + 5, surviving.morale),
        Number((surviving.morale + 3).toFixed(1))
      );
      surviving.readiness = Math.min(85, Number((surviving.readiness + 5).toFixed(1)));
      if (tile) {
        const entCap = Math.min(2, getEntrenchCap(tile, model));
        if (surviving.entrenchment < entCap) {
          surviving.entrenchment = Math.min(entCap, surviving.entrenchment + 1);
        }
      }
    }

    const postSupplyFrac = getRaiderSupplyFrac(model, surviving);
    const postRegionFrac = postRegion ? postRegion.loot / Math.max(1, postRegion.maxLoot) : 0;
    if (postSupplyFrac < 0.2 && postRegion && postRegionFrac >= 0.2 && postRegion.loot >= 0.4) {
      surviving.raiderResupplying = true;
    } else if (
      surviving.food >= postCap * 0.9 &&
      surviving.ammo >= postCap * 0.9 &&
      (model.fuelPerMove <= 0 || surviving.fuel >= postCap * 0.9)
    ) {
      surviving.raiderResupplying = false;
    }

    surviving.suppression = 0;
    surviving.recentLossFrac = 0;
    surviving.breakthrough = 0;

    if (
      surviving.size < model.step ||
      surviving.morale <= 0.01 ||
      surviving.readiness <= 0.01
    ) {
      toCollapse.add(surviving.id);
    }
  }

  if (toCollapse.size > 0) {
    state.units = state.units.filter((u) => !toCollapse.has(u.id));
  }

  reclaimTerritory(state);
}
