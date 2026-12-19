import React from 'react';
import { ArrowUpCircle, Pause, Play, Trash2, Users } from 'lucide-react';
import {
  FACTION_NAMES,
  HEX_BUILDING_DEFS,
  HEX_LEVEL_OUTPUT_MULT,
  MAX_HEX_LEVEL,
  PRIVATE_POOL_BUILD_COST,
  RAW_RESOURCE_META,
  getHalfResourceCost,
  getHexBuildingInvestedCost,
  getHexBuildingRate,
  getHexBuildingWorkers,
} from '../game/constants';
import {
  computeHexExtractionForecast,
  computeRecyclerForecast,
  getExistingHexBuildingFlows,
  getPrivateStockpile,
  isAutoProcureEnabled,
  resolveNationalizeHex,
  resolveUpgradeMaterial,
  ruinsTotal,
} from '../game/economy';
import type { NeutralEconomySnapshot, ResourceFlowToken } from '../game/economy';
import { tileHasRiver } from '../game/hexMath';
import type {
  BuildMaterial,
  EconomyBreakdown,
  GameAction,
  GameState,
  HexBuilding,
  HexTile,
  HexUpgradeLevel,
  LogisticsSnapshot,
} from '../game/types';
import { CostLabel, FlowLabel, RefundLabel } from './CostLabel';

interface HexBuildingCardProps {
  state: GameState;
  tile: HexTile;
  building: HexBuilding;
  viewerFaction: number;
  canAct: boolean;
  logistics: LogisticsSnapshot;
  economy: EconomyBreakdown;
  waterBonus: number;
  buildMaterial: BuildMaterial;
  neutralEco?: NeutralEconomySnapshot | null;
  onDispatch: (action: GameAction) => void;
  onAfterOneShot?: () => void;
  compact?: boolean;
}

