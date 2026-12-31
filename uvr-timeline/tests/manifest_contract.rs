//! Manifest contract: the dependency surface and the placement laws of
//! `uvr-timeline`, mirroring the root crate's pattern — `include_str!`
//! plus std string operations only, deliberately: pulling in a TOML crate
//! to police the dependency set would be self-defeating.

/// The manifest under test, embedded so the assertions cannot drift from
/// the manifest that produced this test binary.
const MANIFEST: &str = include_str!("../Cargo.toml");

/// The crate root under test, embedded for the same reason.
const LIB_RS: &str = include_str!("../src/lib.rs");

/// Returns the body of the `[name]` table: the text after the header line
/// up to the next line beginning with `[`.
fn table<'a>(manifest: &'a str, name: &str) -> Option<&'a str> {
    let header = format!("\n[{name}]\n");
    let start = manifest.find(&header)? + header.len();
    let body = &manifest[start..];
    match body.find("\n[") {
        Some(end) => Some(&body[..end]),
        None => Some(body),
    }
}

/// A manifest line that declares a dependency: `key = ...` at column
/// zero, ignoring blank lines and comments.
fn is_dependency_line(line: &str) -> bool {
    match line.chars().next() {
        None => false,
        Some('#') => false,
        Some(c) if c.is_whitespace() => false,
        Some(_) => line.contains('='),
    }
}

/// The name a dependency line declares: the text left of the first `=`.
fn dependency_name(line: &str) -> &str {
    line.split('=').next().unwrap_or(line).trim()
}

#[test]
fn dependency_set_is_exactly_serde_json() {
    let deps = table(MANIFEST, "dependencies").expect("[dependencies] table must exist");
    let mut declared: Vec<&str> = deps
        .lines()
        .filter(|line| is_dependency_line(line))
        .map(dependency_name)
        .collect();
    declared.sort_unstable();
    assert_eq!(
        declared,
        vec!["serde_json"],
        "[dependencies] must name exactly {{serde_json}} — the pinned generator's rust \
         target emits `use serde_json::Value;` and nothing else earns a supply-chain seat"
    );
    assert!(
        deps.contains("preserve_order"),
        "serde_json must carry the preserve_order feature: the canonical serialisation \
         law (B0: literal keys in schema field order) is mechanical only with an \
         insertion-ordered map — without it serde_json sorts keys alphabetically and \
         cross-language byte-identity drifts"
    );
}

#[test]
fn placement_laws_hold() {
    assert!(
        MANIFEST.contains("publish = false"),
        "publish = false, the solver-verus pattern"
    );
    assert!(
        MANIFEST.contains("rust-version = \"1.96\""),
        "the 1.96 pin is declared and UNTOUCHED"
    );
    assert!(
        MANIFEST.contains("edition = \"2024\""),
        "edition 2024, the tree's law"
    );
    assert!(
        !MANIFEST.contains("[workspace]"),
        "no workspace table: a standalone crate"
    );
    assert!(
        MANIFEST.contains("name = \"uvr_timeline\""),
        "the lib target is uvr_timeline"
    );
    assert!(
        MANIFEST.contains("\"cdylib\"") && MANIFEST.contains("\"rlib\""),
        "crate-type carries both rlib (tests) and cdylib (wasm)"
    );
    assert!(
        !MANIFEST.contains("[features]"),
        "no feature table: nothing is optional here"
    );
}

#[test]
fn lib_root_denies_unsafe_and_missing_docs() {
    assert!(
        LIB_RS.contains("#![deny(missing_docs)]"),
        "src/lib.rs carries #![deny(missing_docs)]: every public item states its intent"
    );
    assert!(
        LIB_RS.contains("#![deny(unsafe_code)]"),
        "src/lib.rs carries #![deny(unsafe_code)]: the pointer seam carries scoped, documented #[allow(unsafe_code)] blocks, exactly as the root's law words it"
    );
}

#[test]
fn generated_barrel_names_every_schema() {
    let mod_rs = include_str!("../src/generated/mod.rs");
    for stem in [
        "sim_event",
        "journal_record",
        "tape_event",
        "tape_slab",
        "tape_request",
        "timeline_row",
        "timeline_block",
    ] {
        assert!(
            mod_rs.contains(&format!("pub mod {stem};")),
            "the generated barrel declares pub mod {stem}"
        );
    }
}
