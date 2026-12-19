import {
  MAP_SIZES,
  RICHNESS_RESERVES_MULT,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  WORKFORCE_PARTICIPATION,
  makeEmptyStockpile,
  rollAncientGeneratorOutput,
} from './constants';
import {
  createRng,
  DIRS_ODD_R,
  generateCityName,
  generateVillageName,
  getCommonNeighbors,
  getNeighbors,
  hexDistance,
  hexKey,
  riverEdgeKey,
  setRoadEdgeTier,
  tileHasRiver,
  wrapX,
} from './hexMath';
import type {
  City,
  HexTile,
  PlanetConfig,
  RawResourceType,
  ResourceDeposit,
  RoadTier,
  RuinsDeposit,
  TerrainType,
  Village,
} from './types';

export interface GeneratedWorld {
  width: number;
  height: number;
  tiles: HexTile[];
  riverEdges: string[];
  roadEdges: Record<string, RoadTier>;
  cities: City[];
  villages: Village[];
  capitals: [number, number][];
}

function rollInitialCityPopulation(owner: number, isCapital: boolean, r: () => number): number {
  if (isCapital) return Math.round(30000 + r() * 30000);
  if (owner === -1) return Math.round(30000 + r() * 60000);
  return Math.round(30000 + r() * 15000);
}

function makeInitialCity(
  id: string,
  name: string,
  x: number,
  y: number,
  owner: number,
  isCapital: boolean,
  pop: number,
  r: () => number
): City {
  // Keep a 15% housing reserve so cities can grow before needing construction.
  const housing = Math.max(0, Math.ceil((pop * 1.15 - 50000) / 50000));
  const hospital = Math.max(1, Math.ceil(pop / 40000));
  const security_hq = Math.max(1, Math.ceil(pop / 50000));
  const entertainment_hub = Math.max(1, Math.ceil(pop / 50000));
  const warehouse = Math.max(1, Math.ceil(pop / 35000));
  const city_logistics = 1;
  const cityEnergyNeed =
    housing * 6 + hospital * 2 + security_hq + entertainment_hub * 2 + city_logistics * 2 + warehouse;
  // Each ancient generator can produce as little as 8 energy; size the fleet for a 20% reserve.
  const cityBuildings = {
    housing,
    hospital,
    security_hq,
    entertainment_hub,
    city_logistics,
    warehouse,
    hitech_fab: 0,
    power_grid: Math.max(1, Math.ceil((cityEnergyNeed * 1.2) / 8)),
  };
  const neutralJobs = 0;
  // Keep neutral starting stocks close to the old per-city scale despite larger populations.
  const neutralStockScale = (pop / 15000) * (0.85 + r() * 0.3);
  const availableWorkers = Math.round(pop * WORKFORCE_PARTICIPATION);
  const publicJobs = isCapital ? 2450 : 0; // city_logistics (450) + starter sawmill (1000) + starter recycler (500) + starter truck_station (500)
  const privateJobs = isCapital ? 500 : neutralJobs;
  return {
    id,
    name,
    x,
    y,
    owner,
    isCapital,
    pop,
    qol: isCapital ? 18 : 15,
    civTier: 0,
    health: isCapital ? 13 : 10,
    safety: isCapital ? 11 : 6,
    entertainment: isCapital ? 9 : 6,
    qolBreakdown: {
      foodScore: 7,
      waterScore: 6,
      housingScore: isCapital ? 7 : 5,
      supplyScore: 6,
      healthScore: 3,
      safetyScore: isCapital ? 3 : 1,
      entertainmentScore: isCapital ? 2 : 1,
      squalorPenalty: 16,
    },
    demographics: {
      births: 0,
      deaths: 0,
      overcrowdingDeaths: 0,
      starvationDeaths: 0,
      migrationIn: 0,
      netChange: 0,
    },
    policy: {
      publicWage: 10,
      incomeTaxRate: isCapital ? 15 : 0,
      salesTaxRate: isCapital ? 10 : 0,
      subsidyPerTurn: 0,
    },
    privateEco: {
      // Preserve 650 starting credits per 15,000 residents.
      citizenCredits: isCapital ? Math.max(1, Math.round(650 * (pop / 15000))) : owner === -1 ? Math.round((pop / 1000) * (28 + r() * 20)) : 280,
      regionalPool: isCapital ? 200 : owner === -1 ? Math.max(380, Math.round((pop / 1000) * (42 + r() * 22))) : 80,
      lastWagesPaidPublic: 0,
      lastWagesPaidPrivate: 0,
      lastIncomeTax: 0,
      lastSalesTax: 0,
      lastPrivateRevenue: 0,
      lastPrivateSavings: 0,
      publicWorkers: Math.min(availableWorkers, publicJobs),
      privateWorkers: Math.min(Math.max(0, availableWorkers - publicJobs), privateJobs),
      publicJobsNeeded: publicJobs,
      privateJobsNeeded: privateJobs,
      availableWorkers,
      unemployed: Math.max(0, availableWorkers - publicJobs - privateJobs),
      openJobs: 0,
      privateBuildingsCount: isCapital ? 1 : 0,
      privateConfidence: 65,
      lastPrivateProjectNote: null,
    },
    builtUnitTurn: 0,
    builtBuildingTurn: 0,
    buildings: cityBuildings,
    publicStock: makeEmptyStockpile(),
    privateStock: owner === -1
      ? {
          raw: {
            iron: Number((16 * neutralStockScale).toFixed(1)),
            timber: Math.max(85, Number((90 * neutralStockScale).toFixed(1))),
            water: Number((50 * neutralStockScale).toFixed(1)),
            coal: Number((14 * neutralStockScale).toFixed(1)),
            oil: Number((10 * neutralStockScale).toFixed(1)),
            rare: 0,
            uranium: 0,
          },
          derived: {
            food: Number((65 * neutralStockScale).toFixed(1)),
            fuel: Number((10 * neutralStockScale).toFixed(1)),
            steel: Math.max(115, Number((105 * neutralStockScale).toFixed(1))),
            ammo: 0,
            hitech: 0,
            credits: 0,
          },
        }
      : makeEmptyStockpile(),
    overflowMode: 'block',
    autoOrderConfig: { enabled: true, criticalTurns: 3, normalTurns: 2 },
    avgConsumption: {},
    powerGridOutput: rollAncientGeneratorOutput(r),
    pausedBuildings: {},
    construction: null,
  };
}

