import React, { useState } from 'react';
import { X } from 'lucide-react';
import {
  DERIVED_RESOURCE_LIST,
  DERIVED_RESOURCE_META,
  RAW_RESOURCE_LIST,
  RAW_RESOURCE_META,
  getResourceMarketPrice,
} from '../game/constants';
import { formatPop } from '../game/economy';
import type {
  AutoTradeRule,
  City,
  DerivedResourceType,
  EconomyBreakdown,
  FactionStockpile,
  GameAction,
  TradableResourceKey,
  Village,
} from '../game/types';

interface EconomyLedgerModalProps {
  open: boolean;
  onClose: () => void;
  stockpile: FactionStockpile;
  privateStockpile: FactionStockpile;
  autoProcure: boolean;
  autoTradeRules: Partial<Record<TradableResourceKey, AutoTradeRule>>;
  canAct: boolean;
  onDispatch: (action: GameAction) => void;
  economy: EconomyBreakdown;
  cities: City[];
  villages: Village[];
  factionName: string;
  turn: number;
}

type LedgerTab = 'resources' | 'demographics' | 'private';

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
  autoTradeRules,
  canAct,
  onDispatch,
  economy,
  cities,
  villages,
  factionName,
  turn,
}) => {
  const [tab, setTab] = useState<LedgerTab>('resources');
  const [allBalPct, setAllBalPct] = useState<number>(0);
  const [allStockLimit, setAllStockLimit] = useState<string>('');

  if (!open) return null;

  const cityById = new Map(cities.map((c) => [c.id, c]));
  const totalPoolCredits = cities.reduce((s, c) => s + Math.max(0, c.privateEco.regionalPool), 0);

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
                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Энергосеть</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {economy.energyProduced} / {economy.energyRequired}
                  </div>
                  <div
                    className={`text-xs mt-0.5 ${
                      economy.energyRatio < 1 ? 'text-[#EF4444]' : 'text-[#22C55E]'
                    }`}
                  >
                    КПД питания {Math.round(economy.energyRatio * 100)}%
                  </div>
                </div>

                <div className="bg-[#141A21] border border-[#2A3441] rounded p-3">
                  <div className="text-xs text-[#8B98A8]">Логистика (пропускн.)</div>
                  <div className="font-mono-tabular text-lg font-semibold text-[#E6EDF3] mt-0.5">
                    {economy.lisUsed} / {economy.lisGenerated}
                  </div>
                  <div
                    className={`text-xs mt-0.5 ${
                      economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0
                        ? 'text-[#F59E0B]'
                        : 'text-[#22C55E]'
                    }`}
                  >
                    Узких мест: {economy.bottleneckHexes} · Без сети: {economy.disconnectedBuildings}
                  </div>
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
                        <th className="text-right font-medium px-2.5 py-2">Гос. склад</th>
                        <th className="text-right font-medium px-2.5 py-2">Добыто</th>
                        <th className="text-right font-medium px-2.5 py-2">Потери лог.</th>
                        <th className="text-right font-medium px-2.5 py-2">Расход</th>
                        <th className="text-right font-medium px-2.5 py-2">Баланс</th>
                        <th className="text-right font-medium px-2.5 py-2 text-[#FACC15]">Частн. рынок</th>
                        <th
                          className="text-center font-medium px-2.5 py-2"
                          title="Процент от положительного баланса за ход, автоматически продаваемый частникам"
                        >
                          Авто: % дох.
                        </th>
                        <th
                          className="text-right font-medium px-2.5 py-2"
                          title="Порог госсклада: всё, что выше этого значения, автоматически продаётся частникам"
                        >
                          Авто: склад &gt;
                        </th>
                        <th className="text-right font-medium px-3 py-2">Биржа (ручн.)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {RAW_RESOURCE_LIST.map((key) => {
                        const meta = RAW_RESOURCE_META[key];
                        const net = economy.rawNet[key];
                        const lost = economy.rawLostToLogistics[key];
                        const privStock = privateStockpile.raw[key];
                        const privNet = economy.privateRawNet?.[key] ?? 0;
                        const price = getResourceMarketPrice('raw', key);
                        const canBuy10 = canAct && privStock >= 0.5 && stockpile.derived.credits >= price;
                        const canSell10 = canAct && stockpile.raw[key] >= 0.5 && totalPoolCredits >= price;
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
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5 font-mono-tabular">
                                <span className="text-[11px] text-[#8B98A8] mr-1">
                                  {price.toFixed(1)} Кр
                                </span>
                                <button
                                  type="button"
                                  disabled={!canBuy10}
                                  title={`Купить до 10 ед. у частного сектора в госсклад (~${(price * 10).toFixed(0)} Кред)`}
                                  onClick={() =>
                                    onDispatch({
                                      type: 'MARKET_TRADE_RESOURCE',
                                      category: 'raw',
                                      resource: key,
                                      direction: 'buy',
                                      amount: 10,
                                    })
                                  }
                                  className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-[#22C55E] disabled:opacity-35 whitespace-nowrap shrink-0"
                                >
                                  +10
                                </button>
                                <button
                                  type="button"
                                  disabled={!canSell10}
                                  title={`Продать до 10 ед. с госсклада частному рынку (~${(price * 10).toFixed(0)} Кред)`}
                                  onClick={() =>
                                    onDispatch({
                                      type: 'MARKET_TRADE_RESOURCE',
                                      category: 'raw',
                                      resource: key,
                                      direction: 'sell',
                                      amount: 10,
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
                          className="text-center font-medium px-2.5 py-2"
                          title="Процент от положительного баланса за ход, автоматически продаваемый частникам"
                        >
                          Авто: % дох.
                        </th>
                        <th
                          className="text-right font-medium px-2.5 py-2"
                          title="Порог госсклада: всё, что выше этого значения, автоматически продаётся частникам"
                        >
                          Авто: склад &gt;
                        </th>
                        <th className="text-right font-medium px-3 py-2">Биржа (ручн.)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#2A3441]">
                      {DERIVED_RESOURCE_LIST.map((key) => {
                        const meta = DERIVED_RESOURCE_META[key];
                        const net = economy.derivedNet[key];
                        const isTradable = key !== 'credits';
                        const tradableKey = key as Exclude<DerivedResourceType, 'credits'>;
                        const privStock = isTradable ? privateStockpile.derived[tradableKey] : 0;
                        const privNet = isTradable ? economy.privateDerivedNet?.[tradableKey] ?? 0 : 0;
                        const price = isTradable ? getResourceMarketPrice('derived', tradableKey) : 0;
                        const canBuy10 =
                          isTradable && canAct && privStock >= 0.5 && stockpile.derived.credits >= price;
                        const canSell10 =
                          isTradable && canAct && stockpile.derived[tradableKey] >= 0.5 && totalPoolCredits >= price;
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
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              {isTradable ? (
                                <div className="inline-flex items-center gap-1.5 font-mono-tabular">
                                  <span className="text-[11px] text-[#8B98A8] mr-1">
                                    {price.toFixed(1)} Кр
                                  </span>
                                  <button
                                    type="button"
                                    disabled={!canBuy10}
                                    title={`Купить до 10 ед. у частного сектора в госсклад (~${(price * 10).toFixed(0)} Кред)`}
                                    onClick={() =>
                                      onDispatch({
                                        type: 'MARKET_TRADE_RESOURCE',
                                        category: 'derived',
                                        resource: tradableKey,
                                        direction: 'buy',
                                        amount: 10,
                                      })
                                    }
                                    className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#22C55E] text-[#22C55E] disabled:opacity-35 whitespace-nowrap shrink-0"
                                  >
                                    +10
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!canSell10}
                                    title={`Продать до 10 ед. с госсклада частному рынку (~${(price * 10).toFixed(0)} Кред)`}
                                    onClick={() =>
                                      onDispatch({
                                        type: 'MARKET_TRADE_RESOURCE',
                                        category: 'derived',
                                        resource: tradableKey,
                                        direction: 'sell',
                                        amount: 10,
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

              {/* Inter-sector Market & Energy Tariff Settlement Bar */}
              <div className="bg-[#141A21] border border-[#2A3441] rounded px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="text-[#8B98A8]">Межсекторные расчёты за ход:</span>
                <span className="font-mono-tabular text-[#E6EDF3]">
                  Госрозница: +{fmt(economy.stateRetailCredits)} Кр · Закупки у частн. (B2G): {fmt(economy.b2gTradeCredits)} Кр · Продажи частн. (B2P): {fmt(economy.b2pTradeCredits)} Кр · Энерготариф:{' '}
                  <span
                    className={
                      economy.privateEnergyTariffTotal >= 0 ? 'text-[#FACC15]' : 'text-[#22C55E]'
                    }
                  >
                    {fmtSigned(economy.privateEnergyTariffTotal)} Кр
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
                        const revTitle = `Розница: ${r.privateRetailRevenue.toFixed(1)} · Госзаказ B2G: ${r.privateStateSalesRevenue.toFixed(1)} · Деревни: ${r.privateVillageTradeRevenue.toFixed(1)} · Энерготариф: ${r.privateEnergyRevenue.toFixed(1)} · Руины: ${r.privateRuinsRevenue.toFixed(1)} · Дивиденды: ${r.privateDividends.toFixed(1)}${r.privatePoolPayrollDraw > 0 ? ` · Из пула на з/п: −${r.privatePoolPayrollDraw.toFixed(1)}` : ''}`;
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
        </div>
      </div>
    </div>
  );
};
