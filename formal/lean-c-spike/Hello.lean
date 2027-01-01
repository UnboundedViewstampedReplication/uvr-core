/-
The codegen experiment: a Fibonacci definition, a kernel-checked proof, and
the entry point that prints the computed value from the generated native
binary. Plain Lean, no Mathlib.
-/

/-- Fibonacci on `Nat`, structural recursion. -/
def fib : Nat → Nat
  | 0 => 0
  | 1 => 1
  | n + 2 => fib (n + 1) + fib n

/-- The kernel checks the value at build time; the binary prints the same. -/
theorem fib_ten : fib 10 = 55 := rfl

def main : IO Unit :=
  IO.println s!"fib 10 = {fib 10}"
