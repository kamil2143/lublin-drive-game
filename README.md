# Lublin 3D Drive

> Przeglądarkowa gra samochodowa 3D (swobodna jazda oraz wyścigi czasowe) osadzona w rzeczywistej topografii i zabudowie Lublina — zbudowana w oparciu o **Google Photorealistic 3D Tiles**, graf drogowy **OpenStreetMap** oraz silnik **CesiumJS**.

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![CesiumJS](https://img.shields.io/badge/CesiumJS-3D_Tiles-6CADDF)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?logo=tailwind-css&logoColor=white)

<img width="1920" height="907" alt="zdjeciezgry" src="https://github.com/user-attachments/assets/9886f9d8-bef0-4be7-8c1c-8cd163e42f3e" />
## Zagraj online (bez instalacji)

Aktualna wersja gry jest dostępna bezpośrednio w przeglądarce: **[lublin-drive-game.vercel.app](https://lublin-drive-game.vercel.app)**

> **Wskazówka:** Dla najlepszej płynności (60 FPS) zalecana jest przeglądarka z włączoną akceleracją sprzętową (Chrome / Edge / Brave).

## Uruchomienie lokalne

```bash
npm install
cp .env.example .env.local   # wpisz token Cesium Ion
npm run dev                  # http://localhost:3000
npm run build                # build produkcyjny (nie uruchamiaj w trakcie npm run dev)
```

## Model 3D (`.env.local`, wzór w `.env.example`)

| Zmienna | Opis |
|---|---|
| `NEXT_PUBLIC_CESIUM_ION_TOKEN` | token Cesium Ion z dodanym zasobem *Google Photorealistic 3D Tiles* (ID 2275207); bez niego gra poprosi o token |
| `NEXT_PUBLIC_MAP_SOURCE` | `google` (domyślnie) lub `local` – mapa GUGiK z `npm run build:map` |

Google Map Tiles przez Cesium Ion mają wspólny limit 150 sesji/min – przy błędzie 429 gra sama ponawia
połączenie. Kafelki, których Google nie udostępnia (404), są traktowane jak puste, a dziurę wypełnia
teren Cesium ze zdjęciem lotniczym – reszta okolicy wczytuje się wtedy w pełnej szczegółowości.

## Obszar gry

Jazda odbywa się w obrysie zdefiniowanym w `src/lib/geo/playArea.ts`: Śródmieście, Stare Miasto,
Wieniawa, Sławinek, Rury, LSM, Miasteczko Akademickie, Politechnika Lubelska, Arena Lublin, Aqua Lublin,
Dworzec PKP i Dworzec Metropolitalny. Na granicy stoi niewidzialna ściana, a na mapie obszar jest
obrysowany przerywaną linią (reszta przyciemniona). Po zmianie obrysu wygeneruj dane ponownie.
<img width="1024" height="486" alt="obszar_mapy" src="https://github.com/user-attachments/assets/5cd11802-6e93-49e9-b6e6-7041d115e5f6" />


## Dane OpenStreetMap

```bash
npm run fetch:lublin-roads              # używa cache w .cache/overpass
npm run fetch:lublin-roads -- --fresh   # pobiera od nowa z Overpass API
```

Skrypt `scripts/fetch-lublin.ts` przycina drogi do obszaru gry i zapisuje:
- `public/data/lublin-network.json` – graf dróg, dzielnice Lublina, parki, woda, rzeki,
- `src/data/lublin-pois.ts` – miejsca (definicje w `scripts/poi-defs.ts`) przyciągnięte do jezdni.

## Architektura

```
src/lib/geo/coords.ts        WGS84 ⇄ ECEF ⇄ lokalny ENU (x=wschód, y=góra, z=południe)
src/lib/geo/network.ts       graf dróg, indeks przestrzenny, najbliższa ulica, dzielnica
src/lib/geo/playArea.ts      obrys obszaru gry (wspólny dla danych, mapy i auta)
src/lib/geo/astar.ts         A* – nawigacja GPS i trasy wyścigów
src/lib/map/MapLayers.ts     mapa i minimapa (Canvas 2D, Path2D)
src/components/game/
  CesiumWorld.ts             Cesium: kafelki Google, niebo, wyostrzanie CAS, filtrowanie tekstur
  TilePicker.ts              raycasty CPU po trójkątach kafelków (grunt i przeszkody)
  CarModel.ts                model auta (lakier, koła, światła)
  CarController.ts           fizyka arcade: asystent stabilności, drift na ręcznym, odcinka
  Radio.ts                   radio internetowe (lubelskie stacje na żywo)
  FloaterCleaner.ts          usuwanie latających brył fotogrametrii
  FollowCamera.ts            kamera: TPP blisko/daleko, maska, lot ptaka
  EngineAudio.ts             syntezator silnika, opon i odcinki (Web Audio API)
  Game.ts                    pętla gry, start z wczytaniem okolicy, GPS, wyścigi, granica obszaru
  StudioRoot.tsx             /studio (tylko dev): zdjęcia i film do menu
src/components/hud/          ekran powitalny, menu, ekran ładowania, prędkościomierz, minimapa, pełna mapa, panele
```

## Sterowanie

`W/S` lub `↑/↓` gaz/hamulec · `A/D` lub `←/→` skręt · `Spacja` ręczny (drift: ręczny + skręt, podtrzymanie gazem) · `R` reset na drogę · `C` kamera ·
`N` nowy cel · `L` światła · `V` radio / następna stacja · `Z/X` kierunkowskazy · `M`/`Tab`/`Esc` mapa (2× klik – trasa GPS) · przeciąganie myszą – obrót kamery.

Głośniczek w prawym górnym rogu ma osobne suwaki głośności gry i radia. W wyścigach przy jeździe pod prąd pojawia się komunikat „Zawróć!”.

Najlepsze czasy wyścigów zapisują się w `localStorage`.

## Film i zdjęcia menu / ekranu ładowania

Tło menu i ekranów ładowania to film z przelotu nad Lublinem (`public/videos/`), a gdy go brak – zdjęcia (`public/slides/`).
Gra nigdy nie robi ich przy starcie. Przygotowuje je studio (tylko `npm run dev`):

1. otwórz `http://localhost:3000/studio`,
2. „Zdjęcia” – 5 ujęć w pełnej ostrości (~4 min),
3. „Film (40 s)” – każda klatka czeka na komplet kafelków, potem kodowanie VP9 w przeglądarce (~25–30 min, nie przełączaj karty).

<img width="1919" height="913" alt="ekran_ladowania" src="https://github.com/user-attachments/assets/1a182aa5-9ae6-4369-ba89-e9e0d6d56a2b" />
Zdjęcia i film pochodzą z Google Photorealistic 3D Tiles – przed publikacją gry sprawdź warunki Map Tiles API.

## Mapa 3D Lublina (GUGiK) – opcja offline

Domyślnie gra używa fotogrametrii Google (prawdziwe tekstury, token Cesium Ion). Warunki Map Tiles API nie pozwalają
zapisywać kafelków Google na dysku, więc okolica startu wczytuje się pod ekranem ładowania, a dalej – na zaś przed autem.
Alternatywnie (`NEXT_PUBLIC_MAP_SOURCE=local`) gra jeździ po własnej mapie zbudowanej z otwartych danych GUGiK (geoportal.gov.pl):
modele budynków LOD2 (CityGML), ortofotomapa wysokiej rozdzielczości (WMS) i NMT (WCS).

```bash
npm run build:map   # pobiera dane GUGiK i buduje public/map (kafelki glb + tileset.json + manifest.json)
```

Przy pierwszym wejściu gracz klika „Pobierz mapę” – pliki trafiają do Cache Storage przeglądarki
(service worker `public/map-sw.js`), więc kolejne uruchomienia startują od razu i bez doczytywania.

## Jak powstał projekt

Kod aplikacji w TypeScript i CesiumJS powstał w dużej mierze przy użyciu **Claude Code (Claude Opus 5.5)**, natomiast po mojej stronie było kierowanie całym projektem i jego warstwą techniczną:

* **Koncepcja i dane:** dobór stosu technologicznego (`Next.js`, `CesiumJS`, `Overpass API`), wyznaczenie obszaru gry w Lublinie oraz przygotowanie skryptów pobierających sieć dróg z OpenStreetMap i danych GUGiK.
* **Testy i poprawki:** wyłapywanie problemów podczas jazdy (m.in. klatkowanie przy dużym oknie, kolizje z zeskanowanymi autami na skrzyżowaniach, błędy ustawienia kamer i fizyki poślizgu) oraz zlecanie konkretnych poprawek.
* **Wdrożenie:** konfiguracja zmiennych środowiskowych, obsługa limitów API i postawienie gotowej gry na Vercel.

Projekt powstał przede wszystkim po to, żeby w praktyce nauczyć się pracować z agentami kodującymi (**Claude Code / Claude Opus**) oraz przećwiczyć prowadzenie projektu **end-to-end** — od surowego pomysłu i doboru darmowych źródeł danych po działającą aplikację wdrożoną w sieci.

## Atrybucja

Dane: © OpenStreetMap contributors (ODbL). W trybie Google: © Google (wymagane wyświetlanie atrybucji).
