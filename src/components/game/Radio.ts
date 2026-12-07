/**
 * Radio samochodowe. Stacje z public/radio/stations.json:
 * - na żywo: `stream` – publiczny strumień stacji (odtwarzany bezpośrednio z jej serwera,
 *   nic nie jest kopiowane ani hostowane przez grę),
 * - z plików: `tracks` – własne utwory; przełączenie „wpada” w trwający utwór,
 *   potem lecą kolejne w przetasowanej kolejności.
 * Głośność wygasza się płynnie (mapa, menu, wyciszenie); wyciszony strumień jest odłączany,
 * a po powrocie podłączany od nowa – gra znowu „na żywo”, bez zaległego bufora.
 */

export interface RadioTrack {
  file: string; // ścieżka względem /radio/
  title: string;
  artist?: string;
}

export interface RadioStation {
  name: string;
  /** adres strumienia na żywo (HTTPS, MP3/AAC) */
  stream?: string;
  /** strona stacji (informacyjnie) */
  site?: string;
  tracks?: RadioTrack[];
}

const MANIFEST = "/radio/stations.json";

export class Radio {
  private stations: RadioStation[] | null = null;
  private loading: Promise<RadioStation[]> | null = null;
  private el: HTMLAudioElement | null = null;
  private order: number[] = [];
  private pos = 0;
  /** źródło do ponownego podłączenia po wyciszeniu (strumień na żywo) */
  private liveSrc = "";
  /** indeks stacji; -1 = radio wyłączone */
  station = -1;
  private vol = 0;
  private volume = 0.55;
  private enabled = true;
  private paused = false;
  private starting = false;
  /** czas do kolejnej próby wznowienia (s) – bez zasypywania serwera, gdy stacja nie odpowiada */
  private retryIn = 0;
  private errorShown = false;
  /** wywoływane przy zmianie stacji / utworu (dymek w HUD) */
  onInfo: ((msg: string) => void) | null = null;

  private async load(): Promise<RadioStation[]> {
    if (this.stations) return this.stations;
    this.loading ??= fetch(MANIFEST)
      .then((r) => (r.ok ? r.json() : { stations: [] }))
      .then((j: { stations?: RadioStation[] }) => (j.stations ?? []).filter((s) => !!s.stream || (s.tracks?.length ?? 0) > 0))
      .catch(() => []);
    this.stations = await this.loading;
    return this.stations;
  }

  /** następna stacja; po ostatniej – wyłączenie radia */
  async cycle() {
    const st = await this.load();
    if (st.length === 0) {
      this.onInfo?.("Radio: brak stacji (public/radio/stations.json)");
      return;
    }
    const next = this.station + 1 >= st.length ? -1 : this.station + 1;
    await this.tune(next);
  }

  /** ustawia stację (np. zapamiętaną w ustawieniach) */
  async tune(idx: number) {
    const st = await this.load();
    if (idx >= st.length) idx = -1;
    this.station = idx;
    if (idx < 0) {
      this.detach();
      this.onInfo?.("Radio: wyłączone");
      return;
    }
    const s = st[idx];
    this.errorShown = false;
    this.retryIn = 0;
    if (s.stream) {
      this.liveSrc = s.stream;
      const el = this.ensureEl();
      el.src = s.stream;
      if (this.audible()) void el.play().catch(() => {});
      this.onInfo?.(`📻 ${s.name} · na żywo · [V] następna stacja`);
      return;
    }
    this.liveSrc = "";
    const tracks = s.tracks ?? [];
    // przetasowana kolejność utworów (Fisher–Yates)
    this.order = tracks.map((_, i) => i);
    for (let i = this.order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    this.pos = 0;
    this.playCurrent(true);
    this.onInfo?.(`📻 ${s.name} · ${this.trackLabel()} · [V] następna stacja`);
  }

  private trackLabel() {
    const t = this.current();
    return t ? (t.artist ? `${t.artist} – ${t.title}` : t.title) : "";
  }

  private current(): RadioTrack | null {
    const s = this.stations?.[this.station];
    const tracks = s?.tracks;
    return tracks?.length ? tracks[this.order[this.pos % this.order.length]] : null;
  }

  private ensureEl() {
    if (this.el) return this.el;
    const el = new Audio();
    el.preload = "none";
    el.volume = 0;
    el.addEventListener("ended", () => {
      if (this.station < 0 || this.liveSrc) return;
      this.pos = (this.pos + 1) % this.order.length;
      this.playCurrent(false);
    });
    el.addEventListener("error", () => {
      if (this.station < 0 || !el.getAttribute("src")) return;
      if (this.liveSrc) {
        if (!this.errorShown) this.onInfo?.(`📻 ${this.stations?.[this.station]?.name ?? "Radio"}: brak sygnału`);
        this.errorShown = true;
        this.retryIn = 5;
        el.removeAttribute("src"); // przy kolejnej próbie podłącz od nowa
        return;
      }
      // brakujący / uszkodzony plik – przejdź dalej zamiast ciszy
      if (this.order.length < 2) return;
      this.pos = (this.pos + 1) % this.order.length;
      this.playCurrent(false);
    });
    this.el = el;
    return el;
  }

  private playCurrent(midTrack: boolean) {
    const t = this.current();
    if (!t) return;
    const el = this.ensureEl();
    el.src = `/radio/${t.file}`;
    if (midTrack) {
      // „wpadamy” w trwającą audycję – losowy moment utworu
      el.addEventListener("loadedmetadata", () => {
        if (isFinite(el.duration)) el.currentTime = el.duration * (0.1 + Math.random() * 0.5);
      }, { once: true });
    }
    if (this.audible()) void el.play().catch(() => {});
  }

  /** zatrzymuje i odłącza źródło (strumień przestaje się pobierać) */
  private detach() {
    const el = this.el;
    if (!el) return;
    el.pause();
    el.removeAttribute("src");
    el.load();
  }

  private audible() {
    return this.station >= 0 && this.enabled && !this.paused;
  }

  setVolume(v: number) {
    this.volume = v;
  }
  setEnabled(on: boolean) {
    this.enabled = on;
  }
  /** mapa / menu – płynne wyciszenie */
  setPaused(on: boolean) {
    this.paused = on;
  }

  /** co klatkę: płynna głośność, pauza po wyciszeniu */
  update(dt: number) {
    const el = this.el;
    if (!el) return;
    const target = this.audible() ? this.volume : 0;
    this.vol += (target - this.vol) * Math.min(1, dt * 4);
    if (target === 0 && this.vol < 0.005) {
      this.vol = 0;
      if (this.liveSrc) {
        if (el.getAttribute("src")) this.detach();
      } else if (!el.paused) el.pause();
    } else if (target > 0 && !this.starting && (this.retryIn -= dt) <= 0) {
      // strumień odłączony przy wyciszeniu – podłącz od nowa (znowu na żywo)
      if (this.liveSrc && !el.getAttribute("src")) el.src = this.liveSrc;
      if (el.paused && el.getAttribute("src")) {
        this.starting = true;
        this.retryIn = 3;
        el.play().catch(() => {}).finally(() => (this.starting = false));
      }
    }
    // krzywa kwadratowa – suwak głośności brzmi naturalniej
    el.volume = Math.min(1, this.vol * this.vol);
  }

  dispose() {
    this.detach();
    this.el = null;
  }
}
