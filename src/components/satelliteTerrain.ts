import cartoPlainsUrl from '../assets/images/carto_plains_1797626742313.jpg';
import cartoForestUrl from '../assets/images/carto_forest_1797626744012.jpg';
import cartoHillsUrl from '../assets/images/carto_hills_1797626743079.jpg';
import cartoMountainsUrl from '../assets/images/carto_mountains_1797626744795.jpg';
import cartoDesertUrl from '../assets/images/carto_desert_1797626744669.jpg';
import cartoGlacierUrl from '../assets/images/carto_glacier_1797626741828.jpg';
import type { TerrainType } from '../game/types';

export interface SatelliteTextureEntry {
  canvas: HTMLCanvasElement;
  scale: number;
  offsetX: number;
  offsetY: number;
}

const BAKED_SIZE = 512;
const WATER_SIZE = 512;

interface GradeSpec {
  filter: string;
  tintColor: string;
  tintAlpha: number;
  tintMode: GlobalCompositeOperation;
  /** Optional secondary pass for subtle tonal separation within the atlas gamut. */
  accentColor?: string;
  accentAlpha?: number;
  accentMode?: GlobalCompositeOperation;
  /** Subtle warm-neutral matte paper unification wash applied after biome grading. */
  paperWashAlpha: number;
  /** World-space scale multiplier applied to the seamless canvas. */
  scale: number;
  offsetX?: number;
  offsetY?: number;
  /** Blend width fraction (0..0.25) used to guarantee seamless edge wrapping. */
  seamFeather: number;
}

/**
 * Unified operational military-cartography color grading specs.
 * All biomes share the same NW light direction, matte paper finish, desaturated
 * natural palette, medium contrast, and proportional feature scale so the map
 * reads as a single printed wargame atlas rather than a collage.
 */
const TERRAIN_GRADES: Record<Exclude<TerrainType, 0>, GradeSpec> = {
  // 1: Plains / Grassland — calm muted sage-olive & dry straw steppe
  1: {
    filter: 'brightness(0.76) saturate(0.84) contrast(1.04)',
    tintColor: 'rgb(88, 98, 72)',
    tintAlpha: 0.16,
    tintMode: 'multiply',
    accentColor: 'rgb(164, 158, 128)',
    accentAlpha: 0.06,
    accentMode: 'soft-light',
    paperWashAlpha: 0.055,
    scale: 0.36,
    offsetX: 17,
    offsetY: 31,
    seamFeather: 0.14,
  },
  // 2: Forest — varied olive, moss & deep evergreen canopy clusters
  2: {
    filter: 'brightness(0.80) saturate(0.76) contrast(0.92)',
    tintColor: 'rgb(64, 84, 56)',
    tintAlpha: 0.22,
    tintMode: 'multiply',
    accentColor: 'rgb(138, 148, 112)',
    accentAlpha: 0.07,
    accentMode: 'soft-light',
    paperWashAlpha: 0.05,
    scale: 0.38,
    offsetX: 43,
    offsetY: 23,
    seamFeather: 0.14,
  },
  // 3: Hills — rolling khaki-taupe & olive-brown eroded upland ridges
  3: {
    filter: 'brightness(0.84) saturate(0.80) contrast(1.02)',
    tintColor: 'rgb(112, 102, 78)',
    tintAlpha: 0.18,
    tintMode: 'multiply',
    accentColor: 'rgb(184, 170, 142)',
    accentAlpha: 0.05,
    accentMode: 'soft-light',
    paperWashAlpha: 0.055,
    scale: 0.38,
    offsetX: 71,
    offsetY: 37,
    seamFeather: 0.14,
  },
  // 4: Mountains — crisp weathered slate-grey & granite-taupe branching ridges
  4: {
    filter: 'brightness(0.82) saturate(0.72) contrast(1.06)',
    tintColor: 'rgb(96, 98, 96)',
    tintAlpha: 0.20,
    tintMode: 'multiply',
    accentColor: 'rgb(186, 178, 162)',
    accentAlpha: 0.05,
    accentMode: 'soft-light',
    paperWashAlpha: 0.055,
    scale: 0.34,
    offsetX: 29,
    offsetY: 83,
    seamFeather: 0.14,
  },
  // 5: Desert — restrained warm dusty ochre & weathered stone patches
  5: {
    filter: 'brightness(0.70) saturate(0.72) contrast(0.98)',
    tintColor: 'rgb(164, 142, 108)',
    tintAlpha: 0.18,
    tintMode: 'multiply',
    accentColor: 'rgb(198, 184, 152)',
    accentAlpha: 0.06,
    accentMode: 'soft-light',
    paperWashAlpha: 0.055,
    scale: 0.38,
    offsetX: 97,
    offsetY: 53,
    seamFeather: 0.14,
  },
  // 6: Ridges — impassable alpine granite crags with matte painted snow crests
  6: {
    filter: 'brightness(0.76) saturate(0.62) contrast(1.12)',
    tintColor: 'rgb(64, 72, 82)',
    tintAlpha: 0.28,
    tintMode: 'multiply',
    accentColor: 'rgb(196, 204, 212)',
    accentAlpha: 0.08,
    accentMode: 'soft-light',
    paperWashAlpha: 0.05,
    scale: 0.32,
    offsetX: 149,
    offsetY: 113,
    seamFeather: 0.14,
  },
  // 7: Glacier — muted overcast pale slate-blue & matte snow plateau
  7: {
    filter: 'brightness(0.74) saturate(0.68) contrast(1.02)',
    tintColor: 'rgb(122, 142, 156)',
    tintAlpha: 0.22,
    tintMode: 'multiply',
    accentColor: 'rgb(200, 210, 216)',
    accentAlpha: 0.06,
    accentMode: 'soft-light',
    paperWashAlpha: 0.055,
    scale: 0.40,
    offsetX: 61,
    offsetY: 103,
    seamFeather: 0.14,
  },
};

