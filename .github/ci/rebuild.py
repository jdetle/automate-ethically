"""CI guard for Azure builds. On uncertainty, run the original command."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import time


def read(*args):
    return subprocess.check_output(args, text=True, timeout=25, stderr=subprocess.DEVNULL).strip()


def fingerprint(args):
    """Use committed sources plus exact generated context and resolved bases."""
    if read("git", "status", "--porcelain", "--untracked-files=no"):
        raise ValueError("tracked changes")
    inputs = [read("git", "rev-parse", "HEAD^{tree}"), args.target, "linux/amd64",
              str(Path(args.file).resolve().relative_to(Path(args.context).resolve())) if Path(args.file).resolve().is_relative_to(Path(args.context).resolve()) else args.file, int(time.time() // 86400)]
    for var in args.arg:
        inputs.append([var, os.environ[var]])
    stages = set()
    for line in Path(args.file).read_text().splitlines():
        if not re.match(r"^\s*FROM\s+", line, re.I):
            continue
        parts = shlex.split(line, comments=True)
        if len(parts) not in (2, 4) or parts[1].startswith("-") or "$" in parts[1]:
            raise ValueError("unresolved base")
        base = parts[1]
        if base not in stages and base != "scratch":
            result = read("docker", "buildx", "imagetools", "inspect", base)
            digest = re.search(r"(?m)^Digest:\s+(sha256:[0-9a-f]{64})\s*$", result)
            if not digest:
                raise ValueError("missing digest")
            inputs.append([base, digest[1]])
        if len(parts) == 4:
            stages.add(parts[3])
    # Hash generated files too. Never copy their contents into an output or log.
    root = Path(args.context)
    if not root.is_dir():
        raise ValueError("missing context")
    h = hashlib.sha256(json.dumps(inputs, separators=(",", ":")).encode())
    for directory, folders, files in os.walk(root, onerror=raise_io):
        folders.sort()
        if Path(directory) == root and ".git" in folders:
            folders.remove(".git")
        for name in sorted(folders + files):
            path = Path(directory, name)
            info = path.lstat()
            material = [path.relative_to(root).as_posix(), info.st_mode]
            if path.is_symlink():
                material.append(os.readlink(path))
            elif path.is_file():
                with path.open("rb") as stream:
                    material.append(hashlib.file_digest(stream, "sha256").hexdigest())
            elif not path.is_dir():
                raise ValueError("special file")
            h.update(json.dumps(material).encode())
    return h.hexdigest()


def raise_io(exc):
    raise exc


def lookup(args, tag):
    cmd = ["az", "acr", "repository", "show", "--name", args.registry,
           "--image", args.target + ":" + tag, "--query", "digest", "-o", "tsv"]
    if args.subscription:
        cmd.extend(["--subscription", args.subscription])
    digest = read(*cmd)
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError("unverified tag")
    return digest


def plan(args):
    if os.getenv("GITHUB_REF") != "refs/heads/main" or os.getenv("FORCE_REBUILD") == "1":
        return "build"
    try:
        marker = ("agentic-rebuild-" if args.tag[0].startswith("agentic-") else "rebuild-") + fingerprint(args)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError):
        return "build"
    try:
        expected = lookup(args, marker)
        if all(lookup(args, tag) == expected for tag in args.tag):
            return "reuse"
    except (OSError, ValueError, subprocess.SubprocessError):
        pass
    return marker


def guarded(argv):
    # Only the known, non-secret build configurations are eligible.
    parser = argparse.ArgumentParser(add_help=False, exit_on_error=False, allow_abbrev=False)
    parser.add_argument("--image", action="append", required=True)
    parser.add_argument("--registry", required=True)
    parser.add_argument("--file", required=True)
    parser.add_argument("--subscription")
    parser.add_argument("--platform", default="linux/amd64")
    parser.add_argument("--build-arg", action="append", default=[])
    parser.add_argument("context")
    try:
        args, unknown = parser.parse_known_args(argv)
        if unknown or args.platform != "linux/amd64":
            return "build", ""
        args.target = args.image[0].split(":")[0]
        args.tag = [v.split(":", 1)[1] for v in args.image]
        if not all(v.startswith(args.target + ":") for v in args.image):
            return "build", ""
        args.arg = []
        for arg in args.build_arg:
            name, sep, value = arg.partition("=")
            if not sep or name != "PUBLIC_TURNSTILE_SITE_KEY" or os.getenv(name) != value:
                return "build", ""
            args.arg.append(name)
        return plan(args), args.target
    except (SystemExit, argparse.ArgumentError, IndexError, AttributeError):
        return "build", ""


def main(argv):
    decision, target = guarded(argv)
    if decision == "reuse":
        print(f"Verified existing image for {target}. Skipping duplicate build.")
        return 0
    cmd = ["az", "acr", "build"]
    if decision.startswith(("agentic-rebuild-", "rebuild-")):
        cmd += ["--image", target + ":" + decision]
    return subprocess.call(cmd + argv)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
