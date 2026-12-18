import { TERRAIN_MOVE_COST, isRaiderOwner } from './constants';
import { computeDetection, type DetectionInfo } from './combat';
import { getUnitModel } from './design';
import { getNeighbors, getRoadEdgeTier, hexKey } from './hexMath';
import type { GameState, HexTile, RoadTier, Unit, UnitModel } from './types';

function getStepCost(
  fromTile: HexTile,
  toTile: HexTile,
  roadEdges?: Record<string, RoadTier>
): number {
  let stepCost = TERRAIN_MOVE_COST[toTile.terrain];
  const linkRoad = getRoadEdgeTier(roadEdges, fromTile.x, fromTile.y, toTile.x, toTile.y);
  if (linkRoad >= 2) stepCost = 0.5;
  else if (linkRoad === 1) stepCost = Math.min(stepCost, 1);
  return stepCost;
}

function isTilePassableForUnit(
  unit: Unit,
  model: UnitModel,
  tile: HexTile
): boolean {
  if (TERRAIN_MOVE_COST[tile.terrain] > 9) return false;
  if (model.kind === 'vehicle' && tile.terrain === 4) return false;
  return true;
}

interface Occupancy {
  friendly: Set<string>;
  /** Every enemy-occupied hex, detected or not. Units can never pass through these. */
  enemy: Set<string>;
  /** Detected enemy hexes: cannot even be entered (hidden ones allow an ambush). */
  detectedEnemy: Set<string>;
  raiderCityBlocks: Set<string> | null;
}

function buildOccupancy(
  state: GameState,
  unit: Unit,
  detMap: Map<number, DetectionInfo>
): Occupancy {
  const friendly = new Set<string>();
  const enemy = new Set<string>();
  const detectedEnemy = new Set<string>();
  for (const other of state.units) {
    if (other.carriedBy !== null) continue;
    if (other.id === unit.id) continue;
    const k = hexKey(other.x, other.y);
    if (other.owner === unit.owner) {
      friendly.add(k);
    } else {
      enemy.add(k);
      if ((detMap.get(other.id)?.level ?? 0) >= 1) {
        detectedEnemy.add(k);
      }
    }
  }
  const raiderCityBlocks =
    isRaiderOwner(unit.owner)
      ? new Set(state.cities.map((c) => hexKey(c.x, c.y)))
      : null;
  return { friendly, enemy, detectedEnemy, raiderCityBlocks };
}

export function computeUnitReach(
  state: GameState,
  unit: Unit,
  detectionMap?: Map<number, DetectionInfo>
): Map<string, number> {
  if (unit.carriedBy !== null) return new Map();
  const model = getUnitModel(state, unit);
  if (model.fuelPerMove > 0 && unit.fuel <= 0.01) return new Map();
  if (unit.mv <= 0) return new Map();

  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const { friendly, enemy, detectedEnemy, raiderCityBlocks } = buildOccupancy(state, unit, detMap);

  const startKey = hexKey(unit.x, unit.y);
  const best = new Map<string, number>([[startKey, unit.mv]]);
  const queue: [number, number, number][] = [[unit.x, unit.y, unit.mv]];

  while (queue.length > 0) {
    queue.sort((a, b) => b[2] - a[2]);
    const [cx, cy, mv] = queue.shift()!;
    const cKey = hexKey(cx, cy);
    if ((best.get(cKey) ?? -1) > mv + 1e-9) continue;

    const fromTile = state.tiles[cy * state.width + cx];
    const fromIsStart = cKey === startKey;

    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nKey = hexKey(nx, ny);
      if (nKey === startKey) continue;
      if (detectedEnemy.has(nKey)) continue;
      if (raiderCityBlocks?.has(nKey)) continue;
      const toTile = state.tiles[ny * state.width + nx];
      if (!isTilePassableForUnit(unit, model, toTile)) continue;

      const stepCost = getStepCost(fromTile, toTile, state.roadEdges);
      const rem = mv - stepCost;
      if (rem < -0.001 && !fromIsStart) continue;
      const clampedRem = Math.max(0, Number(rem.toFixed(2)));
      if ((best.get(nKey) ?? -1) < clampedRem) {
        best.set(nKey, clampedRem);
        // Occupied hexes may only be entered as a final destination:
        // friendly ones for stacking, hidden enemy ones for an ambush.
        // They are never pushed into the queue, so units cannot pass through them.
        if (!friendly.has(nKey) && !enemy.has(nKey)) {
          queue.push([nx, ny, clampedRem]);
        }
      }
    }
  }

  best.delete(startKey);
  return best;
}

