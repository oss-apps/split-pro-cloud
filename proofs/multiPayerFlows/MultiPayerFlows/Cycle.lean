import MultiPayerFlows.Walk

/-! The walk closes a cycle within `m + n` steps; its cells are distinct and open. -/

namespace MultiPayerFlows

variable {m n : ℕ} {T : ℤ} {ρ : Mat m n} {s : Fin m} {j0 : Fin n}

/-- Some vertex repeats within the first `m + n + 1` (pigeonhole). -/
lemma exists_repeat (w : ℕ → V m n) : ∃ t, t < m + n + 1 ∧ Repeats w t := by
  have hcard : Fintype.card (V m n) < Fintype.card (Fin (m + n + 1)) := by simp
  obtain ⟨x, y, hxy, he⟩ :=
    Fintype.exists_ne_map_eq_of_card_lt (fun t : Fin (m + n + 1) => w t.val) hcard
  have hxy' : x.val ≠ y.val := fun h => hxy (Fin.ext h)
  rcases lt_or_gt_of_ne hxy' with h | h
  · exact ⟨y.val, y.isLt, by omega, x.val, h, he⟩
  · exact ⟨x.val, x.isLt, by omega, y.val, h, he.symm⟩

section cycle

variable (w : ℕ → V m n)

lemma qOf_spec : Repeats w (qOf w) ∧ ∀ t < qOf w, ¬ Repeats w t := by
  have h := exists_repeat w
  simp only [qOf, h, dite_true]
  refine ⟨(Nat.find_spec h).2, fun t ht hr => ?_⟩
  exact Nat.find_min h ht ⟨by have := (Nat.find_spec h).1; omega, hr⟩

/-- Before `q`, no vertex repeats. -/
lemma walk_inj_lt_q {a b : ℕ} (ha : a < qOf w) (hb : b < qOf w) (he : w a = w b) : a = b := by
  by_contra hne
  rcases lt_or_gt_of_ne hne with h | h
  · exact (qOf_spec w).2 b hb ⟨by omega, a, h, he⟩
  · exact (qOf_spec w).2 a ha ⟨by omega, b, h, he.symm⟩

lemma pOf_spec : pOf w (qOf w) < qOf w ∧ w (pOf w (qOf w)) = w (qOf w) := by
  have h : ∃ p, p < qOf w ∧ w p = w (qOf w) := (qOf_spec w).1.2
  simp only [pOf, h, dite_true]
  exact Nat.find_spec h

end cycle

/-- What we know about the cycle `[p, q)` of the walk from the first open row. -/
structure CycleFacts (T : ℤ) (ρ : Mat m n) (w : ℕ → V m n) (p q : ℕ) : Prop where
  lt : p + 3 ≤ q
  parity : p % 2 = q % 2
  closes : w p = w q
  inj : ∀ a b, a < q → b < q → w a = w b → a = b
  joined : ∀ t, joined T ρ (w t) (w (t + 1)) = true
  isRow : ∀ t, IsRow (w t) ↔ t % 2 = 0
  noBack : ∀ t, w (t + 2) ≠ w t

lemma cycleFacts (hI : Inv T ρ) (hs : IsOpen T ρ s j0) :
    CycleFacts T ρ (walk T ρ (.inl s)) (pOf (walk T ρ (.inl s)) (qOf (walk T ρ (.inl s))))
      (qOf (walk T ρ (.inl s))) := by
  set w := walk T ρ (.inl s) with hw
  have hj : ∀ t, joined T ρ (w t) (w (t + 1)) = true ∧ w (t + 2) ≠ w t := walk_joined hI hs
  have hr : ∀ t, IsRow (w t) ↔ t % 2 = 0 := walk_isRow hI hs
  obtain ⟨hpq, hcl⟩ := pOf_spec w
  have hpar : pOf w (qOf w) % 2 = qOf w % 2 := by
    have h1 := hr (pOf w (qOf w))
    have h2 := hr (qOf w)
    rw [hcl] at h1
    by_cases h : IsRow (w (qOf w))
    · have := h1.1 h; have := h2.1 h; omega
    · have := mt h1.2 h; have := mt h2.2 h; omega
  refine ⟨?_, hpar, hcl, fun a b ha hb he => walk_inj_lt_q w ha hb he, fun t => (hj t).1, hr,
    fun t => (hj t).2⟩
  by_contra hlt
  have hq : qOf w = pOf w (qOf w) + 2 := by
    have : pOf w (qOf w) + 1 ≠ qOf w := by
      intro h
      have hjj := (hj (pOf w (qOf w))).1
      rw [h, ← hcl] at hjj
      obtain ⟨i, j, hc, -⟩ := joined_iff.1 hjj
      rcases cellOf_eq_some.1 hc with ⟨h1, h2⟩ | ⟨h1, h2⟩ <;> rw [h1] at h2 <;> simp at h2
    omega
  have := (hj (pOf w (qOf w))).2
  rw [← hq] at this
  exact this hcl.symm

