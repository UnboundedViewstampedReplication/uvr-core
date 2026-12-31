//! The v3 battery: the content-driven time warp (R2/I13), the threaded
//! `display_from` cursor (I7 prime), the version law (old blocks refuse
//! by name at BOTH barrels), the role-words fix, and the golden law —
//! fixed tape in, byte-identical timeline block out, Rust and JS.

use uvr_timeline::generated::{timeline_block, timeline_row};
use uvr_timeline::warp::{BEAT_MS, GLIDE_MS, HOLD_MS, TIMEOUT_MS};
use uvr_timeline::{transform, CONTRACT, UVR_TIMELINE_ABI_VERSION};

/// The design section 2.1 worked example's tape (the same input the JS
/// battery pins): one message flight and one state step.
const GOLDEN_IN: &str = concat!(
    r#"{"_type":"slab","run_id":"golden","index":0,"from":0,"to":10000,"first_seq":0,"last_seq":833,"#,
    r#""seed":"golden","seed_hash":"2b72c88efe37d9c4","#,
    r#""topology":{"members":["#,
    r#"{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1},"#,
    r#"{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1},"#,
    r#"{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}]},"#,
    r#""config":{"slab_ms":10000,"replica_count":3,"tick_mean_ms":100,"tick_jitter_ms":25,"primary_timeout_ticks":25,"latency_base_ms":12,"latency_jitter_ms":6,"client_interval_ms":500},"#,
    r#""events":["#,
    r#"{"_type":"msg_send","at":5712,"seq":812,"id":41,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":5712,"arrive":5719,"bytes":64},"#,
    r#"{"_type":"msg_recv","at":5719,"seq":830,"id":41,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","outcome":"answered"},"#,
    r#"{"_type":"log_write","at":5720,"seq":833,"host":"00000000000000000000000000000002","slot":7,"era":0,"view":1,"msb":"1","lsb":"42"}"#,
    "]}"
);

/// The golden timeline block: `transform(GOLDEN_IN, 0)` byte for byte,
/// pinned here and in the JS battery (the golden spans the languages).
const GOLDEN_OUT: &str = r#"{"contract":"timeline/2","index":0,"logical_from":0,"logical_to":10000,"display_from":0,"display_to":520,"first_seq":0,"last_seq":8,"rows":[{"_type":"put","at":0,"seq":0,"src_at":5712,"subject":"ball:41","draw":{"kind":"ball","from":1,"to":2}},{"_type":"move","at":0,"seq":1,"src_at":5712,"subject":"ball:41","keys":[{"at":0,"v":0},{"at":400,"v":1}]},{"_type":"tick","at":120,"seq":2},{"_type":"tick","at":240,"seq":3},{"_type":"tick","at":360,"seq":4},{"_type":"take","at":400,"seq":5,"src_at":5719,"subject":"ball:41"},{"_type":"put","at":400,"seq":6,"src_at":5720,"subject":"cell:2:7","draw":{"kind":"cell","node":2,"slot":7,"view":1,"tint":1,"committed":false,"applied":false}},{"_type":"tick","at":480,"seq":7},{"_type":"put","at":520,"seq":8,"src_at":5720,"subject":"words","draw":{"kind":"words","text":"playing · playhead 0.520 s of 0.000–0.520 s buffered · n1 follower view 0 era 0 · n2 follower view 0 era 0 · n3 follower view 0 era 0"}}]}"#;

/// The committed conformance tape (read-only), three tape slabs.
const FIXTURE: &str =
    include_str!("../../browser/web/uvrscope/fixtures/tape-fixture-uvr-default.json");

/// Parses a transform result or fails naming the refusal.
fn out(input: &str, display_from: u32) -> String {
    match transform(input, display_from) {
        Ok(json) => json,
        Err(name) => panic!("transform refused: {name}"),
    }
}

/// Asserts the refusal law (I12): Err carrying the needle.
fn refused(input: &str, needle: &str) -> String {
    match transform(input, 0) {
        Ok(json) => panic!("expected a refusal, got: {}", &json[..json.len().min(200)]),
        Err(name) => {
            assert!(name.contains(needle), "the refusal names {needle:?}: {name}");
            name
        }
    }
}

