import type {
  BanditGang,
  BuildMaterial,
  City,
  CityBuildingType,
  CivTier,
  DerivedResourceType,
  FactionStockpile,
  HexBuilding,
  HexBuildingLevel,
  HexBuildingType,
  HexUpgradeLevel,
  PhysicalDerivedResourceType,
  PhysicalResourceKey,
  RawResourceType,
  ResourceCost,
  RoadTier,
  TerrainType,
  TradableResourceKey,
  UnitType,
} from './types';

export const STATE_VERSION = 15;

export const RESEARCH_ENABLED = false; // включишь, когда появятся исследования

export const DEEP_EXTRACTOR_RESOURCES: RawResourceType[] = [
  'iron',
  'water',
  'coal',
  'oil',
  'rare',
  'uranium',
];

export const DEEP_EXTRACTOR_YIELD: Partial<Record<RawResourceType, number>> = {
  iron: 1,
  water: 1.5,
  coal: 1,
  oil: 0.8,
  rare: 0.35,
  uranium: 0.25,
};

export const MAX_HEX_LEVEL: HexBuildingLevel = 7;
export const BASE_HEX_BUILDING_WORKERS = 2500;
export const RAW_RESOURCE_BUILDING_WORKER_MULT = 2;
export const UPGRADE_WORKFORCE_EFFICIENCY = 1.15;
export const HEX_LEVEL_WORKERS: Record<HexBuildingLevel, number> = {
  1: 2500,
  2: 4350,
  3: 7560,
  4: 9865,
  5: 11435,
  6: 12430,
  7: 16210,
};
export const HEX_LEVEL_OUTPUT_MULT: Record<HexBuildingLevel, number> = {
  1: 1,
  2: 2,
  3: 4,
  4: 6,
  5: 8,
  6: 10,
  7: 15,
};
export const SOLAR_PANEL_ENERGY = 6;
export const ANCIENT_GEN_MIN_ENERGY = 8;
export const ANCIENT_GEN_MAX_ENERGY = 20;
export function rollAncientGeneratorOutput(rng: () => number = Math.random): number {
  return (
    ANCIENT_GEN_MIN_ENERGY +
    Math.floor(rng() * (ANCIENT_GEN_MAX_ENERGY - ANCIENT_GEN_MIN_ENERGY + 1))
  );
}
export const ARTISANAL_AMMO_STEP = 10;
export const ARTISANAL_AMMO_STEEL_PER_UNIT = 2; // В 3 раза менее эффективно, чем Оружейный завод (8 стали -> 12 боепр = 0.67 стали/боепр)
export const ARTISANAL_AMMO_CREDITS_PER_10 = 5;
export const HEX_UPGRADE_COST_DISCOUNT = 0.8;
export const HEX_UPGRADE_COST_MULT: Record<HexUpgradeLevel, number> = {
  2: 0.8,
  3: 1.6,
  4: 1.6,
  5: 1.6,
  6: 1.6,
  7: 4,
};
export const HEX_UPGRADE_TURNS: Record<HexUpgradeLevel, number> = {
  2: 3,
  3: 4,
  4: 5,
  5: 6,
  6: 7,
  7: 8,
};
export const CUMULATIVE_HEX_LEVEL_MULT: Record<HexBuildingLevel, number> = {
  1: 1,
  2: 1 + HEX_UPGRADE_COST_MULT[2],
  3: 1 + HEX_UPGRADE_COST_MULT[2] + HEX_UPGRADE_COST_MULT[3],
  4: 1 + HEX_UPGRADE_COST_MULT[2] + HEX_UPGRADE_COST_MULT[3] + HEX_UPGRADE_COST_MULT[4],
  5:
    1 +
    HEX_UPGRADE_COST_MULT[2] +
    HEX_UPGRADE_COST_MULT[3] +
    HEX_UPGRADE_COST_MULT[4] +
    HEX_UPGRADE_COST_MULT[5],
  6:
    1 +
    HEX_UPGRADE_COST_MULT[2] +
    HEX_UPGRADE_COST_MULT[3] +
    HEX_UPGRADE_COST_MULT[4] +
    HEX_UPGRADE_COST_MULT[5] +
    HEX_UPGRADE_COST_MULT[6],
  7:
    1 +
    HEX_UPGRADE_COST_MULT[2] +
    HEX_UPGRADE_COST_MULT[3] +
    HEX_UPGRADE_COST_MULT[4] +
    HEX_UPGRADE_COST_MULT[5] +
    HEX_UPGRADE_COST_MULT[6] +
    HEX_UPGRADE_COST_MULT[7],
};

export const CITY_INFRA_BUILDINGS: CityBuildingType[] = [
  'housing',
  'hospital',
  'security_hq',
  'entertainment_hub',
  'city_logistics',
  'warehouse',
];

export const CITY_ECON_CITY_BUILDINGS: CityBuildingType[] = [
  'power_grid',
  'hitech_fab',
];

export const CITY_ECON_HEX_BUILDINGS: HexBuildingType[] = [
  'farm',
  'wind_catcher',
  'truck_station',
  'depot',
  'wood_power',
  'coal_power',
  'nuclear_plant',
  'solar_panel',
  'steel_mill',
  'refinery',
  'biofuel_plant',
  'ammo_plant',
  'deep_extractor',
];

export const WORKERS_PER_CITY_BUILDING = 2250;
export const WORKFORCE_PARTICIPATION = 0.72;
export const BASE_PRIVATE_WAGE = 22; // Credits per 1,000 private workers per turn
export const PUBLIC_WAGE_STEPS = [0, 5, 10, 15, 20, 25, 30, 40, 50] as const;
export const INCOME_TAX_STEPS = [0, 5, 10, 15, 20, 25, 30, 40] as const;
export const SALES_TAX_STEPS = [0, 5, 10, 15, 20, 25] as const;
export const SUBSIDY_PER_TURN_STEPS = [0, 50, 100, 200, 350] as const;
export const MIN_CITY_POP_RECRUIT = 2500;

export const CIV_TIER_META: Record<
  CivTier,
  {
    name: string;
    short: string;
    description: string;
    heatPer1k: number;
    fuelPer1k: number;
    qolCap: number;
  }
> = {
  0: {
    name: 'Трущобы на руинах',
    short: 'Тир 0 · Трущобы',
    description: 'Жители греются дровами и хламом. Автотранспорта и спроса на топливо нет.',
    heatPer1k: 0.56,
    fuelPer1k: 0,
    qolCap: 46,
  },
  1: {
    name: 'Укреплённый посёлок',
    short: 'Тир 1 · Посёлок',
    description: 'Базовый быт и службы: нужен устойчивый обогрев углём или дровами.',
    heatPer1k: 0.96,
    fuelPer1k: 0,
    qolCap: 66,
  },
  2: {
    name: 'Индустриальный город',
    short: 'Тир 2 · Индустрия',
    description: 'Высокий расход угля/дров на отопление и гражданский спрос на топливо для машин.',
    heatPer1k: 1.36,
    fuelPer1k: 0.72,
    qolCap: 84,
  },
  3: {
    name: 'Технополис',
    short: 'Тир 3 · Технополис',
    description: 'Современный уклад: полное обеспечение теплом, топливом и развитой соцсферой.',
    heatPer1k: 1.76,
    fuelPer1k: 1.36,
    qolCap: 100,
  },
};

export const MAP_SIZES: readonly [number, number][] = [
  [18, 12],
  [22, 15],
  [30, 20],
];

export const MAP_SIZE_LABELS = ['Малая (18×12)', 'Средняя (22×15)', 'Большая (30×20)'];
export const WATER_LABELS = ['Сухая', 'Умеренная', 'Океаны'];
export const CLIMATE_LABELS = ['Засушливый', 'Умеренный', 'Влажный'];
export const RUGGED_LABELS = ['Мало', 'Средне', 'Много'];

