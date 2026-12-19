import { computeDetection } from './combat';
import { buildModelStats, getUnitModel } from './design';
import { getNeighbors, hexDistance, hexKey } from './hexMath';
import { computeUnitReach, findUnitPath } from './movement';
import type { City, GameState, TerrainType, Unit, UnitModel } from './types';

const MILITIA_MODEL_ID = 'm-neutral-city-militia';
const MILITIA_SUPPLY_CAP = 8;
const MIN_ATTACK_RATIO = 1.3;
const TERRAIN_MOUNTAINS: TerrainType = 4;
const TERRAIN_HILLS: TerrainType = 3;
const TERRAIN_FOREST: TerrainType = 2;
const TERRAIN_RIDGES: TerrainType = 6;

export interface NeutralArmyAIHelpers {
  moveUnit: (state: GameState, unit: Unit, x: number, y: number, remainingMv: number) => boolean;
  resolveAttack: (state: GameState, attackerId: number, defenderId: number) => void;
}

function ensureMilitiaModel(state: GameState): UnitModel {
  let model = state.models.find((m) => m.id === MILITIA_MODEL_ID);
  if (!model) {
    model = buildModelStats({
      id: MILITIA_MODEL_ID,
      lineageId: 'lin-neutral-city-militia',
      faction: -1,
      chassis: 'inf',
      name: 'Городская милиция',
      weaponTier: 1,
      armorTier: 1,
      mobilityTier: 1,
      designRoll: 0.9,
      fieldXp: 0,
      designVersion: 1,
    });
    // The militia is represented as one flexible headcount unit per city.
    model.fullSize = 1000;
    model.step = 1;
    model.minFormSize = 1;
    model.supplyCapacity = MILITIA_SUPPLY_CAP;
    state.models.push(model);
  }
  return model;
}

function createMilitiaUnit(state: GameState, city: City, model: UnitModel): Unit | null {
  const occupied = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );
  const candidates: [number, number][] = [
    [city.x, city.y],
    ...getNeighbors(city.x, city.y, state.width, state.height),
  ];
  const spawn = candidates.find(([x, y]) => {
    const tile = state.tiles[y * state.width + x];
    return Boolean(tile && tile.regionCityId === city.id && !occupied.has(hexKey(x, y)));
  });
  if (!spawn) return null;

  const size = Math.max(1, Math.floor(city.neutralArmy?.personnel ?? 0));
  const unit: Unit = {
    id: state.nextUnitId++,
    modelId: model.id,
    type: 'inf',
    x: spawn[0],
    y: spawn[1],
    owner: -1,
    size,
    mv: 0,
    attacked: false,
    morale: 75,
    readiness: 70,
    experience: 0,
    entrenchment: 0,
    fuel: 0,
    // Supplies must be drawn from the city's private warehouse after spawning.
    ammo: 0,
    food: 0,
    breakthrough: 0,
    suppression: 0,
    recentLossFrac: 0,
    carriedBy: null,
    cargoUnitId: null,
    isHq: false,
    hqId: null,
    attachedIds: [],
    movedThisTurn: false,
    disembarkedThisTurn: false,
  };
  state.units.push(unit);
  if (city.neutralArmy) city.neutralArmy.unitId = unit.id;
  return unit;
}

function unitStrength(state: GameState, unit: Unit): number {
  const model = getUnitModel(state, unit);
  const tile = state.tiles[unit.y * state.width + unit.x];
  const terrainDefense =
    tile?.terrain === TERRAIN_MOUNTAINS ? 1.35 :
    tile?.terrain === TERRAIN_RIDGES ? 1.25 :
    tile?.terrain === TERRAIN_HILLS ? 1.18 :
    tile?.terrain === TERRAIN_FOREST ? 1.12 : 1;
  const entrenchment = 1 + Math.max(0, unit.entrenchment) * 0.06;
  return Math.max(0.01, unit.size) *
    (model.softAtk + model.hardAtk + model.softDef + model.hardDef) *
    Math.max(0.1, unit.morale / 100) *
    Math.max(0.1, unit.readiness / 100) *
    terrainDefense * entrenchment;
}

/**
 * One conservative tactical decision pass per neutral-world turn.
 * A city's army may only enter hexes currently assigned to that city's region.
 */
