/**
 * Fizyka jazdy: model rowerowy z siłami opon (kąty poślizgu, okrąg tarcia), masą i momentem
 * bezwładności, przenoszeniem ciężaru (nurkowanie / przysiad / przechył), napędem na tył,
 * 6-biegową skrzynią (auto / manual), nitro i kontrolowanym driftem na ręcznym.
 *
 * Nawierzchnia i ściany przychodzą z interfejsu Surface (raycasty po fotogrametrii).
 * Kolizje: wyłącznie przeszkody wyższe niż 2 m nad asfaltem (ściany, mury) – niskie
 * zeskanowane auta, krawężniki i krzaki są ignorowane. Reakcja: ześlizg wzdłuż ściany.
 */
import * as THREE from "three";
import type { CarModel } from "./CarModel";

export interface Controls {
  throttle: number; // 0..1
  brake: number; // 0..1 (S / ↓ – hamulec, na postoju wsteczny)
  steer: number; // -1 (lewo) .. 1 (prawo)
  handbrake: boolean;
  nitro: boolean;
}

export interface CarTelemetry {
  speedKmh: number;
  gear: string;
  rpm: number;
  throttle: number;
  slip: number; // 0..1 – poślizg opon (dźwięk, efekty)
  braking: boolean;
  reversing: boolean;
  grounded: boolean;
  impact: number; // 0..1 – siła ostatniego uderzenia
  scrape: number; // 0..1 – tarcie o ścianę
  nitro: number; // 0..1 – zapas
  nitroActive: boolean;
  manual: boolean;
  shiftEvent: number; // licznik zmian biegu (dla dźwięku)
  liftOff: number; // licznik odjęć gazu przy wysokich obrotach (strzał z wydechu)
  ax: number; // przyspieszenie wzdłużne (m/s²)
  ay: number; // przyspieszenie boczne (m/s²)
}

/** Źródło informacji o nawierzchni i przeszkodach (współrzędne lokalne gry, y = wys. elipsoidalna). */
export interface Surface {
  /** wysokość nawierzchni pod (x,z), promień w dół od fromY (ignoruje to, co wyżej – np. korony drzew) */
  groundHeight(x: number, z: number, fromY: number): number | null;
  /** odległość do przeszkody wzdłuż poziomego promienia (dx,dz) z wysokości y, lub null */
  obstacle(x: number, z: number, y: number, dx: number, dz: number, maxLen: number): number | null;
}

// --- parametry auta (sportowe coupé, RWD) ---
const MASS = 1450;
const INERTIA = 2300;
const CG_FRONT = 1.22; // środek ciężkości -> oś przednia
const CG_REAR = 1.33; // środek ciężkości -> oś tylna
const CG_HEIGHT = 0.48;
const WHEEL_R = 0.34;
const C_FRONT = 95000; // sztywność boczna opon (N/rad)
const C_REAR = 105000;
const MU = 1.25; // przyczepność asfaltu
const MU_HANDBRAKE = 0.38; // zablokowany tył – mała przyczepność boczna
const GEARS = [3.15, 2.18, 1.62, 1.28, 1.04, 0.86];
const REVERSE = 3.0;
const FINAL = 3.55;
const IDLE = 900;
const REDLINE = 7400;
const DRAG = 0.95;
const ROLL_RES = 14;
const G = 9.81;
const OBSTACLE_MIN_HEIGHT = 2.0; // ignoruj wszystko, co niższe niż 2 m nad asfaltem
const LOW_OBSTACLE_MAX = 4.2; // przeszkoda niższa niż tyle (auto, bus, wiata) nie blokuje
const NITRO_FORCE = 6500;

function torque(rpm: number) {
  // krzywa momentu (Nm): szczyt ~4100 obr., łagodny spadek do odcinki
  const x = rpm / 1000;
  return Math.max(120, 330 + 70 * x - 8.5 * x * x);
}

const _e = new THREE.Euler(0, 0, 0, "YXZ");

