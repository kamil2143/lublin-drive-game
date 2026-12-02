/**
 * WGS84 <-> ECEF <-> lokalny układ ENU osadzony w centrum Lublina.
 *
 * Konwencja osi świata gry (Three.js):
 *   x = wschód (East), y = góra (Up), z = południe (-North)
 * Dzięki temu cały świat żyje w okolicach (0,0,0) i nie ma drżenia float32.
 */

export const LUBLIN_ORIGIN = { lat: 51.2476, lon: 22.5605 } as const;

const A = 6378137.0; // półoś wielka WGS84
const F = 1 / 298.257223563;
const E2 = F * (2 - F);
const DEG = Math.PI / 180;

export type Vec3 = { x: number; y: number; z: number };

export function geodeticToEcef(latDeg: number, lonDeg: number, h = 0): Vec3 {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const sLat = Math.sin(lat);
  const cLat = Math.cos(lat);
  const N = A / Math.sqrt(1 - E2 * sLat * sLat);
  return {
    x: (N + h) * cLat * Math.cos(lon),
    y: (N + h) * cLat * Math.sin(lon),
    z: (N * (1 - E2) + h) * sLat,
  };
}

export function ecefToGeodetic(x: number, y: number, z: number): { lat: number; lon: number; h: number } {
  const lon = Math.atan2(y, x);
  const p = Math.hypot(x, y);
  let lat = Math.atan2(z, p * (1 - E2));
  let h = 0;
  for (let i = 0; i < 6; i++) {
    const s = Math.sin(lat);
    const N = A / Math.sqrt(1 - E2 * s * s);
    h = p / Math.cos(lat) - N;
    lat = Math.atan2(z, p * (1 - (E2 * N) / (N + h)));
  }
  return { lat: lat / DEG, lon: lon / DEG, h };
}

/** Wektory bazowe ENU (w ECEF) dla danego punktu. */
export function enuBasis(latDeg: number, lonDeg: number) {
  const lat = latDeg * DEG;
  const lon = lonDeg * DEG;
  const sLat = Math.sin(lat), cLat = Math.cos(lat);
  const sLon = Math.sin(lon), cLon = Math.cos(lon);
  return {
    east: { x: -sLon, y: cLon, z: 0 },
    north: { x: -sLat * cLon, y: -sLat * sLon, z: cLat },
    up: { x: cLat * cLon, y: cLat * sLon, z: sLat },
  };
}

const ORIGIN_ECEF = geodeticToEcef(LUBLIN_ORIGIN.lat, LUBLIN_ORIGIN.lon, 0);
const ORIGIN_BASIS = enuBasis(LUBLIN_ORIGIN.lat, LUBLIN_ORIGIN.lon);

function dot(a: Vec3, b: Vec3) {
  return a.x * b.x + a.y * b.y + a.z * b.z;
}

/** WGS84 -> lokalny świat gry (metry). */
export function latLonToWorld(latDeg: number, lonDeg: number, h = 0): Vec3 {
  const e = geodeticToEcef(latDeg, lonDeg, h);
  const d = { x: e.x - ORIGIN_ECEF.x, y: e.y - ORIGIN_ECEF.y, z: e.z - ORIGIN_ECEF.z };
  const east = dot(d, ORIGIN_BASIS.east);
  const north = dot(d, ORIGIN_BASIS.north);
  const up = dot(d, ORIGIN_BASIS.up);
  return { x: east, y: up, z: -north };
}

/** Lokalny świat gry -> WGS84. */
export function worldToLatLon(x: number, y: number, z: number) {
  const east = x, up = y, north = -z;
  const b = ORIGIN_BASIS;
  const ex = ORIGIN_ECEF.x + b.east.x * east + b.north.x * north + b.up.x * up;
  const ey = ORIGIN_ECEF.y + b.east.y * east + b.north.y * north + b.up.y * up;
  const ez = ORIGIN_ECEF.z + b.east.z * east + b.north.z * north + b.up.z * up;
  return ecefToGeodetic(ex, ey, ez);
}

/**
 * Macierz 4x4 (column-major, jak THREE.Matrix4.elements) przekształcająca ECEF -> świat gry.
 * Nakładana na `tiles.group`, żeby kafelki 3D Tiles (w ECEF) wylądowały w naszym układzie.
 * heightOffset: wysokość elipsoidalna terenu w centrum (Lublin ~ 210-220 m n. elipsoidy),
 * żeby ulice były w okolicy y = 0.
 */
export function ecefToWorldMatrix(heightOffset = 0): number[] {
  const o = geodeticToEcef(LUBLIN_ORIGIN.lat, LUBLIN_ORIGIN.lon, heightOffset);
  const { east: E, north: N, up: U } = ORIGIN_BASIS;
  // wiersze: x = E·(p-o), y = U·(p-o), z = -N·(p-o)
  const r0 = [E.x, E.y, E.z], r1 = [U.x, U.y, U.z], r2 = [-N.x, -N.y, -N.z];
  const t0 = -(r0[0] * o.x + r0[1] * o.y + r0[2] * o.z);
  const t1 = -(r1[0] * o.x + r1[1] * o.y + r1[2] * o.z);
  const t2 = -(r2[0] * o.x + r2[1] * o.y + r2[2] * o.z);
  // column-major
  return [
    r0[0], r1[0], r2[0], 0,
    r0[1], r1[1], r2[1], 0,
    r0[2], r1[2], r2[2], 0,
    t0, t1, t2, 1,
  ];
}

/** Kurs (rad) w świecie gry: 0 = północ (-z), rośnie zgodnie z ruchem wskazówek (na wschód). */
export function headingFromVector(dx: number, dz: number) {
  return Math.atan2(dx, -dz);
}
