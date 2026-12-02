/**
 * npm run build:map
 *
 * Buduje pobieralną mapę 3D Lublina z otwartych danych GUGiK (geoportal.gov.pl):
 *  - Numeryczny Model Terenu (WCS, PL-KRON86-NH)  -> siatka terenu,
 *  - Ortofotomapa wysokiej rozdzielczości (WMS)    -> tekstura terenu i dachów,
 *  - Modele 3D budynków LOD2 (CityGML)             -> bryły budynków z dachami.
 *
 * Wynik: public/map/ – kafelki glTF (glb) 500 x 500 m, tileset.json (OGC 3D Tiles) i manifest.json
 * (lista plików do pobrania i zapisania w cache przeglądarki).
 *
 * Układ wewnątrz glb = układ gry: x = wschód, y = wysokość, z = południe (glTF y-up),
 * root.transform w tileset.json = ramka ENU w centrum Lublina.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import { deflateSync } from "node:zlib";
import proj4 from "proj4";
import { fromArrayBuffer } from "geotiff";
import * as THREE from "three";
import { geodeticToEcef, enuBasis, latLonToWorld, worldToLatLon, LUBLIN_ORIGIN } from "../src/lib/geo/coords";

proj4.defs("EPSG:2180", "+proj=tmerc +lat_0=0 +lon_0=19 +k=0.9993 +x_0=500000 +y_0=-5300000 +ellps=GRS80 +units=m +no_defs");

// ---------------- parametry ----------------
const HALF = 4500; // obszar: ±4.5 km wokół centrum (9 x 9 km)
const CHUNK = 500;
const CORE = 1000; // ścisłe centrum – najostrzejsza ortofotomapa
const ORTHO_CORE_PX = 2048;
const INNER = 2500; // w promieniu centrum ostrzejsza ortofotomapa
const ORTHO_INNER_PX = 1024;
const ORTHO_OUTER_PX = 512;
const MARGIN = 60; // zapas ortofotomapy poza kafelkiem (dachy budynków na granicy)
const GRID = 41; // wierzchołków na bok kafelka terenu (12.5 m)
const DEM_CELL = 4; // rozdzielczość siatki wysokości (m)
const SUN = new THREE.Vector3(0.45, 0.75, 0.48).normalize(); // popołudniowe słońce (wypalone w ściany)

const ROOT = process.cwd();
const CACHE = join(ROOT, ".cache", "gugik");
const OUT = join(ROOT, "public", "map");
const WMS = "https://mapy.geoportal.gov.pl/wss/service/PZGIK/ORTO/WMS/HighResolution";
const WCS = "https://mapy.geoportal.gov.pl/wss/service/PZGIK/NMT/GRID1/WCS/DigitalTerrainModelFormatTIFF";
const LOD2_URL = "https://integracja.gugik.gov.pl/Budynki3D/pobierz.php?plik=powiaty/0663_gml.zip";

const toPL = (lat: number, lon: number) => proj4("EPSG:4326", "EPSG:2180", [lon, lat]) as [number, number];
const fromPL = (e: number, n: number) => {
  const [lon, lat] = proj4("EPSG:2180", "EPSG:4326", [e, n]) as [number, number];
  return { lat, lon };
};
const localToPL = (x: number, z: number) => {
  const ll = worldToLatLon(x, 0, z);
  return toPL(ll.lat, ll.lon);
};

async function download(url: string, file: string, tries = 4): Promise<Buffer> {
  if (existsSync(file) && statSync(file).size > 0) return readFileSync(file);
  let err: unknown;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "lublin-3d-map-builder/1.0" } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const b = Buffer.from(await r.arrayBuffer());
      if (b.length < 100) throw new Error("pusta odpowiedź");
      writeFileSync(file, b);
      return b;
    } catch (e) {
      err = e;
      await new Promise((res) => setTimeout(res, 1500 * (i + 1)));
    }
  }
  throw err;
}

async function pool<T>(items: T[], n: number, fn: (t: T, i: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: n }, async () => {
      while (next < items.length) {
        const i = next++;
        await fn(items[i], i);
      }
    })
  );
}

// ---------------- 1. siatka wysokości (NMT) ----------------
interface Dem {
  e0: number; n1: number; w: number; h: number; data: Float32Array;
}

async function buildDem(): Promise<Dem> {
  mkdirSync(join(CACHE, "nmt"), { recursive: true });
  // zasięg w PL-1992 obejmujący cały (lekko obrócony) obszar + zapas
  let eMin = Infinity, eMax = -Infinity, nMin = Infinity, nMax = -Infinity;
  for (const x of [-HALF - 300, HALF + 300])
    for (const z of [-HALF - 300, HALF + 300]) {
      const [e, n] = localToPL(x, z);
      eMin = Math.min(eMin, e); eMax = Math.max(eMax, e); nMin = Math.min(nMin, n); nMax = Math.max(nMax, n);
    }
  eMin = Math.floor(eMin / 1000) * 1000; nMin = Math.floor(nMin / 1000) * 1000;
  eMax = Math.ceil(eMax / 1000) * 1000; nMax = Math.ceil(nMax / 1000) * 1000;
  const w = (eMax - eMin) / DEM_CELL, h = (nMax - nMin) / DEM_CELL;
  const data = new Float32Array(w * h).fill(NaN);
  const blocks: [number, number][] = [];
  for (let e = eMin; e < eMax; e += 1000) for (let n = nMin; n < nMax; n += 1000) blocks.push([e, n]);
  let done = 0;
  await pool(blocks, 6, async ([e, n]) => {
    const px = 1000 / DEM_CELL;
    const url = `${WCS}?SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=DTM_PL-KRON86-NH_TIFF&SUBSET=x(${e},${e + 1000})&SUBSET=y(${n},${n + 1000})&FORMAT=image/tiff&SCALESIZE=x(${px}),y(${px})`;
    const buf = await download(url, join(CACHE, "nmt", `${e}_${n}.tif`));
    const tif = await fromArrayBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    const img = await tif.getImage();
    const r = (await img.readRasters())[0] as Float32Array;
    const iw = img.getWidth(), ih = img.getHeight();
    // wiersz 0 = północ bloku
    for (let j = 0; j < ih; j++)
      for (let i = 0; i < iw; i++) {
        const v = r[j * iw + i];
        const gx = (e - eMin) / DEM_CELL + Math.floor((i * px) / iw);
        const gy = (nMax - (n + 1000)) / DEM_CELL + Math.floor((j * px) / ih);
        if (gx < w && gy < h) data[gy * w + gx] = v > 1 ? v : NaN;
      }
    if (++done % 10 === 0) console.log(`NMT ${done}/${blocks.length}`);
  });
  // uzupełnij luki (brak danych) średnią sąsiadów
  for (let pass = 0; pass < 30; pass++) {
    let holes = 0;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const k = y * w + x;
        if (!Number.isNaN(data[k])) continue;
        let s = 0, c = 0;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const v = data[yy * w + xx];
          if (!Number.isNaN(v)) { s += v; c++; }
        }
        if (c) data[k] = s / c;
        else holes++;
      }
    if (!holes) break;
  }
  for (let k = 0; k < data.length; k++) if (Number.isNaN(data[k])) data[k] = 190;
  console.log(`NMT gotowy: ${w} x ${h} (${DEM_CELL} m)`);
  return { e0: eMin, n1: nMax, w, h, data };
}

function demHeight(d: Dem, e: number, n: number) {
  const fx = (e - d.e0) / DEM_CELL - 0.5, fy = (d.n1 - n) / DEM_CELL - 0.5;
  const x0 = Math.max(0, Math.min(d.w - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(d.h - 2, Math.floor(fy)));
  const tx = Math.min(1, Math.max(0, fx - x0)), ty = Math.min(1, Math.max(0, fy - y0));
  const a = d.data[y0 * d.w + x0], b = d.data[y0 * d.w + x0 + 1], c = d.data[(y0 + 1) * d.w + x0], dd = d.data[(y0 + 1) * d.w + x0 + 1];
  return (a * (1 - tx) + b * tx) * (1 - ty) + (c * (1 - tx) + dd * tx) * ty;
}

// ---------------- 2. budynki LOD2 ----------------
interface Poly { kind: "roof" | "wall"; pts: number[] } // E,N,H trójki
interface Building { id: string; cx: number; cz: number; polys: Poly[]; minH: number }

async function loadBuildings(): Promise<Building[]> {
  const zip = join(CACHE, "lod2_0663.zip");
  await download(LOD2_URL, zip);
  const dir = join(CACHE, "lod2");
  if (!existsSync(join(dir, "Modele_3D"))) {
    mkdirSync(dir, { recursive: true });
    execSync(`tar -xf "${zip}" -C "${dir}"`);
  }
  const files = readdirSync(join(dir, "Modele_3D")).filter((f) => f.endsWith(".gml"));
  const out: Building[] = [];
  for (const f of files) {
    const s = readFileSync(join(dir, "Modele_3D", f), "utf8");
    const reB = /<bldg:Building gml:id="([^"]+)">([\s\S]*?)<\/bldg:Building>/g;
    let m: RegExpExecArray | null;
    while ((m = reB.exec(s))) {
      const body = m[2];
      const polys: Poly[] = [];
      // wielokąt: zewnętrzny pierścień jako <gml:posList> albo seria <gml:pos>
      const reP = /<gml:Polygon gml:id="([^"]+)">([\s\S]*?)<\/gml:Polygon>/g;
      let p: RegExpExecArray | null;
      let sumE = 0, sumN = 0, cnt = 0, minH = Infinity;
      while ((p = reP.exec(body))) {
        const id = p[1];
        const kind = /_RS_/.test(id) ? "roof" : /_WS_/.test(id) ? "wall" : null;
        if (!kind) continue;
        const ext = /<gml:exterior>([\s\S]*?)<\/gml:exterior>/.exec(p[2]);
        if (!ext) continue;
        const nums: string[] = [];
        const reV = /<gml:pos(?:List)?[^>]*>([^<]+)<\/gml:pos(?:List)?>/g;
        let v: RegExpExecArray | null;
        while ((v = reV.exec(ext[1]))) nums.push(v[1].trim());
        const pts = nums.join(" ").split(/\s+/).map(Number);
        if (pts.length < 9) continue;
        polys.push({ kind, pts });
        for (let i = 0; i < pts.length; i += 3) { sumE += pts[i]; sumN += pts[i + 1]; cnt++; minH = Math.min(minH, pts[i + 2]); }
      }
      if (!polys.length) continue;
      const c = fromPL(sumE / cnt, sumN / cnt);
      const w = latLonToWorld(c.lat, c.lon, 0);
      if (Math.abs(w.x) > HALF || Math.abs(w.z) > HALF) continue;
      out.push({ id: m[1], cx: w.x, cz: w.z, polys, minH });
    }
  }
  console.log(`budynki LOD2 w obszarze: ${out.length}`);
  return out;
}

// ---------------- 3. zapis glb ----------------
interface Img { buf: Buffer; mime: string; repeat: boolean }
interface Prim {
  pos: Float32Array; idx: Uint32Array; uv?: Float32Array; col?: Uint8Array; image?: number;
}

function writeGlb(file: string, translation: [number, number, number], prims: Prim[], images: Img[]) {
  const chunks: Buffer[] = [];
  let offset = 0;
  const bufferViews: object[] = [];
  const accessors: object[] = [];
  const add = (data: ArrayBufferView, target?: number) => {
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    const pad = (4 - (b.length % 4)) % 4;
    chunks.push(b, Buffer.alloc(pad));
    bufferViews.push({ buffer: 0, byteOffset: offset, byteLength: b.length, ...(target ? { target } : {}) });
    offset += b.length + pad;
    return bufferViews.length - 1;
  };
  const meshPrims: object[] = [];
  const materials: object[] = [];
  const textures: object[] = [];
  const imgs = images.map((img) => ({ bufferView: add(img.buf), mimeType: img.mime }));
  images.forEach((img, i) => textures.push({ source: i, sampler: img.repeat ? 1 : 0 }));
  for (const p of prims) {
    if (!p.idx.length) continue;
    const n = p.pos.length / 3;
    const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) { const v = p.pos[i * 3 + k]; if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
    const attrs: Record<string, number> = {};
    accessors.push({ bufferView: add(p.pos, 34962), componentType: 5126, count: n, type: "VEC3", min: mn, max: mx });
    attrs.POSITION = accessors.length - 1;
    if (p.uv) {
      accessors.push({ bufferView: add(p.uv, 34962), componentType: 5126, count: n, type: "VEC2" });
      attrs.TEXCOORD_0 = accessors.length - 1;
    }
    if (p.col) {
      accessors.push({ bufferView: add(p.col, 34962), componentType: 5121, normalized: true, count: n, type: "VEC4" });
      attrs.COLOR_0 = accessors.length - 1;
    }
    const small = n < 65536;
    const ind = small ? Uint16Array.from(p.idx) : p.idx;
    accessors.push({ bufferView: add(ind, 34963), componentType: small ? 5123 : 5125, count: p.idx.length, type: "SCALAR" });
    const material = {
      pbrMetallicRoughness: {
        baseColorFactor: [1, 1, 1, 1],
        metallicFactor: 0,
        roughnessFactor: 1,
        ...(p.image !== undefined ? { baseColorTexture: { index: p.image } } : {}),
      },
      doubleSided: true,
      extensions: { KHR_materials_unlit: {} },
    };
    materials.push(material);
    meshPrims.push({ attributes: attrs, indices: accessors.length - 1, material: materials.length - 1, mode: 4 });
  }
  const bin = Buffer.concat(chunks);
  const json = {
    asset: { version: "2.0", generator: "lublin-3d build-map" },
    extensionsUsed: ["KHR_materials_unlit"],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, translation }],
    meshes: [{ primitives: meshPrims }],
    materials,
    textures,
    images: imgs,
    samplers: [
      { magFilter: 9729, minFilter: 9987, wrapS: 33071, wrapT: 33071 },
      { magFilter: 9729, minFilter: 9987, wrapS: 10497, wrapT: 10497 },
    ],
    accessors,
    bufferViews,
    buffers: [{ byteLength: bin.length }],
  };
  let jsonBuf = Buffer.from(JSON.stringify(json));
  jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc((4 - (jsonBuf.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0);
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(12 + 8 + jsonBuf.length + 8 + bin.length, 8);
  const jh = Buffer.alloc(8);
  jh.writeUInt32LE(jsonBuf.length, 0);
  jh.writeUInt32LE(0x4e4f534a, 4);
  const bh = Buffer.alloc(8);
  bh.writeUInt32LE(bin.length, 0);
  bh.writeUInt32LE(0x004e4942, 4);
  writeFileSync(file, Buffer.concat([header, jh, jsonBuf, bh, bin]));
}

// ---------------- 4. kafelki ----------------
const PALETTE = [
  [214, 206, 192], [205, 194, 176], [222, 214, 200], [196, 188, 176], [210, 198, 180],
  [190, 194, 196], [218, 202, 172], [204, 184, 168], [182, 176, 168], [226, 196, 160],
  [200, 170, 150], [176, 186, 178],
];

/** proceduralna tekstura elewacji 128x128 (1 okno x 1 kondygnacja), PNG */
function facadePng(): Buffer {
  const W = 128, H = 128;
  const px = Buffer.alloc(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      let c = [235, 235, 235];
      // delikatna faktura tynku
      const nse = ((x * 73856093) ^ (y * 19349663)) & 15;
      c = c.map((v) => v - nse) as number[];
      const inWin = x >= 30 && x < 98 && y >= 26 && y < 102;
      const frame = x >= 26 && x < 102 && y >= 22 && y < 106 && !inWin;
      if (frame) c = [200, 200, 200];
      if (inWin) {
        const t = (y - 26) / 76;
        c = [Math.round(64 + 40 * (1 - t)), Math.round(80 + 42 * (1 - t)), Math.round(98 + 46 * (1 - t))];
        if (x === 63 || x === 64 || y === 50) c = [190, 190, 190]; // szprosy
      }
      if (y >= 120) c = c.map((v) => v * 0.88) as number[]; // linia stropu
      const k = (y * W + x) * 4;
      px[k] = c[0]; px[k + 1] = c[1]; px[k + 2] = c[2]; px[k + 3] = 255;
    }
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    px.copy(raw, y * (W * 4 + 1) + 1, y * W * 4, (y + 1) * W * 4);
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const v of b) c = crcTable[(c ^ v) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4); ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
const FACADE = facadePng();

