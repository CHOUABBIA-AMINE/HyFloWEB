"""Verify routing against actual Git trees and Markdown fixtures."""

from contextlib import chdir
from pathlib import Path
import json
import os
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from verify_docs import changed_docs, check_docs, route


class VerifyDocsTest(unittest.TestCase):
    def setUp(self):
        temporary = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(chdir(temporary))
        self.git("init", "-q")
        self.git("config", "user.name", "HyFloWEB CI")
        self.git("config", "user.email", "ci@example.invalid")
        Path("docs").mkdir()
        Path("src").mkdir()
        Path("docs/guide.md").write_text("# Guide\n", encoding="utf-8")
        Path("README.md").write_text("# HyFloWEB\n", encoding="utf-8")
        Path("src/main.ts").write_text("export {};\n", encoding="utf-8")
        self.base = self.commit()

    def git(self, *args):
        return subprocess.check_output(["git", *args], text=True, stderr=subprocess.STDOUT).strip()

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "Fixture change")
        return self.git("rev-parse", "HEAD")

    def change(self, path, text):
        Path(path).write_text(text, encoding="utf-8")

    def test_routes_docs_and_readme_across_multiple_commits(self):
        self.change("docs/guide.md", "# Revised guide\n")
        self.commit()
        self.change("README.md", "# Revised start\n")
        self.change("docs/new guide.md", "# Another guide\n")
        head = self.commit()
        expected = ["README.md", "docs/guide.md", "docs/new guide.md"]
        self.assertEqual(changed_docs("push", self.base, head), expected)

        output = Path("output")
        with patch.dict(os.environ, {"GITHUB_OUTPUT": str(output)}):
            route("push", self.base, head)
        lane, docs = output.read_text(encoding="utf-8").splitlines()
        self.assertEqual(lane, "lane=docs")
        self.assertEqual(json.loads(docs.removeprefix("docs=")), expected)

    def test_mixed_and_code_only_ranges_run_full(self):
        self.change("src/main.ts", "export const active = true;\n")
        code_head = self.commit()
        self.assertIsNone(changed_docs("push", self.base, code_head))

        self.change("docs/guide.md", "# Revised guide\n")
        mixed_head = self.commit()
        self.assertIsNone(changed_docs("push", self.base, mixed_head))
        self.assertEqual(changed_docs("push", code_head, mixed_head), ["docs/guide.md"])

    def test_cross_boundary_rename_runs_full(self):
        Path("docs/guide.md").rename("guide.md")
        self.assertIsNone(changed_docs("push", self.base, self.commit()))

    def test_deletion_routes_to_docs_with_no_deleted_path_to_validate(self):
        Path("docs/guide.md").unlink()
        self.assertEqual(changed_docs("push", self.base, self.commit()), [])

    def test_markdown_symlink_runs_full(self):
        Path("docs/guide.md").unlink()
        Path("docs/guide.md").symlink_to("../README.md")
        self.assertIsNone(changed_docs("push", self.base, self.commit()))

    def test_unreliable_or_manual_ranges_run_full(self):
        self.change("docs/guide.md", "# Diff branch\n")
        other_head = self.commit()
        self.git("checkout", "--detach", self.base)
        self.change("docs/guide.md", "# Current branch\n")
        head = self.commit()
        for event, before, after in [
            ("workflow_dispatch", self.base, head),
            ("push", "invalid", head),
            ("push", "0" * 40, head),
            ("push", "1" * 40, head),
            ("push", other_head, head),
            ("push", self.base, self.base),
        ]:
            with self.subTest(event=event, before=before, head=after):
                self.assertIsNone(changed_docs(event, before, after))

    def test_markdown_accepts_relative_links_and_excludes_fenced_examples(self):
        self.change("docs/another guide.md", "# Another guide\n")
        self.change("docs/guide.md", "\n".join([
            "[Start](../README.md) and [another](another%20guide.md)",
            "[section](#heading) and [external](https://example.invalid/)",
            "~~~markdown", "[example](missing.md)", "~~~", "",
        ]))
        check_docs(["docs/guide.md"])

    def test_markdown_rejects_broken_links_unclosed_fences_and_invalid_utf8(self):
        path = Path("docs/guide.md")
        for content, error in [
            (b"[missing](missing.md)\n", "invalid relative link"),
            (b"~~~markdown\n", "Unclosed Markdown code fence"),
            (b"# Guide \xff\n", "invalid start byte"),
        ]:
            with self.subTest(error=error):
                path.write_bytes(content)
                with self.assertRaisesRegex(ValueError, error):
                    check_docs([str(path)])


if __name__ == "__main__":
    unittest.main()
