import {
  CITY_BUILDING_DEFS,
  FACTION_COLORS,
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  HQ_LIMIT,
  HQ_MAX_ATTACHED,
  HQ_SURCHARGE,
  MAX_HEX_LEVEL,
  MORALE_CFG,
  PRIVATE_POOL_BUILD_COST,
  RAIDER_FACTION,
  RAW_RESOURCE_META,
  READINESS_CFG,
  ROAD_META,
  STAGES_AT_FULL_AP,
  STATE_VERSION,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  TRADABLE_RESOURCE_KEYS,
  addResourceCosts,
  getHexBuildingInvestedCost,
  getHexBuildingRate,
  getMaterialBuildSpec,
  getResourceMarketPrice,
  getRoadBuildSpec,
  getHalfResourceCost,
} from './constants';
import {
  type DetectionInfo,
  computeCombatPreview,
  computeDetection,
  getEntrenchCap,
  isUnitExposed,
  resolveCombat,
} from './combat';
import {
  createStarterModelsForFaction,
  designNewModel,
  getLatestFactionModels,
  getModelById,
  getModelStepsCost,
  getPopulationForSize,
  getRefitCost,
  getTrainingTurns,
  getUnitMaxAp,
  getUnitModel,
  redesignExistingModel,
} from './design';
import {
  advanceConstructionTurn,
  applyEconomyTurn,
  canAffordCost,
  computeCostMaterialWeight,
  createEmptyPrivateStockpile,
  createStarterStockpile,
  deductCost,
  getPrivateStockpile,
  getWaterPumpSource,
  isAutoProcureEnabled,
  isBuildingUnlocked,
  refundCost,
  resolveBuildingMaterial,
  resolveCostWithProcurement,
  resolveHexBuildWithRoad,
  resolveNationalizeHex,
  resolveRoadMaterial,
  resolveUpgradeMaterial,
  ruinsTotal,
} from './economy';
import { getNeighbors, hexDistance, hexKey, planetName } from './hexMath';
import {
  canClaimOrControl,
  computeFactionLogistics,
  findAutoRoadPlan,
  getUnitHeadcount,
  reclaimTerritory,
} from './logistics';
import { generatePlanetWorld } from './planetGen';
import {
  maybeSpawnWildRaider,
  runRaidersTurn,
  spawnInitialRaiders,
} from './raiders';
import {
  addToReserve,
  autoReinforceUnits,
  getMaxReservePopulation,
  getTotalReservePopulation,
  processTrainingAndReturns,
  takeFromReserve,
} from './reserves';
import type {
  BuildMaterial,
  DerivedResourceType,
  GameAction,
  GameState,
  HexBuildingType,
  HexTile,
  HexUpgradeLevel,
  LogisticsSnapshot,
  PlanetConfig,
  RawResourceType,
  RoadTier,
  Unit,
  UnitModel,
  UnitType,
} from './types';

export function createUnitFromModel(
  id: number,
  owner: number,
  model: UnitModel,
  x: number,
  y: number,
  opts?: {
    size?: number;
    mv?: number;
    isHq?: boolean;
    experience?: number;
    morale?: number;
    readiness?: number;
  }
): Unit {
  const size = opts?.size ?? model.fullSize;
  const ratio = size / Math.max(1, model.fullSize);
  const cap = Number((model.supplyCapacity * ratio).toFixed(2));
  return {
    id,
    modelId: model.id,
    type: model.chassis,
    x,
    y,
    owner,
    size,
    mv: opts?.mv ?? 0,
    attacked: false,
    morale: opts?.morale ?? MORALE_CFG.start,
    readiness: opts?.readiness ?? READINESS_CFG.start,
    experience: opts?.experience ?? 0,
    entrenchment: 0,
    fuel: cap,
    ammo: cap,
    food: cap,
    breakthrough: 0,
    suppression: 0,
    recentLossFrac: 0,
    carriedBy: null,
    cargoUnitId: null,
    isHq: opts?.isHq ?? false,
    hqId: null,
    attachedIds: [],
    movedThisTurn: false,
    disembarkedThisTurn: false,
  };
}

export function syncHqInvariants(state: GameState): void {
  const unitMap = new Map<number, Unit>();
  for (const u of state.units) {
    if (!Array.isArray(u.attachedIds)) u.attachedIds = [];
    unitMap.set(u.id, u);
  }
  // Reset attachedIds cleanly and rebuild from valid hqId links
  for (const u of state.units) {
    if (u.isHq) {
      u.hqId = null;
    }
    u.attachedIds = [];
  }
  for (const u of state.units) {
    if (u.isHq || u.hqId === null || u.carriedBy !== null) {
      if (u.carriedBy !== null) u.hqId = null;
      continue;
    }
    const hq = unitMap.get(u.hqId);
    if (!hq || !hq.isHq || hq.owner !== u.owner || hq.attachedIds.length >= HQ_MAX_ATTACHED) {
      u.hqId = null;
    } else {
      hq.attachedIds.push(u.id);
    }
  }
}

function handleRemovedUnits(state: GameState, removedIds: Set<number>): void {
  if (removedIds.size === 0) return;
  for (const u of state.units) {
    if (removedIds.has(u.id)) continue;
    if (u.hqId !== null && removedIds.has(u.hqId)) {
      u.hqId = null;
      u.morale = Math.max(1, Number((u.morale - MORALE_CFG.hqLossPenalty).toFixed(1)));
      state.log.push(`Штаб уничтожен: отряд потерял управление (−${MORALE_CFG.hqLossPenalty} морали)`);
    }
    if (u.attachedIds?.length) {
      u.attachedIds = u.attachedIds.filter((id) => !removedIds.has(id));
    }
    if (u.cargoUnitId !== null && removedIds.has(u.cargoUnitId)) {
      u.cargoUnitId = null;
    }
    if (u.carriedBy !== null && removedIds.has(u.carriedBy)) {
      u.carriedBy = null;
    }
  }
  state.units = state.units.filter((u) => !removedIds.has(u.id));
  syncHqInvariants(state);
}

export function createSetupState(prevConfig?: PlanetConfig): GameState {
  const config: PlanetConfig = prevConfig ?? {
    seed: Math.floor(Math.random() * 1_000_000_000),
    size: 1,
    water: 1,
    climate: 1,
    ruggedness: 1,
    players: 2,
  };
  const world = generatePlanetWorld(config);
  const players = Array.from({ length: config.players }, (_, i) => ({
    id: i === 0 ? 'local-p1' : `ai-${i}`,
    name: i === 0 ? `Вы (${FACTION_NAMES[i]})` : `ИИ · ${FACTION_NAMES[i]}`,
    isAI: i !== 0,
    color: FACTION_COLORS[i],
  }));

  return {
    version: STATE_VERSION,
    phase: 'setup',
    config,
    planetName: planetName(config.seed),
    width: world.width,
    height: world.height,
    turn: 1,
    currentFaction: 0,
    players,
    tiles: world.tiles,
    riverEdges: world.riverEdges,
    cities: world.cities,
    villages: world.villages,
    units: [],
    nextUnitId: 1,
    models: [],
    nextModelId: 1,
    reserves: [],
    trainingQueue: [],
    nextOrderId: 1,
    returnQueue: [],
    lastBattleReport: null,
    nextReportId: 1,
    stockpiles: players.map(() => createStarterStockpile()),
    privateStockpiles: players.map(() => createEmptyPrivateStockpile()),
    autoProcurePrivate: players.map(() => true),
    autoTradeRules: players.map(() => ({})),
    research: players.map(() => []),
    lastRaiderSpawnTurn: 1,
    log: ['Настройте параметры планеты и нажмите «Начать колонизацию».'],
    winner: null,
  };
}

export function startGameState(state: GameState): GameState {
  const world = generatePlanetWorld(state.config);
  const units: Unit[] = [];
  const models: UnitModel[] = [];
  const reserves: GameState['reserves'] = [];
  let nextUnitId = 1;
  let nextModelId = 1;

  for (let i = 0; i < state.config.players; i++) {
    const starter = createStarterModelsForFaction(i, nextModelId);
    models.push(...starter.models);
    nextModelId = starter.nextModelId;

    const findModel = (chassis: UnitModel['chassis']) =>
      starter.models.find((m) => m.chassis === chassis)!;

    const infModel = findModel('inf');

    // Small starting reserve (1 step infantry per faction)
    reserves.push({ faction: i, modelId: infModel.id, amount: infModel.step });

    const cap = world.capitals[i];
    const passableAdj = getNeighbors(cap[0], cap[1], world.width, world.height).filter(
      ([nx, ny]) => TERRAIN_MOVE_COST[world.tiles[ny * world.width + nx].terrain] < 9
    );
    if (passableAdj.length < 2) {
      for (let y = 0; y < world.height && passableAdj.length < 2; y++) {
        for (let x = 0; x < world.width && passableAdj.length < 2; x++) {
          if (hexDistance(cap[0], cap[1], x, y, world.width) === 2) {
            const tile = world.tiles[y * world.width + x];
            if (
              tile &&
              TERRAIN_MOVE_COST[tile.terrain] < 9 &&
              !passableAdj.some(([ax, ay]) => ax === x && ay === y)
            ) {
              passableAdj.push([x, y]);
            }
          }
        }
      }
    }

    const hq = createUnitFromModel(nextUnitId++, i, infModel, cap[0], cap[1], {
      isHq: true,
      mv: i === 0 ? infModel.mv : 0,
    });
    units.push(hq);

    for (let s = 0; s < 2; s++) {
      const spot = passableAdj[s];
      if (!spot) break;
      const inf = createUnitFromModel(nextUnitId++, i, infModel, spot[0], spot[1], {
        mv: i === 0 ? infModel.mv : 0,
      });
      inf.hqId = hq.id;
      hq.attachedIds.push(inf.id);
      units.push(inf);
    }
  }

  const next: GameState = {
    ...state,
    version: STATE_VERSION,
    phase: 'play',
    planetName: planetName(state.config.seed),
    width: world.width,
    height: world.height,
    turn: 1,
    currentFaction: 0,
    tiles: world.tiles,
    riverEdges: world.riverEdges,
    cities: world.cities,
    villages: world.villages,
    units,
    nextUnitId,
    models,
    nextModelId,
    reserves,
    trainingQueue: [],
    nextOrderId: 1,
    returnQueue: [],
    lastBattleReport: null,
    nextReportId: 1,
    stockpiles: state.players.map(() => createStarterStockpile()),
    privateStockpiles: state.players.map(() => createEmptyPrivateStockpile()),
    autoProcurePrivate: state.players.map(() => true),
    autoTradeRules: state.players.map(() => ({})),
    research: state.players.map(() => []),
    lastRaiderSpawnTurn: 1,
    log: [
      `Высадка на планете ${planetName(state.config.seed)} завершена. Разбирайте руины, проектируйте войска и формируйте штабы.`,
    ],
    winner: null,
  };
  reclaimTerritory(next);
  spawnInitialRaiders(next);
  syncHqInvariants(next);
  return next;
}

export function validateBuildOnHex(
  state: GameState,
  tile: HexTile,
  buildingType: HexBuildingType,
  faction: number,
  resource?: RawResourceType,
  material: BuildMaterial = 'steel'
): { ok: boolean; reason?: string } {
  if (!isBuildingUnlocked(state, faction, buildingType)) {
    return { ok: false, reason: 'Требуется исследование' };
  }
  if (tile.owner !== faction) {
    return { ok: false, reason: 'Гекс вне вашей территории' };
  }
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) {
    return { ok: false, reason: 'Непроходимый ландшафт' };
  }
  const hasCity = state.cities.some((c) => c.x === tile.x && c.y === tile.y);
  if (hasCity) {
    if (buildingType === 'outpost') {
      return { ok: false, reason: 'Форпост строится только вне города' };
    }
    const isFeatureUnique =
      buildingType === 'recycler' ||
      buildingType === 'sawmill' ||
      buildingType === 'water_pump' ||
      buildingType === 'glacier_water_pump' ||
      Boolean(HEX_BUILDING_DEFS[buildingType].depositRequired);
    if (
      isFeatureUnique &&
      (tile.buildings.some((b) => b.type === buildingType && b.ownership === 'public') ||
        tile.buildingProjects.some(
          (p) =>
            p.kind === 'building' &&
            p.buildingType === buildingType &&
            p.ownership !== 'private'
        ))
    ) {
      return { ok: false, reason: 'Такая постройка в городе уже есть или строится' };
    }
  } else if (
    tile.buildings.length > 0 ||
    tile.buildingProjects.some((p) => p.kind === 'building')
  ) {
    return { ok: false, reason: 'На гексе уже есть постройка' };
  }

  const def = HEX_BUILDING_DEFS[buildingType];
  if (def.requiresRuins) {
    if (ruinsTotal(tile.ruins) <= 0) {
      return { ok: false, reason: 'Требуются неразобранные руины' };
    }
  } else if (def.requiresForest) {
    if (tile.terrain !== 2) {
      return { ok: false, reason: 'Лесопилка строится только в лесу' };
    }
  } else if (buildingType === 'water_pump') {
    if (!getWaterPumpSource(state, tile)) {
      return { ok: false, reason: 'Требуется скважина H₂O, река или берег моря' };
    }
  } else if (buildingType === 'glacier_water_pump') {
    if (tile.terrain !== 7) {
      return { ok: false, reason: 'Требуется ледник (полярный гекс)' };
    }
  } else if (buildingType === 'deep_extractor') {
    if (!resource || resource === 'timber') {
      return { ok: false, reason: 'Выберите допустимый ресурс' };
    }
  } else if (def.depositRequired) {
    if (!tile.deposit || tile.deposit.type !== def.depositRequired) {
      return { ok: false, reason: 'Требуется профильное месторождение' };
    }
    if (tile.deposit.reserves <= 0) {
      return { ok: false, reason: 'Месторождение истощено' };
    }
  } else if (buildingType === 'farm') {
    if (TERRAIN_FERTILITY[tile.terrain] <= 0) {
      return { ok: false, reason: 'Фермы нельзя строить в горах' };
    }
  }

  const resolved = resolveHexBuildWithRoad(state, tile, def, material, faction);
  if (!resolved.affordable) {
    const steelSpec = getMaterialBuildSpec(def, 'steel');
    const woodSpec = getMaterialBuildSpec(def, 'timber');
    const canAffordBase =
      canAffordCost(state.stockpiles[faction], steelSpec.cost) ||
      canAffordCost(state.stockpiles[faction], woodSpec.cost);
    if (resolved.roadPlan.neededTiles.length > 0 && canAffordBase) {
      return { ok: false, reason: 'Недостаточно ресурсов на автодорогу' };
    }
    return { ok: false, reason: 'Недостаточно ресурсов' };
  }
  return { ok: true };
}

