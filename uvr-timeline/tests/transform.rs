//! Identity tape-to-timeline timing, original timeout-arc denominator and
//! cursor-threaded slab composition.

use serde_json::Value;
use uvr_timeline::{CONTRACT, UVR_TIMELINE_ABI_VERSION, transform};

/// A minimal schema-valid slab with the supplied events.
fn slab_with_events_to(events: &str, from: u64, to: u64) -> String {
    format!(
        concat!(
            r#"{{"_type":"slab","run_id":"t","index":0,"from":{from},"to":{to},"first_seq":0,"last_seq":1,"#,
            r#""seed":"s","seed_hash":"00000000000000000000","#,
            r#""topology":{{"members":["#,
            r#"{{"system":"00000000000000000000000000000001","node":"00000000000000000000000000000001","weight":1}},"#,
            r#"{{"system":"00000000000000000000000000000002","node":"00000000000000000000000000000002","weight":1}},"#,
            r#"{{"system":"00000000000000000000000000000003","node":"00000000000000000000000000000003","weight":1}}]}},"#,
            r#""config":{{"slab_ms":{to},"replica_count":3,"tick_mean_ms":100,"tick_jitter_ms":25,"primary_timeout_ticks":25,"latency_base_ms":12,"latency_jitter_ms":6,"client_interval_ms":500}},"#,
            r#""events":[{events}]}}"#
        ),
        events = events,
        from = from,
        to = to
    )
}

/// The default small window (100 logical ms).
fn slab_with_events(events: &str) -> String {
    slab_with_events_to(events, 0, 100)
}

/// Transforms or fails naming the refusal.
fn out(input: &str, display_from: u32) -> Value {
    serde_json::from_str(&transform(input, display_from).expect("transform succeeds"))
        .expect("block JSON")
}

/// Finds one row by kind and subject.
fn row<'a>(rows: &'a [Value], kind: &str, subject: &str) -> &'a Value {
    rows.iter()
        .find(|row| row["_type"] == kind && row["subject"] == subject)
        .unwrap_or_else(|| panic!("a {kind} row for {subject} exists"))
}

#[test]
fn identity_axes_and_linear_flight_keep_tape_intervals() {
    let input = slab_with_events(concat!(
        r#"{"_type":"msg_send","at":10,"seq":0,"id":1,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","sent":10,"arrive":25,"bytes":64},"#,
        r#"{"_type":"log_write","at":30,"seq":1,"host":"00000000000000000000000000000002","slot":7,"era":0,"view":1,"msb":"1","lsb":"42"}"#,
    ));
    let block = out(&input, 0);
    assert_eq!(block["contract"], CONTRACT);
    assert_eq!(UVR_TIMELINE_ABI_VERSION, 3);
    assert_eq!(block["logical_from"], 0);
    assert_eq!(block["logical_to"], 100);
    assert_eq!(block["display_from"], 0);
    assert_eq!(block["display_to"], 100);
    let rows = block["rows"].as_array().expect("rows");
    for row in rows {
        if row["_type"] != "tick" {
            assert_eq!(
                row["at"], row["src_at"],
                "fact rows keep their tape instant"
            );
        }
    }
    let put = row(rows, "put", "ball:1");
    assert_eq!(put["at"], 10);
    let motion = row(rows, "move", "ball:1");
    assert_eq!(motion["keys"][0]["at"], 10);
    assert_eq!(motion["keys"][0]["v"], 0);
    assert_eq!(motion["keys"][1]["at"], 25);
    assert_eq!(motion["keys"][1]["v"], 1);
    assert_eq!(row(rows, "take", "ball:1")["at"], 25);
    assert_eq!(row(rows, "put", "cell:2:7")["at"], 30);
}

#[test]
fn cursor_must_equal_the_slabs_logical_start() {
    let input = slab_with_events_to(
        r#"{"_type":"journal_write","at":110,"seq":0,"host":"00000000000000000000000000000001","bytes":1}"#,
        100,
        200,
    );
    let error = transform(&input, 0).expect_err("a mismatched cursor is refused");
    assert!(
        error.contains("display_from 0 must equal logical_from 100"),
        "{error}"
    );
    let block = out(&input, 100);
    assert_eq!(block["display_from"], 100);
    assert_eq!(block["display_to"], 200);
}

#[test]
fn tick_arc_uses_the_original_200_ms_denominator() {
    let input = slab_with_events(
        r#"{"_type":"tick","at":10,"seq":0,"host":"00000000000000000000000000000002","next_due":60}"#,
    );
    let block = out(&input, 0);
    let rows = block["rows"].as_array().expect("rows");
    assert_eq!(row(rows, "put", "lead:2")["draw"]["window"], 200);
    let motion = row(rows, "move", "lead:2");
    assert_eq!(motion["keys"][0]["at"], 10);
    assert_eq!(motion["keys"][0]["v"], 0.25);
    assert_eq!(motion["keys"][1]["at"], 60);
    assert_eq!(motion["keys"][1]["v"], 0);
}

#[test]
fn drop_glyph_waits_for_the_next_tape_fact_not_a_display_beat() {
    let input = slab_with_events(concat!(
        r#"{"_type":"msg_drop","at":10,"seq":0,"id":9,"from":"00000000000000000000000000000001","to":"00000000000000000000000000000002","bytes":64},"#,
        r#"{"_type":"journal_write","at":20,"seq":1,"host":"00000000000000000000000000000001","bytes":1}"#,
    ));
    let block = out(&input, 0);
    let rows = block["rows"].as_array().expect("rows");
    assert_eq!(row(rows, "put", "drop:9")["at"], 10);
    assert_eq!(row(rows, "take", "drop:9")["at"], 20);
}

#[test]
fn committed_fixture_slabs_keep_identity_coordinates() {
    let fixture: Value = serde_json::from_str(include_str!(
        "../../browser/web/uvrscope/fixtures/tape-fixture-uvr-default.json"
    ))
    .expect("fixture JSON");
    let slabs = fixture.as_array().expect("fixture slabs");
    let mut cursor = 0;
    for slab in slabs {
        let from = slab["from"].as_u64().expect("from") as u32;
        let to = slab["to"].as_u64().expect("to") as u32;
        assert_eq!(from, cursor, "the fixture is contiguous");
        let block = out(&slab.to_string(), cursor);
        assert_eq!(block["display_from"], from);
        assert_eq!(block["display_to"], to);
        cursor = to;
    }
}
