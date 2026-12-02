import { latLonToWorld } from "./coords";

/**
 * Obszar gry: Śródmieście, Stare Miasto, Wieniawa, Sławinek, Rury, Miasteczko Akademickie,
 * Politechnika Lubelska, Arena Lublin, Aqua Lublin, Dworzec PKP i Dworzec Metropolitalny.
 * Wspólny dla skryptu sieci dróg, mapy i auta. Wielokąt [lat, lon] (obrys z mapy OSM).
 */
export const PLAY_AREA_LATLON: [number, number][] = [
  [51.2605, 22.5022],
  [51.2624, 22.5112],
  [51.2626, 22.5197],
  [51.2613, 22.5300],
  [51.2589, 22.5420],
  [51.2570, 22.5541],
  [51.2575, 22.5626],
  [51.2607, 22.5669],
  [51.2605, 22.5747],
  [51.2564, 22.5777],
  [51.2524, 22.5785],
  [51.2484, 22.5768],
  [51.2430, 22.5755],
  [51.2376, 22.5747],
  [51.2323, 22.5742],
  [51.2288, 22.5729],
  [51.2280, 22.5669],
  [51.2301, 22.5618],
  [51.2296, 22.5566],
  [51.2258, 22.5498],
  [51.2215, 22.5420],
  [51.2232, 22.5318],
  [51.2250, 22.5206],
  [51.2264, 22.5202],
  [51.2307, 22.5236],
  [51.2328, 22.5253],
  [51.2347, 22.5223],
  [51.2366, 22.5146],
  [51.2382, 22.5077],
  [51.2414, 22.5052],
  [51.2457, 22.5026],
  [51.2511, 22.5000],
  [51.2570, 22.5004],
];

/** wielokąt w metrach świata gry: [x0, z0, x1, z1, ...] (x = wschód, z = południe) */
export const PLAY_AREA: number[] = PLAY_AREA_LATLON.flatMap(([lat, lon]) => {
  const w = latLonToWorld(lat, lon, 0);
  return [w.x, w.z];
});

export function insidePlayArea(x: number, z: number, poly: ArrayLike<number> = PLAY_AREA): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], zi = poly[i + 1], xj = poly[j], zj = poly[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** najbliższy punkt na krawędzi obszaru + odległość (m) i normalna skierowana do środka */
export function nearestEdge(x: number, z: number, poly: ArrayLike<number> = PLAY_AREA) {
  let best = { x, z, d: Infinity, nx: 0, nz: 0 };
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const ax = poly[j], az = poly[j + 1], bx = poly[i], bz = poly[i + 1];
    const dx = bx - ax, dz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    const px = ax + dx * t, pz = az + dz * t;
    const d = Math.hypot(x - px, z - pz);
    if (d < best.d) {
      const len = Math.hypot(dx, dz) || 1;
      best = { x: px, z: pz, d, nx: -dz / len, nz: dx / len };
    }
  }
  // normalna ma wskazywać do środka obszaru
  if (!insidePlayArea(best.x + best.nx * 2, best.z + best.nz * 2, poly)) {
    best.nx = -best.nx;
    best.nz = -best.nz;
  }
  return best;
}
