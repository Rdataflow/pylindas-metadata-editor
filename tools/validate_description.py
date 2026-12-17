#!/usr/bin/env python3
"""Check one or more description.yml files with pylindas' own schema validator.

Usage:
    pip install pylindas
    python tools/validate_description.py path/to/description.yml [more.yml ...]

Exit code 0 when every file is valid, 1 otherwise.
"""
import sys

import yaml
from pylindas.pycube.schema.validate import validate_description


def main(paths: list[str]) -> int:
    if not paths:
        print(__doc__)
        return 2
    failed = False
    for path in paths:
        with open(path, encoding="utf-8") as fh:
            description = yaml.safe_load(fh)
        violations = validate_description(description)
        if violations:
            failed = True
            print(f"✖ {path}: {len(violations)} problem(s)")
            for v in violations:
                print(f"   - {v}")
        else:
            print(f"✔ {path}: valid")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
