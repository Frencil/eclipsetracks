#!/usr/bin/env bash
# Stable entry point for deploys. Install it once, outside the checkout, as $BASE/deploy:
#
#   cp ~/eclipsetracks/src/deploy/launcher.sh ~/eclipsetracks/deploy
#
# then run `~/eclipsetracks/deploy` (or `~/eclipsetracks/deploy rollback`). It updates the
# checkout before running the checkout's deploy.sh, so the newest deploy.sh always runs,
# even if the one checked out is broken: pushing a fix is enough to recover. Keep it this
# small, since installed copies aren't updated by deploys.

set -euo pipefail
BASE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
BRANCH="${ECLIPSETRACKS_BRANCH:-master}"

git -C "$BASE/src" fetch --quiet origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH"
git -C "$BASE/src" checkout --quiet --detach "origin/$BRANCH"

export ECLIPSETRACKS_BASE="$BASE" ECLIPSETRACKS_BRANCH="$BRANCH"
exec bash "$BASE/src/deploy/deploy.sh" "$@"
