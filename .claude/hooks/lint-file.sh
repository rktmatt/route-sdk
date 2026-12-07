#!/usr/bin/env bash
# PostToolUse (Edit|Write|MultiEdit): format and lint the file the agent just changed.
# Exit 2 sends remaining lint errors back to the agent so it fixes them right away.
set -uo pipefail

file=$(jq -r '.tool_input.file_path // empty')
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"
cd "$root" || exit 0

case "$file" in
  "" | */node_modules/* | */dist/* | */.nuxt/* | */.output/*) exit 0 ;;
esac
# Only this repository's files: scratch files elsewhere aren't held to its lint rules.
case "$file" in
  "$root"/*) ;;
  /*) exit 0 ;;
esac
[ -f "$file" ] || exit 0

bin="$root/node_modules/.bin"

case "$file" in
  *.ts | *.mts | *.tsx | *.js | *.mjs | *.vue)
    "$bin/oxfmt" "$file" >/dev/null 2>&1
    if ! out=$("$bin/oxlint" --fix --format agent "$file" 2>&1); then
      echo "Lint errors in $file (auto-fixable ones were already fixed). Fix the rest at the root cause; do not add disable comments unless the rule is genuinely wrong here, and then explain why after \` -- \`:" >&2
      echo "$out" >&2
      exit 2
    fi
    ;;
  *.json | *.jsonc | *.yaml | *.yml | *.css | *.md)
    "$bin/oxfmt" --no-error-on-unmatched-pattern "$file" >/dev/null 2>&1
    ;;
esac
exit 0
