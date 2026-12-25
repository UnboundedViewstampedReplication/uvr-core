//! Standalone solver coverage through the shipped `uvr-solve` executable.

use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output};

struct Scratch(PathBuf);

impl Scratch {
    fn new(name: &str) -> Self {
        let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join(".tmp")
            .join(format!("uvr-solve-{name}-{}", std::process::id()));
        fs::create_dir_all(&path).expect("create solver scratch directory");
        Self(path)
    }

    fn configuration(&self, name: &str, era: u32, view: u32, members: &[u32]) -> PathBuf {
        let path = self.0.join(name);
        let mut text = format!("era {era} view {view}\n");
        for node in members {
            text.push_str(&format!("node {node} 1 1\n"));
        }
        fs::write(&path, text).expect("write solver configuration");
        path
    }

    fn run(&self, current: &PathBuf, target: &PathBuf, slot: u64) -> Output {
        Command::new(env!("CARGO_BIN_EXE_uvr-solve"))
            .arg(current)
            .arg(target)
            .arg(slot.to_string())
            .output()
            .expect("run uvr-solve")
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn standalone_solver_emits_the_replacement_schedule() {
    let scratch = Scratch::new("replacement");
    let current = scratch.configuration("current.txt", 1, 0, &[1, 2, 3]);
    let target = scratch.configuration("target.txt", 1, 0, &[1, 2, 4]);
    let output = scratch.run(&current, &target, 10);
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).expect("UTF-8 solver output");
    let steps: Vec<&str> = stdout.lines().collect();
    assert_eq!(steps.len(), 4, "{stdout}");
    assert!(
        steps[0].starts_with("slot 11 era 2 view 3 ops join 4 at 2,nominate 0 +3"),
        "{stdout}"
    );
    assert!(
        steps[1].starts_with("slot 12 era 3 view 4 ops increment 4,nominate 3 +1"),
        "{stdout}"
    );
    assert!(
        steps[2].starts_with("slot 13 era 4 view 6 ops decrement 3,nominate 4 +2"),
        "{stdout}"
    );
    assert_eq!(steps[3], "slot 14 era 5 view 9 ops leave 3,nominate 6 +3");
}

#[test]
fn standalone_solver_reports_an_unreachable_target() {
    let scratch = Scratch::new("unreachable");
    let current = scratch.configuration("current.txt", 1, 0, &[1, 2, 3]);
    let target = scratch.configuration("target.txt", 1, 0, &[1]);
    let output = scratch.run(&current, &target, 10);
    assert!(!output.status.success());
    assert_eq!(
        String::from_utf8(output.stdout).expect("UTF-8 solver output"),
        "unreachable\n"
    );
}

#[test]
fn standalone_solver_rejects_malformed_configuration() {
    let scratch = Scratch::new("malformed");
    let current = scratch.configuration("current.txt", 1, 0, &[1, 2, 3]);
    let target = scratch.0.join("target.txt");
    fs::write(&target, "era 1 view 0\nnode not-a-number 1 1\n").expect("write malformed target");
    let output = scratch.run(&current, &target, 10);
    assert!(!output.status.success());
    assert!(String::from_utf8_lossy(&output.stderr).contains("line 2: bad node"));
}
