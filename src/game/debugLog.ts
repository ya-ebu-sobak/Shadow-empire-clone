import {
  PHYSICAL_RESOURCE_KEYS,
  getPhysicalResourceName,
  getStockpilePhysicalValue,
} from './constants';
import type {
  City,
  DebugActionEvent,
  DebugAnomaly,
  DebugCitySummary,
  DebugEconomyLog,
  DebugResourceSnapshot,
  DebugStageDrift,
  DebugTurnLogEntry,
  EconomyBreakdown,
  GameState,
  MoneyFlowLine,
  MoneyFlowStage,
  PhysicalResourceKey,
  WalletAudit,
  WalletId,
} from './types';

export const MAX_DEBUG_TURN_ENTRIES = 200;
export const MAX_DEBUG_ACTION_EVENTS = 500;

export const WALLET_LABELS: Record<WalletId, string> = {
  treasury: 'Казна',
  citizens: 'Граждане',
  privatePool: 'Частный пул',
  external: 'Внешний мир',
};

export const STAGE_LABELS: Record<MoneyFlowStage, string> = {
  prep: 'Караваны и снабжение',
  construction: 'Стройки и сносы',
  economy: 'Основная экономика',
  overflow: 'Переполнение складов',
  private_ai: 'Частные инвестиции',
  auto_orders: 'Автозаказы городов',
  militia: 'Ополчение нейтрала',
  action: 'Действие игрока/ИИ',
};

const r1 = (n: number): number => Number(n.toFixed(1));
const r2 = (n: number): number => Number(n.toFixed(2));

export interface WalletSnapshot {
  treasury: number;
  citizens: number;
  privatePool: number;
}

export interface CityWalletSnapshot {
  citizens: number;
  privatePool: number;
}

export interface OverflowAuditEvent {
  cityId: string;
  sector: 'public' | 'private';
  resource: PhysicalResourceKey;
  blocked: number;
  sold: number;
  revenue: number;
}

export interface NeutralArmyAuditEvent {
  cityId: string;
  artisanalAmmoCredits: number;
  wagesPaid: number;
  recruitCredits: number;
  foodUsed: number;
  ammoUsed: number;
  steelUsed: number;
  recruited: number;
  deserted: number;
}

export interface MonetaryAuditSnapshot {
  treasuryPayRatio: number;
  avgCollectScale: number;
  minCollectScale: number;
  incomeTax: number;
  salesTax: number;
  villageSalesTax: number;
  stateRetail: number;
  privateRetail: number;
  b2pCredits: number;
  autoB2pCredits: number;
  energyBillCredits: number;
  logisticsBillCredits: number;
  publicWages: number;
  privateWages: number;
  privateDividends: number;
  privateRetained: number;
  subsidies: number;
  b2gCredits: number;
  energyPayout: number;
  logisticsPayout: number;
  ruinsStateCredits: number;
  ruinsPrivateCredits: number;
  villageTradeNetCredits: number;
  emissionCredits: number;
  citizenSavings: number;
  privatePoolClampLoss: number;
  citizenClampLoss: number;
  treasuryClampLoss: number;
  cityClamps: Array<{
    cityId: string;
    cityName: string;
    poolClampLoss: number;
    citizenClampLoss: number;
    collectScale: number;
  }>;
  byCity: Map<
    string,
    {
      publicWages: number;
      privateWages: number;
      privateDividends: number;
      privateRetained: number;
      subsidies: number;
      incomeTax: number;
      salesTax: number;
      stateRetail: number;
      privateRetail: number;
      b2pCredits: number;
      autoB2pCredits: number;
      energyBillCredits: number;
      logisticsBillCredits: number;
      b2gCredits: number;
      energyPayout: number;
      logisticsPayout: number;
      ruinsPrivateCredits: number;
      villageTradeNetCredits: number;
      citizenSavings: number;
      collectScale: number;
      poolClampLoss: number;
      citizenClampLoss: number;
    }
  >;
}

export interface TurnAuditSink {
  flowLines: MoneyFlowLine[];
  overflowEvents: OverflowAuditEvent[];
  monetary: MonetaryAuditSnapshot | null;
  stageCheckpoints: Array<{
    stage: MoneyFlowStage;
    before: WalletSnapshot;
    after: WalletSnapshot;
    lineStartIdx: number;
  }>;
  recordLine: (line: MoneyFlowLine) => void;
  recordOverflow: (evt: OverflowAuditEvent) => void;
  recordStage: (stage: MoneyFlowStage, before: WalletSnapshot, after: WalletSnapshot) => void;
}

export function createTurnAuditSink(): TurnAuditSink {
  const flowLines: MoneyFlowLine[] = [];
  const overflowEvents: OverflowAuditEvent[] = [];
  const stageCheckpoints: TurnAuditSink['stageCheckpoints'] = [];
  let cursor = 0;

  return {
    flowLines,
    overflowEvents,
    monetary: null,
    stageCheckpoints,
    recordLine(line) {
      const amount = r2(line.amount);
      if (Math.abs(amount) <= 0.005) return;
      flowLines.push({ ...line, amount });
    },
    recordOverflow(evt) {
      if (evt.blocked <= 0.01 && evt.sold <= 0.01 && evt.revenue <= 0.01) return;
      overflowEvents.push(evt);
    },
    recordStage(stage, before, after) {
      stageCheckpoints.push({
        stage,
        before: { ...before },
        after: { ...after },
        lineStartIdx: cursor,
      });
      cursor = flowLines.length;
    },
  };
}

export function isDebugLogEnabled(state: GameState): boolean {
  return Boolean(state.config?.debugLogEnabled);
}

export function createEmptyDebugLog(): DebugEconomyLog {
  return {
    turnEntries: [],
    actionEvents: [],
    nextEntryId: 1,
    nextEventId: 1,
    droppedTurns: 0,
    droppedEvents: 0,
  };
}

