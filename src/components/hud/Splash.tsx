"use client";
import { useEffect, useState } from "react";

/**
 * Ekran powitalny przy wejściu na stronę: logo + „Drive Lublin Game”, potem wygaszenie.
 * Gra wczytuje się w tle pod spodem – po zniknięciu widać już ekran ładowania / menu.
 * Kliknięcie lub klawisz przyspiesza przejście.
 */
const SHOW_MS = 2300;
const FADE_MS = 900;

export function Splash() {
  const [stage, setStage] = useState<"show" | "fade" | "done">("show");
  useEffect(() => {
    if (stage === "done") return;
    const t = setTimeout(() => setStage(stage === "show" ? "fade" : "done"), stage === "show" ? SHOW_MS : FADE_MS);
    const skip = () => setStage((s) => (s === "show" ? "fade" : s));
    window.addEventListener("keydown", skip);
    window.addEventListener("pointerdown", skip);
    return () => {
      clearTimeout(t);
      window.removeEventListener("keydown", skip);
      window.removeEventListener("pointerdown", skip);
    };
  }, [stage]);
  if (stage === "done") return null;
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-[#07080b]"
      style={{ opacity: stage === "fade" ? 0 : 1, transition: `opacity ${FADE_MS}ms ease`, pointerEvents: stage === "fade" ? "none" : "auto" }}
      aria-label="Drive Lublin Game"
    >
      <div className="splash-in flex flex-col items-center gap-5 text-center">
        <svg width="112" height="112" viewBox="0 0 112 112" aria-hidden className="splash-logo">
          <defs>
            <linearGradient id="splash-g" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f2b632" />
              <stop offset="1" stopColor="#e0662d" />
            </linearGradient>
          </defs>
          {/* koło kierownicy */}
          <circle cx="56" cy="56" r="48" fill="none" stroke="url(#splash-g)" strokeWidth="7" />
          <circle cx="56" cy="56" r="9" fill="url(#splash-g)" />
          <path d="M14 50 Q56 40 98 50" fill="none" stroke="url(#splash-g)" strokeWidth="7" strokeLinecap="round" />
          <path d="M56 65 L56 103" stroke="url(#splash-g)" strokeWidth="7" strokeLinecap="round" />
          {/* droga w perspektywie w środku koła */}
          <path d="M50 30 L44 44 M62 30 L68 44" stroke="#eef1f5" strokeOpacity="0.55" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M56 26 L56 30 M56 34 L56 38" stroke="#eef1f5" strokeOpacity="0.8" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <div>
          <div className="hud-display text-[54px] font-bold uppercase leading-none tracking-[0.08em] text-[#eef1f5] sm:text-[68px]">
            Drive <span className="text-[#f2b632]">Lublin</span>
          </div>
          <div className="hud-display mt-2 text-[15px] uppercase tracking-[0.6em] text-[rgba(238,241,245,0.55)]">Game</div>
        </div>
        <div className="splash-line h-[2px] w-[180px] rounded bg-[#f2b632]" />
      </div>
    </div>
  );
}
