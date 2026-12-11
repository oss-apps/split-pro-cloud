import MultiPayerFlows.Allocate

/-! # From an expense's nets to who pays whom

An expense gives each person `p ∈ S` a net `net p` (what they paid minus their share), and the
nets add up to `0`. People who owe (`net < 0`) are the debtors, by user id; people owed
(`net > 0`) the creditors, by user id. `flows S net a b` is what `a` pays `b`.

The input is a set and a function, so the result can't depend on any order of the input, and
ties are always broken by user id (the sort).
-/

namespace MultiPayerFlows

/-- The people who owe, by user id. -/
def debtors (S : Finset ℕ) (net : ℕ → ℤ) : List ℕ := (S.filter (net · < 0)).sort (· ≤ ·)

/-- The people owed, by user id. -/
def creditors (S : Finset ℕ) (net : ℕ → ℤ) : List ℕ := (S.filter (0 < net ·)).sort (· ≤ ·)

/-- What each debtor owes. -/
def debts (S : Finset ℕ) (net : ℕ → ℤ) : Fin (debtors S net).length → ℕ :=
  fun i => (-net ((debtors S net).get i)).toNat

/-- What each creditor is owed. -/
def credits (S : Finset ℕ) (net : ℕ → ℤ) : Fin (creditors S net).length → ℕ :=
  fun j => (net ((creditors S net).get j)).toNat

/-- What person `a` pays person `b` because of the expense. -/
def flows (S : Finset ℕ) (net : ℕ → ℤ) (a b : ℕ) : ℕ :=
  if ha : a ∈ debtors S net then
    if hb : b ∈ creditors S net then
      allocate (debts S net) (credits S net) ⟨(debtors S net).idxOf a, List.idxOf_lt_length_iff.2 ha⟩
        ⟨(creditors S net).idxOf b, List.idxOf_lt_length_iff.2 hb⟩
    else 0
  else 0

variable {S : Finset ℕ} {net : ℕ → ℤ}

lemma mem_debtors {a : ℕ} : a ∈ debtors S net ↔ a ∈ S ∧ net a < 0 := by
  simp [debtors, Finset.mem_sort]

lemma mem_creditors {a : ℕ} : a ∈ creditors S net ↔ a ∈ S ∧ 0 < net a := by
  simp [creditors, Finset.mem_sort]

/-- A sum over a sorted finset's positions is the sum over the finset. -/
lemma sum_sort (F : Finset ℕ) (h : ℕ → ℕ) :
    ∑ i : Fin (F.sort (· ≤ ·)).length, h ((F.sort (· ≤ ·)).get i) = ∑ p ∈ F, h p := by
  have := Fin.sum_univ_fun_getElem (F.sort (· ≤ ·)) h
  simp only [List.get_eq_getElem]
  rw [this, ← List.sum_toFinset h (Finset.sort_nodup F _), Finset.sort_toFinset]

/-- Only people who owe pay, only people owed receive. -/
theorem flows_ne_zero {a b : ℕ} (h : flows S net a b ≠ 0) :
    a ∈ S ∧ net a < 0 ∧ b ∈ S ∧ 0 < net b := by
  unfold flows at h
  split_ifs at h with ha hb
  · exact ⟨(mem_debtors.1 ha).1, (mem_debtors.1 ha).2, (mem_creditors.1 hb).1,
      (mem_creditors.1 hb).2⟩
  · exact absurd rfl h
  · exact absurd rfl h

/-- What the people owed are owed in all, `C`: also what the people who owe owe in all. -/
def owedTotal (S : Finset ℕ) (net : ℕ → ℤ) : ℕ := ∑ p ∈ S.filter (0 < net ·), (net p).toNat

lemma total_debts (hz : ∑ p ∈ S, net p = 0) : total (debts S net) = owedTotal S net := by
  unfold total debts owedTotal debtors
  rw [sum_sort (S.filter (net · < 0)) (fun p => (-net p).toNat)]
  apply Nat.cast_injective (R := ℤ)
  push_cast
  rw [Finset.sum_congr rfl (fun p hp => Int.toNat_of_nonneg (by
        have := (Finset.mem_filter.1 hp).2; omega)),
      Finset.sum_congr rfl (fun p hp => Int.toNat_of_nonneg (by
        have := (Finset.mem_filter.1 hp).2; omega))]
  have h1 := Finset.sum_filter_add_sum_filter_not S (0 < net ·) net
  have h2 : ∑ p ∈ S.filter (fun p => ¬ 0 < net p), net p = ∑ p ∈ S.filter (net · < 0), net p := by
    rw [Finset.sum_filter, Finset.sum_filter]
    apply Finset.sum_congr rfl
    intro p _
    by_cases h0 : net p = 0
    · simp [h0]
    · by_cases hp : 0 < net p
      · simp [hp, show ¬ net p < 0 by omega]
      · simp [hp, show net p < 0 by omega]
  rw [Finset.sum_neg_distrib]
  linarith

