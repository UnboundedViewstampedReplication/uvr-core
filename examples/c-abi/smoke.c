/*
 * C ABI smoke test: drives three in-process Rust replicas through the
 * ownership-safe C ABI and checks genesis bootstrap, quorum replication and
 * application at every replica. There is no C unit test framework here; the
 * Makefile compiles and runs this file with `make test-c-abi-smoke`.
 */
#include <stdio.h>
#include <string.h>
#include "uvr.h"

static uvr_id id(uint8_t n) {
    uvr_id result = {{0}};
    result.bytes[15] = n;
    return result;
}

static int drive(uvr_replica **nodes, const uvr_member *members, size_t count, uint64_t tick) {
    for (size_t round = 0; round < 16; ++round) {
        int work = 0;
        for (size_t n = 0; n < count; ++n) {
            uvr_effect *effect;
            while ((effect = uvr_replica_next_effect(nodes[n])) != NULL) {
                work = 1;
                if (effect->kind == UVR_SEND) {
                    for (size_t peer = 0; peer < count; ++peer) {
                        if (memcmp(effect->to.bytes, members[peer].node.bytes, 16) == 0) {
                            uvr_input input = {
                                .kind = UVR_PEER, .tick = tick,
                                .from = members[n].node, .payload = effect->message
                            };
                            int result = uvr_replica_step(nodes[peer], &input);
                            if (result != 0) {
                                fprintf(stderr, "peer step failed: %d\n", result);
                                return 1;
                            }
                        }
                    }
                }
                if (effect->kind == UVR_APPLY) {
                    uvr_input input = {
                        .kind = UVR_APPLIED, .tick = tick, .slot = effect->slot
                    };
                    if (uvr_replica_step(nodes[n], &input) != 0) return 1;
                }
                uvr_effect_free(effect);
            }
        }
        if (!work) return 0;
    }
    return 1;
}

int main(void) {
    uvr_member members[3];
    for (uint8_t n = 1; n <= 3; ++n) {
        members[n - 1] = (uvr_member){ id(n), id(n), 1 };
    }
    uvr_replica *nodes[3] = {0};
    char error[256] = {0};
    for (uint8_t n = 1; n <= 3; ++n) {
        nodes[n - 1] = uvr_replica_provision(id(n), members, 3, 25, error, sizeof(error));
        if (nodes[n - 1] == NULL) {
            fprintf(stderr, "provision failed: %s\n", error);
            return 1;
        }
        uvr_input tick = { .kind = UVR_TICK, .tick = 1 };
        if (uvr_replica_step(nodes[n - 1], &tick) != 0) return 1;
    }
    if (drive(nodes, members, 3, 2) || !uvr_replica_is_primary(nodes[0])) {
        fprintf(stderr, "bootstrap did not elect the genesis primary\n");
        return 1;
    }
    for (size_t n = 0; n < 3; ++n) {
        uvr_input tick = { .kind = UVR_TICK, .tick = 2 };
        int result = uvr_replica_step(nodes[n], &tick);
        if (result != 0) fprintf(stderr, "second tick refused on %zu: %d\n", n, result);
    }
    uint8_t operation[] = { 42, 7 };
    uvr_input proposal = {
        .kind = UVR_PROPOSE, .tick = 3,
        .operation_id = { 9, 1 },
        .payload = { operation, sizeof(operation) }
    };
    int proposed = uvr_replica_step(nodes[0], &proposal);
    if (proposed != 0) {
        fprintf(stderr, "proposal failed: %d\n", proposed);
        return 1;
    }
    int applied[3] = {0};
    for (size_t round = 0; round < 16; ++round) {
        for (size_t n = 0; n < 3; ++n) {
            uvr_effect *effect;
            while ((effect = uvr_replica_next_effect(nodes[n])) != NULL) {
                if (effect->kind == UVR_SEND) {
                    for (size_t peer = 0; peer < 3; ++peer) {
                        if (memcmp(effect->to.bytes, members[peer].node.bytes, 16) == 0) {
                            uvr_input input = {
                                .kind = UVR_PEER, .tick = 4,
                                .from = members[n].node, .payload = effect->message
                            };
                            int result = uvr_replica_step(nodes[peer], &input);
                            if (result != 0) {
                                fprintf(stderr, "prepare step failed: %d\n", result);
                                return 1;
                            }
                        }
                    }
                }
                if (effect->kind == UVR_APPLY) {
                    if (effect->operation_id.msb != 9 || effect->operation_id.lsb != 1) return 1;
                    if (effect->payload.len != sizeof(operation) || memcmp(effect->payload.data, operation, sizeof(operation))) return 1;
                    applied[n] = 1;
                }
                uvr_effect_free(effect);
            }
        }
    }
    for (size_t n = 0; n < 3; ++n) uvr_replica_free(nodes[n]);
    if (!applied[0] || !applied[1] || !applied[2]) {
        fprintf(stderr, "expected the operation at all three replicas, got %d, %d, %d\n", applied[0], applied[1], applied[2]);
        return 1;
    }
    puts("C99 drove three Rust replicas: bootstrap, quorum replication and apply passed");
    return 0;
}
