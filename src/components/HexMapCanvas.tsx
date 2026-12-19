import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import {
  FACTION_COLORS,
  HEX_BUILDING_DEFS,
  HQ_MAX_ATTACHED,
  RAW_RESOURCE_META,
  getFactionColor,
  getRaiderFillColor,
  isRaiderOwner,
} from '../game/constants';
import {
  drawNatoUnitCounter,
  drawNatoUnknownCounter,
  drawResourceIcon,
  drawStaffCityIcon,
} from './mapIcons';
import {
  buildStylizedTerrainCache,
  drawStylizedTerrain,
  type StylizedTerrainCache,
} from './terrainRenderer';
import { buildRiverNetwork, drawSatelliteRivers, type RiverNetworkCache } from './satelliteRivers';
import { computeDetection, deterministicUnitHash, isUnitExposed } from '../game/combat';
import { getUnitModel, roundToStep } from '../game/design';
import { ruinsTotal } from '../game/economy';
import type { UnitMoveArrow } from '../game/movement';
import {
  DIRS_ODD_R,
  EDGE_TO_DIR,
  getNeighbors,
  getRoadEdgeTier,
  hasAnyRoadEdge,
  HEX_SIZE,
  hexCenter,
  hexKey,
  riverEdgeKey,
  wrapDeltaX,
  wrapWorldWidth,
  wrapX,
} from '../game/hexMath';
import type {
  GameState,
  LogisticsSnapshot,
  MapLayerMode,
  RoadTier,
  Unit,
} from '../game/types';

interface HexMapCanvasProps {
  state: GameState;
  layer: MapLayerMode;
  viewerFaction: number;
  canAct: boolean;
  visible: Set<string>;
  logistics: LogisticsSnapshot;
  selectedHex: [number, number] | null;
  selectedUnitIds: number[];
  reachable: Map<string, number> | null;
  targets: Set<number> | null;
  moveArrows?: UnitMoveArrow[];
  roadPreviewPath?: [number, number][] | null;
  disableBoxSelect?: boolean;
  focusHex?: { x: number; y: number; seq: number } | null;
  onHexClick: (x: number, y: number, shiftKey?: boolean) => void;
  onBoxSelect?: (unitIds: number[], append: boolean) => void;
  onHexRightClick?: (x: number, y: number, clientX: number, clientY: number) => void;
  onHexHover?: (hex: [number, number] | null) => void;
  onAttachUnit?: (unitId: number, hqId: number) => void;
}

const HEX_COS = Array.from({ length: 6 }, (_, i) => Math.cos((Math.PI / 180) * (60 * i - 30)));
const HEX_SIN = Array.from({ length: 6 }, (_, i) => Math.sin((Math.PI / 180) * (60 * i - 30)));

function addHexSubpath(
  target: CanvasPath,
  cx: number,
  cy: number,
  size: number
): void {
  target.moveTo(cx + size * HEX_COS[0], cy + size * HEX_SIN[0]);
  for (let i = 1; i < 6; i++) {
    target.lineTo(cx + size * HEX_COS[i], cy + size * HEX_SIN[i]);
  }
  target.closePath();
}

function drawHexPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number
): void {
  ctx.beginPath();
  addHexSubpath(ctx, cx, cy, size);
}

