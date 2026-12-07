/**
 * Proceduralne sportowe coupé (Three.js -> glTF -> Cesium Model).
 * Niska, szeroka klinowa sylwetka, przetłoczenia maski, splitter, progi, wloty powietrza,
 * dyfuzor z żebrami, spojler, 4 felgi z tarczami i zaciskami (przednie skrętne),
 * reflektory i tylna listwa LED, lakier PBR (metallic 0.85, roughness 0.2), przyciemniane szyby.
 *
 * Układ: x = w prawo, y = w górę, z = do tyłu (przód auta = -z).
 * Węzły sterowane w Cesium: car_body, wheel_pivot_N, wheel_spin_N, brake_on, reverse_on, head_on.
 */
import * as THREE from "three";

export interface CarModel {
  root: THREE.Group;
  body: THREE.Group;
  bodyBaseY: number;
  wheels: { pivot: THREE.Group; spin: THREE.Group; front: boolean; left: boolean }[];
  setColor(hex: string): void;
  readonly paintColor: string;
  setBrake(on: boolean, reverse: boolean): void;
  setHeadlights(on: boolean): void;
  setBlinkers(left: boolean, right: boolean): void;
  wheelBase: number;
  track: number;
  length: number;
  width: number;
}

const FRONT_AXLE = -1.32;
const REAR_AXLE = 1.33;
const WHEEL_R = 0.34;
const WIDTH = 1.98;
const CABIN_W = WIDTH - 0.5;
const CABIN_BEVEL = 0.05;
const CABIN_TAPER = 0.2;

/** profil boczny: (u = wzdłuż, ujemne = przód; v = wysokość) */
function bodyProfile(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-2.24, 0.2);
  s.quadraticCurveTo(-2.33, 0.26, -2.32, 0.4); // zderzak
  s.quadraticCurveTo(-2.28, 0.55, -2.1, 0.6); // nos
  s.lineTo(-1.0, 0.8); // maska (klin)
  s.quadraticCurveTo(-0.9, 0.83, -0.82, 0.84);
  s.lineTo(1.7, 0.9); // linia boczna / pokrywa silnika
  s.quadraticCurveTo(2.2, 0.92, 2.27, 0.84); // kaczy ogon
  s.lineTo(2.3, 0.5);
  s.quadraticCurveTo(2.28, 0.26, 2.18, 0.22);
  // nadkola
  s.lineTo(REAR_AXLE + 0.43, 0.22);
  s.absarc(REAR_AXLE, 0.26, 0.43, -0.1, Math.PI + 0.1, false);
  s.lineTo(FRONT_AXLE + 0.43, 0.22);
  s.absarc(FRONT_AXLE, 0.26, 0.43, -0.1, Math.PI + 0.1, false);
  s.lineTo(-2.24, 0.2);
  return s;
}

function cabinProfile(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.88, 0.82);
  s.quadraticCurveTo(-0.3, 1.14, 0.12, 1.2); // przednia szyba
  s.quadraticCurveTo(0.6, 1.23, 1.0, 1.17); // dach
  s.quadraticCurveTo(1.55, 1.06, 1.92, 0.9); // fastback
  s.lineTo(-0.88, 0.82);
  return s;
}

/** wyciągnięcie profilu na szerokość + zwężenie nosa/ogona i "tumblehome" (węższa góra) */
function extrudeProfile(shape: THREE.Shape, width: number, topTaper: number, yRef: number, yTop: number, bevel = 0.06) {
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 4, curveSegments: 14, steps: 1 });
  g.translate(0, 0, -width / 2);
  const p = g.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i), v = p.getY(i), w = p.getZ(i);
    const endTaper = 1 - 0.09 * THREE.MathUtils.smoothstep(Math.abs(u), 1.6, 2.35);
    const top = 1 - topTaper * THREE.MathUtils.clamp((v - yRef) / (yTop - yRef), 0, 1);
    p.setZ(i, w * endTaper * top);
  }
  g.rotateY(-Math.PI / 2); // u -> z (przód = -z), szerokość -> x
  g.computeVertexNormals();
  return g;
}

