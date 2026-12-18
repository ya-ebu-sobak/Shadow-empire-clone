import {
  INFANTRY_ARMOR_TIERS,
  INFANTRY_WEAPON_TIERS,
  UNIT_CHASSIS_LIST,
  UNIT_CHASSIS_ORG,
  UNIT_DEFS,
  VEHICLE_ARMOR_TIERS,
  VEHICLE_MOBILITY_TIERS,
  VEHICLE_WEAPON_TIERS,
  addResourceCosts,
  multiplyResourceCost,
} from './constants';
import { createRng } from './hexMath';
import type {
  DerivedResourceType,
  GameState,
  RawResourceType,
  ResourceCost,
  Unit,
  UnitModel,
  UnitType,
} from './types';

function clampResourceCostNonNeg(cost: ResourceCost): ResourceCost {
  const raw: Partial<Record<RawResourceType, number>> = {};
  if (cost.raw) {
    for (const [k, v] of Object.entries(cost.raw)) {
      if (v && v > 0) raw[k as RawResourceType] = Math.round(v);
    }
  }
  const derived: Partial<Record<DerivedResourceType, number>> = {};
  if (cost.derived) {
    for (const [k, v] of Object.entries(cost.derived)) {
      if (v && v > 0) derived[k as DerivedResourceType] = Math.round(v);
    }
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export function isInfantryChassis(chassis: UnitType): boolean {
  return UNIT_CHASSIS_ORG[chassis].kind === 'personnel';
}

export function clampComponentTiers(
  chassis: UnitType,
  weaponTier: number,
  armorTier: number,
  mobilityTier: number
): { weaponTier: number; armorTier: number; mobilityTier: number } {
  if (isInfantryChassis(chassis)) {
    return {
      weaponTier: Math.max(0, Math.min(4, Math.round(weaponTier))),
      armorTier: Math.max(0, Math.min(4, Math.round(armorTier))),
      mobilityTier: 1,
    };
  }
  return {
    weaponTier: Math.max(1, Math.min(5, Math.round(weaponTier))),
    armorTier: Math.max(1, Math.min(5, Math.round(armorTier))),
    mobilityTier: Math.max(1, Math.min(3, Math.round(mobilityTier))),
  };
}

export function buildModelStats(params: {
  id: string;
  lineageId: string;
  faction: number;
  chassis: UnitType;
  name?: string;
  weaponTier: number;
  armorTier: number;
  mobilityTier: number;
  designRoll: number;
  fieldXp: number;
  designVersion: number;
}): UnitModel {
  const org = UNIT_CHASSIS_ORG[params.chassis];
  const tiers = clampComponentTiers(
    params.chassis,
    params.weaponTier,
    params.armorTier,
    params.mobilityTier
  );
  const roll = Number(params.designRoll.toFixed(3));
  const defName = UNIT_DEFS[params.chassis].name;
  const versionTag = params.designVersion > 1 ? ` Mk.${params.designVersion}` : '';
  const name = params.name?.trim() || `${defName}${versionTag}`;

  let softAtk = 1;
  let hardAtk = 1;
  let penetration = 10;
  let armor = 0;
  let softArmor = 0;
  let softDef = org.softDef;
  let hardDef = org.hardDef;
  let softness = org.softness;
  let mv = org.mv;
  let fuelPerMove = org.fuelPerMove;
  let stepCost = { ...org.baseStepCost };

  if (org.kind === 'personnel') {
    const wSpec = INFANTRY_WEAPON_TIERS[tiers.weaponTier] ?? INFANTRY_WEAPON_TIERS[1];
    const aSpec = INFANTRY_ARMOR_TIERS[tiers.armorTier] ?? INFANTRY_ARMOR_TIERS[1];
    softAtk = wSpec.softAtk;
    hardAtk = wSpec.hardAtk;
    penetration = wSpec.penetration;
    softArmor = aSpec.softArmor;
    softDef += aSpec.softDefBonus;
    armor = aSpec.armor;
    softness = Math.max(0.5, Number((org.softness + aSpec.softnessDelta).toFixed(2)));
    stepCost = addResourceCosts(stepCost, addResourceCosts(wSpec.extraCost, aSpec.extraCost));
  } else {
    const wSpec =
      VEHICLE_WEAPON_TIERS.find((w) => w.tier === tiers.weaponTier) ?? VEHICLE_WEAPON_TIERS[0];
    const aSpec =
      VEHICLE_ARMOR_TIERS.find((a) => a.tier === tiers.armorTier) ?? VEHICLE_ARMOR_TIERS[0];
    const mSpec =
      VEHICLE_MOBILITY_TIERS.find((m) => m.tier === tiers.mobilityTier) ?? VEHICLE_MOBILITY_TIERS[0];
    softAtk = wSpec.softAtk;
    hardAtk = wSpec.hardAtk;
    penetration = wSpec.penetration;
    armor = aSpec.armor;
    hardDef += aSpec.hardDefBonus;
    softDef += aSpec.softDefBonus;
    mv += mSpec.mvBonus;
    fuelPerMove += mSpec.fuelBonus;
    stepCost = addResourceCosts(
      stepCost,
      addResourceCosts(wSpec.extraCost, addResourceCosts(aSpec.extraCost, mSpec.extraCost))
    );
  }

  // Slight fieldXp cost optimization (up to 10% cheaper when fieldXp >= 200)
  const xpDiscount = Math.max(0.9, 1 - Math.min(200, Math.max(0, params.fieldXp)) * 0.0005);
  const finalStepCost = clampResourceCostNonNeg(
    xpDiscount < 0.999 ? multiplyResourceCost(stepCost, xpDiscount) : stepCost
  );

  return {
    id: params.id,
    lineageId: params.lineageId,
    faction: params.faction,
    chassis: params.chassis,
    name,
    kind: org.kind,
    fullSize: org.fullSize,
    step: org.step,
    minFormSize: org.minFormSize,
    crewPerVehicle: org.crewPerVehicle,
    cargoPerVehicle: org.cargoPerVehicle,
    weaponTier: tiers.weaponTier,
    armorTier: tiers.armorTier,
    mobilityTier: tiers.mobilityTier,
    softAtk: Number((softAtk * roll).toFixed(2)),
    hardAtk: Number((hardAtk * roll).toFixed(2)),
    penetration,
    armor,
    softArmor,
    softDef: Number((softDef * roll).toFixed(2)),
    hardDef: Number((hardDef * roll).toFixed(2)),
    recon: org.recon,
    concealment: org.concealment,
    mv,
    range: org.range,
    softness,
    foodPerTurn: org.foodPerTurn,
    fuelPerMove,
    ammoPerAttack: org.ammoPerAttack,
    supplyCapacity: org.supplyCapacity,
    designRoll: roll,
    fieldXp: params.fieldXp,
    designVersion: params.designVersion,
    cost: finalStepCost,
  };
}

export function createStarterModelsForFaction(
  faction: number,
  startModelNum = 1
): { models: UnitModel[]; nextModelId: number } {
  let idNum = startModelNum;
  const models: UnitModel[] = UNIT_CHASSIS_LIST.map((chassis) => {
    const lineageId = `lin-f${faction}-${chassis}-starter`;
    const id = `m-f${faction}-${idNum++}`;
    return buildModelStats({
      id,
      lineageId,
      faction,
      chassis,
      name: UNIT_DEFS[chassis].name,
      weaponTier: 1,
      armorTier: 1,
      mobilityTier: 1,
      designRoll: 1.0,
      fieldXp: 0,
      designVersion: 1,
    });
  });
  return { models, nextModelId: idNum };
}

export function getModelById(
  state: Pick<GameState, 'models'>,
  modelId: string,
  fallbackChassis: UnitType = 'inf',
  fallbackFaction = 0
): UnitModel {
  const found = state.models?.find((m) => m.id === modelId);
  if (found) return found;
  const byChassis = state.models?.find(
    (m) => m.faction === fallbackFaction && m.chassis === fallbackChassis
  );
  if (byChassis) return byChassis;
  return buildModelStats({
    id: modelId || `fallback-${fallbackChassis}`,
    lineageId: `lin-fallback-${fallbackChassis}`,
    faction: fallbackFaction,
    chassis: fallbackChassis,
    weaponTier: 1,
    armorTier: 1,
    mobilityTier: 1,
    designRoll: 1,
    fieldXp: 0,
    designVersion: 1,
  });
}

export function getUnitModel(state: Pick<GameState, 'models'>, unit: Pick<Unit, 'modelId' | 'type' | 'owner'>): UnitModel {
  return getModelById(state, unit.modelId, unit.type, unit.owner);
}

export function getUnitMaxAp(unit: Pick<Unit, 'readiness'>, model: Pick<UnitModel, 'mv'>): number {
  return unit.readiness < 30 ? Math.max(1, model.mv - 1) : model.mv;
}

export function getPopulationForSize(model: Pick<UnitModel, 'kind' | 'crewPerVehicle'>, size: number): number {
  return model.kind === 'vehicle' ? Math.round(size * model.crewPerVehicle) : Math.round(size);
}

export function getModelStepsCost(model: UnitModel, steps: number): ResourceCost {
  return multiplyResourceCost(model.cost, Math.max(0, steps));
}

export function getModelFullCost(model: UnitModel): ResourceCost {
  return getModelStepsCost(model, model.fullSize / model.step);
}

export function getUnitPocketSupplyCost(
  model: Pick<UnitModel, 'supplyCapacity' | 'fullSize' | 'fuelPerMove'>,
  size: number
): ResourceCost {
  const ratio = Math.max(0, size) / Math.max(1, model.fullSize);
  const cap = Number((model.supplyCapacity * ratio).toFixed(2));
  if (cap <= 0) return {};
  const derived: Partial<Record<DerivedResourceType, number>> = {
    food: cap,
    ammo: cap,
  };
  if (model.fuelPerMove > 0) {
    derived.fuel = cap;
  }
  return { derived };
}

export function getTrainingTurns(model: UnitModel): number {
  if (model.kind === 'personnel') {
    return model.weaponTier >= 3 || model.armorTier >= 3 ? 2 : 1;
  }
  return model.weaponTier >= 4 || model.armorTier >= 4 || model.mobilityTier >= 3 ? 3 : 2;
}

export function getRefitCost(oldModel: UnitModel, newModel: UnitModel, unitSize: number): ResourceCost {
  const steps = Math.max(1, unitSize / Math.max(1, newModel.step));
  const raw: Partial<Record<RawResourceType, number>> = {};
  const derived: Partial<Record<DerivedResourceType, number>> = {};

  for (const r of ['iron', 'timber', 'water', 'rare', 'coal', 'oil', 'uranium'] as RawResourceType[]) {
    const oldV = oldModel.cost.raw?.[r] ?? 0;
    const newV = newModel.cost.raw?.[r] ?? 0;
    const diff = Math.max(0, newV - oldV * 0.5);
    if (diff > 0) raw[r] = Math.max(1, Math.round(diff * steps));
  }
  for (const d of ['food', 'fuel', 'steel', 'ammo', 'hitech', 'credits'] as DerivedResourceType[]) {
    const oldV = oldModel.cost.derived?.[d] ?? 0;
    const newV = newModel.cost.derived?.[d] ?? 0;
    const baseDiff = Math.max(d === 'credits' ? 4 : d === 'steel' ? 2 : 0, newV - oldV * 0.5);
    if (baseDiff > 0) derived[d] = Math.max(1, Math.round(baseDiff * steps));
  }
  return {
    raw: Object.keys(raw).length > 0 ? raw : undefined,
    derived: Object.keys(derived).length > 0 ? derived : undefined,
  };
}

export function designNewModel(
  state: GameState,
  faction: number,
  params: {
    chassis: UnitType;
    name?: string;
    weaponTier: number;
    armorTier: number;
    mobilityTier: number;
  }
): UnitModel {
  const idNum = state.nextModelId++;
  const rng = createRng(
    (state.config.seed ^ (state.turn * 7919) ^ (idNum * 104729) ^ (faction * 313)) >>> 0
  );
  const designRoll = 0.9 + rng() * 0.2;
  const lineageId = `lin-f${faction}-${params.chassis}-${idNum}`;
  const model = buildModelStats({
    id: `m-f${faction}-${idNum}`,
    lineageId,
    faction,
    chassis: params.chassis,
    name: params.name,
    weaponTier: params.weaponTier,
    armorTier: params.armorTier,
    mobilityTier: params.mobilityTier,
    designRoll,
    fieldXp: 0,
    designVersion: 1,
  });
  state.models.push(model);
  return model;
}

export function redesignExistingModel(
  state: GameState,
  faction: number,
  sourceModelId: string,
  params: {
    name?: string;
    weaponTier: number;
    armorTier: number;
    mobilityTier: number;
  }
): UnitModel | null {
  const prev = state.models.find((m) => m.id === sourceModelId && m.faction === faction);
  if (!prev) return null;

  const lineageModels = state.models.filter((m) => m.lineageId === prev.lineageId);
  const maxVer = lineageModels.reduce((mx, m) => Math.max(mx, m.designVersion), prev.designVersion);
  const maxFieldXp = lineageModels.reduce((mx, m) => Math.max(mx, m.fieldXp), prev.fieldXp);

  const idNum = state.nextModelId++;
  const designRoll = Math.min(1.1, 0.9 + 0.2 * (0.5 + maxFieldXp / 200));
  const cleanBaseName = prev.name.replace(/\s+Mk\.\d+$/, '');
  const model = buildModelStats({
    id: `m-f${faction}-${idNum}`,
    lineageId: prev.lineageId,
    faction,
    chassis: prev.chassis,
    name: params.name?.trim() || `${cleanBaseName} Mk.${maxVer + 1}`,
    weaponTier: params.weaponTier,
    armorTier: params.armorTier,
    mobilityTier: params.mobilityTier,
    designRoll,
    fieldXp: maxFieldXp,
    designVersion: maxVer + 1,
  });
  state.models.push(model);
  return model;
}

export function getLatestFactionModels(state: Pick<GameState, 'models'>, faction: number): UnitModel[] {
  const byLineage = new Map<string, UnitModel>();
  for (const m of state.models) {
    if (m.faction !== faction) continue;
    const cur = byLineage.get(m.lineageId);
    if (!cur || m.designVersion > cur.designVersion) {
      byLineage.set(m.lineageId, m);
    }
  }
  return Array.from(byLineage.values());
}

export function getAllFactionModels(state: Pick<GameState, 'models'>, faction: number): UnitModel[] {
  return state.models
    .filter((m) => m.faction === faction)
    .sort((a, b) => a.chassis.localeCompare(b.chassis) || b.designVersion - a.designVersion);
}

export function roundToStep(value: number, step: number, minVal: number, maxVal: number): number {
  const stepped = Math.round(value / step) * step;
  return Math.max(minVal, Math.min(maxVal, stepped));
}
