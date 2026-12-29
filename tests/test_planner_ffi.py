"""The Planner protocol over FFI against the built C API
(`docs/planner-protocol.md`, `docs/solver-c-abi.md`).

One intent, one plan: add a node, remove a node, replace a node, or move the
leadership from one identity to another. The proof obligations of the
protocol's hypothesis that four intents are a minimum: every membership plan
keeps the serving leader at the view each of its steps establishes, and a
move-leadership plan lands the leadership on the identity named. The library
is the `c-abi` build; the encoders and the call shape are the solver driver's.

    cargo build --features c-abi
    python3 -m unittest tests.test_planner_ffi
"""
import struct
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

import solver_driver as driver  # noqa: E402

ADD, REMOVE, REPLACE, MOVE = 1, 2, 3, 4
INCREMENT, DECREMENT, DOUBLE, HALVE, JOIN, LEAVE, NOMINATE = 3, 4, 5, 6, 7, 8, 10


def identity(node):
    return int(node).to_bytes(16, "big")


def intent(kind, *nodes):
    return bytes([kind]) + b"".join(identity(node) for node in nodes)


def add(host, node, weight=0):
    """An add intent: the member's host identifier, its identity and the
    weight it ends at."""
    return bytes([ADD]) + identity(host) + identity(node) + bytes([weight])


def replace(host, replacement, replaced):
    """A replace intent: the replacement's host and identity, then the replaced identity."""
    return bytes([REPLACE]) + identity(host) + identity(replacement) + identity(replaced)


def decode_operations(data, offset=0):
    """The operations of one operation list as (kind, fields) with integer fields."""
    (count,) = struct.unpack_from(">I", data, offset)
    offset += 4
    operations = []
    for _ in range(count):
        kind = data[offset]
        offset += 1
        fields = []
        for _ in range({INCREMENT: 1, DECREMENT: 1, LEAVE: 1, NOMINATE: 2}.get(kind, 0)):
            width = 16 if kind in (INCREMENT, DECREMENT, LEAVE) else 4
            (value,) = struct.unpack_from(f">{width}s", data, offset)
            offset += width
            fields.append(int.from_bytes(value, "big"))
        if kind == JOIN:
            (host, node, position) = struct.unpack_from(">16s16sI", data, offset)
            offset += 36
            fields = [int.from_bytes(host, "big"), int.from_bytes(node, "big"), position]
        elif kind in (DOUBLE, HALVE):
            fields = []
        operations.append((kind, fields))
    return operations, offset


def primary(members, view):
    """The leader of a view: the positive-weight members, indexed by the view."""
    voters = [node for node, weight in members if weight > 0]
    return voters[view % len(voters)] if voters else None


