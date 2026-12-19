import React, { useCallback, useEffect, useRef, useState } from 'react';
import { DERIVED_RESOURCE_META, RAW_RESOURCE_META } from '../game/constants';
import { formatPop } from '../game/economy';
import type {
  City,
  EconomyBreakdown,
  FactionStockpile,
  RawResourceType,
  DerivedResourceType,
  ResourceFlowDetail,
  ResourceFlowSubDetail,
} from '../game/types';

interface ResourceStripProps {
  stockpile: FactionStockpile;
  privateStockpile?: FactionStockpile;
  economy: EconomyBreakdown;
  cities: City[];
  onOpenArtisanalAmmo?: () => void;
}

interface TooltipRowData extends ResourceFlowDetail {
  valuePrefix?: '+' | '−' | '';
  valueText?: string;
  tone?: 'pos' | 'neg' | 'neutral' | 'warn';
}

interface TooltipSectionData {
  title: string;
  titleColorClass: string;
  emptyText?: string;
  rows: TooltipRowData[];
}

interface HoverTooltip {
  key: string;
  title: string;
  subtitle?: string;
  summary: string;
  sections: TooltipSectionData[];
  extraNote?: string;
  unitSuffix?: string;
  left: number;
  top: number;
  width: number;
  tabW: number;
  tabH: number;
}

interface ActiveSubTooltip {
  rowKey: string;
  title: string;
  valueText: string;
  valueColorClass: string;
  subTitle?: string;
  subDetails: ResourceFlowSubDetail[];
  note?: string;
  unitSuffix?: string;
  left: number;
  top: number;
}

const STICKY_DELAY_MS = 500;
const CLOSE_GRACE_MS = 220;

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toString() : n.toFixed(0));
const fmtDetail = (n: number) => {
  const rounded = Number(n.toFixed(1));
  return Number.isInteger(rounded) ? rounded.toString() : rounded.toFixed(1);
};
const fmtDelta = (n: number) => {
  const rounded = Number(n.toFixed(1));
  return `${rounded >= 0 ? '+' : ''}${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}`;
};

function hasRowDetails(row: TooltipRowData): boolean {
  return Boolean((row.subDetails && row.subDetails.length > 0) || row.note);
}

function getToneClass(tone: 'pos' | 'neg' | 'neutral' | 'warn' | undefined): string {
  if (tone === 'pos') return 'text-[#22C55E]';
  if (tone === 'neg') return 'text-[#F87171]';
  if (tone === 'warn') return 'text-[#F59E0B]';
  return 'text-[#CBD5E1]';
}