export class CarController {
  readonly position = new THREE.Vector3();
  /** kurs: 0 = północ (-z), dodatni = w prawo (na wschód) */
  heading = 0;
  readonly velocity = new THREE.Vector3(); // świat, tylko xz
  verticalVel = 0;
  pitch = 0;
  roll = 0;
  steerAngle = 0;
  wheelSpin = 0;
  frozen = false;
  manual = false;
  surface: Surface | null = null;
  /**
   * Czy punkt leży na jezdni (graf ulic OSM). Na jezdni fotogrametria nie blokuje auta:
   * zeskanowane auta/busy na światłach i "kurtyny" pod wiaduktami to artefakty, nie ściany.
   */
  onRoad: ((x: number, z: number) => boolean) | null = null;
  telemetry: CarTelemetry = {
    speedKmh: 0, gear: "N", rpm: IDLE, throttle: 0, slip: 0, braking: false, reversing: false, grounded: false,
    impact: 0, scrape: 0, nitro: 1, nitroActive: false, manual: false, shiftEvent: 0, liftOff: 0, ax: 0, ay: 0,
  };

  // stan dynamiki w układzie auta
  private vx = 0; // wzdłużnie (+ do przodu)
  private vy = 0; // bocznie (+ w prawo)
  private yawRate = 0;
  private gear = 1; // 1..6, -1 = R
  private shiftTimer = 0;
  private rpm = IDLE;
  private lastThrottle = 0;
  private ax = 0;
  private ay = 0;
  // zawieszenie (wizualne)
  private suspPitch = 0;
  private suspPitchVel = 0;
  private suspRoll = 0;
  private suspRollVel = 0;
  // nawierzchnia
  private frame = 0;
  private latCache: [number | null, number | null] = [null, null];
  private lostTime = 0;
  private lastGroundY = 0;
  /** wygładzona wysokość nawierzchni */
  private roadY = 0;
  private wallHits: { d: number; side: number; frame: number }[] = [];

  constructor(public model: CarModel) {}

  forward(out = new THREE.Vector3()) {
    return out.set(Math.sin(this.heading), 0, -Math.cos(this.heading));
  }
  right(out = new THREE.Vector3()) {
    return out.set(Math.cos(this.heading), 0, Math.sin(this.heading));
  }

  /**
   * Niewidzialna granica obszaru gry: ustawia auto na krawędzi (px, pz) i gasi prędkość skierowaną
   * na zewnątrz (nx, nz = normalna do środka). Zwraca prędkość uderzenia (m/s).
   */
  wall(px: number, pz: number, nx: number, nz: number) {
    const s = Math.sin(this.heading), c = Math.cos(this.heading);
    // prędkość w świecie: przód (s, -c) * vx + prawo (c, s) * vy
    let wx = s * this.vx + c * this.vy;
    let wz = -c * this.vx + s * this.vy;
    const into = wx * nx + wz * nz; // < 0 = jedzie na zewnątrz
    const hit = Math.max(0, -into);
    if (into < 0) {
      // odbicie z dużą utratą energii + tarcie o "ścianę"
      wx -= nx * into * 1.25;
      wz -= nz * into * 1.25;
      wx *= 0.85;
      wz *= 0.85;
      this.vx = wx * s - wz * c;
      this.vy = wx * c + wz * s;
      this.yawRate *= 0.5;
    }
    this.position.x = px + nx * 0.3;
    this.position.z = pz + nz * 0.3;
    return hit;
  }

  teleport(x: number, y: number, z: number, heading: number) {
    this.position.set(x, y, z);
    this.lastGroundY = y;
    this.roadY = y;
    this.latCache = [null, null];
    this.heading = heading;
    this.velocity.set(0, 0, 0);
    this.vx = this.vy = this.yawRate = 0;
    this.verticalVel = 0;
    this.steerAngle = 0;
    this.gear = 1;
    this.rpm = IDLE;
    this.pitch = this.roll = 0;
    this.suspPitch = this.suspRoll = this.suspPitchVel = this.suspRollVel = 0;
    Object.assign(this.telemetry, { speedKmh: 0, gear: "N", rpm: IDLE, slip: 0, braking: false, reversing: false, ax: 0, ay: 0, scrape: 0 });
    this.syncModel();
  }

  shiftUp() {
    if (!this.manual) return;
    if (this.gear === -1) this.gear = 1;
    else if (this.gear < 6) this.gear++;
    this.shiftTimer = 0.15;
    this.telemetry.shiftEvent++;
  }
  shiftDown() {
    if (!this.manual) return;
    if (this.gear > 1) this.gear--;
    else if (this.gear === 1 && Math.abs(this.vx) < 1.5) this.gear = -1;
    this.shiftTimer = 0.12;
    this.telemetry.shiftEvent++;
  }