export function validateBuildRoad(
  state: GameState,
  tile: HexTile,
  tier: RoadTier,
  faction: number,
  allowEngineerFrontier = false,
  material: BuildMaterial = 'steel'
): { ok: boolean; reason?: string } {
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) {
    return { ok: false, reason: 'Непроходимый рельеф' };
  }
  if (tile.road >= tier) {
    return { ok: false, reason: 'Дорога этого или выше уровня уже есть' };
  }
  if (tile.roadProject && (tile.roadProject.targetRoad ?? 0) >= tier) {
    return { ok: false, reason: 'Дорога уже строится' };
  }
  if (!allowEngineerFrontier && !canClaimOrControl(tile, faction, state)) {
    return { ok: false, reason: 'Клетка вне зоны контроля или не граничит с ней' };
  }
  const resolved = resolveRoadMaterial(
    state.stockpiles[faction],
    tier,
    material,
    getPrivateStockpile(state, faction),
    isAutoProcureEnabled(state, faction)
  );
  if (!resolved.affordable) {
    return { ok: false, reason: 'Недостаточно ресурсов для дороги' };
  }
  return { ok: true };
}

export function computeVisibility(state: GameState, viewerFaction: number): Set<string> {
  const vis = new Set<string>();
  if (state.phase === 'setup') {
    for (const t of state.tiles) vis.add(hexKey(t.x, t.y));
    return vis;
  }

  const sources: { x: number; y: number; r: number }[] = [];
  for (const c of state.cities) {
    if (c.owner === viewerFaction) sources.push({ x: c.x, y: c.y, r: 4 });
  }
  for (const u of state.units) {
    if (u.owner === viewerFaction) sources.push({ x: u.x, y: u.y, r: 3 });
  }
  for (const t of state.tiles) {
    if (t.owner === viewerFaction && (t.buildings.length > 0 || t.road > 0)) {
      const hasOutpost = t.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0);
      sources.push({ x: t.x, y: t.y, r: hasOutpost ? 3 : 2 });
    }
  }

  for (const t of state.tiles) {
    if (t.owner === viewerFaction || sources.some((s) => hexDistance(s.x, s.y, t.x, t.y, state.width) <= s.r)) {
      vis.add(hexKey(t.x, t.y));
    }
  }
  return vis;
}

export function computeUnitReach(
  state: GameState,
  unit: Unit,
  detectionMap?: Map<number, DetectionInfo>
): Map<string, number> {
  if (unit.carriedBy !== null) return new Map();
  if (unit.owner === RAIDER_FACTION && unit.raiderResupplying) return new Map();
  const model = getUnitModel(state, unit);
  if (model.fuelPerMove > 0 && unit.fuel <= 0.01) return new Map();
  if (unit.mv <= 0) return new Map();

  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const occ = new Set<string>();
  for (const u of state.units) {
    if (u.carriedBy !== null) continue;
    if (u.owner === unit.owner || (detMap.get(u.id)?.level ?? 0) >= 1) {
      occ.add(hexKey(u.x, u.y));
    }
  }
  const raiderCityBlocks =
    unit.owner === RAIDER_FACTION
      ? new Set(state.cities.map((c) => hexKey(c.x, c.y)))
      : null;

  const startKey = hexKey(unit.x, unit.y);
  const best = new Map<string, number>([[startKey, unit.mv]]);
  const queue: [number, number, number][] = [[unit.x, unit.y, unit.mv]];

  while (queue.length > 0) {
    queue.sort((a, b) => b[2] - a[2]);
    const [cx, cy, mv] = queue.shift()!;
    if ((best.get(hexKey(cx, cy)) ?? -1) > mv) continue;

    const fromTile = state.tiles[cy * state.width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nKey = hexKey(nx, ny);
      const toTile = state.tiles[ny * state.width + nx];
      if (TERRAIN_MOVE_COST[toTile.terrain] > 9 || occ.has(nKey)) continue;
      if (raiderCityBlocks?.has(nKey)) continue;
      if (model.kind === 'vehicle' && toTile.terrain === 4) continue;

      let stepCost = TERRAIN_MOVE_COST[toTile.terrain];
      const linkRoad = Math.min(fromTile.road, toTile.road) as RoadTier;
      if (linkRoad >= 2) stepCost = 0.5;
      else if (linkRoad === 1) stepCost = Math.min(stepCost, 1);

      const rem = mv - stepCost;
      if (rem < -0.001 && mv !== unit.mv) continue;
      const clampedRem = Math.max(0, Number(rem.toFixed(2)));
      if ((best.get(nKey) ?? -1) < clampedRem) {
        best.set(nKey, clampedRem);
        queue.push([nx, ny, clampedRem]);
      }
    }
  }
  best.delete(startKey);
  return best;
}

export function computeUnitTargets(
  state: GameState,
  unit: Unit,
  visible: Set<string>,
  detectionMap?: Map<number, DetectionInfo>
): Set<number> {
  if (unit.carriedBy !== null) return new Set();
  if (unit.mv <= 0.001 || unit.ammo <= 0.01 || unit.readiness < 15) return new Set();

  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const model = getUnitModel(state, unit);
  const range = model.range;
  const targets = new Set<number>();
  for (const other of state.units) {
    if (other.owner === unit.owner || other.carriedBy !== null) continue;
    const det = detMap.get(other.id);
    const detected = det ? det.level >= 1 : visible.has(hexKey(other.x, other.y));
    if (detected && hexDistance(unit.x, unit.y, other.x, other.y, state.width) <= range) {
      targets.add(other.id);
    }
  }
  return targets;
}

const isFactionAlive = (state: GameState, faction: number) =>
  state.cities.some((c) => c.owner === faction);

function findRegionCityForTile(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  preferredCityId?: string
) {
  if (preferredCityId) {
    const pref = state.cities.find((c) => c.id === preferredCityId && c.owner === faction);
    if (pref) return pref;
  }
  const tile = state.tiles[y * state.width + x];
  if (tile?.regionCityId) {
    const reg = state.cities.find((c) => c.id === tile.regionCityId && c.owner === faction);
    if (reg) return reg;
  }
  const owned = state.cities.filter((c) => c.owner === faction);
  if (owned.length === 0) return null;
  return owned.reduce((best, c) =>
    hexDistance(x, y, c.x, c.y, state.width) < hexDistance(x, y, best.x, best.y, state.width) ? c : best
  );
}

function payBuilderWages(
  state: GameState,
  faction: number,
  x: number,
  y: number,
  credits: number,
  preferredCityId?: string
): string | undefined {
  const city = findRegionCityForTile(state, faction, x, y, preferredCityId);
  if (!city) return undefined;
  if (credits > 0) {
    city.privateEco.citizenCredits = Number(
      (city.privateEco.citizenCredits + credits).toFixed(1)
    );
  }
  return city.id;
}

function ensurePrivateMarketFields(state: GameState): void {
  if (!state.privateStockpiles) {
    state.privateStockpiles = state.players.map(() => createEmptyPrivateStockpile());
  }
  if (!state.autoProcurePrivate) {
    state.autoProcurePrivate = state.players.map(() => true);
  }
  if (!state.autoTradeRules) {
    state.autoTradeRules = state.players.map(() => ({}));
  }
  for (let i = 0; i < state.players.length; i++) {
    if (!state.privateStockpiles[i]) state.privateStockpiles[i] = createEmptyPrivateStockpile();
    if (state.autoProcurePrivate[i] === undefined) state.autoProcurePrivate[i] = true;
    if (!state.autoTradeRules[i]) state.autoTradeRules[i] = {};
  }
}

function applyProcurementCost(
  state: GameState,
  faction: number,
  cost: { raw?: Partial<Record<RawResourceType, number>>; derived?: Partial<Record<string, number>> },
  x: number,
  y: number,
  preferredCityId?: string
): ReturnType<typeof resolveCostWithProcurement> | null {
  ensurePrivateMarketFields(state);
  const privStock = state.privateStockpiles[faction];
  const autoProc = isAutoProcureEnabled(state, faction);
  const proc = resolveCostWithProcurement(state.stockpiles[faction], privStock, cost, autoProc);
  if (!proc.affordable) return null;

  deductCost(state.stockpiles[faction], proc.stateCost);
  deductCost(privStock, proc.privateCost);
  if (proc.procurementCredits > 0) {
    const city = findRegionCityForTile(state, faction, x, y, preferredCityId);
    if (city) {
      city.privateEco.regionalPool = Number(
        (city.privateEco.regionalPool + proc.procurementCredits).toFixed(1)
      );
      city.privateEco.lastStateSalesRevenue = Number(
        ((city.privateEco.lastStateSalesRevenue ?? 0) + proc.procurementCredits).toFixed(1)
      );
    }
  }
  return proc;
}

function refundProjectWithWages(
  state: GameState,
  faction: number,
  cost: { raw?: Partial<Record<RawResourceType, number>>; derived?: Partial<Record<string, number>> },
  turnsDone: number,
  turnsTotal: number,
  x: number,
  y: number,
  regionCityId?: string
): void {
  const materialOnly = {
    raw: cost.raw,
    derived: cost.derived ? { ...cost.derived, credits: undefined } : undefined,
  };
  refundCost(state.stockpiles[faction], materialOnly);

  const credits = cost.derived?.credits ?? 0;
  if (credits <= 0) return;
  const city = findRegionCityForTile(state, faction, x, y, regionCityId);
  if (!city) {
    state.stockpiles[faction].derived.credits = Number(
      (state.stockpiles[faction].derived.credits + credits).toFixed(1)
    );
    return;
  }
  const unspentShare = turnsDone <= 0 ? 1 : Math.max(0, 1 - turnsDone / Math.max(1, turnsTotal));
  const targetRefund = Number((credits * unspentShare).toFixed(1));
  const reclaimable = Math.min(city.privateEco.citizenCredits, targetRefund);
  city.privateEco.citizenCredits = Number(
    (city.privateEco.citizenCredits - reclaimable).toFixed(1)
  );
  state.stockpiles[faction].derived.credits = Number(
    (state.stockpiles[faction].derived.credits + reclaimable).toFixed(1)
  );
}

