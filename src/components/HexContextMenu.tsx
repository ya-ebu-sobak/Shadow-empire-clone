import React, { useEffect, useRef, useState } from 'react';
import { Building2, Clock, Route, Trash2, Truck, Users, X } from 'lucide-react';
import {
  CITY_BUILDING_DEFS,
  CITY_ECON_CITY_BUILDINGS,
  CITY_ECON_HEX_BUILDINGS,
  CITY_INFRA_BUILDINGS,
  DEEP_EXTRACTOR_RESOURCES,
  HEX_BUILDING_DEFS,
  RAW_RESOURCE_META,
  ROAD_META,
  TERRAIN_FERTILITY,
  TERRAIN_NAMES,
  getCityBuildingDemolishRefund,
} from '../game/constants';
import {
  getCityBuildingPreview,
  getHexBuildingPreview,
  getPrivateStockpile,
  getWaterPumpSource,
  isAutoProcureEnabled,
  isBuildingUnlocked,
  resolveBuildingMaterial,
  resolveHexBuildWithRoad,
  resolveRoadMaterial,
  ruinsTotal,
} from '../game/economy';
import { tileHasRiver, tileHasSeaNeighbor } from '../game/hexMath';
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
} from '../game/types';
import { CostLabel, FlowLabel, RefundLabel } from './CostLabel';
import { HexBuildingCard } from './HexBuildingCard';

interface HexContextMenuProps {
  state: GameState;
  x: number;
  y: number;
  clientX: number;
  clientY: number;
  viewerFaction: number;
  logistics: LogisticsSnapshot;
  economy: EconomyBreakdown;
  waterBonus?: number;
  buildMaterial: BuildMaterial;
  onChangeBuildMaterial: (m: BuildMaterial) => void;
  onClose: () => void;
  onDispatch: (action: GameAction) => void;
  onBuildHex: (
    x: number,
    y: number,
    building: HexBuildingType,
    resource?: RawResourceType,
    material?: BuildMaterial
  ) => void;
  onBuildCity?: (cityId: string, building: CityBuildingType, material?: BuildMaterial) => void;
  onCancelCityProject?: (cityId: string) => void;
  onStartRoadDrag: (x: number, y: number, tier: RoadTier, material?: BuildMaterial) => void;
}

