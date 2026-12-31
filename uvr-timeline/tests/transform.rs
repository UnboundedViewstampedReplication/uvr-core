//! The transform battery: the twelve fold transitions (one test per
//! tape `_type`, the design's worked example among them), the schedule
//! rules (coalesce, quantise on the 50-logical-ms grid plus the
//! mid-flight intermediate, the linear key law, the drop hold, the spoken
//! words), the canonical serialisation law (literal keys in schema field
//! order — the amendment's first cross-language proof starts here), the
//! refusal law at the contract IN (named record + error pairs), the
//! golden law (fixed tape in, byte-identical timeline block out), and the
//! wall time of one transform call over the committed fixture (the
//! operator's question; the design's budget is well under 10 s).

use uvr_timeline::{CONTRACT, DROP_GLYPH_HOLD_MS, TICK_SPACE_LOGICAL_MS, transform};

/// The design section 2.1 worked example: one message flight and one
/// state step, as tape facts (contract IN — this slab is schema-valid).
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

/// The pinned golden timeline block: `transform(GOLDEN_IN)` byte for
/// byte, filled from the landed transformer and pinned here (the golden
/// law, invariant I9 — the same constant is pinned in the JS battery and
/// compared across the WASM seam).
const GOLDEN_OUT: &str = r#"{"contract":"timeline/1","index":0,"from":0,"to":10000,"first_seq":0,"last_seq":207,"rows":[{"_type":"tick","at":0,"seq":0},{"_type":"tick","at":50,"seq":1},{"_type":"tick","at":100,"seq":2},{"_type":"tick","at":150,"seq":3},{"_type":"tick","at":200,"seq":4},{"_type":"tick","at":250,"seq":5},{"_type":"tick","at":300,"seq":6},{"_type":"tick","at":350,"seq":7},{"_type":"tick","at":400,"seq":8},{"_type":"tick","at":450,"seq":9},{"_type":"tick","at":500,"seq":10},{"_type":"tick","at":550,"seq":11},{"_type":"tick","at":600,"seq":12},{"_type":"tick","at":650,"seq":13},{"_type":"tick","at":700,"seq":14},{"_type":"tick","at":750,"seq":15},{"_type":"tick","at":800,"seq":16},{"_type":"tick","at":850,"seq":17},{"_type":"tick","at":900,"seq":18},{"_type":"tick","at":950,"seq":19},{"_type":"tick","at":1000,"seq":20},{"_type":"tick","at":1050,"seq":21},{"_type":"tick","at":1100,"seq":22},{"_type":"tick","at":1150,"seq":23},{"_type":"tick","at":1200,"seq":24},{"_type":"tick","at":1250,"seq":25},{"_type":"tick","at":1300,"seq":26},{"_type":"tick","at":1350,"seq":27},{"_type":"tick","at":1400,"seq":28},{"_type":"tick","at":1450,"seq":29},{"_type":"tick","at":1500,"seq":30},{"_type":"tick","at":1550,"seq":31},{"_type":"tick","at":1600,"seq":32},{"_type":"tick","at":1650,"seq":33},{"_type":"tick","at":1700,"seq":34},{"_type":"tick","at":1750,"seq":35},{"_type":"tick","at":1800,"seq":36},{"_type":"tick","at":1850,"seq":37},{"_type":"tick","at":1900,"seq":38},{"_type":"tick","at":1950,"seq":39},{"_type":"tick","at":2000,"seq":40},{"_type":"tick","at":2050,"seq":41},{"_type":"tick","at":2100,"seq":42},{"_type":"tick","at":2150,"seq":43},{"_type":"tick","at":2200,"seq":44},{"_type":"tick","at":2250,"seq":45},{"_type":"tick","at":2300,"seq":46},{"_type":"tick","at":2350,"seq":47},{"_type":"tick","at":2400,"seq":48},{"_type":"tick","at":2450,"seq":49},{"_type":"tick","at":2500,"seq":50},{"_type":"tick","at":2550,"seq":51},{"_type":"tick","at":2600,"seq":52},{"_type":"tick","at":2650,"seq":53},{"_type":"tick","at":2700,"seq":54},{"_type":"tick","at":2750,"seq":55},{"_type":"tick","at":2800,"seq":56},{"_type":"tick","at":2850,"seq":57},{"_type":"tick","at":2900,"seq":58},{"_type":"tick","at":2950,"seq":59},{"_type":"tick","at":3000,"seq":60},{"_type":"tick","at":3050,"seq":61},{"_type":"tick","at":3100,"seq":62},{"_type":"tick","at":3150,"seq":63},{"_type":"tick","at":3200,"seq":64},{"_type":"tick","at":3250,"seq":65},{"_type":"tick","at":3300,"seq":66},{"_type":"tick","at":3350,"seq":67},{"_type":"tick","at":3400,"seq":68},{"_type":"tick","at":3450,"seq":69},{"_type":"tick","at":3500,"seq":70},{"_type":"tick","at":3550,"seq":71},{"_type":"tick","at":3600,"seq":72},{"_type":"tick","at":3650,"seq":73},{"_type":"tick","at":3700,"seq":74},{"_type":"tick","at":3750,"seq":75},{"_type":"tick","at":3800,"seq":76},{"_type":"tick","at":3850,"seq":77},{"_type":"tick","at":3900,"seq":78},{"_type":"tick","at":3950,"seq":79},{"_type":"tick","at":4000,"seq":80},{"_type":"tick","at":4050,"seq":81},{"_type":"tick","at":4100,"seq":82},{"_type":"tick","at":4150,"seq":83},{"_type":"tick","at":4200,"seq":84},{"_type":"tick","at":4250,"seq":85},{"_type":"tick","at":4300,"seq":86},{"_type":"tick","at":4350,"seq":87},{"_type":"tick","at":4400,"seq":88},{"_type":"tick","at":4450,"seq":89},{"_type":"tick","at":4500,"seq":90},{"_type":"tick","at":4550,"seq":91},{"_type":"tick","at":4600,"seq":92},{"_type":"tick","at":4650,"seq":93},{"_type":"tick","at":4700,"seq":94},{"_type":"tick","at":4750,"seq":95},{"_type":"tick","at":4800,"seq":96},{"_type":"tick","at":4850,"seq":97},{"_type":"tick","at":4900,"seq":98},{"_type":"tick","at":4950,"seq":99},{"_type":"tick","at":5000,"seq":100},{"_type":"tick","at":5050,"seq":101},{"_type":"tick","at":5100,"seq":102},{"_type":"tick","at":5150,"seq":103},{"_type":"tick","at":5200,"seq":104},{"_type":"tick","at":5250,"seq":105},{"_type":"tick","at":5300,"seq":106},{"_type":"tick","at":5350,"seq":107},{"_type":"tick","at":5400,"seq":108},{"_type":"tick","at":5450,"seq":109},{"_type":"tick","at":5500,"seq":110},{"_type":"tick","at":5550,"seq":111},{"_type":"tick","at":5600,"seq":112},{"_type":"tick","at":5650,"seq":113},{"_type":"tick","at":5700,"seq":114},{"_type":"put","at":5712,"seq":115,"subject":"ball:41","draw":{"kind":"ball","from":1,"to":2}},{"_type":"move","at":5712,"seq":116,"subject":"ball:41","keys":[{"at":5712,"v":0},{"at":5719,"v":1}]},{"_type":"put","at":5712,"seq":117,"subject":"words","draw":{"kind":"words","text":"playing · playhead 5.712 s of 0.000–10.000 s buffered · n1 follower view 0 era 0 · n2 follower view 0 era 0 · n3 follower view 0 era 0"}},{"_type":"tick","at":5715,"seq":118},{"_type":"take","at":5719,"seq":119,"subject":"ball:41"},{"_type":"put","at":5719,"seq":120,"subject":"words","draw":{"kind":"words","text":"playing · playhead 5.719 s of 0.000–10.000 s buffered · n1 follower view 0 era 0 · n2 follower view 0 era 0 · n3 follower view 0 era 0"}},{"_type":"put","at":5720,"seq":121,"subject":"cell:2:7","draw":{"kind":"cell","node":2,"slot":7,"view":1,"tint":1,"committed":false,"applied":false}},{"_type":"put","at":5720,"seq":122,"subject":"words","draw":{"kind":"words","text":"playing · playhead 5.720 s of 0.000–10.000 s buffered · n1 follower view 0 era 0 · n2 follower view 0 era 0 · n3 follower view 0 era 0"}},{"_type":"tick","at":5750,"seq":123},{"_type":"tick","at":5800,"seq":124},{"_type":"tick","at":5850,"seq":125},{"_type":"tick","at":5900,"seq":126},{"_type":"tick","at":5950,"seq":127},{"_type":"tick","at":6000,"seq":128},{"_type":"tick","at":6050,"seq":129},{"_type":"tick","at":6100,"seq":130},{"_type":"tick","at":6150,"seq":131},{"_type":"tick","at":6200,"seq":132},{"_type":"tick","at":6250,"seq":133},{"_type":"tick","at":6300,"seq":134},{"_type":"tick","at":6350,"seq":135},{"_type":"tick","at":6400,"seq":136},{"_type":"tick","at":6450,"seq":137},{"_type":"tick","at":6500,"seq":138},{"_type":"tick","at":6550,"seq":139},{"_type":"tick","at":6600,"seq":140},{"_type":"tick","at":6650,"seq":141},{"_type":"tick","at":6700,"seq":142},{"_type":"tick","at":6750,"seq":143},{"_type":"tick","at":6800,"seq":144},{"_type":"tick","at":6850,"seq":145},{"_type":"tick","at":6900,"seq":146},{"_type":"tick","at":6950,"seq":147},{"_type":"tick","at":7000,"seq":148},{"_type":"tick","at":7050,"seq":149},{"_type":"tick","at":7100,"seq":150},{"_type":"tick","at":7150,"seq":151},{"_type":"tick","at":7200,"seq":152},{"_type":"tick","at":7250,"seq":153},{"_type":"tick","at":7300,"seq":154},{"_type":"tick","at":7350,"seq":155},{"_type":"tick","at":7400,"seq":156},{"_type":"tick","at":7450,"seq":157},{"_type":"tick","at":7500,"seq":158},{"_type":"tick","at":7550,"seq":159},{"_type":"tick","at":7600,"seq":160},{"_type":"tick","at":7650,"seq":161},{"_type":"tick","at":7700,"seq":162},{"_type":"tick","at":7750,"seq":163},{"_type":"tick","at":7800,"seq":164},{"_type":"tick","at":7850,"seq":165},{"_type":"tick","at":7900,"seq":166},{"_type":"tick","at":7950,"seq":167},{"_type":"tick","at":8000,"seq":168},{"_type":"tick","at":8050,"seq":169},{"_type":"tick","at":8100,"seq":170},{"_type":"tick","at":8150,"seq":171},{"_type":"tick","at":8200,"seq":172},{"_type":"tick","at":8250,"seq":173},{"_type":"tick","at":8300,"seq":174},{"_type":"tick","at":8350,"seq":175},{"_type":"tick","at":8400,"seq":176},{"_type":"tick","at":8450,"seq":177},{"_type":"tick","at":8500,"seq":178},{"_type":"tick","at":8550,"seq":179},{"_type":"tick","at":8600,"seq":180},{"_type":"tick","at":8650,"seq":181},{"_type":"tick","at":8700,"seq":182},{"_type":"tick","at":8750,"seq":183},{"_type":"tick","at":8800,"seq":184},{"_type":"tick","at":8850,"seq":185},{"_type":"tick","at":8900,"seq":186},{"_type":"tick","at":8950,"seq":187},{"_type":"tick","at":9000,"seq":188},{"_type":"tick","at":9050,"seq":189},{"_type":"tick","at":9100,"seq":190},{"_type":"tick","at":9150,"seq":191},{"_type":"tick","at":9200,"seq":192},{"_type":"tick","at":9250,"seq":193},{"_type":"tick","at":9300,"seq":194},{"_type":"tick","at":9350,"seq":195},{"_type":"tick","at":9400,"seq":196},{"_type":"tick","at":9450,"seq":197},{"_type":"tick","at":9500,"seq":198},{"_type":"tick","at":9550,"seq":199},{"_type":"tick","at":9600,"seq":200},{"_type":"tick","at":9650,"seq":201},{"_type":"tick","at":9700,"seq":202},{"_type":"tick","at":9750,"seq":203},{"_type":"tick","at":9800,"seq":204},{"_type":"tick","at":9850,"seq":205},{"_type":"tick","at":9900,"seq":206},{"_type":"tick","at":9950,"seq":207}]}"#;

