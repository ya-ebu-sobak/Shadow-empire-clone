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
  | 'ammo'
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
  | 'ammo_plant'
  | 'outpost';

export type PhysicalDerivedResourceType = Exclude<DerivedResourceType, 'credits'>;
export type PhysicalResourceKey = RawResourceType | PhysicalDerivedResourceType;
export type CityOverflowMode = 'block' | 'sell';
export type OrderPriority = 'critical' | 'normal';

export type CityBuildingType =
  | 'housing'
  | 'hospital'
  | 'security_hq'
  | 'entertainment_hub'
  | 'city_logistics'
  | 'warehouse'
  | 'hitech_fab'
  | 'power_grid';

export type UnitType = 'inf' | 'tank' | 'art' | 'recon';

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
  supplyCityId?: string;
  turnsDone: number;
  turnsTotal: number;
  materialsTotal: number;
  materialsDelivered: number;
  requiredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  deliveredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  waitingForMaterials?: boolean;
  stalledReason?: string;
  cost: ResourceCost;
  engineerCarried?: boolean;
  resource?: RawResourceType;
  roadConnectTo?: [number, number][];
}

export interface CityConstructionProject {
  id?: string;
  building: CityBuildingType;
  material?: BuildMaterial;
  turnsDone: number;
  turnsTotal: number;
  cost: ResourceCost;
  fundedByPrivate?: boolean;
  supplyCityId?: string;
  requiredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  reservedMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  deliveredMaterials?: Partial<Record<PhysicalResourceKey, number>>;
  materialsTotal?: number;
  materialsDelivered?: number;
  waitingForMaterials?: boolean;
  stalledReason?: string;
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
  localStock?: Partial<Record<PhysicalResourceKey, number>>;
  breachTurn?: number;
  battleReconUntilTurn?: number;
  lootRegionId?: number;
}

