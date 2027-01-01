#!/usr/bin/env python3
"""The ctypes bindings for the replica's C ownership seam (`include/uvr.h`).

The abstract capabilities are solver, fold and pivot. Their concrete
expressions are the Planner, Reducer and runtime-overlap kernel, exposed
through the solver and overlap C APIs. The Planner validates candidates
with the Reducer; the leader drives the overlap pivot during execution;
the host folds committed reconfiguration operations at the upcall. This
module wraps the replica seam and the stateless solver, fold, pivot and
overlap calls. Those exports do not make host obligations part of the three
mathematical capabilities. See docs/solver-c-abi.md for the component diagram.

Glue, and nothing more: the module loads the built `uvr` library, declares
the replica seam's C surface exactly as `include/uvr.h` states it, and wraps
each call thinly: NULL returns are translated into typed errors, buffer
bytes are copied out of the C-owned memory, and nothing is freed that the C
caller does not own — effects, strings and journals with `uvr_effect_free`
and `uvr_string_free` and `uvr_journal_free`, replicas with
`uvr_replica_free`. The Python names are the C names; the module owns no
global state, one `Api` instance per loaded library.

The self-check (`--self-check`) provisions three replicas from one roster,
bootstraps them with one tick, and exchanges one round of messages between
them in-process — the primary's broadcast commit, a proposal, the prepares
and their quorum of acknowledgements — printing every effect. Any surprise
exits non-zero. Standard library only.
"""

import ctypes
import glob
import json
import os
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


class UvrId(ctypes.Structure):
    """C `uvr_id`: one 128-bit identity, big-endian in `bytes`."""

    _fields_ = [("bytes", ctypes.c_uint8 * 16)]

    @classmethod
    def of(cls, value):
        """The identity for one big-endian integer."""
        if not 0 <= value < 1 << 128:
            raise ValueError(f"identity {value:#x} does not fit sixteen bytes")
        result = cls()
        ctypes.memmove(result.bytes, value.to_bytes(16, "big"), 16)
        return result

    def integer(self):
        """The identity as one big-endian integer."""
        return int.from_bytes(bytes(self.bytes), "big")

    def __str__(self):
        return f"{self.integer():032x}"


class UvrOperationId(ctypes.Structure):
    """C `uvr_operation_id`: the 128-bit operation stamp."""

    _fields_ = [
        ("msb", ctypes.c_uint64),
        ("lsb", ctypes.c_uint64),
    ]

    def __str__(self):
        return f"{self.msb:016x}{self.lsb:016x}"


class UvrMember(ctypes.Structure):
    """C `uvr_member`: one roster entry, system identity first."""

    _fields_ = [
        ("system", UvrId),
        ("node", UvrId),
        ("weight", ctypes.c_uint32),
    ]

    @classmethod
    def of(cls, system, node, weight):
        """The roster entry for one `(system, node, weight)` triple."""
        result = cls()
        result.system = UvrId.of(system)
        result.node = UvrId.of(node)
        result.weight = weight
        return result


class UvrBytes(ctypes.Structure):
    """C `uvr_bytes`: a borrowed or owned byte slice."""

    _fields_ = [
        ("data", ctypes.POINTER(ctypes.c_uint8)),
        ("len", ctypes.c_size_t),
    ]


class UvrInput(ctypes.Structure):
    """C `uvr_input`: one host input, borrowed for the duration of the call."""

    _fields_ = [
        ("kind", ctypes.c_int),
        ("tick", ctypes.c_uint64),
        ("from", UvrId),
        ("operation_id", UvrOperationId),
        ("payload", UvrBytes),
        ("slot", ctypes.c_uint64),
        ("ballot", ctypes.c_uint64),
    ]


class UvrEffect(ctypes.Structure):
    """C `uvr_effect`: one effect, owned by the caller until `uvr_effect_free`."""

    _fields_ = [
        ("kind", ctypes.c_int),
        ("to", UvrId),
        ("message", UvrBytes),
        ("slot", ctypes.c_uint64),
        ("operation_id", UvrOperationId),
        ("payload", UvrBytes),
    ]