const SOURCE_URLS: Partial<Record<TerrainType, string>> = {
  1: cartoPlainsUrl,
  2: cartoForestUrl,
  3: cartoHillsUrl,
  4: cartoMountainsUrl,
  5: cartoDesertUrl,
  7: cartoGlacierUrl,
};

/** Deterministic fast integer hash in [0, 1). */
function detHash(n: number, salt: number): number {
  let h = Math.imul(n ^ (salt * 0x9e3779b1), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
  h = h ^ (h >>> 12);
  return ((h >>> 0) % 10000) / 10000;
}

/** Integer periodic hash in [0, 1) for seamless tileable procedural noise. */
function periodicHash(ix: number, iy: number, period: number, seed: number): number {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let n = Math.imul(x ^ seed, 0x27d4eb2d) ^ Math.imul(y ^ (seed >>> 1), 0x165667b1);
  n = Math.imul(n ^ (n >>> 15), 0x85ebca6b);
  n = n ^ (n >>> 13);
  return (n >>> 0) / 4294967296;
}

function periodicValueNoise(
  u: number,
  v: number,
  freq: number,
  seed: number
): number {
  const x = u * freq;
  const y = v * freq;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);

  const n00 = periodicHash(x0, y0, freq, seed);
  const n10 = periodicHash(x0 + 1, y0, freq, seed);
  const n01 = periodicHash(x0, y0 + 1, freq, seed);
  const n11 = periodicHash(x0 + 1, y0 + 1, freq, seed);

  const nx0 = n00 + (n10 - n00) * sx;
  const nx1 = n01 + (n11 - n01) * sx;
  return nx0 + (nx1 - nx0) * sy;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Generates a subtle shared matte cotton-paper / cartographic grain field so
 * every biome (and ocean) feels printed on the exact same operational map sheet.
 */
function applyAtlasPaperFinish(
  canvas: HTMLCanvasElement,
  washAlpha: number,
  grainStrength: number
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;

  // Gentle unified matte warm-neutral skylight wash (softens harsh darks/brights equally)
  if (washAlpha > 0) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = washAlpha;
    ctx.fillStyle = 'rgb(168, 166, 152)';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
  }

  // Subtle fine paper tooth — kept very restrained so textures stay crisp & never noisy
  if (grainStrength > 0) {
    const img = ctx.getImageData(0, 0, w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const rowOff = y * w * 4;
      for (let x = 0; x < w; x++) {
        // Periodic 2x2-free fine hash noise so grain tiles cleanly without blurring
        const g1 = periodicHash(x, y, w, 919) - 0.5;
        const g2 = periodicHash(x >> 1, y >> 1, w >> 1, 1301) - 0.5;
        const delta = (g1 * 0.65 + g2 * 0.35) * grainStrength;
        const idx = rowOff + x * 4;
        d[idx] = Math.min(255, Math.max(0, Math.round(d[idx] + delta)));
        d[idx + 1] = Math.min(255, Math.max(0, Math.round(d[idx + 1] + delta)));
        d[idx + 2] = Math.min(255, Math.max(0, Math.round(d[idx + 2] + delta * 0.92)));
      }
    }
    ctx.putImageData(img, 0, 0);
  }
}

