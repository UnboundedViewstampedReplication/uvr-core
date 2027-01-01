/*
 * C header for the Rust C ABI of the uvr-core sans-I/O replication core.
 * It exposes the core for embedding UVR into other languages and runtimes
 * (`docs/uvr-durability-model.md` §12; `docs/uvr-io-obligations.md`, the
 * termination chapter). See `src/lib.rs` and the main Rust library code under
 * `src/`.
 *
 * Who does what (`docs/architecture.md` Q3):
 *   - The caller is the host. It states an intent (a target configuration, or
 *     a change of leader), resolves identities, and owns persistence, the
 *     clock and the transport. It never asks for a view, a ballot or a
 *     nomination.
 *   - uvr_solve (the Planner) computes the path to the intent and places the
 *     nomination that keeps the serving leader at each boundary of the path.
 *     uvr_fold (the Reducer) reports the slot, era and view each step
 *     establishes and advances nothing.
 *   - uvr_replica_* is the replica core. It commits what the plan carries and
 *     selects no view, no primary and no transition ballot.
 *   - uvr_overlap_* is the runtime-overlap kernel. It admits, refuses, casts,
 *     aborts and certifies, and refuses a boundary whose target view does not
 *     select its leader over the positive-weight voters.
 * The leader of a view is voters[view mod |voters|] over the positive-weight
 * members in configuration order. No function behind this header selects a
 * primary.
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
    /* `from` is the durable system identifier; `payload` is the superseded
     * identity as sixteen big-endian bytes, or empty when it is unknown. */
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
 * Host memory and layout.
 *
 * The seam's allocator and its free define one buffer convention: a buffer
 * is `len` bytes of alignment 1, and it is freed with the length it was
 * allocated with. A buffer `uvr_alloc` produced is released with
 * `uvr_free`; a buffer a seam returned (the `uvr_bytes` inside an effect, a
 * journal, an observation string) is released with that seam's own free
 * function (`uvr_effect_free`, `uvr_journal_free`, `uvr_string_free`). The
 * two never mix.
 *
 * `uvr_abi_layout` writes the ABI layout record into `out`: exactly
 * UVR_ABI_LAYOUT_WORDS u32 words, in this order:
 *
 *   0  version (1)
 *   1  sizeof uvr_id
 *   2  sizeof uvr_operation_id
 *   3  sizeof uvr_bytes
 *   4  offsetof uvr_bytes.data
 *   5  offsetof uvr_bytes.len
 *   6  sizeof uvr_member
 *   7  offsetof uvr_member.system
 *   8  offsetof uvr_member.node
 *   9  offsetof uvr_member.weight
 *  10  sizeof uvr_input
 *  11  offsetof uvr_input.kind
 *  12  offsetof uvr_input.tick
 *  13  offsetof uvr_input.from
 *  14  offsetof uvr_input.operation_id
 *  15  offsetof uvr_input.payload
 *  16  offsetof uvr_input.slot
 *  17  offsetof uvr_input.ballot
 *  18  sizeof uvr_effect
 *  19  offsetof uvr_effect.kind
 *  20  offsetof uvr_effect.to
 *  21  offsetof uvr_effect.message
 *  22  offsetof uvr_effect.slot
 *  23  offsetof uvr_effect.operation_id
 *  24  offsetof uvr_effect.payload
 *
 * The law: a host marshalling these structs checks the record against its
 * own constants and refuses to run on a mismatch. When `count` is below
 * UVR_ABI_LAYOUT_WORDS nothing is written and the return value is the count
 * needed (the TOO_SMALL convention of `docs/solver-c-abi.md`). A null `out`
 * writes nothing. The record is
 * computed from the compiler's own sizeof/offsetof (`src/wasm-seam.rs`), so
 * it is the single source of truth for the ABI.
 *
 * The three functions below belong to every build of this header, native or
 * WASM: this check is how the law above is enforced, so no feature of the
 * library withholds them from a host. `cargo build --features c-abi` — the
 * build the `lin-kv` host documents — exports all three.
 */
#define UVR_ABI_LAYOUT_WORDS 25

uint8_t *uvr_alloc(size_t len);
void uvr_free(uint8_t *data, size_t len);
size_t uvr_abi_layout(uint32_t *out, size_t count);

/*
 * A replica is opaque and single-threaded: the host serialises every call
 * (`docs/uvr-durability-model.md` §12).
 */
typedef struct uvr_replica uvr_replica;

uvr_replica *uvr_replica_provision(
    uvr_id own, const uvr_member *members, size_t member_count,
    uint64_t primary_timeout, char *error, size_t error_size);
/* A fresh identity outside `members` reopens over genesis only. The host
 * announces its superseded identity with UVR_REINCARNATE; the cluster then
 * supplies the missing history through the ordinary state-transfer path. */
uvr_replica *uvr_replica_join(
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

/* Restore a complete write-through checkpoint under the continuing identity.
 * `journal` is the packed u32-length-prefixed encoding returned by
 * uvr_replica_journal. The flat progress record and journal are validated as
 * one history, and the replica always reopens fenced. */
uvr_replica *uvr_replica_restore(
    uvr_id own, uint64_t primary_timeout, const uvr_progress *progress,
    const uint8_t *journal, size_t journal_len, char *error, size_t error_size);

/* Observation is for host persistence and diagnostics, not the peer codec
 * (`docs/uvr-durability-model.md` §7; `docs/architecture.md` W3).
 *
 * uvr_replica_last_refusal names why the replica's most recent
 * uvr_replica_step refused (returned 2): a freshly allocated string, or NULL
 * when no step has refused, when the last step succeeded, or for a NULL
 * replica. The refusal channel is this accessor, never stderr: seam
 * diagnostics on stderr do not exist on wasm32-unknown-unknown.
 *
 * The string-free law: every string this header returns is released with
 * uvr_string_free, exactly once, and with no other deallocator; the free is
 * NULL-safe. */
char *uvr_replica_config_json(const uvr_replica *replica);
char *uvr_replica_last_refusal(const uvr_replica *replica);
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
    UVR_SOLVE_PANICKED = 5,
    /* uvr_leader only: well-formed, and no leader exists because the
     * configuration carries no voter. Not an error; *out_len is 0. */
    UVR_SOLVE_NONE = 6
};

