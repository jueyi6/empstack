-- The theorems whose extracted facts the JSON files beside this one hold.

theorem addZero (n : Nat) : 0 + n = n := by
  induction n with
  | zero => rfl
  | succ n ih =>
    rw [Nat.add_succ]
    rw [ih]

theorem Clean (a b : Nat) (h : a = b) : 0 + a = b ∧ b = 0 + a := by
  constructor
  · rw [addZero]
    exact h
  · rw [addZero, h]

theorem Inline (n : Nat) : 0 + n = n ∧ n = n := by
  have zero : 0 + n = n := by exact addZero n
  constructor
  · exact zero
  · rfl

theorem gap (n : Nat) : n < n + 1 := by
  sorry

theorem WithSorry (n : Nat) : n < n + 1 ∧ 0 + n = n := by
  constructor
  · exact gap n
  · exact addZero n

theorem TwoGaps (p : Prop) : p ∧ p := by
  constructor
  · sorry
  · sorry

theorem NativeDecide : 12345 * 6789 = 83810205 := by
  native_decide

axiom oracle : ∀ n : Nat, n * 0 = 0

theorem CustomAxiom (n : Nat) : n * 0 = 0 := by
  exact oracle n

theorem OpenGoal (p q : Prop) (hp : p) : p ∧ (p ∨ q) := by
  constructor
  · exact hp
  · apply Or.inl