/**
 * Generates a seamless 512x512 stylized military-cartography bathymetric ocean
 * texture with muted slate-blue depth bands, faint engraved contour lines, and
 * matte paper grain matching the land biomes.
 */
function buildWaterCanvas(): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = WATER_SIZE;
  canvas.height = WATER_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  const img = ctx.createImageData(WATER_SIZE, WATER_SIZE);
  const data = img.data;

  for (let py = 0; py < WATER_SIZE; py++) {
    const v = py / WATER_SIZE;
    for (let px = 0; px < WATER_SIZE; px++) {
      const u = px / WATER_SIZE;

      const bathy =
        periodicValueNoise(u, v, 3, 307) * 0.58 +
        periodicValueNoise(u, v, 6, 409) * 0.27 +
        periodicValueNoise(u, v, 12, 521) * 0.15;

      // Subtle terraced bathymetry bands typical of operational naval/ground wargame maps
      const bands = 4;
      const scaled = bathy * bands;
      const frac = scaled - Math.floor(scaled);
      const stepped = (Math.floor(scaled) + smoothstep(0.32, 0.68, frac)) / bands;
      const t = Math.max(0, Math.min(1, bathy * 0.55 + stepped * 0.45));

      // Whisper-faint cartographic bathymetric contour hairline between depth zones
      const contourDist = Math.abs(frac - 0.5);
      const contourMask = contourDist < 0.03 ? (1 - contourDist / 0.03) * 0.09 : 0;

      // Fine matte ocean surface texture matching land brushwork grain
      const fine = (periodicHash(px, py, WATER_SIZE, 919) - 0.5) * 4.2;

      const r = 40 + t * 22 + contourMask * 26 + fine;
      const g = 60 + t * 28 + contourMask * 32 + fine;
      const b = 78 + t * 30 + contourMask * 34 + fine;

      const idx = (py * WATER_SIZE + px) * 4;
      data[idx] = Math.min(255, Math.max(0, r | 0));
      data[idx + 1] = Math.min(255, Math.max(0, g | 0));
      data[idx + 2] = Math.min(255, Math.max(0, b | 0));
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

/**
 * Applies a fast toroidal cosine blend on the outer border strip using a
 * precomputed 1D lookup table so the painted tile wraps seamlessly in X and Y.
 */
function makeSeamlessCanvas(src: HTMLCanvasElement, featherFraction: number): HTMLCanvasElement {
  const s = src.width;
  const band = Math.max(6, Math.floor(s * featherFraction));
  const out = document.createElement('canvas');
  out.width = s;
  out.height = s;
  const octx = out.getContext('2d');
  const srcCtx = src.getContext('2d');
  if (!octx || !srcCtx) return src;

  const shifted = document.createElement('canvas');
  shifted.width = s;
  shifted.height = s;
  const sctx = shifted.getContext('2d');
  if (!sctx) return src;
  const half = s >> 1;
  sctx.drawImage(src, half, half);
  sctx.drawImage(src, half - s, half);
  sctx.drawImage(src, half, half - s);
  sctx.drawImage(src, half - s, half - s);

  const srcData = srcCtx.getImageData(0, 0, s, s);
  const shData = sctx.getImageData(0, 0, s, s);
  const outData = octx.createImageData(s, s);
  const a = srcData.data;
  const b = shData.data;
  const d = outData.data;

  const wLut = new Float32Array(s);
  for (let i = 0; i < s; i++) {
    const dist = Math.min(i, s - 1 - i);
    wLut[i] = dist >= band ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * dist) / band);
  }

  for (let y = 0; y < s; y++) {
    const wy = wLut[y];
    const rowOff = y * s * 4;
    for (let x = 0; x < s; x++) {
      const w = wLut[x] * wy;
      const idx = rowOff + x * 4;
      if (w >= 0.999) {
        d[idx] = a[idx];
        d[idx + 1] = a[idx + 1];
        d[idx + 2] = a[idx + 2];
        d[idx + 3] = 255;
      } else {
        const iw = 1 - w;
        d[idx] = (a[idx] * w + b[idx] * iw + 0.5) | 0;
        d[idx + 1] = (a[idx + 1] * w + b[idx + 1] * iw + 0.5) | 0;
        d[idx + 2] = (a[idx + 2] * w + b[idx + 2] * iw + 0.5) | 0;
        d[idx + 3] = 255;
      }
    }
  }

  octx.putImageData(outData, 0, 0);
  return out;
}

