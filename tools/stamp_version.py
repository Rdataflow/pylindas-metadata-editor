#!/usr/bin/env python3
"""Write commit, repository and build date into a copy of js/version.js (used by the deploy workflow).

Usage:
    python tools/stamp_version.py _site/js/version.js --commit <sha> --repository <owner/repo> [--built <ISO date>]

Only the given file is changed. The version number itself is never changed here:
it is set by hand when a release is prepared (see CONTRIBUTING.md, "Versions").
"""
import argparse
import datetime
import json
import pathlib
import re
import sys


def stamp(path: pathlib.Path, commit: str, repository: str, built: str) -> None:
    text = path.read_text(encoding="utf-8")
    for key, value in (("commit", commit), ("repository", repository), ("built", built)):
        text, n = re.subn(rf"^(\s*{key}:\s*)null(,?)\s*$", lambda m: f"{m.group(1)}{json.dumps(value)}{m.group(2)}",
                          text, count=1, flags=re.M)
        if n != 1:
            raise SystemExit(f"{path}: could not find '{key}: null'")
    path.write_text(text, encoding="utf-8")


def main(argv):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("file", type=pathlib.Path)
    ap.add_argument("--commit", required=True)
    ap.add_argument("--repository", required=True)
    ap.add_argument("--built", default=datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    args = ap.parse_args(argv)
    if not re.fullmatch(r"[0-9a-f]{7,40}", args.commit):
        raise SystemExit("--commit must be a git commit hash")
    if not re.fullmatch(r"[A-Za-z0-9-]+/[A-Za-z0-9._-]+", args.repository):
        raise SystemExit("--repository must look like owner/repo")
    stamp(args.file, args.commit, args.repository, args.built)
    print(f"Stamped {args.file}: {args.commit[:7]} {args.repository} {args.built}")


if __name__ == "__main__":
    main(sys.argv[1:])