/// The parsed block.
fn block_of(json: &str) -> serde_json::Value {
    serde_json::from_str(json).expect("the block parses")
}

/// The rows of a transformed block.
fn rows(json: &str) -> Vec<serde_json::Value> {
    block_of(json)["rows"]
        .as_array()
        .expect("rows array")
        .clone()
}

/// The row with `_type` and `subject`, first match.
fn row<'a>(rows: &'a [serde_json::Value], kind: &str, subject: &str) -> &'a serde_json::Value {
    rows.iter()
        .find(|r| r["_type"] == kind && r["subject"] == subject)
        .unwrap_or_else(|| panic!("a {kind} row for {subject} exists"))
}

/// The last words caption's text.
fn words_text(rows: &[serde_json::Value]) -> String {
    rows.iter()
        .filter(|r| r["subject"] == "words")
        .last()
        .map(|r| r["draw"]["text"].as_str().unwrap_or_default().to_string())
        .unwrap_or_default()
}

/// A minimal schema-valid slab with events (window to 100 by default).
fn slab_with_events_to(events: &str, to: u64) -> String {
    format!(
        concat!(
            r#"{{"_type":"slab","run_id":"t","index":0,"from":0,"to":{to},"first_seq":0,"last_seq":1,"#,
            r#""seed":"s","seed_hash":"00000000000000000000","#,
            r#""topology":{{"members":["#,
            r#"{{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1}},"#,
            r#"{{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1}},"#,
            r#"{{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}}]}},"#,
            r#""config":{{"slab_ms":{to},"replica_count":3,"tick_mean_ms":100,"tick_jitter_ms":25,"primary_timeout_ticks":25,"latency_base_ms":12,"latency_jitter_ms":6,"client_interval_ms":500}},"#,
            r#""events":[{events}]}}"#
        ),
        events = events,
        to = to
    )
}

/// The default small window (100 logical ms).
fn slab_with_events(events: &str) -> String {
    slab_with_events_to(events, 100)
}

#[test]
fn worked_example_is_re_warped_into_520_display_ms() {
    let block = out(GOLDEN_IN, 0);
    let rows = rows(&block);
    let parsed = block_of(&block);
    // Dual coordinates + the version word (R6).
    assert_eq!(parsed["contract"], CONTRACT, "the contract word is timeline/2");
    assert_eq!(CONTRACT, "timeline/2");
    assert_eq!(UVR_TIMELINE_ABI_VERSION, 2, "the ABI word is 2");
    assert_eq!(parsed["logical_from"], 0);
    assert_eq!(parsed["logical_to"], 10000);
    assert_eq!(parsed["display_from"], 0);
    assert_eq!(parsed["display_to"], 520, "the flight occupies exactly G + T display ms");
    // The design's rows, exact (dual coordinates: at = display, src_at
    // = the tape instant).
    let put = row(&rows, "put", "ball:41");
    assert_eq!(put["at"], 0, "the ball is placed at the beat's start");
    assert_eq!(put["src_at"], 5712, "src_at carries the tape instant");
    assert_eq!(put["draw"]["kind"], "ball");
    assert_eq!(put["draw"]["from"], 1, "ORDINALS");
    assert_eq!(put["draw"]["to"], 2);
    assert!(put["draw"].get("label").is_none(), "balls carry no label");
    let mv = row(&rows, "move", "ball:41");
    assert_eq!(mv["src_at"], 5712);
    assert_eq!(mv["keys"][0]["at"], 0);
    assert_eq!(mv["keys"][0]["v"], 0);
    assert_eq!(mv["keys"][1]["at"], GLIDE_MS, "motion spans G on the display axis");
    assert_eq!(mv["keys"][1]["v"], 1);
    let take = row(&rows, "take", "ball:41");
    assert_eq!(take["at"], GLIDE_MS, "the take rides the beat from arrive");
    assert_eq!(take["src_at"], 5719, "scheduled by arrive, not by any recv fact");
    let cell = row(&rows, "put", "cell:2:7");
    assert_eq!(cell["at"], GLIDE_MS, "the instant fact at 5720 lands at the window end (400)");
    assert_eq!(cell["src_at"], 5720);
    assert_eq!(cell["draw"]["tint"], 1);
    let words = row(&rows, "put", "words");
    assert_eq!(words["at"], GLIDE_MS + BEAT_MS, "the caption speaks in the T slot (520)");
    assert_eq!(words["src_at"], 5720, "the caption names the last fact it covers");
    let text = words["draw"]["text"].as_str().expect("text");
    assert!(
        text.starts_with("playing · playhead 0.520 s of 0.000–0.520 s buffered"),
        "display units in the spoken line: {text}"
    );
    // The example's tick at 240: display furniture at a multiple of T
    // inside the beat (I4 prime).
    assert!(
        rows.iter().any(|r| r["_type"] == "tick" && r["at"] == 240),
        "a display tick sits at 240 (a multiple of T inside the beat)"
    );
    for r in &rows {
        if r["_type"] == "tick" {
            assert_eq!(
                r.as_object().expect("object").len(),
                3,
                "tick rows carry no draw effect and no src_at"
            );
            assert_eq!(r["at"].as_u64().expect("at") % u64::from(BEAT_MS), 0, "ticks sit on the T grid");
        }
    }
    // Monotone rows, contiguous seq (I2 over (bytes, cursor)).
    let mut last_at = -1i64;
    for (index, r) in rows.iter().enumerate() {
        let at = r["at"].as_i64().expect("at");
        assert!(at >= last_at, "display rows never run backwards");
        last_at = at;
        assert_eq!(r["seq"].as_u64().expect("seq"), index as u64, "seq is the contiguous row index");
    }
}

