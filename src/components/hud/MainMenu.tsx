"use client";
import { useEffect, useState } from "react";
import { ChevronDown, KeyRound, Play } from "lucide-react";
import { hud, useHud, loadTimes, formatTime, type GameMode, type TimeEntry } from "@/lib/game/store";
import { START_POINTS } from "@/lib/game/locations";
import { RACE_ROUTES } from "@/lib/game/races";
import { clearToken, envToken, storedToken } from "@/lib/cesium/token";
import { deleteMap } from "@/lib/map/mapCache";
import { LUBLIN_TIPS, useSlides, type Slide } from "@/lib/game/slides";
import type { Game } from "@/components/game/Game";
import { ColorPicker } from "./Panels";
import { Backdrop } from "./Backdrop";

const SOURCE_LABEL: Record<string, string> = {
  gugik: "Mapa GUGiK pobrana do przeglądarki (LOD2 + ortofotomapa + NMT)",
  google: "Google Photorealistic 3D Tiles · Cesium Ion",
  "ion-osm": "Cesium World Terrain + OSM Buildings",
};

/** tło menu: film / zdjęcia z gry + nazwa widocznego miejsca */
export function Slideshow({ slides, interval = 7000 }: { slides: Slide[]; interval?: number }) {
  const [place, setPlace] = useState("");
  return (
    <div className="absolute inset-0">
      <Backdrop slides={slides} interval={interval} onName={setPlace} />
      {place && (
        <div key={place} className="absolute right-6 top-6 text-right" style={{ animation: "streetIn .8s ease-out" }}>
          <div className="hud-label">Lublin</div>
          <div className="hud-display hud-shadow text-[22px] font-semibold uppercase tracking-wide">{place}</div>
        </div>
      )}
      <div className="absolute bottom-2 right-3 text-[10px] text-white/55 [text-shadow:0_1px_2px_#000]">Widoki z gry · Google 3D</div>
    </div>
  );
}