class UvrProgress(ctypes.Structure):
    """C `uvr_progress`: the flat snapshot of the progress model."""

    _fields_ = [
        ("era", ctypes.c_uint32),
        ("view", ctypes.c_uint32),
        ("retained_era", ctypes.c_uint32),
        ("retained_view", ctypes.c_uint32),
        ("status", ctypes.c_uint32),
        ("faulted", ctypes.c_bool),
        ("accepted", ctypes.c_uint64),
        ("committed", ctypes.c_uint64),
        ("applied", ctypes.c_uint64),
        ("checkpoint", ctypes.c_uint64),
        ("revision", ctypes.c_uint64),
    ]


def bytes_of(value):
    """The bytes of one C `uvr_bytes`: empty when the pointer is NULL."""
    if not value.data:
        return b""
    return ctypes.string_at(value.data, value.len)


def pack_journal(entries):
    """The C ABI's packed journal: one big-endian u32 length per entry."""
    packed = bytearray()
    for entry in entries:
        packed.extend(len(entry).to_bytes(4, "big"))
        packed.extend(entry)
    return bytes(packed)


# The declared discriminants of `uvr_input_kind` and `uvr_effect_kind`
# (`include/uvr.h`); the Python names are the C names.

UVR_TICK = 0
UVR_PROPOSE = 1
UVR_PEER = 2
UVR_APPLIED = 3
UVR_FORCE_VIEW = 4
UVR_CHECKPOINTED = 5
UVR_REINCARNATE = 6
UVR_RECONFIGURE = 7

UVR_SEND = 0
UVR_APPLY = 1


class UvrError(Exception):
    """A refused state the C seam reports."""


class UvrLoadError(UvrError):
    """The built library is missing."""


class UvrProvisionError(UvrError):
    """`uvr_replica_provision` returned NULL: the reason names the refusal."""

    def __init__(self, reason):
        super().__init__(f"provisioning refused: {reason}")
        self.reason = reason


class UvrJoinError(UvrError):
    """`uvr_replica_join` returned NULL: the reason names the refusal."""

    def __init__(self, reason):
        super().__init__(f"joining refused: {reason}")
        self.reason = reason


class UvrRestoreError(UvrError):
    """`uvr_replica_restore` returned NULL: the reason names the refusal."""

    def __init__(self, reason):
        super().__init__(f"restoration refused: {reason}")
        self.reason = reason


class UvrStepError(UvrError):
    """`uvr_replica_step` returned a non-zero status: the input was refused."""

    def __init__(self, status):
        super().__init__(f"step refused, status {status}")
        self.status = status


def load(path=None):
    """The `c-abi` library named by `path`, or the one cargo built, with
    every replica call declared."""
    if path:
        return Api(ctypes.CDLL(path))
    candidates = sorted(
        glob.glob(os.path.join(ROOT, "target", "debug", "libuvr.dylib"))
        + glob.glob(os.path.join(ROOT, "target", "debug", "libuvr.so"))
    )
    if not candidates:
        raise UvrLoadError(
            "no target/debug/libuvr.{dylib,so}: build with"
            " `cargo build --features c-abi`"
        )
    return Api(ctypes.CDLL(candidates[0]))


