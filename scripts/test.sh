#!/bin/sh
# Playwright may be installed globally, as in Claude Code cloud sessions.
export NODE_PATH="${NODE_PATH:-$(npm root -g)}"
exec node --test --test-force-exit --test-timeout=30000 "$@" test/address.test.ts test/certificate.test.ts test/console.test.mjs