function makeDeposit(
  type: RawResourceType,
  terrain: TerrainType,
  r: () => number,
  forcedRichness?: 1 | 2 | 3
): ResourceDeposit {
  const roll = r();
  const richness: 1 | 2 | 3 = forcedRichness ?? (roll < 0.34 ? 1 : roll < 0.78 ? 2 : 3);
  const diffRoll = r() + (terrain === 4 ? 0.2 : terrain === 3 ? 0.08 : -0.08);
  const difficulty: 1 | 2 | 3 = diffRoll < 0.3 ? 1 : diffRoll < 0.74 ? 2 : 3;

  const baseReserves: Record<RawResourceType, number> = {
    iron: 28000,
    timber: 32000,
    water: 42000,
    coal: 26000,
    oil: 22000,
    rare: 15000,
    uranium: 12000,
  };
  const reserves = Math.round(
    baseReserves[type] * RICHNESS_RESERVES_MULT[richness] * (0.85 + r() * 0.3)
  );
  return { type, richness, difficulty, reserves, maxReserves: reserves };
}

function makeRuins(r: () => number, tier: 'capital' | 'city' | 'wild'): RuinsDeposit {
  const mult = tier === 'capital' ? 1.25 : tier === 'city' ? 1.0 : 0.9;
  const credits = Math.round((380 + r() * 400) * mult);
  const steel = Math.round((300 + r() * 340) * mult);
  const fuel = Math.round((160 + r() * 240) * mult);
  const rare = Math.round((50 + r() * 80) * mult);
  const water = Math.round((24 + r() * 26) * mult);
  const food = Math.round((24 + r() * 26) * mult);
  const hitech = Math.round((18 + r() * 22) * mult);
  return {
    credits,
    steel,
    fuel,
    rare,
    water,
    food,
    hitech,
    maxTotal: credits + steel + fuel + rare + water + food + hitech,
  };
}

