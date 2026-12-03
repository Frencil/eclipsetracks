#!/usr/bin/env bash
# Build the latest master into a new release directory and atomically switch the live site
# to it. The previous release keeps serving until the switch, and a failed step leaves it
# live. See "Deploying" in README.md for the server layout and first-time setup.
#
#   deploy/deploy.sh             deploy origin/master
#   deploy/deploy.sh rollback    switch back to the release before the live one
#
# Everything is inside main(), which bash parses in full before running, because the git
# checkout below can rewrite this file mid-deploy.

main() {
    set -euo pipefail

    # Layout: $BASE/src (this repo), $BASE/releases/<release>, $BASE/current -> live release.
    # (Globals, not locals: the EXIT trap runs after main has returned.) BASE is resolved
    # to its physical path, so it's spelled the same however the script was invoked.
    BASE="$(cd "${ECLIPSETRACKS_BASE:-$(dirname "${BASH_SOURCE[0]}")/../..}" && pwd -P)"
    SRC="$BASE/src" RELEASES="$BASE/releases" CURRENT="$BASE/current" KEEP=5

    # Non-interactive ssh doesn't read shell profiles, so load nvm's node/npm if present
    if [ -s "${NVM_DIR:-$HOME/.nvm}/nvm.sh" ]; then
        # shellcheck disable=SC1091
        . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" >/dev/null
    fi

    # One deploy at a time
    LOCK="$BASE/.deploy.lock"
    STAGE=""
    if ! mkdir "$LOCK" 2>/dev/null; then
        echo "Another deploy is running (remove $LOCK if it isn't)" >&2
        exit 1
    fi
    trap cleanup EXIT

    mkdir -p "$RELEASES"
    local LIVE=""
    [ -L "$CURRENT" ] && LIVE="$(readlink -f "$CURRENT")"

    if [ "${1:-}" = "rollback" ]; then
        # Compare release names, not paths, so path spelling (symlinks) can't matter
        local LIVE_NAME PREV_NAME
        LIVE_NAME="$(basename "${LIVE:-none}")"
        if ! ls -1 "$RELEASES" | grep -x -F "$LIVE_NAME" >/dev/null; then
            echo "The live site (${LIVE:-none}) isn't one of the releases in $RELEASES" >&2
            exit 1
        fi
        PREV_NAME="$(ls -1 "$RELEASES" | sort | grep -B1 -x -F "$LIVE_NAME" | head -n 1)"
        if [ "$PREV_NAME" = "$LIVE_NAME" ]; then
            echo "No release older than $LIVE_NAME to roll back to" >&2
            exit 1
        fi
        switch_to "$RELEASES/$PREV_NAME" "$CURRENT"
        return
    fi

    # Update the source checkout to origin/master (fails if it has local changes)
    git -C "$SRC" fetch --quiet origin master
    git -C "$SRC" checkout --quiet --detach origin/master
    local SHA REL
    SHA="$(git -C "$SRC" rev-parse --short HEAD)"
    REL="$RELEASES/$(date +%Y%m%d-%H%M%S)-$SHA"
    echo "Building $SHA into $REL"

    # Build into a staging name so a failed build never looks like a release
    STAGE="$REL.building"
    (cd "$SRC" && npm ci --no-audit --no-fund && npx vite build --outDir "$STAGE" --emptyOutDir)

    # Data: hard-link czml/ into the release. Instant and uses no extra disk; each release
    # still keeps its own snapshot, because git replaces changed files rather than editing
    # them in place (so never edit files in $SRC/czml by hand).
    cp -al "$SRC/czml" "$STAGE/czml"

    # Carry the live release's hashed assets forward so pages opened before the switch can
    # still load theirs. Hashed names never collide, so nothing is overwritten.
    if [ -n "$LIVE" ] && [ -d "$LIVE/assets" ]; then
        local f
        for f in "$LIVE"/assets/*; do
            [ -e "$STAGE/assets/$(basename "$f")" ] || cp -p "$f" "$STAGE/assets/"
        done
    fi

    # Smoke check before going live
    grep -q 'cesium.com/downloads/cesiumjs/releases/' "$STAGE/index.html"
    grep -q '/assets/index-' "$STAGE/index.html"
    test -s "$STAGE/czml/events.json"

    mv "$STAGE" "$REL"
    switch_to "$REL" "$CURRENT"

    # Keep the newest $KEEP releases (never the live one)
    ls -1d "$RELEASES"/*/ | sed 's#/$##' | sort -r | tail -n +$((KEEP + 1)) | while read -r old; do
        [ "$old" = "$REL" ] || rm -rf "$old"
    done
}

# Remove a failed build's staging directory and release the lock
cleanup() {
    [ -n "$STAGE" ] && rm -rf "$STAGE"
    rmdir "$LOCK"
}

# Atomically point the live symlink at a release: create the new link beside the old one,
# then rename it over the old one, so there is never a moment without a live site.
switch_to() {
    ln -sfn "$1" "$2.tmp"
    mv -T "$2.tmp" "$2"
    echo "Live: $1"
}

main "$@"
exit