export interface RegionPolicy {
  publicWage: number; // Integer credits per 1,000 public workers per turn (default 10)
  incomeTaxRate: number; // % (0 .. 40)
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
  lastLogisticsRevenue?: number;
  lastRuinsRevenue?: number;
  lastVillageTradeRevenue?: number;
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

export interface CityAutoOrderConfig {
  enabled: boolean;
  criticalTurns: number;
  normalTurns: number;
}

export interface AutoOrderRecord {
  id: string;
  sector: 'public' | 'private';
  category: 'raw' | 'derived';
  resource: PhysicalResourceKey;
  needed: number;
  fulfilled: number;
  unfulfilled: number;
  priority: OrderPriority;
  reason: 'reserve' | 'construction' | 'military';
}

export interface CityLogisticsStats {
  publicUsed: number;
  publicCap: number;
  privateUsed: number;
  privateCap: number;
  publicProd: Partial<Record<PhysicalResourceKey, number>>;
  publicCons: Partial<Record<PhysicalResourceKey, number>>;
  privateProd: Partial<Record<PhysicalResourceKey, number>>;
  privateCons: Partial<Record<PhysicalResourceKey, number>>;
  imports: Partial<Record<PhysicalResourceKey, number>>;
  exports: Partial<Record<PhysicalResourceKey, number>>;
  inTransitIn: Partial<Record<PhysicalResourceKey, number>>;
  inTransitOut: Partial<Record<PhysicalResourceKey, number>>;
  deficits: Partial<Record<PhysicalResourceKey, number>>;
  unfulfilledOrders: Partial<Record<PhysicalResourceKey, number>>;
  overflowBlocked: Partial<Record<PhysicalResourceKey, number>>;
  overflowSold: Partial<Record<PhysicalResourceKey, number>>;
  orders: AutoOrderRecord[];
}

export interface CargoShipment {
  id: string;
  faction: number;
  sector: 'public' | 'private';
  sourceSector?: 'public' | 'private';
  purpose: 'city_order' | 'construction' | 'military';
  sourceCityId: string;
  targetCityId: string;
  targetX: number;
  targetY: number;
  targetProjectId?: string;
  category: 'raw' | 'derived';
  resource: PhysicalResourceKey;
  amount: number;
  route: [number, number][];
  stepIndex: number;
  hexProgress: number;
  turnsRemaining: number;
  totalTurns: number;
  priority: OrderPriority;
  stalled: boolean;
  stallReason?: string;
  unitPriceCredits?: number;
  prepaidCredits?: number;
}

export type MarketPricePressure = 'deficit' | 'surplus' | 'balanced';

export interface CityMarketResourceStats {
  price: number;
  prevPrice: number;
  basePrice: number;
  localProd: number;
  localCons: number;
  localStock: number;
  pressure: MarketPricePressure;
  publicBought: number;
  publicSold: number;
  publicCredits: number;
  privateBought: number;
  privateSold: number;
  privateCredits: number;
}

export interface NeutralCityArmy {
  personnel: number;
  targetPersonnel: number;
  unpaidTurns: number;
  shortageTurns: number;
  lastFoodUse: number;
  lastAmmoUse: number;
  lastWages: number;
  /** Tactical Unit representing this city's militia in the shared combat system. */
  unitId?: number;
}

export interface City {
  id: string;
  name: string;
  x: number;
  y: number;
  owner: number; // -1 neutral, 0..3 faction
  /** Used only by the isolated neutral-market simulation. */
  privateSectorOnly?: boolean;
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
  publicStock: FactionStockpile;
  privateStock: FactionStockpile;
  publicCapacity?: number;
  privateCapacity?: number;
  overflowMode?: CityOverflowMode;
  autoOrderConfig?: CityAutoOrderConfig;
  avgConsumption?: Partial<Record<PhysicalResourceKey, number>>;
  logisticsStats?: CityLogisticsStats;
  marketPrices?: Partial<Record<PhysicalResourceKey, number>>;
  marketPriceHistory?: Partial<Record<PhysicalResourceKey, number[]>>;
  marketStats?: Partial<Record<PhysicalResourceKey, CityMarketResourceStats>>;
  powerGridOutput?: number; // Randomized energy output per Ancient Generator for current turn (8..20)
  pausedBuildings?: Partial<Record<CityBuildingType, number>>;
  buildingRates?: Partial<Record<CityBuildingType, number>>;
  buildingCosts?: Partial<Record<CityBuildingType, ResourceCost[]>>;
  pendingDemolishes?: Partial<Record<CityBuildingType, number>>;
  neutralArmy?: NeutralCityArmy;
  construction: CityConstructionProject | null;
}

export interface Village {
  id: string;
  name: string;
  x: number;
  y: number;
  pop: number; // Exact integer headcount (e.g. 5000..75000)
  maxPop: number;
  qol: number; // Local survival QoL (12..19)
  lastMigrationOut: number;
  lastTargetCityName: string | null;
}

export interface UnitModel {
  id: string;
  lineageId: string;
  faction: number;
  chassis: UnitType;
  name: string;
  kind: 'personnel' | 'vehicle';
  fullSize: number;
  step: number;
  minFormSize: number;
  crewPerVehicle: number;
  cargoPerVehicle: number;
  weaponTier: number;
  armorTier: number;
  mobilityTier: number;
  softAtk: number;
  hardAtk: number;
  penetration: number;
  armor: number;
  softArmor: number;
  softDef: number;
  hardDef: number;
  recon: number;
  concealment: number;
  mv: number;
  range: number;
  softness: number;
  foodPerTurn: number;
  fuelPerMove: number;
  ammoPerAttack: number;
  supplyCapacity: number;
  designRoll: number;
  fieldXp: number;
  designVersion: number;
  cost: ResourceCost;
}

export interface Unit {
  id: number;
  modelId: string;
  type: UnitType;
  x: number;
  y: number;
  owner: number;
  size: number;
  hp?: number; // legacy fallback only
  mv: number;
  attacked: boolean;
  morale: number;
  readiness: number;
  experience: number;
  entrenchment: number;
  fuel: number;
  ammo: number;
  food: number;
  breakthrough: 0 | 1 | 2;
  suppression: number;
  recentLossFrac: number;
  carriedBy: number | null;
  cargoUnitId: number | null;
  isHq: boolean;
  hqId: number | null;
  attachedIds: number[];
  movedThisTurn?: boolean;
  disembarkedThisTurn?: boolean;
  raiderResupplying?: boolean;
  raiderGoalRegionId?: number | null;
  patrolTarget?: [number, number] | null;
  /** Last walked hex path (including start and destination) for canvas move animation. */
  lastMovePath?: [number, number][] | null;
}

export interface ReservePool {
  faction: number;
  modelId: string;
  amount: number;
  hungryPenalty?: boolean;
}

export interface TrainingOrder {
  id: number;
  faction: number;
  modelId: string;
  amount: number;
  turnsLeft: number;
  cost: ResourceCost;
  popReserved: number;
  cityId?: string; // City whose citizens received the training wages
  hungryPenalty?: boolean;
}

export interface CasualtyReturnOrder {
  id: number;
  faction: number;
  modelId: string;
  amount: number;
  crewAmount: number;
  turnsLeft: number;
  source: 'wounded' | 'repair' | 'crew';
}

export interface BattleStageReport {
  stage: number;
  apBefore: number;
  apAfter: number;
  intensity: number;
  breakthroughChance?: number;
  breakthroughSuccess?: boolean;
  breachedNow?: boolean;
  ambush?: boolean;
  atkEff: number;
  defEff: number;
  atkLoss: number;
  defLoss: number;
  passLoss: number;
  atkMoraleDrop: number;
  defMoraleDrop: number;
  atkReadinessDrop: number;
  defReadinessDrop: number;
  note?: string;
}

export interface BattleReport {
  id: number;
  turn: number;
  attackerId: number;
  defenderId: number;
  attackerName: string;
  defenderName: string;
  attackerOwner: number;
  defenderOwner: number;
  x: number;
  y: number;
  winner: 'attacker' | 'defender';
  outcome: 'destroyed' | 'routed' | 'held' | 'atk_routed' | 'atk_withdrew';
  stages: BattleStageReport[];
  atkStartSize: number;
  atkEndSize: number;
  defStartSize: number;
  defEndSize: number;
  passLossTotal: number;
  atkMoraleRecovered: number;
  breached: boolean;
  exploitGranted: boolean;
  apLeft: number;
  atkAmmoSpent: number;
  defAmmoSpent: number;
  atkWoundedQueued: number;
  defWoundedQueued: number;
  winnerRepairQueued: number;
  atkCrewQueued: number;
  defCrewQueued: number;
  isAmbush?: boolean;
}

export interface CombatPreview {
  canAttack: boolean;
  reason?: string;
  accuracy: 'high' | 'medium' | 'low';
  detection: 0 | 1 | 2;
  expectedStages: number;
  apAfterWin: number;
  notEnoughAp: boolean;
  defLossAvg: number;
  defLossMin: number;
  defLossMax: number;
  atkLossAvg: number;
  atkLossMin: number;
  atkLossMax: number;
  breakthroughChance: number | null;
  breakthroughLabel: 'низкий' | 'средний' | 'высокий';
  hasBreakthroughPenalty: boolean;
  probableOutcome: 'destroyed' | 'retreat' | 'hold' | 'atk_retreat';
  ammoCostEst: number;
  warnings: string[];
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
  starvationDeathsEst?: number;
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
  privateLogisticsRevenue: number;
  privateRuinsRevenue: number;
  privateVillageTradeRevenue: number;
  villageTradeVolume: number;
  privateOutputValue: number;
  privateMaterialSpend: number;
  privateDividends: number;
  privatePoolPayrollDraw: number;
  stateRetailCredits: number;
}

export interface ResourceFlowSubDetail {
  label: string;
  amount?: number;
  valueText?: string;
  detail?: string;
  tone?: 'pos' | 'neg' | 'neutral' | 'warn';
}

export interface ResourceFlowDetail {
  label: string;
  amount: number;
  subTitle?: string;
  subDetails?: ResourceFlowSubDetail[];
  note?: string;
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
  privateLogisticsTariffTotal: number;
  villageTradeVolume: number;
  villageTradeCredits: number;
  villageTradeNetCredits: number;
  villageTradeSalesTax: number;
  villageTradeBreakdown: {
    food: number;
    water: number;
    fuel: number;
    steel: number;
  };
  energyProduced: number;
  energyRequired: number;
  energyRatio: number; // 0..1
  pubEnergyProduced: number;
  privEnergyProduced: number;
  pubEnergyRequired: number;
  privEnergyRequired: number;
  pubEnergyRatio: number;
  privEnergyRatio: number;
  pubBoughtPrivEnergy: number;
  privBoughtPubEnergy: number;
  autoProcureEnergy: boolean;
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
  pubLisGenerated: number;
  privLisGenerated: number;
  pubLisUsed: number;
  privLisUsed: number;
  pubLisRatio: number;
  privLisRatio: number;
  pubBoughtPrivLis: number;
  privBoughtPubLis: number;
  autoProcureLogistics: boolean;
  logisticsSources: ResourceFlowDetail[];
  logisticsSinks: ResourceFlowDetail[];
  bottleneckHexes: number;
  disconnectedBuildings: number;
  regions: RegionEconomySnapshot[];
  buildingAllocations: Record<string, number>;
  cityLogisticsFlows?: Record<
    string,
    {
      pubProd: Partial<Record<PhysicalResourceKey, number>>;
      privProd: Partial<Record<PhysicalResourceKey, number>>;
      pubCons: Partial<Record<PhysicalResourceKey, number>>;
      privCons: Partial<Record<PhysicalResourceKey, number>>;
      deficits: Partial<Record<PhysicalResourceKey, number>>;
      tileBuffered: {
        x: number;
        y: number;
        sector: 'public' | 'private';
        resource: PhysicalResourceKey;
        amount: number;
      }[];
      tileHauled: {
        x: number;
        y: number;
        sector: 'public' | 'private';
        resource: PhysicalResourceKey;
        amount: number;
      }[];
    }
  >;
}

export interface HexLogisticsInfo {
  availableLis: number;
  storageDeliveryLis: number;
  usedLis: number;
  efficiency: number;
  inSupply: boolean;
  sourceDist: number;
  isBottleneck: boolean;
  loadRatio?: number;
  supplyNodeId?: string | null;
  supplyNodeKind?: 'city' | 'hq' | 'depot' | 'outpost' | null;
  supplyRouteCut?: boolean;
}

export interface LogisticsEdgeInfo {
  a: [number, number];
  b: [number, number];
  load: number;
  capacity: number;
  ratio: number;
  cut: boolean;
  bottleneck: boolean;
}

export interface SupplyNodeInfo {
  id: string;
  kind: 'city' | 'hq' | 'depot' | 'outpost';
  x: number;
  y: number;
  name: string;
  connectedToNetwork: boolean;
  range: number;
}

export interface LogisticsSnapshot {
  hexes: Record<string, HexLogisticsInfo>;
  edges?: Record<string, LogisticsEdgeInfo>;
  supplyNodes?: SupplyNodeInfo[];
  unreachableCities?: string[];
  bottleneckHexes?: string[];
  cutHexes?: string[];
  totalGenerated: number;
  totalUsed: number;
  pubGenerated?: number;
  privGenerated?: number;
  pubUsed?: number;
  privUsed?: number;
  pubBoughtPriv?: number;
  privBoughtPub?: number;
  pubRatio?: number;
  privRatio?: number;
  autoProcureLogistics?: boolean;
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
  debugLogEnabled?: boolean;
}

export interface PlayerSlot {
  id: string;
  name: string;
  isAI: boolean;
  color: string;
}

export type GamePhase = 'setup' | 'play';

export interface BanditGang {
  id: number; // Negative faction ID (-1, -2, -3, ...)
  name: string;
  color: string;
  fillColor: string;
}

export interface LootRegion {
  id: number;
  centerX: number;
  centerY: number;
  tileCount: number;
  loot: number;
  maxLoot: number;
  regenPerTurn: number;
  hasVillage: boolean;
}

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
  roadEdges?: Record<string, RoadTier>; // Normalized "x1,y1|x2,y2" explicit road connections -> RoadTier
  cities: City[];
  villages: Village[];
  units: Unit[];
  nextUnitId: number;
  models: UnitModel[];
  nextModelId: number;
  reserves: ReservePool[];
  trainingQueue: TrainingOrder[];
  nextOrderId: number;
  returnQueue?: CasualtyReturnOrder[];
  lastBattleReport?: BattleReport | null;
  nextReportId?: number;
  stockpiles: FactionStockpile[];
  privateStockpiles: FactionStockpile[];
  cargoShipments?: CargoShipment[];
  nextShipmentId?: number;
  autoProcurePrivate: boolean[];
  autoProcureEnergy?: boolean[];
  autoProcureLogistics?: boolean[];
  autoTradeRules?: Partial<Record<TradableResourceKey, AutoTradeRule>>[];
  research?: string[][]; // [faction] -> id изученных технологий (на будущее)
  lastRaiderSpawnTurn?: number;
  banditGangs?: BanditGang[];
  lootRegions?: LootRegion[];
  debugLog?: DebugEconomyLog;
  log: string[];
  winner: number | null;
}