class Api:
    """The loaded library: every `uvr_replica_*` call of `include/uvr.h`,
    declared and checked. One instance per shared object, no other state."""

    def __init__(self, lib):
        self.lib = lib
        signature = {
            "uvr_replica_provision": (
                [UvrId, ctypes.POINTER(UvrMember), ctypes.c_size_t,
                 ctypes.c_uint64, ctypes.c_char_p, ctypes.c_size_t],
                ctypes.c_void_p,
            ),
            "uvr_replica_join": (
                [UvrId, ctypes.POINTER(UvrMember), ctypes.c_size_t,
                 ctypes.c_uint64, ctypes.c_char_p, ctypes.c_size_t],
                ctypes.c_void_p,
            ),
            "uvr_replica_restore": (
                [UvrId, ctypes.c_uint64, ctypes.POINTER(UvrProgress),
                 ctypes.POINTER(ctypes.c_uint8), ctypes.c_size_t,
                 ctypes.c_char_p, ctypes.c_size_t],
                ctypes.c_void_p,
            ),
            "uvr_replica_free": ([ctypes.c_void_p], None),
            "uvr_replica_step": (
                [ctypes.c_void_p, ctypes.POINTER(UvrInput)],
                ctypes.c_int,
            ),
            "uvr_replica_next_effect": (
                [ctypes.c_void_p],
                ctypes.POINTER(UvrEffect),
            ),
            "uvr_effect_free": ([ctypes.POINTER(UvrEffect)], None),
            "uvr_replica_is_primary": ([ctypes.c_void_p], ctypes.c_int),
            "uvr_replica_ballot": ([ctypes.c_void_p], ctypes.c_uint64),
            "uvr_replica_primary": ([ctypes.c_void_p], UvrId),
            "uvr_replica_status": ([ctypes.c_void_p], ctypes.c_uint32),
            "uvr_replica_own": ([ctypes.c_void_p], UvrId),
            "uvr_replica_progress": ([ctypes.c_void_p], UvrProgress),
            "uvr_replica_config_json": ([ctypes.c_void_p], ctypes.c_void_p),
            "uvr_replica_last_refusal": ([ctypes.c_void_p], ctypes.c_void_p),
            "uvr_string_free": ([ctypes.c_void_p], None),
            "uvr_replica_journal": ([ctypes.c_void_p], ctypes.POINTER(UvrBytes)),
            "uvr_journal_free": ([ctypes.POINTER(UvrBytes)], None),
        }
        # The solver's C API (`docs/solver-c-abi.md`): the Planner protocol's
        # three stateless calls over caller-owned buffers. `uvr_plan` is the
        # intents entry (`docs/planner-protocol.md`): the serving ballot and
        # exactly one intent go in, the plan's operations, nominations
        # included, come out.
        solver = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p,
                  ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
        for name in ("uvr_solve", "uvr_fold", "uvr_plan"):
            signature[name] = (solver, ctypes.c_int32)
        # The runtime-overlap kernel's C API (`docs/runtime-overlap-c-abi.md`):
        # eight stateless calls over caller-owned buffers, the surface a host
        # keeps the boundary and runtime bytes against.
        overlap = [ctypes.c_char_p, ctypes.c_size_t, ctypes.c_char_p,
                   ctypes.c_size_t, ctypes.POINTER(ctypes.c_size_t)]
        for name in (
            "uvr_overlap_open",
            "uvr_overlap_promise",
            "uvr_overlap_acceptance",
            "uvr_overlap_ready",
            "uvr_overlap_cast",
            "uvr_overlap_abort",
            "uvr_overlap_guards",
            "uvr_overlap_install",
        ):
            signature[name] = (overlap, ctypes.c_int32)
        for name, (arguments, result) in signature.items():
            try:
                call = getattr(lib, name)
            except AttributeError as reason:
                hint = (
                    ": the configuration observation is built by"
                    " `cargo build --features c-abi,serde`"
                    if name == "uvr_replica_config_json" else ""
                )
                raise UvrLoadError(
                    f"the library does not export {name}{hint}") from reason
            call.argtypes = arguments
            call.restype = result

    def uvr_replica_provision(self, own, members, primary_timeout):
        """One provisioned replica, or `UvrProvisionError` with the C reason.

        The returned handle is the caller's and is released by
        `uvr_replica_free` alone."""
        if not members:
            raise UvrProvisionError("an empty roster")
        roster = (UvrMember * len(members))(*members)
        error = ctypes.create_string_buffer(256)
        replica = self.lib.uvr_replica_provision(
            UvrId.of(own),
            roster,
            len(members),
            primary_timeout,
            error,
            len(error),
        )
        if not replica:
            raise UvrProvisionError(error.value.decode("utf-8", "replace"))
        return replica

    def uvr_replica_join(self, own, members, primary_timeout):
        """One fresh fenced joiner, or `UvrJoinError` with the C reason."""
        if not members:
            raise UvrJoinError("an empty roster")
        roster = (UvrMember * len(members))(*members)
        error = ctypes.create_string_buffer(256)
        replica = self.lib.uvr_replica_join(
            UvrId.of(own),
            roster,
            len(roster),
            primary_timeout,
            error,
            len(error),
        )
        if not replica:
            raise UvrJoinError(error.value.decode("utf-8", "replace"))
        return replica

    def uvr_replica_restore(self, own, progress, journal, primary_timeout):
        """One restored checkpoint, or `UvrRestoreError` with the C reason."""
        error = ctypes.create_string_buffer(256)
        data = (ctypes.c_uint8 * len(journal)).from_buffer_copy(journal)
        replica = self.lib.uvr_replica_restore(
            UvrId.of(own),
            primary_timeout,
            ctypes.byref(progress),
            data,
            len(journal),
            error,
            len(error),
        )
        if not replica:
            raise UvrRestoreError(error.value.decode("utf-8", "replace"))
        return replica

    def uvr_replica_free(self, replica):
        """Releases a provisioned replica and any effects it still owes."""
        self.lib.uvr_replica_free(replica)

    def uvr_replica_step(self, replica, kind, tick=0, source=0,
                         operation_id=(0, 0), payload=b"", slot=0, ballot=0):
        """One host input. Returns 0 on a planned, published step; raises
        `UvrStepError` on the refusal status 2. The payload bytes are
        borrowed for the duration of the call and pinned by this call's own
        buffer. The addressee field is spelled `source`, the C `from`."""
        value = UvrInput(
            kind=kind,
            tick=tick,
            operation_id=UvrOperationId(*operation_id),
            slot=slot,
            ballot=ballot,
        )
        setattr(value, "from", UvrId.of(source))
        if payload:
            value.payload.data = (ctypes.c_uint8 * len(payload)).from_buffer_copy(payload)
            value.payload.len = len(payload)
        status = self.lib.uvr_replica_step(replica, ctypes.byref(value))
        if status != 0:
            raise UvrStepError(status)
        return status

    def uvr_replica_next_effect(self, replica):
        """The next owned effect, or `None` when the queue is empty. The
        caller releases it with `uvr_effect_free`."""
        return self.lib.uvr_replica_next_effect(replica)

    def uvr_effect_free(self, effect):
        """Releases one effect and every buffer it owns."""
        self.lib.uvr_effect_free(effect)

    def uvr_replica_is_primary(self, replica):
        """One or zero: whether this replica is the primary of its view."""
        return self.lib.uvr_replica_is_primary(replica)

    def uvr_replica_ballot(self, replica):
        """The current packed ballot: era high, view low."""
        return self.lib.uvr_replica_ballot(replica)

    def uvr_replica_primary(self, replica):
        """The current view primary's identity, or zero."""
        return self.lib.uvr_replica_primary(replica).integer()

    def uvr_replica_status(self, replica):
        """The progress model's status word."""
        return self.lib.uvr_replica_status(replica)

    def uvr_replica_own(self, replica):
        """This replica's own identity."""
        return self.lib.uvr_replica_own(replica).integer()

    def uvr_replica_progress(self, replica):
        """The flat progress snapshot, by value."""
        return self.lib.uvr_replica_progress(replica)

    def uvr_replica_config_json(self, replica):
        """The configuration history as JSON text: the observation ABI,
        never a second wire protocol. The string is released before this
        returns."""
        pointer = self.lib.uvr_replica_config_json(replica)
        if not pointer:
            raise UvrError("the configuration observation returned NULL")
        try:
            return ctypes.string_at(pointer).decode("utf-8")
        finally:
            self.lib.uvr_string_free(pointer)

    def uvr_replica_last_refusal(self, replica):
        """Why the most recent `uvr_replica_step` refused: the reason text,
        or `None` when no step has refused or the last step succeeded. The
        string is released before this returns."""
        pointer = self.lib.uvr_replica_last_refusal(replica)
        if not pointer:
            return None
        try:
            return ctypes.string_at(pointer).decode("utf-8", "replace")
        finally:
            self.lib.uvr_string_free(pointer)

    def uvr_string_free(self, pointer):
        """Releases one string the observation ABI returned."""
        self.lib.uvr_string_free(pointer)

    def uvr_replica_journal(self, replica):
        """The packed journal as its entries: each a u32 big-endian length
        followed by the normative binary encoding. The buffer is released
        before this returns."""
        pointer = self.lib.uvr_replica_journal(replica)
        if not pointer:
            raise UvrError("the journal observation returned NULL")
        try:
            data = bytes_of(pointer.contents)
            entries = []
            offset = 0
            while offset < len(data):
                length = int.from_bytes(data[offset:offset + 4], "big")
                offset += 4
                entries.append(data[offset:offset + length])
                offset += length
            if offset != len(data):
                raise UvrError(
                    f"the journal holds {len(data)} bytes and {offset} were read"
                )
            return entries
        finally:
            self.lib.uvr_journal_free(pointer)

    def uvr_journal_free(self, pointer):
        """Releases one journal buffer the observation ABI returned."""
        self.lib.uvr_journal_free(pointer)


