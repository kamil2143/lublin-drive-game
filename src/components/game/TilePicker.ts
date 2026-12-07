/**
 * Szybki raycasting na CPU po kafelkach 3D Tiles (fotogrametria Google).
 *
 * Cesium przy każdym `pick` od nowa odczytuje bufory i sprawdza wszystkie trójkąty kafelka
 * (~7 ms na promień). Tutaj trójkąty każdego kafelka są wyciągane RAZ – do lokalnego układu
 * ENU w środku kafelka (dokładnie, bez błędu krzywizny) – i wkładane do siatki 2D (komórki 3 m).
 * Promień przechodzi tylko przez komórki na swojej drodze (DDA), więc zapytanie trwa ułamek ms.
 * Cache jest w WeakMap po obiekcie zawartości kafelka – zwalnia się razem z kafelkiem.
 */
import type * as CesiumNS from "cesium";
import type { CesiumModule } from "@/lib/cesium/loadCesium";

const CELL = 3;

interface TileTris {
  ox: number; oy: number; oz: number; // środek (ECEF)
  m: Float64Array; // 3x3 ECEF -> ENU (wiersze: east, north, up)
  tri: Float32Array; // 9 floatów na trójkąt (ENU względem środka)
  minE: number; minN: number; nx: number; ny: number; cell: number;
  cellStart: Int32Array; // CSR: komórka -> zakres w cellTris
  cellTris: Int32Array;
  stamp: Uint32Array;
}

type AnyContent = { _model?: unknown; innerContents?: AnyContent[] };

export class TilePicker {
  private cache = new WeakMap<object, TileTris[] | null>();
  private query = 1;
  /** budżet budowania nowych kafelków na klatkę (ms) – brak przycięć przy szybkiej jeździe */
  buildBudgetMs = 3;
  private budgetLeft = 3;

  constructor(private C: CesiumModule) {}

  /** kafelek zmieniony (np. usunięte latające bryły) – zbuduj trójkąty od nowa przy następnym zapytaniu */
  invalidate(content: object) {
    this.cache.delete(content);
  }

  newFrame() {
    this.budgetLeft = this.buildBudgetMs;
  }

  /** zwraca parametr t trafienia (w metrach wzdłuż znormalizowanego kierunku) albo null */
  intersectContent(content: object, origin: CesiumNS.Cartesian3, dir: CesiumNS.Cartesian3, maxDist: number, force: boolean): number | null {
    let list = this.cache.get(content);
    if (list === undefined) {
      if (!force && this.budgetLeft <= 0) return null;
      const t0 = performance.now();
      list = this.build(content as AnyContent);
      this.budgetLeft -= performance.now() - t0;
      this.cache.set(content, list);
    }
    if (!list) return null;
    let best = Infinity;
    for (const tt of list) {
      const t = this.intersect(tt, origin, dir, Math.min(best, maxDist));
      if (t !== null && t < best) best = t;
    }
    return best === Infinity ? null : best;
  }