export const HexBuildingCard: React.FC<HexBuildingCardProps> = ({
  state,
  tile,
  building: b,
  viewerFaction,
  canAct,
  logistics,
  economy,
  waterBonus,
  buildMaterial,
  neutralEco = null,
  onDispatch,
  onAfterOneShot,
  compact = false,
}) => {
  const hx = tile.x;
  const hy = tile.y;
  const isOwnedByCurrent = tile.owner === state.currentFaction;
  const isControlledByViewer = tile.owner === viewerFaction;
  const stockpile = state.stockpiles[state.currentFaction];
  const privStock = getPrivateStockpile(state, state.currentFaction);
  const autoProcure = isAutoProcureEnabled(state, state.currentFaction);
  const riverSet = new Set(state.riverEdges);
  const onRiver = tileHasRiver(riverSet, hx, hy, state.width, state.height);
  const ruinsRem = ruinsTotal(tile.ruins);

  const city = state.cities.find((c) => c.x === hx && c.y === hy) ?? null;
  const regionCity = tile.regionCityId
    ? state.cities.find((c) => c.id === tile.regionCityId) ?? null
    : null;
  const isNeutralCityActive =
    tile.owner === -1 &&
    regionCity?.owner === -1 &&
    Boolean(neutralEco);
  const isOperating = isControlledByViewer || isNeutralCityActive;

  const simState = isNeutralCityActive && neutralEco ? neutralEco.sim : state;
  const simTile =
    isNeutralCityActive && neutralEco
      ? neutralEco.sim.tiles[hy * state.width + hx] ?? tile
      : tile;
  const simBuilding =
    isNeutralCityActive && neutralEco
      ? simTile.buildings.find((nb) => nb.id === b.id) ?? { ...b, ownership: 'private' as const }
      : b;
  const simLogistics =
    isNeutralCityActive && neutralEco ? neutralEco.logistics : logistics;
  const simEconomy =
    isNeutralCityActive && neutralEco ? neutralEco.economy : economy;
  const simWaterBonus =
    isNeutralCityActive && neutralEco
      ? neutralEco.economy.waterRatio >= 1
        ? 1.3
        : 0.85
      : waterBonus;

  const regSnap = city
    ? simEconomy.regions.find((r) => r.cityId === city.id) ?? null
    : regionCity
      ? simEconomy.regions.find((r) => r.cityId === regionCity.id) ?? null
      : null;

  const bDef = HEX_BUILDING_DEFS[simBuilding.type];
  const isPriv = simBuilding.ownership === 'private';
  const saleVal = Math.round(PRIVATE_POOL_BUILD_COST[simBuilding.type] * simBuilding.level * 0.75);
  const requiredWorkers = getHexBuildingWorkers(simBuilding.type, simBuilding.level);
  const rate = getHexBuildingRate(simBuilding);
  const ratePct = Math.round(rate * 100);
  const bWfRatio = regSnap
    ? isPriv
      ? regSnap.privateWorkforceRatio
      : regSnap.publicWorkforceRatio
    : 1;
  const effectiveWorkers = isOperating
    ? Math.round(requiredWorkers * rate * (isNeutralCityActive ? bWfRatio : 1))
    : 0;

  const extractionForecast = isOperating
    ? computeHexExtractionForecast(
        simTile,
        simBuilding,
        simState,
        simLogistics,
        simEconomy.energyRatio,
        bWfRatio,
        simWaterBonus,
        riverSet
      )
    : null;

  const recyclerForecast =
    simBuilding.type === 'recycler' && isOperating
      ? computeRecyclerForecast(simTile, simBuilding, simLogistics, simEconomy.energyRatio, bWfRatio)
      : null;

  const recyclerFlows: ResourceFlowToken[] =
    simBuilding.type === 'recycler' && recyclerForecast
      ? [
          ...(recyclerForecast.credits > 0
            ? [{ label: `+${recyclerForecast.credits} Кред`, direction: 'in' as const }]
            : []),
          ...(recyclerForecast.steel > 0
            ? [{ label: `+${recyclerForecast.steel} Сталь`, direction: 'in' as const }]
            : []),
          ...(recyclerForecast.fuel > 0
            ? [{ label: `+${recyclerForecast.fuel} Топл`, direction: 'in' as const }]
            : []),
          ...(recyclerForecast.rare > 0
            ? [{ label: `+${recyclerForecast.rare} La`, direction: 'in' as const }]
            : []),
          ...(recyclerForecast.water > 0
            ? [{ label: `+${recyclerForecast.water} H₂O`, direction: 'in' as const }]
            : []),
          ...(recyclerForecast.food > 0
            ? [{ label: `+${recyclerForecast.food} Еда`, direction: 'in' as const }]
            : []),
          ...(recyclerForecast.hitech > 0
            ? [{ label: `+${recyclerForecast.hitech} HiTech`, direction: 'in' as const }]
            : []),
          ...(bDef.energyNeed > 0 && rate > 0
            ? [
                {
                  label: `−${Number((bDef.energyNeed * simBuilding.level * rate).toFixed(1))} Эн`,
                  direction: 'out' as const,
                },
              ]
            : []),
        ]
      : [];

  const allocRatio = simEconomy.buildingAllocations[simBuilding.id] ?? 1;
  const buildingFlows = !isOperating
    ? []
    : simBuilding.type === 'recycler'
      ? recyclerFlows
      : getExistingHexBuildingFlows(simTile, simBuilding, extractionForecast?.delivered, allocRatio);

  const resolvedUpgrade =
    b.ownership === 'public'
      ? resolveUpgradeMaterial(
          stockpile,
          b.type,
          b.level,
          buildMaterial,
          privStock,
          autoProcure
        )
      : null;
  const upgradeCreditsOk = resolvedUpgrade
    ? stockpile.derived.credits >= (resolvedUpgrade.totalCost.derived?.credits ?? 0)
    : false;
  const upgradeMissingMaterials = Boolean(
    resolvedUpgrade && !resolvedUpgrade.affordable && upgradeCreditsOk
  );

  const upgradingThis = tile.buildingProjects.some(
    (p) => p.kind === 'upgrade' && p.targetBuildingId === b.id
  );

  const hasPrivateOrUpgrading =
    upgradingThis ||
    tile.buildings.some(
      (other) =>
        other.id !== b.id &&
        other.type === b.type &&
        other.ownership === 'private' &&
        (other.type !== 'deep_extractor' || other.resource === b.resource)
    ) ||
    tile.buildingProjects.some(
      (p) => p.buildingType === b.type && p.ownership === 'private'
    );

  const nat = isPriv
    ? resolveNationalizeHex(state, tile, b, buildMaterial, state.currentFaction)
    : null;

  const demolishRefund = getHalfResourceCost(getHexBuildingInvestedCost(b));
  const isDemolishPending = Boolean(b.demolishPending);

  return (
    <div className={`${compact ? 'p-2.5 space-y-2' : 'p-4 space-y-2.5'}`}>
      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
        <div className="text-xs font-semibold text-[#E6EDF3] truncate">
          {bDef.name} (Ур. {b.level})
          {b.type === 'deep_extractor' && b.resource && (
            <span
              className="ml-1.5 font-mono-tabular"
              style={{ color: RAW_RESOURCE_META[b.resource].color }}
            >
              [{RAW_RESOURCE_META[b.resource].name}]
            </span>
          )}
        </div>
        <span className="inline-flex items-center gap-1 font-mono-tabular text-[11px] text-[#8B98A8] shrink-0">
          <Users className="w-3 h-3 text-[#64748B]" />
          {effectiveWorkers !== requiredWorkers
            ? `${effectiveWorkers}/${requiredWorkers} раб.`
            : `${requiredWorkers} раб.`}
        </span>
      </div>

      <div className={`text-[11px] font-medium ${isPriv ? 'text-[#FACC15]' : 'text-[#8B98A8]'}`}>
        {isNeutralCityActive && regionCity
          ? `Частная собственность · ${regionCity.name} (нейтральный город)`
          : isPriv
            ? b.type === 'recycler'
              ? 'Частная собственность · руины (частн. склад) + налоги'
              : 'Частная собственность · 100% на частн. склад'
            : 'Государственная собственность'}
      </div>

      <div className="bg-[#141A21] border border-[#2A3441] rounded p-2.5 text-xs space-y-1.5">
        <div className="flex items-start gap-2">
          <span className="w-9 shrink-0 text-[10px] text-[#64748B] pt-0.5">Ход</span>
          {isOperating ? (
            <FlowLabel flows={buildingFlows} compact />
          ) : (
            <span className="text-[11px] font-medium text-[#EF4444]">Объект не работает</span>
          )}
        </div>
        {isNeutralCityActive && regionCity && (
          <div className="text-[11px] leading-snug text-[#94A3B8]">
            Автономная экономика города «{regionCity.name}»: объект работает, выпуск идёт в склад города.
          </div>
        )}
        {!isOperating && (
          <div className="text-[11px] leading-snug text-[#FCA5A5]">
            {tile.owner < 0
              ? 'Гекс потерян (нейтральная зона / бандиты): выпуск, расход сырья и энергии остановлены.'
              : `Гекс контролирует ${FACTION_NAMES[tile.owner]}: выпуск, расход сырья и энергии остановлены.`}
          </div>
        )}
        {isOperating && simBuilding.paused && (
          <div className="text-[11px] text-[#F59E0B]">
            Здание отключено: освобождено {requiredWorkers} раб., энергия и сырьё не расходуются.
          </div>
        )}
        {isOperating && !simBuilding.paused && ratePct < 100 && (
          <div className="text-[11px] text-[#38BDF8]">
            Мощность {ratePct}%: занято {effectiveWorkers} из {requiredWorkers} раб., выпуск и расход снижены.
          </div>
        )}
        {isOperating && !simBuilding.paused && allocRatio < 0.99 && (
          <div className="text-[11px] text-[#EF4444]">
            Дефицит сырья: загрузка {Math.round(allocRatio * 100)}%
          </div>
        )}
        {b.type === 'recycler' && ruinsRem <= 0 && (
          <div className="text-[11px] text-[#F59E0B]">
            Руины полностью разобраны — постройку можно снести.
          </div>
        )}
        {isOperating && b.type === 'farm' && onRiver && (
          <div className="text-[11px] text-[#38BDF8]">
            Река: бесплатный полив (+25% урожая)
          </div>
        )}
        {extractionForecast && extractionForecast.lostToLogistics > 0 && (
          <div className="flex justify-between text-[11px] text-[#EF4444]">
            <span>Потеряно из-за логистики:</span>
            <span className="font-mono-tabular">−{extractionForecast.lostToLogistics}/ход</span>
          </div>
        )}
      </div>

      {isDemolishPending && (
        <div className="p-2 rounded border border-[#EF4444]/60 bg-[#EF4444]/10 text-[11px] space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-[#FCA5A5]">
              Снос на следующий ход (возврат 50%)
            </span>
            {canAct && isOwnedByCurrent && !isPriv && (
              <button
                type="button"
                onClick={() =>
                  onDispatch({ type: 'CANCEL_DEMOLISH_HEX', x: hx, y: hy, buildingId: b.id })
                }
                className="px-2 py-0.5 rounded border border-[#EF4444]/50 bg-[#141A21] hover:border-[#E6EDF3] text-[#E6EDF3] shrink-0"
              >
                Отменить
              </button>
            )}
          </div>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[#8B98A8]">Вернётся:</span>
            <RefundLabel cost={demolishRefund} compact />
          </div>
        </div>
      )}

      {canAct && isOwnedByCurrent && !isPriv && (
        <div className="space-y-2 pt-0.5">
          <div className="flex flex-wrap gap-1.5">
            {b.level < MAX_HEX_LEVEL && resolvedUpgrade && (
              <button
                type="button"
                disabled={upgradingThis || isDemolishPending || !upgradeCreditsOk}
                onClick={() => {
                  onDispatch({
                    type: 'UPGRADE_HEX',
                    x: hx,
                    y: hy,
                    buildingId: b.id,
                    material: resolvedUpgrade.material,
                  });
                  onAfterOneShot?.();
                }}
                className="flex-1 flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] font-semibold text-xs hover:bg-[#EB9B52] disabled:opacity-40 disabled:bg-[#2A3441] disabled:text-[#8B98A8] transition-colors whitespace-nowrap"
              >
                <ArrowUpCircle className="w-3.5 h-3.5" />
                <span>{upgradingThis ? 'Улучшается...' : `Улучшить Ур.${b.level + 1}`}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onDispatch({ type: 'TOGGLE_PAUSE_HEX', x: hx, y: hy, buildingId: b.id })
              }
              className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#8B98A8] text-xs text-[#E6EDF3] flex items-center gap-1 whitespace-nowrap"
            >
              {b.paused ? (
                <>
                  <Play className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span>Включить</span>
                </>
              ) : (
                <>
                  <Pause className="w-3.5 h-3.5 text-[#F59E0B]" />
                  <span>Отключить</span>
                </>
              )}
            </button>
            {!isDemolishPending && (
              <button
                type="button"
                onClick={() => {
                  onDispatch({ type: 'DEMOLISH_HEX', x: hx, y: hy, buildingId: b.id });
                }}
                title="Снести постройку на следующий ход (возврат 50% ресурсов)"
                className="px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#EF4444] text-xs text-[#EF4444] flex items-center gap-1 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span className="text-[11px]">Снос 50%</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded border border-[#2A3441] bg-[#141A21] text-xs">
            <span className="text-[#8B98A8]">Мощность (шаг 10%):</span>
            <div className="flex items-center gap-1.5 font-mono-tabular">
              <button
                type="button"
                disabled={b.paused || ratePct <= 0}
                onClick={() =>
                  onDispatch({
                    type: 'SET_HEX_PRODUCTION',
                    x: hx,
                    y: hy,
                    buildingId: b.id,
                    delta: -10,
                  })
                }
                title="Снизить выпуск, расход ресурсов и рабочую силу на 10%"
                className="px-2 py-0.5 rounded border border-[#2A3441] bg-[#182028] hover:border-[#E08A3C] disabled:opacity-35 text-[#E6EDF3]"
              >
                −10%
              </button>
              <span
                className={`w-10 text-center font-semibold ${
                  b.paused ? 'text-[#F59E0B]' : ratePct < 100 ? 'text-[#38BDF8]' : 'text-[#E6EDF3]'
                }`}
              >
                {ratePct}%
              </span>
              <button
                type="button"
                disabled={!b.paused && ratePct >= 100}
                onClick={() =>
                  onDispatch({
                    type: 'SET_HEX_PRODUCTION',
                    x: hx,
                    y: hy,
                    buildingId: b.id,
                    delta: 10,
                  })
                }
                title="Повысить выпуск, расход ресурсов и рабочую силу на 10%"
                className="px-2 py-0.5 rounded border border-[#2A3441] bg-[#182028] hover:border-[#22C55E] disabled:opacity-35 text-[#E6EDF3]"
              >
                +10%
              </button>
            </div>
          </div>

          {resolvedUpgrade && b.level < MAX_HEX_LEVEL && (() => {
            const nextLevel = (b.level + 1) as HexUpgradeLevel;
            const nextWorkers = getHexBuildingWorkers(b.type, nextLevel);
            const nextMult = HEX_LEVEL_OUTPUT_MULT[nextLevel];
            return (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#8B98A8] font-mono-tabular">
                  <span>
                    Ур. {nextLevel}: +{nextWorkers - requiredWorkers} раб. · выход ×{nextMult}
                  </span>
                  <span>
                    {resolvedUpgrade.buildTurns} ход.
                    {resolvedUpgrade.autoSwitched && (
                      <span className="text-[#F59E0B]">
                        {' '}
                        [{resolvedUpgrade.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                      </span>
                    )}
                  </span>
                </div>
                <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                  <span className="w-8 shrink-0 text-[10px] text-[#64748B]">Ул.</span>
                  <CostLabel cost={resolvedUpgrade.totalCost} stockpile={stockpile} compact />
                  {resolvedUpgrade.procurementCredits > 0 && (
                    <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                      рынок +{resolvedUpgrade.procurementCredits} Кр
                    </span>
                  )}
                </div>
                {upgradeMissingMaterials && (
                  <div className="text-[10px] text-[#F59E0B]">
                    Недостающие материалы будут заказаны со склада/сети
                  </div>
                )}
              </div>
            );
          })()}

          <button
            type="button"
            disabled={hasPrivateOrUpgrading || isDemolishPending}
            title={
              isDemolishPending
                ? 'Недоступно: постройка намечена под снос'
                : hasPrivateOrUpgrading
                  ? 'Недоступно во время модернизации или при наличии частной версии в гексе'
                  : 'Продать объект частному сектору'
            }
            onClick={() => {
              onDispatch({ type: 'PRIVATIZE_HEX', x: hx, y: hy, buildingId: b.id });
              onAfterOneShot?.();
            }}
            className="w-full px-3 py-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#FACC15] disabled:opacity-45 text-xs text-[#E6EDF3] flex items-center justify-between"
          >
            <span>Приватизировать</span>
            <span className="font-mono-tabular text-[#22C55E]">+{saleVal} Кред</span>
          </button>
        </div>
      )}

      {canAct && isOwnedByCurrent && isPriv && nat && (
        <div className="pt-0.5 space-y-1.5">
          {nat.mode === 'convert' ? (
            <button
              type="button"
              disabled={!nat.affordable || Boolean(nat.blockedReason)}
              title={nat.blockedReason}
              onClick={() => {
                onDispatch({
                  type: 'NATIONALIZE_HEX',
                  x: hx,
                  y: hy,
                  buildingId: b.id,
                  material: nat.material,
                });
                onAfterOneShot?.();
              }}
              className="w-full px-3 py-2 rounded border border-[#FACC15]/50 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-40 text-xs text-[#E6EDF3] flex items-center justify-between"
            >
              <span>Национализировать в гос. сектор</span>
              <span className="font-mono-tabular text-[#EF4444]">−{nat.buyoutCost} Кред</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={!nat.affordable || Boolean(nat.blockedReason)}
              title={
                nat.blockedReason ??
                'Выкупить частную постройку, объединить с государственной и начать улучшение'
              }
              onClick={() => {
                onDispatch({
                  type: 'NATIONALIZE_HEX',
                  x: hx,
                  y: hy,
                  buildingId: b.id,
                  material: nat.material,
                });
                onAfterOneShot?.();
              }}
              className="w-full px-3 py-2 rounded border border-[#FACC15]/60 bg-[#141A21] hover:border-[#E08A3C] disabled:opacity-45 text-left text-xs text-[#E6EDF3] space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">
                  {nat.mode === 'merge_upgrade' && nat.remMult > 0
                    ? `Национализировать и слить → Ур. ${nat.targetLevel}`
                    : `Национализировать и слить (Ур. ${nat.targetLevel})`}
                </span>
                {nat.mode === 'merge_upgrade' && nat.remMult > 0 && (
                  <span className="font-mono-tabular text-[11px] text-[#8B98A8] shrink-0">
                    {nat.buildTurns} х.
                    {nat.autoSwitched && (
                      <span className="text-[#F59E0B]">
                        {' '}
                        [{nat.material === 'timber' ? 'авто: Дерево' : 'авто: Сталь'}]
                      </span>
                    )}
                  </span>
                )}
              </div>
              <div className="text-[10.5px] text-[#8B98A8]">
                Выкуп {nat.buyoutCost} Кред
                {nat.mode === 'merge_upgrade' && nat.remMult > 0
                  ? ' + доплата за апгрейд с учётом стоимости построек'
                  : ' (слияние в уже максимальный уровень)'}
              </div>
              <div className="flex items-center gap-2 whitespace-nowrap overflow-hidden">
                <span className="w-9 shrink-0 text-[10px] text-[#64748B]">Итого</span>
                <CostLabel cost={nat.totalCost} stockpile={stockpile} compact />
                {nat.procurementCredits > 0 && (
                  <span className="font-mono-tabular text-[10px] text-[#FACC15] shrink-0">
                    рынок +{nat.procurementCredits} Кр
                  </span>
                )}
              </div>
            </button>
          )}
          {nat.blockedReason && (
            <div className="text-[11px] text-[#F59E0B]">{nat.blockedReason}</div>
          )}
        </div>
      )}
    </div>
  );
};
