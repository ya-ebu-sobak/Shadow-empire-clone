import React from 'react';
import type { CityMarketResourceStats, MarketPricePressure } from '../game/types';

interface PriceSparklineProps {
  history: number[];
  basePrice: number;
  width?: number;
  height?: number;
  className?: string;
}

export function getMarketPressureInfo(pressure: MarketPricePressure): {
  label: string;
  colorClass: string;
} {
  switch (pressure) {
    case 'deficit':
      return { label: 'Дефицит', colorClass: 'text-[#EF4444]' };
    case 'surplus':
      return { label: 'Избыток', colorClass: 'text-[#22C55E]' };
    default:
      return { label: 'Баланс', colorClass: 'text-[#8B98A8]' };
  }
}

export function getPriceDeltaInfo(price: number, prevPrice: number): {
  delta: number;
  pct: number;
  arrow: string;
  colorClass: string;
  text: string;
} {
  const delta = Number((price - prevPrice).toFixed(2));
  const pct = prevPrice > 0 ? ((price - prevPrice) / prevPrice) * 100 : 0;
  if (Math.abs(delta) < 0.01) {
    return {
      delta: 0,
      pct: 0,
      arrow: '—',
      colorClass: 'text-[#64748B]',
      text: '0.00',
    };
  }
  if (delta > 0) {
    return {
      delta,
      pct,
      arrow: '▲',
      colorClass: 'text-[#EF4444]',
      text: `▲+${delta.toFixed(2)}`,
    };
  }
  return {
    delta,
    pct,
    arrow: '▼',
    colorClass: 'text-[#22C55E]',
    text: `▼${delta.toFixed(2)}`,
  };
}

export function formatMarketTooltip(
  name: string,
  price: number,
  basePrice: number,
  stats?: CityMarketResourceStats
): string {
  const minP = Math.max(0.01, basePrice * 0.25);
  const maxP = Math.max(minP, basePrice * 10);
  const ratioPct = basePrice > 0 ? Math.round((price / basePrice) * 100) : 100;
  const lines: string[] = [
    `${name}: ${price.toFixed(2)} Кр (${ratioPct}% от базы ${basePrice.toFixed(2)} Кр)`,
    `Диапазон: ${minP.toFixed(2)}–${maxP.toFixed(2)} Кр`,
  ];
  if (stats) {
    const pInfo = getMarketPressureInfo(stats.pressure);
    const delta = stats.price - stats.prevPrice;
    const deltaStr =
      Math.abs(delta) < 0.01 ? 'без изменений' : `${delta > 0 ? '+' : ''}${delta.toFixed(2)} Кр`;
    lines.push(`Давление: ${pInfo.label} (изм. за ход: ${deltaStr})`);
    lines.push(
      `Город: произв. ${stats.localProd.toFixed(1)} · потр. ${stats.localCons.toFixed(1)} · запас ${stats.localStock.toFixed(1)}`
    );
    lines.push(
      `Гос. сделки: +${stats.publicBought.toFixed(1)} / −${stats.publicSold.toFixed(1)} ед. (${stats.publicCredits.toFixed(1)} Кр)`
    );
    lines.push(
      `Частн. сделки: +${stats.privateBought.toFixed(1)} / −${stats.privateSold.toFixed(1)} ед. (${stats.privateCredits.toFixed(1)} Кр)`
    );
  }
  return lines.join('\n');
}

export const PriceSparkline: React.FC<PriceSparklineProps> = ({
  history,
  basePrice,
  width = 56,
  height = 18,
  className = '',
}) => {
  const pts = history.length > 0 ? history : [basePrice];
  const minVal = Math.min(basePrice, ...pts);
  const maxVal = Math.max(basePrice, ...pts);
  const rawSpan = maxVal - minVal;
  const padVal = rawSpan < 0.05 ? Math.max(0.1, basePrice * 0.15) : rawSpan * 0.15;
  const lo = minVal - padVal;
  const hi = maxVal + padVal;
  const span = Math.max(0.01, hi - lo);

  const px = 2;
  const py = 2;
  const iw = Math.max(1, width - px * 2);
  const ih = Math.max(1, height - py * 2);

  const toY = (v: number) => py + ih - ((v - lo) / span) * ih;
  const baseY = toY(basePrice);

  const coords: Array<{ x: number; y: number }> =
    pts.length === 1
      ? [
          { x: px, y: toY(pts[0]) },
          { x: px + iw, y: toY(pts[0]) },
        ]
      : pts.map((v, i) => ({
          x: px + (i / (pts.length - 1)) * iw,
          y: toY(v),
        }));

  const polyline = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1];
  const prev = pts.length > 1 ? pts[pts.length - 2] : basePrice;
  const stroke =
    last > prev + 0.005 ? '#EF4444' : last < prev - 0.005 ? '#22C55E' : '#8B98A8';
  const end = coords[coords.length - 1];

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className={`inline-block align-middle shrink-0 ${className}`}
      aria-hidden="true"
    >
      <line
        x1={px}
        y1={baseY.toFixed(1)}
        x2={px + iw}
        y2={baseY.toFixed(1)}
        stroke="#64748B"
        strokeWidth="1"
        strokeDasharray="2 2"
        strokeOpacity="0.6"
      />
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={polyline}
      />
      <circle cx={end.x.toFixed(1)} cy={end.y.toFixed(1)} r="2" fill={stroke} />
    </svg>
  );
};
