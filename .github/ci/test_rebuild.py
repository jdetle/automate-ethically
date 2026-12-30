import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import rebuild


class Guard(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.temp.name)
        self.env = patch.dict(os.environ, GITHUB_REF="refs/heads/main", FORCE_REBUILD="")
        self.env.start()
        self.addCleanup(self.env.stop)
        Path("Dockerfile").write_text("FROM example:stable\nCOPY . /app\n")
        self.args = "--registry registry --image api:v1 --image api:latest --file Dockerfile .".split()
        self.tags = {}
        self.base = "a"
        self.digest = "sha256:" + "b"*64
        self.patch = patch.object(rebuild, "read", self.read)
        self.patch.start()
        self.addCleanup(self.patch.stop)

    def read(self, *args):
        if args[0] == "git":
            return "" if args[1] == "status" else "tree"
        if args[0] == "docker":
            return "Digest: sha256:" + self.base*64
        return self.tags.get(args[args.index("--image")+1], "")

    def prime(self):
        marker, _ = rebuild.guarded(self.args)
        self.assertTrue(marker.startswith("rebuild-"))
        for tag in (marker, "v1", "latest"):
            self.tags["api:"+tag] = self.digest

    def test_skip_only_verified(self):
        self.prime()
        with patch.object(rebuild.subprocess, "call") as call:
            self.assertEqual(rebuild.main(self.args), 0)
            call.assert_not_called()
        for bad in ("", "invalid", "sha256:"+"f"*64):
            self.tags["api:latest"] = bad
            self.assertNotEqual(rebuild.guarded(self.args)[0], "reuse")

    def test_change(self):
        self.prime()
        self.base = "e"
        self.assertNotEqual(rebuild.guarded(self.args)[0], "reuse")
        self.base = "a"
        Path("generated").write_text("changed")
        self.assertNotEqual(rebuild.guarded(self.args)[0], "reuse")

    def test_miss_preserves_command_and_failure(self):
        with patch.object(rebuild.subprocess, "call", return_value=7) as call:
            self.assertEqual(rebuild.main(self.args), 7)
            cmd = call.call_args.args[0]
            self.assertEqual(cmd[:4], ["az", "acr", "build", "--image"])
            self.assertEqual(cmd[5:], self.args)

    def test_bypass(self):
        self.prime()
        for key, val in (("FORCE_REBUILD","1"),("GITHUB_REF","refs/heads/topic")):
            with patch.dict(os.environ, {key: val}):
                self.assertEqual(rebuild.guarded(self.args)[0], "build")
        with patch.object(rebuild, "read", side_effect=OSError):
            self.assertEqual(rebuild.guarded(self.args)[0], "build")
        for opts in (["--build-arg","TOKEN=secret"], ["--no-cache"]):
            self.assertEqual(rebuild.guarded(opts+self.args)[0], "build")


if __name__ == "__main__":
    unittest.main()
