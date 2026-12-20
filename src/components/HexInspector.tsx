import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  Droplets,
  Flame,
  Landmark,
  Package,
  Pause,
  Play,
  Route,
  Trash2,
  TrendingUp,
  Truck,
  Users,
  X,
} from 'lucide-react';
import {
  CITY_BUILDING_DEFS,
  CITY_ECON_CITY_BUILDINGS,
  CITY_ECON_HEX_BUILDINGS,
  CITY_INFRA_BUILDINGS,
  CIV_TIER_META,
  CRITICAL_RESOURCES,
  DEEP_EXTRACTOR_RESOURCES,
  DIFFICULTY_LABELS,
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  HQ_LIMIT,
  HQ_MAX_ATTACHED,
  HQ_SURCHARGE,
  INCOME_TAX_STEPS,
  MAX_HEX_LEVEL,
  PHYSICAL_RESOURCE_KEYS,
  RAW_RESOURCE_META,
  ROAD_META,
  SALES_TAX_STEPS,
  STAGES_AT_FULL_AP,
  SUBSIDY_PER_TURN_STEPS,
  TERRAIN_FERTILITY,
  TERRAIN_NAMES,
  UNIT_CHASSIS_LIST,
  UNIT_DEFS,
  addResourceCosts,
  getCityBuildingDemolishRefund,
  getCityBuildingRate,
  getCityPhysicalMarketPrice,
  getFactionColor,
  getFactionName,
  getPhysicalResourceCategory,
  getPhysicalResourceName,
  getPhysicalResourceShort,
  getResourceMarketPrice,
  getStockpileMaxPhysicalEntry,
  getStockpilePhysicalTotal,
  getStockpilePhysicalValue,
  isRaiderOwner,
} from '../game/constants';
import {
  computeDetection,
  deterministicUnitHash,
  getEntrenchCap,
  getUnitCmdEff,
  isUnitExposed,
} from '../game/combat';
import {
  getAllFactionModels,
  getLatestFactionModels,
  getModelStepsCost,
  getPopulationForSize,
  getRefitCost,
  getUnitMaxAp,
  getUnitModel,
  getUnitPocketSupplyCost,
  roundToStep,
} from '../game/design';
import {
  computeNeutralEconomy,
  formatPop,
  getActiveCityBuildings,
  getCityBuildingPreview,
  getCityPopCap,
  getHexBuildingPreview,
  getPrivateStockpile,
  getVillageTradePartnerMap,
  getWaterPumpSource,
  isAutoProcureEnabled,
  isBuildingUnlocked,
  resolveBuildingMaterial,
  resolveCostWithProcurement,
  resolveHexBuildWithRoad,
  resolveRoadMaterial,
  ruinsTotal,
} from '../game/economy';
import {
  getNeighbors,
  hasAnyRoadEdge,
  hexDistance,
  hexKey,
  tileHasRiver,
  tileHasSeaNeighbor,
} from '../game/hexMath';
import {
  findAutoRoadPlan,
  getCityInboundInTransit,
  getCityOutboundInTransit,
  getCityPrivateCapacity,
  getCityPublicCapacity,
} from '../game/logistics';
import {
  getRaiderResupplyTurnsLeft,
  getRaiderSupplyCap,
  getRaiderSupplyFrac,
} from '../game/raiders';
import { validateBuildOnHex, validateBuildRoad } from '../game/reducer';
import { getReserveAmount } from '../game/reserves';
import {
  PriceSparkline,
  formatMarketTooltip,
  getMarketPressureInfo,
  getPriceDeltaInfo,
} from './PriceSparkline';
import type {
  BuildMaterial,
  CityBuildingType,
  EconomyBreakdown,
  GameAction,
  GameState,
  HexBuildingType,
  LogisticsSnapshot,
  PhysicalResourceKey,
  RawResourceType,
  RoadTier,
} from '../game/types';
import { CostLabel, FlowLabel, RefundLabel } from './CostLabel';
import { HexBuildingCard } from './HexBuildingCard';

interface HexInspectorProps {
  state: GameState;
  selectedHex: [number, number] | null;
  selectedUnitIds: number[];
  viewerFaction: number;
  canAct: boolean;
  logistics: LogisticsSnapshot;
  economy: EconomyBreakdown;
  visible: Set<string>;
  buildMaterial: BuildMaterial;
  onChangeBuildMaterial: (m: BuildMaterial) => void;
  onSelectUnits?: (unitIds: number[], focusHex?: [number, number]) => void;
  onDispatch: (action: GameAction) => void;
  onStartRoadDrag?: (x: number, y: number, tier: RoadTier, material?: BuildMaterial) => void;
}

const INFRA_BUILD_LIST: HexBuildingType[] = [
  'farm',
  'wind_catcher',
  'truck_station',
  'depot',
  'wood_power',
  'coal_power',
  'nuclear_plant',
  'solar_panel',
  'steel_mill',
  'ammo_plant',
  'refinery',
  'biofuel_plant',
  'outpost',
  'deep_extractor',
];

const RICHNESS_LABELS = ['', 'Скудное (×0.45)', 'Обычное (×1.0)', 'Богатое (×2.1)'];

function stepValue<T extends number>(arr: readonly T[], current: number, dir: -1 | 1): T {
  const idx = arr.findIndex((v) => v >= current);
  const curIdx = idx === -1 ? arr.length - 1 : idx;
  const nextIdx = Math.max(0, Math.min(arr.length - 1, curIdx + dir));
  return arr[nextIdx];
}

function formatTurnCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'ход' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'хода' : 'ходов';
  return `${count} ${word}`;
}

function statBarColor(val: number): string {
  if (val >= 65) return 'bg-[#22C55E]';
  if (val >= 40) return 'bg-[#F59E0B]';
  return 'bg-[#EF4444]';
}

