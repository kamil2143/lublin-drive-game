/**
 * Kamera pościgowa: sprężyna z tłumieniem, oddalanie się przy prędkości, opóźnione podążanie
 * za skrętem, drgania przy uderzeniu / nierównościach, orbita myszą z powrotem za zderzak.
 * Tryby: TPP blisko / TPP daleko / maska / lot ptaka.
 */
import * as THREE from "three";
import type { CarController } from "./CarController";

/** sztywność śledzenia wysokości auta (rad/s) – niżej = płynniej, ale większe opóźnienie na podjazdach */
const Y_OMEGA = 5;
/** kamera zewnętrzna: wyraźnie płynniej (z daleka i tak widać całe auto) */
const Y_OMEGA_FAR = 1.7;

export const CAMERA_MODES = ["TPP blisko", "TPP daleko", "Maska", "Lot ptaka"] as const;

export class FollowCamera {
  mode = 1; // domyślnie kamera zewnętrzna (TPP daleko)
  orbitYaw = 0;
  orbitPitch = 0;
  sensitivity = 1;
  /** dodatkowe drganie (np. uderzenie) – zanika samo */
  shake = 0;
  /** odległość do przeszkody na odcinku from->to (np. ściana kamienicy) – kamera się przysuwa */
  occlusion: ((from: THREE.Vector3, to: THREE.Vector3) => number | null) | null = null;
  /** wysokość nawierzchni pod punktem (kamera nie schodzi pod zbocze) */
  ground: ((x: number, z: number, fromY: number) => number | null) | null = null;
  /** czy punkt leży na jezdni (korony drzew nad ulicą nie są przeszkodą dla kamery) */
  onRoad: ((x: number, z: number) => boolean) | null = null;
  private occFrame = 0;
  private occDist = Infinity;
  /** wygładzona odległość przysunięcia (bez migotania przy przeszkodach) */
  private occSmooth = Infinity;
  private groundFrame = 0;
  private camGround: number | null = null;
  /** wygładzona wysokość auta – kamera nie skacze przy zmianach nawierzchni */
  private smoothY = 0;
  private smoothYV = 0;
  private climbRate = 0;
  /** wygładzona wysokość terenu pod kamerą (surowy odczyt co 3 klatki dawał schodki) */
  private camGroundS: number | null = null;
  private lastCarY = 0;
  private lastMouse = -10;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
  private prevTarget = new THREE.Vector3();
  private hasPrevTarget = false;
  private look = new THREE.Vector3();
  private initialized = false;
  private smoothHeading = 0;
  private lastPitch = 0;
  private bump = 0;
  private t = 0;

  constructor(public camera: THREE.PerspectiveCamera) {}

  cycle() {
    this.mode = (this.mode + 1) % CAMERA_MODES.length;
    this.orbitYaw = 0;
    this.orbitPitch = 0;
    return CAMERA_MODES[this.mode];
  }

  onMouseDrag(dx: number, dy: number, time: number) {
    this.orbitYaw -= dx * 0.005 * this.sensitivity;
    this.orbitPitch = THREE.MathUtils.clamp(this.orbitPitch + dy * 0.004 * this.sensitivity, -0.35, 1.0);
    this.lastMouse = time;
  }

  reset() {
    this.initialized = false;
    this.hasPrevTarget = false;
    this.occSmooth = Infinity;
    this.occDist = Infinity;
    this.camGround = null;
    this.camGroundS = null;
  }

