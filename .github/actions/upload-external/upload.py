# Adapted from Kaze and SoraCord (GPLv3). See docs/uploads.md.
"""OpenSSH batch client. Never use a remote shell or log SFTP transcripts."""

import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import time


def component(name):
    if (
        not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9_.+-]{0,179}", name)
        or ".." in name
        or name.endswith(".")
    ):
        raise ValueError("invalid path component")
    return name


def trusted(env):
    ref = env["GITHUB_REF"]
    if env["GITHUB_EVENT_NAME"] not in ("push", "workflow_dispatch"):
        return False
    return ref == "refs/heads/main" or (
        env.get("GITHUB_REF_PROTECTED") == "true"
        and re.fullmatch(r"refs/tags/v[0-9]+\.[0-9]+\.[0-9]+", ref) is not None
    )


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def failure_reason(result):
    # Only emit fixed messages. SSH diagnostics may contain hosts, usernames
    # and key fingerprints, even for an otherwise harmless connection error.
    error = result.stderr.lower()
    for marker, reason in (
        ("host key verification failed", "host key rejected. Check ARTIFACT_KNOWN_HOSTS"),
        ("load key ", "cannot load ARTIFACT_SSH_KEY as a noninteractive private key"),
        ("permission denied (", "authentication rejected. Check ARTIFACT_USER and ARTIFACT_SSH_KEY"),
        ("could not resolve hostname", "cannot resolve ARTIFACT_HOST"),
        ("connection refused", "SSH connection refused"),
        ("connection timed out", "SSH connection timed out"),
        ("no space left", "remote storage full"),
        ("quota exceeded", "remote quota exceeded"),
    ):
        if marker in error:
            return reason
    operations = {
        "cd": "cannot enter the remote upload directory",
        "put": "server rejected the directory upload",
        "get": "server refused readback for checksum verification",
        "rename": "server rejected the final directory rename",
    }
    for line in reversed(result.stdout.splitlines()):
        verb = line.removeprefix("sftp> ").partition(" ")[0]
        if verb in operations:
            return operations[verb]
    return "SSH or SFTP session failed"


def batch(command, cwd, lines, phase):
    result = subprocess.run(
        command,
        input="\n".join(lines) + "\n",
        text=True,
        errors="replace",
        cwd=cwd,
        capture_output=True,
        timeout=1800,
    )
    if result.returncode:
        raise RuntimeError(f"SFTP {phase} failed: {failure_reason(result)}")


def publish(source, work, command, root, name, metadata):
    name = component(name)
    files = sorted(source.iterdir())
    if not files or source.is_symlink() or not source.is_dir():
        raise ValueError("empty or unsafe directory")
    stage = "partial-" + secrets.token_hex(12)
    payload = work / stage / "deliverables"
    payload.mkdir(parents=True)
    (work / "verify").mkdir()
    used = {"manifest.json", "sha256sums"}
    for f in files:
        key = component(f.name).lower()
        if f.is_symlink() or not f.is_file() or key in used:
            raise ValueError("invalid or duplicate file")
        used.add(key)
        shutil.copyfile(f, payload / f.name)
    hashes = {f.name: digest(payload / f.name) for f in files}
    manifest = payload / "manifest.json"
    manifest.write_text(
        json.dumps(dict(metadata, sha256=hashes), indent=2), encoding="utf8"
    )
    hashes[manifest.name] = digest(manifest)
    sums = payload / "SHA256SUMS"
    sums.write_text(
        "".join(f"{h}  {n}\n" for n, h in hashes.items()),
        encoding="ascii",
        newline="\n",
    )
    hashes[sums.name] = digest(sums)
    target = root + "/" + name
    # Match the working SoraCord directory upload, then verify every byte
    # before making the staged directory visible under the release name.
    lines = ["-mkdir " + root.rsplit("/", 1)[0], "-mkdir " + root, "cd " + root, "put -r " + stage]
    lines.extend(f"get {stage}/deliverables/{n} verify/{n}" for n in hashes)
    batch(command, work, lines, "upload and readback")
    for n, h in hashes.items():
        if digest(work / "verify" / n) != h:
            raise RuntimeError(
                "Readback checksum mismatch. Staging directory left unpublished."
            )
    batch(command, work, [f"rename {root}/{stage} {target}"], "publication")
    return f"Verified {len(hashes)} files in {target}/"


