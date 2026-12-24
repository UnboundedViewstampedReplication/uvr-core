"""Merges two AnTT interface archives of one build.

Usage: merge_interfaces.py GENERATED STATIC OUTPUT

Both archives stand for RattleGenerated. The static archive supplies its root
and library modules; generated module parts take precedence where both name
the same module. AnTT's archive format is documented in antt-formats'
archive.rs. The output keeps the common kernel identity and carries a fresh
checksum.
"""
import hashlib
import struct
import sys
from pathlib import Path

MAGIC = b"antt-interface 2\n"


def uint(data, at):
    return struct.unpack_from("<Q", data, at)[0], at + 8


def string(data, at):
    length, at = uint(data, at)
    end = at + length
    return data[at:end], end


def read(path):
    data = Path(path).read_bytes()
    assert data.startswith(MAGIC), f"{path}: not an AnTT interface"
    assert hashlib.sha256(data[:-32]).digest() == data[-32:], f"{path}: bad checksum"
    kernel, at = string(data, len(MAGIC))
    root, at = string(data, at)
    count, at = uint(data, at)
    parts = {}
    for _ in range(count):
        name, at = string(data, at)
        length, at = uint(data, at)
        parts[name] = data[at:at + length]
        at += length
    assert at == len(data) - 32, f"{path}: trailing bytes"
    return kernel, root, parts


def put_string(out, value):
    out += struct.pack("<Q", len(value))
    out += value


def main():
    generated_kernel, root, generated = read(sys.argv[1])
    static_kernel, static_root, static = read(sys.argv[2])
    assert generated_kernel == static_kernel, "the interfaces are of different AnTT builds"
    assert root == static_root == "RattleGenerated", "unexpected interface roots"
    parts = static | generated
    out = bytearray(MAGIC)
    put_string(out, generated_kernel)
    put_string(out, root)
    out += struct.pack("<Q", len(parts))
    for name, bytes_ in sorted(parts.items()):
        put_string(out, name)
        out += struct.pack("<Q", len(bytes_))
        out += bytes_
    out += hashlib.sha256(out).digest()
    Path(sys.argv[3]).write_bytes(out)
    print(f"{root}: {len(static)} static + {len(generated)} generated parts, {len(parts)} together")


if __name__ == "__main__":
    main()
