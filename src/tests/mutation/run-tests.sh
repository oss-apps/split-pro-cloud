#!/bin/sh
# Test command for mutation testing (see stryker.*.json). Every run claims a database of its own,
# `<MUTATION_DATABASE_PREFIX><n>_test` for n in 0..MUTATION_DATABASES-1, so parallel runs never
# share one: their serializable transactions would conflict and count as falsely killed mutants.
# Stryker's command runner doesn't say which worker runs a command, hence the locks.
#
# A lock is a directory holding the PIDs of this script and of its test process. Stryker kills a
# run that times out without letting it clean up, so a lock whose script is gone is stale: the
# next run kills the orphaned test process, if any, and takes the database over.
#
# Create and migrate the databases first, one per Stryker worker ("concurrency"), e.g.:
#   for n in 0 1 2 3 4; do createdb mutation_w${n}_test && \
#     DATABASE_URL=postgresql://…/mutation_w${n}_test pnpm exec prisma migrate deploy; done
: "${MUTATION_DATABASE_PREFIX:?set MUTATION_DATABASE_PREFIX, e.g. postgresql://postgres:postgres@localhost:5432/mutation_w}"
COUNT="${MUTATION_DATABASES:-5}"
LOCKS="${TMPDIR:-/tmp}/splitpro-mutation-db-locks"
mkdir -p "$LOCKS"

reclaim_if_stale() {
  owner=$(cat "$LOCKS/$1/script" 2>/dev/null)
  # No owner yet: it is being claimed right now.
  [ -n "$owner" ] || return 0
  kill -0 "$owner" 2>/dev/null && return 0
  tests=$(cat "$LOCKS/$1/tests" 2>/dev/null)
  [ -n "$tests" ] && kill -9 "$tests" 2>/dev/null
  # Renaming is atomic: only one run takes a stale lock away.
  mv "$LOCKS/$1" "$LOCKS/stale.$$.$1" 2>/dev/null && rm -rf "$LOCKS/stale.$$.$1"
  return 0
}

slot=""
while [ -z "$slot" ]; do
  n=0
  while [ "$n" -lt "$COUNT" ]; do
    if mkdir "$LOCKS/$n" 2>/dev/null; then
      slot="$n"
      echo $$ > "$LOCKS/$n/script"
      break
    fi
    reclaim_if_stale "$n"
    n=$((n + 1))
  done
  [ -n "$slot" ] || sleep 0.2
done

tests=""
release() {
  [ -n "$tests" ] && kill -9 "$tests" 2>/dev/null
  rm -rf "$LOCKS/$slot"
}
trap release EXIT
trap 'exit 143' INT TERM

export TEST_DATABASE_URL="${MUTATION_DATABASE_PREFIX}${slot}_test"
export DATABASE_URL="$TEST_DATABASE_URL" SKIP_ENV_VALIDATION=1
node --import tsx --test --test-concurrency=1 "$@" &
tests=$!
echo "$tests" > "$LOCKS/$slot/tests"
wait "$tests"
status=$?
tests=""
exit "$status"
