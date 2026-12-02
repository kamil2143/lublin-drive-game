/**
 * Kamera pościgowa: sprężyna z tłumieniem, oddalanie się przy prędkości, opóźnione podążanie
 * za skrętem, drgania przy uderzeniu / nierównościach, orbita myszą z powrotem za zderzak.
 * Tryby: TPP blisko / TPP daleko / maska / lot ptaka.
 */
import * as THREE from "three";
import type { CarController } from "./CarController";

export const CAMERA_MODES = ["TPP blisko", "TPP daleko", "Maska", "Lot ptaka"] as const;

export class FollowCamera {
  mode = 0;
  orbitYaw = 0;
  orbitPitch = 0;
  sensitivity = 1;
  /** dodatkowe drganie (np. uderzenie) – zanika samo */
  shake = 0;
  /** odległość do przeszkody na odcinku from->to (np. ściana kamienicy) – kamera się przysuwa */
  occlusion: ((from: THREE.Vector3, to: THREE.Vector3) => number | null) | null = null;
  private occFrame = 0;
  private occDist = Infinity;
  private lastMouse = -10;
  private pos = new THREE.Vector3();
  private vel = new THREE.Vector3();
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
    const target = car.position.clone();

    const sp = Math.min(1, speed / 180);
    // TPP jak w GTA: 6.2 m za autem, 2.3 m nad asfaltem, pochylenie ~11° (tan 11° ≈ 0.194 przy celu 2 m przed autem)
    let dist = 6.2 + sp * 2.4, height = 2.3 + sp * 0.4, lookAhead = 2 + sp * 4, lookH = 0.71, stiffness = 48, fov = 58;
    switch (this.mode) {
      case 1: dist = 10.5 + sp * 3; height = 3.8 + sp * 0.6; lookAhead = 4 + sp * 5; lookH = 1.3; fov = 58; break;
      case 2: stiffness = 2000; fov = 70; break;
      case 3: dist = 22; height = 48 + sp * 20; lookAhead = 6 + sp * 20; lookH = 0; stiffness = 30; fov = 55; break;
    }
    fov += sp * 14 + (tel.nitroActive ? 8 : 0);
    this.camera.fov += (fov - this.camera.fov) * Math.min(1, dt * 3);
    this.camera.updateProjectionMatrix();

    // drgania: uderzenie + nierówności (szybkie zmiany pochylenia) + wibracje przy dużej prędkości
    const pitchRate = Math.abs(car.pitch - this.lastPitch) / Math.max(dt, 1e-3);
    this.lastPitch = car.pitch;
    this.bump = Math.max(this.bump * Math.exp(-dt * 6), Math.min(0.6, pitchRate * 0.4));
    this.shake = Math.max(this.shake * Math.exp(-dt * 5), tel.impact);
    const amp = this.shake * 0.35 + this.bump * 0.08 + sp * sp * 0.025 + (tel.nitroActive ? 0.03 : 0);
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
      return;
    }

    const pitchLift = Math.sin(this.orbitPitch) * Math.abs(dist) * 1.2;
    const desired = target
      .clone()
      .addScaledVector(fwd, -dist * Math.cos(this.orbitPitch * 0.8))
      .add(new THREE.Vector3(0, height + pitchLift, 0));

    if (this.occlusion && this.mode !== 3) {
      const from = target.clone().add(new THREE.Vector3(0, 1.6, 0));
      const d = desired.clone().sub(from);
      if (this.occFrame++ % 4 === 0) this.occDist = this.occlusion(from, desired) ?? Infinity;
      if (this.occDist < d.length()) desired.copy(from).addScaledVector(d.normalize(), Math.max(1.5, this.occDist - 0.6));
    }

    if (!this.initialized) {
      this.pos.copy(desired);
      this.vel.set(0, 0, 0);
      this.initialized = true;
    } else {
      const omega = Math.sqrt(stiffness);
      const x = this.pos.clone().sub(desired);
      const acc = x.multiplyScalar(-stiffness).addScaledVector(this.vel, -2 * omega);
      this.vel.addScaledVector(acc, dt);
      this.pos.addScaledVector(this.vel, dt);
    }
    if (this.pos.y < car.position.y + 0.6) this.pos.y = car.position.y + 0.6;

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
