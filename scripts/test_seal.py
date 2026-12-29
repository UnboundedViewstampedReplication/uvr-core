#!/usr/bin/env python3
"""Tests for scripts/seal.py and the generated record validators
(generated/seal.py, generated/run.py via the generated/__init__.py
barrel).

Standard library only. Scratch directories come from tempfile (macOS
system temp), never /tmp and never inside the sealed folders.
"""

import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))


def load_module(name: str, relative: str):
    spec = importlib.util.spec_from_file_location(name, ROOT / relative)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


seal = load_module("seal_tool", "scripts/seal.py")

import generated

validate_seal = generated.validate_seal
validate_run = generated.validate_run


def run_seal(*args, cwd=ROOT, env=None):
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts/seal.py"), *args],
        capture_output=True, text=True, cwd=str(cwd),
        env={**os.environ, **(env or {})})


# Insertion order matters; the seal must not.
ORDERS = {
    "first": ["gamma.txt", "a/alpha.txt", "nested/c/d.txt", "b/beta.txt"],
    "second": ["nested/c/d.txt", "b/beta.txt", "a/alpha.txt", "gamma.txt"],
}
# The same bytes under the same relative paths, always.
CONTENTS = {
    "gamma.txt": "gamma\n",
    "a/alpha.txt": "alpha\n",
    "b/beta.txt": "beta\n",
    "nested/c/d.txt": "d\n",
}
FILES = sorted(CONTENTS, key=lambda rel: rel.encode())


def make_tree(base: Path, order: list[str]) -> Path:
    folder = base / "tree"
    for rel in order:
        path = folder / rel
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(CONTENTS[rel])
    return folder



def entries_of(folder: Path, record_path: Path | None = None) -> list[str]:
    return seal.listing(folder, record_path)


def seal_of(folder: Path) -> str:
    return seal.seal_of(folder, entries_of(folder))


def seal_record(folder: Path, seal_value: str, nested: bool = False) -> dict:
    record_value = {
        "folder": folder.name,
        "seal": seal_value,
        "files": [
            {"path": rel, "sha256": hashlib.sha256(
                CONTENTS[rel].encode()).hexdigest()}
            for rel in FILES
        ],
    }
    if not nested:
        record_value["_type"] = "seal"
    return record_value


class TestListingAndSeal(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="seal-test-")
        self.base = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def test_repeated_runs_agree(self):
        folder = make_tree(self.base, ORDERS["first"])
        self.assertEqual(seal_of(folder), seal_of(folder))

    def test_creation_order_does_not_matter(self):
        first = make_tree(self.base / "one", ORDERS["first"])
        second = make_tree(self.base / "two", ORDERS["second"])
        self.assertEqual(seal_of(first), seal_of(second))

    def test_listing_is_sorted_by_path_bytes(self):
        folder = make_tree(self.base, ORDERS["second"])
        rels = entries_of(folder)
        self.assertEqual(rels, sorted(rels, key=lambda rel: rel.encode()))
        self.assertEqual(len(rels), len(set(rels)))

    def test_every_regular_file_is_included(self):
        folder = make_tree(self.base, ORDERS["first"])
        (folder / ".hidden").write_text("hidden\n")
        (folder / "no-extension").write_text("plain\n")
        rels = entries_of(folder)
        self.assertIn(".hidden", rels)
        self.assertIn("no-extension", rels)