# The kernel's named outcomes, as `include/uvr.h` names them.
OVERLAP_OK = 0
OVERLAP_NAMES = {
    0: "UVR_OVERLAP_OK",
    1: "UVR_OVERLAP_UNCHANGED_UNKNOWN_SENDER",
    2: "UVR_OVERLAP_UNCHANGED_STALE_TARGET",
    3: "UVR_OVERLAP_UNCHANGED_DUPLICATE",
    4: "UVR_OVERLAP_UNCHANGED_NONMEMBER",
    5: "UVR_OVERLAP_UNCHANGED_LEADER",
    6: "UVR_OVERLAP_UNCHANGED_KIND",
    7: "UVR_OVERLAP_UNCHANGED_STATE",
    8: "UVR_OVERLAP_UNCHANGED_REPORT",
    9: "UVR_OVERLAP_UNCHANGED_SLOT",
    -1: "UVR_OVERLAP_REFUSED",
    -2: "UVR_OVERLAP_MALFORMED",
    -3: "UVR_OVERLAP_TOO_SMALL",
    -4: "UVR_OVERLAP_PANICKED",
}


class OverlapHost:
    """The host's side of the runtime-overlap C API
    (`docs/runtime-overlap-c-abi.md`): the eight `uvr_overlap_*` calls over
    caller-owned buffers, with the boundary and runtime bytes held between
    calls exactly as a host holds them. The bytes are the documented layouts;
    this class decides nothing."""

    def __init__(self, api):
        self.lib = api.lib
        self.boundary = b""
        self.runtime = b""

    def call(self, name, request):
        """One call with a growing response buffer: `(status, response)`."""
        needed = ctypes.c_size_t(0)
        status = getattr(self.lib, name)(
            request, len(request), None, 0, ctypes.byref(needed)
        )
        if status != -3:
            return status, b""
        out = ctypes.create_string_buffer(needed.value)
        written = ctypes.c_size_t(0)
        status = getattr(self.lib, name)(
            request, len(request), out, needed.value, ctypes.byref(written)
        )
        return status, out.raw[: written.value] if status == OVERLAP_OK else b""

    def exchange(self, name, request):
        """One call whose status must be `UVR_OVERLAP_OK`; the response."""
        status, response = self.call(name, request)
        if status != OVERLAP_OK:
            raise UvrError(f"{name}: {OVERLAP_NAMES.get(status, status)}")
        return response

    def open(self, boundary):
        """Opens the collection: the boundary bytes are kept and the runtime
        bytes the kernel returned become the caller's."""
        self.boundary = boundary
        self.runtime = self.exchange("uvr_overlap_open", boundary)
        return self.runtime

    def promise(self, promise):
        """Offers one promise; returns the kernel's named status."""
        status, response = self.call("uvr_overlap_promise", self.runtime + promise)
        if status == OVERLAP_OK:
            self.runtime = response
        return status

    def ready(self, guards):
        """Readiness over the live guards, on the cast request bytes."""
        verdict = self.exchange("uvr_overlap_ready", self.boundary + self.runtime + guards)
        return verdict[:1] == b"\x01"

    def cast(self, guards):
        """The one atomic casting vote and self-promise advance."""
        self.runtime = self.exchange("uvr_overlap_cast", self.boundary + self.runtime + guards)
        return self.runtime

    def abort(self):
        """Abandons the collection without advancing the promise."""
        self.runtime = self.exchange("uvr_overlap_abort", self.runtime)
        return self.runtime

    def guards(self, ballot):
        """The three guard booleans at `ballot`, in the header's order."""
        return self.exchange("uvr_overlap_guards", self.runtime + ballot)

    def install(self, reports, slot, slot_era, value):
        """The proved selection certificate for one value at one slot."""
        verdict = self.exchange(
            "uvr_overlap_install", self.runtime + reports + slot + slot_era + value
        )
        return verdict[:1] == b"\x01"


