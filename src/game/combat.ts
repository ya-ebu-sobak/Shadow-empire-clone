import {
  BREAKTHROUGH_PENALTY,
  BREAK_REF_STAGES,
  CHASSIS_ENTRENCH_MULT,
  CREW_SURVIVAL_RANGE,
  MORALE_CFG,
  RAIDER_FACTION,
  READINESS_CFG,
  RECON_RADIUS,
  REPAIR_RANGE,
  STAGES_AT_FULL_AP,
  STAGE_LOSS_ATK,
  STAGE_LOSS_DEF,
  TERRAIN_CONCEAL_MULT,
  TERRAIN_DEFENSE,
  TERRAIN_ENTRENCH_BASE,
  TERRAIN_MOVE_COST,
  WOUNDED_RANGE,
  getHexBuildingRate,
} from './constants';
import { buildModelStats, getUnitMaxAp, getUnitModel } from './design';
import { createRng, getNeighbors, hexDistance, hexKey, tileHasRiver } from './hexMath';
import type {
  BattleReport,
  BattleStageReport,
  CombatPreview,
  GameState,
  HexTile,
  LogisticsSnapshot,
  Unit,
  UnitModel,
} from './types';

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function deterministicUnitHash(unitId: number, turn: number, viewerFaction: number): number {
  let h = (unitId * 374761393 + turn * 668265263 + viewerFaction * 2147483647) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  h = h ^ (h >>> 16);
  return (h >>> 0) / 4294967295; // 0..1
}

export function getUnitCmdEff(state: Pick<GameState, 'units' | 'width'>, unit: Unit): number {
  if (unit.isHq) return 1;
  if (unit.hqId === null || unit.hqId === undefined) return 0.7;
  const hq = state.units.find((u) => u.id === unit.hqId && u.owner === unit.owner && u.isHq);
  if (!hq) return 0.7;
  const dist = hexDistance(unit.x, unit.y, hq.x, hq.y, state.width);
  return clamp(1 - dist / 6, 0.6, 1);
}

export function getEntrenchCap(tile: HexTile, model: UnitModel): number {
  const base = tile.ruins
    ? Math.max(5, TERRAIN_ENTRENCH_BASE[tile.terrain])
    : TERRAIN_ENTRENCH_BASE[tile.terrain];
  const mult = CHASSIS_ENTRENCH_MULT[model.chassis] ?? 0.5;
  return Math.max(0, Math.round(base * mult));
}

export function getUnitEffFactor(unit: Unit): number {
  return (
    (0.5 + (0.5 * clamp(unit.morale, 0, 100)) / 100) *
    (0.5 + (0.5 * clamp(unit.readiness, 0, 100)) / 100) *
    (0.8 + (0.2 * clamp(unit.experience, 0, 100)) / 100)
  );
}

export function getSupplyCombatMult(unit: Unit, model: UnitModel, inSupply: boolean): number {
  const hasFood = unit.food > 0.01;
  const hasAmmo = unit.ammo > 0.01;
  const hasFuel = model.fuelPerMove <= 0 || unit.fuel > 0.01;
  return inSupply && hasFood && hasAmmo && hasFuel ? 1 : 0.55;
}

export function getTerrainDefenseMult(state: GameState, tile: HexTile): number {
  let mult = TERRAIN_DEFENSE[tile.terrain] ?? 1;
  if (tile.ruins) mult += 0.15;
  const riverSet = new Set(state.riverEdges);
  if (tileHasRiver(riverSet, tile.x, tile.y, state.width, state.height)) {
    mult += 0.1;
  }
  return mult;
}

export function getFortDefenseMult(state: GameState, tile: HexTile): number {
  const hasCity = state.cities.some((c) => c.x === tile.x && c.y === tile.y);
  if (hasCity) return 1.3;
  const hasOutpost = tile.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0);
  if (hasOutpost) return 1.25;
  return 1;
}

export function isUnitExposed(
  state: Pick<GameState, 'units' | 'models' | 'width'>,
  unit: Unit,
  inSupply: boolean
): boolean {
  if (unit.breakthrough !== 2) return false;
  const model = getUnitModel(state, unit);
  if (model.kind !== 'vehicle') return false;
  if (inSupply) return false;

  const hasCover = state.units.some((other) => {
    if (other.owner !== unit.owner || other.id === unit.id) return false;
    if (other.carriedBy !== null) return false;
    const isFoot = other.type === 'inf' || other.type === 'eng';
    const isMountedMech =
      other.type === 'mech' &&
      other.cargoUnitId !== null &&
      state.units.some((p) => p.id === other.cargoUnitId);
    if (!isFoot && !isMountedMech) return false;
    return hexDistance(unit.x, unit.y, other.x, other.y, state.width) <= 1;
  });

  return !hasCover;
}

export interface DetectionInfo {
  level: 0 | 1 | 2;
  reconScore: number;
  conceal: number;
  q: number;
}

export function getHexReconScore(state: GameState, viewerFaction: number, tx: number, ty: number): number {
  let score = 0;
  for (const u of state.units) {
    if (u.owner !== viewerFaction || u.carriedBy !== null) continue;
    const model = getUnitModel(state, u);
    const radius = RECON_RADIUS[u.type] + (u.isHq ? 1 : 0);
    const d = hexDistance(u.x, u.y, tx, ty, state.width);
    if (d <= radius) {
      const unitRecon = model.recon + (u.isHq ? 2 : 0);
      score += unitRecon + (d === 0 ? 1 : 0);
    }
  }
  const tile = state.tiles[ty * state.width + tx];
  if (tile && viewerFaction >= 0) {
    if (tile.owner === viewerFaction) score += 0.5;
    if (
      tile.owner === viewerFaction &&
      tile.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0)
    ) {
      score += 3;
    }
  }
  for (const c of state.cities) {
    if (c.owner === viewerFaction && hexDistance(c.x, c.y, tx, ty, state.width) <= 4) {
      score += c.x === tx && c.y === ty ? 5 : 2;
    }
  }
  for (const t of state.tiles) {
    if (
      t.owner === viewerFaction &&
      t.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0) &&
      hexDistance(t.x, t.y, tx, ty, state.width) <= 3
    ) {
      score += 2;
    }
  }
  return Number(score.toFixed(2));
}

