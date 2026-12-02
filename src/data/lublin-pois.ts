/**
 * Miejsca w Lublinie – WYGENEROWANE przez `npm run fetch:lublin-roads` (scripts/fetch-lublin.ts + scripts/poi-defs.ts).
 * lat/lon = punkt na jezdni przed obiektem (prawy pas), heading = kierunek auta (0 = północ, zgodnie z zegarem),
 * placeLat/placeLon = sam obiekt z OpenStreetMap (fromOsm = false -> pozycja przybliżona).
 * Dane: © OpenStreetMap contributors (ODbL).
 */
export type PoiCategory = "zabytki" | "galerie" | "sport" | "uczelnie" | "wezly";

export interface LublinPoi {
  id: string;
  name: string;
  category: PoiCategory;
  icon: string;
  address: string;
  description: string;
  lat: number;
  lon: number;
  heading: number;
  placeLat: number;
  placeLon: number;
  district: string;
  street: string;
  fromOsm: boolean;
}

export const POI_CATEGORIES: { id: PoiCategory | "all"; label: string }[] = [
  { id: "all", label: "Wszystkie" },
  { id: "galerie", label: "Galerie" },
  { id: "zabytki", label: "Zabytki" },
  { id: "sport", label: "Sport" },
  { id: "uczelnie", label: "Uczelnie" },
  { id: "wezly", label: "Węzły" },
];

