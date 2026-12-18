export const HEX_SIZE = 30;
export const SQRT3 = Math.sqrt(3);

export const DIRS_ODD_R: readonly (readonly [number, number])[][ ] = [
  [
    [1, 0],
    [0, -1],
    [-1, -1],
    [-1, 0],
    [-1, 1],
    [0, 1],
  ],
  [
    [1, 0],
    [1, -1],
    [0, -1],
    [-1, 0],
    [0, 1],
    [1, 1],
  ],
];

export const EDGE_TO_DIR = [0, 5, 4, 3, 2, 1] as const;

export function wrapX(x: number, width: number): number {
  return ((x % width) + width) % width;
}

export function wrapWorldWidth(width: number, size: number = HEX_SIZE): number {
  return width * size * SQRT3;
}

export function wrapDeltaX(dx: number, wrapWidth: number): number {
  if (wrapWidth <= 0) return dx;
  const half = wrapWidth / 2;
  return (((dx + half) % wrapWidth) + wrapWidth) % wrapWidth - half;
}

export const hexKey = (x: number, y: number): string => `${x},${y}`;

export function riverEdgeKey(x1: number, y1: number, x2: number, y2: number): string {
  if (x1 < x2 || (x1 === x2 && y1 <= y2)) {
    return `${x1},${y1}|${x2},${y2}`;
  }
  return `${x2},${y2}|${x1},${y1}`;
}

export function getRoadEdgeTier(
  roadEdges: Record<string, 0 | 1 | 2 | 3> | undefined,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): 0 | 1 | 2 | 3 {
  if (!roadEdges) return 0;
  return roadEdges[riverEdgeKey(x1, y1, x2, y2)] ?? 0;
}

export function setRoadEdgeTier(
  roadEdges: Record<string, 0 | 1 | 2 | 3>,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  tier: 0 | 1 | 2 | 3
): void {
  if (tier <= 0) return;
  const ek = riverEdgeKey(x1, y1, x2, y2);
  if ((roadEdges[ek] ?? 0) < tier) {
    roadEdges[ek] = tier;
  }
}

export function hasAnyRoadEdge(
  roadEdges: Record<string, 0 | 1 | 2 | 3> | undefined,
  x: number,
  y: number,
  width: number,
  height: number
): boolean {
  if (!roadEdges) return false;
  for (const [nx, ny] of getNeighbors(x, y, width, height)) {
    if (getRoadEdgeTier(roadEdges, x, y, nx, ny) > 0) return true;
  }
  return false;
}

export function getNeighbors(
  x: number,
  y: number,
  width: number,
  height: number
): [number, number][] {
  const dirs = DIRS_ODD_R[y & 1];
  const res: [number, number][] = [];
  for (let i = 0; i < dirs.length; i++) {
    const nx = wrapX(x + dirs[i][0], width);
    const ny = y + dirs[i][1];
    if (ny >= 0 && ny < height) {
      res.push([nx, ny]);
    }
  }
  return res;
}

export function getCommonNeighbors(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number,
  height: number
): [number, number][] {
  const n1 = getNeighbors(x1, y1, width, height);
  const n2Set = new Set(getNeighbors(x2, y2, width, height).map(([nx, ny]) => hexKey(nx, ny)));
  return n1.filter(([nx, ny]) => n2Set.has(hexKey(nx, ny)));
}

export function tileHasRiver(
  riverSet: Set<string>,
  x: number,
  y: number,
  width: number,
  height: number
): boolean {
  for (const [nx, ny] of getNeighbors(x, y, width, height)) {
    if (riverSet.has(riverEdgeKey(x, y, nx, ny))) return true;
  }
  return false;
}

export function tileHasSeaNeighbor(
  tiles: { terrain: number }[],
  x: number,
  y: number,
  width: number,
  height: number
): boolean {
  for (const [nx, ny] of getNeighbors(x, y, width, height)) {
    if (tiles[ny * width + nx]?.terrain === 0) return true;
  }
  return false;
}

function planeHexDistance(x1: number, y1: number, x2: number, y2: number): number {
  const q1 = x1 - ((y1 - (y1 & 1)) >> 1);
  const q2 = x2 - ((y2 - (y2 & 1)) >> 1);
  const dq = q1 - q2;
  const dr = y1 - y2;
  return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

export function hexDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  wrapWidth: number
): number {
  const d0 = planeHexDistance(x1, y1, x2, y2);
  if (wrapWidth <= 0) return d0;
  const dL = planeHexDistance(x1, y1, x2 - wrapWidth, y2);
  const dR = planeHexDistance(x1, y1, x2 + wrapWidth, y2);
  return Math.min(d0, dL, dR);
}

