import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
	testDir: "./tests",
	// tests/unit/ holds `bun test` unit tests, not Playwright specs.
	testIgnore: "unit/**",
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 1 : undefined,
	reporter: process.env.CI ? "github" : "list",
	use: {
		baseURL: "http://localhost:4173",
		trace: "on-first-retry",
	},
	projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
	webServer: {
		// Use wrangler pages dev (not vite preview) so the smoke test
		// exercises the same 404.html fallback behavior that production
		// Cloudflare Pages provides. Vite preview returns 200 + index.html
		// for unmatched routes, which would mask 404-handling regressions.
		// The repo has no wrangler.toml (see CLAUDE.md § Deploy), so the
		// runtime settings production uses are passed here instead.
		command:
			"bunx wrangler pages dev dist --port 4173 --ip 127.0.0.1 --compatibility-date=2024-07-29 --compatibility-flags=nodejs_compat",
		url: "http://localhost:4173",
		reuseExistingServer: !process.env.CI,
		timeout: 60_000,
	},
});
