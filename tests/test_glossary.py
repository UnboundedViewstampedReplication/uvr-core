"""Glossary lookup resolves every wording an `- alias:` bullet declares.

An alias bullet may carry several wordings separated by ';'. `index_terms`
tokenises them, so each wording is a declared alias and a duplicate-guarded
key; `lookup` must use the same tokenisation, or a wording after the first
semicolon is declared and guarded yet unreachable by name.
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


if __name__ == "__main__":
    unittest.main()