def with_retries(operation):
    for attempt in range(3):
        try:
            return operation()
        except (RuntimeError, subprocess.TimeoutExpired):
            if attempt == 2:
                raise
            print("SFTP operation failed. Retrying.")
            time.sleep(2 ** (attempt + 1))


def upload_with_retries(source, work, command, root, name, metadata):
    def attempt():
        with tempfile.TemporaryDirectory(dir=work) as attempt_dir:
            return publish(source, Path(attempt_dir), command, root, name, metadata)

    return with_retries(attempt)


def main(check_access=False):
    env = os.environ
    if not trusted(env):
        raise ValueError("requires a push or manual run on main or a protected release tag")
    fields = ("ARTIFACT_HOST", "ARTIFACT_USER", "ARTIFACT_SSH_KEY", "ARTIFACT_KNOWN_HOSTS")
    missing = [field for field in fields if not env.get(field, "").strip()]
    if len(missing) == len(fields) and env["GITHUB_REF"] == "refs/heads/main":
        message = "External upload skipped. Configure all four ARTIFACT_* secrets to enable SFTP."
        print("::notice::" + message)
        with open(env["GITHUB_STEP_SUMMARY"], "a", encoding="utf8") as summary:
            print(message, file=summary)
        return
    if missing:
        raise ValueError("missing Actions secrets: " + ", ".join(missing))
    host, user, key, known = (env.pop(field) for field in fields)
    if not re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9.-]*", host) or not re.fullmatch(
        r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", user
    ):
        raise ValueError("invalid destination")
    repo = component(env["GITHUB_REPOSITORY"].replace("/", "-"))
    run = component(env["GITHUB_RUN_ID"] + "-" + env["GITHUB_RUN_ATTEMPT"])
    root = f"/uploads/{repo}/{run}"
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        for filename, data in [("identity", key), ("hosts", known), ("empty", "")]:
            path = work / filename
            path.write_text(
                data.replace("\r", "").strip() + "\n", encoding="utf8", newline="\n"
            )
            path.chmod(0o600)
        if os.name == "nt":
            account = subprocess.check_output(["whoami"], text=True).strip()
            subprocess.run(
                ["icacls", "identity", "/inheritance:r", "/grant:r", account + ":R"],
                cwd=work,
                check=True,
                capture_output=True,
            )
        client = [
            "sftp",
            "-F",
            str(work / "empty"),
            "-b",
            "-",
            "-i",
            str(work / "identity"),
            "-oBatchMode=yes",
            "-oIdentitiesOnly=yes",
            "-oStrictHostKeyChecking=yes",
            f"-oUserKnownHostsFile={work / 'hosts'}",
            f"-oGlobalKnownHostsFile={work / 'empty'}",
            "-oIdentityAgent=none",
            "-oPasswordAuthentication=no",
            "-oUpdateHostKeys=no",
            "-oConnectTimeout=30",
            user + "@" + host,
        ]
        if check_access:
            with_retries(lambda: batch(client, work, ["cd /uploads"], "access check"))
            return
        result = upload_with_retries(
            Path(env["SOURCE_DIR"]),
            work,
            client,
            root,
            env["ARTIFACT_NAME"],
            {"commit": env["GITHUB_SHA"], "ref": env["GITHUB_REF"], "run": run, "platform": sys.platform},
        )
    print(result)
    with open(env["GITHUB_STEP_SUMMARY"], "a", encoding="utf8") as summary:
        print(result, file=summary)


if __name__ == "__main__":
    try:
        main(check_access=sys.argv[1:] == ["--check-access"])
    except (ValueError, RuntimeError, KeyError) as error:
        sys.exit(f"::error title=SFTP publication refused::{error}")
    except Exception as error:
        sys.exit(
            "::error title=SFTP publication failed::Local preparation or transport error: "
            + type(error).__name__
        )
