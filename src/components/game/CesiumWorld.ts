/**
 * Świat gry na CesiumJS:
 *  - Google Photorealistic 3D Tiles z Cesium Ion (asset 2275207) – fotogrametria całego Lublina,
 *  - fallback (gdy konto Ion nie ma tego zasobu): Cesium World Terrain + zdjęcia lotnicze + Cesium OSM Buildings,
 *  - auto: proceduralny model Three.js wyeksportowany do glTF i wczytany jako Cesium Model
 *    (koła, skręt, przechył nadwozia i światła sterowane przez ModelNode),
 *  - Surface: raycasty na CPU po trójkątach wybranych kafelków (w dół = nawierzchnia, poziomo = ściany).
 *
 * Fizyka i HUD liczą w lokalnym układzie gry (x = wschód, z = południe względem centrum Lublina),
 * a y = wysokość elipsoidalna (taka, jaką zwraca Cesium).
 */
import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import type * as CesiumNS from "cesium";
import { loadCesium, type CesiumModule } from "@/lib/cesium/loadCesium";
import { GOOGLE_3D_TILES_ASSET } from "@/lib/cesium/token";
import { latLonToWorld, worldToLatLon } from "@/lib/geo/coords";
import { createCarModel, createHoodModel, type CarModel } from "./CarModel";
import type { Surface } from "./CarController";
import { TilePicker } from "./TilePicker";
import { FloaterCleaner } from "./FloaterCleaner";
import { ROAD_WIDTH, type RoadNetwork } from "@/lib/geo/network";
import { SmokeFX } from "./SmokeFX";

export type Quality = "low" | "medium" | "high";

/** sygnał przerwania ładowania po zniszczeniu świata */
/** nazwa karty graficznej z WebGL; zintegrowana = Radeon/Intel w procesorze (laptopy z dwiema kartami) */
export function detectGpu(canvas: HTMLCanvasElement): { name: string; integrated: boolean } {
  try {
    const gl = (canvas.getContext("webgl2") || canvas.getContext("webgl")) as WebGLRenderingContext | null;
    const ext = gl?.getExtension("WEBGL_debug_renderer_info");
    const raw = (ext && gl ? (gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) as string) : "") || "";
    const name = raw.replace(/^ANGLE \(/, "").replace(/\s*\(0x[0-9a-f]+\)/i, "").split(" Direct3D")[0].replace(/^(AMD|Intel|NVIDIA), /, "").trim();
    const dedicated = /NVIDIA|GeForce|RTX|GTX|Quadro|Radeon RX|Radeon Pro|Arc A/i.test(raw);
    const integrated = !dedicated && /Intel|Radeon\(TM\) Graphics|Radeon Graphics|Radeon\(TM\) \d+M|Vega|Iris|UHD/i.test(raw);
    return { name: name || "nieznana", integrated };
  } catch {
    return { name: "nieznana", integrated: false };
  }
}

/** filtrowanie anizotropowe tekstur kafelków (ustawiane przez jakość) */
let TEX_ANISO = 8;

/**
 * Tekstury kafelków Google przychodzą bez mipmap i bez filtrowania anizotropowego (LINEAR) – z daleka
 * "szumią", a pod kątem (ulice, place, elewacje) się rozmazują. Podmieniamy tylko sampler tekstur glTF:
 * mipmapy (Cesium sam je wygeneruje) + anizotropia. Tekstury efektów/render-targetów nie są ruszane.
 * Przy jakimkolwiek problemie zwracany jest oryginalny sampler.
 */
function upgradeTextureFiltering(C: CesiumModule) {
  type SamplerOpts = { compressedTextureNoMipmap?: boolean };
  type SamplerLike = { wrapS: number; wrapT: number; minificationFilter: number; magnificationFilter: number };
  const util = (C as unknown as { GltfLoaderUtil?: { createSampler?: (o: SamplerOpts) => SamplerLike; __lublin?: boolean } }).GltfLoaderUtil;
  if (!util || typeof util.createSampler !== "function" || util.__lublin) return;
  const orig = util.createSampler;
  util.createSampler = (opts: SamplerOpts) => {
    const smp = orig(opts);
    try {
      if (opts?.compressedTextureNoMipmap) return smp; // skompresowane bez mipmap – nie da się ich dorobić
      const F = C.TextureMinificationFilter;
      const min = smp.minificationFilter === F.LINEAR || smp.minificationFilter === F.NEAREST ? F.LINEAR_MIPMAP_LINEAR : smp.minificationFilter;
      const limit = (C as unknown as { ContextLimits?: { maximumTextureFilterAnisotropy?: number } }).ContextLimits?.maximumTextureFilterAnisotropy || 1;
      const Sampler = (C as unknown as { Sampler: new (o: object) => SamplerLike }).Sampler;
      return new Sampler({
        wrapS: smp.wrapS,
        wrapT: smp.wrapT,
        minificationFilter: min,
        magnificationFilter: smp.magnificationFilter,
        maximumAnisotropy: Math.max(1, Math.min(TEX_ANISO, limit)),
      });
    } catch {
      return smp;
    }
  };
  util.__lublin = true;
}

type PickTile = {
  content?: { pick?: (r: CesiumNS.Ray, fs: unknown, res?: CesiumNS.Cartesian3) => CesiumNS.Cartesian3 | undefined };
  contentBoundingVolume: { boundingSphere: CesiumNS.BoundingSphere };
  contentReady?: boolean;
};

type TileLike = {
  _contentState: number;
  _content: unknown;
  hasEmptyContent: boolean;
  hasRenderableContent: boolean;
  tileset: { __onEmptied?: (t: TileLike) => void };
  boundingSphere: { center: CesiumNS.Cartesian3; radius: number };
};

/**
 * Filtrowanie anizotropowe tekstur fotogrametrii. Cesium bierze anizotropię z samplera glTF
 * (domyślnie 1× = wyłączona), więc jezdnia oglądana pod kątem (z auta, z lotu ptaka) rozmywa się
 * do niskich mipmap – pasy i przejścia tracą ostrość. 16× przywraca ostrość tekstur pod kątem.
 */
