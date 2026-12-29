import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import apple_skills


def result(args, stdout="", stderr="", code=0):
    return subprocess.CompletedProcess(args, code, stdout, stderr)


def bundle(root, name, reference=b"original"):
    path = root / name
    (path / "references").mkdir(parents=True)
    (path / "SKILL.md").write_bytes(b"---\nname: fixture\n---\n")
    (path / "references" / "details.md").write_bytes(reference)
    return path


class FakeXcode:
    """Synthetic selected Xcode paths and command results, not authentication."""

    def __init__(self, root):
        self.app = root / "Xcode-beta.app"
        self.developer = self.app / "Contents" / "Developer"
        self.tools = self.developer / "usr" / "bin"
        self.tools.mkdir(parents=True)
        for name in ("agent", "mcpbridge", "xcodebuild"):
            tool = self.tools / name
            tool.write_bytes(name.encode())
            tool.chmod(0o755)
        self.missing = set()
        self.redirect = {}
        self.calls = []

    def run(self, args, env):
        self.calls.append((args, env))
        if args[0] == "/usr/bin/xcode-select":
            return result(args, str(self.developer))
        if args[0] == "/usr/bin/xcrun":
            name = args[-1]
            if name in self.missing:
                return result(args, code=1)
            return result(args, str(self.redirect.get(name, self.tools / name)))
        if args == [str(self.tools / "xcodebuild"), "-version"]:
            return result(args, "Xcode fixture\nBuild version fixture")
        raise AssertionError(f"Unexpected command: {args}")

    def check(self, **options):
        return apple_skills.check_active_xcode(environ={}, run=self.run, **options)


class LocalXcodeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.fixture = FakeXcode(Path(self.temp.name).resolve())

    def test_selected_tools_are_checked_without_signature_or_store_assessment(self):
        local, env = self.fixture.check(require_mcp=True)
        self.assertEqual(local["trustAssumption"], "trusted local Xcode (user-installed; path checks only)")
        self.assertEqual(local["tools"], {name: str(self.fixture.tools / name) for name in ("agent", "mcpbridge", "xcodebuild")})
        self.assertEqual(env["DEVELOPER_DIR"], str(self.fixture.developer))
        self.assertFalse(any("codesign" in args[0] or "spctl" in args[0] for args, _ in self.fixture.calls))

    def test_active_override_and_safe_environment(self):
        local, env = apple_skills.check_active_xcode(
            environ={"DEVELOPER_DIR": str(self.fixture.app), "DYLD_INSERT_LIBRARIES": "ignored", "TOOLCHAINS": "other"},
            run=self.fixture.run,
        )
        self.assertEqual(local["developerDir"], str(self.fixture.developer))
        self.assertNotIn("DYLD_INSERT_LIBRARIES", env)
        self.assertNotIn("TOOLCHAINS", env)
        self.assertFalse(any(call[0][0] == "/usr/bin/xcode-select" for call in self.fixture.calls))

    def test_wrong_selected_directory_stops_before_tool_lookup(self):
        for selected in ("relative/path", self.fixture.app.parent):
            with self.subTest(selected=selected), self.assertRaises(apple_skills.VerificationError):
                apple_skills.check_active_xcode(environ={"DEVELOPER_DIR": str(selected)}, run=self.fixture.run)
        self.assertEqual(self.fixture.calls, [])

    def test_outside_and_relative_paths_fail_including_symlink_escape(self):
        outside = self.fixture.app.parent / "agent"
        outside.write_bytes(b"agent")
        outside.chmod(0o755)
        alias = self.fixture.tools / "alias"
        alias.symlink_to(outside)
        for tool in (outside, Path("agent"), alias):
            with self.subTest(tool=tool), self.assertRaises(apple_skills.VerificationError):
                self.fixture.redirect["agent"] = tool
                self.fixture.check()

    def test_missing_or_non_executable_required_tools_fail(self):
        for name in ("xcodebuild", "agent"):
            self.fixture.missing.add(name)
            with self.subTest(name=name), self.assertRaises(apple_skills.VerificationError):
                self.fixture.check()
            self.fixture.missing.remove(name)
        self.fixture.redirect["agent"] = self.fixture.tools
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.check()
        self.fixture.redirect.clear()
        (self.fixture.tools / "agent").chmod(0o644)
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.check()

    def test_mcp_bridge_is_only_required_if_requested(self):
        self.fixture.missing.add("mcpbridge")
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.check(require_mcp=True)
        local, _ = self.fixture.check()
        self.assertNotIn("mcpbridge", local["tools"])


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.candidate = self.root / "candidate"
        self.candidate.mkdir()
        self.original = bundle(self.candidate, "selected")
        self.output = self.root / "output"
        self.output.mkdir()
        self.names = ["selected"]
        self.local_xcode = {"tools": {"agent": "/trusted/Xcode.app/Contents/Developer/usr/bin/agent"}}

    def fake_export(self, args, env):
        self.assertEqual(args[:4], ["/trusted/Xcode.app/Contents/Developer/usr/bin/agent", "skills", "export", "--output-dir"])
        destination = Path(args[4])
        self.assertEqual(list(destination.iterdir()), [])
        self.assertEqual(destination.stat().st_mode & 0o777, 0o700)
        bundle(destination, "selected")
        bundle(destination, "unselected")
        return result(args)

    def test_fresh_export_matches_full_tree_and_preserves_candidate(self):
        before = apple_skills.tree_manifest(self.original)
        one = apple_skills.export_selected(self.local_xcode, {}, self.output, self.names, self.candidate, run=self.fake_export)
        two = apple_skills.export_selected(self.local_xcode, {}, self.output, self.names, self.candidate, run=self.fake_export)
        self.assertNotEqual(one["exportDirectory"], two["exportDirectory"])
        self.assertEqual(set(one["selected"]), {"selected"})
        self.assertTrue(one["selected"]["selected"]["match"])
        self.assertEqual(one["selected"]["selected"]["sha256"], two["selected"]["selected"]["sha256"])
        self.assertEqual(apple_skills.tree_manifest(self.original), before)

    def test_changed_reference_and_extra_file_do_not_match(self):
        (self.original / "references" / "details.md").write_bytes(b"modified")
        (self.original / "extra").touch()
        summary = apple_skills.export_selected(self.local_xcode, {}, self.output, self.names, self.candidate, run=self.fake_export)
        item = summary["selected"]["selected"]
        self.assertFalse(item["match"])
        self.assertEqual(item["difference"]["changed"], ["references/details.md"])
        self.assertEqual(item["difference"]["extra"], ["extra"])

    def test_removed_directory_and_executable_bits_are_detected(self):
        (self.original / "SKILL.md").chmod(0o755)
        (self.original / "references" / "details.md").unlink()
        (self.original / "references").rmdir()
        actual = apple_skills.export_selected(self.local_xcode, {}, self.output, self.names, self.candidate, run=self.fake_export)
        difference = actual["selected"]["selected"]["difference"]
        self.assertEqual(difference["missing"], ["references", "references/details.md"])
        self.assertEqual(difference["changed"], ["SKILL.md"])

    def test_symlink_and_special_file_are_rejected(self):
        (self.original / "references" / "alias").symlink_to(self.original / "SKILL.md")
        with self.assertRaises(apple_skills.VerificationError):
            apple_skills.tree_manifest(self.original)
        (self.original / "references" / "alias").unlink()
        os.mkfifo(self.original / "pipe")
        with self.assertRaises(apple_skills.VerificationError):
            apple_skills.tree_manifest(self.original)

    def test_invalid_selection_and_missing_bundle_fail(self):
        with self.assertRaises(apple_skills.VerificationError):
            apple_skills.export_selected(self.local_xcode, {}, self.output, ["../external"], run=self.fake_export)
        self.assertEqual(list(self.output.iterdir()), [])
        with self.assertRaises(OSError):
            apple_skills.export_selected(self.local_xcode, {}, self.output, ["absent"], run=self.fake_export)


if __name__ == "__main__":
    unittest.main()
