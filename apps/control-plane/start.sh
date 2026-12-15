#!/usr/bin/env bash
set -eu
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WORKSPACE="${DODD_HOME:-${JARVIS_HOME:-}}"
if [ -z "$WORKSPACE" ]; then echo "DODD_HOME is not set: start from the workspace launcher." >&2; exit 2; fi
exec node "$HERE/../../ops/scripts/dodd.mjs" start --core "$HERE/../.." --ws "$WORKSPACE" "$@"