export const RAIDER_FACTION = -1;
export const RAIDER_COLOR = '#F43F5E';
export const RAIDER_FILL_COLOR = '#3B0A18';
export const RAIDER_FACTION_NAME = 'Бандиты и мародёры';

export const BANDIT_GANG_PRESETS: readonly {
  name: string;
  color: string;
  fillColor: string;
}[] = [
  { name: 'Шайка «Ржавые Когти»', color: '#F43F5E', fillColor: '#3B0A18' },
  { name: 'Банда «Пепельные Псы»', color: '#F97316', fillColor: '#431407' },
  { name: 'Вольница «Чёрные Шакалы»', color: '#A855F7', fillColor: '#2E1065' },
  { name: 'Мародёры «Степные Коршуны»', color: '#14B8A6', fillColor: '#042F2E' },
  { name: 'Братство «Железные Крысы»', color: '#EC4899', fillColor: '#500724' },
  { name: 'Отряд «Красный Клык»', color: '#FB7185', fillColor: '#4C0519' },
];

export function isRaiderOwner(owner: number): boolean {
  return owner < 0;
}

export const FACTION_COLORS = ['#E05A47', '#3B82F6', '#22C55E', '#EAB308'];
export const FACTION_NAMES = ['Красный Синдикат', 'Синий Альянс', 'Изумрудный Союз', 'Золотой Протекторат'];

export function getFactionColor(owner: number, gangs?: BanditGang[]): string {
  if (isRaiderOwner(owner)) {
    const gang = gangs?.find((g) => g.id === owner);
    if (gang) return gang.color;
    const preset = BANDIT_GANG_PRESETS[(Math.abs(owner) - 1) % BANDIT_GANG_PRESETS.length];
    return preset?.color ?? RAIDER_COLOR;
  }
  return FACTION_COLORS[owner] ?? '#94A3B8';
}

export function getRaiderFillColor(owner: number, gangs?: BanditGang[]): string {
  const gang = gangs?.find((g) => g.id === owner);
  if (gang) return gang.fillColor;
  const preset = BANDIT_GANG_PRESETS[(Math.abs(owner) - 1) % BANDIT_GANG_PRESETS.length];
  return preset?.fillColor ?? RAIDER_FILL_COLOR;
}

export function getFactionName(owner: number, gangs?: BanditGang[]): string {
  if (isRaiderOwner(owner)) {
    const gang = gangs?.find((g) => g.id === owner);
    if (gang) return gang.name;
    if (owner === RAIDER_FACTION && !gangs?.length) return RAIDER_FACTION_NAME;
    const preset = BANDIT_GANG_PRESETS[(Math.abs(owner) - 1) % BANDIT_GANG_PRESETS.length];
    return preset?.name ?? RAIDER_FACTION_NAME;
  }
  return FACTION_NAMES[owner] ?? '?';
}

export const TERRAIN_NAMES: Record<TerrainType, string> = {
  0: 'Вода',
  1: 'Равнины',
  2: 'Лес',
  3: 'Холмы',
  4: 'Горы',
  5: 'Пустыня',
  6: 'Хребты',
  7: 'Ледник',
};

export const TERRAIN_COLORS: Record<TerrainType, string> = {
  0: '#354F64', // Ocean — muted slate-blue
  1: '#78815C', // Plains — calm muted sage-olive
  2: '#46583E', // Forest — dense evergreen & olive canopy mass
  3: '#80795E', // Hills — rolling khaki-taupe upland
  4: '#78746A', // Mountains — weathered warm slate-granite
  5: '#A89472', // Desert — muted sand & dusty ochre
  6: '#6A7078', // Ridges — alpine slate massifs with matte snow
  7: '#AAB8C2', // Glacier — muted overcast ice plateau
};

export const TERRAIN_MOVE_COST: Record<TerrainType, number> = {
  0: 99,
  1: 1,
  2: 2,
  3: 2,
  4: 3,
  5: 1,
  6: 99,
  7: 2,
};

export const TERRAIN_DEFENSE: Record<TerrainType, number> = {
  0: 1,
  1: 1,
  2: 1.25,
  3: 1.4,
  4: 1.65,
  5: 1,
  6: 1,
  7: 1.15,
};

export const TERRAIN_FERTILITY: Record<TerrainType, number> = {
  0: 0,
  1: 1.0,
  2: 0.85,
  3: 0.6,
  4: 0,
  5: 0.3,
  6: 0,
  7: 0,
};

export const RAW_RESOURCE_LIST: RawResourceType[] = [
  'iron',
  'timber',
  'water',
  'coal',
  'oil',
  'rare',
  'uranium',
];

export const RICHNESS_MULT: Record<1 | 2 | 3, number> = {
  1: 0.45,
  2: 1.0,
  3: 2.1,
};

export const RICHNESS_RESERVES_MULT: Record<1 | 2 | 3, number> = {
  1: 0.5,
  2: 1.0,
  3: 2.0,
};

export const DIFFICULTY_MULT: Record<1 | 2 | 3, number> = {
  1: 1.2,
  2: 1.0,
  3: 0.65,
};

export const DIFFICULTY_ENERGY_MULT: Record<1 | 2 | 3, number> = {
  1: 0.85,
  2: 1.0,
  3: 1.3,
};

export const DIFFICULTY_LABELS: Record<1 | 2 | 3, string> = {
  1: 'Лёгкая (120%)',
  2: 'Средняя (100%)',
  3: 'Трудная (65%)',
};

export const RAW_RESOURCE_META: Record<
  RawResourceType,
  {
    name: string;
    short: string;
    symbol: string;
    color: string;
    role: string;
    extractor: HexBuildingType;
  }
> = {
  iron: {
    name: 'Железо',
    short: 'Fe',
    symbol: 'Fe',
    color: '#94A3B8',
    role: 'Сырьё для выплавки стали и производства техники',
    extractor: 'iron_mine',
  },
  timber: {
    name: 'Древесина',
    short: 'Древ',
    symbol: 'Др',
    color: '#A16207',
    role: 'Строительство, дороги, обогрев жителей, дровяные ТЭС',
    extractor: 'sawmill',
  },
  water: {
    name: 'Вода',
    short: 'H2O',
    symbol: 'H₂O',
    color: '#38BDF8',
    role: 'Население, фермы, промышленность',
    extractor: 'water_pump',
  },
  coal: {
    name: 'Уголь',
    short: 'C',
    symbol: 'C',
    color: '#64748B',
    role: 'ТЭС, металлургия и отопление городов',
    extractor: 'coal_mine',
  },
  oil: {
    name: 'Нефть',
    short: 'Oil',
    symbol: 'CH',
    color: '#F59E0B',
    role: 'Топливо, пластик, химпром',
    extractor: 'oil_derrick',
  },
  rare: {
    name: 'Редкоземельные',
    short: 'La',
    symbol: 'La',
    color: '#A855F7',
    role: 'Электроника и Hi-Tech техника',
    extractor: 'rare_mine',
  },
  uranium: {
    name: 'Уран',
    short: 'U',
    symbol: 'U',
    color: '#84CC16',
    role: 'Ядерная энергетика и спецвооружение',
    extractor: 'uranium_mine',
  },
};

export const PHYSICAL_DERIVED_LIST: PhysicalDerivedResourceType[] = [
  'food',
  'steel',
  'fuel',
  'ammo',
  'hitech',
];

export const DERIVED_RESOURCE_LIST: DerivedResourceType[] = [
  'food',
  'steel',
  'fuel',
  'ammo',
  'hitech',
  'credits',
];

export const PHYSICAL_RESOURCE_KEYS: PhysicalResourceKey[] = [
  ...RAW_RESOURCE_LIST,
  ...PHYSICAL_DERIVED_LIST,
];

export const CRITICAL_RESOURCES: ReadonlySet<PhysicalResourceKey> = new Set<PhysicalResourceKey>([
  'food',
  'water',
  'ammo',
  'fuel',
]);

