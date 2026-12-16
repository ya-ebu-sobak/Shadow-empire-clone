import {
  MORALE_CFG,
  READINESS_CFG,
  RESERVE_FOOD_MULT,
  RESERVE_MAX_POP_RATIO,
} from './constants';
import { getModelById, getPopulationForSize, getUnitModel } from './design';
import { hexKey } from './hexMath';
import type {
  GameState,
  LogisticsSnapshot,
  ReservePool,
  Unit,
} from './types';

export function getReserveEntry(
  state: GameState,
  faction: number,
  modelId: string
): ReservePool | undefined {
  return state.reserves.find((r) => r.faction === faction && r.modelId === modelId);
}

export function getReserveAmount(
  state: Pick<GameState, 'reserves'>,
  faction: number,
  modelId: string
): number {
  return state.reserves
    .filter((r) => r.faction === faction && r.modelId === modelId)
    .reduce((sum, r) => sum + r.amount, 0);
}

export function addToReserve(
  state: GameState,
  faction: number,
  modelId: string,
  amount: number,
  hungryPenalty = false
): void {
  if (amount <= 0) return;
  const existing = getReserveEntry(state, faction, modelId);
  if (existing) {
    existing.amount += Math.round(amount);
    if (hungryPenalty) existing.hungryPenalty = true;
  } else {
    state.reserves.push({
      faction,
      modelId,
      amount: Math.round(amount),
      hungryPenalty: hungryPenalty || undefined,
    });
  }
}

export function takeFromReserve(
  state: GameState,
  faction: number,
  modelId: string,
  amount: number
): { taken: number; hungryPenalty: boolean } {
  if (amount <= 0) return { taken: 0, hungryPenalty: false };
  const entry = getReserveEntry(state, faction, modelId);
  if (!entry || entry.amount <= 0) return { taken: 0, hungryPenalty: false };
  const taken = Math.min(entry.amount, Math.round(amount));
  const hungryPenalty = Boolean(entry.hungryPenalty);
  entry.amount -= taken;
  if (entry.amount <= 0) {
    state.reserves = state.reserves.filter((r) => !(r.faction === faction && r.modelId === modelId));
  }
  return { taken, hungryPenalty };
}

export function getFactionTotalPopulation(state: Pick<GameState, 'cities'>, faction: number): number {
  return state.cities
    .filter((c) => c.owner === faction)
    .reduce((sum, c) => sum + c.pop, 0);
}

export function getTotalReservePopulation(
  state: Pick<GameState, 'reserves' | 'trainingQueue' | 'models'>,
  faction: number
): number {
  let total = 0;
  for (const r of state.reserves ?? []) {
    if (r.faction !== faction || r.amount <= 0) continue;
    const model = getModelById(state, r.modelId, 'inf', faction);
    total += getPopulationForSize(model, r.amount);
  }
  for (const o of state.trainingQueue ?? []) {
    if (o.faction !== faction || o.amount <= 0) continue;
    const model = getModelById(state, o.modelId, 'inf', faction);
    total += getPopulationForSize(model, o.amount);
  }
  return Math.round(total);
}

export function getMaxReservePopulation(
  state: Pick<GameState, 'cities'>,
  faction: number
): number {
  return Math.round(getFactionTotalPopulation(state, faction) * RESERVE_MAX_POP_RATIO);
}

export function getReservesFoodUpkeep(
  state: Pick<GameState, 'reserves' | 'trainingQueue' | 'models'>,
  faction: number
): number {
  let food = 0;
  for (const r of state.reserves ?? []) {
    if (r.faction !== faction || r.amount <= 0) continue;
    const model = getModelById(state, r.modelId, 'inf', faction);
    food += model.foodPerTurn * (r.amount / Math.max(1, model.fullSize)) * RESERVE_FOOD_MULT;
  }
  for (const o of state.trainingQueue ?? []) {
    if (o.faction !== faction || o.amount <= 0) continue;
    const model = getModelById(state, o.modelId, 'inf', faction);
    food += model.foodPerTurn * (o.amount / Math.max(1, model.fullSize)) * RESERVE_FOOD_MULT;
  }
  return Number(food.toFixed(1));
}

export function getUnitsWaitingForReinforcement(
  state: Pick<GameState, 'units' | 'models'>,
  faction: number,
  modelId?: string
): Unit[] {
  return state.units.filter((u) => {
    if (u.owner !== faction) return false;
    if (modelId && u.modelId !== modelId) return false;
    const model = getUnitModel(state, u);
    return u.size < model.fullSize;
  });
}

