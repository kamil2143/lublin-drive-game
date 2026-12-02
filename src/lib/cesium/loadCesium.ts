/**
 * Ładuje CesiumJS jako skrypt z /cesium/Cesium.js (zasoby skopiowane do public/cesium).
 * Omija problemy bundlera z Cesium; typy pochodzą z pakietu `cesium`.
 */
import type * as CesiumNS from "cesium";

export type CesiumModule = typeof CesiumNS;

declare global {
  interface Window {
    Cesium?: CesiumModule;
    CESIUM_BASE_URL?: string;
  }
}

let loading: Promise<CesiumModule> | null = null;

export function loadCesium(): Promise<CesiumModule> {
  if (window.Cesium) return Promise.resolve(window.Cesium);
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    window.CESIUM_BASE_URL = "/cesium/";
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/cesium/Widgets/widgets.css";
    document.head.appendChild(css);
    const s = document.createElement("script");
    s.src = "/cesium/Cesium.js";
    s.async = true;
    s.onload = () => (window.Cesium ? resolve(window.Cesium) : reject(new Error("CesiumJS nie zainicjalizował się")));
    s.onerror = () => reject(new Error("Nie można wczytać /cesium/Cesium.js – uruchom npm install"));
    document.head.appendChild(s);
  });
  return loading;
}