section facts

variable {w : ℕ → V m n} {p q : ℕ} (hc : CycleFacts T ρ w p q)
include hc

/-- Each step's cell: the row is the even endpoint, the column the odd one. -/
lemma cellAt_spec (t : ℕ) : ∃ i j, cellAt w t = some (i, j) ∧ IsOpen T ρ i j ∧
    (t % 2 = 0 → w t = .inl i ∧ w (t + 1) = .inr j) ∧
    (t % 2 = 1 → w t = .inr j ∧ w (t + 1) = .inl i) := by
  obtain ⟨i, j, hcell, ho⟩ := joined_iff.1 (hc.joined t)
  rcases cellOf_eq_some.1 hcell with ⟨h1, h2⟩ | ⟨h1, h2⟩
  · refine ⟨i, j, hcell, ho, fun _ => ⟨h1, h2⟩, fun ht => ?_⟩
    have := (hc.isRow t).1 (by rw [h1]; trivial)
    omega
  · refine ⟨i, j, hcell, ho, fun ht => ?_, fun _ => ⟨h1, h2⟩⟩
    have := (hc.isRow t).2 ht
    rw [h1] at this
    exact this.elim

/-- Different steps of the cycle have different cells. -/
lemma cellAt_inj {a b : ℕ} (ha : a ∈ Finset.Ico p q) (hb : b ∈ Finset.Ico p q)
    (he : cellAt w a = cellAt w b) : a = b := by
  rw [Finset.mem_Ico] at ha hb
  have key : ∀ a b, p ≤ a → a < q → p ≤ b → b < q →
      w a = w (b + 1) → w (a + 1) = w b → False := by
    intro a b ha1 ha2 hb1 hb2 h1 h2
    by_cases hbq : b + 1 < q
    · have := hc.inj a (b + 1) ha2 hbq h1
      subst this
      have h3 : w (b + 2) = w b := by simpa [add_assoc] using h2
      exact hc.noBack b h3
    · have hbq' : b + 1 = q := by omega
      rw [hbq', ← hc.closes] at h1
      have hap := hc.inj a p ha2 (by have := hc.lt; omega) h1
      subst hap
      have := hc.inj (a + 1) b (by have := hc.lt; omega) hb2 h2
      have := hc.lt
      omega
  obtain ⟨i, j, hca, -, -, -⟩ := cellAt_spec hc a
  rw [hca] at he
  have hcb := he.symm
  unfold cellAt at hca hcb
  rcases cellOf_eq_some.1 hca with ⟨a1, a2⟩ | ⟨a1, a2⟩ <;>
  rcases cellOf_eq_some.1 hcb with ⟨b1, b2⟩ | ⟨b1, b2⟩
  · exact hc.inj a b ha.2 hb.2 (a1.trans b1.symm)
  · exact (key a b ha.1 ha.2 hb.1 hb.2 (a1.trans b2.symm) (a2.trans b1.symm)).elim
  · exact (key b a hb.1 hb.2 ha.1 ha.2 (b1.trans a2.symm) (b2.trans a1.symm)).elim
  · exact hc.inj a b ha.2 hb.2 (a1.trans b1.symm)

end facts

end MultiPayerFlows