function applyResolvedBattle(
  next: GameState,
  atkId: number,
  defId: number,
  isAmbush: boolean
): {
  attackerSurvived: boolean;
  defenderCleared: boolean;
  winner: 'attacker' | 'defender';
  exploitGranted: boolean;
} {
  const atk = next.units.find((u) => u.id === atkId);
  const def = next.units.find((u) => u.id === defId);
  if (!atk || !def) {
    return {
      attackerSurvived: Boolean(atk),
      defenderCleared: !def,
      winner: 'defender',
      exploitGranted: false,
    };
  }

  const atkModel = getUnitModel(next, atk);
  const defModel = getUnitModel(next, def);
  const atkSupply = computeFactionLogistics(next, atk.owner);
  const defSupply = computeFactionLogistics(next, def.owner);
  const res = resolveCombat(next, atk, def, {
    atkSupply,
    defSupply,
    isAmbush,
  });

  // Write updated stats back onto the cloned state
  const applyUpdated = (target: Unit, src: Unit) => {
    target.size = src.size;
    target.mv = src.mv;
    target.attacked = src.attacked;
    target.morale = src.morale;
    target.readiness = src.readiness;
    target.experience = src.experience;
    target.entrenchment = src.entrenchment;
    target.fuel = src.fuel;
    target.ammo = src.ammo;
    target.food = src.food;
    target.breakthrough = src.breakthrough;
    target.suppression = src.suppression;
    target.recentLossFrac = src.recentLossFrac;
  };

  applyUpdated(atk, res.attackerAfter);
  applyUpdated(def, res.defenderAfter);

  const defTile = next.tiles[def.y * next.width + def.x];
  if (defTile && res.breachedHex) {
    defTile.breachTurn = next.turn;
  }

  const removed = new Set<number>();

  if (res.passengerAfter && def.cargoUnitId !== null) {
    const passUnit = next.units.find((u) => u.id === def.cargoUnitId);
    if (passUnit) {
      applyUpdated(passUnit, res.passengerAfter);
      passUnit.carriedBy = res.passengerAfter.carriedBy;
      passUnit.x = res.passengerAfter.x;
      passUnit.y = res.passengerAfter.y;
      if (passUnit.size <= 0) {
        removed.add(passUnit.id);
      }
      if (res.defenderDisbanded) {
        def.cargoUnitId = null;
      }
    }
  }

  if (res.attackerDisbanded && atk.cargoUnitId !== null) {
    const atkPass = next.units.find((u) => u.id === atk.cargoUnitId);
    if (atkPass) {
      const atkPassModel = getUnitModel(next, atkPass);
      const survivors = Math.max(0, Math.round(atkPass.size * 0.3));
      atkPass.size = survivors < atkPassModel.step ? 0 : survivors;
      atkPass.morale = Math.max(1, Number((atkPass.morale - 30).toFixed(1)));
      atkPass.carriedBy = null;
      atkPass.x = atk.x;
      atkPass.y = atk.y;
      const occupiedByOther = next.units.some(
        (u) => u.id !== atk.id && u.id !== atkPass.id && u.carriedBy === null && u.x === atk.x && u.y === atk.y
      );
      if (atkPass.size <= 0 || occupiedByOther) {
        removed.add(atkPass.id);
      }
      atk.cargoUnitId = null;
    }
  }

  // Retreat placement
  if (!res.defenderDisbanded && res.defenderRetreatedTo) {
    def.x = res.defenderRetreatedTo[0];
    def.y = res.defenderRetreatedTo[1];
    if (def.cargoUnitId !== null) {
      const p = next.units.find((u) => u.id === def.cargoUnitId);
      if (p) {
        p.x = def.x;
        p.y = def.y;
      }
    }
  }
  if (!res.attackerDisbanded && res.attackerRetreatedTo) {
    atk.x = res.attackerRetreatedTo[0];
    atk.y = res.attackerRetreatedTo[1];
    if (atk.cargoUnitId !== null) {
      const p = next.units.find((u) => u.id === atk.cargoUnitId);
      if (p) {
        p.x = atk.x;
        p.y = atk.y;
      }
    }
  }

  // Update model fieldXp
  const mAtk = next.models.find((m) => m.id === atkModel.id);
  if (mAtk) mAtk.fieldXp += res.xpGainAtk;
  const mDef = next.models.find((m) => m.id === defModel.id);
  if (mDef) mDef.fieldXp += res.xpGainDef;

  // Queue casualty returns (3 turns) for regular factions
  if (!next.returnQueue) next.returnQueue = [];
  if (res.woundedAtk > 0 && atk.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: atk.owner,
      modelId: atkModel.id,
      amount: res.woundedAtk,
      crewAmount: 0,
      turnsLeft: 3,
      source: 'wounded',
    });
  }
  if (res.woundedDef > 0 && def.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: def.owner,
      modelId: defModel.id,
      amount: res.woundedDef,
      crewAmount: 0,
      turnsLeft: 3,
      source: 'wounded',
    });
  }
  if (res.repairedWinner > 0) {
    const winOwner = res.report.winner === 'attacker' ? atk.owner : def.owner;
    const winModelId = res.report.winner === 'attacker' ? atkModel.id : defModel.id;
    if (winOwner >= 0) {
      next.returnQueue.push({
        id: next.nextOrderId++,
        faction: winOwner,
        modelId: winModelId,
        amount: res.repairedWinner,
        crewAmount: 0,
        turnsLeft: 3,
        source: 'repair',
      });
    }
  }
  if (res.crewAtk > 0 && atk.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: atk.owner,
      modelId: atkModel.id,
      amount: 0,
      crewAmount: res.crewAtk,
      turnsLeft: 3,
      source: 'crew',
    });
  }
  if (res.crewDef > 0 && def.owner >= 0) {
    next.returnQueue.push({
      id: next.nextOrderId++,
      faction: def.owner,
      modelId: defModel.id,
      amount: 0,
      crewAmount: res.crewDef,
      turnsLeft: 3,
      source: 'crew',
    });
  }

  // Handle disbanded units
  if (res.attackerDisbanded) removed.add(atk.id);
  if (res.defenderDisbanded) removed.add(def.id);
  handleRemovedUnits(next, removed);

  next.lastBattleReport = res.report;
  next.nextReportId = (next.nextReportId ?? 1) + 1;

  const ambushPrefix = isAmbush ? 'Засада! ' : '';
  const winLabel = res.report.winner === 'attacker' ? 'победа ат.' : 'отражено';
  next.log.push(
    `${ambushPrefix}${atkModel.name} → ${defModel.name} (${res.report.stages.length} ст., ${winLabel}): −${res.report.defStartSize - res.report.defEndSize} / −${res.report.atkStartSize - res.report.atkEndSize}`
  );
  next.log = next.log.slice(-10);

  const defenderCleared =
    res.defenderDisbanded || Boolean(res.defenderRetreatedTo);
  return {
    attackerSurvived: !res.attackerDisbanded,
    defenderCleared,
    winner: res.report.winner,
    exploitGranted: res.report.exploitGranted,
  };
}

function moveUnitStepToTile(
  next: GameState,
  unit: Unit,
  targetX: number,
  targetY: number,
  remainingMv: number
): boolean {
  const model = getUnitModel(next, unit);
  const preMoveMv = unit.mv;
  const mvSpent = Math.max(0, preMoveMv - remainingMv);
  if (unit.owner >= 0 && model.fuelPerMove > 0) {
    const fuelCost = model.fuelPerMove * (unit.size / Math.max(1, model.fullSize)) * mvSpent;
    unit.fuel = Math.max(0, Number((unit.fuel - fuelCost).toFixed(2)));
  }

  // Ambush check: is there an enemy unit on target hex?
  const hiddenEnemy = next.units.find(
    (other) => other.owner !== unit.owner && other.carriedBy === null && other.x === targetX && other.y === targetY
  );
  let ambushExploit = false;
  if (hiddenEnemy) {
    const stageCost = Math.max(0.1, getUnitMaxAp(unit, model) / STAGES_AT_FULL_AP);
    unit.mv = Math.max(Math.min(Math.max(0.1, preMoveMv), stageCost), remainingMv);
    const outcome = applyResolvedBattle(next, unit.id, hiddenEnemy.id, true);
    ambushExploit = outcome.exploitGranted;
    if (!outcome.attackerSurvived || !outcome.defenderCleared || outcome.winner !== 'attacker') {
      unit.mv = 0;
      unit.movedThisTurn = true;
      unit.entrenchment = 0;
      reclaimTerritory(next);
      return false;
    }
  }

  unit.x = targetX;
  unit.y = targetY;
  unit.mv = hiddenEnemy
    ? Math.max(0, Math.min(unit.mv, ambushExploit ? remainingMv + 2 : remainingMv))
    : remainingMv;
  unit.entrenchment = 0;
  unit.movedThisTurn = true;
  if (mvSpent > 0 && !hiddenEnemy) {
    unit.readiness = Math.max(
      READINESS_CFG.moveFloor,
      Number((unit.readiness - Math.ceil(READINESS_CFG.moveDropPerMv * mvSpent)).toFixed(1))
    );
  }

  if (unit.cargoUnitId !== null) {
    const pass = next.units.find((u) => u.id === unit.cargoUnitId);
    if (pass) {
      pass.x = targetX;
      pass.y = targetY;
      pass.entrenchment = 0;
      pass.movedThisTurn = true;
      if (mvSpent > 0) {
        pass.readiness = Math.max(
          READINESS_CFG.moveFloor,
          Number(
            (pass.readiness - Math.ceil(READINESS_CFG.moveDropPerMv * 0.5 * mvSpent)).toFixed(1)
          )
        );
      }
    }
  }

  reclaimTerritory(next);

  const tile = next.tiles[targetY * next.width + targetX];
  if (tile && unit.owner >= 0) {
    const canCapture = getUnitHeadcount(next, unit) > 300;
    const city = next.cities.find((c) => c.x === targetX && c.y === targetY);
    if (
      canCapture &&
      tile.owner === unit.owner &&
      city &&
      city.owner !== unit.owner &&
      unit.type !== 'art' &&
      unit.type !== 'atomic'
    ) {
      city.owner = unit.owner;
      city.pendingDemolishes = {};
      city.pop = Math.max(500, Math.round(city.pop * 0.85));
      tile.road = Math.max(1, tile.road) as RoadTier;
      next.log.push(`${next.players[unit.owner].name} захватил город ${city.name}!`);
    }
  }
  const alive = next.players.map((_, i) => i).filter((i) => isFactionAlive(next, i));
  if (alive.length === 1) next.winner = alive[0];
  next.log = next.log.slice(-10);
  return true;
}

function tryRecruitUnitInternal(
  next: GameState,
  faction: number,
  cityId: string,
  modelId?: string,
  unitType?: UnitType,
  asHq = false
): { ok: boolean; reason?: string; unit?: Unit } {
  const city = next.cities.find((c) => c.id === cityId);
  if (!city || city.owner !== faction) {
    return { ok: false, reason: 'Город не принадлежит фракции' };
  }
  if (city.builtUnitTurn === next.turn) {
    return { ok: false, reason: 'В этом городе уже сформирован отряд на этом ходу' };
  }
  const latestModels = getLatestFactionModels(next, faction);
  const model =
    (modelId ? next.models.find((m) => m.id === modelId && m.faction === faction) : undefined) ??
    latestModels.find((m) => m.chassis === (unitType ?? 'inf')) ??
    getModelById(next, modelId ?? '', unitType ?? 'inf', faction);

  if (!model) return { ok: false, reason: 'Модель не найдена' };

  if (asHq) {
    const hqCount = next.units.filter((u) => u.owner === faction && u.isHq).length;
    if (hqCount >= HQ_LIMIT) {
      return { ok: false, reason: `Лимит штабов достигнут (${hqCount}/${HQ_LIMIT})` };
    }
  }

  const occ = new Set(next.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y)));
  const spot = [
    [city.x, city.y],
    ...getNeighbors(city.x, city.y, next.width, next.height),
  ].find(
    ([sx, sy]) =>
      TERRAIN_MOVE_COST[next.tiles[sy * next.width + sx].terrain] < 9 &&
      !(model.kind === 'vehicle' && next.tiles[sy * next.width + sx].terrain === 4) &&
      !occ.has(hexKey(sx, sy))
  );
  if (!spot) {
    return { ok: false, reason: 'Нет свободной клетки около города для формирования' };
  }

  ensurePrivateMarketFields(next);
  const privStock = next.privateStockpiles[faction];
  const autoProc = isAutoProcureEnabled(next, faction);

  const reserveAvail =
    next.reserves
      .filter((r) => r.faction === faction && r.modelId === model.id)
      .reduce((s, r) => s + r.amount, 0) ?? 0;

  const minSteps = Math.max(1, Math.ceil(model.minFormSize / model.step));
  const fullSteps = Math.max(minSteps, Math.round(model.fullSize / model.step));
  const availPop = Math.max(0, city.pop - 500);

  let chosenSteps = 0;
  let chosenReserveUsed = 0;
  let chosenFreshSteps = 0;
  let chosenFreshPop = 0;
  let chosenCost: ReturnType<typeof addResourceCosts> = {};

  for (let steps = fullSteps; steps >= minSteps; steps--) {
    const targetSize = steps * model.step;
    const fromRes = Math.min(targetSize, Math.floor(reserveAvail / model.step) * model.step);
    const freshSize = Math.max(0, targetSize - fromRes);
    const freshSteps = Math.ceil(freshSize / model.step);
    const freshPop = getPopulationForSize(model, freshSize);
    if (freshPop > availPop) continue;

    let totalCost = getModelStepsCost(model, freshSteps);
    if (asHq) totalCost = addResourceCosts(totalCost, HQ_SURCHARGE);

    const check = resolveCostWithProcurement(
      next.stockpiles[faction],
      privStock,
      totalCost,
      autoProc
    );
    if (check.affordable) {
      chosenSteps = steps;
      chosenReserveUsed = fromRes;
      chosenFreshSteps = freshSteps;
      chosenFreshPop = freshPop;
      chosenCost = totalCost;
      break;
    }
  }

  if (chosenSteps < minSteps) {
    // Diagnose clear reason
    const minFromRes = Math.min(model.minFormSize, Math.floor(reserveAvail / model.step) * model.step);
    const minFreshSize = Math.max(0, model.minFormSize - minFromRes);
    const minFreshPop = getPopulationForSize(model, minFreshSize);
    if (minFreshPop > availPop) {
      return {
        ok: false,
        reason: `Мало населения (нужно ещё ${minFreshPop} чел., свободно ${availPop})`,
      };
    }
    return {
      ok: false,
      reason: 'Недостаточно ресурсов для минимального состава (60%)',
    };
  }

  // Deduct reserve, resources, and population
  const takenInfo = takeFromReserve(next, faction, model.id, chosenReserveUsed);
  const proc = applyProcurementCost(next, faction, chosenCost, city.x, city.y, city.id);
  if (!proc) {
    addToReserve(next, faction, model.id, takenInfo.taken, takenInfo.hungryPenalty);
    return { ok: false, reason: 'Недостаточно ресурсов' };
  }
  city.pop = Math.max(500, city.pop - chosenFreshPop);
  city.builtUnitTurn = next.turn;

  const finalSize = chosenSteps * model.step;
  const reserveShare = takenInfo.taken / Math.max(1, finalSize);
  const resBonusExp = Math.min(15, Math.round(model.fieldXp * 0.15));
  const startExp = Number((resBonusExp * reserveShare).toFixed(1));
  const startMorale = takenInfo.hungryPenalty
    ? Math.max(1, MORALE_CFG.start - MORALE_CFG.hungryReservePenalty)
    : MORALE_CFG.start;

  const unit = createUnitFromModel(next.nextUnitId++, faction, model, spot[0], spot[1], {
    size: finalSize,
    mv: 0,
    isHq: asHq,
    experience: startExp,
    morale: startMorale,
  });
  next.units.push(unit);

  const label = asHq ? `Штаб · ${model.name}` : model.name;
  const resNote = takenInfo.taken > 0 ? `, из резерва ${takenInfo.taken}` : '';
  const freshNote = chosenFreshPop > 0 ? `, −${chosenFreshPop} чел.` : '';
  next.log.push(`${city.name}: сформирован ${label} (${finalSize}${resNote}${freshNote})`);
  next.log = next.log.slice(-10);
  return { ok: true, unit };
}