/**
 * Extracts crisp individual tree-canopy clusters from the painted forest sheet
 * (removing the uniform olive ground & softening heavy comic ink outlines) and
 * scatters them organically across a seamless woodland floor with varied olive
 * and dark-green tones. Orientation stays locked at 0° so NW lighting and SE
 * shadows remain 100% consistent with every other biome.
 */
function bakeOrganicForestCanvas(img: HTMLImageElement, grade: GradeSpec): HTMLCanvasElement {
  const s = BAKED_SIZE;
  const srcCanvas = document.createElement('canvas');
  srcCanvas.width = s;
  srcCanvas.height = s;
  const sctx = srcCanvas.getContext('2d');
  if (!sctx) return srcCanvas;

  sctx.imageSmoothingEnabled = true;
  sctx.imageSmoothingQuality = 'high';
  sctx.drawImage(img, 0, 0, s, s);
  const srcFrame = sctx.getImageData(0, 0, s, s);
  const sd = srcFrame.data;

  // Sample average flat ground olive from open background corners between clusters
  const sampleCoords = [
    [0.08, 0.25],
    [0.44, 0.14],
    [0.56, 0.12],
    [0.90, 0.50],
    [0.10, 0.50],
    [0.44, 0.86],
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const [ux, uy] of sampleCoords) {
    const px = Math.floor(ux * s);
    const py = Math.floor(uy * s);
    const i = (py * s + px) * 4;
    bgR += sd[i];
    bgG += sd[i + 1];
    bgB += sd[i + 2];
  }
  bgR /= sampleCoords.length;
  bgG /= sampleCoords.length;
  bgB /= sampleCoords.length;

  // Build crisp cutout sprite sheet where flat olive ground becomes transparent
  // and harsh black ink lines are lifted gently into muted dark-pine tones.
  const spriteData = sctx.createImageData(s, s);
  const dd = spriteData.data;
  for (let i = 0; i < sd.length; i += 4) {
    const r = sd[i];
    const g = sd[i + 1];
    const b = sd[i + 2];
    const dist = Math.hypot(r - bgR, g - bgG, b - bgB);
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    // Trees differ noticeably from the smooth mid-olive ground (darker shadows, crisp outline, brighter sunlit tops)
    const alphaMask = smoothstep(11, 24, dist);

    // Lift near-black comic outline strokes softly toward dark muted pine so brushwork matches hills/mountains
    let nr = r;
    let ng = g;
    let nb = b;
    if (lum < 0.22) {
      const lift = (0.22 - lum) * 0.52;
      nr = r + lift * 95;
      ng = g + lift * 116;
      nb = b + lift * 82;
    }

    dd[i] = Math.min(255, Math.max(0, nr | 0));
    dd[i + 1] = Math.min(255, Math.max(0, ng | 0));
    dd[i + 2] = Math.min(255, Math.max(0, nb | 0));
    dd[i + 3] = Math.round(alphaMask * 255);
  }
  sctx.putImageData(spriteData, 0, 0);

  // Extract the 5 clearly separated canopy clusters from the generated sheet
  const clusterSpecs = [
    { cx: 0.50, cy: 0.50, rx: 0.23, ry: 0.24 }, // center
    { cx: 0.24, cy: 0.25, rx: 0.17, ry: 0.17 }, // upper-left
    { cx: 0.80, cy: 0.26, rx: 0.20, ry: 0.20 }, // upper-right
    { cx: 0.23, cy: 0.76, rx: 0.17, ry: 0.17 }, // lower-left
    { cx: 0.79, cy: 0.76, rx: 0.19, ry: 0.19 }, // lower-right
  ];

  const sprites: HTMLCanvasElement[] = clusterSpecs.map((spec) => {
    const sw = Math.ceil(spec.rx * 2 * s);
    const sh = Math.ceil(spec.ry * 2 * s);
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const cctx = c.getContext('2d');
    if (cctx) {
      cctx.imageSmoothingEnabled = true;
      cctx.imageSmoothingQuality = 'high';
      const sx = Math.max(0, Math.floor((spec.cx - spec.rx) * s));
      const sy = Math.max(0, Math.floor((spec.cy - spec.ry) * s));
      const cropW = Math.min(s - sx, sw);
      const cropH = Math.min(s - sy, sh);
      cctx.drawImage(srcCanvas, sx, sy, cropW, cropH, 0, 0, cropW, cropH);

      // Soft circular edge clip prevents accidental neighbor crowns from clipping into the stamp
      cctx.save();
      cctx.globalCompositeOperation = 'destination-in';
      const grad = cctx.createRadialGradient(
        sw * 0.5,
        sh * 0.5,
        Math.min(sw, sh) * 0.34,
        sw * 0.5,
        sh * 0.5,
        Math.min(sw, sh) * 0.50
      );
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      cctx.fillStyle = grad;
      cctx.fillRect(0, 0, sw, sh);
      cctx.restore();
    }
    return c;
  });

  // Paint cohesive muted olive-moss woodland floor using seamless periodic noise
  const out = document.createElement('canvas');
  out.width = s;
  out.height = s;
  const ctx = out.getContext('2d');
  if (!ctx) return out;

  const floorImg = ctx.createImageData(s, s);
  const fd = floorImg.data;
  for (let y = 0; y < s; y++) {
    const v = y / s;
    for (let x = 0; x < s; x++) {
      const u = x / s;
      const n =
        periodicValueNoise(u, v, 4, 211) * 0.55 +
        periodicValueNoise(u, v, 9, 347) * 0.30 +
        periodicValueNoise(u, v, 18, 613) * 0.15;
      const idx = (y * s + x) * 4;
      fd[idx] = Math.round(78 + n * 24);
      fd[idx + 1] = Math.round(92 + n * 26);
      fd[idx + 2] = Math.round(62 + n * 16);
      fd[idx + 3] = 255;
    }
  }
  ctx.putImageData(floorImg, 0, 0);

  // Stamp organic varied-scale canopy clusters toroidally with NO rotation (preserves NW lighting!)
  // Arranged on a jittered 5x5 Poisson-like grid so woods stay rich, clustered, and completely non-gridlike.
  const gridN = 5;
  const cell = s / gridN;
  const placements: {
    x: number;
    y: number;
    spriteIdx: number;
    drawScale: number;
    tint: number;
  }[] = [];

  for (let gy = 0; gy < gridN; gy++) {
    for (let gx = 0; gx < gridN; gx++) {
      const id = gy * gridN + gx;
      // Leave occasional small natural glade clearings (~12% chance)
      if (detHash(id, 17) < 0.12) continue;
      const jx = (detHash(id, 31) - 0.5) * cell * 0.72;
      const jy = (detHash(id, 47) - 0.5) * cell * 0.72;
      const cx = (gx + 0.5) * cell + jx;
      const cy = (gy + 0.5) * cell + jy;
      const spriteIdx = Math.floor(detHash(id, 61) * sprites.length) % sprites.length;
      const drawScale = 0.54 + detHash(id, 79) * 0.30; // ~90–145px source -> ~34–55px world clusters
      const tint = detHash(id, 97); // varied olive vs deep evergreen pine tone
      placements.push({ x: cx, y: cy, spriteIdx, drawScale, tint });
    }
  }

  // Soft depth sorting from NW to SE enhances cohesive overlapping canopy volume
  placements.sort((a, b) => a.y + a.x * 0.3 - (b.y + b.x * 0.3));

  const drawWrapped = (fn: (ox: number, oy: number) => void) => {
    for (const ox of [-s, 0, s]) {
      for (const oy of [-s, 0, s]) {
        fn(ox, oy);
      }
    }
  };

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // Pass 1: subtle soft grounded woodland shadow pools toward SE
  for (const p of placements) {
    const sp = sprites[p.spriteIdx];
    const r = Math.max(sp.width, sp.height) * p.drawScale * 0.44;
    drawWrapped((ox, oy) => {
      const px = p.x + ox + 5;
      const py = p.y + oy + 6;
      if (px + r < -4 || px - r > s + 4 || py + r < -4 || py - r > s + 4) return;
      const grad = ctx.createRadialGradient(px, py, r * 0.15, px, py, r);
      grad.addColorStop(0, 'rgba(18, 28, 18, 0.34)');
      grad.addColorStop(1, 'rgba(18, 28, 18, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * 0.9, 0, 0, Math.PI * 2);
      ctx.fill();
    });
  }

  // Pass 2: crisp painted canopy clusters with varied olive & dark evergreen hues
  for (const p of placements) {
    const sp = sprites[p.spriteIdx];
    const dw = sp.width * p.drawScale;
    const dh = sp.height * p.drawScale;
    // Slight per-cluster natural foliage variation (olive-moss vs deep forest pine)
    const bright = 0.88 + p.tint * 0.20;
    const sat = 0.82 + (1 - p.tint) * 0.22;
    const hue = p.tint > 0.6 ? -6 : p.tint < 0.28 ? 6 : 0;
    ctx.filter = `brightness(${bright.toFixed(2)}) saturate(${sat.toFixed(2)}) hue-rotate(${hue}deg)`;

    drawWrapped((ox, oy) => {
      const px = p.x + ox - dw * 0.5;
      const py = p.y + oy - dh * 0.5;
      if (px + dw < -2 || px > s + 2 || py + dh < -2 || py > s + 2) return;
      ctx.drawImage(sp, px, py, dw, dh);
    });
  }
  ctx.filter = 'none';

  // Apply unified atlas color grading & subtle paper grain (already toroidally seamless!)
  return applyGradePassToCanvas(out, grade, false);
}

/**
 * Breaks subtle diagonal repetition in the hand-painted desert texture by
 * overlaying a soft organic mask-blended toroidal offset copy of itself
 * (keeping 0° orientation so NW lighting stays strictly aligned).
 */
function bakeAntiRepeatDesertCanvas(img: HTMLImageElement, grade: GradeSpec): HTMLCanvasElement {
  const s = BAKED_SIZE;
  const base = document.createElement('canvas');
  base.width = s;
  base.height = s;
  const bctx = base.getContext('2d');
  if (!bctx) return base;
  bctx.imageSmoothingEnabled = true;
  bctx.imageSmoothingQuality = 'high';
  bctx.drawImage(img, 0, 0, s, s);

  const offset = document.createElement('canvas');
  offset.width = s;
  offset.height = s;
  const octx = offset.getContext('2d');
  if (octx) {
    octx.imageSmoothingEnabled = true;
    octx.imageSmoothingQuality = 'high';
    const ox = Math.floor(s * 0.43);
    const oy = Math.floor(s * 0.29);
    octx.drawImage(base, ox, oy);
    octx.drawImage(base, ox - s, oy);
    octx.drawImage(base, ox, oy - s);
    octx.drawImage(base, ox - s, oy - s);

    // Organic periodic blend mask swaps sand/rock patches smoothly without double-ghosting
    const baseData = bctx.getImageData(0, 0, s, s);
    const offData = octx.getImageData(0, 0, s, s);
    const bd = baseData.data;
    const od = offData.data;

    for (let y = 0; y < s; y++) {
      const v = y / s;
      const rowOff = y * s * 4;
      for (let x = 0; x < s; x++) {
        const u = x / s;
        const m = periodicValueNoise(u, v, 3, 733) * 0.72 + periodicValueNoise(u, v, 6, 887) * 0.28;
        const w = smoothstep(0.42, 0.58, m);
        const iw = 1 - w;
        const idx = rowOff + x * 4;
        bd[idx] = (bd[idx] * iw + od[idx] * w + 0.5) | 0;
        bd[idx + 1] = (bd[idx + 1] * iw + od[idx + 1] * w + 0.5) | 0;
        bd[idx + 2] = (bd[idx + 2] * iw + od[idx + 2] * w + 0.5) | 0;
      }
    }
    bctx.putImageData(baseData, 0, 0);
  }

  return applyGradePassToCanvas(base, grade, true);
}

/**
 * Applies the unified atlas color grade, soft-light tonal harmonization,
 * matte paper finish, and optional toroidal seamless edge feathering.
 */
function applyGradePassToCanvas(
  source: HTMLCanvasElement,
  grade: GradeSpec,
  needsSeamlessFeather: boolean
): HTMLCanvasElement {
  const work = document.createElement('canvas');
  work.width = BAKED_SIZE;
  work.height = BAKED_SIZE;
  const ctx = work.getContext('2d');
  if (!ctx) return work;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.filter = grade.filter;
  ctx.drawImage(source, 0, 0, BAKED_SIZE, BAKED_SIZE);
  ctx.filter = 'none';

  // Harmonized muted palette multiply pass
  ctx.save();
  ctx.globalCompositeOperation = grade.tintMode;
  ctx.globalAlpha = grade.tintAlpha;
  ctx.fillStyle = grade.tintColor;
  ctx.fillRect(0, 0, BAKED_SIZE, BAKED_SIZE);
  ctx.restore();

  // Secondary tonal separation pass
  if (grade.accentColor && grade.accentAlpha && grade.accentMode) {
    ctx.save();
    ctx.globalCompositeOperation = grade.accentMode;
    ctx.globalAlpha = grade.accentAlpha;
    ctx.fillStyle = grade.accentColor;
    ctx.fillRect(0, 0, BAKED_SIZE, BAKED_SIZE);
    ctx.restore();
  }

  // Unified matte atlas paper wash + whisper-light fine paper tooth
  applyAtlasPaperFinish(work, grade.paperWashAlpha, 4.2);

  return needsSeamlessFeather ? makeSeamlessCanvas(work, grade.seamFeather) : work;
}

/**
 * Downsamples, color-grades, and seamlessly tiles a cartographic biome texture
 * onto a 512x512 offscreen canvas tuned for unified wargame map legibility.
 */
function bakeGradedCanvas(img: HTMLImageElement, grade: GradeSpec): HTMLCanvasElement {
  const work = document.createElement('canvas');
  work.width = BAKED_SIZE;
  work.height = BAKED_SIZE;
  const ctx = work.getContext('2d');
  if (!ctx) return work;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, BAKED_SIZE, BAKED_SIZE);

  return applyGradePassToCanvas(work, grade, true);
}

