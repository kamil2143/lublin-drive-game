/** Token Cesium Ion – wymagany do gry. Przechowywany w localStorage przeglądarki gracza. */
const KEY = "lublin3d.cesiumIonToken";

/** Google Photorealistic 3D Tiles w Cesium Ion Asset Depot */
export const GOOGLE_3D_TILES_ASSET = 2275207;

export function storedToken(): string {
  try {
    return window.localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveToken(token: string) {
  try {
    window.localStorage.setItem(KEY, token);
  } catch {
    /* prywatne okno – token tylko na tę sesję */
  }
}

export function clearToken() {
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* ignoruj */
  }
}

/** Token z .env.local – tylko jako podpowiedź w polu, gracz i tak musi go zatwierdzić. */
export function envToken(): string {
  return process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN ?? "";
}

export type TokenCheck =
  | { ok: true; google: true }
  | { ok: true; google: false; reason: string }
  | { ok: false; reason: string };

/** Sprawdza token w API Cesium Ion i czy konto ma dostęp do Google Photorealistic 3D Tiles. */
export async function checkToken(token: string): Promise<TokenCheck> {
  const t = token.trim();
  if (t.split(".").length !== 3) return { ok: false, reason: "To nie wygląda na token Cesium Ion (format JWT: xxx.yyy.zzz)." };
  try {
    const r = await fetch(`https://api.cesium.com/v1/assets/${GOOGLE_3D_TILES_ASSET}/endpoint`, {
      headers: { Authorization: `Bearer ${t}` },
    });
    if (r.ok) return { ok: true, google: true };
    if (r.status === 401) return { ok: false, reason: "Cesium Ion odrzucił token (401). Sprawdź, czy skopiowałeś go w całości." };
    if (r.status === 404 || r.status === 403)
      return {
        ok: true,
        google: false,
        reason: "Token działa, ale konto nie ma dodanego zasobu Google Photorealistic 3D Tiles (Asset Depot → ID 2275207). Użyję terenu + budynków OSM z Cesium Ion.",
      };
    return { ok: false, reason: `Cesium Ion zwrócił błąd ${r.status}.` };
  } catch {
    return { ok: false, reason: "Brak połączenia z api.cesium.com." };
  }
}
