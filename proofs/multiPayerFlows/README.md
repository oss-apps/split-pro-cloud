# Who owes whom on a multi-payer expense: the proof

`src/utils/expenseFlows.ts` turns an expense into debts between people. With several payers, people
who owe (net < 0) pay the people owed (net > 0) directly, each debt shared in proportion to what
each person is owed, in whole cents. This folder proves, in Lean 4 with Mathlib, that the
algorithm it uses is right **for every input** (any number of people, any amounts).

## What is proved

For an expense with people `S` and nets `net` that add up to 0 (`MultiPayerFlows/People.lean`):

| Theorem              | In plain words                                                                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `flows_ne_zero`      | Only people who owe pay, and only people owed receive. Nobody who is owed (or nets zero) ever owes anyone; nobody who owes (or nets zero) is owed.   |
| `flows_paid`         | Everyone who owes pays exactly what they owe, to the cent.                                                                                           |
| `flows_received`     | Everyone owed receives exactly what they are owed, to the cent.                                                                                      |
| `flows_near`         | Each debt is its exact proportional share `debt × credit / total` rounded down, or one cent more, and one cent more only when the share isn't whole. |
| `flows_one_creditor` | When one person is owed everything (a normal one-payer expense), everyone who owes pays that person exactly their net: SplitPro's one-payer rule.    |
| `flows_one_debtor`   | When one person owes everything (a one-payer refund), they pay each person owed exactly their net.                                                   |

Amounts are natural numbers, so no flow is ever negative. The input is a set of people and a
function, so the result can't depend on the order people are listed in; ties are always broken by
user id (people are sorted by id). It is a function, so it is deterministic.

These rest on the matrix version (`MultiPayerFlows/Allocate.lean`): `allocate_row_sum`,
`allocate_col_sum` and `allocate_near`. `lake env lean Axioms.lean` shows every theorem uses only
Lean's standard axioms (`propext`, `Classical.choice`, `Quot.sound`) and no `sorry`.

## The algorithm

Debtors are rows (`d i` cents), creditors columns (`c j` cents), `T = Σ d = Σ c`. Start from the
exact shares: whole cents `d i · c j / T`, plus a residual `d i · c j mod T` (in 1/T of a cent) per
cell. Each round walks the cells whose residual is strictly between 0 and T from the first row
that has one, always to the smallest vertex other than the one it came from, until a vertex
repeats. Around that cycle it adds `ε, −ε, ε, …`, with `ε` the largest step keeping every cell in
`[0, T]`. That keeps every row and column total and makes at least one cell whole. After at most
`m · n` rounds every residual is 0 or T; the result is the whole cents plus one cent where the
residual reached T.

The proof: every row and column total stays a multiple of T, so a cell with a fraction never sits
alone in its row or column and the walk never gets stuck or turns straight back; the pigeonhole
principle closes a cycle within `m + n` steps; the cycle's cells are distinct, and the totals are
kept by telescoping (`Walk.lean`, `Cycle.lean`, `Round.lean`).

## Files

- `MultiPayerFlows/Defs.lean`: the algorithm (`allocate`), executable.
- `MultiPayerFlows/People.lean`: from nets to `flows`, and the theorems above.
- `reference.ts`: the same algorithm, step by step, in TypeScript. `src/tests/expenseFlows.test.ts`
  checks the app's implementation against it on random expenses (up to 40 people, amounts up to
  the int4 limit, people who net zero, refunds, any order), and checks the properties directly.
- `Main.lean`: a small executable (`lake build reference`) that runs the Lean `allocate` on lines
  `d1,d2,…;c1,c2,…`, to check `reference.ts` against Lean.

## Re-checking it

```bash
curl -sSfL https://raw.githubusercontent.com/leanprover/elan/master/elan-init.sh | sh -s -- -y --default-toolchain none
source "${ELAN_HOME:-$HOME/.elan}/env"
cd proofs/multiPayerFlows
lake exe cache get   # Mathlib's prebuilt files, a few minutes the first time
lake build           # checks every proof, under a minute
lake env lean Axioms.lean
```

CI does the same (`.github/workflows/proof.yml`) when this folder or `src/utils/expenseFlows.ts`
changes.

To compare `reference.ts` with the Lean definitions: `lake build reference` (slow once: it
compiles Mathlib to C), then feed it lines `d1,…;c1,…` and compare with
`allocate(d, c)` from `reference.ts`. On 2026-12-11, 1,267 random cases (up to 9×9, amounts up to
2,147,483,647, many ties) gave identical results. The executable is slow on big tables; it only
exists for this check.
