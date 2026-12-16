import React, { useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Clock,
  Droplets,
  Flame,
  Landmark,
  Pause,
  Play,
  Route,
  Trash2,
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
  DEEP_EXTRACTOR_RESOURCES,
  DIFFICULTY_LABELS,
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  INCOME_TAX_STEPS,
  MAX_HEX_LEVEL,
  MIN_CITY_POP_RECRUIT,
  PUBLIC_WAGE_STEPS,
  RAW_RESOURCE_META,
  ROAD_META,
  SALES_TAX_STEPS,
  SUBSIDY_PER_TURN_STEPS,
  TERRAIN_FERTILITY,
  TERRAIN_NAMES,
  UNIT_DEFS,
  getCityBuildingDemolishRefund,
  getCityBuildingRate,
} from '../game/constants';
import {
  formatPop,
  getActiveCityBuildings,
  getCityBuildingPreview,
  getCityPopCap,
  getHexBuildingPreview,
  getPrivateStockpile,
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
  hexKey,
  tileHasRiver,
  tileHasSeaNeighbor,
} from '../game/hexMath';
import { findAutoRoadPlan } from '../game/logistics';
import { validateBuildOnHex, validateBuildRoad } from '../game/reducer';
import type {
  BuildMaterial,
  CityBuildingType,
  EconomyBreakdown,
  GameAction,
  GameState,
  HexBuildingType,
  LogisticsSnapshot,
  RawResourceType,
  RoadTier,
  UnitType,
} from '../game/types';
import { CostLabel, FlowLabel, RefundLabel } from './CostLabel';
import { HexBuildingCard } from './HexBuildingCard';

