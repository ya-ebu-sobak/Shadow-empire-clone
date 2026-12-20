import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  CRITICAL_RESOURCES,
  DERIVED_RESOURCE_LIST,
  DERIVED_RESOURCE_META,
  PHYSICAL_RESOURCE_KEYS,
  RAW_RESOURCE_LIST,
  RAW_RESOURCE_META,
  WAREHOUSE_BASE_PUBLIC_CAP,
  getCityResourceMarketPrice,
  getPhysicalResourceName,
  getPhysicalResourceShort,
  getResourceMarketPrice,
  getStockpileMaxPhysicalEntry,
  getStockpilePhysicalTotal,
  getStockpilePhysicalValue,
} from '../game/constants';
import { formatPop } from '../game/economy';
import {
  getCityInboundInTransit,
  getCityOutboundInTransit,
  getCityPrivateCapacity,
} from '../game/logistics';
import {
  PriceSparkline,
  formatMarketTooltip,
  getMarketPressureInfo,
  getPriceDeltaInfo,
} from './PriceSparkline';
import type {
  AutoTradeRule,
  CargoShipment,
  City,
  DerivedResourceType,
  EconomyBreakdown,
  FactionStockpile,
  GameAction,
  LogisticsSnapshot,
  PhysicalResourceKey,
  TradableResourceKey,
  Village,
} from '../game/types';

interface EconomyLedgerModalProps {
  open: boolean;
  onClose: () => void;
  stockpile: FactionStockpile;
  privateStockpile: FactionStockpile;
  autoProcure: boolean;
  autoProcureEnergy: boolean;
  autoProcureLogistics: boolean;
  autoTradeRules: Partial<Record<TradableResourceKey, AutoTradeRule>>;
  canAct: boolean;
  onDispatch: (action: GameAction) => void;
  economy: EconomyBreakdown;
  cities: City[];
  villages: Village[];
  cargoShipments?: CargoShipment[];
  logistics?: LogisticsSnapshot;
  factionName: string;
  turn: number;
}

type LedgerTab = 'resources' | 'demographics' | 'private' | 'logistics';

const fmt = (n: number) => (Number.isInteger(n) ? n.toString() : n.toFixed(1));
const fmtSigned = (n: number) => {
  const r = Number(n.toFixed(1));
  return `${r >= 0 ? '+' : ''}${Number.isInteger(r) ? r : r.toFixed(1)}`;
};