export const LUBLIN_POIS: LublinPoi[] = [
  {"id":"zamek","name":"Zamek Lubelski i Błonia","category":"zabytki","icon":"🏰","address":"ul. Zamkowa","description":"Gotycka Kaplica Trójcy Świętej i neogotycki zamek nad Podzamczem.","lat":51.2512739,"lon":22.5725886,"heading":102.8,"placeLat":51.25046,"placeLon":22.5724039,"district":"Stare Miasto","street":"Aleja Tysiąclecia","fromOsm":true},
  {"id":"brama-krakowska","name":"Brama Krakowska / Stare Miasto","category":"zabytki","icon":"🏛️","address":"Plac Łokietka","description":"Symbol Lublina – brama z XIV wieku na granicy Starego Miasta.","lat":51.2475485,"lon":22.566013,"heading":358.1,"placeLat":51.2475565,"placeLon":22.5664043,"district":"Śródmieście","street":"Lubartowska","fromOsm":true},
  {"id":"plac-litewski","name":"Plac Litewski i Fontanna Multimedialna","category":"zabytki","icon":"⛲","address":"Krakowskie Przedmieście","description":"Reprezentacyjny plac z fontanną multimedialną i pomnikiem Unii Lubelskiej.","lat":51.2483907,"lon":22.5580781,"heading":0.9,"placeLat":51.2484037,"placeLon":22.5597558,"district":"Śródmieście","street":"3 Maja","fromOsm":true},
  {"id":"csk","name":"Centrum Spotkania Kultur (CSK)","category":"zabytki","icon":"🎭","address":"Plac Teatralny","description":"Nowoczesne centrum kultury z ogrodem na dachu.","lat":51.2466454,"lon":22.5490657,"heading":190.3,"placeLat":51.246717,"placeLon":22.5484351,"district":"Śródmieście","street":"Artura Grottgera","fromOsm":true},
  {"id":"ratusz","name":"Ratusz / Deptak","category":"zabytki","icon":"🏙️","address":"ul. Lubartowska / Królewska","description":"Ratusz przy Placu Łokietka i deptak Krakowskiego Przedmieścia.","lat":51.2470551,"lon":22.5661896,"heading":327.1,"placeLat":51.2471,"placeLon":22.5663,"district":"Śródmieście","street":"Królewska","fromOsm":false},
  {"id":"ogrod-saski","name":"Ogród Saski","category":"zabytki","icon":"🌳","address":"Al. Racławickie","description":"Najstarszy park publiczny Lublina (1837).","lat":51.248137,"lon":22.5465231,"heading":284.5,"placeLat":51.2491526,"placeLon":22.546847,"district":"Śródmieście","street":"Aleje Racławickie","fromOsm":true},
  {"id":"tarasy","name":"Tarasy Zamkowe","category":"galerie","icon":"🛍️","address":"Al. Unii Lubelskiej","description":"Centrum handlowe tuż pod Zamkiem.","lat":51.2515572,"lon":22.5705505,"heading":277.9,"placeLat":51.2544,"placeLon":22.5718,"district":"Stare Miasto","street":"Aleja Tysiąclecia","fromOsm":false},
  {"id":"plaza","name":"Lublin Plaza","category":"galerie","icon":"🛍️","address":"ul. Lipowa","description":"Galeria w samym centrum, przy ul. Lipowej.","lat":51.2450724,"lon":22.5522874,"heading":169.3,"placeLat":51.2449814,"placeLon":22.5504121,"district":"Śródmieście","street":"Lipowa","fromOsm":true},
  {"id":"gala","name":"Gala / Dom i Wnętrze","category":"galerie","icon":"🛋️","address":"ul. Fabryczna","description":"Centrum handlowe przy ul. Fabrycznej.","lat":51.2382253,"lon":22.5724386,"heading":319.7,"placeLat":51.2385995,"placeLon":22.5731415,"district":"Za Cukrownią","street":"Fabryczna","fromOsm":true},
  {"id":"leclerc","name":"E.Leclerc Zana","category":"galerie","icon":"🛒","address":"ul. Tomasza Zana – LSM","description":"Hipermarket na LSM.","lat":51.2408079,"lon":22.5207728,"heading":116.6,"placeLat":51.2395821,"placeLon":22.519786,"district":"Rury","street":"Tomasza Zana","fromOsm":true},
  {"id":"globus","name":"Hala Globus","category":"sport","icon":"🏀","address":"ul. Kazimierza Wielkiego 8","description":"Hala widowiskowo-sportowa na Rurach.","lat":51.2391591,"lon":22.5328045,"heading":102.3,"placeLat":51.2386631,"placeLon":22.5326332,"district":"Rury","street":"Kazimierza Wielkiego","fromOsm":true},
  {"id":"arena","name":"Arena Lublin (Stadion Miejski)","category":"sport","icon":"🏟️","address":"ul. Stadionowa","description":"Stadion piłkarski Motoru Lublin.","lat":51.2335842,"lon":22.5590955,"heading":131,"placeLat":51.2324132,"placeLon":22.5573463,"district":"Za Cukrownią","street":"Stadionowa","fromOsm":true},
  {"id":"aqua","name":"Aqua Lublin","category":"sport","icon":"🏊","address":"Al. Zygmuntowskie 4","description":"Aquapark z basenem olimpijskim i strefą rekreacji.","lat":51.2379651,"lon":22.5681075,"heading":81.6,"placeLat":51.2367362,"placeLon":22.5682885,"district":"Za Cukrownią","street":"Aleje Zygmuntowskie","fromOsm":true},
  {"id":"park-ludowy","name":"Park Ludowy","category":"sport","icon":"🌳","address":"ul. Piłsudskiego","description":"Park nad Bystrzycą, idealny na spacer.","lat":51.2378213,"lon":22.5634153,"heading":134.6,"placeLat":51.2359785,"placeLon":22.5610168,"district":"Za Cukrownią","street":"Aleja Józefa Piłsudskiego","fromOsm":true},
  {"id":"kul","name":"KUL – Katolicki Uniwersytet Lubelski","category":"uczelnie","icon":"🎓","address":"Al. Racławickie","description":"Jedna z najstarszych uczelni w Lublinie.","lat":51.248137,"lon":22.5465231,"heading":284.5,"placeLat":51.2489,"placeLon":22.5469,"district":"Śródmieście","street":"Aleje Racławickie","fromOsm":false},
  {"id":"umcs","name":"UMCS – Rektorat i Miasteczko","category":"uczelnie","icon":"🎓","address":"Plac Marii Curie-Skłodowskiej","description":"Miasteczko akademickie UMCS.","lat":51.2442984,"lon":22.5322308,"heading":101.8,"placeLat":51.2442746,"placeLon":22.5322229,"district":"Rury","street":"Głęboka","fromOsm":true},
  {"id":"politechnika","name":"Politechnika Lubelska","category":"uczelnie","icon":"🎓","address":"ul. Nadbystrzycka 38","description":"Kampus Politechniki przy Nadbystrzyckiej.","lat":51.2364897,"lon":22.5476556,"heading":47.7,"placeLat":51.235169,"placeLon":22.5495027,"district":"Rury","street":"Nadbystrzycka","fromOsm":true},
  {"id":"umed","name":"Uniwersytet Medyczny","category":"uczelnie","icon":"🩺","address":"Al. Racławickie / ul. Chodźki","description":"Rektorat Uniwersytetu Medycznego.","lat":51.2477904,"lon":22.5486475,"heading":285,"placeLat":51.2483276,"placeLon":22.5488764,"district":"Wieniawa","street":"Aleje Racławickie","fromOsm":true},
  {"id":"pkp","name":"Dworzec PKP Lublin Główny","category":"wezly","icon":"🚆","address":"Plac Dworcowy","description":"Zabytkowy dworzec kolejowy z 1877 roku.","lat":51.2320145,"lon":22.5687088,"heading":83.9,"placeLat":51.2315788,"placeLon":22.5687826,"district":"Za Cukrownią","street":"Plac Dworcowy","fromOsm":true},
  {"id":"dworzec","name":"Dworzec Metropolitalny (autobusowy)","category":"wezly","icon":"🚌","address":"ul. Dworcowa","description":"Nowy dworzec autobusowy zintegrowany z PKP.","lat":51.2322384,"lon":22.567734,"heading":144.6,"placeLat":51.232,"placeLon":22.5672,"district":"Za Cukrownią","street":"Dworcowa","fromOsm":false},
  {"id":"rondo-lipca","name":"Rondo Lubelskiego Lipca '80","category":"wezly","icon":"🔄","address":"Al. Zygmuntowskie / Piłsudskiego","description":"Duże rondo przy Al. Zygmuntowskich, w drodze do Areny i Aqua.","lat":51.2381328,"lon":22.5711361,"heading":204.6,"placeLat":51.2352,"placeLon":22.5683,"district":"Za Cukrownią","street":"Rondo Lubelskiego Lipca '80","fromOsm":false},
  {"id":"rondo-honorowych","name":"Rondo Honorowych Krwiodawców","category":"wezly","icon":"🔄","address":"Al. Racławickie / Al. Kraśnicka / Sikorskiego","description":"Wielkie rondo na zachodzie miasta.","lat":51.2512764,"lon":22.5252282,"heading":209.4,"placeLat":51.2463,"placeLon":22.5193,"district":"Sławinek","street":"Rondo Honorowych Krwiodawców","fromOsm":false},
  {"id":"rondo-dmowskiego","name":"Rondo Romana Dmowskiego","category":"wezly","icon":"🔄","address":"Al. Tysiąclecia / Al. Unii Lubelskiej","description":"Ruchliwe rondo pod Zamkiem, przy Tarasach Zamkowych.","lat":51.250924,"lon":22.5746954,"heading":107,"placeLat":51.2509,"placeLon":22.5745,"district":"Stare Miasto","street":"Rondo Romana Dmowskiego","fromOsm":false},
];