export function advanceNeutralCityArmyAI(state: GameState, helpers: NeutralArmyAIHelpers): void {
  const model = ensureMilitiaModel(state);
  const detection = computeDetection(state, -1);
  const occupied = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );

  for (const city of state.cities) {
    if (city.owner !== -1 || !city.neutralArmy) continue;
    const army = city.neutralArmy;
    let unit: Unit | undefined = army.unitId === undefined
      ? undefined
      : state.units.find((u) => u.id === army.unitId && u.owner === -1);

    if (unit && army.personnel <= 0) {
      state.units = state.units.filter((u) => u.id !== unit!.id);
      army.unitId = undefined;
      unit = undefined;
    }
    if (!unit && army.personnel > 0) {
      unit = createMilitiaUnit(state, city, model) ?? undefined;
      if (unit) occupied.add(hexKey(unit.x, unit.y));
    }
    if (!unit) continue;

    // The economic militia headcount remains authoritative; combat losses are
    // copied back immediately by the shared battle resolver.
    unit.size = Math.max(1, Math.floor(army.personnel));
    unit.mv = model.mv;
    unit.attacked = false;
    unit.movedThisTurn = false;
    const regionTiles = new Set(
      state.tiles.filter((t) => t.regionCityId === city.id).map((t) => hexKey(t.x, t.y))
    );
    if (!regionTiles.has(hexKey(unit.x, unit.y))) {
      // Preserve the existing unit and all accumulated state when borders move.
      // If no legal spawn hex is free, leave it untouched and retry next turn.
      const candidates: [number, number][] = [
        [city.x, city.y],
        ...getNeighbors(city.x, city.y, state.width, state.height),
      ];
      const spawn = candidates.find(([x, y]) => {
        const key = hexKey(x, y);
        return regionTiles.has(key) && (!occupied.has(key) || key === hexKey(unit!.x, unit!.y));
      });
      if (!spawn) continue;
      occupied.delete(hexKey(unit.x, unit.y));
      unit.x = spawn[0];
      unit.y = spawn[1];
      occupied.add(hexKey(unit.x, unit.y));
    }

    // Both tactical supply buffers are purchased from this city's own private
    // warehouse. No free ammo/food is granted on initial or replacement spawn.
    const ammoCapacity = MILITIA_SUPPLY_CAP * unit.size / model.fullSize;
    const ammoAvailable = Math.max(0, city.privateStock?.derived?.ammo ?? 0);
    const ammoReplenished = Math.min(Math.max(0, ammoCapacity - unit.ammo), ammoAvailable);
    unit.ammo = Number((unit.ammo + ammoReplenished).toFixed(2));
    if (ammoReplenished > 0 && city.privateStock?.derived) {
      city.privateStock.derived.ammo = Number((ammoAvailable - ammoReplenished).toFixed(2));
    }
    const foodAvailable = Math.max(0, city.privateStock?.derived?.food ?? 0);
    const foodReplenished = Math.min(Math.max(0, ammoCapacity - unit.food), foodAvailable);
    unit.food = Number((unit.food + foodReplenished).toFixed(2));
    if (foodReplenished > 0 && city.privateStock?.derived) {
      city.privateStock.derived.food = Number((foodAvailable - foodReplenished).toFixed(2));
    }

    const enemies = state.units.filter((enemy) => {
      if (enemy.owner === -1 || enemy.carriedBy !== null) return false;
      if (!regionTiles.has(hexKey(enemy.x, enemy.y))) return false;
      return (detection.get(enemy.id)?.level ?? 0) >= 1;
    });
    if (enemies.length === 0) continue;

    const threat = enemies
      .map((enemy) => ({
        unit: enemy,
        distance: hexDistance(unit!.x, unit!.y, enemy.x, enemy.y, state.width),
        cityDistance: hexDistance(city.x, city.y, enemy.x, enemy.y, state.width),
        strength: unitStrength(state, enemy),
      }))
      .sort((a, b) => a.cityDistance - b.cityDistance || a.distance - b.distance)[0];
    if (!threat) continue;

    const ownStrength = unitStrength(state, unit);
    const urgent = threat.cityDistance <= 2;
    const favorable = ownStrength >= threat.strength * MIN_ATTACK_RATIO;
    const foodNeed = (army.personnel / 1000) * 1.8;
    const ammoNeed = (army.personnel / 1000) * 0.025;
    const supplied =
      unit.ammo > 0.01 &&
      (foodNeed <= 0.01 || army.lastFoodUse >= foodNeed * 0.75) &&
      (ammoNeed <= 0.01 || army.lastAmmoUse >= ammoNeed * 0.75);
    const range = getUnitModel(state, unit).range;

    const attackThreshold = urgent ? 0.85 : 1.15;
    if (
      threat.distance <= range &&
      unit.ammo > 0.01 &&
      ownStrength >= threat.strength * attackThreshold
    ) {
      helpers.resolveAttack(state, unit.id, threat.unit.id);
      continue;
    }
    if (!urgent && (!favorable || !supplied)) continue;
    const retreat = urgent && (ownStrength < threat.strength * 0.85 || !supplied);

    // Move only to reachable, unoccupied hexes within this exact region.
    const reach = computeUnitReach(state, unit, detection);
    let best: { x: number; y: number; score: number; remaining: number } | null = null;
    for (const [key, remaining] of reach) {
      if (remaining >= unit.mv - 0.001) continue;
      const [x, y] = key.split(',').map(Number);
      if (!regionTiles.has(key)) continue;
      if (occupied.has(key)) continue;
      const path = findUnitPath(state, unit, x, y, detection);
      if (!path || path.some(([px, py]) => !regionTiles.has(hexKey(px, py)))) continue;
      const enemyDistance = hexDistance(x, y, threat.unit.x, threat.unit.y, state.width);
      const cityDistance = hexDistance(city.x, city.y, x, y, state.width);
      const score = retreat
        ? cityDistance - remaining * 0.01
        : enemyDistance + cityDistance * 0.08 - remaining * 0.01;
      if (!best || score < best.score) best = { x, y, score, remaining };
    }
    if (best) {
      const previousKey = hexKey(unit.x, unit.y);
      if (helpers.moveUnit(state, unit, best.x, best.y, best.remaining)) {
        occupied.delete(previousKey);
        occupied.add(hexKey(unit.x, unit.y));
      }
    }
  }
}
