/**
 * Zapis filmu z przelotu nad Lublinem (tylko w trybie deweloperskim).
 * Gra nagrywa film raz (?record-flyover) i zapisuje go do public/videos – menu i ekrany ładowania go odtwarzają.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DIR = join(process.cwd(), "public", "videos");

type Segment = { name: string; start: number; end: number };

export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") return new Response("Tylko w trybie deweloperskim", { status: 403 });
  const type = req.headers.get("content-type") || "";
  if (!type.startsWith("video/webm")) return new Response("Złe dane", { status: 400 });
  let segments: Segment[] = [];
  try {
    segments = (JSON.parse(decodeURIComponent(req.headers.get("x-segments") || "[]")) as Segment[])
      .filter((s) => typeof s.name === "string" && Number.isFinite(s.start) && Number.isFinite(s.end))
      .map((s) => ({ name: s.name.slice(0, 80), start: s.start, end: s.end }));
  } catch {
    return new Response("Złe segmenty", { status: 400 });
  }
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length < 1000 || buf.length > 200 * 1024 * 1024) return new Response("Zły rozmiar", { status: 400 });
  await mkdir(DIR, { recursive: true });
  await writeFile(join(DIR, "lublin-flyover.webm"), buf);
  const manifest = { src: `/videos/lublin-flyover.webm?v=${Date.now()}`, bytes: buf.length, segments };
  await writeFile(join(DIR, "flyover.json"), JSON.stringify(manifest, null, 2));
  return Response.json({ ok: true, bytes: buf.length });
}
