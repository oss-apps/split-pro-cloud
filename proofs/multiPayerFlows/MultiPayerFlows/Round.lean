import MultiPayerFlows.Cycle

/-! A round keeps every row and column total, keeps residuals in `[0, T]`, never touches a cell
that isn't open, and closes at least one open cell. -/

namespace MultiPayerFlows

variable {m n : ℕ} {T : ℤ} {ρ : Mat m n}

/-- `∑ t ∈ [p, p + k), (f t - f (t + 1)) = f p - f (p + k)`. -/
lemma sum_Ico_telescope (f : ℕ → ℤ) (p k : ℕ) :
    ∑ t ∈ Finset.Ico p (p + k), (f t - f (t + 1)) = f p - f (p + k) := by
  induction k with
  | zero => simp
  | succ k ih =>
    rw [← add_assoc, Finset.sum_Ico_succ_top (by omega), ih]
    ring

section moves

variable {w : ℕ → V m n} {p q : ℕ} (hc : CycleFacts T ρ w p q)
include hc

/-- A cycle moves no row total. -/
lemma sum_moves_row (i : Fin m) : ∑ j, moves w p q i j = 0 := by
  unfold moves
  rw [Finset.sum_comm]
  let g : ℕ → ℤ := fun t => if t % 2 = 0 ∧ w t = .inl i then 1 else 0
  have hterm : ∀ t, (∑ j, if cellAt w t = some (i, j) then sgn t else 0) = g t - g (t + 1) := by
    intro t
    obtain ⟨i', j', hcell, -, he, ho⟩ := cellAt_spec hc t
    rw [hcell]
    rcases Nat.mod_two_eq_zero_or_one t with ht | ht
    · obtain ⟨h1, -⟩ := he ht
      have : (t + 1) % 2 ≠ 0 := by omega
      by_cases hii : i' = i
      · subst hii
        rw [Finset.sum_eq_single j' (by intro b _ hb; simp [Ne.symm hb]) (by simp)]
        simp [g, sgn, ht, h1, this]
      · rw [Finset.sum_eq_zero (by intro b _; simp [hii])]
        simp [g, ht, h1, this, hii]
    · obtain ⟨-, h2⟩ := ho ht
      have h0 : t % 2 ≠ 0 := by omega
      have h1' : (t + 1) % 2 = 0 := by omega
      by_cases hii : i' = i
      · subst hii
        rw [Finset.sum_eq_single j' (by intro b _ hb; simp [Ne.symm hb]) (by simp)]
        simp [g, sgn, h0, h1', h2]
      · rw [Finset.sum_eq_zero (by intro b _; simp [hii])]
        simp [g, h0, h1', h2, hii]
  rw [Finset.sum_congr rfl (fun t _ => hterm t)]
  have hk : q = p + (q - p) := by have := hc.lt; omega
  rw [hk, sum_Ico_telescope, ← hk]
  simp only [g, hc.closes, hc.parity]
  ring

/-- A cycle moves no column total. -/
lemma sum_moves_col (j : Fin n) : ∑ i, moves w p q i j = 0 := by
  unfold moves
  rw [Finset.sum_comm]
  let h : ℕ → ℤ := fun t => if t % 2 = 1 ∧ w t = .inr j then 1 else 0
  have hterm : ∀ t, (∑ i, if cellAt w t = some (i, j) then sgn t else 0) =
      -(h t - h (t + 1)) := by
    intro t
    obtain ⟨i', j', hcell, -, he, ho⟩ := cellAt_spec hc t
    rw [hcell]
    rcases Nat.mod_two_eq_zero_or_one t with ht | ht
    · obtain ⟨-, h2⟩ := he ht
      have h1' : (t + 1) % 2 = 1 := by omega
      have h0 : t % 2 ≠ 1 := by omega
      by_cases hjj : j' = j
      · subst hjj
        rw [Finset.sum_eq_single i' (by intro b _ hb; simp [Ne.symm hb]) (by simp)]
        simp [h, sgn, ht, h1', h2]
      · rw [Finset.sum_eq_zero (by intro b _; simp [hjj])]
        simp [h, h0, h1', h2, hjj]
    · obtain ⟨h1, -⟩ := ho ht
      have h0 : t % 2 ≠ 0 := by omega
      have h1' : (t + 1) % 2 ≠ 1 := by omega
      by_cases hjj : j' = j
      · subst hjj
        rw [Finset.sum_eq_single i' (by intro b _ hb; simp [Ne.symm hb]) (by simp)]
        simp [h, sgn, ht, h1, h1']
      · rw [Finset.sum_eq_zero (by intro b _; simp [hjj])]
        simp [h, ht, h1, h1', hjj]
  rw [Finset.sum_congr rfl (fun t _ => hterm t), Finset.sum_neg_distrib]
  have hk : q = p + (q - p) := by have := hc.lt; omega
  rw [hk, sum_Ico_telescope, ← hk]
  simp only [h, hc.closes, hc.parity]
  ring

/-- A cell on the cycle moves by `sgn` of its step; any other cell doesn't move. -/
lemma moves_eq (i : Fin m) (j : Fin n) :
    (∃ t ∈ Finset.Ico p q, cellAt w t = some (i, j) ∧ moves w p q i j = sgn t) ∨
      ((∀ t ∈ Finset.Ico p q, cellAt w t ≠ some (i, j)) ∧ moves w p q i j = 0) := by
  by_cases hex : ∃ t ∈ Finset.Ico p q, cellAt w t = some (i, j)
  · obtain ⟨t, ht, hcell⟩ := hex
    refine Or.inl ⟨t, ht, hcell, ?_⟩
    unfold moves
    rw [Finset.sum_eq_single_of_mem t ht]
    · simp [hcell]
    · intro b hb hbt
      have : cellAt w b ≠ some (i, j) := by
        intro hb'
        exact hbt (cellAt_inj hc hb ht (hb'.trans hcell.symm))
      simp [this]
  · push Not at hex
    refine Or.inr ⟨hex, ?_⟩
    unfold moves
    exact Finset.sum_eq_zero (fun t ht => by simp [hex t ht])

lemma room_pos (t : ℕ) : 1 ≤ room T ρ w t := by
  obtain ⟨i, j, hcell, ho, -, -⟩ := cellAt_spec hc t
  simp only [room, hcell]
  rcases ho with ⟨h1, h2⟩
  split_ifs <;> omega

lemma step_pos : 1 ≤ step T ρ w p q := by
  have hpq : p < q := by have := hc.lt; omega
  unfold step
  simp only [hpq, ↓reduceDIte]
  exact Finset.le_inf' _ _ (fun t _ => room_pos hc t)

lemma step_le (t : ℕ) (ht : t ∈ Finset.Ico p q) : step T ρ w p q ≤ room T ρ w t := by
  have hpq : p < q := by have := hc.lt; omega
  unfold step
  simp only [hpq, ↓reduceDIte]
  exact Finset.inf'_le _ ht

lemma step_attained : ∃ t ∈ Finset.Ico p q, step T ρ w p q = room T ρ w t := by
  have hpq : p < q := by have := hc.lt; omega
  unfold step
  simp only [hpq, ↓reduceDIte]
  exact Finset.exists_mem_eq_inf' _ _

end moves

/-- The open cells. -/
def openCells (T : ℤ) (ρ : Mat m n) : Finset (Fin m × Fin n) :=
  Finset.univ.filter fun ij => IsOpen T ρ ij.1 ij.2

lemma firstRow_none {ρ : Mat m n} (h : firstRow T ρ = none) (i : Fin m) (j : Fin n) :
    ¬ IsOpen T ρ i j := by
  intro ho
  have := List.find?_eq_none.1 h i (List.mem_finRange i)
  simp only [List.any_eq_true, List.mem_finRange, decide_eq_true_eq, true_and] at this
  exact this ⟨j, ho⟩

lemma firstRow_some {ρ : Mat m n} {s : Fin m} (h : firstRow T ρ = some s) :
    ∃ j, IsOpen T ρ s j := by
  have := List.find?_some h
  simpa using this

/-- Everything a round guarantees. -/
structure RoundFacts (T : ℤ) (ρ ρ' : Mat m n) : Prop where
  inv : Inv T ρ'
  rows : ∀ i, ∑ j, ρ' i j = ∑ j, ρ i j
  cols : ∀ j, ∑ i, ρ' i j = ∑ i, ρ i j
  keeps : ∀ i j, ¬ IsOpen T ρ i j → ρ' i j = ρ i j
  shrinks : (openCells T ρ).Nonempty → openCells T ρ' ⊂ openCells T ρ

lemma round_facts (hI : Inv T ρ) : RoundFacts T ρ (round T ρ) := by
  unfold round
  rcases hr : firstRow T ρ with _ | s
  · refine ⟨hI, fun _ => rfl, fun _ => rfl, fun _ _ _ => rfl, fun ⟨⟨i, j⟩, hij⟩ => ?_⟩
    exact absurd (Finset.mem_filter.1 hij).2 (firstRow_none hr i j)
  obtain ⟨j0, hs⟩ := firstRow_some hr
  have hc := cycleFacts hI hs
  set w := walk T ρ (.inl s)
  set q := qOf w
  set p := pOf w q
  set ε := step T ρ w p q
  have hε := step_pos hc
  -- The new value of each cell
  have hval : ∀ i j, ((∃ t ∈ Finset.Ico p q, cellAt w t = some (i, j) ∧ IsOpen T ρ i j ∧
      ρ i j + ε * moves w p q i j = ρ i j + ε * sgn t ∧ ε ≤ room T ρ w t) ∨
      ρ i j + ε * moves w p q i j = ρ i j ∧ ¬ (∃ t ∈ Finset.Ico p q, cellAt w t = some (i, j))) := by
    intro i j
    rcases moves_eq hc i j with ⟨t, ht, hcell, hm⟩ | ⟨hno, hm⟩
    · obtain ⟨i', j', hcell', ho, -, -⟩ := cellAt_spec hc t
      rw [hcell] at hcell'
      cases hcell'
      exact Or.inl ⟨t, ht, hcell, ho, by rw [hm], step_le hc t ht⟩
    · exact Or.inr ⟨by rw [hm]; ring, fun ⟨t, ht, h⟩ => hno t ht h⟩
  have hroom : ∀ t i j, cellAt w t = some (i, j) →
      room T ρ w t = if t % 2 = 0 then T - ρ i j else ρ i j := by
    intro t i j h; simp only [room, h]
  have hbounds : ∀ i j, 0 ≤ ρ i j + ε * moves w p q i j ∧ ρ i j + ε * moves w p q i j ≤ T := by
    intro i j
    rcases hval i j with ⟨t, -, hcell, -, hv, hle⟩ | ⟨hv, -⟩
    · rw [hv, hroom t i j hcell] at *
      have hb := hI.bounds i j
      unfold sgn
      split_ifs at hle ⊢ <;> constructor <;> nlinarith
    · rw [hv]; exact hI.bounds i j
  have hrows : ∀ i, ∑ j, (ρ i j + ε * moves w p q i j) = ∑ j, ρ i j := by
    intro i
    rw [Finset.sum_add_distrib, ← Finset.mul_sum, sum_moves_row hc]
    ring
  have hcols : ∀ j, ∑ i, (ρ i j + ε * moves w p q i j) = ∑ i, ρ i j := by
    intro j
    rw [Finset.sum_add_distrib, ← Finset.mul_sum, sum_moves_col hc]
    ring
  refine ⟨⟨hbounds, fun i => by rw [hrows]; exact hI.rows i,
    fun j => by rw [hcols]; exact hI.cols j⟩, hrows, hcols, fun i j hno => ?_, fun _ => ?_⟩
  · rcases hval i j with ⟨t, -, -, ho, -⟩ | ⟨hv, -⟩
    · exact absurd ho hno
    · exact hv
  · rw [Finset.ssubset_iff_of_subset]
    · obtain ⟨t, ht, hεt⟩ := step_attained hc
      obtain ⟨i, j, hcell, ho, -, -⟩ := cellAt_spec hc t
      refine ⟨(i, j), Finset.mem_filter.2 ⟨Finset.mem_univ _, ho⟩, fun hmem => ?_⟩
      have ho' := (Finset.mem_filter.1 hmem).2
      change 0 < ρ i j + ε * moves w p q i j ∧ ρ i j + ε * moves w p q i j < T at ho'
      rcases moves_eq hc i j with ⟨t', ht', hcell', hm⟩ | ⟨hno, -⟩
      · have := cellAt_inj hc ht ht' (hcell.trans hcell'.symm)
        subst this
        have hε' : ε = room T ρ w t := hεt
        rw [hm, hε', hroom t i j hcell] at ho'
        unfold sgn at ho'
        split_ifs at ho' <;> omega
      · exact hno t ht hcell
    · intro ⟨i, j⟩ hmem
      have ho' := (Finset.mem_filter.1 hmem).2
      refine Finset.mem_filter.2 ⟨Finset.mem_univ _, ?_⟩
      change 0 < ρ i j + ε * moves w p q i j ∧ ρ i j + ε * moves w p q i j < T at ho'
      rcases hval i j with ⟨t, -, -, ho, -⟩ | ⟨hv, -⟩
      · exact ho
      · rw [hv] at ho'; exact ho'

end MultiPayerFlows
