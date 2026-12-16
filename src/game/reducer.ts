import {
  CITY_BUILDING_DEFS,
  FACTION_COLORS,
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  MAX_HEX_LEVEL,
  MIN_CITY_POP_RECRUIT,
  PRIVATE_POOL_BUILD_COST,
  RAW_RESOURCE_META,
  ROAD_META,
  STATE_VERSION,
  TERRAIN_DEFENSE,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  TRADABLE_RESOURCE_KEYS,
  UNIT_DEFS,
  addResourceCosts,
  getHexBuildingInvestedCost,
  getHexBuildingRate,
  getMaterialBuildSpec,
  getResourceMarketPrice,
  getRoadBuildSpec,
} from './constants';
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
  reclaimTerritory,
} from './logistics';
import { generatePlanetWorld } from './planetGen';
import type {
  BuildMaterial,
  DerivedResourceType,
  GameAction,
  GameState,
  HexBuildingType,
  HexTile,
  HexUpgradeLevel,
  PlanetConfig,
  RawResourceType,
  RoadTier,
  Unit,
  UnitType,
} from './types';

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
    stockpiles: players.map(() => createStarterStockpile()),
    privateStockpiles: players.map(() => createEmptyPrivateStockpile()),
    autoProcurePrivate: players.map(() => true),
    autoTradeRules: players.map(() => ({})),
    research: players.map(() => []),
    log: ['Настройте параметры планеты и нажмите «Начать колонизацию».'],
    winner: null,
  };
}

export function startGameState(state: GameState): GameState {
  const world = generatePlanetWorld(state.config);
  const units: Unit[] = [];
  let nextUnitId = 1;

  for (let i = 0; i < state.config.players; i++) {
    const cap = world.capitals[i];
    const adj = getNeighbors(cap[0], cap[1], world.width, world.height);
    const add = (type: UnitType, x: number, y: number) => {
      units.push({
        id: nextUnitId++,
        type,
        x,
        y,
        owner: i,
        hp: 10,
        mv: i === 0 ? UNIT_DEFS[type].mv : 0,
        attacked: false,
      });
    };
    add('inf', cap[0], cap[1]);
    if (adj[0]) add('eng', adj[0][0], adj[0][1]);
    if (adj[1]) add('art', adj[1][0], adj[1][1]);
  }

  const next: GameState = {
    ...state,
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
    stockpiles: state.players.map(() => createStarterStockpile()),
    privateStockpiles: state.players.map(() => createEmptyPrivateStockpile()),
    autoProcurePrivate: state.players.map(() => true),
    autoTradeRules: state.players.map(() => ({})),
    research: state.players.map(() => []),
    log: [
      `Высадка на планете ${planetName(state.config.seed)} завершена. Разбирайте руины, развивайте городские службы и осваивайте речные долины.`,
    ],
    winner: null,
  };
  reclaimTerritory(next);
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
    if (t.owner === viewerFaction || sources.some((s) => hexDistance(s.x, s.y, t.x, t.y) <= s.r)) {
      vis.add(hexKey(t.x, t.y));
    }
  }
  return vis;
}

