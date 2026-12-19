import React, { useState } from 'react';
import { DERIVED_RESOURCE_META, RAW_RESOURCE_META } from '../game/constants';
import { formatPop } from '../game/economy';
import type {
  City,
  EconomyBreakdown,
  FactionStockpile,
  RawResourceType,
  DerivedResourceType,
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

  const openTip = (e: React.MouseEvent<HTMLElement>, data: Omit<HoverTooltip, 'left' | 'top'>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const tipW = 288;
    const left = Math.min(Math.max(10, rect.left), window.innerWidth - tipW - 10);
    setTooltip({ ...data, left, top: rect.bottom + 8 });
  };

  const deltaClass = (net: number) =>
    net > 0 ? 'text-[#22C55E]' : net < 0 ? 'text-[#EF4444]' : 'text-[#64748B]';

  const renderRaw = (key: RawResourceType) => {
    const meta = RAW_RESOURCE_META[key];
    const val = stockpile.raw[key];
    const net = economy.rawNet[key];
    const privStock = privateStockpile?.raw[key] ?? 0;
    const privNet = economy.privateRawNet?.[key] ?? 0;
    const privAct = privStock > 0.05 ||
      Math.abs(economy.privateRawProduced?.[key] ?? 0) > 0.05 ||
      Math.abs(economy.privateRawConsumed?.[key] ?? 0) > 0.05;
    const notes: string[] = [];
    if (economy.rawLostToLogistics[key] > 0) {
      notes.push(`Потеряно из-за нехватки логистики: −${fmtDetail(economy.rawLostToLogistics[key])}/ход`);
    }
    if (privAct) notes.push(`Частный рынок: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})`);

    return (
      <div key={key} onMouseEnter={(e) => openTip(e, {
        title: `${meta.name} (${meta.symbol})`,
        subtitle: meta.role,
        summary: `Запас: ${fmtDetail(val)} · Добыто: +${fmtDetail(economy.rawProduced[key])} · Расход: −${fmtDetail(economy.rawConsumed[key])} (${fmtDelta(net)}/ход)`,
        sources: economy.rawSources[key],
        sinks: economy.rawSinks[key],
        extraNote: notes.length ? notes.join(' · ') : undefined,
      })} onMouseLeave={() => setTooltip(null)}
        className="flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80">
        <span className="inline-block w-1.5 h-1.5 rotate-45 self-center" style={{ backgroundColor: meta.color }} />
        <span className="text-[#8B98A8]">{meta.short}</span>
        <span className="font-mono-tabular font-medium text-[#E6EDF3]">{fmt(val)}</span>
        <span className={`font-mono-tabular text-[11px] ${deltaClass(net)}`}>{fmtDelta(net)}</span>
      </div>
    );
  };

  const renderDerived = (key: Exclude<DerivedResourceType, 'credits'>) => {
    const meta = DERIVED_RESOURCE_META[key];
    const val = stockpile.derived[key];
    const net = economy.derivedNet[key];
    const privStock = privateStockpile?.derived[key] ?? 0;
    const privNet = economy.privateDerivedNet?.[key] ?? 0;
    const privAct = key !== 'ammo' && (privStock > 0.05 ||
      Math.abs(economy.privateDerivedProduced?.[key] ?? 0) > 0.05 ||
      Math.abs(economy.privateDerivedConsumed?.[key] ?? 0) > 0.05);
    const isAmmo = key === 'ammo';
    const inner = <>
      <span className={isAmmo ? 'text-[#E08A3C]' : 'text-[#8B98A8]'}>{meta.short}</span>
      <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{fmt(val)}</span>
      <span className={`font-mono-tabular text-[11px] ${deltaClass(net)}`}>{fmtDelta(net)}</span>
    </>;
    const handleMouseEnter = (e: React.MouseEvent<HTMLElement>) => openTip(e, {
      title: meta.name,
      summary: `Запас: ${fmtDetail(val)} · Выпуск: +${fmtDetail(economy.derivedProduced[key])} · Расход: −${fmtDetail(economy.derivedConsumed[key])} (${fmtDelta(net)}/ход)`,
      sources: economy.derivedSources[key],
      sinks: economy.derivedSinks[key],
      extraNote: privAct ? `Частный рынок: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})` : undefined,
    });

    if (isAmmo) return (
      <button key={key} type="button" onClick={() => { setTooltip(null); onOpenArtisanalAmmo?.(); }}
        onMouseEnter={handleMouseEnter} onMouseLeave={() => setTooltip(null)}
        className="flex items-baseline gap-1.5 whitespace-nowrap cursor-pointer rounded px-2 py-1 border border-[#E08A3C]/45 bg-[#182028] hover:border-[#E08A3C] hover:bg-[#1E2732]">
        {inner}
      </button>
    );
    return <div key={key} onMouseEnter={handleMouseEnter} onMouseLeave={() => setTooltip(null)}
      className="flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80">{inner}</div>;
  };

  const renderEnergy = () => {
    const tariffNote =
      Math.abs(economy.privateEnergyTariffTotal) > 0.05
        ? `Энерготариф (гос → частн.): ${fmtDelta(economy.privateEnergyTariffTotal)} Кр`
        : undefined;
    const autoNote = `Автозакупка частн. энергии: ${economy.autoProcureEnergy ? 'ВКЛ' : 'ВЫКЛ'}`;
    const sectorSub = `Гос: ${economy.pubEnergyProduced}/${economy.pubEnergyRequired} (${Math.round(economy.pubEnergyRatio * 100)}%) · Частн: ${economy.privEnergyProduced}/${economy.privEnergyRequired} (${Math.round(economy.privEnergyRatio * 100)}%)`;
    return (
      <div onMouseEnter={(e) => openTip(e, {
        title: 'Энергосеть',
        subtitle: sectorSub,
        summary: `Всего: ${fmtDetail(economy.energyProduced)} / ${fmtDetail(economy.energyRequired)} · КПД гос: ${Math.round(economy.pubEnergyRatio * 100)}%`,
        sources: economy.energySources,
        sinks: economy.energySinks,
        extraNote: [autoNote, tariffNote].filter(Boolean).join(' · '),
      })} onMouseLeave={() => setTooltip(null)}
        className="flex items-baseline justify-center gap-1.5 whitespace-nowrap cursor-help rounded px-2 py-1 bg-[#182028] hover:bg-[#1E2732]">
        <span className="text-[#8B98A8]">Энергия</span>
        <span className={`font-mono-tabular font-semibold ${energyDelta >= 0 && economy.pubEnergyRatio >= 1 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
          {economy.energyProduced}/{economy.energyRequired}
        </span>
      </div>
    );
  };

  const logiTariffNote =
    Math.abs(economy.privateLogisticsTariffTotal) > 0.05
      ? `Лог. тариф (гос → частн.): ${fmtDelta(economy.privateLogisticsTariffTotal)} Кр`
      : undefined;
  const logiAutoNote = `Автозакупка частн. логистики: ${economy.autoProcureLogistics ? 'ВКЛ' : 'ВЫКЛ'}`;
  const logiSectorSub = `Гос: ${economy.pubLisUsed}/${economy.pubLisGenerated} (${Math.round(economy.pubLisRatio * 100)}%) · Частн: ${economy.privLisUsed}/${economy.privLisGenerated} (${Math.round(economy.privLisRatio * 100)}%)`;

  return (
    <div className="bg-[#141A21] border-b border-[#2A3441] px-4 py-2 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs relative">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <div
          onMouseEnter={(e) => openTip(e, {
            title: 'Кредиты (казна государства)',
            subtitle: `Наличные в казне: ${fmtDetail(stockpile.derived.credits)} Кр`,
            summary: `Доходы: +${fmtDetail(economy.derivedProduced.credits)} · Расходы: −${fmtDetail(economy.derivedConsumed.credits)} (${fmtDelta(economy.derivedNet.credits)}/ход)`,
            sources: economy.derivedSources.credits,
            sinks: economy.derivedSinks.credits,
            extraNote: `Жители: ${fmtDetail(economy.citizenCreditsTotal)} Кр · Инвест-пулы: ${fmtDetail(economy.regionalPoolTotal)} Кр`,
          })}
          onMouseLeave={() => setTooltip(null)}
          className="flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          <span className="text-[#8B98A8]">Кред</span>
          <span className="font-mono-tabular font-semibold text-[#FACC15]">{fmt(stockpile.derived.credits)}</span>
          <span className={`font-mono-tabular text-[11px] ${deltaClass(economy.derivedNet.credits)}`}>{fmtDelta(economy.derivedNet.credits)}</span>
        </div>
        <div onMouseEnter={(e) => openTip(e, {
          title: 'Логистика (пропускная способность)',
          subtitle: logiSectorSub,
          summary: `Нагрузка: ${economy.lisUsed} / Мощность: ${economy.lisGenerated}${economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0 ? ` · Узких: ${economy.bottleneckHexes}, без сети: ${economy.disconnectedBuildings}` : ''}`,
          sources: economy.logisticsSources,
          sinks: economy.logisticsSinks,
          extraNote: [logiAutoNote, logiTariffNote].filter(Boolean).join(' · '),
        })} onMouseLeave={() => setTooltip(null)} className="flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80">
          <span className="text-[#8B98A8]">Логистика</span>
          <span className={`font-mono-tabular font-semibold ${economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0 || economy.pubLisRatio < 1 ? 'text-[#F59E0B]' : 'text-[#E6EDF3]'}`}>{economy.lisUsed}/{economy.lisGenerated}</span>
        </div>
        <div className="flex items-baseline gap-1.5 whitespace-nowrap" title="Точное население империи и изменение за прошлый ход">
          <span className="text-[#8B98A8]">Нас</span>
          <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{formatPop(economy.populationTotal)}</span>
          {popDelta !== 0 && <span className={`font-mono-tabular text-[11px] ${deltaClass(popDelta)}`}>{popDelta > 0 ? '+' : ''}{formatPop(popDelta)}</span>}
        </div>
        <div className="flex items-baseline gap-1.5 whitespace-nowrap" title="Средний уровень жизни населения (0–100)">
          <span className="text-[#8B98A8]">УЖ</span>
          <span className={`font-mono-tabular font-semibold ${economy.avgQol >= 65 ? 'text-[#22C55E]' : economy.avgQol >= 45 ? 'text-[#F59E0B]' : 'text-[#EF4444]'}`}>{economy.avgQol}</span>
        </div>
      </div>

      <div className="h-7 w-px bg-[#2A3441] hidden xl:block" />

      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="grid grid-cols-4 gap-x-3 gap-y-1">
          <div className="flex flex-col items-start gap-0.5">{renderRaw('iron')}{renderDerived('steel')}</div>
          <div className="flex flex-col items-start gap-0.5">{renderRaw('oil')}{renderDerived('fuel')}</div>
          <div className="flex flex-col items-start gap-0.5">{renderRaw('rare')}{renderDerived('hitech')}</div>
          <div className="flex flex-col items-start gap-0.5">{renderDerived('food')}{renderRaw('water')}</div>
        </div>
        <div className="flex flex-col items-center gap-1">
          <div className="flex items-start gap-3">
            {renderRaw('coal')}
            {renderRaw('timber')}
            {renderRaw('uranium')}
          </div>
          {renderEnergy()}
        </div>
        <div className="h-7 w-px bg-[#2A3441] hidden xl:block" />
        {renderDerived('ammo')}
      </div>

      {tooltip && (
        <div style={{ left: tooltip.left, top: tooltip.top, width: 288 }}
          className="fixed z-50 pointer-events-none bg-[#182028] border border-[#2A3441] rounded-lg shadow-2xl p-3 space-y-2 text-[11px]">
          <div>
            <div className="text-xs font-semibold text-[#E6EDF3]">{tooltip.title}</div>
            {tooltip.subtitle && <div className="text-[10.5px] text-[#8B98A8] mt-0.5 leading-snug">{tooltip.subtitle}</div>}
            <div className="font-mono-tabular text-[10.5px] text-[#CBD5E1] mt-1">{tooltip.summary}</div>
          </div>
          <div className="border-t border-[#2A3441] pt-1.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[#22C55E]">Источники</div>
            {tooltip.sources.length === 0 ? <div className="text-[#64748B]">Нет поступлений</div> : tooltip.sources.map((s, i) => (
              <div key={i} className="flex items-center justify-between gap-2"><span className="text-[#CBD5E1] truncate">{s.label}</span><span className="font-mono-tabular text-[#22C55E] shrink-0">+{fmtDetail(s.amount)}</span></div>
            ))}
          </div>
          <div className="border-t border-[#2A3441] pt-1.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-[#F87171]">Расход</div>
            {tooltip.sinks.length === 0 ? <div className="text-[#64748B]">Нет расхода</div> : tooltip.sinks.map((s, i) => (
              <div key={i} className="flex items-center justify-between gap-2"><span className="text-[#CBD5E1] truncate">{s.label}</span><span className="font-mono-tabular text-[#F87171] shrink-0">−{fmtDetail(s.amount)}</span></div>
            ))}
          </div>
          {tooltip.extraNote && <div className="border-t border-[#2A3441] pt-1.5 text-[10.5px] text-[#F59E0B]">{tooltip.extraNote}</div>}
        </div>
      )}
    </div>
  );
};
