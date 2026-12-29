#!/bin/bash
# SessionStart hook: provision Chromium for the automated `test:e2e` suite
# (playwright.config.ts pins the `chromium` project).
#
# A fresh container ships without the matching build. It is installed only with
# the project-local playwright, never fetched from npm. Nothing here runs
# `bun install`, so on a fresh session node_modules is usually missing and
# chromium is skipped: run `bun install --frozen-lockfile` then
# `bunx playwright install chromium` before `bun run test:e2e`.
#
# Scoped to Claude Code on the web (remote) sessions; local machines are assumed
# to manage their own Playwright install. Safe to re-run: every command is
# idempotent and the downloaded browser is cached in the container image.
set -euo pipefail

# Only provision in the remote (web) environment.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

# Keep the browser in the well-known cache the container persists.
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}"

echo "[session-start] installing Playwright OS deps + chromium..."

# OS-level shared libraries Chromium needs (apt; requires root).
npx -y playwright@1.67.0-alpha-2026-12-17 install-deps chromium

# chromium: the browser the automated test:e2e suite (playwright.config.ts) uses.
# Install it with the project's own playwright (the version @playwright/test
# resolves to in bun.lock), so the build matches the test runner and follows
# Dependabot bumps. Never fall back to fetching playwright from npm: if
# dependencies aren't installed yet, skip and say how to finish it.
local_playwright="${CLAUDE_PROJECT_DIR:-.}/node_modules/.bin/playwright"
if [ -x "$local_playwright" ]; then
  "$local_playwright" install chromium
  echo "[session-start] Playwright chromium ready."
else
  echo "[session-start] skipping chromium: $local_playwright not found." \
    "Run 'bun install --frozen-lockfile', then 'bunx playwright install chromium' before 'bun run test:e2e'." >&2
fi
