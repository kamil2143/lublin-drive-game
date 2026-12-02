/**
 * Zapis zdjęć do menu / ekranu ładowania (tylko w trybie deweloperskim).
 * Gra robi zrzuty w pełnej jakości raz, zapisuje je do public/slides, a potem korzysta z plików.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const DIR = join(process.cwd(), "public", "slides");

type Entry = { id: string; name: string; src: string };

export async function POST(req: Request) {
  if (process.env.NODE_ENV !== "development") return new Response("Tylko w trybie deweloperskim", { status: 403 });
  const { id, name, dataUrl } = (await req.json()) as { id: string; name: string; dataUrl: string };
  if (!/^[a-z0-9-]{1,40}$/.test(id) || typeof name !== "string" || !dataUrl?.startsWith("data:image/jpeg;base64,")) {
    return new Response("Złe dane", { status: 400 });
  }
  await mkdir(DIR, { recursive: true });
  await writeFile(join(DIR, `${id}.jpg`), Buffer.from(dataUrl.split(",")[1], "base64"));
  const manifestPath = join(DIR, "manifest.json");
  let list: Entry[] = [];
  try {
    list = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    /* pierwszy zapis */
  }
  list = list.filter((e) => e.id !== id);
  list.push({ id, name: name.slice(0, 80), src: `/slides/${id}.jpg?v=${Date.now()}` });
  await writeFile(manifestPath, JSON.stringify(list, null, 2));
  return Response.json({ ok: true, count: list.length });
}
