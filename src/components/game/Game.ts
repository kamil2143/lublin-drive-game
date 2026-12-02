/**
 * Główna pętla gry: świat CesiumJS (fotogrametria Lublina), auto, kamera, dźwięk,
 * nawigacja GPS (A*), szybka podróż, tryb wyścigu, kinowa kamera menu i stan HUD.
 */
import * as THREE from "three";
import { insidePlayArea, nearestEdge } from "@/lib/geo/playArea";
import { loadNetwork, RoadNetwork, ROAD_WIDTH } from "@/lib/geo/network";
import { latLonToWorld } from "@/lib/geo/coords";
import { hud, saveTime, type GameMode, type Settings } from "@/lib/game/store";
import { resolveStartNode, START_POINTS } from "@/lib/game/locations";
import { RACE_ROUTES, type RaceRoute } from "@/lib/game/races";
import { LUBLIN_POIS, type LublinPoi } from "@/data/lublin-pois";
import { CesiumWorld, type Marker } from "./CesiumWorld";
import type { CarModel } from "./CarModel";
import { CarController, type Controls } from "./CarController";
import { FollowCamera } from "./FollowCamera";
import { EngineAudio } from "./EngineAudio";
import { WebmWriter } from "@/lib/video/webm";
import { slideStore } from "@/lib/game/slides";

export interface Target {
  name: string;
  x: number;
  z: number;
  kind: "random" | "waypoint" | "poi" | "race";
}

const ARRIVE_RADIUS = 20;
const CHECKPOINT_RADIUS = 14;
const LOOKAHEAD = false;
const SETTLE_TIME = 0.8; // s bez oczekujących kafelków, zanim wpuścimy gracza
const NEUTRAL: Controls = { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: false };

/** kinowe ujęcia menu (orbita nisko nad Lublinem) */
const CINE_SHOTS = [
  { id: "zamek", name: "Zamek Lubelski", lat: 51.2505, lon: 22.5723, r: 190, h: 75 },
  { id: "brama-krakowska", name: "Brama Krakowska i Stare Miasto", lat: 51.2476, lon: 22.5664, r: 150, h: 60 },
  { id: "plac-litewski", name: "Plac Litewski", lat: 51.2484, lon: 22.5596, r: 170, h: 65 },
  { id: "csk", name: "Centrum Spotkania Kultur", lat: 51.2467, lon: 22.5487, r: 190, h: 70 },
  // (Arena: Google ma tam tylko zgrubną fotogrametrię – zamiast niej Ogród Saski)
  { id: "ogrod-saski", name: "Ogród Saski", lat: 51.2508, lon: 22.5465, r: 200, h: 70 },
];

export type StudioLog = (e: { msg: string; progress?: number; level?: "info" | "ok" | "warn" | "error"; thumb?: string; live?: boolean }) => void;

export function poiWorld(p: LublinPoi) {
  const w = latLonToWorld(p.lat, p.lon, 0);
  return { x: w.x, z: w.z, heading: (p.heading * Math.PI) / 180 };
}

type PreloadView = { pos: THREE.Vector3; look: THREE.Vector3 };
type SpawnState = {
  x: number; z: number; heading: number;
  stage: "aerial" | "preload" | "chase";
  t: number; settle: number; progress: number; baseY: number;
  views: PreloadView[]; vi: number; viewT: number;
};
type RaceRun = { route: RaceRoute; points: { x: number; z: number }[]; idx: number; start: number; countdownEnd: number };

export class Game {
  world = new CesiumWorld();
  network!: RoadNetwork;
  car!: CarController;
  carModel!: CarModel;
  cam!: FollowCamera;
  audio = new EngineAudio();
  target: Target | null = null;
  /** trasa A* do celu – lista punktów [x,z,...] (od auta do celu) */
  route: Float64Array | null = null;
  touch = { active: false, throttle: 0, brake: 0, steer: 0 };
  private routeTimer = 0;
  private infoTimer = 0;
  private districtTimer = 0;
  private markerTimer = 0;
  private lastStreet = "";
  private keys = new Set<string>();
  private controls: Controls = { ...NEUTRAL };
  private last = 0;
  private time = 0;
  private raf = 0;
  private disposed = false;
  private cineIdx = 0;
  private cineT = 0;
  private cineGround = new Map<number, number>();
  private spawn: SpawnState | null = null;
  private marker!: Marker;
  private raceMarkers: Marker[] = [];
  private race: RaceRun | null = null;
  private raceCycle = 0;
  private dragging = false;
  private lastPointer = { x: 0, y: 0 };
  private canvas: HTMLCanvasElement | null = null;
  private colorBuild: Promise<void> | null = null;
  private headlightsOn = false;

  constructor(private container: HTMLElement, private creditContainer: HTMLElement) {}

  async init(token: string, googleAvailable: boolean, localMap = false, opts: { studio?: boolean } = {}) {
    const s = hud.get().settings;
    hud.set({ phase: "loading", loadingMsg: "Wczytywanie sieci dróg Lublina (OpenStreetMap)…", loadingProgress: 0.1 });
    this.network = await loadNetwork();
    if (this.disposed) return;
    hud.set({ loadingProgress: 0.25 });
    await this.world.init(
      this.container,
      this.creditContainer,
      token,
      s.quality,
      googleAvailable,
      (m) => hud.set({ loadingMsg: m, loadingProgress: Math.min(0.9, hud.get().loadingProgress + 0.15) }),
      localMap
    );
    if (this.disposed) return;

    hud.set({ gpu: this.world.gpu });
    this.world.setFinish(s.sharpen !== false);
    if (this.world.gpu.integrated) console.warn("Gra działa na zintegrowanej grafice:", this.world.gpu.name);
    this.carModel = await this.world.buildCar(s.carColor);
    if (this.disposed) return;
    this.car = new CarController(this.carModel);
    this.car.surface = this.world;
    this.car.onRoad = (x, z) => {
      const hit = this.network.nearestSegment(x, z, 14, 0, 0, (w) => w.cls <= 7);
      return !!hit && hit.dist < ROAD_WIDTH[hit.way.cls] / 2 + 1.5;
    };
    this.car.frozen = true;
    this.cam = new FollowCamera(this.world.camera3);
    this.cam.occlusion = this.world.occlusion;
    this.cam.sensitivity = s.sensitivity;
    this.marker = this.world.createMarker("#c026d3", 9);
    this.marker.setVisible(false);
    this.canvas = this.world.canvas;
    this.bindInput();

    // auto czeka (niewidoczne) przy Placu Litewskim
    const n = resolveStartNode(this.network, START_POINTS[0]);
    this.car.teleport(this.network.nx[n], 210, this.network.nz[n], 0);

    this.world.setCarVisible(false);
    // studio (/studio): tylko świat i kamera – zdjęcia i film robi się przyciskami
    if (opts.studio) return;
    hud.set({ loadingMsg: "Wczytywanie widoków nad Lublinem…", loadingProgress: 0.9 });
    // tło menu: gotowe zdjęcia z public/slides (robi je /studio – gra nigdy nie czeka na zrzuty)
    await this.loadSavedSlides();
    this.world.setQuality(hud.get().settings.quality);
    if (this.disposed) return;
    this.cineIdx = 0;
    this.cineT = 0;
    hud.set({ phase: "menu", loadingProgress: 1, source: this.world.source, attribution: this.world.attribution });
    this.world.setMenuFx(false);
    this.last = performance.now();
    this.loop();
  }