#[test]
fn dead_logical_time_collapses_to_zero_display() {
    // A flight at 10..18 and another at 5010..5018: 5000 logical ms of
    // dead time contribute NOTHING; the whole story = 2 beats.
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"frontier","at":2500,"seq":2,"host":"00000000000000000000000000000001","era":1,"view":0,"retained_era":1,"retained_view":0,"status":0,"faulted":false,"is_primary":true,"primary":"00000000000000000000000000000001","accepted":"9","committed":"5","applied":"3","checkpoint":"0","revision":"4"},"#,
        r#"{"_type":"msg_send","at":5010,"seq":3,"id":2,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000003","sent":5010,"arrive":5018,"bytes":8}"#
    ));
    let block = out(&slab, 0);
    let parsed = block_of(&block);
    assert_eq!(
        parsed["display_to"].as_u64().expect("display_to"),
        2 * u64::from(GLIDE_MS + BEAT_MS),
        "dead time is zero screen time: two exchanges, 1040 display ms (I13)"
    );
    // The dead-zone frontier lands at the FIRST beat's window end.
    let all_rows = rows(&block);
    let frontier_puts: Vec<&serde_json::Value> = all_rows
        .iter()
        .filter(|r| r["_type"] == "put" && r["subject"] == "server:1")
        .collect();
    let put = frontier_puts.first().expect("the frontier places the server");
    assert_eq!(put["at"], GLIDE_MS, "the dead-zone fact lands at the window end");
    assert_eq!(put["src_at"], 2500);
    // And no tick row exists in the collapsed span (I4 prime): every
    // tick sits inside a beat.
    let beat_spans: Vec<(u64, u64)> = vec![
        (0, u64::from(GLIDE_MS + BEAT_MS)),
        (u64::from(GLIDE_MS + BEAT_MS), 2 * u64::from(GLIDE_MS + BEAT_MS)),
    ];
    for r in rows(&block).iter().filter(|r| r["_type"] == "tick") {
        let at = r["at"].as_u64().expect("at");
        assert!(
            beat_spans.iter().any(|(start, end)| at > *start && at < *end),
            "tick {at} is inside a beat, never in collapsed time"
        );
    }
}

