import MultiPayerFlows.Defs

/-! Reads lines `d1,d2,…;c1,c2,…` and prints `allocate`'s rows as `x11,x12,…|x21,…`, to check
`reference.ts` against the Lean definitions (see README). -/

open MultiPayerFlows

def parseNats (s : String) : List ℕ :=
  (s.splitOn ",").filterMap (fun x => (String.ofList (x.toList.filter Char.isDigit)).toNat?)

/-- `ρ`, stored: evaluating it no longer re-runs the earlier rounds. -/
def store (ρ : Mat m n) : Array (Array ℤ) := Array.ofFn fun i => Array.ofFn (ρ i)

def load (a : Array (Array ℤ)) : Mat m n := fun i j => (a.getD i.val #[]).getD j.val 0

/-- `allocate`, with the matrix stored between rounds (`load (store ρ) = ρ`). -/
def allocateStored (d : Fin m → ℕ) (c : Fin n → ℕ) (i : Fin m) (j : Fin n) : ℕ :=
  let res : Mat m n :=
    load ((List.range (m * n)).foldl
      (fun a _ => store (round (total d : ℤ) (load (m := m) (n := n) a)))
      (store (residual0 d c)))
  d i * c j / total d + if res i j = (total d : ℤ) then 1 else 0

def run (line : String) : String :=
  match line.splitOn ";" with
  | [ds, cs] =>
    let d := parseNats ds
    let c := parseNats cs
    let x := allocateStored (m := d.length) (n := c.length) (fun i => d.get i) (fun j => c.get j)
    "|".intercalate ((List.finRange d.length).map fun i =>
      ",".intercalate ((List.finRange c.length).map fun j => toString (x i j)))
  | _ => "?"

partial def loop (stdin : IO.FS.Stream) (stdout : IO.FS.Stream) : IO Unit := do
  let line ← stdin.getLine
  if line.isEmpty then return
  let line := String.ofList (line.toList.filter (fun ch => ch != '\n' && ch != '\r'))
  if !line.isEmpty then stdout.putStrLn (run line)
  loop stdin stdout

def main : IO Unit := do
  loop (← IO.getStdin) (← IO.getStdout)
