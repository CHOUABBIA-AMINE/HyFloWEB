"""Route HyFloWEB checks and validate local Markdown links.

The route and link checks follow the HyFloAPI CI conventions.
"""

import argparse
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
from urllib.parse import unquote, urlsplit


SHA = re.compile(r"[0-9a-f]{40}")
LINK = re.compile(
    r'!?\[[^\]\n]+\]\(\s*(<[^>\n]+>|[^\s)]+)(?:\s+["\'][^\n]*?["\'])?\s*\)'
    r'|^\s*\[[^\]\n]+\]:\s*(<[^>\n]+>|\S+)',
    re.MULTILINE,
)


def git(*args):
    return subprocess.check_output(["git", *args], stderr=subprocess.DEVNULL)


def changed_docs(event, before, head):
    """Return changed Markdown paths, or None when full verification is required."""
    if event != "push" or not SHA.fullmatch(before) or not SHA.fullmatch(head) or before == "0" * 40:
        return None
    try:
        git("merge-base", "--is-ancestor", before, head)
        fields = git("diff", "--no-ext-diff", "--name-status", "--no-renames", "-z", before, head, "--").decode().split("\0")
        if fields.pop() or not fields or len(fields) % 2:
            return None
        files = []
        for status, name in zip(fields[::2], fields[1::2]):
            path = PurePosixPath(name)
            if not (path == PurePosixPath("README.md") or
                    (path.parts[0] == "docs" and path.suffix == ".md")):
                return None
            if status not in {"A", "M", "D"}:
                return None
            for tree in ({before, head} if status == "M" else {before if status == "D" else head}):
                entry = git("--literal-pathspecs", "ls-tree", "-z", tree, "--", name)
                if not entry.startswith((b"100644 blob ", b"100755 blob ")) or entry.count(b"\0") != 1:
                    return None
            if status != "D":
                files.append(name)
        return files
    except (subprocess.CalledProcessError, UnicodeError):
        return None


def route(event, before, head):
    docs = changed_docs(event, before, head)
    lane = "full" if docs is None else "docs"
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as output:
        print(f"lane={lane}", file=output)
        print(f"docs={json.dumps(docs or [], ensure_ascii=True)}", file=output)
    print(f"Verification lane: {lane}")


def markdown_prose(text):
    # Exclude fenced examples from relative-link validation.
    fence = None
    for line in text.splitlines():
        match = re.match(r"^ {0,3}(`{3,}|~{3,})(.*)$", line)
        if match:
            mark, tail = match.groups()
            if fence is None:
                fence = mark
                continue
            if mark[0] == fence[0] and len(mark) >= len(fence) and not tail.strip():
                fence = None
                continue
        if fence is None:
            yield line
    if fence:
        raise ValueError("Unclosed Markdown code fence")


def check_docs(files):
    root = Path.cwd()
    errors = []
    for name in files:
        source = Path(name)
        text = source.read_text(encoding="utf-8")
        if "\0" in text:
            errors.append(f"{name}: unexpected NUL in Markdown")
            continue
        prose = "\n".join(markdown_prose(text))
        checked = set()
        for inline, reference in LINK.findall(prose):
            target = (inline or reference).strip("<>")
            if target in checked:
                continue
            checked.add(target)
            url = urlsplit(target)
            if url.scheme or url.netloc or not url.path or url.path.startswith("/"):
                continue
            resolved = (source.parent / unquote(url.path)).resolve()
            if not resolved.is_relative_to(root) or not resolved.exists():
                errors.append(f"{name}: invalid relative link {target}")
        print(f"Checked Markdown: {name}")
    require(not errors, "\n".join(errors))
    print(f"Documentation verification passed ({len(files)} existing files)")


def require(condition, message):
    if not condition:
        raise ValueError(message)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    route_parser = commands.add_parser("route")
    route_parser.add_argument("event")
    route_parser.add_argument("before")
    route_parser.add_argument("head")
    docs_parser = commands.add_parser("docs")
    docs_parser.add_argument("paths", type=json.loads)
    args = parser.parse_args()
    try:
        if args.command == "route":
            route(args.event, args.before, args.head)
        else:
            check_docs(args.paths)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
