/*
 * spike_boundary.c — the skeleton of the value-boundary experiment: the
 * shape of the functions a future C main or Lean extern binding would
 * call, with the runtime half withheld. Each entry returns its honest
 * status and touches no memory it does not own.
 */
#include "spike_boundary.h"

spike_status spike_fib_u64(uint64_t n, uint64_t *out) {
    (void)n;
    if (out != NULL) {
        *out = 0;
    }
    return SPIKE_ERR_UNIMPLEMENTED;
}

spike_status spike_fib_u64_bulk(uint64_t *buf, size_t n) {
    (void)buf;
    (void)n;
    return SPIKE_ERR_UNIMPLEMENTED;
}
