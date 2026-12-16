import React, { useCallback, useEffect, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import {
  FACTION_COLORS,
  HEX_BUILDING_DEFS,
  RAW_RESOURCE_META,
  TERRAIN_COLORS,
  UNIT_DEFS,
} from '../game/constants';
import { ruinsTotal } from '../game/economy';
import {
  DIRS_ODD_R,
  EDGE_TO_DIR,
  getNeighbors,
  HEX_SIZE,
  hexCenter,
  hexKey,
  riverEdgeKey,
} from '../game/hexMath';
import type {
  GameState,
  LogisticsSnapshot,
  MapLayerMode,
  RoadTier,
} from '../game/types';

interface HexMapCanvasProps {
  state: GameState;
  layer: MapLayerMode;
  viewerFaction: number;
  visible: Set<string>;
  logistics: LogisticsSnapshot;
  selectedHex: [number, number] | null;
  selectedUnitId: number | null;
  reachable: Map<string, number> | null;
  targets: Set<number> | null;
  roadPreviewPath?: [number, number][] | null;
  focusHex?: { x: number; y: number; seq: number } | null;
  onHexClick: (x: number, y: number) => void;
  onHexRightClick?: (x: number, y: number, clientX: number, clientY: number) => void;
  onHexHover?: (hex: [number, number] | null) => void;
}

function drawHexPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    const px = cx + size * Math.cos(angle);
    const py = cy + size * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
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
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  ctx.save();
  ctx.lineCap = 'round';

  if (logisticsMode) {
    ctx.strokeStyle = bottleneck ? '#EF4444' : tier === 3 ? '#38BDF8' : '#22C55E';
    ctx.lineWidth = tier === 3 ? 5 : tier === 2 ? 4 : 3;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(mx, my);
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
    ctx.lineTo(mx, my);
    ctx.stroke();
  } else if (tier === 2) {
    ctx.strokeStyle = '#1E252D';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(mx, my);
    ctx.stroke();
    ctx.strokeStyle = '#E08A3C';
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(mx, my);
    ctx.stroke();
  } else if (tier === 3) {
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(mx, my);
    ctx.stroke();
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 2;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(mx, my);
    ctx.stroke();
  }
  ctx.restore();
}