function drawRoadLink(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tier: RoadTier,
  bottleneck: boolean,
  logisticsMode: boolean
): void {
  ctx.save();
  ctx.lineCap = 'round';

  if (logisticsMode) {
    ctx.strokeStyle = bottleneck ? '#EF4444' : tier === 3 ? '#38BDF8' : '#22C55E';
    ctx.lineWidth = tier === 3 ? 5 : tier === 2 ? 4 : 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (tier === 1) {
    ctx.strokeStyle = '#9A7B4F';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (tier === 2) {
    ctx.strokeStyle = '#1E252D';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = '#E08A3C';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  } else if (tier === 3) {
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }
  ctx.restore();
}

interface UnitAnim {
  centers: [number, number][];
  startTime: number;
  duration: number;
}

function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function buildUnwrappedCenters(
  path: [number, number][],
  wrapW: number
): [number, number][] {
  const centers: [number, number][] = [];
  for (let i = 0; i < path.length; i++) {
    const [rawX, rawY] = hexCenter(path[i][0], path[i][1]);
    if (i === 0) {
      centers.push([rawX, rawY]);
    } else {
      const prevX = centers[i - 1][0];
      centers.push([prevX + wrapDeltaX(rawX - prevX, wrapW), rawY]);
    }
  }
  return centers;
}

export const HexMapCanvas: React.FC<HexMapCanvasProps> = ({
  state,
  layer,
  viewerFaction,
  canAct,
  visible,
  logistics,
  selectedHex,
  selectedUnitIds,
  reachable,
  targets,
  moveArrows,
  roadPreviewPath,
  disableBoxSelect = false,
  focusHex,
  onHexClick,
  onBoxSelect,
  onHexRightClick,
  onHexHover,
  onAttachUnit,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, y: 0, z: 1 });
  const dragRef = useRef<{
    x: number;
    y: number;
    cx: number;
    cy: number;
    button: number;
    canPan: boolean;
    moved: boolean;
  } | null>(null);
  const boxSelectRef = useRef<{
    startPx: number;
    startPy: number;
    curPx: number;
    curPy: number;
    startClientX: number;
    startClientY: number;
    shiftKey: boolean;
    moved: boolean;
  } | null>(null);
  const hqDragRef = useRef<{
    unitId: number;
    fromX: number;
    fromY: number;
    startX: number;
    startY: number;
    curWx: number;
    curWy: number;
    moved: boolean;
  } | null>(null);
  const lastDimsRef = useRef<string>('');
  const drawRef = useRef<() => void>(() => {});
  const unitAnimsRef = useRef<Map<number, UnitAnim>>(new Map());
  const prevUnitPosRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const animRafRef = useRef<number | null>(null);
  const terrainCacheRef = useRef<StylizedTerrainCache | null>(null);
  const riverCacheRef = useRef<RiverNetworkCache | null>(null);
  const [renderTick, setRenderTick] = useState(0);
  const [isPanning, setIsPanning] = useState(false);

  const normalizeCamX = useCallback(
    (rawX: number, z: number) => {
      const periodPx = wrapWorldWidth(state.width) * z;
      if (periodPx <= 0) return rawX;
      return (((rawX % periodPx) + periodPx) % periodPx) - periodPx;
    },
    [state.width]
  );

  const clampCamY = useCallback(
    (rawY: number, z: number) => {
      const cv = canvasRef.current;
      if (!cv) return rawY;
      const h = cv.clientHeight;
      const mapH = state.height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
      const minY = h * 0.2 - mapH * z;
      const maxY = h * 0.8;
      return Math.max(minY, Math.min(maxY, rawY));
    },
    [state.height]
  );

  const fitCamera = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w <= 0 || h <= 0) return;
    const mapW = wrapWorldWidth(state.width);
    const mapH = state.height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;
    const z = Math.max(0.45, Math.min(w / mapW, h / mapH, 1.55) * 0.94);
    camRef.current = {
      z,
      x: normalizeCamX((w - mapW * z) / 2, z),
      y: (h - mapH * z) / 2,
    };
    setRenderTick((t) => t + 1);
  }, [state.width, state.height, normalizeCamX]);

  useEffect(() => {
    const key = `${state.width}x${state.height}-${state.config.seed}`;
    if (lastDimsRef.current !== key) {
      lastDimsRef.current = key;
      fitCamera();
    }
  }, [state.width, state.height, state.config.seed, fitCamera]);

  useEffect(() => {
    if (!focusHex) return;
    const cv = canvasRef.current;
    if (!cv) return;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w <= 0 || h <= 0) return;
    const [cx, cy] = hexCenter(focusHex.x, focusHex.y);
    const cam = camRef.current;
    camRef.current = {
      ...cam,
      x: normalizeCamX(w / 2 - cx * cam.z, cam.z),
      y: clampCamY(h / 2 - cy * cam.z, cam.z),
    };
    setRenderTick((t) => t + 1);
  }, [focusHex, normalizeCamX, clampCamY]);

  const draw = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const dp = window.devicePixelRatio || 1;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w === 0 || h === 0) return;

    const targetW = Math.round(w * dp);
    const targetH = Math.round(h * dp);
    if (cv.width !== targetW || cv.height !== targetH) {
      cv.width = targetW;
      cv.height = targetH;
    }

    const ctx = cv.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#20303E';
    ctx.fillRect(0, 0, cv.width, cv.height);

    const cam = camRef.current;
    ctx.setTransform(dp * cam.z, 0, 0, dp * cam.z, dp * cam.x, dp * cam.y);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    const wrapW = wrapWorldWidth(state.width);
    const margin = HEX_SIZE * 3;
    const visMinWx = (0 - cam.x) / cam.z - margin;
    const visMaxWx = (w - cam.x) / cam.z + margin;
    const minK = Math.floor((visMinWx - wrapW - HEX_SIZE * 2) / wrapW);
    const maxK = Math.ceil((visMaxWx + HEX_SIZE * 2) / wrapW);
    const shifts: number[] = [];
    for (let k = minK - 1; k <= maxK + 1; k++) {
      shifts.push(k * wrapW);
    }

    // 1. Unified Stylized Physical Terrain (mipmap LOD far, live vector contours + tree sprites close)
    let terrainHash = 2166136261;
    for (let i = 0; i < state.tiles.length; i++) {
      terrainHash = Math.imul(terrainHash ^ state.tiles[i].terrain, 16777619);
    }
    const cacheKey = `${state.config.seed}|${state.width}|${state.height}|${terrainHash >>> 0}|v2`;
    let terrainCache = terrainCacheRef.current;
    if (!terrainCache || terrainCache.key !== cacheKey) {
      terrainCache = buildStylizedTerrainCache(state, cacheKey);
      terrainCacheRef.current = terrainCache;
    }

    drawStylizedTerrain(ctx, terrainCache, shifts, visMinWx, visMaxWx, cam.z * dp);

    // 1.1 Batched Dynamic Overlays (fog, layer tints, reachable highlights, subtle hex grid)
    let hasFog = false;
    const fogPath = new Path2D();
    const resDimPath = layer === 'resources' ? new Path2D() : null;
    let hasResDim = false;
    const reachPath = reachable && reachable.size > 0 ? new Path2D() : null;
    let hasReach = false;
    const visGridPath = new Path2D();
    const fogGridPath = new Path2D();
    let hasVisGrid = false;
    let hasFogGrid = false;

    for (const tile of state.tiles) {
      const k = hexKey(tile.x, tile.y);
      const isVis = visible.has(k);
      const [baseCx, cy] = hexCenter(tile.x, tile.y);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        if (!isVis) {
          addHexSubpath(fogPath, cx, cy, HEX_SIZE + 0.05);
          hasFog = true;
          addHexSubpath(fogGridPath, cx, cy, HEX_SIZE - 0.15);
          hasFogGrid = true;
        } else {
          addHexSubpath(visGridPath, cx, cy, HEX_SIZE - 0.15);
          hasVisGrid = true;

          if (
            resDimPath &&
            !tile.deposit &&
            tile.terrain !== 2 &&
            ruinsTotal(tile.ruins) <= 0
          ) {
            addHexSubpath(resDimPath, cx, cy, HEX_SIZE + 0.05);
            hasResDim = true;
          } else if (layer === 'territory') {
            if (tile.owner >= 0) {
              drawHexPath(ctx, cx, cy, HEX_SIZE - 0.15);
              ctx.fillStyle = FACTION_COLORS[tile.owner] + '38';
              ctx.fill();
            }
            const logi = logistics.hexes[k];
            if (tile.owner === viewerFaction && logi?.inSupply) {
              drawHexPath(ctx, cx, cy, HEX_SIZE - 0.15);
              ctx.fillStyle = 'rgba(255, 255, 255, 0.05)';
              ctx.fill();
            }
          } else if (layer === 'logistics') {
            drawHexPath(ctx, cx, cy, HEX_SIZE - 0.15);
            const logi = logistics.hexes[k];
            if (tile.owner === viewerFaction && logi) {
              if (logi.supplyRouteCut) {
                ctx.fillStyle = 'rgba(239, 68, 68, 0.36)';
              } else if (logi.availableLis > 0) {
                ctx.fillStyle = logi.isBottleneck
                  ? 'rgba(239, 68, 68, 0.36)'
                  : (logi.loadRatio ?? 0) >= 0.75 || logi.efficiency < 0.9
                    ? 'rgba(245, 158, 11, 0.30)'
                    : logi.inSupply
                      ? 'rgba(56, 189, 248, 0.22)'
                      : 'rgba(34, 197, 94, 0.20)';
              } else if (logi.inSupply) {
                ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
              } else {
                ctx.fillStyle = 'rgba(10, 14, 18, 0.54)';
              }
              ctx.fill();
            } else if (logi?.inSupply) {
              ctx.fillStyle = 'rgba(56, 189, 248, 0.18)';
              ctx.fill();
            } else {
              ctx.fillStyle = 'rgba(6, 9, 13, 0.46)';
              ctx.fill();
            }
          }
        }

        if (reachPath && reachable?.has(k)) {
          addHexSubpath(reachPath, cx, cy, HEX_SIZE - 0.15);
          hasReach = true;
        }
      }
    }

    if (hasFog) {
      ctx.fillStyle = 'rgba(12, 18, 24, 0.56)';
      ctx.fill(fogPath);
    }
    if (resDimPath && hasResDim) {
      ctx.fillStyle = 'rgba(12, 18, 24, 0.46)';
      ctx.fill(resDimPath);
    }
    if (reachPath && hasReach) {
      ctx.fillStyle = 'rgba(224, 138, 60, 0.34)';
      ctx.fill(reachPath);
    }
    if (hasFogGrid) {
      ctx.strokeStyle = 'rgba(18, 26, 30, 0.24)';
      ctx.lineWidth = 0.65;
      ctx.stroke(fogGridPath);
    }
    if (hasVisGrid) {
      ctx.strokeStyle =
        layer === 'terrain' ? 'rgba(20, 28, 30, 0.17)' : 'rgba(16, 22, 26, 0.36)';
      ctx.lineWidth = layer === 'terrain' ? 0.55 : 0.78;
      ctx.stroke(visGridPath);
    }

    // 1.5 Satellite-Style Rivers (meandering, variable width, micro-branches & estuaries)
    const riverEdgeSet = new Set(state.riverEdges ?? []);
    if (state.riverEdges && state.riverEdges.length > 0) {
      const rKey = `${state.config.seed}|${state.width}|${state.height}|${state.riverEdges.length}|${state.riverEdges[0] ?? ''}|${state.riverEdges[state.riverEdges.length - 1] ?? ''}`;
      let riverNet = riverCacheRef.current;
      if (!riverNet || riverNet.key !== rKey) {
        riverNet = buildRiverNetwork(
          state.riverEdges,
          state.tiles,
          state.width,
          state.height,
          state.config.seed
        );
        riverCacheRef.current = riverNet;
      }
      drawSatelliteRivers(ctx, riverNet, visible, shifts, visMinWx, visMaxWx);
    }

    // 1.6 Crisp Country Outer Borders (inset along river edges so both river & border stay crisp)
    for (const tile of state.tiles) {
      if (tile.owner < 0) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k) && tile.owner !== viewerFaction) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const dirs = DIRS_ODD_R[tile.y & 1];

      for (let edge = 0; edge < 6; edge++) {
        const [dx, dy] = dirs[EDGE_TO_DIR[edge]];
        const nx = wrapX(tile.x + dx, state.width);
        const ny = tile.y + dy;
        const outOfBounds = ny < 0 || ny >= state.height;
        const neighborOwner = outOfBounds
          ? -2
          : state.tiles[ny * state.width + nx].owner;
        if (neighborOwner === tile.owner) continue;

        const onRiverEdge = !outOfBounds && riverEdgeSet.has(riverEdgeKey(tile.x, tile.y, nx, ny));
        const borderR = onRiverEdge ? HEX_SIZE - 3.6 : HEX_SIZE - 2.1;

        const a1 = (Math.PI / 180) * (60 * edge - 30);
        const a2 = (Math.PI / 180) * (60 * ((edge + 1) % 6) - 30);
        const ox1 = borderR * Math.cos(a1);
        const oy1 = borderR * Math.sin(a1);
        const ox2 = borderR * Math.cos(a2);
        const oy2 = borderR * Math.sin(a2);

        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          const x1 = cx + ox1;
          const y1 = cy + oy1;
          const x2 = cx + ox2;
          const y2 = cy + oy2;

          ctx.save();
          ctx.lineCap = 'round';
          ctx.strokeStyle = 'rgba(15, 20, 25, 0.9)';
          ctx.lineWidth = onRiverEdge ? 3.8 : 4.2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          ctx.strokeStyle = FACTION_COLORS[tile.owner];
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 1.65 White-and-Red Dashed Perimeter around Impassable Mountains (terrain === 6)
    // Drawn strictly along outer edges separating impassable ridges from non-ridge hexes,
    // never between two adjacent impassable mountain hexes.
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    const impassableSegs: [number, number, number, number][] = [];
    for (const tile of state.tiles) {
      if (tile.terrain !== 6) continue;
      const tileVis = visible.has(hexKey(tile.x, tile.y));
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const dirs = DIRS_ODD_R[tile.y & 1];

      for (let edge = 0; edge < 6; edge++) {
        const [dx, dy] = dirs[EDGE_TO_DIR[edge]];
        const nx = wrapX(tile.x + dx, state.width);
        const ny = tile.y + dy;
        const outOfBounds = ny < 0 || ny >= state.height;
        if (outOfBounds) continue;
        const nt = state.tiles[ny * state.width + nx];
        if (nt.terrain === 6) continue; // Do not draw between two impassable mountain hexes
        if (!tileVis && !visible.has(hexKey(nx, ny))) continue;

        const onRiverEdge = riverEdgeSet.has(riverEdgeKey(tile.x, tile.y, nx, ny));
        const borderR = onRiverEdge ? HEX_SIZE - 3.2 : HEX_SIZE - 1.35;
        const next = (edge + 1) % 6;
        const ox1 = borderR * HEX_COS[edge];
        const oy1 = borderR * HEX_SIN[edge];
        const ox2 = borderR * HEX_COS[next];
        const oy2 = borderR * HEX_SIN[next];

        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          impassableSegs.push([cx + ox1, cy + oy1, cx + ox2, cy + oy2]);
        }
      }
    }
    if (impassableSegs.length > 0) {
      const traceImpassable = () => {
        ctx.beginPath();
        for (const [x1, y1, x2, y2] of impassableSegs) {
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
      };

      // Subtle faint dark backing so thin translucent dashes remain legible over snow & dark terrain
      ctx.strokeStyle = 'rgba(8, 10, 14, 0.24)';
      ctx.lineWidth = 1.6;
      ctx.setLineDash([]);
      traceImpassable();
      ctx.stroke();

      // Thin semi-transparent alternating white dashes (offset avoids pink alpha overlap)
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.46)';
      ctx.lineWidth = 1.0;
      ctx.setLineDash([4.75, 4.75]);
      ctx.lineDashOffset = 4.75;
      traceImpassable();
      ctx.stroke();

      // Thin semi-transparent alternating red dashes (~3 red + 3 white per edge)
      ctx.strokeStyle = 'rgba(220, 38, 38, 0.48)';
      ctx.lineWidth = 1.0;
      ctx.setLineDash([4.75, 4.75]);
      ctx.lineDashOffset = 0;
      traceImpassable();
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    // 1.7 Subtle Internal Region Borders in Territory Layer
    if (layer === 'territory') {
      for (const tile of state.tiles) {
        if (!tile.regionCityId) continue;
        const k = hexKey(tile.x, tile.y);
        // Neutral city regions are public geography: keep their borders visible even through fog.
        if (tile.owner !== -1 && !visible.has(k) && tile.owner !== viewerFaction) continue;
        const [baseCx, cy] = hexCenter(tile.x, tile.y);
        const dirs = DIRS_ODD_R[tile.y & 1];

        for (let edge = 0; edge < 6; edge++) {
          const [dx, dy] = dirs[EDGE_TO_DIR[edge]];
          const nx = wrapX(tile.x + dx, state.width);
          const ny = tile.y + dy;
          if (ny < 0 || ny >= state.height) continue;
          const nt = state.tiles[ny * state.width + nx];
          if (nt.owner !== tile.owner || !nt.regionCityId || nt.regionCityId === tile.regionCityId) {
            continue;
          }
          const onRiverEdge = riverEdgeSet.has(riverEdgeKey(tile.x, tile.y, nx, ny));
          const borderR = onRiverEdge ? HEX_SIZE - 3.6 : HEX_SIZE - 2.5;
          const a1 = (Math.PI / 180) * (60 * edge - 30);
          const a2 = (Math.PI / 180) * (60 * ((edge + 1) % 6) - 30);
          const ox1 = borderR * Math.cos(a1);
          const oy1 = borderR * Math.sin(a1);
          const ox2 = borderR * Math.cos(a2);
          const oy2 = borderR * Math.sin(a2);

          for (const shiftX of shifts) {
            const cx = baseCx + shiftX;
            if (cx < visMinWx || cx > visMaxWx) continue;
            ctx.save();
            ctx.strokeStyle = 'rgba(230, 237, 243, 0.55)';
            ctx.lineWidth = 0.9;
            ctx.setLineDash([]);
            ctx.beginPath();
            ctx.moveTo(cx + ox1, cy + oy1);
            ctx.lineTo(cx + ox2, cy + oy2);
            ctx.stroke();
            ctx.restore();
          }
        }
      }
    }

    // 2. Road Network Links (strictly explicit edges only — no automatic neighbor connections)
    const drawnRoadEdges = new Set<string>();
    if (state.roadEdges) {
      for (const [ek, tier] of Object.entries(state.roadEdges)) {
        if (tier <= 0 || drawnRoadEdges.has(ek)) continue;
        drawnRoadEdges.add(ek);
        const [aPart, bPart] = ek.split('|');
        const [ax, ay] = aPart.split(',').map(Number);
        const [bx, by] = bPart.split(',').map(Number);
        const kA = hexKey(ax, ay);
        const kB = hexKey(bx, by);
        if (!visible.has(kA) && !visible.has(kB)) continue;
        const [baseAx, ayPx] = hexCenter(ax, ay);
        const [rawBx, byPx] = hexCenter(bx, by);
        const dx = wrapDeltaX(rawBx - baseAx, wrapW);
        const bottleneck = Boolean(logistics.hexes[kA]?.isBottleneck || logistics.hexes[kB]?.isBottleneck);

        for (const shiftX of shifts) {
          const cx = baseAx + shiftX;
          if (Math.max(cx, cx + dx) < visMinWx || Math.min(cx, cx + dx) > visMaxWx) continue;
          drawRoadLink(ctx, cx, ayPx, cx + dx, byPx, tier, bottleneck, layer === 'logistics');
        }
      }
    }
    // Isolated road hubs without any explicit edge yet
    for (const tile of state.tiles) {
      if (tile.road === 0) continue;
      if (hasAnyRoadEdge(state.roadEdges, tile.x, tile.y, state.width, state.height)) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;
        ctx.fillStyle = tile.road === 3 ? '#E2E8F0' : tile.road === 2 ? '#E08A3C' : '#9A7B4F';
        ctx.beginPath();
        ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2.2 Road Construction Blueprints (strictly explicit roadConnectTo links)
    for (const tile of state.tiles) {
      const rp = tile.roadProject;
      if (!rp) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k) && rp.faction !== viewerFaction) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const logi = logistics.hexes[k];
      const hasDelivery = rp.engineerCarried || (logi?.storageDeliveryLis ?? 0) > 0 || rp.materialsDelivered >= rp.materialsTotal;

      const projLinks: { dx: number; ncy: number }[] = [];
      for (const [nx, ny] of rp.roadConnectTo ?? []) {
        if (getRoadEdgeTier(state.roadEdges, tile.x, tile.y, nx, ny) >= (rp.targetRoad ?? 1)) continue;
        const [rawNcx, ncy] = hexCenter(nx, ny);
        projLinks.push({ dx: wrapDeltaX(rawNcx - baseCx, wrapW), ncy });
      }

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        const minLinkX = projLinks.reduce((m, pl) => Math.min(m, cx + pl.dx), cx);
        const maxLinkX = projLinks.reduce((m, pl) => Math.max(m, cx + pl.dx), cx);
        if (maxLinkX < visMinWx || minLinkX > visMaxWx) continue;

        ctx.save();
        ctx.strokeStyle = hasDelivery ? '#F59E0B' : '#EF4444';
        ctx.lineWidth = 2.6;
        ctx.setLineDash([4, 3]);
        ctx.lineCap = 'round';

        if (projLinks.length > 0) {
          for (const pl of projLinks) {
            ctx.beginPath();
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + pl.dx, pl.ncy);
            ctx.stroke();
          }
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, 6, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        ctx.fillStyle = '#0F1419';
        ctx.beginPath();
        ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = hasDelivery ? '#F59E0B' : '#EF4444';
        ctx.beginPath();
        ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }

    // 2.5 Road Dragging Preview Path
    if (roadPreviewPath && roadPreviewPath.length > 0) {
      const unwrappedPath: [number, number][] = [];
      for (let i = 0; i < roadPreviewPath.length; i++) {
        const [rx, ry] = hexCenter(roadPreviewPath[i][0], roadPreviewPath[i][1]);
        if (i === 0) {
          unwrappedPath.push([rx, ry]);
        } else {
          const prevX = unwrappedPath[i - 1][0];
          unwrappedPath.push([prevX + wrapDeltaX(rx - prevX, wrapW), ry]);
        }
      }

      ctx.save();
      for (const [px, py] of roadPreviewPath) {
        const [baseCx, cy] = hexCenter(px, py);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          drawHexPath(ctx, cx, cy, HEX_SIZE - 2);
          ctx.fillStyle = 'rgba(224, 138, 60, 0.25)';
          ctx.fill();
        }
      }
      if (unwrappedPath.length > 1) {
        ctx.strokeStyle = '#E08A3C';
        ctx.lineWidth = 4;
        ctx.setLineDash([6, 4]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        for (let k = minK - 1; k <= maxK + 1; k++) {
          const shiftX = k * wrapW;
          ctx.beginPath();
          unwrappedPath.forEach(([ux, uy], i) => {
            if (i === 0) ctx.moveTo(ux + shiftX, uy);
            else ctx.lineTo(ux + shiftX, uy);
          });
          ctx.stroke();
        }
      }
      ctx.restore();
    }

    // 3. Resource Deposits (compact readable vector pictograms)
    for (const tile of state.tiles) {
      if (!tile.deposit) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const meta = RAW_RESOURCE_META[tile.deposit.type];
      const isResourcesLayer = layer === 'resources';
      const depleted = tile.deposit.reserves <= 0;

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        const bx = isResourcesLayer ? cx : cx - 12;
        const by = isResourcesLayer ? cy - 3 : cy - 11;
        const rad = isResourcesLayer ? 9.4 : 6.4;

        drawResourceIcon(ctx, tile.deposit.type, bx, by, rad, depleted, meta.color);

        if (isResourcesLayer) {
          const stars = depleted ? '0' : 'I'.repeat(tile.deposit.richness);
          const lbl = `${meta.symbol} ${stars}`;
          ctx.save();
          ctx.font = '600 7.5px "JetBrains Mono", monospace';
          const tw = ctx.measureText(lbl).width + 6;
          ctx.fillStyle = 'rgba(10, 14, 18, 0.88)';
          ctx.fillRect(cx - tw / 2, cy + 10.5, tw, 10.5);
          ctx.fillStyle = depleted ? '#64748B' : '#E6EDF3';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(lbl, cx, cy + 16);
          ctx.restore();
        }
      }
    }

    // 3.5 Ruins Markers (Diamond markers across all layers; pulsing ring for unexploited owned ruins)
    const cityKeys = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
    const pulsePhase = 0.5 + 0.5 * Math.sin(performance.now() / 320);
    for (const tile of state.tiles) {
      const rem = ruinsTotal(tile.ruins);
      if (rem <= 0 || !tile.ruins) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const isCityHex = cityKeys.has(k);
      const isRes = layer === 'resources';
      const sz = isRes && !isCityHex ? 12 : 8;

      const ratio = rem / Math.max(1, tile.ruins.maxTotal);
      const isHalfOrMore = ratio >= 0.5;
      const ringUnexploited =
        tile.owner === viewerFaction &&
        !tile.buildings.some((b) => b.type === 'recycler') &&
        !tile.buildingProjects.some((p) => p.buildingType === 'recycler');

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        const rx = isCityHex ? cx - 13 : isRes ? cx : cx + 11;
        const ry = isCityHex ? cy - 13 : isRes ? cy - 2 : cy - 11;

        ctx.save();
        if (ringUnexploited) {
          ctx.strokeStyle = `rgba(250, 204, 21, ${(0.35 + pulsePhase * 0.55).toFixed(2)})`;
          ctx.lineWidth = 1.5 + pulsePhase * 1.1;
          ctx.beginPath();
          ctx.arc(rx, ry, sz + 2.5 + pulsePhase * 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.fillStyle = isHalfOrMore ? '#1C1917' : '#161412';
        ctx.strokeStyle = isHalfOrMore ? '#FACC15' : '#92702A';
        ctx.lineWidth = isRes ? 2 : 1.4;
        ctx.beginPath();
        ctx.moveTo(rx, ry - sz);
        ctx.lineTo(rx + sz, ry);
        ctx.lineTo(rx, ry + sz);
        ctx.lineTo(rx - sz, ry);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = isHalfOrMore ? '#FACC15' : '#A1824A';
        ctx.font = isRes && !isCityHex
          ? '700 8.5px "JetBrains Mono", monospace'
          : '700 7px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('R', rx, ry + 0.5);

        if (isRes && !isCityHex) {
          ctx.fillStyle = isHalfOrMore ? '#FDE047' : '#A1824A';
          ctx.font = '600 8px "JetBrains Mono", monospace';
          ctx.fillText(`R ${Math.round(rem)}`, cx, cy + 16);
        }
        ctx.restore();
      }
    }

    // 4. Hex Buildings (Outside Cities, plus compact badge for city-hex Recyclers)
    for (const tile of state.tiles) {
      if (tile.buildings.length === 0) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const ownerColor = tile.owner >= 0 ? FACTION_COLORS[tile.owner] : '#94A3B8';
      const logi = logistics.hexes[k];
      const onCity = cityKeys.has(k);
      const count = tile.buildings.length;

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        if (count === 1) {
          const b = tile.buildings[0];
          const def = HEX_BUILDING_DEFS[b.type];
          const noNetwork =
            tile.owner === viewerFaction &&
            def.lisDemand > 0 &&
            (!logi || logi.availableLis <= 0);
          const isPrivate = b.ownership === 'private';
          const boxX = onCity ? cx + 6 : cx - 10;
          const boxY = onCity ? cy - 19 : cy + 3;

          ctx.save();
          ctx.fillStyle = b.paused ? '#334155' : isPrivate ? '#1C222B' : '#182028';
          ctx.strokeStyle = b.demolishPending
            ? '#EF4444'
            : noNetwork
              ? '#EF4444'
              : isPrivate
                ? '#FACC15'
                : ownerColor;
          ctx.lineWidth = 1.6;
          ctx.fillRect(boxX, boxY, 20, 11);
          ctx.strokeRect(boxX, boxY, 20, 11);

          const labelText =
            b.type === 'deep_extractor' && b.resource
              ? `∞${RAW_RESOURCE_META[b.resource].symbol}`
              : def.short;
          ctx.fillStyle = b.paused
            ? '#94A3B8'
            : b.type === 'deep_extractor' && b.resource
              ? RAW_RESOURCE_META[b.resource].color
              : isPrivate
                ? '#FEF08A'
                : '#E6EDF3';
          ctx.font =
            labelText.length > 3
              ? '700 6px "JetBrains Mono", monospace'
              : '700 7.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(labelText, boxX + 10, boxY + 5.8);

          for (let lv = 0; lv < b.level; lv++) {
            ctx.fillStyle = isPrivate ? '#FACC15' : '#E08A3C';
            ctx.fillRect(boxX + 1.5 + lv * 2.5, boxY - 2, 2, 2);
          }

          if (isPrivate) {
            ctx.fillStyle = '#FACC15';
            ctx.fillRect(boxX - 2, boxY - 2, 6, 6);
            ctx.fillStyle = '#0F1419';
            ctx.font = 'bold 5.5px sans-serif';
            ctx.fillText('Ч', boxX + 1, boxY + 1.3);
          }

          if (noNetwork) {
            ctx.fillStyle = '#EF4444';
            ctx.beginPath();
            ctx.arc(boxX + 21, boxY, 4.5, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#fff';
            ctx.font = 'bold 7px sans-serif';
            ctx.fillText('!', boxX + 21, boxY + 0.5);
          }
          ctx.restore();
        } else {
          const shown = count > 4 ? tile.buildings.slice(0, 3) : tile.buildings.slice(0, 4);
          const bw = 17;
          const bh = 10;
          const gapX = 2;
          const gapY = 3;
          const cols = 2;
          const totalW = cols * bw + gapX;
          const baseX = onCity ? cx + 3 : cx - totalW / 2;
          const baseY = onCity ? cy - 22 : count <= 2 ? cy + 3 : cy - 4;

          shown.forEach((b, idx) => {
            const def = HEX_BUILDING_DEFS[b.type];
            const noNetwork =
              tile.owner === viewerFaction &&
              def.lisDemand > 0 &&
              (!logi || logi.availableLis <= 0);
            const isPrivate = b.ownership === 'private';
            const col = idx % 2;
            const row = Math.floor(idx / 2);
            const boxX = baseX + col * (bw + gapX);
            const boxY = baseY + row * (bh + gapY);

            ctx.save();
            ctx.fillStyle = b.paused ? '#334155' : isPrivate ? '#1C222B' : '#182028';
            ctx.strokeStyle = b.demolishPending
              ? '#EF4444'
              : noNetwork
                ? '#EF4444'
                : isPrivate
                  ? '#FACC15'
                  : ownerColor;
            ctx.lineWidth = 1.4;
            ctx.fillRect(boxX, boxY, bw, bh);
            ctx.strokeRect(boxX, boxY, bw, bh);

            const labelText =
              b.type === 'deep_extractor' && b.resource
                ? `∞${RAW_RESOURCE_META[b.resource].symbol}`
                : def.short;
            ctx.fillStyle = b.paused
              ? '#94A3B8'
              : b.type === 'deep_extractor' && b.resource
                ? RAW_RESOURCE_META[b.resource].color
                : isPrivate
                  ? '#FEF08A'
                  : '#E6EDF3';
            ctx.font =
              labelText.length > 3
                ? '700 5.5px "JetBrains Mono", monospace'
                : '700 6.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(labelText, boxX + bw / 2, boxY + bh / 2 + 0.4);

            for (let lv = 0; lv < b.level; lv++) {
              ctx.fillStyle = isPrivate ? '#FACC15' : '#E08A3C';
              ctx.fillRect(boxX + 1 + lv * 2.3, boxY - 2, 1.8, 2);
            }

            if (isPrivate) {
              ctx.fillStyle = '#FACC15';
              ctx.fillRect(boxX - 1.5, boxY - 1.5, 5, 5);
              ctx.fillStyle = '#0F1419';
              ctx.font = 'bold 5px sans-serif';
              ctx.fillText('Ч', boxX + 1, boxY + 1.2);
            }

            if (noNetwork) {
              ctx.fillStyle = '#EF4444';
              ctx.beginPath();
              ctx.arc(boxX + bw, boxY, 3.6, 0, Math.PI * 2);
              ctx.fill();
              ctx.fillStyle = '#fff';
              ctx.font = 'bold 6px sans-serif';
              ctx.fillText('!', boxX + bw, boxY + 0.4);
            }
            ctx.restore();
          });

          if (count > 4) {
            const boxX = baseX + (bw + gapX);
            const boxY = baseY + (bh + gapY);
            ctx.save();
            ctx.fillStyle = '#182028';
            ctx.strokeStyle = ownerColor;
            ctx.lineWidth = 1.4;
            ctx.fillRect(boxX, boxY, bw, bh);
            ctx.strokeRect(boxX, boxY, bw, bh);
            ctx.fillStyle = '#E08A3C';
            ctx.font = '700 7px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(`+${count - 3}`, boxX + bw / 2, boxY + bh / 2 + 0.4);
            ctx.restore();
          }
        }
      }
    }

    // 4.5 Hex Building Construction / Upgrade Blueprints
    for (const tile of state.tiles) {
      if (tile.buildingProjects.length === 0) continue;
      const k = hexKey(tile.x, tile.y);
      const visTile = visible.has(k);
      const visibleProjs = tile.buildingProjects.filter(
        (bp) => bp.buildingType && (visTile || bp.faction === viewerFaction)
      );
      if (visibleProjs.length === 0) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      const logi = logistics.hexes[k];
      const hasBuildings = tile.buildings.length > 0;
      const onCity = cityKeys.has(k);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        visibleProjs.slice(0, 4).forEach((bp, idx) => {
          if (!bp.buildingType) return;
          const def = HEX_BUILDING_DEFS[bp.buildingType];
          const isPrivProj = bp.ownership === 'private';
          const stalled =
            !bp.fundedByPool &&
            bp.faction === viewerFaction &&
            (logi?.storageDeliveryLis ?? 0) <= 0 &&
            bp.materialsDelivered < bp.materialsTotal;
          const matPct =
            bp.materialsTotal > 0 ? Math.min(1, bp.materialsDelivered / bp.materialsTotal) : 1;

          const cols = visibleProjs.length > 1 ? 2 : 1;
          const col = idx % cols;
          const row = Math.floor(idx / cols);
          const bx = onCity
            ? visibleProjs.length === 1
              ? cx - 26
              : cx - 34 + col * 19
            : visibleProjs.length === 1
              ? cx - 10
              : cx - 20 + col * 21;
          const by = onCity
            ? cy - 22 + row * 14
            : (hasBuildings ? cy - 18 : cy + 3) - row * 14;

          ctx.save();
          ctx.fillStyle = 'rgba(15, 20, 25, 0.85)';
          ctx.strokeStyle = stalled ? '#EF4444' : isPrivProj ? '#FACC15' : '#F59E0B';
          ctx.lineWidth = 1.5;
          ctx.setLineDash([3, 2]);
          ctx.fillRect(bx, by, 20, 12);
          ctx.strokeRect(bx, by, 20, 12);
          ctx.setLineDash([]);

          ctx.fillStyle = stalled ? '#FCA5A5' : isPrivProj ? '#FEF08A' : '#FDE68A';
          ctx.font = '700 7.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(bp.kind === 'upgrade' ? `↑${bp.targetLevel}` : def.short, bx + 10, by + 5.5);

          ctx.fillStyle = '#1E293B';
          ctx.fillRect(bx + 1, by + 10, 18, 2);
          ctx.fillStyle = stalled ? '#EF4444' : isPrivProj ? '#FACC15' : '#22C55E';
          ctx.fillRect(bx + 1, by + 10, Math.round(18 * matPct), 2);
          ctx.restore();
        });
      }
    }

    // 5. Logistics Edges, Supply Zones, Bottlenecks, Cut Markers & Shipments Overlay
    if (layer === 'logistics') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      // 5.1 Edge Load & Cut Visualization
      for (const edge of Object.values(logistics.edges ?? {})) {
        const [ax, ay] = edge.a;
        const [bx, by] = edge.b;
        const [baseAx, ayPx] = hexCenter(ax, ay);
        const [rawBx, byPx] = hexCenter(bx, by);
        const dx = wrapDeltaX(rawBx - baseAx, wrapW);
        for (const shiftX of shifts) {
          const sx = baseAx + shiftX;
          const ex = sx + dx;
          if (Math.max(sx, ex) < visMinWx || Math.min(sx, ex) > visMaxWx) continue;
          ctx.save();
          ctx.lineCap = 'round';
          if (edge.cut) {
            ctx.strokeStyle = '#EF4444';
            ctx.lineWidth = 2.8;
            ctx.setLineDash([4, 3]);
          } else {
            ctx.strokeStyle =
              edge.bottleneck || edge.ratio >= 1
                ? '#EF4444'
                : edge.ratio >= 0.75
                  ? '#F59E0B'
                  : edge.load > 0
                    ? '#38BDF8'
                    : '#22C55E';
            ctx.lineWidth = Math.min(5.2, 1.8 + edge.ratio * 2.4);
          }
          ctx.beginPath();
          ctx.moveTo(sx, ayPx);
          ctx.lineTo(ex, byPx);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 5.2 Numerical LIS Capacity on Tiles
      for (const tile of state.tiles) {
        const k = hexKey(tile.x, tile.y);
        if (!visible.has(k) || tile.owner !== viewerFaction) continue;
        const logi = logistics.hexes[k];
        if (!logi || logi.availableLis <= 0) continue;
        if (
          tile.road === 0 &&
          tile.buildings.length === 0 &&
          !state.cities.some((c) => c.x === tile.x && c.y === tile.y)
        ) {
          continue;
        }
        const [baseCx, cy] = hexCenter(tile.x, tile.y);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.fillStyle = 'rgba(15, 20, 25, 0.85)';
          ctx.fillRect(cx - 13, cy - 17, 26, 11);
          ctx.fillStyle = logi.isBottleneck ? '#FCA5A5' : '#86EFAC';
          ctx.font = '700 8px "JetBrains Mono", monospace';
          ctx.fillText(`${logi.availableLis}`, cx, cy - 11.5);
        }
      }

      // 5.3 Non-City Supply Nodes (HQ, Depot, Outpost)
      for (const node of logistics.supplyNodes ?? []) {
        if (node.kind === 'city') continue;
        const k = hexKey(node.x, node.y);
        if (!visible.has(k)) continue;
        const [baseCx, cy] = hexCenter(node.x, node.y);
        const badge = node.kind === 'hq' ? 'Ш' : node.kind === 'depot' ? 'Д' : 'Ф';
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.fillStyle = '#0F1419';
          ctx.strokeStyle = node.connectedToNetwork ? '#38BDF8' : '#EF4444';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(cx + 12, cy - 12, 6, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = node.connectedToNetwork ? '#38BDF8' : '#FCA5A5';
          ctx.font = '700 7px "JetBrains Mono", monospace';
          ctx.fillText(badge, cx + 12, cy - 11.5);
        }
      }

      // 5.4 Bottleneck & Cut Route Markers
      for (const hk of logistics.bottleneckHexes ?? []) {
        if (!visible.has(hk)) continue;
        const [bx, by] = hk.split(',').map(Number);
        const [baseCx, cy] = hexCenter(bx, by);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(cx - 12, cy - 12, 5.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 7.5px sans-serif';
          ctx.fillText('!', cx - 12, cy - 11.5);
        }
      }
      for (const hk of logistics.cutHexes ?? []) {
        if (!visible.has(hk)) continue;
        const [bx, by] = hk.split(',').map(Number);
        const [baseCx, cy] = hexCenter(bx, by);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.moveTo(cx - 4, cy - 4);
          ctx.lineTo(cx + 4, cy + 4);
          ctx.moveTo(cx + 4, cy - 4);
          ctx.lineTo(cx - 4, cy + 4);
          ctx.stroke();
        }
      }

      // 5.5 Cargo Shipments in Transit
      for (const sh of state.cargoShipments ?? []) {
        if (sh.faction !== viewerFaction || sh.route.length === 0) continue;
        const [sx, sy] = sh.route[Math.min(sh.stepIndex, sh.route.length - 1)];
        const [baseCx, cy] = hexCenter(sx, sy);
        const color = sh.stalled
          ? '#EF4444'
          : sh.priority === 'critical'
            ? '#FACC15'
            : '#38BDF8';
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;
          const my = cy + 7;
          ctx.fillStyle = '#0F1419';
          ctx.strokeStyle = color;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.moveTo(cx, my - 5.5);
          ctx.lineTo(cx + 5.5, my);
          ctx.lineTo(cx, my + 5.5);
          ctx.lineTo(cx - 5.5, my);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = color;
          ctx.font = '700 6px "JetBrains Mono", monospace';
          ctx.fillText(sh.stalled ? '!' : 'Г', cx, my + 0.3);
        }
      }

      ctx.restore();
    }

    // 6. Cities (simple cartographic staff-map symbols)
    for (const city of state.cities) {
      const k = hexKey(city.x, city.y);
      const isVis = city.owner === viewerFaction || city.owner < 0 || visible.has(k);
      const [baseCx, cy] = hexCenter(city.x, city.y);
      const color = isVis && city.owner >= 0 ? FACTION_COLORS[city.owner] : '#64748B';
      const isUnreachableCity =
        layer === 'logistics' &&
        city.owner === viewerFaction &&
        Boolean(logistics.unreachableCities?.includes(city.id));

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        ctx.save();
        drawStaffCityIcon(ctx, cx, cy, color, city.isCapital);

        if (isUnreachableCity) {
          ctx.fillStyle = '#EF4444';
          ctx.beginPath();
          ctx.arc(cx + 11, cy - 11, 5.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 8px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('!', cx + 11, cy - 10.5);
        }

        ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
        const label = city.name;
        const tw = ctx.measureText(label).width + 8;
        ctx.fillStyle = 'rgba(10, 14, 18, 0.9)';
        ctx.fillRect(cx - tw / 2, cy + 12, tw, 12);
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.lineWidth = 0.7;
        ctx.strokeRect(cx - tw / 2, cy + 12, tw, 12);
        ctx.fillStyle = '#E6EDF3';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy + 18);

        // City population is shown directly below its name for quick map-level comparison.
        const populationLabel = city.pop.toLocaleString('ru-RU');
        ctx.font = '600 7px "JetBrains Mono", monospace';
        const popWidth = ctx.measureText(populationLabel).width + 7;
        ctx.fillStyle = 'rgba(10, 14, 18, 0.86)';
        ctx.fillRect(cx - popWidth / 2, cy + 25, popWidth, 10);
        ctx.fillStyle = '#9FB0C2';
        ctx.fillText(populationLabel, cx, cy + 30);

        ctx.restore();
      }
    }

    // 6.5 Free Villages (simple staff-map settlement marker)
    for (const v of state.villages) {
      const k = hexKey(v.x, v.y);
      const isVis = visible.has(k);
      const [baseCx, cy] = hexCenter(v.x, v.y);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        ctx.save();
        ctx.globalAlpha = isVis ? 1 : 0.65;
        ctx.fillStyle = '#0A0E12';
        ctx.strokeStyle = '#C9A070';
        ctx.lineWidth = 1.5;

        // Clean cartographic house outline marker
        ctx.beginPath();
        ctx.moveTo(cx, cy - 6.5);
        ctx.lineTo(cx + 6.5, cy - 1);
        ctx.lineTo(cx + 4.8, cy + 5.5);
        ctx.lineTo(cx - 4.8, cy + 5.5);
        ctx.lineTo(cx - 6.5, cy - 1);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#C9A070';
        ctx.beginPath();
        ctx.arc(cx, cy + 1, 1.5, 0, Math.PI * 2);
        ctx.fill();

        const label = `${v.name} · ${v.pop.toLocaleString('ru-RU')}`;
        ctx.font = '500 8px "Plus Jakarta Sans", sans-serif';
        const tw = ctx.measureText(label).width + 6;
        ctx.fillStyle = 'rgba(10, 14, 18, 0.85)';
        ctx.fillRect(cx - tw / 2, cy + 8.5, tw, 11);
        ctx.fillStyle = '#D8C7AF';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, cx, cy + 14);
        ctx.restore();
      }
    }

    // 6.6 Move Preview Arrows (white = reachable part, red = beyond AP)
    if (moveArrows && moveArrows.length > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const arrow of moveArrows) {
        if (!arrow.path || arrow.path.length < 2) continue;
        const pts = buildUnwrappedCenters(arrow.path, wrapW);
        let minPx = Infinity;
        let maxPx = -Infinity;
        for (const p of pts) {
          if (p[0] < minPx) minPx = p[0];
          if (p[0] > maxPx) maxPx = p[0];
        }

        const last = pts[pts.length - 1];
        const before = pts[pts.length - 2];
        const dx = last[0] - before[0];
        const dy = last[1] - before[1];
        const segLen = Math.hypot(dx, dy) || 1;
        const ux = dx / segLen;
        const uy = dy / segLen;
        const headLen = Math.max(8, Math.min(12, segLen * 0.42));
        const headHalf = headLen * 0.56;
        // Stop the shaft at the arrowhead base so the line never runs through the head.
        const base: [number, number] = [last[0] - ux * headLen, last[1] - uy * headLen];
        const shaftPts: [number, number][] = pts.slice(0, -1).concat([base]);
        const lastReachable = arrow.segmentReachable[arrow.segmentReachable.length - 1] !== false;

        for (const shiftX of shifts) {
          if (maxPx + shiftX < visMinWx || minPx + shiftX > visMaxWx) continue;

          // Dark halo under the shaft
          ctx.strokeStyle = 'rgba(15, 20, 25, 0.72)';
          ctx.lineWidth = 7;
          ctx.beginPath();
          shaftPts.forEach(([px, py], i) => {
            if (i === 0) ctx.moveTo(px + shiftX, py);
            else ctx.lineTo(px + shiftX, py);
          });
          ctx.stroke();

          // Colored shaft segments (reachable white / too far red)
          ctx.lineWidth = 3.5;
          for (let i = 1; i < shaftPts.length; i++) {
            const reachable = arrow.segmentReachable[i - 1] !== false;
            ctx.strokeStyle = reachable ? '#FFFFFF' : '#EF4444';
            ctx.beginPath();
            ctx.moveTo(shaftPts[i - 1][0] + shiftX, shaftPts[i - 1][1]);
            ctx.lineTo(shaftPts[i][0] + shiftX, shaftPts[i][1]);
            ctx.stroke();
          }

          // Arrowhead at the hovered target hex center
          const tipX = last[0] + shiftX;
          const tipY = last[1];
          const baseX = base[0] + shiftX;
          const baseY = base[1];
          const perpX = -uy * headHalf;
          const perpY = ux * headHalf;
          const halo = 1.5;

          ctx.fillStyle = 'rgba(15, 20, 25, 0.78)';
          ctx.beginPath();
          ctx.moveTo(tipX + ux * halo, tipY + uy * halo);
          ctx.lineTo(baseX + perpX - ux * halo, baseY + perpY - uy * halo);
          ctx.lineTo(baseX - perpX - ux * halo, baseY - perpY - uy * halo);
          ctx.closePath();
          ctx.fill();

          ctx.fillStyle = lastReachable ? '#FFFFFF' : '#EF4444';
          ctx.beginPath();
          ctx.moveTo(tipX, tipY);
          ctx.lineTo(baseX + perpX, baseY + perpY);
          ctx.lineTo(baseX - perpX, baseY - perpY);
          ctx.closePath();
          ctx.fill();
        }
      }
      ctx.restore();
    }

    // 6.8 Breach & Command Lines (drawn under unit tokens)
    for (const tile of state.tiles) {
      if (tile.breachTurn !== state.turn) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [baseCx, cy] = hexCenter(tile.x, tile.y);
      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;
        ctx.save();
        ctx.strokeStyle = '#EF4444';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(cx + 10, cy - 14);
        ctx.lineTo(cx + 16, cy - 8);
        ctx.moveTo(cx + 16, cy - 14);
        ctx.lineTo(cx + 10, cy - 8);
        ctx.stroke();
        ctx.restore();
      }
    }

    const selectedSet = new Set(selectedUnitIds);
    const selUnits = state.units.filter(
      (u) => selectedSet.has(u.id) && u.carriedBy === null
    );

    if (selUnits.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#E08A3C';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      for (const selUnit of selUnits) {
        if (selUnit.isHq) {
          const [hx0, hy0] = hexCenter(selUnit.x, selUnit.y);
          for (const subId of selUnit.attachedIds ?? []) {
            const sub = state.units.find((u) => u.id === subId && u.carriedBy === null);
            if (!sub) continue;
            const [rawSx, sy] = hexCenter(sub.x, sub.y);
            const dx = wrapDeltaX(rawSx - hx0, wrapW);
            for (let k = minK - 1; k <= maxK + 1; k++) {
              const hx = hx0 + k * wrapW;
              const sx = hx + dx;
              if (Math.max(hx, sx) < visMinWx || Math.min(hx, sx) > visMaxWx) continue;
              ctx.beginPath();
              ctx.moveTo(hx, hy0);
              ctx.lineTo(sx, sy);
              ctx.stroke();
            }
          }
        } else if (selUnit.hqId !== null) {
          const hq = state.units.find((u) => u.id === selUnit.hqId && u.isHq);
          if (hq) {
            const [hx0, hy0] = hexCenter(hq.x, hq.y);
            const [rawSx, sy] = hexCenter(selUnit.x, selUnit.y);
            const dx = wrapDeltaX(rawSx - hx0, wrapW);
            for (let k = minK - 1; k <= maxK + 1; k++) {
              const hx = hx0 + k * wrapW;
              const sx = hx + dx;
              if (Math.max(hx, sx) < visMinWx || Math.min(hx, sx) > visMaxWx) continue;
              ctx.beginPath();
              ctx.moveTo(hx, hy0);
              ctx.lineTo(sx, sy);
              ctx.stroke();
            }
          }
        }
      }
      ctx.restore();
    }

    // Active LMB Unit->HQ drag line & target highlights
    const hqDrag = hqDragRef.current;
    if (hqDrag?.moved) {
      ctx.save();
      for (const hq of state.units) {
        if (!hq.isHq || hq.owner !== state.currentFaction || hq.carriedBy !== null) continue;
        const [baseHx0, hy0] = hexCenter(hq.x, hq.y);
        for (const shiftX of shifts) {
          const hx0 = baseHx0 + shiftX;
          if (hx0 < visMinWx || hx0 > visMaxWx) continue;
          ctx.strokeStyle = '#FACC15';
          ctx.lineWidth = 2;
          ctx.setLineDash([3, 2]);
          ctx.beginPath();
          ctx.arc(hx0, hy0 - 1, 13, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      const [rawFx, fy] = hexCenter(hqDrag.fromX, hqDrag.fromY);
      const fx = hqDrag.curWx + wrapDeltaX(rawFx - hqDrag.curWx, wrapW);
      ctx.strokeStyle = '#FACC15';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.moveTo(fx, fy);
      ctx.lineTo(hqDrag.curWx, hqDrag.curWy);
      ctx.stroke();
      ctx.restore();
    }

    // 7. Units (with Detection & HQ/Cargo/Exposed Overlays)
    const detMap = computeDetection(state, viewerFaction);
    const nowMs = performance.now();
    const visibleUnitStacks = new Map<string, Unit[]>();
    for (const u of state.units) {
      if (u.carriedBy !== null) continue;
      const det = detMap.get(u.id);
      if (u.owner !== viewerFaction && (!det || det.level === 0)) continue;
      const uk = hexKey(u.x, u.y);
      const arr = visibleUnitStacks.get(uk);
      if (arr) arr.push(u);
      else visibleUnitStacks.set(uk, [u]);
    }
    const unitStackInfo = new Map<number, { index: number; count: number }>();
    for (const arr of visibleUnitStacks.values()) {
      if (arr.length > 1) {
        arr.forEach((u, index) => unitStackInfo.set(u.id, { index, count: arr.length }));
      }
    }
    const getRenderCenter = (u: Unit): [number, number] => {
      const anim = unitAnimsRef.current.get(u.id);
      if (!anim) return hexCenter(u.x, u.y);
      const t = Math.max(0, Math.min(1, (nowMs - anim.startTime) / anim.duration));
      const eased = easeInOutCubic(t);
      const centers = anim.centers;
      if (centers.length <= 1) return centers[0] ?? hexCenter(u.x, u.y);
      const segF = eased * (centers.length - 1);
      const idx = Math.min(centers.length - 2, Math.max(0, Math.floor(segF)));
      const segT = segF - idx;
      const a = centers[idx];
      const b = centers[idx + 1];
      return [a[0] + (b[0] - a[0]) * segT, a[1] + (b[1] - a[1]) * segT];
    };

    for (const u of state.units) {
      if (u.carriedBy !== null) continue;
      const det = detMap.get(u.id);
      if (u.owner !== viewerFaction && (!det || det.level === 0)) continue;

      const [baseCx, cy] = getRenderCenter(u);
      const model = getUnitModel(state, u);
      const isSel = selectedSet.has(u.id);
      const isTarget = targets?.has(u.id);
      const k = hexKey(u.x, u.y);

      const stackInfo = unitStackInfo.get(u.id);
      let stackOx = 0;
      let stackOy = 0;
      if (stackInfo && stackInfo.count > 1) {
        const radius = stackInfo.count === 2 ? 5.6 : 6.8;
        const angle = -Math.PI / 2 + (2 * Math.PI * stackInfo.index) / stackInfo.count;
        stackOx = Math.cos(angle) * radius;
        stackOy = Math.sin(angle) * radius;
      }

      if (u.owner !== viewerFaction && det?.level === 1) {
        const h = deterministicUnitHash(u.id, state.turn, viewerFaction);
        const lo = roundToStep(u.size * (0.65 + h * 0.15), model.step, model.step, model.fullSize);
        const hi = roundToStep(
          Math.max(lo + model.step, u.size * (1.15 + h * 0.2)),
          model.step,
          model.step,
          model.fullSize
        );
        const contactRaider = isRaiderOwner(u.owner);
        for (const shiftX of shifts) {
          const cx = baseCx + shiftX;
          if (cx < visMinWx || cx > visMaxWx) continue;

          // Low detection contact: NATO '?' marker + approximate size range
          ctx.save();
          ctx.globalAlpha = 0.88;
          ctx.translate(stackOx, stackOy);
          drawNatoUnknownCounter(
            ctx,
            cx,
            cy - 1,
            isTarget ? '#EF4444' : getFactionColor(u.owner, state.banditGangs),
            contactRaider
          );

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = 'rgba(10, 14, 18, 0.9)';
          ctx.fillRect(cx - 14, cy + 7.2, 28, 7.6);
          ctx.fillStyle = '#94A3B8';
          ctx.font = '600 5.5px "JetBrains Mono", monospace';
          ctx.fillText(`~${lo}-${hi}`, cx, cy + 11);
          ctx.restore();
        }
        continue;
      }

      const isRaider = isRaiderOwner(u.owner);
      const ratio = Math.max(0, Math.min(1, u.size / Math.max(1, model.fullSize)));
      const inSupply = isRaider
        ? u.food > 0.01 && (model.fuelPerMove <= 0 || u.fuel > 0.01)
        : (logistics.hexes[k]?.inSupply ?? false);
      const exposed = isUnitExposed(state, u, inSupply);

      for (const shiftX of shifts) {
        const cx = baseCx + shiftX;
        if (cx < visMinWx || cx > visMaxWx) continue;

        ctx.save();
        ctx.globalAlpha =
          u.owner === state.currentFaction && u.mv <= 0.01
            ? 0.68
            : isRaider && u.raiderResupplying
              ? 0.88
              : 1;
        ctx.translate(stackOx, stackOy);

        const fillColor = isRaider
          ? getRaiderFillColor(u.owner, state.banditGangs)
          : getFactionColor(u.owner, state.banditGangs);
        const borderColor = isSel
          ? '#FFFFFF'
          : isTarget
            ? '#EF4444'
            : isRaider
              ? getFactionColor(u.owner, state.banditGangs)
              : '#D8E0E8';
        const borderWidth = isSel ? 2.2 : isTarget ? 2.0 : isRaider ? 1.55 : 1.25;

        drawNatoUnitCounter(
          ctx,
          u.type,
          cx,
          cy - 1,
          fillColor,
          borderColor,
          borderWidth,
          isRaider,
          u.isHq
        );

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // Strength bar (scaled snugly under the 30%-smaller staff counter)
        const barW = 16.8;
        const barY = isRaider ? cy + 7.9 : cy + 5.9;
        ctx.fillStyle = 'rgba(8, 10, 14, 0.92)';
        ctx.fillRect(cx - barW / 2, barY, barW, 2.3);
        ctx.fillStyle = ratio >= 0.6 ? '#22C55E' : ratio >= 0.3 ? '#F59E0B' : '#EF4444';
        ctx.fillRect(cx - barW / 2, barY, barW * ratio, 2.3);

        // HQ attached count badge (n/6)
        if (u.isHq) {
          ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
          ctx.fillRect(cx + 3.2, cy - 11.4, 12.2, 6.8);
          ctx.strokeStyle = 'rgba(234, 179, 8, 0.85)';
          ctx.lineWidth = 0.65;
          ctx.strokeRect(cx + 3.2, cy - 11.4, 12.2, 6.8);
          ctx.fillStyle = '#FACC15';
          ctx.font = '700 5px "JetBrains Mono", monospace';
          ctx.fillText(`${u.attachedIds.length}/${HQ_MAX_ATTACHED}`, cx + 9.3, cy - 7.9);
        }

        // Raider stationary resupply badge
        if (isRaider && u.raiderResupplying) {
          ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
          ctx.fillRect(cx + 3.4, cy - 11.2, 11.5, 6.8);
          ctx.strokeStyle = '#F59E0B';
          ctx.lineWidth = 0.65;
          ctx.strokeRect(cx + 3.4, cy - 11.2, 11.5, 6.8);
          ctx.fillStyle = '#F59E0B';
          ctx.font = '700 4.8px "JetBrains Mono", monospace';
          ctx.fillText('+СН', cx + 9.2, cy - 7.7);
        }

        // Mech passenger cargo badge
        if (u.cargoUnitId !== null) {
          ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
          ctx.fillRect(cx + 4.2, cy + 0.5, 10.2, 6.4);
          ctx.strokeStyle = '#38BDF8';
          ctx.lineWidth = 0.65;
          ctx.strokeRect(cx + 4.2, cy + 0.5, 10.2, 6.4);
          ctx.fillStyle = '#38BDF8';
          ctx.font = '700 4.8px "JetBrains Mono", monospace';
          ctx.fillText('+Д', cx + 9.3, cy + 3.8);
        }

        // Exposed breakthrough warning marker
        if (exposed) {
          ctx.fillStyle = '#DC2626';
          ctx.beginPath();
          ctx.arc(cx - 8.6, cy - 6.6, 3.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#FFFFFF';
          ctx.font = 'bold 5.5px sans-serif';
          ctx.fillText('!', cx - 8.6, cy - 6.3);
        }

        ctx.restore();
      }
    }

    // 8. Selected Hex Cursor
    if (selectedHex) {
      const [baseSx, sy] = hexCenter(selectedHex[0], selectedHex[1]);
      for (const shiftX of shifts) {
        const sx = baseSx + shiftX;
        if (sx < visMinWx || sx > visMaxWx) continue;
        ctx.save();
        drawHexPath(ctx, sx, sy, HEX_SIZE - 1.5);
        ctx.strokeStyle = '#FFFFFF';
        ctx.lineWidth = 2.4;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 9. LMB Marquee Selection Box (screen-space)
    const bs = boxSelectRef.current;
    if (bs?.moved) {
      const rx = Math.min(bs.startPx, bs.curPx);
      const ry = Math.min(bs.startPy, bs.curPy);
      const rw = Math.abs(bs.curPx - bs.startPx);
      const rh = Math.abs(bs.curPy - bs.startPy);
      ctx.save();
      ctx.setTransform(dp, 0, 0, dp, 0, 0);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
      ctx.strokeStyle = '#38BDF8';
      ctx.lineWidth = 1.5;
      ctx.fillRect(rx, ry, rw, rh);
      ctx.strokeRect(rx, ry, rw, rh);
      ctx.restore();
    }
  }, [
    state,
    layer,
    viewerFaction,
    visible,
    logistics,
    selectedHex,
    selectedUnitIds,
    reachable,
    targets,
    moveArrows,
    roadPreviewPath,
  ]);

  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

  const ensureAnimLoop = useCallback(() => {
    if (animRafRef.current !== null) return;
    const tick = () => {
      animRafRef.current = null;
      const now = performance.now();
      for (const [id, anim] of unitAnimsRef.current) {
        if (now >= anim.startTime + anim.duration) {
          unitAnimsRef.current.delete(id);
        }
      }
      drawRef.current();
      if (unitAnimsRef.current.size > 0) {
        animRafRef.current = requestAnimationFrame(tick);
      }
    };
    animRafRef.current = requestAnimationFrame(tick);
  }, []);

  // Track position changes and start smooth path animation along lastMovePath
  useEffect(() => {
    const wrapW = wrapWorldWidth(state.width);
    const prevMap = prevUnitPosRef.current;
    const aliveIds = new Set<number>();
    const now = performance.now();
    let started = false;
    for (const u of state.units) {
      if (u.carriedBy !== null) continue;
      aliveIds.add(u.id);
      const prev = prevMap.get(u.id);
      prevMap.set(u.id, { x: u.x, y: u.y });
      if (!prev) continue;
      if (prev.x === u.x && prev.y === u.y) continue;
      let rawPath: [number, number][] | null = null;
      const stored = u.lastMovePath;
      if (
        stored &&
        stored.length >= 2 &&
        stored[0][0] === prev.x &&
        stored[0][1] === prev.y &&
        stored[stored.length - 1][0] === u.x &&
        stored[stored.length - 1][1] === u.y
      ) {
        rawPath = stored;
      } else {
        rawPath = [[prev.x, prev.y], [u.x, u.y]];
      }
      const centers = buildUnwrappedCenters(rawPath, wrapW);
      const duration = Math.max(220, Math.min(1100, (centers.length - 1) * 180));
      unitAnimsRef.current.set(u.id, { centers, startTime: now, duration });
      started = true;
    }
    for (const id of Array.from(unitAnimsRef.current.keys())) {
      if (!aliveIds.has(id)) unitAnimsRef.current.delete(id);
    }
    for (const id of Array.from(prevMap.keys())) {
      if (!aliveIds.has(id)) prevMap.delete(id);
    }
    if (started) ensureAnimLoop();
  }, [state.units, state.width, ensureAnimLoop]);

  useEffect(
    () => () => {
      if (animRafRef.current !== null) {
        cancelAnimationFrame(animRafRef.current);
        animRafRef.current = null;
      }
    },
    []
  );

  useEffect(() => {
    const id = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(id);
  }, [draw, renderTick]);

  const hasPulsingRuins =
    state.phase === 'play' &&
    state.tiles.some(
      (t) =>
        t.owner === viewerFaction &&
        ruinsTotal(t.ruins) > 0 &&
        !t.buildings.some((b) => b.type === 'recycler') &&
        !t.buildingProjects.some((p) => p.buildingType === 'recycler') &&
        visible.has(hexKey(t.x, t.y))
    );

  useEffect(() => {
    if (!hasPulsingRuins) return;
    let rafId = 0;
    let last = 0;
    const loop = (ts: number) => {
      if (ts - last >= 50) {
        last = ts;
        drawRef.current();
      }
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [hasPulsingRuins]);

  useEffect(() => {
    const onResize = () => draw();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [draw]);

  const pickHex = (px: number, py: number): [number, number] | null => {
    const cam = camRef.current;
    const wx = (px - cam.x) / cam.z;
    const wy = (py - cam.y) / cam.z;
    const wrapW = wrapWorldWidth(state.width);
    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const [cx, cy] = hexCenter(x, y);
        const dx = wrapDeltaX(wx - cx, wrapW);
        const dy = wy - cy;
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          best = [x, y];
        }
      }
    }
    return bestDist < HEX_SIZE * HEX_SIZE ? best : null;
  };

  const applyZoom = useCallback(
    (factor: number, pivotX?: number, pivotY?: number) => {
      const cv = canvasRef.current;
      if (!cv) return;
      const px = pivotX ?? cv.clientWidth / 2;
      const py = pivotY ?? cv.clientHeight / 2;
      const cam = camRef.current;
      const nextZ = Math.max(0.4, Math.min(2.8, cam.z * factor));
      const ratio = nextZ / cam.z;
      camRef.current = {
        z: nextZ,
        x: normalizeCamX(px - (px - cam.x) * ratio, nextZ),
        y: clampCamY(py - (py - cam.y) * ratio, nextZ),
      };
      drawRef.current();
    },
    [normalizeCamX, clampCamY]
  );

  // Native non-passive wheel listener prevents browser page scrolling while zooming canvas
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const onNativeWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.deltaY === 0) return;
      const rect = cv.getBoundingClientRect();
      applyZoom(
        e.deltaY < 0 ? 1.14 : 0.88,
        e.clientX - rect.left,
        e.clientY - rect.top
      );
    };
    cv.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => cv.removeEventListener('wheel', onNativeWheel);
  }, [applyZoom]);

  return (
    <div className="relative flex-1 min-w-0 h-full bg-[#20303E] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className={`w-full h-full block touch-none ${isPanning ? 'cursor-grabbing' : 'cursor-default'}`}
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const px = e.clientX - rect.left;
          const py = e.clientY - rect.top;

          if (e.button === 0 && e.altKey && canAct && onAttachUnit && selectedUnitIds.length === 1) {
            const selUnit = state.units.find(
              (u) =>
                u.id === selectedUnitIds[0] &&
                u.owner === state.currentFaction &&
                !u.isHq &&
                u.carriedBy === null
            );
            const hasFriendlyHq = state.units.some(
              (h) => h.owner === state.currentFaction && h.isHq
            );
            if (selUnit && hasFriendlyHq) {
              const picked = pickHex(px, py);
              if (picked && picked[0] === selUnit.x && picked[1] === selUnit.y) {
                const cam = camRef.current;
                hqDragRef.current = {
                  unitId: selUnit.id,
                  fromX: selUnit.x,
                  fromY: selUnit.y,
                  startX: e.clientX,
                  startY: e.clientY,
                  curWx: (px - cam.x) / cam.z,
                  curWy: (py - cam.y) / cam.z,
                  moved: false,
                };
                e.currentTarget.setPointerCapture(e.pointerId);
                return;
              }
            }
          }

          if (e.button === 0 && !disableBoxSelect && state.phase === 'play') {
            boxSelectRef.current = {
              startPx: px,
              startPy: py,
              curPx: px,
              curPy: py,
              startClientX: e.clientX,
              startClientY: e.clientY,
              shiftKey: e.shiftKey,
              moved: false,
            };
            e.currentTarget.setPointerCapture(e.pointerId);
            return;
          }

          const canPan =
            e.button === 1 ||
            (e.button === 2 && selectedUnitIds.length === 0) ||
            (state.phase === 'setup' && e.button === 0);

          dragRef.current = {
            x: e.clientX,
            y: e.clientY,
            cx: camRef.current.x,
            cy: camRef.current.y,
            button: e.button,
            canPan,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const hd = hqDragRef.current;
          if (hd) {
            const dx = e.clientX - hd.startX;
            const dy = e.clientY - hd.startY;
            if (Math.hypot(dx, dy) > 8) hd.moved = true;
            const rect = e.currentTarget.getBoundingClientRect();
            const cam = camRef.current;
            hd.curWx = (e.clientX - rect.left - cam.x) / cam.z;
            hd.curWy = (e.clientY - rect.top - cam.y) / cam.z;
            draw();
            return;
          }

          const bs = boxSelectRef.current;
          if (bs) {
            const rect = e.currentTarget.getBoundingClientRect();
            bs.curPx = e.clientX - rect.left;
            bs.curPy = e.clientY - rect.top;
            if (Math.hypot(e.clientX - bs.startClientX, e.clientY - bs.startClientY) > 6) {
              bs.moved = true;
            }
            if (bs.moved) draw();
            return;
          }

          const d = dragRef.current;
          if (d) {
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            const threshold = d.button === 2 && !d.canPan ? 10 : 6;
            if (Math.hypot(dx, dy) > threshold) d.moved = true;
            if (d.moved && d.canPan) {
              if (!isPanning) setIsPanning(true);
              camRef.current.x = normalizeCamX(d.cx + dx, camRef.current.z);
              camRef.current.y = clampCamY(d.cy + dy, camRef.current.z);
              draw();
            }
            return;
          }
          if (onHexHover) {
            const rect = e.currentTarget.getBoundingClientRect();
            onHexHover(pickHex(e.clientX - rect.left, e.clientY - rect.top));
          }
        }}
        onPointerUp={(e) => {
          setIsPanning(false);
          const hd = hqDragRef.current;
          if (hd) {
            hqDragRef.current = null;
            const rect = e.currentTarget.getBoundingClientRect();
            const picked = pickHex(e.clientX - rect.left, e.clientY - rect.top);
            if (hd.moved) {
              if (picked && onAttachUnit) {
                const targetHq = state.units.find(
                  (u) =>
                    u.isHq &&
                    u.owner === state.currentFaction &&
                    u.carriedBy === null &&
                    u.x === picked[0] &&
                    u.y === picked[1]
                );
                if (targetHq) {
                  onAttachUnit(hd.unitId, targetHq.id);
                }
              }
              draw();
            } else if (picked) {
              onHexClick(picked[0], picked[1], e.shiftKey);
            }
            return;
          }

          const bs = boxSelectRef.current;
          if (bs) {
            boxSelectRef.current = null;
            const rect = e.currentTarget.getBoundingClientRect();
            const px = e.clientX - rect.left;
            const py = e.clientY - rect.top;
            if (bs.moved) {
              const cam = camRef.current;
              const wx1 = (bs.startPx - cam.x) / cam.z;
              const wy1 = (bs.startPy - cam.y) / cam.z;
              const wx2 = (bs.curPx - cam.x) / cam.z;
              const wy2 = (bs.curPy - cam.y) / cam.z;
              const minWx = Math.min(wx1, wx2) - 12;
              const maxWx = Math.max(wx1, wx2) + 12;
              const minWy = Math.min(wy1, wy2) - 12;
              const maxWy = Math.max(wy1, wy2) + 12;
              const wrapW = wrapWorldWidth(state.width);
              const ownerMatch = canAct ? state.currentFaction : viewerFaction;
              const matched = state.units
                .filter((u) => {
                  if (u.carriedBy !== null || u.owner !== ownerMatch) return false;
                  const [cx, cy] = hexCenter(u.x, u.y);
                  if (cy < minWy || cy > maxWy) return false;
                  const kMin = Math.ceil((minWx - cx) / wrapW);
                  const kMax = Math.floor((maxWx - cx) / wrapW);
                  return kMin <= kMax;
                })
                .map((u) => u.id);
              onBoxSelect?.(matched, e.shiftKey || bs.shiftKey);
              draw();
            } else {
              const picked = pickHex(px, py);
              if (picked) {
                onHexClick(picked[0], picked[1], e.shiftKey || bs.shiftKey);
              }
            }
            return;
          }

          const d = dragRef.current;
          dragRef.current = null;
          if (d && !d.moved) {
            const rect = e.currentTarget.getBoundingClientRect();
            const picked = pickHex(e.clientX - rect.left, e.clientY - rect.top);
            if (!picked) return;
            if (d.button === 2 && onHexRightClick) {
              onHexRightClick(picked[0], picked[1], e.clientX, e.clientY);
            } else if (d.button === 0) {
              onHexClick(picked[0], picked[1], e.shiftKey);
            }
          }
        }}
        onPointerCancel={() => {
          setIsPanning(false);
          hqDragRef.current = null;
          boxSelectRef.current = null;
          dragRef.current = null;
          draw();
        }}
        onPointerLeave={() => {
          if (onHexHover) onHexHover(null);
        }}
      />

      {/* Compact Canvas Zoom Controls */}
      <div className="absolute bottom-4 left-4 flex items-center gap-1 bg-[#182028]/95 border border-[#2A3441] rounded-lg p-1">
        <button
          type="button"
          onClick={() => applyZoom(1.22)}
          title="Приблизить"
          className="p-2 rounded text-[#E6EDF3] hover:bg-[#232D38] transition-colors"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => applyZoom(0.82)}
          title="Отдалить"
          className="p-2 rounded text-[#E6EDF3] hover:bg-[#232D38] transition-colors"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={fitCamera}
          title="Вся карта"
          className="p-2 rounded text-[#E6EDF3] hover:bg-[#232D38] transition-colors"
        >
          <LocateFixed className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