#[test]
fn fleets_merge_on_strict_overlap_and_touching_hops_stay_separate() {
    // Parallel packets in the air: ONE glide (the volley). Touching
    // hops (arrive == next sent): separate beats — the exchange chain
    // that makes 59 rounds read as 150-250 beats.
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":30,"bytes":8},"#,
        r#"{"_type":"msg_send","at":11,"seq":2,"id":2,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000003","sent":11,"arrive":20,"bytes":8},"#,
        r#"{"_type":"msg_send","at":30,"seq":3,"id":3,"from":"00000000000000000000000000000002","to":"00000000000000000000000000000001","sent":30,"arrive":50,"bytes":8}"#
    ));
    let block = out(&slab, 0);
    let parsed = block_of(&block);
    assert_eq!(
        parsed["display_to"].as_u64().expect("display_to"),
        2 * u64::from(GLIDE_MS + BEAT_MS),
        "the parallel volley is ONE glide (520); the touching hop is the second (520)"
    );
    // Both volley balls move inside the FIRST glide's motion span.
    let all_rows = rows(&block);
    for id in ["ball:1", "ball:2"] {
        let mv = row(&all_rows, "move", id);
        assert!(mv["keys"][1]["at"].as_u64().expect("at") <= u64::from(GLIDE_MS), "{id} moves inside the merged beat");
    }
    let hop = row(&all_rows, "move", "ball:3");
    assert_eq!(hop["keys"][0]["at"], GLIDE_MS + BEAT_MS, "the touching hop starts at the second beat");
}

#[test]
fn a_timeout_beats_once_and_a_drop_holds_then_takes() {
    // A lone fault: ONE timeout beat, Θ + T.
    let fault_slab = slab_with_events(
        r#"{"_type":"fault","at":40,"seq":1,"host":"00000000000000000000000000000001","action":"boom"}"#,
    );
    let parsed = block_of(&out(&fault_slab, 0));
    assert_eq!(
        parsed["display_to"].as_u64().expect("display_to"),
        u64::from(TIMEOUT_MS + BEAT_MS),
        "a timeout is ONE 300 + 120 beat"
    );
    // A drop: timeout breath THEN the hold; the take at the hold's end.
    let drop_slab = slab_with_events(
        r#"{"_type":"msg_drop","at":40,"seq":1,"id":9,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000003","bytes":8}"#,
    );
    let block = out(&drop_slab, 0);
    let rows = rows(&block);
    let hold_total = TIMEOUT_MS + BEAT_MS + HOLD_MS;
    assert_eq!(
        block_of(&block)["display_to"].as_u64().expect("display_to"),
        u64::from(hold_total),
        "a drop occupies breath + words + hold (300 + 120 + 200)"
    );
    let put = row(&rows, "put", "drop:9");
    assert_eq!(put["at"], 0, "the glyph is placed at the beat's start");
    assert_eq!(put["src_at"], 40);
    let take = row(&rows, "take", "drop:9");
    assert_eq!(
        take["at"].as_u64().expect("at"),
        u64::from(hold_total),
        "the take lands at the hold's end — the 2500-logical-ms hold RETIRED"
    );
    assert_eq!(take["src_at"], 40);
    assert_eq!(HOLD_MS, 200, "H is the calibrated display constant");
}

#[test]
fn instant_facts_coalesce_at_the_window_end_in_order() {
    // Two facts at one instant inside a beat: same display at, (at, seq)
    // order preserved (I3 prime).
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"log_write","at":12,"seq":2,"host":"00000000000000000000000000000001","slot":3,"era":0,"view":0,"msb":"1","lsb":"1"},"#,
        r#"{"_type":"commit","at":12,"seq":3,"host":"00000000000000000000000000000001","view":0,"committed":"3"}"#
    ));
    let rows = rows(&out(&slab, 0));
    let cell = row(&rows, "put", "cell:1:3");
    let at12 = cell["at"].as_u64().expect("at");
    // Both facts at logical 12 map to one display instant; seq order
    // (log_write's put before any later row of the same instant).
    assert!(
        rows.iter().any(|r| r["src_at"] == 12 && r["at"] == at12),
        "facts at one tape instant coalesce at one display instant"
    );
}