export const HexMapCanvas: React.FC<HexMapCanvasProps> = ({
  state,
  layer,
  viewerFaction,
  visible,
  logistics,
  selectedHex,
  selectedUnitId,
  reachable,
  targets,
  roadPreviewPath,
  focusHex,
  onHexClick,
  onHexRightClick,
  onHexHover,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const camRef = useRef({ x: 0, y: 0, z: 1 });
  const dragRef = useRef<{
    x: number;
    y: number;
    cx: number;
    cy: number;
    button: number;
    moved: boolean;
  } | null>(null);
  const lastDimsRef = useRef<string>('');
  const drawRef = useRef<() => void>(() => {});
  const [renderTick, setRenderTick] = useState(0);

  const fitCamera = useCallback(() => {
    const cv = canvasRef.current;
    if (!cv) return;
    const w = cv.clientWidth;
    const h = cv.clientHeight;
    if (w <= 0 || h <= 0) return;
    const mapW = state.width * HEX_SIZE * 1.75 + HEX_SIZE * 2;
    const mapH = state.height * HEX_SIZE * 1.5 + HEX_SIZE * 2;
    const z = Math.max(0.45, Math.min(w / mapW, h / mapH, 1.55) * 0.94);
    camRef.current = {
      z,
      x: (w - mapW * z) / 2 + HEX_SIZE * 0.5 * z,
      y: (h - mapH * z) / 2 + HEX_SIZE * 0.3 * z,
    };
    setRenderTick((t) => t + 1);
  }, [state.width, state.height]);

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
      x: w / 2 - cx * cam.z,
      y: h / 2 - cy * cam.z,
    };
    setRenderTick((t) => t + 1);
  }, [focusHex]);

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
    ctx.fillStyle = '#0F1419';
    ctx.fillRect(0, 0, cv.width, cv.height);

    const cam = camRef.current;
    ctx.setTransform(dp * cam.z, 0, 0, dp * cam.z, dp * cam.x, dp * cam.y);

    // 1. Base Hex Terrain + Layer Overlays
    for (const tile of state.tiles) {
      const k = hexKey(tile.x, tile.y);
      const isVis = visible.has(k);
      const [cx, cy] = hexCenter(tile.x, tile.y);
      drawHexPath(ctx, cx, cy, HEX_SIZE - 0.8);

      ctx.fillStyle = TERRAIN_COLORS[tile.terrain];
      ctx.fill();

      if (tile.terrain === 6) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.12)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(cx - 10, cy + 4);
        ctx.lineTo(cx - 2, cy - 8);
        ctx.lineTo(cx + 5, cy + 2);
        ctx.lineTo(cx + 11, cy - 5);
        ctx.stroke();
        drawHexPath(ctx, cx, cy, HEX_SIZE - 0.8);
      }

      if (tile.terrain === 7) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(cx - 9, cy - 1);
        ctx.lineTo(cx - 2, cy - 7);
        ctx.lineTo(cx + 3, cy - 1);
        ctx.lineTo(cx + 10, cy - 5);
        ctx.moveTo(cx - 4, cy + 6);
        ctx.lineTo(cx + 4, cy + 1);
        ctx.lineTo(cx + 8, cy + 6);
        ctx.stroke();
      }

      if (!isVis) {
        ctx.fillStyle = 'rgba(10, 14, 18, 0.62)';
        ctx.fill();
      } else {
        if (layer === 'resources' && !tile.deposit && tile.terrain !== 2 && ruinsTotal(tile.ruins) <= 0) {
          ctx.fillStyle = 'rgba(10, 14, 18, 0.42)';
          ctx.fill();
        } else if (layer === 'territory') {
          if (tile.owner >= 0) {
            ctx.fillStyle = FACTION_COLORS[tile.owner] + '38';
            ctx.fill();
          }
          const logi = logistics.hexes[k];
          if (tile.owner === viewerFaction && logi?.inSupply) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
            ctx.fill();
          }
        } else if (layer === 'logistics') {
          const logi = logistics.hexes[k];
          if (tile.owner === viewerFaction && logi && logi.availableLis > 0) {
            ctx.fillStyle = logi.isBottleneck
              ? 'rgba(239, 68, 68, 0.36)'
              : logi.efficiency < 0.9
                ? 'rgba(245, 158, 11, 0.28)'
                : 'rgba(34, 197, 94, 0.22)';
            ctx.fill();
          } else {
            ctx.fillStyle = 'rgba(10, 14, 18, 0.35)';
            ctx.fill();
          }
        }
      }

      if (reachable?.has(k)) {
        ctx.fillStyle = 'rgba(224, 138, 60, 0.36)';
        ctx.fill();
      }

      ctx.strokeStyle = 'rgba(15, 20, 25, 0.55)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 1.5 Hex-Edge Rivers (drawn before borders so borders remain clearly visible!)
    const riverEdgeSet = new Set(state.riverEdges ?? []);
    if (state.riverEdges && state.riverEdges.length > 0) {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const ek of state.riverEdges) {
        const [p1Str, p2Str] = ek.split('|');
        const [x1, y1] = p1Str.split(',').map(Number);
        const [x2, y2] = p2Str.split(',').map(Number);
        const vis1 = visible.has(hexKey(x1, y1));
        const vis2 = visible.has(hexKey(x2, y2));
        if (!vis1 && !vis2) continue;

        const dirs = DIRS_ODD_R[y1 & 1];
        let edgeIdx = -1;
        for (let e = 0; e < 6; e++) {
          const [dx, dy] = dirs[EDGE_TO_DIR[e]];
          if (x1 + dx === x2 && y1 + dy === y2) {
            edgeIdx = e;
            break;
          }
        }
        if (edgeIdx < 0) continue;

        const [cx, cy] = hexCenter(x1, y1);
        const a1 = (Math.PI / 180) * (60 * edgeIdx - 30);
        const a2 = (Math.PI / 180) * (60 * ((edgeIdx + 1) % 6) - 30);
        const vx1 = cx + HEX_SIZE * Math.cos(a1);
        const vy1 = cy + HEX_SIZE * Math.sin(a1);
        const vx2 = cx + HEX_SIZE * Math.cos(a2);
        const vy2 = cy + HEX_SIZE * Math.sin(a2);

        ctx.strokeStyle = '#0C2D48';
        ctx.lineWidth = 4.8;
        ctx.beginPath();
        ctx.moveTo(vx1, vy1);
        ctx.lineTo(vx2, vy2);
        ctx.stroke();

        ctx.strokeStyle = '#38BDF8';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(vx1, vy1);
        ctx.lineTo(vx2, vy2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 1.6 Crisp Country Outer Borders (inset along river edges so both river & border stay crisp)
    for (const tile of state.tiles) {
      if (tile.owner < 0) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k) && tile.owner !== viewerFaction) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const dirs = DIRS_ODD_R[tile.y & 1];

      for (let edge = 0; edge < 6; edge++) {
        const [dx, dy] = dirs[EDGE_TO_DIR[edge]];
        const nx = tile.x + dx;
        const ny = tile.y + dy;
        const outOfBounds = nx < 0 || ny < 0 || nx >= state.width || ny >= state.height;
        const neighborOwner = outOfBounds
          ? -2
          : state.tiles[ny * state.width + nx].owner;
        if (neighborOwner === tile.owner) continue;

        const onRiverEdge = !outOfBounds && riverEdgeSet.has(riverEdgeKey(tile.x, tile.y, nx, ny));
        const borderR = onRiverEdge ? HEX_SIZE - 3.6 : HEX_SIZE - 2.1;

        const a1 = (Math.PI / 180) * (60 * edge - 30);
        const a2 = (Math.PI / 180) * (60 * ((edge + 1) % 6) - 30);
        const x1 = cx + borderR * Math.cos(a1);
        const y1 = cy + borderR * Math.sin(a1);
        const x2 = cx + borderR * Math.cos(a2);
        const y2 = cy + borderR * Math.sin(a2);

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

    // 1.7 Subtle Internal Region Borders in Territory Layer
    if (layer === 'territory') {
      for (const tile of state.tiles) {
        if (tile.owner < 0 || !tile.regionCityId) continue;
        const k = hexKey(tile.x, tile.y);
        if (!visible.has(k) && tile.owner !== viewerFaction) continue;
        const [cx, cy] = hexCenter(tile.x, tile.y);
        const dirs = DIRS_ODD_R[tile.y & 1];

        for (let edge = 0; edge < 6; edge++) {
          const [dx, dy] = dirs[EDGE_TO_DIR[edge]];
          const nx = tile.x + dx;
          const ny = tile.y + dy;
          if (nx < 0 || ny < 0 || nx >= state.width || ny >= state.height) continue;
          const nt = state.tiles[ny * state.width + nx];
          if (nt.owner !== tile.owner || !nt.regionCityId || nt.regionCityId === tile.regionCityId) {
            continue;
          }
          const onRiverEdge = riverEdgeSet.has(riverEdgeKey(tile.x, tile.y, nx, ny));
          const borderR = onRiverEdge ? HEX_SIZE - 3.6 : HEX_SIZE - 2.5;
          const a1 = (Math.PI / 180) * (60 * edge - 30);
          const a2 = (Math.PI / 180) * (60 * ((edge + 1) % 6) - 30);
          ctx.save();
          ctx.strokeStyle = 'rgba(230, 237, 243, 0.55)';
          ctx.lineWidth = 1.4;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(cx + borderR * Math.cos(a1), cy + borderR * Math.sin(a1));
          ctx.lineTo(cx + borderR * Math.cos(a2), cy + borderR * Math.sin(a2));
          ctx.stroke();
          ctx.restore();
        }
      }
    }

    // 2. Road Network Links
    for (const tile of state.tiles) {
      if (tile.road === 0) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const logi = logistics.hexes[k];
      const bottleneck = Boolean(logi?.isBottleneck);

      let connectedAny = false;
      for (const [nx, ny] of getNeighbors(tile.x, tile.y, state.width, state.height)) {
        const nt = state.tiles[ny * state.width + nx];
        if (nt.road > 0 && visible.has(hexKey(nx, ny))) {
          const [ncx, ncy] = hexCenter(nx, ny);
          const linkTier = Math.min(tile.road, nt.road) as RoadTier;
          drawRoadLink(ctx, cx, cy, ncx, ncy, linkTier, bottleneck, layer === 'logistics');
          connectedAny = true;
        }
      }
      if (!connectedAny) {
        ctx.fillStyle = tile.road === 3 ? '#E2E8F0' : tile.road === 2 ? '#E08A3C' : '#9A7B4F';
        ctx.beginPath();
        ctx.arc(cx, cy, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 2.2 Road Construction Blueprints
    for (const tile of state.tiles) {
      const rp = tile.roadProject;
      if (!rp) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k) && rp.faction !== viewerFaction) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const logi = logistics.hexes[k];
      const hasDelivery = rp.engineerCarried || (logi?.storageDeliveryLis ?? 0) > 0 || rp.materialsDelivered >= rp.materialsTotal;

      ctx.save();
      ctx.strokeStyle = hasDelivery ? '#F59E0B' : '#EF4444';
      ctx.lineWidth = 2.6;
      ctx.setLineDash([4, 3]);
      ctx.lineCap = 'round';

      let linked = false;
      for (const [nx, ny] of getNeighbors(tile.x, tile.y, state.width, state.height)) {
        const nt = state.tiles[ny * state.width + nx];
        if (nt.road > 0 || nt.roadProject) {
          const [ncx, ncy] = hexCenter(nx, ny);
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo((cx + ncx) / 2, (cy + ncy) / 2);
          ctx.stroke();
          linked = true;
        }
      }
      if (!linked) {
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

    // 2.5 Road Dragging Preview Path
    if (roadPreviewPath && roadPreviewPath.length > 0) {
      ctx.save();
      for (const [px, py] of roadPreviewPath) {
        const [cx, cy] = hexCenter(px, py);
        drawHexPath(ctx, cx, cy, HEX_SIZE - 2);
        ctx.fillStyle = 'rgba(224, 138, 60, 0.25)';
        ctx.fill();
      }
      if (roadPreviewPath.length > 1) {
        ctx.strokeStyle = '#E08A3C';
        ctx.lineWidth = 4;
        ctx.setLineDash([6, 4]);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        roadPreviewPath.forEach(([px, py], i) => {
          const [cx, cy] = hexCenter(px, py);
          if (i === 0) ctx.moveTo(cx, cy);
          else ctx.lineTo(cx, cy);
        });
        ctx.stroke();
      }
      ctx.restore();
    }

    // 3. Resource Deposits (Circle markers: Fe, H₂O, C, CH, La, U)
    for (const tile of state.tiles) {
      if (!tile.deposit) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const meta = RAW_RESOURCE_META[tile.deposit.type];
      const isResourcesLayer = layer === 'resources';

      const bx = isResourcesLayer ? cx : cx - 12;
      const by = isResourcesLayer ? cy - 2 : cy - 11;
      const rad = isResourcesLayer ? 11.5 : 8;

      ctx.save();
      ctx.fillStyle = '#0F1419';
      ctx.strokeStyle = tile.deposit.reserves <= 0 ? '#475569' : meta.color;
      ctx.lineWidth = isResourcesLayer ? 2 : 1.4;
      ctx.beginPath();
      ctx.arc(bx, by, rad, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = tile.deposit.reserves <= 0 ? '#64748B' : meta.color;
      ctx.font = isResourcesLayer
        ? '700 8.5px "JetBrains Mono", monospace'
        : '700 7px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(meta.symbol, bx, by + 0.5);

      if (isResourcesLayer) {
        const stars = tile.deposit.reserves <= 0 ? '0' : 'I'.repeat(tile.deposit.richness);
        ctx.fillStyle = tile.deposit.reserves <= 0 ? '#64748B' : '#E6EDF3';
        ctx.font = '600 8px "JetBrains Mono", monospace';
        ctx.fillText(`${meta.symbol} ${stars}`, cx, cy + 16);
      }
      ctx.restore();
    }

    // 3.5 Ruins Markers (Diamond markers across all layers; pulsing ring for unexploited owned ruins)
    const cityKeys = new Set(state.cities.map((c) => hexKey(c.x, c.y)));
    const pulsePhase = 0.5 + 0.5 * Math.sin(performance.now() / 320);
    for (const tile of state.tiles) {
      const rem = ruinsTotal(tile.ruins);
      if (rem <= 0 || !tile.ruins) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const isCityHex = cityKeys.has(k);
      const isRes = layer === 'resources';
      const rx = isCityHex ? cx - 13 : isRes ? cx : cx + 11;
      const ry = isCityHex ? cy - 13 : isRes ? cy - 2 : cy - 11;
      const sz = isRes && !isCityHex ? 12 : 8;

      const ratio = rem / Math.max(1, tile.ruins.maxTotal);
      const isHalfOrMore = ratio >= 0.5;
      const ringUnexploited =
        tile.owner === viewerFaction &&
        !tile.buildings.some((b) => b.type === 'recycler') &&
        !tile.buildingProjects.some((p) => p.buildingType === 'recycler');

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

    // 4. Hex Buildings (Outside Cities, plus compact badge for city-hex Recyclers)
    for (const tile of state.tiles) {
      if (tile.buildings.length === 0) continue;
      const k = hexKey(tile.x, tile.y);
      if (!visible.has(k)) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const ownerColor = tile.owner >= 0 ? FACTION_COLORS[tile.owner] : '#94A3B8';
      const logi = logistics.hexes[k];
      const onCity = cityKeys.has(k);
      const count = tile.buildings.length;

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

    // 4.5 Hex Building Construction / Upgrade Blueprints
    for (const tile of state.tiles) {
      if (tile.buildingProjects.length === 0) continue;
      const k = hexKey(tile.x, tile.y);
      const visTile = visible.has(k);
      const visibleProjs = tile.buildingProjects.filter(
        (bp) => bp.buildingType && (visTile || bp.faction === viewerFaction)
      );
      if (visibleProjs.length === 0) continue;
      const [cx, cy] = hexCenter(tile.x, tile.y);
      const logi = logistics.hexes[k];
      const hasBuildings = tile.buildings.length > 0;
      const onCity = cityKeys.has(k);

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

    // 5. Logistics Numerical Overlay
    if (layer === 'logistics') {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const tile of state.tiles) {
        const k = hexKey(tile.x, tile.y);
        if (!visible.has(k) || tile.owner !== viewerFaction) continue;
        const logi = logistics.hexes[k];
        if (!logi || logi.availableLis <= 0) continue;
        if (tile.road === 0 && tile.buildings.length === 0 && !state.cities.some((c) => c.x === tile.x && c.y === tile.y)) {
          continue;
        }
        const [cx, cy] = hexCenter(tile.x, tile.y);
        ctx.fillStyle = 'rgba(15, 20, 25, 0.85)';
        ctx.fillRect(cx - 13, cy - 17, 26, 11);
        ctx.fillStyle = logi.isBottleneck ? '#FCA5A5' : '#86EFAC';
        ctx.font = '700 8px "JetBrains Mono", monospace';
        ctx.fillText(`${logi.availableLis}`, cx, cy - 11.5);
      }
      ctx.restore();
    }

    // 6. Cities
    for (const city of state.cities) {
      const k = hexKey(city.x, city.y);
      const isVis = city.owner === viewerFaction || city.owner < 0 || visible.has(k);
      const [cx, cy] = hexCenter(city.x, city.y);
      const color = isVis && city.owner >= 0 ? FACTION_COLORS[city.owner] : '#64748B';

      ctx.save();
      ctx.fillStyle = color;
      ctx.strokeStyle = '#0F1419';
      ctx.lineWidth = 2.2;
      if (city.isCapital) {
        ctx.fillRect(cx - 11, cy - 11, 22, 22);
        ctx.strokeRect(cx - 11, cy - 11, 22, 22);
      } else {
        ctx.beginPath();
        ctx.arc(cx, cy, 10.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      ctx.font = '600 9px "Plus Jakarta Sans", sans-serif';
      const label = city.name;
      const tw = ctx.measureText(label).width + 8;
      ctx.fillStyle = 'rgba(15, 20, 25, 0.85)';
      ctx.fillRect(cx - tw / 2, cy + 12, tw, 12);
      ctx.fillStyle = '#E6EDF3';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy + 18);
      ctx.restore();
    }

    // 6.5 Free Villages (external migration sources)
    for (const v of state.villages) {
      const k = hexKey(v.x, v.y);
      const isVis = visible.has(k);
      const [cx, cy] = hexCenter(v.x, v.y);

      ctx.save();
      ctx.globalAlpha = isVis ? 1 : 0.65;
      ctx.fillStyle = '#D4A373';
      ctx.strokeStyle = '#0F1419';
      ctx.lineWidth = 1.8;

      // Small house/pentagon marker
      ctx.beginPath();
      ctx.moveTo(cx, cy - 8);
      ctx.lineTo(cx + 8, cy - 2);
      ctx.lineTo(cx + 6, cy + 7);
      ctx.lineTo(cx - 6, cy + 7);
      ctx.lineTo(cx - 8, cy - 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      const label = `${v.name} · ${v.pop.toLocaleString('ru-RU')}`;
      ctx.font = '500 8px "Plus Jakarta Sans", sans-serif';
      const tw = ctx.measureText(label).width + 6;
      ctx.fillStyle = 'rgba(15, 20, 25, 0.8)';
      ctx.fillRect(cx - tw / 2, cy + 9, tw, 11);
      ctx.fillStyle = '#E2D4C0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, cx, cy + 14.5);
      ctx.restore();
    }

    // 7. Units
    for (const u of state.units) {
      const k = hexKey(u.x, u.y);
      if (u.owner !== viewerFaction && !visible.has(k)) continue;
      const [cx, cy] = hexCenter(u.x, u.y);
      const uDef = UNIT_DEFS[u.type];
      const isSel = selectedUnitId === u.id;
      const isTarget = targets?.has(u.id);

      ctx.save();
      ctx.globalAlpha = u.owner === state.currentFaction && u.mv === 0 && u.attacked ? 0.65 : 1;
      ctx.fillStyle = FACTION_COLORS[u.owner];
      ctx.beginPath();
      ctx.arc(cx, cy - 1, 11.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.lineWidth = isSel ? 3 : isTarget ? 2.5 : 1.8;
      ctx.strokeStyle = isSel ? '#FFFFFF' : isTarget ? '#EF4444' : '#0F1419';
      ctx.stroke();

      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(uDef.short, cx, cy - 0.5);

      ctx.fillStyle = '#0F1419';
      ctx.fillRect(cx - 11, cy + 11, 22, 3.5);
      ctx.fillStyle = u.hp >= 6 ? '#22C55E' : u.hp >= 3 ? '#F59E0B' : '#EF4444';
      ctx.fillRect(cx - 11, cy + 11, (22 * u.hp) / 10, 3.5);
      ctx.restore();
    }

    // 8. Selected Hex Cursor
    if (selectedHex) {
      const [sx, sy] = hexCenter(selectedHex[0], selectedHex[1]);
      ctx.save();
      drawHexPath(ctx, sx, sy, HEX_SIZE - 1.5);
      ctx.strokeStyle = '#FFFFFF';
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.restore();
    }
  }, [
    state,
    layer,
    viewerFaction,
    visible,
    logistics,
    selectedHex,
    selectedUnitId,
    reachable,
    targets,
    roadPreviewPath,
  ]);

  useEffect(() => {
    drawRef.current = draw;
  }, [draw]);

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
    let best: [number, number] | null = null;
    let bestDist = Infinity;
    for (let y = 0; y < state.height; y++) {
      for (let x = 0; x < state.width; x++) {
        const [cx, cy] = hexCenter(x, y);
        const d = (cx - wx) ** 2 + (cy - wy) ** 2;
        if (d < bestDist) {
          bestDist = d;
          best = [x, y];
        }
      }
    }
    return bestDist < HEX_SIZE * HEX_SIZE ? best : null;
  };

  const applyZoom = useCallback((factor: number, pivotX?: number, pivotY?: number) => {
    const cv = canvasRef.current;
    if (!cv) return;
    const px = pivotX ?? cv.clientWidth / 2;
    const py = pivotY ?? cv.clientHeight / 2;
    const cam = camRef.current;
    const nextZ = Math.max(0.4, Math.min(2.8, cam.z * factor));
    const ratio = nextZ / cam.z;
    camRef.current = {
      z: nextZ,
      x: px - (px - cam.x) * ratio,
      y: py - (py - cam.y) * ratio,
    };
    drawRef.current();
  }, []);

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
    <div className="relative flex-1 min-w-0 h-full bg-[#0F1419] overflow-hidden select-none">
      <canvas
        ref={canvasRef}
        className="w-full h-full block touch-none cursor-default"
        onContextMenu={(e) => e.preventDefault()}
        onPointerDown={(e) => {
          dragRef.current = {
            x: e.clientX,
            y: e.clientY,
            cx: camRef.current.x,
            cy: camRef.current.y,
            button: e.button,
            moved: false,
          };
          e.currentTarget.setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => {
          const d = dragRef.current;
          if (d) {
            const dx = e.clientX - d.x;
            const dy = e.clientY - d.y;
            if (Math.hypot(dx, dy) > 6) d.moved = true;
            if (d.moved && d.button === 0) {
              camRef.current.x = d.cx + dx;
              camRef.current.y = d.cy + dy;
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
          const d = dragRef.current;
          dragRef.current = null;
          if (d && !d.moved) {
            const rect = e.currentTarget.getBoundingClientRect();
            const picked = pickHex(e.clientX - rect.left, e.clientY - rect.top);
            if (!picked) return;
            if (d.button === 2 && onHexRightClick) {
              onHexRightClick(picked[0], picked[1], e.clientX, e.clientY);
            } else if (d.button === 0) {
              onHexClick(picked[0], picked[1]);
            }
          }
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
