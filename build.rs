//! Make the optional Zig storage library visible to every Cargo lane.
//!
//! `make zig` builds the library. Once it exists, examples that link it need
//! no lane-specific linker flags; before then, their build scripts document
//! the required `make zig` step.

use std::path::PathBuf;

fn main() {
    if std::env::var_os("CARGO_FEATURE_RATTLE_CORE").is_some() {
        println!("cargo:rustc-check-cfg=cfg(rattle_enabled)");
        if let Ok(library) = std::env::var("RATTLE_CORE_LIB") {
            println!("cargo:rustc-cfg=rattle_enabled");
            println!("cargo:rustc-link-arg={library}");
        }
    }

    let root = PathBuf::from(std::env::var_os("CARGO_MANIFEST_DIR").expect("manifest directory"));
    let library = root.join(".zig/build/libuvr_sb.a");
    println!("cargo:rerun-if-changed={}", library.display());
    if library.is_file() {
        println!(
            "cargo:rustc-link-search=native={}",
            library.parent().expect("library directory").display()
        );
    }
}
