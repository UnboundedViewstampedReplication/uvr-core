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
    value = 0
    shift = 0
    while True:
        byte = data[at]
        at += 1
        value |= (byte & 0x7f) << shift
        if byte < 0x80:
            return value, at
        shift += 7


def put_uint(out, value):
    while True:
        byte = value & 0x7f
        value >>= 7
        out.append(byte if value == 0 else byte | 0x80)
        if value == 0:
            return


def string(data, at):
    length, at = uint(data, at)
    end = at + length
    return data[at:end], end


def read(path):
    data = Path(path).read_bytes()
    assert data.startswith(MAGIC), f"{path}: not an AnTT interface"
    expected = hashlib.sha256(struct.pack("<Q", len(data) - 32) + data[:-32]).digest()
    assert expected == data[-32:], f"{path}: bad checksum"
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
    return kernel.decode(), root.decode(), {name.decode(): bytes_ for name, bytes_ in parts.items()}


def put_string(out, value):
    if isinstance(value, str):
        value = value.encode()
    put_uint(out, len(value))
    out += value


def main():
    generated_kernel, root, generated = read(sys.argv[1])
    static_kernel, static_root, static = read(sys.argv[2])
    assert generated_kernel == static_kernel, "the interfaces are of different AnTT builds"
    assert root == static_root == "RattleGenerated", "unexpected interface roots"
    generated = {
        name: bytes_ for name, bytes_ in generated.items()
        if name == "RattleGenerated" or name.startswith("RattleGenerated.")
    }
    parts = {
        name: bytes_ for name, bytes_ in static.items()
        if name == "RattleGenerated" or name.startswith("RattleGenerated.")
    } | generated
    out = bytearray(MAGIC)
    put_string(out, generated_kernel.encode())
    put_string(out, root.encode())
    put_uint(out, len(parts))
    for name, bytes_ in sorted(parts.items()):
        put_string(out, name)
        put_uint(out, len(bytes_))
        out += bytes_
    out += hashlib.sha256(struct.pack("<Q", len(out)) + out).digest()
    Path(sys.argv[3]).write_bytes(out)
    print(f"{root}: {len(static)} static + {len(generated)} generated parts, {len(parts)} together")


if __name__ == "__main__":
    main()
