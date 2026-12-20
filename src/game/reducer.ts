import {
  ARTISANAL_AMMO_CREDITS_PER_10,
  ARTISANAL_AMMO_STEEL_PER_UNIT,
  ARTISANAL_AMMO_STEP,
  CITY_BUILDING_DEFS,
  FACTION_COLORS,
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  HQ_LIMIT,
  HQ_MAX_ATTACHED,
  HQ_SURCHARGE,
  MAX_HEX_LEVEL,
  MORALE_CFG,
  PHYSICAL_RESOURCE_KEYS,
  PRIVATE_POOL_BUILD_COST,
  RAW_RESOURCE_META,
  READINESS_CFG,
  ROAD_META,
  STAGES_AT_FULL_AP,
  STATE_VERSION,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  TRADABLE_RESOURCE_KEYS,
  addResourceCosts,
  addStockpilePhysicalValue,
  getCityPhysicalMarketPrice,
  getCityResourceMarketPrice,
  getHexBuildingInvestedCost,
  getHexBuildingRate,
  getMaterialBuildSpec,
  getPhysicalResourceCategory,
  getRoadBuildSpec,
  getStockpilePhysicalValue,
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
  getUnitPocketSupplyCost,
  redesignExistingModel,
} from './design';
import {
  advanceConstructionTurn,
  applyEconomyTurn,
  advanceNeutralWorldTurn,
  preSimulateNeutralCities,
  canAffordCost,
  computeCostMaterialWeight,
  createEmptyPrivateStockpile,
  createStarterStockpile,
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
import { getNeighbors, getRoadEdgeTier, hexDistance, hexKey, planetName, setRoadEdgeTier } from './hexMath';
import {
  addResourceToCityWarehouse,
  advanceCargoShipments,
  canClaimOrControl,
  computeFactionLogistics,
  createEmptyCityLogisticsStats,
  ensureCityStocks,
  extractPhysicalCostMap,
  findAutoRoadPlan,
  findLogisticsRoute,
  getCityPrivateCapacity,
  getCityPublicCapacity,
  getUnitHeadcount,
  assignRegions,
  reclaimTerritory,
  recordCityMarketTrade,
  refundAndCancelCargoShipment,
  syncFactionStockpilesFromCities,
} from './logistics';
import { generatePlanetWorld } from './planetGen';
import { advanceNeutralCityArmyAI } from './neutralArmyAI';
import {
  captureFactionPhysicalStocks,
  captureFactionWallets,
  createEmptyDebugLog,
  createTurnAuditSink,
  finalizeFactionTurnAudit,
  isDebugLogEnabled,
  recordActionEventIfChanged,
} from './debugLog';
import {
  ensureLootRegionsAndGangs,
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
import {
  computeUnitReach,
  findUnitPath,
} from './movement';
import type {
  BuildMaterial,
  City,
  DerivedResourceType,
  GameAction,
  GameState,
  HexBuildingType,
  HexTile,
  HexUpgradeLevel,
  LogisticsSnapshot,
  PhysicalResourceKey,
  PlanetConfig,
  RawResourceType,
  ResourceCost,
  RoadTier,
  Unit,
  UnitModel,
  UnitType,
} from './types';

export { computeUnitReach };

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
    fuel: model.fuelPerMove > 0 ? cap : 0,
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
    debugLogEnabled: false,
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
    roadEdges: world.roadEdges,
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
    cargoShipments: [],
    nextShipmentId: 1,
    autoProcurePrivate: players.map(() => true),
    autoProcureEnergy: players.map(() => true),
    autoProcureLogistics: players.map(() => true),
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
    roadEdges: world.roadEdges,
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
    cargoShipments: [],
    nextShipmentId: 1,
    autoProcurePrivate: state.players.map(() => true),
    autoProcureEnergy: state.players.map(() => true),
    autoProcureLogistics: state.players.map(() => true),
    autoTradeRules: state.players.map(() => ({})),
    research: state.players.map(() => []),
    lastRaiderSpawnTurn: 1,
    debugLog: state.config.debugLogEnabled ? createEmptyDebugLog() : undefined,
    log: [
      `Высадка на планете ${planetName(state.config.seed)} завершена. Разбирайте руины, проектируйте войска и формируйте штабы.`,
    ],
    winner: null,
  };
  reclaimTerritory(next);
  for (const c of next.cities) {
    ensureCityStocks(c);
  }
  for (let f = 0; f < next.players.length; f++) {
    const capCity =
      next.cities.find((c) => c.owner === f && c.isCapital) ??
      next.cities.find((c) => c.owner === f);
    if (capCity) {
      const starter = createStarterStockpile();
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        addStockpilePhysicalValue(capCity.publicStock, r, getStockpilePhysicalValue(starter, r));
      }
    }
  }
  syncFactionStockpilesFromCities(next);
  preSimulateNeutralCities(next, 6);
  ensureLootRegionsAndGangs(next);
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
  if (hasCity && buildingType === 'outpost') {
    return { ok: false, reason: 'Форпост строится только вне города' };
  }
  const hasSameType =
    tile.buildings.some((b) => b.type === buildingType) ||
    tile.buildingProjects.some(
      (p) => p.kind === 'building' && p.buildingType === buildingType
    );
  if (hasSameType) {
    return { ok: false, reason: 'Здание этого типа на гексе уже есть или строится' };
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
  const minCredits =
    Math.min(
      getMaterialBuildSpec(def, 'steel').cost.derived?.credits ?? 0,
      getMaterialBuildSpec(def, 'timber').cost.derived?.credits ?? 0
    ) + (resolved.roadPlan.cost.derived?.credits ?? 0);
  if ((state.stockpiles[faction]?.derived?.credits ?? 0) + 1e-6 < minCredits) {
    return { ok: false, reason: 'Недостаточно кредитов' };
  }
  if (!resolved.affordable && (resolved.totalCost.derived?.credits ?? 0) > (state.stockpiles[faction]?.derived?.credits ?? 0) + 1e-6) {
    if (resolved.roadPlan.neededTiles.length > 0) {
      return { ok: false, reason: 'Недостаточно кредитов на автодорогу' };
    }
    return { ok: false, reason: 'Недостаточно кредитов' };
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
  if (tile.owner !== faction) {
    return { ok: false, reason: 'Дороги можно строить только на своей территории' };
  }
  void allowEngineerFrontier;
  const spec = getRoadBuildSpec(tier, tier === 1 ? material : 'steel');
  const creditsNeed = spec.cost.derived?.credits ?? 0;
  if ((state.stockpiles[faction]?.derived?.credits ?? 0) + 1e-6 < creditsNeed) {
    return { ok: false, reason: 'Недостаточно кредитов для дороги' };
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
  if (!state.autoProcureEnergy) {
    state.autoProcureEnergy = state.players.map(() => true);
  }
  if (!state.autoProcureLogistics) {
    state.autoProcureLogistics = state.players.map(() => true);
  }
  if (!state.autoTradeRules) {
    state.autoTradeRules = state.players.map(() => ({}));
  }
  for (let i = 0; i < state.players.length; i++) {
    if (!state.privateStockpiles[i]) state.privateStockpiles[i] = createEmptyPrivateStockpile();
    if (state.autoProcurePrivate[i] === undefined) state.autoProcurePrivate[i] = true;
    if (state.autoProcureEnergy[i] === undefined) state.autoProcureEnergy[i] = true;
    if (state.autoProcureLogistics[i] === undefined) state.autoProcureLogistics[i] = true;
    if (!state.autoTradeRules[i]) state.autoTradeRules[i] = {};
  }
}

function applyProcurementCost(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  x: number,
  y: number,
  preferredCityId?: string
): ReturnType<typeof resolveCostWithProcurement> | null {
  ensurePrivateMarketFields(state);
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) ensureCityStocks(c);
  syncFactionStockpilesFromCities(state, faction);

  const privStock = state.privateStockpiles[faction];
  const autoProc = isAutoProcureEnabled(state, faction);
  const anchorCity = findRegionCityForTile(state, faction, x, y, preferredCityId);
  const proc = resolveCostWithProcurement(state.stockpiles[faction], privStock, cost, autoProc, anchorCity);
  if (!proc.affordable) return null;

  const orderedCities = [...ownedCities].sort((a, b) => {
    if (anchorCity && a.id === anchorCity.id) return -1;
    if (anchorCity && b.id === anchorCity.id) return 1;
    const ra = anchorCity ? findLogisticsRoute(state, [a.x, a.y], [anchorCity.x, anchorCity.y], faction) : null;
    const rb = anchorCity ? findLogisticsRoute(state, [b.x, b.y], [anchorCity.x, anchorCity.y], faction) : null;
    if (ra && !rb) return -1;
    if (!ra && rb) return 1;
    if (ra && rb && ra.turns !== rb.turns) return ra.turns - rb.turns;
    return hexDistance(x, y, a.x, a.y, state.width) - hexDistance(x, y, b.x, b.y, state.width);
  });

  const privateMatMap = extractPhysicalCostMap(proc.privateCost);
  const plannedPrivateTakes: { city: City; resource: PhysicalResourceKey; take: number; pay: number }[] = [];
  let plannedPrivateBuyCredits = 0;
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    let rem = privateMatMap[r] ?? 0;
    if (rem <= 0.001) continue;
    for (const c of orderedCities) {
      if (rem <= 0.001) break;
      const have = getStockpilePhysicalValue(c.privateStock, r);
      const take = Math.min(rem, have);
      if (take > 0.001) {
        const pay = Number((take * getCityPhysicalMarketPrice(c, r)).toFixed(2));
        plannedPrivateTakes.push({ city: c, resource: r, take, pay });
        plannedPrivateBuyCredits = Number((plannedPrivateBuyCredits + pay).toFixed(2));
        rem = Number((rem - take).toFixed(2));
      }
    }
  }

  const baseCredits = cost.derived?.credits ?? 0;
  const totalCredits = Number((baseCredits + plannedPrivateBuyCredits).toFixed(2));
  if (state.stockpiles[faction].derived.credits + 1e-6 < totalCredits) {
    return null;
  }

  const publicMatMap = extractPhysicalCostMap(proc.stateCost);
  for (const r of PHYSICAL_RESOURCE_KEYS) {
    let rem = publicMatMap[r] ?? 0;
    if (rem <= 0.001) continue;
    for (const c of orderedCities) {
      if (rem <= 0.001) break;
      const have = getStockpilePhysicalValue(c.publicStock, r);
      const take = Math.min(rem, have);
      if (take > 0.001) {
        addStockpilePhysicalValue(c.publicStock, r, -take);
        rem = Number((rem - take).toFixed(2));
      }
    }
  }

  for (const item of plannedPrivateTakes) {
    addStockpilePhysicalValue(item.city.privateStock, item.resource, -item.take);
    item.city.privateEco.regionalPool = Number((item.city.privateEco.regionalPool + item.pay).toFixed(2));
    item.city.privateEco.lastStateSalesRevenue = Number(
      ((item.city.privateEco.lastStateSalesRevenue ?? 0) + item.pay).toFixed(2)
    );
    recordCityMarketTrade(item.city, item.resource, 'private', 'sell', item.take, item.pay);
    recordCityMarketTrade(item.city, item.resource, 'public', 'buy', item.take, item.pay);
  }

  if (totalCredits > 0) {
    state.stockpiles[faction].derived.credits = Math.max(
      0,
      Number((state.stockpiles[faction].derived.credits - totalCredits).toFixed(2))
    );
  }

  syncFactionStockpilesFromCities(state, faction);
  return {
    ...proc,
    procurementCredits: plannedPrivateBuyCredits,
    totalStateCredits: totalCredits,
  };
}