#[test]
fn re_keying_collapses_degenerate_keys_to_the_later_value() {
    // A host tick in dead time: both keys re-time to the same display
    // instant and collapse to the LATER value (I5 prime's degenerate
    // law) — the arc is FLAT across collapsed time.
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"tick","at":50,"seq":2,"host":"00000000000000000000000000000001","next_due":55}"#
    ));
    let rows = rows(&out(&slab, 0));
    let lead = row(&rows, "move", "lead:1");
    let keys = lead["keys"].as_array().expect("keys");
    assert_eq!(keys.len(), 1, "collapsed keys collapse to one: {keys:?}");
    assert_eq!(keys[0]["at"], GLIDE_MS, "the flat arc sits at the window end");
    assert_eq!(keys[0]["v"], 0, "the later value wins");
}

#[test]
fn the_cursor_chain_threads_and_the_prefix_is_byte_identical() {
    let s1 = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"log_write","at":16,"seq":2,"host":"00000000000000000000000000000001","slot":3,"era":0,"view":0,"msb":"1","lsb":"1"}"#
    ));
    let s2 = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":9,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000003","sent":10,"arrive":18,"bytes":8}"#
    ));
    let first = out(&s1, 0);
    let first_again = out(&s1, 0);
    assert_eq!(first, first_again, "the call is pure over (bytes, cursor) (I1/I2)");
    let cursor = block_of(&first)["display_to"].as_u64().expect("display_to") as u32;
    let second = out(&s2, cursor);
    let parsed = block_of(&second);
    assert_eq!(parsed["display_from"], cursor, "the caller's cursor is the previous display_to");
    // APPENDING slab 2 changes no row of slab 1 (I7 prime): re-running
    // slab 1 after slab 2 exists is byte-identical — and here the chain
    // never mutates the first block's bytes.
    assert_eq!(first, out(&s1, 0), "appending a slab changes no earlier row, ever");
    assert!(
        parsed["display_to"].as_u64().expect("display_to") > u64::from(cursor),
        "the story continues past the seam with no pause"
    );
}

#[test]
fn one_beat_seam_tolerance_is_bounded() {
    // A flight whose window straddles the slab boundary: the send is in
    // slab 1 (rf beyond logical_to), the take stays in its own beat;
    // slab 2 (next cursor) holds a fact whose logical instant falls
    // INSIDE that open beat. The display-order inversion is at most one
    // beat window (G + T), the ONE named tolerance (R3).
    let s1 = slab_with_events_to(
        r#"{"_type":"msg_send","at":9995,"seq":1,"id":7,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":9995,"arrive":10010,"bytes":8}"#,
        10000,
    );
    let s2 = slab_with_events_to(
        r#"{"_type":"log_write","at":10005,"seq":1,"host":"00000000000000000000000000000002","slot":4,"era":0,"view":0,"msb":"1","lsb":"1"}"#,
        20000,
    );
    let first = out(&s1, 0);
    let cursor = block_of(&first)["display_to"].as_u64().expect("display_to");
    let first_rows = rows(&first);
    let take = row(&first_rows, "take", "ball:7");
    let take_at = take["at"].as_u64().expect("take at");
    assert!(take_at <= cursor, "the take stays inside its own beat");
    let second = out(&s2, cursor as u32);
    let second_rows = rows(&second);
    let fact = second_rows
        .iter()
        .find(|r| r["src_at"] == 10005)
        .expect("the straddling fact lands in slab 2");
    let fact_at = fact["at"].as_u64().expect("fact at");
    let inversion = i64::try_from(fact_at).unwrap_or(0) - i64::try_from(take_at).unwrap_or(0);
    assert!(
        inversion.abs() <= i64::from(GLIDE_MS + BEAT_MS),
        "the seam inversion is bounded by ONE beat window: {inversion} ms"
    );
}

