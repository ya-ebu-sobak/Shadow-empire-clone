import React, { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Hammer, X } from 'lucide-react';
import {
  ARTISANAL_AMMO_CREDITS_PER_10,
  ARTISANAL_AMMO_STEEL_PER_UNIT,
  ARTISANAL_AMMO_STEP,
} from '../game/constants';
import {
  getPrivateStockpile,
  isAutoProcureEnabled,
  resolveCostWithProcurement,
} from '../game/economy';
import type { GameAction, GameState, ResourceCost } from '../game/types';

interface ArtisanalAmmoModalProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  viewerFaction: number;
  canAct: boolean;
  onDispatch: (action: GameAction) => void;
}

export const ArtisanalAmmoModal: React.FC<ArtisanalAmmoModalProps> = ({
  open,
  onClose,
  state,
  viewerFaction,
  canAct,
  onDispatch,
}) => {
  const [amount, setAmount] = useState<number>(ARTISANAL_AMMO_STEP);

  const stockpile = state.stockpiles[viewerFaction];
  const privStock = getPrivateStockpile(state, viewerFaction);
  const autoProcure = isAutoProcureEnabled(state, viewerFaction);

  const targetCity = useMemo(() => {
    const owned = state.cities
      .filter((c) => c.owner === viewerFaction)
      .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop);
    return owned[0] ?? null;
  }, [state.cities, viewerFaction]);

  const maxAffordable = useMemo(() => {
    if (!stockpile || !targetCity) return 0;
    const maxPossibleSteel =
      stockpile.derived.steel + (autoProcure ? privStock.derived.steel : 0);
    const theoreticalMax = Math.floor(
      maxPossibleSteel / (ARTISANAL_AMMO_STEEL_PER_UNIT * ARTISANAL_AMMO_STEP)
    ) * ARTISANAL_AMMO_STEP;
    let best = 0;
    for (
      let candidate = ARTISANAL_AMMO_STEP;
      candidate <= Math.max(ARTISANAL_AMMO_STEP, theoreticalMax);
      candidate += ARTISANAL_AMMO_STEP
    ) {
      const cost: ResourceCost = {
        derived: {
          steel: candidate * ARTISANAL_AMMO_STEEL_PER_UNIT,
          credits: (candidate / ARTISANAL_AMMO_STEP) * ARTISANAL_AMMO_CREDITS_PER_10,
        },
      };
      const check = resolveCostWithProcurement(stockpile, privStock, cost, autoProcure, targetCity);
      if (!check.affordable) break;
      best = candidate;
    }
    return best;
  }, [stockpile, privStock, autoProcure, targetCity]);

  const sliderMax = Math.max(ARTISANAL_AMMO_STEP, maxAffordable);

  useEffect(() => {
    if (!open) return;
    setAmount((prev) => {
      const clamped = Math.min(sliderMax, Math.max(ARTISANAL_AMMO_STEP, prev));
      return Math.round(clamped / ARTISANAL_AMMO_STEP) * ARTISANAL_AMMO_STEP;
    });
  }, [open, sliderMax]);

  if (!open) return null;

  const steelNeed = amount * ARTISANAL_AMMO_STEEL_PER_UNIT;
  const creditCost = (amount / ARTISANAL_AMMO_STEP) * ARTISANAL_AMMO_CREDITS_PER_10;
  const cost: ResourceCost = {
    derived: {
      steel: steelNeed,
      credits: creditCost,
    },
  };
  const proc = resolveCostWithProcurement(stockpile, privStock, cost, autoProcure, targetCity);
  const canCraft = canAct && Boolean(targetCity) && proc.affordable && amount >= ARTISANAL_AMMO_STEP;

  const stepAmount = (delta: number) => {
    setAmount((prev) => {
      const next = Math.min(sliderMax, Math.max(ARTISANAL_AMMO_STEP, prev + delta));
      return Math.round(next / ARTISANAL_AMMO_STEP) * ARTISANAL_AMMO_STEP;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-[#182028] border border-[#2A3441] rounded-lg w-full max-w-md shadow-2xl overflow-hidden text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-[#2A3441] flex items-center justify-between gap-3 bg-[#141A21]">
          <div className="flex items-center gap-2">
            <Hammer className="w-4 h-4 text-[#E08A3C]" />
            <h3 className="text-sm font-semibold text-[#E6EDF3]">
              Кустарное производство боеприпасов
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-[#8B98A8] hover:text-[#E6EDF3] hover:bg-[#1E2732]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-1.5 text-[11px] text-[#8B98A8]">
            <p className="text-[#CBD5E1] leading-snug">
              Мелкие мастерские вручную штампуют патроны и гильзы из стали. Выход в{' '}
              <span className="text-[#F59E0B] font-semibold">3 раза ниже</span>, чем на Оружейном
              заводе: <span className="font-mono-tabular text-[#E6EDF3]">20 Стали → 10 Боепр</span>{' '}
              (на заводе 8 Стали → 12 Боепр).
            </p>
            <p className="leading-snug">
              Небольшая оплата труда перечисляется напрямую в бюджет населения как зарплата.
            </p>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[#8B98A8]">Объём партии (шаг {ARTISANAL_AMMO_STEP})</span>
              <span className="font-mono-tabular text-base font-bold text-[#E08A3C]">
                +{amount} Боепр
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={amount <= ARTISANAL_AMMO_STEP}
                onClick={() => stepAmount(-ARTISANAL_AMMO_STEP)}
                title={`−${ARTISANAL_AMMO_STEP} боеприпасов`}
                className="p-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[#E6EDF3] disabled:opacity-35 transition-colors"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <input
                type="range"
                min={ARTISANAL_AMMO_STEP}
                max={sliderMax}
                step={ARTISANAL_AMMO_STEP}
                value={amount}
                onChange={(e) => setAmount(Number(e.target.value))}
                className="flex-1 accent-[#E08A3C] cursor-pointer"
              />

              <button
                type="button"
                disabled={amount + ARTISANAL_AMMO_STEP > sliderMax}
                onClick={() => stepAmount(ARTISANAL_AMMO_STEP)}
                title={`+${ARTISANAL_AMMO_STEP} боеприпасов`}
                className="p-1.5 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#E08A3C] text-[#E6EDF3] disabled:opacity-35 transition-colors"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-[#64748B] font-mono-tabular">
              <span>Мин: {ARTISANAL_AMMO_STEP}</span>
              <button
                type="button"
                disabled={maxAffordable < ARTISANAL_AMMO_STEP}
                onClick={() => setAmount(Math.max(ARTISANAL_AMMO_STEP, maxAffordable))}
                className="text-[#8B98A8] hover:text-[#E08A3C] disabled:opacity-40"
              >
                Доступно макс: {maxAffordable}
              </button>
            </div>
          </div>

          <div className="bg-[#141A21] border border-[#2A3441] rounded p-3 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[#8B98A8]">Затраты стали</span>
              <span
                className={`font-mono-tabular font-semibold ${
                  stockpile.derived.steel + (autoProcure ? privStock.derived.steel : 0) >= steelNeed
                    ? 'text-[#E6EDF3]'
                    : 'text-[#EF4444]'
                }`}
              >
                −{steelNeed} Стали{' '}
                <span className="text-[11px] font-normal text-[#8B98A8]">
                  (на складе: {Math.floor(stockpile.derived.steel)})
                </span>
              </span>
            </div>

            {proc.procurementCredits > 0 && (
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-[#FACC15]">Докупка стали на частн. рынке</span>
                <span className="font-mono-tabular text-[#FACC15]">
                  −{proc.procurementCredits.toFixed(1)} Кред
                </span>
              </div>
            )}

            <div className="flex items-center justify-between">
              <span className="text-[#8B98A8]">
                Оплата труда{targetCity ? ` (${targetCity.name})` : ''}
              </span>
              <span
                className={`font-mono-tabular font-semibold ${
                  stockpile.derived.credits >= creditCost + proc.procurementCredits
                    ? 'text-[#E6EDF3]'
                    : 'text-[#EF4444]'
                }`}
              >
                −{creditCost} Кред{' '}
                <span className="text-[11px] font-normal text-[#22C55E]">
                  (+{creditCost} Кред в бюджет населения)
                </span>
              </span>
            </div>

            <div className="border-t border-[#2A3441] pt-1.5 flex items-center justify-between">
              <span className="text-[#8B98A8]">Итого боеприпасов</span>
              <span className="font-mono-tabular font-semibold text-[#22C55E]">
                {Math.floor(stockpile.derived.ammo)} → {Math.floor(stockpile.derived.ammo + amount)}
              </span>
            </div>
          </div>

          {!proc.affordable && (
            <div className="text-[11px] text-[#EF4444]">
              Недостаточно стали или кредитов для партии +{amount} Боепр.
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded border border-[#2A3441] bg-[#141A21] text-[#8B98A8] hover:text-[#E6EDF3] transition-colors"
            >
              Закрыть
            </button>
            <button
              type="button"
              disabled={!canCraft}
              onClick={() => onDispatch({ type: 'CRAFT_ARTISANAL_AMMO', amount })}
              className="px-4 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] font-semibold hover:bg-[#EB9B52] disabled:opacity-40 transition-colors"
            >
              Произвести +{amount} Боепр
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