class TestSealChanges(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="seal-test-")
        self.base = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        self.folder = make_tree(self.base, ORDERS["first"])

    def test_byte_change_flips_the_seal(self):
        before = seal_of(self.folder)
        (self.folder / "a/alpha.txt").write_text("ALPHA\n")
        self.assertNotEqual(seal_of(self.folder), before)

    def test_check_reports_changed_then_holds_again(self):
        record_path = self.base / "r.json"
        done = run_seal(str(self.folder), "--record", str(record_path))
        self.assertEqual(done.returncode, 0, done.stderr)
        before = seal_of(self.folder)
        (self.folder / "a/alpha.txt").write_text("ALPHA\n")
        checked = run_seal(str(self.folder), "--check", str(record_path))
        self.assertEqual(checked.returncode, 1)
        self.assertIn("~ changed  a/alpha.txt", checked.stdout)
        self.assertIn(before, checked.stdout)
        (self.folder / "a/alpha.txt").write_text(CONTENTS["a/alpha.txt"])
        held = run_seal(str(self.folder), "--check", str(record_path))
        self.assertEqual(held.returncode, 0, held.stdout + held.stderr)
        self.assertIn("holds:", held.stdout)

    def test_added_and_removed_files_are_reported(self):
        record_path = self.base / "r.json"
        done = run_seal(str(self.folder), "--record", str(record_path))
        self.assertEqual(done.returncode, 0, done.stderr)
        (self.folder / "new").mkdir()
        (self.folder / "new/arrived.txt").write_text("arrived\n")
        (self.folder / "b/beta.txt").unlink()
        checked = run_seal(str(self.folder), "--check", str(record_path))
        self.assertEqual(checked.returncode, 1)
        self.assertIn("+ added    new/arrived.txt", checked.stdout)
        self.assertIn("- removed  b/beta.txt", checked.stdout)

    def test_unsorted_files_cannot_carry_the_verifying_seal(self):
        # Sortedness is a prose obligation, not a schema form (RFC 8927 has
        # no regex and no order), so the schema validator accepts an
        # unsorted files array; the seal itself is what rejects it.
        before = seal_of(self.folder)
        good = seal_record(self.folder, before)
        order = list(reversed(FILES))
        unsorted_digest = hashlib.sha256("".join(
            f"{hashlib.sha256(CONTENTS[rel].encode()).hexdigest()}"
            f"  {rel}\n" for rel in order).encode()).hexdigest()
        self.assertEqual(validate_seal(good), [])
        self.assertNotEqual(unsorted_digest, before)


class TestExcludes(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="seal-test-")
        self.base = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        self.folder = make_tree(self.base, ORDERS["first"])

    def test_exclude_matching_nothing_makes_no_difference(self):
        before = entries_of(self.folder)
        (self.folder / ".seal").write_text("# nothing matches\n"
                                           "absent.txt\nno/such/path\n")
        self.assertEqual(entries_of(self.folder), before)

    def test_seal_named_excludes_leave_the_seal(self):
        with_seal = seal_of(self.folder)
        (self.folder / ".seal").write_text("b/beta.txt\n")
        rels = entries_of(self.folder)
        self.assertNotIn("b/beta.txt", rels)
        self.assertNotEqual(seal_of(self.folder), with_seal)

    def test_dot_seal_is_never_a_sealed_input(self):
        (self.folder / ".seal").write_text("# configuration only\n")
        with_marker = entries_of(self.folder)
        self.assertNotIn(".seal", with_marker)
        (self.folder / ".seal").write_text("# another comment\n")
        self.assertEqual(entries_of(self.folder), with_marker)


