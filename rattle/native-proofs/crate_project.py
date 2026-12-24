"""Writes the antt project that checks a Rattle crate's proofs natively.

Usage: crate_project.py RATTLE_ROOT CRATE_DIR PROJECT_DIR

RATTLE_ROOT is the fork's checkout of Rattle, whose build folder holds the
logic the compiler checked on Linux. CRATE_DIR holds the crate's specs/ and
proofs/. PROJECT_DIR receives antt-project.json and src/, with the crate's
specifications and proofs as its modules, and mounts every library of the
compiler's own project (bootstrap/proof/antt-project.json), by absolute path.
"""
import json
import shutil
import sys
from pathlib import Path


def main() -> int:
    rattle_root, crate, project = (Path(a).resolve() for a in sys.argv[1:4])
    reference = rattle_root / "bootstrap" / "proof" / "antt-project.json"
    mounts = {}
    for name, where in json.loads(reference.read_text())["mounts"].items():
        mounts[name] = str((reference.parent / where).resolve())
    for name, where in {
        "RattleFloats": "logic/floats",
        "RattleGenerated": "logic/generated",
        "RattleOwnership": "logic/ownership",
    }.items():
        mounts[name] = str((rattle_root / where).resolve())
    for file in sorted((project / "modules").glob("*.iantt")):
        mounts[file.stem] = str(file.resolve())
    shutil.rmtree(project / "src", ignore_errors=True)
    (project / "src").mkdir(parents=True, exist_ok=True)
    root = []
    for folder in ("specs", "proofs"):
        for file in sorted((crate / folder).glob("*.antt")):
            module = folder if file.stem == "Lib" else f"{folder}_{file.stem.lower()}"
            shutil.copy(file, project / "src" / f"{module}.antt")
            root.append(f"pub mod {module}")
    (project / "src" / "Lib.antt").write_text("\n".join(root) + "\n")
    name = "Uvr" + "".join(part.capitalize() for part in crate.name.split("-"))
    json.dump(
        {"name": name, "mounts": mounts,
         "native-extensions": ["nat", "char", "string"]},
        (project / "antt-project.json").open("w"), indent=1)
    print(f"{name}: {len(mounts)} libraries mounted, sources in {project / 'src'}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
