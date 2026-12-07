/**
 * Dym spod opon: lekki system cząsteczek na BillboardCollection (Cesium).
 * Stała pula billboardów (bez alokacji w trakcie gry), miękka tekstura z canvasa,
 * rozmiar w metrach – kłęby rosną, unoszą się i zanikają.
 */
import type * as CesiumNS from "cesium";
import type { CesiumModule } from "@/lib/cesium/loadCesium";

const MAX = 160;

interface Particle {
  b: CesiumNS.Billboard;
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  age: number; life: number; size: number;
  alive: boolean;
}

function smokeTexture(): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = c.height = 96;
  const g = c.getContext("2d")!;
  // kilka nakładających się miękkich kół = nieregularny kłąb
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2, r = i === 0 ? 0 : 14 + Math.random() * 10;
    const cx = 48 + Math.cos(a) * r, cy = 48 + Math.sin(a) * r;
    const grd = g.createRadialGradient(cx, cy, 0, cx, cy, 30 + Math.random() * 8);
    grd.addColorStop(0, "rgba(255,255,255,0.42)");
    grd.addColorStop(0.6, "rgba(245,245,245,0.16)");
    grd.addColorStop(1, "rgba(240,240,240,0)");
    g.fillStyle = grd;
    g.fillRect(0, 0, 96, 96);
  }
  return c;
}

export class SmokeFX {
  private coll: CesiumNS.BillboardCollection;
  private parts: Particle[] = [];
  private next = 0;
  private acc = 0;
  private color: CesiumNS.Color;
  private scratchPos: CesiumNS.Cartesian3;

  constructor(
    private C: CesiumModule,
    scene: CesiumNS.Scene,
    private toCartesian: (x: number, h: number, z: number, result?: CesiumNS.Cartesian3) => CesiumNS.Cartesian3
  ) {
    this.coll = scene.primitives.add(new C.BillboardCollection({ scene })) as CesiumNS.BillboardCollection;
    this.color = new C.Color(0.93, 0.93, 0.92, 0);
    this.scratchPos = new C.Cartesian3();
    const img = smokeTexture();
    // pozycja startowa w środku mapy (nie w środku Ziemi): Cesium liczy obszar kolekcji ze
    // wszystkich billboardów, także ukrytych – punkt (0,0,0) dawał kulę o promieniu ~3000 km
    const home = toCartesian(0, 200, 0);
    for (let i = 0; i < MAX; i++) {
      const b = this.coll.add({
        position: home,
        image: img,
        sizeInMeters: true,
        width: 1,
        height: 1,
        show: false,
        color: this.color,
      });
      this.parts.push({ b, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, age: 0, life: 1, size: 1, alive: false });
    }
  }

  /** emisja z punktu (lokalny układ gry); rate = cząsteczek/s */
  emit(dt: number, points: { x: number; y: number; z: number }[], carVx: number, carVz: number, rate: number) {
    this.acc += rate * dt;
    while (this.acc >= 1) {
      this.acc -= 1;
      const src = points[Math.floor(Math.random() * points.length)];
      const p = this.parts[this.next];
      this.next = (this.next + 1) % MAX;
      p.alive = true;
      p.x = src.x + (Math.random() - 0.5) * 0.4;
      p.y = src.y + 0.25;
      p.z = src.z + (Math.random() - 0.5) * 0.4;
      p.vx = carVx * 0.18 + (Math.random() - 0.5) * 1.2;
      p.vz = carVz * 0.18 + (Math.random() - 0.5) * 1.2;
      p.vy = 0.35 + Math.random() * 0.45;
      p.age = 0;
      p.life = 1.2 + Math.random() * 0.8;
      p.size = 0.8 + Math.random() * 0.5;
      p.b.show = true;
    }
  }

  update(dt: number) {
    for (const p of this.parts) {
      if (!p.alive) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.alive = false;
        p.b.show = false;
        continue;
      }
      const drag = Math.exp(-dt * 1.4);
      p.vx *= drag;
      p.vz *= drag;
      p.vy *= Math.exp(-dt * 0.5);
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      const t = p.age / p.life;
      const s = p.size * (1 + t * 2.3);
      p.b.width = s;
      p.b.height = s;
      // uwaga: getter billboardu zwraca jego wewnętrzny obiekt – zapis do niego i przypisanie
      // tego samego obiektu Cesium uznaje za „bez zmian” i nie aktualizuje GPU (dym był niewidoczny).
      // Dlatego osobny obiekt pomocniczy, kopiowany przez setter.
      p.b.position = this.toCartesian(p.x, p.y, p.z, this.scratchPos);
      this.color.alpha = 0.32 * Math.pow(1 - t, 1.6) * Math.min(1, p.age * 6);
      p.b.color = this.color;
    }
  }

  clear() {
    for (const p of this.parts) {
      p.alive = false;
      p.b.show = false;
    }
  }
}
