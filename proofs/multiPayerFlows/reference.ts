// Executable reference of the allocation proved in MultiPayerFlows/*.lean, written to follow the
// Lean definitions step by step (kept simple rather than fast). src/tests/expenseFlows.test.ts runs it against the app's
// implementation (src/utils/expenseFlows.ts).
//
// Debtors i (debts d[i] > 0) and creditors j (credits c[j] > 0), both lists sorted by user id, with
// sum d = sum c = T. Exact share: d[i] * c[j] / T. Residuals rho[i][j] = d[i] * c[j] mod T in [0, T].
// Vertices 0..m-1 are debtors (rows), m..m+n-1 creditors (columns). A cell is fractional when
// 0 < rho < T. Each round walks fractional cells from the first fractional row, always to the
// smallest other vertex, until a vertex repeats; around that cycle it adds eps, -eps, eps, ...
// (eps the largest step keeping every cell in [0, T]), which keeps every row and column sum and
// makes at least one cell whole. When no cell is fractional, flow = floor(d*c/T) + (rho == T).

export const allocate = (d: bigint[], c: bigint[]): bigint[][] => {
  const m = d.length;
  const n = c.length;
  const T = d.reduce((a, b) => a + b, 0n);
  if (0n === T) {
    return d.map(() => c.map(() => 0n));
  }
  const rho = d.map((di) => c.map((cj) => (di * cj) % T));
  const at = (i: number, j: number) => rho[i]![j]!;
  const frac = (u: number, v: number) => {
    const [a, b] = u < v ? [u, v] : [v, u];
    if (!(a < m && m <= b)) {
      return false;
    }
    const x = at(a, b - m);
    return 0n < x && x < T;
  };
  // The smallest vertex other than `prev` joined to `cur` by a fractional cell (else `cur`).
  const next = (prev: number, cur: number) => {
    for (let v = 0; v < m + n; v++) {
      if (v !== prev && frac(cur, v)) {
        return v;
      }
    }
    return cur;
  };

  for (let round = 0; round < m * n; round++) {
    let start = -1;
    for (let i = 0; i < m && start < 0; i++) {
      for (let j = 0; j < n; j++) {
        if (frac(i, m + j)) {
          start = i;
          break;
        }
      }
    }
    if (start < 0) {
      break;
    }
    // w(0) = start, w(1) = next(none, start), w(t + 2) = next(w(t), w(t + 1))
    const w = [start, next(-1, start)];
    while (!w.slice(0, -1).includes(w.at(-1)!)) {
      w.push(next(w.at(-2)!, w.at(-1)!));
    }
    const q = w.length - 1;
    const p = w.indexOf(w[q]!);
    const cell = (t: number) => {
      const [a, b] = w[t]! < w[t + 1]! ? [w[t]!, w[t + 1]!] : [w[t + 1]!, w[t]!];
      return [a, b - m] as const;
    };
    let eps: bigint | null = null;
    for (let t = p; t < q; t++) {
      const [i, j] = cell(t);
      const room = 0 === t % 2 ? T - at(i, j) : at(i, j);
      eps = null === eps || room < eps ? room : eps;
    }
    for (let t = p; t < q; t++) {
      const [i, j] = cell(t);
      rho[i]![j] = at(i, j) + (0 === t % 2 ? eps! : -eps!);
    }
  }

  return d.map((di, i) => c.map((cj, j) => (di * cj) / T + (at(i, j) === T ? 1n : 0n)));
};