/// The committed conformance fixture (the frontend lane's cut, read
/// read-only): three 10 000-ms slabs of DEFAULT_SEED, 3 671 events.
const FIXTURE: &str =
    include_str!("../../browser/web/uvrscope/fixtures/tape-fixture-uvr-default.json");

/// Parses a transform result or fails the test naming the refusal.
fn out(input: &str) -> String {
    match transform(input) {
        Ok(json) => json,
        Err(name) => panic!("transform refused: {name}"),
    }
}

/// Asserts the refusal law (I12): Err carrying the needle.
fn refused(input: &str, needle: &str) -> String {
    match transform(input) {
        Ok(json) => panic!("expected a refusal, got: {json}"),
        Err(name) => {
            assert!(
                name.contains(needle),
                "the refusal names {needle:?}: {name}"
            );
            name
        }
    }
}

/// The rows array of a transformed block, as parsed values.
fn rows(block: &str) -> Vec<serde_json::Value> {
    let parsed: serde_json::Value = serde_json::from_str(block).expect("the block parses");
    parsed["rows"].as_array().expect("rows array").clone()
}

#[test]
fn worked_example_flight_and_state_step() {
    let block = out(GOLDEN_IN);
    let rows = rows(&block);
    // The flight: ball placed at the send instant, its chord as draw
    // state (ordinals), two linear keys, death at the receive instant.
    let put_ball = rows
        .iter()
        .find(|r| r["_type"] == "put" && r["subject"] == "ball:41")
        .expect("the ball is placed");
    assert_eq!(
        put_ball["at"], 5712,
        "the ball is placed at its send instant"
    );
    assert_eq!(put_ball["draw"]["kind"], "ball");
    assert_eq!(put_ball["draw"]["from"], 1, "the chord speaks ORDINALS");
    assert_eq!(put_ball["draw"]["to"], 2);
    let move_ball = rows
        .iter()
        .find(|r| r["_type"] == "move" && r["subject"] == "ball:41")
        .expect("the ball moves");
    assert_eq!(move_ball["keys"][0]["at"], 5712);
    assert_eq!(move_ball["keys"][0]["v"], 0.0);
    assert_eq!(move_ball["keys"][1]["at"], 5719);
    assert_eq!(move_ball["keys"][1]["v"], 1.0);
    let take = rows
        .iter()
        .find(|r| r["_type"] == "take" && r["subject"] == "ball:41")
        .expect("the ball dies at the receive");
    assert_eq!(
        take["at"], 5719,
        "fact fidelity: the take lands at the fact's own at (I3)"
    );
    // The state step: the cell placed with its complete visible state.
    let cell = rows
        .iter()
        .find(|r| r["_type"] == "put" && r["subject"] == "cell:2:7")
        .expect("the cell is placed");
    assert_eq!(cell["at"], 5720);
    assert_eq!(cell["draw"]["node"], 2);
    assert_eq!(cell["draw"]["slot"], 7);
    assert_eq!(cell["draw"]["view"], 1);
    assert_eq!(cell["draw"]["tint"], 1, "tint is view % 6, translated");
    assert_eq!(cell["draw"]["committed"], false);
    assert_eq!(cell["draw"]["applied"], false);
    // The intermediate UI tick the design shows at the flight's middle.
    assert!(
        rows.iter().any(|r| r["_type"] == "tick" && r["at"] == 5715),
        "an intermediate tick sits at the flight's midpoint (floor((5712+5719)/2))"
    );
    // Words, ready formatted, as of their instant (the log_write group).
    let words = rows
        .iter()
        .find(|r| r["_type"] == "put" && r["subject"] == "words" && r["at"] == 5720)
        .expect("a words row rides the log_write group");
    let text = words["draw"]["text"].as_str().expect("text");
    assert!(
        text.starts_with("playing · playhead 5.720 s of 0.000–10.000 s buffered"),
        "the spoken status is ready formatted at the fact's instant: {text}"
    );
    assert!(
        text.contains("n1 follower view 0 era 0"),
        "the roster speaks in words: {text}"
    );
}