export const WAREHOUSE_BASE_PUBLIC_CAP = 10000;
export const WAREHOUSE_BASE_PRIVATE_CAP = 10000;
export const WAREHOUSE_CAPITAL_BONUS = 2500;
export const WAREHOUSE_BUILDING_CAP = 5000;
export const CITY_LOGISTICS_STORAGE_CAP = 2000;
export const DEPOT_STORAGE_CAP = 3000;

export const TRADABLE_RESOURCE_KEYS: TradableResourceKey[] = [
  ...RAW_RESOURCE_LIST,
  'food',
  'steel',
  'fuel',
  'ammo',
  'hitech',
];

export const DERIVED_RESOURCE_META: Record<
  DerivedResourceType,
  { name: string; short: string; color: string }
> = {
  food: { name: 'Продовольствие', short: 'Еда', color: '#4ADE80' },
  steel: { name: 'Сталь и конструкции', short: 'Сталь', color: '#CBD5E1' },
  fuel: { name: 'Топливо', short: 'Топл', color: '#FB923C' },
  ammo: { name: 'Боеприпасы', short: 'Боепр', color: '#F87171' },
  hitech: { name: 'Электроника Hi-Tech', short: 'HiTech', color: '#C084FC' },
  credits: { name: 'Кредиты', short: 'Кред', color: '#FACC15' },
};

export const RAW_MARKET_PRICES: Record<RawResourceType, number> = {
  iron: 3.6,
  timber: 2.7,
  water: 1.95,
  coal: 3.6,
  oil: 4.8,
  rare: 7.5,
  uranium: 9.6,
};

export const DERIVED_MARKET_PRICES: Record<Exclude<DerivedResourceType, 'credits'>, number> = {
  food: 4.5,
  steel: 6.6,
  fuel: 6.9,
  ammo: 6.0,
  hitech: 11.4,
};

export const ENERGY_TARIFF_PRICE = 3.2;
export const LOGISTICS_TARIFF_PRICE = 0.6;

export const VILLAGE_DEMAND_PER_1K = {
  food: 1.0,
  water: 0.5,
  fuel: 0.35,
  steel: 0.25,
} as const;

export const VILLAGE_TRADE_PRICE_MULT = 1.35;

export function getResourceMarketPrice(
  category: 'raw' | 'derived',
  resource: RawResourceType | DerivedResourceType
): number {
  if (category === 'raw') {
    return RAW_MARKET_PRICES[resource as RawResourceType] ?? 1;
  }
  if (resource === 'credits') return 1;
  return DERIVED_MARKET_PRICES[resource as Exclude<DerivedResourceType, 'credits'>] ?? 1;
}

export const PRICE_MIN_MULT = 0.5;
export const PRICE_MAX_MULT = 2.5;
export const PRICE_MAX_STEP_PCT = 0.07;
export const PRICE_MAX_STEP_ABS = 0.05;
export const PRICE_HISTORY_LIMIT = 16;

function roundPrice(v: number): number {
  return Math.max(0.01, Number(v.toFixed(2)));
}

export function clampResourcePrice(basePrice: number, price: number): number {
  const minP = Math.max(0.01, Number((basePrice * PRICE_MIN_MULT).toFixed(2)));
  const maxP = Math.max(minP, Number((basePrice * PRICE_MAX_MULT).toFixed(2)));
  return roundPrice(Math.min(maxP, Math.max(minP, price)));
}

export function getCityResourceMarketPrice(
  city: Pick<City, 'marketPrices'> | null | undefined,
  category: 'raw' | 'derived',
  resource: RawResourceType | DerivedResourceType
): number {
  if (resource === 'credits') return 1;
  const base = getResourceMarketPrice(category, resource);
  const local = city?.marketPrices?.[resource as PhysicalResourceKey];
  if (local === undefined || !Number.isFinite(local) || local <= 0) {
    return base;
  }
  return clampResourcePrice(base, local);
}

export function getCityPhysicalMarketPrice(
  city: Pick<City, 'marketPrices'> | null | undefined,
  resource: PhysicalResourceKey
): number {
  return getCityResourceMarketPrice(city, getPhysicalResourceCategory(resource), resource);
}

export function ensureCityMarketPrices(city: City): void {
  if (!city.marketPrices) city.marketPrices = {};
  if (!city.marketPriceHistory) city.marketPriceHistory = {};
  if (!city.marketStats) city.marketStats = {};
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const base = getResourceMarketPrice(getPhysicalResourceCategory(key), key);
    const cur = city.marketPrices[key];
    const valid = cur !== undefined && Number.isFinite(cur) && cur > 0
      ? clampResourcePrice(base, cur)
      : base;
    city.marketPrices[key] = valid;
    const hist = city.marketPriceHistory[key];
    if (!Array.isArray(hist) || hist.length === 0) {
      city.marketPriceHistory[key] = [valid];
    }
  }
}

export function computeNextCityResourcePrice(params: {
  resource: PhysicalResourceKey;
  currentPrice: number;
  localProd: number;
  localCons: number;
  localStock: number;
  incomingStock?: number;
  avgCons?: number;
}): {
  nextPrice: number;
  targetPrice: number;
  pressure: 'deficit' | 'surplus' | 'balanced';
} {
  const {
    resource,
    currentPrice,
    localProd,
    localCons,
    localStock,
    incomingStock = 0,
    avgCons = 0,
  } = params;
  const base = getResourceMarketPrice(getPhysicalResourceCategory(resource), resource);
  const current = clampResourcePrice(base, currentPrice > 0 ? currentPrice : base);

  let pressureScore = 0;
  if (localProd > 0.01 || localCons > 0.01 || localStock > 0.01 || incomingStock > 0.01) {
    const demandScale = Math.max(localCons, avgCons, 2);
    const netFlow = localProd - localCons;
    const flowRatio = Math.max(-1.5, Math.min(1.5, netFlow / demandScale));
    const flowPressure = -flowRatio * 0.45;

    const targetBuffer = 8;
    const coverTurns = (localStock + incomingStock * 0.5) / demandScale;
    const stockPressure =
      coverTurns < targetBuffer
        ? ((targetBuffer - coverTurns) / targetBuffer) * 0.75
        : -Math.min(1.3, (coverTurns - targetBuffer) / 20);

    pressureScore = flowPressure + stockPressure;
  }

  const rawTarget = base * Math.exp(pressureScore);
  const targetPrice = clampResourcePrice(base, rawTarget);
  const maxStep = Math.max(current * PRICE_MAX_STEP_PCT, PRICE_MAX_STEP_ABS);
  const step = Math.max(-maxStep, Math.min(maxStep, targetPrice - current));
  const nextPrice = clampResourcePrice(base, current + step);

  const pressure: 'deficit' | 'surplus' | 'balanced' =
    pressureScore > 0.12
      ? 'deficit'
      : pressureScore < -0.12
        ? 'surplus'
        : 'balanced';

  return { nextPrice, targetPrice, pressure };
}

export const ROAD_META: Record<
  RoadTier,
  {
    name: string;
    decayMultiplier: number; // LIS decay factor compared to offroad
    baseDecay: number;
    moveCost: number;
    buildTurns: number;
    cost: ResourceCost;
  }
> = {
  0: {
    name: 'Бездорожье',
    decayMultiplier: 1,
    baseDecay: 10,
    moveCost: 0,
    buildTurns: 0,
    cost: {},
  },
  1: {
    name: 'Грунтовая дорога',
    decayMultiplier: 0.45,
    baseDecay: 12,
    moveCost: 1,
    buildTurns: 1,
    cost: { raw: { timber: 30 }, derived: { credits: 35 } },
  },
  2: {
    name: 'Шоссе',
    decayMultiplier: 0.25,
    baseDecay: 5,
    moveCost: 0.5,
    buildTurns: 2,
    cost: { derived: { steel: 60, fuel: 20, credits: 80 } },
  },
  3: {
    name: 'Железная дорога',
    decayMultiplier: 0.12,
    baseDecay: 2,
    moveCost: 0.5,
    buildTurns: 3,
    cost: { raw: { coal: 20 }, derived: { steel: 115, credits: 140 } },
  },
};

