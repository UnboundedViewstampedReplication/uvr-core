#!/usr/bin/env python3
"""The cluster administrator's file and two signals for the `lin-kv` host.

An administrator, or a test harness standing as one, controls this
process by file and signal and never by a protocol message. The surface
is the one `docs/architecture.md` states: `SIGHUP` reloads the address
book from the file `MAELSTROM_UVR_ADDRESS_BOOK` names, and `SIGUSR1`
writes this surface's state to one dump file named by the node, in the
directory `MAELSTROM_UVR_DUMP_DIR` names or the working directory when
that variable names none.

A handler records only that its signal arrived. The node's input loop
performs the action between the inputs it drives, on the thread that owns
the process, so nothing runs in asynchronous context, and a signal that
arrives during an action is performed again once that action has finished.
Both handlers are installed once, before the node reads its first input.

`LinKvSurface` in `scripts/lin_kv_host.py` integrates this surface with the
running host: it inherits the address book and signal handling, and its
`state` method returns the runner's complete dump. The base surface holds
only its own address book.

The administrator's file is a JSON object with one member,
`hosts`, whose value is an array of strings. A file of any other shape
is refused whole, with one line of the node's ordinary log naming the
reason and the file, and the map already held stays; an absent file is
the empty set.

Standard library only.
"""

import json
import os
import signal

# The operator's roster file and the dump directory, by the names
# `docs/architecture.md` gives them.
ADDRESS_BOOK = "MAELSTROM_UVR_ADDRESS_BOOK"
DUMP_DIR = "MAELSTROM_UVR_DUMP_DIR"
# The one set the operator's file supplies, under the name the dump gives it.
OPERATOR = "operator"
# The node's ordinary log sink this surface's refusals are written to,
# installed by the host launcher before the surface is built. No sink
# installed means no node log, and the line is discarded exactly as an
# unset log switch discards an ordinary line.
_SINK = None


def route(sink):
    """Installs the sink every refusal is written to: one callable taking
    the reason text — the node's ordinary log line, by the host launcher."""
    global _SINK
    _SINK = sink


def refuse(reason):
    """One line in the node's ordinary log naming why something was
    refused: the wrapper's refusals and failures, and nothing else.
    Never the error descriptor: a refusal of this surface is ordinary."""
    if _SINK is not None:
        _SINK(reason)


def read_book(path):
    """The operator's file as the in-memory map, or `None` when the file is
    refused and the map already held must stay."""
    if not path:
        return {}
    try:
        with open(path, encoding="utf-8") as handle:
            text = handle.read()
    except FileNotFoundError:
        return {}
    except OSError as reason:
        refuse(f"the address book {path} cannot be read: {reason}")
        return None
    try:
        document = json.loads(text)
    except json.JSONDecodeError as reason:
        refuse(f"the address book {path} is not JSON: {reason}")
        return None
    if not isinstance(document, dict) or set(document) != {"hosts"}:
        refuse(f"the address book {path} is not the one member, hosts")
        return None
    hosts = document["hosts"]
    if not isinstance(hosts, list) or not all(isinstance(host, str) for host in hosts):
        refuse(f"the address book {path} does not hold hosts as an array of strings")
        return None
    return {host: OPERATOR for host in hosts}


def dump_file(node):
    """The dump's file name: `uvr-dump-<node>.json`, the node's name
    percent-encoded so that no name can leave the directory or meet
    another name's file (`docs/architecture.md`, the state dump)."""
    kept = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~"
    encoded = "".join(
        chr(byte) if byte in kept else f"%{byte:02X}"
        for byte in node.encode("utf-8")
    )
    return f"uvr-dump-{encoded}.json"


def write_whole(path, state):
    """One JSON file written whole: a temporary name beside it, then the
    rename over the final name, so a reader finds the previous dump or
    the new one, never part of either."""
    temporary = f"{path}.{os.getpid()}.tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(state, handle, indent=2, sort_keys=True)
        handle.write("\n")
    os.replace(temporary, path)


class OperatorSurface:
    """This surface's address book in memory, and the two signals that act
    on it. The handlers record; the node's input loop performs."""

    def __init__(self, node, book=None, dump_dir=None):
        self.node = node
        self.book_path = os.environ.get(ADDRESS_BOOK, "") if book is None else book
        self.dump_dir = os.environ.get(DUMP_DIR, "") if dump_dir is None else dump_dir
        # A refused file at startup leaves the wrapper holding nothing:
        # there is no earlier reading for it to keep.
        loaded = read_book(self.book_path)
        self.book = {} if loaded is None else loaded
        self.reloading = False
        self.dumping = False

    def install(self):
        """Both handlers, once, before the node reads its first input: each
        handler records its signal and performs nothing."""
        signal.signal(signal.SIGHUP, self._record_reload)
        signal.signal(signal.SIGUSR1, self._record_dump)

    def drain(self):
        """Performs every recorded signal, between the inputs the node
        drives. Each flag clears before its action, so a signal arriving
        during an action is performed again once that action has finished."""
        if self.reloading:
            self.reloading = False
            self._reload()
        if self.dumping:
            self.dumping = False
            self._dump()

    def _record_reload(self, _number, _frame):
        self.reloading = True

    def _record_dump(self, _number, _frame):
        self.dumping = True

    def _reload(self):
        """Replaces the operator's set whole with the file's reading now; a
        refused file leaves the map held."""
        book = read_book(self.book_path)
        if book is not None:
            self.book = book

    def _dump(self):
        """Writes this surface's state whole to one file named by node. The
        state is `state`, so `LinKvSurface` supplies the running host's
        complete state by overriding that one method."""
        if not self.node:
            return
        directory = self.dump_dir or os.getcwd()
        path = os.path.join(directory, dump_file(self.node))
        try:
            write_whole(path, self.state())
        except OSError as reason:
            refuse(f"the dump {path} cannot be written: {reason}")

    def state(self):
        """The base surface's state: its node name and address book.
        `LinKvSurface` overrides this with the running host's complete state."""
        return {
            "node": self.node,
            "address_book": self.book,
            "commit": "unconnected",
        }
