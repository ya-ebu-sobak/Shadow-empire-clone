import {
  CITY_LOGISTICS_STORAGE_CAP,
  CRITICAL_RESOURCES,
  DEPOT_STORAGE_CAP,
  DERIVED_RESOURCE_LIST,
  HEX_BUILDING_DEFS,
  PHYSICAL_DERIVED_LIST,
  PHYSICAL_RESOURCE_KEYS,
  RAW_RESOURCE_LIST,
  ROAD_META,
  TERRAIN_MOVE_COST,
  WAREHOUSE_BASE_PRIVATE_CAP,
  WAREHOUSE_BASE_PUBLIC_CAP,
  WAREHOUSE_BUILDING_CAP,
  WAREHOUSE_CAPITAL_BONUS,
  addStockpilePhysicalValue,
  ensureCityMarketPrices,
  getCityBuildingRate,
  getCityPhysicalMarketPrice,
  getHexBuildingRate,
  getHexLevelOutputMult,
  getPhysicalResourceCategory,
  getPhysicalResourceShort,
  getResourceMarketPrice,
  getRoadBuildSpec,
  getStockpileMaxPhysicalEntry,
  getStockpilePhysicalValue,
  isRaiderOwner,
  makeEmptyStockpile,
  multiplyResourceCost,
} from './constants';
import { getPopulationForSize, getUnitModel } from './design';
import { getNeighbors, getRoadEdgeTier, hexDistance, hexKey, riverEdgeKey } from './hexMath';
import type {
  BuildMaterial,
  CargoShipment,
  City,
  GameState,
  HexConstructionProject,
  HexLogisticsInfo,
  HexTile,
  LogisticsEdgeInfo,
  LogisticsSnapshot,
  OrderPriority,
  PhysicalResourceKey,
  ResourceCost,
  RoadTier,
  SupplyNodeInfo,
  Unit,
} from './types';

const ROAD_CAP: Record<RoadTier, number> = {
  0: 34,
  1: 90,
  2: 185,
  3: 360,
};

const OFFROAD_ENTRY_CAP = 44;

export function getCityPublicCapacity(state: Pick<GameState, 'tiles'>, city: City): number {
  const activeWarehouse =
    Math.max(0, (city.buildings.warehouse ?? 0) - (city.pausedBuildings?.warehouse ?? 0)) *
    getCityBuildingRate(city, 'warehouse');
  const activeLogi =
    Math.max(0, (city.buildings.city_logistics ?? 0) - (city.pausedBuildings?.city_logistics ?? 0)) *
    getCityBuildingRate(city, 'city_logistics');

  let depotBonus = 0;
  for (const t of state.tiles) {
    if (t.owner !== city.owner || t.regionCityId !== city.id) continue;
    for (const b of t.buildings) {
      if (b.type === 'depot' && !b.paused) {
        depotBonus += DEPOT_STORAGE_CAP * b.level;
      }
    }
  }

  return Math.round(
    WAREHOUSE_BASE_PUBLIC_CAP +
      (city.isCapital ? WAREHOUSE_CAPITAL_BONUS : 0) +
      activeWarehouse * WAREHOUSE_BUILDING_CAP +
      activeLogi * CITY_LOGISTICS_STORAGE_CAP +
      depotBonus
  );
}

export function getCityPrivateCapacity(city: City): number {
  const privCount = city.privateEco?.privateBuildingsCount ?? 0;
  return Math.round(
    WAREHOUSE_BASE_PRIVATE_CAP +
      (city.pop / 1000) * 150 +
      city.civTier * 1000 +
      (city.buildings.housing ?? 0) * 500 +
      privCount * 400
  );
}

export function ensureCityStocks(city: City): void {
  if (!city.publicStock) city.publicStock = makeEmptyStockpile();
  if (!city.privateStock) city.privateStock = makeEmptyStockpile();
  if (!city.overflowMode) city.overflowMode = 'block';
  if (!city.autoOrderConfig) {
    city.autoOrderConfig = { enabled: true, criticalTurns: 3, normalTurns: 2 };
  }
  if (!city.avgConsumption) city.avgConsumption = {};
  if (city.buildings.warehouse === undefined) city.buildings.warehouse = 0;
  ensureCityMarketPrices(city);
}

export function syncFactionStockpilesFromCities(state: GameState, faction?: number): void {
  const startF = faction !== undefined ? faction : 0;
  const endF = faction !== undefined ? faction + 1 : state.players.length;
  for (let f = startF; f < endF; f++) {
    if (f < 0 || f >= state.players.length) continue;
    const credits = state.stockpiles[f]?.derived?.credits ?? 0;
    const pubSum = makeEmptyStockpile();
    pubSum.derived.credits = credits;
    const privSum = makeEmptyStockpile();

    for (const c of state.cities) {
      if (c.owner !== f) continue;
      ensureCityStocks(c);
      c.publicCapacity = getCityPublicCapacity(state, c);
      c.privateCapacity = getCityPrivateCapacity(c);
      for (const r of RAW_RESOURCE_LIST) {
        pubSum.raw[r] += c.publicStock.raw[r] ?? 0;
        privSum.raw[r] += c.privateStock.raw[r] ?? 0;
      }
      for (const d of PHYSICAL_DERIVED_LIST) {
        pubSum.derived[d] += c.publicStock.derived[d] ?? 0;
        privSum.derived[d] += c.privateStock.derived[d] ?? 0;
      }
    }

    for (const r of RAW_RESOURCE_LIST) {
      pubSum.raw[r] = Number(pubSum.raw[r].toFixed(2));
      privSum.raw[r] = Number(privSum.raw[r].toFixed(2));
    }
    for (const d of DERIVED_RESOURCE_LIST) {
      pubSum.derived[d] = Number(pubSum.derived[d].toFixed(2));
      privSum.derived[d] = Number(privSum.derived[d].toFixed(2));
    }

    state.stockpiles[f] = pubSum;
    state.privateStockpiles[f] = privSum;
  }
}

export interface WarehouseDepositResult {
  added: number;
  blocked: number;
  sold: number;
  revenue: number;
}

export function addResourceToCityWarehouse(
  state: GameState,
  city: City,
  sector: 'public' | 'private',
  resource: PhysicalResourceKey,
  amount: number,
  allowOverflowSell = true
): WarehouseDepositResult {
  if (amount <= 0) return { added: 0, blocked: 0, sold: 0, revenue: 0 };
  ensureCityStocks(city);
  const stock = sector === 'public' ? city.publicStock : city.privateStock;
  const cap =
    sector === 'public' ? getCityPublicCapacity(state, city) : getCityPrivateCapacity(city);
  const used = getStockpilePhysicalValue(stock, resource);
  const free = Math.max(0, cap - used);
  const accepted = Math.min(amount, free);
  if (accepted > 0) {
    addStockpilePhysicalValue(stock, resource, accepted);
  }

  let excess = Math.max(0, amount - accepted);
  let sold = 0;
  let revenue = 0;
  if (excess > 0.01 && allowOverflowSell && city.overflowMode === 'sell') {
    const unitPrice = getCityPhysicalMarketPrice(city, resource) * 0.75;
    if (sector === 'public' && city.owner >= 0) {
      // Regional private pool buys discounted state surplus (conservation of money: regionalPool -> state treasury)
      const buyerBudget = Math.max(0, city.privateEco.regionalPool);
      const maxUnits = unitPrice > 0 ? Math.min(excess, buyerBudget / unitPrice) : 0;
      if (maxUnits > 0.01) {
        const pay = Number((maxUnits * unitPrice).toFixed(2));
        city.privateEco.regionalPool = Number((city.privateEco.regionalPool - pay).toFixed(2));
        if (state.stockpiles[city.owner]) {
          state.stockpiles[city.owner].derived.credits = Number(
            (state.stockpiles[city.owner].derived.credits + pay).toFixed(2)
          );
        }
        sold = Number(maxUnits.toFixed(2));
        revenue = pay;
        excess = Math.max(0, excess - sold);
      }
    } else if (sector === 'private') {
      // Citizens buy discounted private clearance surplus (conservation of money: citizenCredits -> regionalPool)
      const buyerBudget = Math.max(0, city.privateEco.citizenCredits);
      const maxUnits = unitPrice > 0 ? Math.min(excess, buyerBudget / unitPrice) : 0;
      if (maxUnits > 0.01) {
        const pay = Number((maxUnits * unitPrice).toFixed(2));
        city.privateEco.citizenCredits = Number((city.privateEco.citizenCredits - pay).toFixed(2));
        city.privateEco.regionalPool = Number((city.privateEco.regionalPool + pay).toFixed(2));
        sold = Number(maxUnits.toFixed(2));
        revenue = pay;
        excess = Math.max(0, excess - sold);
      }
    }
  }

  return {
    added: Number(accepted.toFixed(2)),
    blocked: Number(excess.toFixed(2)),
    sold: Number(sold.toFixed(2)),
    revenue: Number(revenue.toFixed(2)),
  };
}

export function getEdgeSpeedStepCost(
  from: HexTile,
  to: HexTile,
  roadEdges?: Record<string, RoadTier>
): number {
  const linkTier = getRoadEdgeTier(roadEdges, from.x, from.y, to.x, to.y);
  if (linkTier === 3) return 0.25;
  if (linkTier === 2) return 0.4;
  if (linkTier === 1) return 0.7;
  return to.terrain === 4 ? 1.8 : to.terrain === 2 || to.terrain === 3 ? 1.45 : 1.25;
}

export function canHexPassLogistics(
  state: Pick<GameState, 'units' | 'cities'>,
  tile: HexTile,
  faction: number
): boolean {
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) return false;
  const hasEnemyUnit = state.units.some(
    (u) => u.carriedBy === null && u.owner !== faction && u.x === tile.x && u.y === tile.y
  );
  if (hasEnemyUnit) return false;
  if (tile.owner === faction) return true;
  if (tile.owner !== -1 && tile.owner !== faction) {
    return state.units.some(
      (u) => u.carriedBy === null && u.owner === faction && u.x === tile.x && u.y === tile.y
    );
  }
  return false;
}

export interface LogisticsRouteResult {
  route: [number, number][];
  turns: number;
  travelTime: number;
  minRoadTier: RoadTier;
  bottleneckPenalty: number;
}

