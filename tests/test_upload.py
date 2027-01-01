# Adapted from Kaze and SoraCord (GPLv3). See docs/uploads.md.
import io
import os
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(
    0, str(Path(__file__).resolve().parents[1] / ".github/actions/upload-external")
)
import upload

SERVER = os.environ.get("SFTP_SERVER", "/usr/lib/openssh/sftp-server")


class Upload(unittest.TestCase):
    def test_paths(self):
        for value in ("../escape", "a/b", "a\\b", "-flag", "x\ny", "a b", "a..b", ""):
            with self.assertRaises(ValueError):
                upload.component(value)

    def test_trust(self):
        env = dict(
            GITHUB_REF="refs/heads/main",
            GITHUB_REF_PROTECTED="true",
            GITHUB_EVENT_NAME="push",
        )
        self.assertTrue(upload.trusted(env))
        for key, value in (
            ("GITHUB_REF", "refs/tags/v1/evil"),
            ("GITHUB_EVENT_NAME", "pull_request"),
            ("GITHUB_REF", "refs/heads/dev"),
        ):
            self.assertFalse(upload.trusted({**env, key: value}))

    def test_unprotected_main_and_release_tags(self):
        for event in ("push", "workflow_dispatch"):
            env = dict(GITHUB_EVENT_NAME=event, GITHUB_REF_PROTECTED="false")
            self.assertTrue(upload.trusted(dict(env, GITHUB_REF="refs/heads/main")))
            tag = dict(env, GITHUB_REF="refs/tags/v1.2.3")
            self.assertFalse(upload.trusted(tag))
            self.assertTrue(upload.trusted(dict(tag, GITHUB_REF_PROTECTED="true")))

    def test_missing_secrets_report_only_names(self):
        env = dict(GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push",
                   ARTIFACT_HOST="example.invalid", ARTIFACT_USER=" ",
                   ARTIFACT_SSH_KEY="private data")
        with patch.dict(os.environ, env, clear=True), self.assertRaises(ValueError) as err:
            upload.main()
        self.assertEqual(str(err.exception),
                         "missing Actions secrets: ARTIFACT_USER, ARTIFACT_KNOWN_HOSTS")

    def test_sftp_errors_are_redacted(self):
        for out, err, reason in (
            ("", "user@private: Permission denied (publickey).", "authentication rejected"),
            ("", "private: Host key verification failed.", "host key rejected"),
            ("", 'Load key "private": invalid format', "cannot load"),
            ("sftp> put -r private", "private", "directory upload"),
            ("sftp> put -r private\nsftp> get private", "private", "readback"),
            ("sftp> rename private", "private", "rename"),
            ("", "private", "session failed"),
        ):
            result = subprocess.CompletedProcess(["sftp"], 1, out, err)
            with patch.object(upload.subprocess, "run", return_value=result):
                with self.assertRaisesRegex(RuntimeError, reason) as failure:
                    upload.batch(["sftp"], self.work, [], "test")
            self.assertNotIn("private:", str(failure.exception))
            self.assertNotIn("user@", str(failure.exception))

    def test_access_check_is_read_only(self):
        env = dict(GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push",
                   GITHUB_REPOSITORY="owner/shinka", GITHUB_RUN_ID="1", GITHUB_RUN_ATTEMPT="1",
                   ARTIFACT_HOST="example.invalid", ARTIFACT_USER="test",
                   ARTIFACT_SSH_KEY="key", ARTIFACT_KNOWN_HOSTS="pin")
        with patch.dict(os.environ, env, clear=True), patch.object(upload, "batch") as send:
            upload.main(check_access=True)
            self.assertFalse(any(k.startswith("ARTIFACT_") for k in os.environ))
        send.assert_called_once()
        client, directory, commands, _ = send.call_args.args
        self.assertIn("-oStrictHostKeyChecking=yes", client)
        self.assertIn("-oBatchMode=yes", client)
        self.assertEqual(commands, ["cd /uploads"])
        self.assertFalse(directory.exists())

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.work = Path(tmp.name)
        self.source = self.work / "source"
        self.source.mkdir()
        (self.source / "file.msi").write_bytes(b"test bytes")
        self.args = (
            self.source,
            self.work,
            ["sftp", "-D", SERVER, "-b", "-"],
            str(self.work / "repo/1-1"),
            "windows",
            {},
        )

    @unittest.skipUnless(
        Path(SERVER).exists(), "requires OpenSSH server"
    )
    def test_transfer(self):
        upload.publish(*self.args)
        out = self.work / "repo/1-1/windows/deliverables"
        self.assertEqual((out / "file.msi").read_bytes(), b"test bytes")
        self.assertIn(
            upload.digest(out / "manifest.json"), (out / "SHA256SUMS").read_text()
        )

    def test_corrupt(self):
        def corrupt(*args):
            (self.work / "verify/file.msi").write_bytes(b"wrong")

        with patch.object(upload, "batch", side_effect=corrupt) as send:
            with self.assertRaisesRegex(RuntimeError, "mismatch"):
                upload.publish(*self.args)
            self.assertEqual(send.call_count, 1)

    @patch.object(upload.time, "sleep")
    def test_retry(self, sleep):
        with patch.object(upload, "publish", side_effect=[RuntimeError(), "ok"]) as send:
            self.assertEqual(upload.upload_with_retries(*self.args), "ok")
            self.assertEqual(send.call_count, 2)
            self.assertNotEqual(send.call_args_list[0].args[1], send.call_args_list[1].args[1])

    def test_no_destination_only_skips_ordinary_main(self):
        summary = self.work / "summary"
        env = dict(GITHUB_REF="refs/heads/main", GITHUB_EVENT_NAME="push",
                   GITHUB_STEP_SUMMARY=str(summary))
        with patch.dict(os.environ, env, clear=True), patch.object(upload, "batch") as send:
            # Keep the simulated skip out of GitHub's live workflow annotations.
            with patch("sys.stdout", new_callable=io.StringIO) as stdout:
                upload.main()
                self.assertIn("::notice::External upload skipped", stdout.getvalue())
            send.assert_not_called()
            self.assertIn("skipped", summary.read_text())
            os.environ.update(GITHUB_REF="refs/tags/v1.2.3", GITHUB_REF_PROTECTED="true")
            with self.assertRaisesRegex(ValueError, "missing Actions secrets"):
                upload.main()
