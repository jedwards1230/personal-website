#!/bin/bash
# SessionStart hook: provision the browsers this repo needs.
#
# Two consumers need browser binaries, and a fresh container ships without them:
#   - firefox: the Playwright MCP server declared in .mcp.json (`--browser firefox`)
#     used for interactive visual verification. Without it the first
#     browser_navigate call fails with "Browser firefox is not installed".
#   - chromium: the automated `test:e2e` suite (playwright.config.ts pins the
#     `chromium` project). Installed only with the project-local playwright,
#     never fetched from npm. Nothing here runs `bun install`, so on a fresh
#     session node_modules is usually missing and chromium is skipped: run
#     `bun install --frozen-lockfile` then `bunx playwright install chromium`
#     before `bun run test:e2e`.
#
# Scoped to Claude Code on the web (remote) sessions; local machines are assumed
# to manage their own Playwright install. Safe to re-run: every command is
# idempotent and the downloaded browsers are cached in the container image.
set -euo pipefail

# Only provision in the remote (web) environment.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

# Keep the browsers in the well-known cache the container persists.
export PLAYWRIGHT_BROWSERS_PATH="${PLAYWRIGHT_BROWSERS_PATH:-/opt/pw-browsers}"

echo "[session-start] installing Playwright OS deps + browsers (firefox, chromium)..."

# OS-level shared libraries the browsers need (apt; requires root).
npx -y playwright@1.67.0-alpha-2026-12-17 install-deps firefox chromium

# firefox: keep its build in lockstep with the @playwright/mcp server we run.
npx -y @playwright/mcp@0.0.88 install-browser firefox

# chromium: the browser the automated test:e2e suite (playwright.config.ts) uses.
# Install it with the project's own playwright (the version @playwright/test
# resolves to in bun.lock), so the build matches the test runner and follows
# Dependabot bumps. Never fall back to fetching playwright from npm: if
# dependencies aren't installed yet, skip and say how to finish it.
local_playwright="${CLAUDE_PROJECT_DIR:-.}/node_modules/.bin/playwright"
if [ -x "$local_playwright" ]; then
  "$local_playwright" install chromium
  echo "[session-start] Playwright firefox + chromium ready."
else
  echo "[session-start] skipping chromium: $local_playwright not found." \
    "Run 'bun install --frozen-lockfile', then 'bunx playwright install chromium' before 'bun run test:e2e'." >&2
  echo "[session-start] Playwright firefox ready."
fi