#[test]
fn transition_membership_places_every_server() {
    let slab = r#"{"_type":"slab","run_id":"m","index":0,"from":0,"to":100,"first_seq":0,"last_seq":0,"seed":"s","seed_hash":"00000000000000000000","topology":{"members":[{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1},{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1},{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}]},"config":{"slab_ms":100,"replica_count":3,"tick_mean_ms":100,"tick_jitter_ms":25,"primary_timeout_ticks":25,"latency_base_ms":12,"latency_jitter_ms":6,"client_interval_ms":500},"events":[{"_type":"membership","at":0,"seq":0,"members":[{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1},{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1},{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}]}]}"#;
    let rows = rows(&out(slab));
    for (ordinal, label) in [(1u32, "n1"), (2, "n2"), (3, "n3")] {
        let put = rows
            .iter()
            .find(|r| r["_type"] == "put" && r["subject"] == format!("server:{ordinal}"))
            .unwrap_or_else(|| panic!("server:{ordinal} is placed at the genesis"));
        assert_eq!(put["at"], 0, "the placement is at the membership instant");
        assert_eq!(put["draw"]["kind"], "server");
        assert_eq!(put["draw"]["node"], ordinal);
        assert_eq!(put["draw"]["label"], label, "the label law: n1..nN");
        assert_eq!(
            put["draw"]["role"], "follower",
            "roles arrive with the first frontier"
        );
        assert_eq!(put["draw"]["down"], false);
        assert_eq!(put["draw"]["tint"], 0);
    }
}