interface HexInspectorProps {
  state: GameState;
  selectedHex: [number, number] | null;
  selectedUnitId: number | null;
  viewerFaction: number;
  canAct: boolean;
  logistics: LogisticsSnapshot;
  economy: EconomyBreakdown;
  visible: Set<string>;
  buildMaterial: BuildMaterial;
  onChangeBuildMaterial: (m: BuildMaterial) => void;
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

function statBarColor(val: number): string {
  if (val >= 65) return 'bg-[#22C55E]';
  if (val >= 40) return 'bg-[#F59E0B]';
  return 'bg-[#EF4444]';
}

export const HexInspector: React.FC<HexInspectorProps> = ({
  state,
  selectedHex,
  selectedUnitId,
  viewerFaction,
  canAct,
  logistics,
  economy,
  visible,
  buildMaterial,
  onChangeBuildMaterial,
  onDispatch,
  onStartRoadDrag,
}) => {
  const [deepResource, setDeepResource] = useState<RawResourceType>('iron');
  const [cityBuildTab, setCityBuildTab] = useState<'infra' | 'economy'>('infra');
  if (!selectedHex) {
    return (
      <aside className="w-[352px] lg:w-[376px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto">
        <div className="p-4 border-b border-[#2A3441]">
          <h2 className="text-sm font-semibold text-[#E6EDF3]">Тактический инспектор</h2>
          <p className="text-xs text-[#8B98A8] mt-1 leading-relaxed">
            ЛКМ — выбор гекса, города, деревни или отряда. ПКМ по карте — движение/атака либо меню застройки.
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
  const unitOnTile = state.units.find(
    (u) => u.x === hx && u.y === hy && (u.owner === viewerFaction || isVisible)
  );
  const activeUnit = selectedUnitId
    ? state.units.find((u) => u.id === selectedUnitId)
    : unitOnTile;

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
  const hasHexBuilding =
    tile.buildings.length > 0 ||
    tile.buildingProjects.some((p) => p.kind === 'building');
  const hasPublicRecycler =
    tile.buildings.some((b) => b.type === 'recycler' && b.ownership === 'public') ||
    tile.buildingProjects.some(
      (p) => p.kind === 'building' && p.buildingType === 'recycler' && p.ownership !== 'private'
    );

  const autoRoadPlan =
    canAct &&
    isOwnedByCurrent &&
    !city &&
    !hasHexBuilding &&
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
    ? getNeighbors(village.x, village.y, state.width, state.height).some(
        ([nx, ny]) => state.tiles[ny * state.width + nx].road > 0
      )
    : false;

  return (
    <aside className="w-[352px] lg:w-[376px] shrink-0 bg-[#182028] border-l border-[#2A3441] flex flex-col h-full overflow-y-auto">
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
          {activeUnit && activeUnit.x === hx && activeUnit.y === hy && (
            <div className="p-4 border-b border-[#2A3441] space-y-2.5 bg-[#1B242E]">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-[#E6EDF3]">
                  Отряд: {UNIT_DEFS[activeUnit.type].name}
                </span>
                <span className="font-mono-tabular text-xs text-[#E6EDF3]">
                  HP {activeUnit.hp}/10 · Ход {activeUnit.mv}
                </span>
              </div>
              <div className="text-xs text-[#8B98A8] flex items-center justify-between">
                <span>
                  Атака {UNIT_DEFS[activeUnit.type].atk} · Защ {UNIT_DEFS[activeUnit.type].def} · Дальн{' '}
                  {UNIT_DEFS[activeUnit.type].range}
                </span>
                <span
                  className={
                    logistics.hexes[k]?.inSupply ? 'text-[#22C55E]' : 'text-[#EF4444]'
                  }
                >
                  {logistics.hexes[k]?.inSupply ? 'Снабжение OK' : 'Нет снабжения'}
                </span>
              </div>

              {canAct && activeUnit.owner === state.currentFaction && activeUnit.type === 'eng' && (
                <div className="pt-1 space-y-1.5">
                  <div className="text-[11px] text-[#8B98A8]">Инженерная прокладка дороги:</div>
                  {renderMaterialSelector(true)}
                  <div className="grid grid-cols-1 gap-1.5">
                    {([1, 2, 3] as RoadTier[]).map((tier) => {
                      const check = validateBuildRoad(
                        state,
                        tile,
                        tier,
                        activeUnit.owner,
                        true,
                        buildMaterial
                      );
                      const resolvedRoad = resolveRoadMaterial(
                        stockpile,
                        tier,
                        buildMaterial,
                        privStock,
                        autoProcure
                      );
                      return (
                        <button
                          key={tier}
                          type="button"
                          disabled={!check.ok || activeUnit.mv < 1}
                          onClick={() =>
                            onDispatch({
                              type: 'ENGINEER_ROAD',
                              unitId: activeUnit.id,
                              tier,
                              material: resolvedRoad.material,
                            })
                          }
                          className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                            <span className="text-[11px] font-medium text-[#E6EDF3] truncate">
                              {ROAD_META[tier].name}
                              {resolvedRoad.autoSwitched && (
                                <span className="text-[#F59E0B] font-mono-tabular font-normal">
                                  {' '}
                                  [{resolvedRoad.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                                </span>
                              )}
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
            </div>
          )}

          {/* Logistics Hex Telemetry */}
          {tile.owner === viewerFaction && logi && (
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
          )}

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
                  !rp.engineerCarried &&
                  !rp.fundedByPool &&
                  (logi?.storageDeliveryLis ?? 0) <= 0 &&
                  rp.materialsDelivered < rp.materialsTotal;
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
                    <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                      <div
                        className={`h-full ${stalled ? 'bg-[#EF4444]' : rp.ownership === 'private' ? 'bg-[#FACC15]' : 'bg-[#22C55E]'}`}
                        style={{ width: `${matPct}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              {tile.buildingProjects.map((bp) => {
                const bDef = bp.buildingType ? HEX_BUILDING_DEFS[bp.buildingType] : null;
                const matPct = bp.materialsTotal > 0 ? Math.min(100, Math.round((bp.materialsDelivered / bp.materialsTotal) * 100)) : 100;
                const stalled =
                  !bp.fundedByPool &&
                  (logi?.storageDeliveryLis ?? 0) <= 0 &&
                  bp.materialsDelivered < bp.materialsTotal;
                const title =
                  bp.kind === 'upgrade' && bDef
                    ? `Модернизация: ${bDef.name} (Ур. ${bp.targetLevel})`
                    : bDef?.name ?? 'Объект';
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
                    <div className="h-1.5 rounded bg-[#232D38] overflow-hidden">
                      <div
                        className={`h-full ${
                          stalled ? 'bg-[#EF4444]' : bp.ownership === 'private' ? 'bg-[#FACC15]' : 'bg-[#22C55E]'
                        }`}
                        style={{ width: `${matPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Road Construction Section */}
          {canAct && !city && tile.terrain !== 0 && tile.terrain !== 6 && (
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

              {canAct && isOwnedByCurrent && ruinsRem > 0 && !city && !hasHexBuilding && (() => {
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

              {canAct && isOwnedByCurrent && waterPumpSrc && !hasHexBuilding && (() => {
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
          {canAct && isOwnedByCurrent && tile.terrain === 7 && !city && !hasHexBuilding && (() => {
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
          {canAct && isOwnedByCurrent && tile.terrain === 2 && !city && !hasHexBuilding && (() => {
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

              {canAct && isOwnedByCurrent && !city && !hasHexBuilding && (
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
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  publicWage: stepValue(PUBLIC_WAGE_STEPS, city.policy.publicWage, -1),
                                },
                              })
                            }
                            className="w-6 h-6 rounded border border-[#2A3441] hover:border-[#E08A3C] text-[#E6EDF3]"
                          >
                            −
                          </button>
                          <span className="font-mono-tabular w-10 text-center text-[#E6EDF3]">
                            {city.policy.publicWage.toFixed(1)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              onDispatch({
                                type: 'UPDATE_REGION_POLICY',
                                cityId: city.id,
                                patch: {
                                  publicWage: stepValue(PUBLIC_WAGE_STEPS, city.policy.publicWage, 1),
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
                                : 'Прогресс стройки'}
                            </span>
                            <span className="font-mono-tabular text-[#E6EDF3]">
                              Ход {city.construction.turnsDone}/{city.construction.turnsTotal}
                            </span>
                          </div>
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
                          const locked = Boolean(city.construction) || !resolved.affordable;
                          const cityPreview = getCityBuildingPreview(cbKey);
                          const fullWorkers = count * cityPreview.workers;
                          const usedWorkers = Math.round(effectiveActive * cityPreview.workers);
                          const cityAlloc =
                            cbKey === 'hitech_fab' || cbKey === 'power_grid'
                              ? economy.buildingAllocations[`city:${city.id}:${cbKey}`]
                              : undefined;
                          const effectiveRatePct = unpausedCount > 0 ? ratePct : 0;
                          const demolishRefund = getCityBuildingDemolishRefund(city, cbKey, 0);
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
                                      {unpausedCount > 0 && ratePct < 100 ? ` · ${ratePct}%` : ''}) · {resolved.buildTurns} х.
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
                                    {cityPreview.workers} раб.
                                  </span>
                                </div>
                                <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                  <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ход</span>
                                  <FlowLabel flows={cityPreview.flows} compact />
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
                        if (ruinsRem > 0 && !hasPublicRecycler) citySpecialHexBuilds.push('recycler');
                        if (tile.deposit) {
                          const depExt = RAW_RESOURCE_META[tile.deposit.type].extractor;
                          if (!tile.buildings.some((b) => b.type === depExt && b.ownership === 'public') &&
                              !tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === depExt && p.ownership !== 'private')) {
                            citySpecialHexBuilds.push(depExt);
                          }
                        }
                        if (waterPumpSrc && tile.deposit?.type !== 'water') {
                          if (!tile.buildings.some((b) => b.type === 'water_pump' && b.ownership === 'public') &&
                              !tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === 'water_pump' && p.ownership !== 'private')) {
                            citySpecialHexBuilds.push('water_pump');
                          }
                        }
                        if (tile.terrain === 7) {
                          if (!tile.buildings.some((b) => b.type === 'glacier_water_pump' && b.ownership === 'public') &&
                              !tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === 'glacier_water_pump' && p.ownership !== 'private')) {
                            citySpecialHexBuilds.push('glacier_water_pump');
                          }
                        }
                        if (tile.terrain === 2) {
                          if (!tile.buildings.some((b) => b.type === 'sawmill' && b.ownership === 'public') &&
                              !tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === 'sawmill' && p.ownership !== 'private')) {
                            citySpecialHexBuilds.push('sawmill');
                          }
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

                    {/* Unit Recruitment */}
                    <div className="pt-3 border-t border-[#2A3441] space-y-1.5">
                      <div className="text-xs font-semibold text-[#E6EDF3] flex justify-between">
                        <span>Формирование войск</span>
                        {city.builtUnitTurn === state.turn ? (
                          <span className="text-[11px] text-[#F59E0B]">Лимит: 1/ход</span>
                        ) : city.pop < MIN_CITY_POP_RECRUIT ? (
                          <span className="text-[11px] text-[#EF4444]">Нужно ≥ 2 500 чел.</span>
                        ) : null}
                      </div>
                      <div className="space-y-1.5">
                        {(Object.keys(UNIT_DEFS) as UnitType[]).map((uKey) => {
                          const u = UNIT_DEFS[uKey];
                          const proc = resolveCostWithProcurement(
                            stockpile,
                            privStock,
                            u.cost,
                            autoProcure
                          );
                          const affordable = proc.affordable && city.pop >= MIN_CITY_POP_RECRUIT;
                          const locked = city.builtUnitTurn === state.turn || !affordable;
                          return (
                            <button
                              key={uKey}
                              type="button"
                              disabled={locked}
                              title={u.description}
                              onClick={() =>
                                onDispatch({ type: 'RECRUIT_UNIT', cityId: city.id, unitType: uKey })
                              }
                              className="w-full px-3 py-2 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                            >
                              <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                                <span className="text-xs font-medium text-[#E6EDF3] truncate">
                                  {u.name}
                                </span>
                                <span className="font-mono-tabular text-[10.5px] text-[#F87171] shrink-0">
                                  −{u.popCost} чел.
                                </span>
                              </div>
                              <div className="flex items-center justify-between gap-2 text-[10.5px] font-mono-tabular whitespace-nowrap">
                                <span className="text-[#8B98A8]">
                                  АТК {u.atk} · ЗАЩ {u.def} · ХОД {u.mv} · ДЛ {u.range}
                                </span>
                                {u.fuelUpkeep > 0 && (
                                  <span className="text-[#F87171]">
                                    −{(u.fuelUpkeep * 2).toFixed(0)} Топл/х
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                                <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Цена</span>
                                <CostLabel cost={u.cost} stockpile={stockpile} compact />
                                {proc.procurementCredits > 0 && (
                                  <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                                    рынок +{proc.procurementCredits} Кр
                                  </span>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </div>
            );
          })()}

          {/* Open-Map Construction (only when hex has no building) */}
          {canAct && isOwnedByCurrent && !city && !hasHexBuilding && tile.terrain !== 0 && tile.terrain !== 6 && (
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
              Чтобы строить здания на этом гексе, включите его в границы фракции: подведите юнит или проложите дорогу от соседней клетки.
            </div>
          )}
        </>
      )}
    </aside>
  );
};