function reserveProjectMaterialsInSectorCity(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  x: number,
  y: number,
  preferredCityId?: string,
  onSite = false
): {
  ok: boolean;
  supplyCityId?: string;
  requiredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials: Partial<Record<PhysicalResourceKey, number>>;
  deliveredMaterials: Partial<Record<PhysicalResourceKey, number>>;
  procurementCredits: number;
} {
  ensurePrivateMarketFields(state);
  const supplyCity = findRegionCityForTile(state, faction, x, y, preferredCityId);
  if (supplyCity) ensureCityStocks(supplyCity);
  const baseCredits = cost.derived?.credits ?? 0;
  if ((state.stockpiles[faction]?.derived?.credits ?? 0) + 1e-6 < baseCredits) {
    return {
      ok: false,
      requiredMaterials: {},
      reservedMaterials: {},
      deliveredMaterials: {},
      procurementCredits: 0,
    };
  }

  const reqMap = extractPhysicalCostMap(cost);
  const reserved: Partial<Record<PhysicalResourceKey, number>> = {};
  let procurementCredits = 0;
  const autoProc = isAutoProcureEnabled(state, faction);

  if (supplyCity) {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const req = reqMap[r] ?? 0;
      if (req <= 0.001) continue;
      const pubHave = getStockpilePhysicalValue(supplyCity.publicStock, r);
      const fromPub = Math.min(req, pubHave);
      if (fromPub > 0.001) {
        addStockpilePhysicalValue(supplyCity.publicStock, r, -fromPub);
        reserved[r] = Number(((reserved[r] ?? 0) + fromPub).toFixed(2));
      }
      const shortfall = Math.max(0, req - fromPub);
      if (shortfall > 0.01 && autoProc) {
        const privHave = getStockpilePhysicalValue(supplyCity.privateStock, r);
        const price = getCityPhysicalMarketPrice(supplyCity, r);
        const remCred = Math.max(
          0,
          state.stockpiles[faction].derived.credits - baseCredits - procurementCredits
        );
        const maxBuy = price > 0 ? Math.min(shortfall, privHave, remCred / price) : 0;
        if (maxBuy > 0.01) {
          addStockpilePhysicalValue(supplyCity.privateStock, r, -maxBuy);
          const pay = Number((maxBuy * price).toFixed(2));
          supplyCity.privateEco.regionalPool = Number(
            (supplyCity.privateEco.regionalPool + pay).toFixed(1)
          );
          supplyCity.privateEco.lastStateSalesRevenue = Number(
            ((supplyCity.privateEco.lastStateSalesRevenue ?? 0) + pay).toFixed(1)
          );
          recordCityMarketTrade(supplyCity, r, 'private', 'sell', maxBuy, pay);
          recordCityMarketTrade(supplyCity, r, 'public', 'buy', maxBuy, pay);
          procurementCredits += pay;
          reserved[r] = Number(((reserved[r] ?? 0) + maxBuy).toFixed(2));
        }
      }
    }
  }

  const totalCredits = Number((baseCredits + procurementCredits).toFixed(1));
  if (totalCredits > 0) {
    state.stockpiles[faction].derived.credits = Math.max(
      0,
      Number((state.stockpiles[faction].derived.credits - totalCredits).toFixed(1))
    );
  }

  const delivered: Partial<Record<PhysicalResourceKey, number>> = onSite ? { ...reserved } : {};
  syncFactionStockpilesFromCities(state, faction);
  return {
    ok: true,
    supplyCityId: supplyCity?.id,
    requiredMaterials: reqMap,
    reservedMaterials: reserved,
    deliveredMaterials: delivered,
    procurementCredits: Number(procurementCredits.toFixed(1)),
  };
}