function generateRiverEdges(
  width: number,
  height: number,
  terrains: TerrainType[],
  elev: number[],
  waterLevel: 0 | 1 | 2,
  r: () => number
): string[] {
  const scale = (width * height) / 330;
  const targetRivers = Math.max(2, Math.round([2, 3, 5][waterLevel] * scale));
  const riverSet = new Set<string>();
  const sources: [number, number][] = [];

  // Candidate elevated land tiles
  const candidates: { x: number; y: number; e: number }[] = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 0; x < width; x++) {
      const t = terrains[y * width + x];
      if (t !== 0 && t !== 6) {
        candidates.push({ x, y, e: elev[y * width + x] + (t === 4 ? 0.2 : t === 3 ? 0.1 : 0) });
      }
    }
  }
  candidates.sort((a, b) => b.e - a.e);
  const topPool = candidates.slice(0, Math.max(12, Math.floor(candidates.length * 0.35)));

  const tileElev = (x: number, y: number) => elev[y * width + x] ?? 0;

  let attempts = 0;
  while (sources.length < targetRivers && attempts++ < 80 && topPool.length > 0) {
    const pick = topPool[Math.floor(r() * topPool.length)];
    if (sources.some(([sx, sy]) => hexDistance(sx, sy, pick.x, pick.y, width) < 5)) continue;
    sources.push([pick.x, pick.y]);

    // Pick initial edge between pick and one of its lowest neighbors
    const nbs = getNeighbors(pick.x, pick.y, width, height);
    if (nbs.length === 0) continue;
    nbs.sort((a, b) => tileElev(a[0], a[1]) - tileElev(b[0], b[1]));
    let curA: [number, number] = [pick.x, pick.y];
    let curB: [number, number] = nbs[0];

    const commons = getCommonNeighbors(curA[0], curA[1], curB[0], curB[1], width, height);
    if (commons.length === 0) continue;
    let prevVertex: [number, number] | null = commons[0];
    let fwdVertex: [number, number] | null = commons[1] ?? null;

    if (fwdVertex) {
      const e0 = tileElev(commons[0][0], commons[0][1]);
      const e1 = tileElev(fwdVertex[0], fwdVertex[1]);
      if (e0 < e1) {
        prevVertex = fwdVertex;
        fwdVertex = commons[0];
      }
    }

    const visitedEdges = new Set<string>();
    for (let step = 0; step < 30; step++) {
      const tA = terrains[curA[1] * width + curA[0]];
      const tB = terrains[curB[1] * width + curB[0]];
      if (tA === 0 && tB === 0) break;

      const ek = riverEdgeKey(curA[0], curA[1], curB[0], curB[1]);
      if (riverSet.has(ek)) break; // Merged with an existing river
      if (visitedEdges.has(ek)) break;
      visitedEdges.add(ek);
      riverSet.add(ek);

      if (tA === 0 || tB === 0) break; // Reached coastline
      if (!fwdVertex) break; // Reached map boundary

      const C = fwdVertex;
      const opt1: { a: [number, number]; b: [number, number]; prev: [number, number] } = {
        a: curA,
        b: C,
        prev: curB,
      };
      const opt2: { a: [number, number]; b: [number, number]; prev: [number, number] } = {
        a: curB,
        b: C,
        prev: curA,
      };

      const scoreOpt = (opt: typeof opt1) => {
        const nextCommons = getCommonNeighbors(opt.a[0], opt.a[1], opt.b[0], opt.b[1], width, height);
        const nextV = nextCommons.find(([nx, ny]) => nx !== opt.prev[0] || ny !== opt.prev[1]) ?? null;
        const ta = terrains[opt.a[1] * width + opt.a[0]];
        const tb = terrains[opt.b[1] * width + opt.b[0]];
        if (ta === 0 && tb === 0) return 99;
        if (ta === 0 || tb === 0) return -5; // Strong pull into ocean coastline
        const baseE = nextV
          ? (tileElev(opt.a[0], opt.a[1]) + tileElev(opt.b[0], opt.b[1]) + tileElev(nextV[0], nextV[1])) / 3
          : (tileElev(opt.a[0], opt.a[1]) + tileElev(opt.b[0], opt.b[1])) / 2 - 0.15;
        return baseE + (r() - 0.5) * 0.12;
      };

      const chosen = scoreOpt(opt1) <= scoreOpt(opt2) ? opt1 : opt2;
      const nextCommons = getCommonNeighbors(chosen.a[0], chosen.a[1], chosen.b[0], chosen.b[1], width, height);
      const nextV = nextCommons.find(([nx, ny]) => nx !== chosen.prev[0] || ny !== chosen.prev[1]) ?? null;

      curA = chosen.a;
      curB = chosen.b;
      prevVertex = chosen.prev;
      fwdVertex = nextV;
      void prevVertex;
    }
  }

  return Array.from(riverSet);
}

