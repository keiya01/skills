import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from gate import Blocked, VERSION, clean_report, digest, inventory, promote

SCRIPT = Path(__file__).with_name("gate.py")
GOOD = {
    "execution_successful": True,
    "analysis_completeness": {"is_complete": True},
    "risk_assessment": {"recommendation": "SAFE"},
    "metadata": {"skillspector_version": VERSION, "llm_requested": False},
    "issues": [],
}


class GateTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name).resolve()
        self.source = self.root / "source"
        self.source.mkdir()
        (self.source / "SKILL.md").write_text("---\nname: demo\ndescription: demo\n---\n# Demo\n")

    def test_complete_report(self):
        self.assertTrue(clean_report(GOOD, 0))

    def test_fail_closed(self):
        for field, value in [
            ("execution_successful", False),
            ("analysis_completeness", {"is_complete": False}),
            ("risk_assessment", {"recommendation": "CAUTION"}),
            ("metadata", {"skillspector_version": "wrong", "llm_requested": False}),
            ("metadata", {"skillspector_version": VERSION, "llm_requested": True}),
            ("issues", [{"severity": "LOW"}]),
            ("suppressed", [{"severity": "HIGH"}]),
            ("issues", None),
        ]:
            with self.subTest(field=field, value=value):
                report = copy.deepcopy(GOOD)
                report[field] = value
                self.assertFalse(clean_report(report, 0))
        self.assertFalse(clean_report(GOOD, 1))
        self.assertFalse(clean_report(GOOD, 2))
        self.assertFalse(clean_report({}, 0))

    def test_inventory_and_hash(self):
        original = digest(inventory(self.source))
        ref = self.source / "reference.md"
        ref.write_text("reference")
        self.assertNotEqual(original, digest(inventory(self.source)))
        changed = digest(inventory(self.source))
        ref.rename(self.source / "renamed.md")
        self.assertNotEqual(changed, digest(inventory(self.source)))

    def test_symlink(self):
        (self.source / "linked.md").symlink_to(self.source / "SKILL.md")
        with self.assertRaises(Blocked):
            inventory(self.source)

    def test_hardlink(self):
        os.link(self.source / "SKILL.md", self.source / "linked.md")
        with self.assertRaises(Blocked):
            inventory(self.source)

    def test_non_text_bundle(self):
        (self.source / "run.sh").write_text("echo do-not-run")
        with self.assertRaises(Blocked):
            inventory(self.source)

    def test_hidden_or_nested(self):
        for name in (".hidden.md", "nested/SKILL.md"):
            p = self.source / name
            p.parent.mkdir(exist_ok=True)
            p.write_text("test")
            with self.assertRaises(Blocked):
                inventory(self.source)
            p.unlink()

    def test_executable_markdown(self):
        (self.source / "SKILL.md").chmod(0o700)
        with self.assertRaises(Blocked):
            inventory(self.source)

    def test_missing_scanner(self):
        result = self.cli(self.root / "missing")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)["status"], "blocked")

    def cli(self, scanner):
        return subprocess.run([sys.executable, str(SCRIPT), "check", str(self.source),
                               "--scanner", str(scanner)], capture_output=True, text=True)

    def fake(self, body):
        scanner = self.root / "test-scanner"
        scanner.write_text("#!" + sys.executable + "\n" + body)
        scanner.chmod(0o700)
        return scanner

    def test_cli_pass_with_test_double(self):
        scanner = self.fake("print(" + repr(json.dumps(GOOD)) + ")\n")
        result = self.cli(scanner)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        report = json.loads(result.stdout)
        self.assertEqual(report["sha256"], digest(inventory(Path(report["snapshot"]))))
        self.assertEqual(report["sha256"], digest(inventory(self.source)))

    def test_promote_requires_fresh_reviewed_hashes(self):
        draft = self.root / "draft"
        draft.mkdir()
        (draft / "SKILL.md").write_text("---\nname: distilled\ndescription: distilled\n---\n# Local\n")
        repository = self.root / "repo"
        repository.mkdir()
        scanner = self.fake("print(" + repr(json.dumps(GOOD)) + ")\n")
        source_hash = digest(inventory(self.source))
        draft_hash = digest(inventory(draft))
        with self.assertRaises(Blocked):
            promote(self.source, draft, scanner, "wrong", draft_hash, repository)
        self.assertFalse((repository / "distilled").exists())
        result = promote(self.source, draft, scanner, source_hash, draft_hash, repository)
        self.assertEqual(result["status"], "imported")
        self.assertEqual(digest(inventory(repository / "distilled")), draft_hash)
        with self.assertRaises(FileExistsError):
            promote(self.source, draft, scanner, source_hash, draft_hash, repository)

    def test_promote_refuses_verbatim_source(self):
        scanner = self.fake("print(" + repr(json.dumps(GOOD)) + ")\n")
        repository = self.root / "repo"
        repository.mkdir()
        sha = digest(inventory(self.source))
        with self.assertRaises(Blocked):
            promote(self.source, self.source, scanner, sha, sha, repository)
        self.assertEqual(list(repository.iterdir()), [])

    def test_cli_rejects_malformed_output(self):
        result = self.cli(self.fake("print('not json')\n"))
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)["status"], "blocked")

    def test_cli_rejects_changed_snapshot(self):
        result = self.cli(self.fake(
            "import pathlib, sys\np = pathlib.Path(sys.argv[-1]) / 'SKILL.md'\n"
            "p.chmod(0o600)\np.write_text('changed')\nprint(" +
            repr(json.dumps(GOOD)) + ")\n"
        ))
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(json.loads(result.stdout)["status"], "blocked")


if __name__ == "__main__":
    unittest.main()