function refundProjectWithWages(
  state: GameState,
  faction: number,
  cost: ResourceCost,
  turnsDone: number,
  turnsTotal: number,
  x: number,
  y: number,
  regionCityId?: string,
  opts?: {
    projectId?: string;
    reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  }
): void {
  const city = findRegionCityForTile(state, faction, x, y, regionCityId);
  const unspentShare = turnsDone <= 0 ? 1 : Math.max(0, 1 - turnsDone / Math.max(1, turnsTotal));

  // Cancel any in-transit cargo shipments for this project and refund prepaid credits + cargo to source sector
  if (opts?.projectId && state.cargoShipments?.length) {
    const kept = [];
    for (const s of state.cargoShipments) {
      if (s.faction === faction && s.targetProjectId === opts.projectId) {
        refundAndCancelCargoShipment(state, s, city ?? undefined);
      } else {
        kept.push(s);
      }
    }
    state.cargoShipments = kept;
  }

  const matSource = opts?.reservedMaterials ?? extractPhysicalCostMap(cost);
  if (city) {
    ensureCityStocks(city);
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const amt = Number(((matSource[r] ?? 0) * unspentShare).toFixed(2));
      if (amt > 0.01) {
        addResourceToCityWarehouse(state, city, 'public', r, amt, true);
      }
    }
  } else {
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const amt = Number(((matSource[r] ?? 0) * unspentShare).toFixed(2));
      if (amt > 0.01) {
        addStockpilePhysicalValue(state.stockpiles[faction], r, amt);
      }
    }
  }

  const credits = cost.derived?.credits ?? 0;
  if (credits > 0) {
    if (!city) {
      state.stockpiles[faction].derived.credits = Number(
        (state.stockpiles[faction].derived.credits + credits * unspentShare).toFixed(1)
      );
    } else {
      const targetRefund = Number((credits * unspentShare).toFixed(1));
      const reclaimable = Math.min(city.privateEco.citizenCredits, targetRefund);
      city.privateEco.citizenCredits = Number(
        (city.privateEco.citizenCredits - reclaimable).toFixed(1)
      );
      state.stockpiles[faction].derived.credits = Number(
        (state.stockpiles[faction].derived.credits + reclaimable).toFixed(1)
      );
    }
  }
  syncFactionStockpilesFromCities(state, faction);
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

  // Mark the battle hex: temporary recon boost keeps the enemy on this hex visible.
  const defBattleTile = next.tiles[def.y * next.width + def.x];
  if (defBattleTile) {
    defBattleTile.battleReconUntilTurn = Math.max(
      defBattleTile.battleReconUntilTurn ?? 0,
      next.turn + 1
    );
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

  // Keep the neutral city's economic headcount synchronized with tactical losses,
  // regardless of which side initiated the battle.
  for (const id of [atkId, defId]) {
    const city = next.cities.find((c) => c.neutralArmy?.unitId === id);
    if (city?.neutralArmy) {
      const survivor = next.units.find((u) => u.id === id && u.owner === -1);
      city.neutralArmy.personnel = survivor ? Math.max(0, Math.floor(survivor.size)) : 0;
      if (!survivor) city.neutralArmy.unitId = undefined;
    }
  }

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
  const fromX = unit.x;
  const fromY = unit.y;
  const preMoveMv = unit.mv;
  const mvSpent = Math.max(0, preMoveMv - remainingMv);
  if (unit.owner >= 0 && model.fuelPerMove > 0) {
    const fuelCost = model.fuelPerMove * (unit.size / Math.max(1, model.fullSize)) * mvSpent;
    unit.fuel = Math.max(0, Number((unit.fuel - fuelCost).toFixed(2)));
  }

  // Record the walked path for smooth canvas animation before positions change.
  const detMapForPath = computeDetection(next, unit.owner);
  const movePath = findUnitPath(next, unit, targetX, targetY, detMapForPath);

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
  unit.lastMovePath =
    movePath && movePath.length >= 2 ? movePath : [[fromX, fromY], [targetX, targetY]];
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

  const tile = next.tiles[targetY * next.width + targetX];
  let capturedCity: (typeof next.cities)[number] | null = null;
  let previousCityOwner = -1;

  if (tile && unit.owner >= 0) {
    const canCapture = getUnitHeadcount(next, unit) > 300;
    const city = next.cities.find((c) => c.x === targetX && c.y === targetY);
    if (canCapture && city && city.owner !== unit.owner && unit.type !== 'art') {
      // Check the same local force balance used by reclaimTerritory before
      // changing the city owner. This lets the move use one territory pass.
      const influence = new Map<number, number>();
      for (const nearby of next.units) {
        if (nearby.owner < 0 || nearby.carriedBy !== null) continue;
        const nearbyHeadcount = getUnitHeadcount(next, nearby);
        if (
          nearbyHeadcount <= 300 ||
          hexDistance(nearby.x, nearby.y, targetX, targetY, next.width) > 1
        ) continue;
        influence.set(
          nearby.owner,
          (influence.get(nearby.owner) ?? 0) + nearbyHeadcount
        );
      }
      const sortedInfluence = Array.from(influence.entries()).sort((a, b) => b[1] - a[1]);
      const [winningFaction, winningStrength] = sortedInfluence[0] ?? [-1, 0];
      const secondStrength = sortedInfluence[1]?.[1] ?? 0;
      if (
        winningFaction === unit.owner &&
        (secondStrength <= 0 || winningStrength >= secondStrength * 1.5)
      ) {
        previousCityOwner = city.owner;
        city.owner = unit.owner;
        capturedCity = city;
      }
    }
  }

  // City ownership is updated first, so this single full pass synchronizes
  // its territory, nearby unit captures, projects and in-transit cargo.
  reclaimTerritory(next);

  if (capturedCity) {
    const city = capturedCity;
    city.pendingDemolishes = {};
    // Preserve the captured city's active construction and delivered materials.
    if (city.construction) {
      city.construction.supplyCityId = city.id;
    }
    // Disband the neutral city's privately funded militia on capture; survivors rejoin civilians.
    const disbandedMilitia = Math.max(0, city.neutralArmy?.personnel ?? 0);
    const militiaUnitId = city.neutralArmy?.unitId;
    if (militiaUnitId !== undefined) {
      next.units = next.units.filter((u) => u.id !== militiaUnitId);
    }
    city.neutralArmy = undefined;
    city.pop = Math.max(500, Math.round(city.pop * 0.85)) + disbandedMilitia;
    city.policy = {
      ...city.policy,
      incomeTaxRate: 0,
      salesTaxRate: 0,
    };
    tile!.road = Math.max(1, tile!.road) as RoadTier;
    ensureCityStocks(city);
    if (next.cargoShipments?.length) {
      for (const s of next.cargoShipments) {
        if (s.faction === previousCityOwner && s.targetCityId === city.id) {
          const srcCity = next.cities.find((c) => c.id === s.sourceCityId && c.owner === previousCityOwner);
          if (srcCity) {
            s.targetCityId = srcCity.id;
            s.targetX = srcCity.x;
            s.targetY = srcCity.y;
            s.purpose = 'city_order';
            s.targetProjectId = undefined;
          } else {
            s.stalled = true;
            s.stallReason = 'Город захвачен';
          }
        }
      }
    }
    syncFactionStockpilesFromCities(next);
    next.log.push(`${next.players[unit.owner].name} захватил город ${city.name}!`);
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

    let totalCost = addResourceCosts(
      getModelStepsCost(model, freshSteps),
      getUnitPocketSupplyCost(model, targetSize)
    );
    if (asHq) totalCost = addResourceCosts(totalCost, HQ_SURCHARGE);

    const check = resolveCostWithProcurement(
      next.stockpiles[faction],
      privStock,
      totalCost,
      autoProc,
      city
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
      reason: 'Недостаточно ресурсов или снабжения (боеприпасы/еда/топливо) для минимального состава (60%)',
    };
  }

  // Deduct reserve, resources, and population
  const takenInfo = takeFromReserve(next, faction, model.id, chosenReserveUsed);
  const proc = applyProcurementCost(next, faction, chosenCost, city.x, city.y, city.id);
  if (!proc) {
    addToReserve(next, faction, model.id, takenInfo.taken, takenInfo.hungryPenalty);
    return { ok: false, reason: 'Недостаточно ресурсов' };
  }
  // Recruitment credits pay local military production and training workers.
  payBuilderWages(next, faction, city.x, city.y, chosenCost.derived?.credits ?? 0, city.id);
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
  const ownedCities = next.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) {
    ensureCityStocks(c);
    if (!c.logisticsStats) c.logisticsStats = createEmptyCityLogisticsStats(next, c);
  }
  const routeCache = new Map<string, ReturnType<typeof findLogisticsRoute>>();
  const autoProcure = isAutoProcureEnabled(next, faction);

  const drawFromReachableCities = (
    u: Unit,
    res: 'food' | 'ammo' | 'fuel',
    need: number
  ): number => {
    if (need <= 0.001) return 0;
    const hex = hexKey(u.x, u.y);
    const info = logistics.hexes[hex];
    const inOwnedCity = ownedCities.find((c) => c.x === u.x && c.y === u.y);
    if (!(info?.inSupply) && !inOwnedCity) return 0;

    const tileRegionId = next.tiles[u.y * next.width + u.x]?.regionCityId;
    const reachable: { city: City; dist: number }[] = [];
    for (const c of ownedCities) {
      if (c.x === u.x && c.y === u.y) {
        reachable.push({ city: c, dist: 0 });
        continue;
      }
      const cacheKey = `${c.id}->${u.x},${u.y}`;
      let route = routeCache.get(cacheKey);
      if (route === undefined) {
        route = findLogisticsRoute(next, [c.x, c.y], [u.x, u.y], faction);
        routeCache.set(cacheKey, route);
      }
      if (route) {
        const regionBias = c.id === tileRegionId ? -0.2 : 0;
        reachable.push({ city: c, dist: route.turns + regionBias });
      }
    }
    reachable.sort((a, b) => a.dist - b.dist);

    let remaining = need;
    let supplied = 0;
    for (const cand of reachable) {
      if (remaining <= 0.001) break;
      const avail = getStockpilePhysicalValue(cand.city.publicStock, res);
      const take = Math.min(remaining, avail);
      if (take > 0.001) {
        addStockpilePhysicalValue(cand.city.publicStock, res, -take);
        cand.city.logisticsStats!.publicCons[res] = Number(
          ((cand.city.logisticsStats!.publicCons[res] ?? 0) + take).toFixed(2)
        );
        remaining -= take;
        supplied += take;
      }
    }

    // Fallback B2G auto-procurement from reachable private warehouses if public stock is empty
    if (remaining > 0.001 && autoProcure && next.stockpiles[faction]) {
      const priceSorted = [...reachable].sort(
        (a, b) => getCityPhysicalMarketPrice(a.city, res) - getCityPhysicalMarketPrice(b.city, res) || a.dist - b.dist
      );
      for (const cand of priceSorted) {
        if (remaining <= 0.001) break;
        const privAvail = getStockpilePhysicalValue(cand.city.privateStock, res);
        if (privAvail <= 0.001) continue;
        const price = getCityPhysicalMarketPrice(cand.city, res);
        const treasury = Math.max(0, next.stockpiles[faction].derived.credits);
        const maxAfford = price > 0 ? treasury / price : remaining;
        const take = Math.min(remaining, privAvail, maxAfford);
        if (take > 0.001) {
          const pay = Number((take * price).toFixed(2));
          addStockpilePhysicalValue(cand.city.privateStock, res, -take);
          next.stockpiles[faction].derived.credits = Math.max(
            0,
            Number((next.stockpiles[faction].derived.credits - pay).toFixed(2))
          );
          cand.city.privateEco.regionalPool = Number(
            (cand.city.privateEco.regionalPool + pay).toFixed(2)
          );
          recordCityMarketTrade(cand.city, res, 'private', 'sell', take, pay);
          recordCityMarketTrade(cand.city, res, 'public', 'buy', take, pay);
          cand.city.logisticsStats!.privateCons[res] = Number(
            ((cand.city.logisticsStats!.privateCons[res] ?? 0) + take).toFixed(2)
          );
          remaining -= take;
          supplied += take;
        }
      }
    }

    return Number(supplied.toFixed(2));
  };

  for (const u of next.units) {
    if (u.owner !== faction) continue;
    const model = getUnitModel(next, u);
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));

    const needFood = Math.max(0, cap - u.food);
    if (needFood > 0) {
      const give = drawFromReachableCities(u, 'food', needFood);
      if (give > 0) u.food = Number((u.food + give).toFixed(2));
    }

    const needAmmo = Math.max(0, cap - u.ammo);
    if (needAmmo > 0) {
      const give = drawFromReachableCities(u, 'ammo', needAmmo);
      if (give > 0) u.ammo = Number((u.ammo + give).toFixed(2));
    }

    if (model.fuelPerMove > 0) {
      const needFuel = Math.max(0, cap - u.fuel);
      if (needFuel > 0) {
        const give = drawFromReachableCities(u, 'fuel', needFuel);
        if (give > 0) u.fuel = Number((u.fuel + give).toFixed(2));
      }
    }
  }
  syncFactionStockpilesFromCities(next, faction);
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
  const debugActive = isDebugLogEnabled(next);
  const turnWalletsBefore = debugActive ? captureFactionWallets(next, active) : null;
  const auditSink = debugActive ? createTurnAuditSink() : undefined;

  for (const c of next.cities) {
    if (c.owner !== active) continue;
    ensureCityStocks(c);
    if (!c.logisticsStats) {
      c.logisticsStats = createEmptyCityLogisticsStats(next, c);
    } else {
      c.logisticsStats.imports = {};
      c.logisticsStats.exports = {};
      c.logisticsStats.publicCons = {};
      c.logisticsStats.overflowBlocked = {};
      c.logisticsStats.overflowSold = {};
    }
  }

  advanceCargoShipments(next, active);
  const supLogi = computeFactionLogistics(next, active);
  processTrainingAndReturns(next, active);
  autoReinforceUnits(next, active, supLogi);
  refillUnitSupplies(next, active, supLogi);
  if (auditSink && turnWalletsBefore) {
    auditSink.recordStage('prep', turnWalletsBefore, captureFactionWallets(next, active));
  }

  const consBefore = auditSink ? captureFactionWallets(next, active) : null;
  advanceConstructionTurn(next, active, auditSink);
  if (auditSink && consBefore) {
    auditSink.recordStage('construction', consBefore, captureFactionWallets(next, active));
  }

  const eco = applyEconomyTurn(next, active, auditSink);
  refillUnitSupplies(next, active, supLogi);

  if (auditSink && turnWalletsBefore) {
    finalizeFactionTurnAudit(next, active, turnWalletsBefore, auditSink, eco);
  }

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
    if (t.owner !== faction || !t.deposit || t.deposit.reserves <= 0) {
      return false;
    }
    const bt = depositBuildingType(t);
    if (
      t.buildings.some((b) => b.type === bt) ||
      t.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === bt)
    ) {
      return false;
    }
    const plan = findAutoRoadPlan(state, t.x, t.y, faction, 'steel');
    return canAffordCost(sp, addResourceCosts(HEX_BUILDING_DEFS[bt].cost, plan.cost));
  });

  if (depositTile && depositTile.deposit) {
    const bt = depositBuildingType(depositTile);
    const plan = findAutoRoadPlan(state, depositTile.x, depositTile.y, faction, 'steel');
    const totalCost = addResourceCosts(HEX_BUILDING_DEFS[bt].cost, plan.cost);
    if (applyProcurementCost(state, faction, totalCost, depositTile.x, depositTile.y, depositTile.regionCityId ?? undefined)) {
      payBuilderWages(state, faction, depositTile.x, depositTile.y, totalCost.derived?.credits ?? 0);
      depositTile.buildings.push({
        id: `ai-${depositTile.x}-${depositTile.y}-${state.turn}-${depositTile.buildings.length}`,
        type: bt,
        level: 1,
        builtTurn: state.turn,
        ownership: 'public',
      });
      if (!state.roadEdges) state.roadEdges = {};
      for (const rt of plan.neededTiles) {
        if (rt.owner !== faction) continue;
        const pIdx = plan.pathTiles.indexOf(rt);
        const prevT = pIdx > 0 ? plan.pathTiles[pIdx - 1] : undefined;
        rt.road = Math.max(1, rt.road) as RoadTier;
        if (prevT) {
          setRoadEdgeTier(state.roadEdges, prevT.x, prevT.y, rt.x, rt.y, 1);
          prevT.road = Math.max(1, prevT.road) as RoadTier;
        }
        rt.roadProject = null;
      }
      reclaimTerritory(state);
    }
  } else {
    const forestTile = state.tiles.find((t) => {
      if (
        t.owner !== faction ||
        t.terrain !== 2 ||
        t.buildings.some((b) => b.type === 'sawmill') ||
        t.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === 'sawmill')
      ) {
        return false;
      }
      const plan = findAutoRoadPlan(state, t.x, t.y, faction, 'steel');
      return canAffordCost(sp, addResourceCosts(HEX_BUILDING_DEFS.sawmill.cost, plan.cost));
    });
    if (forestTile) {
      const plan = findAutoRoadPlan(state, forestTile.x, forestTile.y, faction, 'steel');
      const totalCost = addResourceCosts(HEX_BUILDING_DEFS.sawmill.cost, plan.cost);
      if (applyProcurementCost(state, faction, totalCost, forestTile.x, forestTile.y, forestTile.regionCityId ?? undefined)) {
        payBuilderWages(state, faction, forestTile.x, forestTile.y, totalCost.derived?.credits ?? 0);
        forestTile.buildings.push({
          id: `ai-${forestTile.x}-${forestTile.y}-${state.turn}-${forestTile.buildings.length}`,
          type: 'sawmill',
          level: 1,
          builtTurn: state.turn,
          ownership: 'public',
        });
        if (!state.roadEdges) state.roadEdges = {};
        for (const rt of plan.neededTiles) {
          if (rt.owner !== faction) continue;
          const pIdx = plan.pathTiles.indexOf(rt);
          const prevT = pIdx > 0 ? plan.pathTiles[pIdx - 1] : undefined;
          rt.road = Math.max(1, rt.road) as RoadTier;
          if (prevT) {
            setRoadEdgeTier(state.roadEdges, prevT.x, prevT.y, rt.x, rt.y, 1);
            prevT.road = Math.max(1, prevT.road) as RoadTier;
          }
          rt.roadProject = null;
        }
        reclaimTerritory(state);
      }
    }
  }

  // 2. Maintain reserves for infantry/tank
  const latestModels = getLatestFactionModels(state, faction);
  const infModel = latestModels.find((m) => m.chassis === 'inf');
  const tankModel = latestModels.find((m) => m.chassis === 'tank');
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
      if (canAffordCost(state.stockpiles[faction], stepCost) && ownedCities[0].pop - infModel.step >= 800) {
        if (applyProcurementCost(state, faction, stepCost, ownedCities[0].x, ownedCities[0].y, ownedCities[0].id)) {
          payBuilderWages(state, faction, ownedCities[0].x, ownedCities[0].y, stepCost.derived?.credits ?? 0, ownedCities[0].id);
          ownedCities[0].pop -= infModel.step;
          state.trainingQueue.push({
            id: state.nextOrderId++,
            faction,
            modelId: infModel.id,
            amount: infModel.step,
            turnsLeft: getTrainingTurns(infModel),
            cost: stepCost,
            popReserved: infModel.step,
            cityId: ownedCities[0].id,
          });
        }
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
        : myUnits.length === 4 && tankModel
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

  // 5. Tactical movement & AP-aware attacks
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

  reclaimTerritory(state);
}

