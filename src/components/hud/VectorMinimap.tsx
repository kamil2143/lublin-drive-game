"use client";
import { useEffect, useRef } from "react";
import { Navigation2 } from "lucide-react";
import type { Game } from "@/components/game/Game";
import { getMapLayers, type MapPoi, type MapView } from "@/lib/map/MapLayers";
import { LUBLIN_POIS } from "@/data/lublin-pois";
import { latLonToWorld } from "@/lib/geo/coords";
import { useHud } from "@/lib/game/store";

let POIS: MapPoi[] | null = null;
/** miejsca w układzie świata (ikony na mapach) */
export function mapPois(): MapPoi[] {
  if (!POIS)
    POIS = LUBLIN_POIS.map((p) => {
      const w = latLonToWorld(p.placeLat, p.placeLon, 0);
      return { id: p.id, name: p.name, icon: p.icon, category: p.category, x: w.x, z: w.z };
    });
  return POIS;
}

/** Kompaktowa minimapa (kierunek jazdy w górę), zoom zależny od prędkości; klik otwiera pełną mapę. */
export function VectorMinimap({ game }: { game: Game | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !game) return;
    let raf = 0;
    let zoom = 0.9;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const net = game.network;
      const car = game.car;
      if (!net || !car) return;
      const layers = getMapLayers(net);
      const W = c.clientWidth, H = c.clientHeight;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (c.width !== Math.round(W * dpr)) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      const g = c.getContext("2d")!;
      // im szybciej, tym szerszy widok trasy
      const target = 1.25 - Math.min(0.85, car.telemetry.speedKmh / 170);
      zoom += (target - zoom) * 0.04;
      const v: MapView = { cx: car.position.x, cz: car.position.z, scale: zoom * (W / 250), rot: -car.heading, w: W, h: H, ox: W / 2, oy: H * 0.62, dpr };
      layers.drawBase(g, v);
      layers.drawRoute(g, v, game.route, 0.75);
      layers.drawPois(g, v, mapPois(), null, null);
      const t = game.target;
      if (t) layers.drawPin(g, v, t.x, t.z, true);
      layers.drawPlayer(g, v, car.position.x, car.position.z, car.heading, 0.85);
      // wskaźnik północy na krawędzi
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const nx = Math.sin(v.rot), nz = -Math.cos(v.rot);
      const r = Math.min(W, H) / 2 - 12;
      const px = W / 2 + nx * r, py = H / 2 + nz * r;
      g.beginPath();
      g.arc(px, py, 9, 0, Math.PI * 2);
      g.fillStyle = "rgba(6,16,26,0.92)";
      g.fill();
      g.fillStyle = "#f4b860";
      g.font = "800 10px ui-sans-serif, system-ui";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("N", px, py + 0.5);
      // winieta
      const vg = g.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
      vg.addColorStop(0, "rgba(0,0,0,0)");
      vg.addColorStop(1, "rgba(2,8,14,0.6)");
      g.fillStyle = vg;
      g.fillRect(0, 0, W, H);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [game]);
  return (
    <button
      onClick={() => game?.openMap()}
      title="Pełna mapa [M]"
      className="pointer-events-auto block overflow-hidden rounded-[22px] border-2 border-[#f4b860]/35 shadow-[0_6px_24px_rgba(0,0,0,0.45)] transition hover:border-[#f4b860]/70"
    >
      <canvas ref={ref} className="block h-[170px] w-[200px] sm:h-[210px] sm:w-[250px]" />
    </button>
  );
}

/** pasek celu GPS nad minimapą: nazwa, odległość, strzałka kierunku */
export function GpsBar() {
  const name = useHud((s) => s.targetName);
  const dist = useHud((s) => s.targetDist);
  const bearing = useHud((s) => s.targetBearing);
  const kind = useHud((s) => s.targetKind);
  if (!name) return null;
  const color = kind === "race" ? "#f2b632" : "#2fe0c0";
  return (
    <div className="hud-panel pointer-events-none flex w-[200px] items-center gap-2.5 px-3 py-2 sm:w-[250px]">
      <Navigation2 size={18} className="shrink-0" style={{ transform: `rotate(${(bearing * 180) / Math.PI}deg)`, color }} fill={color} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13px] font-medium leading-tight">{name}</div>
      </div>
      <div className="hud-num shrink-0 text-[17px] font-semibold">{dist >= 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`}</div>
    </div>
  );
}
