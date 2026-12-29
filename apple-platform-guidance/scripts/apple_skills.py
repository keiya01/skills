#!/usr/bin/env python3
"""Check tool paths in a trusted local Xcode and export/compare selected official skills."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile


class VerificationError(Exception):
    pass


def invoke(args, env):
    return subprocess.run(args, env=env, capture_output=True, text=True, timeout=180, check=False)


def checked(run, args, env):
    result = run(args, env)
    if result.returncode != 0:
        raise VerificationError(f"{args[0]} {args[1]} failed: {(result.stderr or result.stdout).strip()}")
    return result


def clean_env(environ):
    # Explicitly resolve the active developer directory, not inherited toolchain overrides.
    env = {k: v for k, v in environ.items()
           if not k.startswith(("DYLD_", "XCRUN_")) and k not in ("DEVELOPER_DIR", "TOOLCHAINS", "SDKROOT", "ENV", "BASH_ENV", "ZDOTDIR")}
    env.update(PATH="/usr/bin:/bin:/usr/sbin:/sbin", LC_ALL="C")
    return env


def file_hash(path):
    # Refuse symlinks/nonregular entries instead of following a candidate reference.
    if not stat.S_ISREG(path.lstat().st_mode):
        raise VerificationError(f"Not a regular file: {path}")
    digest = hashlib.sha256()
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW), "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise VerificationError(f"Not a regular file: {path}")
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def local_tool(developer, tool):
    if not tool.is_absolute():
        raise VerificationError("xcrun returned a non-absolute tool path")
    tool = tool.resolve(strict=True)
    try:
        tool.relative_to(developer)
    except ValueError:
        raise VerificationError(f"Tool outside active Xcode: {tool}") from None
    if not tool.is_file() or not os.access(tool, os.X_OK):
        raise VerificationError(f"Tool is not an executable file: {tool}")
    return tool


def check_active_xcode(*, environ=None, run=invoke, require_mcp=False):
    # The caller trusts the Xcode installation. This only checks tool selection.
    environ = os.environ if environ is None else environ
    env = clean_env(environ)
    selected = environ.get("DEVELOPER_DIR")
    if selected is None:
        selected = checked(run, ["/usr/bin/xcode-select", "-p"], env).stdout.strip()
    developer = Path(selected)
    if not developer.is_absolute():
        raise VerificationError("Active developer directory is not an absolute path")
    developer = developer.resolve(strict=True)
    if developer.suffix == ".app":
        app = developer
        developer = (app / "Contents/Developer").resolve(strict=True)
        if developer != app / "Contents/Developer":
            raise VerificationError("Developer directory escapes the selected Xcode app")
    if (not developer.is_dir() or developer.name != "Developer" or
            developer.parent.name != "Contents" or developer.parent.parent.suffix != ".app"):
        raise VerificationError("Active developer directory is not inside an Xcode app")
    env["DEVELOPER_DIR"] = str(developer)

    tools = {}
    for name in ("xcodebuild", "agent", *(("mcpbridge",) if require_mcp else ())):
        result = run(["/usr/bin/xcrun", "--no-cache", "--find", name], env)
        if result.returncode != 0:
            raise VerificationError(f"Required Xcode tool unavailable: {name}")
        tools[name] = str(local_tool(developer, Path(result.stdout.strip())))

    version = checked(run, [tools["xcodebuild"], "-version"], env).stdout.strip()
    if not version:
        raise VerificationError("Xcode version unavailable")
    return {
        "developerDir": str(developer), "xcode": version, "tools": tools,
        "trustAssumption": "trusted local Xcode (user-installed; path checks only)",
    }, env


def directory(path):
    if not path.is_absolute() or not stat.S_ISDIR(path.lstat().st_mode):
        raise VerificationError(f"Expected an absolute, non-symlink directory: {path}")
    return path.resolve(strict=True)


def tree_manifest(root):
    root = directory(root)
    entries = {}

    def walk(folder):
        for path in sorted(folder.iterdir(), key=lambda p: p.name):
            key = path.relative_to(root).as_posix()
            mode = path.lstat().st_mode
            if stat.S_ISDIR(mode):
                entries[key] = {"kind": "directory"}
                walk(path)
            elif stat.S_ISREG(mode):
                entries[key] = {"kind": "file", "sha256": file_hash(path), "executable": mode & 0o111}
            else:
                raise VerificationError(f"Symlink or special entry in bundle: {key}")

    walk(root)
    if entries.get("SKILL.md", {}).get("kind") != "file":
        raise VerificationError(f"Missing SKILL.md: {root}")
    return entries


def digest_manifest(entries):
    encoded = json.dumps(entries, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def compare_manifests(official, candidate):
    return {
        "missing": sorted(official.keys() - candidate.keys()),
        "extra": sorted(candidate.keys() - official.keys()),
        "changed": sorted(key for key in official.keys() & candidate.keys() if official[key] != candidate[key]),
    }


def export_selected(local_xcode, env, parent, names, candidate_root=None, *, run=invoke):
    if not names or len(set(names)) != len(names) or any(not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", n) for n in names):
        raise VerificationError("Select distinct skill names using lowercase letters, numbers, and hyphens")
    parent = directory(parent)
    if candidate_root is not None:
        candidate_root = directory(candidate_root)
    # Only the checked local tool path executes; no downloaded tool, shell command string, or imported skill scripts.
    agent = local_xcode["tools"]["agent"]
    if not agent:
        raise VerificationError("Official Xcode agent exporter unavailable")
    exported = Path(tempfile.mkdtemp(prefix="apple-skills.", dir=parent))
    # Output-parent is authorized by the caller; never overwrite or copy into an installed skill.
    checked(run, [agent, "skills", "export", "--output-dir", str(exported)], env)

    results = {}
    for name in names:
        official = tree_manifest(exported / name)
        item = {"path": str(exported / name), "sha256": digest_manifest(official), "entries": len(official)}
        if candidate_root is not None:
            candidate = tree_manifest(candidate_root / name)
            difference = compare_manifests(official, candidate)
            item["match"] = not any(difference.values())
            item["difference"] = difference
        results[name] = item
    return {"exportDirectory": str(exported), "selected": results}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for command in ("check", "export"):
        sub = commands.add_parser(command)
        sub.add_argument("--require-mcp", action="store_true", help="Also require the MCP bridge to resolve inside the local Xcode")
        if command == "export":
            sub.add_argument("--output-parent", required=True, type=Path, help="Existing absolute private output parent")
            sub.add_argument("--skill", action="append", required=True, help="Selected official skill name (repeatable)")
            sub.add_argument("--compare-root", type=Path, help="Existing absolute directory of candidate skill bundles")
    args = parser.parse_args(argv)
    try:
        if sys.platform != "darwin":
            raise VerificationError("Xcode path checks require macOS")
        local_xcode, env = check_active_xcode(require_mcp=args.require_mcp)
        report = {"localXcode": local_xcode}
        if args.command == "export":
            output = export_selected(local_xcode, env, args.output_parent, args.skill, args.compare_root)
            report.update(output)
            if any(item.get("match") is False for item in output["selected"].values()):
                report["status"] = "mismatch"
                print(json.dumps(report, indent=2))
                return 1
        report["status"] = "checked" if args.command == "check" else "exported"
        print(json.dumps(report, indent=2))
        return 0
    except (VerificationError, OSError, ValueError, subprocess.SubprocessError) as exc:
        print(json.dumps({"status": "failed", "error": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
