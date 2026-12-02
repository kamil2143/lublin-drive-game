/**
 * npm run fetch:lublin-roads
 *
 * Pobiera z Overpass API (OpenStreetMap) dane Lublina i zapisuje je w kompaktowym formacie:
 *   public/data/lublin-network.json   – sieć dróg (graf), dzielnice, osiedla, POI, woda, parki
 *
 * Współrzędne zapisywane są w decymetrach (int) w lokalnym układzie gry (x=wschód, z=południe)
 * względem centrum Lublina (51.2476, 22.5605).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { latLonToWorld, worldToLatLon, LUBLIN_ORIGIN } from "../src/lib/geo/coords";
import { RoadNetwork, type NetworkJson } from "../src/lib/geo/network";
import { POI_DEFS } from "./poi-defs";
import { insidePlayArea, PLAY_AREA_LATLON } from "../src/lib/geo/playArea";

const ENDPOINTS = [
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];
const CACHE_DIR = join(process.cwd(), ".cache", "overpass");

// (S, W, N, E)
// szeroko: od Zalewu Zemborzyckiego (S) po Felicity / Witosa (E)
const ROAD_BBOX = "51.178,22.455,51.295,22.700";

// prostokąt wokół obszaru gry z zapasem ~800 m (tereny na mapie)
const AREA_S = Math.min(...PLAY_AREA_LATLON.map((p) => p[0])) - 0.007;
const AREA_N = Math.max(...PLAY_AREA_LATLON.map((p) => p[0])) + 0.007;
const AREA_W = Math.min(...PLAY_AREA_LATLON.map((p) => p[1])) - 0.011;
const AREA_E = Math.max(...PLAY_AREA_LATLON.map((p) => p[1])) + 0.011;

const OUT_DIR = join(process.cwd(), "public", "data");

type OsmNode = { type: "node"; id: number; lat: number; lon: number; tags?: Record<string, string> };
type OsmWay = {
  type: "way";
  id: number;
  nodes?: number[];
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  center?: { lat: number; lon: number };
};
type OsmRel = {
  type: "relation";
  id: number;
  tags?: Record<string, string>;
  members?: { type: string; ref: number; role: string; geometry?: { lat: number; lon: number }[] }[];
  center?: { lat: number; lon: number };
};
type OsmEl = OsmNode | OsmWay | OsmRel;

/** Overpass z ponownymi próbami; gdy wszystkie serwery leżą – starszy cache (fallbacks). */
async function overpass(query: string, label: string, fallbacks: string[] = []): Promise<OsmEl[]> {
  mkdirSync(CACHE_DIR, { recursive: true });
  const cacheFile = join(CACHE_DIR, label + ".json");
  if (existsSync(cacheFile) && !process.argv.includes("--fresh")) {
    console.log(`[${label}] z cache (.cache/overpass, --fresh aby pobrać ponownie)`);
    return JSON.parse(readFileSync(cacheFile, "utf8")).elements;
  }
  let lastErr: unknown;
  for (let round = 0; round < 2; round++) {
  if (round > 0) await new Promise((r) => setTimeout(r, 15_000));
  for (const url of ENDPOINTS) {
    try {
      console.log(`[${label}] -> ${url}`);
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 240_000);
      const res = await fetch(url, {
        method: "POST",
        body: "data=" + encodeURIComponent(query),
        headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "lublin-3d-drive/1.0" },
        signal: ctrl.signal,
      });
      clearTimeout(t);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as { elements: OsmEl[] };
      console.log(`[${label}] OK: ${json.elements.length} elementów`);
      writeFileSync(cacheFile, JSON.stringify(json));
      return json.elements;
    } catch (e) {
      console.warn(`[${label}] błąd ${url}:`, (e as Error).message);
      lastErr = e;
    }
  }
  }
  for (const fb of fallbacks) {
    const file = join(CACHE_DIR, fb + ".json");
    if (existsSync(file)) {
      console.warn(`[${label}] serwery niedostępne – używam starszego cache ${fb} (mniejszy obszar)`);
      return JSON.parse(readFileSync(file, "utf8")).elements;
    }
  }
  throw lastErr;
}

const dm = (v: number) => Math.round(v * 10);
function proj(lat: number, lon: number): [number, number] {
  const w = latLonToWorld(lat, lon, 0);
  return [dm(w.x), dm(w.z)];
}