export function generatePlanetWorld(config: PlanetConfig): GeneratedWorld {
  const [width, height] = MAP_SIZES[config.size];
  const polarRows = Math.max(1, Math.round(height * 0.14));
  const northY = Math.max(3, polarRows + 1);
  const southY = Math.min(height - 4, height - polarRows - 2);
  const r = createRng(config.seed);
  const scale = (width * height) / 330;

  // Pick seeded-random capital positions, keeping factions reasonably far apart.
  const capitalCandidates: [number, number][] = [];
  for (let y = northY; y <= southY; y++) {
    for (let x = 0; x < width; x++) capitalCandidates.push([x, y]);
  }
  for (let i = capitalCandidates.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [capitalCandidates[i], capitalCandidates[j]] = [capitalCandidates[j], capitalCandidates[i]];
  }
  const capitals: [number, number][] = [];
  const minCapitalDistance = Math.max(4, Math.floor(Math.min(width, height) * 0.3));
  for (const candidate of capitalCandidates) {
    if (capitals.every(([x, y]) =>
      hexDistance(x, y, candidate[0], candidate[1], width) >= minCapitalDistance
    )) {
      capitals.push(candidate);
      if (capitals.length >= config.players) break;
    }
  }
  // Small maps may not fit all factions at the preferred distance.
  while (capitals.length < config.players) {
    const candidate = capitalCandidates.find(([x, y]) =>
      !capitals.some(([cx, cy]) => cx === x && cy === y)
    );
    if (!candidate) break;
    capitals.push(candidate);
  }
  const activeCaps = capitals;

  const smooth = (arr: number[]) =>
    arr.map((v, idx) => {
      const x = idx % width;
      const y = (idx / width) | 0;
      let sum = v * 2;
      let count = 2;
      for (const [nx, ny] of getNeighbors(x, y, width, height)) {
        sum += arr[ny * width + nx];
        count++;
      }
      return sum / count;
    });

  const quantile = (arr: number[], p: number) =>
    [...arr].sort((a, b) => a - b)[Math.floor(p * (arr.length - 1))];

  let elev = Array.from({ length: width * height }, r);
  let moist = Array.from({ length: width * height }, r);
  elev = smooth(smooth(smooth(elev)));
  moist = smooth(smooth(moist));

  const eWater = quantile(elev, [0.08, 0.19, 0.36][config.water]);
  const eHills = quantile(elev, [0.9, 0.79, 0.68][config.ruggedness]);
  const eMount = quantile(elev, [0.97, 0.92, 0.87][config.ruggedness]);
  const mDry = quantile(moist, [0.46, 0.24, 0.1][config.climate]);
  const mWet = quantile(moist, [0.9, 0.7, 0.52][config.climate]);

  const terrains: TerrainType[] = elev.map((v, idx) =>
    v < eWater
      ? 0
      : v > eMount
        ? 4
        : v > eHills
          ? 3
          : moist[idx] < mDry
            ? 5
            : moist[idx] > mWet
              ? 2
              : 1
  );

  // Impassable ridges
  const ridgeCount = Math.max(2, Math.round([2, 4, 7][config.ruggedness] * scale));
  for (let i = 0; i < ridgeCount; i++) {
    let x = Math.floor(r() * width);
    let y = Math.floor(r() * height);
    let d = Math.floor(r() * 6);
    for (let len = 5 + Math.floor(r() * 8); len > 0; len--) {
      terrains[y * width + x] = 6;
      const dir = DIRS_ODD_R[y & 1][d];
      const nx = wrapX(x + dir[0], width);
      const ny = y + dir[1];
      if (ny < 0 || ny >= height) break;
      x = nx;
      y = ny;
      if (r() < 0.35) d = (d + (r() < 0.5 ? 1 : 5)) % 6;
    }
  }

  // Craters
  const craterCount = Math.max(1, Math.round([1, 2, 4][config.ruggedness] * scale));
  for (let i = 0; i < craterCount; i++) {
    const cx = Math.floor(r() * width);
    const cy = 2 + Math.floor(r() * (height - 4));
    const gap = Math.floor(r() * 6);
    let k = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (hexDistance(x, y, cx, cy, width) === 2 && k++ % 6 !== gap) {
          terrains[y * width + x] = 6;
        }
      }
    }
  }

  // Clear starting capitals and ensure at least 1 nearby forest and 1 fertile plains hex
  for (const [cx, cy] of activeCaps) {
    terrains[cy * width + cx] = 1;
    const nbs = getNeighbors(cx, cy, width, height);
    for (const [nx, ny] of nbs) {
      if (terrains[ny * width + nx] === 6 || terrains[ny * width + nx] === 0) {
        terrains[ny * width + nx] = 1;
      }
    }
    const hasForestNear = nbs.some(([nx, ny]) => terrains[ny * width + nx] === 2);
    if (!hasForestNear && nbs[0]) {
      terrains[nbs[0][1] * width + nbs[0][0]] = 2;
    }
    const hasPlainsNear = nbs.some(([nx, ny]) => terrains[ny * width + nx] === 1);
    if (!hasPlainsNear && nbs[1]) {
      terrains[nbs[1][1] * width + nbs[1][0]] = 1;
    }
  }

  // Polar glaciers: frozen caps along the top and bottom map edges
  for (let y = 0; y < height; y++) {
    if (y >= polarRows && y < height - polarRows) continue;
    for (let x = 0; x < width; x++) {
      if (terrains[y * width + x] !== 0) {
        terrains[y * width + x] = 7;
      }
    }
  }

  // Neutral cities
  const neutralSpots: [number, number][] = [];
  let tries = 0;
  const targetNeutral = Math.round(5 * scale);
  while (neutralSpots.length < targetNeutral && tries++ < 600) {
    const x = Math.floor(r() * width);
    const y = Math.floor(r() * height);
    if (TERRAIN_MOVE_COST[terrains[y * width + x]] > 9 || terrains[y * width + x] === 7) continue;
    if ([...activeCaps, ...neutralSpots].some(([px, py]) => hexDistance(x, y, px, py, width) < 5)) continue;
    neutralSpots.push([x, y]);
  }

  // Ensure full passable connectivity across all capitals & neutral cities
  const passable = (t: TerrainType) => TERRAIN_MOVE_COST[t] < 9;
  const flood = () => {
    const seen = new Set<string>([hexKey(activeCaps[0][0], activeCaps[0][1])]);
    const queue: [number, number][] = [activeCaps[0]];
    while (queue.length) {
      const [cx, cy] = queue.shift()!;
      for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
        const k = hexKey(nx, ny);
        if (!seen.has(k) && passable(terrains[ny * width + nx])) {
          seen.add(k);
          queue.push([nx, ny]);
        }
      }
    }
    return seen;
  };

  let connected = flood();
  for (const target of [...activeCaps.slice(1), ...neutralSpots]) {
    if (connected.has(hexKey(target[0], target[1]))) continue;
    const prev = new Map<string, [number, number] | null>([[hexKey(target[0], target[1]), null]]);
    const queue: [number, number][] = [target];
    let end: [number, number] | null = null;
    while (queue.length && !end) {
      const cur = queue.shift()!;
      for (const p of getNeighbors(cur[0], cur[1], width, height)) {
        const k = hexKey(p[0], p[1]);
        if (prev.has(k)) continue;
        prev.set(k, cur);
        if (connected.has(k)) {
          end = p;
          break;
        }
        queue.push(p);
      }
    }
    for (
      let c = end ? prev.get(hexKey(end[0], end[1])) : null;
      c;
      c = prev.get(hexKey(c[0], c[1]))
    ) {
      if (!passable(terrains[c[1] * width + c[0]])) {
        terrains[c[1] * width + c[0]] = r() < 0.5 ? 1 : 3;
      }
    }
    connected = flood();
  }

  // Generate hex-edge rivers flowing downhill toward coastlines
  const riverEdges = generateRiverEdges(width, height, terrains, elev, config.water, r);

  // Build tiles array
  const tiles: HexTile[] = [];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      tiles.push({
        x,
        y,
        terrain: terrains[y * width + x],
        owner: -1,
        regionCityId: null,
        road: 0,
        deposit: null,
        ruins: null,
        buildings: [],
        buildingProjects: [],
        roadProject: null,
      });
    }
  }

  // Cities (spawn on ruins!)
  const cities: City[] = [];
  const citySet = new Set<string>();
  const roadEdges: Record<string, RoadTier> = {};
  activeCaps.forEach(([cx, cy], idx) => {
    const capId = `cap-${idx}`;
    citySet.add(hexKey(cx, cy));
    const capTile = tiles[cy * width + cx];
    capTile.owner = idx;
    capTile.regionCityId = capId;
    capTile.road = 2; // Capitals start with highway hub
    capTile.ruins = makeRuins(r, 'capital');
    // Capital starts with public Recyclers and starter Truck Station owned by the player
    capTile.buildings.push(
      {
        id: `init-cap-rec-${idx}`,
        type: 'recycler',
        level: 1,
        builtTurn: 1,
        ownership: 'public',
      },
      {
        id: `init-cap-truck-${idx}`,
        type: 'truck_station',
        level: 1,
        builtTurn: 1,
        ownership: 'public',
      }
    );

    const nbs = getNeighbors(cx, cy, width, height);
    for (const [nx, ny] of nbs) {
      tiles[ny * width + nx].owner = idx;
      tiles[ny * width + nx].regionCityId = capId;
    }

    // Starter Sawmill on adjacent forest + explicit dirt road to capital only
    const forestNb = nbs.find(([nx, ny]) => tiles[ny * width + nx].terrain === 2);
    if (forestNb) {
      const ft = tiles[forestNb[1] * width + forestNb[0]];
      ft.buildings.push({
        id: `init-saw-${idx}`,
        type: 'sawmill',
        level: 1,
        builtTurn: 1,
        ownership: 'public',
      });
      ft.road = 1;
      setRoadEdgeTier(roadEdges, cx, cy, ft.x, ft.y, 1);
    }

    // Preserve the existing seeded RNG sequence: name first, then population, then city setup.
    const cityName = generateCityName(r, idx, true);
    const cityPop = rollInitialCityPopulation(idx, true, r);

    // Starter farms use the first ring, then expand to the second ring if needed.
    const farmCandidateMap = new Map<string, [number, number]>();
    for (const [nx, ny] of nbs) {
      farmCandidateMap.set(hexKey(nx, ny), [nx, ny]);
      for (const [fx, fy] of getNeighbors(nx, ny, width, height)) {
        if (hexDistance(cx, cy, fx, fy, width) === 2) {
          farmCandidateMap.set(hexKey(fx, fy), [fx, fy]);
        }
      }
    }
    const isValidRoadConnector = (mx: number, my: number): boolean => {
      const tile = tiles[my * width + mx];
      return !!tile &&
        TERRAIN_MOVE_COST[tile.terrain] < 9 &&
        tile.terrain !== 4 &&
        tile.terrain !== 6 &&
        tile.terrain !== 7 &&
        tile.buildings.length === 0;
    };
    const getValidFarmConnector = (fx: number, fy: number): [number, number] | undefined =>
      getCommonNeighbors(cx, cy, fx, fy, width, height)
        .find(([mx, my]) => isValidRoadConnector(mx, my));
    const farmTiles = [...farmCandidateMap.values()]
      .filter(([fx, fy]) => {
        const tile = tiles[fy * width + fx];
        if (!tile || tile.buildings.length > 0 || TERRAIN_FERTILITY[tile.terrain] <= 0) return false;
        return hexDistance(cx, cy, fx, fy, width) === 1 || !!getValidFarmConnector(fx, fy);
      })
      .sort((a, b) => {
        const dist = hexDistance(cx, cy, a[0], a[1], width) - hexDistance(cx, cy, b[0], b[1], width);
        if (dist !== 0) return dist;
        return TERRAIN_FERTILITY[tiles[b[1] * width + b[0]].terrain] -
          TERRAIN_FERTILITY[tiles[a[1] * width + a[0]].terrain];
      });
    const starterFarmCount = Math.min(farmTiles.length, Math.ceil(cityPop / 15000));
    for (let farmIndex = 0; farmIndex < starterFarmCount; farmIndex++) {
      const [fx, fy] = farmTiles[farmIndex];
      const fmt = tiles[fy * width + fx];
      fmt.buildings.push({
        id: `init-farm-${idx}-${farmIndex}`,
        type: 'farm',
        level: 1,
        builtTurn: 1,
        ownership: 'private',
      });
      if (hexDistance(cx, cy, fx, fy, width) === 1) {
        fmt.road = 1;
        setRoadEdgeTier(roadEdges, cx, cy, fx, fy, 1);
      } else {
        const connector = getValidFarmConnector(fx, fy);
        // Farm candidates without a valid connector are filtered out above.
        if (!connector) continue;
        const [mx, my] = connector;
        tiles[my * width + mx].road = Math.max(tiles[my * width + mx].road, 1) as RoadTier;
        fmt.road = 1;
        setRoadEdgeTier(roadEdges, cx, cy, mx, my, 1);
        setRoadEdgeTier(roadEdges, mx, my, fx, fy, 1);
      }
    }

    cities.push(makeInitialCity(capId, cityName, cx, cy, idx, true, cityPop, r));
  });

  neutralSpots.forEach(([nx, ny], idx) => {
    citySet.add(hexKey(nx, ny));
    tiles[ny * width + nx].ruins = makeRuins(r, 'city');
    tiles[ny * width + nx].road = 1;
    const cityName = generateCityName(r, idx, false);
    const cityPop = rollInitialCityPopulation(-1, false, r);
    cities.push(makeInitialCity(`neu-${idx}`, cityName, nx, ny, -1, false, cityPop, r));
  });

  // Free Villages outside faction control (sources of labor migration and private trade)
  const riverSet = new Set(riverEdges);
  const computeVillagePop = (tile: HexTile) => {
    // Terrain base range: Plains highest (50k-75k reachable), harsher terrains lower (5k-7k floor)
    let minBase = 5000;
    let maxBase = 9000;
    if (tile.terrain === 1) {
      minBase = 30000;
      maxBase = 66000;
    } else if (tile.terrain === 2) {
      minBase = 18000;
      maxBase = 44000;
    } else if (tile.terrain === 3) {
      minBase = 10000;
      maxBase = 24000;
    } else if (tile.terrain === 5) {
      minBase = 5000;
      maxBase = 12000;
    }

    const climateMult = config.climate === 0 ? 0.78 : config.climate === 2 ? 1.08 : 1.0;
    const onRiver = tileHasRiver(riverSet, tile.x, tile.y, width, height);
    const riverMult = onRiver ? 1.12 : 1.0;

    const rawPop = (minBase + r() * (maxBase - minBase)) * climateMult * riverMult;
    const minClamp = 5000 + Math.round(r() * 1500);
    const pop = Math.max(minClamp, Math.min(72000, Math.round(rawPop)));
    const maxPop = Math.min(75000, Math.max(pop, Math.round(pop * (1.15 + r() * 0.15))));
    return { pop, maxPop };
  };

  const villages: Village[] = [];
  const villageSet = new Set<string>();
  const targetVillages = Math.max(5, Math.round(9 * scale));
  let vTries = 0;
  while (villages.length < targetVillages && vTries++ < 800) {
    const vx = Math.floor(r() * width);
    const vy = Math.floor(r() * height);
    const t = tiles[vy * width + vx];
    if (TERRAIN_MOVE_COST[t.terrain] > 9 || t.terrain === 4 || t.terrain === 7) continue;
    if (t.owner !== -1) continue;
    const vk = hexKey(vx, vy);
    if (citySet.has(vk) || villageSet.has(vk)) continue;
    if (cities.some((c) => hexDistance(c.x, c.y, vx, vy, width) < 3)) continue;
    if (villages.some((v) => hexDistance(v.x, v.y, vx, vy, width) < 3)) continue;

    const { pop, maxPop } = computeVillagePop(t);
    const qol = Math.round(12 + r() * 7);
    villageSet.add(vk);
    villages.push({
      id: `vil-${villages.length}`,
      name: generateVillageName(r),
      x: vx,
      y: vy,
      pop,
      maxPop,
      qol,
      lastMigrationOut: 0,
      lastTargetCityName: null,
    });
  }

  // Guarantee at least 1 village within distance 3..6 of each capital
  for (const [cx, cy] of activeCaps) {
    const hasNear = villages.some((v) => hexDistance(v.x, v.y, cx, cy, width) <= 6);
    if (!hasNear) {
      const candidates: [number, number][] = [];
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const d = hexDistance(cx, cy, x, y, width);
          const t = tiles[y * width + x];
          const k = hexKey(x, y);
          if (
            d >= 3 &&
            d <= 6 &&
            TERRAIN_MOVE_COST[t.terrain] < 9 &&
            t.owner === -1 &&
            !citySet.has(k) &&
            !villageSet.has(k)
          ) {
            candidates.push([x, y]);
          }
        }
      }
      if (candidates.length > 0) {
        const [vx, vy] = candidates[Math.floor(r() * candidates.length)];
        const { pop, maxPop } = computeVillagePop(tiles[vy * width + vx]);
        villageSet.add(hexKey(vx, vy));
        villages.push({
          id: `vil-${villages.length}`,
          name: generateVillageName(r),
          x: vx,
          y: vy,
          pop,
          maxPop,
          qol: Math.round(12 + r() * 7),
          lastMigrationOut: 0,
          lastTargetCityName: null,
        });
      }
    }
  }

  // Scatter ancient Ruins across the map (with at least 1 within dist 2..5 of each capital)
  const canPlaceWildRuins = (x: number, y: number) => {
    const t = tiles[y * width + x];
    const k = hexKey(x, y);
    return (
      t.terrain !== 0 &&
      t.terrain !== 6 &&
      t.terrain !== 7 &&
      t.buildings.length === 0 &&
      !t.ruins &&
      !t.deposit &&
      !citySet.has(k) &&
      !villageSet.has(k)
    );
  };

  for (const [cx, cy] of activeCaps) {
    const nearSpots: [number, number][] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = hexDistance(cx, cy, x, y, width);
        if (d >= 2 && d <= 5 && canPlaceWildRuins(x, y)) {
          nearSpots.push([x, y]);
        }
      }
    }
    if (nearSpots.length > 0) {
      const [rx, ry] = nearSpots[Math.floor(r() * nearSpots.length)];
      tiles[ry * width + rx].ruins = makeRuins(r, 'wild');
    }
  }

  const targetWildRuins = Math.max(5, Math.round(8 * scale));
  let rPlaced = 0;
  let rAttempts = 0;
  while (rPlaced < targetWildRuins && rAttempts++ < 450) {
    const x = Math.floor(r() * width);
    const y = Math.floor(r() * height);
    if (!canPlaceWildRuins(x, y)) continue;
    tiles[y * width + x].ruins = makeRuins(r, 'wild');
    rPlaced++;
  }

  // Procedural deposit placement for 6 mineral/fluid deposits (Timber comes from Forest terrain!)
  const canPlaceDeposit = (x: number, y: number) => {
    const t = tiles[y * width + x];
    const k = hexKey(x, y);
    return (
      t.terrain !== 0 &&
      t.terrain !== 6 &&
      t.terrain !== 7 &&
      !t.deposit &&
      !t.ruins &&
      t.buildings.length === 0 &&
      !citySet.has(k) &&
      !villageSet.has(k)
    );
  };

  // Keep guaranteed starter water deposits; mineral deposits are placed uniformly at random.
  const starterWaterIndex = 1;
  for (const [cx, cy] of activeCaps) {
    const ring: [number, number][] = [];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const d = hexDistance(cx, cy, x, y, width);
        if (d >= 1 && d <= 3 && canPlaceDeposit(x, y)) ring.push([x, y]);
      }
    }
    for (let i = ring.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      [ring[i], ring[j]] = [ring[j], ring[i]];
    }
    const waterSpot = ring[starterWaterIndex];
    if (waterSpot) {
      const tile = tiles[waterSpot[1] * width + waterSpot[0]];
      tile.deposit = makeDeposit('water', tile.terrain, r, 2);
    }
  }

  const spawnCount = (base: number) => Math.max(1, Math.round(base * scale));
  const specs: { type: RawResourceType; target: number }[] = [
    { type: 'water', target: Math.max(2, Math.round(8 * scale)) },
    { type: 'iron', target: spawnCount(4) },
    { type: 'coal', target: spawnCount(3.5) },
    { type: 'oil', target: spawnCount(3) },
    { type: 'rare', target: spawnCount(2) },
    { type: 'uranium', target: spawnCount(1.5) },
  ];

  for (const spec of specs) {
    let placed = 0;
    let attempts = 0;
    while (placed < spec.target && attempts++ < 450) {
      const x = Math.floor(r() * width);
      const y = Math.floor(r() * height);
      if (!canPlaceDeposit(x, y)) continue;
      const tile = tiles[y * width + x];

      // Water keeps its existing terrain preference; all other deposits are terrain-agnostic.
      if (spec.type === 'water') {
        const nearWater = getNeighbors(x, y, width, height).some(
          ([nx, ny]) => tiles[ny * width + nx].terrain === 0
        );
        const weight = nearWater
          ? 6
          : tile.terrain === 1 ? 2.2
          : tile.terrain === 2 ? 2.5
          : tile.terrain === 5 ? 0.8 : 0.4;
        if (r() >= weight / 7) continue;
      }

      tile.deposit = makeDeposit(spec.type, tile.terrain, r);
      placed++;
    }
  }

  return { width, height, tiles, riverEdges, roadEdges, cities, villages, capitals };
}
