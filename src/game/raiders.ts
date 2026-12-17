import {
  MORALE_CFG,
  RAIDER_FACTION,
  READINESS_CFG,
  TERRAIN_MOVE_COST,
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
import type { GameState, HexTile, Unit, UnitModel, UnitType } from './types';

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
    sizes: [100, 150, 200, 250],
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
    sizes: [150, 200, 300, 400],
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
    sizes: [200, 300, 400, 500],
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
    sizes: [200, 250, 350, 450],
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
  return Math.max(1, Math.min(3, Math.ceil(deficitFrac / 0.38)));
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
  const resupplying = initialSupplyFrac < 0.2;

  return {
    id: state.nextUnitId++,
    modelId: model.id,
    type: model.chassis,
    x,
    y,
    owner: RAIDER_FACTION,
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
    raiderResupplying: resupplying,
    patrolTarget: null,
  };
}

const MIN_RAIDER_SPAWN_INTERVAL = 5;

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
  // Never spawn on seas (0), impassable ridges (6), or glaciers (7)
  if (tile.terrain === 0 || tile.terrain === 6 || tile.terrain === 7) return false;
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) return false;
  if (model.kind === 'vehicle' && tile.terrain === 4) return false;

  // Never spawn on islands (landmasses disconnected from mainland cities)
  const hk = hexKey(tile.x, tile.y);
  if (!mainlandKeys.has(hk)) return false;

  // Only spawn in strictly neutral, unoccupied territory
  if (tile.owner !== -1 || tile.regionCityId !== null) return false;
  if (occupied.has(hk) || cityKeys.has(hk)) return false;
  if (tile.buildings.length > 0 || tile.buildingProjects.length > 0) return false;

  // Avoid trapped 1-hex neutral pockets inside controlled territory or mountain rings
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

export function spawnInitialRaiders(state: GameState): void {
  ensureRaiderModels(state);
  const r = createRng((state.config.seed ^ 0x5a17d9) >>> 0);
  const scale = (state.width * state.height) / 330;
  const targetCount = Math.max(4, Math.round(7.5 * scale));

  const occupied = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );
  const cityKeys = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
  const mainlandKeys = getMainlandTileSet(state);
  const raiderSpots: [number, number][] = [];

  for (let attempt = 0; attempt < 600 && raiderSpots.length < targetCount; attempt++) {
    const arch = pickRaiderArchetype(r, 1);
    const model = state.models.find((m) => m.id === arch.id)!;

    // Sample a few candidate tiles and pick the best thematic spot
    let bestTile: { x: number; y: number; score: number } | null = null;
    for (let k = 0; k < 6; k++) {
      const tx = Math.floor(r() * state.width);
      const ty = Math.floor(r() * state.height);
      const tile = state.tiles[ty * state.width + tx];
      if (!isValidRaiderSpawnTile(state, tile, model, occupied, cityKeys, mainlandKeys)) continue;
      if (state.cities.some((c) => hexDistance(c.x, c.y, tx, ty, state.width) < 4)) continue;
      if (state.units.some((u) => u.owner >= 0 && hexDistance(u.x, u.y, tx, ty, state.width) < 3)) continue;
      if (raiderSpots.some(([rx, ry]) => hexDistance(rx, ry, tx, ty, state.width) < 2)) continue;

      let score = r() * 3;
      if (tile.ruins) score += 3;
      if (tile.terrain === 2 || tile.terrain === 3 || tile.terrain === 5) score += 1.5;
      if (state.villages.some((v) => hexDistance(v.x, v.y, tx, ty, state.width) <= 2)) score += 2;

      if (!bestTile || score > bestTile.score) {
        bestTile = { x: tx, y: ty, score };
      }
    }

    if (bestTile) {
      // Stagger starting supply (0.48..1.0) so raiders don't all stop on the same turn
      const initSupply = 0.48 + r() * 0.52;
      const unit = createRaiderUnit(state, arch, bestTile.x, bestTile.y, r, initSupply);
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

  const scale = (state.width * state.height) / 330;
  const maxRaiders = Math.max(4, Math.round(8 * scale));
  const currentRaiders = state.units.filter(
    (u) => u.owner === RAIDER_FACTION && u.carriedBy === null
  );
  if (currentRaiders.length >= maxRaiders) return;

  const r = createRng(
    (state.config.seed ^ (state.turn * 7919) ^ (state.nextUnitId * 313)) >>> 0
  );
  const spawnChance = currentRaiders.length < maxRaiders * 0.5 ? 0.4 : 0.22;
  if (r() > spawnChance) return;

  const arch = pickRaiderArchetype(r, state.turn);
  const model = state.models.find((m) => m.id === arch.id)!;
  const occupied = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );
  const cityKeys = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
  const mainlandKeys = getMainlandTileSet(state);

  const candidates: [number, number][] = [];
  for (const tile of state.tiles) {
    if (!isValidRaiderSpawnTile(state, tile, model, occupied, cityKeys, mainlandKeys)) continue;
    if (state.cities.some((c) => c.owner >= 0 && hexDistance(c.x, c.y, tile.x, tile.y, state.width) < 5)) continue;
    if (state.cities.some((c) => hexDistance(c.x, c.y, tile.x, tile.y, state.width) < 2)) continue;
    if (state.units.some((u) => u.owner >= 0 && hexDistance(u.x, u.y, tile.x, tile.y, state.width) < 3)) continue;
    candidates.push([tile.x, tile.y]);
  }

  if (candidates.length === 0) return;
  const [sx, sy] = candidates[Math.floor(r() * candidates.length)];
  const initSupply = 0.72 + r() * 0.28;
  const unit = createRaiderUnit(state, arch, sx, sy, r, initSupply);
  state.units.push(unit);
  state.lastRaiderSpawnTurn = state.turn;
  reclaimTerritory(state);
}

