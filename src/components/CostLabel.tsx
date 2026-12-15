import React from 'react';
import { DERIVED_RESOURCE_META, RAW_RESOURCE_META } from '../game/constants';
import type { ResourceFlowToken } from '../game/economy';
import type {
  DerivedResourceType,
  FactionStockpile,
  RawResourceType,
  ResourceCost,
} from '../game/types';

interface CostLabelProps {
  cost: ResourceCost;
  stockpile: FactionStockpile;
  compact?: boolean;
}

export const CostLabel: React.FC<CostLabelProps> = ({ cost, stockpile, compact = false }) => {
  const parts: { label: string; ok: boolean; have: number; need: number }[] = [];

  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (!v) continue;
      const key = k as RawResourceType;
      parts.push({
        label: `−${v} ${RAW_RESOURCE_META[key].short}`,
        ok: stockpile.raw[key] >= v,
        have: stockpile.raw[key],
        need: v,
      });
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (!v) continue;
      const key = k as DerivedResourceType;
      parts.push({
        label: `−${v} ${DERIVED_RESOURCE_META[key].short}`,
        ok: stockpile.derived[key] >= v,
        have: stockpile.derived[key],
        need: v,
      });
    }
  }

  return (
    <span
      className={`font-mono-tabular ${
        compact ? 'text-[10.5px] gap-x-1.5' : 'text-[11px] gap-x-2'
      } inline-flex items-center whitespace-nowrap`}
    >
      {parts.map((p, idx) => (
        <span
          key={idx}
          title={p.ok ? undefined : `Недостаточно: есть ${Math.floor(p.have)}, нужно ${p.need}`}
          className={
            p.ok
              ? 'text-[#F87171]'
              : 'text-[#EF4444] font-semibold underline decoration-[#EF4444] underline-offset-2'
          }
        >
          {p.label}
        </span>
      ))}
    </span>
  );
};

interface FlowLabelProps {
  flows: ResourceFlowToken[];
  compact?: boolean;
}

export const FlowLabel: React.FC<FlowLabelProps> = ({ flows, compact = false }) => {
  if (flows.length === 0) {
    return <span className="font-mono-tabular text-[11px] text-[#64748B] whitespace-nowrap">—</span>;
  }

  return (
    <span
      className={`font-mono-tabular ${
        compact ? 'text-[10.5px] gap-x-1.5 gap-y-0.5' : 'text-[11px] gap-x-2 gap-y-0.5'
      } inline-flex flex-wrap items-center`}
    >
      {flows.map((f, idx) => (
        <span
          key={idx}
          className={f.direction === 'in' ? 'text-[#22C55E] font-medium' : 'text-[#F87171]'}
        >
          {f.label}
        </span>
      ))}
    </span>
  );
};

interface RefundLabelProps {
  cost: ResourceCost;
  compact?: boolean;
}

export const RefundLabel: React.FC<RefundLabelProps> = ({ cost, compact = false }) => {
  const parts: string[] = [];

  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (!v) continue;
      parts.push(`+${v} ${RAW_RESOURCE_META[k as RawResourceType].short}`);
    }
  }
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (!v) continue;
      parts.push(`+${v} ${DERIVED_RESOURCE_META[k as DerivedResourceType].short}`);
    }
  }

  if (parts.length === 0) {
    return <span className="font-mono-tabular text-[10.5px] text-[#64748B]">—</span>;
  }

  return (
    <span
      className={`font-mono-tabular ${
        compact ? 'text-[10.5px] gap-x-1.5' : 'text-[11px] gap-x-2'
      } inline-flex flex-wrap items-center text-[#22C55E]`}
    >
      {parts.map((label, idx) => (
        <span key={idx}>{label}</span>
      ))}
    </span>
  );
};