export const HexInspector: React.FC<HexInspectorProps> = ({
  state,
  selectedHex,
  selectedUnitIds,
  viewerFaction,
  canAct,
  logistics,
  economy,
  visible,
  buildMaterial,
  onChangeBuildMaterial,
  onSelectUnits,
  onDispatch,
  onStartRoadDrag,
}) => {
  const [deepResource, setDeepResource] = useState<RawResourceType>('iron');
  const [cityBuildTab, setCityBuildTab] = useState<'infra' | 'economy'>('infra');
  const [recruitAsHq, setRecruitAsHq] = useState(false);
  const [showAllCityRes, setShowAllCityRes] = useState(false);
  const [showAllCityPrices, setShowAllCityPrices] = useState(false);
  const [wageDraft, setWageDraft] = useState<string | null>(null);

  const selectedUnitsList = state.units.filter(
    (u) => selectedUnitIds.includes(u.id) && u.carriedBy === null
  );

  const inspectedTile = selectedHex
    ? state.tiles[selectedHex[1] * state.width + selectedHex[0]]
    : null;
  const inspectedRegionCity = inspectedTile?.regionCityId
    ? state.cities.find((c) => c.id === inspectedTile.regionCityId) ?? null
    : null;
  const needsNeutralEco = Boolean(
    inspectedTile &&
      inspectedTile.owner === -1 &&
      inspectedTile.buildings.length > 0 &&
      inspectedRegionCity?.owner === -1
  );
  const neutralEco = useMemo(
    () => (needsNeutralEco ? computeNeutralEconomy(state) : null),
    [needsNeutralEco, state]
  );

  if (!selectedHex) {
    return (
      <aside className="w-[352px] lg:w-[376px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto">
        <div className="p-4 border-b border-[#2A3441]">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">Тактический инспектор</h2>
          <p className="text-xs text-[#8B98A8] mt-1 leading-relaxed">
            ЛКМ (или рамка / Shift+ЛКМ) — выбор гекса или нескольких отрядов. ПКМ — движение/атака, меню застройки или перетягивание карты (когда отряды не выбраны).
          </p>
        </div>

        <div className="p-4 border-b border-[#2A3441] space-y-2 text-xs">
          <div className="font-semibold text-[#E6EDF3]">Экономика и уклад</div>
          <div className="text-[#8B98A8] leading-relaxed">
            • На руинах городов строятся Утилизаторы — они дают кредиты, железо, нефть и редкоземельные.
          </div>
          <div className="text-[#8B98A8] leading-relaxed">
            • Тир города зависит от числа и разнообразия служб: он открывает высокий УЖ, но требует угля и топлива.
          </div>
          <div className="text-[#8B98A8] leading-relaxed">
            • Реки вдоль границ гексов бесплатно питают города и фермы, а водокачки качают из них воду в склад.
          </div>
        </div>

        <div className="p-4 space-y-2 flex-1">
          <div className="text-xs font-semibold text-[#E6EDF3]">Журнал событий</div>
          {state.log.length === 0 ? (
            <div className="text-xs text-[#64748B]">Событий пока нет.</div>
          ) : (
            <ul className="space-y-1.5 text-xs text-[#8B98A8]">
              {[...state.log].reverse().map((entry, idx) => (
                <li key={idx} className="pb-1.5 border-b border-[#2A3441]/50 last:border-b-0">
                  {entry}
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>
    );
  }

  const [hx, hy] = selectedHex;
  const k = hexKey(hx, hy);
  const tile = state.tiles[hy * state.width + hx];
  const village = state.villages.find((v) => v.x === hx && v.y === hy);
  const isVisible = visible.has(k) || tile.owner === viewerFaction || Boolean(village);
  const city = state.cities.find((c) => c.x === hx && c.y === hy);
  const regionCity = tile.regionCityId
    ? state.cities.find((c) => c.id === tile.regionCityId) ?? null
    : null;
  const detMap = computeDetection(state, viewerFaction);
  const unitOnTile = state.units.find(
    (u) =>
      u.carriedBy === null &&
      u.x === hx &&
      u.y === hy &&
      (u.owner === viewerFaction || (detMap.get(u.id)?.level ?? 0) >= 1)
  );
  const activeUnit =
    (selectedUnitIds.length > 0
      ? state.units.find(
          (u) =>
            selectedUnitIds.includes(u.id) &&
            u.carriedBy === null &&
            u.x === hx &&
            u.y === hy &&
            (u.owner === viewerFaction || (detMap.get(u.id)?.level ?? 0) >= 1)
        ) ??
        state.units.find(
          (u) =>
            u.id === selectedUnitIds[0] &&
            u.carriedBy === null &&
            (u.owner === viewerFaction || (detMap.get(u.id)?.level ?? 0) >= 1)
        )
      : undefined) ?? unitOnTile;

  const logi = logistics.hexes[k];
  const stockpile = state.stockpiles[state.currentFaction];
  const privStock = getPrivateStockpile(state, state.currentFaction);
  const autoProcure = isAutoProcureEnabled(state, state.currentFaction);
  const isOwnedByCurrent = tile.owner === state.currentFaction;

  const riverSet = new Set(state.riverEdges);
  const onRiver = tileHasRiver(riverSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const waterPumpSrc = getWaterPumpSource(state, tile, riverSet);
  const ruinsRem = ruinsTotal(tile.ruins);
  const hasBuildingType = (bt: HexBuildingType) =>
    tile.buildings.some((b) => b.type === bt) ||
    tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === bt);

  const autoRoadPlan =
    canAct &&
    isOwnedByCurrent &&
    !city &&
    tile.terrain !== 0 &&
    tile.terrain !== 6
      ? findAutoRoadPlan(state, tile.x, tile.y, state.currentFaction, buildMaterial)
      : { pathTiles: [], neededTiles: [], cost: {} };

  const regSnap = city
    ? economy.regions.find((r) => r.cityId === city.id) ?? null
    : regionCity
      ? economy.regions.find((r) => r.cityId === regionCity.id) ?? null
      : null;

  const waterFarmBonus = economy.waterRatio >= 1 ? 1.3 : 0.85;

  const renderMaterialSelector = (compactLabel = false) => (
    <div className="flex items-center justify-between gap-2 text-[11px]">
      <span className="text-[#8B98A8] shrink-0">
        {compactLabel ? 'Материал:' : 'Материал стройки:'}
      </span>
      <div className="flex items-center gap-1 whitespace-nowrap">
        <button
          type="button"
          onClick={() => onChangeBuildMaterial('timber')}
          className={`px-2 py-0.5 rounded font-mono-tabular border transition-colors ${
            buildMaterial === 'timber'
              ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
              : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
          }`}
          title="Строительство из древесины (в 3 раза дольше)"
        >
          Дерево (×3 х.)
        </button>
        <button
          type="button"
          onClick={() => onChangeBuildMaterial('steel')}
          className={`px-2 py-0.5 rounded font-mono-tabular border transition-colors ${
            buildMaterial === 'steel'
              ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
              : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
          }`}
          title="Строительство из стали (стандартный срок)"
        >
          Сталь
        </button>
      </div>
    </div>
  );

  const villageHasRoadNear = village
    ? hasAnyRoadEdge(state.roadEdges, village.x, village.y, state.width, state.height) ||
      getNeighbors(village.x, village.y, state.width, state.height).some(([nx, ny]) =>
        hasAnyRoadEdge(state.roadEdges, nx, ny, state.width, state.height)
      )
    : false;
  const villagePartnerCity = village
    ? getVillageTradePartnerMap(state).get(village.id) ?? null
    : null;

  return (
    <aside className="w-[352px] lg:w-[376px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto">
      {selectedUnitsList.length > 1 && (
        <div className="p-3.5 border-b border-[#2A3441] bg-[#16202A] space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-[#38BDF8]">
              Выбрано отрядов: {selectedUnitsList.length}
            </span>
            {onSelectUnits && (
              <button
                type="button"
                onClick={() => onSelectUnits([])}
                className="text-[11px] text-[#8B98A8] hover:text-[#E6EDF3]"
              >
                Снять выбор
              </button>
            )}
          </div>
          <div className="text-[10.5px] text-[#8B98A8]">
            ПКМ по гексу или врагу — общий приказ группе. Shift+ЛКМ — добавить/убрать отряд.
          </div>
          <div className="space-y-1 max-h-36 overflow-y-auto">
            {selectedUnitsList.map((su) => {
              const sm = getUnitModel(state, su);
              return (
                <button
                  key={su.id}
                  type="button"
                  onClick={() => onSelectUnits?.([su.id], [su.x, su.y])}
                  className="w-full px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#38BDF8] flex items-center justify-between gap-2 text-[11px] text-left"
                >
                  <span className="text-[#E6EDF3] truncate">
                    {su.isHq ? '★ ' : ''}
                    {sm.name} #{su.id}
                  </span>
                  <span className="font-mono-tabular text-[#8B98A8] shrink-0">
                    {su.size}/{sm.fullSize} · ОД {su.mv.toFixed(1)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Hex Header */}
      <div className="p-4 border-b border-[#2A3441]">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">
            {city ? city.name : village ? `Деревня ${village.name}` : TERRAIN_NAMES[tile.terrain]}
          </h2>
          <span className="font-mono-tabular text-xs text-[#8B98A8]">
            [{hx}, {hy}]
          </span>
        </div>
        <div className="mt-1 text-xs text-[#8B98A8] flex flex-wrap items-center gap-x-2">
          <span>
            {tile.owner >= 0
              ? FACTION_NAMES[tile.owner]
              : village
                ? 'Вне контроля (вольное поселение)'
                : 'Нейтральная зона'}
          </span>
          {regionCity && !city && (
            <>
              <span>·</span>
              <span>Регион {regionCity.name}</span>
            </>
          )}
          <span>·</span>
          <span>{ROAD_META[tile.road].name}</span>
          {TERRAIN_FERTILITY[tile.terrain] > 0 && (
            <>
              <span>·</span>
              <span>Плодор. {Math.round(TERRAIN_FERTILITY[tile.terrain] * 100)}%</span>
            </>
          )}
          {onRiver && (
            <>
              <span>·</span>
              <span className="text-[#38BDF8]">Река у края</span>
            </>
          )}
          {!onRiver && onSea && tile.terrain !== 0 && (
            <>
              <span>·</span>
              <span className="text-[#38BDF8]">Берег моря</span>
            </>
          )}
          {ruinsRem > 0 && (
            <>
              <span>·</span>
              <span className="text-[#D97706]">Руины</span>
            </>
          )}
        </div>
      </div>

      {/* Fogged info */}
      {!isVisible && (
        <div className="p-4 text-xs text-[#8B98A8]">
          Сектор скрыт туманом войны. Продвиньте отряды или постройте форпост для разведки.
        </div>
      )}

      {isVisible && (
        <>
          {/* Free Village Panel */}
          {village && (
            <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
              <div className="flex items-center justify-between text-xs">
                <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                  <Users className="w-3.5 h-3.5 text-[#D4A373]" />
                  <span>{tile.owner >= 0 ? 'Поселение (под контролем)' : 'Свободная деревня'}</span>
                </span>
                <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                  {formatPop(village.pop)} чел.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8]">Уровень жизни</div>
                  <div className="font-mono-tabular font-semibold text-[#E6EDF3]">
                    {village.qol}/100
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                  <div className="text-[#8B98A8]">Связь дорогой</div>
                  <div
                    className={`font-semibold ${
                      villageHasRoadNear ? 'text-[#22C55E]' : 'text-[#8B98A8]'
                    }`}
                  >
                    {villageHasRoadNear ? 'Есть (+дальность)' : 'Нет (R=9)'}
                  </div>
                </div>
              </div>
              <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2">
                <span className="text-[#8B98A8]">Автоторговля (частн.):</span>
                <span className={villagePartnerCity ? 'text-[#22C55E] font-medium' : 'text-[#8B98A8]'}>
                  {villagePartnerCity ? `с г. ${villagePartnerCity.name}` : 'Вне торгового радиуса'}
                </span>
              </div>
              <div className="text-[11px] text-[#8B98A8] leading-relaxed">
                {village.lastMigrationOut > 0 ? (
                  <span className="text-[#22C55E]">
                    Отток за ход: −{formatPop(village.lastMigrationOut)} чел. → {village.lastTargetCityName}
                  </span>
                ) : (
                  <span>
                    Миграции нет. Создайте вакансии в городе и подведите дорогу рядом с деревней, чтобы люди переселялись.
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Unit Block */}
          {activeUnit && activeUnit.x === hx && activeUnit.y === hy && (() => {
            const detInfo = detMap.get(activeUnit.id);
            const isMaskedIntel =
              activeUnit.owner !== viewerFaction && (detInfo?.level ?? 0) === 1;
            const model = getUnitModel(state, activeUnit);

            if (isMaskedIntel) {
              const h = deterministicUnitHash(activeUnit.id, state.turn, viewerFaction);
              const lo = roundToStep(
                activeUnit.size * (0.65 + h * 0.15),
                model.step,
                model.step,
                model.fullSize
              );
              const hi = roundToStep(
                Math.max(lo + model.step, activeUnit.size * (1.15 + h * 0.2)),
                model.step,
                model.step,
                model.fullSize
              );
              return (
                <div className="p-4 border-b border-[#2A3441] space-y-2 bg-[#1B242E]">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[#E6EDF3]">
                      Контакт [?]: {UNIT_DEFS[activeUnit.type].name}
                    </span>
                    <span className="font-mono-tabular text-xs text-[#F59E0B]">
                      ~{lo}–{hi}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8B98A8]">
                    Принадлежность: {getFactionName(activeUnit.owner, state.banditGangs)}
                  </div>
                  <div className="text-[11px] text-[#8B98A8] leading-relaxed">
                    Частичная разведка ({detInfo?.reconScore ?? 0} / маскир. {detInfo?.conceal ?? 1}). Подведите разведчиков или штаб ближе для раскрытия точной численности и модели.
                  </div>
                </div>
              );
            }

            const isRaider = isRaiderOwner(activeUnit.owner);
            const maxAp = getUnitMaxAp(activeUnit, model);
            const stageCost = maxAp / STAGES_AT_FULL_AP;
            const estStages = activeUnit.mv > 0.01 ? Math.ceil(activeUnit.mv / stageCost) : 0;
            const entrenchCap = getEntrenchCap(tile, model);
            const cmdEff = getUnitCmdEff(state, activeUnit);
            const inSupply = isRaider
              ? activeUnit.food > 0.01 && (model.fuelPerMove <= 0 || activeUnit.fuel > 0.01)
              : (logistics.hexes[k]?.inSupply ?? false);
            const exposed = isUnitExposed(state, activeUnit, inSupply);
            const supCap = isRaider
              ? getRaiderSupplyCap(model, activeUnit)
              : Number(
                  (model.supplyCapacity * (activeUnit.size / Math.max(1, model.fullSize))).toFixed(1)
                );
            const raiderSupplyPct = isRaider
              ? Math.round(getRaiderSupplyFrac(model, activeUnit) * 100)
              : 0;
            const raiderTurnsLeft =
              isRaider && activeUnit.raiderResupplying
                ? getRaiderResupplyTurnsLeft(model, activeUnit)
                : 0;
            const stepsNow = Math.round(activeUnit.size / Math.max(1, model.step));
            const stepsFull = Math.round(model.fullSize / Math.max(1, model.step));

            const isOwnActive = canAct && activeUnit.owner === state.currentFaction;
            const linkedHq =
              activeUnit.hqId !== null
                ? state.units.find((h) => h.id === activeUnit.hqId && h.isHq) ?? null
                : null;
            const attachedSubs = activeUnit.isHq
              ? state.units.filter((u) => activeUnit.attachedIds.includes(u.id))
              : [];
            const availableHqs =
              isOwnActive && !activeUnit.isHq
                ? state.units.filter(
                    (h) =>
                      h.isHq &&
                      h.owner === activeUnit.owner &&
                      h.carriedBy === null &&
                      h.id !== activeUnit.hqId &&
                      h.attachedIds.length < HQ_MAX_ATTACHED
                  )
                : [];

            const mergeTargets =
              isOwnActive && !activeUnit.isHq && activeUnit.cargoUnitId === null
                ? state.units.filter((t) => {
                    if (
                      t.id === activeUnit.id ||
                      t.owner !== activeUnit.owner ||
                      t.carriedBy !== null ||
                      t.modelId !== activeUnit.modelId ||
                      hexDistance(activeUnit.x, activeUnit.y, t.x, t.y, state.width) > 1
                    ) {
                      return false;
                    }
                    return t.size < model.fullSize;
                  })
                : [];

            const inOwnCity = state.cities.some(
              (c) => c.x === activeUnit.x && c.y === activeUnit.y && c.owner === activeUnit.owner
            );
            const refitCandidates =
              isOwnActive && inOwnCity && !activeUnit.attacked
                ? getAllFactionModels(state, activeUnit.owner).filter(
                    (m) => m.chassis === activeUnit.type && m.id !== activeUnit.modelId
                  )
                : [];

            return (
              <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#E6EDF3] truncate">
                      {activeUnit.isHq ? '★ Штаб · ' : ''}
                      {model.name}{' '}
                      <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] font-normal">
                        Mk.{model.designVersion}
                      </span>
                    </div>
                    <div className="text-[10.5px] font-mono-tabular text-[#8B98A8] mt-0.5">
                      Состав: <span className="text-[#E6EDF3] font-semibold">{activeUnit.size}/{model.fullSize}</span> ({stepsNow}/{stepsFull} ш.)
                      {activeUnit.owner !== viewerFaction && (
                        <span
                          style={
                            isRaider
                              ? { color: getFactionColor(activeUnit.owner, state.banditGangs) }
                              : undefined
                          }
                          className={isRaider ? '' : 'text-[#8B98A8]'}
                        >
                          {' · '}
                          {getFactionName(activeUnit.owner, state.banditGangs)}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="text-right font-mono-tabular shrink-0">
                    <div className="text-xs font-semibold text-[#E6EDF3]">
                      ОД {activeUnit.mv.toFixed(1)}/{maxAp}
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      {estStages} ст. ({stageCost.toFixed(1)}/ст.)
                    </div>
                  </div>
                </div>

                {/* Morale / Readiness / Experience / Entrenchment */}
                <div className="grid grid-cols-4 gap-1.5 text-[10.5px] font-mono-tabular">
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Мораль</div>
                    <div className={activeUnit.morale < 40 ? 'text-[#EF4444] font-semibold' : 'text-[#22C55E] font-semibold'}>
                      {Math.round(activeUnit.morale)}%
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Боегот.</div>
                    <div className={activeUnit.readiness < 15 ? 'text-[#EF4444] font-semibold' : 'text-[#E6EDF3] font-semibold'}>
                      {Math.round(activeUnit.readiness)}%
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Опыт</div>
                    <div className="text-[#E08A3C] font-semibold">
                      {Math.round(activeUnit.experience)}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                    <div className="text-[#64748B] text-[9.5px]">Окопы</div>
                    <div className="text-[#E6EDF3] font-semibold">
                      {activeUnit.entrenchment}/{entrenchCap}
                    </div>
                  </div>
                </div>

                {/* Combat stats & Supply buffers */}
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1 text-[10.5px] font-mono-tabular">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8B98A8]">
                      Атк {model.softAtk}/{model.hardAtk} · Прб {model.penetration} · Брн {model.armor > 0 ? model.armor : `${Math.round(model.softArmor * 100)}%`}
                    </span>
                    <span className="text-[#CBD5E1]">
                      Дл {model.range} · Рзв {model.recon}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-1 border-t border-[#2A3441]/60">
                    <span className="text-[#CBD5E1]">
                      Еда {activeUnit.food.toFixed(1)} · БП {activeUnit.ammo.toFixed(1)}
                      {model.fuelPerMove > 0 ? ` · Топл ${activeUnit.fuel.toFixed(1)}` : ''} /{supCap}
                    </span>
                    {isRaider ? (
                      <span
                        className={
                          activeUnit.raiderResupplying
                            ? 'text-[#F59E0B]'
                            : inSupply
                              ? 'text-[#22C55E]'
                              : 'text-[#EF4444]'
                        }
                      >
                        {activeUnit.raiderResupplying
                          ? `Пополнение (~${raiderTurnsLeft} х.)`
                          : inSupply
                            ? `Снабж. ${raiderSupplyPct}%`
                            : 'Вне снабж.'}
                      </span>
                    ) : (
                      <span className={inSupply ? 'text-[#22C55E]' : 'text-[#EF4444]'}>
                        {inSupply ? 'Снабж. OK' : 'Вне снабж.'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Status Alerts */}
                {(activeUnit.morale < 40 || activeUnit.readiness < 15 || activeUnit.breakthrough === 2 || exposed) && (
                  <div className="space-y-1 text-[10.5px]">
                    {activeUnit.morale < 40 && (
                      <div className="text-[#F59E0B] flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Отряд подавлен (мораль &lt; 40%): штраф прорыва</span>
                      </div>
                    )}
                    {activeUnit.readiness < 15 && (
                      <div className="text-[#EF4444] flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Боеготовность &lt; 15%: не может атаковать</span>
                      </div>
                    )}
                    {activeUnit.breakthrough === 2 && (
                      <div className="text-[#22C55E]">Развитие прорыва (+2 ОД получено в бою)</div>
                    )}
                    {exposed && (
                      <div className="text-[#EF4444] flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span>Уязвим к ПТ (броня в прорыве без пехоты/снабжения: ×1.5 урон)</span>
                      </div>
                    )}
                  </div>
                )}

                {/* Command & HQ Block / Raider Supply Status */}
                {isRaider ? (
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between">
                      <span className="text-[#8B98A8]">Режим отряда:</span>
                      <span
                        className="font-semibold"
                        style={{
                          color: activeUnit.raiderResupplying
                            ? '#F59E0B'
                            : getFactionColor(activeUnit.owner, state.banditGangs),
                        }}
                      >
                        {activeUnit.raiderResupplying
                          ? `Стоянка · пополнение (~${raiderTurnsLeft} х.)`
                          : `В походе (${raiderSupplyPct}% запаса)`}
                      </span>
                    </div>
                    <div className="text-[10px] text-[#64748B]">
                      Тяготеет к деревням, соперничает с другими бандами и уходит в новые земли при истощении припасов.
                    </div>
                  </div>
                ) : (
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="text-[#8B98A8]">
                      Управление:{' '}
                      <span className={`font-mono-tabular font-semibold ${cmdEff >= 0.85 ? 'text-[#22C55E]' : cmdEff >= 0.75 ? 'text-[#F59E0B]' : 'text-[#EF4444]'}`}>
                        {Math.round(cmdEff * 100)}%
                      </span>
                    </span>
                    {!activeUnit.isHq && (
                      <span className="text-[10.5px] text-[#64748B]">
                        {linkedHq
                          ? `Штаб #${linkedHq.id} (${hexDistance(activeUnit.x, activeUnit.y, linkedHq.x, linkedHq.y, state.width)} г.)`
                          : 'Без штаба'}
                      </span>
                    )}
                  </div>

                  {activeUnit.isHq && (
                    <div className="space-y-1 pt-1 border-t border-[#2A3441]/60">
                      <div className="text-[10.5px] text-[#8B98A8] flex justify-between">
                        <span>Приписанные отряды:</span>
                        <span className="font-mono-tabular text-[#FACC15]">
                          {attachedSubs.length}/{HQ_MAX_ATTACHED}
                        </span>
                      </div>
                      {attachedSubs.length === 0 ? (
                        <div className="text-[10px] text-[#64748B]">
                          Выберите отряд и нажмите «В штаб» (или перетяните Alt+ЛКМ на штаб) для привязки.
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {attachedSubs.map((sub) => {
                            const sm = getUnitModel(state, sub);
                            const dist = hexDistance(activeUnit.x, activeUnit.y, sub.x, sub.y, state.width);
                            const se = Math.round(getUnitCmdEff(state, sub) * 100);
                            return (
                              <div key={sub.id} className="flex items-center justify-between gap-2 text-[10.5px]">
                                <span className="text-[#E6EDF3] truncate">
                                  {sm.name} ({dist} г. · {se}%)
                                </span>
                                {isOwnActive && (
                                  <button
                                    type="button"
                                    onClick={() => onDispatch({ type: 'DETACH_UNIT', unitId: sub.id })}
                                    className="px-1.5 py-0.5 rounded border border-[#2A3441] text-[#F87171] hover:border-[#EF4444] shrink-0"
                                  >
                                    Откреп.
                                  </button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {isOwnActive && !activeUnit.isHq && (
                    <div className="space-y-1 pt-1 border-t border-[#2A3441]/60">
                      {linkedHq && (
                        <button
                          type="button"
                          onClick={() => onDispatch({ type: 'DETACH_UNIT', unitId: activeUnit.id })}
                          className="w-full py-1 px-2 rounded border border-[#2A3441] bg-[#182028] hover:border-[#EF4444] text-[10.5px] text-[#F87171]"
                        >
                          Открепиться от штаба #{linkedHq.id}
                        </button>
                      )}
                      {availableHqs.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {availableHqs.map((hq) => (
                            <button
                              key={hq.id}
                              type="button"
                              onClick={() =>
                                onDispatch({ type: 'ATTACH_UNIT', unitId: activeUnit.id, hqId: hq.id })
                              }
                              className="px-2 py-1 rounded border border-[#2A3441] bg-[#182028] hover:border-[#FACC15] text-[10.5px] text-[#E6EDF3]"
                            >
                              В штаб #{hq.id} ({hexDistance(activeUnit.x, activeUnit.y, hq.x, hq.y, state.width)} г. · {hq.attachedIds.length}/{HQ_MAX_ATTACHED})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                )}

                {/* Merge Units */}
                {mergeTargets.length > 0 && (
                  <div className="space-y-1">
                    {mergeTargets.map((target) => (
                      <button
                        key={target.id}
                        type="button"
                        onClick={() =>
                          onDispatch({
                            type: 'MERGE_UNITS',
                            fromId: activeUnit.id,
                            toId: target.id,
                          })
                        }
                        className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[11px] text-[#E6EDF3] text-left"
                      >
                        Объединить с #{target.id} ({target.size}/{model.fullSize})
                      </button>
                    ))}
                  </div>
                )}

                {/* Refit in Own City */}
                {refitCandidates.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-[#2A3441]/70">
                    <div className="text-[10.5px] text-[#8B98A8]">
                      Переоснащение в городе (−15 боегот.):
                    </div>
                    {refitCandidates.map((nm) => {
                      const rCost = getRefitCost(model, nm, activeUnit.size);
                      const refitCity =
                        state.cities.find(
                          (c) =>
                            c.x === activeUnit.x &&
                            c.y === activeUnit.y &&
                            c.owner === activeUnit.owner
                        ) ??
                        inspectedRegionCity ??
                        undefined;
                      const proc = resolveCostWithProcurement(
                        stockpile,
                        privStock,
                        rCost,
                        autoProcure,
                        refitCity
                      );
                      return (
                        <button
                          key={nm.id}
                          type="button"
                          disabled={!proc.affordable}
                          onClick={() =>
                            onDispatch({
                              type: 'REFIT_UNIT',
                              unitId: activeUnit.id,
                              newModelId: nm.id,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-50 text-left space-y-0.5"
                        >
                          <div className="text-[11px] font-medium text-[#E6EDF3]">
                            → {nm.name} (Mk.{nm.designVersion})
                          </div>
                          <CostLabel cost={rCost} stockpile={stockpile} compact />
                        </button>
                      );
                    })}
                  </div>
                )}

                {isOwnActive && activeUnit.type === 'art' && (() => {
                  const artTargets = state.units.filter((other) => {
                    if (other.owner === activeUnit.owner || other.carriedBy !== null) return false;
                    const det = detMap.get(other.id);
                    if ((det?.level ?? 0) < 1) return false;
                    return hexDistance(activeUnit.x, activeUnit.y, other.x, other.y, state.width) <= model.range;
                  });
                  const canShoot = activeUnit.mv > 0.001 && activeUnit.ammo > 0.01 && activeUnit.readiness >= 15;
                  return (
                    <div className="pt-1 space-y-1.5 border-t border-[#2A3441]/70">
                      <div className="text-[11px] font-medium text-[#E08A3C]">
                        Артиллерийский обстрел (дист. ≤ {model.range}, без вступления в бой)
                      </div>
                      <div className="text-[10px] text-[#8B98A8]">
                        Без ответных потерь, если у обстреливаемой цели нет артиллерии.
                      </div>
                      {artTargets.length === 0 ? (
                        <div className="text-[10.5px] text-[#64748B]">
                          В радиусе обстрела обнаруженных целей нет.
                        </div>
                      ) : (
                        <div className="space-y-1">
                          {artTargets.map((tgt) => {
                            const detLevel = detMap.get(tgt.id)?.level ?? 0;
                            const tgtModel = getUnitModel(state, tgt);
                            const hasArt = detLevel === 2 && tgt.type === 'art';
                            const d = hexDistance(activeUnit.x, activeUnit.y, tgt.x, tgt.y, state.width);
                            return (
                              <div
                                key={tgt.id}
                                className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[11px]"
                              >
                                <div className="min-w-0">
                                  <div className="text-[#E6EDF3] truncate">
                                    {detLevel === 2 ? tgtModel.name : `${UNIT_DEFS[tgt.type].name} [?]`} [{tgt.x},{tgt.y}]
                                  </div>
                                  <div className={`text-[10px] ${hasArt ? 'text-[#F59E0B]' : 'text-[#22C55E]'}`}>
                                    {d} г. · {hasArt ? 'Контрбатарейный ответ!' : 'Потери 0 (нет артиллерии)'}
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  disabled={!canShoot}
                                  onClick={() =>
                                    onDispatch({
                                      type: 'ATTACK_UNIT',
                                      attackerId: activeUnit.id,
                                      defenderId: tgt.id,
                                    })
                                  }
                                  className="px-2 py-1 rounded bg-[#E08A3C] text-[#0F1419] font-semibold text-[10.5px] hover:bg-[#EB9B52] disabled:opacity-40 shrink-0"
                                >
                                  Обстрелять
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}

              </div>
            );
          })()}

          {/* Logistics Hex Telemetry */}
          {tile.owner === viewerFaction && logi && (() => {
            const localEntries = Object.entries(tile.localStock ?? {}).filter(
              ([, v]) => (v ?? 0) > 0.05
            ) as [PhysicalResourceKey, number][];
            const nodeKindLabel =
              logi.supplyNodeKind === 'city'
                ? 'Город'
                : logi.supplyNodeKind === 'hq'
                  ? 'Штаб'
                  : logi.supplyNodeKind === 'depot'
                    ? 'Депо'
                    : logi.supplyNodeKind === 'outpost'
                      ? 'Форпост'
                      : null;
            return (
              <div className="p-4 border-b border-[#2A3441] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#E6EDF3]">Логистика сектора</span>
                  <span
                    className={`font-mono-tabular text-xs font-semibold ${
                      logi.availableLis <= 0
                        ? 'text-[#EF4444]'
                        : logi.isBottleneck
                          ? 'text-[#F59E0B]'
                          : 'text-[#22C55E]'
                    }`}
                  >
                    {Math.round(logi.efficiency * 100)}% поток
                    {logi.loadRatio !== undefined && logi.availableLis > 0
                      ? ` · нагр. ${Math.round(logi.loadRatio * 100)}%`
                      : ''}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 text-xs">
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                    <div className="text-[#8B98A8] text-[10px]">Пропускн.</div>
                    <div className="font-mono-tabular font-semibold text-[#E6EDF3]">
                      {logi.availableLis}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                    <div className="text-[#8B98A8] text-[10px]">От столицы</div>
                    <div
                      className={`font-mono-tabular font-semibold ${
                        logi.storageDeliveryLis <= 0 ? 'text-[#EF4444]' : 'text-[#22C55E]'
                      }`}
                    >
                      {logi.storageDeliveryLis}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                    <div className="text-[#8B98A8] text-[10px]">Нагрузка</div>
                    <div
                      className={`font-mono-tabular font-semibold ${
                        logi.isBottleneck ? 'text-[#EF4444]' : 'text-[#E6EDF3]'
                      }`}
                    >
                      {logi.usedLis}
                    </div>
                  </div>
                </div>
                {nodeKindLabel && (
                  <div className="text-[11px] text-[#8B98A8] flex items-center justify-between">
                    <span>Узел снабжения:</span>
                    <span className="font-medium text-[#38BDF8]">{nodeKindLabel}</span>
                  </div>
                )}
                {localEntries.length > 0 && (
                  <div className="p-2 rounded border border-[#F59E0B]/40 bg-[#F59E0B]/10 space-y-1">
                    <div className="text-[10.5px] font-medium text-[#F59E0B]">
                      Буфер на объекте (ожидает вывоза по сети):
                    </div>
                    <div className="flex flex-wrap gap-1.5 font-mono-tabular text-[10.5px] text-[#E6EDF3]">
                      {localEntries.map(([rk, amt]) => (
                        <span
                          key={rk}
                          className="px-1.5 py-0.5 rounded bg-[#141A21] border border-[#2A3441]"
                        >
                          {getPhysicalResourceShort(rk)}: {amt.toFixed(1)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {logi.supplyRouteCut && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#EF4444]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Маршрут снабжения перерезан: грузы и подвоз заблокированы.</span>
                  </div>
                )}
                {tile.road === 0 && !city && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#F59E0B]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      Бездорожье: логистика резко ослаблена (дальность 3–4 гекса). Протяните дорогу.
                    </span>
                  </div>
                )}
                {logi.isBottleneck && (
                  <div className="flex items-start gap-1.5 text-[11px] text-[#F59E0B]">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>Узкое место! Улучшите дорогу или постройте рядом Автобазу.</span>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Active Construction Projects on Hex */}
          {(tile.roadProject || tile.buildingProjects.length > 0) && (
            <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#F59E0B]">
                <Clock className="w-3.5 h-3.5" />
                <span>Идёт строительство</span>
              </div>

              {tile.roadProject && (() => {
                const rp = tile.roadProject;
                const matPct = rp.materialsTotal > 0 ? Math.min(100, Math.round((rp.materialsDelivered / rp.materialsTotal) * 100)) : 100;
                const stalled =
                  Boolean(rp.waitingForMaterials || rp.stalledReason) ||
                  (!rp.engineerCarried &&
                    !rp.fundedByPool &&
                    (logi?.storageDeliveryLis ?? 0) <= 0 &&
                    rp.materialsDelivered < rp.materialsTotal);
                const reqEntries = Object.entries(rp.requiredMaterials ?? {}).filter(
                  ([, v]) => (v ?? 0) > 0
                ) as [PhysicalResourceKey, number][];
                return (
                  <div className="p-2.5 rounded border border-[#2A3441] bg-[#141A21] space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#E6EDF3]">
                        {ROAD_META[rp.targetRoad ?? 1].name}
                        {rp.ownership === 'private' && (
                          <span className="ml-1.5 text-[11px] text-[#FACC15]">(частн.)</span>
                        )}
                      </span>
                      {canAct && rp.faction === state.currentFaction && !rp.fundedByPool && (
                        <button
                          type="button"
                          onClick={() =>
                            onDispatch({
                              type: 'CANCEL_HEX_PROJECT',
                              x: hx,
                              y: hy,
                              projectKind: 'road',
                            })
                          }
                          className="text-[#8B98A8] hover:text-[#EF4444] flex items-center gap-0.5 text-[11px]"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Отмена</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#8B98A8]">
                      <span className="flex items-center gap-1">
                        <Truck className="w-3 h-3 text-[#E08A3C]" />
                        {rp.fundedByPool
                          ? 'Региональный пул (подрядчик)'
                          : `Доставка: ${rp.materialsDelivered}/${rp.materialsTotal}`}
                      </span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        Ход {rp.turnsDone}/{rp.turnsTotal}
                      </span>
                    </div>
                    {reqEntries.length > 0 && !rp.fundedByPool && (
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono-tabular text-[#8B98A8]">
                        {reqEntries.map(([rk, need]) => {
                          const deliv = rp.deliveredMaterials?.[rk] ?? 0;
                          const res = rp.reservedMaterials?.[rk] ?? 0;
                          return (
                            <span
                              key={rk}
                              className={deliv >= need ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}
                            >
                              {getPhysicalResourceShort(rk)} {Math.round(deliv)}/{need}
                              {res > deliv ? ` (рез.${Math.round(res)})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                      <div
                        className={`h-full ${stalled ? 'bg-[#EF4444]' : rp.ownership === 'private' ? 'bg-[#FACC15]' : 'bg-[#22C55E]'}`}
                        style={{ width: `${matPct}%` }}
                      />
                    </div>
                    {(rp.waitingForMaterials || rp.stalledReason) && (
                      <div className="text-[10.5px] text-[#F59E0B]">
                        {rp.stalledReason ?? 'Ожидание подвоза материалов со склада сектора'}
                      </div>
                    )}
                  </div>
                );
              })()}

              {tile.buildingProjects.map((bp) => {
                const bDef = bp.buildingType ? HEX_BUILDING_DEFS[bp.buildingType] : null;
                const matPct = bp.materialsTotal > 0 ? Math.min(100, Math.round((bp.materialsDelivered / bp.materialsTotal) * 100)) : 100;
                const stalled =
                  Boolean(bp.waitingForMaterials || bp.stalledReason) ||
                  (!bp.fundedByPool &&
                    (logi?.storageDeliveryLis ?? 0) <= 0 &&
                    bp.materialsDelivered < bp.materialsTotal);
                const title =
                  bp.kind === 'upgrade' && bDef
                    ? `Модернизация: ${bDef.name} (Ур. ${bp.targetLevel})`
                    : bDef?.name ?? 'Объект';
                const reqEntries = Object.entries(bp.requiredMaterials ?? {}).filter(
                  ([, v]) => (v ?? 0) > 0
                ) as [PhysicalResourceKey, number][];
                return (
                  <div key={bp.id} className="p-2.5 rounded border border-[#2A3441] bg-[#141A21] space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-[#E6EDF3]">
                        {title}
                        {bp.material && (
                          <span className="ml-1.5 text-[10px] text-[#8B98A8]">
                            ({bp.material === 'timber' ? 'дерево' : 'сталь'})
                          </span>
                        )}
                        {bp.ownership === 'private' && (
                          <span className="ml-1.5 text-[11px] text-[#FACC15]">(частн.)</span>
                        )}
                      </span>
                      {canAct && bp.faction === state.currentFaction && !bp.fundedByPool && (
                        <button
                          type="button"
                          onClick={() =>
                            onDispatch({
                              type: 'CANCEL_HEX_PROJECT',
                              x: hx,
                              y: hy,
                              projectKind: 'building',
                              projectId: bp.id,
                            })
                          }
                          className="text-[#8B98A8] hover:text-[#EF4444] flex items-center gap-0.5 text-[11px]"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Отмена</span>
                        </button>
                      )}
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-[#8B98A8]">
                      <span className="flex items-center gap-1">
                        <Truck className="w-3 h-3 text-[#E08A3C]" />
                        {bp.fundedByPool
                          ? 'Региональный пул (подрядчик)'
                          : `Доставка: ${bp.materialsDelivered}/${bp.materialsTotal}`}
                      </span>
                      <span className="font-mono-tabular text-[#E6EDF3]">
                        Ход {bp.turnsDone}/{bp.turnsTotal}
                      </span>
                    </div>
                    {reqEntries.length > 0 && !bp.fundedByPool && (
                      <div className="flex flex-wrap gap-1.5 text-[10px] font-mono-tabular text-[#8B98A8]">
                        {reqEntries.map(([rk, need]) => {
                          const deliv = bp.deliveredMaterials?.[rk] ?? 0;
                          const res = bp.reservedMaterials?.[rk] ?? 0;
                          return (
                            <span
                              key={rk}
                              className={deliv >= need ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}
                            >
                              {getPhysicalResourceShort(rk)} {Math.round(deliv)}/{need}
                              {res > deliv ? ` (рез.${Math.round(res)})` : ''}
                            </span>
                          );
                        })}
                      </div>
                    )}
                    <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                      <div
                        className={`h-full ${
                          stalled ? 'bg-[#EF4444]' : bp.ownership === 'private' ? 'bg-[#FACC15]' : 'bg-[#22C55E]'
                        }`}
                        style={{ width: `${matPct}%` }}
                      />
                    </div>
                    {(bp.waitingForMaterials || bp.stalledReason) && (
                      <div className="text-[10.5px] text-[#F59E0B]">
                        {bp.stalledReason ?? 'Ожидание подвоза материалов со склада сектора'}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Road Construction Section */}
          {canAct && isOwnedByCurrent && !city && tile.terrain !== 0 && tile.terrain !== 6 && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                <Route className="w-3.5 h-3.5 text-[#E08A3C]" />
                <span>Протянуть дорогу</span>
              </div>
              {renderMaterialSelector(true)}
              <div className="grid grid-cols-1 gap-1.5">
                {([1, 2, 3] as RoadTier[]).map((tier) => {
                  const check = validateBuildRoad(
                    state,
                    tile,
                    tier,
                    state.currentFaction,
                    false,
                    buildMaterial
                  );
                  const resolvedRoad = resolveRoadMaterial(
                    stockpile,
                    tier,
                    buildMaterial,
                    privStock,
                    autoProcure
                  );
                  const canStart = check.ok || tile.owner === state.currentFaction;
                  return (
                    <button
                      key={tier}
                      type="button"
                      disabled={!canStart}
                      onClick={() => {
                        if (onStartRoadDrag) onStartRoadDrag(hx, hy, tier, resolvedRoad.material);
                        else
                          onDispatch({
                            type: 'BUILD_ROAD',
                            x: hx,
                            y: hy,
                            tier,
                            material: resolvedRoad.material,
                          });
                      }}
                      className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-xs font-medium text-[#E6EDF3] truncate">
                          {ROAD_META[tier].name}{' '}
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            · {resolvedRoad.buildTurns} х.
                            {resolvedRoad.autoSwitched && (
                              <span className="text-[#F59E0B]">
                                {' '}
                                [{resolvedRoad.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                          Спад −{ROAD_META[tier].baseDecay} Лог.
                        </span>
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                        <CostLabel cost={resolvedRoad.cost} stockpile={stockpile} compact />
                        {resolvedRoad.procurementCredits > 0 && (
                          <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                            рынок +{resolvedRoad.procurementCredits} Кр
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Ruins Deposit & Recycler (works both inside cities and on open map) */}
          {tile.ruins && (ruinsRem > 0 || tile.buildings.some((b) => b.type === 'recycler')) && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rotate-45 inline-block bg-[#D97706]" />
                  <span className="text-xs font-semibold text-[#E6EDF3]">
                    {city ? 'Городские руины (РН)' : 'Древние руины (РН)'}
                  </span>
                </div>
                <span className="font-mono-tabular text-xs text-[#8B98A8]">
                  {ruinsRem} / {tile.ruins.maxTotal}
                </span>
              </div>

              <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono-tabular">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Кред</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.credits ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Сталь</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.steel ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Топл</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.fuel ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">La</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.rare ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">H₂O</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.water ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">Еда</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.food ?? 0).toFixed(0)}</div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <div className="text-[10px] text-[#8B98A8]">HiTech</div>
                  <div className="text-[#E6EDF3] font-semibold">{(tile.ruins.hitech ?? 0).toFixed(0)}</div>
                </div>
              </div>

              {canAct && isOwnedByCurrent && ruinsRem > 0 && !city && !hasBuildingType('recycler') && (() => {
                const def = HEX_BUILDING_DEFS.recycler;
                const check = validateBuildOnHex(state, tile, 'recycler', state.currentFaction, undefined, buildMaterial);
                const preview = getHexBuildingPreview(state, tile, 'recycler', waterFarmBonus);
                const resolved = resolveHexBuildWithRoad(state, tile, def, buildMaterial, state.currentFaction);
                return (
                  <div className="space-y-1.5 pt-1">
                    {renderMaterialSelector(true)}
                    <button
                      type="button"
                      disabled={!check.ok}
                      title={check.reason ?? def.description}
                      onClick={() =>
                        onDispatch({
                          type: 'BUILD_HEX',
                          x: hx,
                          y: hy,
                          building: 'recycler',
                          material: resolved.material,
                        })
                      }
                      className="w-full px-3 py-2 rounded border border-[#E08A3C]/60 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-xs font-semibold text-[#E6EDF3] truncate">
                          {def.name}{' '}
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            · {resolved.buildTurns} х.
                            {resolved.autoSwitched && (
                              <span className="text-[#F59E0B]">
                                {' '}
                                [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                              </span>
                            )}
                            {resolved.roadPlan.neededTiles.length > 0 &&
                              ` + дор. (${resolved.roadPlan.neededTiles.length})`}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                          <Users className="w-3 h-3 text-[#64748B]" />
                          {preview.workers} раб.
                        </span>
                      </div>
                      <div className="flex items-start gap-2">
                        <span className="w-8 shrink-0 text-[10px] text-[#64748B] pt-0.5">Ход</span>
                        <FlowLabel flows={preview.flows} compact />
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                        <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                        {resolved.procurementCredits > 0 && (
                          <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                            рынок +{resolved.procurementCredits} Кр
                          </span>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })()}
            </div>
          )}

          {/* River / Coast Water Access (when no water deposit on hex) */}
          {!city && tile.terrain !== 0 && tile.terrain !== 6 && (onRiver || onSea) && tile.deposit?.type !== 'water' && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs font-semibold text-[#E6EDF3]">
                  <Droplets className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>{onRiver ? 'Река вдоль границы' : 'Выход к морю'}</span>
                </span>
                <span className="font-mono-tabular text-[11px] text-[#38BDF8]">
                  Неиссякаемо
                </span>
              </div>
              <p className="text-[11px] text-[#8B98A8] leading-snug">
                {onRiver
                  ? 'Даёт бесплатный полив фермам на этом гексе, но в общий склад вода без Водокачки не поступает.'
                  : 'Водокачка на побережье опресняет морскую воду прямо в общий склад.'}
              </p>

              {canAct && isOwnedByCurrent && waterPumpSrc && !hasBuildingType('water_pump') && (() => {
                const def = HEX_BUILDING_DEFS.water_pump;
                const check = validateBuildOnHex(state, tile, 'water_pump', state.currentFaction, undefined, buildMaterial);
                const preview = getHexBuildingPreview(state, tile, 'water_pump', waterFarmBonus);
                const resolved = resolveHexBuildWithRoad(state, tile, def, buildMaterial, state.currentFaction);
                return (
                  <div className="space-y-1.5">
                    {renderMaterialSelector(true)}
                    <button
                      type="button"
                      disabled={!check.ok}
                      title={check.reason ?? def.description}
                      onClick={() =>
                        onDispatch({
                          type: 'BUILD_HEX',
                          x: hx,
                          y: hy,
                          building: 'water_pump',
                          material: resolved.material,
                        })
                      }
                      className="w-full px-3 py-2 rounded border border-[#E08A3C]/60 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-xs font-semibold text-[#E6EDF3] truncate">
                          {def.name}{' '}
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            · {resolved.buildTurns} х.
                            {resolved.autoSwitched && (
                              <span className="text-[#F59E0B]">
                                {' '}
                                [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                              </span>
                            )}
                            {resolved.roadPlan.neededTiles.length > 0 &&
                              ` + дор. (${resolved.roadPlan.neededTiles.length})`}
                          </span>
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                          <Users className="w-3 h-3 text-[#64748B]" />
                          {preview.workers} раб.
                        </span>
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                        <FlowLabel flows={preview.flows} compact />
                      </div>
                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                        <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                        {resolved.procurementCredits > 0 && (
                          <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                            рынок +{resolved.procurementCredits} Кр
                          </span>
                        )}
                      </div>
                    </button>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Glacier Water Pump Option */}
          {canAct && isOwnedByCurrent && tile.terrain === 7 && !city && !hasBuildingType('glacier_water_pump') && (() => {
            const def = HEX_BUILDING_DEFS.glacier_water_pump;
            const preview = getHexBuildingPreview(state, tile, 'glacier_water_pump', waterFarmBonus);
            const check = validateBuildOnHex(state, tile, 'glacier_water_pump', state.currentFaction, undefined, buildMaterial);
            const resolved = resolveHexBuildWithRoad(state, tile, def, buildMaterial, state.currentFaction);
            return (
              <div className="p-4 border-b border-[#2A3441] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#E6EDF3]">Полярный ледник</span>
                  <span className="font-mono-tabular text-[11px] text-[#38BDF8]">
                    Неиссякаемо
                  </span>
                </div>
                <p className="text-[11px] text-[#8B98A8] leading-snug">
                  Ледниковая водокачка растапливает лёд и качает воду прямо в общий склад.
                </p>
                {renderMaterialSelector(true)}
                <button
                  type="button"
                  disabled={!check.ok}
                  title={check.reason ?? def.description}
                  onClick={() =>
                    onDispatch({
                      type: 'BUILD_HEX',
                      x: hx,
                      y: hy,
                      building: 'glacier_water_pump',
                      material: resolved.material,
                    })
                  }
                  className="w-full px-3 py-2 rounded border border-[#E08A3C]/60 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                    <span className="text-xs font-semibold text-[#E6EDF3] truncate">
                      {def.name}{' '}
                      <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                        · {resolved.buildTurns} х.
                        {resolved.autoSwitched && (
                          <span className="text-[#F59E0B]">
                            {' '}
                            [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                          </span>
                        )}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                      <Users className="w-3 h-3 text-[#64748B]" />
                      {preview.workers} раб.
                    </span>
                  </div>
                  <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                    <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                    <FlowLabel flows={preview.flows} compact />
                  </div>
                  <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                    <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                    <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                    {resolved.procurementCredits > 0 && (
                      <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                        рынок +{resolved.procurementCredits} Кр
                      </span>
                    )}
                  </div>
                </button>
              </div>
            );
          })()}

          {/* Forest Sawmill Option */}
          {canAct && isOwnedByCurrent && tile.terrain === 2 && !city && !hasBuildingType('sawmill') && (() => {
            const def = HEX_BUILDING_DEFS.sawmill;
            const preview = getHexBuildingPreview(state, tile, 'sawmill', waterFarmBonus);
            const check = validateBuildOnHex(state, tile, 'sawmill', state.currentFaction, undefined, buildMaterial);
            const resolved = resolveHexBuildWithRoad(state, tile, def, buildMaterial, state.currentFaction);
            return (
              <div className="p-4 border-b border-[#2A3441] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#E6EDF3]">Лесозаготовка</span>
                  <span className="font-mono-tabular text-[11px] text-[#8B98A8]">
                    {preview.factorsText}
                  </span>
                </div>
                {renderMaterialSelector(true)}
                <button
                  type="button"
                  disabled={!check.ok}
                  title={check.reason ?? def.description}
                  onClick={() =>
                    onDispatch({
                      type: 'BUILD_HEX',
                      x: hx,
                      y: hy,
                      building: 'sawmill',
                      material: resolved.material,
                    })
                  }
                  className="w-full px-3 py-2 rounded border border-[#E08A3C]/60 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                    <span className="text-xs font-semibold text-[#E6EDF3] truncate">
                      {def.name}{' '}
                      <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                        · {resolved.buildTurns} х.
                        {resolved.autoSwitched && (
                          <span className="text-[#F59E0B]">
                            {' '}
                            [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                          </span>
                        )}
                        {resolved.roadPlan.neededTiles.length > 0 &&
                          ` + дор. (${resolved.roadPlan.neededTiles.length})`}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                      <Users className="w-3 h-3 text-[#64748B]" />
                      {preview.workers} раб.
                    </span>
                  </div>
                  <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                    <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                    <FlowLabel flows={preview.flows} compact />
                  </div>
                  <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                    <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                    <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                    {resolved.procurementCredits > 0 && (
                      <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                        рынок +{resolved.procurementCredits} Кр
                      </span>
                    )}
                  </div>
                </button>
              </div>
            );
          })()}

          {/* Resource Deposit Section */}
          {tile.deposit && (
            <div className="p-4 border-b border-[#2A3441] space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rotate-45 inline-block"
                    style={{ backgroundColor: RAW_RESOURCE_META[tile.deposit.type].color }}
                  />
                  <span className="text-xs font-semibold text-[#E6EDF3]">
                    {RAW_RESOURCE_META[tile.deposit.type].name} ({RAW_RESOURCE_META[tile.deposit.type].symbol})
                  </span>
                </div>
                <span className="font-mono-tabular text-xs text-[#8B98A8]">
                  {tile.deposit.reserves} ост.
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <span className="text-[#8B98A8]">Запас: </span>
                  <span className="text-[#E6EDF3] font-medium">
                    {RICHNESS_LABELS[tile.deposit.richness]}
                  </span>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1">
                  <span className="text-[#8B98A8]">Добыча: </span>
                  <span
                    className={
                      tile.deposit.difficulty === 1
                        ? 'text-[#22C55E] font-medium'
                        : tile.deposit.difficulty === 3
                          ? 'text-[#F59E0B] font-medium'
                          : 'text-[#E6EDF3] font-medium'
                    }
                  >
                    {DIFFICULTY_LABELS[tile.deposit.difficulty]}
                  </span>
                </div>
              </div>

              {canAct && isOwnedByCurrent && !city && !hasBuildingType(RAW_RESOURCE_META[tile.deposit.type].extractor) && (
                (() => {
                  const extType = RAW_RESOURCE_META[tile.deposit.type].extractor;
                  const def = HEX_BUILDING_DEFS[extType];
                  const check = validateBuildOnHex(state, tile, extType, state.currentFaction, undefined, buildMaterial);
                  const preview = getHexBuildingPreview(state, tile, extType, waterFarmBonus);
                  const resolved = resolveHexBuildWithRoad(state, tile, def, buildMaterial, state.currentFaction);
                  return (
                    <div className="space-y-1.5 pt-1">
                      {renderMaterialSelector(true)}
                      <button
                        type="button"
                        disabled={!check.ok}
                        title={check.reason ?? `${def.description} (${preview.factorsText})`}
                        onClick={() =>
                          onDispatch({
                            type: 'BUILD_HEX',
                            x: hx,
                            y: hy,
                            building: extType,
                            material: resolved.material,
                          })
                        }
                        className="w-full px-3 py-2 rounded border border-[#E08A3C]/60 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className="text-xs font-semibold text-[#E6EDF3] truncate">
                            {def.name}{' '}
                            <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                              · {resolved.buildTurns} х.
                              {resolved.autoSwitched && (
                                <span className="text-[#F59E0B]">
                                  {' '}
                                  [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                                </span>
                              )}
                              {resolved.roadPlan.neededTiles.length > 0 &&
                                ` + дор. (${resolved.roadPlan.neededTiles.length})`}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                            <Users className="w-3 h-3 text-[#64748B]" />
                            {preview.workers} раб.
                          </span>
                        </div>
                        <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                          <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                          <FlowLabel flows={preview.flows} compact />
                        </div>
                        <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                          <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                          <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                          {resolved.procurementCredits > 0 && (
                            <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                              рынок +{resolved.procurementCredits} Кр
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                  );
                })()
              )}
            </div>
          )}

          {/* Existing Hex Building Cards */}
          {tile.buildings.length > 0 && (
            <div className="divide-y divide-[#2A3441] border-b border-[#2A3441]">
              {canAct &&
                isOwnedByCurrent &&
                tile.buildings.some(
                  (b) =>
                    (b.ownership === 'public' && b.level < MAX_HEX_LEVEL) ||
                    (b.ownership === 'private' &&
                      tile.buildings.some(
                        (o) =>
                          o.ownership === 'public' &&
                          o.type === b.type &&
                          o.level < MAX_HEX_LEVEL &&
                          (o.type !== 'deep_extractor' || o.resource === b.resource)
                      ))
                ) && (
                  <div className="px-4 py-2.5 bg-[#141A21]/60">
                    {renderMaterialSelector()}
                  </div>
                )}
              {tile.buildings.map((b) => (
                <HexBuildingCard
                  key={b.id}
                  state={state}
                  tile={tile}
                  building={b}
                  viewerFaction={viewerFaction}
                  canAct={canAct}
                  logistics={logistics}
                  economy={economy}
                  waterBonus={waterFarmBonus}
                  buildMaterial={buildMaterial}
                  neutralEco={neutralEco}
                  onDispatch={onDispatch}
                />
              ))}
            </div>
          )}

          {/* City & Regional Capital Panel */}
          {city && (() => {
            const cap = getCityPopCap(city);
            const overcrowded = city.pop > cap;
            const d = city.demographics;
            const qb = regSnap?.qolBreakdown ?? city.qolBreakdown;
            const qolVal = regSnap?.qol ?? city.qol;
            const civTier = regSnap?.civTier ?? city.civTier;
            const tierMeta = CIV_TIER_META[civTier];
            const healthVal = regSnap?.health ?? city.health;
            const safetyVal = regSnap?.safety ?? city.safety;
            const entVal = regSnap?.entertainment ?? city.entertainment;
            const cityOnRiver = regSnap?.hasRiver ?? onRiver;

            return (
              <div className="p-4 border-b border-[#2A3441] space-y-4">
                {/* Population & QoL Overview */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#E6EDF3]">
                      {city.isCapital ? 'Столица региона' : 'Региональный город'}
                    </span>
                    <span className="font-mono-tabular text-xs font-semibold text-[#E6EDF3]">
                      {formatPop(city.pop)} чел.
                    </span>
                  </div>

                  {/* Civilization Tier & River Note */}
                  <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#E08A3C]">{tierMeta.short}</span>
                      <span className="font-mono-tabular text-[10px] text-[#8B98A8]">
                        Потолок УЖ {tierMeta.qolCap}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#8B98A8] leading-snug">
                      {tierMeta.description}
                    </div>
                    {cityOnRiver && (
                      <div className="text-[11px] text-[#38BDF8]">
                        Река у города: питьевая вода для жителей бесплатна
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                      <div className="text-[#8B98A8]">Жилой фонд (мягкий)</div>
                      <div
                        className={`font-mono-tabular font-semibold ${
                          overcrowded ? 'text-[#EF4444]' : 'text-[#E6EDF3]'
                        }`}
                      >
                        {formatPop(city.pop)} / {formatPop(cap)}
                      </div>
                    </div>
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                      <div className="text-[#8B98A8]">Уровень жизни</div>
                      <div
                        className={`font-mono-tabular font-semibold ${
                          qolVal >= 65
                            ? 'text-[#22C55E]'
                            : qolVal >= 45
                              ? 'text-[#F59E0B]'
                              : 'text-[#EF4444]'
                        }`}
                      >
                        {qolVal}/100
                      </div>
                    </div>
                  </div>

                  {city.owner === -1 && city.neutralArmy && (
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-2 space-y-1.5">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-[#E6EDF3]">Частная городская милиция</span>
                        <span className="font-mono-tabular text-[#E6EDF3]">
                          {formatPop(city.neutralArmy.personnel)} чел.
                        </span>
                      </div>
                      <div className="flex justify-between text-[10px] text-[#8B98A8] font-mono-tabular">
                        <span>Целевая численность</span>
                        <span>{formatPop(city.neutralArmy.targetPersonnel)}</span>
                      </div>
                      <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tabular">
                        <div><span className="text-[#8B98A8]">Еда </span>{city.neutralArmy.lastFoodUse.toFixed(1)}</div>
                        <div><span className="text-[#8B98A8]">БК </span>{city.neutralArmy.lastAmmoUse.toFixed(1)}</div>
                        <div><span className="text-[#8B98A8]">ЗП </span>{city.neutralArmy.lastWages.toFixed(1)}</div>
                      </div>
                      {(city.neutralArmy.unpaidTurns >= 2 || city.neutralArmy.shortageTurns >= 2) && (
                        <div className="text-[10px] text-[#F59E0B]">
                          {city.neutralArmy.unpaidTurns >= 2 ? `Задержка выплат: ${formatTurnCount(city.neutralArmy.unpaidTurns)}. ` : ''}
                          {city.neutralArmy.shortageTurns >= 2 ? `Нехватка снабжения: ${formatTurnCount(city.neutralArmy.shortageTurns)}.` : ''}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Regional Social Stats: Health, Safety, Entertainment */}
                  <div className="grid grid-cols-3 gap-1.5 text-[11px]">
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[#8B98A8]">
                        <span className="text-[10px]">Здоровье</span>
                        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{healthVal}</span>
                      </div>
                      <div className="h-1 rounded bg-[#232D38] overflow-hidden">
                        <div className={`h-full ${statBarColor(healthVal)}`} style={{ width: `${healthVal}%` }} />
                      </div>
                    </div>
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[#8B98A8]">
                        <span className="text-[10px]">Безопасн.</span>
                        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{safetyVal}</span>
                      </div>
                      <div className="h-1 rounded bg-[#232D38] overflow-hidden">
                        <div className={`h-full ${statBarColor(safetyVal)}`} style={{ width: `${safetyVal}%` }} />
                      </div>
                    </div>
                    <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                      <div className="flex items-center justify-between text-[#8B98A8]">
                        <span className="text-[10px]">Досуг</span>
                        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{entVal}</span>
                      </div>
                      <div className="h-1 rounded bg-[#232D38] overflow-hidden">
                        <div className={`h-full ${statBarColor(entVal)}`} style={{ width: `${entVal}%` }} />
                      </div>
                    </div>
                  </div>

                  {/* Civilian Heating & Fuel Needs */}
                  {regSnap && (
                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="flex items-center gap-1 text-[#8B98A8] text-[10px]">
                          <Flame className="w-3 h-3 text-[#E08A3C]" />
                          <span>Обогрев ({civTier === 0 ? 'Др/C' : 'C/Др'})</span>
                        </div>
                        <div
                          className={`font-mono-tabular font-semibold ${
                            regSnap.heatingSatisfied >= 0.95
                              ? 'text-[#22C55E]'
                              : regSnap.heatingSatisfied >= 0.5
                                ? 'text-[#F59E0B]'
                                : 'text-[#EF4444]'
                          }`}
                        >
                          {Math.round(regSnap.heatingSatisfied * 100)}% · {regSnap.heatingNeed}/ход
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8] text-[10px]">Гражд. топливо</div>
                        <div
                          className={`font-mono-tabular font-semibold ${
                            regSnap.fuelNeed === 0
                              ? 'text-[#8B98A8]'
                              : regSnap.fuelSatisfied >= 0.95
                                ? 'text-[#22C55E]'
                                : regSnap.fuelSatisfied >= 0.5
                                  ? 'text-[#F59E0B]'
                                  : 'text-[#EF4444]'
                          }`}
                        >
                          {regSnap.fuelNeed === 0
                            ? 'Не нужно (Т0–1)'
                            : `${Math.round(regSnap.fuelSatisfied * 100)}% · ${regSnap.fuelNeed}/ход`}
                        </div>
                      </div>
                    </div>
                  )}

                  {overcrowded && regSnap && (
                    <div className="flex items-start gap-1.5 text-[11px] text-[#EF4444]">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <span>
                        Перенаселение! Смертность от скученности: +{formatPop(regSnap.overcrowdingDeathsEst)} чел./ход. Постройте жилой массив.
                      </span>
                    </div>
                  )}

                  <div className="text-[11px] text-[#8B98A8] space-y-0.5">
                    <div className="flex justify-between font-mono-tabular">
                      <span>Прошлый ход:</span>
                      <span>
                        <span className="text-[#22C55E]">+{formatPop(d.births)} рожд</span>
                        {' · '}
                        <span className="text-[#EF4444]">−{formatPop(d.deaths)} смерт</span>
                        {' · '}
                        <span className="text-[#38BDF8]">+{formatPop(d.migrationIn)} мигр</span>
                      </span>
                    </div>
                    {regSnap && (
                      <div className="flex justify-between font-mono-tabular">
                        <span>Прогноз (рожд/смерт):</span>
                        <span>
                          +{formatPop(regSnap.birthsEst)} / −{formatPop(regSnap.deathsEst)}
                        </span>
                      </div>
                    )}
                    <div className="text-[10px] text-[#64748B] font-mono-tabular leading-snug">
                      УЖ: Еда {qb.foodScore}/7 · H₂O {qb.waterScore}/6 · Жильё {qb.housingScore}/7 · Быт {qb.supplyScore}/8 · Здор {qb.healthScore}/24 · Без {qb.safetyScore}/24 · Досуг {qb.entertainmentScore}/24
                      {qb.squalorPenalty > 0 && (
                        <span className="text-[#F59E0B]">
                          {` · Грязь −${qb.squalorPenalty}`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* City Warehouses, Orders & Logistics Section */}
                {city.owner === viewerFaction && (() => {
                  const pubCap = getCityPublicCapacity(state, city);
                  const pubPeak = getStockpileMaxPhysicalEntry(city.publicStock);
                  const pubUsed = getStockpilePhysicalTotal(city.publicStock);
                  const privCap = getCityPrivateCapacity(city);
                  const privPeak = getStockpileMaxPhysicalEntry(city.privateStock);
                  const privUsed = getStockpilePhysicalTotal(city.privateStock);
                  const pubPct = pubCap > 0 ? Math.min(100, Math.round((pubPeak.amount / pubCap) * 100)) : 0;
                  const privPct = privCap > 0 ? Math.min(100, Math.round((privPeak.amount / privCap) * 100)) : 0;
                  const overflowMode = city.overflowMode ?? 'block';
                  const stats = city.logisticsStats;
                  const flows = economy.cityLogisticsFlows?.[city.id];
                  const inTransitMap = getCityInboundInTransit(state, city.id);
                  const outTransitMap = getCityOutboundInTransit(state, city.id);
                  const cityShipments = (state.cargoShipments ?? []).filter(
                    (s) => s.sourceCityId === city.id || s.targetCityId === city.id
                  );
                  const isUnreachable = logistics.unreachableCities?.includes(city.id) ?? false;
                  const canEditCity = canAct && city.owner === state.currentFaction;

                  const resourceRows = PHYSICAL_RESOURCE_KEYS.filter((rk) => {
                    if (showAllCityRes) return true;
                    const ps = getStockpilePhysicalValue(city.publicStock, rk);
                    const prs = getStockpilePhysicalValue(city.privateStock, rk);
                    const prod = (flows?.pubProd[rk] ?? stats?.publicProd[rk] ?? 0) + (flows?.privProd[rk] ?? stats?.privateProd[rk] ?? 0);
                    const cons = (flows?.pubCons[rk] ?? stats?.publicCons[rk] ?? 0) + (flows?.privCons[rk] ?? stats?.privateCons[rk] ?? 0);
                    const imp = stats?.imports[rk] ?? 0;
                    const exp = stats?.exports[rk] ?? 0;
                    const ti = inTransitMap[rk] ?? 0;
                    const to = outTransitMap[rk] ?? 0;
                    const def = stats?.deficits[rk] ?? flows?.deficits[rk] ?? 0;
                    const unf = stats?.unfulfilledOrders[rk] ?? 0;
                    return ps + prs + prod + cons + imp + exp + ti + to + def + unf > 0.05;
                  });

                  const cityNameById = new Map(state.cities.map((c) => [c.id, c.name]));

                  return (
                    <div className="pt-3 border-t border-[#2A3441] space-y-2.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                          <Package className="w-3.5 h-3.5 text-[#38BDF8]" />
                          <span>Склады и логистика города</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAllCityRes((v) => !v)}
                          className="text-[10.5px] text-[#8B98A8] hover:text-[#E6EDF3] underline"
                        >
                          {showAllCityRes ? 'Только активные' : 'Все ресурсы'}
                        </button>
                      </div>

                      {isUnreachable && (
                        <div className="px-2.5 py-1.5 rounded border border-[#EF4444]/50 bg-[#EF4444]/10 text-[11px] text-[#FCA5A5] flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#EF4444] shrink-0" />
                          <span>Город отрезан от сети столицы — межгородские заказы и снабжение нарушены.</span>
                        </div>
                      )}

                      {/* Public & Private Warehouse Capacity Bars */}
                      <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                        <div
                          className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 space-y-1"
                          title={`Отдельный лимит на каждый ресурс. Пик: ${getPhysicalResourceName(pubPeak.resource)} (${pubPeak.amount}/${pubCap}). Суммарно на складе: ${Math.round(pubUsed)} ед.`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#8B98A8]">Гос. склад (на рес.)</span>
                            <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                              {pubPeak.amount} / {pubCap} ({pubPct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                            <div
                              className={`h-full ${
                                pubPct >= 95 ? 'bg-[#EF4444]' : pubPct >= 80 ? 'bg-[#F59E0B]' : 'bg-[#38BDF8]'
                              }`}
                              style={{ width: `${pubPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-[#64748B]">
                            <span>Пик: {getPhysicalResourceShort(pubPeak.resource)}</span>
                            <span className="font-mono-tabular">Всего: {Math.round(pubUsed)} ед.</span>
                          </div>
                          <div className="flex items-center justify-between pt-0.5 text-[10px]">
                            <span className="text-[#8B98A8]">При переполнении:</span>
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                disabled={!canEditCity}
                                onClick={() =>
                                  onDispatch({
                                    type: 'SET_CITY_OVERFLOW_MODE',
                                    cityId: city.id,
                                    mode: 'block',
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded border transition-colors disabled:opacity-45 ${
                                  overflowMode === 'block'
                                    ? 'border-[#38BDF8] bg-[#38BDF8]/15 text-[#E6EDF3]'
                                    : 'border-[#2A3441] text-[#8B98A8]'
                                }`}
                              >
                                Блок
                              </button>
                              <button
                                type="button"
                                disabled={!canEditCity}
                                onClick={() =>
                                  onDispatch({
                                    type: 'SET_CITY_OVERFLOW_MODE',
                                    cityId: city.id,
                                    mode: 'sell',
                                  })
                                }
                                className={`px-1.5 py-0.5 rounded border transition-colors disabled:opacity-45 ${
                                  overflowMode === 'sell'
                                    ? 'border-[#FACC15] bg-[#FACC15]/15 text-[#FACC15]'
                                    : 'border-[#2A3441] text-[#8B98A8]'
                                }`}
                              >
                                Автосбыт
                              </button>
                            </div>
                          </div>
                        </div>

                        <div
                          className="bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5 space-y-1"
                          title={`Отдельный лимит на каждый ресурс. Пик: ${getPhysicalResourceName(privPeak.resource)} (${privPeak.amount}/${privCap}). Суммарно на складе: ${Math.round(privUsed)} ед.`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[#FACC15]">Частный склад (на рес.)</span>
                            <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                              {privPeak.amount} / {privCap} ({privPct}%)
                            </span>
                          </div>
                          <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                            <div
                              className={`h-full ${
                                privPct >= 95 ? 'bg-[#EF4444]' : privPct >= 80 ? 'bg-[#F59E0B]' : 'bg-[#FACC15]'
                              }`}
                              style={{ width: `${privPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[10px] text-[#64748B]">
                            <span>Пик: {getPhysicalResourceShort(privPeak.resource)}</span>
                            <span className="font-mono-tabular">Всего: {Math.round(privUsed)} ед.</span>
                          </div>
                        </div>
                      </div>

                      {/* Per-Resource Warehouse & Flows Compact Table */}
                      <div className="border border-[#2A3441] rounded overflow-hidden">
                        <table className="w-full text-[10.5px]">
                          <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                            <tr>
                              <th className="text-left font-medium px-2 py-1">Рес.</th>
                              <th className="text-right font-medium px-1.5 py-1">Гос/Част</th>
                              <th className="text-right font-medium px-1.5 py-1">+ / −</th>
                              <th className="text-right font-medium px-1.5 py-1">Сеть</th>
                              <th className="text-right font-medium px-2 py-1">Деф/Пт</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2A3441]/70">
                            {resourceRows.length === 0 ? (
                              <tr>
                                <td colSpan={5} className="px-2 py-2 text-center text-[#64748B]">
                                  Движения ресурсов пока нет
                                </td>
                              </tr>
                            ) : (
                              resourceRows.map((rk) => {
                                const pubV = getStockpilePhysicalValue(city.publicStock, rk);
                                const privV = getStockpilePhysicalValue(city.privateStock, rk);
                                const prod =
                                  (flows?.pubProd[rk] ?? stats?.publicProd[rk] ?? 0) +
                                  (flows?.privProd[rk] ?? stats?.privateProd[rk] ?? 0);
                                const cons =
                                  (flows?.pubCons[rk] ?? stats?.publicCons[rk] ?? 0) +
                                  (flows?.privCons[rk] ?? stats?.privateCons[rk] ?? 0);
                                const imp = stats?.imports[rk] ?? 0;
                                const exp = stats?.exports[rk] ?? 0;
                                const ti = inTransitMap[rk] ?? 0;
                                const to = outTransitMap[rk] ?? 0;
                                const def = (stats?.deficits[rk] ?? 0) + (flows?.deficits[rk] ?? 0);
                                const unf = stats?.unfulfilledOrders[rk] ?? 0;
                                const over = (stats?.overflowBlocked[rk] ?? 0) + (stats?.overflowSold[rk] ?? 0);
                                const isCrit = CRITICAL_RESOURCES.has(rk);
                                return (
                                  <tr
                                    key={rk}
                                    className="bg-[#11171E] hover:bg-[#1A222C]"
                                    title={`${getPhysicalResourceName(rk)}: Гос ${pubV.toFixed(1)}/${pubCap}, Част ${privV.toFixed(1)}/${privCap} | Имп +${imp.toFixed(1)} / Эксп -${exp.toFixed(1)} | В пути +${ti.toFixed(1)} / -${to.toFixed(1)} | Переполн. ${over.toFixed(1)}`}
                                  >
                                    <td className="px-2 py-1 font-medium text-[#E6EDF3] whitespace-nowrap">
                                      <span className={isCrit ? 'text-[#38BDF8]' : ''}>
                                        {getPhysicalResourceShort(rk)}
                                      </span>
                                    </td>
                                    <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap">
                                      <span
                                        className={
                                          pubV >= pubCap * 0.95
                                            ? 'text-[#EF4444]'
                                            : pubV >= pubCap * 0.8
                                            ? 'text-[#F59E0B]'
                                            : 'text-[#E6EDF3]'
                                        }
                                      >
                                        {Math.round(pubV)}
                                      </span>
                                      <span className="text-[#64748B]">/</span>
                                      <span
                                        className={
                                          privV >= privCap * 0.95
                                            ? 'text-[#EF4444]'
                                            : 'text-[#FACC15]'
                                        }
                                      >
                                        {Math.round(privV)}
                                      </span>
                                    </td>
                                    <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap">
                                      <span className="text-[#22C55E]">{Math.round(prod)}</span>
                                      <span className="text-[#64748B]">/</span>
                                      <span className="text-[#F87171]">{Math.round(cons)}</span>
                                    </td>
                                    <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap text-[#8B98A8]">
                                      {imp > 0.1 || exp > 0.1 ? (
                                        <>
                                          <span className="text-[#22C55E]">+{Math.round(imp)}</span>
                                          <span>/</span>
                                          <span className="text-[#E08A3C]">−{Math.round(exp)}</span>
                                        </>
                                      ) : (
                                        '—'
                                      )}
                                    </td>
                                    <td className="px-2 py-1 text-right font-mono-tabular whitespace-nowrap">
                                      {def > 0.1 || unf > 0.1 ? (
                                        <span className="text-[#EF4444]">
                                          −{Math.round(def + unf)}
                                        </span>
                                      ) : ti > 0.1 || to > 0.1 ? (
                                        <span className="text-[#38BDF8]">
                                          {ti > 0 ? `+${Math.round(ti)}` : ''}
                                          {ti > 0 && to > 0 ? '/' : ''}
                                          {to > 0 ? `−${Math.round(to)}` : ''}
                                        </span>
                                      ) : over > 0.1 ? (
                                        <span className="text-[#F59E0B]" title="Блок/Сбыт при переполнении">
                                          !{Math.round(over)}
                                        </span>
                                      ) : (
                                        <span className="text-[#64748B]">—</span>
                                      )}
                                    </td>
                                  </tr>
                                );
                              })
                            )}
                          </tbody>
                        </table>
                      </div>

                      {/* Cargo Shipments touching this city */}
                      {cityShipments.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10.5px] font-medium text-[#8B98A8]">
                            Грузы в пути ({cityShipments.length}):
                          </div>
                          <div className="space-y-1 max-h-28 overflow-y-auto">
                            {cityShipments.map((s) => {
                              const isInbound = s.targetCityId === city.id;
                              const partnerId = isInbound ? s.sourceCityId : s.targetCityId;
                              const partnerName = cityNameById.get(partnerId) ?? partnerId;
                              return (
                                <div
                                  key={s.id}
                                  className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]"
                                >
                                  <span className="truncate text-[#CBD5E1]">
                                    <span className={isInbound ? 'text-[#22C55E]' : 'text-[#E08A3C]'}>
                                      {isInbound ? '←' : '→'}
                                    </span>{' '}
                                    {getPhysicalResourceShort(s.resource)} ×{Math.round(s.amount)}{' '}
                                    <span className="text-[#8B98A8]">
                                      ({isInbound ? `из ${partnerName}` : s.purpose === 'construction' ? `стройка [${s.targetX},${s.targetY}]` : `в ${partnerName}`})
                                    </span>
                                    {(s.prepaidCredits ?? 0) > 0.01 && (
                                      <span
                                        className="ml-1 font-mono-tabular text-[#FACC15]"
                                        title={`Предоплата по цене ${s.unitPriceCredits?.toFixed(2) ?? '?'} Кр/ед`}
                                      >
                                        {s.prepaidCredits?.toFixed(1)} Кр
                                      </span>
                                    )}
                                  </span>
                                  <div className="flex items-center gap-1.5 shrink-0">
                                    <span
                                      className={`font-mono-tabular ${
                                        s.stalled ? 'text-[#EF4444]' : 'text-[#38BDF8]'
                                      }`}
                                      title={s.stallReason}
                                    >
                                      {s.stalled ? 'Отрез!' : `${s.turnsRemaining} х.`}
                                    </span>
                                    {canEditCity && s.faction === state.currentFaction && (
                                      <button
                                        type="button"
                                        title="Отменить рейс и вернуть груз и предоплату"
                                        onClick={() =>
                                          onDispatch({
                                            type: 'CANCEL_CARGO_SHIPMENT',
                                            shipmentId: s.id,
                                          })
                                        }
                                        className="text-[#8B98A8] hover:text-[#EF4444] font-bold leading-none px-0.5"
                                      >
                                        ×
                                      </button>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {/* Local Dynamic Market Prices Section */}
                      {(() => {
                        const KEY_CITY_MARKET_RES: PhysicalResourceKey[] = [
                          'food',
                          'water',
                          'timber',
                          'coal',
                          'oil',
                          'steel',
                          'fuel',
                          'ammo',
                        ];
                        const priceKeys = showAllCityPrices
                          ? PHYSICAL_RESOURCE_KEYS
                          : KEY_CITY_MARKET_RES;
                        const factionCredits = state.stockpiles[viewerFaction]?.derived.credits ?? 0;
                        return (
                          <div className="pt-2.5 border-t border-[#2A3441]/80 space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                                <TrendingUp className="w-3.5 h-3.5 text-[#E08A3C]" />
                                <span>Локальный рынок</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => setShowAllCityPrices((v) => !v)}
                                className="text-[10.5px] text-[#8B98A8] hover:text-[#E6EDF3] underline"
                              >
                                {showAllCityPrices ? 'Основные' : 'Все (12)'}
                              </button>
                            </div>
                            <div className="text-[10px] text-[#64748B]">
                              Пересчёт раз в ход · пунктир — база · наведите на цену для сделок гос/частн.
                            </div>
                            <div className="border border-[#2A3441] rounded overflow-hidden">
                              <table className="w-full text-[10.5px]">
                                <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                                  <tr>
                                    <th className="text-left font-medium px-2 py-1">Рес.</th>
                                    <th className="text-center font-medium px-1 py-1">Тренд</th>
                                    <th className="text-right font-medium px-1.5 py-1">Цена</th>
                                    <th className="text-right font-medium px-1.5 py-1">Изм.</th>
                                    <th className="text-right font-medium px-1.5 py-1">Сделка</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#2A3441]/70">
                                  {priceKeys.map((rk) => {
                                    const cat = getPhysicalResourceCategory(rk);
                                    const basePrice = getResourceMarketPrice(cat, rk);
                                    const price = getCityPhysicalMarketPrice(city, rk);
                                    const ratioPct =
                                      basePrice > 0 ? Math.round((price / basePrice) * 100) : 100;
                                    const stat = city.marketStats?.[rk];
                                    const history = city.marketPriceHistory?.[rk] ?? [price];
                                    const prevPrice =
                                      stat?.prevPrice ??
                                      (history.length > 1 ? history[history.length - 2] : basePrice);
                                    const deltaInfo = getPriceDeltaInfo(price, prevPrice);
                                    const pressureInfo = getMarketPressureInfo(
                                      stat?.pressure ?? 'balanced'
                                    );
                                    const tooltip = formatMarketTooltip(
                                      `${getPhysicalResourceName(rk)} (${city.name})`,
                                      price,
                                      basePrice,
                                      stat
                                    );
                                    const pubV = getStockpilePhysicalValue(city.publicStock, rk);
                                    const privV = getStockpilePhysicalValue(city.privateStock, rk);
                                    const canBuy =
                                      canEditCity &&
                                      privV > 0.05 &&
                                      pubCap - pubV > 0.05 &&
                                      factionCredits >= price * 0.1;
                                    const canSell =
                                      canEditCity &&
                                      pubV > 0.05 &&
                                      privCap - privV > 0.05 &&
                                      city.privateEco.regionalPool >= price * 0.1;
                                    return (
                                      <tr
                                        key={rk}
                                        className="bg-[#11171E] hover:bg-[#1A222C]"
                                        title={tooltip}
                                      >
                                        <td className="px-2 py-1 whitespace-nowrap">
                                          <div className="font-medium text-[#E6EDF3]">
                                            {getPhysicalResourceShort(rk)}
                                          </div>
                                          <div className={`text-[9.5px] leading-none ${pressureInfo.colorClass}`}>
                                            {pressureInfo.label}
                                          </div>
                                        </td>
                                        <td className="px-1 py-1 text-center">
                                          <PriceSparkline
                                            history={history}
                                            basePrice={basePrice}
                                            width={42}
                                            height={15}
                                          />
                                        </td>
                                        <td className="px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap">
                                          <div className="text-[#E6EDF3] font-semibold leading-tight">
                                            {price.toFixed(2)}
                                          </div>
                                          <div className="text-[9.5px] text-[#64748B] leading-none">
                                            {ratioPct}%
                                          </div>
                                        </td>
                                        <td
                                          className={`px-1.5 py-1 text-right font-mono-tabular whitespace-nowrap ${deltaInfo.colorClass}`}
                                        >
                                          {deltaInfo.text}
                                        </td>
                                        <td className="px-1.5 py-1 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center gap-0.5 font-mono-tabular text-[10px]">
                                            <button
                                              type="button"
                                              disabled={!canBuy}
                                              title={`Купить до 10 ед. в ${city.name} по ${price.toFixed(2)} Кр`}
                                              onClick={() =>
                                                onDispatch({
                                                  type: 'MARKET_TRADE_RESOURCE',
                                                  category: cat,
                                                  resource: rk,
                                                  direction: 'buy',
                                                  amount: 10,
                                                  cityId: city.id,
                                                })
                                              }
                                              className="px-1 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-[#22C55E] disabled:opacity-35"
                                            >
                                              +10
                                            </button>
                                            <button
                                              type="button"
                                              disabled={!canSell}
                                              title={`Продать до 10 ед. в ${city.name} по ${price.toFixed(2)} Кр`}
                                              onClick={() =>
                                                onDispatch({
                                                  type: 'MARKET_TRADE_RESOURCE',
                                                  category: cat,
                                                  resource: rk,
                                                  direction: 'sell',
                                                  amount: 10,
                                                  cityId: city.id,
                                                })
                                              }
                                              className="px-1 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[#E08A3C] disabled:opacity-35"
                                            >
                                              −10
                                            </button>
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  );
                })()}

                {/* Regional Labor Market & Private Pool */}
                {canAct && city.owner === state.currentFaction && regSnap && (
                  <div className="pt-3 border-t border-[#2A3441] space-y-2.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5 font-semibold text-[#E6EDF3]">
                        <Landmark className="w-3.5 h-3.5 text-[#FACC15]" />
                        <span>Рынок труда и частный сектор</span>
                      </span>
                      <span className="text-[11px] text-[#8B98A8] font-mono-tabular">
                        Объектов: {regSnap.privateBuildingsCount}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Гос. занятость</div>
                        <div className="font-mono-tabular text-[#E6EDF3]">
                          {formatPop(regSnap.publicWorkers)} / {formatPop(regSnap.publicJobsNeeded)}
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Частн. занятость</div>
                        <div className="font-mono-tabular text-[#FACC15]">
                          {formatPop(regSnap.privateWorkers)} / {formatPop(regSnap.privateJobsNeeded)}
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Деньги жителей</div>
                        <div className="font-mono-tabular font-semibold text-[#E6EDF3]">
                          {city.privateEco.citizenCredits.toFixed(1)} Кред
                        </div>
                      </div>
                      <div className="bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5">
                        <div className="text-[#8B98A8]">Частная з/п (за 1к)</div>
                        <div className="font-mono-tabular font-semibold text-[#FACC15]">
                          {regSnap.privateWage.toFixed(1)} Кред
                        </div>
                        <div className="text-[10px] text-[#8B98A8] font-mono-tabular">
                          выпл. −{regSnap.privateWagesPaid.toFixed(1)}/х · макс {regSnap.maxAffordablePrivateWage.toFixed(1)}
                        </div>
                      </div>
                      <div className="col-span-2 bg-[#141A21] border border-[#2A3441] rounded px-2 py-1.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[#8B98A8]">Инвест-пул региона</span>
                          <span className="font-mono-tabular font-semibold text-[#FACC15]">
                            {city.privateEco.regionalPool.toFixed(1)}{' '}
                            <span
                              className={`text-[10px] ${
                                regSnap.privatePoolSaveEst >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                              }`}
                            >
                              ({regSnap.privatePoolSaveEst >= 0 ? '+' : ''}
                              {regSnap.privatePoolSaveEst})
                            </span>
                          </span>
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-[#8B98A8] font-mono-tabular">
                          <span>Выручка частн.: +{regSnap.privateRevenue.toFixed(1)}</span>
                          <span>Сырьё/эн.: −{regSnap.privateMaterialSpend.toFixed(1)}</span>
                        </div>
                        <div className="text-[10px] text-[#64748B] font-mono-tabular">
                          Розн {regSnap.privateRetailRevenue.toFixed(0)} · Гос {regSnap.privateStateSalesRevenue.toFixed(0)} · Эн {regSnap.privateEnergyRevenue.toFixed(0)} · Руины {regSnap.privateRuinsRevenue.toFixed(0)}
                          {regSnap.stateRetailCredits > 0 ? ` · Госрозн +${regSnap.stateRetailCredits.toFixed(0)}` : ''}
                        </div>
                      </div>
                    </div>

                    {regSnap.laborCompetition && (
                      <div className="px-2.5 py-1.5 rounded border border-[#FACC15]/40 bg-[#FACC15]/10 text-[11px] text-[#FACC15] flex items-center justify-between gap-2">
                        <span>Конкуренция за рабочую силу:</span>
                        <span className="font-mono-tabular font-semibold shrink-0">
                          частн. {regSnap.privateWage.toFixed(1)} vs гос {city.policy.publicWage.toFixed(1)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between text-[11px] text-[#8B98A8] font-mono-tabular">
                      <span>Безработные: {formatPop(regSnap.unemployed)}</span>
                      <span className={regSnap.openJobs > 0 ? 'text-[#38BDF8]' : ''}>
                        Вакансии: {formatPop(regSnap.openJobs)}
                      </span>
                    </div>

                    {city.privateEco.lastPrivateProjectNote && (
                      <div className="text-[11px] text-[#FACC15]">
                        {city.privateEco.lastPrivateProjectNote}
                      </div>
                    )}

                    {/* Fiscal & Wage Policy Steppers */}
                    <div className="space-y-1.5 pt-1">
                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Госзарплата</div>
                          <div className="text-[10px] text-[#8B98A8] font-mono-tabular">
                            −{regSnap.publicWagesCost} Кред/ход
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setWageDraft(null);
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  publicWage: Math.max(0, Math.round(city.policy.publicWage) - 5),
                                },
                              });
                            }}
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10.5px] font-mono-tabular text-[#E6EDF3]"
                            title="−5"
                          >
                            −5
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setWageDraft(null);
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  publicWage: Math.max(0, Math.round(city.policy.publicWage) - 1),
                                },
                              });
                            }}
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                            title="−1"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min={0}
                            max={200}
                            step={1}
                            value={wageDraft ?? String(Math.round(city.policy.publicWage))}
                            onChange={(e) => {
                              const raw = e.target.value;
                              setWageDraft(raw);
                              if (/^\d+$/.test(raw)) {
                                const v = Math.max(0, Math.min(200, parseInt(raw, 10)));
                                onDispatch({
                                  type: 'UPDATE_REGION_POLICY',
                                  cityId: city.id,
                                  patch: { publicWage: v },
                                });
                              }
                            }}
                            onBlur={() => {
                              if (wageDraft !== null) {
                                const parsed = parseInt(wageDraft, 10);
                                if (Number.isFinite(parsed)) {
                                  onDispatch({
                                    type: 'UPDATE_REGION_POLICY',
                                    cityId: city.id,
                                    patch: { publicWage: Math.max(0, Math.min(200, parsed)) },
                                  });
                                }
                              }
                              setWageDraft(null);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                (e.currentTarget as HTMLInputElement).blur();
                              } else if (e.key === 'Escape') {
                                setWageDraft(null);
                                (e.currentTarget as HTMLInputElement).blur();
                              }
                            }}
                            className="font-mono-tabular w-11 h-6 text-center text-[#E6EDF3] bg-[#0F1419] border border-[#2A3441] focus:border-[#E08A3C] focus:outline-none rounded [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          />
                          <button
                            type="button"
                            onClick={() => {
                              setWageDraft(null);
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  publicWage: Math.min(200, Math.round(city.policy.publicWage) + 1),
                                },
                              });
                            }}
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                            title="+1"
                          >
                            +
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setWageDraft(null);
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  publicWage: Math.min(200, Math.round(city.policy.publicWage) + 5),
                                },
                              });
                            }}
                            className="px-1.5 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[10.5px] font-mono-tabular text-[#E6EDF3]"
                            title="+5"
                          >
                            +5
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Подоходный налог</div>
                          <div className="text-[10px] text-[#22C55E] font-mono-tabular">
                            +{regSnap.incomeTaxCollected} Кред/ход
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  incomeTaxRate: stepValue(INCOME_TAX_STEPS, city.policy.incomeTaxRate, -1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            −
                          </button>
                          <span className="font-mono-tabular w-10 text-center text-[#E6EDF3]">
                            {city.policy.incomeTaxRate}%
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  incomeTaxRate: stepValue(INCOME_TAX_STEPS, city.policy.incomeTaxRate, 1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Налог с продаж</div>
                          <div className="text-[10px] text-[#22C55E] font-mono-tabular">
                            +{regSnap.salesTaxCollected} Кред/ход
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  salesTaxRate: stepValue(SALES_TAX_STEPS, city.policy.salesTaxRate, -1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            −
                          </button>
                          <span className="font-mono-tabular w-10 text-center text-[#E6EDF3]">
                            {city.policy.salesTaxRate}%
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  salesTaxRate: stepValue(SALES_TAX_STEPS, city.policy.salesTaxRate, 1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-xs bg-[#141A21] border border-[#2A3441] rounded px-2.5 py-1.5">
                        <div>
                          <div className="text-[#E6EDF3]">Субсидия пулу/ход</div>
                          <div className="text-[10px] text-[#8B98A8] font-mono-tabular">
                            Доверие частн.: {city.privateEco.privateConfidence}%
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  subsidyPerTurn: stepValue(SUBSIDY_PER_TURN_STEPS, city.policy.subsidyPerTurn, -1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            −
                          </button>
                          <span className="font-mono-tabular w-10 text-center text-[#E6EDF3]">
                            {city.policy.subsidyPerTurn}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  subsidyPerTurn: stepValue(SUBSIDY_PER_TURN_STEPS, city.policy.subsidyPerTurn, 1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={stockpile.derived.credits < 150}
                        onClick={() =>
                          onDispatch({ type: 'SUBSIDIZE_REGION', cityId: city.id, amount: 150 })
                        }
                        className="w-full px-3 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#FACC15] disabled:opacity-40 text-xs text-[#E6EDF3] flex items-center justify-between"
                      >
                        <span>Разовая субсидия в инвест-пул</span>
                        <span className="font-mono-tabular text-[#FACC15]">150 Кред</span>
                      </button>
                    </div>
                  </div>
                )}

                {canAct && city.owner === state.currentFaction && (
                  <>
                    {/* City & Economic Buildings with Tabs */}
                    <div className="pt-3 border-t border-[#2A3441] space-y-2">
                      <div className="text-xs font-semibold text-[#E6EDF3] flex items-center justify-between">
                        <span className="flex items-center gap-1.5">
                          <Building2 className="w-3.5 h-3.5 text-[#8B98A8]" />
                          <span>Строительство в городе</span>
                        </span>
                        {city.construction && (
                          <span className="text-[11px] text-[#F59E0B]">Гор. очередь занята</span>
                        )}
                      </div>
                      <div className="space-y-1.5 p-2 rounded border border-[#2A3441] bg-[#141A21]/70">
                        {renderMaterialSelector(true)}
                        <div className="grid grid-cols-2 gap-1 text-[11px]">
                          <button
                            type="button"
                            onClick={() => setCityBuildTab('infra')}
                            className={`px-2 py-1 rounded border text-center transition-colors ${
                              cityBuildTab === 'infra'
                                ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                                : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                            }`}
                          >
                            Городская инфраструктура
                          </button>
                          <button
                            type="button"
                            onClick={() => setCityBuildTab('economy')}
                            className={`px-2 py-1 rounded border text-center transition-colors ${
                              cityBuildTab === 'economy'
                                ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                                : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                            }`}
                          >
                            Экономическая
                          </button>
                        </div>
                      </div>
                      {city.construction && (
                        <div className="p-2.5 rounded border border-[#E08A3C]/50 bg-[#141A21] space-y-1 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#E6EDF3]">
                              {CITY_BUILDING_DEFS[city.construction.building].name}
                              {city.construction.material && (
                                <span className="ml-1.5 text-[10px] text-[#8B98A8]">
                                  ({city.construction.material === 'timber' ? 'дерево' : 'сталь'})
                                </span>
                              )}
                              {city.construction.fundedByPrivate && (
                                <span className="ml-1.5 text-[11px] text-[#FACC15]">
                                  (частн. инвест)
                                </span>
                              )}
                            </span>
                            {!city.construction.fundedByPrivate && (
                              <button
                                type="button"
                                onClick={() =>
                                  onDispatch({ type: 'CANCEL_CITY_PROJECT', cityId: city.id })
                                }
                                className="text-[#8B98A8] hover:text-[#EF4444] flex items-center gap-0.5 text-[11px]"
                              >
                                <X className="w-3.5 h-3.5" />
                                <span>Отмена</span>
                              </button>
                            )}
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-[#8B98A8]">
                            <span>
                              {city.construction.fundedByPrivate
                                ? 'Публичный объект за счёт пула'
                                : city.construction.materialsTotal
                                  ? `Материалы: ${city.construction.materialsDelivered ?? 0}/${city.construction.materialsTotal}`
                                  : 'Прогресс стройки'}
                            </span>
                            <span className="font-mono-tabular text-[#E6EDF3]">
                              Ход {city.construction.turnsDone}/{city.construction.turnsTotal}
                            </span>
                          </div>
                          {!city.construction.fundedByPrivate &&
                            Object.entries(city.construction.requiredMaterials ?? {}).filter(
                              ([, v]) => (v ?? 0) > 0
                            ).length > 0 && (
                              <div className="flex flex-wrap gap-1.5 text-[10px] font-mono-tabular text-[#8B98A8]">
                                {(
                                  Object.entries(city.construction.requiredMaterials ?? {}).filter(
                                    ([, v]) => (v ?? 0) > 0
                                  ) as [PhysicalResourceKey, number][]
                                ).map(([rk, need]) => {
                                  const deliv = city.construction?.deliveredMaterials?.[rk] ?? 0;
                                  return (
                                    <span
                                      key={rk}
                                      className={deliv >= need ? 'text-[#22C55E]' : 'text-[#CBD5E1]'}
                                    >
                                      {getPhysicalResourceShort(rk)} {Math.round(deliv)}/{need}
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          {(city.construction.waitingForMaterials || city.construction.stalledReason) && (
                            <div className="text-[10.5px] text-[#F59E0B]">
                              {city.construction.stalledReason ?? 'Ожидание доставки материалов'}
                            </div>
                          )}
                        </div>
                      )}

                      {(() => {
                        const renderCityBuildingRow = (cbKey: CityBuildingType) => {
                          const cb = CITY_BUILDING_DEFS[cbKey];
                          const count = city.buildings[cbKey];
                          const pendingDemolish = Math.min(count, city.pendingDemolishes?.[cbKey] ?? 0);
                          const pausedCount = Math.min(count, city.pausedBuildings?.[cbKey] ?? 0);
                          const unpausedCount = Math.max(0, count - pausedCount);
                          const ratePct = Math.round(getCityBuildingRate(city, cbKey) * 100);
                          const effectiveActive = getActiveCityBuildings(city, cbKey);
                          const resolved = resolveBuildingMaterial(
                            stockpile,
                            cb,
                            buildMaterial,
                            {},
                            privStock,
                            autoProcure
                          );
                          const creditsOk =
                            stockpile.derived.credits >= (resolved.totalCost.derived?.credits ?? 0);
                          const isAncientGen = cbKey === 'power_grid';
                          const locked = isAncientGen || Boolean(city.construction) || !creditsOk;
                          const cityPreview = getCityBuildingPreview(cbKey);
                          const fullWorkers = count * cityPreview.workers;
                          const usedWorkers = Math.round(effectiveActive * cityPreview.workers);
                          const cityAlloc =
                            cbKey === 'hitech_fab'
                              ? economy.buildingAllocations[`city:${city.id}:${cbKey}`]
                              : undefined;
                          const effectiveRatePct = unpausedCount > 0 ? ratePct : 0;
                          const demolishRefund = getCityBuildingDemolishRefund(city, cbKey, 0);
                          const ancientGenThisTurn =
                            cbKey === 'power_grid'
                              ? Number((effectiveActive * (city.powerGridOutput ?? 14)).toFixed(1))
                              : 0;
                          return (
                            <div
                              key={cbKey}
                              className="rounded border border-[#2A3441] bg-[#141A21] overflow-hidden"
                            >
                              <button
                                type="button"
                                disabled={locked}
                                title={cb.description}
                                onClick={() =>
                                  onDispatch({
                                    type: 'BUILD_CITY',
                                    cityId: city.id,
                                    building: cbKey,
                                    material: resolved.material,
                                  })
                                }
                                className="w-full px-3 py-2 hover:bg-[#1B242E] disabled:opacity-55 text-left transition-colors space-y-1"
                              >
                                <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                  <span className="text-xs font-medium text-[#E6EDF3] truncate">
                                    {cb.name}{' '}
                                    <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                                      ({pausedCount > 0 ? `${unpausedCount}/${count}` : count}
                                      {unpausedCount > 0 && ratePct < 100 ? ` · ${ratePct}%` : ''})
                                      {!isAncientGen && (
                                        <>
                                          {' '}· {resolved.buildTurns} х.
                                          {resolved.autoSwitched && (
                                            <span className="text-[#F59E0B]">
                                              {' '}
                                              [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                                            </span>
                                          )}
                                        </>
                                      )}
                                    </span>
                                  </span>
                                  <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                                    <Users className="w-3 h-3 text-[#64748B]" />
                                    {cityPreview.workers} раб.
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                  <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                                  <FlowLabel flows={cityPreview.flows} compact />
                                </div>
                                {isAncientGen ? (
                                  <div className="text-[10.5px] text-[#8B98A8]">
                                    Древняя технология — постройка и улучшение недоступны
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                    <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                                    <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                                    {resolved.procurementCredits > 0 ? (
                                      <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                                        рынок +{resolved.procurementCredits} Кр
                                      </span>
                                    ) : !resolved.affordable && creditsOk ? (
                                      <span className="text-[10px] text-[#F59E0B] shrink-0">
                                        под заказ
                                      </span>
                                    ) : null}
                                  </div>
                                )}
                              </button>

                              {count > 0 && (
                                <div className="px-3 py-1.5 border-t border-[#2A3441]/70 bg-[#10151B] space-y-1.5 text-[11px]">
                                  <div className="flex items-center justify-between gap-2">
                                    <span
                                      className={
                                        pausedCount > 0
                                          ? 'text-[#F59E0B]'
                                          : cityAlloc !== undefined && unpausedCount > 0 && cityAlloc < 0.99
                                            ? 'text-[#EF4444]'
                                            : ratePct < 100
                                              ? 'text-[#38BDF8]'
                                              : cbKey === 'power_grid' && unpausedCount > 0
                                                ? 'text-[#22C55E]'
                                                : 'text-[#8B98A8]'
                                      }
                                    >
                                      {pausedCount > 0
                                        ? `Откл. ${pausedCount}/${count}${
                                            fullWorkers > 0 ? ` (${usedWorkers}/${fullWorkers} раб.)` : ''
                                          }`
                                        : cityAlloc !== undefined && unpausedCount > 0 && cityAlloc < 0.99
                                          ? `Дефицит сырья: ${Math.round(cityAlloc * 100)}%`
                                          : ratePct < 100 && fullWorkers > 0
                                            ? `Мощность ${ratePct}% (${usedWorkers}/${fullWorkers} раб.)`
                                            : cbKey === 'power_grid' && unpausedCount > 0
                                              ? `Активно: ${unpausedCount} · Выход: +${ancientGenThisTurn} Эн`
                                              : `Активно: ${unpausedCount}`}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      {count === 1 ? (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onDispatch({
                                              type: 'TOGGLE_PAUSE_CITY_BUILDING',
                                              cityId: city.id,
                                              building: cbKey,
                                              delta: unpausedCount > 0 ? 1 : -1,
                                            })
                                          }
                                          className="px-2 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#8B98A8] text-[#E6EDF3] flex items-center gap-1"
                                        >
                                          {unpausedCount > 0 ? (
                                            <>
                                              <Pause className="w-3 h-3 text-[#F59E0B]" />
                                              <span>Отключить</span>
                                            </>
                                          ) : (
                                            <>
                                              <Play className="w-3 h-3 text-[#22C55E]" />
                                              <span>Включить</span>
                                            </>
                                          )}
                                        </button>
                                      ) : (
                                        <>
                                          <button
                                            type="button"
                                            disabled={unpausedCount <= 0}
                                            onClick={() =>
                                              onDispatch({
                                                type: 'TOGGLE_PAUSE_CITY_BUILDING',
                                                cityId: city.id,
                                                building: cbKey,
                                                delta: 1,
                                              })
                                            }
                                            className="px-2 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#F59E0B] disabled:opacity-40 text-[#E6EDF3]"
                                            title="Отключить 1 здание (освободить рабочую силу)"
                                          >
                                            Откл. −1
                                          </button>
                                          <button
                                            type="button"
                                            disabled={pausedCount <= 0}
                                            onClick={() =>
                                              onDispatch({
                                                type: 'TOGGLE_PAUSE_CITY_BUILDING',
                                                cityId: city.id,
                                                building: cbKey,
                                                delta: -1,
                                              })
                                            }
                                            className="px-2 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] disabled:opacity-40 text-[#E6EDF3]"
                                            title="Включить 1 здание"
                                          >
                                            Вкл. +1
                                          </button>
                                        </>
                                      )}
                                      <button
                                        type="button"
                                        disabled={pendingDemolish >= count}
                                        onClick={() =>
                                          onDispatch({
                                            type: 'DEMOLISH_CITY_BUILDING',
                                            cityId: city.id,
                                            building: cbKey,
                                          })
                                        }
                                        title="Снести 1 здание на следующий ход (возврат 50% ресурсов)"
                                        className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#EF4444] disabled:opacity-35 text-[#EF4444] flex items-center gap-1"
                                      >
                                        <Trash2 className="w-3 h-3" />
                                      </button>
                                    </div>
                                  </div>
                                  {pendingDemolish > 0 && (
                                    <div className="p-1.5 rounded border border-[#EF4444]/50 bg-[#EF4444]/10 space-y-0.5 text-[10.5px]">
                                      <div className="flex items-center justify-between gap-2">
                                        <span className="text-[#FCA5A5] font-medium">
                                          Под снос на след. ход: {pendingDemolish} шт. (50%)
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            onDispatch({
                                              type: 'CANCEL_DEMOLISH_CITY_BUILDING',
                                              cityId: city.id,
                                              building: cbKey,
                                            })
                                          }
                                          className="px-1.5 py-0.5 rounded border border-[#EF4444]/50 bg-[#141A21] hover:border-[#E6EDF3] text-[#E6EDF3]"
                                        >
                                          Отменить
                                        </button>
                                      </div>
                                      <div className="flex items-center gap-1 flex-wrap">
                                        <span className="text-[#8B98A8]">За 1 шт.:</span>
                                        <RefundLabel cost={demolishRefund} compact />
                                      </div>
                                    </div>
                                  )}
                                  <div className="flex items-center justify-between gap-2 text-[10.5px]">
                                    <span className="text-[#8B98A8]">
                                      Мощность активных:
                                    </span>
                                    <div className="flex items-center gap-1 font-mono-tabular">
                                      <button
                                        type="button"
                                        disabled={count === 1 ? unpausedCount <= 0 : unpausedCount <= 0 || ratePct <= 10}
                                        onClick={() =>
                                          onDispatch({
                                            type: 'SET_CITY_BUILDING_RATE',
                                            cityId: city.id,
                                            building: cbKey,
                                            delta: -10,
                                          })
                                        }
                                        title="Снизить выпуск, расход ресурсов и рабочую силу на 10%"
                                        className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-35 text-[#E6EDF3]"
                                      >
                                        −10%
                                      </button>
                                      <span
                                        className={`w-9 text-center font-semibold ${
                                          effectiveRatePct === 0
                                            ? 'text-[#F59E0B]'
                                            : effectiveRatePct < 100
                                              ? 'text-[#38BDF8]'
                                              : 'text-[#E6EDF3]'
                                        }`}
                                      >
                                        {effectiveRatePct}%
                                      </span>
                                      <button
                                        type="button"
                                        disabled={
                                          count === 1
                                            ? unpausedCount > 0 && ratePct >= 100
                                            : unpausedCount <= 0 || ratePct >= 100
                                        }
                                        onClick={() =>
                                          onDispatch({
                                            type: 'SET_CITY_BUILDING_RATE',
                                            cityId: city.id,
                                            building: cbKey,
                                            delta: 10,
                                          })
                                        }
                                        title="Повысить выпуск, расход ресурсов и рабочую силу на 10%"
                                        className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] disabled:opacity-35 text-[#E6EDF3]"
                                      >
                                        +10%
                                      </button>
                                    </div>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        };

                        if (cityBuildTab === 'infra') {
                          return (
                            <div className="space-y-1.5">
                              {CITY_INFRA_BUILDINGS.map(renderCityBuildingRow)}
                            </div>
                          );
                        }

                        const citySpecialHexBuilds: HexBuildingType[] = [];
                        if (ruinsRem > 0 && !hasBuildingType('recycler')) citySpecialHexBuilds.push('recycler');
                        if (tile.deposit) {
                          const depExt = RAW_RESOURCE_META[tile.deposit.type].extractor;
                          if (!hasBuildingType(depExt)) {
                            citySpecialHexBuilds.push(depExt);
                          }
                        }
                        if (waterPumpSrc && tile.deposit?.type !== 'water' && !hasBuildingType('water_pump')) {
                          citySpecialHexBuilds.push('water_pump');
                        }
                        if (tile.terrain === 7 && !hasBuildingType('glacier_water_pump')) {
                          citySpecialHexBuilds.push('glacier_water_pump');
                        }
                        if (tile.terrain === 2 && !hasBuildingType('sawmill')) {
                          citySpecialHexBuilds.push('sawmill');
                        }
                        const cityEconHexList: HexBuildingType[] = [
                          ...citySpecialHexBuilds,
                          ...CITY_ECON_HEX_BUILDINGS,
                        ];

                        return (
                          <div className="space-y-2">
                            <div className="space-y-1.5">
                              {CITY_ECON_CITY_BUILDINGS.map(renderCityBuildingRow)}
                            </div>
                            <div className="pt-2 border-t border-[#2A3441]/70 space-y-1.5">
                              <div className="text-[11px] font-semibold text-[#8B98A8]">
                                Экономические объекты в городе
                              </div>
                              {cityEconHexList.map((bType) => {
                                const def = HEX_BUILDING_DEFS[bType];
                                if (bType === 'farm' && TERRAIN_FERTILITY[tile.terrain] <= 0) return null;
                                if (!isBuildingUnlocked(state, state.currentFaction, bType)) return null;
                                const isDeep = bType === 'deep_extractor';
                                const check = validateBuildOnHex(
                                  state,
                                  tile,
                                  bType,
                                  state.currentFaction,
                                  isDeep ? deepResource : undefined,
                                  buildMaterial
                                );
                                const preview = getHexBuildingPreview(
                                  state,
                                  tile,
                                  bType,
                                  waterFarmBonus,
                                  isDeep ? deepResource : undefined
                                );
                                const resolved = resolveHexBuildWithRoad(
                                  state,
                                  tile,
                                  def,
                                  buildMaterial,
                                  state.currentFaction
                                );
                                return (
                                  <div key={bType} className="space-y-1">
                                    {isDeep && (
                                      <div className="pt-1 flex items-center gap-1 whitespace-nowrap">
                                        {DEEP_EXTRACTOR_RESOURCES.map((rKey) => {
                                          const rMeta = RAW_RESOURCE_META[rKey];
                                          const active = deepResource === rKey;
                                          return (
                                            <button
                                              key={rKey}
                                              type="button"
                                              onClick={() => setDeepResource(rKey)}
                                              title={rMeta.name}
                                              className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular border transition-colors whitespace-nowrap ${
                                                active
                                                  ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                                                  : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                                              }`}
                                            >
                                              {rMeta.symbol}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    )}
                                    <button
                                      type="button"
                                      disabled={!check.ok}
                                      title={check.reason ?? `${def.description} (${preview.factorsText})`}
                                      onClick={() =>
                                        onDispatch({
                                          type: 'BUILD_HEX',
                                          x: hx,
                                          y: hy,
                                          building: bType,
                                          resource: isDeep ? deepResource : undefined,
                                          material: resolved.material,
                                        })
                                      }
                                      className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                                    >
                                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                        <span className="text-xs font-medium text-[#E6EDF3] truncate">
                                          {def.name}{' '}
                                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                                            · {resolved.buildTurns} х.
                                            {resolved.autoSwitched && (
                                              <span className="text-[#F59E0B]">
                                                {' '}
                                                [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                                              </span>
                                            )}
                                          </span>
                                        </span>
                                        <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                                          <Users className="w-3 h-3 text-[#64748B]" />
                                          {preview.workers} раб.
                                        </span>
                                      </div>
                                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                                        <FlowLabel flows={preview.flows} compact />
                                      </div>
                                      <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                        <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                                        <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                                        {resolved.procurementCredits > 0 && (
                                          <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                                            рынок +{resolved.procurementCredits} Кр
                                          </span>
                                        )}
                                      </div>
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })()}
                    </div>

                    {/* Unit Recruitment (from Models + Reserves + optional HQ) */}
                    <div className="pt-3 border-t border-[#2A3441] space-y-2">
                      {(() => {
                        const hqCount = state.units.filter(
                          (u) => u.owner === state.currentFaction && u.isHq
                        ).length;
                        const orderIdx = new Map(UNIT_CHASSIS_LIST.map((c, i) => [c, i]));
                        const models = getLatestFactionModels(state, state.currentFaction).sort(
                          (a, b) =>
                            (orderIdx.get(a.chassis) ?? 99) - (orderIdx.get(b.chassis) ?? 99)
                        );
                        const availPop = Math.max(0, city.pop - 500);
                        const hqLimitReached = recruitAsHq && hqCount >= HQ_LIMIT;
                        return (
                          <>
                            <div className="text-xs font-semibold text-[#E6EDF3] flex items-center justify-between gap-2">
                              <span>Формирование войск</span>
                              {city.builtUnitTurn === state.turn ? (
                                <span className="text-[11px] text-[#F59E0B]">Лимит: 1/ход</span>
                              ) : hqLimitReached ? (
                                <span className="text-[11px] text-[#EF4444]">
                                  Штабов {hqCount}/{HQ_LIMIT}
                                </span>
                              ) : null}
                            </div>

                            <label className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] text-[11px] cursor-pointer">
                              <span className="flex items-center gap-1.5 text-[#E6EDF3]">
                                <input
                                  type="checkbox"
                                  checked={recruitAsHq}
                                  onChange={(e) => setRecruitAsHq(e.target.checked)}
                                  className="accent-[#FACC15]"
                                />
                                <span>Сформировать как Штаб ({hqCount}/{HQ_LIMIT})</span>
                              </span>
                              <span className="font-mono-tabular text-[10px] text-[#FACC15]">
                                +15 HiT, +120 Кр
                              </span>
                            </label>

                            <div className="space-y-1.5">
                              {models.map((m) => {
                                const reserveAvail = getReserveAmount(state, state.currentFaction, m.id);
                                const minSteps = Math.max(1, Math.ceil(m.minFormSize / m.step));
                                const fullSteps = Math.max(minSteps, Math.round(m.fullSize / m.step));
                                let chosenSize = 0;
                                let chosenRes = 0;
                                let chosenFreshPop = 0;
                                let chosenCost: ReturnType<typeof addResourceCosts> = {};
                                let chosenProcCredits = 0;

                                for (let steps = fullSteps; steps >= minSteps; steps--) {
                                  const targetSize = steps * m.step;
                                  const fromRes = Math.min(
                                    targetSize,
                                    Math.floor(reserveAvail / m.step) * m.step
                                  );
                                  const freshSize = Math.max(0, targetSize - fromRes);
                                  const freshSteps = Math.ceil(freshSize / m.step);
                                  const freshPop = getPopulationForSize(m, freshSize);
                                  if (freshPop > availPop) continue;

                                  let cost = addResourceCosts(
                                    getModelStepsCost(m, freshSteps),
                                    getUnitPocketSupplyCost(m, targetSize)
                                  );
                                  if (recruitAsHq) cost = addResourceCosts(cost, HQ_SURCHARGE);
                                  const proc = resolveCostWithProcurement(
                                    stockpile,
                                    privStock,
                                    cost,
                                    autoProcure,
                                    city
                                  );
                                  if (proc.affordable) {
                                    chosenSize = targetSize;
                                    chosenRes = fromRes;
                                    chosenFreshPop = freshPop;
                                    chosenCost = cost;
                                    chosenProcCredits = proc.procurementCredits;
                                    break;
                                  }
                                }

                                const fallbackBase = addResourceCosts(
                                  getModelStepsCost(m, fullSteps),
                                  getUnitPocketSupplyCost(m, fullSteps * m.step)
                                );
                                const fallbackCost = recruitAsHq
                                  ? addResourceCosts(fallbackBase, HQ_SURCHARGE)
                                  : fallbackBase;
                                const displayCost = chosenSize > 0 ? chosenCost : fallbackCost;
                                const canRecruit =
                                  city.builtUnitTurn !== state.turn && !hqLimitReached && chosenSize > 0;

                                return (
                                  <button
                                    key={m.id}
                                    type="button"
                                    disabled={!canRecruit}
                                    onClick={() =>
                                      onDispatch({
                                        type: 'RECRUIT_UNIT',
                                        cityId: city.id,
                                        modelId: m.id,
                                        asHq: recruitAsHq,
                                      })
                                    }
                                    className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                                  >
                                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                      <span className="text-xs font-medium text-[#E6EDF3] truncate">
                                        {m.name}{' '}
                                        <span className="font-mono-tabular text-[10.5px] text-[#8B98A8] font-normal">
                                          Mk.{m.designVersion}
                                          {chosenSize > 0 && chosenSize < m.fullSize
                                            ? ` (${chosenSize}/${m.fullSize})`
                                            : ''}
                                        </span>
                                      </span>
                                      <span className="font-mono-tabular text-[10.5px] shrink-0">
                                        {chosenRes > 0 && (
                                          <span className="text-[#22C55E] mr-1.5">
                                            рез.{chosenRes}
                                          </span>
                                        )}
                                        <span className="text-[#F87171]">
                                          −{chosenSize > 0 ? chosenFreshPop : getPopulationForSize(m, m.fullSize)} чел.
                                        </span>
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular whitespace-nowrap">
                                      <span className="text-[#8B98A8]">
                                        Пх/Тх {m.softAtk}/{m.hardAtk} · Прб {m.penetration} · ОД {m.mv} · Дл {m.range}
                                      </span>
                                      {reserveAvail > 0 && chosenRes === 0 && (
                                        <span className="text-[#22C55E]">Рез: {reserveAvail}</span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                      <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                                      <CostLabel cost={displayCost} stockpile={stockpile} compact />
                                      {chosenProcCredits > 0 && (
                                        <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                                          рынок +{chosenProcCredits} Кр
                                        </span>
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        );
                      })()}
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          {/* Open-Map Construction */}
          {canAct && isOwnedByCurrent && !city && tile.terrain !== 0 && tile.terrain !== 6 && (
            <div className="p-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#E6EDF3]">
                  Строительство на гексе
                </span>
                {autoRoadPlan.neededTiles.length > 0 && (
                  <span className="text-[10.5px] font-mono-tabular text-[#E08A3C]">
                    + автодорога {autoRoadPlan.neededTiles.length} гекс.
                  </span>
                )}
              </div>
              {renderMaterialSelector()}
              {autoRoadPlan.neededTiles.length > 0 && (
                <div className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-[#8B98A8] shrink-0">Дорога к сети:</span>
                  <CostLabel cost={autoRoadPlan.cost} stockpile={stockpile} compact />
                </div>
              )}
              <div className="space-y-1.5">
                {INFRA_BUILD_LIST.map((bType) => {
                  const def = HEX_BUILDING_DEFS[bType];
                  if (bType === 'farm' && TERRAIN_FERTILITY[tile.terrain] <= 0) return null;
                  if (!isBuildingUnlocked(state, state.currentFaction, bType)) return null;
                  const isDeep = bType === 'deep_extractor';
                  const check = validateBuildOnHex(
                    state,
                    tile,
                    bType,
                    state.currentFaction,
                    isDeep ? deepResource : undefined,
                    buildMaterial
                  );
                  const preview = getHexBuildingPreview(
                    state,
                    tile,
                    bType,
                    waterFarmBonus,
                    isDeep ? deepResource : undefined
                  );
                  const resolved = resolveHexBuildWithRoad(
                    state,
                    tile,
                    def,
                    buildMaterial,
                    state.currentFaction
                  );
                  return (
                    <div key={bType} className="space-y-1">
                      {isDeep && (
                        <div className="pt-1 flex items-center gap-1 whitespace-nowrap">
                          {DEEP_EXTRACTOR_RESOURCES.map((rKey) => {
                            const rMeta = RAW_RESOURCE_META[rKey];
                            const active = deepResource === rKey;
                            return (
                              <button
                                key={rKey}
                                type="button"
                                onClick={() => setDeepResource(rKey)}
                                title={rMeta.name}
                                className={`px-2 py-0.5 rounded text-[11px] font-mono-tabular border transition-colors whitespace-nowrap ${
                                  active
                                    ? 'border-[#E08A3C] bg-[#E08A3C]/20 text-[#E6EDF3] font-semibold'
                                    : 'border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3]'
                                }`}
                              >
                                {rMeta.symbol}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <button
                        type="button"
                        disabled={!check.ok}
                        title={check.reason ?? `${def.description} (${preview.factorsText})`}
                        onClick={() =>
                          onDispatch({
                            type: 'BUILD_HEX',
                            x: hx,
                            y: hy,
                            building: bType,
                            resource: isDeep ? deepResource : undefined,
                            material: resolved.material,
                          })
                        }
                        className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                          <span className="text-xs font-medium text-[#E6EDF3] truncate">
                            {def.name}{' '}
                            <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                              · {resolved.buildTurns} х.
                              {resolved.autoSwitched && (
                                <span className="text-[#F59E0B]">
                                  {' '}
                                  [{resolved.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                                </span>
                              )}
                              {resolved.roadPlan.neededTiles.length > 0 &&
                                ` + дор. (${resolved.roadPlan.neededTiles.length})`}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1 font-mono-tabular text-[10.5px] text-[#8B98A8] shrink-0">
                            <Users className="w-3 h-3 text-[#64748B]" />
                            {preview.workers} раб.
                          </span>
                        </div>
                        <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                          <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                          <FlowLabel flows={preview.flows} compact />
                        </div>
                        <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                          <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                          <CostLabel cost={resolved.totalCost} stockpile={stockpile} compact />
                          {resolved.procurementCredits > 0 && (
                            <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                              рынок +{resolved.procurementCredits} Кр
                            </span>
                          )}
                        </div>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {canAct && !isOwnedByCurrent && !city && tile.terrain !== 0 && tile.terrain !== 6 && (
            <div className="p-4 text-xs text-[#8B98A8]">
              Чтобы строить здания и дороги на этом гексе, включите его в границы фракции: подведите сюда отряд.
            </div>
          )}
        </>
      )}
    </aside>
  );
};
