/**
 * Usuwanie „latających” artefaktów fotogrametrii: słupy latarni, znaki, sygnalizatory itp.
 * zrekonstruowane jako małe bryłki wiszące w powietrzu.
 *
 * Dla każdego wczytanego kafelka siatka jest dzielona na spójne wyspy trójkątów (wierzchołki
 * sklejane po pozycji – szwy tekstur dzielą wierzchołki). Wyspa jest usuwana, gdy jest mała
 * i wisi wyraźnie nad tym, co jest pod nią, albo gdy to cienki pionowy „szpikulec”.
 * Usunięte trójkąty są zerowane (zdegenerowane) w buforze indeksów na GPU – nie rysują się
 * i nie biorą udziału w raycastach. Praca rozłożona w czasie (budżet ms na klatkę).
 */
import type * as CesiumNS from "cesium";
import type { CesiumModule } from "@/lib/cesium/loadCesium";

type AnyContent = { _model?: unknown; innerContents?: AnyContent[] };
type Indices = {
  typedArray?: Uint16Array | Uint32Array | Uint8Array;
  buffer?: { copyFromArrayView(a: ArrayBufferView, off?: number): void };
  count: number;
};

/** wyspa wisi, gdy jej spód jest wyżej niż tyle metrów nad najbliższą powierzchnią pod nią */
const FLOAT_GAP = 1.2;
/** maks. rozmiar wyspy w poziomie (m) – latarnie, znaki; korony dużych drzew zostają */
const MAX_SIZE = 7;
const MAX_HEIGHT = 10;
const GRID = 2;
/** czyszczone są tylko kafelki o błędzie geometrycznym do tylu metrów (poziom ulicy) */
const MAX_TILE_ERROR = 8;
/** limit kolejki – najstarsze (już pewnie niewidoczne) kafelki odpadają */
const MAX_QUEUE = 400;
/** maks. promieni „w dół przez świat” na prymityw (koszt) */
const MAX_PROBES = 60;

export class FloaterCleaner {
  private queue: { content: object; tries: number }[] = [];
  private done = new WeakSet<object>();
  budgetMs = 2.5;
  /** diagnostyka: usunięte wyspy, przejrzane prymitywy, wyspy, małe wyspy */
  removed = 0;
  stats = { prims: 0, islands: 0, small: 0, noSupport: 0, grounded: 0 };
  /** wołane po wyczyszczeniu kafelka (unieważnienie cache raycastów) */
  onCleaned: ((content: object) => void) | null = null;
  /** promień przez wczytane kafelki: odległość do trafienia albo null */
  probe:
    | ((
        origin: CesiumNS.Cartesian3,
        dir: CesiumNS.Cartesian3,
        maxDist: number,
      ) => number | null)
    | null = null;

  constructor(private C: CesiumModule) {}

  /** kafelki czekające na czyszczenie */
  get pending() {
    return this.queue.length;
  }

  enqueue(content: object | undefined, geometricError = 0) {
    // tylko kafelki ulicznej szczegółowości – na zgrubnych latarnie i tak są niewidoczne
    if (!content || geometricError > MAX_TILE_ERROR || this.done.has(content))
      return;
    this.queue.push({ content, tries: 0 });
    if (this.queue.length > MAX_QUEUE)
      this.queue.splice(0, this.queue.length - MAX_QUEUE);
  }

  /** czas ponad budżet z poprzednich klatek – spłacany pomijaniem kolejnych klatek */
  private debt = 0;

  process() {
    if (this.debt > 0) {
      this.debt -= this.budgetMs;
      return;
    }
    const t0 = performance.now();
    let n = this.queue.length;
    while (n-- > 0 && performance.now() - t0 < this.budgetMs) {
      // najnowsze najpierw – to kafelki, które właśnie widać wokół auta
      const item = this.queue.pop()!;
      const c = item.content as { isDestroyed?: () => boolean };
      if (this.done.has(item.content) || c.isDestroyed?.()) continue;
      let res: "ok" | "wait";
      try {
        res = this.clean(item.content as AnyContent);
      } catch {
        res = "ok"; // np. kafelek zwolniony w międzyczasie – pomiń
      }
      if (res === "wait") {
        if (++item.tries < 300) this.queue.unshift(item);
      } else {
        this.done.add(item.content);
        this.onCleaned?.(item.content);
      }
    }
    this.debt = Math.max(0, performance.now() - t0 - this.budgetMs);
  }

