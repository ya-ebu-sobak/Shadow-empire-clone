import { DIRS_ODD_R, HEX_SIZE, SQRT3, hexCenter, wrapWorldWidth, wrapX } from '../game/hexMath';
import type { GameState, TerrainType } from '../game/types';

/**
 * Stylized top-down physical military strategy map renderer.
 *
 * Replaces repeating raster/satellite JPEGs with a unified, cylindrically
 * seamless physical relief engine derived strictly from the existing hex
 * gameplay data (`state.tiles`):
 *  - Continuous smoothed biome weight fields (no straight hex-edge seams)
 *  - Unified NW-lit heightfield with elongated, range-aligned mountain spines,
 *    soft rounded crests, broad rolling hills, elevated flat plateaus, foothills,
 *    muted dunes, rocky transitions, and terraced ocean bathymetry
 *  - Imhof-style warm-highlight / cool-shadow directional hillshade + soft AO
 *  - Multi-level mipmap pyramid for shimmer-free zoomed-out overview
 *  - Resolution-independent vector contours (shoreline, bathymetry, elevation,
 *    subtle mountain ridge accents) via marching squares
 *  - Dense, tiny overlapping stylized forest canopies with soft NW lighting and
 *    zero cartoon ink outlines, mipmapped far away and crisp sprite-culled up close
 */

const LIGHT_X = -0.64;
const LIGHT_Y = -0.64;
const LIGHT_Z = 0.43;
const LIGHT_LEN = Math.hypot(LIGHT_X, LIGHT_Y, LIGHT_Z);
const LX = LIGHT_X / LIGHT_LEN;
const LY = LIGHT_Y / LIGHT_LEN;
const LZ = LIGHT_Z / LIGHT_LEN;