export function MainMenu({ game }: { game: Game | null }) {
  const phase = useHud((s) => s.phase);
  const source = useHud((s) => s.source);
  const fallback = useHud((s) => s.fallbackReason);
  const gpu = useHud((s) => s.gpu);
  const slides = useSlides();
  const [mode, setMode] = useState<GameMode>("free");
  const [startId, setStartId] = useState("plac-litewski");
  const [raceId, setRaceId] = useState(RACE_ROUTES[0].id);
  const [times, setTimes] = useState<Record<string, TimeEntry[]>>({});
  const [tokenOpen, setTokenOpen] = useState(false);

  useEffect(() => {
    if (phase === "menu") setTimes(loadTimes());
  }, [phase]);
  if (phase !== "menu") return null;

  const tokenSrc = source === "gugik" ? "" : storedToken() ? "zapisany w przeglądarce" : envToken() ? "z .env.local" : "";
  const item = (active: boolean) =>
    `w-full rounded-lg border px-3.5 py-2.5 text-left transition ${active ? "border-white/60 bg-white/10" : "border-[var(--hud-border)] bg-[var(--hud-bg)] hover:border-white/30"}`;

  return (
    <div className="pointer-events-auto fixed inset-0 z-30">
      <Slideshow slides={slides} interval={8000} />
      <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-black/40 to-transparent" />

      <div className="no-scrollbar relative flex h-full w-full max-w-[540px] flex-col overflow-y-auto px-6 py-10 sm:px-12">
        <div className="hud-label">Swobodna jazda po mieście</div>
        <h1 className="hud-display hud-shadow mt-1 text-[84px] font-bold uppercase leading-[0.85] tracking-tight">Lublin</h1>
        <div className="mt-2 text-sm text-[var(--hud-dim)]">Prawdziwe ulice i budynki 3D, czasówki i GPS.</div>

        <div className="mt-8 flex gap-6 border-b border-[var(--hud-border)]">
          {(["free", "race"] as GameMode[]).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`hud-display -mb-px border-b-2 pb-2 text-[18px] font-semibold uppercase tracking-wider transition ${mode === m ? "border-white text-white" : "border-transparent text-[var(--hud-faint)] hover:text-white"}`}
            >
              {m === "free" ? "Swobodna jazda" : "Wyścig"}
            </button>
          ))}
        </div>

        {mode === "free" ? (
          <>
            <h3 className="hud-label mb-2 mt-6">Punkt startowy</h3>
            <div className="grid grid-cols-2 gap-2">
              {START_POINTS.map((s) => (
                <button key={s.id} onClick={() => setStartId(s.id)} className={item(startId === s.id)}>
                  <div className="hud-display text-[17px] font-semibold uppercase leading-tight tracking-wide">{s.name}</div>
                  <div className="mt-0.5 truncate text-xs text-[var(--hud-faint)]">{s.hint}</div>
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <h3 className="hud-label mb-2 mt-6">Trasa czasówki</h3>
            <div className="flex flex-col gap-2">
              {RACE_ROUTES.map((r) => {
                const best = times[r.id]?.[0];
                return (
                  <button key={r.id} onClick={() => setRaceId(r.id)} className={item(raceId === r.id) + " flex items-center justify-between"}>
                    <span className="text-sm font-medium">{r.name}</span>
                    <span className="hud-num text-[15px] text-[var(--hud-dim)]">{best ? formatTime(best.time) : "—"}</span>
                  </button>
                );
              })}
            </div>
          </>
        )}

        <h3 className="hud-label mb-2 mt-6">Lakier</h3>
        <ColorPicker />

        <button
          onClick={() => game?.start(mode, startId, raceId)}
          disabled={!game}
          className="mt-7 flex h-12 items-center justify-center gap-2.5 rounded-lg bg-[var(--hud-text)] text-[#0a0c10] transition hover:bg-white disabled:opacity-40"
        >
          <Play size={18} fill="currentColor" />
          <span className="hud-display text-[20px] font-bold uppercase tracking-wider">{mode === "race" ? "Start wyścigu" : "Jedź"}</span>
        </button>

        {gpu?.integrated && (
          <div className="mt-5 rounded-lg border border-[var(--hud-accent)]/50 bg-[rgba(242,182,50,0.1)] px-3.5 py-3 text-[12px] leading-relaxed">
            <div className="font-semibold text-[var(--hud-accent)]">Gra działa na zintegrowanej grafice ({gpu.name})</div>
            <div className="mt-1 text-[var(--hud-dim)]">
              Dla ~60 kl/s przełącz przeglądarkę na kartę dedykowaną: Ustawienia Windows → System → Ekran → Grafika → wybierz przeglądarkę →
              Opcje → <span className="text-white">Wysoka wydajność</span>, potem uruchom ją ponownie.
            </div>
          </div>
        )}
        <div className="mt-6 rounded-lg border border-[var(--hud-border)] bg-[var(--hud-bg)]">
          <button onClick={() => setTokenOpen((o) => !o)} className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs text-[var(--hud-dim)]">
            <span className="flex items-center gap-2">
              <KeyRound size={13} /> {source === "gugik" ? "Mapa Lublina" : "Token Cesium Ion"} {tokenSrc && <span className="text-[var(--hud-faint)]">· {tokenSrc}</span>}
            </span>
            <ChevronDown size={14} className={`transition ${tokenOpen ? "rotate-180" : ""}`} />
          </button>
          {tokenOpen && (
            <div className="space-y-2 border-t border-[var(--hud-border)] px-3.5 py-3 text-xs text-[var(--hud-dim)]">
              <div>Źródło 3D: <span className="text-white">{SOURCE_LABEL[source] ?? source}</span></div>
              {source === "ion-osm" && <div className="text-[var(--hud-accent)]">Fotogrametria Google niedostępna dla tego tokenu – dodaj zasób „Google Photorealistic 3D Tiles” (ID 2275207) w Asset Depot.</div>}
              {fallback && <div className="text-[var(--hud-accent)]">{fallback}</div>}
              {source === "gugik" ? (
                <button className="font-semibold text-white underline-offset-2 hover:underline" onClick={async () => { await deleteMap(); location.reload(); }}>
                  Usuń pobraną mapę z przeglądarki
                </button>
              ) : (
                <button className="font-semibold text-white underline-offset-2 hover:underline" onClick={() => { clearToken(); location.reload(); }}>
                  Zmień token
                </button>
              )}
            </div>
          )}
        </div>
        <div className="mt-3 text-[11px] text-[var(--hud-faint)]">WSAD · Spacja – ręczny · Shift – nitro · M – mapa · R – reset · C – kamera</div>
      </div>
    </div>
  );
}

type Stage = { label: string; at: number };
const BOOT_STAGES: Stage[] = [
  { label: "Sieć dróg Lublina", at: 0.25 },
  { label: "Silnik 3D CesiumJS", at: 0.55 },
  { label: "Fotogrametria Google", at: 0.85 },
  { label: "Samochód i widoki", at: 1 },
];
const SPAWN_STAGES: Stage[] = [
  { label: "Teren wokół startu", at: 0.15 },
  { label: "Okolica w promieniu", at: 0.9 },
  { label: "Ulica w pełnej ostrości", at: 1 },
];

/**
 * Ekran wczytywania: pełnoekranowy film / zdjęcia z gry, nazwa miejsca, ciekawostki,
 * etapy wczytywania i pasek postępu na całą szerokość ekranu.
 */
function LoadingCinema({ title, msg, progress, stages }: { title: string; msg: string; progress: number; stages: Stage[] }) {
  const slides = useSlides();
  const [tip, setTip] = useState(0);
  const [place, setPlace] = useState("");
  useEffect(() => {
    const t = setInterval(() => setTip((x) => (x + 1) % LUBLIN_TIPS.length), 7000);
    return () => clearInterval(t);
  }, []);
  const pct = Math.min(100, Math.round(progress * 100));
  const active = stages.findIndex((s) => progress < s.at - 1e-6);
  return (
    <div className="pointer-events-auto fixed inset-0 z-50 select-none">
      <Backdrop slides={slides} interval={7000} onName={setPlace} />
      {/* czytelność tekstu: przyciemnienie z lewej i od dołu */}
      <div className="absolute inset-0 bg-gradient-to-r from-black/70 via-black/20 to-transparent" />
      <div className="absolute inset-x-0 bottom-0 h-[45%] bg-gradient-to-t from-black/90 via-black/45 to-transparent" />

      {/* znak gry */}
      <div className="absolute left-6 top-6 flex items-center gap-3 sm:left-10 sm:top-9">
        <div className="h-10 w-[3px] rounded-full bg-[var(--hud-accent)] shadow-[0_0_12px_var(--hud-accent)]" />
        <div>
          <div className="hud-display text-[30px] font-bold uppercase leading-none tracking-[0.2em]">Lublin</div>
          <div className="mt-1 text-[10px] font-semibold uppercase tracking-[0.42em] text-[var(--hud-dim)]">3D · Jazda po mieście</div>
        </div>
      </div>

      {/* miejsce + ciekawostka */}
      <div className="absolute bottom-12 left-6 right-6 sm:left-10 sm:right-auto sm:max-w-[min(640px,calc(100vw-460px))]">
        {place && (
          <div key={place} style={{ animation: "streetIn .9s ease-out" }}>
            <div className="hud-label !text-[var(--hud-accent)]">Lublin · widok z gry</div>
            <div className="hud-display hud-shadow mt-1 text-[clamp(34px,5vw,64px)] font-bold uppercase leading-[0.95]">{place}</div>
          </div>
        )}
        <div className="mt-5 hidden h-px w-24 bg-white/25 sm:block" />
        <div className="mt-4 hidden sm:block">
          <div className="hud-label">Czy wiesz, że…</div>
          <div key={tip} className="mt-1.5 text-[15px] leading-relaxed text-[var(--hud-text)] [text-shadow:0_1px_3px_#000]" style={{ animation: "streetIn .6s ease-out" }}>
            {LUBLIN_TIPS[tip]}
          </div>
          <div className="mt-3 flex gap-1.5">
            {LUBLIN_TIPS.map((_, k) => (
              <span key={k} className={`h-[3px] rounded-full transition-all duration-500 ${k === tip ? "w-6 bg-white" : "w-2 bg-white/25"}`} />
            ))}
          </div>
        </div>
      </div>

      {/* postęp i etapy */}
      <div className="absolute bottom-12 right-6 hidden w-[300px] sm:right-10 sm:block">
        <div className="flex items-end justify-between">
          <div className="hud-display text-[15px] font-semibold uppercase tracking-[0.14em]">{title}</div>
          <div className="hud-num text-[44px] font-semibold leading-none [text-shadow:0_2px_8px_rgba(0,0,0,.6)]">
            {pct}
            <span className="ml-0.5 text-[18px] text-[var(--hud-dim)]">%</span>
          </div>
        </div>
        <ol className="mt-3 space-y-1.5 border-t border-white/15 pt-3">
          {stages.map((s, k) => {
            const done = active === -1 || k < active;
            const now = k === active;
            return (
              <li key={s.label} className={`flex items-center gap-2.5 text-[12.5px] ${done ? "text-[var(--hud-text)]" : now ? "text-[var(--hud-text)]" : "text-[var(--hud-faint)]"}`}>
                <span className="flex h-3.5 w-3.5 items-center justify-center">
                  {done ? (
                    <svg viewBox="0 0 12 12" className="h-3 w-3 text-[var(--hud-accent)]"><path d="M2 6.5 5 9.5 10 3" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  ) : now ? (
                    <span className="h-2.5 w-2.5 animate-spin rounded-full border-[1.5px] border-white/30 border-t-white" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-white/25" />
                  )}
                </span>
                {s.label}
              </li>
            );
          })}
        </ol>
        <div className="mt-2 truncate text-[11px] text-[var(--hud-faint)]">{msg}</div>
      </div>

      {/* pasek postępu na całą szerokość */}
      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/10">
        <div
          className="h-full bg-[var(--hud-accent)] shadow-[0_0_14px_var(--hud-accent)] transition-[width] duration-500 ease-out"
          style={{ width: `${Math.max(2, pct)}%` }}
        />
      </div>
      <div className="absolute bottom-2 right-3 text-[10px] text-white/45">Widoki z gry · Google 3D</div>
    </div>
  );
}

export function LoadingScreen() {
  const phase = useHud((s) => s.phase);
  const msg = useHud((s) => s.loadingMsg);
  const p = useHud((s) => s.loadingProgress);
  if (phase !== "loading") return null;
  return <LoadingCinema title="Wczytywanie" msg={msg} progress={p} stages={BOOT_STAGES} />;
}

/** blokada wejścia na ulicę, dopóki kafelki wokół startu nie są w pełni wczytane */
export function SpawnOverlay() {
  const spawn = useHud((s) => s.spawn);
  const phase = useHud((s) => s.phase);
  const [visible, setVisible] = useState(false);
  const [fading, setFading] = useState(false);
  useEffect(() => {
    if (spawn.active) {
      setVisible(true);
      setFading(false);
    } else if (visible) {
      setFading(true);
      const t = setTimeout(() => setVisible(false), 900);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spawn.active]);
  if (!visible || phase !== "playing") return null;
  return (
    <div className={`transition-opacity duration-[900ms] ${fading ? "opacity-0" : "opacity-100"}`}>
      <LoadingCinema
        title="Start"
        msg={`Kafelki 3D: ${spawn.tiles}${spawn.pending ? ` · w kolejce ${spawn.pending}` : " · wyostrzanie"}`}
        progress={fading ? 1 : spawn.progress}
        stages={SPAWN_STAGES}
      />
    </div>
  );
}

export function RaceOverlay({ game }: { game: Game | null }) {
  const fin = useHud((s) => s.race.finished);
  const routeName = useHud((s) => s.race.routeName);
  if (!fin) return null;
  const list = loadTimes()[fin.routeId] ?? [];
  const record = fin.rank === 1;
  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4">
      <div className="hud-panel w-full max-w-md !bg-[var(--hud-bg-strong)] p-6">
        <div className="hud-label text-center">Meta</div>
        <div className="mt-1 text-center text-sm text-[var(--hud-dim)]">{routeName}</div>
        <div className="hud-num my-3 text-center text-[64px] font-semibold leading-none">{formatTime(fin.time)}</div>
        <div className="mb-4 text-center text-sm">
          {record ? <span className="font-semibold text-[var(--hud-accent)]">Nowy rekord trasy</span> : <span className="text-[var(--hud-dim)]">Rekord: <span className="hud-num">{formatTime(fin.best)}</span> · miejsce {fin.rank <= 10 ? fin.rank : ">10"}</span>}
        </div>
        <ol className="mb-5 max-h-48 space-y-1 overflow-auto rounded-lg border border-[var(--hud-border)] p-3 text-sm">
          {list.map((e, i) => (
            <li key={e.date + i} className={`flex items-center justify-between ${i + 1 === fin.rank ? "text-white" : "text-[var(--hud-dim)]"}`}>
              <span className="flex items-center gap-2">
                <span className="hud-num w-5 text-right">{i + 1}.</span>
                <span className="inline-block h-2.5 w-2.5 rounded-full border border-white/40" style={{ background: e.color }} />
                {new Date(e.date).toLocaleDateString("pl-PL")}
              </span>
              <span className="hud-num">{formatTime(e.time)}</span>
            </li>
          ))}
        </ol>
        <div className="grid grid-cols-3 gap-2">
          <button className="hud-btn justify-center !bg-white !text-[#0a0c10]" onClick={() => game?.restartRace()}>Jeszcze raz</button>
          <button className="hud-btn justify-center" onClick={() => { hud.setRace({ finished: null }); game?.exitRace(); }}>Jazda</button>
          <button className="hud-btn justify-center" onClick={() => { game?.exitRace(); game?.toMenu(); hud.setRace({ finished: null }); }}>Menu</button>
        </div>
      </div>
    </div>
  );
}
