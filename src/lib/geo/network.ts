/**
 * Graf drogowy Lublina z OpenStreetMap: wyszukiwanie najbliższej ulicy, dzielnicy,
 * indeks przestrzenny dla minimapy i A* do nawigacji.
 */
import { astar } from "./astar";

export interface NetworkJson {
  version: number;
  origin: { lat: number; lon: number };
  classes: string[];
  names: string[];
  nodes: number[];
  ways: number[][];
  districts: { name: string; level: number; rings: number[][] }[];
  places: { name: string; type: string; x: number; z: number }[];
  pois: { id: string; name: string; x: number; z: number }[];
  areas: { water: number[][]; parks: number[][]; forest: number[][]; rivers: number[][] };
}

export interface Way {
  name: string;
  cls: number;
  oneway: number;
  lanes: number;
  nodes: number[];
}

export interface Poi {
  id: string;
  name: string;
  x: number;
  z: number;
}

export interface SegmentHit {
  seg: number;
  way: Way;
  dist: number;
  px: number;
  pz: number;
  /** kierunek odcinka (znormalizowany) */
  dx: number;
  dz: number;
}

/** szerokość jezdni wg klasy (m) */
export const ROAD_WIDTH = [16, 15, 13, 11, 9, 7, 6.5, 5];
export const CLASS_NAMES = ["motorway", "trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "living_street"];

const CELL = 60;

export class RoadNetwork {
  readonly nx: Float64Array;
  readonly nz: Float64Array;
  readonly ways: Way[] = [];
  readonly segA: Int32Array;
  readonly segB: Int32Array;
  readonly segWay: Int32Array;
  readonly pois: Poi[];
  readonly districts: { name: string; level: number; rings: Float64Array[]; bbox: number[] }[];
  readonly places: { name: string; type: string; x: number; z: number }[];
  readonly areas: NetworkJson["areas"];
  private grid = new Map<number, number[]>();
  /** CSR grafu skierowanego */
  private adjStart!: Int32Array;
  private adjTo!: Int32Array;
  private adjCost!: Float32Array;
  /** graf nieskierowany (fallback, gdy jednokierunkowe ulice uniemożliwiają trasę) */
  private uStart!: Int32Array;
  private uTo!: Int32Array;
  private uCost!: Float32Array;
  readonly component: Int32Array;
  readonly mainComponent: number;
  readonly mainNodes: number[] = [];
  readonly degree: Uint16Array;
  readonly bounds = { minX: Infinity, minZ: Infinity, maxX: -Infinity, maxZ: -Infinity };

  constructor(data: NetworkJson) {
    const n = data.nodes.length / 2;
    this.nx = new Float64Array(n);
    this.nz = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const x = data.nodes[i * 2] / 10;
      const z = data.nodes[i * 2 + 1] / 10;
      this.nx[i] = x;
      this.nz[i] = z;
      if (x < this.bounds.minX) this.bounds.minX = x;
      if (x > this.bounds.maxX) this.bounds.maxX = x;
      if (z < this.bounds.minZ) this.bounds.minZ = z;
      if (z > this.bounds.maxZ) this.bounds.maxZ = z;
    }

    const sa: number[] = [], sb: number[] = [], sw: number[] = [];
    this.degree = new Uint16Array(n);
    for (const w of data.ways) {
      const [ni, cls, oneway, lanes, ...nodes] = w;
      const way: Way = { name: ni >= 0 ? data.names[ni] : "", cls, oneway, lanes, nodes };
      const wi = this.ways.length;
      this.ways.push(way);
      for (let i = 0; i < nodes.length - 1; i++) {
        sa.push(nodes[i]);
        sb.push(nodes[i + 1]);
        sw.push(wi);
      }
      for (let i = 0; i < nodes.length; i++) this.degree[nodes[i]] += i === 0 || i === nodes.length - 1 ? 1 : 2;
    }
    this.segA = Int32Array.from(sa);
    this.segB = Int32Array.from(sb);
    this.segWay = Int32Array.from(sw);

    // indeks przestrzenny odcinków
    for (let s = 0; s < this.segA.length; s++) {
      const a = this.segA[s], b = this.segB[s];
      const x0 = Math.floor(Math.min(this.nx[a], this.nx[b]) / CELL);
      const x1 = Math.floor(Math.max(this.nx[a], this.nx[b]) / CELL);
      const z0 = Math.floor(Math.min(this.nz[a], this.nz[b]) / CELL);
      const z1 = Math.floor(Math.max(this.nz[a], this.nz[b]) / CELL);
      for (let cx = x0; cx <= x1; cx++)
        for (let cz = z0; cz <= z1; cz++) {
          const k = key(cx, cz);
          let arr = this.grid.get(k);
          if (!arr) this.grid.set(k, (arr = []));
          arr.push(s);
        }
    }

    this.buildGraph(n);

    // spójne składowe (nieskierowane) – start i cel zawsze w największej
    this.component = new Int32Array(n).fill(-1);
    let best = -1, bestSize = 0, comp = 0;
    const stack: number[] = [];
    for (let i = 0; i < n; i++) {
      if (this.component[i] !== -1 || this.degree[i] === 0) continue;
      let size = 0;
      stack.push(i);
      this.component[i] = comp;
      while (stack.length) {
        const v = stack.pop()!;
        size++;
        for (let e = this.uStart[v]; e < this.uStart[v + 1]; e++) {
          const t = this.uTo[e];
          if (this.component[t] === -1) {
            this.component[t] = comp;
            stack.push(t);
          }
        }
      }
      if (size > bestSize) { bestSize = size; best = comp; }
      comp++;
    }
    this.mainComponent = best;
    for (let i = 0; i < n; i++) if (this.component[i] === best) this.mainNodes.push(i);

    this.pois = data.pois.map((p) => ({ ...p, x: p.x / 10, z: p.z / 10 }));
    this.places = data.places.map((p) => ({ ...p, x: p.x / 10, z: p.z / 10 }));
    this.districts = data.districts.map((d) => {
      const rings = d.rings.map((r) => Float64Array.from(r, (v) => v / 10));
      const bbox = [Infinity, Infinity, -Infinity, -Infinity];
      for (const r of rings)
        for (let i = 0; i < r.length; i += 2) {
          bbox[0] = Math.min(bbox[0], r[i]); bbox[1] = Math.min(bbox[1], r[i + 1]);
          bbox[2] = Math.max(bbox[2], r[i]); bbox[3] = Math.max(bbox[3], r[i + 1]);
        }
      return { name: d.name, level: d.level, rings, bbox };
    });
    this.areas = data.areas;
  }

  private buildGraph(n: number) {
    const dEdges: [number, number, number][] = [];
    const uEdges: [number, number, number][] = [];
    for (let s = 0; s < this.segA.length; s++) {
      const a = this.segA[s], b = this.segB[s];
      const w = this.ways[this.segWay[s]];
      const len = Math.hypot(this.nx[a] - this.nx[b], this.nz[a] - this.nz[b]);
      // preferuj większe ulice (szybsze) – koszt czasu przejazdu
      const speed = [25, 22, 17, 15, 13, 11, 10, 6][w.cls] ?? 10;
      const cost = len / speed;
      if (w.oneway >= 0) dEdges.push([a, b, cost]);
      if (w.oneway <= 0) dEdges.push([b, a, cost]);
      uEdges.push([a, b, cost], [b, a, cost]);
    }
    const csr = (edges: [number, number, number][]) => {
      const start = new Int32Array(n + 1);
      for (const [a] of edges) start[a + 1]++;
      for (let i = 0; i < n; i++) start[i + 1] += start[i];
      const to = new Int32Array(edges.length);
      const cost = new Float32Array(edges.length);
      const fill = start.slice(0, n);
      for (const [a, b, c] of edges) {
        const k = fill[a]++;
        to[k] = b;
        cost[k] = c;
      }
      return { start, to, cost };
    };
    const d = csr(dEdges);
    this.adjStart = d.start; this.adjTo = d.to; this.adjCost = d.cost;
    const u = csr(uEdges);
    this.uStart = u.start; this.uTo = u.to; this.uCost = u.cost;
  }

  /** odcinki w promieniu (dla minimapy) */
  forEachSegmentNear(x: number, z: number, r: number, cb: (s: number) => void) {
    const x0 = Math.floor((x - r) / CELL), x1 = Math.floor((x + r) / CELL);
    const z0 = Math.floor((z - r) / CELL), z1 = Math.floor((z + r) / CELL);
    const seen = new Set<number>();
    for (let cx = x0; cx <= x1; cx++)
      for (let cz = z0; cz <= z1; cz++) {
        const arr = this.grid.get(key(cx, cz));
        if (!arr) continue;
        for (const s of arr) {
          if (seen.has(s)) continue;
          seen.add(s);
          cb(s);
        }
      }
  }

  /**
   * Najbliższy odcinek drogi. `hx,hz` (opcjonalnie) – kierunek jazdy; odcinki zgodne
   * z kierunkiem są preferowane (ważne na skrzyżowaniach).
   */
  nearestSegment(x: number, z: number, maxDist = 60, hx = 0, hz = 0, filter?: (w: Way) => boolean): SegmentHit | null {
    let best: SegmentHit | null = null;
    let bestScore = Infinity;
    const hasHeading = hx !== 0 || hz !== 0;
    for (let ring = 0; ring <= Math.ceil(maxDist / CELL); ring++) {
      const cx = Math.floor(x / CELL), cz = Math.floor(z / CELL);
      for (let i = -ring; i <= ring; i++)
        for (let j = -ring; j <= ring; j++) {
          if (Math.max(Math.abs(i), Math.abs(j)) !== ring) continue;
          const arr = this.grid.get(key(cx + i, cz + j));
          if (!arr) continue;
          for (const s of arr) {
            const w = this.ways[this.segWay[s]];
            if (filter && !filter(w)) continue;
            const a = this.segA[s], b = this.segB[s];
            const ax = this.nx[a], az = this.nz[a];
            let dx = this.nx[b] - ax, dz = this.nz[b] - az;
            const len2 = dx * dx + dz * dz || 1e-6;
            let t = ((x - ax) * dx + (z - az) * dz) / len2;
            t = Math.max(0, Math.min(1, t));
            const px = ax + dx * t, pz = az + dz * t;
            const dist = Math.hypot(x - px, z - pz);
            if (dist > maxDist) continue;
            const len = Math.sqrt(len2);
            dx /= len; dz /= len;
            let score = dist - ROAD_WIDTH[w.cls] * 0.25;
            if (hasHeading) score += 6 * (1 - Math.abs(dx * hx + dz * hz));
            if (score < bestScore) {
              bestScore = score;
              best = { seg: s, way: w, dist, px, pz, dx, dz };
            }
          }
        }
      // gdy już coś znaleźliśmy, kolejny pierścień jest dalej niż CELL – wystarczy
      const found = best as SegmentHit | null;
      if (found && found.dist < ring * CELL) break;
    }
    return best;
  }

  nearestNode(x: number, z: number, mainOnly = true): number {
    const hit = this.nearestSegment(x, z, 400, 0, 0, undefined);
    let bestN = -1, bestD = Infinity;
    const test = (i: number) => {
      if (mainOnly && this.component[i] !== this.mainComponent) return;
      const d = Math.hypot(this.nx[i] - x, this.nz[i] - z);
      if (d < bestD) { bestD = d; bestN = i; }
    };
    if (hit) {
      test(this.segA[hit.seg]);
      test(this.segB[hit.seg]);
    }
    if (bestN < 0) {
      for (const i of this.mainNodes) test(i);
    }
    return bestN;
  }

  districtAt(x: number, z: number): string {
    // najpierw najbardziej szczegółowe (level 10), potem 9
    for (const d of this.districts) {
      const [x0, z0, x1, z1] = d.bbox;
      if (x < x0 || x > x1 || z < z0 || z > z1) continue;
      let inside = false;
      for (const r of d.rings) if (pointInRing(r, x, z)) inside = !inside;
      if (inside) return d.name;
    }
    let best = "", bd = Infinity;
    for (const p of this.places) {
      const dd = Math.hypot(p.x - x, p.z - z);
      if (dd < bd) { bd = dd; best = p.name; }
    }
    return bd < 2500 ? best : "Lublin";
  }

  route(from: number, to: number): number[] | null {
    const h = (i: number) => Math.hypot(this.nx[i] - this.nx[to], this.nz[i] - this.nz[to]) / 25;
    return (
      astar(this.adjStart, this.adjTo, this.adjCost, from, to, h) ??
      astar(this.uStart, this.uTo, this.uCost, from, to, h)
    );
  }

  randomMainNode(rng = Math.random, minDistFrom?: { x: number; z: number; d: number }): number {
    for (let tries = 0; tries < 200; tries++) {
      const i = this.mainNodes[Math.floor(rng() * this.mainNodes.length)];
      const w = this.wayOfNode(i);
      if (w && w.cls > 6) continue;
      if (minDistFrom && Math.hypot(this.nx[i] - minDistFrom.x, this.nz[i] - minDistFrom.z) < minDistFrom.d) continue;
      // trzymaj się w obszarze z budynkami (centrum ± 3.5 km)
      if (Math.hypot(this.nx[i], this.nz[i]) > 3800) continue;
      return i;
    }
    return this.mainNodes[0];
  }

  private nodeWay?: Int32Array;
  wayOfNode(i: number): Way | null {
    if (!this.nodeWay) {
      this.nodeWay = new Int32Array(this.nx.length).fill(-1);
      for (let s = 0; s < this.segA.length; s++) {
        this.nodeWay[this.segA[s]] = this.segWay[s];
        this.nodeWay[this.segB[s]] = this.segWay[s];
      }
    }
    const w = this.nodeWay[i];
    return w >= 0 ? this.ways[w] : null;
  }

  /** kierunek drogi w węźle (do ustawienia auta po resecie) */
  directionAtNode(i: number): { dx: number; dz: number } {
    const hit = this.nearestSegment(this.nx[i] + 0.01, this.nz[i] + 0.01, 5);
    if (!hit) return { dx: 0, dz: -1 };
    // jednokierunkowe: w kierunku ruchu
    const sign = hit.way.oneway === -1 ? -1 : 1;
    return { dx: hit.dx * sign, dz: hit.dz * sign };
  }
}

function key(cx: number, cz: number) {
  return (cx + 4096) * 8192 + (cz + 4096);
}

export function pointInRing(r: ArrayLike<number>, x: number, z: number) {
  let inside = false;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

let cached: Promise<RoadNetwork> | null = null;
export function loadNetwork(): Promise<RoadNetwork> {
  if (!cached)
    cached = fetch("/data/lublin-network.json")
      .then((r) => {
        if (!r.ok) throw new Error("Brak pliku /data/lublin-network.json – uruchom npm run fetch:lublin-roads");
        return r.json();
      })
      .then((j: NetworkJson) => new RoadNetwork(j));
  return cached;
}