const ECONOMIC_ACTION_TYPES = new Set<GameAction['type']>([
  'BUILD_HEX',
  'UPGRADE_HEX',
  'CANCEL_HEX_PROJECT',
  'NATIONALIZE_HEX',
  'PRIVATIZE_HEX',
  'BUILD_ROAD',
  'BUILD_ROAD_PATH',
  'BUILD_CITY',
  'CANCEL_CITY_PROJECT',
  'REFIT_UNIT',
  'RECRUIT_UNIT',
  'TRAIN_RESERVE',
  'CANCEL_TRAINING',
  'CRAFT_ARTISANAL_AMMO',
  'SUBSIDIZE_REGION',
  'MARKET_TRADE_RESOURCE',
  'CANCEL_CARGO_SHIPMENT',
]);

function describeEconomicAction(action: GameAction): string {
  switch (action.type) {
    case 'BUILD_HEX':
      return `Стройка: ${HEX_BUILDING_DEFS[action.building]?.name ?? action.building} [${action.x},${action.y}]`;
    case 'UPGRADE_HEX':
      return `Улучшение здания [${action.x},${action.y}]`;
    case 'CANCEL_HEX_PROJECT':
      return `Отмена проекта (${action.projectKind}) [${action.x},${action.y}]`;
    case 'NATIONALIZE_HEX':
      return `Национализация [${action.x},${action.y}]`;
    case 'PRIVATIZE_HEX':
      return `Приватизация [${action.x},${action.y}]`;
    case 'BUILD_ROAD':
      return `Стройка дороги (ур. ${action.tier}) [${action.x},${action.y}]`;
    case 'BUILD_ROAD_PATH':
      return `Трасса дороги (${action.path.length} гекс., ур. ${action.tier})`;
    case 'BUILD_CITY':
      return `Городская стройка: ${CITY_BUILDING_DEFS[action.building]?.name ?? action.building}`;
    case 'CANCEL_CITY_PROJECT':
      return 'Отмена городской стройки';
    case 'REFIT_UNIT':
      return `Переоснащение юнита #${action.unitId}`;
    case 'RECRUIT_UNIT':
      return `Найм подразделения${action.asHq ? ' (штаб)' : ''}`;
    case 'TRAIN_RESERVE':
      return `Обучение резерва (×${action.amount})`;
    case 'CANCEL_TRAINING':
      return `Отмена обучения #${action.orderId}`;
    case 'CRAFT_ARTISANAL_AMMO':
      return `Кустарные патроны (×${action.amount})`;
    case 'SUBSIDIZE_REGION':
      return `Субсидия региону (${action.amount} Кр)`;
    case 'MARKET_TRADE_RESOURCE':
      return action.direction === 'buy'
        ? `Рынок: покупка ${action.resource} (до ${action.amount})`
        : `Рынок: продажа ${action.resource} (до ${action.amount})`;
    case 'CANCEL_CARGO_SHIPMENT':
      return `Отмена грузового рейса #${action.shipmentId}`;
    default:
      return action.type;
  }
}

