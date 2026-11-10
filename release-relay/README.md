# release-relay

Files that belong to the **public** repo
[`minimirror1/acc-releases`](https://github.com/minimirror1/acc-releases), kept here so they are
reviewed with the pipeline that feeds them. Nothing in this directory runs in acc-desktop
(GitHub only reads `.github/workflows/` at a repository's root).

| File | Copy to (in acc-releases) |
|---|---|
| `acc-releases/.github/workflows/publish.yml` | `.github/workflows/publish.yml` on `main` |

`publish.yml` must stay on acc-releases' **default branch**: GitHub runs a push-triggered workflow
from the workflow files in the pushed commit's tree, and each `publish/...` branch is one commit on
top of the default branch, so it carries whatever `publish.yml` the default branch has at relay time.

Install it once, after owner approval; until then a release tag in acc-desktop still builds and
pushes its `publish/<tag>` branch, which simply waits in acc-releases (that branch has no
`publish.yml`, so re-run the tag workflow after installing). Afterwards check in
acc-releases: Settings → Actions → General → "Workflow permissions" allows read and write (the
workflow asks for `contents: write`), and the deploy key whose private half is acc-desktop's
`ACC_RELEASES_DEPLOY_KEY` secret has write access.

Why a relay: acc-desktop is private and its `GITHUB_TOKEN` cannot write to another repo; the deploy
key can push branches to acc-releases but cannot call the Releases API. So acc-desktop pushes a
`publish/...` branch, one commit with the staged files on top of the default branch
(`scripts/release-tools/relay.sh`; it never touches `.github/`), and this workflow, with acc-releases'
own token, creates the releases and deletes the branch. Layout and the end-to-end flow:
[`docs/remote-update.md`](../docs/remote-update.md).