  update(dt: number, c: Controls) {
    const tel = this.telemetry;
    tel.impact = Math.max(0, tel.impact - dt * 2.5);
    tel.scrape = Math.max(0, tel.scrape - dt * 3);
    tel.manual = this.manual;
    if (this.frozen) {
      this.velocity.set(0, 0, 0);
      this.vx = this.vy = this.yawRate = 0;
      tel.speedKmh = 0;
      tel.slip = 0;
      this.rpm += ((c.throttle > 0 ? 3500 : IDLE) - this.rpm) * Math.min(1, dt * 4);
      tel.rpm = this.rpm;
      tel.throttle = c.throttle;
      this.syncModel();
      return;
    }

    // ---- automatyczny wybór kierunku jazdy ----
    const speed = Math.abs(this.vx);
    if (!this.manual) {
      if (c.brake > 0 && c.throttle === 0 && speed < 0.8 && this.gear !== -1) this.gear = -1;
      if (c.throttle > 0 && this.gear === -1 && this.vx > -0.8) this.gear = 1;
    }
    const reverse = this.gear === -1;
    // na wstecznym "S" jest gazem, a "W" hamulcem
    const drive = reverse ? c.brake : c.throttle;
    const brakeIn = reverse ? c.throttle : c.brake;

    // ---- obroty silnika ----
    const ratio = (reverse ? REVERSE : GEARS[this.gear - 1]) * FINAL;
    const wheelRpm = (Math.abs(this.vx) / WHEEL_R) * (60 / (2 * Math.PI));
    let targetRpm = Math.max(IDLE, wheelRpm * ratio);
    // ruszanie: sprzęgło trzyma wyższe obroty
    if (speed < 6 && drive > 0) targetRpm = Math.max(targetRpm, 2600 + drive * 1800);
    if (this.shiftTimer > 0) targetRpm *= 0.92;
    this.rpm += (Math.min(REDLINE + 150, targetRpm) - this.rpm) * Math.min(1, dt * (this.shiftTimer > 0 ? 18 : 10));

    if (!this.manual && !reverse && this.shiftTimer <= 0) {
      if (this.rpm > REDLINE - 250 && this.gear < 6) {
        this.gear++;
        this.shiftTimer = 0.18;
        tel.shiftEvent++;
      } else if (this.gear > 1 && wheelRpm * GEARS[this.gear - 2] * FINAL < REDLINE - 1600 && this.rpm < 3000) {
        this.gear--;
        this.shiftTimer = 0.12;
        tel.shiftEvent++;
      }
    }
    this.shiftTimer = Math.max(0, this.shiftTimer - dt);
    // strzał z wydechu przy odjęciu gazu na wysokich obrotach
    if (this.lastThrottle > 0.6 && drive < 0.1 && this.rpm > 4200) tel.liftOff++;
    this.lastThrottle = drive;

    // ---- siły wzdłużne ----
    let engineForce = 0;
    if (drive > 0 && this.shiftTimer <= 0 && this.rpm < REDLINE) {
      engineForce = (torque(this.rpm) * ratio * 0.88 * drive) / WHEEL_R;
    }
    const nitroOn = c.nitro && tel.nitro > 0.01 && drive > 0 && !reverse;
    if (nitroOn) {
      engineForce += NITRO_FORCE;
      tel.nitro = Math.max(0, tel.nitro - dt * 0.22);
    } else {
      tel.nitro = Math.min(1, tel.nitro + dt * 0.05);
    }
    tel.nitroActive = nitroOn;
    if (reverse) engineForce = -engineForce;
    const dirSign = Math.sign(this.vx) || (reverse ? -1 : 1);
    const brakeForce = speed < 0.3 ? 0 : brakeIn * MASS * 12.5 * dirSign;
    // ręczny z gazem = palenie gumy (prawie bez hamowania), bez gazu = wytracanie prędkości
    const handbrakeForce = c.handbrake && speed > 0.3 ? MASS * (drive > 0 ? 0.5 : 3.0) * dirSign : 0;
    const engineBrake = drive === 0 && speed > 0.3 ? (this.rpm / REDLINE) * 1800 * dirSign : 0;
    const resist = DRAG * this.vx * Math.abs(this.vx) + ROLL_RES * this.vx;
    const slope = MASS * G * Math.sin(this.pitch); // pod górę zwalnia

    // ---- przenoszenie ciężaru ----
    const L = CG_FRONT + CG_REAR;
    const wFront = Math.max(MASS * G * 0.2, (MASS * G * CG_REAR) / L - (MASS * this.ax * CG_HEIGHT) / L);
    const wRear = Math.max(MASS * G * 0.2, (MASS * G * CG_FRONT) / L + (MASS * this.ax * CG_HEIGHT) / L);

    // ---- skręt (mniejszy kąt przy prędkości) ----
    // przy prędkości mniejszy kąt skrętu – precyzja na szybkich prostych
    const maxSteer = 0.56 / (1 + Math.abs(this.vx) / 15) + 0.05;
    const target = c.steer * maxSteer;
    this.steerAngle += (target - this.steerAngle) * Math.min(1, dt * (c.steer === 0 ? 6.5 : 4.6));

    // ---- integracja w podkrokach (stabilność sił opon) ----
    const steps = 4;
    const h = dt / steps;
    let slipR = 0;
    const rearMu = c.handbrake ? MU_HANDBRAKE : MU;
    const tractionMax = rearMu * wRear;
    // kontrola trakcji: bez ręcznego napęd nie przekracza ~80% przyczepności (brak buksowania przy ruszaniu)
    const tcLimit = c.handbrake ? tractionMax : tractionMax * 0.8;
    const fDrive = THREE.MathUtils.clamp(engineForce, -tcLimit, tcLimit);
    const wheelspin = c.handbrake && Math.abs(engineForce) > tractionMax * 1.02 && speed > 4;
    // okrąg tarcia: napęd zjada przyczepność boczną tyłu
    // okrąg tarcia; przy małej prędkości tył zawsze trzyma się drogi (bez zarzucania przy starcie)
    const lowSpeedGrip = c.handbrake ? 0.08 : THREE.MathUtils.lerp(0.9, 0.35, Math.min(1, speed / 25));
    const rearCap = Math.sqrt(Math.max((tractionMax * lowSpeedGrip) ** 2, tractionMax ** 2 - fDrive * fDrive));
    for (let i = 0; i < steps; i++) {
      const absVx = Math.max(Math.abs(this.vx), 0.5);
      const delta = this.steerAngle;
      const alphaF = Math.atan2(this.vy + CG_FRONT * this.yawRate, absVx) - delta * Math.sign(this.vx || 1);
      const alphaR = Math.atan2(this.vy - CG_REAR * this.yawRate, absVx);
      const fyf = THREE.MathUtils.clamp(-C_FRONT * alphaF, -MU * wFront, MU * wFront);
      const fyr = THREE.MathUtils.clamp(-C_REAR * alphaR, -rearCap, rearCap);
      slipR = Math.max(Math.abs(alphaR), wheelspin ? 0.25 : 0);

      const fx = fDrive - brakeForce - handbrakeForce - engineBrake - resist - slope;
      const axLocal = fx / MASS + this.vy * this.yawRate;
      const ayLocal = (fyf * Math.cos(delta) + fyr) / MASS - this.vx * this.yawRate;
      const yawAcc = (CG_FRONT * fyf * Math.cos(delta) - CG_REAR * fyr) / INERTIA;

      const prevVx = this.vx;
      this.vx += axLocal * h;
      // hamowanie nie odwraca kierunku jazdy
      if (prevVx !== 0 && Math.sign(prevVx) !== Math.sign(this.vx) && Math.abs(fDrive) < 1) this.vx = 0;
      this.vy += ayLocal * h;
      this.yawRate += yawAcc * h;

      // niskie prędkości: model kinematyczny (stabilne manewry)
      if (Math.abs(this.vx) < 3 && !c.handbrake) {
        const k = 1 - Math.abs(this.vx) / 3;
        const kinYaw = (this.vx / L) * Math.tan(delta);
        this.yawRate = this.yawRate * (1 - k) + kinYaw * k;
        this.vy *= 1 - k * 0.5;
      }
      // asystent stabilności (arcade): bez ręcznego auto trzyma się drogi jak przyklejone –
      // odbiór obrotu dąży do toru kinematycznego ograniczonego przyczepnością, poślizg boczny jest tłumiony
      if (!c.handbrake) {
        const kin = (this.vx / L) * Math.tan(delta);
        const maxYaw = (MU * G * 1.38) / Math.max(3, Math.abs(this.vx));
        const target = THREE.MathUtils.clamp(kin, -maxYaw, maxYaw);
        const k = 1 - Math.exp(-14 * h);
        this.yawRate += (target - this.yawRate) * k;
        this.vy *= Math.exp(-17 * h);
        this.yawRate *= 1 - 0.4 * h;
      } else {
        // ręczny: tył traci przyczepność, auto zachowuje pęd i obrót – długie poślizgi bokiem
        // i pełne 360° (bączki) przy Spacja + A/D + W; bez skrętu obrót powoli wygasa
        const spinTarget = c.steer !== 0 ? c.steer * (1.5 + 1.3 * drive) * Math.min(1, 0.35 + Math.abs(this.vx) / 6 + drive) : this.yawRate * 0.96;
        this.yawRate += (spinTarget - this.yawRate) * (1 - Math.exp(-2.2 * h));
        this.vy *= Math.exp(-0.45 * h);
      }
      this.heading += this.yawRate * h;
      this.ax += (axLocal - this.ax) * Math.min(1, h * 10);
      this.ay += (ayLocal + this.vx * this.yawRate - this.ay) * Math.min(1, h * 10);
    }
    if (speed < 0.05 && drive === 0) {
      this.vx = this.vy = this.yawRate = 0;
    }

    // ---- prędkość w świecie ----
    const fwd = this.forward(new THREE.Vector3());
    const rgt = this.right(new THREE.Vector3());
    this.velocity.copy(fwd).multiplyScalar(this.vx).addScaledVector(rgt, this.vy);

    this.collide(dt);
    this.position.addScaledVector(this.velocity, dt);
    this.followGround(dt);
    this.updateSuspension(dt);

    // ---- telemetria ----
    const kmh = Math.abs(this.vx) * 3.6;
    tel.speedKmh = kmh;
    tel.rpm = this.rpm;
    tel.throttle = drive;
    tel.gear = reverse ? "R" : kmh < 1 && drive === 0 && !this.manual ? "N" : String(this.gear);
    tel.braking = brakeIn > 0 && speed > 0.3;
    tel.reversing = reverse;
    tel.ax = this.ax;
    tel.ay = this.ay;
    tel.slip = speed > 3 ? Math.min(1, (slipR > 0.2 ? slipR : 0) + Math.abs(this.vy) / 5 + (c.handbrake ? 0.35 : 0) + (tel.braking && kmh > 60 ? 0.15 : 0)) : 0;

    this.wheelSpin += (this.vx * dt) / WHEEL_R;
    this.syncModel();
  }

