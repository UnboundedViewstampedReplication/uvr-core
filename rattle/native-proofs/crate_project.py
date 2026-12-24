"""Writes the antt project that checks a Rattle crate's proofs natively.

Usage: crate_project.py RATTLE_ROOT CRATE_DIR PROJECT_DIR

RATTLE_ROOT is the fork's checkout of Rattle, whose build folder holds the
logic the compiler checked on Linux. CRATE_DIR holds the crate's specs/ and
proofs/. PROJECT_DIR receives antt-project.json and src/, with the crate's
specifications and proofs as its modules, and mounts every library of the
compiler's own project (bootstrap/proof/antt-project.json), by absolute path.
"""
import json
import re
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
    static_generated = project / "static-generated.iantt"
    if static_generated.exists():
        mounts["RattleGenerated"] = str(static_generated)
    module_files = sorted((project / "modules").glob("*.iantt"))
    for file in module_files:
        mounts[file.stem] = str(file.resolve())
    core_specs = project / "core-specs"
    shutil.rmtree(core_specs, ignore_errors=True)
    shutil.copytree(rattle_root / "library" / "core" / "specs", core_specs / "src")
    for source in (core_specs / "src").rglob("*.antt"):
        source.write_text(source.read_text().replace("Rattle.core.types", "Rattle-core-contracts"))
    specification_mounts = mounts | {"Rattle.core.specs": "."}
    json.dump(
        {"name": "RattleCoreSpecs", "mounts": specification_mounts,
         "native-extensions": ["nat", "char", "string"]},
        (core_specs / "antt-project.json").open("w"), indent=1)
    mounts["Rattle.core.specs"] = str(core_specs)
    needs = next((file.stem for file in module_files if file.stem.endswith("-crate-needs")), None)
    compiler_name = needs.removeprefix("Rattle-").removesuffix("-crate-needs") if needs else crate.name.replace("-", "_")
    shutil.rmtree(project / "src", ignore_errors=True)
    (project / "src").mkdir(parents=True, exist_ok=True)
    root = []
    for folder in ("specs", "proofs"):
        for file in sorted((crate / folder).glob("*.antt")):
            module = folder if file.stem == "Lib" else f"{folder}_{file.stem.lower()}"
            source = file.read_text().replace(
                f"Rattle.{compiler_name}.", f"Rattle-{compiler_name}-"
            ).replace("Rattle.core.types", "Rattle-core-contracts")
            source = re.sub(
                rf"Rattle-{re.escape(compiler_name)}[A-Za-z0-9_.-]*",
                lambda match: match.group(0).replace(".", "-"),
                source,
            )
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
