# External build storage

The Shinka workflow publishes directly to the self-hosted OpenSSH SFTP service. It does not create GitHub Releases or use GitHub's artifact store. Every job packages its own tested target. A successful job may publish while another platform is still building. Only Android releases that pass the [signing checks](android-signing.md) can be published.

## One-time setup

Grant this repository access to the same four Actions secrets as SoraCord and Kaze. Repository secrets in other repositories are not inherited. Use **Settings → Secrets and variables → Actions** or grant access to organization secrets. Do not put credentials in the workflow, application, repository variables or backend environment.

| Secret | Value |
| --- | --- |
| ARTIFACT_HOST | SSH hostname without scheme or port, TCP 22 |
| ARTIFACT_USER | Restricted SFTP account |
| ARTIFACT_SSH_KEY | Complete multiline private key for unattended authentication |
| ARTIFACT_KNOWN_HOSTS | Host entry matching ARTIFACT_HOST, verified against the administrator's fingerprint |

The account needs SFTP access to /uploads and permission to create the repository and run directories, list, write, read back and rename directories. No remote shell is used. Keep the key restricted to SFTP, rotate it when necessary and protect the main branch and release tag pattern. Only use trusted commits for publication.

## Trigger and verify

Push to main, dispatch the Shinka workflow on main or use a protected tag such as v1.2.3. Pull requests and other branches have no upload step. On main, a completely unconfigured destination produces an explicit skip notice in the job summary. Partial configuration fails, as does a protected release tag without credentials. A successful build alone does not confirm delivery. Look for the **Verified** line in each job summary.

The server path is /uploads/yamaiYuzuru-shinka/RUN_ID-RUN_ATTEMPT/TARGET/deliverables/. Rerunning failed jobs creates a new attempt directory. The remote platform directory is renamed into place only after all uploaded files, the manifest and checksums have been read back and verified. Failed transfers can leave unpublished partial-* directories. Inspect them before cleanup.

| Target | Contents |
| --- | --- |
| Android | Shinka-Android.apk |
| Linux-x64 | Shinka-Linux-x64.tar.gz with executable, libraries and assets |
| Windows-x64 | Shinka-Windows-x64.zip with executable, libraries and assets |
| Backend-linux-amd64 | Shinka-Backend-linux-amd64.tar.gz (docker load, tag shinka:ci) and Shinka-Source.tar.gz (tracked sources and deployment files) |

Download the complete deliverables directory and run `sha256sum -c SHA256SUMS` from it. Check the commit in manifest.json against the intended GitHub revision. The hashes verify transfer integrity. They are not publisher signatures.

## Local verification and attribution

On Linux install Python 3.11 or newer, openssh-client and openssh-sftp-server. Run `python3 -m unittest discover -s tests -v` at the repository root. The transfer test starts a local OpenSSH subsystem using sftp -D. No real account or external connection is required.

The composite action and tests/test_upload.py are adapted from [Kaze](https://github.com/yamaiYuzuru/Kaze/tree/fe781ba8db5917bb8c00deaf08080159b18f181b), based on [SoraCord](https://github.com/yamaiYuzuru/SoraCord/tree/51b120b528c7ae2d6906c43e7f90d1a778fbde48). These files retain their upstream authors' [GPLv3 license](../.github/actions/upload-external/LICENSE). Shinka adds an unconfigured-main notice and uses the configured Python interpreter on Windows.