export type WalletId = 'treasury' | 'citizens' | 'privatePool' | 'external';

export type MoneyFlowStage =
  | 'prep'
  | 'construction'
  | 'economy'
  | 'overflow'
  | 'private_ai'
  | 'auto_orders'
  | 'militia'
  | 'action';

export interface MoneyFlowLine {
  label: string;
  from: WalletId;
  to: WalletId;
  amount: number;
  stage: MoneyFlowStage;
  note?: string;
}

export interface WalletAudit {
  before: number;
  after: number;
  inflows: number;
  outflows: number;
  expectedAfter: number;
  drift: number;
}

export interface DebugStageDrift {
  stage: MoneyFlowStage;
  label: string;
  treasuryDelta: number | null;
  citizensDelta: number;
  poolDelta: number;
  treasuryLogged: number | null;
  citizensLogged: number;
  poolLogged: number;
  treasuryDrift: number | null;
  citizensDrift: number;
  poolDrift: number;
}

export type DebugAnomalyCategory = 'money' | 'resources' | 'market' | 'labor';
export type DebugAnomalySeverity = 'warn' | 'critical';

export interface DebugAnomaly {
  id: string;
  category: DebugAnomalyCategory;
  severity: DebugAnomalySeverity;
  code: string;
  title: string;
  detail: string;
  value?: number;
  cityId?: string;
  cityName?: string;
}

