import type { City } from './types';

/**
 * Abstract, city-bound private militia. It deliberately is not a player/raider
 * Unit: it cannot claim territory or borrow another city's logistics network.
 */
export interface NeutralCityArmy {
  personnel: number;
  targetPersonnel: number;
  unpaidTurns: number;
  shortageTurns: number;
  lastFoodUse: number;
  lastAmmoUse: number;
  lastWages: number;
}

const FOOD_PER_1000 = 1.8;
const AMMO_PER_1000 = 0.025;
const WAGE_PER_1000 = 1.5;
const RECRUIT_CREDITS_PER_PERSON = 0.35;
const RECRUIT_AMMO_PER_PERSON = 0.008;
const RECRUIT_STEEL_PER_PERSON = 0.002;
const MAX_GROWTH_PER_TURN = 100;
const DESERTION_DELAY = 4;

function ensureArmy(city: City): NeutralCityArmy {
  if (!city.neutralArmy) {
    city.neutralArmy = {
      personnel: 0,
      targetPersonnel: 0,
      unpaidTurns: 0,
      shortageTurns: 0,
      lastFoodUse: 0,
      lastAmmoUse: 0,
      lastWages: 0,
    };
  }
  return city.neutralArmy;
}

function takePrivateDerived(city: City, resource: 'food' | 'ammo', amount: number): number {
  const available = Math.max(0, city.privateStock?.derived?.[resource] ?? 0);
  const taken = Math.min(available, Math.max(0, amount));
  city.privateStock.derived[resource] = Number((available - taken).toFixed(2));
  return taken;
}

/**
 * One upkeep/recruitment pass per neutral-world turn. The militia is paid from
 * the city's private pool and consumes only that city's private warehouse.
 */
export function advanceNeutralCityArmies(cities: City[]): void {
  for (const city of cities) {
    if (city.owner !== -1) continue;
    const army = ensureArmy(city);
    const pop = Math.max(0, Math.floor(city.pop));
    const workers = Math.max(0, city.privateEco?.availableWorkers ?? pop * 0.2);
    const pool = Math.max(0, city.privateEco?.regionalPool ?? 0);

    // Wealth and available labour determine the sustainable garrison size.
    const wealthFactor = Math.min(1, pool / 1200);
    const labourCap = workers * 0.25;
    const populationCap = pop * 0.035;
    army.targetPersonnel = Math.floor(
      Math.max(0, Math.min(populationCap, labourCap, pop * (0.006 + wealthFactor * 0.024)))
    );

    const foodNeed = (army.personnel / 1000) * FOOD_PER_1000;
    const ammoNeed = (army.personnel / 1000) * AMMO_PER_1000;
    const foodTaken = takePrivateDerived(city, 'food', foodNeed);
    const ammoTaken = takePrivateDerived(city, 'ammo', ammoNeed);
    army.lastFoodUse = foodTaken;
    army.lastAmmoUse = ammoTaken;

    const wages = (army.personnel / 1000) * WAGE_PER_1000;
    const wagePaid = Math.min(pool, wages);
    city.privateEco.regionalPool = Number(Math.max(0, pool - wagePaid).toFixed(2));
    army.lastWages = wagePaid;
    const fullyPaid = wages <= 0.01 || wagePaid >= wages * 0.95;
    const fullySupplied =
      (foodNeed <= 0.01 || foodTaken >= foodNeed * 0.95) &&
      (ammoNeed <= 0.01 || ammoTaken >= ammoNeed * 0.75);

    army.unpaidTurns = fullyPaid ? 0 : army.unpaidTurns + 1;
    army.shortageTurns = fullySupplied ? 0 : army.shortageTurns + 1;

    // Grow slowly, only when the private pool and physical inputs can pay for it.
    const room = Math.max(0, army.targetPersonnel - army.personnel);
    const recruit = Math.min(MAX_GROWTH_PER_TURN, room, pop, workers * 0.08);
    if (recruit >= 1) {
      const credits = recruit * RECRUIT_CREDITS_PER_PERSON;
      const ammo = recruit * RECRUIT_AMMO_PER_PERSON;
      const steel = recruit * RECRUIT_STEEL_PER_PERSON;
      const hasInputs =
        city.privateEco.regionalPool >= credits &&
        (city.privateStock.derived.ammo ?? 0) >= ammo &&
        (city.privateStock.derived.steel ?? 0) >= steel;
      if (hasInputs) {
        city.privateEco.regionalPool = Number((city.privateEco.regionalPool - credits).toFixed(2));
        city.privateStock.derived.ammo = Number((city.privateStock.derived.ammo - ammo).toFixed(2));
        city.privateStock.derived.steel = Number((city.privateStock.derived.steel - steel).toFixed(2));
        city.pop = Math.max(0, city.pop - Math.floor(recruit));
        army.personnel += Math.floor(recruit);
      }
    }

    // Persistent insolvency/starvation causes gradual desertion, not instant deletion.
    if (army.personnel > 0 && army.unpaidTurns >= DESERTION_DELAY && army.shortageTurns >= DESERTION_DELAY) {
      const desertions = Math.max(1, Math.ceil(army.personnel * 0.02));
      const returned = Math.min(desertions, army.personnel);
      army.personnel -= returned;
      city.pop += returned;
      army.unpaidTurns = Math.max(0, army.unpaidTurns - 1);
      army.shortageTurns = Math.max(0, army.shortageTurns - 1);
    }
  }
}
