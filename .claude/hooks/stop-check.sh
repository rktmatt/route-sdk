#!/usr/bin/env bash
# Stop: before the agent ends its turn, run the repo-wide checks that per-file linting can't see
# (cross-file types, unused exports/deps). Exit 2 sends failures back so the agent keeps working.
set -uo pipefail

input=$(cat)
# Already continuing because of this hook: let the agent stop rather than loop forever.
[ "$(jq -r '.stop_hook_active // false' <<<"$input")" = "true" ] && exit 0

root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"
cd "$root" || exit 0

# Nothing to check if no source file changed.
if [ -z "$(git status --porcelain -- '*.ts' '*.mts' '*.vue' '*.js' '*.mjs' 'package.json' '**/package.json')" ]; then
  exit 0
fi

fail() {
  echo "'$1' failed. Fix these before finishing:" >&2
  echo "$2" | tail -60 >&2
  exit 2
}

out=$(pnpm -s lint --format agent 2>&1) || fail "pnpm lint" "$out"
out=$(pnpm -s typecheck 2>&1) || fail "pnpm typecheck" "$out"
out=$(pnpm -s knip 2>&1) || fail "pnpm knip" "$out"
exit 0
