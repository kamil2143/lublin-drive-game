/** Trasy czasówek po Lublinie: start = punkt startowy (locations.ts), meta = POI z OSM. */
export interface RaceRoute {
  id: string;
  name: string;
  from: string;
  to: string;
}

export const RACE_ROUTES: RaceRoute[] = [
  { id: "zamek-arena", name: "Zamek Lubelski → Arena Lublin", from: "zamek", to: "arena" },
  { id: "litewski-pkp", name: "Plac Litewski → Dworzec PKP", from: "plac-litewski", to: "pkp" },
  { id: "csk-dworzec", name: "CSK → Dworzec Metropolitalny", from: "csk", to: "dworzec" },
  { id: "politechnika-zamek", name: "Politechnika → Zamek Lubelski", from: "politechnika", to: "zamek" },
  { id: "arena-ogrod", name: "Arena Lublin → Ogród Saski", from: "arena", to: "ogrod-saski" },
  { id: "pkp-brama", name: "Dworzec PKP → Brama Krakowska", from: "dworzec-pkp", to: "brama-krakowska" },
  { id: "aqua-umcs", name: "Aqua Lublin → Miasteczko UMCS", from: "aqua", to: "umcs" },
  { id: "dmowskiego-politechnika", name: "Rondo Dmowskiego → Politechnika", from: "rondo-dmowskiego", to: "politechnika" },
  { id: "lsm-pkp", name: "LSM (ul. Zana) → Dworzec PKP", from: "lsm", to: "pkp" },
];