// Douglas-Peucker na płaskich tablicach [x,z,x,z...]
function simplify(pts: [number, number][], tol: number): [number, number][] {
  if (pts.length < 4) return pts;
  const first = pts[0], last = pts[pts.length - 1];
  if (first[0] === last[0] && first[1] === last[1]) {
    // zamknięty pierścień: upraszczaj otwartą polilinię i domknij ponownie
    const open = simplify(pts.slice(0, -1), tol);
    return open.length >= 3 ? [...open, first] : pts;
  }
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, az] = pts[a], [bx, bz] = pts[b];
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz) || 1;
    let best = -1, bi = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((pts[i][0] - ax) * dz - (pts[i][1] - az) * dx) / len;
      if (d > best) { best = d; bi = i; }
    }
    if (best > tol && bi > 0) {
      keep[bi] = 1;
      stack.push([a, bi], [bi, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

/** Składa pierścienie z luźnych odcinków (członków "outer" relacji). */
function assembleRings(segments: [number, number][][]): [number, number][][] {
  const segs = segments.filter((s) => s.length >= 2).map((s) => [...s]);
  const rings: [number, number][][] = [];
  const eq = (a: [number, number], b: [number, number]) => Math.abs(a[0] - b[0]) < 2 && Math.abs(a[1] - b[1]) < 2;
  while (segs.length) {
    let ring = segs.shift()!;
    let changed = true;
    while (!eq(ring[0], ring[ring.length - 1]) && changed) {
      changed = false;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const end = ring[ring.length - 1];
        if (eq(end, s[0])) ring = ring.concat(s.slice(1));
        else if (eq(end, s[s.length - 1])) ring = ring.concat(s.slice(0, -1).reverse());
        else if (eq(ring[0], s[s.length - 1])) ring = s.slice(0, -1).concat(ring);
        else if (eq(ring[0], s[0])) ring = s.slice(1).reverse().concat(ring);
        else continue;
        segs.splice(i, 1);
        changed = true;
        break;
      }
    }
    if (ring.length >= 4) rings.push(ring);
  }
  return rings;
}

const flat = (pts: [number, number][]) => pts.flat();

const CLASSES = [
  "motorway", "trunk", "primary", "secondary", "tertiary",
  "unclassified", "residential", "living_street",
] as const;

async function main() {
  mkdirSync(OUT_DIR, { recursive: true });

  // ---------------- DROGI ----------------
  const roadQ = `[out:json][timeout:200];
way["highway"~"^(${CLASSES.join("|")}|motorway_link|trunk_link|primary_link|secondary_link|tertiary_link)$"](${ROAD_BBOX});
out body; >; out skel qt;`;
  const roadEls = await overpass(roadQ, "drogi-v2", ["drogi"]);

  const nodeMap = new Map<number, OsmNode>();
  for (const el of roadEls) if (el.type === "node") nodeMap.set(el.id, el);

  const isInCache = new Map<number, boolean>();
  const isIn = (id: number) => {
    let v = isInCache.get(id);
    if (v === undefined) {
      const n = nodeMap.get(id)!;
      const w = latLonToWorld(n.lat, n.lon, 0);
      v = insidePlayArea(w.x, w.z);
      isInCache.set(id, v);
    }
    return v;
  };

  const nodeIndex = new Map<number, number>();
  const nodes: number[] = [];
  const names: string[] = [];
  const nameIdx = new Map<string, number>();
  const ways: number[][] = [];

  const getNode = (id: number) => {
    let i = nodeIndex.get(id);
    if (i === undefined) {
      const n = nodeMap.get(id)!;
      const [x, z] = proj(n.lat, n.lon);
      i = nodes.length / 2;
      nodes.push(x, z);
      nodeIndex.set(id, i);
    }
    return i;
  };

  for (const el of roadEls) {
    if (el.type !== "way" || !el.nodes) continue;
    const t = el.tags ?? {};
    const hw = (t.highway ?? "").replace("_link", "");
    let cls = CLASSES.indexOf(hw as (typeof CLASSES)[number]);
    if (cls < 0) continue;
    if (t.area === "yes") continue;
    const name = t.name ?? t.ref ?? "";
    let ni = -1;
    if (name) {
      if (!nameIdx.has(name)) { nameIdx.set(name, names.length); names.push(name); }
      ni = nameIdx.get(name)!;
    }
    let oneway = 0;
    if (t.oneway === "yes" || t.junction === "roundabout" || hw === "motorway") oneway = 1;
    if (t.oneway === "-1") oneway = -1;
    const lanes = Math.min(6, parseInt(t.lanes ?? "0", 10) || 0);
    const ids = el.nodes.filter((id) => nodeMap.has(id));
    if (ids.length < 2) continue;
    if (el.tags?.highway?.endsWith("_link")) cls = Math.max(cls, 4);
    // przycięcie do obszaru gry: fragmenty w środku + po jednym węźle za granicą (droga dochodzi do krawędzi)
    const inside = ids.map(isIn);
    let run: number[] = [];
    const flush = () => {
      if (run.length >= 2) ways.push([ni, cls, oneway, lanes, ...run.map(getNode)]);
      run = [];
    };
    for (let i = 0; i < ids.length; i++) {
      const keep = inside[i] || (i > 0 && inside[i - 1]) || (i < ids.length - 1 && inside[i + 1]);
      if (keep) run.push(ids[i]);
      else flush();
      if (keep && !inside[i] && run.length > 1 && !(i < ids.length - 1 && inside[i + 1])) flush(); // wyjście poza obszar kończy fragment
    }
    flush();
  }
  // tylko nazwy ulic, które zostały po przycięciu
  {
    const remap = new Map<number, number>();
    const used: string[] = [];
    for (const w of ways) {
      if (w[0] < 0) continue;
      let k = remap.get(w[0]);
      if (k === undefined) { k = used.length; used.push(names[w[0]]); remap.set(w[0], k); }
      w[0] = k;
    }
    names.length = 0;
    names.push(...used);
  }
  console.log(`drogi: ${ways.length} odcinków, ${nodes.length / 2} węzłów, ${names.length} nazw`);

  // ---------------- DZIELNICE ----------------
  const distQ = `[out:json][timeout:180];
area["name"="Lublin"]["boundary"="administrative"]["admin_level"="8"]->.a;
(rel(area.a)["boundary"="administrative"]["admin_level"~"^(9|10)$"];);
out geom;
(node(area.a)["place"~"^(suburb|quarter|neighbourhood)$"];);
out;`;
  let districts: { name: string; level: number; rings: number[][] }[] = [];
  let places: { name: string; type: string; x: number; z: number }[] = [];
  try {
    const distEls = await overpass(distQ, "dzielnice");
    for (const el of distEls) {
      if (el.type === "relation" && el.members) {
        const segs = el.members
          .filter((m) => m.type === "way" && m.role !== "inner" && m.geometry)
          .map((m) => m.geometry!.map((g) => proj(g.lat, g.lon)));
        const rings = assembleRings(segs).map((r) => flat(simplify(r, 40)));
        if (rings.length && el.tags?.name)
          districts.push({ name: el.tags.name, level: parseInt(el.tags.admin_level ?? "9", 10), rings });
      } else if (el.type === "node" && el.tags?.name) {
        const [x, z] = proj(el.lat, el.lon);
        places.push({ name: el.tags.name, type: el.tags.place ?? "", x, z });
      }
    }
  } catch (e) {
    console.warn("Nie udało się pobrać dzielnic:", (e as Error).message);
  }
  districts = districts.sort((a, b) => b.level - a.level);
  places = places.filter((p) => Math.abs(p.x) < 200000 && Math.abs(p.z) < 200000);
  console.log(`dzielnice: ${districts.length}, osiedla/miejsca: ${places.length}`);

  // ---------------- POI + WODA + PARKI ----------------
  const areaQ = `[out:json][timeout:180];
(
  way["leisure"~"^(park|garden)$"](${ROAD_BBOX});
  way["landuse"~"^(forest|grass|recreation_ground|meadow|cemetery)$"](${ROAD_BBOX});
  way["natural"~"^(water|wood)$"](${ROAD_BBOX});
  way["waterway"~"^(river|canal)$"](${ROAD_BBOX});
);
out geom;`;
  const poiNames = POI_DEFS.filter((d) => d.osm).map((d) => "(" + d.osm!.source + ")").join("|");
  const poiQ = `[out:json][timeout:120];
nwr["name"~"${poiNames}",i](${ROAD_BBOX});
out center tags;`;
  const water: number[][] = [];
  const parks: number[][] = [];
  const forest: number[][] = [];
  const rivers: number[][] = [];
  const poiHits = new Map<string, { lat: number; lon: number; score: number }>();
  try {
    const els = await overpass(areaQ, "tereny-v2", ["tereny"]);
    try {
      for (const el of await overpass(poiQ, "miejsca-v4", ["miejsca-v3", "miejsca-v2", "miejsca"])) {
        const t = el.tags ?? {};
        const c = el.type === "node" ? { lat: el.lat, lon: el.lon } : el.center;
        if (!t.name || !c) continue;
        // pomiń przystanki, rowery miejskie itp. – chcemy sam obiekt
        if (t.public_transport || t.highway === "bus_stop" || t.amenity === "bicycle_rental" || t.amenity === "parking_entrance") continue;
        for (const def of POI_DEFS) {
          if (!def.osm || !def.osm.test(t.name)) continue;
          // obszary (budynek, stadion, park) wygrywają z punktami
          const d = Math.hypot(c.lat - def.lat, (c.lon - def.lon) * 0.63) + (el.type === "node" ? 0.0015 : 0);
          const prev = poiHits.get(def.id);
          if (d < 0.012 && (!prev || d < prev.score)) poiHits.set(def.id, { ...c, score: d });
        }
      }
    } catch (e) {
      console.warn("Nie udało się pobrać miejsc:", (e as Error).message);
    }
    for (const el of els) {
      const t = el.tags ?? {};
      if (el.type === "way" && el.geometry && el.geometry.length >= 2) {
        if (!el.geometry.some((g) => g.lat > AREA_S && g.lat < AREA_N && g.lon > AREA_W && g.lon < AREA_E)) continue;
        const pts = el.geometry.map((g) => proj(g.lat, g.lon));
        if (t.waterway) rivers.push(flat(simplify(pts, 15)));
        else if (t.natural === "water") water.push(flat(simplify(pts, 10)));
        else if (t.landuse === "forest" || t.natural === "wood") forest.push(flat(simplify(pts, 15)));
        else parks.push(flat(simplify(pts, 10)));
      }
    }
  } catch (e) {
    console.warn("Nie udało się pobrać terenów/POI:", (e as Error).message);
  }
  const poiRaw = POI_DEFS.map((d) => {
    const hit = poiHits.get(d.id);
    return { def: d, lat: hit?.lat ?? d.lat, lon: hit?.lon ?? d.lon, osm: !!hit };
  });
  console.log(`miejsca z OSM: ${poiRaw.filter((p) => p.osm).length}/${poiRaw.length}, parki ${parks.length}, woda ${water.length}, rzeki ${rivers.length}`);
  const network = {
    version: 1,
    generated: new Date().toISOString(),
    attribution: "© OpenStreetMap contributors (ODbL)",
    origin: LUBLIN_ORIGIN,
    unit: "dm",
    classes: CLASSES,
    names,
    nodes,
    ways,
    districts,
    places,
    pois: [] as { id: string; name: string; x: number; z: number }[],
    areas: { water, parks, forest, rivers },
  };
  // ---- miejsca: przyciągnięcie do jezdni, kierunek auta, dzielnica ----
  const net = new RoadNetwork(network as unknown as NetworkJson);
  const placed = poiRaw.map((p) => snapPoi(net, p.def, p.lat, p.lon, p.osm));
  network.pois = placed.map((p) => ({ id: p.id, name: p.name, x: dm(p.x), z: dm(p.z) }));
  writePoiModule(placed);
  writeFileSync(join(OUT_DIR, "lublin-network.json"), JSON.stringify(network));
  console.log("zapisano public/data/lublin-network.json");
}

type Placed = ReturnType<typeof snapPoi>;

/** Przyciąga obiekt do jezdni przed nim: prawy pas, auto skierowane tak, by obiekt był po prawej. */
function snapPoi(net: RoadNetwork, def: (typeof POI_DEFS)[number], lat: number, lon: number, fromOsm: boolean) {
  const P = latLonToWorld(lat, lon, 0);
  let px = P.x, pz = P.z;
  const onMain = (s: number) => net.component[net.segA[s]] === net.mainComponent;
  if (def.junction) {
    const [ra, rb] = def.junction;
    const a = new Set<number>();
    for (const w of net.ways) if (ra.test(w.name)) w.nodes.forEach((n) => a.add(n));
    let best = -1, bd = Infinity;
    for (const w of net.ways)
      if (rb.test(w.name))
        for (const n of w.nodes)
          if (a.has(n)) {
            const d = Math.hypot(net.nx[n] - P.x, net.nz[n] - P.z);
            if (d < bd) { bd = d; best = n; }
          }
    if (best >= 0) { px = net.nx[best]; pz = net.nz[best]; }
  }
  const carRoad = (w: { cls: number }) => w.cls <= 6;
  let hit: ReturnType<RoadNetwork["nearestSegment"]> = null;
  if (def.street) {
    // wskazana ulica: najbliższy jej węzeł w całym grafie (do 3 km), potem odcinek przy nim
    let best = -1, bd = Infinity;
    for (const w of net.ways) {
      if (!carRoad(w) || !def.street.test(w.name)) continue;
      for (const n of w.nodes) {
        if (net.component[n] !== net.mainComponent) continue;
        const d = Math.hypot(net.nx[n] - px, net.nz[n] - pz);
        if (d < bd) { bd = d; best = n; }
      }
    }
    if (best >= 0 && bd < 3000) {
      const qx = bd > 80 ? net.nx[best] : px, qz = bd > 80 ? net.nz[best] : pz;
      hit = net.nearestSegment(qx, qz, 120, 0, 0, (w) => carRoad(w) && def.street!.test(w.name));
    }
  }
  if (hit && !onMain(hit.seg)) hit = null;
  if (!hit) hit = net.nearestSegment(px, pz, 400, 0, 0, (w) => carRoad(w) && !!w.name);
  if (hit && !onMain(hit.seg)) hit = null;
  let x = px, z = pz, dx = 0, dz = -1, street = "";
  if (hit) {
    x = hit.px; z = hit.pz; dx = hit.dx; dz = hit.dz; street = hit.way.name;
    if (hit.way.oneway === -1) { dx = -dx; dz = -dz; }
    else if (!hit.way.oneway) {
      // obiekt po prawej stronie auta, auto na prawym pasie
      if ((P.x - x) * -dz + (P.z - z) * dx < 0) { dx = -dx; dz = -dz; }
      x += -dz * 2;
      z += dx * 2;
    }
  }
  const ll = worldToLatLon(x, 0, z);
  const heading = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;
  return {
    id: def.id, name: def.name, category: def.category, icon: def.icon, address: def.address, description: def.description,
    lat: +ll.lat.toFixed(7), lon: +ll.lon.toFixed(7), heading: +heading.toFixed(1),
    placeLat: +lat.toFixed(7), placeLon: +lon.toFixed(7), district: net.districtAt(x, z), street, fromOsm,
    x, z,
  };
}

function writePoiModule(list: Placed[]) {
  const rows = list
    .map(({ x, z, ...p }) => {
      void x;
      void z;
      return "  " + JSON.stringify(p) + ",";
    })
    .join("\n");
  const src = [
    "/**",
    " * Miejsca w Lublinie – WYGENEROWANE przez `npm run fetch:lublin-roads` (scripts/fetch-lublin.ts + scripts/poi-defs.ts).",
    " * lat/lon = punkt na jezdni przed obiektem (prawy pas), heading = kierunek auta (0 = północ, zgodnie z zegarem),",
    " * placeLat/placeLon = sam obiekt z OpenStreetMap (fromOsm = false -> pozycja przybliżona).",
    " * Dane: © OpenStreetMap contributors (ODbL).",
    " */",
    'export type PoiCategory = "zabytki" | "galerie" | "sport" | "uczelnie" | "wezly";',
    "",
    "export interface LublinPoi {",
    "  id: string;",
    "  name: string;",
    "  category: PoiCategory;",
    "  icon: string;",
    "  address: string;",
    "  description: string;",
    "  lat: number;",
    "  lon: number;",
    "  heading: number;",
    "  placeLat: number;",
    "  placeLon: number;",
    "  district: string;",
    "  street: string;",
    "  fromOsm: boolean;",
    "}",
    "",
    'export const POI_CATEGORIES: { id: PoiCategory | "all"; label: string }[] = [',
    '  { id: "all", label: "Wszystkie" },',
    '  { id: "galerie", label: "Galerie" },',
    '  { id: "zabytki", label: "Zabytki" },',
    '  { id: "sport", label: "Sport" },',
    '  { id: "uczelnie", label: "Uczelnie" },',
    '  { id: "wezly", label: "Węzły" },',
    "];",
    "",
    "export const LUBLIN_POIS: LublinPoi[] = [",
    rows,
    "];",
    "",
  ].join("\n");
  mkdirSync(join(process.cwd(), "src", "data"), { recursive: true });
  writeFileSync(join(process.cwd(), "src", "data", "lublin-pois.ts"), src);
  console.log(`zapisano src/data/lublin-pois.ts (${list.length} miejsc, z OSM: ${list.filter((p) => p.fromOsm).length})`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