export interface HexBuildingDef {
  name: string;
  short: string;
  category: 'extractor' | 'synth' | 'scavenger' | 'agriculture' | 'logistics' | 'industry' | 'defense';
  description: string;
  depositRequired?: RawResourceType;
  requiresForest?: boolean;
  requiresRuins?: boolean;
  buildTurns: number; // Срок строительства из стали (из дерева ×3)
  cost: ResourceCost; // Стоимость из стали (без железа)
  woodCost: ResourceCost; // Стоимость из дерева (без железа)
  energyNeed: number;
  energyProd?: number;
  lisDemand: number;
  lisGen?: number;
  baseOutput: number;
  techLock?: string;
}

export const HEX_BUILDING_DEFS: Record<HexBuildingType, HexBuildingDef> = {
  iron_mine: {
    name: 'Шахта железа',
    short: 'Fe',
    category: 'extractor',
    description: 'Добывает железную руду (Fe). Эффективность зависит от богатства и сложности жилы.',
    depositRequired: 'iron',
    buildTurns: 2,
    cost: { derived: { steel: 30, credits: 100 } },
    woodCost: { raw: { timber: 120 }, derived: { credits: 100 } },
    energyNeed: 3,
    lisDemand: 10,
    baseOutput: 24,
  },
  sawmill: {
    name: 'Лесопилка',
    short: 'Лес',
    category: 'extractor',
    description: 'Заготавливает древесину в лесных гексах. Лесные массивы вокруг повышают выход.',
    requiresForest: true,
    buildTurns: 1,
    cost: { derived: { steel: 15, credits: 80 } },
    woodCost: { raw: { timber: 50 }, derived: { credits: 80 } },
    energyNeed: 1,
    lisDemand: 8,
    baseOutput: 24,
  },
  water_pump: {
    name: 'Водокачка',
    short: 'H2O',
    category: 'extractor',
    description: 'Добывает воду (H₂O) в общий склад из подземных жил, рек по краю гекса или морей.',
    depositRequired: 'water',
    buildTurns: 2,
    cost: { derived: { steel: 25, credits: 90 } },
    woodCost: { raw: { timber: 100 }, derived: { credits: 90 } },
    energyNeed: 2,
    lisDemand: 7,
    baseOutput: 32,
  },
  glacier_water_pump: {
    name: 'Ледниковая водокачка',
    short: 'Лед',
    category: 'extractor',
    description: 'Растапливает полярный лёд и качает воду (H₂O) в общий склад. Строится только на ледниках.',
    buildTurns: 2,
    cost: { derived: { steel: 25, credits: 90 } },
    woodCost: { raw: { timber: 100 }, derived: { credits: 90 } },
    energyNeed: 2,
    lisDemand: 7,
    baseOutput: 32,
  },
  wind_catcher: {
    name: 'Ветроуловитель',
    short: 'Ветр',
    category: 'extractor',
    description: 'Конденсирует влагу из атмосферы и добывает воду (H₂O) в любом гексе. Дешевле водокачки, но уступает ей в эффективности.',
    buildTurns: 2,
    cost: { derived: { steel: 35, credits: 120 } },
    woodCost: { raw: { timber: 130 }, derived: { credits: 120 } },
    energyNeed: 2,
    lisDemand: 8,
    baseOutput: 16,
  },
  coal_mine: {
    name: 'Угольная шахта',
    short: 'C',
    category: 'extractor',
    description: 'Добывает уголь (C) для ТЭС, металлургии и отопления городов.',
    depositRequired: 'coal',
    buildTurns: 2,
    cost: { derived: { steel: 30, credits: 100 } },
    woodCost: { raw: { timber: 120 }, derived: { credits: 100 } },
    energyNeed: 2,
    lisDemand: 10,
    baseOutput: 24,
  },
  oil_derrick: {
    name: 'Нефтяная вышка',
    short: 'CH',
    category: 'extractor',
    description: 'Качает сырую нефть (CH) для НПЗ, топлива и химической отрасли.',
    depositRequired: 'oil',
    buildTurns: 3,
    cost: { derived: { steel: 50, credits: 140 } },
    woodCost: { raw: { timber: 190 }, derived: { credits: 140 } },
    energyNeed: 4,
    lisDemand: 12,
    baseOutput: 24,
  },
  rare_mine: {
    name: 'Карьер редкозёмов',
    short: 'La',
    category: 'extractor',
    description: 'Добывает редкоземельные элементы (La) для Hi-Tech электроники.',
    depositRequired: 'rare',
    buildTurns: 3,
    cost: { derived: { steel: 90, credits: 180 } },
    woodCost: { raw: { timber: 350 }, derived: { credits: 180 } },
    energyNeed: 5,
    lisDemand: 10,
    baseOutput: 16,
  },
  uranium_mine: {
    name: 'Урановый рудник',
    short: 'U',
    category: 'extractor',
    description: 'Добывает уран (U) для АЭС и ядерного вооружения.',
    depositRequired: 'uranium',
    buildTurns: 3,
    cost: { derived: { steel: 115, credits: 240 } },
    woodCost: { raw: { timber: 440 }, derived: { credits: 240 } },
    energyNeed: 6,
    lisDemand: 9,
    baseOutput: 12,
  },
  deep_extractor: {
    name: 'Глубинный экстрактор',
    short: '∞',
    category: 'synth',
    description:
      'Неисчерпаемый источник выбранного сырья (глубинный бур / синтез). Низкая отдача, огромный расход энергии и цена.',
    buildTurns: 6,
    cost: { derived: { steel: 550, hitech: 200, credits: 1500 } },
    woodCost: { raw: { timber: 2200 }, derived: { hitech: 200, credits: 1500 } },
    energyNeed: 16,
    lisDemand: 14,
    baseOutput: 20,
    techLock: 'deep_extraction',
  },
  recycler: {
    name: 'Утилизаторы',
    short: 'Утл',
    category: 'scavenger',
    description:
      'Разбирает древние руины (под городом или на карте), добывая кредиты, сталь, топливо, немного редкозёмов и капли воды, еды и Hi-Tech.',
    requiresRuins: true,
    buildTurns: 1,
    cost: { derived: { steel: 25, credits: 80 } },
    woodCost: { raw: { timber: 90 }, derived: { credits: 80 } },
    energyNeed: 1,
    lisDemand: 6,
    baseOutput: 30,
  },
  farm: {
    name: 'Агроферма',
    short: 'Фер',
    category: 'agriculture',
    description: 'Строится на плодородной земле. Река по краю гекса даёт бесплатный полив без расхода H₂O.',
    buildTurns: 1,
    cost: { derived: { steel: 25, credits: 80 } },
    woodCost: { raw: { timber: 90 }, derived: { credits: 80 } },
    energyNeed: 1,
    lisDemand: 7,
    baseOutput: 32,
  },
  truck_station: {
    name: 'Автобаза',
    short: 'Лог',
    category: 'logistics',
    description: 'Генерирует +80 пропускной способности логистики в дорожную сеть. Расходует топливо.',
    buildTurns: 2,
    cost: { derived: { steel: 65, credits: 120 } },
    woodCost: { raw: { timber: 240 }, derived: { credits: 120 } },
    energyNeed: 2,
    lisDemand: 0,
    lisGen: 80,
    baseOutput: 80,
  },
  depot: {
    name: 'Склад снабжения',
    short: 'Скл',
    category: 'logistics',
    description: 'Узел снабжения войск (+4 гекса), +30 Лог. и +3 000/рес. к гос. вместимости складов города.',
    buildTurns: 1,
    cost: { derived: { steel: 40, credits: 100 } },
    woodCost: { raw: { timber: 150 }, derived: { credits: 100 } },
    energyNeed: 1,
    lisDemand: 0,
    lisGen: 30,
    baseOutput: 30,
  },
  wood_power: {
    name: 'Дровяная ТЭС',
    short: 'ДТЭ',
    category: 'industry',
    description: 'Сжигает 16 Древесины и 4 Воды в ход, вырабатывая +8 Энергии.',
    buildTurns: 2,
    cost: { derived: { steel: 45, credits: 90 } },
    woodCost: { raw: { timber: 170 }, derived: { credits: 90 } },
    energyNeed: 0,
    energyProd: 8,
    lisDemand: 6,
    baseOutput: 8,
  },
  coal_power: {
    name: 'Угольная ТЭС',
    short: 'ТЭС',
    category: 'industry',
    description: 'Сжигает 12 Угля и 4 Воды в ход, вырабатывая +14 Энергии.',
    buildTurns: 2,
    cost: { derived: { steel: 75, credits: 140 } },
    woodCost: { raw: { timber: 280 }, derived: { credits: 140 } },
    energyNeed: 0,
    energyProd: 14,
    lisDemand: 8,
    baseOutput: 14,
  },
  nuclear_plant: {
    name: 'Атомная станция',
    short: 'АЭС',
    category: 'industry',
    description: 'Потребляет 8 Урана и 16 Воды в ход, давая +38 Энергии.',
    buildTurns: 3,
    cost: { derived: { steel: 185, hitech: 50, credits: 320 } },
    woodCost: { raw: { timber: 700 }, derived: { hitech: 50, credits: 320 } },
    energyNeed: 0,
    energyProd: 38,
    lisDemand: 10,
    baseOutput: 38,
  },
  solar_panel: {
    name: 'Солнечные панели',
    short: 'СЭС',
    category: 'industry',
    description: 'Дорогая высокотехнологичная электростанция: требует Hi-Tech и даёт +6 Энергии каждый ход без топлива — неисчерпаемый источник.',
    buildTurns: 3,
    cost: { derived: { steel: 120, hitech: 45, credits: 260 } },
    woodCost: { raw: { timber: 460 }, derived: { hitech: 45, credits: 260 } },
    energyNeed: 0,
    energyProd: SOLAR_PANEL_ENERGY,
    lisDemand: 5,
    baseOutput: SOLAR_PANEL_ENERGY,
  },
  steel_mill: {
    name: 'Сталелитейный завод',
    short: 'Стл',
    category: 'industry',
    description: 'Перерабатывает 16 Железа + 8 Угля → 24 Сталь/конструкции.',
    buildTurns: 2,
    cost: { derived: { steel: 50, credits: 160 } },
    woodCost: { raw: { timber: 190 }, derived: { credits: 160 } },
    energyNeed: 4,
    lisDemand: 10,
    baseOutput: 24,
  },
  refinery: {
    name: 'НПЗ',
    short: 'НПЗ',
    category: 'industry',
    description: 'Перерабатывает 16 Нефти + 4 Воды → 24 Топлива.',
    buildTurns: 3,
    cost: { derived: { steel: 90, credits: 180 } },
    woodCost: { raw: { timber: 340 }, derived: { credits: 180 } },
    energyNeed: 4,
    lisDemand: 10,
    baseOutput: 24,
  },
  biofuel_plant: {
    name: 'Биотопливный завод',
    short: 'Био',
    category: 'industry',
    description:
      'Перерабатывает 36 Еды → 12 Топлива. Альтернатива нефти и НПЗ: высокий расход еды при скромной отдаче.',
    buildTurns: 2,
    cost: { derived: { steel: 55, credits: 130 } },
    woodCost: { raw: { timber: 200 }, derived: { credits: 130 } },
    energyNeed: 4,
    lisDemand: 10,
    baseOutput: 12,
  },
  ammo_plant: {
    name: 'Оружейный завод',
    short: 'БП',
    category: 'industry',
    description: 'Перерабатывает 8 Стали + Энергию → 12 Боеприпасов в ход для снабжения армии.',
    buildTurns: 2,
    cost: { derived: { steel: 55, credits: 150 } },
    woodCost: { raw: { timber: 210 }, derived: { credits: 150 } },
    energyNeed: 3,
    lisDemand: 10,
    baseOutput: 12,
  },
  outpost: {
    name: 'Пограничный форпост',
    short: 'Фрп',
    category: 'defense',
    description: 'Закрепляет территорию вокруг себя и даёт +25% к защите гекса.',
    buildTurns: 1,
    cost: { derived: { steel: 35, credits: 110 } },
    woodCost: { raw: { timber: 130 }, derived: { credits: 110 } },
    energyNeed: 0,
    lisDemand: 3,
    baseOutput: 1,
  },
};

