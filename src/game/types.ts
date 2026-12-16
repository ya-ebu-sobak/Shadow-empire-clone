export type TerrainType = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7; // 0:Water, 1:Plains, 2:Forest, 3:Hills, 4:Mountains, 5:Desert, 6:Ridges, 7:Glacier

export type RawResourceType =
  | 'iron'
  | 'timber'
  | 'water'
  | 'rare'
  | 'coal'
  | 'oil'
  | 'uranium';

export type DerivedResourceType =
  | 'food'
  | 'fuel'
  | 'steel'
  | 'hitech'
  | 'credits';

export type RoadTier = 0 | 1 | 2 | 3; // 0:None, 1:Dirt, 2:Highway, 3:Rail

export type BuildingOwnership = 'public' | 'private';

export type BuildMaterial = 'timber' | 'steel';

export type HexBuildingLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;
export type HexUpgradeLevel = 2 | 3 | 4 | 5 | 6 | 7;

export type CivTier = 0 | 1 | 2 | 3;

export type HexBuildingType =
  | 'iron_mine'
  | 'sawmill'
  | 'water_pump'
  | 'glacier_water_pump'
  | 'wind_catcher'
  | 'rare_mine'
  | 'coal_mine'
  | 'oil_derrick'
  | 'uranium_mine'
  | 'deep_extractor'
  | 'recycler'
  | 'farm'
  | 'truck_station'
  | 'depot'
  | 'wood_power'
  | 'coal_power'
  | 'nuclear_plant'
  | 'solar_panel'
  | 'steel_mill'
  | 'refinery'
  | 'biofuel_plant'
  | 'outpost';

export type CityBuildingType =
  | 'housing'
  | 'hospital'
  | 'security_hq'
  | 'entertainment_hub'
  | 'city_logistics'
  | 'hitech_fab'
  | 'power_grid';

export type UnitType = 'inf' | 'eng' | 'tank' | 'art' | 'mech' | 'atomic';

export type MapLayerMode = 'terrain' | 'resources' | 'logistics' | 'territory';

export interface ResourceDeposit {
  type: RawResourceType;
  richness: 1 | 2 | 3; // 1:Скудное, 2:Обычное, 3:Богатое
  difficulty: 1 | 2 | 3; // 1:Лёгкая, 2:Средняя, 3:Трудная
  reserves: number; // Remaining units in deposit
  maxReserves: number;
}

export interface RuinsDeposit {
  credits: number;
  steel: number;
  fuel: number;
  rare: number;
  water: number;
  food: number;
  hitech: number;
  maxTotal: number;
}

export interface HexBuilding {
  id: string;
  type: HexBuildingType;
  level: HexBuildingLevel;
  builtTurn: number;
  ownership: BuildingOwnership;
  paused?: boolean;
  productionPct?: number; // 0..100 in 10% steps (default 100)
  resource?: RawResourceType; // для deep_extractor
  investedCost?: ResourceCost;
  demolishPending?: boolean;
}

export interface HexConstructionProject {
  id: string;
  faction: number;
  kind: 'building' | 'upgrade' | 'road';
  buildingType?: HexBuildingType;
  targetBuildingId?: string;
  targetLevel?: HexBuildingLevel;
  targetRoad?: RoadTier;
  ownership?: BuildingOwnership;
  material?: BuildMaterial;
  fundedByPool?: boolean;
  regionCityId?: string;
  turnsDone: number;
  turnsTotal: number;
  materialsTotal: number;
  materialsDelivered: number;
  cost: ResourceCost;
  engineerCarried?: boolean;
  resource?: RawResourceType;
}

export interface CityConstructionProject {
  building: CityBuildingType;
  material?: BuildMaterial;
  turnsDone: number;
  turnsTotal: number;
  cost: ResourceCost;
  fundedByPrivate?: boolean;
}

export interface HexTile {
  x: number;
  y: number;
  terrain: TerrainType;
  owner: number; // -1 neutral, 0..3 faction index
  regionCityId: string | null; // Nearest regional capital city ID for owned hexes
  road: RoadTier;
  deposit: ResourceDeposit | null;
  ruins: RuinsDeposit | null;
  buildings: HexBuilding[];
  buildingProjects: HexConstructionProject[];
  roadProject: HexConstructionProject | null;
}