function pickPatrolDestination(
  state: GameState,
  unit: Unit,
  model: UnitModel,
  r: () => number
): [number, number] | null {
  const candidates: { x: number; y: number; score: number }[] = [];
  for (let i = 0; i < 24; i++) {
    const tx = Math.floor(r() * state.width);
    const ty = Math.floor(r() * state.height);
    const dist = hexDistance(unit.x, unit.y, tx, ty, state.width);
    if (dist < 3 || dist > 9) continue;
    const tile = state.tiles[ty * state.width + tx];
    if (!tile || TERRAIN_MOVE_COST[tile.terrain] > 9) continue;
    if (model.kind === 'vehicle' && tile.terrain === 4) continue;

    let score = r() * 3;
    if (tile.ruins) score += 2.5;
    if (state.villages.some((v) => v.x === tx && v.y === ty)) score += 2.2;
    if (tile.owner >= 0) score += 1.2;
    const city = state.cities.find((c) => c.x === tx && c.y === ty);
    if (city && city.isCapital) score -= 4;

    candidates.push({ x: tx, y: ty, score });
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

  const raiderIds = state.units
    .filter((u) => u.owner === RAIDER_FACTION && u.carriedBy === null)
    .map((u) => u.id);

  if (raiderIds.length === 0) return;

  const detMap = computeDetection(state, RAIDER_FACTION);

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

    // Check supply & resupply mode transitions
    const curFrac = getRaiderSupplyFrac(model, unit);
    if (curFrac < 0.2) {
      unit.raiderResupplying = true;
      unit.patrolTarget = null;
    } else if (
      unit.raiderResupplying &&
      unit.food >= cap * 0.98 &&
      unit.ammo >= cap * 0.98 &&
      (model.fuelPerMove <= 0 || unit.fuel >= cap * 0.98)
    ) {
      unit.raiderResupplying = false;
    }

    // Active (non-resupplying) raiders can move and attack
    if (!unit.raiderResupplying) {
      const potentialTargets = state.units
        .filter((e) => e.owner >= 0 && e.carriedBy === null)
        .sort(
          (a, b) =>
            hexDistance(unit.x, unit.y, a.x, a.y, state.width) -
            hexDistance(unit.x, unit.y, b.x, b.y, state.width)
        );

      const adjacentTarget = potentialTargets.find(
        (e) => hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= model.range
      );

      let attackedBeforeMove = false;
      if (adjacentTarget && unit.ammo > 0.01 && unit.readiness >= 15) {
        const preview = computeCombatPreview(
          state,
          unit.id,
          adjacentTarget.id,
          RAIDER_FACTION
        );
        if (preview.canAttack && preview.probableOutcome !== 'atk_retreat') {
          helpers.resolveAttack(state, unit.id, adjacentTarget.id);
          attackedBeforeMove = true;
        }
      }

      // If unit survived and didn't fight in place, move toward target or patrol waypoint
      const stillAlive = state.units.some((u) => u.id === unit.id);
      if (stillAlive && !attackedBeforeMove && unit.mv > 0.01) {
        const reach = helpers.computeReach(state, unit, detMap);
        if (reach.size > 0) {
          const nearbyEnemy = potentialTargets.find(
            (e) =>
              hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= 5 &&
              !state.cities.some((c) => c.x === e.x && c.y === e.y && c.isCapital)
          );

          let goal: [number, number] | null = nearbyEnemy
            ? [nearbyEnemy.x, nearbyEnemy.y]
            : (unit.patrolTarget ?? null);

          if (
            !goal ||
            hexDistance(unit.x, unit.y, goal[0], goal[1], state.width) <= 1
          ) {
            goal = pickPatrolDestination(state, unit, model, r);
            unit.patrolTarget = goal;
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

          // Avoid getting stuck if direct route is blocked by water/ridges: step to a random reachable hex
          if (!bestPos) {
            const entries = Array.from(reach.entries());
            const pick = entries[Math.floor(r() * entries.length)];
            if (pick) {
              const [rx, ry] = pick[0].split(',').map(Number);
              bestPos = [rx, ry, pick[1]];
              unit.patrolTarget = pickPatrolDestination(state, unit, model, r);
            }
          }

          if (bestPos) {
            helpers.moveUnit(state, unit, bestPos[0], bestPos[1], bestPos[2]);
          }
        }

        // After moving, check if we walked into attack range of an enemy
        if (
          state.units.some((u) => u.id === unit.id) &&
          !unit.attacked &&
          unit.mv > 0.01 &&
          unit.ammo > 0.01 &&
          unit.readiness >= 15
        ) {
          const postTarget = state.units.find(
            (e) =>
              e.owner >= 0 &&
              e.carriedBy === null &&
              hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= model.range
          );
          if (postTarget) {
            const preview = computeCombatPreview(
              state,
              unit.id,
              postTarget.id,
              RAIDER_FACTION
            );
            if (preview.canAttack && preview.probableOutcome !== 'atk_retreat') {
              helpers.resolveAttack(state, unit.id, postTarget.id);
            }
          }
        }
      }
    }

    // End of raider unit turn: apply supply drain (if moved) or replenish (if stood in hex)
    const surviving = state.units.find((u) => u.id === unit.id);
    if (!surviving) continue;

    const postCap = getRaiderSupplyCap(model, surviving);
    const tile = state.tiles[surviving.y * state.width + surviving.x];

    if (surviving.movedThisTurn) {
      const mvSpent = Math.max(0.5, maxAp - surviving.mv);
      const terrainExtra =
        tile &&
        (tile.terrain === 3 ||
          tile.terrain === 4 ||
          tile.terrain === 5 ||
          tile.terrain === 7)
          ? 0.03
          : 0;
      // ~25-33% supply spent per move turn -> 3-4 turns of movement before stopping
      const drainFrac = Math.min(0.34, 0.23 + 0.07 * (mvSpent / Math.max(1, maxAp)) + terrainExtra);
      const drain = Number((postCap * drainFrac).toFixed(2));
      surviving.food = Math.max(0, Number((surviving.food - drain).toFixed(2)));
      if (model.fuelPerMove > 0) {
        surviving.fuel = Math.max(0, Number((surviving.fuel - drain).toFixed(2)));
      }
      if (getRaiderSupplyFrac(model, surviving) < 0.2) {
        surviving.raiderResupplying = true;
        surviving.patrolTarget = null;
      }
      surviving.entrenchment = 0;
    } else {
      // Standing in hex: replenish ~35-42% supply per turn -> 2-3 turns to recover
      const gainFrac =
        tile && (tile.terrain === 1 || tile.terrain === 2 || tile.ruins)
          ? 0.42
          : tile && (tile.terrain === 4 || tile.terrain === 5 || tile.terrain === 7)
            ? 0.35
            : 0.38;
      const gain = Number((postCap * gainFrac).toFixed(2));
      surviving.food = Math.min(postCap, Number((surviving.food + gain).toFixed(2)));
      if (model.fuelPerMove > 0) {
        surviving.fuel = Math.min(postCap, Number((surviving.fuel + gain).toFixed(2)));
      }
      if (!surviving.attacked) {
        surviving.ammo = Math.min(postCap, Number((surviving.ammo + gain).toFixed(2)));
        surviving.morale = Math.min(
          Math.max(MORALE_CFG.start + 5, surviving.morale),
          Number((surviving.morale + 3).toFixed(1))
        );
        surviving.readiness = Math.min(
          85,
          Number((surviving.readiness + 5).toFixed(1))
        );
        if (tile) {
          const entCap = Math.min(2, getEntrenchCap(tile, model));
          if (surviving.entrenchment < entCap) {
            surviving.entrenchment = Math.min(entCap, surviving.entrenchment + 1);
          }
        }
      }

      const fullRestored =
        surviving.food >= postCap * 0.98 &&
        surviving.ammo >= postCap * 0.98 &&
        (model.fuelPerMove <= 0 || surviving.fuel >= postCap * 0.98);
      if (fullRestored) {
        surviving.food = postCap;
        surviving.ammo = postCap;
        if (model.fuelPerMove > 0) surviving.fuel = postCap;
        surviving.raiderResupplying = false;
      }
    }

    surviving.suppression = 0;
    surviving.recentLossFrac = 0;
    surviving.breakthrough = 0;
  }

  reclaimTerritory(state);
}
