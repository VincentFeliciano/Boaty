#!/usr/bin/env python3
"""Pre-support a folder of models with Boaty, from a script or an AI agent.

Runs Boaty's own support engine in batch mode (no window opens, and it works while Boaty is open),
saves "<name>-supported.stl" for every STL, OBJ and PLY it finds, and prints a summary.

Examples
    python boaty_presupport.py "C:\\Minis"
    python boaty_presupport.py "C:\\Minis" --out "C:\\Minis\\Supported" --thickness light --density 6 --orient
    python boaty_presupport.py model1.stl model2.obj --lift 4 --style tree --json

Every option after the models is passed to Boaty unchanged; run with --boaty-help to list them.
Use it from your own Python too:

    from boaty_presupport import presupport
    report = presupport(["C:/Minis"], ["--thickness", "light", "--orient"])
    for m in report["models"]:
        print(m["status"], m["output"])

Only the Python standard library is needed.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

__all__ = ["find_boaty", "presupport"]


def find_boaty() -> str:
    """Path to Boaty.exe: $BOATY_EXE, the usual install folders, or Boaty on PATH."""
    env = os.environ.get("BOATY_EXE")
    if env:
        return env
    candidates = []
    for var in ("LOCALAPPDATA", "PROGRAMFILES", "PROGRAMFILES(X86)"):
        base = os.environ.get(var)
        if base:
            candidates.append(Path(base) / "Programs" / "Boaty" / "Boaty.exe")
            candidates.append(Path(base) / "Boaty" / "Boaty.exe")
    for c in candidates:
        if c.is_file():
            return str(c)
    on_path = shutil.which("Boaty") or shutil.which("boaty")
    if on_path:
        return on_path
    raise FileNotFoundError("Boaty.exe not found. Install Boaty, or set BOATY_EXE to its full path.")


def presupport(models: list[str], options: list[str] | None = None, *, on_event=None, exe: str | None = None) -> dict:
    """Pre-supports the given model files or folders; returns Boaty's report (see report.json).

    on_event, if given, is called with each progress event (a dict) as Boaty works.
    Raises RuntimeError when Boaty rejects the arguments.
    """
    cmd = [exe or find_boaty(), "--presupport", *models, *(options or [])]
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8")
    report_path = None
    errors = []
    help_text = []
    assert proc.stdout is not None
    for line in proc.stdout:
        line = line.strip()
        if not line:
            continue
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            help_text.append(line)
            continue
        if not isinstance(event, dict):
            continue
        if event.get("event") == "finished":
            report_path = event.get("report")
        if event.get("event") == "error":
            errors.append(event.get("error", "unknown error"))
        if on_event:
            on_event(event)
    code = proc.wait()
    if code == 2 or errors:
        raise RuntimeError("; ".join(errors) or "Boaty could not run the batch." + ("\n" + "\n".join(help_text) if help_text else ""))
    if not report_path:
        # No console output reached us (some Windows set-ups): read the report from the output folder.
        out = _out_folder(models, options or [])
        report_path = str(Path(out) / "report.json")
    with open(report_path, encoding="utf-8") as f:
        return json.load(f)


def _out_folder(models: list[str], options: list[str]) -> str:
    if "--out" in options:
        return options[options.index("--out") + 1]
    for o in options:
        if o.startswith("--out="):
            return o.split("=", 1)[1]
    first = Path(models[0])
    return str((first if first.is_dir() else first.parent) / "Supported")


def _print_event(e: dict) -> None:
    kind = e.get("event")
    if kind == "start":
        print(f"Pre-supporting {e['models']} model(s) into {e['out']}")
    elif kind == "model":
        print(f"[{e['index'] + 1}] {Path(e['file']).name} …", flush=True)
    elif kind == "done":
        name = Path(e["file"]).name
        if e["status"] == "saved":
            fit = "" if e.get("fits", True) else "  (does NOT fit the printer)"
            print(f"    saved {Path(e['output']).name}: {e['supports']} supports, {e['seconds']} s{fit}")
        elif e["status"] == "skipped":
            print(f"    skipped {name}: {e.get('error', '')}")
        else:
            print(f"    FAILED {name}: {e.get('error', '')}")
    elif kind == "finished":
        print(f"Done: {e['saved']} saved, {e['skipped']} skipped, {e['failed']} failed. Report: {e['report']}")


def main(argv: list[str]) -> int:
    if not argv or argv[0] in ("-h", "--help"):
        print(__doc__)
        return 0
    if argv[0] == "--boaty-help":
        subprocess.run([find_boaty(), "--presupport"])
        return 0
    as_json = "--json" in argv
    argv = [a for a in argv if a != "--json"]
    split = next((i for i, a in enumerate(argv) if a.startswith("--")), len(argv))
    models, options = argv[:split], argv[split:]
    try:
        report = presupport(models, options, on_event=None if as_json else _print_event)
    except (RuntimeError, FileNotFoundError) as err:
        print(f"Error: {err}", file=sys.stderr)
        return 2
    if as_json:
        print(json.dumps(report, indent=2))
    return 1 if report.get("failed") else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
