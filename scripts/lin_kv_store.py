#!/usr/bin/env python3
"""The lin-kv host's state directory: the write-through record, and what a
reopen can and cannot do behind the replica C ABI.

A non-empty `MAELSTROM_UVR_STATE_DIR` selects persisted mode; unset or empty
selects the volatile default with no file I/O. In persisted mode every step's
published state is written through before the host routes the effects that
step released, so a reply never leaves a node whose record it depends on is
absent from the file.

The file is one JSON document, written whole to a temporary name beside it
and renamed over the final name, so a reader finds the previous record or the
new one, never part of either. It holds the roster the state belongs to, the
progress record, the configuration history and the journal's entries as hex:
every observation the replica seam exposes for a reopen. The application's
key-value state is deliberately absent; it is replayed from the journal, so
the journal stays the single source of truth rather than one of two copies
that can disagree.

The reopen law: a killed process returns under a fresh identity and rejoins
over the shared genesis. The persisted record names that identity and its life
so the host can announce the superseded identity; the serving cluster supplies
the missing journal through the ordinary state-transfer path. The application's
key-value state is rebuilt from those applied entries. Standard library only.
"""

import json
import os

STATE_MEMBERS = {
    "roster", "identity", "life", "progress", "config", "journal", "tick",
}


class StoreError(Exception):
    """A state file that cannot be read or written, with the reason."""


class Store:
    """One node's state file in one state directory."""

    def __init__(self, directory, node):
        self.directory = directory
        self.node = node
        self.path = os.path.join(directory, f"{node}.uvr-state")

    @classmethod
    def open(cls, directory, node):
        """The store over `directory`, which must be a usable directory."""
        try:
            os.makedirs(directory, exist_ok=True)
        except OSError as reason:
            raise StoreError(str(reason)) from reason
        if not os.path.isdir(directory):
            raise StoreError("not a directory")
        return cls(directory, node)

    def exists(self):
        """Whether a state file already holds this node's record."""
        return os.path.exists(self.path)

    def read(self):
        """The record the file holds, or `StoreError` naming why it is
        unreadable: a torn or corrupt file is a crash artifact, never an
        input to reason about."""
        try:
            with open(self.path, encoding="utf-8") as handle:
                document = json.load(handle)
        except (OSError, ValueError) as reason:
            raise StoreError(str(reason)) from reason
        if not isinstance(document, dict) or set(document) != STATE_MEMBERS:
            raise StoreError("the record is not a state file")
        if (not isinstance(document["roster"], list)
                or not all(isinstance(name, str) for name in document["roster"])
                or not isinstance(document["identity"], str)
                or not isinstance(document["life"], int)
                or isinstance(document["life"], bool)
                or document["life"] < 0):
            raise StoreError("the record's identity or life is malformed")
        try:
            identity = int(document["identity"])
        except ValueError as reason:
            raise StoreError("the record's identity is not decimal") from reason
        if not 0 < identity < 1 << 128:
            raise StoreError("the record's identity is outside the 128-bit domain")
        return document

    def write(self, record):
        """Writes one record whole: a temporary name beside the file, then
        the rename over it."""
        if set(record) != STATE_MEMBERS:
            raise StoreError("refusing to write a record that is not a state file")
        temporary = f"{self.path}.{os.getpid()}.tmp"
        try:
            with open(temporary, "w", encoding="utf-8") as handle:
                json.dump(record, handle, sort_keys=True, separators=(",", ":"))
                handle.write("\n")
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, self.path)
        except OSError as reason:
            try:
                os.unlink(temporary)
            except OSError:
                pass
            raise StoreError(str(reason)) from reason