export interface CityBuildingDef {
  name: string;
  description: string;
  buildTurns: number;
  cost: ResourceCost;
  woodCost: ResourceCost;
  energyNeed: number;
  energyProd?: number;
}

export const CITY_BUILDING_DEFS: Record<CityBuildingType, CityBuildingDef> = {
  housing: {
    name: 'Жилой массив',
    description: '+50 000 к лимиту населения региона.',
    buildTurns: 2,
    cost: { derived: { steel: 220, credits: 625 } },
    woodCost: { raw: { timber: 875 }, derived: { credits: 625 } },
    energyNeed: 6,
  },
  hospital: {
    name: 'Госпиталь',
    description: 'Повышает Здравоохранение региона, снижает смертность и поднимает УЖ.',
    buildTurns: 2,
    cost: { derived: { steel: 40, credits: 120 } },
    woodCost: { raw: { timber: 160 }, derived: { credits: 120 } },
    energyNeed: 2,
  },
  security_hq: {
    name: 'Гарнизон порядка',
    description: 'Повышает Безопасность региона, УЖ и доверие частного бизнеса.',
    buildTurns: 1,
    cost: { derived: { steel: 40, credits: 110 } },
    woodCost: { raw: { timber: 150 }, derived: { credits: 110 } },
    energyNeed: 1,
  },
  entertainment_hub: {
    name: 'Культурный центр',
    description: 'Повышает Развлечение жителей, УЖ и привлекательность города для мигрантов.',
    buildTurns: 1,
    cost: { derived: { steel: 30, credits: 100 } },
    woodCost: { raw: { timber: 120 }, derived: { credits: 100 } },
    energyNeed: 2,
  },
  city_logistics: {
    name: 'Логистический терминал',
    description: '+65 к пропускной способности городских магистралей и +2 000/рес. к гос. складу.',
    buildTurns: 2,
    cost: { derived: { steel: 65, credits: 120 } },
    woodCost: { raw: { timber: 240 }, derived: { credits: 120 } },
    energyNeed: 2,
  },
  warehouse: {
    name: 'Гос. складской комплекс',
    description: '+5 000/рес. к вместимости государственного склада города.',
    buildTurns: 1,
    cost: { derived: { steel: 30, credits: 85 } },
    woodCost: { raw: { timber: 110 }, derived: { credits: 85 } },
    energyNeed: 1,
  },
  hitech_fab: {
    name: 'Завод электроники',
    description: 'Перерабатывает 12 Редкозем. + 8 Нефти + Энергию → 16 Hi-Tech.',
    buildTurns: 2,
    cost: { derived: { steel: 95, credits: 200 } },
    woodCost: { raw: { timber: 360 }, derived: { credits: 200 } },
    energyNeed: 5,
  },
  power_grid: {
    name: 'Древний генератор',
    description: 'Статично вырабатывает от 8 до 20 Энергии в ход (выпуск случайно меняется каждый ход). Без топлива. Древняя технология: нельзя строить или улучшать.',
    buildTurns: 1,
    cost: { derived: { steel: 35, credits: 120 } },
    woodCost: { raw: { timber: 140 }, derived: { credits: 120 } },
    energyNeed: 0,
    energyProd: 14,
  },
};