export function ensureDebugLog(state: GameState): DebugEconomyLog {
  if (!state.debugLog) {
    state.debugLog = createEmptyDebugLog();
  }
  return state.debugLog;
}

export function captureFactionWallets(state: GameState, faction: number): WalletSnapshot {
  let citizens = 0;
  let privatePool = 0;
  for (const c of state.cities) {
    if (c.owner !== faction) continue;
    citizens += c.privateEco?.citizenCredits ?? 0;
    privatePool += c.privateEco?.regionalPool ?? 0;
  }
  const treasury = state.stockpiles[faction]?.derived?.credits ?? 0;
  return {
    treasury: r1(treasury),
    citizens: r1(citizens),
    privatePool: r1(privatePool),
  };
}

export function captureCityWallets(city: City): CityWalletSnapshot {
  return {
    citizens: r1(city.privateEco?.citizenCredits ?? 0),
    privatePool: r1(city.privateEco?.regionalPool ?? 0),
  };
}

export function captureFactionPhysicalStocks(
  state: GameState,
  faction: number
): Record<PhysicalResourceKey, number> {
  const totals = {} as Record<PhysicalResourceKey, number>;
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    totals[key] = 0;
  }
  for (const c of state.cities) {
    if (c.owner !== faction) continue;
    for (const key of PHYSICAL_RESOURCE_KEYS) {
      totals[key] += getStockpilePhysicalValue(c.publicStock, key);
      totals[key] += getStockpilePhysicalValue(c.privateStock, key);
    }
  }
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    totals[key] = r2(totals[key]);
  }
  return totals;
}

function sumLinesForWallet(
  lines: MoneyFlowLine[],
  wallet: Exclude<WalletId, 'external'>
): { inflows: number; outflows: number } {
  let inflows = 0;
  let outflows = 0;
  for (const ln of lines) {
    if (ln.to === wallet) inflows += ln.amount;
    if (ln.from === wallet) outflows += ln.amount;
  }
  return { inflows: r1(inflows), outflows: r1(outflows) };
}

function buildWalletAudit(
  before: number,
  after: number,
  lines: MoneyFlowLine[],
  wallet: Exclude<WalletId, 'external'>
): WalletAudit {
  const { inflows, outflows } = sumLinesForWallet(lines, wallet);
  const expectedAfter = r1(before + inflows - outflows);
  const drift = r1(after - expectedAfter);
  return {
    before: r1(before),
    after: r1(after),
    inflows,
    outflows,
    expectedAfter,
    drift,
  };
}

function buildStageDrifts(
  sink: TurnAuditSink,
  hasTreasury: boolean
): DebugStageDrift[] {
  const result: DebugStageDrift[] = [];
  for (let i = 0; i < sink.stageCheckpoints.length; i++) {
    const cp = sink.stageCheckpoints[i];
    const nextIdx =
      i + 1 < sink.stageCheckpoints.length
        ? sink.stageCheckpoints[i + 1].lineStartIdx
        : sink.flowLines.length;
    const stageLines = sink.flowLines.filter((ln) => ln.stage === cp.stage);
    void nextIdx;

    const tDelta = hasTreasury ? r1(cp.after.treasury - cp.before.treasury) : null;
    const cDelta = r1(cp.after.citizens - cp.before.citizens);
    const pDelta = r1(cp.after.privatePool - cp.before.privatePool);

    const tFlow = sumLinesForWallet(stageLines, 'treasury');
    const cFlow = sumLinesForWallet(stageLines, 'citizens');
    const pFlow = sumLinesForWallet(stageLines, 'privatePool');

    const tLogged = hasTreasury ? r1(tFlow.inflows - tFlow.outflows) : null;
    const cLogged = r1(cFlow.inflows - cFlow.outflows);
    const pLogged = r1(pFlow.inflows - pFlow.outflows);

    result.push({
      stage: cp.stage,
      label: STAGE_LABELS[cp.stage],
      treasuryDelta: tDelta,
      citizensDelta: cDelta,
      poolDelta: pDelta,
      treasuryLogged: tLogged,
      citizensLogged: cLogged,
      poolLogged: pLogged,
      treasuryDrift: tDelta !== null && tLogged !== null ? r1(tDelta - tLogged) : null,
      citizensDrift: r1(cDelta - cLogged),
      poolDrift: r1(pDelta - pLogged),
    });
  }
  return result;
}

function computeExternalSummary(lines: MoneyFlowLine[]): { externalIn: number; externalOut: number } {
  let externalIn = 0;
  let externalOut = 0;
  for (const ln of lines) {
    if (ln.from === 'external' && ln.to !== 'external') externalIn += ln.amount;
    if (ln.to === 'external' && ln.from !== 'external') externalOut += ln.amount;
  }
  return { externalIn: r1(externalIn), externalOut: r1(externalOut) };
}

