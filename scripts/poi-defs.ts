/**
 * Definicje miejsc w Lublinie (wejście dla scripts/fetch-lublin.ts).
 * Skrypt szuka obiektu w OSM po nazwie (`osm`), a następnie przyciąga punkt do najbliższej
 * jezdni (preferując ulicę `street`), liczy kierunek auta i dzielnicę, i generuje
 * src/data/lublin-pois.ts. `lat/lon` to zapasowa pozycja, gdy OSM nie zwróci obiektu.
 */
export type PoiCategory = "zabytki" | "galerie" | "sport" | "uczelnie" | "wezly";

export interface PoiDef {
  id: string;
  name: string;
  category: PoiCategory;
  icon: string;
  address: string;
  description: string;
  lat: number;
  lon: number;
  osm?: RegExp;
  street?: RegExp;
  /** skrzyżowanie dwóch ulic (węzeł wspólny) zamiast obiektu */
  junction?: [RegExp, RegExp];
}

export const POI_DEFS: PoiDef[] = [
  // ---- Zabytki i centrum ----
  { id: "zamek", name: "Zamek Lubelski i Błonia", category: "zabytki", icon: "🏰", address: "ul. Zamkowa", description: "Gotycka Kaplica Trójcy Świętej i neogotycki zamek nad Podzamczem.", lat: 51.2505, lon: 22.5723, osm: /^Zamek (Lubelski|w Lublinie)$/i, street: /Zamkowa|Tysiąclecia/ },
  { id: "brama-krakowska", name: "Brama Krakowska / Stare Miasto", category: "zabytki", icon: "🏛️", address: "Plac Łokietka", description: "Symbol Lublina – brama z XIV wieku na granicy Starego Miasta.", lat: 51.2469, lon: 22.5675, osm: /^Brama Krakowska$/i, street: /Lubartowska|Królewska|Plac Władysława Łokietka/ },
  { id: "plac-litewski", name: "Plac Litewski i Fontanna Multimedialna", category: "zabytki", icon: "⛲", address: "Krakowskie Przedmieście", description: "Reprezentacyjny plac z fontanną multimedialną i pomnikiem Unii Lubelskiej.", lat: 51.2484, lon: 22.5596, osm: /^Plac Litewski$/i, street: /Kołłątaja|Krakowskie Przedmieście|3 Maja/ },
  { id: "csk", name: "Centrum Spotkania Kultur (CSK)", category: "zabytki", icon: "🎭", address: "Plac Teatralny", description: "Nowoczesne centrum kultury z ogrodem na dachu.", lat: 51.2467, lon: 22.5487, osm: /^Centrum Spotkania Kultur/i, street: /Racławickie|Skłodowskiej|Grottgera/ },
  { id: "ratusz", name: "Ratusz / Deptak", category: "zabytki", icon: "🏙️", address: "ul. Lubartowska / Królewska", description: "Ratusz przy Placu Łokietka i deptak Krakowskiego Przedmieścia.", lat: 51.2471, lon: 22.5663, osm: /^Ratusz/i, street: /Lubartowska|Królewska/ },
  { id: "ogrod-saski", name: "Ogród Saski", category: "zabytki", icon: "🌳", address: "Al. Racławickie", description: "Najstarszy park publiczny Lublina (1837).", lat: 51.2508, lon: 22.5465, osm: /^Ogród Saski$/i, street: /Racławickie|Lipowa|Grottgera/ },

  // ---- Galerie i zakupy ----
  { id: "tarasy", name: "Tarasy Zamkowe", category: "galerie", icon: "🛍️", address: "Al. Unii Lubelskiej", description: "Centrum handlowe tuż pod Zamkiem.", lat: 51.2544, lon: 22.5718, osm: /^Tarasy Zamkowe$/i, street: /Unii Lubelskiej|Tysiąclecia/ },
  { id: "plaza", name: "Lublin Plaza", category: "galerie", icon: "🛍️", address: "ul. Lipowa", description: "Galeria w samym centrum, przy ul. Lipowej.", lat: 51.2479, lon: 22.553, osm: /^Lublin Plaza$/i, street: /Lipowa/ },
  { id: "gala", name: "Gala / Dom i Wnętrze", category: "galerie", icon: "🛋️", address: "ul. Fabryczna", description: "Centrum handlowe przy ul. Fabrycznej.", lat: 51.2378, lon: 22.5794, osm: /^(Gala|Centrum Handlowe Gala|Dom i Wnętrze)/i, street: /Fabryczna/ },

  { id: "leclerc", name: "E.Leclerc Zana", category: "galerie", icon: "🛒", address: "ul. Tomasza Zana – LSM", description: "Hipermarket na LSM.", lat: 51.2353, lon: 22.526, osm: /Leclerc/i, street: /Zana/ },

  // ---- Sport, rekreacja, plener ----
  { id: "globus", name: "Hala Globus", category: "sport", icon: "🏀", address: "ul. Kazimierza Wielkiego 8", description: "Hala widowiskowo-sportowa na Rurach.", lat: 51.2387, lon: 22.5326, osm: /^Hala Globus/i, street: /Kazimierza Wielkiego|Filaretów/ },
  { id: "arena", name: "Arena Lublin (Stadion Miejski)", category: "sport", icon: "🏟️", address: "ul. Stadionowa", description: "Stadion piłkarski Motoru Lublin.", lat: 51.2324, lon: 22.5573, osm: /^(Stadion Miejski )?Arena Lublin$/i, street: /Stadionowa|Kunickiego/ },
  { id: "aqua", name: "Aqua Lublin", category: "sport", icon: "🏊", address: "Al. Zygmuntowskie 4", description: "Aquapark z basenem olimpijskim i strefą rekreacji.", lat: 51.2367, lon: 22.5683, osm: /AQUA LUBLIN/i, street: /Zygmuntowskie/ },
  { id: "park-ludowy", name: "Park Ludowy", category: "sport", icon: "🌳", address: "ul. Piłsudskiego", description: "Park nad Bystrzycą, idealny na spacer.", lat: 51.2378, lon: 22.5645, osm: /^Park Ludowy$/i, street: /Piłsudskiego|Zygmuntowskie/ },

  // ---- Uczelnie ----
  { id: "kul", name: "KUL – Katolicki Uniwersytet Lubelski", category: "uczelnie", icon: "🎓", address: "Al. Racławickie", description: "Jedna z najstarszych uczelni w Lublinie.", lat: 51.2489, lon: 22.5469, osm: /^Katolicki Uniwersytet Lubelski/i, street: /Racławickie/ },
  { id: "umcs", name: "UMCS – Rektorat i Miasteczko", category: "uczelnie", icon: "🎓", address: "Plac Marii Curie-Skłodowskiej", description: "Miasteczko akademickie UMCS.", lat: 51.2449, lon: 22.5418, osm: /^Uniwersytet Marii Curie-Skłodowskiej$/i, street: /Skłodowskiej|Racławickie|Głęboka/ },
  { id: "politechnika", name: "Politechnika Lubelska", category: "uczelnie", icon: "🎓", address: "ul. Nadbystrzycka 38", description: "Kampus Politechniki przy Nadbystrzyckiej.", lat: 51.2356, lon: 22.5478, osm: /^Politechnika Lubelska$/i, street: /Nadbystrzycka/ },
  { id: "umed", name: "Uniwersytet Medyczny", category: "uczelnie", icon: "🩺", address: "Al. Racławickie / ul. Chodźki", description: "Rektorat Uniwersytetu Medycznego.", lat: 51.2478, lon: 22.5512, osm: /^Uniwersytet Medyczny/i, street: /Racławickie|Chodźki/ },

  // ---- Węzły i ronda ----
  { id: "pkp", name: "Dworzec PKP Lublin Główny", category: "wezly", icon: "🚆", address: "Plac Dworcowy", description: "Zabytkowy dworzec kolejowy z 1877 roku.", lat: 51.2306, lon: 22.5667, osm: /^Dworzec PKP Lublin Główny$/i, street: /Plac Dworcowy|Gazowa|Pocztowa/ },
  { id: "dworzec", name: "Dworzec Metropolitalny (autobusowy)", category: "wezly", icon: "🚌", address: "ul. Dworcowa", description: "Nowy dworzec autobusowy zintegrowany z PKP.", lat: 51.2320, lon: 22.5672, osm: /^(Dworzec Metropolitalny.*|Dworzec Lublin)$/i, street: /Dworcowa|Młyńska|Gazowa/ },
  { id: "rondo-lipca", name: "Rondo Lubelskiego Lipca '80", category: "wezly", icon: "🔄", address: "Al. Zygmuntowskie / Piłsudskiego", description: "Duże rondo przy Al. Zygmuntowskich, w drodze do Areny i Aqua.", lat: 51.2352, lon: 22.5683, street: /Rondo Lubelskiego Lipca/ },
  { id: "rondo-honorowych", name: "Rondo Honorowych Krwiodawców", category: "wezly", icon: "🔄", address: "Al. Racławickie / Al. Kraśnicka / Sikorskiego", description: "Wielkie rondo na zachodzie miasta.", lat: 51.2463, lon: 22.5193, street: /Rondo Honorowych Krwiodawców/ },
  { id: "rondo-dmowskiego", name: "Rondo Romana Dmowskiego", category: "wezly", icon: "🔄", address: "Al. Tysiąclecia / Al. Unii Lubelskiej", description: "Ruchliwe rondo pod Zamkiem, przy Tarasach Zamkowych.", lat: 51.2509, lon: 22.5745, street: /Rondo Romana Dmowskiego/ },
];