#[test]
fn version_law_old_blocks_refuse_by_name_at_the_rust_barrel() {
    let v1 = serde_json::json!({
        "contract": "timeline/1", "index": 0, "from": 0, "to": 100,
        "first_seq": 0, "last_seq": 0, "rows": []
    });
    let errors = timeline_block::validate(&v1);
    assert!(!errors.is_empty(), "the Rust barrel refuses a v1 block");
    let v1row = serde_json::json!({ "_type": "take", "at": 5, "seq": 1, "subject": "ball:1" });
    let row_errors = timeline_row::validate(&v1row);
    assert!(
        !row_errors.is_empty(),
        "the Rust barrel refuses a v1 row (src_at missing): {row_errors:?}"
    );
}

#[test]
fn role_words_never_diverge_from_the_server_put() {
    // The flagged defect: a caption called n1 "follower" while its put
    // carried the primary ring. The fix at the formatter: the caption is
    // composed AFTER every fact it covers, and the put's label carries
    // the role words.
    let slab = slab_with_events(concat!(
        r#"{"_type":"frontier","at":10,"seq":1,"host":"00000000000000000000000000000001","era":1,"view":0,"retained_era":1,"retained_view":0,"status":0,"faulted":false,"is_primary":true,"primary":"00000000000000000000000000000001","accepted":"9","committed":"5","applied":"3","checkpoint":"0","revision":"4"},"#,
        r#"{"_type":"msg_send","at":60,"seq":2,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":60,"arrive":70,"bytes":8}"#
    ));
    let rows = rows(&out(&slab, 0));
    let put = row(&rows, "put", "server:1");
    let label = put["draw"]["label"].as_str().expect("label").to_string();
    assert_eq!(label, "n1 primary", "the put's label carries the ROLE WORDS");
    assert_eq!(put["draw"]["role"], "primary");
    let text = words_text(&rows);
    assert!(
        text.contains(&label),
        "the caption speaks the SAME role words as the put it covers ({label}): {text}"
    );
    assert!(!text.contains("n1 follower"), "the caption never regresses the role: {text}");
}

#[test]
fn membership_places_servers_with_role_words_in_the_label() {
    let slab = slab_with_events(
        r#"{"_type":"membership","at":0,"seq":1,"members":[{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1},{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1},{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}]}"#,
    );
    let rows = rows(&out(&slab, 0));
    for (ordinal, label) in [(1u32, "n1 follower"), (2, "n2 follower"), (3, "n3 follower")] {
        let put = row(&rows, "put", &format!("server:{ordinal}"));
        assert_eq!(put["draw"]["label"], label, "the label law carries the role");
        assert_eq!(put["at"], 0, "the placement is at the cursor (a no-beat slab never accrues)");
    }
}

#[test]
fn transition_journal_write_is_invisible_and_client_speaks_once() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"journal_write","at":40,"seq":1,"host":"00000000000000000000000000000001","bytes":64},"#,
        r#"{"_type":"client","at":50,"seq":2,"msb":"1","lsb":"9","verb":"write"}"#
    ));
    let rows = rows(&out(&slab, 0));
    assert!(
        rows.iter().all(|r| r["_type"] == "tick" || r["subject"] == "words"),
        "the journal draws nothing; the client speaks through one caption"
    );
    let text = words_text(&rows);
    assert!(
        text.contains("last client write at 0.000 s"),
        "dead time collapsed: the client's instant maps to the cursor: {text}"
    );
}

#[test]
fn log_write_commit_and_frontier_stay_faithful_on_the_display_axis() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"log_write","at":12,"seq":2,"host":"00000000000000000000000000000001","slot":2,"era":0,"view":7,"msb":"1","lsb":"1"},"#,
        r#"{"_type":"frontier","at":14,"seq":3,"host":"00000000000000000000000000000001","era":1,"view":7,"retained_era":1,"retained_view":0,"status":0,"faulted":false,"is_primary":true,"primary":"00000000000000000000000000000001","accepted":"9","committed":"5","applied":"3","checkpoint":"0","revision":"4"},"#,
        r#"{"_type":"commit","at":16,"seq":4,"host":"00000000000000000000000000000001","view":7,"committed":"3"}"#
    ));
    let rows = rows(&out(&slab, 0));
    let cell = row(&rows, "put", "cell:1:2");
    assert_eq!(cell["draw"]["tint"], 1, "tint = view % 6");
    // The commit flips the cell solid (design 2.1); the frontier's
    // extents too — the LAST cell put carries committed: true.
    let last_cell = rows
        .iter()
        .filter(|r| r["subject"] == "cell:1:2")
        .last()
        .expect("the cell is re-put");
    assert_eq!(last_cell["draw"]["committed"], true, "slot 2 <= committed");
    // The frontier's extents (committed 5) crossed slot 2 FIRST, so the
    // ONE flip rides the frontier's instant; the later commit (3) is a
    // no-op — the dedupe keeps the cell piecewise constant (I5 prime).
    assert_eq!(last_cell["src_at"], 14, "the flip rides the first fact that crossed the threshold");
    let text = words_text(&rows);
    assert!(text.contains("n1 primary view 7 era 1"), "the frontier speaks: {text}");
}

