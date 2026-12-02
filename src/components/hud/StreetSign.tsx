"use client";
import { useEffect, useState } from "react";
import { useHud } from "@/lib/game/store";

/** Nazwa ulicy i dzielnicy – pojawia się przy zmianie, po chwili przygasa. */
export function StreetSign() {
  const street = useHud((s) => s.street);
  const district = useHud((s) => s.district);
  const id = useHud((s) => s.streetId);
  const [fresh, setFresh] = useState(true);
  useEffect(() => {
    setFresh(true);
    const t = setTimeout(() => setFresh(false), 4500);
    return () => clearTimeout(t);
  }, [id]);
  return (
    <div className="pointer-events-none select-none" key={id} style={{ animation: "streetIn .45s ease-out" }}>
      <div className={`transition-opacity duration-700 ${fresh ? "opacity-100" : "opacity-60"}`}>
        <div className="hud-display hud-shadow max-w-[min(480px,70vw)] truncate text-[30px] font-semibold uppercase leading-none tracking-[0.02em] text-[var(--hud-text)]">
          {street}
        </div>
        <div className="mt-1.5 flex items-center gap-2">
          <span className="h-px w-5 bg-[var(--hud-dim)]" />
          <span className="hud-shadow text-[12px] font-medium uppercase tracking-[0.2em] text-[var(--hud-dim)]">{district}</span>
        </div>
      </div>
    </div>
  );
}
