"use client";
import { useEffect, useRef, useState } from "react";
import { Camera, Clapperboard, Loader2 } from "lucide-react";
import { Game, type StudioLog } from "./Game";
import { DisposedError } from "./CesiumWorld";
import { checkToken, envToken, storedToken } from "@/lib/cesium/token";

type Entry = { id: number; msg: string; level: "info" | "ok" | "warn" | "error"; thumb?: string; time: string };

/**
 * Studio (/studio, dev): przygotowanie materiałów menu i ekranu ładowania.
 * Pokazuje na żywo render Cesium, a w panelu – postęp, dziennik i miniatury zapisanych ujęć.
 */
export default function StudioRoot() {
  const hostRef = useRef<HTMLDivElement>(null);
  const creditsRef = useRef<HTMLDivElement>(null);
  const [game, setGame] = useState<Game | null>(null);
  const [status, setStatus] = useState("Łączenie z Cesium Ion…");
  const [busy, setBusy] = useState<null | "photos" | "film">(null);
  const [progress, setProgress] = useState(0);
  const [live, setLive] = useState("");
  const [log, setLog] = useState<Entry[]>([]);
  const idRef = useRef(0);

  useEffect(() => {
    const token = storedToken() || envToken();
    if (!token) {
      setStatus("Brak tokenu Cesium Ion – uruchom najpierw grę i wpisz token.");
      return;
    }
    const g = new Game(hostRef.current!, creditsRef.current!);
    (window as unknown as { __studio: Game }).__studio = g;
    let alive = true;
    checkToken(token)
      .then((r) => {
        if (!r.ok) throw new Error(r.reason);
        if (!r.google) throw new Error("Token nie ma dostępu do Google Photorealistic 3D Tiles");
        setStatus("Wczytywanie świata…");
        return g.init(token, true, false, { studio: true });
      })
      .then(() => {
        if (!alive) return;
        setGame(g);
        setStatus("Gotowe");
      })
      .catch((e: Error) => {
        if (e instanceof DisposedError) return;
        if (alive) setStatus(`Błąd: ${e.message}`);
      });
    return () => {
      alive = false;
      g.dispose();
    };
  }, []);

  const onLog: StudioLog = (e) => {
    if (e.progress !== undefined) setProgress(e.progress);
    if (e.live) return setLive(e.msg);
    setLive("");
    const now = new Date().toLocaleTimeString("pl-PL");
    setLog((l) => [{ id: ++idRef.current, msg: e.msg, level: e.level ?? "info", thumb: e.thumb, time: now }, ...l].slice(0, 80));
  };

  const run = async (kind: "photos" | "film") => {
    if (!game || busy) return;
    setBusy(kind);
    setProgress(0);
    try {
      if (kind === "photos") await game.studioPhotos(onLog);
      else await game.studioFilm(onLog);
    } catch (e) {
      onLog({ msg: `Błąd: ${(e as Error).message}`, level: "error" });
    } finally {
      setBusy(null);
      setLive("");
    }
  };

  const color = { info: "text-[var(--hud-dim)]", ok: "text-emerald-300", warn: "text-amber-300", error: "text-red-300" };

  return (
    <main className="fixed inset-0 overflow-hidden bg-[#0a0c10] text-[var(--hud-text)]">
      <div ref={hostRef} className="cesium-host absolute inset-0" />
      <div ref={creditsRef} className="cesium-credits absolute bottom-1 left-1/2 max-w-[50vw] -translate-x-1/2 text-center" />

      <aside className="hud-panel absolute right-4 top-4 flex max-h-[calc(100vh-2rem)] w-[360px] flex-col !bg-[var(--hud-bg-strong)]">
        <div className="border-b border-[var(--hud-border)] p-5">
          <div className="hud-label">Lublin 3D · Studio</div>
          <h1 className="hud-display mt-0.5 text-[28px] font-bold uppercase leading-none">Materiały menu</h1>
          <p className="mt-2 text-[12px] leading-relaxed text-[var(--hud-dim)]">
            Zdjęcia i film z przelotu do menu i ekranów ładowania. Każdy kadr czeka na komplet kafelków Google w pełnej ostrości.
          </p>
          <div className="mt-3 text-[12px] text-[var(--hud-faint)]">{status}</div>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button className="hud-btn justify-center disabled:opacity-40" disabled={!game || !!busy} onClick={() => run("photos")}>
              {busy === "photos" ? <Loader2 size={15} className="animate-spin" /> : <Camera size={15} />} Zdjęcia
            </button>
            <button className="hud-btn justify-center disabled:opacity-40" disabled={!game || !!busy} onClick={() => run("film")}>
              {busy === "film" ? <Loader2 size={15} className="animate-spin" /> : <Clapperboard size={15} />} Film (40 s)
            </button>
          </div>
          {busy && (
            <div className="mt-4">
              <div className="flex justify-between text-[12px]">
                <span className="truncate pr-2 text-[var(--hud-dim)]">{live || "…"}</span>
                <span className="hud-num">{Math.round(progress * 100)}%</span>
              </div>
              <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/10">
                <div className="h-full bg-[var(--hud-accent)] transition-[width] duration-300" style={{ width: `${progress * 100}%` }} />
              </div>
            </div>
          )}
        </div>
        <ol className="flex-1 space-y-2 overflow-auto p-4 text-[12px]">
          {log.map((e) => (
            <li key={e.id} className="flex gap-2">
              <span className="hud-num shrink-0 text-[var(--hud-faint)]">{e.time}</span>
              <div className="min-w-0">
                <div className={color[e.level]}>{e.msg}</div>
                {e.thumb && <img src={e.thumb} alt="" className="mt-1.5 w-full rounded border border-[var(--hud-border)]" />}
              </div>
            </li>
          ))}
          {!log.length && <li className="text-[var(--hud-faint)]">Dziennik pojawi się po uruchomieniu.</li>}
        </ol>
      </aside>
    </main>
  );
}