  /**
   * Kolizje: poziomy promień na wysokości asfalt + 2.2 m. Niskie bryły fotogrametrii
   * (zeskanowane auta 1.2–1.6 m, krawężniki, krzaki) są pod promieniem, więc nie blokują.
   * Normalna ściany szacowana z dwóch trafień (lewy/prawy narożnik), reakcja = ześlizg.
   */
  private collide(dt: number) {
    const surf = this.surface;
    if (!surf) return;
    const speed = this.velocity.length();
    if (speed < 0.4) return;
    const dir = this.velocity.clone().normalize();
    const halfL = this.model.length / 2;
    const halfW = this.model.width / 2;
    const y = this.lastGroundY + OBSTACLE_MIN_HEIGHT + 0.2;
    const len = halfL + 0.5 + speed * dt * 2.5;
    // na jezdni (i tuż przed autem też jezdnia) – bez kolizji z fotogrametrią
    if (this.onRoad && this.onRoad(this.position.x, this.position.z) && this.onRoad(this.position.x + dir.x * len, this.position.z + dir.z * len)) {
      this.wallHits = [];
      return;
    }
    // 3 promienie rotacyjnie (środek, lewy, prawy) – 1 na klatkę
    const sides = [0, -0.9, 0.9];
    const side = sides[this.frame % 3];
    const ox = this.position.x - dir.z * side * halfW;
    const oz = this.position.z + dir.x * side * halfW;
    const d = surf.obstacle(ox, oz, y, dir.x, dir.z, len);
    this.wallHits = this.wallHits.filter((w) => this.frame - w.frame < 4 && w.side !== side);
    if (d === null) return;
    // wysokość przeszkody: pierwsze trafienie z góry tuż za punktem uderzenia.
    // Niskie bryły (zeskanowane auta, busy, wiaty – do ~4 m) przepuszczamy, ściany budynków nie.
    const hx = ox + dir.x * (d + 0.4), hz = oz + dir.z * (d + 0.4);
    const top = surf.groundHeight(hx, hz, this.lastGroundY + 40);
    if (top !== null && top - this.lastGroundY < LOW_OBSTACLE_MAX) return;
    this.wallHits.push({ d, side, frame: this.frame });

    // normalna: z dwóch trafień na różnych bokach -> kierunek ściany; inaczej przeciwnie do ruchu
    const n = new THREE.Vector3(-dir.x, 0, -dir.z);
    const l = this.wallHits.find((w) => w.side < 0);
    const r = this.wallHits.find((w) => w.side > 0);
    if (l && r) {
      // styczna ściany w układzie (wzdłuż ruchu, w poprzek)
      const t = new THREE.Vector2(r.d - l.d, (r.side - l.side) * halfW);
      const tn = new THREE.Vector2(-t.y, t.x).normalize();
      if (tn.x > 0) tn.negate();
      // (wzdłuż, w poprzek) -> świat; "w poprzek" = (-dir.z, dir.x)
      n.set(dir.x * tn.x - dir.z * tn.y, 0, dir.z * tn.x + dir.x * tn.y).normalize();
    } else if (side !== 0) {
      n.add(new THREE.Vector3(dir.z * side, 0, -dir.x * side).multiplyScalar(0.7)).normalize();
    }
    const vn = this.velocity.dot(n);
    if (vn < 0) {
      // ześlizg: usuń składową w ścianę, zachowaj styczną (z tarciem)
      const hard = Math.min(1, -vn / speed); // 1 = czołowo
      this.velocity.addScaledVector(n, -vn * 1.08);
      this.velocity.multiplyScalar(1 - 0.35 * hard - 0.05);
      const tel = this.telemetry;
      tel.impact = Math.max(tel.impact, Math.min(1, (-vn / 16) * hard + 0.05));
      tel.scrape = Math.min(1, speed / 20);
      const fwd = this.forward(new THREE.Vector3());
      const rgt = this.right(new THREE.Vector3());
      this.vx = this.velocity.dot(fwd);
      this.vy = this.velocity.dot(rgt);
      this.yawRate *= 0.6;
    }
    this.position.addScaledVector(n, Math.max(0, Math.min(0.6, len - d)) * 0.9);
  }

