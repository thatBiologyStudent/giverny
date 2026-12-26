#!/bin/bash
# Giverny - macOS release script.
# Double-click this file in the giverny repo folder (Finder opens it in Terminal).
# It runs the tests, builds the Mac installers and publishes the release:
#   tests -> local version bump -> build -> commit/tag/push -> GitHub release -> upload .dmg/.zip
# The Windows installer is built separately on the Windows PC (npm run dist).
#
# Rehearse the flow without publishing anything:  DRY_RUN=1 bash release.command
# A dry run still REALLY runs the tests and the read-only checks (gh auth status,
# git ls-remote, gh release view); every publishing step is only printed.

set -eo pipefail

DRY_RUN="${DRY_RUN:-0}"

# Finder double-click starts Terminal with a minimal PATH; add the usual install locations.
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin:/opt/local/bin:$HOME/.local/bin"
# Node installed via nvm is not on that PATH either.
if [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh" || true
fi

# True when DRY_RUN is set to anything other than "0" (e.g. 1, true, yes).
is_dry() { [ -n "$DRY_RUN" ] && [ "$DRY_RUN" != "0" ]; }

say() { printf '%s\n' "$*"; }

DIED=0

die() {
  DIED=1
  say ""
  say "ERROR: $*"
  say ""
  read -r -p "Press Enter to close this window..." _ || true
  exit 1
}

# run "<cmd>": execute it, or just print it when DRY_RUN is set
run() {
  if is_dry; then
    say "+ $*"
  else
    eval "$@"
  fi
}

# Unexpected exit (set -e or an untrapped failure): say so and keep the window open.
# die() sets DIED=1 so intentional deaths stay silent here.
on_exit() {
  status=$?
  if [ "$status" -ne 0 ] && [ "$DIED" != "1" ]; then
    say ""
    say "ERROR: stopped unexpectedly (exit $status)"
    say ""
    read -r -p "Press Enter to close this window..." _ || true
  fi
}
trap on_exit EXIT

cd "$(dirname "$0")" || die "Cannot cd to the script's own folder."

main() {
  say "Giverny macOS release"
  if is_dry; then
    say "(DRY RUN: the tests really run, as do the read-only checks (gh auth status, git ls-remote, gh release view); every publishing step is only printed)"
  fi
  say ""

  # --- prerequisites -----------------------------------------------------
  command -v node >/dev/null 2>&1 || die "Node.js 20+ not found. Install it from https://nodejs.org (or via nvm/Homebrew), then double-click this script again."
  command -v git  >/dev/null 2>&1 || die "git not found. Run 'xcode-select --install' in Terminal, then try again."
  command -v gh   >/dev/null 2>&1 || die "GitHub CLI (gh) not found. Install it with 'brew install gh', then try again."

  [ -f package.json ] || die "package.json not found here. Double-click the script inside the giverny repo folder (clone it once: git clone https://github.com/thatBiologyStudent/giverny.git)."
  node -e "const p=JSON.parse(require('fs').readFileSync('package.json','utf8'));process.exit(p.name==='giverny'?0:1)" || die "This folder is not the giverny repo. Put release.command in the repo root and double-click it there."

  if ! gh auth status >/dev/null 2>&1; then
    say "gh (GitHub CLI) is not signed in."
    read -r -p "Sign in to GitHub now? (y/n) " ans || die "Aborted (no input)."
    [ "$ans" = "y" ] || die "Run 'gh auth login' in a Terminal once, then double-click this script again."
    gh auth login --web --git-protocol https || die "gh auth login failed."
  fi

  # --- repo state ----------------------------------------------------------
  [ -z "$(git status --porcelain)" ] || die "There are uncommitted or untracked changes in the repo. Commit, stash or delete them first ('git status' shows what)."
  if git symbolic-ref -q HEAD >/dev/null 2>&1; then ON_BRANCH=1; else ON_BRANCH=0; fi
  if [ "$ON_BRANCH" = "1" ]; then
    run "git pull --ff-only" || die "git pull failed. Open a Terminal in this folder, fix it ('git status'), and try again."
  else
    say "Detached HEAD (tag checkout) - skipping git pull."
  fi

  if [ ! -d node_modules/electron-builder ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
    say "Installing dependencies (first run or lockfile changed)..."
    run "npm ci" || die "npm ci failed."
  fi

  CURRENT=$(node -e "console.log(JSON.parse(require('fs').readFileSync('package.json','utf8')).version)")

  # --- version -------------------------------------------------------------
  say ""
  say "Version in package.json: $CURRENT"
  read -r -p "Version to release (Enter keeps $CURRENT): " NEWVER || NEWVER=""
  NEWVER="${NEWVER:-$CURRENT}"
  printf '%s' "$NEWVER" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' || die "Version must look like 1.2.3 (got: $NEWVER)."
  TAG="v$NEWVER"
  if [ "$ON_BRANCH" = "0" ] && [ "$NEWVER" != "$CURRENT" ]; then
    die "You are on a detached HEAD (tag checkout), so the version cannot be bumped here. Run 'git checkout main' first, then double-click this script again."
  fi
  if [ "$NEWVER" != "$CURRENT" ]; then
    BUMP_REVERT_NOTE=" The version bump is local only - revert it with: git checkout -- package.json package-lock.json"
  else
    BUMP_REVERT_NOTE=""
  fi
  if [ "$ON_BRANCH" = "0" ]; then
    say "Note: building from this detached checkout (tagged code); the existing release's assets will be replaced."
  fi

  # --- plan + confirmation -------------------------------------------------
  say ""
  say "Release plan:"
  say "  1. tests   npm test"
  if [ "$NEWVER" != "$CURRENT" ]; then
    say "  2. version $CURRENT -> $NEWVER (local bump; committed and pushed only after the build succeeds)"
  else
    say "  2. version none (version stays $CURRENT)"
  fi
  say "  3. build   npm run dist:mac  (dmg + zip, arm64 + x64) + check the 4 asset files exist"
  say "  4. commit  bump commit + tag $TAG, pushed"
  say "  5. release GitHub release $TAG + upload the 4 Mac files"
  say ""
  read -r -p "Continue? (y/n) " ans || die "Aborted (no input)."
  [ "$ans" = "y" ] || die "Aborted. Nothing was changed or published."

  # --- tests (always really run) -------------------------------------------
  say ""
  say "== 1/5 Running tests =="
  npm test || die "Tests failed. Fix them before releasing; nothing was published."

  # --- local version bump (not committed yet) -------------------------------
  say ""
  if [ "$NEWVER" != "$CURRENT" ]; then
    say "== 2/5 Bumping version to $NEWVER (local only) =="
    run "npm version $NEWVER --no-git-tag-version" || die "npm version failed.$BUMP_REVERT_NOTE"
  else
    say "== 2/5 Version stays $CURRENT =="
  fi

  # --- build ---------------------------------------------------------------
  say ""
  say "== 3/5 Building Mac installers =="
  run "npm run dist:mac" || die "Build failed. Nothing was published.$BUMP_REVERT_NOTE"
  if is_dry; then
    say "(DRY RUN: would now check that the 4 dist asset files exist)"
  else
    for arch in arm64 x64; do
      for ext in dmg zip; do
        [ -f "dist/Giverny-$NEWVER-mac-$arch.$ext" ] || die "Build did not produce dist/Giverny-$NEWVER-mac-$arch.$ext. Nothing was published.$BUMP_REVERT_NOTE"
      done
    done
  fi

  # --- commit bump, tag, push ----------------------------------------------
  say ""
  say "== 4/5 Commit, tag and push =="
  if [ "$NEWVER" != "$CURRENT" ]; then
    run "git add package.json package-lock.json" || die "git add failed.$BUMP_REVERT_NOTE"
    run "git commit -m \"Release v$NEWVER\"" || die "git commit failed.$BUMP_REVERT_NOTE"
    run "git push origin HEAD" || die "git push failed. The version-bump commit exists locally; push it by hand and re-run the script."
  else
    say "No version bump to commit."
  fi
  if git ls-remote --exit-code --tags origin "$TAG" >/dev/null 2>&1; then
    REMOTE_SHA=$(git ls-remote --tags origin "$TAG" | grep -v '\^{}' | awk '{print $1}')
    LOCAL_SHA=$(git rev-parse HEAD)
    if [ "$REMOTE_SHA" != "$LOCAL_SHA" ]; then
      die "Tag $TAG already exists on GitHub but points to a different commit ($REMOTE_SHA, not HEAD $LOCAL_SHA). Refusing to replace its assets from this checkout. To rebuild that release's Mac files from the tagged code: run 'git checkout $TAG', then double-click this script again (works for tags that contain release.command; for older tags build manually with 'npm run dist:mac' and upload with 'gh release upload $TAG dist/Giverny-<version>-mac-* --clobber')."
    fi
    say "Tag $TAG already exists on GitHub (same commit) - skipping."
  elif git rev-parse -q --verify "refs/tags/$TAG" >/dev/null 2>&1; then
    run "git push origin $TAG" || die "git push of tag $TAG failed."
  else
    run "git tag $TAG" || die "git tag failed."
    run "git push origin $TAG" || die "git push of tag $TAG failed."
  fi

  # --- release + upload ----------------------------------------------------
  say ""
  say "== 5/5 GitHub release =="
  if gh release view "$TAG" >/dev/null 2>&1; then
    say "Release $TAG already exists - uploading assets to it."
  else
    run "gh release create $TAG --title \"Giverny $NEWVER\" --generate-notes" || die "gh release create failed."
  fi
  run "gh release upload $TAG dist/Giverny-$NEWVER-mac-arm64.dmg dist/Giverny-$NEWVER-mac-x64.dmg dist/Giverny-$NEWVER-mac-arm64.zip dist/Giverny-$NEWVER-mac-x64.zip --clobber" \
    || die "Upload failed. You can attach the files by hand on the release page."

  say ""
  say "== Done =="
  URL=$(gh release view "$TAG" --json url -q .url 2>/dev/null || true)
  if [ -n "$URL" ]; then
    say "Release: $URL"
  else
    say "Release tag: $TAG (open your GitHub releases page)"
  fi
  say ""
  say "Windows installer: build it on the Windows PC (npm run dist),"
  say "then attach it with:"
  say "  gh release upload $TAG dist/Giverny-Setup-$NEWVER.exe --clobber"
  say ""
  read -r -p "Press Enter to close this window..." _ || true
}

main "$@"