function detectAnomaliesForEntry(
  entry: Omit<DebugTurnLogEntry, 'anomalies'>,
  monetary: MonetaryAuditSnapshot | null
): DebugAnomaly[] {
  const anomalies: DebugAnomaly[] = [];
  let seq = 1;
  const push = (
    category: DebugAnomaly['category'],
    severity: DebugAnomaly['severity'],
    code: string,
    title: string,
    detail: string,
    value?: number,
    cityId?: string,
    cityName?: string
  ) => {
    anomalies.push({
      id: `${entry.id}-${seq++}`,
      category,
      severity,
      code,
      title,
      detail,
      value,
      cityId,
      cityName,
    });
  };

  // 1. Money conservation & three-wallet drift checks
  const checkWalletDrift = (walletLabel: string, w: WalletAudit | null) => {
    if (!w) return;
    const abs = Math.abs(w.drift);
    if (abs <= 0.5) return;
    const base = Math.max(100, Math.abs(w.before), Math.abs(w.after));
    const sev: DebugAnomaly['severity'] = abs > 5 || abs / base > 0.02 ? 'critical' : 'warn';
    const sign = w.drift > 0 ? '+' : '';
    push(
      'money',
      sev,
      `wallet_drift_${walletLabel}`,
      `Невязка: ${walletLabel} (${sign}${r1(w.drift)} Кр)`,
      `Ожидалось ${r1(w.expectedAfter)} Кр, фактически ${r1(w.after)} Кр (до ${r1(w.before)}, +${r1(w.inflows)}, −${r1(w.outflows)}).`,
      w.drift
    );
  };

  checkWalletDrift('Казна', entry.wallets.treasury);
  checkWalletDrift('Граждане', entry.wallets.citizens);
  checkWalletDrift('Частный пул', entry.wallets.privatePool);

  if (monetary) {
    if (monetary.treasuryClampLoss > 0.1) {
      push(
        'money',
        monetary.treasuryClampLoss > 5 ? 'critical' : 'warn',
        'treasury_clamp',
        `Обрезка казны до 0 (−${r1(monetary.treasuryClampLoss)} Кр)`,
        'Расходы казны превысили остаток; разница срезана через Math.max(0, ...).',
        -monetary.treasuryClampLoss
      );
    }
    if (monetary.privatePoolClampLoss > 0.1) {
      push(
        'money',
        monetary.privatePoolClampLoss > 5 ? 'critical' : 'warn',
        'pool_clamp',
        `Обрезка частного пула до 0 (${r1(monetary.privatePoolClampLoss)} Кр)`,
        'Списания (напр. авто-B2P или зарплаты) ушли ниже нуля; возможна скрытая эмиссия в казну.',
        monetary.privatePoolClampLoss
      );
    }
    if (monetary.citizenClampLoss > 0.1) {
      push(
        'money',
        monetary.citizenClampLoss > 5 ? 'critical' : 'warn',
        'citizen_clamp',
        `Обрезка наличных граждан до 0 (${r1(monetary.citizenClampLoss)} Кр)`,
        'Потребительские расходы превысили наличные граждан.',
        monetary.citizenClampLoss
      );
    }
  }

  // Detect untraced external outflows (e.g., neutral militia wages/recruitment)
  for (const ln of entry.flowLines) {
    if (ln.to === 'external' && ln.amount > 0.5) {
      push(
        'money',
        ln.amount > 10 ? 'critical' : 'warn',
        'untraced_outflow',
        `Утечка без получателя: ${ln.label} (−${r1(ln.amount)} Кр)`,
        `Перевод из «${WALLET_LABELS[ln.from]}» во «Внешний мир» на этапе «${STAGE_LABELS[ln.stage]}».`,
        -ln.amount
      );
    }
  }

  // 2. Resources, warehouse overflow, energy & logistics bottlenecks
  if (entry.energyRatio < 0.9) {
    push(
      'resources',
      entry.energyRatio < 0.75 ? 'critical' : 'warn',
      'energy_deficit',
      `Дефицит энергии (${Math.round(entry.energyRatio * 100)}%)`,
      `Гос. КПД ${Math.round(entry.pubEnergyRatio * 100)}%, частн. КПД ${Math.round(entry.privEnergyRatio * 100)}%.`,
      entry.energyRatio
    );
  }
  if (entry.totalOverflowBlocked > 1) {
    push(
      'resources',
      entry.totalOverflowBlocked > 25 ? 'critical' : 'warn',
      'warehouse_overflow_blocked',
      `Переполнение складов: потеряно ${r1(entry.totalOverflowBlocked)} ед.`,
      'Избыточная продукция заблокирована из-за нехватки места на складах.',
      entry.totalOverflowBlocked
    );
  }
  if (entry.totalOverflowSold > 10) {
    push(
      'resources',
      'warn',
      'warehouse_overflow_sold',
      `Распродажа излишков склада: ${r1(entry.totalOverflowSold)} ед.`,
      'Часть продукции ушла принудительным клиренсом по 75% цены.',
      entry.totalOverflowSold
    );
  }
  if (entry.bottleneckHexes > 0 || entry.disconnectedBuildings > 0 || entry.stalledShipments > 0) {
    push(
      'resources',
      entry.disconnectedBuildings > 0 ? 'critical' : 'warn',
      'logistics_issues',
      'Проблемы логистической сети',
      `Узких мест: ${entry.bottleneckHexes} · без сети: ${entry.disconnectedBuildings} · застрявших грузов: ${entry.stalledShipments}.`,
      entry.bottleneckHexes + entry.disconnectedBuildings + entry.stalledShipments
    );
  }
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const snap = entry.resources[key];
    if (!snap) continue;
    const name = getPhysicalResourceName(key);
    if (snap.deficit > 0.25 && (key === 'food' || key === 'water' || key === 'fuel' || key === 'coal')) {
      push(
        'resources',
        key === 'food' || key === 'water' ? 'critical' : 'warn',
        `deficit_${key}`,
        `Дефицит ресурса: ${name} (−${r1(snap.deficit)})`,
        `Потребление превышает предложение (гос+частн), запас на складах: ${r1(snap.pubStock + snap.privStock)}.`,
        snap.deficit
      );
    }
    if (snap.turnsCover !== null && snap.turnsCover < 3 && snap.net < -0.5) {
      push(
        'resources',
        snap.turnsCover < 1.5 ? 'critical' : 'warn',
        `low_cover_${key}`,
        `Истощение запаса: ${name} (${r1(snap.turnsCover)} хода)`,
        `Чистый баланс ${r1(snap.net)}/ход при остатке ${r1(snap.pubStock + snap.privStock)} ед.`,
        snap.turnsCover
      );
    } else if (snap.turnsCover !== null && snap.turnsCover > 25 && snap.net > 2 && snap.pubStock + snap.privStock > 120) {
      push(
        'resources',
        'warn',
        `high_surplus_${key}`,
        `Застойный профицит: ${name} (${Math.round(snap.turnsCover)} ходов)`,
        `Склад перегружен (${r1(snap.pubStock + snap.privStock)} ед., +${r1(snap.net)}/ход).`,
        snap.turnsCover
      );
    }
  }

  // 3. Market, taxes & payroll anomalies
  if (entry.kind === 'faction' && entry.treasuryPayRatio < 0.95) {
    push(
      'market',
      entry.treasuryPayRatio < 0.7 ? 'critical' : 'warn',
      'treasury_insolvency',
      `Кассовый разрыв бюджета (${Math.round(entry.treasuryPayRatio * 100)}%)`,
      'Казна не смогла полностью оплатить зарплаты, субсидии или закупки энергии/логистики.',
      entry.treasuryPayRatio
    );
  }
  if (entry.collectScale < 0.95) {
    push(
      'market',
      entry.collectScale < 0.7 ? 'critical' : 'warn',
      'private_collect_shortfall',
      `Недоплата счетов частниками (${Math.round(entry.collectScale * 100)}%)`,
      'Частный сектор не смог полностью оплатить сырьё, госэнергию или логистику.',
      entry.collectScale
    );
  }
  if (entry.wallets.privatePool.after < 5 && entry.wallets.citizens.after > 400) {
    push(
      'market',
      'warn',
      'pool_starved_cash_hoarded',
      'Деньги застряли у граждан',
      `Региональный пул почти пуст (${r1(entry.wallets.privatePool.after)} Кр), тогда как у граждан накоплено ${r1(entry.wallets.citizens.after)} Кр.`,
      entry.wallets.citizens.after
    );
  }

  // 4. Labor & demographics anomalies
  for (const c of entry.cities) {
    if (c.starvationDeaths > 0) {
      push(
        'labor',
        'critical',
        'city_starvation',
        `${c.cityName}: смерти от голода (${c.starvationDeaths})`,
        `Дефицит еды: ${r1(c.foodDeficit)} ед. Население: ${c.pop}.`,
        c.starvationDeaths,
        c.cityId,
        c.cityName
      );
    }
    if (c.overcrowdingDeaths > 0) {
      push(
        'labor',
        'warn',
        'city_overcrowding',
        `${c.cityName}: перенаселение (+${c.overcrowdingDeaths} смерт.)`,
        `Население ${c.pop} превышает жилой фонд ${c.housingCap}.`,
        c.overcrowdingDeaths,
        c.cityId,
        c.cityName
      );
    }
    if (c.availableWorkers > 200 && c.unemployed / c.availableWorkers > 0.25) {
      push(
        'labor',
        'warn',
        'high_unemployment',
        `${c.cityName}: высокая безработица (${Math.round((c.unemployed / c.availableWorkers) * 100)}%)`,
        `Безработных ${c.unemployed} из ${c.availableWorkers} трудоспособных.`,
        c.unemployed,
        c.cityId,
        c.cityName
      );
    }
    if (c.availableWorkers > 200 && c.openJobs / c.availableWorkers > 0.15) {
      push(
        'labor',
        'warn',
        'labor_shortage',
        `${c.cityName}: нехватка рабочих (${c.openJobs} вакансий)`,
        c.laborCompetition
          ? 'Обостряется конкуренция за труд между гос- и частным сектором.'
          : 'Предприятия простаивают из-за дефицита рабочей силы.',
        c.openJobs,
        c.cityId,
        c.cityName
      );
    }
    if (c.births - c.deaths < -Math.max(15, c.pop * 0.005)) {
      push(
        'labor',
        'warn',
        'population_decline',
        `${c.cityName}: естественная убыль (${c.births - c.deaths})`,
        `Рождений ${c.births}, смертей ${c.deaths}, УЖ ${c.qol}.`,
        c.births - c.deaths,
        c.cityId,
        c.cityName
      );
    }
  }

  return anomalies;
}

