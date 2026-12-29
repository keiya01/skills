import hashlib
import os
from pathlib import Path
import plistlib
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
    """Synthetic sealed paths and command responses; never used for actual authorization."""

    def __init__(self, root):
        self.app = root / "Xcode.app"
        self.developer = self.app / "Contents" / "Developer"
        self.tools = self.developer / "usr" / "bin"
        self.tools.mkdir(parents=True)
        seals = {}
        for name in ("agent", "mcpbridge", "xcodebuild"):
            tool = self.tools / name
            tool.write_bytes(name.encode())
            seals["Developer/usr/bin/" + name] = {"hash2": hashlib.sha256(tool.read_bytes()).digest()}
        signature = self.app / "Contents" / "_CodeSignature"
        signature.mkdir()
        with (signature / "CodeResources").open("wb") as stream:
            plistlib.dump({"files2": seals}, stream)
        self.gatekeeper = "assessments enabled"
        self.assessment = f"{self.app}: accepted\nsource=Mac App Store"
        self.identifier = "com.apple.dt.Xcode"
        self.anchor = "anchor apple"
        self.missing = set()
        self.untrusted = set()
        self.redirect = {}
        self.calls = []

    def run(self, args, env):
        self.calls.append((args, env))
        if args[0] == "/usr/bin/xcode-select":
            return result(args, str(self.developer))
        if args[0] == "/usr/sbin/spctl":
            return result(args, stderr=self.gatekeeper if args[1] == "--status" else self.assessment)
        if args[0] == "/usr/bin/codesign":
            path = Path(args[-1])
            identifier = self.identifier if path == self.app else "com.apple.dt." + path.name
            if "--verify" in args:
                return result(args, code=int(path.name in self.untrusted))
            if "-r-" in args:
                return result(args, stderr=f'designated => {self.anchor} and identifier "{identifier}"')
            return result(args, stderr="Identifier=" + identifier)
        if args[0] == "/usr/bin/xcrun":
            name = args[-1]
            if name in self.missing:
                return result(args, code=1)
            return result(args, str(self.redirect.get(name, self.tools / name)))
        if args == [str(self.tools / "xcodebuild"), "-version"]:
            return result(args, "Xcode fixture\nBuild version fixture")
        raise AssertionError(f"Unexpected command: {args}")

    def verify(self, **options):
        return apple_skills.verify_active_xcode(environ={}, run=self.run, **options)


class SignatureTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.fixture = FakeXcode(Path(self.temp.name).resolve())

    def test_verified_app_and_sealed_agent(self):
        verified, env = self.fixture.verify(require_agent=True, require_mcp=True)
        self.assertEqual(verified["gatekeeper"], "Mac App Store")
        self.assertEqual(verified["tools"]["agent"], str(self.fixture.tools / "agent"))
        self.assertEqual(env["DEVELOPER_DIR"], str(self.fixture.developer))
        self.assertFalse(any(call[0][0] == "/usr/bin/codesign" and call[0][-1].endswith("/agent") for call in self.fixture.calls))

    def test_active_override_and_safe_environment(self):
        verified, env = apple_skills.verify_active_xcode(
            environ={"DEVELOPER_DIR": str(self.fixture.app), "DYLD_INSERT_LIBRARIES": "ignored", "TOOLCHAINS": "other"},
            run=self.fixture.run,
        )
        self.assertEqual(verified["developerDir"], str(self.fixture.developer))
        self.assertNotIn("DYLD_INSERT_LIBRARIES", env)
        self.assertNotIn("TOOLCHAINS", env)
        self.assertFalse(any(call[0][0] == "/usr/bin/xcode-select" for call in self.fixture.calls))

    def test_untrusted_xcode_stops_before_using_tools(self):
        self.fixture.untrusted.add("Xcode.app")
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify()
        self.assertFalse(any(call[0][0] == "/usr/bin/xcrun" for call in self.fixture.calls))

    def test_disabled_or_wrong_gatekeeper_source_fails(self):
        self.fixture.gatekeeper = "assessments disabled"
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify()
        self.fixture.gatekeeper = "assessments enabled"
        self.fixture.assessment = f"{self.fixture.app}: accepted\nsource=Notarized Developer ID"
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify()

    def test_wrong_identifier_or_requirement_fails(self):
        self.fixture.identifier = "com.example.Xcode"
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify()
        self.fixture.identifier = "com.apple.dt.Xcode"
        self.fixture.anchor = "anchor trusted"
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify()

    def test_tampered_agent_and_outside_tool_fail(self):
        (self.fixture.tools / "agent").write_bytes(b"changed")
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify(require_agent=True)
        (self.fixture.tools / "agent").write_bytes(b"agent")
        outside = self.fixture.app.parent / "agent"
        outside.write_bytes(b"agent")
        self.fixture.redirect["agent"] = outside
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify(require_agent=True)

    def test_native_bridge_signature_and_availability(self):
        self.fixture.untrusted.add("mcpbridge")
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify(require_mcp=True)
        self.fixture.untrusted.clear()
        self.fixture.missing.add("mcpbridge")
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify(require_mcp=True)
        verified, _ = self.fixture.verify()
        self.assertIsNone(verified["tools"]["mcpbridge"])
        self.fixture.missing.add("agent")
        with self.assertRaises(apple_skills.VerificationError):
            self.fixture.verify(require_agent=True)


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
        self.verified = {"tools": {"agent": "/verified/Xcode.app/agent"}}

    def fake_export(self, args, env):
        self.assertEqual(args[:4], ["/verified/Xcode.app/agent", "skills", "export", "--output-dir"])
        destination = Path(args[4])
        self.assertEqual(list(destination.iterdir()), [])
        self.assertEqual(destination.stat().st_mode & 0o777, 0o700)
        bundle(destination, "selected")
        bundle(destination, "unselected")
        return result(args)

    def test_fresh_export_matches_full_tree_and_preserves_candidate(self):
        before = apple_skills.tree_manifest(self.original)
        one = apple_skills.export_selected(self.verified, {}, self.output, self.names, self.candidate, run=self.fake_export)
        two = apple_skills.export_selected(self.verified, {}, self.output, self.names, self.candidate, run=self.fake_export)
        self.assertNotEqual(one["exportDirectory"], two["exportDirectory"])
        self.assertEqual(set(one["selected"]), {"selected"})
        self.assertTrue(one["selected"]["selected"]["match"])
        self.assertEqual(one["selected"]["selected"]["sha256"], two["selected"]["selected"]["sha256"])
        self.assertEqual(apple_skills.tree_manifest(self.original), before)

    def test_changed_reference_and_extra_file_do_not_match(self):
        (self.original / "references" / "details.md").write_bytes(b"modified")
        (self.original / "extra").touch()
        summary = apple_skills.export_selected(self.verified, {}, self.output, self.names, self.candidate, run=self.fake_export)
        item = summary["selected"]["selected"]
        self.assertFalse(item["match"])
        self.assertEqual(item["difference"]["changed"], ["references/details.md"])
        self.assertEqual(item["difference"]["extra"], ["extra"])

    def test_removed_directory_and_executable_bits_are_detected(self):
        (self.original / "SKILL.md").chmod(0o755)
        (self.original / "references" / "details.md").unlink()
        (self.original / "references").rmdir()
        actual = apple_skills.export_selected(self.verified, {}, self.output, self.names, self.candidate, run=self.fake_export)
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
            apple_skills.export_selected(self.verified, {}, self.output, ["../external"], run=self.fake_export)
        self.assertEqual(list(self.output.iterdir()), [])
        with self.assertRaises(OSError):
            apple_skills.export_selected(self.verified, {}, self.output, ["absent"], run=self.fake_export)


if __name__ == "__main__":
    unittest.main()
