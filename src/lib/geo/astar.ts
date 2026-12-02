/** A* na grafie w formacie CSR, z kopcem binarnym. Zwraca listę węzłów od start do goal. */
export function astar(
  start: Int32Array,
  to: Int32Array,
  cost: Float32Array,
  from: number,
  goal: number,
  h: (i: number) => number,
  maxIter = 400_000
): number[] | null {
  if (from === goal) return [from];
  const n = start.length - 1;
  const g = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const closed = new Uint8Array(n);
  const heap = new MinHeap();
  g[from] = 0;
  heap.push(from, h(from));
  let iter = 0;
  while (heap.size > 0 && iter++ < maxIter) {
    const v = heap.pop();
    if (v === goal) {
      const path = [v];
      let c = v;
      while (prev[c] !== -1) {
        c = prev[c];
        path.push(c);
      }
      return path.reverse();
    }
    if (closed[v]) continue;
    closed[v] = 1;
    for (let e = start[v]; e < start[v + 1]; e++) {
      const t = to[e];
      if (closed[t]) continue;
      const ng = g[v] + cost[e];
      if (ng < g[t]) {
        g[t] = ng;
        prev[t] = v;
        heap.push(t, ng + h(t));
      }
    }
  }
  return null;
}

class MinHeap {
  private ids: number[] = [];
  private pr: number[] = [];
  get size() {
    return this.ids.length;
  }
  push(id: number, p: number) {
    const ids = this.ids, pr = this.pr;
    let i = ids.length;
    ids.push(id);
    pr.push(p);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (pr[parent] <= p) break;
      ids[i] = ids[parent];
      pr[i] = pr[parent];
      i = parent;
    }
    ids[i] = id;
    pr[i] = p;
  }
  pop(): number {
    const ids = this.ids, pr = this.pr;
    const top = ids[0];
    const lastId = ids.pop()!;
    const lastP = pr.pop()!;
    const n = ids.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && pr[c + 1] < pr[c]) c++;
        if (pr[c] >= lastP) break;
        ids[i] = ids[c];
        pr[i] = pr[c];
        i = c;
      }
      ids[i] = lastId;
      pr[i] = lastP;
    }
    return top;
  }
}
