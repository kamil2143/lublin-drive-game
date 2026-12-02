/**
 * Warstwy mapy Lublina (Canvas 2D): drogi z hierarchią, woda, parki, nazwy dzielnic,
 * ikony miejsc z grupowaniem, trasa GPS, pinezka i gracz.
 * Geometria jest budowana raz jako Path2D w metrach świata gry i rysowana jedną transformacją –
 * dzięki temu nawet cała sieć ulic rysuje się w 60 FPS, ostro na ekranach HiDPI.
 */
import type { RoadNetwork } from "@/lib/geo/network";
import { latLonToWorld } from "@/lib/geo/coords";
import { PLAY_AREA } from "@/lib/geo/playArea";

/** paleta mapy: granatowa mapa kartograficzna (nie "nocna szara") – piaskowe arterie, morski GPS */
export const MAP_COLORS = {
  bg: "#081521",
  area: "#0f2336",
  grid: "rgba(120,170,210,0.07)",
  edge: "#f4b860",
  gps: "#2fe0c0",
  pin: "#ff6a4d",
  player: "#f4b860",
};

export interface MapView {
  /** środek widoku (świat, metry) */
  cx: number;
  cz: number;
  /** piksele CSS na metr */
  scale: number;
  /** obrót widoku (rad); 0 = północ w górę */
  rot: number;
  /** wymiary w pikselach CSS + punkt ekranu odpowiadający środkowi */
  w: number;
  h: number;
  ox: number;
  oy: number;
  dpr: number;
}

export interface MapPoi {
  id: string;
  name: string;
  icon: string;
  category: string;
  x: number;
  z: number;
}

export const CATEGORY_COLORS: Record<string, string> = {
  zabytki: "#f4b860",
  galerie: "#ff8a6b",
  sport: "#5fd4a0",
  uczelnie: "#7cc4ff",
  wezly: "#c9a8ff",
};

/** etykiety osiedli spoza oficjalnych dzielnic */
const EXTRA_LABELS: { name: string; lat: number; lon: number }[] = [];

export class MapLayers {
  readonly roads: Path2D[] = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
  readonly water = new Path2D();
  readonly parks = new Path2D();
  readonly forest = new Path2D();
  readonly rivers = new Path2D();
  readonly labels: { name: string; x: number; z: number; area: number }[] = [];
  /** obszar gry */
  readonly area = new Path2D();
  readonly areaCenter: { x: number; z: number };

  constructor(readonly net: RoadNetwork) {
    const { nx, nz } = net;
    for (const w of net.ways) {
      const b = w.cls <= 2 ? 3 : w.cls <= 4 ? 2 : w.cls <= 6 ? 1 : 0;
      const p = this.roads[b];
      w.nodes.forEach((n, i) => (i === 0 ? p.moveTo(nx[n], nz[n]) : p.lineTo(nx[n], nz[n])));
    }
    const poly = (target: Path2D, rings: number[][], minArea = 0) => {
      for (const r of rings) {
        if (r.length < 6) continue;
        if (minArea && Math.abs(ringArea(r)) / 100 < minArea) continue;
        target.moveTo(r[0] / 10, r[1] / 10);
        for (let i = 2; i < r.length; i += 2) target.lineTo(r[i] / 10, r[i + 1] / 10);
        target.closePath();
      }
    };
    poly(this.water, net.areas.water);
    poly(this.parks, net.areas.parks, 1500);
    poly(this.forest, net.areas.forest, 3000);
    for (const r of net.areas.rivers) {
      this.rivers.moveTo(r[0] / 10, r[1] / 10);
      for (let i = 2; i < r.length; i += 2) this.rivers.lineTo(r[i] / 10, r[i + 1] / 10);
    }
    for (const d of net.districts) {
      let best = d.rings[0], ba = 0;
      for (const r of d.rings) {
        const a = Math.abs(ringArea(r));
        if (a > ba) { ba = a; best = r; }
      }
      const c = centroid(best);
      this.labels.push({ name: d.name, x: c.x, z: c.z, area: ba });
    }
    this.area.moveTo(PLAY_AREA[0], PLAY_AREA[1]);
    for (let i = 2; i < PLAY_AREA.length; i += 2) this.area.lineTo(PLAY_AREA[i], PLAY_AREA[i + 1]);
    this.area.closePath();
    this.areaCenter = centroid(PLAY_AREA);
    for (const e of EXTRA_LABELS) {
      const w = latLonToWorld(e.lat, e.lon);
      this.labels.push({ name: e.name, x: w.x, z: w.z, area: 2e6 });
    }
  }