class Replica:
    """One provisioned replica, freed exactly once with `uvr_replica_free`.
    Every access is checked against the live handle; use after free raises."""

    def __init__(self, api, handle):
        self.api = api
        self.handle = handle
        self.own = api.uvr_replica_own(handle)

    @classmethod
    def provision(cls, api, own, members, primary_timeout):
        """The handle `uvr_replica_provision` returned."""
        return cls(api, api.uvr_replica_provision(own, members, primary_timeout))

    @classmethod
    def join(cls, api, own, members, primary_timeout):
        """A fresh fenced joiner over the shared genesis roster."""
        return cls(api, api.uvr_replica_join(own, members, primary_timeout))

    @classmethod
    def restore(cls, api, own, progress, journal, primary_timeout):
        """A continuing identity restored from one complete checkpoint."""
        return cls(api, api.uvr_replica_restore(
            own, progress, journal, primary_timeout))

    def step(self, *arguments, **keywords):
        """One host input through `uvr_replica_step`."""
        self._check()
        return self.api.uvr_replica_step(self.handle, *arguments, **keywords)

    def next_effect(self):
        """One owned effect through `uvr_replica_next_effect`, or `None`."""
        self._check()
        pointer = self.api.uvr_replica_next_effect(self.handle)
        return Effect(self.api, pointer) if pointer else None

    def is_primary(self):
        """The `uvr_replica_is_primary` word."""
        self._check()
        return self.api.uvr_replica_is_primary(self.handle)

    def ballot(self):
        """The `uvr_replica_ballot` word."""
        self._check()
        return self.api.uvr_replica_ballot(self.handle)

    def primary(self):
        """The `uvr_replica_primary` identity."""
        self._check()
        return self.api.uvr_replica_primary(self.handle)

    def status(self):
        """The `uvr_replica_status` word."""
        self._check()
        return self.api.uvr_replica_status(self.handle)

    def progress(self):
        """The `uvr_replica_progress` snapshot."""
        self._check()
        return self.api.uvr_replica_progress(self.handle)

    def config_json(self):
        """The `uvr_replica_config_json` observation, freed on return."""
        self._check()
        return self.api.uvr_replica_config_json(self.handle)

    def journal(self):
        """The `uvr_replica_journal` observation, freed on return."""
        self._check()
        return self.api.uvr_replica_journal(self.handle)

    def last_refusal(self):
        """Why the most recent step refused, or `None`: the observation
        ABI's reason text, freed before this returns."""
        self._check()
        return self.api.uvr_replica_last_refusal(self.handle)

    def free(self):
        """`uvr_replica_free`, exactly once: a second call raises."""
        self._check()
        handle, self.handle = self.handle, None
        self.api.uvr_replica_free(handle)

    def _check(self):
        if self.handle is None:
            raise UvrError("the replica is freed")

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if self.handle is not None:
            self.free()
        return False


