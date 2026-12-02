"use client";
import dynamic from "next/dynamic";

// studio materiałów menu (zdjęcia + film z przelotu) – tylko w trybie deweloperskim
const StudioRoot = dynamic(() => import("@/components/game/StudioRoot"), {
  ssr: false,
  loading: () => <div className="fixed inset-0 bg-[#0a0c10]" />,
});

export default function StudioPage() {
  if (process.env.NODE_ENV !== "development") {
    return <div className="fixed inset-0 flex items-center justify-center bg-[#0a0c10] text-white/70">Studio działa tylko w trybie deweloperskim.</div>;
  }
  return <StudioRoot />;
}
