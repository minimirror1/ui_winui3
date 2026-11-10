#!/usr/bin/env bash
# Pushes a staged publish directory as a branch `publish/...` to the public minimirror1/acc-releases
# repo, whose `publish.yml` (release-relay/) turns it into GitHub Releases and deletes the branch. A
# deploy key can push refs but cannot call the Releases API, and this repo's GITHUB_TOKEN cannot
# write there; hence the relay.
#
# The branch is one commit on top of acc-releases' default branch, not an orphan: GitHub runs a
# push-triggered workflow from the workflow files in the pushed commit's tree, so the branch must
# carry `.github/workflows/publish.yml` from the default branch (where it must stay). The staged dir
# may not bring its own `.github/`.
#
#   relay.sh <branch> <dir>
#   ACC_RELEASES_DEPLOY_KEY: SSH private key of the write deploy key on acc-releases (CI secret).
#   ACC_RELEASES_REMOTE: tests only; overrides the acc-releases remote.
set -euo pipefail

branch=$1
dir=$(realpath "$2")
: "${ACC_RELEASES_DEPLOY_KEY:?the acc-releases deploy key is not set}"
case "$branch" in
  publish/*) ;;
  *) echo "relay.sh: branch must be under publish/" >&2; exit 1 ;;
esac
if [ -e "$dir/.github" ]; then
  echo "relay.sh: the staged dir must not contain .github/" >&2
  exit 1
fi
remote=${ACC_RELEASES_REMOTE:-git@github.com:minimirror1/acc-releases.git}

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
umask 077
printf '%s\n' "$ACC_RELEASES_DEPLOY_KEY" > "$work/deploy_key"
# github.com's published ed25519 host key
# (SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU), pinned instead of trusting first use.
printf '%s\n' 'github.com ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl' \
  > "$work/known_hosts"
export GIT_SSH_COMMAND="ssh -i $work/deploy_key -o IdentitiesOnly=yes -o UserKnownHostsFile=$work/known_hosts -o StrictHostKeyChecking=yes -o HostKeyAlgorithms=ssh-ed25519"

git clone -q --depth 1 --single-branch "$remote" "$work/repo"
git -C "$work/repo" checkout -q -b "$branch"
cp -R "$dir"/. "$work/repo/"
git -C "$work/repo" add -A
git -C "$work/repo" -c user.name="acc-release-relay" -c user.email="acc-release-relay@users.noreply.github.com" \
  commit -q -m "relay: $branch"
# Forced: a retried run replaces its own earlier, unprocessed branch.
git -C "$work/repo" push --force origin "HEAD:refs/heads/$branch"