  /** świat -> ekran (piksele CSS) */
  toScreen(v: MapView, x: number, z: number): [number, number] {
    const c = Math.cos(v.rot), s = Math.sin(v.rot);
    const dx = x - v.cx, dz = z - v.cz;
    return [v.ox + v.scale * (c * dx - s * dz), v.oy + v.scale * (s * dx + c * dz)];
  }

  /** ekran -> świat */
  toWorld(v: MapView, sx: number, sy: number): { x: number; z: number } {
    const c = Math.cos(v.rot), s = Math.sin(v.rot);
    const ux = (sx - v.ox) / v.scale, uy = (sy - v.oy) / v.scale;
    return { x: v.cx + c * ux + s * uy, z: v.cz - s * ux + c * uy };
  }

  private worldTransform(g: CanvasRenderingContext2D, v: MapView) {
    const c = Math.cos(v.rot) * v.scale, s = Math.sin(v.rot) * v.scale;
    const d = v.dpr;
    g.setTransform(c * d, s * d, -s * d, c * d, (v.ox - (c * v.cx - s * v.cz)) * d, (v.oy - (s * v.cx + c * v.cz)) * d);
  }

  /** tło, tereny, drogi */
  drawBase(g: CanvasRenderingContext2D, v: MapView, opts: { bg?: string; detail?: number } = {}) {
    const px = 1 / v.scale; // 1 piksel CSS w metrach
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    g.fillStyle = opts.bg ?? MAP_COLORS.bg;
    g.fillRect(0, 0, v.w, v.h);
    this.worldTransform(g, v);
    // obszar gry jaśniejszy + delikatna siatka co 250 m (styl mapy kartograficznej)
    g.fillStyle = MAP_COLORS.area;
    g.fill(this.area);
    g.save();
    g.clip(this.area);
    if (v.scale > 0.08) {
      const c = this.areaCenter, R = 2600, step = 250;
      g.strokeStyle = MAP_COLORS.grid;
      g.lineWidth = px;
      g.beginPath();
      for (let k = -R; k <= R; k += step) {
        const gx = Math.round((c.x + k) / step) * step, gz = Math.round((c.z + k) / step) * step;
        g.moveTo(gx, c.z - R); g.lineTo(gx, c.z + R);
        g.moveTo(c.x - R, gz); g.lineTo(c.x + R, gz);
      }
      g.stroke();
    }
    g.restore();
    g.fillStyle = "rgba(46,110,92,0.42)";
    g.fill(this.forest, "evenodd");
    g.fillStyle = "rgba(56,132,104,0.45)";
    g.fill(this.parks, "evenodd");
    g.fillStyle = "#16466e";
    g.fill(this.water, "evenodd");
    g.strokeStyle = "#2a6aa0";
    g.lineWidth = Math.max(10, 3 * px);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.stroke(this.rivers);

    // drogi: od najmniejszych; główne arterie z ciemnym obrysem
    const z = v.scale;
    const show0 = z > 0.35;
    const styles: [number, string, number][] = [
      [0, "#22405c", Math.max(1.0 * px, 4)],
      [1, "#3b6488", Math.max(1.3 * px, 6)],
      [2, "#9cc0dc", Math.max(1.9 * px, 9)],
      [3, "#efd39a", Math.max(2.8 * px, 13)],
    ];
    // obrysy głównych dróg
    g.strokeStyle = "#050d16";
    g.lineWidth = styles[3][2] + 2.6 * px;
    g.stroke(this.roads[3]);
    g.lineWidth = styles[2][2] + 1.8 * px;
    g.stroke(this.roads[2]);
    for (const [b, col, wdt] of styles) {
      if (b === 0 && !show0) continue;
      g.strokeStyle = col;
      g.lineWidth = wdt;
      g.stroke(this.roads[b]);
    }
    // poza obszarem gry: przyciemnienie + granica (przerywana, bursztynowa)
    g.save();
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    const outside = new Path2D();
    outside.rect(-10, -10, v.w + 20, v.h + 20);
    const m = new DOMMatrix();
    const c = Math.cos(v.rot) * v.scale, s = Math.sin(v.rot) * v.scale;
    m.a = c; m.b = s; m.c = -s; m.d = c;
    m.e = v.ox - (c * v.cx - s * v.cz);
    m.f = v.oy - (s * v.cx + c * v.cz);
    outside.addPath(this.area, m);
    g.fillStyle = "rgba(3,8,14,0.62)";
    g.fill(outside, "evenodd");
    g.restore();
    this.worldTransform(g, v);
    g.strokeStyle = "rgba(244,184,96,0.22)";
    g.lineWidth = 9 * px;
    g.stroke(this.area);
    g.strokeStyle = MAP_COLORS.edge;
    g.lineWidth = 2 * px;
    g.setLineDash([10 * px, 7 * px]);
    g.stroke(this.area);
    g.setLineDash([]);
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
  }

