import {
  HEX_BUILDING_DEFS,
  RAIDER_FACTION,
  ROAD_META,
  TERRAIN_MOVE_COST,
  getCityBuildingRate,
  getHexBuildingRate,
  getHexLevelOutputMult,
  getRoadBuildSpec,
  multiplyResourceCost,
} from './constants';
import { getPopulationForSize, getUnitModel } from './design';
import { getNeighbors, hexDistance, hexKey } from './hexMath';
import type {
  BuildMaterial,
  GameState,
  HexLogisticsInfo,
  HexTile,
  LogisticsSnapshot,
  ResourceCost,
  RoadTier,
  Unit,
} from './types';

const ROAD_CAP: Record<RoadTier, number> = {
  0: 34,
  1: 90,
  2: 185,
  3: 360,
};

const OFFROAD_ENTRY_CAP = 44;

function stepNextFlow(flow: number, from: HexTile, to: HexTile): number {
  if (TERRAIN_MOVE_COST[to.terrain] > 9) return 0;
  const linkTier = Math.min(from.road, to.road) as RoadTier;
  if (linkTier >= 1) {
    // Mountains still add slight engineering drag even with roads
    const mountDrag = to.terrain === 4 ? 4 : 0;
    return flow - (ROAD_META[linkTier].baseDecay + mountDrag);
  }
  // Offroad bottleneck: cargo leaving roads drops to mud capacity and decays over 3-4 hexes max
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
      totalGenerated: 0,
      totalUsed: 0,
      bottleneckCount: 0,
      disconnectedCount: 0,
    };
  }
  const { width, height, tiles, cities, units } = state;
  const cityAt = new Map<string, typeof cities[number]>();
  for (const c of cities) cityAt.set(hexKey(c.x, c.y), c);

  // 1. Collect all LIS sources (Cities, Truck Stations, Depots)
  interface Hub {
    x: number;
    y: number;
    power: number;
  }
  const hubs: Hub[] = [];
  let totalGenerated = 0;

  for (const c of cities) {
    if (c.owner !== faction) continue;
    const activeLogistics =
      Math.max(0, c.buildings.city_logistics - (c.pausedBuildings?.city_logistics ?? 0)) *
      getCityBuildingRate(c, 'city_logistics');
    const power = Math.round(80 + activeLogistics * 65);
    hubs.push({ x: c.x, y: c.y, power });
    totalGenerated += power;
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
          hubs.push({ x: t.x, y: t.y, power });
          totalGenerated += power;
        }
      }
    }
  }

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

    // Simple priority queue via sorted array (maps are <= 600 tiles, fast < 1ms)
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
        if (TERRAIN_MOVE_COST[toTile.terrain] > 9) continue;
        // Cannot route logistics through uncaptured enemy cities or enemy-owned tiles without friendly unit
        if (toTile.owner !== -1 && toTile.owner !== faction) {
          const hasFriendly = units.some(
            (u) => u.owner === faction && u.x === nx && u.y === ny
          );
          if (!hasFriendly) continue;
        }
        const nextFlow = stepNextFlow(flow, fromTile, toTile);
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

  // 1.5 Physical delivery reach from primary storage (Capital by default)
  const storageDelivery = new Float64Array(width * height);
  const capital =
    cities.find((c) => c.owner === faction && c.isCapital) ??
    cities.find((c) => c.owner === faction);
  if (capital) {
    const capIdx = capital.y * width + capital.x;
    const capPower = 110 + capital.buildings.city_logistics * 65;
    storageDelivery[capIdx] = capPower;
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
        if (TERRAIN_MOVE_COST[toTile.terrain] > 9) continue;
        if (toTile.owner !== -1 && toTile.owner !== faction) {
          const hasFriendly = units.some(
            (u) => u.owner === faction && u.x === nx && u.y === ny
          );
          if (!hasFriendly) continue;
        }
        let nextFlow = stepNextFlow(flow, fromTile, toTile);
        if (nextFlow <= 1) continue;

        // Connected owned cities / truck stations / depots boost forward material relay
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
                maxRelay = Math.max(maxRelay, Math.round(bDef.lisGen * getHexLevelOutputMult(b.level) * rate));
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

  // 2. Calculate local LIS demand per hex (buildings + units)
  const localDemand = new Float64Array(width * height);
  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.owner === faction) {
      for (const b of t.buildings) {
        const rate = getHexBuildingRate(b);
        if (rate <= 0) continue;
        const def = HEX_BUILDING_DEFS[b.type];
        localDemand[i] += def.lisDemand * b.level * rate;
      }
    }
  }
  for (const u of units) {
    if (u.owner !== faction || u.carriedBy !== null) continue;
    const uIdx = u.y * width + u.x;
    const unitWeight = u.type === 'inf' || u.type === 'recon' ? 6 : 10;
    localDemand[uIdx] += unitWeight;
  }

  // 3. Accumulate downstream demand up the logistics tree to detect road bottlenecks
  const branchDemand = new Float64Array(localDemand);
  const orderByDist = tiles
    .map((_, i) => i)
    .filter((i) => bestHubDist[i] < 999)
    .sort((a, b) => bestHubDist[b] - bestHubDist[a]);

  for (const idx of orderByDist) {
    const p = bestParent[idx];
    if (p >= 0 && p !== idx) {
      branchDemand[p] += branchDemand[idx] * 0.85; // 15% local absorption / staging
    }
  }

  // 4. Propagate top-down efficiency (bottleneck downstream impact + heavy offroad penalty)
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

  // Local Depot / City emergency supply radius check for military units
  const supplySources: { x: number; y: number; r: number }[] = [];
  for (const c of cities) {
    if (c.owner === faction) supplySources.push({ x: c.x, y: c.y, r: 4 });
  }
  for (const t of tiles) {
    if (t.owner === faction) {
      for (const b of t.buildings) {
        if (getHexBuildingRate(b) <= 0) continue;
        if (b.type === 'depot') {
          supplySources.push({ x: t.x, y: t.y, r: 3 + b.level });
        } else if (b.type === 'truck_station') {
          supplySources.push({ x: t.x, y: t.y, r: 3 });
        }
      }
    }
  }

  const hexes: Record<string, HexLogisticsInfo> = {};
  let totalUsed = 0;
  let bottleneckCount = 0;
  let disconnectedCount = 0;

  for (let i = 0; i < tiles.length; i++) {
    const t = tiles[i];
    const avail = availableLis[i];
    const used = Math.round(branchDemand[i]);
    const isBottleneck = avail > 0 && used > avail && t.owner === faction;
    if (isBottleneck) bottleneckCount++;

    if (t.owner === faction) {
      for (const b of t.buildings) {
        if (getHexBuildingRate(b) <= 0) continue;
        const def = HEX_BUILDING_DEFS[b.type];
        if (def.lisDemand > 0 && avail <= 0) {
          disconnectedCount++;
        }
      }
    }

    totalUsed += localDemand[i];
    const nearLocal = supplySources.some(
      (s) => hexDistance(t.x, t.y, s.x, s.y, width) <= s.r
    );
    const inSupply = avail >= 4 || nearLocal;

    const storCap = cityAt.has(hexKey(t.x, t.y)) ? 420 : ROAD_CAP[t.road];
    const storageDeliveryLis = Math.min(storCap, Math.round(storageDelivery[i]));

    hexes[hexKey(t.x, t.y)] = {
      availableLis: avail,
      storageDeliveryLis,
      usedLis: used,
      efficiency: Number(efficiencyArr[i].toFixed(2)),
      inSupply,
      sourceDist: bestHubDist[i],
      isBottleneck,
    };
  }

  return {
    hexes,
    totalGenerated,
    totalUsed: Math.round(totalUsed),
    bottleneckCount,
    disconnectedCount,
  };
}

