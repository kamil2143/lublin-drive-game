"use client";
import { useEffect, useState } from "react";
import type { Game } from "@/components/game/Game";

/** Proste przyciski dotykowe (telefon/tablet). Na komputerze ukryte. */
export function TouchControls({ game }: { game: Game | null }) {
  const [touch, setTouch] = useState(false);
  useEffect(() => {
    setTouch(window.matchMedia("(pointer: coarse)").matches);
  }, []);
  if (!touch || !game) return null;
  const bind = (key: "throttle" | "brake" | "left" | "right") => ({
    onPointerDown: (e: React.PointerEvent) => {
      e.preventDefault();
      game.touch.active = true;
      if (key === "throttle") game.touch.throttle = 1;
      if (key === "brake") game.touch.brake = 1;
      if (key === "left") game.touch.steer = -1;
      if (key === "right") game.touch.steer = 1;
    },
    onPointerUp: () => {
      if (key === "throttle") game.touch.throttle = 0;
      if (key === "brake") game.touch.brake = 0;
      if (key === "left" || key === "right") game.touch.steer = 0;
    },
    onPointerLeave: () => {
      if (key === "throttle") game.touch.throttle = 0;
      if (key === "brake") game.touch.brake = 0;
      if (key === "left" || key === "right") game.touch.steer = 0;
    },
  });
  const cls = "pointer-events-auto flex h-16 w-16 items-center justify-center rounded-full border-2 border-white/40 bg-slate-900/55 text-2xl font-black text-white active:bg-white/30";
  return (
    <>
      <div className="absolute bottom-48 left-4 flex gap-3">
        <button className={cls} {...bind("left")}>◀</button>
        <button className={cls} {...bind("right")}>▶</button>
      </div>
      <div className="absolute bottom-10 right-4 flex flex-col gap-3">
        <button className={cls} {...bind("throttle")}>▲</button>
        <button className={cls} {...bind("brake")}>▼</button>
      </div>
    </>
  );
}
