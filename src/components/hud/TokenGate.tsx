"use client";
import { useState } from "react";
import { KeyRound, Loader2, ExternalLink } from "lucide-react";
import { checkToken, envToken, saveToken, type TokenCheck } from "@/lib/cesium/token";

/** Ekran tokenu Cesium Ion – pokazywany tylko, gdy tokenu nie ma w .env.local ani w przeglądarce. */
export function TokenGate({ onReady }: { onReady: (token: string, google: boolean, note: string | null) => void }) {
  const [token, setToken] = useState(envToken());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TokenCheck | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setResult(null);
    const t = token.trim();
    const r = await checkToken(t);
    setBusy(false);
    setResult(r);
    if (r.ok) {
      saveToken(t);
      onReady(t, r.google, r.google ? null : r.reason);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[radial-gradient(ellipse_at_50%_30%,#1c2230_0%,#0a0c10_70%)] p-4 text-white">
      <form onSubmit={submit} className="w-full max-w-lg rounded-xl border border-[var(--hud-border)] bg-[var(--hud-bg-strong)] p-7">
        <div className="text-[11px] font-bold uppercase tracking-[0.5em] text-[var(--hud-faint)]">Lublin</div>
        <h1 className="mt-1 hud-display text-[34px] font-bold uppercase leading-none text-[var(--hud-text)]">Token Cesium Ion</h1>
        <p className="mt-2 text-sm text-white/65">
          Gra renderuje fotogrametryczny model 3D Lublina (Google Photorealistic 3D Tiles) przez CesiumJS – potrzebny jest darmowy token Cesium Ion.
        </p>
        <div className="mt-5 flex items-center gap-2 rounded-xl border border-white/15 bg-black/35 px-3 focus-within:border-white/50">
          <KeyRound size={16} className="shrink-0 text-white/45" />
          <input
            id="ion-token" type="password" autoComplete="off" spellCheck={false} value={token}
            onChange={(e) => setToken(e.target.value)} placeholder="eyJhbGciOiJIUzI1NiIs…" aria-label="Token Cesium Ion"
            className="w-full bg-transparent py-2.5 font-mono text-sm outline-none placeholder:text-white/25"
          />
        </div>
        {result && !result.ok && <div className="mt-3 rounded-xl bg-red-500/15 px-3 py-2 text-sm text-red-200">{result.reason}</div>}
        <button
          type="submit"
          disabled={busy || !token.trim()}
          className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--hud-text)] py-3 text-[#0a0c10] hud-display text-[18px] font-bold uppercase tracking-wider transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy && <Loader2 size={18} className="animate-spin" />}
          {busy ? "Sprawdzanie…" : "Uruchom grę"}
        </button>
        <ol className="mt-6 list-decimal space-y-1 pl-5 text-xs text-white/45">
          <li>
            Załóż darmowe konto na{" "}
            <a className="inline-flex items-center gap-0.5 text-[var(--hud-faint)] hover:underline" href="https://ion.cesium.com/signup" target="_blank" rel="noreferrer">
              ion.cesium.com <ExternalLink size={10} />
            </a>
          </li>
          <li>W Asset Depot dodaj „Google Photorealistic 3D Tiles” (ID 2275207).</li>
          <li>Wklej token z zakładki Access Tokens (albo wpisz go do .env.local jako NEXT_PUBLIC_CESIUM_ION_TOKEN).</li>
        </ol>
      </form>
    </div>
  );
}