/** połowa szerokości kabiny na wysokości v (zgodnie z extrudeProfile) */
function cabinHalf(v: number) {
  return (CABIN_W / 2 + CABIN_BEVEL) * (1 - CABIN_TAPER * THREE.MathUtils.clamp((v - 0.82) / 0.4, 0, 1));
}

function box(w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  return m;
}

export function createCarModel(color = "#c8102e"): CarModel {
  const root = new THREE.Group();
  root.name = "car";
  const body = new THREE.Group();
  body.name = "car_body";
  root.add(body);

  const paint = new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness: 0.2 });
  const glass = new THREE.MeshStandardMaterial({ color: "#070b11", metalness: 0.9, roughness: 0.06, side: THREE.DoubleSide });
  const carbon = new THREE.MeshStandardMaterial({ color: "#141518", metalness: 0.3, roughness: 0.45 });
  const trim = new THREE.MeshStandardMaterial({ color: "#0c0c0e", metalness: 0.1, roughness: 0.7 });
  const chrome = new THREE.MeshStandardMaterial({ color: "#d9dce1", metalness: 1, roughness: 0.15 });
  const tyreMat = new THREE.MeshStandardMaterial({ color: "#151515", metalness: 0, roughness: 0.92 });
  const rimMat = new THREE.MeshStandardMaterial({ color: "#2b2e33", metalness: 0.9, roughness: 0.28 });
  const discMat = new THREE.MeshStandardMaterial({ color: "#8a8d92", metalness: 0.95, roughness: 0.35 });
  const caliperMat = new THREE.MeshStandardMaterial({ color: "#f2c200", metalness: 0.4, roughness: 0.35 });
  const ledWhite = new THREE.MeshBasicMaterial({ color: "#eaf6ff" });
  const ledRedOff = new THREE.MeshBasicMaterial({ color: "#4a080c" }); // zgaszone wnętrze lampy (ciemne – obrys i stop są wyraźne)
  const ledRed = new THREE.MeshBasicMaterial({ color: "#ff3a44" });
  // światła pozycyjne: delikatnie świecący obrys kształtu lampy (zawsze włączony)
  const ledRedGlow = new THREE.MeshBasicMaterial({ color: "#b3121c" });
  const outline = (w: number, h: number, t: number, mat: THREE.Material) => {
    const g = new THREE.Group();
    g.add(
      box(w + t, t, 0.006, mat, 0, h / 2, 0),
      box(w + t, t, 0.006, mat, 0, -h / 2, 0),
      box(t, h - t, 0.006, mat, -w / 2, 0, 0),
      box(t, h - t, 0.006, mat, w / 2, 0, 0),
    );
    return g;
  };
  const ledAmber = new THREE.MeshBasicMaterial({ color: "#ff9d1a" });
  const ledAmberOn = new THREE.MeshBasicMaterial({ color: "#ffc23d" });

  // ---- nadwozie ----
  const surfaceRay = new THREE.Raycaster();
  const surfaceMeshes: THREE.Mesh[] = [];
  /** ustawia obiekt na zewnętrznej powierzchni nadwozia (przód: side = -1, tył: +1) */
  const placeOn = <T extends THREE.Object3D>(obj: T, x: number, y: number, side: -1 | 1, offset = 0.008): T => {
    surfaceRay.set(new THREE.Vector3(x, y, side * 4), new THREE.Vector3(0, 0, -side));
    const hit = surfaceRay.intersectObjects(surfaceMeshes, false)[0];
    const p = hit ? hit.point.clone() : new THREE.Vector3(x, y, side * 2.35);
    const n = hit?.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : new THREE.Vector3(0, 0, side);
    if (n.z * side < 0) n.negate();
    obj.position.copy(p).addScaledVector(n, offset);
    obj.lookAt(obj.position.clone().add(n));
    return obj;
  };
  const stick = (obj: THREE.Object3D, x: number, y: number, side: -1 | 1, offset = 0.008) => body.add(placeOn(obj, x, y, side, offset));
  const shell = new THREE.Mesh(extrudeProfile(bodyProfile(), WIDTH - 0.12, 0.07, 0.45, 0.92), paint);
  shell.castShadow = true;
  body.add(shell);
  shell.updateMatrixWorld(true);
  surfaceMeshes.push(shell);
  // szklarnia z ciemnego, przyciemnianego szkła (przednia, boczne i tylna szyba)
  const cabin = new THREE.Mesh(extrudeProfile(cabinProfile(), CABIN_W, CABIN_TAPER, 0.82, 1.22, CABIN_BEVEL), glass);
  cabin.castShadow = true;
  body.add(cabin);
  // lakierowany dach + słupki A i C (na zewnątrz szkła)
  const roofW = cabinHalf(1.2) * 2 + 0.01;
  body.add(box(roofW, 0.03, 0.95, paint, 0, 1.245, 0.56));
  for (const sx of [-1, 1]) {
    body.add(box(0.05, 0.05, 0.5, paint, sx * (cabinHalf(1.05) + 0.005), 1.03, -0.36, -0.68, 0, sx * 0.12));
    body.add(box(0.05, 0.05, 0.62, paint, sx * (cabinHalf(1.05) + 0.005), 1.06, 1.38, 0.42, 0, sx * 0.12));
    body.add(box(0.025, 0.035, 2.2, chrome, sx * (cabinHalf(0.89) + 0.01), 0.885, 0.42));
  }

  // przetłoczenia i wloty na masce
  for (const sx of [-1, 1]) body.add(box(0.05, 0.03, 1.15, paint, sx * 0.36, 0.72, -1.45, -0.17, 0, 0));
  for (const sx of [-1, 1]) body.add(box(0.28, 0.02, 0.32, trim, sx * 0.2, 0.755, -1.2, -0.17, 0, 0));

  // splitter, grill, boczne wloty zderzaka
  body.add(box(WIDTH - 0.2, 0.05, 0.3, carbon, 0, 0.19, -2.2));
  stick(box(1.0, 0.16, 0.02, trim, 0, 0, 0), 0, 0.33, -1);
  for (const sx of [-1, 1]) stick(box(0.3, 0.14, 0.02, trim, 0, 0, 0), sx * 0.7, 0.33, -1);

  // progi, boczne wloty, lusterka, linie drzwi
  for (const sx of [-1, 1]) {
    body.add(box(0.07, 0.1, 1.85, carbon, sx * (WIDTH / 2 - 0.02), 0.25, 0.0));
    body.add(box(0.04, 0.2, 0.45, trim, sx * (WIDTH / 2 - 0.035), 0.55, 0.78, 0, 0, sx * 0.08));
    body.add(box(0.2, 0.09, 0.14, paint, sx * 0.92, 0.95, -0.55));
    body.add(box(0.12, 0.025, 0.05, trim, sx * 0.83, 0.93, -0.55));
    body.add(box(0.005, 0.42, 0.006, trim, sx * (WIDTH / 2 - 0.045), 0.6, -0.65));
    body.add(box(0.005, 0.42, 0.006, trim, sx * (WIDTH / 2 - 0.045), 0.62, 0.62));
    body.add(box(0.012, 0.03, 0.16, chrome, sx * (WIDTH / 2 - 0.035), 0.78, 0.38));
  }

  // dyfuzor z żebrami + 4 końcówki wydechu
  body.add(box(WIDTH - 0.3, 0.16, 0.34, carbon, 0, 0.22, 2.18, -0.25, 0, 0));
  for (let i = -3; i <= 3; i++) body.add(box(0.025, 0.14, 0.32, carbon, i * 0.18, 0.2, 2.2, -0.25, 0, 0));
  for (const sx of [-1, 1])
    for (const k of [0, 1]) {
      const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.14, 16), chrome);
      ex.rotation.x = Math.PI / 2;
      ex.position.set(sx * (0.42 + k * 0.12), 0.27, 2.37);
      body.add(ex);
    }

  // spojler na podporach
  body.add(box(1.7, 0.03, 0.26, carbon, 0, 1.1, 2.0, -0.08, 0, 0));
  for (const sx of [-1, 1]) {
    body.add(box(0.03, 0.2, 0.08, carbon, sx * 0.55, 1.0, 2.0));
    body.add(box(0.02, 0.12, 0.3, carbon, sx * 0.86, 1.1, 2.0));
  }

  // ---- światła (przyklejone do powierzchni zderzaków, nie wewnątrz bryły) ----
  for (const sx of [-1, 1]) {
    // reflektor soczewkowy: przyciemniona obudowa, soczewka, listwa LED (DRL), kierunkowskaz
    stick(box(0.46, 0.12, 0.02, glass, 0, 0, 0), sx * 0.64, 0.53, -1);
    const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 20), chrome);
    lens.rotation.x = Math.PI / 2;
    const lensHolder = new THREE.Group();
    lensHolder.add(lens);
    stick(lensHolder, sx * 0.56, 0.52, -1, 0.012);
    const lens2 = lensHolder.clone();
    stick(lens2, sx * 0.72, 0.52, -1, 0.012);
    stick(box(0.44, 0.018, 0.012, ledWhite, 0, 0, 0), sx * 0.64, 0.585, -1, 0.012);
    stick(box(0.08, 0.02, 0.012, ledAmber, 0, 0, 0), sx * 0.86, 0.53, -1, 0.012);
    // tylna lampa LED (pozycyjna – stonowana czerwień)
    stick(box(0.42, 0.09, 0.02, ledRedOff, 0, 0, 0), sx * 0.62, 0.72, 1);
    stick(outline(0.42, 0.09, 0.014, ledRedGlow), sx * 0.62, 0.72, 1, 0.024);
  }
  stick(box(WIDTH - 0.5, 0.025, 0.015, ledRedOff, 0, 0, 0), 0, 0.8, 1);
  // cienka listwa pozycyjna przez całą szerokość (słabe świecenie)
  stick(box(WIDTH - 0.56, 0.008, 0.006, ledRedGlow, 0, 0, 0), 0, 0.8, 1, 0.02);

  const brakeOn = new THREE.Group();
  brakeOn.name = "brake_on";
  for (const sx of [-1, 1]) brakeOn.add(placeOn(box(0.43, 0.095, 0.012, ledRed, 0, 0, 0), sx * 0.62, 0.72, 1, 0.014));
  brakeOn.add(placeOn(box(WIDTH - 0.5, 0.03, 0.012, ledRed, 0, 0, 0), 0, 0.8, 1, 0.012));
  // trzecie światło stopu: środek tylnej krawędzi dachu, nad szybą (nie na spojlerze)
  body.add(box(0.4, 0.034, 0.04, ledRedOff, 0, 1.25, 1.03));
  brakeOn.add(box(0.36, 0.022, 0.006, ledRed, 0, 1.25, 1.053));
  const reverseOn = new THREE.Group();
  reverseOn.name = "reverse_on";
  for (const sx of [-1, 1]) reverseOn.add(placeOn(box(0.12, 0.05, 0.012, ledWhite, 0, 0, 0), sx * 0.3, 0.62, 1, 0.014));
  const headOn = new THREE.Group();
  headOn.name = "head_on";
  for (const sx of [-1, 1]) headOn.add(placeOn(box(0.44, 0.1, 0.012, ledWhite, 0, 0, 0), sx * 0.64, 0.53, -1, 0.016));
  // kierunkowskazy: przód (przy reflektorze), tył (pod lampą), powtarzacz na lusterku
  const blink: THREE.Group[] = [];
  for (const sx of [-1, 1]) {
    const g = new THREE.Group();
    g.name = sx < 0 ? "blink_l" : "blink_r";
    g.add(placeOn(box(0.11, 0.045, 0.012, ledAmberOn, 0, 0, 0), sx * 0.86, 0.53, -1, 0.02));
    g.add(placeOn(box(0.22, 0.04, 0.012, ledAmberOn, 0, 0, 0), sx * 0.66, 0.655, 1, 0.02));
    g.add(box(0.012, 0.03, 0.09, ledAmberOn, sx * 1.027, 0.95, -0.55));
    g.visible = false;
    blink.push(g);
  }
  body.add(brakeOn, reverseOn, headOn, ...blink);

  // tablice
  const plateMat = new THREE.MeshStandardMaterial({ map: plateTexture(), roughness: 0.5 });
  stick(new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.115), plateMat), 0, 0.3, -1, 0.006);
  stick(new THREE.Mesh(new THREE.PlaneGeometry(0.52, 0.115), plateMat), 0, 0.56, 1, 0.006);

  // ---- koła ----
  const wheelBase = REAR_AXLE - FRONT_AXLE;
  const track = 1.7;
  const wheels: CarModel["wheels"] = [];
  const tyreGeo = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, 0.28, 36, 1);
  tyreGeo.rotateZ(Math.PI / 2);
  const sidewallGeo = new THREE.TorusGeometry(WHEEL_R - 0.035, 0.04, 8, 36);
  sidewallGeo.rotateY(Math.PI / 2);
  const barrelGeo = new THREE.CylinderGeometry(0.255, 0.255, 0.27, 32, 1, true);
  barrelGeo.rotateZ(Math.PI / 2);
  const spokeGeo = new THREE.BoxGeometry(0.035, 0.23, 0.055);
  spokeGeo.translate(0, 0.125, 0);
  const capGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.05, 16);
  capGeo.rotateZ(Math.PI / 2);
  const discGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.03, 28);
  discGeo.rotateZ(Math.PI / 2);
  for (const [front, left] of [[true, true], [true, false], [false, true], [false, false]] as const) {
    const pivot = new THREE.Group();
    pivot.name = `wheel_pivot_${wheels.length}`;
    const sx = left ? -1 : 1;
    pivot.position.set(sx * (track / 2), WHEEL_R, front ? FRONT_AXLE : REAR_AXLE);
    const spin = new THREE.Group();
    spin.name = `wheel_spin_${wheels.length}`;
    const tyre = new THREE.Mesh(tyreGeo, tyreMat);
    tyre.castShadow = true;
    spin.add(tyre);
    for (const off of [-0.13, 0.13]) {
      const sw = new THREE.Mesh(sidewallGeo, tyreMat);
      sw.position.x = off;
      spin.add(sw);
    }
    spin.add(new THREE.Mesh(barrelGeo, rimMat));
    // 5 podwójnych ramion felgi od zewnątrz
    const face = new THREE.Group();
    face.position.x = sx * 0.11;
    for (let k = 0; k < 5; k++)
      for (const d of [-0.07, 0.07]) {
        const sp = new THREE.Mesh(spokeGeo, rimMat);
        sp.rotation.x = (k / 5) * Math.PI * 2 + d;
        face.add(sp);
      }
    face.add(new THREE.Mesh(capGeo, chrome));
    spin.add(face);
    const disc = new THREE.Mesh(discGeo, discMat);
    disc.position.x = sx * 0.02;
    spin.add(disc);
    pivot.add(spin);
    // zacisk hamulcowy – na zwrotnicy (skręca, ale się nie obraca)
    pivot.add(box(0.07, 0.12, 0.17, caliperMat, sx * 0.05, 0.12, front ? 0.07 : -0.07));
    root.add(pivot);
    wheels.push({ pivot, spin, front, left });
  }

  // miękki cień kontaktowy
  const blob = new THREE.Mesh(
    new THREE.PlaneGeometry(2.5, 5.2),
    new THREE.MeshBasicMaterial({ map: blobTexture(), transparent: true, depthWrite: false, opacity: 0.9 })
  );
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.03;
  blob.renderOrder = 2;
  root.add(blob);

  const bodyBaseY = 0;
  body.position.y = bodyBaseY;

  return {
    root,
    body,
    bodyBaseY,
    wheels,
    wheelBase,
    track,
    length: 4.6,
    width: WIDTH,
    paintColor: color,
    setColor(hex: string) {
      paint.color.set(hex);
    },
    setBrake(on: boolean, reverse: boolean) {
      brakeOn.visible = on;
      reverseOn.visible = reverse;
    },
    setHeadlights(on: boolean) {
      headOn.visible = on;
    },
    setBlinkers(left: boolean, right: boolean) {
      blink[0].visible = left;
      blink[1].visible = right;
    },
  };
}