export function findLogisticsRoute(
  state: Pick<GameState, 'width' | 'height' | 'tiles' | 'units' | 'cities' | 'roadEdges'>,
  from: [number, number],
  to: [number, number],
  faction: number
): LogisticsRouteResult | null {
  const { width, height, tiles } = state;
  const startKey = hexKey(from[0], from[1]);
  const endKey = hexKey(to[0], to[1]);
  if (startKey === endKey) {
    return {
      route: [from],
      turns: 0,
      travelTime: 0,
      minRoadTier: tiles[from[1] * width + from[0]]?.road ?? 0,
      bottleneckPenalty: 1,
    };
  }

  const startTile = tiles[from[1] * width + from[0]];
  const endTile = tiles[to[1] * width + to[0]];
  if (!startTile || !endTile) return null;
  if (!canHexPassLogistics(state, startTile, faction) || !canHexPassLogistics(state, endTile, faction)) {
    return null;
  }

  const distMap = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number, number][] = [[from[0], from[1], 0]];

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const ck = hexKey(cx, cy);
    if (ck === endKey) break;
    if ((distMap.get(ck) ?? Infinity) < cost - 1e-6) continue;
    const fromTile = tiles[cy * width + cx];

    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nt = tiles[ny * width + nx];
      if (!nt || !canHexPassLogistics(state, nt, faction)) continue;
      const stepCost = getEdgeSpeedStepCost(fromTile, nt, state.roadEdges);
      const nk = hexKey(nx, ny);
      const nextCost = cost + stepCost;
      if (nextCost < (distMap.get(nk) ?? Infinity) - 1e-6) {
        distMap.set(nk, nextCost);
        prev.set(nk, [cx, cy]);
        queue.push([nx, ny, nextCost]);
      }
    }
  }

  if (!prev.has(endKey)) return null;
  const route: [number, number][] = [];
  let cur: [number, number] | null = to;
  while (cur) {
    route.push(cur);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }
  route.reverse();

  let minRoadTier: RoadTier = 3;
  let totalTravelTime = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const a = tiles[route[i][1] * width + route[i][0]];
    const b = tiles[route[i + 1][1] * width + route[i + 1][0]];
    const linkTier = getRoadEdgeTier(state.roadEdges, a.x, a.y, b.x, b.y);
    if (linkTier < minRoadTier) minRoadTier = linkTier;
    totalTravelTime += getEdgeSpeedStepCost(a, b, state.roadEdges);
  }

  // City logistics & truck stations speed up dispatch/unloading up to 15%
  const startCity = state.cities.find((c) => c.x === from[0] && c.y === from[1] && c.owner === faction);
  const endCity = state.cities.find((c) => c.x === to[0] && c.y === to[1] && c.owner === faction);
  const logiLevels =
    (startCity?.buildings.city_logistics ?? 0) + (endCity?.buildings.city_logistics ?? 0);
  const speedMult = Math.max(0.8, 1 - Math.min(0.2, logiLevels * 0.05));
  const adjustedTime = Number((totalTravelTime * speedMult).toFixed(2));
  const turns = Math.max(1, Math.ceil(adjustedTime));

  return {
    route,
    turns,
    travelTime: adjustedTime,
    minRoadTier,
    bottleneckPenalty: 1,
  };
}

export function getShipmentPriority(resource: PhysicalResourceKey): OrderPriority {
  return CRITICAL_RESOURCES.has(resource) ? 'critical' : 'normal';
}

export function getShipmentCapacityWeight(shipment: Pick<CargoShipment, 'amount'>): number {
  return Math.max(2, Math.round(shipment.amount * 0.35));
}

export function recordCityMarketTrade(
  city: City,
  resource: PhysicalResourceKey,
  sector: 'public' | 'private',
  direction: 'buy' | 'sell',
  amount: number,
  credits: number
): void {
  if (amount <= 0 && credits <= 0) return;
  ensureCityMarketPrices(city);
  if (!city.marketStats) city.marketStats = {};
  const base = getResourceMarketPrice(getPhysicalResourceCategory(resource), resource);
  const price = getCityPhysicalMarketPrice(city, resource);
  const existing = city.marketStats[resource] ?? {
    price,
    prevPrice: price,
    basePrice: base,
    localProd: 0,
    localCons: 0,
    localStock: 0,
    pressure: 'balanced' as const,
    publicBought: 0,
    publicSold: 0,
    publicCredits: 0,
    privateBought: 0,
    privateSold: 0,
    privateCredits: 0,
  };
  if (sector === 'public') {
    if (direction === 'buy') existing.publicBought = Number((existing.publicBought + amount).toFixed(2));
    else existing.publicSold = Number((existing.publicSold + amount).toFixed(2));
    existing.publicCredits = Number((existing.publicCredits + credits).toFixed(2));
  } else {
    if (direction === 'buy') existing.privateBought = Number((existing.privateBought + amount).toFixed(2));
    else existing.privateSold = Number((existing.privateSold + amount).toFixed(2));
    existing.privateCredits = Number((existing.privateCredits + credits).toFixed(2));
  }
  city.marketStats[resource] = existing;
}

export function refundAndCancelCargoShipment(
  state: GameState,
  shipment: CargoShipment,
  fallbackCity?: City
): { refundedCredits: number; returnedAmount: number } {
  const sourceCity =
    state.cities.find((c) => c.id === shipment.sourceCityId) ??
    fallbackCity ??
    state.cities.find((c) => c.id === shipment.targetCityId && c.owner === shipment.faction);
  const targetCity = state.cities.find((c) => c.id === shipment.targetCityId);
  const srcSector = shipment.sourceSector ?? shipment.sector;

  let returnedAmount = 0;
  if (sourceCity) {
    const dep = addResourceToCityWarehouse(
      state,
      sourceCity,
      srcSector,
      shipment.resource,
      shipment.amount,
      true
    );
    returnedAmount = Number((dep.added + dep.sold).toFixed(2));
  }

  const prepaid =
    shipment.prepaidCredits ??
    (shipment.unitPriceCredits !== undefined && shipment.unitPriceCredits > 0
      ? Number((shipment.amount * shipment.unitPriceCredits).toFixed(2))
      : 0);

  let refundedCredits = 0;
  if (prepaid > 0.01 && sourceCity) {
    const isPrivateInterCity =
      shipment.sector === 'private' && srcSector === 'private' && shipment.sourceCityId !== shipment.targetCityId;
    const isPublicB2G = shipment.sector === 'public' && srcSector === 'private';

    if (isPrivateInterCity && targetCity) {
      const sellerAvail = Math.max(0, sourceCity.privateEco.regionalPool);
      refundedCredits = Number(Math.min(prepaid, sellerAvail).toFixed(2));
      if (refundedCredits > 0.01) {
        sourceCity.privateEco.regionalPool = Number(
          (sourceCity.privateEco.regionalPool - refundedCredits).toFixed(2)
        );
        targetCity.privateEco.regionalPool = Number(
          (targetCity.privateEco.regionalPool + refundedCredits).toFixed(2)
        );
      }
    } else if (isPublicB2G && state.stockpiles[shipment.faction]) {
      const sellerAvail = Math.max(0, sourceCity.privateEco.regionalPool);
      refundedCredits = Number(Math.min(prepaid, sellerAvail).toFixed(2));
      if (refundedCredits > 0.01) {
        sourceCity.privateEco.regionalPool = Number(
          (sourceCity.privateEco.regionalPool - refundedCredits).toFixed(2)
        );
        state.stockpiles[shipment.faction].derived.credits = Number(
          (state.stockpiles[shipment.faction].derived.credits + refundedCredits).toFixed(2)
        );
      }
    }
  }

  return { refundedCredits, returnedAmount };
}

export function dispatchCargoShipment(
  state: GameState,
  params: {
    faction: number;
    sector: 'public' | 'private';
    sourceSector?: 'public' | 'private';
    purpose: 'city_order' | 'construction' | 'military';
    sourceCity: City;
    targetCityId: string;
    targetX: number;
    targetY: number;
    targetProjectId?: string;
    resource: PhysicalResourceKey;
    amount: number;
    routeInfo: LogisticsRouteResult;
    unitPriceCredits?: number;
    prepaidCredits?: number;
  }
): CargoShipment | null {
  const {
    faction,
    sector,
    sourceSector,
    purpose,
    sourceCity,
    targetCityId,
    targetX,
    targetY,
    targetProjectId,
    resource,
    amount,
    routeInfo,
    unitPriceCredits,
    prepaidCredits,
  } = params;
  if (amount <= 0.01) return null;
  ensureCityStocks(sourceCity);
  const srcSec = sourceSector ?? sector;
  const stock = srcSec === 'public' ? sourceCity.publicStock : sourceCity.privateStock;
  const avail = getStockpilePhysicalValue(stock, resource);
  const sendAmt = Math.min(avail, Number(amount.toFixed(2)));
  if (sendAmt <= 0.01) return null;

  addStockpilePhysicalValue(stock, resource, -sendAmt);
  if (!state.cargoShipments) state.cargoShipments = [];
  const nextId = state.nextShipmentId ?? 1;
  state.nextShipmentId = nextId + 1;

  const shipment: CargoShipment = {
    id: `shp-${nextId}`,
    faction,
    sector,
    sourceSector: srcSec,
    purpose,
    sourceCityId: sourceCity.id,
    targetCityId,
    targetX,
    targetY,
    targetProjectId,
    category: getPhysicalResourceCategory(resource),
    resource,
    amount: sendAmt,
    route: routeInfo.route,
    stepIndex: 0,
    hexProgress: 0,
    turnsRemaining: routeInfo.turns,
    totalTurns: routeInfo.turns,
    priority: getShipmentPriority(resource),
    stalled: false,
    unitPriceCredits,
    prepaidCredits,
  };
  state.cargoShipments.push(shipment);
  return shipment;
}

function stepNextFlow(
  flow: number,
  from: HexTile,
  to: HexTile,
  roadEdges?: Record<string, RoadTier>
): number {
  if (TERRAIN_MOVE_COST[to.terrain] > 9) return 0;
  const linkTier = getRoadEdgeTier(roadEdges, from.x, from.y, to.x, to.y);
  if (linkTier >= 1) {
    const mountDrag = to.terrain === 4 ? 4 : 0;
    return flow - (ROAD_META[linkTier].baseDecay + mountDrag);
  }
  const terrainDrag =
    to.terrain === 4 ? 8 : to.terrain === 2 || to.terrain === 3 ? 4 : 0;
  return Math.min(flow, OFFROAD_ENTRY_CAP) - (ROAD_META[0].baseDecay + terrainDrag);
}

