#!/usr/bin/env python3
"""The native project generator keeps specifications and proofs distinct."""

import json
import pathlib
import subprocess
import tempfile
import unittest


class CrateProjectTests(unittest.TestCase):
    def test_specs_and_proofs_do_not_overwrite_each_other(self):
        with tempfile.TemporaryDirectory() as directory:
            root = pathlib.Path(directory)
            reference = root / "rattle/bootstrap/proof"
            reference.mkdir(parents=True)
            (reference / "antt-project.json").write_text(json.dumps({"mounts": {}}))
            for folder in ("logic/floats", "logic/generated", "logic/ownership"):
                (root / "rattle" / folder).mkdir(parents=True)

            crate = root / "crate"
            (crate / "specs").mkdir(parents=True)
            (crate / "proofs").mkdir(parents=True)
            (crate / "specs/Lib.antt").write_text("-- the specification\n")
            (crate / "proofs/Lib.antt").write_text("-- the proof\n")
            (crate / "proofs/Invariants.antt").write_text("-- the invariants\n")

            project = root / "project"
            (project / "modules").mkdir(parents=True)
            (project / "src").mkdir()
            (project / "src/stale.antt").write_text("-- stale output\n")
            subprocess.run(
                ["python3", "rattle/native-proofs/crate_project.py",
                 str(root / "rattle"), str(crate), str(project)],
                check=True,
            )

            self.assertEqual((project / "src/specs.antt").read_text(), "-- the specification\n")
            self.assertEqual((project / "src/proofs.antt").read_text(), "-- the proof\n")
            self.assertEqual((project / "src/proofs_invariants.antt").read_text(), "-- the invariants\n")
            self.assertFalse((project / "src/stale.antt").exists())
            root_module = (project / "src/Lib.antt").read_text()
            self.assertIn("pub mod specs", root_module)
            self.assertIn("pub mod proofs", root_module)
            self.assertIn("pub mod proofs_invariants", root_module)


if __name__ == "__main__":
    unittest.main()