#[test]
fn transition_tick_arms_and_moves_the_lead() {
    let slab = slab_with_events(
        r#"{"_type":"tick","at":115,"seq":1,"host":"00000000000000000000000000000001","next_due":203}"#,
    );
    let rows = rows(&out(slab));
    let put = rows
        .iter()
        .find(|r| r["_type"] == "put" && r["subject"] == "lead:1")
        .expect("the lead subject is placed at the first tick");
    assert_eq!(put["draw"]["kind"], "lead");
    assert_eq!(
        put["draw"]["window"], 2500,
        "the window is primary_timeout_ticks * tick_mean_ms"
    );
    let mv = rows
        .iter()
        .find(|r| r["_type"] == "move" && r["subject"] == "lead:1")
        .expect("the lead moves");
    // fold's law: fraction = (next_due - t) / window, linear to 0 at next_due.
    let keys = mv["keys"].as_array().expect("keys");
    assert_eq!(keys.len(), 2, "two keys: armed, then drained");
    assert_eq!(keys[0]["at"], 115);
    let expected = (203.0 - 115.0) / 2500.0;
    let got = keys[0]["v"].as_f64().expect("v");
    assert!(
        (got - expected).abs() < 1e-12,
        "v at the arm is (next_due-at)/window: {got}"
    );
    assert_eq!(keys[1]["at"], 203);
    assert_eq!(keys[1]["v"], 0.0, "the arc drains to zero at next_due");
}

