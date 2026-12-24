# Rattle comparison on AArch64

`run.sh` builds the committed Rust and Rattle cores on the Lima VM named
`rattle` and runs `test_comparison.py` against both public C ABIs. It is an
additional development lane; it does not run on macOS or alter the Rust test
suites.

The scenarios cover acceptance guards and identical retransmission,
primary attribution, choice-bound commitment, committed-and-applied entry
finality, duplicate acknowledgement weight, configuration distinctness,
transfer suffix shape and contiguous-prefix commitment. Rust's two genesis slots are removed from the
reported frontier before comparison with Rattle's initially empty journal.
The Rattle observation exports report the actual frontiers and held entry;
the Python driver keeps no shadow protocol state.

Run from the repository root:

```sh
rattle/comparison-arm64/run.sh
```
