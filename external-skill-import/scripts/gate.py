#!/usr/bin/env python3
"""Fail-closed static intake gate for bounded, text-only Agent Skills."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import tempfile
import unicodedata

VERSION = "2.14.0"
MAX_FILES = 100
MAX_BYTES = 2 * 1024 * 1024
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,127}\Z")


class Blocked(Exception):
    pass


def inventory(root):
    root = Path(root).absolute()
    if any(p.is_symlink() for p in (root, *root.parents)):
        raise Blocked("symlink in input path")
    if not root.is_dir():
        raise Blocked("input must be a directory")
    files = {}
    seen = set()
    total = 0
    def walk_error(_):
        raise Blocked("unreadable directory")
    for directory, dirs, names in os.walk(root, followlinks=False, onerror=walk_error):
        base = Path(directory)
        for n in dirs + names:
            if not NAME.fullmatch(n):
                raise Blocked("unsupported or hidden path")
            folded = (base / n).relative_to(root).as_posix().casefold()
            if folded in seen or len(seen) >= MAX_FILES * 2:
                raise Blocked("ambiguous path or inventory limit")
            seen.add(folded)
        for n in dirs:
            if not stat.S_ISDIR((base / n).lstat().st_mode):
                raise Blocked("non-directory or linked directory")
        for n in names:
            p = base / n
            rel = p.relative_to(root).as_posix()
            st = p.lstat()
            if (not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or
                    st.st_mode & 0o111 or p.suffix != ".md"):
                raise Blocked("unsupported file, executable or link")
            if n.casefold() == "skill.md" and rel != "SKILL.md":
                raise Blocked("nested or ambiguous SKILL.md")
            if len(files) >= MAX_FILES or st.st_size > MAX_BYTES - total:
                raise Blocked("input exceeds limits")
            with os.fdopen(os.open(p, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as f:
                before = os.fstat(f.fileno())
                if (before.st_dev, before.st_ino, before.st_mode, before.st_nlink) != (
                    st.st_dev, st.st_ino, st.st_mode, st.st_nlink
                ):
                    raise Blocked("file changed during intake")
                data = f.read(MAX_BYTES - total + 1)
                after = os.fstat(f.fileno())
            if (len(data) != before.st_size or
                    (before.st_size, before.st_mtime_ns, before.st_ctime_ns) !=
                    (after.st_size, after.st_mtime_ns, after.st_ctime_ns)):
                raise Blocked("file changed during intake")
            if len(data) > MAX_BYTES - total:
                raise Blocked("input exceeds limits")
            content = data.decode("utf-8", errors="strict")
            if any(ord(c) < 32 and c not in "\n\r\t" or ord(c) == 127 or unicodedata.category(c) == "Cf" for c in content):
                raise Blocked("control characters")
            files[rel] = data
            total += len(data)
    if "SKILL.md" not in files or not files["SKILL.md"].strip():
        raise Blocked("missing SKILL.md")
    return files


def digest(files):
    # Length-delimited, sorted names and bytes; no path/content ambiguity.
    h = hashlib.sha256()
    for name, data in sorted(files.items()):
        for part in (name.encode("utf-8"), data):
            h.update(len(part).to_bytes(8, "big"))
            h.update(part)
    return h.hexdigest()


def clean_report(report, exit_code):
    if exit_code != 0 or not isinstance(report, dict):
        return False
    completeness = report.get("analysis_completeness")
    risk = report.get("risk_assessment")
    metadata = report.get("metadata")
    return (
        report.get("execution_successful") is True
        and isinstance(completeness, dict) and completeness.get("is_complete") is True
        and isinstance(risk, dict) and risk.get("recommendation") == "SAFE"
        and isinstance(metadata, dict)
        and metadata.get("skillspector_version") == VERSION
        and metadata.get("llm_requested") is False
        and report.get("issues") == []
        and report.get("suppressed", []) == []
    )


def check(source, scanner):
    scanner = Path(scanner)
    if not scanner.is_absolute() or not scanner.is_file() or not os.access(scanner, os.X_OK):
        raise Blocked("trusted scanner executable unavailable")
    files = inventory(source)
    expected = digest(files)
    job = Path(tempfile.mkdtemp(prefix="skill-intake-", dir=str(Path("/tmp").resolve())))
    snapshot = job / "snapshot"
    snapshot.mkdir(mode=0o700)
    for rel, data in files.items():
        target = snapshot / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)
        target.chmod(0o400)
    if digest(inventory(snapshot)) != expected:
        raise Blocked("snapshot mismatch")
    # Do not pass credentials, Git configuration or PYTHONPATH to the scanner.
    home = job / "home"
    home.mkdir(mode=0o700)
    env = {"PATH": "/usr/bin:/bin:/opt/homebrew/bin", "HOME": str(home),
           "TMPDIR": str(job), "LC_ALL": "C"}
    if "SKILLSPECTOR_OSV_DB_PATH" in os.environ:
        env["SKILLSPECTOR_OSV_DB_PATH"] = os.environ["SKILLSPECTOR_OSV_DB_PATH"]
    result = subprocess.run(
        [str(scanner), "scan", "--no-llm", "--format", "json",
         "--fail-on-findings", "--fail-on-incomplete", "--", str(snapshot)],
        cwd=job, env=env, stdin=subprocess.DEVNULL, capture_output=True, timeout=180,
        check=False,
    )
    report_path = job / "report.json"
    report_path.write_bytes(result.stdout)
    # Never print raw scanner findings or errors into the working context.
    try:
        report = json.loads(result.stdout)
    except (ValueError, UnicodeError):
        raise Blocked("scanner returned invalid JSON") from None
    if not clean_report(report, result.returncode):
        raise Blocked("scanner did not return a clean complete verdict")
    if digest(inventory(snapshot)) != expected or digest(inventory(source)) != expected:
        raise Blocked("input changed during scan")
    return {"status": "passed", "sha256": expected, "snapshot": str(snapshot),
            "report": str(report_path), "scanner_version": VERSION}


def promote(source, draft, scanner, source_hash, draft_hash, repository):
    # The digests bind the exact snapshots reviewed by the isolated reviewer.
    # Scan fresh copies again; never accept a saved verdict as evidence.
    first = check(source, scanner)
    second = check(draft, scanner)
    if first["sha256"] != source_hash or second["sha256"] != draft_hash:
        raise Blocked("reviewed input changed")
    source_files = inventory(first["snapshot"])
    draft_files = inventory(second["snapshot"])
    if digest(source_files) != source_hash or digest(draft_files) != draft_hash:
        raise Blocked("verified snapshot changed")
    if set(source_files.values()) & set(draft_files.values()):
        raise Blocked("draft contains an unchanged upstream file")
    header = draft_files["SKILL.md"].decode("utf-8").splitlines()
    if not header or header[0] != "---" or "---" not in header[1:]:
        raise Blocked("draft must have skill frontmatter")
    end = header.index("---", 1)
    names = [line[6:] for line in header[1:end] if line.startswith("name: ")]
    if len(names) != 1 or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", names[0]) or len(names[0]) > 64:
        raise Blocked("invalid local skill name")
    destination = Path(repository) / names[0]
    # mkdir is exclusive and does not replace even an empty existing skill.
    # This repository is not an automatically discovered skill store.
    destination.mkdir(mode=0o700)
    try:
        for rel, data in draft_files.items():
            target = destination / rel
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        if digest(inventory(destination)) != draft_hash:
            raise Blocked("published bytes do not match the reviewed draft")
    except BaseException:
        shutil.rmtree(destination)
        raise
    return {"status": "imported", "directory": str(destination),
            "source_sha256": source_hash, "draft_sha256": draft_hash}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    scan = commands.add_parser("check")
    scan.add_argument("directory", type=Path)
    scan.add_argument("--scanner", required=True)
    install = commands.add_parser("promote")
    install.add_argument("directory", type=Path, help="reviewed source snapshot")
    install.add_argument("draft", type=Path, help="reviewed local draft snapshot")
    install.add_argument("--scanner", required=True)
    install.add_argument("--source-sha256", required=True)
    install.add_argument("--draft-sha256", required=True)
    args = parser.parse_args()
    try:
        if args.command == "check":
            result = check(args.directory, args.scanner)
        else:
            result = promote(args.directory, args.draft, args.scanner,
                             args.source_sha256, args.draft_sha256,
                             Path(__file__).resolve().parents[2])
    except Blocked as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}))
        return 1
    except (OSError, UnicodeError, subprocess.SubprocessError, ValueError):
        print(json.dumps({"status": "blocked", "reason": "intake or scanner failure"}))
        return 1
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
