"use client";
import { useEffect, useRef, useState } from "react";
import { Download, HardDrive } from "lucide-react";
import { downloadMap, formatMB, mapStatus, registerMapWorker, type MapManifest } from "@/lib/map/mapCache";

type State =
  | { kind: "checking" }
  | { kind: "missing"; manifest: MapManifest; cached: number }
  | { kind: "downloading"; manifest: MapManifest; loaded: number; speed: number }
  | { kind: "error"; message: string }
  | { kind: "nomap" };

/**
 * Ekran "Pobierz mapę": jednorazowe pobranie mapy Lublina (GUGiK) do pamięci przeglądarki.
 * Gdy mapa jest już w cache – od razu woła onReady (bez pokazywania ekranu).
 */
export function MapDownload({ onReady }: { onReady: () => void }) {
  const [st, setSt] = useState<State>({ kind: "checking" });
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      try {
        await registerMapWorker();
        const s = await mapStatus();
        if (!s.manifest) return setSt({ kind: "nomap" });
        if (s.ready) return onReady();
        setSt({ kind: "missing", manifest: s.manifest, cached: s.cachedBytes });
      } catch (e) {
        setSt({ kind: "error", message: (e as Error).message });
      }
    })();
  }, [onReady]);

  const start = async (manifest: MapManifest) => {
    const t0 = performance.now();
    let first = -1;
    setSt({ kind: "downloading", manifest, loaded: 0, speed: 0 });
    try {
      await downloadMap(manifest, (loaded) => {
        if (first < 0) first = loaded;
        const sec = (performance.now() - t0) / 1000;
        setSt({ kind: "downloading", manifest, loaded, speed: sec > 0.5 ? (loaded - first) / sec : 0 });
      });
      onReady();
    } catch (e) {
      setSt({ kind: "error", message: (e as Error).message });
    }
  };

  if (st.kind === "checking") return null;
  const total = "manifest" in st ? st.manifest.totalBytes : 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[radial-gradient(ellipse_at_50%_30%,#1c2230_0%,#0a0c10_70%)] p-4">
      <div className="hud-panel w-full max-w-lg !bg-[var(--hud-bg-strong)] p-7">
        <div className="hud-label">Lublin 3D</div>
        <h1 className="hud-display mt-1 text-[38px] font-bold uppercase leading-none">Mapa Lublina</h1>
        <p className="mt-3 text-sm leading-relaxed text-[var(--hud-dim)]">
          Trójwymiarowy model centrum Lublina (9 × 9 km): budynki z dachami, ortofotomapa i rzeźba terenu z otwartych danych GUGiK.
          Mapa pobiera się raz i zostaje w pamięci przeglądarki – kolejne uruchomienia są natychmiastowe, bez doczytywania w trakcie jazdy.
        </p>

        {st.kind === "missing" && (
          <>
            <div className="mt-5 flex items-center gap-3 rounded-lg border border-[var(--hud-border)] px-4 py-3 text-sm">
              <HardDrive size={18} className="text-[var(--hud-dim)]" />
              <span>
                Rozmiar: <span className="hud-num text-[16px] font-semibold">{formatMB(total)}</span>
                {st.cached > 0 && <span className="text-[var(--hud-faint)]"> · już pobrano {formatMB(st.cached)}</span>}
              </span>
            </div>
            <button
              onClick={() => start(st.manifest)}
              className="mt-5 flex h-12 w-full items-center justify-center gap-2.5 rounded-lg bg-[var(--hud-text)] text-[#0a0c10] transition hover:bg-white"
            >
              <Download size={18} />
              <span className="hud-display text-[19px] font-bold uppercase tracking-wider">{st.cached > 0 ? "Dokończ pobieranie" : "Pobierz mapę"}</span>
            </button>
          </>
        )}

        {st.kind === "downloading" && (
          <div className="mt-6">
            <div className="flex items-baseline justify-between text-sm">
              <span className="hud-num text-[20px] font-semibold">{Math.floor((st.loaded / total) * 100)}%</span>
              <span className="hud-num text-[var(--hud-dim)]">
                {formatMB(st.loaded)} / {formatMB(total)}
                {st.speed > 0 && ` · ${(st.speed / 1e6).toFixed(1)} MB/s`}
              </span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10">
              <div className="h-full rounded-full bg-[var(--hud-text)] transition-[width] duration-200" style={{ width: `${(st.loaded / total) * 100}%` }} />
            </div>
            <p className="mt-3 text-xs text-[var(--hud-faint)]">Nie zamykaj karty. Przerwane pobieranie da się dokończyć później.</p>
          </div>
        )}

        {st.kind === "error" && (
          <div className="mt-5 rounded-lg border border-red-400/30 bg-red-500/10 px-4 py-3 text-sm text-red-200">
            {st.message}
            <button className="ml-2 underline" onClick={() => location.reload()}>Spróbuj ponownie</button>
          </div>
        )}
        {st.kind === "nomap" && (
          <div className="mt-5 rounded-lg border border-[var(--hud-border)] px-4 py-3 text-sm text-[var(--hud-dim)]">
            Brak zbudowanej mapy na serwerze. Uruchom <code className="text-white">npm run build:map</code>.
          </div>
        )}
        <div className="mt-6 text-[11px] text-[var(--hud-faint)]">Dane: Główny Urząd Geodezji i Kartografii (geoportal.gov.pl) · © OpenStreetMap</div>
      </div>
    </div>
  );
}