#[test]
fn transition_client_changes_nothing_but_words() {
    let slab = slab_with_events(
        r#"{"_type":"client","at":500,"seq":1,"msb":"1","lsb":"9","verb":"write"}"#,
    );
    let rows = rows(&out(slab));
    assert!(
        rows.iter().any(|r| r["_type"] == "put"
            && r["subject"] == "words"
            && r["draw"]["text"]
                .as_str()
                .unwrap_or("")
                .contains("last client write at 0.500 s")),
        "the client speaks through the words row"
    );
    assert!(
        !rows.iter().any(|r| r["_type"] == "put"
            && r["subject"]
                .as_str()
                .is_some_and(|s| s.starts_with("ball:"))),
        "the client places no glyph of its own"
    );
}

#[test]
fn transition_msg_send_places_and_moves_a_ball_but_a_self_send_drops() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":7,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"msg_send","at":20,"seq":2,"id":8,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000001","sent":20,"arrive":20,"bytes":8}"#
    ));
    let rows = rows(&out(slab));
    assert!(
        rows.iter()
            .any(|r| r["subject"] == "ball:7" && r["_type"] == "put"),
        "the remote flight is drawn"
    );
    assert!(
        rows.iter()
            .any(|r| r["subject"] == "ball:7" && r["_type"] == "move"),
        "the remote flight moves"
    );
    assert!(
        !rows.iter().any(|r| r["subject"] == "ball:8"),
        "a self-send is dropped from the drawing (sent == arrive)"
    );
}

#[test]
fn transition_msg_drop_holds_for_the_window_then_takes() {
    let slab = slab_with_events(
        r#"{"_type":"msg_drop","at":90,"seq":1,"id":9,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000003","bytes":8}"#,
    );
    let rows = rows(&out(slab));
    assert!(
        rows.iter()
            .any(|r| r["_type"] == "put" && r["subject"] == "drop:9"),
        "the drop glyph is placed"
    );
    let take = rows
        .iter()
        .find(|r| r["_type"] == "take" && r["subject"] == "drop:9")
        .expect("the drop is taken after its hold");
    let hold = DROP_GLYPH_HOLD_MS.min(2500);
    assert_eq!(
        take["at"].as_u64().expect("at"),
        90 + u64::from(hold),
        "the hold is the tested Rust constant bounded by the window"
    );
}

#[test]
fn transition_msg_recv_takes_the_ball() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":1,"id":7,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":18,"bytes":8},"#,
        r#"{"_type":"msg_recv","at":18,"seq":2,"id":7,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","outcome":"answered"}"#
    ));
    let rows = rows(&out(slab));
    let take = rows
        .iter()
        .find(|r| r["_type"] == "take" && r["subject"] == "ball:7")
        .expect("the recv takes");
    assert_eq!(take["at"], 18, "at the receive's own instant (I3)");
}

#[test]
fn transition_log_write_stamps_the_cell() {
    let slab = slab_with_events(
        r#"{"_type":"log_write","at":5720,"seq":1,"host":"00000000000000000000000000000002","slot":7,"era":0,"view":1,"msb":"1","lsb":"42"}"#,
    );
    let rows = rows(&out(slab));
    let cell = rows
        .iter()
        .find(|r| r["subject"] == "cell:2:7")
        .expect("the cell is stamped");
    assert_eq!(cell["draw"]["view"], 1, "the stamped view travels");
    assert_eq!(cell["draw"]["tint"], 1, "tint translated: view % 6");
    assert_eq!(cell["draw"]["committed"], false);
    assert_eq!(cell["draw"]["applied"], false);
}

