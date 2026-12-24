"""Builds a native-checking copy of Rattle's logic projects.

Usage: native_toolchain.py RATTLE_ROOT TOOLCHAIN_ROOT MODULES_DIR

Every project that mounted RattleGenerated's source mounts the exported
static interface instead, so a native check sees one library of that name.
The antt checkout itself is linked, not copied.
"""
import json
import shutil
import sys
from pathlib import Path


def main() -> int:
    rattle, toolchain, modules = (Path(a).resolve() for a in sys.argv[1:4])
    if toolchain.exists():
        shutil.rmtree(toolchain)
    for name in ("logic", "compiler", "bootstrap", "build", "library"):
        shutil.copytree(rattle / name, toolchain / name)
    (toolchain / "antt").symlink_to(rattle.parent / "antt", target_is_directory=True)
    generated = (modules / "RattleGenerated.iantt").resolve()
    count = 0
    for project in toolchain.rglob("antt-project.json"):
        data = json.loads(project.read_text())
        mounts = data.get("mounts", {})
        for name, where in list(mounts.items()):
            if name == "RattleGenerated":
                mounts[name] = str(generated)
                count += 1
            elif not Path(where).is_absolute():
                mounts[name] = str((project.parent / where).resolve())
        project.write_text(json.dumps(data, indent=1) + "\n")
    print(f"native toolchain: {count} generated-library mounts, at {toolchain}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
