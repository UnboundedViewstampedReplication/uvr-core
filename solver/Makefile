# OpenJML driver for the JML hello world: type-check, prove, run, compile.
#
# Tool locations come from the environment — OPENJML_HOME first (the name
# used in OpenJML's own build notes), then JML_HOME, then the default install
# root. Solvers are discovered from the install root's Solvers-* directory,
# never from PATH, and every tool invocation runs bare of Homebrew's
# environment so a Homebrew solver cannot leak into solver discovery.

JML_HOME ?= /Users/Shared/openjml
OPENJML_HOME ?= $(JML_HOME)

OPENJML := $(OPENJML_HOME)/openjml
OPENJML_JAVA := $(OPENJML_HOME)/openjml-java
SOLVERS_DIR := $(firstword $(wildcard $(OPENJML_HOME)/Solvers-*))

# The proved source set, pinned: the records move only when the proved set
# moves, never because a scratch file appeared beside it.
SRCS := Hello.java
SOLVER_SRCS := UvrSolver.java
PLANNER_SRCS := UvrSolver.java UvrPlanner.java
MAIN := $(basename $(firstword $(SRCS)))
RUNS := runs

TIME := /usr/bin/time -p
BARE := env -u HOMEBREW_PREFIX -u PKG_CONFIG_PATH

CMD_CHECK := $(TIME) $(BARE) $(OPENJML) --check $(SRCS)
CMD_ESC := $(TIME) $(BARE) $(OPENJML) --esc --prover=z3 $(SRCS)
CMD_ESC_CVC5 := $(TIME) $(BARE) $(OPENJML) --esc --prover=cvc5 $(SRCS)
CMD_RAC := $(TIME) $(BARE) $(OPENJML) --rac $(SRCS) && $(TIME) $(BARE) $(OPENJML_JAVA) -cp . $(MAIN)
CMD_COMPILE := $(TIME) $(BARE) $(OPENJML) $(SRCS)
CMD_SOLVER_CHECK := $(TIME) $(BARE) $(OPENJML) --check $(SOLVER_SRCS)
CMD_SOLVER_ESC := $(TIME) $(BARE) $(OPENJML) --esc --prover=z3 $(SOLVER_SRCS)
CMD_PLANNER_CHECK := $(TIME) $(BARE) $(OPENJML) --check $(PLANNER_SRCS)
CMD_PLANNER_ESC := $(TIME) $(BARE) $(OPENJML) --esc --prover=z3 $(PLANNER_SRCS)
JAVAC ?= javac
JAVA_RUN ?= java
CMD_TEST := $(TIME) $(BARE) $(JAVAC) $(SOLVER_SRCS) UvrSolverTest.java && $(TIME) $(BARE) $(JAVA_RUN) -ea -cp . UvrSolverTest
CMD_PLANNER_TEST := $(TIME) $(BARE) $(JAVAC) $(PLANNER_SRCS) UvrPlannerTest.java && $(TIME) $(BARE) $(JAVA_RUN) -ea -cp . UvrPlannerTest
CMD_BOUNDS_BUG := $(TIME) $(BARE) $(OPENJML) --esc --counterexample BoundsBug.java

OVERLAP_SRCS := UvrOverlap.java
OVERLAP_TEST_SRCS := UvrOverlap.java UvrOverlapTest.java
CMD_OVERLAP_CHECK := $(TIME) $(BARE) $(OPENJML) --check $(OVERLAP_TEST_SRCS)
CMD_OVERLAP_ESC := $(TIME) $(BARE) $(OPENJML) --esc --prover=z3 $(OVERLAP_SRCS)
CMD_OVERLAP_ESC_CVC5 := $(TIME) $(BARE) $(OPENJML) --esc --prover=cvc5 $(OVERLAP_SRCS)
CMD_OVERLAP_RAC := $(TIME) $(BARE) $(OPENJML) --rac $(OVERLAP_TEST_SRCS) && $(TIME) $(BARE) $(OPENJML_JAVA) -ea -cp . UvrOverlapTest
CMD_OVERLAP_TEST := $(TIME) $(BARE) $(JAVAC) $(OVERLAP_TEST_SRCS) && $(TIME) $(BARE) $(JAVA_RUN) -ea -cp . UvrOverlapTest
CMD_OVERLAP_EXHAUSTIVE := $(TIME) $(BARE) $(JAVAC) $(OVERLAP_SRCS) UvrOverlapExhaustiveTest.java && $(TIME) $(BARE) $(JAVA_RUN) -ea -cp . UvrOverlapExhaustiveTest
CMD_OVERLAP_MUTATION := $(BARE) bash overlap-mutation-all.sh

