import React, { useState } from 'react';
import {
  DERIVED_RESOURCE_LIST,
  DERIVED_RESOURCE_META,
  RAW_RESOURCE_LIST,
  RAW_RESOURCE_META,
} from '../game/constants';
import { formatPop } from '../game/economy';
import type {
  City,
  EconomyBreakdown,
  FactionStockpile,
  ResourceFlowDetail,
} from '../game/types';

interface ResourceStripProps {
  stockpile: FactionStockpile;
  privateStockpile?: FactionStockpile;
  economy: EconomyBreakdown;
  cities: City[];
  onOpenArtisanalAmmo?: () => void;
}

interface HoverTooltip {
  title: string;
  subtitle?: string;
  summary: string;
  sources: ResourceFlowDetail[];
  sinks: ResourceFlowDetail[];
  extraNote?: string;
  left: number;
  top: number;
}

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toString() : n.toFixed(0));
const fmtDetail = (n: number) => {
  const rounded = Number(n.toFixed(1));
  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
};
const fmtDelta = (n: number) => {
  const rounded = Number(n.toFixed(1));
  return `${rounded >= 0 ? '+' : ''}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
};

export const ResourceStrip: React.FC<ResourceStripProps> = ({
  stockpile,
  privateStockpile,
  economy,
  cities,
  onOpenArtisanalAmmo,
}) => {
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);

  const energyDelta = economy.energyProduced - economy.energyRequired;
  const popDelta = cities.reduce((s, c) => s + c.demographics.netChange, 0);

  const openTip = (
    e: React.MouseEvent<HTMLElement>,
    data: Omit<HoverTooltip, 'left' | 'top'>
  ) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const tipW = 288;
    const left = Math.min(Math.max(10, rect.left), window.innerWidth - tipW - 10);
    const top = rect.bottom + 8;
    setTooltip({ ...data, left, top });
  };

  return (
    <div className="bg-[#141A21] border-b border-[#2A3441] px-4 py-1.5 flex flex-wrap items-center gap-x-5 gap-y-1 text-xs relative">
      {/* Derived & Core Empire Metrics */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {DERIVED_RESOURCE_LIST.map((key) => {
          const meta = DERIVED_RESOURCE_META[key];
          const val = stockpile.derived[key];
          const net = economy.derivedNet[key];
          const privStock =
            key !== 'credits' && privateStockpile ? privateStockpile.derived[key] : 0;
          const privNet =
            key !== 'credits' ? economy.privateDerivedNet?.[key] ?? 0 : 0;
          const privAct =
            key !== 'credits' &&
            (privStock > 0.05 ||
              Math.abs(economy.privateDerivedProduced?.[key] ?? 0) > 0.05 ||
              Math.abs(economy.privateDerivedConsumed?.[key] ?? 0) > 0.05);
          const isAmmoButton = key === 'ammo' && Boolean(onOpenArtisanalAmmo);
          const tipNote = [
            privAct
              ? `Частный рынок: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})`
              : null,
            isAmmoButton ? 'Нажмите, чтобы открыть кустарное производство боеприпасов' : null,
          ]
            .filter(Boolean)
            .join(' · ');

          const handleMouseEnter = (e: React.MouseEvent<HTMLElement>) =>
            openTip(e, {
              title: meta.name,
              summary: `Запас: ${fmtDetail(val)} · Выпуск: +${fmtDetail(economy.derivedProduced[key])} · Расход: −${fmtDetail(economy.derivedConsumed[key])} (${fmtDelta(net)}/ход)`,
              sources: economy.derivedSources[key],
              sinks: economy.derivedSinks[key],
              extraNote: tipNote || undefined,
            });

          const inner = (
            <>
              <span className={isAmmoButton ? 'text-[#E08A3C]' : 'text-[#8B98A8]'}>
                {meta.short}
              </span>
              <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{fmt(val)}</span>
              <span
                className={`font-mono-tabular text-[11px] ${
                  net > 0 ? 'text-[#22C55E]' : net < 0 ? 'text-[#EF4444]' : 'text-[#64748B]'
                }`}
              >
                {fmtDelta(net)}
              </span>
            </>
          );

          if (isAmmoButton) {
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setTooltip(null);
                  onOpenArtisanalAmmo?.();
                }}
                onMouseEnter={handleMouseEnter}
                onMouseLeave={() => setTooltip(null)}
                className="flex items-baseline gap-1.5 whitespace-nowrap cursor-pointer rounded px-1.5 py-0.5 -my-0.5 border border-[#E08A3C]/45 bg-[#182028] hover:border-[#E08A3C] hover:bg-[#1E2732] transition-colors"
              >
                {inner}
              </button>
            );
          }

          return (
            <div
              key={key}
              onMouseEnter={handleMouseEnter}
              onMouseLeave={() => setTooltip(null)}
              className="flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 -mx-1 hover:bg-[#1E2732]/80 transition-colors"
            >
              {inner}
            </div>
          );
        })}

        <div className="h-3.5 w-px bg-[#2A3441]" />

        <div
          onMouseEnter={(e) =>
            openTip(e, {
              title: 'Энергосеть',
              subtitle: `КПД питания: ${Math.round(economy.energyRatio * 100)}%`,
              summary: `Выработка: ${fmtDetail(economy.energyProduced)} · Нагрузка: ${fmtDetail(economy.energyRequired)}`,
              sources: economy.energySources,
              sinks: economy.energySinks,
            })
          }
          onMouseLeave={() => setTooltip(null)}
          className="flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 -mx-1 hover:bg-[#1E2732]/80 transition-colors"
        >
          <span className="text-[#8B98A8]">Энергия</span>
          <span
            className={`font-mono-tabular font-semibold ${
              energyDelta >= 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
            }`}
          >
            {economy.energyProduced}/{economy.energyRequired}
          </span>
        </div>

        <div
          onMouseEnter={(e) =>
            openTip(e, {
              title: 'Логистика (пропускная способность)',
              subtitle:
                economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0
                  ? `Узких мест: ${economy.bottleneckHexes} · Без сети: ${economy.disconnectedBuildings}`
                  : 'Перегрузок нет',
              summary: `Нагрузка: ${economy.lisUsed} / Мощность: ${economy.lisGenerated}`,
              sources: economy.logisticsSources,
              sinks: economy.logisticsSinks,
            })
          }
          onMouseLeave={() => setTooltip(null)}
          className="flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 -mx-1 hover:bg-[#1E2732]/80 transition-colors"
        >
          <span className="text-[#8B98A8]">Логистика</span>
          <span
            className={`font-mono-tabular font-semibold ${
              economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0
                ? 'text-[#F59E0B]'
                : 'text-[#E6EDF3]'
            }`}
          >
            {economy.lisUsed}/{economy.lisGenerated}
          </span>
        </div>

        <div
          className="flex items-baseline gap-1.5 whitespace-nowrap"
          title="Точное население империи и изменение за прошлый ход"
        >
          <span className="text-[#8B98A8]">Нас</span>
          <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
            {formatPop(economy.populationTotal)}
          </span>
          {popDelta !== 0 && (
            <span
              className={`font-mono-tabular text-[11px] ${
                popDelta > 0 ? 'text-[#22C55E]' : 'text-[#EF4444]'
              }`}
            >
              {popDelta > 0 ? `+${formatPop(popDelta)}` : formatPop(popDelta)}
            </span>
          )}
        </div>

        <div
          className="flex items-baseline gap-1.5 whitespace-nowrap"
          title="Средний уровень жизни населения (0–100)"
        >
          <span className="text-[#8B98A8]">УЖ</span>
          <span
            className={`font-mono-tabular font-semibold ${
              economy.avgQol >= 65
                ? 'text-[#22C55E]'
                : economy.avgQol >= 45
                  ? 'text-[#F59E0B]'
                  : 'text-[#EF4444]'
            }`}
          >
            {economy.avgQol}
          </span>
        </div>
      </div>

      <div className="hidden xl:block h-3.5 w-px bg-[#2A3441]" />

      {/* 7 Raw Map Resources */}
      <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1">
        {RAW_RESOURCE_LIST.map((key) => {
          const meta = RAW_RESOURCE_META[key];
          const val = stockpile.raw[key];
          const net = economy.rawNet[key];
          const lost = economy.rawLostToLogistics[key];
          const privStock = privateStockpile ? privateStockpile.raw[key] : 0;
          const privNet = economy.privateRawNet?.[key] ?? 0;
          const privAct =
            privStock > 0.05 ||
            Math.abs(economy.privateRawProduced?.[key] ?? 0) > 0.05 ||
            Math.abs(economy.privateRawConsumed?.[key] ?? 0) > 0.05;
          const notes: string[] = [];
          if (lost > 0) {
            notes.push(`Потеряно из-за нехватки логистики: −${fmtDetail(lost)}/ход`);
          }
          if (privAct) {
            notes.push(`Частный рынок: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})`);
          }
          return (
            <div
              key={key}
              onMouseEnter={(e) =>
                openTip(e, {
                  title: `${meta.name} (${meta.symbol})`,
                  subtitle: meta.role,
                  summary: `Запас: ${fmtDetail(val)} · Добыто: +${fmtDetail(economy.rawProduced[key])} · Расход: −${fmtDetail(economy.rawConsumed[key])} (${fmtDelta(net)}/ход)`,
                  sources: economy.rawSources[key],
                  sinks: economy.rawSinks[key],
                  extraNote: notes.length > 0 ? notes.join(' · ') : undefined,
                })
              }
              onMouseLeave={() => setTooltip(null)}
              className="flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 -mx-1 hover:bg-[#1E2732]/80 transition-colors"
            >
              <span
                className="inline-block w-1.5 h-1.5 rotate-45 self-center"
                style={{ backgroundColor: meta.color }}
              />
              <span className="text-[#8B98A8]">{meta.short}</span>
              <span className="font-mono-tabular font-medium text-[#E6EDF3]">{fmt(val)}</span>
              <span
                className={`font-mono-tabular text-[11px] ${
                  net > 0 ? 'text-[#22C55E]' : net < 0 ? 'text-[#EF4444]' : 'text-[#64748B]'
                }`}
              >
                {fmtDelta(net)}
              </span>
            </div>
          );
        })}
      </div>

      {/* Hover Tooltip Popover */}
      {tooltip && (
        <div
          style={{ left: tooltip.left, top: tooltip.top, width: 288 }}
          className="fixed z-50 pointer-events-none bg-[#182028] border border-[#2A3441] rounded-lg shadow-2xl p-3 space-y-2 text-[11px]"
        >
          <div>
            <div className="text-xs font-semibold text-[#E6EDF3]">{tooltip.title}</div>
            {tooltip.subtitle && (
              <div className="text-[10.5px] text-[#8B98A8] mt-0.5 leading-snug">
                {tooltip.subtitle}
              </div>
            )}
            <div className="font-mono-tabular text-[10.5px] text-[#CBD5E1] mt-1">
              {tooltip.summary}
            </div>
          </div>

          <div className="border-t border-[#2A3441] pt-1.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[#22C55E]">
              Источники
            </div>
            {tooltip.sources.length === 0 ? (
              <div className="text-[#64748B]">Нет поступлений</div>
            ) : (
              <div className="space-y-0.5">
                {tooltip.sources.map((s, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2">
                    <span className="text-[#CBD5E1] truncate">{s.label}</span>
                    <span className="font-mono-tabular text-[#22C55E] shrink-0">
                      +{fmtDetail(s.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-[#2A3441] pt-1.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[#F87171]">
              Расход
            </div>
            {tooltip.sinks.length === 0 ? (
              <div className="text-[#64748B]">Нет расхода</div>
            ) : (
              <div className="space-y-0.5">
                {tooltip.sinks.map((s, idx) => (
                  <div key={idx} className="flex items-center justify-between gap-2">
                    <span className="text-[#CBD5E1] truncate">{s.label}</span>
                    <span className="font-mono-tabular text-[#F87171] shrink-0">
                      −{fmtDetail(s.amount)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {tooltip.extraNote && (
            <div className="border-t border-[#2A3441] pt-1.5 text-[10.5px] text-[#F59E0B]">
              {tooltip.extraNote}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
