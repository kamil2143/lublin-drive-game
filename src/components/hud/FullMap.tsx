"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, MapPin, Minus, Plus, Search, X, Zap, Navigation2 } from "lucide-react";
import type { Game } from "@/components/game/Game";
import { poiWorld, streetLabel } from "@/components/game/Game";
import { getMapLayers, CATEGORY_COLORS, type MapView } from "@/lib/map/MapLayers";
import { LUBLIN_POIS, POI_CATEGORIES, type LublinPoi, type PoiCategory } from "@/data/lublin-pois";
import { useHud } from "@/lib/game/store";
import { mapPois } from "./VectorMinimap";

const MIN_SCALE = 0.03; // cały Lublin
const MAX_SCALE = 6; // pojedyncze rondo
const CLICK_PX = 5;

type Pin = { x: number; z: number; heading: number; name: string };

/**
 * Pełnoekranowa mapa Lublina z GPS: zoom pod kursor, przesuwanie z bezwładnością,
 * pinezka z przyciąganiem do ulicy, panel miejsc z wyszukiwarką, szybka podróż.
 */
export function FullMap({ game }: { game: Game | null }) {
  const open = useHud((s) => s.mapOpen);
  if (!open || !game?.network) return null;
  return <MapScreen game={game} />;
}

function MapScreen({ game }: { game: Game }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [query, setQuery] = useState("");
  const [cat, setCat] = useState<PoiCategory | "all">("all");
  const [selected, setSelected] = useState<string | null>(null);
  const [pin, setPin] = useState<Pin | null>(null);
  const [cursorInfo, setCursorInfo] = useState({ street: "", district: "" });
  const [grabbing, setGrabbing] = useState(false);

  // stan widoku w refie (60 FPS bez re-renderów Reacta)
  const view = useRef({ cx: game.car.position.x, cz: game.car.position.z, scale: 0.45, targetScale: 0.6, anchor: null as null | { sx: number; sy: number; wx: number; wz: number }, vx: 0, vz: 0, fly: null as null | { x: number; z: number } });
  const drag = useRef({ down: false, moved: false, sx: 0, sy: 0, lx: 0, ly: 0, lt: 0 });
  const keys = useRef(new Set<string>());
  const hover = useRef<string | null>(null);
  const hits = useRef<{ id: string; x: number; y: number; r: number; items: { id: string }[] }[]>([]);
  const mouse = useRef({ x: -1, y: -1 });
  const stateRef = useRef({ pin, selected });
  stateRef.current = { pin, selected };

  // istniejący cel GPS jako pinezka
  useEffect(() => {
    const t = game.target;
    if (t && (t.kind === "waypoint" || t.kind === "poi" || t.kind === "random")) {
      setPin({ x: t.x, z: t.z, heading: 0, name: t.name });
    }
  }, [game]);

  const layers = getMapLayers(game.network);

  const viewFor = (c: HTMLCanvasElement): MapView => {
    const v = view.current;
    return { cx: v.cx, cz: v.cz, scale: v.scale, rot: 0, w: c.clientWidth, h: c.clientHeight, ox: c.clientWidth / 2, oy: c.clientHeight / 2, dpr: Math.min(3, window.devicePixelRatio || 1) };
  };

  // pętla rysowania
  useEffect(() => {
    const c = canvasRef.current!;
    let raf = 0;
    let last = performance.now();
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const v = view.current;
      const W = c.clientWidth, H = c.clientHeight;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (c.width !== Math.round(W * dpr) || c.height !== Math.round(H * dpr)) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      // klawisze: przesuwanie WASD / strzałki
      const k = keys.current;
      const pan = (700 / v.scale) * dt * 0.35;
      if (k.has("KeyW") || k.has("ArrowUp")) v.cz -= pan;
      if (k.has("KeyS") || k.has("ArrowDown")) v.cz += pan;
      if (k.has("KeyA") || k.has("ArrowLeft")) v.cx -= pan;
      if (k.has("KeyD") || k.has("ArrowRight")) v.cx += pan;
      // bezwładność
      if (!drag.current.down) {
        v.cx += v.vx * dt;
        v.cz += v.vz * dt;
        const f = Math.exp(-dt * 5);
        v.vx *= f;
        v.vz *= f;
      }
      // płynny lot (centrowanie)
      if (v.fly) {
        const kf = Math.min(1, dt * 6);
        v.cx += (v.fly.x - v.cx) * kf;
        v.cz += (v.fly.z - v.cz) * kf;
        if (Math.hypot(v.fly.x - v.cx, v.fly.z - v.cz) < 0.5 / v.scale) v.fly = null;
      }
      // płynny zoom z zachowaniem punktu pod kursorem
      if (Math.abs(v.targetScale - v.scale) > 1e-4) {
        const ns = v.scale * Math.pow(v.targetScale / v.scale, Math.min(1, dt * 10));
        v.scale = ns;
        if (v.anchor) {
          const a = v.anchor;
          v.cx = a.wx - (a.sx - W / 2) / ns;
          v.cz = a.wz - (a.sy - H / 2) / ns;
        }
      } else v.anchor = null;

      const mv = viewFor(c);
      const g = c.getContext("2d")!;
      layers.drawBase(g, mv);
      layers.drawLabels(g, mv);
      layers.drawRoute(g, mv, game.route, 1);
      const st = stateRef.current;
      hits.current = layers.drawPois(g, mv, mapPois(), st.selected, hover.current);
      if (st.pin) layers.drawPin(g, mv, st.pin.x, st.pin.z);
      layers.drawPlayer(g, mv, game.car.position.x, game.car.position.z, game.car.heading, 1.1);
      // skala
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      const meters = niceDistance(120 / v.scale);
      const px = meters * v.scale;
      g.strokeStyle = "rgba(255,255,255,0.7)";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(24, H - 70);
      g.lineTo(24 + px, H - 70);
      g.stroke();
      g.fillStyle = "rgba(255,255,255,0.8)";
      g.font = "600 11px ui-sans-serif, system-ui";
      g.textAlign = "left";
      g.fillText(meters >= 1000 ? `${meters / 1000} km` : `${meters} m`, 24, H - 78);
    };
    loop();
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [game]);

  // ---------- akcje ----------
  const zoomAt = (factor: number, sx?: number, sy?: number) => {
    const c = canvasRef.current!;
    const v = view.current;
    const W = c.clientWidth, H = c.clientHeight;
    const px = sx ?? W / 2, py = sy ?? H / 2;
    const w = layers.toWorld(viewFor(c), px, py);
    v.anchor = { sx: px, sy: py, wx: w.x, wz: w.z };
    v.targetScale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, v.targetScale * factor));
    v.fly = null;
  };
  const centerOn = (x: number, z: number, scale?: number) => {
    const v = view.current;
    v.fly = { x, z };
    v.vx = v.vz = 0;
    v.anchor = null;
    if (scale) v.targetScale = scale;
  };
  const close = () => game.closeMap();

  const placePin = (wx: number, wz: number) => {
    const net = game.network;
    const hit = net.nearestSegment(wx, wz, 250, 0, 0, (w) => w.cls <= 6);
    if (!hit) return;
    const name = hit.way.name ? streetLabel(hit.way.name) : "Pinezka GPS";
    setPin({ x: hit.px, z: hit.pz, heading: Math.atan2(hit.dx, -hit.dz), name });
    setSelected(null);
    game.setWaypoint(hit.px, hit.pz, name);
  };
  const removePin = () => {
    setPin(null);
    game.clearWaypoint();
  };
  const selectPoi = (p: LublinPoi) => {
    setSelected(p.id);
    const w = poiWorld(p);
    centerOn(w.x, w.z, Math.max(view.current.targetScale, 1.2));
  };
  const routeTo = (p: LublinPoi) => {
    const w = poiWorld(p);
    game.setWaypoint(w.x, w.z, p.name, "poi");
    close();
  };
  const travelTo = (p: LublinPoi) => {
    const w = poiWorld(p);
    game.fastTravel(w.x, w.z, w.heading, p.name);
  };
  const travelSelected = () => {
    const st = stateRef.current;
    const p = LUBLIN_POIS.find((q) => q.id === st.selected);
    if (p) return travelTo(p);
    if (st.pin) game.fastTravel(st.pin.x, st.pin.z, st.pin.heading, st.pin.name);
  };

  // ---------- klawiatura ----------
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") {
        if (e.code === "Escape") (e.target as HTMLInputElement).blur();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const k = e.code;
      if (k === "KeyM" || k === "Tab" || k === "Escape") return close();
      if (k === "Space") return centerOn(game.car.position.x, game.car.position.z);
      if (k === "Enter") return travelSelected();
      if (k === "Delete" || k === "Backspace") return removePin();
      if (k === "Equal" || k === "NumpadAdd") return zoomAt(1.6);
      if (k === "Minus" || k === "NumpadSubtract") return zoomAt(1 / 1.6);
      keys.current.add(k);
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---------- mysz ----------
  const hitTest = (sx: number, sy: number) => hits.current.find((h) => Math.hypot(h.x - sx, h.y - sy) <= h.r + 3);
  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button === 2) return;
    const d = drag.current;
    d.down = true;
    d.moved = false;
    d.sx = d.lx = e.clientX;
    d.sy = d.ly = e.clientY;
    d.lt = performance.now();
    view.current.vx = view.current.vz = 0;
    view.current.fly = null;
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    mouse.current = { x: sx, y: sy };
    const d = drag.current;
    const v = view.current;
    if (d.down) {
      if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > CLICK_PX) {
        d.moved = true;
        setGrabbing(true);
      }
      if (d.moved) {
        const dx = e.clientX - d.lx, dy = e.clientY - d.ly;
        v.cx -= dx / v.scale;
        v.cz -= dy / v.scale;
        const now = performance.now();
        const dtt = Math.max(1, now - d.lt) / 1000;
        v.vx = (-dx / v.scale / dtt) * 0.9;
        v.vz = (-dy / v.scale / dtt) * 0.9;
        d.lt = now;
      }
      d.lx = e.clientX;
      d.ly = e.clientY;
    } else {
      const h = hitTest(sx, sy);
      hover.current = h && !h.id.startsWith("group:") ? h.id : null;
    }
  };
  const onPointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const d = drag.current;
    if (!d.down) return;
    d.down = false;
    setGrabbing(false);
    if (performance.now() - d.lt > 80) view.current.vx = view.current.vz = 0;
    if (d.moved) return;
    // krótkie kliknięcie: miejsce (pinezka z trasą – podwójne kliknięcie)
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    const h = hitTest(sx, sy);
    if (h) {
      if (h.id.startsWith("group:")) zoomAt(2.2, sx, sy);
      else {
        const p = LUBLIN_POIS.find((q) => q.id === h.id);
        if (p) selectPoi(p);
      }
      return;
    }
  };
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    zoomAt(Math.exp(-e.deltaY * 0.0018), e.clientX - rect.left, e.clientY - rect.top);
  };
  // podwójne kliknięcie: pinezka i trasa GPS do najbliższej drogi
  const onDouble = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    if (hitTest(sx, sy)) return;
    const w = layers.toWorld(viewFor(e.currentTarget), sx, sy);
    placePin(w.x, w.z);
  };

  // ulica i dzielnica pod kursorem (co 150 ms)
  useEffect(() => {
    const id = setInterval(() => {
      const c = canvasRef.current;
      if (!c || mouse.current.x < 0) return;
      const w = layers.toWorld(viewFor(c), mouse.current.x, mouse.current.y);
      const hit = game.network.nearestSegment(w.x, w.z, Math.max(25, 14 / view.current.scale), 0, 0, (q) => !!q.name);
      setCursorInfo({ street: hit ? streetLabel(hit.way.name) : "", district: game.network.districtAt(w.x, w.z) });
    }, 150);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return LUBLIN_POIS.filter((p) => (cat === "all" || p.category === cat) && (!q || `${p.name} ${p.address} ${p.district}`.toLowerCase().includes(q)));
  }, [query, cat]);
  const sel = LUBLIN_POIS.find((p) => p.id === selected) ?? null;

  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex bg-[#081521] text-white" onContextMenu={(e) => { e.preventDefault(); removePin(); }}>
      <div className="relative flex-1">
        <canvas
          ref={canvasRef}
          className={`absolute inset-0 h-full w-full touch-none ${grabbing ? "cursor-grabbing" : "cursor-grab"}`}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerLeave={() => (mouse.current = { x: -1, y: -1 })}
          onWheel={onWheel}
          onDoubleClick={onDouble}
        />
        {/* nagłówek */}
        <div className="pointer-events-none absolute left-6 top-5">
          <div className="text-[11px] font-bold uppercase tracking-[0.4em] text-[#7fa9cc]">Plan miasta</div>
          <div className="hud-display text-[40px] font-bold uppercase leading-none tracking-tight text-[#efd39a]">LUBLIN</div>
          <div className="mt-2 flex items-center gap-2 text-[11px] text-[#9cc0dc]">
            <span className="inline-block h-0 w-6 border-t-2 border-dashed border-[#f4b860]" />
            Obszar jazdy: Śródmieście · Dworzec · Politechnika · Arena · Aqua
          </div>
        </div>
        {/* zoom */}
        <div className="absolute right-4 top-1/2 flex -translate-y-1/2 flex-col gap-2">
          <MapBtn onClick={() => zoomAt(1.6)} label="Przybliż"><Plus size={18} /></MapBtn>
          <MapBtn onClick={() => zoomAt(1 / 1.6)} label="Oddal"><Minus size={18} /></MapBtn>
          <MapBtn onClick={() => centerOn(game.car.position.x, game.car.position.z)} label="Wyśrodkuj na graczu [Spacja]"><Crosshair size={18} /></MapBtn>
        </div>
        {/* pinezka */}
        {pin && !sel && (
          <div className="absolute left-6 top-24 w-72 rounded-2xl border border-[var(--hud-border)] bg-[var(--hud-bg-strong)] p-4 shadow-2xl backdrop-blur-md">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-widest text-[#ff8a6b]"><MapPin size={14} /> Pinezka GPS</div>
            <div className="mt-1 text-lg font-bold">{pin.name}</div>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button className="rounded-lg bg-[#2fe0c0] py-2 text-sm font-semibold text-[#06231d] hover:bg-[#5cebd2]" onClick={close}>Prowadź</button>
              <button className="rounded-lg bg-white/10 py-2 text-sm font-bold hover:bg-white/20" onClick={() => game.fastTravel(pin.x, pin.z, pin.heading, pin.name)}>Szybka podróż</button>
            </div>
          </div>
        )}
        {/* legenda klawiszy + info pod kursorem */}
        <div className="absolute inset-x-0 bottom-0 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-t from-black/85 to-transparent px-6 pb-4 pt-10 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-white/80">
            <Key k="2× LPM">Trasa</Key>
            <Key k="PPM / Del">Usuń pinezkę</Key>
            <Key k="Przeciągnij">Przesuń</Key>
            <Key k="Kółko">Zoom</Key>
            <Key k="Spacja">Gracz</Key>
            <Key k="Enter">Szybka podróż</Key>
            <Key k="M / Tab / Esc">Zamknij</Key>
          </div>
          <div className="text-right">
            <div className="text-sm font-bold text-white">{cursorInfo.street || "—"}</div>
            <div className="text-[11px] uppercase tracking-widest text-[var(--hud-dim)]">{cursorInfo.district}</div>
          </div>
        </div>
      </div>

      {/* panel miejsc */}
      <aside className="flex w-[340px] shrink-0 flex-col border-l border-white/10 bg-[rgba(12,14,22,0.96)] max-md:hidden">
        <div className="flex items-center justify-between px-5 pt-5">
          <div className="text-lg font-black italic">Miejsca w Lublinie</div>
          <button onClick={close} className="rounded-lg p-1.5 hover:bg-white/10" aria-label="Zamknij mapę"><X size={18} /></button>
        </div>
        <div className="mx-5 mt-3 flex items-center gap-2 rounded-xl border border-white/15 bg-black/30 px-3 focus-within:border-white/50">
          <Search size={15} className="text-white/50" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Szukaj miejsca…" className="w-full bg-transparent py-2 text-sm outline-none placeholder:text-white/35" />
        </div>
        <div className="mx-5 mt-3 flex flex-wrap gap-1.5">
          {POI_CATEGORIES.map((c) => (
            <button
              key={c.id}
              onClick={() => setCat(c.id)}
              className={`rounded-full px-3 py-1 text-xs font-bold transition ${cat === c.id ? "bg-white text-[#0a0c10]" : "bg-white/8 text-white/70 hover:bg-white/15"}`}
            >
              {c.label}
            </button>
          ))}
        </div>
        {sel && (
          <div className="mx-5 mt-4 rounded-2xl border p-4" style={{ borderColor: `${CATEGORY_COLORS[sel.category]}88`, background: `${CATEGORY_COLORS[sel.category]}14` }}>
            <div className="flex items-start gap-3">
              <div className="text-3xl">{sel.icon}</div>
              <div className="min-w-0">
                <div className="font-bold leading-tight">{sel.name}</div>
                <div className="text-xs text-white/60">{sel.address} · {sel.district}</div>
              </div>
            </div>
            <p className="mt-2 text-sm text-white/80">{sel.description}</p>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <button className="flex items-center justify-center gap-1.5 rounded-lg bg-[#2fe0c0] py-2 text-sm font-semibold text-[#06231d] hover:bg-[#5cebd2]" onClick={() => routeTo(sel)}>
                <Navigation2 size={14} /> Wyznacz trasę
              </button>
              <button className="flex items-center justify-center gap-1.5 rounded-lg bg-[var(--hud-text)] py-2 text-sm font-semibold text-[#0a0c10] hover:bg-white" onClick={() => travelTo(sel)}>
                <Zap size={14} /> Szybka podróż
              </button>
            </div>
          </div>
        )}
        <div className="mt-3 flex-1 overflow-y-auto px-3 pb-4">
          {list.map((p) => (
            <button
              key={p.id}
              onClick={() => selectPoi(p)}
              className={`flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left transition hover:bg-white/8 ${selected === p.id ? "bg-white/10" : ""}`}
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border-2 text-base" style={{ borderColor: CATEGORY_COLORS[p.category] }}>
                {p.icon}
              </span>
              <span className="min-w-0">
                <span className="block truncate text-sm font-semibold">{p.name}</span>
                <span className="block truncate text-xs text-white/50">{p.address} · {p.district}</span>
              </span>
            </button>
          ))}
          {!list.length && <div className="px-3 py-6 text-center text-sm text-white/50">Brak wyników</div>}
        </div>
      </aside>
    </div>
  );
}

function MapBtn({ children, onClick, label }: { children: React.ReactNode; onClick: () => void; label: string }) {
  return (
    <button onClick={onClick} title={label} aria-label={label} className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/15 bg-[rgba(12,14,22,0.85)] text-white backdrop-blur hover:border-[#22e3ff]/70 hover:text-[var(--hud-faint)]">
      {children}
    </button>
  );
}

function Key({ k, children }: { k: string; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-1.5">
      <kbd className="rounded-md border border-white/25 bg-white/10 px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">{k}</kbd>
      {children}
    </span>
  );
}

function niceDistance(m: number) {
  const steps = [10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
  return steps.find((s) => s >= m) ?? 5000;
}