export interface RegionPolicy {
  publicWage: number; // Credits per 1,000 public workers per turn (1.0 .. 5.0)
  incomeTaxRate: number; // % (5 .. 40)
  salesTaxRate: number; // % (0 .. 25)
  subsidyPerTurn: number; // Credits injected per turn from state treasury into regionalPool
}

export interface CityDemographics {
  births: number;
  deaths: number;
  overcrowdingDeaths: number;
  starvationDeaths: number;
  migrationIn: number;
  netChange: number;
}

export interface QoLBreakdown {
  foodScore: number; // 0..12
  waterScore: number; // 0..10
  housingScore: number; // 0..12
  supplyScore: number; // 0..12 (energy + heating + civ fuel)
  healthScore: number; // 0..18
  safetyScore: number; // 0..18
  entertainmentScore: number; // 0..18
  squalorPenalty: number; // 0..8
}

export interface CityPrivateEconomy {
  citizenCredits: number;
  regionalPool: number;
  lastWagesPaidPublic: number;
  lastWagesPaidPrivate: number;
  lastIncomeTax: number;
  lastSalesTax: number;
  lastPrivateRevenue: number;
  lastPrivateSavings: number;
  lastRetailRevenue?: number;
  lastStateSalesRevenue?: number;
  lastEnergyRevenue?: number;
  lastRuinsRevenue?: number;
  lastMaterialSpend?: number;
  publicWorkers: number;
  privateWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  availableWorkers: number;
  unemployed: number;
  openJobs: number;
  privateBuildingsCount: number;
  privateConfidence: number; // 0..100
  privateWage?: number;
  lastPrivateProjectNote: string | null;
}

export interface City {
  id: string;
  name: string;
  x: number;
  y: number;
  owner: number; // -1 neutral, 0..3 faction
  isCapital: boolean;
  pop: number; // Exact integer headcount (e.g. 14000)
  qol: number; // Standard of living 0..100
  civTier: CivTier;
  health: number; // 0..100
  safety: number; // 0..100
  entertainment: number; // 0..100
  qolBreakdown: QoLBreakdown;
  demographics: CityDemographics;
  policy: RegionPolicy;
  privateEco: CityPrivateEconomy;
  builtUnitTurn: number;
  builtBuildingTurn: number;
  buildings: Record<CityBuildingType, number>;
  pausedBuildings?: Partial<Record<CityBuildingType, number>>;
  buildingRates?: Partial<Record<CityBuildingType, number>>;
  buildingCosts?: Partial<Record<CityBuildingType, ResourceCost[]>>;
  pendingDemolishes?: Partial<Record<CityBuildingType, number>>;
  construction: CityConstructionProject | null;
}

export interface Village {
  id: string;
  name: string;
  x: number;
  y: number;
  pop: number; // Exact integer headcount (e.g. 750..2500)
  maxPop: number;
  qol: number; // Local survival QoL (12..19)
  lastMigrationOut: number;
  lastTargetCityName: string | null;
}

export interface Unit {
  id: number;
  type: UnitType;
  x: number;
  y: number;
  owner: number;
  hp: number;
  mv: number;
  attacked: boolean;
}

export interface FactionStockpile {
  raw: Record<RawResourceType, number>;
  derived: Record<DerivedResourceType, number>;
}

export interface RegionEconomySnapshot {
  cityId: string;
  cityName: string;
  pop: number;
  housingCap: number;
  overcrowded: boolean;
  qol: number;
  civTier: CivTier;
  health: number;
  safety: number;
  entertainment: number;
  hasRiver: boolean;
  heatingNeed: number;
  heatingSatisfied: number; // 0..1
  fuelNeed: number;
  fuelSatisfied: number; // 0..1
  qolBreakdown: QoLBreakdown;
  birthsEst: number;
  deathsEst: number;
  overcrowdingDeathsEst: number;
  availableWorkers: number;
  publicJobsNeeded: number;
  privateJobsNeeded: number;
  publicWorkers: number;
  privateWorkers: number;
  publicWorkforceRatio: number;
  privateWorkforceRatio: number;
  unemployed: number;
  openJobs: number;
  publicWagesCost: number;
  privateWagesPaid: number;
  citizenSpending: number;
  incomeTaxCollected: number;
  salesTaxCollected: number;
  subsidyCost: number;
  privateRevenue: number;
  privatePoolSaveEst: number;
  citizenCredits: number;
  regionalPool: number;
  privateWagesCost?: number;
  privateWage: number;
  maxAffordablePrivateWage: number;
  laborCompetition: boolean;
  privateBuildingsCount: number;
  privateRetailRevenue: number;
  privateStateSalesRevenue: number;
  privateEnergyRevenue: number;
  privateRuinsRevenue: number;
  privateOutputValue: number;
  privateMaterialSpend: number;
  privateDividends: number;
  privatePoolPayrollDraw: number;
  stateRetailCredits: number;
}