  /**
   * Śledzenie nawierzchni z wygładzaniem: siatka fotogrametrii ma drobne garby (szum skanu,
   * resztki zeskanowanych aut, pasy), więc:
   *  - próbki na długiej bazie (±3.2 m wzdłuż, ±1.4 m w poprzek) zamiast pod samymi kołami,
   *  - odrzucanie próbek odstających > 0.45 m od płaszczyzny, po której auto właśnie jedzie,
   *  - filtr wysokości i pochylenia (zawieszenie "połyka" drobne nierówności, podjazdy zostają).
   */
  private followGround(dt: number) {
    const surf = this.surface;
    if (!surf) return;
    this.frame++;
    const fwd = this.forward(new THREE.Vector3());
    const rgt = this.right(new THREE.Vector3());
    const B = 3.2, T = 1.4, TOL = 0.45;
    const top = this.position.y + 2.5;
    const tp = Math.tan(this.pitch), tr = Math.tan(this.roll);
    const sample = (fo: number, ri: number, tol: number) => {
      const x = this.position.x + fwd.x * fo + rgt.x * ri;
      const z = this.position.z + fwd.z * fo + rgt.z * ri;
      const h = surf.groundHeight(x, z, top);
      if (h === null) return null;
      const pred = this.roadY + fo * tp + ri * tr;
      return Math.abs(h - pred) < tol ? h : null;
    };
    const front = sample(B, 0, TOL);
    const rear = sample(-B, 0, TOL);
    const center = sample(0, 0, TOL);
    // boczne próbki naprzemiennie (przechył zmienia się wolno)
    if (this.frame % 2 === 0) this.latCache[0] = sample(0, -T, TOL);
    else this.latCache[1] = sample(0, T, TOL);

    const valid = [front, rear, center].filter((v): v is number => v !== null);
    this.telemetry.grounded = valid.length > 0;
    if (!valid.length) {
      // dłużej bez pasujących próbek (zmiana kafelka, krawędź) – zsynchronizuj bez filtra
      this.lostTime += dt;
      if (this.lostTime > 0.4) {
        const h = surf.groundHeight(this.position.x, this.position.z, this.position.y + 2.5);
        if (h !== null) {
          this.position.y = this.roadY = this.lastGroundY = h;
          this.lostTime = 0;
          return;
        }
      }
      this.verticalVel = Math.max(-4, this.verticalVel - G * dt);
      if (this.position.y > this.lastGroundY - 3) this.position.y += this.verticalVel * dt;
      return;
    }
    this.lostTime = 0;

    // wysokość pod środkiem auta: płaszczyzna przód-tył + próbka środkowa
    let targetY: number;
    if (front !== null && rear !== null) targetY = center !== null ? (front + rear) * 0.25 + center * 0.5 : (front + rear) / 2;
    else if (center !== null) targetY = center;
    else targetY = (front ?? rear)! - (front !== null ? B : -B) * tp;

    // filtr nawierzchni (jak zawieszenie): drobne garby są tłumione, wzniesienia śledzone
    this.roadY += (targetY - this.roadY) * (1 - Math.exp(-dt * 7));
    if (this.roadY < this.position.y - 0.4) {
      this.verticalVel -= G * dt;
      this.position.y = Math.max(this.roadY, this.position.y + this.verticalVel * dt);
      if (this.position.y <= this.roadY) this.verticalVel = 0;
    } else {
      this.verticalVel = 0;
      this.position.y = this.roadY;
    }
    this.lastGroundY = this.roadY;

    if (front !== null && rear !== null) {
      const targetPitch = THREE.MathUtils.clamp(Math.atan2(front - rear, 2 * B), -0.35, 0.35);
      this.pitch += (targetPitch - this.pitch) * (1 - Math.exp(-dt * 4));
    }
    const l = this.latCache[0], r = this.latCache[1];
    const targetRoll = l !== null && r !== null ? THREE.MathUtils.clamp(Math.atan2(r - l, 2 * T), -0.1, 0.1) : 0;
    this.roll += (targetRoll - this.roll) * (1 - Math.exp(-dt * 3));
  }

