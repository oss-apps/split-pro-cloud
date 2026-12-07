#!/usr/bin/env bash
# Deletes the tracked files .dockerignore keeps out of the production build, so `pnpm build` here
# sees the same files Railway's does. Destructive: run it in CI or a throwaway copy only.
#
# Why: Railway builds from the repo minus .dockerignore (which drops mobile/). A web file that
# imports from mobile/ type-checks and lints with the full checkout but resolves to `any` in
# production, where type-aware lint rules fail the build.
#
# .dockerignore patterns are relative to the repo root, while git's are matched at any depth, so
# patterns are anchored to the root before git applies them (`mobile` must not match
# src/pages/api/mobile).
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

patterns="$(mktemp)"
trap 'rm -f "$patterns"' EXIT
sed -E -e '/^[[:space:]]*(#|$)/d' -e '/^(\/|!|\*\*)/!s|^|/|' .dockerignore >"$patterns"

git ls-files -z --cached --ignored --exclude-from="$patterns" | xargs -0 rm -f
find . -depth -type d -empty -not -path './.git/*' -not -path './node_modules/*' -delete

echo "Removed (files per top-level path):"
git ls-files --deleted | sed -E 's|/.*|/|' | sort | uniq -c