export function computeDetection(
  state: GameState,
  viewerFaction: number
): Map<number, DetectionInfo> {
  const result = new Map<number, DetectionInfo>();
  for (const u of state.units) {
    if (u.owner === viewerFaction) {
      result.set(u.id, { level: 2, reconScore: 99, conceal: 1, q: 1 });
      continue;
    }
    if (u.carriedBy !== null) {
      result.set(u.id, { level: 0, reconScore: 0, conceal: 99, q: 0 });
      continue;
    }
    const tile = state.tiles[u.y * state.width + u.x];
    const model = getUnitModel(state, u);
    const baseConceal = Math.max(0.5, model.concealment - (u.isHq ? 1 : 0));
    const terrainMult = tile ? TERRAIN_CONCEAL_MULT[tile.terrain] ?? 1 : 1;
    const entrenchMult = u.entrenchment > 0 ? 1 + 0.08 * u.entrenchment : 1;
    const conceal = Number((baseConceal * terrainMult * entrenchMult).toFixed(2));
    const reconScore = getHexReconScore(state, viewerFaction, u.x, u.y);

    const level: 0 | 1 | 2 =
      reconScore < conceal ? 0 : reconScore < conceal * 2 ? 1 : 2;
    const q = clamp(reconScore / Math.max(0.1, conceal) - 1, 0, 1);

    result.set(u.id, { level, reconScore, conceal, q });
  }
  return result;
}

export function getReconAttackMultiplier(reconScore: number, conceal: number): number {
  const ratio = reconScore / Math.max(0.1, conceal);
  return clamp(0.5 + (0.5 * (ratio - 0.5)) / 1.5, 0.5, 1.0);
}

export function findRetreatHex(
  state: Pick<GameState, 'width' | 'height' | 'tiles' | 'units' | 'cities'>,
  unit: Unit,
  threatX: number,
  threatY: number
): [number, number] | null {
  const occ = new Set(
    state.units.filter((u) => u.carriedBy === null).map((u) => hexKey(u.x, u.y))
  );
  const curDist = hexDistance(unit.x, unit.y, threatX, threatY, state.width);
  const candidates: { x: number; y: number; score: number }[] = [];

  for (const [nx, ny] of getNeighbors(unit.x, unit.y, state.width, state.height)) {
    const k = hexKey(nx, ny);
    if (occ.has(k)) continue;
    const tile = state.tiles[ny * state.width + nx];
    if (!tile || TERRAIN_MOVE_COST[tile.terrain] > 9) continue;
    if ((unit.type === 'tank' || unit.type === 'mech') && tile.terrain === 4) continue;
    // Prefer friendly/neutral hexes; avoid stepping into hostile city/tiles if possible
    const tileCity = state.cities.find((c) => c.x === nx && c.y === ny);
    if (tileCity && tileCity.owner !== -1 && tileCity.owner !== unit.owner) continue;
    if (tile.owner !== -1 && tile.owner !== unit.owner) continue;

    const newDist = hexDistance(nx, ny, threatX, threatY, state.width);
    let score = (newDist - curDist) * 10;
    if (tile.owner === unit.owner) score += 4;
    if (tile.road > 0) score += 2;
    candidates.push({ x: nx, y: ny, score });
  }

  candidates.sort((a, b) => b.score - a.score);
  return candidates[0] ? [candidates[0].x, candidates[0].y] : null;
}

function stochasticRound(val: number, stepMinZero: boolean, rng: () => number): number {
  if (val <= 0) return 0;
  const floor = Math.floor(val);
  const frac = val - floor;
  const rounded = floor + (rng() < frac ? 1 : 0);
  if (stepMinZero) return Math.max(0, rounded);
  return rounded;
}

export interface CombatOptions {
  atkSupply: LogisticsSnapshot;
  defSupply: LogisticsSnapshot;
  isAmbush?: boolean;
  dryRun?: boolean;
  fixedRand?: number;
  disableBreakthroughRng?: boolean;
  overrideDefender?: Unit;
  overrideDefenderModel?: UnitModel;
  overrideAttackerModel?: UnitModel;
}

export interface CombatResolutionResult {
  report: BattleReport;
  attackerAfter: Unit;
  defenderAfter: Unit;
  passengerAfter: Unit | null;
  breachedHex: boolean;
  attackerDisbanded: boolean;
  defenderDisbanded: boolean;
  defenderRetreatedTo: [number, number] | null;
  attackerRetreatedTo: [number, number] | null;
  woundedDef: number;
  woundedAtk: number;
  repairedWinner: number;
  crewAtk: number;
  crewDef: number;
  xpGainAtk: number;
  xpGainDef: number;
}

