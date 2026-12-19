import { DIRS_ODD_R, EDGE_TO_DIR, HEX_SIZE, hexCenter, hexKey, wrapDeltaX, wrapWorldWidth, wrapX } from '../game/hexMath';
import type { HexTile, TerrainType } from '../game/types';

interface RiverPoint {
  x: number;
  y: number;
}

interface RiverSample {
  x: number;
  y: number;
  nx: number; // unit perpendicular normal
  ny: number;
  width: number;
  t: number;
}

interface RiverBranch {
  /** Which bordering hex tile this visual creek enters (used for fog-of-war gating). */
  tileKey: string;
  terrain: TerrainType;
  pts: RiverPoint[];
  startWidth: number;
  forkPts: RiverPoint[] | null;
  forkStartWidth: number;
}

interface RiverSandbar {
  x: number;
  y: number;
  angle: number;
  rx: number;
  ry: number;
  color: string;
}

interface RiverEstuary {
  x: number;
  y: number;
  angle: number;
  length: number;
  spread: number;
  waterTileKey: string;
}

interface RiverEdgeRender {
  ek: string;
  k1: string;
  k2: string;
  t1: TerrainType;
  t2: TerrainType;
  baseCx: number;
  minX: number;
  maxX: number;
  samples: RiverSample[];
  avgWidth: number;
  flowStart: number;
  flowEnd: number;
  isArid: boolean;
  isAlpine: boolean;
  isGlacial: boolean;
  isForested: boolean;
  seed: number;
  branches: RiverBranch[];
  sandbars: RiverSandbar[];
  estuaries: RiverEstuary[];
  glintStartIdx: number;
  glintEndIdx: number;
}

export interface RiverNetworkCache {
  key: string;
  edges: RiverEdgeRender[];
}

const TERRAIN_ELEV_PROXY: Record<TerrainType, number> = {
  0: -1.0, // Water
  1: 0.30, // Plains
  2: 0.38, // Forest
  3: 0.62, // Hills
  4: 0.88, // Mountains
  5: 0.28, // Desert
  6: 1.00, // Impassable Ridges
  7: 0.70, // Glacier
};