export function hexCenter(x: number, y: number, size: number = HEX_SIZE): [number, number] {
  return [size * SQRT3 * (x + 0.5 * (y & 1)) + size, size * 1.5 * y + size];
}

export function createRng(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function planetName(seed: number): string {
  const r = createRng(seed);
  const syllables = ['ка', 'тор', 'вел', 'зи', 'на', 'ор', 'мун', 'да', 'ксу', 'ри', 'гел', 'вас'];
  let name = '';
  const len = 2 + Math.floor(r() * 2);
  for (let i = 0; i < len; i++) {
    name += syllables[Math.floor(r() * syllables.length)];
  }
  return name[0].toUpperCase() + name.slice(1) + '-' + (1 + Math.floor(r() * 9));
}

const CITY_SYLLABLES = ['Нов', 'Арк', 'Сол', 'Тар', 'Кер', 'Вал', 'Ост', 'Мир', 'Стар', 'Гран', 'Дон', 'Бер'];
const CITY_SUFFIXES = ['град', 'порт', 'горск', 'пост', 'полис', 'ск', 'дар', 'ленд'];

export function generateCityName(r: () => number, index: number, isCapital: boolean): string {
  if (isCapital) {
    const caps = ['Бастион', 'Авангард', 'Цитадель', 'Эдем-Прайм'];
    return caps[index % caps.length];
  }
  return (
    CITY_SYLLABLES[Math.floor(r() * CITY_SYLLABLES.length)] +
    CITY_SUFFIXES[Math.floor(r() * CITY_SUFFIXES.length)]
  );
}

const VILLAGE_PREFIX = ['Тихо', 'Рудн', 'Степ', 'Сосн', 'Дальн', 'Ключ', 'Камен', 'Полев', 'Зар', 'Берег', 'Вольн', 'Красн'];
const VILLAGE_SUFFIX = ['овка', 'ье', 'ичи', 'ное', 'цы', 'ское', 'ово', 'ино'];

export function generateVillageName(r: () => number): string {
  return (
    VILLAGE_PREFIX[Math.floor(r() * VILLAGE_PREFIX.length)] +
    VILLAGE_SUFFIX[Math.floor(r() * VILLAGE_SUFFIX.length)]
  );
}

export function findRoadPath(
  tiles: { x: number; y: number; terrain: number; owner: number; road: number }[],
  width: number,
  height: number,
  from: [number, number],
  to: [number, number],
  tier: number,
  faction: number,
  roadEdges?: Record<string, 0 | 1 | 2 | 3>
): [number, number][] | null {
  const startTile = tiles[from[1] * width + from[0]];
  const endTile = tiles[to[1] * width + to[0]];
  if (!startTile || !endTile) return null;
  if (startTile.owner !== faction || endTile.owner !== faction) return null;
  if (endTile.terrain === 0 || endTile.terrain === 6) return null;

  const startKey = hexKey(from[0], from[1]);
  const endKey = hexKey(to[0], to[1]);
  if (startKey === endKey) return [from];

  const distMap = new Map<string, number>([[startKey, 0]]);
  const prev = new Map<string, [number, number] | null>([[startKey, null]]);
  const queue: [number, number, number][] = [[from[0], from[1], 0]];

  while (queue.length > 0) {
    queue.sort((a, b) => a[2] - b[2]);
    const [cx, cy, cost] = queue.shift()!;
    const ck = hexKey(cx, cy);
    if (ck === endKey) break;
    if ((distMap.get(ck) ?? Infinity) < cost) continue;

    for (const [nx, ny] of getNeighbors(cx, cy, width, height)) {
      const nt = tiles[ny * width + nx];
      if (nt.terrain === 0 || nt.terrain === 6) continue;
      if (nt.owner !== faction) continue;

      // Prefer already built explicit road edges of at least this tier
      const stepCost = getRoadEdgeTier(roadEdges, cx, cy, nx, ny) >= tier ? 0.25 : 1;
      const nk = hexKey(nx, ny);
      const nextCost = cost + stepCost;
      if (nextCost < (distMap.get(nk) ?? Infinity)) {
        distMap.set(nk, nextCost);
        prev.set(nk, [cx, cy]);
        queue.push([nx, ny, nextCost]);
      }
    }
  }

  if (!prev.has(endKey)) return null;
  const path: [number, number][] = [];
  let cur: [number, number] | null = to;
  while (cur) {
    path.push(cur);
    cur = prev.get(hexKey(cur[0], cur[1])) ?? null;
  }
  path.reverse();
  return path;
}