#[test]
fn transition_journal_write_is_invisible() {
    let slab = slab_with_events(
        r#"{"_type":"journal_write","at":40,"seq":1,"host":"00000000000000000000000000000001","bytes":64}"#,
    );
    let rows = rows(&out(slab));
    assert!(
        rows.iter()
            .all(|r| r["_type"] == "tick" || r["subject"] == "words"),
        "the journal is the host's own: it draws nothing (only the words caption rides along)"
    );
}

#[test]
fn transition_frontier_updates_role_view_and_tint_and_flips_cells() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"log_write","at":10,"seq":1,"host":"00000000000000000000000000000001","slot":2,"era":0,"view":0,"msb":"1","lsb":"1"},"#,
        r#"{"_type":"frontier","at":20,"seq":2,"host":"00000000000000000000000000000001","era":1,"view":7,"retained_era":1,"retained_view":0,"status":0,"faulted":false,"is_primary":true,"primary":"00000000000000000000000000000001","accepted":"9","committed":"5","applied":"3","checkpoint":"0","revision":"4"}"#
    ));
    let rows = rows(&out(slab));
    let puts: Vec<_> = rows
        .iter()
        .filter(|r| r["_type"] == "put" && r["subject"] == "server:1")
        .collect();
    let last = puts.last().expect("the frontier places the server");
    assert_eq!(last["at"], 20);
    assert_eq!(last["draw"]["role"], "primary");
    assert_eq!(last["draw"]["view"], 7);
    assert_eq!(last["draw"]["tint"], 1, "tint = view % 6 = 7 % 6");
    assert_eq!(last["draw"]["down"], false);
    // The committed/applied frontier flips the known cell's flags.
    let cell_puts: Vec<_> = rows.iter().filter(|r| r["subject"] == "cell:1:2").collect();
    let cell_last = cell_puts.last().expect("the cell is re-put");
    assert_eq!(cell_last["at"], 20, "the flip rides the frontier instant");
    assert_eq!(
        cell_last["draw"]["committed"], true,
        "slot 2 <= committed 5"
    );
    assert_eq!(cell_last["draw"]["applied"], true, "slot 2 <= applied 3");
    // The words carry the state after the frontier: the LAST caption.
    let words = rows
        .iter()
        .filter(|r| r["subject"] == "words")
        .last()
        .expect("words");
    let text = words["draw"]["text"].as_str().unwrap_or("");
    assert!(
        text.contains("n1 primary view 7 era 1"),
        "the frontier speaks: {text}"
    );
    assert!(
        !text.contains(" lead "),
        "no lead words before a tick arms them: {text}"
    );
}

#[test]
fn transition_commit_flips_the_cells_it_advances() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"log_write","at":10,"seq":1,"host":"00000000000000000000000000000001","slot":3,"era":0,"view":0,"msb":"1","lsb":"1"},"#,
        r#"{"_type":"commit","at":20,"seq":2,"host":"00000000000000000000000000000001","view":0,"committed":"3"}"#
    ));
    let rows = rows(&out(slab));
    let cell = rows
        .iter()
        .filter(|r| r["subject"] == "cell:1:3")
        .last()
        .expect("the commit re-puts the cell");
    assert_eq!(
        cell["at"], 20,
        "the flip rides the commit instant (design section 2.1)"
    );
    assert_eq!(cell["draw"]["committed"], true, "slot 3 <= committed 3");
}

#[test]
fn transition_refuse_and_fault_speak_and_fault_greys_the_server() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"refuse","at":30,"seq":1,"host":"00000000000000000000000000000002","input":1,"reason":"NotPrimary"},"#,
        r#"{"_type":"fault","at":40,"seq":2,"host":"00000000000000000000000000000002","action":"boom"}"#
    ));
    let rows = rows(&out(slab));
    let words: Vec<_> = rows.iter().filter(|r| r["subject"] == "words").collect();
    let last_text = words.last().expect("words ride the groups");
    let text = last_text["draw"]["text"].as_str().unwrap_or("").to_string();
    assert!(
        text.contains("n2 refused at 0.030 s: NotPrimary"),
        "the refusal speaks: {text}"
    );
    assert!(
        text.contains("n2 follower faulted"),
        "the fault greys the server in words: {text}"
    );
    let server = rows
        .iter()
        .filter(|r| r["_type"] == "put" && r["subject"] == "server:2")
        .last()
        .expect("the fault places the server");
    assert_eq!(server["at"], 40, "at the fault's own instant");
    assert_eq!(server["draw"]["down"], true, "the fault greys the server");
}

