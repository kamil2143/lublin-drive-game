/**
 * Pobieranie mapy Lublina do trwałego cache przeglądarki (Cache Storage + service worker).
 * Mapa = pliki z public/map (kafelki glb + tileset.json), lista w /map/manifest.json.
 */
const CACHE = "lublin-map";
const VERSION_KEY = "lublin3d.mapVersion";

export interface MapManifest {
  version: string;
  attribution: string;
  totalBytes: number;
  files: { path: string; bytes: number }[];
}

export interface MapStatus {
  manifest: MapManifest | null;
  ready: boolean;
  cachedBytes: number;
  missing: number;
}

export async function registerMapWorker(): Promise<void> {
  if (!("serviceWorker" in navigator)) return;
  await navigator.serviceWorker.register("/map-sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  // pierwsza wizyta: poczekaj, aż worker przejmie stronę (clients.claim)
  if (!navigator.serviceWorker.controller) {
    await new Promise<void>((res) => {
      const t = setTimeout(res, 3000);
      navigator.serviceWorker.addEventListener("controllerchange", () => { clearTimeout(t); res(); }, { once: true });
    });
  }
}

export async function fetchManifest(): Promise<MapManifest | null> {
  try {
    const r = await fetch("/map/manifest.json", { cache: "no-store" });
    if (!r.ok) return null;
    return (await r.json()) as MapManifest;
  } catch {
    return null;
  }
}

export async function mapStatus(): Promise<MapStatus> {
  const manifest = await fetchManifest();
  if (!manifest || !("caches" in window)) return { manifest, ready: false, cachedBytes: 0, missing: manifest?.files.length ?? 0 };
  let stored = "";
  try {
    stored = localStorage.getItem(VERSION_KEY) ?? "";
  } catch {
    /* ignoruj */
  }
  if (stored && stored !== manifest.version) await caches.delete(CACHE); // nowa wersja mapy
  const cache = await caches.open(CACHE);
  const keys = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  let cachedBytes = 0, missing = 0;
  for (const f of manifest.files) {
    if (keys.has(f.path)) cachedBytes += f.bytes;
    else missing++;
  }
  return { manifest, ready: missing === 0, cachedBytes, missing };
}

/** pobiera brakujące pliki mapy (6 naraz) z raportowaniem postępu w bajtach */
export async function downloadMap(manifest: MapManifest, onProgress: (loaded: number, total: number) => void, signal?: AbortSignal) {
  const cache = await caches.open(CACHE);
  const keys = new Set((await cache.keys()).map((r) => new URL(r.url).pathname));
  let loaded = manifest.files.filter((f) => keys.has(f.path)).reduce((s, f) => s + f.bytes, 0);
  const todo = manifest.files.filter((f) => !keys.has(f.path));
  onProgress(loaded, manifest.totalBytes);
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      if (signal?.aborted) throw new DOMException("Przerwano", "AbortError");
      const f = todo[next++];
      // ?dl= omija service worker (zapis robimy sami, z postępem)
      const res = await fetch(`${f.path}?dl=${encodeURIComponent(manifest.version)}`, { cache: "no-store", signal });
      if (!res.ok || !res.body) throw new Error(`Błąd pobierania ${f.path}: ${res.status}`);
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.byteLength;
        onProgress(loaded, manifest.totalBytes);
      }
      const type = f.path.endsWith(".json") ? "application/json" : "model/gltf-binary";
      await cache.put(f.path, new Response(new Blob(parts as BlobPart[], { type }), { headers: { "Content-Type": type } }));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  try {
    localStorage.setItem(VERSION_KEY, manifest.version);
  } catch {
    /* ignoruj */
  }
  // poproś przeglądarkę o trwałe przechowywanie (bez automatycznego czyszczenia)
  try {
    await navigator.storage?.persist?.();
  } catch {
    /* ignoruj */
  }
}

export async function deleteMap() {
  await caches.delete(CACHE);
  try {
    localStorage.removeItem(VERSION_KEY);
  } catch {
    /* ignoruj */
  }
}

export function formatMB(bytes: number) {
  return `${(bytes / 1e6).toFixed(bytes > 1e8 ? 0 : 1)} MB`;
}
