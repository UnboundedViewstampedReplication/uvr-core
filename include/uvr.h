/*
 * C header for the Rust C ABI of the uvr-core sans-I/O replication core.
 * It exposes the core for embedding UVR into other languages and runtimes
 * (`docs/uvr-durability-model.md` §12; `docs/uvr-io-obligations.md`, the
 * termination chapter). See `src/lib.rs` and the main Rust library code under
 * `src/`.
 */
#ifndef UVR_H
#define UVR_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/*
 * One 128-bit identity, represented in network byte order
 * (`docs/uvr-io-obligations.md`, the boot-gate chapter §5;
 * `docs/architecture.md` W4).
 */
typedef struct { uint8_t bytes[16]; } uvr_id;
typedef struct { uint64_t msb, lsb; } uvr_operation_id;
typedef struct { uvr_id system, node; uint32_t weight; } uvr_member;
typedef struct { uint8_t *data; size_t len; } uvr_bytes;

typedef enum {
    UVR_TICK = 0,
    UVR_PROPOSE = 1,
    UVR_PEER = 2,
    UVR_APPLIED = 3,
    UVR_FORCE_VIEW = 4,
    UVR_CHECKPOINTED = 5,
    UVR_REINCARNATE = 6,
    UVR_RECONFIGURE = 7
} uvr_input_kind;

typedef enum {
    UVR_SEND = 0,
    UVR_APPLY = 1
} uvr_effect_kind;

typedef struct {
    uvr_input_kind kind;
    uint64_t tick;
    uvr_id from;
    uvr_operation_id operation_id;
    uvr_bytes payload;
    uint64_t slot;
    uint64_t ballot;
} uvr_input;

typedef struct {
    uvr_effect_kind kind;
    uvr_id to;
    uvr_bytes message;
    uint64_t slot;
    uvr_operation_id operation_id;
    uvr_bytes payload;
} uvr_effect;

/*
 * A replica is opaque and single-threaded: the host serialises every call
 * (`docs/uvr-durability-model.md` §12).
 */
typedef struct uvr_replica uvr_replica;

uvr_replica *uvr_replica_provision(
    uvr_id own, const uvr_member *members, size_t member_count,
    uint64_t primary_timeout, char *error, size_t error_size);
void uvr_replica_free(uvr_replica *replica);

/* Input and output slices are borrowed only for the duration of the call
 * (`docs/uvr-durability-model.md` §12). uvr_replica_next_effect returns a
 * newly allocated effect or NULL when the queue is empty. uvr_effect_free
 * releases that effect and all its bytes. */
int uvr_replica_step(uvr_replica *replica, const uvr_input *input);
uvr_effect *uvr_replica_next_effect(uvr_replica *replica);
void uvr_effect_free(uvr_effect *effect);

int uvr_replica_is_primary(const uvr_replica *replica);
uint64_t uvr_replica_ballot(const uvr_replica *replica);
uvr_id uvr_replica_primary(const uvr_replica *replica);
uint32_t uvr_replica_status(const uvr_replica *replica);
uvr_id uvr_replica_own(const uvr_replica *replica);

/* The snapshot has the same C layout as Rust's public ProgressSnapshot
 * (`docs/uvr-durability-model.md` §5). */
typedef struct {
    uint32_t era, view, retained_era, retained_view, status;
    _Bool faulted;
    uint64_t accepted, committed, applied, checkpoint, revision;
} uvr_progress;
uvr_progress uvr_replica_progress(const uvr_replica *replica);

/* Observation is for host persistence and diagnostics, not the peer codec
 * (`docs/uvr-durability-model.md` §7; `docs/architecture.md` W3). */
char *uvr_replica_config_json(const uvr_replica *replica);
void uvr_string_free(char *text);
uvr_bytes *uvr_replica_journal(const uvr_replica *replica);
void uvr_journal_free(uvr_bytes *bytes);

/* The solver: the Planner and the Reducer (`docs/solver-c-abi.md`).
 *
 * Each call is pure: bytes in, bytes out, nothing retained and nothing to
 * free. The caller owns both buffers. Every value is encoded by the wire
 * codec; the layouts are in `docs/solver-c-abi.md`. On a status other than
 * UVR_SOLVE_OK, *out_len is 0; on UVR_SOLVE_TOO_SMALL it is the size needed.
 */
enum {
    UVR_SOLVE_OK = 0,
    UVR_SOLVE_NO_PLAN = 1,
    UVR_SOLVE_MALFORMED = 2,
    UVR_SOLVE_REFUSED = 3,
    UVR_SOLVE_TOO_SMALL = 4,
    UVR_SOLVE_PANICKED = 5
};

/* The Planner: the legal path from one configuration to another. */
int32_t uvr_solve(const uint8_t *req, size_t req_len,
                  uint8_t *out, size_t out_cap, size_t *out_len);

/* The Reducer: the fold of a path into slots from a starting ballot. */
int32_t uvr_fold(const uint8_t *req, size_t req_len,
                 uint8_t *out, size_t out_cap, size_t *out_len);

#ifdef __cplusplus
}
#endif
#endif
