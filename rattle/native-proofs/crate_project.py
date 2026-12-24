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
    for logic_project in (rattle_root / "logic").rglob("antt-project.json"):
        if "tests" not in logic_project.parts:
            mounts[json.loads(logic_project.read_text())["name"]] = str(logic_project.parent)
    for name, where in {
        "RattleFloats": "logic/floats",
        "RattleGenerated": "logic/generated",
        "RattleOwnership": "logic/ownership",
        "collections": "antt/port/collections",
        "seplogic": "antt/port/seplogic",
        "reals": "antt/lib/reals",
        "text": "antt/lib/native-text",
    }.items():
        mounts[name] = str((rattle_root / where).resolve())
    # No longer mounting generated interfaces as libraries; they go to --interfaces.
    module_files = sorted((project / "modules").glob("*.iantt"))
    needs = next((file.stem for file in module_files if file.stem.endswith("-crate-needs")), None)
    compiler_name = needs.removeprefix("Rattle-").removesuffix("-crate-needs") if needs else crate.name.replace("-", "_")
    module_files = sorted((project / "modules").glob("*.iantt"))
    # A `Name.iantt` file under src/ is the interface of <library>.Name, one
    # segment per folder (antt-elab interface.rs, standing_in). The first
    # segment of the module's path is the library; interface files are placed
    # by their module path and no `mod` line names them.
    for file in module_files:
        if "'" in file.name or file.stem.count(".") < 1:
            continue
        root, _, rest = file.stem.partition(".")
        library = project / "libs" / root
        target = library / "src" / Path(*rest.split("."))
        target = target.with_suffix(".iantt")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(file.read_bytes())
        mounts[root] = str(library)
    for library in sorted((project / "libs").iterdir()):
        (library / "antt-project.json").write_text(
            json.dumps({"name": library.name, "mounts": {}, "native-extensions": ["nat", "char", "string"]},
                       indent=1)
        )
        for parent in [library / "src", *[p for p in (library / "src").rglob("*") if p.is_dir()]]:
            modules = sorted(
                set(m.stem for m in parent.iterdir()
                    if (m.is_file() and m.suffix == ".iantt") or m.is_dir()) - {"Lib"}
            )
            if modules:
                (parent / "Lib.antt").write_text(
                    "\n".join(f"pub mod {m}" for m in modules) + "\n"
                )
    mounts.pop("Rattle.core.types", None)
    mounts.pop("Rattle.core.specs", None)
    module_files = sorted((project / "modules").glob("*.iantt"))
    shutil.rmtree(project / "src", ignore_errors=True)
    (project / "src").mkdir(parents=True, exist_ok=True)
    root = []
    for folder in ("specs", "proofs"):
        for file in sorted((crate / folder).glob("*.antt")):
            module = folder if file.stem == "Lib" else f"{folder}_{file.stem.lower()}"
            source = file.read_text().replace("Rattle.core.types", "Rattle.core.contracts")
            (project / "src" / f"{module}.antt").write_text(source)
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
