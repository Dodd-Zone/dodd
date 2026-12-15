#!/usr/bin/env bash
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
exec node "${DODD_CORE:-$HERE/../dodd-core}/ops/scripts/dodd.mjs" start --ws "$HERE" "$@"