export function resolveCombat(
  state: GameState,
  attackerSrc: Unit,
  defenderSrc: Unit,
  opts: CombatOptions
): CombatResolutionResult {
  const atk = structuredClone(attackerSrc);
  const def = structuredClone(opts.overrideDefender ?? defenderSrc);
  const atkModel = opts.overrideAttackerModel ?? getUnitModel(state, atk);
  const defModel = opts.overrideDefenderModel ?? getUnitModel(state, def);

  const passengerSrc =
    def.cargoUnitId !== null
      ? state.units.find((u) => u.id === def.cargoUnitId) ?? null
      : null;
  const pass = passengerSrc ? structuredClone(passengerSrc) : null;

  const defTile = state.tiles[def.y * state.width + def.x];
  const atkKey = hexKey(atk.x, atk.y);
  const defKey = hexKey(def.x, def.y);
  const atkInSupply =
    atk.owner === RAIDER_FACTION
      ? atk.food > 0.01 && (atkModel.fuelPerMove <= 0 || atk.fuel > 0.01)
      : (opts.atkSupply.hexes[atkKey]?.inSupply ?? false);
  const defInSupply =
    def.owner === RAIDER_FACTION
      ? def.food > 0.01 && (defModel.fuelPerMove <= 0 || def.fuel > 0.01)
      : (opts.defSupply.hexes[defKey]?.inSupply ?? false);

  const seedBase =
    (state.config.seed ^
      (state.turn * 9973) ^
      (atk.id * 7919) ^
      (def.id * 104729) ^
      ((state.nextReportId ?? 1) * 313)) >>>
    0;
  const rng = createRng(seedBase);

  const detMap = opts.dryRun ? null : computeDetection(state, atk.owner);
  const detInfo = detMap?.get(def.id);
  const reconAtkMult = detInfo
    ? getReconAttackMultiplier(detInfo.reconScore, detInfo.conceal)
    : 1;

  const isAmbush = Boolean(opts.isAmbush);
  const isIndirectArtillery = atk.type === 'art' && !isAmbush;
  const dist = hexDistance(atk.x, atk.y, def.x, def.y, state.width);
  const targetHasArtillery = def.type === 'art' || def.type === 'atomic';
  const defCanReturnFire = isIndirectArtillery
    ? targetHasArtillery && dist <= defModel.range
    : dist <= defModel.range;

  const atkExposed = isUnitExposed(state, atk, atkInSupply);
  const defExposed = isUnitExposed(state, def, defInSupply);

  const terrainMult = defTile ? getTerrainDefenseMult(state, defTile) : 1;
  const fortMult = defTile ? getFortDefenseMult(state, defTile) : 1;
  const hasCity = state.cities.some((c) => c.x === def.x && c.y === def.y);
  const hasOutpost = defTile
    ? defTile.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0)
    : false;
  const fortBreakPenalty = hasCity ? 0.15 : hasOutpost ? 0.1 : 0;
  const terrainBreakPenalty = !defTile
    ? 0
    : defTile.terrain === 4
      ? 0.1
      : defTile.terrain === 2 || defTile.ruins
        ? 0.08
        : defTile.terrain === 3
          ? 0.05
          : 0;

  const flankCount = state.units.filter(
    (u) =>
      u.owner === atk.owner &&
      u.id !== atk.id &&
      u.carriedBy === null &&
      hexDistance(u.x, u.y, def.x, def.y, state.width) === 1
  ).length;
  const flankBonus = Math.min(0.24, flankCount * 0.08);

  const atkPassenger =
    atk.cargoUnitId !== null
      ? state.units.find((u) => u.id === atk.cargoUnitId) ?? null
      : null;
  const mountedBonus =
    atkPassenger && atkModel.cargoPerVehicle > 0 && atk.size > 0
      ? 0.2 * clamp(atkPassenger.size / (atk.size * atkModel.cargoPerVehicle), 0, 1)
      : 0;
  const mobilityBonus =
    atk.type === 'tank' || atk.type === 'mech' || atk.type === 'recon' ? 0.1 : 0;

  let ap = Math.max(0, atk.mv);
  const stageCost = Math.max(0.1, getUnitMaxAp(atk, atkModel) / STAGES_AT_FULL_AP);
  let breachedHex = defTile?.breachTurn === state.turn;

  let atkSizeF = atk.size;
  let defSizeF = def.size;
  let passSizeF = pass ? pass.size : 0;

  let atkMoraleDropTotal = 0;
  let defMoraleDropTotal = 0;
  let atkAmmoSpent = 0;
  let defAmmoSpent = 0;
  let passLossTotal = 0;

  const stages: BattleStageReport[] = [];
  let winner: 'attacker' | 'defender' = 'defender';
  let outcome: BattleReport['outcome'] = 'held';
  let exploitGranted = false;

  let stageNum = 0;
  while (ap > 0.001 && stageNum < 12) {
    stageNum++;
    const intensity = Math.min(1, ap / stageCost);
    const apBefore = Number(ap.toFixed(2));
    ap = Math.max(0, Number((ap - Math.min(ap, stageCost)).toFixed(2)));
    const apAfter = ap;

    const s = defModel.softness;
    const penBypass = clamp(1 - (atkModel.penetration - 10) / 80, 0.35, 1);
    const softArmorMult = 1 - defModel.softArmor * penBypass;
    const exposedMult = defExposed ? 1.5 : 1;
    const effArmor = defModel.armor * (defExposed ? 0.7 : 1);
    const ptAmbushMult =
      (atk.type === 'inf' || atk.type === 'eng') && atkModel.penetration >= 25 && defExposed
        ? 1.2
        : 1;

    const softPart = atkModel.softAtk * s * softArmorMult;
    const hardPart =
      atkModel.hardAtk *
      (1 - s) *
      Math.min(1, atkModel.penetration / Math.max(1, effArmor)) *
      exposedMult *
      ptAmbushMult;

    const atkAmbushMult = isAmbush && stageNum === 1 ? 0.5 : 1;
    const defAmbushMult = isAmbush && stageNum === 1 ? 1.5 : 1;
    const randFactor = opts.fixedRand ?? 0.85 + rng() * 0.3;

    const atkCmdEff = getUnitCmdEff(state, atk);
    const defCmdEff = getUnitCmdEff(state, def);
    const atkSupMult = getSupplyCombatMult(atk, atkModel, atkInSupply);
    const defSupMult = getSupplyCombatMult(def, defModel, defInSupply);

    const A_eff_raw =
      (softPart + hardPart) *
      getUnitEffFactor(atk) *
      atkCmdEff *
      atkSupMult *
      (atkSizeF / Math.max(1, atkModel.fullSize)) *
      reconAtkMult *
      atkAmbushMult *
      randFactor;

    const entrenchMult = 1 + 0.1 * Math.max(0, def.entrenchment);
    const D_eff = Math.max(
      0.1,
      (defModel.softDef * s + defModel.hardDef * (1 - s)) *
        getUnitEffFactor(def) *
        defCmdEff *
        defSupMult *
        (defSizeF / Math.max(1, defModel.fullSize)) *
        entrenchMult *
        terrainMult *
        fortMult *
        defAmbushMult
    );

    let breakChance: number | undefined;
    let breakSuccess: boolean | undefined;
    let breachedNow = false;

    if (atk.type === 'art') {
      def.suppression = clamp(Number((def.suppression + 0.5 * intensity).toFixed(2)), 0, 2);
      if (stageNum % 2 === 0 && def.entrenchment > 0) {
        def.entrenchment = Math.max(0, def.entrenchment - 1);
      }
    } else if (!breachedHex) {
      const R_raw = A_eff_raw / Math.max(0.01, A_eff_raw + D_eff);
      if (def.morale < 25 || defSizeF < 0.3 * defModel.fullSize) {
        breakChance = 1;
      } else {
        const rawBreak =
          0.1 +
          0.4 * (R_raw - 0.5) +
          mobilityBonus +
          (atk.morale < 40 ? -0.1 : 0) +
          mountedBonus +
          flankBonus +
          Math.min(0.2, 0.1 * def.suppression) +
          0.5 * def.recentLossFrac -
          0.03 * def.entrenchment -
          fortBreakPenalty -
          terrainBreakPenalty;
        breakChance = clamp(rawBreak, 0.05, 0.85);
      }
      const pStage =
        breakChance >= 1 ? 1 : 1 - Math.pow(1 - breakChance, 1 / BREAK_REF_STAGES);

      if (opts.disableBreakthroughRng) {
        breakSuccess = pStage >= 0.5;
      } else {
        breakSuccess = rng() < pStage;
      }
      if (breakSuccess) {
        breachedHex = true;
        breachedNow = true;
        atk.breakthrough = 1;
      }
    }

    const breachMult = atk.type === 'art' || breachedHex ? 1 : BREAKTHROUGH_PENALTY;
    const A_eff = A_eff_raw * breachMult;

    const ratio = clamp(
      atkSizeF / Math.max(1, atkModel.fullSize) / Math.max(0.05, defSizeF / Math.max(1, defModel.fullSize)),
      0.5,
      2
    );
    const R = A_eff / Math.max(0.01, A_eff + D_eff);
    const R_back = D_eff / Math.max(0.01, A_eff + D_eff);

    const lossFracDef = clamp(
      STAGE_LOSS_DEF * R * Math.sqrt(ratio) * intensity,
      0.003,
      0.16
    );
    const lossFracAtk =
      defCanReturnFire && def.ammo > 0.01
        ? clamp((STAGE_LOSS_ATK * R_back) / Math.sqrt(ratio) * intensity, 0, 0.11)
        : 0;

    const lossDef = defSizeF * lossFracDef;
    const lossAtk = atkSizeF * lossFracAtk;

    defSizeF = Math.max(0, defSizeF - lossDef);
    atkSizeF = Math.max(0, atkSizeF - lossAtk);
    def.recentLossFrac = Number((def.recentLossFrac + lossFracDef).toFixed(3));

    let passLossStage = 0;
    if (pass && passSizeF > 0) {
      const passShield = atkModel.penetration > defModel.armor ? 0.6 : 0.15;
      const lossFracPass = lossFracDef * passShield;
      passLossStage = passSizeF * lossFracPass;
      passSizeF = Math.max(0, passSizeF - passLossStage);
      passLossTotal += passLossStage;
    }

    const atkAmmoStage = Math.min(
      atk.ammo,
      ((atkModel.ammoPerAttack * (atkSizeF / Math.max(1, atkModel.fullSize))) /
        STAGES_AT_FULL_AP) *
        intensity
    );
    atk.ammo = Math.max(0, Number((atk.ammo - atkAmmoStage).toFixed(2)));
    atkAmmoSpent += atkAmmoStage;

    let defAmmoStage = 0;
    if (defCanReturnFire && def.ammo > 0) {
      defAmmoStage = Math.min(
        def.ammo,
        (((defModel.ammoPerAttack * (defSizeF / Math.max(1, defModel.fullSize))) /
          STAGES_AT_FULL_AP) *
          intensity) /
          2
      );
      def.ammo = Math.max(0, Number((def.ammo - defAmmoStage).toFixed(2)));
      defAmmoSpent += defAmmoStage;
    }

    const atkVetF = 1.2 - (0.4 * clamp(atk.experience, 0, 100)) / 100;
    const defVetF = 1.2 - (0.4 * clamp(def.experience, 0, 100)) / 100;
    const atkAmbushF = isAmbush && stageNum === 1 ? 1.5 : 1;
    const atkExposedF = atkExposed ? 1.3 : 1;
    const defExposedF = defExposed ? 1.3 : 1;

    const noCounterBattery = isIndirectArtillery && !defCanReturnFire;
    const atkMoraleDrop = noCounterBattery
      ? 0
      : ((MORALE_CFG.baseAtkDrop / STAGES_AT_FULL_AP) * intensity + MORALE_CFG.lossScale * lossFracAtk) *
        atkAmbushF *
        atkExposedF *
        atkVetF;
    const defMoraleDrop =
      ((MORALE_CFG.baseDefDrop / STAGES_AT_FULL_AP) * intensity + MORALE_CFG.lossScale * lossFracDef) *
      defExposedF *
      defVetF;

    const atkReadinessDrop = noCounterBattery
      ? 0
      : (READINESS_CFG.baseAtkDrop / STAGES_AT_FULL_AP) * intensity +
        READINESS_CFG.lossScale * lossFracAtk;
    const defReadinessDrop =
      (READINESS_CFG.baseDefDrop / STAGES_AT_FULL_AP) * intensity +
      READINESS_CFG.lossScale * lossFracDef;

    atk.morale = Math.max(0, atk.morale - atkMoraleDrop);
    def.morale = Math.max(0, def.morale - defMoraleDrop);
    atk.readiness = Math.max(0, atk.readiness - atkReadinessDrop);
    def.readiness = Math.max(0, def.readiness - defReadinessDrop);

    atkMoraleDropTotal += atkMoraleDrop;
    defMoraleDropTotal += defMoraleDrop;

    const stageReport: BattleStageReport = {
      stage: stageNum,
      apBefore,
      apAfter,
      intensity: Number(intensity.toFixed(2)),
      breakthroughChance: breakChance !== undefined ? Number(breakChance.toFixed(2)) : undefined,
      breakthroughSuccess: breakSuccess,
      breachedNow,
      ambush: isAmbush && stageNum === 1 ? true : undefined,
      atkEff: Number(A_eff.toFixed(1)),
      defEff: Number(D_eff.toFixed(1)),
      atkLoss: Number(lossAtk.toFixed(1)),
      defLoss: Number(lossDef.toFixed(1)),
      passLoss: Number(passLossStage.toFixed(1)),
      atkMoraleDrop: Number(atkMoraleDrop.toFixed(1)),
      defMoraleDrop: Number(defMoraleDrop.toFixed(1)),
      atkReadinessDrop: Number(atkReadinessDrop.toFixed(1)),
      defReadinessDrop: Number(defReadinessDrop.toFixed(1)),
    };

    // 1. Check defender first
    const defRoutLimit =
      def.owner === RAIDER_FACTION
        ? Math.min(0.3 * defModel.fullSize, 0.5 * defenderSrc.size)
        : 0.3 * defModel.fullSize;
    const defDestroyed =
      defSizeF < defModel.step || def.morale <= 0.01 || def.readiness <= 0.01;
    const defRouted =
      !defDestroyed &&
      (defSizeF <= defRoutLimit || def.morale < 25);

    if (defDestroyed || defRouted) {
      winner = 'attacker';
      outcome = defDestroyed ? 'destroyed' : 'routed';
      stageReport.note = defDestroyed ? 'Оборона уничтожена' : 'Оборона сломлена';
      stages.push(stageReport);
      break;
    }

    // 2. Check attacker
    const atkRoutLimit =
      atk.owner === RAIDER_FACTION
        ? Math.min(0.3 * atkModel.fullSize, 0.5 * attackerSrc.size)
        : 0.3 * atkModel.fullSize;
    const atkDestroyed =
      atkSizeF < atkModel.step || atk.morale <= 0.01 || atk.readiness <= 0.01;
    const atkRouted =
      !atkDestroyed &&
      (atkSizeF <= atkRoutLimit || atk.morale < 25);

    if (atkDestroyed || atkRouted) {
      winner = 'defender';
      outcome = 'atk_routed';
      ap = 0;
      stageReport.apAfter = 0;
      stageReport.note = atkDestroyed ? 'Атакующий уничтожен' : 'Атакующий сломлен';
      stages.push(stageReport);
      break;
    }

    // 3. Out of ammo
    if (atk.ammo <= 0.01) {
      winner = 'defender';
      outcome = 'atk_withdrew';
      ap = 0;
      stageReport.apAfter = 0;
      stageReport.note = 'Кончились боеприпасы';
      stages.push(stageReport);
      break;
    }

    stages.push(stageReport);

    // 4. Out of AP after stage
    if (ap <= 0.001) {
      winner = 'defender';
      outcome = isIndirectArtillery || atkModel.range >= 2 ? 'held' : 'atk_withdrew';
      break;
    }
  }

  // Round final sizes
  const roundSize = (val: number, model: UnitModel) =>
    opts.dryRun ? Math.max(0, Math.round(val)) : stochasticRound(val, true, rng);

  const atkEndRaw = roundSize(atkSizeF, atkModel);
  const defEndRaw = roundSize(defSizeF, defModel);
  const passEndRaw = pass ? roundSize(passSizeF, getUnitModel(state, pass)) : 0;

  let atkDisbanded = atkEndRaw < atkModel.step || atk.morale <= 0.01 || atk.readiness <= 0.01;
  let defDisbanded = defEndRaw < defModel.step || def.morale <= 0.01 || def.readiness <= 0.01;

  // Morale / readiness end-of-battle adjustments
  if (winner === 'defender' && !breachedHex && !isIndirectArtillery && atkModel.range < 2) {
    atk.morale = Math.max(0, atk.morale - MORALE_CFG.failedAssaultPenalty);
    atk.readiness = Math.max(0, atk.readiness - READINESS_CFG.failedAssaultPenalty);
  }
  if (outcome === 'atk_withdrew' && !isIndirectArtillery && atkModel.range < 2) {
    atk.morale = Math.max(0, atk.morale - MORALE_CFG.organizedWithdrawPenalty);
    atk.readiness = Math.max(0, atk.readiness - READINESS_CFG.organizedWithdrawPenalty);
  }
  if (outcome === 'atk_routed') {
    atk.morale = Math.max(0, atk.morale - MORALE_CFG.routPenalty);
    atk.readiness = Math.max(0, atk.readiness - READINESS_CFG.routPenalty);
  }
  if (outcome === 'routed') {
    def.morale = Math.max(0, def.morale - MORALE_CFG.routPenalty);
    def.readiness = Math.max(0, def.readiness - READINESS_CFG.routPenalty);
  }

  // Retreat placement
  let defRetreat: [number, number] | null = null;
  let atkRetreat: [number, number] | null = null;

  if (!opts.dryRun) {
    if (winner === 'attacker' && !defDisbanded && outcome === 'routed') {
      defRetreat = findRetreatHex(state, def, atk.x, atk.y);
      if (!defRetreat) {
        // Trapped defender unable to retreat when broken suffers collapse check
        if (def.morale <= 5 || def.readiness <= 5 || defEndRaw < defModel.minFormSize * 0.5) {
          defDisbanded = true;
          outcome = 'destroyed';
        }
      }
    }
    if (winner === 'defender' && !atkDisbanded && outcome === 'atk_routed' && !isIndirectArtillery && atkModel.range < 2) {
      atkRetreat = findRetreatHex(state, atk, def.x, def.y);
    }
  }

  // Winner morale recovery (+25% ±25% of morale lost in this battle)
  let atkMoraleRecovered = 0;
  if (winner === 'attacker' && !atkDisbanded) {
    const mult = opts.dryRun ? 1 : 0.75 + rng() * 0.5;
    atkMoraleRecovered = Number((atkMoraleDropTotal * 0.25 * mult).toFixed(1));
    atk.morale = Math.min(MORALE_CFG.max, atk.morale + atkMoraleRecovered);
  } else if (winner === 'defender' && !defDisbanded) {
    const mult = opts.dryRun ? 1 : 0.75 + rng() * 0.5;
    const defRec = defMoraleDropTotal * 0.25 * mult;
    def.morale = Math.min(MORALE_CFG.max, def.morale + defRec);
  }

  // Exploit movement grant for mobile units after breakthrough victory
  let finalAp = ap;
  if (
    winner === 'attacker' &&
    breachedHex &&
    (atk.type === 'tank' || atk.type === 'mech' || atk.type === 'recon') &&
    atk.morale >= 40 &&
    finalAp > 0.01 &&
    !atkDisbanded
  ) {
    exploitGranted = true;
    atk.breakthrough = 2;
    finalAp = Number((finalAp + 2).toFixed(2));
  }

  atk.size = atkDisbanded ? 0 : atkEndRaw;
  def.size = defDisbanded ? 0 : defEndRaw;
  atk.morale = Number(clamp(atk.morale, 0, 100).toFixed(1));
  atk.readiness = Number(clamp(atk.readiness, 0, 100).toFixed(1));
  def.morale = Number(clamp(def.morale, 0, 100).toFixed(1));
  def.readiness = Number(clamp(def.readiness, 0, 100).toFixed(1));
  atk.mv = Number(clamp(finalAp, 0, 20).toFixed(2));
  atk.attacked = true;

  if (pass) {
    if (defDisbanded) {
      // Carrier destroyed: passengers lose 70% and scatter to retreat hex if possible (or collapse on ambush/encirclement)
      const survivors = Math.max(0, Math.round(passEndRaw * 0.3));
      const passModel = getUnitModel(state, pass);
      pass.size = survivors < passModel.step ? 0 : survivors;
      pass.morale = Math.max(1, Number((pass.morale - 30).toFixed(1)));
      pass.carriedBy = null;
      pass.x = def.x;
      pass.y = def.y;
      if (!opts.dryRun && pass.size > 0 && (isAmbush || dist === 1)) {
        const scatter = findRetreatHex(state, pass, atk.x, atk.y);
        if (scatter) {
          pass.x = scatter[0];
          pass.y = scatter[1];
        } else {
          pass.size = 0;
        }
      }
    } else {
      const passModel = getUnitModel(state, pass);
      pass.size = passEndRaw < passModel.step ? 0 : passEndRaw;
    }
  }

  // Casualty returns (wounded, repairs, surviving vehicle crews)
  const atkLost = Math.max(0, attackerSrc.size - (atkDisbanded ? 0 : atk.size));
  const defLost = Math.max(0, defenderSrc.size - (defDisbanded ? 0 : def.size));

  const randRange = (r: readonly [number, number]) =>
    opts.dryRun ? (r[0] + r[1]) / 2 : r[0] + rng() * (r[1] - r[0]);

  const woundedShareAtk = randRange(WOUNDED_RANGE);
  const woundedShareDef = randRange(WOUNDED_RANGE);
  const repairShare = randRange(REPAIR_RANGE);
  const crewShareAtk = randRange(CREW_SURVIVAL_RANGE);
  const crewShareDef = randRange(CREW_SURVIVAL_RANGE);

  let woundedAtk = 0;
  let woundedDef = 0;
  let repairedWinner = 0;
  let crewAtk = 0;
  let crewDef = 0;

  // Remainder (< step) of disbanded units sends 50% to reserve / return
  const atkRemainderReturn = atkDisbanded ? Math.round(atkEndRaw * 0.5) : 0;
  const defRemainderReturn = defDisbanded ? Math.round(defEndRaw * 0.5) : 0;

  if (atkModel.kind === 'personnel') {
    woundedAtk = Math.round(atkLost * woundedShareAtk) + atkRemainderReturn;
  } else {
    const lostCrew = atkLost * atkModel.crewPerVehicle;
    crewAtk = Math.round(lostCrew * crewShareAtk * (0.65 + woundedShareAtk * 0.7));
    if (winner === 'attacker') {
      repairedWinner = Math.round(atkLost * repairShare) + atkRemainderReturn;
    }
  }

  if (defModel.kind === 'personnel') {
    woundedDef = Math.round(defLost * woundedShareDef) + defRemainderReturn;
  } else {
    const lostCrew = defLost * defModel.crewPerVehicle;
    crewDef = Math.round(lostCrew * crewShareDef * (0.65 + woundedShareDef * 0.7));
    if (winner === 'defender') {
      repairedWinner = Math.round(defLost * repairShare) + defRemainderReturn;
    }
  }

  const xpGainAtk = winner === 'attacker' ? (defDisbanded ? 8 : 5) : 3;
  const xpGainDef = winner === 'defender' ? 6 : 3;
  atk.experience = Math.min(100, Number((atk.experience + xpGainAtk).toFixed(1)));
  def.experience = Math.min(100, Number((def.experience + xpGainDef).toFixed(1)));

  const report: BattleReport = {
    id: state.nextReportId ?? 1,
    turn: state.turn,
    attackerId: attackerSrc.id,
    defenderId: defenderSrc.id,
    attackerName: atkModel.name,
    defenderName: defModel.name,
    attackerOwner: attackerSrc.owner,
    defenderOwner: defenderSrc.owner,
    x: def.x,
    y: def.y,
    winner,
    outcome,
    stages,
    atkStartSize: attackerSrc.size,
    atkEndSize: atk.size,
    defStartSize: defenderSrc.size,
    defEndSize: def.size,
    passLossTotal: Math.round(passLossTotal),
    atkMoraleRecovered,
    breached: breachedHex,
    exploitGranted,
    apLeft: atk.mv,
    atkAmmoSpent: Number(atkAmmoSpent.toFixed(1)),
    defAmmoSpent: Number(defAmmoSpent.toFixed(1)),
    atkWoundedQueued: woundedAtk,
    defWoundedQueued: woundedDef,
    winnerRepairQueued: repairedWinner,
    atkCrewQueued: crewAtk,
    defCrewQueued: crewDef,
    isAmbush,
  };

  return {
    report,
    attackerAfter: atk,
    defenderAfter: def,
    passengerAfter: pass,
    breachedHex,
    attackerDisbanded: atkDisbanded,
    defenderDisbanded: defDisbanded,
    defenderRetreatedTo: defRetreat,
    attackerRetreatedTo: atkRetreat,
    woundedDef,
    woundedAtk,
    repairedWinner,
    crewAtk,
    crewDef,
    xpGainAtk,
    xpGainDef,
  };
}

