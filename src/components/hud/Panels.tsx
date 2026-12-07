"use client";
import { useEffect, useState } from "react";
import { HelpCircle, Settings as SettingsIcon, Flag, Shuffle, Home, X, Volume2, VolumeX } from "lucide-react";
import { hud, useHud, formatTime, type Quality } from "@/lib/game/store";
import type { Game } from "@/components/game/Game";

export const CAR_COLORS = [
  { name: "Rosso", hex: "#b3121f" },
  { name: "Grafit", hex: "#2b2f36" },
  { name: "Biel perłowa", hex: "#e9ebe6" },
  { name: "Czerń", hex: "#121418" },
  { name: "Srebro", hex: "#a9afb6" },
  { name: "Granat", hex: "#1c2f5e" },
  { name: "Zieleń wyścigowa", hex: "#1d4d38" },
  { name: "Żółty", hex: "#d9a400" },
];

export function TopBar({ game }: { game: Game | null }) {
  const raceActive = useHud((s) => s.race.active);
  const sound = useHud((s) => s.settings.sound);
  return (
    <div className="pointer-events-auto flex gap-1.5">
      <button className="hud-btn" onClick={() => (raceActive ? game?.exitRace() : game?.quickRace())}>
        <Flag size={14} className="text-[var(--hud-accent)]" />
        <span className="hud-display text-[14px] font-semibold uppercase tracking-wider">{raceActive ? "Przerwij" : "Wyścig"}</span>
      </button>
      {!raceActive && (
        <button className="hud-btn !px-2.5" onClick={() => game?.newTarget()} title="Losowy cel [N]" aria-label="Losowy cel">
          <Shuffle size={14} />
        </button>
      )}
      <SoundMenu sound={sound} />
      <button className="hud-btn !px-2.5" onClick={() => hud.set({ panel: hud.get().panel === "settings" ? null : "settings" })} title="Ustawienia" aria-label="Ustawienia">
        <SettingsIcon size={14} />
      </button>
      <button className="hud-btn !px-2.5" onClick={() => hud.set({ panel: hud.get().panel === "help" ? null : "help" })} title="Sterowanie" aria-label="Sterowanie">
        <HelpCircle size={14} />
      </button>
      <button className="hud-btn !px-2.5" onClick={() => game?.toMenu()} title="Menu główne" aria-label="Menu główne">
        <Home size={14} />
      </button>
    </div>
  );
}

/** głośniczek w pasku: rozwijany panel z głośnością gry i radia */
function SoundMenu({ sound }: { sound: boolean }) {
  const [open, setOpen] = useState(false);
  const volume = useHud((s) => s.settings.volume);
  const radioVolume = useHud((s) => s.settings.radioVolume ?? 0.55);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => {
      if (!(e.target as HTMLElement).closest?.("[data-sound-menu]")) setOpen(false);
    };
    window.addEventListener("pointerdown", close);
    return () => window.removeEventListener("pointerdown", close);
  }, [open]);
  // po przesunięciu suwaka oddaj klawiaturę grze (strzałki/WSAD znowu sterują autem)
  const release = (e: React.PointerEvent<HTMLInputElement>) => e.currentTarget.blur();
  const row = (label: string, value: number, set: (v: number) => void) => (
    <label className="block">
      <span className="hud-label mb-1.5 flex justify-between">
        <span>{label}</span>
        <span className="tabular-nums text-[var(--hud-text)]">{Math.round(value * 100)}%</span>
      </span>
      <input type="range" min={0} max={1} step={0.01} value={value} onPointerUp={release} onChange={(e) => set(parseFloat(e.target.value))} className="w-full accent-[#eef1f5]" />
    </label>
  );
  return (
    <div className="relative" data-sound-menu>
      <button className="hud-btn !px-2.5" onClick={() => setOpen((o) => !o)} title="Dźwięk (K – wycisz)" aria-label="Dźwięk" aria-expanded={open}>
        {sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
      </button>
      {open && (
        <div className="hud-panel absolute right-0 top-full z-50 mt-2 flex w-[220px] flex-col gap-3 rounded-lg p-3">
          {row("Gra", volume, (v) => hud.setSettings({ volume: v, sound: true }))}
          {row("Radio (V)", radioVolume, (v) => hud.setSettings({ radioVolume: v, sound: true }))}
          <button className="hud-btn !h-8 justify-center" onClick={() => hud.setSettings({ sound: !sound })}>
            {sound ? <VolumeX size={14} /> : <Volume2 size={14} />}
            <span className="text-[12px]">{sound ? "Wycisz wszystko" : "Włącz dźwięk"}</span>
          </button>
        </div>
      )}
    </div>
  );
}