export interface ResourceFlowDetail {
  label: string;
  amount: number;
}

export interface EconomyBreakdown {
  rawProduced: Record<RawResourceType, number>;
  rawLostToLogistics: Record<RawResourceType, number>;
  rawConsumed: Record<RawResourceType, number>;
  rawNet: Record<RawResourceType, number>;
  rawSources: Record<RawResourceType, ResourceFlowDetail[]>;
  rawSinks: Record<RawResourceType, ResourceFlowDetail[]>;
  derivedProduced: Record<DerivedResourceType, number>;
  derivedConsumed: Record<DerivedResourceType, number>;
  derivedNet: Record<DerivedResourceType, number>;
  derivedSources: Record<DerivedResourceType, ResourceFlowDetail[]>;
  derivedSinks: Record<DerivedResourceType, ResourceFlowDetail[]>;
  privateRawProduced: Record<RawResourceType, number>;
  privateRawConsumed: Record<RawResourceType, number>;
  privateRawNet: Record<RawResourceType, number>;
  privateDerivedProduced: Record<DerivedResourceType, number>;
  privateDerivedConsumed: Record<DerivedResourceType, number>;
  privateDerivedNet: Record<DerivedResourceType, number>;
  b2gTradeCredits: number;
  b2pTradeCredits: number;
  autoB2pTradeCredits: number;
  stateRetailCredits: number;
  privateEnergyTariffTotal: number;
  energyProduced: number;
  energyRequired: number;
  energyRatio: number; // 0..1
  energySources: ResourceFlowDetail[];
  energySinks: ResourceFlowDetail[];
  waterRatio: number; // 0..1
  populationTotal: number;
  housingCapTotal: number;
  avgQol: number;
  citizenCreditsTotal: number;
  regionalPoolTotal: number;
  publicWagesTotal: number;
  privateWagesTotal: number;
  citizenSpendingTotal: number;
  incomeTaxTotal: number;
  salesTaxTotal: number;
  subsidiesTotal: number;
  ruinsCreditsTotal: number;
  emissionCreditsTotal: number;
  civHeatTimberConsumed: number;
  civHeatCoalConsumed: number;
  civFuelConsumed: number;
  workforceUsed: number;
  workforceAvailable: number;
  publicWorkforceUsed: number;
  privateWorkforceUsed: number;
  privateBuildingsTotal: number;
  lisGenerated: number;
  lisUsed: number;
  logisticsSources: ResourceFlowDetail[];
  logisticsSinks: ResourceFlowDetail[];
  bottleneckHexes: number;
  disconnectedBuildings: number;
  regions: RegionEconomySnapshot[];
  buildingAllocations: Record<string, number>;
}

export interface HexLogisticsInfo {
  availableLis: number;
  storageDeliveryLis: number;
  usedLis: number;
  efficiency: number;
  inSupply: boolean;
  sourceDist: number;
  isBottleneck: boolean;
}

export interface LogisticsSnapshot {
  hexes: Record<string, HexLogisticsInfo>;
  totalGenerated: number;
  totalUsed: number;
  bottleneckCount: number;
  disconnectedCount: number;
}

export interface PlanetConfig {
  seed: number;
  size: 0 | 1 | 2;
  water: 0 | 1 | 2;
  climate: 0 | 1 | 2;
  ruggedness: 0 | 1 | 2;
  players: number;
}

export interface PlayerSlot {
  id: string;
  name: string;
  isAI: boolean;
  color: string;
}

export type GamePhase = 'setup' | 'play';

export interface GameState {
  version: number;
  phase: GamePhase;
  config: PlanetConfig;
  planetName: string;
  width: number;
  height: number;
  turn: number;
  currentFaction: number;
  players: PlayerSlot[];
  tiles: HexTile[];
  riverEdges: string[]; // Normalized "x1,y1|x2,y2" hex-edge river segments
  cities: City[];
  villages: Village[];
  units: Unit[];
  nextUnitId: number;
  stockpiles: FactionStockpile[];
  privateStockpiles: FactionStockpile[];
  autoProcurePrivate: boolean[];
  autoTradeRules?: Partial<Record<TradableResourceKey, AutoTradeRule>>[];
  research?: string[][]; // [faction] -> id изученных технологий (на будущее)
  log: string[];
  winner: number | null;
}