export function canClaimOrControl(
  tile: HexTile,
  faction: number,
  state: GameState
): boolean {
  if (tile.owner === faction) return true;
  if (tile.owner !== -1) return false;
  // Can build road onto neutral passable hex if adjacent to friendly territory
  const hasAdjacentOwned = getNeighbors(tile.x, tile.y, state.width, state.height).some(
    ([nx, ny]) => state.tiles[ny * state.width + nx].owner === faction
  );
  return hasAdjacentOwned;
}

export function assignRegions(state: GameState): void {
  const citiesByFaction = new Map<number, typeof state.cities>();
  for (const c of state.cities) {
    if (c.owner < 0) continue;
    const list = citiesByFaction.get(c.owner) ?? [];
    list.push(c);
    citiesByFaction.set(c.owner, list);
  }

  for (const t of state.tiles) {
    if (t.owner < 0) {
      t.regionCityId = null;
      continue;
    }
    const fCities = citiesByFaction.get(t.owner);
    if (!fCities || fCities.length === 0) {
      t.regionCityId = null;
      continue;
    }
    let bestId = fCities[0].id;
    let bestScore = Infinity;
    for (const c of fCities) {
      const dist = hexDistance(t.x, t.y, c.x, c.y, state.width) - (c.isCapital ? 0.15 : 0);
      if (dist < bestScore) {
        bestScore = dist;
        bestId = c.id;
      }
    }
    t.regionCityId = bestId;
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

  // Cities and outposts assert control over nearby passable hexes if unowned
  for (const c of cities) {
    if (c.owner < 0) continue;
    tiles[c.y * width + c.x].owner = c.owner;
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

  // Grounded regular-faction units with >300 personnel project territory influence onto own hex + 1 hex around.
  // Units with <=300 personnel do not capture or project influence.
  // If enemy units also project influence onto a hex, a faction wins control only if >= 1.5x stronger.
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
      let onTileWinnerCheck = new Set<number>();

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

      // Contested by nearby enemy influence: winner must be at least 1.5x larger
      if (secondStr > 0 && bestStr < secondStr * 1.5) {
        continue;
      }

      // Enemy cities require a capturing unit physically standing on the city hex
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

  // Bandits capture the territory around themselves and turn it neutral.
  const raiderUnits = units.filter(
    (u) => u.owner === RAIDER_FACTION && u.carriedBy === null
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

  // The hex a regular faction's unit stands on always belongs to that unit's faction.
  // Direct presence overrides nearby influence and raider neutralization around the unit.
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
  if (target.owner !== -1 && target.owner !== faction) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  const ownedCityKeys = new Set(
    cities.filter((c) => c.owner === faction).map((c) => hexKey(c.x, c.y))
  );
  const targetKey = hexKey(x, y);
  if (
    ownedCityKeys.has(targetKey) ||
    target.road >= 1 ||
    (target.roadProject && (target.roadProject.targetRoad ?? 0) >= 1)
  ) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  const isChainLink = (t: HexTile): boolean =>
    t.owner === faction &&
    (ownedCityKeys.has(hexKey(t.x, t.y)) ||
      t.road >= 1 ||
      Boolean(t.roadProject && (t.roadProject.targetRoad ?? 0) >= 1));

  // Collect all tiles connected to an active logistics hub (city / LIS hub) via roads or queued road projects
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
    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nk = hexKey(nx, ny);
      if (chainSet.has(nk)) continue;
      const nt = tiles[ny * width + nx];
      if (isChainLink(nt)) {
        chainSet.add(nk);
        bfsQueue.push([nx, ny]);
      }
    }
  }

  if (chainSet.size === 0) {
    for (const t of tiles) {
      if (isChainLink(t)) chainSet.add(hexKey(t.x, t.y));
    }
  }
  if (chainSet.size === 0) {
    return { pathTiles: [], neededTiles: [], cost: {} };
  }

  // Dijkstra from (x, y) to the nearest logistics-chain node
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

    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nt = tiles[ny * width + nx];
      if (TERRAIN_MOVE_COST[nt.terrain] > 9) continue;
      if (nt.owner !== -1 && nt.owner !== faction) continue;

      const hasRoadOrProj =
        nt.road >= 1 || Boolean(nt.roadProject && (nt.roadProject.targetRoad ?? 0) >= 1);
      const stepCost = hasRoadOrProj
        ? 0.05
        : nt.owner === faction
          ? nt.terrain === 4
            ? 1.4
            : 1.0
          : nt.terrain === 4
            ? 2.8
            : 2.2;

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

  // Trace from reached chain node back to target (x, y)
  const pathTiles: HexTile[] = [];
  let cur: [number, number] | null = reached;
  while (cur) {
    pathTiles.push(tiles[cur[1] * width + cur[0]]);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }

  const neededTiles = pathTiles.filter(
    (t) =>
      t.road === 0 && !(t.roadProject && (t.roadProject.targetRoad ?? 0) >= 1)
  );
  const roadSpec = getRoadBuildSpec(1, material);
  const cost =
    neededTiles.length > 0
      ? multiplyResourceCost(roadSpec.cost, neededTiles.length)
      : {};

  return { pathTiles, neededTiles, cost };
}
