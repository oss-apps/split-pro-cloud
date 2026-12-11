import MultiPayerFlows.Defs

/-! The walk never gets stuck, never turns straight back, and alternates rows and columns. -/

namespace MultiPayerFlows

variable {m n : ℕ}

/-- What a round keeps true: residuals in `[0, T]`, every row and column total a multiple of `T`. -/
structure Inv (T : ℤ) (ρ : Mat m n) : Prop where
  bounds : ∀ i j, 0 ≤ ρ i j ∧ ρ i j ≤ T
  rows : ∀ i, T ∣ ∑ j, ρ i j
  cols : ∀ j, T ∣ ∑ i, ρ i j

lemma cellOf_eq_some {u v : V m n} {i : Fin m} {j : Fin n} :
    cellOf u v = some (i, j) ↔ (u = .inl i ∧ v = .inr j) ∨ (u = .inr j ∧ v = .inl i) := by
  rcases u with u | u <;> rcases v with v | v <;> simp [cellOf, and_comm, eq_comm]

lemma joined_iff {T : ℤ} {ρ : Mat m n} {u v : V m n} :
    joined T ρ u v = true ↔ ∃ i j, cellOf u v = some (i, j) ∧ IsOpen T ρ i j := by
  unfold joined
  rcases h : cellOf u v with _ | ⟨i, j⟩ <;> simp

/-- In a row whose total is a multiple of `T`, an open cell is never alone. -/
lemma other_open_in_row {T : ℤ} {ρ : Mat m n} (hI : Inv T ρ) {i : Fin m} {j : Fin n}
    (h : IsOpen T ρ i j) : ∃ j', j' ≠ j ∧ IsOpen T ρ i j' := by
  by_contra hne
  push Not at hne
  have hdiv : T ∣ ∑ j' ∈ Finset.univ.erase j, ρ i j' := by
    apply Finset.dvd_sum
    intro j' hj'
    have hb := hI.bounds i j'
    by_cases h0 : ρ i j' = 0
    · simp [h0]
    · have : ρ i j' = T := by
        by_contra hT
        exact hne j' (Finset.ne_of_mem_erase hj') ⟨lt_of_le_of_ne hb.1 (Ne.symm h0),
          lt_of_le_of_ne hb.2 hT⟩
      simp [this]
  have hsum := Finset.add_sum_erase Finset.univ (fun j' => ρ i j') (Finset.mem_univ j)
  have : T ∣ ρ i j := by
    have := hI.rows i
    rw [← hsum] at this
    exact (Int.dvd_add_left hdiv).1 this
  obtain ⟨k, hk⟩ := this
  rcases h with ⟨h1, h2⟩
  rcases lt_trichotomy k 1 with hk1 | hk1 | hk1
  · nlinarith
  · subst hk1; simp at hk; omega
  · nlinarith

/-- The same for columns. -/
lemma other_open_in_col {T : ℤ} {ρ : Mat m n} (hI : Inv T ρ) {i : Fin m} {j : Fin n}
    (h : IsOpen T ρ i j) : ∃ i', i' ≠ i ∧ IsOpen T ρ i' j := by
  by_contra hne
  push Not at hne
  have hdiv : T ∣ ∑ i' ∈ Finset.univ.erase i, ρ i' j := by
    apply Finset.dvd_sum
    intro i' hi'
    have hb := hI.bounds i' j
    by_cases h0 : ρ i' j = 0
    · simp [h0]
    · have : ρ i' j = T := by
        by_contra hT
        exact hne i' (Finset.ne_of_mem_erase hi') ⟨lt_of_le_of_ne hb.1 (Ne.symm h0),
          lt_of_le_of_ne hb.2 hT⟩
      simp [this]
  have hsum := Finset.add_sum_erase Finset.univ (fun i' => ρ i' j) (Finset.mem_univ i)
  have : T ∣ ρ i j := by
    have := hI.cols j
    rw [← hsum] at this
    exact (Int.dvd_add_left hdiv).1 this
  obtain ⟨k, hk⟩ := this
  rcases h with ⟨h1, h2⟩
  rcases lt_trichotomy k 1 with hk1 | hk1 | hk1
  · nlinarith
  · subst hk1; simp at hk; omega
  · nlinarith

lemma mem_vertices (v : V m n) : v ∈ vertices m n := by
  rcases v with v | v <;> simp [vertices]

/-- `next` finds a vertex whenever there is one to find. -/
lemma next_spec {T : ℤ} {ρ : Mat m n} {prev : Option (V m n)} {cur : V m n}
    (h : ∃ v, some v ≠ prev ∧ joined T ρ cur v = true) :
    some (next T ρ prev cur) ≠ prev ∧ joined T ρ cur (next T ρ prev cur) = true := by
  unfold next
  rcases hf : (vertices m n).find? (fun v => decide (some v ≠ prev) && joined T ρ cur v)
    with _ | v
  · exfalso
    obtain ⟨v, hv1, hv2⟩ := h
    have := List.find?_eq_none.1 hf v (mem_vertices v)
    simp [hv1, hv2] at this
  · have := List.find?_some hf
    simp only [Bool.and_eq_true, decide_eq_true_eq] at this
    simpa using this

lemma walkState_succ (T : ℤ) (ρ : Mat m n) (s : V m n) (k : ℕ) :
    walkState T ρ s (k + 1) = (some (walk T ρ s k), next T ρ (walkState T ρ s k).1 (walk T ρ s k)) := by
  simp only [walkState, walk]

lemma walk_zero (T : ℤ) (ρ : Mat m n) (s : V m n) : walk T ρ s 0 = s := rfl

