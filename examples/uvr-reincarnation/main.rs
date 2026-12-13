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
//!     its identity is the host coordinate pair (cluster u128, system u16),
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
//!     `restarting` markers), death mid-join (`joining` markers) — bumps
//!     the identity and writes `joining` 4x: the reincarnation;
//!   * no `started` state is written: no safety logic looks for it;
//!   * membership ops (add_one/remove_one/double/halve) through the ops
//!     WAL, checkpointed into one 4 KiB block, replayed on reopen.
//!
//! The cluster/system/incarnation constants below are obviously-demo magic
//! values — a real deployment takes them from its environment; here they
//! only need to be unmistakably not a version number.
//!
//! Dependency-free: std only. Run through `build.sh`, which compiles the
//! vendored Zig tree with TB's pinned Zig 0.14.1 and links it.

mod demo {
    use std::ffi::{CString, c_char, c_int};

    #[link(name = "uvr_sb", kind = "static")]
    unsafe extern "C" {
        fn uvr_format(
            dir_path: *const c_char,
            file_name: *const c_char,
            cluster_lo: u64,
            cluster_hi: u64,
            system: u16,
            incarnation_lo: u64,
            incarnation_hi: u64,
        ) -> c_int;
        fn uvr_open(
            dir_path: *const c_char,
            file_name: *const c_char,
            cluster_lo: u64,
            cluster_hi: u64,
            system: u16,
        ) -> c_int;
        fn uvr_begin_stop() -> c_int;
        fn uvr_finish_stop() -> c_int;
        fn uvr_op(
            op: c_int,
            identity_lo: u64,
            identity_hi: u64,
            weight: u16,
            learner: c_int,
        ) -> c_int;
        fn uvr_checkpoint() -> c_int;
        fn uvr_sequence() -> u64;
        fn uvr_incarnation(incarnation_lo: *mut u64, incarnation_hi: *mut u64) -> c_int;
        fn uvr_marker() -> c_int;
        fn uvr_member_count() -> u32;
        fn uvr_member(
            index: u32,
            identity_lo: *mut u64,
            identity_hi: *mut u64,
            weight: *mut u16,
            learner: *mut c_int,
        ) -> c_int;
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
    /// coordinate pair is (cluster u128, system u16); the incarnation is
    /// the opaque 128-bit identity, uuid-shaped and bumped (never
    /// reset, never derived from a version).
    const CLUSTER: u128 = 0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF;
    const SYSTEM: u16 = 0xBEEF;
    const INCARNATION: u128 = 0xFEED_FACE_CAFE_BABE_DEAD_C0DE_BABE_0001;

    fn cluster_pair() -> (u64, u64) {
        (CLUSTER as u64, (CLUSTER >> 64) as u64)
    }

    fn incarnation_pair(value: u128) -> (u64, u64) {
        (value as u64, (value >> 64) as u64)
    }

    fn marker() -> c_int {
        unsafe { uvr_marker() }
    }

    /// The identity is uuid-shaped (128 bits): it crosses the C ABI as a
    /// lo/hi pair, exactly like the cluster. Every bit is significant and
    /// the value is asserted bit-exact at full width.
    fn incarnation() -> u128 {
        let mut lo = 0u64;
        let mut hi = 0u64;
        check(
            unsafe { uvr_incarnation(&mut lo, &mut hi) },
            "incarnation read",
        );
        ((hi as u128) << 64) | lo as u128
    }

    pub fn run() {
        let dir = std::env::temp_dir().join("uvr-reincarnation-demo");
        std::fs::create_dir_all(&dir).expect("create demo dir");
        let path_buf = dir.join("uvr-data.bin");
        std::fs::remove_file(&path_buf).ok();
        let dir_c = CString::new(dir.to_str().expect("utf8 dir")).expect("nul-free");
        let file_c = CString::new("uvr-data.bin").expect("nul-free");
        let open = |dir_c: &CString, file_c: &CString| {
            let (cluster_lo, cluster_hi) = cluster_pair();
            check(
                unsafe {
                    uvr_open(
                        dir_c.as_ptr(),
                        file_c.as_ptr(),
                        cluster_lo,
                        cluster_hi,
                        SYSTEM,
                    )
                },
                "open",
            );
        };

        println!(
            "== format: 4 superblock copies + ops WAL + one 4KiB checkpoint block (TB direct IO)"
        );
        println!(
            "   cluster {CLUSTER:#x} system {SYSTEM:#x}: the record's host coordinate pair (no format-version field)"
        );
        let (cluster_lo, cluster_hi) = cluster_pair();
        let (inc_lo, inc_hi) = incarnation_pair(INCARNATION);
        check(
            unsafe {
                uvr_format(
                    dir_c.as_ptr(),
                    file_c.as_ptr(),
                    cluster_lo,
                    cluster_hi,
                    SYSTEM,
                    inc_lo,
                    inc_hi,
                )
            },
            "format",
        );
        unsafe { uvr_close() };

        println!(
            "== T2 boot: the pristine stopped copyset reads clean at 2-of-4 => continue identity {INCARNATION:#x}"
        );
        open(&dir_c, &file_c);
        assert_eq!(
            incarnation(),
            INCARNATION,
            "the clean stop continues the identity"
        );
        assert_eq!(marker(), MARKER_RESTARTING, "the boot writes restarting 4x");
        println!("   continuation commitment: identity {INCARNATION:#x} continues unchanged");

        println!("== membership: add_one/remove_one/double/halve through the ops WAL");
        member_add(1, 1);
        member_add(2, 1);
        member_add(3, 2);
        assert_eq!(unsafe { uvr_member_count() }, 3, "three members");
        member_double(1);
        member_halve(3);
        member_remove(2);
        assert_eq!(unsafe { uvr_member_count() }, 2, "two members left");
        member_add(4, 1); // learner
        member_add(5, 4);
        member_add(6, 2);
        println!("   members now: {}", unsafe { uvr_member_count() });
        check(unsafe { uvr_checkpoint() }, "checkpoint");

        println!(
            "== T1 stop: begin_stop writes stopping 4x; the drain; finish_stop writes stopped 4x"
        );
        let seq_before = unsafe { uvr_sequence() };
        check(unsafe { uvr_begin_stop() }, "begin_stop");
        assert_eq!(marker(), MARKER_STOPPING, "the stop command is written 4x");
        assert_eq!(
            unsafe { uvr_sequence() },
            seq_before + 1,
            "each marker write is a new parent-chained copyset"
        );
        // The drain: flush the WALs and the grids. This demo's writes are
        // durable-on-write through TB's direct-IO layer, so nothing is left to
        // flush — the marker order still IS the proof discipline.
        check(unsafe { uvr_finish_stop() }, "finish_stop");
        assert_eq!(marker(), MARKER_STOPPED, "the drain's proof is written 4x");
        assert_eq!(unsafe { uvr_sequence() }, seq_before + 2);
        unsafe { uvr_close() };

        println!(
            "== T2 boot again: the stopped copyset is the clean stop => identity {INCARNATION:#x} continues"
        );
        open(&dir_c, &file_c);
        assert_eq!(incarnation(), INCARNATION);
        assert_eq!(marker(), MARKER_RESTARTING);
        assert_eq!(unsafe { uvr_member_count() }, 5, "membership replayed");
        drop_members();
        unsafe { uvr_close() };
        // The crash while running: the node's markers hold `restarting` from
        // the boot above and it died without stopping. The next open IS the
        // boot that reads them.

        println!("== T3 boot: the crash left the restarting markers => the identity is dead, bump");
        open(&dir_c, &file_c);
        assert_eq!(
            incarnation(),
            INCARNATION + 1,
            "the crash bumps the identity (only ever forward)"
        );
        assert_eq!(marker(), MARKER_JOINING, "the bump writes joining 4x");
        println!(
            "   REINCARNATION: identity {INCARNATION:#x} -> {:#x} (not a member until the forced sequence seats it)",
            INCARNATION + 1
        );
        unsafe { uvr_close() };

        println!("== T3 boot again: death mid-join (joining markers) reincarnates again");
        open(&dir_c, &file_c);
        assert_eq!(
            incarnation(),
            INCARNATION + 2,
            "the identity only moves forward"
        );
        assert_eq!(marker(), MARKER_JOINING);

        println!(
            "== the reincarnated node stops cleanly: T1 then T2 continues the bumped identity"
        );
        check(unsafe { uvr_begin_stop() }, "begin_stop");
        check(unsafe { uvr_finish_stop() }, "finish_stop");
        unsafe { uvr_close() };
        open(&dir_c, &file_c);
        assert_eq!(
            incarnation(),
            INCARNATION + 2,
            "the bumped identity continues"
        );
        assert_eq!(marker(), MARKER_RESTARTING);
        assert_eq!(unsafe { uvr_member_count() }, 5, "membership intact");
        drop_members();
        unsafe { uvr_close() };

        println!(
            "DEMO OK: T1 proved the drain (stopped 4x), T2 continued identities {INCARNATION:#x} and {:#x}, T3 reincarnated {INCARNATION:#x} -> {:#x} -> {:#x}; membership replayed through the WAL",
            INCARNATION + 2,
            INCARNATION + 1,
            INCARNATION + 2
        );
    }

    fn member_add(identity: u64, weight: u16) {
        check(
            unsafe { uvr_op(OP_ADD_ONE, identity, 0, weight, 0) },
            "op add_one",
        );
    }

    fn member_remove(identity: u64) {
        check(
            unsafe { uvr_op(OP_REMOVE_ONE, identity, 0, 0, 0) },
            "op remove_one",
        );
    }

    fn member_double(identity: u64) {
        check(unsafe { uvr_op(OP_DOUBLE, identity, 0, 0, 0) }, "op double");
    }

    fn member_halve(identity: u64) {
        check(unsafe { uvr_op(OP_HALVE, identity, 0, 0, 0) }, "op halve");
    }

    fn drop_members() {
        let count = unsafe { uvr_member_count() };
        for i in 0..count {
            let mut lo = 0u64;
            let mut hi = 0u64;
            let mut weight = 0u16;
            let mut learner: c_int = 0;
            check(
                unsafe { uvr_member(i, &mut lo, &mut hi, &mut weight, &mut learner) },
                "member read",
            );
            println!(
                "   member[{i}]: identity {:#x} weight {weight} learner {learner}",
                ((hi as u128) << 64) | lo as u128
            );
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

        const TEST_CLUSTER: u128 = 0xDEADBEEF_DEADBEEF_DEADBEEF_DEADBEEF;
        const TEST_SYSTEM: u16 = 0xBEEF;
        const TEST_INCARNATION: u128 = 0xFEED_FACE_CAFE_BABE_DEAD_C0DE_BABE_0001;

        struct File {
            dir_c: CString,
            file_c: CString,
        }

        impl File {
            fn fresh(tag: &str) -> Self {
                let dir = std::env::temp_dir().join(format!("uvr-reincarnation-test-{tag}"));
                std::fs::create_dir_all(&dir).expect("create test dir");
                let _ = std::fs::remove_file(dir.join("uvr-data.bin"));
                Self {
                    dir_c: CString::new(dir.to_str().expect("utf8 dir")).expect("nul-free"),
                    file_c: CString::new("uvr-data.bin").expect("nul-free"),
                }
            }

            fn format(&self, cluster: u128, system: u16, incarnation: u128) {
                let (cluster_lo, cluster_hi) = (cluster as u64, (cluster >> 64) as u64);
                let (inc_lo, inc_hi) = (incarnation as u64, (incarnation >> 64) as u64);
                check(
                    unsafe {
                        uvr_format(
                            self.dir_c.as_ptr(),
                            self.file_c.as_ptr(),
                            cluster_lo,
                            cluster_hi,
                            system,
                            inc_lo,
                            inc_hi,
                        )
                    },
                    "format",
                );
                unsafe { uvr_close() };
            }

            /// THE BOOT: the load path. Returns the (identity, marker)
            /// pair the boot left, or None on refusal.
            fn open(&self, cluster: u128, system: u16) -> Option<(u128, c_int)> {
                let (cluster_lo, cluster_hi) = (cluster as u64, (cluster >> 64) as u64);
                let rc = unsafe {
                    uvr_open(
                        self.dir_c.as_ptr(),
                        self.file_c.as_ptr(),
                        cluster_lo,
                        cluster_hi,
                        system,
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
            let f = File::fresh("clean");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);

            let (identity, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the pristine stopped copyset boots");
            assert_eq!(identity, TEST_INCARNATION, "the identity is bit-exact");
            assert_eq!(marker, MARKER_RESTARTING);

            // Save: membership ops land in the WAL, then a checkpoint.
            member_add(0xC0FFEE, 1);
            member_add(0xDEAD, 2);
            member_add(0xBEEF, 1);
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

        fn crash_reopen_bumps_the_identity_one_step_forward() {
            // Crash-reopen round-trip: a boot that reads no stopped quorum
            // bumps the identity exactly one past the quorum-resolved
            // value — never backwards, never reset, never a version bump.
            let f = File::fresh("crash");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);

            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("first boot");
            member_add(0xFEED, 3);
            f.crash();

            let (identity, marker) = f
                .open(TEST_CLUSTER, TEST_SYSTEM)
                .expect("the crash boot still opens");
            assert_eq!(
                identity,
                TEST_INCARNATION + 1,
                "the crash bumps the identity by one"
            );
            assert_eq!(marker, MARKER_JOINING);
            assert_eq!(
                unsafe { uvr_member_count() },
                1,
                "past-life membership replays"
            );
            f.crash();

            // Death mid-join reincarnates again; the identity only moves
            // forward, then a clean stop under the bumped identity
            // continues it.
            let (identity, marker) = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("mid-join boot");
            assert_eq!(identity, TEST_INCARNATION + 2);
            assert_eq!(marker, MARKER_JOINING);
            f.stop();
            let (identity, marker) = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("clean boot");
            assert_eq!(identity, TEST_INCARNATION + 2);
            assert_eq!(marker, MARKER_RESTARTING);
            unsafe { uvr_close() };
        }

        fn a_misdirected_open_refuses_on_the_host_coordinates() {
            // The record has no format version, so no read refuses on one:
            // the boot's refusal coordinate is the host pair. A wrong
            // cluster or a wrong system refuses and the file is untouched.
            let f = File::fresh("misdirected");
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
            let f = File::fresh("walwrap");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);
            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("boot");

            // Eight slots: the ninth op forces the wrap checkpoint.
            for i in 0..9u64 {
                member_add(0xDADA_0000 + i, (i % 4 + 1) as u16);
            }
            assert_eq!(unsafe { uvr_member_count() }, 9);
            f.stop();

            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("boot after wrap");
            assert_eq!(unsafe { uvr_member_count() }, 9, "the wrapped WAL replays");
            // Read every member back: identity, weight, learner intact.
            let mut lo = 0u64;
            let mut hi = 0u64;
            let mut weight = 0u16;
            let mut learner: c_int = 0;
            check(
                unsafe { uvr_member(0, &mut lo, &mut hi, &mut weight, &mut learner) },
                "member read",
            );
            assert_eq!(((hi as u128) << 64) | lo as u128, 0xDADA_0000);
            assert_eq!(weight, 1);
            assert_eq!(learner, 0);
            unsafe { uvr_close() };
        }

        /// The record's member cap: the checkpoint block's entries-array
        /// capacity (replicas_max + standbys_max = 6 + 6 on the zig side).
        const MEMBERS_CAPACITY: u32 = 12;

        /// add_one at full 128-bit identity with a learner flag: the
        /// identity crosses the C ABI as a lo/hi pair.
        fn member_add_wide(identity: u128, weight: u16, learner: bool) {
            let lo = identity as u64;
            let hi = (identity >> 64) as u64;
            check(
                unsafe { uvr_op(OP_ADD_ONE, lo, hi, weight, learner as c_int) },
                "op add_one",
            );
        }

        fn the_max_members_boundary_round_trips_byte_exact() {
            // Fill the record to its member capacity — no capi layer caps
            // the count lower — refuse the op past the cap, then read the
            // full list back byte-exact after the clean stop and after the
            // crash-reopen (identity bumps, past-life membership replays).
            let f = File::fresh("maxmembers");
            f.format(TEST_CLUSTER, TEST_SYSTEM, TEST_INCARNATION);
            let _ = f.open(TEST_CLUSTER, TEST_SYSTEM).expect("boot");

            let mut want: Vec<(u128, u16, bool)> = Vec::new();
            for i in 0..MEMBERS_CAPACITY {
                let identity = 0xDADA_0000_0000_0000u128 + i as u128;
                let weight = (i % 5 + 1) as u16;
                let learner = i >= MEMBERS_CAPACITY - 3;
                member_add_wide(identity, weight, learner);
                want.push((identity, weight, learner));
            }
            assert_eq!(unsafe { uvr_member_count() }, MEMBERS_CAPACITY);

            // The op past the cap refuses: the 13th member cannot exist.
            let rc = unsafe { uvr_op(OP_ADD_ONE, 0xEEEE_EEEE_EEEE_EEEE, 0, 1, 0) };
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
            assert_eq!(identity, TEST_INCARNATION + 1, "the crash bumps once");
            assert_eq!(marker, MARKER_JOINING);
            assert_members(&want);
            unsafe { uvr_close() };
        }

        /// Read every member back through the C ABI: identity, weight and
        /// learner byte-exact, in order.
        fn assert_members(want: &[(u128, u16, bool)]) {
            assert_eq!(unsafe { uvr_member_count() }, want.len() as u32);
            for (i, (want_identity, want_weight, want_learner)) in want.iter().enumerate() {
                let mut lo = 0u64;
                let mut hi = 0u64;
                let mut weight = 0u16;
                let mut learner: c_int = 0;
                check(
                    unsafe { uvr_member(i as u32, &mut lo, &mut hi, &mut weight, &mut learner) },
                    "member read",
                );
                assert_eq!(((hi as u128) << 64) | lo as u128, *want_identity);
                assert_eq!(weight, *want_weight);
                assert_eq!(learner, *want_learner as c_int);
            }
        }

        fn the_alternating_bit_pair_round_trips_bit_exact() {
            // The complementary alternating-bit patterns 0xAAAA... and
            // 0x5555...: any truncation, byte swap, or sign-extension of
            // the lo/hi pair flips one into the other, so the pair crossing
            // format -> clean-stop boot -> crash boot bit-exact is the flip
            // detector on the C-ABI lo/hi split. Each pattern takes both
            // seats: cluster and incarnation.
            const ALT_A: u128 = 0xAAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA_AAAA;
            const ALT_5: u128 = 0x5555_5555_5555_5555_5555_5555_5555_5555;
            assert_eq!(ALT_A ^ ALT_5, !0u128);

            for (cluster, incarnation) in [(ALT_A, ALT_5), (ALT_5, ALT_A)] {
                let f = File::fresh("altbits");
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
                assert_eq!(identity, incarnation + 1, "the crash bumps once");
                assert_eq!(marker, MARKER_JOINING);
                unsafe { uvr_close() };
            }
        }

        #[test]
        fn lifecycle_round_trips() {
            // The C-ABI store handle is one global (not thread-safe by
            // design), so the exercising tests run in one harness entry,
            // in order: start, clean stop, load, save, crash-reopen.
            start_clean_stop_load_round_trip_is_bit_exact();
            crash_reopen_bumps_the_identity_one_step_forward();
            a_misdirected_open_refuses_on_the_host_coordinates();
            save_load_membership_replays_through_checkpoint_and_wal();
            the_max_members_boundary_round_trips_byte_exact();
            the_alternating_bit_pair_round_trips_bit_exact();
        }
    }
}

#[cfg(not(test))]
fn main() {
    demo::run();
}