/**
 * Derives impassable snow-capped alpine ridges (terrain === 6) directly from
 * the hand-painted cartographic mountain texture so ridge geometry and rock
 * brushwork remain 100% consistent across the map:
 * - Lower slopes & steep valleys read as cool matte slate-granite.
 * - High sunlit crests receive restrained matte overcast snow caps matching
 *   the glacier biome palette (zero harsh glare).
 */
function bakeSnowCappedRidgeCanvas(img: HTMLImageElement, grade: GradeSpec): HTMLCanvasElement {
  const work = document.createElement('canvas');
  work.width = BAKED_SIZE;
  work.height = BAKED_SIZE;
  const ctx = work.getContext('2d');
  if (!ctx) return work;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, BAKED_SIZE, BAKED_SIZE);
  const frame = ctx.getImageData(0, 0, BAKED_SIZE, BAKED_SIZE);
  const d = frame.data;

  for (let i = 0; i < d.length; i += 4) {
    const r = d[i];
    const g = d[i + 1];
    const b = d[i + 2];
    const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;

    // Cool matte alpine slate rock base for sharp readable ridge contrast
    const rockR = r * 0.62 + 8;
    const rockG = g * 0.66 + 12;
    const rockB = b * 0.78 + 20;

    // Muted matte snow mask concentrated on upper NW-lit crests & ridge spines
    const snowMask = smoothstep(0.46, 0.64, lum);
    const snowShade = 0.86 + Math.min(0.14, Math.max(0, (lum - 0.46) * 0.5));
    const snowR = 196 * snowShade;
    const snowG = 206 * snowShade;
    const snowB = 216 * snowShade;

    const valleyCrush = lum < 0.24 ? 0.86 : 1.0;

    d[i] = Math.min(255, Math.max(0, Math.round((rockR * (1 - snowMask) + snowR * snowMask) * valleyCrush)));
    d[i + 1] = Math.min(255, Math.max(0, Math.round((rockG * (1 - snowMask) + snowG * snowMask) * valleyCrush)));
    d[i + 2] = Math.min(255, Math.max(0, Math.round((rockB * (1 - snowMask) + snowB * snowMask) * valleyCrush)));
  }

  ctx.putImageData(frame, 0, 0);
  applyAtlasPaperFinish(work, grade.paperWashAlpha, 4.2);
  return makeSeamlessCanvas(work, grade.seamFeather);
}

