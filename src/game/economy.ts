import {
  BASE_PRIVATE_WAGE,
  CITY_BUILDING_DEFS,
  CIV_TIER_META,
  CUMULATIVE_HEX_LEVEL_MULT,
  DEEP_EXTRACTOR_YIELD,
  DERIVED_RESOURCE_LIST,
  DIFFICULTY_ENERGY_MULT,
  DIFFICULTY_MULT,
  ENERGY_TARIFF_PRICE,
  HEX_BUILDING_DEFS,
  HEX_UPGRADE_COST_MULT,
  HEX_UPGRADE_TURNS,
  MAX_HEX_LEVEL,
  PRIVATE_POOL_BUILD_COST,
  RAW_RESOURCE_LIST,
  RAW_RESOURCE_META,
  RESEARCH_ENABLED,
  RICHNESS_MULT,
  TERRAIN_FERTILITY,
  TERRAIN_MOVE_COST,
  VILLAGE_DEMAND_PER_1K,
  VILLAGE_TRADE_PRICE_MULT,
  WORKERS_PER_CITY_BUILDING,
  WORKFORCE_PARTICIPATION,
  addResourceCosts,
  getCityBuildingRate,
  getHalfResourceCost,
  getHexBuildingInvestedCost,
  getHexBuildingRate,
  getHexBuildingWorkers,
  getHexLevelOutputMult,
  getHexUpgradeTurns,
  getMaterialBuildSpec,
  getResourceMarketPrice,
  getRoadBuildSpec,
  multiplyResourceCost,
} from './constants';
import {
  findRoadPath,
  getNeighbors,
  hexDistance,
  hexKey,
  tileHasRiver,
  tileHasSeaNeighbor,
} from './hexMath';
import { computeFactionLogistics, findAutoRoadPlan, reclaimTerritory } from './logistics';
import type {
  AutoTradeRule,
  BuildMaterial,
  City,
  CityBuildingType,
  CivTier,
  DerivedResourceType,
  EconomyBreakdown,
  FactionStockpile,
  GameState,
  HexBuilding,
  HexBuildingLevel,
  HexBuildingType,
  HexTile,
  HexUpgradeLevel,
  LogisticsSnapshot,
  QoLBreakdown,
  RawResourceType,
  RegionEconomySnapshot,
  ResourceCost,
  ResourceFlowDetail,
  RoadTier,
  RuinsDeposit,
  TradableResourceKey,
  Village,
} from './types';

import { getUnitModel } from './design';
import { applyReserveFoodStarvation, getReservesFoodUpkeep } from './reserves';

function emptyRaw(): Record<RawResourceType, number> {
  return {
    iron: 0,
    timber: 0,
    water: 0,
    coal: 0,
    oil: 0,
    rare: 0,
    uranium: 0,
  };
}

function emptyDerived(): Record<DerivedResourceType, number> {
  return {
    food: 0,
    fuel: 0,
    steel: 0,
    ammo: 0,
    hitech: 0,
    credits: 0,
  };
}

export function getVillageTradePartnerMap(state: GameState): Map<string, City> {
  const result = new Map<string, City>();
  const ownedCities = state.cities.filter((c) => c.owner >= 0);
  if (ownedCities.length === 0 || state.villages.length === 0) return result;

  for (const v of state.villages) {
    const tile = state.tiles[v.y * state.width + v.x];
    const hasRoadNear =
      (tile?.road ?? 0) > 0 ||
      getNeighbors(v.x, v.y, state.width, state.height).some(
        ([nx, ny]) => state.tiles[ny * state.width + nx].road > 0
      );
    const maxDist = hasRoadNear ? 14 : 9;

    let bestCity: City | null = null;
    let bestScore = Infinity;

    for (const c of ownedCities) {
      const dist = hexDistance(v.x, v.y, c.x, c.y, state.width);
      if (dist > maxDist) continue;
      const ownerPenalty = tile && tile.owner >= 0 && c.owner === tile.owner ? 0 : 1000;
      const score = ownerPenalty + dist;
      if (
        score < bestScore ||
        (score === bestScore &&
          bestCity &&
          (c.pop > bestCity.pop || (c.pop === bestCity.pop && c.id < bestCity.id)))
      ) {
        bestScore = score;
        bestCity = c;
      }
    }

    if (bestCity) {
      result.set(v.id, bestCity);
    }
  }

  return result;
}

export function createStarterStockpile(): FactionStockpile {
  return {
    raw: {
      iron: 160,
      timber: 240,
      water: 160,
      coal: 100,
      oil: 60,
      rare: 0,
      uranium: 0,
    },
    derived: {
      food: 240,
      fuel: 100,
      steel: 140,
      ammo: 80,
      hitech: 0,
      credits: 500,
    },
  };
}

export function createEmptyPrivateStockpile(): FactionStockpile {
  return {
    raw: emptyRaw(),
    derived: emptyDerived(),
  };
}

export function getPrivateStockpile(state: GameState, faction: number): FactionStockpile {
  return state.privateStockpiles?.[faction] ?? createEmptyPrivateStockpile();
}

export function isAutoProcureEnabled(state: GameState, faction: number): boolean {
  return state.autoProcurePrivate?.[faction] ?? true;
}

export function getAutoTradeRules(
  state: GameState,
  faction: number
): Partial<Record<TradableResourceKey, AutoTradeRule>> {
  return state.autoTradeRules?.[faction] ?? {};
}

export interface ProcurementResolution {
  affordable: boolean;
  stateCost: ResourceCost;
  privateCost: ResourceCost;
  procurementCredits: number;
  totalStateCredits: number;
}

export function resolveCostWithProcurement(
  stateStockpile: FactionStockpile,
  privateStockpile: FactionStockpile | undefined,
  cost: ResourceCost,
  autoProcure = true
): ProcurementResolution {
  const stateRaw: Partial<Record<RawResourceType, number>> = {};
  const privRaw: Partial<Record<RawResourceType, number>> = {};
  const stateDerived: Partial<Record<DerivedResourceType, number>> = {};
  const privDerived: Partial<Record<DerivedResourceType, number>> = {};
  let procurementCredits = 0;
  let feasible = true;

  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      const need = v ?? 0;
      if (need <= 0) continue;
      const key = k as RawResourceType;
      const haveState = Math.max(0, stateStockpile.raw[key]);
      const fromState = Math.min(need, haveState);
      const shortfall = need - fromState;
      if (fromState > 0) stateRaw[key] = fromState;
      if (shortfall > 0) {
        if (!autoProcure || !privateStockpile) {
          feasible = false;
        } else {
          const havePriv = Math.max(0, privateStockpile.raw[key]);
          if (havePriv + 1e-6 < shortfall) {
            feasible = false;
          } else {
            privRaw[key] = shortfall;
            procurementCredits += shortfall * getResourceMarketPrice('raw', key);
          }
        }
      }
    }
  }

  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      const need = v ?? 0;
      if (need <= 0 || k === 'credits') continue;
      const key = k as Exclude<DerivedResourceType, 'credits'>;
      const haveState = Math.max(0, stateStockpile.derived[key]);
      const fromState = Math.min(need, haveState);
      const shortfall = need - fromState;
      if (fromState > 0) stateDerived[key] = fromState;
      if (shortfall > 0) {
        if (!autoProcure || !privateStockpile) {
          feasible = false;
        } else {
          const havePriv = Math.max(0, privateStockpile.derived[key]);
          if (havePriv + 1e-6 < shortfall) {
            feasible = false;
          } else {
            privDerived[key] = shortfall;
            procurementCredits += shortfall * getResourceMarketPrice('derived', key);
          }
        }
      }
    }
  }

  procurementCredits = Number(procurementCredits.toFixed(1));
  const baseCredits = cost.derived?.credits ?? 0;
  const totalStateCredits = Number((baseCredits + procurementCredits).toFixed(1));
  if (totalStateCredits > 0) {
    stateDerived.credits = totalStateCredits;
  }
  if (stateStockpile.derived.credits + 1e-6 < totalStateCredits) {
    feasible = false;
  }

  return {
    affordable: feasible,
    stateCost: {
      raw: Object.keys(stateRaw).length > 0 ? stateRaw : undefined,
      derived: Object.keys(stateDerived).length > 0 ? stateDerived : undefined,
    },
    privateCost: {
      raw: Object.keys(privRaw).length > 0 ? privRaw : undefined,
      derived: Object.keys(privDerived).length > 0 ? privDerived : undefined,
    },
    procurementCredits,
    totalStateCredits,
  };
}

export function ruinsTotal(ruins: RuinsDeposit | null): number {
  if (!ruins) return 0;
  return Number(
    (
      (ruins.credits ?? 0) +
      (ruins.steel ?? 0) +
      (ruins.fuel ?? 0) +
      (ruins.rare ?? 0) +
      (ruins.water ?? 0) +
      (ruins.food ?? 0) +
      (ruins.hitech ?? 0)
    ).toFixed(1)
  );
}

export function canAffordCost(stockpile: FactionStockpile, cost: ResourceCost): boolean {
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if ((v ?? 0) > stockpile.raw[k as RawResourceType]) return false;
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if ((v ?? 0) > stockpile.derived[k as DerivedResourceType]) return false;
    }
  }
  return true;
}

export function deductCost(stockpile: FactionStockpile, cost: ResourceCost): void {
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      stockpile.raw[k as RawResourceType] -= v ?? 0;
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      stockpile.derived[k as DerivedResourceType] -= v ?? 0;
    }
  }
}

export function refundCost(stockpile: FactionStockpile, cost: ResourceCost): void {
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      const key = k as RawResourceType;
      stockpile.raw[key] = Number((stockpile.raw[key] + (v ?? 0)).toFixed(1));
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      const key = k as DerivedResourceType;
      stockpile.derived[key] = Number((stockpile.derived[key] + (v ?? 0)).toFixed(1));
    }
  }
}

export function computeCostMaterialWeight(cost: ResourceCost): number {
  let total = 0;
  if (cost.raw) {
    for (const v of Object.values(cost.raw)) total += v ?? 0;
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (k !== 'credits') total += v ?? 0;
    }
  }
  return Math.max(4, Math.round(total / 10));
}

export interface ResolvedBuildOption {
  material: BuildMaterial;
  autoSwitched: boolean;
  buildTurns: number;
  buildingCost: ResourceCost;
  totalCost: ResourceCost;
  affordable: boolean;
  procurementCredits: number;
}

export function resolveBuildingMaterial(
  stockpile: FactionStockpile,
  def: { buildTurns: number; cost: ResourceCost; woodCost: ResourceCost },
  preferredMaterial: BuildMaterial,
  extraCost: ResourceCost = {},
  privateStockpile?: FactionStockpile,
  autoProcure = true
): ResolvedBuildOption {
  const buildOpt = (mat: BuildMaterial) => {
    const spec = getMaterialBuildSpec(def, mat);
    const totalCost = addResourceCosts(spec.cost, extraCost);
    const proc = resolveCostWithProcurement(stockpile, privateStockpile, totalCost, autoProcure);
    return {
      material: mat,
      buildTurns: spec.buildTurns,
      buildingCost: spec.cost,
      totalCost,
      affordable: proc.affordable,
      procurementCredits: proc.procurementCredits,
    };
  };
  const pref = buildOpt(preferredMaterial);
  if (pref.affordable) {
    return { ...pref, autoSwitched: false };
  }
  const altMat: BuildMaterial = preferredMaterial === 'steel' ? 'timber' : 'steel';
  const alt = buildOpt(altMat);
  if (alt.affordable) {
    return { ...alt, autoSwitched: true };
  }
  return { ...pref, autoSwitched: false };
}

export interface ResolvedHexBuildOption extends ResolvedBuildOption {
  roadPlan: ReturnType<typeof findAutoRoadPlan>;
}

export function resolveHexBuildWithRoad(
  state: GameState,
  tile: HexTile,
  def: { buildTurns: number; cost: ResourceCost; woodCost: ResourceCost },
  preferredMaterial: BuildMaterial,
  faction: number
): ResolvedHexBuildOption {
  const stockpile = state.stockpiles[faction];
  const privStock = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);
  const makeOpt = (mat: BuildMaterial) => {
    const roadPlan =
      tile.owner === faction &&
      !state.cities.some((c) => c.x === tile.x && c.y === tile.y) &&
      TERRAIN_MOVE_COST[tile.terrain] < 9
        ? findAutoRoadPlan(state, tile.x, tile.y, faction, mat)
        : { pathTiles: [], neededTiles: [], cost: {} };
    const spec = getMaterialBuildSpec(def, mat);
    const totalCost = addResourceCosts(spec.cost, roadPlan.cost);
    const proc = resolveCostWithProcurement(stockpile, privStock, totalCost, autoProcure);
    return {
      material: mat,
      buildTurns: spec.buildTurns,
      buildingCost: spec.cost,
      totalCost,
      affordable: proc.affordable,
      procurementCredits: proc.procurementCredits,
      roadPlan,
    };
  };

  const pref = makeOpt(preferredMaterial);
  if (pref.affordable) return { ...pref, autoSwitched: false };
  const altMat: BuildMaterial = preferredMaterial === 'steel' ? 'timber' : 'steel';
  const alt = makeOpt(altMat);
  if (alt.affordable) return { ...alt, autoSwitched: true };
  return { ...pref, autoSwitched: false };
}

export interface ResolvedRoadOption {
  material: BuildMaterial;
  autoSwitched: boolean;
  buildTurns: number;
  cost: ResourceCost;
  affordable: boolean;
  procurementCredits: number;
}

export function resolveRoadMaterial(
  stockpile: FactionStockpile,
  tier: RoadTier,
  preferredMaterial: BuildMaterial,
  privateStockpile?: FactionStockpile,
  autoProcure = true
): ResolvedRoadOption {
  if (tier !== 1) {
    const spec = getRoadBuildSpec(tier, 'steel');
    const proc = resolveCostWithProcurement(stockpile, privateStockpile, spec.cost, autoProcure);
    return {
      material: 'steel',
      autoSwitched: false,
      buildTurns: spec.buildTurns,
      cost: spec.cost,
      affordable: proc.affordable,
      procurementCredits: proc.procurementCredits,
    };
  }
  const prefSpec = getRoadBuildSpec(1, preferredMaterial);
  const prefProc = resolveCostWithProcurement(stockpile, privateStockpile, prefSpec.cost, autoProcure);
  if (prefProc.affordable) {
    return {
      material: preferredMaterial,
      autoSwitched: false,
      buildTurns: prefSpec.buildTurns,
      cost: prefSpec.cost,
      affordable: true,
      procurementCredits: prefProc.procurementCredits,
    };
  }
  const altMat: BuildMaterial = preferredMaterial === 'steel' ? 'timber' : 'steel';
  const altSpec = getRoadBuildSpec(1, altMat);
  const altProc = resolveCostWithProcurement(stockpile, privateStockpile, altSpec.cost, autoProcure);
  if (altProc.affordable) {
    return {
      material: altMat,
      autoSwitched: true,
      buildTurns: altSpec.buildTurns,
      cost: altSpec.cost,
      affordable: true,
      procurementCredits: altProc.procurementCredits,
    };
  }
  return {
    material: preferredMaterial,
    autoSwitched: false,
    buildTurns: prefSpec.buildTurns,
    cost: prefSpec.cost,
    affordable: false,
    procurementCredits: prefProc.procurementCredits,
  };
}

export function resolveUpgradeMaterial(
  stockpile: FactionStockpile,
  type: HexBuildingType,
  currentLevel: HexBuildingLevel,
  preferredMaterial: BuildMaterial,
  privateStockpile?: FactionStockpile,
  autoProcure = true
): ResolvedBuildOption | null {
  if (currentLevel >= MAX_HEX_LEVEL) return null;
  const targetLevel = (currentLevel + 1) as HexUpgradeLevel;
  const baseDef = HEX_BUILDING_DEFS[type];
  const scaledDef = {
    buildTurns: HEX_UPGRADE_TURNS[targetLevel],
    cost: multiplyResourceCost(baseDef.cost, HEX_UPGRADE_COST_MULT[targetLevel]),
    woodCost: multiplyResourceCost(baseDef.woodCost, HEX_UPGRADE_COST_MULT[targetLevel]),
  };
  return resolveBuildingMaterial(
    stockpile,
    scaledDef,
    preferredMaterial,
    {},
    privateStockpile,
    autoProcure
  );
}



export interface NationalizeResolution {
  mode: 'convert' | 'merge_upgrade' | 'merge_absorb';
  partnerBuildingId?: string;
  partnerLevel?: HexBuildingLevel;
  targetLevel: HexBuildingLevel;
  remMult: number;
  material: BuildMaterial;
  autoSwitched: boolean;
  buildTurns: number;
  buyoutCost: number;
  upgradeCost: ResourceCost;
  totalCost: ResourceCost;
  procurementCredits: number;
  affordable: boolean;
  blockedReason?: string;
}

export function resolveNationalizeHex(
  state: GameState,
  tile: HexTile,
  privBuilding: HexBuilding,
  preferredMaterial: BuildMaterial = 'steel',
  faction: number = state.currentFaction
): NationalizeResolution {
  const stockpile = state.stockpiles[faction];
  const privStock = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);
  const buyoutCost = Math.round(PRIVATE_POOL_BUILD_COST[privBuilding.type] * privBuilding.level * 1.15);

  const pubPartner = tile.buildings.find(
    (b) =>
      b.id !== privBuilding.id &&
      b.ownership === 'public' &&
      b.type === privBuilding.type &&
      (b.type !== 'deep_extractor' || b.resource === privBuilding.resource)
  );

  const pendingSameType = tile.buildingProjects.some(
    (p) =>
      p.buildingType === privBuilding.type &&
      p.ownership !== 'private' &&
      (p.kind === 'building' || (pubPartner && p.kind === 'upgrade' && p.targetBuildingId === pubPartner.id))
  );

  if (!pubPartner) {
    if (pendingSameType) {
      return {
        mode: 'convert',
        targetLevel: privBuilding.level,
        remMult: 0,
        material: preferredMaterial,
        autoSwitched: false,
        buildTurns: 0,
        buyoutCost,
        upgradeCost: {},
        totalCost: { derived: { credits: buyoutCost } },
        procurementCredits: 0,
        affordable: false,
        blockedReason: 'Идёт строительство гос. версии этой постройки',
      };
    }
    return {
      mode: 'convert',
      targetLevel: privBuilding.level,
      remMult: 0,
      material: preferredMaterial,
      autoSwitched: false,
      buildTurns: 0,
      buyoutCost,
      upgradeCost: {},
      totalCost: { derived: { credits: buyoutCost } },
      procurementCredits: 0,
      affordable: stockpile.derived.credits >= buyoutCost,
    };
  }

  if (pubPartner.demolishPending) {
    return {
      mode: pubPartner.level >= MAX_HEX_LEVEL ? 'merge_absorb' : 'merge_upgrade',
      partnerBuildingId: pubPartner.id,
      partnerLevel: pubPartner.level,
      targetLevel: pubPartner.level,
      remMult: 0,
      material: preferredMaterial,
      autoSwitched: false,
      buildTurns: 0,
      buyoutCost,
      upgradeCost: {},
      totalCost: { derived: { credits: buyoutCost } },
      procurementCredits: 0,
      affordable: false,
      blockedReason: 'Гос. постройка намечена под снос',
    };
  }

  if (pendingSameType) {
    const baseLv = Math.max(pubPartner.level, privBuilding.level) as HexBuildingLevel;
    const tgtLv = Math.min(MAX_HEX_LEVEL, baseLv + 1) as HexBuildingLevel;
    return {
      mode: pubPartner.level >= MAX_HEX_LEVEL ? 'merge_absorb' : 'merge_upgrade',
      partnerBuildingId: pubPartner.id,
      partnerLevel: pubPartner.level,
      targetLevel: tgtLv,
      remMult: 0,
      material: preferredMaterial,
      autoSwitched: false,
      buildTurns: 0,
      buyoutCost,
      upgradeCost: {},
      totalCost: { derived: { credits: buyoutCost } },
      procurementCredits: 0,
      affordable: false,
      blockedReason: 'Гос. постройка уже модернизируется',
    };
  }

  if (pubPartner.level >= MAX_HEX_LEVEL) {
    return {
      mode: 'merge_absorb',
      partnerBuildingId: pubPartner.id,
      partnerLevel: pubPartner.level,
      targetLevel: MAX_HEX_LEVEL,
      remMult: 0,
      material: preferredMaterial,
      autoSwitched: false,
      buildTurns: 0,
      buyoutCost,
      upgradeCost: {},
      totalCost: { derived: { credits: buyoutCost } },
      procurementCredits: 0,
      affordable: stockpile.derived.credits >= buyoutCost,
    };
  }

  const baseLevel = Math.max(pubPartner.level, privBuilding.level) as HexBuildingLevel;
  const targetLevel = Math.min(MAX_HEX_LEVEL, baseLevel + 1) as HexUpgradeLevel;
  const investedMult =
    CUMULATIVE_HEX_LEVEL_MULT[pubPartner.level] + CUMULATIVE_HEX_LEVEL_MULT[privBuilding.level];
  const remMult = Number(Math.max(0, CUMULATIVE_HEX_LEVEL_MULT[targetLevel] - investedMult).toFixed(2));

  if (remMult <= 0) {
    return {
      mode: 'merge_absorb',
      partnerBuildingId: pubPartner.id,
      partnerLevel: pubPartner.level,
      targetLevel,
      remMult: 0,
      material: preferredMaterial,
      autoSwitched: false,
      buildTurns: 0,
      buyoutCost,
      upgradeCost: {},
      totalCost: { derived: { credits: buyoutCost } },
      procurementCredits: 0,
      affordable: stockpile.derived.credits >= buyoutCost,
    };
  }

  const baseDef = HEX_BUILDING_DEFS[privBuilding.type];
  const makeOpt = (mat: BuildMaterial) => {
    const spec = getMaterialBuildSpec(baseDef, mat);
    const upgradeCost = multiplyResourceCost(spec.cost, remMult);
    const totalCost = addResourceCosts({ derived: { credits: buyoutCost } }, upgradeCost);
    const proc = resolveCostWithProcurement(stockpile, privStock, totalCost, autoProcure);
    return {
      material: mat,
      buildTurns: getHexUpgradeTurns(targetLevel, mat),
      upgradeCost,
      totalCost,
      procurementCredits: proc.procurementCredits,
      affordable: proc.affordable,
    };
  };

  const pref = makeOpt(preferredMaterial);
  if (pref.affordable) {
    return {
      mode: 'merge_upgrade',
      partnerBuildingId: pubPartner.id,
      partnerLevel: pubPartner.level,
      targetLevel,
      remMult,
      buyoutCost,
      ...pref,
      autoSwitched: false,
    };
  }
  const altMat: BuildMaterial = preferredMaterial === 'steel' ? 'timber' : 'steel';
  const alt = makeOpt(altMat);
  if (alt.affordable) {
    return {
      mode: 'merge_upgrade',
      partnerBuildingId: pubPartner.id,
      partnerLevel: pubPartner.level,
      targetLevel,
      remMult,
      buyoutCost,
      ...alt,
      autoSwitched: true,
    };
  }
  return {
    mode: 'merge_upgrade',
    partnerBuildingId: pubPartner.id,
    partnerLevel: pubPartner.level,
    targetLevel,
    remMult,
    buyoutCost,
    ...pref,
    autoSwitched: false,
  };
}

export function getActiveCityBuildings(city: City, type: City['construction'] extends infer _ ? keyof City['buildings'] : never): number {
  const total = city.buildings[type] ?? 0;
  const paused = city.pausedBuildings?.[type] ?? 0;
  const activeCount = Math.max(0, total - paused);
  return Number((activeCount * getCityBuildingRate(city, type)).toFixed(2));
}

export function getCityPopCap(city: City): number {
  return Math.round(8000 + getActiveCityBuildings(city, 'housing') * 8000);
}

export function formatPop(n: number): string {
  return Math.round(n).toLocaleString('ru-RU');
}

export function computeCityCivTier(city: City): CivTier {
  const b = city.buildings;
  const total =
    b.housing +
    b.hospital +
    b.security_hq +
    b.entertainment_hub +
    b.city_logistics +
    b.hitech_fab +
    b.power_grid;
  const socialDistinct =
    (b.hospital > 0 ? 1 : 0) +
    (b.security_hq > 0 ? 1 : 0) +
    (b.entertainment_hub > 0 ? 1 : 0);

  if (total >= 9 && b.hitech_fab >= 1 && socialDistinct === 3) return 3;
  if (total >= 6 && socialDistinct >= 2) return 2;
  if (total >= 4 && socialDistinct >= 1) return 1;
  return 0;
}

export function isBuildingUnlocked(
  state: GameState,
  faction: number,
  type: HexBuildingType
): boolean {
  const lock = HEX_BUILDING_DEFS[type].techLock;
  if (!lock || !RESEARCH_ENABLED) return true;
  return state.research?.[faction]?.includes(lock) ?? false;
}

export function getWaterPumpSource(
  state: GameState,
  tile: HexTile,
  riverSet?: Set<string>
): 'aquifer' | 'river' | 'sea' | null {
  if (tile.deposit?.type === 'water' && tile.deposit.reserves > 0) return 'aquifer';
  const rSet = riverSet ?? new Set(state.riverEdges);
  if (tileHasRiver(rSet, tile.x, tile.y, state.width, state.height)) return 'river';
  if (tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height)) return 'sea';
  return null;
}

interface RegionLaborAllocation {
  availableWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  publicWorkers: number;
  privateWorkers: number;
  unemployed: number;
  openJobs: number;
  publicWorkforceRatio: number;
  privateWorkforceRatio: number;
  privateWage: number;
  maxAffordablePrivateWage: number;
  laborCompetition: boolean;
}