class Effect:
    """One owned effect from `uvr_replica_next_effect`: the C bytes are read
    through the C-owned buffer, and the effect is released with its buffers
    by `free` alone."""

    def __init__(self, api, pointer):
        self.api = api
        self.pointer = pointer

    @property
    def kind(self):
        """The `uvr_effect_kind` discriminant: `UVR_SEND` or `UVR_APPLY`."""
        return self.pointer.contents.kind

    @property
    def to(self):
        """The addressee for `UVR_SEND`, zero for `UVR_APPLY`."""
        return self.pointer.contents.to.integer()

    @property
    def message(self):
        """The `UVR_SEND` message bytes: the normative wire encoding."""
        return bytes_of(self.pointer.contents.message)

    @property
    def slot(self):
        """The applied slot for `UVR_APPLY`, zero for `UVR_SEND`."""
        return self.pointer.contents.slot

    @property
    def operation_id(self):
        """The applied operation's stamp for `UVR_APPLY`."""
        return self.pointer.contents.operation_id

    @property
    def payload(self):
        """The applied operation's payload for `UVR_APPLY`."""
        return bytes_of(self.pointer.contents.payload)

    def free(self):
        """`uvr_effect_free`, exactly once: a second call raises."""
        if self.pointer is None:
            raise UvrError("the effect is freed")
        pointer, self.pointer = self.pointer, None
        self.api.uvr_effect_free(pointer)

    def __str__(self):
        if self.pointer is None:
            return "freed effect"
        if self.kind == UVR_SEND:
            return f"send to {self.to} ({len(self.message)} bytes)"
        return f"apply slot {self.slot} operation {self.operation_id} ({len(self.payload)} bytes)"

    def __enter__(self):
        return self

    def __exit__(self, *_):
        if self.pointer is not None:
            self.free()
        return False


