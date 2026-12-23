# C ABI demonstration

`maelstrom.c` is a deliberately small C99 line pump for the Maelstrom demo.
It reads newline-delimited messages, asks the Rust host to advance its clock,
and lets the host drive the sans-I/O core through `include/uvr.h`.

The Rust host owns JSON, identity mapping, persistence, timers and the lin-kv
application. C contains no consensus or storage logic. The same C interface
can be called from Java, Python or another foreign host; the pure-Rust
executable remains the realistic host design.

Run both implementations with:

```sh
make test-rust
make test-c-abi
```

`make test-c-abi-smoke` additionally drives three actual Rust replicas from a
C99 test program: genesis, peer datagrams, quorum commitment and application.