function hash(s: string) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

async function main() {
  mkdirSync(join(CACHE, "orto"), { recursive: true });
  if (existsSync(OUT)) rmSync(OUT, { recursive: true });
  mkdirSync(OUT, { recursive: true });

  const dem = await buildDem();
  const buildings = await loadBuildings();
  const byChunk = new Map<string, Building[]>();
  for (const b of buildings) {
    const k = `${Math.floor((b.cx + HALF) / CHUNK)}_${Math.floor((b.cz + HALF) / CHUNK)}`;
    let arr = byChunk.get(k);
    if (!arr) byChunk.set(k, (arr = []));
    arr.push(b);
  }

  const N = (2 * HALF) / CHUNK;
  const tiles: { i: number; j: number }[] = [];
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) tiles.push({ i, j });
  const children: object[] = [];
  const files: { path: string; bytes: number }[] = [];
  let tris = 0;
  let done = 0;

  await pool(tiles, 4, async ({ i, j }) => {
    const x0 = -HALF + i * CHUNK, z0 = -HALF + j * CHUNK, x1 = x0 + CHUNK, z1 = z0 + CHUNK;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    // zasięg ortofotomapy (PL-1992) z zapasem
    let eMin = Infinity, eMax = -Infinity, nMin = Infinity, nMax = -Infinity;
    for (const x of [x0 - MARGIN, x1 + MARGIN])
      for (const z of [z0 - MARGIN, z1 + MARGIN]) {
        const [e, n] = localToPL(x, z);
        eMin = Math.min(eMin, e); eMax = Math.max(eMax, e); nMin = Math.min(nMin, n); nMax = Math.max(nMax, n);
      }
    eMin = Math.floor(eMin); nMin = Math.floor(nMin); eMax = Math.ceil(eMax); nMax = Math.ceil(nMax);
    const ring = Math.max(Math.abs(cx), Math.abs(cz));
    const px = ring < CORE ? ORTHO_CORE_PX : ring < INNER ? ORTHO_INNER_PX : ORTHO_OUTER_PX;
    const wpx = Math.round((px * (eMax - eMin)) / Math.max(eMax - eMin, nMax - nMin));
    const hpx = Math.round((px * (nMax - nMin)) / Math.max(eMax - eMin, nMax - nMin));
    const url = `${WMS}?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=Raster&STYLES=&CRS=EPSG:2180&BBOX=${nMin},${eMin},${nMax},${eMax}&WIDTH=${wpx}&HEIGHT=${hpx}&FORMAT=image/jpeg`;
    const ortho = await download(url, join(CACHE, "orto", `${i}_${j}_${px}.jpg`));
    const uvOf = (e: number, n: number): [number, number] => [
      Math.min(1, Math.max(0, (e - eMin) / (eMax - eMin))),
      Math.min(1, Math.max(0, (nMax - n) / (nMax - nMin))),
    ];

    // --- teren + dachy (tekstura z ortofotomapy, bez oświetlenia) ---
    const tPos: number[] = [], tUv: number[] = [], tIdx: number[] = [];
    for (let gz = 0; gz < GRID; gz++)
      for (let gx = 0; gx < GRID; gx++) {
        const x = x0 + ((x1 - x0) * gx) / (GRID - 1);
        const z = z0 + ((z1 - z0) * gz) / (GRID - 1);
        const ll = worldToLatLon(x, 0, z);
        const [e, n] = toPL(ll.lat, ll.lon);
        const H = demHeight(dem, e, n);
        const w = latLonToWorld(ll.lat, ll.lon, H);
        tPos.push(w.x - cx, w.y, w.z - cz);
        tUv.push(...uvOf(e, n));
      }
    for (let gz = 0; gz < GRID - 1; gz++)
      for (let gx = 0; gx < GRID - 1; gx++) {
        const a = gz * GRID + gx, b = a + 1, c = a + GRID, d = c + 1;
        tIdx.push(a, c, b, b, c, d);
      }

    const wPos: number[] = [], wCol: number[] = [], wUv: number[] = [], wIdx: number[] = [];
    const tri2d = (pts3: THREE.Vector3[]) => {
      // rzut na płaszczyznę wielokąta (normalna Newella) + earcut
      const nrm = new THREE.Vector3();
      for (let k = 0; k < pts3.length; k++) {
        const p = pts3[k], q = pts3[(k + 1) % pts3.length];
        nrm.x += (p.y - q.y) * (p.z + q.z);
        nrm.y += (p.z - q.z) * (p.x + q.x);
        nrm.z += (p.x - q.x) * (p.y + q.y);
      }
      if (nrm.lengthSq() < 1e-9) return { tris: [] as number[][], nrm };
      nrm.normalize();
      const u = Math.abs(nrm.y) < 0.9 ? new THREE.Vector3(0, 1, 0).cross(nrm).normalize() : new THREE.Vector3(1, 0, 0).cross(nrm).normalize();
      const v = nrm.clone().cross(u);
      const flat = pts3.map((p) => new THREE.Vector2(p.dot(u), p.dot(v)));
      return { tris: THREE.ShapeUtils.triangulateShape(flat, []), nrm };
    };
    for (const b of byChunk.get(`${i}_${j}`) ?? []) {
      const base = PALETTE[hash(b.id) % PALETTE.length];
      for (const poly of b.polys) {
        const pts3: THREE.Vector3[] = [];
        const ens: [number, number][] = [];
        const P = poly.pts;
        const last = P.length / 3 - 1;
        const closed = P[0] === P[last * 3] && P[1] === P[last * 3 + 1] && P[2] === P[last * 3 + 2];
        for (let k = 0; k < (closed ? last : last + 1); k++) {
          const e = P[k * 3], n = P[k * 3 + 1], H = P[k * 3 + 2];
          const ll = fromPL(e, n);
          const w = latLonToWorld(ll.lat, ll.lon, H);
          pts3.push(new THREE.Vector3(w.x - cx, w.y, w.z - cz));
          ens.push([e, n]);
        }
        if (pts3.length < 3) continue;
        const { tris: tr, nrm } = tri2d(pts3);
        if (!tr.length) continue;
        if (poly.kind === "roof") {
          const off = tPos.length / 3;
          pts3.forEach((p, k) => {
            tPos.push(p.x, p.y + 0.02, p.z);
            tUv.push(...uvOf(ens[k][0], ens[k][1]));
          });
          for (const t of tr) {
            // dachy: normalna w górę = przeciwnie do ruchu wskazówek patrząc z góry
            const a = pts3[t[0]], bb = pts3[t[1]], c = pts3[t[2]];
            const up = new THREE.Vector3().subVectors(bb, a).cross(new THREE.Vector3().subVectors(c, a)).y > 0;
            if (up) tIdx.push(off + t[0], off + t[1], off + t[2]);
            else tIdx.push(off + t[0], off + t[2], off + t[1]);
          }
        } else {
          const off = wPos.length / 3;
          // ściany: kolor tynku z wypalonym światłem słońca i ciemniejszym parterem
          const outward = nrm.clone();
          const along = new THREE.Vector3(0, 1, 0).cross(outward);
          if (along.lengthSq() < 1e-6) along.set(1, 0, 0);
          along.normalize();
          const shade = 0.62 + 0.38 * Math.max(0, outward.dot(SUN)) + 0.08 * Math.max(0, -outward.dot(SUN));
          pts3.forEach((p) => {
            const ao = 0.72 + 0.28 * Math.min(1, Math.max(0, (p.y - b.minH) / 5));
            const k = shade * ao;
            wPos.push(p.x, p.y, p.z);
            wUv.push(p.dot(along) / 3.4, -(p.y - b.minH) / 3.1);
            wCol.push(Math.min(255, base[0] * k) | 0, Math.min(255, base[1] * k) | 0, Math.min(255, base[2] * k) | 0, 255);
          });
          for (const t of tr) wIdx.push(off + t[0], off + t[1], off + t[2]);
        }
      }
    }
    tris += (tIdx.length + wIdx.length) / 3;
    const name = `t_${i}_${j}.glb`;
    writeGlb(
      join(OUT, name),
      [cx, 0, cz],
      [
        { pos: Float32Array.from(tPos), uv: Float32Array.from(tUv), idx: Uint32Array.from(tIdx), image: 0 },
        { pos: Float32Array.from(wPos), col: Uint8Array.from(wCol), uv: Float32Array.from(wUv), idx: Uint32Array.from(wIdx), image: 1 },
      ],
      [
        { buf: ortho, mime: "image/jpeg", repeat: false },
        { buf: FACADE, mime: "image/png", repeat: true },
      ]
    );
    let minY = Infinity, maxY = -Infinity;
    for (let k = 1; k < tPos.length; k += 3) { minY = Math.min(minY, tPos[k]); maxY = Math.max(maxY, tPos[k]); }
    for (let k = 1; k < wPos.length; k += 3) { minY = Math.min(minY, wPos[k]); maxY = Math.max(maxY, wPos[k]); }
    // box w ramce ENU korzenia: [środek E, N, U, półosie...]
    const hz = (maxY - minY) / 2 + 1;
    children.push({
      boundingVolume: { box: [cx, -cz, (minY + maxY) / 2, CHUNK / 2 + 5, 0, 0, 0, CHUNK / 2 + 5, 0, 0, 0, hz] },
      geometricError: 0,
      content: { uri: name },
    });
    files.push({ path: `/map/${name}`, bytes: statSync(join(OUT, name)).size });
    if (++done % 20 === 0) console.log(`kafelki ${done}/${tiles.length}`);
  });

  // root.transform: ramka ENU w centrum Lublina (kolumny: east, north, up, środek ECEF)
  const o = geodeticToEcef(LUBLIN_ORIGIN.lat, LUBLIN_ORIGIN.lon, 0);
  const b = enuBasis(LUBLIN_ORIGIN.lat, LUBLIN_ORIGIN.lon);
  const transform = [b.east.x, b.east.y, b.east.z, 0, b.north.x, b.north.y, b.north.z, 0, b.up.x, b.up.y, b.up.z, 0, o.x, o.y, o.z, 1];
  const tileset = {
    asset: { version: "1.1", generator: "lublin-3d build-map", tilesetVersion: new Date().toISOString() },
    geometricError: 6000,
    root: {
      transform,
      boundingVolume: { box: [0, 0, 220, HALF + 10, 0, 0, 0, HALF + 10, 0, 0, 0, 200] },
      geometricError: 6000,
      refine: "ADD",
      children,
    },
  };
  writeFileSync(join(OUT, "tileset.json"), JSON.stringify(tileset));
  files.push({ path: "/map/tileset.json", bytes: statSync(join(OUT, "tileset.json")).size });
  const total = files.reduce((s, f) => s + f.bytes, 0);
  const manifest = {
    version: new Date().toISOString(),
    attribution: "Dane: Główny Urząd Geodezji i Kartografii (geoportal.gov.pl) – modele 3D budynków LOD2, ortofotomapa, NMT",
    totalBytes: total,
    files,
  };
  writeFileSync(join(OUT, "manifest.json"), JSON.stringify(manifest));
  console.log(`gotowe: ${files.length} plików, ${(total / 1e6).toFixed(1)} MB, ${(tris / 1e6).toFixed(2)} mln trójkątów`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