export function computeCombatPreview(
  state: GameState,
  attackerId: number,
  targetId: number,
  viewerFaction: number,
  providedAtkSupply?: LogisticsSnapshot,
  providedDefSupply?: LogisticsSnapshot
): CombatPreview {
  const atk = state.units.find((u) => u.id === attackerId);
  const def = state.units.find((u) => u.id === targetId);

  const emptyFail = (reason: string, detection: 0 | 1 | 2 = 0): CombatPreview => ({
    canAttack: false,
    reason,
    accuracy: detection === 2 ? 'high' : detection === 1 ? 'medium' : 'low',
    detection,
    expectedStages: 0,
    apAfterWin: 0,
    notEnoughAp: false,
    defLossAvg: 0,
    defLossMin: 0,
    defLossMax: 0,
    atkLossAvg: 0,
    atkLossMin: 0,
    atkLossMax: 0,
    breakthroughChance: null,
    breakthroughLabel: 'средний',
    hasBreakthroughPenalty: false,
    probableOutcome: 'hold',
    ammoCostEst: 0,
    warnings: [],
  });

  if (!atk || !def || atk.owner === def.owner) {
    return emptyFail('Цель не выбрана');
  }

  const atkModel = getUnitModel(state, atk);
  const detInfo = computeDetection(state, viewerFaction).get(def.id) ?? {
    level: 0 as const,
    reconScore: 0,
    conceal: 1,
    q: 0,
  };
  if (detInfo.level === 0) {
    return emptyFail('Цель не обнаружена разведкой', 0);
  }
  if (atk.carriedBy !== null) {
    return emptyFail('Отряд на борту транспорта — высадитесь перед атакой', detInfo.level);
  }
  if (atk.readiness < 15) {
    return emptyFail('Боеготовность < 15% — атака невозможна', detInfo.level);
  }
  if (atk.mv <= 0.01) {
    return emptyFail('Нет очков действий (ОД)', detInfo.level);
  }
  if (atk.ammo <= 0.01) {
    return emptyFail('Нет боеприпасов', detInfo.level);
  }
  const dist = hexDistance(atk.x, atk.y, def.x, def.y, state.width);
  if (dist > atkModel.range) {
    return emptyFail(`Вне дальности (нужно ≤ ${atkModel.range} гекс.)`, detInfo.level);
  }

  const atkSupply = providedAtkSupply ?? { hexes: {}, totalGenerated: 0, totalUsed: 0, bottleneckCount: 0, disconnectedCount: 0 };
  const defSupply = providedDefSupply ?? { hexes: {}, totalGenerated: 0, totalUsed: 0, bottleneckCount: 0, disconnectedCount: 0 };

  const h = deterministicUnitHash(def.id, state.turn, viewerFaction);
  const signedNoise = (h - 0.5) * 2; // -1..+1

  let simDef = def;
  let simDefModel = getUnitModel(state, def);
  const sigma = detInfo.level === 2 ? 0.1 : 0.5 - 0.4 * detInfo.q;

  if (detInfo.level === 1) {
    const defBaseModel = buildModelStats({
      id: `preview-def-${def.type}`,
      lineageId: 'preview',
      faction: def.owner,
      chassis: def.type,
      weaponTier: 1,
      armorTier: 1,
      mobilityTier: 1,
      designRoll: 1,
      fieldXp: 0,
      designVersion: 1,
    });
    simDefModel = defBaseModel;
    const estRatio = clamp(0.75 + signedNoise * sigma * 0.5, 0.35, 1.0);
    const estSize = Math.max(defBaseModel.step, Math.round(defBaseModel.fullSize * estRatio));
    simDef = {
      ...def,
      size: estSize,
      morale: clamp(60 + signedNoise * 12, 35, 85),
      readiness: clamp(60 + signedNoise * 12, 35, 85),
      experience: 0,
      entrenchment: 1,
    };
  }

  const stageCost = Math.max(0.1, getUnitMaxAp(atk, atkModel) / STAGES_AT_FULL_AP);
  const estN = Math.max(1, Math.min(5, Math.ceil(atk.mv / stageCost)));
  const spread = 0.15 / Math.sqrt(estN);

  const runAvg = resolveCombat(state, atk, simDef, {
    atkSupply,
    defSupply,
    dryRun: true,
    fixedRand: 1,
    disableBreakthroughRng: true,
    overrideDefender: simDef,
    overrideDefenderModel: simDefModel,
  });
  const runMin = resolveCombat(state, atk, simDef, {
    atkSupply,
    defSupply,
    dryRun: true,
    fixedRand: 1 - spread,
    disableBreakthroughRng: true,
    overrideDefender: simDef,
    overrideDefenderModel: simDefModel,
  });
  const runMax = resolveCombat(state, atk, simDef, {
    atkSupply,
    defSupply,
    dryRun: true,
    fixedRand: 1 + spread,
    disableBreakthroughRng: true,
    overrideDefender: simDef,
    overrideDefenderModel: simDefModel,
  });

  const avgDefLoss = Math.max(0, simDef.size - runAvg.defenderAfter.size);
  const avgAtkLoss = Math.max(0, atk.size - runAvg.attackerAfter.size);

  const rawMinDef = Math.max(0, simDef.size - runMin.defenderAfter.size);
  const rawMaxDef = Math.max(0, simDef.size - runMax.defenderAfter.size);
  const defMin = Math.max(0, Math.round(Math.min(rawMinDef, avgDefLoss * (1 - sigma))));
  const defMax = Math.min(simDef.size, Math.round(Math.max(rawMaxDef, avgDefLoss * (1 + sigma))));

  const rawMinAtk = Math.max(0, atk.size - runMax.attackerAfter.size);
  const rawMaxAtk = Math.max(0, atk.size - runMin.attackerAfter.size);
  const atkMin = Math.max(0, Math.round(Math.min(rawMinAtk, avgAtkLoss * (1 - sigma))));
  const atkMax = Math.min(atk.size, Math.round(Math.max(rawMaxAtk, avgAtkLoss * (1 + sigma))));

  const firstBreak = runAvg.report.stages.find((s) => s.breakthroughChance !== undefined)?.breakthroughChance ?? null;
  const breakLabel: 'низкий' | 'средний' | 'высокий' =
    firstBreak === null
      ? 'средний'
      : firstBreak >= 0.55
        ? 'высокий'
        : firstBreak >= 0.3
          ? 'средний'
          : 'низкий';

  const accuracy: 'high' | 'medium' | 'low' =
    detInfo.level === 2 ? 'high' : detInfo.q >= 0.5 ? 'medium' : 'low';

  const defTile = state.tiles[def.y * state.width + def.x];
  const alreadyBreached = defTile?.breachTurn === state.turn;
  const hasPenalty = atk.type !== 'art' && !alreadyBreached && !runAvg.breachedHex;

  const probableOutcome: CombatPreview['probableOutcome'] =
    runAvg.report.outcome === 'destroyed'
      ? 'destroyed'
      : runAvg.report.outcome === 'routed'
        ? 'retreat'
        : runAvg.report.outcome === 'atk_routed' || runAvg.report.outcome === 'atk_withdrew'
          ? 'atk_retreat'
          : 'hold';

  const warnings: string[] = [];
  if (atk.type === 'art') {
    if (def.type === 'art' || def.type === 'atomic') {
      warnings.push('Контрбатарейный огонь: у цели есть артиллерия (возможны потери)');
    } else {
      warnings.push('Обстрел без вступления в бой (потери: 0 — у цели нет артиллерии)');
    }
  }
  if (hasPenalty) warnings.push('Укреплённый гекс: штраф до прорыва (×0.35)');
  if (defTile && state.cities.some((c) => c.x === def.x && c.y === def.y)) warnings.push('Город (+30% защиты)');
  else if (defTile?.buildings.some((b) => b.type === 'outpost' && getHexBuildingRate(b) > 0)) {
    warnings.push('Форпост (+25% защиты)');
  }
  const defInSupply =
    def.owner === RAIDER_FACTION
      ? def.food > 0.01 && (simDefModel.fuelPerMove <= 0 || def.fuel > 0.01)
      : (defSupply.hexes[hexKey(def.x, def.y)]?.inSupply ?? false);
  if (detInfo.level === 2 && isUnitExposed(state, def, defInSupply)) {
    warnings.push('Цель уязвима (прорыв без прикрытия: ×1.5 ПТ)');
  }
  if (detInfo.level === 2 && def.cargoUnitId !== null) {
    warnings.push('Перевозчик с десантом');
  }
  if (atk.type !== 'art' && atk.mv < getUnitMaxAp(atk, atkModel) * 0.65 && runAvg.report.winner === 'defender') {
    warnings.push('Мало ОД — возможен отход после неполной атаки');
  }

  return {
    canAttack: true,
    accuracy,
    detection: detInfo.level,
    expectedStages: runAvg.report.stages.length,
    apAfterWin: runAvg.report.winner === 'attacker' ? runAvg.report.apLeft : 0,
    notEnoughAp:
      runAvg.report.winner === 'defender' && runAvg.report.outcome === 'atk_withdrew' && atk.mv < getUnitMaxAp(atk, atkModel),
    defLossAvg: Math.round(avgDefLoss),
    defLossMin: defMin,
    defLossMax: defMax,
    atkLossAvg: Math.round(avgAtkLoss),
    atkLossMin: atkMin,
    atkLossMax: atkMax,
    breakthroughChance: detInfo.level === 2 ? firstBreak : null,
    breakthroughLabel: breakLabel,
    hasBreakthroughPenalty: hasPenalty,
    probableOutcome,
    ammoCostEst: runAvg.report.atkAmmoSpent,
    warnings,
  };
}
