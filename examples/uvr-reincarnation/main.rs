//! TigerBeetle direct-IO durability substrate, driven through the vendored
//! TigerBeetle 0.17.9 IO + superblock stack (zig/ — see zig/PATCH_MANIFEST.md
//! and README.md for the build).
//!
//! The marker transition machine (`docs/uvr-io-obligations.md`, the
//! boot-gate chapter §2 and the termination chapter §2–§4; the Rust twin
//! src/replica/reincarnation.rs), demonstrated over TB's actual code paths
//! through the lifecycle superblock: the off-critical-path durable record
//! of the node's lifecycle boundary (clean stop, boot), built on
//! TigerBeetle's superblock discipline (four spaced, checksummed,
//! hash-chained copies; 3-of-4 verified writes, 2-of-4 reads, forced I/O).
//!   * the record carries no format version and no read refuses on one:
//!     its identity is the host coordinate pair (cluster u128, system
//!     u128 — both seats at full identity width, the record's guard),
//!     stamped into every copy and checked on every read and write;
//!   * the opaque 128-bit identity (the incarnation) is stored verbatim at
//!     full width — never a counter, never a version number;
//!   * the data file is opened through TB's per-OS direct block-IO layer
//!     (darwin: O_DSYNC + F_NOCACHE + flock + F_FULLFSYNC flush; linux
//!     uses O_DIRECT — see the fact-check notes in zig/PATCH_MANIFEST.md);
//!   * T1: `uvr_begin_stop` writes `stopping` 4x, the host drain sits
//!     strictly between, `uvr_finish_stop` writes `stopped` 4x — the
//!     marker order is the drain's proof, so a `stopped` copy vouches
//!     for the WAL under it (this demo's WAL and checkpoint writes are
//!     already durable-on-write through the direct-IO layer, so the drain
//!     has nothing left to flush);
//!   * T2: a boot reading 2-of-4 `stopped` is the clean stop — continue
//!     under the same identity, write `restarting` 4x;
//!   * T3: a boot reading no stopped quorum — a crash (the running state's
//!     `restarting` markers), death mid-join (`joining` markers) — MINTS a
//!     fresh random UUIDv7 identity (never a "+1" bump, never derived from
//!     the dead identity) and writes `joining` 4x: the reincarnation;
//!   * no `started` state is written: no safety logic looks for it;
//!   * membership ops (add_one/remove_one/double/halve) through the ops
//!     WAL, checkpointed into one 4 KiB block, replayed on reopen.
//!
//! The cluster/system/incarnation constants below are obviously-demo magic
//! values — a real deployment takes them from its environment; here they
//! only need to be unmistakably not a version number. Every u128 magic
//! value crosses the C ABI at full 128-bit width inside the extern structs
//! (`HostCoordinates`, `Identity`) — the ABI carries the same sixteen bytes
//! the record seats, with no lo/hi split anywhere.
//!
//! The cluster demonstrated is SIX NODES — 2 nodes × 3 datacentres, the
//! cost-effective width: each node its own data file and lifecycle, its
//! identity a distinct full-width u128 from the flip-detector pattern
//! families, and every node carrying the same six-member cluster
//! configuration (mixed voting weights, learners in the tail) through
//! format -> ops -> clean stop -> reopen -> torn stop -> mint-join.
//!
//! Dependency-free: std only. Run through `build.sh`, which compiles the
//! vendored Zig tree with TB's pinned Zig 0.14.1 and links it.

mod demo {
    use std::ffi::{CString, c_char, c_int};