export const ResourceStrip: React.FC<ResourceStripProps> = ({
  stockpile,
  privateStockpile,
  economy,
  cities,
  onOpenArtisanalAmmo,
}) => {
  const [tooltip, setTooltip] = useState<HoverTooltip | null>(null);
  const [isSticky, setIsSticky] = useState(false);
  const [activeSub, setActiveSub] = useState<ActiveSubTooltip | null>(null);

  const stickyTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const isStickyRef = useRef(false);
  const activeKeyRef = useRef<string | null>(null);
  const pointerInTooltipRef = useRef(false);
  const tooltipElRef = useRef<HTMLDivElement | null>(null);

  isStickyRef.current = isSticky;
  activeKeyRef.current = tooltip?.key ?? null;

  const clearStickyTimer = useCallback(() => {
    if (stickyTimerRef.current !== null) {
      window.clearTimeout(stickyTimerRef.current);
      stickyTimerRef.current = null;
    }
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeAll = useCallback(() => {
    clearStickyTimer();
    clearCloseTimer();
    pointerInTooltipRef.current = false;
    setIsSticky(false);
    setActiveSub(null);
    setTooltip(null);
  }, [clearCloseTimer, clearStickyTimer]);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      if (!pointerInTooltipRef.current) {
        closeAll();
      }
    }, CLOSE_GRACE_MS);
  }, [clearCloseTimer, closeAll]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAll();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      clearStickyTimer();
      clearCloseTimer();
    };
  }, [clearCloseTimer, clearStickyTimer, closeAll]);

  const openTip = (
    e: React.MouseEvent<HTMLElement>,
    data: Omit<HoverTooltip, 'left' | 'top' | 'tabW' | 'tabH' | 'width'> & { width?: number }
  ) => {
    clearCloseTimer();
    const rect = e.currentTarget.getBoundingClientRect();
    const tipW = data.width ?? 316;
    const left = Math.min(Math.max(10, rect.left), window.innerWidth - tipW - 10);
    const sameKey = activeKeyRef.current === data.key;

    if (!sameKey) {
      clearStickyTimer();
      setIsSticky(false);
      setActiveSub(null);
      stickyTimerRef.current = window.setTimeout(() => {
        stickyTimerRef.current = null;
        setIsSticky(true);
      }, STICKY_DELAY_MS);
    }

    setTooltip({
      ...data,
      width: tipW,
      left,
      top: rect.bottom + 8,
      tabW: Math.ceil(rect.width),
      tabH: Math.ceil(rect.height),
    });
  };

  const handleTabLeave = (key: string) => {
    if (activeKeyRef.current !== key) return;
    if (isStickyRef.current) {
      scheduleClose();
    } else {
      closeAll();
    }
  };

  const handleTooltipEnter = () => {
    if (!isStickyRef.current) return;
    pointerInTooltipRef.current = true;
    clearCloseTimer();
  };

  const handleTooltipLeave = () => {
    pointerInTooltipRef.current = false;
    scheduleClose();
  };

  const handleRowEnter = (
    e: React.MouseEvent<HTMLElement>,
    rowKey: string,
    row: TooltipRowData,
    valueText: string,
    valueColorClass: string,
    unitSuffix?: string
  ) => {
    if (!isStickyRef.current || !hasRowDetails(row)) {
      setActiveSub(null);
      return;
    }
    const rowRect = e.currentTarget.getBoundingClientRect();
    const tipRect = tooltipElRef.current?.getBoundingClientRect();
    const subW = 292;
    const anchorRight = tipRect ? tipRect.right : rowRect.right;
    const anchorLeft = tipRect ? tipRect.left : rowRect.left;
    const fitsRight = anchorRight + 8 + subW <= window.innerWidth - 10;
    const left = fitsRight
      ? anchorRight + 8
      : Math.max(10, anchorLeft - subW - 8);
    const estH = Math.min(360, 88 + (row.subDetails?.length ?? 0) * 34 + (row.note ? 36 : 0));
    const top = Math.min(Math.max(10, rowRect.top - 10), window.innerHeight - estH - 10);

    setActiveSub({
      rowKey,
      title: row.label,
      valueText,
      valueColorClass,
      subTitle: row.subTitle,
      subDetails: row.subDetails ?? [],
      note: row.note,
      unitSuffix,
      left,
      top,
    });
  };

  const renderRing = (key: string) => {
    if (!tooltip || tooltip.key !== key) return null;
    const w = tooltip.tabW + 4;
    const h = tooltip.tabH + 4;
    return (
      <svg
        key={isSticky ? `${key}-ready` : `${key}-charge`}
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        className="pointer-events-none absolute -top-[2px] -left-[2px] overflow-visible"
        aria-hidden="true"
      >
        <rect
          x="1"
          y="1"
          width={w - 2}
          height={h - 2}
          rx="5"
          fill="none"
          pathLength={1}
          strokeDasharray="1"
          className={`sticky-ring-rect ${isSticky ? 'sticky-ring-ready' : 'sticky-ring-charging'}`}
        />
      </svg>
    );
  };

  const flowSections = (sources: ResourceFlowDetail[], sinks: ResourceFlowDetail[]): TooltipSectionData[] => [
    {
      title: 'Источники',
      titleColorClass: 'text-[#22C55E]',
      emptyText: 'Нет поступлений',
      rows: sources.map((s) => ({ ...s, valuePrefix: '+', tone: 'pos' as const })),
    },
    {
      title: 'Расход',
      titleColorClass: 'text-[#F87171]',
      emptyText: 'Нет расхода',
      rows: sinks.map((s) => ({ ...s, valuePrefix: '−', tone: 'neg' as const })),
    },
  ];

  const energyDelta = economy.energyProduced - economy.energyRequired;
  const totalBirths = economy.regions.reduce((s, r) => s + r.birthsEst, 0);
  const totalDeaths = economy.regions.reduce((s, r) => s + r.deathsEst, 0);
  const popDelta =
    economy.regions.length > 0
      ? totalBirths - totalDeaths
      : cities.reduce((s, c) => s + c.demographics.netChange, 0);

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
    const tipKey = `raw:${key}`;

    return (
      <div
        key={key}
        onMouseEnter={(e) =>
          openTip(e, {
            key: tipKey,
            title: `${meta.name} (${meta.symbol})`,
            subtitle: meta.role,
            summary: `Запас: ${fmtDetail(val)} · Добыто: +${fmtDetail(economy.rawProduced[key])} · Расход: −${fmtDetail(economy.rawConsumed[key])} (${fmtDelta(net)}/ход)`,
            sections: flowSections(economy.rawSources[key], economy.rawSinks[key]),
            extraNote: notes.length ? notes.join(' · ') : undefined,
          })
        }
        onMouseLeave={() => handleTabLeave(tipKey)}
        className="relative flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
      >
        {renderRing(tipKey)}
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
    const tipKey = `der:${key}`;
    const inner = (
      <>
        {renderRing(tipKey)}
        <span className={isAmmo ? 'text-[#E08A3C]' : 'text-[#8B98A8]'}>{meta.short}</span>
        <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{fmt(val)}</span>
        <span className={`font-mono-tabular text-[11px] ${deltaClass(net)}`}>{fmtDelta(net)}</span>
      </>
    );
    const handleMouseEnter = (e: React.MouseEvent<HTMLElement>) =>
      openTip(e, {
        key: tipKey,
        title: meta.name,
        summary: `Запас: ${fmtDetail(val)} · Выпуск: +${fmtDetail(economy.derivedProduced[key])} · Расход: −${fmtDetail(economy.derivedConsumed[key])} (${fmtDelta(net)}/ход)`,
        sections: flowSections(economy.derivedSources[key], economy.derivedSinks[key]),
        extraNote: privAct ? `Частный рынок: запас ${fmtDetail(privStock)} (баланс/ход: ${fmtDelta(privNet)})` : undefined,
      });

    if (isAmmo) {
      return (
        <button
          key={key}
          type="button"
          onClick={() => {
            closeAll();
            onOpenArtisanalAmmo?.();
          }}
          onMouseEnter={handleMouseEnter}
          onMouseLeave={() => handleTabLeave(tipKey)}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-pointer rounded px-2 py-1 border border-[#E08A3C]/45 bg-[#182028] hover:border-[#E08A3C] hover:bg-[#1E2732]"
        >
          {inner}
        </button>
      );
    }
    return (
      <div
        key={key}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={() => handleTabLeave(tipKey)}
        className="relative flex items-baseline gap-1 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
      >
        {inner}
      </div>
    );
  };

  const renderEnergy = () => {
    const tariffNote =
      Math.abs(economy.privateEnergyTariffTotal) > 0.05
        ? `Энерготариф (гос → частн.): ${fmtDelta(economy.privateEnergyTariffTotal)} Кр`
        : undefined;
    const autoNote = `Автозакупка частн. энергии: ${economy.autoProcureEnergy ? 'ВКЛ' : 'ВЫКЛ'}`;
    const sectorSub = `Гос: ${economy.pubEnergyProduced}/${economy.pubEnergyRequired} (${Math.round(economy.pubEnergyRatio * 100)}%) · Частн: ${economy.privEnergyProduced}/${economy.privEnergyRequired} (${Math.round(economy.privEnergyRatio * 100)}%)`;
    const tipKey = 'energy';
    return (
      <div
        onMouseEnter={(e) =>
          openTip(e, {
            key: tipKey,
            title: 'Энергосеть',
            subtitle: sectorSub,
            summary: `Всего: ${fmtDetail(economy.energyProduced)} / ${fmtDetail(economy.energyRequired)} · КПД гос: ${Math.round(economy.pubEnergyRatio * 100)}%`,
            sections: flowSections(economy.energySources, economy.energySinks),
            extraNote: [autoNote, tariffNote].filter(Boolean).join(' · '),
          })
        }
        onMouseLeave={() => handleTabLeave(tipKey)}
        className="relative flex items-baseline justify-center gap-1.5 whitespace-nowrap cursor-help rounded px-2 py-1 bg-[#182028] hover:bg-[#1E2732]"
      >
        {renderRing(tipKey)}
        <span className="text-[#8B98A8]">Энергия</span>
        <span className={`font-mono-tabular font-semibold ${energyDelta >= 0 && economy.pubEnergyRatio >= 1 ? 'text-[#22C55E]' : 'text-[#EF4444]'}`}>
          {economy.energyProduced}/{economy.energyRequired}
        </span>
      </div>
    );
  };

  const buildPopulationTooltip = (): Omit<HoverTooltip, 'left' | 'top' | 'tabW' | 'tabH' | 'width'> => {
    const cityRows: TooltipRowData[] = [...economy.regions]
      .sort((a, b) => b.pop - a.pop)
      .map((r) => {
        const net = r.birthsEst - r.deathsEst;
        const starvation = r.starvationDeathsEst ?? 0;
        const baseDeaths = Math.max(0, r.deathsEst - r.overcrowdingDeathsEst - starvation);
        const subDetails: ResourceFlowSubDetail[] = [
          {
            label: 'Рождаемость',
            valueText: `+${formatPop(r.birthsEst)}`,
            tone: 'pos',
          },
          {
            label: 'Базовая смертность',
            valueText: `−${formatPop(baseDeaths)}`,
            tone: 'neg',
          },
        ];
        if (r.overcrowdingDeathsEst > 0) {
          subDetails.push({
            label: 'Перенаселение',
            valueText: `−${formatPop(r.overcrowdingDeathsEst)}`,
            tone: 'neg',
          });
        }
        if (starvation > 0) {
          subDetails.push({
            label: 'Голод / дефицит воды',
            valueText: `−${formatPop(starvation)}`,
            tone: 'neg',
          });
        }
        subDetails.push({
          label: 'Итого рост',
          valueText: `${net >= 0 ? '+' : ''}${formatPop(net)}`,
          tone: net > 0 ? 'pos' : net < 0 ? 'neg' : 'neutral',
        });
        return {
          label: r.cityName,
          amount: Math.abs(net),
          valueText: `+${formatPop(r.birthsEst)} / −${formatPop(r.deathsEst)} → ${net >= 0 ? '+' : ''}${formatPop(net)}`,
          tone: net > 0 ? 'pos' : net < 0 ? 'neg' : 'neutral',
          subTitle: `Демография: ${r.cityName}`,
          subDetails,
          note: `Жители: ${formatPop(r.pop)} / жильё ${formatPop(r.housingCap)} · УЖ: ${r.qol} · Здор.: ${r.health}`,
        };
      });

    const birthByCity: ResourceFlowSubDetail[] = [...economy.regions]
      .sort((a, b) => b.birthsEst - a.birthsEst)
      .map((r) => ({
        label: r.cityName,
        valueText: `+${formatPop(r.birthsEst)}`,
        detail: `${formatPop(r.pop)} жит. · УЖ ${r.qol}`,
        tone: 'pos',
      }));

    const deathByCity: ResourceFlowSubDetail[] = [...economy.regions]
      .sort((a, b) => b.deathsEst - a.deathsEst)
      .map((r) => {
        const starv = r.starvationDeathsEst ?? 0;
        const causes: string[] = [];
        if (r.overcrowdingDeathsEst > 0) causes.push(`теснота −${formatPop(r.overcrowdingDeathsEst)}`);
        if (starv > 0) causes.push(`голод/вода −${formatPop(starv)}`);
        return {
          label: r.cityName,
          valueText: `−${formatPop(r.deathsEst)}`,
          detail: causes.length > 0 ? causes.join(', ') : `здор. ${r.health}`,
          tone: 'neg',
        };
      });

    return {
      key: 'pop',
      title: 'Население империи',
      subtitle: `Всего: ${formatPop(economy.populationTotal)} / жильё: ${formatPop(economy.housingCapTotal)}`,
      summary: `Рожд.: +${formatPop(totalBirths)} · Смерт.: −${formatPop(totalDeaths)} · Итог: ${popDelta >= 0 ? '+' : ''}${formatPop(popDelta)}/ход`,
      sections: [
        {
          title: 'По городам',
          titleColorClass: 'text-[#38BDF8]',
          emptyText: 'Нет городов под управлением',
          rows: cityRows,
        },
        {
          title: 'Суммарно за ход',
          titleColorClass: 'text-[#94A3B8]',
          rows: [
            {
              label: 'Рождаемость',
              amount: totalBirths,
              valueText: `+${formatPop(totalBirths)}`,
              tone: 'pos',
              subTitle: 'По городам',
              subDetails: birthByCity,
            },
            {
              label: 'Смертность',
              amount: totalDeaths,
              valueText: `−${formatPop(totalDeaths)}`,
              tone: 'neg',
              subTitle: 'По городам',
              subDetails: deathByCity,
            },
          ],
        },
      ],
    };
  };

  const buildQolTooltip = (): Omit<HoverTooltip, 'left' | 'top' | 'tabW' | 'tabH' | 'width'> => {
    const rows: TooltipRowData[] = [...economy.regions]
      .sort((a, b) => b.pop - a.pop)
      .map((r) => {
        const qb = r.qolBreakdown;
        const subDetails: ResourceFlowSubDetail[] = [
          { label: 'Еда', valueText: `${qb.foodScore}/7`, tone: qb.foodScore >= 5 ? 'pos' : 'warn' },
          { label: 'Вода', valueText: `${qb.waterScore}/6`, tone: qb.waterScore >= 4 ? 'pos' : 'warn' },
          { label: 'Жильё', valueText: `${qb.housingScore}/7`, tone: qb.housingScore >= 5 ? 'pos' : 'warn' },
          { label: 'Быт и тепло', valueText: `${qb.supplyScore}/8`, tone: qb.supplyScore >= 5 ? 'pos' : 'warn' },
          { label: 'Здоровье', valueText: `${qb.healthScore}/24`, tone: qb.healthScore >= 14 ? 'pos' : 'neutral' },
          { label: 'Безопасность', valueText: `${qb.safetyScore}/24`, tone: qb.safetyScore >= 14 ? 'pos' : 'neutral' },
          { label: 'Досуг', valueText: `${qb.entertainmentScore}/24`, tone: qb.entertainmentScore >= 12 ? 'pos' : 'neutral' },
        ];
        if (qb.squalorPenalty > 0) {
          subDetails.push({ label: 'Штраф за грязь', valueText: `−${qb.squalorPenalty}`, tone: 'neg' });
        }
        return {
          label: r.cityName,
          amount: r.qol,
          valueText: `${r.qol}/100`,
          tone: r.qol >= 65 ? 'pos' : r.qol >= 45 ? 'warn' : 'neg',
          subTitle: `Компоненты УЖ: ${r.cityName}`,
          subDetails,
        };
      });
    return {
      key: 'qol',
      title: 'Уровень жизни (УЖ)',
      summary: `Средневзвешенный по населению: ${economy.avgQol} / 100`,
      sections: [
        {
          title: 'По городам',
          titleColorClass: 'text-[#38BDF8]',
          emptyText: 'Нет городов под управлением',
          rows,
        },
      ],
    };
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
          onMouseEnter={(e) =>
            openTip(e, {
              key: 'credits',
              title: 'Кредиты (казна государства)',
              subtitle: `Наличные в казне: ${fmtDetail(stockpile.derived.credits)} Кр`,
              summary: `Доходы: +${fmtDetail(economy.derivedProduced.credits)} · Расходы: −${fmtDetail(economy.derivedConsumed.credits)} (${fmtDelta(economy.derivedNet.credits)}/ход)`,
              sections: flowSections(economy.derivedSources.credits, economy.derivedSinks.credits),
              unitSuffix: ' Кр',
              extraNote: `Жители: ${fmtDetail(economy.citizenCreditsTotal)} Кр · Инвест-пулы: ${fmtDetail(economy.regionalPoolTotal)} Кр`,
              width: 332,
            })
          }
          onMouseLeave={() => handleTabLeave('credits')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('credits')}
          <span className="text-[#8B98A8]">Кред</span>
          <span className="font-mono-tabular font-semibold text-[#FACC15]">{fmt(stockpile.derived.credits)}</span>
          <span className={`font-mono-tabular text-[11px] ${deltaClass(economy.derivedNet.credits)}`}>{fmtDelta(economy.derivedNet.credits)}</span>
        </div>

        <div
          onMouseEnter={(e) =>
            openTip(e, {
              key: 'logistics',
              title: 'Логистика (пропускная способность)',
              subtitle: logiSectorSub,
              summary: `Нагрузка: ${economy.lisUsed} / Мощность: ${economy.lisGenerated}${economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0 ? ` · Узких: ${economy.bottleneckHexes}, без сети: ${economy.disconnectedBuildings}` : ''}`,
              sections: flowSections(economy.logisticsSources, economy.logisticsSinks),
              extraNote: [logiAutoNote, logiTariffNote].filter(Boolean).join(' · '),
            })
          }
          onMouseLeave={() => handleTabLeave('logistics')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('logistics')}
          <span className="text-[#8B98A8]">Логистика</span>
          <span className={`font-mono-tabular font-semibold ${economy.bottleneckHexes > 0 || economy.disconnectedBuildings > 0 || economy.pubLisRatio < 1 ? 'text-[#F59E0B]' : 'text-[#E6EDF3]'}`}>
            {economy.lisUsed}/{economy.lisGenerated}
          </span>
        </div>

        <div
          onMouseEnter={(e) => openTip(e, { ...buildPopulationTooltip(), width: 348 })}
          onMouseLeave={() => handleTabLeave('pop')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('pop')}
          <span className="text-[#8B98A8]">Нас</span>
          <span className="font-mono-tabular font-semibold text-[#E6EDF3]">{formatPop(economy.populationTotal)}</span>
          {popDelta !== 0 && (
            <span className={`font-mono-tabular text-[11px] ${deltaClass(popDelta)}`}>
              {popDelta > 0 ? '+' : ''}{formatPop(popDelta)}
            </span>
          )}
        </div>

        <div
          onMouseEnter={(e) => openTip(e, { ...buildQolTooltip(), width: 296 })}
          onMouseLeave={() => handleTabLeave('qol')}
          className="relative flex items-baseline gap-1.5 whitespace-nowrap cursor-help rounded px-1 py-0.5 hover:bg-[#1E2732]/80"
        >
          {renderRing('qol')}
          <span className="text-[#8B98A8]">УЖ</span>
          <span className={`font-mono-tabular font-semibold ${economy.avgQol >= 65 ? 'text-[#22C55E]' : economy.avgQol >= 45 ? 'text-[#F59E0B]' : 'text-[#EF4444]'}`}>
            {economy.avgQol}
          </span>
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
        <div
          ref={tooltipElRef}
          onMouseEnter={handleTooltipEnter}
          onMouseLeave={handleTooltipLeave}
          style={{ left: tooltip.left, top: tooltip.top, width: tooltip.width }}
          className={`fixed z-50 bg-[#182028] rounded-lg shadow-2xl p-3 space-y-2 text-[11px] max-h-[76vh] overflow-y-auto transition-colors duration-150 ${
            isSticky
              ? 'pointer-events-auto border border-[#46566A]'
              : 'pointer-events-none border border-[#2A3441]'
          }`}
        >
          <div>
            <div className="text-xs font-semibold text-[#E6EDF3]">{tooltip.title}</div>
            {tooltip.subtitle && <div className="text-[10.5px] text-[#8B98A8] mt-0.5 leading-snug">{tooltip.subtitle}</div>}
            <div className="font-mono-tabular text-[10.5px] text-[#CBD5E1] mt-1">{tooltip.summary}</div>
          </div>

          {tooltip.sections.map((section, si) => (
            <div key={si} className="border-t border-[#2A3441] pt-1.5 space-y-0.5">
              <div className={`text-[10px] font-semibold uppercase tracking-wide mb-1 ${section.titleColorClass}`}>
                {section.title}
              </div>
              {section.rows.length === 0 ? (
                <div className="text-[#64748B]">{section.emptyText ?? 'Нет данных'}</div>
              ) : (
                section.rows.map((row, ri) => {
                  const rowKey = `${tooltip.key}:${si}:${ri}`;
                  const interactive = hasRowDetails(row);
                  const valText = row.valueText ?? `${row.valuePrefix ?? ''}${fmtDetail(row.amount)}`;
                  const valColor = getToneClass(row.tone);
                  const isFocused = activeSub?.rowKey === rowKey;
                  return (
                    <div
                      key={rowKey}
                      onMouseEnter={(e) =>
                        handleRowEnter(e, rowKey, row, valText, valColor, tooltip.unitSuffix)
                      }
                      className={`flex items-center justify-between gap-2 rounded px-1.5 py-0.5 -mx-1.5 transition-colors ${
                        isSticky && interactive ? 'cursor-default hover:bg-[#232E3C]' : ''
                      } ${isFocused ? 'bg-[#232E3C]' : ''}`}
                    >
                      <span className="text-[#CBD5E1] truncate min-w-0 flex items-center gap-1">
                        <span className="truncate">{row.label}</span>
                        {interactive && (
                          <span className={`text-[10px] shrink-0 ${isFocused ? 'text-[#E6EDF3]' : 'text-[#64748B]'}`}>
                            ›
                          </span>
                        )}
                      </span>
                      <span className={`font-mono-tabular shrink-0 text-[10.5px] ${valColor}`}>
                        {valText}
                      </span>
                    </div>
                  );
                })
              )}
            </div>
          ))}

          {tooltip.extraNote && (
            <div className="border-t border-[#2A3441] pt-1.5 text-[10.5px] text-[#F59E0B]">
              {tooltip.extraNote}
            </div>
          )}
        </div>
      )}

      {tooltip && isSticky && activeSub && (
        <div
          onMouseEnter={handleTooltipEnter}
          onMouseLeave={handleTooltipLeave}
          style={{ left: activeSub.left, top: activeSub.top, width: 292 }}
          className="fixed z-[60] pointer-events-auto bg-[#141A21] border border-[#46566A] rounded-lg shadow-2xl p-2.5 space-y-1.5 text-[11px] max-h-[70vh] overflow-y-auto"
        >
          <div className="flex items-start justify-between gap-2 border-b border-[#2A3441] pb-1.5">
            <div className="min-w-0">
              <div className="text-[11.5px] font-semibold text-[#E6EDF3] leading-snug">
                {activeSub.title}
              </div>
              {activeSub.subTitle && (
                <div className="text-[10px] text-[#8B98A8] mt-0.5">{activeSub.subTitle}</div>
              )}
            </div>
            <span className={`font-mono-tabular text-[11px] font-semibold shrink-0 ${activeSub.valueColorClass}`}>
              {activeSub.valueText}
            </span>
          </div>

          {activeSub.subDetails.length > 0 && (
            <div className="space-y-1">
              {activeSub.subDetails.map((sd, i) => {
                const sdColor = getToneClass(sd.tone);
                const sdText =
                  sd.valueText ??
                  (sd.amount !== undefined
                    ? `${sd.tone === 'pos' ? '+' : sd.tone === 'neg' ? '−' : ''}${fmtDetail(sd.amount)}${activeSub.unitSuffix ?? ''}`
                    : '');
                return (
                  <div key={i} className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[#CBD5E1] leading-snug break-words">{sd.label}</div>
                      {sd.detail && (
                        <div className="text-[10px] font-mono-tabular text-[#8B98A8] leading-tight">
                          {sd.detail}
                        </div>
                      )}
                    </div>
                    {sdText && (
                      <span className={`font-mono-tabular text-[10.5px] shrink-0 ${sdColor}`}>
                        {sdText}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {activeSub.note && (
            <div className="border-t border-[#2A3441] pt-1.5 text-[10px] text-[#94A3B8] leading-snug">
              {activeSub.note}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