  private build(content: AnyContent): TileTris[] | null {
    const C = this.C as unknown as {
      ModelReader: {
        forEachPrimitive(model: unknown, opts: object, cb: (rp: unknown, prim: unknown, instances: { transform: CesiumNS.Matrix4 }[], m: CesiumNS.Matrix4) => void): void;
        readAttributeAsTypedArray(a: unknown): ArrayLike<number>;
        readIndicesAsTypedArray(i: unknown): ArrayLike<number>;
      };
      ModelUtility: { getAttributeBySemantic(p: unknown, s: string): { type: string } | undefined };
      AttributeType: { getNumberOfComponents(t: string): number };
      VertexAttributeSemantic: { POSITION: string };
    } & CesiumModule;
    const models: unknown[] = [];
    const collect = (c: AnyContent) => {
      if (c._model) models.push(c._model);
      if (c.innerContents) c.innerContents.forEach(collect);
    };
    collect(content);
    if (!models.length) return null;
    const out: TileTris[] = [];
    const v = new C.Cartesian3();
    for (const model of models) {
      if (!(model as { _ready?: boolean })._ready) return null;
      C.ModelReader.forEachPrimitive(model, {}, (_rp, prim, instances) => {
        const posAttr = C.ModelUtility.getAttributeBySemantic(prim, C.VertexAttributeSemantic.POSITION);
        const p = prim as { indices?: unknown };
        if (!posAttr || !p.indices) return;
        const comps = C.AttributeType.getNumberOfComponents(posAttr.type);
        const verts = C.ModelReader.readAttributeAsTypedArray(posAttr);
        const idx = C.ModelReader.readIndicesAsTypedArray(p.indices);
        if (!verts || !idx || idx.length < 3) return;
        for (const inst of instances) {
          const T = inst.transform;
          // środek i ramka ENU kafelka
          const n = verts.length / comps;
          let cx = 0, cy = 0, cz = 0;
          const world = new Float64Array(n * 3);
          for (let i = 0; i < n; i++) {
            v.x = verts[i * comps];
            v.y = verts[i * comps + 1];
            v.z = verts[i * comps + 2];
            C.Matrix4.multiplyByPoint(T, v, v);
            world[i * 3] = v.x;
            world[i * 3 + 1] = v.y;
            world[i * 3 + 2] = v.z;
            cx += v.x; cy += v.y; cz += v.z;
          }
          cx /= n; cy /= n; cz /= n;
          const enu = C.Transforms.eastNorthUpToFixedFrame(new C.Cartesian3(cx, cy, cz));
          // kolumny enu: east, north, up -> macierz ECEF->ENU = transpozycja
          const m = new Float64Array([enu[0], enu[1], enu[2], enu[4], enu[5], enu[6], enu[8], enu[9], enu[10]]);
          const local = new Float32Array(n * 3);
          let minE = Infinity, minN = Infinity, maxE = -Infinity, maxN = -Infinity;
          for (let i = 0; i < n; i++) {
            const dx = world[i * 3] - cx, dy = world[i * 3 + 1] - cy, dz = world[i * 3 + 2] - cz;
            const e = m[0] * dx + m[1] * dy + m[2] * dz;
            const no = m[3] * dx + m[4] * dy + m[5] * dz;
            const u = m[6] * dx + m[7] * dy + m[8] * dz;
            local[i * 3] = e; local[i * 3 + 1] = no; local[i * 3 + 2] = u;
            if (e < minE) minE = e; if (e > maxE) maxE = e;
            if (no < minN) minN = no; if (no > maxN) maxN = no;
          }
          const triCount = Math.floor(idx.length / 3);
          const tri = new Float32Array(triCount * 9);
          for (let t = 0; t < triCount; t++) {
            for (let k = 0; k < 3; k++) {
              const vi = idx[t * 3 + k] * 3;
              tri[t * 9 + k * 3] = local[vi];
              tri[t * 9 + k * 3 + 1] = local[vi + 1];
              tri[t * 9 + k * 3 + 2] = local[vi + 2];
            }
          }
          // komórka min. 3 m, siatka maks. 256x256 (duże kafelki niskiej szczegółowości)
          const cell = Math.max(CELL, (maxE - minE) / 256, (maxN - minN) / 256);
          const gx = Math.max(1, Math.ceil((maxE - minE) / cell) + 1);
          const gy = Math.max(1, Math.ceil((maxN - minN) / cell) + 1);
          const counts = new Int32Array(gx * gy + 1);
          const range = (t: number) => {
            const b = t * 9;
            const e0 = Math.min(tri[b], tri[b + 3], tri[b + 6]), e1 = Math.max(tri[b], tri[b + 3], tri[b + 6]);
            const n0 = Math.min(tri[b + 1], tri[b + 4], tri[b + 7]), n1 = Math.max(tri[b + 1], tri[b + 4], tri[b + 7]);
            return [Math.floor((e0 - minE) / cell), Math.floor((e1 - minE) / cell), Math.floor((n0 - minN) / cell), Math.floor((n1 - minN) / cell)];
          };
          for (let t = 0; t < triCount; t++) {
            const [a0, a1, b0, b1] = range(t);
            for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) counts[b * gx + a + 1]++;
          }
          for (let i = 0; i < gx * gy; i++) counts[i + 1] += counts[i];
          const cellTris = new Int32Array(counts[gx * gy]);
          const fill = counts.slice(0, gx * gy);
          for (let t = 0; t < triCount; t++) {
            const [a0, a1, b0, b1] = range(t);
            for (let a = a0; a <= a1; a++) for (let b = b0; b <= b1; b++) cellTris[fill[b * gx + a]++] = t;
          }
          out.push({ ox: cx, oy: cy, oz: cz, m, tri, minE, minN, nx: gx, ny: gy, cell, cellStart: counts, cellTris, stamp: new Uint32Array(triCount) });
        }
      });
    }
    return out;
  }

  private intersect(tt: TileTris, o: CesiumNS.Cartesian3, d: CesiumNS.Cartesian3, maxDist: number): number | null {
    const m = tt.m;
    const dx = o.x - tt.ox, dy = o.y - tt.oy, dz = o.z - tt.oz;
    const oe = m[0] * dx + m[1] * dy + m[2] * dz;
    const on = m[3] * dx + m[4] * dy + m[5] * dz;
    const ou = m[6] * dx + m[7] * dy + m[8] * dz;
    const de = m[0] * d.x + m[1] * d.y + m[2] * d.z;
    const dn = m[3] * d.x + m[4] * d.y + m[5] * d.z;
    const du = m[6] * d.x + m[7] * d.y + m[8] * d.z;
    const q = ++this.query;
    let best = Infinity;
    const tri = tt.tri;
    const testCell = (cx: number, cy: number) => {
      if (cx < 0 || cy < 0 || cx >= tt.nx || cy >= tt.ny) return;
      const c = cy * tt.nx + cx;
      for (let k = tt.cellStart[c]; k < tt.cellStart[c + 1]; k++) {
        const t = tt.cellTris[k];
        if (tt.stamp[t] === q) continue;
        tt.stamp[t] = q;
        const b = t * 9;
        // Möller–Trumbore (obie strony)
        const e1x = tri[b + 3] - tri[b], e1y = tri[b + 4] - tri[b + 1], e1z = tri[b + 5] - tri[b + 2];
        const e2x = tri[b + 6] - tri[b], e2y = tri[b + 7] - tri[b + 1], e2z = tri[b + 8] - tri[b + 2];
        const px = dn * e2z - du * e2y, py = du * e2x - de * e2z, pz = de * e2y - dn * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (det > -1e-9 && det < 1e-9) continue;
        const inv = 1 / det;
        const tx = oe - tri[b], ty = on - tri[b + 1], tz = ou - tri[b + 2];
        const uu = (tx * px + ty * py + tz * pz) * inv;
        if (uu < 0 || uu > 1) continue;
        const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
        const vv = (de * qx + dn * qy + du * qz) * inv;
        if (vv < 0 || uu + vv > 1) continue;
        const tt2 = (e2x * qx + e2y * qy + e2z * qz) * inv;
        if (tt2 >= 0 && tt2 <= maxDist && tt2 < best) best = tt2;
      }
    };
    // DDA po komórkach 2D wzdłuż odcinka promienia
    const x0 = (oe - tt.minE) / tt.cell, y0 = (on - tt.minN) / tt.cell;
    const x1 = (oe + de * maxDist - tt.minE) / tt.cell, y1 = (on + dn * maxDist - tt.minN) / tt.cell;
    let cx = Math.floor(x0), cy = Math.floor(y0);
    const ex = Math.floor(x1), ey = Math.floor(y1);
    const sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
    const ddx = Math.abs(x1 - x0), ddy = Math.abs(y1 - y0);
    let tMaxX = sx > 0 ? (cx + 1 - x0) / (ddx || 1e-9) : sx < 0 ? (x0 - cx) / (ddx || 1e-9) : Infinity;
    let tMaxY = sy > 0 ? (cy + 1 - y0) / (ddy || 1e-9) : sy < 0 ? (y0 - cy) / (ddy || 1e-9) : Infinity;
    const tdx = ddx ? 1 / ddx : Infinity, tdy = ddy ? 1 / ddy : Infinity;
    for (let steps = 0; steps < 1200; steps++) {
      testCell(cx, cy);
      if (cx === ex && cy === ey) break;
      if (tMaxX < tMaxY) { tMaxX += tdx; cx += sx; } else { tMaxY += tdy; cy += sy; }
    }
    return best === Infinity ? null : best;
  }
}