  /** sprężyna-tłumik nadwozia: nurkowanie przy hamowaniu, przysiad przy gazie, przechył w zakręcie */
  private updateSuspension(dt: number) {
    const kSpring = 120, damp = 14;
    const pitchTarget = THREE.MathUtils.clamp(-this.ax * 0.0075, -0.075, 0.06);
    const rollTarget = THREE.MathUtils.clamp(this.ay * 0.0085, -0.085, 0.085);
    this.suspPitchVel += ((pitchTarget - this.suspPitch) * kSpring - this.suspPitchVel * damp) * dt;
    this.suspPitch += this.suspPitchVel * dt;
    this.suspRollVel += ((rollTarget - this.suspRoll) * kSpring - this.suspRollVel * damp) * dt;
    this.suspRoll += this.suspRollVel * dt;
  }

  private syncModel() {
    const m = this.model;
    m.root.position.copy(this.position);
    _e.set(this.pitch, -this.heading, this.roll, "YXZ");
    m.root.quaternion.setFromEuler(_e);
    // hamowanie (suspPitch > 0) -> nos w dół; zakręt w prawo -> przechył na lewo
    m.body.rotation.set(-this.suspPitch, 0, this.suspRoll);
    m.body.position.y = m.bodyBaseY - Math.abs(this.suspPitch) * 0.6;
    for (const w of m.wheels) {
      w.spin.rotation.x = -this.wheelSpin;
      w.pivot.rotation.y = w.front ? -this.steerAngle : 0;
    }
    m.setBrake(this.telemetry.braking, this.telemetry.reversing);
  }
}