/* The Planner: the legal path from one configuration to another. */
int32_t uvr_solve(const uint8_t *req, size_t req_len,
                  uint8_t *out, size_t out_cap, size_t *out_len);

/* The Reducer: the fold of a path into slots from a starting ballot. */
int32_t uvr_fold(const uint8_t *req, size_t req_len,
                 uint8_t *out, size_t out_cap, size_t *out_len);

/*
 * The Planner protocol's entry (`docs/planner-protocol.md`): the serving era
 * and view, the current configuration and one intent go in; the plan, its
 * nominations included, comes out. The intent is one kind byte followed by
 * the identifiers the kind names; there is no fifth kind.
 */
enum {
    UVR_PLAN_ADD = 1,
    UVR_PLAN_REMOVE = 2,
    UVR_PLAN_REPLACE = 3,
    UVR_PLAN_MOVE = 4
};
int32_t uvr_plan(const uint8_t *req, size_t req_len,
                 uint8_t *out, size_t out_cap, size_t *out_len);

/*
 * The leader query: the configuration and the view of the ballot go in; the
 * 16-byte identity the view selects comes out, by the arithmetic
 * voters[view mod |voters|] over the positive-weight members in
 * configuration order. The request is the configuration as above followed by
 * the view in 4 bytes. The call is stateless and resolves nothing and
 * selects nothing: two identical requests give identical answers, and a
 * host that wants a different leader asks the Planner. A configuration that
 * names no voter (the empty membership of era 0) answers UVR_SOLVE_NONE.
 */
int32_t uvr_leader(const uint8_t *req, size_t req_len,
                   uint8_t *out, size_t out_cap, size_t *out_len);

/* The runtime-overlap kernel: the leader's collector across one era
 * boundary (`docs/runtime-overlap-c-abi.md`). Same call shape and same buffer
 * law as uvr_solve: each call takes the whole state it needs as wire bytes
 * and returns the whole state it produced; nothing is retained.
 *
 * A status of 0 or more is the kernel's own outcome: 0 is success (for the
 * admission calls, admitted), 1 to 9 a named unchanged refusal. A negative
 * status is the call's own: refused, malformed, short buffer or panicked.
 * On a status other than 0, *out_len is 0, except TOO_SMALL, where it is the
 * size needed.
 */
enum {
    UVR_OVERLAP_OK = 0,
    UVR_OVERLAP_UNCHANGED_UNKNOWN_SENDER = 1,
    UVR_OVERLAP_UNCHANGED_STALE_TARGET = 2,
    UVR_OVERLAP_UNCHANGED_DUPLICATE = 3,
    UVR_OVERLAP_UNCHANGED_NONMEMBER = 4,
    UVR_OVERLAP_UNCHANGED_LEADER = 5,
    UVR_OVERLAP_UNCHANGED_KIND = 6,
    UVR_OVERLAP_UNCHANGED_STATE = 7,
    UVR_OVERLAP_UNCHANGED_REPORT = 8,
    UVR_OVERLAP_UNCHANGED_SLOT = 9,
    UVR_OVERLAP_REFUSED = -1,
    UVR_OVERLAP_MALFORMED = -2,
    UVR_OVERLAP_TOO_SMALL = -3,
    UVR_OVERLAP_PANICKED = -4
};

/* The kernel's runtime states and evidence kinds, as they appear in a
 * runtime's state byte and an evidence's kind byte. */
enum {
    UVR_OVERLAP_COLLECTING = 0,
    UVR_OVERLAP_CAST = 1,
    UVR_OVERLAP_ABORTED = 2,
    UVR_OVERLAP_KIND_PROMISE = 1,
    UVR_OVERLAP_KIND_ACCEPTANCE = 2
};

#define UVR_OVERLAP_CALL(name) \
    int32_t name(const uint8_t *req, size_t req_len, \
                 uint8_t *out, size_t out_cap, size_t *out_len)

/* Open a boundary: a runtime collecting with no evidence. */
UVR_OVERLAP_CALL(uvr_overlap_open);
/* Admit one promise into the runtime's evidence; the status is the outcome. */
UVR_OVERLAP_CALL(uvr_overlap_promise);
/* Admit one acceptance into a slot's acceptor set; the status is the outcome. */
UVR_OVERLAP_CALL(uvr_overlap_acceptance);
/* Whether the runtime is ready to cast: a boolean. */
UVR_OVERLAP_CALL(uvr_overlap_ready);
/* The one casting vote, advancing the leader's own promise with it. */
UVR_OVERLAP_CALL(uvr_overlap_cast);
/* Abort a collection: the evidence is cleared, the promise is not advanced. */
UVR_OVERLAP_CALL(uvr_overlap_abort);
/* The runtime's three live guards at a ballot: three booleans. */
UVR_OVERLAP_CALL(uvr_overlap_guards);
/* Whether a value may be installed or proposed at a slot: a boolean. */
UVR_OVERLAP_CALL(uvr_overlap_install);

#ifdef __cplusplus
}
#endif
#endif
