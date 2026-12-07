/** Minimalny store stanu HUD (useSyncExternalStore) + ustawienia w localStorage. */
import { useSyncExternalStore } from "react";

export type GameMode = "free" | "race";
export type Phase = "token" | "loading" | "menu" | "playing";
export type Quality = "low" | "medium" | "high";

export interface Settings {
  quality: Quality;
  carColor: string;
  sensitivity: number;
  sound: boolean;
  volume: number;
  /** głośność radia 0..1 */
  radioVolume: number;
  /** ostatnio słuchana stacja (-1 = radio wyłączone) */
  radioStation: number;
  /** promień wczytywania okolicy przy starcie (m) */
  preloadRadius: number;
  /** wyostrzanie CAS + korekcja kolorów */
  sharpen: boolean;
  /** wygładzanie krawędzi MSAA: 1 = wył., 2×, 4× */
  msaa: number;
}

export interface RaceState {
  active: boolean;
  countdown: number; // >0 – odliczanie
  elapsed: number;
  checkpoint: number;
  total: number;
  routeName: string;
  finished: null | { time: number; best: number; rank: number; routeId: string };
}

export interface HudState {
  phase: Phase;
  loadingMsg: string;
  loadingProgress: number;
  source: string;
  attribution: string;
  street: string;
  district: string;
  mode: GameMode;
  startId: string;
  targetName: string;
  targetDist: number;
  cameraMode: string;
  toast: string | null;
  toastId: number;
  panel: null | "help" | "settings";
  race: RaceState;
  settings: Settings;
  fallbackReason: string | null;
  /** karta graficzna używana przez przeglądarkę (WebGL) */
  gpu: { name: string; integrated: boolean } | null;
  tilesLoading: number;
  /** ekran wczytywania miejsca startu (blokada spawnu do pełnej ostrości kafelków) */
  spawn: { active: boolean; progress: number; tiles: number; pending: number; msg: string };
  /** zmiana ulicy -> animowana notyfikacja */
  streetId: number;
  /** cel GPS: kierunek względem auta (rad, 0 = prosto) */
  targetBearing: number;
  targetKind: "none" | "random" | "waypoint" | "poi" | "race";
  mapOpen: boolean;
  /** przelot kamery nad autem po wczytaniu – HUD ukryty */
  intro: boolean;
  /** wyścig: jazda pod prąd względem trasy */
  wrongWay: boolean;
}

const SETTINGS_KEY = "lublin3d.settings";

function loadSettings(): Settings {
  const def: Settings = { quality: "medium", carColor: "#c8102e", sensitivity: 1, sound: true, volume: 0.7, radioVolume: 0.55, radioStation: -1, preloadRadius: 500, sharpen: true, msaa: 2 };
  if (typeof window === "undefined") return def;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (raw) return { ...def, ...JSON.parse(raw) };
  } catch {
    /* prywatne okno – zostają domyślne */
  }
  return def;
}

let state: HudState = {
  phase: "token",
  loadingMsg: "Wczytywanie sieci dróg Lublina…",
  loadingProgress: 0,
  source: "google",
  attribution: "© OpenStreetMap",
  street: "—",
  district: "Lublin",
  mode: "free",
  startId: "plac-litewski",
  targetName: "",
  targetDist: 0,
  cameraMode: "TPP daleko",
  toast: null,
  toastId: 0,
  panel: null,
  race: { active: false, countdown: 0, elapsed: 0, checkpoint: 0, total: 0, routeName: "", finished: null },
  settings: loadSettings(),
  fallbackReason: null,
  gpu: null,
  tilesLoading: 0,
  spawn: { active: false, progress: 0, tiles: 0, pending: 0, msg: "" },
  streetId: 0,
  targetBearing: 0,
  targetKind: "none",
  mapOpen: false,
  intro: false,
  wrongWay: false,
};

const listeners = new Set<() => void>();

export const hud = {
  get: () => state,
  set(patch: Partial<HudState>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  },
  setRace(patch: Partial<RaceState>) {
    hud.set({ race: { ...state.race, ...patch } });
  },
  setSettings(patch: Partial<Settings>) {
    const settings = { ...state.settings, ...patch };
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      /* ignoruj */
    }
    hud.set({ settings });
  },
  toast(msg: string) {
    hud.set({ toast: msg, toastId: state.toastId + 1 });
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useHud<T>(sel: (s: HudState) => T): T {
  return useSyncExternalStore(hud.subscribe, () => sel(state), () => sel(state));
}

// ---------- najlepsze czasy ----------
const TIMES_KEY = "lublin3d.bestTimes";
export interface TimeEntry {
  time: number;
  date: string;
  color: string;
}
export function loadTimes(): Record<string, TimeEntry[]> {
  try {
    return JSON.parse(window.localStorage.getItem(TIMES_KEY) || "{}");
  } catch {
    return {};
  }
}
export function saveTime(routeId: string, entry: TimeEntry): { best: number; rank: number } {
  const all = loadTimes();
  const list = [...(all[routeId] ?? []), entry].sort((a, b) => a.time - b.time).slice(0, 10);
  all[routeId] = list;
  try {
    window.localStorage.setItem(TIMES_KEY, JSON.stringify(all));
  } catch {
    /* ignoruj */
  }
  const rank = list.findIndex((e) => e === entry);
  return { best: list[0].time, rank: rank >= 0 ? rank + 1 : 11 };
}

export function formatTime(t: number) {
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}