lemma sum_credits : ∑ j, credits S net j = owedTotal S net := by
  unfold credits owedTotal creditors
  exact sum_sort _ (fun p => (net p).toNat)

lemma idx_debtor {a : ℕ} (ha : a ∈ debtors S net) :
    (debtors S net).get ⟨(debtors S net).idxOf a, List.idxOf_lt_length_iff.2 ha⟩ = a :=
  List.idxOf_get _

lemma idx_creditor {b : ℕ} (hb : b ∈ creditors S net) :
    (creditors S net).get ⟨(creditors S net).idxOf b, List.idxOf_lt_length_iff.2 hb⟩ = b :=
  List.idxOf_get _

lemma flows_get (i : Fin (debtors S net).length) (j : Fin (creditors S net).length) :
    flows S net ((debtors S net).get i) ((creditors S net).get j) =
      allocate (debts S net) (credits S net) i j := by
  unfold flows
  have hi := List.get_mem (debtors S net) i
  have hj := List.get_mem (creditors S net) j
  have e1 : (⟨(debtors S net).idxOf ((debtors S net).get i), List.idxOf_lt_length_iff.2 hi⟩ :
      Fin (debtors S net).length) = i :=
    Fin.ext (List.get_idxOf (l := debtors S net) (Finset.sort_nodup _ _) i)
  have e2 : (⟨(creditors S net).idxOf ((creditors S net).get j), List.idxOf_lt_length_iff.2 hj⟩ :
      Fin (creditors S net).length) = j :=
    Fin.ext (List.get_idxOf (l := creditors S net) (Finset.sort_nodup _ _) j)
  simp only [hi, hj, ↓reduceDIte, e1, e2]

lemma owedTotal_pos {a : ℕ} (ha : a ∈ S) (hneg : net a < 0) :
    0 < total (debts S net) := by
  unfold total debts debtors
  rw [sum_sort (S.filter (net · < 0)) (fun p => (-net p).toNat)]
  have hmem : a ∈ S.filter (net · < 0) := Finset.mem_filter.2 ⟨ha, hneg⟩
  have := Finset.single_le_sum (f := fun p => (-net p).toNat) (fun _ _ => Nat.zero_le _) hmem
  have : 0 < (-net a).toNat := by omega
  omega

