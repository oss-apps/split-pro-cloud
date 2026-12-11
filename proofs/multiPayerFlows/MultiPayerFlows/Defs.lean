import Mathlib

/-!
# The allocation, as SplitPro computes it

Debtors `i : Fin m` owe `d i` cents, creditors `j : Fin n` are owed `c j` cents, with
`∑ d = ∑ c = T`. The exact share of debtor `i` towards creditor `j` is `d i * c j / T`; the
residual `d i * c j % T` (in `1/T` of a cent) is what rounding has to place.

Each round takes the cells whose residual is strictly between `0` and `T`, walks them from the
first row that has one (always to the smallest vertex other than the one it came from) until a
vertex repeats, and around that cycle adds `ε, -ε, ε, …` with `ε` the largest step keeping every
cell in `[0, T]`. That keeps every row and column total and makes at least one cell whole. After
`m * n` rounds every residual is `0` or `T`, and the result is the whole part plus one cent where
the residual reached `T`.

`reference.ts` next to this folder is the same algorithm, step by step, in TypeScript.
-/

namespace MultiPayerFlows

/-- Rows (debtors) and columns (creditors) as vertices. -/
abbrev V (m n : ℕ) := Fin m ⊕ Fin n

/-- Residuals, in `1/T` of a cent. -/
abbrev Mat (m n : ℕ) := Fin m → Fin n → ℤ

variable {m n : ℕ}

/-- The cell joining two vertices, when one is a row and the other a column. -/
def cellOf : V m n → V m n → Option (Fin m × Fin n)
  | .inl i, .inr j => some (i, j)
  | .inr j, .inl i => some (i, j)
  | _, _ => none

/-- A cell is open while its residual is strictly between `0` and `T`. -/
def IsOpen (T : ℤ) (ρ : Mat m n) (i : Fin m) (j : Fin n) : Prop := 0 < ρ i j ∧ ρ i j < T

instance (T : ℤ) (ρ : Mat m n) (i : Fin m) (j : Fin n) : Decidable (IsOpen T ρ i j) := by
  unfold IsOpen; infer_instance

/-- Whether two vertices are joined by an open cell. -/
def joined (T : ℤ) (ρ : Mat m n) (u v : V m n) : Bool :=
  match cellOf u v with
  | some (i, j) => decide (IsOpen T ρ i j)
  | none => false

/-- All vertices in order: rows, then columns (the TypeScript's `0 .. m + n - 1`). -/
def vertices (m n : ℕ) : List (V m n) :=
  (List.finRange m).map Sum.inl ++ (List.finRange n).map Sum.inr

/-- The smallest vertex other than `prev` joined to `cur` by an open cell (else `cur`). -/
def next (T : ℤ) (ρ : Mat m n) (prev : Option (V m n)) (cur : V m n) : V m n :=
  ((vertices m n).find? (fun v => decide (some v ≠ prev) && joined T ρ cur v)).getD cur

/-- The walk as (previous vertex, current vertex). -/
def walkState (T : ℤ) (ρ : Mat m n) (start : V m n) : ℕ → Option (V m n) × V m n
  | 0 => (none, start)
  | k + 1 =>
    match walkState T ρ start k with
    | (prev, cur) => (some cur, next T ρ prev cur)

/-- `w 0 = start`, `w 1 = next none (w 0)`, `w (t + 2) = next (w t) (w (t + 1))`. -/
def walk (T : ℤ) (ρ : Mat m n) (start : V m n) (t : ℕ) : V m n := (walkState T ρ start t).2

/-- The first row with an open cell. -/
def firstRow (T : ℤ) (ρ : Mat m n) : Option (Fin m) :=
  (List.finRange m).find? (fun i => (List.finRange n).any (fun j => decide (IsOpen T ρ i j)))

/-- Vertex `w t` repeats an earlier one. -/
def Repeats (w : ℕ → V m n) (t : ℕ) : Prop := 0 < t ∧ ∃ p, p < t ∧ w p = w t

instance (w : ℕ → V m n) (t : ℕ) : Decidable (Repeats w t) := by
  unfold Repeats; infer_instance

/-- The first index whose vertex repeats an earlier one (searched below `m + n + 1`). -/
def qOf (w : ℕ → V m n) : ℕ :=
  if h : ∃ t, t < m + n + 1 ∧ Repeats w t then Nat.find h else 0

/-- Where the vertex at `q` first appeared. -/
def pOf (w : ℕ → V m n) (q : ℕ) : ℕ :=
  if h : ∃ p, p < q ∧ w p = w q then Nat.find h else 0

/-- The cell of step `t` of the walk. -/
def cellAt (w : ℕ → V m n) (t : ℕ) : Option (Fin m × Fin n) := cellOf (w t) (w (t + 1))

/-- `+1` on even steps, `-1` on odd ones. -/
def sgn (t : ℕ) : ℤ := if t % 2 = 0 then 1 else -1

/-- How far step `t` can move its cell: up to `T` on even steps, down to `0` on odd ones. -/
def room (T : ℤ) (ρ : Mat m n) (w : ℕ → V m n) (t : ℕ) : ℤ :=
  match cellAt w t with
  | some (i, j) => if t % 2 = 0 then T - ρ i j else ρ i j
  | none => 0

/-- The step: the smallest room on the cycle `[p, q)`. -/
def step (T : ℤ) (ρ : Mat m n) (w : ℕ → V m n) (p q : ℕ) : ℤ :=
  if h : p < q then (Finset.Ico p q).inf' ⟨p, Finset.mem_Ico.2 ⟨le_rfl, h⟩⟩ (room T ρ w) else 0

/-- How the cycle `[p, q)` moves cell `(i, j)`, in steps. -/
def moves (w : ℕ → V m n) (p q : ℕ) (i : Fin m) (j : Fin n) : ℤ :=
  ∑ t ∈ Finset.Ico p q, if cellAt w t = some (i, j) then sgn t else 0

/-- One round: cancel one cycle of open cells (nothing to do when none is open). -/
def round (T : ℤ) (ρ : Mat m n) : Mat m n :=
  match firstRow T ρ with
  | none => ρ
  | some s =>
    let w := walk T ρ (.inl s)
    let q := qOf w
    let p := pOf w q
    fun i j => ρ i j + step T ρ w p q * moves w p q i j

/-- The total `T`. -/
def total (d : Fin m → ℕ) : ℕ := ∑ i, d i

/-- The starting residuals. -/
def residual0 (d : Fin m → ℕ) (c : Fin n → ℕ) : Mat m n :=
  fun i j => ((d i * c j % total d : ℕ) : ℤ)

/-- The residuals after `m * n` rounds: each `0` or `T`. -/
def residual (d : Fin m → ℕ) (c : Fin n → ℕ) : Mat m n :=
  (round (total d : ℤ))^[m * n] (residual0 d c)

/-- What debtor `i` pays creditor `j`. -/
def allocate (d : Fin m → ℕ) (c : Fin n → ℕ) (i : Fin m) (j : Fin n) : ℕ :=
  d i * c j / total d + if residual d c i j = (total d : ℤ) then 1 else 0

end MultiPayerFlows