export interface DebugResourceSnapshot {
  pubProd: number;
  privProd: number;
  pubCons: number;
  privCons: number;
  lostLogistics: number;
  net: number;
  pubStock: number;
  privStock: number;
  overflowBlocked: number;
  overflowSold: number;
  deficit: number;
  turnsCover: number | null;
}

export interface DebugCitySummary {
  cityId: string;
  cityName: string;
  pop: number;
  housingCap: number;
  qol: number;
  civTier: CivTier;
  births: number;
  deaths: number;
  overcrowdingDeaths: number;
  starvationDeaths: number;
  migrationIn: number;
  availableWorkers: number;
  publicWorkers: number;
  privateWorkers: number;
  unemployed: number;
  openJobs: number;
  laborCompetition: boolean;
  publicWage: number;
  privateWage: number;
  citizenCredits: number;
  regionalPool: number;
  foodDeficit: number;
  militiaPersonnel?: number;
  militiaWages?: number;
  issues: string[];
}

export interface DebugTurnLogEntry {
  id: number;
  turn: number;
  kind: 'faction' | 'neutral_city';
  faction: number;
  cityId?: string;
  cityName?: string;
  subjectName: string;
  isAI: boolean;
  timestamp: string;
  wallets: {
    treasury: WalletAudit | null;
    citizens: WalletAudit;
    privatePool: WalletAudit;
  };
  flowLines: MoneyFlowLine[];
  stageDrifts: DebugStageDrift[];
  externalIn: number;
  externalOut: number;
  internalBalanceDrift: number;
  treasuryPayRatio: number;
  collectScale: number;
  resources: Partial<Record<PhysicalResourceKey, DebugResourceSnapshot>>;
  energyRatio: number;
  pubEnergyRatio: number;
  privEnergyRatio: number;
  lisUsed: number;
  lisGenerated: number;
  bottleneckHexes: number;
  disconnectedBuildings: number;
  stalledShipments: number;
  totalOverflowBlocked: number;
  totalOverflowSold: number;
  populationTotal: number;
  housingCapTotal: number;
  avgQol: number;
  workforceAvailable: number;
  publicWorkforceUsed: number;
  privateWorkforceUsed: number;
  unemployedTotal: number;
  openJobsTotal: number;
  cities: DebugCitySummary[];
  anomalies: DebugAnomaly[];
}