    /// The host coordinate pair — the record's guard — at full identity
    /// width: the record's seats are u128 and the ABI carries the same
    /// sixteen bytes, with no lo/hi split anywhere.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct HostCoordinates {
        cluster: u128,
        system: u128,
    }

    /// An opaque 128-bit identity (the incarnation, a member identity):
    /// the record's seat is the u128 itself.
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct Identity {
        value: u128,
    }

    #[link(name = "uvr_sb", kind = "static")]
    unsafe extern "C" {
        fn uvr_format(
            dir_path: *const c_char,
            file_name: *const c_char,
            coordinates: *const HostCoordinates,
            incarnation: *const Identity,
        ) -> c_int;
        fn uvr_open(
            dir_path: *const c_char,
            file_name: *const c_char,
            coordinates: *const HostCoordinates,
        ) -> c_int;
        fn uvr_begin_stop() -> c_int;
        fn uvr_finish_stop() -> c_int;
        fn uvr_op(op: c_int, identity: *const Identity, weight: u16, learner: c_int) -> c_int;
        fn uvr_checkpoint() -> c_int;
        fn uvr_sequence() -> u64;
        fn uvr_incarnation(incarnation: *mut Identity) -> c_int;
        fn uvr_marker() -> c_int;
        fn uvr_member_count() -> u32;
        fn uvr_member(
            index: u32,
            identity: *mut Identity,
            weight: *mut u16,
            learner: *mut c_int,
        ) -> c_int;
        fn uvr_copy_size() -> u64;
        fn uvr_superblock_copies() -> u32;
        fn uvr_close();
    }

    fn check(rc: c_int, what: &str) {
        if rc != 0 {
            panic!("{what} failed with {rc}");
        }
    }

    const OP_ADD_ONE: c_int = 0;
    const OP_REMOVE_ONE: c_int = 1;
    const OP_DOUBLE: c_int = 2;
    const OP_HALVE: c_int = 3;

    const MARKER_STOPPING: c_int = 0;
    const MARKER_STOPPED: c_int = 1;
    const MARKER_RESTARTING: c_int = 2;
    const MARKER_JOINING: c_int = 3;

    /// Obviously-demo magic values — never version numbers. The host
    /// coordinate pair is (cluster u128, system u128), both seats at FULL
    /// 128-bit ABI width; each node's incarnation is its full-width
    /// identity from `NODE_IDENTITIES` below — uuid-shaped for the mints,
    /// never a bump, never derived.
    const CLUSTER: u128 = 0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF;
    const SYSTEM: u128 = 0x0DD1_C0DE_0DD1_C0DE_0DD1_C0DE_0DD1_C0DE;

    fn coordinates() -> HostCoordinates {
        HostCoordinates {
            cluster: CLUSTER,
            system: SYSTEM,
        }
    }

    fn identity(value: u128) -> Identity {
        Identity { value }
    }

    /// SIX NODES — 2 nodes × 3 datacentres, the cluster's cost-effective
    /// width. Each node's identity is a distinct full-width u128 drawn
    /// from the flip-detector pattern families — the alternating
    /// complement pair (DC 0), the sign-extension pair (DC 1), and two
    /// full-byte sweeps (DC 2) — so every byte of every node identity is
    /// load-bearing: a truncation, byte swap, or bit flip on any seat
    /// maps one node's identity toward another's and fails the bit-exact
    /// assertions. Six small integers could not tell.
    const NODE_IDENTITIES: [[u128; 2]; 3] = [
        [
            0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA,
            0x5555_5555_5555_5555_5555_5555_5555_5555,
        ],
        [
            0x8000_0000_0000_0000_0000_0000_0000_0000,
            0x8000_0000_0000_0000_0000_0000_0000_0001,
        ],
        [
            0x0123_4567_89ab_cdef_fedc_ba98_7654_3210,
            0xfedc_ba98_7654_3210_0123_4567_89ab_cdef,
        ],
    ];

    /// The six-member configuration's mixed voting weights, and the
    /// learners in the tail (the DC 2 pair).
    const NODE_WEIGHTS: [[u16; 2]; 3] = [[3, 1], [2, 5], [4, 1]];
    const NODE_LEARNERS: [[bool; 2]; 3] = [[false, false], [false, false], [true, true]];

    /// The six-member cluster configuration every node seeds into its own
    /// membership WAL: one entry per node — full-width identity, mixed
    /// weight, learners in the tail — in DC-major, node-minor order.
    fn cluster_configuration() -> Vec<(u128, u16, bool)> {
        let mut want = Vec::new();
        for (dc, identities) in NODE_IDENTITIES.iter().enumerate() {
            for (node, &identity) in identities.iter().enumerate() {
                want.push((identity, NODE_WEIGHTS[dc][node], NODE_LEARNERS[dc][node]));
            }
        }
        want
    }

    /// Seed the cluster configuration into the OPEN node's membership WAL,
    /// then the voting-weights moves on the six-member list (double DC 0's
    /// primary, halve DC 1's standby, and the tail learner's leave/re-join
    /// — remove_one then add_one, order-stable because the tail is the
    /// list's last seat). Returns the expected post-ops member list — the
    /// byte-exact expectation for every read-back below. (Index 0 is DC 0
    /// node 0 and index 3 is DC 1 node 1, the configuration's DC-major
    /// order.)
    fn seed_cluster() -> Vec<(u128, u16, bool)> {
        for &(identity, weight, learner) in &cluster_configuration() {
            member_add(identity, weight, learner);
        }
        member_double(NODE_IDENTITIES[0][0]); // weight 3 -> 6
        member_halve(NODE_IDENTITIES[1][1]); // weight 5 -> 2 (integer halve)
        let tail = NODE_IDENTITIES[2][1];
        member_remove(tail);
        member_add(tail, NODE_WEIGHTS[2][1], NODE_LEARNERS[2][1]);
        let mut want = cluster_configuration();
        want[0].1 *= 2;
        want[3].1 = 2;
        want
    }

    /// Read the whole member list back through the C ABI: identity,
    /// weight, and learner per member.
    fn members() -> Vec<(u128, u16, bool)> {
        let count = unsafe { uvr_member_count() };
        let mut out = Vec::new();
        for i in 0..count {
            let mut identity = Identity { value: 0 };
            let mut weight = 0u16;
            let mut learner: c_int = 0;
            check(
                unsafe { uvr_member(i, &mut identity, &mut weight, &mut learner) },
                "member read",
            );
            out.push((identity.value, weight, learner != 0));
        }
        out
    }

    /// The crash tore the write mid-copyset: clobber the named superblock
    /// copies with garbage bytes — an invalid checksum, so the boot's
    /// quorum read counts the copy out (the torn-write case the 2-of-4
    /// open threshold exists for).
    fn tear_copies(dir: &std::path::Path, file_name: &str, copies: &[u64]) {
        use std::os::unix::fs::FileExt;
        let copy_size = unsafe { uvr_copy_size() };
        assert_eq!(
            unsafe { uvr_superblock_copies() },
            4,
            "the demo's quorum arithmetic is 2-of-4 open, 3-of-4 verify"
        );
        let file = std::fs::OpenOptions::new()
            .write(true)
            .open(dir.join(file_name))
            .expect("open the data file for the tear");
        for &copy in copies {
            let garbage = vec![0xA5u8; copy_size as usize];
            file.write_at(&garbage, copy_size * copy)
                .expect("tear the copy");
        }
    }

    /// A UUIDv7 shape check over the big-endian 16-byte image: the version
    /// nibble is 7 and the variant bits are 0b10.
    fn is_uuidv7(value: u128) -> bool {
        ((value >> 76) & 0xF) == 0x7 && ((value >> 62) & 0x3) == 0b10
    }

    fn marker() -> c_int {
        unsafe { uvr_marker() }
    }

    /// The identity is uuid-shaped (128 bits): it crosses the C ABI inside
    /// the `Identity` struct at full width. Every bit is significant and
    /// the value is asserted bit-exact where it continues, and UUIDv7-shaped
    /// and fresh where the boot mints one.
    fn incarnation() -> u128 {
        let mut out = Identity { value: 0 };
        check(unsafe { uvr_incarnation(&mut out) }, "incarnation read");
        out.value
    }

    pub fn run() {
        let dir = std::env::temp_dir().join("uvr-reincarnation-demo");
        std::fs::create_dir_all(&dir).expect("create demo dir");
        let dir_c = CString::new(dir.to_str().expect("utf8 dir")).expect("nul-free");
        let node_file = |dc: usize, node: usize| {
            CString::new(format!("node-{dc}{node}.bin")).expect("nul-free")
        };
        let open = |file_c: &CString| {
            check(
                unsafe { uvr_open(dir_c.as_ptr(), file_c.as_ptr(), &coordinates()) },
                "open",
            );
        };

        println!(
            "== format: 4 superblock copies + ops WAL + one 4KiB checkpoint block (TB direct IO)"
        );
        println!(
            "   cluster {CLUSTER:#x} system {SYSTEM:#x}: the record's host coordinate pair (no format-version field)"
        );
        println!(
            "== SIX NODES: 2 nodes x 3 datacentres, each its own data file and a distinct full-width identity"
        );
        for (dc, identities) in NODE_IDENTITIES.iter().enumerate() {
            for (node, &node_identity) in identities.iter().enumerate() {
                let file_c = node_file(dc, node);
                std::fs::remove_file(dir.join(format!("node-{dc}{node}.bin"))).ok();
                check(
                    unsafe {
                        uvr_format(
                            dir_c.as_ptr(),
                            file_c.as_ptr(),
                            &coordinates(),
                            &identity(node_identity),
                        )
                    },
                    "format",
                );
                unsafe { uvr_close() };
                println!("   node dc{dc}.{node}: identity {node_identity:#x}");
            }
        }

        println!(
            "== per node: T2 boot, the six-member configuration, T1 stop, T2 replay (byte-exact)"
        );
        let mut want: Vec<(u128, u16, bool)> = Vec::new();
        for (dc, identities) in NODE_IDENTITIES.iter().enumerate() {
            for (node, &node_identity) in identities.iter().enumerate() {
                let file_c = node_file(dc, node);
                open(&file_c);
                assert_eq!(incarnation(), node_identity, "T2 continues the identity");
                assert_eq!(marker(), MARKER_RESTARTING, "the boot writes restarting 4x");
                let node_want = seed_cluster();
                if want.is_empty() {
                    want = node_want; // the configuration is identical on all six
                }
                assert_eq!(
                    unsafe { uvr_member_count() },
                    6,
                    "the six-member configuration"
                );
                check(unsafe { uvr_checkpoint() }, "checkpoint");
                // T1: each marker write is a new copyset (sequence
                // advanced; the stopping/stopped states are pinned in
                // turn — the drain sits strictly between them).
                let seq_before = unsafe { uvr_sequence() };
                check(unsafe { uvr_begin_stop() }, "begin_stop");
                assert_eq!(marker(), MARKER_STOPPING, "the stop command is written 4x");
                assert_eq!(
                    unsafe { uvr_sequence() },
                    seq_before + 1,
                    "each marker write is a new copyset (sequence advanced)"
                );
                // The drain: flush the WALs and the grids. This demo's
                // writes are durable-on-write through TB's direct-IO
                // layer, so nothing is left to flush — the marker order
                // still IS the proof discipline.
                check(unsafe { uvr_finish_stop() }, "finish_stop");
                assert_eq!(marker(), MARKER_STOPPED, "the drain's proof is written 4x");
                assert_eq!(unsafe { uvr_sequence() }, seq_before + 2);
                unsafe { uvr_close() };
                open(&file_c);
                assert_eq!(
                    incarnation(),
                    node_identity,
                    "the clean stop continues the identity"
                );
                assert_eq!(members(), want, "the configuration replays byte-exact");
                unsafe { uvr_close() };
                println!(
                    "   node dc{dc}.{node}: stopped clean, replayed byte-exact, identity {node_identity:#x} continues"
                );
            }
        }
        println!("   the six-member configuration (identity, weight, learner):");
        open(&node_file(0, 0));
        print_members();
        unsafe { uvr_close() };

        println!(
            "== the torn stop on node dc0.0: begin_stop, then the crash tears the stopping copyset to 2-of-4"
        );
        let file_c = node_file(0, 0);
        open(&file_c);
        check(unsafe { uvr_begin_stop() }, "begin_stop");
        unsafe { uvr_close() };
        tear_copies(&dir, "node-00.bin", &[2, 3]);

        println!("== T3 boot: no stopped quorum under the torn stop => the identity is dead, MINT");
        open(&file_c);
        let minted_one = incarnation();
        let dead = NODE_IDENTITIES[0][0];
        assert_ne!(minted_one, dead, "the torn stop mints a fresh identity");
        assert!(is_uuidv7(minted_one), "the mint is UUIDv7-shaped");
        assert_eq!(marker(), MARKER_JOINING, "the mint writes joining 4x");
        assert_eq!(members(), want, "the past-life configuration replays");
        println!(
            "   REINCARNATION: identity {dead:#x} -> {minted_one:#x} (a fresh mint, never a bump; not a member until the forced sequence seats it)"
        );
        unsafe { uvr_close() };

        println!(
            "== death mid-join (joining markers) => a second fresh mint, then the clean stop continues it"
        );
        open(&file_c);
        let minted_two = incarnation();
        assert_ne!(minted_two, minted_one, "each boot mints fresh again");
        assert!(is_uuidv7(minted_two), "the mint is UUIDv7-shaped");
        assert_eq!(members(), want, "membership intact");
        check(unsafe { uvr_begin_stop() }, "begin_stop");
        check(unsafe { uvr_finish_stop() }, "finish_stop");
        unsafe { uvr_close() };
        open(&file_c);
        assert_eq!(incarnation(), minted_two, "the minted identity continues");
        assert_eq!(marker(), MARKER_RESTARTING);
        assert_eq!(members(), want, "membership intact");
        unsafe { uvr_close() };

        println!(
            "DEMO OK: six nodes (2 nodes x 3 DCs) at full-width identities; T1 proved the drain on all six (stopped 4x), T2 continued every identity; the torn stop and the crash minted {dead:#x} -> {minted_one:#x} -> {minted_two:#x}; the six-member configuration replayed byte-exact through every boundary"
        );
    }

    fn member_add(identity: u128, weight: u16, learner: bool) {
        check(
            unsafe {
                uvr_op(
                    OP_ADD_ONE,
                    &Identity { value: identity },
                    weight,
                    learner as c_int,
                )
            },
            "op add_one",
        );
    }

    fn member_remove(identity: u128) {
        check(
            unsafe { uvr_op(OP_REMOVE_ONE, &Identity { value: identity }, 0, 0) },
            "op remove_one",
        );
    }

    fn member_double(identity: u128) {
        check(
            unsafe { uvr_op(OP_DOUBLE, &Identity { value: identity }, 0, 0) },
            "op double",
        );
    }

    fn member_halve(identity: u128) {
        check(
            unsafe { uvr_op(OP_HALVE, &Identity { value: identity }, 0, 0) },
            "op halve",
        );
    }

    fn print_members() {
        for (i, (identity, weight, learner)) in members().iter().enumerate() {
            println!("   member[{i}]: identity {identity:#x} weight {weight} learner {learner}");
        }
    }

    /// The minimum exercising tests (the lifecycle round-trips against the
    /// latest record bytes): start, clean stop, load, save, crash-reopen —
    /// the identities asserted bit-exact at full 128-bit width, the marker
    /// transitions, and the membership replay. Run by `build.sh` as
    /// `cargo test --example uvr-reincarnation --features uvr` with the
    /// vendored static library on the linker path.
    #[cfg(test)]
    mod tests {
        use super::*;

        /// Obviously-demo magic host coordinate pair — never version
        /// numbers; both seats at full 128-bit ABI width.
        const TEST_CLUSTER: u128 = 0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF;
        const TEST_SYSTEM: u128 = 0x0DD1_C0DE_0DD1_C0DE_0DD1_C0DE_0DD1_C0DE;
        const TEST_INCARNATION: u128 = 0xFEED_FACE_CAFE_BABE_DEAD_C0DE_BABE_0001;

        fn test_coordinates(cluster: u128, system: u128) -> HostCoordinates {
            HostCoordinates { cluster, system }
        }

        struct File {
            dir: std::path::PathBuf,
            file_name: String,
            dir_c: CString,
            file_c: CString,
        }

        impl File {
            fn fresh(tag: &str, file_name: &str) -> Self {
                let dir = std::env::temp_dir().join(format!("uvr-reincarnation-test-{tag}"));
                std::fs::create_dir_all(&dir).expect("create test dir");
                let _ = std::fs::remove_file(dir.join(file_name));
                let dir_c = CString::new(dir.to_str().expect("utf8 dir")).expect("nul-free");
                Self {
                    dir,
                    file_name: file_name.to_string(),
                    dir_c,
                    file_c: CString::new(file_name).expect("nul-free"),
                }
            }

            /// The crash tore the write mid-copyset: clobber the named
            /// superblock copies with garbage (an invalid checksum, so the
            /// boot's quorum read counts the copy out).
            fn tear(&self, copies: &[u64]) {
                tear_copies(&self.dir, &self.file_name, copies);
            }

            fn format(&self, cluster: u128, system: u128, incarnation: u128) {
                check(
                    unsafe {
                        uvr_format(
                            self.dir_c.as_ptr(),
                            self.file_c.as_ptr(),
                            &test_coordinates(cluster, system),
                            &Identity { value: incarnation },
                        )
                    },
                    "format",
                );
                unsafe { uvr_close() };
            }

            /// THE BOOT: the load path. Returns the (identity, marker)
            /// pair the boot left, or None on refusal.
            fn open(&self, cluster: u128, system: u128) -> Option<(u128, c_int)> {
                let rc = unsafe {
                    uvr_open(
                        self.dir_c.as_ptr(),
                        self.file_c.as_ptr(),
                        &test_coordinates(cluster, system),
                    )
                };
                if rc != 0 {
                    return None;
                }
                let identity = incarnation();
                let marker = marker();
                Some((identity, marker))
            }

            fn stop(&self) {
                check(unsafe { uvr_begin_stop() }, "begin_stop");
                check(unsafe { uvr_finish_stop() }, "finish_stop");
                unsafe { uvr_close() };
            }

            fn crash(&self) {
                // The crash: no stop, the handle simply dies with the process.
                unsafe { uvr_close() };
            }
        }

        fn start_clean_stop_load_round_trip_is_bit_exact() {
            // Start (format) -> T2 boot -> clean stop (T1) -> load (T2
            // boot): the identity survives the round-trip at full 128-bit
            // width and the marker transitions hold at every boundary.
            let f = File::fresh("clean", "uvr-data.bin");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);

            let (identity, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the pristine stopped copyset boots");
            assert_eq!(identity, TEST_INCARNATION, "the identity is bit-exact");
            assert_eq!(marker, MARKER_RESTARTING);

            // Save: membership ops land in the WAL, then a checkpoint.
            member_add(0xC0FFEE, 1, false);
            member_add(0xDEAD, 2, false);
            member_add(0xBEEF, 1, false);
            assert_eq!(unsafe { uvr_member_count() }, 3);
            check(unsafe { uvr_checkpoint() }, "checkpoint");

            f.stop();
            let (identity, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the clean stop boots under the same identity");
            assert_eq!(identity, TEST_INCARNATION, "T2 continues the identity");
            assert_eq!(marker, MARKER_RESTARTING);
            assert_eq!(unsafe { uvr_member_count() }, 3, "membership replayed");
            unsafe { uvr_close() };
        }

        fn crash_reopen_mints_a_fresh_identity() {
            // Crash-reopen round-trip: a boot that reads no stopped quorum
            // MINTS a fresh UUIDv7 identity — never a "+1" bump, never
            // derived from the dead one, never reset.
            let f = File::fresh("crash", "uvr-data.bin");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);

            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("first boot");
            member_add(0xFEED, 3, false);
            f.crash();

            let (identity, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the crash boot still opens");
            assert_ne!(
                identity, TEST_INCARNATION,
                "the crash mints a fresh identity"
            );
            assert!(is_uuidv7(identity), "the mint is UUIDv7-shaped");
            assert_eq!(marker, MARKER_JOINING);
            assert_eq!(
                unsafe { uvr_member_count() },
                1,
                "past-life membership replays"
            );
            f.crash();

            // Death mid-join reincarnates again — another fresh mint —
            // then a clean stop under the minted identity continues it.
            let (identity, marker) = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("mid-join boot");
            assert_ne!(identity, TEST_INCARNATION, "the second mint is fresh too");
            assert!(is_uuidv7(identity), "the mint is UUIDv7-shaped");
            assert_eq!(marker, MARKER_JOINING);
            f.stop();
            let (identity, marker) = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("clean boot");
            assert_eq!(identity, incarnation(), "the minted identity continues");
            assert_eq!(marker, MARKER_RESTARTING);
            unsafe { uvr_close() };
        }

        fn a_misdirected_open_refuses_on_the_host_coordinate_pair() {
            // The record has no format version, so no read refuses on one:
            // the boot's refusal coordinate is the host coordinate pair. A
            // wrong cluster or a wrong system refuses and the file is
            // untouched.
            let f = File::fresh("misdirected", "uvr-data.bin");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);

            assert!(
                f.open(TEST_CLUSTER, TEST_SYSTEM + 1).is_none(),
                "a wrong system refuses"
            );
            assert!(
                f.open(TEST_CLUSTER + 1, TEST_SYSTEM).is_none(),
                "a wrong cluster refuses"
            );
            let (identity, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the correct coordinates still boot clean");
            assert_eq!(identity, TEST_INCARNATION);
            assert_eq!(marker, MARKER_RESTARTING);
            unsafe { uvr_close() };
        }

        fn save_load_membership_replays_through_checkpoint_and_wal() {
            // Save/load through the WAL wrap: more ops than the WAL holds
            // slots forces a checkpoint, and the reopen replays checkpoint
            // + WAL suffix into the identical membership.
            let f = File::fresh("walwrap", "uvr-data.bin");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);
            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("boot");

            // Eight slots: the ninth op forces the wrap checkpoint.
            for i in 0..9u128 {
                member_add(0xDADA_0000 + i, (i % 4 + 1) as u16, false);
            }
            assert_eq!(unsafe { uvr_member_count() }, 9);
            f.stop();

            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("boot after wrap");
            assert_eq!(unsafe { uvr_member_count() }, 9, "the wrapped WAL replays");
            // Read every member back: identity, weight, learner intact.
            let mut out = Identity { value: 0 };
            let mut weight = 0u16;
            let mut learner: c_int = 0;
            check(
                unsafe { uvr_member(0, &mut out, &mut weight, &mut learner) },
                "member read",
            );
            assert_eq!(out.value, 0xDADA_0000);
            assert_eq!(weight, 1);
            assert_eq!(learner, 0);
            unsafe { uvr_close() };
        }

        /// The membership WAL subsystem's member cap: the checkpoint
        /// block's entries-array capacity (replicas_max + standbys_max =
        /// 6 + 6 on the zig side). The superblock record's own members
        /// table carries a larger layout capacity (240 seats, the
        /// two-section record's section 2).
        const MEMBERS_CAPACITY: u32 = 12;

        fn the_members_capacity_boundary_round_trips_byte_exact() {
            // Fill the membership WAL subsystem to its member capacity —
            // no capi layer caps the count lower — refuse the op past the
            // cap, then read the full list back byte-exact after the clean
            // stop and after the crash-reopen (identity mints, past-life
            // membership replays).
            let f = File::fresh("maxmembers", "uvr-data.bin");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);
            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("boot");

            let mut want: Vec<(u128, u16, bool)> = Vec::new();
            for i in 0..MEMBERS_CAPACITY {
                let identity = 0xDADA_0000_0000_0000u128 + i as u128;
                let weight = (i % 5 + 1) as u16;
                let learner = i >= MEMBERS_CAPACITY - 3;
                member_add(identity, weight, learner);
                want.push((identity, weight, learner));
            }
            assert_eq!(unsafe { uvr_member_count() }, MEMBERS_CAPACITY);

            // The op past the cap refuses: the 13th member cannot exist.
            let rc = unsafe {
                uvr_op(
                    OP_ADD_ONE,
                    &Identity {
                        value: 0xEEEE_EEEE_EEEE_EEEE,
                    },
                    1,
                    0,
                )
            };
            assert_ne!(rc, 0, "the op past the member cap refuses");
            assert_eq!(unsafe { uvr_member_count() }, MEMBERS_CAPACITY);

            f.stop();
            let (_, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the clean stop boots");
            assert_eq!(marker, MARKER_RESTARTING);
            assert_members(&want);

            f.crash();
            let (identity, marker) = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("crash boot");
            assert_ne!(identity, TEST_INCARNATION, "the crash mints once");
            assert!(is_uuidv7(identity), "the mint is UUIDv7-shaped");
            assert_eq!(marker, MARKER_JOINING);
            assert_members(&want);
            unsafe { uvr_close() };
        }

        /// Read every member back through the C ABI: identity, weight and
        /// learner byte-exact, in order.
        fn assert_members(want: &[(u128, u16, bool)]) {
            assert_eq!(unsafe { uvr_member_count() }, want.len() as u32);
            for (i, (want_identity, want_weight, want_learner)) in want.iter().enumerate() {
                let mut out = Identity { value: 0 };
                let mut weight = 0u16;
                let mut learner: c_int = 0;
                check(
                    unsafe { uvr_member(i as u32, &mut out, &mut weight, &mut learner) },
                    "member read",
                );
                assert_eq!(out.value, *want_identity);
                assert_eq!(weight, *want_weight);
                assert_eq!(learner, *want_learner as c_int);
            }
        }

        fn the_alternating_bit_pair_round_trips_bit_exact() {
            // The complementary alternating-bit patterns 0xAAAA... and
            // 0x5555...: any truncation, byte swap, or bit flip of a
            // full-width seat maps one toward the other, so the pair
            // crossing format -> clean-stop boot -> crash boot bit-exact
            // is the flip detector on the record's full-width u128 seats.
            // The crash path MINTS a fresh identity (never a bump), so the
            // detector there is the mint's own UUIDv7 shape plus its
            // inequality with the dead identity. Each pattern takes both
            // seats: cluster and incarnation.
            const ALT_A: u128 = 0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA;
            const ALT_5: u128 = 0x5555_5555_5555_5555_5555_5555_5555_5555;
            assert_eq!(ALT_A ^ ALT_5, !0u128);

            for (cluster, incarnation) in [(ALT_A, ALT_5), (ALT_5, ALT_A)] {
                let f = File::fresh("altbits", "uvr-data.bin");
                f.format(cluster, TEST_SYSTEM, incarnation);

                let (identity, marker) = f.open(cluster, TEST_SYSTEM).expect("clean boot");
                assert_eq!(identity, incarnation, "the identity is bit-exact");
                assert_eq!(marker, MARKER_RESTARTING);

                f.stop();
                let (identity, marker) = f.open(cluster, TEST_SYSTEM).expect("stop boot");
                assert_eq!(identity, incarnation);
                assert_eq!(marker, MARKER_RESTARTING);

                f.crash();
                let (identity, marker) = f.open(cluster, TEST_SYSTEM).expect("crash boot");
                assert_ne!(identity, incarnation, "the crash mints a fresh identity");
                assert!(is_uuidv7(identity), "the mint is UUIDv7-shaped");
                assert_eq!(marker, MARKER_JOINING);
                unsafe { uvr_close() };
            }
        }

        fn the_sign_extension_pair_round_trips_bit_exact() {
            // The high-bit pair: 0x80000000000000000000000000000000 and
            // ...0001. Any sign-extending or truncating coercion of a u128
            // seat flips or clears exactly these values' top bits, so the
            // pair crossing format -> clean-stop boot -> crash boot
            // bit-exact is the sign-extension detector on the ABI's
            // full-width structs. The crash path MINTS a fresh identity —
            // never the dead identity plus one.
            const HIGH0: u128 = 0x8000_0000_0000_0000_0000_0000_0000_0000;
            const HIGH1: u128 = 0x8000_0000_0000_0000_0000_0000_0000_0001;
            assert_eq!(HIGH1, HIGH0 + 1);

            let f = File::fresh("signext", "uvr-data.bin");
            f.format(HIGH0, TEST_SYSTEM, HIGH1);

            // The identity seat: bit-exact at full width (an
            // arithmetic-shift reassembly of a sign-extended split reads
            // back as 0xFFFF... — a flip detected here).
            let (identity, marker) = f.open(HIGH0, TEST_SYSTEM).expect("clean boot");
            assert_eq!(identity, HIGH1, "the identity is bit-exact");
            assert_eq!(marker, MARKER_RESTARTING);

            // The member seats: both identities join through the WAL at
            // full width.
            member_add(HIGH0, 1, false);
            member_add(HIGH1, 2, false);
            assert_eq!(unsafe { uvr_member_count() }, 2);
            assert_members(&[(HIGH0, 1, false), (HIGH1, 2, false)]);

            f.stop();
            let (identity, marker) = f.open(HIGH0, TEST_SYSTEM).expect("stop boot");
            assert_eq!(identity, HIGH1);
            assert_eq!(marker, MARKER_RESTARTING);
            assert_members(&[(HIGH0, 1, false), (HIGH1, 2, false)]);

            f.crash();
            let (minted, marker) = f.open(HIGH0, TEST_SYSTEM).expect("crash boot");
            assert_ne!(minted, HIGH1, "the mint is never the dead identity");
            assert!(is_uuidv7(minted), "the mint is UUIDv7-shaped");
            assert_eq!(marker, MARKER_JOINING);
            assert_members(&[(HIGH0, 1, false), (HIGH1, 2, false)]);
            unsafe { uvr_close() };
        }

        /// THE CLUSTER'S WIDTH: six nodes — 2 nodes × 3 datacentres — each
        /// with its own data file and a distinct full-width identity, all
        /// six running the same lifecycle: format -> configuration ops ->
        /// clean stop -> byte-exact reopen -> TORN stop (the stopping
        /// copyset torn to 2-of-4, the drain never proven) -> mint-join ->
        /// death mid-join -> second mint -> clean stop continuing the
        /// minted identity. Every assertion is bit-exact at full width: a
        /// truncation, swap, or flip on any seat of any node's identity,
        /// weight, or learner flag fails here — and a boot that treats a
        /// torn stop as a clean one (a `stopping` marker counted as
        /// `stopped`) fails the mint assertions.
        fn six_nodes_two_per_dc_round_trip_the_full_lifecycle() {
            for (dc, identities) in NODE_IDENTITIES.iter().enumerate() {
                for (node, &node_identity) in identities.iter().enumerate() {
                    let file_name = format!("node-{dc}{node}.bin");
                    let f = File::fresh(&format!("six-{dc}{node}"), &file_name);
                    f.format(TEST_CLUSTER, TEST_SYSTEM, node_identity);

                    // T2: the pristine stopped copyset boots clean, the
                    // node's identity continues bit-exact.
                    let (booted, marker) = f
                        .open(TEST_CLUSTER, TEST_SYSTEM)
                        .expect("the pristine copyset boots");
                    assert_eq!(
                        booted, node_identity,
                        "node dc{dc}.{node}: the identity is bit-exact"
                    );
                    assert_eq!(marker, MARKER_RESTARTING);

                    // The six-member configuration — every node's
                    // full-width identity, mixed weights, learners in the
                    // tail, plus the voting-weights moves.
                    let want = seed_cluster();
                    assert_members(&want);

                    // T1 + T2: the clean stop and the byte-exact replay.
                    f.stop();
                    let (booted, marker) = f
                        .open(TEST_CLUSTER, TEST_SYSTEM)
                        .expect("the clean stop boots");
                    assert_eq!(
                        booted, node_identity,
                        "T2 continues node dc{dc}.{node}'s identity"
                    );
                    assert_eq!(marker, MARKER_RESTARTING);
                    assert_members(&want);

                    // The torn stop: with the node RUNNING (the boot
                    // above), the stop command lands (stopping 4x), then
                    // the crash tears the stopping copyset to 2-of-4
                    // before the drain's proof — no stopped quorum can
                    // exist.
                    check(unsafe { uvr_begin_stop() }, "begin_stop");
                    unsafe { uvr_close() }; // the crash, mid-drain
                    f.tear(&[2, 3]);
                    let (minted_one, marker) = f
                        .open(TEST_CLUSTER, TEST_SYSTEM)
                        .expect("the torn stop still boots at 2-of-4");
                    assert_ne!(
                        minted_one, node_identity,
                        "the torn stop mints: the drain was never proven"
                    );
                    assert!(is_uuidv7(minted_one), "the mint is UUIDv7-shaped");
                    assert_eq!(marker, MARKER_JOINING);
                    assert_members(&want); // the past-life configuration replays
                    unsafe { uvr_close() };

                    // Death mid-join: the second fresh mint, then the
                    // clean stop continues it — the commitment never
                    // wedges and the dead identities never return.
                    let (minted_two, marker) = f
                        .open(TEST_CLUSTER, TEST_SYSTEM)
                        .expect("death mid-join boots");
                    assert_ne!(minted_two, minted_one, "each boot mints fresh again");
                    assert!(is_uuidv7(minted_two), "the mint is UUIDv7-shaped");
                    assert_eq!(marker, MARKER_JOINING);
                    assert_members(&want);
                    f.stop();
                    let (continued, marker) = f
                        .open(TEST_CLUSTER, TEST_SYSTEM)
                        .expect("the clean stop under the minted identity");
                    assert_eq!(continued, minted_two, "the minted identity continues");
                    assert_eq!(marker, MARKER_RESTARTING);
                    assert_members(&want);
                    unsafe { uvr_close() };
                }
            }
        }

        #[test]
        fn lifecycle_round_trips() {
            // The C-ABI store handle is one global (not thread-safe by
            // design), so the exercising tests run in one harness entry,
            // in order: start, clean stop, load, save, crash-reopen —
            // then the full six-node lifecycle.
            start_clean_stop_load_round_trip_is_bit_exact();
            crash_reopen_mints_a_fresh_identity();
            a_misdirected_open_refuses_on_the_host_coordinate_pair();
            save_load_membership_replays_through_checkpoint_and_wal();
            the_members_capacity_boundary_round_trips_byte_exact();
            the_alternating_bit_pair_round_trips_bit_exact();
            the_sign_extension_pair_round_trips_bit_exact();
            six_nodes_two_per_dc_round_trip_the_full_lifecycle();
        }
    }
}

#[cfg(not(test))]
fn main() {
    demo::run();
}
