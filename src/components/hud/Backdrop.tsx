"use client";
import { useEffect, useRef, useState } from "react";
import type { Slide } from "@/lib/game/slides";

type Flyover = { src: string; segments: { name: string; start: number; end: number }[] };
let flyoverReq: Promise<Flyover | null> | null = null;

/** film z przelotu (public/videos/flyover.json, robi go /studio) – pobierany raz na sesję */
function loadFlyover() {
  flyoverReq ??= fetch("/videos/flyover.json", { cache: "no-store" })
    .then((r) => (r.ok ? (r.json() as Promise<Flyover>) : null))
    .then((f) => (f && f.segments?.length ? f : null))
    .catch(() => null);
  return flyoverReq;
}

/**
 * Tło menu i ekranów ładowania: film z lotu ptaka (pętla, bez dźwięku), a gdy go brak –
 * zdjęcia z przenikaniem i powolnym najazdem. onName podaje nazwę miejsca widocznego na ekranie.
 */
export function Backdrop({ slides, interval = 7000, onName }: { slides: Slide[]; interval?: number; onName?: (name: string) => void }) {
  const [fly, setFly] = useState<Flyover | null | undefined>(undefined);
  useEffect(() => {
    let alive = true;
    loadFlyover().then((f) => alive && setFly(f));
    return () => {
      alive = false;
    };
  }, []);
  return (
    <div className="absolute inset-0 overflow-hidden bg-[#0a0c10]">
      {fly ? <FlyoverVideo fly={fly} poster={slides[0]?.src} onName={onName} /> : fly === null && <PhotoSlides slides={slides} interval={interval} onName={onName} />}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_50%,rgba(0,0,0,0.55)_100%)]" />
    </div>
  );
}

function FlyoverVideo({ fly, poster, onName }: { fly: Flyover; poster?: string; onName?: (n: string) => void }) {
  const last = useRef("");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    onName?.(fly.segments[0].name);
    last.current = fly.segments[0].name;
  }, [fly, onName]);
  return (
    <video
      className="absolute inset-0 h-full w-full object-cover transition-opacity duration-700"
      style={{ opacity: ready ? 1 : 0 }}
      src={fly.src}
      poster={poster}
      autoPlay
      muted
      loop
      playsInline
      preload="auto"
      onCanPlay={() => setReady(true)}
      onTimeUpdate={(e) => {
        const t = e.currentTarget.currentTime;
        const seg = fly.segments.find((s) => t >= s.start && t < s.end);
        if (seg && seg.name !== last.current) {
          last.current = seg.name;
          onName?.(seg.name);
        }
      }}
    />
  );
}

function PhotoSlides({ slides, interval, onName }: { slides: Slide[]; interval: number; onName?: (n: string) => void }) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (slides.length < 2) return;
    const t = setInterval(() => setI((x) => x + 1), interval);
    return () => clearInterval(t);
  }, [slides.length, interval]);
  const cur = slides.length ? i % slides.length : -1;
  useEffect(() => {
    if (cur >= 0) onName?.(slides[cur].name);
  }, [cur, slides, onName]);
  if (!slides.length) return <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_35%,#1c2230_0%,#0a0c10_70%)]" />;
  return (
    <>
      {slides.map((s, k) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={s.src.slice(-32) + k}
          src={s.src}
          alt={s.name}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-[1600ms] ease-in-out"
          style={{
            opacity: k === cur ? 1 : 0,
            animation: k === cur ? `${i % 2 ? "kenBurnsAlt" : "kenBurns"} ${interval + 2000}ms linear forwards` : "none",
          }}
        />
      ))}
    </>
  );
}