export interface DebugActionEvent {
  id: number;
  turn: number;
  faction: number;
  factionName: string;
  actionType: string;
  summary: string;
  timestamp: string;
  treasuryDelta: number;
  citizensDelta: number;
  poolDelta: number;
  totalDelta: number;
  resourceDeltas: Partial<Record<PhysicalResourceKey, number>>;
  untracedDelta: number;
  hasLeak: boolean;
}

export interface DebugEconomyLog {
  turnEntries: DebugTurnLogEntry[];
  actionEvents: DebugActionEvent[];
  nextEntryId: number;
  nextEventId: number;
  droppedTurns: number;
  droppedEvents: number;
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
  | { type: 'BUILD_ROAD'; x: number; y: number; tier: RoadTier; material?: BuildMaterial; connectTo?: [number, number][] }
  | { type: 'BUILD_ROAD_PATH'; path: [number, number][]; tier: RoadTier; material?: BuildMaterial }
  | { type: 'BUILD_CITY'; cityId: string; building: CityBuildingType; material?: BuildMaterial }
  | { type: 'TOGGLE_PAUSE_CITY_BUILDING'; cityId: string; building: CityBuildingType; delta: -1 | 1 }
  | { type: 'SET_CITY_BUILDING_RATE'; cityId: string; building: CityBuildingType; delta: -10 | 10 }
  | { type: 'DEMOLISH_CITY_BUILDING'; cityId: string; building: CityBuildingType }
  | { type: 'CANCEL_DEMOLISH_CITY_BUILDING'; cityId: string; building: CityBuildingType }
  | { type: 'CANCEL_CITY_PROJECT'; cityId: string }
  | { type: 'DESIGN_MODEL'; chassis: UnitType; name?: string; weaponTier: number; armorTier: number; mobilityTier: number }
  | { type: 'REDESIGN_MODEL'; modelId: string; name?: string; weaponTier: number; armorTier: number; mobilityTier: number }
  | { type: 'REFIT_UNIT'; unitId: number; newModelId: string }
  | { type: 'RECRUIT_UNIT'; cityId: string; modelId?: string; unitType?: UnitType; asHq?: boolean }
  | { type: 'TRAIN_RESERVE'; modelId: string; amount: number }
  | { type: 'CANCEL_TRAINING'; orderId: number }
  | { type: 'CRAFT_ARTISANAL_AMMO'; amount: number }
  | { type: 'MERGE_UNITS'; fromId: number; toId: number }
  | { type: 'ATTACH_UNIT'; unitId: number; hqId: number }
  | { type: 'DETACH_UNIT'; unitId: number }
  | { type: 'MOVE_UNIT'; unitId: number; x: number; y: number; remainingMv: number }
  | { type: 'ATTACK_UNIT'; attackerId: number; defenderId: number }
  | { type: 'GROUP_MOVE'; unitIds: number[]; x: number; y: number }
  | { type: 'GROUP_ATTACK'; unitIds: number[]; defenderId: number }
  | { type: 'CLEAR_BATTLE_REPORT' }
  | { type: 'UPDATE_REGION_POLICY'; cityId: string; patch: Partial<RegionPolicy> }
  | { type: 'SUBSIDIZE_REGION'; cityId: string; amount: number }
  | { type: 'SET_CITY_OVERFLOW_MODE'; cityId: string; mode: CityOverflowMode }
  | { type: 'UPDATE_CITY_AUTO_ORDERS'; cityId: string; patch: Partial<CityAutoOrderConfig> }
  | { type: 'TOGGLE_AUTO_PROCURE' }
  | { type: 'TOGGLE_AUTO_PROCURE_ENERGY' }
  | { type: 'TOGGLE_AUTO_PROCURE_LOGISTICS' }
  | { type: 'UPDATE_AUTO_TRADE_RULE'; resource: TradableResourceKey; patch: Partial<AutoTradeRule> }
  | { type: 'APPLY_AUTO_TRADE_ALL'; rule: AutoTradeRule }
  | {
      type: 'MARKET_TRADE_RESOURCE';
      category: 'raw' | 'derived';
      resource: RawResourceType | Exclude<DerivedResourceType, 'credits'>;
      direction: 'buy' | 'sell';
      amount: number;
      cityId?: string;
    }
  | { type: 'CANCEL_CARGO_SHIPMENT'; shipmentId: string }
  | { type: 'CLEAR_DEBUG_LOG' }
  | { type: 'END_TURN' };