/** dyskretne skróty pod minimapą */
export function KeyHints() {
  const cam = useHud((s) => s.cameraMode);
  const rows: [string, string][][] = [
    [["C", cam], ["R", "Reset"], ["M", "Mapa"], ["G", "Skrzynia"]],
    [["V", "Radio"], ["Z/X", "Kierunkowskazy"]],
  ];
  return (
    <div className="pointer-events-none flex w-[200px] flex-col gap-1 sm:w-[250px]">
      {rows.map((items, i) => (
        <div key={i} className={`flex items-center ${i === 0 ? "justify-between" : "justify-end gap-3"}`}>
          {items.map(([k, label]) => (
            <span key={k} className="hud-shadow flex items-center gap-1 text-[11px] text-[var(--hud-dim)]">
              <span className="hud-key">{k}</span>
              {label}
            </span>
          ))}
        </div>
      ))}
    </div>
  );
}

function Modal({ title, children, onClose }: { title: string; children: React.ReactNode; onClose: () => void }) {
  return (
    <div className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-black/55 p-4" onClick={onClose}>
      <div className="hud-panel max-h-[88vh] w-full max-w-lg overflow-auto !bg-[var(--hud-bg-strong)] p-6" onClick={(e) => e.stopPropagation()}>
        <div className="mb-5 flex items-center justify-between">
          <h2 className="hud-display text-[26px] font-semibold uppercase tracking-wide">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-[var(--hud-dim)] hover:bg-white/10 hover:text-white" aria-label="Zamknij">
            <X size={20} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const KEYS: [string, string][] = [
  ["W / ↑", "Gaz"],
  ["S / ↓", "Hamulec; po zatrzymaniu przytrzymaj – wsteczny"],
  ["A D / ← →", "Skręt"],
  ["Spacja", "Ręczny – wejście w drift; gaz + skręt w zakręt go podtrzymują, puszczenie wyprostowuje auto; wolno z A/D i gazem – bączki"],
  ["Shift", "Nitro"],
  ["G", "Skrzynia auto / manual (E ↑, Q ↓)"],
  ["R", "Reset na najbliższą drogę"],
  ["C", "Kamera"],
  ["M / Tab / Esc", "Mapa i GPS"],
  ["N", "Losowy cel"],
  ["K", "Wycisz dźwięk"],
  ["V", "Radio – następna stacja / wyłącz"],
  ["L", "Światła"],
  ["Z / X", "Kierunkowskaz lewy / prawy"],
  ["Mysz", "Obrót kamery"],
];

export function HelpPanel() {
  const panel = useHud((s) => s.panel);
  if (panel !== "help") return null;
  return (
    <Modal title="Sterowanie" onClose={() => hud.set({ panel: null })}>
      <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2.5 text-sm">
        {KEYS.map(([k, d]) => (
          <div key={k} className="contents">
            <span className="hud-key justify-self-start !px-2 !text-[12px]">{k}</span>
            <span className="text-[var(--hud-dim)]">{d}</span>
          </div>
        ))}
      </div>
    </Modal>
  );
}

function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { id: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex gap-1 rounded-lg border border-[var(--hud-border)] p-1">
      {options.map((o) => (
        <button
          key={String(o.id)}
          onClick={() => onChange(o.id)}
          className={`flex-1 rounded-md px-3 py-1.5 text-sm font-semibold transition ${value === o.id ? "bg-white/12 text-white" : "text-[var(--hud-dim)] hover:text-white"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function SettingsPanel({ game }: { game: Game | null }) {
  const panel = useHud((s) => s.panel);
  const settings = useHud((s) => s.settings);
  useEffect(() => {
    game?.applySettings(settings);
  }, [game, settings]);
  if (panel !== "settings") return null;
  const q: { id: Quality; label: string }[] = [
    { id: "low", label: "Niska" },
    { id: "medium", label: "Średnia" },
    { id: "high", label: "Wysoka" },
  ];
  return (
    <Modal title="Ustawienia" onClose={() => hud.set({ panel: null })}>
      <section className="mb-5">
        <h3 className="hud-label mb-2">Jakość 3D</h3>
        <Segmented value={settings.quality} options={q} onChange={(v) => hud.setSettings({ quality: v })} />
        <p className="mt-2 text-xs text-[var(--hud-faint)]">Ostrość kafelków (SSE 4 / 3 / 2). Wysoka renderuje w pełnej rozdzielczości ekranu – przy spadkach FPS wybierz niższą.</p>
      </section>
      <section className="mb-5">
        <h3 className="hud-label mb-2">Obraz</h3>
        <Segmented
          value={settings.sharpen === false ? "off" : "on"}
          options={[
            { id: "on", label: "Wyostrzony" },
            { id: "off", label: "Surowy" },
          ]}
          onChange={(v) => hud.setSettings({ sharpen: v === "on" })}
        />
        <p className="mt-2 text-xs text-[var(--hud-faint)]">Wyostrzanie tekstur (CAS) i delikatna korekcja kolorów. Praktycznie bez wpływu na FPS.</p>
      </section>
      <section className="mb-5">
        <h3 className="hud-label mb-2">Wygładzanie krawędzi (MSAA)</h3>
        <Segmented
          value={settings.msaa ?? 2}
          options={[
            { id: 1, label: "Wył." },
            { id: 2, label: "2×" },
            { id: 4, label: "4×" },
          ]}
          onChange={(v) => hud.setSettings({ msaa: v })}
        />
        <p className="mt-2 text-xs text-[var(--hud-faint)]">Usuwa poszarpane krawędzie budynków i auta. 4× wygląda najlepiej, ale kosztuje więcej FPS.</p>
      </section>
      <section className="mb-5">
        <h3 className="hud-label mb-2">Wczytywanie okolicy przy starcie</h3>
        <Segmented
          value={settings.preloadRadius}
          options={[300, 500, 1000].map((r) => ({ id: r, label: r >= 1000 ? `${r / 1000} km` : `${r} m` }))}
          onChange={(v) => hud.setSettings({ preloadRadius: v })}
        />
      </section>
      <section className="mb-5">
        <h3 className="hud-label mb-2">Lakier</h3>
        <ColorPicker />
      </section>
      <section className="mb-5">
        <h3 className="hud-label mb-2">Czułość myszy · {settings.sensitivity.toFixed(1)}</h3>
        <input type="range" min={0.3} max={2.5} step={0.1} value={settings.sensitivity} onChange={(e) => hud.setSettings({ sensitivity: parseFloat(e.target.value) })} className="w-full accent-[#eef1f5]" />
      </section>
      <section>
        <h3 className="hud-label mb-2">Dźwięk · {settings.sound ? `${Math.round(settings.volume * 100)}%` : "wyciszony"}</h3>
        <div className="flex items-center gap-3">
          <button className="hud-btn !h-8 !px-2.5" onClick={() => hud.setSettings({ sound: !settings.sound })} aria-label="Wycisz">
            {settings.sound ? <Volume2 size={14} /> : <VolumeX size={14} />}
          </button>
          <input type="range" min={0} max={1} step={0.01} value={settings.volume} onChange={(e) => hud.setSettings({ volume: parseFloat(e.target.value), sound: true })} className="w-full accent-[#eef1f5]" />
        </div>
      </section>
      <section className="mt-5">
        <h3 className="hud-label mb-2">Radio · {Math.round((settings.radioVolume ?? 0.55) * 100)}% <span className="normal-case opacity-60">(V – zmiana stacji)</span></h3>
        <input type="range" min={0} max={1} step={0.01} value={settings.radioVolume ?? 0.55} onChange={(e) => hud.setSettings({ radioVolume: parseFloat(e.target.value) })} className="w-full accent-[#eef1f5]" />
      </section>
    </Modal>
  );
}

/** wybór lakieru */
export function ColorPicker() {
  const color = useHud((s) => s.settings.carColor);
  const name = CAR_COLORS.find((c) => c.hex === color)?.name ?? "";
  return (
    <div className="flex flex-wrap items-center gap-2">
      {CAR_COLORS.map((c) => (
        <button
          key={c.hex}
          title={c.name}
          aria-label={c.name}
          onClick={() => hud.setSettings({ carColor: c.hex })}
          className={`h-7 w-7 rounded-full border transition ${color === c.hex ? "border-white ring-2 ring-white/40" : "border-white/20 hover:border-white/60"}`}
          style={{ background: `linear-gradient(160deg, ${c.hex}, ${c.hex} 55%, rgba(0,0,0,0.35))` }}
        />
      ))}
      <span className="ml-1 text-xs text-[var(--hud-dim)]">{name}</span>
    </div>
  );
}

export function Toast() {
  const toast = useHud((s) => s.toast);
  const id = useHud((s) => s.toastId);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!toast) return;
    setVisible(true);
    const t = setTimeout(() => setVisible(false), 2600);
    return () => clearTimeout(t);
  }, [toast, id]);
  if (!toast) return null;
  return (
    <div className={`hud-panel pointer-events-none fixed left-1/2 top-20 z-30 -translate-x-1/2 px-5 py-2 text-center transition-all duration-300 ${visible ? "translate-y-0 opacity-100" : "-translate-y-2 opacity-0"}`}>
      <span className="hud-display text-[18px] font-semibold uppercase tracking-wide">
        {/* [X] w treści = klawisz w ramce (jak w skrótach w rogu) */}
        {toast.split(/(\[[^\]]{1,6}\])/).map((part, i) =>
          /^\[.+\]$/.test(part) ? (
            <span key={i} className="hud-key mx-1 align-middle !text-[12px]">{part.slice(1, -1)}</span>
          ) : (
            <span key={i}>{part}</span>
          ),
        )}
      </span>
    </div>
  );
}

export function Attribution() {
  const a = useHud((s) => s.attribution);
  return <div className="pointer-events-none px-2 py-0.5 text-[10px] text-white/60 [text-shadow:0_1px_2px_rgba(0,0,0,0.8)]">{a}</div>;
}

export function RaceTimer() {
  const race = useHud((s) => s.race);
  if (!race.active || race.finished) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-4 z-20 -translate-x-1/2 text-center">
      <div className="hud-panel px-6 py-2">
        <div className="hud-label max-w-[60vw] truncate">{race.routeName}</div>
        <div className="hud-num text-[34px] font-semibold leading-tight">{formatTime(race.elapsed)}</div>
        <div className="text-[11px] text-[var(--hud-dim)]">
          Punkt kontrolny <span className="hud-num">{Math.min(race.checkpoint + 1, race.total)}/{race.total}</span>
        </div>
      </div>
      {race.countdown > 0 && (
        <div key={race.countdown} className="hud-num hud-shadow mt-10 animate-[countPop_.9s_ease-out] text-[120px] font-bold leading-none text-white">
          {race.countdown}
        </div>
      )}
    </div>
  );
}

/** wyścig: jazda pod prąd – duży komunikat u góry */
export function WrongWay() {
  const on = useHud((s) => s.wrongWay && s.race.active);
  if (!on) return null;
  return (
    <div className="pointer-events-none fixed left-1/2 top-[132px] z-30 -translate-x-1/2">
      <div className="wrongway-pulse flex items-center gap-3 rounded-xl border border-[#ff4d4d]/70 bg-[rgba(40,6,8,0.82)] px-6 py-2.5 shadow-[0_0_30px_rgba(255,60,60,0.35)]">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="#ff4d4d" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {/* strzałka zawracania */}
          <path d="M7 20V9a5 5 0 0 1 10 0v4" />
          <path d="M13 10l4 4 4-4" />
        </svg>
        <span className="hud-display text-[30px] font-bold uppercase leading-none tracking-wider text-[#ff4d4d]">Zawróć!</span>
      </div>
    </div>
  );
}