lemma walk_one (T : ℤ) (ρ : Mat m n) (s : V m n) : walk T ρ s 1 = next T ρ none s := by
  simp [walk, walkState]

lemma walk_add_two (T : ℤ) (ρ : Mat m n) (s : V m n) (t : ℕ) :
    walk T ρ s (t + 2) = next T ρ (some (walk T ρ s t)) (walk T ρ s (t + 1)) := by
  conv_lhs => rw [walk, walkState_succ]
  rw [walkState_succ]

/-- A vertex is a row. -/
def IsRow : V m n → Prop
  | .inl _ => True
  | .inr _ => False

lemma joined_ne {T : ℤ} {ρ : Mat m n} {u v : V m n} (h : joined T ρ u v = true) :
    (IsRow u ↔ ¬ IsRow v) := by
  obtain ⟨i, j, hc, -⟩ := joined_iff.1 h
  rcases cellOf_eq_some.1 hc with ⟨rfl, rfl⟩ | ⟨rfl, rfl⟩ <;> simp [IsRow]

section walk

variable {T : ℤ} {ρ : Mat m n} {s : Fin m} {j0 : Fin n}

/-- Every step of the walk is along an open cell, and it never turns straight back. -/
lemma walk_joined (hI : Inv T ρ) (hs : IsOpen T ρ s j0) (t : ℕ) :
    joined T ρ (walk T ρ (.inl s) t) (walk T ρ (.inl s) (t + 1)) = true ∧
      walk T ρ (.inl s) (t + 2) ≠ walk T ρ (.inl s) t := by
  induction t with
  | zero =>
    have h1 : joined T ρ (walk T ρ (.inl s) 0) (walk T ρ (.inl s) 1) = true := by
      rw [walk_one, walk_zero]
      exact (next_spec ⟨.inr j0, by simp, joined_iff.2 ⟨s, j0, rfl, hs⟩⟩).2
    refine ⟨h1, ?_⟩
    obtain ⟨i, j, hc, ho⟩ := joined_iff.1 h1
    rw [walk_add_two]
    have hex : ∃ v, some v ≠ some (walk T ρ (.inl s) 0) ∧
        joined T ρ (walk T ρ (.inl s) (0 + 1)) v = true := by
      rcases cellOf_eq_some.1 hc with ⟨h0, h1'⟩ | ⟨h0, h1'⟩
      · obtain ⟨i', hi', ho'⟩ := other_open_in_col hI ho
        refine ⟨.inl i', by simp [h0, hi'], joined_iff.2 ⟨i', j, ?_, ho'⟩⟩
        simp [h1', cellOf]
      · obtain ⟨j', hj', ho'⟩ := other_open_in_row hI ho
        refine ⟨.inr j', by simp [h0, hj'], joined_iff.2 ⟨i, j', ?_, ho'⟩⟩
        simp [h1', cellOf]
    have := (next_spec hex).1
    intro heq; exact this (by rw [heq])
  | succ t ih =>
    have h1 : joined T ρ (walk T ρ (.inl s) (t + 1)) (walk T ρ (.inl s) (t + 2)) = true := by
      obtain ⟨i, j, hc, ho⟩ := joined_iff.1 ih.1
      rw [walk_add_two]
      apply (next_spec _).2
      rcases cellOf_eq_some.1 hc with ⟨h0, h1'⟩ | ⟨h0, h1'⟩
      · obtain ⟨i', hi', ho'⟩ := other_open_in_col hI ho
        refine ⟨.inl i', by simp [h0, hi'], joined_iff.2 ⟨i', j, ?_, ho'⟩⟩
        simp [h1', cellOf]
      · obtain ⟨j', hj', ho'⟩ := other_open_in_row hI ho
        refine ⟨.inr j', by simp [h0, hj'], joined_iff.2 ⟨i, j', ?_, ho'⟩⟩
        simp [h1', cellOf]
    refine ⟨h1, ?_⟩
    obtain ⟨i, j, hc, ho⟩ := joined_iff.1 h1
    rw [show t + 1 + 2 = (t + 1) + 2 from rfl, walk_add_two]
    have hex : ∃ v, some v ≠ some (walk T ρ (.inl s) (t + 1)) ∧
        joined T ρ (walk T ρ (.inl s) (t + 1 + 1)) v = true := by
      rcases cellOf_eq_some.1 hc with ⟨h0, h1'⟩ | ⟨h0, h1'⟩
      · obtain ⟨i', hi', ho'⟩ := other_open_in_col hI ho
        refine ⟨.inl i', by simp [h0, hi'], joined_iff.2 ⟨i', j, ?_, ho'⟩⟩
        simp [h1', cellOf]
      · obtain ⟨j', hj', ho'⟩ := other_open_in_row hI ho
        refine ⟨.inr j', by simp [h0, hj'], joined_iff.2 ⟨i, j', ?_, ho'⟩⟩
        simp [h1', cellOf]
    have := (next_spec hex).1
    intro heq; exact this (by rw [heq])

/-- Rows at even steps, columns at odd ones. -/
lemma walk_isRow (hI : Inv T ρ) (hs : IsOpen T ρ s j0) (t : ℕ) :
    IsRow (walk T ρ (.inl s) t) ↔ t % 2 = 0 := by
  induction t with
  | zero => simp [walk_zero, IsRow]
  | succ t ih =>
    have hj := joined_ne (walk_joined hI hs t).1
    constructor
    · intro h
      have h' : ¬ IsRow (walk T ρ (.inl s) t) := fun hr => hj.1 hr h
      rw [ih] at h'
      omega
    · intro h
      by_contra hc
      have h' := hj.2 hc
      rw [ih] at h'
      omega

end walk

end MultiPayerFlows