  /** linia trasy GPS (morski turkus) */
  drawRoute(g: CanvasRenderingContext2D, v: MapView, route: Float64Array | null, width = 1) {
    if (!route || route.length < 4) return;
    const p = new Path2D();
    for (let i = 0; i < route.length; i += 2) {
      const [x, y] = this.toScreen(v, route[i], route[i + 1]);
      if (i === 0) p.moveTo(x, y);
      else p.lineTo(x, y);
    }
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    g.lineCap = "round";
    g.lineJoin = "round";
    g.strokeStyle = "rgba(3,10,16,0.85)";
    g.lineWidth = 8.5 * width;
    g.stroke(p);
    g.strokeStyle = MAP_COLORS.gps;
    g.lineWidth = 5.5 * width;
    g.stroke(p);
  }

  /** nazwy dzielnic (rozmiar zależny od powierzchni i przybliżenia) */
  drawLabels(g: CanvasRenderingContext2D, v: MapView) {
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    g.textAlign = "center";
    g.textBaseline = "middle";
    for (const l of this.labels) {
      const [x, y] = this.toScreen(v, l.x, l.z);
      if (x < -100 || y < -40 || x > v.w + 100 || y > v.h + 40) continue;
      const size = Math.min(22, Math.max(10, Math.sqrt(l.area) * v.scale * 0.06));
      if (size < 10.5 && v.scale < 0.12) continue;
      g.font = `800 ${size}px ui-sans-serif, system-ui`;
      g.lineWidth = 3;
      g.strokeStyle = "rgba(4,12,20,0.85)";
      g.fillStyle = "rgba(170,205,232,0.5)";
      const t = l.name.toUpperCase();
      g.strokeText(t, x, y);
      g.fillText(t, x, y);
    }
  }

  /**
   * Ikony miejsc z grupowaniem w siatce ekranu (czytelne przy oddaleniu).
   * Zwraca listę narysowanych elementów (do trafiania kursorem).
   */
  drawPois(g: CanvasRenderingContext2D, v: MapView, pois: MapPoi[], selected: string | null, hover: string | null) {
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    const cell = v.scale < 0.18 ? 46 : v.scale < 0.4 ? 30 : 0;
    const groups = new Map<string, { x: number; y: number; items: MapPoi[] }>();
    const out: { id: string; x: number; y: number; r: number; items: MapPoi[] }[] = [];
    for (const p of pois) {
      const [x, y] = this.toScreen(v, p.x, p.z);
      if (x < -30 || y < -30 || x > v.w + 30 || y > v.h + 30) continue;
      const key = cell && p.id !== selected ? `${Math.floor(x / cell)},${Math.floor(y / cell)}` : p.id;
      const gr = groups.get(key);
      if (gr) {
        gr.items.push(p);
        gr.x = (gr.x * (gr.items.length - 1) + x) / gr.items.length;
        gr.y = (gr.y * (gr.items.length - 1) + y) / gr.items.length;
      } else groups.set(key, { x, y, items: [p] });
    }
    for (const gr of groups.values()) {
      if (gr.items.length > 1) {
        const r = 13;
        g.beginPath();
        roundRect(g, gr.x - r, gr.y - r, r * 2, r * 2, 5);
        g.fillStyle = "rgba(8,20,32,0.94)";
        g.fill();
        g.lineWidth = 2;
        g.strokeStyle = MAP_COLORS.edge;
        g.stroke();
        g.fillStyle = MAP_COLORS.edge;
        g.font = "800 11px ui-sans-serif, system-ui";
        g.textAlign = "center";
        g.textBaseline = "middle";
        g.fillText(String(gr.items.length), gr.x, gr.y + 0.5);
        out.push({ id: "group:" + gr.items.map((i) => i.id).join(","), x: gr.x, y: gr.y, r, items: gr.items });
        continue;
      }
      const p = gr.items[0];
      const active = p.id === selected || p.id === hover;
      const r = active ? 15 : 12;
      const col = CATEGORY_COLORS[p.category] ?? "#fff";
      g.beginPath();
      roundRect(g, gr.x - r, gr.y - r, r * 2, r * 2, 5);
      g.fillStyle = "rgba(8,20,32,0.94)";
      g.shadowColor = col;
      g.shadowBlur = active ? 14 : 6;
      g.fill();
      g.shadowBlur = 0;
      g.lineWidth = active ? 2.5 : 1.8;
      g.strokeStyle = col;
      g.stroke();
      g.font = `${active ? 15 : 12}px "Segoe UI Emoji","Apple Color Emoji",sans-serif`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(p.icon, gr.x, gr.y + 1);
      if (active || v.scale > 0.9) {
        g.font = "700 11px ui-sans-serif, system-ui";
        g.lineWidth = 3;
        g.strokeStyle = "rgba(5,7,11,0.9)";
        g.fillStyle = "#fff";
        g.strokeText(p.name, gr.x, gr.y - r - 9);
        g.fillText(p.name, gr.x, gr.y - r - 9);
      }
      out.push({ id: p.id, x: gr.x, y: gr.y, r, items: [p] });
    }
    return out;
  }

