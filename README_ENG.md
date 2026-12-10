
# Lublin 3D Drive

> A browser-based 3D driving game featuring free roam and time trials, set in the real-world urban environment of Lublin, Poland. Built using **Google Photorealistic 3D Tiles**, **OpenStreetMap** road network data, and the **CesiumJS** engine.

![Next.js](https://img.shields.io/badge/Next.js-15-black?logo=next.js)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![CesiumJS](https://img.shields.io/badge/CesiumJS-3D_Tiles-6CADDF)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?logo=tailwind-css&logoColor=white)

<img width="1920" height="907" alt="Gameplay screenshot" src="https://github.com/user-attachments/assets/9886f9d8-bef0-4be7-8c1c-8cd163e42f3e" />

## Play Online

The latest version is available directly in your browser — no installation required:

**[Play Lublin 3D Drive](https://lublin-drive-game.vercel.app)**

> **Tip:** For the best performance (targeting 60 FPS), use a browser with hardware acceleration enabled (Chrome, Edge, or Brave).

## Features

- **Open-world driving** – explore a defined area of real-world Lublin in a 3D environment.
- **Free roam and time trials** – drive freely or compete against the clock on predefined routes.
- **Arcade vehicle physics** – vehicle handling with stability assistance, handbrake drifting, and engine rev limiter.
- **GPS navigation** – route calculation using the A* pathfinding algorithm and an OpenStreetMap-based road network.
- **Interactive maps** – minimap, full-screen map, points of interest, and route selection.
- **Vehicle and camera controls** – customizable camera perspectives, lighting, indicators, and driving controls.
- **Procedural audio** – engine, tire, and rev limiter sounds generated using the Web Audio API.
- **Internet radio** – listen to local Lublin radio stations while driving.
- **Alternative offline map** – a locally generated 3D environment based on open GUGiK geospatial data.

## Local Setup

```bash
npm install
cp .env.example .env.local   # Add your Cesium Ion token
npm run dev                  # http://localhost:3000
npm run build                # Production build (do not run alongside npm run dev)
```

## 3D Map Configuration

Configure the following environment variables in `.env.local` (see `.env.example` for a template):

| Variable                         | Description                                                                                                                                              |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_CESIUM_ION_TOKEN` | Cesium Ion access token with the Google Photorealistic 3D Tiles asset enabled (asset ID: `2275207`). If missing, the game will prompt you for a token. |
| `NEXT_PUBLIC_MAP_SOURCE`       | `google` (default) or `local` – the latter uses the locally generated GUGiK map built with `npm run build:map`.                                   |

Google Map Tiles accessed through Cesium Ion share a limit of 150 sessions per minute. When a `429` error occurs, the game automatically retries the connection.

Tiles unavailable from Google (`404` responses) are treated as empty areas and filled with Cesium terrain imagery. The remaining surroundings continue loading in full detail.

## Game Area

Driving is restricted to the area defined in `src/lib/geo/playArea.ts`, covering:

- Śródmieście and the Old Town
- Wieniawa, Sławinek, Rury, and LSM
- The Academic Campus and Lublin University of Technology
- Arena Lublin and Aqua Lublin
- Lublin Railway Station and the Metropolitan Bus Station

An invisible boundary prevents the vehicle from leaving the playable area. The map also displays the boundary as a dashed outline, with the surrounding area dimmed.

After modifying the playable area, regenerate the corresponding data.

<img width="1024" height="486" alt="Game area map" src="https://github.com/user-attachments/assets/5cd11802-6e93-49e9-b6e6-7041d115e5f6" />

## OpenStreetMap Data

To download and process the road network:

```bash
npm run fetch:lublin-roads              # Uses the local .cache/overpass cache
npm run fetch:lublin-roads -- --fresh   # Fetches fresh data from the Overpass API
```

The `scripts/fetch-lublin.ts` script clips the road network to the playable area and generates:

- `public/data/lublin-network.json` – road graph, Lublin districts, parks, water bodies, and rivers.
- `src/data/lublin-pois.ts` – points of interest, defined in `scripts/poi-defs.ts` and snapped to nearby roads.

## Project Architecture

| Module                                    | Responsibility                                                                               |
| ----------------------------------------- | -------------------------------------------------------------------------------------------- |
| `src/lib/geo/coords.ts`                 | Coordinate transformations: WGS84 ⇄ ECEF ⇄ local ENU (east, up, south).                    |
| `src/lib/geo/network.ts`                | Road graph, spatial index, nearest-road lookup, and district detection.                      |
| `src/lib/geo/playArea.ts`               | Playable area boundaries shared by the data pipeline, map, and vehicle.                      |
| `src/lib/geo/astar.ts`                  | A* pathfinding for GPS navigation and time trial routes.                                     |
| `src/lib/map/MapLayers.ts`              | Map and minimap rendering using Canvas 2D and Path2D.                                        |
| `src/components/game/CesiumWorld.ts`    | Cesium environment, Google tiles, sky, CAS sharpening, and texture filtering.                |
| `src/components/game/TilePicker.ts`     | CPU raycasting against 3D tile triangles for ground and obstacle detection.                  |
| `src/components/game/CarModel.ts`       | Vehicle model, including paint, wheels, and lights.                                          |
| `src/components/game/CarController.ts`  | Arcade vehicle physics, stability assistance, handbrake drifting, and rev limiter.           |
| `src/components/game/Radio.ts`          | Internet radio with local Lublin stations.                                                   |
| `src/components/game/FloaterCleaner.ts` | Removal of floating photogrammetry artifacts.                                                |
| `src/components/game/FollowCamera.ts`   | Follow camera with near/far third-person views and bird's-eye mode.                          |
| `src/components/game/EngineAudio.ts`    | Procedural engine, tire, and rev limiter audio using the Web Audio API.                      |
| `src/components/game/Game.ts`           | Main game loop, area loading, GPS, time trials, and playable area boundaries.                |
| `src/components/game/StudioRoot.tsx`    | Development-only `/studio` tool for generating menu images and videos.                     |
| `src/components/hud/`                   | Welcome screen, menus, loading screen, speedometer, minimap, full map, and interface panels. |

## Controls

| Key                              | Action                                                                       |
| -------------------------------- | ---------------------------------------------------------------------------- |
| `W` / `S` or `↑` / `↓` | Accelerate / brake                                                           |
| `A` / `D` or `←` / `→` | Steering                                                                     |
| `Space`                        | Handbrake (combine with steering to drift, maintain the drift with throttle) |
| `R`                            | Reset vehicle onto the road                                                  |
| `C`                            | Change camera                                                                |
| `N`                            | Set a new navigation destination                                             |
| `L`                            | Toggle lights                                                                |
| `V`                            | Radio / next station                                                         |
| `Z` / `X`                    | Turn signals                                                                 |
| `M` / `Tab` / `Esc`        | Open map (double-click to set a GPS route)                                   |
| Mouse drag                       | Rotate camera                                                                |

The speaker icon in the top-right corner provides separate volume controls for the game and radio.

During time trials, driving in the wrong direction triggers a **"Turn around!"** warning.

Best time trial results are saved locally using `localStorage`.

## Menu and Loading Screen Media

The main menu and loading screens use a video of an aerial flight over Lublin (`public/videos/`). If the video is unavailable, the game falls back to images stored in `public/slides/`.

Media is generated separately using the development-only studio tool. The game does not generate these assets during startup.

To use the studio:

1. Run the development server and open `http://localhost:3000/studio`.
2. Select **"Photos"** to generate five high-resolution views (approximately 4 minutes).
3. Select **"Video (40s)"** to generate a 40-second aerial video. Each frame waits for all required map tiles to load before being encoded as VP9 directly in the browser (approximately 25–30 minutes). Keep the browser tab active during generation.

<img width="1919" height="913" alt="Loading screen" src="https://github.com/user-attachments/assets/1a182aa5-9ae6-4369-ba89-e9e0d6d56a2b" />

> **Important:** Generated photos and videos use Google Photorealistic 3D Tiles. Always check the applicable Google Maps Platform Map Tiles API terms before publishing or distributing these assets.

## 3D Map of Lublin (GUGiK) – Offline Alternative

By default, the game uses Google's photogrammetry with real-world textures, accessed through a Cesium Ion token.

Google Map Tiles API terms do not allow downloading and storing Google's tiles locally. As a result, the starting area is loaded behind the loading screen, while additional tiles are progressively loaded ahead of the vehicle as it moves.

Alternatively, the game can use a locally generated map based on open geospatial data from **GUGiK** ([geoportal.gov.pl](https://www.geoportal.gov.pl/)).

This alternative uses:

- **LOD2 building models** (CityGML)
- **High-resolution orthophotography** (WMS)
- **Digital Terrain Model – DTM** (WCS)

To download the data and generate the local map:

```bash
npm run build:map
```

This generates `public/map`, containing GLB tiles, `tileset.json`, and `manifest.json`.

On the first visit, the player selects **"Download Map"**. The files are stored in the browser's Cache Storage using the service worker (`public/map-sw.js`). Subsequent launches can then start immediately without progressively downloading the map again.

## Project Background and Development Process

A large part of the application's TypeScript and CesiumJS code was developed with **Claude Code (Claude Opus 5.5)**. My role focused on directing the project and overseeing its technical implementation:

- **Concept and data:** selecting the technology stack (`Next.js`, `CesiumJS`, `Overpass API`), defining the playable area in Lublin, and preparing scripts for retrieving road network data from OpenStreetMap and GUGiK.
- **Testing and improvements:** identifying issues during gameplay, including performance drops with large browser windows, collisions with photogrammetry-scanned vehicles at intersections, camera positioning problems, and drifting physics issues — then specifying and supervising the necessary fixes.
- **Deployment:** configuring environment variables, handling API limits, and deploying the finished application to Vercel.

The main purpose of this project was to gain practical experience working with AI coding agents (**Claude Code / Claude Opus**) and to practice managing an end-to-end project — from the initial idea and selection of open data sources to a working application deployed online.

## Attribution

- Map data: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL).
- Google map mode: © Google (required attribution must remain visible in accordance with the applicable terms).
