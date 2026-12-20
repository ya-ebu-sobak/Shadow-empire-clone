import React, { useMemo, useState } from 'react';
import { AlertTriangle, Clock, Shield, Users, X } from 'lucide-react';
import {
  RESERVE_MAX_POP_RATIO,
  UNIT_CHASSIS_LIST,
  UNIT_DEFS,
} from '../game/constants';
import {
  getAllFactionModels,
  getLatestFactionModels,
  getModelById,
  getModelStepsCost,
  getPopulationForSize,
  getTrainingTurns,
} from '../game/design';
import { formatPop, isAutoProcureEnabled, resolveCostWithProcurement, getPrivateStockpile } from '../game/economy';
import {
  getFactionTotalPopulation,
  getMaxReservePopulation,
  getReserveAmount,
  getReserveEntry,
  getReservesFoodUpkeep,
  getTotalReservePopulation,
  getUnitsWaitingForReinforcement,
} from '../game/reserves';
import type { GameAction, GameState, UnitModel } from '../game/types';
import { CostLabel } from './CostLabel';

interface ReservesPanelProps {
  open: boolean;
  onClose: () => void;
  state: GameState;
  viewerFaction: number;
  canAct: boolean;
  onDispatch: (action: GameAction) => void;
}

export const ReservesPanel: React.FC<ReservesPanelProps> = ({
  open,
  onClose,
  state,
  viewerFaction,
  canAct,
  onDispatch,
}) => {
  const [stepCounts, setStepCounts] = useState<Record<string, number>>({});

  const modelsToShow = useMemo(() => {
    const latest = getLatestFactionModels(state, viewerFaction);
    const all = getAllFactionModels(state, viewerFaction);
    const map = new Map<string, UnitModel>();
    for (const m of latest) map.set(m.id, m);
    for (const m of all) {
      const hasRes = getReserveAmount(state, viewerFaction, m.id) > 0;
      const hasTrain = state.trainingQueue.some(
        (o) => o.faction === viewerFaction && o.modelId === m.id
      );
      const hasWait = getUnitsWaitingForReinforcement(state, viewerFaction, m.id).length > 0;
      if (hasRes || hasTrain || hasWait) {
        map.set(m.id, m);
      }
    }
    const orderIdx = new Map(UNIT_CHASSIS_LIST.map((c, i) => [c, i]));
    return Array.from(map.values()).sort(
      (a, b) =>
        (orderIdx.get(a.chassis) ?? 99) - (orderIdx.get(b.chassis) ?? 99) ||
        b.designVersion - a.designVersion
    );
  }, [state, viewerFaction]);

  if (!open) return null;

  const stockpile = state.stockpiles[viewerFaction];
  const privStock = getPrivateStockpile(state, viewerFaction);
  const autoProcure = isAutoProcureEnabled(state, viewerFaction);

  const totalPop = getFactionTotalPopulation(state, viewerFaction);
  const curResPop = getTotalReservePopulation(state, viewerFaction);
  const maxResPop = getMaxReservePopulation(state, viewerFaction);
  const resFoodUpkeep = getReservesFoodUpkeep(state, viewerFaction);
  const waitingAll = getUnitsWaitingForReinforcement(state, viewerFaction);

  const availCityPop = state.cities
    .filter((c) => c.owner === viewerFaction)
    .reduce((s, c) => s + Math.max(0, c.pop - 500), 0);

  const trainingOrders = state.trainingQueue.filter((o) => o.faction === viewerFaction);
  const returnOrders = (state.returnQueue ?? []).filter((r) => r.faction === viewerFaction);

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-[#182028] border border-[#2A3441] rounded-lg w-full max-w-5xl max-h-[88vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-3.5 bg-[#141A21] border-b border-[#2A3441] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <Users className="w-4 h-4 text-[#E08A3C]" />
            <h2 className="text-sm font-semibold text-[#E6EDF3]">
              Военные резервы и пополнение
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded text-[#8B98A8] hover:text-[#E6EDF3] hover:bg-[#1E2732] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3 border-b border-[#2A3441] bg-[#141A21]/60 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
          <div className="bg-[#182028] border border-[#2A3441] rounded px-3 py-2">
            <div className="text-[#8B98A8] text-[11px]">Лимит резервов ({Math.round(RESERVE_MAX_POP_RATIO * 100)}% нас.)</div>
            <div
              className={`font-mono-tabular font-semibold text-sm mt-0.5 ${
                curResPop >= maxResPop * 0.9 ? 'text-[#F59E0B]' : 'text-[#E6EDF3]'
              }`}
            >
              {formatPop(curResPop)} / {formatPop(maxResPop)}
            </div>
            <div className="text-[10.5px] text-[#64748B] font-mono-tabular">
              Свободно в городах: {formatPop(availCityPop)} / {formatPop(totalPop)}
            </div>
          </div>

          <div className="bg-[#182028] border border-[#2A3441] rounded px-3 py-2">
            <div className="text-[#8B98A8] text-[11px]">Содержание резервов</div>
            <div className="font-mono-tabular font-semibold text-sm text-[#F87171] mt-0.5">
              −{resFoodUpkeep.toFixed(1)} Еда/ход
            </div>
            <div className="text-[10.5px] text-[#64748B]">
              При дефиците еды: −3% и штраф морали
            </div>
          </div>

          <div className="bg-[#182028] border border-[#2A3441] rounded px-3 py-2">
            <div className="text-[#8B98A8] text-[11px]">Требуют пополнения</div>
            <div className="font-mono-tabular font-semibold text-sm text-[#E6EDF3] mt-0.5">
              {waitingAll.length} отряд.
            </div>
            <div className="text-[10.5px] text-[#64748B]">
              Автопополнение в снабжении каждый ход
            </div>
          </div>

          <div className="bg-[#182028] border border-[#2A3441] rounded px-3 py-2">
            <div className="text-[#8B98A8] text-[11px]">Очереди</div>
            <div className="font-mono-tabular font-semibold text-sm text-[#E6EDF3] mt-0.5">
              Обуч.: {trainingOrders.length} · Возвр.: {returnOrders.length}
            </div>
            <div className="text-[10.5px] text-[#64748B]">
              Раненые и ремонт возвращаются за 3 хода
            </div>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Model Reserves & Training Controls */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[#8B98A8]">
              Пул моделей и обучение в резерв
            </h3>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {modelsToShow.map((m) => {
                const entry = getReserveEntry(state, viewerFaction, m.id);
                const reserveAmt = entry?.amount ?? 0;
                const hungry = Boolean(entry?.hungryPenalty);
                const waitingUnits = getUnitsWaitingForReinforcement(state, viewerFaction, m.id);
                const deficitTotal = waitingUnits.reduce(
                  (s, u) => s + Math.max(0, m.fullSize - u.size),
                  0
                );

                const fullSteps = Math.max(1, Math.round(m.fullSize / m.step));
                const maxSteps = Math.max(fullSteps * 2, 2);
                const chosenSteps = Math.max(1, Math.min(maxSteps, stepCounts[m.id] ?? 1));
                const chosenAmount = chosenSteps * m.step;
                const popNeeded = getPopulationForSize(m, chosenAmount);
                const cost = getModelStepsCost(m, chosenSteps);
                const anchorCity =
                  state.cities
                    .filter((c) => c.owner === viewerFaction)
                    .sort((a, b) => Number(b.isCapital) - Number(a.isCapital) || b.pop - a.pop)[0] ??
                  undefined;
                const proc = resolveCostWithProcurement(
                  stockpile,
                  privStock,
                  cost,
                  autoProcure,
                  anchorCity
                );
                const trainTurns = getTrainingTurns(m);

                const overReserveLimit = curResPop + popNeeded > maxResPop;
                const notEnoughPop = popNeeded > availCityPop;
                const disabled = !canAct || overReserveLimit || notEnoughPop || !proc.affordable;

                const unitLabel = m.kind === 'personnel' ? 'чел.' : 'ед.';

                return (
                  <div
                    key={m.id}
                    className="bg-[#141A21] border border-[#2A3441] rounded-lg p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono-tabular text-[11px] font-bold px-1.5 py-0.5 rounded bg-[#1E2732] border border-[#2A3441] text-[#E08A3C]">
                            {UNIT_DEFS[m.chassis].short}
                          </span>
                          <span className="text-xs font-semibold text-[#E6EDF3]">{m.name}</span>
                          <span className="font-mono-tabular text-[10.5px] text-[#64748B]">
                            v{m.designVersion}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#8B98A8] mt-1 font-mono-tabular flex flex-wrap gap-x-3">
                          <span>
                            В резерве:{' '}
                            <strong className={reserveAmt > 0 ? 'text-[#22C55E]' : 'text-[#E6EDF3]'}>
                              {reserveAmt} {unitLabel}
                            </strong>
                          </span>
                          {waitingUnits.length > 0 && (
                            <span className="text-[#F59E0B]">
                              Ждут пополнения: {waitingUnits.length} отр. (−{deficitTotal} {unitLabel})
                            </span>
                          )}
                        </div>
                      </div>
                      {hungry && (
                        <span
                          title="Резерв голодал на прошлом ходу (−5 морали при вводе)"
                          className="inline-flex items-center gap-1 text-[10.5px] text-[#EF4444] font-medium shrink-0"
                        >
                          <AlertTriangle className="w-3.5 h-3.5" />
                          Голод
                        </span>
                      )}
                    </div>

                    {/* Step Slider + Quick Presets */}
                    <div className="space-y-1.5 pt-1 border-t border-[#2A3441]/70">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="text-[#8B98A8]">
                          Заказать:{' '}
                          <span className="font-mono-tabular font-semibold text-[#E6EDF3]">
                            +{chosenAmount} {unitLabel}
                          </span>{' '}
                          <span className="text-[#64748B]">({chosenSteps} шаг.)</span>
                        </span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setStepCounts((p) => ({ ...p, [m.id]: 1 }))}
                            className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#182028] text-[10px] font-mono-tabular text-[#8B98A8] hover:text-[#E6EDF3]"
                          >
                            1 шаг
                          </button>
                          <button
                            type="button"
                            onClick={() => setStepCounts((p) => ({ ...p, [m.id]: fullSteps }))}
                            className="px-1.5 py-0.5 rounded border border-[#2A3441] bg-[#182028] text-[10px] font-mono-tabular text-[#8B98A8] hover:text-[#E6EDF3]"
                          >
                            Полный ({m.fullSize})
                          </button>
                        </div>
                      </div>

                      <input
                        type="range"
                        min={1}
                        max={maxSteps}
                        step={1}
                        value={chosenSteps}
                        onChange={(e) =>
                          setStepCounts((p) => ({ ...p, [m.id]: Number(e.target.value) }))
                        }
                        className="w-full accent-[#E08A3C]"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono-tabular text-[#F87171]">
                            −{popNeeded} чел.
                          </span>
                          <CostLabel cost={cost} stockpile={stockpile} compact />
                          {proc.procurementCredits > 0 && (
                            <span className="font-mono-tabular text-[#FACC15]">
                              рынок +{proc.procurementCredits} Кр
                            </span>
                          )}
                        </div>
                        <span className="font-mono-tabular text-[#8B98A8] inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" />
                          {trainTurns} ход.
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] text-[#EF4444]">
                        {overReserveLimit
                          ? 'Превышен 25% лимит резервов'
                          : notEnoughPop
                            ? 'Мало свободного населения'
                            : !proc.affordable
                              ? 'Недостаточно ресурсов'
                              : ''}
                      </span>
                      <button
                        type="button"
                        disabled={disabled}
                        onClick={() =>
                          onDispatch({
                            type: 'TRAIN_RESERVE',
                            modelId: m.id,
                            amount: chosenAmount,
                          })
                        }
                        className="px-3 py-1.5 rounded bg-[#E08A3C] text-[#0F1419] text-xs font-semibold hover:bg-[#EB9B52] disabled:opacity-40 transition-colors whitespace-nowrap"
                      >
                        Обучить в резерв
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Active Training Queue */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-[#141A21] border border-[#2A3441] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#E6EDF3]">Очередь обучения</h3>
                <span className="font-mono-tabular text-[11px] text-[#8B98A8]">
                  {trainingOrders.length} активн.
                </span>
              </div>
              {trainingOrders.length === 0 ? (
                <div className="text-xs text-[#64748B]">Нет активных заказов.</div>
              ) : (
                <div className="space-y-1.5">
                  {trainingOrders.map((o) => {
                    const m = getModelById(state, o.modelId, 'inf', viewerFaction);
                    return (
                      <div
                        key={o.id}
                        className="bg-[#182028] border border-[#2A3441] rounded px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-[#E6EDF3] truncate">
                            {m.name} (+{o.amount})
                          </div>
                          <div className="text-[10.5px] font-mono-tabular text-[#8B98A8]">
                            Осталось: {o.turnsLeft} х. · {o.popReserved} чел.
                          </div>
                        </div>
                        {canAct && (
                          <button
                            type="button"
                            onClick={() => onDispatch({ type: 'CANCEL_TRAINING', orderId: o.id })}
                            className="px-2 py-1 rounded border border-[#2A3441] bg-[#141A21] hover:border-[#EF4444] text-[11px] text-[#F87171] shrink-0"
                          >
                            Отмена (50%)
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Casualty Returns Queue */}
            <div className="bg-[#141A21] border border-[#2A3441] rounded-lg p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold text-[#E6EDF3] flex items-center gap-1.5">
                  <Shield className="w-3.5 h-3.5 text-[#22C55E]" />
                  <span>Госпитали и ремонтная база</span>
                </h3>
                <span className="font-mono-tabular text-[11px] text-[#8B98A8]">
                  {returnOrders.length} партий
                </span>
              </div>
              {returnOrders.length === 0 ? (
                <div className="text-xs text-[#64748B]">
                  Нет раненых, техники в ремонте или спасённых экипажей.
                </div>
              ) : (
                <div className="space-y-1.5">
                  {returnOrders.map((r) => {
                    const m = getModelById(state, r.modelId, 'inf', viewerFaction);
                    const sourceLabel =
                      r.source === 'repair'
                        ? `Ремонт ${m.name}: +${r.amount}`
                        : r.source === 'crew'
                          ? `Экипажи (${m.name}): +${r.crewAmount} жит.`
                          : `Раненые ${m.name}: +${r.amount}`;
                    return (
                      <div
                        key={r.id}
                        className="bg-[#182028] border border-[#2A3441] rounded px-3 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="text-[#E6EDF3] truncate">{sourceLabel}</span>
                        <span className="font-mono-tabular text-[11px] text-[#22C55E] shrink-0">
                          через {r.turnsLeft} х.
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
