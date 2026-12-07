"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Game } from "./Game";
import { DisposedError } from "./CesiumWorld";
import { hud, useHud } from "@/lib/game/store";
import { checkToken, clearToken, envToken, storedToken } from "@/lib/cesium/token";
import { StreetSign } from "@/components/hud/StreetSign";
import { Speedometer } from "@/components/hud/Speedometer";
import { GpsBar, VectorMinimap } from "@/components/hud/VectorMinimap";
import { FullMap } from "@/components/hud/FullMap";
import { Attribution, HelpPanel, KeyHints, RaceTimer, SettingsPanel, Toast, TopBar, WrongWay } from "@/components/hud/Panels";
import { LoadingScreen, MainMenu, RaceOverlay, SpawnOverlay } from "@/components/hud/MainMenu";
import { TouchControls } from "@/components/hud/TouchControls";
import { TokenGate } from "@/components/hud/TokenGate";
import { MapDownload } from "@/components/hud/MapDownload";
import { Splash } from "@/components/hud/Splash";

/** źródło mapy: "google" = fotogrametria Google przez Cesium Ion (domyślnie), "local" = pobierana mapa GUGiK */
const MAP_SOURCE = (process.env.NEXT_PUBLIC_MAP_SOURCE || "google").toLowerCase();

type Auth = { token: string; google: boolean; note: string | null; local?: boolean };

export default function GameRoot() {
  const containerRef = useRef<HTMLDivElement>(null);
  const creditsRef = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [auth, setAuth] = useState<Auth | null>(null);
  const [checked, setChecked] = useState(false);
  const phase = useHud((s) => s.phase);
  const mapOpen = useHud((s) => s.mapOpen);
  const onMapReady = useCallback(() => {
    hud.set({ phase: "loading" });
    setAuth({ token: "", google: false, note: null, local: true });
  }, []);

  // token z przeglądarki lub .env.local – sprawdź w tle; ekran tokenu tylko, gdy go brak / jest zły
  useEffect(() => {
    if (MAP_SOURCE === "local") return; // mapa GUGiK nie wymaga tokenu – start po pobraniu mapy
    const t = storedToken() || envToken();
    if (!t) return setChecked(true);
    checkToken(t).then((r) => {
      if (r.ok) {
        hud.set({ phase: "loading" });
        setAuth({ token: t, google: r.google, note: r.google ? null : r.reason });
      } else if (storedToken()) clearToken();
      setChecked(true);
    });
  }, []);

  useEffect(() => {
    if (!auth) return;
    hud.set({ fallbackReason: auth.note });
    const g = new Game(containerRef.current!, creditsRef.current!);
    let alive = true;
    g.init(auth.token, auth.google, !!auth.local)
      .then(() => alive && setGame(g))
      .catch((e: Error) => {
        if (e instanceof DisposedError) return;
        console.error(e);
        if (alive) setError(e.message);
      });
    (window as unknown as { __game: Game }).__game = g;
    return () => {
      alive = false;
      g.dispose();
      setGame(null);
    };
  }, [auth]);

  const intro = useHud((s) => s.intro);
  const playing = phase === "playing" && !mapOpen && !intro;

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#0a0c10] select-none">
      <div ref={containerRef} className="cesium-host absolute inset-0 h-full w-full touch-none" />

      {playing && (
        <div className="pointer-events-none absolute inset-0 hud-enter">
          <div className="absolute left-4 top-4 sm:left-6 sm:top-6">
            <StreetSign />
          </div>
          <div className="absolute right-3 top-3 sm:right-5 sm:top-5">
            <TopBar game={game} />
          </div>
          <div className="absolute bottom-2 left-2 sm:bottom-4 sm:left-4">
            <Speedometer game={game} />
          </div>
          <div className="absolute bottom-8 right-3 flex flex-col items-end gap-2 sm:right-5">
            <GpsBar />
            <VectorMinimap game={game} />
            <KeyHints />
          </div>
          <RaceTimer />
          <TouchControls game={game} />
        </div>
      )}
      <div className={`pointer-events-none absolute inset-x-0 bottom-1 z-10 flex flex-col items-center gap-0.5 ${mapOpen ? "hidden" : ""}`}>
        <div ref={creditsRef} className="cesium-credits pointer-events-auto max-w-[50vw] text-center" />
        <Attribution />
      </div>

      <FullMap game={game} />
      <MainMenu game={game} />
      <RaceOverlay game={game} />
      <HelpPanel />
      <SettingsPanel game={game} />
      <Toast />
      <WrongWay />
      <SpawnOverlay />
      {phase !== "token" && <LoadingScreen />}
      {MAP_SOURCE === "local" && !auth && (
        <MapDownload onReady={onMapReady} />
      )}
      {MAP_SOURCE !== "local" && checked && !auth && (
        <TokenGate onReady={(token, google, note) => { hud.set({ phase: "loading" }); setAuth({ token, google, note }); }} />
      )}
      <Splash />
      {error && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#05040a] p-6 text-center text-white">
          <div>
            <div className="mb-2 text-2xl font-bold">Nie udało się uruchomić gry</div>
            <div className="text-white/60">{error}</div>
          </div>
        </div>
      )}
    </main>
  );
}
