/**
 * Minimalny zapis WebM (Matroska/EBML) dla jednej ścieżki wideo VP9 z WebCodecs.
 * Klatki mają dokładne znaczniki czasu (bez nagrywania w czasie rzeczywistym), więc film jest
 * idealnie płynny. Plik ma Duration i Cues – przewijanie i zapętlanie działają od razu.
 */

type Bytes = Uint8Array;

function concat(parts: Bytes[]): Bytes {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

function idBytes(id: number): Bytes {
  const b: number[] = [];
  let v = id;
  while (v > 0) {
    b.unshift(v & 0xff);
    v = Math.floor(v / 256);
  }
  return Uint8Array.from(b);
}

/** długość elementu jako EBML varint */
function sizeBytes(n: number): Bytes {
  for (let len = 1; len <= 8; len++) {
    if (n < 2 ** (7 * len) - 1) {
      const b = new Uint8Array(len);
      let v = n;
      for (let i = len - 1; i >= 0; i--) {
        b[i] = v & 0xff;
        v = Math.floor(v / 256);
      }
      b[0] |= 1 << (8 - len);
      return b;
    }
  }
  throw new Error("za duży element");
}

function uint(n: number): Bytes {
  const b: number[] = [];
  let v = n;
  do {
    b.unshift(v & 0xff);
    v = Math.floor(v / 256);
  } while (v > 0);
  return Uint8Array.from(b);
}

function float64(x: number): Bytes {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setFloat64(0, x);
  return b;
}

const str = (s: string) => new TextEncoder().encode(s);
const el = (id: number, data: Bytes | Bytes[]) => {
  const d = Array.isArray(data) ? concat(data) : data;
  return concat([idBytes(id), sizeBytes(d.length), d]);
};

type Frame = { data: Bytes; tsMs: number; key: boolean };

export class WebmWriter {
  private frames: Frame[] = [];
  constructor(private width: number, private height: number, private fps: number) {}

  add(chunk: EncodedVideoChunk) {
    const data = new Uint8Array(chunk.byteLength);
    chunk.copyTo(data);
    this.frames.push({ data, tsMs: Math.round(chunk.timestamp / 1000), key: chunk.type === "key" });
  }

  finish(): Blob {
    const f = this.frames.sort((a, b) => a.tsMs - b.tsMs);
    const durationMs = f.length ? f[f.length - 1].tsMs + 1000 / this.fps : 0;

    const info = el(0x1549a966, [
      el(0x2ad7b1, uint(1_000_000)), // TimecodeScale: 1 ms
      el(0x4d80, str("lublin3d")),
      el(0x5741, str("lublin3d")),
      el(0x4489, float64(durationMs)),
    ]);
    const tracks = el(0x1654ae6b, [
      el(0xae, [
        el(0xd7, uint(1)), // TrackNumber
        el(0x73c5, uint(1)), // TrackUID
        el(0x83, uint(1)), // TrackType: video
        el(0x86, str("V_VP9")),
        el(0x23e383, uint(Math.round(1e9 / this.fps))), // DefaultDuration (ns)
        el(0xe0, [el(0xb0, uint(this.width)), el(0xba, uint(this.height))]),
      ]),
    ]);

    // klastry: nowy przy każdej klatce kluczowej (i najpóźniej co 30 s – limit int16 czasu względnego)
    const clusters: Bytes[] = [];
    const cues: { time: number; pos: number }[] = [];
    let pos = info.length + tracks.length;
    let cur: Bytes[] = [];
    let start = 0;
    const flush = () => {
      if (!cur.length) return;
      const c = el(0x1f43b675, [el(0xe7, uint(start)), ...cur]);
      cues.push({ time: start, pos });
      pos += c.length;
      clusters.push(c);
      cur = [];
    };
    for (const fr of f) {
      if (!cur.length || fr.key || fr.tsMs - start > 30000) {
        flush();
        start = fr.tsMs;
      }
      const head = new Uint8Array(4);
      head[0] = 0x81; // ścieżka 1
      new DataView(head.buffer).setInt16(1, fr.tsMs - start);
      head[3] = fr.key ? 0x80 : 0;
      cur.push(el(0xa3, [head, fr.data]));
    }
    flush();
    const cueEl = el(
      0x1c53bb6b,
      cues.map((c) => el(0xbb, [el(0xb3, uint(c.time)), el(0xb7, [el(0xf7, uint(1)), el(0xf1, uint(c.pos))])]))
    );

    const ebml = el(0x1a45dfa3, [
      el(0x4286, uint(1)),
      el(0x42f7, uint(1)),
      el(0x42f2, uint(4)),
      el(0x42f3, uint(8)),
      el(0x4282, str("webm")),
      el(0x4287, uint(4)),
      el(0x4285, uint(2)),
    ]);
    const segment = el(0x18538067, [info, tracks, ...clusters, cueEl]);
    return new Blob([ebml as BlobPart, segment as BlobPart], { type: "video/webm" });
  }
}