export function computeUnitReach(state: GameState, unit: Unit): Map<string, number> {
  const occ = new Set(state.units.map((u) => hexKey(u.x, u.y)));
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
      if ((unit.type === 'tank' || unit.type === 'mech') && toTile.terrain === 4) continue;

      let stepCost = TERRAIN_MOVE_COST[toTile.terrain];
      const linkRoad = Math.min(fromTile.road, toTile.road) as RoadTier;
      if (linkRoad >= 2) stepCost = 0.5;
      else if (linkRoad === 1) stepCost = Math.min(stepCost, 1);

      const rem = mv - stepCost;
      if (rem < 0 && mv !== unit.mv) continue;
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
  visible: Set<string>
): Set<number> {
  if (unit.attacked) return new Set();
  const range = UNIT_DEFS[unit.type].range;
  const targets = new Set<number>();
  for (const other of state.units) {
    if (
      other.owner !== unit.owner &&
      visible.has(hexKey(other.x, other.y)) &&
      hexDistance(unit.x, unit.y, other.x, other.y) <= range
    ) {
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
    hexDistance(x, y, c.x, c.y) < hexDistance(x, y, best.x, best.y) ? c : best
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

function runBasicAI(state: GameState, faction: number): void {
  const sp = state.stockpiles[faction];
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return;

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

  const myUnits = state.units.filter((u) => u.owner === faction);
  const cap = ownedCities[0];
  if (
    myUnits.length < 4 &&
    cap.pop >= MIN_CITY_POP_RECRUIT &&
    cap.builtUnitTurn !== state.turn &&
    canAffordCost(sp, UNIT_DEFS.inf.cost)
  ) {
    const occ = new Set(state.units.map((u) => hexKey(u.x, u.y)));
    const spot = [[cap.x, cap.y], ...getNeighbors(cap.x, cap.y, state.width, state.height)].find(
      ([sx, sy]) =>
        TERRAIN_MOVE_COST[state.tiles[sy * state.width + sx].terrain] < 9 && !occ.has(hexKey(sx, sy))
    );
    if (spot) {
      deductCost(sp, UNIT_DEFS.inf.cost);
      cap.pop = Math.max(500, cap.pop - UNIT_DEFS.inf.popCost);
      cap.builtUnitTurn = state.turn;
      state.units.push({
        id: state.nextUnitId++,
        type: 'inf',
        x: spot[0],
        y: spot[1],
        owner: faction,
        hp: 10,
        mv: 0,
        attacked: false,
      });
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
    case 'RECRUIT_UNIT': {
      const next = structuredClone(state);
      const faction = next.currentFaction;
      const city = next.cities.find((c) => c.id === action.cityId);
      const uDef = UNIT_DEFS[action.unitType];
      if (
        !city ||
        city.owner !== faction ||
        city.builtUnitTurn === next.turn ||
        city.pop < MIN_CITY_POP_RECRUIT
      ) {
        return state;
      }
      const recruitCheck = resolveCostWithProcurement(
        next.stockpiles[faction],
        getPrivateStockpile(next, faction),
        uDef.cost,
        isAutoProcureEnabled(next, faction)
      );
      if (!recruitCheck.affordable) return state;
      const occ = new Set(next.units.map((u) => hexKey(u.x, u.y)));
      const spot = [
        [city.x, city.y],
        ...getNeighbors(city.x, city.y, next.width, next.height),
      ].find(
        ([sx, sy]) =>
          TERRAIN_MOVE_COST[next.tiles[sy * next.width + sx].terrain] < 9 && !occ.has(hexKey(sx, sy))
      );
      if (!spot) {
        next.log.push('Нет свободной клетки около города для формирования юнита');
        next.log = next.log.slice(-10);
        return next;
      }
      const proc = applyProcurementCost(next, faction, uDef.cost, city.x, city.y, city.id);
      if (!proc) return state;
      city.pop = Math.max(500, city.pop - uDef.popCost);
      city.builtUnitTurn = next.turn;
      next.units.push({
        id: next.nextUnitId++,
        type: action.unitType,
        x: spot[0],
        y: spot[1],
        owner: faction,
        hp: 10,
        mv: 0,
        attacked: false,
      });
      next.log.push(`${city.name}: сформирован отряд «${uDef.name}» (−${uDef.popCost} чел.)`);
      next.log = next.log.slice(-10);
      return next;
    }
    case 'MOVE_UNIT': {
      const next = structuredClone(state);
      const unit = next.units.find((u) => u.id === action.unitId);
      if (!unit || unit.owner !== next.currentFaction) return state;
      unit.x = action.x;
      unit.y = action.y;
      unit.mv = action.remainingMv;
      const tile = next.tiles[action.y * next.width + action.x];
      if (tile.owner !== unit.owner) {
        for (const b of tile.buildings) b.demolishPending = false;
      }
      tile.owner = unit.owner;
      const city = next.cities.find((c) => c.x === action.x && c.y === action.y);
      if (city && city.owner !== unit.owner && unit.type !== 'art' && unit.type !== 'atomic') {
        city.owner = unit.owner;
        city.pendingDemolishes = {};
        city.pop = Math.max(500, Math.round(city.pop * 0.85));
        tile.road = Math.max(1, tile.road) as RoadTier;
        next.log.push(`${next.players[unit.owner].name} захватил город ${city.name}!`);
      }
      reclaimTerritory(next);
      const alive = next.players.map((_, i) => i).filter((i) => isFactionAlive(next, i));
      if (alive.length === 1) next.winner = alive[0];
      next.log = next.log.slice(-10);
      return next;
    }
    case 'ATTACK_UNIT': {
      const next = structuredClone(state);
      const atk = next.units.find((u) => u.id === action.attackerId);
      const def = next.units.find((u) => u.id === action.defenderId);
      if (!atk || !def || atk.owner !== next.currentFaction || atk.attacked) return state;
      const atkSup = computeFactionLogistics(next, atk.owner).hexes[hexKey(atk.x, atk.y)]?.inSupply ?? false;
      const defSup = computeFactionLogistics(next, def.owner).hexes[hexKey(def.x, def.y)]?.inSupply ?? false;
      const defTile = next.tiles[def.y * next.width + def.x];
      const defCity = next.cities.some((c) => c.x === def.x && c.y === def.y);
      const outpostBonus = defTile.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0)
        ? 1.25
        : 1;

      const A = UNIT_DEFS[atk.type].atk * (atk.hp / 10) * (atkSup ? 1 : 0.55);
      const F =
        UNIT_DEFS[def.type].def *
        (def.hp / 10) *
        TERRAIN_DEFENSE[defTile.terrain] *
        (defCity ? 1.3 : 1) *
        outpostBonus *
        (defSup ? 1 : 0.55);

      const dmgToDef = Math.max(1, Math.round((10 * A) / (A + F)));
      const dmgToAtk =
        hexDistance(atk.x, atk.y, def.x, def.y) <= UNIT_DEFS[def.type].range
          ? Math.round((6 * F) / (A + F))
          : 0;

      def.hp -= dmgToDef;
      atk.hp -= dmgToAtk;
      atk.mv = 0;
      atk.attacked = true;

      next.log.push(
        `${UNIT_DEFS[atk.type].name} → ${UNIT_DEFS[def.type].name}: урон −${dmgToDef} / ответ −${dmgToAtk}`
      );
      next.units = next.units.filter((u) => u.hp > 0);
      next.log = next.log.slice(-10);
      return next;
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
      const supLogi = computeFactionLogistics(next, finishedFaction);
      for (const u of next.units) {
        if (u.owner === finishedFaction && !supLogi.hexes[hexKey(u.x, u.y)]?.inSupply) {
          u.hp = Math.max(1, u.hp - 1);
        }
      }

      let guard = 0;
      do {
        next.currentFaction = (next.currentFaction + 1) % next.players.length;
        if (next.currentFaction === 0) next.turn++;
        guard++;
      } while (!isFactionAlive(next, next.currentFaction) && guard < 10);

      const active = next.currentFaction;
      advanceConstructionTurn(next, active);
      applyEconomyTurn(next, active);
      for (const u of next.units) {
        if (u.owner === active) {
          u.mv = UNIT_DEFS[u.type].mv;
          u.attacked = false;
          if (next.cities.some((c) => c.x === u.x && c.y === u.y && c.owner === active)) {
            u.hp = Math.min(10, u.hp + 2);
          }
        }
      }

      if (!godMode && next.players[active]?.isAI && next.winner === null) {
        let safety = 0;
        while (next.players[next.currentFaction]?.isAI && next.winner === null && safety++ < 6) {
          runBasicAI(next, next.currentFaction);
          let g2 = 0;
          do {
            next.currentFaction = (next.currentFaction + 1) % next.players.length;
            if (next.currentFaction === 0) next.turn++;
            g2++;
          } while (!isFactionAlive(next, next.currentFaction) && g2 < 10);

          const cur = next.currentFaction;
          advanceConstructionTurn(next, cur);
          applyEconomyTurn(next, cur);
          for (const u of next.units) {
            if (u.owner === cur) {
              u.mv = UNIT_DEFS[u.type].mv;
              u.attacked = false;
              if (next.cities.some((c) => c.x === u.x && c.y === u.y && c.owner === cur)) {
                u.hp = Math.min(10, u.hp + 2);
              }
            }
          }
        }
      }

      return next;
    }
    default:
      return state;
  }
}