export interface UnitDef {
  name: string;
  short: string;
  mv: number;
  atk: number;
  def: number;
  range: number;
  popCost: number;
  fuelUpkeep: number;
  cost: ResourceCost;
  description: string;
}

export const UNIT_DEFS: Record<UnitType, UnitDef> = {
  inf: {
    name: 'Пехота',
    short: 'П',
    mv: 2,
    atk: 3,
    def: 3,
    range: 1,
    popCost: 500,
    fuelUpkeep: 0,
    cost: { derived: { steel: 70, credits: 70 } },
    description: 'Универсальная пехота для захвата городов и удержания позиций (500 чел.).',
  },
  tank: {
    name: 'Танковая бригада',
    short: 'Т',
    mv: 4,
    atk: 6,
    def: 4,
    range: 1,
    popCost: 300,
    fuelUpkeep: 2,
    cost: { derived: { steel: 140, fuel: 40, credits: 140 } },
    description: 'Быстрый ударный кулак. Не проходит через высокие горы (300 чел.).',
  },
  art: {
    name: 'Артиллерия',
    short: 'А',
    mv: 2,
    atk: 5,
    def: 1,
    range: 2,
    popCost: 300,
    fuelUpkeep: 1,
    cost: { derived: { steel: 120, fuel: 25, credits: 120 } },
    description: 'Дальнобойный обстрел на дистанции 2 гексов без ответного огня (300 чел.).',
  },
  recon: {
    name: 'Развед-багги',
    short: 'Р',
    mv: 5,
    atk: 2,
    def: 2,
    range: 1,
    popCost: 200,
    fuelUpkeep: 1,
    cost: { derived: { steel: 65, fuel: 20, credits: 90 } },
    description: 'Лёгкая разведтехника с дальним обзором и высокой скоростью (40 машин).',
  },
};

export const PRIVATE_POOL_BUILD_COST: Record<HexBuildingType, number> = {
  iron_mine: 220,
  sawmill: 160,
  water_pump: 180,
  glacier_water_pump: 180,
  wind_catcher: 240,
  coal_mine: 220,
  oil_derrick: 300,
  rare_mine: 380,
  uranium_mine: 480,
  deep_extractor: 1600,
  recycler: 180,
  farm: 160,
  truck_station: 260,
  depot: 180,
  wood_power: 200,
  coal_power: 280,
  nuclear_plant: 640,
  solar_panel: 520,
  steel_mill: 320,
  refinery: 380,
  biofuel_plant: 280,
  ammo_plant: 300,
  outpost: 180,
};

export const PRIVATE_POOL_CITY_COST: Record<CityBuildingType, number> = {
  housing: 200,
  hospital: 240,
  security_hq: 220,
  entertainment_hub: 200,
  city_logistics: 280,
  warehouse: 210,
  hitech_fab: 460,
  power_grid: 260,
};

export function makeEmptyStockpile(): FactionStockpile {
  return {
    raw: {
      iron: 0,
      timber: 0,
      water: 0,
      coal: 0,
      oil: 0,
      rare: 0,
      uranium: 0,
    },
    derived: {
      food: 0,
      fuel: 0,
      steel: 0,
      hitech: 0,
      ammo: 0,
      credits: 0,
    },
  };
}

export function cloneStockpile(s?: Partial<FactionStockpile>): FactionStockpile {
  const base = makeEmptyStockpile();
  if (s?.raw) {
    for (const r of RAW_RESOURCE_LIST) {
      base.raw[r] = Number(s.raw[r] ?? 0);
    }
  }
  if (s?.derived) {
    for (const d of DERIVED_RESOURCE_LIST) {
      base.derived[d] = Number(s.derived[d] ?? 0);
    }
  }
  return base;
}

export function isRawResourceKey(r: string): r is RawResourceType {
  return (RAW_RESOURCE_LIST as readonly string[]).includes(r);
}

export function getPhysicalResourceCategory(r: PhysicalResourceKey): 'raw' | 'derived' {
  return isRawResourceKey(r) ? 'raw' : 'derived';
}

export function getPhysicalResourceName(r: PhysicalResourceKey): string {
  if (isRawResourceKey(r)) return RAW_RESOURCE_META[r].name;
  return DERIVED_RESOURCE_META[r].name;
}

export function getPhysicalResourceShort(r: PhysicalResourceKey): string {
  if (isRawResourceKey(r)) return RAW_RESOURCE_META[r].short;
  return DERIVED_RESOURCE_META[r].short;
}

export function getStockpilePhysicalValue(
  sp: Pick<FactionStockpile, 'raw' | 'derived'>,
  r: PhysicalResourceKey
): number {
  return isRawResourceKey(r) ? sp.raw[r] ?? 0 : sp.derived[r] ?? 0;
}

export function addStockpilePhysicalValue(
  sp: FactionStockpile,
  r: PhysicalResourceKey,
  delta: number
): void {
  if (isRawResourceKey(r)) {
    sp.raw[r] = Math.max(0, Number(((sp.raw[r] ?? 0) + delta).toFixed(2)));
  } else {
    sp.derived[r] = Math.max(0, Number(((sp.derived[r] ?? 0) + delta).toFixed(2)));
  }
}

export function getStockpilePhysicalTotal(sp?: Pick<FactionStockpile, 'raw' | 'derived'>): number {
  if (!sp) return 0;
  let total = 0;
  for (const r of RAW_RESOURCE_LIST) total += Math.max(0, sp.raw[r] ?? 0);
  for (const d of PHYSICAL_DERIVED_LIST) total += Math.max(0, sp.derived[d] ?? 0);
  return Math.round(total);
}

export function getStockpileMaxPhysicalEntry(
  sp?: Pick<FactionStockpile, 'raw' | 'derived'>
): { resource: PhysicalResourceKey; amount: number } {
  let maxRes: PhysicalResourceKey = 'food';
  let maxAmt = 0;
  if (!sp) return { resource: maxRes, amount: 0 };
  for (const r of RAW_RESOURCE_LIST) {
    const v = Math.max(0, sp.raw[r] ?? 0);
    if (v > maxAmt) {
      maxAmt = v;
      maxRes = r;
    }
  }
  for (const d of PHYSICAL_DERIVED_LIST) {
    const v = Math.max(0, sp.derived[d] ?? 0);
    if (v > maxAmt) {
      maxAmt = v;
      maxRes = d;
    }
  }
  return { resource: maxRes, amount: Math.round(maxAmt) };
}

export function isRawResourceBuilding(type: HexBuildingType): boolean {
  const category = HEX_BUILDING_DEFS[type].category;
  return category === 'extractor' || category === 'synth';
}

export function getHexBuildingWorkerMult(level: HexBuildingLevel): number {
  return HEX_LEVEL_OUTPUT_MULT[level] / Math.pow(UPGRADE_WORKFORCE_EFFICIENCY, level - 1);
}

export function getHexBuildingWorkers(type: HexBuildingType, level: HexBuildingLevel): number {
  const rawMult = isRawResourceBuilding(type) ? RAW_RESOURCE_BUILDING_WORKER_MULT : 1;
  return Math.round(BASE_HEX_BUILDING_WORKERS * rawMult * getHexBuildingWorkerMult(level));
}

export function getHexBuildingRate(b: HexBuilding): number {
  if (b.paused) return 0;
  const pct = b.productionPct ?? 100;
  return Math.max(0, Math.min(1, pct / 100));
}

export function getCityBuildingRate(city: City, type: CityBuildingType): number {
  const pct = city.buildingRates?.[type] ?? 100;
  return Math.max(0, Math.min(1, pct / 100));
}

export function getHexLevelOutputMult(level: HexBuildingLevel): number {
  return HEX_LEVEL_OUTPUT_MULT[level];
}