/-- Everyone who owes pays exactly what they owe. -/
theorem flows_paid {a : ℕ} (hz : ∑ p ∈ S, net p = 0) (ha : a ∈ S) (hneg : net a < 0) :
    ∑ b ∈ S, flows S net a b = (-net a).toNat := by
  have had : a ∈ debtors S net := mem_debtors.2 ⟨ha, hneg⟩
  set i : Fin (debtors S net).length := ⟨(debtors S net).idxOf a, List.idxOf_lt_length_iff.2 had⟩
  have hget : (debtors S net).get i = a := idx_debtor had
  have hT := owedTotal_pos ha hneg
  have hc : ∑ j, credits S net j = total (debts S net) := by
    rw [sum_credits, total_debts hz]
  have hrow := allocate_row_sum hT hc i
  have hget' : (debtors S net)[i.1] = a := by simpa using hget
  rw [show debts S net i = (-net a).toNat by simp [debts, hget']] at hrow
  rw [← hrow, ← Finset.sum_subset (Finset.filter_subset (0 < net ·) S)]
  · rw [← sum_sort (S.filter (0 < net ·)) (fun b => flows S net a b)]
    apply Finset.sum_congr rfl
    intro j _
    rw [← hget]
    exact flows_get i j
  · intro b _ hb
    by_contra hne
    obtain ⟨-, -, hbS, hbpos⟩ := flows_ne_zero hne
    exact hb (Finset.mem_filter.2 ⟨hbS, hbpos⟩)

/-- Everyone owed receives exactly what they are owed. -/
theorem flows_received {b : ℕ} (hz : ∑ p ∈ S, net p = 0) (hb : b ∈ S) (hpos : 0 < net b) :
    ∑ a ∈ S, flows S net a b = (net b).toNat := by
  have hbc : b ∈ creditors S net := mem_creditors.2 ⟨hb, hpos⟩
  set j : Fin (creditors S net).length :=
    ⟨(creditors S net).idxOf b, List.idxOf_lt_length_iff.2 hbc⟩
  have hget : (creditors S net).get j = b := idx_creditor hbc
  -- someone owes, since the nets add up to 0 and b is owed
  have hdeb : ∃ a ∈ S, net a < 0 := by
    by_contra hno
    push Not at hno
    have : 0 < ∑ p ∈ S, net p := by
      apply Finset.sum_pos' (fun p hp => hno p hp) ⟨b, hb, hpos⟩
    omega
  obtain ⟨a0, ha0, ha0neg⟩ := hdeb
  have hT := owedTotal_pos ha0 ha0neg
  have hc : ∑ j, credits S net j = total (debts S net) := by
    rw [sum_credits, total_debts hz]
  have hcol := allocate_col_sum hT hc j
  have hget' : (creditors S net)[j.1] = b := by simpa using hget
  rw [show credits S net j = (net b).toNat by simp [credits, hget']] at hcol
  rw [← hcol, ← Finset.sum_subset (Finset.filter_subset (net · < 0) S)]
  · rw [← sum_sort (S.filter (net · < 0)) (fun a => flows S net a b)]
    apply Finset.sum_congr rfl
    intro i _
    rw [← hget]
    exact flows_get i j
  · intro a _ ha
    by_contra hne
    obtain ⟨haS, haneg, -, -⟩ := flows_ne_zero hne
    exact ha (Finset.mem_filter.2 ⟨haS, haneg⟩)

/-- Each amount is the exact share `(-net a) * net b / C` rounded down, or one cent more when that
share isn't a whole number of cents (`C`: what the people owed are owed in all). -/
theorem flows_near {a b : ℕ} (hz : ∑ p ∈ S, net p = 0) (ha : a ∈ S) (hneg : net a < 0)
    (hb : b ∈ S) (hpos : 0 < net b) :
    flows S net a b = (-net a).toNat * (net b).toNat / owedTotal S net ∨
      (flows S net a b = (-net a).toNat * (net b).toNat / owedTotal S net + 1 ∧
        (-net a).toNat * (net b).toNat % owedTotal S net ≠ 0) := by
  have had : a ∈ debtors S net := mem_debtors.2 ⟨ha, hneg⟩
  have hbc : b ∈ creditors S net := mem_creditors.2 ⟨hb, hpos⟩
  have hT := owedTotal_pos ha hneg
  have hc : ∑ j, credits S net j = total (debts S net) := by
    rw [sum_credits, total_debts hz]
  have := allocate_near hT hc ⟨_, List.idxOf_lt_length_iff.2 had⟩
    ⟨_, List.idxOf_lt_length_iff.2 hbc⟩
  rw [← flows_get, idx_debtor had, idx_creditor hbc] at this
  simpa [debts, credits, idx_debtor had, idx_creditor hbc, total_debts hz] using this

/-- One person owed everything (a one-payer expense): everyone who owes pays them exactly what
they owe, as SplitPro's one-payer rule has it. -/
theorem flows_one_creditor {P a : ℕ} (hz : ∑ p ∈ S, net p = 0)
    (hP : S.filter (0 < net ·) = {P}) (ha : a ∈ S) (hneg : net a < 0) :
    flows S net a P = (-net a).toNat := by
  have hPS : P ∈ S ∧ 0 < net P := Finset.mem_filter.1 (hP ▸ Finset.mem_singleton_self P)
  rw [← flows_paid hz ha hneg, Finset.sum_eq_single P]
  · intro b hb hbP
    by_contra hne
    obtain ⟨-, -, hbS, hbpos⟩ := flows_ne_zero hne
    have : b ∈ S.filter (0 < net ·) := Finset.mem_filter.2 ⟨hbS, hbpos⟩
    rw [hP] at this
    exact hbP (Finset.mem_singleton.1 this)
  · intro h; exact absurd hPS.1 h

/-- One person owing everything (a one-payer refund): they pay everyone owed exactly what they
are owed. -/
theorem flows_one_debtor {P b : ℕ} (hz : ∑ p ∈ S, net p = 0)
    (hP : S.filter (net · < 0) = {P}) (hb : b ∈ S) (hpos : 0 < net b) :
    flows S net P b = (net b).toNat := by
  have hPS : P ∈ S ∧ net P < 0 := Finset.mem_filter.1 (hP ▸ Finset.mem_singleton_self P)
  rw [← flows_received hz hb hpos, Finset.sum_eq_single P]
  · intro a ha haP
    by_contra hne
    obtain ⟨haS, haneg, -, -⟩ := flows_ne_zero hne
    have : a ∈ S.filter (net · < 0) := Finset.mem_filter.2 ⟨haS, haneg⟩
    rw [hP] at this
    exact haP (Finset.mem_singleton.1 this)
  · intro h; exact absurd hPS.1 h

end MultiPayerFlows