function buildResourceSnapshotsForCities(
  cities: City[],
  eco: EconomyBreakdown | null,
  overflowEvents: OverflowAuditEvent[],
  cityFilterId?: string
): Partial<Record<PhysicalResourceKey, DebugResourceSnapshot>> {
  const result: Partial<Record<PhysicalResourceKey, DebugResourceSnapshot>> = {};
  const relevant = cityFilterId ? cities.filter((c) => c.id === cityFilterId) : cities;

  const ovBlocked: Partial<Record<PhysicalResourceKey, number>> = {};
  const ovSold: Partial<Record<PhysicalResourceKey, number>> = {};
  for (const ov of overflowEvents) {
    if (cityFilterId && ov.cityId !== cityFilterId) continue;
    ovBlocked[ov.resource] = (ovBlocked[ov.resource] ?? 0) + ov.blocked;
    ovSold[ov.resource] = (ovSold[ov.resource] ?? 0) + ov.sold;
  }

  for (const key of PHYSICAL_RESOURCE_KEYS) {
    let pubProd = 0;
    let privProd = 0;
    let pubCons = 0;
    let privCons = 0;
    let deficit = 0;
    let pubStock = 0;
    let privStock = 0;

    for (const c of relevant) {
      pubStock += getStockpilePhysicalValue(c.publicStock, key);
      privStock += getStockpilePhysicalValue(c.privateStock, key);
      const fl = eco?.cityLogisticsFlows?.[c.id];
      if (fl) {
        pubProd += fl.pubProd[key] ?? 0;
        privProd += fl.privProd[key] ?? 0;
        pubCons += fl.pubCons[key] ?? 0;
        privCons += fl.privCons[key] ?? 0;
        deficit += fl.deficits[key] ?? 0;
      } else if (c.logisticsStats) {
        pubProd += c.logisticsStats.publicProd[key] ?? 0;
        privProd += c.logisticsStats.privateProd[key] ?? 0;
        pubCons += c.logisticsStats.publicCons[key] ?? 0;
        privCons += c.logisticsStats.privateCons[key] ?? 0;
        deficit += c.logisticsStats.deficits[key] ?? 0;
      }
    }

    const lostLogistics =
      !cityFilterId && eco && key in eco.rawLostToLogistics
        ? eco.rawLostToLogistics[key as keyof typeof eco.rawLostToLogistics] ?? 0
        : 0;
    const net = r1(pubProd + privProd - pubCons - privCons);
    const totalStock = pubStock + privStock;
    const totalCons = pubCons + privCons;
    let turnsCover: number | null = null;
    if (net < -0.1) {
      turnsCover = r1(totalStock / Math.abs(net));
    } else if (totalCons > 0.5) {
      turnsCover = r1(totalStock / totalCons);
    }

    if (
      pubProd === 0 &&
      privProd === 0 &&
      pubCons === 0 &&
      privCons === 0 &&
      pubStock === 0 &&
      privStock === 0 &&
      deficit === 0 &&
      (ovBlocked[key] ?? 0) === 0 &&
      (ovSold[key] ?? 0) === 0
    ) {
      continue;
    }

    result[key] = {
      pubProd: r1(pubProd),
      privProd: r1(privProd),
      pubCons: r1(pubCons),
      privCons: r1(privCons),
      lostLogistics: r1(lostLogistics),
      net,
      pubStock: r1(pubStock),
      privStock: r1(privStock),
      overflowBlocked: r1(ovBlocked[key] ?? 0),
      overflowSold: r1(ovSold[key] ?? 0),
      deficit: r1(deficit),
      turnsCover,
    };
  }

  return result;
}

