import type { RawResourceType, TerrainType, UnitType } from '../game/types';

/** Fast deterministic hash in [0, 1) for stable per-hex terrain detail variation. */
export function tileHash(x: number, y: number, salt = 0): number {
  let n = Math.imul(x ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y ^ salt, 0xc2b2ae35);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = n ^ (n >>> 12);
  return ((n >>> 0) % 10000) / 10000;
}

/**
 * Applies subtle cartographic tonal variation & directional NW elevation shading
 * inside a hex. When painted map textures are active (`textured=true`), only
 * restrained per-hex macro variation and soft NW relief lighting are layered on
 * top so brushwork stays crisp, clean, and cohesive across all biomes.
 * When `textured=false`, falls back to muted flat wargame tones matching the
 * exact same palette.
 */
export function drawTerrainFeature(
  ctx: CanvasRenderingContext2D,
  terrain: TerrainType,
  x: number,
  y: number,
  cx: number,
  cy: number,
  hexSize: number,
  textured = false
): void {
  const h1 = tileHash(x, y, 11);
  const h2 = tileHash(x, y, 29);

  // Subtle macro tonal variation breaks large-scale uniformity without muddying textures
  const shadeAmp = textured ? (terrain === 0 ? 0.032 : 0.055) : 0.075;
  const shadeDelta = (h1 - 0.5) * shadeAmp;
  if (shadeDelta > 0.004) {
    ctx.fillStyle = `rgba(240, 234, 216, ${(shadeDelta * 0.5).toFixed(3)})`;
    ctx.fill();
  } else if (shadeDelta < -0.004) {
    ctx.fillStyle = `rgba(16, 22, 24, ${(-shadeDelta * 0.72).toFixed(3)})`;
    ctx.fill();
  }

  if (textured) {
    // Consistent subtle northwest directional relief illumination across elevated biomes
    if (terrain === 3 || terrain === 4 || terrain === 6) {
      ctx.save();
      const grad = ctx.createLinearGradient(
        cx - hexSize * 0.72,
        cy - hexSize * 0.72,
        cx + hexSize * 0.72,
        cy + hexSize * 0.72
      );
      if (terrain === 3) {
        grad.addColorStop(0, 'rgba(232, 220, 194, 0.045)');
        grad.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
        grad.addColorStop(1, 'rgba(22, 20, 16, 0.10)');
      } else if (terrain === 4) {
        grad.addColorStop(0, 'rgba(218, 224, 228, 0.055)');
        grad.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
        grad.addColorStop(1, 'rgba(14, 18, 24, 0.16)');
      } else {
        grad.addColorStop(0, 'rgba(214, 224, 234, 0.05)');
        grad.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
        grad.addColorStop(1, 'rgba(14, 18, 26, 0.14)');
      }
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.restore();
    } else if (terrain === 5) {
      // Restrained dusty ochre / pale sandstone variation across arid expanses
      if (h2 > 0.56) {
        ctx.fillStyle = `rgba(176, 152, 114, ${((h2 - 0.56) * 0.09).toFixed(3)})`;
        ctx.fill();
      } else if (h2 < 0.36) {
        ctx.fillStyle = `rgba(82, 70, 52, ${((0.36 - h2) * 0.09).toFixed(3)})`;
        ctx.fill();
      }
    } else if (terrain === 2) {
      // Gentle olive-moss vs deep pine stand variation across large forest belts
      if (h2 > 0.52) {
        ctx.fillStyle = `rgba(74, 92, 54, ${((h2 - 0.52) * 0.09).toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(22, 42, 30, ${((0.52 - h2) * 0.09).toFixed(3)})`;
      }
      ctx.fill();
    } else if (terrain === 1) {
      // Very subtle meadow/dry-grass variation keeping plains clean and readable
      if (h2 > 0.58) {
        ctx.fillStyle = `rgba(136, 134, 96, ${((h2 - 0.58) * 0.08).toFixed(3)})`;
        ctx.fill();
      } else if (h2 < 0.32) {
        ctx.fillStyle = `rgba(68, 84, 52, ${((0.32 - h2) * 0.08).toFixed(3)})`;
        ctx.fill();
      }
    } else if (terrain === 7) {
      // Subtle muted overcast ice-grey variation
      if (h2 > 0.55) {
        ctx.fillStyle = `rgba(182, 200, 212, ${((h2 - 0.55) * 0.08).toFixed(3)})`;
        ctx.fill();
      }
    }
    return;
  }

  // Fallback while painted JPEGs decode: clean muted cartographic relief & stipple
  ctx.save();
  ctx.beginPath();
  const clipR = hexSize - 1.2;
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 30);
    const px = cx + clipR * Math.cos(angle);
    const py = cy + clipR * Math.sin(angle);
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.clip();

  if (terrain === 0) {
    for (let i = 0; i < 4; i++) {
      const px = (tileHash(x, y, 100 + i * 7) - 0.5) * 34;
      const py = (tileHash(x, y, 140 + i * 5) - 0.5) * 34;
      const r = 8 + tileHash(x, y, 180 + i) * 8;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(66, 94, 114, 0.14)' : 'rgba(26, 40, 54, 0.14)';
      ctx.beginPath();
      ctx.ellipse(cx + px, cy + py, r, r * 0.68, h1 * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (terrain === 1) {
    for (let i = 0; i < 5; i++) {
      const px = (tileHash(x, y, 200 + i * 7) - 0.5) * 36;
      const py = (tileHash(x, y, 240 + i * 11) - 0.5) * 36;
      const r = 5 + tileHash(x, y, 260 + i) * 6;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(136, 134, 96, 0.10)' : 'rgba(72, 82, 54, 0.10)';
      ctx.beginPath();
      ctx.ellipse(cx + px, cy + py, r, r * 0.72, tileHash(x, y, 280 + i) * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (terrain === 2) {
    for (let i = 0; i < 12; i++) {
      const px = (tileHash(x, y, 300 + i * 5) - 0.5) * 40;
      const py = (tileHash(x, y, 340 + i * 7) - 0.5) * 40;
      const r = 3.2 + tileHash(x, y, 380 + i) * 3.4;
      ctx.fillStyle =
        i % 3 === 0
          ? 'rgba(34, 52, 34, 0.42)'
          : i % 3 === 1
            ? 'rgba(68, 88, 56, 0.34)'
            : 'rgba(48, 68, 42, 0.38)';
      ctx.beginPath();
      ctx.arc(cx + px, cy + py, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (terrain === 3 || terrain === 4 || terrain === 6) {
    const g = ctx.createLinearGradient(cx - 22, cy - 22, cx + 22, cy + 22);
    if (terrain === 3) {
      g.addColorStop(0, 'rgba(164, 150, 118, 0.14)');
      g.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      g.addColorStop(1, 'rgba(36, 32, 24, 0.22)');
    } else if (terrain === 4) {
      g.addColorStop(0, 'rgba(156, 154, 146, 0.18)');
      g.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      g.addColorStop(1, 'rgba(28, 32, 38, 0.34)');
    } else {
      g.addColorStop(0, 'rgba(186, 196, 206, 0.22)');
      g.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      g.addColorStop(1, 'rgba(24, 30, 40, 0.42)');
    }
    ctx.fillStyle = g;
    ctx.fillRect(cx - hexSize, cy - hexSize, hexSize * 2, hexSize * 2);
  } else if (terrain === 5) {
    ctx.translate(cx, cy);
    ctx.rotate(-0.42 + (h1 - 0.5) * 0.22);
    for (let i = -3; i <= 3; i++) {
      const grad = ctx.createLinearGradient(0, i * 8 - 4, 0, i * 8 + 4);
      grad.addColorStop(0, 'rgba(184, 160, 122, 0.12)');
      grad.addColorStop(0.5, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1, 'rgba(84, 68, 46, 0.12)');
      ctx.fillStyle = grad;
      ctx.fillRect(-hexSize, i * 8 - 4, hexSize * 2, 8);
    }
  } else if (terrain === 7) {
    const g = ctx.createLinearGradient(cx - 24, cy - 18, cx + 24, cy + 18);
    g.addColorStop(0, 'rgba(188, 206, 218, 0.16)');
    g.addColorStop(0.55, 'rgba(0, 0, 0, 0)');
    g.addColorStop(1, 'rgba(54, 72, 86, 0.18)');
    ctx.fillStyle = g;
    ctx.fillRect(cx - hexSize, cy - hexSize, hexSize * 2, hexSize * 2);
  }

  ctx.restore();
}

/**
 * One-directional biome dominance rank (lower number always dominates and bleeds
 * smoothly into higher-numbered neighbor hexes; higher-numbered neighbors NEVER
 * bleed back into lower-numbered hexes).
 * Plains (1) is always dominant across all land borders.
 */
export function terrainDominanceRank(t: TerrainType): number {
  switch (t) {
    case 1:
      return 0; // Plains — always dominant
    case 5:
      return 1; // Desert
    case 2:
      return 2; // Forest
    case 3:
      return 3; // Hills
    case 4:
      return 4; // Mountains
    case 6:
      return 5; // Snow-capped impassable ridges
    case 7:
      return 6; // Glacier
    default:
      return 99; // Water handled by coastline pass
  }
}

/** Deterministic edge-wave hash in [0, 1) keyed by canonical edge seed. */
function edgeWaveHash(seed: number, idx: number): number {
  let n = Math.imul(seed ^ (idx * 0x9e3779b1), 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
  n = n ^ (n >>> 12);
  return ((n >>> 0) % 10000) / 10000;
}

/** Smooth organic wave profile along a hex edge for feathery biome transitions. */
function buildEdgeFeatherPath(
  ctx: CanvasRenderingContext2D,
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
  nx: number,
  ny: number,
  baseReach: number,
  seed: number,
  phaseOffset: number
): void {
  const ex = vx2 - vx1;
  const ey = vy2 - vy1;
  const steps = 8;
  const pts: [number, number][] = [];

  // Overshoot slightly past vertices so adjacent edge feathers join seamlessly
  const ox = ex * 0.16;
  const oy = ey * 0.16;
  const sx1 = vx1 - ox;
  const sy1 = vy1 - oy;
  const sx2 = vx2 + ox;
  const sy2 = vy2 + oy;

  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const h = edgeWaveHash(seed + phaseOffset, i);
    const wave = 0.62 + h * 0.72;
    const endTaper = 0.76 + 0.24 * Math.sin(t * Math.PI);
    const reach = baseReach * wave * endTaper;
    pts.push([
      vx1 + ex * t + nx * reach,
      vy1 + ey * t + ny * reach,
    ]);
  }

  ctx.beginPath();
  ctx.moveTo(sx1, sy1);
  ctx.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const midX = (prev[0] + curr[0]) * 0.5;
    const midY = (prev[1] + curr[1]) * 0.5;
    ctx.quadraticCurveTo(prev[0], prev[1], midX, midY);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.lineTo(sx2, sy2);
  ctx.closePath();
}

/**
 * Draws an ultra-smooth, purely texture-based one-directional feather blend from
 * a dominant neighbor biome into the current hex edge (zero milky/foggy overlays).
 * Caller should only invoke when `terrainDominanceRank(neighborTerrain) < terrainDominanceRank(tileTerrain)`.
 */
export function drawTerrainEdgeTransition(
  ctx: CanvasRenderingContext2D,
  tileTerrain: TerrainType,
  neighborTerrain: TerrainType,
  neighborFill: string | CanvasPattern,
  cx: number,
  cy: number,
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
  seed: number,
  hexSize: number
): void {
  const mx = (vx1 + vx2) * 0.5;
  const my = (vy1 + vy2) * 0.5;
  const ndx = cx - mx;
  const ndy = cy - my;
  const nLen = Math.hypot(ndx, ndy) || 1;
  const nx = ndx / nLen;
  const ny = ndy / nLen;

  // Controlled, readable operational-map transition reach per biome
  let maxReach = hexSize * 0.44;
  if (tileTerrain === 2) {
    maxReach = hexSize * 0.50;
  } else if (tileTerrain === 4) {
    maxReach = hexSize * 0.46;
  } else if (tileTerrain === 6) {
    maxReach = hexSize * 0.36;
  } else if (tileTerrain === 7) {
    maxReach = hexSize * 0.46;
  }

  // Tighter 5-step painterly feather keeps borders natural without muddying biome readability
  const layers: [number, number, number][] = [
    [maxReach * 1.00, 0.14, 7],
    [maxReach * 0.72, 0.22, 31],
    [maxReach * 0.48, 0.34, 67],
    [maxReach * 0.26, 0.50, 113],
    [maxReach * 0.10, 0.72, 139],
  ];

  ctx.save();
  ctx.fillStyle = neighborFill;

  for (const [reach, alpha, phase] of layers) {
    ctx.globalAlpha = alpha;
    buildEdgeFeatherPath(ctx, vx1, vy1, vx2, vy2, nx, ny, reach, seed, phase);
    ctx.fill();
  }

  // On forest borders with plains/desert, carve subtle natural meadow clearings along the woodland margin
  if (tileTerrain === 2 && (neighborTerrain === 1 || neighborTerrain === 5)) {
    const ex = vx2 - vx1;
    const ey = vy2 - vy1;
    for (let i = 0; i < 3; i++) {
      const t = 0.18 + i * 0.30 + (edgeWaveHash(seed, 200 + i) - 0.5) * 0.10;
      const dist = 5.0 + edgeWaveHash(seed, 220 + i) * 7.5;
      const r = 3.0 + edgeWaveHash(seed, 240 + i) * 3.0;
      const tx = vx1 + ex * t + nx * dist;
      const ty = vy1 + ey * t + ny * dist;
      ctx.globalAlpha = 0.28 + edgeWaveHash(seed, 260 + i) * 0.16;
      ctx.beginPath();
      ctx.ellipse(tx, ty, r, r * 0.72, edgeWaveHash(seed, 280 + i) * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/** Deterministic smooth curve points along an edge pushed inward by a custom reach function. */
function buildBeachContourPoints(
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
  nx: number,
  ny: number,
  reachAt: (t: number, i: number) => number,
  steps = 10
): [number, number][] {
  const ex = vx2 - vx1;
  const ey = vy2 - vy1;
  const pts: [number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const r = reachAt(t, i);
    pts.push([vx1 + ex * t + nx * r, vy1 + ey * t + ny * r]);
  }
  return pts;
}

function traceContourPolygon(
  ctx: CanvasRenderingContext2D,
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
  pts: readonly [number, number][]
): void {
  const ex = vx2 - vx1;
  const ey = vy2 - vy1;
  const ox = ex * 0.16;
  const oy = ey * 0.16;
  ctx.beginPath();
  ctx.moveTo(vx1 - ox, vy1 - oy);
  ctx.lineTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    ctx.quadraticCurveTo(prev[0], prev[1], (prev[0] + curr[0]) * 0.5, (prev[1] + curr[1]) * 0.5);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
  ctx.lineTo(vx2 + ox, vy2 + oy);
  ctx.closePath();
}

function traceContourStroke(
  ctx: CanvasRenderingContext2D,
  pts: readonly [number, number][]
): void {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    ctx.quadraticCurveTo(prev[0], prev[1], (prev[0] + curr[0]) * 0.5, (prev[1] + curr[1]) * 0.5);
  }
  const last = pts[pts.length - 1];
  ctx.lineTo(last[0], last[1]);
}

/**
 * Draws a natural organic sandy/rocky shoreline apron on land edges meeting ocean
 * so coastlines read organically instead of hard hexagonal cuts.
 * On coastal plains (terrain === 1), the water tile subtly encroaches inland as a
 * curved cove/bay using `waterFill`, with shallow turquoise wash, delicate surf,
 * damp tidal sand, sunlit dry sand, fine grain, and sparse dune grass layered behind it.
 */
export function drawCoastalShorelineApron(
  ctx: CanvasRenderingContext2D,
  tileTerrain: TerrainType,
  cx: number,
  cy: number,
  vx1: number,
  vy1: number,
  vx2: number,
  vy2: number,
  seed: number,
  hexSize: number,
  waterFill?: string | CanvasPattern
): void {
  const mx = (vx1 + vx2) * 0.5;
  const my = (vy1 + vy2) * 0.5;
  const ndx = cx - mx;
  const ndy = cy - my;
  const nLen = Math.hypot(ndx, ndy) || 1;
  const nx = ndx / nLen;
  const ny = ndy / nLen;

  ctx.save();

  if (tileTerrain === 1) {
    const ex = vx2 - vx1;
    const ey = vy2 - vy1;
    const steps = 10;

    // Shared organic shoreline curve so water, surf, wet sand & dry sand follow the exact same bay shape
    const covePhase = edgeWaveHash(seed, 17) * Math.PI * 2;
    const coveDepth = hexSize * (0.105 + edgeWaveHash(seed, 19) * 0.055);
    const waveShape = new Float32Array(steps + 1);
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const bow = 0.28 + 0.72 * Math.pow(Math.sin(t * Math.PI), 0.75);
      const ripple = 0.72 + 0.34 * Math.sin(t * Math.PI * 2.2 + covePhase) + (edgeWaveHash(seed + 41, i) - 0.5) * 0.32;
      waveShape[i] = Math.max(0.18, bow * ripple);
    }

    const waterPts = buildBeachContourPoints(vx1, vy1, vx2, vy2, nx, ny, (_t, i) => coveDepth * waveShape[i], steps);
    const wetSandPts = buildBeachContourPoints(
      vx1,
      vy1,
      vx2,
      vy2,
      nx,
      ny,
      (_t, i) => coveDepth * waveShape[i] + hexSize * (0.068 + edgeWaveHash(seed + 61, i) * 0.025),
      steps
    );
    const drySandPts = buildBeachContourPoints(
      vx1,
      vy1,
      vx2,
      vy2,
      nx,
      ny,
      (_t, i) => coveDepth * waveShape[i] + hexSize * (0.165 + edgeWaveHash(seed + 79, i) * 0.048),
      steps
    );
    const bermPts = buildBeachContourPoints(
      vx1,
      vy1,
      vx2,
      vy2,
      nx,
      ny,
      (_t, i) => coveDepth * waveShape[i] + hexSize * (0.118 + edgeWaveHash(seed + 83, i) * 0.032),
      steps
    );
    const dunePts = buildBeachContourPoints(
      vx1,
      vy1,
      vx2,
      vy2,
      nx,
      ny,
      (_t, i) => coveDepth * waveShape[i] + hexSize * (0.255 + edgeWaveHash(seed + 97, i) * 0.06),
      steps
    );

    // Muted cartographic sand palette matching the desert & plains tones
    const tone = edgeWaveHash(seed, 71);
    const dryR = Math.round(156 + tone * 18);
    const dryG = Math.round(142 + tone * 16);
    const dryB = Math.round(112 + tone * 14);

    // 1. Subtle dry coastal scrub transition fading inland
    ctx.fillStyle = 'rgba(116, 114, 84, 0.26)';
    traceContourPolygon(ctx, vx1, vy1, vx2, vy2, dunePts);
    ctx.fill();

    // 2. Main muted sandy beach following the curved bay
    ctx.fillStyle = `rgba(${dryR}, ${dryG}, ${dryB}, 0.68)`;
    traceContourPolygon(ctx, vx1, vy1, vx2, vy2, drySandPts);
    ctx.fill();

    // 3. Soft sunlit sand berm crest
    ctx.fillStyle = `rgba(${Math.min(204, dryR + 14)}, ${Math.min(192, dryG + 12)}, ${Math.min(162, dryB + 12)}, 0.36)`;
    traceContourPolygon(ctx, vx1, vy1, vx2, vy2, bermPts);
    ctx.fill();

    // 4. Damp darker tidal sand bordering the water
    ctx.fillStyle = `rgba(${Math.round(dryR * 0.70)}, ${Math.round(dryG * 0.67)}, ${Math.round(dryB * 0.60)}, 0.66)`;
    traceContourPolygon(ctx, vx1, vy1, vx2, vy2, wetSandPts);
    ctx.fill();

    // 5. Restrained coastal grain & sparse scrub tufts strictly behind the waterline
    for (let i = 0; i < 8; i++) {
      const t = 0.10 + edgeWaveHash(seed, 300 + i) * 0.80;
      const wi = Math.min(steps, Math.round(t * steps));
      const d = coveDepth * waveShape[wi] + hexSize * (0.055 + edgeWaveHash(seed, 340 + i) * 0.115);
      const sx = vx1 + ex * t + nx * d;
      const sy = vy1 + ey * t + ny * d;
      const r = 0.45 + edgeWaveHash(seed, 380 + i) * 0.55;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(196, 186, 158, 0.28)' : 'rgba(98, 88, 66, 0.26)';
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = 0; i < 3; i++) {
      const t = 0.18 + i * 0.28 + (edgeWaveHash(seed, 420 + i) - 0.5) * 0.10;
      const wi = Math.min(steps, Math.round(t * steps));
      const d = coveDepth * waveShape[wi] + hexSize * (0.18 + edgeWaveHash(seed, 440 + i) * 0.05);
      const gx = vx1 + ex * t + nx * d;
      const gy = vy1 + ey * t + ny * d;
      ctx.fillStyle = 'rgba(72, 84, 52, 0.34)';
      ctx.beginPath();
      ctx.ellipse(
        gx,
        gy,
        1.1 + edgeWaveHash(seed, 460 + i) * 0.9,
        0.7 + edgeWaveHash(seed, 480 + i) * 0.4,
        edgeWaveHash(seed, 500 + i) * Math.PI,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // 6. Encroaching cartographic ocean tile lapping smoothly inland onto the cove
    ctx.fillStyle = waterFill ?? '#2F4659';
    traceContourPolygon(ctx, vx1, vy1, vx2, vy2, waterPts);
    ctx.fill();

    // Muted slate-teal nearshore shallow wash
    ctx.fillStyle = 'rgba(86, 126, 140, 0.34)';
    traceContourPolygon(ctx, vx1, vy1, vx2, vy2, waterPts);
    ctx.fill();

    // Soft nearshore cartographic waterline glow
    ctx.strokeStyle = 'rgba(138, 170, 182, 0.34)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    traceContourStroke(ctx, waterPts);
    ctx.stroke();

    // Crisp muted shoreline ink edge typical of operational military maps
    ctx.strokeStyle = 'rgba(202, 214, 218, 0.46)';
    ctx.lineWidth = 0.9;
    traceContourStroke(ctx, waterPts);
    ctx.stroke();

    // Subtle secondary coastal depth hairline
    const outerWavePts = buildBeachContourPoints(
      vx1,
      vy1,
      vx2,
      vy2,
      nx,
      ny,
      (_t, i) => Math.max(0.5, coveDepth * waveShape[i] - hexSize * 0.055),
      steps
    );
    ctx.strokeStyle = 'rgba(176, 198, 206, 0.20)';
    ctx.lineWidth = 0.65;
    traceContourStroke(ctx, outerWavePts);
    ctx.stroke();

    ctx.restore();
    return;
  }

  const outerCol =
    tileTerrain === 7
      ? 'rgba(176, 196, 208, 0.32)'
      : tileTerrain === 4 || tileTerrain === 6
        ? 'rgba(116, 118, 120, 0.28)'
        : tileTerrain === 2
          ? 'rgba(92, 102, 74, 0.28)'
          : 'rgba(142, 128, 98, 0.28)';
  const innerCol =
    tileTerrain === 7
      ? 'rgba(130, 158, 176, 0.16)'
      : 'rgba(96, 90, 72, 0.14)';

  ctx.fillStyle = outerCol;
  buildEdgeFeatherPath(ctx, vx1, vy1, vx2, vy2, nx, ny, hexSize * 0.13, seed, 19);
  ctx.fill();

  ctx.fillStyle = innerCol;
  buildEdgeFeatherPath(ctx, vx1, vy1, vx2, vy2, nx, ny, hexSize * 0.21, seed, 43);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws a compact, crisp resource pictogram centered at (x, y) with radius ~r.
 */
export function drawResourceIcon(
  ctx: CanvasRenderingContext2D,
  type: RawResourceType,
  x: number,
  y: number,
  r: number,
  depleted: boolean,
  fallbackColor: string
): void {
  ctx.save();
  ctx.translate(x, y);

  // Dark tactical badge backing
  const badgeR = r * 1.15;
  ctx.fillStyle = 'rgba(10, 14, 18, 0.92)';
  ctx.strokeStyle = depleted ? '#475569' : type === 'coal' ? '#94A3B8' : fallbackColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.arc(0, 0, badgeR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const s = r * 0.78;
  const col = depleted ? '#64748B' : fallbackColor;

  if (type === 'iron') {
    // Iron ingot bar (two-tone bevelled trapezoid)
    ctx.fillStyle = depleted ? '#475569' : '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(-s * 0.85, s * 0.52);
    ctx.lineTo(-s * 0.52, -s * 0.48);
    ctx.lineTo(s * 0.52, -s * 0.48);
    ctx.lineTo(s * 0.85, s * 0.52);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = depleted ? '#334155' : '#64748B';
    ctx.beginPath();
    ctx.moveTo(-s * 0.85, s * 0.52);
    ctx.lineTo(-s * 0.45, -s * 0.08);
    ctx.lineTo(s * 0.45, -s * 0.08);
    ctx.lineTo(s * 0.85, s * 0.52);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = depleted ? '#334155' : '#0F1419';
    ctx.lineWidth = 0.6;
    ctx.beginPath();
    ctx.moveTo(-s * 0.52, -s * 0.48);
    ctx.lineTo(s * 0.52, -s * 0.48);
    ctx.lineTo(s * 0.85, s * 0.52);
    ctx.lineTo(-s * 0.85, s * 0.52);
    ctx.closePath();
    ctx.stroke();
  } else if (type === 'timber') {
    // Crisp mini conifer / timber log emblem
    ctx.fillStyle = depleted ? '#475569' : '#B4793B';
    ctx.fillRect(-s * 0.18, s * 0.25, s * 0.36, s * 0.55);
    ctx.fillStyle = depleted ? '#64748B' : '#D97706';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.92);
    ctx.lineTo(s * 0.72, s * 0.35);
    ctx.lineTo(-s * 0.72, s * 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = depleted ? '#94A3B8' : '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.92);
    ctx.lineTo(0, s * 0.35);
    ctx.lineTo(-s * 0.72, s * 0.35);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'water') {
    // Crisp water droplet
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.92);
    ctx.bezierCurveTo(s * 0.82, -s * 0.05, s * 0.82, s * 0.85, 0, s * 0.85);
    ctx.bezierCurveTo(-s * 0.82, s * 0.85, -s * 0.82, -s * 0.05, 0, -s * 0.92);
    ctx.closePath();
    ctx.fill();

    if (!depleted) {
      ctx.fillStyle = 'rgba(224, 242, 254, 0.75)';
      ctx.beginPath();
      ctx.ellipse(-s * 0.24, s * 0.22, s * 0.15, s * 0.32, -0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'coal') {
    // Faceted dark coal rock with bright specular facets
    ctx.fillStyle = depleted ? '#475569' : '#334155';
    ctx.beginPath();
    ctx.moveTo(-s * 0.75, s * 0.18);
    ctx.lineTo(-s * 0.25, -s * 0.72);
    ctx.lineTo(s * 0.58, -s * 0.42);
    ctx.lineTo(s * 0.78, s * 0.35);
    ctx.lineTo(s * 0.08, s * 0.76);
    ctx.lineTo(-s * 0.65, s * 0.55);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = depleted ? '#64748B' : '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(-s * 0.25, -s * 0.72);
    ctx.lineTo(s * 0.58, -s * 0.42);
    ctx.lineTo(s * 0.02, -s * 0.02);
    ctx.lineTo(-s * 0.75, s * 0.18);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = depleted ? '#64748B' : '#E2E8F0';
    ctx.lineWidth = 0.55;
    ctx.beginPath();
    ctx.moveTo(-s * 0.25, -s * 0.72);
    ctx.lineTo(s * 0.58, -s * 0.42);
    ctx.lineTo(s * 0.78, s * 0.35);
    ctx.stroke();
  } else if (type === 'oil') {
    // Oil barrel / crude drop with amber sheen
    ctx.fillStyle = depleted ? '#475569' : '#F59E0B';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.92);
    ctx.bezierCurveTo(s * 0.78, -s * 0.05, s * 0.78, s * 0.85, 0, s * 0.85);
    ctx.bezierCurveTo(-s * 0.78, s * 0.85, -s * 0.78, -s * 0.05, 0, -s * 0.92);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = depleted ? '#1E293B' : '#18140E';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.55);
    ctx.bezierCurveTo(s * 0.48, 0, s * 0.48, s * 0.62, 0, s * 0.62);
    ctx.bezierCurveTo(-s * 0.48, s * 0.62, -s * 0.48, 0, 0, -s * 0.55);
    ctx.closePath();
    ctx.fill();

    if (!depleted) {
      ctx.fillStyle = '#FCD34D';
      ctx.beginPath();
      ctx.ellipse(-s * 0.16, s * 0.22, s * 0.12, s * 0.25, -0.35, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (type === 'rare') {
    // Sharp violet crystal diamond
    ctx.fillStyle = depleted ? '#475569' : '#A855F7';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.9);
    ctx.lineTo(s * 0.72, -s * 0.1);
    ctx.lineTo(0, s * 0.9);
    ctx.lineTo(-s * 0.72, -s * 0.1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = depleted ? '#64748B' : '#E9D5FF';
    ctx.beginPath();
    ctx.moveTo(0, -s * 0.9);
    ctx.lineTo(0, -s * 0.08);
    ctx.lineTo(-s * 0.72, -s * 0.1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = depleted ? '#334155' : '#6B21A8';
    ctx.beginPath();
    ctx.moveTo(0, s * 0.9);
    ctx.lineTo(s * 0.72, -s * 0.1);
    ctx.lineTo(0, -s * 0.08);
    ctx.closePath();
    ctx.fill();
  } else if (type === 'uranium') {
    // Crisp radiation trefoil
    ctx.fillStyle = col;
    for (let i = 0; i < 3; i++) {
      const a0 = -Math.PI / 2 + i * ((Math.PI * 2) / 3) - 0.52;
      const a1 = a0 + 1.04;
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.88, a0, a1);
      ctx.arc(0, 0, s * 0.28, a1, a0, true);
      ctx.closePath();
      ctx.fill();
    }
    ctx.beginPath();
    ctx.arc(0, 0, s * 0.18, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

/**
 * Simple cartographic staff-map city symbol.
 * Capitals: square bastion frame with sharp 5-pointed star.
 * Cities: clean double-ring cartographic dot.
 */
export function drawStaffCityIcon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  color: string,
  isCapital: boolean
): void {
  ctx.save();
  if (isCapital) {
    // Outer dark halo square
    ctx.fillStyle = '#0A0E12';
    ctx.fillRect(cx - 10.5, cy - 10.5, 21, 21);

    // Crisp faction border frame
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.strokeRect(cx - 9, cy - 9, 18, 18);

    // Thin inner staff frame
    ctx.strokeStyle = 'rgba(230, 237, 243, 0.25)';
    ctx.lineWidth = 0.8;
    ctx.strokeRect(cx - 6.8, cy - 6.8, 13.6, 13.6);

    // Sharp 5-pointed capital star
    ctx.fillStyle = color;
    ctx.beginPath();
    const outer = 6.2;
    const inner = 2.6;
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? outer : inner;
      const px = cx + Math.cos(ang) * rad;
      const py = cy + Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();

    // Bright center pin
    ctx.fillStyle = '#F8FAFC';
    ctx.beginPath();
    ctx.arc(cx, cy, 1.3, 0, Math.PI * 2);
    ctx.fill();
  } else {
    // Outer dark backing
    ctx.fillStyle = '#0A0E12';
    ctx.beginPath();
    ctx.arc(cx, cy, 9.5, 0, Math.PI * 2);
    ctx.fill();

    // Faction ring
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 8, 0, Math.PI * 2);
    ctx.stroke();

    // Solid inner dot
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.6, 0, Math.PI * 2);
    ctx.fill();

    // Crisp staff center dot
    ctx.fillStyle = '#0A0E12';
    ctx.beginPath();
    ctx.arc(cx, cy, 1.3, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/** Blends a #RRGGBB hex color toward a matte operational slate tone for realistic staff counters. */
function muteCounterColor(hex: string, slateMix: number): string {
  const clean = hex.trim();
  if (!/^#[0-9a-fA-F]{6}$/.test(clean)) return hex;
  const r = parseInt(clean.slice(1, 3), 16);
  const g = parseInt(clean.slice(3, 5), 16);
  const b = parseInt(clean.slice(5, 7), 16);
  // Operational matte dark charcoal base
  const br = 24;
  const bg = 29;
  const bb = 34;
  const nr = Math.round(r * (1 - slateMix) + br * slateMix);
  const ng = Math.round(g * (1 - slateMix) + bg * slateMix);
  const nb = Math.round(b * (1 - slateMix) + bb * slateMix);
  return `rgb(${nr}, ${ng}, ${nb})`;
}

/**
 * Draws an authentic, realistic military staff-map NATO APP-6C unit counter
 * centered at (cx, cy), scaled ~30% smaller than the legacy arcade counters.
 * Regular factions use matte rectangular acetate-style cards with crisp hairline
 * branch symbols; raiders use hostile diamonds; HQs carry an authentic staff mast
 * and double command frame corner.
 */
export function drawNatoUnitCounter(
  ctx: CanvasRenderingContext2D,
  type: UnitType,
  cx: number,
  cy: number,
  fillColor: string,
  borderColor: string,
  borderWidth: number,
  isRaider: boolean,
  isHq: boolean
): void {
  ctx.save();
  ctx.translate(cx, cy);

  if (isRaider) {
    // Hostile NATO diamond — ~30% smaller (9.8 x 7.7 half-axes)
    const dw = 9.8;
    const dh = 7.7;

    // Subtle grounded contact shadow
    ctx.fillStyle = 'rgba(4, 6, 9, 0.56)';
    ctx.beginPath();
    ctx.moveTo(0.7, -dh + 1.0);
    ctx.lineTo(dw + 0.9, 1.0);
    ctx.lineTo(0.7, dh + 1.1);
    ctx.lineTo(-dw + 0.5, 1.0);
    ctx.closePath();
    ctx.fill();

    // Fine dark outer casing for sharp separation over satellite photography
    ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
    ctx.beginPath();
    ctx.moveTo(0, -dh - 0.85);
    ctx.lineTo(dw + 0.95, 0);
    ctx.lineTo(0, dh + 0.85);
    ctx.lineTo(-dw - 0.95, 0);
    ctx.closePath();
    ctx.fill();

    // Muted matte hostile fill with subtle paper-card vertical shading
    const grad = ctx.createLinearGradient(0, -dh, 0, dh);
    grad.addColorStop(0, muteCounterColor(fillColor, 0.25));
    grad.addColorStop(1, muteCounterColor(fillColor, 0.55));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -dh);
    ctx.lineTo(dw, 0);
    ctx.lineTo(0, dh);
    ctx.lineTo(-dw, 0);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = borderColor;
    ctx.lineWidth = Math.max(0.85, borderWidth * 0.68);
    ctx.lineJoin = 'miter';
    ctx.stroke();

    // Inner clip to keep NATO branch symbols razor-sharp inside the diamond
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(0, -dh + 1.1);
    ctx.lineTo(dw - 1.35, 0);
    ctx.lineTo(0, dh - 1.1);
    ctx.lineTo(-dw + 1.35, 0);
    ctx.closePath();
    ctx.clip();

    drawNatoSymbolGlyph(ctx, type, 5.4, 4.1, 3.85, 2.0, 1.75, '#EAEFF4');
    ctx.restore();
  } else {
    // Classic NATO rectangular staff-map counter — ~30% smaller (16.8 x 11.2 px)
    const hw = 8.4;
    const hh = 5.6;

    // Grounded operational token drop shadow
    ctx.fillStyle = 'rgba(4, 6, 9, 0.58)';
    ctx.fillRect(-hw + 0.8, -hh + 1.1, hw * 2, hh * 2);

    // Authentic NATO HQ staff mast on the left descending cleanly below the counter
    if (isHq) {
      ctx.strokeStyle = 'rgba(8, 10, 14, 0.85)';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(-hw - 0.6, -hh - 1.4);
      ctx.lineTo(-hw - 0.6, hh + 4.4);
      ctx.stroke();

      ctx.strokeStyle = '#EAB308';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(-hw - 0.6, -hh - 1.4);
      ctx.lineTo(-hw - 0.6, hh + 4.4);
      ctx.stroke();
    }

    // Fine dark outer casing
    ctx.fillStyle = 'rgba(8, 10, 14, 0.94)';
    ctx.fillRect(-hw - 0.8, -hh - 0.8, (hw + 0.8) * 2, (hh + 0.8) * 2);

    // Muted matte faction-washed tactical card fill (no candy-bright glow)
    const grad = ctx.createLinearGradient(0, -hh, 0, hh);
    grad.addColorStop(0, muteCounterColor(fillColor, 0.28));
    grad.addColorStop(1, muteCounterColor(fillColor, 0.50));
    ctx.fillStyle = grad;
    ctx.fillRect(-hw, -hh, hw * 2, hh * 2);

    // Subtle top paper sheen & thin inner frame edge
    ctx.fillStyle = 'rgba(241, 245, 249, 0.08)';
    ctx.fillRect(-hw, -hh, hw * 2, 1.3);

    // Crisp matte faction-colored hairline frame
    ctx.strokeStyle = borderColor;
    ctx.lineWidth = Math.max(0.85, borderWidth * 0.68);
    ctx.strokeRect(-hw, -hh, hw * 2, hh * 2);

    // Extra subtle inner hairline for authentic printed HQ counter
    if (isHq) {
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.82)';
      ctx.lineWidth = 0.75;
      ctx.strokeRect(-hw + 1.15, -hh + 1.15, (hw - 1.15) * 2, (hh - 1.15) * 2);

      // Tiny authentic brass command bar across the top edge
      ctx.fillStyle = '#EAB308';
      ctx.fillRect(-hw - 0.8, -hh - 2.0, 5.8, 1.2);
    }

    drawNatoSymbolGlyph(ctx, type, hw - 0.65, hh - 0.65, 4.95, 2.55, 1.9, '#EEF2F6');
  }

  ctx.restore();
}

function drawNatoSymbolGlyph(
  ctx: CanvasRenderingContext2D,
  type: UnitType,
  spanX: number,
  spanY: number,
  tankRx: number,
  tankRy: number,
  artR: number,
  color: string
): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'butt';
  ctx.lineJoin = 'miter';

  if (type === 'inf') {
    // Authentic APP-6C Infantry: sharp corner-to-corner saltire (X)
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(-spanX, -spanY);
    ctx.lineTo(spanX, spanY);
    ctx.moveTo(-spanX, spanY);
    ctx.lineTo(spanX, -spanY);
    ctx.stroke();
  } else if (type === 'tank') {
    // Authentic APP-6C Armor: crisp horizontal lozenge / oval tracks
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.roundRect(-tankRx, -tankRy, tankRx * 2, tankRy * 2, tankRy);
    ctx.stroke();
  } else if (type === 'art') {
    // Authentic APP-6C Artillery: crisp solid center dot
    ctx.beginPath();
    ctx.arc(0, 0, artR, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'recon') {
    // Authentic APP-6C Reconnaissance: crisp single diagonal slash
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.moveTo(-spanX, spanY);
    ctx.lineTo(spanX, -spanY);
    ctx.stroke();
  }
}

/**
 * Draws a muted, realistic NATO contact marker ('?') for low-detection enemy units,
 * scaled ~30% smaller to match the operational staff counters.
 */
export function drawNatoUnknownCounter(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  borderColor: string,
  isRaider: boolean
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = 'rgba(18, 24, 30, 0.92)';
  ctx.strokeStyle = borderColor;
  ctx.lineWidth = 1.1;

  if (isRaider) {
    ctx.beginPath();
    ctx.moveTo(0, -7.4);
    ctx.lineTo(9.1, 0);
    ctx.lineTo(0, 7.4);
    ctx.lineTo(-9.1, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.fillRect(-8.1, -5.4, 16.2, 10.8);
    ctx.strokeRect(-8.1, -5.4, 16.2, 10.8);
  }

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '700 7.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('?', 0, 0.4);
  ctx.restore();
}