function allocateCompetitiveWorkers(
  availableWorkers: number,
  publicJobsNeeded: number,
  privateJobsNeeded: number,
  publicWage: number,
  privateWage: number
): { publicWorkers: number; privateWorkers: number } {
  const totalNeeded = publicJobsNeeded + privateJobsNeeded;
  if (totalNeeded <= 0) return { publicWorkers: 0, privateWorkers: 0 };
  if (totalNeeded <= availableWorkers) {
    return { publicWorkers: publicJobsNeeded, privateWorkers: privateJobsNeeded };
  }
  if (privateJobsNeeded <= 0 || privateWage <= 0) {
    const pub = Math.min(availableWorkers, publicJobsNeeded);
    return {
      publicWorkers: pub,
      privateWorkers: Math.min(availableWorkers - pub, privateJobsNeeded),
    };
  }
  if (publicJobsNeeded <= 0 || publicWage <= 0) {
    const priv = Math.min(availableWorkers, privateJobsNeeded);
    return {
      publicWorkers: Math.min(availableWorkers - priv, publicJobsNeeded),
      privateWorkers: priv,
    };
  }

  const pubPower = Math.pow(Math.max(1, publicWage), 3) * publicJobsNeeded;
  const privPower = Math.pow(Math.max(0.5, privateWage), 3) * privateJobsNeeded;
  const sumPower = Math.max(1e-6, pubPower + privPower);

  let pub = Math.round(availableWorkers * (pubPower / sumPower));
  let priv = availableWorkers - pub;
  if (pub > publicJobsNeeded) {
    priv += pub - publicJobsNeeded;
    pub = publicJobsNeeded;
  }
  if (priv > privateJobsNeeded) {
    pub += priv - privateJobsNeeded;
    priv = privateJobsNeeded;
  }
  pub = Math.min(publicJobsNeeded, Math.max(0, pub));
  priv = Math.min(privateJobsNeeded, Math.max(0, availableWorkers - pub));
  return { publicWorkers: pub, privateWorkers: priv };
}

function computeRegionLabor(
  city: City,
  regionTiles: HexTile[],
  estPrivateWageBudget: number
): RegionLaborAllocation {
  const availableWorkers = Math.round(city.pop * WORKFORCE_PARTICIPATION);
  let publicJobsNeeded = Math.round(
    (getActiveCityBuildings(city, 'hospital') +
      getActiveCityBuildings(city, 'security_hq') +
      getActiveCityBuildings(city, 'entertainment_hub') +
      getActiveCityBuildings(city, 'city_logistics') +
      getActiveCityBuildings(city, 'hitech_fab') +
      getActiveCityBuildings(city, 'power_grid')) *
      WORKERS_PER_CITY_BUILDING
  );

  let privateJobsNeeded = 0;
  for (const t of regionTiles) {
    for (const b of t.buildings) {
      const rate = getHexBuildingRate(b);
      if (rate <= 0) continue;
      const jobs = Math.round(getHexBuildingWorkers(b.type, b.level) * rate);
      if (b.ownership === 'private') {
        privateJobsNeeded += jobs;
      } else {
        publicJobsNeeded += jobs;
      }
    }
  }

  const totalNeeded = publicJobsNeeded + privateJobsNeeded;
  const laborCompetition =
    totalNeeded > availableWorkers && publicJobsNeeded > 0 && privateJobsNeeded > 0;

  const maxWageBudget = Math.max(0, estPrivateWageBudget);
  let privateWage = 0;
  let maxAffordablePrivateWage = 0;
  let publicWorkers = 0;
  let privateWorkers = 0;

  if (privateJobsNeeded === 0) {
    const alloc = allocateCompetitiveWorkers(
      availableWorkers,
      publicJobsNeeded,
      0,
      city.policy.publicWage,
      0
    );
    publicWorkers = alloc.publicWorkers;
    privateWorkers = 0;
  } else {
    const maxAtFull = maxWageBudget / Math.max(0.1, privateJobsNeeded / 1000);
    let lo = 0;
    let hi = Math.max(60, city.policy.publicWage + 20, maxAtFull);
    for (let iter = 0; iter < 18; iter++) {
      const mid = (lo + hi) / 2;
      const testAlloc = allocateCompetitiveWorkers(
        availableWorkers,
        publicJobsNeeded,
        privateJobsNeeded,
        city.policy.publicWage,
        mid
      );
      const cost = (testAlloc.privateWorkers / 1000) * mid;
      if (cost <= maxWageBudget + 1e-6) {
        lo = mid;
      } else {
        hi = mid;
      }
    }
    maxAffordablePrivateWage = Number(lo.toFixed(1));

    const marketBase = Math.min(
      BASE_PRIVATE_WAGE,
      Math.max(14, 15 + ((city.privateEco.privateConfidence - 50) / 50) * 7)
    );

    if (!laborCompetition) {
      privateWage = Number(Math.min(marketBase, maxAffordablePrivateWage).toFixed(1));
    } else {
      const shortageRatio = Math.min(
        1,
        (totalNeeded - availableWorkers) / Math.max(1000, totalNeeded)
      );
      const bidPremium = 2 + Math.round(shortageRatio * 7);
      const targetBid = Math.max(marketBase, city.policy.publicWage + bidPremium);
      privateWage = Number(Math.min(targetBid, maxAffordablePrivateWage).toFixed(1));
    }

    const finalAlloc = allocateCompetitiveWorkers(
      availableWorkers,
      publicJobsNeeded,
      privateJobsNeeded,
      city.policy.publicWage,
      privateWage
    );
    publicWorkers = finalAlloc.publicWorkers;
    privateWorkers = finalAlloc.privateWorkers;
  }

  const unemployed = Math.max(0, availableWorkers - publicWorkers - privateWorkers);
  const openJobs = Math.max(0, totalNeeded - availableWorkers);
  const publicWorkforceRatio =
    publicJobsNeeded > 0 ? Math.max(0, Math.min(1, publicWorkers / publicJobsNeeded)) : 1;
  const privateWorkforceRatio =
    privateJobsNeeded > 0 ? Math.max(0, Math.min(1, privateWorkers / privateJobsNeeded)) : 1;

  return {
    availableWorkers,
    publicJobsNeeded,
    privateJobsNeeded,
    publicWorkers,
    privateWorkers,
    unemployed,
    openJobs,
    publicWorkforceRatio,
    privateWorkforceRatio,
    privateWage,
    maxAffordablePrivateWage,
    laborCompetition,
  };
}

export interface RecyclerYield {
  credits: number;
  steel: number;
  fuel: number;
  rare: number;
  water: number;
  food: number;
  hitech: number;
  total: number;
  lisEff: number;
}

export function computeRecyclerForecast(
  tile: HexTile,
  building: HexBuilding,
  logistics: LogisticsSnapshot,
  energyRatio: number,
  workforceRatio: number
): RecyclerYield {
  const rate = getHexBuildingRate(building);
  if (rate <= 0 || building.type !== 'recycler' || !tile.ruins) {
    return {
      credits: 0,
      steel: 0,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      total: 0,
      lisEff: 1,
    };
  }
  const rem = ruinsTotal(tile.ruins);
  if (rem <= 0) {
    return {
      credits: 0,
      steel: 0,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      total: 0,
      lisEff: 1,
    };
  }
  const logi = logistics.hexes[hexKey(tile.x, tile.y)];
  const lisEff = logi ? logi.efficiency : 0;
  const def = HEX_BUILDING_DEFS.recycler;
  const potential =
    def.baseOutput * getHexLevelOutputMult(building.level) * rate * energyRatio * workforceRatio;
  const delivered = Math.min(rem, potential * lisEff);
  if (delivered <= 0) {
    return {
      credits: 0,
      steel: 0,
      fuel: 0,
      rare: 0,
      water: 0,
      food: 0,
      hitech: 0,
      total: 0,
      lisEff,
    };
  }

  const c = Math.min(
    tile.ruins.credits ?? 0,
    Number((delivered * ((tile.ruins.credits ?? 0) / rem)).toFixed(1))
  );
  const st = Math.min(
    tile.ruins.steel ?? 0,
    Number((delivered * ((tile.ruins.steel ?? 0) / rem)).toFixed(1))
  );
  const fu = Math.min(
    tile.ruins.fuel ?? 0,
    Number((delivered * ((tile.ruins.fuel ?? 0) / rem)).toFixed(1))
  );
  const r = Math.min(
    tile.ruins.rare ?? 0,
    Number((delivered * ((tile.ruins.rare ?? 0) / rem)).toFixed(1))
  );
  const w = Math.min(
    tile.ruins.water ?? 0,
    Number((delivered * ((tile.ruins.water ?? 0) / rem)).toFixed(1))
  );
  const fo = Math.min(
    tile.ruins.food ?? 0,
    Number((delivered * ((tile.ruins.food ?? 0) / rem)).toFixed(1))
  );
  const ht = Math.min(
    tile.ruins.hitech ?? 0,
    Number((delivered * ((tile.ruins.hitech ?? 0) / rem)).toFixed(1))
  );
  const total = Number((c + st + fu + r + w + fo + ht).toFixed(1));
  return {
    credits: c,
    steel: st,
    fuel: fu,
    rare: r,
    water: w,
    food: fo,
    hitech: ht,
    total,
    lisEff,
  };
}

export function computeHexExtractionForecast(
  tile: HexTile,
  building: HexBuilding,
  state: GameState,
  logistics: LogisticsSnapshot,
  energyRatio: number,
  workforceRatio: number,
  waterBonus: number,
  riverSet?: Set<string>
): { potential: number; delivered: number; lostToLogistics: number; lisEff: number } {
  const rate = getHexBuildingRate(building);
  if (rate <= 0) {
    return { potential: 0, delivered: 0, lostToLogistics: 0, lisEff: 1 };
  }
  const rSet = riverSet ?? new Set(state.riverEdges);
  const def = HEX_BUILDING_DEFS[building.type];
  const logi = logistics.hexes[hexKey(tile.x, tile.y)];
  const lisEff = logi ? logi.efficiency : 0;

  const levelMult = getHexLevelOutputMult(building.level);
  let potential = 0;
  if (building.type === 'sawmill' && tile.terrain === 2) {
    const adjForests = getNeighbors(tile.x, tile.y, state.width, state.height).filter(
      ([nx, ny]) => state.tiles[ny * state.width + nx].terrain === 2
    ).length;
    const forestBonus = 1 + adjForests * 0.12;
    potential =
      def.baseOutput * levelMult * forestBonus * rate * energyRatio * workforceRatio;
  } else if (building.type === 'water_pump') {
    const src = getWaterPumpSource(state, tile, rSet);
    if (!src) return { potential: 0, delivered: 0, lostToLogistics: 0, lisEff };
    if (src === 'aquifer' && tile.deposit) {
      const richMult = RICHNESS_MULT[tile.deposit.richness];
      const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
      potential = Math.min(
        tile.deposit.reserves,
        def.baseOutput * richMult * diffMult * levelMult * rate * energyRatio * workforceRatio
      );
    } else {
      // River edge & Sea coast pump at uniform baseOutput (unlimited water source)
      potential = def.baseOutput * levelMult * rate * energyRatio * workforceRatio;
    }
  } else if (building.type === 'glacier_water_pump') {
    if (tile.terrain !== 7) return { potential: 0, delivered: 0, lostToLogistics: 0, lisEff };
    potential = def.baseOutput * levelMult * rate * energyRatio * workforceRatio;
  } else if (building.type === 'wind_catcher') {
    // Atmospheric moisture is unlimited on any land hex
    potential = def.baseOutput * levelMult * rate * energyRatio * workforceRatio;
  } else if (
    building.type === 'deep_extractor' &&
    building.resource &&
    building.resource !== 'timber'
  ) {
    potential =
      def.baseOutput *
      (DEEP_EXTRACTOR_YIELD[building.resource] ?? 0) *
      levelMult *
      rate *
      energyRatio *
      workforceRatio;
  } else if (building.type === 'recycler') {
    const rec = computeRecyclerForecast(tile, building, logistics, energyRatio, workforceRatio);
    return {
      potential: rec.total,
      delivered: rec.total,
      lostToLogistics: 0,
      lisEff: rec.lisEff,
    };
  } else if (def.depositRequired && tile.deposit) {
    if (tile.deposit.reserves <= 0) {
      return { potential: 0, delivered: 0, lostToLogistics: 0, lisEff };
    }
    const richMult = RICHNESS_MULT[tile.deposit.richness];
    const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
    potential =
      def.baseOutput *
      richMult *
      diffMult *
      levelMult *
      rate *
      energyRatio *
      workforceRatio;
    potential = Math.min(tile.deposit.reserves, potential);
  } else if (building.type === 'farm') {
    const fert = TERRAIN_FERTILITY[tile.terrain];
    const onRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
    const hasLocalWater =
      onRiver ||
      state.tiles.some(
        (n) =>
          hexDistance(tile.x, tile.y, n.x, n.y, state.width) <= 1 &&
          (n.terrain === 0 || n.deposit?.type === 'water')
      );
    const localWaterMult = onRiver ? 1.25 : hasLocalWater ? 1.15 : 1.0;
    const effectiveWaterBonus = onRiver ? Math.max(1.15, waterBonus) : waterBonus;
    potential =
      def.baseOutput *
      levelMult *
      fert *
      rate *
      workforceRatio *
      Math.max(0.5, energyRatio * 0.3 + 0.7) *
      effectiveWaterBonus *
      localWaterMult;
  }

  const delivered = potential * lisEff;
  const lostToLogistics = Math.max(0, potential - delivered);
  return {
    potential: Number(potential.toFixed(1)),
    delivered: Number(delivered.toFixed(1)),
    lostToLogistics: Number(lostToLogistics.toFixed(1)),
    lisEff,
  };
}

export interface ResourceFlowToken {
  label: string;
  direction: 'in' | 'out';
}

export interface HexBuildingPreview {
  outputText: string;
  factorsText: string;
  quality: 'good' | 'mid' | 'poor';
  flows: ResourceFlowToken[];
  workers: number;
  note?: string;
}

const fmtFlowNum = (n: number): string =>
  Number.isInteger(n) ? n.toString() : n.toFixed(1);