function buildCitySummary(city: City, eco: EconomyBreakdown | null): DebugCitySummary {
  const reg = eco?.regions.find((r) => r.cityId === city.id);
  const foodDeficit = eco?.cityLogisticsFlows?.[city.id]?.deficits?.food ?? city.logisticsStats?.deficits?.food ?? 0;
  const issues: string[] = [];
  if (city.demographics.starvationDeaths > 0 || foodDeficit > 0.25) issues.push('голод');
  if (reg?.overcrowded || city.demographics.overcrowdingDeaths > 0) issues.push('перенаселение');
  if (reg && reg.availableWorkers > 200 && reg.unemployed / reg.availableWorkers > 0.25) {
    issues.push('безработица');
  }
  if (reg && reg.availableWorkers > 200 && reg.openJobs / reg.availableWorkers > 0.15) {
    issues.push('дефицит кадров');
  }
  if (reg?.laborCompetition) issues.push('конкуренция труда');
  if (city.privateEco.regionalPool < 5) issues.push('пустой пул');

  return {
    cityId: city.id,
    cityName: city.name,
    pop: city.pop,
    housingCap: reg?.housingCap ?? 0,
    qol: city.qol,
    civTier: city.civTier,
    births: city.demographics.births,
    deaths: city.demographics.deaths,
    overcrowdingDeaths: city.demographics.overcrowdingDeaths,
    starvationDeaths: city.demographics.starvationDeaths,
    migrationIn: city.demographics.migrationIn,
    availableWorkers: city.privateEco.availableWorkers,
    publicWorkers: city.privateEco.publicWorkers,
    privateWorkers: city.privateEco.privateWorkers,
    unemployed: city.privateEco.unemployed,
    openJobs: city.privateEco.openJobs,
    laborCompetition: Boolean(reg?.laborCompetition),
    publicWage: city.policy.publicWage,
    privateWage: city.privateEco.privateWage ?? 0,
    citizenCredits: r1(city.privateEco.citizenCredits),
    regionalPool: r1(city.privateEco.regionalPool),
    foodDeficit: r1(foodDeficit),
    militiaPersonnel: city.neutralArmy?.personnel,
    militiaWages: city.neutralArmy?.lastWages,
    issues,
  };
}

function pushTurnEntry(log: DebugEconomyLog, entry: DebugTurnLogEntry): void {
  log.turnEntries.push(entry);
  if (log.turnEntries.length > MAX_DEBUG_TURN_ENTRIES) {
    const excess = log.turnEntries.length - MAX_DEBUG_TURN_ENTRIES;
    log.turnEntries.splice(0, excess);
    log.droppedTurns += excess;
  }
}

