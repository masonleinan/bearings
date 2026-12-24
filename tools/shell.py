"""Works out the number in sw.js that says exactly which files this version is made of (SUM).

The worker in sw.js takes an update only if the files it fetched add up to that number, so it never
keeps a mix of two versions. Run this after changing any file of the app, before committing:

  python tools/shell.py           writes the number into sw.js
  python tools/shell.py --check   only says whether it's right

check.py says so too when it isn't. After merging two branches, take either number and run it again.
"""

import hashlib
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SUM = re.compile(r"const SUM = '([0-9a-f]*)';")


def read(root):
    with open(os.path.join(root, "sw.js"), encoding="utf-8", newline="") as f:
        return f.read()


def shell(root):
    """The files sw.js keeps, in its order."""
    return re.findall(r"'([^']+)'", re.search(r"const SHELL = \[(.*?)\];", read(root), re.S).group(1))


def total(root):
    lines = []
    for p in shell(root):
        with open(os.path.join(root, "index.html" if p == "./" else p), "rb") as f:
            data = f.read()
        if not p.endswith(".png"):
            data = data.replace(b"\r\n", b"\n")  # Windows keeps its copy with other line ends than the live one
        lines.append(f"{hashlib.sha256(data).hexdigest()} {p}\n")
    return hashlib.sha256("".join(lines).encode()).hexdigest()


def noted(root):
    found = SUM.search(read(root))
    return found.group(1) if found else None


def stamp(root):
    text = SUM.sub(f"const SUM = '{total(root)}';", read(root), count=1)  # all read before it's opened to write
    with open(os.path.join(root, "sw.js"), "w", encoding="utf-8", newline="") as f:
        f.write(text)


if __name__ == "__main__":
    if "--check" not in sys.argv:
        stamp(ROOT)
    right = noted(ROOT) == total(ROOT)
    print("The number in sw.js is right." if right else "The number in sw.js is out of date. Run: python tools/shell.py")
    sys.exit(0 if right else 1)