export function getHexBuildingPreview(
  state: GameState,
  tile: HexTile,
  buildingType: HexBuildingType,
  waterBonus = 1,
  resource?: RawResourceType
): HexBuildingPreview {
  const def = HEX_BUILDING_DEFS[buildingType];
  const rSet = new Set(state.riverEdges);
  const workers = getHexBuildingWorkers(buildingType, 1);
  const energyFlow: ResourceFlowToken[] =
    def.energyNeed > 0 ? [{ label: `−${def.energyNeed} Эн`, direction: 'out' }] : [];

  if (buildingType === 'deep_extractor') {
    const r = resource && resource !== 'timber' ? resource : 'iron';
    const est = Number((def.baseOutput * (DEEP_EXTRACTOR_YIELD[r] ?? 1)).toFixed(1));
    const sym = RAW_RESOURCE_META[r].symbol;
    return {
      outputText: `+${fmtFlowNum(est)} ${sym}`,
      factorsText: 'Неисчерпаемо',
      quality: 'mid',
      flows: [{ label: `+${fmtFlowNum(est)} ${sym}`, direction: 'in' }, ...energyFlow],
      workers,
      note: 'Неисчерпаемо',
    };
  }

  if (buildingType === 'farm') {
    const fert = TERRAIN_FERTILITY[tile.terrain];
    const onRiver = tileHasRiver(rSet, tile.x, tile.y, state.width, state.height);
    const hasLocalWater =
      onRiver ||
      state.tiles.some(
        (n) =>
          hexDistance(tile.x, tile.y, n.x, n.y, state.width) <= 1 &&
          (n.terrain === 0 || n.deposit?.type === 'water')
      );
    const localWaterMult = onRiver ? 1.25 : hasLocalWater ? 1.15 : 1.0;
    const effectiveWaterBonus = onRiver ? Math.max(1.15, waterBonus) : waterBonus;
    const est = Number((def.baseOutput * fert * localWaterMult * effectiveWaterBonus).toFixed(1));
    const fertPct = Math.round(fert * 100);
    const waterNote = onRiver
      ? 'Река (полив)'
      : hasLocalWater
        ? 'Вода рядом'
        : waterBonus > 1.05
          ? 'Полив +30%'
          : waterBonus < 0.95
            ? 'Дефицит H₂O'
            : '';
    const note = waterNote ? `Плод. ${fertPct}% · ${waterNote}` : `Плод. ${fertPct}%`;
    return {
      outputText: `+${fmtFlowNum(est)} Еда`,
      factorsText: note,
      quality: est >= 32 ? 'good' : est >= 18 ? 'mid' : 'poor',
      flows: [{ label: `+${fmtFlowNum(est)} Еда`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  if (buildingType === 'glacier_water_pump') {
    if (tile.terrain !== 7) {
      return {
        outputText: 'Нет ледника',
        factorsText: 'Строится только на ледниках (полюса)',
        quality: 'poor',
        flows: energyFlow,
        workers,
        note: 'Нет ледника',
      };
    }
    return {
      outputText: `+${fmtFlowNum(def.baseOutput)} H₂O`,
      factorsText: 'Ледник (беск.)',
      quality: 'good',
      flows: [{ label: `+${fmtFlowNum(def.baseOutput)} H₂O`, direction: 'in' }, ...energyFlow],
      workers,
      note: 'Ледник (беск.)',
    };
  }

  if (buildingType === 'wind_catcher') {
    const note = 'Атмосфера (беск.)';
    return {
      outputText: `+${fmtFlowNum(def.baseOutput)} H₂O`,
      factorsText: note,
      quality: 'mid',
      flows: [{ label: `+${fmtFlowNum(def.baseOutput)} H₂O`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  if (buildingType === 'solar_panel') {
    const est = def.energyProd ?? 0;
    return {
      outputText: `+${fmtFlowNum(est)} Эн`,
      factorsText: 'Неисчерпаемо · без топлива',
      quality: 'good',
      flows: [{ label: `+${fmtFlowNum(est)} Эн`, direction: 'in' }],
      workers,
      note: 'Неисчерпаемо',
    };
  }

  if (buildingType === 'water_pump') {
    const src = getWaterPumpSource(state, tile, rSet);
    if (src === 'aquifer' && tile.deposit) {
      const richMult = RICHNESS_MULT[tile.deposit.richness];
      const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
      const est = Number((def.baseOutput * richMult * diffMult).toFixed(1));
      const note = `Скважина · ×${(richMult * diffMult).toFixed(2)}`;
      return {
        outputText: `+${fmtFlowNum(est)} H₂O`,
        factorsText: note,
        quality: richMult * diffMult >= 1.1 ? 'good' : 'mid',
        flows: [{ label: `+${fmtFlowNum(est)} H₂O`, direction: 'in' }, ...energyFlow],
        workers,
        note,
      };
    }
    if (src === 'river' || src === 'sea') {
      const note = src === 'river' ? 'Река (беск.)' : 'Море (беск.)';
      return {
        outputText: `+${fmtFlowNum(def.baseOutput)} H₂O`,
        factorsText: note,
        quality: 'good',
        flows: [{ label: `+${fmtFlowNum(def.baseOutput)} H₂O`, direction: 'in' }, ...energyFlow],
        workers,
        note,
      };
    }
    return {
      outputText: 'Нет воды',
      factorsText: 'Нужна река, море или скважина',
      quality: 'poor',
      flows: energyFlow,
      workers,
      note: 'Нет источника',
    };
  }

  if (buildingType === 'recycler') {
    const rem = ruinsTotal(tile.ruins);
    if (rem <= 0 || !tile.ruins) {
      return {
        outputText: 'Истощено',
        factorsText: 'Нет руин',
        quality: 'poor',
        flows: energyFlow,
        workers,
        note: 'Истощено',
      };
    }
    const deliv = Math.min(rem, def.baseOutput);
    const c = Number((deliv * ((tile.ruins.credits ?? 0) / rem)).toFixed(1));
    const st = Number((deliv * ((tile.ruins.steel ?? 0) / rem)).toFixed(1));
    const fu = Number((deliv * ((tile.ruins.fuel ?? 0) / rem)).toFixed(1));
    const r = Number((deliv * ((tile.ruins.rare ?? 0) / rem)).toFixed(1));
    const w = Number((deliv * ((tile.ruins.water ?? 0) / rem)).toFixed(1));
    const fo = Number((deliv * ((tile.ruins.food ?? 0) / rem)).toFixed(1));
    const ht = Number((deliv * ((tile.ruins.hitech ?? 0) / rem)).toFixed(1));
    const flows: ResourceFlowToken[] = [
      ...(c > 0 ? [{ label: `+${fmtFlowNum(c)} Кред`, direction: 'in' as const }] : []),
      ...(st > 0 ? [{ label: `+${fmtFlowNum(st)} Сталь`, direction: 'in' as const }] : []),
      ...(fu > 0 ? [{ label: `+${fmtFlowNum(fu)} Топл`, direction: 'in' as const }] : []),
      ...(r > 0 ? [{ label: `+${fmtFlowNum(r)} La`, direction: 'in' as const }] : []),
      ...(w > 0 ? [{ label: `+${fmtFlowNum(w)} H₂O`, direction: 'in' as const }] : []),
      ...(fo > 0 ? [{ label: `+${fmtFlowNum(fo)} Еда`, direction: 'in' as const }] : []),
      ...(ht > 0 ? [{ label: `+${fmtFlowNum(ht)} HiTech`, direction: 'in' as const }] : []),
      ...energyFlow,
    ];
    return {
      outputText: `+${fmtFlowNum(deliv)} сумм.`,
      factorsText: `Остаток руин: ${rem} (до ${fmtFlowNum(deliv)}/ход суммарно)`,
      quality: 'good',
      flows,
      workers,
      note: `Руины: ${rem}`,
    };
  }

  if (buildingType === 'sawmill') {
    const adjForests = getNeighbors(tile.x, tile.y, state.width, state.height).filter(
      ([nx, ny]) => state.tiles[ny * state.width + nx].terrain === 2
    ).length;
    const bonusPct = adjForests * 12;
    const est = Number((def.baseOutput * (1 + adjForests * 0.12)).toFixed(1));
    const note = adjForests > 0 ? `Леса рядом: +${bonusPct}%` : 'Базовый лес';
    return {
      outputText: `+${fmtFlowNum(est)} Др`,
      factorsText: note,
      quality: adjForests >= 2 ? 'good' : 'mid',
      flows: [{ label: `+${fmtFlowNum(est)} Др`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  if (def.depositRequired && tile.deposit) {
    const richMult = RICHNESS_MULT[tile.deposit.richness];
    const diffMult = DIFFICULTY_MULT[tile.deposit.difficulty];
    const est = Number((def.baseOutput * richMult * diffMult).toFixed(1));
    const sym = RAW_RESOURCE_META[tile.deposit.type].symbol;
    const note = `Запас ×${richMult} · Сложн. ×${diffMult}`;
    return {
      outputText: `+${fmtFlowNum(est)} ${sym}`,
      factorsText: note,
      quality: richMult * diffMult >= 1.2 ? 'good' : richMult * diffMult >= 0.8 ? 'mid' : 'poor',
      flows: [{ label: `+${fmtFlowNum(est)} ${sym}`, direction: 'in' }, ...energyFlow],
      workers,
      note,
    };
  }

  switch (buildingType) {
    case 'truck_station':
      return {
        outputText: '+80 Лог',
        factorsText: 'Сеть дорог',
        quality: 'good',
        flows: [
          { label: '+80 Лог', direction: 'in' },
          { label: '−4 Топл', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'depot':
      return {
        outputText: '+30 Лог',
        factorsText: 'Снабжение R=4',
        quality: 'good',
        flows: [{ label: '+30 Лог', direction: 'in' }, ...energyFlow],
        workers,
        note: 'Снабж. R=4',
      };
    case 'wood_power':
      return {
        outputText: '+8 Эн',
        factorsText: 'Дровяная ТЭС',
        quality: 'mid',
        flows: [
          { label: '+8 Эн', direction: 'in' },
          { label: '−16 Др', direction: 'out' },
          { label: '−4 H₂O', direction: 'out' },
        ],
        workers,
      };
    case 'coal_power':
      return {
        outputText: '+14 Эн',
        factorsText: 'Угольная ТЭС',
        quality: 'good',
        flows: [
          { label: '+14 Эн', direction: 'in' },
          { label: '−12 C', direction: 'out' },
          { label: '−4 H₂O', direction: 'out' },
        ],
        workers,
      };
    case 'nuclear_plant':
      return {
        outputText: '+38 Эн',
        factorsText: 'АЭС',
        quality: 'good',
        flows: [
          { label: '+38 Эн', direction: 'in' },
          { label: '−8 U', direction: 'out' },
          { label: '−16 H₂O', direction: 'out' },
        ],
        workers,
      };
    case 'steel_mill':
      return {
        outputText: '+24 Сталь',
        factorsText: 'Металлургия',
        quality: 'good',
        flows: [
          { label: '+24 Сталь', direction: 'in' },
          { label: '−16 Fe', direction: 'out' },
          { label: '−8 C', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'refinery':
      return {
        outputText: '+24 Топл',
        factorsText: 'Переработка нефти',
        quality: 'good',
        flows: [
          { label: '+24 Топл', direction: 'in' },
          { label: '−16 CH', direction: 'out' },
          { label: '−4 H₂O', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'biofuel_plant':
      return {
        outputText: '+12 Топл',
        factorsText: 'Биопереработка еды',
        quality: 'mid',
        flows: [
          { label: '+12 Топл', direction: 'in' },
          { label: '−36 Еда', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'ammo_plant':
      return {
        outputText: '+12 Боепр',
        factorsText: 'Производство боеприпасов',
        quality: 'good',
        flows: [
          { label: '+12 Боепр', direction: 'in' },
          { label: '−8 Сталь', direction: 'out' },
          ...energyFlow,
        ],
        workers,
      };
    case 'outpost':
      return {
        outputText: '+25% Защ',
        factorsText: 'Граница и обзор',
        quality: 'good',
        flows: [
          { label: '+25% Защ', direction: 'in' },
          { label: '+6 Безоп', direction: 'in' },
        ],
        workers,
      };
    default:
      return {
        outputText: `+${def.baseOutput}`,
        factorsText: def.description,
        quality: 'mid',
        flows: [{ label: `+${def.baseOutput}`, direction: 'in' }, ...energyFlow],
        workers,
      };
  }
}

export function getExistingHexBuildingFlows(
  tile: HexTile,
  b: HexBuilding,
  deliveredOutput?: number,
  runRatio = 1
): ResourceFlowToken[] {
  const lvl = b.level;
  const outMult = getHexLevelOutputMult(lvl);
  const def = HEX_BUILDING_DEFS[b.type];
  const rate = getHexBuildingRate(b);
  const scale = rate * runRatio;
  const energyOut: ResourceFlowToken[] =
    def.energyNeed > 0
      ? [{ label: `−${fmtFlowNum(Number((def.energyNeed * lvl * rate).toFixed(1)))} Эн`, direction: 'out' }]
      : [];

  if (b.type === 'steel_mill') {
    return [
      { label: `+${fmtFlowNum(Number((24 * outMult * scale).toFixed(1)))} Сталь`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((16 * outMult * scale).toFixed(1)))} Fe`, direction: 'out' },
      { label: `−${fmtFlowNum(Number((8 * outMult * scale).toFixed(1)))} C`, direction: 'out' },
      ...energyOut,
    ];
  }
  if (b.type === 'refinery') {
    return [
      { label: `+${fmtFlowNum(Number((24 * outMult * scale).toFixed(1)))} Топл`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((16 * outMult * scale).toFixed(1)))} CH`, direction: 'out' },
      { label: `−${fmtFlowNum(Number((4 * outMult * scale).toFixed(1)))} H₂O`, direction: 'out' },
      ...energyOut,
    ];
  }
  if (b.type === 'biofuel_plant') {
    return [
      { label: `+${fmtFlowNum(Number((12 * outMult * scale).toFixed(1)))} Топл`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((36 * outMult * scale).toFixed(1)))} Еда`, direction: 'out' },
      ...energyOut,
    ];
  }
  if (b.type === 'ammo_plant') {
    return [
      { label: `+${fmtFlowNum(Number((12 * outMult * scale).toFixed(1)))} Боепр`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((8 * outMult * scale).toFixed(1)))} Сталь`, direction: 'out' },
      ...energyOut,
    ];
  }
  if (b.type === 'wood_power') {
    return [
      { label: `+${fmtFlowNum(Number((8 * outMult * scale).toFixed(1)))} Эн`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((16 * outMult * scale).toFixed(1)))} Др`, direction: 'out' },
      { label: `−${fmtFlowNum(Number((4 * outMult * scale).toFixed(1)))} H₂O`, direction: 'out' },
    ];
  }
  if (b.type === 'coal_power') {
    return [
      { label: `+${fmtFlowNum(Number((14 * outMult * scale).toFixed(1)))} Эн`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((12 * outMult * scale).toFixed(1)))} C`, direction: 'out' },
      { label: `−${fmtFlowNum(Number((4 * outMult * scale).toFixed(1)))} H₂O`, direction: 'out' },
    ];
  }
  if (b.type === 'nuclear_plant') {
    return [
      { label: `+${fmtFlowNum(Number((38 * outMult * scale).toFixed(1)))} Эн`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((8 * outMult * scale).toFixed(1)))} U`, direction: 'out' },
      { label: `−${fmtFlowNum(Number((16 * outMult * scale).toFixed(1)))} H₂O`, direction: 'out' },
    ];
  }
  if (b.type === 'solar_panel') {
    return [
      {
        label: `+${fmtFlowNum(Number(((def.energyProd ?? 0) * outMult * scale).toFixed(1)))} Эн`,
        direction: 'in',
      },
    ];
  }
  if (b.type === 'truck_station') {
    return [
      { label: `+${fmtFlowNum(Math.round(80 * outMult * rate))} Лог`, direction: 'in' },
      { label: `−${fmtFlowNum(Number((4 * lvl * rate).toFixed(1)))} Топл`, direction: 'out' },
      ...energyOut,
    ];
  }
  if (b.type === 'depot') {
    return [{ label: `+${fmtFlowNum(Math.round(30 * outMult * rate))} Лог`, direction: 'in' }, ...energyOut];
  }
  if (b.type === 'outpost') {
    return [
      { label: '+25% Защ', direction: 'in' },
      { label: `+${fmtFlowNum(Number((6 * rate).toFixed(1)))} Безоп`, direction: 'in' },
    ];
  }

  const amt =
    deliveredOutput !== undefined
      ? fmtFlowNum(deliveredOutput)
      : fmtFlowNum(Number((def.baseOutput * outMult).toFixed(1)));
  let resSym = '';
  if (b.type === 'farm') resSym = 'Еда';
  else if (b.type === 'sawmill') resSym = 'Др';
  else if (
    b.type === 'water_pump' ||
    b.type === 'glacier_water_pump' ||
    b.type === 'wind_catcher'
  )
    resSym = 'H₂O';
  else if (b.type === 'deep_extractor' && b.resource) resSym = RAW_RESOURCE_META[b.resource].symbol;
  else if (tile.deposit) resSym = RAW_RESOURCE_META[tile.deposit.type].symbol;

  return [
    { label: `+${amt}${resSym ? ` ${resSym}` : ''}`, direction: 'in' },
    ...energyOut,
  ];
}

export function getCityBuildingPreview(building: keyof typeof CITY_BUILDING_DEFS): {
  flows: ResourceFlowToken[];
  workers: number;
} {
  const def = CITY_BUILDING_DEFS[building];
  const energyOut: ResourceFlowToken[] =
    def.energyNeed > 0 ? [{ label: `−${def.energyNeed} Эн`, direction: 'out' }] : [];

  switch (building) {
    case 'housing':
      return {
        flows: [{ label: '+8к Жилья', direction: 'in' }, ...energyOut],
        workers: 0,
      };
    case 'hospital':
      return {
        flows: [{ label: '+Здоровье', direction: 'in' }, ...energyOut],
        workers: WORKERS_PER_CITY_BUILDING,
      };
    case 'security_hq':
      return {
        flows: [{ label: '+Безоп.', direction: 'in' }, ...energyOut],
        workers: WORKERS_PER_CITY_BUILDING,
      };
    case 'entertainment_hub':
      return {
        flows: [{ label: '+Досуг', direction: 'in' }, ...energyOut],
        workers: WORKERS_PER_CITY_BUILDING,
      };
    case 'city_logistics':
      return {
        flows: [{ label: '+65 Лог', direction: 'in' }, ...energyOut],
        workers: WORKERS_PER_CITY_BUILDING,
      };
    case 'hitech_fab':
      return {
        flows: [
          { label: '+16 HiTech', direction: 'in' },
          { label: '−12 La', direction: 'out' },
          { label: '−8 CH', direction: 'out' },
          ...energyOut,
        ],
        workers: WORKERS_PER_CITY_BUILDING,
      };
    case 'power_grid':
      return {
        flows: [
          { label: '+10 Эн', direction: 'in' },
          { label: '−8 C', direction: 'out' },
        ],
        workers: WORKERS_PER_CITY_BUILDING,
      };
  }
}

function computeRegionSocialStats(
  city: City,
  regionTiles: HexTile[],
  unitsInRegion: number,
  localWaterRatio: number,
  foodAdequacy: number
): { health: number; safety: number; entertainment: number } {
  const cap = getCityPopCap(city);
  const crowding = city.pop / Math.max(1000, cap);
  const popScale = Math.max(4000, city.pop);
  const activeHosp = getActiveCityBuildings(city, 'hospital');
  const activeSec = getActiveCityBuildings(city, 'security_hq');
  const activeEnt = getActiveCityBuildings(city, 'entertainment_hub');

  const health = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        6 +
          ((activeHosp * 7000) / popScale) * 62 +
          Math.min(1, localWaterRatio) * 4 +
          foodAdequacy * 3 -
          Math.max(0, crowding - 1) * 26
      )
    )
  );

  let outposts = 0;
  for (const t of regionTiles) {
    for (const b of t.buildings) {
      if (b.type === 'outpost') outposts += getHexBuildingRate(b);
    }
  }
  const safety = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        6 +
          ((activeSec * 7000) / popScale) * 62 +
          Math.min(16, outposts * 6 + unitsInRegion * 3)
      )
    )
  );

  const entertainment = Math.round(
    Math.max(
      4,
      Math.min(
        100,
        4 +
          ((activeEnt * 7500) / popScale) * 66 +
          Math.min(8, city.privateEco.citizenCredits * 0.008)
      )
    )
  );

  return { health, safety, entertainment };
}

function computeCityQoL(
  city: City,
  civTier: CivTier,
  foodAdequacy: number,
  localWaterRatio: number,
  energyRatio: number,
  heatingSatisfied: number,
  fuelSatisfied: number,
  health: number,
  safety: number,
  entertainment: number
): { qol: number; breakdown: QoLBreakdown } {
  const cap = getCityPopCap(city);
  const crowding = city.pop / Math.max(1000, cap);
  const activeHousing = getActiveCityBuildings(city, 'housing');

  const foodScore = Math.round(Math.max(0, Math.min(7, foodAdequacy * 7)));
  const waterScore = Math.round(Math.max(0, Math.min(6, Math.min(1, localWaterRatio) * 6)));
  const housingScore =
    crowding <= 1
      ? Math.round((activeHousing > 0 ? 7 : 5) - Math.max(0, crowding - 0.85) * 8)
      : Math.round(Math.max(0, 6 - (crowding - 1) * 22));

  const fuelPoints = civTier >= 2 ? fuelSatisfied * 2 : 0;
  const supplyScore = Math.round(energyRatio * 2.5 + heatingSatisfied * 3.5 + fuelPoints);

  const healthScore = Math.round((health / 100) * 24);
  const safetyScore = Math.round((safety / 100) * 24);
  const entertainmentScore = Math.round((entertainment / 100) * 24);

  const squalorPenalty = civTier === 0 ? 16 : civTier === 1 ? 8 : civTier === 2 ? 3 : 0;

  const rawSum =
    foodScore +
    waterScore +
    housingScore +
    supplyScore +
    healthScore +
    safetyScore +
    entertainmentScore -
    squalorPenalty;

  const qol = Math.max(
    5,
    Math.min(CIV_TIER_META[civTier].qolCap, rawSum)
  );

  return {
    qol,
    breakdown: {
      foodScore,
      waterScore,
      housingScore,
      supplyScore,
      healthScore,
      safetyScore,
      entertainmentScore,
      squalorPenalty,
    },
  };
}

function computeDemographicsForecast(
  city: City,
  qol: number,
  health: number,
  foodDeficit: boolean,
  localWaterRatio: number
): { births: number; deaths: number; overcrowdingDeaths: number; starvationDeaths: number } {
  const cap = getCityPopCap(city);
  const crowding = city.pop / Math.max(1000, cap);
  const birthRate = 0.0065 + (qol / 100) * 0.014;
  const healthMitigation = (health / 100) * 0.003;
  const baseDeathRate = Math.max(0.0022, 0.0045 + ((100 - qol) / 100) * 0.0045 - healthMitigation);
  const overcrowdingDeathRate = crowding > 1 ? (crowding - 1) * 0.055 : 0;
  const starvationDeathRate = (foodDeficit ? 0.028 : 0) + (localWaterRatio < 0.7 ? 0.015 : 0);

  const births = Math.round(city.pop * birthRate);
  const overcrowdingDeaths = Math.round(city.pop * overcrowdingDeathRate);
  const starvationDeaths = Math.round(city.pop * starvationDeathRate);
  const deaths = Math.max(
    1,
    Math.round(city.pop * baseDeathRate) + overcrowdingDeaths + starvationDeaths
  );
  return { births, deaths, overcrowdingDeaths, starvationDeaths };
}

interface ResourceConsumer {
  id: string;
  maxScale: number;
  inputsPerUnit: Partial<Record<RawResourceType, number>>;
}

function allocateProportionalInputs(
  consumers: ResourceConsumer[],
  availableRaw: Record<RawResourceType, number>
): { scales: Map<string, number>; consumed: Record<RawResourceType, number> } {
  const remaining = { ...availableRaw };
  const scales = new Map<string, number>();
  const remCap = new Map<string, number>();
  for (const c of consumers) {
    scales.set(c.id, 0);
    remCap.set(c.id, Math.max(0, c.maxScale));
  }

  for (let iter = 0; iter < consumers.length + 2; iter++) {
    const demand = emptyRaw();
    let activeCount = 0;

    for (const c of consumers) {
      const cap = remCap.get(c.id) ?? 0;
      if (cap <= 1e-6) continue;
      let blocked = false;
      for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
        if ((amt ?? 0) > 0 && remaining[r as RawResourceType] <= 1e-6) {
          blocked = true;
          break;
        }
      }
      if (blocked) {
        remCap.set(c.id, 0);
        continue;
      }
      activeCount++;
      for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
        if ((amt ?? 0) > 0) {
          demand[r as RawResourceType] += cap * (amt ?? 0);
        }
      }
    }

    if (activeCount === 0) break;

    let anyProgress = false;
    for (const c of consumers) {
      const cap = remCap.get(c.id) ?? 0;
      if (cap <= 1e-6) continue;
      let stepRatio = 1;
      for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
        if ((amt ?? 0) > 0) {
          const key = r as RawResourceType;
          if (demand[key] > remaining[key]) {
            stepRatio = Math.min(stepRatio, remaining[key] / demand[key]);
          }
        }
      }
      const delta = cap * stepRatio;
      if (delta > 1e-7) {
        anyProgress = true;
        scales.set(c.id, (scales.get(c.id) ?? 0) + delta);
        remCap.set(c.id, cap - delta);
        for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
          if ((amt ?? 0) > 0) {
            const key = r as RawResourceType;
            remaining[key] = Math.max(0, remaining[key] - delta * (amt ?? 0));
          }
        }
      }
    }

    if (!anyProgress) break;
  }

  const consumed = emptyRaw();
  for (const c of consumers) {
    const sc = scales.get(c.id) ?? 0;
    for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
      if ((amt ?? 0) > 0) {
        consumed[r as RawResourceType] += sc * (amt ?? 0);
      }
    }
  }

  return { scales, consumed };
}

function createRawDetailMap(): Record<RawResourceType, Map<string, number>> {
  return {
    iron: new Map(),
    timber: new Map(),
    water: new Map(),
    coal: new Map(),
    oil: new Map(),
    rare: new Map(),
    uranium: new Map(),
  };
}

function createDerivedDetailMap(): Record<DerivedResourceType, Map<string, number>> {
  return {
    food: new Map(),
    fuel: new Map(),
    steel: new Map(),
    ammo: new Map(),
    hitech: new Map(),
    credits: new Map(),
  };
}

function addFlowDetail(map: Map<string, number>, label: string, amount: number): void {
  if (amount <= 0.01) return;
  map.set(label, (map.get(label) ?? 0) + amount);
}

function toFlowDetails(map: Map<string, number>): ResourceFlowDetail[] {
  return [...map.entries()]
    .map(([label, amount]) => ({ label, amount: Number(amount.toFixed(1)) }))
    .filter((d) => d.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

function allocateDualInputs(
  publicConsumers: ResourceConsumer[],
  privateConsumers: ResourceConsumer[],
  pubAvail: Record<RawResourceType, number>,
  privAvail: Record<RawResourceType, number>,
  autoProcure: boolean,
  b2gBudget: number,
  b2pBudget: number
): {
  pubScales: Map<string, number>;
  privScales: Map<string, number>;
  pubConsumedFromPub: Record<RawResourceType, number>;
  privConsumedFromPriv: Record<RawResourceType, number>;
  b2gPurchased: Record<RawResourceType, number>;
  b2pPurchased: Record<RawResourceType, number>;
  b2gCostByConsumer: Map<string, number>;
  b2pCostByConsumer: Map<string, number>;
  b2gTotalCost: number;
  b2pTotalCost: number;
} {
  const pubAlloc = allocateProportionalInputs(publicConsumers, pubAvail);
  const privAlloc = allocateProportionalInputs(privateConsumers, privAvail);

  const pubScales = new Map(pubAlloc.scales);
  const privScales = new Map(privAlloc.scales);
  const pubConsumedFromPub = { ...pubAlloc.consumed };
  const privConsumedFromPriv = { ...privAlloc.consumed };
  const b2gPurchased = emptyRaw();
  const b2pPurchased = emptyRaw();
  const b2gCostByConsumer = new Map<string, number>();
  const b2pCostByConsumer = new Map<string, number>();
  let b2gTotalCost = 0;
  let b2pTotalCost = 0;

  // Private sector buys raw shortfalls from State surplus (B2P)
  const pubSurplus = emptyRaw();
  for (const r of RAW_RESOURCE_LIST) {
    pubSurplus[r] = Math.max(0, pubAvail[r] - pubConsumedFromPub[r]);
  }
  const remPrivConsumers: ResourceConsumer[] = [];
  for (const c of privateConsumers) {
    const used = privScales.get(c.id) ?? 0;
    const rem = Math.max(0, c.maxScale - used);
    if (rem > 1e-6) {
      remPrivConsumers.push({ id: c.id, maxScale: rem, inputsPerUnit: c.inputsPerUnit });
    }
  }
  if (remPrivConsumers.length > 0 && b2pBudget > 0.01) {
    const b2pAlloc = allocateProportionalInputs(remPrivConsumers, pubSurplus);
    let rawCost = 0;
    for (const r of RAW_RESOURCE_LIST) {
      rawCost += b2pAlloc.consumed[r] * getResourceMarketPrice('raw', r);
    }
    if (rawCost > 1e-6) {
      const budgetFactor = Math.min(1, b2pBudget / rawCost);
      for (const c of remPrivConsumers) {
        const sc = (b2pAlloc.scales.get(c.id) ?? 0) * budgetFactor;
        if (sc <= 1e-7) continue;
        privScales.set(c.id, (privScales.get(c.id) ?? 0) + sc);
        let cCost = 0;
        for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
          if ((amt ?? 0) > 0) {
            const qty = sc * (amt ?? 0);
            const key = r as RawResourceType;
            b2pPurchased[key] += qty;
            cCost += qty * getResourceMarketPrice('raw', key);
          }
        }
        b2pCostByConsumer.set(c.id, cCost);
        b2pTotalCost += cCost;
      }
    }
  }

  // Public sector optionally auto-procures raw shortfalls from Private surplus (B2G)
  const privSurplus = emptyRaw();
  for (const r of RAW_RESOURCE_LIST) {
    privSurplus[r] = Math.max(0, privAvail[r] - privConsumedFromPriv[r]);
  }
  if (autoProcure && b2gBudget > 0.01) {
    const remPubConsumers: ResourceConsumer[] = [];
    for (const c of publicConsumers) {
      const used = pubScales.get(c.id) ?? 0;
      const rem = Math.max(0, c.maxScale - used);
      if (rem > 1e-6) {
        remPubConsumers.push({ id: c.id, maxScale: rem, inputsPerUnit: c.inputsPerUnit });
      }
    }
    if (remPubConsumers.length > 0) {
      const b2gAlloc = allocateProportionalInputs(remPubConsumers, privSurplus);
      let rawCost = 0;
      for (const r of RAW_RESOURCE_LIST) {
        rawCost += b2gAlloc.consumed[r] * getResourceMarketPrice('raw', r);
      }
      if (rawCost > 1e-6) {
        const budgetFactor = Math.min(1, b2gBudget / rawCost);
        for (const c of remPubConsumers) {
          const sc = (b2gAlloc.scales.get(c.id) ?? 0) * budgetFactor;
          if (sc <= 1e-7) continue;
          pubScales.set(c.id, (pubScales.get(c.id) ?? 0) + sc);
          let cCost = 0;
          for (const [r, amt] of Object.entries(c.inputsPerUnit)) {
            if ((amt ?? 0) > 0) {
              const qty = sc * (amt ?? 0);
              const key = r as RawResourceType;
              b2gPurchased[key] += qty;
              cCost += qty * getResourceMarketPrice('raw', key);
            }
          }
          b2gCostByConsumer.set(c.id, cCost);
          b2gTotalCost += cCost;
        }
      }
    }
  }

  return {
    pubScales,
    privScales,
    pubConsumedFromPub,
    privConsumedFromPriv,
    b2gPurchased,
    b2pPurchased,
    b2gCostByConsumer,
    b2pCostByConsumer,
    b2gTotalCost,
    b2pTotalCost,
  };
}

export function computeFactionEconomy(
  state: GameState,
  faction: number,
  providedLogistics?: LogisticsSnapshot
): EconomyBreakdown {
  const logistics = providedLogistics ?? computeFactionLogistics(state, faction);
  const stockpile = state.stockpiles[faction];
  const privateStockpile = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);
  const riverSet = new Set(state.riverEdges);

  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const ownedHexEntries: { tile: HexTile; building: HexBuilding }[] = [];
  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    for (const b of t.buildings) {
      if (getHexBuildingRate(b) > 0) ownedHexEntries.push({ tile: t, building: b });
    }
  }
  const ownedUnits = state.units.filter((u) => u.owner === faction);

  const rawProduced = emptyRaw();
  const rawLostToLogistics = emptyRaw();
  const rawConsumed = emptyRaw();
  const derivedProduced = emptyDerived();
  const derivedConsumed = emptyDerived();

  const privateRawProduced = emptyRaw();
  const privateRawConsumed = emptyRaw();
  const privateDerivedProduced = emptyDerived();
  const privateDerivedConsumed = emptyDerived();

  const rawSourceMaps = createRawDetailMap();
  const rawSinkMaps = createRawDetailMap();
  const derivedSourceMaps = createDerivedDetailMap();
  const derivedSinkMaps = createDerivedDetailMap();
  const energySourceMap = new Map<string, number>();
  const energySinkMap = new Map<string, number>();
  const logisticsSourceMap = new Map<string, number>();
  const logisticsSinkMap = new Map<string, number>();

  const fallbackCityId = ownedCities[0]?.id ?? '';
  const tilesByRegion = new Map<string, HexTile[]>();
  for (const c of ownedCities) tilesByRegion.set(c.id, []);
  for (const t of state.tiles) {
    if (t.owner !== faction) continue;
    const rid = t.regionCityId && tilesByRegion.has(t.regionCityId) ? t.regionCityId : fallbackCityId;
    if (rid) tilesByRegion.get(rid)!.push(t);
  }

  // 1. Regional Labor Allocation (backed by real private production potential + working capital)
  const laborByCity = new Map<string, RegionLaborAllocation>();
  let populationTotal = 0;
  let housingCapTotal = 0;
  let workforceUsed = 0;
  let workforceAvailable = 0;
  let publicWorkforceUsed = 0;
  let privateWorkforceUsed = 0;
  let privateBuildingsTotal = 0;

  for (const c of ownedCities) {
    populationTotal += c.pop;
    housingCapTotal += getCityPopCap(c);
    const regTiles = tilesByRegion.get(c.id) ?? [];

    let estPrivateOutputValue = 0;
    let regPrivBuildings = 0;
    for (const t of regTiles) {
      for (const b of t.buildings) {
        if (b.ownership === 'private') regPrivBuildings++;
        const rate = getHexBuildingRate(b);
        if (rate <= 0 || b.ownership !== 'private') continue;
        const outMult = getHexLevelOutputMult(b.level);
        if (b.type === 'recycler' && t.ruins) {
          const rec = computeRecyclerForecast(t, b, logistics, 1, 0.9);
          estPrivateOutputValue +=
            rec.credits +
            rec.steel * getResourceMarketPrice('derived', 'steel') +
            rec.fuel * getResourceMarketPrice('derived', 'fuel') +
            rec.rare * getResourceMarketPrice('raw', 'rare') +
            rec.water * getResourceMarketPrice('raw', 'water') +
            rec.food * getResourceMarketPrice('derived', 'food') +
            rec.hitech * getResourceMarketPrice('derived', 'hitech');
        } else if (b.type === 'farm') {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1.15, riverSet);
          estPrivateOutputValue += res.delivered * getResourceMarketPrice('derived', 'food');
        } else if (
          b.type === 'water_pump' ||
          b.type === 'glacier_water_pump' ||
          b.type === 'wind_catcher'
        ) {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getResourceMarketPrice('raw', 'water');
        } else if (b.type === 'sawmill' && t.terrain === 2) {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getResourceMarketPrice('raw', 'timber');
        } else if (b.type === 'deep_extractor' && b.resource && b.resource !== 'timber') {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getResourceMarketPrice('raw', b.resource);
        } else if (HEX_BUILDING_DEFS[b.type].depositRequired && t.deposit) {
          const res = computeHexExtractionForecast(t, b, state, logistics, 1, 0.9, 1, riverSet);
          estPrivateOutputValue += res.delivered * getResourceMarketPrice('raw', t.deposit.type);
        } else if (b.type === 'steel_mill') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 24 * outMult * rate * 0.9 * lisEff * getResourceMarketPrice('derived', 'steel') * 0.45;
        } else if (b.type === 'refinery') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 24 * outMult * rate * 0.9 * lisEff * getResourceMarketPrice('derived', 'fuel') * 0.4;
        } else if (b.type === 'biofuel_plant') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 12 * outMult * rate * 0.9 * lisEff * getResourceMarketPrice('derived', 'fuel') * 0.35;
        } else if (b.type === 'ammo_plant') {
          const lisEff = logistics.hexes[hexKey(t.x, t.y)]?.efficiency ?? 0;
          estPrivateOutputValue += 12 * outMult * rate * 0.9 * lisEff * getResourceMarketPrice('derived', 'ammo') * 0.5;
        } else if (
          b.type === 'wood_power' ||
          b.type === 'coal_power' ||
          b.type === 'nuclear_plant' ||
          b.type === 'solar_panel'
        ) {
          const eProd = HEX_BUILDING_DEFS[b.type].energyProd ?? 0;
          estPrivateOutputValue += eProd * outMult * rate * 0.9 * ENERGY_TARIFF_PRICE * 0.5;
        } else if (b.type === 'truck_station') {
          estPrivateOutputValue += 8 * b.level * rate;
        }
      }
    }

    const estPrivateWageBudget =
      regPrivBuildings > 0
        ? Math.max(estPrivateOutputValue, c.privateEco.lastPrivateRevenue * 0.8) +
          c.privateEco.regionalPool * 0.35
        : 0;

    const labor = computeRegionLabor(c, regTiles, estPrivateWageBudget);
    laborByCity.set(c.id, labor);
    workforceAvailable += labor.availableWorkers;
    publicWorkforceUsed += labor.publicWorkers;
    privateWorkforceUsed += labor.privateWorkers;
    workforceUsed += labor.publicWorkers + labor.privateWorkers;
    privateBuildingsTotal += regPrivBuildings;
  }

  const getTileRegionId = (t: HexTile): string =>
    t.regionCityId && laborByCity.has(t.regionCityId) ? t.regionCityId : fallbackCityId;

  const getBuildingWorkforceRatio = (t: HexTile, b: HexBuilding): number => {
    const labor = laborByCity.get(getTileRegionId(t));
    if (!labor) return 1;
    return b.ownership === 'private' ? labor.privateWorkforceRatio : labor.publicWorkforceRatio;
  };

  const buildingAllocations: Record<string, number> = {};

  // Track Logistics Sources & Sinks
  for (const c of ownedCities) {
    addFlowDetail(logisticsSourceMap, 'Города (база)', 80);
    const activeCityLogi = getActiveCityBuildings(c, 'city_logistics');
    if (activeCityLogi > 0) {
      addFlowDetail(logisticsSourceMap, CITY_BUILDING_DEFS.city_logistics.name, activeCityLogi * 65);
    }
  }
  for (const { building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const rate = getHexBuildingRate(b);
    if (def.lisGen) {
      addFlowDetail(logisticsSourceMap, def.name, Math.round(def.lisGen * getHexLevelOutputMult(b.level) * rate));
    }
    if (def.lisDemand > 0) {
      addFlowDetail(logisticsSinkMap, def.name, Number((def.lisDemand * b.level * rate).toFixed(1)));
    }
  }
  for (const u of ownedUnits) {
    if (u.carriedBy !== null) continue;
    const w = u.type === 'inf' || u.type === 'recon' ? 6 : 10;
    addFlowDetail(logisticsSinkMap, 'Войска (снабжение)', w);
  }

  // 2. Energy balance (dual-sector fuel allocation across public & private power plants)
  let pubEnergyProduced = ownedCities.length * 6;
  let privEnergyProduced = 0;
  let pubEnergyRequired = 0;
  let privEnergyRequired = 0;
  const privEnergyProdByCity = new Map<string, number>();
  const privEnergyNeedByCity = new Map<string, number>();

  if (ownedCities.length > 0) {
    addFlowDetail(energySourceMap, 'Города (база)', ownedCities.length * 6);
  }

  const prePubRaw = { ...stockpile.raw };
  const prePrivRaw = { ...privateStockpile.raw };
  prePubRaw.water += ownedCities.length * 6;
  const preDepositRem = new Map<string, number>();

  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const wf = getBuildingWorkforceRatio(t, b);
    const targetRaw = b.ownership === 'private' ? prePrivRaw : prePubRaw;
    if (
      b.type === 'water_pump' ||
      b.type === 'glacier_water_pump' ||
      b.type === 'wind_catcher'
    ) {
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      if (
        b.type === 'water_pump' &&
        getWaterPumpSource(state, t, riverSet) === 'aquifer' &&
        t.deposit
      ) {
        const k = hexKey(t.x, t.y);
        const rem = preDepositRem.get(k) ?? t.deposit.reserves;
        const capped = Math.min(rem, res.delivered);
        preDepositRem.set(k, Math.max(0, rem - capped));
        targetRaw.water += capped;
      } else {
        targetRaw.water += res.delivered;
      }
    } else if (b.type === 'sawmill' && t.terrain === 2) {
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      targetRaw.timber += res.delivered;
    } else if (b.type === 'deep_extractor' && b.resource && b.resource !== 'timber') {
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      targetRaw[b.resource] += res.delivered;
    } else if (def.depositRequired && t.deposit) {
      const k = hexKey(t.x, t.y);
      const rem = preDepositRem.get(k) ?? t.deposit.reserves;
      const res = computeHexExtractionForecast(t, b, state, logistics, 1, wf, 1, riverSet);
      const capped = Math.min(rem, res.delivered);
      preDepositRem.set(k, Math.max(0, rem - capped));
      targetRaw[t.deposit.type] += capped;
    }
  }

  interface PowerConsumerSpec extends ResourceConsumer {
    label: string;
    energyAtScale1: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubPowerConsumers: PowerConsumerSpec[] = [];
  const privPowerConsumers: PowerConsumerSpec[] = [];

  const cityEnergyTypes: (keyof City['buildings'])[] = [
    'housing',
    'hospital',
    'security_hq',
    'entertainment_hub',
    'city_logistics',
    'hitech_fab',
  ];
  for (const c of ownedCities) {
    for (const cb of cityEnergyTypes) {
      const count = getActiveCityBuildings(c, cb);
      const need = count * CITY_BUILDING_DEFS[cb].energyNeed;
      if (need > 0) {
        pubEnergyRequired += need;
        addFlowDetail(energySinkMap, CITY_BUILDING_DEFS[cb].name, need);
      }
    }

    const activeGrid = getActiveCityBuildings(c, 'power_grid');
    if (activeGrid > 0) {
      const labor = laborByCity.get(c.id)!;
      const useCoal = prePubRaw.coal >= 2;
      pubPowerConsumers.push({
        id: `city:${c.id}:power_grid`,
        label: CITY_BUILDING_DEFS.power_grid.name,
        maxScale: labor.publicWorkforceRatio,
        inputsPerUnit: useCoal ? { coal: 8 * activeGrid } : { timber: 12 * activeGrid },
        energyAtScale1: (useCoal ? 10 : 9) * activeGrid,
        ownership: 'public',
        cityId: c.id,
      });
    }
  }

  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const outMult = getHexLevelOutputMult(b.level);
    const rid = getTileRegionId(t);

    const rate = getHexBuildingRate(b);
    if (b.type === 'wood_power' || b.type === 'coal_power' || b.type === 'nuclear_plant') {
      const inputs: Partial<Record<RawResourceType, number>> =
        b.type === 'wood_power'
          ? { timber: 16 * outMult, water: 4 * outMult }
          : b.type === 'coal_power'
            ? { coal: 12 * outMult, water: 4 * outMult }
            : { uranium: 8 * outMult, water: 16 * outMult };
      const spec: PowerConsumerSpec = {
        id: b.id,
        label: def.name,
        maxScale: wf * Math.max(b.type === 'nuclear_plant' ? 0.5 : 0.4, lisEff) * rate,
        inputsPerUnit: inputs,
        energyAtScale1: (def.energyProd ?? 0) * outMult,
        ownership: b.ownership,
        cityId: rid,
      };
      if (b.ownership === 'private') {
        privPowerConsumers.push(spec);
      } else {
        pubPowerConsumers.push(spec);
      }
    } else if (b.type === 'solar_panel') {
      const prod =
        (def.energyProd ?? 0) * outMult * rate * wf * Math.max(0.35, lisEff);
      if (b.ownership === 'private') {
        privEnergyProduced += prod;
        if (rid) privEnergyProdByCity.set(rid, (privEnergyProdByCity.get(rid) ?? 0) + prod);
        addFlowDetail(energySourceMap, `${def.name} (частн.)`, prod);
      } else {
        pubEnergyProduced += prod;
        addFlowDetail(energySourceMap, def.name, prod);
      }
    } else if (def.energyNeed > 0) {
      const diffEnergy = t.deposit ? DIFFICULTY_ENERGY_MULT[t.deposit.difficulty] : 1;
      const need = def.energyNeed * b.level * diffEnergy * rate;
      if (b.ownership === 'private') {
        privEnergyRequired += need;
        if (rid) privEnergyNeedByCity.set(rid, (privEnergyNeedByCity.get(rid) ?? 0) + need);
      } else {
        pubEnergyRequired += need;
      }
      addFlowDetail(energySinkMap, def.name, need);
    }
  }

  const totalRegionalPoolAvail = ownedCities.reduce((s, c) => s + c.privateEco.regionalPool, 0);
  const initialB2PBudget = totalRegionalPoolAvail * 0.8 + 150;
  const initialB2GBudget = stockpile.derived.credits * 0.7;

  const prePowerAlloc = allocateDualInputs(
    pubPowerConsumers,
    privPowerConsumers,
    prePubRaw,
    prePrivRaw,
    autoProcure,
    initialB2GBudget,
    initialB2PBudget
  );

  for (const pc of pubPowerConsumers) {
    const sc = prePowerAlloc.pubScales.get(pc.id) ?? 0;
    const prod = pc.energyAtScale1 * sc;
    pubEnergyProduced += prod;
    addFlowDetail(energySourceMap, pc.label, prod);
  }
  for (const pc of privPowerConsumers) {
    const sc = prePowerAlloc.privScales.get(pc.id) ?? 0;
    const prod = pc.energyAtScale1 * sc;
    privEnergyProduced += prod;
    if (pc.cityId) {
      privEnergyProdByCity.set(pc.cityId, (privEnergyProdByCity.get(pc.cityId) ?? 0) + prod);
    }
    addFlowDetail(energySourceMap, `${pc.label} (частн.)`, prod);
  }

  const energyProduced = pubEnergyProduced + privEnergyProduced;
  const energyRequired = pubEnergyRequired + privEnergyRequired;
  const energyRatio =
    energyRequired > 0 ? Math.min(1, Math.max(0.15, energyProduced / energyRequired)) : 1;

  // 3. Water extraction & Non-Farm Raw Extraction + Recyclers (100% public -> State, 100% private -> Private)
  if (ownedCities.length > 0) {
    const baseWater = ownedCities.length * 6;
    rawProduced.water += baseWater;
    addFlowDetail(rawSourceMaps.water, 'Городские скважины', baseWater);
  }

  const remDepositMap = new Map<string, number>();
  const remRuinsMap = new Map<string, RuinsDeposit>();
  const ruinsPrivateCreditsByCity = new Map<string, number>();
  const privateOutputValueByCity = new Map<string, number>();
  const materialSpendByCity = new Map<string, number>();
  let ruinsCreditsTotal = 0;

  const addPrivateOutputVal = (cityId: string, val: number) => {
    if (!cityId || val <= 0) return;
    privateOutputValueByCity.set(cityId, (privateOutputValueByCity.get(cityId) ?? 0) + val);
  };
  const addMaterialSpend = (cityId: string, val: number) => {
    if (!cityId || val <= 0) return;
    materialSpendByCity.set(cityId, (materialSpendByCity.get(cityId) ?? 0) + val);
  };

  for (const { tile: t, building: b } of ownedHexEntries) {
    const def = HEX_BUILDING_DEFS[b.type];
    const wf = getBuildingWorkforceRatio(t, b);
    const rid = getTileRegionId(t);
    const isPriv = b.ownership === 'private';

    if (
      b.type === 'water_pump' ||
      b.type === 'glacier_water_pump' ||
      b.type === 'wind_catcher'
    ) {
      const src =
        b.type === 'water_pump' ? getWaterPumpSource(state, t, riverSet) : null;
      const res = computeHexExtractionForecast(t, b, state, logistics, energyRatio, wf, 1, riverSet);
      let delivered = res.delivered;
      if (b.type === 'water_pump' && src === 'aquifer' && t.deposit) {
        const k = hexKey(t.x, t.y);
        const rem = remDepositMap.get(k) ?? t.deposit.reserves;
        delivered = Math.min(rem, delivered);
        remDepositMap.set(k, Math.max(0, rem - delivered));
      }
      rawLostToLogistics.water += res.lostToLogistics;
      if (isPriv) {
        privateRawProduced.water += delivered;
        addPrivateOutputVal(rid, delivered * getResourceMarketPrice('raw', 'water'));
      } else {
        rawProduced.water += delivered;
        addFlowDetail(rawSourceMaps.water, def.name, delivered);
      }
    } else if (b.type === 'recycler' && t.ruins) {
      const k = hexKey(t.x, t.y);
      const remR = remRuinsMap.get(k) ?? { ...t.ruins };
      const virtualTile = remRuinsMap.has(k) ? { ...t, ruins: remR } : t;
      const rec = computeRecyclerForecast(virtualTile, b, logistics, energyRatio, wf);
      if (rec.total > 0) {
        remR.credits = Math.max(0, (remR.credits ?? 0) - rec.credits);
        remR.steel = Math.max(0, (remR.steel ?? 0) - rec.steel);
        remR.fuel = Math.max(0, (remR.fuel ?? 0) - rec.fuel);
        remR.rare = Math.max(0, (remR.rare ?? 0) - rec.rare);
        remR.water = Math.max(0, (remR.water ?? 0) - rec.water);
        remR.food = Math.max(0, (remR.food ?? 0) - rec.food);
        remR.hitech = Math.max(0, (remR.hitech ?? 0) - rec.hitech);
        remRuinsMap.set(k, remR);

        ruinsCreditsTotal += rec.credits;
        if (isPriv) {
          privateDerivedProduced.steel += rec.steel;
          privateDerivedProduced.fuel += rec.fuel;
          privateRawProduced.rare += rec.rare;
          privateRawProduced.water += rec.water;
          privateDerivedProduced.food += rec.food;
          privateDerivedProduced.hitech += rec.hitech;
          addPrivateOutputVal(
            rid,
            rec.steel * getResourceMarketPrice('derived', 'steel') +
              rec.fuel * getResourceMarketPrice('derived', 'fuel') +
              rec.rare * getResourceMarketPrice('raw', 'rare') +
              rec.water * getResourceMarketPrice('raw', 'water') +
              rec.food * getResourceMarketPrice('derived', 'food') +
              rec.hitech * getResourceMarketPrice('derived', 'hitech')
          );
          if (rid) {
            ruinsPrivateCreditsByCity.set(rid, (ruinsPrivateCreditsByCity.get(rid) ?? 0) + rec.credits);
          }
        } else {
          derivedProduced.steel += rec.steel;
          derivedProduced.fuel += rec.fuel;
          rawProduced.rare += rec.rare;
          rawProduced.water += rec.water;
          derivedProduced.food += rec.food;
          derivedProduced.hitech += rec.hitech;
          derivedProduced.credits += rec.credits;
          addFlowDetail(derivedSourceMaps.steel, def.name, rec.steel);
          addFlowDetail(derivedSourceMaps.fuel, def.name, rec.fuel);
          addFlowDetail(rawSourceMaps.rare, def.name, rec.rare);
          addFlowDetail(rawSourceMaps.water, def.name, rec.water);
          addFlowDetail(derivedSourceMaps.food, def.name, rec.food);
          addFlowDetail(derivedSourceMaps.hitech, def.name, rec.hitech);
          addFlowDetail(derivedSourceMaps.credits, def.name, rec.credits);
        }
      }
    } else if (b.type === 'sawmill' && t.terrain === 2) {
      const res = computeHexExtractionForecast(t, b, state, logistics, energyRatio, wf, 1, riverSet);
      rawLostToLogistics.timber += res.lostToLogistics;
      if (isPriv) {
        privateRawProduced.timber += res.delivered;
        addPrivateOutputVal(rid, res.delivered * getResourceMarketPrice('raw', 'timber'));
      } else {
        rawProduced.timber += res.delivered;
        addFlowDetail(rawSourceMaps.timber, def.name, res.delivered);
      }
    } else if (b.type === 'deep_extractor' && b.resource && b.resource !== 'timber') {
      const res = computeHexExtractionForecast(t, b, state, logistics, energyRatio, wf, 1, riverSet);
      rawLostToLogistics[b.resource] += res.lostToLogistics;
      if (isPriv) {
        privateRawProduced[b.resource] += res.delivered;
        addPrivateOutputVal(rid, res.delivered * getResourceMarketPrice('raw', b.resource));
      } else {
        rawProduced[b.resource] += res.delivered;
        addFlowDetail(rawSourceMaps[b.resource], def.name, res.delivered);
      }
    } else if (def.depositRequired && t.deposit) {
      const k = hexKey(t.x, t.y);
      const rem = remDepositMap.get(k) ?? t.deposit.reserves;
      const res = computeHexExtractionForecast(t, b, state, logistics, energyRatio, wf, 1, riverSet);
      const capped = Math.min(rem, res.delivered);
      remDepositMap.set(k, Math.max(0, rem - capped));
      rawLostToLogistics[t.deposit.type] += res.lostToLogistics;
      if (isPriv) {
        privateRawProduced[t.deposit.type] += capped;
        addPrivateOutputVal(rid, capped * getResourceMarketPrice('raw', t.deposit.type));
      } else {
        rawProduced[t.deposit.type] += capped;
        addFlowDetail(rawSourceMaps[t.deposit.type], def.name, capped);
      }
    }
  }

  let b2gTradeCredits = 0;
  let b2pTradeCredits = 0;
  let b2gRemainingBudget = stockpile.derived.credits * 0.7;
  let b2pRemainingBudget = totalRegionalPoolAvail * 0.8 + 150;

  // 4. Reconcile actual Power Plant consumption BEFORE Water Ratio & Farms
  const actualPubPowerAvail = emptyRaw();
  const actualPrivPowerAvail = emptyRaw();
  for (const r of RAW_RESOURCE_LIST) {
    actualPubPowerAvail[r] = Math.max(0, stockpile.raw[r] + rawProduced[r] - rawConsumed[r]);
    actualPrivPowerAvail[r] = Math.max(
      0,
      privateStockpile.raw[r] + privateRawProduced[r] - privateRawConsumed[r]
    );
  }
  const finalPowerAlloc = allocateDualInputs(
    pubPowerConsumers,
    privPowerConsumers,
    actualPubPowerAvail,
    actualPrivPowerAvail,
    autoProcure,
    b2gRemainingBudget,
    b2pRemainingBudget
  );

  b2gTradeCredits += finalPowerAlloc.b2gTotalCost;
  b2pTradeCredits += finalPowerAlloc.b2pTotalCost;
  b2gRemainingBudget = Math.max(0, b2gRemainingBudget - finalPowerAlloc.b2gTotalCost);
  b2pRemainingBudget = Math.max(0, b2pRemainingBudget - finalPowerAlloc.b2pTotalCost);

  for (const r of RAW_RESOURCE_LIST) {
    rawConsumed[r] += finalPowerAlloc.pubConsumedFromPub[r] + finalPowerAlloc.b2pPurchased[r];
    privateRawConsumed[r] += finalPowerAlloc.privConsumedFromPriv[r] + finalPowerAlloc.b2gPurchased[r];
    if (finalPowerAlloc.b2gPurchased[r] > 0.01) {
      rawProduced[r] += finalPowerAlloc.b2gPurchased[r];
      rawConsumed[r] += finalPowerAlloc.b2gPurchased[r];
      addFlowDetail(rawSourceMaps[r], 'Закупка у частн. рынка (B2G)', finalPowerAlloc.b2gPurchased[r]);
    }
    if (finalPowerAlloc.b2pPurchased[r] > 0.01) {
      addFlowDetail(rawSinkMaps[r], 'Продано частным ТЭС (B2P)', finalPowerAlloc.b2pPurchased[r]);
    }
  }
  for (const pc of pubPowerConsumers) {
    const sc = finalPowerAlloc.pubScales.get(pc.id) ?? 0;
    for (const [r, amt] of Object.entries(pc.inputsPerUnit)) {
      if ((amt ?? 0) > 0) {
        addFlowDetail(rawSinkMaps[r as RawResourceType], pc.label, sc * (amt ?? 0));
      }
    }
    buildingAllocations[pc.id] = pc.maxScale > 0 ? Number((sc / pc.maxScale).toFixed(2)) : 0;
  }
  for (const pc of privPowerConsumers) {
    const sc = finalPowerAlloc.privScales.get(pc.id) ?? 0;
    const b2pCost = finalPowerAlloc.b2pCostByConsumer.get(pc.id) ?? 0;
    addMaterialSpend(pc.cityId, b2pCost);
    addPrivateOutputVal(pc.cityId, pc.energyAtScale1 * sc * ENERGY_TARIFF_PRICE * 0.5);
    buildingAllocations[pc.id] = pc.maxScale > 0 ? Number((sc / pc.maxScale).toFixed(2)) : 0;
  }

  // 5. Industrial Processing (steel_mill, refinery, hitech_fab, truck_station) BEFORE Water Ratio
  interface IndustryConsumerSpec extends ResourceConsumer {
    kind: 'steel_mill' | 'refinery' | 'hitech_fab';
    label: string;
    outputMult: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubIndustryConsumers: IndustryConsumerSpec[] = [];
  const privIndustryConsumers: IndustryConsumerSpec[] = [];

  for (const { tile: t, building: b } of ownedHexEntries) {
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const rate = getHexBuildingRate(b);
    const baseEff = energyRatio * wf * lisEff * rate;
    const outMult = getHexLevelOutputMult(b.level);
    const rid = getTileRegionId(t);

    if (b.type === 'steel_mill') {
      const spec: IndustryConsumerSpec = {
        id: b.id,
        kind: 'steel_mill',
        label: HEX_BUILDING_DEFS.steel_mill.name,
        maxScale: baseEff,
        inputsPerUnit: { iron: 16 * outMult, coal: 8 * outMult },
        outputMult: 24 * outMult,
        ownership: b.ownership,
        cityId: rid,
      };
      if (b.ownership === 'private') privIndustryConsumers.push(spec);
      else pubIndustryConsumers.push(spec);
    } else if (b.type === 'refinery') {
      const spec: IndustryConsumerSpec = {
        id: b.id,
        kind: 'refinery',
        label: HEX_BUILDING_DEFS.refinery.name,
        maxScale: baseEff,
        inputsPerUnit: { oil: 16 * outMult, water: 4 * outMult },
        outputMult: 24 * outMult,
        ownership: b.ownership,
        cityId: rid,
      };
      if (b.ownership === 'private') privIndustryConsumers.push(spec);
      else pubIndustryConsumers.push(spec);
    } else if (b.type === 'truck_station') {
      const fUsed = Number((4 * b.level * rate).toFixed(1));
      if (b.ownership === 'private') {
        const availPrivFuel = Math.max(
          0,
          privateStockpile.derived.fuel + privateDerivedProduced.fuel - privateDerivedConsumed.fuel
        );
        const fromPriv = Math.min(availPrivFuel, fUsed);
        privateDerivedConsumed.fuel += fromPriv;
        const shortfall = fUsed - fromPriv;
        if (shortfall > 0.01) {
          const availPubFuel = Math.max(
            0,
            stockpile.derived.fuel + derivedProduced.fuel - derivedConsumed.fuel
          );
          const bought = Math.min(availPubFuel, shortfall);
          if (bought > 0.01) {
            derivedConsumed.fuel += bought;
            addFlowDetail(derivedSinkMaps.fuel, 'Продажа топлива частн. автобазам (B2P)', bought);
            const fuelFee = bought * getResourceMarketPrice('derived', 'fuel');
            b2pTradeCredits += fuelFee;
            addMaterialSpend(rid, fuelFee);
          }
        }
      } else {
        derivedConsumed.fuel += fUsed;
        addFlowDetail(derivedSinkMaps.fuel, HEX_BUILDING_DEFS.truck_station.name, fUsed);
      }
    }
  }

  for (const c of ownedCities) {
    const activeFab = getActiveCityBuildings(c, 'hitech_fab');
    if (activeFab > 0) {
      const labor = laborByCity.get(c.id)!;
      pubIndustryConsumers.push({
        id: `city:${c.id}:hitech_fab`,
        kind: 'hitech_fab',
        label: CITY_BUILDING_DEFS.hitech_fab.name,
        maxScale: energyRatio * labor.publicWorkforceRatio,
        inputsPerUnit: { rare: 12 * activeFab, oil: 8 * activeFab },
        outputMult: 16 * activeFab,
        ownership: 'public',
        cityId: c.id,
      });
    }
  }

  const availPubForIndustry = emptyRaw();
  const availPrivForIndustry = emptyRaw();
  for (const r of RAW_RESOURCE_LIST) {
    availPubForIndustry[r] = Math.max(0, stockpile.raw[r] + rawProduced[r] - rawConsumed[r]);
    availPrivForIndustry[r] = Math.max(
      0,
      privateStockpile.raw[r] + privateRawProduced[r] - privateRawConsumed[r]
    );
  }

  const industryAlloc = allocateDualInputs(
    pubIndustryConsumers,
    privIndustryConsumers,
    availPubForIndustry,
    availPrivForIndustry,
    autoProcure,
    b2gRemainingBudget,
    b2pRemainingBudget
  );

  b2gTradeCredits += industryAlloc.b2gTotalCost;
  b2pTradeCredits += industryAlloc.b2pTotalCost;
  b2gRemainingBudget = Math.max(0, b2gRemainingBudget - industryAlloc.b2gTotalCost);
  b2pRemainingBudget = Math.max(0, b2pRemainingBudget - industryAlloc.b2pTotalCost);

  for (const r of RAW_RESOURCE_LIST) {
    rawConsumed[r] += industryAlloc.pubConsumedFromPub[r] + industryAlloc.b2pPurchased[r];
    privateRawConsumed[r] += industryAlloc.privConsumedFromPriv[r] + industryAlloc.b2gPurchased[r];
    if (industryAlloc.b2gPurchased[r] > 0.01) {
      rawProduced[r] += industryAlloc.b2gPurchased[r];
      rawConsumed[r] += industryAlloc.b2gPurchased[r];
      addFlowDetail(rawSourceMaps[r], 'Закупка у частн. рынка (B2G)', industryAlloc.b2gPurchased[r]);
    }
    if (industryAlloc.b2pPurchased[r] > 0.01) {
      addFlowDetail(rawSinkMaps[r], 'Продано частным заводам (B2P)', industryAlloc.b2pPurchased[r]);
    }
  }

  for (const ic of pubIndustryConsumers) {
    const sc = industryAlloc.pubScales.get(ic.id) ?? 0;
    for (const [r, amt] of Object.entries(ic.inputsPerUnit)) {
      if ((amt ?? 0) > 0) {
        addFlowDetail(rawSinkMaps[r as RawResourceType], ic.label, sc * (amt ?? 0));
      }
    }
    buildingAllocations[ic.id] = ic.maxScale > 0 ? Number((sc / ic.maxScale).toFixed(2)) : 0;
    const prodAmt = ic.outputMult * sc;
    if (ic.kind === 'steel_mill') {
      derivedProduced.steel += prodAmt;
      addFlowDetail(derivedSourceMaps.steel, ic.label, prodAmt);
    } else if (ic.kind === 'refinery') {
      derivedProduced.fuel += prodAmt;
      addFlowDetail(derivedSourceMaps.fuel, ic.label, prodAmt);
    } else if (ic.kind === 'hitech_fab') {
      derivedProduced.hitech += prodAmt;
      addFlowDetail(derivedSourceMaps.hitech, ic.label, prodAmt);
    }
  }

  for (const ic of privIndustryConsumers) {
    const sc = industryAlloc.privScales.get(ic.id) ?? 0;
    const b2pCost = industryAlloc.b2pCostByConsumer.get(ic.id) ?? 0;
    addMaterialSpend(ic.cityId, b2pCost);
    buildingAllocations[ic.id] = ic.maxScale > 0 ? Number((sc / ic.maxScale).toFixed(2)) : 0;
    const prodAmt = ic.outputMult * sc;
    if (ic.kind === 'steel_mill') {
      privateDerivedProduced.steel += prodAmt;
      addPrivateOutputVal(ic.cityId, prodAmt * getResourceMarketPrice('derived', 'steel'));
    } else if (ic.kind === 'refinery') {
      privateDerivedProduced.fuel += prodAmt;
      addPrivateOutputVal(ic.cityId, prodAmt * getResourceMarketPrice('derived', 'fuel'));
    }
  }

  // 5.5 Ammo Plants (consume Steel -> produce Ammo)
  interface AmmoSpec {
    id: string;
    maxScale: number;
    steelAt1: number;
    ammoAt1: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubAmmoSpecs: AmmoSpec[] = [];
  const privAmmoSpecs: AmmoSpec[] = [];
  let pubAmmoSteelDemand = 0;
  let privAmmoSteelDemand = 0;

  for (const { tile: t, building: b } of ownedHexEntries) {
    if (b.type !== 'ammo_plant') continue;
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const rate = getHexBuildingRate(b);
    const maxScale = energyRatio * wf * lisEff * rate;
    const outMult = getHexLevelOutputMult(b.level);
    const steelAt1 = 8 * outMult;
    const ammoAt1 = 12 * outMult;
    const spec: AmmoSpec = {
      id: b.id,
      maxScale,
      steelAt1,
      ammoAt1,
      ownership: b.ownership,
      cityId: getTileRegionId(t),
    };
    if (b.ownership === 'private') {
      privAmmoSteelDemand += steelAt1 * maxScale;
      privAmmoSpecs.push(spec);
    } else {
      pubAmmoSteelDemand += steelAt1 * maxScale;
      pubAmmoSpecs.push(spec);
    }
  }

  if (pubAmmoSpecs.length > 0) {
    const availSteel = Math.max(
      0,
      stockpile.derived.steel + derivedProduced.steel - derivedConsumed.steel
    );
    const ratio = pubAmmoSteelDemand > 0 ? Math.min(1, availSteel / pubAmmoSteelDemand) : 0;
    for (const as of pubAmmoSpecs) {
      const sc = as.maxScale * ratio;
      const steelUsed = as.steelAt1 * sc;
      const ammoMade = as.ammoAt1 * sc;
      derivedConsumed.steel += steelUsed;
      derivedProduced.ammo += ammoMade;
      addFlowDetail(derivedSinkMaps.steel, HEX_BUILDING_DEFS.ammo_plant.name, steelUsed);
      addFlowDetail(derivedSourceMaps.ammo, HEX_BUILDING_DEFS.ammo_plant.name, ammoMade);
      buildingAllocations[as.id] = as.maxScale > 0 ? Number(ratio.toFixed(2)) : 0;
    }
  }
  if (privAmmoSpecs.length > 0) {
    const availPrivSteel = Math.max(
      0,
      privateStockpile.derived.steel + privateDerivedProduced.steel - privateDerivedConsumed.steel
    );
    const ratio = privAmmoSteelDemand > 0 ? Math.min(1, availPrivSteel / privAmmoSteelDemand) : 0;
    for (const as of privAmmoSpecs) {
      const sc = as.maxScale * ratio;
      const steelUsed = as.steelAt1 * sc;
      const ammoMade = as.ammoAt1 * sc;
      privateDerivedConsumed.steel += steelUsed;
      privateDerivedProduced.ammo += ammoMade;
      addPrivateOutputVal(as.cityId, ammoMade * getResourceMarketPrice('derived', 'ammo'));
      buildingAllocations[as.id] = as.maxScale > 0 ? Number(ratio.toFixed(2)) : 0;
    }
  }

  // 6. Causal Water Balance (AFTER power plants & refineries consumed water!) & Farms
  const cityHasRiverMap = new Map<string, boolean>();
  const waterNeedByCity = new Map<string, number>();
  let popWaterNeedFromStockpile = 0;
  for (const c of ownedCities) {
    const hasRiv = tileHasRiver(riverSet, c.x, c.y, state.width, state.height);
    cityHasRiverMap.set(c.id, hasRiv);
    const wNeed = hasRiv ? 0 : (c.pop / 1000) * 1.0;
    waterNeedByCity.set(c.id, wNeed);
    popWaterNeedFromStockpile += wNeed;
  }

  const availPrivWaterAfterInd = Math.max(
    0,
    privateStockpile.raw.water + privateRawProduced.water - privateRawConsumed.water
  );
  const availPubWaterAfterInd = Math.max(
    0,
    stockpile.raw.water + rawProduced.water - rawConsumed.water
  );
  const totalWaterAvail = availPrivWaterAfterInd + availPubWaterAfterInd;

  const privWaterSold = Math.min(availPrivWaterAfterInd, popWaterNeedFromStockpile);
  privateRawConsumed.water += privWaterSold;
  const pubWaterNeed = Math.max(0, popWaterNeedFromStockpile - privWaterSold);
  const pubWaterDelivered = Math.min(availPubWaterAfterInd, pubWaterNeed);
  rawConsumed.water += pubWaterNeed;
  addFlowDetail(rawSinkMaps.water, 'Население городов', pubWaterNeed);

  const waterAvailableForGrowth = totalWaterAvail - popWaterNeedFromStockpile;
  const waterRatio =
    popWaterNeedFromStockpile > 0
      ? Math.min(1.2, Math.max(0.4, totalWaterAvail / Math.max(1, popWaterNeedFromStockpile)))
      : 1;
  const waterFarmBonus = waterAvailableForGrowth >= 0 ? 1.3 : 0.85;

  // Farms use exact post-industry waterFarmBonus
  for (const { tile: t, building: b } of ownedHexEntries) {
    if (b.type !== 'farm') continue;
    const wf = getBuildingWorkforceRatio(t, b);
    const res = computeHexExtractionForecast(
      t,
      b,
      state,
      logistics,
      energyRatio,
      wf,
      waterFarmBonus,
      riverSet
    );
    const rid = getTileRegionId(t);
    if (b.ownership === 'private') {
      privateDerivedProduced.food += res.delivered;
      addPrivateOutputVal(rid, res.delivered * getResourceMarketPrice('derived', 'food'));
    } else {
      derivedProduced.food += res.delivered;
      addFlowDetail(derivedSourceMaps.food, HEX_BUILDING_DEFS.farm.name, res.delivered);
    }
  }

  // 7. Food Clearing (B2C + Military + Biofuel Plants)
  let totalCityFoodBaseline = 0;
  let totalCityFoodNeed = 0;
  const foodNeedByCity = new Map<string, number>();
  for (const c of ownedCities) {
    totalCityFoodBaseline += 8.8;
    const fNeed = (c.pop / 1000) * 2.0;
    foodNeedByCity.set(c.id, fNeed);
    totalCityFoodNeed += fNeed;
  }
  derivedProduced.food += totalCityFoodBaseline;
  addFlowDetail(derivedSourceMaps.food, 'Городское хозяйство', totalCityFoodBaseline);

  const availPrivFood = Math.max(
    0,
    privateStockpile.derived.food + privateDerivedProduced.food - privateDerivedConsumed.food
  );
  const privFoodSoldToCiv = Math.min(availPrivFood, totalCityFoodNeed);
  privateDerivedConsumed.food += privFoodSoldToCiv;
  const pubCivFoodNeed = Math.max(0, totalCityFoodNeed - privFoodSoldToCiv);
  const availPubFoodForCiv = Math.max(0, stockpile.derived.food + derivedProduced.food);
  const pubFoodDeliveredToCiv = Math.min(availPubFoodForCiv, pubCivFoodNeed);
  derivedConsumed.food += pubCivFoodNeed;
  addFlowDetail(derivedSinkMaps.food, 'Население городов', pubCivFoodNeed);

  // Reserve food upkeep (reserves & training orders eat every turn directly from stockpile)
  const reserveFoodNeed = getReservesFoodUpkeep(state, faction);
  if (reserveFoodNeed > 0) {
    derivedConsumed.food += reserveFoodNeed;
    addFlowDetail(derivedSinkMaps.food, 'Питание резервов', reserveFoodNeed);
  }
  // Active units eat from their internal food buffers, refilled when inSupply (estimated here for forecast clarity)
  let unitFoodRefillNeed = 0;
  for (const u of ownedUnits) {
    const model = getUnitModel(state, u);
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));
    const inSup = logistics.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    if (inSup) {
      const dailyFood = model.foodPerTurn * (u.size / Math.max(1, model.fullSize));
      const postEat = Math.max(0, (u.food ?? cap) - dailyFood);
      unitFoodRefillNeed += Math.max(0, cap - postEat);
    }
  }
  if (unitFoodRefillNeed > 0) {
    addFlowDetail(derivedSinkMaps.food, 'Войска (пополнение буфера)', Number(unitFoodRefillNeed.toFixed(1)));
  }

  // Biofuel plants per sector using sector food surplus
  interface BiofuelSpec {
    id: string;
    maxScale: number;
    foodAt1: number;
    fuelAt1: number;
    ownership: 'public' | 'private';
    cityId: string;
  }
  const pubBioSpecs: BiofuelSpec[] = [];
  const privBioSpecs: BiofuelSpec[] = [];
  let pubBioDemand = 0;
  let privBioDemand = 0;

  for (const { tile: t, building: b } of ownedHexEntries) {
    if (b.type !== 'biofuel_plant') continue;
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    const lisEff = logi ? logi.efficiency : 0;
    const wf = getBuildingWorkforceRatio(t, b);
    const rate = getHexBuildingRate(b);
    const maxScale = energyRatio * wf * lisEff * rate;
    const outMult = getHexLevelOutputMult(b.level);
    const foodAt1 = 36 * outMult;
    const fuelAt1 = 12 * outMult;
    const spec: BiofuelSpec = {
      id: b.id,
      maxScale,
      foodAt1,
      fuelAt1,
      ownership: b.ownership,
      cityId: getTileRegionId(t),
    };
    if (b.ownership === 'private') {
      privBioDemand += foodAt1 * maxScale;
      privBioSpecs.push(spec);
    } else {
      pubBioDemand += foodAt1 * maxScale;
      pubBioSpecs.push(spec);
    }
  }

  if (pubBioSpecs.length > 0) {
    const availFoodForPubBio = Math.max(
      0,
      stockpile.derived.food + derivedProduced.food - derivedConsumed.food
    );
    const bioRatio = pubBioDemand > 0 ? Math.min(1, availFoodForPubBio / pubBioDemand) : 0;
    for (const bs of pubBioSpecs) {
      const sc = bs.maxScale * bioRatio;
      const foodUsed = bs.foodAt1 * sc;
      const fuelMade = bs.fuelAt1 * sc;
      derivedConsumed.food += foodUsed;
      derivedProduced.fuel += fuelMade;
      addFlowDetail(derivedSinkMaps.food, HEX_BUILDING_DEFS.biofuel_plant.name, foodUsed);
      addFlowDetail(derivedSourceMaps.fuel, HEX_BUILDING_DEFS.biofuel_plant.name, fuelMade);
      buildingAllocations[bs.id] = bs.maxScale > 0 ? Number(bioRatio.toFixed(2)) : 0;
    }
  }

  if (privBioSpecs.length > 0) {
    const availFoodForPrivBio = Math.max(
      0,
      privateStockpile.derived.food + privateDerivedProduced.food - privateDerivedConsumed.food
    );
    const bioRatio = privBioDemand > 0 ? Math.min(1, availFoodForPrivBio / privBioDemand) : 0;
    for (const bs of privBioSpecs) {
      const sc = bs.maxScale * bioRatio;
      const foodUsed = bs.foodAt1 * sc;
      const fuelMade = bs.fuelAt1 * sc;
      privateDerivedConsumed.food += foodUsed;
      privateDerivedProduced.fuel += fuelMade;
      addPrivateOutputVal(bs.cityId, fuelMade * getResourceMarketPrice('derived', 'fuel'));
      buildingAllocations[bs.id] = bs.maxScale > 0 ? Number(bioRatio.toFixed(2)) : 0;
    }
  }

  // 8. Civilian Heating & Civilian Fuel (Private first B2C -> State fallback)
  const civTierByCity = new Map<string, CivTier>();
  const heatingNeedByCity = new Map<string, number>();
  const heatingSatByCity = new Map<string, number>();
  const fuelNeedByCity = new Map<string, number>();
  const fuelSatByCity = new Map<string, number>();

  let availPubCoal = Math.max(0, stockpile.raw.coal + rawProduced.coal - rawConsumed.coal);
  let availPrivCoal = Math.max(
    0,
    privateStockpile.raw.coal + privateRawProduced.coal - privateRawConsumed.coal
  );
  let availPubTimber = Math.max(0, stockpile.raw.timber + rawProduced.timber - rawConsumed.timber);
  let availPrivTimber = Math.max(
    0,
    privateStockpile.raw.timber + privateRawProduced.timber - privateRawConsumed.timber
  );
  let availPubFuel = Math.max(0, stockpile.derived.fuel + derivedProduced.fuel - derivedConsumed.fuel);
  let availPrivFuel = Math.max(
    0,
    privateStockpile.derived.fuel + privateDerivedProduced.fuel - privateDerivedConsumed.fuel
  );

  let civHeatTimberConsumed = 0;
  let civHeatCoalConsumed = 0;
  let civFuelConsumed = 0;
  let totalHeatNeedTier1Plus = 0;
  let totalFuelNeedAll = 0;

  for (const c of ownedCities) {
    const tier = computeCityCivTier(c);
    civTierByCity.set(c.id, tier);
    const tMeta = CIV_TIER_META[tier];

    const heatNeed = Number(((c.pop / 1000) * tMeta.heatPer1k).toFixed(1));
    heatingNeedByCity.set(c.id, heatNeed);
    if (tier >= 1) totalHeatNeedTier1Plus += heatNeed;

    const fNeed = Number(((c.pop / 1000) * tMeta.fuelPer1k).toFixed(1));
    fuelNeedByCity.set(c.id, fNeed);
    totalFuelNeedAll += fNeed;
  }

  const coalDesiredTier1Plus = totalHeatNeedTier1Plus / 1.4;
  const privCoalForTier1 = Math.min(availPrivCoal, coalDesiredTier1Plus);
  availPrivCoal -= privCoalForTier1;
  const pubCoalForTier1 = Math.min(availPubCoal, coalDesiredTier1Plus - privCoalForTier1);
  availPubCoal -= pubCoalForTier1;
  const totalCoalForTier1 = privCoalForTier1 + pubCoalForTier1;
  const coalSatRatioTier1Plus =
    totalHeatNeedTier1Plus > 0 ? Math.min(1, (totalCoalForTier1 * 1.4) / totalHeatNeedTier1Plus) : 1;

  let totalRemainingHeatNeed = 0;
  const remHeatByCity = new Map<string, number>();
  for (const c of ownedCities) {
    const tier = civTierByCity.get(c.id) ?? 0;
    const hNeed = heatingNeedByCity.get(c.id) ?? 0;
    const coveredByCoal = tier >= 1 ? hNeed * coalSatRatioTier1Plus : 0;
    const rem = Math.max(0, hNeed - coveredByCoal);
    remHeatByCity.set(c.id, rem);
    totalRemainingHeatNeed += rem;
  }

  const privTimberForHeat = Math.min(availPrivTimber, totalRemainingHeatNeed);
  availPrivTimber -= privTimberForHeat;
  const pubTimberForHeat = Math.min(availPubTimber, totalRemainingHeatNeed - privTimberForHeat);
  availPubTimber -= pubTimberForHeat;
  const totalTimberForHeat = privTimberForHeat + pubTimberForHeat;
  const timberSatRatio =
    totalRemainingHeatNeed > 0 ? Math.min(1, totalTimberForHeat / totalRemainingHeatNeed) : 1;

  const leftoverHeatAfterTimber = Math.max(0, totalRemainingHeatNeed - totalTimberForHeat);
  const extraCoalDesired = leftoverHeatAfterTimber / 1.4;
  const privExtraCoal = Math.min(availPrivCoal, extraCoalDesired);
  availPrivCoal -= privExtraCoal;
  const pubExtraCoal = Math.min(availPubCoal, extraCoalDesired - privExtraCoal);
  availPubCoal -= pubExtraCoal;
  const extraCoalSatRatio =
    leftoverHeatAfterTimber > 0
      ? Math.min(1, ((privExtraCoal + pubExtraCoal) * 1.4) / leftoverHeatAfterTimber)
      : 0;

  const privCoalHeatTotal = privCoalForTier1 + privExtraCoal;
  const pubCoalHeatTotal = pubCoalForTier1 + pubExtraCoal;
  privateRawConsumed.coal += privCoalHeatTotal;
  rawConsumed.coal += pubCoalHeatTotal;
  privateRawConsumed.timber += privTimberForHeat;
  rawConsumed.timber += pubTimberForHeat;
  civHeatCoalConsumed = privCoalHeatTotal + pubCoalHeatTotal;
  civHeatTimberConsumed = privTimberForHeat + pubTimberForHeat;
  addFlowDetail(rawSinkMaps.coal, 'Отопление городов', pubCoalHeatTotal);
  addFlowDetail(rawSinkMaps.timber, 'Отопление городов', pubTimberForHeat);

  const privCivFuelSold = Math.min(availPrivFuel, totalFuelNeedAll);
  availPrivFuel -= privCivFuelSold;
  const pubCivFuelSold = Math.min(availPubFuel, totalFuelNeedAll - privCivFuelSold);
  availPubFuel -= pubCivFuelSold;
  civFuelConsumed = privCivFuelSold + pubCivFuelSold;
  privateDerivedConsumed.fuel += privCivFuelSold;
  derivedConsumed.fuel += pubCivFuelSold;
  addFlowDetail(derivedSinkMaps.fuel, 'Гражданский транспорт', pubCivFuelSold);

  const fuelSatRatioGlobal = totalFuelNeedAll > 0 ? Math.min(1, civFuelConsumed / totalFuelNeedAll) : 1;
  for (const c of ownedCities) {
    const tier = civTierByCity.get(c.id) ?? 0;
    const hNeed = heatingNeedByCity.get(c.id) ?? 0;
    if (hNeed > 0) {
      const covered1 = tier >= 1 ? hNeed * coalSatRatioTier1Plus : 0;
      const rem1 = remHeatByCity.get(c.id) ?? 0;
      const covered2 = rem1 * timberSatRatio;
      const rem2 = Math.max(0, rem1 - covered2);
      const covered3 = rem2 * extraCoalSatRatio;
      heatingSatByCity.set(c.id, Math.min(1, (covered1 + covered2 + covered3) / hNeed));
    } else {
      heatingSatByCity.set(c.id, 1);
    }
    const fNeed = fuelNeedByCity.get(c.id) ?? 0;
    fuelSatByCity.set(c.id, fNeed > 0 ? fuelSatRatioGlobal : 1);
  }

  // Unit fuel & ammo buffer refill forecast details (actual stock deduction occurs in END_TURN refillUnitSupplies)
  let unitFuelRefillEst = 0;
  let unitAmmoRefillEst = 0;
  for (const u of ownedUnits) {
    const model = getUnitModel(state, u);
    const inSup = logistics.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    if (!inSup) continue;
    const cap = model.supplyCapacity * (u.size / Math.max(1, model.fullSize));
    if (model.fuelPerMove > 0) {
      unitFuelRefillEst += Math.max(0, cap - (u.fuel ?? cap));
    }
    unitAmmoRefillEst += Math.max(0, cap - (u.ammo ?? cap));
  }
  if (unitFuelRefillEst > 0.05) {
    addFlowDetail(derivedSinkMaps.fuel, 'Пополнение баков войск', Number(unitFuelRefillEst.toFixed(1)));
  }
  if (unitAmmoRefillEst > 0.05) {
    addFlowDetail(derivedSinkMaps.ammo, 'Пополнение БК войск', Number(unitAmmoRefillEst.toFixed(1)));
  }

  // 9. B2G Auto-Procurement for any remaining State Deficits (food, fuel, water, coal, timber, etc.)
  let totalB2GStateSales = b2gTradeCredits;
  if (autoProcure && b2gRemainingBudget > 0.01) {
    const procureDeficit = (
      category: 'raw' | 'derived',
      res: RawResourceType | Exclude<DerivedResourceType, 'credits'>,
      sinkLabel: string
    ) => {
      if (b2gRemainingBudget <= 0.01) return;
      const stateBal =
        category === 'raw'
          ? stockpile.raw[res as RawResourceType] +
            rawProduced[res as RawResourceType] -
            rawConsumed[res as RawResourceType]
          : stockpile.derived[res as Exclude<DerivedResourceType, 'credits'>] +
            derivedProduced[res as Exclude<DerivedResourceType, 'credits'>] -
            derivedConsumed[res as Exclude<DerivedResourceType, 'credits'>];
      if (stateBal >= -0.01) return;
      const privSurp =
        category === 'raw'
          ? Math.max(
              0,
              privateStockpile.raw[res as RawResourceType] +
                privateRawProduced[res as RawResourceType] -
                privateRawConsumed[res as RawResourceType]
            )
          : Math.max(
              0,
              privateStockpile.derived[res as Exclude<DerivedResourceType, 'credits'>] +
                privateDerivedProduced[res as Exclude<DerivedResourceType, 'credits'>] -
                privateDerivedConsumed[res as Exclude<DerivedResourceType, 'credits'>]
            );
      if (privSurp <= 0.01) return;
      const price = getResourceMarketPrice(category, res);
      const qty = Math.min(-stateBal, privSurp, b2gRemainingBudget / price);
      if (qty <= 0.01) return;
      const cost = qty * price;
      b2gRemainingBudget = Math.max(0, b2gRemainingBudget - cost);
      totalB2GStateSales += cost;
      b2gTradeCredits += cost;
      if (category === 'raw') {
        const key = res as RawResourceType;
        privateRawConsumed[key] += qty;
        rawProduced[key] += qty;
        addFlowDetail(rawSourceMaps[key], sinkLabel, qty);
      } else {
        const key = res as Exclude<DerivedResourceType, 'credits'>;
        privateDerivedConsumed[key] += qty;
        derivedProduced[key] += qty;
        addFlowDetail(derivedSourceMaps[key], sinkLabel, qty);
      }
    };

    procureDeficit('derived', 'food', 'Автозакупка у частников (B2G)');
    procureDeficit('derived', 'fuel', 'Автозакупка у частников (B2G)');
    for (const r of RAW_RESOURCE_LIST) {
      procureDeficit('raw', r, 'Автозакупка у частников (B2G)');
    }
  }

  const foodBalance = stockpile.derived.food + derivedProduced.food - derivedConsumed.food;
  const foodDeficit = foodBalance < 0;
  const totalFoodProducedCombined =
    stockpile.derived.food +
    derivedProduced.food +
    privateStockpile.derived.food +
    privateDerivedProduced.food;
  const totalFoodConsumedCombined = derivedConsumed.food + privateDerivedConsumed.food;
  const foodAdequacy =
    totalFoodConsumedCombined > 0
      ? Math.min(1, Math.max(0.15, totalFoodProducedCombined / totalFoodConsumedCombined))
      : 1;

  // 10. B2C Retail Market Value Breakdown per City
  const totalFoodDeliveredCiv = privFoodSoldToCiv + pubFoodDeliveredToCiv;
  const totalWaterDeliveredCiv = privWaterSold + pubWaterDelivered;
  const totalCoalDeliveredCiv = privCoalHeatTotal + pubCoalHeatTotal;
  const totalTimberDeliveredCiv = privTimberForHeat + pubTimberForHeat;
  const totalFuelDeliveredCiv = civFuelConsumed;

  const privShareFood = totalFoodDeliveredCiv > 0 ? privFoodSoldToCiv / totalFoodDeliveredCiv : 0;
  const privShareWater = totalWaterDeliveredCiv > 0 ? privWaterSold / totalWaterDeliveredCiv : 0;
  const privShareCoal = totalCoalDeliveredCiv > 0 ? privCoalHeatTotal / totalCoalDeliveredCiv : 0;
  const privShareTimber = totalTimberDeliveredCiv > 0 ? privTimberForHeat / totalTimberDeliveredCiv : 0;
  const privShareFuel = totalFuelDeliveredCiv > 0 ? privCivFuelSold / totalFuelDeliveredCiv : 0;

  const foodDelivRatio = totalCityFoodNeed > 0 ? Math.min(1, totalFoodDeliveredCiv / totalCityFoodNeed) : 1;
  const waterDelivRatio =
    popWaterNeedFromStockpile > 0 ? Math.min(1, totalWaterDeliveredCiv / popWaterNeedFromStockpile) : 1;

  const cityPrivGoodsVal = new Map<string, number>();
  const cityStateGoodsVal = new Map<string, number>();

  for (const c of ownedCities) {
    const fDeliv = (foodNeedByCity.get(c.id) ?? 0) * foodDelivRatio;
    const wDeliv = (waterNeedByCity.get(c.id) ?? 0) * waterDelivRatio;
    const cDeliv =
      totalHeatNeedTier1Plus > 0 || leftoverHeatAfterTimber > 0
        ? (() => {
            const tier = civTierByCity.get(c.id) ?? 0;
            const hNeed = heatingNeedByCity.get(c.id) ?? 0;
            const c1 = tier >= 1 ? (hNeed * coalSatRatioTier1Plus) / 1.4 : 0;
            const rem1 = remHeatByCity.get(c.id) ?? 0;
            const tDel = rem1 * timberSatRatio;
            const rem2 = Math.max(0, rem1 - tDel);
            const c2 = (rem2 * extraCoalSatRatio) / 1.4;
            return { coal: c1 + c2, timber: tDel };
          })()
        : { coal: 0, timber: 0 };
    const fuelDeliv = (fuelNeedByCity.get(c.id) ?? 0) * fuelSatRatioGlobal;

    const pVal =
      fDeliv * privShareFood * getResourceMarketPrice('derived', 'food') +
      wDeliv * privShareWater * getResourceMarketPrice('raw', 'water') +
      cDeliv.coal * privShareCoal * getResourceMarketPrice('raw', 'coal') +
      cDeliv.timber * privShareTimber * getResourceMarketPrice('raw', 'timber') +
      fuelDeliv * privShareFuel * getResourceMarketPrice('derived', 'fuel');

    const sVal =
      fDeliv * (1 - privShareFood) * getResourceMarketPrice('derived', 'food') +
      wDeliv * (1 - privShareWater) * getResourceMarketPrice('raw', 'water') +
      cDeliv.coal * (1 - privShareCoal) * getResourceMarketPrice('raw', 'coal') +
      cDeliv.timber * (1 - privShareTimber) * getResourceMarketPrice('raw', 'timber') +
      fuelDeliv * (1 - privShareFuel) * getResourceMarketPrice('derived', 'fuel');

    cityPrivGoodsVal.set(c.id, pVal);
    cityStateGoodsVal.set(c.id, sVal);
  }

  // 10.5 External Trade with Free Villages (Private Sector sells surplus food, water, fuel, steel)
  const villagePartnerMap = getVillageTradePartnerMap(state);
  const pairedVillages: { village: Village; city: City; food: number; water: number; fuel: number; steel: number }[] = [];
  for (const v of state.villages) {
    const partner = villagePartnerMap.get(v.id);
    if (!partner || partner.owner !== faction) continue;
    const popK = v.pop / 1000;
    pairedVillages.push({
      village: v,
      city: partner,
      food: popK * VILLAGE_DEMAND_PER_1K.food,
      water: popK * VILLAGE_DEMAND_PER_1K.water,
      fuel: popK * VILLAGE_DEMAND_PER_1K.fuel,
      steel: popK * VILLAGE_DEMAND_PER_1K.steel,
    });
  }

  const villageGrossByCity = new Map<string, number>();
  const villageSalesTaxByCity = new Map<string, number>();
  const villageNetRevByCity = new Map<string, number>();
  const villageVolByCity = new Map<string, number>();
  const villageTradeBreakdown = { food: 0, water: 0, fuel: 0, steel: 0 };
  let villageTradeVolume = 0;
  let villageTradeCredits = 0;
  let villageTradeNetCredits = 0;
  let villageTradeSalesTax = 0;

  if (pairedVillages.length > 0) {
    const tradeResources: Array<{
      key: 'food' | 'water' | 'fuel' | 'steel';
      category: 'raw' | 'derived';
      getAvail: () => number;
      addConsumed: (qty: number) => void;
    }> = [
      {
        key: 'food',
        category: 'derived',
        getAvail: () =>
          Math.max(0, privateStockpile.derived.food + privateDerivedProduced.food - privateDerivedConsumed.food),
        addConsumed: (qty) => {
          privateDerivedConsumed.food += qty;
        },
      },
      {
        key: 'water',
        category: 'raw',
        getAvail: () =>
          Math.max(0, privateStockpile.raw.water + privateRawProduced.water - privateRawConsumed.water),
        addConsumed: (qty) => {
          privateRawConsumed.water += qty;
        },
      },
      {
        key: 'fuel',
        category: 'derived',
        getAvail: () =>
          Math.max(0, privateStockpile.derived.fuel + privateDerivedProduced.fuel - privateDerivedConsumed.fuel),
        addConsumed: (qty) => {
          privateDerivedConsumed.fuel += qty;
        },
      },
      {
        key: 'steel',
        category: 'derived',
        getAvail: () =>
          Math.max(0, privateStockpile.derived.steel + privateDerivedProduced.steel - privateDerivedConsumed.steel),
        addConsumed: (qty) => {
          privateDerivedConsumed.steel += qty;
        },
      },
    ];

    for (const res of tradeResources) {
      const avail = res.getAvail();
      if (avail <= 0.05) continue;
      const totalDemand = pairedVillages.reduce((s, item) => s + item[res.key], 0);
      if (totalDemand <= 0.05) continue;

      const scale = Math.min(1, avail / totalDemand);
      const unitPrice = getResourceMarketPrice(res.category, res.key) * VILLAGE_TRADE_PRICE_MULT;
      let remainingAvail = avail;
      let totalSoldRes = 0;

      for (const item of pairedVillages) {
        if (remainingAvail <= 0.01) break;
        const desired = item[res.key] * scale;
        const sold = Math.min(remainingAvail, Number(desired.toFixed(1)));
        if (sold <= 0.01) continue;
        remainingAvail = Math.max(0, Number((remainingAvail - sold).toFixed(4)));
        totalSoldRes += sold;

        const gross = sold * unitPrice;
        villageGrossByCity.set(item.city.id, (villageGrossByCity.get(item.city.id) ?? 0) + gross);
        villageVolByCity.set(item.city.id, (villageVolByCity.get(item.city.id) ?? 0) + sold);
      }

      if (totalSoldRes > 0) {
        const roundedSold = Number(Math.min(avail, totalSoldRes).toFixed(1));
        res.addConsumed(roundedSold);
        villageTradeBreakdown[res.key] = roundedSold;
        villageTradeVolume += roundedSold;
      }
    }

    for (const c of ownedCities) {
      const gross = Number((villageGrossByCity.get(c.id) ?? 0).toFixed(1));
      if (gross <= 0) continue;
      const tax = Number((gross * (c.policy.salesTaxRate / 100)).toFixed(1));
      const net = Number(Math.max(0, gross - tax).toFixed(1));
      villageSalesTaxByCity.set(c.id, tax);
      villageNetRevByCity.set(c.id, net);
      villageTradeCredits += gross;
      villageTradeSalesTax += tax;
      villageTradeNetCredits += net;
    }
  }

  // Energy Grid Tariff Settlement (Net exporter = State pays Private; Net importer = Private pays State)
  const netPrivEnergy = privEnergyProduced - privEnergyRequired * energyRatio;
  const desiredEnergyPayoutTotal =
    netPrivEnergy > 0.05 ? Number((netPrivEnergy * ENERGY_TARIFF_PRICE).toFixed(1)) : 0;
  const desiredEnergyBillTotal =
    netPrivEnergy < -0.05 ? Number(((-netPrivEnergy) * ENERGY_TARIFF_PRICE).toFixed(1)) : 0;

  if (desiredEnergyBillTotal > 0) {
    const totalPrivNeed = Math.max(
      1e-6,
      Array.from(privEnergyNeedByCity.values()).reduce((s, v) => s + v, 0)
    );
    for (const c of ownedCities) {
      const share = (privEnergyNeedByCity.get(c.id) ?? 0) / totalPrivNeed;
      if (share > 0) {
        addMaterialSpend(c.id, desiredEnergyBillTotal * share);
      }
    }
  }

  // Output value weights for distributing faction-wide B2C & B2G sales revenue across regions
  const totalPrivateOutputValue = Array.from(privateOutputValueByCity.values()).reduce(
    (s, v) => s + v,
    0
  );
  const totalPrivateWorkersSum = ownedCities.reduce(
    (s, c) => s + (laborByCity.get(c.id)?.privateWorkers ?? 0),
    0
  );
  const totalPrivateBuildingsSum = Math.max(1, privateBuildingsTotal);

  const getRegionSalesShare = (c: City): number => {
    if (totalPrivateOutputValue > 0.01) {
      return (privateOutputValueByCity.get(c.id) ?? 0) / totalPrivateOutputValue;
    }
    if (totalPrivateWorkersSum > 0) {
      return (laborByCity.get(c.id)?.privateWorkers ?? 0) / totalPrivateWorkersSum;
    }
    if (privateBuildingsTotal > 0) {
      const cnt = (tilesByRegion.get(c.id) ?? []).reduce(
        (s, t) => s + t.buildings.filter((b) => b.ownership === 'private').length,
        0
      );
      return cnt / totalPrivateBuildingsSum;
    }
    return populationTotal > 0 ? c.pop / populationTotal : 1 / Math.max(1, ownedCities.length);
  };

  // Pre-compute social stats, QoL, and demographics (independent of monetary payRatio pass)
  const regionSocialMap = new Map<
    string,
    {
      civTier: CivTier;
      hasRiver: boolean;
      health: number;
      safety: number;
      entertainment: number;
      heatingNeed: number;
      heatingSatisfied: number;
      fuelNeed: number;
      fuelSatisfied: number;
      qol: number;
      breakdown: QoLBreakdown;
      demo: ReturnType<typeof computeDemographicsForecast>;
      housingCap: number;
      privCount: number;
    }
  >();
  let qolWeightedSum = 0;

  for (const c of ownedCities) {
    const regTiles = tilesByRegion.get(c.id) ?? [];
    let privCount = 0;
    for (const t of regTiles) {
      for (const b of t.buildings) {
        if (b.ownership === 'private') privCount++;
      }
    }
    const civTier = civTierByCity.get(c.id) ?? 0;
    const hasRiver = cityHasRiverMap.get(c.id) ?? false;
    const localWaterRatio = hasRiver ? 1.0 : waterRatio;
    const unitsInRegion = ownedUnits.filter((u) => hexDistance(u.x, u.y, c.x, c.y, state.width) <= 3).length;
    const { health, safety, entertainment } = computeRegionSocialStats(
      c,
      regTiles,
      unitsInRegion,
      localWaterRatio,
      foodAdequacy
    );
    const heatingNeed = heatingNeedByCity.get(c.id) ?? 0;
    const heatingSatisfied = heatingSatByCity.get(c.id) ?? 1;
    const fuelNeed = fuelNeedByCity.get(c.id) ?? 0;
    const fuelSatisfied = fuelSatByCity.get(c.id) ?? 1;

    const { qol, breakdown } = computeCityQoL(
      c,
      civTier,
      foodAdequacy,
      localWaterRatio,
      energyRatio,
      heatingSatisfied,
      fuelSatisfied,
      health,
      safety,
      entertainment
    );
    const demo = computeDemographicsForecast(c, qol, health, foodDeficit, localWaterRatio);
    const housingCap = getCityPopCap(c);
    qolWeightedSum += qol * c.pop;
    regionSocialMap.set(c.id, {
      civTier,
      hasRiver,
      health,
      safety,
      entertainment,
      heatingNeed,
      heatingSatisfied,
      fuelNeed,
      fuelSatisfied,
      qol,
      breakdown,
      demo,
      housingCap,
      privCount,
    });
  }

  // 11. Closed-Loop Monetary Settlement (2-3 quick iterations so Treasury includes same-turn taxes/sales!)
  const totalPrivEnergyProd = Array.from(privEnergyProdByCity.values()).reduce((s, v) => s + v, 0);
  const ruinsStateCredits = derivedProduced.credits; // Credits mined from public recyclers

  interface SettledCityMoney {
    publicWagesCost: number;
    subsidyCost: number;
    citizenSpending: number;
    salesTaxCollected: number;
    stateRetailCredits: number;
    privateRetailRevenue: number;
    privateStateSalesRevenue: number;
    privateEnergyRevenue: number;
    privateRuinsRevenue: number;
    privateVillageTradeRevenue: number;
    privateRevenue: number;
    privateMaterialSpend: number;
    privateWagesPaid: number;
    effectivePrivateWage: number;
    privateDividends: number;
    privatePoolPayrollDraw: number;
    privatePoolSaveEst: number;
    incomeTaxCollected: number;
  }

  const settleMonetaryPass = (payRatio: number) => {
    const cityB2CPriv = new Map<string, number>();
    const cityMoneyDraft = new Map<
      string,
      {
        publicWagesCost: number;
        subsidyCost: number;
        citizenSpending: number;
        salesTaxCollected: number;
        stateRetailCredits: number;
      }
    >();

    let totalPrivRetailPool = 0;
    let totalStateRetailPool = 0;
    let totalSalesTax = 0;

    for (const c of ownedCities) {
      const labor = laborByCity.get(c.id)!;
      const publicWagesCost = Number(
        (((labor.publicWorkers / 1000) * c.policy.publicWage) * payRatio).toFixed(1)
      );
      const subsidyCost = Number((c.policy.subsidyPerTurn * payRatio).toFixed(1));

      const cashBeforeSpend = c.privateEco.citizenCredits + publicWagesCost;
      const pVal = cityPrivGoodsVal.get(c.id) ?? 0;
      const sVal = cityStateGoodsVal.get(c.id) ?? 0;
      const desiredSpend = pVal + sVal;
      const maxAffordableSpend = cashBeforeSpend * 0.55;
      const spendScale = desiredSpend > 0 ? Math.min(1, maxAffordableSpend / desiredSpend) : 0;

      const citizenSpending = Number((desiredSpend * spendScale).toFixed(1));
      const citizenSalesTax = Number((citizenSpending * (c.policy.salesTaxRate / 100)).toFixed(1));
      const privGross = pVal * spendScale;
      const privAfterTax = Number((privGross * (1 - c.policy.salesTaxRate / 100)).toFixed(1));
      const stateRetailCredits = Number(
        Math.max(0, citizenSpending - citizenSalesTax - privAfterTax).toFixed(1)
      );
      const cityVillageSalesTax = villageSalesTaxByCity.get(c.id) ?? 0;
      const salesTaxCollected = Number((citizenSalesTax + cityVillageSalesTax).toFixed(1));

      cityB2CPriv.set(c.id, privAfterTax);
      totalPrivRetailPool += privAfterTax;
      totalStateRetailPool += stateRetailCredits;
      totalSalesTax += salesTaxCollected;

      cityMoneyDraft.set(c.id, {
        publicWagesCost,
        subsidyCost,
        citizenSpending,
        salesTaxCollected,
        stateRetailCredits,
      });
    }

    const energyPayoutActual = Number((desiredEnergyPayoutTotal * payRatio).toFixed(1));
    const settled = new Map<string, SettledCityMoney>();
    let totalIncomeTax = 0;
    let totalPublicWages = 0;
    let totalSubsidies = 0;
    let totalEnergyBillCollected = 0;

    for (const c of ownedCities) {
      const labor = laborByCity.get(c.id)!;
      const draft = cityMoneyDraft.get(c.id)!;
      const share = getRegionSalesShare(c);

      const privateRetailRevenue = Number((totalPrivRetailPool * share).toFixed(1));
      const privateStateSalesRevenue = Number((totalB2GStateSales * share).toFixed(1));
      const energyShare =
        totalPrivEnergyProd > 0.01 ? (privEnergyProdByCity.get(c.id) ?? 0) / totalPrivEnergyProd : 0;
      const privateEnergyRevenue = Number((energyPayoutActual * energyShare).toFixed(1));
      const privateRuinsRevenue = Number((ruinsPrivateCreditsByCity.get(c.id) ?? 0).toFixed(1));
      const privateVillageTradeRevenue = Number((villageNetRevByCity.get(c.id) ?? 0).toFixed(1));

      const privateRevenue = Number(
        (
          privateRetailRevenue +
          privateStateSalesRevenue +
          privateEnergyRevenue +
          privateRuinsRevenue +
          privateVillageTradeRevenue
        ).toFixed(1)
      );

      const rawMatSpend = materialSpendByCity.get(c.id) ?? 0;
      const maxMatSpend = privateRevenue + c.privateEco.regionalPool;
      const privateMaterialSpend = Number(Math.min(rawMatSpend, maxMatSpend).toFixed(1));

      const operatingRevenue = Math.max(0, Number((privateRevenue - privateMaterialSpend).toFixed(1)));
      const extraPoolMaterialSpend = Math.max(
        0,
        Number((privateMaterialSpend - privateRevenue).toFixed(1))
      );
      const remainingPoolAfterMat = Math.max(0, c.privateEco.regionalPool - extraPoolMaterialSpend);

      const desiredPrivateWages = (labor.privateWorkers / 1000) * labor.privateWage;
      const workingCapBuffer = Number((remainingPoolAfterMat * 0.5).toFixed(1));
      const maxPayroll = operatingRevenue + workingCapBuffer;
      const privateWagesPaid = Number(Math.min(maxPayroll, desiredPrivateWages).toFixed(1));
      const effectivePrivateWage =
        labor.privateWorkers > 0
          ? Number(
              Math.min(labor.privateWage, privateWagesPaid / (labor.privateWorkers / 1000)).toFixed(1)
            )
          : 0;

      const privatePoolPayrollDraw = Number(Math.max(0, privateWagesPaid - operatingRevenue).toFixed(1));
      const privateNet = Math.max(0, Number((operatingRevenue - privateWagesPaid).toFixed(1)));
      const privateDividends = privateNet > 0 ? Number((privateNet * 0.65).toFixed(1)) : 0;
      const privateRetained = Number((privateNet - privateDividends).toFixed(1));
      const privatePoolSaveEst = Number(
        (privateRetained + draft.subsidyCost - privatePoolPayrollDraw - extraPoolMaterialSpend).toFixed(1)
      );

      const grossCitizenIncome = draft.publicWagesCost + privateWagesPaid + privateDividends;
      const incomeTaxCollected = Number((grossCitizenIncome * (c.policy.incomeTaxRate / 100)).toFixed(1));

      totalIncomeTax += incomeTaxCollected;
      totalPublicWages += draft.publicWagesCost;
      totalSubsidies += draft.subsidyCost;
      // Track actual material spend collected by Treasury (bounded by regionalPool + revenue)
      totalEnergyBillCollected += privateMaterialSpend;

      settled.set(c.id, {
        publicWagesCost: draft.publicWagesCost,
        subsidyCost: draft.subsidyCost,
        citizenSpending: draft.citizenSpending,
        salesTaxCollected: draft.salesTaxCollected,
        stateRetailCredits: draft.stateRetailCredits,
        privateRetailRevenue,
        privateStateSalesRevenue,
        privateEnergyRevenue,
        privateRuinsRevenue,
        privateVillageTradeRevenue,
        privateRevenue,
        privateMaterialSpend,
        privateWagesPaid,
        effectivePrivateWage,
        privateDividends,
        privatePoolPayrollDraw,
        privatePoolSaveEst,
        incomeTaxCollected,
      });
    }

    const totalTreasuryInflows =
      ruinsStateCredits +
      totalIncomeTax +
      totalSalesTax +
      totalStateRetailPool +
      totalEnergyBillCollected;
    const totalTreasuryOutflows =
      totalPublicWages + totalSubsidies + totalB2GStateSales + energyPayoutActual;

    return {
      settled,
      totalPrivRetailPool,
      totalStateRetailPool,
      totalSalesTax,
      totalIncomeTax,
      totalPublicWages,
      totalSubsidies,
      energyPayoutActual,
      totalEnergyBillCollected,
      totalTreasuryInflows,
      totalTreasuryOutflows,
    };
  };

  let treasuryPayRatio = 1;
  let monetary = settleMonetaryPass(1);
  const availCashPass1 = stockpile.derived.credits + monetary.totalTreasuryInflows;
  if (monetary.totalTreasuryOutflows > availCashPass1 + 0.05) {
    for (let iter = 0; iter < 3; iter++) {
      const avail = stockpile.derived.credits + monetary.totalTreasuryInflows - totalB2GStateSales;
      const scalableDesired = ownedCities.reduce((s, c) => {
        const labor = laborByCity.get(c.id)!;
        return s + (labor.publicWorkers / 1000) * c.policy.publicWage + c.policy.subsidyPerTurn;
      }, 0) + desiredEnergyPayoutTotal;
      treasuryPayRatio =
        scalableDesired > 0 ? Math.max(0, Math.min(1, avail / scalableDesired)) : 1;
      monetary = settleMonetaryPass(treasuryPayRatio);
    }
  }

  // Actual B2P + Grid bill collected by State Treasury
  const actualB2PAndGridCredits = monetary.totalEnergyBillCollected;
  const actualB2PCredits = Math.min(b2pTradeCredits, actualB2PAndGridCredits);
  const actualGridBillCredits = Math.max(0, actualB2PAndGridCredits - actualB2PCredits);

  derivedProduced.credits +=
    monetary.totalIncomeTax +
    monetary.totalSalesTax +
    monetary.totalStateRetailPool +
    actualB2PCredits +
    actualGridBillCredits;
  derivedConsumed.credits +=
    monetary.totalPublicWages +
    monetary.totalSubsidies +
    totalB2GStateSales +
    monetary.energyPayoutActual;

  addFlowDetail(derivedSourceMaps.credits, 'Подоходный налог', monetary.totalIncomeTax);
  addFlowDetail(derivedSourceMaps.credits, 'Торговый налог', monetary.totalSalesTax);
  addFlowDetail(derivedSourceMaps.credits, 'Госрозница населению', monetary.totalStateRetailPool);
  addFlowDetail(derivedSourceMaps.credits, 'Продажа сырья/топлива частникам (B2P)', actualB2PCredits);
  addFlowDetail(derivedSourceMaps.credits, 'Оплата энергосети частниками', actualGridBillCredits);
  addFlowDetail(derivedSinkMaps.credits, 'Зарплаты госсектора', monetary.totalPublicWages);
  addFlowDetail(derivedSinkMaps.credits, 'Региональные субсидии', monetary.totalSubsidies);
  addFlowDetail(derivedSinkMaps.credits, 'Госзакупки у частн. сектора (B2G)', totalB2GStateSales);
  addFlowDetail(derivedSinkMaps.credits, 'Оплата частной электроэнергии', monetary.energyPayoutActual);

  let privateWagesTotal = 0;
  let citizenSpendingTotal = 0;
  let citizenCreditsTotal = 0;
  let regionalPoolTotal = 0;
  const regions: RegionEconomySnapshot[] = [];

  for (const c of ownedCities) {
    const labor = laborByCity.get(c.id)!;
    const soc = regionSocialMap.get(c.id)!;
    const m = monetary.settled.get(c.id)!;

    privateWagesTotal += m.privateWagesPaid;
    citizenSpendingTotal += m.citizenSpending;
    citizenCreditsTotal += c.privateEco.citizenCredits;
    regionalPoolTotal += c.privateEco.regionalPool;

    regions.push({
      cityId: c.id,
      cityName: c.name,
      pop: c.pop,
      housingCap: soc.housingCap,
      overcrowded: c.pop > soc.housingCap,
      qol: soc.qol,
      civTier: soc.civTier,
      health: soc.health,
      safety: soc.safety,
      entertainment: soc.entertainment,
      hasRiver: soc.hasRiver,
      heatingNeed: soc.heatingNeed,
      heatingSatisfied: Number(soc.heatingSatisfied.toFixed(2)),
      fuelNeed: soc.fuelNeed,
      fuelSatisfied: Number(soc.fuelSatisfied.toFixed(2)),
      qolBreakdown: soc.breakdown,
      birthsEst: soc.demo.births,
      deathsEst: soc.demo.deaths,
      overcrowdingDeathsEst: soc.demo.overcrowdingDeaths,
      availableWorkers: labor.availableWorkers,
      publicJobsNeeded: labor.publicJobsNeeded,
      privateJobsNeeded: labor.privateJobsNeeded,
      publicWorkers: labor.publicWorkers,
      privateWorkers: labor.privateWorkers,
      publicWorkforceRatio: Number(labor.publicWorkforceRatio.toFixed(2)),
      privateWorkforceRatio: Number(labor.privateWorkforceRatio.toFixed(2)),
      unemployed: labor.unemployed,
      openJobs: labor.openJobs,
      publicWagesCost: m.publicWagesCost,
      privateWagesPaid: m.privateWagesPaid,
      citizenSpending: m.citizenSpending,
      incomeTaxCollected: m.incomeTaxCollected,
      salesTaxCollected: m.salesTaxCollected,
      subsidyCost: m.subsidyCost,
      privateRevenue: m.privateRevenue,
      privatePoolSaveEst: m.privatePoolSaveEst,
      citizenCredits: Number(c.privateEco.citizenCredits.toFixed(1)),
      regionalPool: Number(c.privateEco.regionalPool.toFixed(1)),
      privateWage: m.effectivePrivateWage,
      maxAffordablePrivateWage: labor.maxAffordablePrivateWage,
      laborCompetition: labor.laborCompetition,
      privateBuildingsCount: soc.privCount,
      privateRetailRevenue: m.privateRetailRevenue,
      privateStateSalesRevenue: m.privateStateSalesRevenue,
      privateEnergyRevenue: m.privateEnergyRevenue,
      privateRuinsRevenue: m.privateRuinsRevenue,
      privateVillageTradeRevenue: m.privateVillageTradeRevenue,
      villageTradeVolume: Number((villageVolByCity.get(c.id) ?? 0).toFixed(1)),
      privateOutputValue: Number((privateOutputValueByCity.get(c.id) ?? 0).toFixed(1)),
      privateMaterialSpend: m.privateMaterialSpend,
      privateDividends: m.privateDividends,
      privatePoolPayrollDraw: m.privatePoolPayrollDraw,
      stateRetailCredits: m.stateRetailCredits,
    });
  }

  // 12. Controlled Treasury Emission (based on combined real output value of both sectors)
  const totalRawOut = (r: RawResourceType) => rawProduced[r] + privateRawProduced[r];
  const totalDerOut = (d: Exclude<DerivedResourceType, 'credits'>) =>
    derivedProduced[d] + privateDerivedProduced[d];
  const realOutputValue =
    totalRawOut('iron') * 1.0 +
    totalRawOut('timber') * 0.75 +
    totalRawOut('coal') * 1.0 +
    totalRawOut('oil') * 1.4 +
    totalRawOut('rare') * 2.25 +
    totalRawOut('uranium') * 2.75 +
    totalDerOut('food') * 0.85 +
    totalDerOut('steel') * 1.5 +
    totalDerOut('fuel') * 1.75 +
    totalDerOut('ammo') * 1.6 +
    totalDerOut('hitech') * 3.0 +
    (populationTotal / 1000) * 3.5;

  const targetMoneySupply = (populationTotal / 1000) * 65 + realOutputValue * 1.1;
  const currentMoneySupply = stockpile.derived.credits + citizenCreditsTotal + regionalPoolTotal;
  const emissionCreditsTotal = Number(
    Math.max(0, Math.min(realOutputValue * 0.4, (targetMoneySupply - currentMoneySupply) * 0.22)).toFixed(1)
  );
  derivedProduced.credits += emissionCreditsTotal;
  addFlowDetail(derivedSourceMaps.credits, 'Денежная эмиссия', emissionCreditsTotal);

  // 13. Automatic State -> Private Sector Sales by Balance % & Stockpile Threshold
  let autoB2pTradeCredits = 0;
  const autoTradeRules = getAutoTradeRules(state, faction);
  const projPoolByCity = new Map<string, number>();
  let availPrivPoolForAutoTrade = 0;
  for (const reg of regions) {
    const proj = Math.max(0, Number((reg.regionalPool + reg.privatePoolSaveEst).toFixed(1)));
    projPoolByCity.set(reg.cityId, proj);
    availPrivPoolForAutoTrade += proj;
  }

  if (availPrivPoolForAutoTrade > 0.05) {
    interface AutoSaleCandidate {
      category: 'raw' | 'derived';
      key: TradableResourceKey;
      desiredQty: number;
      price: number;
    }
    const candidates: AutoSaleCandidate[] = [];
    let totalDesiredCredits = 0;

    const considerAutoSale = (category: 'raw' | 'derived', key: TradableResourceKey) => {
      const rule = autoTradeRules[key];
      if (!rule) return;
      const balPct = Math.max(0, Math.min(100, rule.sellBalancePct ?? 0));
      const threshold = rule.sellAboveStock;
      if (balPct <= 0 && (threshold === null || threshold === undefined)) return;

      const curNet =
        category === 'raw'
          ? rawProduced[key as RawResourceType] - rawConsumed[key as RawResourceType]
          : derivedProduced[key as Exclude<DerivedResourceType, 'credits'>] -
            derivedConsumed[key as Exclude<DerivedResourceType, 'credits'>];
      const baseStock =
        category === 'raw'
          ? stockpile.raw[key as RawResourceType]
          : stockpile.derived[key as Exclude<DerivedResourceType, 'credits'>];
      const curStock = Math.max(0, baseStock + curNet);

      const sellFromBal = balPct > 0 && curNet > 0 ? curNet * (balPct / 100) : 0;
      const afterBal = curStock - sellFromBal;
      const sellFromStock =
        threshold !== null && threshold !== undefined && threshold >= 0 && afterBal > threshold
          ? afterBal - threshold
          : 0;

      const desiredQty = Math.min(curStock, sellFromBal + sellFromStock);
      if (desiredQty <= 0.05) return;
      const price = getResourceMarketPrice(category, key);
      candidates.push({ category, key, desiredQty, price });
      totalDesiredCredits += desiredQty * price;
    };

    for (const r of RAW_RESOURCE_LIST) considerAutoSale('raw', r);
    for (const d of DERIVED_RESOURCE_LIST) {
      if (d !== 'credits') considerAutoSale('derived', d);
    }

    if (candidates.length > 0 && totalDesiredCredits > 0.01) {
      const tradeScale = Math.min(1, availPrivPoolForAutoTrade / totalDesiredCredits);
      for (const item of candidates) {
        const qty = Number((item.desiredQty * tradeScale).toFixed(1));
        if (qty <= 0.05) continue;
        const cost = Number((qty * item.price).toFixed(1));
        if (cost <= 0) continue;

        if (item.category === 'raw') {
          const rk = item.key as RawResourceType;
          rawConsumed[rk] += qty;
          privateRawProduced[rk] += qty;
          addFlowDetail(rawSinkMaps[rk], 'Автопродажа частникам (B2P)', qty);
        } else {
          const dk = item.key as Exclude<DerivedResourceType, 'credits'>;
          derivedConsumed[dk] += qty;
          privateDerivedProduced[dk] += qty;
          addFlowDetail(derivedSinkMaps[dk], 'Автопродажа частникам (B2P)', qty);
        }
        derivedProduced.credits += cost;
        addFlowDetail(derivedSourceMaps.credits, 'Автопродажа ресурсов частникам (B2P)', cost);
        autoB2pTradeCredits += cost;
      }

      if (autoB2pTradeCredits > 0.01) {
        for (const reg of regions) {
          const proj = projPoolByCity.get(reg.cityId) ?? 0;
          if (proj <= 0) continue;
          const share = proj / availPrivPoolForAutoTrade;
          const cityCost = Number((autoB2pTradeCredits * share).toFixed(1));
          reg.privatePoolSaveEst = Number((reg.privatePoolSaveEst - cityCost).toFixed(1));
          reg.privateMaterialSpend = Number((reg.privateMaterialSpend + cityCost).toFixed(1));
        }
      }
    }
  }

  const rawNet = emptyRaw();
  const privateRawNet = emptyRaw();
  const rawSources = {} as Record<RawResourceType, ResourceFlowDetail[]>;
  const rawSinks = {} as Record<RawResourceType, ResourceFlowDetail[]>;
  for (const r of RAW_RESOURCE_LIST) {
    rawProduced[r] = Number(rawProduced[r].toFixed(1));
    rawLostToLogistics[r] = Number(rawLostToLogistics[r].toFixed(1));
    rawConsumed[r] = Number(rawConsumed[r].toFixed(1));
    rawNet[r] = Number((rawProduced[r] - rawConsumed[r]).toFixed(1));
    privateRawProduced[r] = Number(privateRawProduced[r].toFixed(1));
    privateRawConsumed[r] = Number(privateRawConsumed[r].toFixed(1));
    privateRawNet[r] = Number((privateRawProduced[r] - privateRawConsumed[r]).toFixed(1));
    rawSources[r] = toFlowDetails(rawSourceMaps[r]);
    rawSinks[r] = toFlowDetails(rawSinkMaps[r]);
  }

  const derivedNet = emptyDerived();
  const privateDerivedNet = emptyDerived();
  const derivedSources = {} as Record<DerivedResourceType, ResourceFlowDetail[]>;
  const derivedSinks = {} as Record<DerivedResourceType, ResourceFlowDetail[]>;
  for (const d of DERIVED_RESOURCE_LIST) {
    derivedProduced[d] = Number(derivedProduced[d].toFixed(1));
    derivedConsumed[d] = Number(derivedConsumed[d].toFixed(1));
    derivedNet[d] = Number((derivedProduced[d] - derivedConsumed[d]).toFixed(1));
    privateDerivedProduced[d] = Number(privateDerivedProduced[d].toFixed(1));
    privateDerivedConsumed[d] = Number(privateDerivedConsumed[d].toFixed(1));
    privateDerivedNet[d] = Number((privateDerivedProduced[d] - privateDerivedConsumed[d]).toFixed(1));
    derivedSources[d] = toFlowDetails(derivedSourceMaps[d]);
    derivedSinks[d] = toFlowDetails(derivedSinkMaps[d]);
  }

  return {
    rawProduced,
    rawLostToLogistics,
    rawConsumed,
    rawNet,
    rawSources,
    rawSinks,
    derivedProduced,
    derivedConsumed,
    derivedNet,
    derivedSources,
    derivedSinks,
    privateRawProduced,
    privateRawConsumed,
    privateRawNet,
    privateDerivedProduced,
    privateDerivedConsumed,
    privateDerivedNet,
    b2gTradeCredits: Number(totalB2GStateSales.toFixed(1)),
    b2pTradeCredits: Number((actualB2PCredits + autoB2pTradeCredits).toFixed(1)),
    autoB2pTradeCredits: Number(autoB2pTradeCredits.toFixed(1)),
    stateRetailCredits: Number(monetary.totalStateRetailPool.toFixed(1)),
    privateEnergyTariffTotal: Number((monetary.energyPayoutActual - actualGridBillCredits).toFixed(1)),
    villageTradeVolume: Number(villageTradeVolume.toFixed(1)),
    villageTradeCredits: Number(villageTradeCredits.toFixed(1)),
    villageTradeNetCredits: Number(villageTradeNetCredits.toFixed(1)),
    villageTradeSalesTax: Number(villageTradeSalesTax.toFixed(1)),
    villageTradeBreakdown,
    energyProduced: Math.round(energyProduced),
    energyRequired: Math.round(energyRequired),
    energyRatio: Number(energyRatio.toFixed(2)),
    energySources: toFlowDetails(energySourceMap),
    energySinks: toFlowDetails(energySinkMap),
    waterRatio: Number(waterRatio.toFixed(2)),
    populationTotal,
    housingCapTotal,
    avgQol: populationTotal > 0 ? Math.round(qolWeightedSum / populationTotal) : 18,
    citizenCreditsTotal: Number(citizenCreditsTotal.toFixed(1)),
    regionalPoolTotal: Number(regionalPoolTotal.toFixed(1)),
    publicWagesTotal: Number(monetary.totalPublicWages.toFixed(1)),
    privateWagesTotal: Number(privateWagesTotal.toFixed(1)),
    citizenSpendingTotal: Number(citizenSpendingTotal.toFixed(1)),
    incomeTaxTotal: Number(monetary.totalIncomeTax.toFixed(1)),
    salesTaxTotal: Number(monetary.totalSalesTax.toFixed(1)),
    subsidiesTotal: Number(monetary.totalSubsidies.toFixed(1)),
    ruinsCreditsTotal: Number(ruinsCreditsTotal.toFixed(1)),
    emissionCreditsTotal,
    civHeatTimberConsumed: Number(civHeatTimberConsumed.toFixed(1)),
    civHeatCoalConsumed: Number(civHeatCoalConsumed.toFixed(1)),
    civFuelConsumed: Number(civFuelConsumed.toFixed(1)),
    workforceUsed,
    workforceAvailable,
    publicWorkforceUsed,
    privateWorkforceUsed,
    privateBuildingsTotal,
    lisGenerated: logistics.totalGenerated,
    lisUsed: logistics.totalUsed,
    logisticsSources: toFlowDetails(logisticsSourceMap),
    logisticsSinks: toFlowDetails(logisticsSinkMap),
    bottleneckHexes: logistics.bottleneckCount,
    disconnectedBuildings: logistics.disconnectedCount,
    regions,
    buildingAllocations,
  };
}

interface PrivateBuildAffordability {
  affordable: boolean;
  material: BuildMaterial;
  buildTurns: number;
  cost: ResourceCost;
  privDeduct: ResourceCost;
  stateBuy: ResourceCost;
  buyCredits: number;
  builderCredits: number;
  totalPoolCost: number;
}

function checkPrivateCost(
  regionalPool: number,
  privStock: FactionStockpile,
  stateStock: FactionStockpile,
  cost: ResourceCost,
  material: BuildMaterial,
  buildTurns: number
): PrivateBuildAffordability {
  const privRaw: Partial<Record<RawResourceType, number>> = {};
  const stateRaw: Partial<Record<RawResourceType, number>> = {};
  const privDer: Partial<Record<DerivedResourceType, number>> = {};
  const stateDer: Partial<Record<DerivedResourceType, number>> = {};
  let buyCredits = 0;
  let feasible = true;

  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      const need = v ?? 0;
      if (need <= 0) continue;
      const key = k as RawResourceType;
      const fromPriv = Math.min(need, Math.max(0, privStock.raw[key]));
      const shortfall = need - fromPriv;
      if (fromPriv > 0) privRaw[key] = fromPriv;
      if (shortfall > 0) {
        if (stateStock.raw[key] + 1e-6 < shortfall) {
          feasible = false;
        } else {
          stateRaw[key] = shortfall;
          buyCredits += shortfall * getResourceMarketPrice('raw', key);
        }
      }
    }
  }

  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      const need = v ?? 0;
      if (need <= 0 || k === 'credits') continue;
      const key = k as Exclude<DerivedResourceType, 'credits'>;
      const fromPriv = Math.min(need, Math.max(0, privStock.derived[key]));
      const shortfall = need - fromPriv;
      if (fromPriv > 0) privDer[key] = fromPriv;
      if (shortfall > 0) {
        if (stateStock.derived[key] + 1e-6 < shortfall) {
          feasible = false;
        } else {
          stateDer[key] = shortfall;
          buyCredits += shortfall * getResourceMarketPrice('derived', key);
        }
      }
    }
  }

  buyCredits = Number(buyCredits.toFixed(1));
  const builderCredits = Number((cost.derived?.credits ?? 0).toFixed(1));
  const totalPoolCost = Number((buyCredits + builderCredits).toFixed(1));
  if (regionalPool + 1e-6 < totalPoolCost) {
    feasible = false;
  }

  return {
    affordable: feasible,
    material,
    buildTurns,
    cost,
    privDeduct: {
      raw: Object.keys(privRaw).length > 0 ? privRaw : undefined,
      derived: Object.keys(privDer).length > 0 ? privDer : undefined,
    },
    stateBuy: {
      raw: Object.keys(stateRaw).length > 0 ? stateRaw : undefined,
      derived: Object.keys(stateDer).length > 0 ? stateDer : undefined,
    },
    buyCredits,
    builderCredits,
    totalPoolCost,
  };
}

function resolvePrivateDefAffordability(
  regionalPool: number,
  privStock: FactionStockpile,
  stateStock: FactionStockpile,
  def: { buildTurns: number; cost: ResourceCost; woodCost: ResourceCost },
  extraCost: ResourceCost = {}
): PrivateBuildAffordability {
  const steelSpec = getMaterialBuildSpec(def, 'steel');
  const steelCheck = checkPrivateCost(
    regionalPool,
    privStock,
    stateStock,
    addResourceCosts(steelSpec.cost, extraCost),
    'steel',
    steelSpec.buildTurns
  );
  if (steelCheck.affordable) return steelCheck;

  const woodSpec = getMaterialBuildSpec(def, 'timber');
  const woodCheck = checkPrivateCost(
    regionalPool,
    privStock,
    stateStock,
    addResourceCosts(woodSpec.cost, extraCost),
    'timber',
    woodSpec.buildTurns
  );
  return woodCheck.affordable ? woodCheck : steelCheck;
}

function commitPrivateCost(
  city: City,
  privStock: FactionStockpile,
  stateStock: FactionStockpile,
  res: PrivateBuildAffordability
): void {
  deductCost(privStock, res.privDeduct);
  deductCost(stateStock, res.stateBuy);
  if (res.buyCredits > 0) {
    stateStock.derived.credits = Number((stateStock.derived.credits + res.buyCredits).toFixed(1));
    city.privateEco.lastMaterialSpend = Number(
      ((city.privateEco.lastMaterialSpend ?? 0) + res.buyCredits).toFixed(1)
    );
  }
  city.privateEco.regionalPool = Math.max(
    0,
    Number((city.privateEco.regionalPool - res.totalPoolCost).toFixed(1))
  );
  city.privateEco.citizenCredits = Number(
    (city.privateEco.citizenCredits + res.builderCredits).toFixed(1)
  );
}

function queuePrivateRoad(state: GameState, faction: number, city: City): boolean {
  const { width, height, tiles } = state;
  const privStock = getPrivateStockpile(state, faction);
  const stateStock = state.stockpiles[faction];
  if (city.privateEco.regionalPool < 40) return false;

  const cityHexes = new Set(state.cities.filter((c) => c.owner === faction).map((c) => hexKey(c.x, c.y)));
  const sources = tiles.filter(
    (t) => t.owner === faction && (t.road > 0 || cityHexes.has(hexKey(t.x, t.y)))
  );
  if (sources.length === 0) return false;

  const targets = tiles.filter(
    (t) =>
      t.owner === faction &&
      t.regionCityId === city.id &&
      t.road === 0 &&
      !t.roadProject &&
      !cityHexes.has(hexKey(t.x, t.y)) &&
      (t.buildings.some((b) => b.ownership === 'private') ||
        t.buildingProjects.some((p) => p.ownership === 'private'))
  );

  const nearest = (t: HexTile) =>
    sources.reduce((b, s) => (hexDistance(s.x, s.y, t.x, t.y, width) < hexDistance(b.x, b.y, t.x, t.y, width) ? s : b));
  targets.sort(
    (a, b) =>
      hexDistance(a.x, a.y, nearest(a).x, nearest(a).y, width) - hexDistance(b.x, b.y, nearest(b).x, nearest(b).y, width)
  );

  for (const target of targets) {
    const src = nearest(target);
    const path = findRoadPath(tiles, width, height, [src.x, src.y], [target.x, target.y], 1, faction);
    if (!path) continue;
    const pathTiles = path.map(([x, y]) => tiles[y * width + x]);
    if (pathTiles.some((t) => t.owner !== faction)) continue;

    const todo = pathTiles.filter((t) => t.road < 1 && !t.roadProject);
    let queued = 0;
    for (const t of todo) {
      const steelSpec = getRoadBuildSpec(1, 'steel');
      let res = checkPrivateCost(
        city.privateEco.regionalPool,
        privStock,
        stateStock,
        steelSpec.cost,
        'steel',
        steelSpec.buildTurns
      );
      if (!res.affordable) {
        const timberSpec = getRoadBuildSpec(1, 'timber');
        res = checkPrivateCost(
          city.privateEco.regionalPool,
          privStock,
          stateStock,
          timberSpec.cost,
          'timber',
          timberSpec.buildTurns
        );
      }
      if (!res.affordable) break;

      commitPrivateCost(city, privStock, stateStock, res);
      const mat = computeCostMaterialWeight(res.cost);
      t.roadProject = {
        id: `pr-${t.x}-${t.y}-${state.turn}`,
        faction,
        kind: 'road',
        targetRoad: 1,
        ownership: 'private',
        fundedByPool: true,
        material: res.material,
        regionCityId: city.id,
        turnsDone: 0,
        turnsTotal: res.buildTurns,
        materialsTotal: mat,
        materialsDelivered: mat,
        cost: res.cost,
      };
      queued++;
    }
    if (queued > 0) {
      city.privateEco.lastPrivateProjectNote = `Частная дорога к (${target.x}, ${target.y})`;
      return true;
    }
  }
  return false;
}

function runPrivateInvestmentAI(
  state: GameState,
  faction: number,
  eco: EconomyBreakdown
): void {
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const villageSet = new Set(state.villages.map((v) => hexKey(v.x, v.y)));
  const riverSet = new Set(state.riverEdges);
  const privStock = getPrivateStockpile(state, faction);
  const stateStock = state.stockpiles[faction];

  const combinedRaw = (r: RawResourceType) => privStock.raw[r] + stateStock.raw[r];

  for (const c of ownedCities) {
    const regSnap = eco.regions.find((r) => r.cityId === c.id);
    if (!regSnap) continue;
    if (queuePrivateRoad(state, faction, c)) continue;
    const pool = c.privateEco.regionalPool;
    if (pool < 80) continue;

    // 1. Check City Public Infrastructure Investment (using fixed 0..7 QoL scale & real materials)
    if (!c.construction) {
      let desiredCityBuild: keyof typeof CITY_BUILDING_DEFS | null = null;
      if (c.pop > getCityPopCap(c) * 0.88 || regSnap.qolBreakdown.housingScore < 6) {
        desiredCityBuild = 'housing';
      } else if (eco.energyRatio < 0.92) {
        desiredCityBuild = 'power_grid';
      } else if (regSnap.health < 45) {
        desiredCityBuild = 'hospital';
      } else if (regSnap.safety < 45) {
        desiredCityBuild = 'security_hq';
      } else if (regSnap.entertainment < 45) {
        desiredCityBuild = 'entertainment_hub';
      } else if (eco.bottleneckHexes > 0) {
        desiredCityBuild = 'city_logistics';
      }

      if (desiredCityBuild) {
        const def = CITY_BUILDING_DEFS[desiredCityBuild];
        const res = resolvePrivateDefAffordability(pool, privStock, stateStock, def);
        if (res.affordable) {
          commitPrivateCost(c, privStock, stateStock, res);
          c.construction = {
            building: desiredCityBuild,
            turnsDone: 0,
            turnsTotal: res.buildTurns,
            cost: res.cost,
            fundedByPrivate: true,
            material: res.material,
          };
          c.privateEco.lastPrivateProjectNote = `Инвестиция в гор. инфраструктуру: «${def.name}»`;
          state.log.push(`Частный капитал (${c.name}) вложился в «${def.name}»`);
          continue;
        }
      }
    }

    // 2. Private Recycler on city hex itself if it has unexploited ruins (one recycler per hex)
    const cityTile = state.tiles[c.y * state.width + c.x];
    if (
      cityTile &&
      !cityTile.buildings.some((b) => b.type === 'recycler') &&
      !cityTile.buildingProjects.some(
        (p) => p.kind === 'building' && p.buildingType === 'recycler'
      ) &&
      ruinsTotal(cityTile.ruins) > 0
    ) {
      const def = HEX_BUILDING_DEFS.recycler;
      const res = resolvePrivateDefAffordability(c.privateEco.regionalPool, privStock, stateStock, def);
      if (res.affordable) {
        commitPrivateCost(c, privStock, stateStock, res);
        const matWeight = computeCostMaterialWeight(res.cost);
        cityTile.buildingProjects.push({
          id: `priv-${cityTile.x}-${cityTile.y}-${state.turn}-${cityTile.buildings.length + cityTile.buildingProjects.length}`,
          faction,
          kind: 'building',
          buildingType: 'recycler',
          ownership: 'private',
          fundedByPool: true,
          regionCityId: c.id,
          turnsDone: 0,
          turnsTotal: res.buildTurns,
          materialsTotal: matWeight,
          materialsDelivered: matWeight,
          cost: res.cost,
          material: res.material,
        });
        c.privateEco.lastPrivateProjectNote = `Частная стройка: ${def.name} (${c.name})`;
        state.log.push(`Частный сектор (${c.name}) заложил «${def.name}» на руинах города`);
        continue;
      }
    }

    // 3. Private Hex Property in region tiles (material-backed)
    const roadNodes = state.tiles.filter(
      (t) =>
        t.owner === faction &&
        (t.road > 0 ||
          Boolean(t.roadProject && (t.roadProject.targetRoad ?? 0) >= 1) ||
          state.cities.some((ct) => ct.owner === faction && ct.x === t.x && ct.y === t.y))
    );
    const distToRoad = (t: HexTile) =>
      roadNodes.length > 0
        ? roadNodes.reduce((best, s) => Math.min(best, hexDistance(s.x, s.y, t.x, t.y, state.width)), Infinity)
        : 0;

    // Ruins tiles can host a private recycler if no recycler is already operating or under construction there
    const ruinRegionTiles = state.tiles
      .filter(
        (t) =>
          t.owner === faction &&
          t.regionCityId === c.id &&
          TERRAIN_MOVE_COST[t.terrain] < 9 &&
          ruinsTotal(t.ruins) > 0 &&
          !state.cities.some((ct) => ct.x === t.x && ct.y === t.y) &&
          !villageSet.has(hexKey(t.x, t.y)) &&
          !t.buildings.some((b) => b.type === 'recycler') &&
          !t.buildingProjects.some(
            (p) => p.kind === 'building' && p.buildingType === 'recycler'
          )
      )
      .sort((a, b) => distToRoad(a) - distToRoad(b));

    const freeRegionTiles = state.tiles
      .filter(
        (t) =>
          t.owner === faction &&
          t.regionCityId === c.id &&
          TERRAIN_MOVE_COST[t.terrain] < 9 &&
          t.buildings.length === 0 &&
          t.buildingProjects.length === 0 &&
          !state.cities.some((ct) => ct.x === t.x && ct.y === t.y) &&
          !villageSet.has(hexKey(t.x, t.y))
      )
      .sort((a, b) => distToRoad(a) - distToRoad(b));

    if (ruinRegionTiles.length === 0 && freeRegionTiles.length === 0) continue;

    const canPrivateAffordWithRoad = (t: HexTile, bt: HexBuildingType) => {
      const def = HEX_BUILDING_DEFS[bt];
      const steelPlan = findAutoRoadPlan(state, t.x, t.y, faction, 'steel');
      if (steelPlan.neededTiles.some((rt) => rt.owner !== faction)) return null;
      const steelRoadCost = steelPlan.neededTiles.length > 0
        ? multiplyResourceCost(getRoadBuildSpec(1, 'steel').cost, steelPlan.neededTiles.length)
        : {};
      const steelCheck = checkPrivateCost(
        c.privateEco.regionalPool,
        privStock,
        stateStock,
        addResourceCosts(def.cost, steelRoadCost),
        'steel',
        def.buildTurns
      );
      if (steelCheck.affordable) {
        return { plan: steelPlan, roadMat: 'steel' as BuildMaterial, res: steelCheck };
      }

      const woodPlan = findAutoRoadPlan(state, t.x, t.y, faction, 'timber');
      if (woodPlan.neededTiles.some((rt) => rt.owner !== faction)) return null;
      const woodRoadCost = woodPlan.neededTiles.length > 0
        ? multiplyResourceCost(getRoadBuildSpec(1, 'timber').cost, woodPlan.neededTiles.length)
        : {};
      const woodCheck = checkPrivateCost(
        c.privateEco.regionalPool,
        privStock,
        stateStock,
        addResourceCosts(def.woodCost, woodRoadCost),
        'timber',
        def.buildTurns * 3
      );
      if (woodCheck.affordable) {
        return { plan: woodPlan, roadMat: 'timber' as BuildMaterial, res: woodCheck };
      }
      return null;
    };

    let chosenTile: HexTile | null = null;
    let chosenType: HexBuildingType | null = null;

    // A) Unexploited (by private sector) Ruins in region -> Private Recycler
    const ruinTile = ruinRegionTiles.find(
      (t) => canPrivateAffordWithRoad(t, 'recycler') !== null
    );
    if (ruinTile) {
      chosenTile = ruinTile;
      chosenType = 'recycler';
    }

    // B) Need food -> Private farm (fixed foodScore < 6 threshold)
    const combinedFoodNet = eco.derivedNet.food + eco.privateDerivedNet.food;
    if (!chosenTile && (combinedFoodNet < 6 || regSnap.qolBreakdown.foodScore < 6)) {
      const farmTiles = freeRegionTiles
        .filter((t) => TERRAIN_FERTILITY[t.terrain] > 0 && canPrivateAffordWithRoad(t, 'farm') !== null)
        .sort((a, b) => TERRAIN_FERTILITY[b.terrain] - TERRAIN_FERTILITY[a.terrain]);
      if (farmTiles[0]) {
        chosenTile = farmTiles[0];
        chosenType = 'farm';
      }
    }

    // C) Need water -> Water pump / glacier pump / wind catcher
    if (!chosenTile && eco.waterRatio < 0.98) {
      const gTile = freeRegionTiles.find(
        (t) =>
          t.terrain === 7 &&
          canPrivateAffordWithRoad(t, 'glacier_water_pump') !== null
      );
      if (gTile) {
        chosenTile = gTile;
        chosenType = 'glacier_water_pump';
      }
      const wTile = freeRegionTiles.find(
        (t) =>
          getWaterPumpSource(state, t, riverSet) !== null &&
          canPrivateAffordWithRoad(t, 'water_pump') !== null
      );
      if (!chosenTile && wTile) {
        chosenTile = wTile;
        chosenType = 'water_pump';
      }
      if (!chosenTile) {
        const windTile = freeRegionTiles.find(
          (t) => canPrivateAffordWithRoad(t, 'wind_catcher') !== null
        );
        if (windTile) {
          chosenTile = windTile;
          chosenType = 'wind_catcher';
        }
      }
    }

    // D) Unexploited mineral deposit in region
    if (!chosenTile) {
      const map: Record<RawResourceType, HexBuildingType> = {
        iron: 'iron_mine',
        timber: 'sawmill',
        water: 'water_pump',
        coal: 'coal_mine',
        oil: 'oil_derrick',
        rare: 'rare_mine',
        uranium: 'uranium_mine',
      };
      const depTile = freeRegionTiles.find((t) => {
        if (!t.deposit || t.deposit.reserves <= 0) return false;
        const bt = map[t.deposit.type];
        return canPrivateAffordWithRoad(t, bt) !== null;
      });
      if (depTile && depTile.deposit) {
        chosenTile = depTile;
        chosenType = map[depTile.deposit.type];
      }
    }

    // E) Forest sawmill
    if (!chosenTile) {
      const forestTile = freeRegionTiles.find(
        (t) => t.terrain === 2 && canPrivateAffordWithRoad(t, 'sawmill') !== null
      );
      if (forestTile) {
        chosenTile = forestTile;
        chosenType = 'sawmill';
      }
    }

    // F) Energy / Industry / Logistics if affordable
    if (!chosenTile) {
      const candidateTile = freeRegionTiles.find((t) => t.road > 0) ?? freeRegionTiles[0];
      if (candidateTile) {
        if (eco.energyRatio < 0.95) {
          const pwrType: HexBuildingType =
            combinedRaw('coal') >= 12 ? 'coal_power' : 'wood_power';
          if (canPrivateAffordWithRoad(candidateTile, pwrType) !== null) {
            chosenTile = candidateTile;
            chosenType = pwrType;
          }
        }
        if (
          !chosenTile &&
          eco.disconnectedBuildings > 0 &&
          canPrivateAffordWithRoad(candidateTile, 'truck_station') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'truck_station';
        }
        if (
          !chosenTile &&
          combinedRaw('iron') >= 16 &&
          combinedRaw('coal') >= 8 &&
          canPrivateAffordWithRoad(candidateTile, 'steel_mill') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'steel_mill';
        }
        if (
          !chosenTile &&
          combinedRaw('oil') >= 16 &&
          canPrivateAffordWithRoad(candidateTile, 'refinery') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'refinery';
        }
        if (
          !chosenTile &&
          TERRAIN_FERTILITY[candidateTile.terrain] >= 0.6 &&
          canPrivateAffordWithRoad(candidateTile, 'farm') !== null
        ) {
          chosenTile = candidateTile;
          chosenType = 'farm';
        }
      }
    }

    if (chosenTile && chosenType) {
      const bundle = canPrivateAffordWithRoad(chosenTile, chosenType);
      if (bundle) {
        commitPrivateCost(c, privStock, stateStock, bundle.res);
        const def = HEX_BUILDING_DEFS[chosenType];
        const bSpec = getMaterialBuildSpec(def, bundle.res.material);
        const matWeight = computeCostMaterialWeight(bSpec.cost);
        chosenTile.buildingProjects.push({
          id: `priv-${chosenTile.x}-${chosenTile.y}-${state.turn}-${chosenTile.buildings.length + chosenTile.buildingProjects.length}`,
          faction,
          kind: 'building',
          buildingType: chosenType,
          ownership: 'private',
          fundedByPool: true,
          regionCityId: c.id,
          turnsDone: 0,
          turnsTotal: bSpec.buildTurns,
          materialsTotal: matWeight,
          materialsDelivered: matWeight,
          cost: bSpec.cost,
          material: bundle.res.material,
        });

        const roadSpec = getRoadBuildSpec(1, bundle.roadMat);
        const roadMatWeight = computeCostMaterialWeight(roadSpec.cost);
        for (const rt of bundle.plan.neededTiles) {
          rt.roadProject = {
            id: `pr-${rt.x}-${rt.y}-${state.turn}`,
            faction,
            kind: 'road',
            targetRoad: 1,
            ownership: 'private',
            fundedByPool: true,
            material: bundle.roadMat,
            regionCityId: c.id,
            turnsDone: 0,
            turnsTotal: roadSpec.buildTurns,
            materialsTotal: roadMatWeight,
            materialsDelivered: roadMatWeight,
            cost: roadSpec.cost,
          };
        }

        const roadNote =
          bundle.plan.neededTiles.length > 0
            ? ` + дорога (${bundle.plan.neededTiles.length} гекс.)`
            : '';
        c.privateEco.lastPrivateProjectNote = `Частная стройка: ${def.name} (${chosenTile.x}, ${chosenTile.y})${roadNote}`;
        state.log.push(`Частный сектор (${c.name}) начал стройку: ${def.name}${roadNote}`);
      }
    }
  }
}

export function applyEconomyTurn(state: GameState, faction: number): void {
  if (!state.privateStockpiles) {
    state.privateStockpiles = state.players.map(() => createEmptyPrivateStockpile());
  }
  if (!state.privateStockpiles[faction]) {
    state.privateStockpiles[faction] = createEmptyPrivateStockpile();
  }
  if (!state.autoProcurePrivate) {
    state.autoProcurePrivate = state.players.map(() => true);
  }

  const logistics = computeFactionLogistics(state, faction);
  const eco = computeFactionEconomy(state, faction, logistics);
  const sp = state.stockpiles[faction];
  const privSp = state.privateStockpiles[faction];
  const riverSet = new Set(state.riverEdges);

  for (const r of RAW_RESOURCE_LIST) {
    sp.raw[r] = Math.max(0, Number((sp.raw[r] + eco.rawNet[r]).toFixed(1)));
    privSp.raw[r] = Math.max(0, Number((privSp.raw[r] + eco.privateRawNet[r]).toFixed(1)));
  }

  // Deplete deposit reserves & finite ruins reserves based on delivered extraction
  const regionMap = new Map(eco.regions.map((r) => [r.cityId, r]));
  const fallbackRegion = eco.regions[0];
  for (const t of state.tiles) {
    if (t.owner !== faction || t.buildings.length === 0) continue;
    const reg = (t.regionCityId ? regionMap.get(t.regionCityId) : undefined) ?? fallbackRegion;
    for (const b of t.buildings) {
      if (getHexBuildingRate(b) <= 0) continue;
      const def = HEX_BUILDING_DEFS[b.type];
      const wf = reg
        ? b.ownership === 'private'
          ? reg.privateWorkforceRatio
          : reg.publicWorkforceRatio
        : 1;

      if (b.type === 'recycler' && t.ruins) {
        const rec = computeRecyclerForecast(t, b, logistics, eco.energyRatio, wf);
        if (rec.total > 0) {
          t.ruins.credits = Math.max(0, Number(((t.ruins.credits ?? 0) - rec.credits).toFixed(1)));
          t.ruins.steel = Math.max(0, Number(((t.ruins.steel ?? 0) - rec.steel).toFixed(1)));
          t.ruins.fuel = Math.max(0, Number(((t.ruins.fuel ?? 0) - rec.fuel).toFixed(1)));
          t.ruins.rare = Math.max(0, Number(((t.ruins.rare ?? 0) - rec.rare).toFixed(1)));
          t.ruins.water = Math.max(0, Number(((t.ruins.water ?? 0) - rec.water).toFixed(1)));
          t.ruins.food = Math.max(0, Number(((t.ruins.food ?? 0) - rec.food).toFixed(1)));
          t.ruins.hitech = Math.max(0, Number(((t.ruins.hitech ?? 0) - rec.hitech).toFixed(1)));
        }
      } else if (def.depositRequired && b.type !== 'deep_extractor' && t.deposit) {
        if (b.type === 'water_pump' && getWaterPumpSource(state, t, riverSet) !== 'aquifer') {
          continue;
        }
        const forecast = computeHexExtractionForecast(
          t,
          b,
          state,
          logistics,
          eco.energyRatio,
          wf,
          1,
          riverSet
        );
        t.deposit.reserves = Math.max(0, Math.round(t.deposit.reserves - forecast.delivered));
      }
    }
  }

  for (const d of DERIVED_RESOURCE_LIST) {
    sp.derived[d] = Number((sp.derived[d] + eco.derivedNet[d]).toFixed(1));
    if (d !== 'credits') {
      privSp.derived[d] = Math.max(0, Number((privSp.derived[d] + eco.privateDerivedNet[d]).toFixed(1)));
    }
  }

  const rawFoodResult = sp.derived.food;
  const foodDeficit = rawFoodResult < 0;
  applyReserveFoodStarvation(state, faction, foodDeficit);
  if (sp.derived.food < 0) sp.derived.food = 0;
  if (sp.derived.fuel < 0) sp.derived.fuel = 0;
  if (sp.derived.steel < 0) sp.derived.steel = 0;
  if (sp.derived.ammo < 0) sp.derived.ammo = 0;
  if (sp.derived.hitech < 0) sp.derived.hitech = 0;
  if (sp.derived.credits < 0) sp.derived.credits = 0;

  // Update each Region's Citizen Credits, Regional Pool, CivTier, Social Stats, QoL, and Exact Demographics
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  for (const c of ownedCities) {
    const reg = regionMap.get(c.id);
    if (!reg) continue;

    const grossCitizenIncome = reg.publicWagesCost + reg.privateWagesPaid + reg.privateDividends;

    const nextCitizenCredits = Math.max(
      0,
      Number(
        (
          c.privateEco.citizenCredits +
          grossCitizenIncome -
          reg.incomeTaxCollected -
          reg.citizenSpending
        ).toFixed(1)
      )
    );
    const nextRegionalPool = Math.max(
      0,
      Number((c.privateEco.regionalPool + reg.privatePoolSaveEst).toFixed(1))
    );

    c.privateEco.citizenCredits = nextCitizenCredits;
    c.privateEco.regionalPool = nextRegionalPool;
    c.privateEco.lastWagesPaidPublic = reg.publicWagesCost;
    c.privateEco.lastWagesPaidPrivate = reg.privateWagesPaid;
    c.privateEco.lastIncomeTax = reg.incomeTaxCollected;
    c.privateEco.lastSalesTax = reg.salesTaxCollected;
    c.privateEco.lastPrivateRevenue = reg.privateRevenue;
    c.privateEco.lastPrivateSavings = reg.privatePoolSaveEst;
    c.privateEco.lastRetailRevenue = reg.privateRetailRevenue;
    c.privateEco.lastStateSalesRevenue = reg.privateStateSalesRevenue;
    c.privateEco.lastEnergyRevenue = reg.privateEnergyRevenue;
    c.privateEco.lastRuinsRevenue = reg.privateRuinsRevenue;
    c.privateEco.lastVillageTradeRevenue = reg.privateVillageTradeRevenue;
    c.privateEco.lastMaterialSpend = reg.privateMaterialSpend;
    c.privateEco.publicWorkers = reg.publicWorkers;
    c.privateEco.privateWorkers = reg.privateWorkers;
    c.privateEco.publicJobsNeeded = reg.publicJobsNeeded;
    c.privateEco.privateJobsNeeded = reg.privateJobsNeeded;
    c.privateEco.availableWorkers = reg.availableWorkers;
    c.privateEco.unemployed = reg.unemployed;
    c.privateEco.openJobs = reg.openJobs;
    c.privateEco.privateWage = reg.privateWage;
    c.privateEco.privateBuildingsCount = reg.privateBuildingsCount;

    const taxPenalty =
      Math.max(0, c.policy.incomeTaxRate - 20) * 0.3 +
      Math.max(0, c.policy.salesTaxRate - 15) * 0.25;
    const secBoost = reg.safety >= 55 ? 1.2 : 0;
    const subBoost = reg.subsidyCost > 0 ? 1.8 : 0;
    c.privateEco.privateConfidence = Math.round(
      Math.max(
        15,
        Math.min(95, c.privateEco.privateConfidence * 0.92 + (68 - taxPenalty) * 0.08 + subBoost + secBoost)
      )
    );

    c.civTier = reg.civTier;
    c.health = reg.health;
    c.safety = reg.safety;
    c.entertainment = reg.entertainment;
    c.qol = reg.qol;
    c.qolBreakdown = reg.qolBreakdown;

    const prevPop = c.pop;
    const nextPop = Math.max(200, prevPop + reg.birthsEst - reg.deathsEst);
    c.pop = nextPop;
    c.demographics = {
      births: reg.birthsEst,
      deaths: reg.deathsEst,
      overcrowdingDeaths: reg.overcrowdingDeathsEst,
      starvationDeaths: foodDeficit ? Math.round(prevPop * 0.028) : 0,
      migrationIn: 0,
      netChange: nextPop - prevPop,
    };

    if (reg.overcrowded && reg.overcrowdingDeathsEst > 0) {
      state.log.push(
        `${c.name}: перенаселение (+${reg.overcrowdingDeathsEst} смерт.) — нужно жильё!`
      );
    }
  }

  runPrivateInvestmentAI(state, faction, eco);
  runVillageMigration(state, faction);

  if (foodDeficit) {
    state.log.push(`Голод во фракции ${state.players[faction]?.name ?? faction + 1}!`);
  }
  if (eco.energyRatio < 0.85) {
    state.log.push(`Дефицит энергии (${Math.round(eco.energyRatio * 100)}%)`);
  }
  if (eco.bottleneckHexes > 0 || eco.disconnectedBuildings > 0) {
    state.log.push(
      `Проблемы логистики: узких мест ${eco.bottleneckHexes}, без сети ${eco.disconnectedBuildings}`
    );
  }
  state.log = state.log.slice(-10);
}

function runVillageMigration(state: GameState, activeFaction: number): void {
  const factionCities = state.cities.filter((c) => c.owner === activeFaction);
  if (factionCities.length === 0 || state.villages.length === 0) return;

  for (const v of state.villages) {
    if (activeFaction === 0) {
      v.lastMigrationOut = 0;
      v.lastTargetCityName = null;
      if (v.pop < v.maxPop) {
        v.pop = Math.min(v.maxPop, v.pop + Math.max(10, Math.round(v.pop * 0.004)));
      }
    }
    if (v.pop <= 1000) continue;

    const hasRoadNear = getNeighbors(v.x, v.y, state.width, state.height).some(
      ([nx, ny]) => state.tiles[ny * state.width + nx].road > 0
    );
    const maxDist = hasRoadNear ? 14 : 9;

    let bestCity: City | null = null;
    let bestScore = 0;

    for (const c of factionCities) {
      const dist = hexDistance(v.x, v.y, c.x, c.y, state.width);
      if (dist > maxDist) continue;
      const openJobs = c.privateEco.openJobs;
      const housingCap = getCityPopCap(c);
      const hasVacanciesOrAppeal = openJobs > 0 || (c.qol >= 48 && c.pop < housingCap * 1.02);
      if (!hasVacanciesOrAppeal) continue;

      const bestLocalWage = Math.max(
        c.policy.publicWage,
        c.privateEco.privateWage ?? BASE_PRIVATE_WAGE
      );
      const score =
        (openJobs / 400) * 1.8 +
        (c.qol - v.qol) / 14 +
        (c.entertainment - 20) / 80 +
        (bestLocalWage / 10 - 2) * 0.55 +
        (hasRoadNear ? 1.4 : 0) -
        dist * 0.24;

      if (score > bestScore) {
        bestScore = score;
        bestCity = c;
      }
    }

    if (bestCity && bestScore > 0.35) {
      const rate = Math.min(0.024, 0.005 * bestScore);
      const migrants = Math.min(
        350,
        v.pop - 500,
        Math.max(15, Math.round(Math.min(v.pop, 15000) * rate))
      );
      if (migrants > 0) {
        v.pop -= migrants;
        v.lastMigrationOut += migrants;
        v.lastTargetCityName = bestCity.name;
        bestCity.pop += migrants;
        bestCity.demographics.migrationIn += migrants;
        bestCity.demographics.netChange += migrants;
      }
    }
  }
}

export function advanceConstructionTurn(state: GameState, faction: number): void {
  // 0. Execute pending demolitions scheduled on the previous turn (with 50% resource refund)
  let demolishedAny = false;
  for (const t of state.tiles) {
    if (t.owner !== faction || t.buildings.length === 0) continue;
    const toDemolish = t.buildings.filter((b) => b.demolishPending && b.ownership === 'public');
    if (toDemolish.length === 0) continue;
    const removedIds = new Set(toDemolish.map((b) => b.id));
    t.buildings = t.buildings.filter((b) => !removedIds.has(b.id));
    t.buildingProjects = t.buildingProjects.filter(
      (p) => !(p.kind === 'upgrade' && p.targetBuildingId && removedIds.has(p.targetBuildingId))
    );
    for (const b of toDemolish) {
      const refund = getHalfResourceCost(getHexBuildingInvestedCost(b));
      refundCost(state.stockpiles[faction], refund);
      state.log.push(`Снесено (возврат 50%): ${HEX_BUILDING_DEFS[b.type].name} (${t.x}, ${t.y})`);
      demolishedAny = true;
    }
  }

  for (const c of state.cities) {
    if (c.owner !== faction || !c.pendingDemolishes) continue;
    let changedCity = false;
    for (const [k, rawQ] of Object.entries(c.pendingDemolishes)) {
      const cbKey = k as CityBuildingType;
      const curCount = c.buildings[cbKey] ?? 0;
      const demolishCount = Math.min(rawQ ?? 0, curCount);
      if (demolishCount > 0) {
        for (let i = 0; i < demolishCount; i++) {
          const arr = c.buildingCosts?.[cbKey];
          const spentCost = arr && arr.length > 0 ? arr.pop()! : CITY_BUILDING_DEFS[cbKey].cost;
          refundCost(state.stockpiles[faction], getHalfResourceCost(spentCost));
        }
        c.buildings[cbKey] = curCount - demolishCount;
        if (c.pausedBuildings && (c.pausedBuildings[cbKey] ?? 0) > c.buildings[cbKey]) {
          c.pausedBuildings[cbKey] = c.buildings[cbKey];
        }
        state.log.push(
          `${c.name}: снесено «${CITY_BUILDING_DEFS[cbKey].name}» ×${demolishCount} (возврат 50%)`
        );
        changedCity = true;
        demolishedAny = true;
      }
      c.pendingDemolishes[cbKey] = 0;
    }
    if (changedCity) {
      c.civTier = computeCityCivTier(c);
    }
  }
  void demolishedAny;

  let logistics = computeFactionLogistics(state, faction);
  let roadCompletedAny = false;
  let stalledCount = 0;

  const roadTiles = state.tiles
    .filter((t) => t.owner === faction && t.roadProject && t.roadProject.faction === faction)
    .sort((a, b) => {
      const la = logistics.hexes[hexKey(a.x, a.y)]?.storageDeliveryLis ?? 0;
      const lb = logistics.hexes[hexKey(b.x, b.y)]?.storageDeliveryLis ?? 0;
      return lb - la;
    });

  for (const t of roadTiles) {
    const proj = t.roadProject;
    if (!proj) continue;
    const logi = logistics.hexes[hexKey(t.x, t.y)];
    let storLis = logi?.storageDeliveryLis ?? 0;

    if (storLis <= 0) {
      const maxAdj = getNeighbors(t.x, t.y, state.width, state.height).reduce((mx, [nx, ny]) => {
        const nt = state.tiles[ny * state.width + nx];
        if (nt.owner === faction || nt.road > 0) {
          return Math.max(mx, logistics.hexes[hexKey(nx, ny)]?.storageDeliveryLis ?? 0);
        }
        return mx;
      }, 0);
      if (maxAdj > 12) storLis = Math.round(maxAdj * 0.45);
    }

    if (proj.engineerCarried || proj.fundedByPool) {
      proj.materialsDelivered = proj.materialsTotal;
    } else if (storLis > 0) {
      const batch = Math.max(5, Math.round(storLis * 0.5));
      proj.materialsDelivered = Math.min(proj.materialsTotal, proj.materialsDelivered + batch);
    } else if (proj.materialsDelivered < proj.materialsTotal) {
      stalledCount++;
    }

    if (proj.materialsDelivered > 0) {
      proj.turnsDone = Math.min(proj.turnsTotal, proj.turnsDone + 1);
    }

    if (
      proj.materialsDelivered >= proj.materialsTotal &&
      proj.turnsDone >= proj.turnsTotal &&
      proj.targetRoad
    ) {
      t.road = proj.targetRoad;
      t.roadProject = null;
      roadCompletedAny = true;
      state.log.push(`Достроена дорога (${t.x}, ${t.y})`);
    }
  }

  if (roadCompletedAny) {
    logistics = computeFactionLogistics(state, faction);
  }

  let builtAny = false;
  for (const t of state.tiles) {
    if (t.buildingProjects.length === 0) continue;
    // Construction and upgrades are frozen while the hex is not controlled by the faction.
    if (t.owner !== faction) continue;
    const remainingProjects: typeof t.buildingProjects = [];

    for (const proj of t.buildingProjects) {
      if (proj.faction !== faction) {
        remainingProjects.push(proj);
        continue;
      }

      const storLis = logistics.hexes[hexKey(t.x, t.y)]?.storageDeliveryLis ?? 0;
      if (proj.fundedByPool || storLis > 0) {
        const batch = proj.fundedByPool ? proj.materialsTotal : Math.max(4, Math.round(storLis * 0.45));
        proj.materialsDelivered = Math.min(proj.materialsTotal, proj.materialsDelivered + batch);
      } else if (proj.materialsDelivered < proj.materialsTotal) {
        stalledCount++;
      }

      if (proj.materialsDelivered > 0) {
        proj.turnsDone = Math.min(proj.turnsTotal, proj.turnsDone + 1);
      }

      if (proj.materialsDelivered >= proj.materialsTotal && proj.turnsDone >= proj.turnsTotal) {
        if (proj.kind === 'building' && proj.buildingType) {
          t.buildings.push({
            id: proj.id,
            type: proj.buildingType,
            level: 1,
            builtTurn: state.turn,
            ownership: proj.ownership ?? 'public',
            resource: proj.resource,
            investedCost: proj.cost,
          });
          const ownerTag = proj.ownership === 'private' ? ' (частн.)' : '';
          state.log.push(
            `Завершено${ownerTag}: ${HEX_BUILDING_DEFS[proj.buildingType].name} (${t.x}, ${t.y})`
          );
          builtAny = true;
        } else if (proj.kind === 'upgrade' && proj.targetLevel) {
          const targetB = proj.targetBuildingId
            ? t.buildings.find((b) => b.id === proj.targetBuildingId)
            : t.buildings.find((b) => b.type === proj.buildingType);
          if (targetB) {
            targetB.investedCost = addResourceCosts(
              getHexBuildingInvestedCost(targetB),
              proj.cost
            );
            targetB.level = proj.targetLevel;
            state.log.push(
              `Улучшено до ур. ${proj.targetLevel}: ${HEX_BUILDING_DEFS[targetB.type].name}`
            );
          }
        }
      } else {
        remainingProjects.push(proj);
      }
    }
    t.buildingProjects = remainingProjects;
  }

  for (const c of state.cities) {
    if (c.owner !== faction || !c.construction) continue;
    const storLis = logistics.hexes[hexKey(c.x, c.y)]?.storageDeliveryLis ?? 0;
    if (c.isCapital || storLis > 0 || c.construction.fundedByPrivate) {
      c.construction.turnsDone++;
      if (c.construction.turnsDone >= c.construction.turnsTotal) {
        const b = c.construction.building;
        c.buildings[b]++;
        if (!c.buildingCosts) c.buildingCosts = {};
        if (!c.buildingCosts[b]) c.buildingCosts[b] = [];
        c.buildingCosts[b]!.push(c.construction.cost);
        c.civTier = computeCityCivTier(c);
        const privNote = c.construction.fundedByPrivate ? ' (финанс. частниками)' : '';
        state.log.push(`${c.name}: достроено «${CITY_BUILDING_DEFS[b].name}»${privNote}`);
        c.construction = null;
      }
    } else {
      stalledCount++;
    }
  }

  if (builtAny) {
    reclaimTerritory(state);
  }
  if (stalledCount > 0) {
    state.log.push(`Задержка доставки от столицы на ${stalledCount} стройках`);
  }
  state.log = state.log.slice(-10);
}

export interface AdvisorNote {
  kind: string;
  x?: number;
  y?: number;
  text: string;
}

export function computeAdvisor(
  state: GameState,
  faction: number,
  eco: EconomyBreakdown
): AdvisorNote[] {
  const notes: AdvisorNote[] = [];
  for (const t of state.tiles) {
    const hasRecycler =
      t.buildings.some((b) => b.type === 'recycler') ||
      t.buildingProjects.some((p) => p.buildingType === 'recycler');
    if (ruinsTotal(t.ruins) > 0 && !hasRecycler) {
      if (t.owner === faction) {
        notes.push({
          kind: 'ruins',
          x: t.x,
          y: t.y,
          text: `Неразобранные руины (${ruinsTotal(t.ruins)}) — постройте Утилизатор`,
        });
      } else if (
        t.owner === -1 &&
        getNeighbors(t.x, t.y, state.width, state.height).some(
          ([nx, ny]) => state.tiles[ny * state.width + nx].owner === faction
        )
      ) {
        notes.push({
          kind: 'ruins_far',
          x: t.x,
          y: t.y,
          text: `Руины рядом с границей (${ruinsTotal(t.ruins)}) — расширьте территорию`,
        });
      }
    }
    if (t.owner === faction && t.deposit && t.deposit.reserves <= 0) {
      const hasStalledExtractor = t.buildings.some(
        (b) =>
          getHexBuildingRate(b) > 0 &&
          Boolean(HEX_BUILDING_DEFS[b.type].depositRequired) &&
          b.type !== 'water_pump'
      );
      if (hasStalledExtractor) {
        notes.push({
          kind: 'depleted',
          x: t.x,
          y: t.y,
          text: 'Месторождение истощено — шахта простаивает',
        });
      }
    }
  }
  if (eco.energyRatio < 0.9) {
    notes.push({
      kind: 'energy',
      text: `Дефицит энергии: ${Math.round(eco.energyRatio * 100)}%`,
    });
  }
  if (eco.disconnectedBuildings > 0) {
    notes.push({
      kind: 'road',
      text: `${eco.disconnectedBuildings} зданий без логистики — нужны дороги`,
    });
  }
  return notes;
}