export function finalizeFactionTurnAudit(
  state: GameState,
  faction: number,
  before: WalletSnapshot,
  sink: TurnAuditSink,
  eco: EconomyBreakdown | null
): void {
  if (!isDebugLogEnabled(state)) return;
  const log = ensureDebugLog(state);
  const after = captureFactionWallets(state, faction);
  const ownedCities = state.cities.filter((c) => c.owner === faction);
  const player = state.players[faction];

  const treasuryAudit = buildWalletAudit(before.treasury, after.treasury, sink.flowLines, 'treasury');
  const citizensAudit = buildWalletAudit(before.citizens, after.citizens, sink.flowLines, 'citizens');
  const poolAudit = buildWalletAudit(before.privatePool, after.privatePool, sink.flowLines, 'privatePool');

  const { externalIn, externalOut } = computeExternalSummary(sink.flowLines);
  const totalDelta = r1(
    (after.treasury - before.treasury) +
    (after.citizens - before.citizens) +
    (after.privatePool - before.privatePool)
  );
  const internalBalanceDrift = r1(totalDelta - (externalIn - externalOut));

  const totalOverflowBlocked = r1(sink.overflowEvents.reduce((s, e) => s + e.blocked, 0));
  const totalOverflowSold = r1(sink.overflowEvents.reduce((s, e) => s + e.sold, 0));
  const stalledShipments = (state.cargoShipments ?? []).filter(
    (s) => s.faction === faction && s.stalled
  ).length;

  const cities = ownedCities.map((c) => buildCitySummary(c, eco));
  const workforceAvailable = cities.reduce((s, c) => s + c.availableWorkers, 0);
  const publicWorkforceUsed = cities.reduce((s, c) => s + c.publicWorkers, 0);
  const privateWorkforceUsed = cities.reduce((s, c) => s + c.privateWorkers, 0);
  const unemployedTotal = cities.reduce((s, c) => s + c.unemployed, 0);
  const openJobsTotal = cities.reduce((s, c) => s + c.openJobs, 0);

  const partialEntry: Omit<DebugTurnLogEntry, 'anomalies'> = {
    id: log.nextEntryId++,
    turn: state.turn,
    kind: 'faction',
    faction,
    subjectName: player?.name ?? `Фракция ${faction + 1}`,
    isAI: Boolean(player?.isAI),
    timestamp: new Date().toISOString(),
    wallets: {
      treasury: treasuryAudit,
      citizens: citizensAudit,
      privatePool: poolAudit,
    },
    flowLines: sink.flowLines,
    stageDrifts: buildStageDrifts(sink, true),
    externalIn,
    externalOut,
    internalBalanceDrift,
    treasuryPayRatio: sink.monetary?.treasuryPayRatio ?? 1,
    collectScale: sink.monetary?.minCollectScale ?? 1,
    resources: buildResourceSnapshotsForCities(ownedCities, eco, sink.overflowEvents),
    energyRatio: eco?.energyRatio ?? 1,
    pubEnergyRatio: eco?.pubEnergyRatio ?? 1,
    privEnergyRatio: eco?.privEnergyRatio ?? 1,
    lisUsed: eco?.lisUsed ?? 0,
    lisGenerated: eco?.lisGenerated ?? 0,
    bottleneckHexes: eco?.bottleneckHexes ?? 0,
    disconnectedBuildings: eco?.disconnectedBuildings ?? 0,
    stalledShipments,
    totalOverflowBlocked,
    totalOverflowSold,
    populationTotal: eco?.populationTotal ?? cities.reduce((s, c) => s + c.pop, 0),
    housingCapTotal: eco?.housingCapTotal ?? cities.reduce((s, c) => s + c.housingCap, 0),
    avgQol: eco?.avgQol ?? 0,
    workforceAvailable,
    publicWorkforceUsed,
    privateWorkforceUsed,
    unemployedTotal,
    openJobsTotal,
    cities,
  };

  const entry: DebugTurnLogEntry = {
    ...partialEntry,
    anomalies: detectAnomaliesForEntry(partialEntry, sink.monetary),
  };
  pushTurnEntry(log, entry);
}

