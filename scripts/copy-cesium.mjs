// Kopiuje statyczne zasoby CesiumJS (Workers, Assets, Widgets, ThirdParty, Cesium.js) do public/cesium.
// Uruchamiane automatycznie przez postinstall / predev / prebuild.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const src = join(root, "node_modules", "cesium", "Build", "Cesium");
const dst = join(root, "public", "cesium");
const version = JSON.parse(readFileSync(join(root, "node_modules", "cesium", "package.json"), "utf8")).version;
const stamp = join(dst, ".version");

if (existsSync(stamp) && readFileSync(stamp, "utf8") === version) process.exit(0);
mkdirSync(dst, { recursive: true });
for (const item of ["Cesium.js", "Assets", "Workers", "ThirdParty", "Widgets"]) {
  cpSync(join(src, item), join(dst, item), { recursive: true });
}
writeFileSync(stamp, version);
console.log(`CesiumJS ${version} skopiowany do public/cesium`);
