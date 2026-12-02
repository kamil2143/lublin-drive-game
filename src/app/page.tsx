"use client";
import dynamic from "next/dynamic";

// Three.js / WebGL / Web Audio działają tylko w przeglądarce
const GameRoot = dynamic(() => import("@/components/game/GameRoot"), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 flex items-center justify-center bg-[#0b1220] text-xl font-bold text-white">Lublin 3D…</div>
  ),
});

export default function Page() {
  return <GameRoot />;
}