export function finalizeNeutralCityTurnAudit(
  state: GameState,
  city: City,
  before: CityWalletSnapshot,
  afterEconomy: CityWalletSnapshot,
  sink: TurnAuditSink,
  eco: EconomyBreakdown | null,
  armyAudit: NeutralArmyAuditEvent | null
): void {
  if (!isDebugLogEnabled(state)) return;
  const log = ensureDebugLog(state);
  const after = captureCityWallets(city);

  const cityLines: MoneyFlowLine[] = [];
  const cityMon = sink.monetary?.byCity.get(city.id);
  if (cityMon) {
    if (cityMon.privateWages > 0) {
      cityLines.push({
        label: 'Частные зарплаты',
        from: 'privatePool',
        to: 'citizens',
        amount: r1(cityMon.privateWages),
        stage: 'economy',
      });
    }
    if (cityMon.privateDividends > 0) {
      cityLines.push({
        label: 'Дивиденды частного сектора',
        from: 'privatePool',
        to: 'citizens',
        amount: r1(cityMon.privateDividends),
        stage: 'economy',
      });
    }
    if (cityMon.privateRetail > 0) {
      cityLines.push({
        label: 'Частная розница населению',
        from: 'citizens',
        to: 'privatePool',
        amount: r1(cityMon.privateRetail),
        stage: 'economy',
      });
    }
    if (cityMon.citizenSavings > 0) {
      cityLines.push({
        label: 'Сбережения граждан',
        from: 'citizens',
        to: 'privatePool',
        amount: r1(cityMon.citizenSavings),
        stage: 'economy',
      });
    }
    if (cityMon.ruinsPrivateCredits > 0) {
      cityLines.push({
        label: 'Добыча руин (частн.)',
        from: 'external',
        to: 'privatePool',
        amount: r1(cityMon.ruinsPrivateCredits),
        stage: 'economy',
      });
    }
    if (cityMon.villageTradeNetCredits > 0) {
      cityLines.push({
        label: 'Торговля с деревнями',
        from: 'external',
        to: 'privatePool',
        amount: r1(cityMon.villageTradeNetCredits),
        stage: 'economy',
      });
    }
  }

  // Include city-scoped economy, auto-order, overflow and private-AI flows.
  // Skip exact wallet-flow duplicates already represented by the monetary snapshot.
  for (const ln of sink.flowLines) {
    if (
      ln.stage === 'economy' ||
      ln.stage === 'auto_orders' ||
      ln.stage === 'overflow' ||
      ln.stage === 'private_ai'
    ) {
      if (ln.note?.includes(city.id) || ln.note?.includes(city.name)) {
        const duplicate = cityLines.some((existing) =>
          existing.stage === ln.stage &&
          existing.from === ln.from &&
          existing.to === ln.to &&
          Math.abs(existing.amount - ln.amount) < 0.005
        );
        if (!duplicate) cityLines.push(ln);
      }
    }
  }

  // Militia flows (explicitly shows untraced wage/recruit destruction!)
  if (armyAudit) {
    if (armyAudit.artisanalAmmoCredits > 0) {
      cityLines.push({
        label: 'Ополчение: кустарные патроны',
        from: 'privatePool',
        to: 'citizens',
        amount: r1(armyAudit.artisanalAmmoCredits),
        stage: 'militia',
      });
    }
    if (armyAudit.wagesPaid > 0) {
      cityLines.push({
        label: 'Ополчение: жалование',
        from: 'privatePool',
        to: 'citizens',
        amount: r1(armyAudit.wagesPaid),
        stage: 'militia',
        note: 'Списано из пула города без получателя',
      });
    }
    if (armyAudit.recruitCredits > 0) {
      cityLines.push({
        label: 'Ополчение: набор',
        from: 'privatePool',
        to: 'citizens',
        amount: r1(armyAudit.recruitCredits),
        stage: 'militia',
        note: 'Списано из пула города без получателя',
      });
    }
  }

  const citizensAudit = buildWalletAudit(before.citizens, after.citizens, cityLines, 'citizens');
  const poolAudit = buildWalletAudit(before.privatePool, after.privatePool, cityLines, 'privatePool');
  const { externalIn, externalOut } = computeExternalSummary(cityLines);
  const totalDelta = r1(
    (after.citizens - before.citizens) + (after.privatePool - before.privatePool)
  );
  const internalBalanceDrift = r1(totalDelta - (externalIn - externalOut));

  // Build two stage checkpoints: economy + militia
  const econLines = cityLines.filter((ln) => ln.stage !== 'militia');
  const militiaLines = cityLines.filter((ln) => ln.stage === 'militia');
  const ecCitFlow = sumLinesForWallet(econLines, 'citizens');
  const ecPoolFlow = sumLinesForWallet(econLines, 'privatePool');
  const milCitFlow = sumLinesForWallet(militiaLines, 'citizens');
  const milPoolFlow = sumLinesForWallet(militiaLines, 'privatePool');

  const stageDrifts: DebugStageDrift[] = [
    {
      stage: 'economy',
      label: 'Экономика города',
      treasuryDelta: null,
      citizensDelta: r1(afterEconomy.citizens - before.citizens),
      poolDelta: r1(afterEconomy.privatePool - before.privatePool),
      treasuryLogged: null,
      citizensLogged: r1(ecCitFlow.inflows - ecCitFlow.outflows),
      poolLogged: r1(ecPoolFlow.inflows - ecPoolFlow.outflows),
      treasuryDrift: null,
      citizensDrift: r1(afterEconomy.citizens - before.citizens - (ecCitFlow.inflows - ecCitFlow.outflows)),
      poolDrift: r1(afterEconomy.privatePool - before.privatePool - (ecPoolFlow.inflows - ecPoolFlow.outflows)),
    },
    {
      stage: 'militia',
      label: 'Ополчение нейтрала',
      treasuryDelta: null,
      citizensDelta: r1(after.citizens - afterEconomy.citizens),
      poolDelta: r1(after.privatePool - afterEconomy.privatePool),
      treasuryLogged: null,
      citizensLogged: r1(milCitFlow.inflows - milCitFlow.outflows),
      poolLogged: r1(milPoolFlow.inflows - milPoolFlow.outflows),
      treasuryDrift: null,
      citizensDrift: r1(after.citizens - afterEconomy.citizens - (milCitFlow.inflows - milCitFlow.outflows)),
      poolDrift: r1(after.privatePool - afterEconomy.privatePool - (milPoolFlow.inflows - milPoolFlow.outflows)),
    },
  ];

  const cityOverflows = sink.overflowEvents.filter((e) => e.cityId === city.id);
  const totalOverflowBlocked = r1(cityOverflows.reduce((s, e) => s + e.blocked, 0));
  const totalOverflowSold = r1(cityOverflows.reduce((s, e) => s + e.sold, 0));
  const summary = buildCitySummary(city, eco);

  const cityMonetary: MonetaryAuditSnapshot | null = cityMon
    ? {
        treasuryPayRatio: 1,
        avgCollectScale: cityMon.collectScale,
        minCollectScale: cityMon.collectScale,
        incomeTax: 0,
        salesTax: 0,
        villageSalesTax: 0,
        stateRetail: 0,
        privateRetail: cityMon.privateRetail,
        b2pCredits: 0,
        autoB2pCredits: 0,
        energyBillCredits: 0,
        logisticsBillCredits: 0,
        publicWages: 0,
        privateWages: cityMon.privateWages,
        privateDividends: cityMon.privateDividends,
        privateRetained: cityMon.privateRetained,
        subsidies: 0,
        b2gCredits: 0,
        energyPayout: 0,
        logisticsPayout: 0,
        ruinsStateCredits: 0,
        ruinsPrivateCredits: cityMon.ruinsPrivateCredits,
        villageTradeNetCredits: cityMon.villageTradeNetCredits,
        emissionCredits: 0,
        citizenSavings: cityMon.citizenSavings,
        privatePoolClampLoss: cityMon.poolClampLoss,
        citizenClampLoss: cityMon.citizenClampLoss,
        treasuryClampLoss: 0,
        cityClamps:
          cityMon.poolClampLoss > 0 || cityMon.citizenClampLoss > 0
            ? [
                {
                  cityId: city.id,
                  cityName: city.name,
                  poolClampLoss: cityMon.poolClampLoss,
                  citizenClampLoss: cityMon.citizenClampLoss,
                  collectScale: cityMon.collectScale,
                },
              ]
            : [],
        byCity: new Map([[city.id, cityMon]]),
      }
    : null;

  const partialEntry: Omit<DebugTurnLogEntry, 'anomalies'> = {
    id: log.nextEntryId++,
    turn: state.turn,
    kind: 'neutral_city',
    faction: -1,
    cityId: city.id,
    cityName: city.name,
    subjectName: `Нейтрал: ${city.name}`,
    isAI: true,
    timestamp: new Date().toISOString(),
    wallets: {
      treasury: null,
      citizens: citizensAudit,
      privatePool: poolAudit,
    },
    flowLines: cityLines,
    stageDrifts,
    externalIn,
    externalOut,
    internalBalanceDrift,
    treasuryPayRatio: 1,
    collectScale: cityMon?.collectScale ?? 1,
    resources: buildResourceSnapshotsForCities([city], eco, cityOverflows, city.id),
    energyRatio: eco?.privEnergyRatio ?? 1,
    pubEnergyRatio: 1,
    privEnergyRatio: eco?.privEnergyRatio ?? 1,
    lisUsed: eco?.privLisUsed ?? 0,
    lisGenerated: eco?.privLisGenerated ?? 0,
    bottleneckHexes: eco?.bottleneckHexes ?? 0,
    disconnectedBuildings: eco?.disconnectedBuildings ?? 0,
    stalledShipments: 0,
    totalOverflowBlocked,
    totalOverflowSold,
    populationTotal: city.pop,
    housingCapTotal: summary.housingCap,
    avgQol: city.qol,
    workforceAvailable: summary.availableWorkers,
    publicWorkforceUsed: 0,
    privateWorkforceUsed: summary.privateWorkers,
    unemployedTotal: summary.unemployed,
    openJobsTotal: summary.openJobs,
    cities: [summary],
  };

  pushTurnEntry(log, {
    ...partialEntry,
    anomalies: detectAnomaliesForEntry(partialEntry, cityMonetary),
  });
}