export function multiplyResourceCost(cost: ResourceCost, mult: number): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (v) raw[k as RawResourceType] = Math.round(v * mult);
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (v) derived[k as DerivedResourceType] = Math.round(v * mult);
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export function addResourceCosts(a: ResourceCost, b: ResourceCost): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  for (const src of [a.raw, b.raw]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      if (!v) continue;
      const key = k as RawResourceType;
      raw[key] = (raw[key] ?? 0) + v;
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  for (const src of [a.derived, b.derived]) {
    if (!src) continue;
    for (const [k, v] of Object.entries(src)) {
      if (!v) continue;
      const key = k as DerivedResourceType;
      derived[key] = (derived[key] ?? 0) + v;
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export const BUILDING_COST_MULT = 2;

export function getMaterialBuildSpec(
  def: { buildTurns: number; cost: ResourceCost; woodCost: ResourceCost },
  material: BuildMaterial
): { cost: ResourceCost; buildTurns: number } {
  const baseCost = material === 'timber' ? def.woodCost : def.cost;
  return {
    cost: multiplyResourceCost(baseCost, BUILDING_COST_MULT),
    buildTurns: material === 'timber' ? def.buildTurns * 3 : def.buildTurns,
  };
}

export function getHexUpgradeCost(
  type: HexBuildingType,
  currentLevel: HexBuildingLevel,
  material: BuildMaterial = 'steel'
): ResourceCost | null {
  if (currentLevel >= MAX_HEX_LEVEL) return null;
  const targetLevel = (currentLevel + 1) as HexUpgradeLevel;
  const spec = getMaterialBuildSpec(HEX_BUILDING_DEFS[type], material);
  return multiplyResourceCost(spec.cost, HEX_UPGRADE_COST_MULT[targetLevel]);
}

export function getRoadBuildSpec(
  tier: RoadTier,
  material: BuildMaterial = 'steel'
): { cost: ResourceCost; buildTurns: number; material: BuildMaterial } {
  if (tier === 1) {
    return material === 'timber'
      ? { cost: { raw: { timber: 30 }, derived: { credits: 35 } }, buildTurns: 1, material: 'timber' }
      : { cost: { derived: { steel: 15, credits: 35 } }, buildTurns: 1, material: 'steel' };
  }
  return { cost: ROAD_META[tier].cost, buildTurns: ROAD_META[tier].buildTurns, material: 'steel' };
}

export function getHexUpgradeTurns(
  targetLevel: HexUpgradeLevel,
  material: BuildMaterial = 'steel'
): number {
  const base = HEX_UPGRADE_TURNS[targetLevel];
  return material === 'timber' ? base * 3 : base;
}

export function getHalfResourceCost(cost: ResourceCost): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (v && v > 0) {
        raw[k as RawResourceType] = Number((v * 0.5).toFixed(1));
      }
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (v && v > 0) {
        derived[k as DerivedResourceType] = Number((v * 0.5).toFixed(1));
      }
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export function getHexBuildingInvestedCost(b: HexBuilding): ResourceCost {
  if (b.investedCost) return b.investedCost;
  return multiplyResourceCost(
    HEX_BUILDING_DEFS[b.type].cost,
    BUILDING_COST_MULT * CUMULATIVE_HEX_LEVEL_MULT[b.level]
  );
}

export function getCityBuildingDemolishRefund(
  city: City,
  type: CityBuildingType,
  offset = 0
): ResourceCost {
  const arr = city.buildingCosts?.[type];
  const idx = arr ? arr.length - 1 - offset : -1;
  const base =
    idx >= 0 && arr
      ? arr[idx]
      : multiplyResourceCost(CITY_BUILDING_DEFS[type].cost, BUILDING_COST_MULT);
  return getHalfResourceCost(base);
}

// ============================================================
// Combat, Organization, Design, Recon, Supply & HQ Constants
// ============================================================

export interface ChassisOrgSpec {
  kind: 'personnel' | 'vehicle';
  fullSize: number;
  step: number;
  minFormSize: number;
  crewPerVehicle: number;
  cargoPerVehicle: number;
  softness: number;
  softDef: number;
  hardDef: number;
  recon: number;
  concealment: number;
  mv: number;
  range: number;
  foodPerTurn: number;
  fuelPerMove: number;
  ammoPerAttack: number;
  supplyCapacity: number;
  baseStepCost: ResourceCost;
}

export const UNIT_CHASSIS_LIST: UnitType[] = ['inf', 'tank', 'art', 'recon'];

export const UNIT_CHASSIS_ORG: Record<UnitType, ChassisOrgSpec> = {
  inf: {
    kind: 'personnel',
    fullSize: 500,
    step: 100,
    minFormSize: 300,
    crewPerVehicle: 0,
    cargoPerVehicle: 0,
    softness: 1.0,
    softDef: 4,
    hardDef: 3,
    recon: 1,
    concealment: 3,
    mv: 2,
    range: 1,
    foodPerTurn: 2,
    fuelPerMove: 0,
    ammoPerAttack: 4,
    supplyCapacity: 8,
    baseStepCost: { derived: { steel: 14, credits: 14 } },
  },
  tank: {
    kind: 'vehicle',
    fullSize: 50,
    step: 10,
    minFormSize: 30,
    crewPerVehicle: 6,
    cargoPerVehicle: 0,
    softness: 0.15,
    softDef: 3,
    hardDef: 5,
    recon: 1,
    concealment: 1,
    mv: 4,
    range: 1,
    foodPerTurn: 2,
    fuelPerMove: 3,
    ammoPerAttack: 6,
    supplyCapacity: 18,
    baseStepCost: { derived: { steel: 28, fuel: 8, credits: 28 } },
  },
  art: {
    kind: 'vehicle',
    fullSize: 50,
    step: 10,
    minFormSize: 30,
    crewPerVehicle: 6,
    cargoPerVehicle: 0,
    softness: 0.9,
    softDef: 1,
    hardDef: 1,
    recon: 0,
    concealment: 1,
    mv: 2,
    range: 2,
    foodPerTurn: 2,
    fuelPerMove: 2,
    ammoPerAttack: 8,
    supplyCapacity: 16,
    baseStepCost: { derived: { steel: 24, fuel: 5, credits: 24 } },
  },
  recon: {
    kind: 'vehicle',
    fullSize: 40,
    step: 10,
    minFormSize: 20,
    crewPerVehicle: 5,
    cargoPerVehicle: 0,
    softness: 0.8,
    softDef: 2,
    hardDef: 2,
    recon: 5,
    concealment: 2,
    mv: 5,
    range: 1,
    foodPerTurn: 1,
    fuelPerMove: 2,
    ammoPerAttack: 3,
    supplyCapacity: 14,
    baseStepCost: { derived: { steel: 16, fuel: 5, credits: 22 } },
  },
};

export interface VehicleWeaponSpec {
  tier: number;
  name: string;
  softAtk: number;
  hardAtk: number;
  penetration: number;
  extraCost: ResourceCost;
}

export const VEHICLE_WEAPON_TIERS: VehicleWeaponSpec[] = [
  { tier: 1, name: 'Автопушка 30 мм', softAtk: 4, hardAtk: 2, penetration: 15, extraCost: {} },
  {
    tier: 2,
    name: 'Средняя пушка 75 мм',
    softAtk: 5,
    hardAtk: 4,
    penetration: 30,
    extraCost: { derived: { steel: 4, credits: 8 } },
  },
  {
    tier: 3,
    name: 'Тяжёлое орудие 105 мм',
    softAtk: 6,
    hardAtk: 6,
    penetration: 55,
    extraCost: { derived: { steel: 8, hitech: 3, credits: 16 } },
  },
  {
    tier: 4,
    name: 'Гладкоствол 125 мм',
    softAtk: 7,
    hardAtk: 8,
    penetration: 85,
    extraCost: { derived: { steel: 13, hitech: 7, credits: 26 } },
  },
  {
    tier: 5,
    name: 'Рельсотрон / плазма',
    softAtk: 9,
    hardAtk: 11,
    penetration: 130,
    extraCost: { derived: { steel: 18, hitech: 14, credits: 40 } },
  },
];

export interface VehicleArmorSpec {
  tier: number;
  name: string;
  armor: number;
  hardDefBonus: number;
  softDefBonus: number;
  extraCost: ResourceCost;
}

export const VEHICLE_ARMOR_TIERS: VehicleArmorSpec[] = [
  { tier: 1, name: 'Лёгкая броня (10 мм)', armor: 10, hardDefBonus: 0, softDefBonus: 0, extraCost: {} },
  {
    tier: 2,
    name: 'Стальная броня (25 мм)',
    armor: 25,
    hardDefBonus: 1,
    softDefBonus: 0,
    extraCost: { derived: { steel: 5, credits: 6 } },
  },
  {
    tier: 3,
    name: 'Усиленная броня (50 мм)',
    armor: 50,
    hardDefBonus: 2,
    softDefBonus: 1,
    extraCost: { derived: { steel: 10, credits: 14 } },
  },
  {
    tier: 4,
    name: 'Композитная броня (90 мм)',
    armor: 90,
    hardDefBonus: 3,
    softDefBonus: 1,
    extraCost: { derived: { steel: 15, hitech: 5, credits: 24 } },
  },
  {
    tier: 5,
    name: 'Титано-керамика (140 мм)',
    armor: 140,
    hardDefBonus: 4,
    softDefBonus: 2,
    extraCost: { derived: { steel: 22, hitech: 10, credits: 36 } },
  },
];

export interface VehicleMobilitySpec {
  tier: number;
  name: string;
  mvBonus: number;
  fuelBonus: number;
  extraCost: ResourceCost;
}

export const VEHICLE_MOBILITY_TIERS: VehicleMobilitySpec[] = [
  { tier: 1, name: 'Базовый привод', mvBonus: 0, fuelBonus: 0, extraCost: {} },
  {
    tier: 2,
    name: 'Форсированный дизель',
    mvBonus: 1,
    fuelBonus: 1,
    extraCost: { derived: { fuel: 3, steel: 3, credits: 10 } },
  },
  {
    tier: 3,
    name: 'Газотурбинный ход',
    mvBonus: 2,
    fuelBonus: 2,
    extraCost: { derived: { fuel: 6, hitech: 5, credits: 20 } },
  },
];

export interface InfantryWeaponSpec {
  tier: number;
  name: string;
  softAtk: number;
  hardAtk: number;
  penetration: number;
  extraCost: ResourceCost;
}

export const INFANTRY_WEAPON_TIERS: InfantryWeaponSpec[] = [
  {
    tier: 0,
    name: 'Лёгкое стрелковое (ополчение)',
    softAtk: 3,
    hardAtk: 1,
    penetration: 5,
    extraCost: { derived: { steel: -2, credits: -4 } },
  },
  { tier: 1, name: 'Стандартное стрелковое', softAtk: 4, hardAtk: 1, penetration: 10, extraCost: {} },
  {
    tier: 2,
    name: 'Усиленное (пулемёты + РПГ)',
    softAtk: 6,
    hardAtk: 3,
    penetration: 25,
    extraCost: { derived: { steel: 3, credits: 8 } },
  },
  {
    tier: 3,
    name: 'Тяжёлое пехотное (АГС + ПТУР)',
    softAtk: 7,
    hardAtk: 6,
    penetration: 55,
    extraCost: { derived: { steel: 6, hitech: 4, credits: 16 } },
  },
  {
    tier: 4,
    name: 'Гаусс / плазменное пехотное',
    softAtk: 9,
    hardAtk: 8,
    penetration: 85,
    extraCost: { derived: { steel: 9, hitech: 9, credits: 26 } },
  },
];

export interface InfantryArmorSpec {
  tier: number;
  name: string;
  softArmor: number;
  softDefBonus: number;
  armor: number;
  softnessDelta: number;
  extraCost: ResourceCost;
}

export const INFANTRY_ARMOR_TIERS: InfantryArmorSpec[] = [
  { tier: 0, name: 'Без брони', softArmor: 0, softDefBonus: 0, armor: 0, softnessDelta: 0, extraCost: {} },
  {
    tier: 1,
    name: 'Каска и кираса',
    softArmor: 0.1,
    softDefBonus: 1,
    armor: 0,
    softnessDelta: 0,
    extraCost: { derived: { steel: 2, credits: 4 } },
  },
  {
    tier: 2,
    name: 'Бронежилет',
    softArmor: 0.2,
    softDefBonus: 2,
    armor: 0,
    softnessDelta: 0,
    extraCost: { derived: { steel: 4, credits: 8 } },
  },
  {
    tier: 3,
    name: 'Тяжёлый штурмовой комплект',
    softArmor: 0.3,
    softDefBonus: 4,
    armor: 5,
    softnessDelta: -0.05,
    extraCost: { derived: { steel: 7, hitech: 3, credits: 15 } },
  },
  {
    tier: 4,
    name: 'Экзоскелет / силовая броня',
    softArmor: 0.4,
    softDefBonus: 6,
    armor: 15,
    softnessDelta: -0.15,
    extraCost: { derived: { steel: 10, hitech: 8, credits: 24 } },
  },
];

export const STAGES_AT_FULL_AP = 4.5;
export const STAGE_LOSS_DEF = 0.1;
export const STAGE_LOSS_ATK = 0.07;
export const BREAK_REF_STAGES = 4;
export const BREAKTHROUGH_PENALTY = 0.35;

export const WOUNDED_RANGE: readonly [number, number] = [0.15, 0.35];
export const REPAIR_RANGE: readonly [number, number] = [0.25, 0.55];
export const CREW_SURVIVAL_RANGE: readonly [number, number] = [0.35, 0.65];

export const RESERVE_FOOD_MULT = 1.0;
export const RESERVE_MAX_POP_RATIO = 0.25;

export const HQ_LIMIT = 6;
export const HQ_MAX_ATTACHED = 6;
export const HQ_SURCHARGE: ResourceCost = { derived: { hitech: 15, credits: 120 } };

export const MORALE_CFG = {
  start: 60,
  max: 100,
  baseAtkDrop: 3,
  baseDefDrop: 2,
  lossScale: 25,
  failedAssaultPenalty: 3,
  routPenalty: 10,
  organizedWithdrawPenalty: 5,
  hqLossPenalty: 15,
  restSupply: 3,
  restCity: 6,
  hqAura: 5,
  emptyBufferPenalty: 2,
  recruitStepPenalty: 3,
  hungryReservePenalty: 5,
};

export const READINESS_CFG = {
  start: 50,
  max: 100,
  baseAtkDrop: 8,
  baseDefDrop: 4,
  lossScale: 20,
  failedAssaultPenalty: 5,
  routPenalty: 10,
  organizedWithdrawPenalty: 5,
  moveDropPerMv: 1.5,
  moveFloor: 10,
  disembarkPenalty: 10,
  restSupply: 5,
  restCity: 10,
  emptyBufferPenalty: 3,
  recruitStepPenalty: 3,
  refitPenalty: 15,
};

export const RECON_RADIUS: Record<UnitType, number> = {
  recon: 3,
  inf: 1,
  tank: 1,
  art: 0,
};

export const TERRAIN_CONCEAL_MULT: Record<TerrainType, number> = {
  0: 0.7,
  1: 0.85,
  2: 1.45,
  3: 1.25,
  4: 1.4,
  5: 0.75,
  6: 1.3,
  7: 0.9,
};

export const TERRAIN_ENTRENCH_BASE: Record<TerrainType, number> = {
  0: 0,
  1: 2,
  2: 4,
  3: 3,
  4: 2,
  5: 1,
  6: 2,
  7: 1,
};

export const CHASSIS_ENTRENCH_MULT: Record<UnitType, number> = {
  inf: 1.0,
  art: 0.5,
  tank: 0.25,
  recon: 0.25,
};