# The progress model's status words, for names a human reads
# (`src/progress-model.rs`, `Status::to_word`).
STATUS_NAMES = {
    0: "normal",
    1: "view_change",
    2: "rejoining",
    3: "replaying",
    4: "joining",
}


def tick_input(tick):
    """The `UVR_TICK` input."""
    return dict(kind=UVR_TICK, tick=tick)


def propose_input(tick, operation_id, payload):
    """The `UVR_PROPOSE` input."""
    return dict(kind=UVR_PROPOSE, tick=tick, operation_id=operation_id, payload=payload)


def peer_input(tick, source, message):
    """The `UVR_PEER` input: the wire payload the sender's effect carried."""
    return dict(kind=UVR_PEER, tick=tick, source=source, payload=message)


def deliver(replicas, sender, effect, tick):
    """One `UVR_SEND` delivered to its addressee, named by its sender."""
    addressee = replicas[effect.to]
    addressee.step(**peer_input(tick, sender, effect.message))
    print(f"    delivered to node {addressee.own:032x}: {len(effect.message)} bytes")


def drain_and_forward(replicas, round_name, tick, cap=64):
    """One cascade: every effect each replica owes is printed, sends are
    delivered to their addressees, and the effects of those deliveries are
    delivered in turn, until every queue is empty. The cap is the evidence
    that a bounded round stayed bounded: passing it is a surprise."""
    delivered = 0
    advancing = True
    while advancing:
        advancing = False
        for replica in list(replicas.values()):
            if replica.handle is None:
                continue
            while True:
                effect = replica.next_effect()
                if effect is None:
                    break
                advancing = True
                delivered += 1
                with effect:
                    print(f"  {round_name} effect {delivered}: {effect}")
                    if effect.kind == UVR_SEND:
                        deliver(replicas, replica.own, effect, tick)
                if delivered > cap:
                    raise SystemExit(
                        f"{round_name}: the {cap}th effect was followed by more"
                    )
    return delivered