  update(dt: number, car: CarController, time: number) {
    this.t += dt;
    const tel = car.telemetry;
    const speed = tel.speedKmh;
    if (time - this.lastMouse > 1.4 && speed > 4) {
      const k = Math.min(1, dt * 1.8);
      this.orbitYaw += wrap(-this.orbitYaw) * k;
      this.orbitPitch += -this.orbitPitch * k;
    }
    // opóźnione podążanie za kursem: im szybciej, tym bardziej "leniwie" – czuć skręt auta
    let dh = wrap(car.heading - this.smoothHeading);
    if (!this.initialized) { this.smoothHeading = car.heading; dh = 0; }
    const followRate = this.mode === 2 ? 30 : 3.2 + Math.min(2.5, speed / 60);
    this.smoothHeading += dh * Math.min(1, dt * followRate);
    // przy cofaniu nie obracaj kamery na przód auta
    const h = this.smoothHeading + this.orbitYaw;
    const fwd = new THREE.Vector3(Math.sin(h), 0, -Math.cos(h));
    // wysokość auta: duży skok (reset, przeskok nawierzchni) przesuwa kamerę razem z autem, drobne – wygładzone
    const cy = car.position.y;
    if (!this.initialized || Math.abs(cy - this.smoothY) > 6) {
      if (this.initialized) this.pos.y += cy - this.lastCarY;
      this.smoothY = cy;
      this.smoothYV = 0;
      this.climbRate = 0;
    } else {
      // sprężyna krytycznie tłumiona (2. rzędu): drobne podskoki auta na nierównym skanie
      // nie przechodzą na kamerę, a podjazdy/zjazdy są śledzone płynnie
      const w = this.mode === 1 ? Y_OMEGA_FAR : Y_OMEGA;
      // tempo wznoszenia drogi jako wyprzedzenie – na stałym podjeździe kamera nie zostaje w tyle
      // mimo miękkiej sprężyny. Z pochylenia auta (już wygładzone dopasowaniem do drogi) razy
      // prędkość, a nie z różnic wysokości (te są pełne szumu skanu)
      const fwdSpeed = car.velocity.x * Math.sin(car.heading) - car.velocity.z * Math.cos(car.heading);
      const rate = THREE.MathUtils.clamp(fwdSpeed * Math.sin(car.pitch), -8, 8);
      this.climbRate += (rate - this.climbRate) * (1 - Math.exp(-dt * 0.7)); // tylko długie podjazdy, nie nierówności
      this.smoothYV += (-w * w * (this.smoothY - cy) - 2 * w * (this.smoothYV - this.climbRate)) * dt;
      this.smoothY += this.smoothYV * dt;
    }
    this.lastCarY = cy;
    const target = car.position.clone();
    target.y = this.smoothY;

    const sp = Math.min(1, speed / 180);
    // TPP jak w GTA: 6.2 m za autem, 2.3 m nad asfaltem, pochylenie ~11° (tan 11° ≈ 0.194 przy celu 2 m przed autem)
    let dist = 6.2 + sp * 2.4, height = 2.3 + sp * 0.4, lookAhead = 2 + sp * 4, lookH = 0.71, stiffness = 48, fov = 58;
    switch (this.mode) {
      // zewnętrzna: stała odległość i wysokość – nie odsuwa się przy prędkości
      case 1: dist = 10.5; height = 3.8; lookAhead = 4 + sp * 5; lookH = 1.3; fov = 58; break;
      case 2: stiffness = 2000; fov = 70; break;
      case 3: dist = 22; height = 48 + sp * 20; lookAhead = 6 + sp * 20; lookH = 0; stiffness = 30; fov = 55; break;
    }
    // poszerzanie kadru z prędkością (auto optycznie „odjeżdża”) – bez tego w kamerze zewnętrznej
    if (this.mode !== 1) fov += sp * 14 + (tel.nitroActive ? 8 : 0);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.updateProjectionMatrix();

    // drgania: uderzenie + nierówności (szybkie zmiany pochylenia) + wibracje przy dużej prędkości
    const pitchRate = Math.abs(car.pitch - this.lastPitch) / Math.max(dt, 1e-3);
    this.lastPitch = car.pitch;
    this.bump = Math.max(this.bump * Math.exp(-dt * 6), Math.min(0.6, pitchRate * 0.4));
    this.shake = Math.max(this.shake * Math.exp(-dt * 5), tel.impact);
    // kamera zewnętrzna: tylko wstrząs od uderzenia – bez drgań od nierówności skanu i prędkości
    const amp = this.mode === 1 ? this.shake * 0.35 : this.shake * 0.35 + this.bump * 0.08 + sp * sp * 0.025 + (tel.nitroActive ? 0.03 : 0);
    const shakeV = new THREE.Vector3(
      Math.sin(this.t * 41.3) * amp,
      Math.sin(this.t * 37.1 + 1.3) * amp * 0.7,
      Math.sin(this.t * 29.7 + 2.1) * amp
    );

    if (this.mode === 2) {
      const q = car.model.root.quaternion;
      // pozycja głowy kierowcy – podszybie z wycieraczkami u dołu kadru, maska prowadzi wzrok
      // nad podszybiem, lekko z przodu: na dole kadru tylko maska (~15–18% wysokości), bez deski i podszybia
      const desired = car.position.clone().add(new THREE.Vector3(0, 1.2, -0.95).applyQuaternion(q));
      const lookDir = new THREE.Vector3(-Math.sin(this.orbitYaw), 0.015, -1).normalize().applyQuaternion(q);
      this.pos.copy(desired).addScaledVector(shakeV, 0.2);
      this.look.copy(desired).addScaledVector(lookDir, 20);
      this.camera.position.copy(this.pos);
      this.camera.lookAt(this.look);
      this.initialized = true;
      this.hasPrevTarget = false;
      return;
    }

    const pitchLift = Math.sin(this.orbitPitch) * Math.abs(dist) * 1.2;
    const desired = target
      .clone()
      .addScaledVector(fwd, -dist * Math.cos(this.orbitPitch * 0.8))
      .add(new THREE.Vector3(0, height + pitchLift, 0));

    // kamera nad nawierzchnią za autem (zjazd/podjazd) – zamiast przysuwania się do zbocza
    if (this.ground && this.mode !== 3) {
      if (this.groundFrame++ % 3 === 0) this.camGround = this.ground(desired.x, desired.z, Math.max(desired.y, target.y) + 6);
      if (this.camGround === null) this.camGroundS = null;
      else if (this.camGroundS === null || Math.abs(this.camGround - this.camGroundS) > 4) this.camGroundS = this.camGround;
      else this.camGroundS += (this.camGround - this.camGroundS) * (1 - Math.exp(-dt * 5));
      if (this.camGroundS !== null && this.camGroundS > target.y - 30 && this.camGroundS < target.y + 3.5) desired.y = Math.max(desired.y, this.camGroundS + 1.3);
    }
    if (this.occlusion && this.mode !== 3) {
      const from = target.clone().add(new THREE.Vector3(0, 1.6, 0));
      const d = desired.clone().sub(from);
      const len = d.length();
      if (this.occFrame++ % 4 === 0) {
        const hit = this.occlusion(from, desired);
        // trafienie nisko (nawierzchnia zbocza) nie jest ścianą – to obsługuje warunek wysokości wyżej
        const k = hit === null ? 0 : hit / (len || 1);
        const hitY = from.y + d.y * k;
        const overRoad = hit !== null && !!this.onRoad && this.onRoad(from.x + d.x * k, from.z + d.z * k);
        this.occDist = hit !== null && hitY > target.y + 0.9 && !overRoad ? hit : Infinity;
      }
      // przysuwanie szybkie, odsuwanie powolne – bez skakania kamery
      const want = Math.min(len, this.occDist);
      if (!Number.isFinite(this.occSmooth)) this.occSmooth = len;
      this.occSmooth += (want - this.occSmooth) * (1 - Math.exp(-dt * (want < this.occSmooth ? 14 : 2.5)));
      if (this.occSmooth < len - 0.05) desired.copy(from).addScaledVector(d.normalize(), Math.max(1.5, this.occSmooth - 0.6));
    }

    if (!this.initialized) {
      this.pos.copy(desired);
      this.vel.set(0, 0, 0);
      this.initialized = true;
    } else {
      // kamera zewnętrzna jedzie razem z autem: sprężyna wygładza tylko zmiany względem auta
      // (skręty, hamowanie), a nie goni go – bez zostawania w tyle przy dużej prędkości
      // (tylko w poziomie – wysokość wygładza sprężyna, bez przenoszenia drgań auta)
      if (this.mode === 1 && this.hasPrevTarget) {
        this.pos.x += target.x - this.prevTarget.x;
        this.pos.z += target.z - this.prevTarget.z;
      }
      const omega = Math.sqrt(stiffness);
      const x = this.pos.clone().sub(desired);
      const acc = x.multiplyScalar(-stiffness).addScaledVector(this.vel, -2 * omega);
      this.vel.addScaledVector(acc, dt);
      this.pos.addScaledVector(this.vel, dt);
    }
    this.prevTarget.copy(target);
    this.hasPrevTarget = true;
    if (this.pos.y < target.y + 0.6) this.pos.y = target.y + 0.6;
    const cg = this.camGroundS;
    if (cg !== null && this.mode !== 3 && this.pos.y < cg + 0.8 && cg > target.y - 30 && cg < target.y + 3.5) this.pos.y = cg + 0.8;

    const lookAt = target.clone().addScaledVector(fwd, lookAhead).add(new THREE.Vector3(0, lookH, 0));
    if (this.mode === 3) lookAt.copy(target);
    this.look.lerp(lookAt, Math.min(1, dt * 12));
    this.camera.position.copy(this.pos).add(shakeV);
    this.camera.lookAt(this.look.clone().addScaledVector(shakeV, 0.5));
  }
}

function wrap(a: number) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}