function patchAnisotropy(gl: WebGL2RenderingContext | WebGLRenderingContext) {
  const ext = gl.getExtension("EXT_texture_filter_anisotropic");
  const g = gl as typeof gl & { __aniso?: boolean };
  if (!ext || g.__aniso) return;
  g.__aniso = true;
  const max = Math.min(ANISOTROPY, gl.getParameter(ext.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number);
  const orig = gl.texParameteri.bind(gl);
  let lastMin = 0;
  // Cesium ustawia filtr pomniejszania, a zaraz potem anizotropię z samplera (1×) – podmieniamy ją dla mipmap
  gl.texParameteri = (target: number, pname: number, param: number) => {
    if (pname === gl.TEXTURE_MIN_FILTER) lastMin = param;
    else if (pname === ext.TEXTURE_MAX_ANISOTROPY_EXT && lastMin >= gl.NEAREST_MIPMAP_NEAREST && lastMin <= gl.LINEAR_MIPMAP_LINEAR) param = Math.max(param, max);
    orig(target, pname, param);
  };
}
const ANISOTROPY = 16;

/**
 * Kafelki, których Google nie udostępnia (404), zamieniamy na puste. Bez tego Cesium (odświeżanie REPLACE)
 * nie wyostrza całego rodzica, gdy brakuje choćby jednego dziecka – rozległa okolica zostaje w zgrubnej
 * wersji ("piramidy" bez tekstur), choć dokładne kafelki obok są wczytane.
 */

function patchFailedTiles(C: CesiumModule) {
  const Tile = (C as unknown as { Cesium3DTile?: { prototype: { requestContent?: (...a: unknown[]) => unknown; __lublin?: boolean } } }).Cesium3DTile;
  const Empty = (C as unknown as { Empty3DTileContent?: new (ts: unknown, tile: unknown) => unknown }).Empty3DTileContent;
  if (!Tile || !Empty || typeof Tile.prototype.requestContent !== "function" || Tile.prototype.__lublin) return;
  const FAILED = 5, READY = 3;
  const orig = Tile.prototype.requestContent;
  Tile.prototype.requestContent = function (this: TileLike, ...args: unknown[]) {
    const res = orig.apply(this, args);
    const check = () =>
      setTimeout(() => {
        try {
          if (this._contentState !== FAILED || !this.hasRenderableContent) return;
          this._content = new Empty(this.tileset, this);
          this.hasEmptyContent = true;
          this.hasRenderableContent = false;
          this._contentState = READY;
          this.tileset.__onEmptied?.(this);
        } catch {
          /* zostaje stan FAILED – Cesium pokaże rodzica jak dotąd */
        }
      }, 0);
    Promise.resolve(res).then(check, check);
    return res;
  };
  Tile.prototype.__lublin = true;
}

export class DisposedError extends Error {
  constructor() {
    super("disposed");
  }
}
export type WorldSource = "gugik" | "google" | "ion-osm";

type SceneWithRay = CesiumNS.Scene;

// wysoka ostrość wokół gracza; poza stożkiem widzenia (foveated) kafelki są doczytywane później
// priorytet: maksymalna ostrość tekstur fotogrametrii (niskie SSE = najdokładniejsze kafelki)
const SSE: Record<Quality, number> = { high: 2, medium: 3, low: 4 };
// obniżanie szczegółów tylko daleko (przy horyzoncie, w mgle): ~1/3 mniej kafelków i wywołań rysowania
// (procesor był wąskim gardłem: ~13 ms obsługi kafelków + ~10 ms rysowania na klatkę), bliskie budynki bez zmian
const DYN_DENSITY: Record<Quality, number> = { high: 0.0022, medium: 0.0028, low: 0.0035 };
// duży cache: przy przepełnieniu Cesium sam podnosi SSE (rozmywa tekstury) – tego unikamy
const TILE_CACHE = 2560 * 1024 * 1024; // karta z 8 GB VRAM: dłuższa jazda bez wymuszonego rozmywania
/** gęstość mgły: dalekie, jeszcze niewyostrzone kafelki giną w mgle (i nie są w ogóle pobierane) */
const FOG: Record<Quality, number> = { high: 0.00022, medium: 0.0003, low: 0.00042 };

export interface Marker {
  x: number;
  z: number;
  h: number;
  refined: boolean;
  entities: CesiumNS.Entity[];
  setPosition(x: number, z: number, h: number): void;
  setVisible(v: boolean): void;
}

export class CesiumWorld implements Surface {
  C!: CesiumModule;
  viewer!: CesiumNS.Viewer;
  scene!: SceneWithRay;
  tileset: CesiumNS.Cesium3DTileset | null = null;
  source: WorldSource = "google";
  gpu: { name: string; integrated: boolean } = { name: "", integrated: false };
  /** końcowy przebieg obrazu: wyostrzanie CAS + delikatna korekcja kolorów (wyłączany przy błędzie) */
  private finish: CesiumNS.PostProcessStage | null = null;
  private finishWanted = true;
  attribution = "Model 3D: © Google | © OpenStreetMap | Lublin 3D";
  /** wirtualna kamera Three.js – FollowCamera liczy na niej, potem kopiujemy do Cesium */
  readonly camera3 = new THREE.PerspectiveCamera(62, 16 / 9, 0.3, 30000);
  car: CarModel | null = null;
  private carPrimitive: CesiumNS.Model | null = null;
  private hoodPrimitive: CesiumNS.Model | null = null;
  private hoodNode: CesiumNS.ModelNode | null = null;
  private hoodView = false;
  private carNodes: { node: CesiumNS.ModelNode; obj: THREE.Object3D; kind: "matrix" | "show" }[] = [];
  private exclude: unknown[] = [];
  private pending = 0;
  private hpr!: CesiumNS.HeadingPitchRoll;
  private scratchMatrix!: CesiumNS.Matrix4;
  private picker!: TilePicker;
  /** usuwanie latających artefaktów (latarnie, znaki) z siatek kafelków */
  cleaner!: FloaterCleaner;
  smoke: SmokeFX | null = null;
  /** ustawiane przy dispose() – przerywa asynchroniczne ładowanie (React StrictMode montuje dwa razy) */
  disposed = false;

  async init(container: HTMLElement, creditContainer: HTMLElement, token: string, quality: Quality, googleAvailable: boolean, onProgress: (m: string) => void, localMap = false) {
    onProgress("Wczytywanie silnika CesiumJS…");
    const C = await loadCesium();
    if (this.disposed) throw new DisposedError();
    this.C = C;
    upgradeTextureFiltering(C);
    patchFailedTiles(C);
    if (token) C.Ion.defaultAccessToken = token;
    // więcej równoległych pobrań kafelków (domyślnie ~18 na serwer)
    C.RequestScheduler.maximumRequests = 96;
    C.RequestScheduler.maximumRequestsPerServer = 48;
    C.RequestScheduler.requestsByServer["tile.googleapis.com:443"] = 48;
    this.hpr = new C.HeadingPitchRoll();
    this.picker = new TilePicker(C);
    this.cleaner = new FloaterCleaner(C);
    this.cleaner.onCleaned = (content) => this.picker.invalidate(content);
    this.cleaner.probe = (o, d, max) => {
      const hit = this.pickTiles(new C.Ray(o, d), max, false);
      return hit ? C.Cartesian3.distance(o, hit) : null;
    };
    this.scratchMatrix = new C.Matrix4();

    const viewer = new C.Viewer(container, {
      baseLayer: false,
      baseLayerPicker: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      animation: false,
      timeline: false,
      fullscreenButton: false,
      infoBox: false,
      selectionIndicator: false,
      creditContainer,
      useDefaultRenderLoop: false,
      msaaSamples: 2, // wygładzanie krawędzi (zmieniane w ustawieniach przez setMsaa)
      contextOptions: { webgl: { alpha: false, powerPreference: "high-performance" } },
    });
    this.viewer = viewer;
    this.gpu = detectGpu(viewer.canvas);
    this.scene = viewer.scene as SceneWithRay;
    patchAnisotropy((this.scene as unknown as { context: { _gl: WebGL2RenderingContext } }).context._gl);
    const scene = this.scene;

    // stała pora dnia – lubelskie popołudnie (słońce z południowego zachodu)
    viewer.clock.currentTime = C.JulianDate.fromIso8601("2025-06-21T13:30:00Z");
    viewer.clock.shouldAnimate = false;
    scene.screenSpaceCameraController.enableInputs = false; // kamerą steruje gra
    // bez "odpychania" kamery od terenu Cesium (zgrubny teren globu podnosił kamerę o kilkanaście m)
    scene.screenSpaceCameraController.enableCollisionDetection = false;
    // niebo rysuje lekki shader (addPostFx) – atmosfera wolumetryczna i gwiazdy wyłączone
    if (scene.skyAtmosphere) scene.skyAtmosphere.show = false;
    scene.backgroundColor = new C.Color(0, 1 / 255, 2 / 255, 1); // znacznik tła dla shadera nieba
    if (scene.skyBox) scene.skyBox.show = false;
    if (scene.sun) scene.sun.show = false;
    if (scene.moon) scene.moon.show = false;
    scene.fog.enabled = true;
    scene.fog.density = 0.00018;
    scene.postProcessStages.fxaa.enabled = false; // FXAA rozmywa drobne detale tekstur
    scene.globe.depthTestAgainstTerrain = true;
    scene.globe.baseColor = C.Color.fromCssColorString("#6f7a5f");

    let googleOk = false;
    if (localMap) {
      // pobrana mapa GUGiK (public/map, serwowana z cache przeglądarki przez service worker)
      onProgress("Wczytywanie mapy Lublina z pamięci przeglądarki…");
      const ts = await C.Cesium3DTileset.fromUrl("/map/tileset.json", {
        maximumScreenSpaceError: 16,
        cacheBytes: 1536 * 1024 * 1024,
        maximumCacheOverflowBytes: 512 * 1024 * 1024,
        cullRequestsWhileMoving: false,
        showCreditsOnScreen: false,
      });
      if (this.disposed) throw new DisposedError();
      scene.primitives.add(ts);
      this.tileset = ts;
      scene.globe.show = false;
      this.source = "gugik";
      this.attribution = "Model 3D: © GUGiK (budynki LOD2, ortofotomapa, NMT) | © OpenStreetMap | Lublin 3D";
      googleOk = true;
    } else if (googleAvailable) {
      onProgress("Łączenie z Google Photorealistic 3D Tiles (Cesium Ion)…");
      try {
        const res = await C.IonResource.fromAssetId(GOOGLE_3D_TILES_ASSET);
        if (this.disposed) throw new DisposedError();
        // świeża sesja Google (stara z cache przeglądarki = 404 na niewczytanych wcześniej kafelkach)
        await this.freshGoogleRoot(res, onProgress);
        if (this.disposed) throw new DisposedError();
        const opts = {
          maximumScreenSpaceError: SSE[quality],
          // bez przeskakiwania poziomów: skipLevelOfDetail przycina zgrubne kafelki (obcięte drzewa/domy z niebem nad nimi)
          skipLevelOfDetail: false,
          preferLeaves: false,
          // mniej szczegółów przy horyzoncie (patrząc wzdłuż ulicy) – mniej pobierania i rysowania
          // pełna ostrość blisko; dopiero daleko przy horyzoncie (kilkaset m) lżejsze kafelki – dużo mniej rysowania
          dynamicScreenSpaceError: true,
          dynamicScreenSpaceErrorDensity: DYN_DENSITY[quality],
          dynamicScreenSpaceErrorFactor: 24,
          // bez "szybkiej warstwy" w niskiej rozdzielczości: od razu pobieramy kafelki docelowej jakości
          progressiveResolutionHeightFraction: 0,
          // najpierw środek kadru (przed maską), peryferia zaraz po nim
          foveatedScreenSpaceError: true,
          foveatedConeSize: 0.25,
          preloadFlightDestinations: true,
          cullRequestsWhileMoving: false,
          // duży cache: wczytana okolica zostaje w pamięci zamiast być zwalniana
          cacheBytes: TILE_CACHE,
          maximumCacheOverflowBytes: 1024 * 1024 * 1024,
          showCreditsOnScreen: true,
        };
        // limit 429 dotyczy też żądania Cesium – kilka prób, zanim przejdziemy na zapasowy model
        let ts: CesiumNS.Cesium3DTileset | null = null;
        for (let attempt = 0; !ts; attempt++) {
          try {
            ts = await C.Cesium3DTileset.fromUrl(res, opts);
          } catch (err) {
            if (attempt >= 5 || this.disposed) throw err;
            onProgress(`Google 3D Tiles: serwer zajęty, ponawiam… (${attempt + 1}/5)`);
            await new Promise((ok) => setTimeout(ok, 4000 + attempt * 3000));
            await this.freshGoogleRoot(res);
          }
        }
        if (this.disposed) throw new DisposedError();
        scene.primitives.add(ts);
        this.tileset = ts;
        this.watchHoles(ts);
        ts.tileLoad.addEventListener((tile: { content?: object; geometricError?: number }) => this.cleaner.enqueue(tile.content, tile.geometricError));
        scene.globe.show = false; // teren jest w kafelkach fotogrametrii
        googleOk = true;
      } catch (e) {
        if (e instanceof DisposedError) throw e;
        console.warn("Google 3D Tiles niedostępne, używam terenu + OSM Buildings", e);
      }
    }
    if (!googleOk) {
      this.source = "ion-osm";
      this.attribution = "Model 3D: © Cesium (World Terrain, OSM Buildings) | © OpenStreetMap | Lublin 3D";
      onProgress("Teren Cesium World Terrain + budynki OSM…");
      scene.setTerrain(C.Terrain.fromWorldTerrain());
      viewer.imageryLayers.add(C.ImageryLayer.fromProviderAsync(C.IonImageryProvider.fromAssetId(2)));
      const osm = await C.createOsmBuildingsAsync({
        style: new C.Cesium3DTileStyle({
          color: {
            conditions: [
              ["${feature['building']} === 'apartments'", "color('#e8e2d6')"],
              ["${feature['building']} === 'church'", "color('#f3efe6')"],
              ["${feature['building']} === 'house'", "color('#ecd9bd')"],
              ["true", "color('#e7d3b5')"],
            ],
          },
        }),
      });
      if (this.disposed) throw new DisposedError();
      osm.maximumScreenSpaceError = SSE[quality];
      scene.primitives.add(osm);
      this.tileset = osm;
    }
    this.tileset!.loadProgress.addEventListener((pending: number, processing: number) => {
      this.pending = pending + processing;
    });
    this.setQuality(quality);
    this.addPostFx();
    this.addFinish();
    this.smoke = new SmokeFX(C, scene, (x, h, z, res) => this.toCartesian(x, h, z, res));

    onProgress("Lakierowanie auta…");
  }

  /**
   * Pobiera root.json Google z pominięciem cache przeglądarki (cache: "reload" zapisuje świeżą odpowiedź,
   * więc Cesium za chwilę dostaje ją z cache). Root wyznacza sesję – po kilku godzinach stara sesja
   * zwraca 404 na kafelki, których CDN Google nie ma pod ręką (puste miejsca bez tekstur).
   * Wspólny projekt Google w Cesium Ion ma limit 150 rootów/min (429) – wtedy ponawiamy.
   */
  private async freshGoogleRoot(res: CesiumNS.Resource, onProgress?: (msg: string) => void): Promise<boolean> {
    const url = res.getUrlComponent(true);
    const deadline = performance.now() + 50_000;
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(url, { cache: "reload" });
        if (r.ok) {
          await r.arrayBuffer();
          return true;
        }
        if (r.status !== 429 && r.status < 500) return false;
      } catch {
        // odpowiedź 429 od Google nie ma nagłówków CORS – przeglądarka zgłasza ją jako błąd sieci
      }
      if (this.disposed || performance.now() > deadline) return false;
      onProgress?.(`Google 3D Tiles: chwilowy limit połączeń, ponawiam… (${i + 1})`);
      await new Promise((ok) => setTimeout(ok, Math.min(8000, 2000 + i * 1500)));
    }
  }

  /** prostokąt (rad) obszaru bez danych Google – tam rysowany jest teren z ortofotomapą */
  private holeRect: number[] | null = null;
  private holeFillReady = false;

  /** dziury po brakujących kafelkach Google wypełnia teren Cesium + zdjęcia lotnicze, tylko w ich obrębie */
  private watchHoles(ts: CesiumNS.Cesium3DTileset) {
    (ts as unknown as { __onEmptied?: (t: TileLike) => void }).__onEmptied = (tile) => {
      if (this.disposed || this.tileset !== (ts as unknown)) return;
      const C = this.C;
      const c = C.Cartographic.fromCartesian(tile.boundingSphere.center);
      if (!c) return;
      // promień kuli obejmuje przekątną – 0,62 R to ~połowa boku kafelka
      const R = tile.boundingSphere.radius * 0.62;
      const dLat = R / 6378137, dLon = R / (6378137 * Math.cos(c.latitude));
      const r = [c.longitude - dLon, c.latitude - dLat, c.longitude + dLon, c.latitude + dLat];
      const h = this.holeRect;
      this.holeRect = h ? [Math.min(h[0], r[0]), Math.min(h[1], r[1]), Math.max(h[2], r[2]), Math.max(h[3], r[3])] : r;
      this.applyHoleFill();
    };
  }

  private inHole(latDeg: number, lonDeg: number) {
    const h = this.holeRect;
    if (!h || !this.scene.globe.show) return false;
    const la = (latDeg * Math.PI) / 180, lo = (lonDeg * Math.PI) / 180;
    return lo > h[0] && lo < h[2] && la > h[1] && la < h[3];
  }

  private applyHoleFill() {
    const C = this.C, scene = this.scene, h = this.holeRect;
    if (!h) return;
    try {
      if (!this.holeFillReady) {
        this.holeFillReady = true;
        scene.setTerrain(C.Terrain.fromWorldTerrain());
        this.viewer.imageryLayers.add(C.ImageryLayer.fromProviderAsync(C.IonImageryProvider.fromAssetId(2)));
      }
      scene.globe.cartographicLimitRectangle = new C.Rectangle(h[0], h[1], h[2], h[3]);
      scene.globe.show = true;
    } catch (e) {
      console.warn("Wypełnienie dziur w kafelkach niedostępne", e);
    }
  }

  /** gradacja kolorów (ciepłe światła, lekki kontrast i nasycenie) + głębia ostrości dla menu */
  private addPostFx() {
    const C = this.C;
    const stages = this.scene.postProcessStages;
    // lekkie niebo: tylko piksele tła (głębia = 1), gradient filmowego popołudnia + słońce + kłębiaste chmury przy horyzoncie
    stages.add(
      new C.PostProcessStage({
        name: "lublin_sky",
        fragmentShader: `
          uniform sampler2D colorTexture;
          uniform sampler2D depthTexture;
          in vec2 v_textureCoordinates;
          float h3(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
          float n3(vec3 x) {
            vec3 i = floor(x); vec3 f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(mix(h3(i), h3(i + vec3(1,0,0)), f.x), mix(h3(i + vec3(0,1,0)), h3(i + vec3(1,1,0)), f.x), f.y),
                       mix(mix(h3(i + vec3(0,0,1)), h3(i + vec3(1,0,1)), f.x), mix(h3(i + vec3(0,1,1)), h3(i + vec3(1,1,1)), f.x), f.y), f.z);
          }
          float fbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n3(p); p = p * 2.03 + 1.7; a *= 0.5; } return s; }
          void main() {
            vec4 c = texture(colorTexture, v_textureCoordinates);
            float d = czm_readDepth(depthTexture, v_textureCoordinates);
            // tło: kolor-znacznik (scene.backgroundColor) albo głębia w nieskończoności
            bool bg = distance(c.rgb, vec3(0.0, 1.0 / 255.0, 2.0 / 255.0)) < 0.7 / 255.0;
            if (!bg && d < 0.99999) { out_FragColor = c; return; }
            vec4 eye = czm_windowToEyeCoordinates(gl_FragCoord.xy, 1.0);
            vec3 dir = normalize((czm_inverseView * vec4(normalize(eye.xyz / eye.w), 0.0)).xyz);
            vec3 up = normalize(czm_viewerPositionWC);
            vec3 east = normalize(cross(vec3(0.0, 0.0, 1.0), up));
            vec3 north = cross(up, east);
            float el = dot(dir, up);
            vec3 zenith = vec3(0.11, 0.24, 0.47), mid = vec3(0.32, 0.53, 0.80), horizon = vec3(0.96, 0.84, 0.68);
            vec3 col = mix(horizon, mid, smoothstep(-0.02, 0.22, el));
            col = mix(col, zenith, smoothstep(0.22, 0.95, el));
            col = mix(col, horizon * 0.86, 1.0 - smoothstep(-0.12, 0.0, el));
            vec3 sunDir = normalize(czm_sunDirectionWC);
            float sd = max(dot(dir, sunDir), 0.0);
            // chmury: kłęby przy horyzoncie (rozciągnięte poziomo), bez szwu na azymucie
            vec3 q = vec3(dot(dir, east) * 2.6, dot(dir, north) * 2.6, el * 11.0);
            float n = fbm(q);
            float band = smoothstep(0.005, 0.05, el) * (1.0 - smoothstep(0.16, 0.36, el));
            float cloud = smoothstep(0.5, 0.7, n) * band;
            float lit = smoothstep(0.45, 0.8, fbm(q + vec3(0.0, 0.0, 0.35)) );
            vec3 cloudCol = mix(vec3(0.58, 0.60, 0.68), vec3(1.0, 0.95, 0.88), lit) + vec3(0.25, 0.18, 0.08) * pow(sd, 6.0);
            col = mix(col, cloudCol, cloud * 0.92);
            // cirrusy wyżej
            float ci = smoothstep(0.62, 0.8, fbm(vec3(q.x * 0.6, q.y * 0.6, el * 2.5) * 3.0)) * smoothstep(0.2, 0.4, el) * 0.18;
            col = mix(col, vec3(0.92, 0.94, 0.98), ci);
            col += vec3(1.0, 0.86, 0.62) * (pow(sd, 900.0) * 6.0 + pow(sd, 28.0) * 0.22 + pow(sd, 4.0) * 0.06);
            out_FragColor = vec4(col, 1.0);
          }`,
      })
    );
  }

  /**
   * Wyostrzanie CAS (contrast adaptive sharpening, jak w grach AAA) + subtelna korekcja kolorów, w jednym przebiegu.
   * CAS wzmacnia tylko lokalne detale i ogranicza się sam przy krawędziach – nie tworzy obwódek ani szumu.
   * Koszt: 5 odczytów tekstury na piksel (~0,1–0,3 ms na RTX).
   */
  private addFinish() {
    const C = this.C;
    try {
      const stage = new C.PostProcessStage({
        name: "lublin_finish",
        uniforms: { sharpness: 0.38 },
        fragmentShader: `
          uniform sampler2D colorTexture;
          uniform float sharpness;
          in vec2 v_textureCoordinates;
          void main() {
            vec2 px = 1.0 / vec2(textureSize(colorTexture, 0));
            vec2 uv = v_textureCoordinates;
            vec3 e = texture(colorTexture, uv).rgb;
            vec3 b = texture(colorTexture, uv + vec2(0.0, -px.y)).rgb;
            vec3 d = texture(colorTexture, uv + vec2(-px.x, 0.0)).rgb;
            vec3 f = texture(colorTexture, uv + vec2(px.x, 0.0)).rgb;
            vec3 h = texture(colorTexture, uv + vec2(0.0, px.y)).rgb;
            vec3 mn = min(min(min(d, e), min(f, b)), h);
            vec3 mx = max(max(max(d, e), max(f, b)), h);
            vec3 amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3(1e-4)), 0.0, 1.0));
            vec3 w = amp * (-1.0 / mix(8.0, 5.0, sharpness));
            vec3 c = clamp(((b + d + f + h) * w + e) / (1.0 + 4.0 * w), 0.0, 1.0);
            // korekcja: żywsze, ale nie przesycone kolory (vibrance), łagodna krzywa S, ciepłe popołudnie
            float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
            float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
            c = mix(vec3(l), c, 1.0 + 0.16 * (1.0 - sat));
            c = mix(c, c * c * (3.0 - 2.0 * c), 0.10);
            c *= vec3(1.02, 1.0, 0.985);
            out_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
          }`,
      });
      this.scene.postProcessStages.add(stage);
      stage.enabled = this.finishWanted;
      this.finish = stage;
    } catch (e) {
      console.warn("Efekt obrazu niedostępny – gra działa bez niego", e);
      this.finish = null;
    }
  }

  /** wygładzanie krawędzi MSAA (1 = wył.) – tekstury ostrzy osobno filtrowanie anizotropowe */
  setMsaa(samples: number) {
    const s = this.scene as unknown as { msaaSamples: number; msaaSupported?: boolean };
    if (!s || s.msaaSupported === false) return;
    const n = [1, 2, 4].includes(samples) ? samples : 2;
    if (s.msaaSamples !== n) s.msaaSamples = n;
  }

  /** włącza/wyłącza wyostrzanie i korekcję kolorów (ustawienia) */
  setFinish(on: boolean) {
    this.finishWanted = on;
    if (this.finish) this.finish.enabled = on;
  }

  /** zrzut aktualnego widoku (slajdy ekranu ładowania / tło menu) */
  capture(quality = 0.82): string | null {
    try {
      this.viewer.render();
      return this.viewer.canvas.toDataURL("image/jpeg", quality);
    } catch {
      return null;
    }
  }

  /**
   * Tryb zdjęć: maksymalna ostrość, bez obniżania szczegółów przy horyzoncie i na peryferiach,
   * podwójna rozdzielczość renderu – do jednorazowych zdjęć menu / ekranu ładowania.
   */
  setCaptureMode(on: boolean, quality: Quality, targetPx = 2880, maxScale = 1.5) {
    const t = this.tileset as (CesiumNS.Cesium3DTileset & { dynamicScreenSpaceError: boolean; foveatedScreenSpaceError: boolean }) | null;
    if (on) {
      const w = this.viewer.canvas.clientWidth || 1920;
      this.viewer.resolutionScale = Math.max(1, Math.min(maxScale, targetPx / w));
      this.viewer.useBrowserRecommendedResolution = false;
      if (t) {
        // większy cache na czas zdjęć – szerokie ujęcia z góry potrzebują ~1.5 GB
        t.cacheBytes = 2560 * 1024 * 1024;
        t.maximumScreenSpaceError = 4;
        t.dynamicScreenSpaceError = false;
        t.foveatedScreenSpaceError = false;
      }
    } else {
      if (t) {
        t.cacheBytes = TILE_CACHE;
        t.trimLoadedTiles();
        t.dynamicScreenSpaceError = true;
        t.foveatedScreenSpaceError = true;
      }
      this.setQuality(quality);
    }
  }

  /** zwalnia nieużywane kafelki (np. przed kolejnym zdjęciem – pełna pamięć obniża ostrość) */
  trimTiles() {
    this.tileset?.trimLoadedTiles();
  }

  /** czy Cesium nie obniżył ostrości z powodu braku pamięci */
  atFullDetail(): boolean {
    const t = this.tileset as (CesiumNS.Cesium3DTileset & { memoryAdjustedScreenSpaceError?: number }) | null;
    if (!t) return true;
    return (t.memoryAdjustedScreenSpaceError ?? t.maximumScreenSpaceError) <= t.maximumScreenSpaceError + 0.01;
  }

  /** tymczasowa ostrość kafelków (np. przygotowanie slajdów) */
  setScreenSpaceError(v: number) {
    if (this.tileset) this.tileset.maximumScreenSpaceError = v;
  }

  setQuality(q: Quality) {
    if (this.viewer) this.scene.fog.density = FOG[q];
    if (!this.viewer) return;
    const C = this.C;
    if (this.tileset) {
      this.tileset.maximumScreenSpaceError = SSE[q];
      this.tileset.dynamicScreenSpaceErrorDensity = DYN_DENSITY[q];
    }
    // natywne piksele ekranu (jak Google Earth); "niska": piksele CSS (na ekranach 125–150% sporo mniej pracy GPU)
    this.viewer.useBrowserRecommendedResolution = q === "low";
    TEX_ANISO = q === "high" ? 16 : q === "medium" ? 8 : 4;
    this.viewer.resolutionScale = q === "low" ? 0.85 : 1;
    this.scene.postProcessStages.fxaa.enabled = false;
    void C;
  }

  /** liczba kafelków w kolejce (do komunikatu "Doczytywanie terenu") */
  tilesLoading() {
    return this.pending;
  }

  tilesSettled() {
    return this.tileset ? this.tileset.tilesLoaded : true;
  }

  // ------------------------------------------------------------ konwersje
  toCartesian(x: number, h: number, z: number, result?: CesiumNS.Cartesian3) {
    const ll = worldToLatLon(x, 0, z);
    return this.C.Cartesian3.fromDegrees(ll.lon, ll.lat, h, undefined, result);
  }

  fromCartesian(c: CesiumNS.Cartesian3) {
    const carto = this.C.Cartographic.fromCartesian(c);
    const w = latLonToWorld(this.C.Math.toDegrees(carto.latitude), this.C.Math.toDegrees(carto.longitude), 0);
    return { x: w.x, z: w.z, h: carto.height };
  }

  // ------------------------------------------------------------ Surface (raycasty na CPU)
  /**
   * Raycast po trójkątach aktualnie wybranych kafelków (bez dodatkowego przebiegu renderowania).
   * Kafelki dalsze niż maxDist od początku promienia są pomijane – kluczowe dla wydajności.
   */
  /** kafelki wybrane w ostatnich klatkach (zapas do raycastów, gdy kafelek pod autem wypadł z kadru) */
  private recentTiles = new Map<PickTile, number>();
  private pickFrame = 0;

  /** wołane raz na klatkę po renderze: zapamiętuje wybrane kafelki na ~2 s */
  private rememberSelected() {
    const ts = this.tileset as unknown as { _selectedTiles?: PickTile[] } | null;
    const sel = ts?._selectedTiles;
    if (!sel) return;
    const f = ++this.pickFrame;
    for (const t of sel) this.recentTiles.set(t, f);
    if (f % 30 === 0)
      for (const [t, last] of this.recentTiles) if (f - last > 120 || !t.contentReady || !t.content) this.recentTiles.delete(t);
  }

  private pickTiles(ray: CesiumNS.Ray, maxDist: number, force = true): CesiumNS.Cartesian3 | null {
    const ts = this.tileset as unknown as { _selectedTiles: PickTile[] } | null;
    if (!ts) return null;
    const hit = this.pickIn(ts._selectedTiles, ray, maxDist, force);
    if (hit || !force) return hit;
    // zapas: kafelki z ostatnich ~2 s, które wciąż są w pamięci
    const recent: PickTile[] = [];
    for (const [t, last] of this.recentTiles) if (this.pickFrame - last <= 120 && t.contentReady && t.content) recent.push(t);
    return recent.length ? this.pickIn(recent, ray, maxDist, force) : null;
  }

  private pickIn(tiles: PickTile[], ray: CesiumNS.Ray, maxDist: number, force: boolean): CesiumNS.Cartesian3 | null {
    const C = this.C;
    const cands: { d: number; t: PickTile }[] = [];
    for (const t of tiles) {
      if (!t.content?.pick) continue;
      const bs = t.contentBoundingVolume.boundingSphere;
      const d = Math.max(0, C.Cartesian3.distance(bs.center, ray.origin) - bs.radius);
      if (d > maxDist) continue;
      if (!C.IntersectionTests.raySphere(ray, bs)) continue;
      cands.push({ d, t });
    }
    cands.sort((a, b) => a.d - b.d);
    let best: CesiumNS.Cartesian3 | null = null;
    let bestD = maxDist;
    for (const { d, t } of cands) {
      if (d > bestD) break;
      const hd = this.picker.intersectContent(t.content as object, ray.origin, ray.direction, bestD, force);
      if (hd === null || hd > bestD) continue;
      bestD = hd;
      best = C.Cartesian3.add(ray.origin, C.Cartesian3.multiplyByScalar(ray.direction, hd, new C.Cartesian3()), new C.Cartesian3());
    }
    return best;
  }

  private downRay(x: number, z: number, fromY: number) {
    const C = this.C;
    const origin = this.toCartesian(x, fromY, z);
    const dir = C.Cartesian3.negate(C.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, new C.Cartesian3()), new C.Cartesian3());
    return new C.Ray(origin, dir);
  }

  groundHeight(x: number, z: number, fromY: number, range = 40): number | null {
    const C = this.C;
    const hit = this.pickTiles(this.downRay(x, z, fromY), range);
    if (hit) return C.Cartographic.fromCartesian(hit).height;
    // teren Cesium tylko tam, gdzie Google nie ma danych – gdzie indziej jest zbyt zgrubny (auto wpadało pod model)
    const ll = worldToLatLon(x, 0, z);
    if (this.inHole(ll.lat, ll.lon)) {
      const h = this.scene.globe.getHeight(C.Cartographic.fromDegrees(ll.lon, ll.lat));
      if (h !== undefined) return h;
    }
    return null;
  }

  obstacle(x: number, z: number, y: number, dx: number, dz: number, maxLen: number): number | null {
    const C = this.C;
    const origin = this.toCartesian(x, y, z);
    const end = this.toCartesian(x + dx * maxLen, y, z + dz * maxLen);
    const dir = C.Cartesian3.normalize(C.Cartesian3.subtract(end, origin, new C.Cartesian3()), new C.Cartesian3());
    const hit = this.pickTiles(new C.Ray(origin, dir), maxLen, false);
    return hit ? C.Cartesian3.distance(origin, hit) : null;
  }

  /** wysokość terenu z góry (spawn, znaczniki): CPU, a gdy brak – GPU sampleHeight */
  sampleHeight(x: number, z: number): number | null {
    const C = this.C;
    const hit = this.pickTiles(this.downRay(x, z, 1500), 2500);
    if (hit) return C.Cartographic.fromCartesian(hit).height;
    const ll = worldToLatLon(x, 0, z);
    const h = this.scene.sampleHeight(C.Cartographic.fromDegrees(ll.lon, ll.lat), this.exclude as object[]);
    return h ?? null;
  }

  /** odległość od kamery do przeszkody (np. kamienicy) na odcinku */
  occlusion = (from: THREE.Vector3, to: THREE.Vector3): number | null => {
    const C = this.C;
    const a = this.toCartesian(from.x, from.y, from.z);
    const b = this.toCartesian(to.x, to.y, to.z);
    const len = C.Cartesian3.distance(a, b);
    const dir = C.Cartesian3.normalize(C.Cartesian3.subtract(b, a, new C.Cartesian3()), new C.Cartesian3());
    const hit = this.pickTiles(new C.Ray(a, dir), len, false);
    return hit ? C.Cartesian3.distance(a, hit) : null;
  };

  /** stan wczytywania kafelków (ekran ładowania) */
  tileStats() {
    const st = (this.tileset as unknown as { statistics?: { numberOfPendingRequests: number; numberOfTilesProcessing: number; numberOfTilesWithContentReady: number; selected: number } } | null)?.statistics;
    return {
      pending: st?.numberOfPendingRequests ?? 0,
      processing: st?.numberOfTilesProcessing ?? 0,
      ready: st?.numberOfTilesWithContentReady ?? 0,
      selected: st?.selected ?? 0,
      loaded: this.tilesSettled(),
    };
  }

  // ------------------------------------------------------------ auto
  /** Eksportuje grupę Three.js do glb i wczytuje jako Cesium Model (przód = +X). */
  private async loadGroup(group: THREE.Object3D, customShader?: CesiumNS.CustomShader): Promise<CesiumNS.Model> {
    const C = this.C;
    const wrapper = new THREE.Group();
    wrapper.rotation.y = -Math.PI / 2; // Cesium (forwardAxis X): przód musi wskazywać +X – w Three patrzy w -Z
    wrapper.add(group);
    wrapper.updateMatrixWorld(true);
    const glb = (await new GLTFExporter().parseAsync(wrapper, { binary: true, onlyVisible: false })) as ArrayBuffer;
    wrapper.remove(group);
    if (this.disposed) throw new DisposedError();
    const url = URL.createObjectURL(new Blob([glb], { type: "model/gltf-binary" }));
    const model = await C.Model.fromGltfAsync({
      url,
      forwardAxis: C.Axis.X,
      upAxis: C.Axis.Y,
      shadows: C.ShadowMode.DISABLED,
      backFaceCulling: false,
      scene: this.scene,
      customShader,
    });
    this.scene.primitives.add(model);
    // Model staje się gotowy dopiero w trakcie aktualizacji sceny – renderuj, aż będzie gotowy
    await new Promise<void>((res) => {
      const tick = () => {
        if (model.ready || this.disposed) return res();
        this.viewer.render();
        setTimeout(tick, 16); // setTimeout: działa też w karcie w tle
      };
      tick();
    });
    URL.revokeObjectURL(url);
    if (this.disposed) throw new DisposedError();
    return model;
  }

  /**
   * Lekki "lakier" maski: zamiast odbić otoczenia statyczny gradient nieba z efektem Fresnela
   * + odblask słońca. Model UNLIT – zero kosztownego oświetlenia, nie wpływa na FPS.
   */
  private paintShader(): CesiumNS.CustomShader {
    const C = this.C;
    return new C.CustomShader({
      lightingModel: C.LightingModel.UNLIT,
      fragmentShaderText: `
        void fragmentMain(FragmentInput fsInput, inout czm_modelMaterial material) {
          vec3 n = normalize(fsInput.attributes.normalEC);
          vec3 v = normalize(-fsInput.attributes.positionEC);
          if (dot(n, v) < 0.0) n = -n;
          vec3 l = normalize(czm_lightDirectionEC);
          vec3 upEC = normalize((czm_view * vec4(normalize(czm_viewerPositionWC), 0.0)).xyz);
          float paint = 1.0 - smoothstep(0.3, 0.7, material.roughness);
          vec3 base = material.diffuse;
          vec3 rf = reflect(-v, n);
          float e = dot(rf, upEC);
          vec3 sky = mix(vec3(0.62, 0.66, 0.72), vec3(0.36, 0.56, 0.9), smoothstep(0.0, 0.55, e));
          vec3 env = mix(vec3(0.16, 0.15, 0.15), sky, smoothstep(-0.12, 0.02, e));
          float fres = 0.04 + 0.96 * pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 5.0);
          float ndl = max(dot(n, l), 0.0);
          vec3 h = normalize(l + v);
          float spec = pow(max(dot(n, h), 0.0), 220.0) * 3.0 + pow(max(dot(n, h), 0.0), 24.0) * 0.12;
          vec3 col = base * (0.32 + 0.7 * ndl);
          col = mix(col, env, fres * (0.2 + 0.65 * paint));
          col += paint * (0.12 * env * base + spec * vec3(1.0, 0.95, 0.88));
          material.diffuse = col;
        }`,
    });
  }

  /** Buduje auto (i maskę do kamery z maski) z modeli Three.js i wczytuje do Cesium. */
  async buildCar(color: string): Promise<CarModel> {
    const car = createCarModel(color);
    const model = await this.loadGroup(car.root);
    const hood = await this.loadGroup(createHoodModel(color), this.paintShader());
    if (this.hoodPrimitive) this.scene.primitives.remove(this.hoodPrimitive);
    this.hoodPrimitive = hood;
    this.hoodNode = hood.getNode("hood_body") ?? null;
    this.exclude.push(hood);
    hood.show = false;

    if (this.carPrimitive) {
      this.scene.primitives.remove(this.carPrimitive);
      this.exclude = this.exclude.filter((o) => o !== this.carPrimitive);
    }
    this.carPrimitive = model;
    this.exclude.push(model);
    this.car = car;
    this.carNodes = [];
    const bind = (obj: THREE.Object3D, kind: "matrix" | "show") => {
      const node = model.getNode(obj.name);
      if (node) this.carNodes.push({ node, obj, kind });
    };
    bind(car.body, "matrix");
    for (const w of car.wheels) {
      bind(w.pivot, "matrix");
      bind(w.spin, "matrix");
    }
    car.body.traverse((o) => {
      if (["brake_on", "reverse_on", "head_on", "blink_l", "blink_r"].includes(o.name)) bind(o, "show");
    });
    return car;
  }

  // ------------------------------------------------------------ podkład jezdni pod skanem
  /**
   * Pod koronami drzew skan Google nie ma jezdni (korona „spływa” na ziemię, pod spodem pustka).
   * Wzdłuż ulic wokół auta mierzymy wysokość nawierzchni (promień od spodu – pierwsza trafiona
   * powierzchnia to asfalt), w lukach interpolujemy, i 25 cm niżej rysujemy własny asfalt:
   * tam, gdzie skan ma drogę, podkład jest schowany; pod drzewami wypełnia dziurę.
   */
  private road: {
    sx: Float32Array;
    sz: Float32Array;
    sh: Float32Array; // zmierzona wysokość (NaN = brak)
    sd: Float32Array; // odległość od auta przy pomiarze (LOD)
    tried: Float64Array;
    hole: Uint8Array; // 1 = potwierdzona dziura: z góry coś nad jezdnią, od spodu brak nawierzchni
    est: Float32Array; // zmierzona lub interpolowana
    stamp: Int32Array;
    pass: number;
    adj: number[][];
    edges: { a: number; b: number; w: number }[];
    grid: Map<number, number[]>;
    nextAt: number;
    prim: CesiumNS.Primitive | null;
  } | null = null;

  private static readonly UNDERLAY_R = 120;

  setRoadNetwork(net: RoadNetwork) {
    const xs: number[] = [], zs: number[] = [];
    const nodeSample = new Map<number, number>();
    const adj: number[][] = [];
    const edges: { a: number; b: number; w: number }[] = [];
    const add = (x: number, z: number) => {
      xs.push(x);
      zs.push(z);
      adj.push([]);
      return xs.length - 1;
    };
    const ofNode = (n: number) => {
      let i = nodeSample.get(n);
      if (i === undefined) nodeSample.set(n, (i = add(net.nx[n], net.nz[n])));
      return i;
    };
    const link = (p: number, q: number, w: number) => {
      adj[p].push(q);
      adj[q].push(p);
      edges.push({ a: p, b: q, w });
    };
    for (const w of net.ways) {
      const width = ROAD_WIDTH[w.cls] ?? 6;
      let prev = -1;
      w.nodes.forEach((n, i) => {
        const cur = ofNode(n);
        if (i > 0) {
          const x0 = net.nx[w.nodes[i - 1]], z0 = net.nz[w.nodes[i - 1]];
          const k = Math.ceil(Math.hypot(net.nx[n] - x0, net.nz[n] - z0) / 10);
          let p = prev;
          for (let j = 1; j < k; j++) {
            const m = add(x0 + ((net.nx[n] - x0) * j) / k, z0 + ((net.nz[n] - z0) * j) / k);
            link(p, m, width);
            p = m;
          }
          link(p, cur, width);
        }
        prev = cur;
      });
    }
    const N = xs.length;
    const grid = new Map<number, number[]>();
    for (let i = 0; i < N; i++) {
      const key = Math.floor(xs[i] / 50) * 100000 + Math.floor(zs[i] / 50);
      let l = grid.get(key);
      if (!l) grid.set(key, (l = []));
      l.push(i);
    }
    this.road = {
      sx: Float32Array.from(xs),
      sz: Float32Array.from(zs),
      sh: new Float32Array(N).fill(NaN),
      sd: new Float32Array(N),
      tried: new Float64Array(N),
      hole: new Uint8Array(N),
      est: new Float32Array(N),
      stamp: new Int32Array(N),
      pass: 0,
      adj,
      edges,
      grid,
      nextAt: 0,
      prim: null,
    };
  }

  private nearSamples(x: number, z: number, rad: number, fn: (i: number) => void) {
    const rd = this.road!;
    for (let gx = Math.floor((x - rad) / 50); gx <= Math.floor((x + rad) / 50); gx++)
      for (let gz = Math.floor((z - rad) / 50); gz <= Math.floor((z + rad) / 50); gz++) for (const i of rd.grid.get(gx * 100000 + gz) ?? []) fn(i);
  }

  /** wysokość nawierzchni: promień od spodu, start poniżej spodziewanej jezdni */
  private roadSurfaceAt(x: number, z: number, guess: number, win: number): number | null {
    const C = this.C;
    const origin = this.toCartesian(x, guess - win, z);
    const dir = C.Ellipsoid.WGS84.geodeticSurfaceNormal(origin, new C.Cartesian3());
    const hit = this.pickTiles(new C.Ray(origin, dir), win * 2, false);
    if (!hit) return null;
    const h = C.Cartographic.fromCartesian(hit).height;
    return h <= guess + win ? h : null;
  }

  /** wysokość jezdni z podkładu (zmierzona lub interpolowana) – dla auta nad pustką pod drzewami */
  roadEstimate = (x: number, z: number): number | null => {
    const rd = this.road;
    if (!rd) return null;
    let best: number | null = null, bd = 12;
    this.nearSamples(x, z, 12, (i) => {
      if (rd.stamp[i] !== rd.pass) return;
      for (const j of rd.adj[i]) {
        if (rd.stamp[j] !== rd.pass) continue;
        const ax = rd.sx[i], az = rd.sz[i], dx = rd.sx[j] - ax, dz = rd.sz[j] - az;
        const L2 = dx * dx + dz * dz || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
        const d = Math.hypot(x - ax - dx * t, z - az - dz * t);
        if (d < bd) {
          bd = d;
          best = rd.est[i] + (rd.est[j] - rd.est[i]) * t;
        }
      }
    });
    return best;
  };

  private updateUnderlay(x: number, y: number, z: number) {
    const rd = this.road;
    if (!rd || this.source === "ion-osm") return;
    const now = performance.now();
    if (now < rd.nextAt) return;
    rd.nextAt = now + 300;
    const C = this.C;
    try {
      const R = CesiumWorld.UNDERLAY_R;
      let start = -1, sd = 30;
      this.nearSamples(x, z, 30, (i) => {
        const d = Math.hypot(rd.sx[i] - x, rd.sz[i] - z);
        if (d < sd) {
          sd = d;
          start = i;
        }
      });
      const pass = ++rd.pass;
      if (start < 0) return;
      // BFS po ulicach: wysokość i spadek sąsiada to punkt wyjścia dla kolejnej próbki
      let budget = 50;
      const grade = new Map<number, number>([[start, 0]]);
      rd.est[start] = y;
      rd.stamp[start] = pass;
      const queue = [start];
      const unmeasured: number[] = [];
      for (let qi = 0; qi < queue.length; qi++) {
        const i = queue[qi];
        const guess = rd.est[i];
        const d = Math.hypot(rd.sx[i] - x, rd.sz[i] - z);
        let h = rd.sh[i];
        const known = !Number.isNaN(h);
        const stale = !known ? now - rd.tried[i] > 1500 : (rd.sd[i] > 30 && rd.sd[i] > d * 2) || Math.abs(h - guess) > 8;
        if (stale && budget > 0) {
          budget--;
          let m = this.roadSurfaceAt(rd.sx[i], rd.sz[i], guess, i === start ? 2 : 3);
          let hole = false;
          if (m === null) {
            // promień z góry: trafienie przy przewidywanej jezdni lub niżej = zwykła nawierzchnia;
            // wyraźnie wyżej (korona drzewa, bryła) albo pusto blisko auta = dziura w skanie
            const top = this.pickTiles(this.downRay(rd.sx[i], rd.sz[i], guess + 40), 90);
            if (top) {
              const th = C.Cartographic.fromCartesian(top).height;
              if (th <= guess + 0.6) m = th;
              else hole = true;
            } else if (d < 70) hole = true; // blisko auta kafelki są wczytane – pusto = dziura w skanie
          }
          if (m !== null) {
            rd.sh[i] = h = m;
            rd.sd[i] = d;
            rd.hole[i] = 0;
          } else if (!known) {
            rd.tried[i] = now;
            rd.hole[i] = hole ? 1 : 0;
          }
        }
        if (Number.isNaN(h)) unmeasured.push(i);
        else rd.est[i] = h;
        const base = rd.est[i], gr = grade.get(i) ?? 0;
        for (const j of rd.adj[i]) {
          if (rd.stamp[j] === pass) continue;
          if (Math.hypot(rd.sx[j] - x, rd.sz[j] - z) > R) continue;
          const len = Math.hypot(rd.sx[j] - rd.sx[i], rd.sz[j] - rd.sz[i]);
          rd.stamp[j] = pass;
          rd.est[j] = base + gr * len;
          const hj = rd.sh[j];
          grade.set(j, Number.isNaN(hj) || len < 1 ? gr : Math.max(-0.12, Math.min(0.12, (hj - base) / len)));
          queue.push(j);
        }
      }
      // luki (pod koronami) – interpolacja między zmierzonymi punktami wzdłuż ulic
      for (let it = 0; it < 40; it++)
        for (const i of unmeasured) {
          let sum = 0, cnt = 0;
          for (const j of rd.adj[i])
            if (rd.stamp[j] === pass) {
              sum += rd.est[j];
              cnt++;
            }
          if (cnt) rd.est[i] = sum / cnt;
        }

      // geometria podkładu: czworokąt na krawędź (wydłużony, by domknąć łuki), 25 cm pod nawierzchnią
      const pos: number[] = [];
      const idx: number[] = [];
      const v = new C.Cartesian3();
      const put = (px: number, h: number, pz: number) => {
        this.toCartesian(px, h, pz, v);
        pos.push(v.x, v.y, v.z);
      };
      for (const ed of rd.edges) {
        if (rd.stamp[ed.a] !== pass || rd.stamp[ed.b] !== pass) continue;
        // tylko tam, gdzie pomiar faktycznie nie znalazł nawierzchni (dziura pod koroną)
        const holeA = Number.isNaN(rd.sh[ed.a]) && rd.hole[ed.a] === 1, holeB = Number.isNaN(rd.sh[ed.b]) && rd.hole[ed.b] === 1;
        if (!holeA && !holeB) continue;
        const ax = rd.sx[ed.a], az = rd.sz[ed.a], bx = rd.sx[ed.b], bz = rd.sz[ed.b];
        const L = Math.hypot(bx - ax, bz - az);
        if (L < 0.1) continue;
        const dx = (bx - ax) / L, dz = (bz - az) / L;
        const hw = ed.w / 2 + 2.5, ext = ed.w * 0.5 + 1.5; // z chodnikami (pod koronami też ich brak)
        const px = -dz * hw, pz = dx * hw;
        const ha = rd.est[ed.a] - 0.25, hb = rd.est[ed.b] - 0.25;
        const x0 = ax - dx * ext, z0 = az - dz * ext, x1 = bx + dx * ext, z1 = bz + dz * ext;
        const k = pos.length / 3;
        put(x0 + px, ha, z0 + pz);
        put(x0 - px, ha, z0 - pz);
        put(x1 + px, hb, z1 + pz);
        put(x1 - px, hb, z1 - pz);
        idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
      let prim: CesiumNS.Primitive | null = null;
      if (idx.length) {
        const values = new Float64Array(pos);
        const geometry = new C.Geometry({
          attributes: {
            position: new C.GeometryAttribute({ componentDatatype: C.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values }),
          } as unknown as CesiumNS.GeometryAttributes,
          indices: pos.length / 3 > 65535 ? new Uint32Array(idx) : new Uint16Array(idx),
          primitiveType: C.PrimitiveType.TRIANGLES,
          boundingSphere: C.BoundingSphere.fromVertices(pos),
        });
        prim = new C.Primitive({
          geometryInstances: new C.GeometryInstance({
            geometry,
            attributes: { color: C.ColorGeometryInstanceAttribute.fromColor(C.Color.fromBytes(84, 86, 90)) },
          }),
          appearance: new C.PerInstanceColorAppearance({ flat: true, translucent: false, closed: false }),
          asynchronous: false,
          allowPicking: false,
        });
        this.scene.primitives.add(prim);
      }
      if (rd.prim) this.scene.primitives.remove(rd.prim);
      rd.prim = prim;
    } catch (e) {
      console.warn("podkład jezdni", e);
    }
  }

  setCarVisible(v: boolean) {
    const car = v && !this.hoodView;
    if (this.carPrimitive && this.carPrimitive.show !== car) this.carPrimitive.show = car;
    const hood = v && this.hoodView;
    if (this.hoodPrimitive && this.hoodPrimitive.show !== hood) this.hoodPrimitive.show = hood;
  }

  /** kamera z maski: zamiast całego auta rysujemy tylko dopracowaną maskę */
  setHoodView(on: boolean) {
    this.hoodView = on;
  }

  /** Synchronizuje Cesium Model z pozycją z fizyki i stanem rigu Three.js. */
  syncCar(x: number, y: number, z: number, heading: number, pitch: number, roll: number) {
    const C = this.C;
    const m = this.carPrimitive;
    if (!m) return;
    const pos = this.toCartesian(x, y, z);
    if (this.road) this.updateUnderlay(x, y, z);
    // Cesium: heading 0 = model +X na wschód; w grze heading 0 = północ
    this.hpr.heading = heading - Math.PI / 2;
    this.hpr.pitch = pitch;
    this.hpr.roll = -roll;
    m.modelMatrix = C.Transforms.headingPitchRollToFixedFrame(pos, this.hpr, C.Ellipsoid.WGS84, undefined, this.scratchMatrix);
    if (this.hoodPrimitive && this.hoodView) {
      this.hoodPrimitive.modelMatrix = m.modelMatrix;
      if (this.hoodNode && this.car) {
        this.car.body.updateMatrix();
        this.hoodNode.matrix = C.Matrix4.fromColumnMajorArray(this.car.body.matrix.elements as unknown as number[]);
      }
    }
    for (const n of this.carNodes) {
      if (n.kind === "show") {
        n.node.show = n.obj.visible;
      } else {
        n.obj.updateMatrix();
        n.node.matrix = C.Matrix4.fromColumnMajorArray(n.obj.matrix.elements as unknown as number[]);
      }
    }
  }

  // ------------------------------------------------------------ znaczniki celu / checkpointy
  /**
   * Znacznik: wysoka kolumna światła + okrąg na ziemi, albo (gate) brama w poprzek całej jezdni:
   * półprzezroczysta ściana od krawężnika do krawężnika i dwa słupki – widoczna też na zboczach.
   */
  createMarker(color: string, radius: number, gate?: { dx: number; dz: number; half: number }): Marker {
    const C = this.C;
    const col = C.Color.fromCssColorString(color);
    if (gate) return this.createGate(col, radius, gate);
    const beam = this.viewer.entities.add({
      cylinder: {
        length: 420,
        topRadius: radius * 0.35,
        bottomRadius: radius * 0.6,
        material: col.withAlpha(0.32),
        outline: false,
      },
    });
    const ring = this.viewer.entities.add({
      ellipse: {
        semiMajorAxis: radius,
        semiMinorAxis: radius,
        material: col.withAlpha(0.35),
        outline: true,
        outlineColor: col,
        height: 0,
      },
    });
    this.exclude.push(beam, ring);
    const toCart = (x: number, h: number, z: number) => this.toCartesian(x, h, z);
    const marker: Marker = {
      x: 0, z: 0, h: 0, refined: false,
      entities: [beam, ring],
      setPosition(x, z, h) {
        marker.x = x; marker.z = z; marker.h = h;
        beam.position = new C.ConstantPositionProperty(toCart(x, h + 110, z));
        ring.position = new C.ConstantPositionProperty(toCart(x, h + 0.4, z));
        ring.ellipse!.height = new C.ConstantProperty(h + 0.4);
      },
      setVisible(v) {
        beam.show = v;
        ring.show = v;
      },
    };
    return marker;
  }

  private createGate(col: CesiumNS.Color, radius: number, gate: { dx: number; dz: number; half: number }): Marker {
    const C = this.C;
    // normalna (w poprzek jezdni) do kierunku jazdy (dx, dz)
    const nx = -gate.dz, nz = gate.dx;
    const beam = this.viewer.entities.add({
      cylinder: { length: 420, topRadius: radius * 0.35, bottomRadius: radius * 0.6, material: col.withAlpha(0.22), outline: false },
    });
    const wall = this.viewer.entities.add({
      wall: { positions: [], material: col.withAlpha(0.3), outline: false },
    });
    const top = this.viewer.entities.add({
      polyline: { positions: [], width: 6, material: col.withAlpha(0.95) },
    });
    const posts = [0, 1].map(() =>
      this.viewer.entities.add({ cylinder: { length: 6.5, topRadius: 0.35, bottomRadius: 0.35, material: col.withAlpha(0.95), outline: false } })
    );
    const ents = [beam, wall, top, ...posts];
    this.exclude.push(...ents);
    const toCart = (x: number, h: number, z: number) => this.toCartesian(x, h, z);
    const H = 5.5;
    const marker: Marker = {
      x: 0, z: 0, h: 0, refined: false,
      entities: ents,
      setPosition(x, z, h) {
        marker.x = x; marker.z = z; marker.h = h;
        const ax = x - nx * gate.half, az = z - nz * gate.half;
        const bx = x + nx * gate.half, bz = z + nz * gate.half;
        beam.position = new C.ConstantPositionProperty(toCart(x, h + 110, z));
        const w = wall.wall!;
        w.positions = new C.ConstantProperty([toCart(ax, h + H, az), toCart(bx, h + H, bz)]);
        w.minimumHeights = new C.ConstantProperty([h - 2, h - 2]);
        w.maximumHeights = new C.ConstantProperty([h + H, h + H]);
        top.polyline!.positions = new C.ConstantProperty([toCart(ax, h + H, az), toCart(bx, h + H, bz)]);
        posts[0].position = new C.ConstantPositionProperty(toCart(ax, h + H / 2 - 0.5, az));
        posts[1].position = new C.ConstantPositionProperty(toCart(bx, h + H / 2 - 0.5, bz));
      },
      setVisible(v) {
        for (const e of ents) e.show = v;
      },
    };
    return marker;
  }

  /** dociąga znacznik do faktycznej wysokości terenu, gdy kafelki w okolicy są wczytane */
  refineMarker(m: Marker) {
    const h = this.sampleHeight(m.x, m.z);
    if (h !== null) {
      m.setPosition(m.x, m.z, h);
      m.refined = true;
    }
  }

  removeMarker(m: Marker) {
    for (const e of m.entities) this.viewer.entities.remove(e);
    this.exclude = this.exclude.filter((o) => !m.entities.includes(o as CesiumNS.Entity));
  }

  // ------------------------------------------------------------ kamera i render
  /** Kopiuje wirtualną kamerę Three.js (pozycja, kierunek, FOV) do kamery Cesium. */
  applyCamera() {
    const C = this.C;
    const cam3 = this.camera3;
    cam3.updateMatrixWorld();
    const p = cam3.position;
    const dir3 = new THREE.Vector3(0, 0, -1).applyQuaternion(cam3.quaternion);
    const up3 = new THREE.Vector3(0, 1, 0).applyQuaternion(cam3.quaternion);
    const pos = this.toCartesian(p.x, p.y, p.z);
    const ahead = this.toCartesian(p.x + dir3.x * 20, p.y + dir3.y * 20, p.z + dir3.z * 20);
    const upPt = this.toCartesian(p.x + up3.x * 20, p.y + up3.y * 20, p.z + up3.z * 20);
    const direction = C.Cartesian3.normalize(C.Cartesian3.subtract(ahead, pos, new C.Cartesian3()), new C.Cartesian3());
    const up = C.Cartesian3.normalize(C.Cartesian3.subtract(upPt, pos, new C.Cartesian3()), new C.Cartesian3());
    this.scene.camera.setView({ destination: pos, orientation: { direction, up } });
    const frustum = this.scene.camera.frustum as CesiumNS.PerspectiveFrustum;
    const canvas = this.scene.canvas;
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const vfov = THREE.MathUtils.degToRad(cam3.fov);
    frustum.fov = aspect >= 1 ? 2 * Math.atan(Math.tan(vfov / 2) * aspect) : vfov;
    frustum.near = 0.3;
    cam3.aspect = aspect;
  }

  /**
   * Render niewidoczny dla gracza z innego punktu (wczytywanie na zaś): Cesium wybiera i pobiera
   * kafelki dla tego widoku. Zaraz potem gra renderuje właściwą klatkę, więc na ekranie zostaje ona.
   */
  renderView(pos: THREE.Vector3, look: THREE.Vector3, fov = 80) {
    const cam3 = this.camera3;
    const p = cam3.position.clone(), q = cam3.quaternion.clone(), f = cam3.fov;
    cam3.position.copy(pos);
    cam3.fov = fov;
    cam3.lookAt(look);
    this.applyCamera();
    this.viewer.render();
    cam3.position.copy(p);
    cam3.quaternion.copy(q);
    cam3.fov = f;
  }

  render() {
    this.picker?.newFrame();
    this.cleaner?.process();
    this.viewer.resize();
    try {
      this.viewer.render();
      this.rememberSelected();
    } catch (e) {
      // zabezpieczenie: jeśli efekt obrazu zawiedzie na tej karcie/sterowniku – usuń go i rysuj dalej bez niego
      if (!this.finish) throw e;
      console.warn("Efekt obrazu wyłączony po błędzie renderowania", e);
      try {
        this.scene.postProcessStages.remove(this.finish);
      } catch {
        /* już usunięty */
      }
      this.finish = null;
      this.viewer.render();
    }
  }

  get canvas() {
    return this.viewer.canvas;
  }

  dispose() {
    this.disposed = true;
    if (this.viewer && !this.viewer.isDestroyed()) this.viewer.destroy();
  }
}