class TestRecords(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="seal-test-")
        self.base = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        self.folder = make_tree(self.base, ORDERS["first"])

    def test_record_written_inside_the_folder_excludes_itself(self):
        record_path = self.folder / "record.json"
        done = run_seal(str(self.folder), "--record", str(record_path))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertTrue(record_path.exists())
        self.assertNotIn("record.json", entries_of(self.folder, record_path))
        checked = run_seal(str(self.folder), "--check", str(record_path))
        self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)

    def test_record_validates_against_the_schema(self):
        done = run_seal(str(self.folder), "--record", str(self.base / "r.json"))
        self.assertEqual(done.returncode, 0, done.stderr)
        with open(self.base / "r.json") as handle:
            value = json.load(handle)
        self.assertEqual(value["_type"], "seal")
        self.assertEqual(validate_seal(value),
                         [], f"bad: {validate_seal(value)}")

    def test_run_record_validates_against_the_schema(self):
        good = {
            "_type": "run",
            "command": "make check",
            "exit_code": 0,
            "seconds": 12.5,
            "seal": seal_record(self.folder, seal_of(self.folder),
                                nested=True),
        }
        self.assertEqual(validate_run(good), [])

    def test_validators_cross_check_each_other_on_the_type(self):
        seal_value = seal_record(self.folder, seal_of(self.folder))
        self.assertEqual(validate_seal(seal_value), [])
        # A run validator refuses a seal record on _type: a seal record is
        # not a run.
        self.assertNotEqual(validate_run(seal_value), [])
        self.assertIn("/_type", validate_run(seal_value)[0]["instancePath"])
        run_value = {
            "_type": "run", "command": "x", "exit_code": 0,
            "seal": seal_record(self.folder, seal_of(self.folder),
                                nested=True),
        }
        self.assertEqual(validate_run(run_value), [])
        # And a seal validator refuses a run record on _type.
        self.assertNotEqual(validate_seal(run_value), [])
        self.assertIn("/_type", validate_seal(run_value)[0]["instancePath"])

    def test_embedded_seal_of_a_run_record_may_not_carry_type(self):
        # The nested seal is a plain properties form in the schema: _type
        # belongs to the record document, not to its seal embed.
        run_value = {
            "_type": "run", "command": "x", "exit_code": 0,
            "seal": seal_record(self.folder, seal_of(self.folder)),
        }
        self.assertNotEqual(validate_run(run_value), [])

    def test_repr_string_in_a_numbered_field_is_rejected(self):
        run_value = {
            "_type": "run", "command": "x", "exit_code": "[0]",
            "seal": seal_record(self.folder, seal_of(self.folder),
                                nested=True),
        }
        self.assertNotEqual(validate_run(run_value), [])
        run_value["exit_code"] = 0
        self.assertEqual(validate_run(run_value), [])

    def test_unknown_key_is_rejected(self):
        tainted = seal_record(self.folder, seal_of(self.folder))
        tainted["notes"] = "extra"
        self.assertNotEqual(validate_seal(tainted), [])
        run_value = {
            "_type": "run", "command": "x", "exit_code": 0,
            "seal": seal_record(self.folder, seal_of(self.folder),
                                nested=True),
            "notes": "extra",
        }
        self.assertNotEqual(validate_run(run_value), [])

    def test_unknown_and_missing_type_are_rejected(self):
        self.assertNotEqual(validate_seal({"_type": "mystery"}), [])
        self.assertNotEqual(validate_run({"_type": "mystery"}), [])
        self.assertNotEqual(validate_seal({}), [])
        self.assertNotEqual(validate_run({}), [])
        self.assertNotEqual(validate_seal(["seal"]), [])
        self.assertNotEqual(validate_run(["seal"]), [])

    def test_float_seconds_and_int_exit_code_are_typed(self):
        run_value = {
            "_type": "run", "command": "x", "exit_code": 0.5,
            "seal": seal_record(self.folder, seal_of(self.folder),
                                nested=True),
        }
        self.assertNotEqual(validate_run(run_value), [])
        run_value["exit_code"] = "0"
        self.assertNotEqual(validate_run(run_value), [])

    def test_broken_record_json_fails_closed(self):
        broken = self.base / "broken.json"
        broken.write_text("{not json")
        checked = run_seal(str(self.folder), "--check", str(broken))
        self.assertEqual(checked.returncode, 2, checked.stdout + checked.stderr)

    def test_check_refuses_a_record_without_seal_and_files(self):
        empty = self.base / "empty.json"
        empty.write_text('{"_type": "seal"}\n')
        checked = run_seal(str(self.folder), "--check", str(empty))
        self.assertEqual(checked.returncode, 2, checked.stdout + checked.stderr)


class TestCommandLine(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="seal-test-")
        self.base = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        self.folder = make_tree(self.base, ORDERS["first"])

    def test_bare_command_prints_one_seal_line(self):
        done = run_seal(str(self.folder))
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.strip().splitlines(),
                         [seal_of(self.folder)])

    def test_list_prints_hashes_then_the_seal(self):
        done = run_seal(str(self.folder), "--list")
        self.assertEqual(done.returncode, 0, done.stderr)
        lines = done.stdout.strip().splitlines()
        self.assertEqual(len(lines), len(FILES) + 1)
        self.assertEqual(lines[-1], seal_of(self.folder))
        for rel, line in zip(FILES, lines):
            digest = hashlib.sha256(CONTENTS[rel].encode()).hexdigest()
            self.assertEqual(line, f"{digest}  {rel}")

    def test_not_a_directory_fails_closed(self):
        done = run_seal(str(self.base / "missing"))
        self.assertEqual(done.returncode, 2, done.stdout + done.stderr)

    def test_unreadable_file_fails_closed(self):
        if os.geteuid() == 0:
            self.skipTest("running as root ignores file permissions")
        victim = self.folder / "a/alpha.txt"
        victim.chmod(0o000)
        try:
            done = run_seal(str(self.folder))
            self.assertEqual(done.returncode, 2, done.stdout + done.stderr)
        finally:
            victim.chmod(0o644)

    def test_conflicting_actions_fail(self):
        done = run_seal(str(self.folder), "--list", "--suggest")
        self.assertEqual(done.returncode, 2)

    def test_record_and_check_round_trip_formal_uvr_tla(self):
        folder = ROOT / "formal/uvr-tla"
        record_path = self.base / "uvr-tla.json"
        done = run_seal(str(folder), "--record", str(record_path))
        self.assertEqual(done.returncode, 0, done.stderr)
        checked = run_seal(str(folder), "--check", str(record_path))
        self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)
        self.assertIn("holds:", checked.stdout)
        bare = run_seal(str(folder))
        self.assertEqual(bare.stdout.strip(), seal_of(folder))


