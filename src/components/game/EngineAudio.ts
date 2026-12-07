/**
 * Proceduralny dźwięk silnika V8 / sport coupé (Web Audio API, zero plików audio).
 *
 * Warstwy:
 *  - wydech: sub-bas (sinus f/2, "bulgotanie" V8) + ciepły trójkąt (f) + 2. harmoniczna,
 *    nasycenie lampowe (tanh) i podwójny dolnoprzepustowy filtr – nic ostrego powyżej ~900 Hz,
 *  - dolot / turbo: filtrowany szum narastający z obciążeniem (gazem) i obrotami,
 *  - zdarzenia: "burknięcie" przy wrzuceniu biegu, stłumiony strzał z wydechu przy odjęciu gazu,
 *    uderzenie o ścianę, tarcie o ścianę,
 *  - opony: przytłumiony szum tarcia (brązowy szum, pasmo 250–700 Hz) zamiast pisku.
 */
import type { CarTelemetry } from "./CarController";

export class EngineAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private sub!: OscillatorNode;
  private body!: OscillatorNode;
  private harm!: OscillatorNode;
  private subGain!: GainNode;
  private lp1!: BiquadFilterNode;
  private drive!: GainNode;
  private bodyGain!: GainNode;
  private engineGain!: GainNode;
  private intakeFilter!: BiquadFilterNode;
  private intakeGain!: GainNode;
  private turboFilter!: BiquadFilterNode;
  private turboGain!: GainNode;
  private tyreFilter!: BiquadFilterNode;
  private tyreGain!: GainNode;
  private scrapeGain!: GainNode;
  private noise!: AudioBuffer;
  private brown!: AudioBuffer;
  private enabled = true;
  private volume = 0.7;
  private lastShift = 0;
  private lastLift = 0;
  private lastLimiter = 0;
  /** chwilowe wycięcie dźwięku silnika na odcince */
  private cutGain!: GainNode;
  private lastImpact = 0;
  private smoothRpm = 900;

  start() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") void this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    this.ctx = ctx;
    this.noise = makeNoise(ctx, 2, false);
    this.brown = makeNoise(ctx, 2, true);

    this.master = ctx.createGain();
    this.master.gain.value = this.enabled && !this.paused ? this.volume : 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.ratio.value = 3;
    this.master.connect(comp).connect(ctx.destination);

    // ---------------- wydech ----------------
    const mix = ctx.createGain();
    this.sub = ctx.createOscillator();
    this.sub.type = "sine";
    this.subGain = ctx.createGain();
    this.subGain.gain.value = 0.7;
    this.body = ctx.createOscillator();
    this.body.type = "triangle";
    const bodyGain = ctx.createGain();
    bodyGain.gain.value = 0.32;
    this.bodyGain = bodyGain;
    this.harm = ctx.createOscillator();
    this.harm.type = "sine";
    const harmGain = ctx.createGain();
    harmGain.gain.value = 0.1;
    this.sub.connect(this.subGain).connect(mix);
    this.body.connect(bodyGain).connect(mix);
    this.harm.connect(harmGain).connect(mix);

    // nierówna praca V8 – wolna modulacja amplitudy sub-basu
    const lope = ctx.createOscillator();
    lope.type = "sine";
    lope.frequency.value = 7;
    const lopeDepth = ctx.createGain();
    lopeDepth.gain.value = 0.08; // delikatniej – mocne pulsowanie na wolnych obrotach męczyło ucho
    lope.connect(lopeDepth).connect(this.subGain.gain);
    (this as unknown as { lope: OscillatorNode }).lope = lope;

    // wejście nasycenia zależne od obrotów: na wolnych mniej przesterowania (mniej "brzęczenia")
    this.drive = ctx.createGain();
    this.drive.gain.value = 0.6;
    const tube = ctx.createWaveShaper();
    tube.curve = tubeCurve(2.4);
    tube.oversample = "4x";
    this.lp1 = ctx.createBiquadFilter();
    this.lp1.type = "lowpass";
    this.lp1.Q.value = 0.8;
    const lp2 = ctx.createBiquadFilter();
    lp2.type = "lowpass";
    lp2.frequency.value = 900;
    lp2.Q.value = 0.5;
    const warmth = ctx.createBiquadFilter();
    warmth.type = "peaking";
    warmth.frequency.value = 85;
    warmth.gain.value = 3;
    // pasmo 140–300 Hz (buczenie/huczenie na wolnych obrotach) – lekko wycięte
    const boom = ctx.createBiquadFilter();
    boom.type = "peaking";
    boom.frequency.value = 210;
    boom.Q.value = 1.1;
    boom.gain.value = -4;
    // poniżej 38 Hz tylko „pompowanie” kompresora i dudnienie głośników
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = 38;
    hp.Q.value = 0.7;
    this.engineGain = ctx.createGain();
    this.cutGain = ctx.createGain();
    this.engineGain.gain.value = 0.3;
    mix.connect(this.drive).connect(tube).connect(this.lp1).connect(lp2).connect(warmth).connect(boom).connect(hp).connect(this.engineGain).connect(this.cutGain).connect(this.master);

    // ---------------- dolot / turbo ----------------
    const intakeSrc = loop(ctx, this.noise);
    this.intakeFilter = ctx.createBiquadFilter();
    this.intakeFilter.type = "bandpass";
    this.intakeFilter.Q.value = 1.1;
    const intakeLp = ctx.createBiquadFilter();
    intakeLp.type = "lowpass";
    intakeLp.frequency.value = 1100;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    intakeSrc.connect(this.intakeFilter).connect(intakeLp).connect(this.intakeGain).connect(this.master);

    const turboSrc = loop(ctx, this.noise);
    this.turboFilter = ctx.createBiquadFilter();
    this.turboFilter.type = "bandpass";
    this.turboFilter.Q.value = 7;
    this.turboGain = ctx.createGain();
    this.turboGain.gain.value = 0;
    turboSrc.connect(this.turboFilter).connect(this.turboGain).connect(this.master);

    // ---------------- opony ----------------
    const tyreSrc = loop(ctx, this.brown);
    this.tyreFilter = ctx.createBiquadFilter();
    this.tyreFilter.type = "bandpass";
    this.tyreFilter.frequency.value = 420;
    this.tyreFilter.Q.value = 0.9;
    const tyreLp = ctx.createBiquadFilter();
    tyreLp.type = "lowpass";
    tyreLp.frequency.value = 800;
    this.tyreGain = ctx.createGain();
    this.tyreGain.gain.value = 0;
    tyreSrc.connect(this.tyreFilter).connect(tyreLp).connect(this.tyreGain).connect(this.master);

    // ---------------- tarcie o ścianę ----------------
    const scrapeSrc = loop(ctx, this.noise);
    const scrapeBp = ctx.createBiquadFilter();
    scrapeBp.type = "bandpass";
    scrapeBp.frequency.value = 650;
    scrapeBp.Q.value = 1.6;
    this.scrapeGain = ctx.createGain();
    this.scrapeGain.gain.value = 0;
    scrapeSrc.connect(scrapeBp).connect(this.scrapeGain).connect(this.master);

    for (const o of [this.sub, this.body, this.harm, lope]) o.start();
  }

  /** wyciszenie na czas pauzy (np. otwarta mapa) – silnik nie gra „zamrożonych” obrotów */
  private paused = false;

  setEnabled(on: boolean) {
    this.enabled = on;
    this.applyGain();
  }

  setVolume(v: number) {
    this.volume = v;
    this.applyGain();
  }

  setPaused(on: boolean) {
    if (this.paused === on) return;
    this.paused = on;
    this.applyGain(on ? 0.12 : 0.25);
  }

  private applyGain(tc = 0.05) {
    if (!this.ctx) return;
    const g = this.enabled && !this.paused ? this.volume : 0;
    this.master.gain.setTargetAtTime(g, this.ctx.currentTime, tc);
  }

  /** wywoływane co klatkę */
  update(t: CarTelemetry) {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    // płynna interpolacja obrotów (bez "schodków" przy zmianie biegu)
    this.smoothRpm += (t.rpm - this.smoothRpm) * 0.35;
    const rpm = this.smoothRpm;
    const load = t.throttle;
    const f = (rpm / 60) * 4; // V8: 4 zapłony na obrót wału
    this.sub.frequency.setTargetAtTime(f / 2, now, 0.025);
    this.body.frequency.setTargetAtTime(f, now, 0.025);
    this.harm.frequency.setTargetAtTime(f * 2, now, 0.025);
    (this as unknown as { lope: OscillatorNode }).lope.frequency.setTargetAtTime(Math.max(4, f / 16), now, 0.1);
    const r = rpm / 7400;
    // 0 na biegu jałowym → 1 od ~3500 obr/min: wolne obroty łagodniejsze, ciszej i bez ostrych harmonicznych
    const lowK = Math.min(1, Math.max(0, (rpm - 900) / 2600));
    this.drive.gain.setTargetAtTime(0.55 + 0.45 * lowK + load * 0.15, now, 0.08);
    this.subGain.gain.setTargetAtTime(0.42 + 0.28 * lowK, now, 0.08);
    this.bodyGain.gain.setTargetAtTime(0.2 + 0.12 * lowK, now, 0.08);
    this.lp1.frequency.setTargetAtTime(Math.min(900, 150 + load * (220 + 200 * lowK) + r * 300), now, 0.06);
    this.engineGain.gain.setTargetAtTime(0.16 + load * (0.12 + 0.1 * lowK) + r * 0.1, now, 0.06);

    this.intakeFilter.frequency.setTargetAtTime(380 + rpm * 0.12, now, 0.05);
    this.intakeGain.gain.setTargetAtTime(load * (0.02 + r * 0.08), now, 0.08);
    this.turboFilter.frequency.setTargetAtTime(1400 + rpm * 0.25, now, 0.1);
    this.turboGain.gain.setTargetAtTime(load * r * r * 0.035, now, 0.25);

    // opony: tylko przy poślizgu, przytłumione
    const tyre = t.slip > 0.25 && t.speedKmh > 10 ? Math.min(0.55, Math.pow(t.slip - 0.2, 1.4) * 0.8) : 0;
    this.tyreGain.gain.setTargetAtTime(tyre, now, 0.08);
    this.tyreFilter.frequency.setTargetAtTime(320 + Math.min(300, t.speedKmh * 2), now, 0.1);
    this.scrapeGain.gain.setTargetAtTime(t.scrape * 0.35, now, 0.05);

    // zdarzenia
    if (t.shiftEvent !== this.lastShift) {
      this.lastShift = t.shiftEvent;
      this.burble(now, 0.55);
    }
    if (t.limiter !== this.lastLimiter) {
      this.lastLimiter = t.limiter;
      // odcinka: silnik na moment milknie, a w wydechu czasem strzeli
      const g = this.cutGain.gain;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0.25, now + 0.012);
      g.setValueAtTime(0.25, now + 0.05);
      g.linearRampToValueAtTime(1, now + 0.075);
      if (Math.random() < 0.35) this.backfire(now + 0.02, 0.35);
    }
    if (t.liftOff !== this.lastLift) {
      this.lastLift = t.liftOff;
      this.backfire(now);
      if (Math.random() < 0.5) this.backfire(now + 0.09 + Math.random() * 0.08, 0.6);
    }
    if (t.impact > this.lastImpact + 0.15) this.thump(now, t.impact);
    this.lastImpact = t.impact;
  }

  /** tyknięcie przekaźnika kierunkowskazu (wyższe przy zapaleniu, niższe przy zgaszeniu) */
  blinkerClick(on: boolean) {
    const ctx = this.ctx;
    if (!ctx) return;
    const at = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = on ? 2300 : 1700;
    bp.Q.value = 4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.32, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.035);
    src.connect(bp).connect(g).connect(this.master);
    src.start(at, Math.random());
    src.stop(at + 0.05);
  }

  /** basowe "burknięcie" przy zmianie biegu */
  private burble(at: number, amount: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = "sine";
    o.frequency.setValueAtTime(95, at);
    o.frequency.exponentialRampToValueAtTime(48, at + 0.18);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(amount * 0.5, at + 0.02);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.22);
    o.connect(g).connect(this.master);
    o.start(at);
    o.stop(at + 0.25);
  }

  /** stłumiony strzał z wydechu */
  private backfire(at: number, amount = 1) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 380;
    lp.Q.value = 1.5;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(0.9 * amount, at + 0.004);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.12);
    src.connect(lp).connect(g).connect(this.master);
    src.start(at, Math.random());
    src.stop(at + 0.14);
    const o = ctx.createOscillator();
    o.frequency.setValueAtTime(70, at);
    o.frequency.exponentialRampToValueAtTime(40, at + 0.08);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.5 * amount, at);
    og.gain.exponentialRampToValueAtTime(0.001, at + 0.1);
    o.connect(og).connect(this.master);
    o.start(at);
    o.stop(at + 0.12);
  }

  /** uderzenie w ścianę */
  private thump(at: number, strength: number) {
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.brown;
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.value = 250;
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(1.2, strength * 1.5), at);
    g.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
    src.connect(lp).connect(g).connect(this.master);
    src.start(at, Math.random());
    src.stop(at + 0.4);
  }

  dispose() {
    void this.ctx?.close();
    this.ctx = null;
  }
}

function makeNoise(ctx: AudioContext, seconds: number, brown: boolean) {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else d[i] = w;
  }
  return buf;
}

function loop(ctx: AudioContext, buf: AudioBuffer) {
  const s = ctx.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.start();
  return s;
}

/** miękkie nasycenie "lampowe" (tanh) */
function tubeCurve(drive: number) {
  const n = 2048;
  const c = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    c[i] = Math.tanh(x * drive) / Math.tanh(drive);
  }
  return c;
}
