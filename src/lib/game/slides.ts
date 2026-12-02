/**
 * Slajdy ekranu ładowania i tła menu: klatki wyrenderowane przez grę z kinowych ujęć Lublina
 * (Google Photorealistic 3D Tiles) podczas wstępnego wczytywania. Tylko w pamięci sesji.
 */
import { useSyncExternalStore } from "react";

export interface Slide {
  src: string;
  name: string;
}

let slides: Slide[] = [];
const listeners = new Set<() => void>();

export const slideStore = {
  add(s: Slide) {
    if (slides.some((x) => x.name === s.name)) return;
    slides = [...slides, s];
    listeners.forEach((l) => l());
  },
  get: () => slides,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
};

export function useSlides(): Slide[] {
  return useSyncExternalStore(slideStore.subscribe, slideStore.get, slideStore.get);
}

/** ciekawostki o Lublinie na ekranie ładowania */
export const LUBLIN_TIPS = [
  "Lublin otrzymał prawa miejskie w 1317 roku.",
  "W 1569 roku w Lublinie zawarto unię polsko-litewską – stąd nazwa Placu Litewskiego.",
  "Brama Krakowska pochodzi z XIV wieku i była częścią średniowiecznych murów miasta.",
  "Rusko-bizantyjskie freski w Kaplicy Trójcy Świętej na Zamku ukończono w 1418 roku.",
  "Od 1578 roku w Lublinie obradował Trybunał Koronny – najwyższy sąd Korony.",
  "Ogród Saski jest jednym z najstarszych parków publicznych w Polsce (1837).",
  "Wskazówka: [M] otwiera mapę – kliknij miejsce, by wyznaczyć trasę GPS.",
  "Wskazówka: Spacja + A/D + gaz to bączki; [R] stawia auto z powrotem na drodze.",
];
