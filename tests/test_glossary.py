"""Glossary alias wordings are declared once and honoured on every path.

An alias bullet may carry several wordings separated by ';'. `index_terms`
tokenises them, so each wording is a declared alias and a duplicate-guarded
key; `lookup` must use the same tokenisation, or a wording after the first
semicolon is declared and guarded yet unreachable by name. `add`'s duplicate
guard must use it too, or a semicolon bullet in an import hides a clash
against an already-indexed wording and the glossary gains a duplicate alias.
"""

import contextlib
import io
import re
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GLOSSARY = ROOT / "scripts" / "glossary.py"
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from scripts import glossary  # noqa: E402  repository root is the package root

FIXTURE = """\
# fixture of a semicolon alias list
## T01
- term: Fold engine
- alias: checker; legality gate (Paragraph 005 / S1); fold gate
- source: fixture
## T02
- term: Nemesis harness
- alias: maelstrom-lin-kv; the lin-kv host
- source: fixture
"""


class SemicolonAliasLookup(unittest.TestCase):
    """The reproduction, on the shipped glossary, through the CLI."""

    def test_lookup_resolves_the_declared_semicolon_aliases(self):
        for name in ("lin-kv", "Maelstrom"):
            with self.subTest(alias=name):
                result = subprocess.run(
                    [sys.executable, str(GLOSSARY), "lookup", name],
                    cwd=ROOT, capture_output=True, text=True, timeout=60,
                )
                self.assertEqual(result.returncode, 0,
                                 result.stdout + result.stderr)
                self.assertRegex(result.stdout.strip(),
                                 rf"^{re.escape(name)} -> T\d+")


class FixtureTerms(unittest.TestCase):
    """The terms file as a fixture: the tool's own parser, pointed at scratch."""

    def setUp(self):
        scratch = ROOT / ".tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        terms = Path(temporary.name) / "glossary_terms.md"
        terms.write_text(FIXTURE, encoding="utf-8")
        self.addCleanup(setattr, glossary, "TERMS", glossary.TERMS)
        glossary.TERMS = terms

    def lookup(self, name, case_sensitive=False):
        """(status, output); status 0 resolves, 1 carries the refusal."""
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                glossary.lookup(name, case_sensitive)
        except SystemExit as failure:
            return 1, f"{failure.code}\n{out.getvalue()}"
        return 0, out.getvalue()


class IndexAndLookupShareAliasTokenisation(FixtureTerms):
    def test_every_indexed_alias_wording_resolves_to_its_code(self):
        index = glossary.index_terms(glossary.TERMS.read_text(encoding="utf-8"))
        # the wordings after the first ';' are declared aliases, not just guarded
        self.assertEqual(index.get("LEGALITY GATE"), "T01")
        self.assertEqual(index.get("THE LIN-KV HOST"), "T02")
        for key, code in index.items():
            with self.subTest(key=key):
                status, out = self.lookup(key)
                self.assertEqual(status, 0, out)
                self.assertIn(f"-> {code}", out)


class LookupPreservesExistingBehaviour(FixtureTerms):
    def test_term_lookup_and_case_folding(self):
        for name in ("fold engine", "FOLD ENGINE", "Fold Engine"):
            with self.subTest(name=name):
                status, out = self.lookup(name)
                self.assertEqual(status, 0, out)
                self.assertIn("-> T01", out)

    def test_case_sensitive_flag_takes_case_as_the_signal(self):
        status, out = self.lookup("checker", case_sensitive=True)
        self.assertEqual(status, 0, out)
        self.assertIn("-> T01", out)
        status, out = self.lookup("CHECKER", case_sensitive=True)
        self.assertEqual(status, 1, out)
        self.assertIn("no concept named 'CHECKER'", out)

    def test_unknown_name_still_reports_partial_alias_hits(self):
        status, out = self.lookup("legality")
        self.assertEqual(status, 1, out)
        self.assertIn("no concept named 'legality'; 1 partial alias hit(s)", out)


class AddGuardSharesIndexAliasTokenisation(unittest.TestCase):
    """`add`'s duplicate guard, on scratch: the terms file as a fixture."""

    FIXTURE = """\
## T01
- term: Linear key-value store
- alias: lin-kv
- source: fixture
"""

    def setUp(self):
        scratch = ROOT / ".tmp"
        scratch.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(temporary.cleanup)
        self.terms = Path(temporary.name) / "glossary_terms.md"
        self.terms.write_text(self.FIXTURE, encoding="utf-8")
        self.addCleanup(setattr, glossary, "TERMS", glossary.TERMS)
        glossary.TERMS = self.terms
        self.imports = Path(temporary.name)

    def run_add_import(self, body):
        """Write `body` as the import file, run `add`, return its output."""
        import_path = self.imports / "import.md"
        import_path.write_text(body, encoding="utf-8")
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            glossary.add(import_path, "docs/import.md")
        return out.getvalue()

    def run_add(self, alias_bullet):
        """Append one record whose alias bullet is `alias_bullet`; return the
        tool's output against the terms file as it then stands."""
        return self.run_add_import(
            "## import\n"
            "- term: Maelstrom harness\n"
            f"- alias: {alias_bullet}\n"
        )

    def test_a_semicolon_alias_bullet_clashes_with_an_indexed_wording(self):
        before = self.terms.read_text(encoding="utf-8")
        for bullet in ("lin-kv; linear KV", "maelstrom runner; lin-kv"):
            with self.subTest(bullet=bullet):
                self.terms.write_text(before, encoding="utf-8")
                out = self.run_add(bullet)
                self.assertIn("appended: 0", out)
                self.assertIn("skipped (already present): 1", out)
                self.assertIn("already indexed as T01", out)
                self.assertEqual(self.terms.read_text(encoding="utf-8"), before)

    def test_re_adding_the_same_import_appends_once_then_skips(self):
        before = self.terms.read_text(encoding="utf-8")
        out = self.run_add("maelstrom runner; lin-kv host")
        self.assertIn("appended: 1", out)
        self.assertNotEqual(self.terms.read_text(encoding="utf-8"), before)
        appended = self.terms.read_text(encoding="utf-8")
        out = self.run_add("maelstrom runner; lin-kv host")
        self.assertIn("appended: 0", out)
        self.assertIn("skipped (already present): 1", out)
        self.assertEqual(self.terms.read_text(encoding="utf-8"), appended)

    def test_a_record_appended_this_run_guards_later_records(self):
        cases = (
            ("alias against an earlier alias",
             "## first\n"
             "- term: Foo\n"
             "- alias: bar; baz\n"
             "## second\n"
             "- term: Qux\n"
             "- alias: bar\n",
             "'Qux' alias 'bar' already indexed as T02"),
            ("term against an earlier alias",
             "## first\n"
             "- term: Foo\n"
             "- alias: bar\n"
             "## second\n"
             "- term: bar\n",
             "'bar' already indexed as T02"),
        )
        for name, body, message in cases:
            with self.subTest(case=name):
                self.terms.write_text(self.FIXTURE, encoding="utf-8")
                out = self.run_add_import(body)
                self.assertIn("appended: 1", out)
                self.assertIn("skipped (already present): 1", out)
                self.assertIn(message, out)
                text = self.terms.read_text(encoding="utf-8")
                self.assertEqual(text.count("## "), 2)


if __name__ == "__main__":
    unittest.main()