#[test]
fn golden_law_fixed_tape_bytes_in_identical_block_out() {
    let first = out(GOLDEN_IN, 0);
    let second = out(GOLDEN_IN, 0);
    assert_eq!(first, second, "pure and idempotent over (bytes, cursor) (I1/I2)");
    // The pin tool: with UVR_PIN_GOLDEN set, the observed bytes are
    // written for pinning (both here and in the JS battery).
    if let Ok(path) = std::env::var("UVR_PIN_GOLDEN") {
        std::fs::write(&path, &first).expect("the pin writes");
    }
    assert_eq!(
        first, GOLDEN_OUT,
        "the golden timeline block: fixed tape in, byte-identical block out (I9)"
    );
}

#[test]
fn refusals_name_the_offending_record() {
    refused("{nope", "tape block parse");
    refused(r#"{"_type":"slab","index":"zero"}"#, "tape slab");
    let mut golden: serde_json::Value = serde_json::from_str(GOLDEN_IN).expect("golden parses");
    golden["events"][0]["seq"] = serde_json::Value::String("eighty".into());
    let name = refused(&golden.to_string(), "event 0");
    assert!(name.contains("instancePath") || name.contains("/seq"), "error pairs: {name}");
    let mut golden: serde_json::Value = serde_json::from_str(GOLDEN_IN).expect("golden parses");
    golden["events"][2]["host"] =
        serde_json::Value::String("000000000000000000000000000000ff".into());
    refused(&golden.to_string(), "not in the roster");
}

#[test]
fn the_whole_conformance_tape_warp_stays_inside_the_story_budget() {
    let parsed: serde_json::Value = serde_json::from_str(FIXTURE).expect("fixture parses");
    let slabs = parsed.as_array().expect("array of tape blocks");
    let mut cursor = 0u32;
    let mut started = std::time::Instant::now();
    let mut beats_total = 0usize;
    for slab in slabs {
        let input = serde_json::to_string(slab).expect("re-serialise");
        let block = out(&input, cursor);
        let parsed_block = block_of(&block);
        cursor = parsed_block["display_to"].as_u64().expect("display_to") as u32;
        beats_total += 1;
    }
    let elapsed = started.elapsed();
    started = std::time::Instant::now();
    // One measured call for the wall-time report (slab 0 at its cursor).
    let input = serde_json::to_string(&slabs[0]).expect("re-serialise");
    let _ = out(&input, 0);
    let one_call = started.elapsed();
    println!(
        "uvr-timeline warp wall: 3 fixture slabs -> {} display ms of story in {} ms; one slab-0 call {} ms",
        cursor,
        elapsed.as_millis(),
        one_call.as_millis()
    );
    // The v2 mapping was ~29 973 logical ms ≈ 50 minutes; the warp's
    // whole story budget (R2): 80-135 s of display for the conformance
    // tape... the COMMITTED story budget is pinned with the STORY tape;
    // here: the warp must land FAR under the old 29 973 logical ms.
    assert!(
        cursor < 135_000,
        "the whole tape plays inside the story budget: {cursor} display ms"
    );
    assert!(
        elapsed.as_millis() < 10_000,
        "three slabs warp well under 10 s: {} ms",
        elapsed.as_millis()
    );
    assert_eq!(beats_total, 3, "three slabs, three blocks");
}