export type TradableResourceKey = RawResourceType | Exclude<DerivedResourceType, 'credits'>;

export interface AutoTradeRule {
  sellBalancePct: number; // 0..100% от положительного баланса за ход
  sellAboveStock: number | null; // продавать излишек выше этого порога на складе (null = выкл)
}

export interface ResourceCost {
  raw?: Partial<Record<RawResourceType, number>>;
  derived?: Partial<Record<DerivedResourceType, number>>;
}

export type GameAction =
  | { type: 'UPDATE_CONFIG'; patch: Partial<PlanetConfig> }
  | { type: 'RANDOMIZE_SEED' }
  | { type: 'START_GAME' }
  | { type: 'RESET_TO_SETUP' }
  | {
      type: 'BUILD_HEX';
      x: number;
      y: number;
      building: HexBuildingType;
      resource?: RawResourceType;
      material?: BuildMaterial;
    }
  | { type: 'UPGRADE_HEX'; x: number; y: number; buildingId: string; material?: BuildMaterial }
  | {
      type: 'CANCEL_HEX_PROJECT';
      x: number;
      y: number;
      projectKind: 'building' | 'road';
      projectId?: string;
    }
  | { type: 'TOGGLE_PAUSE_HEX'; x: number; y: number; buildingId: string }
  | { type: 'SET_HEX_PRODUCTION'; x: number; y: number; buildingId: string; delta: -10 | 10 }
  | { type: 'DEMOLISH_HEX'; x: number; y: number; buildingId: string }
  | { type: 'CANCEL_DEMOLISH_HEX'; x: number; y: number; buildingId: string }
  | { type: 'NATIONALIZE_HEX'; x: number; y: number; buildingId: string; material?: BuildMaterial }
  | { type: 'PRIVATIZE_HEX'; x: number; y: number; buildingId: string }
  | { type: 'BUILD_ROAD'; x: number; y: number; tier: RoadTier; material?: BuildMaterial }
  | { type: 'BUILD_ROAD_PATH'; path: [number, number][]; tier: RoadTier; material?: BuildMaterial }
  | { type: 'BUILD_CITY'; cityId: string; building: CityBuildingType; material?: BuildMaterial }
  | { type: 'TOGGLE_PAUSE_CITY_BUILDING'; cityId: string; building: CityBuildingType; delta: -1 | 1 }
  | { type: 'SET_CITY_BUILDING_RATE'; cityId: string; building: CityBuildingType; delta: -10 | 10 }
  | { type: 'DEMOLISH_CITY_BUILDING'; cityId: string; building: CityBuildingType }
  | { type: 'CANCEL_DEMOLISH_CITY_BUILDING'; cityId: string; building: CityBuildingType }
  | { type: 'CANCEL_CITY_PROJECT'; cityId: string }
  | { type: 'RECRUIT_UNIT'; cityId: string; unitType: UnitType }
  | { type: 'MOVE_UNIT'; unitId: number; x: number; y: number; remainingMv: number }
  | { type: 'ATTACK_UNIT'; attackerId: number; defenderId: number }
  | { type: 'ENGINEER_ROAD'; unitId: number; tier: RoadTier; material?: BuildMaterial }
  | { type: 'UPDATE_REGION_POLICY'; cityId: string; patch: Partial<RegionPolicy> }
  | { type: 'SUBSIDIZE_REGION'; cityId: string; amount: number }
  | { type: 'TOGGLE_AUTO_PROCURE' }
  | { type: 'UPDATE_AUTO_TRADE_RULE'; resource: TradableResourceKey; patch: Partial<AutoTradeRule> }
  | { type: 'APPLY_AUTO_TRADE_ALL'; rule: AutoTradeRule }
  | {
      type: 'MARKET_TRADE_RESOURCE';
      category: 'raw' | 'derived';
      resource: RawResourceType | Exclude<DerivedResourceType, 'credits'>;
      direction: 'buy' | 'sell';
      amount: number;
    }
  | { type: 'END_TURN' };