export function applyReserveFoodStarvation(
  state: GameState,
  faction: number,
  foodDeficit: boolean
): void {
  for (const r of state.reserves) {
    if (r.faction !== faction) continue;
    if (foodDeficit && r.amount > 0) {
      const lost = Math.max(1, Math.round(r.amount * 0.03));
      r.amount = Math.max(0, r.amount - lost);
      r.hungryPenalty = true;
    } else {
      r.hungryPenalty = false;
    }
  }
  state.reserves = state.reserves.filter((r) => r.amount > 0);
  if (foodDeficit) {
    const hasReserves = state.reserves.some((r) => r.faction === faction && r.amount > 0);
    if (hasReserves) {
      state.log.push(`Нехватка еды в резервах: −3% численности и падение морали`);
    }
  }
}

export function processTrainingAndReturns(state: GameState, faction: number): void {
  const remainingOrders = [];
  for (const order of state.trainingQueue) {
    if (order.faction !== faction) {
      remainingOrders.push(order);
      continue;
    }
    order.turnsLeft -= 1;
    if (order.turnsLeft <= 0) {
      const model = getModelById(state, order.modelId, 'inf', faction);
      addToReserve(state, faction, order.modelId, order.amount, Boolean(order.hungryPenalty));
      state.log.push(`Резерв готов: ${model.name} (+${order.amount})`);
    } else {
      remainingOrders.push(order);
    }
  }
  state.trainingQueue = remainingOrders;

  if (!state.returnQueue) state.returnQueue = [];
  const remainingReturns = [];
  for (const ret of state.returnQueue) {
    if (ret.faction !== faction) {
      remainingReturns.push(ret);
      continue;
    }
    ret.turnsLeft -= 1;
    if (ret.turnsLeft <= 0) {
      const model = getModelById(state, ret.modelId, 'inf', faction);
      if (ret.amount > 0) {
        addToReserve(state, faction, ret.modelId, ret.amount);
      }
      if (ret.crewAmount > 0) {
        // Return surviving vehicle crew into faction city population (or inf reserve if available)
        const targetCity =
          state.cities.find((c) => c.owner === faction && c.isCapital) ??
          state.cities.find((c) => c.owner === faction);
        if (targetCity) {
          targetCity.pop += ret.crewAmount;
        }
      }
      if (ret.amount > 0) {
        state.log.push(
          ret.source === 'repair'
            ? `Отремонтирована техника: ${model.name} (+${ret.amount} в резерв)`
            : `Выписаны раненые: ${model.name} (+${ret.amount} в резерв)`
        );
      }
    } else {
      remainingReturns.push(ret);
    }
  }
  state.returnQueue = remainingReturns;
}

export function autoReinforceUnits(
  state: GameState,
  faction: number,
  logistics: LogisticsSnapshot
): void {
  for (const u of state.units) {
    if (u.owner !== faction || u.attacked || u.carriedBy !== null) continue;
    const model = getUnitModel(state, u);
    if (u.size >= model.fullSize) continue;

    const inCity = state.cities.some((c) => c.x === u.x && c.y === u.y && c.owner === faction);
    const inSupply = logistics.hexes[hexKey(u.x, u.y)]?.inSupply ?? false;
    if (!inSupply && !inCity) continue;

    const reserveAvail = getReserveAmount(state, faction, u.modelId);
    if (reserveAvail <= 0) continue;

    const hqAlive =
      u.hqId !== null &&
      state.units.some((h) => h.id === u.hqId && h.owner === faction && h.isHq);

    let refillSteps = inCity ? 2 : 1;
    if (hqAlive) refillSteps += 1;

    const deficit = model.fullSize - u.size;
    const maxTransfer =
      deficit < model.step ? deficit : Math.min(deficit, refillSteps * model.step);
    const { taken, hungryPenalty } = takeFromReserve(state, faction, u.modelId, maxTransfer);
    if (taken <= 0) continue;

    const oldSize = u.size;
    u.size = Math.min(model.fullSize, u.size + taken);
    u.experience = Number(((u.experience * oldSize) / Math.max(1, u.size)).toFixed(1));

    const stepsAdded = Math.max(1, Math.ceil(taken / Math.max(1, model.step)));
    u.morale = Math.max(1, Number((u.morale - MORALE_CFG.recruitStepPenalty * stepsAdded).toFixed(1)));
    u.readiness = Math.max(
      1,
      Number((u.readiness - READINESS_CFG.recruitStepPenalty * stepsAdded).toFixed(1))
    );
    if (hungryPenalty) {
      u.morale = Math.max(1, Number((u.morale - MORALE_CFG.hungryReservePenalty).toFixed(1)));
    }
  }
}