function refillUnitSupplies(
  next: GameState,
  faction: number,
  logistics: LogisticsSnapshot
): void {
  const sp = next.stockpiles[faction];
  for (const u of next.units) {
    if (u.owner !== faction) continue;
    const hex = hexKey(u.x, u.y);
    const inSupply =
      (logistics.hexes[hex]?.inSupply ?? false) ||
      next.cities.some((c) => c.x === u.x && c.y === u.y && c.owner === faction);
    if (!inSupply) continue;

    const model = getUnitModel(next, u);
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));

    const needFood = Math.max(0, cap - u.food);
    if (needFood > 0 && sp.derived.food > 0) {
      const give = Math.min(needFood, sp.derived.food);
      sp.derived.food = Number((sp.derived.food - give).toFixed(2));
      u.food = Number((u.food + give).toFixed(2));
    }

    const needAmmo = Math.max(0, cap - u.ammo);
    if (needAmmo > 0 && sp.derived.ammo > 0) {
      const give = Math.min(needAmmo, sp.derived.ammo);
      sp.derived.ammo = Number((sp.derived.ammo - give).toFixed(2));
      u.ammo = Number((u.ammo + give).toFixed(2));
    }

    if (model.fuelPerMove > 0) {
      const needFuel = Math.max(0, cap - u.fuel);
      if (needFuel > 0 && sp.derived.fuel > 0) {
        const give = Math.min(needFuel, sp.derived.fuel);
        sp.derived.fuel = Number((sp.derived.fuel - give).toFixed(2));
        u.fuel = Number((u.fuel + give).toFixed(2));
      }
    }
  }
}

function finalizeFinishedFactionTurn(next: GameState, finishedFaction: number): void {
  const supLogi = computeFactionLogistics(next, finishedFaction);
  const collapsed = new Set<number>();

  for (const u of next.units) {
    if (u.owner !== finishedFaction) continue;
    const model = getUnitModel(next, u);
    const tile = next.tiles[u.y * next.width + u.x];
    const inSupply = supLogi.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    const inCity = next.cities.some((c) => c.x === u.x && c.y === u.y && c.owner === finishedFaction);

    // 1. Food consumption from internal buffer
    const foodNeed = model.foodPerTurn * (u.size / Math.max(1, model.fullSize));
    u.food = Math.max(0, Number((u.food - foodNeed).toFixed(2)));

    // 2. Empty supply buffer penalties
    const foodEmpty = u.food <= 0.01;
    const ammoEmpty = u.ammo <= 0.01;
    const fuelEmpty = model.fuelPerMove > 0 && u.fuel <= 0.01;
    const emptyCount = (foodEmpty ? 1 : 0) + (ammoEmpty ? 1 : 0) + (fuelEmpty ? 1 : 0);
    if (emptyCount > 0) {
      u.morale = Math.max(0, Number((u.morale - MORALE_CFG.emptyBufferPenalty * emptyCount).toFixed(1)));
      u.readiness = Math.max(
        0,
        Number((u.readiness - READINESS_CFG.emptyBufferPenalty * emptyCount).toFixed(1))
      );
    }
    if (foodEmpty) {
      const lost = Math.max(1, Math.round(u.size * 0.02));
      u.size = Math.max(0, u.size - lost);
    }

    // 3. Rest & HQ recovery (only for units that didn't fight this turn)
    if (!u.attacked && (inSupply || inCity)) {
      let mRec = inCity ? MORALE_CFG.restCity : MORALE_CFG.restSupply;
      let rRec = inCity ? READINESS_CFG.restCity : READINESS_CFG.restSupply;
      if (u.movedThisTurn) {
        mRec *= 0.5;
        rRec = 0;
      }
      if (u.hqId !== null) {
        const hq = next.units.find((h) => h.id === u.hqId && h.owner === finishedFaction && h.isHq);
        if (hq && hexDistance(u.x, u.y, hq.x, hq.y, next.width) <= 6) {
          mRec += MORALE_CFG.hqAura;
        }
      }
      u.morale = Math.min(MORALE_CFG.max, Number((u.morale + mRec).toFixed(1)));
      u.readiness = Math.min(READINESS_CFG.max, Number((u.readiness + rRec).toFixed(1)));
    }

    // 4. Entrenchment growth
    if (!u.attacked && !u.movedThisTurn && u.carriedBy === null && tile) {
      const cap = getEntrenchCap(tile, model);
      if (u.entrenchment < cap) {
        u.entrenchment = Math.min(cap, u.entrenchment + 1);
      }
    }

    // 5. Reset suppression / pressure / breakthrough flags
    u.suppression = 0;
    u.recentLossFrac = 0;
    if (u.breakthrough === 2) {
      if (!isUnitExposed(next, u, inSupply)) {
        u.breakthrough = 0;
      }
    } else {
      u.breakthrough = 0;
    }

    if (u.size < model.step || u.morale <= 0.01 || u.readiness <= 0.01) {
      collapsed.add(u.id);
    }
  }

  handleRemovedUnits(next, collapsed);
}

function beginActiveFactionTurn(next: GameState, active: number): void {
  processTrainingAndReturns(next, active);
  advanceConstructionTurn(next, active);
  applyEconomyTurn(next, active);
  const supLogi = computeFactionLogistics(next, active);
  autoReinforceUnits(next, active, supLogi);
  refillUnitSupplies(next, active, supLogi);

  for (const u of next.units) {
    if (u.owner !== active) continue;
    const model = getUnitModel(next, u);
    u.mv = getUnitMaxAp(u, model);
    u.attacked = false;
    u.movedThisTurn = false;
    u.disembarkedThisTurn = false;
  }
}

function runBasicAI(state: GameState, faction: number): void {
  const sp = state.stockpiles[faction];
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return;

  // 1. Economic building construction
  const depositBuildingType = (t: HexTile): HexBuildingType =>
    t.deposit!.type === 'iron'
      ? 'iron_mine'
      : t.deposit!.type === 'water'
        ? 'water_pump'
        : t.deposit!.type === 'coal'
          ? 'coal_mine'
          : t.deposit!.type === 'oil'
            ? 'oil_derrick'
            : t.deposit!.type === 'rare'
              ? 'rare_mine'
              : 'uranium_mine';

  const depositTile = state.tiles.find((t) => {
    if (
      t.owner !== faction ||
      t.buildings.length > 0 ||
      t.buildingProjects.length > 0 ||
      !t.deposit ||
      t.deposit.reserves <= 0
    ) {
      return false;
    }
    const bt = depositBuildingType(t);
    const plan = findAutoRoadPlan(state, t.x, t.y, faction, 'steel');
    return canAffordCost(sp, addResourceCosts(HEX_BUILDING_DEFS[bt].cost, plan.cost));
  });

  if (depositTile && depositTile.deposit) {
    const bt = depositBuildingType(depositTile);
    const plan = findAutoRoadPlan(state, depositTile.x, depositTile.y, faction, 'steel');
    const totalCost = addResourceCosts(HEX_BUILDING_DEFS[bt].cost, plan.cost);
    deductCost(sp, totalCost);
    payBuilderWages(state, faction, depositTile.x, depositTile.y, totalCost.derived?.credits ?? 0);
    depositTile.buildings.push({
      id: `ai-${depositTile.x}-${depositTile.y}-${state.turn}-${depositTile.buildings.length}`,
      type: bt,
      level: 1,
      builtTurn: state.turn,
      ownership: 'public',
    });
    for (const rt of plan.neededTiles) {
      rt.road = Math.max(1, rt.road) as RoadTier;
      rt.roadProject = null;
      if (rt.owner === -1) rt.owner = faction;
    }
    reclaimTerritory(state);
  } else {
    const forestTile = state.tiles.find((t) => {
      if (
        t.owner !== faction ||
        t.buildings.length > 0 ||
        t.buildingProjects.length > 0 ||
        t.terrain !== 2
      ) {
        return false;
      }
      const plan = findAutoRoadPlan(state, t.x, t.y, faction, 'steel');
      return canAffordCost(sp, addResourceCosts(HEX_BUILDING_DEFS.sawmill.cost, plan.cost));
    });
    if (forestTile) {
      const plan = findAutoRoadPlan(state, forestTile.x, forestTile.y, faction, 'steel');
      const totalCost = addResourceCosts(HEX_BUILDING_DEFS.sawmill.cost, plan.cost);
      deductCost(sp, totalCost);
      payBuilderWages(state, faction, forestTile.x, forestTile.y, totalCost.derived?.credits ?? 0);
      forestTile.buildings.push({
        id: `ai-${forestTile.x}-${forestTile.y}-${state.turn}-${forestTile.buildings.length}`,
        type: 'sawmill',
        level: 1,
        builtTurn: state.turn,
        ownership: 'public',
      });
      for (const rt of plan.neededTiles) {
        rt.road = Math.max(1, rt.road) as RoadTier;
        rt.roadProject = null;
        if (rt.owner === -1) rt.owner = faction;
      }
      reclaimTerritory(state);
    }
  }

  // 2. Maintain reserves for infantry/mech/tank
  const latestModels = getLatestFactionModels(state, faction);
  const infModel = latestModels.find((m) => m.chassis === 'inf');
  const tankModel = latestModels.find((m) => m.chassis === 'tank');
  const mechModel = latestModels.find((m) => m.chassis === 'mech');
  const reconModel = latestModels.find((m) => m.chassis === 'recon');

  const factionOrders = state.trainingQueue.filter((o) => o.faction === faction).length;
  if (infModel && factionOrders < 2) {
    const infReserve = state.reserves
      .filter((r) => r.faction === faction && r.modelId === infModel.id)
      .reduce((s, r) => s + r.amount, 0);
    const maxResPop = getMaxReservePopulation(state, faction);
    const curResPop = getTotalReservePopulation(state, faction);
    if (infReserve < infModel.step * 2 && curResPop + infModel.step <= maxResPop) {
      const stepCost = getModelStepsCost(infModel, 1);
      if (canAffordCost(sp, stepCost) && ownedCities[0].pop - infModel.step >= 800) {
        deductCost(sp, stepCost);
        ownedCities[0].pop -= infModel.step;
        state.trainingQueue.push({
          id: state.nextOrderId++,
          faction,
          modelId: infModel.id,
          amount: infModel.step,
          turnsLeft: getTrainingTurns(infModel),
          cost: stepCost,
          popReserved: infModel.step,
        });
      }
    }
  }

  // 3. Ensure at least one HQ & recruit forces
  const cap = ownedCities[0];
  const myUnits = state.units.filter((u) => u.owner === faction);
  const myHqs = myUnits.filter((u) => u.isHq);
  if (myHqs.length === 0 && infModel && cap.builtUnitTurn !== state.turn) {
    tryRecruitUnitInternal(state, faction, cap.id, infModel.id, 'inf', true);
  } else if (myUnits.length < 6 && cap.builtUnitTurn !== state.turn) {
    const want =
      myUnits.length === 3 && reconModel
        ? reconModel
        : myUnits.length === 4 && mechModel
          ? mechModel
          : myUnits.length === 5 && tankModel
            ? tankModel
            : infModel;
    if (want) {
      tryRecruitUnitInternal(state, faction, cap.id, want.id, want.chassis, false);
    }
  }

  // 4. Auto-attach unattached units to HQ (max 6)
  syncHqInvariants(state);
  const hqsWithSlots = state.units.filter(
    (u) => u.owner === faction && u.isHq && u.attachedIds.length < HQ_MAX_ATTACHED
  );
  if (hqsWithSlots.length > 0) {
    for (const u of state.units) {
      if (u.owner !== faction || u.isHq || u.hqId !== null || u.carriedBy !== null) continue;
      const bestHq = hqsWithSlots
        .filter((h) => h.attachedIds.length < HQ_MAX_ATTACHED)
        .sort((a, b) => hexDistance(u.x, u.y, a.x, a.y, state.width) - hexDistance(u.x, u.y, b.x, b.y, state.width))[0];
      if (bestHq) {
        u.hqId = bestHq.id;
        bestHq.attachedIds.push(u.id);
      }
    }
  }

  // 5. Embark infantry onto adjacent empty mech when marching
  for (const mech of state.units) {
    if (
      mech.owner !== faction ||
      mech.type !== 'mech' ||
      mech.cargoUnitId !== null ||
      mech.mv < 1
    ) {
      continue;
    }
    const mechModel = getUnitModel(state, mech);
    const passenger = state.units.find(
      (p) =>
        p.owner === faction &&
        !p.isHq &&
        (p.type === 'inf' || p.type === 'eng') &&
        p.carriedBy === null &&
        p.mv >= 1 &&
        hexDistance(mech.x, mech.y, p.x, p.y, state.width) <= 1 &&
        p.size <= mech.size * mechModel.cargoPerVehicle
    );
    if (passenger) {
      passenger.carriedBy = mech.id;
      passenger.hqId = null;
      passenger.entrenchment = 0;
      passenger.mv = Math.max(0, passenger.mv - 1);
      mech.mv = Math.max(0, mech.mv - 1);
      mech.cargoUnitId = passenger.id;
      passenger.x = mech.x;
      passenger.y = mech.y;
      syncHqInvariants(state);
    }
  }

  // 6. Tactical movement & AP-aware attacks
  const detMap = computeDetection(state, faction);
  const visibleEnemies = state.units.filter(
    (e) => e.owner !== faction && e.carriedBy === null && (detMap.get(e.id)?.level ?? 0) >= 1
  );
  const enemyCities = state.cities.filter((c) => c.owner !== faction);

  const actorIds = state.units
    .filter((u) => u.owner === faction && !u.isHq && u.carriedBy === null && u.mv > 0)
    .map((u) => u.id);

  for (const uid of actorIds) {
    const unit = state.units.find((u) => u.id === uid);
    if (!unit || unit.mv <= 0) continue;
    const model = getUnitModel(state, unit);

    // Move toward closest enemy/objective if not in attack range
    const targetsInRange = visibleEnemies.filter(
      (e) => hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= model.range && state.units.some((u) => u.id === e.id)
    );
    if (targetsInRange.length === 0 && (visibleEnemies.length > 0 || enemyCities.length > 0)) {
      const reach = computeUnitReach(state, unit, detMap);
      if (reach.size > 0) {
        const goalX = visibleEnemies[0]?.x ?? enemyCities[0].x;
        const goalY = visibleEnemies[0]?.y ?? enemyCities[0].y;
        let bestPos: [number, number, number] | null = null;
        let bestDist = hexDistance(unit.x, unit.y, goalX, goalY, state.width);
        for (const [k, rem] of reach.entries()) {
          const [rx, ry] = k.split(',').map(Number);
          const d = hexDistance(rx, ry, goalX, goalY, state.width);
          if (d < bestDist) {
            bestDist = d;
            bestPos = [rx, ry, rem];
          }
        }
        if (bestPos) {
          moveUnitStepToTile(state, unit, bestPos[0], bestPos[1], bestPos[2]);
        }
      }
    }

    // Attack if AP and preview are favorable
    if (unit.mv > 0 && unit.ammo > 0 && unit.readiness >= 15) {
      const curTargets = visibleEnemies.filter(
        (e) =>
          state.units.some((u) => u.id === e.id) &&
          hexDistance(unit.x, unit.y, e.x, e.y, state.width) <= model.range
      );
      if (curTargets.length > 0) {
        const target = curTargets[0];
        const preview = computeCombatPreview(state, unit.id, target.id, faction);
        const tModel = getUnitModel(state, target);
        const finishingWeak = target.size <= tModel.fullSize * 0.4;
        if (
          preview.canAttack &&
          (!preview.notEnoughAp || finishingWeak) &&
          preview.probableOutcome !== 'atk_retreat'
        ) {
          const tx = target.x;
          const ty = target.y;
          const res = applyResolvedBattle(state, unit.id, target.id, false);
          // Advance into cleared hex if melee and attacker still has AP
          if (
            res.attackerSurvived &&
            res.defenderCleared &&
            model.range === 1 &&
            unit.mv >= 1 &&
            !state.units.some((u) => u.carriedBy === null && u.x === tx && u.y === ty)
          ) {
            moveUnitStepToTile(state, unit, tx, ty, Math.max(0, Number((unit.mv - 1).toFixed(2))));
          }
        }
      }
    }
  }
}