export function gameReducer(
  state: GameState,
  action: GameAction,
  godMode = false
): GameState {
  if (action.type === 'CLEAR_DEBUG_LOG') {
    if (!state.debugLog) return state;
    return {
      ...state,
      debugLog: createEmptyDebugLog(),
    };
  }
  const track =
    state.phase === 'play' &&
    isDebugLogEnabled(state) &&
    ECONOMIC_ACTION_TYPES.has(action.type);
  if (!track) {
    return gameReducerCore(state, action, godMode);
  }
  const faction = state.currentFaction;
  const walletsBefore = captureFactionWallets(state, faction);
  const stocksBefore = captureFactionPhysicalStocks(state, faction);
  const next = gameReducerCore(state, action, godMode);
  if (next === state) return state;
  recordActionEventIfChanged(
    next,
    faction,
    action.type,
    describeEconomicAction(action),
    walletsBefore,
    stocksBefore
  );
  return next;
}

function gameReducerCore(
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
      const onSite = next.cities.some((c) => c.owner === faction && c.x === tile.x && c.y === tile.y);
      const roadPlan = resolved.roadPlan;

      const bRes = reserveProjectMaterialsInSectorCity(
        next,
        faction,
        resolved.buildingCost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined,
        onSite
      );
      if (!bRes.ok) return state;

      // Reserve roads separately if needed
      let totalProcCredits = bRes.procurementCredits;
      let totalWages = resolved.buildingCost.derived?.credits ?? 0;

      const uniqueSuffix = `${tile.buildings.length + tile.buildingProjects.length}-${Math.random().toString(36).slice(2, 6)}`;
      const projId = `b-${tile.x}-${tile.y}-${next.turn}-${uniqueSuffix}`;
      const bRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        totalWages,
        bRes.supplyCityId ?? tile.regionCityId ?? undefined
      );

      tile.buildingProjects.push({
        id: projId,
        faction,
        kind: 'building',
        buildingType: action.building,
        ownership: 'public',
        regionCityId: bRegionId,
        supplyCityId: bRes.supplyCityId ?? bRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.buildingCost),
        materialsDelivered: onSite
          ? Math.round(Object.values(bRes.deliveredMaterials).reduce((s, v) => s + (v ?? 0), 0))
          : 0,
        requiredMaterials: bRes.requiredMaterials,
        reservedMaterials: bRes.reservedMaterials,
        deliveredMaterials: bRes.deliveredMaterials,
        cost: resolved.buildingCost,
        resource: action.resource,
        material: resolved.material,
      });

      if (roadPlan.neededTiles.length > 0) {
        const roadSpec = getRoadBuildSpec(1, resolved.material);
        const roadMat = computeCostMaterialWeight(roadSpec.cost);
        const roadCredits = roadSpec.cost.derived?.credits ?? 0;
        for (const rt of roadPlan.neededTiles) {
          const pIdx = roadPlan.pathTiles.indexOf(rt);
          const prevT = pIdx > 0 ? roadPlan.pathTiles[pIdx - 1] : undefined;
          const connectTo: [number, number][] = prevT ? [[prevT.x, prevT.y]] : [];
          if (
            prevT &&
            ((rt.roadProject?.targetRoad ?? 0) >= 1 &&
              rt.roadProject?.roadConnectTo?.some(([px, py]) => px === prevT.x && py === prevT.y) ||
              (prevT.roadProject?.targetRoad ?? 0) >= 1 &&
                prevT.roadProject?.roadConnectTo?.some(([px, py]) => px === rt.x && py === rt.y))
          ) {
            continue;
          }
          const hostTile =
            rt.roadProject?.fundedByPool && prevT && prevT.owner === faction && !prevT.roadProject?.fundedByPool
              ? prevT
              : !rt.roadProject?.fundedByPool
                ? rt
                : null;
          if (!hostTile) continue;
          const edgeTarget = hostTile === rt ? prevT : rt;
          const edgeConnectTo: [number, number][] = edgeTarget ? [[edgeTarget.x, edgeTarget.y]] : connectTo;
          const rRes = reserveProjectMaterialsInSectorCity(
            next,
            faction,
            roadSpec.cost,
            hostTile.x,
            hostTile.y,
            hostTile.regionCityId ?? undefined,
            false
          );
          if (!rRes.ok) break;
          totalProcCredits += rRes.procurementCredits;
          totalWages += roadCredits;
          const rRegionId = payBuilderWages(
            next,
            faction,
            hostTile.x,
            hostTile.y,
            roadCredits,
            rRes.supplyCityId ?? hostTile.regionCityId ?? undefined
          );
          if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) >= 1) {
            if (!hostTile.roadProject.roadConnectTo) hostTile.roadProject.roadConnectTo = [];
            for (const [cx, cy] of edgeConnectTo) {
              if (!hostTile.roadProject.roadConnectTo.some(([px, py]) => px === cx && py === cy)) {
                hostTile.roadProject.roadConnectTo.push([cx, cy]);
              }
            }
            hostTile.roadProject.cost = addResourceCosts(hostTile.roadProject.cost, roadSpec.cost);
            hostTile.roadProject.materialsTotal += roadMat;
            if (!hostTile.roadProject.requiredMaterials) hostTile.roadProject.requiredMaterials = {};
            if (!hostTile.roadProject.reservedMaterials) hostTile.roadProject.reservedMaterials = {};
            for (const [mk, mv] of Object.entries(rRes.requiredMaterials) as [PhysicalResourceKey, number][]) {
              hostTile.roadProject.requiredMaterials[mk] = Number(((hostTile.roadProject.requiredMaterials[mk] ?? 0) + mv).toFixed(2));
            }
            for (const [mk, mv] of Object.entries(rRes.reservedMaterials) as [PhysicalResourceKey, number][]) {
              hostTile.roadProject.reservedMaterials[mk] = Number(((hostTile.roadProject.reservedMaterials[mk] ?? 0) + mv).toFixed(2));
            }
            continue;
          }
          hostTile.roadProject = {
            id: `r-${hostTile.x}-${hostTile.y}-${next.turn}`,
            faction,
            kind: 'road',
            targetRoad: 1,
            material: roadSpec.material,
            regionCityId: rRegionId,
            supplyCityId: rRes.supplyCityId ?? rRegionId,
            turnsDone: 0,
            turnsTotal: roadSpec.buildTurns,
            materialsTotal: roadMat,
            materialsDelivered: 0,
            requiredMaterials: rRes.requiredMaterials,
            reservedMaterials: rRes.reservedMaterials,
            deliveredMaterials: rRes.deliveredMaterials,
            cost: roadSpec.cost,
            roadConnectTo: edgeConnectTo.length > 0 ? edgeConnectTo : undefined,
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
      const wageNote = totalWages > 0 ? ` · з/п жителям +${totalWages}` : '';
      const procNote =
        totalProcCredits > 0 ? ` · докупка с рынка ${totalProcCredits.toFixed(1)} Кред` : '';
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
      if (!resolved) return state;
      const onSite = next.cities.some((c) => c.owner === faction && c.x === tile.x && c.y === tile.y);
      const uRes = reserveProjectMaterialsInSectorCity(
        next,
        faction,
        resolved.buildingCost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined,
        onSite
      );
      if (!uRes.ok) return state;

      const upgradeCredits = resolved.buildingCost.derived?.credits ?? 0;
      const uRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        upgradeCredits,
        uRes.supplyCityId ?? tile.regionCityId ?? undefined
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
        supplyCityId: uRes.supplyCityId ?? uRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.buildingCost),
        materialsDelivered: onSite
          ? Math.round(Object.values(uRes.deliveredMaterials).reduce((s, v) => s + (v ?? 0), 0))
          : 0,
        requiredMaterials: uRes.requiredMaterials,
        reservedMaterials: uRes.reservedMaterials,
        deliveredMaterials: uRes.deliveredMaterials,
        cost: resolved.buildingCost,
        material: resolved.material,
      });
      const matLabel = resolved.material === 'timber' ? ' (дерево)' : '';
      const wageNote = upgradeCredits > 0 ? ` · з/п жителям +${upgradeCredits}` : '';
      const procNote = uRes.procurementCredits > 0 ? ` · рынок +${uRes.procurementCredits}` : '';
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
            proj.supplyCityId ?? proj.regionCityId ?? tile.regionCityId ?? undefined,
            { projectId: proj.id, reservedMaterials: proj.reservedMaterials }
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
          rp.supplyCityId ?? rp.regionCityId ?? tile.regionCityId ?? undefined,
          { projectId: rp.id, reservedMaterials: rp.reservedMaterials }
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
              p.supplyCityId ?? p.regionCityId ?? tile.regionCityId ?? undefined,
              { projectId: p.id, reservedMaterials: p.reservedMaterials }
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
          (regCity.privateEco.regionalPool + res.buyoutCost).toFixed(1)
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
        const reqNat = extractPhysicalCostMap(res.upgradeCost);
        const onSiteNat = next.cities.some((c) => c.owner === faction && c.x === tile.x && c.y === tile.y);
        tile.buildingProjects.push({
          id: `u-${pubPartner.id}-${next.turn}`,
          faction,
          kind: 'upgrade',
          buildingType: pubPartner.type,
          targetBuildingId: pubPartner.id,
          targetLevel: res.targetLevel,
          ownership: 'public',
          regionCityId: uRegionId,
          supplyCityId: uRegionId ?? tile.regionCityId ?? undefined,
          turnsDone: 0,
          turnsTotal: res.buildTurns,
          materialsTotal: computeCostMaterialWeight(res.upgradeCost),
          materialsDelivered: onSiteNat
            ? Math.round(Object.values(reqNat).reduce((s, v) => s + (v ?? 0), 0))
            : 0,
          requiredMaterials: reqNat,
          reservedMaterials: { ...reqNat },
          deliveredMaterials: onSiteNat ? { ...reqNat } : {},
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
          tile.roadProject.supplyCityId ?? tile.roadProject.regionCityId ?? tile.regionCityId ?? undefined,
          { projectId: tile.roadProject.id, reservedMaterials: tile.roadProject.reservedMaterials }
        );
      }
      const resolved = resolveRoadMaterial(
        next.stockpiles[faction],
        action.tier,
        prefMat,
        getPrivateStockpile(next, faction),
        isAutoProcureEnabled(next, faction)
      );
      const meta = ROAD_META[action.tier];
      const rRes = reserveProjectMaterialsInSectorCity(
        next,
        faction,
        resolved.cost,
        tile.x,
        tile.y,
        tile.regionCityId ?? undefined,
        false
      );
      if (!rRes.ok) return state;
      const roadCredits = resolved.cost.derived?.credits ?? 0;
      const rRegionId = payBuilderWages(
        next,
        faction,
        tile.x,
        tile.y,
        roadCredits,
        rRes.supplyCityId ?? tile.regionCityId ?? undefined
      );
      tile.roadProject = {
        id: `r-${tile.x}-${tile.y}-${next.turn}`,
        faction,
        kind: 'road',
        targetRoad: action.tier,
        material: resolved.material,
        regionCityId: rRegionId,
        supplyCityId: rRes.supplyCityId ?? rRegionId,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        materialsTotal: computeCostMaterialWeight(resolved.cost),
        materialsDelivered: 0,
        requiredMaterials: rRes.requiredMaterials,
        reservedMaterials: rRes.reservedMaterials,
        deliveredMaterials: rRes.deliveredMaterials,
        cost: resolved.cost,
        roadConnectTo: action.connectTo,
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
      const getPlannedEdgeTier = (a: HexTile, b: HexTile): number => {
        let best = 0;
        if (a.roadProject?.roadConnectTo?.some(([px, py]) => px === b.x && py === b.y)) {
          best = Math.max(best, a.roadProject.targetRoad ?? 0);
        }
        if (b.roadProject?.roadConnectTo?.some(([px, py]) => px === a.x && py === a.y)) {
          best = Math.max(best, b.roadProject.targetRoad ?? 0);
        }
        return best;
      };
      for (let i = 1; i < action.path.length; i++) {
        const [px, py] = action.path[i - 1];
        const [rx, ry] = action.path[i];
        const prevTile = next.tiles[py * next.width + px];
        const tile = next.tiles[ry * next.width + rx];
        if (!prevTile || !tile) break;
        if (getRoadEdgeTier(next.roadEdges, px, py, rx, ry) >= action.tier) continue;
        if (getPlannedEdgeTier(prevTile, tile) >= action.tier) continue;
        if (TERRAIN_MOVE_COST[tile.terrain] > 9 || TERRAIN_MOVE_COST[prevTile.terrain] > 9) break;
        if (tile.owner !== faction || prevTile.owner !== faction) break;
        if (!canClaimOrControl(tile, faction, next)) break;
        const hostTile = !tile.roadProject?.fundedByPool
          ? tile
          : !prevTile.roadProject?.fundedByPool
            ? prevTile
            : null;
        if (!hostTile) continue;
        const otherTile = hostTile === tile ? prevTile : tile;
        const resolved = resolveRoadMaterial(
          next.stockpiles[faction],
          action.tier,
          prefMat,
          getPrivateStockpile(next, faction),
          isAutoProcureEnabled(next, faction)
        );
        if ((next.stockpiles[faction]?.derived?.credits ?? 0) + 1e-6 < (resolved.cost.derived?.credits ?? 0)) {
          break;
        }
        if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) < action.tier) {
          refundProjectWithWages(
            next,
            faction,
            hostTile.roadProject.cost,
            hostTile.roadProject.turnsDone,
            hostTile.roadProject.turnsTotal,
            hostTile.x,
            hostTile.y,
            hostTile.roadProject.supplyCityId ?? hostTile.roadProject.regionCityId ?? hostTile.regionCityId ?? undefined,
            { projectId: hostTile.roadProject.id, reservedMaterials: hostTile.roadProject.reservedMaterials }
          );
          hostTile.roadProject = null;
        }
        const rRes = reserveProjectMaterialsInSectorCity(
          next,
          faction,
          resolved.cost,
          hostTile.x,
          hostTile.y,
          hostTile.regionCityId ?? undefined,
          false
        );
        if (!rRes.ok) break;
        const roadCredits = resolved.cost.derived?.credits ?? 0;
        const rRegionId = payBuilderWages(
          next,
          faction,
          hostTile.x,
          hostTile.y,
          roadCredits,
          rRes.supplyCityId ?? hostTile.regionCityId ?? undefined
        );
        if (hostTile.roadProject && !hostTile.roadProject.fundedByPool && (hostTile.roadProject.targetRoad ?? 0) >= action.tier) {
          // Merge additional paid connecting edge into existing project on this tile
          if (!hostTile.roadProject.roadConnectTo) hostTile.roadProject.roadConnectTo = [];
          if (!hostTile.roadProject.roadConnectTo.some(([cx, cy]) => cx === otherTile.x && cy === otherTile.y)) {
            hostTile.roadProject.roadConnectTo.push([otherTile.x, otherTile.y]);
          }
          hostTile.roadProject.cost = addResourceCosts(hostTile.roadProject.cost, resolved.cost);
          hostTile.roadProject.materialsTotal += computeCostMaterialWeight(resolved.cost);
          if (!hostTile.roadProject.requiredMaterials) hostTile.roadProject.requiredMaterials = {};
          if (!hostTile.roadProject.reservedMaterials) hostTile.roadProject.reservedMaterials = {};
          for (const [mk, mv] of Object.entries(rRes.requiredMaterials) as [PhysicalResourceKey, number][]) {
            hostTile.roadProject.requiredMaterials[mk] = Number(((hostTile.roadProject.requiredMaterials[mk] ?? 0) + mv).toFixed(2));
          }
          for (const [mk, mv] of Object.entries(rRes.reservedMaterials) as [PhysicalResourceKey, number][]) {
            hostTile.roadProject.reservedMaterials[mk] = Number(((hostTile.roadProject.reservedMaterials[mk] ?? 0) + mv).toFixed(2));
          }
        } else {
          hostTile.roadProject = {
            id: `r-${hostTile.x}-${hostTile.y}-${next.turn}`,
            faction,
            kind: 'road',
            targetRoad: action.tier,
            material: resolved.material,
            regionCityId: rRegionId,
            supplyCityId: rRes.supplyCityId ?? rRegionId,
            turnsDone: 0,
            turnsTotal: resolved.buildTurns,
            materialsTotal: computeCostMaterialWeight(resolved.cost),
            materialsDelivered: 0,
            requiredMaterials: rRes.requiredMaterials,
            reservedMaterials: rRes.reservedMaterials,
            deliveredMaterials: rRes.deliveredMaterials,
            cost: resolved.cost,
            roadConnectTo: [[otherTile.x, otherTile.y]],
          };
        }
        totalRoadCredits += roadCredits;
        queuedCount++;
      }
      if (queuedCount === 0) return state;
      const wageNote = totalRoadCredits > 0 ? ` · з/п жителям +${totalRoadCredits}` : '';
      next.log.push(`Заложена ${meta.name}: ${queuedCount} уч. (${meta.buildTurns} ход.)${wageNote}`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'BUILD_CITY': {
      if (action.building === 'power_grid') return state;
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
      const cRes = reserveProjectMaterialsInSectorCity(
        next,
        faction,
        resolved.buildingCost,
        city.x,
        city.y,
        city.id,
        true
      );
      if (!cRes.ok) return state;
      const cityCredits = resolved.buildingCost.derived?.credits ?? 0;
      payBuilderWages(next, faction, city.x, city.y, cityCredits, city.id);
      city.construction = {
        id: `cproj-${city.id}-${next.turn}`,
        building: action.building,
        turnsDone: 0,
        turnsTotal: resolved.buildTurns,
        cost: resolved.buildingCost,
        fundedByPrivate: false,
        material: resolved.material,
        supplyCityId: city.id,
        requiredMaterials: cRes.requiredMaterials,
        reservedMaterials: cRes.reservedMaterials,
        deliveredMaterials: cRes.deliveredMaterials,
      };
      const matLabel = resolved.material === 'timber' ? ' (дерево)' : '';
      const wageNote = cityCredits > 0 ? ` · з/п жителям +${cityCredits}` : '';
      const procNote = cRes.procurementCredits > 0 ? ` · рынок +${cRes.procurementCredits}` : '';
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
        city.construction.supplyCityId ?? city.id,
        {
          projectId: city.construction.id,
          reservedMaterials: city.construction.reservedMaterials,
        }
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
      // Refit credits pay the local mechanics and production workforce.
      payBuilderWages(next, faction, unit.x, unit.y, refitCost.derived?.credits ?? 0, city?.id);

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
      reclaimTerritory(next);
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
      // Training credits pay instructors and other local training staff.
      payBuilderWages(next, faction, hostCity?.x ?? 0, hostCity?.y ?? 0, cost.derived?.credits ?? 0, hostCity?.id);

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
        cityId: hostCity?.id,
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
      const halfCost = getHalfResourceCost(order.cost);
      const targetCity =
        (order.cityId ? next.cities.find((c) => c.id === order.cityId && c.owner === faction) : undefined) ??
        next.cities.find((c) => c.owner === faction && c.isCapital) ??
        next.cities.find((c) => c.owner === faction);
      // Refund half of the material cost into local sector warehouse
      if (targetCity) {
        ensureCityStocks(targetCity);
        const matMap = extractPhysicalCostMap(halfCost);
        for (const r of PHYSICAL_RESOURCE_KEYS) {
          const amt = matMap[r] ?? 0;
          if (amt > 0.01) addResourceToCityWarehouse(next, targetCity, 'public', r, amt, true);
        }
      } else {
        refundCost(next.stockpiles[faction], {
          raw: halfCost.raw,
          derived: halfCost.derived ? { ...halfCost.derived, credits: undefined } : undefined,
        });
      }
      const wageCity = order.cityId
        ? next.cities.find((c) => c.id === order.cityId && c.owner === faction)
        : undefined;
      const creditRefundTarget = halfCost.derived?.credits ?? 0;
      if (creditRefundTarget > 0) {
        if (wageCity) {
          const reclaimable = Math.min(wageCity.privateEco.citizenCredits, creditRefundTarget);
          wageCity.privateEco.citizenCredits = Number(
            (wageCity.privateEco.citizenCredits - reclaimable).toFixed(1)
          );
          next.stockpiles[faction].derived.credits = Number(
            (next.stockpiles[faction].derived.credits + reclaimable).toFixed(1)
          );
        } else if (!order.cityId) {
          next.stockpiles[faction].derived.credits = Number(
            (next.stockpiles[faction].derived.credits + creditRefundTarget).toFixed(1)
          );
        }
      }
      if (targetCity) {
        targetCity.pop += order.popReserved;
      }
      next.trainingQueue.splice(idx, 1);
      syncFactionStockpilesFromCities(next, faction);
      next.log.push(`Заказ резерва отменён (возврат 50% ресурсов и ${order.popReserved} чел.)`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'CRAFT_ARTISANAL_AMMO': {
      if (state.phase !== 'play' || state.winner !== null) return state;
      const amount = action.amount;
      if (
        !Number.isInteger(amount) ||
        amount < ARTISANAL_AMMO_STEP ||
        amount % ARTISANAL_AMMO_STEP !== 0
      ) {
        return state;
      }
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const ownedCities = next.cities
        .filter((c) => c.owner === faction)
        .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop);
      const targetCity = ownedCities[0];
      if (!targetCity) return state;

      const steelNeed = amount * ARTISANAL_AMMO_STEEL_PER_UNIT;
      const creditCost = (amount / ARTISANAL_AMMO_STEP) * ARTISANAL_AMMO_CREDITS_PER_10;
      const cost = { derived: { steel: steelNeed, credits: creditCost } };

      const proc = applyProcurementCost(
        next,
        faction,
        cost,
        targetCity.x,
        targetCity.y,
        targetCity.id
      );
      if (!proc) return state;

      payBuilderWages(
        next,
        faction,
        targetCity.x,
        targetCity.y,
        creditCost,
        targetCity.id
      );

      addResourceToCityWarehouse(next, targetCity, 'public', 'ammo', amount, true);
      syncFactionStockpilesFromCities(next, faction);
      next.log.push(
        `Кустарное производство: +${amount} Боепр (−${steelNeed} Стали, ${creditCost} Кред → зарплата ${targetCity.name})`
      );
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
    case 'MOVE_UNIT': {
      const next = structuredClone(state);
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== next.currentFaction || unit.carriedBy !== null) return state;
      const model = getUnitModel(next, unit);
      if (model.fuelPerMove > 0 && unit.fuel <= 0.01) return state;
      const detMap = computeDetection(next, unit.owner);
      const reach = computeUnitReach(next, unit, detMap);
      const targetKey = hexKey(action.x, action.y);
      if (!reach.has(targetKey)) return state;
      const maxRem = reach.get(targetKey)!;
      const rem = Number.isFinite(action.remainingMv)
        ? Math.max(0, Math.min(action.remainingMv, maxRem))
        : maxRem;
      moveUnitStepToTile(next, unit, action.x, action.y, rem);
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
      const sanitizedPatch = { ...action.patch };
      if (sanitizedPatch.publicWage !== undefined) {
        if (!Number.isFinite(sanitizedPatch.publicWage)) return state;
        sanitizedPatch.publicWage = Math.max(0, Math.min(200, Math.round(sanitizedPatch.publicWage)));
      }
      city.policy = { ...city.policy, ...sanitizedPatch };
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
    case 'SET_CITY_OVERFLOW_MODE': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      ensureCityStocks(city);
      city.overflowMode = action.mode;
      next.log.push(
        `${city.name}: режим переполнения склада — ${action.mode === 'sell' ? 'Автосбыт излишков' : 'Блокировка приёма'}`
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'UPDATE_CITY_AUTO_ORDERS': {
      const next = structuredClone(state);
      const city = next.cities.find((c) => c.id === action.cityId);
      if (!city || city.owner !== next.currentFaction) return state;
      ensureCityStocks(city);
      const prev = city.autoOrderConfig ?? { enabled: true, criticalTurns: 3, normalTurns: 2 };
      city.autoOrderConfig = {
        enabled: action.patch.enabled ?? prev.enabled,
        criticalTurns: Math.max(1, Math.min(8, Math.round(action.patch.criticalTurns ?? prev.criticalTurns))),
        normalTurns: Math.max(1, Math.min(8, Math.round(action.patch.normalTurns ?? prev.normalTurns))),
      };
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
    case 'TOGGLE_AUTO_PROCURE_ENERGY': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      next.autoProcureEnergy![faction] = !next.autoProcureEnergy![faction];
      next.log.push(
        next.autoProcureEnergy![faction]
          ? 'Автозакупка частной энергии государством включена'
          : 'Автозакупка частной энергии государством отключена'
      );
      next.log = next.log.slice(-10);
      return next;
    }
    case 'TOGGLE_AUTO_PROCURE_LOGISTICS': {
      const next = structuredClone(state);
      ensurePrivateMarketFields(next);
      const faction = next.currentFaction;
      next.autoProcureLogistics![faction] = !next.autoProcureLogistics![faction];
      next.log.push(
        next.autoProcureLogistics![faction]
          ? 'Автозакупка частной логистики государством включена'
          : 'Автозакупка частной логистики государством отключена'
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
      const ownedCities = next.cities.filter((c) => c.owner === faction);
      if (ownedCities.length === 0) return state;
      for (const c of ownedCities) ensureCityStocks(c);
      syncFactionStockpilesFromCities(next, faction);

      const stateSp = next.stockpiles[faction];
      const resKey = action.resource as PhysicalResourceKey;
      const prefCity = action.cityId
        ? ownedCities.find((c) => c.id === action.cityId)
        : undefined;
      if (action.cityId && !prefCity) return state;

      // When a specific city is selected, trade strictly at that city's local market price.
      const targetCities = prefCity
        ? [prefCity]
        : [...ownedCities].sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop);

      if (action.direction === 'buy') {
        let remNeed = action.amount;
        let totalQty = 0;
        let totalCredits = 0;
        for (const c of targetCities) {
          if (remNeed <= 0.05) break;
          const price = getCityResourceMarketPrice(c, action.category, action.resource);
          const privAvail = getStockpilePhysicalValue(c.privateStock, resKey);
          const pubSpace = Math.max(
            0,
            getCityPublicCapacity(next, c) - getStockpilePhysicalValue(c.publicStock, resKey)
          );
          const maxAfford = price > 0 ? stateSp.derived.credits / price : 0;
          const take = Number(Math.min(remNeed, privAvail, pubSpace, maxAfford).toFixed(2));
          if (take <= 0.05) continue;
          const pay = Number((take * price).toFixed(2));
          addStockpilePhysicalValue(c.privateStock, resKey, -take);
          addStockpilePhysicalValue(c.publicStock, resKey, take);
          c.privateEco.regionalPool = Number((c.privateEco.regionalPool + pay).toFixed(2));
          stateSp.derived.credits = Math.max(0, Number((stateSp.derived.credits - pay).toFixed(2)));
          recordCityMarketTrade(c, resKey, 'public', 'buy', take, pay);
          recordCityMarketTrade(c, resKey, 'private', 'sell', take, pay);
          totalQty += take;
          totalCredits += pay;
          remNeed = Number((remNeed - take).toFixed(2));
        }
        if (totalQty <= 0.05) return state;
        syncFactionStockpilesFromCities(next, faction);
        const avgPrice = totalQty > 0 ? totalCredits / totalQty : 0;
        next.log.push(
          `Госзакупка${prefCity ? ` (${prefCity.name})` : ''}: +${totalQty.toFixed(1)} за ${totalCredits.toFixed(1)} Кр (${avgPrice.toFixed(2)} Кр/ед)`
        );
        next.log = next.log.slice(-10);
        return next;
      } else {
        let remNeed = action.amount;
        let totalQty = 0;
        let totalCredits = 0;
        for (const c of targetCities) {
          if (remNeed <= 0.05) break;
          const price = getCityResourceMarketPrice(c, action.category, action.resource);
          const stateAvail = getStockpilePhysicalValue(c.publicStock, resKey);
          const privSpace = Math.max(
            0,
            getCityPrivateCapacity(c) - getStockpilePhysicalValue(c.privateStock, resKey)
          );
          const maxAfford = price > 0 ? Math.max(0, c.privateEco.regionalPool) / price : 0;
          const sell = Number(Math.min(remNeed, stateAvail, privSpace, maxAfford).toFixed(2));
          if (sell <= 0.05) continue;
          const pay = Number((sell * price).toFixed(2));
          addStockpilePhysicalValue(c.publicStock, resKey, -sell);
          addStockpilePhysicalValue(c.privateStock, resKey, sell);
          c.privateEco.regionalPool = Math.max(0, Number((c.privateEco.regionalPool - pay).toFixed(2)));
          stateSp.derived.credits = Number((stateSp.derived.credits + pay).toFixed(2));
          recordCityMarketTrade(c, resKey, 'public', 'sell', sell, pay);
          recordCityMarketTrade(c, resKey, 'private', 'buy', sell, pay);
          totalQty += sell;
          totalCredits += pay;
          remNeed = Number((remNeed - sell).toFixed(2));
        }
        if (totalQty <= 0.05) return state;
        syncFactionStockpilesFromCities(next, faction);
        const avgPrice = totalQty > 0 ? totalCredits / totalQty : 0;
        next.log.push(
          `Продажа частн. рынку${prefCity ? ` (${prefCity.name})` : ''}: −${totalQty.toFixed(1)} за +${totalCredits.toFixed(1)} Кр (${avgPrice.toFixed(2)} Кр/ед)`
        );
        next.log = next.log.slice(-10);
        return next;
      }
    }
    case 'CANCEL_CARGO_SHIPMENT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const shipments = next.cargoShipments ?? [];
      const idx = shipments.findIndex((s) => s.id === action.shipmentId && s.faction === faction);
      if (idx < 0) return state;
      const target = shipments[idx];
      const { refundedCredits, returnedAmount } = refundAndCancelCargoShipment(next, target);
      next.cargoShipments = shipments.filter((_, i) => i !== idx);
      syncFactionStockpilesFromCities(next, faction);
      const refundNote = refundedCredits > 0.01 ? `, возврат ${refundedCredits.toFixed(1)} Кр` : '';
      next.log.push(
        `Рейс отменён: возвращено ${returnedAmount.toFixed(1)} ед. ${target.resource}${refundNote}`
      );
      next.log = next.log.slice(-10);
      return next;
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
          advanceNeutralWorldTurn(next);
          // Recompute live city regions before neutral forces make decisions.
          assignRegions(next);
          advanceNeutralCityArmyAI(next, {
            moveUnit: moveUnitStepToTile,
            resolveAttack: (s, atkId, defId) => {
              applyResolvedBattle(s, atkId, defId, false);
            },
          });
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
          if (isDebugLogEnabled(next)) {
            const aiWalletsBefore = captureFactionWallets(next, aiFaction);
            const aiStocksBefore = captureFactionPhysicalStocks(next, aiFaction);
            runBasicAI(next, aiFaction);
            recordActionEventIfChanged(
              next,
              aiFaction,
              'AI_TURN_ACTIONS',
              'Действия ИИ за ход (стройки/найм)',
              aiWalletsBefore,
              aiStocksBefore
            );
          } else {
            runBasicAI(next, aiFaction);
          }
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
