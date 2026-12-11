import MultiPayerFlows.Round

/-! # What `allocate` guarantees

For debts `d` and credits `c` with the same total `T > 0`:
- `allocate_row_sum`: each debtor pays exactly their debt;
- `allocate_col_sum`: each creditor receives exactly their credit;
- `allocate_near`: each amount is the exact share `d i * c j / T` rounded down, or rounded up
  (one more cent) only when the share isn't a whole number of cents.
-/

namespace MultiPayerFlows

variable {m n : ℕ}

section iterate

variable {T : ℤ}

lemma iterate_facts {ρ : Mat m n} (hI : Inv T ρ) (k : ℕ) :
    Inv T ((round T)^[k] ρ) ∧
      (∀ i, ∑ j, (round T)^[k] ρ i j = ∑ j, ρ i j) ∧
      (∀ j, ∑ i, (round T)^[k] ρ i j = ∑ i, ρ i j) ∧
      (∀ i j, ρ i j = 0 → (round T)^[k] ρ i j = 0) ∧
      (openCells T ((round T)^[k] ρ)).card ≤ (openCells T ρ).card - k := by
  induction k with
  | zero => simp [hI]
  | succ k ih =>
    obtain ⟨hI', hr, hc, hz, hcard⟩ := ih
    have hf := round_facts hI'
    rw [Function.iterate_succ_apply']
    refine ⟨hf.inv, fun i => (hf.rows i).trans (hr i), fun j => (hf.cols j).trans (hc j),
      fun i j h0 => ?_, ?_⟩
    · rw [hf.keeps i j (fun ho => by have h := ho.1; rw [hz i j h0] at h; exact lt_irrefl 0 h)]
      exact hz i j h0
    · by_cases hne : (openCells T ((round T)^[k] ρ)).Nonempty
      · have := Finset.card_lt_card (hf.shrinks hne)
        omega
      · rw [Finset.not_nonempty_iff_eq_empty] at hne
        have hsame : round T ((round T)^[k] ρ) = (round T)^[k] ρ := by
          funext i j
          apply hf.keeps i j
          intro ho
          have : (i, j) ∈ openCells T ((round T)^[k] ρ) :=
            Finset.mem_filter.2 ⟨Finset.mem_univ _, ho⟩
          simp [hne] at this
        rw [hsame, hne]
        simp

/-- After `m * n` rounds no cell is open: every residual is `0` or `T`. -/
lemma iterate_closed {ρ : Mat m n} (hI : Inv T ρ) (i : Fin m) (j : Fin n) :
    (round T)^[m * n] ρ i j = 0 ∨ (round T)^[m * n] ρ i j = T := by
  obtain ⟨hI', -, -, -, hcard⟩ := iterate_facts hI (m * n)
  have hle : (openCells T ρ).card ≤ m * n := by
    calc (openCells T ρ).card ≤ (Finset.univ : Finset (Fin m × Fin n)).card :=
          Finset.card_filter_le _ _
      _ = m * n := by simp
  have hempty : openCells T ((round T)^[m * n] ρ) = ∅ := by
    rw [← Finset.card_eq_zero]; omega
  have hb := hI'.bounds i j
  by_contra h
  push Not at h
  have : (i, j) ∈ openCells T ((round T)^[m * n] ρ) :=
    Finset.mem_filter.2 ⟨Finset.mem_univ _, lt_of_le_of_ne hb.1 (Ne.symm h.1),
      lt_of_le_of_ne hb.2 h.2⟩
  simp [hempty] at this

end iterate

section allocate

variable {d : Fin m → ℕ} {c : Fin n → ℕ}

/-- `∑ (x % T) + T * ∑ (x / T) = ∑ x`. -/
lemma sum_mod_add_div {ι : Type*} (s : Finset ι) (x : ι → ℕ) (T : ℕ) :
    ∑ k ∈ s, x k % T + T * ∑ k ∈ s, x k / T = ∑ k ∈ s, x k := by
  rw [Finset.mul_sum, ← Finset.sum_add_distrib]
  exact Finset.sum_congr rfl (fun k _ => Nat.mod_add_div _ _)

lemma residual0_inv (hT : 0 < total d) (hc : ∑ j, c j = total d) :
    Inv (total d : ℤ) (residual0 d c) := by
  refine ⟨fun i j => ?_, fun i => ?_, fun j => ?_⟩
  · unfold residual0
    have h1 := Nat.mod_lt (d i * c j) hT
    exact ⟨Int.natCast_nonneg _, by exact_mod_cast h1.le⟩
  · unfold residual0
    rw [← Nat.cast_sum]
    apply Int.natCast_dvd_natCast.2
    have h := sum_mod_add_div Finset.univ (fun j => d i * c j) (total d)
    rw [← Finset.mul_sum, hc] at h
    exact (Nat.dvd_add_left (dvd_mul_right _ _)).1 (h ▸ dvd_mul_left _ _)
  · unfold residual0
    rw [← Nat.cast_sum]
    apply Int.natCast_dvd_natCast.2
    have h := sum_mod_add_div Finset.univ (fun i => d i * c j) (total d)
    rw [← Finset.sum_mul] at h
    exact (Nat.dvd_add_left (dvd_mul_right _ _)).1 (h ▸ dvd_mul_right _ _)

/-- The extra cent of a cell, times `T`, is its final residual. -/
lemma extra_mul (hT : 0 < total d) (hc : ∑ j, c j = total d) (i : Fin m) (j : Fin n) :
    (((if residual d c i j = (total d : ℤ) then 1 else 0) * total d : ℕ) : ℤ) =
      residual d c i j := by
  rcases iterate_closed (residual0_inv hT hc) i j with h | h <;>
  · unfold residual
    simp only [h]
    split_ifs <;> simp_all

/-- Each debtor pays exactly their debt. -/
theorem allocate_row_sum (hT : 0 < total d) (hc : ∑ j, c j = total d) (i : Fin m) :
    ∑ j, allocate d c i j = d i := by
  have hI := residual0_inv hT hc
  obtain ⟨-, hrows, -, -, -⟩ := iterate_facts hI (m * n)
  -- the extra cents, times T, add up to the starting residuals of the row
  have hextra : ∑ j, (if residual d c i j = (total d : ℤ) then 1 else 0) * total d =
      ∑ j, d i * c j % total d := by
    apply Nat.cast_injective (R := ℤ)
    rw [Nat.cast_sum, Nat.cast_sum, Finset.sum_congr rfl (fun j _ => extra_mul hT hc i j)]
    exact hrows i
  apply Nat.eq_of_mul_eq_mul_right hT
  unfold allocate
  rw [Finset.sum_mul]
  simp_rw [add_mul]
  rw [Finset.sum_add_distrib, hextra]
  have h := sum_mod_add_div Finset.univ (fun j => d i * c j) (total d)
  rw [← Finset.mul_sum, hc] at h
  rw [← h, Finset.mul_sum, add_comm]
  congr 1
  exact Finset.sum_congr rfl (fun _ _ => mul_comm _ _)

/-- Each creditor receives exactly their credit. -/
theorem allocate_col_sum (hT : 0 < total d) (hc : ∑ j, c j = total d) (j : Fin n) :
    ∑ i, allocate d c i j = c j := by
  have hI := residual0_inv hT hc
  obtain ⟨-, -, hcols, -, -⟩ := iterate_facts hI (m * n)
  have hextra : ∑ i, (if residual d c i j = (total d : ℤ) then 1 else 0) * total d =
      ∑ i, d i * c j % total d := by
    apply Nat.cast_injective (R := ℤ)
    rw [Nat.cast_sum, Nat.cast_sum, Finset.sum_congr rfl (fun i _ => extra_mul hT hc i j)]
    exact hcols j
  apply Nat.eq_of_mul_eq_mul_right hT
  unfold allocate
  rw [Finset.sum_mul]
  simp_rw [add_mul]
  rw [Finset.sum_add_distrib, hextra]
  have h := sum_mod_add_div Finset.univ (fun i => d i * c j) (total d)
  rw [show c j * total d = ∑ i, d i * c j by rw [← Finset.sum_mul, mul_comm]; rfl, ← h,
    Finset.mul_sum, add_comm]
  congr 1
  exact Finset.sum_congr rfl (fun _ _ => mul_comm _ _)

/-- Each amount is the exact share rounded down, or one cent more when the share isn't whole. -/
theorem allocate_near (hT : 0 < total d) (hc : ∑ j, c j = total d) (i : Fin m) (j : Fin n) :
    allocate d c i j = d i * c j / total d ∨
      (allocate d c i j = d i * c j / total d + 1 ∧ d i * c j % total d ≠ 0) := by
  unfold allocate
  by_cases h : residual d c i j = (total d : ℤ)
  · refine Or.inr ⟨by simp [h], fun h0 => ?_⟩
    have hz := (iterate_facts (residual0_inv hT hc) (m * n)).2.2.2.1 i j
      (by simp [residual0, h0])
    unfold residual at h
    rw [hz] at h
    have : (0 : ℤ) < total d := by exact_mod_cast hT
    omega
  · exact Or.inl (by simp [h])

end allocate

end MultiPayerFlows