  private clean(content: AnyContent): "ok" | "wait" {
    const C = this.C as unknown as {
      ModelReader: {
        forEachPrimitive(
          model: unknown,
          opts: object,
          cb: (
            rp: unknown,
            prim: unknown,
            instances: { transform: CesiumNS.Matrix4 }[],
          ) => void,
        ): void;
        readAttributeAsTypedArray(a: unknown): ArrayLike<number>;
        readIndicesAsTypedArray(
          i: unknown,
        ): Uint16Array | Uint32Array | Uint8Array;
      };
      ModelUtility: {
        getAttributeBySemantic(
          p: unknown,
          s: string,
        ): { type: string } | undefined;
      };
      AttributeType: { getNumberOfComponents(t: string): number };
      VertexAttributeSemantic: { POSITION: string };
      PrimitiveType: { TRIANGLES: number };
    } & CesiumModule;
    const models: unknown[] = [];
    const collect = (c: AnyContent) => {
      if (c._model) models.push(c._model);
      if (c.innerContents) c.innerContents.forEach(collect);
    };
    collect(content);
    if (!models.length) return "ok";
    for (const m of models)
      if (!(m as { _ready?: boolean })._ready) return "wait";
    const v = new C.Cartesian3();
    for (const model of models) {
      C.ModelReader.forEachPrimitive(model, {}, (_rp, prim, instances) => {
        const p = prim as { indices?: Indices; primitiveType?: number };
        const posAttr = C.ModelUtility.getAttributeBySemantic(
          prim,
          C.VertexAttributeSemantic.POSITION,
        );
        if (
          !posAttr ||
          !p.indices ||
          (p.primitiveType !== undefined &&
            p.primitiveType !== C.PrimitiveType.TRIANGLES)
        )
          return;
        const comps = C.AttributeType.getNumberOfComponents(posAttr.type);
        const verts = C.ModelReader.readAttributeAsTypedArray(posAttr);
        const idx = C.ModelReader.readIndicesAsTypedArray(p.indices);
        const nTri = Math.floor(idx.length / 3);
        const nv = verts.length / comps;
        if (nTri < 50 || !instances.length) return;
        const T = instances[0].transform;

        // wierzchołki w lokalnym ENU (oś „up” = pion)
        const world = new Float64Array(nv * 3);
        let cx = 0,
          cy = 0,
          cz = 0;
        for (let i = 0; i < nv; i++) {
          v.x = verts[i * comps];
          v.y = verts[i * comps + 1];
          v.z = verts[i * comps + 2];
          C.Matrix4.multiplyByPoint(T, v, v);
          world[i * 3] = v.x;
          world[i * 3 + 1] = v.y;
          world[i * 3 + 2] = v.z;
          cx += v.x;
          cy += v.y;
          cz += v.z;
        }
        cx /= nv;
        cy /= nv;
        cz /= nv;
        const enu = C.Transforms.eastNorthUpToFixedFrame(
          new C.Cartesian3(cx, cy, cz),
        );
        const E = new Float32Array(nv),
          N = new Float32Array(nv),
          U = new Float32Array(nv);
        for (let i = 0; i < nv; i++) {
          const dx = world[i * 3] - cx,
            dy = world[i * 3 + 1] - cy,
            dz = world[i * 3 + 2] - cz;
          E[i] = enu[0] * dx + enu[1] * dy + enu[2] * dz;
          N[i] = enu[4] * dx + enu[5] * dy + enu[6] * dz;
          U[i] = enu[8] * dx + enu[9] * dy + enu[10] * dz;
        }

        // sklejanie wierzchołków o tej samej pozycji (szwy tekstur) + union-find po trójkątach
        const weld = new Int32Array(nv);
        const seen = new Map<number, number>();
        for (let i = 0; i < nv; i++) {
          const key =
            (Math.round(E[i] * 50) * 73856093) ^
            (Math.round(N[i] * 50) * 19349663) ^
            (Math.round(U[i] * 50) * 83492791);
          const w = seen.get(key);
          if (w === undefined) {
            seen.set(key, i);
            weld[i] = i;
          } else weld[i] = w;
        }
        const parent = new Int32Array(nv);
        for (let i = 0; i < nv; i++) parent[i] = i;
        const find = (a: number) => {
          while (parent[a] !== a) {
            parent[a] = parent[parent[a]];
            a = parent[a];
          }
          return a;
        };
        for (let t = 0; t < nTri; t++) {
          const a = find(weld[idx[t * 3]]),
            b = find(weld[idx[t * 3 + 1]]),
            c = find(weld[idx[t * 3 + 2]]);
          if (a !== b) parent[b] = a;
          const a2 = find(a);
          if (a2 !== find(c)) parent[find(c)] = a2;
        }

        // statystyki wysp
        const compOf = new Int32Array(nTri);
        const stats = new Map<
          number,
          {
            tris: number;
            e0: number;
            e1: number;
            n0: number;
            n1: number;
            u0: number;
            u1: number;
          }
        >();
        for (let t = 0; t < nTri; t++) {
          const r = find(weld[idx[t * 3]]);
          compOf[t] = r;
          let s = stats.get(r);
          if (!s)
            stats.set(
              r,
              (s = {
                tris: 0,
                e0: Infinity,
                e1: -Infinity,
                n0: Infinity,
                n1: -Infinity,
                u0: Infinity,
                u1: -Infinity,
              }),
            );
          s.tris++;
          for (let k = 0; k < 3; k++) {
            const i = idx[t * 3 + k];
            if (E[i] < s.e0) s.e0 = E[i];
            if (E[i] > s.e1) s.e1 = E[i];
            if (N[i] < s.n0) s.n0 = N[i];
            if (N[i] > s.n1) s.n1 = N[i];
            if (U[i] < s.u0) s.u0 = U[i];
            if (U[i] > s.u1) s.u1 = U[i];
          }
        }
        this.stats.prims++;
        this.stats.islands += stats.size;
        if (stats.size < 2) return;
        const smallTris = Math.max(600, nTri * 0.03);
        const isSmall = (s: {
          tris: number;
          e0: number;
          e1: number;
          n0: number;
          n1: number;
          u0: number;
          u1: number;
        }) =>
          s.tris <= smallTris &&
          s.e1 - s.e0 <= MAX_SIZE &&
          s.n1 - s.n0 <= MAX_SIZE &&
          s.u1 - s.u0 <= MAX_HEIGHT;

        // siatka 2 m ze wszystkimi wierzchołkami – „co jest pod spodem”. Podłożem jest każda INNA
        // wyspa (jezdnia bywa pocięta na drobne kawałki, więc nie tylko duże wyspy)
        let minE = Infinity,
          minN = Infinity,
          maxE = -Infinity,
          maxN = -Infinity;
        for (let i = 0; i < nv; i++) {
          if (E[i] < minE) minE = E[i];
          if (E[i] > maxE) maxE = E[i];
          if (N[i] < minN) minN = N[i];
          if (N[i] > maxN) maxN = N[i];
        }
        const gw = Math.max(1, Math.ceil((maxE - minE) / GRID) + 1),
          gh = Math.max(1, Math.ceil((maxN - minN) / GRID) + 1);
        if (gw * gh > 400000) return; // bardzo duży, zgrubny kafelek – nie dotyczy
        const compV = new Int32Array(nv).fill(-1);
        for (let t = 0; t < nTri; t++)
          for (let k = 0; k < 3; k++) compV[idx[t * 3 + k]] = compOf[t];
        const cellCount = new Int32Array(gw * gh + 1);
        const cellOf = (i: number) =>
          Math.floor((N[i] - minN) / GRID) * gw +
          Math.floor((E[i] - minE) / GRID);
        for (let i = 0; i < nv; i++)
          if (compV[i] >= 0) cellCount[cellOf(i) + 1]++;
        for (let c = 0; c < gw * gh; c++) cellCount[c + 1] += cellCount[c];
        const cellV = new Int32Array(cellCount[gw * gh]);
        const fill = cellCount.slice(0, gw * gh);
        for (let i = 0; i < nv; i++)
          if (compV[i] >= 0) cellV[fill[cellOf(i)]++] = i;

        const remove = new Set<number>();
        let probes = 0;
        // 2 przebiegi: w drugim podłożem nie są już bryły usunięte w pierwszym
        // (np. głowa latarni „oparta” na latającym wysięgniku)
        for (let pass = 0; pass < 2; pass++)
          for (const [r, s] of stats) {
            if (!isSmall(s) || remove.has(r)) continue;
            const w = Math.max(s.e1 - s.e0, s.n1 - s.n0),
              h = s.u1 - s.u0;
            // cienki pionowy szpikulec (zniekształcony słup latarni / znaku)
            const spike = w < 2.2 && h > 2.5 && s.tris < 300;
            // najwyższa powierzchnia innych wysp pod spodem wyspy (± 1 komórka)
            const a0 = Math.max(0, Math.floor((s.e0 - minE) / GRID) - 1),
              a1 = Math.min(gw - 1, Math.floor((s.e1 - minE) / GRID) + 1);
            const b0 = Math.max(0, Math.floor((s.n0 - minN) / GRID) - 1),
              b1 = Math.min(gh - 1, Math.floor((s.n1 - minN) / GRID) + 1);
            let support = -Infinity;
            for (let b = b0; b <= b1; b++)
              for (let a = a0; a <= a1; a++) {
                const c = b * gw + a;
                for (let k = cellCount[c]; k < cellCount[c + 1]; k++) {
                  const vi = cellV[k];
                  if (compV[vi] === r || remove.has(compV[vi])) continue;
                  const u = U[vi];
                  if (u < s.u0 + 0.3 && u > support) support = u;
                }
              }
            if (pass === 0) this.stats.small++;
            let gap = support > -Infinity ? s.u0 - support : NaN;
            // nic pod spodem w tym kafelku (skraj kafelka) – promień w dół przez wczytany świat
            if (
              Number.isNaN(gap) &&
              pass === 0 &&
              this.probe &&
              probes < MAX_PROBES
            ) {
              probes++;
              this.stats.noSupport++;
              const pe = (s.e0 + s.e1) / 2,
                pn = (s.n0 + s.n1) / 2,
                pu = s.u0 - 0.05;
              const o = new C.Cartesian3(
                cx + enu[0] * pe + enu[4] * pn + enu[8] * pu,
                cy + enu[1] * pe + enu[5] * pn + enu[9] * pu,
                cz + enu[2] * pe + enu[6] * pn + enu[10] * pu,
              );
              const d = this.probe(
                o,
                new C.Cartesian3(-enu[8], -enu[9], -enu[10]),
                60,
              );
              if (d !== null) gap = d + 0.05;
            }
            const floating = gap > FLOAT_GAP;
            if (pass === 0 && !floating && !Number.isNaN(gap))
              this.stats.grounded++;
            if (floating || (spike && !Number.isNaN(gap))) remove.add(r);
          }
        if (!remove.size) return;

        const out = idx.slice();
        for (let t = 0; t < nTri; t++)
          if (remove.has(compOf[t])) {
            const z = out[t * 3];
            out[t * 3 + 1] = z;
            out[t * 3 + 2] = z;
          }
        p.indices.buffer?.copyFromArrayView(out, 0);
        if (p.indices.typedArray) p.indices.typedArray.set(out);
        this.removed += remove.size;
      });
    }
    return "ok";
  }
}
