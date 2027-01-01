/*
 * spike_boundary.h — the proposed C surface of the value-boundary
 * experiment.
 *
 * Values enter as machine scalars and C-owned buffers; results leave
 * through out-parameters with an explicit status. Nothing here allocates
 * or frees Lean objects: the runtime half of the boundary (a C main
 * driving the generated module initialiser, or Lean `@[extern]` bindings
 * over these signatures) is the next experiment and is deliberately not
 * built in this module.
 */
#ifndef SPIKE_BOUNDARY_H
#define SPIKE_BOUNDARY_H

#include <stddef.h>
#include <stdint.h>

typedef enum spike_status {
    SPIKE_OK = 0,
    SPIKE_ERR_RANGE = 1,
    SPIKE_ERR_UNIMPLEMENTED = 2
} spike_status;

/*
 * Compute fib(n) across the boundary. The caller owns *out; the callee
 * writes at most one uint64_t. Inputs past the u64 horizon are refused
 * with SPIKE_ERR_RANGE.
 */
spike_status spike_fib_u64(uint64_t n, uint64_t *out);

/*
 * fib over an array of inputs, written back in place. The caller owns buf
 * and n; the callee neither allocates nor frees.
 */
spike_status spike_fib_u64_bulk(uint64_t *buf, size_t n);

#endif /* SPIKE_BOUNDARY_H */