#[test]
fn schedule_coalesce_quantise_and_monotone() {
    let slab = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":60,"seq":1,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":60,"arrive":90,"bytes":8},"#,
        r#"{"_type":"msg_recv","at":90,"seq":2,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","outcome":"ignored"}"#
    ));
    let block = out(slab);
    let rows = rows(&block);
    // Monotone (at, seq) with contiguous block-local seq from 0 (I2/I6).
    let mut last_at = -1i64;
    for (index, row) in rows.iter().enumerate() {
        let at = row["at"].as_i64().expect("at");
        assert!(at >= last_at, "at never runs backwards at row {index}");
        assert_eq!(
            row["seq"].as_u64().expect("seq"),
            index as u64,
            "seq is the contiguous row index"
        );
        last_at = at;
    }
    // Quantise: grid ticks on the 50-logical-ms round grid inside [0,100).
    for grid in [0u32, 50] {
        assert!(
            rows.iter().any(|r| r["_type"] == "tick" && r["at"] == grid),
            "the grid tick at {grid} exists"
        );
    }
    assert!(
        !rows.iter().any(|r| r["_type"] == "tick" && r["at"] == 100),
        "no tick at the exclusive window end"
    );
    assert_eq!(
        TICK_SPACE_LOGICAL_MS, 50,
        "the grid is the pacing law's 50 logical ms"
    );
    // I4: a tick row carries nothing else.
    for row in rows.iter().filter(|r| r["_type"] == "tick") {
        assert_eq!(
            row.as_object().expect("object").len(),
            3,
            "tick rows are _type/at/seq only"
        );
    }
    // Coalesce: equal instants keep their group order (facts before the
    // appended synthetic ticks at the same instant).
    let at60: Vec<&str> = rows
        .iter()
        .filter(|r| r["at"] == 60)
        .map(|r| r["_type"].as_str().expect("_type"))
        .collect();
    assert_eq!(
        at60.first(),
        Some(&"put"),
        "the fact group leads its instant"
    );
    // The envelope's contract word and window echo the input.
    let parsed: serde_json::Value = serde_json::from_str(&block).expect("parses");
    assert_eq!(
        parsed["contract"], CONTRACT,
        "the block carries the contract word"
    );
    assert_eq!(parsed["index"], 0);
    assert_eq!(parsed["from"], 0);
    assert_eq!(parsed["to"], 100);
    assert_eq!(parsed["first_seq"], 0);
    assert_eq!(parsed["last_seq"], rows.len() as u64 - 1);
}

