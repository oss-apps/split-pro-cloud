import MultiPayerFlows

/-! `lake env lean Axioms.lean` lists what each main theorem rests on: only Lean's standard axioms
(`propext`, `Classical.choice`, `Quot.sound`), no `sorry`. -/

open MultiPayerFlows

#print axioms allocate_row_sum
#print axioms allocate_col_sum
#print axioms allocate_near
#print axioms flows_ne_zero
#print axioms flows_paid
#print axioms flows_received
#print axioms flows_near
#print axioms flows_one_creditor
#print axioms flows_one_debtor