def fold_configuration(members, operations):
    """The membership an operation list reaches, in configuration order."""
    members = list(members)
    for kind, fields in operations:
        if kind in (INCREMENT, DECREMENT):
            (node,) = fields
            delta = 1 if kind == INCREMENT else -1
            members = [(n, w + delta if n == node else w) for n, w in members]
        elif kind == DOUBLE:
            members = [(n, 2 * w) for n, w in members]
        elif kind == HALVE:
            members = [(n, w // 2) for n, w in members]
        elif kind == JOIN:
            host, node, position = fields
            members.insert(position, (node, 0))
        elif kind == LEAVE:
            (node,) = fields
            members = [(n, w) for n, w in members if n != node]
    return members


class PlannerProtocol(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.lib = driver.load()
        for name in ("uvr_plan", "uvr_fold"):
            call = getattr(cls.lib, name, None)
            if call is None:
                raise AssertionError(f"the library exports no {name}")
            call.argtypes = [
                driver.ctypes.c_char_p,
                driver.ctypes.c_size_t,
                driver.ctypes.c_char_p,
                driver.ctypes.c_size_t,
                driver.ctypes.POINTER(driver.ctypes.c_size_t),
            ]
            call.restype = driver.ctypes.c_int32
        cls.plan_call = cls.lib.uvr_plan
        cls.fold_call = cls.lib.uvr_fold

    def plan(self, era, view, members, intent_bytes):
        """The plan for one intent: (status, operations) or (status, None)."""
        configuration = driver.configuration(era, [driver.member(100 + n, n, w) for n, w in members])
        request = struct.pack(">II", era, view) + configuration + intent_bytes
        status, response = driver.exchange(self.plan_call, "uvr_plan", request)
        if status != driver.OK:
            return status, None
        operations, read = decode_operations(response)
        assert read == len(response), "the plan was read to its last byte"
        return status, operations

    def steps(self, era, view, slot, members, operations):
        """The Reducer's steps for a plan: (slot, era, view, operations)."""
        configuration = driver.configuration(era, [driver.member(100 + n, n, w) for n, w in members])
        path = self.encoded(operations)
        request = struct.pack(">IIQ", era, view, slot) + configuration + path
        status, response = driver.exchange(self.fold_call, "uvr_fold", request)
        assert status == driver.OK, f"uvr_fold: wanted OK, got {driver.NAMES.get(status, status)}"
        (count,) = struct.unpack_from(">I", response, 0)
        steps, offset = [], 4
        for _ in range(count):
            slot, era, view = struct.unpack_from(">QII", response, offset)
            operations, offset = decode_operations(response, offset + 16)
            steps.append((slot, era, view, operations))
        return steps

    @staticmethod
    def encoded(operations):
        """Re-encodes a decoded plan: the codec's own fixed-width shapes."""
        out = struct.pack(">I", len(operations))
        for kind, fields in operations:
            out += bytes([kind])
            if kind == JOIN:
                out += struct.pack(">16s16sI", fields[0].to_bytes(16, "big"),
                                   fields[1].to_bytes(16, "big"), fields[2])
            elif kind in (INCREMENT, DECREMENT, LEAVE):
                out += fields[0].to_bytes(16, "big")
            elif kind == NOMINATE:
                out += struct.pack(">II", *fields)
        return out

    def assert_leader_holds(self, members, leader, era, view, operations):
        """After each step's quiesce, the serving leader holds: a step is its
        establishing operation followed by the nomination that rides it, and
        the view the fold reports at the group's last slot is the one whose
        primary is checked under the configuration the group reached."""
        committed = self.steps(era, view, 10, members, operations)
        at = 0
        current = list(members)
        while at < len(committed):
            group = [committed[at]]
            at += 1
            if group[0][3] and group[0][3][0][0] != NOMINATE:
                group.append(committed[at])
                at += 1
            for _, _, _, step_ops in group:
                current = fold_configuration(current, step_ops)
            slot, _, step_view, _ = group[-1]
            self.assertEqual(primary(current, step_view), leader, f"at slot {slot}")
        return current

    def test_add_joins_at_zero_and_keeps_the_leader(self):
        members = [(1, 1), (2, 1), (3, 1)]
        status, plan = self.plan(3, 3, members, add(104, 4, 0))
        self.assertEqual(status, driver.OK)
        self.assertIn((JOIN, [104, 4, 3]), plan)
        reached = self.assert_leader_holds(members, 1, 3, 3, plan)
        self.assertEqual(dict(reached).get(4), 0)

    def test_remove_drains_then_leaves_and_keeps_the_leader(self):
        members = [(1, 1), (2, 1), (3, 1)]
        status, plan = self.plan(3, 3, members, intent(REMOVE, 3))
        self.assertEqual(status, driver.OK)
        reached = self.assert_leader_holds(members, 1, 3, 3, plan)
        self.assertNotIn(3, dict(reached))

    def test_replace_seats_the_replacement_in_place_and_keeps_the_leader(self):
        members = [(1, 1), (2, 1), (3, 1)]
        status, plan = self.plan(3, 3, members, replace(108, 5, 3))
        self.assertEqual(status, driver.OK)
        reached = self.assert_leader_holds(members, 1, 3, 3, plan)
        self.assertEqual(reached, [(1, 1), (2, 1), (5, 1)])

    def test_move_leadership_from_node_2_to_node_4_is_one_nomination(self):
        members = [(1, 1), (2, 1), (3, 1), (4, 1), (5, 1)]
        self.assertEqual(primary(members, 1), 2, "the serving view elects NodeId 2")
        status, plan = self.plan(1, 1, members, intent(MOVE, 2, 4))
        self.assertEqual(status, driver.OK)
        self.assertEqual(plan, [(NOMINATE, [1, 2])], "the least view past 1 selecting NodeId 4 is 3")
        self.assert_leader_holds(members, 4, 1, 1, plan)

    def test_a_fifth_intent_is_malformed(self):
        status, _ = self.plan(3, 3, [(1, 1), (2, 1), (3, 1)], intent(5, 4))
        self.assertEqual(status, driver.MALFORMED)

    def test_a_truncated_intent_is_malformed(self):
        configuration = driver.configuration(3, [driver.member(101, 1, 1), driver.member(102, 2, 1)])
        status, _, _ = driver.call(self.plan_call, "uvr_plan", struct.pack(">II", 3, 3) + configuration + b"\x01", 0)
        self.assertEqual(status, driver.MALFORMED)


if __name__ == "__main__":
    unittest.main()