export class SatelliteTerrainCache {
  private entries = new Map<TerrainType, SatelliteTextureEntry>();
  private patternCache = new WeakMap<
    CanvasRenderingContext2D,
    Map<TerrainType, CanvasPattern | null>
  >();
  private started = false;
  private listeners = new Set<() => void>();
  private notifyTimer: number | null = null;
  private pendingCount = 0;
  public version = 0;

  ensureLoaded(onReady?: () => void): void {
    if (onReady) this.listeners.add(onReady);
    if (this.started || typeof window === 'undefined') return;
    this.started = true;

    // Synthesize seamless cartographic bathymetric ocean lazily
    if (typeof document !== 'undefined' && !this.entries.has(0)) {
      this.entries.set(0, {
        canvas: buildWaterCanvas(),
        scale: 0.44,
        offsetX: 0,
        offsetY: 0,
      });
      this.version++;
      this.scheduleNotify(true);
    }

    const entries = Object.entries(SOURCE_URLS) as [string, string][];
    this.pendingCount = entries.length;

    const finishOne = () => {
      this.pendingCount = Math.max(0, this.pendingCount - 1);
      this.scheduleNotify(this.pendingCount === 0);
    };

    const loadOne = (terrain: Exclude<TerrainType, 0 | 6>, url: string) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        try {
          const grade = TERRAIN_GRADES[terrain];
          const baked =
            terrain === 2
              ? bakeOrganicForestCanvas(img, grade)
              : terrain === 5
                ? bakeAntiRepeatDesertCanvas(img, grade)
                : bakeGradedCanvas(img, grade);

          this.entries.set(terrain, {
            canvas: baked,
            scale: grade.scale,
            offsetX: grade.offsetX ?? 0,
            offsetY: grade.offsetY ?? 0,
          });

          // Derive impassable snow-capped alpine ridges (6) from the painted mountain texture.
          if (terrain === 4) {
            const ridgeGrade = TERRAIN_GRADES[6];
            const ridgeBaked = bakeSnowCappedRidgeCanvas(img, ridgeGrade);
            this.entries.set(6, {
              canvas: ridgeBaked,
              scale: ridgeGrade.scale,
              offsetX: ridgeGrade.offsetX ?? 0,
              offsetY: ridgeGrade.offsetY ?? 0,
            });
          }

          this.patternCache = new WeakMap();
          this.version++;
        } catch {
          // Leave procedural fallback in place if offscreen baking fails.
        }
        finishOne();
      };
      img.onerror = () => {
        finishOne();
      };
      img.src = url;
    };

    for (const [key, url] of entries) {
      if (url) {
        loadOne(Number(key) as Exclude<TerrainType, 0 | 6>, url);
      } else {
        finishOne();
      }
    }
  }

  unsubscribe(listener: () => void): void {
    this.listeners.delete(listener);
  }

  private scheduleNotify(immediate: boolean): void {
    if (typeof window === 'undefined') return;
    if (this.notifyTimer !== null) {
      window.clearTimeout(this.notifyTimer);
      this.notifyTimer = null;
    }
    if (immediate) {
      this.notify();
    } else {
      this.notifyTimer = window.setTimeout(() => {
        this.notifyTimer = null;
        this.notify();
      }, 90);
    }
  }

  private notify(): void {
    for (const fn of this.listeners) {
      fn();
    }
  }

  has(terrain: TerrainType): boolean {
    return this.entries.has(terrain);
  }

  /**
   * Returns a world-space repeating CanvasPattern locked to the hex's unwrapped
   * world coordinates so adjacent hexes share unbroken painted terrain.
   */
  getPattern(
    ctx: CanvasRenderingContext2D,
    terrain: TerrainType,
    shiftX: number
  ): CanvasPattern | null {
    const entry = this.entries.get(terrain);
    if (!entry) return null;

    let byTerrain = this.patternCache.get(ctx);
    if (!byTerrain) {
      byTerrain = new Map();
      this.patternCache.set(ctx, byTerrain);
    }

    let pat = byTerrain.get(terrain);
    if (pat === undefined) {
      pat = ctx.createPattern(entry.canvas, 'repeat');
      byTerrain.set(terrain, pat);
    }
    if (!pat) return null;

    if (typeof DOMMatrix !== 'undefined' && typeof pat.setTransform === 'function') {
      const m = new DOMMatrix();
      m.translateSelf(shiftX + entry.offsetX, entry.offsetY);
      m.scaleSelf(entry.scale, entry.scale);
      pat.setTransform(m);
    }
    return pat;
  }
}

export const satelliteTerrainCache = new SatelliteTerrainCache();