class TestSuggest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory(prefix="seal-test-")
        self.base = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)
        self.folder = self.base / "repo"
        self.folder.mkdir()
        (self.folder / ".gitignore").write_text("ignored.log\n")
        (self.folder / "tracked.txt").write_text("tracked\n")
        (self.folder / "untracked.txt").write_text("untracked\n")
        (self.folder / "ignored.log").write_text("ignored\n")
        env = dict(os.environ,
                   GIT_DIR=str(self.base / "git-dir"),
                   GIT_WORK_TREE=str(self.folder),
                   GIT_AUTHOR_NAME="t", GIT_AUTHOR_EMAIL="t@t",
                   GIT_COMMITTER_NAME="t", GIT_COMMITTER_EMAIL="t@t")
        subprocess.run(["git", "init", "-q", str(self.base / "git-dir")],
                       check=True, env=env)
        subprocess.run(["git", "add", "tracked.txt"],
                       cwd=str(self.folder), check=True, env=env)
        subprocess.run(["git", "commit", "-q", "-m", "init"],
                       cwd=str(self.base / "git-dir"), check=True, env=env)
        self.env = env

    def test_suggest_prints_only_files_git_does_not_list(self):
        done = run_seal(str(self.folder), "--suggest", env=self.env)
        self.assertEqual(done.returncode, 0, done.stderr)
        self.assertEqual(done.stdout.strip().splitlines(), ["ignored.log"])

    def test_suggest_writes_nothing(self):
        run_seal(str(self.folder), "--suggest", env=self.env)
        self.assertFalse((self.folder / ".seal").exists())

    def test_suggest_outside_a_repository_fails_closed(self):
        outside = self.base / "no-repo"
        outside.mkdir()
        (outside / "tracked.txt").write_text("tracked\n")
        (outside / "untracked.txt").write_text("untracked\n")
        done = run_seal(str(outside), "--suggest")
        self.assertEqual(done.returncode, 2, done.stdout + done.stderr)


class TestEvidence(unittest.TestCase):
    """The validators over every committed record in evidence/.

    The invariant: any committed record that carries `_type`, or that a
    value-preserving `_type` insertion alone can make valid under its
    matching schema, must validate. The pass/fail list is printed for the
    report.
    """

    EVIDENCE = ROOT / "formal/uvr-lean/evidence"

    def test_records_of_evidence(self):
        records = sorted(str(path.relative_to(self.EVIDENCE))
                         for path in self.EVIDENCE.rglob("*.json"))
        self.assertTrue(records, "the evidence corpus is missing")
        passing, historic = [], []
        for rel in records:
            with open(self.EVIDENCE / rel) as handle:
                try:
                    value = json.load(handle)
                except json.JSONDecodeError:
                    self.fail(f"unreadable JSON: {rel}")
            if not isinstance(value, dict):
                historic.append(rel)
                print(f"validator: FAIL  {rel} (historic, no _type makes it "
                      "valid)", file=sys.stderr)
                continue
            expected = {"seal": validate_seal, "run": validate_run}.get(
                value.get("_type"))
            if expected is not None:
                self.assertEqual(expected(value), [], f"{rel} carries _type "
                                                  "but fails")
                passing.append(rel)
                continue
            taker = False
            for record_type, validator in (("seal", validate_seal),
                                           ("run", validate_run)):
                candidate = dict(value)
                candidate["_type"] = record_type
                if not validator(candidate):
                    taker = True
            if taker:
                print(f"validator: PASS  {rel}", file=sys.stderr)
                passing.append(rel)
            else:
                print(f"validator: FAIL  {rel} (historic, no _type makes it "
                      "valid)", file=sys.stderr)
                historic.append(rel)
        print(f"validator: {len(passing)} pass, {len(historic)} historic "
              "fail", file=sys.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