export function gameReducer(
  state: GameState,
  action: GameAction,
  godMode = false
): GameState {
  switch (action.type) {
    case 'UPDATE_CONFIG': {
      const nextConfig = { ...state.config, ...action.patch };
      return createSetupState(nextConfig);
    }
    case 'RANDOMIZE_SEED': {
      return createSetupState({
        ...state.config,
        seed: Math.floor(Math.random() * 1_000_000_000),
      });
    }
    case 'START_GAME': {
      return startGameState(state);
    }
    case 'RESET_TO_SETUP': {
      return createSetupState(state.config);
    }
    case 'BUILD_HEX': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile) return state;
      const preferredMat: BuildMaterial = action.material ?? 'steel';
      const check = validateBuildOnHex(
        next,
        tile,
        action.building,
        faction,
        action.resource,
        preferredMat
      );
      if (!check.ok) return state;
      const def = HEX_BUILDING_DEFS[action.building];
      const resolved = resolveHexBuildWithRoad(next, tile, def, preferredMat, faction);
      if (!resolved.affordable) return state;
      const proc = applyProcurementCost(
        next,
        faction,
        resolved.totalCost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined
      );
      if (!proc) return state;

      const roadPlan = resolved.roadPlan;
      if (roadPlan.neededTiles.length > 0) {
        let claimedNeutral = false;
        for (const rt of roadPlan.neededTiles) {
          if (rt.owner === -1) {
            rt.owner = faction;
            claimedNeutral = true;
          }
        }
        if (claimedNeutral) reclaimTerritory(next);
      }

      const buildingCredits = resolved.buildingCost.derived?.credits ?? 0;
      const bRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        buildingCredits,
        tile.regionCityId ?? undefined
      );

      const uniqueSuffix = `${tile.buildings.length + tile.buildingProjects.length}-${Math.random().toString(36).slice(2, 6)}`;
      tile.buildingProjects.push({
        id: `b-${tile.x}-${tile.y}-${next.turn}-${uniqueSuffix}`,
        faction,
        kind: 'building',
        buildingType: action.building,
        ownership: 'public',
        regionCityId: bRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.buildingCost),
        materialsDelivered: 0,
        cost: resolved.buildingCost,
        resource: action.resource,
        material: resolved.material,
      });

      if (roadPlan.neededTiles.length > 0) {
        const roadSpec = getRoadBuildSpec(1, resolved.material);
        const roadMat = computeCostMaterialWeight(roadSpec.cost);
        const roadCredits = roadSpec.cost.derived?.credits ?? 0;
        for (const rt of roadPlan.neededTiles) {
          const rRegionId = payBuilderWages(
            next,
            faction,
            rt.x,
            rt.y,
            roadCredits,
            rt.regionCityId ?? undefined
          );
          rt.roadProject = {
            id: `r-${rt.x}-${rt.y}-${next.turn}`,
            faction,
            kind: 'road',
            targetRoad: 1,
            material: roadSpec.material,
            regionCityId: rRegionId,
            turnsDone: 0,
            turnsTotal: roadSpec.buildTurns,
            materialsTotal: roadMat,
            materialsDelivered: 0,
            cost: roadSpec.cost,
          };
        }
      }
      const resLabel =
        action.building === 'deep_extractor' && action.resource
          ? ` [${RAW_RESOURCE_META[action.resource].symbol}]`
          : '';
      const matLabel = resolved.material === 'timber' ? ' (дерево)' : '';
      const roadNote =
        roadPlan.neededTiles.length > 0
          ? ` + автодорога (${roadPlan.neededTiles.length} гекс.)`
          : '';
      const totalWages = resolved.totalCost.derived?.credits ?? 0;
      const wageNote = totalWages > 0 ? ` · з/п жителям +${totalWages}` : '';
      const procNote =
        proc.procurementCredits > 0 ? ` · докупка с рынка ${proc.procurementCredits} Кред` : '';
      next.log.push(
        `Заложено: ${def.name}${resLabel}${matLabel} (${tile.x}, ${tile.y}) · ${resolved.buildTurns} ход.${roadNote}${wageNote}${procNote}`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'UPGRADE_HEX': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== faction) return state;
      const building = tile.buildings.find((b) => b.id === action.buildingId);
      if (
        !building ||
        building.ownership !== 'public' ||
        building.level >= MAX_HEX_LEVEL ||
        building.demolishPending
      ) {
        return state;
      }
      const alreadyUpgrading = tile.buildingProjects.some(
        (p) => p.kind === 'upgrade' && p.targetBuildingId === building.id
      );
      if (alreadyUpgrading) return state;

      const def = HEX_BUILDING_DEFS[building.type];
      const nextLevel = (building.level + 1) as HexUpgradeLevel;
      const resolved = resolveUpgradeMaterial(
        next.stockpiles[faction],
        building.type,
        building.level,
        action.material ?? 'steel',
        getPrivateStockpile(next, faction),
        isAutoProcureEnabled(next, faction)
      );
      if (!resolved || !resolved.affordable) return state;

      const proc = applyProcurementCost(
        next,
        faction,
        resolved.totalCost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined
      );
      if (!proc) return state;
      const upgradeCredits = resolved.totalCost.derived?.credits ?? 0;
      const uRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        upgradeCredits,
        tile.regionCityId ?? undefined
      );
      tile.buildingProjects.push({
        id: `u-${building.id}-${next.turn}`,
        faction,
        kind: 'upgrade',
        buildingType: building.type,
        targetBuildingId: building.id,
        targetLevel: nextLevel,
        ownership: 'public',
        regionCityId: uRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.buildingCost),
        materialsDelivered: 0,
        cost: resolved.buildingCost,
        material: resolved.material,
      });
      const matLabel = resolved.material === 'timber' ? ' (дерево)' : '';
      const wageNote = upgradeCredits > 0 ? ` · з/п жителям +${upgradeCredits}` : '';
      const procNote = proc.procurementCredits > 0 ? ` · рынок +${proc.procurementCredits}` : '';
      next.log.push(
        `Модернизация ${def.name} до ур. ${nextLevel}${matLabel} (${resolved.buildTurns} ход.)${wageNote}${procNote}`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_HEX_PROJECT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile) return state;
      if (action.projectKind === 'building') {
        const idx = action.projectId
          ? tile.buildingProjects.findIndex(
              (p) => p.id === action.projectId && p.faction === faction && !p.fundedByPool
            )
          : tile.buildingProjects.findIndex((p) => p.faction === faction && !p.fundedByPool);
        if (idx >= 0) {
          const proj = tile.buildingProjects[idx];
          refundProjectWithWages(
            next,
            faction,
            proj.cost,
            proj.turnsDone,
            proj.turnsTotal,
            tile.x,
            tile.y,
            proj.regionCityId ?? tile.regionCityId ?? undefined
          );
          tile.buildingProjects.splice(idx, 1);
          next.log.push(`Стройка объекта отменена (${tile.x}, ${tile.y})`);
        }
      } else if (
        action.projectKind === 'road' &&
        tile.roadProject?.faction === faction &&
        !tile.roadProject.fundedByPool
      ) {
        const rp = tile.roadProject;
        refundProjectWithWages(
          next,
          faction,
          rp.cost,
          rp.turnsDone,
          rp.turnsTotal,
          tile.x,
          tile.y,
          rp.regionCityId ?? tile.regionCityId ?? undefined
        );
        tile.roadProject = null;
        next.log.push(`Прокладка дороги отменена (${tile.x}, ${tile.y})`);
      }
      next.log = next.log.slice(-10);
      return next;
    }
    case 'TOGGLE_PAUSE_HEX': {
      const next = structuredClone(state);
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== next.currentFaction) return state;
      const b = tile.buildings.find((item) => item.id === action.buildingId);
      if (!b || b.ownership !== 'public') return state;
      b.paused = !b.paused;
      if (!b.paused && (b.productionPct ?? 100) <= 0) {
        b.productionPct = 100;
      }
      return next;
    }
    case 'SET_HEX_PRODUCTION': {
      const next = structuredClone(state);
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== next.currentFaction) return state;
      const b = tile.buildings.find((item) => item.id === action.buildingId);
      if (!b || b.ownership !== 'public') return state;
      const curPct = b.paused ? 0 : (b.productionPct ?? 100);
      const nextPct = Math.max(0, Math.min(100, curPct + action.delta));
      if (nextPct <= 0) {
        b.paused = true;
        b.productionPct = 0;
      } else {
        b.paused = false;
        b.productionPct = nextPct;
      }
      return next;
    }
    case 'DEMOLISH_HEX': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== faction) return state;
      const b = tile.buildings.find((item) => item.id === action.buildingId);
      if (!b || b.ownership !== 'public' || b.demolishPending) return state;
      const name = HEX_BUILDING_DEFS[b.type].name;
      b.demolishPending = true;
      // Refund and remove any pending upgrade project targeting this building
      tile.buildingProjects = tile.buildingProjects.filter((p) => {
        if (p.kind === 'upgrade' && p.targetBuildingId === action.buildingId) {
          if (p.faction === faction && !p.fundedByPool) {
            refundProjectWithWages(
              next,
              faction,
              p.cost,
              p.turnsDone,
              p.turnsTotal,
              tile.x,
              tile.y,
              p.regionCityId ?? tile.regionCityId ?? undefined
            );
          }
          return false;
        }
        return true;
      });
      next.log.push(`Намечен снос на след. ход: ${name} (${tile.x}, ${tile.y}) · возврат 50%`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_DEMOLISH_HEX': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== faction) return state;
      const b = tile.buildings.find((item) => item.id === action.buildingId);
      if (!b || b.ownership !== 'public' || !b.demolishPending) return state;
      b.demolishPending = false;
      next.log.push(`Снос отменён: ${HEX_BUILDING_DEFS[b.type].name} (${tile.x}, ${tile.y})`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'NATIONALIZE_HEX': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== faction) return state;
      const bIdx = tile.buildings.findIndex((item) => item.id === action.buildingId);
      if (bIdx < 0) return state;
      const b = tile.buildings[bIdx];
      if (b.ownership !== 'private') return state;

      const res = resolveNationalizeHex(next, tile, b, action.material ?? 'steel', faction);
      if (!res.affordable || res.blockedReason) return state;

      next.stockpiles[faction].derived.credits = Number(
        (next.stockpiles[faction].derived.credits - res.buyoutCost).toFixed(1)
      );
      const regCity = next.cities.find((c) => c.id === tile.regionCityId && c.owner === faction);
      if (regCity) {
        regCity.privateEco.regionalPool = Number(
          (regCity.privateEco.regionalPool + Math.round(res.buyoutCost * 0.5)).toFixed(1)
        );
        regCity.privateEco.privateConfidence = Math.max(
          10,
          regCity.privateEco.privateConfidence - 8
        );
      }

      const def = HEX_BUILDING_DEFS[b.type];
      if (res.mode === 'convert') {
        b.ownership = 'public';
        next.log.push(`Национализировано: ${def.name} за ${res.buyoutCost} Кред`);
        next.log = next.log.slice(-10);
        return next;
      }

      const pubPartner = tile.buildings.find((item) => item.id === res.partnerBuildingId);
      if (!pubPartner) return state;
      tile.buildings.splice(bIdx, 1);

      if (res.mode === 'merge_upgrade' && res.remMult > 0) {
        const proc = applyProcurementCost(
          next,
          faction,
          res.upgradeCost,
          tile.x,
          tile.y,
          tile.regionCityId ?? undefined
        );
        if (!proc) return state;
        const upgradeCredits = res.upgradeCost.derived?.credits ?? 0;
        const uRegionId = payBuilderWages(
          next,
          faction,
          tile.x,
          tile.y,
          upgradeCredits,
          tile.regionCityId ?? undefined
        );
        tile.buildingProjects.push({
          id: `u-${pubPartner.id}-${next.turn}`,
          faction,
          kind: 'upgrade',
          buildingType: pubPartner.type,
          targetBuildingId: pubPartner.id,
          targetLevel: res.targetLevel,
          ownership: 'public',
          regionCityId: uRegionId,
          turnsDone: 0,
          turnsTotal: res.buildTurns,
          materialsTotal: computeCostMaterialWeight(res.upgradeCost),
          materialsDelivered: 0,
          cost: res.upgradeCost,
          material: res.material,
        });
        const matLabel = res.material === 'timber' ? ' (дерево)' : '';
        const wageNote = upgradeCredits > 0 ? ` · з/п +${upgradeCredits}` : '';
        const procNote = proc.procurementCredits > 0 ? ` · рынок +${proc.procurementCredits}` : '';
        next.log.push(
          `Национализация и слияние: ${def.name} → ур. ${res.targetLevel}${matLabel} (${res.buildTurns} ход.) · выкуп ${res.buyoutCost} Кред${wageNote}${procNote}`
        );
      } else {
        pubPartner.investedCost = addResourceCosts(
          getHexBuildingInvestedCost(pubPartner),
          getHexBuildingInvestedCost(b)
        );
        if (res.targetLevel > pubPartner.level) {
          pubPartner.level = res.targetLevel;
        }
        next.log.push(
          `Национализация и слияние: ${def.name} (ур. ${pubPartner.level}) за ${res.buyoutCost} Кред`
        );
      }
      next.log = next.log.slice(-10);
      return next;
    }
    case 'PRIVATIZE_HEX': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || tile.owner !== faction) return state;
      const b = tile.buildings.find((item) => item.id === action.buildingId);
      if (!b || b.ownership !== 'public' || b.demolishPending) return state;
      const hasPrivateOrUpgrading =
        tile.buildings.some(
          (other) =>
            other.id !== b.id &&
            other.type === b.type &&
            other.ownership === 'private' &&
            (other.type !== 'deep_extractor' || other.resource === b.resource)
        ) ||
        tile.buildingProjects.some(
          (p) =>
            (p.buildingType === b.type && p.ownership === 'private') ||
            (p.kind === 'upgrade' && p.targetBuildingId === b.id)
        );
      if (hasPrivateOrUpgrading) return state;

      const saleValue = Math.round(
        PRIVATE_POOL_BUILD_COST[b.type] * b.level * 0.75
      );
      b.ownership = 'private';
      b.paused = false;
      b.productionPct = 100;
      next.stockpiles[faction].derived.credits = Number(
        (next.stockpiles[faction].derived.credits + saleValue).toFixed(1)
      );
      const regCity = next.cities.find((c) => c.id === tile.regionCityId && c.owner === faction);
      if (regCity) {
        regCity.privateEco.privateConfidence = Math.min(
          95,
          regCity.privateEco.privateConfidence + 4
        );
      }
      next.log.push(
        `Приватизировано: ${HEX_BUILDING_DEFS[b.type].name} (+${saleValue} Кред)`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_ROAD': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile) return state;
      const prefMat: BuildMaterial = action.material ?? 'steel';
      const check = validateBuildRoad(next, tile, action.tier, faction, false, prefMat);
      if (!check.ok) return state;
      if (tile.roadProject && !tile.roadProject.fundedByPool) {
        refundProjectWithWages(
          next,
          faction,
          tile.roadProject.cost,
          tile.roadProject.turnsDone,
          tile.roadProject.turnsTotal,
          tile.x,
          tile.y,
          tile.roadProject.regionCityId ?? tile.regionCityId ?? undefined
        );
      }
      const resolved = resolveRoadMaterial(
        next.stockpiles[faction],
        action.tier,
        prefMat,
        getPrivateStockpile(next, faction),
        isAutoProcureEnabled(next, faction)
      );
      if (!resolved.affordable) return state;
      const meta = ROAD_META[action.tier];
      const proc = applyProcurementCost(
        next,
        faction,
        resolved.cost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined
      );
      if (!proc) return state;
      if (tile.owner === -1) {
        tile.owner = faction;
      }
      reclaimTerritory(next);
      const roadCredits = resolved.cost.derived?.credits ?? 0;
      const rRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        roadCredits,
        tile.regionCityId ?? undefined
      );
      tile.roadProject = {
        id: `r-${tile.x}-${tile.y}-${next.turn}`,
        faction,
        kind: 'road',
        targetRoad: action.tier,
        material: resolved.material,
        regionCityId: rRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.cost),
        materialsDelivered: 0,
        cost: resolved.cost,
      };
      const wageNote = roadCredits > 0 ? ` · з/п жителям +${roadCredits}` : '';
      next.log.push(`Заложена ${meta.name} (${tile.x}, ${tile.y}) · ${resolved.buildTurns} ход.${wageNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_ROAD_PATH': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const meta = ROAD_META[action.tier];
      const prefMat: BuildMaterial = action.material ?? 'steel';
      let queuedCount = 0;
      let totalRoadCredits = 0;
      const queuedTiles: HexTile[] = [];
      for (const [rx, ry] of action.path) {
        const tile = next.tiles[ry * next.width + rx];
        if (!tile) break;
        if (tile.road >= action.tier) continue;
        if (tile.roadProject && (tile.roadProject.targetRoad ?? 0) >= action.tier) continue;
        if (TERRAIN_MOVE_COST[tile.terrain] > 9) break;
        if (tile.owner !== -1 && tile.owner !== faction) break;
        const isFirstOrReachable = queuedCount > 0 || canClaimOrControl(tile, faction, next);
        if (!isFirstOrReachable) break;
        const resolved = resolveRoadMaterial(
          next.stockpiles[faction],
          action.tier,
          prefMat,
          getPrivateStockpile(next, faction),
          isAutoProcureEnabled(next, faction)
        );
        if (!resolved.affordable) break;
        if (tile.roadProject && !tile.roadProject.fundedByPool) {
          refundProjectWithWages(
            next,
            faction,
            tile.roadProject.cost,
            tile.roadProject.turnsDone,
            tile.roadProject.turnsTotal,
            tile.x,
            tile.y,
            tile.roadProject.regionCityId ?? tile.regionCityId ?? undefined
          );
        }
        const proc = applyProcurementCost(
          next,
          faction,
          resolved.cost,
          tile.x,
          tile.y,
          tile.regionCityId ?? undefined
        );
        if (!proc) break;
        tile.roadProject = {
          id: `r-${tile.x}-${tile.y}-${next.turn}`,
          faction,
          kind: 'road',
          targetRoad: action.tier,
          material: resolved.material,
          turnsDone: 0,
          turnsTotal: resolved.buildTurns,
          materialsTotal: computeCostMaterialWeight(resolved.cost),
          materialsDelivered: 0,
          cost: resolved.cost,
        };
        if (tile.owner === -1) tile.owner = faction;
        queuedTiles.push(tile);
        queuedCount++;
      }
      if (queuedCount === 0) return state;
      reclaimTerritory(next);
      for (const qt of queuedTiles) {
        const credits = qt.roadProject?.cost.derived?.credits ?? 0;
        const rRegionId = payBuilderWages(
          next,
          faction,
          qt.x,
          qt.y,
          credits,
          qt.regionCityId ?? undefined
        );
        if (qt.roadProject) qt.roadProject.regionCityId = rRegionId;
        totalRoadCredits += credits;
      }
      const wageNote = totalRoadCredits > 0 ? ` · з/п жителям +${totalRoadCredits}` : '';
      next.log.push(`Заложена ${meta.name}: ${queuedCount} гекс. (${meta.buildTurns} ход.)${wageNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'ENGINEER_ROAD': {
      const next = structuredClone(state);
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== next.currentFaction || unit.type !== 'eng' || unit.mv < 1) {
        return state;
      }
      const tile = next.tiles[unit.y * next.width + unit.x];
      const prefMat: BuildMaterial = action.material ?? 'steel';
      const check = validateBuildRoad(next, tile, action.tier, unit.owner, true, prefMat);
      if (!check.ok) return state;
      if (tile.roadProject && !tile.roadProject.fundedByPool) {
        refundProjectWithWages(
          next,
          unit.owner,
          tile.roadProject.cost,
          tile.roadProject.turnsDone,
          tile.roadProject.turnsTotal,
          tile.x,
          tile.y,
          tile.roadProject.regionCityId ?? tile.regionCityId ?? undefined
        );
      }
      const meta = ROAD_META[action.tier];
      const resolved = resolveRoadMaterial(
        next.stockpiles[unit.owner],
        action.tier,
        prefMat,
        getPrivateStockpile(next, unit.owner),
        isAutoProcureEnabled(next, unit.owner)
      );
      if (!resolved.affordable) return state;
      const proc = applyProcurementCost(
        next,
        unit.owner,
        resolved.cost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined
      );
      if (!proc) return state;
      tile.owner = unit.owner;
      reclaimTerritory(next);
      const roadCredits = resolved.cost.derived?.credits ?? 0;
      const rRegionId = payBuilderWages(
        next,
        unit.owner,
        tile.x,
        tile.y,
        roadCredits,
        tile.regionCityId ?? undefined
      );
      const matTotal = computeCostMaterialWeight(resolved.cost);
      tile.roadProject = {
        id: `er-${tile.x}-${tile.y}-${next.turn}`,
        faction: unit.owner,
        kind: 'road',
        targetRoad: action.tier,
        material: resolved.material,
        regionCityId: rRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: matTotal,
        materialsDelivered: matTotal,
        cost: resolved.cost,
        engineerCarried: true,
      };
      unit.mv = Math.max(0, unit.mv - 1);
      const wageNote = roadCredits > 0 ? ` · з/п жителям +${roadCredits}` : '';
      next.log.push(`Инженеры заложили: ${meta.name} (${tile.x}, ${tile.y}) · ${resolved.buildTurns} ход.${wageNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_CITY': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== faction || city.construction) return state;
      const def = CITY_BUILDING_DEFS[action.building];
      const resolved = resolveBuildingMaterial(
        next.stockpiles[faction],
        def,
        action.material ?? 'steel',
        {},
        getPrivateStockpile(next, faction),
        isAutoProcureEnabled(next, faction)
      );
      if (!resolved.affordable) return state;
      const proc = applyProcurementCost(next, faction, resolved.totalCost, city.x, city.y, city.id);
      if (!proc) return state;
      const cityCredits = resolved.totalCost.derived?.credits ?? 0;
      payBuilderWages(next, faction, city.x, city.y, cityCredits, city.id);
      city.construction = {
        building: action.building,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        cost: resolved.buildingCost,
        fundedByPrivate: false,
        material: resolved.material,
      };
      const matLabel = resolved.material === 'timber' ? ' (дерево)' : '';
      const wageNote = cityCredits > 0 ? ` · з/п жителям +${cityCredits}` : '';
      const procNote = proc.procurementCredits > 0 ? ` · рынок +${proc.procurementCredits}` : '';
      next.log.push(`${city.name}: заложено «${def.name}»${matLabel} (${resolved.buildTurns} ход.)${wageNote}${procNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'TOGGLE_PAUSE_CITY_BUILDING': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const total = city.buildings[action.building] ?? 0;
      if (total <= 0) return state;
      if (!city.pausedBuildings) city.pausedBuildings = {};
      if (!city.buildingRates) city.buildingRates = {};
      const curPaused = city.pausedBuildings[action.building] ?? 0;
      const nextPaused = Math.max(0, Math.min(total, curPaused + action.delta));
      city.pausedBuildings[action.building] = nextPaused;
      if (nextPaused < total && (city.buildingRates[action.building] ?? 100) <= 0) {
        city.buildingRates[action.building] = 100;
      }
      return next;
    }
    case 'SET_CITY_BUILDING_RATE': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const total = city.buildings[action.building] ?? 0;
      if (total <= 0) return state;
      if (!city.pausedBuildings) city.pausedBuildings = {};
      if (!city.buildingRates) city.buildingRates = {};
      const curPaused = Math.min(total, city.pausedBuildings[action.building] ?? 0);
      if (total === 1) {
        if (curPaused >= 1 && action.delta > 0) {
          city.pausedBuildings[action.building] = 0;
          city.buildingRates[action.building] = 10;
        } else if (curPaused === 0) {
          const curPct = city.buildingRates[action.building] ?? 100;
          const nextPct = Math.max(0, Math.min(100, curPct + action.delta));
          if (nextPct <= 0) {
            city.pausedBuildings[action.building] = 1;
            city.buildingRates[action.building] = 0;
          } else {
            city.buildingRates[action.building] = nextPct;
          }
        }
      } else {
        const curPct = city.buildingRates[action.building] ?? 100;
        const nextPct = Math.max(10, Math.min(100, curPct + action.delta));
        city.buildingRates[action.building] = nextPct;
      }
      return next;
    }
    case 'DEMOLISH_CITY_BUILDING': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const total = city.buildings[action.building] ?? 0;
      const pending = city.pendingDemolishes?.[action.building] ?? 0;
      if (total <= pending) return state;
      if (!city.pendingDemolishes) city.pendingDemolishes = {};
      city.pendingDemolishes[action.building] = pending + 1;
      next.log.push(
        `${city.name}: намечен снос «${CITY_BUILDING_DEFS[action.building].name}» на след. ход (возврат 50%)`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_DEMOLISH_CITY_BUILDING': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      const pending = city.pendingDemolishes?.[action.building] ?? 0;
      if (pending <= 0) return state;
      city.pendingDemolishes![action.building] = pending - 1;
      next.log.push(
        `${city.name}: снос «${CITY_BUILDING_DEFS[action.building].name}» отменён`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_CITY_PROJECT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== faction || !city.construction || city.construction.fundedByPrivate) {
        return state;
      }
      refundProjectWithWages(
        next,
        faction,
        city.construction.cost,
        city.construction.turnsDone,
        city.construction.turnsTotal,
        city.x,
        city.y,
        city.id
      );
      city.construction = null;
      next.log.push(`${city.name}: строительство отменено`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'DESIGN_MODEL': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const model = designNewModel(next, faction, {
        chassis: action.chassis,
        name: action.name,
        weaponTier: action.weaponTier,
        armorTier: action.armorTier,
        mobilityTier: action.mobilityTier,
      });
      next.log.push(`Спроектирована модель «${model.name}»`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'REDESIGN_MODEL': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const model = redesignExistingModel(next, faction, action.modelId, {
        name: action.name,
        weaponTier: action.weaponTier,
        armorTier: action.armorTier,
        mobilityTier: action.mobilityTier,
      });
      if (!model) return state;
      next.log.push(`Модификация модели: «${model.name}» (вер. ${model.designVersion})`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'REFIT_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      if (!unit || unit.carriedBy !== null || unit.attacked) return state;
      const inOwnCity = next.cities.some(
        (c) => c.x === unit.x && c.y === unit.y && c.owner === faction
      );
      if (!inOwnCity) return state;
      const newModel = next.models.find(
        (m) => m.id === action.newModelId && m.faction === faction && m.chassis === unit.type
      );
      if (!newModel || unit.modelId === newModel.id) return state;

      const oldModel = getUnitModel(next, unit);
      const refitCost = getRefitCost(oldModel, newModel, unit.size);
      const city = next.cities.find((c) => c.x === unit.x && c.y === unit.y && c.owner === faction);
      const proc = applyProcurementCost(next, faction, refitCost, unit.x, unit.y, city?.id);
      if (!proc) return state;

      unit.modelId = newModel.id;
      unit.readiness = Math.max(10, Number((unit.readiness - READINESS_CFG.refitPenalty).toFixed(1)));
      unit.mv = Math.min(unit.mv, getUnitMaxAp(unit, newModel));
      next.log.push(
        `${oldModel.name} переоснащён на «${newModel.name}» (−${READINESS_CFG.refitPenalty} боегот.)`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'RECRUIT_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const res = tryRecruitUnitInternal(
        next,
        faction,
        action.cityId,
        action.modelId,
        action.unitType,
        Boolean(action.asHq)
      );
      if (!res.ok) {
        if (res.reason) {
          next.log.push(`Набор невозможен: ${res.reason}`);
          next.log = next.log.slice(-10);
          return next;
        }
        return state;
      }
      return next;
    }
    case 'TRAIN_RESERVE': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const model = next.models.find((m) => m.id === action.modelId && m.faction === faction);
      if (!model) return state;
      const amount = Math.round(action.amount);
      if (amount < model.step || amount % model.step !== 0) return state;

      const addPop = getPopulationForSize(model, amount);
      const maxResPop = getMaxReservePopulation(next, faction);
      const curResPop = getTotalReservePopulation(next, faction);
      if (curResPop + addPop > maxResPop) {
        next.log.push(`Превышен лимит резервов (${curResPop + addPop} > ${maxResPop} чел.)`);
        next.log = next.log.slice(-10);
        return next;
      }

      const ownedCities = next.cities
        .filter((c) => c.owner === faction)
        .sort((a, b) => b.pop - a.pop);
      const availPop = ownedCities.reduce((s, c) => s + Math.max(0, c.pop - 500), 0);
      if (availPop < addPop) {
        next.log.push(`Недостаточно свободного населения (${availPop} < ${addPop})`);
        next.log = next.log.slice(-10);
        return next;
      }

      const steps = amount / model.step;
      const cost = getModelStepsCost(model, steps);
      const hostCity = ownedCities[0];
      const proc = applyProcurementCost(
        next,
        faction,
        cost,
        hostCity?.x ?? 0,
        hostCity?.y ?? 0,
        hostCity?.id
      );
      if (!proc) return state;

      let leftPop = addPop;
      for (const c of ownedCities) {
        if (leftPop <= 0) break;
        const take = Math.min(leftPop, Math.max(0, c.pop - 500));
        c.pop -= take;
        leftPop -= take;
      }

      const turnsLeft = getTrainingTurns(model);
      next.trainingQueue.push({
        id: next.nextOrderId++,
        faction,
        modelId: model.id,
        amount,
        turnsLeft,
        cost,
        popReserved: addPop,
      });
      next.log.push(
        `Обучение резерва: ${model.name} (+${amount}, ${turnsLeft} ход., −${addPop} чел.)`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CANCEL_TRAINING': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const idx = next.trainingQueue.findIndex(
        (o) => o.id === action.orderId && o.faction === faction
      );
      if (idx < 0) return state;
      const order = next.trainingQueue[idx];
      refundCost(next.stockpiles[faction], getHalfResourceCost(order.cost));
      const targetCity =
        next.cities.find((c) => c.owner === faction && c.isCapital) ??
        next.cities.find((c) => c.owner === faction);
      if (targetCity) {
        targetCity.pop += order.popReserved;
      }
      next.trainingQueue.splice(idx, 1);
      next.log.push(`Заказ резерва отменён (возврат 50% ресурсов и ${order.popReserved} чел.)`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MERGE_UNITS': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const from = next.units.find((u) => u.id === action.fromId && u.owner === faction);
      const to = next.units.find((u) => u.id === action.toId && u.owner === faction);
      if (
        !from ||
        !to ||
        from.id === to.id ||
        from.isHq ||
        from.modelId !== to.modelId ||
        from.carriedBy !== null ||
        to.carriedBy !== null ||
        from.cargoUnitId !== null ||
        hexDistance(from.x, from.y, to.x, to.y, next.width) > 1
      ) {
        return state;
      }
      const model = getUnitModel(next, to);
      const space = Math.max(0, model.fullSize - to.size);
      const transfer = Math.min(from.size, space);
      if (transfer <= 0) return state;

      const oldToSize = to.size;
      const newToSize = oldToSize + transfer;
      const wAvg = (a: number, b: number) =>
        Number(((a * oldToSize + b * transfer) / Math.max(1, newToSize)).toFixed(1));

      to.size = newToSize;
      to.experience = wAvg(to.experience, from.experience);
      to.morale = wAvg(to.morale, from.morale);
      to.readiness = wAvg(to.readiness, from.readiness);

      const takeFrac = transfer / Math.max(1, from.size);
      const capTo = model.supplyCapacity * (to.size / Math.max(1, model.fullSize));
      to.fuel = Math.min(capTo, Number((to.fuel + from.fuel * takeFrac).toFixed(2)));
      to.ammo = Math.min(capTo, Number((to.ammo + from.ammo * takeFrac).toFixed(2)));
      to.food = Math.min(capTo, Number((to.food + from.food * takeFrac).toFixed(2)));

      from.size -= transfer;
      from.fuel = Number((from.fuel * (1 - takeFrac)).toFixed(2));
      from.ammo = Number((from.ammo * (1 - takeFrac)).toFixed(2));
      from.food = Number((from.food * (1 - takeFrac)).toFixed(2));

      if (from.size < model.step) {
        if (from.size > 0) {
          addToReserve(next, faction, model.id, Math.round(from.size * 0.5));
        }
        handleRemovedUnits(next, new Set([from.id]));
      }
      next.log.push(`Слияние отрядов ${model.name}: +${transfer} в отряд #${to.id}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'ATTACH_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      const hq = next.units.find((h) => h.id === action.hqId && h.owner === faction && h.isHq);
      if (!unit || !hq || unit.isHq || unit.carriedBy !== null) return state;

      syncHqInvariants(next);
      if (unit.hqId === hq.id) return state;
      if (hq.attachedIds.length >= HQ_MAX_ATTACHED) {
        next.log.push(`Штаб переполнен (${hq.attachedIds.length}/${HQ_MAX_ATTACHED})`);
        next.log = next.log.slice(-10);
        return next;
      }

      unit.hqId = hq.id;
      syncHqInvariants(next);
      next.log.push(
        `${getUnitModel(next, unit).name} привязан к штабу (${hq.attachedIds.length}/${HQ_MAX_ATTACHED})`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'DETACH_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      if (!unit || unit.hqId === null) return state;
      unit.hqId = null;
      syncHqInvariants(next);
      next.log.push(`${getUnitModel(next, unit).name} откреплён от штаба`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'EMBARK_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      const carrier = next.units.find((c) => c.id === action.carrierId && c.owner === faction);
      if (
        !unit ||
        !carrier ||
        unit.id === carrier.id ||
        unit.carriedBy !== null ||
        carrier.cargoUnitId !== null ||
        (unit.type !== 'inf' && unit.type !== 'eng') ||
        carrier.type !== 'mech' ||
        unit.mv < 1 ||
        carrier.mv < 1 ||
        hexDistance(unit.x, unit.y, carrier.x, carrier.y, next.width) > 1
      ) {
        return state;
      }
      const carrierModel = getUnitModel(next, carrier);
      if (unit.size > carrier.size * carrierModel.cargoPerVehicle) {
        next.log.push('Отряд слишком велик для вместимости БМП');
        next.log = next.log.slice(-10);
        return next;
      }
      unit.carriedBy = carrier.id;
      unit.hqId = null;
      unit.entrenchment = 0;
      unit.mv = Math.max(0, Number((unit.mv - 1).toFixed(2)));
      unit.x = carrier.x;
      unit.y = carrier.y;
      carrier.cargoUnitId = unit.id;
      carrier.mv = Math.max(0, Number((carrier.mv - 1).toFixed(2)));
      syncHqInvariants(next);
      next.log.push(
        `${getUnitModel(next, unit).name} погружен в ${carrierModel.name}`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'DISEMBARK_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const unit = next.units.find((u) => u.id === action.unitId && u.owner === faction);
      if (!unit || unit.carriedBy === null) return state;
      const carrier = next.units.find((c) => c.id === unit.carriedBy && c.owner === faction);
      if (!carrier) return state;
      if (unit.mv < 1 && carrier.mv < 1) return state;

      const tile = next.tiles[action.y * next.width + action.x];
      if (!tile || TERRAIN_MOVE_COST[tile.terrain] > 9) return state;
      if (hexDistance(carrier.x, carrier.y, action.x, action.y, next.width) !== 1) return state;
      const occupied = next.units.some(
        (u) => u.carriedBy === null && u.x === action.x && u.y === action.y
      );
      if (occupied) return state;

      unit.carriedBy = null;
      carrier.cargoUnitId = null;
      unit.x = action.x;
      unit.y = action.y;
      unit.mv = Math.max(0, Number((unit.mv - 1).toFixed(2)));
      if (carrier.mv >= 1) {
        carrier.mv = Math.max(0, Number((carrier.mv - 1).toFixed(2)));
      }
      unit.readiness = Math.max(1, Number((unit.readiness - READINESS_CFG.disembarkPenalty).toFixed(1)));
      unit.disembarkedThisTurn = true;
      unit.entrenchment = 0;

      reclaimTerritory(next);
      const city = next.cities.find((c) => c.x === action.x && c.y === action.y);
      if (
        getUnitHeadcount(next, unit) > 300 &&
        tile.owner === unit.owner &&
        city &&
        city.owner !== unit.owner &&
        unit.type !== 'art' &&
        unit.type !== 'atomic'
      ) {
        city.owner = unit.owner;
        city.pendingDemolishes = {};
        city.pop = Math.max(500, Math.round(city.pop * 0.85));
        tile.road = Math.max(1, tile.road) as RoadTier;
        next.log.push(`${next.players[unit.owner].name} захватил город ${city.name}!`);
      }
      next.log.push(`${getUnitModel(next, unit).name} высадился на (${action.x}, ${action.y})`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MOVE_UNIT': {
      const next = structuredClone(state);
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== next.currentFaction || unit.carriedBy !== null) return state;
      const model = getUnitModel(next, unit);
      if (model.fuelPerMove > 0 && unit.fuel <= 0.01) return state;
      moveUnitStepToTile(next, unit, action.x, action.y, action.remainingMv);
      return next;
    }
    case 'ATTACK_UNIT': {
      const next = structuredClone(state);
      const atk = next.units.find((u) => u.id === action.attackerId);
      const def = next.units.find((u) => u.id === action.defenderId);
      if (
        !atk ||
        !def ||
        atk.owner !== next.currentFaction ||
        atk.carriedBy !== null ||
        def.carriedBy !== null ||
        atk.mv <= 0.001 ||
        atk.ammo <= 0.01 ||
        atk.readiness < 15
      ) {
        return state;
      }
      const atkModel = getUnitModel(next, atk);
      if (hexDistance(atk.x, atk.y, def.x, def.y, next.width) > atkModel.range) return state;
      const detMap = computeDetection(next, atk.owner);
      if ((detMap.get(def.id)?.level ?? 0) < 1) return state;

      applyResolvedBattle(next, atk.id, def.id, false);
      reclaimTerritory(next);
      return next;
    }
    case 'GROUP_MOVE': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const uniqueIds = Array.from(new Set(action.unitIds));
      const candidates = uniqueIds
        .map((id) => next.units.find((u) => u.id === id))
        .filter((u): u is Unit => {
          if (!u || u.owner !== faction || u.carriedBy !== null || u.mv <= 0) return false;
          const m = getUnitModel(next, u);
          return m.fuelPerMove <= 0 || u.fuel > 0.01;
        })
        .sort(
          (a, b) =>
            hexDistance(a.x, a.y, action.x, action.y, next.width) - hexDistance(b.x, b.y, action.x, action.y, next.width)
        );
      if (candidates.length === 0) return state;

      const detMap = computeDetection(next, faction);
      const targetKey = hexKey(action.x, action.y);
      let movedAny = false;

      for (const orig of candidates) {
        const unit = next.units.find((u) => u.id === orig.id);
        if (!unit || unit.carriedBy !== null || unit.mv <= 0) continue;
        const reach = computeUnitReach(next, unit, detMap);
        if (reach.size === 0) continue;

        let chosen: [number, number, number] | null = null;
        if (reach.has(targetKey)) {
          chosen = [action.x, action.y, reach.get(targetKey)!];
        } else {
          const curDist = hexDistance(unit.x, unit.y, action.x, action.y, next.width);
          let bestDist = curDist;
          let bestRem = -1;
          for (const [k, rem] of reach.entries()) {
            const [rx, ry] = k.split(',').map(Number);
            const d = hexDistance(rx, ry, action.x, action.y, next.width);
            if (d < bestDist || (d === bestDist && d < curDist && rem > bestRem)) {
              bestDist = d;
              bestRem = rem;
              chosen = [rx, ry, rem];
            }
          }
        }
        if (chosen) {
          moveUnitStepToTile(next, unit, chosen[0], chosen[1], chosen[2]);
          movedAny = true;
        }
      }
      return movedAny ? next : state;
    }
    case 'GROUP_ATTACK': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const def = next.units.find((u) => u.id === action.defenderId && u.carriedBy === null);
      if (!def || def.owner === faction) return state;
      const detMap = computeDetection(next, faction);
      if ((detMap.get(def.id)?.level ?? 0) < 1) return state;

      const uniqueIds = Array.from(new Set(action.unitIds));
      let attackedAny = false;
      for (const atkId of uniqueIds) {
        const liveDef = next.units.find((u) => u.id === action.defenderId && u.carriedBy === null);
        if (!liveDef) break;
        const atk = next.units.find((u) => u.id === atkId);
        if (
          !atk ||
          atk.owner !== faction ||
          atk.carriedBy !== null ||
          atk.mv <= 0.001 ||
          atk.ammo <= 0.01 ||
          atk.readiness < 15
        ) {
          continue;
        }
        const atkModel = getUnitModel(next, atk);
        if (hexDistance(atk.x, atk.y, liveDef.x, liveDef.y, next.width) > atkModel.range) continue;
        applyResolvedBattle(next, atk.id, liveDef.id, false);
        attackedAny = true;
      }
      if (!attackedAny) return state;
      reclaimTerritory(next);
      return next;
    }
    case 'CLEAR_BATTLE_REPORT': {
      return { ...state, lastBattleReport: null };
    }
    case 'UPDATE_REGION_POLICY': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      city.policy = { ...city.policy, ...action.patch };
      return next;
    }
    case 'SUBSIDIZE_REGION': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== faction || action.amount <= 0) return state;
      if (next.stockpiles[faction].derived.credits < action.amount) return state;
      next.stockpiles[faction].derived.credits = Number(
        (next.stockpiles[faction].derived.credits - action.amount).toFixed(1)
      );
      city.privateEco.regionalPool = Number(
        (city.privateEco.regionalPool + action.amount).toFixed(1)
      );
      city.privateEco.privateConfidence = Math.min(95, city.privateEco.privateConfidence + 3);
      next.log.push(`${city.name}: выдана субсидия +${action.amount} Кред в инвест-пул`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'TOGGLE_AUTO_PROCURE': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      next.autoProcurePrivate[faction] = !next.autoProcurePrivate[faction];
      next.log.push(
        next.autoProcurePrivate[faction]
          ? 'Автозакупка дефицита на частном рынке включена'
          : 'Автозакупка дефицита на частном рынке отключена'
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'UPDATE_AUTO_TRADE_RULE': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      const rules = next.autoTradeRules![faction];
      const prev = rules[action.resource] ?? { sellBalancePct: 0, sellAboveStock: null };
      const rawBal = action.patch.sellBalancePct ?? prev.sellBalancePct;
      const sellBalancePct = Number.isFinite(rawBal) ? Math.max(0, Math.min(100, Math.round(rawBal))) : 0;
      const rawStock =
        action.patch.sellAboveStock !== undefined ? action.patch.sellAboveStock : prev.sellAboveStock;
      const sellAboveStock =
        rawStock === null || rawStock === undefined || !Number.isFinite(rawStock)
          ? null
          : Math.max(0, Math.round(rawStock));
      if (sellBalancePct === 0 && sellAboveStock === null) {
        delete rules[action.resource];
      } else {
        rules[action.resource] = { sellBalancePct, sellAboveStock };
      }
      return next;
    }
    case 'APPLY_AUTO_TRADE_ALL': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      const rules = next.autoTradeRules![faction];
      const sellBalancePct = Number.isFinite(action.rule.sellBalancePct)
        ? Math.max(0, Math.min(100, Math.round(action.rule.sellBalancePct)))
        : 0;
      const sellAboveStock =
        action.rule.sellAboveStock === null ||
        action.rule.sellAboveStock === undefined ||
        !Number.isFinite(action.rule.sellAboveStock)
          ? null
          : Math.max(0, Math.round(action.rule.sellAboveStock));
      for (const k of TRADABLE_RESOURCE_KEYS) {
        if (sellBalancePct === 0 && sellAboveStock === null) {
          delete rules[k];
        } else {
          rules[k] = { sellBalancePct, sellAboveStock };
        }
      }
      next.log.push(
        sellBalancePct === 0 && sellAboveStock === null
          ? 'Автопродажа ресурсов частникам сброшена'
          : `Автопродажа для всех ресурсов: ${sellBalancePct}% баланса${
              sellAboveStock !== null ? `, склад > ${sellAboveStock}` : ''
            }`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MARKET_TRADE_RESOURCE': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      if (action.amount <= 0) return state;
      const stateSp = next.stockpiles[faction];
      const privSp = next.privateStockpiles[faction];
      const price = getResourceMarketPrice(action.category, action.resource);
      const ownedCities = next.cities.filter((c) => c.owner === faction);
      if (ownedCities.length === 0) return state;

      if (action.direction === 'buy') {
        const privAvail =
          action.category === 'raw'
            ? privSp.raw[action.resource as RawResourceType]
            : privSp.derived[action.resource as Exclude<DerivedResourceType, 'credits'>];
        const maxAfford = stateSp.derived.credits / price;
        const qty = Number(Math.min(action.amount, privAvail, maxAfford).toFixed(1));
        if (qty <= 0.1) return state;
        const totalCredits = Number((qty * price).toFixed(1));

        if (action.category === 'raw') {
          const r = action.resource as RawResourceType;
          privSp.raw[r] = Math.max(0, Number((privSp.raw[r] - qty).toFixed(1)));
          stateSp.raw[r] = Number((stateSp.raw[r] + qty).toFixed(1));
        } else {
          const d = action.resource as Exclude<DerivedResourceType, 'credits'>;
          privSp.derived[d] = Math.max(0, Number((privSp.derived[d] - qty).toFixed(1)));
          stateSp.derived[d] = Number((stateSp.derived[d] + qty).toFixed(1));
        }
        stateSp.derived.credits = Math.max(
          0,
          Number((stateSp.derived.credits - totalCredits).toFixed(1))
        );

        const totalPop = Math.max(
          1,
          ownedCities.reduce((s, c) => s + c.pop, 0)
        );
        for (const c of ownedCities) {
          const share = c.pop / totalPop;
          const cut = Number((totalCredits * share).toFixed(1));
          c.privateEco.regionalPool = Number((c.privateEco.regionalPool + cut).toFixed(1));
        }
        next.log.push(`Госзакупка с частн. рынка: +${qty} за ${totalCredits} Кред`);
        next.log = next.log.slice(-10);
        return next;
      } else {
        const stateAvail =
          action.category === 'raw'
            ? stateSp.raw[action.resource as RawResourceType]
            : stateSp.derived[action.resource as Exclude<DerivedResourceType, 'credits'>];
        const totalPool = ownedCities.reduce((s, c) => s + c.privateEco.regionalPool, 0);
        const maxAfford = totalPool / price;
        const qty = Number(Math.min(action.amount, stateAvail, maxAfford).toFixed(1));
        if (qty <= 0.1) return state;
        const totalCredits = Number((qty * price).toFixed(1));

        if (action.category === 'raw') {
          const r = action.resource as RawResourceType;
          stateSp.raw[r] = Math.max(0, Number((stateSp.raw[r] - qty).toFixed(1)));
          privSp.raw[r] = Number((privSp.raw[r] + qty).toFixed(1));
        } else {
          const d = action.resource as Exclude<DerivedResourceType, 'credits'>;
          stateSp.derived[d] = Math.max(0, Number((stateSp.derived[d] - qty).toFixed(1)));
          privSp.derived[d] = Number((privSp.derived[d] + qty).toFixed(1));
        }
        stateSp.derived.credits = Number((stateSp.derived.credits + totalCredits).toFixed(1));

        let remainingToDeduct = totalCredits;
        const sortedPools = [...ownedCities].sort(
          (a, b) => b.privateEco.regionalPool - a.privateEco.regionalPool
        );
        for (const c of sortedPools) {
          if (remainingToDeduct <= 0) break;
          const take = Math.min(c.privateEco.regionalPool, remainingToDeduct);
          c.privateEco.regionalPool = Number((c.privateEco.regionalPool - take).toFixed(1));
          remainingToDeduct = Number((remainingToDeduct - take).toFixed(1));
        }
        next.log.push(`Продажа частн. рынку: −${qty} за +${totalCredits} Кред`);
        next.log = next.log.slice(-10);
        return next;
      }
    }
    case 'END_TURN': {
      const next = structuredClone(state);
      const finishedFaction = next.currentFaction;
      finalizeFinishedFactionTurn(next, finishedFaction);

      const advanceFactionAndRaiders = () => {
        const turnBefore = next.turn;
        let guard = 0;
        do {
          next.currentFaction = (next.currentFaction + 1) % next.players.length;
          if (next.currentFaction === 0) next.turn++;
          guard++;
        } while (!isFactionAlive(next, next.currentFaction) && guard < 10);

        if (next.turn > turnBefore && next.winner === null) {
          runRaidersTurn(next, {
            computeReach: computeUnitReach,
            moveUnit: moveUnitStepToTile,
            resolveAttack: (s, atkId, defId) => {
              applyResolvedBattle(s, atkId, defId, false);
            },
          });
          maybeSpawnWildRaider(next);
        }
      };

      advanceFactionAndRaiders();
      const active = next.currentFaction;
      beginActiveFactionTurn(next, active);

      if (!godMode && next.players[active]?.isAI && next.winner === null) {
        let safety = 0;
        while (next.players[next.currentFaction]?.isAI && next.winner === null && safety++ < 6) {
          const aiFaction = next.currentFaction;
          runBasicAI(next, aiFaction);
          finalizeFinishedFactionTurn(next, aiFaction);
          advanceFactionAndRaiders();
          const cur = next.currentFaction;
          beginActiveFactionTurn(next, cur);
        }
      }

      const alive = next.players.map((_, i) => i).filter((i) => isFactionAlive(next, i));
      if (alive.length === 1) next.winner = alive[0];
      next.log = next.log.slice(-10);
      return next;
    }
    default:
      return state;
  }
}
