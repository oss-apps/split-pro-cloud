#!/bin/sh
# Test command for mutation testing (see stryker.*.json). Each Stryker worker gets its own
# database, `<MUTATION_DATABASE_PREFIX><worker>_test`, so parallel workers never make each other's
# serializable transactions conflict (which would count as a falsely killed mutant).
# Create and migrate them first, e.g. for workers 0-3:
#   for w in 0 1 2 3; do createdb mutation_w${w}_test && \
#     DATABASE_URL=…/mutation_w${w}_test pnpm exec prisma migrate deploy; done
set -e
: "${MUTATION_DATABASE_PREFIX:?set MUTATION_DATABASE_PREFIX, e.g. postgresql://postgres:postgres@localhost:5432/mutation_w}"
export TEST_DATABASE_URL="${MUTATION_DATABASE_PREFIX}${STRYKER_MUTATOR_WORKER:-0}_test"
export DATABASE_URL="$TEST_DATABASE_URL" SKIP_ENV_VALIDATION=1
exec node --import tsx --test --test-concurrency=1 "$@"