  /** pinezka GPS */
  drawPin(g: CanvasRenderingContext2D, v: MapView, x: number, z: number, clampToEdge = false) {
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    let [sx, sy] = this.toScreen(v, x, z);
    const m = 14;
    if (clampToEdge && (sx < m || sy < m || sx > v.w - m || sy > v.h - m)) {
      const dx = sx - v.ox, dy = sy - v.oy;
      const k = Math.min(Math.abs((v.w / 2 - m) / (dx || 1e-6)), Math.abs((dy < 0 ? v.oy - m : v.h - v.oy - m) / (dy || 1e-6)));
      sx = v.ox + dx * k;
      sy = v.oy + dy * k;
    }
    g.save();
    g.translate(sx, sy);
    g.shadowColor = "rgba(0,0,0,0.6)";
    g.shadowBlur = 4;
    g.beginPath();
    g.moveTo(0, 0);
    g.bezierCurveTo(-9, -12, -9, -22, 0, -24);
    g.bezierCurveTo(9, -22, 9, -12, 0, 0);
    g.fillStyle = MAP_COLORS.pin;
    g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 2;
    g.strokeStyle = "#fff";
    g.stroke();
    g.beginPath();
    g.arc(0, -16, 3.5, 0, Math.PI * 2);
    g.fillStyle = "#fff";
    g.fill();
    g.restore();
  }

  /** gracz: pulsująca strzałka */
  drawPlayer(g: CanvasRenderingContext2D, v: MapView, x: number, z: number, heading: number, size = 1) {
    g.setTransform(v.dpr, 0, 0, v.dpr, 0, 0);
    const [sx, sy] = this.toScreen(v, x, z);
    const t = performance.now() / 1000;
    const pulse = (t % 1.4) / 1.4;
    g.beginPath();
    g.arc(sx, sy, 8 + pulse * 22 * size, 0, Math.PI * 2);
    g.fillStyle = `rgba(244,184,96,${0.3 * (1 - pulse)})`;
    g.fill();
    g.save();
    g.translate(sx, sy);
    g.rotate(heading + v.rot);
    g.scale(size, size);
    g.beginPath();
    g.moveTo(0, -12);
    g.lineTo(8.5, 9);
    g.lineTo(0, 4.5);
    g.lineTo(-8.5, 9);
    g.closePath();
    g.fillStyle = MAP_COLORS.player;
    g.shadowColor = "rgba(0,0,0,0.6)";
    g.shadowBlur = 4;
    g.fill();
    g.shadowBlur = 0;
    g.lineWidth = 2;
    g.strokeStyle = "#0a0c10";
    g.stroke();
    g.restore();
  }
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

function ringArea(r: ArrayLike<number>) {
  let a = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) a += r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
  return a / 2;
}

function centroid(r: ArrayLike<number>) {
  let a = 0, cx = 0, cz = 0;
  const n = r.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const f = r[j * 2] * r[i * 2 + 1] - r[i * 2] * r[j * 2 + 1];
    a += f;
    cx += (r[j * 2] + r[i * 2]) * f;
    cz += (r[j * 2 + 1] + r[i * 2 + 1]) * f;
  }
  a /= 2;
  if (Math.abs(a) < 1e-6) return { x: r[0], z: r[1] };
  return { x: cx / (6 * a), z: cz / (6 * a) };
}

let cachedLayers: MapLayers | null = null;
export function getMapLayers(net: RoadNetwork) {
  if (!cachedLayers || cachedLayers.net !== net) cachedLayers = new MapLayers(net);
  return cachedLayers;
}
