import { latLonToWorld } from "@/lib/geo/coords";
import type { RoadNetwork } from "@/lib/geo/network";

export interface StartPoint {
  id: string;
  name: string;
  hint: string;
  lat: number;
  lon: number;
  /** ulica, na której ustawić auto (regex po nazwie z OSM) */
  street?: RegExp;
}

export const START_POINTS: StartPoint[] = [
  { id: "plac-litewski", name: "Plac Litewski", hint: "Krakowskie Przedmieście", lat: 51.2483, lon: 22.5597, street: /^Krakowskie Przedmieście$/ },
  { id: "zamek", name: "Zamek Lubelski / Podzamcze", hint: "Al. Tysiąclecia", lat: 51.25171, lon: 22.56898, street: /Tysiąclecia/ },
  { id: "arena", name: "Arena Lublin", hint: "ul. Stadionowa", lat: 51.2324, lon: 22.5585, street: /Stadionowa/ },
  { id: "rondo-dmowskiego", name: "Rondo Dmowskiego", hint: "Al. Tysiąclecia / Unii Lubelskiej", lat: 51.2509, lon: 22.5745, street: /Rondo (Romana )?Dmowskiego/ },
  { id: "csk", name: "CSK / Al. Racławickie", hint: "Plac Teatralny", lat: 51.2474, lon: 22.5470, street: /Racławickie/ },
  { id: "dworzec-pkp", name: "Dworzec PKP / Metropolitalny", hint: "Plac Dworcowy", lat: 51.2318, lon: 22.5680, street: /Plac Dworcowy|Gazowa/ },
  { id: "politechnika", name: "Politechnika Lubelska", hint: "ul. Nadbystrzycka", lat: 51.2360, lon: 22.5480, street: /Nadbystrzycka/ },
  { id: "aqua", name: "Aqua Lublin / Al. Zygmuntowskie", hint: "Park Ludowy", lat: 51.2372, lon: 22.5660, street: /Zygmuntowskie/ },
  { id: "lsm", name: "LSM (ul. Zana)", hint: "Lubelska Spółdzielnia Mieszkaniowa", lat: 51.2353, lon: 22.5296, street: /Zana/ },
  { id: "random", name: "Losowe miejsce", hint: "Niespodzianka!", lat: 51.2476, lon: 22.5605 },
];

/** Węzeł grafu do ustawienia auta dla punktu startowego. */
export function resolveStartNode(net: RoadNetwork, sp: StartPoint, rng = Math.random): number {
  if (sp.id === "random") return net.randomMainNode(rng);
  const w = latLonToWorld(sp.lat, sp.lon);
  if (sp.street) {
    let best = -1, bd = Infinity;
    for (const way of net.ways) {
      if (!sp.street.test(way.name)) continue;
      for (const n of way.nodes) {
        if (net.component[n] !== net.mainComponent) continue;
        const d = Math.hypot(net.nx[n] - w.x, net.nz[n] - w.z);
        if (d < bd) { bd = d; best = n; }
      }
    }
    if (best >= 0 && bd < 1500) return best;
  }
  return net.nearestNode(w.x, w.z);
}
