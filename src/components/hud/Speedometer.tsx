"use client";
import { useEffect, useRef } from "react";
import type { Game } from "@/components/game/Game";

const MAX_KMH = 300;
const REDLINE = 7400;
const A0 = Math.PI * 0.75;
const A1 = Math.PI * 2.25;

function displayFont() {
  const v = getComputedStyle(document.documentElement).getPropertyValue("--nf-display").trim();
  return v ? `${v}, "Barlow Condensed", "Arial Narrow", sans-serif` : `"Barlow Condensed", "Arial Narrow", sans-serif`;
}

/**
 * Prędkościomierz (Canvas HiDPI): cienki łuk prędkości, duża cyfrowa wartość, bieg,
 * obrotomierz z odcinką i pasek nitro. Stonowana paleta, bez gradientów i poświat.
 */
export function Speedometer({ game }: { game: Game | null }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !game) return;
    let raf = 0;
    let shown = 0;
    let rpmShown = 900;
    const font = displayFont();
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const t = game.car?.telemetry;
      if (!t) return;
      const W = c.clientWidth, H = c.clientHeight;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      if (c.width !== Math.round(W * dpr)) {
        c.width = Math.round(W * dpr);
        c.height = Math.round(H * dpr);
      }
      const g = c.getContext("2d")!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, W, H);
      shown += (t.speedKmh - shown) * 0.3;
      rpmShown += (t.rpm - rpmShown) * 0.35;
      const s = W / 240;
      const cx = W / 2, cy = 112 * s, R = 92 * s;
      const v = Math.min(MAX_KMH, shown) / MAX_KMH;

      // tło: ciemny dysk z cienką ramką
      g.beginPath();
      g.arc(cx, cy, R + 14 * s, 0, Math.PI * 2);
      g.fillStyle = "rgba(10,12,16,0.72)";
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = "rgba(255,255,255,0.12)";
      g.stroke();

      // łuk prędkości
      g.lineCap = "round";
      g.lineWidth = 4 * s;
      g.beginPath();
      g.arc(cx, cy, R, A0, A1);
      g.strokeStyle = "rgba(255,255,255,0.12)";
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, R, A0, A0 + (A1 - A0) * Math.max(0.002, v));
      g.strokeStyle = "#eef1f5";
      g.stroke();

      // podziałka
      g.lineCap = "butt";
      g.textAlign = "center";
      g.textBaseline = "middle";
      for (let k = 0; k <= MAX_KMH; k += 10) {
        const a = A0 + (A1 - A0) * (k / MAX_KMH);
        const major = k % 50 === 0;
        const r0 = R - (major ? 13 : 8) * s, r1 = R - 5 * s;
        g.beginPath();
        g.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
        g.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
        g.strokeStyle = major ? "rgba(238,241,245,0.75)" : "rgba(238,241,245,0.25)";
        g.lineWidth = major ? 1.6 * s : 1 * s;
        g.stroke();
        if (major) {
          g.font = `600 ${11 * s}px ${font}`;
          g.fillStyle = "rgba(238,241,245,0.55)";
          g.fillText(String(k), cx + Math.cos(a) * (R - 24 * s), cy + Math.sin(a) * (R - 24 * s));
        }
      }

      // prędkość
      g.shadowColor = "rgba(0,0,0,0.6)";
      g.shadowBlur = 2 * s;
      g.shadowOffsetY = 1 * s;
      g.fillStyle = "#eef1f5";
      g.font = `700 ${56 * s}px ${font}`;
      g.fillText(String(Math.round(shown)).padStart(1, "0"), cx, cy - 6 * s);
      g.shadowBlur = 0;
      g.shadowOffsetY = 0;
      g.font = `600 ${11 * s}px ${font}`;
      g.fillStyle = "rgba(238,241,245,0.5)";
      g.fillText("KM/H", cx, cy + 24 * s);

      // bieg
      const gy = cy + 52 * s;
      g.beginPath();
      g.roundRect(cx - 17 * s, gy - 15 * s, 34 * s, 30 * s, 5 * s);
      g.fillStyle = "rgba(255,255,255,0.06)";
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = "rgba(255,255,255,0.18)";
      g.stroke();
      g.fillStyle = t.gear === "R" ? "#f2b632" : "#eef1f5";
      g.font = `700 ${22 * s}px ${font}`;
      g.fillText(t.gear, cx, gy + 1 * s);
      g.font = `600 ${8.5 * s}px ${font}`;
      g.fillStyle = "rgba(238,241,245,0.4)";
      g.fillText(t.manual ? "MANUAL" : "AUTO", cx, gy + 24 * s);

      // kierunkowskazy: strzałki po bokach napisu AUTO/MANUAL (niżej – nie zachodzą na skalę „300”)
      for (const dir of [-1, 1]) {
        const active = t.blink === dir;
        const ax = cx + dir * 36 * s, ay = gy + 24 * s;
        g.beginPath();
        g.moveTo(ax + dir * 9 * s, ay);
        g.lineTo(ax - dir * 2 * s, ay - 8 * s);
        g.lineTo(ax - dir * 2 * s, ay - 3.5 * s);
        g.lineTo(ax - dir * 9 * s, ay - 3.5 * s);
        g.lineTo(ax - dir * 9 * s, ay + 3.5 * s);
        g.lineTo(ax - dir * 2 * s, ay + 3.5 * s);
        g.lineTo(ax - dir * 2 * s, ay + 8 * s);
        g.closePath();
        g.fillStyle = active && t.blinkLit ? "#3ddc6a" : "rgba(238,241,245,0.12)";
        g.fill();
      }

      // kontrolki po bokach liczby prędkości: ręczny (lewo) i brak trakcji (prawo, miga w poślizgu).
      // Wolna strefa między liczbą „300” (±38) a etykietami skali „50”/„250” (±61) – ikony ~15 px.
      const iy = cy - 6 * s;
      const drawIcon = (ix: number, col: string, paint: () => void) => {
        g.save();
        g.translate(ix, iy);
        g.scale(s * 0.8, s * 0.8);
        g.strokeStyle = col;
        g.fillStyle = col;
        paint();
        g.restore();
      };
      drawIcon(cx - 48 * s, t.handbrake ? "#ff4d4d" : "rgba(238,241,245,0.12)", () => {
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(0, 0, 6.5, 0, Math.PI * 2);
        g.stroke();
        for (const d of [-1, 1]) {
          g.beginPath();
          g.arc(0, 0, 9.5, d < 0 ? Math.PI * 0.72 : -Math.PI * 0.28, d < 0 ? Math.PI * 1.28 : Math.PI * 0.28);
          g.stroke();
        }
        g.font = `700 9px ${font}`;
        g.textAlign = "center";
        g.fillText("P", 0, 0.5);
      });
      const tlLit = t.tractionLoss && Math.floor(performance.now() / 160) % 2 === 0;
      drawIcon(cx + 48 * s, tlLit ? "#f2b632" : "rgba(238,241,245,0.12)", () => {
        // auto od tyłu: nadwozie + koła, pod nim ślady poślizgu
        g.lineWidth = 1.5;
        g.beginPath();
        g.roundRect(-6, -8.5, 12, 7, 2);
        g.fill();
        g.fillRect(-6.5, -2, 2.5, 2.5);
        g.fillRect(4, -2, 2.5, 2.5);
        for (const d of [-1, 1]) {
          const x0 = d * 4.5;
          g.beginPath();
          g.moveTo(x0, 2);
          g.bezierCurveTo(x0 - 3, 4, x0 + 3, 6, x0, 8.5);
          g.stroke();
        }
      });
      g.textAlign = "center";

      // obrotomierz
      const barW = 176 * s, barX = cx - barW / 2, barY = H - 22 * s, bars = 28;
      const rk = Math.min(1, rpmShown / (REDLINE + 200));
      const flash = rk > 0.95 && Math.floor(performance.now() / 80) % 2 === 0;
      for (let i = 0; i < bars; i++) {
        const k = (i + 1) / bars;
        const x = barX + (barW / bars) * i;
        const on = k <= rk;
        let col = "rgba(255,255,255,0.1)";
        if (on) col = k > 0.88 ? (flash ? "#ffffff" : "#ff4d4d") : "rgba(238,241,245,0.85)";
        g.fillStyle = col;
        g.fillRect(x, barY - 7 * s, (barW / bars) * 0.6, 7 * s);
      }
      g.textAlign = "left";
      g.font = `600 ${9 * s}px ${font}`;
      g.fillStyle = "rgba(238,241,245,0.45)";
      g.fillText(`RPM ${(rpmShown / 1000).toFixed(1)}`, barX, barY + 8 * s);

      // nitro
      g.textAlign = "right";
      g.fillStyle = t.nitroActive ? "#5ac8fa" : "rgba(238,241,245,0.45)";
      g.fillText("NITRO", barX + barW, barY + 8 * s);
      const nW = 48 * s, nX = barX + barW - nW - 34 * s, nY = barY + 6 * s;
      g.fillStyle = "rgba(255,255,255,0.1)";
      g.fillRect(nX, nY, nW, 3 * s);
      g.fillStyle = "#5ac8fa";
      g.fillRect(nX, nY, nW * t.nitro, 3 * s);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [game]);
  return <canvas ref={ref} className="pointer-events-none h-[200px] w-[200px] sm:h-[240px] sm:w-[240px]" />;
}