/**
 * Logs a mid-turn action ONLY if at least one wallet (treasury, citizens, privatePool)
 * or at least one physical resource changed by more than 0.01.
 */
export function recordActionEventIfChanged(
  state: GameState,
  faction: number,
  actionType: string,
  summary: string,
  walletsBefore: WalletSnapshot,
  stocksBefore: Record<PhysicalResourceKey, number>
): void {
  if (!isDebugLogEnabled(state)) return;
  const walletsAfter = captureFactionWallets(state, faction);
  const stocksAfter = captureFactionPhysicalStocks(state, faction);

  const treasuryDelta = r1(walletsAfter.treasury - walletsBefore.treasury);
  const citizensDelta = r1(walletsAfter.citizens - walletsBefore.citizens);
  const poolDelta = r1(walletsAfter.privatePool - walletsBefore.privatePool);
  const totalDelta = r1(treasuryDelta + citizensDelta + poolDelta);

  const resourceDeltas: Partial<Record<PhysicalResourceKey, number>> = {};
  let hasResourceChange = false;
  for (const key of PHYSICAL_RESOURCE_KEYS) {
    const d = r2(stocksAfter[key] - stocksBefore[key]);
    if (Math.abs(d) > 0.01) {
      resourceDeltas[key] = d;
      hasResourceChange = true;
    }
  }

  const hasMoneyChange =
    Math.abs(treasuryDelta) > 0.01 ||
    Math.abs(citizensDelta) > 0.01 ||
    Math.abs(poolDelta) > 0.01;

  if (!hasMoneyChange && !hasResourceChange) return;

  const log = ensureDebugLog(state);
  const player = state.players[faction];
  const hasLeak = hasMoneyChange && Math.abs(totalDelta) > 0.25;
  const event: DebugActionEvent = {
    id: log.nextEventId++,
    turn: state.turn,
    faction,
    factionName: player?.name ?? `Фракция ${faction + 1}`,
    actionType,
    summary,
    timestamp: new Date().toISOString(),
    treasuryDelta,
    citizensDelta,
    poolDelta,
    totalDelta,
    resourceDeltas,
    untracedDelta: totalDelta,
    hasLeak,
  };

  log.actionEvents.push(event);
  if (log.actionEvents.length > MAX_DEBUG_ACTION_EVENTS) {
    const excess = log.actionEvents.length - MAX_DEBUG_ACTION_EVENTS;
    log.actionEvents.splice(0, excess);
    log.droppedEvents += excess;
  }
}

export function buildDebugLogJson(state: GameState): string {
  const log = state.debugLog ?? createEmptyDebugLog();
  return JSON.stringify(
    {
      planetName: state.planetName,
      seed: state.config.seed,
      turn: state.turn,
      exportedAt: new Date().toISOString(),
      ...log,
    },
    null,
    2
  );
}

function csvCell(v: string | number | null | undefined): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (/[",\n\r;]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function buildDebugLogCsv(state: GameState): string {
  const log = state.debugLog ?? createEmptyDebugLog();
  const headers = [
    'ID',
    'Ход',
    'Тип',
    'Субъект',
    'Казна до',
    'Казна приход',
    'Казна расход',
    'Казна после',
    'Казна невязка',
    'Граждане до',
    'Граждане приход',
    'Граждане расход',
    'Граждане после',
    'Граждане невязка',
    'Пул до',
    'Пул приход',
    'Пул расход',
    'Пул после',
    'Пул невязка',
    'Внешн. влив',
    'Внешн. сток',
    'Сверка переводов',
    'КПД бюджета',
    'Оплата частн.',
    'КПД энергии',
    'Переполн. блок',
    'Переполн. прод.',
    'Узких мест',
    'Без сети',
    'Население',
    'Безработные',
    'Вакансии',
    'Аномалии',
    'Критич.',
  ];
  const rows = log.turnEntries.map((e) => {
    const critCount = e.anomalies.filter((a) => a.severity === 'critical').length;
    return [
      e.id,
      e.turn,
      e.kind === 'neutral_city' ? 'Нейтральный город' : e.isAI ? 'ИИ' : 'Игрок',
      e.subjectName,
      e.wallets.treasury?.before ?? '',
      e.wallets.treasury?.inflows ?? '',
      e.wallets.treasury?.outflows ?? '',
      e.wallets.treasury?.after ?? '',
      e.wallets.treasury?.drift ?? '',
      e.wallets.citizens.before,
      e.wallets.citizens.inflows,
      e.wallets.citizens.outflows,
      e.wallets.citizens.after,
      e.wallets.citizens.drift,
      e.wallets.privatePool.before,
      e.wallets.privatePool.inflows,
      e.wallets.privatePool.outflows,
      e.wallets.privatePool.after,
      e.wallets.privatePool.drift,
      e.externalIn,
      e.externalOut,
      e.internalBalanceDrift,
      e.treasuryPayRatio,
      e.collectScale,
      e.energyRatio,
      e.totalOverflowBlocked,
      e.totalOverflowSold,
      e.bottleneckHexes,
      e.disconnectedBuildings,
      e.populationTotal,
      e.unemployedTotal,
      e.openJobsTotal,
      e.anomalies.length,
      critCount,
    ]
      .map(csvCell)
      .join(';');
  });
  return '\uFEFF' + [headers.map(csvCell).join(';'), ...rows].join('\r\n');
}