export const EconomyLedgerModal: React.FC<EconomyLedgerModalProps> = ({
  open,
  onClose,
  stockpile,
  privateStockpile,
  autoProcure,
  autoProcureEnergy,
  autoProcureLogistics,
  autoTradeRules,
  canAct,
  onDispatch,
  economy,
  cities,
  villages,
  cargoShipments = [],
  logistics,
  factionName,
  turn,
}) => {
  const [tab, setTab] = useState<LedgerTab>('resources');
  const [allBalPct, setAllBalPct] = useState<number>(0);
  const [allStockLimit, setAllStockLimit] = useState<string>('');
  const [selectedLogiCityId, setSelectedLogiCityId] = useState<string | null>(null);
  const [selectedMarketCityId, setSelectedMarketCityId] = useState<string | null>(null);

  if (!open) return null;

  const cityById = new Map(cities.map((c) => [c.id, c]));
  const totalPoolCredits = cities.reduce((s, c) => s + Math.max(0, c.privateEco.regionalPool), 0);
  const activeLogiCity =
    cities.find((c) => c.id === selectedLogiCityId) ?? cities[0] ?? null;
  const activeMarketCity =
    cities.find((c) => c.id === selectedMarketCityId) ??
    cities.find((c) => c.isCapital) ??
    cities[0] ??
    null;
  const activeMarketPubCap = activeMarketCity
    ? activeMarketCity.logisticsStats?.publicCap ??
      activeMarketCity.publicCapacity ??
      WAREHOUSE_BASE_PUBLIC_CAP
    : WAREHOUSE_BASE_PUBLIC_CAP;
  const activeMarketPrivCap = activeMarketCity
    ? activeMarketCity.logisticsStats?.privateCap ?? getCityPrivateCapacity(activeMarketCity)
    : WAREHOUSE_BASE_PUBLIC_CAP;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-6xl max-h-[88vh] bg-[#182028] border border-[#2A3441] rounded-lg flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#2A3441] flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#E6EDF3]">
              Экономический баланс · {factionName}
            </h2>
            <p className="text-xs text-[#8B98A8] mt-0.5">
              Ход {turn} · Госсектор, частный рынок, тиры городов и замкнутый цикл кредитов
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#141A21] border border-[#2A3441] rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setTab('resources')}
                className={`px-3 py-1 rounded whitespace-nowrap transition-colors ${
                  tab === 'resources'
                    ? 'bg-[#2A3441] text-[#E6EDF3] font-medium'
                    : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                Ресурсы и сеть
              </button>
              <button
                type="button"
                onClick={() => setTab('demographics')}
                className={`px-3 py-1 rounded whitespace-nowrap transition-colors ${
                  tab === 'demographics'
                    ? 'bg-[#2A3441] text-[#E6EDF3] font-medium'
                    : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                Демография и тиры
              </button>
              <button
                type="button"
                onClick={() => setTab('private')}
                className={`px-3 py-1 rounded whitespace-nowrap transition-colors ${
                  tab === 'private'
                    ? 'bg-[#2A3441] text-[#E6EDF3] font-medium'
                    : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                Финансы и цикл денег
              </button>
              <button
                type="button"
                onClick={() => setTab('logistics')}
                className={`px-3 py-1 rounded whitespace-nowrap transition-colors ${
                  tab === 'logistics'
                    ? 'bg-[#2A3441] text-[#E6EDF3] font-medium'
                    : 'text-[#8B98A8] hover:text-[#E6EDF3]'
                }`}
              >
                Склады и логистика
              </button>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded border border-[#2A3441] text-[#8B98A8] hover:text-[#E6EDF3] hover:border-[#8B98A8]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-6">
          {tab === 'resources' && (
            <>
              {/* 4 System Health Metrics */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 flex flex-col justify-between gap-1.5">
                  <div>
                    <div className="text-xs text-[#8B98A8]">Энергосеть</div>
                    <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                      {economy.energyProduced} / {economy.energyRequired}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-[#8B98A8] mt-0.5">
                      Гос {economy.pubEnergyProduced}/{economy.pubEnergyRequired} ·{' '}
                      <span className="text-[#FACC15]">
                        Частн {economy.privEnergyProduced}/{economy.privEnergyRequired}
                      </span>
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        economy.pubEnergyRatio < 1 || economy.privEnergyRatio < 1
                          ? 'text-[#EF4444]'
                          : 'text-[#22C55E]'
                      }`}
                    >
                      КПД: гос {Math.round(economy.pubEnergyRatio * 100)}% · частн{' '}
                      {Math.round(economy.privEnergyRatio * 100)}%
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!canAct}
                    onClick={() => onDispatch({ type: 'TOGGLE_AUTO_PROCURE_ENERGY' })}
                    className={`w-full px-2 py-1 rounded border text-[10.5px] font-medium transition-colors disabled:opacity-45 ${
                      autoProcureEnergy
                        ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#22C55E]'
                        : 'border-[#2A3441] bg-[#182028] text-[#8B98A8] hover:text-[#E6EDF3]'
                    }`}
                    title="Если государству не хватает своей энергии, автоматически закупает излишек у частного сектора"
                  >
                    Закупка частн. энергии: {autoProcureEnergy ? 'ВКЛ' : 'ВЫКЛ'}
                  </button>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 flex flex-col justify-between gap-1.5">
                  <div>
                    <div className="text-xs text-[#8B98A8]">Логистика (пропускн.)</div>
                    <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                      {economy.lisUsed} / {economy.lisGenerated}
                    </div>
                    <div className="text-[11px] font-mono-tabular text-[#8B98A8] mt-0.5">
                      Гос {economy.pubLisUsed}/{economy.pubLisGenerated} ·{' '}
                      <span className="text-[#FACC15]">
                        Частн {economy.privLisUsed}/{economy.privLisGenerated}
                      </span>
                    </div>
                    <div
                      className={`text-[11px] mt-0.5 ${
                        economy.bottleneckHexes > 0 ||
                        economy.disconnectedBuildings > 0 ||
                        economy.pubLisRatio < 1
                          ? 'text-[#F59E0B]'
                          : 'text-[#22C55E]'
                      }`}
                    >
                      Узких: {economy.bottleneckHexes} · Без сети: {economy.disconnectedBuildings}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!canAct}
                    onClick={() => onDispatch({ type: 'TOGGLE_AUTO_PROCURE_LOGISTICS' })}
                    className={`w-full px-2 py-1 rounded border text-[10.5px] font-medium transition-colors disabled:opacity-45 ${
                      autoProcureLogistics
                        ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#22C55E]'
                        : 'border-[#2A3441] bg-[#182028] text-[#8B98A8] hover:text-[#E6EDF3]'
                    }`}
                    title="Если государству не хватает своей логистики, автоматически закупает излишек у частных автобаз"
                  >
                    Закупка частн. логистики: {autoProcureLogistics ? 'ВКЛ' : 'ВЫКЛ'}
                  </button>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Рабочая сила</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {formatPop(economy.workforceUsed)} / {formatPop(economy.workforceAvailable)}
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    Гос {formatPop(economy.publicWorkforceUsed)} · Частн {formatPop(economy.privateWorkforceUsed)}
                  </div>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Водоснабжение</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {Math.round(economy.waterRatio * 100)}%
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    {economy.waterRatio >= 1 ? 'Бонус роста и ферм активен' : 'Нехватка воды снижает УЖ'}
                  </div>
                </div>
              </div>

              {/* Civilian Heating & Fuel + Auto-Procurement Market Bar */}
              <div className="space-y-2">
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-[#8B98A8]">Гражданское потребление за ход:</span>
                  <span className="font-mono-tabular text-[#E6EDF3]">
                    Обогрев: {fmt(economy.civHeatTimberConsumed)} Др · {fmt(economy.civHeatCoalConsumed)} C · Автотранспорт (Тир 2+): {fmt(economy.civFuelConsumed)} Топл.
                  </span>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-[#8B98A8]">Торговля с деревнями (частн. сектор):</span>
                  <span className="font-mono-tabular text-[#E6EDF3]">
                    Объём: {fmt(economy.villageTradeVolume)} ед. (Еда {fmt(economy.villageTradeBreakdown.food)} · H₂O {fmt(economy.villageTradeBreakdown.water)} · Сталь {fmt(economy.villageTradeBreakdown.steel)} · Топл. {fmt(economy.villageTradeBreakdown.fuel)}) · Доход:{' '}
                    <span className={economy.villageTradeCredits > 0 ? 'text-[#22C55E]' : ''}>
                      +{fmt(economy.villageTradeCredits)} Кред
                    </span>{' '}
                    (частн. +{fmt(economy.villageTradeNetCredits)} · налог +{fmt(economy.villageTradeSalesTax)})
                  </span>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => onDispatch({ type: 'TOGGLE_AUTO_PROCURE' })}
                      className={`px-2.5 py-1 rounded border font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                        autoProcure
                          ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#22C55E]'
                          : 'border-[#2A3441] bg-[#182028] text-[#8B98A8] hover:text-[#E6EDF3]'
                      }`}
                      title="При нехватке ресурсов на госскладе стройка и госпланы автоматически докупают недостающее у частного сектора за кредиты казны"
                    >
                      Автозакупка дефицита у частников: {autoProcure ? 'ВКЛ' : 'ВЫКЛ'}
                    </button>
                    <span className="text-[#8B98A8]">
                      Торговля гос ↔ частн.:
                    </span>
                  </div>
                  <span className="font-mono-tabular text-[#E6EDF3]">
                    Госзакупки (B2G): {fmt(economy.b2gTradeCredits)} Кред · Продажи частн. (B2P): {fmt(economy.b2pTradeCredits)} Кред
                    {economy.autoB2pTradeCredits > 0 ? ` (авто: ${fmt(economy.autoB2pTradeCredits)})` : ''}
                  </span>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <span className="text-[#8B98A8]">
                    Автопродажа гос → частн. (для всех ресурсов):
                  </span>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label className="flex items-center gap-2 text-[#E6EDF3]">
                      <span className="text-[11px] text-[#8B98A8]">% от баланса (+):</span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        disabled={!canAct}
                        value={allBalPct}
                        onChange={(e) => setAllBalPct(Number(e.target.value))}
                        className="w-24 accent-[#E08A3C]"
                      />
                      <span className="font-mono-tabular w-9 text-right font-semibold">
                        {allBalPct}%
                      </span>
                    </label>
                    <label className="flex items-center gap-1.5 text-[#E6EDF3]">
                      <span className="text-[11px] text-[#8B98A8]">Склад &gt;</span>
                      <input
                        type="number"
                        min={0}
                        step={10}
                        disabled={!canAct}
                        placeholder="выкл"
                        value={allStockLimit}
                        onChange={(e) => setAllStockLimit(e.target.value)}
                        className="w-20 px-2 py-0.5 rounded border border-[#2A3441] bg-[#182028] font-mono-tabular text-right text-[#E6EDF3] focus:outline-none focus:border-[#E08A3C]"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() =>
                        onDispatch({
                          type: 'APPLY_AUTO_TRADE_ALL',
                          rule: {
                            sellBalancePct: allBalPct,
                            sellAboveStock:
                              allStockLimit.trim() === '' ? null : Math.max(0, Number(allStockLimit)),
                          },
                        })
                      }
                      className="px-2.5 py-1 rounded border border-[#E08A3C]/60 bg-[#E08A3C]/15 hover:bg-[#E08A3C]/25 text-[#E08A3C] font-medium disabled:opacity-45 whitespace-nowrap"
                    >
                      Применить ко всем
                    </button>
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => {
                        setAllBalPct(0);
                        setAllStockLimit('');
                        onDispatch({
                          type: 'APPLY_AUTO_TRADE_ALL',
                          rule: { sellBalancePct: 0, sellAboveStock: null },
                        });
                      }}
                      className="px-2 py-1 rounded border border-[#2A3441] bg-[#182028] hover:border-[#8B98A8] text-[#8B98A8] hover:text-[#E6EDF3] disabled:opacity-45 whitespace-nowrap"
                    >
                      Сбросить
                    </button>
                  </div>
                </div>
              </div>

              {/* Market City Selector */}
              {activeMarketCity && (
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <label htmlFor="market-city-select" className="text-[#8B98A8] whitespace-nowrap">
                      Локальный рынок города:
                    </label>
                    <select
                      id="market-city-select"
                      value={activeMarketCity.id}
                      onChange={(e) => setSelectedMarketCityId(e.target.value)}
                      className="px-2.5 py-1 rounded border border-[#2A3441] bg-[#182028] text-[#E6EDF3] text-xs focus:outline-none focus:border-[#E08A3C]"
                    >
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                          {c.isCapital ? ' (столица)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="text-[11px] text-[#8B98A8] font-mono-tabular">
                    Инвест-пул: <span className="text-[#FACC15]">{activeMarketCity.privateEco.regionalPool.toFixed(1)} Кр</span> · Пересчёт раз в ход (шаг до ±10% / ±0.5 Кр) · пределы 25%–1000%
                  </div>
                </div>
              )}

              {/* 7 Raw Map Resources Table */}
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                  Сырьевые ресурсы планеты
                </h3>
                <div className="border border-[#2A3441] rounded overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Ресурс</th>
                        <th className="text-right font-medium px-2 py-2">Гос. склад</th>
                        <th className="text-right font-medium px-2 py-2">Добыто</th>
                        <th className="text-right font-medium px-2 py-2">Потери лог.</th>
                        <th className="text-right font-medium px-2 py-2">Расход</th>
                        <th className="text-right font-medium px-2 py-2">Баланс</th>
                        <th className="text-right font-medium px-2 py-2 text-[#FACC15]">Частн. рынок</th>
                        <th
                          className="text-center font-medium px-2 py-2"
                          title="Процент от положительного баланса за ход, автоматически продаваемый частникам"
                        >
                          Авто: %
                        </th>
                        <th
                          className="text-right font-medium px-2 py-2"
                          title="Порог госсклада: всё, что выше этого значения, автоматически продаётся частникам"
                        >
                          Авто: &gt;
                        </th>
                        <th
                          className="text-right font-medium px-2.5 py-2"
                          title="Локальная рыночная цена выбранного города и тренд по ходам (пунктир — базовая цена)"
                        >
                          Цена / тренд
                        </th>
                        <th className="text-right font-medium px-2.5 py-2">Сделка</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {RAW_RESOURCE_LIST.map((key) => {
                        const meta = RAW_RESOURCE_META[key];
                        const net = economy.rawNet[key];
                        const lost = economy.rawLostToLogistics[key];
                        const privStock = privateStockpile.raw[key];
                        const privNet = economy.privateRawNet?.[key] ?? 0;
                        const basePrice = getResourceMarketPrice('raw', key);
                        const price = getCityResourceMarketPrice(activeMarketCity, 'raw', key);
                        const marketStat = activeMarketCity?.marketStats?.[key];
                        const history = activeMarketCity?.marketPriceHistory?.[key] ?? [price];
                        const prevPrice =
                          marketStat?.prevPrice ??
                          (history.length > 1 ? history[history.length - 2] : basePrice);
                        const deltaInfo = getPriceDeltaInfo(price, prevPrice);
                        const pressureInfo = getMarketPressureInfo(marketStat?.pressure ?? 'balanced');
                        const priceTooltip = formatMarketTooltip(
                          `${meta.name}${activeMarketCity ? ` (${activeMarketCity.name})` : ''}`,
                          price,
                          basePrice,
                          marketStat
                        );
                        const cityPubVal = activeMarketCity
                          ? getStockpilePhysicalValue(activeMarketCity.publicStock, key)
                          : stockpile.raw[key];
                        const cityPrivVal = activeMarketCity
                          ? getStockpilePhysicalValue(activeMarketCity.privateStock, key)
                          : privStock;
                        const cityPool = activeMarketCity
                          ? Math.max(0, activeMarketCity.privateEco.regionalPool)
                          : totalPoolCredits;
                        const canBuy10 =
                          canAct &&
                          cityPrivVal > 0.05 &&
                          activeMarketPubCap - cityPubVal > 0.05 &&
                          stockpile.derived.credits >= price * 0.1;
                        const canSell10 =
                          canAct &&
                          cityPubVal > 0.05 &&
                          activeMarketPrivCap - cityPrivVal > 0.05 &&
                          cityPool >= price * 0.1;
                        const rule = autoTradeRules[key];
                        const balPct = rule?.sellBalancePct ?? 0;
                        const stockThresh = rule?.sellAboveStock;
                        return (
                          <tr key={key} className="hover:bg-[#1E2732]/50">
                            <td
                              className="px-3 py-2 font-medium text-[#E6EDF3] whitespace-nowrap"
                              title={meta.role}
                            >
                              <span
                                className="inline-block w-2 h-2 rotate-45 mr-2"
                                style={{ backgroundColor: meta.color }}
                              />
                              {meta.name}{' '}
                              <span className="font-mono-tabular text-[#8B98A8]">({meta.symbol})</span>
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#E6EDF3]">
                              {fmt(stockpile.raw[key])}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#22C55E]">
                              +{fmt(economy.rawProduced[key])}
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right font-mono-tabular ${
                                lost > 0 ? 'text-[#F59E0B]' : 'text-[#64748B]'
                              }`}
                            >
                              {lost > 0 ? `−${fmt(lost)}` : '0'}
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right font-mono-tabular ${
                                economy.rawConsumed[key] > 0 ? 'text-[#F87171]' : 'text-[#64748B]'
                              }`}
                            >
                              {economy.rawConsumed[key] > 0 ? `−${fmt(economy.rawConsumed[key])}` : '0'}
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right font-mono-tabular font-semibold ${
                                net > 0 ? 'text-[#22C55E]' : net < 0 ? 'text-[#EF4444]' : 'text-[#8B98A8]'
                              }`}
                            >
                              {net >= 0 ? `+${fmt(net)}` : fmt(net)}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                              <span className="text-[#FACC15]">{fmt(privStock)}</span>
                              <span
                                className={`ml-1.5 text-[11px] ${
                                  privNet > 0
                                    ? 'text-[#22C55E]'
                                    : privNet < 0
                                      ? 'text-[#EF4444]'
                                      : 'text-[#64748B]'
                                }`}
                              >
                                ({fmtSigned(privNet)})
                              </span>
                            </td>
                            <td className="px-2.5 py-2 whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <input
                                  type="range"
                                  min={0}
                                  max={100}
                                  step={5}
                                  disabled={!canAct}
                                  value={balPct}
                                  onChange={(e) =>
                                    onDispatch({
                                      type: 'UPDATE_AUTO_TRADE_RULE',
                                      resource: key,
                                      patch: { sellBalancePct: Number(e.target.value) },
                                    })
                                  }
                                  className="w-16 accent-[#E08A3C]"
                                  title="Доля положительного баланса на продажу частникам"
                                />
                                <span
                                  className={`font-mono-tabular w-8 text-right ${
                                    balPct > 0 ? 'text-[#E08A3C] font-semibold' : 'text-[#64748B]'
                                  }`}
                                >
                                  {balPct}%
                                </span>
                              </div>
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <input
                                type="number"
                                min={0}
                                step={10}
                                disabled={!canAct}
                                placeholder="выкл"
                                value={stockThresh ?? ''}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  onDispatch({
                                    type: 'UPDATE_AUTO_TRADE_RULE',
                                    resource: key,
                                    patch: {
                                      sellAboveStock: raw === '' ? null : Math.max(0, Number(raw)),
                                    },
                                  });
                                }}
                                className="w-16 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] font-mono-tabular text-right text-[#E6EDF3] focus:outline-none focus:border-[#E08A3C]"
                                title="Продавать частникам всё, что на госскладе выше этого порога"
                              />
                            </td>
                            <td
                              className="px-2.5 py-2 text-right whitespace-nowrap cursor-help"
                              title={priceTooltip}
                            >
                              <div className="inline-flex items-center gap-2 font-mono-tabular">
                                <PriceSparkline history={history} basePrice={basePrice} width={52} height={18} />
                                <div className="text-right leading-tight min-w-[68px]">
                                  <div className="text-[11.5px] font-semibold text-[#E6EDF3]">
                                    {price.toFixed(2)} <span className="text-[10px] font-normal text-[#8B98A8]">Кр</span>
                                  </div>
                                  <div className="text-[10px] flex items-center justify-end gap-1">
                                    <span className={deltaInfo.colorClass}>{deltaInfo.text}</span>
                                    <span className="text-[#64748B]">·</span>
                                    <span className={pressureInfo.colorClass}>{pressureInfo.label}</span>
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1 font-mono-tabular">
                                <button
                                  type="button"
                                  disabled={!canBuy10}
                                  title={`Купить до 10 ед. у частного сектора в городе ${activeMarketCity?.name ?? ''} по ${price.toFixed(2)} Кр/ед (~${(price * 10).toFixed(1)} Кр)`}
                                  onClick={() =>
                                    onDispatch({
                                      type: 'MARKET_TRADE_RESOURCE',
                                      category: 'raw',
                                      resource: key,
                                      direction: 'buy',
                                      amount: 10,
                                      cityId: activeMarketCity?.id,
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-[#22C55E] disabled:opacity-35 whitespace-nowrap shrink-0"
                                >
                                  +10
                                </button>
                                <button
                                  type="button"
                                  disabled={!canSell10}
                                  title={`Продать до 10 ед. с госсклада в городе ${activeMarketCity?.name ?? ''} по ${price.toFixed(2)} Кр/ед (~${(price * 10).toFixed(1)} Кр)`}
                                  onClick={() =>
                                    onDispatch({
                                      type: 'MARKET_TRADE_RESOURCE',
                                      category: 'raw',
                                      resource: key,
                                      direction: 'sell',
                                      amount: 10,
                                      cityId: activeMarketCity?.id,
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[#E08A3C] disabled:opacity-35 whitespace-nowrap shrink-0"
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

              {/* Derived Strategic Outputs Table */}
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                  Продукция переработки и бюджет
                </h3>
                <div className="border border-[#2A3441] rounded overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Продукция</th>
                        <th className="text-right font-medium px-2.5 py-2">Гос. склад</th>
                        <th className="text-right font-medium px-2.5 py-2">Выпуск</th>
                        <th className="text-right font-medium px-2.5 py-2">Расход</th>
                        <th className="text-right font-medium px-2.5 py-2">Баланс/ход</th>
                        <th className="text-right font-medium px-2.5 py-2 text-[#FACC15]">Частн. рынок</th>
                        <th
                          className="text-center font-medium px-2 py-2"
                          title="Процент от положительного баланса за ход, автоматически продаваемый частникам"
                        >
                          Авто: %
                        </th>
                        <th
                          className="text-right font-medium px-2 py-2"
                          title="Порог госсклада: всё, что выше этого значения, автоматически продаётся частникам"
                        >
                          Авто: &gt;
                        </th>
                        <th
                          className="text-right font-medium px-2.5 py-2"
                          title="Локальная рыночная цена выбранного города и тренд по ходам (пунктир — базовая цена)"
                        >
                          Цена / тренд
                        </th>
                        <th className="text-right font-medium px-2.5 py-2">Сделка</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {DERIVED_RESOURCE_LIST.map((key) => {
                        const meta = DERIVED_RESOURCE_META[key];
                        const net = economy.derivedNet[key];
                        const isTradable = key !== 'credits';
                        const tradableKey = key as Exclude<DerivedResourceType, 'credits'>;
                        const physKey = isTradable ? (tradableKey as PhysicalResourceKey) : null;
                        const privStock = isTradable ? privateStockpile.derived[tradableKey] : 0;
                        const privNet = isTradable ? economy.privateDerivedNet?.[tradableKey] ?? 0 : 0;
                        const basePrice = isTradable ? getResourceMarketPrice('derived', tradableKey) : 0;
                        const price = isTradable
                          ? getCityResourceMarketPrice(activeMarketCity, 'derived', tradableKey)
                          : 0;
                        const marketStat =
                          physKey && activeMarketCity ? activeMarketCity.marketStats?.[physKey] : undefined;
                        const history =
                          physKey && activeMarketCity
                            ? activeMarketCity.marketPriceHistory?.[physKey] ?? [price]
                            : [price];
                        const prevPrice =
                          marketStat?.prevPrice ??
                          (history.length > 1 ? history[history.length - 2] : basePrice);
                        const deltaInfo = getPriceDeltaInfo(price, prevPrice);
                        const pressureInfo = getMarketPressureInfo(marketStat?.pressure ?? 'balanced');
                        const priceTooltip = isTradable
                          ? formatMarketTooltip(
                              `${meta.name}${activeMarketCity ? ` (${activeMarketCity.name})` : ''}`,
                              price,
                              basePrice,
                              marketStat
                            )
                          : '';
                        const cityPubVal =
                          physKey && activeMarketCity
                            ? getStockpilePhysicalValue(activeMarketCity.publicStock, physKey)
                            : isTradable
                            ? stockpile.derived[tradableKey]
                            : 0;
                        const cityPrivVal =
                          physKey && activeMarketCity
                            ? getStockpilePhysicalValue(activeMarketCity.privateStock, physKey)
                            : privStock;
                        const cityPool = activeMarketCity
                          ? Math.max(0, activeMarketCity.privateEco.regionalPool)
                          : totalPoolCredits;
                        const canBuy10 =
                          isTradable &&
                          canAct &&
                          cityPrivVal > 0.05 &&
                          activeMarketPubCap - cityPubVal > 0.05 &&
                          stockpile.derived.credits >= price * 0.1;
                        const canSell10 =
                          isTradable &&
                          canAct &&
                          cityPubVal > 0.05 &&
                          activeMarketPrivCap - cityPrivVal > 0.05 &&
                          cityPool >= price * 0.1;
                        const rule = isTradable ? autoTradeRules[tradableKey] : undefined;
                        const balPct = rule?.sellBalancePct ?? 0;
                        const stockThresh = rule?.sellAboveStock;
                        return (
                          <tr key={key} className="hover:bg-[#1E2732]/50">
                            <td className="px-3 py-2 font-medium text-[#E6EDF3] whitespace-nowrap">{meta.name}</td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#E6EDF3]">
                              {fmt(stockpile.derived[key])}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular text-[#22C55E]">
                              +{fmt(economy.derivedProduced[key])}
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right font-mono-tabular ${
                                economy.derivedConsumed[key] > 0 ? 'text-[#F87171]' : 'text-[#64748B]'
                              }`}
                            >
                              {economy.derivedConsumed[key] > 0 ? `−${fmt(economy.derivedConsumed[key])}` : '0'}
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right font-mono-tabular font-semibold ${
                                net > 0 ? 'text-[#22C55E]' : net < 0 ? 'text-[#EF4444]' : 'text-[#8B98A8]'
                              }`}
                            >
                              {net >= 0 ? `+${fmt(net)}` : fmt(net)}
                            </td>
                            <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                              {isTradable ? (
                                <>
                                  <span className="text-[#FACC15]">{fmt(privStock)}</span>
                                  <span
                                    className={`ml-1.5 text-[11px] ${
                                      privNet > 0
                                        ? 'text-[#22C55E]'
                                        : privNet < 0
                                          ? 'text-[#EF4444]'
                                          : 'text-[#64748B]'
                                    }`}
                                  >
                                    ({fmtSigned(privNet)})
                                  </span>
                                </>
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 whitespace-nowrap text-center">
                              {isTradable ? (
                                <div className="inline-flex items-center gap-1.5">
                                  <input
                                    type="range"
                                    min={0}
                                    max={100}
                                    step={5}
                                    disabled={!canAct}
                                    value={balPct}
                                    onChange={(e) =>
                                      onDispatch({
                                        type: 'UPDATE_AUTO_TRADE_RULE',
                                        resource: tradableKey,
                                        patch: { sellBalancePct: Number(e.target.value) },
                                      })
                                    }
                                    className="w-16 accent-[#E08A3C]"
                                    title="Доля положительного баланса на продажу частникам"
                                  />
                                  <span
                                    className={`font-mono-tabular w-8 text-right ${
                                      balPct > 0 ? 'text-[#E08A3C] font-semibold' : 'text-[#64748B]'
                                    }`}
                                  >
                                    {balPct}%
                                  </span>
                                </div>
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              {isTradable ? (
                                <input
                                  type="number"
                                  min={0}
                                  step={10}
                                  disabled={!canAct}
                                  placeholder="выкл"
                                  value={stockThresh ?? ''}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    onDispatch({
                                      type: 'UPDATE_AUTO_TRADE_RULE',
                                      resource: tradableKey,
                                      patch: {
                                        sellAboveStock: raw === '' ? null : Math.max(0, Number(raw)),
                                      },
                                    });
                                  }}
                                  className="w-16 px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] font-mono-tabular text-right text-[#E6EDF3] focus:outline-none focus:border-[#E08A3C]"
                                  title="Продавать частникам всё, что на госскладе выше этого порога"
                                />
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                            <td
                              className={`px-2.5 py-2 text-right whitespace-nowrap ${isTradable ? 'cursor-help' : ''}`}
                              title={priceTooltip || undefined}
                            >
                              {isTradable ? (
                                <div className="inline-flex items-center gap-2 font-mono-tabular">
                                  <PriceSparkline history={history} basePrice={basePrice} width={52} height={18} />
                                  <div className="text-right leading-tight min-w-[68px]">
                                    <div className="text-[11.5px] font-semibold text-[#E6EDF3]">
                                      {price.toFixed(2)} <span className="text-[10px] font-normal text-[#8B98A8]">Кр</span>
                                    </div>
                                    <div className="text-[10px] flex items-center justify-end gap-1">
                                      <span className={deltaInfo.colorClass}>{deltaInfo.text}</span>
                                      <span className="text-[#64748B]">·</span>
                                      <span className={pressureInfo.colorClass}>{pressureInfo.label}</span>
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                            <td className="px-2.5 py-2 text-right whitespace-nowrap">
                              {isTradable ? (
                                <div className="inline-flex items-center gap-1 font-mono-tabular">
                                  <button
                                    type="button"
                                    disabled={!canBuy10}
                                    title={`Купить до 10 ед. у частного сектора в городе ${activeMarketCity?.name ?? ''} по ${price.toFixed(2)} Кр/ед (~${(price * 10).toFixed(1)} Кр)`}
                                    onClick={() =>
                                      onDispatch({
                                        type: 'MARKET_TRADE_RESOURCE',
                                        category: 'derived',
                                        resource: tradableKey,
                                        direction: 'buy',
                                        amount: 10,
                                        cityId: activeMarketCity?.id,
                                      })
                                    }
                                    className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-[#22C55E] disabled:opacity-35 whitespace-nowrap shrink-0"
                                  >
                                    +10
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canSell10}
                                    title={`Продать до 10 ед. с госсклада в городе ${activeMarketCity?.name ?? ''} по ${price.toFixed(2)} Кр/ед (~${(price * 10).toFixed(1)} Кр)`}
                                    onClick={() =>
                                      onDispatch({
                                        type: 'MARKET_TRADE_RESOURCE',
                                        category: 'derived',
                                        resource: tradableKey,
                                        direction: 'sell',
                                        amount: 10,
                                        cityId: activeMarketCity?.id,
                                      })
                                    }
                                    className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[#E08A3C] disabled:opacity-35 whitespace-nowrap shrink-0"
                                  >
                                    −10
                                  </button>
                                </div>
                              ) : (
                                <span className="text-[#64748B]">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'demographics' && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Население империи</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {formatPop(economy.populationTotal)}
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    Жилой фонд: {formatPop(economy.housingCapTotal)}
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Средний Уровень Жизни</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {economy.avgQol} / 100
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    Влияет на рождаемость и миграцию
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Свободные деревни</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {villages.length}
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    Жителей вне контроля: {formatPop(villages.reduce((s, v) => s + v.pop, 0))}
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Занятость</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {formatPop(economy.workforceUsed)}
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    Из {formatPop(economy.workforceAvailable)} трудоспособных
                  </div>
                </div>
              </div>

              {/* Regions Demographic & Civ Tier Table */}
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                  Регионы: тир, соцсфера, жильё и демография
                </h3>
                <div className="border border-[#2A3441] rounded overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Регион</th>
                        <th className="text-center font-medium px-2 py-2">Тир</th>
                        <th className="text-right font-medium px-3 py-2">Население</th>
                        <th className="text-right font-medium px-3 py-2">Жильё</th>
                        <th className="text-right font-medium px-2 py-2">З/Б/Д</th>
                        <th className="text-right font-medium px-2 py-2">УЖ</th>
                        <th className="text-right font-medium px-2 py-2">Рожд.</th>
                        <th className="text-right font-medium px-2 py-2">Смерт.</th>
                        <th className="text-right font-medium px-3 py-2">Мигр.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {economy.regions.map((r) => {
                        const c = cityById.get(r.cityId);
                        return (
                          <tr key={r.cityId} className="hover:bg-[#1E2732]/50">
                            <td className="px-3 py-2 font-medium text-[#E6EDF3] whitespace-nowrap">
                              {r.cityName}
                              {r.hasRiver && (
                                <span className="ml-1.5 text-[10px] text-[#38BDF8]">Река</span>
                              )}
                            </td>
                            <td className="px-2 py-2 text-center font-mono-tabular text-[#E08A3C]">
                              Т{r.civTier}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#E6EDF3]">
                              {formatPop(r.pop)}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono-tabular ${
                                r.overcrowded ? 'text-[#EF4444] font-semibold' : 'text-[#8B98A8]'
                              }`}
                            >
                              {formatPop(r.housingCap)}
                            </td>
                            <td className="px-2 py-2 text-right font-mono-tabular text-[#8B98A8] whitespace-nowrap">
                              {r.health}/{r.safety}/{r.entertainment}
                            </td>
                            <td className="px-2 py-2 text-right font-mono-tabular text-[#E6EDF3]">
                              {r.qol}
                            </td>
                            <td className="px-2 py-2 text-right font-mono-tabular text-[#22C55E]">
                              +{formatPop(r.birthsEst)}
                            </td>
                            <td className="px-2 py-2 text-right font-mono-tabular text-[#EF4444]">
                              −{formatPop(r.deathsEst)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#38BDF8]">
                              +{formatPop(c?.demographics.migrationIn ?? 0)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Free Villages Table */}
              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                  Свободные деревни на планете (источники миграции)
                </h3>
                <div className="border border-[#2A3441] rounded overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Деревня</th>
                        <th className="text-left font-medium px-3 py-2">Коорд.</th>
                        <th className="text-right font-medium px-3 py-2">Население</th>
                        <th className="text-right font-medium px-3 py-2">УЖ</th>
                        <th className="text-right font-medium px-3 py-2">Отток / куда</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {villages.map((v) => (
                        <tr key={v.id} className="hover:bg-[#1E2732]/50">
                          <td className="px-3 py-2 font-medium text-[#E6EDF3]">{v.name}</td>
                          <td className="px-3 py-2 font-mono-tabular text-[#8B98A8]">
                            [{v.x}, {v.y}]
                          </td>
                          <td className="px-3 py-2 text-right font-mono-tabular text-[#E6EDF3]">
                            {formatPop(v.pop)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-tabular text-[#8B98A8]">
                            {v.qol}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-tabular">
                            {v.lastMigrationOut > 0 ? (
                              <span className="text-[#22C55E]">
                                −{formatPop(v.lastMigrationOut)} → {v.lastTargetCityName}
                              </span>
                            ) : (
                              <span className="text-[#64748B]">Нет оттока</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'private' && (
            <>
              {/* Money Creation + Closed-Loop Circulation Summary */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Новые деньги: Руины + Эмис.</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#22C55E] mt-0.5">
                    +{fmt(economy.ruinsCreditsTotal + economy.emissionCreditsTotal)} Кред
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5 font-mono-tabular">
                    Руины +{fmt(economy.ruinsCreditsTotal)} · Эмис. +{fmt(economy.emissionCreditsTotal)}
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Деньги у жителей</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {fmt(economy.citizenCreditsTotal)} Кред
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5 font-mono-tabular">
                    Траты: {fmt(economy.citizenSpendingTotal)} · Частн. з/п: {fmt(economy.privateWagesTotal)}
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Инвест-пулы регионов</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#FACC15] mt-0.5">
                    {fmt(economy.regionalPoolTotal)} Кред
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5">
                    Частных построек: {economy.privateBuildingsTotal}
                  </div>
                </div>
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Бюджет (налоги+розн. − выплаты)</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    <span className="text-[#22C55E]">
                      +{fmt(economy.incomeTaxTotal + economy.salesTaxTotal + economy.stateRetailCredits)}
                    </span>
                    {' / '}
                    <span className="text-[#EF4444]">
                      −{fmt(economy.publicWagesTotal + economy.subsidiesTotal)}
                    </span>
                  </div>
                  <div className="text-xs text-[#8B98A8] mt-0.5 font-mono-tabular">
                    Дох {fmt(economy.incomeTaxTotal)} + Сбыт {fmt(economy.salesTaxTotal)} + Розн {fmt(economy.stateRetailCredits)}
                  </div>
                </div>
              </div>

              {/* Inter-sector Market, Energy & Logistics Tariff Settlement Bar */}
              <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-[#8B98A8]">Межсекторные расчёты за ход:</span>
                <span className="font-mono-tabular text-[#E6EDF3]">
                  Госрозница: +{fmt(economy.stateRetailCredits)} Кр · Закупки (B2G): {fmt(economy.b2gTradeCredits)} Кр · Продажи (B2P): {fmt(economy.b2pTradeCredits)} Кр · Энерготариф:{' '}
                  <span
                    className={
                      economy.privateEnergyTariffTotal >= 0 ? 'text-[#FACC15]' : 'text-[#22C55E]'
                    }
                  >
                    {fmtSigned(economy.privateEnergyTariffTotal)} Кр
                  </span>{' '}
                  · Лог. тариф:{' '}
                  <span
                    className={
                      economy.privateLogisticsTariffTotal >= 0 ? 'text-[#FACC15]' : 'text-[#22C55E]'
                    }
                  >
                    {fmtSigned(economy.privateLogisticsTariffTotal)} Кр
                  </span>
                </span>
              </div>

              <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-[#8B98A8]">Торговля с деревнями за ход (частн. сектор):</span>
                <span className="font-mono-tabular text-[#E6EDF3]">
                  Объём продаж: {fmt(economy.villageTradeVolume)} ед. (Еда {fmt(economy.villageTradeBreakdown.food)} · Вода {fmt(economy.villageTradeBreakdown.water)} · Сталь {fmt(economy.villageTradeBreakdown.steel)} · Топл. {fmt(economy.villageTradeBreakdown.fuel)}) · Доход:{' '}
                  <span className={economy.villageTradeCredits > 0 ? 'text-[#22C55E]' : ''}>
                    +{fmt(economy.villageTradeCredits)} Кр
                  </span>{' '}
                  (частн. +{fmt(economy.villageTradeNetCredits)} · торг. налог +{fmt(economy.villageTradeSalesTax)})
                </span>
              </div>

              <div>
                <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                  Финансы регионов и частные инвестиции
                </h3>
                <div className="border border-[#2A3441] rounded overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                      <tr>
                        <th className="text-left font-medium px-3 py-2">Регион</th>
                        <th className="text-right font-medium px-3 py-2">Жители Кр.</th>
                        <th className="text-right font-medium px-3 py-2">З/п частн. / гос</th>
                        <th className="text-right font-medium px-3 py-2">Траты жит.</th>
                        <th className="text-right font-medium px-3 py-2">Выручка частн.</th>
                        <th className="text-right font-medium px-3 py-2">Затраты сырьё</th>
                        <th className="text-right font-medium px-3 py-2">Пул Кр.</th>
                        <th className="text-right font-medium px-3 py-2">Налоги+Розн +</th>
                        <th className="text-right font-medium px-3 py-2">Зарпл./Субс. −</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {economy.regions.map((r) => {
                        const c = cityById.get(r.cityId);
                        const pubW = c?.policy.publicWage ?? 0;
                        const revTitle = `Розница: ${r.privateRetailRevenue.toFixed(1)} · Госзаказ B2G: ${r.privateStateSalesRevenue.toFixed(1)} · Деревни: ${r.privateVillageTradeRevenue.toFixed(1)} · Энерготариф: ${r.privateEnergyRevenue.toFixed(1)} · Лог. тариф: ${r.privateLogisticsRevenue.toFixed(1)} · Руины: ${r.privateRuinsRevenue.toFixed(1)} · Дивиденды: ${r.privateDividends.toFixed(1)}${r.privatePoolPayrollDraw > 0 ? ` · Из пула на з/п: −${r.privatePoolPayrollDraw.toFixed(1)}` : ''}`;
                        return (
                          <tr key={r.cityId} className="hover:bg-[#1E2732]/50">
                            <td className="px-3 py-2 font-medium text-[#E6EDF3] whitespace-nowrap">
                              {r.cityName}{' '}
                              <span className="font-mono-tabular text-[10px] text-[#8B98A8]">
                                ({r.privateBuildingsCount} объ.)
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#E6EDF3]">
                              {r.citizenCredits.toFixed(1)}
                            </td>
                            <td
                              className={`px-3 py-2 text-right font-mono-tabular whitespace-nowrap ${
                                r.laborCompetition ? 'text-[#FACC15]' : 'text-[#8B98A8]'
                              }`}
                              title={
                                r.laborCompetition
                                  ? `Конкуренция за рабочих (потолок частн.: ${r.maxAffordablePrivateWage.toFixed(1)})`
                                  : `Потолок рентабельности: ${r.maxAffordablePrivateWage.toFixed(1)}`
                              }
                            >
                              {r.privateWage.toFixed(1)} / {pubW.toFixed(1)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#8B98A8]">
                              {r.citizenSpending.toFixed(1)}
                            </td>
                            <td
                              className="px-3 py-2 text-right font-mono-tabular text-[#22C55E] cursor-help"
                              title={revTitle}
                            >
                              +{r.privateRevenue.toFixed(1)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#F87171]">
                              {r.privateMaterialSpend > 0 ? `−${r.privateMaterialSpend.toFixed(1)}` : '0'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#FACC15] whitespace-nowrap">
                              {r.regionalPool.toFixed(1)}{' '}
                              <span
                                className={
                                  r.privatePoolSaveEst >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
                                }
                              >
                                ({fmtSigned(r.privatePoolSaveEst)})
                              </span>
                            </td>
                            <td
                              className="px-3 py-2 text-right font-mono-tabular text-[#22C55E]"
                              title={`Подоходный ${r.incomeTaxCollected.toFixed(1)} + сбыт ${r.salesTaxCollected.toFixed(1)} + госрозница ${r.stateRetailCredits.toFixed(1)}`}
                            >
                              +{(r.incomeTaxCollected + r.salesTaxCollected + r.stateRetailCredits).toFixed(1)}
                            </td>
                            <td className="px-3 py-2 text-right font-mono-tabular text-[#EF4444]">
                              −{(r.publicWagesCost + r.subsidyCost).toFixed(1)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {tab === 'logistics' && (() => {
            const stalledCount = cargoShipments.filter((s) => s.stalled).length;
            const totalTransitVol = cargoShipments.reduce((s, sh) => s + sh.amount, 0);
            const allUnfulfilled = cities.flatMap((c) =>
              (c.logisticsStats?.orders ?? [])
                .filter((o) => o.unfulfilled > 0.05)
                .map((o) => ({ cityName: c.name, cityId: c.id, order: o }))
            );
            const unreachableCount = logistics?.unreachableCities?.length ?? 0;

            return (
              <>
                {/* 4 Logistics & Warehouse Summary Cards */}
                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                    <div className="text-xs text-[#8B98A8]">Грузы в пути</div>
                    <div className="font-mono-tabular text-lg font-semibold text-[#38BDF8] mt-0.5">
                      {cargoShipments.length} ({fmt(totalTransitVol)} ед.)
                    </div>
                    <div
                      className={`text-xs mt-0.5 ${
                        stalledCount > 0 ? 'text-[#EF4444]' : 'text-[#22C55E]'
                      }`}
                    >
                      {stalledCount > 0 ? `Задержано: ${stalledCount}` : 'Все маршруты открыты'}
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                    <div className="text-xs text-[#8B98A8]">Неудовлетвор. заказы</div>
                    <div
                      className={`font-mono-tabular text-lg font-semibold mt-0.5 ${
                        allUnfulfilled.length > 0 ? 'text-[#F59E0B]' : 'text-[#22C55E]'
                      }`}
                    >
                      {allUnfulfilled.length}
                    </div>
                    <div className="text-xs text-[#8B98A8] mt-0.5">
                      По итогам автозаказов
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                    <div className="text-xs text-[#8B98A8]">Узкие места / Без связи</div>
                    <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                      {economy.bottleneckHexes} / {unreachableCount}
                    </div>
                    <div className="text-xs text-[#8B98A8] mt-0.5">
                      Нагрузка {economy.lisUsed}/{economy.lisGenerated} LIS
                    </div>
                  </div>
                  <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                    <div className="text-xs text-[#8B98A8]">Городов в сети</div>
                    <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                      {cities.length - unreachableCount} / {cities.length}
                    </div>
                    <div className="text-xs text-[#8B98A8] mt-0.5">
                      Лимит складов указан на каждый ресурс
                    </div>
                  </div>
                </div>

                {/* Public vs Private Logistics & Auto-Procurement Bar */}
                <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => onDispatch({ type: 'TOGGLE_AUTO_PROCURE_LOGISTICS' })}
                      className={`px-2.5 py-1 rounded border font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                        autoProcureLogistics
                          ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#22C55E]'
                          : 'border-[#2A3441] bg-[#182028] text-[#8B98A8] hover:text-[#E6EDF3]'
                      }`}
                      title="При нехватке гос. логистики государство автоматически докупает пропускную способность у частных автобаз"
                    >
                      Автозакупка частной логистики: {autoProcureLogistics ? 'ВКЛ' : 'ВЫКЛ'}
                    </button>
                    <button
                      type="button"
                      disabled={!canAct}
                      onClick={() => onDispatch({ type: 'TOGGLE_AUTO_PROCURE_ENERGY' })}
                      className={`px-2.5 py-1 rounded border font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                        autoProcureEnergy
                          ? 'border-[#22C55E]/60 bg-[#22C55E]/15 text-[#22C55E]'
                          : 'border-[#2A3441] bg-[#182028] text-[#8B98A8] hover:text-[#E6EDF3]'
                      }`}
                      title="При нехватке гос. энергии государство автоматически докупает излишек у частных электростанций"
                    >
                      Автозакупка частной энергии: {autoProcureEnergy ? 'ВКЛ' : 'ВЫКЛ'}
                    </button>
                  </div>
                  <div className="font-mono-tabular text-[#E6EDF3]">
                    Гос: {economy.pubLisUsed}/{economy.pubLisGenerated} ({Math.round(economy.pubLisRatio * 100)}%) ·{' '}
                    <span className="text-[#FACC15]">
                      Частн: {economy.privLisUsed}/{economy.privLisGenerated} ({Math.round(economy.privLisRatio * 100)}%)
                    </span>{' '}
                    · Лог. тариф:{' '}
                    <span
                      className={
                        economy.privateLogisticsTariffTotal >= 0 ? 'text-[#FACC15]' : 'text-[#22C55E]'
                      }
                    >
                      {fmtSigned(economy.privateLogisticsTariffTotal)} Кр
                    </span>
                  </div>
                </div>

                {/* Per-City Warehouses & Balance Overview */}
                <div>
                  <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                    Склады и баланс городов (нажмите на город для деталей)
                  </h3>
                  <div className="border border-[#2A3441] rounded overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                        <tr>
                          <th className="text-left font-medium px-3 py-2">Город</th>
                          <th className="text-right font-medium px-2.5 py-2">Гос. склад</th>
                          <th className="text-center font-medium px-2.5 py-2">Переполн.</th>
                          <th className="text-right font-medium px-2.5 py-2 text-[#FACC15]">Частн. склад</th>
                          <th className="text-right font-medium px-2.5 py-2">Прод / Расх</th>
                          <th className="text-right font-medium px-2.5 py-2">Имп / Эксп</th>
                          <th className="text-right font-medium px-2.5 py-2">В пути (±)</th>
                          <th className="text-right font-medium px-3 py-2">Дефицит / Отказы</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#2A3441]">
                        {cities.map((c) => {
                          const st = c.logisticsStats;
                          const pubPeak = getStockpileMaxPhysicalEntry(c.publicStock);
                          const pubUsed = getStockpilePhysicalTotal(c.publicStock);
                          const pubCap = st?.publicCap ?? c.publicCapacity ?? WAREHOUSE_BASE_PUBLIC_CAP;
                          const privPeak = getStockpileMaxPhysicalEntry(c.privateStock);
                          const privUsed = getStockpilePhysicalTotal(c.privateStock);
                          const privCap = st?.privateCap ?? getCityPrivateCapacity(c);
                          const flows = economy.cityLogisticsFlows?.[c.id];
                          const prodSum = PHYSICAL_RESOURCE_KEYS.reduce(
                            (s, k) => s + (flows?.pubProd[k] ?? st?.publicProd[k] ?? 0) + (flows?.privProd[k] ?? st?.privateProd[k] ?? 0),
                            0
                          );
                          const consSum = PHYSICAL_RESOURCE_KEYS.reduce(
                            (s, k) => s + (flows?.pubCons[k] ?? st?.publicCons[k] ?? 0) + (flows?.privCons[k] ?? st?.privateCons[k] ?? 0),
                            0
                          );
                          const impSum = PHYSICAL_RESOURCE_KEYS.reduce((s, k) => s + (st?.imports[k] ?? 0), 0);
                          const expSum = PHYSICAL_RESOURCE_KEYS.reduce((s, k) => s + (st?.exports[k] ?? 0), 0);
                          const inT = Object.values(getCityInboundInTransit({ cargoShipments }, c.id)).reduce((s, v) => s + (v ?? 0), 0);
                          const outT = Object.values(getCityOutboundInTransit({ cargoShipments }, c.id)).reduce((s, v) => s + (v ?? 0), 0);
                          const defSum = PHYSICAL_RESOURCE_KEYS.reduce(
                            (s, k) => s + (st?.deficits[k] ?? flows?.deficits[k] ?? 0),
                            0
                          );
                          const unfSum = PHYSICAL_RESOURCE_KEYS.reduce((s, k) => s + (st?.unfulfilledOrders[k] ?? 0), 0);
                          const overflowMode = c.overflowMode ?? 'block';
                          const selected = activeLogiCity?.id === c.id;
                          const unreachable = logistics?.unreachableCities?.includes(c.id) ?? false;
                          return (
                            <tr
                              key={c.id}
                              onClick={() => setSelectedLogiCityId(c.id)}
                              className={`cursor-pointer transition-colors ${
                                selected ? 'bg-[#1E2936]' : 'hover:bg-[#1E2732]/50'
                              }`}
                            >
                              <td className="px-3 py-2 font-medium text-[#E6EDF3] whitespace-nowrap">
                                {c.name}
                                {c.isCapital && (
                                  <span className="ml-1.5 text-[10px] text-[#E08A3C]">(Стол.)</span>
                                )}
                                {unreachable && (
                                  <span className="ml-1.5 text-[10px] text-[#EF4444]">[Отрезан]</span>
                                )}
                              </td>
                              <td
                                className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap"
                                title={`Пик по ресурсу (${getPhysicalResourceName(pubPeak.resource)}): ${pubPeak.amount} / ${pubCap} · Всего на складе: ${Math.round(pubUsed)} ед.`}
                              >
                                <span
                                  className={
                                    pubPeak.amount >= pubCap * 0.95
                                      ? 'text-[#EF4444]'
                                      : pubPeak.amount >= pubCap * 0.8
                                      ? 'text-[#F59E0B]'
                                      : 'text-[#E6EDF3]'
                                  }
                                >
                                  {pubPeak.amount}
                                </span>
                                <span className="text-[#64748B]"> / {pubCap}</span>
                              </td>
                              <td className="px-2.5 py-2 text-center whitespace-nowrap">
                                <button
                                  type="button"
                                  disabled={!canAct}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDispatch({
                                      type: 'SET_CITY_OVERFLOW_MODE',
                                      cityId: c.id,
                                      mode: overflowMode === 'block' ? 'sell' : 'block',
                                    });
                                  }}
                                  className={`px-2 py-0.5 rounded border text-[10.5px] disabled:opacity-45 ${
                                    overflowMode === 'sell'
                                      ? 'border-[#FACC15]/60 bg-[#FACC15]/15 text-[#FACC15]'
                                      : 'border-[#2A3441] bg-[#141A21] text-[#CBD5E1]'
                                  }`}
                                >
                                  {overflowMode === 'sell' ? 'Автосбыт' : 'Блок'}
                                </button>
                              </td>
                              <td
                                className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap"
                                title={`Пик по ресурсу (${getPhysicalResourceName(privPeak.resource)}): ${privPeak.amount} / ${privCap} · Всего на складе: ${Math.round(privUsed)} ед.`}
                              >
                                <span
                                  className={
                                    privPeak.amount >= privCap * 0.95
                                      ? 'text-[#EF4444]'
                                      : 'text-[#FACC15]'
                                  }
                                >
                                  {privPeak.amount}
                                </span>
                                <span className="text-[#64748B]"> / {privCap}</span>
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                                <span className="text-[#22C55E]">+{Math.round(prodSum)}</span>
                                <span className="text-[#64748B]"> / </span>
                                <span className="text-[#F87171]">−{Math.round(consSum)}</span>
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap">
                                <span className="text-[#22C55E]">+{Math.round(impSum)}</span>
                                <span className="text-[#64748B]"> / </span>
                                <span className="text-[#E08A3C]">−{Math.round(expSum)}</span>
                              </td>
                              <td className="px-2.5 py-2 text-right font-mono-tabular whitespace-nowrap text-[#38BDF8]">
                                +{Math.round(inT)} / −{Math.round(outT)}
                              </td>
                              <td className="px-3 py-2 text-right font-mono-tabular whitespace-nowrap">
                                {defSum > 0.5 || unfSum > 0.5 ? (
                                  <span className="text-[#EF4444]">
                                    {Math.round(defSum)} / {Math.round(unfSum)}
                                  </span>
                                ) : (
                                  <span className="text-[#22C55E]">OK</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Selected City Resource Breakdown */}
                {activeLogiCity && (() => {
                  const st = activeLogiCity.logisticsStats;
                  const flows = economy.cityLogisticsFlows?.[activeLogiCity.id];
                  const inMap = getCityInboundInTransit({ cargoShipments }, activeLogiCity.id);
                  const outMap = getCityOutboundInTransit({ cargoShipments }, activeLogiCity.id);
                  const pubCap = st?.publicCap ?? activeLogiCity.publicCapacity ?? WAREHOUSE_BASE_PUBLIC_CAP;
                  const privCap = st?.privateCap ?? getCityPrivateCapacity(activeLogiCity);
                  const pubPeak = getStockpileMaxPhysicalEntry(activeLogiCity.publicStock);
                  const privPeak = getStockpileMaxPhysicalEntry(activeLogiCity.privateStock);
                  const pubTotal = getStockpilePhysicalTotal(activeLogiCity.publicStock);
                  const privTotal = getStockpilePhysicalTotal(activeLogiCity.privateStock);
                  return (
                    <div>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                        <h3 className="text-sm font-semibold text-[#E6EDF3]">
                          Детализация склада: {activeLogiCity.name}
                        </h3>
                        <div className="flex flex-wrap items-center gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedMarketCityId(activeLogiCity.id);
                              setTab('resources');
                            }}
                            className="text-[11px] text-[#E08A3C] hover:underline whitespace-nowrap shrink-0"
                          >
                            Цены города в рынке →
                          </button>
                          <span className="text-xs text-[#8B98A8] font-mono-tabular">
                            Гос (пик/рес) {pubPeak.amount}/{pubCap} (всего {Math.round(pubTotal)}) · Частн{' '}
                            {privPeak.amount}/{privCap} (всего {Math.round(privTotal)})
                          </span>
                        </div>
                      </div>
                      <div className="border border-[#2A3441] rounded overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                            <tr>
                              <th className="text-left font-medium px-3 py-2">Ресурс</th>
                              <th className="text-right font-medium px-2.5 py-2">Гос.</th>
                              <th className="text-right font-medium px-2.5 py-2 text-[#FACC15]">Частн.</th>
                              <th className="text-right font-medium px-2.5 py-2">Произв.</th>
                              <th className="text-right font-medium px-2.5 py-2">Потребл.</th>
                              <th className="text-right font-medium px-2.5 py-2">Имп / Эксп</th>
                              <th className="text-right font-medium px-2.5 py-2">В пути (±)</th>
                              <th className="text-right font-medium px-3 py-2">Деф / Отказ</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#2A3441]">
                            {PHYSICAL_RESOURCE_KEYS.map((rk: PhysicalResourceKey) => {
                              const pubV = getStockpilePhysicalValue(activeLogiCity.publicStock, rk);
                              const privV = getStockpilePhysicalValue(activeLogiCity.privateStock, rk);
                              const prod =
                                (flows?.pubProd[rk] ?? st?.publicProd[rk] ?? 0) +
                                (flows?.privProd[rk] ?? st?.privateProd[rk] ?? 0);
                              const cons =
                                (flows?.pubCons[rk] ?? st?.publicCons[rk] ?? 0) +
                                (flows?.privCons[rk] ?? st?.privateCons[rk] ?? 0);
                              const imp = st?.imports[rk] ?? 0;
                              const exp = st?.exports[rk] ?? 0;
                              const ti = inMap[rk] ?? 0;
                              const to = outMap[rk] ?? 0;
                              const def = (st?.deficits[rk] ?? 0) + (flows?.deficits[rk] ?? 0);
                              const unf = st?.unfulfilledOrders[rk] ?? 0;
                              return (
                                <tr key={rk} className="hover:bg-[#1E2732]/50">
                                  <td className="px-3 py-1.5 font-medium text-[#E6EDF3] whitespace-nowrap">
                                    <span className={CRITICAL_RESOURCES.has(rk) ? 'text-[#38BDF8]' : ''}>
                                      {getPhysicalResourceName(rk)}
                                    </span>{' '}
                                    <span className="text-[#64748B] font-mono-tabular">
                                      ({getPhysicalResourceShort(rk)})
                                    </span>
                                  </td>
                                  <td
                                    className={`px-2.5 py-1.5 text-right font-mono-tabular ${
                                      pubV >= pubCap * 0.95
                                        ? 'text-[#EF4444]'
                                        : pubV >= pubCap * 0.8
                                        ? 'text-[#F59E0B]'
                                        : 'text-[#E6EDF3]'
                                    }`}
                                    title={`${fmt(pubV)} / ${pubCap}`}
                                  >
                                    {fmt(pubV)}
                                  </td>
                                  <td
                                    className={`px-2.5 py-1.5 text-right font-mono-tabular ${
                                      privV >= privCap * 0.95 ? 'text-[#EF4444]' : 'text-[#FACC15]'
                                    }`}
                                    title={`${fmt(privV)} / ${privCap}`}
                                  >
                                    {fmt(privV)}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#22C55E]">
                                    +{fmt(prod)}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#F87171]">
                                    −{fmt(cons)}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#8B98A8]">
                                    +{fmt(imp)} / −{fmt(exp)}
                                  </td>
                                  <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#38BDF8]">
                                    +{fmt(ti)} / −{fmt(to)}
                                  </td>
                                  <td className="px-3 py-1.5 text-right font-mono-tabular">
                                    {def > 0.1 || unf > 0.1 ? (
                                      <span className="text-[#EF4444]">
                                        {fmt(def)} / {fmt(unf)}
                                      </span>
                                    ) : (
                                      <span className="text-[#64748B]">0</span>
                                    )}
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

                {/* Active Cargo Shipments & Unfulfilled Orders */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                  <div className="lg:col-span-7">
                    <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                      Активные рейсы грузов ({cargoShipments.length})
                    </h3>
                    <div className="border border-[#2A3441] rounded overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                          <tr>
                            <th className="text-left font-medium px-2.5 py-1.5">Маршрут</th>
                            <th className="text-left font-medium px-2.5 py-1.5">Груз</th>
                            <th className="text-right font-medium px-2 py-1.5">Цена / аванс</th>
                            <th className="text-right font-medium px-2 py-1.5">Срок</th>
                            <th className="text-right font-medium px-2 py-1.5">Статус</th>
                            <th className="text-right font-medium px-2 py-1.5">Действ.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2A3441]">
                          {cargoShipments.length === 0 ? (
                            <tr>
                              <td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">
                                Нет грузов в пути
                              </td>
                            </tr>
                          ) : (
                            cargoShipments.map((s) => {
                              const fromName = cityById.get(s.sourceCityId)?.name ?? s.sourceCityId;
                              const toName =
                                s.purpose === 'construction'
                                  ? `Стройка [${s.targetX},${s.targetY}]`
                                  : cityById.get(s.targetCityId)?.name ?? s.targetCityId;
                              const hasPrepaid = (s.prepaidCredits ?? 0) > 0.01;
                              return (
                                <tr key={s.id} className="hover:bg-[#1E2732]/50">
                                  <td className="px-2.5 py-1.5 text-[#CBD5E1] whitespace-nowrap">
                                    {fromName} → {toName}
                                  </td>
                                  <td className="px-2.5 py-1.5 font-mono-tabular text-[#E6EDF3] whitespace-nowrap">
                                    {getPhysicalResourceShort(s.resource)} ×{fmt(s.amount)}
                                    <span className="ml-1 text-[10px] text-[#8B98A8]">
                                      ({s.sector === 'private' ? 'част' : 'гос'})
                                    </span>
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular whitespace-nowrap">
                                    {s.unitPriceCredits !== undefined ? (
                                      <span
                                        className="text-[#E6EDF3]"
                                        title={
                                          hasPrepaid
                                            ? `Зафиксирована цена отправления: ${s.unitPriceCredits.toFixed(2)} Кр/ед · предоплата ${s.prepaidCredits?.toFixed(1)} Кр (вернётся при отмене)`
                                            : `Внутренний рейс без предоплаты (${s.unitPriceCredits.toFixed(2)} Кр/ед справочно)`
                                        }
                                      >
                                        {s.unitPriceCredits.toFixed(2)}
                                        {hasPrepaid && (
                                          <span className="text-[#FACC15] ml-1 text-[10.5px]">
                                            ({s.prepaidCredits?.toFixed(1)} Кр)
                                          </span>
                                        )}
                                      </span>
                                    ) : (
                                      <span className="text-[#64748B]">—</span>
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5 text-right font-mono-tabular text-[#38BDF8] whitespace-nowrap">
                                    {s.turnsRemaining}/{s.totalTurns} х.
                                  </td>
                                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                                    {s.stalled ? (
                                      <span className="text-[#EF4444]" title={s.stallReason}>
                                        Задержан
                                      </span>
                                    ) : (
                                      <span className="text-[#22C55E]">В пути</span>
                                    )}
                                  </td>
                                  <td className="px-2 py-1.5 text-right whitespace-nowrap">
                                    <button
                                      type="button"
                                      disabled={!canAct}
                                      title={
                                        hasPrepaid
                                          ? `Отменить рейс и вернуть ${fmt(s.amount)} ед. + ${s.prepaidCredits?.toFixed(1)} Кр`
                                          : `Отменить рейс и вернуть ${fmt(s.amount)} ед. на склад отправителя`
                                      }
                                      onClick={() =>
                                        onDispatch({
                                          type: 'CANCEL_CARGO_SHIPMENT',
                                          shipmentId: s.id,
                                        })
                                      }
                                      className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#EF4444] text-[#EF4444] text-[10.5px] disabled:opacity-35 whitespace-nowrap shrink-0"
                                    >
                                      Отменить
                                    </button>
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  <div className="lg:col-span-5">
                    <h3 className="text-sm font-semibold text-[#E6EDF3] mb-2">
                      Неудовлетворённые заказы ({allUnfulfilled.length})
                    </h3>
                    <div className="border border-[#2A3441] rounded overflow-hidden">
                      <table className="w-full text-xs">
                        <thead className="bg-[#141A21] text-[#8B98A8] border-b border-[#2A3441]">
                          <tr>
                            <th className="text-left font-medium px-2.5 py-1.5">Город</th>
                            <th className="text-left font-medium px-2.5 py-1.5">Ресурс</th>
                            <th className="text-right font-medium px-2.5 py-1.5">Нужно / Отказ</th>
                            <th className="text-right font-medium px-2.5 py-1.5">Приор.</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#2A3441]">
                          {allUnfulfilled.length === 0 ? (
                            <tr>
                              <td colSpan={4} className="px-3 py-4 text-center text-[#22C55E]">
                                Все заказы обеспечены
                              </td>
                            </tr>
                          ) : (
                            allUnfulfilled.map(({ cityName, order }) => (
                              <tr key={order.id} className="hover:bg-[#1E2732]/50">
                                <td className="px-2.5 py-1.5 text-[#E6EDF3]">{cityName}</td>
                                <td className="px-2.5 py-1.5 text-[#CBD5E1]">
                                  {getPhysicalResourceShort(order.resource)}
                                  <span className="ml-1 text-[10px] text-[#8B98A8]">
                                    ({order.sector === 'private' ? 'част' : 'гос'})
                                  </span>
                                </td>
                                <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#EF4444]">
                                  {fmt(order.needed)} / {fmt(order.unfulfilled)}
                                </td>
                                <td className="px-2.5 py-1.5 text-right text-[10.5px] text-[#F59E0B]">
                                  {order.priority === 'critical' ? 'Крит.' : 'Обыч.'}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </div>
      </div>
    </div>
  );
};