# Run a command, tee everything to its record under runs/, and fail with the
# command's own exit status. $(1) target name, $(2) record, $(3) command.
record = @mkdir -p $(RUNS); set -o pipefail; \
	{ echo '$$ make $(1)'; echo '$$ $(3)'; $(3); s=$$?; echo "exit=$$s"; exit $$s; } 2>&1 | tee $(2)

all: check esc solver-check solver-esc

guard:
	@test -x $(OPENJML) || { echo "guard: no $(OPENJML); set OPENJML_HOME (or JML_HOME) to the unzipped OpenJML release" >&2; exit 2; }
	@test -x $(OPENJML_JAVA) || { echo "guard: no $(OPENJML_JAVA)" >&2; exit 2; }
	@test -d $(SOLVERS_DIR) || { echo "guard: no Solvers-* directory under $(OPENJML_HOME)" >&2; exit 2; }
	@echo "install root: $(OPENJML_HOME)"
	@echo "solvers: $(SOLVERS_DIR)"

check: guard
	$(call record,check,runs/check.log,$(CMD_CHECK))

esc: guard
	$(call record,esc,runs/esc-green.log,$(CMD_ESC))

esc-cvc5: guard
	$(call record,esc-cvc5,runs/esc-green-cvc5.log,$(CMD_ESC_CVC5))

rac: guard
	$(call record,rac,runs/rac.log,$(CMD_RAC))

compile: guard
	$(call record,compile,runs/compile.log,$(CMD_COMPILE))

solver-check: guard
	$(call record,solver-check,runs/solver-check.log,$(CMD_SOLVER_CHECK))

solver-esc: guard
	$(call record,solver-esc,runs/solver-esc-green.log,$(CMD_SOLVER_ESC))

test: guard
	$(call record,test,runs/test.log,$(CMD_TEST))

planner-check: guard
	$(call record,planner-check,runs/planner-check.log,$(CMD_PLANNER_CHECK))

planner-esc: guard
	$(call record,planner-esc,runs/planner-esc-green.log,$(CMD_PLANNER_ESC))

planner-test: guard
	$(call record,planner-test,runs/planner-test.log,$(CMD_PLANNER_TEST))

bounds-bug: guard
	$(call record,bounds-bug,runs/esc-bounds-bug.log,$(CMD_BOUNDS_BUG))

overlap-check: guard
	$(call record,overlap-check,runs/overlap-check.log,$(CMD_OVERLAP_CHECK))

overlap-esc: guard
	$(call record,overlap-esc,runs/overlap-esc-green.log,$(CMD_OVERLAP_ESC))

overlap-esc-cvc5: guard
	$(call record,overlap-esc-cvc5,runs/overlap-esc-cvc5.log,$(CMD_OVERLAP_ESC_CVC5))

overlap-rac: guard
	$(call record,overlap-rac,runs/overlap-rac.log,$(CMD_OVERLAP_RAC))

overlap-test: guard
	$(call record,overlap-test,runs/overlap-test.log,$(CMD_OVERLAP_TEST))

overlap-exhaustive: guard
	$(call record,overlap-exhaustive,runs/overlap-exhaustive.log,$(CMD_OVERLAP_EXHAUSTIVE))

overlap-mutation: guard
	$(call record,overlap-mutation,runs/overlap-mutation.log,$(CMD_OVERLAP_MUTATION))

clean:
	rm -f -- $(MAIN).class $(MAIN)\$$*.class

.PHONY: all guard check esc esc-cvc5 rac compile solver-check solver-esc test planner-check planner-esc planner-test bounds-bug overlap-check overlap-esc overlap-esc-cvc5 overlap-rac overlap-test overlap-exhaustive overlap-mutation clean
