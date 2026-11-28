#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BUNDLED_NODE="${HOME}/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
if [ -n "${NODE_BIN:-}" ]; then
    exec "${NODE_BIN}" "${SCRIPT_DIR}/generate-report.mjs" "$@"
elif [ -x "${BUNDLED_NODE}" ]; then
    exec "${BUNDLED_NODE}" "${SCRIPT_DIR}/generate-report.mjs" "$@"
else
    exec node "${SCRIPT_DIR}/generate-report.mjs" "$@"
fi