function hashSeed(n: number, salt: number): number {
  let h = Math.imul(n ^ (salt * 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = h ^ (h >>> 12);
  return ((h >>> 0) % 10000) / 10000;
}

function edgeSeed(x1: number, y1: number, x2: number, y2: number): number {
  return ((x1 * 73856093) ^ (y1 * 19349663) ^ (x2 * 83492791) ^ (y2 * 2654435761)) >>> 0;
}

function flowToWaterWidth(flow: number): number {
  // Fine, realistic orbital river widths relative to HEX_SIZE = 30
  const clamped = Math.max(0.65, Math.min(7.5, flow));
  return 0.52 + Math.pow(clamped, 0.58) * 0.72;
}

/** Draws a tapered smooth ribbon by subdividing into short overlapping stroked spans. */
function strokeTaperedPolyline(
  ctx: CanvasRenderingContext2D,
  pts: readonly RiverPoint[],
  shiftX: number,
  wStart: number,
  wEnd: number
): void {
  if (pts.length < 2) return;
  const segs = pts.length - 1;
  for (let i = 0; i < segs; i++) {
    const t = segs === 1 ? 0.5 : i / (segs - 1);
    const w = wStart + (wEnd - wStart) * t;
    ctx.lineWidth = Math.max(0.35, w);
    ctx.beginPath();
    ctx.moveTo(pts[i].x + shiftX, pts[i].y);
    ctx.lineTo(pts[i + 1].x + shiftX, pts[i + 1].y);
    ctx.stroke();
  }
}

/** Draws a river segment whose width tapers smoothly from sample.width[0] to sample.width[last]. */
function strokeVariableSamples(
  ctx: CanvasRenderingContext2D,
  samples: readonly RiverSample[],
  shiftX: number,
  widthScale: number,
  widthPad: number,
  offsetFactor = 0,
  startIdx = 0,
  endIdx = samples.length - 1
): void {
  const from = Math.max(0, startIdx);
  const to = Math.min(samples.length - 1, endIdx);
  if (to <= from) return;
  for (let i = from; i < to; i++) {
    const a = samples[i];
    const b = samples[i + 1];
    const w = ((a.width + b.width) * 0.5) * widthScale + widthPad;
    if (w <= 0.15) continue;
    const offA = offsetFactor * a.width;
    const offB = offsetFactor * b.width;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(a.x + shiftX + a.nx * offA, a.y + offA * a.ny);
    ctx.lineTo(b.x + shiftX + b.nx * offB, b.y + offB * b.ny);
    ctx.stroke();
  }
}

/**
 * Builds a single natural tributary creek winding from a river edge junction
 * partway into an adjacent land tile (purely visual watershed micro-detail).
 */
function buildTributaryBranch(
  junction: RiverSample,
  tileCx: number,
  tileCy: number,
  tileKey: string,
  terrain: TerrainType,
  mainWidth: number,
  upstreamDirX: number,
  upstreamDirY: number,
  seed: number,
  salt: number
): RiverBranch {
  // Direction from junction into the hex interior
  const toCx = tileCx - junction.x;
  const toCy = tileCy - junction.y;
  const toLen = Math.hypot(toCx, toCy) || 1;
  const inX = toCx / toLen;
  const inY = toCy / toLen;

  // Blend inward vector with upstream vector so creeks join at natural acute angles
  const angleBias = 0.25 + hashSeed(seed, salt + 1) * 0.42;
  let dirX = inX * (1 - angleBias * 0.45) + upstreamDirX * angleBias;
  let dirY = inY * (1 - angleBias * 0.45) + upstreamDirY * angleBias;
  const dLen = Math.hypot(dirX, dirY) || 1;
  dirX /= dLen;
  dirY /= dLen;

  // Ensure direction genuinely enters the hex (positive dot product with inward vector)
  if (dirX * inX + dirY * inY < 0.25) {
    dirX = inX * 0.85 + upstreamDirX * 0.15;
    dirY = inY * 0.85 + upstreamDirY * 0.15;
    const nd = Math.hypot(dirX, dirY) || 1;
    dirX /= nd;
    dirY /= nd;
  }

  // Length tuned per biome: longer lush creeks in plains/forest, shorter crisp rills in ridges
  const baseLenFactor =
    terrain === 1 || terrain === 2
      ? 0.30 + hashSeed(seed, salt + 2) * 0.28
      : terrain === 5
        ? 0.24 + hashSeed(seed, salt + 2) * 0.22
        : terrain === 6
          ? 0.22 + hashSeed(seed, salt + 2) * 0.16
          : 0.26 + hashSeed(seed, salt + 2) * 0.24;
  const totalLen = HEX_SIZE * baseLenFactor;

  const perpX = -dirY;
  const perpY = dirX;
  const bendAmp = (0.14 + hashSeed(seed, salt + 3) * 0.20) * totalLen;
  const bendSign = hashSeed(seed, salt + 4) > 0.5 ? 1 : -1;
  const freq2 = 1.6 + hashSeed(seed, salt + 5) * 1.1;

  const steps = 6;
  const pts: RiverPoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const dist = totalLen * t;
    // Slight inward pull toward hex center as it winds so it never escapes out another edge
    const curve =
      Math.sin(t * Math.PI) * bendAmp * bendSign +
      Math.sin(t * Math.PI * freq2) * bendAmp * 0.28 * -bendSign;
    const px = junction.x + dirX * dist + perpX * curve;
    const py = junction.y + dirY * dist + perpY * curve;
    // Keep safely inside the hex radius (max 0.72 * HEX_SIZE from center)
    const rdx = px - tileCx;
    const rdy = py - tileCy;
    const maxR = HEX_SIZE * 0.68;
    const curR = Math.hypot(rdx, rdy);
    if (i > 0 && curR > maxR) {
      pts.push({ x: tileCx + (rdx / curR) * maxR, y: tileCy + (rdy / curR) * maxR });
    } else {
      pts.push({ x: px, y: py });
    }
  }

  const startWidth = Math.max(0.42, Math.min(1.15, mainWidth * (0.34 + hashSeed(seed, salt + 6) * 0.14)));

  // Rare delicate hairline Y-fork for natural dendritic drainage
  let forkPts: RiverPoint[] | null = null;
  let forkStartWidth = 0;
  const forkChance = terrain === 1 || terrain === 2 ? 0.28 : terrain === 3 || terrain === 4 ? 0.22 : 0.12;
  if (hashSeed(seed, salt + 9) < forkChance && pts.length >= 5) {
    const fi = 2 + (hashSeed(seed, salt + 10) > 0.55 ? 1 : 0);
    const origin = pts[fi];
    const nextPt = pts[Math.min(pts.length - 1, fi + 1)];
    const segAngle = Math.atan2(nextPt.y - origin.y, nextPt.x - origin.x);
    const forkSide = hashSeed(seed, salt + 11) > 0.5 ? 1 : -1;
    const forkAngle = segAngle + forkSide * (0.58 + hashSeed(seed, salt + 12) * 0.42);
    const forkLen = totalLen * (0.34 + hashSeed(seed, salt + 13) * 0.2);
    const fdx = Math.cos(forkAngle);
    const fdy = Math.sin(forkAngle);
    const fpx = -fdy;
    const fpy = fdx;
    forkPts = [
      { x: origin.x, y: origin.y },
      {
        x: origin.x + fdx * forkLen * 0.5 + fpx * forkLen * 0.14 * -forkSide,
        y: origin.y + fdy * forkLen * 0.5 + fpy * forkLen * 0.14 * -forkSide,
      },
      {
        x: origin.x + fdx * forkLen,
        y: origin.y + fdy * forkLen,
      },
    ];
    forkStartWidth = Math.max(0.55, startWidth * 0.58);
  }

  return { tileKey, terrain, pts, startWidth, forkPts, forkStartWidth };
}

/**
 * Computes and caches the complete topological river network (stream widths,
 * organic meanders, micro-tributaries, sandbars, and coastal estuaries).
 * Purely graphical — never mutates GameState.
 */
export function buildRiverNetwork(
  riverEdges: readonly string[],
  tiles: readonly HexTile[],
  width: number,
  height: number,
  seed: number
): RiverNetworkCache {
  const key = `${seed}|${width}|${height}|${riverEdges.length}|${riverEdges[0] ?? ''}|${riverEdges[riverEdges.length - 1] ?? ''}`;
  if (riverEdges.length === 0) {
    return { key, edges: [] };
  }

  const wrapW = wrapWorldWidth(width);

  interface RawEdge {
    ek: string;
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    t1: TerrainType;
    t2: TerrainType;
    baseCx: number;
    cy1: number;
    cx2: number;
    cy2: number;
    p1: RiverPoint;
    p2: RiverPoint;
    v1Key: string;
    v2Key: string;
    seed: number;
  }

  interface VertexInfo {
    elevSum: number;
    elevCount: number;
    touchesOcean: boolean;
    edges: number[]; // indices into rawEdges
  }

  const rawEdges: RawEdge[] = [];
  const vertices = new Map<string, VertexInfo>();

  const normVKey = (x: number, y: number): string => {
    const nx = ((x % wrapW) + wrapW) % wrapW;
    return `${Math.round(nx * 2)},${Math.round(y * 2)}`;
  };

  const touchVertex = (vk: string, tA: TerrainType, tB: TerrainType, eIdx: number) => {
    let info = vertices.get(vk);
    if (!info) {
      info = { elevSum: 0, elevCount: 0, touchesOcean: false, edges: [] };
      vertices.set(vk, info);
    }
    if (tA === 0 || tB === 0) info.touchesOcean = true;
    info.elevSum += TERRAIN_ELEV_PROXY[tA] + TERRAIN_ELEV_PROXY[tB];
    info.elevCount += 2;
    info.edges.push(eIdx);
  };

  for (const ek of riverEdges) {
    const [p1Str, p2Str] = ek.split('|');
    const [x1, y1] = p1Str.split(',').map(Number);
    const [x2, y2] = p2Str.split(',').map(Number);
    const tile1 = tiles[y1 * width + x1];
    const tile2 = tiles[y2 * width + x2];
    if (!tile1 || !tile2) continue;

    const dirs = DIRS_ODD_R[y1 & 1];
    let edgeIdx = -1;
    for (let e = 0; e < 6; e++) {
      const [dx, dy] = dirs[EDGE_TO_DIR[e]];
      if (wrapX(x1 + dx, width) === x2 && y1 + dy === y2) {
        edgeIdx = e;
        break;
      }
    }
    if (edgeIdx < 0) continue;

    const [baseCx, cy1] = hexCenter(x1, y1);
    const [rawCx2, cy2] = hexCenter(x2, y2);
    const cx2 = baseCx + wrapDeltaX(rawCx2 - baseCx, wrapW);
    const a1 = (Math.PI / 180) * (60 * edgeIdx - 30);
    const a2 = (Math.PI / 180) * (60 * ((edgeIdx + 1) % 6) - 30);
    const p1 = { x: baseCx + HEX_SIZE * Math.cos(a1), y: cy1 + HEX_SIZE * Math.sin(a1) };
    const p2 = { x: baseCx + HEX_SIZE * Math.cos(a2), y: cy1 + HEX_SIZE * Math.sin(a2) };
    const v1Key = normVKey(p1.x, p1.y);
    const v2Key = normVKey(p2.x, p2.y);

    const idx = rawEdges.length;
    rawEdges.push({
      ek,
      x1,
      y1,
      x2,
      y2,
      t1: tile1.terrain,
      t2: tile2.terrain,
      baseCx,
      cy1,
      cx2,
      cy2,
      p1,
      p2,
      v1Key,
      v2Key,
      seed: edgeSeed(x1, y1, x2, y2) ^ (seed * 2654435761),
    });
    touchVertex(v1Key, tile1.terrain, tile2.terrain, idx);
    touchVertex(v2Key, tile1.terrain, tile2.terrain, idx);
  }

  // Compute approximate elevation per vertex (ocean mouths sink to -1.5)
  const vertexElev = new Map<string, number>();
  for (const [vk, info] of vertices) {
    if (info.touchesOcean) {
      vertexElev.set(vk, -1.5);
    } else {
      const avg = info.elevCount > 0 ? info.elevSum / info.elevCount : 0.3;
      const noise = (hashSeed(vk.length * 37 + vk.charCodeAt(0), 17) - 0.5) * 0.04;
      vertexElev.set(vk, avg + noise);
    }
  }

  // Propagate stream order / flow downhill from highest vertices to ocean mouths
  const sortedVerts = Array.from(vertices.keys()).sort(
    (a, b) => (vertexElev.get(b) ?? 0) - (vertexElev.get(a) ?? 0)
  );
  const vFlow = new Map<string, number>();
  const edgeFlowStart = new Float32Array(rawEdges.length);
  const edgeFlowEnd = new Float32Array(rawEdges.length);
  const edgeDir = new Int8Array(rawEdges.length); // +1: p1->p2, -1: p2->p1

  for (let i = 0; i < rawEdges.length; i++) {
    const re = rawEdges[i];
    const e1 = vertexElev.get(re.v1Key) ?? 0;
    const e2 = vertexElev.get(re.v2Key) ?? 0;
    if (Math.abs(e1 - e2) > 0.001) {
      edgeDir[i] = e1 >= e2 ? 1 : -1;
    } else {
      edgeDir[i] = hashSeed(re.seed, 5) > 0.5 ? 1 : -1;
    }
    edgeFlowStart[i] = 1;
    edgeFlowEnd[i] = 1;
  }

  for (const vk of sortedVerts) {
    const info = vertices.get(vk)!;
    const outEdges: number[] = [];
    for (const ei of info.edges) {
      const isOut =
        (edgeDir[ei] === 1 && rawEdges[ei].v1Key === vk) ||
        (edgeDir[ei] === -1 && rawEdges[ei].v2Key === vk);
      if (isOut) outEdges.push(ei);
    }
    const incoming = vFlow.get(vk) ?? 0;
    if (outEdges.length > 0) {
      const baseAdd = Math.max(1, incoming);
      const perOut = baseAdd / outEdges.length;
      for (const ei of outEdges) {
        const re = rawEdges[ei];
        const fStart = Math.max(0.85, perOut);
        const coastalBoost = re.t1 === 0 || re.t2 === 0 ? 1.45 : 0.25;
        const fEnd = Math.min(7.5, fStart + coastalBoost);
        edgeFlowStart[ei] = fStart;
        edgeFlowEnd[ei] = fEnd;
        const targetVk = edgeDir[ei] === 1 ? re.v2Key : re.v1Key;
        vFlow.set(targetVk, Math.min(7.5, (vFlow.get(targetVk) ?? 0) + fEnd));
      }
    }
  }

  // Generate organic meandering geometry & micro-details for each edge
  const edges: RiverEdgeRender[] = [];

  for (let i = 0; i < rawEdges.length; i++) {
    const re = rawEdges[i];
    const dir = edgeDir[i];
    const startPt = dir === 1 ? re.p1 : re.p2;
    const endPt = dir === 1 ? re.p2 : re.p1;
    const fStart = edgeFlowStart[i];
    const fEnd = edgeFlowEnd[i];

    const dx = endPt.x - startPt.x;
    const dy = endPt.y - startPt.y;
    const segLen = Math.hypot(dx, dy) || 1;
    const ux = dx / segLen;
    const uy = dy / segLen;
    const nx = -uy;
    const ny = ux;

    const isArid = (re.t1 === 5 || re.t2 === 5) && re.t1 !== 2 && re.t2 !== 2;
    const isAlpine = re.t1 === 4 || re.t2 === 4 || re.t1 === 6 || re.t2 === 6;
    const isGlacial = re.t1 === 7 || re.t2 === 7;
    const isForested = re.t1 === 2 || re.t2 === 2;
    const hasCoast = re.t1 === 0 || re.t2 === 0;

    // Organic 3-harmonic natural meander pinned strictly at endpoints so river joints stay seamless
    const baseAmp = isAlpine
      ? 0.85 + hashSeed(re.seed, 11) * 0.85
      : isGlacial
        ? 1.0 + hashSeed(re.seed, 11) * 0.95
        : isArid
          ? 1.5 + hashSeed(re.seed, 11) * 1.4
          : 1.9 + hashSeed(re.seed, 11) * 1.7;
    const ampSign = hashSeed(re.seed, 13) > 0.5 ? 1 : -1;
    const secAmp = baseAmp * (0.28 + hashSeed(re.seed, 15) * 0.26);
    const secSign = hashSeed(re.seed, 17) > 0.5 ? 1 : -1;
    const tertAmp = baseAmp * (0.11 + hashSeed(re.seed, 29) * 0.12);
    const tertSign = hashSeed(re.seed, 31) > 0.5 ? 1 : -1;
    const phaseShift = hashSeed(re.seed, 19) * 0.45;
    const tertFreq = 3.4 + hashSeed(re.seed, 37) * 1.6;

    const sampleCount = 12;
    const samples: RiverSample[] = [];
    let minX = Infinity;
    let maxX = -Infinity;

    for (let s = 0; s <= sampleCount; s++) {
      const t = s / sampleCount;
      const env = Math.sin(t * Math.PI);
      const disp =
        env *
        (Math.sin(t * Math.PI * (1.0 + phaseShift)) * baseAmp * ampSign +
          Math.sin(t * Math.PI * 2.15) * secAmp * secSign +
          Math.sin(t * Math.PI * tertFreq) * tertAmp * tertSign);
      const px = startPt.x + dx * t + nx * disp;
      const py = startPt.y + dy * t + ny * disp;
      const flowHere = fStart + (fEnd - fStart) * t;
      // Subtle coastal estuary flare right at the mouth
      const mouthFlare = hasCoast && t > 0.62 ? Math.pow((t - 0.62) / 0.38, 1.6) * 0.95 : 0;
      // Subtle natural pinch/pool width wobble along the channel
      const wobble = 1 + Math.sin(t * Math.PI * 2.4 + hashSeed(re.seed, 23) * 6.28) * 0.12;
      const w = flowToWaterWidth(flowHere) * wobble + mouthFlare;

      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      samples.push({ x: px, y: py, nx, ny, width: w, t });
    }

    const avgWidth = samples.reduce((acc, s) => acc + s.width, 0) / samples.length;

    // Subtle visual tributary creeks entering bordering land hexes
    const branches: RiverBranch[] = [];
    const landSides: {
      cx: number;
      cy: number;
      k: string;
      t: TerrainType;
      salt: number;
    }[] = [];
    if (re.t1 !== 0) {
      landSides.push({ cx: re.baseCx, cy: re.cy1, k: hexKey(re.x1, re.y1), t: re.t1, salt: 100 });
    }
    if (re.t2 !== 0) {
      landSides.push({ cx: re.cx2, cy: re.cy2, k: hexKey(re.x2, re.y2), t: re.t2, salt: 200 });
    }

    for (const side of landSides) {
      const branchProb =
        side.t === 1 || side.t === 2
          ? 0.48
          : side.t === 3 || side.t === 4
            ? 0.44
            : side.t === 7
              ? 0.34
              : side.t === 6
                ? 0.30
                : 0.24; // sparse desert wadis
      if (hashSeed(re.seed, side.salt) < branchProb) {
        const jIdx = 3 + Math.floor(hashSeed(re.seed, side.salt + 21) * 7); // idx 3..9
        const junction = samples[Math.min(samples.length - 3, jIdx)];
        branches.push(
          buildTributaryBranch(
            junction,
            side.cx,
            side.cy,
            side.k,
            side.t,
            junction.width,
            -ux,
            -uy,
            re.seed,
            side.salt + 30
          )
        );
      }

      // Rare secondary hairline rill on larger fertile rivers
      if (
        (side.t === 1 || side.t === 2 || side.t === 3) &&
        avgWidth >= 1.65 &&
        hashSeed(re.seed, side.salt + 55) < 0.16
      ) {
        const jIdx = hashSeed(re.seed, side.salt + 57) > 0.5 ? 3 : 9;
        const junction = samples[jIdx];
        branches.push(
          buildTributaryBranch(
            junction,
            side.cx,
            side.cy,
            side.k,
            side.t,
            junction.width * 0.7,
            -ux,
            -uy,
            re.seed,
            side.salt + 60
          )
        );
      }
    }

    // Tiny muted silt/gravel bars inside wider lowland channels
    const sandbars: RiverSandbar[] = [];
    if (avgWidth >= 2.05 && !isGlacial && re.t1 !== 6 && re.t2 !== 6) {
      const barCount = avgWidth >= 2.75 ? 2 : 1;
      for (let b = 0; b < barCount; b++) {
        if (hashSeed(re.seed, 310 + b * 17) > (barCount === 2 ? 0.65 : 0.45)) continue;
        const bi = b === 0 ? 4 + Math.floor(hashSeed(re.seed, 321) * 3) : 7 + Math.floor(hashSeed(re.seed, 325) * 3);
        const sA = samples[Math.max(1, bi - 1)];
        const sB = samples[Math.min(samples.length - 2, bi + 1)];
        const sc = samples[Math.min(samples.length - 2, Math.max(1, bi))];
        const ang = Math.atan2(sB.y - sA.y, sB.x - sA.x);
        const off = (hashSeed(re.seed, 330 + b * 11) - 0.5) * sc.width * 0.24;
        sandbars.push({
          x: sc.x + sc.nx * off,
          y: sc.y + sc.ny * off,
          angle: ang,
          rx: 1.4 + hashSeed(re.seed, 340 + b) * 1.6,
          ry: Math.max(0.28, sc.width * (0.11 + hashSeed(re.seed, 345 + b) * 0.05)),
          color: isArid ? 'rgba(138, 114, 78, 0.42)' : isAlpine ? 'rgba(92, 90, 84, 0.38)' : 'rgba(108, 96, 70, 0.40)',
        });
      }
    }

    // Very soft coastal estuary silty plume where a river meets the ocean
    const estuaries: RiverEstuary[] = [];
    if (hasCoast) {
      const waterCx = re.t1 === 0 ? re.baseCx : re.cx2;
      const waterCy = re.t1 === 0 ? re.cy1 : re.cy2;
      const waterTileKey = re.t1 === 0 ? hexKey(re.x1, re.y1) : hexKey(re.x2, re.y2);
      const mouth = samples[samples.length - 1];
      const outDx = waterCx - mouth.x;
      const outDy = waterCy - mouth.y;
      const ang = Math.atan2(outDy, outDx);
      estuaries.push({
        x: mouth.x,
        y: mouth.y,
        angle: ang,
        length: 7.5 + Math.min(6, avgWidth * 1.6),
        spread: 3.4 + avgWidth * 1.0,
        waterTileKey,
      });
    }

    // Sun-glint highlight span (subtle broken reflection on a sunlit stretch)
    const glintStartIdx = Math.floor(hashSeed(re.seed, 401) * 3);
    const glintEndIdx = Math.min(samples.length - 1, glintStartIdx + 3 + Math.floor(hashSeed(re.seed, 403) * 3));

    edges.push({
      ek: re.ek,
      k1: hexKey(re.x1, re.y1),
      k2: hexKey(re.x2, re.y2),
      t1: re.t1,
      t2: re.t2,
      baseCx: re.baseCx,
      minX: minX - 18,
      maxX: maxX + 18,
      samples,
      avgWidth,
      flowStart: fStart,
      flowEnd: fEnd,
      isArid,
      isAlpine,
      isGlacial,
      isForested,
      seed: re.seed,
      branches,
      sandbars,
      estuaries,
      glintStartIdx,
      glintEndIdx,
    });
  }

  return { key, edges };
}

/**
 * Renders the cached satellite-photo river network across all visible wrap shifts.
 * Layered pass-by-pass so river confluences merge seamlessly with zero bank cuts.
 */
export function drawSatelliteRivers(
  ctx: CanvasRenderingContext2D,
  network: RiverNetworkCache,
  visible: Set<string>,
  shifts: readonly number[],
  visMinWx: number,
  visMaxWx: number
): void {
  if (network.edges.length === 0) return;

  // Collect visible edges once for multi-pass layered compositing
  const visEdges: RiverEdgeRender[] = [];
  for (const edge of network.edges) {
    if (!visible.has(edge.k1) && !visible.has(edge.k2)) continue;
    visEdges.push(edge);
  }
  if (visEdges.length === 0) return;

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Pass 0: Soft translucent estuary sediment wash fanning into coastal water
  for (const edge of visEdges) {
    if (edge.estuaries.length === 0) continue;
    for (const est of edge.estuaries) {
      if (!visible.has(est.waterTileKey)) continue;
      for (const shiftX of shifts) {
        const sx = est.x + shiftX;
        if (sx + 20 < visMinWx || sx - 20 > visMaxWx) continue;
        ctx.save();
        ctx.translate(sx, est.y);
        ctx.rotate(est.angle);
        const grad = ctx.createRadialGradient(0, 0, 0.5, est.length * 0.4, 0, est.length);
        grad.addColorStop(0, 'rgba(84, 114, 126, 0.30)');
        grad.addColorStop(0.55, 'rgba(72, 102, 116, 0.14)');
        grad.addColorStop(1, 'rgba(58, 86, 102, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.ellipse(est.length * 0.42, 0, est.length * 0.65, est.spread * 0.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Pass 1: Soft wide feathered valley floor / riparian wash
  for (const edge of visEdges) {
    const color = edge.isGlacial
      ? 'rgba(130, 152, 166, 0.14)'
      : edge.isArid
        ? 'rgba(92, 102, 70, 0.20)'
        : edge.isAlpine
          ? 'rgba(42, 48, 54, 0.18)'
          : edge.isForested
            ? 'rgba(40, 54, 38, 0.18)'
            : 'rgba(68, 82, 56, 0.16)';
    ctx.strokeStyle = color;
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      strokeVariableSamples(ctx, edge.samples, shiftX, 2.25, 2.8);
      for (const br of edge.branches) {
        if (!visible.has(br.tileKey)) continue;
        strokeTaperedPolyline(ctx, br.pts, shiftX, br.startWidth * 2.3 + 0.9, 0.5);
      }
    }
  }

  // Pass 2: Restrained alluvial soil / bank margin
  for (const edge of visEdges) {
    ctx.strokeStyle = edge.isGlacial
      ? 'rgba(146, 164, 176, 0.20)'
      : edge.isArid
        ? 'rgba(138, 120, 88, 0.22)'
        : edge.isAlpine
          ? 'rgba(92, 92, 86, 0.22)'
          : 'rgba(112, 102, 78, 0.20)';
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      strokeVariableSamples(ctx, edge.samples, shiftX, 1.42, 1.1, 0.08);
      for (const br of edge.branches) {
        if (!visible.has(br.tileKey)) continue;
        strokeTaperedPolyline(ctx, br.pts, shiftX, br.startWidth * 1.38 + 0.45, 0.3);
      }
    }
  }

  // Pass 3: Soft damp bank edge framing the waterway cleanly
  for (const edge of visEdges) {
    ctx.strokeStyle = edge.isAlpine ? 'rgba(38, 52, 62, 0.42)' : 'rgba(38, 56, 68, 0.40)';
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      strokeVariableSamples(ctx, edge.samples, shiftX, 1.16, 0.5);
    }
  }

  // Pass 4: Muted cartographic slate-blue shallow water matching the ocean
  for (const edge of visEdges) {
    const mainWaterColor = edge.isGlacial
      ? 'rgba(92, 122, 138, 0.90)'
      : edge.isArid
        ? 'rgba(74, 102, 114, 0.88)'
        : edge.isAlpine
          ? 'rgba(66, 94, 112, 0.90)'
          : edge.isForested
            ? 'rgba(62, 92, 108, 0.92)'
            : 'rgba(68, 100, 118, 0.92)';
    const branchWaterColor = edge.isGlacial
      ? 'rgba(90, 118, 134, 0.66)'
      : edge.isArid
        ? 'rgba(76, 98, 106, 0.56)'
        : 'rgba(64, 94, 110, 0.64)';
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      ctx.strokeStyle = mainWaterColor;
      strokeVariableSamples(ctx, edge.samples, shiftX, 0.96, 0.16);
      if (edge.branches.length > 0) {
        ctx.strokeStyle = branchWaterColor;
        for (const br of edge.branches) {
          if (!visible.has(br.tileKey)) continue;
          strokeTaperedPolyline(ctx, br.pts, shiftX, br.startWidth * 0.86, 0.24);
          if (br.forkPts) {
            strokeTaperedPolyline(ctx, br.forkPts, shiftX, br.forkStartWidth * 0.78, 0.20);
          }
        }
      }
    }
  }

  // Pass 5: Deeper cartographic steel-blue channel core
  for (const edge of visEdges) {
    ctx.strokeStyle = edge.isGlacial
      ? 'rgba(56, 84, 102, 0.88)'
      : edge.isArid
        ? 'rgba(46, 70, 82, 0.86)'
        : 'rgba(40, 66, 82, 0.88)';
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      strokeVariableSamples(ctx, edge.samples, shiftX, 0.56, 0.0, -0.05);
      for (const br of edge.branches) {
        if (!visible.has(br.tileKey)) continue;
        if (br.startWidth >= 0.75) {
          strokeTaperedPolyline(ctx, br.pts, shiftX, br.startWidth * 0.42, 0.14);
        }
      }
    }
  }

  // Pass 6: Tiny subtle muted silt/gravel bars inside wider channels
  for (const edge of visEdges) {
    if (edge.sandbars.length === 0) continue;
    for (const bar of edge.sandbars) {
      ctx.fillStyle = bar.color;
      for (const shiftX of shifts) {
        const bx = bar.x + shiftX;
        if (bx + 6 < visMinWx || bx - 6 > visMaxWx) continue;
        ctx.save();
        ctx.translate(bx, bar.y);
        ctx.rotate(bar.angle);
        ctx.beginPath();
        ctx.ellipse(0, 0, bar.rx, bar.ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  // Pass 7: Whisper-faint cool highlight along sunlit bends for crisp readability at zoom-out
  ctx.strokeStyle = 'rgba(176, 198, 212, 0.16)';
  for (const edge of visEdges) {
    for (const shiftX of shifts) {
      if (edge.maxX + shiftX < visMinWx || edge.minX + shiftX > visMaxWx) continue;
      strokeVariableSamples(
        ctx,
        edge.samples,
        shiftX,
        0.16,
        0.14,
        -0.1,
        edge.glintStartIdx,
        edge.glintEndIdx
      );
    }
  }

  ctx.restore();
}