function blobTexture() {
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(32, 64, 4, 32, 64, 62);
  grd.addColorStop(0, "rgba(0,0,0,0.8)");
  grd.addColorStop(0.55, "rgba(0,0,0,0.5)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 128);
  return new THREE.CanvasTexture(c);
}

function plateTexture() {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 56;
  const g = c.getContext("2d")!;
  g.fillStyle = "#f7f7f2";
  g.fillRect(0, 0, 256, 56);
  g.fillStyle = "#1f4fb4";
  g.fillRect(0, 0, 26, 56);
  g.fillStyle = "#ffd200";
  g.font = "bold 10px sans-serif";
  g.fillText("PL", 6, 48);
  g.fillStyle = "#111";
  g.font = "bold 38px monospace";
  g.fillText("LU 7NEON", 32, 42);
  g.strokeStyle = "#111";
  g.lineWidth = 3;
  g.strokeRect(1, 1, 254, 54);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Maska do kamery "Maska": osobny, lekki model widziany z pozycji kierowcy.
 * Powierzchnia parametryczna: spadek ku przodowi, łuk na boki, wyraźne przetłoczenia nadkoli,
 * dwie linie przetłoczeń, centralny garb z wlotem powietrza; u dołu ciemne podszybie z wycieraczkami.
 * Lakier ma roughness 0.2, plastik 0.85 – shader w Cesium rozróżnia je po roughness.
 * Układ jak auto: x = w prawo, y = w górę, przód = -z.
 */
export function createHoodModel(color: string): THREE.Group {
  const root = new THREE.Group();
  root.name = "hood_root";
  const body = new THREE.Group();
  body.name = "hood_body";
  root.add(body);
  const paint = new THREE.MeshStandardMaterial({ color, metalness: 0.85, roughness: 0.2 });
  const plastic = new THREE.MeshStandardMaterial({ color: "#0d0e11", metalness: 0.1, roughness: 0.85 });
  const rubber = new THREE.MeshStandardMaterial({ color: "#050506", metalness: 0, roughness: 0.95 });

  const Z0 = -0.5, Z1 = -2.25; // od podszybia do nosa
  const height = (u: number, v: number) => {
    const au = Math.abs(u);
    const base = 0.93 - 0.17 * v - 0.06 * v * v; // spadek ku przodowi
    const crown = -0.045 * u * u; // łuk na boki
    const fender = 0.085 * Math.exp(-(((au - 0.84) / 0.085) ** 2)) * (0.55 + 0.45 * (1 - v)); // nadkola
    const crease = 0.014 * Math.exp(-(((au - 0.46) / 0.028) ** 2)); // przetłoczenia
    const bulge = 0.05 * Math.exp(-((u / 0.2) ** 2)) * THREE.MathUtils.smoothstep(v, 0.15, 0.4) * (1 - THREE.MathUtils.smoothstep(v, 0.75, 0.98)); // garb
    const edge = -0.12 * THREE.MathUtils.smoothstep(au, 0.95, 1.0); // zaokrąglenie krawędzi
    return base + crown + fender + crease + bulge + edge;
  };
  const half = (v: number) => 0.97 - 0.1 * v * v;
  const geo = new THREE.PlaneGeometry(2, 1, 72, 48);
  const p = geo.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const u = p.getX(i); // -1..1
    const v = 0.5 - p.getY(i); // 0 (podszybie) .. 1 (nos)
    p.setXYZ(i, u * half(v), height(u, v), Z0 + (Z1 - Z0) * v);
  }
  geo.computeVertexNormals();
  // normalne muszą patrzeć w górę (do kamery)
  const nrm = geo.getAttribute("normal") as THREE.BufferAttribute;
  let flip = 0;
  for (let i = 0; i < nrm.count; i++) flip += nrm.getY(i);
  if (flip < 0) {
    geo.scale(1, 1, 1);
    const idx = geo.getIndex()!;
    for (let i = 0; i < idx.count; i += 3) {
      const a = idx.getX(i);
      idx.setX(i, idx.getX(i + 1));
      idx.setX(i + 1, a);
    }
    geo.computeVertexNormals();
  }
  body.add(new THREE.Mesh(geo, paint));

  // boczne "zbiegi" błotników (żeby nie było widać krawędzi płata)
  for (const sx of [-1, 1]) {
    const pts: THREE.Vector3[] = [];
    for (let k = 0; k <= 24; k++) {
      const v = k / 24;
      pts.push(new THREE.Vector3(sx * half(v), height(sx, v), Z0 + (Z1 - Z0) * v));
    }
    const sideGeo = new THREE.BufferGeometry();
    const pos: number[] = [];
    const ind: number[] = [];
    pts.forEach((q) => pos.push(q.x, q.y, q.z, q.x + sx * 0.04, q.y - 0.35, q.z));
    for (let k = 0; k < pts.length - 1; k++) {
      const a = k * 2;
      if (sx > 0) ind.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      else ind.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    sideGeo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    sideGeo.setIndex(ind);
    sideGeo.computeVertexNormals();
    body.add(new THREE.Mesh(sideGeo, paint));
  }

  // wlot powietrza na garbie
  const scoop = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.035, 0.22), plastic);
  scoop.position.set(0, height(0, 0.58) + 0.012, Z0 + (Z1 - Z0) * 0.58);
  scoop.rotation.x = 0.1;
  body.add(scoop);
  for (let k = -2; k <= 2; k++) {
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.2), paint);
    fin.position.set(k * 0.055, scoop.position.y + 0.01, scoop.position.z);
    fin.rotation.x = 0.1;
    body.add(fin);
  }

  // górna część deski rozdzielczej widziana przez szybę – wypełnia dół kadru
  const dashMat = new THREE.MeshStandardMaterial({ color: '#0a0a0c', metalness: 0, roughness: 0.95 });
  const dash = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.08, 0.85), dashMat);
  dash.position.set(0, height(0, 0) - 0.01, Z0 + 0.5);
  dash.rotation.x = -0.06;
  body.add(dash);
  // lekki odblask deski w dole szyby (pasek)
  const glare = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.004, 0.25), new THREE.MeshStandardMaterial({ color: '#1a1c22', metalness: 0, roughness: 0.6 }));
  glare.position.set(0, dash.position.y + 0.045, Z0 + 0.22);
  body.add(glare);

  // podszybie (ciemna listwa) z wycieraczkami
  const cowl = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.05, 0.16), plastic);
  cowl.position.set(0, height(0, 0) - 0.015, Z0 + 0.07);
  body.add(cowl);
  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.018, 0.022), rubber);
    arm.position.set(sx * 0.32 - 0.12, cowl.position.y + 0.035, cowl.position.z - 0.01);
    arm.rotation.y = -0.12;
    arm.rotation.z = 0.04;
    body.add(arm);
    const pivot = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.03, 10), rubber);
    pivot.position.set(sx * 0.32 + 0.16, cowl.position.y + 0.03, cowl.position.z);
    body.add(pivot);
  }
  return root;
}