  // ------------------------------------------------------------------ input
  private onKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement)?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA") return;
    const k = e.code;
    const st = hud.get();
    if (st.mapOpen) return; // mapą steruje komponent mapy
    if (st.phase === "playing" && ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Space", "Tab"].includes(k)) e.preventDefault();
    this.keys.add(k);
    if (st.phase !== "playing" || e.repeat) return;
    if (k === "KeyR") this.resetCar();
    if (k === "KeyC") hud.set({ cameraMode: this.cam.cycle() });
    if (k === "KeyN") this.newTarget();
    if (k === "KeyK") hud.setSettings({ sound: !st.settings.sound });
    if (k === "KeyL") this.headlights = !this.headlights;
    if (k === "KeyG") this.toggleGearbox();
    if (k === "KeyE") this.car.shiftUp();
    if (k === "KeyQ") this.car.shiftDown();
    if (k === "KeyM" || k === "Tab") this.openMap();
    if (k === "Escape") hud.set({ panel: st.panel ? null : "help" });
  };
  get headlights() { return this.headlightsOn; }
  set headlights(v: boolean) { this.headlightsOn = v; this.carModel?.setHeadlights(v); }
  private onKeyUp = (e: KeyboardEvent) => this.keys.delete(e.code);
  private onBlur = () => this.keys.clear();
  private onPointerDown = (e: PointerEvent) => {
    this.dragging = true;
    this.lastPointer = { x: e.clientX, y: e.clientY };
    this.canvas?.setPointerCapture(e.pointerId);
  };
  private onPointerMove = (e: PointerEvent) => {
    if (!this.dragging || !this.cam) return;
    this.cam.onMouseDrag(e.clientX - this.lastPointer.x, e.clientY - this.lastPointer.y, this.time);
    this.lastPointer = { x: e.clientX, y: e.clientY };
  };
  private onPointerUp = () => { this.dragging = false; };

  private bindInput() {
    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    const c = this.canvas!;
    c.addEventListener("pointerdown", this.onPointerDown);
    c.addEventListener("pointermove", this.onPointerMove);
    c.addEventListener("pointerup", this.onPointerUp);
    c.addEventListener("pointercancel", this.onPointerUp);
  }

  private readControls() {
    const k = this.keys;
    const c = this.controls;
    c.throttle = k.has("KeyW") || k.has("ArrowUp") ? 1 : 0;
    c.brake = k.has("KeyS") || k.has("ArrowDown") ? 1 : 0;
    c.steer = (k.has("KeyD") || k.has("ArrowRight") ? 1 : 0) - (k.has("KeyA") || k.has("ArrowLeft") ? 1 : 0);
    c.handbrake = k.has("Space");
    c.nitro = k.has("ShiftLeft") || k.has("ShiftRight");
    if (this.touch.active) {
      c.throttle = Math.max(c.throttle, this.touch.throttle);
      c.brake = Math.max(c.brake, this.touch.brake);
      if (this.touch.steer !== 0) c.steer = this.touch.steer;
    }
    return c;
  }

  get hudRaceActive() {
    return !!this.race;
  }

  toggleGearbox() {
    this.car.manual = !this.car.manual;
    hud.toast(this.car.manual ? "Skrzynia: MANUAL (E ↑ / Q ↓)" : "Skrzynia: AUTOMAT");
  }

  openMap() {
    if (hud.get().phase !== "playing" || this.race || this.spawn) return;
    this.keys.clear();
    hud.set({ mapOpen: true, panel: null });
  }

  closeMap() {
    hud.set({ mapOpen: false });
    this.last = performance.now();
  }

  // ------------------------------------------------------------------ gameplay
  start(mode: GameMode, startId: string, raceId?: string) {
    this.audio.start();
    this.applySettings(hud.get().settings);
    this.clearRace();
    this.world.setMenuFx(false);
    hud.set({ phase: "playing", mode, startId, panel: null, mapOpen: false });
    if (mode === "race") {
      const r = RACE_ROUTES.find((x) => x.id === raceId) ?? RACE_ROUTES[0];
      this.startRace(r);
    } else {
      this.setTarget(null);
      const sp = START_POINTS.find((s) => s.id === startId) ?? START_POINTS[0];
      this.placeCarAtNode(resolveStartNode(this.network, sp));
    }
    this.cam.reset();
  }

  toMenu() {
    this.clearRace();
    this.spawn = null;
    hud.set({ phase: "menu", panel: null, mapOpen: false, spawn: { ...hud.get().spawn, active: false } });
    this.world.setMenuFx(false);
  }

  quickRace() {
    const r = RACE_ROUTES[this.raceCycle++ % RACE_ROUTES.length];
    hud.set({ mode: "race", phase: "playing", panel: null, mapOpen: false });
    this.audio.start();
    this.startRace(r);
    this.cam.reset();
  }

  private placeCarAtNode(n: number) {
    const net = this.network;
    const { dx, dz } = net.directionAtNode(n);
    const off = net.wayOfNode(n)?.oneway ? 0 : 1.8;
    // wektor "w prawo" względem kierunku jazdy (dx,dz) to (-dz, dx)
    this.spawnAt(net.nx[n] - dz * off, net.nz[n] + dx * off, Math.atan2(dx, -dz));
  }

  /** start w nowym miejscu – ekran wczytywania, aż fotogrametria wokół będzie w pełni ostra */
  spawnAt(x: number, z: number, heading: number, label = "Wczytywanie fotogrametrii Lublina…") {
    this.car.frozen = true;
    const baseY = this.world.sampleHeight(x, z) ?? this.car.position.y;
    this.world.smoke?.clear();
    // widoki z góry/ukośne nie potrzebują ostrości ulicy – pełna ostrość wraca w etapie zza auta
    this.world.setScreenSpaceError(12);
    this.spawn = { x, z, heading, stage: "aerial", t: 0, settle: 0, progress: 0, baseY, views: [], vi: 0, viewT: 0 };
    hud.set({ spawn: { active: true, progress: 0, tiles: 0, pending: 0, msg: label } });
  }

  private updateSpawn(dt: number) {
    const sp = this.spawn!;
    sp.t += dt;
    const st = this.world.tileStats();
    const busy = st.pending + st.processing;
    sp.settle = !busy && st.loaded ? sp.settle + dt : 0;
    const frac = st.ready / Math.max(1, st.ready + busy);
    const stageFrac = Math.min(1, frac * 0.85 + Math.min(1, sp.settle / SETTLE_TIME) * 0.15);
    let p: number;
    if (sp.stage === "aerial") p = 0.15 * stageFrac;
    else if (sp.stage === "preload") p = 0.15 + 0.75 * ((sp.vi + Math.min(1, sp.viewT / 1.5)) / Math.max(1, sp.views.length));
    else p = 0.9 + 0.1 * stageFrac;
    sp.progress = Math.max(sp.progress, Math.min(0.99, p));
    hud.set({ spawn: { active: true, progress: sp.progress, tiles: st.ready, pending: busy, msg: hud.get().spawn.msg } });

    if (sp.stage === "aerial") {
      // etap 1: widok z góry – kafelki wokół punktu startu
      const cam3 = this.world.camera3;
      cam3.position.set(sp.x + 35, sp.baseY + 75, sp.z + 35);
      cam3.lookAt(sp.x, sp.baseY, sp.z);
      if ((sp.settle >= SETTLE_TIME && sp.t > 0.6) || sp.t > 20) {
        const h = this.world.sampleHeight(sp.x, sp.z);
        if (h === null && sp.t < 20) return;
        this.car.teleport(sp.x, (h ?? sp.baseY) + 0.05, sp.z, sp.heading);
        this.cam.reset();
        sp.views = this.buildPreloadViews(sp.x, sp.z, sp.heading, (h ?? sp.baseY));
        sp.stage = "preload";
        sp.vi = 0;
        sp.viewT = 0;
        sp.t = 0;
        sp.settle = 0;
      }
    } else if (sp.stage === "preload") {
      // etap 2: kamera "odwiedza" okolicę – kafelki w promieniu wczytują się pod ekranem ładowania
      sp.viewT += dt;
      const v = sp.views[sp.vi];
      if (v) {
        const cam3 = this.world.camera3;
        cam3.position.copy(v.pos);
        cam3.fov = 80;
        cam3.updateProjectionMatrix();
        cam3.lookAt(v.look);
      }
      if (!v || (sp.viewT > 0.35 && busy < 10) || sp.viewT > 2.2) {
        sp.vi++;
        sp.viewT = 0;
        if (sp.vi >= sp.views.length) {
          this.world.setQuality(hud.get().settings.quality);
          sp.stage = "chase";
          sp.t = 0;
          sp.settle = 0;
          this.cam.reset();
        }
      }
    } else {
      // etap 2: docelowy widok zza auta – asfalt pod kołami w pełnej ostrości
      this.cam.update(dt, this.car, this.time);
      if ((sp.settle >= SETTLE_TIME && sp.t > 0.5) || sp.t > 12) {
        this.spawn = null;
        hud.set({ spawn: { active: false, progress: 1, tiles: st.ready, pending: 0, msg: "" } });
        if (this.race && this.race.start === 0) this.race.countdownEnd = this.time + 3.5;
        else this.car.frozen = false;
        for (const m of [this.marker, ...this.raceMarkers]) if (!m.refined) this.world.refineMarker(m);
      }
    }
  }

  /**
   * Punkty widokowe do wstępnego wczytania okolicy: 8 kierunków wokół auta (poziom ulicy)
   * + skrzyżowania w promieniu (rozłożone równomiernie, widok z ~25 m na ulice).
   */
  private buildPreloadViews(x: number, z: number, heading: number, y: number): PreloadView[] {
    const R = hud.get().settings.preloadRadius ?? 500;
    const views: PreloadView[] = [];
    for (let k = 0; k < 8; k++) {
      const a = heading + (k * Math.PI) / 4;
      const dx = Math.sin(a), dz = -Math.cos(a);
      views.push({ pos: new THREE.Vector3(x - dx * 6, y + 3, z - dz * 6), look: new THREE.Vector3(x + dx * 60, y + 1, z + dz * 60) });
    }
    const net = this.network;
    const cand: number[] = [];
    for (const n of net.mainNodes) {
      if (net.degree[n] < 3) continue;
      const d = Math.hypot(net.nx[n] - x, net.nz[n] - z);
      if (d > 80 && d < R) cand.push(n);
    }
    // równomierne pokrycie: wybór najdalszego od już wybranych (farthest point sampling)
    const K = Math.max(4, Math.min(10, Math.round(R / 60)));
    const picked: { x: number; z: number }[] = [{ x, z }];
    const out: number[] = [];
    const minD = new Float64Array(cand.length).fill(Infinity);
    for (let k = 0; k < K && cand.length; k++) {
      const last = picked[picked.length - 1];
      let best = -1, bd = -1;
      for (let i = 0; i < cand.length; i++) {
        const n = cand[i];
        minD[i] = Math.min(minD[i], Math.hypot(net.nx[n] - last.x, net.nz[n] - last.z));
        if (minD[i] > bd) { bd = minD[i]; best = i; }
      }
      if (best < 0 || bd < 60) break;
      const n = cand[best];
      out.push(n);
      picked.push({ x: net.nx[n], z: net.nz[n] });
    }
    out.sort((a, b) => Math.hypot(net.nx[a] - x, net.nz[a] - z) - Math.hypot(net.nx[b] - x, net.nz[b] - z));
    for (const n of out) {
      const nx = net.nx[n], nz = net.nz[n];
      const gy = this.world.groundHeight(nx, nz, y + 300, 600) ?? y;
      const { dx, dz } = net.directionAtNode(n);
      // jeden ukośny widok z ~35 m obejmuje skrzyżowanie i ulice w obu kierunkach
      views.push({ pos: new THREE.Vector3(nx - dx * 40, gy + 35, nz - dz * 40), look: new THREE.Vector3(nx + dx * 25, gy, nz + dz * 25) });
    }
    return views;
  }

  /** wczytywanie na zaś w czasie jazdy: widok kilkaset metrów przed autem (trasa GPS lub kierunek jazdy) */
  private lookaheadFrame = 0;
  private renderLookahead() {
    const speed = this.car.telemetry.speedKmh;
    if (speed < 20) return;
    // dodatkowy render widoku przed autem jest kosztowny – co 30 klatek wystarcza (~0.5 s)
    if (++this.lookaheadFrame % 30 !== 0) return;
    const p = this.car.position;
    const ahead = THREE.MathUtils.clamp((speed / 3.6) * 4, 60, 220); // ~4 s jazdy
    let tx: number, tz: number, dx: number, dz: number;
    const r = this.route;
    const useRoute = r && r.length >= 6 && (this.lookaheadFrame / 30) % 2 === 0;
    if (useRoute) {
      let acc = 0, i = 1;
      for (; i < r.length / 2 - 1; i++) {
        acc += Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]);
        if (acc > ahead) break;
      }
      tx = r[i * 2]; tz = r[i * 2 + 1];
      const px = r[Math.max(0, i - 1) * 2], pz = r[Math.max(0, i - 1) * 2 + 1];
      const l = Math.hypot(tx - px, tz - pz) || 1;
      dx = (tx - px) / l; dz = (tz - pz) / l;
    } else {
      const v = this.car.velocity.clone().normalize();
      dx = v.x; dz = v.z;
      tx = p.x + dx * ahead; tz = p.z + dz * ahead;
    }
    const y = p.y;
    this.world.renderView(new THREE.Vector3(tx - dx * 15, y + 6, tz - dz * 15), new THREE.Vector3(tx + dx * 80, y, tz + dz * 80), 95);
  }

  /** R – natychmiast z powrotem na najbliższą jezdnię, w kierunku jazdy */
  private wallToastAt = 0;
  /** granica obszaru gry (centrum + Dworzec / Politechnika / Arena / Aqua) */
  private keepInPlayArea() {
    const p = this.car.position;
    if (insidePlayArea(p.x, p.z)) return;
    const e = nearestEdge(p.x, p.z);
    const hit = this.car.wall(e.x, e.z, e.nx, e.nz);
    if (this.time - this.wallToastAt > 4 && hit > 0.5) {
      this.wallToastAt = this.time;
      hud.toast("Granica obszaru gry");
    }
  }

  resetCar() {
    if (this.spawn) return;
    const p = this.car.position;
    const f = this.car.forward();
    const hit = this.network.nearestSegment(p.x, p.z, 400, f.x, f.z, (w) => w.cls <= 6);
    if (!hit) return;
    const sign = hit.dx * f.x + hit.dz * f.z >= 0 ? 1 : -1;
    let dx = hit.dx * sign, dz = hit.dz * sign;
    if (hit.way.oneway === 1 && sign < 0) { dx = -dx; dz = -dz; }
    const off = hit.way.oneway ? 0 : 1.8;
    const x = hit.px - dz * off, z = hit.pz + dx * off;
    const h = this.world.groundHeight(x, z, p.y + 40, 120) ?? this.world.sampleHeight(x, z) ?? p.y;
    this.car.teleport(x, h + 0.05, z, Math.atan2(dx, -dz));
    this.car.frozen = !!this.race && this.race.start === 0;
    this.cam.reset();
    hud.toast("Auto z powrotem na drodze");
  }

  /** N – losowy cel spośród miejsc Lublina */
  newTarget() {
    if (this.race) return;
    const p = this.car.position;
    const cands = LUBLIN_POIS.filter((q) => {
      const w = poiWorld(q);
      return Math.hypot(w.x - p.x, w.z - p.z) > 500 && Math.hypot(w.x, w.z) < 5500 && q.name !== this.target?.name;
    });
    if (!cands.length) return;
    const q = cands[Math.floor(Math.random() * cands.length)];
    const w = poiWorld(q);
    this.setTarget({ name: q.name, x: w.x, z: w.z, kind: "random" });
    hud.toast(`Nowy cel: ${q.name}`);
  }

  /** pinezka GPS z mapy */
  setWaypoint(x: number, z: number, name: string, kind: "waypoint" | "poi" = "waypoint") {
    if (this.race) return;
    this.setTarget({ name, x, z, kind });
  }

  clearWaypoint() {
    if (this.race) return;
    this.setTarget(null);
  }

  /** szybka podróż: auto na jezdni przed miejscem, z właściwym kierunkiem jazdy */
  fastTravel(x: number, z: number, heading: number, name: string) {
    if (this.race) return;
    this.closeMap();
    if (this.target && Math.hypot(this.target.x - x, this.target.z - z) < 80) this.setTarget(null);
    this.spawnAt(x, z, heading, `Szybka podróż: ${name}`);
  }

  private setTarget(t: Target | null) {
    this.target = t;
    this.route = null;
    this.routeTimer = 0;
    if (t) {
      this.marker.refined = false;
      this.marker.setPosition(t.x, t.z, this.car.position.y);
      this.marker.setVisible(t.kind !== "race");
      this.world.refineMarker(this.marker);
      hud.set({ targetName: t.name, targetKind: t.kind });
    } else {
      this.marker.setVisible(false);
      hud.set({ targetName: "", targetKind: "none" });
    }
  }

  private computeRoute() {
    if (!this.target) return;
    const net = this.network;
    const p = this.car.position;
    const from = net.nearestNode(p.x, p.z);
    const to = net.nearestNode(this.target.x, this.target.z);
    if (from < 0 || to < 0) return;
    const path = net.route(from, to);
    if (!path) return;
    const pts = new Float64Array(path.length * 2 + 4);
    pts[0] = p.x;
    pts[1] = p.z;
    path.forEach((n, i) => {
      pts[2 + i * 2] = net.nx[n];
      pts[3 + i * 2] = net.nz[n];
    });
    pts[pts.length - 2] = this.target.x;
    pts[pts.length - 1] = this.target.z;
    this.route = pts;
  }

  /** skraca trasę na bieżąco (pierwszy punkt = auto); przy zjeździe z trasy wymusza przeliczenie */
  private trimRoute() {
    const r = this.route;
    if (!r || r.length < 6) return;
    const p = this.car.position;
    let best = 1, bd = Infinity;
    for (let i = 1; i < Math.min(r.length / 2, 40); i++) {
      const d = Math.hypot(r[i * 2] - p.x, r[i * 2 + 1] - p.z);
      if (d < bd) { bd = d; best = i; }
    }
    if (bd > 35) {
      this.routeTimer = 0;
      return;
    }
    const out = new Float64Array(r.length - (best - 1) * 2);
    out[0] = p.x;
    out[1] = p.z;
    out.set(r.subarray(best * 2), 2);
    this.route = out;
  }

  /** kąt do trasy ~45 m przed autem (strzałka GPS); 0 = prosto, + = w prawo */
  private bearingToRoute(): number {
    const r = this.route;
    const p = this.car.position;
    let tx: number, tz: number;
    if (r && r.length >= 4) {
      let acc = 0, i = 1;
      for (; i < r.length / 2 - 1; i++) {
        acc += Math.hypot(r[i * 2] - r[i * 2 - 2], r[i * 2 + 1] - r[i * 2 - 1]);
        if (acc > 45) break;
      }
      tx = r[i * 2];
      tz = r[i * 2 + 1];
    } else if (this.target) {
      tx = this.target.x;
      tz = this.target.z;
    } else return 0;
    const f = this.car.forward();
    const vx = tx - p.x, vz = tz - p.z;
    return Math.atan2(f.x * vz - f.z * vx, f.x * vx + f.z * vz);
  }

  // ------------------------------------------------------------------ race
  private startRace(r: RaceRoute) {
    this.clearRace();
    const net = this.network;
    const sp = START_POINTS.find((s) => s.id === r.from)!;
    const startNode = resolveStartNode(net, sp);
    const poi = LUBLIN_POIS.find((p) => p.id === r.to) ?? LUBLIN_POIS[0];
    const pw = poiWorld(poi);
    const endNode = net.nearestNode(pw.x, pw.z);
    const path = net.route(startNode, endNode) ?? [startNode, endNode];
    const points: { x: number; z: number }[] = [];
    let acc = 0;
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      acc += Math.hypot(net.nx[b] - net.nx[a], net.nz[b] - net.nz[a]);
      if (acc > 450 && Math.hypot(net.nx[b] - pw.x, net.nz[b] - pw.z) > 250) {
        points.push({ x: net.nx[b], z: net.nz[b] });
        acc = 0;
      }
    }
    points.push({ x: net.nx[endNode], z: net.nz[endNode] });
    const n0 = path[0], n1 = path[Math.min(path.length - 1, 3)];
    let dx = net.nx[n1] - net.nx[n0], dz = net.nz[n1] - net.nz[n0];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    this.setTarget(null);
    this.spawnAt(net.nx[n0], net.nz[n0], Math.atan2(dx, -dz), `Wyścig: ${r.name}`);

    points.forEach((p, i) => {
      const last = i === points.length - 1;
      const m = this.world.createMarker(last ? "#ff3b6b" : "#22d3ee", last ? 12 : CHECKPOINT_RADIUS - 2);
      m.setPosition(p.x, p.z, this.car.position.y);
      m.setVisible(i === 0 || last);
      this.raceMarkers.push(m);
    });
    this.race = { route: r, points, idx: 0, start: 0, countdownEnd: Infinity };
    this.target = { name: points.length > 1 ? `Punkt kontrolny 1/${points.length}` : poi.name, x: points[0].x, z: points[0].z, kind: "race" };
    this.route = null;
    hud.setRace({ active: true, countdown: 3, elapsed: 0, checkpoint: 0, total: points.length, routeName: r.name, finished: null });
    hud.set({ targetName: this.target.name, targetKind: "race", mode: "race" });
  }

  private clearRace() {
    for (const m of this.raceMarkers) this.world.removeMarker(m);
    this.raceMarkers = [];
    if (this.race) {
      this.race = null;
      this.setTarget(null);
    }
    hud.setRace({ active: false, countdown: 0, finished: null });
  }

  exitRace() {
    this.clearRace();
    hud.set({ mode: "free" });
    this.car.frozen = !!this.spawn;
  }

  restartRace() {
    if (!this.race && !hud.get().race.finished) return;
    const id = this.race?.route.id ?? hud.get().race.finished?.routeId;
    const r = RACE_ROUTES.find((x) => x.id === id) ?? RACE_ROUTES[0];
    this.startRace(r);
    this.cam.reset();
  }

  private updateRace() {
    const r = this.race;
    if (!r || this.spawn) return;
    if (r.countdownEnd > this.time) {
      this.car.frozen = true;
      hud.setRace({ countdown: Math.max(1, Math.ceil(r.countdownEnd - this.time - 0.5)) });
      return;
    }
    if (r.start === 0) {
      r.start = this.time;
      this.car.frozen = false;
      hud.setRace({ countdown: 0 });
      hud.toast("START!");
    }
    const elapsed = this.time - r.start;
    const cp = r.points[r.idx];
    const p = this.car.position;
    if (Math.hypot(cp.x - p.x, cp.z - p.z) < CHECKPOINT_RADIUS + 2) {
      this.raceMarkers[r.idx].setVisible(false);
      r.idx++;
      if (r.idx >= r.points.length) {
        const res = saveTime(r.route.id, { time: elapsed, date: new Date().toISOString(), color: hud.get().settings.carColor });
        hud.setRace({ finished: { time: elapsed, best: res.best, rank: res.rank, routeId: r.route.id }, elapsed, checkpoint: r.idx });
        for (const m of this.raceMarkers) this.world.removeMarker(m);
        this.raceMarkers = [];
        this.race = null;
        this.setTarget(null);
        this.car.frozen = true;
        return;
      }
      this.raceMarkers[r.idx].setVisible(true);
      const last = r.idx === r.points.length - 1;
      const poi = LUBLIN_POIS.find((q) => q.id === r.route.to);
      this.target = { name: last ? poi?.name ?? "Meta" : `Punkt kontrolny ${r.idx + 1}/${r.points.length}`, x: r.points[r.idx].x, z: r.points[r.idx].z, kind: "race" };
      this.route = null;
      this.routeTimer = 0;
      hud.set({ targetName: this.target.name });
      hud.toast(last ? "Ostatnia prosta – meta!" : `Punkt kontrolny ${r.idx}/${r.points.length} ✓`);
    }
    hud.setRace({ elapsed, checkpoint: r.idx });
  }

  // ------------------------------------------------------------------ settings
  applySettings(s: Settings) {
    this.world.setQuality(s.quality);
    this.world.setFinish(s.sharpen !== false);
    if (this.cam) this.cam.sensitivity = s.sensitivity;
    this.audio.setEnabled(s.sound);
    this.audio.setVolume(s.volume);
    // zmiana lakieru = ponowny eksport modelu do glTF
    if (this.carModel && this.carModel.paintColor !== s.carColor && !this.colorBuild) {
      this.colorBuild = this.world.buildCar(s.carColor).then((m) => {
        m.setHeadlights(this.headlightsOn);
        this.carModel = m;
        this.car.model = m;
        this.colorBuild = null;
        if (hud.get().settings.carColor !== m.paintColor) this.applySettings(hud.get().settings);
      });
    }
  }

  // ------------------------------------------------------------------ loop
  private loop = () => {
    if (this.disposed || !this.car) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.time += dt;
    const st = hud.get();

    if (st.phase === "playing") {
      if (this.spawn) {
        this.updateSpawn(dt);
        this.car.update(dt, NEUTRAL);
      } else if (!st.mapOpen) {
        const c = this.readControls();
        if (st.panel === "settings") {
          c.throttle = c.brake = c.steer = 0;
          c.nitro = false;
        }
        this.car.update(dt, c);
        this.keepInPlayArea();
        this.emitSmoke(dt, c);
        this.updateRace();
        this.cam.update(dt, this.car, this.time);

        if (this.target && this.target.kind !== "race") {
          const d = Math.hypot(this.target.x - this.car.position.x, this.target.z - this.car.position.z);
          if (d < ARRIVE_RADIUS) {
            hud.toast(`Dotarłeś do celu: ${this.target.name}`);
            this.setTarget(null);
          }
        }
        this.routeTimer -= dt;
        if (this.target && this.routeTimer <= 0) {
          this.computeRoute();
          this.routeTimer = 2.5;
        } else this.trimRoute();
        this.updateInfo(dt);
      }
      // (mapa otwarta = gra wstrzymana)
      this.audio.update(this.car.telemetry);
      if (!st.mapOpen) this.world.smoke?.update(dt);
    } else {
      // menu: zero renderowania 3D (tło to lekki pokaz slajdów w DOM)
      return;
    }

    // znaczniki: dociągnij do wysokości fotogrametrii, gdy są blisko
    this.markerTimer -= dt;
    if (this.markerTimer <= 0) {
      this.markerTimer = 1;
      const p = this.car.position;
      for (const m of [this.marker, ...this.raceMarkers])
        if (!m.refined && Math.hypot(m.x - p.x, m.z - p.z) < 400 && this.world.tilesSettled()) this.world.refineMarker(m);
    }

    // wczytywanie na zaś (render poza ekranem; właściwa klatka rysowana zaraz po nim)
    // (render "na zaś" wyłączony – dodatkowa pełna klatka co 0,5 s dawała przycinki; okolicę ładuje ekran startu)
    if (LOOKAHEAD && st.phase === "playing" && !this.spawn && !st.mapOpen) this.renderLookahead();

    // w menu i w pierwszych etapach wczytywania auto jest ukryte
    this.world.setHoodView(this.cam.mode === 2);
    this.world.setCarVisible(st.phase === "playing" && (!this.spawn || this.spawn.stage === "chase"));
    this.world.syncCar(this.car.position.x, this.car.position.y, this.car.position.z, this.car.heading, this.car.pitch, this.car.roll);
    this.world.applyCamera();
    this.world.render();
  };

  /** kłęby dymu spod tylnych kół przy poślizgu i paleniu gumy */
  private emitSmoke(dt: number, c: { throttle: number; handbrake: boolean }) {
    const smoke = this.world.smoke;
    if (!smoke) return;
    const t = this.car.telemetry;
    const burnout = c.handbrake && c.throttle > 0 && t.speedKmh < 40;
    const intensity = Math.max(t.speedKmh > 6 ? (t.slip - 0.4) / 0.6 : 0, burnout ? 0.8 : 0);
    if (intensity <= 0) return;
    const p = this.car.position, f = this.car.forward(), rt = this.car.right();
    const back = -1.33, side = 0.85;
    const pts = [-1, 1].map((sx) => ({ x: p.x + f.x * back + rt.x * side * sx, y: p.y, z: p.z + f.z * back + rt.z * side * sx }));
    smoke.emit(dt, pts, this.car.velocity.x, this.car.velocity.z, 40 * Math.min(1, intensity));
  }

  /** menu: powolna orbita nisko nad zabytkami, cięcie co ~14 s */
  private updateCine(dt: number) {
    this.cineT += dt;
    if (this.cineT > 14) {
      this.cineT = 0;
      this.cineIdx = (this.cineIdx + 1) % CINE_SHOTS.length;
      window.dispatchEvent(new CustomEvent("lublin:cine-cut", { detail: CINE_SHOTS[this.cineIdx].name }));
    }
    this.applyCinePose(this.cineIdx, this.cineT);
  }

  /** ustawia kamerę na pozycji ujęcia menu nr idx w chwili t (0..14 s) */
  private applyCinePose(idx: number, t: number) {
    const shot = CINE_SHOTS[idx];
    const c = latLonToWorld(shot.lat, shot.lon, 0);
    let g = this.cineGround.get(idx);
    if (g === undefined && this.world.tilesSettled()) {
      const h = this.world.sampleHeight(c.x, c.z);
      if (h !== null) this.cineGround.set(idx, (g = h));
    }
    const ground = g ?? 205;
    const a = idx * 1.7 + t * 0.045;
    const cam3 = this.world.camera3;
    const r = shot.r - t * 3;
    cam3.position.set(c.x + Math.cos(a) * r, ground + shot.h + Math.sin(t * 0.3) * 4, c.z + Math.sin(a) * r);
    cam3.fov = 50;
    cam3.updateProjectionMatrix();
    cam3.lookAt(c.x, ground + 12, c.z);
  }

  /** wczytuje zapisane zdjęcia (public/slides/manifest.json); zwraca zbiór id */
  private async loadSavedSlides(): Promise<Set<string>> {
    try {
      const r = await fetch("/slides/manifest.json", { cache: "no-store" });
      if (!r.ok) return new Set();
      const list = (await r.json()) as { id: string; name: string; src: string }[];
      const order = CINE_SHOTS.map((c) => c.id);
      list.sort((x, y) => order.indexOf(x.id) - order.indexOf(y.id));
      for (const e of list) slideStore.add({ src: e.src, name: e.name });
      return new Set(list.map((e) => e.id));
    } catch {
      return new Set();
    }
  }

  /** ustawia ujęcie nr idx w chwili t i renderuje, aż kafelki będą komplet (albo minie limit) */
  private async settleShot(idx: number, t: number, capMs: number, settleMs: number, onTick?: (selected: number, busy: number) => void, strict = true) {
    const frame = () => new Promise<void>((res) => setTimeout(res, 16));
    const start = performance.now();
    let since = -1, tick = 0;
    while (!this.disposed) {
      this.applyCinePose(idx, t);
      this.world.applyCamera();
      this.world.render();
      const st = this.world.tileStats();
      const busy = st.pending + st.processing;
      const full = this.world.atFullDetail();
      const now = performance.now();
      if (busy === 0 && st.selected > 60 && (full || !strict)) {
        if (since < 0) since = now;
        if (now - since >= settleMs) return { complete: true, reason: "" };
      } else since = -1;
      if (now - start > capMs) return { complete: false, reason: busy ? `${busy} kafelków w kolejce` : !full ? "limit pamięci kafelków" : "za mało kafelków" };
      if (onTick && ++tick % 10 === 0) onTick(st.selected, busy);
      await frame();
    }
    return { complete: false, reason: "przerwano" };
  }

  /** Studio: zdjęcia wszystkich ujęć w pełnej ostrości → public/slides (zawsze zapisuje, z ostrzeżeniem przy limicie) */
  async studioPhotos(log: StudioLog) {
    this.world.setCaptureMode(true, hud.get().settings.quality);
    try {
      for (let k = 0; k < CINE_SHOTS.length; k++) {
        if (this.disposed) return;
        const shot = CINE_SHOTS[k];
        const p = k / CINE_SHOTS.length;
        log({ msg: `${shot.name}: wczytywanie kafelków…`, progress: p });
        this.world.trimTiles();
        const r = await this.settleShot(k, 4, 60000, 1500, (sel, busy) =>
          log({ msg: `${shot.name}: ${sel} kafelków${busy ? `, w kolejce ${busy}` : ", wyostrzanie"}`, progress: p, live: true })
        );
        const img = this.world.capture(0.92);
        if (!img) {
          log({ msg: `${shot.name}: nie udało się zrobić zrzutu`, level: "error", progress: p });
          continue;
        }
        const res = await fetch("/api/slides", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: shot.id, name: shot.name, dataUrl: img }),
        }).catch(() => null);
        if (!res?.ok) log({ msg: `${shot.name}: zapis nieudany (${res?.status ?? "sieć"})`, level: "error", progress: p });
        else
          log({
            msg: `${shot.name}: zapisano${r.complete ? "" : ` – niepełne (${r.reason})`}`,
            level: r.complete ? "ok" : "warn",
            thumb: img,
            progress: (k + 1) / CINE_SHOTS.length,
          });
      }
    } finally {
      this.world.setCaptureMode(false, hud.get().settings.quality);
    }
    log({ msg: "Zdjęcia gotowe", level: "ok", progress: 1 });
  }

  /**
   * Studio: film z przelotu nad Lublinem, 1920x1080 30 kl/s.
   * - przed każdym ujęciem kamera "przelatuje" jego trasę i czeka na kafelki (ostra pierwsza sekunda),
   * - każda klatka czeka na pustą kolejkę kafelków, render ~2400 px szerokości (supersampling),
   * - kodowanie WebCodecs VP9 z dokładnymi znacznikami czasu → idealnie równe klatki (bez przycinek).
   */
  async studioFilm(log: StudioLog, shotSec = 8) {
    const FPS = 30, W = 1920, H = 1080, FADE = 12, KEY_EVERY = 60;
    const codec = "vp09.00.41.08";
    const cfg: VideoEncoderConfig = { codec, width: W, height: H, bitrate: 9_000_000, framerate: FPS, latencyMode: "quality", bitrateMode: "variable" };
    if (typeof VideoEncoder === "undefined" || !(await VideoEncoder.isConfigSupported(cfg)).supported) {
      log({ msg: "Ta przeglądarka nie obsługuje kodowania VP9 (WebCodecs)", level: "error" });
      return;
    }
    const writer = new WebmWriter(W, H, FPS);
    let encErr: Error | null = null;
    const enc = new VideoEncoder({ output: (chunk) => writer.add(chunk), error: (e) => (encErr = e as Error) });
    enc.configure(cfg);

    const out = new OffscreenCanvas(W, H);
    const ctx = out.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    const segments: { name: string; start: number; end: number }[] = [];
    const perShot = FPS * shotSec;
    const total = perShot * CINE_SHOTS.length;
    const speed = 12.8 / shotSec; // ≈33° orbity i ~40 m najazdu na ujęcie
    let n = 0, incomplete = 0;
    this.world.setCaptureMode(true, hud.get().settings.quality, 2400, 2.5);
    try {
      for (let idx = 0; idx < CINE_SHOTS.length; idx++) {
        const shot = CINE_SHOTS[idx];
        const p0 = n / total;
        segments.push({ name: shot.name, start: n / FPS, end: (n + perShot) / FPS });
        this.world.trimTiles();
        // rozgrzewka: koniec, środek i początek trasy kamery – kafelki całego ujęcia w pamięci
        for (const tt of [shotSec, shotSec / 2, 0]) {
          log({ msg: `${shot.name}: wczytywanie trasy ujęcia…`, progress: p0, live: true });
          await this.settleShot(idx, tt * speed, 45000, 600, (sel, busy) =>
            log({ msg: `${shot.name}: rozgrzewka – ${sel} kafelków, w kolejce ${busy}`, progress: p0, live: true }), false);
        }
        for (let f = 0; f < perShot; f++) {
          if (this.disposed) return;
          if (encErr) throw encErr;
          const p = (n / total) * 0.97;
          if (f % 15 === 0) log({ msg: `${shot.name}: klatka ${f + 1}/${perShot}`, progress: p, live: true });
          const r = await this.settleShot(idx, (f / FPS) * speed, f === 0 ? 90000 : 15000, f === 0 ? 1500 : 0, undefined, f === 0);
          if (!r.complete) {
            incomplete++;
            log({ msg: `${shot.name}: klatka ${f + 1} – ${r.reason}`, progress: p, live: true });
          }
          // klatka (bufor WebGL jeszcze ważny – ten sam task co ostatni render) → kadr 16:9 → koder
          const src = this.world.canvas;
          const s = Math.max(W / src.width, H / src.height);
          const sw = W / s, sh = H / s;
          ctx.globalAlpha = 1;
          ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh, 0, 0, W, H);
          const fade = Math.min(1, f / FADE, (perShot - 1 - f) / FADE);
          if (fade < 1) {
            ctx.fillStyle = `rgba(0,0,0,${1 - fade})`;
            ctx.fillRect(0, 0, W, H);
          }
          const vf = new VideoFrame(out, { timestamp: Math.round((n * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
          enc.encode(vf, { keyFrame: n % KEY_EVERY === 0 });
          vf.close();
          n++;
          while (enc.encodeQueueSize > 6) await new Promise<void>((res) => enc.addEventListener("dequeue", () => res(), { once: true }));
          if (f === perShot / 2) {
            const bmp = out.transferToImageBitmap();
            const th = document.createElement("canvas");
            th.width = 480;
            th.height = 270;
            th.getContext("2d")!.drawImage(bmp, 0, 0, 480, 270);
            bmp.close();
            log({ msg: `${shot.name}: podgląd`, level: "ok", thumb: th.toDataURL("image/jpeg", 0.7), progress: p });
          }
        }
      }
    } finally {
      this.world.setCaptureMode(false, hud.get().settings.quality);
    }
    log({ msg: "Zamykanie pliku…", progress: 0.98 });
    await enc.flush();
    enc.close();
    if (incomplete) log({ msg: `${incomplete} klatek bez kompletu kafelków (limit czasu)`, level: "warn" });
    const video = writer.finish();
    const res = await fetch("/api/flyover", {
      method: "POST",
      headers: { "Content-Type": "video/webm", "x-segments": encodeURIComponent(JSON.stringify(segments)) },
      body: video,
    }).catch(() => null);
    if (res?.ok) log({ msg: `Film zapisany: ${(video.size / 1e6).toFixed(1)} MB, ${(n / FPS).toFixed(0)} s, 1920×1080`, level: "ok", progress: 1 });
    else log({ msg: `Zapis filmu nieudany (${res?.status ?? "sieć"})`, level: "error", progress: 1 });
  }

  /** nazwa bieżącego ujęcia menu */
  get cineName() {
    return CINE_SHOTS[this.cineIdx].name;
  }

  private updateInfo(dt: number) {
    this.infoTimer -= dt;
    this.districtTimer -= dt;
    const p = this.car.position;
    if (this.infoTimer <= 0) {
      this.infoTimer = 0.2;
      const f = this.car.forward();
      const net = this.network;
      let name = "";
      if (this.lastStreet) {
        const keep = net.nearestSegment(p.x, p.z, 9, f.x, f.z, (w) => w.name === this.lastStreet);
        if (keep && keep.dist < 9) name = this.lastStreet;
      }
      if (!name) {
        const hit = net.nearestSegment(p.x, p.z, 45, f.x, f.z, (w) => !!w.name);
        name = hit ? hit.way.name : "";
      }
      const changed = name !== this.lastStreet;
      this.lastStreet = name;
      const targetDist = this.target ? Math.hypot(this.target.x - p.x, this.target.z - p.z) : 0;
      hud.set({
        street: name ? streetLabel(name) : "Poza drogą",
        targetDist,
        targetBearing: this.bearingToRoute(),
        ...(changed && name ? { streetId: hud.get().streetId + 1 } : {}),
      });
    }
    if (this.districtTimer <= 0) {
      this.districtTimer = 0.6;
      const d = this.network.districtAt(p.x, p.z);
      if (d !== hud.get().district) hud.set({ district: d, streetId: hud.get().streetId + 1 });
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.audio.dispose();
    this.world.dispose();
  }
}

/** "Lipowa" -> "ul. Lipowa", "Aleje Racławickie" bez zmian */
export function streetLabel(name: string) {
  if (/^(ul\.|al\.|pl\.|Aleja|Aleje|Al\.|Plac|Rondo|Most|Skwer|Bulwar|Droga|Trasa|Osiedle|Krakowskie Przedmieście|Podzamcze|Rynek)/i.test(name)) return name;
  if (/^[A-Z]{0,3}\s?\d/.test(name)) return name;
  return `ul. ${name}`;
}