export function computeFactionLogistics(
  state: GameState,
  faction: number
): LogisticsSnapshot {
  if (faction < 0) {
    return {
      hexes: {},
      edges: {},
      supplyNodes: [],
      unreachableCities: [],
      bottleneckHexes: [],
      cutHexes: [],
      totalGenerated: 0,
      totalUsed: 0,
      pubGenerated: 0,
      privGenerated: 0,
      pubUsed: 0,
      privUsed: 0,
      pubBoughtPriv: 0,
      privBoughtPub: 0,
      pubRatio: 1,
      privRatio: 1,
      autoProcureLogistics: true,
      bottleneckCount: 0,
      disconnectedCount: 0,
    };
  }
  const { width, height, tiles, cities, units } = state;
  const autoProcureLogistics = state.autoProcureLogistics?.[faction] ?? true;
  const cityAt = new Map<string, (typeof cities)[number]>();
  for (const c of cities) cityAt.set(hexKey(c.x, c.y), c);

  // 1. Collect all LIS sources (Cities, Truck Stations, Depots)
  interface Hub {
    x: number;
    y: number;
    power: number;
    ownership: 'public' | 'private';
  }
  const hubs: Hub[] = [];
  let pubGenerated = 0;
  let privGenerated = 0;

  for (const c of cities) {
    if (c.owner !== faction) continue;
    const activeLogistics =
      Math.max(0, c.buildings.city_logistics - (c.pausedBuildings?.city_logistics ?? 0)) *
      getCityBuildingRate(c, 'city_logistics');
    const power = Math.round(activeLogistics * 65);
    if (power > 0) {
      hubs.push({ x: c.x, y: c.y, power, ownership: 'public' });
      pubGenerated += power;
    }
  }

  for (const t of tiles) {
    if (t.owner !== faction) continue;
    for (const b of t.buildings) {
      const rate = getHexBuildingRate(b);
      if (rate <= 0) continue;
      const def = HEX_BUILDING_DEFS[b.type];
      if (def.lisGen) {
        const power = Math.round(def.lisGen * getHexLevelOutputMult(b.level) * rate);
        if (power > 0) {
          hubs.push({ x: t.x, y: t.y, power, ownership: b.ownership });
          if (b.ownership === 'private') privGenerated += power;
          else pubGenerated += power;
        }
      }
    }
  }
  const totalGenerated = pubGenerated + privGenerated;

  // Propagate each hub's LIS contribution and sum onto tiles, clamped by road cap
  const rawAvailable = new Float64Array(width * height);
  const bestHubDist = new Int16Array(width * height).fill(999);
  const bestParent = new Int32Array(width * height).fill(-1);
  const bestSingleStrength = new Float64Array(width * height);

  for (const hub of hubs) {
    const startIdx = hub.y * width + hub.x;
    const distMap = new Float64Array(width * height);
    const hopMap = new Int16Array(width * height).fill(999);
    distMap[startIdx] = hub.power;
    hopMap[startIdx] = 0;

    const queue: [number, number, number][] = [[hub.x, hub.y, hub.power]];
    while (queue.length > 0) {
      queue.sort((a, b) => b[2] - a[2]);
      const [cx, cy, flow] = queue.shift()!;
      const cIdx = cy * width + cx;
      if (flow < distMap[cIdx] - 0.001) continue;

      const fromTile = tiles[cIdx];
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nIdx = ny * width + nx;
        const toTile = tiles[nIdx];
        if (!canHexPassLogistics(state, toTile, faction)) continue;
        const nextFlow = stepNextFlow(flow, fromTile, toTile, state.roadEdges);
        if (nextFlow <= 1) continue;
        if (nextFlow > distMap[nIdx]) {
          distMap[nIdx] = nextFlow;
          hopMap[nIdx] = hopMap[cIdx] + 1;
          queue.push([nx, ny, nextFlow]);
          if (nextFlow > bestSingleStrength[nIdx]) {
            bestSingleStrength[nIdx] = nextFlow;
            bestParent[nIdx] = cIdx;
          }
          if (hopMap[nIdx] < bestHubDist[nIdx]) {
            bestHubDist[nIdx] = hopMap[nIdx];
          }
        }
      }
    }

    for (let i = 0; i < tiles.length; i++) {
      if (distMap[i] > 0) {
        rawAvailable[i] += distMap[i];
      }
    }
    bestHubDist[startIdx] = 0;
  }

  // Clamp each tile by its Road Tier throughput cap (cities cap at 420)
  const availableLis = new Float64Array(width * height);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const isCity = cityAt.has(hexKey(t.x, t.y));
    const cap = isCity ? 420 : ROAD_CAP[t.road];
    availableLis[i] = Math.min(cap, Math.round(rawAvailable[i]));
  }

  // 1.5 Network reachability from owned Cities (check disconnected cities & forward supply nodes)
  const ownedCities = cities.filter((c) => c.owner === faction);
  const capital = ownedCities.find((c) => c.isCapital) ?? ownedCities[0];
  const storageDelivery = new Float64Array(width * height);
  const connectedToCapital = new Set<string>();
  const connectedToAnyCity = new Set<string>();

  for (const c of ownedCities) {
    const ck = hexKey(c.x, c.y);
    connectedToAnyCity.add(ck);
  }
  // BFS from all owned cities across passable friendly hexes
  {
    const q: [number, number][] = ownedCities.map((c) => [c.x, c.y]);
    while (q.length > 0) {
      const [cx, cy] = q.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nk = hexKey(nx, ny);
        if (connectedToAnyCity.has(nk)) continue;
        const nt = tiles[ny * width + nx];
        if (nt && canHexPassLogistics(state, nt, faction)) {
          connectedToAnyCity.add(nk);
          q.push([nx, ny]);
        }
      }
    }
  }

  if (capital) {
    const capIdx = capital.y * width + capital.x;
    const capPower = 110 + capital.buildings.city_logistics * 65;
    storageDelivery[capIdx] = capPower;
    connectedToCapital.add(hexKey(capital.x, capital.y));
    const relayedHubs = new Set<number>([capIdx]);
    const sq: [number, number, number][] = [[capital.x, capital.y, capPower]];

    while (sq.length > 0) {
      sq.sort((a, b) => b[2] - a[2]);
      const [cx, cy, flow] = sq.shift()!;
      const cIdx = cy * width + cx;
      if (flow < storageDelivery[cIdx] - 0.001) continue;

      const fromTile = tiles[cIdx];
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const nIdx = ny * width + nx;
        const toTile = tiles[nIdx];
        if (!canHexPassLogistics(state, toTile, faction)) continue;
        connectedToCapital.add(hexKey(nx, ny));
        let nextFlow = stepNextFlow(flow, fromTile, toTile, state.roadEdges);
        if (nextFlow <= 1) continue;

        if (!relayedHubs.has(nIdx) && toTile.owner === faction) {
          const nCity = cityAt.get(hexKey(nx, ny));
          if (nCity && nCity.owner === faction) {
            relayedHubs.add(nIdx);
            const activeLogistics =
              Math.max(
                0,
                nCity.buildings.city_logistics - (nCity.pausedBuildings?.city_logistics ?? 0)
              ) * getCityBuildingRate(nCity, 'city_logistics');
            nextFlow = Math.max(nextFlow, Math.round(75 + activeLogistics * 55));
          } else {
            let maxRelay = 0;
            for (const b of toTile.buildings) {
              const rate = getHexBuildingRate(b);
              if (rate <= 0) continue;
              const bDef = HEX_BUILDING_DEFS[b.type];
              if (bDef.lisGen) {
                maxRelay = Math.max(
                  maxRelay,
                  Math.round(bDef.lisGen * getHexLevelOutputMult(b.level) * rate)
                );
              }
            }
            if (maxRelay > 0) {
              relayedHubs.add(nIdx);
              nextFlow = Math.max(nextFlow, maxRelay);
            }
          }
        }

        if (nextFlow > storageDelivery[nIdx]) {
          storageDelivery[nIdx] = nextFlow;
          sq.push([nx, ny, nextFlow]);
        }
      }
    }
  }

  const unreachableCities: string[] = [];
  if (capital) {
    for (const c of ownedCities) {
      if (c.id === capital.id) continue;
      if (!connectedToCapital.has(hexKey(c.x, c.y))) {
        unreachableCities.push(c.id);
      }
    }
  }

  // 2. Calculate local LIS demand per hex (buildings + units + active cargo shipments)
  const localDemand = new Float64Array(width * height);
  let pubLocalUsed = 0;
  let privLocalUsed = 0;
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.owner === faction) {
      for (const b of t.buildings) {
        const rate = getHexBuildingRate(b);
        if (rate <= 0) continue;
        const def = HEX_BUILDING_DEFS[b.type];
        const dem = def.lisDemand * b.level * rate;
        localDemand[i] += dem;
        if (b.ownership === 'private') privLocalUsed += dem;
        else pubLocalUsed += dem;
      }
    }
  }
  for (const u of units) {
    if (u.owner !== faction || u.carriedBy !== null) continue;
    const uIdx = u.y * width + u.x;
    const unitWeight = u.type === 'inf' || u.type === 'recon' ? 6 : 10;
    localDemand[uIdx] += unitWeight;
    pubLocalUsed += unitWeight;
  }

  // Edge load and active shipment load tracking
  const edgeLoadMap = new Map<string, { a: [number, number]; b: [number, number]; load: number; cut: boolean }>();
  const addEdgeLoad = (ax: number, ay: number, bx: number, by: number, load: number, cut = false) => {
    const ek = riverEdgeKey(ax, ay, bx, by);
    const cur = edgeLoadMap.get(ek);
    if (cur) {
      cur.load += load;
      if (cut) cur.cut = true;
    } else {
      edgeLoadMap.set(ek, { a: [ax, ay], b: [bx, by], load, cut });
    }
  };

  const shipmentHexLoad = new Float64Array(width * height);
  let pubShipmentUsed = 0;
  let privShipmentUsed = 0;
  const cutHexSet = new Set<string>();
  for (const s of state.cargoShipments ?? []) {
    if (s.faction !== faction || s.route.length === 0) continue;
    const weight = getShipmentCapacityWeight(s);
    const startIdx = Math.max(0, Math.min(s.stepIndex, s.route.length - 1));
    for (let i = startIdx; i < s.route.length; i++) {
      const [rx, ry] = s.route[i];
      const rTile = tiles[ry * width + rx];
      const blocked = !rTile || !canHexPassLogistics(state, rTile, faction);
      if (blocked || s.stalled) {
        cutHexSet.add(hexKey(rx, ry));
      }
      shipmentHexLoad[ry * width + rx] += weight;
      if (s.sector === 'private') privShipmentUsed += weight;
      else pubShipmentUsed += weight;
      if (i + 1 < s.route.length) {
        const [nx, ny] = s.route[i + 1];
        const nTile = tiles[ny * width + nx];
        const edgeCut = blocked || !nTile || !canHexPassLogistics(state, nTile, faction);
        addEdgeLoad(rx, ry, nx, ny, weight, edgeCut);
      }
    }
  }

  // 3. Accumulate downstream demand up the logistics tree + active shipments to detect road bottlenecks
  const branchDemand = new Float64Array(localDemand);
  const orderByDist = tiles
    .map((_, i) => i)
    .filter((i) => bestHubDist[i] < 999)
    .sort((a, b) => bestHubDist[b] - bestHubDist[a]);

  for (const idx of orderByDist) {
    const p = bestParent[idx];
    if (p >= 0 && p !== idx) {
      branchDemand[p] += branchDemand[idx] * 0.85;
      const ft = tiles[p];
      const tt = tiles[idx];
      if (branchDemand[idx] > 1) {
        addEdgeLoad(ft.x, ft.y, tt.x, tt.y, Math.round(branchDemand[idx] * 0.55), false);
      }
    }
  }
  for (let i = 0; i < tiles.length; i++) {
    branchDemand[i] += shipmentHexLoad[i];
  }

  // 4. Propagate top-down efficiency (used only for haul/throughput rate; never deletes extracted goods)
  const networkEff = new Float64Array(width * height).fill(0);
  const efficiencyArr = new Float64Array(width * height).fill(0);
  const topDown = [...orderByDist].reverse();
  for (const idx of topDown) {
    const avail = availableLis[idx];
    if (avail <= 0) {
      networkEff[idx] = 0;
      efficiencyArr[idx] = 0;
      continue;
    }
    const demand = Math.max(1, branchDemand[idx]);
    const localRatio = Math.min(1, avail / demand);
    const p = bestParent[idx];
    const parentEff = p >= 0 && bestHubDist[idx] > 0 ? networkEff[p] : 1;
    const netEff = Math.min(parentEff, localRatio);
    networkEff[idx] = netEff;

    const t = tiles[idx];
    const isCity = cityAt.has(hexKey(t.x, t.y));
    if (t.road === 0 && !isCity) {
      const offroadMult = Math.min(0.45, Math.max(0.08, avail / 68));
      efficiencyArr[idx] = netEff * offroadMult;
    } else {
      efficiencyArr[idx] = netEff;
    }
  }

  // 5. Collect Supply Nodes (Cities, HQs, Depots, Outposts) & Supply Zones
  const supplyNodes: SupplyNodeInfo[] = [];
  for (const c of ownedCities) {
    const extraRange = c.buildings.city_logistics >= 2 ? 1 : 0;
    supplyNodes.push({
      id: c.id,
      kind: 'city',
      x: c.x,
      y: c.y,
      name: c.name,
      connectedToNetwork: true,
      range: 4 + extraRange,
    });
  }
  for (const t of tiles) {
    if (t.owner !== faction) continue;
    const tk = hexKey(t.x, t.y);
    const connected = connectedToAnyCity.has(tk);
    for (const b of t.buildings) {
      if (getHexBuildingRate(b) <= 0) continue;
      if (b.type === 'depot') {
        supplyNodes.push({
          id: b.id,
          kind: 'depot',
          x: t.x,
          y: t.y,
          name: `Склад (${t.x},${t.y})`,
          connectedToNetwork: connected,
          range: 3 + b.level,
        });
      } else if (b.type === 'outpost') {
        supplyNodes.push({
          id: b.id,
          kind: 'outpost',
          x: t.x,
          y: t.y,
          name: `Форпост (${t.x},${t.y})`,
          connectedToNetwork: connected,
          range: 2,
        });
      }
    }
  }
  for (const u of units) {
    if (u.owner !== faction || !u.isHq || u.carriedBy !== null) continue;
    const uk = hexKey(u.x, u.y);
    const model = getUnitModel(state, u);
    supplyNodes.push({
      id: `hq-${u.id}`,
      kind: 'hq',
      x: u.x,
      y: u.y,
      name: `Штаб ${model.name}`,
      connectedToNetwork: connectedToAnyCity.has(uk),
      range: 3,
    });
  }

  // Compute nearest reachable supply node per hex
  const hexes: Record<string, HexLogisticsInfo> = {};
  const bottleneckHexes: string[] = [];
  let totalUsed = 0;
  let bottleneckCount = 0;
  let disconnectedCount = 0;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const k = hexKey(t.x, t.y);
    const avail = availableLis[i];
    const used = Math.round(branchDemand[i]);
    const loadRatio = avail > 0 ? Number((used / avail).toFixed(2)) : used > 0 ? 9.9 : 0;
    const isBottleneck = avail > 0 && used > avail && t.owner === faction;
    if (isBottleneck) {
      bottleneckCount++;
      bottleneckHexes.push(k);
    }

    if (t.owner === faction) {
      for (const b of t.buildings) {
        if (getHexBuildingRate(b) <= 0) continue;
        const def = HEX_BUILDING_DEFS[b.type];
        if (def.lisDemand > 0 && avail <= 0) {
          disconnectedCount++;
        }
      }
    }

    totalUsed += localDemand[i] + shipmentHexLoad[i];

    // Check supply zone coverage via reachable supply node
    let bestNode: SupplyNodeInfo | null = null;
    let bestDist = Infinity;
    let cutNearNode = cutHexSet.has(k);
    for (const node of supplyNodes) {
      const d = hexDistance(t.x, t.y, node.x, node.y, width);
      if (d <= node.range) {
        if (!node.connectedToNetwork) {
          cutNearNode = true;
          continue;
        }
        if (d < bestDist) {
          bestDist = d;
          bestNode = node;
        }
      }
    }
    const connectedHex = connectedToAnyCity.has(k);
    const inSupply = connectedHex && (bestNode !== null || avail >= 4);
    const supplyRouteCut =
      cutNearNode ||
      (!connectedHex &&
        (t.owner === faction ||
          units.some((u) => u.owner === faction && u.x === t.x && u.y === t.y)));

    const storCap = cityAt.has(k) ? 420 : ROAD_CAP[t.road];
    const storageDeliveryLis = Math.min(storCap, Math.round(storageDelivery[i]));

    hexes[k] = {
      availableLis: avail,
      storageDeliveryLis,
      usedLis: used,
      efficiency: Number(efficiencyArr[i].toFixed(2)),
      inSupply,
      sourceDist: bestHubDist[i],
      isBottleneck,
      loadRatio,
      supplyNodeId: bestNode?.id ?? null,
      supplyNodeKind: bestNode?.kind ?? null,
      supplyRouteCut,
    };
  }

  const edges: Record<string, LogisticsEdgeInfo> = {};
  for (const [ek, item] of edgeLoadMap.entries()) {
    const tA = tiles[item.a[1] * width + item.a[0]];
    const tB = tiles[item.b[1] * width + item.b[0]];
    const capA = availableLis[item.a[1] * width + item.a[0]];
    const capB = availableLis[item.b[1] * width + item.b[0]];
    const linkTier = getRoadEdgeTier(state.roadEdges, tA.x, tA.y, tB.x, tB.y);
    const roadCap = ROAD_CAP[linkTier];
    const capacity = Math.max(1, Math.min(roadCap, Math.max(capA, capB) || roadCap));
    const ratio = Number((item.load / capacity).toFixed(2));
    const bottleneck = ratio > 1 || (item.load > 0 && linkTier === 0 && ratio >= 0.85);
    edges[ek] = {
      a: item.a,
      b: item.b,
      load: Math.round(item.load),
      capacity: Math.round(capacity),
      ratio,
      cut: item.cut,
      bottleneck,
    };
  }

  const pubUsed = Math.round(pubLocalUsed + pubShipmentUsed);
  const privUsed = Math.round(privLocalUsed + privShipmentUsed);
  const pubSurplus = Math.max(0, pubGenerated - pubUsed);
  const pubShortfall = Math.max(0, pubUsed - pubGenerated);
  const privSurplus = Math.max(0, privGenerated - privUsed);
  const privShortfall = Math.max(0, privUsed - privGenerated);
  const privBoughtPub = Math.min(privShortfall, pubSurplus);
  const pubBoughtPriv = autoProcureLogistics ? Math.min(pubShortfall, privSurplus) : 0;
  const pubAvailable = pubGenerated + pubBoughtPriv;
  const privAvailable = privGenerated + privBoughtPub;
  const pubRatio = pubUsed > 0 ? Math.min(1, Math.max(0.15, pubAvailable / pubUsed)) : 1;
  const privRatio = privUsed > 0 ? Math.min(1, Math.max(0.15, privAvailable / privUsed)) : 1;

  return {
    hexes,
    edges,
    supplyNodes,
    unreachableCities,
    bottleneckHexes,
    cutHexes: Array.from(cutHexSet),
    totalGenerated,
    totalUsed: Math.round(totalUsed),
    pubGenerated,
    privGenerated,
    pubUsed,
    privUsed,
    pubBoughtPriv,
    privBoughtPub,
    pubRatio: Number(pubRatio.toFixed(2)),
    privRatio: Number(privRatio.toFixed(2)),
    autoProcureLogistics,
    bottleneckCount,
    disconnectedCount,
  };
}