def describe_snapshot(replica, label):
    """One progress snapshot, with the ballot cross-checked against the
    era and view it packs."""
    snapshot = replica.progress()
    if replica.ballot() != (snapshot.era << 32) | snapshot.view:
        raise SystemExit(
            f"{label}: ballot does not pack era {snapshot.era}, view {snapshot.view}"
        )
    if snapshot.accepted < snapshot.committed:
        raise SystemExit(
            f"{label}: accepted {snapshot.accepted} precedes committed {snapshot.committed}"
        )
    if snapshot.faulted:
        raise SystemExit(f"{label}: the sticky fault is set")
    print(
        f"  {label}: era {snapshot.era}, view {snapshot.view},"
        f" status {STATUS_NAMES.get(snapshot.status, snapshot.status)},"
        f" accepted {snapshot.accepted}, committed {snapshot.committed},"
        f" revision {snapshot.revision}"
    )
    return snapshot


def expect_raises(error, what, action):
    """One action that must raise exactly the typed error."""
    try:
        action()
    except error as raised:
        print(f"  {what}: raised {type(raised).__name__}: {raised}")
        return raised
    raise SystemExit(f"{what}: wanted {error.__name__}, it was never raised")


def main():
    api = load()
    system = 9
    roster = [UvrMember.of(system, node, 1) for node in (11, 12, 13)]
    timeout = 100

    print("provision: three replicas from one roster")
    replicas_list = []
    for node in (11, 12, 13):
        replica = Replica.provision(api, node, roster, timeout)
        replicas_list.append(replica)
        print(f"  node {replica.own:032x} provisions, status {STATUS_NAMES[replica.status()]}")
    replicas = {replica.own: replica for replica in replicas_list}

    print("checked wrapper: provisioning with an identity outside the roster")
    outside = expect_raises(
        UvrProvisionError,
        "a node absent from the roster",
        lambda: api.uvr_replica_provision(99, roster, timeout),
    )
    if not outside.reason:
        raise SystemExit("the refusal carried no reason")

    print("checked wrapper: a proposal reaches a fenced node")
    for replica in replicas_list:
        try:
            replica.step(**propose_input(1, (1, 1), b""))
        except UvrStepError as refusal:
            print(f"  node {replica.own:032x} refuses, status {refusal.status}")
        else:
            raise SystemExit(f"node {replica.own:032x} accepted a proposal while fenced")

    print("boot: one tick on each replica, the announce cascades")
    for index, replica in enumerate(replicas_list):
        replica.step(**tick_input(1 + index))
    drain_and_forward(replicas, "boot", 10)

    primaries = [replica for replica in replicas_list if replica.is_primary()]
    if len(primaries) != 1:
        raise SystemExit(f"exactly one primary is wanted, {len(primaries)} answered")
    leader = primaries[0]
    for replica in replicas_list:
        if replica.primary() != leader.own:
            raise SystemExit(
                f"the view primary is node {replica.primary():032x},"
                f" not the serving primary node {leader.own:032x}"
            )
        if replica.status() != 0:
            raise SystemExit(
                f"node {replica.own:032x} is {STATUS_NAMES[replica.status()]}, not normal"
            )
    print(f"  the primary of era 0, view 0 is node {leader.own:032x}")

    print("propose: one operation enters the primary")
    leader.step(**propose_input(4, (7, 42), b"increment"))
    drain_and_forward(replicas, "proposal", 11)

    for replica in replicas_list:
        label = f"node {replica.own:032x}"
        snapshot = describe_snapshot(replica, label)
        if replica.is_primary():
            if snapshot.accepted != 3 or snapshot.committed != 3:
                raise SystemExit(
                    f"the primary accepted {snapshot.accepted}, committed {snapshot.committed}, wanted 3"
                )
        entries = replica.journal()
        print(f"  {label}: journal entries {len(entries)}")
        for index, entry in enumerate(entries):
            print(f"    journal[{index}]: {len(entry)} bytes")
        history = json.loads(replica.config_json())
        if history.get("era") != snapshot.era or not history.get("records"):
            raise SystemExit(f"the configuration history misreads: {history}")
        print(f"  {label}: configuration era {history['era']}, {len(history['records'])} records")

    for replica in replicas_list:
        replica.free()
    for replica in replicas_list:
        expect_raises(UvrError, "one use after free", replica.status)
    print("all replicas freed; the round closed as expected")
    return 0


if __name__ == "__main__":
    sys.exit(main())