/**
 * Finds a legal path of hexes from the unit's current hex to the target hex.
 * The path respects terrain, unit blocking (units cannot be jumped over) and
 * allows ending on a friendly-occupied hex. AP/fuel limits are intentionally
 * not applied here so the same path can be used for hover arrows beyond AP.
 */
export function findUnitPath(
  state: GameState,
  unit: Unit,
  targetX: number,
  targetY: number,
  detectionMap?: Map<number, DetectionInfo>
): [number, number][] | null {
  if (unit.carriedBy !== null) return null;
  if (
    targetX < 0 ||
    targetY < 0 ||
    targetX >= state.width ||
    targetY >= state.height
  ) {
    return null;
  }

  const startX = unit.x;
  const startY = unit.y;
  const startKey = hexKey(startX, startY);
  const targetKey = hexKey(targetX, targetY);
  if (startKey === targetKey) return [[startX, startY]];

  const model = getUnitModel(state, unit);
  const detMap = detectionMap ?? computeDetection(state, unit.owner);
  const { friendly, enemy, detectedEnemy, raiderCityBlocks } = buildOccupancy(state, unit, detMap);

  const targetTile = state.tiles[targetY * state.width + targetX];
  if (!targetTile || !isTilePassableForUnit(unit, model, targetTile)) return null;
  if (detectedEnemy.has(targetKey) || raiderCityBlocks?.has(targetKey)) return null;

  const dist = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number, number][] = [[startX, startY, 0]];

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const cKey = hexKey(cx, cy);
    if ((dist.get(cKey) ?? Infinity) < cost - 1e-9) continue;
    if (cKey === targetKey) break;

    const fromTile = state.tiles[cy * state.width + cx];
    for (const [nx, ny] of getNeighbors(cx, cy, state.width, state.height)) {
      const nKey = hexKey(nx, ny);
      if (nKey === startKey) continue;
      if (detectedEnemy.has(nKey)) continue;
      if (raiderCityBlocks?.has(nKey)) continue;
      const occupied = friendly.has(nKey) || enemy.has(nKey);
      // Occupied hexes can only be entered as the final destination (friendly stack
      // or hidden enemy ambush), never traversed on the way to another hex.
      if (occupied && nKey !== targetKey) continue;
      const toTile = state.tiles[ny * state.width + nx];
      if (!isTilePassableForUnit(unit, model, toTile)) continue;

      const nextCost = cost + getStepCost(fromTile, toTile, state.roadEdges);
      if (nextCost < (dist.get(nKey) ?? Infinity) - 1e-9) {
        dist.set(nKey, nextCost);
        prev.set(nKey, [cx, cy]);
        if (!occupied) {
          queue.push([nx, ny, nextCost]);
        }
      }
    }
  }

  if (!prev.has(targetKey)) return null;
  const path: [number, number][] = [];
  let cur: [number, number] | null = [targetX, targetY];
  while (cur) {
    path.push(cur);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }
  path.reverse();
  return path;
}

export interface UnitMoveArrow {
  unitId: number;
  path: [number, number][];
  /** Whether each path segment (path[i] -> path[i+1]) is within reach. */
  segmentReachable: boolean[];
}

export function computeUnitMoveArrow(
  state: GameState,
  unit: Unit,
  targetX: number,
  targetY: number,
  detectionMap?: Map<number, DetectionInfo>
): UnitMoveArrow | null {
  if (unit.carriedBy !== null) return null;
  const path = findUnitPath(state, unit, targetX, targetY, detectionMap);
  if (!path || path.length < 2) return null;
  const reach = computeUnitReach(state, unit, detectionMap);
  const segmentReachable: boolean[] = [];
  for (let i = 1; i < path.length; i++) {
    segmentReachable.push(reach.has(hexKey(path[i][0], path[i][1])));
  }
  return { unitId: unit.id, path, segmentReachable };
}