#[test]
fn serialisation_lands_literal_keys_in_schema_field_order() {
    let block = out(GOLDEN_IN);
    // The envelope: contract, index, from, to, first_seq, last_seq, rows.
    assert!(
        block.starts_with(
            r#"{"contract":"timeline/1","index":0,"from":0,"to":10000,"first_seq":0,"#
        ),
        "the envelope's literal keys sit in the schema's field order: {}",
        &block[..block.len().min(120)]
    );
    // A put row: _type, at, seq, subject, draw — and the nested draw's
    // own order (kind first). This is amendment 1's Rust-side proof.
    let put_at = block.find(r#""_type":"put""#).expect("a put row");
    let put = &block[put_at..put_at + 200];
    assert!(
        put.contains(r#""_type":"put","at":"#),
        "a put row opens _type, at: {put}"
    );
    assert!(
        put.find(r#""seq":"#).unwrap_or(usize::MAX)
            < put.find(r#""subject":"#).unwrap_or(usize::MAX),
        "seq precedes subject: {put}"
    );
    assert!(
        put.find(r#""subject":"#).unwrap_or(usize::MAX)
            < put.find(r#""draw":"#).unwrap_or(usize::MAX),
        "subject precedes draw: {put}"
    );
    // preserve_order proof: an alphabetical map would sort
    // contract/first_seq/from/index... — assert index comes BEFORE from? No:
    // schema order is contract,index,from,... while alphabetical would be
    // contract,first_seq,from,... — first_seq would come second. It must not.
    let contract_at = block.find(r#""contract":"#).expect("contract");
    let index_at = block.find(r#""index":"#).expect("index");
    assert!(
        index_at
            < contract_at + block[contract_at..].find(r#""first_seq":"#).unwrap_or(0) + contract_at,
        "index (schema second) precedes first_seq (alphabetically second): order is construction order, not sorted"
    );
}

#[test]
fn refusal_names_the_offending_record_with_error_pairs() {
    // Not JSON at all.
    refused("{nope", "tape block parse");
    // A valid JSON object that is not a slab envelope.
    refused(r#"{"_type":"slab","index":"zero"}"#, "tape slab");
    // A schema-valid envelope carrying a corrupt EVENT: named by slab and
    // event index with instance-path/schema-path pairs (I10).
    let mut slab: serde_json::Value = serde_json::from_str(GOLDEN_IN).expect("golden parses");
    slab["events"][0]["seq"] = serde_json::Value::String("eighty".into());
    let name = refused(&slab.to_string(), "event 0");
    assert!(
        name.contains("instancePath") || name.contains("/seq"),
        "the refusal carries the error pairs: {name}"
    );
    // A fact naming a host outside the roster fails closed by name (the
    // fold's roster law, ported).
    let mut slab: serde_json::Value = serde_json::from_str(GOLDEN_IN).expect("golden parses");
    slab["events"][2]["host"] =
        serde_json::Value::String("000000000000000000000000000000ff".into());
    refused(&slab.to_string(), "not in the roster");
    // A frontier extent that is not a decimal string is named by field.
    let mut slab: serde_json::Value = serde_json::from_str(GOLDEN_IN).expect("golden parses");
    slab["events"][2]["view"] = serde_json::Value::String("one".into());
    // (log_write.view is uint32 in the schema — caught by the barrel:)
    refused(&slab.to_string(), "tape slab 0, event 2");
}

#[test]
fn golden_law_fixed_tape_bytes_in_identical_block_out() {
    let first = out(GOLDEN_IN);
    let second = out(GOLDEN_IN);
    assert_eq!(
        first, second,
        "the transform is pure and idempotent (I1/I2)"
    );
    // The pin tool: with UVR_PIN_GOLDEN set, the observed bytes are
    // written for pinning (the golden is pinned with the code, both
    // here and in the JS battery that compares across the seam).
    if let Ok(path) = std::env::var("UVR_PIN_GOLDEN") {
        std::fs::write(&path, &first).expect("the pin writes");
    }
    assert_eq!(
        first, GOLDEN_OUT,
        "the golden timeline block: fixed tape in, byte-identical block out (I9)"
    );
}

#[test]
fn fixture_transform_wall_time_and_schedule_laws() {
    let parsed: serde_json::Value = serde_json::from_str(FIXTURE).expect("the fixture parses");
    let slabs = parsed.as_array().expect("an array of tape blocks");
    assert_eq!(slabs.len(), 3, "the committed fixture carries three slabs");
    let started = std::time::Instant::now();
    let mut total_rows = 0usize;
    let mut last_at = -1i64;
    for slab in slabs {
        let input = serde_json::to_string(slab).expect("re-serialise");
        let block = out(&input);
        let rows = rows(&block);
        total_rows += rows.len();
        for row in &rows {
            let at = row["at"].as_i64().expect("at");
            assert!(at >= last_at, "rows never run backwards across blocks");
            last_at = at;
            if row["_type"] == "tick" {
                assert_eq!(
                    row.as_object().expect("object").len(),
                    3,
                    "ticks carry no draw effect (I4)"
                );
            }
            // Fact fidelity: put/take/move rows land inside their window
            // (synthetic drop takes and cross-seam key VALUES may point
            // beyond, but the row's own `at` never leaves the window
            // except a drop hold crossing the cut by policy).
            let is_row_at_legal = row["_type"] == "tick"
                || row["subject"]
                    .as_str()
                    .is_some_and(|s| s.starts_with("drop:"))
                || (at >= slab["from"].as_i64().unwrap_or(0)
                    && at < slab["to"].as_i64().unwrap_or(i64::MAX));
            assert!(is_row_at_legal, "row at stays in its window: {row}");
        }
    }
    let elapsed = started.elapsed();
    println!(
        "uvr-timeline wall: 3 fixture slabs (3671 events) -> {total_rows} rows in {} ms (one-slab average {} ms)",
        elapsed.as_millis(),
        elapsed.as_millis() / 3
    );
    assert!(
        elapsed.as_millis() < 10_000,
        "the design's budget: well under 10 s for the whole fixture, got {} ms",
        elapsed.as_millis()
    );
}

/// A minimal schema-valid slab with one or more events (concatenated).
fn slab_with_events(events: &str) -> &'static str {
    // The events differ per call, so the slab is composed into a leaked
    // box: this is test-only scaffolding, one allocation per call.
    let slab = format!(
        concat!(
            r#"{{"_type":"slab","run_id":"t","index":0,"from":0,"to":100,"first_seq":0,"last_seq":1,"#,
            r#""seed":"s","seed_hash":"00000000000000000000","#,
            r#""topology":{{"members":["#,
            r#"{{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1}},"#,
            r#"{{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1}},"#,
            r#"{{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}}]}},"#,
            r#""config":{{"slab_ms":100,"replica_count":3,"tick_mean_ms":100,"tick_jitter_ms":25,"primary_timeout_ticks":25,"latency_base_ms":12,"latency_jitter_ms":6,"client_interval_ms":500}},"#,
            r#""events":[{events}]}}"#
        ),
        events = events
    );
    Box::leak(slab.into_boxed_str())
}