const GENERAL_BUILDINGS: HexBuildingType[] = [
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

export const HexContextMenu: React.FC<HexContextMenuProps> = ({
  state,
  x,
  y,
  clientX,
  clientY,
  viewerFaction,
  logistics,
  economy,
  waterBonus = 1,
  buildMaterial,
  onChangeBuildMaterial,
  onClose,
  onDispatch,
  onBuildHex,
  onBuildCity,
  onCancelCityProject,
  onStartRoadDrag,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [deepResource, setDeepResource] = useState<RawResourceType>('iron');
  const [cityBuildTab, setCityBuildTab] = useState<'infra' | 'economy'>('infra');
  const tile = state.tiles[y * state.width + x];
  const faction = state.currentFaction;
  const stockpile = state.stockpiles[faction];
  const privStock = getPrivateStockpile(state, faction);
  const autoProcure = isAutoProcureEnabled(state, faction);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [onClose]);

  if (!tile) return null;

  // Clamp popup inside viewport cleanly
  const menuW = 376;
  const maxMenuH = Math.min(540, window.innerHeight - 24);
  const left = Math.min(Math.max(12, clientX + 8), window.innerWidth - menuW - 12);
  const top = Math.min(Math.max(12, clientY + 8), window.innerHeight - maxMenuH - 12);

  const isOwned = tile.owner === faction;
  const city = state.cities.find((c) => c.x === x && c.y === y) ?? null;
  const hasCity = Boolean(city);
  const village = state.villages.find((v) => v.x === x && v.y === y) ?? null;
  const riverSet = new Set(state.riverEdges);
  const onRiver = tileHasRiver(riverSet, tile.x, tile.y, state.width, state.height);
  const onSea = tileHasSeaNeighbor(state.tiles, tile.x, tile.y, state.width, state.height);
  const waterSrc = getWaterPumpSource(state, tile, riverSet);
  const ruinsRem = ruinsTotal(tile.ruins);

  const hasBuildingType = (bt: HexBuildingType) =>
    tile.buildings.some((b) => b.type === bt) ||
    tile.buildingProjects.some((p) => p.kind === 'building' && p.buildingType === bt);

  const depositExtractor = tile.deposit
    ? RAW_RESOURCE_META[tile.deposit.type].extractor
    : null;
  const forestSawmill: HexBuildingType | null =
    tile.terrain === 2 ? 'sawmill' : null;

  const specialBuilds: HexBuildingType[] = [];
  if (!hasCity) {
    if (ruinsRem > 0 && !hasBuildingType('recycler')) specialBuilds.push('recycler');
    if (depositExtractor && !hasBuildingType(depositExtractor)) specialBuilds.push(depositExtractor);
    if (waterSrc && tile.deposit?.type !== 'water' && !hasBuildingType('water_pump')) {
      specialBuilds.push('water_pump');
    }
    if (tile.terrain === 7 && !hasBuildingType('glacier_water_pump')) {
      specialBuilds.push('glacier_water_pump');
    }
    if (forestSawmill && !hasBuildingType(forestSawmill)) specialBuilds.push(forestSawmill);
  }

  const autoRoadPlan =
    isOwned && !hasCity && tile.terrain !== 0 && tile.terrain !== 6
      ? findAutoRoadPlan(state, tile.x, tile.y, faction, buildMaterial)
      : { pathTiles: [], neededTiles: [], cost: {} };

  const showMaterialToggle = isOwned || Boolean(city && city.owner === faction);

  return (
    <div
      ref={menuRef}
      style={{ left, top, width: menuW, maxHeight: maxMenuH }}
      className="fixed z-50 bg-[#182028] border border-[#2A3441] rounded-lg shadow-2xl overflow-hidden flex flex-col"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* Header */}
      <div className="px-3 py-2 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-2 shrink-0">
        <div className="text-xs font-semibold text-[#E6EDF3] truncate">
          {city ? city.name : village ? `Деревня ${village.name}` : TERRAIN_NAMES[tile.terrain]}{' '}
          <span className="font-mono-tabular text-[#8B98A8] font-normal">
            [{x}, {y}]
          </span>
          {tile.deposit && (
            <span
              className="ml-2 font-mono-tabular"
              style={{ color: RAW_RESOURCE_META[tile.deposit.type].color }}
            >
              {RAW_RESOURCE_META[tile.deposit.type].symbol}
            </span>
          )}
          {ruinsRem > 0 && (
            <span className="ml-2 font-mono-tabular text-[#D97706]">РН</span>
          )}
          {onRiver && (
            <span className="ml-2 text-[#38BDF8] font-normal">· Река</span>
          )}
          {!onRiver && onSea && (
            <span className="ml-2 text-[#38BDF8] font-normal">· Море</span>
          )}
        </div>
        <button
          type="button"
          onClick={onClose}
          className="text-[#8B98A8] hover:text-[#E6EDF3] p-0.5"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Top Material Selector (Wood vs Steel) + City Tabs */}
      {showMaterialToggle && (
        <div className="px-3 py-1.5 bg-[#141A21]/80 border-b border-[#2A3441] space-y-1.5 text-[11px] shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[#8B98A8] shrink-0">Материал стройки:</span>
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
          {city && city.owner === faction && (
            <div className="grid grid-cols-2 gap-1">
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
          )}
        </div>
      )}

      <div className="p-2 overflow-y-auto space-y-2.5 text-xs">
        {/* Existing Buildings on Hex (Production control, Upgrade, Nationalize/Merge in one card) */}
        {isOwned && tile.buildings.length > 0 && (
          <div className="rounded border border-[#2A3441] bg-[#141A21]/50 divide-y divide-[#2A3441] overflow-hidden">
            {tile.buildings.map((b) => (
              <HexBuildingCard
                key={b.id}
                state={state}
                tile={tile}
                building={b}
                viewerFaction={viewerFaction}
                canAct
                logistics={logistics}
                economy={economy}
                waterBonus={waterBonus}
                buildMaterial={buildMaterial}
                onDispatch={onDispatch}
                onAfterOneShot={onClose}
                compact
              />
            ))}
          </div>
        )}

        {/* Active Construction Projects on Hex */}
        {isOwned && (tile.roadProject || tile.buildingProjects.length > 0) && (
          <div className="space-y-1.5 pt-0.5">
            <div className="px-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#F59E0B]">
              <Clock className="w-3 h-3" />
              <span>Идёт строительство</span>
            </div>
            {tile.roadProject && (() => {
              const rp = tile.roadProject;
              return (
                <div className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] space-y-0.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[#E6EDF3] truncate">
                      <Truck className="w-3 h-3 text-[#E08A3C] shrink-0" />
                      <span className="truncate">
                        {ROAD_META[rp.targetRoad ?? 1].name} · {rp.turnsDone}/{rp.turnsTotal} х.
                        {rp.materialsTotal > 0 ? ` (${rp.materialsDelivered}/${rp.materialsTotal})` : ''}
                      </span>
                    </span>
                    {rp.faction === faction && !rp.fundedByPool && (
                      <button
                        type="button"
                        onClick={() => {
                          onDispatch({
                            type: 'CANCEL_HEX_PROJECT',
                            x,
                            y,
                            projectKind: 'road',
                          });
                          onClose();
                        }}
                        className="text-[#8B98A8] hover:text-[#EF4444] shrink-0"
                      >
                        Отмена
                      </button>
                    )}
                  </div>
                  {(rp.waitingForMaterials || rp.stalledReason) && (
                    <div className="text-[10px] text-[#F59E0B] truncate">
                      {rp.stalledReason ?? 'Ожидание доставки материалов'}
                    </div>
                  )}
                </div>
              );
            })()}
            {tile.buildingProjects.map((bp) => {
              const bDef = bp.buildingType ? HEX_BUILDING_DEFS[bp.buildingType] : null;
              const title =
                bp.kind === 'upgrade' && bDef
                  ? `Модернизация: ${bDef.name} (Ур. ${bp.targetLevel})`
                  : bDef?.name ?? 'Объект';
              return (
                <div
                  key={bp.id}
                  className="px-2.5 py-1.5 rounded border border-[#E08A3C]/50 bg-[#141A21] space-y-0.5 text-[11px]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[#E6EDF3] truncate">
                      <Truck className="w-3 h-3 text-[#E08A3C] shrink-0" />
                      <span className="truncate">
                        {title} · {bp.turnsDone}/{bp.turnsTotal} х.
                        {bp.materialsTotal > 0 ? ` (${bp.materialsDelivered}/${bp.materialsTotal})` : ''}
                      </span>
                    </span>
                    {bp.faction === faction && !bp.fundedByPool && (
                      <button
                        type="button"
                        onClick={() => {
                          onDispatch({
                            type: 'CANCEL_HEX_PROJECT',
                            x,
                            y,
                            projectKind: 'building',
                            projectId: bp.id,
                          });
                          onClose();
                        }}
                        className="text-[#8B98A8] hover:text-[#EF4444] shrink-0"
                      >
                        Отмена
                      </button>
                    )}
                  </div>
                  {(bp.waitingForMaterials || bp.stalledReason) && (
                    <div className="text-[10px] text-[#F59E0B] truncate">
                      {bp.stalledReason ?? 'Ожидание доставки материалов'}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Roads -> starts continuous drag mode (owned territory only) */}
        {(isOwned || Boolean(city && city.owner === faction)) && (
          <div className={`space-y-1 ${isOwned && tile.buildings.length > 0 ? 'pt-1 border-t border-[#2A3441]' : ''}`}>
            <div className="px-1 flex items-center gap-1.5 text-[11px] font-semibold text-[#E08A3C]">
              <Route className="w-3 h-3" />
              <span>Протянуть дорогу (трасса)</span>
            </div>
            <div className="grid grid-cols-1 gap-1">
              {([1, 2, 3] as RoadTier[]).map((tier) => {
                const check = validateBuildRoad(state, tile, tier, faction, false, buildMaterial);
                const resolvedRoad = resolveRoadMaterial(
                  stockpile,
                  tier,
                  buildMaterial,
                  privStock,
                  autoProcure
                );
                const canStart = check.ok || tile.owner === faction || Boolean(city && city.owner === faction);
                return (
                  <button
                    key={tier}
                    type="button"
                    disabled={!canStart}
                    onClick={() => {
                      onStartRoadDrag(x, y, tier, resolvedRoad.material);
                      onClose();
                    }}
                    className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-50 text-left transition-colors space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                      <span className="text-[#E6EDF3] font-medium truncate">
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

        {/* City Infrastructure or Economy on Owned City Hex */}
        {city && city.owner === faction && (
          <div className="space-y-1.5 pt-1 border-t border-[#2A3441]">
            <div className="px-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#8B98A8]">
              <span className="flex items-center gap-1.5">
                <Building2 className="w-3 h-3 text-[#E08A3C]" />
                <span>
                  {cityBuildTab === 'infra' ? 'Городская инфраструктура' : 'Экономическая'}
                </span>
              </span>
              {city.construction && (
                <span className="text-[#F59E0B] font-normal">Гор. очередь занята</span>
              )}
            </div>
            {city.construction && (
              <div className="px-2.5 py-1.5 rounded border border-[#E08A3C]/50 bg-[#141A21] space-y-0.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#E6EDF3] truncate">
                    {CITY_BUILDING_DEFS[city.construction.building].name} · {city.construction.turnsDone}/{city.construction.turnsTotal} х.
                    {city.construction.materialsTotal
                      ? ` (${city.construction.materialsDelivered ?? 0}/${city.construction.materialsTotal})`
                      : ''}
                  </span>
                  {!city.construction.fundedByPrivate && onCancelCityProject && (
                    <button
                      type="button"
                      onClick={() => {
                        onCancelCityProject(city.id);
                        onClose();
                      }}
                      className="text-[#8B98A8] hover:text-[#EF4444] shrink-0"
                    >
                      Отмена
                    </button>
                  )}
                </div>
                {(city.construction.waitingForMaterials || city.construction.stalledReason) && (
                  <div className="text-[10px] text-[#F59E0B] truncate">
                    {city.construction.stalledReason ?? 'Ожидание доставки материалов'}
                  </div>
                )}
              </div>
            )}

            {(() => {
              const renderCityRow = (cbKey: CityBuildingType) => {
                const cb = CITY_BUILDING_DEFS[cbKey];
                const count = city.buildings[cbKey];
                const pendingDemolish = Math.min(count, city.pendingDemolishes?.[cbKey] ?? 0);
                const resolved = resolveBuildingMaterial(
                  stockpile,
                  cb,
                  buildMaterial,
                  {},
                  privStock,
                  autoProcure
                );
                const creditsOk = stockpile.derived.credits >= (resolved.totalCost.derived?.credits ?? 0);
                const locked = Boolean(city.construction) || !creditsOk;
                const cityPreview = getCityBuildingPreview(cbKey);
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
                      onClick={() => {
                        onBuildCity?.(city.id, cbKey, resolved.material);
                        onClose();
                      }}
                      className="w-full px-2.5 py-1.5 hover:bg-[#1B242E] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-[#E6EDF3] font-medium truncate">
                          {cb.name}{' '}
                          <span className="font-mono-tabular text-[11px] text-[#8B98A8] font-normal">
                            ({count}) · {resolved.buildTurns} х.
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
                    </button>
                    {count > 0 && (
                      <div className="px-2.5 py-1 border-t border-[#2A3441]/70 bg-[#10151B] space-y-1 text-[10.5px]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8B98A8]">Построено: {count} шт.</span>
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
                            <span>Снос 50%</span>
                          </button>
                        </div>
                        {pendingDemolish > 0 && (
                          <div className="p-1.5 rounded border border-[#EF4444]/50 bg-[#EF4444]/10 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[#FCA5A5] font-medium">
                                Под снос на след. ход: {pendingDemolish} шт.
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
                              <span className="text-[#8B98A8]">Вернётся:</span>
                              <RefundLabel cost={demolishRefund} compact />
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              };

              if (cityBuildTab === 'infra') {
                return CITY_INFRA_BUILDINGS.map(renderCityRow);
              }

              const citySpecialHexBuilds: HexBuildingType[] = [];
              if (ruinsRem > 0 && !hasBuildingType('recycler')) citySpecialHexBuilds.push('recycler');
              if (depositExtractor && !hasBuildingType(depositExtractor)) {
                citySpecialHexBuilds.push(depositExtractor);
              }
              if (waterSrc && tile.deposit?.type !== 'water' && !hasBuildingType('water_pump')) {
                citySpecialHexBuilds.push('water_pump');
              }
              if (tile.terrain === 7 && !hasBuildingType('glacier_water_pump')) {
                citySpecialHexBuilds.push('glacier_water_pump');
              }
              if (forestSawmill && !hasBuildingType('sawmill')) {
                citySpecialHexBuilds.push('sawmill');
              }
              const cityEconHexList: HexBuildingType[] = [
                ...citySpecialHexBuilds,
                ...CITY_ECON_HEX_BUILDINGS,
              ];

              return (
                <>
                  {CITY_ECON_CITY_BUILDINGS.map(renderCityRow)}
                  <div className="pt-1 px-1 text-[11px] font-semibold text-[#8B98A8]">
                    Экономические объекты в городе
                  </div>
                  {cityEconHexList.map((bType) => {
                    if (bType === 'farm' && TERRAIN_FERTILITY[tile.terrain] <= 0) return null;
                    if (!isBuildingUnlocked(state, faction, bType)) return null;
                    const isDeep = bType === 'deep_extractor';
                    const def = HEX_BUILDING_DEFS[bType];
                    const check = validateBuildOnHex(
                      state,
                      tile,
                      bType,
                      faction,
                      isDeep ? deepResource : undefined,
                      buildMaterial
                    );
                    const preview = getHexBuildingPreview(
                      state,
                      tile,
                      bType,
                      waterBonus,
                      isDeep ? deepResource : undefined
                    );
                    const resolved = resolveHexBuildWithRoad(
                      state,
                      tile,
                      def,
                      buildMaterial,
                      faction
                    );
                    return (
                      <div key={bType} className="space-y-1">
                        {isDeep && (
                          <div className="px-1 pt-1 flex items-center gap-1 whitespace-nowrap">
                            {DEEP_EXTRACTOR_RESOURCES.map((rKey) => {
                              const rMeta = RAW_RESOURCE_META[rKey];
                              const active = deepResource === rKey;
                              return (
                                <button
                                  key={rKey}
                                  type="button"
                                  onClick={() => setDeepResource(rKey)}
                                  title={rMeta.name}
                                  className={`px-2 py-0.5 rounded text-[10.5px] font-mono-tabular border transition-colors whitespace-nowrap ${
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
                          onClick={() => {
                            onBuildHex(
                              x,
                              y,
                              bType,
                              isDeep ? deepResource : undefined,
                              resolved.material
                            );
                            onClose();
                          }}
                          className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                            <span className="text-[#E6EDF3] font-medium truncate">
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
                            {resolved.procurementCredits > 0 ? (
                              <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                                рынок +{resolved.procurementCredits} Кр
                              </span>
                            ) : !resolved.affordable &&
                              stockpile.derived.credits >= (resolved.totalCost.derived?.credits ?? 0) ? (
                              <span className="text-[10px] text-[#F59E0B] shrink-0">под заказ</span>
                            ) : null}
                          </div>
                        </button>
                      </div>
                    );
                  })}
                </>
              );
            })()}
          </div>
        )}

        {/* Resource Extractor / Sawmill / Ruins Recycler / River & Sea Water Pump */}
        {isOwned && specialBuilds.length > 0 && (
          <div className="space-y-1 pt-1 border-t border-[#2A3441]">
            <div className="px-1 text-[11px] font-semibold text-[#8B98A8]">
              {hasCity ? 'Разбор городских руин' : 'Добыча ресурсов и разбор руин'}
            </div>
            {specialBuilds.map((bType) => {
              const def = HEX_BUILDING_DEFS[bType];
              const check = validateBuildOnHex(state, tile, bType, faction, undefined, buildMaterial);
              const preview = getHexBuildingPreview(state, tile, bType, waterBonus);
              const resolved = resolveHexBuildWithRoad(state, tile, def, buildMaterial, faction);
              return (
                <button
                  key={bType}
                  type="button"
                  disabled={!check.ok}
                  title={check.reason ?? `${def.description} (${preview.factorsText})`}
                  onClick={() => {
                    onBuildHex(x, y, bType, undefined, resolved.material);
                    onClose();
                  }}
                  className="w-full px-2.5 py-1.5 rounded border border-[#E08A3C]/60 bg-[#E08A3C]/10 hover:bg-[#E08A3C]/20 disabled:opacity-55 text-left transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                    <span className="text-[#E6EDF3] font-semibold truncate">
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
                    {resolved.procurementCredits > 0 ? (
                      <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                        рынок +{resolved.procurementCredits} Кр
                      </span>
                    ) : !resolved.affordable &&
                      stockpile.derived.credits >= (resolved.totalCost.derived?.credits ?? 0) ? (
                      <span className="text-[10px] text-[#F59E0B] shrink-0">под заказ</span>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* General Controlled Territory Buildings */}
        {!hasCity && (
          isOwned ? (
            <div className="space-y-1 pt-1 border-t border-[#2A3441]">
              <div className="px-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-[#8B98A8]">
                <span>Строительство на гексе</span>
                {autoRoadPlan.neededTiles.length > 0 && (
                  <span className="font-mono-tabular text-[10px] text-[#E08A3C]">
                    + автодорога ({autoRoadPlan.neededTiles.length} гекс.)
                  </span>
                )}
              </div>
              {autoRoadPlan.neededTiles.length > 0 && (
                <div className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] flex items-center justify-between gap-2 text-[10.5px]">
                  <span className="text-[#8B98A8] shrink-0">Дорога к сети:</span>
                  <CostLabel cost={autoRoadPlan.cost} stockpile={stockpile} compact />
                </div>
              )}
              {GENERAL_BUILDINGS.map((bType) => {
                if (bType === 'farm' && TERRAIN_FERTILITY[tile.terrain] <= 0) return null;
                if (!isBuildingUnlocked(state, faction, bType)) return null;
                const isDeep = bType === 'deep_extractor';
                const def = HEX_BUILDING_DEFS[bType];
                const check = validateBuildOnHex(
                  state,
                  tile,
                  bType,
                  faction,
                  isDeep ? deepResource : undefined,
                  buildMaterial
                );
                const preview = getHexBuildingPreview(
                  state,
                  tile,
                  bType,
                  waterBonus,
                  isDeep ? deepResource : undefined
                );
                const resolved = resolveHexBuildWithRoad(
                  state,
                  tile,
                  def,
                  buildMaterial,
                  faction
                );
                return (
                  <div key={bType} className="space-y-1">
                    {isDeep && (
                      <div className="px-1 pt-1 flex items-center gap-1 whitespace-nowrap">
                        {DEEP_EXTRACTOR_RESOURCES.map((rKey) => {
                          const rMeta = RAW_RESOURCE_META[rKey];
                          const active = deepResource === rKey;
                          return (
                            <button
                              key={rKey}
                              type="button"
                              onClick={() => setDeepResource(rKey)}
                              title={rMeta.name}
                              className={`px-2 py-0.5 rounded text-[10.5px] font-mono-tabular border transition-colors whitespace-nowrap ${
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
                      onClick={() => {
                        onBuildHex(
                          x,
                          y,
                          bType,
                          isDeep ? deepResource : undefined,
                          resolved.material
                        );
                        onClose();
                      }}
                      className="w-full px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-55 text-left transition-colors space-y-1"
                    >
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <span className="text-[#E6EDF3] font-medium truncate">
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
                        {resolved.procurementCredits > 0 ? (
                          <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                            рынок +{resolved.procurementCredits} Кр
                          </span>
                        ) : !resolved.affordable &&
                          stockpile.derived.credits >= (resolved.totalCost.derived?.credits ?? 0) ? (
                          <span className="text-[10px] text-[#F59E0B] shrink-0">под заказ</span>
                        ) : null}
                      </div>
                    </button>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="px-1 pt-1 border-t border-[#2A3441] text-[11px] text-[#8B98A8]">
              Здания и дороги можно строить только на своей территории.
            </div>
          )
        )}
      </div>
    </div>
  );
};
