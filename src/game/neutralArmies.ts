import type { City, NeutralCityArmy } from './types';
import type { NeutralArmyAuditEvent } from './debugLog';

/**
 * Abstract, city-bound private militia. It deliberately is not a player/raider
 * Unit: it cannot claim territory or borrow another city's logistics network.
 */
const FOOD_PER_1000 = 1.8;
const AMMO_PER_1000 = 0.025;
const WAGE_PER_1000 = 1.5;
const RECRUIT_CREDITS_PER_PERSON = 0.35;
const RECRUIT_AMMO_PER_PERSON = 0.008;
const RECRUIT_STEEL_PER_PERSON = 0.002;
const MAX_GROWTH_PER_TURN = 100;
const DESERTION_DELAY = 4;

// Emergency artisanal ammunition: 20 steel + 5 private credits -> 10 ammo.
// Keep a steel reserve so this fallback does not consume the city's last
// materials needed by ordinary private production and construction.
const ARTISANAL_AMMO_OUTPUT = 10;
const ARTISANAL_AMMO_STEEL_COST = 20;
const ARTISANAL_AMMO_CREDIT_COST = 5;
const ARTISANAL_AMMO_STEEL_RESERVE = 20;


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
export function advanceNeutralCityArmies(
  cities: City[],
  onAudit?: (audit: NeutralArmyAuditEvent) => void
): void {
  for (const city of cities) {
    if (city.owner !== -1 || !city.privateEco || !city.privateStock?.derived) continue;
    const army = ensureArmy(city);
    const pop = Math.max(0, Math.floor(city.pop));
    const workers = Math.max(0, city.privateEco?.availableWorkers ?? pop * 0.2);
    let pool = Math.max(0, city.privateEco?.regionalPool ?? 0);

    let artisanalAmmoCredits = 0;
    let recruitCredits = 0;
    let steelUsed = 0;
    let recruited = 0;
    let deserted = 0;

    // Wealth and available labour determine the sustainable garrison size.
    const wealthFactor = Math.min(1, pool / 1200);
    const labourCap = workers * 0.25;
    const populationCap = pop * 0.035;
    army.targetPersonnel = Math.floor(
      Math.max(0, Math.min(populationCap, labourCap, pop * (0.006 + wealthFactor * 0.024)))
    );

    // Use the same recipe as the player-facing artisanal ammo action, but
    // operate strictly on this city's private stock and private money.
    // Existing industrial ammo stock takes priority; craft at most one batch
    // per turn and only from steel above a conservative reserve.
    const ammoStock = Math.max(0, city.privateStock.derived.ammo ?? 0);
    const steelStock = Math.max(0, city.privateStock.derived.steel ?? 0);
    const expectedRecruit = Math.floor(
      Math.min(MAX_GROWTH_PER_TURN, Math.max(0, army.targetPersonnel - army.personnel), pop, workers * 0.08)
    );
    const ammoReserve = (army.personnel / 1000) * AMMO_PER_1000 +
      expectedRecruit * RECRUIT_AMMO_PER_PERSON;
    if (
      ammoStock + 1e-6 < ammoReserve &&
      steelStock >= ARTISANAL_AMMO_STEEL_COST + ARTISANAL_AMMO_STEEL_RESERVE &&
      city.privateEco.regionalPool + 1e-6 >= ARTISANAL_AMMO_CREDIT_COST
    ) {
      city.privateStock.derived.steel = Number(
        (steelStock - ARTISANAL_AMMO_STEEL_COST).toFixed(2)
      );
      city.privateStock.derived.ammo = Number(
        (ammoStock + ARTISANAL_AMMO_OUTPUT).toFixed(2)
      );
      city.privateEco.regionalPool = Number(
        (city.privateEco.regionalPool - ARTISANAL_AMMO_CREDIT_COST).toFixed(2)
      );
      pool = city.privateEco.regionalPool;
      city.privateEco.citizenCredits = Number(
        (Math.max(0, city.privateEco.citizenCredits ?? 0) + ARTISANAL_AMMO_CREDIT_COST).toFixed(2)
      );
      artisanalAmmoCredits = ARTISANAL_AMMO_CREDIT_COST;
      steelUsed += ARTISANAL_AMMO_STEEL_COST;
    }

    const foodNeed = (army.personnel / 1000) * FOOD_PER_1000;
    const ammoNeed = (army.personnel / 1000) * AMMO_PER_1000;
    const foodTaken = takePrivateDerived(city, 'food', foodNeed);
    const ammoTaken = takePrivateDerived(city, 'ammo', ammoNeed);
    army.lastFoodUse = foodTaken;
    army.lastAmmoUse = ammoTaken;

    const wages = (army.personnel / 1000) * WAGE_PER_1000;
    const wagePaid = Math.min(pool, wages);
    city.privateEco.regionalPool = Number(Math.max(0, pool - wagePaid).toFixed(2));
    city.privateEco.citizenCredits = Number(
      (Math.max(0, city.privateEco.citizenCredits ?? 0) + wagePaid).toFixed(2)
    );
    army.lastWages = wagePaid;
    const fullyPaid = wages <= 0.01 || wagePaid >= wages * 0.95;
    const fullySupplied =
      (foodNeed <= 0.01 || foodTaken >= foodNeed * 0.95) &&
      (ammoNeed <= 0.01 || ammoTaken >= ammoNeed * 0.75);

    army.unpaidTurns = fullyPaid ? 0 : army.unpaidTurns + 1;
    army.shortageTurns = fullySupplied ? 0 : army.shortageTurns + 1;

    // Grow slowly, only when the private pool and physical inputs can pay for it.
    const room = Math.max(0, army.targetPersonnel - army.personnel);
    const recruit = Math.floor(Math.min(MAX_GROWTH_PER_TURN, room, pop, workers * 0.08));
    let totalAmmoUsed = ammoTaken;
    if (fullyPaid && fullySupplied && recruit >= 1) {
      const credits = recruit * RECRUIT_CREDITS_PER_PERSON;
      const ammo = recruit * RECRUIT_AMMO_PER_PERSON;
      const steel = recruit * RECRUIT_STEEL_PER_PERSON;
      const hasInputs =
        city.privateEco.regionalPool >= credits &&
        (city.privateStock.derived.ammo ?? 0) >= ammo &&
        (city.privateStock.derived.steel ?? 0) >= steel;
      if (hasInputs) {
        const transferredCredits = Math.min(
          credits,
          Math.max(0, city.privateEco.regionalPool)
        );
        city.privateEco.regionalPool = Number(
          (city.privateEco.regionalPool - transferredCredits).toFixed(2)
        );
        city.privateEco.citizenCredits = Number(
          (Math.max(0, city.privateEco.citizenCredits ?? 0) + transferredCredits).toFixed(2)
        );
        city.privateStock.derived.ammo = Number((city.privateStock.derived.ammo - ammo).toFixed(2));
        city.privateStock.derived.steel = Number((city.privateStock.derived.steel - steel).toFixed(2));
        city.pop = Math.max(0, city.pop - Math.floor(recruit));
        army.personnel += Math.floor(recruit);
        recruitCredits = Number(credits.toFixed(2));
        steelUsed += steel;
        totalAmmoUsed += ammo;
        recruited = Math.floor(recruit);
      }
    }

    // Persistent insolvency/starvation causes gradual desertion, not instant deletion.
    if (army.personnel > 0 && (army.unpaidTurns >= DESERTION_DELAY || army.shortageTurns >= DESERTION_DELAY)) {
      const desertions = Math.max(1, Math.ceil(army.personnel * 0.02));
      const returned = Math.min(desertions, army.personnel);
      army.personnel -= returned;
      city.pop += returned;
      deserted = returned;
    }

    if (onAudit) {
      onAudit({
        cityId: city.id,
        artisanalAmmoCredits,
        wagesPaid: Number(wagePaid.toFixed(2)),
        recruitCredits,
        foodUsed: Number(foodTaken.toFixed(2)),
        ammoUsed: Number(totalAmmoUsed.toFixed(2)),
        steelUsed: Number(steelUsed.toFixed(2)),
        recruited,
        deserted,
      });
    }
  }
}