interface PolyLineSeg {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface ForestTree {
  x: number;
  y: number;
  r: number;
  variant: number;
  tone: number; // subtle per-tree shade variation [-1..1]
  elevLift: number; // subtle brightness adjust on sunlit slopes
  isConifer: boolean;
}

interface RidgeAccent {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  strength: number; // 0..1
  isAlpine: boolean;
}

interface TerrainMipLevel {
  canvas: HTMLCanvasElement;
  scale: number;
}

export interface StylizedTerrainCache {
  key: string;
  tilesRef: GameState['tiles'];
  wrapW: number;
  mapH: number;
  baseScale: number;
  /** Mip levels sorted from highest resolution (index 0) to lowest. */
  mips: TerrainMipLevel[];
  /** Highest-res relief WITHOUT close-up trees (cross-fade base when zoomed in). */
  reliefOnlyMips: TerrainMipLevel[];
  /** Resolution-independent crisp vector overlays derived from the heightfield. */
  coastLines: PolyLineSeg[];
  shelfLines: PolyLineSeg[];
  contourMinor: PolyLineSeg[];
  contourMajor: PolyLineSeg[];
  plateauRims: PolyLineSeg[];
  ridgeHighlights: RidgeAccent[];
  ridgeShadows: RidgeAccent[];
  /** Deterministic dense tiny forest canopy scatter (sorted NW->SE for natural overlap). */
  trees: ForestTree[];
  /** Pre-rendered soft-shaded stylized top-down tree crown sprites (no ink outlines). */
  crownSprites: HTMLCanvasElement[];
  /** Soft shadow stamp matching the crowns. */
  crownShadowSprite: HTMLCanvasElement;
}

// ---------- Fast deterministic hashing & cylindrically periodic noise ----------

function hashInt(n: number, seed: number): number {
  let h = Math.imul(n ^ seed, 0x27d4eb2d);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = h ^ (h >>> 13);
  return (h >>> 0) / 4294967296;
}

function hash2DPeriodic(ix: number, iy: number, periodX: number, seed: number): number {
  const px = ((ix % periodX) + periodX) % periodX;
  const h = Math.imul(px, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed, 1442695041);
  return hashInt(h, 0x9e3779b9);
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Smooth value noise that wraps seamlessly in X across `wrapW` world units.
 * `periodsX` must be a positive integer for exact cylindrical wrapping.
 */
function cylValueNoise(
  wx: number,
  wy: number,
  wrapW: number,
  periodsX: number,
  seed: number
): number {
  const u = (wx / wrapW) * periodsX;
  const cellSize = wrapW / periodsX;
  const v = wy / cellSize;

  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = hash2DPeriodic(x0, y0, periodsX, seed);
  const n10 = hash2DPeriodic(x0 + 1, y0, periodsX, seed);
  const n01 = hash2DPeriodic(x0, y0 + 1, periodsX, seed);
  const n11 = hash2DPeriodic(x0 + 1, y0 + 1, periodsX, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function cylFbm(
  wx: number,
  wy: number,
  wrapW: number,
  basePeriodsX: number,
  octaves: number,
  seed: number
): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let px = Math.max(2, Math.round(basePeriodsX));
  for (let o = 0; o < octaves; o++) {
    sum += cylValueNoise(wx, wy, wrapW, px, seed + o * 1013) * amp;
    norm += amp;
    amp *= 0.5;
    px *= 2;
  }
  return sum / norm;
}

/**
 * Soft rounded ridged noise (NOT razor-sharp!) used for broad, natural
 * mountain ranges and elongated ridges without splintered rock shards.
 * `softness` prevents sharp crease pinches (typical 0.04..0.12).
 */
function cylSoftRidge(
  wx: number,
  wy: number,
  wrapW: number,
  periodsX: number,
  softness: number,
  seed: number
): number {
  const n = cylValueNoise(wx, wy, wrapW, Math.max(2, Math.round(periodsX)), seed) * 2 - 1;
  const r = 1 - Math.sqrt(n * n + softness);
  const maxR = 1 - Math.sqrt(softness);
  return clamp01(r / maxR);
}

/**
 * Directional elongated ridge noise: compresses sampling along the perpendicular
 * axis to the local mountain range spine `(dirX, dirY)` so ridges stretch
 * organically along connected mountain hex chains!
 */
function directionalRidge(
  wx: number,
  wy: number,
  dirX: number,
  dirY: number,
  wrapW: number,
  approxHexCount: number,
  seed: number
): number {
  const freqBase = Math.max(4, Math.round(approxHexCount * 1.05));
  const freqBroad = Math.max(3, Math.round(approxHexCount * 0.58));
  const px = -dirY;
  const py = dirX;

  // Elongated broad primary cordillera spine aligned along (dirX, dirY)
  const broadSpan = HEX_SIZE * 0.65;
  const bC = cylSoftRidge(wx, wy, wrapW, freqBroad, 0.085, seed + 17);
  const bF = cylSoftRidge(wx + dirX * broadSpan, wy + dirY * broadSpan, wrapW, freqBroad, 0.085, seed + 17);
  const bB = cylSoftRidge(wx - dirX * broadSpan, wy - dirY * broadSpan, wrapW, freqBroad, 0.085, seed + 17);
  const broadSpine = bC * 0.44 + (bF + bB) * 0.28;

  // Secondary sculpted ridge crests giving readable mountain shapes without rocky noise
  const span = HEX_SIZE * 0.44;
  const rCenter = cylSoftRidge(wx, wy, wrapW, freqBase, 0.06, seed);
  const rFwd = cylSoftRidge(wx + dirX * span, wy + dirY * span, wrapW, freqBase, 0.06, seed);
  const rBack = cylSoftRidge(wx - dirX * span, wy - dirY * span, wrapW, freqBase, 0.06, seed);
  const elongatedMain = rCenter * 0.46 + (rFwd + rBack) * 0.27;

  // Soft transverse spur ridges branching gently down toward foothills
  const spurSpan = HEX_SIZE * 0.32;
  const sCenter = cylSoftRidge(wx + px * spurSpan, wy + py * spurSpan, wrapW, Math.round(freqBase * 1.55), 0.09, seed + 409);
  const sOther = cylSoftRidge(wx - px * spurSpan, wy - py * spurSpan, wrapW, Math.round(freqBase * 1.55), 0.09, seed + 409);
  const spurs = (sCenter + sOther) * 0.5;

  return clamp01(broadSpine * 0.42 + elongatedMain * 0.40 + spurs * 0.18);
}

// ---------- Stylized Top-Down Tree Crown Sprite Atlas (Zero Ink Outlines!) ----------

let cachedCrownSprites: HTMLCanvasElement[] | null = null;
let cachedShadowSprite: HTMLCanvasElement | null = null;

/**
 * Generates 8 tiny soft-shaded stylized top-down tree crown sprites and a
 * matching soft shadow sprite. Zero dark comic outlines, muted natural greens,
 * consistent NW illumination so dense clusters read as coherent velvety forests.
 */
function ensureCrownSprites(): {
  sprites: HTMLCanvasElement[];
  shadow: HTMLCanvasElement;
} {
  if (cachedCrownSprites && cachedShadowSprite) {
    return { sprites: cachedCrownSprites, shadow: cachedShadowSprite };
  }

  const size = 48;
  const half = size * 0.5;

  // Muted natural forest canopy palettes (highlight NW -> mid -> shade SE)
  const palettes: [
    [number, number, number],
    [number, number, number],
    [number, number, number],
    boolean, // conifer-ish star/tiered feel vs broad rounded crown
  ][] = [
    [[86, 104, 68], [58, 76, 52], [38, 52, 38], true],   // deep pine
    [[96, 112, 74], [66, 84, 56], [42, 58, 40], true],   // dark spruce
    [[102, 118, 78], [72, 90, 58], [48, 64, 42], false], // olive evergreen
    [[108, 122, 82], [78, 96, 62], [52, 68, 44], false], // muted moss broadleaf
    [[92, 108, 70], [64, 82, 54], [40, 56, 38], true],   // boreal cedar
    [[114, 122, 82], [84, 98, 64], [58, 72, 46], false], // warm sage canopy
    [[118, 116, 76], [88, 92, 58], [58, 62, 40], false], // rare dry-olive birch
    [[80, 96, 64], [54, 70, 48], [34, 48, 36], true],    // shadowed deep fir
  ];

  const sprites = palettes.map(([hi, mid, lo, isConifer], pIdx) => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return c;

    // Soft organic crown silhouette with subtle lobes (NO hard outline!)
    const lobes = isConifer ? 9 : 7;
    const baseR = size * 0.34;
    const drawCrownShape = (ox: number, oy: number, rScale: number, phaseShift: number) => {
      ctx.beginPath();
      const steps = 36;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const wob =
          Math.sin(a * lobes + pIdx * 1.7 + phaseShift) * (isConifer ? 0.14 : 0.10) +
          Math.cos(a * (lobes + 4) - pIdx * 2.3) * 0.05;
        const r = baseR * rScale * (1 + wob);
        const px = half + ox + Math.cos(a) * r;
        const py = half + oy + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Base crown mass shaded smoothly from NW (highlight) to SE (shadow)
    drawCrownShape(0, 0, 1.0, 0);
    const grad = ctx.createRadialGradient(
      half - size * 0.13,
      half - size * 0.13,
      size * 0.04,
      half + size * 0.06,
      half + size * 0.06,
      baseR * 1.24
    );
    grad.addColorStop(0, `rgb(${hi[0]}, ${hi[1]}, ${hi[2]})`);
    grad.addColorStop(0.55, `rgb(${mid[0]}, ${mid[1]}, ${mid[2]})`);
    grad.addColorStop(1, `rgb(${lo[0]}, ${lo[1]}, ${lo[2]})`);
    ctx.fillStyle = grad;
    ctx.fill();

    // Soft interior tufted foliage crown volume (gives readable stylized density)
    const tuftCount = isConifer ? 3 : 4;
    for (let t = 0; t < tuftCount; t++) {
      const ang = (t / tuftCount) * Math.PI * 2 + pIdx * 0.9 - 2.3;
      const dist = baseR * (isConifer ? 0.20 : 0.26);
      const tx = Math.cos(ang) * dist - size * 0.03;
      const ty = Math.sin(ang) * dist - size * 0.03;
      const tr = baseR * (isConifer ? 0.44 : 0.46);
      const isLit = Math.cos(ang) * LX + Math.sin(ang) * LY > -0.15;
      const tGrad = ctx.createRadialGradient(tx + half - 2, ty + half - 2, 1, tx + half, ty + half, tr);
      if (isLit) {
        tGrad.addColorStop(0, `rgba(${Math.min(255, hi[0] + 12)}, ${Math.min(255, hi[1] + 11)}, ${Math.min(255, hi[2] + 8)}, 0.48)`);
        tGrad.addColorStop(1, `rgba(${mid[0]}, ${mid[1]}, ${mid[2]}, 0)`);
      } else {
        tGrad.addColorStop(0, `rgba(${lo[0]}, ${lo[1]}, ${lo[2]}, 0.36)`);
        tGrad.addColorStop(1, `rgba(${lo[0]}, ${lo[1]}, ${lo[2]}, 0)`);
      }
      ctx.fillStyle = tGrad;
      ctx.beginPath();
      ctx.arc(half + tx, half + ty, tr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Subtle sunlit upper crown tip on conifers for crisp top-down relief
    if (isConifer) {
      drawCrownShape(-size * 0.035, -size * 0.035, 0.46, 0.8);
      const topGrad = ctx.createRadialGradient(
        half - size * 0.08,
        half - size * 0.08,
        0.5,
        half - size * 0.03,
        half - size * 0.03,
        baseR * 0.54
      );
      topGrad.addColorStop(0, `rgba(${Math.min(255, hi[0] + 16)}, ${Math.min(255, hi[1] + 15)}, ${Math.min(255, hi[2] + 10)}, 0.55)`);
      topGrad.addColorStop(1, `rgba(${mid[0]}, ${mid[1]}, ${mid[2]}, 0)`);
      ctx.fillStyle = topGrad;
      ctx.fill();
    }

    // Very soft ambient canopy rim darkening (never a comic black outline!)
    drawCrownShape(0, 0, 1.0, 0);
    ctx.strokeStyle = `rgba(${Math.max(18, lo[0] - 10)}, ${Math.max(24, lo[1] - 10)}, ${Math.max(20, lo[2] - 8)}, 0.22)`;
    ctx.lineWidth = 1.3;
    ctx.stroke();

    return c;
  });

  // Soft elliptical SE ground shadow sprite
  const shadow = document.createElement('canvas');
  shadow.width = size;
  shadow.height = size;
  const sctx = shadow.getContext('2d');
  if (sctx) {
    const sg = sctx.createRadialGradient(half, half, size * 0.08, half, half, size * 0.44);
    sg.addColorStop(0, 'rgba(20, 30, 22, 0.36)');
    sg.addColorStop(0.65, 'rgba(20, 30, 22, 0.16)');
    sg.addColorStop(1, 'rgba(20, 30, 22, 0)');
    sctx.fillStyle = sg;
    sctx.beginPath();
    sctx.arc(half, half, size * 0.44, 0, Math.PI * 2);
    sctx.fill();
  }

  cachedCrownSprites = sprites;
  cachedShadowSprite = shadow;
  return { sprites, shadow };
}

// ---------- Marching-Squares Contour Extractor (Resolution-Independent Lines!) ----------

/**
 * Extracts clean line segments along `field === iso` directly from the computed
 * scalar grid. Because segments are emitted in world coordinates, they render
 * razor-sharp at every zoom level (0.4x to 2.8x Retina!).
 */
function extractContours(
  field: Float32Array,
  gw: number,
  gh: number,
  iso: number,
  worldScale: number,
  maskField?: Float32Array,
  maskMin = 0.0,
  maskMax = 1.0
): PolyLineSeg[] {
  const segs: PolyLineSeg[] = [];
  const invS = 1 / worldScale;

  // Step by 2 grid cells for smooth, natural, non-stair-stepped cartographic lines
  const step = 2;
  const lerpIso = (v1: number, v2: number): number => {
    const d = v2 - v1;
    if (Math.abs(d) < 1e-6) return 0.5;
    return clamp01((iso - v1) / d);
  };

  for (let y = 0; y < gh - step; y += step) {
    const row0 = y * gw;
    const row1 = (y + step) * gw;
    for (let x = 0; x < gw; x += step) {
      if (maskField) {
        const mv = maskField[row0 + x];
        if (mv < maskMin || mv > maskMax) continue;
      }

      const stepX = x + step < gw ? step : gw - x;
      const xNext = x + step < gw ? x + step : 0;
      const v0 = field[row0 + x];             // TL
      const v1 = field[row0 + xNext];         // TR
      const v2 = field[row1 + xNext];         // BR
      const v3 = field[row1 + x];             // BL

      let idx = 0;
      if (v0 >= iso) idx |= 8;
      if (v1 >= iso) idx |= 4;
      if (v2 >= iso) idx |= 2;
      if (v3 >= iso) idx |= 1;
      if (idx === 0 || idx === 15) continue;

      const x0 = x * invS;
      const y0 = y * invS;
      const dx = stepX * invS;
      const dy = step * invS;

      const topX = x0 + lerpIso(v0, v1) * dx;
      const topY = y0;
      const rightX = x0 + dx;
      const rightY = y0 + lerpIso(v1, v2) * dy;
      const botX = x0 + lerpIso(v3, v2) * dx;
      const botY = y0 + dy;
      const leftX = x0;
      const leftY = y0 + lerpIso(v0, v3) * dy;

      const push = (ax: number, ay: number, bx: number, by: number) => {
        segs.push({ x1: ax, y1: ay, x2: bx, y2: by });
      };

      switch (idx) {
        case 1:
        case 14:
          push(leftX, leftY, botX, botY);
          break;
        case 2:
        case 13:
          push(botX, botY, rightX, rightY);
          break;
        case 3:
        case 12:
          push(leftX, leftY, rightX, rightY);
          break;
        case 4:
        case 11:
          push(topX, topY, rightX, rightY);
          break;
        case 5:
          push(leftX, leftY, topX, topY);
          push(botX, botY, rightX, rightY);
          break;
        case 6:
        case 9:
          push(topX, topY, botX, botY);
          break;
        case 7:
        case 8:
          push(leftX, leftY, topX, topY);
          break;
        case 10:
          push(leftX, leftY, botX, botY);
          push(topX, topY, rightX, rightY);
          break;
      }
    }
  }

  return segs;
}

// ---------- Range Connectivity Axis Precomputation ----------

interface TileRangeInfo {
  dirX: number;
  dirY: number;
  isMassif: boolean;
  hasNeighborMountain: boolean;
  ridgeNeighbors: number;
  hillNeighbors: number;
  isFoothill: boolean;
  isPlateauHint: boolean;
}

function precomputeTileRangeInfo(state: GameState): TileRangeInfo[] {
  const { width, height, tiles } = state;
  const info: TileRangeInfo[] = new Array(width * height);

  for (let y = 0; y < height; y++) {
    const dirs = DIRS_ODD_R[y & 1];
    for (let x = 0; x < width; x++) {
      const idx = y * width + x;
      const t = tiles[idx].terrain;
      let sumCos2 = 0;
      let sumSin2 = 0;
      let mCount = 0;
      let rCount = 0;
      let hCount = 0;
      let pCount = 0;

      for (let d = 0; d < 6; d++) {
        const nx = wrapX(x + dirs[d][0], width);
        const ny = y + dirs[d][1];
        if (ny < 0 || ny >= height) continue;
        const nt = tiles[ny * width + nx].terrain;
        if (nt === 4 || nt === 6) {
          mCount++;
          if (nt === 6) rCount++;
          // Double-angle average finds the undirected line axis of the mountain chain!
          const [cx1, cy1] = hexCenter(x, y);
          const [rawCx2, cy2] = hexCenter(nx, ny);
          let dx = rawCx2 - cx1;
          const wrapW = wrapWorldWidth(width);
          if (dx > wrapW * 0.5) dx -= wrapW;
          if (dx < -wrapW * 0.5) dx += wrapW;
          const dy = cy2 - cy1;
          const ang = Math.atan2(dy, dx);
          const wt = nt === 6 ? 1.5 : 1.0;
          sumCos2 += Math.cos(ang * 2) * wt;
          sumSin2 += Math.sin(ang * 2) * wt;
        } else if (nt === 3) {
          hCount++;
        } else if (nt === 1 || nt === 5) {
          pCount++;
        }
      }

      // Default subtle continental range strike (~NE-SW) if isolated mountain
      const fallbackAng = -0.58 + (hashInt(x * 73 + y * 139, state.config.seed) - 0.5) * 0.65;
      const mag = Math.hypot(sumCos2, sumSin2);
      const axisAng = mag > 0.2 ? 0.5 * Math.atan2(sumSin2, sumCos2) : fallbackAng;

      info[idx] = {
        dirX: Math.cos(axisAng),
        dirY: Math.sin(axisAng),
        isMassif: t === 6,
        hasNeighborMountain: mCount > 0,
        ridgeNeighbors: rCount,
        hillNeighbors: hCount,
        isFoothill: t === 3 && mCount > 0,
        isPlateauHint:
          t === 3 &&
          mCount === 0 &&
          (hCount >= 3 || (hCount >= 2 && pCount >= 2)) &&
          hashInt(x * 313 + y * 97, state.config.seed + 71) > 0.48,
      };
    }
  }
  return info;
}

// ---------- Mipmap Pyramid Builder ----------

function buildMipPyramid(source: HTMLCanvasElement): TerrainMipLevel[] {
  const mips: TerrainMipLevel[] = [{ canvas: source, scale: 1 }];
  let prev = source;
  let scale = 1;

  for (let level = 0; level < 2; level++) {
    const nw = Math.max(1, Math.round(prev.width * 0.5));
    const nh = Math.max(1, Math.round(prev.height * 0.5));
    if (nw < 128 || nh < 64) break;
    const c = document.createElement('canvas');
    c.width = nw;
    c.height = nh;
    const ctx = c.getContext('2d');
    if (!ctx) break;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(prev, 0, 0, nw, nh);
    scale *= 0.5;
    mips.push({ canvas: c, scale });
    prev = c;
  }

  return mips;
}

// ---------- Core Continuous Physical Relief & Biome Baker ----------

/**
 * Generates the complete unified stylized military strategy terrain cache for
 * the current planet map. Completely preserves `state.tiles` gameplay data.
 */
export function buildStylizedTerrainCache(
  state: GameState,
  key: string
): StylizedTerrainCache {
  const { width, height, tiles } = state;
  const seed = state.config.seed;
  const wrapW = wrapWorldWidth(width);
  const mapH = height * HEX_SIZE * 1.5 + HEX_SIZE * 0.5;

  // Choose base raster resolution intelligently from map architecture:
  // ~1.1-1.35x world pixels gives silky smooth heightfield & slopes (<200ms bake),
  // while vector contours & viewport-culled tree crown sprites stay razor sharp at ANY zoom!
  const baseScale = width >= 28 ? 1.0 : width >= 20 ? 1.15 : 1.3;
  const gw = Math.max(2, Math.ceil(wrapW * baseScale));
  const gh = Math.max(2, Math.ceil(mapH * baseScale));
  const invS = 1 / baseScale;

  const rangeInfo = precomputeTileRangeInfo(state);
  const { sprites: crownSprites, shadow: crownShadowSprite } = ensureCrownSprites();

  // Precompute hex centers into flat Float32Arrays for super-fast tight-loop lookup
  const hexCx = new Float32Array(width * height);
  const hexCy = new Float32Array(width * height);
  const hexTerr = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const [cx, cy] = hexCenter(x, y);
      hexCx[i] = cx;
      hexCy[i] = cy;
      hexTerr[i] = tiles[i].terrain;
    }
  }

  // Scalar fields at raster resolution
  const totalPx = gw * gh;
  const elevField = new Float32Array(totalPx);
  const landField = new Float32Array(totalPx);
  const plateauField = new Float32Array(totalPx);

  // Per-pixel biome weights (8 terrain types) & derived properties stored for shading pass
  const wWaterArr = new Float32Array(totalPx);
  const wPlainsArr = new Float32Array(totalPx);
  const wForestArr = new Float32Array(totalPx);
  const wHillsArr = new Float32Array(totalPx);
  const wMtnArr = new Float32Array(totalPx);
  const wDesertArr = new Float32Array(totalPx);
  const wRidgeArr = new Float32Array(totalPx);
  const wGlacierArr = new Float32Array(totalPx);
  const duneField = new Float32Array(totalPx);
  const stepField = new Float32Array(totalPx);
  const rockMaskArr = new Float32Array(totalPx);
  const macroArr = new Float32Array(totalPx);

  // Hex interpolation kernel radius (~1.62 * HEX_SIZE blends seamlessly across hex edges
  // without blurring single-hex strategic identity!)
  const kernelR = HEX_SIZE * 1.68;
  const kernelR2 = kernelR * kernelR;
  const rowStep = HEX_SIZE * 1.5;
  const colStep = HEX_SIZE * SQRT3;

  // --- Pass 1: Continuous Biome Weight Field + Unified Sculpted Heightfield ---
  for (let py = 0; py < gh; py++) {
    const wy = py * invS;
    const rowOff = py * gw;

    // Gentle latitude factor (0 = poles, 1 = equator) for subtle natural steppe/climate tinting
    const latNorm = Math.sin(clamp01(wy / mapH) * Math.PI);

    for (let px = 0; px < gw; px++) {
      const wx = px * invS;
      const idx = rowOff + px;

      // Subtle low-frequency cylindrical domain warp breaks geometric hex straight lines!
      const warpX =
        (cylFbm(wx, wy, wrapW, Math.max(4, Math.round(width * 0.5)), 2, seed + 19) - 0.5) * 16.5 +
        (cylValueNoise(wx, wy, wrapW, Math.max(6, Math.round(width * 1.0)), seed + 53) - 0.5) * 7.5;
      const warpY =
        (cylFbm(wx, wy, wrapW, Math.max(4, Math.round(width * 0.5)), 2, seed + 37) - 0.5) * 16.5 +
        (cylValueNoise(wx, wy, wrapW, Math.max(6, Math.round(width * 1.0)), seed + 79) - 0.5) * 7.5;

      const swx = wx + warpX;
      const swy = wy + warpY;

      const approxRow = Math.round((swy - HEX_SIZE) / rowStep);
      const rMin = Math.max(0, approxRow - 1);
      const rMax = Math.min(height - 1, approxRow + 1);

      let w0 = 0;
      let w1 = 0;
      let w2 = 0;
      let w3 = 0;
      let w4 = 0;
      let w5 = 0;
      let w6 = 0;
      let w7 = 0;
      let wSum = 0;
      let dirXSum = 0;
      let dirYSum = 0;
      let dirWSum = 0;
      let plateauHintSum = 0;

      for (let ry = rMin; ry <= rMax; ry++) {
        const cy = HEX_SIZE * 1.5 * ry + HEX_SIZE;
        const dy = swy - cy;
        if (dy > kernelR || dy < -kernelR) continue;
        const oddOffset = 0.5 * (ry & 1);
        const approxCol = Math.round((swx - HEX_SIZE) / colStep - oddOffset);

        for (let cxOff = -1; cxOff <= 1; cxOff++) {
          const rx = wrapX(approxCol + cxOff, width);
          const ti = ry * width + rx;
          let dx = swx - hexCx[ti];
          if (dx > wrapW * 0.5) dx -= wrapW;
          else if (dx < -wrapW * 0.5) dx += wrapW;
          if (dx > kernelR || dx < -kernelR) continue;

          const d2 = dx * dx + dy * dy;
          if (d2 >= kernelR2) continue;

          // Smooth Wendland-like compact kernel: strong center identity, C2 silky border blend
          const t = 1 - Math.sqrt(d2) / kernelR;
          const k = t * t * (3 - 2 * t);
          const kStrong = k * k; // slightly sharper core preserves single-hex gameplay clarity

          const terr = hexTerr[ti];
          wSum += kStrong;
          if (terr === 0) w0 += kStrong;
          else if (terr === 1) w1 += kStrong;
          else if (terr === 2) w2 += kStrong;
          else if (terr === 3) {
            w3 += kStrong;
            if (rangeInfo[ti].isPlateauHint) plateauHintSum += kStrong;
          } else if (terr === 4) {
            w4 += kStrong;
            dirXSum += rangeInfo[ti].dirX * kStrong;
            dirYSum += rangeInfo[ti].dirY * kStrong;
            dirWSum += kStrong;
          } else if (terr === 5) w5 += kStrong;
          else if (terr === 6) {
            w6 += kStrong;
            dirXSum += rangeInfo[ti].dirX * kStrong * 1.4;
            dirYSum += rangeInfo[ti].dirY * kStrong * 1.4;
            dirWSum += kStrong * 1.4;
          } else if (terr === 7) w7 += kStrong;
        }
      }

      if (wSum < 1e-6) {
        w0 = 1;
        wSum = 1;
      }
      const invW = 1 / wSum;
      w0 *= invW;
      w1 *= invW;
      w2 *= invW;
      w3 *= invW;
      w4 *= invW;
      w5 *= invW;
      w6 *= invW;
      w7 *= invW;

      wWaterArr[idx] = w0;
      wPlainsArr[idx] = w1;
      wForestArr[idx] = w2;
      wHillsArr[idx] = w3;
      wMtnArr[idx] = w4;
      wDesertArr[idx] = w5;
      wRidgeArr[idx] = w6;
      wGlacierArr[idx] = w7;

      const landRaw = 1 - w0;
      landField[idx] = landRaw;

      // Broad calm low-frequency planetary undulation (no noisy speckles!)
      const macroNoise = cylFbm(wx, wy, wrapW, Math.max(4, Math.round(width * 0.45)), 3, seed + 131);
      macroArr[idx] = macroNoise;
      const rollNoise = landRaw > 0.48
        ? cylFbm(wx, wy, wrapW, Math.max(8, Math.round(width * 0.9)), 2, seed + 257)
        : 0.5;

      // Steppe dryness emerges organically near deserts, hills, and warm equatorial belts
      if (w1 > 0.001) {
        const aridPull = smoothstep(0.08, 0.58, w5 * 1.65 + w3 * 0.35 + (macroNoise - 0.35) * 0.45 + latNorm * 0.14);
        stepField[idx] = aridPull * w1;
      }

      // Compute desert dune/mesa waves only where desert weight contributes
      let duneWave = 0.5;
      let desertMesa = 0;
      if (w5 > 0.005) {
        const duneCyclesX = Math.max(8, Math.round((wrapW * 0.165) / (Math.PI * 2)));
        const duneFreqX = (duneCyclesX * Math.PI * 2) / wrapW;
        const dunePhase = cylValueNoise(wx, wy, wrapW, Math.max(10, Math.round(width * 1.6)), seed + 389);
        const duneBroad = Math.sin(wx * duneFreqX + wy * 0.085 + dunePhase * 2.6) * 0.5 + 0.5;
        duneWave = smoothstep(0.05, 0.95, duneBroad);
        duneField[idx] = duneWave;

        if (w5 > 0.25) {
          const mesaNoise = cylFbm(wx, wy, wrapW, Math.max(6, Math.round(width * 0.75)), 2, seed + 503);
          desertMesa = smoothstep(0.58, 0.72, mesaNoise) * smoothstep(0.25, 0.65, w5);
        }
      }

      // Local mountain range strike vector (defaults to graceful NW/NE strike)
      let dirX = 0.82;
      let dirY = -0.57;
      if (dirWSum > 0.01) {
        const dLen = Math.hypot(dirXSum, dirYSum) || 1;
        dirX = dirXSum / dLen;
        dirY = dirYSum / dLen;
      }

      // Compute unified sculpted physical heightfield
      let elev = 0;
      if (landRaw <= 0.48) {
        // Ocean bathymetry smoothly dropping from shallow coast down to deep basins
        const shoreT = clamp01(landRaw / 0.48); // 0=deep, 1=coastline
        const bathy = Math.pow(shoreT, 1.8) * 0.14 - 0.16 + (macroNoise - 0.5) * 0.045;
        elev = bathy;
      } else {
        // Smooth coastal ramp rising gently onto land (no harsh vertical shelf on beaches)
        const coastRamp = smoothstep(0.46, 0.66, landRaw);

        // Flat plains & calm grassland base
        const plainsElev = 0.08 + macroNoise * 0.05 + (rollNoise - 0.5) * 0.018;

        // Desert: gentle dune swells + occasional flat elevated sandstone mesas
        const desertElev = 0.08 + macroNoise * 0.045 + duneWave * 0.026 + desertMesa * 0.095;

        // Forest floor: calm gently rolling woodland ground
        const forestElev = 0.09 + macroNoise * 0.06 + (rollNoise - 0.5) * 0.022;

        // Hills & Plateaus: BROAD, rolling domes with soft terrace flattening on plateaus!
        let hillElev = 0.15;
        let hillWave = 0;
        if (w3 > 0.005) {
          const hillDomeRaw = cylFbm(wx, wy, wrapW, Math.max(6, Math.round(width * 0.72)), 2, seed + 613);
          hillWave = smoothstep(0.18, 0.86, hillDomeRaw * 0.78 + rollNoise * 0.22);
          const platStrength = clamp01(plateauHintSum * invW * 1.9);
          // Plateau bench: smooth stepped top so elevated flat areas read clearly against rolling slopes
          const plateauElev = smoothstep(0.30, 0.50, hillWave) * 0.16 + 0.16 + (macroNoise - 0.5) * 0.02;
          const rollingHillElev = 0.15 + hillWave * 0.23 + (macroNoise - 0.5) * 0.03;
          hillElev = lerp(rollingHillElev, plateauElev, platStrength);
          plateauField[idx] = platStrength * smoothstep(0.28, 0.62, w3);
        }

        // Mountains & Impassable Alpine Ridges:
        // Elongated continuous mountain ranges driven by connectivity axis + soft rounded ridge crests!
        const mtnMass = clamp01(w4 + w6 * 1.15);
        const ridgeProfile =
          mtnMass > 0.04
            ? directionalRidge(wx, wy, dirX, dirY, wrapW, width, seed + 811)
            : 0;
        // Broad continuous shoulder lifts mountain skirts smoothly from adjacent foothills/hills
        const mtnShoulder = smoothstep(0.05, 0.62, mtnMass);
        const mtnElev = 0.24 + mtnShoulder * 0.30 + mtnShoulder * ridgeProfile * 0.34;
        const ridgeElev = 0.34 + smoothstep(0.06, 0.66, w6 + w4 * 0.55) * 0.38 + ridgeProfile * 0.36;

        // Glaciers: calm elevated polar ice sheet with gentle broad pressure folds
        const glacierElev = 0.20 + smoothstep(0.22, 0.72, macroNoise) * 0.14 + (rollNoise - 0.5) * 0.035;

        const landW = Math.max(1e-5, w1 + w2 + w3 + w4 + w5 + w6 + w7);
        const blendedLand =
          (plainsElev * w1 +
            forestElev * w2 +
            hillElev * w3 +
            mtnElev * w4 +
            desertElev * w5 +
            ridgeElev * w6 +
            glacierElev * w7) /
          landW;

        // Soft rocky transition mask where slopes climb from hills/plateaus into mountains or desert mesas
        rockMaskArr[idx] = clamp01(desertMesa * 0.8 + (w4 * 0.85 + w6 * 1.0) + Math.max(0, hillWave - 0.68) * w3 * 1.3);

        elev = coastRamp * blendedLand + (1 - coastRamp) * 0.015;
      }

      elevField[idx] = elev;
    }
  }

  // --- Pass 2: Precompute Fast Box-Blurred Elevation for Soft Ambient Occlusion ---
  // (Smooth soft valley/slope occlusion without harsh dark crevices!)
  const aoElev = new Float32Array(totalPx);
  const aoTmp = new Float32Array(totalPx);
  const aoRad = Math.max(4, Math.round(HEX_SIZE * 0.26 * baseScale));
  const invSpan = 1 / (aoRad * 2 + 1);

  // Horizontal separable blur (cylindrically wrapped!)
  for (let py = 0; py < gh; py++) {
    const row = py * gw;
    let acc = 0;
    for (let k = -aoRad; k <= aoRad; k++) {
      acc += elevField[row + ((k % gw) + gw) % gw];
    }
    aoTmp[row] = acc * invSpan;
    for (let px = 1; px < gw; px++) {
      const addX = (px + aoRad) % gw;
      const subX = (px - aoRad - 1 + gw) % gw;
      acc += elevField[row + addX] - elevField[row + subX];
      aoTmp[row + px] = acc * invSpan;
    }
  }
  // Vertical separable blur
  for (let px = 0; px < gw; px++) {
    let acc = 0;
    for (let k = -aoRad; k <= aoRad; k++) {
      const sy = k < 0 ? 0 : k >= gh ? gh - 1 : k;
      acc += aoTmp[sy * gw + px];
    }
    aoElev[px] = acc * invSpan;
    for (let py = 1; py < gh; py++) {
      const addY = py + aoRad >= gh ? gh - 1 : py + aoRad;
      const subY = py - aoRad - 1 < 0 ? 0 : py - aoRad - 1;
      acc += aoTmp[addY * gw + px] - aoTmp[subY * gw + px];
      aoElev[py * gw + px] = acc * invSpan;
    }
  }

  // --- Pass 3: Compose Unified Shaded Relief Raster (NW Illumination + Imhof Color Split) ---
  const reliefCanvas = document.createElement('canvas');
  reliefCanvas.width = gw;
  reliefCanvas.height = gh;
  const rctx = reliefCanvas.getContext('2d');
  if (!rctx) {
    return {
      key,
      tilesRef: state.tiles,
      wrapW,
      mapH,
      baseScale,
      mips: [{ canvas: reliefCanvas, scale: 1 }],
      reliefOnlyMips: [{ canvas: reliefCanvas, scale: 1 }],
      coastLines: [],
      shelfLines: [],
      contourMinor: [],
      contourMajor: [],
      plateauRims: [],
      ridgeHighlights: [],
      ridgeShadows: [],
      trees: [],
      crownSprites,
      crownShadowSprite,
    };
  }

  const img = rctx.createImageData(gw, gh);
  const data = img.data;

  // Heightfield gradient sampling stride matched cleanly to world scale.
  // `shadeStrength` is strictly in world-space units (NOT multiplied by baseScale)
  // so small, medium, and large maps share identical soft directional relief!
  const gStep = Math.max(1, Math.round(baseScale * 1.5));
  const shadeStrength = 44.0;

  const ridgeHighlights: RidgeAccent[] = [];
  const ridgeShadows: RidgeAccent[] = [];

  for (let py = 0; py < gh; py++) {
    const rowOff = py * gw;
    const pyN = py - gStep < 0 ? 0 : py - gStep;
    const pyS = py + gStep >= gh ? gh - 1 : py + gStep;
    const dyWorld = (pyS - pyN) * invS;

    for (let px = 0; px < gw; px++) {
      const idx = rowOff + px;
      const pIdx = idx * 4;

      const pxW = (px - gStep + gw) % gw;
      const pxE = (px + gStep) % gw;
      const dxWorld = gStep * 2 * invS;

      const e = elevField[idx];
      const eL = elevField[rowOff + pxW];
      const eR = elevField[rowOff + pxE];
      const eU = elevField[pyN * gw + px];
      const eD = elevField[pyS * gw + px];

      const dEdx = (eR - eL) / Math.max(1e-4, dxWorld);
      const dEdy = (eD - eU) / Math.max(1e-4, dyWorld);
      const slope = Math.hypot(dEdx, dEdy);

      // Soft surface normal tilted for unified NW atlas relief
      const nx = -dEdx * shadeStrength;
      const ny = -dEdy * shadeStrength;
      const nz = 1.0;
      const nLen = Math.hypot(nx, ny, nz);
      const ndotl = (nx * LX + ny * LY + nz * LZ) / nLen;

      // Soft centered directional shading (0..1, zero harsh black!)
      const rawHill = clamp01(0.5 + (ndotl - LZ) * 0.88);
      const aoDiff = aoElev[idx] - e;
      const ao = clamp01(1.0 - Math.max(0, aoDiff) * 2.5);

      const landRaw = landField[idx];
      const wx = px * invS;
      const wy = py * invS;

      // Subtle shared fine matte paper grain (very restrained, zero speckle!)
      const grain = (hash2DPeriodic(px, py, gw, 919) - 0.5) * 3.0;

      if (landRaw <= 0.48) {
        // ---- Terraced Military-Atlas Bathymetric Ocean ----
        const depthT = clamp01(landRaw / 0.48); // 0=deep, 1=shore
        const bands = 4;
        const scaled = depthT * bands;
        const frac = scaled - Math.floor(scaled);
        const terraced = (Math.floor(scaled) + smoothstep(0.30, 0.70, frac)) / bands;
        const bt = depthT * 0.62 + terraced * 0.38;

        // Soft nearshore turquoise-slate shallow shelf glow right along land edges
        const shallow = smoothstep(0.76, 1.0, depthT);

        // Deep muted slate-navy (36,54,70) -> continental shelf (68,98,116) -> nearshore (96,128,138)
        let r = lerp(36, 66, bt) + shallow * 24;
        let g = lerp(54, 94, bt) + shallow * 30;
        let b = lerp(70, 112, bt) + shallow * 24;

        // Whisper-soft bathymetric sheen
        const sheen = (e - aoElev[idx]) * 18;
        r += sheen + grain * 0.8;
        g += sheen + grain * 0.8;
        b += sheen * 0.9 + grain * 0.7;

        data[pIdx] = Math.max(0, Math.min(255, Math.round(r)));
        data[pIdx + 1] = Math.max(0, Math.min(255, Math.round(g)));
        data[pIdx + 2] = Math.max(0, Math.min(255, Math.round(b)));
        data[pIdx + 3] = 255;
        continue;
      }

      // ---- Unified Land Biomes ----
      const w1 = wPlainsArr[idx];
      const w2 = wForestArr[idx];
      const w3 = wHillsArr[idx];
      const w4 = wMtnArr[idx];
      const w5 = wDesertArr[idx];
      const w6 = wRidgeArr[idx];
      const w7 = wGlacierArr[idx];
      const wSum = Math.max(1e-5, w1 + w2 + w3 + w4 + w5 + w6 + w7);

      const macroVar = macroArr[idx];
      const steppe = stepField[idx] / Math.max(0.001, w1 || 1);
      const dune = duneField[idx];
      const plat = plateauField[idx];
      const rock = rockMaskArr[idx];

      // 1. Plains / Grasslands & Steppe — calm muted sage-olive transitioning to dry straw
      const pR = lerp(112, 146, clamp01(steppe * 0.82 + (macroVar - 0.35) * 0.38));
      const pG = lerp(124, 138, clamp01(steppe * 0.75 + (macroVar - 0.35) * 0.32));
      const pB = lerp(88, 102, clamp01(steppe * 0.78 + (macroVar - 0.35) * 0.25));

      // 2. Forest floor — muted olive-moss carpet slightly deepened in dense woodland cores
      const coreShade = smoothstep(0.32, 0.78, w2) * 0.18;
      const fR = lerp(68, 84, macroVar) * (1 - coreShade);
      const fG = lerp(82, 98, macroVar) * (1 - coreShade);
      const fB = lerp(54, 66, macroVar) * (1 - coreShade);

      // 3. Hills & Plateaus — warm khaki-taupe rolling upland; flat plateaus slightly paler & calmer
      const hR = lerp(120, 148, clamp01(macroVar * 0.50 + plat * 0.38 + (e - 0.16) * 0.95));
      const hG = lerp(116, 138, clamp01(macroVar * 0.48 + plat * 0.36 + (e - 0.16) * 0.72));
      const hB = lerp(88, 110, clamp01(macroVar * 0.44 + plat * 0.32 + (e - 0.16) * 0.56));

      // 4. Mountains — broad weathered warm slate-granite slopes with soft high-crest frost
      const mElevT = smoothstep(0.30, 0.76, e);
      const mSnow = smoothstep(0.68, 0.88, e) * (0.42 + 0.58 * clamp01(ndotl * 1.1));
      const mRockR = lerp(110, 138, mElevT) + (macroVar - 0.5) * 8;
      const mRockG = lerp(108, 134, mElevT) + (macroVar - 0.5) * 7;
      const mRockB = lerp(98, 126, mElevT) + (macroVar - 0.5) * 6;
      const mR = lerp(mRockR, 184, mSnow * 0.58);
      const mG = lerp(mRockG, 186, mSnow * 0.58);
      const mB = lerp(mRockB, 188, mSnow * 0.58);

      // 5. Desert — muted dusty sand, warm ochre dunes, subtle rocky reg flats
      const dRock = smoothstep(0.45, 0.88, rock);
      const dBaseR = lerp(160, 178, dune) + (macroVar - 0.5) * 10;
      const dBaseG = lerp(140, 158, dune) + (macroVar - 0.5) * 8;
      const dBaseB = lerp(106, 122, dune) + (macroVar - 0.5) * 6;
      const dR = lerp(dBaseR, 132, dRock * 0.65);
      const dG = lerp(dBaseG, 118, dRock * 0.65);
      const dB = lerp(dBaseB, 96, dRock * 0.65);

      // 6. Impassable Alpine Ridges — grand slate crags & muted matte overcast snow crests
      const rSnow = smoothstep(0.48, 0.74, e) * clamp01(1.18 - slope * 6.5);
      const rR = lerp(100, 198, rSnow);
      const rG = lerp(104, 204, rSnow);
      const rB = lerp(112, 210, rSnow);

      // 7. Glacier — calm overcast polar ice sheet with gentle blue-grey tonal folds
      const gFold = smoothstep(0.20, 0.78, (e - 0.16) * 2.8 + macroVar * 0.3);
      const gR = lerp(150, 192, gFold);
      const gG = lerp(164, 202, gFold);
      const gB = lerp(176, 208, gFold);

      let r = (pR * w1 + fR * w2 + hR * w3 + mR * w4 + dR * w5 + rR * w6 + gR * w7) / wSum;
      let g = (pG * w1 + fG * w2 + hG * w3 + mG * w4 + dG * w5 + rG * w6 + gG * w7) / wSum;
      let b = (pB * w1 + fB * w2 + hB * w3 + mB * w4 + dB * w5 + rB * w6 + gB * w7) / wSum;

      // Subtle rocky bedrock exposure along steeper foothill/plateau transition slopes
      const slopeRock = smoothstep(0.0085, 0.022, slope) * (1 - w7 * 0.9) * (1 - w2 * 0.6);
      if (slopeRock > 0.01) {
        r = lerp(r, 122, slopeRock * 0.26);
        g = lerp(g, 116, slopeRock * 0.26);
        b = lerp(b, 102, slopeRock * 0.26);
      }

      // Soft warm sandy / pebbled beach ribbon right along the true organic coastline!
      const coastalRim = smoothstep(0.62, 0.48, landRaw);
      if (coastalRim > 0.01 && w7 < 0.45 && w6 < 0.35) {
        const isRockyShore = clamp01(w3 + w4 * 1.4);
        const sR = lerp(166, 124, isRockyShore);
        const sG = lerp(152, 118, isRockyShore);
        const sB = lerp(122, 104, isRockyShore);
        const blend = coastalRim * (0.48 - 0.14 * isRockyShore);
        r = lerp(r, sR, blend);
        g = lerp(g, sG, blend);
        b = lerp(b, sB, blend);
      }

      // Consistent Imhof directional hillshade (warm NW light, cool muted slate SE shadow!)
      const relWeight = clamp01(0.45 + w3 * 0.42 + w4 * 0.56 + w6 * 0.56 + w5 * 0.24 + w7 * 0.26);
      const sunAmt = Math.max(0, rawHill - 0.5) * 2 * relWeight;     // NW sunlit slopes
      const shadeAmt = Math.max(0, 0.5 - rawHill) * 2 * relWeight;   // SE shadowed slopes

      // Subtle warm highlight toward muted ivory-ochre (never blown-out white!)
      r = lerp(r, 240, sunAmt * 0.28);
      g = lerp(g, 232, sunAmt * 0.25);
      b = lerp(b, 206, sunAmt * 0.17);

      // Subtle cool slate shadow (readability without harsh black crevices!)
      const coolShR = lerp(48, 62, w7 + w6 * 0.5);
      const coolShG = lerp(56, 74, w7 + w6 * 0.5);
      const coolShB = lerp(66, 90, w7 + w6 * 0.5);
      r = lerp(r, coolShR, shadeAmt * 0.42);
      g = lerp(g, coolShG, shadeAmt * 0.39);
      b = lerp(b, coolShB, shadeAmt * 0.32);

      // Soft ambient occlusion settles valleys & mountain bases gently
      const aoFactor = lerp(0.82, 1.0, ao);
      r *= aoFactor;
      g *= aoFactor;
      b *= aoFactor;

      // Subtle hypsometric warmth/clarity boost on higher peaks/plateaus (reads elevation instantly!)
      const elevBoost = smoothstep(0.14, 0.72, e) * 0.065 * (1 - w2);
      r += elevBoost * 18;
      g += elevBoost * 16;
      b += elevBoost * 12;

      // Subtle matte atlas grain
      r += grain;
      g += grain;
      b += grain * 0.92;

      data[pIdx] = Math.max(0, Math.min(255, Math.round(r)));
      data[pIdx + 1] = Math.max(0, Math.min(255, Math.round(g)));
      data[pIdx + 2] = Math.max(0, Math.min(255, Math.round(b)));
      data[pIdx + 3] = 255;

      // Sparse ridge crest accent detection normalized to world step size
      if ((w4 > 0.35 || w6 > 0.30) && py % 3 === 0 && px % 3 === 0 && py > 2 && py < gh - 3) {
        const lapWorld = ((eL + eR + eU + eD) * 0.25 - e) / Math.max(0.5, gStep * invS);
        if (lapWorld < -0.0085 && slope > 0.005) {
          const tx = -dEdy / Math.max(1e-5, slope);
          const ty = dEdx / Math.max(1e-5, slope);
          const len = 3.6;
          const strength = clamp01((-lapWorld - 0.0085) * 45) * (w6 > 0.30 ? 0.88 : 0.65);
          const seg: RidgeAccent = {
            x1: wx - tx * len * 0.5,
            y1: wy - ty * len * 0.5,
            x2: wx + tx * len * 0.5,
            y2: wy + ty * len * 0.5,
            strength,
            isAlpine: w6 > 0.35,
          };
          if (ndotl >= LZ + 0.02) ridgeHighlights.push(seg);
          else if (ndotl <= LZ - 0.06) ridgeShadows.push(seg);
        }
      }
    }
  }

  rctx.putImageData(img, 0, 0);

  // Subtle global matte atlas unification wash so every biome belongs to one printed sheet
  rctx.save();
  rctx.globalAlpha = 0.045;
  rctx.fillStyle = 'rgb(166, 162, 148)';
  rctx.fillRect(0, 0, gw, gh);
  rctx.restore();

  // --- Pass 4: Crisp Vector Cartographic Contours (Extracted Directly From Heightfield!) ---
  const coastLines = extractContours(landField, gw, gh, 0.48, baseScale);
  const shelfLines = extractContours(landField, gw, gh, 0.30, baseScale);
  const contourMinor = extractContours(elevField, gw, gh, 0.24, baseScale, landField, 0.54, 1.0);
  const contourMajor = extractContours(elevField, gw, gh, 0.44, baseScale, landField, 0.58, 1.0);
  const plateauRims = extractContours(elevField, gw, gh, 0.31, baseScale, plateauField, 0.25, 1.0);

  // --- Pass 5: Dense, Tiny Stylized Overlapping Forest Canopies ---
  // Jittered fine Poisson-like grid across the continuous forest weight field!
  // Individual tree canopies are 2.4..4.0 world units radius (~55..65 trees per dense hex),
  // forming lush, coherent overlapping vegetation masses — NEVER isolated giant bushes!
  const trees: ForestTree[] = [];
  const cellSize = 5.6; // dense velvety woods with fast render performance!
  const cols = Math.ceil(wrapW / cellSize);
  const rows = Math.ceil(mapH / cellSize);

  for (let ry = 0; ry < rows; ry++) {
    for (let cx = 0; cx < cols; cx++) {
      const id = ry * cols + cx;
      const jx = (hashInt(id, seed + 1701) - 0.5) * cellSize * 0.86;
      const jy = (hashInt(id, seed + 1907) - 0.5) * cellSize * 0.86;
      const wx = ((cx + 0.5) * cellSize + jx + wrapW) % wrapW;
      const wy = (ry + 0.5) * cellSize + jy;
      if (wy < 2 || wy > mapH - 2) continue;

      const gx = Math.min(gw - 1, Math.max(0, Math.floor(wx * baseScale)));
      const gy = Math.min(gh - 1, Math.max(0, Math.floor(wy * baseScale)));
      const fIdx = gy * gw + gx;

      // Skip ocean, high snow peaks, glaciers & bare desert cores
      if (landField[fIdx] < 0.55) continue;
      const wf = wForestArr[fIdx];
      const wh = wHillsArr[fIdx];
      const wp = wPlainsArr[fIdx];
      const wm = wMtnArr[fIdx];

      // Subtle low-frequency natural woodland clearings/glades inside huge forest belts
      const gladeNoise = cylFbm(wx, wy, wrapW, Math.max(10, Math.round(width * 1.4)), 2, seed + 2203);
      const effectiveForest = wf + (wh * 0.08 + wp * 0.05) * smoothstep(0.18, 0.45, wf);

      // Keep forest strictly where forest weight exists, feathering cleanly at woodland borders
      let spawnProb = 0;
      if (effectiveForest >= 0.24) {
        spawnProb = smoothstep(0.24, 0.60, effectiveForest) * 0.96;
        if (gladeNoise < 0.25) spawnProb *= 0.26; // small natural interior clearings
      } else if (effectiveForest >= 0.14 && gladeNoise > 0.52) {
        // Sparse scattered edge trees tapering naturally out onto neighboring plains/hills
        spawnProb = 0.24 * smoothstep(0.14, 0.24, effectiveForest);
      }

      // Reduce trees on high rocky mountain slopes for realistic timberline!
      if (wm > 0.35 || elevField[fIdx] > 0.52) {
        spawnProb *= smoothstep(0.62, 0.38, elevField[fIdx]);
      }

      if (spawnProb <= 0.02 || hashInt(id, seed + 2411) > spawnProb) continue;

      const sizeRoll = hashInt(id, seed + 2609);
      const edgeTaper = lerp(0.74, 1.0, smoothstep(0.20, 0.60, effectiveForest));
      const r = (2.35 + sizeRoll * 1.65) * edgeTaper;

      // Favor darker conifers toward higher elevation / cooler latitudes
      const latCool = 1 - Math.sin(clamp01(wy / mapH) * Math.PI);
      const coniferProb = clamp01(0.28 + latCool * 0.38 + wh * 0.20 + wm * 0.35);
      const isConifer = hashInt(id, seed + 2801) < coniferProb;

      const variant = isConifer
        ? [0, 1, 4, 7][Math.floor(hashInt(id, seed + 3001) * 4)]
        : [2, 3, 5, 6][Math.floor(hashInt(id, seed + 3001) * 4)];

      const eL = elevField[gy * gw + ((gx - 1 + gw) % gw)];
      const eU = elevField[Math.max(0, gy - 1) * gw + gx];
      const elevLift = clamp01(0.5 + (eL + eU - elevField[fIdx] * 2) * 5) - 0.5;

      trees.push({
        x: wx,
        y: wy,
        r,
        variant,
        tone: (hashInt(id, seed + 3203) - 0.5) * 0.16,
        elevLift,
        isConifer,
      });
    }
  }

  // Sort NW -> SE so overlapping tree crowns stack consistently with the NW sun!
  trees.sort((a, b) => a.y + a.x * 0.22 - (b.y + b.x * 0.22));

  // Build relief-only mip pyramid (used when zoomed IN so live crisp crown sprites replace baked trees cleanly!)
  const reliefOnlyMips = buildMipPyramid(reliefCanvas);

  // Build full composite canvas WITH baked canopy layer + crisp contours for ultra-fast,
  // shimmer-free zoomed-out overview rendering (single blit + mipmap selection!).
  const compositeCanvas = document.createElement('canvas');
  compositeCanvas.width = gw;
  compositeCanvas.height = gh;
  const cctx = compositeCanvas.getContext('2d');
  if (cctx) {
    cctx.imageSmoothingEnabled = true;
    cctx.imageSmoothingQuality = 'high';
    cctx.drawImage(reliefCanvas, 0, 0);

    // Draw subtle baked vector contours onto composite mip base
    cctx.save();
    cctx.scale(baseScale, baseScale);
    drawContourLayer(cctx, shelfLines, 'rgba(130, 166, 184, 0.16)', 0.65);
    drawContourLayer(cctx, contourMinor, 'rgba(58, 52, 42, 0.11)', 0.5);
    drawContourLayer(cctx, plateauRims, 'rgba(72, 62, 48, 0.18)', 0.7);
    drawContourLayer(cctx, contourMajor, 'rgba(48, 44, 38, 0.16)', 0.65);
    drawContourLayer(cctx, coastLines, 'rgba(34, 48, 58, 0.42)', 0.9);
    drawRidgeAccents(cctx, ridgeHighlights, ridgeShadows, 1.0);
    cctx.restore();

    // Bake soft canopy carpet directly into the overview canvas (with toroidal X wrap!)
    cctx.save();
    cctx.scale(baseScale, baseScale);
    drawForestCanopies(cctx, trees, crownSprites, crownShadowSprite, wrapW, 0, wrapW, 0.92);
    cctx.restore();
  }

  const mips = buildMipPyramid(compositeCanvas);

  return {
    key,
    tilesRef: state.tiles,
    wrapW,
    mapH,
    baseScale,
    mips,
    reliefOnlyMips,
    coastLines,
    shelfLines,
    contourMinor,
    contourMajor,
    plateauRims,
    ridgeHighlights,
    ridgeShadows,
    trees,
    crownSprites,
    crownShadowSprite,
  };
}

// ---------- Drawing Helpers ----------

function drawContourLayer(
  ctx: CanvasRenderingContext2D,
  segs: readonly PolyLineSeg[],
  strokeStyle: string,
  lineWidth: number
): void {
  if (segs.length === 0) return;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.beginPath();
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
  }
  ctx.stroke();
}

function drawRidgeAccents(
  ctx: CanvasRenderingContext2D,
  highlights: readonly RidgeAccent[],
  shadows: readonly RidgeAccent[],
  alphaScale: number
): void {
  if (alphaScale <= 0.01) return;
  ctx.lineCap = 'round';

  if (shadows.length > 0) {
    ctx.strokeStyle = `rgba(48, 56, 66, ${(0.22 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    for (let i = 0; i < shadows.length; i++) {
      const s = shadows[i];
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
  }

  if (highlights.length > 0) {
    ctx.strokeStyle = `rgba(222, 224, 218, ${(0.26 * alphaScale).toFixed(3)})`;
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    for (let i = 0; i < highlights.length; i++) {
      const s = highlights[i];
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x2, s.y2);
    }
    ctx.stroke();
  }
}

function drawForestCanopies(
  ctx: CanvasRenderingContext2D,
  trees: readonly ForestTree[],
  crownSprites: readonly HTMLCanvasElement[],
  shadowSprite: HTMLCanvasElement,
  wrapW: number,
  visMinX: number,
  visMaxX: number,
  alphaScale: number
): void {
  if (trees.length === 0 || alphaScale <= 0.01) return;

  const shifts: number[] = [];
  const kMin = Math.floor((visMinX - wrapW) / wrapW);
  const kMax = Math.ceil(visMaxX / wrapW);
  for (let k = kMin; k <= kMax; k++) shifts.push(k * wrapW);

  // Pass 1: Unified soft SE woodland shadow pools (grounds the entire forest mass!)
  ctx.save();
  ctx.globalAlpha = 0.72 * alphaScale;
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    const sr = t.r * 1.48;
    const offX = t.r * 0.42;
    const offY = t.r * 0.46;
    for (let si = 0; si < shifts.length; si++) {
      const px = t.x + shifts[si] + offX;
      if (px + sr < visMinX || px - sr > visMaxX) continue;
      ctx.drawImage(shadowSprite, px - sr, t.y + offY - sr, sr * 2, sr * 2);
    }
  }
  ctx.restore();

  // Pass 2: Crisp soft-shaded overlapping tree crowns (NO ink outlines!)
  ctx.save();
  ctx.globalAlpha = alphaScale;
  for (let i = 0; i < trees.length; i++) {
    const t = trees[i];
    const sprite = crownSprites[t.variant % crownSprites.length];
    const dr = t.r * 1.47; // matches crown shape (0.34/0.50 of sprite canvas)
    for (let si = 0; si < shifts.length; si++) {
      const px = t.x + shifts[si];
      if (px + dr < visMinX || px - dr > visMaxX) continue;
      ctx.drawImage(sprite, px - dr, t.y - dr, dr * 2, dr * 2);
    }
  }
  ctx.restore();
}

/**
 * Selects the optimal mip level matching `effectiveScale = cam.z * dpr`
 * so zoomed-out views never shimmer/alias and panning remains silky smooth.
 */
function pickMip(mips: readonly TerrainMipLevel[], effectiveScale: number, baseScale: number): TerrainMipLevel {
  const ratio = effectiveScale / baseScale;
  for (let i = mips.length - 1; i >= 1; i--) {
    if (ratio <= mips[i].scale * 1.18) {
      return mips[i];
    }
  }
  return mips[0];
}

/**
 * Renders the unified stylized strategy map terrain across all visible cylindrical
 * wrap shifts using adaptive mipmap LOD (far), smooth cross-fade transition,
 * and razor-sharp live vector contours + viewport-culled tree crown sprites (close-up).
 */
export function drawStylizedTerrain(
  ctx: CanvasRenderingContext2D,
  cache: StylizedTerrainCache,
  shifts: readonly number[],
  visMinWx: number,
  visMaxWx: number,
  effectiveScale: number
): void {
  const { wrapW, mapH, baseScale } = cache;

  // Smoothly cross-fade from mipmapped composite overview to crisp live sprites + vectors
  // between 0.95x and 1.28x native raster scale (zero pop, zero blur at 2.8x Retina!).
  const liveBlend = smoothstep(baseScale * 0.95, baseScale * 1.28, effectiveScale);

  if (liveBlend <= 0.01) {
    const mip = pickMip(cache.mips, effectiveScale, baseScale);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const shiftX of shifts) {
      if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
      ctx.drawImage(mip.canvas, shiftX, 0, wrapW, mapH);
    }
    return;
  }

  // Close-up: draw smooth continuous relief base (+ composite cross-fade during transition)
  const reliefMip = cache.reliefOnlyMips[0];
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  for (const shiftX of shifts) {
    if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
    ctx.drawImage(reliefMip.canvas, shiftX, 0, wrapW, mapH);
  }
  if (liveBlend < 0.99) {
    ctx.save();
    ctx.globalAlpha = 1 - liveBlend;
    const compMip = cache.mips[0];
    for (const shiftX of shifts) {
      if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
      ctx.drawImage(compMip.canvas, shiftX, 0, wrapW, mapH);
    }
    ctx.restore();
  }

  // Subtle resolution-independent cartographic contours & crisp coastline
  const contourScale = Math.max(0.62, Math.min(1.12, 1.38 / Math.max(1, effectiveScale * 0.55)));
  ctx.save();
  ctx.globalAlpha = liveBlend;
  for (const shiftX of shifts) {
    if (shiftX + wrapW < visMinWx || shiftX > visMaxWx) continue;
    ctx.save();
    ctx.translate(shiftX, 0);
    drawContourLayer(ctx, cache.shelfLines, 'rgba(130, 166, 184, 0.16)', 0.55 * contourScale);
    drawContourLayer(ctx, cache.contourMinor, 'rgba(54, 48, 38, 0.12)', 0.42 * contourScale);
    drawContourLayer(ctx, cache.plateauRims, 'rgba(72, 62, 46, 0.20)', 0.62 * contourScale);
    drawContourLayer(ctx, cache.contourMajor, 'rgba(46, 42, 36, 0.18)', 0.56 * contourScale);
    drawContourLayer(ctx, cache.coastLines, 'rgba(28, 42, 52, 0.46)', 0.80 * contourScale);
    drawRidgeAccents(ctx, cache.ridgeHighlights, cache.ridgeShadows, 0.92);
    ctx.restore();
  }
  ctx.restore();

  // Viewport-culled crisp overlapping stylized tree canopies (razor-sharp at 2.8x zoom!)
  drawForestCanopies(
    ctx,
    cache.trees,
    cache.crownSprites,
    cache.crownShadowSprite,
    wrapW,
    visMinWx - 10,
    visMaxWx + 10,
    0.96 * liveBlend
  );
}

/** Re-export TerrainType usage guard if needed for callers. */
export type { TerrainType };