export function advanceCargoShipments(state: GameState, faction: number): void {
  if (!state.cargoShipments || state.cargoShipments.length === 0) return;
  const logistics = computeFactionLogistics(state, faction);
  const remaining: CargoShipment[] = [];

  for (const s of state.cargoShipments) {
    if (s.faction !== faction) {
      remaining.push(s);
      continue;
    }

    // Check if remaining route is still passable
    const curPos = s.route[Math.max(0, Math.min(s.stepIndex, s.route.length - 1))] ?? [
      s.targetX,
      s.targetY,
    ];
    let routeValid = s.route.length > 0;
    for (let i = s.stepIndex; i < s.route.length; i++) {
      const [rx, ry] = s.route[i];
      const rt = state.tiles[ry * state.width + rx];
      if (!rt || !canHexPassLogistics(state, rt, faction)) {
        routeValid = false;
        break;
      }
    }

    if (!routeValid) {
      const rerouted = findLogisticsRoute(state, curPos, [s.targetX, s.targetY], faction);
      if (rerouted && rerouted.route.length > 0) {
        s.route = rerouted.route;
        s.stepIndex = 0;
        s.turnsRemaining = Math.max(1, rerouted.turns);
        s.totalTurns = Math.max(s.totalTurns, s.turnsRemaining);
        s.stalled = false;
        s.stallReason = undefined;
      } else {
        s.stalled = true;
        s.stallReason = 'Маршрут перерезан';
        remaining.push(s);
        continue;
      }
    }

    s.stalled = false;
    s.stallReason = undefined;

    // Congestion slowdown if route passes through severe bottleneck
    let worstRatio = 0;
    for (let i = s.stepIndex; i < s.route.length; i++) {
      const info = logistics.hexes[hexKey(s.route[i][0], s.route[i][1])];
      if (info?.loadRatio && info.loadRatio > worstRatio) worstRatio = info.loadRatio;
    }
    const turnProgress = worstRatio > 1.35 ? 0.5 : 1;
    s.turnsRemaining = Math.max(0, Number((s.turnsRemaining - turnProgress).toFixed(2)));
    const progressFrac =
      s.totalTurns > 0 ? Math.min(1, Math.max(0, 1 - s.turnsRemaining / s.totalTurns)) : 1;
    s.stepIndex = Math.min(
      Math.max(0, s.route.length - 1),
      Math.floor(progressFrac * Math.max(0, s.route.length - 1))
    );

    if (s.turnsRemaining > 0.01) {
      remaining.push(s);
      continue;
    }

    // Shipment arrived!
    const targetCity =
      state.cities.find((c) => c.id === s.targetCityId && c.owner === faction) ??
      state.cities.find((c) => c.id === s.sourceCityId && c.owner === faction) ??
      state.cities.find((c) => c.owner === faction);

    if (s.purpose === 'construction' && s.targetProjectId) {
      let deliveredToProject = false;
      const tTile = state.tiles[s.targetY * state.width + s.targetX];
      if (tTile) {
        const hp =
          tTile.buildingProjects.find((p) => p.id === s.targetProjectId) ??
          (tTile.roadProject?.id === s.targetProjectId ? tTile.roadProject : undefined);
        if (hp) {
          if (!hp.deliveredMaterials) hp.deliveredMaterials = {};
          hp.deliveredMaterials[s.resource] = Number(
            ((hp.deliveredMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          if (!hp.reservedMaterials) hp.reservedMaterials = {};
          hp.reservedMaterials[s.resource] = Number(
            ((hp.reservedMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          hp.materialsDelivered = Math.min(
            hp.materialsTotal,
            Math.round(
              Object.values(hp.deliveredMaterials).reduce((sum, v) => sum + (v ?? 0), 0)
            )
          );
          deliveredToProject = true;
        }
      }
      if (!deliveredToProject && targetCity) {
        // Check city construction project
        if (targetCity.construction && targetCity.construction.id === s.targetProjectId) {
          const cp = targetCity.construction;
          if (!cp.deliveredMaterials) cp.deliveredMaterials = {};
          cp.deliveredMaterials[s.resource] = Number(
            ((cp.deliveredMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          if (!cp.reservedMaterials) cp.reservedMaterials = {};
          cp.reservedMaterials[s.resource] = Number(
            ((cp.reservedMaterials[s.resource] ?? 0) + s.amount).toFixed(2)
          );
          deliveredToProject = true;
        }
      }
      if (!deliveredToProject && targetCity) {
        addResourceToCityWarehouse(state, targetCity, s.sector, s.resource, s.amount, true);
      }
    } else if (targetCity) {
      const dep = addResourceToCityWarehouse(state, targetCity, s.sector, s.resource, s.amount, true);
      if (!targetCity.logisticsStats) {
        targetCity.logisticsStats = createEmptyCityLogisticsStats(state, targetCity);
      }
      if (dep.added > 0) {
        targetCity.logisticsStats.imports[s.resource] = Number(
          ((targetCity.logisticsStats.imports[s.resource] ?? 0) + dep.added).toFixed(2)
        );
      }
      if (dep.blocked > 0) {
        targetCity.logisticsStats.overflowBlocked[s.resource] = Number(
          ((targetCity.logisticsStats.overflowBlocked[s.resource] ?? 0) + dep.blocked).toFixed(2)
        );
      }
      if (dep.sold > 0) {
        targetCity.logisticsStats.overflowSold[s.resource] = Number(
          ((targetCity.logisticsStats.overflowSold[s.resource] ?? 0) + dep.sold).toFixed(2)
        );
      }
    }
  }

  state.cargoShipments = remaining;
  syncFactionStockpilesFromCities(state, faction);
}

export function createEmptyCityLogisticsStats(state: Pick<GameState, 'tiles'>, city: City) {
  return {
    publicUsed: getStockpileMaxPhysicalEntry(city.publicStock).amount,
    publicCap: getCityPublicCapacity(state, city),
    privateUsed: getStockpileMaxPhysicalEntry(city.privateStock).amount,
    privateCap: getCityPrivateCapacity(city),
    publicProd: {} as Partial<Record<PhysicalResourceKey, number>>,
    publicCons: {} as Partial<Record<PhysicalResourceKey, number>>,
    privateProd: {} as Partial<Record<PhysicalResourceKey, number>>,
    privateCons: {} as Partial<Record<PhysicalResourceKey, number>>,
    imports: {} as Partial<Record<PhysicalResourceKey, number>>,
    exports: {} as Partial<Record<PhysicalResourceKey, number>>,
    inTransitIn: {} as Partial<Record<PhysicalResourceKey, number>>,
    inTransitOut: {} as Partial<Record<PhysicalResourceKey, number>>,
    deficits: {} as Partial<Record<PhysicalResourceKey, number>>,
    unfulfilledOrders: {} as Partial<Record<PhysicalResourceKey, number>>,
    overflowBlocked: {} as Partial<Record<PhysicalResourceKey, number>>,
    overflowSold: {} as Partial<Record<PhysicalResourceKey, number>>,
    orders: [],
  };
}

export function getCityInboundInTransit(
  state: Pick<GameState, 'cargoShipments'>,
  cityId: string,
  sector?: 'public' | 'private'
): Partial<Record<PhysicalResourceKey, number>> {
  const map: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const s of state.cargoShipments ?? []) {
    if (s.targetCityId !== cityId) continue;
    if (sector && s.sector !== sector) continue;
    map[s.resource] = Number(((map[s.resource] ?? 0) + s.amount).toFixed(2));
  }
  return map;
}

export function getCityOutboundInTransit(
  state: Pick<GameState, 'cargoShipments'>,
  cityId: string,
  sector?: 'public' | 'private'
): Partial<Record<PhysicalResourceKey, number>> {
  const map: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const s of state.cargoShipments ?? []) {
    if (s.sourceCityId !== cityId) continue;
    if (sector && s.sector !== sector) continue;
    map[s.resource] = Number(((map[s.resource] ?? 0) + s.amount).toFixed(2));
  }
  return map;
}

export function canClaimOrControl(
  tile: HexTile,
  faction: number,
  _state: GameState
): boolean {
  return tile.owner === faction;
}

export function assignRegions(state: GameState): void {
  const citiesByFaction = new Map<number, typeof state.cities>();
  for (const city of state.cities) {
    const list = citiesByFaction.get(city.owner) ?? [];
    list.push(city);
    citiesByFaction.set(city.owner, list);
  }

  for (const tile of state.tiles) tile.regionCityId = null;

  // Each city controls a compact local economic region. Larger populations
  // receive more hexes, while unused faction territory remains outside any region.
  for (const [faction, cities] of citiesByFaction) {
    const ownedTiles = state.tiles
      .map((tile, index) => ({ tile, index }))
      .filter(({ tile }) => tile.owner === faction);
    const assigned = new Set<number>();
    const regionCounts = new Map<string, number>();
    const regionLimits = new Map<string, number>();
    for (const city of cities) {
      regionLimits.set(
        city.id,
        Math.max(10, Math.min(20, 10 + Math.floor((city.pop - 5000) / 1000)))
      );
    }

    // Keep every city hex inside its own region.
    for (const city of cities) {
      const cityTile = ownedTiles.find(({ tile }) => tile.x === city.x && tile.y === city.y);
      if (!cityTile) continue;
      cityTile.tile.regionCityId = city.id;
      assigned.add(cityTile.index);
      regionCounts.set(city.id, 1);
    }

    // Fill each region with the nearest still-unassigned hexes. Sorting all
    // city/hex pairs gives contested hexes to the closest city first.
    const candidates: { index: number; cityId: string; distance: number; capitalBias: number }[] = [];
    for (const { tile, index } of ownedTiles) {
      if (assigned.has(index)) continue;
      for (const city of cities) {
        candidates.push({
          index,
          cityId: city.id,
          distance: hexDistance(tile.x, tile.y, city.x, city.y, state.width),
          capitalBias: city.isCapital ? -0.15 : 0,
        });
      }
    }
    candidates.sort(
      (a, b) =>
        a.distance + a.capitalBias - (b.distance + b.capitalBias) ||
        a.index - b.index ||
        a.cityId.localeCompare(b.cityId)
    );

    for (const candidate of candidates) {
      if (assigned.has(candidate.index)) continue;
      const count = regionCounts.get(candidate.cityId) ?? 0;
      if (count >= (regionLimits.get(candidate.cityId) ?? 10)) continue;
      const tile = state.tiles[candidate.index];
      tile.regionCityId = candidate.cityId;
      assigned.add(candidate.index);
      regionCounts.set(candidate.cityId, count + 1);
    }
  }
}

export function getUnitHeadcount(
  state: Pick<GameState, 'models'>,
  unit: Unit
): number {
  const model = getUnitModel(state, unit);
  return getPopulationForSize(model, unit.size);
}

export function reclaimTerritory(state: GameState): void {
  const { width, height, tiles, cities, units } = state;
  const cityAt = new Map<string, (typeof cities)[number]>();
  for (const c of cities) {
    cityAt.set(hexKey(c.x, c.y), c);
  }

  for (const c of cities) {
    if (c.owner < 0) continue;
    const cityTile = tiles[c.y * width + c.x];
    cityTile.owner = c.owner;
    const rad = c.isCapital ? 2 : 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (hexDistance(c.x, c.y, x, y, width) <= rad) {
          const t = tiles[y * width + x];
          if (TERRAIN_MOVE_COST[t.terrain] < 9 && t.owner === -1) {
            t.owner = c.owner;
          }
        }
      }
    }
  }
  const capturingUnits: { unit: Unit; headcount: number }[] = [];
  for (const u of units) {
    if (u.owner < 0 || u.carriedBy !== null) continue;
    const hc = getUnitHeadcount(state, u);
    if (hc > 300) {
      capturingUnits.push({ unit: u, headcount: hc });
    }
  }

  if (capturingUnits.length > 0) {
    for (const t of tiles) {
      if (TERRAIN_MOVE_COST[t.terrain] > 9) continue;

      const influence = new Map<number, number>();
      const onTileWinnerCheck = new Set<number>();

      for (const { unit, headcount } of capturingUnits) {
        const d = hexDistance(unit.x, unit.y, t.x, t.y, width);
        if (d <= 1) {
          influence.set(unit.owner, (influence.get(unit.owner) ?? 0) + headcount);
          if (d === 0) onTileWinnerCheck.add(unit.owner);
        }
      }

      if (influence.size === 0) continue;

      const sorted = Array.from(influence.entries()).sort((a, b) => b[1] - a[1]);
      const [bestF, bestStr] = sorted[0];
      const secondStr = sorted.length > 1 ? sorted[1][1] : 0;

      if (secondStr > 0 && bestStr < secondStr * 1.5) {
        continue;
      }

      const cityHere = cityAt.get(hexKey(t.x, t.y));
      if (cityHere && cityHere.owner >= 0 && cityHere.owner !== bestF && !onTileWinnerCheck.has(bestF)) {
        continue;
      }

      if (t.owner !== bestF) {
        for (const b of t.buildings) b.demolishPending = false;
        t.owner = bestF;
      }
    }
  }

  const raiderUnits = units.filter(
    (u) => isRaiderOwner(u.owner) && u.carriedBy === null
  );
  if (raiderUnits.length > 0) {
    const neutralized = new Set<string>();
    const neutralizeTile = (tx: number, ty: number) => {
      if (tx < 0 || ty < 0 || tx >= width || ty >= height) return;
      const key = hexKey(tx, ty);
      if (neutralized.has(key)) return;
      neutralized.add(key);
      const t = tiles[ty * width + tx];
      if (!t || TERRAIN_MOVE_COST[t.terrain] > 9) return;
      if (cityAt.has(key)) return;
      if (t.owner !== -1) {
        for (const b of t.buildings) b.demolishPending = false;
        t.owner = -1;
      }
      t.regionCityId = null;
    };
    for (const u of raiderUnits) {
      neutralizeTile(u.x, u.y);
      for (const [nx, ny] of getNeighbors(u.x, u.y, width, height)) {
        neutralizeTile(nx, ny);
      }
    }
  }

  const ownersByTile = new Map<string, Map<number, number>>();
  for (const u of units) {
    if (u.owner < 0 || u.carriedBy !== null) continue;
    const key = hexKey(u.x, u.y);
    let owners = ownersByTile.get(key);
    if (!owners) {
      owners = new Map<number, number>();
      ownersByTile.set(key, owners);
    }
    const hc = getUnitHeadcount(state, u);
    owners.set(u.owner, (owners.get(u.owner) ?? 0) + hc);
  }
  for (const [key, owners] of ownersByTile) {
    const [tx, ty] = key.split(',').map(Number);
    const t = tiles[ty * width + tx];
    if (!t) continue;
    let winner = -1;
    let bestHc = -1;
    for (const [owner, hc] of owners) {
      if (hc > bestHc) {
        bestHc = hc;
        winner = owner;
      }
    }
    if (winner >= 0 && t.owner !== winner) {
      for (const b of t.buildings) b.demolishPending = false;
      t.owner = winner;
    }
  }

  // Projects on captured hexes become assets of the new territorial owner.
  // Rebind their logistics references and return old-faction shipments to their
  // source warehouses, so cargo cannot remain stranded on a project that changed hands.
  for (const t of tiles) {
    if (t.owner >= 0 && t.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0)) {
      for (const [nx, ny] of getNeighbors(t.x, t.y, width, height)) {
        const nt = tiles[ny * width + nx];
        if (TERRAIN_MOVE_COST[nt.terrain] < 9 && nt.owner === -1) {
          nt.owner = t.owner;
        }
      }
    }
  }

  // Transfer any neutral city standing on a hex that now belongs to a faction.
  const capturedNeutralOwners = new Map<string, number>();
  for (const city of cities) {
    if (city.owner !== -1) continue;
    const cityTile = tiles[city.y * width + city.x];
    if (!cityTile || cityTile.owner < 0) continue;
    const newOwner = cityTile.owner;
    const disbandedMilitia = Math.max(0, city.neutralArmy?.personnel ?? 0);
    const militiaUnitId = city.neutralArmy?.unitId;
    if (militiaUnitId !== undefined) {
      state.units = state.units.filter((u) => u.id !== militiaUnitId);
    }
    city.neutralArmy = undefined;
    city.pop = Math.max(500, Math.round(city.pop * 0.85)) + disbandedMilitia;
    city.owner = newOwner;
    city.pendingDemolishes = {};
    if (city.construction) {
      city.construction.supplyCityId = city.id;
    }
    city.policy = {
      ...city.policy,
      incomeTaxRate: 0,
      salesTaxRate: 0,
    };
    cityTile.road = Math.max(1, cityTile.road) as RoadTier;
    capturedNeutralOwners.set(city.id, newOwner);
    const ownerName = state.players[newOwner]?.name;
    if (ownerName) {
      state.log.push(`${ownerName} получил контроль над городом ${city.name}!`);
    }
  }
  if (capturedNeutralOwners.size > 0 && state.cargoShipments?.length) {
    for (const shipment of state.cargoShipments) {
      if (shipment.faction !== -1) continue;
      const targetNewOwner = capturedNeutralOwners.get(shipment.targetCityId);
      const sourceNewOwner = capturedNeutralOwners.get(shipment.sourceCityId);
      if (targetNewOwner !== undefined && (sourceNewOwner === undefined || sourceNewOwner === targetNewOwner)) {
        shipment.faction = targetNewOwner;
      }
    }
  }

  const cityIdsByOwner = new Map<number, Set<string>>();
  for (const city of cities) {
    const ids = cityIdsByOwner.get(city.owner) ?? new Set<string>();
    ids.add(city.id);
    cityIdsByOwner.set(city.owner, ids);
  }
  const transferredProjects = new Map<string, { oldFaction: number; newFaction: number }>();
  for (const t of tiles) {
    if (t.owner < 0) continue;
    const ownerCityIds = cityIdsByOwner.get(t.owner) ?? new Set<string>();
    const isValidSupplyCity = (cityId?: string) => Boolean(cityId && ownerCityIds.has(cityId));
    const reassignProject = (project: HexConstructionProject) => {
      if (project.faction !== t.owner) {
        transferredProjects.set(project.id, {
          oldFaction: project.faction,
          newFaction: t.owner,
        });
        project.faction = t.owner;
      }
      if (!isValidSupplyCity(project.supplyCityId)) project.supplyCityId = undefined;
      if (project.regionCityId && !isValidSupplyCity(project.regionCityId)) {
        project.regionCityId = undefined;
      }
    };
    for (const project of t.buildingProjects) reassignProject(project);
    if (t.roadProject) reassignProject(t.roadProject);
  }
  if (transferredProjects.size > 0 && state.cargoShipments?.length) {
    state.cargoShipments = state.cargoShipments.filter((shipment) => {
      const transfer = shipment.targetProjectId
        ? transferredProjects.get(shipment.targetProjectId)
        : undefined;
      if (!transfer || shipment.faction !== transfer.oldFaction) return true;
      refundAndCancelCargoShipment(state, shipment);
      return false;
    });
  }

  assignRegions(state);
}

export interface AutoRoadPlan {
  pathTiles: HexTile[];
  neededTiles: HexTile[];
  cost: ResourceCost;
}

export function findAutoRoadPlan(
  state: GameState,
  x: number,
  y: number,
  faction: number,
  material: BuildMaterial = 'steel'
): AutoRoadPlan {
  const { width, height, tiles, cities } = state;
  const target = tiles[y * width + x];
  if (!target || TERRAIN_MOVE_COST[target.terrain] > 9) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }
  if (target.owner !== faction) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  const ownedCityKeys = new Set(
    cities.filter((c) => c.owner === faction).map((c) => hexKey(c.x, c.y))
  );
  const targetKey = hexKey(x, y);
  const hasExplicitConnection = (t: HexTile): boolean =>
    getNeighbors(t.x, t.y, width, height).some(
      ([nx, ny]) =>
        tiles[ny * width + nx]?.owner === faction &&
        getRoadEdgeTier(state.roadEdges, t.x, t.y, nx, ny) >= 1
    );
  const hasPlannedConnection = (a: HexTile, b: HexTile): boolean => {
    const ap = a.roadProject?.roadConnectTo;
    const bp = b.roadProject?.roadConnectTo;
    if (ap?.some(([px, py]) => px === b.x && py === b.y)) return true;
    if (bp?.some(([px, py]) => px === a.x && py === a.y)) return true;
    return false;
  };
  if (ownedCityKeys.has(targetKey)) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  const chainSet = new Set<string>();
  const bfsQueue: [number, number][] = [];

  for (const c of cities) {
    if (c.owner !== faction) continue;
    const ck = hexKey(c.x, c.y);
    if (!chainSet.has(ck)) {
      chainSet.add(ck);
      bfsQueue.push([c.x, c.y]);
    }
  }
  for (const t of tiles) {
    if (
      t.owner === faction &&
      t.buildings.some((b) => getHexBuildingRate(b) > 0 && HEX_BUILDING_DEFS[b.type].lisGen)
    ) {
      const tk = hexKey(t.x, t.y);
      if (!chainSet.has(tk)) {
        chainSet.add(tk);
        bfsQueue.push([t.x, t.y]);
      }
    }
  }

  while (bfsQueue.length > 0) {
    const [cx, cy] = bfsQueue.shift()!;
    const ct = tiles[cy * width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nk = hexKey(nx, ny);
      if (chainSet.has(nk)) continue;
      const nt = tiles[ny * width + nx];
      if (!nt || nt.owner !== faction) continue;
      if (
        getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny) >= 1 ||
        hasPlannedConnection(ct, nt)
      ) {
        chainSet.add(nk);
        bfsQueue.push([nx, ny]);
      }
    }
  }

  if (chainSet.has(targetKey)) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  if (chainSet.size === 0) {
    for (const t of tiles) {
      if (t.owner === faction && (ownedCityKeys.has(hexKey(t.x, t.y)) || hasExplicitConnection(t))) {
        chainSet.add(hexKey(t.x, t.y));
      }
    }
  }
  if (chainSet.size === 0) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  const distMap = new Map<string, number>([[targetKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[targetKey, null]]);
  const queue: [number, number, number][] = [[x, y, 0]];
  let reached: [number, number] | null = null;

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const ck = hexKey(cx, cy);
    if ((distMap.get(ck) ?? Infinity) < cost - 0.0001) continue;

    if (chainSet.has(ck)) {
      reached = [cx, cy];
      break;
    }

    const ct = tiles[cy * width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nt = tiles[ny * width + nx];
      if (TERRAIN_MOVE_COST[nt.terrain] > 9) continue;
      if (nt.owner !== faction) continue;

      const hasEdgeOrProj =
        getRoadEdgeTier(state.roadEdges, cx, cy, nx, ny) >= 1 ||
        hasPlannedConnection(ct, nt);
      const stepCost = hasEdgeOrProj
        ? 0.05
        : nt.terrain === 4
          ? 1.4
          : 1.0;

      const nk = hexKey(nx, ny);
      const nextCost = cost + stepCost;
      if (nextCost < (distMap.get(nk) ?? Infinity)) {
        distMap.set(nk, nextCost);
        prev.set(nk, [cx, cy]);
        queue.push([nx, ny, nextCost]);
      }
    }
  }

  if (!reached) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  const pathTiles: HexTile[] = [];
  let cur: [number, number] | null = reached;
  while (cur) {
    pathTiles.push(tiles[cur[1] * width + cur[0]]);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }

  const neededTiles: HexTile[] = [];
  for (let i = 1; i < pathTiles.length; i++) {
    const prevTile = pathTiles[i - 1];
    const t = pathTiles[i];
    if (
      getRoadEdgeTier(state.roadEdges, prevTile.x, prevTile.y, t.x, t.y) < 1 &&
      !hasPlannedConnection(prevTile, t)
    ) {
      neededTiles.push(t);
    }
  }
  const roadSpec = getRoadBuildSpec(1, material);
  const cost =
    neededTiles.length > 0
      ? multiplyResourceCost(roadSpec.cost, neededTiles.length)
      : {};

  return { pathTiles, neededTiles, cost };
}

export function extractPhysicalCostMap(cost: ResourceCost): Partial<Record<PhysicalResourceKey, number>> {
  const res: Partial<Record<PhysicalResourceKey, number>> = {};
  if (cost.raw) {
    for (const r of RAW_RESOURCE_LIST) {
      const v = cost.raw[r] ?? 0;
      if (v > 0) res[r] = v;
    }
  }
  if (cost.derived) {
    for (const d of PHYSICAL_DERIVED_LIST) {
      const v = cost.derived[d] ?? 0;
      if (v > 0) res[d] = v;
    }
  }
  return res;
}

export function runAutomaticCityOrders(
  state: GameState,
  faction: number,
  cityCons: Map<string, { pub: Partial<Record<PhysicalResourceKey, number>>; priv: Partial<Record<PhysicalResourceKey, number>> }>,
  cityDeficits: Map<string, Partial<Record<PhysicalResourceKey, number>>>
): void {
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  if (ownedCities.length === 0) return;

  for (const c of ownedCities) {
    ensureCityStocks(c);
    if (!c.logisticsStats) c.logisticsStats = createEmptyCityLogisticsStats(state, c);
    c.logisticsStats.orders = [];
    c.logisticsStats.unfulfilledOrders = {};
  }

  // Update rolling average consumption for each city
  for (const c of ownedCities) {
    const cons = cityCons.get(c.id);
    if (!c.avgConsumption) c.avgConsumption = {};
    for (const r of PHYSICAL_RESOURCE_KEYS) {
      const curTurn = (cons?.pub[r] ?? 0) + (cons?.priv[r] ?? 0);
      const prev = c.avgConsumption[r] ?? curTurn;
      c.avgConsumption[r] = Number((prev * 0.6 + curTurn * 0.4).toFixed(2));
    }
  }

  // Collect all desired orders across cities, sorted by priority (critical first)
  interface PendingOrder {
    targetCity: City;
    sector: 'public' | 'private';
    resource: PhysicalResourceKey;
    needed: number;
    priority: OrderPriority;
    reason: 'reserve' | 'construction' | 'military';
    projectId?: string;
    targetX: number;
    targetY: number;
  }
  const orders: PendingOrder[] = [];

  // A. Construction project missing materials (high urgency in target city)
  for (const c of ownedCities) {
    const cp = c.construction;
    if (cp && cp.requiredMaterials) {
      const sector: 'public' | 'private' = cp.fundedByPrivate ? 'private' : 'public';
      const inTransitProj = (state.cargoShipments ?? [])
        .filter((s) => s.targetCityId === c.id && s.purpose === 'construction' && s.targetProjectId === cp.id)
        .reduce<Partial<Record<PhysicalResourceKey, number>>>((acc, s) => {
          acc[s.resource] = (acc[s.resource] ?? 0) + s.amount;
          return acc;
        }, {});
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const req = cp.requiredMaterials[r] ?? 0;
        const res = cp.reservedMaterials?.[r] ?? 0;
        const inTr = inTransitProj[r] ?? 0;
        const missing = Math.max(0, req - res - inTr);
        if (missing > 0.1) {
          orders.push({
            targetCity: c,
            sector,
            resource: r,
            needed: Number(missing.toFixed(2)),
            priority: CRITICAL_RESOURCES.has(r) ? 'critical' : 'normal',
            reason: 'construction',
            projectId: cp.id,
            targetX: c.x,
            targetY: c.y,
          });
        }
      }
    }
  }

  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    const regionCity = ownedCities.find((c) => c.id === t.regionCityId) ?? ownedCities[0];
    const projects = [...t.buildingProjects, ...(t.roadProject ? [t.roadProject] : [])];
    for (const p of projects) {
      if (!p.requiredMaterials) continue;
      const sector: 'public' | 'private' = p.ownership === 'private' ? 'private' : 'public';
      const inTransitProj = (state.cargoShipments ?? [])
        .filter((s) => s.targetProjectId === p.id)
        .reduce<Partial<Record<PhysicalResourceKey, number>>>((acc, s) => {
          acc[s.resource] = (acc[s.resource] ?? 0) + s.amount;
          return acc;
        }, {});
      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const req = p.requiredMaterials[r] ?? 0;
        const res = p.reservedMaterials?.[r] ?? 0;
        const inTr = inTransitProj[r] ?? 0;
        const missing = Math.max(0, req - res - inTr);
        if (missing > 0.1) {
          orders.push({
            targetCity: regionCity,
            sector,
            resource: r,
            needed: Number(missing.toFixed(2)),
            priority: CRITICAL_RESOURCES.has(r) ? 'critical' : 'normal',
            reason: 'construction',
            projectId: p.id,
            targetX: t.x,
            targetY: t.y,
          });
        }
      }
    }
  }

  const autoProcure = state.autoProcurePrivate?.[faction] ?? true;

  // B. Reserve replenishment orders per city & sector (independent cap per resource)
  for (const c of ownedCities) {
    const cfg = c.autoOrderConfig ?? { enabled: true, criticalTurns: 3, normalTurns: 2 };
    if (!cfg.enabled) continue;

    const inboundPub = getCityInboundInTransit(state, c.id, 'public');
    const inboundPriv = getCityInboundInTransit(state, c.id, 'private');
    const pubCap = getCityPublicCapacity(state, c);
    const privCap = getCityPrivateCapacity(c);

    const cons = cityCons.get(c.id);
    const defMap = cityDeficits.get(c.id);

    for (const sector of ['public', 'private'] as const) {
      const stock = sector === 'public' ? c.publicStock : c.privateStock;
      const inbound = sector === 'public' ? inboundPub : inboundPriv;
      const cap = sector === 'public' ? pubCap : privCap;

      for (const r of PHYSICAL_RESOURCE_KEYS) {
        const isCrit = CRITICAL_RESOURCES.has(r);
        const includePrivFallbackDeficit =
          sector === 'private' && !autoProcure && (r === 'food' || r === 'water');
        const turnCons =
          (sector === 'public' ? cons?.pub[r] ?? 0 : cons?.priv[r] ?? 0) +
          (sector === 'public' || includePrivFallbackDeficit ? defMap?.[r] ?? 0 : 0);
        if (turnCons <= 0.05) continue;

        const targetTurns = isCrit ? cfg.criticalTurns : cfg.normalTurns;
        const targetStock = turnCons * targetTurns;
        const current = getStockpilePhysicalValue(stock, r);
        const inWay = inbound[r] ?? 0;
        const spaceLeft = Math.max(0, cap - current - inWay);
        if (spaceLeft <= 0.5) continue;

        // If stock + inbound already >= target, do NOT order
        const missing = Math.max(0, targetStock - current - inWay);
        if (missing <= 0.5) continue;

        const capped = Math.min(missing, spaceLeft);
        if (capped <= 0.5) continue;

        orders.push({
          targetCity: c,
          sector,
          resource: r,
          needed: Number(capped.toFixed(2)),
          priority: isCrit ? 'critical' : 'normal',
          reason: 'reserve',
          targetX: c.x,
          targetY: c.y,
        });
      }
    }
  }

  // Sort: critical first, then construction before reserve, then larger shortage
  orders.sort((a, b) => {
    if (a.priority !== b.priority) return a.priority === 'critical' ? -1 : 1;
    if (a.reason !== b.reason) return a.reason === 'construction' ? -1 : 1;
    return b.needed - a.needed;
  });

  // Match each order against surplus in other connected cities
  for (const ord of orders) {
    let stillNeeded = ord.needed;
    let fulfilled = 0;

    // Candidate supplier cities sorted by nearest travel time & largest surplus
    const candidates: { city: City; surplus: number; route: LogisticsRouteResult }[] = [];
    for (const src of ownedCities) {
      if (src.id === ord.targetCity.id && ord.reason !== 'construction') continue;
      if (src.id === ord.targetCity.id && ord.targetX === src.x && ord.targetY === src.y) continue;
      const srcStock = ord.sector === 'public' ? src.publicStock : src.privateStock;
      const avail = getStockpilePhysicalValue(srcStock, ord.resource);
      // Keep safety buffer on source city (2 turns consumption or min 10 for normal city)
      const srcCons =
        (ord.sector === 'public'
          ? cityCons.get(src.id)?.pub[ord.resource] ?? 0
          : cityCons.get(src.id)?.priv[ord.resource] ?? 0);
      const reserveBuffer = src.id === ord.targetCity.id ? 0 : Math.max(srcCons * 2, ord.priority === 'critical' ? 12 : 5);
      const surplus = Math.max(0, avail - reserveBuffer);
      if (surplus <= 0.5) continue;

      const route = findLogisticsRoute(
        state,
        [src.x, src.y],
        [ord.targetX, ord.targetY],
        faction
      );
      if (!route) continue;
      candidates.push({ city: src, surplus, route });
    }

    const basePrice = getResourceMarketPrice(getPhysicalResourceCategory(ord.resource), ord.resource);
    const travelPenaltyPerTurn = basePrice * 0.05;
    if (ord.sector === 'private') {
      candidates.sort((a, b) => {
        const pa = getCityPhysicalMarketPrice(a.city, ord.resource) + a.route.turns * travelPenaltyPerTurn;
        const pb = getCityPhysicalMarketPrice(b.city, ord.resource) + b.route.turns * travelPenaltyPerTurn;
        return pa - pb || a.route.turns - b.route.turns || b.surplus - a.surplus;
      });
    } else {
      candidates.sort((a, b) => a.route.turns - b.route.turns || b.surplus - a.surplus);
    }

    for (const cand of candidates) {
      if (stillNeeded <= 0.1) break;
      const sendAmt = Math.min(stillNeeded, cand.surplus);
      if (sendAmt <= 0.1) continue;

      if (cand.city.id === ord.targetCity.id && ord.reason === 'construction' && cand.route.turns === 0) {
        // Immediate local construction handoff
        continue;
      }

      // For private inter-city trade, buyer regionalPool prepays seller regionalPool at source city's local price (strict credit conservation!)
      let unitPrice: number | undefined;
      let prepaidCredits: number | undefined;
      let actualAmt = sendAmt;
      const isPrivateInterCityTrade = ord.sector === 'private' && cand.city.id !== ord.targetCity.id;
      if (isPrivateInterCityTrade) {
        const price = getCityPhysicalMarketPrice(cand.city, ord.resource);
        const buyerPool = Math.max(0, ord.targetCity.privateEco.regionalPool);
        const maxAffordable = price > 0 ? buyerPool / price : actualAmt;
        actualAmt = Math.min(actualAmt, maxAffordable);
        if (actualAmt <= 0.1) continue;
        unitPrice = price;
      }

      const shipped = dispatchCargoShipment(state, {
        faction,
        sector: ord.sector,
        sourceSector: ord.sector,
        purpose: ord.reason === 'construction' ? 'construction' : 'city_order',
        sourceCity: cand.city,
        targetCityId: ord.targetCity.id,
        targetX: ord.targetX,
        targetY: ord.targetY,
        targetProjectId: ord.projectId,
        resource: ord.resource,
        amount: actualAmt,
        routeInfo: cand.route,
        unitPriceCredits: unitPrice,
        prepaidCredits,
      });
      if (shipped) {
        if (isPrivateInterCityTrade && unitPrice !== undefined) {
          const pay = Number((shipped.amount * unitPrice).toFixed(2));
          shipped.prepaidCredits = pay;
          ord.targetCity.privateEco.regionalPool = Number(
            (ord.targetCity.privateEco.regionalPool - pay).toFixed(2)
          );
          cand.city.privateEco.regionalPool = Number(
            (cand.city.privateEco.regionalPool + pay).toFixed(2)
          );
          recordCityMarketTrade(cand.city, ord.resource, 'private', 'sell', shipped.amount, pay);
          recordCityMarketTrade(ord.targetCity, ord.resource, 'private', 'buy', shipped.amount, pay);
        }
        stillNeeded = Math.max(0, stillNeeded - shipped.amount);
        fulfilled += shipped.amount;
        if (!cand.city.logisticsStats) {
          cand.city.logisticsStats = createEmptyCityLogisticsStats(state, cand.city);
        }
        cand.city.logisticsStats.exports[ord.resource] = Number(
          ((cand.city.logisticsStats.exports[ord.resource] ?? 0) + shipped.amount).toFixed(2)
        );
      }
    }

    // Fallback B2G procurement across connected cities for unmet public orders (e.g. private farms feeding regional cities)
    if (ord.sector === 'public' && stillNeeded > 0.1 && autoProcure && state.stockpiles[faction]) {
      const privCandidates: { city: City; surplus: number; route: LogisticsRouteResult; price: number }[] = [];
      for (const src of ownedCities) {
        if (src.id === ord.targetCity.id && ord.reason !== 'construction') continue;
        if (src.id === ord.targetCity.id && ord.targetX === src.x && ord.targetY === src.y) continue;
        const avail = getStockpilePhysicalValue(src.privateStock, ord.resource);
        const privCons = cityCons.get(src.id)?.priv[ord.resource] ?? 0;
        const reserveBuffer = src.id === ord.targetCity.id ? 0 : Math.max(privCons * 2, ord.priority === 'critical' ? 12 : 5);
        const surplus = Math.max(0, avail - reserveBuffer);
        if (surplus <= 0.5) continue;

        const route = findLogisticsRoute(state, [src.x, src.y], [ord.targetX, ord.targetY], faction);
        if (!route) continue;
        privCandidates.push({
          city: src,
          surplus,
          route,
          price: getCityPhysicalMarketPrice(src, ord.resource),
        });
      }
      privCandidates.sort((a, b) => {
        const pa = a.price + a.route.turns * travelPenaltyPerTurn;
        const pb = b.price + b.route.turns * travelPenaltyPerTurn;
        return pa - pb || a.route.turns - b.route.turns || b.surplus - a.surplus;
      });

      for (const cand of privCandidates) {
        if (stillNeeded <= 0.1) break;
        const price = cand.price;
        const treasury = Math.max(0, state.stockpiles[faction].derived.credits);
        const maxAfford = price > 0 ? treasury / price : stillNeeded;
        const sendAmt = Math.min(stillNeeded, cand.surplus, maxAfford);
        if (sendAmt <= 0.1) continue;

        const shipped = dispatchCargoShipment(state, {
          faction,
          sector: 'public',
          sourceSector: 'private',
          purpose: ord.reason === 'construction' ? 'construction' : 'city_order',
          sourceCity: cand.city,
          targetCityId: ord.targetCity.id,
          targetX: ord.targetX,
          targetY: ord.targetY,
          targetProjectId: ord.projectId,
          resource: ord.resource,
          amount: sendAmt,
          routeInfo: cand.route,
          unitPriceCredits: price,
        });
        if (shipped) {
          const pay = Number((shipped.amount * price).toFixed(2));
          shipped.prepaidCredits = pay;
          state.stockpiles[faction].derived.credits = Math.max(
            0,
            Number((state.stockpiles[faction].derived.credits - pay).toFixed(2))
          );
          cand.city.privateEco.regionalPool = Number(
            (cand.city.privateEco.regionalPool + pay).toFixed(2)
          );
          recordCityMarketTrade(cand.city, ord.resource, 'private', 'sell', shipped.amount, pay);
          recordCityMarketTrade(ord.targetCity, ord.resource, 'public', 'buy', shipped.amount, pay);
          stillNeeded = Math.max(0, stillNeeded - shipped.amount);
          fulfilled += shipped.amount;
          if (!cand.city.logisticsStats) {
            cand.city.logisticsStats = createEmptyCityLogisticsStats(state, cand.city);
          }
          cand.city.logisticsStats.exports[ord.resource] = Number(
            ((cand.city.logisticsStats.exports[ord.resource] ?? 0) + shipped.amount).toFixed(2)
          );
        }
      }
    }

    const stats = ord.targetCity.logisticsStats!;
    if (stillNeeded > 0.1) {
      stats.unfulfilledOrders[ord.resource] = Number(
        ((stats.unfulfilledOrders[ord.resource] ?? 0) + stillNeeded).toFixed(2)
      );
    }
    stats.orders.push({
      id: `ord-${ord.targetCity.id}-${ord.sector}-${ord.resource}-${stats.orders.length}`,
      sector: ord.sector,
      category: getPhysicalResourceCategory(ord.resource),
      resource: ord.resource,
      needed: Number(ord.needed.toFixed(1)),
      fulfilled: Number(fulfilled.toFixed(1)),
      unfulfilled: Number(stillNeeded.toFixed(1)),
      priority: ord.priority,
      reason: ord.reason,
    });
  }

  for (const c of ownedCities) {
    if (!c.logisticsStats) c.logisticsStats = createEmptyCityLogisticsStats(state, c);
    c.logisticsStats.inTransitIn = getCityInboundInTransit(state, c.id);
    c.logisticsStats.inTransitOut = getCityOutboundInTransit(state, c.id);
    c.logisticsStats.publicUsed = getStockpileMaxPhysicalEntry(c.publicStock).amount;
    c.logisticsStats.publicCap = getCityPublicCapacity(state, c);
    c.logisticsStats.privateUsed = getStockpileMaxPhysicalEntry(c.privateStock).amount;
    c.logisticsStats.privateCap = getCityPrivateCapacity(c);
  }
}

export function formatOrderPriorityHint(r: PhysicalResourceKey): string {
  return `${getPhysicalResourceShort(r)} (${CRITICAL_RESOURCES.has(r) ? 'крит.' : 'обычн.'})`;
}
